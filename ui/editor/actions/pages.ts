// Editor page actions: turn to a page, add, copy, move and delete pages.
import { state } from '../live.js';
import { commitPages, showPage } from '../commits.js';
import { pageCount } from '../../engine/index.js';
import { topItems } from '../state.js';
import { confirmDialog } from '../overlays/dialogs.js';

const count = (): number => pageCount(state.doc as unknown as Record<string, unknown>);

export function goToPage(n: number): void {
  if (n < 1 || n > count() || n === state.page) return;
  void showPage(n);
}

/** A blank page, or a copy of the page shown, right after it; the editor turns to it. */
export function addPage(copy: boolean): void {
  const at = state.page + 1;
  void commitPages([{ op: 'add_page', at, ...(copy ? { copy: state.page } : {}) }], at);
}

/** Moves the page shown to position `at` and follows it. */
export function movePage(at: number): void {
  if (at < 1 || at > count()) return;
  void commitPages([{ op: 'move_page', page: state.page, at }], at);
}

/** Deletes the page shown; a page that holds something asks first. */
export function deletePage(): void {
  if (count() <= 1) return;
  const page = state.page;
  const remove = (): void => void commitPages([{ op: 'remove_page', page }], Math.min(page, count() - 1));
  const items = topItems(state.design).length;
  if (items === 0) {
    remove();
    return;
  }
  void confirmDialog(`Delete page ${page} and its ${items} item(s)? Undo brings it back.`, {
    title: 'Delete page',
    confirmLabel: 'Delete',
    danger: true,
  }).then((ok) => {
    if (ok) remove();
  });
}
