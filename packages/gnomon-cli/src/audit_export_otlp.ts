/** Read-only OTLP JSON projection of already verified audit snapshots.
 * It is deliberately not a replacement for the original JSONL chain: only
 * explicitly typed metadata is copied. Configured string labels are hashed.
 */
import { createHash } from "node:crypto";
import { AUDIT_KINDS, type AuditRecord } from "gnomon-core";
import type { ExportEntry, ExportTrail } from "./audit_export_core.js";

type Attribute = { key: string; value: { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean } };
type SpanEvent = { name: string; timeUnixNano: string; attributes: Attribute[] };
type Span = {
  traceId: string; spanId: string; parentSpanId?: string; name: string; kind: number;
  startTimeUnixNano: string; endTimeUnixNano: string; attributes: Attribute[]; events?: SpanEvent[];
};
const SHA256 = /^[a-f0-9]{64}$/;
const KINDS: ReadonlySet<string> = new Set(AUDIT_KINDS);
const digest = (x: string): string => createHash("sha256").update(x).digest("hex");
const identity = (parts: string[], n: number): string => {
  const prefix = digest(JSON.stringify(parts)).slice(0, n);
  return /^0+$/.test(prefix) ? `1${prefix.slice(1)}` : prefix;
};
const str = (key: string, value: string): Attribute => ({ key, value: { stringValue: value } });
const int = (key: string, value: number): Attribute => ({ key, value: { intValue: String(value) } });
const flag = (key: string, value: boolean): Attribute => ({ key, value: { boolValue: value } });
const safeInteger = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const safeHash = (v: unknown): v is string => typeof v === "string" && SHA256.test(v);

// The audit writer uses Date.toISOString(). Require that exact UTC format so
// malformed or normalized calendar dates cannot become invented trace times.
function time(record: AuditRecord): bigint {
  if (typeof record.ts !== "string") throw new Error(`audit OTLP: invalid timestamp at seq ${record.seq}`);
  const millis = Date.parse(record.ts);
  if (!Number.isSafeInteger(millis) || millis < 0 || millis > 18_446_744_073_709 || new Date(millis).toISOString() !== record.ts) {
    throw new Error(`audit OTLP: invalid timestamp at seq ${record.seq}`);
  }
  return BigInt(millis) * 1_000_000n;
}

// The native harness build is a generated version identifier, never copy an
// arbitrary string claiming to be it. Other labels are correlated by digest.
const NATIVE_BUILD = /^gnomon\/\d+\.\d+\.\d+(?:\+(?:v\d+\.\d+\.\d+-[a-f0-9]{7,64}|[a-f0-9]{7,64}(?:-dirty)?|npm|unknown))?$/;
function context(entry: Pick<ExportEntry, "surface_hash" | "harness">): Attribute[] {
  const attrs: Attribute[] = [];
  if (safeHash(entry.surface_hash)) attrs.push(str("gnomon.surface_hash", entry.surface_hash));
  if (typeof entry.harness === "string") {
    if (NATIVE_BUILD.test(entry.harness)) attrs.push(str("gnomon.harness", entry.harness));
    else attrs.push(str("gnomon.harness_sha256", digest(entry.harness)));
  }
  return attrs;
}
function proof(entry: ExportEntry): Attribute[] {
  const attrs = [int("gnomon.seq", entry.seq), str("gnomon.hash", entry.hash)];
  // OTLP AnyValue has no null scalar. The absence flag is explicit for seq 0.
  attrs.push(flag("gnomon.prev_present", entry.prev !== null));
  if (entry.prev !== null) attrs.push(str("gnomon.prev", entry.prev));
  return [...attrs, ...context(entry)];
}
const NUMERIC_MODEL_META = ["i", "code", "ms", "first_byte_ms", "window", "est", "est_body", "replayed", "leg", "depth",
  "prompt_tokens", "cached_tokens", "cache_write_tokens", "completion_tokens", "reasoning_tokens", "reasoning_chars"] as const;
const ENUM_MODEL_META = {
  via: new Set(["system", "user"]),
  estimate: new Set(["chars4", "calibrated"]),
  finish: new Set(["stop", "length", "tool_calls", "function_call", "content_filter", "end_turn", "max_tokens", "tool_use"]),
} as const;
function modelMetadata(record: AuditRecord): Attribute[] {
  const attrs: Attribute[] = [];
  for (const key of NUMERIC_MODEL_META) {
    const value = record[key];
    if (safeInteger(value)) attrs.push(int(`gnomon.model_call.${key}`, value));
  }
  const ratio = record.ratio;
  if (typeof ratio === "number" && Number.isFinite(ratio) && ratio >= 0) {
    attrs.push({ key: "gnomon.model_call.ratio", value: { doubleValue: ratio } });
  }
  if (typeof record.delivered === "boolean") attrs.push(flag("gnomon.model_call.delivered", record.delivered));
  for (const key of Object.keys(ENUM_MODEL_META) as Array<keyof typeof ENUM_MODEL_META>) {
    const value = record[key];
    if (typeof value === "string" && ENUM_MODEL_META[key].has(value)) attrs.push(str(`gnomon.model_call.${key}`, value));
  }
  // These are configured labels rather than prompts, but may still contain
  // sensitive strings or paths; hashing keeps them useful for correlation.
  for (const key of ["model", "role", "endpoint"] as const) {
    const value = record[key];
    if (typeof value === "string") attrs.push(str(`gnomon.model_call.${key}_sha256`, digest(value)));
  }
  return attrs;
}
const kind = (record: AuditRecord): string => KINDS.has(record.kind) ? record.kind : "unknown";
function event(entry: ExportEntry): SpanEvent {
  return { name: `gnomon.${kind(entry.record)}`, timeUnixNano: String(time(entry.record)), attributes: proof(entry) };
}
function spans(trail: ExportTrail): Span[] {
  if (!trail.entries.length) return [];
  const first = trail.records[0]!;
  const traceId = identity(["gnomon.trace", trail.session, first.hash!], 32);
  const rootId = identity(["gnomon.root", traceId], 16);
  const children: Span[] = [];
  // Use the full run's timestamps, including omitted cursor prefix, to keep
  // the root stable and enclose even clock-skewed recorded calls/events.
  let start = time(first), end = start;
  for (const record of trail.records) {
    const tick = time(record);
    if (tick < start) start = tick;
    if (tick > end) end = tick;
    if (record.kind === "model_call" && safeInteger(record.ms)) {
      const earliest = tick - BigInt(record.ms) * 1_000_000n;
      if (earliest >= 0n && earliest < start) start = earliest;
    }
  }
  for (const entry of trail.entries) {
    const r = entry.record;
    if (r.kind !== "model_call") continue;
    const finish = time(r);
    const measured = safeInteger(r.ms) ? finish - BigInt(r.ms) * 1_000_000n : null;
    const beginning = measured !== null && measured >= 0n ? measured : finish;
    children.push({ traceId, spanId: identity(["gnomon.model_call", traceId, String(r.seq)], 16), parentSpanId: rootId,
      name: "gnomon.model_call", kind: 1, startTimeUnixNano: String(beginning), endTimeUnixNano: String(finish),
      attributes: [...proof(entry), ...modelMetadata(r), flag("gnomon.duration_measured", measured !== null && measured >= 0n)],
    });
  }
  const last = trail.entries.at(-1)!;
  const root: Span = { traceId, spanId: rootId, name: "gnomon.run", kind: 1,
    startTimeUnixNano: String(start), endTimeUnixNano: String(end),
    attributes: [str("gnomon.session_sha256", digest(trail.session)), int("gnomon.head_seq", trail.head.seq),
      str("gnomon.head_hash", trail.head.hash), ...context(last)], events: trail.entries.map(event),
  };
  // No status is synthesized: a sealed audit trail may represent a failure.
  return [root, ...children];
}

export function renderAuditOtlp(trails: ExportTrail[]): string {
  const all = trails.flatMap(spans);
  const resourceSpans = all.length ? [{ resource: { attributes: [str("service.name", "gnomon")] },
    scopeSpans: [{ scope: { name: "gnomon.audit_export" }, spans: all }] }] : [];
  return `${JSON.stringify({ resourceSpans })}\n`;
}
