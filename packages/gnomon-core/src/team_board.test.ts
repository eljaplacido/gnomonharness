import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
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
});
