// Console routes: sessions, runs, stream, rename, delete and uploads, all
// behind the Settings-only POST guard. The agent never runs: a fake spawner
// answers with scripted stream-json lines and records the exact argv.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setSpawner, type ActiveSpawn, type SpawnOpts } from "../agents/spawn.js";
import { createDesign, listDesigns } from "../store.js";
import { consoleDir, newSession, sessionsDir } from "../sessions.js";
import { createDesignTool } from "../mcp/tools/designs.js";
import { liveServer, useTempDesigns, tinyPng, multipart, type Client, type Res } from "./helpers.js";
import { handover } from "../agents/console.js";
import { setRunner } from "../agents/run.js";

useTempDesigns("console");
delete process.env.BLUM_CONSOLE_FAKE;

// What the account may run, as the two CLIs print it.
const LISTS: Record<string, string> = {
  "agy models": "Fetching available models...\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\nclaude-x\tClaude Opus 5.5 (Thinking)\n",
  "codex debug models": JSON.stringify({ models: [{ slug: "gpt-6-luna" }, { slug: "gpt-5.6-luna" }] }),
};

setRunner(async (program, args) => {
  const list = LISTS[[program, ...args].join(" ")];
  if (list) return { status: 0, stdout: list, stderr: "", missing: false, timeout: false };
  const found = (program === "claude" || program === "agy" || program === "codex") && args[0] === "--version";
  return {
    status: found ? 0 : 127,
    stdout: found ? "1.0.0" : "",
    stderr: "",
    missing: !found,
    timeout: false,
  };
});

after(() => {
  setSpawner(null);
  setRunner(null);
});
const DANGEROUS = `draw & | > "quote" ^caret^ %PATH%`;

interface Seen {
  program: string;
  args: string[];
  stdin?: string;
}

// A scripted run: emits lines, then ends. Never ends when holdOpen is set.
function scripted(lines: string[], seen: Seen[], holdOpen = false): (program: string, args: string[], opts: SpawnOpts) => ActiveSpawn {
  return (program, args, opts) => {
    seen.push({ program, args, stdin: opts.stdin });
    let stopped = false;
    const done = new Promise<{ status: number | null; missing: boolean; timedOut: boolean; killed: boolean }>((resolve) => {
      let i = 0;
      const timer = setInterval(() => {
        if (stopped) {
          clearInterval(timer);
          resolve({ status: null, missing: false, timedOut: false, killed: true });
          return;
        }
        if (i >= lines.length) {
          if (holdOpen) return;
          clearInterval(timer);
          resolve({ status: 0, missing: false, timedOut: false, killed: false });
          return;
        }
        opts.onLine(lines[i] as string);
        i += 1;
      }, 10);
    });
    return { done, stop: () => { stopped = true; } };
  };
}

function headers(client: Client): Record<string, string> {
  return { "X-Blum-Request": "1", origin: new URL(client.base).origin, "content-type": "application/json" };
}

async function waitIdle(client: Client, id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 100; i++) {
    const session = (await client.get(`/api/console/sessions/${id}`)).json() as Record<string, unknown>;
    if (session.status !== "running") return session;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("run did not finish");
}

const LINES = [
  `{"type":"system","subtype":"init","session_id":"agent-1"}`,
  `{"type":"assistant","session_id":"agent-1","message":{"content":[{"type":"tool_use","name":"create_design"}]}}`,
  `{"type":"result","subtype":"success","session_id":"agent-1","result":"Done"}`,
];

test("create launches claude with the exact argv and streams the transcript", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: DANGEROUS, agent: "claude-code", format: "story" }),
    });
    assert.equal(created.status, 200);
    const id = (created.json() as { id: string }).id;
    assert.match(id, /^[A-Za-z0-9_-]+$/);
    // The prompt travels as one argv element, dangerous characters included.
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.program, "claude");
    const args = seen[0]?.args ?? [];
    assert.equal(args[args.indexOf("-p") + 1], DANGEROUS);
    assert.match(args[args.indexOf("--system-prompt") + 1] as string, /never ask questions first/);
    assert.ok(args.includes("--resume") === false);
    assert.ok(args.includes("--strict-mcp-config"));
    assert.ok(args.includes("mcp__blum-studio__*"));
    const session = await waitIdle(client, id);
    assert.equal(session.agentSessionId, "agent-1");
    const transcript = session.transcript as Array<Record<string, unknown>>;
    assert.ok(transcript.some((e) => e.tool === "create_design"));
    assert.equal(transcript[transcript.length - 1]?.kind, "done");
    // The stream replays the transcript, then ends.
    const stream = await client.raw(`/api/console/sessions/${id}/stream`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(stream.status, 200);
    const rows = stream.text.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.equal(rows[rows.length - 1]?.kind, "end");
    assert.ok(rows.some((r) => r.tool === "create_design"));
    // The list shows the session with its agent.
    const listed = (await client.get("/api/console/sessions")).json() as Array<Record<string, unknown>>;
    assert.ok(listed.some((s) => s.id === id && s.agent === "claude-code"));
  } finally {
    await client.close();
  }
});

test("a follow-up message resumes the same agent session", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(created.status, 400); // missing prompt, guard passed
    const ok = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "first", agent: "claude-code", format: "story" }),
    });
    const id = (ok.json() as { id: string }).id;
    await waitIdle(client, id);
    seen.length = 0;
    const more = await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "make it blue" }),
    });
    assert.equal(more.status, 200);
    await waitIdle(client, id);
    const args = seen[0]?.args ?? [];
    assert.deepEqual(args.slice(-2), ["--resume", "agent-1"]);
    assert.equal(args[args.indexOf("-p") + 1], "make it blue");
    // No model in the request: the default one, at the default effort.
    assert.equal(args[args.indexOf("--model") + 1], "opus");
    assert.equal(args[args.indexOf("--effort") + 1], "medium");
  } finally {
    await client.close();
  }
});

test("an Antigravity session runs agy with its own models, MCP file and conversation", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted([
    `{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"ACTIVE","step_type":"tool","tool_name":"call_mcp_tool","tool_info":{"parameters":{"ServerName":"blum-create","ToolName":"create_design"}}}}`,
    `{"event":"result","result":{"conversation_id":"conv-1","status":"SUCCESS","response":"Ready."}}`,
  ], seen));
  const client = await liveServer();
  try {
    // A Claude model is not an Antigravity one.
    const refused = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "poster", agent: "antigravity", model: "opus" }),
    });
    assert.equal(refused.status, 400);
    assert.match(refused.text, /unknown model \(use gemini-4-hydrogen, claude-x\)/);
    const made = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "poster", agent: "antigravity" }),
    });
    const id = (made.json() as { id: string }).id;
    const first = await waitIdle(client, id) as { model: string; agentSessionId: string; transcript: Array<{ kind: string; tool?: string }> };
    assert.equal(first.model, "gemini-4-hydrogen");
    assert.equal(seen[0]?.args[seen[0].args.indexOf("--model") + 1], "gemini-4-hydrogen-medium");
    assert.equal(first.agentSessionId, "conv-1");
    assert.deepEqual(first.transcript.map((e) => e.kind), ["text", "tool", "done"]);
    assert.equal(first.transcript[1]?.tool, "create_design");
    // The workspace file gives this run's Blum server the session id.
    const config = JSON.parse(fs.readFileSync(path.join(consoleDir(), ".agents", "mcp_config.json"), "utf-8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    assert.equal(config.mcpServers["blum-create"]?.env.BLUM_SESSION, id);
    await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "bigger title" }),
    });
    await waitIdle(client, id);
    assert.deepEqual(seen.map((s) => s.program), ["agy", "agy"]);
    assert.deepEqual(seen[1]?.args.slice(-2), ["--resume", "conv-1"]);
    assert.equal(seen[1]?.args[1], "bigger title");
  } finally {
    await client.close();
  }
});

test("a Codex session gets its prompt on stdin, resumes its thread and refuses documents", async () => {
  const seen: Seen[] = [];
  const stdin: Array<string | undefined> = [];
  const run = scripted([
    `{"type":"thread.started","thread_id":"thread-1"}`,
    `{"type":"item.started","item":{"type":"mcp_tool_call","server":"blum-create","tool":"create_design"}}`,
    `{"type":"item.completed","item":{"type":"agent_message","text":"Ready."}}`,
    `{"type":"turn.completed","usage":{"input_tokens":900,"cached_input_tokens":400,"output_tokens":100}}`,
  ], seen);
  setSpawner((program, args, opts) => {
    stdin.push(opts.stdin);
    return run(program, args, opts);
  });
  const client = await liveServer();
  try {
    const document = path.join(consoleDir(), "notes.pdf");
    fs.mkdirSync(consoleDir(), { recursive: true });
    fs.writeFileSync(document, "brand notes");
    const refused = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "poster", agent: "codex", attachments: [document] }),
    });
    assert.equal(refused.status, 400);
    assert.match(refused.text, /Codex cannot read a PDF/);
    const made = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: DANGEROUS, agent: "codex" }),
    });
    const id = (made.json() as { id: string }).id;
    const first = await waitIdle(client, id) as { model: string; agentSessionId: string; transcript: Array<{ kind: string; text?: string; usage?: unknown }> };
    assert.equal(first.model, "gpt-6-luna");
    assert.equal(first.agentSessionId, "thread-1");
    assert.deepEqual(first.transcript.map((e) => e.kind), ["text", "tool", "text", "done"]);
    assert.deepEqual(first.transcript[3]?.usage, { tokens: 1000, cached: 400 });
    await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "bigger title", model: "gpt-5.6-luna" }),
    });
    await waitIdle(client, id);
    assert.deepEqual(seen.map((s) => s.program), ["codex", "codex"]);
    // The prompt never rides in the arguments: cmd.exe reads them when Codex is an npm shim.
    assert.ok(stdin[0]?.endsWith(DANGEROUS) && !seen[0]?.args.some((a) => a.includes("quote")));
    assert.equal(stdin[1], "bigger title");
    assert.deepEqual(seen[1]?.args.slice(0, 2), ["exec", "resume"]);
    assert.deepEqual(seen[1]?.args.slice(-2), ["thread-1", "-"]);
    assert.ok(seen[1]?.args.includes("model=gpt-5.6-luna"));
    assert.ok(seen[0]?.args.includes(`mcp_servers.blum-create.env.BLUM_SESSION='${id}'`));
  } finally {
    await client.close();
  }
});

test("the model picked on Create runs the session and its follow-ups", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const agents = (await client.get("/api/console/agents")).json() as Array<{ id: string; models: Array<{ id: string; name: string; efforts: Array<{ id: string }>; locked?: string }> }>;
    assert.deepEqual(agents.map((a) => a.id), ["claude-code", "antigravity", "codex"]);
    assert.deepEqual(agents[0]?.models.map((m) => m.id), ["opus", "sonnet", "haiku", "fable"]);
    // Antigravity lists one line per model and effort: one model here, with its efforts, the default first.
    const agy = agents[1]?.models ?? [];
    assert.deepEqual(agy.filter((m) => !m.locked).map((m) => [m.id, m.name, m.efforts.map((e) => e.id)]), [
      ["gemini-4-hydrogen", "Gemini 4 Hydrogen", ["medium", "low", "high"]], ["claude-x", "Claude Opus 5.5 (Thinking)", []],
    ]);
    // What the account lacks is shown locked, with the plan that has it, and refused.
    assert.equal(agy.find((m) => m.name === "Gemini 4 Neon")?.locked, "paid plan");
    assert.ok(!agy.some((m) => m.name === "Claude Opus 5.5"));
    assert.deepEqual(agents[2]?.models.filter((m) => m.locked).map((m) => m.id), ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra"]);
    for (const [agent, model] of [["antigravity", "Gemini 4 Neon"], ["codex", "gpt-6.2-sol"]]) {
      const locked = await client.raw("/api/console/sessions", { method: "POST", headers: headers(client), body: JSON.stringify({ prompt: "poster", agent, model }) });
      assert.equal(locked.status, 400);
      assert.match(locked.text, /cannot run here/);
    }
    for (const model of ["gpt", "--resume", 5]) {
      const refused = await client.raw("/api/console/sessions", {
        method: "POST",
        headers: headers(client),
        body: JSON.stringify({ prompt: "poster", agent: "claude-code", model }),
      });
      assert.equal(refused.status, 400, String(model));
      assert.match(refused.text, /unknown model/);
    }
    assert.equal(seen.length, 0);
    const made = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "poster", agent: "claude-code", model: "sonnet" }),
    });
    const id = (made.json() as { id: string }).id;
    assert.equal((await waitIdle(client, id)).model, "sonnet");
    await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "bigger title" }),
    });
    await waitIdle(client, id);
    assert.deepEqual(seen.map((s) => s.args[s.args.indexOf("--model") + 1]), ["sonnet", "sonnet"]);
    // A follow-up can switch to another model of the same agent, and only to one of them.
    const refused = await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "smaller", model: "gemini-4-hydrogen-low" }),
    });
    assert.equal(refused.status, 400);
    assert.match(refused.text, /unknown model/);
    assert.equal(seen.length, 2);
    await client.raw(`/api/console/sessions/${id}/message`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ text: "smaller", model: "haiku" }),
    });
    assert.equal((await waitIdle(client, id)).model, "haiku");
    assert.equal(seen[2]?.args[(seen[2]?.args.indexOf("--model") ?? 0) + 1], "haiku");
  } finally {
    await client.close();
  }
});

test("the effort picked on Create runs the session and its follow-ups", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  const post = (url: string, body: unknown) => client.raw(url, { method: "POST", headers: headers(client), body: JSON.stringify(body) });
  try {
    const agents = (await client.get("/api/console/agents")).json() as Array<{ models: Array<{ efforts: Array<{ id: string }> }> }>;
    assert.deepEqual(agents[0]?.models[0]?.efforts.map((e) => e.id), ["medium", "low", "high", "xhigh", "max"]);
    for (const effort of ["ultra", "--resume", 5, null]) {
      const refused = await post("/api/console/sessions", { prompt: "poster", agent: "claude-code", effort });
      assert.equal(refused.status, 400, String(effort));
      assert.match(refused.text, /unknown effort/);
    }
    // An effort this model does not have, and a model with no effort at all.
    assert.equal((await post("/api/console/sessions", { prompt: "poster", agent: "antigravity", effort: "max" })).status, 400);
    assert.equal((await post("/api/console/sessions", { prompt: "poster", agent: "antigravity", model: "claude-x", effort: "low" })).status, 400);
    assert.equal(seen.length, 0);
    const id = ((await post("/api/console/sessions", { prompt: "poster", agent: "codex", effort: "high" })).json() as { id: string }).id;
    assert.equal((await waitIdle(client, id)).effort, "high");
    await post(`/api/console/sessions/${id}/message`, { text: "bigger title" });
    await waitIdle(client, id);
    assert.equal((await post(`/api/console/sessions/${id}/message`, { text: "smaller", effort: "ultra" })).status, 400);
    await post(`/api/console/sessions/${id}/message`, { text: "smaller", effort: "low" });
    assert.equal((await waitIdle(client, id)).effort, "low");
    assert.deepEqual(seen.map((s) => s.args.find((a) => a.startsWith("model_reasoning_effort="))), ["high", "high", "low"].map((e) => `model_reasoning_effort=${e}`));
  } finally {
    await client.close();
  }
});

test("another agent takes a conversation over with its words and its design", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted([
    `{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"The title is in red."}}`,
    `{"event":"result","result":{"conversation_id":"conv-1","status":"ERROR","response":"","error":"quota reached"}}`,
  ], seen));
  const client = await liveServer();
  const post = (url: string, body: unknown) => client.raw(url, { method: "POST", headers: headers(client), body: JSON.stringify(body) });
  try {
    const design = createDesign("Handover poster", "story").id;
    const id = ((await post("/api/console/sessions", { prompt: "a poster for Kumo", agent: "antigravity", designId: design })).json() as { id: string }).id;
    await waitIdle(client, id);
    const url = `/api/console/sessions/${id}/message`;
    for (const agent of ["muse", "--resume", 5]) assert.equal((await post(url, { text: "go on", agent })).status, 400, String(agent));
    // The models are the new agent's.
    assert.equal((await post(url, { text: "go on", agent: "claude-code", model: "gpt-6-luna" })).status, 400);
    assert.equal(seen.length, 1);

    setSpawner(scripted(LINES, seen));
    assert.equal((await post(url, { text: "go on in blue", agent: "claude-code" })).status, 200);
    const taken = await waitIdle(client, id) as { agent: string; model: string; effort: string; agentSessionId: string; transcript: Array<{ kind: string; text?: string }> };
    assert.deepEqual([taken.agent, taken.model, taken.effort, taken.agentSessionId], ["claude-code", "opus", "medium", "agent-1"]);
    assert.ok(taken.transcript.some((e) => e.kind === "agent" && e.text === "Claude Code takes over."));
    const args = seen[1]?.args ?? [];
    assert.equal(seen[1]?.program, "claude");
    // Antigravity's conversation id means nothing to Claude Code.
    assert.ok(!args.includes("--resume"));
    const prompt = args[args.indexOf("-p") + 1] ?? "";
    for (const part of [design, "User: a poster for Kumo", "Agent: The title is in red.", "Stopped: quota reached"]) assert.ok(prompt.includes(part), part);
    assert.ok(prompt.endsWith("The user's new message:\ngo on in blue"));

    // Same agent again: its own conversation, the message alone.
    await post(url, { text: "bigger", agent: "claude-code" });
    await waitIdle(client, id);
    const last = seen[2]?.args ?? [];
    assert.equal(last[last.indexOf("-p") + 1], "bigger");
    assert.deepEqual(last.slice(-2), ["--resume", "agent-1"]);
  } finally {
    await client.close();
  }
});

test("a long conversation is handed over by its start and its end", () => {
  const event = (text: string) => ({ time: 0, kind: "text" as const, text, agentSessionId: "a" });
  const prompt = handover({ designIds: [], transcript: [{ time: 0, kind: "text", text: "FIRST" }, event("x".repeat(40_000)), event("LAST")] }, "go on");
  assert.ok(prompt.length < 13_000);
  for (const part of ["User: FIRST", "[...]", "Agent: LAST", "It has no design yet."]) assert.ok(prompt.includes(part), part);
});

test("a session started from the editor works on its design", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const unknown = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "bigger title", agent: "claude-code", designId: "no-such-design" }),
    });
    assert.equal(unknown.status, 404);
    assert.equal(seen.length, 0);
    const design = createDesign("Editor chat", "story");
    const made = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "bigger title", agent: "claude-code", designId: design.id }),
    });
    assert.equal(made.status, 200);
    const id = (made.json() as { id: string }).id;
    const session = await waitIdle(client, id);
    assert.deepEqual(session.designIds, [design.id]);
    // The agent is told which design; the transcript keeps the user's own words.
    const prompt = seen[0]?.args[(seen[0]?.args.indexOf("-p") ?? 0) + 1] as string;
    assert.match(prompt, new RegExp(`existing design '${design.id}'`));
    assert.ok(prompt.endsWith("bigger title"));
    assert.equal((session.transcript as Array<{ text?: string }>)[0]?.text, "bigger title");
    // The editor finds the session of its design.
    const state = (await client.get(`/api/designs/${design.id}/state`)).json() as { session: string | null };
    assert.equal(state.session, id);
  } finally {
    await client.close();
  }
});

test("stop ends the run and a second launch is refused while one runs", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen, true));
  const client = await liveServer();
  try {
    const first = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "slow work", agent: "claude-code", format: "post" }),
    });
    assert.equal(first.status, 200);
    const id = (first.json() as { id: string }).id;
    const second = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "other", agent: "claude-code", format: "post" }),
    });
    assert.equal(second.status, 409);
    const stopped = await client.raw(`/api/console/sessions/${id}/stop`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(stopped.status, 200);
    const session = await waitIdle(client, id);
    assert.equal(session.status, "error"); // killed, not a clean exit
  } finally {
    await client.close();
  }
});

test("rename and delete validate, and delete keeps the designs", async () => {
  const seen: Seen[] = [];
  // Held open until stopped: the design below is made while the run is surely active.
  setSpawner(scripted(LINES, seen, true));
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "keep me", agent: "claude-code", format: "story" }),
    });
    const id = (created.json() as { id: string }).id;
    const renamed = await client.raw(`/api/console/sessions/${id}/rename`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ title: "Evening story" }),
    });
    assert.equal(renamed.status, 200);
    const bad = await client.raw(`/api/console/sessions/${id}/rename`, {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ title: "" }),
    });
    assert.equal(bad.status, 400);
    // A design the agent creates during the run belongs to the session…
    const madeId = (JSON.parse(createDesignTool("Console keepsake", "story")) as { id: string }).id;
    await client.raw(`/api/console/sessions/${id}/stop`, { method: "POST", headers: headers(client), body: "{}" });
    const session = await waitIdle(client, id);
    assert.ok((session.designIds as string[]).includes(madeId));
    // …and survives the session deletion.
    const deleted = await client.raw(`/api/console/sessions/${id}/delete`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(deleted.status, 200);
    assert.equal((await client.get(`/api/console/sessions/${id}`)).status, 404);
    assert.ok(listDesigns().some((d) => d.id === madeId));
  } finally {
    await client.close();
  }
});

test("every console POST without the guard is a 403 and launches nothing", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const bare = (body: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal((await client.raw("/api/console/sessions", bare(JSON.stringify({ prompt: "x" })))).status, 403);
    assert.equal((await client.raw("/api/console/sessions/abc/message", bare("{}"))).status, 403);
    assert.equal((await client.raw("/api/console/sessions/abc/stop", bare("{}"))).status, 403);
    assert.equal((await client.raw("/api/console/sessions/abc/stream", bare("{}"))).status, 403);
    assert.equal((await client.raw("/api/console/sessions/abc/rename", bare("{}"))).status, 403);
    assert.equal((await client.raw("/api/console/sessions/abc/delete", bare("{}"))).status, 403);
    assert.equal((await client.raw("/api/console/uploads", { method: "POST", body: new FormData() } as RequestInit)).status, 403);
    const foreign = { "X-Blum-Request": "1", origin: "http://evil.example", "content-type": "application/json" };
    assert.equal((await client.raw("/api/console/sessions", { method: "POST", headers: foreign, body: "{}" })).status, 403);
    assert.deepEqual(seen, []);
  } finally {
    await client.close();
  }
});

test("uploads keep images and documents, refuse the rest, and reach the prompt", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const { body, boundary } = multipart("file", "shot.png", tinyPng(), "image/png");
    const up = await client.raw("/api/console/uploads", {
      method: "POST",
      headers: { ...headers(client), "content-type": `multipart/form-data; boundary=${boundary}` },
      body,
    } as unknown as RequestInit);
    assert.equal(up.status, 200);
    assert.match(String((up.json() as { path: string }).path), /\.console/);
    const send = async (name: string, data: Buffer): Promise<Res> => {
      const { body: b, boundary: bd } = multipart("file", name, data, "application/octet-stream");
      return client.raw("/api/console/uploads", {
        method: "POST",
        headers: { ...headers(client), "content-type": `multipart/form-data; boundary=${bd}` },
        body: b,
      } as unknown as RequestInit);
    };
    const note = await send("brief.txt", Buffer.from("Café opening on Saturday"));
    assert.equal(note.status, 200);
    assert.equal((await send("cv.pdf", Buffer.from("%PDF-1.7\n"))).status, 200);
    assert.equal((await send("fake.pdf", Buffer.from("not a pdf"))).status, 400);
    assert.equal((await send("app.exe", Buffer.from([0x4d, 0x5a, 0, 0]))).status, 400);
    assert.equal((await send("binary.txt", Buffer.from([0x68, 0, 0x69]))).status, 400);
    // Staged paths reach the prompt; a path outside the uploads folder is dropped.
    const notePath = (note.json() as { path: string }).path;
    const imagePath = (up.json() as { path: string }).path;
    const made = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "poster", agent: "claude-code", attachments: [imagePath, notePath, "C:/Windows/win.ini"] }),
    });
    assert.equal(made.status, 200);
    const args = seen[seen.length - 1]?.args ?? [];
    const prompt = args[args.indexOf("-p") + 1] as string;
    assert.ok(prompt.includes(`import_image before using it):\n${imagePath}`));
    assert.ok(prompt.includes(`read each and use their content):\n${notePath}`));
    assert.ok(!prompt.includes("win.ini"));
    // A follow-up takes files too. Codex, with no file reader, finds a text in its prompt and refuses a PDF.
    const id = (made.json() as { id: string }).id;
    await waitIdle(client, id);
    const follow = (body: object): Promise<Res> =>
      client.raw(`/api/console/sessions/${id}/message`, { method: "POST", headers: headers(client), body: JSON.stringify(body) });
    assert.equal((await follow({ text: "use this", attachments: [notePath] })).status, 200);
    const next = seen[seen.length - 1]?.args ?? [];
    assert.ok((next[next.indexOf("-p") + 1] as string).endsWith(`use this\n\nAttached documents (read each and use their content):\n${notePath}`));
    await waitIdle(client, id);
    const pdfPath = ((await send("charter.pdf", Buffer.from("%PDF-1.7\n"))).json() as { path: string }).path;
    const runs = seen.length;
    const refused = await follow({ text: "use this", agent: "codex", attachments: [pdfPath] });
    assert.equal(refused.status, 400);
    assert.match(String((refused.json() as { detail: string }).detail), /Codex cannot read a PDF/);
    assert.equal((await follow({ text: "x", attachments: Array(9).fill(notePath) })).status, 400);
    assert.equal(seen.length, runs);
    assert.equal((await follow({ text: "use this", agent: "codex", attachments: [notePath] })).status, 200);
    assert.ok(seen[seen.length - 1]?.stdin?.includes("brief.txt (use its content):\nCafé opening on Saturday"));
    await waitIdle(client, id);
  } finally {
    await client.close();
  }
});

test("stopping another session refuses and leaves its run alone", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen, true)); // hold the run open
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "slow work", agent: "claude-code", format: "story" }),
    });
    assert.equal(created.status, 200);
    const id = (created.json() as { id: string }).id;
    const other = newSession("Idle", "claude-code", "story");
    // Another session's stop is refused…
    const stopped = await client.raw(`/api/console/sessions/${other.id}/stop`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(stopped.status, 409);
    // …and the first run is still going.
    assert.equal(((await client.get(`/api/console/sessions/${id}`)).json() as { status: string }).status, "running");
    assert.equal(seen.length, 1);
    // Its own stop ends it.
    const own = await client.raw(`/api/console/sessions/${id}/stop`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(own.status, 200);
    await waitIdle(client, id);
    const gone = await client.raw(`/api/console/sessions/${other.id}/delete`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    assert.equal(gone.status, 200);
  } finally {
    await client.close();
  }
});

test("designs made outside the run are not claimed, agent ones are", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen, true)); // hold the run open
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "attribute me", agent: "claude-code", format: "story" }),
    });
    const id = (created.json() as { id: string }).id;
    const outsider = createDesign("Manual during run", "story");
    const agentMade = (JSON.parse(createDesignTool("Agent made", "story")) as { id: string }).id;
    const session = (await client.get(`/api/console/sessions/${id}`)).json() as { designIds: string[] };
    assert.ok(!session.designIds.includes(outsider.id), "a manual design stays out");
    assert.ok(session.designIds.includes(agentMade), "the agent design is attached");
    // The editor reads the session from the design's state to link back to it.
    const stateOf = async (design: string) => ((await client.get(`/api/designs/${design}/state`)).json() as { session: string | null }).session;
    assert.equal(await stateOf(agentMade), id);
    assert.equal(await stateOf(outsider.id), null);
    await client.raw(`/api/console/sessions/${id}/stop`, {
      method: "POST",
      headers: headers(client),
      body: "{}",
    });
    await waitIdle(client, id);
  } finally {
    await client.close();
  }
});

test("a torn session file is a 500, not an unknown session", async () => {
  const client = await liveServer();
  try {
    const session = newSession("Doomed", "claude-code", "story");
    fs.writeFileSync(path.join(sessionsDir(), `${session.id}.json`), "{torn", "utf-8");
    assert.equal((await client.get(`/api/console/sessions/${session.id}`)).status, 500);
    assert.equal((await client.get("/api/console/sessions/nope-123")).status, 404);
  } finally {
    await client.close();
  }
});

test("the stream replays only what the page has not shown", async () => {
  const seen: Seen[] = [];
  setSpawner(scripted(LINES, seen));
  const client = await liveServer();
  try {
    const created = await client.raw("/api/console/sessions", {
      method: "POST",
      headers: headers(client),
      body: JSON.stringify({ prompt: "stream me", agent: "claude-code", format: "story" }),
    });
    const id = (created.json() as { id: string }).id;
    await waitIdle(client, id);
    const full = (await client.get(`/api/console/sessions/${id}`)).json() as { transcript: unknown[] };
    assert.ok(full.transcript.length > 1);
    const rowsOf = async (body: string, status = 200): Promise<Array<Record<string, unknown>>> => {
      const stream = await client.raw(`/api/console/sessions/${id}/stream`, {
        method: "POST",
        headers: headers(client),
        body,
      });
      assert.equal(stream.status, status);
      if (status !== 200) return [];
      return stream.text.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    };
    const all = await rowsOf("{}");
    assert.equal(all.length, full.transcript.length + 1); // + the end marker
    assert.equal(all[all.length - 1]?.kind, "end");
    const tail = await rowsOf(JSON.stringify({ after: full.transcript.length }));
    assert.deepEqual(tail.map((r) => r.kind), ["end"]);
    const bad = await client.raw(`/api/console/sessions/${id}/stream`, {
      method: "POST",
      headers: headers(client),
      body: "{oops",
    });
    assert.equal(bad.status, 400);
  } finally {
    await client.close();
  }
});
