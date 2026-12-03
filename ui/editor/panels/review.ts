// Editor review panel: checks and care score.
import { findItem, type DesignItem, type EditorState } from '../state.js';
import { hooks, loadNote } from './hooks.js';
import { checkDesign, getUsage, type AgentUsage } from '../api.js';

interface PanelFinding {
  check: string;
  level: string;
  item: string;
  message: string;
  /** The page of the finding, when the design has several. */
  page?: number;
}

/** What the panel calls an item: its name, else the start of its text, else its id. */
function labelFor(it: DesignItem | null, id: string): string {
  if (!it) return id;
  if (it.name && it.name !== it.id) return it.name;
  if (it.type === 'text') {
    const words = String((it.props as Record<string, unknown> | undefined)?.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (words) return words.length > 26 ? `${words.slice(0, 25)}…` : words;
  }
  return it.name || it.id;
}

/** The finding sentence with raw ids swapped for item labels. */
function friendly(f: PanelFinding): string {
  const design = hooks?.state.design;
  if (!design) return f.message;
  return f.message.replace(/'([^']+)'/g, (whole, id: string) => {
    const it = findItem(design, id);
    return it ? `'${labelFor(it, id)}'` : whole;
  });
}

function shortTokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

function shortTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** Measured figures when the console made the design, else a labelled estimate. */
function usageLine(u: Partial<AgentUsage>): string {
  const m = u.measured;
  if (m) {
    const shared = m.designs > 1 ? ` · whole session, ${m.designs} designs` : '';
    // Runs recorded before the cache split carry no cached count: say nothing then.
    const cached = m.cached ? ` (${shortTokens(m.cached)} cached)` : '';
    return `Claude Code: ${shortTokens(m.tokens)} tokens${cached} · ` +
      `$${m.costUsd.toFixed(2)} · ${shortTime(m.ms / 1000)} · measured${shared}`;
  }
  const cal = u.calibration ?? { factor: 1, samples: 0 };
  const basis = cal.samples ? `calibrated on ${cal.samples} measured run${cal.samples === 1 ? '' : 's'}` : 'uncalibrated';
  const calls = u.calls ?? 0;
  return `Agent: ${calls} call${calls === 1 ? '' : 's'} · ${shortTime(u.active ?? 0)} active · ` +
    `~$${((u.usd ?? 0) * cal.factor).toFixed(2)} (estimate, ${basis})`;
}

interface Report { findings: PanelFinding[]; score: number }
interface View { id: string; page: number; score: HTMLElement; findings: HTMLElement; agent: HTMLElement }

// The panel is rebuilt on every commit and the check runs a browser on the server: show the last report at
// once, and ask again only when the design has rested a moment, or on a click.
const REST_MS = 1200;
let last: { id: string; report?: Report; error?: string; usage?: Partial<AgentUsage> } | null = null;
let checked: unknown = null; // the design the last check was asked for
let view: View | null = null; // the panel on screen, which a late answer paints
let timer: ReturnType<typeof setTimeout> | undefined;

async function check(id: string): Promise<void> {
  clearTimeout(timer);
  checked = hooks?.state.design;
  let report: Report | undefined;
  let error: string | undefined;
  try {
    report = (await checkDesign(id)) as Report;
  } catch (err) {
    error = (err as Error).message;
  }
  const usage = await getUsage(id).catch(() => undefined); // the estimate is optional; the score still shows
  last = { id, report, error, usage };
  if (view?.id === id) paint(view);
}

function paint(v: View): void {
  if (!last || last.id !== v.id) return;
  const { score, findings, agent } = v;
  if (last.usage && (last.usage.calls || last.usage.measured)) agent.textContent = usageLine(last.usage);
  findings.innerHTML = '';
  if (!last.report) {
    score.textContent = 'Score: unavailable';
    findings.append(loadNote(`Check failed: ${last.error}`));
    return;
  }
  const report = last.report;
  score.textContent = `Score: ${report.score} / 100`;
  score.dataset.grade = report.score >= 85 ? 'good' : report.score >= 60 ? 'fair' : 'low';
  // The score is the whole design's; the list is the page shown, whose items can be selected.
  const here = report.findings.filter((f) => f.page === undefined || f.page === v.page);
  const elsewhere = report.findings.filter((f) => f.level !== 'info').length - here.filter((f) => f.level !== 'info').length;
  const errors = here.filter((f) => f.level === 'error');
  const warns = here.filter((f) => f.level === 'warn');
  const notes = here.filter((f) => f.level !== 'error' && f.level !== 'warn');
  if (here.length === 0) {
    findings.innerHTML = `<p style="font-size:12px">${elsewhere > 0 ? 'Clean on this page.' : 'Clean: no findings.'}</p>`;
  }
  if (elsewhere > 0) {
    findings.append(loadNote(`${elsewhere} more on other pages: turn the pages to see them.`));
  }
  const row = (f: PanelFinding): HTMLElement => {
    const div = document.createElement('div');
    div.className = `finding ${f.level}`;
    div.textContent = friendly(f);
    div.title = `${f.check} (${f.item || 'design'})`;
    div.addEventListener('click', () => {
      if (f.item) hooks?.setSelection([f.item]);
    });
    return div;
  };
  const show = (list: PanelFinding[], title: string): void => {
    if (list.length === 0) return;
    const head = document.createElement('h3');
    head.textContent = title;
    findings.append(head, ...list.map(row));
  };
  show(errors, 'Errors');
  show(warns, 'Warnings');
  if (notes.length > 0) {
    const fold = document.createElement('details');
    const head = document.createElement('summary');
    head.textContent = notes.length === 1 ? '1 note' : `${notes.length} notes`;
    head.style.fontSize = '12px';
    fold.append(head, ...notes.map(row));
    findings.append(fold);
  }
}

export async function renderReview(root: HTMLElement, st: EditorState): Promise<void> {
  if (!hooks) return;
  const box = document.createElement('div');
  box.className = 'review-head';
  const score = document.createElement('div');
  score.className = 'score-chip';
  score.textContent = 'Score: …';
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.innerHTML = '<i data-lucide="shield"></i> Check design';
  const findings = document.createElement('div');
  const agent = document.createElement('div');
  agent.className = 'agent-usage';
  btn.addEventListener('click', () => void check(st.id));
  box.append(score, btn, agent);
  root.append(box, findings);
  view = { id: st.id, page: st.page, score, findings, agent };
  paint(view);
  if (last?.id !== st.id) await check(st.id);
  else if (checked !== st.design) {
    clearTimeout(timer);
    timer = setTimeout(() => void check(st.id), REST_MS);
  }
}
