// Text measurement in the export page: canvas measureText over our fonts.
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import { fileUrl } from "./png.js";
import { getOrLaunchBrowser } from "./browser.js";
import { guardRenderPage } from "./guard.js";
import { fontsDir, renderFontsCss } from "../paths.js";

let page: Page | null = null;
let ready: Promise<Page> | null = null;

async function measurePage(): Promise<Page> {
  if (page && !page.isClosed()) return page;
  if (!ready) {
    ready = (async () => {
      const browser = await getOrLaunchBrowser();
      const p = await browser.newPage();
      // Same font files as the export page, pointed at local files. A real
      // file:// page (not setContent): opaque origins cannot load file fonts.
      const css = fs.readFileSync(renderFontsCss(), "utf-8").split("/assets/fonts/").join(`${fileUrl(fontsDir())}/`);
      const file = path.join(tmpdir(), `blum-measure-${process.pid}.html`);
      fs.writeFileSync(
        file,
        `<!doctype html><html><head><style>${css}</style></head><body><canvas id="c"></canvas></body></html>`,
        "utf-8",
      );
      await guardRenderPage(p, file);
      await p.goto(fileUrl(file), { waitUntil: "load" });
      await p.evaluate(() => document.fonts.ready.then(() => {}));
      page = p;
      ready = null;
      return p;
    })().catch((e: Error) => {
      ready = null; // a failed start is tried again at the next measure, not kept failed
      throw e;
    });
  }
  return ready;
}

// Greedy word wrap at `maxWidth` (explicit newlines kept): line count and the
// widest line, or null when the family is unknown.
export async function wrapText(
  text: string,
  font: string,
  size: number,
  weight: number,
  italic: boolean,
  letterSpacing: number,
  maxWidth: number,
): Promise<{ lines: number; widest: number } | null> {
  if (!text || !(size > 0)) return { lines: 0, widest: 0 };
  const p = await measurePage();
  return p.evaluate(
    async ([t, family, px, w, style, ls, max]) => {
      const canvas = document.getElementById("c") as unknown as { getContext(k: string): CanvasRenderingContext2D };
      const ctx = canvas.getContext("2d");
      try {
        const faces = await document.fonts.load(`${style} ${w} ${px}px "${family}"`, t);
        if (!faces.length) return null;
      } catch {
        return null;
      }
      ctx.font = `${style} ${w} ${px}px "${family}"`;
      try {
        (ctx as unknown as { letterSpacing: string }).letterSpacing = `${ls}px`;
      } catch {
        // older engine: measure without tracking
      }
      let lines = 0;
      let widest = 0;
      for (const para of t.split("\n")) {
        let line = "";
        for (const word of para.split(/\s+/).filter(Boolean)) {
          const next = line ? `${line} ${word}` : word;
          if (line && ctx.measureText(next).width > Number(max)) {
            widest = Math.max(widest, ctx.measureText(line).width);
            lines++;
            line = word;
          } else {
            line = next;
          }
        }
        widest = Math.max(widest, ctx.measureText(line).width);
        lines++;
      }
      return { lines, widest };
    },
    [text, font, size, weight, italic ? "italic" : "normal", letterSpacing, maxWidth] as unknown as string,
  );
}
