// Component workshop over MCP: draw_component renders html/css/js offline into an image item, get_component reads it back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { closeBrowser, getOrLaunchBrowser } from "../export/browser.js";
import { createDesignTool } from "../mcp/tools/designs.js";
import { applyOpsTool, undoTool } from "../mcp/tools/ops.js";
import { drawComponentTool, getComponentTool } from "../mcp/tools/components.js";
import { getDesign } from "../store.js";
import { pngSize, textItem, useTempDesigns } from "./helpers.js";

const designs = useTempDesigns("mcp-component");
after(() => closeBrowser());

const CSS = ".ticket{position:absolute;inset:20px;background:#ff0000;border-radius:24px;font:700 40px Inter;color:#fff}";
const HTML = '<div class="ticket"></div>';
const JS = "document.querySelector('.ticket').textContent = 'ADMIT ' + (1 + 1);";

function newDesign(): string {
  return (JSON.parse(createDesignTool("Workshop", "post")) as { id: string }).id;
}

function items(id: string): Array<Record<string, unknown>> {
  return (getDesign(id) as unknown as { items: Array<Record<string, unknown>> }).items;
}

function draw(id: string, extra: Partial<Record<string, unknown>> = {}): Promise<string> {
  const a = { html: HTML, css: CSS, js: JS, width: 400, height: 200, x: 540, y: 700, name: "Ticket", replace: undefined, logo: undefined, ...extra };
  return drawComponentTool(id, a.html, a.css, a.js, a.width, a.height, a.x, a.y, a.name, a.replace, 1, a.logo);
}

/** RGBA of one pixel, read in Chromium (no image library). */
async function rgbaAt(png: Buffer, x: number, y: number): Promise<number[]> {
  const page = await (await getOrLaunchBrowser()).newPage();
  try {
    return await page.evaluate(async ([b64, px, py]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.drawImage(img, 0, 0);
      return Array.from(g.getImageData(px as number, py as number, 1, 1).data);
    }, [png.toString("base64"), x, y] as const);
  } finally {
    await page.close();
  }
}

test("draw_component places a transparent 2x picture as an image item, its source beside it", async () => {
  const id = newDesign();
  const reply = JSON.parse(await draw(id)) as { ok: boolean; id: string; src: string; look: string };
  assert.ok(reply.ok && reply.id.startsWith("ticket-"), JSON.stringify(reply));
  assert.match(reply.look, /preview with region=/);
  const item = items(id).find((it) => it.id === reply.id) as Record<string, unknown> & { props: { src: string } };
  assert.deepEqual([item.type, item.x, item.y, item.width, item.height], ["image", 540, 700, 400, 200]);
  assert.match(item.props.src, /^media\/component-[0-9a-f]{16}\.png$/);
  const png = fs.readFileSync(path.join(designs, item.props.src));
  assert.deepEqual(pngSize(png), [800, 400]);
  assert.equal((await rgbaAt(png, 2, 2))[3], 0, "the corners stay transparent");
  const centre = await rgbaAt(png, 100, 200);
  assert.ok(centre[0] > 240 && centre[1] < 20 && centre[3] === 255, `the ticket paints red: ${centre}`);
  const source = JSON.parse(fs.readFileSync(path.join(designs, item.props.src.replace(/\.png$/, ".json")), "utf-8")) as { js: string };
  assert.equal(source.js, JS);
  assert.ok(!fs.existsSync(path.join(designs, item.props.src.replace(/\.png$/, ".html"))), "no page media/ would serve");

  assert.equal(JSON.parse(await undoTool(id)).undone, true);
  assert.ok(!items(id).some((it) => it.id === reply.id), "undo removes the component");
});

test("replace keeps the id and place, changes the picture; get_component returns the source", async () => {
  const id = newDesign();
  const first = JSON.parse(await draw(id)) as { id: string; src: string };
  await applyOpsTool(id, [{ op: "update", id: first.id, patch: { x: 300, angle: 10 } }]);
  const again = JSON.parse(await draw(id, { css: CSS.replace("#ff0000", "#0000ff"), replace: first.id, x: 900 })) as { ok: boolean; id: string; src: string };
  assert.ok(again.ok && again.id === first.id && again.src !== first.src, JSON.stringify(again));
  const item = items(id).find((it) => it.id === first.id) as Record<string, unknown> & { props: { src: string } };
  assert.deepEqual([item.x, item.y, item.angle, item.props.src], [300, 700, 10, again.src]);

  const source = JSON.parse(getComponentTool(id, first.id)) as { ok: boolean; html: string; css: string; width: number };
  assert.ok(source.ok && source.html === HTML && source.css.includes("#0000ff") && source.width === 400);

  await applyOpsTool(id, [{ op: "add", item: textItem("title") }]);
  assert.match(await draw(id, { replace: "title" }), /'title' is not a component/);
  assert.match(getComponentTool(id, "title"), /'title' is not a component/);
});

test("nothing leaves the page: other hosts are aborted and reported", async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits += 1;
    res.end("x");
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 200));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const id = newDesign();
    const js = `fetch('${base}/fetch').catch(() => {});
new Worker(URL.createObjectURL(new Blob(["fetch('${base}/worker').catch(() => {})"])));
window.componentReady = new Promise((done) => setTimeout(done, 500));`;
    const reply = JSON.parse(await draw(id, { html: `${HTML}<img src="${base}/img.png">`, js })) as { ok: boolean; blocked: string[] };
    assert.ok(reply.ok, JSON.stringify(reply));
    assert.ok(reply.blocked.some((u) => u.endsWith("/img.png")) && reply.blocked.some((u) => u.endsWith("/fetch")), JSON.stringify(reply.blocked));
    assert.equal(hits, 0, "the host never got a request");
  } finally {
    server.close();
  }
});

test("a popup is closed to the network and the disk like the page", async () => {
  const opened: string[] = [];
  const browser = await getOrLaunchBrowser();
  const newContext = browser.newContext.bind(browser);
  // The popup's own address, seen from outside: the page cannot read it back.
  browser.newContext = async (options) => {
    const context = await newContext(options);
    context.on("page", (p) => p.on("load", () => opened.push(p.url())));
    return context;
  };
  const outside = path.join(path.dirname(designs), "outside.txt");
  fs.writeFileSync(outside, "secret");
  try {
    const id = newDesign();
    const js = `const p = window.open("about:blank");
const f = p.document.body.appendChild(p.document.createElement("iframe"));
const kinds = [typeof p.RTCPeerConnection, typeof f.contentWindow.RTCPeerConnection];
window.open(${JSON.stringify(pathToFileURL(outside).href)});
window.componentReady = new Promise((done) => setTimeout(done, 800));
setTimeout(() => { throw new Error("popup:" + kinds); }, 0);`;
    const reply = JSON.parse(await draw(id, { js })) as { ok: boolean; script_errors: string[] };
    assert.ok(reply.ok, JSON.stringify(reply));
    assert.deepEqual(reply.script_errors, ["popup:undefined,undefined"]);
    assert.ok(!opened.some((u) => u.endsWith("/outside.txt")), opened.join(", "));
  } finally {
    browser.newContext = newContext;
  }
});

test("a script that never finishes times out with an error that says so", async () => {
  const id = newDesign();
  assert.match(await draw(id, { js: "while (true) {}" }), /did not finish drawing within 5 s/);
  assert.match(await draw(id, { js: "window.componentReady = new Promise(() => {});" }), /componentReady never settled/);
  assert.equal(items(id).length, 0);
});

test("empty renders, oversized components and oversized sources are refused", async () => {
  const id = newDesign();
  assert.match(await draw(id, { html: "<div></div>", css: "", js: "" }), /drew nothing/);
  assert.match(await draw(id, { width: 4001 }), /from 1 to 4000/);
  assert.match(await draw(id, { html: "" }), /html must be/);
  assert.match(await draw(id, { css: "x".repeat(200_001) }), /keep the source under 200000/);
  assert.equal(items(id).length, 0);
});

type TextItem = Record<string, unknown> & { id: string; props: Record<string, unknown> };

function texts(id: string): TextItem[] {
  return items(id).filter((it) => it.type === "text") as TextItem[];
}

const words = (id: string): string[] => texts(id).map((t) => String(t.props.text)).sort();

test("the texts of a component become text items where they were drawn, out of the picture", async () => {
  const id = newDesign();
  const html = `<div class="card"><h1>Nuit claire<br>au Trianon</h1><p>14 mars <b>2027</b><br><small>20 h</small></p><i class="side">N° 42</i><span class="tag"></span>
<svg width="200" height="40"><text x="100" y="30" text-anchor="middle" font-size="24">Porte B</text></svg><canvas width="200" height="60"></canvas></div>`;
  const css = `.card{position:absolute;inset:0;background:#ff0000;font-family:Inter}h1{margin:20px;font:800 50px/1 Inter;color:#fff;text-transform:uppercase}
.side{position:absolute;right:20px;top:300px;font:700 30px Inter;transform:rotate(30deg)}.tag::before{content:"COMPLET";font-size:20px}`;
  const js = `const g = document.querySelector("canvas").getContext("2d"); g.font = "700 20px Inter"; g.fillText("28 €", 10, 40);`;
  const reply = JSON.parse(await draw(id, { html, css, js, width: 800, height: 600, x: 540, y: 500 })) as { ok: boolean; id: string; src: string; texts: unknown[] };
  assert.ok(reply.ok && reply.texts.length === 7, JSON.stringify(reply));
  assert.deepEqual(words(id), ["14 mars 2027", "20 h", "28 €", "COMPLET", "Nuit claire\nau Trianon", "N° 42", "Porte B"]);
  const title = texts(id).find((t) => String(t.props.text).startsWith("Nuit")) as TextItem;
  assert.deepEqual([title.props.font, title.props.size, title.props.weight, title.props.color, title.props.textCase, title.props.align], ["Inter", 50, 800, "#ffffff", "upper", "left"]);
  assert.ok(Math.abs(Number(title.y) - 270) <= 3, `the title keeps its height on the page: ${title.y}`); // 500 - 300 + 20 + 50
  assert.equal(texts(id).find((t) => t.props.text === "N° 42")?.angle, 30);

  // Only the red card and nothing written on it: every pixel of the title's band is the card's colour.
  const png = fs.readFileSync(path.join(designs, reply.src));
  for (let x = 40; x < 700; x += 7) assert.deepEqual((await rgbaAt(png, x, 110)).slice(0, 3), [255, 0, 0], `text left in the picture at ${x}`);
  assert.ok(!("texts" in JSON.parse(getComponentTool(id, reply.id))), "get_component gives the source only");
  assert.match(await draw(id, { html: "<p>Only words</p>", css: "", js: "" }), /only text: add it as text items/);
});

test("a logo keeps its lettering; a ticket that claims to be one does not", async () => {
  const id = newDesign();
  const logo = JSON.parse(await draw(id, { html: '<div class="ticket">Moka Nord</div>', js: "", logo: true })) as { ok: boolean; id: string };
  assert.ok(logo.ok && texts(id).length === 0, JSON.stringify(logo));
  assert.equal((JSON.parse(getComponentTool(id, logo.id)) as { logo: boolean }).logo, true);

  const html = `<div class="ticket">${["Nuit claire", "14 mars", "Le Trianon", "28 €", "Porte B", "Rang 12"].map((t) => `<p>${t}</p>`).join("")}</div>`;
  const ticket = JSON.parse(await draw(id, { html, css: CSS.replace("40px", "20px/1"), js: "", height: 400, logo: true })) as { ok: boolean; logo: string };
  assert.ok(ticket.ok && texts(id).length === 6, JSON.stringify(ticket));
  assert.match(ticket.logo, /ignored/);

  const curved = '<svg width="400" height="200"><path id="c" d="M50 150 A100 100 0 0 1 350 150" fill="none" stroke="#000"/><text><textPath href="#c">Torréfaction</textPath></text></svg>';
  assert.ok((JSON.parse(await draw(id, { html: curved, css: "", js: "" })) as { ok: boolean }).ok);
  assert.equal(texts(id).length, 6, "a text on a curve stays drawn");
});

test("a redraw follows the new texts and leaves the ones the visitor changed", async () => {
  const id = newDesign();
  const card = (...lines: string[]): string => `<div class="ticket">${lines.map((t) => `<div>${t}</div>`).join("")}</div>`;
  const first = JSON.parse(await draw(id, { html: card("Paris", "28 €", "Porte B"), js: "" })) as { id: string };
  const item = (text: string): string => (texts(id).find((t) => t.props.text === text) as TextItem).id;
  await applyOpsTool(id, [{ op: "update", id: item("Paris"), patch: { text: "Lyon" } }, { op: "remove", id: item("Porte B") }]);
  // Moved by an agent: the text nobody changed follows, the other stays.
  const at = (text: string): number => Number(texts(id).find((t) => t.props.text === text)?.y);
  const [price, city] = [at("28 €"), at("Lyon")];
  await applyOpsTool(id, [{ op: "update", id: first.id, patch: { y: 750 } }]);
  assert.deepEqual([at("28 €"), at("Lyon")], [price + 50, city]);
  await draw(id, { html: card("Paris", "30 €", "Porte B", "Rang 12"), js: "", replace: first.id });
  assert.deepEqual(words(id), ["30 €", "Lyon", "Rang 12"]);

  // Moved together in a group, then drawn again: new texts land on the component, not at the group's coordinates.
  const other = newDesign();
  const solo = JSON.parse(await draw(other, { html: card(""), css: CSS + ".ticket{border:1px solid}", js: "" })) as { ok: boolean; id: string };
  await applyOpsTool(other, [{ op: "add", item: textItem("title") }, { op: "group", ids: [solo.id, "title"], id: "pair" }]);
  await draw(other, { html: card("Paris"), js: "", replace: solo.id });
  const added = texts(other).find((t) => t.props.text === "Paris") as TextItem;
  assert.ok(Math.abs(Number(added.y) - 644) <= 6, `at the component's top: ${added.y}`); // 700 - 100 + 20 + half a line
});
