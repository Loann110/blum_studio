// Editor Agent panel: the conversation that made this design, continued here.
// A design without one starts a new conversation about itself. The chat is
// the session page's (gallery/session/chat.ts); the page reloads the design
// as the agent changes it (commits.ts, watchRemote).
import { fetchAgents, fetchSession, fillAgents, mountChat } from '../../gallery/session/chat.js';
import type { EditorState } from '../state.js';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

export async function renderAgent(root: HTMLElement, st: EditorState): Promise<void> {
  const box = el('div', 'agent-chat');
  const transcript = el('div', 'transcript');
  transcript.setAttribute('role', 'log');
  transcript.setAttribute('aria-live', 'polite');
  transcript.setAttribute('aria-label', 'Agent activity');
  transcript.tabIndex = 0;
  const pickers = el('div', 'agent-pickers');
  const agentEl = el('select', 'agent-select');
  agentEl.setAttribute('aria-label', 'Agent');
  agentEl.title = 'The agent that answers the next message. Another one takes over with the conversation so far.';
  agentEl.hidden = true;
  const modelEl = el('select', 'agent-select');
  modelEl.setAttribute('aria-label', 'Model');
  modelEl.title = 'The model that answers the next message. The smaller ones are faster and cheaper.';
  modelEl.hidden = true;
  const effortEl = el('select', 'agent-select');
  effortEl.setAttribute('aria-label', 'Effort');
  effortEl.title = 'How long the agent thinks. More effort is slower and uses more tokens.';
  effortEl.hidden = true;
  pickers.append(agentEl, modelEl, effortEl);
  const composer = el('textarea', 'agent-composer');
  composer.rows = 3;
  composer.placeholder = 'Ask for a change…';
  composer.setAttribute('aria-label', 'Message to the agent');
  const chips = el('div', 'chips');
  chips.setAttribute('aria-label', 'Attached files');
  const attach = el('button', 'btn');
  attach.type = 'button';
  attach.textContent = '+ Files';
  attach.setAttribute('aria-label', 'Attach photos or documents');
  const send = el('button', 'btn primary');
  send.type = 'button';
  send.textContent = 'Send';
  const status = el('p', 'agent-status');
  status.setAttribute('role', 'status');
  box.append(transcript, pickers, composer, chips, attach, send, status);
  root.append(box);
  // Finding the installed agents takes a moment: nothing can be sent before.
  send.disabled = true;
  status.textContent = 'Looking for your agents…';

  const agents = await fetchAgents();
  const session = st.session ? await fetchSession(st.session) : null;
  if (!box.isConnected) return; // another panel took the place meanwhile
  const parts = { transcript, composer, send, status, attach, chips, agent: agentEl, model: modelEl, effort: effortEl };

  const chat = mountChat(parts, {
    start: async (text, attachments, model, effort) => {
      const res = await fetch('/api/console/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Blum-Request': '1' },
        body: JSON.stringify({ prompt: text, attachments, agent: agentEl.value, model, effort, designId: st.id, format: st.doc.format ?? 'story' }),
      });
      if (!res.ok) {
        // A refusal says why (an agent that cannot read a PDF): show it.
        const detail = res.status === 400 ? ((await res.json()) as { detail?: string }).detail : undefined;
        status.textContent = res.status === 409
          ? 'Another agent is already running. Wait for it, then retry.'
          : detail ?? 'Could not start the agent. Try again.';
        return null;
      }
      const id = ((await res.json()) as { id: string }).id;
      st.session = id;
      transcript.replaceChildren();
      // The conversation exists now: the top bar links to it.
      const link = document.getElementById('session-link') as HTMLAnchorElement | null;
      if (link) {
        link.href = `/create/${id}`;
        link.hidden = false;
      }
      return id;
    },
  });

  fillAgents(parts, agents, session);
  if (session) {
    chat.show(session);
    return;
  }
  if (!agentEl.value) {
    status.textContent = 'Install Claude Code or Antigravity to ask an agent from here.';
    return;
  }
  send.disabled = false;
  status.textContent = '';
  const hint = el('p', 'agent-hint');
  hint.textContent = 'Ask an agent to change this design.';
  transcript.append(hint);
}
