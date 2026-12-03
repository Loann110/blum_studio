// Blum TS engine: same behaviour as blumcore, no DOM, no Node-only API.
// The editor bundle and Node import it alike.
import type { Finding, LintReport } from './lint/lint.js';
import { applyCase, careScore, compositionNotes as compositionNotesModel, lintModel } from './lint/lint.js';
import type { Design } from './model.js';
import { validateModel } from './validate.js';
import type { Guide, SnapResult } from './geometry.js';
import { snapMove } from './geometry.js';
import type { Op } from './ops/op.js';
import { EngineError } from './errors.js';
import { applyOpsModel } from './ops/apply.js';
import { designToJson } from './json/write.js';
import { findItem } from './ops/lookup.js';
import { parseDesign } from './json/read.js';
import { parseOp } from './ops/op.js';
import { MAX_PAGES, applyPageOp, blankPages, getPage, isPageOp, pageCount, pagesProblems, setPage } from './pages.js';

export { EngineError };
export type { Design, Finding, Guide, LintReport, Op, SnapResult };
export type { Item, ItemType, Props } from './model.js';
export {
  CUSTOM,
  CUSTOM_MAX,
  CUSTOM_MIN,
  EXPORT_DPI,
  FORMATS,
  PRINT_DPI,
  findFormat,
  pageOf,
  validCustom,
  type PageFormat,
} from './formats.js';
export { applyCase, careScore };
export { MAX_PAGES, blankPages, getPage, pageCount, setPage };

/* ---- blumcore parity ---- */

export type DesignJson = Record<string, unknown>;
export type OpJson = Record<string, unknown>;

export interface LintJson {
  findings: Finding[];
  score: number;
}

export interface SnapJson {
  dx: number;
  dy: number;
  guides: Guide[];
}

type Json = Record<string, unknown>;

// Apply ops onto a copy; the input is never modified. Throws EngineError
// with the same message blumcore raises as ValueError.
// A batch edits one page (the first unless `page` says otherwise). add_page,
// remove_page and move_page change the pages themselves, in batch order, and
// the item ops around them apply to page `page` as numbered at that point.
export function applyOps(design: DesignJson, ops: OpJson[], page = 1): DesignJson {
  let doc = design;
  let run: OpJson[] = [];
  const flush = (): void => {
    doc = setPage(doc, page, applyOnPage(getPage(doc, page), run));
    run = [];
  };
  for (const op of ops) {
    if (!isPageOp(op)) {
      run.push(op);
      continue;
    }
    if (run.length > 0) flush();
    doc = applyPageOp(doc, op);
  }
  if (run.length > 0 || ops.length === 0) flush();
  return doc;
}

function applyOnPage(page: DesignJson, ops: OpJson[]): DesignJson {
  const doc: Design = parseDesign(page as Json);
  const parsed: Op[] = (ops as Json[]).map((o) => parseOp(o));
  applyOpsModel(doc, parsed);
  return designToJson(doc) as DesignJson;
}

// Runs `check` on every page; with several pages each finding says which one.
function eachPage<T>(design: DesignJson, check: (page: Design, n: number, many: boolean) => T[]): T[] {
  const count = pageCount(design);
  const out: T[] = [];
  for (let n = 1; n <= count; n++) out.push(...check(parseDesign(getPage(design, n) as Json), n, count > 1));
  return out;
}

// Every problem with a design, empty when valid.
export function validateDesign(design: DesignJson): string[] {
  const held = pagesProblems(design);
  if (held.length > 0) return held;
  return eachPage(design, (page, n, many) => validateModel(page).map((problem) => (many ? `page ${n}: ${problem}` : problem)));
}

// Design checks plus a 0..100 care score.
export function lintDesign(design: DesignJson): LintJson {
  const findings = eachPage(design, (page, n, many) => lintModel(page).findings.map((f) => (many ? { ...f, page: n } : f)));
  return { findings, score: careScore(findings) };
}

// Notes on a finished page (empty band, all centred), added by check_design only.
export function compositionNotes(design: DesignJson): LintJson['findings'] {
  return eachPage(design, (page, n, many) => compositionNotesModel(page).map((f) => (many ? { ...f, page: n } : f)));
}

// Snap a drag against siblings and canvas; returns the fixed delta.
export function snapMoveAt(
  design: DesignJson,
  itemId: string,
  dx: number,
  dy: number,
): SnapJson {
  const doc = parseDesign(design as Json);
  const it = findItem(doc, itemId);
  if (!it) throw new EngineError(`unknown item '${itemId}'`);
  return snapMove(doc, it, dx, dy);
}
