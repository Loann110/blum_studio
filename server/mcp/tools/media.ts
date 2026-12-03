// Media: store a local file or URL as design media, returns its src.
import fs from "node:fs";
import { removeBackground } from "../../export/cutout.js";
import { designPath, downloadImage, importImage, UnknownDesign, type MediaCredit } from "../../store.js";
import { downloadStockImage, isStockRef, resolveStockPhoto, type ResolvedStock } from "../../stock.js";
import { badDesignId, refuseTemplate, toolError } from "../trust.js";

// A credit comes from a remote service and lands in the design and the agent's reply: one short plain line.
function line<T extends string | undefined>(text: T): T {
  if (text === undefined) return text;
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
  return (flat.length > 200 ? `${flat.slice(0, 199)}…` : flat) as T;
}

export async function importImageTool(
  id: unknown,
  source: unknown,
  filename: unknown = "photo",
  removeBg: unknown = false,
): Promise<string> {
  const problem = badDesignId(id);
  if (problem) return toolError(problem);
  const refused = refuseTemplate(id);
  if (refused) return refused;
  if (typeof source !== "string" || !source.trim()) {
    return toolError("source must be a stock id (blum:<id> / pexels:<id> / pixabay:<id>), an http(s) URL or a local file path");
  }
  if (typeof filename !== "string" || !filename.trim()) {
    return toolError("filename must be text (the media name, e.g. 'hero')");
  }
  if (!fs.existsSync(designPath(id as string))) {
    return toolError(`unknown design '${id}' (use list_designs to see ids)`);
  }
  let data: Buffer;
  let name: string;
  let credit: MediaCredit | undefined;
  if (/^(blum|pexels|pixabay):/.test(source) && !isStockRef(source)) {
    return toolError(`'${source.slice(0, 60)}' is not a stock id: pass one as list_resources('photos') gave it (pexels:<number>, pixabay:<number>, blum:<id>)`);
  }
  if (isStockRef(source)) {
    let photo: ResolvedStock;
    try {
      photo = await resolveStockPhoto(source);
    } catch (e) {
      return toolError(`could not resolve '${source}': ${(e as Error).message}`);
    }
    try {
      data = await downloadStockImage(photo.url);
    } catch (e) {
      return toolError(`could not download '${source}': ${(e as Error).message}`);
    }
    name = filename;
    credit = { photographer: line(photo.photographer), page: line(photo.page), license: line(photo.license), attribution: line(photo.attribution) };
  } else if (source.startsWith("http://") || source.startsWith("https://")) {
    try {
      data = await downloadImage(source);
    } catch (e) {
      return toolError(`could not download '${source.slice(0, 80)}': ${(e as Error).message}`);
    }
    name = filename;
  } else {
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      return toolError(`local file not found: '${source.slice(0, 80)}' (use an existing path or an http(s) URL)`);
    }
    try {
      data = fs.readFileSync(source);
    } catch (e) {
      return toolError(`could not read '${source.slice(0, 80)}': ${(e as Error).message}`);
    }
    name = filename;
  }
  if (removeBg === true) {
    try {
      data = await removeBackground(data);
    } catch (e) {
      return toolError(`could not remove the background: ${(e as Error).message}`);
    }
    name = `${name}-cutout`;
  }
  try {
    const stored = await importImage(id as string, data, name, credit);
    // A licence that asks for a credit line: the agent is told, so the line can go on the design.
    return JSON.stringify(credit?.attribution ? { ...stored, attribution: credit.attribution } : stored);
  } catch (e) {
    if (e instanceof UnknownDesign) return toolError(`unknown design '${id}' (use list_designs to see ids)`);
    if ((e as NodeJS.ErrnoException).code) return toolError(`could not store the image: ${(e as Error).message}`);
    return toolError(`not usable as media: ${(e as Error).message}`);
  }
}
