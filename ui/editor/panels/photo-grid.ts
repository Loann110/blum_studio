// Editor photo grid: the built-in library, then the stock services, for the
// images and background panels.
import { getResources, importStock, importUrl, searchStock } from '../api.js';
import { toast } from '../state.js';

interface PhotoEntry {
  id: string;
  url: string;
  description: string;
}

const STOCK_NAMES: Record<string, string> = { blum: 'Blum Assets', pexels: 'Pexels', pixabay: 'Pixabay', unsplash: 'Unsplash' };

/** One photo tile; a stock photo carries its photographer, linked to its page. */
function photoTile(src: string, label: string, pick: () => void, credit?: { text: string; page: string }): HTMLElement {
  const fig = document.createElement('figure');
  fig.className = 'photo';
  fig.title = label;
  const img = document.createElement('img');
  img.src = src;
  img.alt = label;
  img.loading = 'lazy';
  img.addEventListener('click', pick);
  fig.append(img);
  if (credit?.text && /^https?:\/\//.test(credit.page)) {
    const by = document.createElement('a');
    by.className = 'photo-credit';
    by.href = credit.page;
    by.target = '_blank';
    by.rel = 'noopener';
    by.textContent = credit.text;
    fig.append(by);
  }
  return fig;
}

/** A search cut short (another panel opened) leaves this note: the grid is drawn again when it comes back. */
export const WAITING = 'grid-note waiting';

function gridNote(text: string, className = 'grid-note'): HTMLElement {
  const note = document.createElement('p');
  note.className = className;
  note.textContent = text;
  return note;
}

/**
 * Shared photo grid behind the images and background panels: the built-in
 * library, then what the stock services find. `onPick` gets the address to
 * use in the design, once the photo is imported.
 */
export async function drawPhotoGrid(
  grid: HTMLElement,
  designId: string,
  query: string,
  limit: number,
  onPick: (src: string) => void,
): Promise<void> {
  const turn = String(Number(grid.dataset.turn ?? 0) + 1);
  grid.dataset.turn = turn;
  // Typed on meanwhile, or the panel closed: the newer search draws the grid.
  const stale = (): boolean => grid.dataset.turn !== turn || !grid.isConnected;
  const pick = (load: () => Promise<{ src: string; attribution?: string }>) => async (): Promise<void> => {
    toast('Adding the photo…');
    try {
      const got = await load();
      onPick(got.src);
      if (got.attribution) toast(`This photo asks for a credit: ${got.attribution}`);
    } catch (err) {
      toast(`Import failed: ${(err as Error).message}`);
    }
  };
  grid.replaceChildren(gridNote('Loading…', WAITING));
  try {
    const photos = await getResources<PhotoEntry[]>('photos', query, limit);
    if (stale()) return;
    grid.replaceChildren(...photos.slice(0, limit).map((p) =>
      photoTile(p.url, p.description || p.id, () => void pick(() => importUrl(designId, p.url, p.id))())));
  } catch (err) {
    if (stale()) return;
    grid.replaceChildren(gridNote(`Could not load: ${(err as Error).message}`));
  }
  if (query.length < 2) {
    if (!grid.children.length) grid.append(gridNote('No photos found.'));
    return;
  }
  const waiting = gridNote('Searching the photo services…', WAITING);
  grid.append(waiting);
  // The services count every search: wait for the typing to stop.
  await new Promise((r) => setTimeout(r, 500));
  if (stale()) return;
  try {
    const { photos, notes, unset } = await searchStock(query);
    if (stale()) return;
    waiting.remove();
    for (const [service, name] of Object.entries(STOCK_NAMES)) {
      const rows = photos.filter((p) => p.id.startsWith(`${service}:`));
      if (!rows.length) continue;
      grid.append(gridNote(name, 'grid-head'), ...rows.map((p) =>
        photoTile(p.thumb, p.description || p.id, () => void pick(() => importStock(designId, p.id))(), { text: p.photographer, page: p.page })));
    }
    if (!grid.children.length) grid.append(gridNote('No photos found.'));
    for (const note of notes) grid.append(gridNote(note.replace(/^\w+/, (s) => STOCK_NAMES[s] ?? s)));
    if (unset.length) {
      const more = gridNote(`To search ${unset.map((s) => STOCK_NAMES[s] ?? s).join(', ')} too, add a free key in `);
      const link = document.createElement('a');
      link.href = '/settings';
      link.target = '_blank';
      link.textContent = 'Settings';
      more.append(link, '.');
      grid.append(more);
    }
  } catch (err) {
    if (stale()) return;
    waiting.className = 'grid-note';
    waiting.textContent = `Could not search the photo services: ${(err as Error).message}`;
  }
}
