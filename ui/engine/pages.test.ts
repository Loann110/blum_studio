// Pages: a design of several pages keeps them in `pages`; ops, the check and
// validation work page by page. Run with `npm run test:engine`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EngineError, applyOps, blankPages, getPage, lintDesign, pageCount, setPage, validateDesign } from './index.js';

type Json = Record<string, unknown>;

const blank = (): Json => ({ version: 1, name: 'Flyer', format: 'a5', background: { kind: 'color', color: '#ffffff' }, items: [] });
const text = (id: string, words: string): Json => ({
  op: 'add',
  item: { id, type: 'text', x: 437, y: 300, width: 600, height: 80, props: { text: words, size: 48, color: '#111111' } },
});
const pages = (d: Json): Json[] => d['pages'] as Json[];
const ids = (page: Json): string[] => (page['items'] as Json[]).map((i) => i['id'] as string);
const refuses = (run: () => unknown, message: RegExp): void => {
  assert.throws(run, (e: unknown) => e instanceof EngineError && message.test(e.message));
};

describe('pages', () => {
  it('leaves a single-page design exactly as it was', () => {
    const one = applyOps(blank(), [text('title', 'Front')]);
    assert.equal(pageCount(one), 1);
    assert.equal('pages' in one, false);
    assert.deepEqual(ids(one), ['title']);
    assert.equal(getPage(one, 1), one);
  });

  it('makes blank pages and edits the page a batch names', () => {
    let d = blankPages(blank(), 3);
    assert.equal(pageCount(d), 3);
    assert.equal('items' in d, false);
    d = applyOps(d, [text('title', 'Front')]);
    d = applyOps(d, [text('title', 'Inside')], 2);
    assert.deepEqual(pages(d).map(ids), [['title'], ['title'], []]); // the same id may live on two pages
    assert.equal(((getPage(d, 2)['items'] as Json[])[0]['props'] as Json)['text'], 'Inside');
    assert.equal(getPage(d, 2)['name'], 'Flyer');
    assert.deepEqual(validateDesign(d), []);
  });

  it('adds, copies, moves and removes pages, and goes back to the flat form at one page', () => {
    let d = applyOps(blank(), [text('title', 'Front'), { op: 'add_page' }]);
    assert.equal(pageCount(d), 2);
    assert.deepEqual(pages(d).map(ids), [['title'], []]);
    d = applyOps(d, [{ op: 'add_page', copy: 1, at: 2 }]);
    assert.deepEqual(pages(d).map(ids), [['title'], ['title'], []]);
    d = applyOps(d, [text('back', 'Back')], 3);
    d = applyOps(d, [{ op: 'move_page', page: 3, at: 1 }]);
    assert.deepEqual(pages(d).map(ids), [['back'], ['title'], ['title']]);
    d = applyOps(d, [{ op: 'remove_page', page: 2 }, { op: 'remove_page', page: 2 }]);
    assert.equal('pages' in d, false);
    assert.deepEqual(ids(d), ['back']);
  });

  it('applies item ops to the named page as numbered at that point of the batch', () => {
    // A new page 1 is added first: the text then lands on it.
    const d = applyOps(applyOps(blank(), [text('old', 'Old')]), [{ op: 'add_page', at: 1 }, text('new', 'New')], 1);
    assert.deepEqual(pages(d).map(ids), [['new'], ['old']]);
  });

  it('refuses a page that does not exist and changes nothing', () => {
    const d = blankPages(blank(), 2);
    refuses(() => applyOps(d, [text('t', 'x')], 3), /page must be a page number from 1 to 2/);
    refuses(() => applyOps(d, [{ op: 'remove_page', page: 0 }]), /page must be a page number from 1 to 2/);
    refuses(() => applyOps(d, [{ op: 'add_page', copy: 9 }]), /copy must be a page number from 1 to 2/);
    refuses(() => applyOps(d, [{ op: 'add_page', at: 5 }]), /at must be a position from 1 to 3/);
    refuses(() => applyOps(blank(), [{ op: 'remove_page', page: 1 }]), /keeps at least one page/);
    refuses(() => applyOps(d, [{ op: 'add_page', page: 1 }]), /unknown field 'page' for add_page \(it takes at, copy\)/);
    refuses(() => applyOps(d, [{ op: 'move_page', page: 1, to: 2 }]), /unknown field 'to' for move_page/);
    refuses(() => blankPages(blank(), 51), /pages must be a whole number from 1 to 50/);
    assert.equal(pageCount(d), 2);
  });

  it('validates every page and says which one is wrong', () => {
    const d = blankPages(blank(), 2);
    const broken = setPage(d, 2, { ...getPage(d, 2), background: { kind: 'color', color: 'red' } });
    assert.deepEqual(validateDesign(broken), ['page 2: bad background color']);
    assert.deepEqual(validateDesign({ ...blank(), pages: [] }), ['pages must hold at least one page']);
    assert.deepEqual(validateDesign({ ...d, items: [] }), ['a design with pages keeps its items and background in the pages']);
    assert.deepEqual(validateDesign({ version: 1, name: 'x', format: 'a5', pages: [null, {}] }), ['page 1 must be an object with background and items']);
  });

  it('checks every page, names the page of a finding, and scores the whole design', () => {
    const offPage = { op: 'add', item: { id: 'lost', type: 'text', x: 5000, y: 300, width: 600, height: 80, props: { text: 'Lost', size: 48, color: '#111111' } } };
    let d = blankPages(blank(), 2);
    d = applyOps(d, [text('title', 'Front')], 1);
    d = applyOps(d, [offPage], 2);
    const report = lintDesign(d);
    assert.ok(report.findings.length > 0);
    assert.ok(report.findings.every((f) => f.page === 2), JSON.stringify(report.findings));
    assert.ok(report.score < 100);
    // On one page a finding carries no page number.
    assert.ok(lintDesign(applyOps(blank(), [offPage])).findings.every((f) => !('page' in f)));
  });
});
