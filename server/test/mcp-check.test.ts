// MCP check/resources: lint findings, scores, listings.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { checkDesignTool, polishScoreTool } from "../mcp/tools/check.js";
import { createDesignTool } from "../mcp/tools/designs.js";
import { applyOpsTool } from "../mcp/tools/ops.js";
import { listResourcesTool } from "../mcp/tools/resources.js";
import { lintMeasured } from "../lint.js";
import { getDesign } from "../store.js";
import type { ResolveFn } from "../download.js";
import { tinyPng, useTempDesigns } from "./helpers.js";
import { closeBrowser } from "../export/browser.js";

useTempDesigns("mcp-check");
after(() => closeBrowser());

function err(reply: string): string {
  return (JSON.parse(reply) as { error: string }).error;
}

test("check reports findings and score", async () => {
  const made = JSON.parse(createDesignTool("Checked", "story")) as { id: string };
  const report = JSON.parse(await checkDesignTool(made.id)) as { findings: unknown[]; score: number };
  assert.deepEqual(new Set(Object.keys(report)), new Set(["findings", "score"]));
  assert.equal(typeof report.score, "number");
  assert.ok(err(await checkDesignTool("no-such-id")).includes("unknown design"));
});

test("polish score matches check", async () => {
  const made = JSON.parse(createDesignTool("Scored", "story")) as { id: string };
  await applyOpsTool(made.id, [{
    op: "add",
    item: { id: "t1", name: "t1", type: "text", x: 540, y: 420, width: 900, height: 200, props: { text: "Hello", font: "Inter", size: 96, weight: 700, color: "#111111" } },
  }]);
  const score = JSON.parse(await polishScoreTool(made.id)) as { score: number; errors: number; warnings: number };
  const report = JSON.parse(await checkDesignTool(made.id)) as { findings: Array<{ level: string }>; score: number };
  assert.equal(score.score, report.score);
  assert.equal(score.errors, report.findings.filter((f) => f.level === "error").length);
  assert.equal(score.warnings, report.findings.filter((f) => f.level === "warn").length);
  assert.ok(err(await polishScoreTool("no-such-id")).includes("unknown design"));
});

test("resources kinds and bad kind", async () => {
  for (const kind of ["fonts", "stickers", "photos", "masks", "categories"]) {
    assert.ok(Array.isArray(JSON.parse(await listResourcesTool(kind))), kind);
  }
  assert.ok((JSON.parse(await listResourcesTool("fonts")) as string[]).includes("Fraunces"));
  assert.ok((JSON.parse(await listResourcesTool("stickers")) as Array<{ id: string }>).some((r) => r.id === "blum/pineapple.svg"));
  assert.ok((JSON.parse(await listResourcesTool("masks")) as string[]).includes("rect"));
  assert.ok(err(await listResourcesTool("sounds")).includes("fonts|"));
  assert.ok(err(await listResourcesTool("palettes")).includes("fonts|"));
  assert.ok(err(await listResourcesTool("fonts", 123)).includes("must be text"));
  // The catalogue stays small for an agent's context, the full row on demand.
  const all = await listResourcesTool("photos");
  assert.ok(all.length < 30_000, `${all.length} bytes`);
  const first = (JSON.parse(all) as Array<{ id: string; url: string; palette: string[] }>)[0];
  assert.ok(first.url.startsWith("https://") && first.palette.every((h) => h.startsWith("#")));
  assert.ok(Array.isArray((JSON.parse(await listResourcesTool("photos", first.id)) as Array<{ colors: unknown }>)[0].colors));
  // Accents and case never hide a photo: "Café" finds what "cafe" finds.
  const cafe = JSON.parse(await listResourcesTool("photos", "cafe")) as unknown[];
  assert.ok(cafe.length > 0);
  assert.equal((JSON.parse(await listResourcesTool("photos", "Café")) as unknown[]).length, cafe.length);
});

test("photo search matches every word", async () => {
  // Agents type keywords, not descriptions, so each word matches on its own.
  const found = JSON.parse(await listResourcesTool("photos", "teal sunglasses")) as Array<{ id: string }>;
  assert.ok(found.some((r) => r.id === "teal-bag-glasses"), JSON.stringify(found));
  assert.equal((JSON.parse(await listResourcesTool("photos", "teal zzznophoto")) as Array<{ id?: string }>).filter((r) => r.id).length, 0);
});

test("apply_ops gives a text the height of its wrapped lines", async () => {
  const made = JSON.parse(createDesignTool("Wrap", "story")) as { id: string };
  const reply = JSON.parse(await applyOpsTool(made.id, [{
    op: "add",
    item: { id: "title", name: "title", type: "text", x: 540, y: 900, width: 700, height: 110,
      props: { text: "Plus fort chaque jour, dans ta salle", font: "Inter", size: 96, weight: 700, color: "#111111" } },
  }])) as { texts: Record<string, string> };
  // Three lines of 96 px at line height 1.2, measured on the real font.
  assert.match(reply.texts.title, /^\d+x346, 3 lines$/);
  const item = (getDesign(made.id) as unknown as { items: Array<{ height: number }> }).items[0];
  assert.equal(item.height, 346);
  const report = JSON.parse(await checkDesignTool(made.id)) as { findings: Array<{ check: string }> };
  assert.ok(!report.findings.some((f) => f.check === "text_overflow"), JSON.stringify(report));
});

test("a box saved too short still reports overflow, on the wrap and on the height", async () => {
  // The editor saves boxes as drawn: only apply_ops fits them.
  const design = (width: number, height: number, text: string) => ({
    version: 1, name: "Short", format: "story", background: { kind: "color", color: "#ffffff" },
    items: [{ id: "short", name: "short", type: "text", x: 540, y: 900, width, height,
      props: { text, font: "Inter", size: 96, weight: 700, color: "#111111" } }],
  });
  const overflows = async (d: Record<string, unknown>) =>
    (await lintMeasured(d)).findings.some((f) => f.check === "text_overflow" && f.item === "short");
  assert.ok(!(await overflows(design(700, 380, "Plus fort chaque jour, dans ta salle"))));
  assert.ok(await overflows(design(700, 110, "Plus fort chaque jour, dans ta salle")));
  assert.ok(await overflows(design(900, 40, "Hi")));
});

test("ink: touching letters are found, a contact hidden under an opaque badge is not", async () => {
  const page = (items: unknown[]) => ({ version: 1, name: "Ink", format: "story", background: { kind: "color", color: "#ffffff" }, items });
  const shape = (id: string, x: number, size: number, kind: string, fill: string) =>
    ({ id, name: id, type: "shape", x, y: 900, width: size, height: size, props: { shape: kind, fill } });
  const text = (id: string, y: number, value: string) =>
    ({ id, name: id, type: "text", x: 540, y, width: 300, height: 116, props: { text: value, font: "Inter", size: 96, weight: 700, color: "#111111", align: "center" } });
  const checks = async (items: unknown[]) => (await lintMeasured(page(items))).findings.map((f) => `${f.check}:${f.item}`);
  // The circle's edge runs through the digit.
  const circle = shape("circle", 690, 300, "ellipse", "#e4572e");
  assert.ok((await checks([circle, text("digit", 900, "7")])).includes("collision:digit"));
  // A white badge painted between them hides that contact.
  const badge = shape("badge", 540, 200, "rect", "#ffffff");
  assert.ok(!(await checks([circle, badge, text("digit", 900, "7")])).includes("collision:digit"));
  // Two texts on each other.
  assert.ok((await checks([text("one", 900, "HELLO"), text("two", 930, "WORLD")])).includes("text_text:one"));
});

test("ink and overflow leave layering on purpose alone", async () => {
  const page = (items: unknown[]) => ({ version: 1, name: "Ink", format: "story", background: { kind: "color", color: "#ffffff" }, items });
  const checks = async (items: unknown[]) => (await lintMeasured(page(items))).findings.map((f) => `${f.check}:${f.item}`);
  const text = (id: string, y: number, value: string, size: number, height: number) =>
    ({ id, name: id, type: "text", x: 540, y, width: 900, height, props: { text: value, font: "Inter", size, weight: 700, color: "#111111", align: "center" } });
  // A big ampersand behind a name is an ornament, not two texts that collide.
  assert.ok(!(await checks([text("amp", 900, "&", 600, 700), text("name", 900, "Ava", 120, 150)])).some((c) => c.startsWith("text_text")));
  // One line in a box as tall as the font, not as tall as its line height, does not overflow.
  assert.ok(!(await checks([text("title", 900, "Hello", 96, 100)])).includes("text_overflow:title"));
  // A text across the seam of two shapes of one colour sits on one panel.
  const part = (id: string, y: number, kind: string) => ({ id, name: id, type: "shape", x: 540, y, width: 800, height: 600, props: { shape: kind, fill: "#f4ecdc" } });
  const found = await checks([part("top", 700, "ellipse"), part("body", 1000, "rect"), text("over", 860, "SEAM", 96, 116)]);
  assert.ok(!found.includes("collision:over"), found.join(" "));
});

test("a text on a picture is measured against the pixels behind it", async () => {
  // A picture light on its top half and dark below: white letters read on the dark half only.
  const src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='20'%3E%3Crect width='10' height='20' fill='%23f2f2f2'/%3E%3Crect y='10' width='10' height='10' fill='%23101010'/%3E%3C/svg%3E";
  const photo = { id: "p", name: "p", type: "photo", x: 540, y: 960, width: 1080, height: 1920, props: { src, mask: "rect", fit: "cover", cornerRadius: 0 } };
  const text = (id: string, y: number) =>
    ({ id, name: id, type: "text", x: 540, y, width: 900, height: 116, props: { text: "HELLO", font: "Inter", size: 96, weight: 700, color: "#ffffff", align: "center" } });
  const report = await lintMeasured({ version: 1, name: "On a photo", format: "story", background: { kind: "color", color: "#ffffff" }, items: [photo, text("lost", 500), text("clear", 1400), text("across", 960)] });
  const found = report.findings.map((f) => `${f.check}:${f.level}:${f.item}`);
  assert.ok(found.includes("contrast:warn:lost"), found.join(" "));
  // Half of this one's letters are on the light side.
  assert.ok(found.includes("contrast:warn:across"), found.join(" "));
  // A measured text needs no "check it reads" note, and a readable one no finding at all.
  assert.ok(!found.some((f) => f.startsWith("contrast_picture") || f.endsWith(":clear")), found.join(" "));
  assert.equal(report.score, 84);
});

test("remote image that 404s is an image_failed error", async () => {
  const server = createServer((req, res) => {
    if (req.url === "/missing.png") {
      res.writeHead(404);
      res.end();
    } else {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(tinyPng());
    }
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 200));
  try {
    const port = (server.address() as { port: number }).port;
    // Same injected resolver as the ssrf suite: the guard itself is untouched.
    const resolve: ResolveFn = async (host) => {
      if (host === "127.0.0.1") return ["127.0.0.1"];
      throw new Error(`unexpected host ${host}`);
    };
    const photo = async (src: string) => {
      const made = JSON.parse(createDesignTool("Remote", "story")) as { id: string };
      await applyOpsTool(made.id, [{
        op: "add",
        item: { id: "p1", name: "p1", type: "photo", x: 540, y: 960, width: 800, height: 800, props: { src, mask: "rect", fit: "cover" } },
      }]);
      return getDesign(made.id) as unknown as Record<string, unknown>;
    };
    const bad = await lintMeasured(await photo(`http://127.0.0.1:${port}/missing.png`), resolve);
    assert.ok(bad.findings.some((f) => f.check === "image_failed" && f.level === "error" && f.item === "p1"), JSON.stringify(bad));
    assert.ok(bad.score < 100, JSON.stringify(bad));
    const good = await lintMeasured(await photo(`http://127.0.0.1:${port}/ok.png`), resolve);
    assert.ok(!good.findings.some((f) => f.check === "image_failed"), JSON.stringify(good));
  } finally {
    server.close();
  }
});

test("image the guard refuses is an image_failed error", async () => {
  const made = JSON.parse(createDesignTool("Refused", "story")) as { id: string };
  await applyOpsTool(made.id, [{
    op: "add",
    item: { id: "p1", name: "p1", type: "photo", x: 540, y: 960, width: 800, height: 800, props: { src: "http://127.0.0.1:9/x.png", mask: "rect", fit: "cover" } },
  }]);
  const report = JSON.parse(await checkDesignTool(made.id)) as {
    findings: Array<{ check: string; level: string; item: string; message: string }>;
    score: number;
  };
  const found = report.findings.find((f) => f.check === "image_failed");
  assert.equal(found?.level, "error", JSON.stringify(report));
  assert.equal(found?.item, "p1", JSON.stringify(report));
  assert.ok(found?.message.includes("pick another src"), found?.message);
  assert.ok(report.score < 100, JSON.stringify(report));
});

test("notes alone keep the score at 100", async () => {
  const made = JSON.parse(createDesignTool("Notes", "story")) as { id: string };
  await applyOpsTool(made.id, [{
    op: "add",
    item: { id: "empty", name: "empty", type: "text", x: 540, y: 900, width: 700, height: 200, props: { text: "", font: "Inter", size: 96, color: "#111111" } },
  }]);
  const report = JSON.parse(await checkDesignTool(made.id)) as { findings: Array<{ level: string }>; score: number };
  assert.ok(report.findings.length > 0 && report.findings.every((f) => f.level === "info"), JSON.stringify(report));
  assert.equal(report.score, 100);
  assert.equal((JSON.parse(await polishScoreTool(made.id)) as { score: number }).score, 100);
});
