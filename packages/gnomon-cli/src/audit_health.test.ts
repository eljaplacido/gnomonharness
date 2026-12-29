import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordHash, type AuditRecord } from "gnomon-core";
import {
  buildProjectHealthReport,
  formatProjectHealth,
  HEALTH_SCHEMA,
  HEALTH_EXIT,
  PROVENANCES,
  HEALTH_STATUSES,
  PRESENCE_STATES,
  HEALTH_DIMENSIONS,
  FINDING_SEVERITIES,
} from "./audit_health.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const tmpDirs: string[] = [];

function mkRepo(withVerify = true): string {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-health-"));
  tmpDirs.push(dir);
  mkdirSync(join(dir, ".gnomon"), { recursive: true });
  mkdirSync(join(dir, ".gnomon-audit"), { recursive: true });
  writeFileSync(
    join(dir, ".gnomon", "config.toml"),
    [
      "sandbox = \"off\"",
      "[audit]",
      "enabled = true",
      "record = \"full\"",
    ].join("\n") + "\n",
  );
  if (withVerify) {
    writeFileSync(join(dir, ".gnomon", "policy.toml"), "[verify]\ncommand = \"true\"\n");
  }
  writeFileSync(join(dir, "AGENTS.md"), "# AGENTS\n");
  return dir;
}

function writeChainedTrail(auditDir: string, name: string, events: Array<Record<string, unknown>>, seal = true): string {
  let prev: string | null = null;
  let seq = 0;
  const rows: string[] = [];
  const all = seal
    ? [...events, { kind: "session_end", ts: "2026-12-27T10:05:00.000Z" }]
    : events;
  for (const ev of all) {
    const rec: Record<string, unknown> = { ...ev, seq: seq++, prev };
    rec.hash = recordHash(rec as AuditRecord);
    prev = rec.hash as string;
    rows.push(JSON.stringify(rec));
  }
  const full = join(auditDir, name);
  writeFileSync(full, rows.join("\n") + "\n");
  return full;
}

afterEach(() => {
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe("gnomon audit health (gnomon.health/1)", () => {
  it("matches conformance/health.json fixture", () => {
    const fx = JSON.parse(readFileSync(join(REPO, "conformance", "health.json"), "utf-8"));
    expect(fx.schema).toBe(HEALTH_SCHEMA);
    expect(fx.exit_codes).toEqual(HEALTH_EXIT);
    expect(fx.provenances).toEqual([...PROVENANCES]);
    expect(fx.statuses).toEqual([...HEALTH_STATUSES]);
    expect(fx.presence_states).toEqual([...PRESENCE_STATES]);
    expect(fx.dimensions).toEqual([...HEALTH_DIMENSIONS]);
    expect(fx.finding_severities).toEqual([...FINDING_SEVERITIES]);

    const dir = mkRepo(true);
    const report = buildProjectHealthReport(dir);
    expect(Object.keys(report).sort()).toEqual([...fx.top_keys].sort());
    expect(Object.keys(report.rework_and_hotspots.rework_rate).sort()).toEqual([...fx.gauge_keys].sort());
    expect(Object.keys(report.brownfield_and_next_actions.findings[0]!).sort()).toEqual([...fx.finding_keys].sort());
  });

  it("reports honest nulls and overall_status='unknown' when no sessions exist", () => {
    const dir = mkRepo(true);
    const r = buildProjectHealthReport(dir);
    expect(r.overall_status).toBe("unknown");
    expect(r.exit).toBe(HEALTH_EXIT.clean);
    expect(r.metadata_only).toBe(true);
    expect(r.rework_and_hotspots.rework_rate.value).toBeNull();
    expect(r.rework_and_hotspots.reread_ratio.value).toBeNull();
    expect(r.recovery_and_verification.verification_rate.value).toBeNull();
    expect(r.recovery_and_verification.failure_recovery_rate.value).toBeNull();
    expect(r.context_and_efficiency.cache_hit_rate.value).toBeNull();
    expect(r.governance_and_integrity.refusal_rate.value).toBeNull();
    expect(r.governance_and_integrity.contract_status).toBe("present");
    expect(r.governance_and_integrity.verify_declared).toBe("present");
    expect(r.brownfield_and_next_actions.findings.map((f) => f.id)).toContain("no_verified_sessions");
  });

  it("computes rework hotspots, reread proxy, targeted failure recovery (excluding bash), cache hits, and stays strictly metadata-only", () => {
    const dir = mkRepo(true);
    const secretPrompt = "SUPER_SECRET_USER_PROMPT_VALUE_XYZ";
    const secretOutput = "SUPER_SECRET_MODEL_OUTPUT_VALUE_ABC";
    const secretResult = "SUPER_SECRET_FILE_CONTENT_123";

    writeChainedTrail(join(dir, ".gnomon-audit"), "task-1.jsonl", [
      { kind: "session_start", ts: "2026-12-27T10:00:00.000Z", mode: "task", role: "implement", surface_hash: "aaa111" },
      { kind: "model_call", ts: "2026-12-27T10:00:01.000Z", model: "m1", prompt_tokens: 1000, completion_tokens: 100, cached_tokens: 750, code: 0 },
      { kind: "skill_use", ts: "2026-12-27T10:00:02.000Z", skill: "deep-verification" },
      { kind: "compaction", ts: "2026-12-27T10:00:03.000Z" },
      { kind: "think_cap", ts: "2026-12-27T10:00:04.000Z" },
      // Repeated reads on src/ctx.ts (3 reads => 2 rereads)
      { kind: "tool_call", tool: "read", target: "./src/ctx.ts", bucket: "result", code: 0, result: secretResult },
      { kind: "tool_call", tool: "read", target: "src/ctx.ts", bucket: "result", code: 0, result: secretResult },
      { kind: "tool_call", tool: "read", target: "src/ctx.ts", bucket: "result", code: 0, result: secretResult },
      // Rework on src/hot.ts (3 writes) + 1 recovered failure
      { kind: "tool_call", tool: "edit", target: "src/hot.ts", bucket: "failure", code: 1, result: secretResult },
      { kind: "tool_call", tool: "edit", target: "src/hot.ts", bucket: "result", code: 0 },
      { kind: "tool_call", tool: "edit", target: "src/hot.ts", bucket: "result", code: 0 },
      { kind: "tool_call", tool: "edit", target: "src/hot.ts", bucket: "result", code: 0 },
      // Unrecovered targeted failure on src/broken.ts
      { kind: "tool_call", tool: "read", target: "src/broken.ts", bucket: "failure", code: 1 },
      // Untargeted bash failure — must go to undetermined_failures, excluded from recovery denominator
      { kind: "tool_call", tool: "bash", target: "npm test -- --secret=" + secretPrompt, bucket: "failure", code: 1 },
      // Passing verify after last write
      { kind: "verify", passed: true, unrunnable: false },
      { kind: "turn", input: secretPrompt, output: secretOutput, stop_reason: "answered", bucket: "result" },
    ]);

    const r = buildProjectHealthReport(dir);
    const json = JSON.stringify(r);
    expect(json).not.toContain(secretPrompt);
    expect(json).not.toContain(secretOutput);
    expect(json).not.toContain(secretResult);

    expect(r.rework_and_hotspots.edited_files).toBe(1);
    expect(r.rework_and_hotspots.reworked_files).toBe(1);
    expect(r.rework_and_hotspots.rework_rate.value).toBe(1);
    expect(r.rework_and_hotspots.rework_rate.provenance).toBe("derived");
    expect(r.rework_and_hotspots.reread_events).toBe(2);
    expect(r.rework_and_hotspots.total_reads).toBe(4); // 3 successful + 1 failed read on src/broken.ts
    expect(r.rework_and_hotspots.reread_ratio.value).toBe(0.5);
    expect(r.rework_and_hotspots.reread_ratio.provenance).toBe("proxy");
    expect(r.rework_and_hotspots.hotspots[0]?.path).toBe("src/hot.ts");

    expect(r.recovery_and_verification.verification_rate.value).toBe(1);
    expect(r.recovery_and_verification.recovered_failures).toBe(1);
    expect(r.recovery_and_verification.unrecovered_failures).toBe(1);
    expect(r.recovery_and_verification.undetermined_failures).toBe(1);
    expect(r.recovery_and_verification.failure_recovery_rate.value).toBe(0.5);
    expect(r.recovery_and_verification.failure_recovery_rate.denominator).toBe(2);

    expect(r.context_and_efficiency.cache_hit_rate.value).toBe(0.75);
    expect(r.context_and_efficiency.cache_hit_rate.provenance).toBe("observed");
    expect(r.context_and_efficiency.compaction_events).toBe(1);
    expect(r.context_and_efficiency.think_cap_hits).toBe(1);
    expect(r.context_and_efficiency.skill_invocations).toBe(1);
    expect(r.context_and_efficiency.top_skills).toEqual([{ skill: "deep-verification", count: 1 }]);
    expect(r.governance_and_integrity.surface_hashes_seen).toEqual(["aaa111"]);

    const text = formatProjectHealth(r).join("\n");
    expect(text).toContain("rework rate:");
    expect(text).toContain("[derived]");
    expect(text).toContain("[proxy]");
    expect(text).toContain("[observed]");
    expect(text).toContain("src/hot.ts");
  });

  it("flags tampered audit chains first and exits 2", () => {
    const dir = mkRepo(false);
    const full = writeChainedTrail(join(dir, ".gnomon-audit"), "task-bad.jsonl", [
      { kind: "session_start", ts: "2026-12-27T10:00:00.000Z", mode: "task", role: "implement", surface_hash: "bad000" },
      { kind: "tool_call", tool: "write", target: "src/a.ts", bucket: "result", code: 0 },
    ]);
    // Tamper with a byte inside the JSONL trail.
    const raw = readFileSync(full, "utf-8").replace("src/a.ts", "src/evil.ts");
    writeFileSync(full, raw);

    const r = buildProjectHealthReport(dir);
    expect(r.governance_and_integrity.chains_broken).toBe(1);
    expect(r.overall_status).toBe("action_needed");
    expect(r.exit).toBe(HEALTH_EXIT.finding);
    expect(r.brownfield_and_next_actions.findings[0]?.id).toBe("broken_audit_chain");
    expect(r.governance_and_integrity.verify_declared).toBe("absent");
  });

  it("counts cross-harness guarded host sessions and below_verdict decisions", () => {
    const dir = mkRepo(true);
    writeChainedTrail(join(dir, ".gnomon-audit"), "guard-1.jsonl", [
      { kind: "session_start", ts: "2026-12-27T10:00:00.000Z", mode: "guard", via: "claude-code", role: "implement", surface_hash: "grd111" },
      { kind: "guard", decision: "deny", verdict: "deny", rule: "record", tool: "read", host_tool: "Read" },
      { kind: "guard", decision: "allow", verdict: "deny", rule: "write_allow", tool: "write", host_tool: "Write" },
    ]);

    const r = buildProjectHealthReport(dir);
    expect(r.window.guarded_sessions).toBe(1);
    expect(r.governance_and_integrity.guarded_hosts["claude-code"]).toEqual({
      sessions: 1,
      calls: 2,
      deny: 1,
      ask: 0,
      below_verdict: 1,
    });
    expect(r.governance_and_integrity.below_verdict_calls).toBe(1);
    expect(r.governance_and_integrity.refusal_rate.value).toBe(0.5);
    expect(r.brownfield_and_next_actions.findings.map((f) => f.id)).toContain("below_verdict_governance");
  });
});
