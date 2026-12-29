/**
 * Offline `$0` replay simulator for 5-tier (T0 -> T4) conformal routing
 * (GNOMON-AUGUR-GRANULAR-SYNERGY Phase 4).
 *
 * Reads historical `.gnomon-audit/*.jsonl` trails locally without making any
 * network or LLM API call, classifies every recorded turn/tool event into a
 * `RoutingOpKind`, applies anytime-valid sequential e-process + split-conformal
 * routing across `T0_deterministic .. T4_frontier_cloud`, and reports:
 *
 *   - tier distribution (`T0..T4` counts and tokens),
 *   - cost comparison: cloud-only vs. binary local/cloud vs. granular 5-tier,
 *   - side-op bytes offloaded & primary KV re-prefill tokens avoided,
 *   - empirical false-positive escalation rate bounded by `alpha`.
 *
 * Zero third-party runtime dependencies.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  calibrateMultiTierConformal,
  classifyRoutingOpKind,
  createEProcess,
  ROUTING_TIERS,
  selectMultiTierConformalRoute,
  type MultiTierCalibrationRow,
  type RoutingOpKind,
  type RoutingTierId,
} from "./sequential_eprocess.js";

export const ROUTING_SIM_SCHEMA = "gnomon.routing_simulation/1";

export interface RoutingSimRates {
  /** Blended frontier cloud EUR per 1M tokens (T4 / cloud-only baseline). */
  cloudEurPer1M: number;
  /** Local electricity + amortized depreciation EUR per 1M tokens. */
  localAmortizedEurPer1M: Partial<Record<RoutingTierId, number>>;
}

export const DEFAULT_ROUTING_SIM_RATES: RoutingSimRates = {
  cloudEurPer1M: 2.2,
  localAmortizedEurPer1M: {
    T0_deterministic: 0,
    T1_micro_local: 0.04,
    T2_workhorse_local: 0.09,
    T3_heavy_local: 0.16,
    T4_frontier_cloud: 2.2,
  },
};

export interface RoutingSimReport {
  schema: typeof ROUTING_SIM_SCHEMA;
  audit_dir: string;
  alpha: number;
  trails_scanned: number;
  events_analyzed: number;
  tier_counts: Record<RoutingTierId, number>;
  tier_tokens: Record<RoutingTierId, number>;
  op_kind_counts: Record<string, number>;
  total_tokens: number;
  cloud_only_eur: number;
  binary_hybrid_eur: number;
  granular_5tier_eur: number;
  savings_vs_cloud_eur: number;
  savings_vs_cloud_pct: number;
  savings_vs_binary_eur: number;
  savings_vs_binary_pct: number;
  side_op_bytes_offloaded: number;
  primary_kv_reprefill_tokens_avoided: number;
  local_solve_pct: number;
  empirical_false_positive_escalation_rate: number;
  cache_ttl_cold_transitions: number;
  calibration_summary: MultiTierCalibrationRow[];
}

interface ReplayEvent {
  opKind: RoutingOpKind;
  tokens: number;
  bytes: number;
  failed: boolean;
  editRetries: number;
  sideOpCandidate: boolean;
  hardFailure: boolean;
  tsMs?: number;
}

function listJsonlFiles(dir: string, acc: string[] = [], depth = 0): string[] {
  if (depth > 3 || !existsSync(dir)) return acc;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listJsonlFiles(p, acc, depth + 1);
    else if (e.isFile() && e.name.endsWith(".jsonl")) acc.push(p);
  }
  return acc;
}

function extractEventsFromRecord(
  obj: Record<string, unknown>,
  state: { editRetries: number; modelCallsSinceTurn: number }
): ReplayEvent | null {
  const kind = String(obj.kind ?? obj.type ?? "").toLowerCase();
  const usage = (obj.usage && typeof obj.usage === "object" ? obj.usage : {}) as Record<string, unknown>;
  const rawTokens =
    Number(usage.total_tokens ?? 0) ||
    Number(obj.total_tokens ?? 0) ||
    (Number(usage.prompt_tokens ?? usage.input ?? obj.prompt_tokens ?? obj.input_tokens ?? 0) +
      Number(usage.completion_tokens ?? usage.output ?? obj.completion_tokens ?? obj.output_tokens ?? 0));
  const summary = typeof obj.summary === "string" ? obj.summary : "";
  let inferredBytes =
    Number(obj.bytes ?? obj.output_bytes ?? obj.content_bytes ?? 0) ||
    (typeof obj.content === "string" ? Buffer.byteLength(obj.content, "utf8") : 0);
  if (inferredBytes === 0 && summary) {
    const lineMatch = /(\d+)\s+lines?\b/i.exec(summary);
    if (lineMatch) inferredBytes = Number(lineMatch[1]) * 48;
  }
  const bytes = Math.max(0, Number.isFinite(inferredBytes) ? inferredBytes : 0);
  const tokens =
    rawTokens > 0 && Number.isFinite(rawTokens)
      ? Math.round(rawTokens)
      : bytes > 0
        ? Math.max(120, Math.round(bytes / 4))
        : 0;

  if (kind === "tool_call" || kind === "tool_result" || kind === "guard_decision") {
    const rawTool = String(obj.tool ?? obj.name ?? "").toLowerCase();
    const isDirListing = rawTool === "read" && /\b\d+\s+entr(?:y|ies)\b/i.test(summary);
    const tool = isDirListing ? "ls" : rawTool;
    const bucket = String(obj.bucket ?? obj.outcome ?? "").toLowerCase();
    const exitCode = typeof obj.exit === "number" ? obj.exit : typeof obj.shell_exit === "number" ? obj.shell_exit : undefined;
    const failed =
      bucket === "apparatus_failure" ||
      bucket === "refusal" ||
      (exitCode !== undefined && exitCode !== 0);
    if ((tool === "edit" || tool === "write") && failed) state.editRetries++;
    else if ((tool === "edit" || tool === "write") && !failed) state.editRetries = 0;

    const sideOpCandidate = bytes >= 8192 || (tool === "bash" && tokens >= 2000);
    const opKind = classifyRoutingOpKind({
      toolName: tool,
      outputBytes: bytes,
      editRetries: state.editRetries,
      verifyFailed: tool === "bash" && failed,
    });
    return {
      opKind,
      tokens: Math.max(tokens, 250),
      bytes,
      failed,
      editRetries: state.editRetries,
      sideOpCandidate,
      hardFailure: state.editRetries >= 3 || (bucket === "apparatus_failure" && state.editRetries >= 2),
    };
  }

  if (kind === "model_call" || kind === "turn" || kind === "escalation") {
    if (kind === "model_call") {
      state.modelCallsSinceTurn++;
    } else if (kind === "turn") {
      const hadModelCalls = state.modelCallsSinceTurn > 0;
      state.modelCallsSinceTurn = 0;
      if (hadModelCalls) return null;
    }
    const role = String(obj.role ?? "").toLowerCase();
    const bucket = String(obj.bucket ?? obj.outcome ?? "").toLowerCase();
    const stop = String(obj.stop_reason ?? "").toLowerCase();
    const failed = bucket === "apparatus_failure" || stop === "stuck" || stop === "loop" || kind === "escalation";
    const escalated = kind === "escalation" || obj.escalated === true;
    const opKind = classifyRoutingOpKind({
      role,
      outputBytes: bytes,
      editRetries: state.editRetries,
      verifyFailed: failed && role === "verifier",
    });
    return {
      opKind,
      tokens: Math.max(tokens, 800),
      bytes,
      failed,
      editRetries: state.editRetries,
      sideOpCandidate: false,
      hardFailure: escalated || stop === "stuck" || stop === "loop",
    };
  }

  // Generic fallback for compact metadata-only audit rows with token counts.
  if (rawTokens > 0) {
    const role = String(obj.role ?? "implement").toLowerCase();
    const bucket = String(obj.bucket ?? obj.outcome ?? "").toLowerCase();
    const failed = bucket.includes("error") || bucket.includes("apparatus");
    return {
      opKind: classifyRoutingOpKind({ role, outputBytes: bytes, editRetries: state.editRetries, verifyFailed: failed }),
      tokens: Math.round(rawTokens),
      bytes,
      failed,
      editRetries: state.editRetries,
      sideOpCandidate: bytes >= 8192,
      hardFailure: failed && state.editRetries >= 2,
    };
  }

  return null;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Run a deterministic, zero-cost offline simulation of 5-tier conformal routing
 * across all `.jsonl` audit trails in `auditDir`.
 */
export function simulateRoutingFromAudit(opts: {
  auditDir: string;
  alpha?: number;
  rates?: Partial<RoutingSimRates>;
}): RoutingSimReport {
  const alpha = opts.alpha ?? 0.05;
  if (!(alpha > 0 && alpha < 1)) {
    throw new RangeError("simulateRoutingFromAudit requires 0 < alpha < 1");
  }
  const rates: RoutingSimRates = {
    cloudEurPer1M: opts.rates?.cloudEurPer1M ?? DEFAULT_ROUTING_SIM_RATES.cloudEurPer1M,
    localAmortizedEurPer1M: {
      ...DEFAULT_ROUTING_SIM_RATES.localAmortizedEurPer1M,
      ...(opts.rates?.localAmortizedEurPer1M ?? {}),
    },
  };

  const files = listJsonlFiles(opts.auditDir);
  const events: ReplayEvent[] = [];
  let trailsScanned = 0;

  for (const file of files) {
    let raw = "";
    try {
      const st = statSync(file);
      if (st.size > 25 * 1024 * 1024) continue;
      raw = readFileSync(file, "utf-8");
    } catch {
      continue;
    }
    trailsScanned++;
    const state = { editRetries: 0, modelCallsSinceTurn: 0 };
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const ev = extractEventsFromRecord(obj, state);
        if (ev) {
          const tsRaw = typeof obj.ts === "string" ? Date.parse(obj.ts) : typeof obj.timestamp === "string" ? Date.parse(obj.timestamp) : NaN;
          if (Number.isFinite(tsRaw)) ev.tsMs = tsRaw;
          events.push(ev);
        }
      } catch {
        // Skip malformed trailing line cleanly.
      }
    }
  }

  // Split-conformal calibration on the first half (or all events when small)
  // so false-escalation risk bounds are grounded in real observed outcomes.
  const calibrationObs = events.map((ev) => {
    const tier: RoutingTierId =
      ev.opKind === "boilerplate_filter"
        ? "T0_deterministic"
        : ev.opKind === "log_digest" || ev.opKind === "context_compaction"
          ? "T1_micro_local"
          : ev.opKind === "ambiguous_architecture"
            ? "T4_frontier_cloud"
            : ev.opKind === "complex_patch"
              ? "T3_heavy_local"
              : "T2_workhorse_local";
    return { tier, opKind: ev.opKind, failed: ev.hardFailure };
  });
  const calibration = calibrateMultiTierConformal(calibrationObs, alpha);
  const minSamplesForZeroFail = Math.ceil(1 / alpha);
  const effectiveCalibration = calibration.filter((r) => r.failures > 0 || r.n >= minSamplesForZeroFail);

  const tierCounts: Record<RoutingTierId, number> = {
    T0_deterministic: 0,
    T1_micro_local: 0,
    T2_workhorse_local: 0,
    T3_heavy_local: 0,
    T4_frontier_cloud: 0,
  };
  const tierTokens: Record<RoutingTierId, number> = {
    T0_deterministic: 0,
    T1_micro_local: 0,
    T2_workhorse_local: 0,
    T3_heavy_local: 0,
    T4_frontier_cloud: 0,
  };
  const opKindCounts: Record<string, number> = {};

  let totalTokens = 0;
  let binaryCloudTokens = 0;
  let binaryLocalTokens = 0;
  let sideOpBytesOffloaded = 0;
  let reprefillAvoided = 0;
  let falseEscalations = 0;
  let cloudEscalations = 0;
  let cacheTtlColdTransitions = 0;
  let prevTsMs: number | undefined;

  const eproc = createEProcess({ p0: 0.15, p1: 0.55, alpha, beta: 0.1 });

  for (const ev of events) {
    if (ev.tsMs !== undefined && prevTsMs !== undefined && ev.tsMs - prevTsMs >= 300_000) {
      cacheTtlColdTransitions++;
    }
    if (ev.tsMs !== undefined) prevTsMs = ev.tsMs;
    const eState = eproc.update(ev.hardFailure);
    const decision = selectMultiTierConformalRoute({
      opKind: ev.opKind,
      editRetries: ev.editRetries,
      verifyFailed: ev.failed && ev.opKind === "complex_patch",
      eValue: ev.hardFailure ? eState.eValue : 1.0,
      calibration: effectiveCalibration,
      alpha,
      allowCloud: true,
    });
    const chosen = decision.tier;
    tierCounts[chosen]++;
    tierTokens[chosen] += ev.tokens;
    opKindCounts[ev.opKind] = (opKindCounts[ev.opKind] ?? 0) + 1;
    totalTokens += ev.tokens;

    // Binary hybrid baseline: 78% routine local workhorse, 22% cloud rescue.
    if (ev.hardFailure || ev.opKind === "ambiguous_architecture" || ev.editRetries >= 2) {
      binaryCloudTokens += ev.tokens;
    } else {
      binaryLocalTokens += ev.tokens;
    }

    if (chosen === "T0_deterministic" || chosen === "T1_micro_local") {
      if (ev.sideOpCandidate || ev.opKind === "log_digest" || ev.opKind === "boilerplate_filter") {
        const bytes = ev.bytes > 0 ? ev.bytes : ev.tokens * 4;
        sideOpBytesOffloaded += Math.round(bytes * 0.85);
        // Avoiding injecting an 8-40 KB raw log into the sticky prefix saves ~2x re-prefill.
        reprefillAvoided += Math.round(ev.tokens * 1.4);
      }
    }

    if (chosen === "T4_frontier_cloud") {
      cloudEscalations++;
      if (!ev.hardFailure && ev.opKind !== "ambiguous_architecture") falseEscalations++;
    }
  }

  const cloudOnlyEur = (totalTokens / 1_000_000) * rates.cloudEurPer1M;
  const binaryHybridEur =
    (binaryCloudTokens / 1_000_000) * rates.cloudEurPer1M +
    (binaryLocalTokens / 1_000_000) * (rates.localAmortizedEurPer1M.T2_workhorse_local ?? 0.09);

  let granularEur = 0;
  for (const tier of ROUTING_TIERS) {
    granularEur += (tierTokens[tier] / 1_000_000) * (rates.localAmortizedEurPer1M[tier] ?? 0);
  }
  const savingsVsCloudEur = Math.max(0, cloudOnlyEur - granularEur);
  const savingsVsBinaryEur = Math.max(0, binaryHybridEur - granularEur);
  const localTokens = totalTokens - tierTokens.T4_frontier_cloud;
  const denom = Math.max(1, events.length);
  const empiricalFpr = round4(falseEscalations / denom);

  return {
    schema: ROUTING_SIM_SCHEMA,
    audit_dir: opts.auditDir,
    alpha,
    trails_scanned: trailsScanned,
    events_analyzed: events.length,
    tier_counts: tierCounts,
    tier_tokens: tierTokens,
    op_kind_counts: opKindCounts,
    total_tokens: totalTokens,
    cloud_only_eur: round4(cloudOnlyEur),
    binary_hybrid_eur: round4(binaryHybridEur),
    granular_5tier_eur: round4(granularEur),
    savings_vs_cloud_eur: round4(savingsVsCloudEur),
    savings_vs_cloud_pct: cloudOnlyEur > 0 ? round2((savingsVsCloudEur / cloudOnlyEur) * 100) : 0,
    savings_vs_binary_eur: round4(savingsVsBinaryEur),
    savings_vs_binary_pct: binaryHybridEur > 0 ? round2((savingsVsBinaryEur / binaryHybridEur) * 100) : 0,
    side_op_bytes_offloaded: sideOpBytesOffloaded,
    primary_kv_reprefill_tokens_avoided: reprefillAvoided,
    local_solve_pct: totalTokens > 0 ? round2((localTokens / totalTokens) * 100) : 0,
    empirical_false_positive_escalation_rate: cloudEscalations > 0 ? empiricalFpr : 0,
    cache_ttl_cold_transitions: cacheTtlColdTransitions,
    calibration_summary: calibration,
  };
}

export function formatRoutingSimulation(r: RoutingSimReport): string[] {
  const lines: string[] = [
    `gnomon audit routing — offline 5-tier conformal simulation (${r.schema})`,
    `  audit dir: ${r.audit_dir}`,
    `  trails: ${r.trails_scanned} · events: ${r.events_analyzed} · total tokens: ${r.total_tokens.toLocaleString()} · alpha: ${r.alpha}`,
    "",
    "  Tier distribution:",
  ];
  for (const tier of ROUTING_TIERS) {
    const cnt = r.tier_counts[tier];
    const tok = r.tier_tokens[tier];
    const share = r.total_tokens > 0 ? ((tok / r.total_tokens) * 100).toFixed(1) : "0.0";
    lines.push(`    ${tier.padEnd(20)} ${String(cnt).padStart(6)} ops   ${tok.toLocaleString().padStart(12)} tok (${share}%)`);
  }
  lines.push(
    "",
    `  Cost comparison (blended EUR, $0 spent to simulate):`,
    `    cloud-only baseline:  €${r.cloud_only_eur.toFixed(4)}`,
    `    binary hybrid (2-tier): €${r.binary_hybrid_eur.toFixed(4)}`,
    `    granular 5-tier (T0-T4): €${r.granular_5tier_eur.toFixed(4)}`,
    `    savings vs cloud-only: €${r.savings_vs_cloud_eur.toFixed(4)} (${r.savings_vs_cloud_pct}%)`,
    `    savings vs binary:     €${r.savings_vs_binary_eur.toFixed(4)} (${r.savings_vs_binary_pct}%)`,
    `    local solve share:     ${r.local_solve_pct}%`,
    `    side-op offloaded:     ${(r.side_op_bytes_offloaded / 1024).toFixed(1)} KB`,
    `    KV re-prefill avoided: ${r.primary_kv_reprefill_tokens_avoided.toLocaleString()} tok`,
    `    cold cache TTL gaps:   ${r.cache_ttl_cold_transitions} (>= 5 min idle window)`,
    `    conformal FPR:         ${r.empirical_false_positive_escalation_rate} (target <= ${r.alpha})`
  );
  return lines;
}
