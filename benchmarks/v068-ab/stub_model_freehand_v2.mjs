#!/usr/bin/env node
/**
 * Scripted fake model for the E-FREEHAND v2 wire test (no real model is called).
 *
 *   node benchmarks/v068-ab/stub_model_freehand_v2.mjs --port 18931 --log <file.jsonl> [--mode alternate|reference|nothing]
 *
 * OpenAI-compatible: GET /v1/models lists qwen3.6-35b; POST /v1/chat/completions
 * answers a fresh conversation (no tool message yet) with one `write` tool call
 * (the reference, the naive solution, or the untouched stub) or with "done",
 * and any later turn with "done". `alternate` cycles those four per
 * conversation, so the smoke run sees passes, hidden-only failures, a failing
 * [verify] hand-back, and a no-op. Every request's role sequence is logged, so
 * the wire test can check that steering went out as `user` messages starting
 * "[gnomon]" and that no system message followed the first.
 */
import { createServer } from "node:http";
import { appendFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TASKS_DIR = join(__dirname, "freehand_v2_tasks");
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const port = Number(arg("--port", "18931"));
const log = arg("--log", null);
const mode = arg("--mode", "alternate");
const MODEL = "qwen3.6-35b";

const refs = {};
const naives = {};
const stubs = {};
for (const d of readdirSync(TASKS_DIR)) {
  if (d.startsWith("_") || !statSync(join(TASKS_DIR, d)).isDirectory()) continue;
  const meta = JSON.parse(readFileSync(join(TASKS_DIR, d, "task.json"), "utf-8"));
  refs[meta.module] = readFileSync(join(TASKS_DIR, d, "reference.py"), "utf-8");
  naives[meta.module] = readFileSync(join(TASKS_DIR, d, "naive.py"), "utf-8");
  stubs[meta.module] = readFileSync(join(TASKS_DIR, d, "stub.py"), "utf-8") + "\n# touched\n";
}

let conversations = 0;
let calls = 0;
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");

createServer((req, res) => {
  if (req.method === "GET" && req.url.startsWith("/v1/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model" }] }));
    return;
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    calls++;
    let body = {};
    try { body = JSON.parse(raw); } catch { /* empty */ }
    const msgs = body.messages ?? [];
    const roles = msgs.map((m) => m.role);
    const lateSystem = msgs.slice(1).some((m) => m.role === "system");
    const gnomonUser = msgs.filter((m) => m.role === "user" && text(m.content).includes("[gnomon]")).length;
    const fresh = !msgs.some((m) => m.role === "tool");
    const prompt = text(msgs.find((m) => m.role === "user")?.content);
    const module = /in (\w+)\.py/.exec(prompt)?.[1];
    let reply;
    if (fresh && module && msgs.filter((m) => m.role === "assistant").length === 0) {
      conversations++;
      // alternate: reference (passes), naive (visible passes, hidden fails),
      // touched stub (visible fails, so [verify] hands back), nothing at all.
      const pick = mode === "reference" ? 0 : mode === "nothing" ? 3 : (conversations - 1) % 4;
      const content = [refs, naives, stubs][pick]?.[module];
      reply = content
        ? { role: "assistant", content: "", tool_calls: [{ id: `c${calls}`, type: "function", function: { name: "write", arguments: JSON.stringify({ path: `${module}.py`, content }) } }] }
        : { role: "assistant", content: "done" };
    } else {
      reply = { role: "assistant", content: "done" };
    }
    if (log) appendFileSync(log, JSON.stringify({ call: calls, conversation: conversations, module, roles, late_system: lateSystem, gnomon_user_msgs: gnomonUser, gnomon_text: msgs.filter((m) => m.role === "user" && text(m.content).includes("[gnomon]")).map((m) => text(m.content).slice(0, 240)), reply: reply.tool_calls ? "write" : "done", stream: !!body.stream }) + "\n");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: `stub-${calls}`, object: "chat.completion", model: MODEL,
      choices: [{ index: 0, message: reply, finish_reason: reply.tool_calls ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
    }));
  });
}).listen(port, "127.0.0.1", () => console.log(`stub model on 127.0.0.1:${port} (mode ${mode})`));
