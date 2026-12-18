/**
 * Anytime-Valid Sequential Stopping for Paired `gnomon eval` / `gnomon ablate` Runs.
 *
 * Wraps `createEProcess` (sequential_eprocess.ts) to monitor discordant paired
 * outcomes `(basePass !== candidatePass)` cell-by-cell and stop early the
 * instant a candidate surface is mathematically certified superior (`promote`)
 * or inferior/futile (`reject`) under strict anytime-valid error bounds
 * (`alpha`, `beta`) — with zero peeking / multiple-testing inflation.
 *
 * Zero third-party runtime dependencies.
 */

import { createEProcess } from "./sequential_eprocess.js";

export interface PairedOutcome {
  id: string;
  basePass: boolean;
  candidatePass: boolean;
}

export type SequentialAblateVerdict = "superior" | "inferior" | "futile" | "inconclusive";

export interface SequentialAblateOptions {
  /** Anytime-valid Type-I error bound for certifying superiority or regression (default 0.05). */
  alpha?: number;
  /** Type-II error bound for early futility stopping (default 0.10). */
  beta?: number;
  /** Target discordant win-rate to detect (default 0.80 vs null parity 0.50). */
  p1?: number;
  /** Minimum total pairs evaluated before allowing early futility stop (default 6). */
  minPairs?: number;
}

export interface SequentialAblateResult {
  verdict: SequentialAblateVerdict;
  totalPairs: number;
  cellsEvaluated: number;
  cellsSaved: number;
  speedupFactor: number;
  discordantWins: number;
  discordantLosses: number;
  ties: number;
  anytimeP: number;
  eValueSup: number;
  eValueInf: number;
  stoppedEarly: boolean;
}

export function evaluateSequentialPairs(
  pairs: ReadonlyArray<PairedOutcome>,
  opts: SequentialAblateOptions = {}
): SequentialAblateResult {
  const alpha = opts.alpha ?? 0.05;
  const beta = opts.beta ?? 0.1;
  const p1 = opts.p1 ?? 0.8;
  const minPairs = Math.max(1, opts.minPairs ?? 6);

  // Two-sided Bonferroni-split anytime-valid e-processes on discordant pairs:
  //   supEP tests H1: candidate wins discordant pairs at rate p1 > 0.5
  //   infEP tests H1: base wins discordant pairs at rate p1 > 0.5 (regression)
  const supEP = createEProcess({ p0: 0.5, p1, alpha: alpha / 2, beta });
  const infEP = createEProcess({ p0: 0.5, p1, alpha: alpha / 2, beta });

  let cellsEvaluated = 0;
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let verdict: SequentialAblateVerdict = "inconclusive";
  let stoppedEarly = false;

  for (const pair of pairs) {
    cellsEvaluated++;
    if (pair.basePass === pair.candidatePass) {
      ties++;
    } else if (pair.candidatePass && !pair.basePass) {
      wins++;
      supEP.update(1);
      infEP.update(0);
    } else {
      losses++;
      supEP.update(0);
      infEP.update(1);
    }

    const sState = supEP.state();
    const iState = infEP.state();

    if (sState.decision === "reject_h0") {
      verdict = "superior";
      stoppedEarly = cellsEvaluated < pairs.length;
      break;
    }
    if (iState.decision === "reject_h0") {
      verdict = "inferior";
      stoppedEarly = cellsEvaluated < pairs.length;
      break;
    }
    if (
      cellsEvaluated >= minPairs &&
      sState.decision === "accept_h0" &&
      iState.decision === "accept_h0"
    ) {
      verdict = "futile";
      stoppedEarly = cellsEvaluated < pairs.length;
      break;
    }
  }

  const sFinal = supEP.state();
  const iFinal = infEP.state();
  const cellsSaved = Math.max(0, pairs.length - cellsEvaluated);
  const speedupFactor =
    cellsEvaluated > 0 ? +(pairs.length / cellsEvaluated).toFixed(2) : 1;
  const anytimeP = Math.min(1, 2 * Math.min(sFinal.anytimeP, iFinal.anytimeP));

  return {
    verdict,
    totalPairs: pairs.length,
    cellsEvaluated,
    cellsSaved,
    speedupFactor,
    discordantWins: wins,
    discordantLosses: losses,
    ties,
    anytimeP: +anytimeP.toFixed(4),
    eValueSup: +sFinal.eValue.toFixed(3),
    eValueInf: +iFinal.eValue.toFixed(3),
    stoppedEarly,
  };
}
