/**
 * OTLP export under an orchestrator's trace (CONTRACTS.md §71): a trail whose
 * session_start carries `correlation` exports its root span under the
 * orchestrator's trace and parent span, with the ids as attributes; a forged or
 * malformed correlation falls back to gnomon's own trace.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { correlationSpanId, recordHash, type AuditRecord } from "gnomon-core";
import { prepareAuditExport } from "./audit_export_core.js";
import { renderAuditOtlp } from "./audit_export_otlp.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function folder(): string { const dir = mkdtempSync(join(tmpdir(), "gnomon-otlp-corr-")); dirs.push(dir); return dir; }
function trail(dir: string, session: string, items: Array<Record<string, unknown>>): void {
  let prev: string | null = null;
  const records = items.map((item, seq) => {
    const record = { seq, ts: new Date(1766400000000 + seq * 1000).toISOString(), prev, ...item } as AuditRecord;
    record.hash = recordHash(record); prev = record.hash; return record;
  });
  writeFileSync(join(dir, `${session}.jsonl`), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
interface Attr { key: string; value: { stringValue?: string; intValue?: string } }
interface Span { traceId: string; spanId: string; parentSpanId?: string; name: string; attributes: Attr[] }
function spans(dir: string): Span[] {
  const body = JSON.parse(renderAuditOtlp(prepareAuditExport(dir))) as { resourceSpans: Array<{ scopeSpans: Array<{ spans: Span[] }> }> };
  return body.resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans));
}
const attrs = (s: Span): Record<string, Attr["value"]> => Object.fromEntries(s.attributes.map((a) => [a.key, a.value]));

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736", PARENT = "00f067aa0ba902b7";
const base = { kind: "session_start", harness: "gnomon/0.6.24", surface_hash: "a".repeat(64), cwd: "/w" };
const call = { kind: "model_call", code: 0, ms: 50, i: 1 };
const end = { kind: "session_end" };
function correlated(session: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...base, correlation: {
    ids: { "cb.task": "T-123", "temporal.run": "R-456" },
    trace: { trace_id: TRACE, parent_span_id: PARENT, sampled: true, span_id: correlationSpanId(TRACE, session) },
    rejected: 1, ...extra } };
}

describe("OTLP export with session_start.correlation", () => {
  it("places the run under the orchestrator's trace and parent span, with the ids as attributes", () => {
    const dir = folder();
    trail(dir, "run-a", [correlated("run-a"), call, { ...call, i: 2 }, end]);
    trail(dir, "run-b", [correlated("run-b"), call, end]);
    const all = spans(dir);
    const roots = all.filter((s) => s.name === "gnomon.run");
    expect(roots).toHaveLength(2);
    for (const root of roots) {
      expect(root.traceId).toBe(TRACE);
      expect(root.parentSpanId).toBe(PARENT);
      const a = attrs(root);
      expect(a["gnomon.correlation.cb.task"]).toEqual({ stringValue: "T-123" });
      expect(a["gnomon.correlation.temporal.run"]).toEqual({ stringValue: "R-456" });
      expect(a["gnomon.correlation.rejected"]).toEqual({ intValue: "1" });
    }
    expect(roots.map((r) => r.spanId).sort()).toEqual([correlationSpanId(TRACE, "run-a"), correlationSpanId(TRACE, "run-b")].sort());
    // Two runs in one trace: every span id is still unique, and children hang off their own root.
    expect(new Set(all.map((s) => s.spanId)).size).toBe(all.length);
    for (const child of all.filter((s) => s.name === "gnomon.model_call")) {
      expect(child.traceId).toBe(TRACE);
      expect(roots.some((r) => r.spanId === child.parentSpanId)).toBe(true);
    }
  });

  it("ignores a trace whose span id is not the one derived for this trail, and ids outside the character set", () => {
    const dir = folder();
    trail(dir, "run-c", [
      { ...base, correlation: { ids: { "cb.task": "has space", ok: "fine" }, trace: { trace_id: TRACE, parent_span_id: PARENT, span_id: "1111111111111111" } } },
      end,
    ]);
    const [root] = spans(dir);
    expect(root!.traceId).not.toBe(TRACE);
    expect(root!.parentSpanId).toBeUndefined();
    const a = attrs(root!);
    expect(a["gnomon.correlation.ok"]).toEqual({ stringValue: "fine" });
    expect(a["gnomon.correlation.cb.task"]).toBeUndefined();
  });

  it("exports a trail without correlation exactly as before", () => {
    const dir = folder();
    trail(dir, "plain", [base, call, end]);
    const [root] = spans(dir);
    expect(root!.parentSpanId).toBeUndefined();
    expect(Object.keys(attrs(root!)).some((k) => k.startsWith("gnomon.correlation."))).toBe(false);
  });
});
