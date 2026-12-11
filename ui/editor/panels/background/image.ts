// Editor background image.
import { commitBg, type BackgroundPanelHooks } from './hooks.js';
import { drawPhotoGrid, WAITING } from '../photo-grid.js';
import { uploadMedia } from '../../api.js';
import { toast } from '../../state.js';

// The panel is built again after every edit: the search and its photos are kept for the open design.
let kept: { designId: string; box: HTMLElement; draw: () => void } | null = null;

export function renderImage(root: HTMLElement, hooks: BackgroundPanelHooks): void {
  if (kept?.designId !== hooks.designId) kept = buildImage(hooks);
  else if (!kept.box.getElementsByClassName(WAITING).length) {
    root.append(kept.box);
    return;
  }
  root.append(kept.box);
  kept.draw();
}

function buildImage(hooks: BackgroundPanelHooks): { designId: string; box: HTMLElement; draw: () => void } {
  const box = document.createElement('div');
  box.innerHTML = '<h3>Image</h3>';
  // The native file input stays hidden behind a button in the app's style.
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/webp,image/gif';
  file.hidden = true;
  file.addEventListener('change', () => {
    const picked = file.files?.[0];
    if (picked) {
      void uploadMedia(hooks.designId, picked).then(
        (got) => commitBg(hooks, { kind: 'image', image: got.src }),
        (err: Error) => toast(`Import failed: ${err.message}`),
      );
    }
    file.value = '';
  });
  const up = document.createElement('button');
  up.type = 'button';
  up.className = 'btn upload-btn';
  up.innerHTML = '<i data-lucide="upload"></i> Upload a background';
  up.addEventListener('click', () => file.click());

  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search photos…';
  search.setAttribute('aria-label', 'Search background photos');
  const grid = document.createElement('div');
  grid.className = 'thumb-grid';
  box.append(file, up, search, grid);

  const draw = (): void => void drawPhotoGrid(grid, hooks.designId, search.value.trim(), 24,
    (src) => commitBg(hooks, { kind: 'image', image: src }));
  let timer = 0;
  search.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(draw, 250);
  });
  return { designId: hooks.designId, box, draw };
}
