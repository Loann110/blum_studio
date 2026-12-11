// Ops: apply_ops, undo, redo. Same trust boundary as the HTTP routes,
// plus silent-shape rejection (a batch that changes nothing must say so).
import { applyOps, getPage, pageCount } from "../../../ui/engine/index.js";
import { historyFor } from "../../histories.js";
import { saveDesign } from "../../store.js";
import { touchedIds, walkIds } from "../compact.js";
import { withComponentTexts } from "../component-items.js";
import { fitTexts } from "./fit.js";
import { badSticker, loadDesign, refuseTemplate, toolError, withDesignLock } from "../trust.js";

type Op = Record<string, unknown>;

function rejectSilentShapes(ops: Op[]): string | null {
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== "object" || typeof op.op !== "string") {
      return toolError(`ops[${i}] must be an object with an 'op' name (see api_info('ops') for shapes)`);
    }
    const kind = op.op as string;
    if (kind === "add") {
      const item = op.item as Record<string, unknown> | undefined;
      if (!item || typeof item !== "object" || !item.id) {
        return toolError(`ops[${i}] 'add' needs an item object with an id (see api_info('ops') for shapes)`);
      }
      if (item.type === "sticker" && item.props && typeof item.props === "object") {
        const problem = badSticker((item.props as Record<string, unknown>).sticker, i);
        if (problem) return toolError(problem);
      }
      if ((item.type === "photo" || item.type === "image") && item.props && typeof item.props === "object") {
        const fit = (item.props as Record<string, unknown>).fit ?? "cover";
        if (fit !== "cover" && fit !== "contain") {
          return toolError(`ops[${i}] fit must be cover|contain, got ${JSON.stringify(fit)}`);
        }
      }
    } else if (kind === "update") {
      const patch = op.patch as unknown;
      if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) {
        return toolError(`ops[${i}] 'update' needs a patch object of fields to change (e.g. {'x': 100})`);
      }
      if ("sticker" in (patch as Record<string, unknown>)) {
        const problem = badSticker((patch as Record<string, unknown>).sticker, i);
        if (problem) return toolError(problem);
      }
    } else if (["remove", "duplicate", "lock", "reorder", "ungroup"].includes(kind)) {
      if (typeof op.id !== "string" || !op.id) {
        return toolError(`ops[${i}] '${kind}' needs an 'id' (see api_info('ops') for shapes)`);
      }
      if (kind === "lock" && typeof op.locked !== "boolean") {
        return toolError(`ops[${i}] 'lock' needs a locked true|false value`);
      }
    } else if (kind === "set_background") {
      const bg = op.background as unknown;
      if (!bg || typeof bg !== "object") {
        return toolError(`ops[${i}] 'set_background' needs a background object (see api_info('ops') for shapes)`);
      }
      const b = bg as Record<string, unknown>;
      const k = b.kind ?? "color";
      if ((k === "color" || k === "flat") && !b.color) {
        return toolError(`ops[${i}] 'set_background' needs a color (e.g. {'kind': 'color', 'color': '#ffffff'})`);
      }
    }
  }
  return null;
}

const PAGE_OPS = ["add_page", "remove_page", "move_page"];

// Item ops name their page by its number after the batch, so a page op may not renumber pages under them.
function pageOpAfterItemOp(ops: Op[]): string | null {
  const firstItem = ops.findIndex((o) => !PAGE_OPS.includes(String(o.op)));
  const lastPage = ops.map((o) => PAGE_OPS.includes(String(o.op))).lastIndexOf(true);
  if (firstItem === -1 || lastPage < firstItem) return null;
  return toolError(`ops[${lastPage}] '${String(ops[lastPage].op)}' comes after an item op: put page ops first in the batch, or send them alone`);
}

// The batch again, with each fitted text's measured height set right after its last add or update (before the
// batch for a text it only moves), so arranges stack true sizes and later ops such as group keep their effect.
function withHeights(ops: Op[], heights: Map<string, number>): Op[] {
  const last = new Map<string, number>();
  ops.forEach((o, i) => {
    const id = o.op === "add" ? (o.item as Op | undefined)?.id : o.op === "update" ? o.id : undefined;
    if (typeof id === "string" && heights.has(id)) last.set(id, i);
  });
  const set = (id: string): Op => ({ op: "update", id, patch: { height: heights.get(id) } });
  const out: Op[] = [...heights.keys()].filter((id) => !last.has(id)).map(set);
  ops.forEach((o, i) => {
    out.push(o);
    for (const [id, at] of last) if (at === i) out.push(set(id));
  });
  return out;
}

function heightsOf(items: unknown, ids: Set<string>, out = new Map<string, number>()): Map<string, number> {
  for (const it of (items as Op[]) ?? []) {
    if (!it || typeof it !== "object") continue;
    if (ids.has(String(it.id)) && it.locked !== true) out.set(String(it.id), Number(it.height));
    heightsOf(it.items ?? it.children, ids, out);
  }
  return out;
}

// Item ids of a page, or none when the design has no such page (yet).
function idsOn(design: Record<string, unknown>, page: number): Set<string> {
  return page <= pageCount(design) ? walkIds(getPage(design, page).items) : new Set<string>();
}

export async function applyOpsTool(id: unknown, asked: unknown, page: unknown = 1): Promise<string> {
  const refused = refuseTemplate(id);
  if (refused) return refused;
  const { err } = loadDesign(id);
  if (err) return err;
  if (!Array.isArray(asked) || !asked.length) {
    return toolError("ops must be a non-empty list of op objects (see api_info('ops'))");
  }
  const rejected = rejectSilentShapes(asked as Op[]);
  if (rejected) return rejected;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1) return toolError("page must be a page number, from 1");
  const misordered = pageOpAfterItemOp(asked as Op[]);
  if (misordered) return misordered;
  return withDesignLock(id as string, async () => {
    // Re-read inside the lock: the editor may have saved since loadDesign.
    const fresh = loadDesign(id);
    if (fresh.err) return fresh.err;
    const before = idsOn(fresh.design as Record<string, unknown>, page);
    const ops = before.size ? withComponentTexts(asked as Op[], getPage(fresh.design as Record<string, unknown>, page).items) : asked;
    let updated: Record<string, unknown>;
    try {
      updated = applyOps(fresh.design as Record<string, unknown>, ops as Op[], page) as Record<string, unknown>;
    } catch (e) {
      return toolError(`${(e as Error).message} (nothing was applied)`);
    }
    const onPage = page <= pageCount(updated);
    const ids = touchedIds(ops as Op[], before, idsOn(updated, page));
    // Touched texts take their measured height. The page shares its items with the design, so the fitted heights
    // land in `updated`. A batch with arranges then runs again from the start on the true sizes.
    const texts = onPage ? await fitTexts(getPage(updated, page), ids) : {};
    if (Object.keys(texts).length && (ops as Op[]).some((o) => o.op === "arrange")) {
      const heights = heightsOf(getPage(updated, page).items, new Set(Object.keys(texts)));
      try {
        updated = applyOps(fresh.design as Record<string, unknown>, withHeights(ops as Op[], heights), page) as Record<string, unknown>;
      } catch (e) {
        return toolError(`${(e as Error).message} (nothing was applied)`);
      }
    }
    try {
      saveDesign(id as string, updated);
    } catch (e) {
      return toolError(`could not save: ${(e as Error).message}`);
    }
    // Push the pre-change state so the first undo reverts this batch.
    historyFor(id as string).push(fresh.design as Record<string, unknown>);
    const reply: Record<string, unknown> = { ok: true, ids };
    if (Object.keys(texts).length) reply.texts = texts;
    // A batch that added, removed or moved pages says how many the design has now.
    if ((ops as Op[]).some((o) => PAGE_OPS.includes(String(o.op)))) reply.pages = pageCount(updated);
    return JSON.stringify(reply);
  });
}

// Undo and redo answer with each page's item ids, not the whole design: get_design reads it when needed.
function idsByPage(design: Record<string, unknown>): string[][] {
  return Array.from({ length: pageCount(design) }, (_, i) => (getPage(design, i + 1).items as Array<{ id: string }>).map((it) => it.id));
}

export async function undoTool(id: unknown): Promise<string> {
  const refused = refuseTemplate(id);
  if (refused) return refused;
  const { err } = loadDesign(id);
  if (err) return err;
  return withDesignLock(id as string, () => {
    const fresh = loadDesign(id);
    if (fresh.err) return fresh.err;
    const previous = historyFor(id as string).undo(fresh.design as Record<string, unknown>);
    if (!previous) return JSON.stringify({ undone: false, ids_by_page: idsByPage(fresh.design as Record<string, unknown>) });
    try {
      saveDesign(id as string, previous);
    } catch (e) {
      return toolError(`could not save: ${(e as Error).message}`);
    }
    return JSON.stringify({ undone: true, ids_by_page: idsByPage(previous) });
  });
}

export async function redoTool(id: unknown): Promise<string> {
  const refused = refuseTemplate(id);
  if (refused) return refused;
  const { err } = loadDesign(id);
  if (err) return err;
  return withDesignLock(id as string, () => {
    const fresh = loadDesign(id);
    if (fresh.err) return fresh.err;
    const following = historyFor(id as string).redo(fresh.design as Record<string, unknown>);
    if (!following) return JSON.stringify({ redone: false, ids_by_page: idsByPage(fresh.design as Record<string, unknown>) });
    try {
      saveDesign(id as string, following);
    } catch (e) {
      return toolError(`could not save: ${(e as Error).message}`);
    }
    return JSON.stringify({ redone: true, ids_by_page: idsByPage(following) });
  });
}
