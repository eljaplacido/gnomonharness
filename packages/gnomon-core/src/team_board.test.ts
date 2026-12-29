import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  postTeamTask,
  claimTeamTask,
  updateTeamTask,
  postTeamMessage,
  readTeamState,
  buildCrossHarnessHandoff,
} from "./team_board.js";

describe("dynamic multi-agent team board & cross-harness handoff", () => {
  it("coordinates heterogeneous workers, prevents double-claims, and exports failing-check-first handoffs", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-team-"));
    try {
      const t1 = postTeamTask(dir, "sprint-1", {
        title: "Refactor auth middleware",
        files: ["src/auth.ts"],
        author: "lead",
        harness: "gnomon",
      });
      expect(t1.id).toBe("t-001");
      expect(t1.status).toBe("open");

      const claim1 = claimTeamTask(dir, "sprint-1", "t-001", "claude-worker", "claude-code");
      expect(claim1.ok).toBe(true);
      // Second claim by another harness MUST be refused
      const claim2 = claimTeamTask(dir, "sprint-1", "t-001", "codex-worker", "codex");
      expect(claim2.ok).toBe(false);

      postTeamMessage(dir, "sprint-1", {
        from: "claude-worker",
        harness: "claude-code",
        to: "all",
        body: "JWT test passes; checking OIDC edge case next.",
      });

      const upd = updateTeamTask(dir, "sprint-1", "t-001", "done", "claude-worker", "claude-code", "All 14 auth tests green");
      expect(upd.ok).toBe(true);

      const state = readTeamState(dir, "sprint-1");
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks[0]!.status).toBe("done");
      expect(state.messages).toHaveLength(1);
      expect(state.workers.map((w) => w.harness)).toContain("claude-code");

      const handoff = buildCrossHarnessHandoff(dir, "sprint-1", "FAIL src/oidc.test.ts: nonce mismatch");
      expect(handoff.schema).toBe("gnomon.handoff/1");
      expect(handoff.markdown).toContain("## Failing Check (Priority 1)");
      expect(handoff.markdown.indexOf("Failing Check")).toBeLessThan(handoff.markdown.indexOf("Recent Teammate Messages"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows strictly one winner when two processes race to claim the same task", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-team-race-"));
    try {
      const t = postTeamTask(dir, "race", { title: "Single-owner task", author: "lead", harness: "gnomon" });
      const modUrl = pathToFileURL(join(process.cwd(), "dist/team_board.js")).href;
      const startAt = Date.now() + 250;
      const runRacer = (worker: string, harness: string) =>
        new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
          const code = [
            `import(${JSON.stringify(modUrl)}).then(({ claimTeamTask }) => {`,
            `  const wait = ${startAt} - Date.now();`,
            `  if (wait > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);`,
            `  const res = claimTeamTask(${JSON.stringify(dir)}, "race", ${JSON.stringify(t.id)}, ${JSON.stringify(worker)}, ${JSON.stringify(harness)});`,
            `  console.log(JSON.stringify(res));`,
            `});`,
          ].join("\n");
          const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
            stdio: ["ignore", "pipe", "pipe"],
          });
          let out = "";
          let err = "";
          child.stdout.on("data", (d) => (out += d.toString("utf-8")));
          child.stderr.on("data", (d) => (err += d.toString("utf-8")));
          child.on("close", (status) => {
            if (status !== 0) reject(new Error(`racer ${worker} exited ${status}: ${err}`));
            else resolve(JSON.parse(out.trim()) as { ok: boolean; error?: string });
          });
        });

      const results = await Promise.all([
        runRacer("agent-a", "claude-code"),
        runRacer("agent-b", "codex"),
      ]);
      const winners = results.filter((r) => r.ok);
      const losers = results.filter((r) => !r.ok);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
      expect(readTeamState(dir, "race").tasks[0]!.status).toBe("claimed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
