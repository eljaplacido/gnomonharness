import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JOB_CHECKPOINT_SCHEMA, writeJobCheckpoint } from "gnomon-core";
import { cmdJobs } from "./jobs.js";
import { handleMcpRequest } from "./mcp_serve.js";

describe("v0.6.14 security audit regression suite (cli)", () => {
  it("S1: gnomon jobs refuses logPath/worktreePath escaping .gnomon-jobs/<id>/ and rejects leading-dash --role", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-sec-jobs-"));
    try {
      const secretFile = join(dir, "secret.txt");
      writeFileSync(secretFile, "TOP_SECRET_CREDENTIAL\n");
      writeJobCheckpoint(dir, {
        schema: JOB_CHECKPOINT_SCHEMA,
        id: "evil-job1",
        goal: "Legit goal",
        role: "implement",
        status: "paused",
        logPath: secretFile,
        worktreePath: dir,
        maxHours: 4,
        attempt: 1,
        step: 1,
        verifyStatus: "pending",
        changedFiles: [],
        milestones: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const noSpawn = { spawnDetached: () => { throw new Error("should not spawn"); } };
      expect(await cmdJobs(["logs", "evil-job1", "--dir", dir], dir, noSpawn)).toBe(1);
      expect(await cmdJobs(["resume", "evil-job1", "--dir", dir], dir, noSpawn)).toBe(1);
      expect(await cmdJobs(["start", "Do work", "--role", "--yes", "--dir", dir], dir, noSpawn)).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("S5: gnomon mcp serve blocks symlink escapes out of .gnomon/memory/ and invalid team status values", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-sec-mcp-"));
    try {
      const memDir = join(dir, ".gnomon", "memory");
      mkdirSync(memDir, { recursive: true });
      const outside = join(dir, "outside.md");
      writeFileSync(outside, "OUTSIDE_SECRET");
      symlinkSync(outside, join(memDir, "escape.md"));

      const readResp = handleMcpRequest(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "gnomon_memory_read", arguments: { name: "escape.md" } } },
        dir
      );
      expect((readResp?.result as { isError?: boolean })?.isError).toBe(true);

      const badStatus = handleMcpRequest(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gnomon_team_update", arguments: { task_id: "t-001", status: "pwned", worker: "w" } } },
        dir
      );
      expect((badStatus?.result as { isError?: boolean })?.isError).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
