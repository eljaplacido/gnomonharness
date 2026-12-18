import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  JOB_CHECKPOINT_SCHEMA,
  writeJobCheckpoint,
  readJobCheckpoint,
  listJobCheckpoints,
  reconcileJobCheckpoint,
  formatResumePrompt,
  newJobId,
  type JobCheckpoint,
} from "./checkpoint.js";

describe("durable job checkpoints (gnomon.checkpoint/1)", () => {
  it("writes, reads, and lists checkpoints atomically under .gnomon-jobs/", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-cp-"));
    try {
      const id = newJobId();
      const cp: JobCheckpoint = {
        schema: JOB_CHECKPOINT_SCHEMA,
        id,
        goal: "Migrate parser to strict mode and pass all unit tests",
        role: "implement",
        status: "paused",
        logPath: join(dir, ".gnomon-jobs", id, "run.log"),
        maxHours: 8,
        attempt: 1,
        step: 42,
        verifyStatus: "failed",
        lastVerifyOutput: "FAIL parser.test.ts: trailing comma rejected",
        changedFiles: ["src/parser.ts", "src/parser.test.ts"],
        milestones: ["Updated lexer tokens"],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      writeJobCheckpoint(dir, cp);
      const loaded = readJobCheckpoint(dir, id);
      expect(loaded).not.toBeNull();
      expect(loaded!.goal).toBe(cp.goal);
      expect(loaded!.step).toBe(42);
      const listed = listJobCheckpoints(dir);
      expect(listed).toHaveLength(1);
      expect(listed[0]!.id).toBe(id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reconciles dead PIDs from running to paused", () => {
    const cp: JobCheckpoint = {
      schema: JOB_CHECKPOINT_SCHEMA,
      id: "job-dead-pid",
      goal: "Overnight refactor",
      role: "implement",
      status: "running",
      pid: 999_999_999,
      logPath: "/tmp/run.log",
      maxHours: 12,
      attempt: 1,
      step: 10,
      verifyStatus: "pending",
      changedFiles: [],
      milestones: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const rec = reconcileJobCheckpoint(cp);
    expect(rec.alive).toBe(false);
    expect(rec.status).toBe("paused");
  });

  it("formats a failing-check-first continuation prompt on resume", () => {
    const cp: JobCheckpoint = {
      schema: JOB_CHECKPOINT_SCHEMA,
      id: "job-resume-1",
      goal: "Ship feature X",
      role: "implement",
      status: "paused",
      logPath: "/tmp/run.log",
      maxHours: 6,
      attempt: 2,
      step: 19,
      verifyStatus: "failed",
      lastVerifyOutput: "AssertionError: expected 2 to be 3",
      changedFiles: ["src/a.ts"],
      milestones: ["Scaffolded module"],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const prompt = formatResumePrompt(cp, "step 19: ran pytest");
    expect(prompt).toContain("attempt 3");
    expect(prompt).toContain("AssertionError: expected 2 to be 3");
    expect(prompt).toContain("- src/a.ts");
    expect(prompt).toContain("step 19: ran pytest");
    // Failing check must appear before log tail so it survives truncation
    expect(prompt.indexOf("AssertionError")).toBeLessThan(prompt.indexOf("step 19: ran pytest"));
  });
});
