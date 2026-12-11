// Console argv: exact Claude Code launch, resume, stream-json parsing and the
// real spawn line splitter. No agent ever runs here: argv goes to a fake,
// and the splitter is probed with node printing partial lines.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGY_PERMISSIONS, agyLaunch, agyParser, BLUM_TOOL_PREFIX, claudeLaunch, CODEX_OFF, codexLaunch, codexParser, DESIGNER_PROMPT, parseStreamLine, READ_UPLOADS } from "../agents/console.js";
import { setSpawner, spawnAgent } from "../agents/spawn.js";
import { root } from "../paths.js";

const DANGEROUS = `draw & | > "quote" ^caret^ %PATH% $HOME \`back\``;

test("claude launch is one argv array with the prompt verbatim", () => {
  const spec = claudeLaunch(DANGEROUS);
  assert.equal(spec.program, "claude");
  const at = spec.args.indexOf("-p");
  assert.notEqual(at, -1);
  assert.equal(spec.args[at + 1], DANGEROUS);
  assert.deepEqual(spec.args.slice(at + 2, at + 6), ["--output-format", "stream-json", "--verbose", "--mcp-config"]);
  const config = JSON.parse(spec.args[at + 6] as string) as {
    mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
  };
  const entry = config.mcpServers["blum-studio"];
  assert.equal(entry.command, "node");
  assert.deepEqual(entry.args, [path.join(root(), "server", "dist", "mcp.js")]);
  assert.equal(entry.env.BLUM_ROOT, root());
  // A designer with the Blum tools and Read, none of the user's Claude Code setup (hooks, skills, memory).
  assert.deepEqual(spec.args.slice(at + 7), [
    "--strict-mcp-config", "--model", "opus", "--effort", "medium", "--system-prompt", DESIGNER_PROMPT, "--setting-sources", "", "--disable-slash-commands",
    "--tools", "Read", "--allowedTools", BLUM_TOOL_PREFIX, READ_UPLOADS,
  ]);
  assert.match(DESIGNER_PROMPT, /never ask questions first/);
  assert.equal(BLUM_TOOL_PREFIX, "mcp__blum-studio__*");
  assert.equal(spec.env.BLUM_ROOT, root());
  assert.equal(spec.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  assert.ok(!spec.args.includes("--resume"));
});

test("resume appends the agent session id", () => {
  const spec = claudeLaunch("continue", "agent-9", undefined, "haiku", "low");
  assert.deepEqual(spec.args.slice(-2), ["--resume", "agent-9"]);
  assert.equal(spec.args[spec.args.indexOf("--model") + 1], "haiku");
  assert.equal(spec.args[spec.args.indexOf("--effort") + 1], "low");
  assert.equal(spec.args[spec.args.indexOf("-p") + 1], "continue");
});

test("antigravity launch limits the run to the Blum tools of its own workspace file", () => {
  const spec = agyLaunch(DANGEROUS, undefined, "session-1");
  assert.equal(spec.program, "agy");
  // No system prompt flag: the brief comes first, the request stays verbatim after it.
  assert.equal(spec.args[0], "-p");
  assert.ok((spec.args[1] as string).startsWith(DESIGNER_PROMPT) && (spec.args[1] as string).endsWith(DANGEROUS));
  assert.deepEqual(spec.args.slice(2, 8), ["--output-format", "stream-json", "--model", "gemini-4-hydrogen-medium", "--disable-slash-commands", "--settings"]);
  assert.deepEqual(JSON.parse(spec.args[8] as string), { permissions: AGY_PERMISSIONS });
  assert.deepEqual(AGY_PERMISSIONS.allow, ["mcp(blum-create/*)"]);
  for (const rule of ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"]) assert.ok(AGY_PERMISSIONS.deny.includes(rule), rule);
  assert.equal(spec.args.length, 9);
  const config = JSON.parse(spec.files[".agents/mcp_config.json"] as string) as {
    mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
  };
  const entry = config.mcpServers["blum-create"];
  assert.deepEqual(entry.args, [path.join(root(), "server", "dist", "mcp.js")]);
  assert.equal(entry.env.BLUM_SESSION, "session-1");
  // A follow-up is the text alone, in the same conversation.
  const next = agyLaunch("bigger", "conv-9", "session-1", "gemini-4-hydrogen", "low");
  assert.equal(next.args[1], "bigger");
  assert.equal(next.args[next.args.indexOf("--model") + 1], "gemini-4-hydrogen-low");
  assert.deepEqual(next.args.slice(-2), ["--resume", "conv-9"]);
});

test("antigravity events become transcript events, a reply joined from its pieces", () => {
  const parse = agyParser();
  const step = (fields: Record<string, unknown>): string =>
    JSON.stringify({ event: "step_update", step_update: { conversation_id: "c1", ...fields } });
  assert.equal(parse(`{"event":"init","conversation_id":"c1","init":{"tools":[]}}`), null);
  assert.equal(parse(step({ step_index: 0, state: "DONE", step_type: "user_input" })), null);
  assert.equal(parse(step({ step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "I place " })), null);
  const text = parse(step({ step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "the photo.\n" }));
  assert.deepEqual([text?.kind, text?.text, text?.agentSessionId], ["text", "I place the photo.", "c1"]);
  // A reply with no words (the model went straight to a tool) is no line.
  assert.equal(parse(step({ step_index: 2, state: "DONE", step_type: "agent_response" })), null);
  const call = { name: "call_mcp_tool", parameters: { ServerName: "blum-create", ToolName: "apply_ops" } };
  const tool = parse(step({ step_index: 3, state: "ACTIVE", step_type: "tool", tool_name: "call_mcp_tool", tool_info: call }));
  assert.deepEqual([tool?.kind, tool?.tool], ["tool", "apply_ops"]);
  // The same step ending is not a second call.
  assert.equal(parse(step({ step_index: 3, state: "DONE", step_type: "tool", tool_name: "call_mcp_tool", tool_info: call })), null);
  assert.equal(parse(step({ step_index: 4, state: "ACTIVE", step_type: "tool", tool_name: "view_file" }))?.tool, "view_file");
  const done = parse(JSON.stringify({ event: "result", result: {
    conversation_id: "c1", status: "SUCCESS", response: "Ready.\n", duration_seconds: 12.3, num_turns: 1,
    usage: { input_tokens: 16000, output_tokens: 400, cache_read_tokens: 19000, total_tokens: 16400 },
  } }));
  assert.deepEqual([done?.kind, done?.text, done?.agentSessionId], ["done", "Ready.", "c1"]);
  assert.deepEqual(done?.usage, { tokens: 35400, cached: 19000, ms: 12300 });
  const failed = parse(`{"event":"result","result":{"status":"ERROR","response":"","error":"quota reached"}}`);
  assert.deepEqual([failed?.kind, failed?.text], ["error", "quota reached"]);
  assert.equal(parse("not json")?.text, "not json");
  // Claude Code's tool names lose the server prefix, so the page can label them.
  assert.equal(parseStreamLine(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__blum-studio__preview"}]}}`)?.tool, "preview");
});

test("codex launch wires Blum for one run and takes away the shell, the web and file writes", () => {
  const spec = codexLaunch(DANGEROUS, undefined, "session-1");
  assert.equal(spec.program, "codex");
  // The brief comes first, the request stays verbatim after it, and none of it is an argument.
  assert.ok(spec.stdin?.startsWith(DESIGNER_PROMPT) && spec.stdin.endsWith(DANGEROUS));
  assert.ok(!spec.args.some((a) => a.includes('"')));
  assert.deepEqual(spec.args.slice(0, 5), ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"]);
  assert.equal(spec.args[spec.args.length - 1], "-");
  const config = spec.args.filter((_, i) => spec.args[i - 1] === "-c");
  for (const value of [
    "model=gpt-6-luna", "model_reasoning_effort=medium", "sandbox_mode=read-only", "web_search=disabled", "agents.enabled=false",
    "mcp_servers.blum-create.command=node", `mcp_servers.blum-create.args=['${path.join(root(), "server", "dist", "mcp.js")}']`,
    "mcp_servers.blum-create.default_tools_approval_mode=approve", "mcp_servers.blum-create.env.BLUM_SESSION='session-1'",
  ]) assert.ok(config.includes(value), value);
  const off = spec.args.filter((_, i) => spec.args[i - 1] === "--disable");
  assert.deepEqual(off, CODEX_OFF);
  for (const feature of ["shell_tool", "unified_exec", "multi_agent", "plugins", "apps"]) assert.ok(off.includes(feature), feature);
  assert.ok(!off.includes("code_mode_host"));
});

test("codex events become transcript events, the last reply closing the run", () => {
  const parse = codexParser();
  assert.equal(parse(`{"type":"thread.started","thread_id":"t1"}`), null);
  assert.equal(parse(`{"type":"turn.started"}`), null);
  const tool = parse(`{"type":"item.started","item":{"id":"item_1","type":"mcp_tool_call","server":"blum-create","tool":"apply_ops","status":"in_progress"}}`);
  assert.deepEqual([tool?.kind, tool?.tool, tool?.agentSessionId], ["tool", "apply_ops", "t1"]);
  // The same call ending is not a second call.
  assert.equal(parse(`{"type":"item.completed","item":{"id":"item_1","type":"mcp_tool_call","tool":"apply_ops","status":"completed"}}`), null);
  assert.equal(parse(`{"type":"item.completed","item":{"type":"agent_message","text":"Ready.\\n"}}`)?.text, "Ready.");
  const done = parse(`{"type":"turn.completed","usage":{"input_tokens":28000,"cached_input_tokens":19000,"output_tokens":200}}`);
  assert.deepEqual([done?.kind, done?.text, done?.agentSessionId], ["done", "Ready.", "t1"]);
  assert.deepEqual(done?.usage, { tokens: 28200, cached: 19000 });
  assert.deepEqual([parse(`{"type":"turn.failed","error":{"message":"usage limit reached"}}`)?.kind, parse(`{"type":"error","message":"no"}`)?.text], ["error", "no"]);
  assert.equal(codexParser()(`{"type":"turn.completed"}`)?.text, "Done.");
  assert.equal(parse("not json")?.text, "not json");
});

test("the real spawn hands its stdin text to the process", async () => {
  setSpawner(null);
  const seen: string[] = [];
  const run = spawnAgent(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], {
    cwd: process.cwd(),
    env: {},
    timeoutMs: 10_000,
    stdin: DANGEROUS,
    onLine: (line) => seen.push(line),
  });
  assert.equal((await run.done).status, 0);
  assert.deepEqual(seen, [DANGEROUS]);
});

test("stream-json lines become transcript events", () => {
  const text = parseStreamLine(`{"type":"assistant","session_id":"s1","message":{"content":[{"type":"text","text":"Hi"}]}}`);
  assert.equal(text?.kind, "text");
  assert.equal(text?.text, "Hi");
  assert.equal(text?.agentSessionId, "s1");
  const tool = parseStreamLine(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"apply_ops"}]}}`);
  assert.equal(tool?.kind, "tool");
  assert.equal(tool?.tool, "apply_ops");
  const done = parseStreamLine(`{"type":"result","subtype":"success","session_id":"s1","result":"Done"}`);
  assert.equal(done?.kind, "done");
  const failed = parseStreamLine(`{"type":"result","subtype":"error","is_error":true,"result":"nope"}`);
  assert.equal(failed?.kind, "error");
  assert.equal(parseStreamLine(""), null);
  assert.equal(parseStreamLine("   "), null);
  const plain = parseStreamLine("not json at all");
  assert.equal(plain?.kind, "text");
  assert.equal(plain?.text, "not json at all");
});

test("a result event keeps the real usage numbers it reports", () => {
  const full = parseStreamLine(JSON.stringify({
    type: "result",
    subtype: "success",
    result: "Done",
    usage: {
      input_tokens: 1200,
      output_tokens: 300,
      cache_read_input_tokens: 40_000,
      cache_creation_input_tokens: 500,
    },
    total_cost_usd: 0.0342,
    duration_ms: 72_100,
    num_turns: 7,
  }));
  assert.deepEqual(full?.usage, { tokens: 42_000, cached: 40_000, costUsd: 0.0342, ms: 72_100, turns: 7 });
  // Absent fields stay absent, a reported zero is kept.
  const partial = parseStreamLine(`{"type":"result","result":"Done","usage":{"input_tokens":5},"duration_ms":0}`);
  assert.deepEqual(partial?.usage, { tokens: 5, ms: 0 });
  assert.equal(parseStreamLine(`{"type":"result","result":"Done"}`)?.usage, undefined);
  assert.equal(parseStreamLine(`{"type":"assistant","message":{"content":[{"type":"text","text":"Hi"}]}}`)?.usage, undefined);
});

test("a dangerous prompt through cmd.exe stays one argument and runs nothing", async () => {
  if (process.platform !== "win32") return; // .cmd shims are Windows-only
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blum-cmd-"));
  const shim = path.join(dir, "agent.cmd");
  // Like the real npm shims: forward untouched with %*, never %~1 unquoted.
  fs.writeFileSync(shim, "@echo off\r\necho ARGS=%*\r\n", "utf-8");
  const sentinel = path.join(dir, "pwned.txt");
  const prompt = `draw & | > "${sentinel}" ^caret^ 100% sure`;
  setSpawner(null);
  const seen: string[] = [];
  const run = spawnAgent(shim, ["-p", prompt], {
    cwd: dir,
    env: {},
    timeoutMs: 10_000,
    onLine: (line) => seen.push(line),
  });
  const result = await run.done;
  assert.equal(result.status, 0);
  // The whole prompt travelled as data: metacharacters printed, not run.
  assert.ok(seen.some((line) => line.includes("draw & | >") && line.includes(sentinel) && line.includes("^caret^")));
  assert.equal(fs.existsSync(sentinel), false); // the `>` redirected nothing
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the real spawn splits stdout on newlines, even mid-chunk", async () => {
  setSpawner(null);
  const seen: string[] = [];
  const run = spawnAgent(process.execPath, ["-e", "process.stdout.write('one\\npartial');process.stdout.write('-end\\n')"], {
    cwd: process.cwd(),
    env: {},
    timeoutMs: 10_000,
    onLine: (line) => seen.push(line),
  });
  const result = await run.done;
  assert.equal(result.status, 0);
  assert.deepEqual(seen, ["one", "partial-end"]);
});

test("the real spawn times out and kills a hung process", async () => {
  setSpawner(null);
  const run = spawnAgent(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    cwd: process.cwd(),
    env: {},
    timeoutMs: 200,
    onLine: () => undefined,
  });
  const result = await run.done;
  assert.equal(result.timedOut, true);
  assert.equal(result.killed, true);
});

test("the real spawn stops on demand", async () => {
  setSpawner(null);
  const started = Date.now();
  const run = spawnAgent(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    cwd: process.cwd(),
    env: {},
    timeoutMs: 30_000,
    onLine: () => undefined,
  });
  await new Promise((r) => setTimeout(r, 200));
  run.stop();
  const result = await run.done;
  assert.equal(result.killed, true);
  assert.ok(Date.now() - started < 10_000);
});

test("a design made by the MCP process lands in the Create session", async () => {
  const { useTempDesigns } = await import("./helpers.js");
  const { newSession, readSession, saveSession } = await import("../sessions.js");
  const dir = useTempDesigns("console-attrib");
  const session = newSession("Attribution", "claude-code", "story");
  saveSession(session);
  // The MCP config Claude receives carries the session id and the designs folder.
  const spec = claudeLaunch("draw", undefined, session.id);
  const config = JSON.parse(spec.args[spec.args.indexOf("--mcp-config") + 1] as string) as {
    mcpServers: Record<string, { env: Record<string, string> }>;
  };
  const env = config.mcpServers["blum-studio"].env;
  assert.equal(env.BLUM_SESSION, session.id);
  assert.equal(env.BLUM_DESIGNS, dir);
  // A separate process, like the MCP server Claude starts, creates a design.
  const tool = path.join(root(), "server", "dist", "js", "server", "mcp", "tools", "designs.js");
  // The vendored Node types (server/node.d.ts) only describe the spawnSync options the server uses.
  const spawnSync = (await import("node:child_process")).spawnSync as unknown as (
    file: string, args: string[], opts: { env: Record<string, string | undefined>; encoding: string },
  ) => { stdout: string };
  const run = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const m = await import(${JSON.stringify("file:///" + tool.split(path.sep).join("/"))}); console.log(m.createDesignTool("Made by agent", "story"));`],
    { env: { ...process.env, ...env }, encoding: "utf-8" });
  const made = JSON.parse(run.stdout.trim().split("\n").pop() as string) as { id: string };
  assert.ok(fs.existsSync(path.join(dir, `${made.id}.json`)));
  assert.deepEqual(readSession(session.id).designIds, [made.id]);
});
