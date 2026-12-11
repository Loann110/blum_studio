// Blum Assets: the Blum Labs image library, read through its API with the
// key of an account, like the other stock services. The key is set in
// Settings (BLUM_ASSETS_API_KEY in the user's .env). BLUM_ASSETS_URL points
// at another instance, such as one running on this machine, which may need
// no key.
import dns from "node:dns";
import { resolvePublicAddresses, type ResolveFn } from "./download.js";
import { reloadDotEnv } from "./paths.js";
import { InvalidStockKey, stockFetch, type ResolvedStock, type StockPhoto } from "./stock.js";
import { studioVersion } from "./version.js";

const PUBLIC_LIBRARY = "https://assets.blummaker.com";
const BLUM_REF = /^blum:([A-Za-z0-9_]{4,64})$/;

export function isBlumRef(source: string): boolean {
  return BLUM_REF.test(source);
}

export interface BlumAccess {
  base: URL;
  key: string; // empty for an instance that asks for none
}

// Null when Blum Assets is not set: neither a key nor an address of one's
// own. An address that cannot be used is an error to show, not a silent "no
// results".
export function blumAccess(given?: string): BlumAccess | null {
  reloadDotEnv(["BLUM_ASSETS_API_KEY", "BLUM_ASSETS_URL"]);
  const key = given ?? (process.env.BLUM_ASSETS_API_KEY ?? "").trim();
  const raw = (process.env.BLUM_ASSETS_URL ?? "").trim();
  if (!key && !raw) return null;
  let base: URL;
  try {
    base = new URL(raw || PUBLIC_LIBRARY);
  } catch {
    throw new Error("BLUM_ASSETS_URL is not a URL");
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error("BLUM_ASSETS_URL must start with http:// or https://");
  return { base, key };
}

// Named, so the library can tell Blum Studio from unknown programs.
function request(access: BlumAccess, path: string, redirect: "follow" | "manual" = "follow"): Promise<Response> {
  const headers: Record<string, string> = { "User-Agent": `blum-studio/${studioVersion()}` };
  if (access.key) headers.Authorization = `Bearer ${access.key}`;
  return stockFetch(`${access.base.origin}${path}`, { headers, redirect });
}

function refuse(res: Response): never {
  if (res.status === 401 || res.status === 403) throw new InvalidStockKey("invalid key");
  if (res.status === 404) throw new Error("image not found");
  if (res.status === 429) throw new Error("the key has used its requests for now (HTTP 429)");
  throw new Error(`HTTP ${res.status}`);
}

async function api(access: BlumAccess, path: string): Promise<Record<string, unknown>> {
  const res = await request(access, path);
  if (!res.ok) refuse(res);
  return (await res.json()) as Record<string, unknown>;
}

// Docs: https://assets.blummaker.com/docs/api. Results come most relevant first.
export async function blumSearch(access: BlumAccess, query: string, perPage: number): Promise<StockPhoto[]> {
  const body = await api(access, `/api/v1/search?q=${encodeURIComponent(query)}&limit=${perPage}`);
  const results = Array.isArray(body.results) ? (body.results as Array<Record<string, unknown>>) : [];
  return results.map((a) => {
    // A small copy anyone can load; the file itself comes through import_image('blum:<id>').
    const thumb = typeof a.thumbnail === "string" ? a.thumbnail : "";
    const size = Array.isArray(a.size) ? a.size : [];
    const colors = Array.isArray(a.colors) ? a.colors : [];
    const id = String(a.id);
    return {
      id: `blum:${id}`,
      description: String(a.title ?? ""),
      // The library also holds icons, artwork and textures: the row says which.
      type: typeof a.type === "string" ? a.type : undefined,
      width: Number(size[0]),
      height: Number(size[1]),
      color: typeof colors[0] === "string" ? colors[0] : undefined,
      photographer: "",
      page: `${access.base.origin}/assets/${id}`,
      url: thumb,
      thumb,
    };
  });
}

export async function resolveBlumAsset(ref: string): Promise<ResolvedStock> {
  const m = BLUM_REF.exec(ref);
  if (!m) throw new Error(`not a Blum Assets id: '${ref}'`);
  const access = blumAccess();
  if (!access) throw new Error("Blum Assets key is not set (add it in Settings)");
  const a = await api(access, `/api/v1/assets/${m[1]}`);
  // The download answers with the address of the file, which needs no key.
  // The original: a photo cropped to fill a page needs more pixels than the
  // page has, and the library's 1600 px copy printed soft on an A4 poster.
  const asked = await request(access, `/api/v1/assets/${encodeURIComponent(m[1])}/download?size=original`, "manual");
  const location = asked.headers.get("location");
  if (asked.status < 300 || asked.status > 399 || !location) refuse(asked);
  const info = (a.license_info ?? {}) as Record<string, unknown>;
  const source = (info.source ?? {}) as Record<string, unknown>;
  return {
    url: new URL(location, access.base).toString(),
    photographer: String(a.author ?? ""),
    page: typeof source.url === "string" && source.url ? source.url : `${access.base.origin}/assets/${m[1]}`,
    license: typeof a.license === "string" ? a.license : undefined,
    attribution: info.attribution_required === true && typeof info.attribution === "string" ? info.attribution : undefined,
  };
}

// An instance the user points at with BLUM_ASSETS_URL may run on this
// machine: its host is the one private address a download may reach. Any
// other host keeps the guard. Undefined for a URL that is not on it.
export function blumResolver(url: string): ResolveFn | undefined {
  if (!(process.env.BLUM_ASSETS_URL ?? "").trim()) return undefined;
  let access: BlumAccess | null = null;
  try {
    access = blumAccess();
  } catch {
    return undefined;
  }
  if (!access || !url.startsWith(`${access.base.origin}/`)) return undefined;
  const own = access.base.hostname;
  return async (host) => {
    if (host !== own) return resolvePublicAddresses(host);
    const records = await dns.promises.lookup(host.replace(/^\[|\]$/g, ""), { all: true });
    return records.map((r) => r.address);
  };
}
