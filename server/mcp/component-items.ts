// A component on a page: the image item draw_component made and the text items that came out of its drawing.
import fs from "node:fs";
import path from "node:path";
import type { ComponentSource } from "../export/component.js";
import type { ComponentText } from "../export/component-texts.js";
import { mediaDir } from "../paths.js";

const COMPONENT_SRC = /^media\/(component-[0-9a-f]{16})\.png$/;

export type Item = Record<string, unknown> & { id?: unknown; type?: unknown; props?: Record<string, unknown>; items?: unknown };

export interface Place {
  x: number;
  y: number;
  angle: number;
}

export interface StoredComponent extends ComponentSource {
  logo?: boolean;
  texts?: ComponentText[]; // the ones placed as text items
}

// A point given from a place's centre, in the space that holds the place.
function from(at: Place, x: number, y: number, angle: number): Place {
  const turn = (at.angle * Math.PI) / 180;
  return { x: at.x + x * Math.cos(turn) - y * Math.sin(turn), y: at.y + x * Math.sin(turn) + y * Math.cos(turn), angle: at.angle + angle };
}

// The item and where it is on the page (a group's children count from its centre).
export function locate(items: unknown, id: string, parent: Place = { x: 0, y: 0, angle: 0 }): { item: Item; at: Place } | null {
  for (const item of (items as Item[]) ?? []) {
    if (!item || typeof item !== "object") continue;
    const at = from(parent, Number(item.x), Number(item.y), Number(item.angle ?? 0));
    if (item.id === id) return { item, at };
    const inner = locate(item.items, id, at);
    if (inner) return inner;
  }
  return null;
}

export function findItem(items: unknown, id: string): Item | null {
  return locate(items, id)?.item ?? null;
}

// The text items of a component's texts. An id comes from the wording drawn, so a redraw finds the item again.
export function textItems(texts: ComponentText[], componentId: string, at: Place, width: number, height: number): Item[] {
  const taken = new Set<string>();
  return texts.map((t) => {
    const slug = t.text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "text";
    let id = `${componentId}-${slug}`;
    for (let n = 2; taken.has(id); n++) id = `${componentId}-${slug}-${n}`;
    taken.add(id);
    // Room for a longer word or another font: the side the text starts from stays in place.
    const wide = t.width * 1.3 + Number(t.props.size) * 0.3;
    const shift = ((wide - t.width) / 2) * (t.props.align === "left" ? 1 : t.props.align === "right" ? -1 : 0);
    const turn = (t.angle * Math.PI) / 180;
    const place = from(at, t.x - width / 2 + shift * Math.cos(turn), t.y - height / 2 + shift * Math.sin(turn), t.angle);
    return {
      id, name: t.text.replace(/\s+/g, " ").slice(0, 60), type: "text", x: Math.round(place.x), y: Math.round(place.y), width: Math.ceil(wide), height: Math.ceil(Number(t.props.size) * 1.2),
      angle: Math.round(place.angle * 10) / 10, opacity: t.opacity, props: { text: t.text, ...t.props },
    };
  });
}

// Whether nobody moved, rewrote or restyled the item since the component placed it (its height is measured later).
function untouched(item: Item, placed: Item): boolean {
  if (item.locked === true) return false;
  return ["x", "y", "width", "angle", "opacity"].every((key) => Number(item[key] ?? (key === "opacity" ? 1 : 0)) === Number(placed[key]))
    && Object.entries(placed.props ?? {}).every(([key, value]) => item.props?.[key] === undefined || item.props[key] === value);
}

export function readStored(stem: string | null): StoredComponent | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(mediaDir(), `${stem}.json`), "utf-8")) as StoredComponent;
  } catch {
    return null;
  }
}

// The stem of a component's files, or null when the item is not one draw_component made.
export function componentStem(item: Item | null): string | null {
  if (!item || item.type !== "image") return null;
  return COMPONENT_SRC.exec(String(item.props?.src ?? ""))?.[1] ?? null;
}

/** The text items as the component last placed them, for a component now at `at`. */
export function placedTexts(component: Item, at: Place): Item[] {
  const stored = readStored(componentStem(component));
  return stored ? textItems(stored.texts ?? [], String(component.id), at, stored.width, stored.height) : [];
}

/** The ids of those nobody changed since. */
export function untouchedTexts(pageItems: unknown, placed: Item[]): string[] {
  return placed.filter((p) => {
    const item = findItem(pageItems, String(p.id));
    return item !== null && untouched(item, p);
  }).map((p) => String(p.id));
}

/** A component moved by an agent takes its texts with it, unless somebody changed them or the batch moves them too. */
export function withComponentTexts(ops: Array<Record<string, unknown>>, pageItems: unknown): Array<Record<string, unknown>> {
  const named = new Set(ops.map((o) => String(o.id)));
  return ops.flatMap((o) => {
    const patch = (o.patch ?? {}) as Record<string, unknown>;
    const found = o.op === "update" && ("x" in patch || "y" in patch || "angle" in patch) ? locate(pageItems, String(o.id)) : null;
    // Inside a group the group moves: its children keep their place in it.
    if (!found || !componentStem(found.item) || !(pageItems as Item[]).includes(found.item)) return [o];
    const free = untouchedTexts(pageItems, placedTexts(found.item, found.at)).filter((id) => !named.has(id));
    const to = { x: Number(patch.x ?? found.at.x), y: Number(patch.y ?? found.at.y), angle: Number(patch.angle ?? found.at.angle) };
    const moved = placedTexts(found.item, to).filter((t) => free.includes(String(t.id)));
    return [o, ...moved.map((t) => ({ op: "update", id: t.id, patch: { x: t.x, y: t.y, angle: t.angle } }))];
  });
}
