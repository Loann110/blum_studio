// After a batch, every touched flat text box takes the height of its text
// measured on the real fonts, so a text's y is the centre of what is drawn and
// stacks use true heights. The reply tells the agent each measured size.
import { applyCase } from "../../../ui/engine/index.js";
import { wrapText } from "../../export/measure.js";

type Json = Record<string, unknown>;

function walk(items: unknown, out: Json[]): void {
  for (const it of (items as Json[]) ?? []) {
    if (!it || typeof it !== "object") continue;
    if (it.type === "text") out.push(it);
    walk(it.items ?? it.children, out);
  }
}

// Fits touched texts in place; returns "id: WxH, n lines" notes (empty when nothing was measurable).
export async function fitTexts(design: Json, ids: string[]): Promise<Record<string, string>> {
  const wanted = new Set(ids);
  const texts: Json[] = [];
  walk(design.items, texts);
  const notes: Record<string, string> = {};
  for (const it of texts) {
    const p = (it.props ?? {}) as Json;
    if (!wanted.has(String(it.id))) continue;
    // A curved line or a box the agent asked to shrink keeps its own size.
    if ((p.curve ?? "none") !== "none" || p.shrinkToFit === true) continue;
    const size = Number(p.size ?? 64);
    const lineHeight = Number(p.lineHeight ?? 1.2) || 1.2;
    const width = Number(it.width ?? 0);
    const text = applyCase(String(p.text ?? ""), String(p.textCase ?? "none"));
    const listed = p.list === "bullet" || p.list === "numbered";
    let lines: number;
    let widest = width;
    if (p.list === "leader") {
      lines = text.split("\n").length; // one row per line, never wrapped
    } else {
      const wrap = await wrapText(text, String(p.font ?? "Inter"), size, Number(p.weight ?? 400), Boolean(p.italic),
        Number(p.letterSpacing ?? 0), listed ? width - 1.2 * size : width).catch(() => null);
      if (wrap === null) continue; // unknown font or no browser: leave the box as the agent set it
      lines = wrap.lines;
      widest = Math.round(wrap.widest + (listed ? 1.2 * size : 0));
    }
    const height = Math.ceil(lines * size * lineHeight);
    if (height > 0) it.height = height;
    notes[String(it.id)] = `${widest}x${height}, ${lines} line${lines === 1 ? "" : "s"}`;
  }
  return notes;
}
