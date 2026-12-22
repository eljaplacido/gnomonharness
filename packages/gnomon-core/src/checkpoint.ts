/**
 * gnomon-core: durable mid-trajectory checkpoints for 4–24h autonomous runs
 * (`gnomon jobs start/status/resume/stop`).
 *
 * All runtime state lives under `.gnomon-jobs/<id>/checkpoint.json` — a sibling
 * of `.gnomon/`, never inside it — so saving checkpoints can never perturb the
 * content-hashed surface (Rule 1). Writes are atomic (tmp + rename) so a power
 * loss or SIGKILL mid-run never leaves a half-written JSON file.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export const JOBS_STATE_DIR = ".gnomon-jobs";
export const JOB_CHECKPOINT_SCHEMA = "gnomon.checkpoint/1";

export type JobStatus = "running" | "paused" | "completed" | "failed" | "stopped";

export type PendingActionState = "in_flight" | "uncertain" | "reconciled";

export interface PendingAction {
  id: string;
  tool: string;
  target?: string;
  summary: string;
  mutating: boolean;
  startedAt: string;
  state: PendingActionState;
  reconciliationNote?: string;
}

export interface JobCheckpoint {
  schema: typeof JOB_CHECKPOINT_SCHEMA;
  id: string;
  goal: string;
  role: string;
  status: JobStatus;
  pid?: number;
  worktreePath?: string;
  branch?: string;
  logPath: string;
  surfaceHash?: string;
  maxHours: number;
  maxUsd?: number;
  issueUrl?: string;
  attempt: number;
  step: number;
  verifyStatus: "pending" | "passed" | "failed" | "skipped";
  lastVerifyOutput?: string;
  changedFiles: string[];
  milestones: string[];
  /** In-flight or uncertain actions tracked for reconcile-before-replay on resume. */
  pendingActions?: PendingAction[];
  createdAt: string;
  updatedAt: string;
}

export function newJobId(): string {
  const ts = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 12);
  return `${ts}-${randomBytes(3).toString("hex")}`;
}

export function jobDir(projectRoot: string, id: string): string {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw new Error(`invalid job id: "${id}"`);
  return join(projectRoot, JOBS_STATE_DIR, id);
}

export function jobCheckpointPath(projectRoot: string, id: string): string {
  return join(jobDir(projectRoot, id), "checkpoint.json");
}

/** Atomic write: writes to `.tmp` sibling and renames into place. */
export function writeJobCheckpoint(projectRoot: string, cp: JobCheckpoint): void {
  const dir = jobDir(projectRoot, cp.id);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "checkpoint.json");
  const tmp = `${target}.${process.pid}.tmp`;
  const payload = JSON.stringify({ ...cp, schema: JOB_CHECKPOINT_SCHEMA, updatedAt: new Date().toISOString() }, null, 2) + "\n";
  writeFileSync(tmp, payload, "utf-8");
  renameSync(tmp, target);
}

export function readJobCheckpoint(projectRoot: string, id: string): JobCheckpoint | null {
  const file = jobCheckpointPath(projectRoot, id);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<JobCheckpoint>;
    if (raw.schema !== JOB_CHECKPOINT_SCHEMA || !raw.id || !raw.goal) return null;
    return raw as JobCheckpoint;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid?: number): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Record an action as `in_flight` before executing it (pure). */
export function recordInFlightAction(
  cp: JobCheckpoint,
  action: Omit<PendingAction, "state" | "startedAt"> & { startedAt?: string }
): JobCheckpoint {
  const entry: PendingAction = {
    ...action,
    startedAt: action.startedAt ?? new Date().toISOString(),
    state: "in_flight",
  };
  return { ...cp, pendingActions: [...(cp.pendingActions ?? []), entry] };
}

/** Remove an action after it definitively completed (pure). */
export function completeInFlightAction(cp: JobCheckpoint, actionId: string): JobCheckpoint {
  const remaining = (cp.pendingActions ?? []).filter((a) => a.id !== actionId);
  return { ...cp, pendingActions: remaining };
}

/** Mark an interrupted action as reconciled after read-only inspection (pure). */
export function markActionReconciled(cp: JobCheckpoint, actionId: string, note: string): JobCheckpoint {
  const next = (cp.pendingActions ?? []).map((a) =>
    a.id === actionId ? { ...a, state: "reconciled" as const, reconciliationNote: note } : a
  );
  return { ...cp, pendingActions: next };
}

/** Mutating actions whose effect is unknown after an interruption. */
export function uncertainActions(cp: JobCheckpoint): PendingAction[] {
  return (cp.pendingActions ?? []).filter(
    (a) => a.mutating && (a.state === "uncertain" || a.state === "in_flight")
  );
}

/** Reconcile a checkpoint's stored `running` status against live OS PID liveness. */
export function reconcileJobCheckpoint(cp: JobCheckpoint): JobCheckpoint & { alive: boolean } {
  const alive = cp.status === "running" && isProcessAlive(cp.pid);
  if (cp.status === "running" && !alive) {
    const transitioned = cp.pendingActions?.map((a) =>
      a.state === "in_flight" ? { ...a, state: "uncertain" as const } : a
    );
    return {
      ...cp,
      status: "paused",
      ...(transitioned ? { pendingActions: transitioned } : {}),
      alive: false,
    };
  }
  return { ...cp, alive };
}

export function listJobCheckpoints(projectRoot: string): Array<JobCheckpoint & { alive: boolean }> {
  const root = join(projectRoot, JOBS_STATE_DIR);
  if (!existsSync(root)) return [];
  const out: Array<JobCheckpoint & { alive: boolean }> = [];
  for (const name of readdirSync(root)) {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(name)) continue;
    const cp = readJobCheckpoint(projectRoot, name);
    if (cp) out.push(reconcileJobCheckpoint(cp));
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Build a deterministic, failing-check-first continuation prompt from a saved
 * checkpoint and optional trailing log lines so `gnomon jobs resume <id>` can
 * pick up an interrupted 4–24h run without losing progress.
 */
export function formatResumePrompt(cp: JobCheckpoint, logTail = ""): string {
  const sections: string[] = [
    `RESUMING DURABLE JOB ${cp.id} (attempt ${cp.attempt + 1}, previous step ${cp.step})`,
    `Original goal:\n${cp.goal}`,
  ];
  const uncertain = uncertainActions(cp);
  if (uncertain.length > 0) {
    sections.push(
      `UNCERTAIN INTERRUPTED ACTIONS — RECONCILE BEFORE REPLAY:\n` +
        uncertain
          .map((a) => `- [${a.id}] ${a.tool}${a.target ? ` ${a.target}` : ""} — ${a.summary}`)
          .join("\n") +
        `\nDo NOT blindly replay these mutating actions. First run read-only inspection (\`git status\`, \`git diff\`, file read/hash, or status query) to verify whether each action already took effect; only act on what remains unfinished.`
    );
  }
  if (cp.lastVerifyOutput && cp.lastVerifyOutput.trim()) {
    sections.push(`Latest failing [verify] output (fix this first):\n${cp.lastVerifyOutput.trim().slice(0, 2400)}`);
  }
  if (cp.changedFiles.length > 0) {
    sections.push(`Changed files so far:\n${cp.changedFiles.map((f) => `- ${f}`).join("\n")}`);
  }
  if (cp.milestones.length > 0) {
    sections.push(`Completed milestones:\n${cp.milestones.map((m) => `- ${m}`).join("\n")}`);
  }
  if (logTail.trim()) {
    sections.push(`Recent run log tail:\n${logTail.trim().slice(-2000)}`);
  }
  sections.push("Continue from the current worktree state without repeating completed work. Run verification before finishing.");
  return sections.join("\n\n");
}
