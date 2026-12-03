// Editor pager: which page of the design is shown, and the buttons that add,
// copy, move and delete pages. Every design has it; with one page it reads
// "Page 1 / 1" and offers to add a second.
import { state } from '../live.js';
import { pageCount } from '../../engine/index.js';
import { addPage, deletePage, goToPage, movePage } from '../actions/pages.js';

let label: HTMLElement | null = null;
let buttons: Record<'prev' | 'next' | 'earlier' | 'later' | 'remove', HTMLButtonElement> | null = null;

function button(icon: string, title: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'btn icon';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = `<i data-lucide="${icon}"></i>`;
  b.addEventListener('click', run);
  return b;
}

export function buildPager(): HTMLElement {
  const pill = document.createElement('div');
  pill.className = 'pager';
  const inner = document.createElement('div');
  inner.className = 'inner';
  inner.setAttribute('role', 'group');
  inner.setAttribute('aria-label', 'Pages');
  label = document.createElement('span');
  label.className = 'pager-label';
  label.setAttribute('aria-live', 'polite');
  buttons = {
    prev: button('chevron-left', 'Previous page (Page Up)', () => goToPage(state.page - 1)),
    next: button('chevron-right', 'Next page (Page Down)', () => goToPage(state.page + 1)),
    earlier: button('arrow-left', 'Move this page earlier', () => movePage(state.page - 1)),
    later: button('arrow-right', 'Move this page later', () => movePage(state.page + 1)),
    remove: button('trash', 'Delete this page', () => deletePage()),
  };
  const sep = document.createElement('span');
  sep.className = 'pager-sep';
  inner.append(
    buttons.prev,
    label,
    buttons.next,
    sep,
    button('plus', 'Add a blank page after this one', () => addPage(false)),
    button('copy', 'Duplicate this page', () => addPage(true)),
    buttons.earlier,
    buttons.later,
    buttons.remove,
  );
  pill.append(inner);
  return pill;
}

export function updatePager(): void {
  if (!label || !buttons) return;
  const count = pageCount(state.doc as unknown as Record<string, unknown>);
  label.textContent = `Page ${state.page} / ${count}`;
  buttons.prev.disabled = buttons.earlier.disabled = state.page <= 1;
  buttons.next.disabled = buttons.later.disabled = state.page >= count;
  buttons.remove.disabled = count <= 1;
}
