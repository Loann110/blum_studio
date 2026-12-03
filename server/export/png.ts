// Export: design JSON -> PNG via the shared renderer screenshotted in
// Chromium. The HTML embeds the same render bundle and CSS the gallery
// uses, so the editor, the gallery and the PNG show the same pixels.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { getPage, pageCount, pageOf } from "../../ui/engine/index.js";
import { getOrLaunchBrowser } from "./browser.js";
import { guardRenderPage } from "./guard.js";
import { assetsDir, designsDir, fontsDir, mediaDir, renderBundle, renderCss, renderFontsCss } from "../paths.js";
import { designPath, getDesign, tmpFile, type Design } from "../store.js";

// file:///C:/x on Windows and file:///tmp/x on Linux: "file:///" + path gave four slashes there.
export function fileUrl(p: string): string {
  return pathToFileURL(path.resolve(p)).href;
}

export function fontsCssFileUrls(): string {
  const css = fs.readFileSync(renderFontsCss(), "utf-8");
  return css.split("/assets/fonts/").join(`${fileUrl(fontsDir())}/`);
}

// Standalone document drawing one page, or several one under the other, at
// the page size (wrapWidthPx overrides the box width in CSS px: the PDF
// export lays out at paper size). Each page is a single-page design.
export function renderHtml(design: Design | Design[], wrapWidthPx?: number): string {
  const pages = Array.isArray(design) ? design : [design];
  const d = pages[0] as unknown as { format?: string; width?: number; height?: number };
  const { width } = pageOf(d.format ?? "story", d.width, d.height);
  const box = wrapWidthPx ?? width;
  const bundle = fs.readFileSync(renderBundle(), "utf-8");
  const css = fs.readFileSync(renderCss(), "utf-8");
  const fonts = fontsCssFileUrls();
  // Every "<" escaped: "</script" ends the script and "<!--<script" keeps it open past its end.
  const payload = JSON.stringify(pages).replace(/</g, "\\u003c");
  const assetsBase = fileUrl(assetsDir());
  const mediaBase = fileUrl(mediaDir());
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>${fonts}</style>
<style>html,body{margin:0;padding:0;background:#fff;}#wrap{width:${box}px;}.sheet+.sheet{break-before:page;}</style>
<style>${css}</style>
</head><body><div id="wrap">${pages.map((_, i) => `<div class="sheet"><div class="stage"${i === 0 ? ' id="stage"' : ""}></div></div>`).join("")}</div>
<script>${bundle}</script>
<script>
var pages = ${payload};
var stages = document.querySelectorAll('.stage');
// Safe: the payload escapes every "<", and renderDesign escapes every design string.
for (var i = 0; i < pages.length; i++) {
  stages[i].innerHTML = BlumRender.renderDesign(pages[i], {assetsBase: ${JSON.stringify(assetsBase)}, mediaBase: ${JSON.stringify(mediaBase)}});
}
</script></body></html>`;
}

async function screenshotDesign(design: Design, target: string | null, waitMs: number): Promise<string> {
  const d = design as unknown as { format?: string; width?: number; height?: number };
  const page2 = pageOf(d.format ?? "story", d.width, d.height);
  const { width, height } = page2;
  const out = target ?? tmpFile(".png");
  const html = renderHtml(design);
  const pageFile = tmpFile(".html");
  fs.writeFileSync(pageFile, html, "utf-8");
  const browser = await getOrLaunchBrowser();
  // Print pages lay out at 150 design px/inch: capture at 2x = 300 dpi.
  const deviceScaleFactor = page2.kind === "print" ? 2 : 1;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  try {
    await guardRenderPage(page, pageFile);
    await page.goto(fileUrl(pageFile), { waitUntil: "load" });
    // Web fonts shift glyphs after load: wait for them before the shot
    // so exports and text measurement share the same font state.
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(waitMs);
    await page.locator("#stage .blum-stage").screenshot({ path: out });
  } finally {
    await page.close().catch(() => {});
    try {
      fs.unlinkSync(pageFile);
    } catch {
      // temp page stays; the OS temp dir is not part of the product
    }
  }
  return out;
}

// Render one page of a design to PNG at its page size (print: 2x = 300 dpi).
export async function exportPng(id: string, out?: string | null, page = 1): Promise<string> {
  const design = getDesign(id);
  const target = out ?? pngPath(id, design, page);
  return screenshotDesign(getPage(design, page), target, 1200);
}

// <id>.png for a single page, <id>-p<n>.png for a page of several.
export function pngPath(id: string, design: Design, page: number): string {
  return path.join(designsDir(), pageCount(design) > 1 ? `${id}-p${page}.png` : `${id}.png`);
}

// Screenshot one design dict.
export async function exportPngDesign(design: Design, out?: string | null): Promise<string> {
  return screenshotDesign(design, out ?? null, 1200);
}

export { designPath };
