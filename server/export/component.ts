// Component workshop: an agent's html, css and js drawn once to a transparent PNG in a closed headless page.
// The script runs here only; the design keeps the picture.
import fs from "node:fs";
import { inflateSync } from "node:zlib";
import { getOrLaunchBrowser } from "./browser.js";
import { readTexts, recordCanvasTexts, type ComponentText } from "./component-texts.js";
import { guardRenderPage } from "./guard.js";
import { fileUrl, fontsCssFileUrls } from "./png.js";
import { tmpFile } from "../store.js";

export const COMPONENT_MAX_SIDE = 4000;
export const COMPONENT_WAIT_MS = 5000;
// 2x for sharpness, less for a big component: a 4000 px square stays at 16 M pixels.
const MAX_PIXELS = 16_000_000;

export interface ComponentSource {
  html: string;
  css: string;
  js: string;
  width: number;
  height: number;
}

export interface RenderedComponent {
  png: Buffer;
  blocked: string[];
  errors: string[];
  texts: ComponentText[];
}

function pageHtml(src: ComponentSource, w: number, h: number): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="x-dns-prefetch-control" content="off">
<style>${fontsCssFileUrls()}</style>
<style>html,body{margin:0;padding:0;background:transparent;width:${w}px;height:${h}px;overflow:hidden;}</style>
<style>${src.css}</style>
</head><body>${src.html}</body></html>`;
}

// A transparent pixel is four zero bytes and every PNG filter maps zero rows to zero rows,
// so an RGBA picture is empty exactly when its unpacked rows hold nothing but filter bytes.
export function isBlankPng(png: Buffer): boolean {
  if (png[24] !== 8 || png[25] !== 6) return false; // not 8-bit RGBA: never claim empty
  const width = png.readUInt32BE(16);
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = 1 + width * 4;
  for (let i = 0; i < raw.length; i++) if (i % stride !== 0 && raw[i] !== 0) return false;
  return true;
}

// hideTexts leaves the texts out of the picture: the caller places them as text items.
export async function renderComponent(src: ComponentSource, hideTexts: boolean): Promise<RenderedComponent> {
  const w = Math.max(1, Math.round(src.width));
  const h = Math.max(1, Math.round(src.height));
  const scale = Math.min(2, Math.sqrt(MAX_PIXELS / (w * h)));
  const file = tmpFile(".html");
  fs.writeFileSync(file, pageHtml(src, w, h), "utf-8");
  const blocked: string[] = [];
  const errors: string[] = [];
  // A dead proxy catches what the route cannot see (preconnects, worker sockets): nothing reaches a real host.
  const context = await (await getOrLaunchBrowser()).newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: scale,
    proxy: { server: "http://127.0.0.1:9" },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // On the context, not the page: a popup is a page of its own, and the page's guard never sees it.
    await context.route("**/*", (route) => route.abort());
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    // Peer connections send UDP the route never sees: gone in every frame and popup before any agent code runs.
    await context.addInitScript(() => {
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) delete (window as unknown as Record<string, unknown>)[name];
    });
    await context.addInitScript(recordCanvasTexts, hideTexts);
    let texts: ComponentText[] = [];
    const page = await context.newPage();
    page.on("pageerror", (e) => {
      if (errors.length < 10) errors.push(e.message.slice(0, 300));
    });
    await guardRenderPage(page, file, blocked);
    const draw = async (): Promise<Buffer> => {
      await page.goto(fileUrl(file), { waitUntil: "load", timeout: 0 });
      if (src.js) await page.addScriptTag({ content: src.js });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {})));
        await (window as unknown as { componentReady?: unknown }).componentReady;
      });
      texts = await page.evaluate(readTexts, hideTexts);
      return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h }, timeout: 0 });
    };
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the component did not finish drawing within ${COMPONENT_WAIT_MS / 1000} s (a script that never ends, or window.componentReady never settled)`)), COMPONENT_WAIT_MS);
    });
    const png = await Promise.race([draw(), late]);
    return { png, blocked, errors, texts };
  } finally {
    clearTimeout(timer);
    await context.close().catch(() => {});
    fs.rmSync(file, { force: true });
  }
}
