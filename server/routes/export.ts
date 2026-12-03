// Export over HTTP: PNG render, gallery duplicate page.
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { exportPng } from "../export/png.js";
import { exportPdf } from "../export/pdf.js";
import { pageCount } from "../../ui/engine/index.js";
import { fail, needDesign, sendFile, sendJson } from "../http.js";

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

export async function pdfRoute(_req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!needDesign(res, id)) return;
  try {
    const target = await exportPdf(id);
    sendFile(res, target, "application/pdf", `${id}.pdf`);
  } catch (e) {
    fail(res, 400, (e as Error).message);
  }
}
