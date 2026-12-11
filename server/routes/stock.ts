// Stock photos over HTTP: status of the key slots, set/remove a key, and the editor's search.
import type { IncomingMessage, ServerResponse } from "node:http";
import { fail, readJson, sendJson } from "../http.js";
import { isValidStockKey, probeStock, searchStockPhotos, setStockKey, stockStatus, STOCK_SERVICES, type StockSearchResult, type StockService } from "../stock.js";

export async function stockRoute(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  sendJson(res, 200, stockStatus());
}

// Pixabay asks for its answers to be kept a day, and a search typed twice should not use the keys twice.
const SEARCH_TTL_MS = 24 * 3600_000;
const searches = new Map<string, { at: number; found: StockSearchResult }>();

// A POST, though it only reads: a page of another site must not spend the user's keys (see postAllowed).
export async function stockSearchRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let query: string;
  try {
    query = String(((await readJson(req)) as { query?: unknown } | null)?.query ?? "").trim().toLowerCase().slice(0, 100);
  } catch (e) {
    fail(res, 400, (e as Error).message);
    return;
  }
  if (!query) {
    fail(res, 400, "query must not be empty");
    return;
  }
  const status = stockStatus();
  const key = JSON.stringify([query, status]);
  let hit = searches.get(key);
  if (!hit || Date.now() - hit.at > SEARCH_TTL_MS) {
    hit = { at: Date.now(), found: await searchStockPhotos(query, 12) };
    // A service that failed is asked again next time.
    if (!hit.found.notes.length) searches.set(key, hit);
    if (searches.size > 50) searches.delete(searches.keys().next().value as string);
  }
  const { rows, notes } = hit.found;
  // Blum Assets needs no key when BLUM_ASSETS_URL is set: its rows say it is there.
  const unset = STOCK_SERVICES.filter((s) => !status[s] && !rows.some((r) => r.id.startsWith(`${s}:`)));
  sendJson(res, 200, { photos: rows, notes: unset.length === STOCK_SERVICES.length ? [] : notes, unset });
}

export async function stockSaveRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (e) {
    fail(res, 400, (e as Error).message);
    return;
  }
  const b = (body ?? {}) as Record<string, unknown>;
  const service = b.service;
  if (typeof service !== "string" || !(STOCK_SERVICES as readonly string[]).includes(service)) {
    fail(res, 400, `service must be ${STOCK_SERVICES.join("|")}`);
    return;
  }
  const key = typeof b.key === "string" ? b.key.trim() : "";
  if (key && !isValidStockKey(key)) {
    fail(res, 400, "key must be letters, digits, - or _ only");
    return;
  }
  await setStockKey(service as StockService, key);
  searches.clear();
  if (!key.trim()) {
    sendJson(res, 200, { service, status: "not set", ...stockStatus() });
    return;
  }
  sendJson(res, 200, { service, status: await probeStock(service as StockService, key), ...stockStatus() });
}
