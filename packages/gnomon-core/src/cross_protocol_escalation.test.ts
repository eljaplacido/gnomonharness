import http from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import { normalizeWireToolMessages, runTask } from "./prompt_loop.js";

const dirs: string[] = [];
const servers: http.Server[] = [];

afterEach(async () => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  while (servers.length) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe("cross-protocol escalation wire normalization (ollama <-> openai)", () => {
  it("normalizes ollama-shaped assistant tool_calls and tool results for OpenAI targets", () => {
    const msgs = [
      { role: "system", content: "SYS" },
      { role: "user", content: "fix" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "read", arguments: { path: "app.py" } } }],
      },
      { role: "tool", content: "def f(): pass" },
    ];
    const out = normalizeWireToolMessages(msgs, false, [{}, {}, {}, { tool_name: "read" }]);
    const asst = out[2]!;
    const calls = asst.tool_calls as Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
    expect(calls[0]!.id).toBe("call_gnomon_2_0");
    expect(calls[0]!.type).toBe("function");
    expect(calls[0]!.function.arguments).toBe('{"path":"app.py"}');
    expect(out[3]!.tool_call_id).toBe("call_gnomon_2_0");
    expect(out[3]!.name).toBe("read");
  });

  it("normalizes openai-shaped assistant tool_calls and tool results for Ollama targets", () => {
    const msgs = [
      { role: "system", content: "SYS" },
      { role: "user", content: "fix" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call_abc", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }],
      },
      { role: "tool", content: "ok" },
    ];
    const out = normalizeWireToolMessages(msgs, true, [{}, {}, {}, { tool_call_id: "call_abc" }]);
    const calls = out[2]!.tool_calls as Array<{ function: { name: string; arguments: Record<string, unknown> } }>;
    expect(calls[0]!.function.arguments).toEqual({ command: "ls" });
    expect(out[3]!.tool_name).toBe("bash");
  });

  it("leaves already-valid same-protocol messages reference-identical", () => {
    const openaiMsgs = [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call_1", type: "function", function: { name: "read", arguments: '{"path":"a"}' } }],
      },
      { role: "tool", tool_call_id: "call_1", content: "hi" },
    ];
    const outOai = normalizeWireToolMessages(openaiMsgs, false);
    expect(outOai[0]).toBe(openaiMsgs[0]);
    expect(outOai[1]).toBe(openaiMsgs[1]);

    const ollamaMsgs = [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "read", arguments: { path: "a" } } }],
      },
      { role: "tool", tool_name: "read", content: "hi" },
    ];
    const outOll = normalizeWireToolMessages(ollamaMsgs, true);
    expect(outOll[0]).toBe(ollamaMsgs[0]);
    expect(outOll[1]).toBe(ollamaMsgs[1]);
  });

  it("runTask escalates ollama -> openai with carry='conversation' and delivers valid OpenAI tool history", async () => {
    let ollamaStep = 0;
    const ollama = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        ollamaStep++;
        res.writeHead(200, { "Content-Type": "application/json" });
        if (ollamaStep === 1) {
          res.end(JSON.stringify({
            message: {
              role: "assistant",
              content: "",
              tool_calls: [{ function: { name: "read", arguments: { path: "mod.py" } } }],
            },
            done: true,
            prompt_eval_count: 20,
            eval_count: 5,
          }));
        } else {
          res.end(JSON.stringify({
            message: { role: "assistant", content: "done" },
            done: true,
            prompt_eval_count: 30,
            eval_count: 4,
          }));
        }
      });
    });
    servers.push(ollama);
    await new Promise<void>((r) => ollama.listen(0, "127.0.0.1", () => r()));
    const ollamaPort = (ollama.address() as { port: number }).port;

    let seenOpenAiBody: { messages: Array<Record<string, unknown>> } | null = null;
    const openai = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += String(c)));
      req.on("end", () => {
        seenOpenAiBody = JSON.parse(raw) as { messages: Array<Record<string, unknown>> };
        // Strictly validate OpenAI tool-call schema (like llama-server does).
        const asst = seenOpenAiBody.messages.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
        const tool = seenOpenAiBody.messages.find((m) => m.role === "tool");
        if (!asst || !tool) {
          res.writeHead(500);
          res.end("missing assistant/tool message");
          return;
        }
        const tc = (asst.tool_calls as Array<Record<string, unknown>>)[0]!;
        const fn = tc.function as Record<string, unknown>;
        if (typeof tc.id !== "string" || tc.type !== "function" || typeof fn.arguments !== "string" || tool.tool_call_id !== tc.id) {
          res.writeHead(500);
          res.end("invalid openai tool schema after ollama escalation");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: "rescued" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 40, completion_tokens: 6 },
        }));
      });
    });
    servers.push(openai);
    await new Promise<void>((r) => openai.listen(0, "127.0.0.1", () => r()));
    const openaiPort = (openai.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-xproto-"));
    dirs.push(root);
    writeFileSync(join(root, "mod.py"), "x = 1\n");
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.oll]\nurl = "http://127.0.0.1:${ollamaPort}/api/chat"\nkind = "ollama"\nstream = false\n\n` +
        `[endpoints.oai]\nurl = "http://127.0.0.1:${openaiPort}/v1/chat/completions"\nkind = "openai"\nstream = false\n`
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nendpoint = "oll"\nmodel = "small"\ntools = ["read"]\nmax_steps = 4\n\n` +
        `[roles.implement.escalate]\nendpoint = "oai"\nmodel = "strong"\non = ["verify_failed"]\ncarry = "conversation"\n`
    );
    writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\nenabled = true\n`);
    writeFileSync(
      join(root, ".gnomon", "policy.toml"),
      `[approval]\ngate = "never"\n[sandbox]\nexec = "off"\n[verify]\ncommand = "exit 1"\nafter = "always"\nmax_rounds = 1\n`
    );
    writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");

    const rec = await runTask(loadConfig(root), "read mod.py and finish", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect(rec.escalation?.trigger).toBe("verify_failed");
    expect(seenOpenAiBody).not.toBeNull();
  });
});
