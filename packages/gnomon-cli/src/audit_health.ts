/**
 * `gnomon audit health` (`gnomon.health/1`): metadata-only project health and
 * visual sensemaking primitives over verified audit trails.
 *
 * Synthesizes two principles:
 * - Honest nulls & provenance on the wire (from agenticobservabilitystack):
 *   every ratio is `null` when its denominator is empty (never `0`), every
 *   presence check is three-state (`present | absent | unknown`), untargeted
 *   shell failures are excluded from the failure-recovery denominator, and
 *   every gauge declares `provenance: "observed" | "derived" | "proxy"`.
 * - Health-by-cause plain-language findings (from rihmastoai):
 *   ranks concrete, actionable next steps ("what to fix first") that any UI
 *   (Gnomon Dashboard, Rihmasto's Mycelium, or an enterprise control plane) can
 *   render directly without parsing raw JSONL trails.
 *
 * Strictly metadata-only: prompts, completions, tool results, and file
 * contents are never emitted, even when a trail carries `record = "full"`.
 * Deterministic, offline, and zero third-party runtime dependencies.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { loadConfig, resolveAudit, resolveVerify, verifyTrail } from "gnomon-core";
import { buildMetricsReport, NON_SESSION_MODES } from "./metrics.js";
import { scanPath } from "./audit_scan.js";
import { surfaceGitStatus } from "./dashboard_data.js";

export const HEALTH_SCHEMA = "gnomon.health/1";
export const HEALTH_EXIT = { clean: 0, finding: 2, couldNotRun: 10 } as const;
export const HEALTH_DEFAULT_LAST = 50;

export const PROVENANCES = ["observed", "derived", "proxy"] as const;
export type Provenance = (typeof PROVENANCES)[number];

export const HEALTH_STATUSES = ["ok", "watch", "action_needed", "unknown"] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export const PRESENCE_STATES = ["present", "absent", "unknown"] as const;
export type PresenceState = (typeof PRESENCE_STATES)[number];

export const HEALTH_DIMENSIONS = [
  "rework_and_hotspots",
  "recovery_and_verification",
  "context_and_efficiency",
  "governance_and_integrity",
  "brownfield_and_next_actions",
] as const;
export type HealthDimension = (typeof HEALTH_DIMENSIONS)[number];

export const FINDING_SEVERITIES = ["action_needed", "watch", "info"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

const WRITE_TOOLS = new Set(["write", "edit"]);
const TARGETED_TOOLS = new Set(["write", "edit", "read", "glob", "grep"]);
const CONTRACT_DOCS = ["AGENTS.md", "CLAUDE.md", join(".gnomon", "system.md"), "README.md"];

export interface HealthGauge {
  value: number | null;
  unit: "ratio" | "count";
  provenance: Provenance;
  status: HealthStatus;
  denominator: number | null;
  basis: string;
}

export interface FileHotspot {
  path: string;
  writes: number;
  reads: number;
  sessions: number;
}

export interface SkillUsage {
  skill: string;
  count: number;
}

export interface HealthFinding {
  id: string;
  severity: FindingSeverity;
  dimension: HealthDimension;
  title: string;
  cause: string;
  recommended_action: string;
  command: string;
}

export interface ProjectHealthReport {
  schema: typeof HEALTH_SCHEMA;
  project: string;
  overall_status: HealthStatus;
  window: { last: number; trails_seen: number; sessions: number; guarded_sessions: number };
  metadata_only: true;
  rework_and_hotspots: {
    edited_files: number;
    reworked_files: number;
    reread_events: number;
    total_reads: number;
    rework_rate: HealthGauge;
    reread_ratio: HealthGauge;
    hotspots: FileHotspot[];
  };
  recovery_and_verification: {
    mutating_sessions: number;
    verified_mutating_sessions: number;
    unverified_mutating_sessions: number;
    recovered_failures: number;
    unrecovered_failures: number;
    undetermined_failures: number;
    verification_rate: HealthGauge;
    failure_recovery_rate: HealthGauge;
  };
  context_and_efficiency: {
    prompt_tokens: number;
    cached_tokens: number;
    cache_hit_rate: HealthGauge;
    compaction_events: number;
    stall_signals: number;
    think_cap_hits: number;
    context_drift_findings: number;
    skill_invocations: number;
    top_skills: SkillUsage[];
  };
  governance_and_integrity: {
    chains_verified: number;
    chains_broken: number;
    unsealed_trails: number;
    surface_hashes_seen: string[];
    contract_status: PresenceState;
    verify_declared: PresenceState;
    high_severity_scan_findings: number;
    below_verdict_calls: number;
    refusal_rate: HealthGauge;
    guarded_hosts: Record<string, { sessions: number; calls: number; deny: number; ask: number; below_verdict: number }>;
  };
  brownfield_and_next_actions: {
    git_dirty_files: number | null;
    findings: HealthFinding[];
  };
  excluded: Array<{ trail: string; problem: string }>;
  exit: number;
}

const round4 = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1e4) / 1e4 : null;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function normalizeFileTarget(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\n") || trimmed.length > 260) return null;
  // Never emit URLs or raw shell command lines as file hotspot labels.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return null;
  const cleaned = posix.normalize(trimmed.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (!cleaned || cleaned === "." || cleaned === "..") return null;
  return cleaned;
}

function readJsonlRecords(path: string): Array<Record<string, any>> | null {
  try {
    return readFileSync(path, "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Record<string, any>);
  } catch {
    return null;
  }
}

function detectContractStatus(dir: string): PresenceState {
  if (!existsSync(dir)) return "unknown";
  if (!existsSync(join(dir, ".gnomon", "config.toml"))) return "unknown";
  return CONTRACT_DOCS.some((rel) => existsSync(join(dir, rel))) ? "present" : "absent";
}

function rankSeverity(s: FindingSeverity): number {
  return s === "action_needed" ? 0 : s === "watch" ? 1 : 2;
}

function makeGauge(
  value: number | null,
  unit: "ratio" | "count",
  provenance: Provenance,
  status: HealthStatus,
  denominator: number | null,
  basis: string,
): HealthGauge {
  return { value, unit, provenance, status, denominator, basis };
}

export function buildProjectHealthReport(dir: string, opts: { last?: number } = {}): ProjectHealthReport {
  const last = Math.max(1, Math.floor(opts.last ?? HEALTH_DEFAULT_LAST));
  const config = loadConfig(dir);
  const audit = resolveAudit(config);
  const metrics = buildMetricsReport(dir, { last });

  const scan = existsSync(audit.dir)
    ? scanPath(audit.dir)
    : { findings: [] as Array<{ rule: string; severity: string }> };

  // Collect verified agent trail records in the same window as metrics.
  const verifiedTrailNames = new Set(metrics.sessions.map((s) => s.trail));
  const allTrailFiles = existsSync(audit.dir)
    ? readdirSync(audit.dir)
        .filter((f) => f.endsWith(".jsonl") && verifiedTrailNames.has(f))
        .map((f) => ({ f, t: statSync(join(audit.dir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t || (a.f < b.f ? 1 : -1))
        .map((x) => x.f)
    : [];

  const fileStats = new Map<string, { writes: number; reads: number; sessions: Set<string> }>();
  const reworkedSet = new Set<string>();
  const skillCounts = new Map<string, number>();

  let totalReads = 0;
  let rereadEvents = 0;
  let recoveredFailures = 0;
  let unrecoveredFailures = 0;
  let undeterminedFailures = 0;
  let promptTokens = 0;
  let cachedTokens = 0;
  let compactionEvents = 0;
  let thinkCapHits = 0;
  let skillInvocations = 0;

  for (const trailName of allTrailFiles) {
    const fullPath = join(audit.dir, trailName);
    const v = verifyTrail(fullPath);
    if (!v.ok) continue;
    const records = readJsonlRecords(fullPath);
    if (!records) continue;
    const start = records.find((r) => r.kind === "session_start");
    if (!start || (NON_SESSION_MODES as readonly string[]).includes(start.mode)) continue;

    const sessionReads = new Map<string, number>();
    const sessionWrites = new Map<string, number>();
    const toolEvents: Array<{ tool: string; target: string | null; failed: boolean; succeeded: boolean }> = [];

    for (const r of records) {
      if (r.kind === "model_call") {
        const pt = num(r.prompt_tokens);
        const ct = num(r.cached_tokens);
        promptTokens += pt;
        if (typeof r.cached_tokens === "number" && Number.isFinite(r.cached_tokens) && ct >= 0) {
          cachedTokens += Math.min(ct, pt > 0 ? pt : ct);
        }
      } else if (r.kind === "compaction" || r.kind === "context_compaction") {
        compactionEvents++;
      } else if (r.kind === "think_cap") {
        thinkCapHits++;
      } else if (r.kind === "skill_use") {
        skillInvocations++;
        const sName =
          typeof r.skill === "string" && r.skill.trim()
            ? r.skill.trim()
            : typeof r.name === "string" && r.name.trim()
              ? r.name.trim()
              : "unknown";
        skillCounts.set(sName, (skillCounts.get(sName) ?? 0) + 1);
      } else if (r.kind === "tool_call") {
        const tool = typeof r.tool === "string" ? r.tool : "";
        const target = TARGETED_TOOLS.has(tool) ? normalizeFileTarget(r.target) : null;
        const bucket = typeof r.bucket === "string" ? r.bucket : "";
        const code = typeof r.code === "number" ? r.code : null;
        const failed = bucket === "failure" || (code !== null && code !== 0 && bucket !== "refusal");
        const succeeded = bucket === "result" || (code === 0 && bucket !== "refusal" && bucket !== "failure");

        if (target && WRITE_TOOLS.has(tool)) {
          const entry = fileStats.get(target) ?? { writes: 0, reads: 0, sessions: new Set<string>() };
          entry.writes++;
          entry.sessions.add(trailName);
          fileStats.set(target, entry);
          sessionWrites.set(target, (sessionWrites.get(target) ?? 0) + 1);
        } else if (target && tool === "read") {
          const entry = fileStats.get(target) ?? { writes: 0, reads: 0, sessions: new Set<string>() };
          entry.reads++;
          entry.sessions.add(trailName);
          fileStats.set(target, entry);
          totalReads++;
          const prev = sessionReads.get(target) ?? 0;
          if (prev >= 1) rereadEvents++;
          sessionReads.set(target, prev + 1);
        }

        toolEvents.push({ tool, target, failed, succeeded });
      }
    }

    for (const [path, w] of sessionWrites.entries()) {
      if (w >= 3) reworkedSet.add(path);
    }

    // Failure recovery: untargeted shell failures are excluded from the denominator.
    for (let i = 0; i < toolEvents.length; i++) {
      const ev = toolEvents[i]!;
      if (!ev.failed) continue;
      if (ev.tool === "bash" || !ev.target) {
        undeterminedFailures++;
        continue;
      }
      let recovered = false;
      for (let j = i + 1; j < toolEvents.length; j++) {
        const next = toolEvents[j]!;
        if (next.target === ev.target && next.succeeded) {
          recovered = true;
          break;
        }
      }
      if (recovered) recoveredFailures++;
      else unrecoveredFailures++;
    }
  }

  // Also count files reworked across the entire window (>= 3 writes total).
  let editedFiles = 0;
  for (const [path, st] of fileStats.entries()) {
    if (st.writes > 0) {
      editedFiles++;
      if (st.writes >= 3) reworkedSet.add(path);
    }
  }
  const reworkedFiles = reworkedSet.size;
  const reworkRateVal = round4(reworkedFiles, editedFiles);
  const reworkStatus: HealthStatus =
    reworkRateVal === null ? "unknown" : reworkRateVal >= 0.4 ? "action_needed" : reworkRateVal >= 0.2 ? "watch" : "ok";

  const rereadVal = round4(rereadEvents, totalReads);
  const rereadStatus: HealthStatus = rereadVal === null ? "unknown" : rereadVal >= 0.45 ? "watch" : "ok";

  const hotspots: FileHotspot[] = [...fileStats.entries()]
    .map(([path, st]) => ({ path, writes: st.writes, reads: st.reads, sessions: st.sessions.size }))
    .sort((a, b) => b.writes * 2 + b.reads - (a.writes * 2 + a.reads) || (a.path < b.path ? -1 : 1))
    .slice(0, 5);

  // Verification & recovery.
  const mutatingSessions = metrics.sessions.filter((s) => s.process.writes > 0).length;
  const verifiedMutating = metrics.sessions.filter((s) => s.process.writes > 0 && s.process.verified_after_last_write === true).length;
  const unverifiedMutating = mutatingSessions - verifiedMutating;
  const verificationVal = round4(verifiedMutating, mutatingSessions);
  const verificationStatus: HealthStatus =
    verificationVal === null ? "unknown" : verificationVal < 0.5 ? "action_needed" : verificationVal < 0.85 ? "watch" : "ok";

  const recoveryDenom = recoveredFailures + unrecoveredFailures;
  const recoveryVal = round4(recoveredFailures, recoveryDenom);
  const recoveryStatus: HealthStatus =
    recoveryVal === null ? "unknown" : recoveryVal < 0.5 ? "action_needed" : recoveryVal < 0.85 ? "watch" : "ok";

  // Context & efficiency.
  const cacheHitVal = round4(cachedTokens, promptTokens);
  const cacheHitStatus: HealthStatus = cacheHitVal === null ? "unknown" : cacheHitVal < 0.3 ? "watch" : "ok";
  const stallSignals = metrics.totals.stall_signals;
  const contextDriftFindings = scan.findings.filter((f) => f.rule === "cumulative_drift").length;
  const topSkills: SkillUsage[] = [...skillCounts.entries()]
    .map(([skill, count]) => ({ skill, count }))
    .sort((a, b) => b.count - a.count || (a.skill < b.skill ? -1 : 1))
    .slice(0, 5);

  // Governance & integrity.
  const chainsVerified = metrics.sessions.length + metrics.guarded.sessions.length;
  const chainsBroken = metrics.excluded.length;
  const unsealedTrails = metrics.totals.unsealed;
  const hashSet = new Set<string>();
  for (const s of metrics.sessions) if (s.surface_hash) hashSet.add(s.surface_hash);
  for (const g of metrics.guarded.sessions) if (g.surface_hash) hashSet.add(g.surface_hash);
  const surfaceHashesSeen = [...hashSet].sort();

  const contractStatus = detectContractStatus(dir);
  const verifyDeclared: PresenceState = resolveVerify(config) ? "present" : "absent";
  const highSeverityScanFindings = scan.findings.filter((f) => f.severity === "high").length;

  const belowByHost = new Map<string, number>();
  for (const g of metrics.guarded.sessions) {
    const h = g.host ?? "unknown";
    belowByHost.set(h, (belowByHost.get(h) ?? 0) + g.below_verdict);
  }
  const guardedHosts: ProjectHealthReport["governance_and_integrity"]["guarded_hosts"] = {};
  for (const [host, counts] of Object.entries(metrics.guarded.totals.by_host)) {
    guardedHosts[host] = { ...counts, below_verdict: belowByHost.get(host) ?? 0 };
  }

  const totalCalls = metrics.totals.tool_calls.n + metrics.guarded.totals.calls;
  const totalRefusals = (metrics.totals.tool_calls.by_bucket.refusal ?? 0) + (metrics.guarded.totals.decisions.deny ?? 0);
  const refusalVal = round4(totalRefusals, totalCalls);
  const refusalStatus: HealthStatus = refusalVal === null ? "unknown" : "ok";

  // Brownfield readiness & ranked findings (Health-by-Cause).
  let gitDirtyFiles: number | null = null;
  try {
    const st = surfaceGitStatus(dir);
    gitDirtyFiles = st === null ? null : st.length;
  } catch {
    gitDirtyFiles = null;
  }

  const findings: HealthFinding[] = [];
  if (chainsBroken > 0) {
    findings.push({
      id: "broken_audit_chain",
      severity: "action_needed",
      dimension: "governance_and_integrity",
      title: `${chainsBroken} audit trail(s) failed integrity verification`,
      cause: `Tampered or unreadable trail(s) were excluded from health metrics so unverified records cannot skew results.`,
      recommended_action: "Verify which sequence number broke and inspect or resolve the trail before trusting metrics.",
      command: "gnomon audit verify",
    });
  }
  if (highSeverityScanFindings > 0) {
    findings.push({
      id: "high_severity_scan",
      severity: "action_needed",
      dimension: "governance_and_integrity",
      title: `${highSeverityScanFindings} high-severity trajectory scan finding(s)`,
      cause: "Multi-step audit scan flagged suspicious sequences (such as exfiltration, staging, or guard evasion).",
      recommended_action: "Review the flagged sequence steps offline before merging or deploying changes.",
      command: "gnomon audit scan --min-severity high",
    });
  }
  if (unverifiedMutating > 0) {
    const sev: FindingSeverity = verificationVal !== null && verificationVal < 0.5 ? "action_needed" : "watch";
    findings.push({
      id: "unverified_writes",
      severity: sev,
      dimension: "recovery_and_verification",
      title: `${unverifiedMutating} of ${mutatingSessions} mutating session(s) lack passing post-write verification`,
      cause: "Files were written or edited without a passing [verify] run after the final edit.",
      recommended_action: "Run the project verification check now and consider enabling require_exec_after_last_write.",
      command: "gnomon doctor verify",
    });
  }
  if (unrecoveredFailures > 0) {
    const sev: FindingSeverity = recoveryVal !== null && recoveryVal < 0.5 ? "action_needed" : "watch";
    findings.push({
      id: "unrecovered_failures",
      severity: sev,
      dimension: "recovery_and_verification",
      title: `${unrecoveredFailures} targeted tool failure(s) were never recovered`,
      cause: "A targeted file/search tool call failed without a subsequent succeeding call on the same target in that session (shell failures excluded).",
      recommended_action: "Inspect failure attribution across recent sessions to spot recurring blockers.",
      command: "gnomon audit attribute",
    });
  }
  if (reworkRateVal !== null && reworkRateVal >= 0.2) {
    const top = hotspots[0];
    findings.push({
      id: "rework_hotspots",
      severity: reworkRateVal >= 0.4 ? "action_needed" : "watch",
      dimension: "rework_and_hotspots",
      title: `${reworkedFiles} of ${editedFiles} edited file(s) show repeated rework`,
      cause: top
        ? `Repeated edits concentrated around ${top.path} (${top.writes} write/edit call(s), ${top.reads} read(s)).`
        : "Multiple files received 3 or more write/edit calls within the window.",
      recommended_action: "Review the hotspot file and split complex instructions or add a targeted [verify] test.",
      command: "gnomon audit metrics",
    });
  }
  if (contextDriftFindings > 0 || stallSignals > 0) {
    findings.push({
      id: "context_drift",
      severity: "watch",
      dimension: "context_and_efficiency",
      title: `Context drift or stall signals detected (${contextDriftFindings} drift, ${stallSignals} stall)`,
      cause: "Long trajectories showed cumulative write-to-verify drift or repeated stall signals.",
      recommended_action: "Scan recent trails and inspect compaction/adaptive-gate settings.",
      command: "gnomon audit scan",
    });
  }
  if (metrics.guarded.totals.below_verdict > 0) {
    findings.push({
      id: "below_verdict_governance",
      severity: "watch",
      dimension: "governance_and_integrity",
      title: `${metrics.guarded.totals.below_verdict} guarded call(s) ran below rule verdict`,
      cause: "A lowered [governance] level (observe/advise) allowed calls that the rule itself would have refused or gated.",
      recommended_action: "Review host posture and decide whether to raise [governance] level to prevent.",
      command: "gnomon security",
    });
  }
  if (verifyDeclared === "absent") {
    findings.push({
      id: "missing_verify_command",
      severity: "watch",
      dimension: "brownfield_and_next_actions",
      title: "No [verify] command declared in .gnomon/",
      cause: "Without a declared check command, Gnomon cannot verify changes automatically after edits.",
      recommended_action: "Declare a [verify] command or initialize with --preset adaptive.",
      command: "gnomon init --preset adaptive",
    });
  }
  if (chainsVerified === 0 && chainsBroken === 0) {
    findings.push({
      id: "no_verified_sessions",
      severity: "info",
      dimension: "brownfield_and_next_actions",
      title: "No verified sessions recorded yet",
      cause: "Rates are reported as unknown (null), never zero, until at least one audited session exists.",
      recommended_action: "Run a session or install a guard hook to begin recording metadata-only health signals.",
      command: "gnomon launch",
    });
  }

  findings.sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity) || (a.id < b.id ? -1 : 1));

  const hasAction = findings.some((f) => f.severity === "action_needed");
  const hasWatch = findings.some((f) => f.severity === "watch");
  const overallStatus: HealthStatus = hasAction
    ? "action_needed"
    : hasWatch
      ? "watch"
      : chainsVerified === 0
        ? "unknown"
        : "ok";

  return {
    schema: HEALTH_SCHEMA,
    project: dir,
    overall_status: overallStatus,
    window: {
      last,
      trails_seen: metrics.window.trails_seen,
      sessions: metrics.sessions.length,
      guarded_sessions: metrics.guarded.sessions.length,
    },
    metadata_only: true,
    rework_and_hotspots: {
      edited_files: editedFiles,
      reworked_files: reworkedFiles,
      reread_events: rereadEvents,
      total_reads: totalReads,
      rework_rate: makeGauge(
        reworkRateVal,
        "ratio",
        "derived",
        reworkStatus,
        editedFiles,
        "distinct edited files with >= 3 write/edit calls divided by total edited files",
      ),
      reread_ratio: makeGauge(
        rereadVal,
        "ratio",
        "proxy",
        rereadStatus,
        totalReads,
        "within-session repeated reads of the same file divided by total targeted reads (proxy for context loss)",
      ),
      hotspots,
    },
    recovery_and_verification: {
      mutating_sessions: mutatingSessions,
      verified_mutating_sessions: verifiedMutating,
      unverified_mutating_sessions: unverifiedMutating,
      recovered_failures: recoveredFailures,
      unrecovered_failures: unrecoveredFailures,
      undetermined_failures: undeterminedFailures,
      verification_rate: makeGauge(
        verificationVal,
        "ratio",
        "derived",
        verificationStatus,
        mutatingSessions,
        "mutating sessions with a passing [verify] after the final write divided by mutating sessions",
      ),
      failure_recovery_rate: makeGauge(
        recoveryVal,
        "ratio",
        "derived",
        recoveryStatus,
        recoveryDenom,
        "recovered targeted failures divided by (recovered + unrecovered); shell failures excluded as undetermined",
      ),
    },
    context_and_efficiency: {
      prompt_tokens: promptTokens,
      cached_tokens: cachedTokens,
      cache_hit_rate: makeGauge(
        cacheHitVal,
        "ratio",
        "observed",
        cacheHitStatus,
        promptTokens,
        "reported cached_tokens divided by reported prompt_tokens across verified model calls",
      ),
      compaction_events: compactionEvents,
      stall_signals: stallSignals,
      think_cap_hits: thinkCapHits,
      context_drift_findings: contextDriftFindings,
      skill_invocations: skillInvocations,
      top_skills: topSkills,
    },
    governance_and_integrity: {
      chains_verified: chainsVerified,
      chains_broken: chainsBroken,
      unsealed_trails: unsealedTrails,
      surface_hashes_seen: surfaceHashesSeen,
      contract_status: contractStatus,
      verify_declared: verifyDeclared,
      high_severity_scan_findings: highSeverityScanFindings,
      below_verdict_calls: metrics.guarded.totals.below_verdict,
      refusal_rate: makeGauge(
        refusalVal,
        "ratio",
        "observed",
        refusalStatus,
        totalCalls,
        "refused tool calls and guard denials divided by total tool/guard calls",
      ),
      guarded_hosts: guardedHosts,
    },
    brownfield_and_next_actions: {
      git_dirty_files: gitDirtyFiles,
      findings,
    },
    excluded: metrics.excluded,
    exit: hasAction ? HEALTH_EXIT.finding : HEALTH_EXIT.clean,
  };
}

function fmtPct(g: HealthGauge): string {
  return g.value === null ? "n/a" : `${(g.value * 100).toFixed(1)}%`;
}

export function formatProjectHealth(r: ProjectHealthReport): string[] {
  const lines: string[] = [];
  lines.push(`gnomon audit health (${r.schema}) — ${r.overall_status.toUpperCase()}`);
  lines.push(`  project: ${r.project}  (metadata only; last ${r.window.last} per kind)`);
  lines.push(
    `  sessions: ${r.window.sessions} agent, ${r.window.guarded_sessions} guarded, ${r.governance_and_integrity.chains_broken} broken chain(s)`,
  );
  lines.push("");
  lines.push("Dimensions:");
  lines.push(
    `  rework rate:       ${fmtPct(r.rework_and_hotspots.rework_rate).padEnd(7)} [${r.rework_and_hotspots.rework_rate.provenance}] (${r.rework_and_hotspots.reworked_files}/${r.rework_and_hotspots.edited_files} edited files)`,
  );
  lines.push(
    `  reread ratio:      ${fmtPct(r.rework_and_hotspots.reread_ratio).padEnd(7)} [${r.rework_and_hotspots.reread_ratio.provenance}] (${r.rework_and_hotspots.reread_events}/${r.rework_and_hotspots.total_reads} reads)`,
  );
  lines.push(
    `  verification rate: ${fmtPct(r.recovery_and_verification.verification_rate).padEnd(7)} [${r.recovery_and_verification.verification_rate.provenance}] (${r.recovery_and_verification.verified_mutating_sessions}/${r.recovery_and_verification.mutating_sessions} mutating sessions)`,
  );
  lines.push(
    `  failure recovery:  ${fmtPct(r.recovery_and_verification.failure_recovery_rate).padEnd(7)} [${r.recovery_and_verification.failure_recovery_rate.provenance}] (${r.recovery_and_verification.recovered_failures}/${r.recovery_and_verification.recovered_failures + r.recovery_and_verification.unrecovered_failures} targeted; ${r.recovery_and_verification.undetermined_failures} shell undetermined)`,
  );
  lines.push(
    `  cache hit rate:    ${fmtPct(r.context_and_efficiency.cache_hit_rate).padEnd(7)} [${r.context_and_efficiency.cache_hit_rate.provenance}] (${r.context_and_efficiency.cached_tokens}/${r.context_and_efficiency.prompt_tokens} prompt tok)`,
  );
  lines.push(
    `  refusal rate:      ${fmtPct(r.governance_and_integrity.refusal_rate).padEnd(7)} [${r.governance_and_integrity.refusal_rate.provenance}]`,
  );
  lines.push(
    `  contract/verify:   contract=${r.governance_and_integrity.contract_status}, verify=${r.governance_and_integrity.verify_declared}, hashes=${r.governance_and_integrity.surface_hashes_seen.length}`,
  );
  if (r.rework_and_hotspots.hotspots.length) {
    lines.push("");
    lines.push("Hotspots:");
    for (const h of r.rework_and_hotspots.hotspots) {
      lines.push(`  ${h.path} — ${h.writes} write(s), ${h.reads} read(s) across ${h.sessions} session(s)`);
    }
  }
  lines.push("");
  lines.push("What to fix first:");
  for (const f of r.brownfield_and_next_actions.findings) {
    lines.push(`  [${f.severity}] ${f.title}`);
    lines.push(`    -> ${f.recommended_action}  (${f.command})`);
  }
  return lines;
}
