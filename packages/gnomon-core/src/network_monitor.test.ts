import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeJobCheckpoint } from "./checkpoint.js";
import { claimTeamTask, postTeamTask } from "./team_board.js";
import {
  collectLocalNetworkSnapshot,
  formatNetworkTable,
  mergeNetworkSnapshots,
  NETWORK_SCHEMA,
} from "./network_monitor.js";

describe("agent network monitor (gnomon network / /network / GET /api/network)", () => {
  it("aggregates durable jobs, multi-agent team workers, external harnesses, and subagent trails", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-net-"));
    try {
      // 1. Durable worktree job
      writeJobCheckpoint(root, {
        id: "job-001",
        goal: "Refactor auth middleware",
        status: "running",
        step: 7,
        pid: process.pid,
        worktreePath: join(root, ".gnomon-jobs", "job-001", "wt"),
        branch: "gnomon/job-001",
      });

      // 2. Multi-agent team worker (external harness)
      const task = postTeamTask(root, "default", { title: "Audit token parsing", author: "lead" });
      claimTeamTask(root, "default", task.id, "reviewer-1", "claude-code");

      // 3. Recent audit trail with a delegated subagent
      const auditDir = join(root, ".gnomon-audit");
      mkdirSync(auditDir, { recursive: true });
      writeFileSync(
        join(auditDir, "session-live.jsonl"),
        [
          JSON.stringify({ ts: new Date().toISOString(), role: "implement", harness: "gnomon", model: "Qwen3.6-35B" }),
          JSON.stringify({ ts: new Date().toISOString(), event: "subagent_start", role: "verifier" }),
        ].join("\n") + "\n"
      );

      const snap = collectLocalNetworkSnapshot({ projectRoots: [root], host: "gx10-box" });
      expect(snap.schema).toBe(NETWORK_SCHEMA);
      expect(snap.nodes).toHaveLength(1);
      expect(snap.nodes[0]!.status).toBe("online");
      expect(snap.jobs).toHaveLength(1);
      expect(snap.jobs[0]!.alive).toBe(true);
      expect(snap.teamWorkers.length).toBeGreaterThanOrEqual(1);
      expect(snap.teamWorkers.some((w) => w.name === "reviewer-1" && w.harness === "claude-code")).toBe(true);
      expect(snap.sessions).toHaveLength(1);
      expect(snap.sessions[0]!.state).toBe("active");
      expect(snap.sessions[0]!.subagents).toEqual(["verifier"]);
      expect(snap.summary.externalHarnesses).toEqual(["claude-code"]);

      const table = formatNetworkTable(snap);
      expect(table).toContain("gx10-box");
      expect(table).toContain("job-001");
      expect(table).toContain("claude-code");
      expect(table).toContain("verifier");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("merges online and offline remote peer nodes cleanly", () => {
    const local = collectLocalNetworkSnapshot({ projectRoots: [], host: "gx10" });
    const remote = collectLocalNetworkSnapshot({ projectRoots: [], host: "rtx5090" });
    const merged = mergeNetworkSnapshots(local, [
      { url: "https://rtx5090.ts.net", snapshot: remote },
      { url: "https://laptop.ts.net", error: "ETIMEDOUT" },
    ]);
    expect(merged.summary.nodesTotal).toBe(3);
    expect(merged.summary.nodesOnline).toBe(2);
    expect(merged.nodes.find((n) => n.host === "laptop.ts.net")?.status).toBe("offline");
  });
});
