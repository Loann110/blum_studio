// Ink inspection. Renders the design with the shared renderer, captures each
// item's painted pixels alone, then compares real inks instead of boxes:
//   text_text  two texts' glyphs touch
//   collision  a text's glyphs touch another solid element (an icon, a line, a panel edge)
//   cramped    a text sits on a panel whose edge is closer than 25 % of the font size
// Findings use the lint shape. Null when the browser is unavailable.
import fs from "node:fs";
import { pageOf } from "../../ui/engine/index.js";
import { getOrLaunchBrowser } from "./browser.js";
import { guardRenderPage } from "./guard.js";
import { fileUrl, renderHtml } from "./png.js";
import { tmpFile, type Design } from "../store.js";

type Json = Record<string, unknown>;
export type InkFinding = { check: string; level: string; item: string; message: string };
type Box = { x: number; y: number; x2: number; y2: number };
type Mask = { w: number; m: Uint8Array; n: number; alpha: number; box: Box | null };
// What the page sends back: the mask as base64, since a plain array of millions of numbers takes seconds to cross.
type PackedMask = Omit<Mask, "m"> & { m: string };

function index(items: unknown, out: Map<string, Json>): void {
  for (const it of (items as Json[]) ?? []) {
    if (!it || typeof it !== "object" || it.visible === false) continue;
    out.set(String(it.id), it);
    index(it.items ?? it.children, out);
  }
}

// Half-resolution alpha mask of one screenshot (runs in the page).
async function maskOf(url: string): Promise<PackedMask> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = Math.ceil(img.width / 2);
  const h = Math.ceil(img.height / 2);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const m = new Uint8Array(w * h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0, alpha = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = d[(y * w + x) * 4 + 3];
    if (a > 60) {
      m[y * w + x] = 1; n++; alpha += a;
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
  }
  let bin = "";
  for (let i = 0; i < m.length; i += 0x8000) bin += String.fromCharCode(...m.subarray(i, i + 0x8000));
  return { w, m: btoa(bin), n, alpha: n ? alpha / n : 0, box: n ? { x: x0, y: y0, x2: x1, y2: y1 } : null };
}

// Pixels painted by both masks and not hidden by one of the masks painted between them.
function shared(A: Mask, B: Mask, over: Mask[]): number {
  if (!A.box || !B.box) return 0;
  let n = 0;
  for (let y = Math.max(A.box.y, B.box.y); y <= Math.min(A.box.y2, B.box.y2); y++)
    for (let x = Math.max(A.box.x, B.box.x); x <= Math.min(A.box.x2, B.box.x2); x++) {
      const i = y * A.w + x;
      if (A.m[i] && B.m[i] && !over.some((C) => C.m[i])) n++;
    }
  return n;
}

// Share of A's ink box that any of the masks paints.
function fillOf(A: Mask, ...Bs: Mask[]): number {
  if (!A.box) return 0;
  let n = 0, t = 0;
  for (let y = A.box.y; y <= A.box.y2; y += 2) for (let x = A.box.x; x <= A.box.x2; x += 2) { t++; if (Bs.some((B) => B.m[y * A.w + x])) n++; }
  return t ? n / t : 0;
}

const area = (b: Box): number => (b.x2 - b.x) * (b.y2 - b.y);
const joinBoxes = (ms: Mask[]): Box => {
  const bs = ms.map((m) => m.box as Box);
  return { x: Math.min(...bs.map((b) => b.x)), y: Math.min(...bs.map((b) => b.y)), x2: Math.max(...bs.map((b) => b.x2)), y2: Math.max(...bs.map((b) => b.y2)) };
};

export async function inkFindings(design: Design): Promise<InkFinding[] | null> {
  const d = design as unknown as { format?: string; width?: number; height?: number; items?: unknown };
  const { width, height } = pageOf(d.format ?? "story", d.width, d.height);
  const items = new Map<string, Json>();
  index(d.items, items);
  let browser;
  try {
    browser = await getOrLaunchBrowser();
  } catch {
    return null;
  }
  const pageFile = tmpFile(".html");
  fs.writeFileSync(pageFile, renderHtml(design), "utf-8");
  const page = await browser.newPage({ viewport: { width, height } });
  const masks = new Map<string, Mask>();
  try {
    await guardRenderPage(page, pageFile);
    await page.goto(fileUrl(pageFile), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // Leaf items only: a group's own box is its children's.
    const ids: string[] = await page.evaluate(() => Array.from(document.querySelectorAll("#stage [data-id]"))
      .filter((el) => !el.querySelector("[data-id]")).map((el) => el.getAttribute("data-id") as string));
    const clip = await page.locator("#stage .blum-stage").boundingBox();
    if (!clip) return null;
    for (const id of ids) {
      await page.evaluate((target) => {
        const stage = document.querySelector("#stage .blum-stage") as HTMLElement;
        for (const el of [document.documentElement, document.body, stage]) el.style.background = "transparent";
        stage.style.visibility = "hidden";
        // Reset the previous capture first: a visible descendant would still paint.
        for (const el of Array.from(stage.querySelectorAll<HTMLElement>("*"))) el.style.visibility = "";
        for (const el of Array.from(stage.querySelectorAll<HTMLElement>("[data-id]"))) el.style.visibility = "hidden";
        const one = stage.querySelector<HTMLElement>(`[data-id="${CSS.escape(target)}"]`);
        if (!one) return;
        one.style.visibility = "visible";
        for (const el of Array.from(one.querySelectorAll<HTMLElement>("*"))) el.style.visibility = "visible";
      }, id);
      const shot = await page.screenshot({ omitBackground: true, clip });
      const packed = await page.evaluate(maskOf, "data:image/png;base64," + shot.toString("base64"));
      masks.set(id, { ...packed, m: new Uint8Array(Buffer.from(packed.m, "base64")) });
    }
  } finally {
    await page.close().catch(() => {});
    try {
      fs.unlinkSync(pageFile);
    } catch {
      // temp page stays; the OS temp dir is not part of the product
    }
  }

  const out: InkFinding[] = [];
  const texts = [...masks.keys()].filter((id) => items.get(id)?.type === "text");
  const others = [...masks.keys()].filter((id) => items.get(id)?.type !== "text");
  // Masks are in paint order: an opaque item painted between two others hides where they touch.
  const order = [...masks.keys()];
  const between = (a: string, b: string): Mask[] => {
    const [lo, hi] = [order.indexOf(a), order.indexOf(b)].sort((x, y) => x - y);
    return order.slice(lo + 1, hi).map((id) => masks.get(id) as Mask).filter((C) => C.alpha >= 170);
  };
  for (let i = 0; i < texts.length; i++) {
    const a = texts[i];
    const A = masks.get(a) as Mask;
    if (!A.box) continue;
    const props = (items.get(a)?.props ?? {}) as Json;
    const size = Number(props.size ?? 64);
    for (const b of texts.slice(i + 1)) {
      // A big ornament layered with a text, like a watermark ampersand (three letters at most, twice the size), is on purpose.
      const sizeB = Number(((items.get(b)?.props ?? {}) as Json).size ?? 64);
      const ornament = (behind: Json, front: number) => String(behind.text ?? "").trim().length <= 3 && Number(behind.size ?? 64) >= 2 * front;
      if (ornament(props, sizeB) || ornament((items.get(b)?.props ?? {}) as Json, size)) continue;
      if (shared(A, masks.get(b) as Mask, between(a, b)) > 30) {
        out.push({ check: "text_text", level: "error", item: a, message: `'${a}' and '${b}': the letters touch on the page; move one or shrink it` });
      }
    }
    for (const b of others) {
      const B = masks.get(b) as Mask;
      const shape = items.get(b) ?? {};
      const fill = ((shape.props ?? {}) as Json).fill;
      // See-through scrims and gradient washes are a legibility matter, not a collision.
      // Photos too: a text over a picture is judged by contrast, and their edges misfire.
      if (!B.box || B.alpha < 170 || (shape.type === "shape" && typeof fill === "object")) continue;
      if (shape.type === "photo" || shape.type === "image") continue;
      const n = shared(A, B, between(a, b));
      if (!n) continue;
      // A panel can be several shapes of one colour, like an arch made of a circle and a box.
      const same = others
        .filter((c) => c !== b && typeof fill === "string" && items.get(c)?.type === "shape" && ((items.get(c)?.props ?? {}) as Json).fill === fill)
        .map((c) => masks.get(c) as Mask)
        .filter((C) => C.box);
      const alone = fillOf(A, B);
      const joined = same.length && alone < 0.9 ? fillOf(A, B, ...same) : 0;
      const covers = Math.max(alone, joined);
      const panelBox = joined > alone ? joinBoxes([B, ...same]) : B.box;
      const pageSized = (B.box.x2 - B.box.x) * 2 >= width * 0.95 && (B.box.y2 - B.box.y) * 2 >= height * 0.6;
      if (covers >= 0.9) {
        // Text on a panel: keep a margin of a quarter of the font size to the panel edge.
        const chars = String(props.text ?? "").trim().length;
        if (pageSized || (chars <= 3 && area(panelBox) < 8 * area(A.box))) continue;
        const gap = 2 * Math.min(A.box.x - panelBox.x, A.box.y - panelBox.y, panelBox.x2 - A.box.x2, panelBox.y2 - A.box.y2);
        if (gap < 0.25 * size) {
          out.push({ check: "cramped", level: "warn", item: a, message: `'${a}' sits ${Math.max(0, Math.round(gap))} px from the edge of '${b}' (keep at least ${Math.round(0.25 * size)} px): enlarge '${b}' or shrink the text` });
        }
      } else if (n / A.n > 0.01 || (area(B.box) < 1.5 * area(A.box) && n >= 3)) {
        out.push({ check: "collision", level: "warn", item: a, message: `'${a}' letters touch '${b}' on the page: move one apart` });
      }
    }
  }
  return out;
}
