// Editor design actions: save, undo, redo, reset, duplicate, delete, export.
import { state } from '../live.js';
import { adopt, commit, enqueue, selectionBeforeCommit, showDoc, showPage } from '../commits.js';
import { getPage, pageCount } from '../../engine/index.js';
import { renderAll, setDirty, setSelection } from '../render-loop.js';
import { deleteDesign, duplicateDesign as copyOnServer, exportPdfUrl, exportUrl, renameDesign, syncBaseline, undo, redo, type Op } from '../api.js';
import { findItem, toast, topItems, type Design } from '../state.js';
import { hideBanner } from '../overlays/banner.js';
import { confirmDialog } from '../overlays/dialogs.js';

export async function save(name?: string): Promise<void> {
  try {
    if (typeof name === 'string') {
      const got = await renameDesign(state.id, name);
      showDoc(got.design);
      state.updated = got.updated;
    } else {
      const got = await syncBaseline(state.id);
      showDoc(got.design);
      state.updated = got.updated;
    }
    setDirty(false);
    hideBanner();
    renderAll();
    toast('Saved.');
  } catch (err) {
    toast(`Save failed: ${(err as Error).message}`);
  }
}

/** The page an undo or redo changed, when it is another page than the one shown: the editor turns to it. */
function turnToChange(before: Design, after: Design): boolean {
  const a = before as unknown as Record<string, unknown>;
  const b = after as unknown as Record<string, unknown>;
  if (pageCount(a) !== pageCount(b)) return false; // pages added or removed: showDoc already picked one
  const content = (doc: Record<string, unknown>, n: number): string => {
    const page = getPage(doc, n) as Record<string, unknown>;
    return JSON.stringify([page['background'], page['items']]);
  };
  for (let n = 1; n <= pageCount(b); n++) {
    if (content(a, n) === content(b, n)) continue;
    if (n === state.page) return false;
    void showPage(n);
    return true;
  }
  return false;
}

// Undo and redo wait for the commits sent before them, or they would revert the wrong step.
export async function doUndo(): Promise<void> {
  const got = await enqueue(() => undo(state.id));
  if (!got.undone) {
    toast('Nothing to undo.');
    return;
  }
  const before = state.doc;
  adopt(got.design, got.updated);
  if (turnToChange(before, got.design)) return;
  // Undoing a duplicate or an add removes what was selected: select what was before it.
  if (state.selection.length === 0) {
    const back = selectionBeforeCommit.filter((id) => findItem(state.design, id) !== null);
    if (back.length > 0) setSelection(back);
  }
}

export async function doRedo(): Promise<void> {
  const got = await enqueue(() => redo(state.id));
  if (!got.redone) {
    toast('Nothing to redo.');
    return;
  }
  const before = state.doc;
  adopt(got.design, got.updated);
  turnToChange(before, got.design);
}

/** Clears the page shown (after confirmation): its items and its background. Undo brings them back. */
export function resetDesign(): void {
  const count = topItems(state.design).length;
  const name = state.design.name || 'Untitled';
  const several = pageCount(state.doc as unknown as Record<string, unknown>) > 1;
  const what = several ? `page ${state.page} of "${name}"` : `"${name}"`;
  void confirmDialog(`Reset ${what}? This removes its ${count} item(s) and its background. Undo brings them back.`, {
    title: several ? 'Reset this page' : 'Reset the design',
    confirmLabel: 'Reset',
    danger: true,
  }).then((ok) => {
    if (!ok) return;
    const ops: Op[] = topItems(state.design).map((it) => ({ op: 'remove', id: it.id }));
    ops.push({ op: 'set_background', background: { kind: 'color', color: '#ffffff' } });
    void commit(ops).then((done) => {
      if (done) setSelection([]);
    });
  });
}

/** Copies the whole design, every page of it, into a new one and opens it. */
export async function duplicateDesign(): Promise<void> {
  try {
    // Queued: the edits still on their way are saved before the server copies the file.
    const made = await enqueue(() => copyOnServer(state.id, `${state.design.name || 'Untitled'} copy`));
    window.location.search = `?id=${encodeURIComponent(made.id)}`;
  } catch (err) {
    toast(`Duplicate failed: ${(err as Error).message}`);
  }
}

export function deleteDesignFlow(): void {
  const name = state.design.name || 'Untitled';
  void confirmDialog(`Delete "${name}"? This cannot be undone.`, {
    title: 'Delete design',
    confirmLabel: 'Delete',
    danger: true,
  }).then((ok) => {
    if (!ok) return;
    void deleteDesign(state.id).then(
      () => {
        window.location.href = '/editor/';
      },
      (err) => toast(`Delete failed: ${(err as Error).message}`),
    );
  });
}

export function exportPng(): void {
  const link = document.createElement('a');
  // The page shown: a design of several pages exports them one PNG at a time.
  link.href = exportUrl(state.id, state.page);
  link.download = pageCount(state.doc as unknown as Record<string, unknown>) > 1 ? `${state.id}-p${state.page}.png` : `${state.id}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  toast('Exporting PNG…');
}

export function exportPdf(): void {
  const link = document.createElement('a');
  link.href = exportPdfUrl(state.id);
  link.download = `${state.id}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  toast('Exporting PDF…');
}