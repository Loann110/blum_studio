// Component workshop: draw_component turns html, css and js into a picture placed as an ordinary image item, and its
// texts into text items above it, so the visitor can edit them whatever the agent drew;
// get_component gives the stored source back so another session can rework it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pageOf } from "../../../ui/engine/index.js";
import { COMPONENT_MAX_SIDE, isBlankPng, renderComponent, type ComponentSource } from "../../export/component.js";
import { mediaDir } from "../../paths.js";
import type { Design } from "../../store.js";
import { componentStem, findItem, locate, placedTexts, readStored, textItems, untouchedTexts, type Item, type Place } from "../component-items.js";
import { loadDesign, loadPage, refuseTemplate, toolError } from "../trust.js";
import { applyOpsTool } from "./ops.js";

const MAX_SOURCE_BYTES = 200_000;
const MAX_TEXTS = 100;
// A logo has a few words. With more, it is a ticket or a poster, whatever the agent says.
const LOGO_MAX_TEXTS = 5;

function text(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return field === "html" ? null : "";
  return typeof value === "string" ? value : null;
}

export async function drawComponentTool(
  designId: unknown,
  html: unknown,
  css: unknown,
  js: unknown,
  width: unknown,
  height: unknown,
  x: unknown,
  y: unknown,
  name: unknown,
  replace: unknown,
  page: unknown = 1,
  logo: unknown = false,
): Promise<string> {
  const refused = refuseTemplate(designId);
  if (refused) return refused;
  const { design, err } = loadDesign(designId);
  if (err) return err;
  const onPage = loadPage(design as Design, page);
  if (onPage.err) return onPage.err;
  const src = { html: text(html, "html"), css: text(css, "css"), js: text(js, "js") };
  if (src.html === null || !src.html.trim()) return toolError("html must be the component's markup (a non-empty string)");
  if (src.css === null || src.js === null) return toolError("css and js must be strings when given");
  const size = new TextEncoder().encode(src.html + src.css + src.js).length;
  if (size > MAX_SOURCE_BYTES) return toolError(`html + css + js is ${size} bytes: keep the source under ${MAX_SOURCE_BYTES} (generate repeats in js)`);
  const w = Number(width);
  const h = Number(height);
  if (!(w >= 1 && h >= 1 && w <= COMPONENT_MAX_SIDE && h <= COMPONENT_MAX_SIDE)) {
    return toolError(`width and height (design px) must be from 1 to ${COMPONENT_MAX_SIDE}`);
  }
  let target: Item | null = null;
  if (replace !== undefined && replace !== null) {
    target = findItem((onPage.page as Design).items, String(replace));
    if (!componentStem(target)) return toolError(`item '${String(replace)}' is not a component on this page (replace takes an id draw_component returned)`);
  }
  const d = design as unknown as { format?: string; width?: number; height?: number };
  const format = pageOf(d.format ?? "story", d.width, d.height);
  const cx = x === undefined || x === null ? format.width / 2 : Number(x);
  const cy = y === undefined || y === null ? format.height / 2 : Number(y);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return toolError("x and y are the centre in design px (numbers)");

  const source: ComponentSource = { html: src.html, css: src.css, js: src.js, width: w, height: h };
  let drawn;
  let notALogo = false;
  try {
    drawn = await renderComponent(source, logo !== true);
    if (logo === true && drawn.texts.length > LOGO_MAX_TEXTS) {
      drawn = await renderComponent(source, true);
      notALogo = true;
    }
  } catch (e) {
    return toolError(`could not draw the component: ${(e as Error).message}`);
  }
  const isLogo = logo === true && !notALogo;
  const texts = isLogo ? [] : drawn.texts;
  if (texts.length > MAX_TEXTS) return toolError(`the component writes ${texts.length} texts and each one becomes a text item: ${MAX_TEXTS} at most, draw a pattern with shapes`);
  if (isBlankPng(drawn.png)) {
    if (texts.length) return toolError("the component is only text: add it as text items with apply_ops (logo: true for a brand's logo made of letters)");
    return toolError(`the component drew nothing (fully transparent)${drawn.errors.length ? `; script errors: ${drawn.errors.join(" | ")}` : ""}${drawn.blocked.length ? `; blocked: ${drawn.blocked.join(", ")}` : ""}`);
  }
  const kept = isLogo ? { ...source, logo: true } : source;
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(kept))));
  const stem = `component-${Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  try {
    fs.mkdirSync(mediaDir(), { recursive: true });
    fs.writeFileSync(path.join(mediaDir(), `${stem}.png`), drawn.png);
    // JSON, not .html: media/ is served by the Studio, and a page there would run the script in its origin.
    fs.writeFileSync(path.join(mediaDir(), `${stem}.json`), JSON.stringify({ ...kept, texts }), "utf-8");
  } catch (e) {
    return toolError(`could not store the component: ${(e as Error).message}`);
  }
  const label = typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "component";
  const id = target ? String(target.id) : `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "component"}-${crypto.randomBytes(2).toString("hex")}`;
  const patch: Record<string, unknown> = { width: w, height: h, src: `media/${stem}.png` };
  if (typeof name === "string" && name.trim()) patch.name = label;
  const op = target
    ? { op: "update", id, patch }
    : { op: "add", item: { id, name: label, type: "image", x: cx, y: cy, width: w, height: h, props: { src: `media/${stem}.png`, fit: "contain" } } };
  const pageItems = (onPage.page as Design).items;
  const at = target ? (locate(pageItems, id) as { at: Place }).at : { x: cx, y: cy, angle: 0 };
  // A redraw replaces the texts nobody touched; one the visitor changed or deleted is left as it is.
  const placed = target ? placedTexts(target, at) : [];
  const stale = untouchedTexts(pageItems, placed);
  const added = textItems(texts, id, at, w, h).filter((it) => stale.includes(String(it.id)) || (!placed.some((p) => p.id === it.id) && !findItem(pageItems, String(it.id))));
  const applied = await applyOpsTool(designId, [...stale.map((gone) => ({ op: "remove", id: gone })), op, ...added.map((item) => ({ op: "add", item }))], onPage.number);
  if (!(JSON.parse(applied) as { ok?: boolean }).ok) return applied;
  const pad = Math.max(w, h) * 0.2;
  const region = [at.x - w / 2 - pad, at.y - h / 2 - pad, w + 2 * pad, h + 2 * pad].map(Math.round);
  return JSON.stringify({
    ok: true,
    id,
    ...(added.length ? { texts: added.map((it) => ({ id: it.id, text: it.props?.text })), note: "these texts are text items above the picture, where you drew them: change them with apply_ops, do not add them again" } : {}),
    ...(notALogo ? { logo: `ignored: a logo has ${LOGO_MAX_TEXTS} texts at most` } : {}),
    src: `media/${stem}.png`,
    look: `preview with region=${JSON.stringify(region)}${onPage.number > 1 ? ` and page=${onPage.number}` : ""}`,
    ...(drawn.blocked.length ? { blocked: drawn.blocked } : {}),
    ...(drawn.errors.length ? { script_errors: drawn.errors } : {}),
  });
}

export function getComponentTool(designId: unknown, itemId: unknown, page: unknown = 1): string {
  const { design, err } = loadDesign(designId);
  if (err) return err;
  const onPage = loadPage(design as Design, page);
  if (onPage.err) return onPage.err;
  const item = findItem((onPage.page as Design).items, String(itemId));
  const stem = componentStem(item);
  if (!stem) return toolError(`item '${String(itemId)}' is not a component on this page (use get_design to see ids)`);
  const stored = readStored(stem);
  if (!stored) return toolError(`the source of '${String(itemId)}' is missing from media/ (draw it again without replace)`);
  const { texts: _texts, ...source } = stored;
  return JSON.stringify({ ok: true, id: itemId, ...source });
}
