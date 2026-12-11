// Agent chat: one conversation and its composer, shared by the session page
// and the editor's Agent panel. The stream arrives by POST (so the request
// carries the guard headers) and is read line by line; the button sends
// while idle and stops while running.
import { mountAttachments } from './attach.js';
import { appendEvent, type TranscriptEvent } from './transcript.js';

export interface ChatSession {
  id: string;
  title: string;
  agent: string;
  model?: string;
  effort?: string;
  designIds: string[];
  status: string;
  transcript: TranscriptEvent[];
}

/** One choice of a picker: a model or an effort. */
export interface ChatChoice {
  id: string;
  name: string;
}

export interface ChatModel extends ChatChoice {
  efforts: ChatChoice[];
  /** Why the user's account cannot run it. */
  locked?: string;
}

export interface ChatAgent {
  id: string;
  name: string;
  usable: boolean;
  models: ChatModel[];
}

export interface ChatParts {
  transcript: HTMLElement;
  composer: HTMLTextAreaElement;
  send: HTMLButtonElement;
  status: HTMLElement;
  attach: HTMLButtonElement;
  chips: HTMLElement;
  agent: HTMLSelectElement;
  model: HTMLSelectElement;
  effort: HTMLSelectElement;
}

export interface ChatHooks {
  /** No session yet: starts one with the first message. Returns its id, or null with the reason in the status. */
  start?: (text: string, attachments: string[], model?: string, effort?: string) => Promise<string | null>;
  /** A run started or ended: the page refreshes what depends on it. */
  changed?: (running: boolean) => void;
}

const POST = { 'Content-Type': 'application/json', 'X-Blum-Request': '1' };

export async function fetchAgents(): Promise<ChatAgent[]> {
  try {
    const res = await fetch('/api/console/agents');
    return res.ok ? ((await res.json()) as ChatAgent[]) : [];
  } catch {
    return [];
  }
}

export async function fetchSession(id: string): Promise<ChatSession | null> {
  try {
    const res = await fetch(`/api/console/sessions/${encodeURIComponent(id)}`);
    return res.ok ? ((await res.json()) as ChatSession) : null;
  } catch {
    return null;
  }
}

/** One picker, the default first; `current` is selected when it is a choice. */
function fillPicker(select: HTMLSelectElement, choices: Array<ChatChoice & { locked?: string }>, current?: string): void {
  select.innerHTML = '';
  select.hidden = choices.length === 0;
  for (const choice of choices) {
    const option = document.createElement('option');
    option.value = choice.id;
    option.textContent = choice.locked ? `${choice.name} (${choice.locked})` : choice.name;
    option.disabled = Boolean(choice.locked);
    select.append(option);
  }
  if (current && choices.some((c) => c.id === current && !c.locked)) select.value = current;
}

/** The models of one agent, and the efforts of the one picked. */
export function fillPickers(modelEl: HTMLSelectElement, effortEl: HTMLSelectElement, models: ChatModel[], model?: string, effort?: string): void {
  const fillEfforts = (current?: string): void =>
    fillPicker(effortEl, models.find((m) => m.id === modelEl.value)?.efforts ?? [], current);
  fillPicker(modelEl, models, model);
  fillEfforts(effort);
  modelEl.onchange = () => fillEfforts(effortEl.value);
}

/** The agents, with the models and efforts of the one picked. The conversation's own come back when it is picked again. */
export function fillAgents(parts: Pick<ChatParts, 'agent' | 'model' | 'effort'>, agents: ChatAgent[], session?: ChatSession | null): void {
  const usable = agents.filter((a) => a.usable);
  const fillRest = (): void => {
    const own = session?.agent === parts.agent.value ? session : null;
    fillPickers(parts.model, parts.effort, usable.find((a) => a.id === parts.agent.value)?.models ?? [], own?.model, own?.effort);
  };
  fillPicker(parts.agent, usable, session?.agent);
  fillRest();
  parts.agent.onchange = fillRest;
}

export function mountChat(parts: ChatParts, hooks: ChatHooks = {}): { show(session: ChatSession): void } {
  let sessionId: string | null = null;
  let running = false;
  let stopping = false;
  /** Events already on screen: the stream replays only what is newer. */
  let shown = 0;
  const files = mountAttachments(parts.attach, parts.chips, (text) => { parts.status.textContent = text; });

  function setRunning(): void {
    running = true;
    stopping = false;
    parts.send.textContent = 'Stop';
    parts.send.disabled = false;
    parts.status.textContent = 'The agent is working…';
    hooks.changed?.(true);
  }

  function setIdle(status: string): void {
    running = false;
    stopping = false;
    parts.send.textContent = 'Send';
    parts.send.disabled = false;
    parts.status.textContent = status === 'error' ? 'The run stopped with an error.' : 'Idle.';
    hooks.changed?.(false);
  }

  async function follow(): Promise<void> {
    if (!sessionId) return;
    setRunning();
    let res: Response;
    try {
      res = await fetch(`/api/console/sessions/${encodeURIComponent(sessionId)}/stream`, {
        method: 'POST',
        headers: POST,
        body: JSON.stringify({ after: shown }),
      });
    } catch {
      parts.status.textContent = 'Lost the connection. Reload the page.';
      return;
    }
    if (!res.ok || !res.body) {
      parts.status.textContent = 'Lost the connection. Reload the page.';
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let tail = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // The chat left the page (the editor shows another panel): stop reading, the run goes on.
      if (!parts.transcript.isConnected) {
        void reader.cancel();
        return;
      }
      tail += decoder.decode(value, { stream: true });
      const lines = tail.split('\n');
      tail = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    }
    if (tail.trim()) handleLine(tail);
  }

  function handleLine(line: string): void {
    if (!line.trim()) return;
    let event: TranscriptEvent & { status?: string };
    try {
      event = JSON.parse(line) as TranscriptEvent & { status?: string };
    } catch {
      return;
    }
    if (event.kind === 'end') {
      setIdle(event.status ?? 'idle');
      return;
    }
    shown += 1;
    appendEvent(parts.transcript, event);
  }

  async function send(): Promise<void> {
    if (running) {
      await stop();
      return;
    }
    const text = parts.composer.value.trim();
    if (!text) {
      if (parts.chips.childElementCount) parts.status.textContent = 'Say what to do with the files.';
      parts.composer.focus();
      return;
    }
    // The stream renders the saved message: no local copy, which it would replay.
    parts.send.disabled = true;
    const agent = parts.agent.value || undefined;
    const model = parts.model.value || undefined;
    const effort = parts.effort.value || undefined;
    try {
      const attachments = await files.paths();
      if (!sessionId) {
        sessionId = (await hooks.start?.(text, attachments, model, effort)) ?? null;
        if (!sessionId) {
          parts.send.disabled = false;
          return;
        }
      } else {
        const res = await fetch(`/api/console/sessions/${encodeURIComponent(sessionId)}/message`, {
          method: 'POST',
          headers: POST,
          body: JSON.stringify({ text, attachments, agent, model, effort }),
        });
        if (res.status === 409) {
          parts.status.textContent = 'Another agent is already running. Wait for it, then retry.';
          parts.send.disabled = false;
          return;
        }
        if (res.status === 400) {
          // A refusal says why (a model the account cannot run): show it.
          parts.status.textContent = ((await res.json()) as { detail?: string }).detail ?? 'Could not send. Try again.';
          parts.send.disabled = false;
          return;
        }
        if (!res.ok) throw new Error();
      }
      parts.composer.value = '';
      files.clear();
      void follow();
    } catch {
      parts.status.textContent = 'Could not send. Try again.';
      parts.send.disabled = false;
    }
  }

  async function stop(): Promise<void> {
    if (stopping || !sessionId) return;
    stopping = true;
    parts.send.disabled = true;
    parts.status.textContent = 'Stopping…';
    try {
      await fetch(`/api/console/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST', headers: POST });
    } catch {
      /* the stream end carries the outcome */
    }
  }

  parts.send.addEventListener('click', () => void send());
  parts.composer.addEventListener('keydown', (event) => {
    // The editor's shortcuts (Delete, arrows, Ctrl+Z) stay out of the message.
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });

  return {
    show(session) {
      sessionId = session.id;
      parts.transcript.innerHTML = '';
      for (const event of session.transcript) appendEvent(parts.transcript, event);
      shown = session.transcript.length;
      if (session.status === 'running') void follow();
      else setIdle(session.status);
    },
  };
}
