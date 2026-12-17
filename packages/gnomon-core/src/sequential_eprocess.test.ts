import { describe, it, expect } from "vitest";
import { createEProcess, calibrateConformalThreshold } from "./sequential_eprocess.js";

describe("sequential e-process & split-conformal calibration", () => {
  it("createEProcess rejects H0 early on strong positive lift without peeking inflation", () => {
    const ep = createEProcess({ p0: 0.5, p1: 0.8, alpha: 0.05, beta: 0.1 });
    let stoppedAt = -1;
    for (let i = 1; i <= 20; i++) {
      const s = ep.update(1);
      if (s.decision === "reject_h0" && stoppedAt === -1) stoppedAt = i;
    }
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThanOrEqual(8);
    expect(ep.state().anytimeP).toBeLessThanOrEqual(0.05);
  });

  it("createEProcess certifies futility (accept_h0) early on losing candidate", () => {
    const ep = createEProcess({ p0: 0.5, p1: 0.8, alpha: 0.05, beta: 0.1 });
    let stoppedAt = -1;
    for (let i = 1; i <= 15; i++) {
      const s = ep.update(0);
      if (s.decision === "accept_h0" && stoppedAt === -1) stoppedAt = i;
    }
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThanOrEqual(5);
    expect(ep.state().decision).toBe("accept_h0");
  });

  it("createEProcess rejects invalid parameter ranges", () => {
    expect(() => createEProcess({ p0: 0.5, p1: 0.5 })).toThrow();
    expect(() => createEProcess({ alpha: 0 })).toThrow();
    expect(() => createEProcess({ beta: 1 })).toThrow();
  });

  it("calibrateConformalThreshold bounds false-escalation rate by alpha on calibration negatives", () => {
    const pairs = Array.from({ length: 40 }, (_, i) => ({
      score: i / 40,
      shouldEscalate: false,
    })).concat([
      { score: 0.96, shouldEscalate: true },
      { score: 0.99, shouldEscalate: true },
    ]);
    const cal = calibrateConformalThreshold(pairs, 0.05);
    expect(cal.nNegatives).toBe(40);
    expect(cal.empiricalFpr).toBeLessThanOrEqual(0.05);
    expect(cal.threshold).toBeGreaterThanOrEqual(0.95);
  });

  it("calibrateConformalThreshold handles empty negative sets safely", () => {
    const cal = calibrateConformalThreshold([{ score: 0.9, shouldEscalate: true }], 0.05);
    expect(cal.nNegatives).toBe(0);
    expect(cal.threshold).toBe(1);
    expect(cal.empiricalFpr).toBe(0);
  });
});
