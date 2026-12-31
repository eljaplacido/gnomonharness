/**
 * gnomon-cli: what `gnomon dashboard` shows, read off what gnomon already records.
 *
 * Every function here is a READ. Nothing in this file writes a file, spawns a
 * model, or keeps a record of its own: the projects list is this project plus
 * the roots in the trust store (trust.ts), the sessions are the audit trails
 * (audit.ts) and snapshots (session_store.ts), the surface is
 * `recomputeManifest`, the trust state is `evaluateTrust`, and a refusal's rule
 * is `classifyRefusal`, the same reading `gnomon skill mine` uses. The one
 * subprocess is `git status -- .gnomon`, which reads.
 *
 * Record text a turn carried under `record = "full"` (prompts, model output,
 * tool arguments and results) is never returned: the dashboard shows the
 * metadata a `metadata` trail holds, so the page is the same whichever setting
 * wrote the trail.
 *
 * No composite verdict anywhere (Rule 4). Buckets, stop reasons and check
 * exits are counted as recorded and shown side by side; nothing is folded into
 * a score. A token count the backend did not report is "unmetered", never 0,
 * and spend is "not recorded" because no gnomon record carries a price.
 */

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadConfig,
  recomputeManifest,
  resolveAudit,
  resolveSessionStore,
  listSessions,
  evaluateTrust,
  loadTrust,
  harnessBuild,
  isLocalEndpoint,
  listEndpoints,
  resolveEndpoint,
  endpointClass,
  classifyRefusal,
  verifyTrail,
  resolveVerify,
  routeRole,
  listRoles,
  GUARD_RULES,
  listItems as listInboxItems,
  INBOX_DIR,
  listProposals,
  listImproveRuns,
  proposalPaths,
  sha256Hex,
  PROPOSALS_DIR,
  INBOX_TARGETS,
  type GnomonConfig,
  type AuditRecord,
  safeGit,
  escapesBase,
} from "gnomon-core";

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export interface DashboardProject {
  /** sha256 of the root, 12 hex. The browser names a project by this, never by a path. */
  id: string;
  root: string;
  name: string;
  /** "here": the cwd or --dir. "trust": a root in this machine's trust store. "external": an out-of-tree surface (`gnomon init --external`). */
  source: "here" | "trust" | "external";
  exists: boolean;
  hasSurface: boolean;
}

const idOf = (root: string): string => createHash("sha256").update(root).digest("hex").slice(0, 12);

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** The project a `.gnomon/` above `start` governs, the way resolveGnomonDir walks. */
export function projectRootAbove(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, ".gnomon"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The projects the dashboard can show. Nothing new is tracked to build it:
 * the project here, then every root this machine's user trusted a surface in.
 * A project nobody trusted and that is not here is not on this list, and the
 * docs say so rather than add a registry.
 */
/** A project for `root`, appended to the live list when it is not there yet (init names a directory). */
export function ensureProject(projects: DashboardProject[], root: string): DashboardProject {
  const r = real(root);
  const found = projects.find((p) => p.root === r);
  if (found) {
    found.hasSurface = hasAnySurface(r);
    return found;
  }
  const p: DashboardProject = { id: idOf(r), root: r, name: basename(r) || r, source: "here", exists: existsSync(r), hasSurface: hasAnySurface(r) };
  projects.push(p);
  return p;
}

export function knownProjects(opts: { cwd: string; dir?: string; trustPath?: string }): DashboardProject[] {
  const out: DashboardProject[] = [];
  const add = (root: string, source: DashboardProject["source"]): void => {
    const r = real(root);
    if (out.some((p) => p.root === r)) return;
    out.push({
      id: idOf(r),
      root: r,
      name: basename(r) || r,
      source,
      exists: existsSync(r),
      hasSurface: hasAnySurface(r),
    });
  };
  if (opts.dir) add(resolve(opts.dir), "here");
  else {
    const here = projectRootAbove(opts.cwd);
    if (here) add(here, "here");
  }
  for (const e of loadTrust(opts.trustPath).entries) add(e.root, "trust");
  // Projects initialised with `gnomon init --external` already write a WORKDIR
  // marker alongside `.gnomon/` in `<XDG_STATE_HOME>/gnomon/workdirs/<hash>`.
  const workdirsBase = workdirsStateBase();
  if (existsSync(workdirsBase)) {
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(workdirsBase, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const slot = join(workdirsBase, e.name);
      if (!existsSync(join(slot, ".gnomon"))) continue;
      const marker = join(slot, "WORKDIR");
      if (!existsSync(marker)) continue;
      try {
        const target = readFileSync(marker, "utf-8").trim();
        if (target && existsSync(target) && statSync(target).isDirectory()) {
          add(target, "external");
        }
      } catch {
        // ignore unreadable marker
      }
    }
  }
  return out;
}

export function configOf(p: DashboardProject): GnomonConfig {
  return loadConfig(p.root);
}

// ---------------------------------------------------------------------------
// Trails, read once per (path, size, mtime)
// ---------------------------------------------------------------------------

export type Locality = "local" | "cloud" | "unknown";

export interface TurnFact {
  trail: string;
  seq: number;
  ts: string;
  role: string;
  model: string;
  endpoint: string;
  locality: Locality;
  bucket: string;
  code: number | null;
  stop_reason: string;
  duration_ms: number | null;
  /** Backend-reported. Null when the backend reported nothing: unmetered, not zero. */
  tokens_in: number | null;
  tokens_out: number | null;
  tool_steps: number | null;
}

export interface RefusalFact {
  trail: string;
  seq: number;
  ts: string;
  role: string;
  tool: string;
  target: string;
  /** A published rule (GUARD_RULES), or null when the record names none. */
  rule: string | null;
  summary: string;
  source: "tool_call" | "guard";
  /** guard records only: deny or ask */
  decision?: string;
}

export interface CheckFact {
  trail: string;
  seq: number;
  ts: string;
  base: string;
  head: string;
  base_given: string;
  role: string;
  exit: number | null;
  checks: Array<{ id: string; status: string; reason?: string }>;
  surface_hash: string;
}

export interface EngineHudSummary {
  calls: number;
  mean_decode_tps: number | null;
  mean_cache_hit: number | null;
  max_kv_pct: number | null;
  max_queue_depth: number | null;
  total_prompt_Lt: number;
  uncached_prefill_Ut: number;
  escalations: number;
  queue_bursts: number;
}

export interface ToolStepMeta {
  tool: string;
  target: string;
  bucket: string;
  seq: number;
}

export interface TrailSummary {
  name: string;
  /** session_start.mode; an interactive prompt session records none */
  mode: string;
  started: string | null;
  ended: string | null;
  records: number;
  /** Lines that are not JSON. Reported, never skipped in silence. */
  unreadable: number;
  last_kind: string | null;
  harness: string | null;
  surface_hash: string | null;
  role: string | null;
  kinds: Record<string, number>;
  tool_calls: number;
  tool_steps_meta: ToolStepMeta[];
  turns: TurnFact[];
  refusals: RefusalFact[];
  guard_allowed: number;
  approvals: { approved: number; declined: number };
  checks: CheckFact[];
  engine_hud?: EngineHudSummary;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const clip = (s: string, n = 240): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function readRecords(path: string): { records: AuditRecord[]; unreadable: number } {
  const records: AuditRecord[] = [];
  let unreadable = 0;
  let text = "";
  try {
    text = readFileSync(path, "utf-8");
  } catch {
    return { records, unreadable: 1 };
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as AuditRecord;
      if (r && typeof r === "object") records.push(r);
      else unreadable++;
    } catch {
      unreadable++;
    }
  }
  return { records, unreadable };
}

function turnOf(trail: string, r: AuditRecord): TurnFact {
  const usage = (r.usage ?? {}) as { input?: unknown; output?: unknown };
  const url = str(r.endpoint_url);
  return {
    trail,
    seq: r.seq,
    ts: r.ts,
    role: str(r.role),
    model: str(r.model),
    endpoint: str(r.endpoint),
    locality: url ? (isLocalEndpoint(url) ? "local" : "cloud") : "unknown",
    bucket: str(r.bucket),
    code: num(r.code),
    stop_reason: str(r.stop_reason),
    duration_ms: num(r.duration_ms),
    tokens_in: num(usage.input) ?? num(r.tokens_in),
    tokens_out: num(usage.output) ?? num(r.tokens_out),
    tool_steps: num(r.tool_steps),
  };
}

export function summarizeTrail(name: string, records: AuditRecord[], unreadable: number): TrailSummary {
  const s: TrailSummary = {
    name,
    mode: "prompt",
    started: null,
    ended: null,
    records: records.length + unreadable,
    unreadable,
    last_kind: null,
    harness: null,
    surface_hash: null,
    role: null,
    kinds: {},
    tool_calls: 0,
    tool_steps_meta: [],
    turns: [],
    refusals: [],
    guard_allowed: 0,
    approvals: { approved: 0, declined: 0 },
    checks: [],
  };
  for (const r of records) {
    const kind = str(r.kind);
    s.kinds[kind] = (s.kinds[kind] ?? 0) + 1;
    s.last_kind = kind;
    if (typeof r.ts === "string") {
      if (!s.started) s.started = r.ts;
      s.ended = r.ts;
    }
    if (kind === "session_start") {
      if (typeof r.mode === "string") s.mode = r.mode;
      s.harness = str(r.harness) || s.harness;
      s.surface_hash = str(r.surface_hash) || s.surface_hash;
      s.role = str(r.role) || s.role;
    } else if (kind === "turn") {
      s.turns.push(turnOf(name, r));
    } else if (kind === "tool_call") {
      s.tool_calls++;
      s.tool_steps_meta.push({
        tool: str(r.tool).toLowerCase(),
        target: clip(str(r.target)),
        bucket: str(r.bucket).toLowerCase(),
        seq: r.seq,
      });
      if (r.bucket === "refusal") {
        const c = classifyRefusal(r);
        s.refusals.push({
          trail: name,
          seq: r.seq,
          ts: r.ts,
          role: str(r.role),
          tool: str(r.tool),
          target: clip(str(r.target)),
          rule: c?.rule ?? null,
          summary: clip(str(r.summary)),
          source: "tool_call",
        });
      }
    } else if (kind === "guard") {
      const decision = str(r.decision);
      if (decision === "allow") s.guard_allowed++;
      else
        s.refusals.push({
          trail: name,
          seq: r.seq,
          ts: r.ts,
          role: str(r.role),
          tool: str(r.tool),
          target: clip(str(r.target)),
          rule: typeof r.rule === "string" ? r.rule : null,
          summary: `${decision}${r.pattern ? ` (${str(r.pattern)})` : ""}`,
          source: "guard",
          decision,
        });
    } else if (kind === "approval") {
      if (r.decision === "approved") s.approvals.approved++;
      else if (r.decision === "declined") s.approvals.declined++;
    } else if (kind === "check") {
      const checks = Array.isArray(r.checks)
        ? (r.checks as Array<Record<string, unknown>>).map((c) => ({
            id: str(c.id),
            status: str(c.status),
            ...(typeof c.reason === "string" ? { reason: clip(c.reason, 160) } : {}),
          }))
        : [];
      s.checks.push({
        trail: name,
        seq: r.seq,
        ts: r.ts,
        base: str(r.base),
        head: str(r.head),
        base_given: str(r.base_given),
        role: str(r.role),
        exit: num(r.exit),
        checks,
        surface_hash: str(r.surface_hash),
      });
    }
  }
  let teleCalls = 0;
  let tpsSum = 0, tpsN = 0;
  let hitSum = 0, hitN = 0;
  let maxKv: number | null = null;
  let maxQd: number | null = null;
  let totalLt = 0, totalUt = 0;
  let escalations = 0, queueBursts = 0;
  const readNum = (obj: Record<string, unknown>, keys: string[]): number | null => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string") {
        const parsed = Number(v.trim().replace(/%$/, ""));
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return null;
  };
  for (const r of records) {
    if (r.kind === "escalation") {
      if (r.mode === "burst") queueBursts++;
      else escalations++;
    } else if (r.kind === "model_call" && r.engine_telemetry && typeof r.engine_telemetry === "object") {
      teleCalls++;
      const t = r.engine_telemetry as Record<string, unknown>;
      const tps = readNum(t, ["augur_telemetry.decode_tps", "engine_telemetry.decode_tps", "x-augur-decode-tps", "decode_tps"]);
      if (tps !== null && tps > 0) { tpsSum += tps; tpsN++; }
      const hit = readNum(t, ["augur_telemetry.cache_hit_ratio", "engine_telemetry.cache_hit_ratio", "x-augur-cache-hit-ratio", "cache_hit_ratio"]);
      if (hit !== null && hit >= 0 && hit <= 1) { hitSum += hit; hitN++; }
      const kv = readNum(t, ["augur_telemetry.kv_used_pct", "engine_telemetry.kv_used_pct", "x-augur-kv-used-pct", "kv_used_pct"]);
      if (kv !== null && (maxKv === null || kv > maxKv)) maxKv = kv;
      const qd = readNum(t, ["augur_telemetry.queue_depth", "engine_telemetry.queue_depth", "x-augur-queue-depth", "queue_depth"]);
      if (qd !== null && (maxQd === null || qd > maxQd)) maxQd = Math.floor(qd);
      const pt = num(r.prompt_tokens) ?? num(r.input_tokens) ?? 0;
      if (pt > 0) {
        totalLt += pt;
        totalUt += Math.round(pt * (1 - (hit !== null && hit >= 0 && hit <= 1 ? hit : 0)));
      }
    }
  }
  if (teleCalls > 0 || escalations > 0 || queueBursts > 0) {
    s.engine_hud = {
      calls: teleCalls,
      mean_decode_tps: tpsN > 0 ? +(tpsSum / tpsN).toFixed(2) : null,
      mean_cache_hit: hitN > 0 ? +(hitSum / hitN).toFixed(4) : null,
      max_kv_pct: maxKv !== null ? +maxKv.toFixed(2) : null,
      max_queue_depth: maxQd,
      total_prompt_Lt: totalLt,
      uncached_prefill_Ut: totalUt,
      escalations,
      queue_bursts: queueBursts,
    };
  }
  return s;
}

const cache = new Map<string, { size: number; mtimeMs: number; summary: TrailSummary }>();

/** Every trail in the project's audit directory, newest last. */
export function projectTrails(config: GnomonConfig): { dir: string; trails: TrailSummary[] } {
  const dir = resolveAudit(config).dir;
  if (!existsSync(dir)) return { dir, trails: [] };
  const names = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
  const trails: TrailSummary[] = [];
  for (const name of names) {
    const path = join(dir, name);
    let st;
    try {
      st = statSync(path);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const hit = cache.get(path);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) {
      trails.push(hit.summary);
      continue;
    }
    const { records, unreadable } = readRecords(path);
    const summary = summarizeTrail(name, records, unreadable);
    cache.set(path, { size: st.size, mtimeMs: st.mtimeMs, summary });
    trails.push(summary);
  }
  // Order by when they started; the file name is a timestamp for most, not all.
  trails.sort((a, b) => (a.started ?? "").localeCompare(b.started ?? "") || a.name.localeCompare(b.name));
  return { dir, trails };
}

/** Trail modes that are a working session, as opposed to a one-shot governance command. */
const SESSION_MODES = new Set(["prompt", "task", "acp"]);

// ---------------------------------------------------------------------------
// Overview: one card per project
// ---------------------------------------------------------------------------

const BUCKETS = ["result", "refusal", "apparatus_failure"] as const;

interface TokenTally {
  in: number;
  out: number;
  /** Turns whose backend reported no usage */
  unmetered: number;
  turns: number;
}

function tally(turns: TurnFact[]): Record<Locality, TokenTally> {
  const t: Record<Locality, TokenTally> = {
    local: { in: 0, out: 0, unmetered: 0, turns: 0 },
    cloud: { in: 0, out: 0, unmetered: 0, turns: 0 },
    unknown: { in: 0, out: 0, unmetered: 0, turns: 0 },
  };
  for (const x of turns) {
    const k = t[x.locality];
    k.turns++;
    if (x.tokens_in === null && x.tokens_out === null) k.unmetered++;
    k.in += x.tokens_in ?? 0;
    k.out += x.tokens_out ?? 0;
  }
  return t;
}

function countBy<T>(xs: T[], key: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) {
    const k = key(x);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function projectOverview(p: DashboardProject, opts: { trustPath?: string } = {}): Record<string, unknown> {
  const base = { id: p.id, name: p.name, root: p.root, source: p.source, exists: p.exists, hasSurface: p.hasSurface };
  if (!p.exists) return { ...base, problem: "This directory is no longer on disk." };
  if (!p.hasSurface) return { ...base, problem: "No .gnomon/ here. `gnomon init` writes one." };
  let config: GnomonConfig;
  try {
    config = configOf(p);
  } catch (err) {
    return { ...base, problem: `The surface does not load: ${err instanceof Error ? err.message : String(err)}` };
  }
  const { trails } = projectTrails(config);
  const turns = trails.flatMap((t) => t.turns);
  const refusals = trails.flatMap((t) => t.refusals);
  const checks = trails.flatMap((t) => t.checks);
  const tokens = tally(turns);
  const used = (["local", "cloud"] as const).filter((k) => tokens[k].turns > 0);
  const ev = evaluateTrust(config, { path: opts.trustPath });
  const last = trails.length ? trails[trails.length - 1] : undefined;
  return {
    ...base,
    surface_hash: ev.surface_hash,
    trust: { status: ev.status, via: ev.via ?? null, grants: ev.grants.length, uncovered: ev.uncovered.length },
    audit_enabled: resolveAudit(config).enabled,
    trails: trails.length,
    sessions: trails.filter((t) => SESSION_MODES.has(t.mode)).length,
    last_activity: trails.reduce<string | null>((a, t) => (t.ended && (!a || t.ended > a) ? t.ended : a), null),
    last_surface_hash: last?.surface_hash ?? null,
    tool_calls: trails.reduce((n, t) => n + t.tool_calls, 0),
    turns: {
      total: turns.length,
      buckets: Object.fromEntries(BUCKETS.map((b) => [b, turns.filter((t) => t.bucket === b).length])),
      stop_reasons: countBy(turns, (t) => t.stop_reason || "unrecorded"),
    },
    tokens,
    mode: used.length === 2 ? "hybrid" : used.length === 1 ? used[0] : "none",
    refusals: {
      named: refusals.filter((r) => r.rule).length,
      unnamed: refusals.filter((r) => !r.rule).length,
    },
    guard_allowed: trails.reduce((n, t) => n + t.guard_allowed, 0),
    checks: {
      held: checks.filter((c) => c.exit === 0).length,
      failed: checks.filter((c) => c.exit === 2).length,
      no_verdict: checks.filter((c) => c.exit !== 0 && c.exit !== 2).length,
    },
    // Turn outcomes in run order, newest last, for the card's strip.
    ticks: turns.slice(-48).map((t) => t.bucket || "unrecorded"),
  };
}

// ---------------------------------------------------------------------------
// The surface, and what moved
// ---------------------------------------------------------------------------

/** `.gnomon/` against the last commit, by git, which reads. Null when there is no git to ask. */
export function surfaceGitStatus(root: string): Array<{ path: string; status: string }> | null {
  const r = safeGit(["-C", root, "status", "--porcelain=v1", "--untracked-files=all", "--", ".gnomon"], {
    cwd: root,
    timeout: 5000,
  });
  if (r.status !== 0 || typeof r.stdout !== "string") return null;
  return r.stdout
    .split("\n")
    .filter((l) => l.length > 3)
    .map((l) => {
      const code = l.slice(0, 2);
      const path = l.slice(3).replace(/^"|"$/g, "");
      const status = code.includes("?")
        ? "untracked"
        : code.includes("D")
          ? "deleted"
          : code.includes("A")
            ? "added"
            : code.includes("R")
              ? "renamed"
              : "modified";
      return { path, status };
    });
}

export function surfaceView(p: DashboardProject, opts: { trustPath?: string } = {}): Record<string, unknown> {
  const config = configOf(p);
  const m = recomputeManifest(config.gnomonDir);
  const ev = evaluateTrust(config, { path: opts.trustPath });
  const uncovered = new Set(ev.uncovered.map((g) => g.key));
  const store = loadTrust(opts.trustPath).entries.filter((e) => e.root === ev.root);
  return {
    surface_hash: m.surface_hash,
    sources: m.manifest.map((s) => ({ path: s.path, sha256: s.sha256 })),
    changed_since_commit: surfaceGitStatus(p.root),
    trust: {
      status: ev.status,
      via: ev.via ?? null,
      grants: ev.grants.map((g) => ({
        key: g.key,
        subject: g.subject,
        grants: g.grants,
        default: g.default,
        new: uncovered.has(g.key),
      })),
      // What the store holds for this project. It keeps hashes, not manifests,
      // so "which file changed since the trusted surface" is not recorded;
      // the grants that are new since then are.
      store: store.map((e) => ({ surface_hash: e.surface_hash, at: e.at, by: e.by, grants: e.grants })),
    },
  };
}

// ---------------------------------------------------------------------------
// Sessions: the list, and one trail as a flight recorder
// ---------------------------------------------------------------------------

export function sessionsView(p: DashboardProject): Record<string, unknown> {
  const config = configOf(p);
  const { trails } = projectTrails(config);
  const store = resolveSessionStore(config);
  const snapshots = store.persist ? listSessions(store) : [];
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  return {
    snapshots_dir: relativeTo(p.root, store.dir),
    persist: store.persist,
    trails: [...trails].reverse().map((t) => {
      const snap = byId.get(t.name.replace(/\.jsonl$/, ""));
      return {
        name: t.name,
        mode: t.mode,
        started: t.started,
        ended: t.ended,
        records: t.records,
        sealed: t.last_kind === "session_end",
        turns: t.turns.length,
        tool_calls: t.tool_calls,
        refusals: t.refusals.length,
        surface_hash: t.surface_hash,
        // The snapshot's opening line, when a conversation snapshot shares the
        // trail's id: what the user asked, to recognise the session by.
        opening: snap ? clip(snap.opening, 120) : null,
      };
    }),
  };
}

function relativeTo(root: string, path: string): string {
  const r = relative(root, path);
  return r && !escapesBase(r) ? r.split(sep).join("/") : path;
}

/** A trail name from the browser is only ever one of the names on disk. */
export function trailNamed(config: GnomonConfig, name: string): string | null {
  const dir = resolveAudit(config).dir;
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  return names.includes(name) ? join(dir, name) : null;
}

/** Which roles run where, per the current surface. Display only. */
function roleTargets(config: GnomonConfig): Record<string, { model: string; endpoint: string; locality: Locality }> {
  const out: Record<string, { model: string; endpoint: string; locality: Locality }> = {};
  for (const role of listRoles(config)) {
    try {
      const r = routeRole(config, role);
      out[role] = {
        model: r.model,
        endpoint: r.target.endpoint ?? "",
        locality: r.target.url ? (isLocalEndpoint(r.target.url) ? "local" : "cloud") : "unknown",
      };
    } catch {
      // a role that does not route is shown without a target
    }
  }
  return out;
}

export function trailDetail(p: DashboardProject, name: string): Record<string, unknown> | null {
  const config = configOf(p);
  const path = trailNamed(config, name);
  if (!path) return null;
  const { records, unreadable } = readRecords(path);
  const summary = summarizeTrail(name, records, unreadable);
  const t0 = summary.started ? Date.parse(summary.started) : NaN;
  const at = (ts: unknown): number | null => {
    const t = typeof ts === "string" ? Date.parse(ts) : NaN;
    return Number.isFinite(t) && Number.isFinite(t0) ? (t - t0) / 1000 : null;
  };
  const refusalBySeq = new Map(summary.refusals.map((r) => [r.seq, r]));

  // An approval is written before the call it gates, and names no role: it
  // belongs to the next tool_call's role.
  const roleAhead: string[] = new Array(records.length).fill("");
  let next = summary.role ?? "";
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]!;
    if (typeof r.role === "string" && r.role) next = r.role;
    roleAhead[i] = next;
  }

  const events = records
    .filter((r) => r.kind !== "session_start" && r.kind !== "session_end" && r.kind !== "session_resume")
    .map((r) => {
      const i = records.indexOf(r);
      const refusal = refusalBySeq.get(r.seq);
      const kind = str(r.kind);
      const e: Record<string, unknown> = {
        seq: r.seq,
        t: at(r.ts),
        ts: r.ts,
        kind,
        role: str(r.role) || roleAhead[i] || "",
        tool: str(r.tool),
        target: clip(str(r.target)),
        summary: clip(str(r.summary)),
        bucket: str(r.bucket),
        code: num(r.code),
      };
      if (refusal) e.rule = refusal.rule;
      if (kind === "approval") {
        e.decision = str(r.decision);
        e.by = str(r.by);
      }
      if (kind === "guard") {
        e.decision = str(r.decision);
        e.rule = typeof r.rule === "string" ? r.rule : null;
        e.pattern = str(r.pattern);
      }
      if (kind === "chain_stage") {
        e.stage = num(r.stage);
        e.of = num(r.of);
        e.stop_reason = str(r.stop_reason);
        e.tool_steps = num(r.tool_steps);
      }
      if (kind === "turn") {
        const turn = turnOf(name, r);
        Object.assign(e, {
          model: turn.model,
          endpoint: turn.endpoint,
          locality: turn.locality,
          stop_reason: turn.stop_reason,
          duration_ms: turn.duration_ms,
          tokens_in: turn.tokens_in,
          tokens_out: turn.tokens_out,
          tool_steps: turn.tool_steps,
        });
      }
      if (kind === "check") {
        e.exit = num(r.exit);
        e.base_given = str(r.base_given);
      }
      if (kind === "degradation") e.summary = clip(str(r.id) + (r.detail ? `: ${str(r.detail)}` : ""));
      return e;
    });

  const routed = roleTargets(config);
  const lanes: Array<Record<string, unknown>> = [];
  for (const e of events) {
    const role = String(e.role ?? "");
    if (!role || lanes.some((l) => l.role === role)) continue;
    const turn = summary.turns.find((t) => t.role === role);
    lanes.push(
      turn
        ? { role, model: turn.model, endpoint: turn.endpoint, locality: turn.locality, from: "record" }
        : { role, ...(routed[role] ?? { model: "", endpoint: "", locality: "unknown" }), from: "surface" }
    );
  }
  for (const lane of lanes) {
    const mine = summary.turns.filter((t) => t.role === lane.role);
    lane.turns = mine.length;
    lane.tokens_in = mine.some((t) => t.tokens_in !== null) ? mine.reduce((n, t) => n + (t.tokens_in ?? 0), 0) : null;
    lane.tokens_out = mine.some((t) => t.tokens_out !== null) ? mine.reduce((n, t) => n + (t.tokens_out ?? 0), 0) : null;
    lane.tool_calls = events.filter((e) => e.kind === "tool_call" && e.role === lane.role).length;
  }

  const lastTurn = summary.turns[summary.turns.length - 1];
  return {
    name,
    mode: summary.mode,
    harness: summary.harness,
    surface_hash: summary.surface_hash,
    current_surface_hash: recomputeManifest(config.gnomonDir).surface_hash,
    started: summary.started,
    ended: summary.ended,
    duration_s: summary.started && summary.ended ? (Date.parse(summary.ended) - Date.parse(summary.started)) / 1000 : null,
    records: summary.records,
    unreadable: summary.unreadable,
    sealed: summary.last_kind === "session_end",
    kinds: summary.kinds,
    lanes,
    events,
    turns: summary.turns,
    ...(summary.engine_hud ? { engine_hud: summary.engine_hud } : {}),
    end: lastTurn
      ? { stop_reason: lastTurn.stop_reason, bucket: lastTurn.bucket, code: lastTurn.code, duration_ms: lastTurn.duration_ms }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Audit verification: the same function `gnomon audit verify` calls
// ---------------------------------------------------------------------------

export function verifyProject(p: DashboardProject, only?: string): Record<string, unknown> {
  const config = configOf(p);
  const settings = resolveAudit(config);
  const names = existsSync(settings.dir)
    ? readdirSync(settings.dir).filter((f) => f.endsWith(".jsonl")).sort()
    : [];
  const targets = only ? names.filter((n) => n === only) : names;
  const attest = settings.attest;
  const trails = targets.map((name) => {
    const r = verifyTrail(join(settings.dir, name), attest ? { attest } : {});
    return {
      name,
      records: r.records,
      ok: r.ok,
      broken: r.broken,
      sealed: r.sealed,
      after_seal: r.after_seal ?? null,
      problem: r.problem ?? null,
      attestation: r.attestation
        ? { status: r.attestation.status, declared: r.attestation.declared, problem: r.attestation.problem ?? null }
        : null,
    };
  });
  return {
    command: only ? `gnomon audit verify ${only}` : "gnomon audit verify",
    dir: relativeTo(p.root, settings.dir),
    enabled: settings.enabled,
    attest_problems: attest?.problems ?? [],
    trails,
    // The CLI's exit, as `gnomon audit verify` would return it: 1 on anything
    // broken, and 1 on nothing to verify, which is no evidence, not no problem.
    exit: trails.length === 0 || trails.some((t) => !t.ok || t.after_seal !== null) ? 1 : 0,
  };
}

// ---------------------------------------------------------------------------
// Governance: each published rule, what it stopped, and where it is declared
// ---------------------------------------------------------------------------

type RoleLists = { bash_deny?: unknown; bash_allow?: unknown; write_allow?: unknown; tools?: unknown; task_allow?: unknown };

function declaredFor(config: GnomonConfig, rule: string): string[] {
  const roles = config.roles as Record<string, RoleLists>;
  const policy = config.policy as { sandbox?: { level?: unknown; network?: unknown }; approval?: { gate?: unknown } };
  const lists = (field: keyof RoleLists): string[] =>
    Object.entries(roles)
      .filter(([, r]) => Array.isArray(r?.[field]))
      .map(([name, r]) => `[roles.${name}] ${field}: ${(r[field] as unknown[]).length}`);
  switch (rule) {
    case "tools":
      return lists("tools");
    case "bash_deny":
    case "bash_allow":
    case "write_allow":
      return lists(rule);
    case "sandbox":
      return [`[sandbox] level = ${JSON.stringify(policy.sandbox?.level ?? "confined")}`];
    case "network":
      return [`[sandbox] network = ${JSON.stringify(policy.sandbox?.network ?? false)}`];
    case "approval":
      return [`[approval] gate = ${JSON.stringify(policy.approval?.gate ?? "on_write")}`];
    case "surface":
      return [".gnomon/ is read-only to every role"];
    case "record":
      return [".gnomon-audit/ and .gnomon-trials/ are gnomon's own records"];
    default:
      return [];
  }
}

export function governanceView(p: DashboardProject, opts: { trustPath?: string } = {}): Record<string, unknown> {
  const config = configOf(p);
  const { dir, trails } = projectTrails(config);
  const settings = resolveAudit(config);
  const refusals = trails.flatMap((t) => t.refusals);
  const example = (r: RefusalFact) => ({
    role: r.role,
    tool: r.tool,
    target: r.target,
    summary: r.summary,
    trail: r.trail,
    seq: r.seq,
    ts: r.ts,
    source: r.source,
  });
  const rules = GUARD_RULES.filter((r) => r !== "ungoverned" && r !== "error").map((rule) => {
    const mine = refusals.filter((r) => r.rule === rule);
    return {
      rule,
      declared: declaredFor(config, rule),
      refused: mine.filter((r) => r.decision !== "ask").length,
      asked: mine.filter((r) => r.decision === "ask").length,
      examples: mine.slice(-5).reverse().map(example),
    };
  });
  const unnamed = refusals.filter((r) => !r.rule);
  const newest = [...trails].reverse().find((t) => t.records > 0);
  let tail: Array<{ seq: number; kind: string; hash: string | null }> = [];
  if (newest) {
    const { records } = readRecords(join(dir, newest.name));
    tail = records.slice(-6).map((r) => ({ seq: r.seq, kind: str(r.kind), hash: typeof r.hash === "string" ? r.hash : null }));
  }
  const checks = trails.flatMap((t) => t.checks).reverse().slice(0, 50);
  const mcp_servers = Object.entries(config.tools?.mcp_servers ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, def]) => {
      const transport = (def.transport ?? "stdio").toLowerCase();
      return {
        name,
        transport,
        ...(def.command ? { command: def.command } : {}),
        ...(Array.isArray(def.args) ? { args_count: def.args.length } : {}),
        ...(def.url ? { url: def.url } : {}),
        ...(def.api_key_env ? { api_key_env: def.api_key_env } : {}),
        ...(Array.isArray(def.env) ? { env_count: def.env.length } : {}),
      };
    });
  const proxy_endpoints = listEndpoints(config)
    .map((name) => ({ name, ep: resolveEndpoint(config, name) }))
    .filter(({ ep }) => ep.proxy === true)
    .map(({ name, ep }) => ({
      name,
      url: ep.url,
      region: typeof ep.region === "string" && ep.region.trim() ? ep.region.trim() : null,
    }));

  // Surface & trail audit findings (read-only, provenance-tagged, no composite score — Rule 4)
  const audit_findings: Array<{
    id: string;
    severity: "p0" | "p1" | "p2";
    provenance: "observed";
    execution: "dashboard" | "inbox" | "terminal";
    title: string;
    detail: string;
    next_step: string;
    cli_command: string;
  }> = [];
  const dirtySurface = safeGit(["-C", p.root, "status", "--porcelain", "--", ".gnomon"], { cwd: p.root, timeout: 5000 });
  if (dirtySurface.status === 0 && typeof dirtySurface.stdout === "string" && dirtySurface.stdout.trim()) {
    audit_findings.push({
      id: "rc3_uncommitted_surface",
      severity: "p0",
      provenance: "observed",
      execution: "terminal",
      title: "Uncommitted .gnomon/ changes (RC-3 drift risk)",
      detail: "gnomon guard reads rules committed at HEAD — working-tree edits remain inactive and can revert silently.",
      next_step: "Run git diff/commit in your terminal so hooks enforce the updated .gnomon/ rules (browser dashboard never auto-commits git).",
      cli_command: 'git diff .gnomon/ && git add .gnomon/ && git commit -m "chore(gnomon): commit hardened surface"',
    });
  }
  const unsealed = trails.filter((t) => t.records > 0 && t.last_kind !== "session_end");
  if (unsealed.length > 0) {
    audit_findings.push({
      id: "unsealed_trails",
      severity: "p0",
      provenance: "observed",
      execution: "dashboard",
      title: `${unsealed.length} unsealed audit trail(s)`,
      detail: "Trails missing session_end fail closed on audit verify --sealed and block audit export.",
      next_step: "Click Verify trails to inspect which trails lack session_end, or run the next session cleanly to seal new trails.",
      cli_command: "gnomon audit verify --sealed",
    });
  }
  const trackedHooks = safeGit(["-C", p.root, "ls-files", ".cursor/hooks.json", ".codex/hooks.json"], { cwd: p.root, timeout: 5000 });
  if (trackedHooks.status === 0 && typeof trackedHooks.stdout === "string" && trackedHooks.stdout.trim()) {
    const files = trackedHooks.stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    audit_findings.push({
      id: "tracked_local_hooks",
      severity: "p1",
      provenance: "observed",
      execution: "terminal",
      title: `Git-tracked local hook shim(s): ${files.join(", ")}`,
      detail: "Tracked hook configs hardcode local machine paths and pollute team diffs.",
      next_step: "Untrack machine-specific hook paths in git (or queue to Inbox for your agent to untrack and switch to --local).",
      cli_command: `git rm --cached ${files.join(" ")}`,
    });
  }
  if (settings.enabled && !settings.attest?.enabled) {
    audit_findings.push({
      id: "missing_attest",
      severity: "p1",
      provenance: "observed",
      execution: "inbox",
      title: "No [audit.attest] external signer declared",
      detail: "Internal hash chains alone cannot detect a full-file re-chain rewrite.",
      next_step: "Queue to Inbox to add an [audit.attest] or [audit.anchor] signer block to .gnomon/config.toml.",
      cli_command: "gnomon audit verify --sealed",
    });
  }
  const policyObj = config.policy as { compliance?: { allowed_regions?: unknown }; check?: { roles?: Record<string, unknown> } };
  const allowedRegions = policyObj?.compliance?.allowed_regions;
  if (!Array.isArray(allowedRegions) || allowedRegions.length === 0) {
    audit_findings.push({
      id: "missing_allowed_regions",
      severity: "p1",
      provenance: "observed",
      execution: "dashboard",
      title: "Missing [compliance] allowed_regions",
      detail: "Declare endpoint region labels and allowed_regions for EU AI Act residency evidence.",
      next_step: "Click Inspect dataflow to see active endpoints, then queue to Inbox to declare region + [compliance] allowed_regions.",
      cli_command: "gnomon compliance dataflow",
    });
  }
  const mappedHosts = Object.keys(policyObj?.check?.roles ?? {}).map((h) => h.toLowerCase());
  const missingHosts = ["codex", "antigravity"].filter((h) => !mappedHosts.includes(h));
  if (missingHosts.length > 0) {
    audit_findings.push({
      id: "missing_check_roles",
      severity: "p1",
      provenance: "observed",
      execution: "dashboard",
      title: `Missing [check.roles] mapping for: ${missingHosts.join(", ")}`,
      detail: "Unmapped harnesses default to ask-on-every-call or lack explicit role scoping.",
      next_step: "Open Setup → Govern other coding agents to install guard hooks, or queue to Inbox to map [check.roles] in .gnomon/policy.toml.",
      cli_command: "gnomon guard status",
    });
  }
  if (!existsSync(join(config.gnomonDir, "trials", "default.toml"))) {
    audit_findings.push({
      id: "missing_trial_spec",
      severity: "p2",
      provenance: "observed",
      execution: "inbox",
      title: "No starter .gnomon/trials/default.toml",
      detail: "Golden trial specs enable measurable Stage 3 regression evals via gnomon eval.",
      next_step: "Queue to Inbox to scaffold .gnomon/trials/default.toml for regression evals.",
      cli_command: "gnomon eval --dry-run",
    });
  }

  return {
    rules,
    unnamed: { count: unnamed.length, examples: unnamed.slice(-5).reverse().map(example) },
    approvals: trails.reduce(
      (a, t) => ({ approved: a.approved + t.approvals.approved, declined: a.declined + t.approvals.declined }),
      { approved: 0, declined: 0 }
    ),
    guard_allowed: trails.reduce((n, t) => n + t.guard_allowed, 0),
    checks,
    mcp_servers,
    proxy_endpoints,
    audit_findings,
    audit: {
      enabled: settings.enabled,
      dir: relativeTo(p.root, dir),
      chain: settings.chain,
      attest_declared: Boolean(settings.attest?.enabled),
      trails: trails.length,
      records: trails.reduce((n, t) => n + t.records, 0),
      newest: newest ? { name: newest.name, sealed: newest.last_kind === "session_end", tail } : null,
    },
    trust: (surfaceView(p, opts) as { trust: unknown }).trust,
  };
}

// ---------------------------------------------------------------------------
// Shared granularity classifiers (ported cleanly from AI Architect Cockpit;
// Rule 4: every metric stays un-folded with explicit provenance & cannot_tell)
// ---------------------------------------------------------------------------

const NON_PRODUCT_RE =
  /(^|[\\/])(node_modules|\.git|dist|build|__pycache__|\.venv)([\\/]|$)|[\\/](AppData[\\/]Local[\\/]Temp|Temp|tmp)[\\/]/i;
const CONTRACT_DOC_RE = /(^|[\\/])(AGENTS|CLAUDE)\.md$|(^|[\\/])\.gnomon[\\/]system\.md$/i;
const SKILL_DOC_RE = /(^|[\\/])SKILL\.mdx?$|(^|[\\/])\.gnomon[\\/]skills[\\/][^\\/]+\.mdx?$/i;
const ADR_DOC_RE = /[\\/]adr[\\/][^\\/]+\.mdx?$/i;
const DOCS_TREE_RE = /(^|[\\/])docs[\\/].*\.mdx?$|(^|[\\/])README\.mdx?$/i;
const TEST_PATH_RE = /(^|[\\/])(tests?|__tests__|spec|e2e)[\\/]|\.(test|spec)\.[a-z]+$|(^|[\\/])test_[^\\/]+$/i;
const PROSE_RE = /\.mdx?$/i;
const READ_TOOL_RE = /^(read|view|glob|grep|search|list)$/i;
const WRITE_TOOL_RE = /^(write|edit|str_replace|apply_patch|create|multiedit|patch)$/i;
const EXEC_TOOL_RE = /^(bash|shell|exec|command|powershell|terminal|run)$/i;

type GovDocKind = "contract" | "skill" | "adr" | "doc";

function classifyGovDoc(target: string): GovDocKind | null {
  if (!target || NON_PRODUCT_RE.test(target)) return null;
  if (CONTRACT_DOC_RE.test(target)) return "contract";
  if (SKILL_DOC_RE.test(target)) return "skill";
  if (ADR_DOC_RE.test(target)) return "adr";
  if (DOCS_TREE_RE.test(target)) return "doc";
  return null;
}

function isSourceEdit(tool: string, target: string): boolean {
  if (!tool || !target || !WRITE_TOOL_RE.test(tool)) return false;
  if (NON_PRODUCT_RE.test(target) || PROSE_RE.test(target)) return false;
  return classifyGovDoc(target) === null;
}

function isTestPath(target: string): boolean {
  return Boolean(target) && !NON_PRODUCT_RE.test(target) && TEST_PATH_RE.test(target);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export type FreshnessConfidence = "high" | "medium" | "low" | "none";

function freshnessConfidence(isoStamp: string | null, nowMs: number = Date.now()): FreshnessConfidence {
  if (!isoStamp) return "none";
  const ts = Date.parse(isoStamp);
  if (!Number.isFinite(ts)) return "none";
  const ageMs = Math.max(0, nowMs - ts);
  if (ageMs < 86_400_000) return "high";
  if (ageMs < 7 * 86_400_000) return "medium";
  return "low";
}

function defaultCursorStorageDir(): string {
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appdata, "Cursor", "User", "workspaceStorage");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "Cursor", "User", "workspaceStorage");
  }
  return join(homedir(), ".config", "Cursor", "User", "workspaceStorage");
}

function defaultVscodeStorageDir(): string {
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appdata, "Code", "User", "workspaceStorage");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "Code", "User", "workspaceStorage");
  }
  return join(homedir(), ".config", "Code", "User", "workspaceStorage");
}

function workdirsStateBase(): string {
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "gnomon", "workdirs");
}

export function externalSurfaceDirFor(repoPath: string): string {
  const key = createHash("sha256").update(resolve(repoPath)).digest("hex").slice(0, 16);
  return join(workdirsStateBase(), key);
}

function hasExternalShadowFor(repoPath: string): boolean {
  try {
    const base = workdirsStateBase();
    if (!existsSync(base)) return false;
    const abs = repoPath.replace(/[\\/]+$/, "");
    const cands = new Set([resolve(repoPath), real(repoPath), abs, abs.replaceAll("\\", "/")]);
    for (const c of cands) {
      const h = createHash("sha256").update(c, "utf-8").digest("hex").slice(0, 16);
      if (existsSync(join(base, h, ".gnomon"))) return true;
    }
  } catch {
    // ignore unreadable state dir
  }
  return false;
}

export function hasAnySurface(root: string): boolean {
  return existsSync(join(root, ".gnomon")) || hasExternalShadowFor(root);
}

function maxMtimeMs(paths: string[]): number {
  let latest = 0;
  for (const p of paths) {
    try {
      const m = statSync(p).mtimeMs;
      if (Number.isFinite(m) && m > latest) latest = m;
    } catch {
      // ignore missing/unreadable path
    }
  }
  return latest;
}

/**
 * Resolve a Claude Code encoded project directory name back to an existing
 * directory on disk WITHOUT opening any `.jsonl` transcript file (ADR 0008).
 * Claude replaces path separators, `:`, `.`, `_`, and whitespace with `-`.
 */
function decodeClaudeProjectDir(encodedName: string): string | null {
  if (!encodedName || encodedName.startsWith(".")) return null;
  let rootPrefix = "";
  let rest = "";
  const winDrive = /^([A-Za-z])--(.*)$/.exec(encodedName);
  if (winDrive) {
    rootPrefix = `${winDrive[1]!.toUpperCase()}:${sep}`;
    rest = winDrive[2]!;
  } else if (encodedName.startsWith("-")) {
    rootPrefix = "/";
    rest = encodedName.slice(1);
  } else {
    return null;
  }
  if (!rest) return null;

  // Bounded backtracking: try matching `-` as either a path separator or a literal hyphen
  // (plus fallback matching normalized `_` / `.` / whitespace -> `-` in child dir names).
  const tokens = rest.split("-");
  let visited = 0;
  const MAX_VISITS = 512;
  const dirCache = new Map<string, Array<{ name: string; norm: string }>>();
  const isWin = process.platform === "win32";

  const listNormSubdirs = (base: string): Array<{ name: string; norm: string }> => {
    const cached = dirCache.get(base);
    if (cached) return cached;
    let out: Array<{ name: string; norm: string }> = [];
    try {
      out = readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => {
          const n = e.name.replace(/[._\s]+/g, "-");
          return { name: e.name, norm: isWin ? n.toLowerCase() : n };
        });
    } catch {
      out = [];
    }
    dirCache.set(base, out);
    return out;
  };

  function resolveFrom(base: string, idx: number): string | null {
    if (++visited > MAX_VISITS) return null;
    if (idx >= tokens.length) {
      try {
        return statSync(base).isDirectory() ? base : null;
      } catch {
        return null;
      }
    }
    // Prefer longest literal-hyphen segment that exists on disk first
    for (let end = tokens.length; end > idx; end--) {
      const seg = tokens.slice(idx, end).join("-");
      if (!seg || seg === "." || seg === "..") continue;
      const cand = join(base, seg);
      let matchedPath: string | null = null;
      if (existsSync(cand)) {
        matchedPath = cand;
      } else {
        const needle = isWin ? seg.toLowerCase() : seg;
        const fuzzy = listNormSubdirs(base).find((d) => d.norm === needle);
        if (fuzzy) matchedPath = join(base, fuzzy.name);
      }
      if (!matchedPath) continue;
      if (end === tokens.length) {
        try {
          if (statSync(matchedPath).isDirectory()) return matchedPath;
        } catch {
          // continue
        }
      } else {
        const hit = resolveFrom(matchedPath, end);
        if (hit) return hit;
      }
    }
    return null;
  }

  return resolveFrom(rootPrefix, 0);
}

function decodeFileUri(uri: string): string | null {
  if (typeof uri !== "string" || !uri.startsWith("file://")) return null;
  try {
    const parsed = new URL(uri);
    let p = decodeURIComponent(parsed.pathname);
    if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1).replaceAll("/", "\\");
    } else if (/^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1);
    }
    return p;
  } catch {
    return null;
  }
}

export type DiscoverySource = "claude-code" | "cursor" | "vscode" | "folder";

export interface DiscoveredProject {
  name: string;
  path: string;
  sources: DiscoverySource[];
  has_git: boolean;
  has_gnomon: boolean;
  has_external_shadow: boolean;
  tracked_in_dashboard: boolean;
  last_activity_at: string | null;
  init_command: string;
  external_init_command: string;
  provenance: "observed";
}

/**
 * Metadata-only harness-registry discovery (ADR 0008).
 * Reads directory names & file mtimes from Claude Code's projects registry,
 * `workspace.json` from Cursor & VS Code `workspaceStorage`, and optional
 * 1-level user-chosen scan folders. Never opens transcripts, `state.vscdb`, or
 * source files, and never writes or installs anything.
 */
export function discoverHarnessProjects(
  knownRoots: string[],
  opts: { claudeProjectsDir?: string; cursorStorageDir?: string; vscodeStorageDir?: string; scanDirs?: string[] } = {}
): DiscoveredProject[] {
  const knownNorm = new Set(knownRoots.map((r) => real(r).toLowerCase()));
  const byPath = new Map<string, { path: string; sources: Set<DiscoverySource>; lastActivityMs: number }>();

  const record = (candidate: string | null, source: DiscoverySource, activityMs = 0) => {
    if (!candidate) return;
    let resolvedPath: string;
    try {
      if (!statSync(candidate).isDirectory()) return;
      resolvedPath = real(candidate);
    } catch {
      return;
    }
    const key = resolvedPath.toLowerCase();
    const existing = byPath.get(key);
    if (existing) {
      existing.sources.add(source);
      if (activityMs > existing.lastActivityMs) existing.lastActivityMs = activityMs;
    } else {
      byPath.set(key, { path: resolvedPath, sources: new Set([source]), lastActivityMs: activityMs });
    }
  };

  // 1. Claude Code registry — directory names & entry mtimes only, NEVER open `.jsonl` files
  const claudeDir = opts.claudeProjectsDir ?? process.env.GNOMON_CLAUDE_PROJECTS_DIR ?? join(homedir(), ".claude", "projects");
  if (claudeDir && existsSync(claudeDir)) {
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(claudeDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const decoded = decodeClaudeProjectDir(e.name);
      if (!decoded) continue;
      const encodedDir = join(claudeDir, e.name);
      let mtimeMs = maxMtimeMs([encodedDir]);
      try {
        const inner = readdirSync(encodedDir).slice(0, 50).map((f) => join(encodedDir, f));
        const innerMax = maxMtimeMs(inner);
        if (innerMax > mtimeMs) mtimeMs = innerMax;
      } catch {
        // ignore unreadable entries
      }
      record(decoded, "claude-code", mtimeMs);
    }
  }

  // 2. Cursor & VS Code registries — `workspaceStorage/<id>/workspace.json` + stat mtimes only
  const scanWorkspaceStorage = (storageDir: string, source: "cursor" | "vscode") => {
    if (!storageDir || !existsSync(storageDir)) return;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(storageDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const wsDir = join(storageDir, e.name);
      const wsJson = join(wsDir, "workspace.json");
      if (!existsSync(wsJson)) continue;
      try {
        const parsed = JSON.parse(readFileSync(wsJson, "utf-8")) as { folder?: unknown };
        if (typeof parsed.folder === "string") {
          const mtimeMs = maxMtimeMs([wsDir, wsJson, join(wsDir, "state.vscdb")]);
          record(decodeFileUri(parsed.folder), source, mtimeMs);
        }
      } catch {
        // ignore unreadable workspace.json
      }
    }
  };

  scanWorkspaceStorage(
    opts.cursorStorageDir ?? process.env.GNOMON_CURSOR_STORAGE_DIR ?? defaultCursorStorageDir(),
    "cursor"
  );
  scanWorkspaceStorage(
    opts.vscodeStorageDir ?? process.env.GNOMON_VSCODE_STORAGE_DIR ?? defaultVscodeStorageDir(),
    "vscode"
  );

  // 3. Optional user-selected parent folders (1 level deep; git or gnomon dirs only)
  for (const rawDir of opts.scanDirs ?? []) {
    if (!rawDir || !existsSync(rawDir)) continue;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(rawDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const child = join(rawDir, e.name);
      if (existsSync(join(child, ".git")) || existsSync(join(child, ".gnomon")) || hasExternalShadowFor(child)) {
        const mtimeMs = maxMtimeMs([join(child, ".git", "index"), join(child, ".git", "HEAD"), child]);
        record(child, "folder", mtimeMs);
      }
    }
  }

  const out: DiscoveredProject[] = [];
  for (const [key, entry] of byPath) {
    const p = entry.path;
    const hasGit = existsSync(join(p, ".git"));
    const hasGnomon = existsSync(join(p, ".gnomon"));
    const hasShadow = hasExternalShadowFor(p);
    let activityMs = entry.lastActivityMs;
    if (hasGit) {
      const gitMtime = maxMtimeMs([join(p, ".git", "index"), join(p, ".git", "HEAD")]);
      if (gitMtime > activityMs) activityMs = gitMtime;
    }
    out.push({
      name: basename(p) || p,
      path: p,
      sources: [...entry.sources].sort(),
      has_git: hasGit,
      has_gnomon: hasGnomon,
      has_external_shadow: hasShadow,
      tracked_in_dashboard: knownNorm.has(key),
      last_activity_at: activityMs > 0 ? new Date(activityMs).toISOString() : null,
      init_command: `gnomon init --dir "${p}"`,
      external_init_command: `gnomon init --external --preset adaptive --dir "${p}"`,
      provenance: "observed",
    });
  }
  return out
    .sort((a, b) => {
      if (a.last_activity_at && b.last_activity_at) {
        const diff = Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at);
        if (diff !== 0) return diff;
      } else if (a.last_activity_at) return -1;
      else if (b.last_activity_at) return 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, 100);
}

// ---------------------------------------------------------------------------
// Measurements: the user's own turn records
// ---------------------------------------------------------------------------

export function measurementsView(p: DashboardProject): Record<string, unknown> {
  const config = configOf(p);
  const { trails } = projectTrails(config);
  const turns = trails.flatMap((t) => t.turns);

  // Per-project tool/context/governance/recovery/cadence granularity
  // (Rule 4: no composite score; every metric carries provenance & cannot_tell).
  let productive = 0;
  let exploratory = 0;
  let execution = 0;
  let corrective = 0;
  let other = 0;
  let stuckLoops = 0;
  let earlyFailures = 0;
  let lateFailures = 0;
  let docReads = 0;
  let docEdits = 0;
  let sourceEdits = 0;
  let skillInvocations = 0;
  let sessionsTouchingCode = 0;
  let sessionsReadingContract = 0;
  let sessionsContractFirst = 0;
  let sessionsEditingWithoutTests = 0;
  let toolFailures = 0;
  let recoveredFailures = 0;
  let blockedFailures = 0;
  let undeterminedFailures = 0;
  let testEvents = 0;
  const distinctFilesRead = new Set<string>();
  const rereadFiles3Plus = new Set<string>();
  for (const t of trails) {
    const steps = t.tool_steps_meta;
    const readsInTrail = new Map<string, number>();
    const toolTargetCounts = new Map<string, number>();
    const third = Math.max(1, Math.floor(steps.length / 3));
    let firstContractReadIdx = -1;
    let firstSourceEditIdx = -1;
    let editedSource = false;
    let touchedTests = false;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i]!;
      const isErr = st.bucket === "refusal" || st.bucket === "apparatus_failure";
      if (isErr && steps.length >= 6) {
        if (i < third) earlyFailures++;
        else if (i >= steps.length - third) lateFailures++;
      }
      if (isErr) {
        toolFailures++;
        if (!st.target) {
          undeterminedFailures++;
        } else {
          const healed = steps.slice(i + 1).some(
            (later) =>
              later.tool === st.tool &&
              later.target === st.target &&
              later.bucket !== "refusal" &&
              later.bucket !== "apparatus_failure"
          );
          if (healed) recoveredFailures++;
          else blockedFailures++;
        }
      }
      if (st.bucket === "refusal") corrective++;
      else if (WRITE_TOOL_RE.test(st.tool)) productive++;
      else if (READ_TOOL_RE.test(st.tool)) exploratory++;
      else if (EXEC_TOOL_RE.test(st.tool)) execution++;
      else other++;

      const docKind = classifyGovDoc(st.target);
      if (docKind) {
        if (READ_TOOL_RE.test(st.tool)) {
          docReads++;
          if (docKind === "skill") skillInvocations++;
          if (docKind === "contract" && firstContractReadIdx === -1) firstContractReadIdx = i;
        } else if (WRITE_TOOL_RE.test(st.tool)) {
          docEdits++;
        }
      }
      if (isSourceEdit(st.tool, st.target)) {
        sourceEdits++;
        editedSource = true;
        if (firstSourceEditIdx === -1) firstSourceEditIdx = i;
      }
      if (st.target && isTestPath(st.target)) {
        testEvents++;
        touchedTests = true;
      }
      if (/^(read|view)$/i.test(st.tool) && st.target) {
        distinctFilesRead.add(st.target);
        const n = (readsInTrail.get(st.target) ?? 0) + 1;
        readsInTrail.set(st.target, n);
        if (n >= 3) rereadFiles3Plus.add(st.target);
      }
      if (st.tool && st.target) {
        const k = `${st.tool}\u0000${st.target}`;
        toolTargetCounts.set(k, (toolTargetCounts.get(k) ?? 0) + 1);
      }
    }
    if (firstContractReadIdx !== -1) sessionsReadingContract++;
    if (editedSource) {
      sessionsTouchingCode++;
      if (firstContractReadIdx !== -1 && firstContractReadIdx < firstSourceEditIdx) {
        sessionsContractFirst++;
      }
      if (!touchedTests) sessionsEditingWithoutTests++;
    }
    for (const cnt of toolTargetCounts.values()) {
      if (cnt >= 3) stuckLoops++;
    }
  }
  const stepsTotal = productive + exploratory + execution + corrective + other;
  const skillsDir = join(config.gnomonDir, "skills");
  const skillsCount = existsSync(skillsDir)
    ? readdirSync(skillsDir).filter((f) => f.endsWith(".md") && !f.startsWith(".")).length
    : 0;
  const contractPresent =
    existsSync(join(p.root, "AGENTS.md")) ||
    existsSync(join(p.root, "CLAUDE.md")) ||
    existsSync(join(config.gnomonDir, "system.md"));

  // Repo-local cadence (Rule 1: no external machine DB in gnomonharness)
  let commits30d: number | null = null;
  let lastCommitAt: string | null = null;
  if (existsSync(join(p.root, ".git"))) {
    const cv = safeGit(["-C", p.root, "rev-list", "--count", "--since=30.days", "HEAD"], { cwd: p.root, timeout: 4000 });
    if (cv.status === 0 && typeof cv.stdout === "string" && /^\d+$/.test(cv.stdout.trim())) {
      commits30d = Number(cv.stdout.trim());
    }
    const lc = safeGit(["-C", p.root, "log", "-1", "--format=%cI"], { cwd: p.root, timeout: 4000 });
    if (lc.status === 0 && typeof lc.stdout === "string" && lc.stdout.trim()) {
      lastCommitAt = lc.stdout.trim().split(/\r?\n/)[0] ?? null;
    }
  }
  const lastTrailAt = trails.reduce<string | null>((acc, t) => {
    const stamp = t.ended || t.started || null;
    return stamp && (!acc || stamp > acc) ? stamp : acc;
  }, null);
  const latestStamp =
    lastTrailAt && lastCommitAt ? (lastTrailAt > lastCommitAt ? lastTrailAt : lastCommitAt) : (lastTrailAt || lastCommitAt);
  let openInboxItems = 0;
  try {
    openInboxItems = listInboxItems(p.root).items.filter((i) => i.status === "open").length;
  } catch {
    openInboxItems = 0;
  }
  let openProposals = 0;
  try {
    openProposals = listProposals(config).proposals.filter((x) => x.status === "pending").length;
  } catch {
    openProposals = 0;
  }

  const granularity = {
    trajectory: {
      steps_total: stepsTotal,
      productive,
      exploratory,
      execution,
      corrective,
      other,
      exploration_ratio: productive > 0 ? round2(exploratory / productive) : null,
      stuck_loops: stuckLoops,
      provenance: "derived" as const,
      cannot_tell: "shell command intent (command strings are not classified here)",
    },
    context_health: {
      distinct_files_read: distinctFilesRead.size,
      files_read_3plus: rereadFiles3Plus.size,
      reread_rate: distinctFilesRead.size > 0 ? round3(rereadFiles3Plus.size / distinctFilesRead.size) : null,
      late_drift_ratio: earlyFailures > 0 ? round2(lateFailures / earlyFailures) : null,
      provenance: "proxy" as const,
      proxy_for: "context loss and late-session degradation",
      cannot_tell: "whether a file changed between reads or whether late steps were simply harder",
    },
    governance_engagement: {
      contract_status: contractPresent ? ("present" as const) : ("absent" as const),
      skills_status: skillsCount > 0 ? ("present" as const) : ("absent" as const),
      skills_count: skillsCount,
      verify_runs: trails.reduce((n, t) => n + t.checks.length, 0),
      sessions_touching_code: sessionsTouchingCode,
      sessions_reading_contract: sessionsReadingContract,
      sessions_contract_first: sessionsContractFirst,
      sessions_contract_after_or_unseen: Math.max(0, sessionsTouchingCode - sessionsContractFirst),
      contract_engagement_rate:
        contractPresent && sessionsTouchingCode > 0 ? round3(sessionsContractFirst / sessionsTouchingCode) : null,
      doc_reads: docReads,
      doc_edits: docEdits,
      source_edits: sourceEdits,
      doc_to_code_ratio: sourceEdits > 0 ? round2(docReads / sourceEdits) : null,
      skill_invocations: skillInvocations,
      provenance: "observed" as const,
      cannot_tell: "whether the contract or skills were injected silently into the system prompt without an explicit read tool call, or whether consulted rules were followed",
    },
    recovery: {
      tool_failures: toolFailures,
      recovered_failures: recoveredFailures,
      blocked_failures: blockedFailures,
      undetermined_failures: undeterminedFailures,
      recovery_rate:
        recoveredFailures + blockedFailures > 0
          ? round3(recoveredFailures / (recoveredFailures + blockedFailures))
          : null,
      test_events: testEvents,
      test_activity_share: stepsTotal > 0 ? round3(testEvents / stepsTotal) : null,
      sessions_editing_without_tests: sessionsEditingWithoutTests,
      provenance: "derived" as const,
      cannot_tell: "whether shell failures recovered (shell steps carry no file target and are excluded as undetermined_failures) or whether a later tool success was semantically correct",
    },
    cadence: {
      commits_30d: commits30d,
      last_commit_at: lastCommitAt,
      last_trail_at: lastTrailAt,
      freshness_confidence: freshnessConfidence(latestStamp),
      open_inbox_items: openInboxItems,
      open_proposals: openProposals,
      provenance: "observed" as const,
      cannot_tell: "external project trackers (Jira, Planner, M365) outside git history and .gnomon-inbox/",
    },
  };
  const byLocality = Object.fromEntries(
    (["local", "cloud", "unknown"] as const).map((loc) => {
      const mine = turns.filter((t) => t.locality === loc);
      const durations = mine.map((t) => t.duration_ms).filter((d): d is number => d !== null).sort((a, b) => a - b);
      return [
        loc,
        {
          buckets: Object.fromEntries(BUCKETS.map((b) => [b, mine.filter((t) => t.bucket === b).length])),
          answered: mine.filter((t) => t.stop_reason === "answered").length,
          median_ms: durations.length ? durations[Math.floor(durations.length / 2)] : null,
          ...tally(mine)[loc],
        },
      ];
    })
  );
  const days = new Map<string, { day: string; local: number; cloud: number; unknown: number }>();
  for (const t of turns) {
    const day = (t.ts ?? "").slice(0, 10);
    if (!day) continue;
    const d = days.get(day) ?? { day, local: 0, cloud: 0, unknown: 0 };
    d[t.locality] += (t.tokens_in ?? 0) + (t.tokens_out ?? 0);
    days.set(day, d);
  }
  const models = new Map<string, { model: string; locality: Locality; turns: number; tokens_in: number; tokens_out: number; unmetered: number }>();
  for (const t of turns) {
    const k = `${t.model}\u0000${t.locality}`;
    const m = models.get(k) ?? { model: t.model || "(unrecorded)", locality: t.locality, turns: 0, tokens_in: 0, tokens_out: 0, unmetered: 0 };
    m.turns++;
    m.tokens_in += t.tokens_in ?? 0;
    m.tokens_out += t.tokens_out ?? 0;
    if (t.tokens_in === null && t.tokens_out === null) m.unmetered++;
    models.set(k, m);
  }
  return {
    turns: turns.length,
    by_locality: byLocality,
    stop_reasons: countBy(turns, (t) => t.stop_reason || "unrecorded"),
    by_day: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-30),
    by_model: [...models.values()].sort((a, b) => b.tokens_in + b.tokens_out - (a.tokens_in + a.tokens_out)),
    recent: turns.slice(-200).map((t) => ({
      ts: t.ts,
      trail: t.trail,
      role: t.role,
      model: t.model,
      locality: t.locality,
      bucket: t.bucket,
      code: t.code,
      stop_reason: t.stop_reason,
      duration_ms: t.duration_ms,
      tokens_in: t.tokens_in,
      tokens_out: t.tokens_out,
    })),
    granularity,
    spend: {
      recorded: false,
      note: "No gnomon record carries a price, so spend is unknown, never $0. Tokens per model are below to price yourself.",
    },
  };
}

// ---------------------------------------------------------------------------
// Contracts: the project's own gate, and the harness's recorded evidence
// ---------------------------------------------------------------------------

/** The gnomon source checkout this code runs from, if it runs from one (an npm install has none). */
export function harnessSourceRoot(from: string = fileURLToPath(import.meta.url)): string | null {
  const root = resolve(dirname(from), "..", "..", "..");
  const pkg = join(root, "packages", "gnomon-cli", "package.json");
  try {
    const name = (JSON.parse(readFileSync(pkg, "utf-8")) as { name?: string }).name;
    if (name !== "gnomon-harness") return null;
  } catch {
    return null;
  }
  return existsSync(join(root, "scripts", "property_suites.mjs")) ? root : null;
}

/**
 * The five model-free suites, as `scripts/property_suites.mjs` holds them: the
 * file each one writes, and the published figure. Read from the committed
 * result, never run on page load (the five take ~20 s).
 */
export const PROPERTY_SUITES = [
  {
    id: "surface-fidelity",
    name: "Surface-hash fidelity",
    question: "Does every change that alters behaviour move the surface hash?",
    dir: "benchmarks/surface-fidelity",
    prefix: "result",
    published: "16/16",
    unit: "paths",
  },
  {
    id: "degradation-contract",
    name: "Degradations announced",
    question: "When gnomon falls back, clamps or times out, does it say so and record it?",
    dir: "benchmarks/degradation-contract",
    prefix: "result",
    published: "17/17",
    unit: "paths",
  },
  {
    id: "fault-disclosure",
    name: "Faults disclosed",
    question: "When something goes wrong, is the operator told?",
    dir: "benchmarks/fault-disclosure",
    prefix: "result",
    published: "8/8",
    unit: "faults",
  },
  {
    id: "silent-success",
    name: "Silent successes",
    question: "Does anything report success while the thing underneath failed?",
    dir: "benchmarks/silent-success",
    prefix: "result",
    published: "0/11",
    unit: "decision points",
  },
  {
    id: "determinism",
    name: "Determinism",
    question: "Does the same surface decide the same behaviour, on any machine?",
    dir: "benchmarks/results/determinism-2026-08-31",
    prefix: "results",
    published: "10/10",
    unit: "cases",
  },
] as const;

/** The newest committed result file: `<prefix>-YYYY-MM-DD.json` beats `<prefix>.json`. */
function newestResult(dir: string, prefix: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f === `${prefix}.json` || new RegExp(`^${prefix}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(f));
  const dated = files.filter((f) => f !== `${prefix}.json`).sort();
  const pick = dated.length ? dated[dated.length - 1]! : files.includes(`${prefix}.json`) ? `${prefix}.json` : null;
  return pick ? join(dir, pick) : null;
}

function suiteFigure(id: string, doc: unknown): { hit: number; total: number } | null {
  const rows = (Array.isArray(doc) ? doc : (doc as { rows?: unknown[] })?.rows) as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(rows)) return null;
  const count = (f: (r: Record<string, unknown>) => boolean): number => rows.filter(f).length;
  switch (id) {
    case "surface-fidelity":
      return { hit: Number((doc as { summary?: { faithful?: number } }).summary?.faithful ?? 0), total: rows.length };
    case "degradation-contract":
      return { hit: count((r) => r.complete === true), total: rows.length };
    case "fault-disclosure":
      return { hit: count((r) => r.disclosed === true), total: rows.length };
    case "silent-success":
      return { hit: count((r) => r.falsely_successful === true), total: rows.length };
    case "determinism":
      return { hit: count((r) => r.correct === true), total: rows.length };
    default:
      return null;
  }
}

/**
 * README's status line, by the pattern `.gnomon/ci.sh` reads it with. The line
 * is a block quote that wraps, so its `> ` markers are taken out first.
 */
export function readmeTestCounts(readme: string): Record<string, number> | null {
  const flat = readme.replace(/\n>\s?/g, " ");
  const m = /([\d,]+) TypeScript tests .*?and ([\d,]+) Rust tests [^*]*\*\*([\d,]+) total\*\*/s.exec(flat);
  if (!m) return null;
  const n = (s: string) => Number(s.replace(/,/g, ""));
  const out: Record<string, number> = { typescript: n(m[1]!), rust: n(m[2]!), total: n(m[3]!) };
  const pkg = /\(([\d,]+) core, ([\d,]+) cli, ([\d,]+)\s+natives, ([\d,]+) tui\)/.exec(flat);
  if (pkg) Object.assign(out, { core: n(pkg[1]!), cli: n(pkg[2]!), natives: n(pkg[3]!), tui: n(pkg[4]!) });
  return out;
}

/**
 * CONTRACTS.md: each numbered section and the fixtures and tests its Fixture
 * lines name. An unnumbered `##` heading inside a section (§1's
 * `stop_reason`) belongs to the numbered section before it.
 */
export function contractClauses(contracts: string): Array<{ section: string; title: string; fixtures: string[]; tests: string[] }> {
  const sections: Array<{ section: string; title: string; text: string }> = [];
  for (const part of contracts.split(/^## /m).slice(1)) {
    const head = /^(\d+[a-z]?)\.\s+(.+)$/.exec(part.split("\n")[0] ?? "");
    if (head) sections.push({ section: head[1]!, title: head[2]!.replace(/`/g, ""), text: part });
    else if (sections.length) sections[sections.length - 1]!.text += `\n## ${part}`;
  }
  const out: Array<{ section: string; title: string; fixtures: string[]; tests: string[] }> = [];
  for (const s of sections) {
    const paths: string[] = [];
    for (const m of s.text.matchAll(/\*\*Fixtures?\*\*/g)) {
      const para = s.text.slice(m.index).split(/\n\s*\n/)[0] ?? "";
      paths.push(...[...para.matchAll(/`([^`\s]+\.(?:json|ts|sh|mjs|toml))`/g)].map((x) => x[1]!));
    }
    if (!paths.length) continue;
    out.push({
      section: s.section,
      title: s.title,
      fixtures: [...new Set(paths.filter((x) => x.startsWith("conformance/")))],
      tests: [...new Set(paths.filter((x) => /\.test\.ts$/.test(x)))],
    });
  }
  return out;
}

export function contractsView(p: DashboardProject, opts: { sourceRoot?: string | null } = {}): Record<string, unknown> {
  let verify: Record<string, unknown> = { declared: false };
  if (p.hasSurface) {
    try {
      const v = resolveVerify(configOf(p));
      if (v) verify = { declared: true, command: v.command, after: v.after, test_must_fail_first: v.test_must_fail_first };
    } catch {
      verify = { declared: false, problem: "the surface does not load" };
    }
  }
  const src = opts.sourceRoot === undefined ? harnessSourceRoot() : opts.sourceRoot;
  const base = { harness: harnessBuild(), verify, source: src ? { available: true } : { available: false } };
  if (!src) return base;

  const suites = PROPERTY_SUITES.map((s) => {
    const file = newestResult(join(src, s.dir), s.prefix);
    let figure: { hit: number; total: number } | null = null;
    if (file) {
      try {
        figure = suiteFigure(s.id, JSON.parse(readFileSync(file, "utf-8")));
      } catch {
        figure = null;
      }
    }
    const [ph, pt] = s.published.split("/").map(Number);
    return {
      id: s.id,
      name: s.name,
      question: s.question,
      unit: s.unit,
      published: s.published,
      file: file ? relativeTo(src, file) : null,
      hit: figure?.hit ?? null,
      total: figure?.total ?? null,
      // The recorded file agrees with the published figure. Not "the suite
      // passes now": that is `node scripts/property_suites.mjs`, which CI runs.
      matches_published: figure ? figure.hit === ph && figure.total === pt : false,
    };
  });
  const read = (rel: string): string => {
    try {
      return readFileSync(join(src, rel), "utf-8");
    } catch {
      return "";
    }
  };
  const clauses = contractClauses(read("docs/CONTRACTS.md")).map((c) => ({
    ...c,
    fixtures: c.fixtures.map((f) => ({ path: f, exists: existsSync(join(src, f)) })),
  }));
  return {
    ...base,
    suites,
    tests: readmeTestCounts(read("README.md")),
    clauses,
  };
}

// ---------------------------------------------------------------------------
// Inbox: work items flagged for a harness (gnomon-core inbox.ts)
// ---------------------------------------------------------------------------

/** Read-only: the items in `<project>/.gnomon-inbox/`, newest first, with counts. */
export function inboxView(p: DashboardProject): Record<string, unknown> {
  const { items, problems } = listInboxItems(p.root);
  const counts = { open: 0, acknowledged: 0, resolved: 0 };
  for (const i of items) counts[i.status]++;
  return { dir: INBOX_DIR, targets: [...INBOX_TARGETS], counts, items: [...items].reverse(), problems };
}

/**
 * Read-only: the proposals to change `.gnomon/` (proposals.ts), newest first,
 * each with its exact diff. `before` is the file as it is now, so the page can
 * show what changes; `moved` says the file is no longer what the proposal was
 * written against (an accept would be refused).
 */
export function proposalsView(p: DashboardProject): Record<string, unknown> {
  const config = configOf(p);
  const { proposals, problems } = listProposals(config);
  const counts = { pending: 0, accepted: 0, rejected: 0 };
  for (const x of proposals) counts[x.status]++;
  const shown = [...proposals].reverse().map((x) => ({
    ...x,
    paths: proposalPaths(x),
    diff: x.diff.map((d) => {
      let before: string | null = null;
      let now: string | null = null;
      try {
        const file = join(config.gnomonDir, ...d.path.split("/"));
        if (lstatSync(file).isFile()) {
          const raw = readFileSync(file);
          before = raw.toString("utf-8");
          now = sha256Hex(raw);
        }
      } catch {
        // Absent: a new file.
      }
      return { ...d, before, moved: now !== d.before_sha256 };
    }),
  }));
  // The recent `gnomon improve` runs, so the page can say what produced the proposals and what a run spent.
  const runs = listImproveRuns(config, 5).map((r) => ({
    run: r.run, mode: r.mode, candidates: r.mined.candidates, proposals: r.proposals.length,
    accepted_by_policy: r.policy.accepted.length, probe: r.probe.spec ? `${r.probe.spec}, k = ${r.probe.k}` : "none",
    role: r.role ? r.role.name : null, budget: r.budget, problems: r.problems.slice(0, 5),
  }));
  return { dir: PROPOSALS_DIR, counts, proposals: shown, problems, improve_runs: runs };
}

// ---------------------------------------------------------------------------
// Setup: what the surface declares today
// ---------------------------------------------------------------------------

export function setupView(p: DashboardProject | undefined): Record<string, unknown> {
  if (!p || !p.hasSurface) return { roles: [], note: "No project with a .gnomon/ is selected." };
  const config = configOf(p);
  const roles = listRoles(config).map((role) => {
    try {
      const r = routeRole(config, role);
      const cls = r.target.url ? endpointClass(r.target.url) : { where: "unknown", provider: "" };
      return { role, model: r.model, endpoint: r.target.endpoint ?? "", where: cls.where, provider: cls.provider };
    } catch (err) {
      return { role, model: "", endpoint: "", where: "unknown", provider: "", problem: err instanceof Error ? err.message : String(err) };
    }
  });
  return { roles, model_url_override: Boolean(process.env.GNOMON_MODEL_URL) };
}
