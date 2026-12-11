// Console agents: which CLI may draw in the Create console, and the exact
// argv to launch it. Claude Code, Antigravity and Codex are offered: each has all
// three, verified with real runs: MCP wiring for one launch, a limit to the
// Blum tools, and non-interactive resume. Muse has the flags but no verified run yet:
// it uses Blum through Settings, like the agents with no headless mode (Freebuff, Cursor).
import path from "node:path";
import { ADAPTERS, type AgentState } from "./adapters.js";
import { consoleModels, type ConsoleModel } from "./models.js";
import { root } from "../paths.js";

export const CONSOLE_AGENT_IDS = ["claude-code", "antigravity", "codex"] as const;
export type ConsoleAgentId = (typeof CONSOLE_AGENT_IDS)[number];

export function isConsoleAgent(id: unknown): id is ConsoleAgentId {
  return (CONSOLE_AGENT_IDS as readonly unknown[]).includes(id);
}

// Claude Code names MCP tools mcp__<server>__<tool>: keep Blum alone.
export const BLUM_TOOL_PREFIX = "mcp__blum-studio__*";
export const READ_UPLOADS = "Read(./**)";

// The Create page asks for a finished design, not a conversation. This replaces Claude Code's own
// coding prompt (Antigravity gets it ahead of the request): the run is a designer with the Blum
// tools, whatever the user's own setup.
export const DESIGNER_PROMPT =
  "You are the designer behind Blum Studio's Create page. Use the Blum Studio MCP tools " +
  "to make the design the user asks for, right away and in full: never ask questions " +
  "first. Call overview first and follow it. When details are missing (names, dates, " +
  "contact, prices), use clear, realistic placeholders the user can edit later, and say so " +
  "in one line at the end. You can read only the files attached to the request: to " +
  "look at a photo, place it and use preview. Reply briefly, in the user's language, in " +
  "plain text without Markdown.";

export interface ConsoleAgent {
  id: string;
  name: string;
  version?: string;
  installed: boolean;
  usable: boolean; // offered in the console menu
  models: ConsoleModel[]; // the default first, then the ones the account cannot run
  reason?: string; // why it cannot run (not installed)
}

export async function consoleAgents(fresh = false): Promise<ConsoleAgent[]> {
  const agents = await Promise.all(CONSOLE_AGENT_IDS.map(async (id): Promise<ConsoleAgent | null> => {
    const adapter = ADAPTERS.find((a) => a.id === id);
    if (!adapter) return null;
    const [found, models] = await Promise.all([
      adapter.detect().catch((): AgentState => ({ installed: false })),
      consoleModels(id, fresh),
    ]);
    return {
      id,
      name: adapter.name,
      version: found.version,
      installed: found.installed,
      usable: found.installed,
      models,
      reason: found.installed ? undefined : `${adapter.name} is not installed.`,
    };
  }));
  return agents.filter((a) => a !== null);
}

/* ---- launch argv ---- */

export interface LaunchSpec {
  program: string;
  args: string[];
  env: Record<string, string>;
  files: Record<string, string>; // written in the working dir before the launch: relative path, content
  stdin?: string; // the prompt, for a CLI that reads it there
  parse: (line: string) => ConsoleEvent | null; // one stdout line to zero or one transcript event
}

function mcpScript(): string {
  return path.join(root(), "server", "dist", "mcp.js");
}

// BLUM_SESSION reaches the MCP process Claude starts, so the designs it
// creates are attributed to this Create session (the server's own memory is
// another process and never sees them). BLUM_DESIGNS keeps both on one folder.
function mcpEnv(sessionId?: string): Record<string, string> {
  const env: Record<string, string> = { BLUM_ROOT: root() };
  if (sessionId) env.BLUM_SESSION = sessionId;
  if (process.env.BLUM_DESIGNS) env.BLUM_DESIGNS = process.env.BLUM_DESIGNS;
  return env;
}

function mcpConfig(sessionId?: string, name = "blum-studio"): string {
  return JSON.stringify({ mcpServers: { [name]: { command: "node", args: [mcpScript()], env: mcpEnv(sessionId) } } });
}

// The prompt is one argv element, verbatim: no shell, no interpolation.
export function claudeLaunch(prompt: string, resumeId?: string, sessionId?: string, model = "opus", effort = "medium"): LaunchSpec {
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
    effort,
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
  return { program: "claude", args, env: { BLUM_ROOT: root(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }, files: {}, parse: parseStreamLine };
}

// Antigravity's and Codex's name for this run's Blum server. Not "blum-studio": a user who connected
// the agent in Settings has that name already, and it would run without the session id.
export const CREATE_SERVER = "blum-create";

// Antigravity reads the MCP servers of one workspace from .agents/mcp_config.json and takes its
// permission rules for one run with --settings: the Blum tools only, no command, no write, no web.
// Reading stays allowed inside the working dir alone (the uploads), its default.
export const AGY_PERMISSIONS = {
  allow: [`mcp(${CREATE_SERVER}/*)`],
  deny: ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(blum-studio/*)"],
};

// Antigravity names a model and its effort in one id. A session made before the effort choice has it in its model already.
export function agyLaunch(prompt: string, resumeId?: string, sessionId?: string, model = "gemini-4-hydrogen-medium", effort?: string): LaunchSpec {
  // No system prompt flag: the designer brief opens the conversation, a follow-up already has it.
  const text = resumeId ? prompt : `${DESIGNER_PROMPT}\n\nThe request:\n${prompt}`;
  const args = [
    "-p",
    text,
    "--output-format",
    "stream-json",
    "--model",
    effort ? `${model}-${effort}` : model,
    "--disable-slash-commands",
    "--settings",
    JSON.stringify({ permissions: AGY_PERMISSIONS }),
  ];
  if (resumeId) args.push("--resume", resumeId);
  return {
    program: "agy",
    args,
    env: { BLUM_ROOT: root() },
    files: { ".agents/mcp_config.json": mcpConfig(sessionId, CREATE_SERVER) },
    parse: agyParser(),
  };
}

// What Codex loses for one run: its shell, sub-agents, plugins, apps, browser, image and file tools.
// Its tool-calling host (code_mode_host) stays: without it Codex cannot call an MCP tool.
export const CODEX_OFF = [
  "shell_tool", "unified_exec", "multi_agent", "multi_agent_v2", "plugins", "apps", "hooks", "browser_use", "in_app_browser",
  "computer_use", "image_generation", "view_image", "goals", "sleep_tool", "tool_suggest",
];

// Codex takes its MCP server and its limits as config overrides for one run (-c), and nothing from
// the user's config file. The read-only sandbox refuses the file writes of the one tool left
// (apply_patch); the Blum tools are approved ahead, or a run with nobody to ask refuses them.
// The prompt goes through stdin: the npm shim runs through cmd.exe, which would read its & and ".
// shortcut: a path holding ' or & breaks this launch (TOML literal, cmd.exe), run codex.js with node if one does.
export function codexLaunch(prompt: string, resumeId?: string, sessionId?: string, model = "gpt-6-luna", effort = "medium"): LaunchSpec {
  const server = `mcp_servers.${CREATE_SERVER}`;
  const config = [
    `model=${model}`,
    `model_reasoning_effort=${effort}`,
    "sandbox_mode=read-only",
    "web_search=disabled",
    "agents.enabled=false",
    `${server}.command=node`,
    `${server}.args=['${mcpScript()}']`,
    `${server}.default_tools_approval_mode=approve`,
    ...Object.entries(mcpEnv(sessionId)).map(([key, value]) => `${server}.env.${key}='${value}'`),
  ];
  const args = [
    "exec",
    ...(resumeId ? ["resume"] : []),
    "--json",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    ...config.flatMap((value) => ["-c", value]),
    ...CODEX_OFF.flatMap((feature) => ["--disable", feature]),
    ...(resumeId ? [resumeId] : []),
    "-",
  ];
  // No system prompt flag: the designer brief opens the conversation, a follow-up already has it.
  const stdin = resumeId ? prompt : `${DESIGNER_PROMPT}\n\nThe request:\n${prompt}`;
  return { program: "codex", args, env: { BLUM_ROOT: root() }, files: {}, stdin, parse: codexParser() };
}

export function consoleLaunch(agent: string, prompt: string, resumeId?: string, sessionId?: string, model?: string, effort?: string): LaunchSpec {
  if (agent === "codex") return codexLaunch(prompt, resumeId, sessionId, model, effort);
  return agent === "antigravity" ? agyLaunch(prompt, resumeId, sessionId, model, effort) : claudeLaunch(prompt, resumeId, sessionId, model, effort);
}

// The prompt of an agent that has no conversation of its own to resume: the user switched agents, or
// the last run died before it had one. The design holds the work, the words say what it is for.
// The whole prompt is one argument, and Windows takes 32,767 characters of them.
const HANDOVER_CHARS = 12_000;

export function handover(session: { transcript: ConsoleEvent[]; designIds: string[] }, text: string): string {
  const lines: string[] = [];
  for (const event of session.transcript) {
    if (!event.text || event.kind === "agent") continue;
    // Only the user's messages come without an agent session id.
    const who = event.kind === "error" ? "Stopped" : event.kind === "text" && !event.agentSessionId ? "User" : "Agent";
    const line = `${who}: ${event.text}`;
    if (line !== lines[lines.length - 1]) lines.push(line); // the run's result repeats the last reply
  }
  let past = lines.join("\n\n");
  // The first request and the latest exchanges matter most.
  if (past.length > HANDOVER_CHARS) past = `${past.slice(0, HANDOVER_CHARS / 2)}\n\n[...]\n\n${past.slice(-HANDOVER_CHARS / 2)}`;
  const work = session.designIds.length
    ? `Its designs: ${session.designIds.join(", ")}. Read the one concerned with get_design and go on from it: do not start over, and create another design only if the user asks for one.`
    : "It has no design yet.";
  return `You take over a conversation another agent started. ${work}\n\nThe conversation so far:\n${past}\n\nThe user's new message:\n${text}`;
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
  kind: "text" | "tool" | "done" | "error" | "agent"; // agent: another one takes the conversation over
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
        // The bare Blum tool name, as the session page labels it.
        tool = (part as { name: string }).name.replace(/^mcp__blum-studio__/, "");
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

/* ---- Antigravity's stream-json events ---- */

// A parser for one run: Antigravity sends a reply in pieces (text_delta), joined here until the
// step is done, and names a tool call when the step starts.
export function agyParser(): (line: string, now?: number) => ConsoleEvent | null {
  const replies = new Map<number, string>();
  const named = new Set<number>();
  return (line, now = Date.now()) => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return { time: now, kind: "text", text: trimmed };
    }
    if (typeof parsed !== "object" || !parsed) return null;
    const num = (value: unknown): number | undefined =>
      typeof value === "number" && Number.isFinite(value) ? value : undefined;
    if (parsed.event === "result") {
      const result = (parsed.result ?? {}) as Record<string, unknown>;
      const raw = (result.usage ?? {}) as Record<string, unknown>;
      const usage: ConsoleUsage = {};
      const cached = num(raw.cache_read_tokens);
      // total_tokens leaves the cached ones out: Claude Code's count holds them.
      if (num(raw.total_tokens) !== undefined) usage.tokens = (num(raw.total_tokens) as number) + (cached ?? 0);
      if (cached !== undefined) usage.cached = cached;
      const seconds = num(result.duration_seconds);
      if (seconds !== undefined) usage.ms = Math.round(seconds * 1000);
      return {
        time: now,
        kind: result.status === "SUCCESS" ? "done" : "error",
        // A failed run says why in error (a quota reached).
        text: [result.response, result.error].find((t): t is string => typeof t === "string" && t.trim() !== "")?.trim() ?? "Done.",
        agentSessionId: typeof result.conversation_id === "string" ? result.conversation_id : undefined,
        usage: Object.keys(usage).length ? usage : undefined,
      };
    }
    if (parsed.event !== "step_update") return null;
    const step = (parsed.step_update ?? {}) as Record<string, unknown>;
    const index = num(step.step_index) ?? -1;
    const agentSessionId = typeof step.conversation_id === "string" ? step.conversation_id : undefined;
    if (step.step_type === "agent_response") {
      const text = (replies.get(index) ?? "") + (typeof step.text_delta === "string" ? step.text_delta : "");
      if (step.state !== "DONE") {
        replies.set(index, text);
        return null;
      }
      replies.delete(index);
      return text.trim() ? { time: now, kind: "text", text: text.trim(), agentSessionId } : null;
    }
    if (step.step_type === "tool" && !named.has(index)) {
      named.add(index);
      const info = (step.tool_info ?? {}) as { parameters?: { ToolName?: unknown } };
      // An MCP call goes through one tool, call_mcp_tool: the Blum tool is in its parameters.
      const mcpTool = info.parameters?.ToolName;
      const tool = typeof mcpTool === "string" ? mcpTool : typeof step.tool_name === "string" ? step.tool_name : "";
      return tool ? { time: now, kind: "tool", tool, agentSessionId } : null;
    }
    return null;
  };
}

/* ---- Codex's JSONL events ---- */

// A parser for one run: Codex names its conversation once, at the start, and ends a turn with the
// usage alone. The id is carried on every event and the last reply closes the run.
export function codexParser(): (line: string, now?: number) => ConsoleEvent | null {
  let agentSessionId: string | undefined;
  let reply = "";
  return (line, now = Date.now()) => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return { time: now, kind: "text", text: trimmed };
    }
    if (typeof parsed !== "object" || !parsed) return null;
    const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
    const item = (parsed.item ?? {}) as Record<string, unknown>;
    if (parsed.type === "thread.started" && typeof parsed.thread_id === "string") agentSessionId = parsed.thread_id;
    if (parsed.type === "item.started" && item.type === "mcp_tool_call" && text(item.tool)) {
      return { time: now, kind: "tool", tool: text(item.tool), agentSessionId };
    }
    if (parsed.type === "item.completed" && item.type === "agent_message" && text(item.text)) {
      reply = text(item.text);
      return { time: now, kind: "text", text: reply, agentSessionId };
    }
    if (parsed.type === "item.completed" && item.type === "error" && text(item.message)) {
      return { time: now, kind: "error", text: text(item.message), agentSessionId };
    }
    if (parsed.type === "turn.failed" || parsed.type === "error") {
      const message = text((parsed.error as { message?: unknown } | undefined)?.message) || text(parsed.message);
      return { time: now, kind: "error", text: message || "Codex stopped with an error.", agentSessionId };
    }
    if (parsed.type !== "turn.completed") return null;
    const raw = (parsed.usage ?? {}) as Record<string, unknown>;
    const num = (value: unknown): number | undefined =>
      typeof value === "number" && Number.isFinite(value) ? value : undefined;
    const usage: ConsoleUsage = {};
    // input_tokens holds the cached ones, as Claude Code's count does.
    if (num(raw.input_tokens) !== undefined) usage.tokens = (num(raw.input_tokens) as number) + (num(raw.output_tokens) ?? 0);
    if (num(raw.cached_input_tokens) !== undefined) usage.cached = num(raw.cached_input_tokens);
    return { time: now, kind: "done", text: reply || "Done.", agentSessionId, usage: Object.keys(usage).length ? usage : undefined };
  };
}
