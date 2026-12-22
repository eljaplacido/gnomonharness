import { describe, it, expect } from "vitest";
import { computeObservationHash, evaluateComputerUseCall } from "./computer_use.js";

describe("governed computer-use policy contract (gnomon.computer_use/1)", () => {
  it("fails closed by default, blocks protected apps, out-of-bounds clicks, and secret typing", () => {
    const off = evaluateComputerUseCall({ action: "screenshot" }, { enabled: false }, "hash1");
    expect(off.decision).toBe("deny");
    expect(off.rule).toBe("computer_use:disabled");

    const pw = evaluateComputerUseCall(
      { action: "click", x: 100, y: 100, targetApp: "1Password" },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(pw.decision).toBe("deny");
    expect(pw.rule).toBe("computer_use:protected_app");

    const oob = evaluateComputerUseCall(
      { action: "click", x: 2500, y: 100 },
      { enabled: true, approval: "never", bounds: { width: 1920, height: 1080 } },
      "hash1"
    );
    expect(oob.decision).toBe("deny");
    expect(oob.rule).toBe("computer_use:out_of_bounds");

    const sec = evaluateComputerUseCall(
      { action: "type", text: "sk-proj-1234567890abcdef1234567890" },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(sec.decision).toBe("deny");
    expect(sec.rule).toBe("computer_use:secret_input");
  });

  it("enforces approval modes (always vs on_input) and emits deterministic SHA-256 audit digests", () => {
    const askAlways = evaluateComputerUseCall({ action: "screenshot" }, { enabled: true }, "hash1");
    expect(askAlways.decision).toBe("ask");

    const allowShot = evaluateComputerUseCall({ action: "screenshot" }, { enabled: true, approval: "on_input" }, "hash1");
    expect(allowShot.decision).toBe("allow");
    expect(allowShot.auditDigest).toMatch(/^[0-9a-f]{64}$/);

    const askClick = evaluateComputerUseCall(
      { action: "click", x: 50, y: 50, targetApp: "Firefox" },
      { enabled: true, approval: "on_input", bounds: { width: 1280, height: 720 }, allowApps: ["firefox"] },
      "hash1"
    );
    expect(askClick.decision).toBe("ask");
    expect(askClick.rule).toBe("computer_use:approval_on_input");
  });

  it("enforces NOCA observation-bound mutating actions and exempts read-only actions", () => {
    const obsA = computeObservationHash("frame-A");
    const obsB = computeObservationHash(Buffer.from("frame-B"));
    expect(obsA).toMatch(/^[0-9a-f]{64}$/);
    expect(obsA).not.toBe(obsB);

    // Missing observation hash denied when binding is required
    const missing = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20 },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(missing.decision).toBe("deny");
    expect(missing.rule).toBe("computer_use:observation_missing");

    // Stale observation hash denied
    const stale = evaluateComputerUseCall(
      { action: "type", text: "hello", expectedObservationHash: obsA },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsB },
      "hash1"
    );
    expect(stale.decision).toBe("deny");
    expect(stale.rule).toBe("computer_use:observation_stale");

    // Matching observation hash permitted (and digest reflects binding)
    const fresh = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20, expectedObservationHash: obsA },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(fresh.decision).toBe("allow");
    const unbound = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20 },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(unbound.decision).toBe("allow");
    expect(fresh.auditDigest).not.toBe(unbound.auditDigest);

    // Read-only actions are exempt from observation binding
    const shot = evaluateComputerUseCall(
      { action: "screenshot" },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(shot.decision).toBe("allow");
    const wait = evaluateComputerUseCall(
      { action: "wait" },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(wait.decision).toBe("allow");
  });
});
