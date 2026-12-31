import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPreImageDiscriminating,
  choosePhaseStepDownEffort,
  findUntouchedCallSites,
  inspectDeadline,
  runFastEditSensor,
  smartIndentEdit,
} from "./hyp_lab.js";

describe("OPTIMA_APEX hyp_lab", () => {
  it("H2v2 catches bad .py, .json, .js, and .sh syntax and returns null when valid", () => {
    const td = mkdtempSync(join(tmpdir(), "apex-h2-"));
    try {
      if (process.platform !== "win32") {
        const shBad = join(td, "bad.sh");
        writeFileSync(shBad, "if true; then\n  echo hi\n");
        expect(runFastEditSensor(shBad, "if true; then\n  echo hi\n")).toMatch(/Shell syntax error/);
        const shOk = join(td, "ok.sh");
        writeFileSync(shOk, "if true; then\n  echo hi\nfi\n");
        expect(runFastEditSensor(shOk, "if true; then\n  echo hi\nfi\n")).toBeNull();
      }
      expect(runFastEditSensor(join(td, "a.json"), '{"bad": }')).toMatch(/JSON syntax error/);
      expect(runFastEditSensor(join(td, "a.json"), '{"ok": true}')).toBeNull();
      expect(runFastEditSensor(join(td, "a.py"), "def broken(:\n")).toMatch(/Python syntax error/);
      expect(runFastEditSensor(join(td, "a.py"), "def ok():\n    return 1\n")).toBeNull();
    } finally {
      rmSync(td, { recursive: true, force: true });
    }
  });

  it("H3v2 stays silent on single-file repos and reports untouched callers on multi-file repos", () => {
    const td = mkdtempSync(join(tmpdir(), "apex-h3-"));
    try {
      const f1 = join(td, "calc.py");
      writeFileSync(f1, "def compute_tax(x):\n    return x * 0.24\n");
      expect(findUntouchedCallSites(td, f1, ["+def compute_tax(x):"])).toBeNull();
      writeFileSync(join(td, "app.py"), "from calc import compute_tax\nprint(compute_tax(10))\n");
      const msg = findUntouchedCallSites(td, f1, ["+def compute_tax(x):"]);
      expect(msg).toMatch(/app\.py:1/);
    } finally {
      rmSync(td, { recursive: true, force: true });
    }
  });

  it("H4 applies uniform indent-delta smart edits", () => {
    const before = "class A:\n    def f(self):\n        x = 1\n        return x\n";
    const r = smartIndentEdit(before, "x = 1\nreturn x\n", "x = 2\nreturn x\n");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.tier).toBe("indent_delta");
      expect(r.delta).toBe(8);
      expect(r.after).toContain("        x = 2");
    }
  });

  it("H1v2 detects vacuous passing test against pre-image root and passes discriminating test", () => {
    const td = mkdtempSync(join(tmpdir(), "apex-h1-"));
    try {
      const mod = join(td, "m.py");
      writeFileSync(mod, "def add(a, b):\n    return a + b\n");
      writeFileSync(join(td, "t_vac.py"), "from m import add\nassert add(0, 0) == 0\n");
      const pre = new Map([[mod, "def add(a, b):\n    return a - b\n"]]);
      const pyBin = process.platform === "win32" ? "python" : "python3";
      expect(checkPreImageDiscriminating(td, pre, `${pyBin} t_vac.py`).discriminating).toBe(false);
      writeFileSync(join(td, "t_real.py"), "from m import add\nassert add(2, 3) == 5\n");
      expect(checkPreImageDiscriminating(td, pre, `${pyBin} t_real.py`).discriminating).toBe(true);
    } finally {
      rmSync(td, { recursive: true, force: true });
    }
  });

  it("H9v2 steps down only after exploration and clean edit/read tools", () => {
    expect(choosePhaseStepDownEffort("high", [{ name: "edit", failed: false }], false)).toBe("high");
    expect(choosePhaseStepDownEffort("high", [{ name: "edit", failed: true }], true)).toBe("high");
    expect(choosePhaseStepDownEffort("high", [{ name: "edit", failed: false }], true)).toBe("low");
  });

  it("H10 deadline_guard suppresses re-entry and triggers wrap-up note accurately", () => {
    const now = 1_000_000;
    const early = inspectDeadline({ started_at: now - 20_000, total_ms: 200_000 }, now);
    expect(early.allowOptionalReentry).toBe(true);
    expect(early.allowPostWriteGate).toBe(true);
    expect(early.shouldEmitWrapUpNote).toBe(false);
    const mid = inspectDeadline({ started_at: now - 135_000, total_ms: 200_000 }, now);
    expect(mid.allowOptionalReentry).toBe(false);
    expect(mid.allowPostWriteGate).toBe(true);
    const late = inspectDeadline({ started_at: now - 170_000, total_ms: 200_000 }, now);
    expect(late.allowOptionalReentry).toBe(false);
    expect(late.allowPostWriteGate).toBe(false);
    expect(late.shouldEmitWrapUpNote).toBe(true);
  });
});