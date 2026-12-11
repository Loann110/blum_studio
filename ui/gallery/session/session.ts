// Session: the agent run on the right, its design on the left. The chat
// itself (stream, send, stop, agent, model, effort) lives in chat.ts.
import { openHref, shownDesign, startPreview, trackDesigns } from './preview.js';
import { fetchAgents, fetchSession, fillAgents, mountChat, type ChatSession } from './chat.js';
import { renderRecents } from '../designs/recents.js';
import { downloadDesign } from '../../editor/actions/download.js';
import { pageCount } from '../../engine/index.js';

const sessionId = window.location.pathname.split('/').pop() ?? '';
const titleEl = document.getElementById('title') as HTMLElement;
const metaEl = document.getElementById('meta') as HTMLElement;
const sendEl = document.getElementById('send') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLElement;
const pickers = {
  agent: document.getElementById('agent') as HTMLSelectElement,
  model: document.getElementById('model') as HTMLSelectElement,
  effort: document.getElementById('effort') as HTMLSelectElement,
};
const openEl = document.getElementById('open-studio') as HTMLAnchorElement;
const pngEl = document.getElementById('download-png') as HTMLButtonElement;
const pdfEl = document.getElementById('download-pdf') as HTMLButtonElement;
const renameEl = document.getElementById('rename') as HTMLButtonElement;
const removeEl = document.getElementById('remove') as HTMLButtonElement;

let running = false;

const chat = mountChat({
  transcript: document.getElementById('transcript') as HTMLElement,
  composer: document.getElementById('composer') as HTMLTextAreaElement,
  send: sendEl,
  attach: document.getElementById('attach') as HTMLButtonElement,
  chips: document.getElementById('chips') as HTMLElement,
  status: statusEl,
  ...pickers,
}, {
  changed: (now) => {
    running = now;
    void refreshDesigns();
  },
});

initTheme();
renderRecents();
void boot();

/* ---- theme (same switch as the other gallery pages) ---- */

function initTheme(): void {
  document.documentElement.dataset.theme = '';
  try {
    localStorage.removeItem('blum-theme');
  } catch {
    /* nothing stored */
  }
}

/* ---- load ---- */

async function boot(): Promise<void> {
  const session = await fetchSession(sessionId);
  if (!session) {
    titleEl.textContent = 'Unknown session';
    statusEl.textContent = 'This session does not exist.';
    sendEl.disabled = true;
    return;
  }
  titleEl.textContent = session.title;
  metaEl.textContent = metaOf(session);
  startPreview(session.designIds);
  syncLinks();
  chat.show(session);
  fillAgents(pickers, await fetchAgents(), session);
  // New designs land mid-run: re-read the session while the agent works.
  window.setInterval(() => {
    if (running && !document.hidden) void refreshDesigns();
  }, 2500);
}

// Agent, model and effort when the session has them, then the status.
function metaOf(session: ChatSession): string {
  return [session.agent, session.model, session.effort && `${session.effort} effort`, session.status].filter(Boolean).join(' · ');
}

/** Open in Studio and the downloads follow the design on screen. */
function syncLinks(): void {
  openEl.href = openHref();
  pngEl.hidden = pdfEl.hidden = !shownDesign();
}

async function download(kind: 'png' | 'pdf'): Promise<void> {
  const id = shownDesign();
  if (!id) return;
  const say = (text: string): void => { statusEl.textContent = text; };
  try {
    // Read now: the agent may have added pages since the preview.
    const res = await fetch(`/api/designs/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`server answered ${res.status}`);
    const { design } = (await res.json()) as { design: Record<string, unknown> };
    await downloadDesign(kind, id, pageCount(design), null, say);
  } catch (err) {
    say(`Export failed: ${(err as Error).message}`);
  }
}

pngEl.addEventListener('click', () => void download('png'));
pdfEl.addEventListener('click', () => void download('pdf'));

// A tab click shows another design: its handler ran first, the links follow.
(document.getElementById('tabs') as HTMLElement).addEventListener('click', syncLinks);

// Designs created mid-run join the tabs without a reload.
async function refreshDesigns(): Promise<void> {
  const session = await fetchSession(sessionId);
  if (!session) return;
  trackDesigns(session.designIds);
  titleEl.textContent = session.title;
  metaEl.textContent = metaOf(session);
  syncLinks();
}

/* ---- rename and delete (the designs stay) ---- */

let renaming = false;

renameEl.addEventListener('click', () => {
  if (renaming) return;
  renaming = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = titleEl.textContent ?? '';
  input.maxLength = 80;
  input.setAttribute('aria-label', 'Session title');
  titleEl.textContent = '';
  titleEl.append(input);
  input.focus();
  input.select();
  const commit = async (save: boolean): Promise<void> => {
    if (!renaming) return;
    renaming = false;
    const title = input.value.trim();
    if (!save || !title) {
      void refreshTitle();
      return;
    }
    try {
      const res = await fetch(`/api/console/sessions/${encodeURIComponent(sessionId)}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Blum-Request': '1' },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error();
    } catch {
      /* the title stays until the next load */
    }
    titleEl.textContent = title;
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void commit(true);
    else if (event.key === 'Escape') void commit(false);
  });
  input.addEventListener('blur', () => void commit(true));
});

async function refreshTitle(): Promise<void> {
  const session = await fetchSession(sessionId);
  if (session) titleEl.textContent = session.title;
}

let arming = false;

removeEl.addEventListener('click', () => {
  if (!arming) {
    arming = true;
    removeEl.textContent = 'Sure?';
    window.setTimeout(() => {
      arming = false;
      removeEl.textContent = 'Delete';
    }, 3000);
    return;
  }
  void (async () => {
    try {
      const res = await fetch(`/api/console/sessions/${encodeURIComponent(sessionId)}/delete`, {
        method: 'POST',
        headers: { 'X-Blum-Request': '1' },
      });
      if (!res.ok) throw new Error();
      window.location.href = '/designs';
    } catch {
      statusEl.textContent = 'Could not delete the session.';
    } finally {
      arming = false;
      removeEl.textContent = 'Delete';
    }
  })();
});
