// Render guard: Chromium may only load our files, data: and public http(s).
import path from "node:path";
import type { Page } from "playwright-core";
import { resolvePublicAddresses } from "../download.js";
import { assetsDir, mediaDir } from "../paths.js";

// Windows paths ignore case, and Chromium asks for C:/ where the cwd may say c:/.
function key(p: string): string {
  return process.platform === "win32" ? p.toLowerCase() : p;
}

function inside(file: string, dir: string): boolean {
  const f = key(file);
  const d = key(dir);
  return f === d || f.startsWith(d + path.sep);
}

function filePath(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "file:") return null;
  if (u.host !== "" && u.host !== "localhost") return null;
  let p: string;
  try {
    p = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return path.resolve(p);
}

// Our fonts, textures, stickers and media: anything else stays out.
export function isAllowedFileUrl(url: string): boolean {
  const p = filePath(url);
  if (!p) return false;
  return inside(p, path.resolve(assetsDir())) || inside(p, path.resolve(mediaDir()));
}

// With a `blocked` list the page is closed to the network too (agent code runs in it): every http(s) or socket
// request is aborted and its address noted there.
export async function guardRenderPage(page: Page, allowedFile?: string, blocked?: string[]): Promise<void> {
  const extra = allowedFile ? path.resolve(allowedFile) : null;
  const refuse = async (url: string, abort: () => Promise<void>): Promise<void> => {
    if (blocked && blocked.length < 20) blocked.push(url.slice(0, 200));
    await abort();
  };
  if (blocked) await page.routeWebSocket(/.*/, (ws) => refuse(ws.url(), async () => ws.close()));
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || (blocked && url.startsWith("blob:"))) {
      await route.continue();
      return;
    }
    if (url.startsWith("file:")) {
      const p = filePath(url);
      if (isAllowedFileUrl(url) || (p && extra !== null && key(p) === key(extra))) {
        await route.continue();
      } else {
        await refuse(url, () => route.abort());
      }
      return;
    }
    if (blocked) {
      await refuse(url, () => route.abort());
      return;
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      try {
        await resolvePublicAddresses(new URL(url).hostname);
        await route.continue();
      } catch {
        await route.abort();
      }
      return;
    }
    await route.abort();
  });
}
