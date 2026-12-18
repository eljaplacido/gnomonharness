import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { cmdJobs, type JobSpawner } from "./jobs.js";

describe("gnomon jobs — durable 4-24h background runs", () => {
  it("starts, lists, inspects, stops, and resumes a durable job with isolated git worktree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-jobs-cli-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "T"], { cwd: dir });
    writeFileSync(join(dir, "README.md"), "hello\n");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: dir });

    const spawned: Array<{ argv: string[]; cwd: string; logPath: string }> = [];
    const fakeSpawner: JobSpawner = {
      spawnDetached(argv, cwd, logPath) {
        spawned.push({ argv, cwd, logPath });
        writeFileSync(logPath, "step 1: started\n");
        return 999_999_998; // non-existent PID so stop/resume never touch real processes
      },
    };

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (s: unknown) => logs.push(String(s));
    try {
      const c1 = await cmdJobs(["start", "Refactor parser cleanly", "--worktree", "--max-hours", "12", "--dir", dir, "--json"], dir, fakeSpawner);
      expect(c1).toBe(0);
      const started = JSON.parse(logs.pop()!);
      expect(started.id).toBeTruthy();
      expect(started.branch).toMatch(/^gnomon\/job-/);
      expect(started.worktreePath).toContain(".gnomon-jobs");
      expect(spawned).toHaveLength(1);
      expect(spawned[0]!.argv).toContain("43200s");

      const c2 = await cmdJobs(["list", "--dir", dir, "--json"], dir, fakeSpawner);
      expect(c2).toBe(0);
      const listed = JSON.parse(logs.pop()!);
      expect(listed.jobs).toHaveLength(1);
      expect(listed.jobs[0].status).toBe("paused"); // dead fake PID reconciled

      const c3 = await cmdJobs(["resume", started.id, "--dir", dir, "--json"], dir, fakeSpawner);
      expect(c3).toBe(0);
      const resumed = JSON.parse(logs.pop()!);
      expect(resumed.attempt).toBe(2);
      expect(spawned).toHaveLength(2);
      expect(spawned[1]!.argv[2]).toContain("RESUMING DURABLE JOB");

      const c4 = await cmdJobs(["stop", started.id, "--dir", dir, "--json"], dir, fakeSpawner);
      expect(c4).toBe(0);
      const stopped = JSON.parse(logs.pop()!);
      expect(stopped.stopped).toBe(true);
    } finally {
      console.log = origLog;
      try { execFileSync("git", ["worktree", "prune"], { cwd: dir }); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
