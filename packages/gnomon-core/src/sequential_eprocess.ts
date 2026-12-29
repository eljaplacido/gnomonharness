/**
 * Anytime-Valid Sequential Testing (E-Processes / Wald SPRT) and
 * Split-Conformal Risk Control for gnomon ablation & escalation routing.
 *
 * Zero third-party dependencies.
 *
 * 1. `createEProcess`: monitors binary outcomes (e.g. paired A/B wins in
 *    `gnomon ablate`, or step-level futility signals during a turn) at every
 *    observation with strict anytime-valid Type-I error bound `alpha` (no
 *    peeking / multiple-testing inflation).
 * 2. `calibrateConformalThreshold`: distribution-free finite-sample split
 *    conformal calibration over held-out calibration scores so that the
 *    false-positive (false-escalation) rate on exchangeable new runs is
 *    bounded by `alpha`.
 */

export type EProcessDecision = "continue" | "reject_h0" | "accept_h0";

export interface EProcessOptions {
  /** Null success/win probability (default 0.5 for paired A/B parity). */
  p0?: number;
  /** Alternative probability to detect (must differ from p0; default 0.75). */
  p1?: number;
  /** Anytime-valid Type-I error bound (0 < alpha < 1; default 0.05). */
  alpha?: number;
  /** Optional Type-II error bound for early futility / accept_h0 (default 0.10). */
  beta?: number;
}

export interface EProcessState {
  n: number;
  successes: number;
  /** Current e-value (likelihood ratio product, >= 0). */
  eValue: number;
  /** Log e-value (sum of log likelihood ratios). */
  logE: number;
  /** Anytime-valid p-value: min(1, 1 / max(eValue, 1)). */
  anytimeP: number;
  decision: EProcessDecision;
}

export interface EProcess {
  update(outcome: boolean | 0 | 1): EProcessState;
  state(): EProcessState;
}

export function createEProcess(opts: EProcessOptions = {}): EProcess {
  const p0 = opts.p0 ?? 0.5;
  const p1 = opts.p1 ?? 0.75;
  const alpha = opts.alpha ?? 0.05;
  const beta = opts.beta ?? 0.1;
  if (!(p0 > 0 && p0 < 1) || !(p1 > 0 && p1 < 1) || p0 === p1) {
    throw new RangeError("createEProcess requires 0 < p0, p1 < 1 and p0 !== p1");
  }
  if (!(alpha > 0 && alpha < 1) || !(beta > 0 && beta < 1)) {
    throw new RangeError("createEProcess requires 0 < alpha, beta < 1");
  }
  const upperLog = Math.log(1 / alpha);
  const lowerLog = Math.log(beta / (1 - alpha));
  const llr1 = Math.log(p1 / p0);
  const llr0 = Math.log((1 - p1) / (1 - p0));

  let n = 0;
  let successes = 0;
  let logE = 0;
  let maxLogE = 0;

  const snapshot = (): EProcessState => {
    const eValue = Math.exp(Math.min(700, logE));
    const maxE = Math.exp(Math.min(700, maxLogE));
    const anytimeP = Math.min(1, 1 / Math.max(1, maxE));
    let decision: EProcessDecision = "continue";
    if (logE >= upperLog) decision = "reject_h0";
    else if (logE <= lowerLog) decision = "accept_h0";
    return { n, successes, eValue, logE, anytimeP, decision };
  };

  return {
    update(outcome: boolean | 0 | 1): EProcessState {
      const hit = outcome === true || outcome === 1;
      n++;
      if (hit) {
        successes++;
        logE += llr1;
      } else {
        logE += llr0;
      }
      if (logE > maxLogE) maxLogE = logE;
      return snapshot();
    },
    state: snapshot,
  };
}

export interface ConformalCalibration {
  /** Calibrated score threshold: escalate when score >= threshold. */
  threshold: number;
  /** Number of negative (solvable-locally) calibration examples used. */
  nNegatives: number;
  /** Target false-escalation bound alpha. */
  alpha: number;
  /** Empirical false-escalation rate on the calibration negatives. */
  empiricalFpr: number;
}

/**
 * Distribution-free finite-sample split-conformal calibration for escalation
 * routing: given `(score, shouldEscalate)` pairs from a held-out calibration
 * set, finds the smallest threshold `tau` such that at most `alpha` of
 * `shouldEscalate === false` (solvable-locally) runs score `>= tau` using
 * the finite-sample conformal quantile `ceil((n + 1) * (1 - alpha)) / n`.
 */
export function calibrateConformalThreshold(
  pairs: ReadonlyArray<{ score: number; shouldEscalate: boolean }>,
  alpha = 0.05
): ConformalCalibration {
  if (!(alpha > 0 && alpha < 1)) {
    throw new RangeError("calibrateConformalThreshold requires 0 < alpha < 1");
  }
  const negScores = pairs
    .filter((p) => !p.shouldEscalate && Number.isFinite(p.score))
    .map((p) => p.score)
    .sort((a, b) => a - b);
  const n = negScores.length;
  if (n === 0) {
    return { threshold: 1, nNegatives: 0, alpha, empiricalFpr: 0 };
  }
  // Conformal index (1-based): k = ceil((n + 1) * (1 - alpha))
  const k = Math.ceil((n + 1) * (1 - alpha));
  const threshold = k > n ? negScores[n - 1]! + 1e-6 : negScores[k - 1]!;
  const fp = negScores.filter((s) => s >= threshold).length;
  return {
    threshold,
    nNegatives: n,
    alpha,
    empiricalFpr: +(fp / n).toFixed(4),
  };
}

// ---------------------------------------------------------------------------
// Phase 4: Multi-tier (T0 -> T4) conformal micro-router
// ---------------------------------------------------------------------------

export const ROUTING_TIERS = [
  "T0_deterministic",
  "T1_micro_local",
  "T2_workhorse_local",
  "T3_heavy_local",
  "T4_frontier_cloud",
] as const;
export type RoutingTierId = (typeof ROUTING_TIERS)[number];

export const ROUTING_OP_KINDS = [
  "boilerplate_filter",
  "log_digest",
  "context_compaction",
  "explore_locate",
  "routine_edit",
  "complex_patch",
  "ambiguous_architecture",
] as const;
export type RoutingOpKind = (typeof ROUTING_OP_KINDS)[number];

export interface MultiTierObservation {
  tier: RoutingTierId;
  opKind: RoutingOpKind;
  failed: boolean;
}

export interface MultiTierCalibrationRow {
  tier: RoutingTierId;
  opKind: RoutingOpKind;
  n: number;
  failures: number;
  /** Finite-sample split-conformal upper failure-risk bound `(failures + 1) / (n + 1)`. */
  riskUpperBound: number;
  admissible: boolean;
}

export interface MultiTierRouteDecision {
  tier: RoutingTierId;
  opKind: RoutingOpKind;
  reason: string;
  riskUpperBound: number;
}

const DEFAULT_MIN_TIER_BY_OP: Record<RoutingOpKind, RoutingTierId> = {
  boilerplate_filter: "T0_deterministic",
  log_digest: "T1_micro_local",
  context_compaction: "T1_micro_local",
  explore_locate: "T2_workhorse_local",
  routine_edit: "T2_workhorse_local",
  complex_patch: "T3_heavy_local",
  ambiguous_architecture: "T4_frontier_cloud",
};

/** Classify an agent step or tool operation into one of 7 routing classes. */
export function classifyRoutingOpKind(input: {
  role?: string;
  toolName?: string;
  outputBytes?: number;
  editRetries?: number;
  verifyFailed?: boolean;
}): RoutingOpKind {
  const role = (input.role ?? "").toLowerCase();
  const tool = (input.toolName ?? "").toLowerCase();
  const bytes = input.outputBytes ?? 0;
  const retries = input.editRetries ?? 0;

  if (role === "architect" || (role === "plan" && retries >= 2)) return "ambiguous_architecture";
  if (bytes >= 8192 && (tool === "bash" || tool === "read" || tool === "grep")) return "log_digest";
  if (tool === "ls" || tool === "glob" || tool === "list_dir" || tool === "status") return "boilerplate_filter";
  if (role === "summary" || role === "compact") return "context_compaction";
  if (retries >= 2 || (input.verifyFailed && retries >= 1)) return "complex_patch";
  if (tool === "edit" || tool === "write") return "routine_edit";
  if (role === "verifier" || role === "critique") return "complex_patch";
  return "explore_locate";
}

/**
 * Calibrate finite-sample split-conformal risk bounds per `(tier, opKind)` cell.
 * A tier is admissible for an `opKind` when `(failures + 1) / (n + 1) <= alpha`.
 */
export function calibrateMultiTierConformal(
  observations: ReadonlyArray<MultiTierObservation>,
  alpha = 0.05
): MultiTierCalibrationRow[] {
  if (!(alpha > 0 && alpha < 1)) {
    throw new RangeError("calibrateMultiTierConformal requires 0 < alpha < 1");
  }
  const buckets = new Map<string, { tier: RoutingTierId; opKind: RoutingOpKind; n: number; failures: number }>();
  for (const obs of observations) {
    const key = `${obs.tier}|${obs.opKind}`;
    const cur = buckets.get(key) ?? { tier: obs.tier, opKind: obs.opKind, n: 0, failures: 0 };
    cur.n++;
    if (obs.failed) cur.failures++;
    buckets.set(key, cur);
  }
  const rows: MultiTierCalibrationRow[] = [];
  for (const b of buckets.values()) {
    const riskUpperBound = Math.round(((b.failures + 1) / (b.n + 1)) * 10000) / 10000;
    rows.push({
      tier: b.tier,
      opKind: b.opKind,
      n: b.n,
      failures: b.failures,
      riskUpperBound,
      admissible: riskUpperBound <= alpha,
    });
  }
  return rows.sort(
    (a, b) =>
      ROUTING_TIERS.indexOf(a.tier) - ROUTING_TIERS.indexOf(b.tier) ||
      a.opKind.localeCompare(b.opKind)
  );
}

/**
 * Pick the lowest-cost tier in `T0 -> T4` satisfying the split-conformal risk
 * bound `<= alpha`, escalating immediately when an anytime-valid e-process
 * breaches `1 / alpha` or repeated edit/verify failures occur.
 */
export function selectMultiTierConformalRoute(input: {
  opKind: RoutingOpKind;
  editRetries?: number;
  verifyFailed?: boolean;
  eValue?: number;
  calibration?: ReadonlyArray<MultiTierCalibrationRow>;
  alpha?: number;
  allowCloud?: boolean;
}): MultiTierRouteDecision {
  const alpha = input.alpha ?? 0.05;
  const allowCloud = input.allowCloud !== false;
  const retries = input.editRetries ?? 0;
  const eValue = input.eValue ?? 1;
  const eThreshold = 1 / alpha;
  const baseTier = DEFAULT_MIN_TIER_BY_OP[input.opKind];

  // Hard sequential e-process escalation overrides cheap tiers immediately.
  if (eValue >= eThreshold || (input.verifyFailed && retries >= 2)) {
    const chosen: RoutingTierId = allowCloud ? "T4_frontier_cloud" : "T3_heavy_local";
    return {
      tier: chosen,
      opKind: input.opKind,
      reason: eValue >= eThreshold ? "eprocess_reject_h0" : "repeated_verify_failure",
      riskUpperBound: 0,
    };
  }

  const baseIdx = ROUTING_TIERS.indexOf(baseTier);
  const maxIdx = allowCloud ? ROUTING_TIERS.length - 1 : ROUTING_TIERS.length - 2;
  const cal = input.calibration ?? [];

  for (let i = baseIdx; i <= maxIdx; i++) {
    const tier = ROUTING_TIERS[i]!;
    const row = cal.find((r) => r.tier === tier && r.opKind === input.opKind);
    if (!row) {
      // No negative evidence recorded for this default cell: admit base tier.
      if (i === baseIdx) {
        return {
          tier,
          opKind: input.opKind,
          reason: "default_prior",
          riskUpperBound: 0,
        };
      }
      continue;
    }
    if (row.admissible) {
      return {
        tier,
        opKind: input.opKind,
        reason: i === baseIdx ? "conformal_base_ok" : "conformal_step_up",
        riskUpperBound: row.riskUpperBound,
      };
    }
  }

  const fallbackTier = ROUTING_TIERS[Math.min(maxIdx, Math.max(baseIdx, 2))]!;
  return {
    tier: allowCloud ? ROUTING_TIERS[maxIdx]! : fallbackTier,
    opKind: input.opKind,
    reason: allowCloud ? "conformal_cloud_rescue" : "local_ceiling",
    riskUpperBound: 1,
  };
}
