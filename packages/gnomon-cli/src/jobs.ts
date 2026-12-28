/**
 * gnomon-cli: `gnomon jobs` — durable background runs (4–24h) with isolated
 * git worktrees, atomic checkpoints, and crash-resume (`gnomon jobs resume`).
 */

import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  JOB_CHECKPOINT_SCHEMA,
  writeJobCheckpoint,
  readJobCheckpoint,
  listJobCheckpoints,
  reconcileJobCheckpoint,
  formatResumePrompt,
  newJobId,
  jobDir,
  isProcessAlive,
  type JobCheckpoint,
} from "gnomon-core";

export function jobsHelp(): string {
  return [
    "gnomon jobs <subcommand> [options]",
    "",
    "  Manage durable background runs (4–24h) with optional isolated git worktrees",
    "  and atomic checkpoints under .gnomon-jobs/ (never perturbing .gnomon/ hash).",
    "",
    "  Subcommands:",
    "    start \"<goal>\" [--role <r>] [--worktree] [--issue <url|num>] [--max-hours <h>] [--max-usd <n>] [--dir <path>] [--json]",
    "    list [--dir <path>] [--json]",
    "    status <id> [--dir <path>] [--json]",
    "    logs <id> [--tail <n>] [--dir <path>]",
    "    stop <id> [--dir <path>] [--json]",
    "    resume <id> [--max-hours <h>] [--dir <path>] [--json]",
  ].join("\n");
}

function defaultCliEntry(): string {
  return resolve(fileURLToPath(import.meta.url), "..", "..", "gnomon.js");
}

function readFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function positionalArgs(args: string[], valueFlags: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (valueFlags.has(a)) { i++; continue; }
    if (a.startsWith("-")) continue;
    out.push(a);
  }
  return out;
}

function resolveContainedJobPath(dir: string, id: string, rawPath: string): string | null {
  const base = resolve(jobDir(dir, id));
  const resolved = resolve(rawPath);
  if (resolved !== base && !resolved.startsWith(base + sep)) return null;
  try {
    const realBase = existsSync(base) ? realpathSync(base) : base;
    if (existsSync(resolved)) {
      const realTarget = realpathSync(resolved);
      if (realTarget !== realBase && !realTarget.startsWith(realBase + sep)) return null;
      return realTarget;
    }
  } catch {
    return null;
  }
  return resolved;
}

function readLogTail(logPath: string, lines = 40): string {
  if (!existsSync(logPath)) return "";
  const raw = readFileSync(logPath, "utf-8");
  return raw.split("\n").slice(-lines).join("\n");
}

function detectChangedFiles(workDir: string): string[] {
  try {
    const out = execFileSync("git", ["status", "--porcelain"], {
      cwd: workDir,
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).toString("utf-8");
    return out
      .split("\n")
      .map((l) => l.slice(3).trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export interface IssueMeta {
  title: string;
  body: string;
  url: string;
}

export interface JobSpawner {
  spawnDetached(argv: string[], cwd: string, logPath: string): number;
  fetchIssue?(issueRef: string, cwd: string): IssueMeta;
}

function defaultFetchIssue(issueRef: string, cwd: string): IssueMeta {
  const raw = execFileSync("gh", ["issue", "view", issueRef, "--json", "title,body,url"], {
    cwd,
    encoding: "utf8",
    timeout: 15_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const parsed = JSON.parse(raw) as { title?: unknown; body?: unknown; url?: unknown };
  return {
    title: String(parsed.title ?? "").trim(),
    body: String(parsed.body ?? "").trim(),
    url: String(parsed.url ?? issueRef).trim(),
  };
}

const defaultSpawner: JobSpawner = {
  spawnDetached(argv, cwd, logPath) {
    const fd = openSync(logPath, "a");
    try {
      const child = spawn(process.execPath, argv, {
        cwd,
        detached: true,
        stdio: ["ignore", fd, fd],
        env: process.env,
      });
      child.unref();
      return child.pid ?? 0;
    } finally {
      closeSync(fd);
    }
  },
};

export async function cmdJobs(
  argv: string[],
  cwd = process.cwd(),
  spawner: JobSpawner = defaultSpawner
): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(jobsHelp());
    return 0;
  }
  const rest = argv.slice(1);
  const valueFlags = new Set(["--dir", "--role", "--max-hours", "--max-usd", "--tail", "--issue"]);
  const dir = resolve(cwd, readFlag(rest, "--dir") ?? ".");
  const asJson = hasFlag(rest, "--json");
  const pos = positionalArgs(rest, valueFlags);

  if (sub === "list") {
    const jobs = listJobCheckpoints(dir);
    if (asJson) {
      console.log(JSON.stringify({ schema: "gnomon.jobs/1", dir, jobs }, null, 2));
    } else if (jobs.length === 0) {
      console.log("No durable jobs recorded in this project (.gnomon-jobs/).");
    } else {
      for (const j of jobs) {
        console.log(`  ${j.id}  [${j.status}${j.alive ? " live" : ""}]  attempt=${j.attempt}  role=${j.role}${j.branch ? `  branch=${j.branch}` : ""}  ${j.goal.slice(0, 64)}`);
      }
    }
    return 0;
  }

  if (sub === "status") {
    const id = pos[0];
    if (!id) { console.error("gnomon jobs status: missing <id>"); return 1; }
    const raw = readJobCheckpoint(dir, id);
    if (!raw) { console.error(`gnomon jobs status: job "${id}" not found`); return 1; }
    const cp = reconcileJobCheckpoint(raw);
    if (asJson) console.log(JSON.stringify(cp, null, 2));
    else {
      console.log(`Job ${cp.id} · status=${cp.status}${cp.alive ? " (PID " + cp.pid + " alive)" : ""}`);
      console.log(`  goal:     ${cp.goal}`);
      console.log(`  role:     ${cp.role} · attempt=${cp.attempt} · max_hours=${cp.maxHours}`);
      if (cp.worktreePath) console.log(`  worktree: ${cp.worktreePath} (${cp.branch ?? "detached"})`);
      console.log(`  log:      ${cp.logPath}`);
    }
    return 0;
  }

  if (sub === "logs") {
    const id = pos[0];
    if (!id) { console.error("gnomon jobs logs: missing <id>"); return 1; }
    const cp = readJobCheckpoint(dir, id);
    if (!cp) { console.error(`gnomon jobs logs: job "${id}" not found`); return 1; }
    const safeLog = resolveContainedJobPath(dir, id, cp.logPath);
    if (!safeLog) { console.error(`gnomon jobs logs: refused log path outside .gnomon-jobs/${id}/`); return 1; }
    const n = Number(readFlag(rest, "--tail") ?? "60");
    console.log(readLogTail(safeLog, Number.isFinite(n) && n > 0 ? n : 60));
    return 0;
  }

  if (sub === "stop") {
    const id = pos[0];
    if (!id) { console.error("gnomon jobs stop: missing <id>"); return 1; }
    const cp = readJobCheckpoint(dir, id);
    if (!cp) { console.error(`gnomon jobs stop: job "${id}" not found`); return 1; }
    let signalled = false;
    if (cp.pid && cp.pid > 1 && cp.pid !== process.pid && isProcessAlive(cp.pid)) {
      try {
        process.kill(cp.pid, "SIGTERM");
        signalled = true;
      } catch {
        // already exited
      }
    }
    const safeWorktree = cp.worktreePath ? resolveContainedJobPath(dir, id, cp.worktreePath) : null;
    const updated: JobCheckpoint = {
      ...cp,
      status: "stopped",
      changedFiles: detectChangedFiles(safeWorktree ?? dir),
    };
    writeJobCheckpoint(dir, updated);
    if (asJson) console.log(JSON.stringify({ schema: "gnomon.jobs/1", id, stopped: true, signalled }, null, 2));
    else console.log(`Stopped job ${id}${signalled ? ` (sent SIGTERM to PID ${cp.pid})` : " (was not running)"}.`);
    return 0;
  }

  if (sub === "start") {
    const issueRef = readFlag(rest, "--issue")?.trim();
    let issueUrl: string | undefined;
    let goal = pos.join(" ").trim();
    if (issueRef) {
      let meta: IssueMeta;
      try {
        meta = (spawner.fetchIssue ?? defaultFetchIssue)(issueRef, dir);
      } catch (err) {
        console.error(`gnomon jobs start: failed to fetch issue "${issueRef}": ${(err as Error).message}`);
        return 10;
      }
      issueUrl = meta.url;
      const issueBlock = `Issue: ${meta.title} (${meta.url})\n\n${meta.body.slice(0, 4000)}`;
      goal = goal ? `${goal}\n\n${issueBlock}` : `Resolve GitHub issue:\n${issueBlock}`;
    }
    if (!goal) { console.error('gnomon jobs start: provide a goal string or --issue <url|num>, e.g. gnomon jobs start "Fix all failing tests"'); return 1; }
    const role = readFlag(rest, "--role") ?? "implement";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(role)) {
      console.error(`gnomon jobs start: invalid --role "${role}"`);
      return 1;
    }
    const maxHours = Math.max(0.1, Math.min(48, Number(readFlag(rest, "--max-hours") ?? "8") || 8));
    const maxUsdRaw = readFlag(rest, "--max-usd");
    const maxUsd = maxUsdRaw ? Number(maxUsdRaw) : undefined;
    const useWorktree = hasFlag(rest, "--worktree") || Boolean(issueRef);
    const id = newJobId();
    const jdir = jobDir(dir, id);
    mkdirSync(jdir, { recursive: true });
    const logPath = join(jdir, "run.log");

    let worktreePath: string | undefined;
    let branch: string | undefined;
    if (useWorktree) {
      worktreePath = join(jdir, "wt");
      branch = `gnomon/job-${id}`;
      try {
        execFileSync("git", ["worktree", "add", "-b", branch, worktreePath, "HEAD"], {
          cwd: dir,
          timeout: 15_000,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (err) {
        console.error(`gnomon jobs start: failed to create git worktree: ${(err as Error).message}`);
        return 10;
      }
    }

    const deadlineSec = Math.round(maxHours * 3600);
    const taskArgv = [
      defaultCliEntry(),
      "task",
      goal,
      "--role", role,
      "--deadline", String(deadlineSec),
      "--yes",
      "--dir", worktreePath ?? dir,
    ];
    const pid = spawner.spawnDetached(taskArgv, worktreePath ?? dir, logPath);
    const now = new Date().toISOString();
    const cp: JobCheckpoint = {
      schema: JOB_CHECKPOINT_SCHEMA,
      id,
      goal,
      role,
      status: "running",
      pid,
      worktreePath,
      branch,
      logPath,
      maxHours,
      maxUsd,
      ...(issueUrl ? { issueUrl } : {}),
      attempt: 1,
      step: 0,
      verifyStatus: "pending",
      changedFiles: [],
      milestones: [],
      createdAt: now,
      updatedAt: now,
    };
    writeJobCheckpoint(dir, cp);
    if (asJson) console.log(JSON.stringify(cp, null, 2));
    else {
      console.log(`Started durable job ${id} (PID ${pid}, max ${maxHours}h)`);
      if (worktreePath) console.log(`  isolated worktree: ${worktreePath} (branch ${branch})`);
      console.log(`  log: ${logPath}`);
      console.log(`  inspect: gnomon jobs status ${id} · gnomon jobs logs ${id} · gnomon jobs stop ${id}`);
    }
    return 0;
  }

  if (sub === "resume") {
    const id = pos[0];
    if (!id) { console.error("gnomon jobs resume: missing <id>"); return 1; }
    const cp = readJobCheckpoint(dir, id);
    if (!cp) { console.error(`gnomon jobs resume: job "${id}" not found`); return 1; }
    if (cp.status === "running" && isProcessAlive(cp.pid)) {
      console.error(`gnomon jobs resume: job "${id}" is still running (PID ${cp.pid})`);
      return 1;
    }
    const safeWorktree = cp.worktreePath ? resolveContainedJobPath(dir, id, cp.worktreePath) : null;
    if (cp.worktreePath && !safeWorktree) {
      console.error(`gnomon jobs resume: refused worktree path outside .gnomon-jobs/${id}/`);
      return 1;
    }
    const safeLog = resolveContainedJobPath(dir, id, cp.logPath);
    if (!safeLog) {
      console.error(`gnomon jobs resume: refused log path outside .gnomon-jobs/${id}/`);
      return 1;
    }
    const workDir = safeWorktree && existsSync(safeWorktree) ? safeWorktree : dir;
    const maxHours = Math.max(0.1, Math.min(48, Number(readFlag(rest, "--max-hours") ?? String(cp.maxHours)) || cp.maxHours));
    const reconciled = reconcileJobCheckpoint(cp);
    const changed = detectChangedFiles(workDir);
    const enriched: JobCheckpoint = {
      ...cp,
      ...(reconciled.pendingActions ? { pendingActions: reconciled.pendingActions } : {}),
      changedFiles: changed,
    };
    const prompt = formatResumePrompt(enriched, readLogTail(safeLog, 50));
    const deadlineSec = Math.round(maxHours * 3600);
    const taskArgv = [
      defaultCliEntry(),
      "task",
      prompt,
      "--role", cp.role,
      "--deadline", String(deadlineSec),
      "--yes",
      "--dir", workDir,
    ];
    const pid = spawner.spawnDetached(taskArgv, workDir, safeLog);
    const resumed: JobCheckpoint = {
      ...enriched,
      status: "running",
      pid,
      maxHours,
      attempt: cp.attempt + 1,
    };
    writeJobCheckpoint(dir, resumed);
    if (asJson) console.log(JSON.stringify(resumed, null, 2));
    else console.log(`Resumed job ${id} (attempt ${resumed.attempt}, PID ${pid}, max ${maxHours}h).`);
    return 0;
  }

  console.error(`gnomon jobs: unknown subcommand "${sub}"`);
  console.error(jobsHelp());
  return 1;
}
