import { describe, it, expect } from "vitest";
import { evaluateComputerUseCall } from "./computer_use.js";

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
});
