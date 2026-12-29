/**
 * Universal Open Engine Telemetry Protocol (`ETP v1`) 3-level signal normalizer
 * and prompt-cache TTL guard (`GNOMON-AUGUR-GRANULAR-SYNERGY` §3.2.2 & §4.2).
 *
 * Normalizes any local or cloud backend into one uniform `EngineSignalFrame`:
 *   - Level 2 (native engine headers): `x-augur-*` / `x-engine-*`
 *   - Level 1 (universal wire-derived): OpenAI/Mistral/Anthropic/vLLM/SGLang/llama.cpp usage & timings
 *   - Level 0 (harness-intrinsic behavioral): edit retries, verify delta, oscillation, deadline share
 *
 * Zero third-party runtime dependencies.
 */

export type EtpTelemetryLevel = 0 | 1 | 2;
export type EtpKvStatus = "ok" | "pressure" | "critical";
export type EtpCachePriority = "pin" | "ephemeral";
export type EtpAgentPhase = "explore" | "plan" | "edit" | "verify";

export interface NormalizedEtpFrame {
  telemetry_level: EtpTelemetryLevel;
  // Level 2: native engine headers
  session_id?: string;
  cache_priority?: EtpCachePriority;
  agent_phase?: EtpAgentPhase;
  kv_used_pct?: number;
  kv_status?: EtpKvStatus;
  moe_slots?: number;
  queue_depth?: number;
  queue_ms?: number;
  spec_accept_rate?: number;
  mean_entropy?: number;
  // Level 1: wire-derived
  prompt_tokens?: number;
  cached_tokens?: number;
  uncached_prefill_tokens?: number;
  effective_cache_hit?: number;
  decode_tps?: number;
  inferred_queue_ms?: number;
  // Level 0: harness-intrinsic
  edit_retry_rate?: number;
  verify_progress_delta?: number;
  tool_oscillation_score?: number;
  deadline_share?: number;
}

export interface NormalizeEtpInput {
  headers?: Record<string, string | number | undefined>;
  usage?: {
    prompt_tokens?: number;
    cached_tokens?: number;
    input?: number;
    cache_read?: number;
    completion_tokens?: number;
  };
  timings?: {
    ttft_ms?: number;
    baseline_ttft_ms?: number;
    decode_tps?: number;
    predicted_per_second?: number;
    queue_ms?: number;
    draft_n?: number;
    draft_n_accepted?: number;
    kv_used_pct?: number;
  };
  behavioral?: {
    edit_retry_rate?: number;
    verify_progress_delta?: number;
    tool_oscillation_score?: number;
    deadline_share?: number;
  };
}

function asFiniteNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v.trim().replace(/%$/, "");
    if (!cleaned) return undefined;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function pickHeader(headers: Record<string, string | number | undefined>, keys: string[]): string | number | undefined {
  const lower: Record<string, string | number | undefined> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  for (const key of keys) {
    const val = lower[key.toLowerCase()];
    if (val !== undefined && val !== "") return val;
  }
  return undefined;
}

export function normalizeEngineSignalFrame(input: NormalizeEtpInput): NormalizedEtpFrame {
  const h = input.headers ?? {};
  const u = input.usage ?? {};
  const t = input.timings ?? {};
  const b = input.behavioral ?? {};

  const kvUsed = asFiniteNumber(
    pickHeader(h, ["x-augur-kv-used-pct", "x-engine-kv-used-pct", "x-kv-cache-used-pct"])
  ) ?? asFiniteNumber(t.kv_used_pct);
  const kvStatusRaw = String(pickHeader(h, ["x-augur-kv-status", "x-engine-kv-status"]) ?? "").toLowerCase();
  const kvStatus: EtpKvStatus | undefined =
    kvStatusRaw === "ok" || kvStatusRaw === "pressure" || kvStatusRaw === "critical"
      ? kvStatusRaw
      : kvUsed !== undefined
        ? kvUsed >= 92
          ? "critical"
          : kvUsed >= 80
            ? "pressure"
            : "ok"
        : undefined;

  const moeSlots = asFiniteNumber(pickHeader(h, ["x-augur-moe-slots", "x-engine-moe-slots"]));
  const queueDepth = asFiniteNumber(pickHeader(h, ["x-augur-queue-depth", "x-engine-queue-depth"]));
  const queueMs =
    asFiniteNumber(pickHeader(h, ["x-augur-queue-ms", "x-engine-queue-ms"])) ?? asFiniteNumber(t.queue_ms);
  const meanEntropy = asFiniteNumber(pickHeader(h, ["x-augur-mean-entropy", "x-engine-mean-entropy"]));
  const draftN = asFiniteNumber(t.draft_n);
  const draftAcc = asFiniteNumber(t.draft_n_accepted);
  const specAcceptRate =
    asFiniteNumber(pickHeader(h, ["x-augur-spec-accept-rate", "x-engine-spec-accept-rate"])) ??
    (draftN !== undefined && draftN > 0 && draftAcc !== undefined ? Math.max(0, Math.min(1, draftAcc / draftN)) : undefined);

  const sessionIdRaw = pickHeader(h, ["x-augur-session-id", "x-engine-session-id", "x-session-id"]);
  const cachePrioRaw = String(pickHeader(h, ["x-augur-cache-priority", "x-gnomon-cache-priority", "x-cache-priority"]) ?? "").toLowerCase();
  const phaseRaw = String(pickHeader(h, ["x-augur-agent-phase", "x-gnomon-phase", "x-engine-phase"]) ?? "").toLowerCase();

  const promptTokens = asFiniteNumber(u.prompt_tokens) ?? asFiniteNumber(u.input);
  const cachedTokens = asFiniteNumber(u.cached_tokens) ?? asFiniteNumber(u.cache_read) ?? (promptTokens !== undefined ? 0 : undefined);
  const uncachedPrefill =
    promptTokens !== undefined && cachedTokens !== undefined ? Math.max(0, Math.round(promptTokens - cachedTokens)) : undefined;
  const headerHit = asFiniteNumber(pickHeader(h, ["x-augur-cache-hit-ratio", "x-engine-cache-hit-ratio", "x-kv-cache-hit", "x-cache-hit-rate"]));
  const effectiveCacheHit =
    headerHit !== undefined
      ? Math.max(0, Math.min(1, headerHit))
      : promptTokens !== undefined && promptTokens > 0 && cachedTokens !== undefined
        ? Math.round((Math.max(0, Math.min(promptTokens, cachedTokens)) / promptTokens) * 10000) / 10000
        : undefined;
  const decodeTps =
    asFiniteNumber(pickHeader(h, ["x-augur-decode-tps", "x-engine-decode-tps"])) ??
    asFiniteNumber(t.decode_tps) ??
    asFiniteNumber(t.predicted_per_second);
  const inferredQueueMs =
    t.ttft_ms !== undefined && t.baseline_ttft_ms !== undefined
      ? Math.max(0, Math.round((t.ttft_ms - t.baseline_ttft_ms) * 100) / 100)
      : undefined;

  const hasNative =
    kvUsed !== undefined ||
    moeSlots !== undefined ||
    queueDepth !== undefined ||
    meanEntropy !== undefined ||
    specAcceptRate !== undefined ||
    (sessionIdRaw !== undefined && String(sessionIdRaw).length > 0);
  const hasWire = promptTokens !== undefined || effectiveCacheHit !== undefined || decodeTps !== undefined || inferredQueueMs !== undefined;
  const telemetry_level: EtpTelemetryLevel = hasNative ? 2 : hasWire ? 1 : 0;

  return {
    telemetry_level,
    ...(sessionIdRaw !== undefined ? { session_id: String(sessionIdRaw).slice(0, 128) } : {}),
    ...(cachePrioRaw === "pin" || cachePrioRaw === "ephemeral" ? { cache_priority: cachePrioRaw } : {}),
    ...(phaseRaw === "explore" || phaseRaw === "plan" || phaseRaw === "edit" || phaseRaw === "verify"
      ? { agent_phase: phaseRaw }
      : {}),
    ...(kvUsed !== undefined ? { kv_used_pct: Math.max(0, Math.min(100, kvUsed)) } : {}),
    ...(kvStatus !== undefined ? { kv_status: kvStatus } : {}),
    ...(moeSlots !== undefined ? { moe_slots: Math.max(0, Math.round(moeSlots)) } : {}),
    ...(queueDepth !== undefined ? { queue_depth: Math.max(0, Math.round(queueDepth)) } : {}),
    ...(queueMs !== undefined ? { queue_ms: Math.max(0, queueMs) } : {}),
    ...(specAcceptRate !== undefined ? { spec_accept_rate: Math.max(0, Math.min(1, specAcceptRate)) } : {}),
    ...(meanEntropy !== undefined ? { mean_entropy: Math.max(0, meanEntropy) } : {}),
    ...(promptTokens !== undefined ? { prompt_tokens: Math.max(0, Math.round(promptTokens)) } : {}),
    ...(cachedTokens !== undefined ? { cached_tokens: Math.max(0, Math.round(cachedTokens)) } : {}),
    ...(uncachedPrefill !== undefined ? { uncached_prefill_tokens: uncachedPrefill } : {}),
    ...(effectiveCacheHit !== undefined ? { effective_cache_hit: effectiveCacheHit } : {}),
    ...(decodeTps !== undefined ? { decode_tps: Math.max(0, Math.round(decodeTps * 100) / 100) } : {}),
    ...(inferredQueueMs !== undefined ? { inferred_queue_ms: inferredQueueMs } : {}),
    ...(b.edit_retry_rate !== undefined ? { edit_retry_rate: Math.max(0, Math.min(1, b.edit_retry_rate)) } : {}),
    ...(b.verify_progress_delta !== undefined ? { verify_progress_delta: b.verify_progress_delta } : {}),
    ...(b.tool_oscillation_score !== undefined ? { tool_oscillation_score: Math.max(0, Math.min(1, b.tool_oscillation_score)) } : {}),
    ...(b.deadline_share !== undefined ? { deadline_share: Math.max(0, Math.min(1, b.deadline_share)) } : {}),
  };
}

export interface PrefixCacheTtlStatus {
  warm: boolean;
  elapsedMs: number;
  remainingMs: number;
  ttlMs: number;
  recommendCleanHandover: boolean;
}

/**
 * Guard against cold provider prompt caches after long CPU tool builds
 * (`cargo`, `pytest`, `gradle`). Default TTL is 5 minutes (300,000 ms).
 */
export function evaluatePrefixCacheTtl(
  lastCallAtMs: number,
  nowMs: number,
  ttlMs = 300_000
): PrefixCacheTtlStatus {
  const safeTtl = Math.max(1000, ttlMs);
  const elapsedMs = Math.max(0, nowMs - lastCallAtMs);
  const remainingMs = Math.max(0, safeTtl - elapsedMs);
  const warm = elapsedMs < safeTtl;
  return {
    warm,
    elapsedMs,
    remainingMs,
    ttlMs: safeTtl,
    recommendCleanHandover: !warm,
  };
}
