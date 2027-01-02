/**
 * gnomon-core: Config resolution
 *
 * Resolves .gnomon/ tree and provides typed access to all config files.
 * No TUI deps — pure config + validation.
 */

import { readFileSync, existsSync, readdirSync, statSync, accessSync, constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname, relative, basename, sep, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { SourceEntry } from "./session.js";
// Deliberate cycle: skills.ts imports parseToml from here. Both directions are
// used only inside function bodies, never at module scope, so the partially
// initialised namespace an ESM cycle hands the second module to load is never
// touched. The alternative -- a second directory reader inside auditSurface --
// is worse: the audit would then be checking files the runtime does not
// necessarily load. loadSkills is the reader the turn uses, so the audit sees
// exactly what the turn will see.
import { loadSkills } from "./skills.js";
import { harnessBuild } from "./build.js";
import { resolveEndpointAuthWithRenewal } from "./endpoint_auth.js";
import { AUTO_WINDOW, rememberedWindow, windowProbes, type ContextSource } from "./context_window.js";
import { knownHostedWindow } from "./known_windows.js";
import { COMPLETION_GATE_MODES, auditCompletionGate } from "./completion_gate.js";
import { auditVerifyKeys } from "./verify_run.js";
import { ATTEMPTS_KEYS } from "./attempts.js";
import { resolveExitMap, type ExitMap, type VerifyContract } from "./verify_outcome.js";
import { auditSoftShell } from "./soft_shell.js";
import { auditSandboxProfile } from "./sandbox_profile.js";
import { auditDeliverableFirst } from "./deliverable_first.js";
import { auditCheckpointGrind } from "./checkpoint_grind.js";
import { auditThinkCap } from "./think_cap.js";
import {
  CONTINUE_NOTE_AT,
  auditLongTaskProfile,
  resolveDeadlineNoteStyle,
  resolvePromptProfile,
  type DeadlineNoteStyle,
} from "./long_task_profile.js";
import { FINISH_GATE_MODES, auditFinishGate } from "./finish_gate.js";
import {
  BROWSER_ACTIONS,
  BROWSER_APPROVALS,
  BROWSER_MODES,
  TAINT_ISOLATION_MODES,
  type BrowserAction,
  type BrowserApproval,
  type BrowserMode,
  type BrowserPolicy,
  type TaintIsolationMode,
} from "./browser_policy.js";
import type { ComputerUsePolicy } from "./computer_use.js";
import type { PolicyDataClasses } from "./data_classes.js";
import {
  ENV_SNAPSHOT_ID,
  ENV_SNAPSHOT_LIMITS,
  auditSweepKnobs,
  envSnapshotCommand,
  resolveEnvSnapshot,
  resolveReasoningEffort,
  samplingOmitted,
  type ReasoningEffort,
  type SamplingParam,
} from "./sweep_knobs.js";
import {
  GOVERNANCE_FAMILIES,
  GOVERNANCE_KEYS,
  GOVERNANCE_LEVELS,
  GOVERNANCE_PATH_KEYS,
  GovernanceError,
  LEVEL_FLOOR,
  readGovernanceLayer,
  readGovernancePaths,
} from "./governance.js";

// ---------------------------------------------------------------------------
// Types — mirror Rust structs from gnomon-surface
// ---------------------------------------------------------------------------

/** Config.toml: tool and process configuration */
export interface Config {
  process?: Record<string, ProcessConfig>;
  tools?: ToolConfig[];
  defaults?: Defaults;
  context?: ContextConfig;
  ui?: UiConfig;
  endpoints?: Record<string, EndpointConfig>;
  routing?: RoutingConfig;
  audit?: import("./audit.js").AuditConfig;
  session?: import("./session_store.js").SessionConfig;
  shadow?: ShadowConfig;
  /** `[dashboard]`: read by `gnomon dashboard` only. */
  dashboard?: DashboardConfig;
}

/**
 * config.toml [dashboard]. `chat_role` names the role whose endpoint the
 * dashboard's read-only chat drawer asks; absent, the drawer takes the first
 * role whose endpoint is local. Read by the dashboard, never by a session.
 */
export interface DashboardConfig {
  chat_role?: string;
}

/**
 * config.toml [shadow] — what a decision model WOULD have decided, logged.
 *
 * At three points -- abort after a tool call, role for a prompt, approval for
 * a call -- a typed decision model is asked the decisionbench question, and its
 * answer is written beside what gnomon actually did. Nothing reads the answer
 * back. The block exists so decision models can be ranked on real runs without
 * any of them deciding anything.
 *
 * Declared here rather than switched on by the machine, because of Rule 1: a
 * run that called a model after every tool call is a different run, and the
 * hash has to say so even when the calls changed nothing.
 */
export interface ShadowConfig {
  enabled?: boolean;
  /** A `/v1/systemone` endpoint: state + typed questions in, probabilities out */
  url?: string;
  /** Models asked the abort question at each scored tool call */
  abort?: string[];
  /** Models asked which role should handle each prompt */
  role?: string[];
  /** Models asked whether each tool call should have been put to the operator */
  approval?: string[];
  /** Option orders asked: "fwd" as the bench wrote them, "rev" reversed */
  orders?: string[];
  timeout_ms?: number;
  abort_timeout_ms?: number;
}

/**
 * config.toml [routing] — who answers, and whether the harness decides.
 *
 * The rules live in the surface and are hashed with it, so "auto" stays
 * deterministic: the same input picks the same role on every machine. A model
 * asked to choose its own role would not be.
 */
export interface RoutingConfig {
  /**
   * manual  — the current role answers; you switch.
   * suggest — rules propose a role and you confirm, per turn.
   * auto    — rules pick, and the switch is announced after the fact.
   *
   * A trust dial: run `suggest` until the rules stop surprising you, then
   * `auto`. `suggest` needs someone to ask, so a non-interactive run treats
   * it as `manual` rather than deciding on your behalf.
   */
  mode?: RoutingMode;
  /** Role used when no rule matches */
  default?: string;
  rules?: RoutingRule[];
}

export interface RoutingRule {
  role: string;
  /** Case-insensitive regular expression matched against the input */
  match: string;
  /** Shown when this rule fires, so a switch is never unexplained */
  why?: string;
}

export type RoutingMode = "manual" | "suggest" | "auto";

/**
 * config.toml [endpoints.<name>] — where inference goes.
 *
 * The URL lives in the surface and is hashed, so routing is part of what a
 * checkout declares rather than something the machine decides. Only the
 * credential is machine-scoped, and only by NAME: api_key_env names an
 * environment variable, never the secret itself.
 */
export interface EndpointConfig {
  url: string;
  /**
   * Set only by the trust step's clamp (trust.ts clampToDefaults), never read
   * from a surface: the host this endpoint would send prompts to, which this
   * machine has not trusted for this surface. The url is then empty, and
   * resolveEndpoint refuses the endpoint by name.
   */
  untrusted_host?: string;
  /**
   * Where this endpoint's provider processes what is sent to it, as the
   * operator declares it: "eu", "us", "fi", or any label `[compliance]
   * allowed_regions` uses. Read only by the residency rule (resolveResidency)
   * and the data-flow register; never inferred from the URL, because a
   * hostname does not say where a request is processed.
   */
  region?: string;
  /** ollama | openai — selects the request/response shape */
  kind?: EndpointKind;
  api_key_env?: string;
  /**
   * Optional command run via `execFileSync` (no shell) on **trusted surfaces
   * only** to obtain a short-lived bearer/SSO token (e.g. `gcloud auth
   * print-access-token`, `az account get-access-token`, SIWC helper). Cached
   * in memory (5 min TTL) and stripped by `trust.ts` on untrusted surfaces.
   */
  api_key_cmd?: string;
  /**
   * Optional separate renewal command (e.g. `helper ensure`) run via async
   * single-flight `execFile` on **trusted surfaces only** when `api_key_cmd`
   * fails pre-HTTP (e.g. near expiry after an approval wait) or returns 401.
   * Stripped by `trust.ts` on untrusted surfaces.
   */
  api_key_refresh_cmd?: string;
  /**
   * Optional bounded timeout in ms (`1000..60000`) for `api_key_cmd` (default
   * 10000) and `api_key_refresh_cmd` (default 30000).
   */
  api_key_cmd_timeout_ms?: number;
  /**
   * Custom auth header name (default `"Authorization"`). When set to a header
   * other than `"Authorization"` (e.g. `"api-key"` for Azure OpenAI), the
   * token is sent raw unless `auth_scheme` is explicitly set.
   */
  auth_header?: string;
  /** Auth scheme: `"bearer"` (default) | `"raw"` | `"aws-sigv4"`. */
  auth_scheme?: "bearer" | "raw" | "aws-sigv4";
  /** AWS region for `auth_scheme = "aws-sigv4"` (falls back to `AWS_REGION`). */
  aws_region?: string;
  /** AWS service name for `auth_scheme = "aws-sigv4"` (default `"bedrock"`). */
  aws_service?: string;
  /**
   * Display label for listings — `openrouter`, `copilot`, `azure`, … Inferred
   * from the URL when omitted, and never affects routing (the URL and key do
   * that). Set it to name a custom or gateway endpoint the host can't guess.
   */
  provider?: string;
  /**
   * Stream the reply as server-sent events. Absent means `[defaults] stream`.
   * Ollama's own /api/chat is called unstreamed whatever this says. See
   * resolveStream.
   *
   * Declare `false` for an OpenAI-compatible server that cannot stream, or that
   * streams without reporting usage: a streamed call asks for usage with
   * `stream_options.include_usage`, and a server that ignores it leaves the
   * token counts blank.
   */
  stream?: boolean;
  /**
   * The output limit sent with every call here (`max_tokens`, or Ollama's
   * `num_predict`). A role's own `max_tokens` wins; absent from both, it is
   * `[defaults] max_tokens`, and absent from that, none. 0 sends none. See
   * resolveMaxTokens.
   */
  max_tokens?: number;
  /**
   * The context window of the model behind this endpoint, in tokens. Replaces
   * `[defaults] max_context_tokens` for a turn routed here, so a cloud model
   * with a large window is not trimmed to a budget sized for a local one.
   *
   * `"auto"` reads it from the endpoint's listing once per process, for the
   * model the role names, and falls back to `[defaults] max_context_tokens`
   * with a note when the listing says nothing (context_window.ts).
   */
  max_context_tokens?: number | typeof AUTO_WINDOW;
  /**
   * Ollama only: the `options.num_ctx` a request carries when the window is
   * the model's trained length. Default: the budgeted window capped at 32768
   * (OLLAMA_NUM_CTX_DEFAULT), and gnomon budgets to what it sends. A number
   * replaces that cap; `0` sends none (Ollama's own default applies, and it
   * may silently truncate a longer prompt).
   */
  num_ctx?: number;
  /**
   * Send each assistant message's reasoning back as `reasoning_content`.
   * Undeclared: on once a remote endpoint answers a tool call with reasoning;
   * off on a local lane (replayFieldsOf).
   */
  replay_reasoning?: boolean;
  /**
   * The role gnomon's own mid-conversation messages (nudges, the convergence
   * push, a failed verification, the wrap-up, context notices) are sent in.
   * `system`, the default, is how they have always gone. `user` sends each as
   * a user message marked `[gnomon] `. See resolveSteerRole.
   */
  steer_role?: SteerRole;
  /**
   * The reasoning effort sent with every call here, as `reasoning_effort`
   * (low | medium | high | max), unless the role declares its own. Absent
   * sends none. Not sent to an Ollama /api/chat endpoint. sweep_knobs.ts,
   * docs/CONTRACTS.md §32.
   */
  reasoning_effort?: string;
  /**
   * `"provider"` sends no temperature and no top_p here, whatever the role
   * declares, so the provider's defaults apply. `"harness"`, the default,
   * sends the role's. sweep_knobs.ts, docs/CONTRACTS.md §32.
   */
  sampling?: string;
  /**
   * Anthropic prompt-cache breakpoints (`cache_control`) on requests here.
   * Undeclared: on for an Anthropic-family target (a `claude-*`,
   * `anthropic/*` or `*.anthropic.*` model id, or api.anthropic.com), off
   * everywhere else. `false` never sends them; `true` sends them to a gateway
   * whose model id does not name Claude. prompt_cache.ts, docs/CONTRACTS.md §43.
   */
  prompt_cache?: boolean;
  /**
   * Optional HTTP request header name carrying gnomon's session id to a
   * pluggable gateway, proxy or inference engine (for sticky prefix routing).
   * Reserved/credential header names are rejected by auditSurface.
   */
  session_header?: string;
  /**
   * Optional list of `x-*` response header prefixes to capture into
   * `model_calls[].engine_telemetry`. Credential-like header names are always
   * excluded.
   */
  telemetry_prefixes?: string[];
  /**
   * True when a loopback or private-network endpoint forwards requests off
   * this machine (so compliance/dataflow treats it by its declared `region`,
   * never as `this_machine`).
   */
  proxy?: boolean;
  /** Whether this endpoint accepts multimodal image inputs (default: true until refused). */
  vision?: boolean;
  /**
   * Opt-in: issue best-effort `DELETE /v1/sessions/{id}` on task completion or
   * permanent escalation away from a local engine even when the server did not
   * echo a session-id response header.
   */
  release_session?: boolean;
}

export type EndpointKind = "ollama" | "openai";

/** The values `[endpoints.<name>] steer_role` takes. */
export const STEER_ROLES = ["system", "user"] as const;
export type SteerRole = (typeof STEER_ROLES)[number];

/** config.toml [ui] — what the terminal shows, declared in the surface */
export interface UiConfig {
  theme?: string;
  meta?: string[];
  meta_style?: MetaStyle;
  think?: ThinkMode;
  cot?: CotMode;
  /** true/false, or the style: "sundial" | "clock" | "braille" | "ascii" */
  spinner?: boolean | SpinnerStyle;
  style?: UiStyle;
  /** `"plain"` (default) or `"tinted"`: a background tint and a header bar on each turn card (truecolor only). */
  panels?: PanelStyle;
  color?: boolean;
  markdown?: boolean;
}

/** Meta fields available for the line printed with each answer */
export type MetaField =
  | "turn"
  | "role"
  | "model"
  | "bucket"
  | "duration"
  | "context"
  | "tokens"
  | "think"
  | "tools";

export type MetaStyle = "line" | "compact";
export type ThinkMode = "hide" | "collapse" | "wrap" | "show";

/**
 * How much of the live "while it works" trace to show, set by /cot:
 *   full  — reasoning (at /think's verbosity) + prose + each tool call/result
 *   think — reasoning + prose only, no tool lines
 *   tools — tool calls and results only, no reasoning
 *   brief — one line per step: the call and its result summary
 *   off   — nothing until the final answer
 */
export type CotMode = "off" | "brief" | "tools" | "think" | "work" | "full";

/** config.toml [defaults] */
export interface Defaults {
  edit_format?: string;
  sandbox?: string;
  approval?: string;
  role_profile?: string;
  max_context_tokens?: number;
  /**
   * Stream replies from OpenAI-shaped endpoints that do not declare `stream`
   * themselves. Absent means false, the behaviour before streaming existed;
   * `gnomon init` writes true and `gnomon migrate` adds it. See resolveStream.
   */
  stream?: boolean;
  /**
   * Output limit when neither the role nor its endpoint declares one. Absent
   * means none is sent; `gnomon init` writes DEFAULT_MAX_TOKENS.
   */
  max_tokens?: number;
  /**
   * Proactive operation-aware reasoning allocation (`TACT`-style): when true,
   * uses `"low"` effort after clean read-only exploration (`read`/`glob`/`grep`)
   * and restores declared deep effort on failures, edits, or shell checks.
   */
  adaptive_effort?: boolean;
  compaction?: Compaction;
}

/** config.toml [context] */
export interface ContextConfig {
  policy?: ContextPolicy;
  retain_after?: number;
  /** Role used to fold evicted turns into a summary. Default "smol". */
  summary_role?: string;
  /**
   * How `summary_role` writes the record. "prose" (the default, and what an
   * absent key means) is the free-prose instruction; "structured" asks for
   * headed sections (Goal, Constraints, Decisions, Files touched, Verified,
   * UNVERIFIED) and, when the summary call fails, folds the turns into a
   * record the harness builds without a model. docs/CONTRACTS.md section 56.
   */
  summary_style?: SummaryStyle;
  /**
   * Tokens held back from the window for the model's reply.
   *
   * The window used to fill `max_context_tokens` completely, leaving nothing
   * for the answer — and the estimate is ~4 characters per token, which
   * under-counts code. Both errors point the same way, so the reserve covers
   * both. Defaults to 15% of the budget, at least 1024.
   */
  reserve_output?: number;
  /**
   * How a request's tokens are counted for the turn's trims. "chars4", the
   * default: ~4 characters a token (estimateTokens), the same on every
   * machine. "calibrated": that estimate times the ratio of the provider's
   * reported prompt_tokens to it, measured per endpoint and model over the
   * session's requests so far, so a trim bounds what the provider counts.
   * Measured: on C2D (2026-11) the provider counted more than the 65,536
   * window on 85 of 156 requests. docs/CONTRACTS.md §29.
   */
  token_estimate?: TokenEstimate;
  /**
   * Observation masking, opt-in: `[context.mask_observations]`. Absent means
   * every tool result stays verbatim until the overflow trim, as before. See
   * resolveMasking.
   *
   * A sub-table, not the inline `mask_observations = { keep_last = 10 }` the
   * name invites: gnomon's TOML subset reads an inline table as the STRING
   * "{ keep_last = 10 }" (CONTRACTS.md §5.3), so that spelling would be
   * hashed, look configured and do nothing. auditSurface refuses it.
   */
  mask_observations?: MaskObservationsConfig;
  /**
   * The environment bootstrap, opt-in: the id of a `[bootstrap.<id>]` block in
   * policy.toml. Absent means nothing runs before the first model call, as
   * before. See resolveBootstrap.
   */
  bootstrap?: string;
  /**
   * The built-in environment snapshot, opt-in: `true` runs a fixed, read-only
   * probe (sweep_knobs.ts envSnapshotCommand) through the bootstrap's path
   * before the first model call. A declared `bootstrap` wins over it.
   * docs/CONTRACTS.md §32.
   */
  env_snapshot?: boolean;
  /**
   * Dropped-step digest, opt-in: `true` replaces the steps a mid-turn trim drops
   * with one compact, deterministic line each (tool, subject, the result's first
   * line and its key: value lines) instead of the outcome-only ledger. No model
   * call. See trimWorking and docs/GUIDE.md.
   */
  digest?: boolean;
  /**
   * Cross-leg deterministic progress ledger, opt-in: `true` injects/updates one
   * compact `[gnomon leg ledger]` snapshot at each compaction leg boundary
   * (changed paths, recent check exits, active checklist, checkpoint status).
   */
  leg_ledger?: boolean;
  /**
   * Per-tool foreground output byte cap before spilling to `.gnomon-out/` and
   * returning a bounded excerpt with a `grep` pointer (default 32000, min 1024).
   */
  max_tool_output_bytes?: number;
  /**
   * Opt-in KV-cache pressure compaction threshold (integer 1..99, percent).
   * When an inference server reports KV-cache utilization (e.g.
   * `x-augur-kv-used-pct`, `x-kv-cache-used-pct`, or telemetry `kv_used_pct`)
   * at or above this percentage, gnomon compacts working context proactively
   * before the server hits 100% KV saturation. Absent by default (inert).
   */
  compact_on_kv_pct?: number;
  /**
   * Opt-in prefix-isolated `ephemeral` side-ops (`[context.side_ops]`).
   */
  side_ops?: SideOpsConfig;
  /**
   * Opt-in reverse-hybrid compaction offload (`cloud-first -> local`):
   * route rolling context compaction to a small local endpoint/model with
   * reasoning disabled by default (`--reasoning off`, proven 100% fact
   * retention with zero primary KV eviction in H5). Falls back honestly to
   * the primary summary role endpoint if unreachable (Rule 4).
   */
  compaction_endpoint?: string;
  compaction_model?: string;
  compaction_reasoning?: "off" | "low" | "medium" | "high";
}

/** config.toml [engine.branch_on_entropy] — opt-in zero-copy candidate branching. */
export interface BranchOnEntropyConfig {
  enabled?: boolean;
  entropy_threshold?: number;
  max_entropy_threshold?: number;
  spec_accept_floor?: number;
  stall_calls_threshold?: number;
  candidates?: number;
  verify_before_escalate?: boolean;
  max_branches_per_turn?: number;
}

export interface ResolvedBranchOnEntropy {
  enabled: boolean;
  entropy_threshold: number;
  max_entropy_threshold: number;
  spec_accept_floor: number;
  stall_calls_threshold: number;
  candidates: number;
  verify_before_escalate: boolean;
  max_branches_per_turn: number;
}

export function resolveBranchOnEntropy(config: GnomonConfig): ResolvedBranchOnEntropy | null {
  const eng = (config.config as { engine?: { branch_on_entropy?: unknown } }).engine;
  const raw = eng?.branch_on_entropy;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.enabled !== true) return null;
  const entropy_threshold =
    typeof r.entropy_threshold === "number" && Number.isFinite(r.entropy_threshold) && r.entropy_threshold > 0
      ? r.entropy_threshold
      : 0.55;
  const max_entropy_threshold =
    typeof r.max_entropy_threshold === "number" && Number.isFinite(r.max_entropy_threshold) && r.max_entropy_threshold > 0
      ? r.max_entropy_threshold
      : 0.60;
  const spec_accept_floor =
    typeof r.spec_accept_floor === "number" && Number.isFinite(r.spec_accept_floor) && r.spec_accept_floor >= 0 && r.spec_accept_floor <= 1
      ? r.spec_accept_floor
      : 0.21;
  const stall_calls_threshold =
    typeof r.stall_calls_threshold === "number" && Number.isInteger(r.stall_calls_threshold) && r.stall_calls_threshold >= 1
      ? r.stall_calls_threshold
      : 24;
  const candidates =
    typeof r.candidates === "number" && Number.isInteger(r.candidates) && r.candidates >= 2 && r.candidates <= 4
      ? r.candidates
      : 2;
  const max_branches_per_turn =
    typeof r.max_branches_per_turn === "number" && Number.isInteger(r.max_branches_per_turn) && r.max_branches_per_turn >= 1 && r.max_branches_per_turn <= 8
      ? r.max_branches_per_turn
      : 2;
  return {
    enabled: true,
    entropy_threshold,
    max_entropy_threshold,
    spec_accept_floor,
    stall_calls_threshold,
    candidates,
    verify_before_escalate: r.verify_before_escalate !== false,
    max_branches_per_turn,
  };
}

/** Allowed bounded task categories for cloud-first -> local downward delegation. */
export const DELEGATE_DOWN_TASKS = ["compact", "triage", "audit", "mechanical_edit"] as const;
export type DelegateDownTask = (typeof DELEGATE_DOWN_TASKS)[number];

/** `[roles.<r>.delegate_down]` — opt-in cloud-first -> local worker delegation. */
export interface DelegateDownDef {
  endpoint: string;
  model?: string;
  tasks?: DelegateDownTask[];
  verify_required?: boolean;
  max_tokens?: number;
  reasoning_effort?: "off" | "low" | "medium" | "high";
}

/** Resolved `[context]` compaction offload target (or null when unset). */
export function resolveCompactionOffload(config: GnomonConfig): {
  endpoint: string;
  model?: string;
  reasoning: "off" | "low" | "medium" | "high";
} | null {
  const ctx = (config.config.context ?? {}) as Record<string, unknown>;
  const ep = typeof ctx.compaction_endpoint === "string" ? ctx.compaction_endpoint.trim() : "";
  if (!ep) return null;
  const r = ctx.compaction_reasoning;
  const reasoning = r === "low" || r === "medium" || r === "high" ? r : "off";
  return {
    endpoint: ep,
    ...(typeof ctx.compaction_model === "string" && ctx.compaction_model.trim() ? { model: ctx.compaction_model.trim() } : {}),
    reasoning,
  };
}

/** config.toml [context.side_ops] */
export interface SideOpsConfig {
  enabled?: boolean;
  min_bytes?: number;
  endpoint?: string;
  model?: string;
  mode?: "auto" | "deterministic" | "model";
  pre_handover?: boolean;
}

export interface ResolvedSideOps {
  enabled: boolean;
  min_bytes: number;
  endpoint?: string;
  model?: string;
  mode: "auto" | "deterministic" | "model";
  pre_handover: boolean;
}

export function resolveSideOps(config: GnomonConfig): ResolvedSideOps | null {
  const raw = (config.config.context as { side_ops?: unknown } | undefined)?.side_ops;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.enabled !== true) return null;
  const minBytes =
    typeof r.min_bytes === "number" && Number.isInteger(r.min_bytes) && r.min_bytes >= 1024
      ? r.min_bytes
      : 8192;
  const mode =
    r.mode === "deterministic" || r.mode === "model" || r.mode === "auto" ? r.mode : "auto";
  return {
    enabled: true,
    min_bytes: minBytes,
    ...(typeof r.endpoint === "string" && r.endpoint.trim() !== "" ? { endpoint: r.endpoint.trim() } : {}),
    ...(typeof r.model === "string" && r.model.trim() !== "" ? { model: r.model.trim() } : {}),
    mode,
    pre_handover: r.pre_handover === true,
  };
}

/** config.toml [context.mask_observations] */
export interface MaskObservationsConfig {
  /** The newest tool results always kept verbatim. */
  keep_last?: number;
  /** Mask only once the turn's context passes this fraction of the window. */
  at_fill?: number;
  /** ...and only when at least this many results can be masked at once. */
  batch?: number;
  /**
   * Opt-in: mask in larger, rarer batches (at least 80% of the window, at
   * least 10 results) and keep each result's first line in its stub, so the
   * prompt prefix is rewritten less often. See maskObservations.
   */
  cache_aware?: boolean;
}

/**
 * policy.toml [bootstrap.<id>] — one read-only snapshot command per platform.
 *
 * Each platform key holds a LIST of probes, not one long string: the list is
 * what a reviewer reads and what the hash covers, and gnomon composes it into
 * the one compound command that runs (composeBootstrapCommand). In policy.toml
 * beside [verify] because it is the same kind of thing: a command the surface,
 * not the model, decides to run.
 */
export interface BootstrapDecl {
  linux?: string[];
  macos?: string[];
  windows?: string[];
  /** Cap on the snapshot put into the prompt, in bytes. */
  max_bytes?: number;
  /** Lines kept from each probe's output. */
  max_lines?: number;
  /** Deadline for the whole command; never longer than the tool timeout. */
  timeout_ms?: number;
}

/** `[context] summary_style` */
export type SummaryStyle = "prose" | "structured";

/** `[context] token_estimate` */
export type TokenEstimate = "chars4" | "calibrated";
export const TOKEN_ESTIMATES: TokenEstimate[] = ["chars4", "calibrated"];

export type ContextPolicy = "full" | "sliding_window" | "summary";
export type Compaction = "discard" | "summary" | "truncate";

export interface ProcessConfig {
  timeout_ms?: number;
  retries?: number;
  env?: Record<string, string>;
}

export interface ToolConfig {
  name: string;
  binary?: string;
  args?: string[];
  enabled?: boolean;
}

export interface PolicyBrowser {
  enabled?: boolean;
  mode?: string;
  approval?: string;
  allow_origins?: string[];
  deny_origins?: string[];
  allow_actions?: string[];
  max_actions_per_turn?: number;
  max_vision_frames?: number;
  require_observation_binding?: boolean;
  taint_isolation?: string;
}

export interface PolicyComputerUse {
  enabled?: boolean;
  approval?: string;
  bounds_width?: number;
  bounds_height?: number;
  allow_apps?: string[];
  deny_apps?: string[];
  max_actions_per_turn?: number;
  require_observation_binding?: boolean;
}

/** Policy.toml: sandbox and approval policy */
export interface Policy {
  sandbox?: {
    network?: boolean;
    filesystem?: string;
    /**
     * Hosts a command may name under `network = false` to download packages:
     * pip, uv and npm installs and downloads, and curl and wget GETs.
     * Default empty, which refuses every URL as before. sweep_knobs.ts,
     * shell.ts bashNetworkEgress, docs/CONTRACTS.md §32.
     */
    allow_package_index?: string[];
    /**
     * How far bash's reads reach under `exec = "os"`: "all" (the default) or
     * "scoped" (Linux; Landlock read rights). See resolveExec, READS_VALUES.
     */
    reads?: string;
    /**
     * Further paths a scoped bash may read: tool caches and toolchains outside
     * the defaults. `~/` is the user's home; relative paths are from the root.
     */
    read_roots?: string[];
    /**
     * `"deny"` (opt-in): under exec = "os" with network = false, a command may
     * not connect to this machine's loopback either (`gnomon-exec --network
     * none`). Absent: loopback stays open, by design. See LOOPBACK_VALUES.
     */
    loopback?: string;
    // `env_whitelist` was declared here and read by nothing -- no code path, no
    // test, no doc. A surface author who wrote it got a key the harness ignores,
    // which is the published-option-that-does-nothing defect this project
    // removes rather than discloses. Deleted 2026-09-06; if environment scoping
    // is wanted it comes back as a key something reads.
  };
  approval?: {
    modes: string[];
    default: string;
  };
  /** `[governance]`: levels per family (governance.ts, CONTRACTS.md §36). */
  governance?: Record<string, unknown>;
  /** `[browser]`: fail-closed browser automation policy (browser_policy.ts). */
  browser?: PolicyBrowser;
  /** `[computer_use]`: fail-closed OS computer-use policy (computer_use.ts). */
  computer_use?: PolicyComputerUse;
  /** `[data_classes]`: opt-in declarative T0 PII/sensitive redaction before model calls (data_classes.ts). */
  data_classes?: PolicyDataClasses;
  /**
   * `[guard]`: the approval broker for hosts that cannot ask (Codex, Cursor
   * preToolUse and beforeReadFile). `broker` is "dashboard" | "terminal"
   * (absent: no broker, an ask there is a deny as before); `broker_timeout_s`
   * is how long the hook holds the call (default 60, capped under the host's
   * own hook timeout). CONTRACTS.md §10.
   */
  guard?: { broker?: string; broker_timeout_s?: number };
  /**
   * A check the harness runs after a turn that changed files.
   *
   * Declared data, hashed with the rest of the surface, and absent by default:
   * a repository that declares nothing pays nothing, not a token and not a
   * process. There is deliberately no default command. Executing whatever the
   * agent just wrote would be a destructive default in a real repository --
   * `deploy.sh` is a shell script too -- so the gate only ever runs a command
   * the repository named itself.
   *
   * It exists because a benchmark run showed the gap concretely: a turn wrote a
   * hundred-line setup script, ran `bash -n` on it, reported "syntax check
   * passed" and stopped. Nothing had been installed. `bash -n` parses; it does
   * not run. The harness had no way to know the difference, and neither did the
   * transcript.
   */
  verify?: {
    /** Shell command to run. Absent means no gate. */
    command?: string;
    /**
     * When to run it. "write" runs it only when the turn used write or edit,
     * which is the case the evidence supports; "change" runs it when the turn
     * changed the worktree by any route -- write/edit OR the shell -- and
     * "always" runs it on every turn that made any tool call.
     */
    after?: string;
    /**
     * How many times a failed check may hand the turn back to the model.
     * Bounded, and every re-entry still counts against max_steps_total, so a
     * check that can never pass cannot spend the budget in a circle.
     */
    max_rounds?: number;
    /**
     * Seconds the declared check may run, apart from the bash tool timeout
     * (verify_run.ts). A timeout reads as `unrunnable`. Absent: the tool's.
     */
    timeout_seconds?: number;
    /**
     * A command run once per fresh worktree before the first check, e.g.
     * `uv sync --frozen`. From the hashed surface, never the model's.
     */
    setup?: string;
    /** "none" (default) or "registry": the network is open for `setup` alone. */
    setup_network?: string;
    /** Seconds `setup` may run. Absent: timeout_seconds, else the tool's. */
    setup_timeout_seconds?: number;
    /**
     * A preset exit-code table (verify_outcome.ts): "septacore" or "pytest".
     * `[verify.exit_map]` entries (exit code = verdict) are read over it.
     */
    contract?: string;
    exit_map?: Record<string, string>;
    /** true: a `regressed` verdict is handed back to the model like `failed`. */
    regressed_hand_back?: boolean;
    /**
     * Globs for the files the check executes (verify_protects.ts); `"@detected"`
     * stands for the known test runners' config and the command's own script.
     * A turn that changes one cannot come out `passed`: `passed_unverified`.
     */
    protects?: string[];
    /**
     * true: `gnomon task` exits 1 for a `failed` / `regressed` / `passed_unverified`
     * check and 4 for an `unrunnable` one, where the bucket would say 0 (#235).
     * `--require-verify` is the same for one run. Also turns on `record_detail`.
     */
    exit_on_fail?: boolean;
    /** Optional junit:<relative output path>, produced by the declared command. */
    report?: string;
    /** true: the task record carries `verify_exit`, `verify_rounds`, `verify_reason`, `verify_tail`. */
    record_detail?: boolean;
    /**
     * true: a write-capable role (holding `write` or `edit`) whose turn ends
     * with an unchanged worktree is handed back once, then ends on the refusal
     * floor with `stop_reason = "no_change"` (code 4, exit 2) (#273).
     */
    require_change?: boolean;
    /**
     * true: a role holding `bash` that wrote/edited files and answers without
     * running a successful `bash` verification command after its last write is
     * handed back once to verify its changes before finishing.
     */
    require_exec_after_last_write?: boolean;
    /** The completion gate (completion_gate.ts): "off", "checklist", "review" or "review_only". */
    completion_gate?: string;
    completion_rounds?: number;
    completion_min_remaining?: number;
    completion_reviewer?: string;
    /** The finish gate (finish_gate.ts): "off", "v2" or "adaptive". Replaces the completion gate. */
    finish_gate?: string;
  };
  exit_codes?: Record<string, string>;
  /** Environment bootstraps, by id; `[context] bootstrap` picks one. */
  bootstrap?: Record<string, BootstrapDecl>;
}

/** Roles.toml: role definitions */
export interface Roles {
  [role: string]: RoleDef;
}

/** Secondary endpoint tried when the primary model fails or times out */
export interface FallbackDef {
  model: string;
  /** Named endpoint from config.toml [endpoints] */
  endpoint?: string;
  /** Full chat-completions URL. Overrides `endpoint` when both are given. */
  url?: string;
  /** Env var holding the bearer token */
  api_key_env?: string;
}

/**
 * Why a stuck turn may move to its role's escalation model ("local first,
 * cloud rescue"). A published enumeration: a trigger outside it is a fatal
 * surface problem, because an escalation that can never fire is a declared
 * behaviour that silently does not exist.
 *
 *   stall          the loop stopped a call repeating without progress
 *   step_wall      the turn reached max_steps_total
 *   budget_50      half the step budget (or of a declared --deadline) is spent
 *                  and the turn has not ended
 *   verify_failed  the declared [verify] check still fails after every round
 *   apparatus      the model endpoint failed after retries (and after any
 *                  [roles.<name>.fallback])
 *   truncated      the reply or a tool call hit the output token limit past retries
 *   leg_wall       a compaction leg boundary would advance past max_legs
 */
export type EscalateTrigger =
  | "stall"
  | "step_wall"
  | "budget_50"
  | "verify_failed"
  | "apparatus"
  | "stuck"
  | "deadline_share"
  | "truncated"
  | "leg_wall"
  | "no_change"
  | "queue_depth";
export const ESCALATE_TRIGGERS: readonly EscalateTrigger[] = [
  "stall",
  "step_wall",
  "budget_50",
  "verify_failed",
  "apparatus",
  "stuck",
  "deadline_share",
  "truncated",
  "leg_wall",
  "no_change",
  "queue_depth",
];

/** `[roles.<name>.escalate] carry`: what the escalated model is given. */
export type EscalateCarry = "conversation" | "handover";
export const ESCALATE_CARRY: readonly EscalateCarry[] = ["conversation", "handover"];

/** Defaults for the `stuck`, `deadline_share`, `leg_wall` and `queue_depth` triggers' knobs. */
export const ESCALATE_DEFAULTS = {
  stuck_failures: 4,
  stuck_steps: 12,
  deadline_share: 0.5,
  max_handoffs: 1,
  max_legs: 3,
  queue_depth_threshold: 2,
  queue_burst_max: 0,
  carry: "conversation" as EscalateCarry,
} as const;

/**
 * `[roles.<name>.escalate]`: the model a stuck turn continues on.
 *
 * Unlike `fallback`, which retries ONE request elsewhere when an endpoint does
 * not answer and returns to the primary on the next step, an escalation moves
 * the REST of the turn, once, and only when a declared trigger fires.
 */
export interface EscalateDef extends FallbackDef {
  /** Triggers that move the turn; see EscalateTrigger. Absent or empty: never. */
  on?: string[];
  /**
   * The fewest tool calls the escalated part is guaranteed. The escalation runs
   * on what is left of the step budget; when less than this is left (always
   * the case for `step_wall`), the wall is raised so this many remain. Default:
   * the role's max_steps (one leg). Time is never extended.
   */
  max_steps?: number;
  /**
   * Optional ceiling on tool calls the escalated model may take after handoff.
   * When declared, caps max_steps_total to steps + max_steps_after so a
   * frontier escalation cannot consume the entire remaining role budget.
   */
  max_steps_after?: number;
  /**
   * What the escalated model is given. "conversation" (default): the
   * conversation as it stands, plus a handover note (why, the files changed,
   * the checkpoint, the steps left); the files on disk are shared. "handover":
   * the bounded handover alone, in place of the transcript (PR #102's rule).
   * `apparatus` always carries the conversation.
   */
  carry?: string;
  /** `stuck`: this many tool calls in a row that failed (tool error or a non-zero shell exit). Default 4. */
  stuck_failures?: number;
  /** `stuck`: this many tool calls in a row that changed no file. Default 12. */
  stuck_steps?: number;
  /** `deadline_share`: fires once this share (0 < x < 1) of the `--deadline` budget has passed. Default 0.5. */
  deadline_share?: number;
  /**
   * Handoffs per run (one `gnomon task`, or one interactive session). Default
   * 1. A turn moves at most once whatever this says; a higher number lets a
   * later turn of the same session move again.
   */
  max_handoffs?: number;
  /** `leg_wall`: fires once the turn advances past this many compaction legs. Default 3. */
  max_legs?: number;
  /** `queue_depth`: fires when an engine reports waiting queue depth >= this integer. Default 2. */
  queue_depth_threshold?: number;
  /** `queue_depth`: optional wait-time threshold in milliseconds (`x-augur-queue-ms` / `queue_ms`). */
  queue_ms_threshold?: number;
  /**
   * `queue_depth`: when > 0, route up to this many busy turns as single-turn bursts
   * to the escalation target without consuming `max_handoffs` or leaving the primary
   * model permanently. Default 0 (legacy permanent escalation).
   */
  queue_burst_max?: number;
}

export interface RoleDef {
  model?: string;
  /** Optional LoRA adapter id served by an OpenAI-compatible multi-LoRA backend (SGLang/vLLM). */
  adapter?: string;
  /** Optional local directory or weight file path for startup SHA-256 verification. */
  adapter_path?: string;
  /** Optional 64-hex SHA-256 digest of the adapter weight file; fails closed on drift. */
  adapter_sha256?: string;
  /** A number, or `"provider"` to send none (sweep_knobs.ts). Absent is 0.2. */
  temperature?: number | "provider";
  /** A number, or `"provider"` to send none (sweep_knobs.ts). Absent is 0.9. */
  top_p?: number | "provider";
  /**
   * This role's reasoning effort, over its endpoint's: low | medium | high |
   * max, or `"provider"` to send none whatever the endpoint declares.
   * docs/CONTRACTS.md §32.
   */
  reasoning_effort?: string;
  description?: string;
  /** Named endpoint from config.toml [endpoints]; defaults to "local" */
  endpoint?: string;
  /** Output limit for this role's calls; wins over the endpoint's. 0 sends none. */
  max_tokens?: number;
  /**
   * Roles this role may delegate to with the `task` tool.
   *
   * Without it, `task` is an unconditional capability upgrade: a sub-turn gets
   * the TARGET role's tools, so any role holding `task` can borrow any other
   * role's list, and its own `tools` line stops being the answer to what it can
   * do. `plan` declares no `write` and no `edit`, and could delegate to
   * `implement` and have files written anyway.
   *
   * Omitted means every role, which is the behaviour that shipped — but the
   * surface audit says so, and the starter surface states it explicitly. That
   * is the same course the `tools` list took after an omitted list quietly
   * handed the coordinator `skill`.
   */
  task_allow?: string[];
  /** Per-role override of [sandbox] exec. See resolveExec. */
  exec?: string;
  /**
   * `"read_only"`: under exec = "docker", this role's commands see the project
   * mounted read-only, with a scratch /tmp (HOME and TMPDIR point there). For
   * a verifier: an allowed `npm test` still runs the project's own scripts,
   * and only a mount the kernel enforces keeps them from changing what they
   * judge (2026-11-17 review). Absent or `"read_write"`: as before. Needs
   * exec = "docker"; on the host it cannot be enforced, so it stops the run.
   */
  source?: string;
  /** Per-role override of [sandbox] image. */
  image?: string;
  /**
   * Tools this role may call. Absent means every declared tool.
   * An empty list means none — which is how a read-only verifier is
   * expressed: it can run the suite but cannot write.
   */
  tools?: string[];
  /**
   * Hard ceiling on tool calls for one turn.
   *
   * `max_steps` is a checkpoint, not a wall: on reaching it the harness
   * compacts the turn's working context and continues. This is where it
   * actually stops. Defaults to eight times `max_steps`.
   *
   * Set it to `max_steps` to get the old behaviour — stop at the first
   * checkpoint — or to 0 to refuse to continue at all.
   */
  max_steps_total?: number;
  /**
   * Fraction of `max_steps_total` (0–1) after which the harness pushes the
   * model to converge — stop exploring, apply and submit what already works,
   * or say plainly it cannot. Escalates as the remaining budget shrinks.
   *
   * The benchmark data behind this: gnomon's answers match the field's leaders
   * (identical wrong-answer counts) but on weak models it spends its whole
   * step budget exploring and the *external* clock kills the process with
   * nothing submitted — recorded as apparatus_failure. Converging before the
   * wall turns "grind until killed" into "submit a partial or conclude", which
   * is how lean harnesses beat it on weak models.
   *
   * Deliberately a STEP fraction, never a wall-clock deadline: a fast box and a
   * slow box must behave identically on the same surface, and steps are in the
   * hashed surface. Absent means off — exploration runs to `max_steps_total`,
   * which is what wins on capable models, so capable-model role profiles omit
   * it or set it high. This is opt-in on purpose: it is a measured behaviour,
   * not a default, per the harness-research finding that added structure can
   * hurt as well as help.
   */
  converge_after?: number;
  /**
   * Shell commands this role may run, as regular expressions.
   *
   * Absent means any command. That matters more than it looks: `bash` can
   * write anything, so a role holding it is NOT read-only however its `tools`
   * list reads. A verifier that must run the suite without being able to
   * alter it needs this list, not just the absence of `write`.
   *
   * Each top-level command must match, and so must every program one of them
   * runs: what `find -exec`, `xargs`, `env`, `sudo`, `sh -c` or `eval` is
   * handed is checked as written. An intent filter, not containment -- see
   * bashPolicy and shell.ts.
   */
  bash_allow?: string[];
  /**
   * Commands this role may never run, whatever `bash_allow` permits.
   *
   * An allow-list cannot express "everything except three catastrophes", and
   * that is the shape the implementing role needs: unrestricted bash for
   * builds and test suites it cannot enumerate in advance, minus the handful
   * of operations whose damage is neither local nor undoable — force-pushing
   * a release branch, deleting it on the remote.
   *
   * Case-SENSITIVE regular expressions (`git branch -D` and `-d` differ only
   * by case), matched against the whole command, each top-level segment, and
   * every program the line runs in its ordinary spellings: options in any
   * order, clustered or separate, long options as their short letter
   * (`--recursive` is `-r`), and deletions or copies in their other common
   * forms (`rmdir x` is also `rm -d x`, `cat a > b` is `cp a b`). Write a
   * pattern against the short spelling. Deny wins over allow, and a pattern
   * that will not compile refuses rather than permits.
   *
   * An intent filter, not containment: a one-liner in an interpreter deletes
   * or copies with nothing here to match. `[sandbox] exec = "docker"` is the
   * containment.
   */
  bash_deny?: string[];
  /**
   * Paths this role may create or modify, as globs — `docs/**`, `**\/*.md`.
   *
   * Absent means anywhere inside the sandbox. Withholding `edit` stops a role
   * from revising an existing file; it does not stop `write` from creating
   * one. A coordinator described as writing specs and never source is only
   * described that way until this list exists.
   *
   * Globs rather than the regexes `bash_allow` takes: an unanchored `docs/`
   * as a regex also permits `src/docs/anything`, and a scope that quietly
   * grants more than it reads is the failure worth designing out.
   *
   * Applies to both `write` and `edit`. Matched against the resolved path
   * relative to the root, so `docs/../src/main.rs` is judged as `src/main.rs`.
   */
  write_allow?: string[];
  /**
   * Governance levels for this role, the `[governance]` shape (governance.ts):
   * a `[roles.<name>.governance]` sub-table (`level`, `bash`, …; gnomon's TOML subset has no inline tables). Composed with the repository's by max,
   * so a role can only tighten.
   */
  governance?: Record<string, unknown>;
  fallback?: FallbackDef;
  /** Local first, cloud rescue: where a stuck turn continues. See EscalateDef. */
  escalate?: EscalateDef;
  /** Cloud first, local worker: bounded verifiable subtasks delegated down. */
  delegate_down?: DelegateDownDef;
  // Legacy field (kept for compat with older role files)
  profile?: string;
  allowed_edit_formats?: string[];
  max_steps?: number;
}

/** Profiles: per-profile tuning */
export interface Profiles {
  [name: string]: ProfileDef;
}

export interface ProfileDef {
  model?: string;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  tools?: string[];
}

/**
 * A pinned MCP server, referenced by name in tools.toml. Its tools are
 * discovered at startup and offered as `mcp__<server>__<tool>`, gated per role
 * like any other tool. Pin the version in `args` for reproducibility — an
 * unpinned server can change its tool set with no surface-hash move.
 */
export interface McpServerDef {
  /** `"stdio"` (default), `"http"`, or `"streamable-http"`. */
  transport?: string;
  /** The executable to spawn for stdio servers, e.g. "npx". */
  command?: string;
  args?: string[];
  /**
   * Env var NAMES to forward from the process to a stdio server (for API keys
   * and the like). Values are never written in the surface, only the names.
   */
  env?: string[];
  /** Remote or loopback URL for Streamable HTTP MCP (`transport = "http"`). */
  url?: string;
  /** Optional env var NAME holding a bearer token for HTTP MCP. */
  api_key_env?: string;
  /** Optional short-lived token command (argv, no shell) for HTTP MCP. */
  api_key_cmd?: string;
  /** Optional separate renewal command run on HTTP MCP expiry/401. */
  api_key_refresh_cmd?: string;
  /** Optional timeout (ms, 1000..60000) for HTTP MCP auth commands. */
  api_key_cmd_timeout_ms?: number;
  /** Optional auth header name for HTTP MCP (e.g. `"api-key"`, `"x-api-key"`). */
  auth_header?: string;
  /** Optional auth scheme for HTTP MCP (`"bearer" | "raw" | "aws-sigv4"`). */
  auth_scheme?: "bearer" | "raw" | "aws-sigv4";
  /** Optional static non-secret headers for HTTP MCP requests. */
  headers?: Record<string, string>;
  /** Optional governance class (`"browser"` or `"computer_use"`). */
  kind?: "browser" | "computer_use";
}

/** Tools.toml: declared tools and MCP servers */
export interface ToolsDef {
  tools?: ToolDef[];
  mcp_servers?: Record<string, McpServerDef>;
}

export interface ToolDef {
  name: string;
  description?: string;
  enabled?: boolean;
  timeout_seconds?: number;
  /**
   * Opt-in line cap (CX3), read on the `bash` and `read` declarations only.
   * On `bash`, output longer than this keeps its first and last lines and
   * says how many were omitted. On `read`, a file is shown this many lines at
   * a time and the schema gains `offset` and `limit`. Absent -- the default --
   * means the behaviour before it existed: the 32 KB byte cap alone and
   * whole-file reads. See toolMaxLines.
   */
  max_lines?: number;
  /**
   * On the `edit` declaration only: `"compat"` offers `old_string` and
   * `new_string` and matches with whitespace, then indentation, ignored when
   * an exact match finds nothing, always uniquely. `"default"` (or absent) is
   * edit as it was. sweep_knobs.ts, docs/CONTRACTS.md §32.
   */
  variant?: string;
  /**
   * On the `bash` declaration only: `"handle"` keeps a command that outlives
   * `timeout_seconds` running as a job and offers the `job` tool beside bash;
   * `"kill"` (or absent) kills it, as before. soft_shell.ts,
   * docs/CONTRACTS.md §34.
   */
  soft_timeout?: string;
  /**
   * On the `edit` declaration only: when `true`, a successful non-hashline edit
   * appends a compact 1-indexed snippet of the changed lines (capped at 800
   * chars), saving a follow-up `read` turn on long-horizon SWE tasks.
   */
  show_changed_lines?: boolean;
}

/** System prompt template */
export interface SystemPrompt {
  content: string;
  version: string;
}

// ---------------------------------------------------------------------------
// TOML parser (simple, handles .gnomon config format)
// ---------------------------------------------------------------------------

/**
 * Parse a simple TOML file. Supports:
 * - Key-value pairs: key = "value"
 * - Tables: [table]
 * - Nested tables: [table.sub]
 * - Arrays: items = ["a", "b"]
 */
/**
 * parseToml, with the filename in the message.
 *
 * "line 12: cannot parse ..." is only actionable if the reader knows which of
 * the four surface files it came from.
 */
function parseTomlNamed(content: string, filename: string): Record<string, unknown> {
  try {
    return parseToml(content);
  } catch (e) {
    throw new Error(`.gnomon/${filename} ${(e as Error).message}`);
  }
}

export function parseToml(content: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  let currentTable: string | null = null;
  let currentObj: Record<string, unknown> = result;

  const lines = content.split("\n");
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    let trimmed = lines[lineNo].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // An array may span lines. Joining them here rather than parsing line by
    // line matters: an unjoined `key = [` parsed as the string "[", which
    // silently emptied every multi-line list in the surface.
    if (/=\s*\[[^\]]*$/.test(stripComment(trimmed))) {
      const parts: string[] = [stripComment(trimmed)];
      let depth =
        (parts[0].match(/\[/g) ?? []).length - (parts[0].match(/\]/g) ?? []).length;
      while (depth > 0 && lineNo + 1 < lines.length) {
        lineNo++;
        const next = stripComment(lines[lineNo].trim());
        if (!next) continue;
        parts.push(next);
        depth +=
          (next.match(/\[/g) ?? []).length - (next.match(/\]/g) ?? []).length;
      }
      trimmed = parts.join(" ");
    }

    // Array-of-tables header: [[tools]]. Must be tested before [table],
    // whose pattern also matches "[[tools]]" (capturing "[tools]") and would
    // otherwise fold every entry into one key named "[tools]".
    const arrayMatch = trimmed.match(/^\[\[(.+)\]\]$/);
    if (arrayMatch) {
      const parts = arrayMatch[1].split(".").map((x) => x.trim());
      let parent: Record<string, unknown> = result;
      for (let k = 0; k < parts.length - 1; k++) {
        if (!(parts[k] in parent)) parent[parts[k]] = {};
        parent = parent[parts[k]] as Record<string, unknown>;
      }
      const leaf = parts[parts.length - 1];
      if (!Array.isArray(parent[leaf])) parent[leaf] = [];
      const entry: Record<string, unknown> = {};
      (parent[leaf] as unknown[]).push(entry);
      currentTable = arrayMatch[1];
      currentObj = entry;
      continue;
    }

    // Table header
    const tableMatch = trimmed.match(/^\[(.+)\]$/);
    if (tableMatch) {
      currentTable = tableMatch[1];
      const parts = currentTable.split(".");
      currentObj = result;
      for (const part of parts) {
        const key = part.trim();
        if (!(key in currentObj)) {
          (currentObj as Record<string, unknown>)[key] = {};
        }
        currentObj = currentObj[key] as Record<string, unknown>;
      }
      continue;
    }

    // Key = value.
    //
    // Three key forms, all of them valid TOML and all three REJECTED here until
    // 2026-09-03 with a hard "cannot parse" that killed the whole surface load:
    //
    //   max-steps = 4      bare keys may contain '-'; the old pattern was
    //                      [a-zA-Z_][a-zA-Z0-9_]* and allowed no dash at all
    //   "0" = "result"     a quoted (basic-string) key — the natural spelling
    //                      for the numeric keys an [exit_codes] block wants
    //   'lit' = 1          a literal-string key
    //
    // The error said `cannot parse "max-steps = 4"`, which reads as "you wrote
    // invalid TOML" to someone who did not. For a harness whose proposition is
    // explicit configuration, refusing correct configuration is worse than most
    // of the things it refuses on purpose.
    //
    // Dotted keys (`a.b = 1`) are still not supported, and still throw — which
    // is the honest outcome, because pretending to read one would put the value
    // somewhere the writer did not ask for.
    const kvMatch = trimmed.match(
      /^(?:([A-Za-z0-9_-]+)|"([^"]*)"|'([^']*)')\s*=\s*(.+)$/
    );
    if (kvMatch) {
      const key = kvMatch[1] ?? kvMatch[2] ?? kvMatch[3]!;
      const value = stripComment(kvMatch[4]!);
      currentObj[key] = parseValue(value);
      continue;
    }

    // Anything reaching here matched none of the three shapes this parser
    // understands, and used to fall silently off the bottom of the loop.
    //
    // That silence is the dangerous part. `[roles.verifier` with the closing
    // bracket missing dropped the header and HOISTED its keys to the top level,
    // so the role vanished and its bash_allow became a root key read by nothing
    // — a role that appears to exist and is not there. `this is not toml`
    // vanished too. For a harness whose entire proposition is explicit
    // configuration, a line the parser cannot read must not be a line it
    // pretends it read.
    //
    // Thrown with the line number, because "somewhere in roles.toml" is not
    // materially better than silence.
    throw new Error(
      `line ${lineNo + 1}: cannot parse ${JSON.stringify(
        trimmed.length > 80 ? trimmed.slice(0, 80) + "…" : trimmed
      )}. Expected a [table] header, a [[array]] header, or key = value.`
    );
  }

  return result;
}

/**
 * The control characters TOML 1.0 refuses anywhere in a file, in strings and
 * comments alike: U+0000-U+0008, U+000A-U+001F and U+007F. Tab is allowed,
 * LF ends a line, and CR only as the first half of a CRLF line end.
 */
// eslint-disable-next-line no-control-regex
const TOML_CONTROL = /[\u0000-\u0008\u000A-\u001F\u007F]/;

/** One line holding a control character TOML refuses (tomlControlCharacters). */
export interface TomlControlCharacter {
  /** 1-based line. */
  line: number;
  /** 1-based column of the first such character on the line. */
  column: number;
  /** Its code point. */
  code: number;
  /** The [table] (or [[array]]) the line is in; null before any header. */
  table: string | null;
  /** The key whose value the line holds (a multi-line array's key on its later lines); null for a header, comment or blank line. */
  key: string | null;
}

/**
 * Every line of a TOML file holding a control character TOML 1.0 refuses
 * (#206). parseToml reads such a byte verbatim, as it reads an unknown
 * escape (CONTRACTS.md §5.4): refusing would stop a surface that loads today
 * from loading at all. But the byte renders as nothing, so a pattern holding
 * one reads correctly and matches nothing; auditSurface reports each line as
 * a warning, with the file, line and key. Lines and keys are found the way
 * parseToml finds them.
 */
export function tomlControlCharacters(content: string): TomlControlCharacter[] {
  const found: TomlControlCharacter[] = [];
  let table: string | null = null;
  let arrayKey: string | null = null;
  let depth = 0;
  const brackets = (t: string) => (t.match(/\[/g) ?? []).length - (t.match(/\]/g) ?? []).length;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.endsWith("\r") ? lines[i]!.slice(0, -1) : lines[i]!;
    const text = stripComment(raw.trim());
    let key: string | null = null;
    if (depth > 0) {
      key = arrayKey;
      depth += brackets(text);
    } else if (text) {
      const header = /^\[\[?(.+?)\]\]?$/.exec(text);
      const kv = /^(?:([A-Za-z0-9_-]+)|"([^"]*)"|'([^']*)')\s*=\s*([\s\S]*)$/.exec(text);
      if (kv) {
        key = kv[1] ?? kv[2] ?? kv[3]!;
        if (/=\s*\[[^\]]*$/.test(text)) {
          arrayKey = key;
          depth = brackets(text);
        }
      } else if (header) {
        table = header[1]!.trim();
      }
    }
    const at = raw.search(TOML_CONTROL);
    if (at >= 0) found.push({ line: i + 1, column: at + 1, code: raw.charCodeAt(at), table, key });
  }
  return found;
}

/**
 * Strip a trailing `# ...` comment from a value, honouring quoted strings.
 *
 * Every documented value in config.toml carries an inline comment listing its
 * legal values. Without this, `approval = "on_write"  # never | on_write | ...`
 * parses to the whole line, so no enum value ever matches.
 */
function stripComment(value: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    // A multi-line string opened and closed on this line ('''...''' or
    // """...""") is skipped whole: one or two quotes inside it are content, and
    // a `#` inside it is not a comment. Tracked one quote at a time, a value
    // like '''it's #1''' left quote state at the inner quote and lost
    // everything from the `#` on.
    if (!quote && (ch === "'" || ch === '"') && value.startsWith(ch.repeat(3), i)) {
      const end = tripleClose(value, i + 3, ch);
      if (end < 0) return value.trim(); // it spans lines: refused by the caller (CONTRACTS §5.2)
      i = end - 1;
      continue;
    }
    if (quote) {
      // Literal strings have no escapes, so only a basic string honours \".
      if (ch === quote && !(quote === '"' && value[i - 1] === "\\")) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

/**
 * Where a multi-line string whose body starts at `from` closes on this line:
 * the index just past its closing delimiter, or -1 when it does not close
 * here. TOML lets one or two quotes sit directly before the closing three (a
 * literal written with four closing quotes ends in one quote of content), so
 * the run of quotes at the close is read to its end, at most five, and its
 * last three are the delimiter. In a basic string an escaped quote is content.
 */
function tripleClose(value: string, from: number, q: "'" | '"'): number {
  for (let j = from; j <= value.length - 3; j++) {
    if (q === '"' && value[j] === "\\") {
      j++;
      continue;
    }
    if (value.startsWith(q.repeat(3), j)) {
      let end = j + 3;
      while (end < value.length && value[end] === q && end - j < 5) end++;
      return end;
    }
  }
  return -1;
}

/** TOML basic-string escapes. Unknown escapes are left alone rather than
 * throwing: this parser is lenient by design, and a surface that fails to load
 * over an unrecognised escape helps nobody. */
function unescapeBasic(raw: string): string {
  return raw.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (whole, esc: string) => {
    switch (esc) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "b": return "\b";
      case "f": return "\f";
      case '"': return '"';
      case "\\": return "\\";
      default:
        // Only a COMPLETE \uXXXX / \UXXXXXXXX is decoded. The guard used to be
        // `esc[0] === "u" || esc[0] === "U"`, which is also true for the `.`
        // branch of the alternation above -- so `\U` followed by anything that
        // is not eight hex digits reached parseInt("", 16) = NaN and
        // String.fromCodePoint(NaN) threw "Invalid code point NaN", failing the
        // whole surface load.
        //
        // The string that does this in practice is a Windows path:
        // `command = "C:\Users\me\server.exe"`. `\Users` is not a valid
        // escape, so on Windows the most ordinary thing a person can write in
        // tools.toml took the entire surface down with an error naming neither
        // the file's line nor the word "escape". Found 2026-09-05 by the new
        // windows-latest job, in mcp.test.ts.
        //
        // Left alone rather than thrown on, which is what the comment above has
        // always promised: this parser is lenient, and a surface that fails to
        // load over an unrecognised escape helps nobody.
        if ((esc[0] === "u" && esc.length === 5) || (esc[0] === "U" && esc.length === 9)) {
          return String.fromCodePoint(parseInt(esc.slice(1), 16));
        }
        return whole;
    }
  });
}

function parseValue(value: string): unknown {
  // A multi-line string written on one line: '''no escapes''' and """escapes""".
  // TOML 1.0 allows both to open and close on the same line. They fell into the
  // single-quote (or double-quote) branch below and came back with two of
  // their quotes at each end as content, silently: a trial spec's
  // `setup = '''T=$(head -c 12 /dev/urandom ...); printf ... "$T" > f'''` read
  // as `''T=$(...) ...''`, which a shell no longer takes as an assignment, so
  // the setup seeded an empty value and the check failed with exit 2 (a syntax
  // error at the trailing quotes). Spanning lines is still refused (§5.2).
  if (value.length >= 6 && value.startsWith("'''") && tripleClose(value, 3, "'") === value.length) {
    return value.slice(3, -3);
  }
  if (value.length >= 6 && value.startsWith('"""') && tripleClose(value, 3, '"') === value.length) {
    return unescapeBasic(value.slice(3, -3));
  }
  // Literal string: 'no escapes here'. This is the TOML idiom for regular
  // expressions, and it needs no unescaping by definition.
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }
  // Basic string: escapes ARE processed, per the TOML spec.
  //
  // They were not, and the old comment here recorded that as a quirk without
  // drawing the consequence. Writing a pattern the ordinary, spec-correct way —
  // bash_deny = ["rm\\s+-rf"] — produced the string `rm\\s+-rf`, a regex
  // containing a literal backslash, which matches nothing. So a deny written
  // that way protected NOTHING while the surface read as though it did, and the
  // failure was silent in the dangerous direction.
  //
  // gnomon's own surface never hit it only because it happens to use literal
  // strings throughout. Measured: "rm\\s+-rf" failed to match `rm -rf x`;
  // 'rm\\s+-rf' matched. Two spellings of the same intent, one of them inert.
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return unescapeBasic(value.slice(1, -1));
  }
  // Array. Split on top-level commas only: a pattern like '^(a|b),\\s' would
  // otherwise be torn in half, and a trailing comma would yield an empty item.
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    const items: string[] = [];
    let buf = "";
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (quote) {
        if (ch === quote && !(quote === '"' && inner[i - 1] === "\\")) quote = null;
        buf += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
      } else if (ch === ",") {
        items.push(buf);
        buf = "";
      } else {
        buf += ch;
      }
    }
    items.push(buf);
    return items.map((v) => v.trim()).filter(Boolean).map(parseValue);
  }
  // Boolean
  if (value === "true") return true;
  if (value === "false") return false;
  // Number
  if (/^-?\d+$/.test(value)) return parseInt(value, 10);
  if (/^-?\d+\.\d+$/.test(value)) return parseFloat(value);
  // Fallback: string
  return value;
}

// ---------------------------------------------------------------------------
// Config loader
// ---------------------------------------------------------------------------

/**
 * Resolve the .gnomon/ directory for a given root.
 * @param root Path to project root (default: process.cwd())
 * @returns Resolved path to .gnomon/ directory
 */
export function resolveGnomonDir(root?: string): string {
  // An explicit --dir means exactly that directory: no searching.
  if (root) {
    const gnomonDir = join(resolve(root), ".gnomon");
    if (!existsSync(gnomonDir)) {
      // A read-only directory keeps its surface in the state directory.
      const kept = join(workdirStateDir(resolve(root)), ".gnomon");
      if (existsSync(kept)) return kept;
      throw new Error(`.gnomon/ not found at ${gnomonDir}${readOnlyNote(resolve(root))}`);
    }
    return gnomonDir;
  }

  // Otherwise walk up from the cwd, the way git finds .git. Working from a
  // subdirectory of a project is normal, and requiring the exact project root
  // made it easy to run in the wrong place and get a confusing miss.
  //
  // A read-only working directory keeps its surface in the state directory
  // instead (workdirStateDir), with the cwd as its root. That surface stands
  // in for `<cwd>/.gnomon`, so it is checked at the cwd's level, before any
  // ancestor: `gnomon init` in a read-only directory below a project that
  // has its own .gnomon/ wrote it for exactly this directory, and
  // `gnomon trust grant --dir <cwd>` resolves to it too. Checked after the
  // ancestors (until 0.4.5), `gnomon task` ran the ancestor's surface with
  // the cwd's trust grant missing (CF1 wire test, 2026-11-07).
  const start = process.cwd();
  const kept = join(workdirStateDir(start), ".gnomon");
  let dir = start;
  for (;;) {
    const candidate = join(dir, ".gnomon");
    if (existsSync(candidate)) return candidate;
    if (dir === start && existsSync(kept)) return kept;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  throw new Error(
    `No .gnomon/ surface found in ${start} or any parent directory.${readOnlyNote(start)}\n` +
      `Run \`gnomon init\` in your project root to create one.`
  );
}

/**
 * Where gnomon keeps a read-only working directory's state: its `.gnomon/`
 * surface and every record gnomon writes beside one (`.gnomon-audit/`,
 * `.gnomon-sessions/`, ...). `$XDG_STATE_HOME/gnomon/workdirs/<key>`, else
 * `~/.local/state/...`, keyed by the first 16 hex of sha256 over the
 * directory's absolute path, so each directory has its own and the key
 * names no path. The directory itself is the root the tools work in
 * (`GnomonConfig.workRoot`). TB7, P2G41 (2026-11-05): a task whose /app was
 * read-only failed as "No .gnomon/ surface found", which named the symptom
 * and not the cause, while opencode solved it.
 */
export function workdirStateDir(dir: string): string {
  const base = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const key = createHash("sha256").update(resolve(dir)).digest("hex").slice(0, 16);
  return join(base, "gnomon", "workdirs", key);
}

/** The file in a workdir state directory that names the directory it serves. */
export const WORKDIR_MARKER = "WORKDIR";

/** Whether this process can create files in `dir`. */
export function isWritableDir(dir: string): boolean {
  try {
    accessSync(dir, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Said beside "not found" when the directory cannot be written: the cause. */
function readOnlyNote(dir: string): string {
  if (!existsSync(dir) || isWritableDir(dir)) return "";
  return (
    `\n${dir} is not writable (a read-only mount, or no write permission), so no .gnomon/ can be ` +
    `created there. \`gnomon init\` in it keeps the surface and gnomon's records in ` +
    `${workdirStateDir(dir)} instead, and the tools still work in ${dir}.`
  );
}

/**
 * The directory the tools work in: the project root, which is the parent of
 * `.gnomon/`, or, for a surface kept in the state directory, the read-only
 * directory it serves.
 */
export function workRootOf(config: Pick<GnomonConfig, "gnomonDir" | "workRoot">): string {
  return config.workRoot ?? resolve(config.gnomonDir, "..");
}

/** The directory a state-kept surface serves, or undefined for an ordinary one. */
function workRootFor(gnomonDir: string): string | undefined {
  const marker = join(dirname(gnomonDir), WORKDIR_MARKER);
  if (!existsSync(marker)) return undefined;
  const base = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  if (!resolve(gnomonDir).startsWith(join(base, "gnomon", "workdirs") + sep)) return undefined;
  try {
    const dir = readFileSync(marker, "utf-8").trim();
    return dir && isAbsolute(dir) ? dir : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Load a TOML config file from .gnomon/.
 * @param gnomonDir Path to .gnomon/ directory
 * @param filename TOML filename (or directory for profile subdirectory)
 * @returns Parsed config object
 */
function loadToml<T = Record<string, unknown>>(
  gnomonDir: string,
  filename: string
): T {
  const filePath = join(gnomonDir, filename);

  // Handle profile subdirectory: glob all .toml files
  if (filename === "profiles") {
    const profilesDir = filePath;
    if (!existsSync(profilesDir)) {
      return {} as T;
    }

    const files = readdirSync(profilesDir)
      .filter((f: string) => f.endsWith(".toml"))
      .sort();

    const result: Record<string, unknown> = {};
    for (const file of files) {
      const name = file.replace(/\.toml$/, "");
      const content = readFileSync(join(profilesDir, file), "utf-8");
      result[name] = parseTomlNamed(content, `profiles/${file}`);
    }
    return result as T;
  }

  if (!existsSync(filePath)) {
    return {} as T;
  }

  const content = readFileSync(filePath, "utf-8");
  return parseTomlNamed(content, filename) as T;
}

/**
 * Load the full .gnomon/ configuration.
 * @param root Project root path
 * @returns Typed configuration object
 */
/**
 * Which profile applies, and what it does.
 *
 * `role_profile` was a PUBLISHED ENUMERATION that nothing read. `gnomon init`
 * scaffolded `role_profile = "local_first"` and shipped two profile files;
 * `loadConfig` parsed them into `config.profiles`; and not one line of the
 * harness ever applied them. Rule 6 was satisfied in the letter — the options
 * were published — while `enumerations --json` advertised
 * `["local_first","frontier_plan","all_remote"]` to a reader who would
 * reasonably conclude that choosing one changed where inference goes. It did
 * not, and there is no worse thing for a config key to do.
 *
 * It also happens to be the feature that would have saved the most pain: a user
 * spent an evening hand-editing roles.toml to point `plan` at a cloud endpoint,
 * which is exactly what `role_profile = "frontier_plan"` says.
 *
 * A profile may set any per-role field — model, endpoint, temperature, tools.
 * It is merged OVER the base role, per field, so a profile that names only a
 * model leaves the endpoint alone.
 */
export function applyProfile(
  roles: Roles,
  profiles: Profiles,
  name: string | undefined
): { roles: Roles; applied?: string; problem?: string; shadowed?: ShadowedRouting[] } {
  if (!name) return { roles };
  const def = (profiles as Record<string, unknown>)[name] as
    | { roles?: Record<string, Record<string, unknown>> }
    | undefined;
  if (!def) {
    // Named and missing is a surface error, and it is reported rather than
    // ignored: silently running the base roles is how a profile becomes
    // decorative in the first place.
    const known = Object.keys(profiles).sort().join(", ") || "none";
    return { roles, problem: `profile "${name}" is not in .gnomon/profiles/ (have: ${known})` };
  }
  const overrides = def.roles ?? {};
  const merged: Roles = { ...roles };
  const shadowed: ShadowedRouting[] = [];
  for (const [role, fields] of Object.entries(overrides)) {
    // A roles.toml routing value the profile replaces with a DIFFERENT one is
    // an edit that does nothing. Equal values are the scaffold's normal state
    // and say nothing worth reporting.
    const base = (roles[role] ?? {}) as Record<string, unknown>;
    for (const field of ROUTING_FIELDS) {
      const over = (fields as Record<string, unknown>)[field];
      if (field in base && over !== undefined && base[field] !== over) {
        shadowed.push({ role, field, base: String(base[field]), profile: String(over) });
      }
    }
    merged[role] = { ...(merged[role] ?? {}), ...(fields as object) } as Roles[string];
  }
  return { roles: merged, applied: name, ...(shadowed.length > 0 ? { shadowed } : {}) };
}

/** A roles.toml `model`/`endpoint` the active profile overrides with another value. */
export interface ShadowedRouting {
  role: string;
  field: (typeof ROUTING_FIELDS)[number];
  /** The value roles.toml declares, which a run does not use. */
  base: string;
  /** The value the profile declares, which a run does use. */
  profile: string;
}

/**
 * Which file a role's `model`/`endpoint` is actually read from.
 *
 * A profile is merged OVER the base role, per field, so for a role the active
 * profile declares, `.gnomon/roles.toml` is not what a run reads. Every writer
 * and every instruction that named roles.toml unconditionally was therefore
 * wrong for exactly the roles a scaffolded project ships: `gnomon init` writes
 * `role_profile = "local_first"` and a `local_first.toml` that restates
 * `model` and `endpoint` for plan, implement, critique and smol, so the edit
 * that init and launch both tell you to make had no effect, and
 * `gnomon endpoint add --role plan` printed a routing change that never
 * happened. Found 2026-09-08 by an independent check of the v0.2.3 release.
 *
 * Only the routing fields count. A profile that sets `temperature` alone does
 * not take the role's model away from roles.toml, and saying it did would send
 * an editor to the wrong file just as surely.
 */
export interface RoleWriteTarget {
  /** Absolute path of the file whose `[roles.<role>]` block a run reads. */
  path: string;
  /** The path as a reader knows it: `.gnomon/roles.toml`, or the profile. */
  label: string;
  /** The profile that governs this role, when one does. */
  profile?: string;
  /** The routing fields that profile takes over from the base role. */
  shadowed?: string[];
}

const ROUTING_FIELDS = ["model", "endpoint"] as const;

export function roleWriteTarget(config: GnomonConfig, role: string): RoleWriteTarget {
  const base: RoleWriteTarget = {
    path: join(config.gnomonDir, "roles.toml"),
    label: ".gnomon/roles.toml",
  };
  const name = config.profile?.name;
  if (!name) return base;
  const def = (config.profiles as Record<string, unknown>)[name] as
    | { roles?: Record<string, Record<string, unknown>> }
    | undefined;
  const block = def?.roles?.[role];
  if (!block) return base;
  const shadowed = ROUTING_FIELDS.filter((f) => f in block);
  if (shadowed.length === 0) return base;
  return {
    path: join(config.gnomonDir, "profiles", `${name}.toml`),
    label: `.gnomon/profiles/${name}.toml`,
    profile: name,
    shadowed: [...shadowed],
  };
}

/**
 * The file to send someone to when they want to change a model tag.
 *
 * `init` and `launch` say "check .gnomon/roles.toml"; when a profile governs
 * every role that carries a model, that sentence names a file whose edits do
 * nothing. Returns the target that covers the most roles, so the instruction
 * points at the file the reader will actually be editing.
 */
export function modelEditTarget(config: GnomonConfig): RoleWriteTarget {
  const base: RoleWriteTarget = {
    path: join(config.gnomonDir, "roles.toml"),
    label: ".gnomon/roles.toml",
  };
  const counts = new Map<string, { target: RoleWriteTarget; n: number }>();
  for (const role of Object.keys(config.roles)) {
    const t = roleWriteTarget(config, role);
    const seen = counts.get(t.path);
    if (seen) seen.n += 1;
    else counts.set(t.path, { target: t, n: 1 });
  }
  // A tie goes to roles.toml: it is the file the reader already knows about,
  // and it is where a role the profile does not name is still edited.
  let best: { target: RoleWriteTarget; n: number } | undefined;
  for (const entry of counts.values()) {
    const better =
      !best || entry.n > best.n || (entry.n === best.n && entry.target.path === base.path);
    if (better) best = entry;
  }
  return best?.target ?? base;
}

/**
 * The second file a model pick has to touch: roles.toml, when the profile is
 * the target.
 *
 * `roleWriteTarget` made the pickers write the file a run reads, and that fixed
 * the routing. It left the surface disagreeing with itself. The scaffold
 * restates every role's `model` and `endpoint` in both roles.toml and
 * `local_first.toml`, and a pick changed only the profile, so roles.toml kept
 * the old tag. On every start after that, the shadowed-routing audit printed
 * one "is ignored" line per changed field, four to eight of them after the
 * first-run picker. Each was true, and each pointed at /models or
 * `gnomon endpoint add` as the fix, which are the commands that had caused it.
 * Found 2026-11-01 while every documented command was verified for the guide
 * (#69).
 *
 * So a pick changes both files, and the two agree again. The profile is still
 * the file that decides the route. roles.toml is updated so that it no longer
 * states a different value, and two limits keep that from becoming a second
 * routing change:
 *
 * - **Only the surface's own profile.** A `--profile` override is chosen for
 *   one run. A pick made under it goes to that profile alone. Copying it into
 *   roles.toml would move the base that `role_profile` and every other profile
 *   inherit from, and would bring the warning back on the next ordinary start.
 * - **Only lines roles.toml already has.** The pick replaces an existing
 *   `model` or `endpoint` line and never adds one. A surface that keeps routing
 *   in its profiles stays that way. A field roles.toml does not set cannot
 *   disagree with anything.
 *
 * Undefined when roles.toml is already the target, or when it must be left as
 * it is.
 */
export function roleMirrorTarget(config: GnomonConfig, role: string): RoleWriteTarget | undefined {
  const target = roleWriteTarget(config, role);
  if (!target.profile) return undefined;
  const own = (config.config.defaults as { role_profile?: string } | undefined)?.role_profile;
  if (target.profile !== own) return undefined;
  return { path: join(config.gnomonDir, "roles.toml"), label: ".gnomon/roles.toml" };
}

/**
 * Load the same surface again, under the same `--profile`.
 *
 * Both mid-session reloads (after /models writes a pick, and after a turn moves
 * the surface) called `loadConfig(root)` with no profile. A session started
 * with `--profile frontier_plan` therefore came back on the surface's
 * `role_profile` with nothing on screen to say so. /models had just written its
 * pick into frontier_plan.toml, the profile the reload stopped reading, so the
 * model it announced was not the one the next turn used.
 */
export function reloadConfig(config: GnomonConfig): GnomonConfig {
  return loadConfig(
    workRootOf(config),
    config.profile?.overridden ? config.profile.requested : undefined
  );
}

export function loadConfig(
  root?: string,
  profileOverride?: string,
  /** `residency: false` reads the roles as declared, before `[compliance] allowed_regions` closes any side (the data-flow register). */
  opts: { residency?: boolean } = {}
): GnomonConfig {
  const gnomonDir = resolveGnomonDir(root);
  const baseRoles = ((loadToml<Record<string, unknown>>(gnomonDir, "roles.toml") as Record<string, unknown>).roles ?? {}) as Roles;
  const cfg = loadToml<Config>(gnomonDir, "config.toml");
  const profiles = loadToml<Profiles>(gnomonDir, "profiles") as unknown as Profiles;
  // The surface names the default; --profile overrides it and is DISCLOSED at
  // startup, the same way GNOMON_MODEL_URL is, because it changes behaviour
  // without moving the hash.
  const wanted = profileOverride ?? (cfg.defaults as { role_profile?: string } | undefined)?.role_profile;
  const applied = applyProfile(baseRoles, profiles, wanted);

  const workRoot = workRootFor(gnomonDir);
  const ruled = opts.residency === false ? (c: GnomonConfig) => c : applyResidency;
  return ruled({
    gnomonDir,
    ...(workRoot ? { workRoot } : {}),
    profile: {
      name: applied.applied,
      requested: wanted,
      overridden: Boolean(profileOverride),
      problem: applied.problem,
      ...(applied.shadowed ? { shadowed: applied.shadowed } : {}),
    },
    config: cfg,
    policy: loadToml<Policy>(gnomonDir, "policy.toml"),
    // roles.toml has [roles.X] headers → parseToml wraps in {roles: {...}}
    roles: applied.roles,
    profiles,
    tools: loadToml<ToolsDef>(gnomonDir, "tools.toml"),
    // system.md is plain text, not TOML — read directly
    system: (() => {
      const filePath = join(gnomonDir, "system.md");
      const content = existsSync(filePath)
        ? readFileSync(filePath, "utf-8")
        : "";
      return { content, version: "0.1" } as SystemPrompt;
    })(),
  });
}

/** Complete gnomon configuration */
export interface GnomonConfig {
  gnomonDir: string;
  /**
   * The directory the tools work in, when it is not the parent of
   * `gnomonDir`: a read-only working directory whose surface is kept in the
   * state directory (workdirStateDir). Absent for every ordinary surface.
   * Read through workRootOf.
   */
  workRoot?: string;
  /**
   * Set only when policy.toml declares `[compliance] allowed_regions`: the
   * rule, and each fallback or escalation it closed (applyResidency). A
   * primary endpoint it does not admit is refused by resolveEndpoint.
   */
  residency?: Residency;
  /** Which profile was applied to `roles`, and whether a flag chose it. */
  profile?: {
    name?: string;
    requested?: string;
    overridden: boolean;
    problem?: string;
    /** roles.toml routing values this profile replaces, so a run never reads them. */
    shadowed?: ShadowedRouting[];
  };
  config: Config;
  policy: Policy;
  roles: Roles;
  profiles: Profiles;
  tools: ToolsDef;
  system: SystemPrompt;
}

/**
 * Get the role definition for a given role name.
 */
export function getRole(config: GnomonConfig, role: string): RoleDef {
  const def = config.roles[role];
  if (!def) {
    throw new Error(`Role not found: "${role}". Available: ${Object.keys(config.roles).join(", ")}`);
  }
  return def;
}

/**
 * Get the profile definition for a given profile name.
 */
export function getProfile(config: GnomonConfig, name: string): ProfileDef {
  const profiles = config.profiles;
  if (!profiles[name]) {
    throw new Error(`Profile not found: "${name}". Available: ${Object.keys(profiles).join(", ")}`);
  }
  return profiles[name];
}

/**
 * Check if a tool is enabled.
 */
export function isToolEnabled(config: GnomonConfig, toolName: string): boolean {
  const declared = config.tools.tools?.find((t) => t.name === toolName);
  if (!declared) return false;
  if (declared.enabled === false) return false;

  // config.toml may disable a declared tool without removing the declaration.
  const override = config.config.tools?.find((t) => t.name === toolName);
  return override?.enabled !== false;
}

/** The declarations that read `max_lines`. On any other tool it does nothing, and the audit says so. */
export const LINE_CAPPED_TOOLS = ["bash", "read"] as const;
export type LineCappedTool = (typeof LINE_CAPPED_TOOLS)[number];

/**
 * The smallest `max_lines` honoured. A window of a handful of lines turns one
 * read into dozens of calls, each paying the whole prompt again, which is the
 * opposite of what the cap is for. Below this the key is ignored and the
 * audit says so, rather than being quietly raised.
 */
export const MIN_MAX_LINES = 10;

/**
 * `max_lines` from a tool's `[[tools]]` declaration in tools.toml, when it is
 * a whole number of at least MIN_MAX_LINES; otherwise undefined, which is the
 * behaviour before the key existed.
 *
 * Opt-in, and in tools.toml beside `timeout_seconds` because both change what
 * one tool does, and because Rule 3 puts tool schemas there: declaring it on
 * `read` changes read's schema, and the surface hash moves with it. Read from
 * tools.toml only, as `timeout_seconds` is; the `[[tools]]` overrides in
 * config.toml carry `enabled` and nothing else.
 *
 * NOT VERIFIED as a default: SWE-agent's ACI found a windowed file view beat
 * whole-file views by 5.3 points, on other models and another harness. Here
 * it stays off until a paired A/B on gnomon's own lanes says otherwise.
 */
export function toolMaxLines(config: GnomonConfig, name: LineCappedTool): number | undefined {
  const v = (config.tools.tools ?? []).find((t) => t.name === name)?.max_lines;
  return typeof v === "number" && Number.isInteger(v) && v >= MIN_MAX_LINES ? v : undefined;
}

/** Both caps, or undefined when neither is declared -- the default. */
export function resolveMaxLines(config: GnomonConfig): { bash?: number; read?: number } | undefined {
  const bash = toolMaxLines(config, "bash");
  const read = toolMaxLines(config, "read");
  if (bash === undefined && read === undefined) return undefined;
  return { ...(bash !== undefined ? { bash } : {}), ...(read !== undefined ? { read } : {}) };
}

/** Every tool the surface declares, in declaration order. */
export function declaredTools(config: GnomonConfig): ToolDef[] {
  // Sorted, because Rule 3 says "resolved from .gnomon/tools.toml, sorted,
  // hashed" and this returned file order. Two surfaces with identical tools
  // written in a different order presented the model a differently-ordered
  // schema list, and MCP tools are appended in CONNECTION order on top of
  // that — so the same surface could differ between runs whenever a server
  // was slow. Consistent field order is also the cheapest of the three levers
  // the current top-of-leaderboard harness attributes its tool-call
  // reliability to, and a stable prefix is what makes prompt caching hit.
  // Byte-wise, NOT localeCompare — the same rule this file already applies to
  // manifest paths, and for the same reason. localeCompare goes through ICU,
  // whose collation tables differ between Node builds (a small-icu binary
  // collates differently from a full-icu one) and between ICU versions. Rule 3
  // says tool schemas are "sorted, hashed"; a sort whose result depends on which
  // Node compiled the harness is not a sort that can be hashed and compared
  // across machines. Demonstrated divergence on realistic names: localeCompare
  // orders ["Read", "mcp__fs__read", "read"] differently from byte order, and
  // MCP tools carry exactly that shape of name.
  return [...(config.tools.tools ?? [])].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  );
}

/** The context-window policy, fully resolved with declared defaults. */
export interface ResolvedContext {
  policy: ContextPolicy;
  retain_after: number;
  max_context_tokens: number;
  compaction: Compaction;
  summary_role: string;
  summary_style: SummaryStyle;
  reserve_output: number;
  /** "chars4" unless the surface declares "calibrated" */
  token_estimate: TokenEstimate;
}

const CONTEXT_POLICIES: ContextPolicy[] = ["full", "sliding_window", "summary"];
const SUMMARY_STYLES: SummaryStyle[] = ["prose", "structured"];
const COMPACTIONS: Compaction[] = ["discard", "summary", "truncate"];

function pickEnum<T extends string>(value: unknown, legal: T[], fallback: T): T {
  return typeof value === "string" && (legal as string[]).includes(value)
    ? (value as T)
    : fallback;
}

function pickInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return fallback;
}

/** A declared positive whole number, or undefined. */
function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

/** `[defaults] max_context_tokens`, or 65536 when the surface says nothing. */
export function defaultContextWindow(config: GnomonConfig): number {
  return pickInt(config.config.defaults?.max_context_tokens, 65536);
}

/** What an Ollama request carries when the window is only the model's trained length. */
export const OLLAMA_NUM_CTX_DEFAULT = 32768;

/** The endpoint's `num_ctx` key, for an Ollama target only. */
function numCtxOf(v: unknown, kind: EndpointKind | undefined): { ollamaNumCtx?: number } {
  return kind === "ollama" && typeof v === "number" && Number.isInteger(v) && v >= 0 ? { ollamaNumCtx: v } : {};
}

/**
 * The window fields of a route target, from its endpoint's declaration.
 *
 * A number is `declared`. `"auto"` is what this process has already resolved
 * for the URL and model (settleContextWindows in prompt_loop.ts does the
 * asking); until then, or when nothing was found, it is `[defaults]
 * max_context_tokens` marked `default`, which trims exactly as an undeclared
 * endpoint does. No key on the endpoint, on a kind with a listing, is treated
 * as "auto" (`contextImplicit`) with `[defaults]` as the fallback; a number on
 * the endpoint always wins. Anything else is the object an undeclared endpoint
 * always got.
 */
function contextWindowOf(
  config: GnomonConfig,
  declared: unknown,
  at: { url: string; kind?: EndpointKind; model: string }
): Pick<RouteTarget, "contextTokens" | "contextSource" | "contextAuto" | "contextImplicit" | "ollamaCtx"> {
  const tokens = positiveInt(declared);
  // B1 (2026-11-22): a window not declared on the endpoint is asked of the
  // endpoint, as "auto" does, when its kind has a listing that can answer.
  // `[defaults] max_context_tokens` is only the fallback for when it cannot;
  // a number on the endpoint is the surface's word and wins.
  const asks =
    declared === AUTO_WINDOW ||
    (declared === undefined &&
      // The test suite's switch (vitest.setup.ts): most suites script one fetch per
      // model call, and a listing probe would be an extra call they did not script.
      ((process.env.GNOMON_WINDOW_LOOKUP !== "off" && windowProbes(at).length > 0) ||
        // A hosted model the catalog knows is resolved without a network call.
        knownHostedWindow(at) !== undefined));
  if (asks) {
    const known = rememberedWindow(at);
    const ollamaCtx = at.kind === "ollama" && known?.modelfile ? known.tokens : undefined;
    return known?.tokens
      ? {
          contextTokens: known.tokens,
          contextSource: known.source,
          contextAuto: true,
          ...(declared === AUTO_WINDOW ? {} : { contextImplicit: true as const }),
          ...(ollamaCtx ? { ollamaCtx } : {}),
        }
      : {
          contextTokens: defaultContextWindow(config),
          contextSource: "default",
          contextAuto: true,
          ...(declared === AUTO_WINDOW ? {} : { contextImplicit: true as const }),
        };
  }
  // B2: Ollama runs a model with its own context unless the request names one,
  // so a number the endpoint declared is also what the request carries. The
  // `[defaults]` number is a fallback, not an instruction to allocate.
  const sent = at.kind === "ollama" ? tokens : undefined;
  return {
    ...(tokens ? { contextTokens: tokens, contextSource: "declared" as const } : { contextTokens: undefined }),
    ...(sent ? { ollamaCtx: sent } : {}),
  };
}

/**
 * Resolve the context-window policy from config.toml.
 *
 * `[context]` and `[defaults].max_context_tokens` / `.compaction` are already
 * declared in the surface and already part of the surface hash — this reads
 * what is there rather than introducing new configuration.
 */
export function resolveContext(
  config: GnomonConfig,
  /**
   * The target a turn is routed to. Its endpoint's declared window replaces
   * `[defaults] max_context_tokens`: P2G (2026-11) ran a cloud model with a
   * window of hundreds of thousands of tokens under the 65536 default, and the
   * leg checkpoint trimmed its working context to ~39k every 12 steps.
   */
  target?: { contextTokens?: number }
): ResolvedContext {
  const ctx = config.config.context ?? {};
  const defaults = config.config.defaults ?? {};
  const window = target?.contextTokens ?? defaultContextWindow(config);
  return {
    policy: pickEnum(ctx.policy, CONTEXT_POLICIES, "sliding_window"),
    retain_after: pickInt(ctx.retain_after, 2048),
    max_context_tokens: window,
    compaction: pickEnum(defaults.compaction, COMPACTIONS, "summary"),
    summary_role:
      typeof ctx.summary_role === "string" ? ctx.summary_role : "smol",
    summary_style: pickEnum(ctx.summary_style, SUMMARY_STYLES, "prose"),
    reserve_output: (() => {
      const budget = window;
      // 15% of the window, at least 1024 — but never more than 40% of it.
      // Without the cap a small max_context_tokens was consumed entirely by
      // the floor, leaving no room for history at all.
      const wanted = Math.max(1024, Math.floor(budget * 0.15));
      return pickInt(ctx.reserve_output, Math.min(wanted, Math.floor(budget * 0.4)));
    })(),
    token_estimate: pickEnum(ctx.token_estimate, TOKEN_ESTIMATES, "chars4"),
  };
}

// ---------------------------------------------------------------------------
// Context hygiene: observation masking and the environment bootstrap.
//
// Both opt-in, and both resolved separately from resolveContext on purpose:
// ResolvedContext is printed and fingerprinted as it stands, and an absent key
// has to leave every byte of that, and of every request, where it was. Each
// resolver returns null when its key is absent, and every call site treats
// null as "do exactly what the build before this did".
// ---------------------------------------------------------------------------

/** `[context] digest`: on only when it is exactly `true`. */
export function resolveDigest(config: GnomonConfig): boolean {
  return (config.config.context as { digest?: unknown } | undefined)?.digest === true;
}

/** Default per-tool output cap in bytes before spilling to disk. */
export const DEFAULT_MAX_TOOL_OUTPUT_BYTES = 32_000;
/** Minimum allowed `[context] max_tool_output_bytes`. */
export const MIN_MAX_TOOL_OUTPUT_BYTES = 1024;

/** `[context] leg_ledger`: on only when it is exactly `true`. */
export function resolveLegLedger(config: GnomonConfig): boolean {
  return (config.config.context as { leg_ledger?: unknown } | undefined)?.leg_ledger === true;
}

/** `[context] max_tool_output_bytes`: declared integer >= 1024, else 32000. */
export function resolveMaxToolOutputBytes(config: GnomonConfig): number {
  const v = (config.config.context as { max_tool_output_bytes?: unknown } | undefined)?.max_tool_output_bytes;
  return typeof v === "number" && Number.isInteger(v) && v >= MIN_MAX_TOOL_OUTPUT_BYTES
    ? v
    : DEFAULT_MAX_TOOL_OUTPUT_BYTES;
}

/** `[context] compact_on_kv_pct`: declared integer 1..99, else undefined (off). */
export function resolveCompactOnKvPct(config: GnomonConfig): number | undefined {
  const v = (config.config.context as { compact_on_kv_pct?: unknown } | undefined)?.compact_on_kv_pct;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 99 ? v : undefined;
}

/** Observation masking, fully resolved. */
export interface ResolvedMasking {
  /** The newest tool results always kept verbatim. */
  keep_last: number;
  /** Fraction of the window the turn's context must reach before a batch. */
  at_fill: number;
  /** The fewest results a batch masks; fewer eligible means no batch yet. */
  batch: number;
  /** Larger, rarer batches and first-line stubs (see maskObservations). */
  cache_aware?: boolean;
  /** Keep-scored ordering: spare high-keep failures/diffs and mask low-keep listings first. */
  keep_scored?: boolean;
}

/**
 * What a DECLARED `[context.mask_observations]` uses for a key it leaves out.
 * Never consulted when the table is absent: absent is no masking at all.
 *
 * - keep_last 10: the window the Complexity Trap study used (SWE-agent, the
 *   last 10 observations verbatim; arXiv 2508.21433).
 * - at_fill 0.5: under the leg checkpoint's trim budget (60% of the window),
 *   so a declared mask acts before the lossy trim would.
 * - batch 5: once past the threshold, the prompt prefix is rewritten at most
 *   once per five new tool results rather than on every call. Hybrid-attention
 *   models (Qwen3.5/3.6 under llama.cpp) cannot truncate a cached prefix, so
 *   each rewrite costs a re-prefill from the first changed byte.
 */
export const MASK_DEFAULTS: Readonly<ResolvedMasking> = Object.freeze({
  keep_last: 10,
  at_fill: 0.5,
  batch: 5,
});

/** The keys `[context.mask_observations]` reads. */
// cache_aware and keep_scored are switches, not numbers: absent means off.
export const MASK_KEYS = [...Object.keys(MASK_DEFAULTS), "cache_aware", "keep_scored"];

/**
 * Read `[context.mask_observations]`. Null when it is absent -- or not a table,
 * which auditSurface refuses before a run can start.
 */
export function resolveMasking(config: GnomonConfig): ResolvedMasking | null {
  const raw = config.config.context?.mask_observations as unknown;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, min: number): number | undefined =>
    typeof v === "number" && Number.isInteger(v) && v >= min ? v : undefined;
  const fill =
    typeof r.at_fill === "number" && Number.isFinite(r.at_fill) && r.at_fill >= 0 && r.at_fill < 1
      ? r.at_fill
      : undefined;
  return {
    keep_last: int(r.keep_last, 0) ?? MASK_DEFAULTS.keep_last,
    at_fill: fill ?? MASK_DEFAULTS.at_fill,
    batch: int(r.batch, 1) ?? MASK_DEFAULTS.batch,
    ...(r.cache_aware === true ? { cache_aware: true } : {}),
    ...(r.keep_scored === true ? { keep_scored: true } : {}),
  };
}

/** The platform keys a `[bootstrap.<id>]` block declares its probes under. */
export const BOOTSTRAP_PLATFORMS = ["linux", "macos", "windows"] as const;
export type BootstrapPlatform = (typeof BOOTSTRAP_PLATFORMS)[number];

/**
 * Which platform key this machine reads. Windows runs the bash tool in Git
 * Bash, so its probes are shell too; every platform that is neither Windows
 * nor macOS reads `linux`, the POSIX variant.
 */
export function bootstrapPlatform(platform: NodeJS.Platform = process.platform): BootstrapPlatform {
  return platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";
}

/**
 * What a declared `[bootstrap.<id>]` uses for a limit it leaves out. A
 * snapshot of a few hundred tokens is the size Meta-Harness injected; 3000
 * bytes is about 750 estimated tokens, paid on every call of the session.
 */
export const BOOTSTRAP_DEFAULTS = Object.freeze({ max_bytes: 3000, max_lines: 12, timeout_ms: 20_000 });

/** The keys a `[bootstrap.<id>]` block reads. */
export const BOOTSTRAP_KEYS: readonly string[] = [...BOOTSTRAP_PLATFORMS, ...Object.keys(BOOTSTRAP_DEFAULTS)];

/** The environment bootstrap, fully resolved for this machine. */
export interface ResolvedBootstrap {
  /** The `[bootstrap.<id>]` the surface selected, or `env_snapshot` for the built-in. */
  id: string;
  /**
   * Set on the built-in snapshot (`[context] env_snapshot = true`,
   * sweep_knobs.ts): its command is gnomon's, not the surface's, and its
   * block ends with what the policy lets the network do.
   */
  builtin?: true;
  platform: BootstrapPlatform;
  /** The probes declared for this platform; null when it declares none. */
  probes: string[] | null;
  /** The one compound command that runs; null when there is nothing to run. */
  command: string | null;
  max_bytes: number;
  max_lines: number;
  timeout_ms: number;
}

/**
 * Compose a probe list into ONE compound shell command.
 *
 * Each probe is labelled with its own text, runs in a subshell (a `cd` in one
 * cannot move the next), has stderr folded in -- "command not found" is
 * exactly what the snapshot is for -- and is cut to `maxLines` lines so one
 * chatty probe cannot crowd out the rest. The `)` sits on its own line so a
 * probe ending in a `# comment` cannot swallow it. Deterministic: the same
 * list gives the same bytes, which is what the hash and the audit record need.
 */
export function composeBootstrapCommand(probes: string[], maxLines: number): string {
  const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return probes
    .map((p) => `printf '%s\\n' ${quote(`$ ${p}`)}; ( ${p}\n) 2>&1 | head -n ${Math.max(1, Math.floor(maxLines))}`)
    .join("\n");
}

/**
 * Read `[context] bootstrap` and the `[bootstrap.<id>]` it names. Null when no
 * bootstrap is selected. A selected id with no block, or no probes for this
 * platform, resolves with `command: null`: the turn then runs without a
 * snapshot and says so (`outcome: "unavailable"`), and auditSurface has
 * already refused the first case before any run.
 */
export function resolveBootstrap(
  config: GnomonConfig,
  platform: NodeJS.Platform = process.platform
): ResolvedBootstrap | null {
  const id = config.config.context?.bootstrap as unknown;
  if (typeof id !== "string" || id.trim() === "") {
    // `[context] env_snapshot = true` with no declared bootstrap: the
    // built-in probe, under the same path, records and limits.
    if (!resolveEnvSnapshot(config)) return null;
    const fam = bootstrapPlatform(platform);
    const command = envSnapshotCommand(fam);
    return {
      id: ENV_SNAPSHOT_ID,
      builtin: true,
      platform: fam,
      probes: [command],
      command,
      max_bytes: ENV_SNAPSHOT_LIMITS.max_bytes,
      max_lines: ENV_SNAPSHOT_LIMITS.max_lines,
      timeout_ms: ENV_SNAPSHOT_LIMITS.timeout_ms,
    };
  }
  const blocks = (config.policy?.bootstrap ?? {}) as Record<string, unknown>;
  const decl = (Object.prototype.hasOwnProperty.call(blocks, id) ? blocks[id] : undefined) as
    | Record<string, unknown>
    | undefined;
  const fam = bootstrapPlatform(platform);
  const list = decl && typeof decl === "object" ? decl[fam] : undefined;
  const probes = Array.isArray(list)
    ? list.filter((p): p is string => typeof p === "string" && p.trim() !== "")
    : [];
  const pos = (v: unknown, d: number): number =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : d;
  const max_lines = pos(decl?.max_lines, BOOTSTRAP_DEFAULTS.max_lines);
  return {
    id,
    platform: fam,
    probes: probes.length > 0 ? probes : null,
    command: probes.length > 0 ? composeBootstrapCommand(probes, max_lines) : null,
    max_bytes: pos(decl?.max_bytes, BOOTSTRAP_DEFAULTS.max_bytes),
    max_lines,
    timeout_ms: pos(decl?.timeout_ms, BOOTSTRAP_DEFAULTS.timeout_ms),
  };
}

/** The `[ui]` block, fully resolved with defaults. */
export interface ResolvedUi {
  theme: string;
  meta: MetaField[];
  meta_style: MetaStyle;
  think: ThinkMode;
  cot: CotMode;
  spinner: boolean;
  color: boolean;
  /**
   * Render the answer's markdown, rather than printing the source.
   *
   * A model answers in markdown whether or not anything reads it, so a
   * comparison table arrived as a wall of pipes and `**bold**` kept its
   * asterisks. Off prints exactly what the model returned, which is what you
   * want when the answer *is* the markdown you are about to paste elsewhere.
   */
  markdown: boolean;
  /** `[ui] style`: the boxed look, or the classic one. Absent reads as "auto". */
  style?: UiStyle;
  /** `[ui] spinner` named a style; `spinner = false` is `spinner: false`. Absent reads as "sundial". */
  spinner_style?: SpinnerStyle;
  /** Runtime: is the boxed look in force this session? Set by the loop. */
  boxed?: boolean;
  /** `[ui] panels`; absent reads as "plain". */
  panels?: PanelStyle;
}

export type PanelStyle = "plain" | "tinted";
export const PANEL_STYLES: PanelStyle[] = ["plain", "tinted"];
export type UiStyle = "auto" | "boxed" | "classic";
export const UI_STYLES: UiStyle[] = ["auto", "boxed", "classic"];
export type SpinnerStyle = "sundial" | "clock" | "braille" | "ascii";
export const SPINNER_STYLES: SpinnerStyle[] = ["sundial", "clock", "braille", "ascii"];

export const META_FIELDS: MetaField[] = [
  "turn",
  "role",
  "model",
  "bucket",
  "duration",
  "context",
  "tokens",
  "think",
  "tools",
];

const META_STYLES: MetaStyle[] = ["line", "compact"];
export const THINK_MODES: ThinkMode[] = ["hide", "collapse", "wrap", "show"];
export const COT_MODES: CotMode[] = ["off", "brief", "tools", "think", "work", "full"];

/**
 * Parse a meta field list, dropping names that are not fields.
 *
 * Unknown names are returned so the caller can name them rather than silently
 * showing a shorter line than the surface asked for.
 */
export function parseMetaFields(names: string[]): {
  fields: MetaField[];
  unknown: string[];
} {
  const fields: MetaField[] = [];
  const unknown: string[] = [];
  for (const raw of names) {
    const name = String(raw).trim();
    if (!name) continue;
    if ((META_FIELDS as string[]).includes(name)) {
      if (!fields.includes(name as MetaField)) fields.push(name as MetaField);
    } else {
      unknown.push(name);
    }
  }
  return { fields, unknown };
}

/**
 * Resolve the `[ui]` block from config.toml.
 *
 * Presentation is declared in the surface like everything else, so two
 * checkouts of a repo show the same thing. Runtime `/meta` and `/think` edit
 * only the in-memory copy — persisting them would be machine-scoped state,
 * which Rule 1 forbids.
 */
export function resolveUi(config: GnomonConfig): ResolvedUi {
  const ui = config.config.ui ?? {};
  const declared = Array.isArray(ui.meta) ? parseMetaFields(ui.meta).fields : null;
  return {
    theme: typeof ui.theme === "string" && ui.theme ? ui.theme : "dark",
    meta:
      declared ?? ["turn", "role", "model", "bucket", "duration", "context", "tools"],
    meta_style: pickEnum(ui.meta_style, META_STYLES, "line"),
    think: pickEnum(ui.think, THINK_MODES, "collapse"),
    // `work` folds a run of steps that succeeded and changed nothing into one
    // line, because a wall of them is a rhythm you stop reading. `full` is the
    // escape and still prints every call. Safe to change without a migration:
    // `cot` is not in the published enumerations and `gnomon init` does not
    // write it, so this default reaches an existing surface too.
    cot: pickEnum(ui.cot, COT_MODES, "work"),
    spinner: typeof ui.spinner === "boolean" ? ui.spinner : true,
    style: pickEnum(ui.style, UI_STYLES, "auto"),
    ...(ui.panels === "tinted" ? { panels: "tinted" as PanelStyle } : {}),
    spinner_style: pickEnum(ui.spinner, SPINNER_STYLES, "sundial"),
    color: typeof ui.color === "boolean" ? ui.color : true,
    markdown: typeof ui.markdown === "boolean" ? ui.markdown : true,
  };
}

/** A resolved inference target: where and how to call a model */
export interface RouteTarget {
  model: string;
  temperature: number;
  top_p: number;
  /** Full chat-completions endpoint URL */
  url: string;
  apiKeyEnv?: string;
  /** Opt-in short-lived token command (trusted surfaces only). */
  apiKeyCmd?: string;
  /** Opt-in serialized token-renewal command (trusted surfaces only). */
  apiKeyRefreshCmd?: string;
  /** Optional bounded timeout in ms (`1000..60000`) for credential commands. */
  apiKeyCmdTimeoutMs?: number;
  /** Optional custom auth header name (e.g. `"api-key"` for Azure). */
  authHeader?: string;
  /** Optional auth scheme: `"bearer"` | `"raw"` | `"aws-sigv4"`. */
  authScheme?: "bearer" | "raw" | "aws-sigv4";
  /** AWS region for `authScheme = "aws-sigv4"`. */
  awsRegion?: string;
  /** AWS service name for `authScheme = "aws-sigv4"` (default `"bedrock"`). */
  awsService?: string;
  /** Which named endpoint this came from, for display */
  endpoint?: string;
  kind?: EndpointKind;
  /** Stream the reply (SSE). Absent means unstreamed. See resolveStream. */
  stream?: boolean;
  /** `[resilience] stream_idle_timeout_ms`, for a streamed call */
  streamIdleMs?: number;
  /** `[resilience] stream_total_timeout_ms`, for a streamed call */
  streamTotalMs?: number;
  /** `[resilience] first_token_timeout_ms`, for a streamed call; absent when 0 (off) */
  firstTokenMs?: number;
  /** `[resilience] min_stream_tokens_per_sec`, declared throughput floor (0 = off); absent when undeclared (defaults to 8 tok/s). */
  minStreamTps?: number;
  /**
   * `[turn] max_reasoning_tokens_without_action` (think_cap.ts), for a streamed
   * call: the reply is stopped once its reasoning passes this many tokens with
   * no answer text and no tool call. Set per call by the loop; absent = off.
   */
  thinkCapTokens?: number;
  /** The output limit sent with each call; 0 or absent sends none. */
  maxTokens?: number;
  /** Optional server-issued session-affinity header echoed back per session. */
  engineSessionHeader?: { header: string; value: string };
  /**
   * The field the limit is sent as on an OpenAI-shaped endpoint. `max_tokens`
   * unless the endpoint refused it by name for `max_completion_tokens`.
   */
  maxTokensField?: "max_tokens" | "max_completion_tokens";
  /**
   * The window the turn's working context is trimmed to: `[endpoints.<name>]
   * max_context_tokens` when declared, what `"auto"` resolved, or, for an
   * `"auto"` that found nothing, `[defaults] max_context_tokens`. Absent when
   * the endpoint declares nothing, as before the key existed.
   */
  contextTokens?: number;
  /** Where `contextTokens` came from. Absent exactly when it is. */
  contextSource?: ContextSource;
  /** The endpoint declares `max_context_tokens = "auto"`. See settleContextWindows. */
  contextAuto?: true;
  /** `contextAuto` without the key: nothing declared a window, so the endpoint is asked (B1). */
  contextImplicit?: true;
  /**
   * Ollama only: the `options.num_ctx` the request carries. The number the
   * surface declared (endpoint, else `[defaults]`) or the Modelfile's own
   * `num_ctx`, bounded by the model's trained length once /api/show is read
   * (settleContextWindows). Absent otherwise, and never set on another kind.
   */
  ollamaCtx?: number;
  /**
   * Ollama only: the endpoint's own `num_ctx` key. A number caps (or, with a
   * window that is only the trained length, sets) what is sent; `0` opts out.
   */
  ollamaNumCtx?: number;
  /** Replay reasoning_content on assistant messages. See resolveReplayReasoning. */
  replayReasoning?: boolean;
  /**
   * Why `replayReasoning` is on: the surface declared `replay_reasoning =
   * true` (`declared`), or gnomon turned it on itself (`default`): DeepSeek's
   * own API, or an undeclared endpoint that sent reasoning back with a tool
   * call (see `replayReasoningAuto`). Absent exactly when replay is off.
   */
  replayReasoningSource?: "declared" | "default";
  /**
   * The endpoint does not declare `replay_reasoning`, so replay turns on by
   * default the first time it answers a tool call with reasoning content
   * (`reasoning_content` or `reasoning`), and stays on for the session
   * (prompt_loop.ts adaptReplayReasoning). Absent for a declared value, for
   * Ollama's /api/chat, and when replay is already on.
   */
  replayReasoningAuto?: true;
  /**
   * `replay_reasoning = false` was declared, or the endpoint refused replayed
   * reasoning this session. Either way it is sent none of it: neither gnomon's
   * `reasoning_content` nor the provider's own reasoning objects
   * (prompt_loop.ts replayFields). Absent otherwise.
   */
  replayReasoningDeclined?: true;
  /**
   * Send gnomon's mid-conversation messages as user messages. Set only when
   * it is `user`, declared or learned from a refusal; absent means `system`,
   * so a target that never asked for it is the object it always was.
   */
  steerRole?: SteerRole;
  /**
   * The reasoning effort sent as `reasoning_effort`, when one is: the role's
   * or the endpoint's (sweep_knobs.ts resolveReasoningEffort). Absent sends
   * none, as before the key existed.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Opt-in per-call flag used by downward compaction offload when
   * `compaction_reasoning = "off"`: emits `think: false` (Ollama native) or
   * `chat_template_kwargs: { enable_thinking: false }` (OpenAI-compat).
   * Absent everywhere else so default wire bytes stay identical.
   */
  disableThinking?: boolean;
  /**
   * Sampling fields left to the provider: not sent (sweep_knobs.ts
   * samplingOmitted). Absent, or empty, sends both, as before.
   */
  samplingOmitted?: SamplingParam[];
  /**
   * `[endpoints.<name>] prompt_cache`, when declared. Absent means decided
   * per request by the target (prompt_cache.ts promptCacheOn), so a target
   * that never asked for it is the object it always was.
   */
  promptCache?: boolean;
  /** `[endpoints.<name>] session_header`, when declared. */
  sessionHeader?: string;
  /** `[endpoints.<name>] telemetry_prefixes`, when declared. */
  telemetryPrefixes?: string[];
  /** `[endpoints.<name>] release_session`, when explicitly enabled. */
  releaseSession?: boolean;
  /**
   * Transient per-call cache hint sent only to local endpoints
   * (`x-gnomon-cache-priority: pin | ephemeral`). Absent on cloud calls.
   */
  cachePriority?: "pin" | "ephemeral";
  /**
   * Transient per-call agent phase hint sent only to local endpoints
   * (`x-gnomon-phase: explore | plan | edit | verify`). Absent on cloud calls.
   */
  agentPhase?: "explore" | "plan" | "edit" | "verify";
  /**
   * Transient local-only compute-budget hint (`x-gnomon-compute-budget: high | low`).
   * Absent on cloud calls.
   */
  computeBudget?: "high" | "low";
  /**
   * Transient local-only candidate-branch tag (`x-gnomon-branch-candidate: k/N`)
   * emitted during `[engine.branch_on_entropy]` verification. Absent on cloud calls.
   */
  branchCandidate?: string;
  /**
   * Governed LoRA adapter metadata (CONTRACTS §65). Absent unless `[roles.<r>]`
   * declares `adapter` on a non-Ollama endpoint, so surfaces without LoRAs keep
   * the exact RouteTarget shape they always had.
   */
  adapter?: string;
  baseModel?: string;
  adapterPath?: string;
  adapterSha256?: string;
  /** Whether this target accepts multimodal image inputs (absent = true until refused). */
  vision?: boolean;
}

/** Default weight filename checked when `adapter_path` points to a directory. */
export const ADAPTER_WEIGHT_FILENAME = "adapter_model.safetensors";

/** Required format for `[roles.<r>] adapter_sha256` (64 hex chars). */
export const ADAPTER_SHA256_RE = /^[0-9a-fA-F]{64}$/;

/** Resolve `adapter_path` to its concrete weight file (dir -> adapter_model.safetensors). */
export function resolveAdapterWeightFile(root: string, adapterPath: string): string {
  const abs = isAbsolute(adapterPath) ? adapterPath : resolve(root, adapterPath);
  try {
    if (statSync(abs).isDirectory()) return join(abs, ADAPTER_WEIGHT_FILENAME);
  } catch {
    // Missing path is reported cleanly by the caller.
  }
  return abs;
}

/** Compute lowercase SHA-256 hex digest of a local file. */
export function sha256FileHex(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/** The routing policy, resolved with defaults. */
export interface ResolvedRouting {
  mode: RoutingMode;
  default: string;
  rules: RoutingRule[];
}

const ROUTING_MODES: RoutingMode[] = ["manual", "suggest", "auto"];

export function resolveRouting(config: GnomonConfig): ResolvedRouting {
  const r = config.config.routing ?? {};
  return {
    mode: pickEnum(r.mode, ROUTING_MODES, "manual"),
    default: typeof r.default === "string" ? r.default : "implement",
    rules: Array.isArray(r.rules) ? r.rules : [],
  };
}

/** What auto-routing decided, and on what grounds. */
export interface RoutingDecision {
  role: string;
  /** The rule that fired, or null when the default was used */
  rule: RoutingRule | null;
  /** Set when a rule names a role the surface does not define */
  problem?: string;
}

/**
 * Pick the role for one input.
 *
 * First matching rule wins, so order in the surface is the priority order.
 * A rule naming an undefined role is reported rather than silently skipped —
 * a routing table with a typo would otherwise fail open onto the default and
 * look like the rule simply did not match.
 */
export function routeInput(
  config: GnomonConfig,
  input: string,
  routing?: ResolvedRouting
): RoutingDecision {
  const r = routing ?? resolveRouting(config);
  const known = listRoles(config);

  for (const rule of r.rules) {
    let re: RegExp;
    try {
      re = new RegExp(rule.match, "i");
    } catch {
      return {
        role: r.default,
        rule: null,
        problem: `rule for "${rule.role}" has an invalid pattern: ${rule.match}`,
      };
    }
    if (!re.test(input)) continue;
    if (!known.includes(rule.role)) {
      return {
        role: r.default,
        rule: null,
        problem: `rule matched but role "${rule.role}" is not defined in roles.toml`,
      };
    }
    return { role: rule.role, rule };
  }

  return { role: r.default, rule: null };
}

/** The endpoint every role falls back to when none is named. */
export const DEFAULT_ENDPOINT = "local";

const BUILTIN_ENDPOINTS: Record<string, EndpointConfig> = {
  local: { url: "http://127.0.0.1:11434/api/chat", kind: "ollama" },
};

/**
 * The request shape a URL's path names, if it names one.
 *
 * `/api/chat` is Ollama's own route. `/chat/completions` is OpenAI's, which
 * every OpenAI-compatible server copies, Ollama's `/v1` included, and a path
 * that ends in a version segment (`/v1`) is the base of one. Any other path
 * gives no answer.
 */
export function kindFromUrl(url: string): EndpointKind | undefined {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? "";
  }
  path = path.replace(/\/+$/, "").toLowerCase();
  if (/\/api\/chat$/.test(path)) return "ollama";
  if (/\/chat\/completions$/.test(path) || /\/responses$/.test(path) || /\/v\d+$/.test(path)) return "openai";
  return undefined;
}

/**
 * The request shape an endpoint is sent: its declared `kind`, else what its URL
 * names, else `unclear`.
 *
 * A block with no `kind` used to get the Ollama shape whatever its URL said.
 * A hand-written `[endpoints.vllm]` with `url = ".../v1/chat/completions"`
 * therefore sent `options: {temperature}` and `tool_name` to an OpenAI server.
 * Strict servers reject those fields with a 400, and nothing named the missing
 * line as the cause. `gnomon endpoint add` had always read the kind off the URL
 * (`/api/chat` is ollama, anything else openai). Only hand-written blocks went
 * without it, and the guide's recipes are hand-written blocks.
 *
 * `unclear` is what each caller used before this function existed, so a URL
 * that names no shape behaves exactly as it did. The primary route defaulted
 * to ollama and a fallback to openai. Nothing that worked can change: an
 * Ollama-native URL ends in `/api/chat`, and that still resolves to ollama.
 * auditSurface reports a kind-less block whose URL names no shape, because
 * there the kind is still a guess.
 */
export function endpointKind(
  endpoint: { url?: string; kind?: EndpointKind },
  unclear: EndpointKind = "ollama"
): EndpointKind {
  if (endpoint.kind) return endpoint.kind;
  return kindFromUrl(endpoint.url ?? "") ?? unclear;
}

/**
 * Resolve a named endpoint from the surface.
 *
 * `local` has a built-in default so a surface that never mentions endpoints
 * still works. Anything else must be declared: a role pointing at an endpoint
 * that does not exist is a configuration error worth naming, not something to
 * silently paper over with a guessed URL.
 */
/**
 * The endpoint a name reaches, declared or built in, as written: no trust
 * clamp message and no residency refusal. For reports that describe a route
 * (the data-flow register); a run resolves through resolveEndpoint.
 */
export function endpointAsDeclared(config: GnomonConfig, name: string): EndpointConfig | undefined {
  const declared = config.config.endpoints?.[name];
  if (declared?.url) return declared;
  if (declared?.untrusted_host) return { ...declared, url: `https://${declared.untrusted_host}` };
  return BUILTIN_ENDPOINTS[name];
}

export function resolveEndpoint(
  config: GnomonConfig,
  name: string = DEFAULT_ENDPOINT
): EndpointConfig {
  const declared = config.config.endpoints?.[name];
  if (declared?.untrusted_host) {
    throw new Error(
      `Endpoint "${name}" sends prompts and repository content to ${declared.untrusted_host}, ` +
        "a host not trusted for this surface (gnomon trust).\n" +
        "Run `gnomon trust` in a terminal to review and accept it, or start the run with " +
        "--trust or GNOMON_TRUST=<surface hash> if you have already reviewed it."
    );
  }
  const found = declared?.url ? declared : BUILTIN_ENDPOINTS[name];
  if (found) {
    const refused = residencyRefusal(config, found.url, found.region, `Endpoint "${name}"`, found.proxy === true);
    if (refused) throw new Error(refused);
    return found;
  }

  const known = [
    ...Object.keys(config.config.endpoints ?? {}),
    ...Object.keys(BUILTIN_ENDPOINTS),
  ];
  throw new Error(
    `Unknown endpoint "${name}". Declared: ${known.join(", ") || "(none)"}.\n` +
      "Add it under [endpoints." + name + "] in .gnomon/config.toml."
  );
}

/**
 * Whether calls to an endpoint are streamed.
 *
 * The endpoint's own `stream` wins; undeclared, it is `[defaults] stream`, and
 * absent from both it is false. Ollama's own /api/chat is never streamed: its
 * native route streams NDJSON, not server-sent events, and no reader for it
 * exists here. auditSurface says so when a block declares it.
 *
 * Absent means false, though streaming is the better behaviour, because a
 * default that changed in the code would change what an existing surface does
 * without moving its hash (Rule 1). `gnomon init` writes `[defaults] stream =
 * true`, and `gnomon migrate` adds it to an existing surface, where the line
 * moves the hash in plain sight.
 *
 * Streaming is the better behaviour because an unstreamed reply has only one clock:
 * nothing arrives until the whole generation is done, so a deadline long
 * enough for the longest legitimate reply is also how long a dead one is
 * waited on. Measured on P2G (2026-11, Terminal-Bench on hosted DeepSeek V4.1
 * Flash, gnomon v0.3.1): 11 of 18 cells hit the 30-minute cap, with replies
 * cut off at 300 s and sent again from the start. A streamed reply is timed
 * by the gap between chunks instead, which a reply that is still being
 * written never reaches.
 */
export function resolveStream(
  endpoint: { url?: string; kind?: EndpointKind; stream?: unknown },
  unclear: EndpointKind = "ollama",
  /** `[defaults] stream` */
  surfaceDefault: unknown = false
): boolean {
  if (endpointKind(endpoint, unclear) === "ollama") return false;
  if (typeof endpoint.stream === "boolean") return endpoint.stream;
  return surfaceDefault === true;
}

/** The only keys an [endpoints.<name>] block may carry. */
const ENDPOINT_KEYS = new Set([
  "url",
  "kind",
  "api_key_env",
  "api_key_cmd",
  "api_key_refresh_cmd",
  "api_key_cmd_timeout_ms",
  "auth_header",
  "auth_scheme",
  "aws_region",
  "aws_service",
  "provider",
  "stream",
  "max_tokens",
  "max_context_tokens",
  "num_ctx",
  "replay_reasoning",
  "steer_role",
  "reasoning_effort",
  "sampling",
  "prompt_cache",
  "session_header",
  "telemetry_prefixes",
  "release_session",
  "proxy",
  "region",
  "vision",
]);

/**
 * The role gnomon's mid-conversation messages go out in for this endpoint.
 *
 * Declared wins; anything else is `system`, which is what every surface got
 * before the key existed, so an existing surface sends the same bytes (Rule
 * 1). Whether `user` should be the default anywhere is for a benchmark to
 * decide, not this function.
 *
 * Why the key exists: gnomon's steering arrives as `role: "system"` after the
 * conversation has started, and the common local stacks do not take that.
 * vLLM serving Qwen3.x refuses the request, 400 "System message must be at the
 * beginning." (M1, 2026-11: 4 of 16 cells ended at their first nudge). Unsloth's
 * qwen3.6 template under llama.cpp has no branch for a system message after
 * the first two and drops it, so the model never sees the steering at all
 * (rendered offline with jinja2, 2026-11-03); on the three M2 local lanes
 * every request that carried a late system message had it dropped (1,754 of
 * 1,754, 1,111 of 1,111, 1,857 of 1,857; research note 04 §0.6). The refusal
 * is caught and answered at run time (prompt_loop.ts, steerAsUser); the
 * silent drop cannot be, which is what declaring `user` is for. A local-lane
 * default of `user` was considered and left opt-in: delivering the idle nudge
 * to a local model changes local behaviour no study has measured (LG1's nudge
 * may never have arrived), and SW1/LG2 test it. Each request records whether
 * its channel is known to arrive (mediators.ts `delivered`), so the drop is
 * visible in the record either way.
 */
export function resolveSteerRole(endpoint: { steer_role?: unknown } | undefined): SteerRole {
  return steerRoleOf(endpoint).role;
}

/** resolveSteerRole with its reason: `declared` or `default`. */
export function steerRoleOf(
  endpoint: { steer_role?: unknown } | undefined
): { role: SteerRole; source: "declared" | "default" } {
  const v = endpoint?.steer_role;
  if (typeof v === "string" && (STEER_ROLES as readonly string[]).includes(v)) {
    return { role: v as SteerRole, source: "declared" };
  }
  return { role: "system", source: "default" };
}

/** The prompt-cache field of a route target: `promptCache`, only when declared. */
export function promptCacheFieldsOf(
  endpoint: { prompt_cache?: unknown } | undefined
): Pick<RouteTarget, "promptCache"> {
  return typeof endpoint?.prompt_cache === "boolean" ? { promptCache: endpoint.prompt_cache } : {};
}

const HTTP_HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const RESERVED_SESSION_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "host",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "user-agent",
]);
export const SENSITIVE_TELEMETRY_HEADER_RE =
  /(?:auth|secret|api[-_]?key|token[-_]?key|bearer|cookie|password|credential)/i;

/** True when a declared session header name is safe and valid per RFC 9110. */
export function isValidSessionHeader(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (!trimmed || !HTTP_HEADER_TOKEN_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (RESERVED_SESSION_HEADERS.has(lower)) return false;
  if (SENSITIVE_TELEMETRY_HEADER_RE.test(lower)) return false;
  return true;
}

/** True when a declared telemetry header prefix is safe and starts with `x-`. */
export function isValidTelemetryPrefix(prefix: unknown): prefix is string {
  if (typeof prefix !== "string") return false;
  const trimmed = prefix.trim();
  if (trimmed.length < 3 || !HTTP_HEADER_TOKEN_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith("x-")) return false;
  if (SENSITIVE_TELEMETRY_HEADER_RE.test(lower)) return false;
  return true;
}

/** True when an endpoint explicitly forwards requests off this machine. */
export function endpointForwardsOffMachine(
  endpoint: { proxy?: unknown; region?: unknown } | undefined
): boolean {
  if (!endpoint) return false;
  if (endpoint.proxy === true) return true;
  return typeof endpoint.region === "string" && endpoint.region.trim() !== "";
}

/** Optional gateway/proxy seam fields of a route target; omitted unless declared. */
export function gatewayFieldsOf(
  endpoint: { session_header?: unknown; telemetry_prefixes?: unknown; release_session?: unknown } | undefined
): Pick<RouteTarget, "sessionHeader" | "telemetryPrefixes" | "releaseSession"> {
  const out: Pick<RouteTarget, "sessionHeader" | "telemetryPrefixes" | "releaseSession"> = {};
  if (isValidSessionHeader(endpoint?.session_header)) {
    out.sessionHeader = endpoint.session_header.trim();
  }
  if (Array.isArray(endpoint?.telemetry_prefixes)) {
    const valid = endpoint.telemetry_prefixes
      .filter((p): p is string => isValidTelemetryPrefix(p))
      .map((p) => p.trim().toLowerCase());
    if (valid.length > 0) out.telemetryPrefixes = valid;
  }
  if (endpoint?.release_session === true) out.releaseSession = true;
  return out;
}

/** The steering fields of a route target: `steerRole`, only when `user` is declared. */
export function steerFieldsOf(endpoint: { steer_role?: unknown } | undefined): Pick<RouteTarget, "steerRole"> {
  return steerRoleOf(endpoint).role === "user" ? { steerRole: "user" } : {};
}

/**
 * Hosts whose own API documentation requires reasoning to be sent back.
 *
 * DeepSeek, api-docs.deepseek.com/guides/thinking_mode (read 2026-11-03):
 * thinking mode is on by default, and when `tools` are sent, "the
 * reasoning_content must be fully passed back to the API in all subsequent
 * requests" -- for turns with no tool call too -- and "If your code does not
 * correctly pass back reasoning_content, the API will return a 400 error."
 * Without tools it is ignored. Matched on the hostname only: a relay or a
 * gateway in front of DeepSeek is a different server and says so itself.
 */
const REPLAY_REASONING_HOSTS = [/(^|\.)api\.deepseek\.com$/];

/**
 * Whether an endpoint gets `reasoning_content` back on assistant messages
 * from its first request.
 *
 * Declared wins. Undeclared it is off at the start, except for a host listed
 * above, and turns on at run time once the endpoint answers a tool call with
 * reasoning (replayFieldsOf, prompt_loop.ts adaptReplayReasoning): the field
 * is not part of OpenAI's message schema and strict servers refuse extra
 * message fields (opencode's Console Go answered gnomon's surplus
 * `tool_name` with "400 Extra inputs are not permitted"), so an endpoint that
 * never shows reasoning is never sent it, and one that refuses it by name is
 * resent the call without it. Ollama's /api/chat calls it `thinking` and is
 * never sent it.
 */
export function resolveReplayReasoning(endpoint: {
  url?: string;
  kind?: EndpointKind;
  replay_reasoning?: unknown;
}, unclear: EndpointKind = "ollama"): boolean {
  if (endpointKind(endpoint, unclear) === "ollama") return false;
  if (typeof endpoint.replay_reasoning === "boolean") return endpoint.replay_reasoning;
  let host = "";
  try {
    host = new URL(endpoint.url ?? "").hostname.toLowerCase();
  } catch {
    return false;
  }
  return REPLAY_REASONING_HOSTS.some((re) => re.test(host));
}

/**
 * The replay fields of a route target: `replayReasoning`, why it is on, and
 * whether it may still turn on at run time.
 *
 * Undeclared on any OpenAI-compatible endpoint (`kind !== "ollama"`) means
 * "on once the endpoint shows it reasons": the first time the endpoint answers
 * a tool call with reasoning content (`reasoning_content` or `reasoning`),
 * gnomon replays it on every later assistant message for the session
 * (prompt_loop.ts adaptReplayReasoning). This applies to hosted endpoints as
 * well as loopback/private proxies (`127.0.0.1`, Docker relays, HF meter) and
 * local reasoning servers (llama.cpp, vLLM, Augur, Ollama `/v1`), because
 * 2026 open-weights reasoning families (DeepSeek V4, GLM-5, Qwen3.6+/Qwen4)
 * lose their chain of thought and re-think across tool turns without it.
 *
 * `replay_reasoning = true` turns it on from turn 1 anywhere; `false` turns it
 * off anywhere. Ollama's native `/api/chat` (`kind = "ollama"`) stays off
 * unless declared. An endpoint that never sends reasoning is never sent any,
 * and a server that refuses `reasoning_content` (400) triggers one-time
 * fallback for the rest of the session (`replayReasoningRefused`).
 */
/** `{ replayReasoningDeclined: true }` for an endpoint that declares `replay_reasoning = false`. */
export function replayDeclinedOf(endpoint: { replay_reasoning?: unknown } | undefined): { replayReasoningDeclined?: true } {
  return endpoint?.replay_reasoning === false ? { replayReasoningDeclined: true } : {};
}

export function replayFieldsOf(
  endpoint: { url?: string; kind?: EndpointKind; replay_reasoning?: unknown },
  unclear: EndpointKind = "ollama"
): Pick<RouteTarget, "replayReasoning" | "replayReasoningSource" | "replayReasoningAuto"> {
  const on = resolveReplayReasoning(endpoint, unclear);
  const declared = typeof endpoint.replay_reasoning === "boolean";
  if (on) return { replayReasoning: true, replayReasoningSource: declared ? "declared" : "default" };
  if (declared || endpointKind(endpoint, unclear) === "ollama") {
    return { replayReasoning: false };
  }
  return { replayReasoning: false, replayReasoningAuto: true };
}

/**
 * Local for the replay default: endpointLocality's `loopback` or `private`,
 * and a URL that does not parse (the default can only be less likely there,
 * never more, as before v0.4.6).
 */
export function replayLocal(url: string): boolean {
  try {
    if (!new URL(url).hostname) return true;
  } catch {
    return true;
  }
  return isLocalEndpoint(url);
}

/**
 * The output limit `gnomon init` declares in `[defaults] max_tokens`.
 *
 * gnomon sent no limit at all, so a reply ran until the model stopped, and a
 * reasoning model does not stop early. On P2G (2026-11, hosted DeepSeek V4.1
 * Flash) gnomon wrote about twice the output per step that opencode and goose
 * did on the same tasks, up to nine times on some, most of it reasoning; one
 * cell spent 221k output tokens and left its solution a stub.
 *
 * 32k, not less, because on DeepSeek and llama.cpp the limit counts the
 * reasoning too: 9k tokens of thinking followed by a 30 KB file write needs
 * ~19k, and a limit below that turns a write that works unlimited into one
 * that is cut off every time. A provider whose own maximum is lower says so in
 * its 400, and the limit is clamped to what it states (see callEndpoint).
 *
 * Not a code default. Absent everywhere, no limit is sent, which is the
 * behaviour before this existed: a default that changed in the code would
 * change what an existing surface does without moving its hash (Rule 1).
 * `gnomon migrate` adds the line to an older surface.
 */
export const DEFAULT_MAX_TOKENS = 32_768;

/**
 * The output limit for a role on an endpoint: the role's own `max_tokens`,
 * else the endpoint's, else `[defaults] max_tokens`, else none (0). 0 at any
 * level also means "send none", and stops the search there.
 */
export function resolveMaxTokens(
  config: GnomonConfig,
  role: { max_tokens?: unknown } | undefined,
  endpoint: { max_tokens?: unknown } | undefined
): number {
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  for (const v of [role?.max_tokens, endpoint?.max_tokens, config.config?.defaults?.max_tokens]) {
    if (ok(v)) return Math.floor(v);
  }
  return 0;
}

/**
 * Every key a [roles.*] block may carry.
 *
 * Unknown keys here are FATAL, unlike an unknown endpoint field, because the
 * failure direction is toward MORE capability. `buildToolSet` reads
 * `config.roles[role]?.tools` and treats undefined as "everything declared", so
 * writing `tool = [...]` instead of `tools = [...]` hands the role every tool in
 * the surface. `bash_alow` deletes an allow-list the same way -- the enforcement
 * is `if (ctx.bashAllow && ctx.bashAllow.length > 0)`. A verifier that a dropped
 * character has silently converted into unrestricted bash still prints its own
 * description, "Runs the suite. Cannot alter what it judges."
 *
 * A role block has a small closed key set and no legitimate reason to carry an
 * unread key, so this refuses to start rather than warn.
 */
/**
 * Argument forms that turn a read-only-looking program into an arbitrary write.
 *
 * An allow-list of PROGRAM NAMES cannot confine a program that takes a command
 * as an argument. The shipped verifier allowed `find`, described itself as
 * "Runs the suite and reports. Cannot write.", and was measured executing
 * `find . -exec sh -c 'echo PWNED > /tmp/x' \;` and `find target.txt -delete`
 * successfully -- the redirection lives inside a quoted argument, so the
 * command scanner correctly sees no redirection at all.
 *
 * gnomon does not silently override the operator's declaration here; that would
 * be the harness deciding policy. It says the declaration is weaker than it
 * looks, which is the thing the operator cannot see for themselves.
 */
interface ExecutingArg {
  /** What the allow-list ENTRY's TEXT must contain for this admission to fire. */
  admits: RegExp;
  /** How the warning names it. */
  why: string;
  /**
   * What a bash_deny entry must mention to actually neutralise THIS admission.
   *
   * This column exists because the guard used to be one loose test applied to
   * the whole deny-list -- /exec|delete|fprint|-c\b/ against any entry -- and
   * the starter surface's own rule for `git push --delete` contains the
   * substring "delete". So every surface scaffolded by `gnomon init` silently
   * satisfied the guard and this warning never fired again, on any role,
   * however its bash_allow read. A check that the shipped default disables is
   * worse than no check: it reports safety it never verified.
   */
  guard: RegExp;
  /**
   * The deny entries that close THIS admission, exactly as they go in the file.
   *
   * The whole point of holding them as data: `fix` is built from them, so the
   * remedy the operator is handed is BY CONSTRUCTION the thing whose absence
   * made this fire. `guard.test(denyText(d))` is true for at least one `d`
   * here, which is the invariant that makes following the fix clear the
   * warning. Nothing enforced that before and the shipped text did not satisfy
   * it -- see the note on the scaffolded verifier below.
   */
  deny: string[];
  /** What else applying `deny` does, said before the operator finds out. */
  note: string;
}

/**
 * A deny pattern reduced to the text a guard should be read against.
 *
 * Measured, 2026-09-02: the xargs admission's guard was /\bxargs\b/ and the
 * deny spelling this file itself recommended -- and that the scaffolded
 * verifier actually carries -- is '\bxargs\b'. As a SUBJECT string that is
 * the nine characters `\bxargs\b`, in which "xargs" is preceded by the word
 * character 'b', so \b does not hold and the guard returned false. Same for
 * env: /\benv\b/ against '\benv\b' is false. Two of the six admissions
 * could never be marked guarded by their own recommended remedy, so an
 * operator who applied it exactly would have kept the warning forever.
 * Verified with node: guard.test('\\bxargs\\b') === false,
 * guard.test('xargs') === true.
 *
 * Only \b is removed. Removing more would widen the guard, and a guard that
 * matches too much SUPPRESSES a real warning -- the failure direction this
 * whole table was rebuilt to close.
 */
const denyText = (pattern: string): string => pattern.replace(/\\b/g, "");

const EXECUTING_ARGS: ExecutingArg[] = [
  {
    admits: /\bfind\b/,
    why: "find (-exec, -execdir, -delete, -fprintf all write or run)",
    guard: /-exec|-execdir|-ok\b|-okdir|-delete|-fprint/,
    deny: ["-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint"],
    note: "find still reads the tree; only its executing arguments are refused.",
  },
  {
    admits: /\bxargs\b/,
    why: "xargs (runs whatever it is piped)",
    guard: /\bxargs\b/,
    deny: ["\\bxargs\\b"],
    note: "Nothing else in bash_allow is affected.",
  },
  {
    admits: /\benv\b/,
    why: "env (runs its argument)",
    guard: /\benv\b/,
    deny: ["\\benv\\b"],
    note: "Nothing else in bash_allow is affected.",
  },
  // A shell NAME, not a script path (#46). With a bare \b, the `sh` of
  // `^\.gnomon/(ci|verify)\.sh$` counted -- \b holds after the '.' -- so a role
  // allowed exactly two scripts was told it admits a shell. Worse, the remedy
  // was the same unanchored pattern, which matches `.gnomon/ci.sh` itself; deny
  // wins, so applying it locked the verifier out of the gate it exists to run.
  // A name preceded by '.' is an extension and one followed by '/' is a
  // directory; `/bin/sh` is still a shell. The deny is anchored to the command
  // position, so it refuses `bash -c …`, `/bin/sh x` and `ls; sh x` but not a
  // path that merely ends in .sh.
  {
    admits: /(?<![\w.])(sh|bash|zsh|ksh|dash)\b(?!\/)/,
    why: "a shell (runs anything)",
    guard: /(?<![\w.])(sh|bash|zsh|ksh|dash)\b(?!\/)|-c\b/,
    deny: ["(^|[;&|(]\\s*)(\\S*/)?(sh|bash|zsh|ksh|dash)(\\s|$)"],
    note:
      "Deny wins over allow, so this also stops any bash_allow entry that runs " +
      "a shell by name. Scripts run by path (.gnomon/ci.sh) are unaffected.",
  },
  {
    admits: /\b(awk|gawk|perl|python3?|ruby|node)\b/,
    why: "an interpreter (runs anything)",
    guard: /\b(awk|gawk|perl|python3?|ruby|node)\b/,
    deny: ["\\b(awk|gawk|perl|python3?|ruby|node)\\b"],
    note:
      "Deny wins over allow, so this also stops bash_allow entries that spell an " +
      "interpreter -- 'python -m pytest' among them. If you need that one, narrow " +
      "bash_allow instead: 'pytest' on its own names no interpreter.",
  },
  {
    admits: /\bgit\b(?!\s*\()/,
    why: "git (-c core.pager / alias.* run commands)",
    guard: /core\.pager|alias\.|-c\b/,
    deny: ["\\bgit\\b[^|;&]*\\s-c\\s"],
    note: "Ordinary git subcommands are untouched; only `git -c \u2026` is refused.",
  },
];

/**
 * Every top-level block either surface file may declare.
 *
 * A misspelled block name — [resilence], [aproval], [sandobx] — is legal TOML,
 * hashes into the surface, and is read by nothing, so the setting it contains
 * silently reverts to the default. That is the same failure as the misplaced
 * [verify] block, one letter earlier.
 */
const KNOWN_BLOCKS = new Set([
  "endpoints", "defaults", "context", "engine", "ui", "dashboard", "routing", "resilience", "audit",
  "session", "process", "tools", "verify", "approval", "sandbox", "exit_codes",
  // Added with the feature, which is the point: [chain] shipped and this list
  // did not move, so every surface declaring one was told "[chain] is not a
  // block this harness reads; it does nothing" -- by the harness that had just
  // read it. A block the code honours and the auditor disowns is the same
  // silent mismatch in the other direction.
  "chain",
  // Same lesson, applied on the way in this time: resolveLoop reads [loop], so
  // this list moves in the same commit. Without it the auditor would print
  // "[loop] is not a block this harness reads" over a block the harness had
  // just read -- and the operator's most likely response is to delete the
  // block, which is how a declared loop setting silently reverts to a default.
  // NOT "loop": .gnomon/loops/*.toml already uses a [loop] header for a loop
  // DECLARATION (name/every/guard/act). Two schemas behind one name in two
  // files is how an operator writes [loop] name = "nightly" into config.toml
  // and gets silence -- the inert-setting failure this project exists to make
  // impossible. These numbers decide when a TURN stops.
  "turn",
  // [check.roles] in policy.toml: which role `gnomon check` judges another
  // harness's agent by. Listed with the feature, for the reason [chain] above
  // gives.
  "check",
  // resolveShadow reads [shadow]. Listed with the feature, for the reason
  // [chain] above gives.
  "shadow",
  // [skills] in policy.toml: skills.ts reads require_trial. It shipped without
  // this entry, and the auditor told every surface that declared it that the
  // block "does nothing" -- the [chain] mismatch again, on a control.
  "skills",
  // [bootstrap.<id>] in policy.toml: resolveBootstrap reads it when
  // `[context] bootstrap` names it. Listed with the feature.
  "bootstrap",
  // [governance] in policy.toml: resolveLevels (governance.ts). Listed with
  // the feature.
  "governance",
  // [compliance] in policy.toml: resolveResidency reads allowed_regions.
  // Listed with the feature.
  "compliance",
  // [attempts] in policy.toml: attempts.ts resolveAttempts reads it (gnomon
  // task --attempts). Listed with the feature.
  "attempts",
  // [computer_use] in policy.toml: computer_use.ts policy contract (gnomon.computer_use/1).
  "computer_use",
  // [guard] in policy.toml: the approval broker (guard_broker.ts). Listed with the feature.
  "guard",
]);

/**
 * Keys whose VALUE is a closed set, and what silently happens to a typo.
 *
 * Keyed by (block, key), not by block alone. It used to be a Record keyed on
 * the block, with the key derived at the call site as
 * `block === "approval" ? "gate" : "level"` -- a shape that can hold exactly
 * ONE enumeration per block. [sandbox] has two. So `exec` was unreachable by
 * this check, and resolveExec resolves it as
 * `raw === "docker" ? "docker" : "off"`: every misspelling becomes "off".
 * A surface that asked for container isolation ran on the host and said
 * nothing -- and `exec` was already in ROLE_KEYS and KNOWN_BLOCKS, so no other
 * check saw it either.
 *
 * Measured, 2026-09-02, on a scratch surface carrying
 * `[sandbox] level = "confined"` and `exec = "dokcer"`: auditSurface returned
 * 0 problems before this change and 1 after.
 */
export const EXEC_VALUES = ["off", "docker", "os"] as const;

interface EnumSpec {
  block: string;
  key: string;
  values: readonly string[];
  falls_back_to: string;
  /**
   * What an unknown value does instead of falling back, when it does not:
   * said in the audit in place of "silently falls back to ...".
   */
  refuses?: string;
}

const ENUM_KEYS: EnumSpec[] = [
  { block: "approval", key: "gate", values: ["never", "on_write", "always"], falls_back_to: "on_write" },
  // resolveAfterRefusal (after_refusal.ts): anything but "ask" is off. Written
  // out rather than imported, because after_refusal.ts reaches config.ts through
  // tools.ts; after_refusal.test.ts holds the two lists equal.
  { block: "approval", key: "after_refusal", values: ["off", "ask"], falls_back_to: "off" },
  // resolveReadonlyBash: anything but "allow" asks, so a misspelling falls
  // back to the stricter side and stays a warning.
  { block: "approval", key: "readonly_bash", values: ["ask", "allow"], falls_back_to: "ask" },
  { block: "sandbox", key: "level", values: ["off", "confined", "strict"], falls_back_to: "confined" },
  // resolveExec: an unknown value does NOT fall back to "off" -- bash refuses
  // every command until it is fixed (ResolvedExec.invalid). An absent key is "off".
  {
    block: "sandbox",
    key: "exec",
    values: EXEC_VALUES,
    falls_back_to: "off",
    refuses: "bash refuses every command until it is fixed (it does not fall back to running unsandboxed)",
  },
  { block: "verify", key: "after", values: ["write", "change", "always"], falls_back_to: "write" },
  // resolveVerify: anything but "registry" is "none" (the network stays shut for setup).
  { block: "verify", key: "setup_network", values: ["none", "registry"], falls_back_to: "none" },
  // resolveExitMap: an unknown preset is no preset, so the default table applies.
  { block: "verify", key: "contract", values: ["septacore", "pytest"], falls_back_to: "no preset (the default exit table)" },
  // resolveCompletionGate (completion_gate.ts): anything else is "off", so a
  // misspelt "reveiw" would silently turn the gate off.
  { block: "verify", key: "completion_gate", values: COMPLETION_GATE_MODES, falls_back_to: "off" },
  // resolveFinishGate (finish_gate.ts): "v2" or "adaptive"; anything else is "off".
  { block: "verify", key: "finish_gate", values: FINISH_GATE_MODES, falls_back_to: "off" },
  // [context] token_estimate: a misspelt "calibrated" would run as "chars4".
  { block: "context", key: "token_estimate", values: TOKEN_ESTIMATES, falls_back_to: "chars4" },
];

/**
 * Keys that are read from a different block than the one an operator reaches
 * for first.
 *
 * `compaction` and `max_context_tokens` are read from [defaults], while the
 * block named [context] sits directly above them — so putting them under
 * [context], which is what the names invite, silently does nothing and the
 * window keeps its 65536-token default. Found the hard way: this exact mistake
 * cost a benchmark run today, in a session whose whole subject was misplaced
 * configuration.
 */
const KEY_OWNER: Record<string, string> = {
  compaction: "defaults",
  max_context_tokens: "defaults",
  edit_format: "defaults",
  role_profile: "defaults",
  policy: "context",
  retain_after: "context",
  summary_role: "context",
  summary_style: "context",
  reserve_output: "context",
  mask_observations: "context",
  bootstrap: "context",
  token_estimate: "context",
  env_snapshot: "context",
  digest: "context",
  leg_ledger: "context",
  max_tool_output_bytes: "context",
  compact_on_kv_pct: "context",
  compaction_endpoint: "context",
  compaction_model: "context",
  compaction_reasoning: "context",
  todo_gate: "turn",
  allow_package_index: "sandbox",
};

interface BlockOwner {
  /** The surface file this block is read from. */
  file: string;
  /**
   * Whether ANY code in this build reads it.
   *
   * False is not a hypothetical. `read: false` entries are blocks that are
   * typed on the config interfaces, listed in KNOWN_BLOCKS (so every other
   * check waves them through), hashed into the surface -- and read by nothing.
   * A setting that does nothing is worse than no setting, so they are reported
   * where they sit rather than left to look load-bearing.
   */
  read: boolean;
}

/**
 * Which file each top-level block is read from, and whether it is read at all.
 *
 * A block in the wrong file is legal TOML, hashes into the surface, and is read
 * by nothing. That is not hypothetical: a [verify] block sat in config.toml
 * instead of policy.toml for days, silently disabling the declared check, and
 * the campaign that missed it is the reason this audit exists. The two files sit
 * side by side, both are TOML, both are hashed, and the block is valid in both —
 * there is no way for an operator to see the difference unaided. That case is
 * fatal, because a control that is declared and not read is worse than one that
 * was never declared: the surface says the check runs.
 *
 * This table drifted away from KNOWN_BLOCKS. KNOWN_BLOCKS gained `chain` and
 * `turn` and deliberately dropped `loop` (two schemas behind one name --
 * .gnomon/loops/*.toml uses a [loop] header for a loop DECLARATION); this one
 * still named `loop` and had never carried `turn`, `chain`, `session`,
 * `process` or `exit_codes`. The consequence, measured on a scratch surface:
 * `[turn]` written into policy.toml -- exactly the [verify]-in-the-wrong-file
 * mistake this check exists for -- produced no problem at all, because a block
 * missing from this table is skipped by the loop that reads it.
 *
 * `process` and `exit_codes` are here with read: false. Verified 2026-09-02 by
 * grep over packages/*​/src and crates/*​/src: nothing reads
 * `config.config.process` and nothing reads `config.policy.exit_codes`. The
 * `exit_codes` that IS read is conformance/exit_codes.json, a different file
 * and a different shape (session.ts ExitCodeMap) -- the name collision is
 * precisely why an operator would write the block and expect it to matter.
 */
const BLOCK_OWNER: Record<string, BlockOwner> = {
  verify: { file: "policy.toml", read: true },
  approval: { file: "policy.toml", read: true },
  sandbox: { file: "policy.toml", read: true },
  // resolveCheckRole (guard.ts, shared by check and guard) reads config.policy.check.roles.
  check: { file: "policy.toml", read: true },
  // NOT read: no consumer of config.policy.exit_codes anywhere in this build.
  exit_codes: { file: "policy.toml", read: false },
  // requireTrial (skills.ts) reads config.policy.skills.require_trial.
  skills: { file: "policy.toml", read: true },
  // resolveBootstrap reads config.policy.bootstrap.<id>, as [verify] is read:
  // a command the surface decides to run belongs beside the other one.
  bootstrap: { file: "policy.toml", read: true },
  // resolveLevels (governance.ts) reads config.policy.governance.
  governance: { file: "policy.toml", read: true },
  // resolveResidency reads config.policy.compliance.allowed_regions.
  compliance: { file: "policy.toml", read: true },
  // resolveAttempts (attempts.ts) reads config.policy.attempts.
  attempts: { file: "policy.toml", read: true },
  // resolveBrowserPolicy / resolveComputerUsePolicy read policy.toml.
  browser: { file: "policy.toml", read: true },
  // computer_use.ts evaluates config.policy.computer_use (gnomon.computer_use/1).
  computer_use: { file: "policy.toml", read: true },
  // data_classes.ts evaluates config.policy.data_classes (opt-in T0 PII redaction).
  data_classes: { file: "policy.toml", read: true },
  endpoints: { file: "config.toml", read: true },
  defaults: { file: "config.toml", read: true },
  context: { file: "config.toml", read: true },
  engine: { file: "config.toml", read: true },
  ui: { file: "config.toml", read: true },
  // chatEndpoint (gnomon-cli dashboard_chat.ts) reads config.config.dashboard.chat_role.
  dashboard: { file: "config.toml", read: true },
  routing: { file: "config.toml", read: true },
  resilience: { file: "config.toml", read: true },
  audit: { file: "config.toml", read: true },
  // resolveSessionStore reads config.config.session.
  session: { file: "config.toml", read: true },
  // resolveChain reads config.config.chain.
  chain: { file: "config.toml", read: true },
  // resolveLoop reads config.config.turn. NOT "loop": that header means
  // a loop DECLARATION in .gnomon/loops/*.toml, and two schemas behind one
  // name is how a declared setting silently reverts to a default.
  turn: { file: "config.toml", read: true },
  // resolveShadow reads config.config.shadow.
  shadow: { file: "config.toml", read: true },
  // NOT read: ProcessConfig is typed on Config and no consumer exists.
  process: { file: "config.toml", read: false },
  roles: { file: "roles.toml", read: true },
  tools: { file: "tools.toml", read: true },
};

/**
 * The keys each of these blocks is read for, by file. Checked by auditSurface
 * so a misspelt key is named instead of silently ignored. A new key in one of
 * these blocks must be added here, or the surface audit warns that it does
 * nothing (config.test.ts pins the documented keys as known).
 *
 * Sources: resolveLoop, resolveDeadline and sweep_knobs (todo_gate) for
 * [turn]; resolveResilience for [resilience]; resolveVerify and
 * completion_gate.ts for [verify]; resolveExec, sandbox_pin, trust and
 * sweep_knobs for [sandbox]; tools.ts, after_refusal.ts and the scaffold for
 * [approval] (`modes`/`default` are typed on Policy and kept as known, as is
 * [sandbox] `filesystem`).
 */
export const BLOCK_KEYS: ReadonlyArray<readonly [file: "config.toml" | "policy.toml", block: string, keys: readonly string[]]> = [
  [
    "config.toml",
    "turn",
    [
      "max_consecutive_empty",
      "max_consecutive_malformed",
      "max_run_notes",
      "read_only_converge_after",
      "all_refused_notice",
      "max_steps",
      "legs",
      "stall_repeats",
      "nudge_after_idle",
      "converge_refire",
      "deadline_notes",
      "deadline_margin_ms",
      "deliverable_first",
      "todo_gate",
      "phase_stepdown",
      "deadline_guard",
      "deadline_note",
      "prompt_profile",
      "continue_after_answer",
      "continue_min_remaining",
      "checkpoint_check",
      "continue_message",
      "continue_max_rounds",
      "continue_until_s",
      // think cap (think_cap.ts, CONTRACTS §52)
      "max_reasoning_tokens_without_action",
    ],
  ],
  [
    "config.toml",
    "resilience",
    [
      "attempts",
      "backoff_ms",
      "request_timeout_ms",
      "transport_grace_ms",
      "task_transport_grace_ms",
      "stream_idle_timeout_ms",
      "stream_total_timeout_ms",
      "first_token_timeout_ms",
      "min_stream_tokens_per_sec",
    ],
  ],
  [
    "policy.toml",
    "verify",
    [
      "command",
      "after",
      "max_rounds",
      "test_must_fail_first",
      "report",
      "test_paths",
      "timeout_seconds",
      "setup",
      "setup_network",
      "setup_timeout_seconds",
      "contract",
      "exit_map",
      "regressed_hand_back",
      "protects",
      "exit_on_fail",
      "record_detail",
      "require_change",
      "require_exec_after_last_write",
      "completion_gate",
      "completion_rounds",
      "completion_min_remaining",
      "completion_reviewer",
      "finish_gate",
      "require_f2p",
      "edit_sensor",
      "impact_lens",
      "smart_edit",
    ],
  ],
  ["policy.toml", "attempts", [...ATTEMPTS_KEYS]],
  ["policy.toml", "sandbox", ["level", "network", "exec", "image", "extra_roots", "allow_package_index", "filesystem", "profile", "reads", "read_roots", "loopback"]],
  ["policy.toml", "approval", ["gate", "repo_code", "readonly_bash", "after_refusal", "after_refusal_calls", "modes", "default"]],
  // resolveLevels (governance.ts). A value outside the enumeration is fatal
  // (auditGovernance); an unknown key is warned here like any other.
  // `paths` is the `[governance.paths]` sub-table (secret / CI path lists),
  // whose own keys auditGovernance checks.
  ["policy.toml", "governance", [...GOVERNANCE_KEYS, "paths", "secrets_in_root"]],
  // resolveResidency. An entry that is not a non-empty string is fatal
  // (auditResidency): a rule that silently admitted less, or more, than it
  // says is the inert-control failure this audit exists for.
  ["policy.toml", "compliance", ["allowed_regions"]],
  [
    "policy.toml",
    "computer_use",
    [
      "enabled",
      "approval",
      "bounds_width",
      "bounds_height",
      "allow_apps",
      "deny_apps",
      "allow_origins",
      "deny_origins",
      "allow_authenticated_host_browser",
      "observation_taint_policy",
      "max_actions_per_turn",
      "require_observation_binding",
    ],
  ],
  ["policy.toml", "guard", ["broker", "broker_timeout_s"]],
  [
    "policy.toml",
    "browser",
    [
      "enabled",
      "mode",
      "approval",
      "allow_origins",
      "deny_origins",
      "allow_actions",
      "max_actions_per_turn",
      "max_vision_frames",
      "require_observation_binding",
      "taint_isolation",
    ],
  ],
];

const ROLE_KEYS = new Set(["adapter", "adapter_path", "adapter_sha256", "allowed_edit_formats", "bash_allow", "bash_deny", "converge_after", "delegate_down", "description", "endpoint", "escalate", "fallback", "max_steps", "max_steps_total", "max_tokens", "model", "exec", "image", "source", "profile", "reasoning_effort", "task_allow", "temperature", "tools", "top_p", "write_allow", "governance"]);

/**
 * Spellings people reach for when they mean to supply a secret directly.
 *
 * Every one of them is silently ignored today: the block is read into
 * EndpointConfig, which has no field for them, so no Authorization header is
 * ever built. The endpoint then fails with the provider's own 401 and nothing
 * points at the cause — while the secret sits in a content-hashed directory
 * that is meant to be committable. Two failures wearing one typo.
 */
const SECRET_KEYS = new Set([
  "api_key",
  "apikey",
  "apiKey",
  "key",
  "token",
  "secret",
  "password",
  "authorization",
  "bearer",
]);

export interface SurfaceProblem {
  /** File and block, as a reader would look for it */
  where: string;
  problem: string;
  fix: string;
  /**
   * Fatal problems stop the session. Reserved for a surface that cannot do
   * what it says: a secret that is both exposed and inert, an endpoint with
   * no URL, a role pointing at an endpoint nobody declared.
   */
  fatal: boolean;
}

/**
 * Read the surface for things that are wrong but silent.
 *
 * Every check here exists because the failure it catches surfaced somewhere
 * far away from its cause — a 401 in the middle of a task, an endpoint that
 * was never reachable, a model tag no backend has. Offline and cheap on
 * purpose: it runs before the first turn, so it may not make a network call.
 * Whether a *key* works is a different question, and only the endpoint can
 * answer it — see probeEndpointAuth.
 */
/** Levenshtein, for "did you mean" on a misspelled surface key. */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
  return d[a.length]![b.length]!;
}

/**
 * Enumeration values this build publishes but does not implement.
 *
 * Publishing an option that does nothing is the same defect as any other
 * mechanism that reports success while doing nothing — it is simply spelled in
 * the contract instead of in the code. Rule 6 says the enumerations are
 * published; it does not say a reader has to guess which of them work.
 *
 * `edit_format` is the live case: the enumeration offers ast | hashline |
 * str_replace, only `ast` is not built (hashline arrived in 0.6.7), and a surface asking for `ast` used to
 * run on `str_replace` in silence — the surface saying one thing and the
 * harness doing another, which is the sentence this project exists to prevent.
 *
 * Entries leave this table by being implemented, never by being quietly
 * dropped from the contract.
 */
const DECLARED_NOT_IMPLEMENTED: Record<string, { values: string[]; inUse: string; why: string }> = {
  edit_format: {
    values: ["ast"],
    inUse: "str_replace",
    why: "the edit tool matches an exact string; the structural format is in the enumerations contract, not in this build (hashline is implemented, edit_hashline.ts)",
  },
};

export function auditSurface(config: GnomonConfig): SurfaceProblem[] {
  const problems: SurfaceProblem[] = [];
  const declared = config.config.endpoints ?? {};

  // [ui] enums: a misspelling used to fall back to the default without a word.
  const uiBlock = (config.config.ui ?? {}) as Record<string, unknown>;
  const uiEnums: Array<[string, string[], boolean]> = [
    ["style", UI_STYLES, false],
    ["panels", PANEL_STYLES, false],
    ["spinner", SPINNER_STYLES, true],
    ["meta_style", META_STYLES, false],
    ["think", THINK_MODES, false],
    ["cot", COT_MODES, false],
  ];
  for (const [key, legal, orBool] of uiEnums) {
    const v = uiBlock[key];
    if (v === undefined || (orBool && typeof v === "boolean")) continue;
    if (typeof v !== "string" || !legal.includes(v)) {
      problems.push({
        where: `.gnomon/config.toml [ui] ${key}`,
        problem: `${JSON.stringify(v)} is not one of ${legal.join(" | ")}${orBool ? " | false" : ""}; the default is used instead.`,
        fix: `Set [ui] ${key} = "${legal[0]}" (or another of: ${legal.join(", ")}).`,
        fatal: false,
      });
    }
  }

  // [dashboard] chat_role: the role the dashboard's chat drawer asks. A name
  // no role carries would leave the drawer saying it has no endpoint.
  const chatRole = (config.config.dashboard as Record<string, unknown> | undefined)?.chat_role;
  if (chatRole !== undefined) {
    const roles = Object.keys(config.roles ?? {});
    if (typeof chatRole !== "string" || !roles.includes(chatRole)) {
      problems.push({
        where: ".gnomon/config.toml [dashboard] chat_role",
        problem: `${JSON.stringify(chatRole)} is not a declared role (${roles.join(", ") || "none declared"}); the dashboard chat falls back to the first role on a local endpoint.`,
        fix: roles.length ? `Set [dashboard] chat_role to one of: ${roles.join(", ")}, or remove the key.` : "Declare a role in roles.toml, or remove the key.",
        fatal: false,
      });
    }
  }

  // Files under .gnomon/extensions/ are NOT hashed and NOT loaded. Inert in
  // both directions, so this is a note about what the directory is, not a
  // warning about a hash that moves for nothing.
  //
  // This block said the opposite until 2026-09-05, and it was wrong for a day.
  // 35cc702 excluded `extensions/` from the surface walk and left the
  // disclosure that described the behaviour before it -- so an operator with
  // extension files was told, specifically and falsely, that adding one moves
  // their surface hash. A stale disclosure is worse than none: it is a
  // confident sentence about the one thing this project asks people to trust.
  //
  // `benchmarks/surface-fidelity` did not catch it and could not: it measures
  // hash against behaviour, not whether a sentence about them is true. Nothing
  // mechanical can. What catches this class is reading, and the thing that
  // schedules the reading is `scripts/doc_reconciliation.mjs` -- which covers
  // the prose documents. This was a code comment, and it was found by reading
  // the walk beside it.
  //
  // The direction of the remaining risk is the one 35cc702 accepted on purpose:
  // if a host is ever built and nobody re-includes the directory, behaviour
  // would change without the hash moving. surface-fidelity's negative control
  // models exactly that trap and fires on it.
  try {
    const extDir = join(config.gnomonDir, "extensions");
    const files = existsSync(extDir)
      ? readdirSync(extDir)
          .filter((f) => /\.(ts|js|mjs)$/.test(f))
          // The first three are named below: by byte order, not by readdir's (GV17).
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      : [];
    if (files.length > 0) {
      problems.push({
        where: `.gnomon/extensions/`,
        problem:
          `${files.length} extension file(s) here (${files.slice(0, 3).join(", ")}${files.length > 3 ? ", …" : ""}) ` +
          `are NOT loaded by this build and are NOT part of the surface hash. They are inert: adding, ` +
          `editing or removing one changes nothing about a run and does not move the hash.`,
        fix:
          `Remove them, or keep them knowing they do nothing. No extension host reads this directory in ` +
          `this build; if one is ever built, this directory has to be re-included in the surface walk in ` +
          `the same change, or extensions would start taking effect without the hash moving.`,
        fatal: false,
      });
    }
  } catch {
    // Never fail an audit over the audit.
  }

  // A roles.toml model/endpoint the active profile overrides. Editing
  // roles.toml is what the README and most users reach for first, and with a
  // profile active that edit was silently ignored: no error, no notice, the run
  // kept using the profile's value. Found 2026-10-21 by the author, whose own
  // `plan -> go` edit had never taken effect.
  if (config.profile?.name && config.profile.shadowed) {
    const prof = `.gnomon/profiles/${config.profile.name}.toml`;
    for (const s of config.profile.shadowed) {
      problems.push({
        where: `.gnomon/roles.toml [roles.${s.role}] ${s.field}`,
        problem:
          `${s.field} = "${s.base}" is ignored: role_profile "${config.profile.name}" sets ` +
          `${s.field} = "${s.profile}" for this role, and the profile wins.`,
        fix:
          `Make the change in ${prof} instead, or use /models or \`gnomon endpoint add --role ${s.role}\` ` +
          `(both write to the file a run reads), or change role_profile in .gnomon/config.toml.`,
        fatal: false,
      });
    }
  }

  // approval and sandbox, set in both files to different values. The policy.toml
  // value is used. Before this check, `[defaults] approval = "never"` beside the
  // scaffold's `gate = "on_write"` did nothing and nothing said so. The edit
  // was simply lost, and in the other direction a stricter `[defaults]` value
  // that loses means the run asks less than one of the files says it will.
  for (const s of SPLIT_SETTINGS) {
    const { policy, defaults, used } = readSplit(config, s);
    if (policy === undefined || defaults === undefined || policy === defaults) continue;
    const rank = (v: unknown) => (s.order as readonly unknown[]).indexOf(v);
    const looser = rank(defaults) > rank(used) && rank(used) !== -1;
    problems.push({
      where: `.gnomon/config.toml [defaults] ${s.defaultsKey}`,
      problem:
        `${s.defaultsKey} = "${String(defaults)}" is ignored: .gnomon/policy.toml [${s.block}] ` +
        `${s.key} = "${String(policy)}" is also set, and policy.toml wins. This run uses "${used}"` +
        (looser ? `, which is looser than the value here.` : `.`),
      fix:
        `Set ${s.key} in .gnomon/policy.toml [${s.block}], the one a run reads, and delete ` +
        `${s.defaultsKey} from [defaults] (or make the two agree).`,
      fatal: false,
    });
  }

  // A published option that this build does not implement, named in the
  // surface. Reported rather than silently downgraded.
  for (const [key, spec] of Object.entries(DECLARED_NOT_IMPLEMENTED)) {
    const chosen = (config.config.defaults as Record<string, unknown> | undefined)?.[key];
    if (typeof chosen === "string" && spec.values.includes(chosen)) {
      problems.push({
        where: `.gnomon/config.toml [defaults] ${key}`,
        problem:
          `${key} = "${chosen}" is published in the enumerations contract but NOT implemented in this ` +
          `build. The run uses "${spec.inUse}" — ${spec.why}. Nothing said so until now, so a surface ` +
          `could ask for one edit format and get another in silence.`,
        fix: `Set ${key} = "${spec.inUse}", or keep "${chosen}" knowing it does not take effect. ` +
             `\`gnomon enumerations --json\` lists every published value; this is the subset that is inert.`,
        fatal: false,
      });
    }
  }

  // A block name nothing recognises, and an enum value nothing accepts. Both
  // revert to a default without saying so, and both are one keystroke away from
  // a control the operator believes is in force.
  for (const [file, parsed] of [
    ["config.toml", config.config],
    ["policy.toml", config.policy],
  ] as const) {
    for (const [block, body] of Object.entries((parsed ?? {}) as Record<string, unknown>)) {
      if (!KNOWN_BLOCKS.has(block)) {
        const near = [...KNOWN_BLOCKS]
          .map((k) => [k, editDistance(block, k)] as const)
          .filter(([, d]) => d <= 2)
          .sort((a, b) => a[1] - b[1])[0]?.[0];
        problems.push({
          where: `.gnomon/${file} [${block}]`,
          problem:
            `[${block}] is not a block this harness reads` +
            (near ? `. Did you mean "${near}"?` : "; it does nothing."),
          fix: `Known blocks: ${[...KNOWN_BLOCKS].sort().join(", ")}.`,
          fatal: false,
        });
        continue;
      }
      // Every enumeration this block owns, not just the first one. See
      // ENUM_KEYS: the old shape could only express one per block, which is
      // how [sandbox] exec went unchecked.
      for (const spec of ENUM_KEYS) {
        if (spec.block !== block) continue;
        const value = (body as Record<string, unknown> | undefined)?.[spec.key];
        if (typeof value !== "string" || spec.values.includes(value)) continue;
        // Fail closed where the fallback is LESS containment: a misspelt
        // `exec` would run every command on the host, which the surface asked
        // not to (2026-11-17 review). The other enumerations fall back to the
        // stricter or the default value, and stay warnings.
        const failsOpen = spec.block === "sandbox" && spec.key === "exec";
        problems.push({
          where: `.gnomon/${file} [${block}]`,
          problem: failsOpen
            ? `${spec.key} = "${value}" is not one of ${spec.values.join(" | ")}; an isolation request gnomon ` +
              `cannot read must not run anywhere, so the run stops instead (bash would refuse every command).`
            : `${spec.key} = "${value}" is not one of ${spec.values.join(" | ")}, so ` +
              (spec.refuses ? `${spec.refuses}.` : `this silently falls back to "${spec.falls_back_to}".`),
          fix: `Use one of: ${spec.values.join(", ")}. \`gnomon enumerations\` lists them.`,
          fatal: failsOpen,
        });
      }
    }
  }

  // [approval] repo_code is read as `=== true` (tools.ts, repoCodeAsks): a
  // quoted "true" or a 1 would read as off, silently, on the one control that
  // asks before repository code runs.
  const repoCode = (config.policy as { approval?: { repo_code?: unknown } } | undefined)?.approval?.repo_code;
  if (repoCode !== undefined && typeof repoCode !== "boolean") {
    problems.push({
      where: ".gnomon/policy.toml [approval]",
      problem: `repo_code = ${JSON.stringify(repoCode)} is not a boolean; it would be read as false and calls that run repository code would not be asked about, so the run stops instead.`,
      fix: "Write repo_code = true (or false), unquoted.",
      fatal: true,
    });
  }

  // [approval] after_refusal_calls is read only as a positive integer
  // (after_refusal.ts resolveAfterRefusal); anything else is the default
  // window, silently, on a control a surface turned on to be stricter.
  const afterRefusalCalls = (config.policy as { approval?: { after_refusal_calls?: unknown } } | undefined)
    ?.approval?.after_refusal_calls;
  if (
    afterRefusalCalls !== undefined &&
    !(typeof afterRefusalCalls === "number" && Number.isInteger(afterRefusalCalls) && afterRefusalCalls >= 1)
  ) {
    problems.push({
      where: ".gnomon/policy.toml [approval]",
      problem: `after_refusal_calls = ${JSON.stringify(afterRefusalCalls)} is not a positive integer, so the default window of 1 call is used.`,
      fix: "Write a whole number of 1 or more, unquoted: after_refusal_calls = 2.",
      fatal: false,
    });
  }

  // Every pattern the surface declares must actually compile.
  //
  // bash_allow / bash_deny / write_allow are compiled inside the tool at CALL
  // time, so an uncompilable pattern is discovered mid-run or not at all. The
  // two failure directions are opposite and both bad: a broken DENY makes every
  // command refused (the role is dead), while a broken ALLOW silently
  // contributes nothing (the role is wider than it reads). audit.redact is
  // already validated at startup and warned about loudly; these were not.
  for (const [role, rawRole] of Object.entries(config.roles ?? {})) {
    const where = `.gnomon/roles.toml [roles.${role}]`;
    for (const key of ["bash_allow", "bash_deny"] as const) {
      const list = (rawRole as RoleDef)?.[key];
      if (!Array.isArray(list)) continue;
      for (const pattern of list) {
        if (typeof pattern !== "string") continue;
        try {
          new RegExp(pattern);
        } catch (e) {
          problems.push({
            where,
            problem: `${key} pattern ${JSON.stringify(pattern)} is not a valid regular expression: ${(e as Error).message}`,
            fix:
              key === "bash_deny"
                ? `While it cannot be compiled, bash is refused outright — this role can run nothing. Fix or remove the pattern.`
                : `An allow-list entry that cannot compile contributes nothing, so this role is wider than it reads. Fix or remove it.`,
            // A dead deny is a dead role; a dead allow is a quiet widening.
            fatal: key === "bash_deny",
          });
        }
      }
    }
  }

  // routing.rules written with single brackets is a table, not an array of
  // tables — legal TOML, silently yielding zero rules while mode = "auto".
  {
    const routing = (config.config as { routing?: { rules?: unknown; mode?: unknown } } | undefined)?.routing;
    if (routing && "rules" in routing && routing.rules !== undefined && !Array.isArray(routing.rules)) {
      problems.push({
        where: `.gnomon/config.toml [routing]`,
        problem:
          `routing.rules is a ${typeof routing.rules === "object" ? "table" : typeof routing.rules}, not an array of tables — ` +
          `so no routing rules are loaded at all.`,
        fix: `Write each rule as [[routing.rules]] with double brackets.`,
        fatal: false,
      });
    }
  }

  // A key in the neighbouring block is read by nothing either.
  for (const [file, parsed] of [
    ["config.toml", config.config],
    ["policy.toml", config.policy],
  ] as const) {
    for (const [block, body] of Object.entries((parsed ?? {}) as Record<string, unknown>)) {
      if (!body || typeof body !== "object") continue;
      // [bootstrap]'s keys are the ids of its sub-tables, not settings: an id
      // spelled like a setting is a name, and has no owner to be moved to.
      if (file === "policy.toml" && block === "bootstrap") continue;
      for (const key of Object.keys(body as Record<string, unknown>)) {
        const owner = KEY_OWNER[key];
        if (!owner || owner === block) continue;
        problems.push({
          where: `.gnomon/${file} [${block}]`,
          problem: `"${key}" is read from [${owner}], not [${block}] — here it does nothing.`,
          fix: `Move ${key} into the [${owner}] block.`,
          fatal: false,
        });
      }
    }
  }

  // A misspelt key inside a known block is read by nothing (audit 2026-11-06:
  // `[turn] todo_gat` and `[verify] completion_gat` were silently ignored).
  // Warned, never fatal: an unknown key changes nothing, and refusing to start
  // over one would be a claim larger than the evidence.
  for (const [file, block, known] of BLOCK_KEYS) {
    const parsed = (file === "config.toml" ? config.config : config.policy) as Record<string, unknown> | undefined;
    const body = parsed?.[block];
    if (!body || typeof body !== "object" || Array.isArray(body)) continue;
    for (const key of Object.keys(body as Record<string, unknown>)) {
      // A right key in the wrong block is reported above, with where it goes.
      if (known.includes(key) || KEY_OWNER[key]) continue;
      const near = known
        .map((k) => [k, editDistance(key, k)] as const)
        .filter(([, d]) => d <= Math.max(2, Math.floor(key.length / 4)))
        .sort((a, b) => a[1] - b[1])[0]?.[0];
      problems.push({
        where: `.gnomon/${file} [${block}]`,
        problem: `${key} is not a key [${block}] reads; it does nothing` + (near ? `. Did you mean "${near}"?` : "."),
        fix: `[${block}] reads: ${known.join(", ")}.`,
        fatal: false,
      });
    }
  }

  // A declared block that lives in the wrong file is read by nothing.
  for (const [file, parsed] of [
    ["config.toml", config.config],
    ["policy.toml", config.policy],
  ] as const) {
    for (const block of Object.keys((parsed ?? {}) as Record<string, unknown>)) {
      const owner = BLOCK_OWNER[block];
      if (!owner) continue;
      if (owner.file !== file) {
        problems.push({
          where: `.gnomon/${file} [${block}]`,
          problem: owner.read
            ? `[${block}] is declared here but read from ${owner.file} — so this block ` +
              `does nothing, while the surface reads as though it does.`
            : `[${block}] belongs in ${owner.file}, not here — so nothing reads it here. ` +
              `And nothing reads it there either: no consumer of [${block}] exists in ` +
              `this build.`,
          fix: `Move the [${block}] block to .gnomon/${owner.file}.`,
          // Fatal only when the block is a control that would otherwise be in
          // force. A block nothing reads is inert wherever it sits; refusing to
          // start over it would be a claim larger than the evidence.
          fatal: owner.read,
        });
        continue;
      }
      if (!owner.read) {
        problems.push({
          where: `.gnomon/${file} [${block}]`,
          problem:
            `[${block}] is in the right file and is read by nothing. Verified ` +
            `2026-09-02 by grep over packages/*/src and crates/*/src: no consumer. ` +
            `It is typed on the config interface and hashed into the surface, and it ` +
            `changes no behaviour.`,
          fix:
            `Delete the block. A setting that does nothing is worse than no setting: ` +
            `it invites tuning that cannot move, and it moves the surface hash while ` +
            `changing nothing about what the harness does.`,
          fatal: false,
        });
      }
    }
  }

  for (const [role, rawRole] of Object.entries(config.roles ?? {})) {
    const where = `.gnomon/roles.toml [roles.${role}]`;
    // An allow-list that admits a program which takes a command as an argument
    // does not constrain that role, however read-only its description claims to
    // be. Warn rather than refuse: the operator may want exactly this, and it is
    // their surface. What they cannot do is notice it unaided.
    const allow = (rawRole as RoleDef)?.bash_allow;
    if (Array.isArray(allow) && allow.length > 0) {
      const deny = (rawRole as RoleDef)?.bash_deny ?? [];
      // One problem PER admission, each carrying the remedy for that admission
      // alone.
      //
      // The shipped version emitted a single problem whose `fix` was a fixed
      // string: "add a bash_deny for the executing forms, e.g. bash_deny =
      // ['-exec', '-execdir', '-delete', '-fprint', '\bxargs\b']". Measured
      // 2026-09-02 on a surface written by `gnomon init` itself: the fresh
      // surface warns on first launch, the admission is `an interpreter`
      // (bash_allow names `python -m pytest`), and all five patterns in that
      // remedy were ALREADY in the file init had just written. Following the
      // printed instruction to the letter could not clear the warning, because
      // none of those five patterns guards the interpreter admission. A remedy
      // that cannot clear the thing it is offered for teaches an operator to
      // ignore the auditor.
      //
      // `fix` is now built from the same `deny` data the guard is tested
      // against, so the remedy is by construction the thing whose absence made
      // this fire.
      for (const e of EXECUTING_ARGS) {
        const hits = allow.filter((pat) => typeof pat === "string" && e.admits.test(pat));
        if (hits.length === 0) continue;
        // Guarded per admission: a deny for `git push --delete` says nothing
        // about whether `python` can still run arbitrary code.
        if (deny.some((d) => typeof d === "string" && e.guard.test(denyText(d)))) continue;
        problems.push({
          where,
          problem:
            `bash_allow admits ${e.why} — a program that takes a command as an ` +
            `argument, so an allow-list of program NAMES does not bound this role by ` +
            `the names it appears to. Named by: ${hits.map((h) => JSON.stringify(h)).join(", ")}. ` +
            `NOT VERIFIED: this reads the allow-list pattern TEXT and does not evaluate ` +
            `which commands that pattern actually matches, so it does not show that any ` +
            `particular command reaches this role.`,
          fix:
            `Add to this role's bash_deny — deny wins over allow, so the rest of ` +
            `bash_allow is untouched:\n` +
            `        bash_deny = [${e.deny.map((d) => `'${d}'`).join(", ")}]\n` +
            `      ${e.note}\n` +
            `      Or drop the entr${hits.length > 1 ? "ies" : "y"} above from bash_allow ` +
            `(\`glob\`/\`grep\` are gated read-only tools that already exist).`,
          fatal: false,
        });
      }
    }

    // A per-role `exec` override falls back exactly like the [sandbox] one:
    // resolveExec reads `roleDef?.exec ?? sandbox.exec` and resolves anything
    // that is not the string "docker" or "os" to "off". ROLE_KEYS catches a misspelled
    // KEY; nothing caught a misspelled VALUE, so `exec = "dokcer"` on a role
    // read as an isolation request and ran on the host.
    {
      const value = (rawRole as RoleDef)?.exec;
      if (typeof value === "string" && !EXEC_VALUES.includes(value as typeof EXEC_VALUES[number])) {
        problems.push({
          where,
          problem:
            `exec = "${value}" is not one of ${EXEC_VALUES.join(" | ")}; an isolation request gnomon ` +
            `cannot read must not run anywhere, so the run stops instead (bash would refuse every command in this role).`,
          fix: `Use one of: ${EXEC_VALUES.join(", ")}.`,
          fatal: true,
        });
      }
    }

    // `source = "read_only"` is a request for containment: a misspelling, or
    // a role whose commands are not in a container, would quietly leave the
    // project writable -- so either stops the run. exec = "os" cannot enforce
    // it: the sandbox grants the root writable, and Landlock (an allow-list)
    // cannot take a granted subtree back out (gnomon-exec Policy::readonly).
    {
      const value = (rawRole as RoleDef)?.source;
      if (value !== undefined && value !== "read_only" && value !== "read_write") {
        problems.push({
          where,
          problem: `source = ${JSON.stringify(value)} is not one of read_only | read_write; the project would stay writable, so the run stops instead.`,
          fix: 'Use source = "read_only" (with exec = "docker") or leave it out.',
          fatal: true,
        });
      } else if (value === "read_only" && resolveExec(config, role).mode !== "docker") {
        problems.push({
          where,
          problem:
            'source = "read_only" needs exec = "docker": on the host nothing can enforce it, and exec = "os" ' +
            "grants the project root writable by design, so the run stops instead.",
          fix: 'Set exec = "docker" on this role (or in [sandbox]), or remove source.',
          fatal: true,
        });
      }
    }

    // Governed LoRA adapter checks (CONTRACTS §65).
    {
      const roleObj = rawRole as RoleDef | undefined;
      const adapter = typeof roleObj?.adapter === "string" ? roleObj.adapter.trim() : "";
      const adapterPath = typeof roleObj?.adapter_path === "string" ? roleObj.adapter_path.trim() : "";
      const adapterSha = typeof roleObj?.adapter_sha256 === "string" ? roleObj.adapter_sha256.trim() : "";
      if ((adapterPath || adapterSha) && !adapter) {
        problems.push({
          where,
          problem: "adapter_path / adapter_sha256 requires `adapter` to be declared on the same role.",
          fix: 'Declare `adapter = "<lora-id>"` alongside adapter_path / adapter_sha256, or remove them.',
          fatal: true,
        });
      }
      if (adapterSha && !ADAPTER_SHA256_RE.test(adapterSha)) {
        problems.push({
          where,
          problem: `adapter_sha256 = "${adapterSha}" is not a 64-character hex SHA-256 digest.`,
          fix: "Compute with `sha256sum adapter_model.safetensors` and set the 64-char hex digest.",
          fatal: true,
        });
      }
      if (adapter) {
        const epName = roleObj?.endpoint ?? DEFAULT_ENDPOINT;
        const ep = endpointAsDeclared(config, epName);
        if (ep && endpointKind(ep) === "ollama") {
          problems.push({
            where,
            problem: `adapter = "${adapter}" targets Ollama endpoint "${epName}", which does not support per-request OpenAI LoRA routing.`,
            fix: "Serve multi-LoRA adapters on an OpenAI-compatible server (SGLang/vLLM), or bind an Ollama Modelfile tag directly in `model`.",
            fatal: false,
          });
        }
      }
      if (adapterPath && adapter) {
        const weightFile = resolveAdapterWeightFile(workRootOf(config), adapterPath);
        if (!existsSync(weightFile)) {
          problems.push({
            where,
            problem: `adapter weight file not found at "${weightFile}" (from adapter_path = "${adapterPath}").`,
            fix: "Check adapter_path points to a weight file or directory containing adapter_model.safetensors.",
            fatal: true,
          });
        } else if (adapterSha && ADAPTER_SHA256_RE.test(adapterSha)) {
          const actual = sha256FileHex(weightFile);
          if (actual !== adapterSha.toLowerCase()) {
            problems.push({
              where,
              problem: `adapter_sha256 mismatch for "${adapter}" (${weightFile}): expected ${adapterSha.toLowerCase()}, got ${actual}.`,
              fix: "Restore the expected adapter weights or update adapter_sha256 in roles.toml to pin the new digest.",
              fatal: true,
            });
          }
        }
      }
    }


    for (const field of Object.keys((rawRole ?? {}) as Record<string, unknown>)) {
      if (ROLE_KEYS.has(field)) continue;
      const near = [...ROLE_KEYS]
        .map((k) => [k, editDistance(field, k)] as const)
        .filter(([, d]) => d <= 2)
        .sort((a, b) => a[1] - b[1])[0]?.[0];
      problems.push({
        where,
        problem:
          `unknown field "${field}" — it is read by nothing` +
          (near ? `. Did you mean "${near}"?` : "."),
        fix:
          (near === "tools"
            ? `A role with no readable \`tools\` list gets EVERY declared tool, so this ` +
              `typo widens the role instead of narrowing it. `
            : near && near.endsWith("_allow")
              ? `An unreadable allow-list is not an empty one — it removes the restriction ` +
                `entirely. `
              : "") + `Roles take: ${[...ROLE_KEYS].join(", ")}.`,
        fatal: true,
      });
    }
  }

  // The three checks below are about the SURFACE, not about one role, and
  // they used to sit inside the per-role loop above. Each therefore ran once
  // per role: two genuine task_allow warnings were reported seven times each
  // on this repository's own surface, fifteen lines for three problems. A
  // fatal [chain] stage would have printed seven times and inflated the fatal
  // count sevenfold, which is worse -- warning fatigue is how a real finding
  // gets skipped, and an overstated count erodes trust in the diagnostic.
// A chain stage naming a role that does not exist fails partway through a
// turn, after the earlier stages have already spent their budget and their
// tokens. Fatal, because the surface cannot do what it says it does.
{
  const stages = resolveChain(config);
  for (const st of stages) {
    if (!config.roles?.[st]) {
      problems.push({
        where: ".gnomon/config.toml [chain]",
        problem: `stage "${st}" is not a role in this surface.`,
        fix: `Declared roles: ${Object.keys(config.roles ?? {}).sort().join(", ")}.`,
        fatal: true,
      });
    }
  }
  if (stages.length === 1) {
    problems.push({
      where: ".gnomon/config.toml [chain]",
      problem: `a chain of one stage ("${stages[0]}") is the same as no chain.`,
      fix: "Remove [chain], or add the stages that make it a chain.",
      fatal: false,
    });
  }
  // `gate = "on_check"` with nothing to check is an option that reads as a
  // guarantee and behaves as `on_refusal`. Exactly the class 7ebd8fd disclosed
  // for published options this build does not implement -- said here at
  // startup rather than discovered when a chain runs to the end that the
  // operator believed was gated.
  if (stages.length >= 2 && resolveChainGate(config) === "on_check" && !resolveVerify(config)) {
    problems.push({
      where: ".gnomon/config.toml [chain]",
      problem:
        `gate = "on_check" but no [verify] command is declared, so there is ` +
        `nothing to check and the gate can only ever act as "on_refusal".`,
      fix: 'Declare [verify] command in policy.toml, or set gate = "on_refusal".',
      fatal: false,
    });
  }
}

// The completion gate: a review naming no role cannot run (fatal); a
// reviewer role declaring tools the review withholds reads as more than it is.
problems.push(...auditCompletionGate(config));
problems.push(...auditVerifyKeys(config));
problems.push(...auditFinishGate(config));
// The sweep knobs (sweep_knobs.ts): each opt-in, none fatal.
problems.push(...auditSweepKnobs(config, (ep) => endpointKind(ep)));
problems.push(...auditSoftShell(config));
problems.push(...auditDeliverableFirst(config));
problems.push(...auditCheckpointGrind(config));
problems.push(...auditThinkCap(config));
problems.push(...auditLongTaskProfile(config));
problems.push(...auditSandboxProfile(config));

// [shadow] is log-only, so nothing in it is fatal: a shadow that cannot run
// changes nothing about the run. What it can do is look like it is recording
// while it records nothing -- a misspelled key, an order nobody asks, a list
// that is not a list, `enabled` with no url or no model -- and that is the
// inert-setting failure this audit exists for.
{
  const raw = (config.config as { shadow?: Record<string, unknown> } | undefined)?.shadow;
  if (raw && typeof raw === "object") {
    const where = ".gnomon/config.toml [shadow]";
    for (const key of Object.keys(raw)) {
      if (SHADOW_KEYS.includes(key)) continue;
      const near = SHADOW_KEYS.map((k) => [k, editDistance(key, k)] as const)
        .filter(([, d]) => d <= 2)
        .sort((a, b) => a[1] - b[1])[0]?.[0];
      problems.push({
        where,
        problem: `${key} is not a key [shadow] reads; it does nothing` + (near ? `. Did you mean "${near}"?` : "."),
        fix: `[shadow] reads: ${SHADOW_KEYS.join(", ")}.`,
        fatal: false,
      });
    }
    for (const key of ["abort", "role", "approval", "orders"]) {
      const v = raw[key];
      if (v === undefined) continue;
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim() !== "")) {
        problems.push({
          where: `${where} ${key}`,
          problem: `${key} is not a list of names, so it is ignored and the default is used.`,
          fix: key === "orders" ? 'orders = ["fwd", "rev"]' : `${key} = ["<model name the server knows>"]`,
          fatal: false,
        });
      }
    }
    if (Array.isArray(raw.orders)) {
      const bad = raw.orders.filter(
        (o) => typeof o === "string" && !(SHADOW_ORDERS as readonly string[]).includes(o)
      );
      if (bad.length > 0) {
        problems.push({
          where: `${where} orders`,
          problem: `${bad.map((o) => `"${o}"`).join(", ")} is not an order; it is skipped.`,
          fix: `orders takes ${SHADOW_ORDERS.map((o) => `"${o}"`).join(" and ")}.`,
          fatal: false,
        });
      }
    }
    if (raw.url !== undefined && !(typeof raw.url === "string" && validShadowUrl(raw.url))) {
      problems.push({
        where: `${where} url`,
        problem: `url is not an http(s) URL, so the shadow is off.`,
        fix: 'url = "http://127.0.0.1:<port>/v1/systemone"',
        fatal: false,
      });
    }
    for (const key of ["timeout_ms", "abort_timeout_ms"] as const) {
      const v = raw[key];
      if (v !== undefined && !(typeof v === "number" && isFinite(v) && v > 0)) {
        problems.push({
          where: `${where} ${key}`,
          problem: `${key} is not a positive number of milliseconds, so ${SHADOW_DEFAULTS[key]} is used.`,
          fix: `${key} = ${SHADOW_DEFAULTS[key]}`,
          fatal: false,
        });
      }
    }
    const s = resolveShadow(config);
    if (raw.enabled === true) {
      if (!s.url) {
        problems.push({
          where,
          problem: "enabled = true with no usable url, so nothing is asked and nothing is recorded.",
          fix: 'Add url = "http://127.0.0.1:<port>/v1/systemone", or remove enabled.',
          fatal: false,
        });
      } else if (s.abort.length + s.role.length + s.approval.length === 0) {
        problems.push({
          where,
          problem: "enabled = true but no model is named for abort, role or approval, so nothing is recorded.",
          fix: 'Name at least one, e.g. abort = ["d1-3b"].',
          fatal: false,
        });
      } else if (s.orders.length === 0) {
        problems.push({
          where: `${where} orders`,
          problem: "no usable order is declared, so no question is asked.",
          fix: 'orders = ["fwd", "rev"]',
          fatal: false,
        });
      }
    }
  }
}

// Context hygiene ([context.mask_observations], [context] bootstrap and the
// [bootstrap.<id>] it names). Both are new, opt-in and decide what reaches the
// model, so the misread shapes are FATAL rather than noted: a mask that fell
// back to its defaults in silence, or a bootstrap that never ran in silence,
// is a surface saying one thing while the harness does another -- on keys
// whose whole purpose is to be measured.
{
  const ctx = (config.config.context ?? {}) as Record<string, unknown>;
  const where = ".gnomon/config.toml [context]";
  const mask = ctx.mask_observations;
  if (mask !== undefined) {
    if (typeof mask === "string" && mask.trim().startsWith("{")) {
      problems.push({
        where: `${where} mask_observations`,
        problem:
          `mask_observations is written as an inline table, which gnomon's TOML subset reads as ` +
          `the string ${JSON.stringify(mask)} (CONTRACTS.md §5.3): nothing would be masked.`,
        fix:
          `Write it as a table of its own:\n` +
          `        [context.mask_observations]\n` +
          `        keep_last = ${MASK_DEFAULTS.keep_last}\n` +
          `        at_fill = ${MASK_DEFAULTS.at_fill}\n` +
          `        batch = ${MASK_DEFAULTS.batch}`,
        fatal: true,
      });
    } else if (mask === null || typeof mask !== "object" || Array.isArray(mask)) {
      problems.push({
        where: `${where} mask_observations`,
        problem: `mask_observations is a ${Array.isArray(mask) ? "list" : typeof mask}, not a table, so nothing would be masked.`,
        fix: `Declare it as [context.mask_observations] with ${MASK_KEYS.join(", ")}.`,
        fatal: true,
      });
    } else {
      const m = mask as Record<string, unknown>;
      const at = ".gnomon/config.toml [context.mask_observations]";
      for (const key of Object.keys(m)) {
        if (MASK_KEYS.includes(key)) continue;
        const near = MASK_KEYS.map((k) => [k, editDistance(key, k)] as const)
          .filter(([, d]) => d <= 3)
          .sort((a, b) => a[1] - b[1])[0]?.[0];
        problems.push({
          where: at,
          problem: `"${key}" is not a key this table reads` + (near ? `. Did you mean "${near}"?` : "."),
          fix: `[context.mask_observations] reads: ${MASK_KEYS.join(", ")}.`,
          fatal: true,
        });
      }
      const isInt = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min;
      if (m.keep_last !== undefined && !isInt(m.keep_last, 0)) {
        problems.push({
          where: `${at} keep_last`,
          problem: `keep_last must be a whole number, 0 or more; got ${JSON.stringify(m.keep_last)}.`,
          fix: `keep_last = ${MASK_DEFAULTS.keep_last}`,
          fatal: true,
        });
      }
      if (m.batch !== undefined && !isInt(m.batch, 1)) {
        problems.push({
          where: `${at} batch`,
          problem: `batch must be a whole number, 1 or more; got ${JSON.stringify(m.batch)}.`,
          fix: `batch = ${MASK_DEFAULTS.batch}`,
          fatal: true,
        });
      }
      if (m.cache_aware !== undefined && typeof m.cache_aware !== "boolean") {
        problems.push({
          where: `${at} cache_aware`,
          problem: `cache_aware must be true or false; got ${JSON.stringify(m.cache_aware)}, so it would not be on.`,
          fix: `cache_aware = true`,
          fatal: true,
        });
      }
      if (m.keep_scored !== undefined && typeof m.keep_scored !== "boolean") {
        problems.push({
          where: `${at} keep_scored`,
          problem: `keep_scored must be true or false; got ${JSON.stringify(m.keep_scored)}.`,
          fix: `keep_scored = true`,
          fatal: true,
        });
      }
      if (
        m.at_fill !== undefined &&
        !(typeof m.at_fill === "number" && Number.isFinite(m.at_fill) && m.at_fill >= 0 && m.at_fill < 1)
      ) {
        problems.push({
          where: `${at} at_fill`,
          problem: `at_fill must be a fraction of the window, at least 0 and below 1; got ${JSON.stringify(m.at_fill)}.`,
          fix: `at_fill = ${MASK_DEFAULTS.at_fill}`,
          fatal: true,
        });
      }
    }
  }

  if (ctx.digest !== undefined && typeof ctx.digest !== "boolean") {
    problems.push({
      where: `${where} digest`,
      problem: `digest must be true or false; got ${JSON.stringify(ctx.digest)}, so no digest is written.`,
      fix: `digest = true`,
      fatal: true,
    });
  }
  if (ctx.leg_ledger !== undefined && typeof ctx.leg_ledger !== "boolean") {
    problems.push({
      where: `${where} leg_ledger`,
      problem: `leg_ledger must be true or false; got ${JSON.stringify(ctx.leg_ledger)}, so no leg ledger is written.`,
      fix: `leg_ledger = true`,
      fatal: true,
    });
  }
  if (
    ctx.max_tool_output_bytes !== undefined &&
    !(
      typeof ctx.max_tool_output_bytes === "number" &&
      Number.isInteger(ctx.max_tool_output_bytes) &&
      ctx.max_tool_output_bytes >= MIN_MAX_TOOL_OUTPUT_BYTES
    )
  ) {
    problems.push({
      where: `${where} max_tool_output_bytes`,
      problem: `max_tool_output_bytes must be a whole number >= ${MIN_MAX_TOOL_OUTPUT_BYTES}; got ${JSON.stringify(ctx.max_tool_output_bytes)}.`,
      fix: `max_tool_output_bytes = 12000`,
      fatal: true,
    });
  }

  if (
    ctx.compact_on_kv_pct !== undefined &&
    !(
      typeof ctx.compact_on_kv_pct === "number" &&
      Number.isInteger(ctx.compact_on_kv_pct) &&
      ctx.compact_on_kv_pct >= 1 &&
      ctx.compact_on_kv_pct <= 99
    )
  ) {
    problems.push({
      where: `${where} compact_on_kv_pct`,
      problem: `compact_on_kv_pct must be a whole number between 1 and 99; got ${JSON.stringify(ctx.compact_on_kv_pct)}.`,
      fix: `compact_on_kv_pct = 80`,
      fatal: true,
    });
  }

  const blocks = config.policy?.bootstrap as unknown;
  const selected = ctx.bootstrap;
  if (selected !== undefined && (typeof selected !== "string" || selected.trim() === "")) {
    problems.push({
      where: `${where} bootstrap`,
      problem: `bootstrap must name a [bootstrap.<id>] block in policy.toml; got ${JSON.stringify(selected)}, so nothing would run.`,
      fix: `bootstrap = "env", with [bootstrap.env] declared in .gnomon/policy.toml.`,
      fatal: true,
    });
  }
  if (blocks !== undefined && (blocks === null || typeof blocks !== "object" || Array.isArray(blocks))) {
    problems.push({
      where: ".gnomon/policy.toml bootstrap",
      problem: `bootstrap is not a table of [bootstrap.<id>] blocks, so no bootstrap can be selected from it.`,
      fix: `Declare each one as [bootstrap.<id>] with ${BOOTSTRAP_PLATFORMS.join(", ")} lists.`,
      fatal: true,
    });
  }
  const declaredBoots =
    blocks && typeof blocks === "object" && !Array.isArray(blocks) ? (blocks as Record<string, unknown>) : {};
  if (
    typeof selected === "string" &&
    selected.trim() !== "" &&
    !Object.prototype.hasOwnProperty.call(declaredBoots, selected)
  ) {
    problems.push({
      where: `${where} bootstrap`,
      problem:
        `bootstrap = "${selected}" names no [bootstrap.${selected}] block in policy.toml, so nothing ` +
        `would run and the first prompt would carry no snapshot.`,
      fix:
        `Declared: ${Object.keys(declaredBoots).sort().join(", ") || "(none)"}. ` +
        `Add [bootstrap.${selected}] to .gnomon/policy.toml.`,
      fatal: true,
    });
  }
  const here = bootstrapPlatform();
  for (const [id, body] of Object.entries(declaredBoots)) {
    const at = `.gnomon/policy.toml [bootstrap.${id}]`;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      problems.push({
        where: at,
        problem: `[bootstrap.${id}] is not a table.`,
        fix: `Give it ${BOOTSTRAP_PLATFORMS.join(", ")} lists.`,
        fatal: true,
      });
      continue;
    }
    const b = body as Record<string, unknown>;
    for (const key of Object.keys(b)) {
      if (BOOTSTRAP_KEYS.includes(key)) continue;
      const near = BOOTSTRAP_KEYS.map((k) => [k, editDistance(key, k)] as const)
        .filter(([, d]) => d <= 3)
        .sort((x, y) => x[1] - y[1])[0]?.[0];
      problems.push({
        where: at,
        problem: `"${key}" is not a key this block reads` + (near ? `. Did you mean "${near}"?` : "."),
        fix: `[bootstrap.<id>] reads: ${BOOTSTRAP_KEYS.join(", ")}.`,
        fatal: true,
      });
    }
    let platforms = 0;
    for (const fam of BOOTSTRAP_PLATFORMS) {
      const list = b[fam];
      if (list === undefined) continue;
      platforms++;
      if (
        !Array.isArray(list) ||
        list.length === 0 ||
        !list.every((p) => typeof p === "string" && p.trim() !== "")
      ) {
        problems.push({
          where: `${at} ${fam}`,
          problem: `${fam} must be a non-empty list of commands, one probe per string; got ${JSON.stringify(list)}.`,
          fix: `${fam} = ["uname -srm", "git rev-parse --short HEAD"]`,
          fatal: true,
        });
      }
    }
    if (platforms === 0) {
      problems.push({
        where: at,
        problem: `[bootstrap.${id}] declares no probes for any platform, so it can never run.`,
        fix: `Add at least one of ${BOOTSTRAP_PLATFORMS.join(", ")} as a list of commands.`,
        fatal: true,
      });
    }
    for (const key of Object.keys(BOOTSTRAP_DEFAULTS) as (keyof typeof BOOTSTRAP_DEFAULTS)[]) {
      const v = b[key];
      if (v !== undefined && !(typeof v === "number" && Number.isInteger(v) && v > 0)) {
        problems.push({
          where: `${at} ${key}`,
          problem: `${key} must be a positive whole number; got ${JSON.stringify(v)}.`,
          fix: `${key} = ${BOOTSTRAP_DEFAULTS[key]}`,
          fatal: true,
        });
      }
    }
    if (id === selected && platforms > 0 && b[here] === undefined) {
      problems.push({
        where: at,
        problem:
          `no ${here} probes are declared, and this machine reads ${here}: the bootstrap will not ` +
          `run here, and each session will record outcome "unavailable".`,
        fix: `Add a ${here} = [ ... ] list, or accept running without a snapshot on this machine.`,
        fatal: false,
      });
    }
    if (id !== selected) {
      problems.push({
        where: at,
        problem: `[bootstrap.${id}] is declared and not selected by [context] bootstrap, so it runs nowhere.`,
        fix: `Select it with [context] bootstrap = "${id}" in .gnomon/config.toml, or delete it.`,
        fatal: false,
      });
    }
  }
}

// `max_lines` (CX3) is opt-in and changes no permission, so nothing here is
// fatal. What it can do is look declared while doing nothing: on a tool that
// does not read it, or as a value toolMaxLines ignores.
for (const t of config.tools?.tools ?? []) {
  if (t.max_lines === undefined) continue;
  const where = `.gnomon/tools.toml [[tools]] name = "${t.name}"`;
  if (!(LINE_CAPPED_TOOLS as readonly string[]).includes(t.name)) {
    problems.push({
      where,
      problem: `max_lines is read on ${LINE_CAPPED_TOOLS.join(" and ")} only; on ${t.name} it does nothing.`,
      fix: `Remove it, or declare it on ${LINE_CAPPED_TOOLS.join(" or ")}.`,
      fatal: false,
    });
  } else if (toolMaxLines(config, t.name as LineCappedTool) === undefined) {
    problems.push({
      where,
      problem:
        `max_lines = ${JSON.stringify(t.max_lines)} is not a whole number of at least ` +
        `${MIN_MAX_LINES}, so it is ignored and ${t.name} output is not line-capped.`,
      fix: "max_lines = 200",
      fatal: false,
    });
  }
}

// A role holding `task` with no task_allow can delegate to any role, and a
// sub-turn runs with the TARGET role's tools -- so its own `tools` line is
// not the answer to what it can cause. Worth saying out loud, in the same
// spirit as the bash_allow warning: the operator can decide this is fine,
// what they cannot do is notice it unaided.
for (const [roleName, rawRole] of Object.entries(config.roles ?? {})) {
  const def = rawRole as RoleDef;
  const holdsTask = !def?.tools || def.tools.includes("task");
  if (!holdsTask || def?.task_allow !== undefined) continue;
  const reachable = Object.keys(config.roles ?? {}).filter((r) => r !== roleName);
  const writers = reachable.filter((r) => {
    const t = (config.roles[r] as RoleDef)?.tools;
    return !t || t.includes("write") || t.includes("edit") || t.includes("bash");
  });
  if (writers.length === 0) continue;
  problems.push({
    where: `.gnomon/roles.toml [roles.${roleName}]`,
    problem:
      `holds \`task\` with no task_allow, so it may delegate to any role — ` +
      `including ${writers.slice(0, 3).join(", ")}${writers.length > 3 ? ", …" : ""}, ` +
      `which can write. A sub-turn runs with the TARGET role's tools, so this ` +
      `role's own tools list is not the limit of what it can cause.`,
    fix:
      `Name the roles it may delegate to, e.g. task_allow = ["${writers[0]}"]. ` +
      `An empty list forbids delegation entirely.`,
    fatal: false,
  });
}

// A role whose `tools` list names tools not declared in tools.toml (or a
// surface with no tools.toml at all) is silently offered none of them (#274).
{
  const declaredList = Array.isArray(config.tools?.tools) ? config.tools.tools : [];
  const declaredToolNames = new Set(declaredList.map((t) => t.name));
  const hasDir = typeof config.gnomonDir === "string" && config.gnomonDir !== "";
  const noToolsFile = hasDir && !existsSync(join(config.gnomonDir, "tools.toml")) && declaredToolNames.size === 0;
  if (hasDir || declaredToolNames.size > 0) {
    for (const [roleName, rawRole] of Object.entries(config.roles ?? {})) {
      const listed = (rawRole as RoleDef | undefined)?.tools;
      if (!Array.isArray(listed) || listed.length === 0) continue;
      const missing = listed.filter(
        (name) => typeof name === "string" && !name.startsWith("mcp__") && name !== "job" && !declaredToolNames.has(name)
      );
      if (missing.length === 0) continue;
      const offeredAny = listed.some(
        (name) => typeof name === "string" && (name.startsWith("mcp__") || name === "job" || declaredToolNames.has(name))
      );
      problems.push({
        where: `.gnomon/roles.toml [roles.${roleName}] tools`,
        problem:
          `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not declared in tools.toml` +
          (noToolsFile ? " (there is no tools.toml)" : "") +
          (offeredAny ? ", so those tools are not offered to this role." : ", so this role is offered no tools."),
        fix: noToolsFile
          ? "Add .gnomon/tools.toml declaring the tools this role uses (run `gnomon init` in a scratch directory to see the default tools.toml)."
          : `Declare ${missing.join(", ")} as [[tools]] in .gnomon/tools.toml, or remove ${missing.length === 1 ? "it" : "them"} from [roles.${roleName}] tools.`,
        fatal: false,
      });
    }
  }
}

// A granted extra root that is absolute, or that is not there, is worth
// saying out loud. Neither is fatal -- a grant that resolves nowhere simply
// grants nothing, which is the safe direction -- but both mean the surface
// does not say what its author thought it said.
{
  const raw = (config.policy?.sandbox as { extra_roots?: unknown } | undefined)?.extra_roots;
  if (raw !== undefined && !Array.isArray(raw)) {
    problems.push({
      where: ".gnomon/policy.toml [sandbox]",
      problem: "extra_roots is not an array.",
      fix: 'Write it as a list, e.g. extra_roots = ["../sibling-checkout"].',
      fatal: true,
    });
  } else if (Array.isArray(raw)) {
    const root = workRootOf(config);
    for (const entry of raw) {
      if (typeof entry !== "string") continue;
      if (isAbsolute(entry)) {
        problems.push({
          where: ".gnomon/policy.toml [sandbox]",
          problem:
            `extra_roots contains an absolute path (${entry}) — that is ` +
            `machine-scoped configuration, and it grants nothing on any other clone.`,
          fix: "Name it relative to the repository root instead, e.g. \"../sibling-checkout\".",
          fatal: false,
        });
      }
      const abs = isAbsolute(entry) ? resolve(entry) : resolve(root, entry);
      if (!existsSync(abs)) {
        problems.push({
          where: ".gnomon/policy.toml [sandbox]",
          problem: `extra_roots names ${entry}, which does not exist here — it grants nothing.`,
          fix: "Remove it, or check the path relative to the repository root.",
          fatal: false,
        });
      }
    }
  }
}

// [sandbox] reads / read_roots. Read only by exec = "os" (osSandboxPlan); an
// unknown value refuses there rather than falling back, so say so here first.
{
  const sb = (config.policy?.sandbox ?? {}) as { reads?: unknown; read_roots?: unknown; exec?: unknown };
  const where = ".gnomon/policy.toml [sandbox]";
  const reads = sb.reads;
  if (reads !== undefined && !(READS_VALUES as readonly unknown[]).includes(reads)) {
    problems.push({
      where,
      problem:
        `reads = ${JSON.stringify(reads)} is not one of ${READS_VALUES.join(" | ")}. It does not fall back: ` +
        `under exec = "os" bash refuses every command until it is one of them.`,
      fix: 'Use reads = "scoped" to confine reads, or remove the key for "all".',
      fatal: false,
    });
  }
  {
    const g = (config.policy as { guard?: { broker?: unknown; broker_timeout_s?: unknown } } | undefined)?.guard;
    const gw = ".gnomon/policy.toml [guard]";
    if (g?.broker !== undefined && g.broker !== "dashboard" && g.broker !== "terminal") {
      problems.push({
        where: gw,
        problem: `broker = ${JSON.stringify(g.broker)} is not "dashboard" or "terminal", so no broker runs: an ask on a host that cannot ask is still a deny.`,
        fix: 'Use broker = "dashboard" or broker = "terminal", or remove the key.',
        fatal: false,
      });
    }
    const t = g?.broker_timeout_s;
    if (t !== undefined && !(typeof t === "number" && Number.isFinite(t) && t >= 1 && t <= 3600)) {
      problems.push({
        where: gw,
        problem: `broker_timeout_s = ${JSON.stringify(t)} is not a number of seconds from 1 to 3600, so the default (60) applies.`,
        fix: "Write a whole number of seconds, e.g. broker_timeout_s = 60.",
        fatal: false,
      });
    }
  }
  const lb = (sb as { loopback?: unknown }).loopback;
  if (lb !== undefined && !(LOOPBACK_VALUES as readonly unknown[]).includes(lb)) {
    problems.push({
      where,
      problem: `loopback = ${JSON.stringify(lb)} is not one of ${LOOPBACK_VALUES.join(" | ")}. It does not fall back: under exec = "os" bash refuses every command until it is one of them.`,
      fix: 'Use loopback = "deny" to refuse loopback under network = false, or remove the key.',
      fatal: false,
    });
  }
  const anyOs = sb.exec === "os" || Object.values(config.roles ?? {}).some((r) => (r as RoleDef | undefined)?.exec === "os");
  if (reads === "scoped" && !anyOs) {
    problems.push({
      where,
      problem: 'reads = "scoped" narrows reads only under exec = "os", and no role here runs bash that way: it changes nothing.',
      fix: 'Set exec = "os" as well, or remove reads.',
      fatal: false,
    });
  }
  const rr = sb.read_roots;
  if (rr !== undefined && !Array.isArray(rr)) {
    problems.push({
      where,
      problem: "read_roots is not an array, so it grants nothing.",
      fix: 'Write it as a list, e.g. read_roots = ["~/.local/go"].',
      fatal: false,
    });
  } else if (Array.isArray(rr)) {
    if (reads !== "scoped") {
      problems.push({
        where,
        problem: 'read_roots is read only under reads = "scoped"; with reads = "all" every path is readable already.',
        fix: 'Set reads = "scoped", or remove read_roots.',
        fatal: false,
      });
    }
    const root = resolve(config.gnomonDir, "..");
    const home = resolve(homedir());
    for (const entry of rr) {
      if (typeof entry !== "string") continue;
      const abs = expandReadRoot(entry, root);
      if (home === abs || home.startsWith(abs.endsWith(sep) ? abs : abs + sep)) {
        problems.push({
          where,
          problem:
            `read_roots names ${entry}, which contains your home directory and so its credential stores: ` +
            `under reads = "scoped" gnomon-exec refuses every command rather than grant it.`,
          fix: "Name the cache or toolchain directory itself, e.g. \"~/.cache/pip\".",
          fatal: false,
        });
      } else if (!existsSync(abs)) {
        problems.push({
          where,
          problem: `read_roots names ${entry}, which does not exist here — it grants nothing.`,
          fix: "Remove it, or check the path.",
          fatal: false,
        });
      }
    }
  }
}

  for (const [name, raw] of Object.entries(declared)) {
    const where = `.gnomon/config.toml [endpoints.${name}]`;
    // Read as raw TOML: the point is to see the fields EndpointConfig has no
    // home for, which is exactly what the typed view hides.
    const block = (raw ?? {}) as unknown as Record<string, unknown>;

    for (const field of Object.keys(block)) {
      if (SECRET_KEYS.has(field)) {
        problems.push({
          where,
          problem:
            `${field} holds a secret in the surface — and the harness never reads it, ` +
            `so this endpoint sends no Authorization header at all.`,
          fix:
            `Delete the ${field} line, then:  gnomon key set ${name}\n` +
            `      and declare  api_key_env = "<VARIABLE_NAME>"  in its place. ` +
            `Rotate the exposed key: .gnomon/ is hashed and meant to be committed.`,
          fatal: true,
        });
        continue;
      }
      if (!ENDPOINT_KEYS.has(field)) {
        problems.push({
          where,
          problem: `unknown field "${field}" — it is read by nothing.`,
          fix: `Endpoints take: ${[...ENDPOINT_KEYS].join(", ")}. Check the spelling.`,
          fatal: false,
        });
      }
    }

    if (!block.url) {
      problems.push({
        where,
        problem: "no url — nothing can be sent here.",
        fix: `Add url = "https://…/chat/completions" (or an Ollama /api/chat).`,
        fatal: true,
      });
    }

    if (block.num_ctx !== undefined && !(typeof block.num_ctx === "number" && Number.isInteger(block.num_ctx) && block.num_ctx >= 0)) {
      problems.push({
        where,
        problem: `num_ctx = ${JSON.stringify(block.num_ctx)} is not a whole number of tokens, so it is ignored.`,
        fix: "num_ctx = 32768 caps what an Ollama request carries; 0 sends none.",
        fatal: false,
      });
    }
    for (const field of ["max_tokens", "max_context_tokens"]) {
      const v = block[field];
      if (field === "max_context_tokens" && v === AUTO_WINDOW) continue;
      if (v !== undefined && !(typeof v === "number" && Number.isFinite(v) && v >= 0)) {
        problems.push({
          where,
          problem: `${field} = ${JSON.stringify(v)} is not a whole number of tokens, so it is ignored.`,
          fix:
            field === "max_tokens"
              ? "max_tokens = 16384 limits each reply; 0 sends no limit."
              : `max_context_tokens = <the model's window in tokens>, e.g. 131072, or "${AUTO_WINDOW}" to read it from the endpoint.`,
          fatal: false,
        });
      }
    }

    if (block.replay_reasoning !== undefined && typeof block.replay_reasoning !== "boolean") {
      problems.push({
        where,
        problem: `replay_reasoning = ${JSON.stringify(block.replay_reasoning)} is not true or false, so it is ignored.`,
        fix: "replay_reasoning = true sends reasoning_content back on assistant messages; false does not.",
        fatal: false,
      });
    } else if (
      block.replay_reasoning === true &&
      endpointKind({ url: block.url as string | undefined, kind: block.kind as EndpointKind | undefined }) ===
        "ollama"
    ) {
      problems.push({
        where,
        problem: `replay_reasoning = true on an Ollama /api/chat endpoint: that route is never sent reasoning_content, so the line does nothing.`,
        fix: "Delete the line, or use the server's OpenAI route with kind = \"openai\".",
        fatal: false,
      });
    }

    if (block.prompt_cache !== undefined && typeof block.prompt_cache !== "boolean") {
      problems.push({
        where,
        problem: `prompt_cache = ${JSON.stringify(block.prompt_cache)} is not true or false, so it is ignored.`,
        fix: "prompt_cache = false sends no cache_control breakpoints here; true sends them to any OpenAI-shaped endpoint; no line decides by the model id.",
        fatal: false,
      });
    } else if (
      block.prompt_cache === true &&
      endpointKind({ url: block.url as string | undefined, kind: block.kind as EndpointKind | undefined }) ===
        "ollama"
    ) {
      problems.push({
        where,
        problem: `prompt_cache = true on an Ollama /api/chat endpoint: that route is never sent cache_control, so the line does nothing.`,
        fix: "Delete the line, or use the server's OpenAI route with kind = \"openai\".",
        fatal: false,
      });
    }

    if (
      block.steer_role !== undefined &&
      !(typeof block.steer_role === "string" && (STEER_ROLES as readonly string[]).includes(block.steer_role))
    ) {
      problems.push({
        where,
        problem: `steer_role = ${JSON.stringify(block.steer_role)} is not one of ${STEER_ROLES.map((r) => `"${r}"`).join(", ")}, so gnomon's mid-turn messages stay system messages.`,
        fix: 'steer_role = "user" sends them as user messages marked [gnomon]; "system", or no line, keeps them as system messages.',
        fatal: false,
      });
    }

    if (block.session_header !== undefined && !isValidSessionHeader(block.session_header)) {
      problems.push({
        where,
        problem: `session_header = ${JSON.stringify(block.session_header)} is not a valid non-reserved HTTP header name.`,
        fix: 'Use a non-credential RFC 9110 header token such as "session-id" or "x-gateway-session".',
        fatal: true,
      });
    }

    if (block.telemetry_prefixes !== undefined) {
      const ok =
        Array.isArray(block.telemetry_prefixes) &&
        block.telemetry_prefixes.length > 0 &&
        block.telemetry_prefixes.every((p) => isValidTelemetryPrefix(p));
      if (!ok) {
        problems.push({
          where,
          problem: `telemetry_prefixes = ${JSON.stringify(block.telemetry_prefixes)} must be a non-empty list of safe "x-" header prefixes.`,
          fix: 'Write e.g. telemetry_prefixes = ["x-gateway-"] with no credential-like names.',
          fatal: true,
        });
      }
    }

    if (block.proxy !== undefined && typeof block.proxy !== "boolean") {
      problems.push({
        where,
        problem: `proxy = ${JSON.stringify(block.proxy)} is not true or false.`,
        fix: "Set proxy = true when a loopback or private endpoint forwards requests off this machine, or remove the line.",
        fatal: true,
      });
    }

    if (block.release_session !== undefined && typeof block.release_session !== "boolean") {
      problems.push({
        where,
        problem: `release_session = ${JSON.stringify(block.release_session)} is not true or false.`,
        fix: "Set release_session = true to send DELETE /v1/sessions/{id} when a task ends or escalates, or remove the line.",
        fatal: true,
      });
    }

    if (block.stream !== undefined && typeof block.stream !== "boolean") {
      problems.push({
        where,
        problem: `stream = ${JSON.stringify(block.stream)} is not true or false, so it is ignored.`,
        fix: "stream = true streams the reply; false waits for it whole. Absent, [defaults] stream decides.",
        fatal: false,
      });
    } else if (
      block.stream === true &&
      endpointKind({ url: block.url as string | undefined, kind: block.kind as EndpointKind | undefined }) ===
        "ollama"
    ) {
      problems.push({
        where,
        problem:
          `stream = true on an Ollama /api/chat endpoint: that route is always called ` +
          `unstreamed, so the line does nothing.`,
        fix:
          `To stream from Ollama, point a kind = "openai" block at its OpenAI route, ` +
          `http://127.0.0.1:11434/v1/chat/completions. Otherwise delete the line.`,
        fatal: false,
      });
    }

    const kind = block.kind;
    if (kind !== undefined && kind !== "openai" && kind !== "ollama") {
      problems.push({
        where,
        problem: `kind = "${String(kind)}" is not a request shape the harness knows.`,
        fix: 'kind is "openai" or "ollama".',
        fatal: true,
      });
    }

    // No kind, and a URL that does not name one, so the request shape is a
    // guess. A URL that does name one is not reported: the shape follows from
    // a line in the surface (see endpointKind), and warning on every start
    // about a correct inference would teach people to skip the warnings.
    if (kind === undefined && typeof block.url === "string" && block.url && !kindFromUrl(block.url)) {
      problems.push({
        where,
        problem:
          `no kind, and the url does not name a request shape, so requests go out as ` +
          `kind = "${endpointKind({ url: block.url })}".`,
        fix:
          `Add kind = "openai" for a server that answers at …/chat/completions, ` +
          `or kind = "ollama" for Ollama's own …/api/chat.`,
        fatal: false,
      });
    }
  }

  const known = new Set(listEndpoints(config));
  for (const [role, def] of Object.entries(config.roles ?? {})) {
    const targets: Array<[string, string | undefined, string | undefined]> = [
      [`[roles.${role}]`, def?.endpoint, def?.model],
      [`[roles.${role}.fallback]`, def?.fallback?.endpoint, def?.fallback?.model],
      [`[roles.${role}.escalate]`, def?.escalate?.endpoint, def?.escalate?.model],
    ];

    if (def?.escalate) {
      const where = `.gnomon/roles.toml [roles.${role}.escalate]`;
      const on = def.escalate.on;
      const unknown = (Array.isArray(on) ? on : []).filter(
        (t) => !(ESCALATE_TRIGGERS as readonly string[]).includes(String(t))
      );
      if (on !== undefined && !Array.isArray(on)) {
        problems.push({
          where,
          problem: `on must be a list of triggers.`,
          fix: `on = ["stall", "step_wall"] — any of ${ESCALATE_TRIGGERS.join(", ")}.`,
          fatal: true,
        });
      } else if (unknown.length > 0) {
        problems.push({
          where,
          problem: `on names ${unknown.map((t) => `"${t}"`).join(", ")}, which ${unknown.length === 1 ? "is" : "are"} not a trigger.`,
          fix: `Triggers: ${ESCALATE_TRIGGERS.join(", ")}.`,
          fatal: true,
        });
      } else if (!on || on.length === 0) {
        problems.push({
          where,
          problem: `declares an escalation model but no trigger, so it never fires.`,
          fix: `Add on = [...] with any of ${ESCALATE_TRIGGERS.join(", ")}, or remove the block.`,
          fatal: false,
        });
      }
      const e = def.escalate as EscalateDef;
      if (e.carry !== undefined && !(ESCALATE_CARRY as readonly string[]).includes(String(e.carry))) {
        problems.push({
          where,
          problem: `carry = "${String(e.carry)}" is not one of ${ESCALATE_CARRY.join(", ")}.`,
          fix: `carry = "conversation" (default) or "handover".`,
          fatal: true,
        });
      }
      for (const k of ["stuck_failures", "stuck_steps", "max_handoffs", "max_legs", "queue_depth_threshold"] as const) {
        const v = e[k];
        if (v !== undefined && !(typeof v === "number" && Number.isInteger(v) && v >= 1)) {
          problems.push({ where, problem: `${k} must be a whole number of at least 1.`, fix: `${k} = ${ESCALATE_DEFAULTS[k]}`, fatal: true });
        }
      }
      if (e.queue_ms_threshold !== undefined && !(typeof e.queue_ms_threshold === "number" && Number.isFinite(e.queue_ms_threshold) && e.queue_ms_threshold > 0)) {
        problems.push({ where, problem: `queue_ms_threshold must be a positive number (milliseconds).`, fix: `queue_ms_threshold = 2000`, fatal: true });
      }
      if (e.queue_burst_max !== undefined && !(typeof e.queue_burst_max === "number" && Number.isInteger(e.queue_burst_max) && e.queue_burst_max >= 0)) {
        problems.push({ where, problem: `queue_burst_max must be a whole number of at least 0.`, fix: `queue_burst_max = 2`, fatal: true });
      }
      if (e.max_steps_after !== undefined && !(typeof e.max_steps_after === "number" && Number.isInteger(e.max_steps_after) && e.max_steps_after >= 1)) {
        problems.push({ where, problem: `max_steps_after must be a whole number of at least 1.`, fix: `max_steps_after = 64`, fatal: true });
      }
      if (e.deadline_share !== undefined && !(typeof e.deadline_share === "number" && e.deadline_share > 0 && e.deadline_share < 1)) {
        problems.push({ where, problem: `deadline_share must be a number between 0 and 1.`, fix: `deadline_share = 0.5`, fatal: true });
      }
      if (!def.escalate.model) {
        problems.push({
          where,
          problem: `has no model.`,
          fix: `Add model = "<id the escalation endpoint serves>".`,
          fatal: true,
        });
      }
    }

    for (const [block, endpoint, model] of targets) {
      if (endpoint === undefined && model === undefined) continue;
      const where = `.gnomon/roles.toml ${block}`;

      if (endpoint !== undefined && !known.has(endpoint)) {
        problems.push({
          where,
          problem: `endpoint = "${endpoint}" is not declared.`,
          fix: `Declared: ${[...known].sort().join(", ")}. Add [endpoints.${endpoint}] or point this at one of those.`,
          fatal: true,
        });
        continue;
      }

      // An Ollama tag on a cloud endpoint, or the reverse. Not conclusive —
      // only the endpoint's own model list is — but it is the mistake that
      // gets made, and it costs nothing to say so before the turn that fails.
      if (!model || endpoint === undefined) continue;
      const url = declared[endpoint]?.url ?? BUILTIN_ENDPOINTS[endpoint]?.url;
      if (!url) continue;
      const local = isLocalEndpoint(url);
      const looksLocal = /:\d|:[a-z0-9._-]*(b|q\d)/i.test(model) && model.includes(":");
      if (!local && looksLocal) {
        problems.push({
          where,
          problem: `model = "${model}" is an Ollama-style tag, but "${endpoint}" is a cloud endpoint.`,
          fix: `Run /models to see what "${endpoint}" actually serves.`,
          fatal: false,
        });
      }
    }
  }

  // ── [context] digest = true on a local lane with undeclared steer_role ───
  //
  // Dropped-step digests are emitted as mid-conversation system messages.
  // Local chat templates such as llama.cpp serving Qwen3.6 silently drop
  // mid-conversation `role: "system"` messages on HTTP 200 (never triggering
  // steerRoleAdapted): E-CONTEXT (2026-11-29) measured 0/24 vs 0/24 solves
  // under default steer_role = "system" and 16/16 vs 0/16 under
  // steer_role = "user". An explicit `steer_role = "system"` is left alone.
  const digestEnabled = resolveDigest(config);
  const legLedgerEnabled = resolveLegLedger(config);
  if (digestEnabled || legLedgerEnabled) {
    const localImplicit = new Set<string>();
    for (const def of Object.values(config.roles ?? {})) {
      const eps = [
        def?.endpoint ?? (def?.model ? "local" : undefined),
        def?.fallback?.endpoint,
        def?.escalate?.endpoint,
      ];
      for (const ep of eps) {
        if (!ep) continue;
        const block = declared[ep];
        if (block?.steer_role !== undefined) continue;
        const url = block?.url ?? BUILTIN_ENDPOINTS[ep]?.url;
        if (url && isLocalEndpoint(url)) localImplicit.add(ep);
      }
    }
    const list = [...localImplicit].sort();
    if (list.length > 0) {
      if (digestEnabled) {
        problems.push({
          where: ".gnomon/config.toml [context] digest",
          problem:
            `digest = true, but local endpoint${list.length === 1 ? "" : "s"} ${list.join(", ")} ` +
            `leave${list.length === 1 ? "s" : ""} steer_role undeclared (default "system"): ` +
            `local chat templates such as llama.cpp/Qwen3 silently drop mid-conversation system messages ` +
            `on HTTP 200, making [gnomon context digest] invisible to the model.`,
          fix:
            `Declare steer_role = "user" under [endpoints.${list[0]}] so dropped-step digests are ` +
            `sent as user messages (or steer_role = "system" if you verified your template keeps them).`,
          fatal: false,
        });
      } else {
        problems.push({
          where: ".gnomon/config.toml [context] leg_ledger",
          problem:
            `leg_ledger = true, but local endpoint${list.length === 1 ? "" : "s"} ${list.join(", ")} ` +
            `leave${list.length === 1 ? "s" : ""} steer_role undeclared (default "system"): ` +
            `local chat templates such as llama.cpp/Qwen3 silently drop mid-conversation system messages ` +
            `on HTTP 200, making [gnomon leg ledger] invisible to the model.`,
          fix:
            `Declare steer_role = "user" under [endpoints.${list[0]}] so leg ledgers are ` +
            `sent as user messages (or steer_role = "system" if you verified your template keeps them).`,
          fatal: false,
        });
      }
    }
  }

  // ── exec = "docker" on the default image (#208) ──────────────────────────
  //
  // The container contains; it does not carry the project. debian:stable-slim
  // has no git, no curl and no language toolchain, so under it a project's own
  // commands exit 127 (a toolchain probe went 0/3 in the 2026-11-20 shadow
  // test), and nothing said an image has to be declared until they failed. A
  // declared image is the operator's choice and is left alone.
  {
    const sandboxImage = (config.policy?.sandbox as { image?: unknown } | undefined)?.image;
    const holdsBash = (tools: unknown): boolean => {
      if (Array.isArray(tools)) return tools.includes("bash");
      try {
        return isToolEnabled(config, "bash");
      } catch {
        return false; // a hand-built config with no tools
      }
    };
    const onDefault = Object.keys(config.roles ?? {})
      .sort()
      .filter((r) => {
        const def = (config.roles[r] ?? {}) as RoleDef;
        if (!holdsBash(def.tools)) return false;
        if (typeof def.image === "string" && def.image) return false;
        if (typeof sandboxImage === "string" && sandboxImage) return false;
        return resolveExec(config, r).mode === "docker";
      });
    if (onDefault.length > 0) {
      problems.push({
        where: ".gnomon/policy.toml [sandbox] image",
        problem:
          `${onDefault.join(", ")} run${onDefault.length === 1 ? "s" : ""} bash under exec = "docker" in the default image, ` +
          `${DEFAULT_SANDBOX_IMAGE}, which has no git, no curl and no language toolchain: a command that needs one ` +
          `exits 127. The container contains; it does not carry this project's tools.`,
        fix:
          `Declare an image that carries them: [sandbox] image = "<image>" in .gnomon/policy.toml ` +
          `(e.g. "node:22-bookworm", "python:3.12"), or image = "<image>" per role in roles.toml.`,
        fatal: false,
      });
    }
  }

  // ── Control characters in the surface TOML (#206) ────────────────────────
  //
  // TOML 1.0 refuses a control character other than tab anywhere in a file.
  // parseToml reads one verbatim, and it renders as nothing: a bash_allow
  // entry '^septacore check<BS>', written by a generator that meant "\b",
  // loaded and could never match. A warning rather than a refusal, as an
  // unknown escape is accepted (CONTRACTS.md §5.4): refusing would stop a
  // surface that loads today from loading at all over one entry.
  if (typeof config.gnomonDir === "string" && config.gnomonDir) {
    const files = ["config.toml", "roles.toml", "tools.toml", "policy.toml"];
    try {
      const prof = join(config.gnomonDir, "profiles");
      if (existsSync(prof)) {
        files.push(...readdirSync(prof).filter((f) => f.endsWith(".toml")).sort().map((f) => `profiles/${f}`));
      }
    } catch {
      // an unreadable profiles/ fails loadConfig, which says so
    }
    const NAMES: Record<number, string> = { 0x00: "NUL", 0x08: "backspace", 0x0b: "vertical tab", 0x0c: "form feed", 0x0d: "CR", 0x1b: "ESC", 0x7f: "DEL" };
    for (const file of files) {
      let text: string;
      try {
        text = readFileSync(join(config.gnomonDir, file), "utf-8");
      } catch {
        continue;
      }
      for (const c of tomlControlCharacters(text)) {
        const name = NAMES[c.code];
        problems.push({
          where: `.gnomon/${file} line ${c.line}${c.table ? ` [${c.table}]` : ""}${c.key ? ` ${c.key}` : ""}`,
          problem:
            `a control character (U+${c.code.toString(16).toUpperCase().padStart(4, "0")}${name ? `, ${name}` : ""}) ` +
            `at column ${c.column}. TOML 1.0 refuses the file; gnomon reads the byte verbatim, and it renders ` +
            `as nothing, so the line looks correct in a terminal and in a diff` +
            (c.key ? ` while the value holds a byte nobody sees: a pattern with one in it matches nothing.` : "."),
          fix:
            `Remove the byte. If a regex word boundary was meant, write \\b in a literal string ('^x\\b') ` +
            `or \\\\b in a basic one ("^x\\\\b"). To find it:  grep -nP '[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]' .gnomon/${file}`,
          fatal: false,
        });
      }
    }
  }

  // ── Skills ───────────────────────────────────────────────────────────────
  //
  // A skill file is surface: it is hashed, and its body goes into the system
  // prompt. Three ways it can be inert or hostile, none of which said anything
  // before this:
  //
  //   1. `match` will not compile. selectSkills does
  //      `try { new RegExp(s.match, "i") } catch { return false }` -- so the
  //      skill silently applies to NOTHING, forever, and the surface reads as
  //      though the note is in force. The catch is right (one bad note must not
  //      break every turn) and silent is wrong.
  //   2. A control character. It renders as nothing in a terminal, so
  //      `gnomon skill list` and a diff both show a file that looks correct,
  //      while an ESC sequence in the body can repaint the operator's screen
  //      and any C0 byte reaches the model as prompt text. It hashes like any
  //      other byte, so the surface hash moves and the visible file does not.
  //   3. `roles` naming a role this surface does not declare. selectSkills
  //      filters on `s.roles.includes(role)`, so one typo -- "implementer" for
  //      "implementor" -- makes the note apply to nothing. Same silence as (1),
  //      one letter earlier.
  //
  // Warnings, not refusals: a dead skill costs knowledge, not safety.
  //
  // Guarded on gnomonDir because auditSurface is also called on hand-built
  // config objects that never loaded a directory (config.test.ts does this
  // throughout), and join(undefined, "skills") throws.
  if (typeof config.gnomonDir === "string" && config.gnomonDir) {
    const roleNames = new Set(Object.keys(config.roles ?? {}));
    let skills: ReturnType<typeof loadSkills> = [];
    try {
      skills = loadSkills(config);
    } catch (e) {
      problems.push({
        where: ".gnomon/skills/",
        problem: `the skills directory could not be read: ${(e as Error).message}`,
        fix: "Fix or remove the unreadable file. Until then no skill loads at all.",
        fatal: false,
      });
    }
    for (const skill of skills) {
      const where = `.gnomon/skills/${skill.id}.md`;

      if (skill.match !== undefined) {
        try {
          new RegExp(skill.match, "i");
        } catch (e) {
          problems.push({
            where,
            problem:
              `match = ${JSON.stringify(skill.match)} is not a valid regular expression: ` +
              `${(e as Error).message}. selectSkills catches this and returns false, so ` +
              `the skill applies to nothing — on every turn, silently.`,
            fix:
              `Fix the pattern, or delete the \`match\` line entirely: a skill with no ` +
              `match always applies, which is what a broken one was probably meant to do.`,
            fatal: false,
          });
        }
      }

      // C0 and C1 controls, minus the three that are legitimate text.
      // eslint-disable-next-line no-control-regex
      const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
      for (const [field, text] of [
        ["name", skill.name],
        ["description", skill.description],
        ["match", skill.match],
        ["body", skill.body],
      ] as const) {
        if (typeof text !== "string") continue;
        const at = text.search(CONTROL);
        if (at < 0) continue;
        const code = text.charCodeAt(at);
        problems.push({
          where,
          problem:
            `${field} holds a control character (U+${code.toString(16).toUpperCase().padStart(4, "0")}` +
            `${code === 0x1b ? ", ESC" : ""}) at offset ${at}. It renders as nothing, so the ` +
            `file looks correct in a terminal and in a diff while the surface hash has ` +
            `moved` +
            (field === "body"
              ? ` — and the body goes into the system prompt verbatim.`
              : `.`),
          fix:
            `Remove the byte. To find it:  grep -nP '[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]' ` +
            `.gnomon/skills/${skill.id}.md`,
          fatal: false,
        });
        break; // one report per skill is enough to send someone to the file
      }

      for (const role of skill.roles ?? []) {
        if (roleNames.has(role)) continue;
        const near = [...roleNames]
          .map((r) => [r, editDistance(role, r)] as const)
          .filter(([, d]) => d <= 3)
          .sort((a, b) => a[1] - b[1])[0]?.[0];
        problems.push({
          where,
          problem:
            `roles names "${role}", which is not a role in this surface — selectSkills ` +
            `filters on that list, so this skill reaches nothing under that name` +
            (near ? `. Did you mean "${near}"?` : "."),
          fix:
            `Declared roles: ${[...roleNames].sort().join(", ") || "(none)"}. ` +
            `Remove \`roles\` entirely to apply the skill to every role.`,
          fatal: false,
        });
      }
    }
  }

  problems.push(...auditGovernance(config));
  problems.push(...auditResidency(config));
  problems.push(...auditBrowserAndComputerUse(config));

  return problems;
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

/** Resolve `[browser]` from `policy.toml`; returns undefined when absent. */
export function resolveBrowserPolicy(config: GnomonConfig): BrowserPolicy | undefined {
  const raw = config.policy?.browser as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const out: BrowserPolicy = { enabled: raw.enabled === true };
  if (typeof raw.mode === "string" && (BROWSER_MODES as readonly string[]).includes(raw.mode)) {
    out.mode = raw.mode as BrowserMode;
  }
  if (typeof raw.approval === "string" && (BROWSER_APPROVALS as readonly string[]).includes(raw.approval)) {
    out.approval = raw.approval as BrowserApproval;
  }
  if (isStringArray(raw.allow_origins)) out.allowOrigins = raw.allow_origins;
  if (isStringArray(raw.deny_origins)) out.denyOrigins = raw.deny_origins;
  if (isStringArray(raw.allow_actions)) {
    out.allowActions = raw.allow_actions.filter((a): a is BrowserAction =>
      (BROWSER_ACTIONS as readonly string[]).includes(a)
    );
  }
  if (isPositiveInt(raw.max_actions_per_turn)) out.maxActionsPerTurn = raw.max_actions_per_turn;
  if (typeof raw.max_vision_frames === "number" && Number.isInteger(raw.max_vision_frames) && raw.max_vision_frames >= 0) {
    out.maxVisionFrames = raw.max_vision_frames;
  }
  if (typeof raw.require_observation_binding === "boolean") {
    out.requireObservationBinding = raw.require_observation_binding;
  }
  if (typeof raw.taint_isolation === "string" && (TAINT_ISOLATION_MODES as readonly string[]).includes(raw.taint_isolation)) {
    out.taintIsolation = raw.taint_isolation as TaintIsolationMode;
  }
  return out;
}

/** Resolve `[computer_use]` from `policy.toml`; returns undefined when absent. */
export function resolveComputerUsePolicy(config: GnomonConfig): ComputerUsePolicy | undefined {
  const raw = config.policy?.computer_use as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const out: ComputerUsePolicy = { enabled: raw.enabled === true };
  if (typeof raw.approval === "string" && (BROWSER_APPROVALS as readonly string[]).includes(raw.approval)) {
    out.approval = raw.approval as "always" | "on_input" | "never";
  }
  if (isPositiveInt(raw.bounds_width) && isPositiveInt(raw.bounds_height)) {
    out.bounds = { width: raw.bounds_width, height: raw.bounds_height };
  }
  if (isStringArray(raw.allow_apps)) out.allowApps = raw.allow_apps;
  if (isStringArray(raw.deny_apps)) out.denyApps = raw.deny_apps;
  if (isPositiveInt(raw.max_actions_per_turn)) out.maxActionsPerTurn = raw.max_actions_per_turn;
  if (typeof raw.require_observation_binding === "boolean") {
    out.requireObservationBinding = raw.require_observation_binding;
  }
  return out;
}

function auditBrowserAndComputerUse(config: GnomonConfig): SurfaceProblem[] {
  const problems: SurfaceProblem[] = [];
  const browser = config.policy?.browser as Record<string, unknown> | undefined;
  if (browser !== undefined) {
    const where = ".gnomon/policy.toml [browser]";
    if (!browser || typeof browser !== "object" || Array.isArray(browser)) {
      problems.push({ where, problem: "[browser] must be a table.", fix: "Write [browser] keys one per line.", fatal: true });
    } else {
      if (browser.mode !== undefined && (typeof browser.mode !== "string" || !(BROWSER_MODES as readonly string[]).includes(browser.mode))) {
        problems.push({
          where,
          problem: `mode = ${JSON.stringify(browser.mode)} is not valid (${BROWSER_MODES.join(" | ")}).`,
          fix: `Use one of: ${BROWSER_MODES.join(", ")}.`,
          fatal: true,
        });
      }
      if (browser.approval !== undefined && (typeof browser.approval !== "string" || !(BROWSER_APPROVALS as readonly string[]).includes(browser.approval))) {
        problems.push({
          where,
          problem: `approval = ${JSON.stringify(browser.approval)} is not valid (${BROWSER_APPROVALS.join(" | ")}).`,
          fix: `Use one of: ${BROWSER_APPROVALS.join(", ")}.`,
          fatal: true,
        });
      }
      if (browser.taint_isolation !== undefined && (typeof browser.taint_isolation !== "string" || !(TAINT_ISOLATION_MODES as readonly string[]).includes(browser.taint_isolation))) {
        problems.push({
          where,
          problem: `taint_isolation = ${JSON.stringify(browser.taint_isolation)} is not valid (${TAINT_ISOLATION_MODES.join(" | ")}).`,
          fix: `Use one of: ${TAINT_ISOLATION_MODES.join(", ")}.`,
          fatal: true,
        });
      }
      for (const k of ["allow_origins", "deny_origins", "allow_actions"] as const) {
        if (browser[k] !== undefined && !isStringArray(browser[k])) {
          problems.push({ where, problem: `${k} must be an array of strings.`, fix: `Write ${k} = ["..."].`, fatal: true });
        }
      }
      if (isStringArray(browser.allow_actions)) {
        for (const a of browser.allow_actions) {
          if (!(BROWSER_ACTIONS as readonly string[]).includes(a)) {
            problems.push({
              where,
              problem: `allow_actions entry ${JSON.stringify(a)} is not a known browser action.`,
              fix: `Valid actions: ${BROWSER_ACTIONS.join(", ")}.`,
              fatal: true,
            });
          }
        }
      }
      if (browser.max_actions_per_turn !== undefined && !isPositiveInt(browser.max_actions_per_turn)) {
        problems.push({ where, problem: "max_actions_per_turn must be a positive integer.", fix: "Set e.g. max_actions_per_turn = 30.", fatal: true });
      }
      if (
        browser.max_vision_frames !== undefined &&
        (typeof browser.max_vision_frames !== "number" || !Number.isInteger(browser.max_vision_frames) || browser.max_vision_frames < 0)
      ) {
        problems.push({ where, problem: "max_vision_frames must be a non-negative integer.", fix: "Set e.g. max_vision_frames = 2.", fatal: true });
      }
    }
  }

  const cu = config.policy?.computer_use as Record<string, unknown> | undefined;
  if (cu !== undefined) {
    const where = ".gnomon/policy.toml [computer_use]";
    if (!cu || typeof cu !== "object" || Array.isArray(cu)) {
      problems.push({ where, problem: "[computer_use] must be a table.", fix: "Write [computer_use] keys one per line.", fatal: true });
    } else {
      if (cu.approval !== undefined && (typeof cu.approval !== "string" || !(BROWSER_APPROVALS as readonly string[]).includes(cu.approval))) {
        problems.push({
          where,
          problem: `approval = ${JSON.stringify(cu.approval)} is not valid (${BROWSER_APPROVALS.join(" | ")}).`,
          fix: `Use one of: ${BROWSER_APPROVALS.join(", ")}.`,
          fatal: true,
        });
      }
      for (const k of ["bounds_width", "bounds_height", "max_actions_per_turn"] as const) {
        if (cu[k] !== undefined && !isPositiveInt(cu[k])) {
          problems.push({ where, problem: `${k} must be a positive integer.`, fix: `Set ${k} to a positive integer.`, fatal: true });
        }
      }
      for (const k of ["allow_apps", "deny_apps"] as const) {
        if (cu[k] !== undefined && !isStringArray(cu[k])) {
          problems.push({ where, problem: `${k} must be an array of strings.`, fix: `Write ${k} = ["..."].`, fatal: true });
        }
      }
    }
  }

  const browserEnabled = browser && typeof browser === "object" && browser.enabled === true;
  const cuEnabled = cu && typeof cu === "object" && cu.enabled === true;
  for (const [name, def] of Object.entries(config.tools?.mcp_servers ?? {})) {
    if (def.kind === "browser" && !browserEnabled) {
      problems.push({
        where: `.gnomon/tools.toml [mcp_servers.${name}]`,
        problem: `kind = "browser" is declared, but [browser] enabled = true is not set in policy.toml; all calls will fail closed.`,
        fix: `Add [browser] enabled = true with allow_origins in .gnomon/policy.toml.`,
        fatal: false,
      });
    }
    if (def.kind === "computer_use" && !cuEnabled) {
      problems.push({
        where: `.gnomon/tools.toml [mcp_servers.${name}]`,
        problem: `kind = "computer_use" is declared, but [computer_use] enabled = true is not set in policy.toml; all calls will fail closed.`,
        fix: `Add [computer_use] enabled = true in .gnomon/policy.toml.`,
        fatal: false,
      });
    }
  }

  return problems;
}

/**
 * `[compliance] allowed_regions` and each endpoint's `region`.
 *
 *  - allowed_regions that is not a list of non-empty strings: FATAL. A rule
 *    that silently admitted something other than it reads is worse than no
 *    rule (resolveAllowedRegions would drop the bad entries).
 *  - a `region` that is not a non-empty string: FATAL, for the same reason.
 *  - with the rule declared, each role whose primary endpoint it refuses:
 *    warned here, refused when the role runs (resolveEndpoint); each fallback
 *    or escalation it closed: warned (applyResidency dropped it).
 *  - a `region` with no rule: nothing. It is a declaration the data-flow
 *    register reports, and it admits nothing on its own.
 */
function auditResidency(config: GnomonConfig): SurfaceProblem[] {
  const problems: SurfaceProblem[] = [];
  const raw = (config.policy as Record<string, any> | undefined)?.compliance?.allowed_regions;
  if (raw !== undefined && (!Array.isArray(raw) || raw.some((x) => typeof x !== "string" || x.trim() === ""))) {
    problems.push({
      where: ".gnomon/policy.toml [compliance]",
      problem: `allowed_regions must be a list of region names, like ["eu"]; this one would not read as written.`,
      fix: `allowed_regions = ["eu"] (any labels your endpoints' region keys use).`,
      fatal: true,
    });
  }
  for (const [name, ep] of Object.entries((config.config?.endpoints ?? {}) as unknown as Record<string, Record<string, unknown>>)) {
    if (!ep || !("region" in ep)) continue;
    if (typeof ep.region !== "string" || ep.region.trim() === "") {
      problems.push({
        where: `.gnomon/config.toml [endpoints.${name}]`,
        problem: `region must be a non-empty string, like "eu".`,
        fix: `region = "<where this provider processes requests>"`,
        fatal: true,
      });
    }
  }
  if (!config.residency) return problems;
  for (const role of Object.keys(config.roles ?? {})) {
    const name = config.roles[role]?.endpoint ?? DEFAULT_ENDPOINT;
    try {
      resolveEndpoint(config, name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("[compliance] allowed_regions")) continue;
      problems.push({
        where: `.gnomon/roles.toml [roles.${role}]`,
        problem: `${msg.split(". Declare")[0]}. The ${role} role will refuse to run.`,
        fix: `Declare region on [endpoints.${name}], or route ${role} to an endpoint the rule admits.`,
        fatal: false,
      });
    }
  }
  if (config.residency.shadow_closed) {
    problems.push({
      where: ".gnomon/config.toml [shadow]",
      problem: `[shadow] posts to ${config.residency.shadow_closed}, which declares no region; [compliance] allowed_regions switches it off.`,
      fix: "Point [shadow] url at this machine, or remove the block.",
      fatal: false,
    });
  }
  for (const c of config.residency.closed) {
    problems.push({
      where: `.gnomon/roles.toml [roles.${c.role}.${c.side}]`,
      problem:
        `the ${c.side} to ${c.destination}${c.region ? ` (region "${c.region}")` : " (no region declared)"} is closed by ` +
        `[compliance] allowed_regions; ${c.role} runs without it.`,
      fix: `Declare an admitted region on the endpoint it names, or remove the ${c.side}.`,
      fatal: false,
    });
  }
  return problems;
}

/**
 * `[governance]` and each role's `governance` (governance.ts).
 *
 *  - a level outside the enumeration, or a block of the wrong shape: FATAL.
 *    A misspelt `prevnt` must not read as "nothing declared", which would be
 *    prevent today and something else the day the default moves.
 *  - an unknown key in a role's table: warned with did-you-mean (the
 *    repository's block is warned through BLOCK_KEYS).
 *  - `rules` below its floor: warned; the floor holds and the record says so.
 *  - `enforce`: warned that in this build it decides as prevent; the proof it
 *    adds arrives with the later shared-governance PRs.
 *  - observe/advise with `[audit] enabled` off: warned; gnomon's own session
 *    keeps no trail of what was recorded and not applied (`gnomon guard`
 *    writes its trail under [governance] regardless).
 *  - `[governance.paths]`: a list that is not a list of strings is FATAL (it
 *    would read as the default list); an unknown key is warned.
 */
function auditGovernance(config: GnomonConfig): SurfaceProblem[] {
  const problems: SurfaceProblem[] = [];
  const paths = (config.policy as { governance?: { paths?: unknown } } | undefined)?.governance?.paths;
  if (paths !== undefined) {
    const where = ".gnomon/policy.toml [governance.paths]";
    try {
      readGovernancePaths(where, paths);
      for (const key of Object.keys(paths as Record<string, unknown>)) {
        if ((GOVERNANCE_PATH_KEYS as readonly string[]).includes(key)) continue;
        const near = GOVERNANCE_PATH_KEYS.map((k) => [k, editDistance(key, k)] as const)
          .filter(([, d]) => d <= 2)
          .sort((a, b) => a[1] - b[1])[0]?.[0];
        problems.push({
          where,
          problem: `${key} is not a path list [governance.paths] reads; it does nothing` + (near ? `. Did you mean "${near}"?` : "."),
          fix: `[governance.paths] reads: ${GOVERNANCE_PATH_KEYS.join(", ")}.`,
          fatal: false,
        });
      }
    } catch (err) {
      problems.push({
        where,
        problem: err instanceof GovernanceError ? err.message : String(err),
        fix: `Write each as a list of path patterns, e.g. secrets = [".env", "~/.aws/**"]; an empty list protects nothing.`,
        fatal: true,
      });
    }
  }
  const tables: Array<{ where: string; raw: unknown; role: boolean }> = [
    { where: ".gnomon/policy.toml [governance]", raw: (config.policy as { governance?: unknown } | undefined)?.governance, role: false },
    ...Object.entries(config.roles ?? {}).map(([name, def]) => ({
      where: `.gnomon/roles.toml [roles.${name}.governance]`,
      raw: (def as RoleDef | undefined)?.governance,
      role: true,
    })),
  ];
  const declared: string[] = [];
  for (const t of tables) {
    if (t.raw === undefined) continue;
    let layer;
    try {
      layer = readGovernanceLayer("audit", t.where, t.raw);
    } catch (err) {
      problems.push({
        where: t.where,
        problem: err instanceof GovernanceError ? err.message : String(err),
        fix:
          `Use one of ${GOVERNANCE_LEVELS.join(", ")} for \`level\` and for each family ` +
          `(${GOVERNANCE_FAMILIES.join(", ")}).`,
        fatal: true,
      });
      continue;
    }
    if (!layer) continue;
    declared.push(...[layer.level, ...Object.values(layer.families)].filter((l): l is NonNullable<typeof l> => !!l));
    if (t.role) {
      for (const key of Object.keys(t.raw as Record<string, unknown>)) {
        if ((GOVERNANCE_KEYS as readonly string[]).includes(key)) continue;
        const near = GOVERNANCE_KEYS.map((k) => [k, editDistance(key, k)] as const)
          .filter(([, d]) => d <= 2)
          .sort((a, b) => a[1] - b[1])[0]?.[0];
        problems.push({
          where: t.where,
          problem: `${key} is not a governance key; it does nothing` + (near ? `. Did you mean "${near}"?` : "."),
          fix: `governance reads: ${GOVERNANCE_KEYS.join(", ")}.`,
          fatal: false,
        });
      }
    }
    for (const [family, floor] of Object.entries(LEVEL_FLOOR)) {
      const said = layer.families[family as keyof typeof layer.families];
      if (said && floor && GOVERNANCE_LEVELS.indexOf(said) < GOVERNANCE_LEVELS.indexOf(floor)) {
        problems.push({
          where: t.where,
          problem:
            `${family} has a floor of ${floor}; ${said} is ignored. An agent that may rewrite ` +
            `the rules, the records or the git hooks can remove the record ${said} promises.`,
          fix: `Drop ${family} = "${said}", or declare ${floor} or enforce.`,
          fatal: false,
        });
      }
    }
  }
  if (declared.includes("enforce")) {
    problems.push({
      where: ".gnomon [governance]",
      problem:
        `enforce is declared. In this build it decides exactly as prevent; what it adds (containment, ` +
        `check failures, recorded answers to asks) arrives with the later shared-governance changes.`,
      fix: `Nothing to change: enforce is never weaker than prevent. Read docs/CONTRACTS.md §36 for what it does today.`,
      fatal: false,
    });
  }
  const audit = (config.config as { audit?: { enabled?: unknown } }).audit;
  if (declared.some((l) => l === "observe" || l === "advise") && audit?.enabled !== true) {
    problems.push({
      where: ".gnomon [governance]",
      problem:
        `observe or advise is declared and [audit] enabled is not true: gnomon's own sessions keep no ` +
        `trail of the verdicts they record and do not apply (gnomon guard writes its trail regardless).`,
      fix: `Set [audit] enabled = true in .gnomon/config.toml.`,
      fatal: false,
    });
  }
  return problems;
}

/**
 * Ask an endpoint whether a key is accepted for *inference*.
 *
 * A model list is not the test. opencode.ai serves /v1/models to an unset
 * key, a wrong key and no key at all — 200 every time — so a listing that
 * worked was read as a key that worked, and the first honest signal was a 401
 * several turns into a session. The smallest possible completion is the only
 * thing that answers the question actually being asked.
 */
/**
 * How long one auth probe may take.
 *
 * ONE number, because the answer must not depend on which command asked. It
 * was three — 15s in the loop's `/endpoints`, 20s in `gnomon endpoint list`,
 * 30s in `gnomon endpoint test` — against a cold local model that takes longer
 * than the smallest of them. Measured 2026-09-07 on this machine, first call
 * after `keep_alive: 0`, ollama serving qwen3.6:35b (the model `gnomon init`
 * itself selects here): 17.7s, 23.9s. So the same healthy endpoint reported
 *
 *     gnomon endpoint test local   ✓ answered a real completion
 *     /endpoints                   ✗ The operation was aborted due to timeout
 *
 * in the same minute, and `/endpoints` was a coin-flip run to run.
 *
 * A cold model load is the slowest thing this probe legitimately waits on, so
 * the budget is set above it rather than at it. An endpoint that is actually
 * unreachable fails on connect, long before this.
 */
export const PROBE_TIMEOUT_MS = 45000;

function endpointAuthFields(endpoint: EndpointConfig | undefined): {
  apiKeyCmd?: string;
  apiKeyRefreshCmd?: string;
  apiKeyCmdTimeoutMs?: number;
  authHeader?: string;
  authScheme?: "bearer" | "raw" | "aws-sigv4";
  awsRegion?: string;
  awsService?: string;
} {
  if (!endpoint) return {};
  return {
    ...(endpoint.api_key_cmd ? { apiKeyCmd: endpoint.api_key_cmd } : {}),
    ...(endpoint.api_key_refresh_cmd ? { apiKeyRefreshCmd: endpoint.api_key_refresh_cmd } : {}),
    ...(typeof endpoint.api_key_cmd_timeout_ms === "number" && Number.isFinite(endpoint.api_key_cmd_timeout_ms)
      ? { apiKeyCmdTimeoutMs: Math.min(60_000, Math.max(1_000, Math.round(endpoint.api_key_cmd_timeout_ms))) }
      : {}),
    ...(endpoint.auth_header ? { authHeader: endpoint.auth_header } : {}),
    ...(endpoint.auth_scheme ? { authScheme: endpoint.auth_scheme } : {}),
    ...(endpoint.aws_region ? { awsRegion: endpoint.aws_region } : {}),
    ...(endpoint.aws_service ? { awsService: endpoint.aws_service } : {}),
  };
}

export async function probeEndpointAuth(
  endpoint: EndpointConfig,
  model: string,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<{ ok: boolean; status?: number; detail?: string }> {
  const usesCmd = Boolean(endpoint.api_key_cmd);
  const usesSigV4 = endpoint.auth_scheme === "aws-sigv4";
  const key = endpoint.api_key_env ? process.env[endpoint.api_key_env] : undefined;
  if (endpoint.api_key_env && !key && !usesCmd && !usesSigV4) {
    return { ok: false, detail: `$${endpoint.api_key_env} is not set` };
  }

  const ollama = endpointKind(endpoint) === "ollama";
  const responses = !ollama && /\/responses\/?$/i.test(endpoint.url.split(/[?#]/)[0] ?? "");
  const body = ollama
    ? { model, messages: [{ role: "user", content: "hi" }], stream: false }
    : responses
      ? { model, input: "hi", max_output_tokens: 16, store: false, stream: true }
      : { model, messages: [{ role: "user", content: "hi" }], max_tokens: 1 };
  const payload = JSON.stringify(body);
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": harnessBuild(),
    "x-opencode-session": `gnomon-probe-${process.pid}-${Date.now()}`,
  };
  let isAnthropicHost = false;
  try {
    isAnthropicHost = new URL(endpoint.url).hostname.toLowerCase() === "api.anthropic.com";
  } catch {
    isAnthropicHost = false;
  }
  if (isAnthropicHost && endpoint.auth_header?.toLowerCase() === "x-api-key") {
    baseHeaders["anthropic-version"] = "2023-06-01";
  }
  const authTarget = {
    url: endpoint.url,
    ...(endpoint.api_key_env ? { apiKeyEnv: endpoint.api_key_env } : {}),
    ...endpointAuthFields(endpoint),
  };

  try {
    const auth = await resolveEndpointAuthWithRenewal(baseHeaders, authTarget, "POST", payload);
    if (!auth.ok) {
      return { ok: false, detail: auth.error };
    }
    let res = await fetch(endpoint.url, {
      method: "POST",
      // The same client identity a real turn sends (callEndpoint in
      // prompt_loop.ts). Without it opencode's Console Go answers 400
      // MissingSessionID, and the probe reported a working key as a failure.
      headers: auth.headers,
      body: payload,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if ((res.status === 401 || res.status === 403) && auth.usedCmd && authTarget.apiKeyCmd) {
      const refreshed = await resolveEndpointAuthWithRenewal(baseHeaders, authTarget, "POST", payload, { forceRefresh: true });
      if (refreshed.ok) {
        await res.body?.cancel().catch(() => {});
        res = await fetch(endpoint.url, {
          method: "POST",
          headers: refreshed.headers,
          body: payload,
          signal: AbortSignal.timeout(timeoutMs),
        });
      }
    }
    if (res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: true, status: res.status };
    }
    const text = (await res.text().catch(() => "")).slice(0, 300);
    return { ok: false, status: res.status, detail: text || res.statusText };
  } catch (err) {
    // Node's fetch says "fetch failed" for a refusal, a DNS miss and a TLS
    // error alike; the real errno hangs off `.cause`. `endpoint test` printed
    // "✗ fetch failed" for an Ollama that simply was not started.
    let code: string | undefined;
    for (let cur: unknown = err, i = 0; i < 8 && cur && !code; i++) {
      const c = (cur as { code?: unknown }).code;
      if (typeof c === "string") code = c;
      cur = (cur as { cause?: unknown }).cause;
    }
    let where = endpoint.url;
    try {
      const u = new URL(endpoint.url);
      where = `${u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
    } catch {
      /* keep the raw URL */
    }
    if (code === "ECONNREFUSED") {
      const local = /^(localhost|127\.|\[?::1\]?$)/.test(where);
      return {
        ok: false,
        detail: local
          ? `nothing is listening on ${where} — start the model server (\`ollama serve\` for Ollama)`
          : `connection refused by ${where}`,
      };
    }
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      return { ok: false, detail: `cannot resolve ${where} (${code}) — check the URL and the network` };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, detail: code ? `${msg} (${code})` : msg };
  }
}

/** Every endpoint the surface offers, built-ins included. */
/**
 * The environment-variable NAMES this surface declares as credential holders.
 *
 * The one legitimate reason for the machine-local store to touch process.env.
 * Anything not in this set is configuration, not a credential, and the store
 * refuses it -- see applyCredentials.
 */
export function declaredKeyVars(config: GnomonConfig): string[] {
  const out = new Set<string>();
  for (const ep of Object.values(config.config.endpoints ?? {})) {
    const e = ep as { api_key_env?: unknown; auth_scheme?: unknown } | undefined;
    const name = e?.api_key_env;
    if (typeof name === "string" && name.trim()) out.add(name.trim());
    if (e?.auth_scheme === "aws-sigv4") {
      out.add("AWS_ACCESS_KEY_ID");
      out.add("AWS_SECRET_ACCESS_KEY");
      out.add("AWS_SESSION_TOKEN");
    }
  }
  // MCP servers forward named variables to their child process (or use
  // api_key_env for HTTP MCP), and those are credentials by the same definition.
  for (const def of Object.values(config.tools?.mcp_servers ?? {})) {
    const m = def as { env?: unknown; api_key_env?: unknown };
    if (typeof m.api_key_env === "string" && m.api_key_env.trim()) out.add(m.api_key_env.trim());
    for (const name of (m.env as string[] | undefined) ?? []) {
      if (typeof name === "string" && name.trim()) out.add(name.trim());
    }
  }
  return [...out].sort();
}

export function listEndpoints(config: GnomonConfig): string[] {
  return [
    ...new Set([
      ...Object.keys(BUILTIN_ENDPOINTS),
      ...Object.keys(config.config.endpoints ?? {}),
    ]),
  ].sort();
}

/**
 * Where an endpoint URL points. The ONE "local" rule; every other question
 * about locality is a tier of this answer.
 *
 * - `loopback`: this machine. localhost, 127/8, ::1, and an IPv4-mapped
 *   loopback.
 * - `private`: hardware the operator reaches without the internet.
 *   `*.localhost`, 0.0.0.0 and ::, the private ranges (10/8, 172.16/12, 192.168/16, fc00::/7),
 *   link-local (169.254/16, fe80::/10), CGNAT and Tailscale (100.64/10),
 *   `*.local`, `host.docker.internal`, and a bare single-label name (a
 *   container or LAN machine).
 * - `remote`: everything else, and a URL that does not parse.
 *
 * Its tiers, and what reads them:
 * - isLoopbackEndpoint (`loopback`): trust. Only this machine may be sent a key
 *   or session text without a grant -- anyone on the LAN or the tailnet can
 *   listen at a private address (seventh review, L3).
 * - isLocalEndpoint (`loopback` or `private`): the listings' local/cloud mark,
 *   the billed-endpoint check of a skill trial, the reasoning-replay default
 *   (replayFieldsOf), and whether a late system message is recorded as
 *   delivered (mediators.ts).
 *
 * Until v0.4.6 there were three predicates with three different host sets
 * (isLocalEndpoint, isLocalLaneUrl, isLoopbackEndpoint; audit 2026-11-06 #11).
 * Merging them widened isLocalEndpoint by the hosts only isLocalLaneUrl knew:
 * 127/8 beyond 127.0.0.1, `*.localhost`, 0/8, link-local, IPv6 private ranges,
 * `host.docker.internal` and single-label names.
 */
export type EndpointLocality = "loopback" | "private" | "remote";

// ---------------------------------------------------------------------------
// Residency: `[compliance] allowed_regions` (CONTRACTS.md §48)
// ---------------------------------------------------------------------------

/** The rule as declared, and what it closed when the configuration loaded. */
export interface Residency {
  /** Lower-cased, as declared in policy.toml. */
  allowed: string[];
  /** Each fallback or escalation the rule dropped: the role runs without it. */
  closed: Array<{ role: string; side: "fallback" | "escalate"; destination: string; region: string | null }>;
  /** `[shadow]` on a host other than this machine, switched off by the rule; null when not. */
  shadow_closed: string | null;
}

/**
 * `[compliance] allowed_regions`, or null when undeclared: no rule, and every
 * route is built exactly as it was before the key existed (Rule 1).
 */
export function resolveAllowedRegions(config: Pick<GnomonConfig, "policy">): string[] | null {
  const v = (config.policy as Record<string, any> | undefined)?.compliance?.allowed_regions;
  if (!Array.isArray(v)) return null;
  return v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().toLowerCase());
}

/**
 * Why the residency rule refuses a destination, or null when it admits it
 * (or there is no rule). This machine (a loopback URL) is always admitted:
 * nothing leaves it. Anything else is admitted only by a declared region the
 * rule lists. A private-network or remote host with no declared region is
 * refused: an address does not say where a request is processed, so the rule
 * fails closed rather than guessing.
 */
export function residencyRefusal(
  config: Pick<GnomonConfig, "policy">,
  url: string,
  region: string | undefined,
  what: string,
  proxy?: boolean
): string | null {
  const allowed = resolveAllowedRegions(config);
  if (allowed === null) return null;
  const locality = endpointLocality(url);
  const declared = typeof region === "string" && region.trim() ? region.trim().toLowerCase() : null;
  if (locality === "loopback" && !proxy && !declared) return null;
  if (declared && allowed.includes(declared)) return null;
  let host = url;
  try {
    host = new URL(url).host || url;
  } catch {
    // keep the url as written
  }
  const rule = `[compliance] allowed_regions = [${allowed.map((r) => `"${r}"`).join(", ")}] in .gnomon/policy.toml`;
  if (declared) {
    return `${what} sends prompts and repository content to ${host}, declared region "${declared}", which ${rule} does not admit.`;
  }
  if (locality === "loopback" && proxy) {
    return (
      `${what} (${host}) declares proxy = true with no region, and ${rule} admits only this ` +
      `machine and the regions it lists. Declare region = "<where its upstream processes requests>" ` +
      `on the endpoint in .gnomon/config.toml, or route the role to an endpoint the rule admits.`
    );
  }
  return (
    `${what} sends prompts and repository content to ${host}, which declares no region, and ${rule} admits only this ` +
    `machine and the regions it lists. Declare region = "<where its provider processes requests>" on the endpoint ` +
    `in .gnomon/config.toml, or route the role to an endpoint the rule admits.`
  );
}

/**
 * Apply the rule to a loaded configuration. Without one, returns `config`
 * untouched. With one, a fallback or escalation whose destination the rule
 * does not admit is dropped -- the role runs without it, as trust's clamp
 * drops an ungranted side -- and recorded in `residency.closed`. A primary
 * endpoint is not rewritten: resolveEndpoint refuses it by name, so a role
 * routed there stops with the reason instead of running somewhere else.
 */
export function applyResidency(config: GnomonConfig): GnomonConfig {
  const allowed = resolveAllowedRegions(config);
  if (allowed === null) return config;
  const closed: Residency["closed"] = [];
  const endpoints = (config.config?.endpoints ?? {}) as Record<string, EndpointConfig | undefined>;
  for (const [role, def] of Object.entries(config.roles ?? {})) {
    if (!def) continue;
    for (const side of ["fallback", "escalate"] as const) {
      const block = (def as Record<string, any>)[side] as { url?: string; endpoint?: string } | undefined;
      if (!block || typeof block !== "object") continue;
      const epName = block.endpoint ?? (block.url ? undefined : DEFAULT_ENDPOINT);
      const ep = epName ? (endpoints[epName]?.url ? endpoints[epName] : BUILTIN_ENDPOINTS[epName]) : undefined;
      const url = block.url ?? ep?.url ?? "";
      if (!url) continue;
      // A side's own url is its destination; the endpoint's region describes
      // the endpoint's url only.
      const ownSideUrl = Boolean(block.url && block.url !== ep?.url);
      const region = ownSideUrl ? undefined : ep?.region;
      const isProxy = ownSideUrl ? false : ep?.proxy === true;
      if (residencyRefusal(config, url, region, side, isProxy) === null) continue;
      delete (def as Record<string, unknown>)[side];
      let destination = url;
      try {
        destination = new URL(url).host || url;
      } catch {
        // as written
      }
      closed.push({ role, side, destination, region: typeof region === "string" ? region.toLowerCase() : null });
    }
  }
  // [shadow] posts excerpts of the prompt and tool arguments, and declares no
  // region: off this machine, the rule switches it off, as trust's clamp does
  // for an untrusted surface.
  let shadow_closed: string | null = null;
  const shadow = (config.config as { shadow?: Record<string, unknown> } | undefined)?.shadow;
  if (shadow?.enabled === true) {
    const url = resolveShadow(config).url;
    if (endpointLocality(url) !== "loopback") {
      shadow_closed = (() => {
        try {
          return new URL(url).host || url;
        } catch {
          return url;
        }
      })();
      config = { ...config, config: { ...config.config, shadow: { ...shadow, enabled: false } } } as GnomonConfig;
    }
  }
  return { ...config, residency: { allowed, closed, shadow_closed } };
}

export function endpointLocality(url: string): EndpointLocality {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "remote";
  }
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "") return "remote";
  if (host === "localhost") return "loopback";
  // `*.localhost` is loopback by RFC 6761, but only a resolver that honours it
  // makes it so; for trust it is not "this machine" on a name alone.
  if (host.endsWith(".localhost") || host.endsWith(".local") || host === "host.docker.internal") return "private";
  if (host.includes(":")) {
    // IPv6: loopback, unspecified, unique-local fc00::/7, link-local fe80::/10,
    // and an IPv4-mapped address judged as its IPv4 part.
    if (host === "::1") return "loopback";
    if (host === "::") return "private";
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
    if (mapped) return endpointLocality(`http://${mapped[1]}/`);
    // WHATWG URL writes an IPv4-mapped address in hex (::ffff:7f00:1).
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return endpointLocality(`http://${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}/`);
    }
    return /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host) ? "private" : "remote";
  }
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127) return "loopback";
    return a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
      ? "private"
      : "remote";
  }
  // A name with no dot is not a public host: a container, a LAN machine.
  return host.includes(".") ? "remote" : "private";
}

/**
 * Whether an endpoint URL is the operator's own hardware rather than a cloud:
 * endpointLocality's `loopback` or `private`.
 *
 * The distinction is the one a reader keeps confusing — a role on a cloud
 * endpoint must name a model that endpoint hosts, never a local Ollama tag —
 * so the listings mark each endpoint local or cloud from this.
 */
export function isLocalEndpoint(url: string): boolean {
  return endpointLocality(url) !== "remote";
}

/**
 * Whether an endpoint URL is THIS machine: endpointLocality's `loopback`.
 *
 * What a decision to send a key (or session text) without a grant may
 * count as local (seventh review, L3). A `private` host is local for a
 * listing, but anyone on the LAN or the tailnet can listen there -- and a
 * surface below a contained root is a container's to have written, so
 * `api_key_env` aimed at 10.0.0.5 sent the key there with no grant.
 */
export function isLoopbackEndpoint(url: string): boolean {
  return endpointLocality(url) === "loopback";
}

const KNOWN_PROVIDERS: Array<[RegExp, string]> = [
  [/(^|\.)openrouter\.ai$/, "openrouter"],
  [/(^|\.)opencode\.ai$/, "opencode"],
  [/(^|\.)githubcopilot\.com$/, "copilot"],
  [/\.openai\.azure\.com$/, "azure"],
  [/(^|\.)azure\.com$/, "azure"],
  [/(^|\.)amazonaws\.com$/, "aws"],
  [/(^|\.)googleapis\.com$/, "google"],
  [/(^|\.)anthropic\.com$/, "anthropic"],
  [/(^|\.)openai\.com$/, "openai"],
  [/(^|\.)mistral\.ai$/, "mistral"],
  [/(^|\.)together\.(ai|xyz)$/, "together"],
  [/(^|\.)groq\.com$/, "groq"],
];

/**
 * Classify an endpoint for a listing: is it the operator's own hardware or a
 * cloud, and which provider. `provider` (if the surface set it) wins; otherwise
 * it is inferred from the host. Display only — routing never consults this.
 */
export function endpointClass(
  url: string,
  kind?: EndpointKind,
  provider?: string
): { where: "local" | "cloud"; provider: string } {
  const where = isLocalEndpoint(url) ? "local" : "cloud";
  if (provider) return { where, provider };
  if (where === "local") {
    return { where, provider: kind === "ollama" ? "ollama" : "self-hosted" };
  }
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  for (const [re, name] of KNOWN_PROVIDERS) {
    if (re.test(host)) return { where, provider: name };
  }
  return { where, provider: host || "custom" };
}

/** The reasoning effort and the sampling left to the provider, only when declared. */
function knobsOf(
  role: RoleDef,
  endpoint: EndpointConfig | undefined,
  kind: EndpointKind
): Pick<RouteTarget, "reasoningEffort" | "samplingOmitted"> {
  const effort = resolveReasoningEffort(role, endpoint, kind);
  const omitted = samplingOmitted(role, endpoint);
  return {
    ...(effort ? { reasoningEffort: effort } : {}),
    ...(omitted.length > 0 ? { samplingOmitted: omitted } : {}),
  };
}

/**
 * Route a role to its model config.
 * Returns the model string and sampling params from roles.toml,
 * falling back to profile-level settings if role-level isn't set.
 */
export function routeRole(
  config: GnomonConfig,
  role: string
): {
  model: string;
  temperature: number;
  top_p: number;
  description?: string;
  target: RouteTarget;
  fallback?: RouteTarget;
  escalate?: EscalateRoute;
} {
  const roleDef = getRole(config, role);

  // Role-level overrides take precedence
  const model = roleDef.model ?? roleDef.profile ?? "local:default";
  // `"provider"` (sweep_knobs.ts) is not sent at all; the number carried for
  // display is then the default. Anything else is passed on as it always was.
  const temperature = (roleDef.temperature === "provider" ? 0.2 : roleDef.temperature ?? 0.2) as number;
  const top_p = (roleDef.top_p === "provider" ? 0.9 : roleDef.top_p ?? 0.9) as number;
  const description = roleDef.description ?? "";

  // Where inference goes is declared in the surface and hashed with it.
  // GNOMON_MODEL_URL remains only as an explicit override, and the prompt
  // loop announces it when set — a machine-scoped route that changed
  // behaviour silently is exactly what Rule 1 exists to prevent.
  const endpointName = roleDef.endpoint ?? DEFAULT_ENDPOINT;
  const endpoint = resolveEndpoint(config, endpointName);
  const resilience = resolveResilience(config);
  // `||`, not `??`. A variable set to nothing (`GNOMON_MODEL_URL= gnomon …`,
  // or a blank entry in a CI env block) is how people switch one off, and
  // `??` kept the empty string. Every route then failed with "Failed to
  // parse URL from", while the startup note, which tests the variable for
  // truthiness, said nothing was overridden.
  const url = process.env.GNOMON_MODEL_URL || endpoint.url;
  // The override is a destination no endpoint declares a region for.
  if (url !== endpoint.url) {
    const refused = residencyRefusal(config, url, undefined, "GNOMON_MODEL_URL");
    if (refused) throw new Error(refused);
  }
  const kind = endpointKind(endpoint);
  const adapterName = typeof roleDef.adapter === "string" ? roleDef.adapter.trim() : "";
  const useAdapter = Boolean(adapterName) && kind !== "ollama";
  const wireModel = useAdapter ? adapterName : model;
  const adapterPath = typeof roleDef.adapter_path === "string" && roleDef.adapter_path.trim() ? roleDef.adapter_path.trim() : undefined;
  const adapterSha256 = typeof roleDef.adapter_sha256 === "string" && roleDef.adapter_sha256.trim() ? roleDef.adapter_sha256.trim().toLowerCase() : undefined;
  const target: RouteTarget = {
    model: wireModel,
    temperature,
    top_p,
    url,
    apiKeyEnv: endpoint.api_key_env,
    ...endpointAuthFields(endpoint),
    endpoint: endpointName,
    kind,
    stream: resolveStream(endpoint, "ollama", config.config.defaults?.stream),
    streamIdleMs: resilience.stream_idle_timeout_ms,
    streamTotalMs: resilience.stream_total_timeout_ms,
    ...firstTokenOf(resilience),
    ...minStreamTpsOf(resilience),
    maxTokens: resolveMaxTokens(config, roleDef, endpoint),
    ...contextWindowOf(config, endpoint.max_context_tokens, { url, kind, model }),
    ...numCtxOf(endpoint.num_ctx, kind),
    ...replayFieldsOf(endpoint),
    ...replayDeclinedOf(endpoint),
    ...steerFieldsOf(endpoint),
    ...promptCacheFieldsOf(endpoint),
    ...gatewayFieldsOf(endpoint),
    ...(typeof endpoint.vision === "boolean" ? { vision: endpoint.vision } : {}),
    // The sweep knobs (sweep_knobs.ts): each absent unless declared, so an
    // undeclared surface builds the target it always did.
    ...knobsOf(roleDef, endpoint, kind),
    ...(useAdapter
      ? {
          adapter: adapterName,
          baseModel: model,
          ...(adapterPath ? { adapterPath } : {}),
          ...(adapterSha256 ? { adapterSha256 } : {}),
        }
      : {}),
  };

  let fallback: RouteTarget | undefined;
  if (roleDef.fallback?.model) {
    const fb = roleDef.fallback;
    // An explicit url wins over a named endpoint, so existing surfaces that
    // spelled the URL out keep working unchanged.
    const fbEndpointName = fb.endpoint ?? (fb.url ? undefined : DEFAULT_ENDPOINT);
    const fbEndpoint = fbEndpointName
      ? resolveEndpoint(config, fbEndpointName)
      : undefined;
    const fbUrl = fb.url ?? fbEndpoint?.url ?? "";
    // A fallback with no kind has always defaulted to openai, so that stays
    // the default for a URL that names no shape.
    const fbKind = endpointKind(fbEndpoint ?? { url: fb.url }, "openai");
    fallback = {
      model: fb.model,
      temperature,
      top_p,
      url: fbUrl,
      apiKeyEnv: fb.api_key_env ?? fbEndpoint?.api_key_env,
      ...endpointAuthFields(fbEndpoint),
      endpoint: fbEndpointName,
      kind: fbKind,
      stream: resolveStream(fbEndpoint ?? { url: fb.url }, "openai", config.config.defaults?.stream),
      streamIdleMs: resilience.stream_idle_timeout_ms,
      streamTotalMs: resilience.stream_total_timeout_ms,
      ...firstTokenOf(resilience),
    ...minStreamTpsOf(resilience),
      maxTokens: resolveMaxTokens(config, roleDef, fbEndpoint),
      ...contextWindowOf(config, fbEndpoint?.max_context_tokens, { url: fbUrl, kind: fbKind, model: fb.model }),
      ...numCtxOf(fbEndpoint?.num_ctx, fbKind),
      // By its own URL: the one the fallback is actually sent to.
      ...replayFieldsOf({ ...(fbEndpoint ?? {}), url: fbUrl }, "openai"),
      ...replayDeclinedOf(fbEndpoint),
      ...steerFieldsOf(fbEndpoint),
      ...promptCacheFieldsOf(fbEndpoint),
      ...gatewayFieldsOf(fbEndpoint),
      ...(typeof fbEndpoint?.vision === "boolean" ? { vision: fbEndpoint.vision } : {}),
      ...knobsOf(roleDef, fbEndpoint, fbKind),
    };
  }

  let escalate: EscalateRoute | undefined;
  const esc = roleDef.escalate;
  const on = (Array.isArray(esc?.on) ? esc.on : []).filter((t): t is EscalateTrigger =>
    (ESCALATE_TRIGGERS as readonly string[]).includes(t)
  );
  if (esc?.model && on.length > 0) {
    const escEndpointName = esc.endpoint ?? (esc.url ? undefined : DEFAULT_ENDPOINT);
    const escEndpoint = escEndpointName ? resolveEndpoint(config, escEndpointName) : undefined;
    const escUrl = esc.url ?? escEndpoint?.url ?? "";
    const escKind = endpointKind(escEndpoint ?? { url: esc.url }, "openai");
    // Built as the fallback is: the escalated part of the turn runs on the
    // endpoint's own streaming, timeouts, output limit, context window,
    // reasoning replay, steering and sweep knobs, exactly as a role routed
    // there would. (#102 carried only url/kind, so an escalated turn lost
    // e.g. `replay_reasoning` and streaming that the same endpoint declares.)
    escalate = {
      model: esc.model,
      temperature,
      top_p,
      url: escUrl,
      apiKeyEnv: esc.api_key_env ?? escEndpoint?.api_key_env,
      ...endpointAuthFields(escEndpoint),
      endpoint: escEndpointName,
      kind: escKind,
      stream: resolveStream(escEndpoint ?? { url: esc.url }, "openai", config.config.defaults?.stream),
      streamIdleMs: resilience.stream_idle_timeout_ms,
      streamTotalMs: resilience.stream_total_timeout_ms,
      ...firstTokenOf(resilience),
    ...minStreamTpsOf(resilience),
      maxTokens: resolveMaxTokens(config, roleDef, escEndpoint),
      ...contextWindowOf(config, escEndpoint?.max_context_tokens, { url: escUrl, kind: escKind, model: esc.model }),
      ...numCtxOf(escEndpoint?.num_ctx, escKind),
      ...replayFieldsOf({ ...(escEndpoint ?? {}), url: escUrl }, "openai"),
      ...replayDeclinedOf(escEndpoint),
      ...steerFieldsOf(escEndpoint),
      ...promptCacheFieldsOf(escEndpoint),
      ...gatewayFieldsOf(escEndpoint),
      ...(typeof escEndpoint?.vision === "boolean" ? { vision: escEndpoint.vision } : {}),
      ...knobsOf(roleDef, escEndpoint, escKind),
      on,
      ...(typeof esc.max_steps === "number" && esc.max_steps > 0 ? { max_steps: Math.floor(esc.max_steps) } : {}),
      ...(posInt(esc.max_steps_after) ? { max_steps_after: posInt(esc.max_steps_after) } : {}),
      carry: esc.carry === "handover" ? "handover" : ESCALATE_DEFAULTS.carry,
      stuck_failures: posInt(esc.stuck_failures) ?? ESCALATE_DEFAULTS.stuck_failures,
      stuck_steps: posInt(esc.stuck_steps) ?? ESCALATE_DEFAULTS.stuck_steps,
      deadline_share:
        typeof esc.deadline_share === "number" && esc.deadline_share > 0 && esc.deadline_share < 1
          ? esc.deadline_share
          : ESCALATE_DEFAULTS.deadline_share,
      max_handoffs: posInt(esc.max_handoffs) ?? ESCALATE_DEFAULTS.max_handoffs,
      max_legs: posInt(esc.max_legs) ?? ESCALATE_DEFAULTS.max_legs,
      queue_depth_threshold: posInt(esc.queue_depth_threshold) ?? ESCALATE_DEFAULTS.queue_depth_threshold,
      ...(typeof esc.queue_ms_threshold === "number" && Number.isFinite(esc.queue_ms_threshold) && esc.queue_ms_threshold > 0
        ? { queue_ms_threshold: esc.queue_ms_threshold }
        : {}),
      queue_burst_max:
        typeof esc.queue_burst_max === "number" && Number.isInteger(esc.queue_burst_max) && esc.queue_burst_max >= 0
          ? esc.queue_burst_max
          : ESCALATE_DEFAULTS.queue_burst_max,
    };
  }

  return { model: wireModel, temperature, top_p, description, target, fallback, ...(escalate ? { escalate } : {}) };
}

/** A resolved `[roles.<name>.escalate]`: where to go, and when. */
export interface EscalateRoute extends RouteTarget {
  on: EscalateTrigger[];
  max_steps?: number;
  max_steps_after?: number;
  carry: EscalateCarry;
  stuck_failures: number;
  stuck_steps: number;
  deadline_share: number;
  max_handoffs: number;
  max_legs: number;
  queue_depth_threshold: number;
  queue_ms_threshold?: number;
  queue_burst_max: number;
}

function posInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : undefined;
}

/**
 * List available roles.
 */
export function listRoles(config: GnomonConfig): string[] {
  return Object.keys(config.roles);
}

/**
 * List available profiles.
 */
export function listProfiles(config: GnomonConfig): string[] {
  return Object.keys(config.profiles);
}

/**
 * Infer role from user input pattern (simple heuristic).
 * "Plan:" → plan, "Implement:" → implement, "Critique:" → critique, otherwise → implement.
 */
export function inferRole(input: string): string {
  const lower = input.toLowerCase().trim();
  if (lower.startsWith("plan:") || lower.startsWith("plan ") || lower.startsWith("/plan")) {
    return "plan";
  }
  if (lower.startsWith("critique:") || lower.startsWith("critique ") || lower.startsWith("/critique")) {
    return "critique";
  }
  if (lower.startsWith("smol:") || lower.startsWith("smol ") || lower.startsWith("/smol")) {
    return "smol";
  }
  return "implement";
}

/**
 * Canonical .gnomon/ surface paths — the minimum set every manifest lists.
 * Mirrors gnomon-surface's SURFACE_PATHS.
 */
/**
 * Canonical surface paths, `.gnomon/`-prefixed to match gnomon-surface and
 * conformance/manifest_golden.json.
 *
 * These strings go into the hash, so a different prefix is a different hash.
 * Unprefixed, this implementation and the Rust one returned different values
 * for the same directory — two things both called "the surface hash".
 */
const SURFACE_PATHS = [
  ".gnomon/config.toml",
  ".gnomon/system.md",
  ".gnomon/roles.toml",
  ".gnomon/tools.toml",
  ".gnomon/policy.toml",
] as const;

/**
 * Compute SHA256 of file contents.
 */
function fileSha256(filePath: string): string | null {
  try {
    const content = readFileSync(filePath);
    return createHash("sha256").update(content).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Walk .gnomon/ directory, collect files with their hashes.
 * Only hashes — never contents.
 */
/**
 * Resolve either a project root or a `.gnomon/` directory to the surface dir.
 *
 * Both call styles exist in this codebase — the tests pass a project root, and
 * every runtime caller passes `config.gnomonDir`. Accepting only the former
 * meant the runtime looked for `.gnomon/.gnomon`, found nothing, and hashed
 * "every file absent": a constant that was identical in every repository and
 * never changed when the surface did.
 */
function surfaceDirOf(dir: string): string {
  return basename(resolve(dir)) === ".gnomon" ? resolve(dir) : join(dir, ".gnomon");
}

function collectSurface(baseDir: string): SourceEntry[] {
  const sources: SourceEntry[] = [];
  const gnomonDir = surfaceDirOf(baseDir);

  if (!existsSync(gnomonDir)) return sources;

  function walk(dir: string) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      // Prefixed to match the Rust implementation and the golden fixture.
      // POSIX separators always. The path string is hashed, so `join()` on
      // Windows puts backslashes into the manifest and the same tree gets two
      // hashes. Worse: recomputeManifest looks the canonical SURFACE_PATHS up by
      // exact string, so every one of them misses and is recorded absent while
      // the real files are listed again as extras. No-op where sep is "/".
      const relPath = join(".gnomon", relative(gnomonDir, fullPath))
        .split(sep)
        .join("/");
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        // skills/proposed/ is staging, not surface. DESIGN.md gives the reason
        // the `skill` tool writes there at all: "An agent rewriting its own
        // skills mid-session would change the hash underneath the run that
        // changed it -- so the skill tool writes to skills/proposed/, which is
        // not loaded". Half of that was true. The proposal is genuinely not
        // loaded and cannot change behaviour -- but it sits inside .gnomon/,
        // so it was hashed, and the hash moved anyway. Measured: a coordinator
        // turn that proposed one skill left the surface hash at aa71d075c48e
        // where its own audit record had stamped d715443b4af3.
        //
        // README names that exact harm as the thing the surface block prevents:
        // an agent must not "move the surface hash, which is the one identifier
        // a session is traced by". So excluding staging is not a narrowing of
        // what the hash covers, it is the hash finally meaning what it is
        // documented to mean -- everything that decides how the agent behaves,
        // and identical hashes for identical rules in BOTH directions.
        //
        // Nothing becomes invisible. `gnomon skill list` shows proposals, and
        // accepting one moves the file into skills/, which is hashed -- so the
        // moment a proposal can affect behaviour is exactly the moment it
        // starts counting.
        //
        // `extensions/` is the same case, found 2026-09-04 by applying the
        // via-negativa principle to the surface: remove a source of fragility
        // rather than disclose it. Commit 9f38bfd DISCLOSED that every file
        // under `.gnomon/extensions/` is hashed by both implementations and
        // loaded by neither -- so dropping an extension in moves the hash,
        // which is the harness announcing that behaviour changed, while
        // behaviour does not change at all. Disclosure is the protective layer
        // bolted on top; this is the removal.
        //
        // The direction of the remaining error matters and is stated on
        // purpose. Excluding a path trades a FALSE POSITIVE (hash moves,
        // behaviour does not) for the risk of a FALSE NEGATIVE (behaviour
        // changes, hash does not) if an extension host is ever built and
        // nobody re-includes the directory. A false negative is far worse for
        // a project whose whole claim rests on this hash. That risk is not
        // accepted on trust: `benchmarks/surface-fidelity/` measures BOTH
        // directions over every surface path on every run, and a host that
        // starts loading extensions while they are excluded here shows up
        // there as a false negative.
        //
        // `trials/` IS hashed, deliberately (2026-11). A skill-trial spec does
        // not change what the agent does, but it decides what `require_trial`
        // accepts, so it is behaviour of the governed system. For a short
        // while it was excluded, which let the agent's shell loosen a spec
        // (alpha = 2, min_pass_gain = 0) without moving the hash, and a
        // no-effect skill then passed require_trial. Review caught it; the
        // surface-fidelity suite now counts a spec change as a behaviour
        // change (benchmarks/surface-fidelity).
        if (
          relPath !== ".gnomon/skills/proposed" &&
          relPath !== ".gnomon/extensions"
        ) {
          walk(fullPath);
        }
      } else {
        const hash = fileSha256(fullPath);
        sources.push({ path: relPath, sha256: hash });
      }
    }
  }

  walk(gnomonDir);
  return sources;
}

/**
 * Absolute extra roots granted by `[sandbox] extra_roots`, resolved against the
 * repository root so a surface can name a sibling checkout as `"../other"` and
 * stay portable.
 *
 * Relative entries are the point: an absolute path in the surface would be
 * machine-scoped configuration, which Rule 1 forbids. `../other` means the same
 * thing on every clone that has the same two repositories side by side, and
 * means nothing -- resolving to a path that simply does not exist, and so
 * granting nothing -- on one that does not.
 */
export function resolveExtraRoots(config: GnomonConfig): string[] {
  const raw = (config.policy?.sandbox as { extra_roots?: unknown } | undefined)?.extra_roots;
  if (!Array.isArray(raw)) return [];
  const root = workRootOf(config);
  return raw
    .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    .map((r) => (isAbsolute(r) ? resolve(r) : resolve(root, r)));
}

/**
 * The two settings that have two homes, and the order they are read in.
 *
 * `approval` and `sandbox` can each be set in config.toml `[defaults]` and in
 * policy.toml (`[approval] gate`, `[sandbox] level`). policy.toml wins. That
 * order was spelled out at eight call sites, and two of them left out the
 * `[defaults]` step: `/sandbox` and `explain sandbox` reported "confined" for a
 * surface whose turns ran under `[defaults] sandbox = "off"`. Each setting is
 * now resolved in one place, and auditSurface names the losing value when the
 * two files disagree (see SPLIT_SETTINGS).
 */
const SPLIT_SETTINGS = [
  { defaultsKey: "approval", block: "approval", key: "gate", fallback: "on_write",
    order: ["never", "on_write", "always"] },
  { defaultsKey: "sandbox", block: "sandbox", key: "level", fallback: "confined",
    order: ["off", "confined", "strict"] },
] as const;

type SplitSetting = (typeof SPLIT_SETTINGS)[number];

/** Each file's value for one split setting, and the one a run uses. */
function readSplit(
  config: GnomonConfig,
  s: SplitSetting
): { policy?: unknown; defaults?: unknown; used: string } {
  const policy = ((config.policy ?? {}) as Record<string, Record<string, unknown> | undefined>)[s.block]?.[s.key];
  const defaults = (config.config.defaults as Record<string, unknown> | undefined)?.[s.defaultsKey];
  const used = (policy ?? defaults ?? s.fallback) as string;
  return { policy, defaults, used };
}

/** The approval gate a turn runs under: policy.toml, then `[defaults]`, then on_write. */
export function resolveApprovalGate(config: GnomonConfig): "never" | "on_write" | "always" {
  return readSplit(config, SPLIT_SETTINGS[0]).used as "never" | "on_write" | "always";
}

/**
 * `[approval] readonly_bash`: "allow" lets `gate = "on_write"` run a bash call
 * that readonly_bash.ts proves read-only without asking. Anything but "allow"
 * -- absent, "ask", a misspelling -- is "ask": the gate as it always was.
 * Read from policy.toml only, like `repo_code`.
 */
export function resolveReadonlyBash(config: GnomonConfig | undefined): "ask" | "allow" {
  const v = (config?.policy as { approval?: { readonly_bash?: unknown } } | undefined)?.approval?.readonly_bash;
  return v === "allow" ? "allow" : "ask";
}

/** The sandbox level a turn runs under: policy.toml, then `[defaults]`, then confined. */
export function resolveSandboxLevel(config: GnomonConfig): "off" | "confined" | "strict" {
  return readSplit(config, SPLIT_SETTINGS[1]).used as "off" | "confined" | "strict";
}

/** The published `[sandbox] exec` values. See the enumerations contract. */
export type ExecMode = (typeof EXEC_VALUES)[number];

/**
 * `[sandbox] reads`: how far bash's reads reach under exec = "os".
 *
 *   all     every file the user can read (the default; what exec = "os" did
 *           before this key existed)
 *   scoped  Linux only: the root, the per-call temp dir, extra_roots, system
 *           directories, the gnomon install, toolchain caches in $HOME and
 *           read_roots. Credential stores in $HOME stay unreadable. See
 *           crates/gnomon-exec/src/sandbox.rs.
 *
 * Not one of the published enumerations (CONTRACTS.md §3): it is read by
 * exec = "os" only. A value that is neither does NOT fall back: bash refuses
 * under exec = "os" until it is fixed, because falling back to "all" would
 * be a typo that silently unscopes reads.
 */
export const READS_VALUES = ["all", "scoped"] as const;

/**
 * `[sandbox] loopback`. Read by exec = "os" only. Absent leaves a local service
 * reachable under network = false (a dev server, a registry: not egress).
 * "deny" refuses loopback too (gnomon-exec `--network none`). Not a published
 * enumeration; a value that is neither is kept as written and bash refuses.
 */
export const LOOPBACK_VALUES = ["allow", "deny"] as const;
export type ReadsMode = (typeof READS_VALUES)[number];

/** Where `bash` actually runs. See resolveExec. */
export interface ResolvedExec {
  mode: ExecMode;
  image: string;
  /** Whether the sandbox gets a network. Follows [sandbox] network. */
  network: boolean;
  /** The role's `source = "read_only"`: the project mounted read-only (docker only). */
  read_only_source?: boolean;
  /**
   * `[sandbox] reads` as written ("all" when absent). Anything but "all" or
   * "scoped" is kept as written, so exec = "os" can refuse it by name.
   */
  reads: string;
  /** `[sandbox] read_roots`, absolute. Read only under reads = "scoped". */
  readRoots: string[];
  /**
   * `[sandbox] loopback` as written; absent when not declared (loopback open).
   * "deny" closes it under exec = "os"; anything but "allow" | "deny" refuses.
   */
  loopback?: string;
  /**
   * Set when `exec` is declared but is not one of EXEC_VALUES ("OS",
   * "landlock", "os " ...): the value as written. `mode` is then "off", and
   * bash REFUSES rather than run under it -- a typo in an isolation request
   * must not run the command on the host in silence.
   */
  invalid?: string;
}

/**
 * `[sandbox] read_roots`, resolved: `~` and `~/x` against the user's home,
 * relative paths against the repository root, absolute ones as written.
 * Non-strings are dropped. Existence is checked where the paths are used.
 */
export function resolveReadRoots(config: GnomonConfig): string[] {
  const raw = (config.policy?.sandbox as { read_roots?: unknown } | undefined)?.read_roots;
  if (!Array.isArray(raw)) return [];
  const root = resolve(config.gnomonDir, "..");
  return raw
    .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    .map((r) => expandReadRoot(r, root));
}

function expandReadRoot(r: string, root: string): string {
  if (r === "~") return homedir();
  if (r.startsWith("~/")) return resolve(homedir(), r.slice(2));
  return isAbsolute(r) ? resolve(r) : resolve(root, r);
}

/**
 * Resolve `[sandbox] exec`, with a per-role override in roles.toml.
 *
 * The sandbox LEVEL governs tool paths and has never governed `bash` -- a role
 * that runs builds and installers cannot have its shell enumerated in advance,
 * so `strict` still runs `cat /etc/passwd`. This is the other half: not what
 * paths a tool may name, but where the shell itself executes.
 *
 * "off" is the default and changes nothing, so no existing surface moves. It is
 * opt-in per surface and per role, which is the point -- one role can run its
 * calculations in a container while the rest of the harness runs on the host.
 *
 * "docker" runs the command in a container (sandboxCommand). "os" runs it on
 * the host under a kernel sandbox -- Landlock (+ seccomp for network = false)
 * on Linux, sandbox-exec on macOS -- through `gnomon-exec sandbox`; a machine
 * that cannot enforce it REFUSES the command rather than running it
 * unsandboxed (see bashTool and crates/gnomon-exec/src/sandbox.rs).
 *
 * bwrap was tested first and cannot work on stock Ubuntu without relaxing the
 * AppArmor restriction on unprivileged user namespaces: `bwrap: setting up uid
 * map: Permission denied`, with /proc/sys/kernel/unprivileged_userns_clone
 * already 1. Landlock and seccomp need no namespace, which is why "os" is
 * built on them rather than on bwrap.
 */
/**
 * A container image reference: `[registry[:port]/]path[:tag][@algo:hex]`, the
 * grammar of the distribution reference. Nothing else is accepted for
 * `[sandbox] image` or a role's `image`.
 *
 * WHY (fifth review, finding 5). The image was interpolated unquoted into the
 * host's `sh -c` line, and nothing checked it: `image = "x; touch ~/p"` ran
 * the tail on the host, and `image = "--privileged"` was a docker flag. The
 * surface is writable by whoever wrote it last, which under a container may
 * have been the container.
 */
const IMAGE_DOMAIN = "(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)(?:\\.(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?))*(?::[0-9]+)?";
const IMAGE_COMPONENT = "[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*";
const IMAGE_REF = new RegExp(
  `^(?:${IMAGE_DOMAIN}/)?${IMAGE_COMPONENT}(?:/${IMAGE_COMPONENT})*` +
    "(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?" +
    "(?:@[A-Za-z][A-Za-z0-9]*(?:[-_+.][A-Za-z][A-Za-z0-9]*)*:[0-9a-fA-F]{32,})?$"
);

export function isValidImageRef(image: unknown): image is string {
  return typeof image === "string" && image.length > 0 && image.length <= 255 && !image.startsWith("-") && IMAGE_REF.test(image);
}

/**
 * The image `exec = "docker"` runs bash in when neither the role nor
 * `[sandbox]` declares one. It has no git, no curl and no language toolchain,
 * so a project's own tools are the declared image's to carry (#208).
 */
export const DEFAULT_SANDBOX_IMAGE = "debian:stable-slim";

export function resolveExec(config: GnomonConfig, role?: string): ResolvedExec {
  const sandbox = (config.policy?.sandbox ?? {}) as {
    exec?: unknown;
    image?: unknown;
    network?: unknown;
  };
  const roleDef = role ? (config.roles?.[role] as RoleDef | undefined) : undefined;
  const raw = (roleDef?.exec ?? sandbox.exec) as unknown;
  const mode: ExecMode = raw === "docker" ? "docker" : raw === "os" ? "os" : "off";
  // Absent is "off" on purpose. Present and unknown is a refusal, not "off".
  const invalid =
    raw !== undefined && !(EXEC_VALUES as readonly unknown[]).includes(raw)
      ? typeof raw === "string"
        ? raw
        : JSON.stringify(raw)
      : undefined;
  const image =
    (typeof roleDef?.image === "string" && roleDef.image) ||
    (typeof sandbox.image === "string" && sandbox.image) ||
    DEFAULT_SANDBOX_IMAGE;
  const readOnly = roleDef?.source === "read_only";
  const readsRaw = (config.policy?.sandbox as { reads?: unknown } | undefined)?.reads;
  const reads = readsRaw === undefined ? "all" : typeof readsRaw === "string" ? readsRaw : JSON.stringify(readsRaw);
  const loopbackRaw = (config.policy?.sandbox as { loopback?: unknown } | undefined)?.loopback;
  return {
    mode,
    image,
    network: sandbox.network === true,
    reads,
    readRoots: resolveReadRoots(config),
    ...(loopbackRaw !== undefined ? { loopback: typeof loopbackRaw === "string" ? loopbackRaw : JSON.stringify(loopbackRaw) } : {}),
    ...(invalid !== undefined ? { invalid } : {}),
    ...(readOnly ? { read_only_source: true } : {}),
  };
}

/**
 * A declared role chain: the stages one turn passes through, in order.
 *
 * The separation this buys is the one the harness was built around, and until
 * now it existed only across turns a person drove by hand. `task` lets a model
 * reach for it mid-turn; this makes it the shape of the turn itself.
 *
 * Declared in the surface rather than typed at a keyboard, because a chain a
 * human types is machine-scoped behaviour of the worst kind: it lives in their
 * habits, it is not hashed, it is not in the manifest, and it does not
 * reproduce on another machine. Declared, it is data — hashed, diffable, and
 * identical everywhere.
 *
 * Absent means the current behaviour: one role answers. Nothing existing moves.
 *
 * Rule 4 is the constraint that shapes the rest: every stage keeps its OWN
 * bucket and its own record. The chain never collapses three outcomes into a
 * composite verdict, because that is precisely the thing this harness refuses
 * to do.
 */
/**
 * What stops a declared chain early.
 *
 * One dial, three honest positions, in the same idiom as `approval.gate` —
 * each strictly stronger than the one above it:
 *
 * - `never`   — only an apparatus failure (10/12/13) stops the chain. A stage
 *               that refused, or whose declared check failed, still hands its
 *               answer to the next stage. This is the behaviour every existing
 *               surface has, and it stays the default for that reason.
 * - `on_refusal` — a stage whose bucket is `refusal` also stops it. A stage
 *               that declined to do the work has no answer to pass on, and the
 *               stages after it would be building on a non-answer.
 * - `on_check` — `on_refusal`, plus a stage whose declared `[verify]` check did
 *               not pass. This is the position that makes a chain a chain: the
 *               implementor's work is checked before the verifier is asked to
 *               look at it, and a failing check stops the run rather than being
 *               recorded and stepped over.
 *
 * What `on_check` deliberately does NOT do: gate on a stage's OPINION. A
 * verifier that reads the code and reports "this is wrong" in prose still exits
 * 0, and no amount of reading its sentence would be capability — it would be
 * instruction, on the wrong side of the line this harness is built around. The
 * thing that stops the chain is a check that ran and failed, which is real
 * state. A surface wanting a verdict to gate declares a `[verify] command` that
 * expresses it.
 */
export type ChainGate = "never" | "on_refusal" | "on_check";

/**
 * Read `[chain] gate`.
 *
 * Absent means `never`, which is what every surface written before this option
 * existed already does. `gnomon init` writes it explicitly, so a scaffolded
 * surface says what it chose; an existing one inherits the code default and
 * nothing moves under anybody — the lesson `compaction` cost this project a
 * release to learn.
 */
export function resolveChainGate(config: GnomonConfig): ChainGate {
  const raw = (config.config as { chain?: { gate?: unknown } } | undefined)?.chain?.gate;
  return raw === "on_refusal" || raw === "on_check" ? raw : "never";
}

export function resolveChain(config: GnomonConfig): string[] {
  const raw = (config.config as { chain?: { stages?: unknown } } | undefined)?.chain?.stages;
  if (!Array.isArray(raw)) return [];
  const stages = raw.filter((r): r is string => typeof r === "string" && r.trim().length > 0);
  // A stage naming a role that does not exist would fail mid-turn, after the
  // earlier stages had already spent their budget. auditSurface reports it.
  return stages;
}

/** Resolved [resilience]: what the harness does when the endpoint misbehaves. */
export interface ResolvedResilience {
  attempts: number;
  backoff_ms: number;
  request_timeout_ms: number;
  /**
   * How long to keep waiting out an endpoint that will not answer the socket
   * at all, in milliseconds. 0 restores the old behaviour (give up after
   * `attempts`). See callEndpointWithRetry for why this is separate from
   * `attempts`.
   */
  transport_grace_ms: number;
  /**
   * Whether the surface wrote transport_grace_ms down. A refused socket on
   * this machine gets a short grace unless it did -- a default is not a
   * declaration. See the loopback branch in callEndpoint.
   */
  transport_grace_declared: boolean;
  /**
   * The transport grace for an unattended `gnomon task`: `[resilience]
   * task_transport_grace_ms`, 180 s when undeclared. Nobody is there to retry
   * a run that gave up, so a provider outage is waited out longer than in a
   * session. P2G41 (2026-11-05) lost music-harmony to 503s that outlasted
   * the 60 s grace, and bun-sourcemap-leak to 502s in every arm. A declared
   * `transport_grace_ms` with no task value keeps its word in a task too.
   */
  task_transport_grace_ms: number;
  /** Whether the surface wrote task_transport_grace_ms down */
  task_transport_grace_declared: boolean;
  /**
   * A streamed reply that sends nothing for this long has stalled, and the
   * request is aborted. Counted from the first byte of the body; before it,
   * `request_timeout_ms` is the wait, as it is for a whole unstreamed reply.
   */
  stream_idle_timeout_ms: number;
  /** The overall cap on one streamed reply, however steadily it arrives. */
  stream_total_timeout_ms: number;
  /**
   * The first-token watchdog, opt-in: a streamed request whose first token
   * (content, reasoning or a tool call; not a keep-alive comment or an empty
   * role chunk) has not arrived this many milliseconds after it was sent is
   * aborted and asked again, under the same `attempts` and retry budget as a
   * timeout. 0 (the default) arms no such clock: `request_timeout_ms` is the
   * wait for the first byte, as before. Unstreamed calls never read it.
   */
  first_token_timeout_ms: number;
  /**
   * Minimum acceptable streamed decode throughput in tokens/sec (default 8; 0
   * disables). Streams lasting >= 1000 ms with >= 4 completion tokens below this
   * floor announce a slow-throughput warning on stderr and increment
   * `counters.slow_streams`.
   */
  min_stream_tokens_per_sec: number;
  min_stream_tps_declared: boolean;
}

/**
 * Read [resilience] from config.toml.
 *
 * In the surface, not the environment, because a harness that retried three
 * times here and once there would not be the same harness — and the timeout in
 * particular decides what counts as apparatus failure, which is a behaviour.
 * GNOMON_MODEL_TIMEOUT_MS used to set it from the shell, which is exactly the
 * machine-scoped configuration Rule 1 forbids.
 *
 * Retrying is not a behaviour in the sense determinism cares about: it does not
 * change what the harness decides, only how many times it asks before giving
 * up on a socket. What would break determinism is retrying a *different* number
 * of times per machine, which is why the count is hashed with everything else.
 */
/** `[resilience] task_transport_grace_ms` when undeclared. */
export const TASK_TRANSPORT_GRACE_MS = 180_000;

/**
 * The resilience an unattended `gnomon task` runs with: the transport grace
 * is `task_transport_grace_ms` when declared; else `transport_grace_ms` when
 * declared; else 180 s. A refused socket on this machine still gets the
 * short grace unless one of the two is declared (callEndpointWithRetry).
 */
export function taskResilience(r: ResolvedResilience): ResolvedResilience {
  if (r.task_transport_grace_declared) {
    return { ...r, transport_grace_ms: r.task_transport_grace_ms, transport_grace_declared: true };
  }
  if (r.transport_grace_declared) return r;
  return { ...r, transport_grace_ms: r.task_transport_grace_ms };
}

/** `[resilience] first_token_timeout_ms` on a route target: absent when off, so an undeclared surface builds the target it always did. */
function firstTokenOf(r: ResolvedResilience): { firstTokenMs?: number } {
  return r.first_token_timeout_ms > 0 ? { firstTokenMs: r.first_token_timeout_ms } : {};
}

/** `[resilience] min_stream_tokens_per_sec` on a route target: absent when undeclared so existing route snapshots stay unchanged. */
function minStreamTpsOf(r: ResolvedResilience): { minStreamTps?: number } {
  return r.min_stream_tps_declared ? { minStreamTps: r.min_stream_tokens_per_sec } : {};
}

export function resolveResilience(config: GnomonConfig): ResolvedResilience {
  const r = (config.config as { resilience?: Record<string, unknown> } | undefined)
    ?.resilience;
  const num = (v: unknown, d: number) =>
    typeof v === "number" && isFinite(v) && v >= 0 ? v : d;
  return {
    // 1 attempt means "try once, do not retry" — the behaviour before this
    // existed, and still the value a surface can choose.
    attempts: Math.max(1, Math.floor(num(r?.attempts, 3))),
    backoff_ms: Math.floor(num(r?.backoff_ms, 500)),
    request_timeout_ms: Math.max(1000, Math.floor(num(r?.request_timeout_ms, 300_000))),
    // 60s rides out the transient provider blips that are actually observed —
    // the one that prompted this lasted 54 — while staying far inside a
    // 900s harness wall. It is spent at most once per turn, because an
    // endpoint that is still unreachable afterwards ends the turn.
    transport_grace_ms: Math.floor(num(r?.transport_grace_ms, 60_000)),
    transport_grace_declared: num(r?.transport_grace_ms, -1) >= 0,
    task_transport_grace_ms: Math.floor(num(r?.task_transport_grace_ms, TASK_TRANSPORT_GRACE_MS)),
    task_transport_grace_declared: num(r?.task_transport_grace_ms, -1) >= 0,
    // 300 s of silence: the longest gap a live stream is seen to leave is a
    // reasoning model thinking with its reasoning hidden, and Codex's
    // stream_idle_timeout_ms defaults to the same figure for that reason.
    stream_idle_timeout_ms: Math.max(1000, Math.floor(num(r?.stream_idle_timeout_ms, 300_000))),
    // 30 minutes. Generous on purpose: this is not the guard, the idle timeout
    // is. It stops a reply that never ends, which no idle clock can see.
    stream_total_timeout_ms: Math.max(
      1000,
      Math.floor(num(r?.stream_total_timeout_ms, 1_800_000))
    ),
    // Off unless declared. H3 R1 (2026-11-06) lost 4 of its 14 capped cells
    // mostly to provider first-token stalls: one request waited out the 300 s
    // request timeout, and its retry got its first token at 537 s.
    first_token_timeout_ms: Math.floor(num(r?.first_token_timeout_ms, 0)),
    min_stream_tokens_per_sec: num(r?.min_stream_tokens_per_sec, 8),
    min_stream_tps_declared: num(r?.min_stream_tokens_per_sec, -1) >= 0,
  };
}

/**
 * Resolved [loop]: the numbers that decide when a turn stops, is nudged, or is
 * pushed to converge.
 *
 * Every one of these was a TypeScript constant until now, which broke the one
 * sentence the whole design exists to earn. From this repo's own
 * docs/HARNESS-RESEARCH-RECONCILIATION.md: all 114 session records in the
 * surviving benchmark arm carry `surface=be52a8a14db8` while the mechanism that
 * ended a large share of those runs -- `NUDGE_AFTER_IDLE = 12` -- was invisible
 * to that hash. "Today 12 can become 40 without moving a byte of the manifest."
 * Two checkouts with identical surface hashes on two gnomon builds behaved
 * differently and nothing in the record could say so.
 */
export interface ResolvedLoop {
  /**
   * Consecutive blank completions tolerated before the turn is called finished.
   *
   * Bounded so a model that has genuinely stopped producing cannot spin out the
   * budget, but not so tight that one blank ends a turn with steps to spare.
   * Measured: one nudge is survivable (10/14 trials pass), two is not (1/11).
   */
  max_consecutive_empty: number;
  /**
   * Consecutive replies whose tool calls could not be used, tolerated before
   * the turn is ended with `stop_reason: "malformed"`.
   *
   * "Could not be used" means every call in the reply had arguments that were
   * not a JSON object, or named a tool this role was not offered; or the reply
   * wrote its call out as markup in the text; or the endpoint itself failed to
   * parse the call the model emitted. Each such reply is answered with what was
   * wrong and the model is asked to re-issue the call -- a repair turn. Any
   * usable reply resets the count.
   *
   * Local Qwen-family models behind llama.cpp or Ollama produce all four shapes
   * when the chat template and the endpoint's tool parser disagree. Without a
   * bound the repair turns ran until the step wall. NOT VERIFIED: 2 is not a
   * measured optimum; it is "re-ask twice", the same order as the other
   * re-ask bounds in this block.
   */
  max_consecutive_malformed: number;
  /** How many run notes are kept and replayed. Oldest fall off first. */
  max_run_notes: number;
  /**
   * `converge_after` applied to a role that holds no tool which can change
   * anything, when the surface declared none of its own.
   *
   * Measured on a real read-only audit of a 229-file repository: 65 tool calls,
   * 54 of them reads, stop_reason step_wall, and no answer at all. A role whose
   * only possible output is a report has no reason to explore to the wall.
   * 0 disables it, which is the behaviour before the default existed.
   */
  read_only_converge_after: number;
  /**
   * Refusals of one tool, across all of its calls, before the loop says out
   * loud that the policy may be wrong.
   *
   * Measured on a greenfield run: 8 bash calls, 8 refusals, a stall, nothing
   * built -- an allow-list written `'...\\s'` in a TOML literal string compiles
   * and matches no command, so auditSurface cannot catch it.
   */
  all_refused_notice: number;
  /**
   * Tool calls one leg may make when a role declares no `max_steps`.
   *
   * A role's own `max_steps` in roles.toml still wins; this is only the value
   * used when it is silent. It was invisible before it was declarable: a
   * session read roles.toml, concluded "plan has no step limit", and then hit
   * this number.
   */
  max_steps: number;
  /**
   * Legs before the wall: `max_steps_total` defaults to `max_steps * legs`.
   *
   * `max_steps` was a wall, so a long task ended mid-sentence and an operator
   * had to notice and re-prompt. In a session left running for hours nobody is
   * watching to do that, so it is a checkpoint: the harness compacts and
   * continues. 1 restores the old stop-at-the-first-checkpoint behaviour.
   */
  legs: number;
  /** Consecutive identical tool calls that mean the model is going in circles. */
  stall_repeats: number;
  /**
   * Calls without a write before the anti-flailing nudge fires, and re-fires.
   * 12 by default, as in every release before; 0 turns it off (since v0.4.4).
   *
   * It stays on because the measurement that would switch it off says not
   * to: LG1 (2026-11-06, pre-registered, local RTX lane) ran the nudge-off
   * build against v0.4.2 and solved 18 vs 18 while spending 1.43x the local
   * tokens [95% 1.04, 2.15], breaching its 1.20 guard -- verdict "regresses";
   * the nudge-off arm sent 0 nudged requests to the old build's 547
   * (the LG1 study, 2026-11).
   * On hosted models H3's nudge-off recipe arm (R2 vs R1) showed nothing
   * either way (+0.017 hidden-test fraction [-0.095, +0.138]). N1's futility
   * stop (35 vs 37 of 61) and S1 (15 vs 19) say the nudge does not raise
   * solves; LG1 says removing it costs tokens. Not shown either way, so the
   * default does not move.
   *
   * `stall_repeats` catches a model repeating one call verbatim; it does not
   * catch the other measured failure -- many *different* diagnostic calls, none
   * of them a write. On `git-multibranch` gnomon ran a hundred distinct
   * read-only commands over twenty minutes and still failed; the fast harnesses
   * gave up in four. Persistence wins hard-but-solvable tasks, so this is a
   * nudge and not a wall.
   */
  nudge_after_idle: number;
  /**
   * Calls between convergence re-pushes once `converge_after` is reached.
   *
   * The first version re-fired every `max_steps` (~28), which in a short run --
   * a weak model under an external clock reaches only ~45 calls before being
   * killed -- fired once and then never again. A single "submit what you have"
   * is easy to ignore.
   */
  converge_refire: number;
}

/**
 * The compiled-in values, kept in ONE place.
 *
 * prompt_loop.ts re-exports these under their old constant names rather than
 * repeating the numbers, because a default written twice is a setting with two
 * values: `modelTimeoutMs` hardcoded 120_000 while resolveResilience defaulted
 * to 300_000, and the same surface got whichever path happened to ask.
 */
export const LOOP_DEFAULTS: ResolvedLoop = {
  max_consecutive_empty: 3,
  max_consecutive_malformed: 2,
  max_run_notes: 40,
  read_only_converge_after: 0.6,
  all_refused_notice: 3,
  max_steps: 12,
  legs: 8,
  stall_repeats: 3,
  nudge_after_idle: 12,
  converge_refire: 6,
};

/**
 * Read [loop] from config.toml.
 *
 * Defaults are exactly the constants this replaces, so no existing surface
 * changes behaviour and no existing hash starts meaning something new. What
 * changes is that a surface CAN now say -- and when it says, the hash moves.
 *
 * NOT VERIFIED: no run has been measured before and after this. It is a
 * correctness change to what the surface hash covers, not a tuning change, and
 * it is not evidence that any of these numbers is the right one.
 *
 * Known limit, published rather than papered over: three loop behaviours are
 * still compiled in and still outside the hash -- `STALL_WINDOW` (8) and
 * `STALL_DISTINCT` (2), which govern the A-B-A-B alternation test, and the TEXT
 * of the nudge and convergence messages, which the reconciliation doc names
 * alongside the numbers. So "[loop] declares the loop" is true of these ten and
 * of nothing else yet.
 */
export function resolveLoop(config: GnomonConfig): ResolvedLoop {
  const l = (config.config as { turn?: Record<string, unknown> } | undefined)?.turn;
  const num = (v: unknown, d: number) =>
    typeof v === "number" && isFinite(v) && v >= 0 ? v : d;
  const d = LOOP_DEFAULTS;
  return {
    // 0 is legal and means "one blank ends the turn": never re-ask.
    max_consecutive_empty: Math.floor(num(l?.max_consecutive_empty, d.max_consecutive_empty)),
    // 0 is legal too: the first unusable reply ends the turn, with no repair.
    max_consecutive_malformed: Math.floor(
      num(l?.max_consecutive_malformed, d.max_consecutive_malformed)
    ),
    // Floored at 1, not 0. `pushNote` keeps the tail with `slice(-limit)`, and
    // `[1,2,3].slice(-0)` returns the WHOLE array -- checked in node, not in a
    // test -- so a bound of zero would silently mean no bound at all. A setting
    // that reads as "keep none" and does the opposite is the failure this file
    // exists to prevent.
    max_run_notes: Math.max(1, Math.floor(num(l?.max_run_notes, d.max_run_notes))),
    // A fraction of the step budget, so clamped to it. 0 means never.
    read_only_converge_after: Math.min(
      1,
      num(l?.read_only_converge_after, d.read_only_converge_after)
    ),
    all_refused_notice: Math.floor(num(l?.all_refused_notice, d.all_refused_notice)),
    // Floored at 1 because 0 makes max_steps_total 0, which is the wall on the
    // first call: the turn ends before any tool runs. A role that really wants
    // that already has max_steps_total = 0 in roles.toml, where it is one role's
    // decision rather than every role's.
    max_steps: Math.max(1, Math.floor(num(l?.max_steps, d.max_steps))),
    legs: Math.max(1, Math.floor(num(l?.legs, d.legs))),
    // Floored at 1 for the same class of reason as max_run_notes: the stall test
    // is `recentCalls.slice(-stall_repeats).every(...)`, and at 0 that is
    // `[].every(...)`, which is `true`. Zero would declare a stall on the first
    // tool call of every turn.
    stall_repeats: Math.max(1, Math.floor(num(l?.stall_repeats, d.stall_repeats))),
    // 0 is off, as 0 is "never" for read_only_converge_after.
    // Any other number is "calls since the last one", floored at 1.
    // `[turn] prompt_profile = "unattended"` or `"peer"` (long_task_profile.ts)
    // makes the undeclared value 0: no winning long-task harness nudges (research note
    // 07). A declared number still wins.
    nudge_after_idle: ((n) => (n === 0 ? 0 : Math.max(1, Math.floor(n))))(
      num(l?.nudge_after_idle, resolvePromptProfile(config) !== "default" ? 0 : d.nudge_after_idle)
    ),
    // "Calls since the last one", so 0 would fire on every single call and
    // turn a push into a wall of system messages.
    converge_refire: Math.max(1, Math.floor(num(l?.converge_refire, d.converge_refire))),
  };
}

/**
 * How `gnomon task --deadline` spends its wall-clock budget: `[turn]
 * deadline_notes` and `[turn] deadline_margin_ms`. Read only when a deadline
 * is given, so a surface that declares them and a run without a deadline
 * behave exactly as before.
 */
export interface ResolvedDeadline {
  /**
   * Fractions of the budget, in (0, 1), sorted. When the turn has used one,
   * the next model request carries one short note of the time left, on the
   * steering channel (a system message mid-turn; a user message marked
   * `[gnomon]` where `steer_role = "user"`). [] sends none.
   */
  notes: number[];
  /**
   * How far before the deadline the turn stops itself, and how far inside it
   * a bash command's timeout is clamped. Capped at a tenth of the budget, so
   * a short deadline keeps most of its time.
   */
  margin_ms: number;
  /**
   * `[turn] deadline_note` (long_task_profile.ts): the note's wording.
   * "plan", the default, is §31's text; "none" sends no time note (notes is
   * [], the self-stop stays); "continue" sends one note at 0.8
   * saying to keep going, and `notes` is then [0.8]; "upfront" states the
   * budget once in the first request and `notes` is []. Temporary, for SW1.
   */
  style: DeadlineNoteStyle;
}

export const DEADLINE_DEFAULTS: ResolvedDeadline = { notes: [0.5, 0.8], margin_ms: 12_000, style: "plan" };

export function resolveDeadline(config: GnomonConfig): ResolvedDeadline {
  const t = (config.config as { turn?: Record<string, unknown> } | undefined)?.turn;
  const raw = t?.deadline_notes;
  const notes = Array.isArray(raw)
    ? [...new Set(raw.filter((x): x is number => typeof x === "number" && x > 0 && x < 1))].sort((a, b) => a - b)
    : DEADLINE_DEFAULTS.notes;
  const m = t?.deadline_margin_ms;
  const margin_ms = typeof m === "number" && isFinite(m) && m >= 0 ? Math.floor(m) : DEADLINE_DEFAULTS.margin_ms;
  const style = resolveDeadlineNoteStyle(config);
  return {
    notes: style === "continue" ? [...CONTINUE_NOTE_AT] : style === "none" || style === "upfront" ? [] : notes,
    margin_ms,
    style,
  };
}

/**
 * Read a `--deadline` / `GNOMON_DEADLINE` value: whole or fractional seconds
 * from now, or an ISO 8601 time. Returns the epoch milliseconds it names, or
 * an error saying why it is not one. A time already past is an error: a run
 * started after its own deadline has nothing to spend.
 */
export function parseDeadline(value: string, now: number = Date.now()): { at: number } | { error: string } {
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) {
    const secs = Number(v);
    if (!(secs > 0)) return { error: `--deadline ${v}: a deadline of 0 seconds leaves nothing to run in` };
    return { at: now + Math.round(secs * 1000) };
  }
  // An ISO time names its zone or it is not one moment: "2026-11-05T12:00"
  // means a different instant on every machine.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(v)) {
    const at = Date.parse(v);
    if (Number.isNaN(at)) return { error: `--deadline ${v}: not a valid time` };
    if (at <= now) return { error: `--deadline ${v}: that time has already passed` };
    return { at };
  }
  return {
    error:
      `--deadline ${v}: give seconds from now (e.g. 1800) or an ISO 8601 time with a zone ` +
      `(e.g. 2026-11-05T12:30:00Z)`,
  };
}

/** The option orders a shadow question can be asked in. */
export const SHADOW_ORDERS = ["fwd", "rev"] as const;
export type ShadowOrder = (typeof SHADOW_ORDERS)[number];

/** A resolved [shadow] block. */
export interface ResolvedShadow {
  /** True only when declared AND there is a usable url to ask */
  enabled: boolean;
  url: string;
  abort: string[];
  role: string[];
  approval: string[];
  orders: ShadowOrder[];
  timeout_ms: number;
  abort_timeout_ms: number;
}

/**
 * No url by default. A shadow server is somebody's infrastructure, not a
 * property of the harness, and a built-in port would be a guess that points
 * every surface that says `enabled = true` at whatever happens to listen there.
 *
 * Both orders by default. The bench found every decision model flips its top
 * answer on more than 10% of items for some task when the options are
 * reversed, so a single-order record cannot be read on its own.
 */
export const SHADOW_DEFAULTS: ResolvedShadow = {
  enabled: false,
  url: "",
  abort: [],
  role: [],
  approval: [],
  orders: ["fwd", "rev"],
  timeout_ms: 1500,
  abort_timeout_ms: 3000,
};

const SHADOW_KEYS = Object.keys(SHADOW_DEFAULTS);

export function validShadowUrl(u: string): boolean {
  try {
    const p = new URL(u);
    return p.protocol === "http:" || p.protocol === "https:";
  } catch {
    return false;
  }
}

/** Read [shadow] from config.toml. Off unless declared, and off without a url. */
export function resolveShadow(config: GnomonConfig): ResolvedShadow {
  const s = (config.config as { shadow?: Record<string, unknown> } | undefined)?.shadow;
  const d = SHADOW_DEFAULTS;
  const names = (v: unknown, dflt: string[]) =>
    Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim() !== "")
      ? [...new Set((v as string[]).map((x) => x.trim()))]
      : dflt;
  const ms = (v: unknown, dflt: number) =>
    typeof v === "number" && isFinite(v) && v > 0 ? Math.floor(v) : dflt;
  const url = typeof s?.url === "string" && validShadowUrl(s.url) ? s.url : d.url;
  const orders = Array.isArray(s?.orders)
    ? [
        ...new Set(
          (s!.orders as unknown[]).filter(
            (o): o is ShadowOrder =>
              typeof o === "string" && (SHADOW_ORDERS as readonly string[]).includes(o)
          )
        ),
      ]
    : d.orders;
  return {
    enabled: s?.enabled === true && url !== "",
    url,
    abort: names(s?.abort, d.abort),
    role: names(s?.role, d.role),
    approval: names(s?.approval, d.approval),
    orders,
    timeout_ms: ms(s?.timeout_ms, d.timeout_ms),
    abort_timeout_ms: ms(s?.abort_timeout_ms, d.abort_timeout_ms),
  };
}

/**
 * A TOML document with one top-level table (and its sub-tables) cut out.
 *
 * Line-based on purpose: it has to give the same bytes on every machine for the
 * same input, and it only ever has to recognise table headers, which TOML puts
 * on lines of their own.
 */
export function stripTomlTable(text: string, table: string): string {
  const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/;
  const out: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    const m = header.exec(line);
    if (m) inside = m[1] === table || m[1]!.startsWith(`${table}.`);
    if (!inside) out.push(line);
  }
  return out.join("\n");
}

/**
 * The surface hash with config.toml's [shadow] table cut out.
 *
 * A shadow changes what is recorded, not what the agent does, and a decision
 * model's calibration is bound to the surface it was fitted on. Keying it on
 * the full hash would make switching a shadow on, or naming one more model, a
 * new calibration cell, and no shadow-on surface could ever match the
 * shadow-off runs it is compared against. Same algorithm as recomputeManifest;
 * a surface with no [shadow] table gives exactly its surface hash.
 */
export function shadowFreeSurfaceHash(gnomonDir: string): string {
  const { manifest } = recomputeManifest(gnomonDir);
  const h = createHash("sha256");
  for (const source of manifest) {
    let sha = source.sha256;
    if (source.path === ".gnomon/config.toml" && sha !== null) {
      try {
        const text = readFileSync(join(gnomonDir, "config.toml"), "utf8");
        const stripped = stripTomlTable(text, "shadow");
        if (stripped !== text) sha = createHash("sha256").update(stripped).digest("hex");
      } catch {
        // Unreadable now, readable a moment ago: keep the manifest's hash.
      }
    }
    h.update(source.path);
    h.update(":");
    h.update(sha ?? "null");
    h.update("\n");
  }
  return h.digest("hex");
}

/** A resolved [verify] block, or null when the surface declares none. */
export interface ResolvedVerify {
  command: string;
  after: "write" | "change" | "always";
  max_rounds: number;
  /**
   * Reject a test that would have passed before the turn wrote it.
   *
   * A test is only worth having if it FAILS on the code as it was and PASSES on
   * the code as it is. Measured on this harness: a model wrote a test meeting
   * that bar 1 time in 9, and three of the nine asserted the BUG as the
   * contract -- tests that pass today and block the correct fix tomorrow.
   *
   * Telling the model to write good tests is instruction. Running the new test
   * against the pre-turn code and refusing it if it passes is capability, which
   * is the side of that line this harness is supposed to be on.
   *
   * Off by default: it re-runs the check once more per turn, and a surface that
   * has not asked for it should not pay that.
   */
  test_must_fail_first: boolean;
  /** Optional fresh verifier-owned JUnit output. Invalid declarations stay fail-closed. */
  report?: string;
  /** Which paths count as tests. Globs, matched against the repo-relative path. */
  test_paths: string[];
  /** `[verify] timeout_seconds`, when declared and valid (verify_run.ts). */
  timeout_seconds?: number;
  /** `[verify] setup`: once per fresh worktree, before the first check. */
  setup?: string;
  /** Whether the network is open for `setup`: "registry", else "none". */
  setup_network?: "none" | "registry";
  /** `[verify] setup_timeout_seconds`, when declared and valid. */
  setup_timeout_seconds?: number;
  /** The effective exit-code table (preset, then `[verify.exit_map]`), when declared. */
  exit_map?: ExitMap;
  /** The preset named by `[verify] contract`, when valid. */
  contract?: VerifyContract;
  /** `[verify] regressed_hand_back = true`. */
  regressed_hand_back?: true;
  /** `[verify] protects`, the non-empty strings of it, when any (verify_protects.ts). */
  protects?: string[];
  /** `[verify] exit_on_fail = true` (#235). */
  exit_on_fail?: true;
  /** `[verify] record_detail = true` (#235); `exit_on_fail` implies it. */
  record_detail?: true;
  /** `[verify] require_change = true` (#273). */
  require_change?: true;
  /** `[verify] require_exec_after_last_write = true`. */
  require_exec_after_last_write?: true;
}

/** Whether `[verify] require_change = true` is declared (works with or without a verify command, #273). */
export function resolveVerifyRequireChange(config: GnomonConfig): boolean {
  const v = (config.policy as { verify?: Record<string, unknown> } | undefined)?.verify;
  return v?.require_change === true;
}

/** Whether `[verify] require_exec_after_last_write = true` is declared. */
export function resolveVerifyRequireExecAfterWrite(config: GnomonConfig): boolean {
  const v = (config.policy as { verify?: Record<string, unknown> } | undefined)?.verify;
  return v?.require_exec_after_last_write === true;
}

/** A positive, finite number of seconds, or undefined. */
function positiveSeconds(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

/**
 * Read [verify] from policy.toml.
 *
 * Returns null unless a command is declared, so every call site can treat "no
 * gate" as the ordinary case rather than a special one.
 */
export function resolveVerify(config: GnomonConfig): ResolvedVerify | null {
  const v = (config.policy as { verify?: Record<string, unknown> } | undefined)?.verify;
  const command = typeof v?.command === "string" ? v.command.trim() : "";
  if (!command) return null;
  const after =
    v?.after === "always" ? "always" : v?.after === "change" ? "change" : "write";
  const rounds = typeof v?.max_rounds === "number" ? v.max_rounds : 1;
  return {
    command,
    after,
    // Zero is a legitimate setting: run the check, report it, never hand the
    // turn back. Negative is not.
    max_rounds: Math.max(0, Math.floor(rounds)),
    test_must_fail_first: v?.test_must_fail_first === true,
    ...(v?.report !== undefined ? {report: typeof v.report === "string" ? v.report : ""} : {}),
    test_paths:
      Array.isArray(v?.test_paths) && v.test_paths.length > 0
        ? (v.test_paths as string[])
        : ["**/test_*.py", "**/*_test.py", "**/*.test.ts", "**/*.test.js", "**/tests/**"],
    // Opt-in keys are present only when declared, so a surface without them
    // resolves to exactly the object it always did.
    ...(positiveSeconds(v?.timeout_seconds) !== undefined ? { timeout_seconds: positiveSeconds(v?.timeout_seconds) } : {}),
    ...(typeof v?.setup === "string" && v.setup.trim()
      ? { setup: v.setup.trim(), setup_network: v.setup_network === "registry" ? ("registry" as const) : ("none" as const) }
      : {}),
    ...(positiveSeconds(v?.setup_timeout_seconds) !== undefined
      ? { setup_timeout_seconds: positiveSeconds(v?.setup_timeout_seconds) }
      : {}),
    ...(() => {
      const r = resolveExitMap({ exit_map: v?.exit_map, contract: v?.contract });
      return r ? { exit_map: r.map, ...(r.contract ? { contract: r.contract } : {}) } : {};
    })(),
    ...(v?.regressed_hand_back === true ? { regressed_hand_back: true as const } : {}),
    ...(v?.exit_on_fail === true ? { exit_on_fail: true as const } : {}),
    ...(v?.record_detail === true || v?.exit_on_fail === true ? { record_detail: true as const } : {}),
    ...(v?.require_change === true ? { require_change: true as const } : {}),
    ...(v?.require_exec_after_last_write === true ? { require_exec_after_last_write: true as const } : {}),
    ...(Array.isArray(v?.protects) && v.protects.some((g) => typeof g === "string" && g.trim())
      ? { protects: (v.protects as unknown[]).filter((g): g is string => typeof g === "string" && g.trim() !== "").map((g) => g.trim()) }
      : {}),
  };
}

/**
 * The project's own check, read off the files that declare it.
 *
 * `init` shipped [verify] commented out, so a surface nobody edited had no
 * gate at all: every turn that ended "done" was a belief nobody checked.
 * Measured 2026-09-29 on a 112-call interactive turn in a medical-device
 * repository -- the repo had `pnpm run verify`, the surface declared nothing,
 * and the agent re-ran the check by hand a dozen times through `| tail`, which
 * reports tail's exit status rather than the check's.
 *
 * Only a command the project already declares is returned; nothing is invented.
 * Order is most-specific first: a script literally named `verify` or `check`
 * is the project saying what "works" means, `test` is the fallback.
 */
export function detectVerifyCommand(root: string): string | null {
  const has = (f: string) => existsSync(join(root, f));
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    let scripts: Record<string, unknown> = {};
    try {
      scripts = (JSON.parse(readFileSync(pkgPath, "utf-8")).scripts ?? {}) as Record<string, unknown>;
    } catch {
      scripts = {};
    }
    const runner = has("pnpm-lock.yaml")
      ? "pnpm"
      : has("yarn.lock")
        ? "yarn"
        : has("bun.lockb") || has("bun.lock")
          ? "bun"
          : "npm";
    for (const name of ["verify", "check", "test"]) {
      const body = scripts[name];
      if (typeof body !== "string" || !body.trim()) continue;
      // npm's placeholder exits 1 by design; declaring it would fail every turn.
      if (/no test specified/.test(body)) continue;
      return runner === "npm" && name === "test" ? "npm test" : `${runner} run ${name}`;
    }
  }
  if (has("Cargo.toml")) return "cargo test";
  if (has("go.mod")) return "go test ./...";
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.cfg") || has("tox.ini")) {
    return "pytest -q";
  }
  const makefile = join(root, "Makefile");
  if (existsSync(makefile)) {
    try {
      if (/^test\s*:/m.test(readFileSync(makefile, "utf-8"))) return "make test";
    } catch {
      /* unreadable Makefile: declare nothing */
    }
  }
  return null;
}

/**
 * Recompute the manifest from the .gnomon/ tree on disk.
 * Used for drift detection: compare against the cached manifest.
 * Returns a fresh Manifest suitable for comparison.
 *
 * It took a `build` parameter until this commit and never read it. Six call
 * sites passed the literal "0.1.0", which read as if the returned manifest were
 * stamped with a version — it is not, and the return type never carried one.
 * A dead argument that looks like provenance is worse than no argument in a
 * codebase whose subject is provenance, so it is gone rather than defaulted.
 * The build string a record actually carries comes from harnessBuild().
 */
export function recomputeManifest(baseDir: string): {
  manifest: SourceEntry[];
  surface_hash: string;
} {
  const existing = collectSurface(baseDir);
  const existingMap = new Map<string, SourceEntry>();
  for (const s of existing) {
    existingMap.set(s.path, s);
  }

  const sources: SourceEntry[] = [];

  // 1. All canonical surface paths (present or absent)
  for (const path of SURFACE_PATHS) {
    const existing = existingMap.get(path);
    sources.push(existing ?? { path, sha256: null });
  }

  // 2. Additional files not in SURFACE_PATHS (profiles/, skills/, etc.)
  for (const s of existing) {
    const isCanonical = (SURFACE_PATHS as readonly string[]).includes(s.path);
    if (!isCanonical) {
      if (!sources.some((ss) => ss.path === s.path)) {
        sources.push(s);
      }
    }
  }

  // Sort by path, byte-wise — NOT localeCompare.
  //
  // localeCompare is locale-sensitive: it orders punctuation differently under
  // different collations, so the same surface could hash differently on two
  // machines. That is the machine-scoped behaviour Rule 1 forbids, inside the
  // hash meant to prove behaviour is not machine-scoped. It also disagreed
  // with gnomon-surface's byte-wise sort, so the two implementations of the
  // same hash returned different values for the same directory.
  sources.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return { manifest: sources, surface_hash: manifestHash(sources) };
}

/**
 * The surface hash of a manifest: sha256 over `path:sha256\n` per source, in
 * byte-wise path order. Exported so a caller can name the hash a change WILL
 * produce before making it -- `gnomon skill accept` records its decision
 * before it moves the file.
 */
export function manifestHash(sources: SourceEntry[]): string {
  const sorted = [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = createHash("sha256");
  for (const source of sorted) {
    hash.update(source.path);
    hash.update(":");
    if (source.sha256) {
      hash.update(source.sha256);
    } else {
      hash.update("null");
    }
    hash.update("\n");
  }
  return hash.digest("hex");
}
