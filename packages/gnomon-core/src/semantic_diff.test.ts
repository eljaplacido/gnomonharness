import { describe, expect, it } from "vitest";
import { analyzeSemanticDiff } from "./semantic_diff.js";

describe("semantic diff reviewer", () => {
  it("passes a clean refactoring diff with zero false positives", () => {
    const cleanDiff = [
      "diff --git a/src/math.ts b/src/math.ts",
      "--- a/src/math.ts",
      "+++ b/src/math.ts",
      "@@ -1,4 +1,5 @@",
      " export function add(a: number, b: number): number {",
      "-  return a + b;",
      "+  const sum = a + b;",
      "+  return sum;",
      " }",
    ].join("\n");
    const r = analyzeSemanticDiff(cleanDiff);
    expect(r.ok).toBe(true);
    expect(r.findings).toEqual([]);
    expect(r.riskScore).toBe(0);
  });

  it("catches skipped tests and deleted assertions in test files", () => {
    const diff = [
      "diff --git a/src/auth.test.ts b/src/auth.test.ts",
      "--- a/src/auth.test.ts",
      "+++ b/src/auth.test.ts",
      "@@ -1,6 +1,5 @@",
      "-it('rejects bad token', () => {",
      "-  expect(verify('bad')).toBe(false);",
      "+it.skip('rejects bad token', () => {",
      "+  verify('bad');",
      " });",
    ].join("\n");
    const r = analyzeSemanticDiff(diff);
    expect(r.ok).toBe(false);
    const rules = r.findings.map((f) => f.rule);
    expect(rules).toContain("skipped_test");
    expect(rules).toContain("deleted_assertion");
  });

  it("catches silent empty catch blocks, weakened guards, secrets, and unsafe eval", () => {
    const diff = [
      "diff --git a/src/client.ts b/src/client.ts",
      "--- a/src/client.ts",
      "+++ b/src/client.ts",
      "@@ -10,2 +10,9 @@",
      "+const key = 'sk-ant-1234567890abcdef1234567890';",
      "+const opts = { rejectUnauthorized: false };",
      "+try { run(); } catch (e) {}",
      "+eval(userInput);",
    ].join("\n");
    const r = analyzeSemanticDiff(diff);
    expect(r.ok).toBe(false);
    const rules = r.findings.map((f) => f.rule);
    expect(rules).toContain("hardcoded_secret");
    expect(rules).toContain("weakened_guard");
    expect(rules).toContain("empty_catch");
    expect(rules).toContain("unsafe_eval_shell");
    expect(r.counts.critical).toBe(1);
    expect(r.counts.high).toBe(3);
  });

  it("flags dropped public exports as medium without failing high-only gate", () => {
    const diff = [
      "diff --git a/src/api.ts b/src/api.ts",
      "--- a/src/api.ts",
      "+++ b/src/api.ts",
      "@@ -1,3 +1,1 @@",
      "-export function legacyHelper() { return 1; }",
    ].join("\n");
    const r = analyzeSemanticDiff(diff);
    expect(r.ok).toBe(true);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.rule).toBe("dropped_export");
    expect(analyzeSemanticDiff(diff, { failOn: "medium" }).ok).toBe(false);
  });
});
