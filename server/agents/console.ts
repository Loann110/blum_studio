// Console agents: which CLI may draw in the Create console, and the exact
// argv to launch it. Only Claude Code is offered: it alone has all three,
// verified with --help — per-launch MCP wiring (--mcp-config plus
// --strict-mcp-config), tool restriction (--tools, --allowedTools) and
// non-interactive resume (--resume). Other agents (Codex, Muse...) use Blum through Settings.
import path from "node:path";
import { ADAPTERS } from "./adapters.js";
import { root } from "../paths.js";

export const CONSOLE_AGENT_IDS = ["claude-code"] as const;
export type ConsoleAgentId = (typeof CONSOLE_AGENT_IDS)[number];

// Claude Code names MCP tools mcp__<server>__<tool>: keep Blum alone.
export const BLUM_TOOL_PREFIX = "mcp__blum-studio__*";
export const READ_UPLOADS = "Read(./**)";

// Claude Code's aliases for its latest models, the first one by default. The run never takes the
// model and effort of the user's own coding sessions: those are tuned for code, not for a page.
export const CONSOLE_MODELS = ["opus", "sonnet", "haiku", "fable"];
const CONSOLE_EFFORT = "medium";

// The Create page asks for a finished design, not a conversation. This replaces Claude Code's own
// coding prompt: the run is a designer with the Blum tools, whatever the user's Claude Code setup.
export const DESIGNER_PROMPT =
  "You are the designer behind Blum Studio's Create page. Use the Blum Studio MCP tools " +
  "to make the design the user asks for, right away and in full: never ask questions " +
  "first. Call overview first and follow it. When details are missing (names, dates, " +
  "contact, prices), use clear, realistic placeholders the user can edit later, and say so " +
  "in one line at the end. The Read tool opens only the files attached to the request: to " +
  "look at a photo, place it and use preview. Reply briefly, in the user's language, in " +
  "plain text without Markdown.";

export interface ConsoleAgent {
  id: string;
  name: string;
  version?: string;
  installed: boolean;
  usable: boolean; // offered in the console menu
  models: string[]; // the models it can run on, the default first
  reason?: string; // why it cannot run (not installed)
}

export async function consoleAgents(): Promise<ConsoleAgent[]> {
  const out: ConsoleAgent[] = [];
  for (const id of CONSOLE_AGENT_IDS) {
    const adapter = ADAPTERS.find((a) => a.id === id);
    if (!adapter) continue;
    let installed = false;
    let version: string | undefined;
    try {
      const found = await adapter.detect();
      installed = found.installed;
      version = found.version;
    } catch {
      installed = false;
    }
    out.push({
      id,
      name: adapter.name,
      version,
      installed,
      usable: installed,
      models: CONSOLE_MODELS,
      reason: installed ? undefined : `${adapter.name} is not installed.`,
    });
  }
  return out;
}

/* ---- launch argv (claude-code only) ---- */

export interface LaunchSpec {
  program: string;
  args: string[];
  env: Record<string, string>;
}

function mcpScript(): string {
  return path.join(root(), "server", "dist", "mcp.js");
}

// BLUM_SESSION reaches the MCP process Claude starts, so the designs it
// creates are attributed to this Create session (the server's own memory is
// another process and never sees them). BLUM_DESIGNS keeps both on one folder.
function mcpConfig(sessionId?: string): string {
  const env: Record<string, string> = { BLUM_ROOT: root() };
  if (sessionId) env.BLUM_SESSION = sessionId;
  if (process.env.BLUM_DESIGNS) env.BLUM_DESIGNS = process.env.BLUM_DESIGNS;
  return JSON.stringify({ mcpServers: { "blum-studio": { command: "node", args: [mcpScript()], env } } });
}

// The prompt is one argv element, verbatim: no shell, no interpolation.
export function claudeLaunch(prompt: string, resumeId?: string, sessionId?: string, model = CONSOLE_MODELS[0]): LaunchSpec {
  const args = [
    "-p",
    prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    mcpConfig(sessionId),
    "--strict-mcp-config",
    "--model",
    model,
    "--effort",
    CONSOLE_EFFORT,
    "--system-prompt",
    DESIGNER_PROMPT,
    // No user or project settings: their hooks, plugins and skills are for coding, and a run
    // carrying them costs five times the tokens before its first tool call.
    "--setting-sources",
    "",
    "--disable-slash-commands",
    // The one built-in tool: Read, for the attached documents.
    "--tools",
    "Read",
    "--allowedTools",
    BLUM_TOOL_PREFIX,
    // Read-only, and only inside the working dir: the uploads folder.
    READ_UPLOADS,
  ];
  if (resumeId) args.push("--resume", resumeId);
  // The working dir sits in the designs folder, often inside a repo: its coding memory stays out.
  return { program: "claude", args, env: { BLUM_ROOT: root(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } };
}

/* ---- stream-json events ---- */

// The real numbers Claude Code reports on its final result event: what the
// run cost in tokens and time. Absent fields stay absent.
export interface ConsoleUsage {
  tokens?: number;
  cached?: number; // of tokens, read from the prompt cache (about 10x cheaper)
  costUsd?: number;
  ms?: number;
  turns?: number;
}

export interface ConsoleEvent {
  time: number;
  kind: "text" | "tool" | "done" | "error";
  text?: string;
  tool?: string;
  agentSessionId?: string;
  usage?: ConsoleUsage;
}

const TOKEN_KEYS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];

function usageOf(parsed: Record<string, unknown>): ConsoleUsage | undefined {
  const raw = (typeof parsed.usage === "object" && parsed.usage ? parsed.usage : {}) as Record<string, unknown>;
  const num = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const usage: ConsoleUsage = {};
  const counts = TOKEN_KEYS.map((key) => num(raw[key])).filter((n): n is number => n !== undefined);
  if (counts.length) usage.tokens = counts.reduce((sum, n) => sum + n, 0);
  const cached = num(raw.cache_read_input_tokens);
  if (cached !== undefined) usage.cached = cached;
  const costUsd = num(parsed.total_cost_usd);
  if (costUsd !== undefined) usage.costUsd = costUsd;
  const ms = num(parsed.duration_ms);
  if (ms !== undefined) usage.ms = ms;
  const turns = num(parsed.num_turns);
  if (turns !== undefined) usage.turns = turns;
  return Object.keys(usage).length ? usage : undefined;
}

function eventOf(parsed: Record<string, unknown>, now: number): ConsoleEvent | null {
  const agentSessionId = typeof parsed.session_id === "string" ? parsed.session_id : undefined;
  const type = parsed.type;
  if (type === "assistant") {
    const content = (parsed.message as { content?: unknown[] } | undefined)?.content;
    if (!Array.isArray(content)) return null;
    const texts: string[] = [];
    let tool: string | undefined;
    for (const part of content) {
      if (typeof part !== "object" || !part) continue;
      const kind = (part as { type?: string }).type;
      if (kind === "text" && typeof (part as { text?: string }).text === "string") {
        texts.push((part as { text: string }).text);
      } else if (kind === "tool_use" && typeof (part as { name?: string }).name === "string") {
        tool = (part as { name: string }).name;
      }
    }
    if (tool) return { time: now, kind: "tool", tool, agentSessionId };
    if (texts.length) return { time: now, kind: "text", text: texts.join("\n"), agentSessionId };
    return null;
  }
  if (type === "result") {
    const text = typeof parsed.result === "string" ? parsed.result : "Done.";
    const error = parsed.is_error === true || parsed.subtype === "error";
    return { time: now, kind: error ? "error" : "done", text, agentSessionId, usage: usageOf(parsed) };
  }
  return null;
}

// One stdout line to zero or one transcript event. Non-JSON lines are kept
// as plain text so nothing the agent says is silently dropped.
export function parseStreamLine(line: string, now = Date.now()): ConsoleEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { time: now, kind: "text", text: trimmed };
  }
  if (typeof parsed !== "object" || !parsed) return null;
  return eventOf(parsed as Record<string, unknown>, now);
}

export function agentSessionOf(line: string): string | null {
  try {
    const parsed = JSON.parse(line) as { session_id?: unknown };
    return typeof parsed?.session_id === "string" ? parsed.session_id : null;
  } catch {
    return null;
  }
}
