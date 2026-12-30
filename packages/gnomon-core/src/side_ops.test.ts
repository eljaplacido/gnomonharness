import http from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import { scoreObservationKeep } from "./context_hygiene.js";
import { releaseEngineSessions, runTask, spillTailToolOutputsForKv, type ChatMessage } from "./prompt_loop.js";
import {
  digestToolOutputSideOp,
  extractDeterministicLogDigest,
  stageHandoverBriefSideOp,
} from "./side_ops.js";

const dirs: string[] = [];
const servers: http.Server[] = [];

afterEach(async () => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  while (servers.length) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe("side_ops & keep-scored KV protection", () => {
  it("extractDeterministicLogDigest compresses noisy 40 KB logs while keeping diagnostics and spill path", () => {
    const noise = Array.from({ length: 450 }, (_, i) => `[INFO] compiling module_${i}.ts — ok`).join("\n");
    const raw =
      `exit: 1\nstdout:\n${noise}\n` +
      `FAIL src/auth.test.ts:42:9\n` +
      `AssertionError: expected 401 to equal 200\n` +
      `The full 41200 bytes are saved at .gnomon-out/test-42.log — inspect with grep.`;
    const out = extractDeterministicLogDigest(raw, { tool: "bash", describe: "vitest run" });
    expect(out.sufficient).toBe(true);
    expect(out.exitLine).toBe("exit: 1");
    expect(out.digest).toContain("AssertionError: expected 401 to equal 200");
    expect(out.digest).toContain("src/auth.test.ts:42:9");
    expect(out.digest).toContain(".gnomon-out/test-42.log");
    expect(out.compressedRatio).toBeLessThan(0.15);
  });

  it("extractDeterministicLogDigest preserves Python traceback, Rust span, shell line, and Node stack locations", () => {
    const pyRaw =
      "exit: 1\n" +
      "ok\n".repeat(400) +
      'Traceback (most recent call last):\n  File "pkg/calc.py", line 88, in divide\n    return a / b\nZeroDivisionError: division by zero\n';
    const pyOut = extractDeterministicLogDigest(pyRaw);
    expect(pyOut.digest).toContain('File "pkg/calc.py", line 88');
    expect(pyOut.digest).toContain("return a / b");
    expect(pyOut.digest).toContain("ZeroDivisionError");

    const rsRaw =
      "exit: 101\n" +
      "Compiling dep\n".repeat(400) +
      "error[E0308]: mismatched types\n  --> src/lib.rs:19:5\n   |\n   | let x: u32 = \"a\";\nerror: aborting due to 1 previous error\n";
    const rsOut = extractDeterministicLogDigest(rsRaw);
    expect(rsOut.digest).toContain("--> src/lib.rs:19:5");
    expect(rsOut.digest).toContain("error: aborting due to");

    const shRaw =
      "exit: 127\n" +
      "running\n".repeat(400) +
      "scripts/deploy.sh: line 14: foobar: command not found\n";
    const shOut = extractDeterministicLogDigest(shRaw);
    expect(shOut.digest).toContain("scripts/deploy.sh: line 14");
    expect(shOut.digest).toContain("command not found");

    const nodeRaw =
      "exit: 1\n" +
      "pass\n".repeat(400) +
      "RuntimeError: boom\n    at handler (src/server.mts:73:11)\n";
    const nodeOut = extractDeterministicLogDigest(nodeRaw);
    expect(nodeOut.digest).toContain("src/server.mts:73:11");
  });

  it("digestToolOutputSideOp passes cachePriority=ephemeral and isolated session id in model mode", async () => {
    let seenPriority: string | undefined;
    let seenPhase: string | undefined;
    let seenSid = "";
    const bigRaw = "line ok\n".repeat(1200);
    const res = await digestToolOutputSideOp(bigRaw, {
      tool: "bash",
      describe: "npm test",
      mode: "model",
      target: { url: "http://127.0.0.1:8080/v1/chat/completions", model: "kev-4b", kind: "openai" },
      callModel: async (t, _msgs, sid) => {
        seenPriority = t.cachePriority;
        seenPhase = t.agentPhase;
        seenSid = sid;
        return { code: 0, content: "exit: 1\nFAIL app.test.ts:12 — timeout" };
      },
    });
    expect(res.tier).toBe("T1_ephemeral_model");
    expect(seenPriority).toBe("ephemeral");
    expect(seenPhase).toBe("verify");
    expect(seenSid).toMatch(/^ephemeral-[0-9a-f]{8}$/);
    expect(res.savedBytes).toBeGreaterThan(8000);
  });

  it("stageHandoverBriefSideOp builds compact brief out-of-band without mutating primary context", async () => {
    const brief = await stageHandoverBriefSideOp({
      goal: "Fix OAuth refresh race condition",
      filesTouched: ["src/auth.ts", "src/auth.test.ts"],
      failingChecks: ["vitest run src/auth.test.ts (exit 1)"],
      recentSteps: ["read src/auth.ts", "edit src/auth.ts"],
    });
    expect(brief.tier).toBe("T0_deterministic");
    expect(brief.text).toContain("Fix OAuth refresh race condition");
    expect(brief.text).toContain("src/auth.ts");
    expect(brief.text).toContain("vitest run src/auth.test.ts");
  });

  it("scoreObservationKeep prioritizes verify failures and diffs over listings and superseded reads", () => {
    expect(scoreObservationKeep("exit: 1\nAssertionError: boom", "bash").tier).toBe("high");
    expect(scoreObservationKeep("@@ -1,3 +1,4 @@\n+const x = 1;", "read").tier).toBe("high");
    expect(scoreObservationKeep("file_a.ts\nfile_b.ts", "ls").tier).toBe("low");
    expect(scoreObservationKeep("full contents of file", "read", true).tier).toBe("low");
    expect(scoreObservationKeep("export function f() {}", "read").tier).toBe("medium");
  });

  it("spillTailToolOutputsForKv preserves 9.6 KB verify failure intact while compacting low-keep noise", () => {
    const failLog = `exit: 1\n${"ok check\n".repeat(1000)}AssertionError: keep-this-assertion-intact\n${"more\n".repeat(80)}`;
    expect(failLog.length).toBeGreaterThan(9200);
    const msgs: ChatMessage[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "fix" },
      { role: "assistant", content: "reading" },
      { role: "tool", tool_name: "read", content: "ok\n".repeat(500) },
      { role: "assistant", content: "checking" },
      { role: "tool", tool_name: "ls", content: "entry_file.ts\n".repeat(180) },
      { role: "assistant", content: "testing" },
      { role: "tool", tool_name: "bash", content: failLog },
      { role: "assistant", content: "next" },
    ];
    const r = spillTailToolOutputsForKv(msgs);
    expect(r.firstModifiedIndex).toBeGreaterThanOrEqual(4);
    expect(r.protectedFailures).toBe(1);
    expect(msgs[7]!.content).toContain("AssertionError: keep-this-assertion-intact");
    expect(msgs[5]!.content).toContain("[gnomon: compacted ");
  });

  it("releaseEngineSessions sends DELETE /v1/sessions/:id on runTask end when server emits x-augur-session-id", async () => {
    const deleted: string[] = [];
    const server = http.createServer((req, res) => {
      if (req.method === "DELETE" && req.url?.startsWith("/v1/sessions/")) {
        deleted.push(req.url);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      req.resume();
      req.on("end", () => {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "x-augur-session-id": "sess-augur-99",
        });
        res.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: "done" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 30, completion_tokens: 4 },
        }));
      });
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-rel-"));
    dirs.push(root);
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.local]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = false\n`
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nendpoint = "local"\nmodel = "m"\ntools = []\nmax_steps = 2\n`
    );
    writeFileSync(join(root, ".gnomon", "tools.toml"), "");
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");

    const rec = await runTask(loadConfig(root), "hi", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect(deleted).toEqual(["/v1/sessions/sess-augur-99"]);

    // Verify cleanup swallows unreachable sockets cleanly (Rule 5).
    const state = { engineSessionIds: new Map([["http://127.0.0.1:1/v1/chat/completions", { header: "x-augur-session-id", value: "dead" }]]) };
    await expect(releaseEngineSessions(state, { timeoutMs: 250 })).resolves.toBe(0);
  });
});
