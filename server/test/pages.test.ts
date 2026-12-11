// Designs of several pages: every tool takes a page, the check and the PDF
// cover them all, and a single-page design stays the file it always was.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { closeBrowser } from "../export/browser.js";
import { checkDesignTool } from "../mcp/tools/check.js";
import { createDesignTool, getDesignTool, listDesignsTool } from "../mcp/tools/designs.js";
import { exportPdfTool, exportPngTool } from "../mcp/tools/export.js";
import { applyOpsTool, undoTool } from "../mcp/tools/ops.js";
import { previewBoardTool, previewTool } from "../mcp/tools/preview.js";
import { drawSvgTool } from "../mcp/tools/vector.js";
import { designPath } from "../store.js";
import { liveServer, pngSize, useTempDesigns } from "./helpers.js";

useTempDesigns("pages");
after(() => closeBrowser());

type Json = Record<string, unknown>;

const err = (reply: string): string => (JSON.parse(reply) as { error: string }).error;
const text = (id: string, words: string, x = 437): Json => ({
  op: "add",
  item: { id, name: id, type: "text", x, y: 300, width: 600, height: 80, props: { text: words, font: "Inter", size: 48, weight: 700, color: "#111111" } },
});
const onDisk = (id: string): Json => JSON.parse(fs.readFileSync(designPath(id), "utf-8")) as Json;
const make = (pages?: number): string => (JSON.parse(createDesignTool("Flyer", "a5", undefined, undefined, pages)) as { id: string }).id;

test("a design is made with one page or several, and one page keeps the flat file", () => {
  const one = make();
  assert.equal("pages" in onDisk(one), false);
  const three = make(3);
  assert.equal((onDisk(three).pages as unknown[]).length, 3);
  assert.equal("items" in onDisk(three), false);
  const rows = JSON.parse(listDesignsTool()) as Array<{ id: string; pages: number }>;
  assert.equal(rows.find((r) => r.id === one)?.pages, 1);
  assert.equal(rows.find((r) => r.id === three)?.pages, 3);
  for (const bad of [0, 51, 1.5]) assert.ok(err(createDesignTool("Bad", "a5", undefined, undefined, bad)).includes("pages must be a whole number from 1 to 50"));
});

test("a batch edits the page it names, and get_design reads page by page", async () => {
  const id = make(3);
  assert.deepEqual(JSON.parse(await applyOpsTool(id, [text("title", "Front")])).ids, ["title"]);
  const second = JSON.parse(await applyOpsTool(id, [text("title", "Inside")], 2)) as { ok: boolean; texts: Json };
  assert.ok(second.ok && second.texts.title, "the text of page 2 is measured like any other");
  const all = getDesignTool(id);
  assert.match(all, /^page 1\/3\n.*\ntitle text "Front"/);
  assert.match(all, /page 2\/3\n.*\ntitle text "Inside"/);
  assert.match(all, /page 3\/3\na5 /);
  const two = getDesignTool(id, true, 2);
  assert.ok(two.includes("Inside") && !two.includes("Front") && !two.includes("page 2/3"));
  assert.equal((JSON.parse(getDesignTool(id, false, 2)) as { items: Json[] }).items.length, 1);
  assert.ok(err(getDesignTool(id, true, 4)).includes("page must be a page number from 1 to 3 (this design has 3 pages)"));
  assert.ok(err(await applyOpsTool(id, [text("x", "x")], 9)).includes("page must be a page number from 1 to 3"));
  assert.ok(err(await applyOpsTool(id, [text("x", "x")], 0)).includes("page must be a page number, from 1"));
});

test("pages are added, copied, moved and removed in a batch, and undo takes the batch back", async () => {
  const id = make();
  await applyOpsTool(id, [text("title", "Front")]);
  const added = JSON.parse(await applyOpsTool(id, [{ op: "add_page", copy: 1 }, { op: "add_page" }])) as { ok: boolean; pages: number };
  assert.deepEqual([added.ok, added.pages], [true, 3]);
  // The new last page is edited in the batch that makes it.
  const more = JSON.parse(await applyOpsTool(id, [{ op: "add_page" }, text("back", "Back")], 4)) as { ids: string[]; pages: number };
  assert.deepEqual([more.ids, more.pages], [["back"], 4]);
  assert.equal(JSON.parse(await applyOpsTool(id, [{ op: "move_page", page: 4, at: 1 }])).pages, 4);
  assert.match(getDesignTool(id, true, 1), /back text "Back"/);
  assert.equal(JSON.parse(await applyOpsTool(id, [{ op: "remove_page", page: 4 }])).pages, 3);
  assert.ok(err(await applyOpsTool(id, [{ op: "remove_page", page: 7 }])).includes("nothing was applied"));
  assert.equal((JSON.parse(await undoTool(id)) as { undone: boolean; ids_by_page: string[][] }).ids_by_page.length, 4);
});

test("check_design covers every page and says where a finding is", async () => {
  const id = make(2);
  await applyOpsTool(id, [text("title", "Front")]);
  await applyOpsTool(id, [text("lost", "Lost", 5000)], 2);
  const report = JSON.parse(await checkDesignTool(id)) as { findings: Array<{ item: string; page: number; check: string }>; score: number };
  const lost = report.findings.filter((f) => f.item === "lost");
  assert.ok(lost.length > 0 && lost.every((f) => f.page === 2), JSON.stringify(report.findings));
  assert.ok(report.findings.every((f) => f.page === 1 || f.page === 2));
  assert.ok(report.score < 100);
  // One page: findings keep the shape they always had.
  const single = make();
  await applyOpsTool(single, [text("lost", "Lost", 5000)]);
  assert.ok((JSON.parse(await checkDesignTool(single)) as { findings: Json[] }).findings.every((f) => !("page" in f)));
});

test("preview shows one page, the board of one design shows them all, and draw_svg draws on a page", async () => {
  const id = make(3);
  await applyOpsTool(id, [text("title", "Inside")], 2);
  const shot = (await previewTool(id, 200, null, 2)) as Array<{ type: string; data: string }>;
  assert.deepEqual(pngSize(Buffer.from(shot[0].data, "base64")), [200, 284]);
  assert.ok(err((await previewTool(id, 200, null, 5)) as string).includes("page must be a page number from 1 to 3"));
  const [head, ...images] = (await previewBoardTool([id])) as Array<{ type: string; text?: string }>;
  const rows = JSON.parse(head.text ?? "") as Array<{ page: number; pages: number; image: number }>;
  assert.deepEqual(rows.map((r) => [r.page, r.pages, r.image]), [[1, 3, 1], [2, 3, 2], [3, 3, 3]]);
  assert.equal(images.length, 3);
  const drawn = (await drawSvgTool(id, '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f0a33a"/></svg>', 437, 800, 120, 120, "dot", 3)) as Array<{ type: string; text?: string }>;
  const dot = (JSON.parse(drawn[0].text ?? "") as { id: string }).id;
  assert.ok(getDesignTool(id, true, 3).includes(dot) && !getDesignTool(id, true, 1).includes(dot));
});

test("export_png writes one page and export_pdf every page", async () => {
  const id = make(3);
  for (const [n, words] of [[1, "Front"], [2, "Inside"], [3, "Back"]] as const) await applyOpsTool(id, [text("title", words)], n);
  const png = JSON.parse(await exportPngTool(id, "", 2)) as { path: string };
  assert.ok(png.path.endsWith(`${id}-p2.png`), png.path);
  assert.deepEqual(pngSize(fs.readFileSync(png.path)), [1748, 2480]); // A5 at 300 dpi
  assert.ok(err(await exportPngTool(id, "", 4)).includes("page must be a page number from 1 to 3"));
  const pdf = JSON.parse(await exportPdfTool(id)) as { path: string };
  const raw = fs.readFileSync(pdf.path).toString("latin1");
  assert.match(raw, /\/Type\s*\/Pages[^>]*\/Count 3|\/Count 3[^>]*\/Type\s*\/Pages/, "the PDF has three pages");
  // A single page still exports to <id>.png and a one-page PDF.
  const single = make();
  await applyOpsTool(single, [text("title", "Solo")]);
  assert.ok((JSON.parse(await exportPngTool(single)) as { path: string }).path.endsWith(`${single}.png`));
  const one = fs.readFileSync((JSON.parse(await exportPdfTool(single)) as { path: string }).path).toString("latin1");
  assert.match(one, /\/Count 1\b/);
});

test("the HTTP API creates pages, edits the page the editor shows and serves its PNG", async () => {
  const c = await liveServer();
  try {
    const made = (await c.post("/api/designs", { name: "Web flyer", format: "a5", pages: 2 })).json() as { id: string; design: { pages: unknown[] } };
    assert.equal(made.design.pages.length, 2);
    const edited = (await c.post(`/api/designs/${made.id}/ops`, { ops: [text("title", "Verso")], page: 2 })).json() as { design: { pages: Array<{ items: Json[] }> } };
    assert.deepEqual(edited.design.pages.map((p) => p.items.length), [0, 1]);
    assert.equal((await c.post(`/api/designs/${made.id}/ops`, { ops: [text("x", "x")], page: 3 })).status, 400);
    const png = await c.get(`/api/designs/${made.id}/png?page=2`);
    assert.equal(png.headers.get("content-type"), "image/png");
    assert.deepEqual(pngSize(await png.bytes()), [1748, 2480]);
    assert.equal((await c.get(`/api/designs/${made.id}/png?page=3`)).status, 400);
    // ?pages keeps some of the PDF's pages, and the file of the whole design stays whole.
    const pagesOf = async (query: string): Promise<number | undefined> =>
      Buffer.from(await (await c.get(`/api/designs/${made.id}/pdf${query}`)).bytes()).toString("latin1").match(/\/Type\s*\/Page[^s]/g)?.length;
    assert.deepEqual([await pagesOf(""), await pagesOf("?pages=2"), await pagesOf("?pages=2,1,2")], [2, 1, 2]);
    for (const bad of ["3", "0", "1,x", ""]) assert.equal((await c.get(`/api/designs/${made.id}/pdf?pages=${bad}`)).status, 400, bad);
    assert.equal(((await c.get("/api/designs")).json() as Array<{ id: string; pages: number }>).find((r) => r.id === made.id)?.pages, 2);
    assert.equal((await c.post("/api/designs", { name: "Too many", format: "a5", pages: 99 })).status, 400);
  } finally {
    await c.close();
  }
});
