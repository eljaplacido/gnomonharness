/**
 * Correlation identifiers an orchestrator hands a gnomon run (CONTRACTS.md §71).
 *
 * A workflow engine (Temporal, a CI job, a task board) that starts `gnomon
 * task` knows ids gnomon does not: the business task, the workflow run, the
 * attempt. Without them a sealed trail cannot be joined to the run that asked
 * for it except by hand. Two environment variables carry them in:
 *
 *   GNOMON_CORRELATION="cb.task=T-123;temporal.run=R-456;attempt=2"
 *   TRACEPARENT="00-<32 hex trace id>-<16 hex parent span id>-<2 hex flags>"
 *
 * TRACEPARENT is the W3C Trace Context header in the form OpenTelemetry uses
 * for environment-variable propagation, so an instrumented orchestrator sets it
 * without gnomon-specific code.
 *
 * What is accepted is written once, into `session_start.correlation`, so it is
 * covered by the trail's hash chain like everything else the run recorded
 * (Rule 1: nothing about the run lives outside the record). It reaches a model
 * endpoint only when that endpoint declares `correlation_headers = true`: an
 * identifier is still something leaving the machine, and the surface says so.
 *
 * Values are identifiers, not content: a strict character set and length, so a
 * prompt, a path or a key cannot ride along. Anything that fails is dropped,
 * never repaired, and only the number dropped is recorded -- writing a
 * rejected value into the trail would record exactly what was refused.
 */
import { createHash } from "node:crypto";

export const CORRELATION_ENV = "GNOMON_CORRELATION";
export const TRACEPARENT_ENV = "TRACEPARENT";

/** At most this many pairs; more are rejected, not truncated silently. */
export const CORRELATION_MAX_PAIRS = 8;
/** The raw variable is ignored whole beyond this many characters. */
export const CORRELATION_MAX_RAW = 1024;

const KEY_RE = /^[a-z][a-z0-9_.-]{0,63}$/;
const VALUE_RE = /^[A-Za-z0-9._:@+-]{1,128}$/;
// Same family of names the gateway-header checks refuse (config.ts): a pair
// named like a credential is refused whatever its value looks like.
const SENSITIVE_KEY_RE = /(?:auth|secret|api[-_.]?key|token|bearer|cookie|password|passwd|credential|session[-_.]?key)/i;
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

export interface CorrelationTrace {
  /** The orchestrator's trace id (32 lower-case hex). */
  trace_id: string;
  /** The orchestrator's span that started this run (16 lower-case hex). */
  parent_span_id: string;
  /** This run's own span id: the root span of the OTLP export and the parent of every model request. */
  span_id: string;
  /** The W3C sampled flag. */
  sampled: boolean;
}

/** `session_start.correlation`: present only when either variable is set. */
export interface CorrelationRecord {
  /** Accepted key/value pairs, in the order given. */
  ids: Record<string, string>;
  trace?: CorrelationTrace;
  /** How many pairs (or a malformed TRACEPARENT) were refused. Absent when none. */
  rejected?: number;
}

export interface ParsedCorrelation {
  ids: Record<string, string>;
  trace?: { trace_id: string; parent_span_id: string; sampled: boolean };
  rejected: number;
  /** One line per refusal, naming the reason and never the value. */
  warnings: string[];
}

/** True for a key gnomon accepts in GNOMON_CORRELATION. */
export function isCorrelationKey(key: unknown): key is string {
  return typeof key === "string" && KEY_RE.test(key) && !SENSITIVE_KEY_RE.test(key);
}

/** True for a value gnomon accepts in GNOMON_CORRELATION. */
export function isCorrelationValue(value: unknown): value is string {
  return typeof value === "string" && VALUE_RE.test(value);
}

/** Parse a W3C traceparent (version 00). Null for anything else, including the all-zero ids the spec forbids. */
export function parseTraceparent(raw: unknown): { trace_id: string; parent_span_id: string; sampled: boolean } | null {
  if (typeof raw !== "string") return null;
  const m = TRACEPARENT_RE.exec(raw.trim());
  if (!m) return null;
  const [, trace_id, parent_span_id, flags] = m;
  if (/^0+$/.test(trace_id!) || /^0+$/.test(parent_span_id!)) return null;
  return { trace_id: trace_id!, parent_span_id: parent_span_id!, sampled: (parseInt(flags!, 16) & 1) === 1 };
}

/** Read both variables from an environment. Pure: no process state. */
export function parseCorrelation(env: NodeJS.ProcessEnv): ParsedCorrelation | null {
  const raw = env[CORRELATION_ENV];
  const rawTrace = env[TRACEPARENT_ENV];
  const hasIds = typeof raw === "string" && raw.trim() !== "";
  const hasTrace = typeof rawTrace === "string" && rawTrace.trim() !== "";
  if (!hasIds && !hasTrace) return null;

  const out: ParsedCorrelation = { ids: {}, rejected: 0, warnings: [] };
  if (hasIds) {
    if (raw!.length > CORRELATION_MAX_RAW) {
      out.rejected++;
      out.warnings.push(`${CORRELATION_ENV} is longer than ${CORRELATION_MAX_RAW} characters; ignored whole.`);
    } else {
      for (const part of raw!.split(/[;,]/)) {
        const pair = part.trim();
        if (!pair) continue;
        const eq = pair.indexOf("=");
        const key = eq > 0 ? pair.slice(0, eq).trim() : "";
        const value = eq > 0 ? pair.slice(eq + 1).trim() : "";
        if (!isCorrelationKey(key)) {
          out.rejected++;
          out.warnings.push(`${CORRELATION_ENV}: a pair has a missing, malformed or credential-like key; dropped.`);
        } else if (!isCorrelationValue(value)) {
          out.rejected++;
          out.warnings.push(`${CORRELATION_ENV}: the value of "${key}" is empty, too long or has characters outside A-Z a-z 0-9 . _ : @ + -; dropped.`);
        } else if (Object.prototype.hasOwnProperty.call(out.ids, key)) {
          out.rejected++;
          out.warnings.push(`${CORRELATION_ENV}: "${key}" is given more than once; the first is kept.`);
        } else if (Object.keys(out.ids).length >= CORRELATION_MAX_PAIRS) {
          out.rejected++;
          out.warnings.push(`${CORRELATION_ENV}: more than ${CORRELATION_MAX_PAIRS} pairs; "${key}" dropped.`);
        } else {
          out.ids[key] = value;
        }
      }
    }
  }
  if (hasTrace) {
    const trace = parseTraceparent(rawTrace);
    if (trace) out.trace = trace;
    else {
      out.rejected++;
      out.warnings.push(`${TRACEPARENT_ENV} is not a W3C traceparent (00-<32 hex>-<16 hex>-<2 hex>, ids not all zero); ignored.`);
    }
  }
  return out;
}

/**
 * This run's span id under the orchestrator's trace: derived, not random, so
 * the same trail always exports the same span. Never all zeros.
 */
export function correlationSpanId(traceId: string, trailId: string): string {
  const prefix = createHash("sha256").update(JSON.stringify(["gnomon.root", traceId, trailId])).digest("hex").slice(0, 16);
  return /^0+$/.test(prefix) ? `1${prefix.slice(1)}` : prefix;
}

/** The `session_start.correlation` value for a parsed environment and this run's trail. */
export function correlationRecord(parsed: ParsedCorrelation, trailId: string): CorrelationRecord {
  return {
    ids: { ...parsed.ids },
    ...(parsed.trace
      ? { trace: { ...parsed.trace, span_id: correlationSpanId(parsed.trace.trace_id, trailId) } }
      : {}),
    ...(parsed.rejected > 0 ? { rejected: parsed.rejected } : {}),
  };
}

/**
 * The W3C headers an opted-in endpoint receives: `traceparent` naming this
 * run's span as parent, and `baggage` carrying the ids. Empty when there is
 * nothing to send.
 */
export function correlationHeaders(record: CorrelationRecord | null | undefined): Record<string, string> {
  if (!record) return {};
  const headers: Record<string, string> = {};
  if (record.trace) {
    headers["traceparent"] = `00-${record.trace.trace_id}-${record.trace.span_id}-${record.trace.sampled ? "01" : "00"}`;
  }
  const pairs = Object.entries(record.ids).map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  if (pairs.length > 0) headers["baggage"] = pairs.join(",");
  return headers;
}

// The run's correlation, set where its session_start is written. One process
// runs one task or one interactive session, as PROCESS_SESSION assumes.
let active: CorrelationRecord | null = null;

/**
 * Read the environment for the run whose trail is `trailId`, remember the
 * result for model requests, and return what `session_start` records (null:
 * write no field). Warnings go to `warn`, never into the trail.
 */
export function beginCorrelation(
  trailId: string,
  warn: (line: string) => void,
  env: NodeJS.ProcessEnv = process.env
): CorrelationRecord | null {
  const parsed = parseCorrelation(env);
  if (!parsed) {
    active = null;
    return null;
  }
  for (const line of parsed.warnings) warn(line);
  active = correlationRecord(parsed, trailId);
  return active;
}

/** The current run's correlation, for request headers. */
export function activeCorrelation(): CorrelationRecord | null {
  return active;
}

/** Forget the current run's correlation (tests, and the end of a run). */
export function resetCorrelation(): void {
  active = null;
}
