// Stock photos: the keys of Blum Assets, Pexels and Pixabay, search, and
// stock-id resolution. Blum Assets itself is in blum-assets.ts.
// Keys live in the user's .env (see envFile) and never leave the server: the
// HTTP API reports only which services have one, never the value.
import fs from "node:fs";
import path from "node:path";
import { blumAccess, blumResolver, blumSearch, isBlumRef, resolveBlumAsset } from "./blum-assets.js";
import { downloadImage, type ResolveFn } from "./download.js";
import { designsDir, envFile, reloadDotEnv } from "./paths.js";
import { withDesignLock } from "./store.js";

export const STOCK_SERVICES = ["blum", "pexels", "pixabay"] as const;
export type StockService = (typeof STOCK_SERVICES)[number];

// A key the service refused: shown as "invalid key", not a network error.
export class InvalidStockKey extends Error {}

export interface StockPhoto {
  id: string;
  description: string;
  type?: string; // Blum Assets only: photograph, icon, artwork, texture...
  width: number;
  height: number;
  color?: string;
  photographer: string;
  page: string;
  url: string;
}

export interface ResolvedStock {
  url: string;
  photographer: string;
  page: string;
  license?: string;
  attribution?: string; // the line to print when the licence asks for one
}

/* ---- keys ---- */

const ENV_NAMES: Record<StockService, string> = { blum: "BLUM_ASSETS_API_KEY", pexels: "PEXELS_API_KEY", pixabay: "PIXABAY_API_KEY" };

// Keys are one token of letters, digits, - or _: anything else (a newline, a
// quote, "=") could write extra lines into .env, so it is refused.
export function isValidStockKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{8,200}$/.test(key);
}

// .env is loaded at start (loadDotEnv) and read again here, so a key saved in Settings reaches a running agent.
export function readKeys(): Record<StockService, string> {
  reloadDotEnv([...Object.values(ENV_NAMES), "BLUM_ASSETS_URL"]);
  return {
    blum: (process.env.BLUM_ASSETS_API_KEY ?? "").trim(),
    pexels: (process.env.PEXELS_API_KEY ?? "").trim(),
    pixabay: (process.env.PIXABAY_API_KEY ?? "").trim(),
  };
}

export function stockStatus(): Record<StockService, boolean> {
  const keys = readKeys();
  return { blum: Boolean(keys.blum), pexels: Boolean(keys.pexels), pixabay: Boolean(keys.pixabay) };
}

// Writes the key into the user's .env (other lines kept), then into this
// process. An empty key removes the line. Callers validate with isValidStockKey.
export function setStockKey(service: StockService, key: string): Promise<unknown> {
  const name = ENV_NAMES[service];
  const clean = key.trim();
  if (clean && !isValidStockKey(clean)) return Promise.reject(new Error("invalid key format"));
  // One lock for the file, like design writes, so concurrent saves never interleave.
  return withDesignLock("stock-settings", () => {
    const file = envFile();
    let lines: string[] = [];
    try {
      lines = fs.readFileSync(file, "utf-8").split(/\r?\n/);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    lines = lines.filter((line) => !line.startsWith(`${name}=`));
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    if (clean) lines.push(`${name}=${clean}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, lines.join("\n") + "\n", { mode: 0o600 }); // owner-only on Linux/macOS
    fs.renameSync(tmp, file);
    if (clean) process.env[name] = clean;
    else delete process.env[name];
  });
}

// The first Settings version kept keys in <designs>/.settings/keys.json: move
// them into .env once (never over a key already set), then delete that file.
// A key in an unexpected format keeps the file so nothing is ever lost.
export async function migrateLegacyKeys(): Promise<void> {
  const legacy = path.join(designsDir(), ".settings", "keys.json");
  let old: Record<string, unknown>;
  try {
    old = JSON.parse(fs.readFileSync(legacy, "utf-8")) as Record<string, unknown>;
  } catch {
    return; // no legacy file (or unreadable): nothing to move
  }
  if (!old || typeof old !== "object") return; // not a key file: leave it alone
  // Runs at start: a failure here is reported, it never stops the Studio from starting.
  try {
    let keep = false;
    for (const service of STOCK_SERVICES) {
      const key = typeof old[service] === "string" ? (old[service] as string).trim() : "";
      if (!key || process.env[ENV_NAMES[service]]) continue;
      if (isValidStockKey(key)) await setStockKey(service, key);
      else keep = true;
    }
    if (keep) console.error(`[blum] ${legacy}: a key has an unexpected format, kept the file, paste it in Settings`);
    else fs.unlinkSync(legacy);
  } catch (e) {
    console.error(`[blum] ${legacy}: could not move the keys into .env (${(e as Error).message}), kept the file`);
  }
}

/* ---- service calls ---- */

// Tests point these at a local server; the defaults are the official hosts.
const STOCK_TIMEOUT_MS = 15000;

// Every call to a photo service: one that hangs costs the agent 15 s, not the whole call.
export function stockFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(STOCK_TIMEOUT_MS) }).catch((e: Error) => {
    throw e.name === "TimeoutError" ? new Error(`no answer in ${STOCK_TIMEOUT_MS / 1000} s`) : e;
  });
}

// 401 and 403 mean a wrong key. Pixabay says it with a 400 "Invalid or missing API key".
async function refuseFailed(res: Response): Promise<void> {
  if (res.status === 401 || res.status === 403) throw new InvalidStockKey("invalid key");
  if (res.status === 400 && /key/i.test(await res.text())) throw new InvalidStockKey("invalid key");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

function pexelsBase(): string {
  return process.env.PEXELS_API_BASE ?? "https://api.pexels.com/v1";
}

function pixabayBase(): string {
  return process.env.PIXABAY_API_BASE ?? "https://pixabay.com/api";
}

async function pexelsSearch(key: string, query: string, perPage: number): Promise<StockPhoto[]> {
  // Docs: https://www.pexels.com/api/documentation/#photos-search
  const url = `${pexelsBase()}/search?query=${encodeURIComponent(query)}&per_page=${perPage}`;
  const res = await stockFetch(url, { headers: { Authorization: key } });
  await refuseFailed(res);
  const body = (await res.json()) as { photos?: Array<Record<string, unknown>> };
  return (body.photos ?? []).map((p) => {
    const src = (p.src ?? {}) as Record<string, unknown>;
    return {
      id: `pexels:${String(p.id)}`,
      description: String(p.alt ?? ""),
      width: Number(p.width),
      height: Number(p.height),
      color: typeof p.avg_color === "string" ? p.avg_color : undefined,
      photographer: String(p.photographer ?? ""),
      page: String(p.url ?? ""),
      url: String(src.large2x ?? src.original ?? ""),
    };
  });
}

async function pixabaySearch(key: string, query: string, perPage: number): Promise<StockPhoto[]> {
  // Docs: https://pixabay.com/api/docs/
  const url = `${pixabayBase()}/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&image_type=photo&safesearch=true&per_page=${perPage}`;
  const res = await stockFetch(url);
  await refuseFailed(res);
  const body = (await res.json()) as { hits?: Array<Record<string, unknown>> };
  return (body.hits ?? []).map((h) => ({
    id: `pixabay:${String(h.id)}`,
    description: String(h.tags ?? ""),
    width: Number(h.imageWidth),
    height: Number(h.imageHeight),
    photographer: String(h.user ?? ""),
    page: String(h.pageURL ?? ""),
    url: String(h.largeImageURL ?? h.webformatURL ?? ""),
  }));
}

export interface StockSearchResult {
  rows: StockPhoto[];
  notes: string[];
}

export async function searchStockPhotos(query: string): Promise<StockSearchResult> {
  const keys = readKeys();
  const rows: StockPhoto[] = [];
  const notes: string[] = [];
  const tryService = async (service: StockService, call: () => Promise<StockPhoto[]>): Promise<StockPhoto[]> => {
    try {
      return await call();
    } catch (e) {
      notes.push(`${service} unavailable: ${(e as Error).message}`);
      return [];
    }
  };
  let access: ReturnType<typeof blumAccess> | Error;
  try {
    access = blumAccess();
  } catch (e) {
    access = e as Error; // an address that cannot be used becomes the service's note
  }
  if (!access && !keys.pexels && !keys.pixabay) {
    notes.push("no stock photo service is set: paste a Blum Assets, Pexels or Pixabay key in Settings");
    return { rows, notes };
  }
  // Asked together, kept in order: the Blum Labs library first.
  const found = await Promise.all([
    access ? tryService("blum", async () => { if (access instanceof Error) throw access; return blumSearch(access, query, 10); }) : [],
    keys.pexels ? tryService("pexels", () => pexelsSearch(keys.pexels, query, 10)) : [],
    keys.pixabay ? tryService("pixabay", () => pixabaySearch(keys.pixabay, query, 10)) : [],
  ]);
  return { rows: found.flat(), notes };
}

// One tiny search proves the key: 401/403 mean it is wrong.
export async function probeStock(service: StockService, key: string): Promise<string> {
  try {
    if (service === "blum") await blumSearch(blumAccess(key)!, "a", 1);
    else if (service === "pexels") await pexelsSearch(key, "a", 1);
    else await pixabaySearch(key, "a", 3); // Pixabay's per_page minimum is 3
    return "connected";
  } catch (e) {
    if (e instanceof InvalidStockKey) return "invalid key";
    return `unavailable: ${(e as Error).message}`;
  }
}

/* ---- stock id resolution ---- */

const STOCK_REF = /^(pexels|pixabay):(\d+)$/;

export function isStockRef(source: string): boolean {
  return STOCK_REF.test(source) || isBlumRef(source);
}

export async function resolveStockPhoto(ref: string): Promise<ResolvedStock> {
  if (isBlumRef(ref)) return resolveBlumAsset(ref);
  const m = STOCK_REF.exec(ref);
  if (!m) throw new Error(`not a stock photo id: '${ref}'`);
  const service = m[1] as StockService;
  const id = m[2];
  const key = readKeys()[service];
  if (!key) throw new Error(`${service} key is not set (add it in Settings)`);
  if (service === "pexels") return resolvePexels(id, key);
  return resolvePixabay(id, key);
}

async function resolvePexels(id: string, key: string): Promise<ResolvedStock> {
  // Docs: https://www.pexels.com/api/documentation/#photos-get-specific
  const res = await stockFetch(`${pexelsBase()}/photos/${encodeURIComponent(id)}`, { headers: { Authorization: key } });
  await refuseFailed(res);
  const p = (await res.json()) as Record<string, unknown>;
  const src = (p.src ?? {}) as Record<string, unknown>;
  return {
    url: String(src.large2x ?? src.original ?? ""),
    photographer: String(p.photographer ?? ""),
    page: String(p.url ?? ""),
  };
}

async function resolvePixabay(id: string, key: string): Promise<ResolvedStock> {
  // Docs: https://pixabay.com/api/docs/
  const res = await stockFetch(`${pixabayBase()}/?key=${encodeURIComponent(key)}&id=${encodeURIComponent(id)}`);
  await refuseFailed(res);
  const body = (await res.json()) as { hits?: Array<Record<string, unknown>> };
  const h = (body.hits ?? [])[0];
  if (!h) throw new Error("photo not found");
  return {
    url: String(h.largeImageURL ?? h.webformatURL ?? ""),
    photographer: String(h.user ?? ""),
    page: String(h.pageURL ?? ""),
  };
}

// Tests swap the resolver so a local fake server can serve the bytes; the
// default keeps the SSRF guard for the public stock hosts.
let imageResolve: ResolveFn | undefined;

export function setStockImageResolver(resolve: ResolveFn | undefined): void {
  imageResolve = resolve;
}

export function downloadStockImage(url: string): Promise<Buffer> {
  return downloadImage(url, imageResolve ?? blumResolver(url));
}
