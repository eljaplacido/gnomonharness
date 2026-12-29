/**
 * gnomon-core: dynamic multi-agent team board, peer mailbox, and cross-harness
 * handoff packets (`gnomon team`, `gnomon mcp serve`).
 *
 * State lives in an append-only JSONL event log under `.gnomon-team/<board>/board.jsonl`
 * (a sibling of `.gnomon/`, never inside it — preserving Rule 1's surface hash).
 * Any harness (gnomon, claude-code, opencode, codex, cursor, goose, hermes,
 * antigravity, copilot) can share tasks, messages, and handoffs through the CLI
 * or the unified `gnomon mcp serve` MCP server.
 */

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

export const TEAM_STATE_DIR = ".gnomon-team";
export const TEAM_BOARD_SCHEMA = "gnomon.team/1";
export const HANDOFF_SCHEMA = "gnomon.handoff/1";

export type TeamTaskStatus = "open" | "claimed" | "blocked" | "done";

export interface TeamTask {
  id: string;
  title: string;
  detail?: string;
  files: string[];
  status: TeamTaskStatus;
  author: string;
  authorHarness: string;
  assignee?: string;
  assigneeHarness?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMessage {
  seq: number;
  from: string;
  harness: string;
  to: string; // worker name or "all"
  body: string;
  at: string;
}

export interface TeamWorker {
  name: string;
  harness: string;
  lastSeenAt: string;
  activeTasks: string[];
}

export interface TeamState {
  schema: typeof TEAM_BOARD_SCHEMA;
  board: string;
  tasks: TeamTask[];
  messages: TeamMessage[];
  workers: TeamWorker[];
}

type TeamEvent =
  | { kind: "task_post"; id: string; title: string; detail?: string; files: string[]; author: string; harness: string; at: string }
  | { kind: "task_claim"; id: string; worker: string; harness: string; at: string }
  | { kind: "task_update"; id: string; status: TeamTaskStatus; worker: string; harness: string; note?: string; at: string }
  | { kind: "message"; from: string; harness: string; to: string; body: string; at: string };

function safeBoardName(board: string): string {
  const b = (board || "default").trim();
  if (!/^[A-Za-z0-9_-]{1,48}$/.test(b)) throw new Error(`invalid team board name "${board}"`);
  return b;
}

function boardDir(projectRoot: string, board = "default"): string {
  return join(projectRoot, TEAM_STATE_DIR, safeBoardName(board));
}

export function teamBoardFile(projectRoot: string, board = "default"): string {
  return join(boardDir(projectRoot, board), "board.jsonl");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Serialize mutations across concurrent CLI/MCP/worker processes via an atomic
 * exclusive lockfile (`O_CREAT | O_EXCL` -> `openSync(lockPath, "wx")`).
 * Stale locks (older than 15s or owned by a dead PID) are evicted cleanly.
 */
function withBoardLock<T>(projectRoot: string, board: string, fn: () => T): T {
  const dir = boardDir(projectRoot, board);
  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, "board.lock");
  const deadline = Date.now() + 5_000;
  let fd: number | null = null;
  while (fd === null) {
    try {
      fd = openSync(lockPath, "wx");
      writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      closeSync(fd);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      let stale = false;
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > 15_000) {
          stale = true;
        } else {
          const raw = readFileSync(lockPath, "utf-8");
          const parsed = JSON.parse(raw) as { pid?: number; at?: number };
          if (typeof parsed.at === "number" && Date.now() - parsed.at > 15_000) stale = true;
          else if (typeof parsed.pid === "number" && !isPidAlive(parsed.pid)) stale = true;
        }
      } catch {
        stale = false;
      }
      if (stale) {
        try { unlinkSync(lockPath); } catch { /* another waiter evicted it */ }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`timed out waiting for team board lock (${lockPath})`);
      }
      sleepSync(8);
    }
  }
  try {
    return fn();
  } finally {
    try { unlinkSync(lockPath); } catch { /* already cleaned */ }
  }
}

function appendEvent(projectRoot: string, board: string, ev: TeamEvent): void {
  const file = teamBoardFile(projectRoot, board);
  mkdirSync(boardDir(projectRoot, board), { recursive: true });
  appendFileSync(file, JSON.stringify(ev) + "\n", "utf-8");
}

/** Deterministically fold the append-only event log into live tasks, messages, and workers. */
export function readTeamState(projectRoot: string, board = "default"): TeamState {
  const b = safeBoardName(board);
  const file = teamBoardFile(projectRoot, b);
  const taskMap = new Map<string, TeamTask>();
  const messages: TeamMessage[] = [];
  const workerMap = new Map<string, { harness: string; lastSeenAt: string }>();

  if (existsSync(file)) {
    const lines = readFileSync(file, "utf-8").split("\n").filter((l) => l.trim().length > 0);
    for (const line of lines) {
      let ev: TeamEvent;
      try {
        ev = JSON.parse(line) as TeamEvent;
      } catch {
        continue;
      }
      if (ev.kind === "task_post") {
        taskMap.set(ev.id, {
          id: ev.id,
          title: ev.title,
          detail: ev.detail,
          files: ev.files ?? [],
          status: "open",
          author: ev.author,
          authorHarness: ev.harness,
          createdAt: ev.at,
          updatedAt: ev.at,
        });
        workerMap.set(ev.author, { harness: ev.harness, lastSeenAt: ev.at });
      } else if (ev.kind === "task_claim") {
        const t = taskMap.get(ev.id);
        if (t && t.status === "open") {
          t.status = "claimed";
          t.assignee = ev.worker;
          t.assigneeHarness = ev.harness;
          t.updatedAt = ev.at;
        }
        workerMap.set(ev.worker, { harness: ev.harness, lastSeenAt: ev.at });
      } else if (ev.kind === "task_update") {
        const t = taskMap.get(ev.id);
        if (t) {
          t.status = ev.status;
          if (ev.status === "open") {
            delete t.assignee;
            delete t.assigneeHarness;
          }
          if (ev.note !== undefined) t.note = ev.note;
          t.updatedAt = ev.at;
        }
        workerMap.set(ev.worker, { harness: ev.harness, lastSeenAt: ev.at });
      } else if (ev.kind === "message") {
        messages.push({
          seq: messages.length + 1,
          from: ev.from,
          harness: ev.harness,
          to: ev.to,
          body: ev.body,
          at: ev.at,
        });
        workerMap.set(ev.from, { harness: ev.harness, lastSeenAt: ev.at });
      }
    }
  }

  const tasks = [...taskMap.values()];
  const workers: TeamWorker[] = [...workerMap.entries()].map(([name, info]) => ({
    name,
    harness: info.harness,
    lastSeenAt: info.lastSeenAt,
    activeTasks: tasks.filter((t) => t.assignee === name && (t.status === "claimed" || t.status === "blocked")).map((t) => t.id),
  }));

  return { schema: TEAM_BOARD_SCHEMA, board: b, tasks, messages, workers };
}

export function postTeamTask(
  projectRoot: string,
  board: string,
  input: { title: string; detail?: string; files?: string[]; author?: string; harness?: string }
): TeamTask {
  const title = input.title.trim();
  if (!title) throw new Error("task title cannot be empty");
  return withBoardLock(projectRoot, board, () => {
    const cur = readTeamState(projectRoot, board);
    const id = `t-${String(cur.tasks.length + 1).padStart(3, "0")}`;
    const at = new Date().toISOString();
    const ev: TeamEvent = {
      kind: "task_post",
      id,
      title,
      detail: input.detail?.trim() || undefined,
      files: input.files ?? [],
      author: input.author?.trim() || "coordinator",
      harness: input.harness?.trim() || "gnomon",
      at,
    };
    appendEvent(projectRoot, board, ev);
    return readTeamState(projectRoot, board).tasks.find((t) => t.id === id)!;
  });
}

export function claimTeamTask(
  projectRoot: string,
  board: string,
  taskId: string,
  worker: string,
  harness = "gnomon"
): { ok: true; task: TeamTask } | { ok: false; error: string } {
  const w = worker.trim() || "worker";
  const h = harness.trim() || "gnomon";
  return withBoardLock(projectRoot, board, () => {
    const cur = readTeamState(projectRoot, board);
    const found = cur.tasks.find((t) => t.id === taskId);
    if (!found) return { ok: false, error: `task "${taskId}" not found` };
    if (found.status !== "open") {
      return { ok: false, error: `task "${taskId}" is already ${found.status}${found.assignee ? ` by ${found.assignee}` : ""}` };
    }
    appendEvent(projectRoot, board, {
      kind: "task_claim",
      id: taskId,
      worker: w,
      harness: h,
      at: new Date().toISOString(),
    });
    const after = readTeamState(projectRoot, board).tasks.find((t) => t.id === taskId)!;
    if (after.assignee !== w || after.assigneeHarness !== h) {
      return { ok: false, error: `task "${taskId}" was claimed concurrently by ${after.assignee ?? "another worker"}` };
    }
    return { ok: true, task: after };
  });
}

export function updateTeamTask(
  projectRoot: string,
  board: string,
  taskId: string,
  status: TeamTaskStatus,
  worker: string,
  harness = "gnomon",
  note?: string
): { ok: true; task: TeamTask } | { ok: false; error: string } {
  return withBoardLock(projectRoot, board, () => {
    const cur = readTeamState(projectRoot, board);
    if (!cur.tasks.some((t) => t.id === taskId)) return { ok: false, error: `task "${taskId}" not found` };
    appendEvent(projectRoot, board, {
      kind: "task_update",
      id: taskId,
      status,
      worker: worker.trim() || "worker",
      harness: harness.trim() || "gnomon",
      note: note?.trim() || undefined,
      at: new Date().toISOString(),
    });
    return { ok: true, task: readTeamState(projectRoot, board).tasks.find((t) => t.id === taskId)! };
  });
}

export function postTeamMessage(
  projectRoot: string,
  board: string,
  input: { from: string; harness?: string; to?: string; body: string }
): TeamMessage {
  const body = input.body.trim();
  if (!body) throw new Error("message body cannot be empty");
  const at = new Date().toISOString();
  appendEvent(projectRoot, board, {
    kind: "message",
    from: input.from.trim() || "coordinator",
    harness: input.harness?.trim() || "gnomon",
    to: input.to?.trim() || "all",
    body,
    at,
  });
  const state = readTeamState(projectRoot, board);
  return state.messages[state.messages.length - 1]!;
}

export interface CrossHarnessHandoff {
  schema: typeof HANDOFF_SCHEMA;
  generatedAt: string;
  board: string;
  failingCheck?: string;
  openTasks: TeamTask[];
  activeTasks: TeamTask[];
  completedTasks: TeamTask[];
  recentMessages: TeamMessage[];
  workers: TeamWorker[];
  markdown: string;
}

/**
 * Build a portable failing-check-first handoff packet so a session started in
 * Claude Code, OpenCode, Codex, Goose, or Gnomon can hand off cleanly to any
 * other harness with zero context loss.
 */
export function buildCrossHarnessHandoff(
  projectRoot: string,
  board = "default",
  failingCheck?: string
): CrossHarnessHandoff {
  const state = readTeamState(projectRoot, board);
  const openTasks = state.tasks.filter((t) => t.status === "open");
  const activeTasks = state.tasks.filter((t) => t.status === "claimed" || t.status === "blocked");
  const completedTasks = state.tasks.filter((t) => t.status === "done");
  const recentMessages = state.messages.slice(-12);

  const md: string[] = [`# Gnomon Cross-Harness Handoff (board: ${state.board})`];
  if (failingCheck?.trim()) {
    md.push(`## Failing Check (Priority 1)\n\`\`\`\n${failingCheck.trim().slice(0, 2400)}\n\`\`\``);
  }
  if (activeTasks.length) {
    md.push("## Active / Blocked Tasks\n" + activeTasks.map((t) => `- [${t.status}] ${t.id} (${t.assignee ?? "unassigned"} / ${t.assigneeHarness ?? "?"}): ${t.title}${t.note ? ` — ${t.note}` : ""}`).join("\n"));
  }
  if (openTasks.length) {
    md.push("## Open Tasks\n" + openTasks.map((t) => `- [open] ${t.id}: ${t.title}${t.files.length ? ` (${t.files.join(", ")})` : ""}`).join("\n"));
  }
  if (completedTasks.length) {
    md.push("## Completed\n" + completedTasks.map((t) => `- [done] ${t.id}: ${t.title}`).join("\n"));
  }
  if (recentMessages.length) {
    md.push("## Recent Teammate Messages\n" + recentMessages.map((m) => `- **${m.from}** (${m.harness}) -> ${m.to}: ${m.body}`).join("\n"));
  }

  return {
    schema: HANDOFF_SCHEMA,
    generatedAt: new Date().toISOString(),
    board: state.board,
    failingCheck: failingCheck?.trim() || undefined,
    openTasks,
    activeTasks,
    completedTasks,
    recentMessages,
    workers: state.workers,
    markdown: md.join("\n\n") + "\n",
  };
}
