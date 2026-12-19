/**
 * gnomon-core: Unified Agent Network & Fleet Monitor (`gnomon network`, `/network`,
 * `GET /api/network`).
 *
 * Aggregates live & recent execution state across every project on this host
 * (and optional peer hosts over Tailscale/LAN) without adding any cloud
 * dependency or altering any `.gnomon/` surface hash:
 *   - Durable 4-24h worktree jobs (`.gnomon-jobs/`)
 *   - Multi-agent team workers, harnesses & task boards (`.gnomon-team/`)
 *   - Recent local agent/subagent & external guarded harness runs (`.gnomon-audit/`)
 *   - Optional remote peer Gnomon nodes (`GET /api/network`)
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { arch, hostname, platform } from "node:os";
import { listJobCheckpoints } from "./checkpoint.js";
import { readTeamState, TEAM_STATE_DIR } from "./team_board.js";

export const NETWORK_SCHEMA = "gnomon.network/1";

export type NetworkNodeStatus = "online" | "offline";
export type AgentRunState = "active" | "waiting" | "blocked" | "idle" | "done";

export interface NetworkNode {
  id: string;
  host: string;
  platform: string;
  status: NetworkNodeStatus;
  url?: string;
  projects: number;
  activeAgents: number;
  runningJobs: number;
  teamWorkers: number;
  error?: string;
}

export interface NetworkJobEntry {
  node: string;
  project: string;
  projectRoot: string;
  id: string;
  status: string;
  alive: boolean;
  step: number;
  goal: string;
  worktreePath?: string;
  branch?: string;
  updatedAt: string;
}

export interface NetworkTeamWorkerEntry {
  node: string;
  project: string;
  projectRoot: string;
  board: string;
  name: string;
  harness: string;
  state: AgentRunState;
  activeTasks: string[];
  lastSeenAt: string;
}

export interface NetworkSessionEntry {
  node: string;
  project: string;
  projectRoot: string;
  trail: string;
  harness: string;
  role: string;
  model?: string;
  state: AgentRunState;
  subagents: string[];
  lastEventAt: string;
  events: number;
}

export interface NetworkSnapshot {
  schema: typeof NETWORK_SCHEMA;
  capturedAt: string;
  host: string;
  nodes: NetworkNode[];
  jobs: NetworkJobEntry[];
  teamWorkers: NetworkTeamWorkerEntry[];
  sessions: NetworkSessionEntry[];
  summary: {
    nodesOnline: number;
    nodesTotal: number;
    projectsScanned: number;
    runningJobs: number;
    totalJobs: number;
    teamWorkers: number;
    activeSessions: number;
    externalHarnesses: string[];
  };
}

const ACTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

function listTeamBoards(projectRoot: string): string[] {
  const dir = join(projectRoot, TEAM_STATE_DIR);
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((d) => existsSync(join(dir, d, "board.jsonl")))
      .sort();
  } catch {
    return [];
  }
}

function scanRecentAuditSessions(
  projectRoot: string,
  nodeName: string,
  nowMs: number,
  maxTrails = 4
): NetworkSessionEntry[] {
  const auditDir = join(projectRoot, ".gnomon-audit");
  if (!existsSync(auditDir)) return [];
  let files: Array<{ name: string; full: string; mtimeMs: number }> = [];
  try {
    files = readdirSync(auditDir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((name) => {
        const full = join(auditDir, name);
        try {
          return { name, full, mtimeMs: statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; full: string; mtimeMs: number } => x !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, maxTrails);
  } catch {
    return [];
  }

  const out: NetworkSessionEntry[] = [];
  const project = basename(projectRoot) || projectRoot;

  for (const f of files) {
    let raw = "";
    try {
      raw = readFileSync(f.full, "utf-8");
    } catch {
      continue;
    }
    const lines = raw.trim().split("\n").filter(Boolean);
    if (!lines.length) continue;

    let harness = "gnomon";
    let role = "default";
    let model: string | undefined;
    let sealed = false;
    let lastEventAt = new Date(f.mtimeMs).toISOString();
    const subagents = new Set<string>();

    // Inspect head + tail lines for speed even on long trails
    const sample = lines.length > 80 ? [...lines.slice(0, 15), ...lines.slice(-65)] : lines;
    for (const line of sample) {
      let rec: Record<string, unknown>;
      try {
        rec = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof rec.ts === "string") lastEventAt = rec.ts;
      else if (typeof rec.timestamp === "string") lastEventAt = rec.timestamp;
      if (typeof rec.harness === "string" && rec.harness) harness = rec.harness;
      if (typeof rec.agent === "string" && rec.agent && harness === "gnomon" && rec.agent !== "gnomon") {
        harness = rec.agent;
      }
      if (typeof rec.role === "string" && rec.role) role = rec.role;
      if (typeof rec.model === "string" && rec.model) model = rec.model;
      if (rec.event === "session_end" || rec.event === "seal") sealed = true;
      if (rec.tool === "task" && typeof rec.subrole === "string") subagents.add(rec.subrole);
      if (rec.event === "subagent_start" && typeof rec.role === "string") subagents.add(rec.role);
    }

    const recent = nowMs - f.mtimeMs <= ACTIVE_WINDOW_MS;
    const state: AgentRunState = !sealed && recent ? "active" : sealed ? "done" : "idle";

    out.push({
      node: nodeName,
      project,
      projectRoot,
      trail: f.name,
      harness,
      role,
      ...(model ? { model } : {}),
      state,
      subagents: Array.from(subagents).sort(),
      lastEventAt,
      events: lines.length,
    });
  }
  return out;
}

export interface CollectNetworkOptions {
  /** Project directories to scan on this host (deduplicated). */
  projectRoots: string[];
  /** Override host label (defaults to os.hostname()). */
  host?: string;
  /** Override current clock for deterministic tests. */
  nowMs?: number;
}

export function collectLocalNetworkSnapshot(opts: CollectNetworkOptions): NetworkSnapshot {
  const hostName = opts.host || hostname();
  const nowMs = opts.nowMs ?? Date.now();
  const roots = Array.from(new Set(opts.projectRoots.map((p) => resolve(p)))).filter((p) =>
    existsSync(p)
  );

  const jobs: NetworkJobEntry[] = [];
  const teamWorkers: NetworkTeamWorkerEntry[] = [];
  const sessions: NetworkSessionEntry[] = [];

  for (const root of roots) {
    const project = basename(root) || root;

    // 1. Durable 4-24h worktree jobs
    for (const cp of listJobCheckpoints(root)) {
      jobs.push({
        node: hostName,
        project,
        projectRoot: root,
        id: cp.id,
        status: cp.status,
        alive: cp.alive,
        step: cp.step,
        goal: cp.goal,
        ...(cp.worktreePath ? { worktreePath: cp.worktreePath } : {}),
        ...(cp.branch ? { branch: cp.branch } : {}),
        updatedAt: cp.updatedAt,
      });
    }

    // 2. Multi-agent team boards & workers
    for (const board of listTeamBoards(root)) {
      const st = readTeamState(root, board);
      const blockedByWorker = new Set(
        st.tasks.filter((t) => t.status === "blocked" && t.assignee).map((t) => t.assignee!)
      );
      for (const w of st.workers) {
        const seenMs = Date.parse(w.lastSeenAt);
        const recent = Number.isFinite(seenMs) && nowMs - seenMs <= ACTIVE_WINDOW_MS;
        const state: AgentRunState = blockedByWorker.has(w.name)
          ? "blocked"
          : w.activeTasks.length > 0 && recent
            ? "active"
            : w.activeTasks.length > 0
              ? "waiting"
              : "idle";
        teamWorkers.push({
          node: hostName,
          project,
          projectRoot: root,
          board,
          name: w.name,
          harness: w.harness,
          state,
          activeTasks: [...w.activeTasks],
          lastSeenAt: w.lastSeenAt,
        });
      }
    }

    // 3. Recent audit sessions / subagents / external guarded harnesses
    sessions.push(...scanRecentAuditSessions(root, hostName, nowMs));
  }

  const runningJobs = jobs.filter((j) => j.alive || j.status === "running").length;
  const activeSessions = sessions.filter((s) => s.state === "active").length;
  const extSet = new Set<string>();
  const isExternalHarness = (h?: string) => !!h && !h.toLowerCase().startsWith("gnomon");
  for (const w of teamWorkers) if (isExternalHarness(w.harness)) extSet.add(w.harness);
  for (const s of sessions) if (isExternalHarness(s.harness)) extSet.add(s.harness);

  const localNode: NetworkNode = {
    id: hostName,
    host: hostName,
    platform: `${platform()}/${arch()}`,
    status: "online",
    projects: roots.length,
    activeAgents: activeSessions + teamWorkers.filter((w) => w.state === "active").length,
    runningJobs,
    teamWorkers: teamWorkers.length,
  };

  return {
    schema: NETWORK_SCHEMA,
    capturedAt: new Date(nowMs).toISOString(),
    host: hostName,
    nodes: [localNode],
    jobs,
    teamWorkers,
    sessions,
    summary: {
      nodesOnline: 1,
      nodesTotal: 1,
      projectsScanned: roots.length,
      runningJobs,
      totalJobs: jobs.length,
      teamWorkers: teamWorkers.length,
      activeSessions,
      externalHarnesses: Array.from(extSet).sort(),
    },
  };
}

/** Merge remote peer snapshots (from `GET /api/network` on Tailscale/LAN boxes). */
export function mergeNetworkSnapshots(
  local: NetworkSnapshot,
  peers: Array<{ url: string; snapshot?: NetworkSnapshot; error?: string }>
): NetworkSnapshot {
  const nodes: NetworkNode[] = [...local.nodes];
  const jobs: NetworkJobEntry[] = [...local.jobs];
  const teamWorkers: NetworkTeamWorkerEntry[] = [...local.teamWorkers];
  const sessions: NetworkSessionEntry[] = [...local.sessions];
  const extSet = new Set(local.summary.externalHarnesses);

  let projectsScanned = local.summary.projectsScanned;

  for (const p of peers) {
    if (p.snapshot && p.snapshot.schema === NETWORK_SCHEMA) {
      for (const n of p.snapshot.nodes) nodes.push({ ...n, url: p.url });
      jobs.push(...p.snapshot.jobs);
      teamWorkers.push(...p.snapshot.teamWorkers);
      sessions.push(...p.snapshot.sessions);
      projectsScanned += p.snapshot.summary.projectsScanned;
      for (const h of p.snapshot.summary.externalHarnesses) extSet.add(h);
    } else {
      let hostLabel = p.url;
      try {
        hostLabel = new URL(p.url).host;
      } catch {}
      nodes.push({
        id: hostLabel,
        host: hostLabel,
        platform: "remote",
        status: "offline",
        url: p.url,
        projects: 0,
        activeAgents: 0,
        runningJobs: 0,
        teamWorkers: 0,
        error: p.error || "unreachable",
      });
    }
  }

  return {
    schema: NETWORK_SCHEMA,
    capturedAt: local.capturedAt,
    host: local.host,
    nodes,
    jobs,
    teamWorkers,
    sessions,
    summary: {
      nodesOnline: nodes.filter((n) => n.status === "online").length,
      nodesTotal: nodes.length,
      projectsScanned,
      runningJobs: jobs.filter((j) => j.alive || j.status === "running").length,
      totalJobs: jobs.length,
      teamWorkers: teamWorkers.length,
      activeSessions: sessions.filter((s) => s.state === "active").length,
      externalHarnesses: Array.from(extSet).sort(),
    },
  };
}

/** Strict SSRF-safe validation for remote peer node URLs (`GET <peer>/api/network`). */
export function isAllowedPeerUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h === "::" ||
      h === "metadata.google.internal" ||
      h === "metadata.goog" ||
      h.startsWith("127.") ||
      h.startsWith("169.254.") ||
      h.startsWith("fe80:") ||
      h.startsWith("fd00:ec2::") ||
      h.startsWith("::ffff:169.254.") ||
      h.startsWith("::ffff:127.")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const MAX_PEER_RESPONSE_BYTES = 512 * 1024;

/** Poll remote peer nodes (`GET <peer>/api/network`) in parallel with a tight timeout. */
export async function fetchPeerNetworkSnapshots(
  peerUrls: string[],
  timeoutMs = 2500
): Promise<Array<{ url: string; snapshot?: NetworkSnapshot; error?: string }>> {
  return Promise.all(
    peerUrls.map(async (raw) => {
      const base = raw.trim().replace(/\/+$/, "");
      if (!isAllowedPeerUrl(base)) {
        return { url: base, error: "disallowed peer URL (must be https:// to a non-metadata, non-loopback host)" };
      }
      const endpoint = base.endsWith("/api/network") ? base : `${base}/api/network`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(endpoint, { signal: ctrl.signal, redirect: "error" });
        clearTimeout(timer);
        if (!res.ok) return { url: base, error: `HTTP ${res.status}` };
        const text = await res.text();
        if (text.length > MAX_PEER_RESPONSE_BYTES) {
          return { url: base, error: "peer response exceeded 512 KB cap" };
        }
        const snap = JSON.parse(text) as NetworkSnapshot;
        return { url: base, snapshot: snap };
      } catch (err) {
        clearTimeout(timer);
        return { url: base, error: err instanceof Error ? err.message : String(err) };
      }
    })
  );
}

/** Human-readable Herdr-style terminal table for `gnomon network` and `/network`. */
export function formatNetworkTable(snap: NetworkSnapshot): string {
  const s = snap.summary;
  const lines: string[] = [];
  lines.push(
    `Gnomon Agent Network · ${s.nodesOnline}/${s.nodesTotal} nodes online · ${s.projectsScanned} project(s) · ` +
      `${s.activeSessions} active session(s) · ${s.runningJobs}/${s.totalJobs} durable job(s) · ${s.teamWorkers} team worker(s)`
  );
  if (s.externalHarnesses.length) {
    lines.push(`  External harnesses observed: ${s.externalHarnesses.join(", ")}`);
  }

  lines.push("");
  lines.push("Nodes:");
  for (const n of snap.nodes) {
    const tag = n.status === "online" ? "ONLINE " : "OFFLINE";
    lines.push(
      `  [${tag}] ${n.host.padEnd(22)} ${n.platform.padEnd(14)} projects:${n.projects}  active:${n.activeAgents}  jobs:${n.runningJobs}  workers:${n.teamWorkers}` +
        (n.error ? `  (${n.error})` : "")
    );
  }

  if (snap.jobs.length) {
    lines.push("");
    lines.push("Durable Worktree Jobs (.gnomon-jobs/):");
    for (const j of snap.jobs) {
      lines.push(
        `  ${j.node.padEnd(14)} ${j.project.padEnd(16)} ${j.id.padEnd(14)} ${(j.alive ? "RUNNING" : j.status.toUpperCase()).padEnd(9)} step:${String(j.step).padEnd(3)} ${j.goal.slice(0, 56)}`
      );
    }
  }

  if (snap.teamWorkers.length) {
    lines.push("");
    lines.push("Multi-Agent Team Workers (.gnomon-team/):");
    for (const w of snap.teamWorkers) {
      lines.push(
        `  ${w.node.padEnd(14)} ${w.project.padEnd(16)} ${w.name.padEnd(14)} [${w.harness.padEnd(11)}] ${w.state.padEnd(8)} tasks:${w.activeTasks.join(",") || "none"}`
      );
    }
  }

  if (snap.sessions.length) {
    lines.push("");
    lines.push("Recent Agent & Subagent Runs (.gnomon-audit/):");
    for (const r of snap.sessions.slice(0, 12)) {
      const subs = r.subagents.length ? ` subagents:[${r.subagents.join(",")}]` : "";
      lines.push(
        `  ${r.node.padEnd(14)} ${r.project.padEnd(16)} ${r.role.padEnd(12)} [${r.harness.padEnd(11)}] ${r.state.padEnd(7)} ${r.events} ev${subs}`
      );
    }
  } else if (!snap.jobs.length && !snap.teamWorkers.length) {
    lines.push("");
    lines.push("  No active agents, jobs, or team workers found yet.");
    lines.push("  Start one: gnomon launch · gnomon jobs start \"...\" · gnomon team post \"...\"");
  }

  return lines.join("\n");
}
