// Console runs: one agent run at a time, with a live transcript stream.
import type { IncomingMessage, ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fail, needDesign, readJson, sendJson } from "../../http.js";
import { consoleDir, newSession, saveSession } from "../../sessions.js";
import { consoleAgents, consoleLaunch, handover, isConsoleAgent } from "../../agents/console.js";
import { consoleModels, type ConsoleModel } from "../../agents/models.js";
import { spawnAgent } from "../../agents/spawn.js";
import { activeRun, bodyOf, guarded, setActiveRun } from "./shared.js";
import { setActiveSessionId } from "../../sessions.js";
import { withFiles } from "./attachments.js";
import { load, withSession, type Known } from "./sessions.js";

const RUN_TIMEOUT_MS = 10 * 60_000;

function timeoutMs(): number {
  const raw = Number(process.env.BLUM_CONSOLE_TIMEOUT_MS ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : RUN_TIMEOUT_MS;
}

function launch(session: Known, text: string): void {
  session.status = "running";
  session.updatedAt = Date.now();
  saveSession(session);
  const spec = consoleLaunch(session.agent, text, session.agentSessionId, session.id, session.model, session.effort);
  fs.mkdirSync(consoleDir(), { recursive: true });
  for (const [name, content] of Object.entries(spec.files)) {
    const file = path.join(consoleDir(), name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, "utf-8");
  }
  const run = spawnAgent(spec.program, spec.args, {
    cwd: consoleDir(),
    env: spec.env,
    timeoutMs: timeoutMs(),
    stdin: spec.stdin,
    onLine: (line) => {
      const event = spec.parse(line);
      if (!event) return;
      try {
        const fresh = load(session.id) as Known;
        fresh.transcript.push(event);
        if (event.agentSessionId) fresh.agentSessionId = event.agentSessionId;
        fresh.updatedAt = Date.now();
        saveSession(fresh);
      } catch {
        // the session file is gone (deleted mid-run): keep streaming
      }
    },
    onStderr: (stderr) => {
      const text = stderr.trim();
      if (!text) return;
      try {
        const fresh = load(session.id) as Known;
        fresh.transcript.push({ time: Date.now(), kind: "error", text });
        saveSession(fresh);
      } catch {
        // same as above
      }
    },
  });
  setActiveRun({ sessionId: session.id, stop: run.stop });
  setActiveSessionId(session.id);
  void run.done.then((result) => {
    if (activeRun()?.stop === run.stop) {
      setActiveRun(null);
      setActiveSessionId(null);
    }
    try {
      const fresh = load(session.id) as Known;
      if (result.killed || result.timedOut || result.missing || (result.status ?? 1) !== 0) {
        fresh.transcript.push({
          time: Date.now(),
          kind: "error",
          text: result.timedOut ? "Stopped: the 10 minute limit was reached." : "The agent stopped before finishing.",
        });
        fresh.status = "error";
      } else {
        fresh.status = "idle";
      }
      fresh.updatedAt = Date.now();
      saveSession(fresh);
    } catch {
      // deleted mid-run: nothing to persist
    }
  });
}

// The model and effort of a request, the defaults for what it leaves out. Null once a 400 is sent.
function pick(res: ServerResponse, models: ConsoleModel[], model: unknown, effort: unknown): { model: string; effort?: string } | null {
  const open = models.filter((m) => !m.locked);
  const chosen = model === undefined ? open[0] : models.find((m) => m.id === model);
  if (!chosen) {
    fail(res, 400, `unknown model (use ${open.map((m) => m.id).join(", ")})`);
    return null;
  }
  if (chosen.locked) {
    fail(res, 400, `${chosen.name} cannot run here: ${chosen.locked}`);
    return null;
  }
  const level = effort === undefined ? chosen.efforts[0] : chosen.efforts.find((e) => e.id === effort);
  if (effort !== undefined && !level) {
    fail(res, 400, `unknown effort (${chosen.name} takes ${chosen.efforts.map((e) => e.id).join(", ") || "none"})`);
    return null;
  }
  return { model: chosen.id, effort: level?.id };
}

export async function consoleCreateRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!guarded(req, res)) return;
  let body: Record<string, unknown>;
  try {
    body = await bodyOf(req);
  } catch (e) {
    fail(res, 400, (e as Error).message);
    return;
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    fail(res, 400, "prompt must not be empty");
    return;
  }
  const agent = typeof body.agent === "string" ? body.agent : "";
  if (!isConsoleAgent(agent)) {
    fail(res, 400, "unknown agent");
    return;
  }
  const picked = pick(res, await consoleModels(agent), body.model, body.effort);
  if (!picked) return;
  const usable = (await consoleAgents()).find((a) => a.id === agent);
  if (!usable?.usable) {
    fail(res, 400, usable?.reason ?? "this agent is not available in the console");
    return;
  }
  if (activeRun()) {
    fail(res, 409, "another agent is already running");
    return;
  }
  // From the editor: the session works on a design that exists.
  const designId = typeof body.designId === "string" ? body.designId : "";
  if (designId && !needDesign(res, designId)) return;
  const format = typeof body.format === "string" && body.format ? body.format : "story";
  const message = withFiles(res, agent, prompt, body.attachments);
  if (!message) return;
  const session = newSession(prompt.split("\n")[0] ?? "Untitled", agent, format, picked.model, picked.effort) as Known;
  if (designId) session.designIds.push(designId);
  session.transcript.push({ time: Date.now(), kind: "text", text: message.shown });
  saveSession(session);
  // The transcript keeps the user's words; only the agent reads which design they are about.
  launch(session, designId ? `Work on the existing design '${designId}': read it with get_design, then change it. Do not create another design.\n\n${message.prompt}` : message.prompt);
  sendJson(res, 200, { id: session.id });
}

export async function consoleMessageRoute(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!guarded(req, res)) return;
  await withSession(res, id, (session) => startRun(session, req, res));
}

async function startRun(session: Known, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await bodyOf(req);
  } catch (e) {
    fail(res, 400, (e as Error).message);
    return;
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    fail(res, 400, "text must not be empty");
    return;
  }
  if (activeRun()) {
    fail(res, 409, "another agent is already running");
    return;
  }
  // A follow-up can switch to another model, effort or agent.
  const next = body.agent === undefined || body.agent === session.agent ? null : (await consoleAgents()).find((a) => a.id === body.agent);
  if (next === undefined || next?.usable === false) {
    fail(res, 400, next?.reason ?? "unknown agent");
    return;
  }
  if (next || body.model !== undefined || body.effort !== undefined) {
    const models = next?.models ?? (isConsoleAgent(session.agent) ? await consoleModels(session.agent) : []);
    const picked = pick(res, models, body.model ?? (next ? undefined : session.model), body.effort);
    if (!picked) return;
    Object.assign(session, picked);
  }
  const message = withFiles(res, next?.id ?? session.agent, text, body.attachments);
  if (!message) return;
  // The checks above wait on the CLIs: another run may have started meanwhile.
  if (activeRun()) {
    fail(res, 409, "another agent is already running");
    return;
  }
  if (next) {
    session.agent = next.id;
    session.agentSessionId = undefined;
  }
  const prompt = session.agentSessionId ? message.prompt : handover(session, message.prompt);
  if (next) session.transcript.push({ time: Date.now(), kind: "agent", text: `${next.name} takes over.` });
  session.transcript.push({ time: Date.now(), kind: "text", text: message.shown });
  saveSession(session);
  launch(session, prompt);
  sendJson(res, 200, { ok: true });
}

export async function consoleStopRoute(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!guarded(req, res)) return;
  await withSession(res, id, async (session) => {
    const run = activeRun();
    if (run && run.sessionId !== session.id) {
      fail(res, 409, "another session's agent is running");
      return;
    }
    run?.stop();
    sendJson(res, 200, { ok: true });
  });
}

export async function consoleStreamRoute(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!guarded(req, res)) return;
  let session = await withSession(res, id, async (s) => s);
  if (!session) return;
  // The page already rendered the first events: replay only what is new.
  let after = 0;
  try {
    const body = (await readJson(req)) as { after?: unknown };
    if (typeof body.after === "number" && body.after >= 0) after = Math.floor(body.after);
  } catch {
    fail(res, 400, "body must be valid JSON");
    return;
  }
  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
  let sent = Math.min(after, session.transcript.length);
  for (; sent < session.transcript.length; sent += 1) {
    res.write(`${JSON.stringify(session.transcript[sent])}\n`);
  }
  // While the agent runs, hold the stream and forward new events as they
  // land in the session file, so the page follows the run live.
  if (session.status === "running") {
    const started = Date.now();
    let closed = false;
    req.on("close", () => {
      closed = true;
    });
    for (;;) {
      await new Promise((r) => setTimeout(r, 400));
      if (closed) return;
      if (Date.now() - started > RUN_TIMEOUT_MS + 60_000) break;
      let fresh: Known;
      try {
        fresh = load(id);
      } catch {
        break; // deleted mid-run
      }
      for (; sent < fresh.transcript.length; sent += 1) {
        res.write(`${JSON.stringify(fresh.transcript[sent])}\n`);
      }
      session = fresh;
      if (session.status !== "running") break;
    }
  }
  let status = session.status;
  try {
    status = load(id).status;
  } catch {
    // deleted mid-run: report the last status we saw
  }
  res.write(`${JSON.stringify({ time: Date.now(), kind: "end", status })}\n`);
  res.end();
}
