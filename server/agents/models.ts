// The models and efforts each console agent offers, the default first. Antigravity and Codex say
// which ones the user's account may run: the others are shown locked. Claude Code has no such list.
// The run never takes the model and effort of the user's own coding sessions: those are tuned for
// code, not for a page.
import type { ConsoleAgentId } from "./console.js";
import { runCommand } from "./run.js";

// One choice of a picker: a model or an effort.
export interface ConsoleChoice {
  id: string; // what the CLI takes
  name: string;
}

export interface ConsoleModel extends ConsoleChoice {
  efforts: ConsoleChoice[]; // how long it can think, the default first; empty when it has no setting
  locked?: string; // why the user's account cannot run it
}

const EFFORTS: ConsoleChoice[] = [
  { id: "medium", name: "Medium effort" },
  { id: "low", name: "Low effort" },
  { id: "high", name: "High effort" },
  { id: "xhigh", name: "Extra high effort" },
  { id: "max", name: "Max effort" },
];

// What each agent offers when its own list cannot be read.
// shortcut: Claude Code's and Codex's ids are listed by hand, update them when Anthropic or OpenAI rename them.
const KNOWN: Record<ConsoleAgentId, ConsoleModel[]> = {
  "claude-code": [
    { id: "opus", name: "Opus", efforts: EFFORTS },
    { id: "sonnet", name: "Sonnet", efforts: EFFORTS },
    { id: "haiku", name: "Haiku", efforts: EFFORTS },
    { id: "fable", name: "Fable", efforts: EFFORTS },
  ],
  antigravity: [
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", efforts: EFFORTS.filter((e) => e.id !== "max") },
  ],
  codex: [
    // The Lunas first: some ChatGPT accounts are refused the others.
    { id: "gpt-6-luna", name: "GPT-6 Luna", efforts: EFFORTS },
    { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", efforts: EFFORTS },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: EFFORTS },
    { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", efforts: EFFORTS },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", efforts: EFFORTS },
  ],
};

// Antigravity's other models (antigravity.google/docs/models). Google prints no id for them, and
// none is needed: the ones an account has come from `agy models` with theirs.
// shortcut: names and plans are listed by hand, update them when Google changes its plans.
const AGY_PLANS: Record<string, string[]> = {
  "paid plan": ["Gemini 4 Neon", "Gemini 4 Carbon", "Claude Opus 5.5", "Claude Sonnet 5.5", "Orchestrator"],
  "Enterprise plan": ["Gemini 4 Argon", "Gemini 3.8 Flash", "Gemini 3.7 Flash", "Gemini 3.6 Flash", "Gemini 3.1 Pro"],
};

/** `agy models` prints one line per model and effort ("gemini-4-neon-high<tab>Gemini 4 Neon (High)"): one entry per model. */
function agyModels(stdout: string): ConsoleModel[] {
  const found = new Map<string, { name: string; levels: string[] }>();
  for (const line of stdout.split(/\r?\n/)) {
    const [id, name] = line.split("\t").map((part) => part.trim());
    if (!id || !name) continue;
    const split = /^(.+)-(low|medium|high|xhigh|max)$/.exec(id);
    const entry = found.get(split?.[1] ?? id) ?? { name: split ? name.replace(/ \([^()]*\)$/, "") : name, levels: [] };
    if (split) entry.levels.push(split[2] as string);
    found.set(split?.[1] ?? id, entry);
  }
  return [...found].map(([id, { name, levels }]) => ({ id, name, efforts: EFFORTS.filter((e) => levels.includes(e.id)) }));
}

function withLocked(open: ConsoleModel[]): ConsoleModel[] {
  const locked = Object.entries(AGY_PLANS).flatMap(([plan, names]) =>
    names.filter((name) => !open.some((m) => m.name.startsWith(name))).map((name) => ({ id: name, name, efforts: [], locked: plan })));
  return [...open, ...locked];
}

// The agent's own answer, null when it gives none (offline, signed out, an older CLI).
async function ask(agent: ConsoleAgentId): Promise<ConsoleModel[] | null> {
  if (agent === "antigravity") {
    const open = agyModels((await runCommand("agy", ["models"])).stdout);
    return open.length ? withLocked(open) : null;
  }
  if (agent === "codex") {
    try {
      const { models } = JSON.parse((await runCommand("codex", ["debug", "models"])).stdout) as { models: Array<{ slug: string }> };
      const open = new Set(models.map((m) => m.slug));
      if (!KNOWN.codex.some((m) => open.has(m.id))) return null;
      return KNOWN.codex.map((m) => (open.has(m.id) ? m : { ...m, locked: "not on your account" }));
    } catch {
      return null;
    }
  }
  return null;
}

const answers = new Map<ConsoleAgentId, ConsoleModel[]>();

/** The models of one agent. Asking its CLI takes a second or two: only `fresh` (a page opening) asks again. */
export async function consoleModels(agent: ConsoleAgentId, fresh = false): Promise<ConsoleModel[]> {
  if (fresh || !answers.has(agent)) {
    const answer = await ask(agent);
    if (answer) answers.set(agent, answer);
  }
  return answers.get(agent) ?? (agent === "antigravity" ? withLocked(KNOWN.antigravity) : KNOWN[agent]);
}
