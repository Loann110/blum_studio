// Export over HTTP: PNG of one page, PDF of the pages asked for.
import type { IncomingMessage, ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { exportPng } from "../export/png.js";
import { exportPdf } from "../export/pdf.js";
import { pageCount } from "../../ui/engine/index.js";
import { fail, needDesign, sendFile, sendJson } from "../http.js";
import { tmpFile } from "../store.js";

export async function exportRoute(_req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!needDesign(res, id)) return;
  try {
    const target = await exportPng(id);
    sendJson(res, 200, { path: path.basename(target), url: `/api/designs/${id}/png` });
  } catch (e) {
    fail(res, 400, (e as Error).message);
  }
}

// ?page=n picks the page of a design that has several (the first by default).
export async function pngRoute(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const design = needDesign(res, id);
  if (!design) return;
  const page = Number(new URL(req.url ?? "/", "http://x").searchParams.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > pageCount(design)) {
    fail(res, 400, `page must be a page number from 1 to ${pageCount(design)}`);
    return;
  }
  try {
    const target = await exportPng(id, null, page);
    sendFile(res, target, "image/png", path.basename(target));
  } catch (e) {
    fail(res, 400, (e as Error).message);
  }
}

// ?pages=1,3 keeps those pages, in the design's order (every page by default).
export async function pdfRoute(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const design = needDesign(res, id);
  if (!design) return;
  const asked = new URL(req.url ?? "/", "http://x").searchParams.get("pages");
  const pages = asked === null ? undefined : [...new Set(asked.split(",").map(Number))].sort((a, b) => a - b);
  if (pages?.some((n) => !Number.isInteger(n) || n < 1 || n > pageCount(design))) {
    fail(res, 400, `pages must be page numbers from 1 to ${pageCount(design)}, separated by commas`);
    return;
  }
  if (!pages) {
    try {
      sendFile(res, await exportPdf(id), "application/pdf", `${id}.pdf`);
    } catch (e) {
      fail(res, 400, (e as Error).message);
    }
    return;
  }
  // A part of the design never replaces the whole one in <id>.pdf: drawn in a temp file, sent from memory.
  const part = tmpFile(".pdf");
  try {
    const data = fs.readFileSync(await exportPdf(id, part, pages));
    res.writeHead(200, { "content-type": "application/pdf", "content-length": String(data.length), "x-content-type-options": "nosniff" });
    res.end(data);
  } catch (e) {
    fail(res, 400, (e as Error).message);
  } finally {
    fs.rmSync(part, { force: true });
  }
}
