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
