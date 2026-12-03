// Pages: a design holds one page (background and items at the top level, as
// always) or several, in `pages`. The rest of the engine works on one page at
// a time, as a single-page design: getPage takes it out, setPage puts it back.
import { fail } from './errors.js';

type Json = Record<string, unknown>;

export const MAX_PAGES = 50;

const BLANK = { background: { kind: 'color', color: '#ffffff' }, items: [] };
const PAGE_OPS = ['add_page', 'remove_page', 'move_page'];
const PAGE_FIELDS: Record<string, string[]> = { add_page: ['at', 'copy'], remove_page: ['page'], move_page: ['page', 'at'] };

const copy = (page: Json): Json => JSON.parse(JSON.stringify(page)) as Json;

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function pageCount(design: Json): number {
  return Array.isArray(design['pages']) ? (design['pages'] as unknown[]).length : 1;
}

/** Every page as {background, items}; a single-page design is its only page. */
function pagesOf(design: Json): Json[] {
  if (Array.isArray(design['pages'])) return design['pages'] as Json[];
  return [{ background: design['background'], items: design['items'] }];
}

/** What a design keeps whatever its pages: version, name, format, custom size. */
function sheet(design: Json): Json {
  const { pages: _pages, background: _background, items: _items, ...rest } = design;
  return rest;
}

/** One page stays the flat design every older file is; `pages` appears from two. */
function withPages(design: Json, pages: Json[]): Json {
  if (pages.length === 1) return { ...sheet(design), background: pages[0]['background'], items: pages[0]['items'] };
  return { ...sheet(design), pages };
}

function need(design: Json, n: unknown, what = 'page'): number {
  const count = pageCount(design);
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > count) {
    fail(`${what} must be a page number from 1 to ${count}`);
  }
  return n as number;
}

/** Page n (from 1) as a single-page design; a single-page design is its own page. */
export function getPage(design: Json, n: number): Json {
  need(design, n);
  if (!Array.isArray(design['pages'])) return design;
  const page = (design['pages'] as Json[])[n - 1];
  return { ...sheet(design), background: page['background'], items: page['items'] };
}

/** The design with its page n replaced by `page` (a single-page design, whose name and format it takes). */
export function setPage(design: Json, n: number, page: Json): Json {
  need(design, n);
  if (!Array.isArray(design['pages'])) return page;
  const pages = [...(design['pages'] as Json[])];
  pages[n - 1] = { background: page['background'], items: page['items'] };
  return { ...sheet(page), pages };
}

/** A blank design of `count` pages from a blank single page. */
export function blankPages(design: Json, count: number): Json {
  if (!Number.isInteger(count) || count < 1 || count > MAX_PAGES) fail(`pages must be a whole number from 1 to ${MAX_PAGES}`);
  return withPages(design, Array.from({ length: count }, () => copy(pagesOf(design)[0])));
}

export function isPageOp(op: Json): boolean {
  return PAGE_OPS.includes(op['op'] as string);
}

/**
 * add_page {at?, copy?}: a blank page, or a copy of page `copy`, placed at
 * position `at` (after the last page when omitted).
 * remove_page {page}. move_page {page, at}.
 */
export function applyPageOp(design: Json, op: Json): Json {
  const pages = [...pagesOf(design)];
  const kind = op['op'];
  // A misspelt field must not fall back to a default: add_page {page: 2} would add at the end.
  const fields = PAGE_FIELDS[kind as string] ?? [];
  const extra = Object.keys(op).find((k) => k !== 'op' && !fields.includes(k));
  if (extra !== undefined) fail(`unknown field '${extra}' for ${String(kind)} (it takes ${fields.join(', ')})`);
  if (kind === 'add_page') {
    if (pages.length >= MAX_PAGES) fail(`a design holds at most ${MAX_PAGES} pages`);
    const at = op['at'] === undefined ? pages.length + 1 : op['at'];
    if (typeof at !== 'number' || !Number.isInteger(at) || at < 1 || at > pages.length + 1) {
      fail(`at must be a position from 1 to ${pages.length + 1}`);
    }
    const source = op['copy'] === undefined ? BLANK : pages[need(design, op['copy'], 'copy') - 1];
    pages.splice((at as number) - 1, 0, copy(source));
  } else if (kind === 'remove_page') {
    if (pages.length === 1) fail('a design keeps at least one page');
    pages.splice(need(design, op['page']) - 1, 1);
  } else if (kind === 'move_page') {
    const from = need(design, op['page']);
    const to = need(design, op['at'], 'at');
    pages.splice(to - 1, 0, pages.splice(from - 1, 1)[0]);
  } else {
    fail(`unknown op '${String(kind)}'`);
  }
  return withPages(design, pages);
}

/** Problems with how the pages are held; each page's own content is checked as a design. */
export function pagesProblems(design: Json): string[] {
  if (!('pages' in design)) return [];
  const pages = design['pages'];
  if (!Array.isArray(pages) || pages.length === 0) return ['pages must hold at least one page'];
  if (pages.length > MAX_PAGES) return [`a design holds at most ${MAX_PAGES} pages`];
  if ('items' in design || 'background' in design) return ['a design with pages keeps its items and background in the pages'];
  const bad = pages.findIndex((p) => !isObj(p));
  return bad < 0 ? [] : [`page ${bad + 1} must be an object with background and items`];
}
