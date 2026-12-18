import { describe, expect, it } from "vitest";
import { evaluateSequentialPairs, type PairedOutcome } from "./ablate_sequential.js";

describe("anytime-valid sequential ablation stopping", () => {
  it("stops early and certifies superiority on a clearly better candidate", () => {
    const pairs: PairedOutcome[] = Array.from({ length: 62 }, (_, i) => ({
      id: `t-${i}`,
      basePass: i % 3 === 0,
      candidatePass: true, // wins every discordant pair
    }));
    const res = evaluateSequentialPairs(pairs, { alpha: 0.05, beta: 0.1, p1: 0.8 });
    expect(res.verdict).toBe("superior");
    expect(res.stoppedEarly).toBe(true);
    expect(res.cellsEvaluated).toBeLessThan(20);
    expect(res.speedupFactor).toBeGreaterThan(3);
    expect(res.anytimeP).toBeLessThanOrEqual(0.05);
  });

  it("stops early and certifies regression on a clearly worse candidate", () => {
    const pairs: PairedOutcome[] = Array.from({ length: 62 }, (_, i) => ({
      id: `t-${i}`,
      basePass: true,
      candidatePass: i % 3 === 0, // loses every discordant pair
    }));
    const res = evaluateSequentialPairs(pairs, { alpha: 0.05, beta: 0.1, p1: 0.8 });
    expect(res.verdict).toBe("inferior");
    expect(res.stoppedEarly).toBe(true);
    expect(res.cellsEvaluated).toBeLessThan(20);
    expect(res.cellsSaved).toBeGreaterThan(40);
  });

  it("stops early for futility when candidate and base trade wins 50/50", () => {
    const pairs: PairedOutcome[] = Array.from({ length: 62 }, (_, i) => ({
      id: `t-${i}`,
      basePass: i % 2 === 0,
      candidatePass: i % 2 === 1,
    }));
    const res = evaluateSequentialPairs(pairs, { alpha: 0.05, beta: 0.1, p1: 0.8, minPairs: 6 });
    expect(res.verdict).toBe("futile");
    expect(res.stoppedEarly).toBe(true);
    expect(res.cellsEvaluated).toBeLessThan(35);
  });

  it("controls empirical Type-I false-promotion error <= alpha under 200 null Monte Carlo sweeps", () => {
    // Deterministic LCG PRNG so CI is 100% reproducible
    let seed = 0x12345678;
    const rand = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    let falsePromotions = 0;
    const runs = 200;
    for (let r = 0; r < runs; r++) {
      const pairs: PairedOutcome[] = Array.from({ length: 62 }, (_, i) => {
        const tie = rand() < 0.5;
        if (tie) return { id: `t-${i}`, basePass: true, candidatePass: true };
        const candWin = rand() < 0.5;
        return { id: `t-${i}`, basePass: !candWin, candidatePass: candWin };
      });
      const res = evaluateSequentialPairs(pairs, { alpha: 0.05, beta: 0.1, p1: 0.8 });
      if (res.verdict === "superior" || res.verdict === "inferior") falsePromotions++;
    }
    expect(falsePromotions / runs).toBeLessThanOrEqual(0.05);
  });
});
