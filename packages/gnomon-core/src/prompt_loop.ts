/**
 * gnomon-core: Interactive prompt loop
 *
 * Reads user input from stdin, infers role, calls model API,
 * displays results with outcome buckets.
 *
 * Uses Ollama (localhost:11434) by default. Configurable via
 * GNOMON_MODEL_URL env var.
 */

import * as readline from "node:readline";
import { spawn, type ChildProcess } from "node:child_process";
import { safeGit } from "./git_safe.js";
import { checkCitations } from "./citations.js";
import { mustFailFirst, readVerifyExit, readVerifyRun } from "./must_fail_first.js";
import { runReportPhase, evaluateReportGate, evaluateTurnReport, type ReportGate, type CriterionTest } from "./verify_criterion.js";
import { runVerifySetup, verifyContext } from "./verify_run.js";
import { changedProtected, changedProtectedSnapshots, protectedHandBack, snapshotProtected } from "./verify_protects.js";
import { resolve, dirname, join, basename, sep, relative } from "node:path";
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, realpathSync, renameSync } from "node:fs";
import { readRegular } from "./root_fs.js";
import { createHash } from "node:crypto";
import { buildResponsesPayload, classifyStreamBody, isResponsesUrl, openAiModelsUrl, parseOpenAiModelIds, parseResponsesObject, readResponsesStream } from "./openai_responses.js";
import { applyEndpointAuthHeaders, resolveEndpointAuthWithRenewal } from "./endpoint_auth.js";
import { gnomonDataDir } from "./credentials.js";
import { sayOnce, noticeKey, isAttention } from "./startup_notes.js";
import { plain as stripAnsi } from "./width.js";
import { fileURLToPath } from "node:url";
import {
  GnomonConfig,
  RouteTarget,
  routeRole,
  listRoles,
  listProfiles,
  resolveContext,
  resolveMasking,
  resolveDigest,
  resolveLegLedger,
  resolveCompactOnKvPct,
  resolveSideOps,
  resolveCompactionOffload,
  resolveBranchOnEntropy,
  type ResolvedBranchOnEntropy,
  resolveMaxToolOutputBytes,
  OLLAMA_NUM_CTX_DEFAULT,
  resolveBootstrap,
  defaultContextWindow,
  resolveVerify,
  resolveVerifyRequireChange,
  resolveVerifyRequireExecAfterWrite,
  detectVerifyCommand,
  resolveResilience,
  resolveExtraRoots,
  resolveExec,
  resolveApprovalGate,
  resolveSandboxLevel,
  resolveChain,
  resolveChainGate,
  type ChainGate,
  declaredKeyVars,
  resolveLoop,
  resolveMaxLines,
  LOOP_DEFAULTS,
  Compaction,
  resolveUi,
  resolveEndpoint,
  resolveRouting,
  recomputeManifest,
  routeInput,
  ResolvedRouting,
  RoutingMode,
  listEndpoints,
  isLocalEndpoint,
  endpointClass,
  parseMetaFields,
  ResolvedUi,
  MetaField,
  META_FIELDS,
  COT_MODES,
  THINK_MODES,
  type ThinkMode,
  loadConfig,
  auditSurface,
  probeEndpointAuth,
  SurfaceProblem,
  EndpointConfig,
  roleWriteTarget,
  roleMirrorTarget,
  type RoleWriteTarget,
  reloadConfig,
  endpointKind,
  resolveDeadline,
  taskResilience,
  workRootOf,
  steerRoleOf,
  resolveBrowserPolicy,
  resolveComputerUsePolicy,
  type EscalateTrigger,
  type EscalateRoute,
} from "./config.js";
import { thinkCapNote, thinkCapRecord, resolveThinkCap, type ThinkCapCounters } from "./think_cap.js";
import { Progress, renderExchange, splitThinking, paint, THEMES, glyphsOf, terminalThemeSequence,
  safeForPrompt, traceLines, isToolTagStub, isEmptyReasoning, terminalWidth, summaryResult, fitRow, metaText, wordWrap,
} from "./render.js";
import {
  boxedActive, boxCtx, startupCard, statusRule, promptGlyph, turnHeader, turnFooter,
  railLine, swatch, panelHeader, tintRows, panelsTinted, type BoxCtx,
} from "./boxed.js";
export { isLocalEndpoint } from "./config.js";
import {
  digestToolOutputSideOp,
  extractDeterministicFailureLines,
} from "./side_ops.js";
import { redactToolOutputByDataClasses } from "./data_classes.js";
import {
  Todo,
  buildToolSet,
  executeTool,
  packageIndexOf,
  type SurfaceDrift,
  needsApproval,
  readonlyBashExempt,
  ToolContext,
  ToolOutcome,
  ApprovalRequest,
  Approver,
  SandboxLevel,
  ApprovalGate,
  SurfaceConsent,
  RunNote,
  concurrentSafe,
  createSpillSink,
  ARGS_TRUNCATED,
  ARGS_MALFORMED,
  type SpillSink,
  DIFF_ELIDED,
  osSandboxSummary,
  osSandboxForbid,
  gnomonInstallWritable,
  gnomonInstallReadRoots,
  loadOsSandboxProbe,
  DEADLINE_ABORT,
} from "./tools.js";
import { RecordGuard, describeChanges, type TamperFinding } from "./record_guard.js";
import { pinSandbox, applySandboxPin, describeLoosening, type SandboxPin } from "./sandbox_pin.js";
import { pinCredentials, holdCredentials, heldNotice, type CredentialPin } from "./credential_pin.js";
import { StallSignals, STALL_SIGNAL_PATTERNS, normalizeCommand, type StallSignalCounters } from "./stall_signals.js";
import { JobTable, resolveEditShowChangedLines, scratchDirs, statSnapshot, statChangedPaths } from "./tools.js";
import { resolveSandboxProfile, sandboxProfileRecord } from "./sandbox_profile.js";
import { auditSecretsInRoot, secretsInRootRecord, surfaceFindingsFor } from "./secrets_in_root.js";
import { acquireRunLock } from "./run_lock.js";
import { JOB_TOOL, resolveSoftTimeout } from "./soft_shell.js";
import {
  resolveCompletionGate,
  nextGateStep,
  budgetLeft,
  buildChecklist,
  renderChecklist,
  renderNoCheck,
  renderFindings,
  reviewerInstruction,
  reviewerToolNames,
  chainStageInput,
  parseFindings,
  taskTextOf,
  changedPaths,
  type CompletionGateCounters,
  type CompletionGateState,
} from "./completion_gate.js";
import {
  resolveFinishGate,
  nextFinishStep,
  nextAdaptiveFinishStep,
  scanCaveats,
  caveatIds,
  auditFinish,
  renderFinishGate,
  renderFinishNoTool,
  FINISH_GATE_ROUNDS,
  FINISH_GATE_MIN_REMAINING,
  type FinishGateCounters,
  type FinishGateState,
  type FinishGateStep,
  type FinishAudit,
  type EvidenceCall,
} from "./finish_gate.js";
import {
  TEST_CMD_RE,
  checkPreImageDiscriminating,
  choosePhaseStepDownEffort,
  inspectDeadline,
  resolveHypFlags,
} from "./hyp_lab.js";
import {
  DELIVERABLE_FIRST_AT,
  deliverableNote,
  extractDeliverables,
  missingDeliverables,
  resolveDeliverableFirst,
} from "./deliverable_first.js";
import {
  continuationText,
  decideCheckpoint,
  dropCheckpoint,
  isTestCommand,
  passCount,
  resolveCheckpointGrind,
  restoreCheckpoint,
  roundDecision,
  takeCheckpoint,
  type CheckScore,
  type CheckSource,
  type TreeCheckpoint,
} from "./checkpoint_grind.js";
import {
  CallLedger,
  legBudget,
  overflowBudget,
  PRE_CALL_SAFETY,
  readUsageDetail,
  type CallObserver,
  type ModelCallsMeasured,
  type ModelCallsRecord,
  type TokenCalibration,
  type UsageDetail,
} from "./mediators.js";
import { estimateTokens, messageTokens, messagesTokens, type MessageTokenOptions } from "./message_tokens.js";
import { writeTamperRecord, compareWithCheckpoint, writeCheckpoint } from "./record_tamper.js";
import {
  promptCacheOn,
  promptCacheRefused,
  readCacheControlRefusal,
  refusePromptCache,
  withCacheBreakpoints,
} from "./prompt_cache.js";
import {
  FAILED_CODE,
  LiveRecord,
  failedNote,
  killedTurnAudit,
  onKillSignal,
  type KillSignal,
  type OpenTurn,
  type TurnLive,
  type TurnSoFar,
} from "./live_record.js";
import { connectMcp, type ImageAttachment, type McpRegistry } from "./mcp.js";
import { createBrowserTurnState, createTaintTurnState } from "./browser_policy.js";
import { AFTER_REFUSAL_REASON, AfterRefusalWindow, resolveAfterRefusal } from "./after_refusal.js";
import { governanceGapLine, governanceGaps, resolveLevels, resolveProtectedPaths } from "./governance.js";
import { settleMcpTools, toolsHash } from "./tools_hash.js";
import { resolveEditMode } from "./edit_hashline.js";
import {
  REASONING_EFFORT_FIELD,
  TODO_GATE_ROUNDS,
  envSnapshotNetworkLine,
  openTodos,
  renderTodoHandBack,
  resolvePackageIndex,
  resolveTodoGate,
  type EditMatchTier,
  type ReasoningEffort,
  type SamplingParam,
  type TodoGateCounters,
} from "./sweep_knobs.js";
import { harnessBuild } from "./build.js";
import {
  applyPromptProfile,
  deadlineNoteText,
  promptProfileBlock,
  upfrontBudgetText,
  resolvePromptProfile,
  type DeadlineNoteStyle,
} from "./long_task_profile.js";
import { mapBucket } from "./session.js";
import {
  loadSkills,
  loadProposedSkills,
  selectSkills,
  roleSkills,
  applySkills,
  skillBlock,
  skillInjected,
  isStubbed,
  inlineMaxTokens,
  skillId as skillIdOf,
  SKILLS_DIR,
  withWorkingContext,
  type Skill,
} from "./skills.js";
import { readSkillUsage, type SkillUsage } from "./skill_mine.js";
import { SkillUse, skillsUsedText, type SkillCounters } from "./skill_use.js";
import { AuditTrail, resolveAudit, type AuditKind } from "./audit.js";
import { announceAnchorBacklog } from "./anchor.js";
import {
  ShadowRecorder,
  SHADOW_BANNER_WAIT_MS,
  sumCoverage,
  type ShadowCoverage,
  type ShadowTurnEnd,
  type ShadowTurnInfo,
  type TurnShadow,
} from "./shadow.js";
import { recordDegradation, type DegradationSink } from "./degradation.js";
import {
  DEFAULT_MAX_VISION_FRAMES,
  maskObservations,
  pruneVisionFrames,
  resultLines,
  observationMeta,
  bootstrapSnapshot,
  bootstrapBlock,
  type BootstrapOutcome,
  type ObservationMeta,
} from "./context_hygiene.js";
import { rememberedWindow, resolveContextWindow, startWindowLookup, type ContextSource, type WindowResolution } from "./context_window.js";
import { knownHostedWindow } from "./known_windows.js";
import { explain, explainTopics, topicNames } from "./explain.js";
import { listProposals, proposalPaths } from "./proposals.js";
import { loadMemory, memoryIndexBlock, memoryRead, memoryId, MemoryUse, MEMORY_DIR, type MemoryCounters } from "./memory.js";
import { listItems as listInboxItems, getItem as getInboxItem, resolveId as resolveInboxId, transition as inboxTransition, recordInbox, openCount as openInboxCount, INBOX_NOTICE } from "./inbox.js";
import { listJobCheckpoints, readJobCheckpoint } from "./checkpoint.js";
import { readTeamState, postTeamTask, postTeamMessage } from "./team_board.js";
import { listRecipes } from "./recipes.js";
import { collectLocalNetworkSnapshot, formatNetworkTable } from "./network_monitor.js";
import { startLiveTerminalBridge, type LiveTerminalBridge } from "./live_bridge.js";
import { applyCredentials } from "./credentials.js";
import { assertContainableRoot, mcpSpawnDir, clampToDefaults, recordExecFloor, pinSessionRepository, type TrustOutcome } from "./trust.js";
import {
  resolveSessionStore,
  saveSession,
  loadSession,
  listSessions,
  SESSION_FORMAT,
  SessionSnapshot,
  SessionListEntry,
} from "./session_store.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single exchange: user input → model response → outcome */
export interface PromptExchange {
  turn: number;
  role: string;
  input: string;
  output: string;
  model: string;
  code: number;
  bucket: string;
  duration_ms: number;
  /** Prior turns carried into this call (excludes the current one) */
  context_turns?: number;
  /** Prior turns the window could not fit */
  context_dropped?: number;
  /** Estimated prompt tokens sent */
  context_tokens?: number;
  /**
   * Backend-reported tokens for the whole turn, summed over every model call
   * it took (a turn with six tool calls made seven). Absent when the backend
   * reports none.
   */
  usage?: TokenUsage;
  /** Tool calls executed during this turn */
  tool_steps?: number;
  /** One line per tool call, for the transcript */
  tool_log?: string[];
  /** Folded into the running summary; no longer replayed verbatim */
  folded?: boolean;
  /**
   * The reasoning behind `output`, kept only when an endpoint the role can
   * reach (its own, or its fallback) replays reasoning. DeepSeek's thinking mode with tools wants the
   * reasoning of EVERY earlier assistant message back, earlier user turns
   * included, or answers 400 -- so the second turn of a session needs the
   * first turn's. Replayed by buildMessages; the wire filter in callEndpoint
   * drops it for any endpoint that does not ask for it.
   */
  reasoning?: string;  /**
   * Why the turn ended, and the counters behind it.
   *
   * These were computed on every turn and then dropped on the interactive path:
   * they reached `gnomon task --json` and nothing else, so a person working in a
   * session could not see that a turn had stalled, hit the step wall, or been
   * cut off blank -- the three things they would most want to know. The record
   * shape should not depend on which entry point produced it.
   */
  stop_reason?: StopReason;
  stop_detail?: { steps?: number; max_steps_total?: number; repeats?: number; deadline?: string; budget_ms?: number; margin_ms?: number };
  counters?: TurnCounters;

}

/** State for the interactive prompt loop */
export type { Todo, RunNote };

export interface PromptState {
  config: GnomonConfig;
  /** What the boxed terminal folded out of the launch screen; `/status` prints it. */
  startup?: StartupFold;
  /**
   * Compaction since the last turn record (`summary_style = "structured"`).
   * The next turn stamps it on `counters.compaction` and clears it.
   */
  compaction?: CompactionCounters;
  exchanges: PromptExchange[];
  currentRole: string;
  /**
   * Watches gnomon's own record directories for changes gnomon did not make
   * (record_guard.ts). Created on the first tool call of the session, so its
   * baseline is the records as the session found them.
   */
  recordGuard?: RecordGuard;
  /**
   * An operator is at the terminal and will answer. Set by the interactive
   * loop only; `gnomon task` and chains leave it unset, which reads as
   * unattended. Selects the "This session" block of the system prompt.
   */
  interactive?: boolean;
  /** Resolved `[ui]`; /meta and /think edit this copy for the session only */
  ui?: ResolvedUi;
  /** Active background `gnomon remote` tunnel started via `/remote` or `/remote-control`. */
  remoteSession?: { child: ChildProcess; via: string; url?: string; startedAt: string };
  /** Loopback live terminal bridge mirroring this session to `/remote-control` clients. */
  liveBridge?: LiveTerminalBridge;
  /** Lazily starts the loopback live terminal bridge when `/remote` is invoked inside a live loop. */
  liveControl?: { ensureBridge: () => Promise<LiveTerminalBridge> };
  /** Optional promise the REPL awaits before redrawing the prompt (e.g. waiting for `/remote` QR). */
  pendingCommandWait?: Promise<void>;
  /**
   * Models already told about a prefix-cache miss this session. Said once per
   * model per session: the miss is a property of the endpoint, and repeating
   * it under every turn buried the trace it sat in. Every miss is still counted.
   */
  cacheMissSaid?: string[];
  /** Resolved `[routing]`; /mode edits this copy for the session only */
  routing?: ResolvedRouting;
  /** Surface-edit consent for this session, set by `/allow`. Default `strict`. */
  allow?: SurfaceConsent;
  /**
   * Session-scoped grants for the other two dials, set by `/network` and
   * `/sandbox`.
   *
   * The surface keeps its declared default; these lift it for THIS session
   * only, exactly as `/allow` and `/mode` already do. That is the difference
   * between a consent dial and a weaker policy: the committed default does not
   * move, the grant does not persist, and the operator granting it is a person
   * at a prompt rather than the model asking itself.
   *
   * Without them the only way to let an agent reach the network or another
   * repository was to quit, edit policy.toml, and start again -- which is not
   * governance, it is friction that gets worked around.
   */
  network?: boolean;
  sandbox?: SandboxLevel;
  /**
   * The sandbox the session started under (sandbox_pin.ts): a later reload
   * of the surface may tighten it, never loosen it. Set at the session's start.
   */
  sandboxPin?: SandboxPin;
  /**
   * Where the session's keys go, as it started (credential_pin.ts): a reload
   * that moves an endpoint's url or api_key_env, or an MCP server, is held.
   */
  credentialPin?: CredentialPin;
  /** Connected MCP servers, if the surface declares any. Set once at startup. */
  mcp?: McpRegistry;
  /**
   * Running summary of turns evicted from the window under
   * `compaction = "summary"`. Replaces them in the prompt.
   */
  summary?: string;
  /** Identifier this conversation is saved under */
  sessionId?: string;
  /**
   * Rotate to a fresh session, leaving the current snapshot on disk.
   *
   * Supplied by the loop, which owns the id and the persistence. A command
   * cannot rotate a session by itself without reaching into both.
   */
  newSession?: () => void;
  /** Load an earlier session into this one. Throws when the id is unknown. */
  switchSession?: (id: string) => void;
  /**
   * Models the backend has refused a tools array for. Remembered so the
   * rejection is paid once per session rather than on every turn.
   */
  noToolModels?: Set<string>;
  /**
   * Endpoint+model pairs that refused the output limit, and what was done: the
   * field renamed, or the limit dropped. Paid once per session, as above.
   */
  outputLimitAdapted?: Map<string, OutputLimitAdaptation>;
  /**
   * Endpoint+model pairs that refused a system message after the first, and
   * so get gnomon's mid-turn messages as user messages for the rest of the
   * session. Paid once per session, as above. See steerAsUser.
   */
  steerRoleAdapted?: Set<string>;
  /**
   * Endpoint+model pairs that declare no `replay_reasoning` and answered a
   * tool call with reasoning content, so they get it back from then on, for
   * the rest of the session (adaptReplayReasoning).
   */
  replayReasoningLearned?: Set<string>;
  /** Escalations ("local first, cloud rescue") made this session, against `[roles.<name>.escalate] max_handoffs`. */
  escalations?: number;
  /**
   * Endpoint+model pairs that refused a request because it carried
   * reasoning_content gnomon replayed by default. Replay stays off for them
   * for the rest of the session. Paid once per session, as above.
   */
  replayReasoningRefused?: Set<string>;
  /**
   * Provider prompt tokens against gnomon's estimate, per endpoint+model, as
   * the session has measured them. Kept and read only under `[context]
   * token_estimate = "calibrated"`, which sizes the turn's trims by it.
   */
  tokenCalibration?: TokenCalibration;
  /**
   * The same measurement under every mode: what a trim against a KNOWN window
   * reads (CallLedger.knownTrim). Never consulted for an unresolved window.
   */
  tokenMeasured?: TokenCalibration;
  /**
   * Server-issued session-affinity headers (e.g. `x-augur-session-id` or
   * `x-session-id`) keyed by endpoint URL, echoed back on subsequent turns of
   * this session only. Absent when no server emitted one.
   */
  engineSessionIds?: Map<string, { header: string; value: string }>;
  /**
   * The session checklist, as the `todo` tool last left it.
   *
   * Session state, not surface state: it lives in the saved conversation and
   * never in `.gnomon/`, because a list that changed on every turn would move
   * the surface hash on every turn and make it useless as an identifier.
   */
  todos?: Todo[];
  /** Notes this run kept about itself. Outside the surface, like sessions. */
  notes?: RunNote[];
  /**
   * The steps inside the most recently folded chunk, for `/expand`.
   *
   * Display state, not conversation state: it is never sent to the model and
   * never saved with the session. The audit trail is the durable record of
   * what ran — this only spares the operator a re-read of it.
   */
  lastFold?: FoldStep[];
  /**
   * The last turn's reasoning (`✻`) and prose (`●`) blocks, whole, for
   * `/expand think`. Display state like `lastFold`: never sent to the model,
   * never saved. Bounded by THINK_KEEP_BYTES.
   */
  lastThink?: { kind: "reasoning" | "prose"; text: string }[];
  /**
   * Where over-long tool output is written instead of being discarded.
   *
   * Session-scoped rather than turn-scoped on purpose: the sink numbers the
   * files it writes, and a fresh one per turn would renumber from 001 and
   * overwrite a file an earlier turn told the model to read.
   */
  spill?: SpillSink;
  /**
   * The environment snapshot, once `[context] bootstrap` has run for this
   * session: the block buildSystemPrompt appends, empty when the bootstrap
   * produced none (refused, failed, unavailable), so it is never re-run.
   * Undefined until then, and always on a surface that declares no bootstrap.
   */
  bootstrap?: { id: string; block: string };
}

/** The id this session saves under, or a placeholder before one is assigned. */
function sessionIdOf(state: PromptState): string {
  return state.sessionId ?? "(not started)";
}

/** The session's UI settings, resolving from the surface on first use. */
/** The launch screen of the boxed terminal, folded into one line. */
export interface StartupFold {
  /** Everything the launch printed that is detail only. */
  details: string[];
  /** The notices that matter, every time they apply, whether or not they were shown at launch. */
  notes: string[];
  /** The lines printed under the status line now: attention lines, and a notice the first time on this machine. */
  shown: string[];
}

/** Run `fn` with console.log collected into `sink`; with no sink, run it as it is. */
async function captureLog(sink: string[] | null, fn: () => Promise<void> | void): Promise<void> {
  if (!sink) {
    await fn();
    return;
  }
  const orig = console.log;
  console.log = (...a: unknown[]) => {
    sink.push(a.map((x) => String(x)).join(" "));
  };
  try {
    await fn();
  } finally {
    console.log = orig;
  }
}

/** Sort the captured launch lines: shown now, kept for /status, or both. */
export function foldStartup(
  _state: PromptState,
  sink: readonly string[],
  project: string,
  once: (project: string, key: string) => boolean = sayOnce
): StartupFold {
  const fold: StartupFold = { details: [], notes: [], shown: [] };
  for (const line of sink) {
    const p = stripAnsi(line);
    if (p.trim() === "") continue;
    const key = noticeKey(p);
    if (key) {
      fold.notes.push(line);
      if (once(project, key)) fold.shown.push(line);
    } else if (isAttention(p)) {
      fold.details.push(line);
      fold.shown.push(line);
    } else {
      fold.details.push(line);
    }
  }
  return fold;
}

/** The facts the status line and /status state, read from the live config. */
export function startupFacts(state: PromptState): Array<[string, string]> {
  const config = state.config;
  const names = buildToolSet(config, state.currentRole, state.mcp?.tools() ?? []).schemas.length;
  const facts: Array<[string, string]> = [[state.currentRole, `${names} tools`]];
  if (config.profile?.name) facts.push(["profile", config.profile.name]);
  facts.push(["audit", resolveAudit(config).enabled ? "on" : "off"]);
  const level = resolveSandboxLevel(config);
  const declared = (config.policy?.sandbox as { network?: boolean } | undefined)?.network;
  facts.push(["sandbox", level]);
  facts.push(["network", (state.network ?? declared) === true ? "on" : "off"]);
  const v = resolveVerify(config);
  facts.push(["verify", v ? v.command : "none"]);
  return facts;
}

/** One line: role and tools, profile, audit, sandbox, network, verify. */
export function startupSummary(state: PromptState): string {
  const f = startupFacts(state);
  const [first, ...rest] = f;
  return (
    `  ${first[0]} · ${first[1]} · ` +
    rest.map(([k, v]) => `${k} ${v}`).join(" · ") +
    "  (/status for details)"
  );
}

function uiOf(state: PromptState): ResolvedUi {
  if (!state.ui) state.ui = resolveUi(state.config);
  return state.ui;
}

// A theme with a `terminal` block recolours the whole terminal via OSC, which
// outlives the process — so once applied, the reset must fire on exit.
let bgThemeApplied = false;
let exitResetRegistered = false;

/** Apply (or reset) the terminal-wide colours of the current theme. TTY only. */
function applyTerminalTheme(ui: ResolvedUi, out: NodeJS.WriteStream = process.stdout): void {
  if (!out.isTTY || !ui.color) return;
  const theme = THEMES[ui.theme];
  out.write(terminalThemeSequence(theme ?? null));
  if (theme?.terminal) {
    bgThemeApplied = true;
    if (!exitResetRegistered) {
      exitResetRegistered = true;
      // Restore the terminal's own colours on a normal exit. Deliberately not a
      // SIGINT/SIGTERM handler: the loop owns those, and clean exits flow
      // through readline's close into "exit" anyway.
      process.on("exit", () => {
        if (bgThemeApplied && process.stdout.isTTY) {
          process.stdout.write(terminalThemeSequence(null));
        }
      });
    }
  } else {
    // Switched to a theme that leaves the terminal alone; the reset above
    // already went out, so nothing more is owed on exit.
    bgThemeApplied = false;
  }
}

/** The session's routing policy, resolving from the surface on first use. */
function routingOf(state: PromptState): ResolvedRouting {
  if (!state.routing) state.routing = resolveRouting(state.config);
  return state.routing;
}

// ---------------------------------------------------------------------------
// Pasting
// ---------------------------------------------------------------------------

/**
 * Bracketed paste. \x1b[?2004h asks the terminal to wrap pasted text in these.
 *
 * readline's key parser swallows the markers — they never reach the line
 * buffer — but it still splits the content on newlines and emits one "line"
 * event per newline. The prompt loop turns each of those into a turn, so a
 * pasted stack trace became forty turns answering forty fragments. Counting
 * the newlines *inside* the markers is what lets the loop tell paste from
 * typing before readline has split it.
 */
export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";

export interface PasteScan {
  /** Newlines that fell inside a paste in this chunk — the "line" events to hold. */
  lines: number;
  /** Whether the chunk ended mid-paste, so the next one continues it. */
  inPaste: boolean;
  /** Whether any paste content passed through at all. */
  sawPaste: boolean;
}

/**
 * Count the newlines a chunk carries inside paste markers.
 *
 * Pure, and stateful only through `inPaste`, because a paste larger than the
 * pipe buffer arrives in several chunks and the markers can land in different
 * ones — an 8KB paste that lost its opening marker would be read as 200 turns.
 */
export function scanPasteMarkers(chunk: string, inPaste: boolean): PasteScan {
  let rest = chunk;
  let lines = 0;
  let open = inPaste;
  let sawPaste = false;

  while (rest.length > 0) {
    if (open) {
      const end = rest.indexOf(PASTE_END);
      const body = end === -1 ? rest : rest.slice(0, end);
      // A terminal sends CR for a newline inside a paste; count either, and
      // count CRLF once.
      lines += (body.match(/\r\n|\r|\n/g) ?? []).length;
      sawPaste = true;
      if (end === -1) break;
      open = false;
      rest = rest.slice(end + PASTE_END.length);
    } else {
      const start = rest.indexOf(PASTE_START);
      if (start === -1) break;
      open = true;
      rest = rest.slice(start + PASTE_START.length);
    }
  }

  return { lines, inPaste: open, sawPaste };
}

/**
 * Assemble held paste lines and the fragment left on the prompt line.
 *
 * The text after a paste's last newline is deliberately left in readline's
 * buffer rather than held: it stays editable, and it is where a typed question
 * about the pasted material naturally goes. Enter sends both as one input.
 */
export function joinPastedBlock(held: string[], tail: string): string {
  const block = [...held, tail];
  // A paste ending in a newline leaves an empty fragment behind. It is
  // punctuation, not content.
  while (block.length > 1 && (block[block.length - 1] ?? "").trim() === "") {
    block.pop();
  }
  return block.join("\n");
}

// ---------------------------------------------------------------------------
// Context window
// ---------------------------------------------------------------------------

/**
 * Normalize assistant `tool_calls` and `tool` messages when a conversation
 * crosses protocol boundaries during escalation (`ollama <-> openai`).
 *
 * Byte-for-byte invariance: entries that already satisfy the target protocol's
 * required shape are returned untouched. Only missing/mismatched fields are
 * rewritten:
 *   - `ollama -> openai` (`!isOllama`): ensure `id`, `type: "function"`, string
 *     `function.arguments`, and paired `tool_call_id` (preserving `name`).
 *   - `openai -> ollama` (`isOllama`): parse string `function.arguments` into
 *     an object, and backfill `tool_name` from the matching `tool_call_id`.
 */
export function normalizeWireToolMessages(
  messages: readonly Record<string, unknown>[],
  isOllama: boolean,
  meta?: readonly { tool_call_id?: string; tool_name?: string }[]
): Array<Record<string, unknown>> {
  const pendingOpenAi: Array<{ id: string; name?: string }> = [];
  const ollamaNameById = new Map<string, string>();
  const out: Array<Record<string, unknown>> = [];

  for (let i = 0; i < messages.length; i++) {
    const src = messages[i]!;
    const role = src.role;
    const mMeta = meta?.[i];

    if (role === "assistant" && Array.isArray(src.tool_calls) && src.tool_calls.length > 0) {
      let changed = false;
      const nextCalls = src.tool_calls.map((rawCall, j) => {
        if (!rawCall || typeof rawCall !== "object") return rawCall;
        const tc = rawCall as Record<string, unknown>;
        const fnRaw = tc.function;
        const fn = fnRaw && typeof fnRaw === "object" ? (fnRaw as Record<string, unknown>) : undefined;
        const fnName = typeof fn?.name === "string" ? fn.name : undefined;

        if (!isOllama) {
          const existingId = typeof tc.id === "string" && tc.id.length > 0 ? tc.id : undefined;
          const id = existingId ?? `call_gnomon_${i}_${j}`;
          const needsId = !existingId;
          const needsType = tc.type !== "function";
          const hasArgs = fn !== undefined && "arguments" in fn;
          const needsStringArgs = hasArgs && typeof fn.arguments !== "string";
          pendingOpenAi.push({ id, name: fnName });
          if (!needsId && !needsType && !needsStringArgs) return rawCall;
          changed = true;
          const nextFn = fn
            ? {
                ...fn,
                ...(needsStringArgs ? { arguments: JSON.stringify(fn.arguments ?? {}) } : {}),
              }
            : fnRaw;
          return {
            ...tc,
            id,
            type: "function",
            ...(fn !== undefined ? { function: nextFn } : {}),
          };
        }

        // isOllama: OpenAI -> Ollama
        if (typeof tc.id === "string" && tc.id.length > 0 && fnName) {
          ollamaNameById.set(tc.id, fnName);
        }
        const needsObjArgs = fn !== undefined && typeof fn.arguments === "string";
        if (!needsObjArgs) return rawCall;
        changed = true;
        let parsedArgs: unknown = {};
        try {
          parsedArgs = JSON.parse(fn.arguments as string);
        } catch {
          parsedArgs = {};
        }
        return {
          ...tc,
          function: {
            ...fn,
            arguments: parsedArgs && typeof parsedArgs === "object" ? parsedArgs : {},
          },
        };
      });
      out.push(changed ? { ...src, tool_calls: nextCalls } : src);
      continue;
    }

    if (role === "tool") {
      if (!isOllama) {
        const hasId = typeof src.tool_call_id === "string" && src.tool_call_id.length > 0;
        if (!hasId) {
          const paired = pendingOpenAi.shift();
          const toolCallId = paired?.id ?? `call_gnomon_tool_${i}`;
          const fallbackName =
            typeof src.name === "string" && src.name.length > 0
              ? src.name
              : mMeta?.tool_name ?? paired?.name;
          out.push({
            ...src,
            tool_call_id: toolCallId,
            ...(fallbackName ? { name: fallbackName } : {}),
          });
          continue;
        }
        // Keep queue aligned when an already-OpenAI tool message appears.
        const idx = pendingOpenAi.findIndex((p) => p.id === src.tool_call_id);
        if (idx >= 0) pendingOpenAi.splice(idx, 1);
      } else {
        const hasName = typeof src.tool_name === "string" && src.tool_name.length > 0;
        if (!hasName) {
          const tcId = typeof mMeta?.tool_call_id === "string" ? mMeta.tool_call_id : undefined;
          const resolved = (tcId ? ollamaNameById.get(tcId) : undefined) ?? mMeta?.tool_name;
          if (resolved) {
            out.push({ ...src, tool_name: resolved });
            continue;
          }
        }
      }
    }

    out.push(src);
  }

  return out;
}

/** One message in a chat-completions payload */
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Validated multimodal image attachments (omitted unless images are present). */
  images?: ImageAttachment[];
  /** Echoed back verbatim on an assistant turn that called tools */
  tool_calls?: unknown[];
  /**
   * The reasoning behind an assistant message. Always kept here, and sent only
   * to an endpoint with replay_reasoning on (see callEndpoint).
   */
  reasoning_content?: string;
  /**
   * The provider's own reasoning objects, verbatim: OpenRouter's (and
   * MiniMax's) `reasoning_details`, and content parts that carried reasoning
   * (Mistral's ThinkChunk). Sent back only to the endpoint named by `origin`
   * (callEndpoint), never to a fallback or an escalation target.
   */
  reasoning_details?: unknown[];
  content_parts?: unknown[];
  /**
   * LiteLLM's `thinking_blocks` (Anthropic thinking / redacted_thinking blocks
   * with their signatures), verbatim and in order. Sent back only to the
   * endpoint named by `origin`, and only where replay is on.
   */
  thinking_blocks?: unknown[];
  /** OpenAI `/v1/responses` reasoning items (`encrypted_content`), verbatim for origin-scoped replay */
  responses_reasoning?: unknown[];
  /** `url|model` of the endpoint that produced `reasoning_details` / `content_parts` / `thinking_blocks` / `responses_reasoning` */
  origin?: string;
  /** Set on a tool result; both spellings, since backends differ */
  tool_call_id?: string;
  tool_name?: string;
}

/** One tool invocation requested by the model */
export interface ToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

/** The messages for one call, plus what the window had to leave out */
export interface BuiltContext {
  messages: ChatMessage[];
  /** Prior turns carried into the call */
  included: number;
  /** Prior turns the window could not fit */
  dropped: number;
  /** Those turns themselves, so a compactor can fold them */
  evicted: PromptExchange[];
  /** Estimated prompt tokens */
  tokens: number;
  /** Tokens available for history after system prompt + current input */
  budget: number;
  /** Set when the surface asks for behaviour this build does not implement */
  notice?: string;
}

/**
 * Estimated token count: ~4 characters per token.
 *
 * Deliberately not a real tokenizer. A tokenizer is a per-model artifact that
 * would have to be installed and resolved per machine — exactly the
 * machine-scoped dependency Rule 1 forbids. This is pure, deterministic, and
 * has no dependencies: the same string always yields the same number, so the
 * window slides identically on every machine. Defined in message_tokens.ts,
 * beside `messageTokens`, which is what a context decision should call.
 */
export { estimateTokens, messageTokens, messagesTokens };

/**
 * Whether a turn with this exit code is replayed into the next context.
 *
 * Buckets come from the published exit contract (docs/CONTRACTS.md): 0-1
 * result, 2-4 refusal, 10-13 apparatus_failure. Result and refusal are both
 * things the model said and both replay; apparatus_failure is the harness
 * reporting its own breakage and does not.
 */
export function isReplayable(code: number): boolean {
  return mapBucket(code) !== "apparatus_failure";
}

/** Token cost of replaying one exchange (its user turn + its reply). */
function exchangeCost(e: PromptExchange): number {
  return (
    estimateTokens(e.input) +
    estimateTokens(splitThinking(e.output).answer || e.output)
  );
}

/**
 * Build the message list for one call, honouring `[context]` in config.toml.
 *
 * `policy = "full"`           — replay every prior turn.
 * `policy = "sliding_window"` — keep `retain_after` tokens of the *oldest*
 *   turns (the original ask, which is what later turns refer back to) and fill
 *   the remaining budget from the newest turns backwards. The middle is what
 *   gives way, because that is the part neither end depends on.
 *
 * Which turns replay is decided by bucket, not by "was the exit code zero".
 *
 *   result (0-1)             — replayed.
 *   refusal (2-4)            — replayed. A refusal is something the *model*
 *     said: the write you declined, the command `bash_allow` turned down. Drop
 *     it and the next turn cannot refer back to it — you deny a write, say
 *     "put it in src/ instead", and the model has no idea what "it" was. That
 *     round trip is the most common thing a person does after a gate fires,
 *     so it is the last thing that should lose its history.
 *   apparatus_failure (10-13) — never replayed. Here the `output` really is a
 *     transport error string rather than something the model said, and feeding
 *     it back would teach the model that it emits connection errors.
 *
 * Whatever does not fit is named in-band rather than silently vanishing —
 * the same rule system.md applies to unreachable tools.
 */
export function buildMessages(
  state: PromptState,
  systemPrompt: string,
  input: string,
  /** The target the turn is routed to: its endpoint's window sizes the replay (audit B1) */
  target?: { contextTokens?: number }
): BuiltContext {
  const ctx = resolveContext(state.config, target);
  const messages: ChatMessage[] = [];
  let notice: string | undefined;

  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }

  // Folded turns live in the summary now; replaying them too would pay for
  // the same content twice.
  const usable = state.exchanges.filter((e) => isReplayable(e.code) && !e.folded);

  if (state.summary) {
    messages.push({
      role: "system",
      content:
        `[gnomon context] Summary of earlier turns in this session, folded ` +
        `because they no longer fit the window:\n\n${state.summary}`,
    });
  }
  // The reply needs room too, and estimateTokens under-counts code. Both
  // point the same way, so one reserve covers both.
  const budget = Math.max(
    0,
    ctx.max_context_tokens -
      ctx.reserve_output -
      estimateTokens(systemPrompt) -
      estimateTokens(input) -
      estimateTokens(state.summary ?? "")
  );

  // policy = "summary" windows exactly like sliding_window; what differs is
  // what happens to the evicted turns, which is compaction's job. Setting
  // policy = "summary" implies compaction = "summary".
  const compaction: Compaction =
    ctx.policy === "summary" ? "summary" : ctx.compaction;

  let head: PromptExchange[] = [];
  let tail: PromptExchange[] = [];
  let cursor = 0;

  if (ctx.policy === "full") {
    head = usable;
    cursor = usable.length;
  } else {
    // Never spend the anchor's budget so freely that the most recent turn
    // cannot fit. The opening ask is valuable; the turn just taken is what the
    // next one continues from, and losing that breaks the conversation in a
    // way losing the opening does not.
    const newest = usable[usable.length - 1];
    const newestCost = newest ? exchangeCost(newest) : 0;
    const headLimit = Math.min(ctx.retain_after, Math.max(0, budget - newestCost));
    let used = 0;
    for (; cursor < usable.length; cursor++) {
      const cost = exchangeCost(usable[cursor]);
      if (used + cost > headLimit) break;
      used += cost;
      head.push(usable[cursor]);
    }
    for (let j = usable.length - 1; j >= cursor; j--) {
      const cost = exchangeCost(usable[j]);
      if (used + cost > budget) break;
      used += cost;
      tail.unshift(usable[j]);
    }
  }

  const dropped = usable.slice(cursor, usable.length - tail.length);
  // Replay the answer, never the scratchpad. A <think> block is the model's
  // working, not something it said — feeding it back costs tokens and invites
  // the model to keep reasoning about a question it already answered.
  const replay = (e: PromptExchange) => {
    messages.push({ role: "user", content: e.input });
    messages.push({
      role: "assistant",
      content: splitThinking(e.output).answer || e.output,
      // Present only where the answering endpoint replays reasoning, and sent
      // only to one that does (the wire filter in callEndpoint).
      ...(e.reasoning ? { reasoning_content: e.reasoning } : {}),
    });
  };

  head.forEach(replay);

  if (dropped.length > 0) {
    // Under compaction = "summary" these are about to be folded by
    // compactSession(); say they are pending rather than lost.
    const explain =
      compaction === "truncate"
        ? `[gnomon context] ${dropped.length} earlier turn(s) compacted to ` +
          `their prompts (compaction=truncate):\n` +
          dropped
            .map(
              (e) =>
                `- turn ${e.turn} (${e.role}): ` +
                `${e.input.slice(0, 120).replace(/\s+/g, " ")}`
            )
            .join("\n")
        : compaction === "summary"
          ? `[gnomon context] ${dropped.length} earlier turn(s) are being ` +
            `folded into the summary above.`
          : `[gnomon context] ${dropped.length} earlier turn(s) dropped to fit ` +
            `the window (policy=${ctx.policy}, compaction=discard).`;
    messages.push({ role: "system", content: explain });

    // ...and tell the OPERATOR, not only the model.
    //
    // `notice` was declared here and never assigned, so both of its display
    // sites were unreachable and the human watching the session saw nothing at
    // all. The model was told in-band that turns had been dropped; the person
    // responsible for the session was not.
    //
    // That matters more than it looks: the shipped default is
    // `compaction = "discard"`, which measured 0/9 on context retention against
    // 9/9 for "summary". So the common case is a session that silently forgets
    // and then answers as though it never knew — with the one mechanism built
    // to warn about it sitting inert.
    // Reports what HAPPENED, not what the surface asked for.
    //
    // This chose its wording from `compaction` alone, so a surface declaring
    // `summary` was told "folded into the summary" whether or not anything had
    // been folded. With no reachable `context.summary_role` nothing can be:
    // compactIfNeeded refuses and the turns are dropped, and the operator was
    // told the opposite of that in the one message written to warn them.
    //
    // Found 2026-09-04 by `benchmarks/fault-disclosure/`, and reachable by
    // DEFAULT since `compaction` became `summary` earlier the same day — which
    // is what made an already-wrong message start mattering. The tell that it
    // was folded is a summary existing; `state.summary` is where compaction
    // puts one.
    const foldedForReal = compaction === "summary" && Boolean(state.summary);
    notice = foldedForReal
      ? `${dropped.length} earlier turn(s) folded into the summary to fit the window.`
      : compaction === "summary"
        ? `${dropped.length} earlier turn(s) DROPPED to fit the window — ` +
          `compaction = "summary" is set but nothing has been folded, so they ` +
          `are gone. Check that context.summary_role names a role this surface ` +
          `defines and that its endpoint is reachable.`
        : `${dropped.length} earlier turn(s) DROPPED to fit the window ` +
          `(compaction=${compaction} — they are gone, not summarised). ` +
          `Set compaction = "summary" in .gnomon/config.toml to fold them instead.`;
  }

  tail.forEach(replay);
  messages.push({ role: "user", content: input });

  return {
    messages,
    evicted: dropped,
    included: head.length + tail.length,
    dropped: dropped.length,
    tokens: messages.reduce((n, m) => n + estimateTokens(m.content), 0),
    budget,
    notice,
  };
}

// ---------------------------------------------------------------------------
// Model inference
// ---------------------------------------------------------------------------

/** Model inference result from API call */
/**
 * What a backend reported it actually spent on one call.
 *
 * Counted by the model server, not estimated here. `estimateTokens` exists to
 * slide the context window deterministically on every machine and is wrong by
 * design on code; it must never be quoted back as a cost. Absent when the
 * backend did not say — reported as unknown rather than as zero, because a
 * confident 0 is worse than a blank.
 */
export interface TokenUsage {
  input?: number;
  output?: number;
  /** Model server's own wall-clock for the call, when it reports one. */
  ms?: number;
  /**
   * Model calls whose response reported usage: METERED requests, counted by
   * gnomon rather than taken from the backend. Set by addUsage, so a single
   * call's usage leaves it off and a turn's total carries it.
   *
   * A skill trial's validity rule needs it (skill_trial.ts): a cell that made
   * no metered request never reached a model, and scoring it would score the
   * apparatus.
   */
  requests?: number;
}

interface InferenceResult {
  content: string;
  code: number;
  /** Backend-reported token spend for this call, when it reports any */
  usage?: TokenUsage;
  /** Normalised tool calls the model asked for */
  toolCalls: ToolCall[];
  /** The backend's own representation, echoed back unchanged */
  rawToolCalls?: unknown[];
  /** The provider's own `reasoning_details` (OpenRouter, MiniMax), merged by index when streamed */
  reasoningDetails?: unknown[];
  /** The provider's own content parts, when they carried reasoning (Mistral's ThinkChunk); rebuilt when streamed */
  rawContent?: unknown[];
  /** LiteLLM `thinking_blocks`, verbatim (see ChatMessage.thinking_blocks) */
  thinkingBlocks?: unknown[];
  /** OpenAI `/v1/responses` reasoning items (including `encrypted_content`) */
  responsesReasoning?: unknown[];
  /** `url|model` of the endpoint that produced `reasoningDetails` / `rawContent` / `thinkingBlocks` / `responsesReasoning` */
  origin?: string;
  /** The backend refused the request because this model cannot use tools */
  toolsUnsupported?: boolean;
  /** Optional local-engine telemetry headers/timings (Augur, llama.cpp, Basalt) */
  engineTelemetry?: Record<string, string | number>;
  /**
   * The endpoint rejected the model's OWN output: it generated a tool call the
   * server's parser could not read. The server's message, verbatim. Returned
   * with code 0, because the request was fine and the model answered -- badly.
   */
  toolCallUnparsed?: string;
  /** Why the backend stopped generating — "length", "stop", "tool_calls". A
   * turn with no tool calls and no text is a different event depending on this,
   * and it was never recorded. */
  finishReason?: string;
  /**
   * The socket was refused by THIS machine: ECONNREFUSED to a loopback URL.
   * Nothing is listening, and the retry policy treats that differently from a
   * remote outage -- see callEndpointWithRetry.
   */
  refusedLocally?: boolean;
  /**
   * Which clock ended the call, when one did. `first`: nothing arrived within
   * the request deadline (for an unstreamed call, the whole reply). `idle`: a
   * streamed reply went silent mid-way. `total`: a streamed reply ran past its
   * overall cap. `first_token`: a streamed reply sent no token within
   * `[resilience] first_token_timeout_ms` (opt-in). callEndpointWithRetry
   * treats each differently.
   */
  timedOut?: "first" | "idle" | "total" | "first_token";
  /**
   * The first-token watchdog's aborts inside callEndpointWithRetry, in order:
   * the attempt and how long it waited. Carried on whatever it returns, so
   * the turn can record them (audit kind `first_token_stall`).
   */
  firstTokenStalls?: Array<{ attempt: number; waited_ms: number }>;
  /**
   * A streamed reply that started and then broke off: the connection dropped,
   * or the stream ended with neither a finish_reason nor [DONE]. Code 12, but
   * the endpoint answered, so it spends a generation attempt rather than the
   * transport grace a refused socket gets.
   */
  streamBroken?: boolean;
  /**
   * For a streamed call whose body started: how long the first byte took.
   * What callEndpointWithRetry charges to its budget instead of the whole call.
   */
  firstByteMs?: number;
  /**
   * Requests that reached the endpoint and came back with no usage report:
   * aborted, broken off, or a server that does not report usage on a stream.
   * Their tokens are in no total. Summed into TurnCounters.unmetered_calls.
   */
  unmeteredCalls?: number;
  /**
   * A 400 that named the output limit, and the shape to resend it in. See
   * readLimitRefusal.
   */
  maxTokensRejected?: LimitRefusal;
  /**
   * The endpoint refused the request because it carried a system message
   * after the first, and the same request with gnomon's messages in the user
   * role may pass. See readSteerRoleRefusal. Returned as code 10, so the retry
   * wrapper does not send the identical request again.
   */
  steerRoleRejected?: boolean;
  /**
   * The endpoint refused a request carrying reasoning_content that gnomon
   * replayed by default (not declared): a 400 naming the field. Code 10, so
   * the retry wrapper does not resend it; the turn resends without it and
   * keeps replay off for the session (adaptReplayReasoning).
   */
  replayRejected?: boolean;
  /**
   * The request carried `cache_control` breakpoints and the endpoint refused
   * it with a 400 naming the field. Internal to callEndpoint, which resends
   * the call once without them and returns the resend; never seen above it.
   */
  promptCacheRejected?: boolean;
  /**
   * This call (or an earlier attempt of it) was refused for carrying
   * `cache_control` and was resent without; the endpoint gets no markers for
   * the rest of the process (prompt_cache.ts). Counted by the loop as
   * `counters.prompt_cache_refused`.
   */
  promptCacheRefused?: boolean;
  /** Internal to callEndpoint: request carried images and the endpoint refused vision input. */
  visionRejected?: boolean;
  /** True when vision input was rejected and resent text-only for the rest of the session. */
  visionRefused?: boolean;
  /**
   * The content is the reasoning channel standing in for an empty reply: no
   * text and no tool call came back, only thinking. A loop that reads this as
   * an answer is reading the model think.
   */
  reasoningOnly?: boolean;
  /**
   * `[turn] max_reasoning_tokens_without_action` (think_cap.ts): the streamed
   * reply was stopped because its reasoning passed the cap with no answer text
   * and no tool call. Code 0, nothing usable: the loop sends one note and asks again.
   */
  thinkCut?: { tokens: number; chars: number };
  /**
   * The reply's reasoning channel (reasoning_content, or reasoning), when it
   * had one and it did not stand in for the content. Replayed on the
   * assistant message only where the endpoint asks for it.
   */
  reasoning?: string;
  /**
   * The endpoint answered with a body that is not JSON: a proxy's error page,
   * or a reply cut off in transit. Code 12 -- the request was fine, another
   * attempt can fix it -- and, like a broken stream, it spends a generation
   * attempt rather than the transport grace: the endpoint is reachable.
   */
  unreadable?: boolean;
  /**
   * The reasoning came from content parts (partsReasoning), not a reasoning
   * field. Shown like any other, and never learned as a replay signal: those
   * providers (Mistral, Cohere, Anthropic-shaped relays) take their parts back
   * inside `content`, and sent a `reasoning_content` field a strict one
   * answers 422.
   */
  reasoningFromParts?: boolean;
  /** `content` arrived as an array of content parts and was read as their text. */
  contentParts?: boolean;
  /** Streamed `data:` lines that were not JSON: pieces of the reply that are missing from it. */
  droppedChunks?: number;
  /** Elapsed milliseconds from first streamed byte to stream completion (streamed replies only). */
  streamDecodeMs?: number;
  /** Observed decode throughput in completion tokens/sec when streamDecodeMs >= 1000 and tokens >= 4. */
  streamTps?: number;
}

/** Content-part types that carry reasoning, not answer. */
const REASONING_PART = new Set(["thinking", "reasoning", "redacted_thinking"]);

/**
 * The text of an array of content parts: `[{type: "text", text}]`, or strings.
 * Parts with no text (an image, a refusal object) contribute nothing, and
 * neither does a reasoning part (partsReasoning reads those): a
 * `{type: "reasoning", text}` part was being joined into the answer.
 */
export function partsText(parts: unknown[]): string {
  return parts
    .map((p) =>
      typeof p === "string"
        ? p
        : p && typeof p === "object" &&
            !REASONING_PART.has(String((p as { type?: unknown }).type)) &&
            typeof (p as { text?: unknown }).text === "string"
          ? (p as { text: string }).text
          : ""
    )
    .join("");
}

/**
 * The reasoning in an array of content parts. Three spellings, read 2026-11-21:
 *   `{type: "thinking", thinking: "…"}`                    Anthropic, Cohere
 *   `{type: "thinking", thinking: [{type: "text", text}]}` Mistral Magistral
 *   `{type: "reasoning", text | summary | reasoning}`      generic gateways
 * `redacted_thinking` carries no readable text and contributes nothing.
 */
export function partsReasoning(parts: unknown[]): string {
  const textOf = (v: unknown): string =>
    typeof v === "string" ? v : Array.isArray(v) ? v.map(textOf).join("") :
      v && typeof v === "object" && typeof (v as { text?: unknown }).text === "string" ? (v as { text: string }).text : "";
  return parts
    .map((p) => {
      if (!p || typeof p !== "object") return "";
      const part = p as Record<string, unknown>;
      if (part.type === "thinking") return textOf(part.thinking);
      if (part.type === "reasoning") return textOf(part.text ?? part.summary ?? part.reasoning);
      return "";
    })
    .join("");
}

/**
 * The reasoning a reply (or a streamed delta) carries beside its content.
 *
 * The field is not stable across servers, so all four are read, first
 * non-empty wins (survey read 2026-11-21):
 *   reasoning_content   DeepSeek, Kimi, GLM, DashScope Qwen, llama.cpp, SGLang
 *   reasoning           vLLM (its current name), OpenRouter, Ollama's /v1
 *   thinking            Ollama's native /api/chat -- never read before, so a
 *                       local thinking model's reasoning was dropped unseen
 *   reasoning_details   OpenRouter and MiniMax: `reasoning.text` parts carry
 *                       `text`, `reasoning.summary` parts `summary`;
 *                       `reasoning.encrypted` is opaque and skipped
 * OpenRouter sends `reasoning` beside `reasoning_details` with the same text;
 * the order above keeps it from being read twice.
 */
export function readReasoning(m: unknown): string | undefined {
  if (!m || typeof m !== "object") return undefined;
  const r = m as Record<string, unknown>;
  for (const key of ["reasoning_content", "reasoning", "thinking"]) {
    const v = r[key];
    if (typeof v === "string" && v !== "") return v;
  }
  if (Array.isArray(r.reasoning_details)) {
    const text = r.reasoning_details
      .map((d) => {
        const part = (d ?? {}) as Record<string, unknown>;
        return typeof part.text === "string" ? part.text : typeof part.summary === "string" ? part.summary : "";
      })
      .join("");
    if (text) return text;
  }
  // Present but empty is still an answer about the channel: "".
  for (const key of ["reasoning_content", "reasoning", "thinking"]) {
    if (typeof r[key] === "string") return "";
  }
  return undefined;
}

/**
 * Merge one streamed `reasoning_details` chunk into the details so far.
 *
 * OpenRouter streams each detail in pieces that carry its `index`: text,
 * summary and encrypted data are concatenated in order, and every other field
 * (type, id, format, signature) takes its latest value. A piece with no index
 * continues the last detail.
 */
export function mergeReasoningDetails(acc: Array<Record<string, unknown>>, chunk: unknown[]): void {
  for (const raw of chunk) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as Record<string, unknown>;
    const at = typeof d.index === "number" ? acc.findIndex((x) => x.index === d.index) : acc.length - 1;
    const slot = at >= 0 ? acc[at]! : acc[acc.push({}) - 1]!;
    for (const [k, v] of Object.entries(d)) {
      if (v === undefined || v === null) continue;
      if ((k === "text" || k === "summary" || k === "data") && typeof v === "string") {
        slot[k] = (typeof slot[k] === "string" ? (slot[k] as string) : "") + v;
      } else {
        slot[k] = v;
      }
    }
  }
}

/**
 * What an assistant message keeps of a reply's reasoning for the requests
 * after it.
 *
 * `reasoning_content` is gnomon's own replay, sent where replay_reasoning is
 * on. `reasoning_details` and `content_parts` are the provider's own objects,
 * kept verbatim with the endpoint that produced them: OpenRouter asks for its
 * details back unmodified and in order (Anthropic signatures, Gemini's
 * encrypted reasoning), and Mistral's reasoning guide says "always replay the
 * full assistant message (including ThinkChunk)" (both read 2026-11-21).
 * callEndpoint sends them back to that endpoint only.
 */
/**
 * Fold one streamed `thinking_blocks` chunk into the blocks so far. LiteLLM
 * sends Anthropic's thinking in pieces: text pieces without a signature, then
 * the signature (or one whole block). A piece that continues an unsigned
 * thinking block extends its text and takes the signature; any other piece
 * (a signed block, redacted_thinking) is kept as it came. Nothing is edited.
 */
export function mergeThinkingBlocks(into: Array<Record<string, unknown>>, pieces: unknown[]): void {
  for (const p of pieces) {
    if (!p || typeof p !== "object") continue;
    const piece = p as Record<string, unknown>;
    const last = into[into.length - 1];
    if (
      piece.type === "thinking" &&
      last &&
      last.type === "thinking" &&
      !last.signature &&
      typeof last.thinking === "string" &&
      typeof piece.thinking === "string"
    ) {
      last.thinking = last.thinking + piece.thinking;
      if (typeof piece.signature === "string" && piece.signature) last.signature = piece.signature;
    } else {
      into.push({ ...piece });
    }
  }
}

/**
 * The provider's own reasoning objects out of a streamed reply. Details come
 * back merged; content parts are rebuilt in the shape the stream used, since a
 * stream carries the thinking parts in pieces and the answer as plain strings
 * (Mistral's reasoning guide, read 2026-11-21).
 */
export function streamedReplay(
  s: Pick<StreamedReply, "content" | "reasoning" | "reasoningFromParts" | "reasoningDetails" | "thinkingShape" | "thinkingSignature"> & {
    thinkingBlocks?: unknown[];
  },
  promoted: boolean,
  target: { url: string; model: string }
): { reasoningDetails?: unknown[]; rawContent?: unknown[]; thinkingBlocks?: unknown[]; origin?: string } {
  const details = s.reasoningDetails?.length ? s.reasoningDetails : undefined;
  const thinking =
    !promoted && s.reasoningFromParts && s.reasoning
      ? s.thinkingShape === "string"
        ? { type: "thinking", thinking: s.reasoning, ...(s.thinkingSignature ? { signature: s.thinkingSignature } : {}) }
        : { type: "thinking", thinking: [{ type: "text", text: s.reasoning }] }
      : undefined;
  const blocks = s.thinkingBlocks?.length ? s.thinkingBlocks : undefined;
  const parts = thinking ? [thinking, ...(s.content ? [{ type: "text", text: s.content }] : [])] : undefined;
  return {
    ...(details ? { reasoningDetails: details } : {}),
    ...(parts ? { rawContent: parts } : {}),
    ...(blocks ? { thinkingBlocks: blocks } : {}),
    ...(details || parts || blocks ? { origin: `${target.url}|${target.model}` } : {}),
  };
}

export function replayFields(r: {
  reasoning?: string;
  reasoningDetails?: unknown[];
  rawContent?: unknown[];
  thinkingBlocks?: unknown[];
  responsesReasoning?: unknown[];
  origin?: string;
}): Partial<ChatMessage> {
  const details = r.origin && r.reasoningDetails?.length ? r.reasoningDetails : undefined;
  const parts = r.origin && r.rawContent?.length ? r.rawContent : undefined;
  const blocks = r.origin && r.thinkingBlocks?.length ? r.thinkingBlocks : undefined;
  const respReasoning = r.origin && r.responsesReasoning?.length ? r.responsesReasoning : undefined;
  return {
    ...(r.reasoning ? { reasoning_content: r.reasoning } : {}),
    ...(details ? { reasoning_details: details } : {}),
    ...(parts ? { content_parts: parts } : {}),
    ...(blocks ? { thinking_blocks: blocks } : {}),
    ...(respReasoning ? { responses_reasoning: respReasoning } : {}),
    ...(details || parts || blocks || respReasoning ? { origin: r.origin } : {}),
  };
}

/**
 * Pull the backend's own token counts out of a response.
 *
 * Two shapes, because two backends:
 *   Ollama  — `prompt_eval_count` / `eval_count`, durations in nanoseconds.
 *   OpenAI  — `usage.prompt_tokens` / `usage.completion_tokens`.
 *
 * A field the backend omitted stays undefined and is rendered as "?" rather
 * than 0: a cost line that silently reads zero when the number is missing is
 * the kind of thing you trust for a week and then find out was never true.
 */
export function readUsage(json: unknown): TokenUsage | undefined {
  const j = json as Record<string, any>;
  if (!j || typeof j !== "object") return undefined;
  const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);

  // Anthropic's own usage shape, as a gateway may pass it through: input_tokens
  // excludes the prompt read from and written to the cache, so the prompt is
  // the three together. Read only where prompt_tokens is absent.
  const anthropicInput = (() => {
    const base = num(j.usage?.input_tokens);
    if (base === undefined) return undefined;
    return base + (num(j.usage?.cache_read_input_tokens) ?? 0) + (num(j.usage?.cache_creation_input_tokens) ?? 0);
  })();
  const input = num(j.usage?.prompt_tokens) ?? num(j.prompt_eval_count) ?? anthropicInput;
  const output = num(j.usage?.completion_tokens) ?? num(j.eval_count) ?? num(j.usage?.output_tokens);
  // Ollama reports nanoseconds; OpenAI reports no duration at all.
  const ns = num(j.total_duration);
  const ms = ns === undefined ? undefined : Math.round(ns / 1e6);

  if (input === undefined && output === undefined && ms === undefined) {
    return undefined;
  }
  return { input, output, ms };
}

/** Add one call's usage into a running total for the turn. */
/** What `total` added since `before`: the usage of one part of a turn. */
export function usageSince(
  before: TokenUsage | undefined,
  total: TokenUsage | undefined
): TokenUsage | undefined {
  if (!total) return undefined;
  if (!before) return { ...total };
  const sub = (a?: number, b?: number) =>
    a === undefined ? undefined : Math.max(0, a - (b ?? 0));
  return {
    input: sub(total.input, before.input),
    output: sub(total.output, before.output),
    ...(total.ms !== undefined ? { ms: sub(total.ms, before.ms) } : {}),
  };
}

export function addUsage(
  total: TokenUsage | undefined,
  next: TokenUsage | undefined
): TokenUsage | undefined {
  if (!next) return total;
  if (!total) return { ...next, requests: next.requests ?? 1 };
  const add = (a?: number, b?: number) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  return {
    input: add(total.input, next.input),
    output: add(total.output, next.output),
    ms: add(total.ms, next.ms),
    requests: (total.requests ?? 1) + (next.requests ?? 1),
  };
}

/**
 * Provider wordings for "the prompt did not fit". llama.cpp, vLLM and OpenAI
 * (context length, maximum context, exceed_context_size, exceeds the available
 * context); Anthropic ("prompt is too long", "input length and `max_tokens`
 * exceed context limit"); Gemini ("input token count ... exceeds the maximum
 * number of tokens allowed"); LiteLLM (ContextWindowExceededError, "input is
 * too long"). HTTP 413 is classified by status. An output-limit refusal
 * ("max_tokens is too large") is not one.
 */
const CONTEXT_OVERFLOW =
  /context length|maximum context|too many tokens|context_length|exceed_context_size|exceeds the available context|prompt is too long|input is too long|exceeds? (?:the )?context (?:limit|window)|context ?window ?exceeded|input token count.{0,40}exceeds|too large for the (?:model|context)/i;

/**
 * Which apparatus failure this is.
 *
 * Both failure sites used to return 10 for everything, so a 400 "no such
 * model" and a 503 "overloaded" were the same value — and nothing downstream
 * could tell a fault worth retrying from one that will fail identically next
 * time. The receiving machinery already existed: conformance/exit_codes.json
 * has shipped 11, 12 and 13 since the first release with nothing ever emitting
 * them.
 *
 *   10 launch_failed        — the request was wrong. 400, 401, a bad model tag.
 *   11 timed_out            — the deadline passed.
 *   12 provider_unreachable — the endpoint is down, refused, or overloaded.
 *   13 context_exhausted    — the prompt did not fit.
 *
 * Only 11 and 12 are worth trying again; 10 and 13 fail the same way twice.
 */
export function classifyFailure(opts: {
  status?: number;
  errName?: string;
  message?: string;
}): number {
  const { status, errName, message = "" } = opts;
  // The timeout-in-prose test comes AFTER the overflow test: an error body that
  // mentions a timeout must not hide a real overflow.
  if (errName === "TimeoutError") return 11;
  // llama.cpp says "request (107910 tokens) exceeds the available context size
  // (98304 tokens)", type exceed_context_size_error. Read as 10 (a bad request),
  // that overflow ended the turn instead of reaching the trim-and-retry below
  // (R1, 2026-11-02, r1-k1-bc-fix-code-vulnerability).
  if (status === 413 || CONTEXT_OVERFLOW.test(message)) return 13;
  if (/timed? ?out/i.test(message)) return 11;
  if (status === undefined) {
    // A transport error with no HTTP status: refused, DNS, socket hangup.
    return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EPIPE|fetch failed|socket hang up|network/i
      .test(message)
      ? 12
      : 10;
  }
  if (status === 429 || status >= 500) return 12;
  if (status === 408) return 11;
  return 10;
}

/**
 * Marks arguments that arrived as a string the endpoint never finished.
 *
 * A partial response is one of the four canonical agent faults, and it used to
 * be indistinguishable here from a call with no arguments: `JSON.parse` threw,
 * the catch returned `{}`, and `read {"path": "src/ma` -- a call truncated by a
 * token limit -- reached the tool as `read {}`. The tool then answered
 * "read needs a `path`. Nothing was given", which is FALSE and points the model
 * at the wrong repair: told an argument is missing it invents one, told its
 * call was truncated it re-emits it. Nothing crashed and nothing said so.
 */
/**
 * Whether a JSON parse failure is the input RUNNING OUT rather than going wrong.
 *
 * V8 reports a cut-off string as "Unterminated string" or "Unexpected end of
 * JSON input", and otherwise names a position; a failure positioned at the end
 * of the text is a truncation whatever the wording. Anything earlier -- single
 * quotes, a raw newline in a string, a trailing brace -- arrived whole and is
 * simply not JSON.
 */
function looksCutOff(raw: string, message: string): boolean {
  if (/unexpected end|unterminated/i.test(message)) return true;
  const at = /position (\d+)/.exec(message);
  return at !== null && Number(at[1]) >= raw.trimEnd().length;
}

/**
 * Tool arguments arrive as an object (Ollama) or a JSON string (OpenAI).
 *
 * Exported so each shape is testable without driving a turn. Three outcomes,
 * never a silent fourth: the arguments, an ARGS_TRUNCATED marker, or an
 * ARGS_MALFORMED marker carrying the parse error. What used to be the silent
 * fourth: JSON that parsed to a non-object -- including arguments encoded
 * twice, `"{\"path\": \"a\"}"` -- became `{}`, and the tool reported a
 * missing argument the model had given. NOT VERIFIED against a live server
 * that double-encodes; the shape is handled because the old path lost it.
 */
export function parseToolArgs(raw: unknown): Record<string, unknown> {
  const notAnObject = (value: unknown, text: unknown) => ({
    [ARGS_MALFORMED]: {
      raw: text,
      error: `arguments were a JSON ${Array.isArray(value) ? "array" : typeof value}, not an object`,
    },
  });
  if (Array.isArray(raw)) return notAnObject(raw, raw);
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    // An empty string is a call with no arguments, which is legitimate for a
    // tool that takes none. Only a non-empty string that will not parse is a
    // fault.
    if (raw.trim() === "") return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return looksCutOff(raw, message)
        ? { [ARGS_TRUNCATED]: raw }
        : { [ARGS_MALFORMED]: { raw, error: message } };
    }
    // Encoded twice: unwrap exactly once. The inner text is the model's own
    // object, so this reads what it sent rather than repairing it.
    if (typeof parsed === "string" && parsed.trim().startsWith("{")) {
      try {
        const inner: unknown = JSON.parse(parsed);
        if (inner && typeof inner === "object" && !Array.isArray(inner)) {
          return inner as Record<string, unknown>;
        }
      } catch {
        /* reported below as a string, which is what it is */
      }
    }
    // `null` is how some servers spell "no arguments". Kept as before.
    if (parsed === null) return {};
    if (typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return notAnObject(parsed, raw);
  }
  return {};
}

/**
 * Whether a normalised call is one no tool can act on: arguments that could not
 * be read, or a name this role was not offered (including none at all).
 *
 * These still go through executeTool, which answers each with what was wrong
 * -- that answer IS the repair turn. This only decides whether a whole reply
 * of them counts towards `[turn] max_consecutive_malformed`.
 */
export function isMalformedCall(call: ToolCall, offered: Set<string>): boolean {
  return (
    !call.name ||
    !offered.has(call.name) ||
    ARGS_TRUNCATED in call.args ||
    ARGS_MALFORMED in call.args
  );
}

/**
 * What was wrong with a reply's unusable calls, for the operator's line.
 *
 * The line said "malformed arguments or unknown tool" whichever it was, so a
 * call cut off in transit -- a fault of the wire, which the model fixes by
 * sending the same call again -- read the same as a model inventing a tool.
 * The tool results already told the MODEL which; this tells the operator.
 */
export function describeMalformed(calls: ToolCall[], offered: Set<string>): string {
  const why = calls.map((c) => {
    const name = c.name || "(no name)";
    if (!c.name || !offered.has(c.name)) return `${name}: not a tool this role was offered`;
    if (ARGS_TRUNCATED in c.args) return `${name}: arguments cut off in transit (truncated JSON)`;
    if (ARGS_MALFORMED in c.args) return `${name}: arguments not a JSON object`;
    return `${name}: usable`;
  });
  return [...new Set(why)].join("; ");
}

/**
 * Call one inference endpoint (Ollama /api/chat or any OpenAI-compatible
 * /chat/completions) with a hard timeout.
 *
 * Response parsing supports both shapes:
 * - Ollama:  { message: { content } } or { response }
 * - OpenAI:  { choices: [ { message: { content } } ] }
 */
/**
 * Call an endpoint, retrying only the failures that a second attempt can fix.
 *
 * 12 (unreachable, overloaded) and 11 (timed out) are worth trying again; 10
 * (a malformed request, a bad model tag) and 13 (the prompt did not fit) fail
 * the same way twice, and retrying them wastes the deadline.
 *
 * Every attempt is announced. A silent retry would make a session that took
 * three tries read as one, which is the part of this that would actually
 * violate the harness's own claims — not the retry itself.
 */
export async function callEndpointWithRetry(
  target: RouteTarget,
  messages: ChatMessage[],
  tools: unknown[],
  timeoutMs: number,
  resilience: {
    attempts: number;
    backoff_ms: number;
    transport_grace_ms?: number;
    transport_grace_declared?: boolean;
  },
  say: ((line: string) => void) | undefined,
  ui: ResolvedUi | undefined,
  signal?: AbortSignal,
  session?: string,
  /** Told about every attempt, each one a request of its own (mediators.ts) */
  observe?: CallObserver
): Promise<InferenceResult> {
  const RETRYABLE = new Set([11, 12]);
  let last: InferenceResult | null = null;
  // A timeout is not a flake. If a generation legitimately needs longer than the
  // deadline, repeating the call with the SAME deadline fails identically —
  // three guaranteed failures and the backoff on top. The config already makes
  // this argument about HTTP 400s ("will fail the same way twice, so retrying
  // them only burns the deadline"); it is just as true of code 11.
  //
  // Measured: 7 of 41 trials in one benchmark arm died on exactly this, all with
  // the same signature — two retries, then "aborted due to timeout" — against a
  // peer with no request deadline that completed the same calls. So a timed-out
  // attempt DOUBLES the deadline rather than repeating it. Unreachable (12) is a
  // real flake and keeps the plain retry.
  //
  // The escalation is bounded, and the bound is the point. Doubling without one
  // spends 300 + 600 + 1200 = 2100s where flat retrying spent 900 — so a run
  // that used to fail fast, inside its budget, with a recorded bucket, instead
  // got SIGKILLed by the harness wall and recorded NOTHING. Measured: 5 of 5
  // trials converted apparatus_failure -> agent_timeout. A harness that must
  // publish an exit contract cannot afford to be killed mid-call.
  //
  // So the whole retry sequence gets the budget flat retrying would have used —
  // timeoutMs x attempts — and escalation only redistributes it into fewer,
  // longer attempts. Worst-case wall is therefore unchanged from the flat
  // behaviour this replaced, which is what makes the escalation safe to ship:
  // it cannot push any caller past a deadline it was already surviving.
  //
  // Code 12 -- the endpoint refusing the socket -- is a different animal again,
  // and shipped with a hole in it. A refused fetch returns in about a
  // millisecond, so three attempts at 500ms and 1000ms of backoff tolerated a
  // grand total of ~1.5 SECONDS of provider outage, and then gave up having
  // spent essentially none of the budget it was holding. Measured: a 54-second
  // OpenRouter blip destroyed 4 concurrent trials at once, one of them 92 tool
  // calls deep, while the retry budget sat 99.9% unspent.
  //
  // So an unreachable endpoint no longer consumes a generation attempt. It gets
  // its own wall -- transport_grace_ms -- and keeps knocking, backing off
  // exponentially, until either the socket opens or the grace runs out. The
  // grace is additionally clamped by the same budget code 11 respects, so the
  // worst-case wall of this function is UNCHANGED. That is the property that
  // makes it safe to ship, exactly as it was for the timeout escalation above.
  //
  // It costs at most one grace period per turn, not per call: an endpoint still
  // unreachable when the grace expires returns apparatus_failure, which ends
  // the turn.
  //
  // One exception, and it is the first-run case. A refused socket on THIS
  // machine (see the loopback branch in callEndpoint) gets a short grace
  // unless the surface declares transport_grace_ms itself. The 60s default
  // exists for a provider blip; a local server that is simply not running is
  // not a blip, and knocking on it for a minute left a newcomer staring at
  // eleven [retry] lines with `/quit` queued behind them. Declared, the value
  // is honoured as written -- see the comment there for who that helps.
  const budgetMs = timeoutMs * resilience.attempts;
  const declaredGraceMs = Math.max(0, resilience.transport_grace_ms ?? 0);
  let graceMs = declaredGraceMs;
  const MAX_TRANSPORT_WAIT_MS = 8_000;
  let spentMs = 0;
  let deadline = timeoutMs;
  let transportWaitedMs = 0;
  let transportTries = 0;
  /**
   * What the operator is told a code-12 retry was.
   *
   * `classifyFailure` folds 429 and 5xx and a refused socket all into 12,
   * which is right for RETRY POLICY -- another attempt can fix any of them --
   * and wrong for the notice, which used to call every one of them "endpoint
   * unreachable". A rate-limited endpoint is perfectly reachable and is
   * REJECTING you, and the remedies do not overlap: an unreachable endpoint
   * sends you to your network or your URL, a 429 sends you to your quota or a
   * different endpoint. Found 2026-09-04 by injecting a 429 storm and reading
   * what the operator was actually shown.
   */
  const transportKind = (r: { content?: string }): string => {
    const text = r.content ?? "";
    // Errno FIRST, and it decides on its own.
    //
    // The 5xx branch below matched the word "unavailable", and gnomon's own
    // generic transport error reads `Model unavailable at <url>: <msg>` -- so
    // EVERY connection refusal, DNS failure and timeout matched it and was
    // reported as "endpoint erroring (5xx)". The `return "endpoint
    // unreachable"` line was dead for the exact case it was written for.
    // Measured 2026-09-07: a typo'd host is reported eleven times as the
    // provider having a bad day, sending the operator to a status page instead
    // of to their own URL.
    //
    // The errno is already in the message; it is not ambiguous, and it is not
    // English.
    if (/\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/.test(text)) {
      return "endpoint unreachable";
    }
    if (/\b429\b|rate.?limit/i.test(text)) return "endpoint rate limiting (429)";
    // Only a real status code now. "overloaded" is Anthropic's own wording for
    // a 529 and stays; "unavailable" is gone, because it was gnomon's word for
    // a failure it had already classified.
    if (/\b5\d\d\b|overloaded/i.test(text)) return "endpoint erroring (5xx)";
    return "endpoint unreachable";
  };
  // Requests that reached the endpoint and came back with no usage report,
  // across every attempt -- a failed attempt is billed too, and its tokens are
  // in no total. Carried on whatever this returns.
  let unmetered = 0;
  // The first-token watchdog's aborts, carried on whatever this returns.
  const stalls: Array<{ attempt: number; waited_ms: number }> = [];
  // A refused set of cache breakpoints on any attempt, carried likewise, so
  // the loop counts it whichever attempt the answer came from.
  let cacheRefused = false;
  let visRefused = false;
  const metered = (x: InferenceResult): InferenceResult => {
    let out = unmetered > 0 ? { ...x, unmeteredCalls: unmetered } : x;
    if (stalls.length > 0) out = { ...out, firstTokenStalls: [...stalls] };
    if (cacheRefused && !out.promptCacheRefused) out = { ...out, promptCacheRefused: true };
    if (visRefused && !out.visionRefused) out = { ...out, visionRefused: true };
    return out;
  };
  for (let attempt = 1; attempt <= resilience.attempts; attempt++) {
    const startedAt = Date.now();
    const r = await callEndpoint(target, messages, tools, deadline, signal, session, observe);
    // Only the wait for the first byte is charged to the budget. The budget
    // bounds how long an endpoint may leave a request unanswered; a streamed
    // reply that is arriving is answered. Charging its whole length meant a
    // stream that ran six minutes and then stalled had "spent" a 900 s budget
    // and was never asked again, and a refused socket right after a long
    // stream had no room left for transport_grace_ms either.
    //
    // A first-token stall is charged its whole wait: keep-alives may have set
    // the first byte early, and the request was unanswered all the same.
    if (r.timedOut === "first_token") {
      const waited = Date.now() - startedAt;
      spentMs += waited;
      stalls.push({ attempt, waited_ms: waited });
    } else {
      spentMs += r.firstByteMs ?? Date.now() - startedAt;
    }
    unmetered += r.unmeteredCalls ?? 0;
    if (r.promptCacheRefused) cacheRefused = true;
    if (r.visionRefused) visRefused = true;
    if (r.code === 0 || !RETRYABLE.has(r.code)) return metered(r);
    last = r;
    if (signal?.aborted) return metered(r);
    if (r.refusedLocally && !resilience.transport_grace_declared) {
      graceMs = Math.min(declaredGraceMs, LOCAL_REFUSED_GRACE_MS);
    }
    if (r.code === 12 && graceMs > 0 && !r.streamBroken && !r.unreadable) {
      transportTries++;
      const wait = Math.min(
        resilience.backoff_ms * Math.pow(2, transportTries - 1),
        MAX_TRANSPORT_WAIT_MS
      );
      const roomLeft = Math.min(graceMs - transportWaitedMs, budgetMs - spentMs);
      if (wait > roomLeft) {
        if (say && ui) {
          say(
            paint(
              ui,
              "yellow",
              `  [retry] ${transportKind(r)} — grace spent (${transportWaitedMs}ms of ` +
                `${graceMs}ms) after ${transportTries} attempt(s), giving up`
            )
          );
        }
        return metered(r);
      }
      transportWaitedMs += wait;
      spentMs += wait;
      if (say && ui) {
        // Say WHAT IS WRONG on the first failure, not after the grace runs out.
        //
        // The diagnosis is complete at attempt 1 -- callEndpoint builds it in
        // its catch, errno in hand -- and the loop then discarded it ten more
        // times, showing only "[retry] endpoint unreachable — attempt N". With
        // the shipped defaults (backoff 500ms doubling to an 8s cap, 60s grace)
        // that is 55.5 seconds and eleven yellow lines before a newcomer whose
        // model server simply is not running is told so. Measured 2026-09-07.
        //
        // This changes only WHEN they find out. How LONG they wait is the
        // grace above, which for a refused local socket is short unless the
        // surface declared one -- see the comment on the loopback branch.
        //
        // Except the refused LOCAL socket on its short grace: the whole of
        // what to do is the turn's answer a few seconds later, and printing it
        // here as well put the same paragraph on a first run's screen twice
        // (2026-11-12). Its first line says what is wrong now; the guidance
        // comes once, when the grace is spent.
        if (transportTries === 1 && r.content) {
          const once = r.refusedLocally && !resilience.transport_grace_declared;
          const shown = once ? r.content.split("\n")[0]! : r.content;
          say(paint(ui, "yellow", `  ${shown.split("\n").join("\n  ")}`));
          say(paint(ui, "gray", `  Retrying for up to ${Math.round(graceMs / 1000)}s in case it is starting up.`));
        }
        say(
          paint(
            ui,
            "yellow",
            `  [retry] ${transportKind(r)} — attempt ${transportTries}, waiting ${wait}ms ` +
              `(${transportWaitedMs}ms of ${graceMs}ms grace)`
          )
        );
      }
      if (!(await sleepUnlessAborted(wait, signal))) {
        return metered({ content: CANCELLED, code: 2, toolCalls: [] });
      }
      // An endpoint that never answered did not spend a generation attempt.
      attempt--;
      continue;
    }
    if (r.code === 11 && r.timedOut === "total") {
      // A streamed reply that was still arriving when the cap ran out was not
      // stalled, it was long, and the same prompt runs as long again. Resending
      // it is the blind retry: same request, same outcome, billed twice. The
      // turn's fallback, if one is declared, is still tried by the caller.
      if (say && ui) {
        say(
          paint(
            ui,
            "yellow",
            `  [retry] not retried — the streamed reply ran past its overall cap ` +
              `([resilience] stream_total_timeout_ms), and the same prompt would run as long again`
          )
        );
      }
      return metered(r);
    }
    if (r.code === 11) {
      // Stop while the answer still fits in the budget. Starting an attempt
      // that cannot finish inside it buys nothing and forfeits the record.
      const remainingMs = budgetMs - spentMs;
      if (remainingMs < timeoutMs) {
        if (say && ui) {
          say(
            paint(
              ui,
              "yellow",
              `  [retry] timed out — retry budget spent (${spentMs}ms of ${budgetMs}ms), giving up after ` +
                `attempt ${attempt} of ${resilience.attempts}`
            )
          );
        }
        return metered(r);
      }
      // A stream that went silent mid-reply had stalled; it did not need a
      // longer wait for its first byte, so that deadline is not doubled. The
      // stall is not a property of the prompt, and the aborted request has
      // already stopped the generation, so asking again is not paying twice.
      //
      // A first-token stall is the provider's, not the prompt's, for the same
      // reason: the watchdog's own clock is the same on the next attempt, and
      // the request deadline is not doubled either.
      if (r.timedOut !== "idle" && r.timedOut !== "first_token") deadline = Math.min(deadline * 2, remainingMs);
    }
    if (attempt < resilience.attempts) {
      const wait = resilience.backoff_ms * Math.pow(2, attempt - 1);
      spentMs += wait;
      if (say && ui) {
        say(
          paint(
            ui,
            "yellow",
            `  [retry] ${
              r.code === 11
                ? r.timedOut === "idle"
                  ? `the stream went silent mid-reply`
                  : r.timedOut === "first_token"
                    ? `no first token in ${target.firstTokenMs}ms (first_token_timeout_ms)`
                    : `timed out (deadline now ${deadline}ms)`
                : r.streamBroken
                  ? `the stream broke off mid-reply`
                  : r.unreadable
                    ? `the reply was not JSON`
                    : transportKind(r)
            } ` +
              `— attempt ${attempt} of ${resilience.attempts}, waiting ${wait}ms`
          )
        );
      }
      if (!(await sleepUnlessAborted(wait, signal))) {
        return metered({ content: CANCELLED, code: 2, toolCalls: [] });
      }
    }
  }
  return metered(last!);
}

/**
 * How long a refused LOCAL socket is knocked on when the surface does not
 * declare transport_grace_ms. Long enough to catch a server that is in the
 * middle of starting; short enough that "nothing is running" is the answer
 * in seconds, not a minute.
 */
export const LOCAL_REFUSED_GRACE_MS = 4_000;

/**
 * Wait, unless the turn is cancelled first. False means it was.
 *
 * The backoff used to be a bare setTimeout, so Esc and Ctrl+C aborted the
 * signal and then sat out the rest of the wait anyway -- up to 8s a step and
 * a minute in all against a server that was not running.
 */
export function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Is this URL pointing at this machine?
 *
 * Used only to tell the two `ECONNREFUSED`s apart. A refused socket at
 * api.openai.com means the internet is having a bad day and retrying is
 * sensible; a refused socket at 127.0.0.1:11434 means the user has not started
 * the server, and no amount of retrying will start it. The remedy is different,
 * so the message has to be.
 *
 * Parse failures return false: an unparseable URL is not evidence of loopback,
 * and the generic message is still correct.
 */
export function isLoopbackUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  // Node's URL keeps the BRACKETS on an IPv6 hostname -- `http://[::1]:1234`
  // gives hostname "[::1]", not "::1". Written the other way round first, and
  // the unit check caught it: every IPv6 loopback URL was classified remote and
  // got the generic message this exists to replace. It also normalises the long
  // form, so `[0:0:0:0:0:0:0:1]` arrives as `[::1]` and only `::1` need match.
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  // 0.0.0.0 is not routable as a destination; connecting to it hits this host.
  if (host === "0.0.0.0" || host === "::") return true;
  // The whole 127.0.0.0/8 block, not just 127.0.0.1 -- llama.cpp and friends
  // are routinely bound to 127.0.0.2 and up on a busy box.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * The fetch dispatcher a model call uses: Node's own undici Agent, with its two
 * hidden timeouts switched off.
 *
 * Node's fetch is undici, and undici gives every request a 300 s headersTimeout
 * and a 300 s bodyTimeout of its own. An unstreamed model call's headers
 * arrive only when the whole generation is done, and a long, steady local
 * generation was cut off at exactly 300 s however long gnomon's deadline was:
 * the timeout escalation in callEndpointWithRetry doubled the deadline to 600 s
 * and the next attempt died at 300 s again, as `fetch failed
 * (UND_ERR_HEADERS_TIMEOUT)`, read as "endpoint unreachable". Measured in R1
 * (2026-11-02, local qwen3.6-35b): two cells ended apparatus_failure this way.
 *
 * With both off, gnomon's own clocks in callEndpointOnce are the only ones: the
 * request deadline (for an unstreamed call, Ollama's included, the whole
 * reply), a stream's idle and total clocks, and Esc. That is what
 * [resilience] request_timeout_ms and stream_idle_timeout_ms always claimed.
 *
 * The Agent class is taken from the global dispatcher Node installs, so nothing
 * new is depended on. Node creates that dispatcher LAZILY, when it first loads
 * its fetch implementation -- the first fetch, Headers, Request or Response in
 * the process. The first version of this read it at the first model call,
 * which in a fresh `gnomon task` is before anything has loaded it: it found
 * nothing, cached the miss, and every call in the process went out with
 * undici's 300 s timeouts after all. The test that came with it ran where
 * something had already loaded undici, so it never saw this (release audit,
 * 2026-11-03: benchmark cells on unstreamed endpoints still died with
 * UND_ERR_HEADERS_TIMEOUT at exactly 300 s).
 *
 * So the implementation is loaded first, by constructing a Headers -- which
 * does no I/O -- and only an Agent is ever cached, never a miss. Where the
 * global dispatcher is not an undici Agent (one an embedder replaced, another
 * runtime), the call goes out as before, and the next call looks again.
 */
const UNDICI_GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");
let modelDispatcher: object | undefined;
export function modelFetchDispatcher(): object | undefined {
  if (modelDispatcher) return modelDispatcher;
  try {
    const g = globalThis as unknown as Record<symbol, { constructor?: unknown } | undefined>;
    if (g[UNDICI_GLOBAL_DISPATCHER] === undefined && typeof Headers === "function") {
      new Headers();
    }
    const Agent = g[UNDICI_GLOBAL_DISPATCHER]?.constructor as (new (opts: object) => object) | undefined;
    if (typeof Agent === "function" && Agent.name === "Agent") {
      modelDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
    }
  } catch {
    // Not cached: the call goes out on the default dispatcher, as before.
  }
  return modelDispatcher;
}

/**
 * The real errno behind a fetch failure.
 *
 * Node's fetch throws `TypeError: fetch failed` and hangs the actual cause off
 * `.cause` -- so matching ECONNREFUSED against `err.message` never matches, and
 * every transport failure looked identical. Walk the chain (bounded; causes can
 * be self-referential) and return the first `code` found.
 */
export function causeCode(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 8 && cur; i++) {
    const c = (cur as { code?: unknown }).code;
    if (typeof c === "string") return c;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * The conversation id a call carries when its caller has none -- `gnomon task`
 * never assigns `state.sessionId`. One per process, so it is still stable for
 * the whole run, which is the property the header below exists for.
 */
const PROCESS_SESSION = `gnomon-${process.pid}-${Date.now()}`;

const visionRefusedTargets = new Set<string>();

function visionTargetKey(target: Pick<RouteTarget, "url" | "model">): string {
  return `${target.url}|${target.model}`;
}

export function visionRefused(target: Pick<RouteTarget, "url" | "model">): boolean {
  return visionRefusedTargets.has(visionTargetKey(target));
}

export function refuseVision(target: Pick<RouteTarget, "url" | "model">): void {
  visionRefusedTargets.add(visionTargetKey(target));
}

export function readVisionRefusal(status: number, detail: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /image_url|input_image|does not support image|images are not supported|\bvision\b|\bmultimodal\b/i.test(detail);
}

function extFromMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "png";
  }
}

export async function callEndpoint(
  target: RouteTarget,
  messages: ChatMessage[],
  tools: unknown[],
  timeoutMs: number,
  signal?: AbortSignal,
  /** The conversation this call belongs to -- `state.sessionId`. */
  session?: string,
  /**
   * Told what the request carried and what came back (mediators.ts), after
   * the call. It reads the messages and the result and changes neither.
   */
  observe?: CallObserver
): Promise<InferenceResult> {
  let r = await callEndpointObserved(target, messages, tools, timeoutMs, signal, session, observe);
  let effTarget = target;
  let cacheWasRefused = false;
  let visionWasRefused = false;
  if (r.visionRejected) {
    refuseVision(effTarget);
    visionWasRefused = true;
    effTarget = { ...effTarget, vision: false };
    r = await callEndpointObserved(effTarget, messages, tools, timeoutMs, signal, session, observe);
  }
  if (r.promptCacheRejected) {
    // The endpoint refused the cache_control breakpoints by name. Sent once more
    // without them, and none for the rest of the process: a gateway or a model
    // that cannot take them should cost one refused request, not the turn. The
    // refused request went out, so the observer was told about it too.
    refusePromptCache(effTarget);
    cacheWasRefused = true;
    effTarget = { ...effTarget, promptCache: false };
    r = await callEndpointObserved(effTarget, messages, tools, timeoutMs, signal, session, observe);
    if (r.visionRejected && !visionWasRefused) {
      refuseVision(effTarget);
      visionWasRefused = true;
      effTarget = { ...effTarget, vision: false };
      r = await callEndpointObserved(effTarget, messages, tools, timeoutMs, signal, session, observe);
    }
  }
  if (!cacheWasRefused && !visionWasRefused) return r;
  return {
    ...r,
    ...(cacheWasRefused ? { promptCacheRefused: true } : {}),
    ...(visionWasRefused ? { visionRefused: true } : {}),
  };
}

/** One request, timed, traced and told to the observer. */
async function callEndpointObserved(
  target: RouteTarget,
  messages: ChatMessage[],
  tools: unknown[],
  timeoutMs: number,
  signal: AbortSignal | undefined,
  session: string | undefined,
  observe: CallObserver | undefined
): Promise<InferenceResult> {
  const started = Date.now();
  const trace: CallTrace = {};
  const r = await callEndpointOnce(target, messages, tools, timeoutMs, signal, session, trace);
  if (trace.firstByteAt !== undefined) r.firstByteMs = trace.firstByteAt - started;
  // The request reached the server and nothing reported what it cost. Counted
  // rather than guessed: a benchmark reading the token totals needs to know
  // they are a floor.
  if (trace.reached && !r.usage) r.unmeteredCalls = 1;
  if (observe) {
    try {
      observe({
        target,
        messages,
        tools,
        bodyEst: trace.bodyEst,
        code: r.code,
        ms: Date.now() - started,
        firstByteMs: r.firstByteMs,
        usage: r.usage,
        detail: trace.detail,
        reasoningChars: trace.reasoningChars,
        finishReason: r.finishReason,
        ...(r.engineTelemetry ? { engineTelemetry: r.engineTelemetry } : {}),
      });
    } catch {
      // A record that cannot be kept must not cost the call it describes.
    }
  }
  return r;
}

/** What one call saw on the wire, for the wrapper above. */
interface CallTrace {
  /** When the first byte of a streamed body arrived */
  firstByteAt?: number;
  /**
   * A generation may have run: the server answered 2xx, or a clock ran out
   * after the request was sent. A non-2xx reply is a refusal, not a generation.
   */
  reached?: boolean;
  /** gnomon's estimate of the request body, once one was built and sent */
  bodyEst?: number;
  /** Cached and reasoning tokens from the usage report */
  detail?: UsageDetail;
  /** Characters of reasoning the reply carried */
  reasoningChars?: number;
}

async function callEndpointOnce(
  target: RouteTarget,
  messages: ChatMessage[],
  tools: unknown[],
  timeoutMs: number,
  signal: AbortSignal | undefined,
  session: string | undefined,
  trace: CallTrace
): Promise<InferenceResult> {
  // Identify the client, and the conversation, on every request.
  //
  // opencode's Console Go began refusing requests that carry neither, before
  // generating anything:
  //
  //   400 MissingSessionID: Request is missing x-opencode-session and cannot
  //   be routed efficiently.
  //
  // Its published client contract (opencode.ai/docs/go, "Where can I use it")
  // is a stable `x-opencode-session` per conversation -- it routes and prompt-
  // caches on it -- and a User-Agent naming the agent, not the HTTP library.
  // Node's fetch sends `node`, which is exactly the generic name it asks
  // clients not to send. Sent to every endpoint, not just opencode's: other
  // providers ignore an unknown header, and gating on the hostname would break
  // the first proxy put in front of it.
  const localTarget = isLocalEndpoint(target.url);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": harnessBuild(),
    "x-opencode-session": session ?? PROCESS_SESSION,
    ...(localTarget ? { "x-session-id": session ?? PROCESS_SESSION } : {}),
    ...(localTarget ? { "x-gnomon-cache-priority": target.cachePriority ?? "pin" } : {}),
    ...(localTarget && target.agentPhase ? { "x-gnomon-phase": target.agentPhase } : {}),
    ...(localTarget && (target.computeBudget || target.agentPhase)
      ? { "x-gnomon-compute-budget": target.computeBudget ?? (target.agentPhase === "plan" || target.agentPhase === "explore" ? "high" : "low") }
      : {}),
    ...(localTarget && target.branchCandidate ? { "x-gnomon-branch-candidate": target.branchCandidate } : {}),
    ...(target.sessionHeader ? { [target.sessionHeader]: session ?? PROCESS_SESSION } : {}),
    ...(target.engineSessionHeader ? { [target.engineSessionHeader.header]: target.engineSessionHeader.value } : {}),
  };
  const apiKey = target.apiKeyEnv ? process.env[target.apiKeyEnv] : undefined;

  // Pre-flight the declared key, before the socket is opened.
  //
  // The surface declaring `api_key_env = "X"` is the surface stating that this
  // endpoint does not work without $X. When $X was unset we sent the request
  // anyway, with no Authorization header, and handed the user back whatever the
  // provider said -- for the two defaults that is `Model API error: 401
  // Unauthorized` plus a provider JSON blob. That names neither the variable
  // the surface declared, nor the command that sets it, and it is the single
  // most likely thing to go wrong on a first run.
  //
  // Measured, driving a turn at an endpoint declaring api_key_env with that
  // variable unset: before, 1 request went out and the turn returned
  // `Model API error: 401 Unauthorized` + `invalid x-api-key`; after, 0
  // requests go out and the turn returns the variable name and the command.
  //
  // Costs one boolean on a value the line above already computed, so the happy
  // path is unchanged -- verified by a control that sets the key and asserts
  // the request still goes out carrying `Bearer <key>`.
  //
  // Code 10 (`launch_failed`), not 12: 12 is in RETRYABLE, so it would knock on
  // the endpoint for the whole transport grace first. There is no attempt count
  // at which an unset variable becomes set.
  //
  // Empty counts as missing. `export X=` yields "", which sends `Bearer ` and
  // 401s exactly like no header at all, so treating it as present would put the
  // user back in front of the raw provider error this exists to replace.
  const needsAuthCmd = Boolean(target.apiKeyCmd);
  const needsSigV4 = target.authScheme === "aws-sigv4";
  if (target.apiKeyEnv && !apiKey && !needsAuthCmd && !needsSigV4) {
    const where = target.endpoint ? `endpoint "${target.endpoint}"` : `endpoint ${target.url}`;
    return {
      content:
        `No API key: ${where} declares api_key_env = "${target.apiKeyEnv}", ` +
        `and $${target.apiKeyEnv} is not set in this environment.\n\n` +
        `Set it with:\n` +
        (target.endpoint
          ? `  gnomon key set ${target.endpoint}\n`
          : `  export ${target.apiKeyEnv}=<your key>\n`) +
        `\nNo request was sent, so nothing was billed. ` +
        `Run \`gnomon endpoint list\` to see which endpoints have a key.`,
      code: 10,
      toolCalls: [],
    };
  }

  if (apiKey && !needsAuthCmd && !needsSigV4 && !target.authHeader) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  // Sampling params in the shape THIS endpoint accepts, and only that shape.
  //
  // This used to send both — top-level for OpenAI and a nested `options` object
  // for Ollama — with the comment "send both so either backend is happy". Ollama
  // is happy to ignore unknown fields. Strict OpenAI-compatible providers are
  // not: opencode's Console Go rejects the whole request with
  //
  //   400 invalid_request_error: Extra inputs are not permitted, field: 'options'
  //
  // So "send both" did not widen compatibility, it broke every strict provider —
  // and only for roles that declare `temperature`/`top_p`, which the scaffold
  // writes for every role. The failure names a field the user never wrote, in a
  // request they cannot see, so there is nothing in the surface to go and fix.
  //
  // `kind` is already resolved on the target by endpointKind: the declared
  // kind, else the shape the URL names, else ollama. /endpoints renders the
  // same function's answer.
  // Messages carry BOTH spellings of a tool result — `tool_call_id` (OpenAI)
  // and `tool_name` (Ollama) — for the same "send both and hope" reason the
  // sampling params did. Strict providers reject the surplus one:
  //
  //   400 Extra inputs are not permitted, field: 'messages[3].tool_name'
  //
  // Filtering by an ALLOW-LIST per kind, not by deleting the field this week's
  // error happened to name. The `options` leak was fixed by name first, and the
  // next request straight after failed on `tool_name` — same defect, one field
  // along. A whitelist cannot drift that way: a field added to ChatMessage
  // later is dropped for the backend that did not ask for it.
  const OPENAI_MESSAGE_KEYS = new Set(["role", "content", "tool_calls", "tool_call_id", "name"]);
  const OLLAMA_MESSAGE_KEYS = new Set(["role", "content", "tool_calls", "tool_name"]);
  const isOllama = (target.kind ?? "ollama") === "ollama";
  // reasoning_content is on the list only for an endpoint with replay on
  // (replay_reasoning declared, or on by default once it answered a tool
  // call with reasoning: adaptReplayReasoning), and only on assistant messages, which are the only
  // ones that carry it. Everywhere else it is the surplus field this list
  // exists to drop.
  const allowedKeys = isOllama
    ? OLLAMA_MESSAGE_KEYS
    : target.replayReasoning
      ? new Set([...OPENAI_MESSAGE_KEYS, "reasoning_content"])
      : OPENAI_MESSAGE_KEYS;
  // gnomon's own mid-turn messages in the user role, for an endpoint that
  // declared or was found to need it. Done here, at the wire, and nowhere
  // else: the loop keeps them as system messages, because trimWorking pins
  // the last USER message as the request being worked on, and a nudge must
  // never be mistaken for that. Untouched otherwise, so the default request
  // is the same bytes it always was.
  const outgoing = target.steerRole === "user" ? steerAsUser(messages) : messages;
  // The provider's own reasoning objects (replayFields) go back only to the
  // endpoint that produced them, and not where replay is declared off or was
  // refused this session. Any other endpoint -- a fallback, an escalation --
  // is sent the plain text, which is what it would have been sent before.
  const self = `${target.url}|${target.model}`;
  let sentProviderReasoning = false;
  const streamed = target.stream === true;
  const useResponses = !isOllama && isResponsesUrl(target.url);
  const allowVision = target.vision !== false && !visionRefused(target);
  let sentVisionFrames = false;
  const wireMessages: Array<Record<string, unknown>> = [];
  const wireMeta: Array<{ tool_call_id?: string; tool_name?: string }> = [];
  let pendingToolImages: Array<{ toolCallId?: string; toolName?: string; images: ImageAttachment[] }> = [];
  const flushToolImages = () => {
    if (pendingToolImages.length === 0) return;
    const labels = pendingToolImages.map((p) => p.toolName || p.toolCallId || "tool").join(", ");
    const blocks: Array<Record<string, unknown>> = [
      { type: "text", text: `[gnomon vision observation attached from preceding tool result(s): ${labels}]` },
    ];
    for (const p of pendingToolImages) {
      for (const img of p.images) {
        blocks.push({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.data}` } });
      }
    }
    wireMessages.push({ role: "user", content: blocks });
    wireMeta.push({});
    pendingToolImages = [];
    sentVisionFrames = true;
  };
  for (const m of outgoing) {
    const msg = m as ChatMessage;
    if (msg.role !== "tool") flushToolImages();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(m as unknown as Record<string, unknown>)) {
      if (v !== undefined && allowedKeys.has(k)) out[k] = v;
    }
    if (!isOllama && !target.replayReasoningDeclined && msg.origin === self) {
      if (msg.reasoning_details) {
        out.reasoning_details = msg.reasoning_details;
        // OpenRouter takes the string or the details, not both.
        delete out.reasoning_content;
        sentProviderReasoning = true;
      }
      if (msg.content_parts) {
        out.content = msg.content_parts;
        sentProviderReasoning = true;
      }
    }
    // LiteLLM's `thinking_blocks`: Anthropic's thinking / redacted_thinking
    // blocks with their signatures, unmodified and in order, back to the
    // endpoint and model that produced them and nowhere else. Anthropic:
    // "When using extended thinking with tool use, you must pass thinking
    // blocks back to the API for the last assistant turn ... the entire
    // unmodified block" (docs.claude.com, build-with-claude/extended-thinking,
    // "Preserving thinking blocks"); LiteLLM: assistant messages take a
    // `thinking_blocks` list, echoed from the response's
    // `message.thinking_blocks` (docs.litellm.ai, reasoning_content / "Pass
    // `thinking` to Anthropic models" tool-calling section). Replaces the
    // plain reasoning_content, which would be the same text twice.
    if (!isOllama && target.replayReasoning && !target.replayReasoningDeclined && msg.origin === self && msg.thinking_blocks) {
      out.thinking_blocks = msg.thinking_blocks;
      delete out.reasoning_content;
      sentProviderReasoning = true;
    }
    // OpenAI's spec: an assistant message that only calls tools has
    // `content: null`. "" was rewritten by LiteLLM into a fabricated text block
    // ("[System: Empty message content sanitised to satisfy protocol]") inside
    // the model's own turn. Done where thinking_blocks are replayed (an
    // OpenAI-shaped endpoint, never Ollama); every other request stays the
    // bytes it always was (the byte-identity suites pin that).
    if (out.thinking_blocks !== undefined && msg.role === "assistant" && out.content === "" && Array.isArray(out.tool_calls) && out.tool_calls.length > 0) {
      out.content = null;
    }
    // Ollama's /api/chat takes an assistant message's reasoning as `thinking`.
    // It was dropped by the allow-list even where replay_reasoning = true was
    // declared; local lanes stay off unless declared (replayFieldsOf).
    if (isOllama && target.replayReasoning && msg.role === "assistant" && msg.reasoning_content) {
      out.thinking = msg.reasoning_content;
    }
    if (allowVision && Array.isArray(msg.images) && msg.images.length > 0) {
      if (isOllama) {
        out.images = msg.images.map((i) => i.data);
        sentVisionFrames = true;
      } else if (!useResponses) {
        if (msg.role === "user") {
          out.content = [
            { type: "text", text: msg.content },
            ...msg.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mimeType};base64,${i.data}` } })),
          ];
          sentVisionFrames = true;
        } else if (msg.role === "tool") {
          pendingToolImages.push({ toolCallId: msg.tool_call_id, toolName: msg.tool_name, images: msg.images });
        }
      }
    }
    wireMessages.push(out);
    wireMeta.push({ tool_call_id: msg.tool_call_id, tool_name: msg.tool_name });
  }
  flushToolImages();
  const normalizedWireMessages = normalizeWireToolMessages(wireMessages, isOllama, wireMeta);
  if (useResponses && allowVision) {
    sentVisionFrames = outgoing.some(
      (m) => (m.role === "user" || m.role === "tool") && Array.isArray(m.images) && m.images.length > 0
    );
  }
  const responsesTarget = useResponses && !allowVision ? { ...target, vision: false } : target;

  // Anthropic prompt-cache breakpoints, for an Anthropic-family target only
  // (prompt_cache.ts): the system prompt, the last tool and a rolling one on
  // the last message, at most four in all. Any other endpoint is sent the
  // bytes it was always sent.
  const cacheMarked = !useResponses && promptCacheOn(target) ? withCacheBreakpoints(normalizedWireMessages, tools) : undefined;
  const sentMessages = cacheMarked ? cacheMarked.messages : normalizedWireMessages;
  const sentTools = cacheMarked ? cacheMarked.tools : tools;
  const sentResponsesCacheKey =
    useResponses && target.promptCache !== false && !promptCacheRefused(target)
      ? (session ?? PROCESS_SESSION)
      : undefined;
  const payload: Record<string, unknown> = useResponses
    ? buildResponsesPayload(responsesTarget, outgoing, tools, streamed, self, sentResponsesCacheKey)
    : {
        model: target.model,
        messages: sentMessages,
        stream: streamed,
      };
  const maxTokens = Math.max(0, Math.floor(target.maxTokens ?? 0));
  const maxTokensField = target.maxTokensField ?? "max_tokens";
  if (!useResponses) {
    if (streamed) payload.stream_options = { include_usage: true };
    // The output limit, in the field this endpoint takes: Ollama's num_predict
    // inside `options`, else max_tokens -- or max_completion_tokens, for an
    // endpoint that refused max_tokens by name (see the 400 branch below).
    if ((target.kind ?? "ollama") === "ollama") {
      payload.options = {
        temperature: target.temperature,
        top_p: target.top_p,
        ...(maxTokens > 0 ? { num_predict: maxTokens } : {}),
        // B2: Ollama's native route takes the context it runs the model with here,
        // and truncates silently from the front when it is smaller than the prompt.
        // Only ever set on an Ollama target; see RouteTarget.ollamaCtx.
        ...(ollamaNumCtxOf(target) ? { num_ctx: ollamaNumCtxOf(target) } : {}),
      };
    } else {
      payload.temperature = target.temperature;
      payload.top_p = target.top_p;
      if (maxTokens > 0) payload[maxTokensField] = maxTokens;
    }
    // A coordinator's seed for this attempt (gnomon task --attempts), sent where
    // the endpoint takes one. Unset everywhere else: the bytes are unchanged.
    const attemptSeedValue = attemptSeed();
    if (attemptSeedValue !== undefined) {
      if (payload.options) (payload.options as Record<string, unknown>).seed = attemptSeedValue;
      else payload.seed = attemptSeedValue;
    }
    // The sweep knobs (sweep_knobs.ts, docs/CONTRACTS.md §32), each only when
    // declared. Sampling left to the provider is taken out of the object built
    // above, so every other key keeps its place and an undeclared surface sends
    // the bytes it always sent.
    if (target.samplingOmitted && target.samplingOmitted.length > 0) {
      const holder = (payload.options ?? payload) as Record<string, unknown>;
      for (const p of target.samplingOmitted) delete holder[p];
      if (payload.options && Object.keys(payload.options as object).length === 0) delete payload.options;
    }
    if (target.reasoningEffort) payload[REASONING_EFFORT_FIELD] = target.reasoningEffort;
    if (target.disableThinking === true) {
      if ((target.kind ?? "ollama") === "ollama") {
        payload.think = false;
      } else {
        payload.chat_template_kwargs = { enable_thinking: false };
      }
    }
    if (sentTools.length > 0) payload.tools = sentTools;
  }

  // One controller for every way a call ends early: the deadline, a streamed
  // reply going silent or running past its cap, and Esc. Aborting it closes
  // the socket, which is how the server learns to stop generating. A reply
  // nobody reads any more is still billed while it runs: on P2G (2026-11) the
  // relay billed data-anonymization 163,404 output tokens where gnomon counted
  // 81,742, the difference being generations abandoned at 300 s that ran on.
  //
  // Three clocks. `timeoutMs` (request_timeout_ms) is the wait for the first
  // byte -- for an unstreamed call that is the whole reply, as it always was.
  // Once a streamed body starts, every chunk re-arms the idle clock instead,
  // so a reply that is still being written is never cut off for being long.
  // The overall cap stops one that never ends.
  const idleMs = Math.max(1, target.streamIdleMs ?? 300_000);
  const totalMs = Math.max(1, target.streamTotalMs ?? 1_800_000);
  const controller = new AbortController();
  let timedOut: InferenceResult["timedOut"];
  const expire = (why: NonNullable<InferenceResult["timedOut"]>) => () => {
    timedOut = why;
    controller.abort(new DOMException(`model call timed out (${why})`, "TimeoutError"));
  };
  let clock = setTimeout(expire("first"), timeoutMs);
  const cap = streamed ? setTimeout(expire("total"), totalMs) : undefined;
  const rearm = (): void => {
    clearTimeout(clock);
    clock = setTimeout(expire("idle"), idleMs);
  };
  // `[resilience] first_token_timeout_ms`, opt-in, streamed calls only: a
  // fourth clock, from the send to the first token of the reply. A keep-alive
  // comment re-arms the idle clock (the server is alive) but does not stop
  // this one: a provider that queues a request for minutes while sending
  // keep-alives is exactly the stall it is for. Disarmed by the first token,
  // so a request that has produced output is never cut off by it.
  const firstTokenMs = streamed && target.firstTokenMs && target.firstTokenMs > 0 ? target.firstTokenMs : 0;
  let tokenClock = firstTokenMs > 0 ? setTimeout(expire("first_token"), firstTokenMs) : undefined;
  const firstToken = (): void => {
    if (tokenClock) clearTimeout(tokenClock);
    tokenClock = undefined;
  };
  const onCancel = (): void => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener("abort", onCancel, { once: true });
  // Set once the whole body has been read, so the finally below closes only a
  // connection that something walked away from.
  let drained = false;
  let answered = false;

  try {
    const dispatcher = modelFetchDispatcher();
    // The same bytes as before; held so the mediator record can size them.
    const body = JSON.stringify(payload);
    trace.bodyEst = estimateTokens(body);
    let sendHeaders = headers;
    let usedAuthCmd = false;
    if (needsAuthCmd || needsSigV4 || target.authHeader || target.authScheme) {
      const auth = needsAuthCmd
        ? await resolveEndpointAuthWithRenewal(headers, target, "POST", body)
        : applyEndpointAuthHeaders(headers, target, "POST", body);
      if (!auth.ok) {
        return { content: auth.error, code: 10, toolCalls: [] };
      }
      sendHeaders = auth.headers;
      usedAuthCmd = auth.usedCmd;
    }
    let res = await fetch(target.url, {
      method: "POST",
      headers: sendHeaders,
      body,
      signal: controller.signal,
      // No undici timeouts of its own: the clocks above are the only ones.
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
    // One-time token refresh (and optional api_key_refresh_cmd) if a short-lived
    // api_key_cmd token expired mid-session or across a long approval wait.
    if (res.status === 401 && usedAuthCmd && target.apiKeyCmd) {
      const refreshed = await resolveEndpointAuthWithRenewal(headers, target, "POST", body, { forceRefresh: true });
      if (refreshed.ok) {
        await res.text().catch(() => "");
        res = await fetch(target.url, {
          method: "POST",
          headers: refreshed.headers,
          body,
          signal: controller.signal,
          ...(dispatcher ? { dispatcher } : {}),
        } as RequestInit);
      }
    }
    answered = true;
    // A reply that is not an event stream (an error status, or a server that
    // ignored `stream: true` with explicit JSON) arrives as one body: there is
    // no first token to wait for, and the request deadline times it as before.
    const rawContentType = res.headers?.get?.("content-type") ?? "";
    if (!res.ok || !streamed || /(?:application\/json|\+json)/i.test(rawContentType)) firstToken();

    if (!res.ok) {
      // The body carries the reason; the status alone does not. Reporting
      // "400 Bad Request" and discarding the explanation sent a real session
      // hunting for a missing model that was in fact installed and working —
      // it simply could not accept a tools array.
      const body = await res.text().catch(() => "");
      const detail = (() => {
        try {
          const parsed = JSON.parse(body);
          return typeof parsed?.error === "string" ? parsed.error : body;
        } catch {
          return body;
        }
      })().trim();

      // The cache_control breakpoints this request carried, refused by name:
      // a strict gateway ("Extra inputs are not permitted"), or a model behind
      // it that does not cache. Code 10, so the retry wrapper does not resend
      // the identical request; callEndpoint resends it without them.
      if (
        ((cacheMarked && cacheMarked.added > 0) || sentResponsesCacheKey !== undefined) &&
        readCacheControlRefusal(res.status, detail)
      ) {
        return {
          content: `Model API error: ${res.status} ${res.statusText}` + (detail ? `\n${detail.slice(0, 500)}` : ""),
          code: 10,
          toolCalls: [],
          promptCacheRejected: true,
        };
      }
      if (sentVisionFrames && readVisionRefusal(res.status, detail)) {
        return {
          content: `Model API error: ${res.status} ${res.statusText}` + (detail ? `\n${detail.slice(0, 500)}` : ""),
          code: 10,
          toolCalls: [],
          visionRejected: true,
        };
      }

      // A rejected credential, told as a credential problem.
      //
      // The pre-flight above catches an UNSET declared variable. This is the
      // other half: a variable that is set but wrong or expired, or an endpoint
      // whose surface declares no api_key_env at all against a provider that
      // demands one. Both arrived as a bare `Model API error: 401 Unauthorized`
      // and a provider blob, which does not say which of the declared endpoints
      // rejected it or which variable supplied the key that was rejected.
      const authHint =
        res.status === 401 || res.status === 403
          ? `\n\n` +
            (target.authScheme === "aws-sigv4"
              ? `AWS SigV4 signed this request` +
                (target.endpoint ? ` (endpoint "${target.endpoint}")` : "") +
                `, so AWS rejected the credentials or region. Check AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN, and aws_region (or AWS_REGION).`
              : target.apiKeyCmd
              ? `The credential came from api_key_cmd` +
                (target.endpoint ? ` (endpoint "${target.endpoint}")` : "") +
                `, so the provider rejected it (expired, revoked, or wrong account). ` +
                (target.apiKeyRefreshCmd
                  ? `Renewal via api_key_refresh_cmd was attempted; re-authenticate your credential helper.`
                  : `Refresh or re-authenticate your credential helper (or declare api_key_refresh_cmd in .gnomon/config.toml).`)
              : target.apiKeyEnv
              ? `The key came from $${target.apiKeyEnv}` +
                (target.authHeader ? ` via header "${target.authHeader}"` : "") +
                (target.endpoint ? ` (endpoint "${target.endpoint}")` : "") +
                `, so it is set but the provider rejected it — wrong key, wrong ` +
                `account, or expired. Replace it with: gnomon key set ` +
                `${target.endpoint ?? "<endpoint>"}`
              : (target.endpoint
                  ? `Endpoint "${target.endpoint}" declares no api_key_env`
                  : `This endpoint declares no api_key_env`) +
                `, so no Authorization header was sent. If this provider needs ` +
                `a key, add api_key_env = "<VARIABLE>" to its [endpoints] block ` +
                `in .gnomon/config.toml, then: gnomon key set ` +
                `${target.endpoint ?? "<endpoint>"}`)
          : "";

      // The model answered and the SERVER could not parse its tool call.
      //
      // Ollama says "error parsing tool call: raw='…'" and llama-server says
      // "Failed to parse input at pos N" (or "…tool call…"), both as a 500 --
      // which classifyFailure files as 12, provider_unreachable, so the
      // identical request was re-sent as though the endpoint were down and the
      // turn ended as an apparatus failure once the budget ran out. The
      // endpoint is up; the model wrote a call its template cannot express.
      // That is a malformed call, and the loop gives it a repair turn.
      //
      // NOT VERIFIED against live servers: the phrasings are matched loosely
      // and were not reproduced here. A wording that does not match falls back
      // to the old path (12, retried), not to something worse.
      if (/error parsing tool call|failed to parse (?:the )?(?:tool call|input at pos)/i.test(detail)) {
        return {
          content: "",
          code: 0,
          toolCalls: [],
          toolCallUnparsed: detail.slice(0, 500),
        };
      }
      // The endpoint refused the output limit itself: a value above its own
      // maximum (DeepSeek's non-thinking models take 8k), more than the window
      // has left (vLLM: "'max_tokens' ... is too large"), or the field name
      // (OpenAI's reasoning models: "Use 'max_completion_tokens' instead").
      // Named on the result so the caller can resend in the shape it accepts,
      // announced and recorded, rather than ending the turn on a limit the
      // harness chose. Only a 400 that names the field counts.
      const maxTokensRejected =
        res.status === 400 ? readLimitRefusal(detail, maxTokens, maxTokensField) : undefined;
      // The chat template refused a system message after the first: vLLM
      // serving Qwen3.x says "System message must be at the beginning." as a
      // 400 (M1, 2026-11). llama.cpp prefixes a template's raise with "Jinja
      // Exception: " and, read in its source (common/chat.cpp, server.cpp
      // ex_wrapper; not reproduced live), answers 400 where the template
      // autoparser rethrows it and 500 where it does not -- and a 500 is
      // retried as an outage for the whole transport grace. So a match is
      // filed as 10, a request that fails the same way twice, whatever the
      // status. Only when the request carried such a message and was not
      // already sent with them as user messages: otherwise the resend could
      // not differ. Ollama's /api/chat renders its own templates and is left
      // as it was.
      const steerRoleRejected =
        !isOllama &&
        target.steerRole !== "user" &&
        hasLateSystem(messages) &&
        readSteerRoleRefusal(detail);
      // Reasoning gnomon replayed on its own account (replay_reasoning not
      // declared) and the server named it in a 400: the strict-schema refusal
      // ("Extra inputs are not permitted, field: 'messages[3].reasoning_content'").
      // A declared replay is left to fail as declared.
      // The provider refusing its own reasoning objects back is not expected
      // (both document sending them), but a strict schema naming the field is
      // handled the same way rather than failing every later request.
      const replayRejected =
        !steerRoleRejected &&
        res.status === 400 &&
        ((target.replayReasoning === true &&
          target.replayReasoningSource === "default" &&
          /reasoning_content/i.test(detail)) ||
          (sentProviderReasoning && /reasoning_details|thinking/i.test(detail)));
      return {
        content:
          `Model API error: ${res.status} ${res.statusText}` +
          (detail ? `\n${detail.slice(0, 500)}` : "") +
          authHint,
        code: steerRoleRejected || replayRejected ? 10 : classifyFailure({ status: res.status, message: detail }),
        toolCalls: [],
        toolsUnsupported:
          res.status === 400 && /does not support tools/i.test(detail),
        ...(maxTokensRejected ? { maxTokensRejected } : {}),
        ...(steerRoleRejected ? { steerRoleRejected: true } : {}),
        ...(replayRejected ? { replayRejected: true } : {}),
      };
    }

    // A reply is coming: from here, one that ends without a usage report is
    // tokens nobody counted. A non-2xx above is not -- a 429 or a 400 is
    // refused before any generation, and counting those flagged every session
    // whose endpoint renamed max_tokens once as a floor.
    trace.reached = true;

    // A server that ignores `stream: true` answers with one JSON body, and is
    // read as one. When `Content-Type` is `text/event-stream` we stream at once;
    // when a proxy or gateway omits/mislabels `Content-Type` on a `stream: true`
    // response, classifyStreamBody peeks the leading bytes so valid SSE still
    // streams instead of crashing in res.json().
    const contentType = res.headers?.get?.("content-type") ?? "";
    const classified = streamed && res.body ? await classifyStreamBody(res.body, contentType) : null;
    if (classified && !classified.isSse) firstToken();
    const readJsonBody = async (): Promise<any> =>
      classified ? JSON.parse(await new Response(classified.body).text()) : res.json();
    if (useResponses) {
      if (classified?.isSse) {
        const rs = await readResponsesStream(
          classified.body,
          () => {
            trace.firstByteAt ??= Date.now();
            rearm();
          },
          tokenClock ? firstToken : undefined
        );
        drained = rs.complete;
        if (rs.error) {
          const read = classifyFailure({ status: rs.error.status, message: rs.error.message });
          const code =
            rs.error.status === undefined && read === 10 && !/invalid_request/i.test(rs.error.type ?? "")
              ? 12
              : read;
          return {
            content: `Model API error (in the stream): ${rs.error.message.slice(0, 500)}`,
            code,
            toolCalls: [],
          };
        }
        if (!rs.complete || !rs.response) {
          return {
            content:
              `The stream from ${target.url} ended before the reply was complete ` +
              `(no response.completed event).`,
            code: 12,
            streamBroken: true,
            toolCalls: [],
          };
        }
        const parsed = parseResponsesObject(rs.response, target, normaliseToolCalls);
        const engineTelemetry = extractEngineTelemetry(
          res.headers,
          rs.response as Record<string, unknown>,
          telemetryExtraPrefixes(target)
        );
        trace.detail = parsed.usageDetail;
        trace.reasoningChars = parsed.reasoning?.length ?? 0;
        const streamDecodeMs =
          trace.firstByteAt !== undefined ? Math.max(0, Date.now() - trace.firstByteAt) : 0;
        const streamTokens = parsed.usage?.output ?? Math.max(1, Math.ceil((parsed.content.length + (parsed.reasoning?.length ?? 0)) / 4));
        const streamTps =
          streamDecodeMs >= 1000 && streamTokens >= 4
            ? +(streamTokens / (streamDecodeMs / 1000)).toFixed(2)
            : undefined;
        return {
          content: parsed.content,
          ...(rs.unparsed > 0 ? { droppedChunks: rs.unparsed } : {}),
          ...(streamDecodeMs >= 1000 && streamTps !== undefined ? { streamDecodeMs, streamTps } : {}),
          code: 0,
          toolCalls: parsed.toolCalls,
          rawToolCalls: parsed.rawToolCalls,
          usage: parsed.usage,
          finishReason: parsed.finishReason,
          ...(engineTelemetry ? { engineTelemetry } : {}),
          ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
          ...(parsed.responsesReasoning ? { responsesReasoning: parsed.responsesReasoning, origin: parsed.origin } : {}),
        };
      }
      let json: any;
      try {
        json = await readJsonBody();
      } catch (err) {
        if (!(err instanceof SyntaxError || (err as { name?: unknown })?.name === "SyntaxError")) throw err;
        drained = true;
        return {
          content:
            `The endpoint at ${target.url} answered ${res.status} with a body that is not JSON ` +
            `(${String((err as Error).message).slice(0, 160)}) — a proxy or gateway page, or a reply cut off in transit.`,
          code: 12,
          unreadable: true,
          toolCalls: [],
        };
      }
      drained = true;
      const parsed = parseResponsesObject(json, target, normaliseToolCalls);
      const engineTelemetry = extractEngineTelemetry(
        res.headers,
        json as Record<string, unknown>,
        telemetryExtraPrefixes(target)
      );
      trace.detail = parsed.usageDetail;
      trace.reasoningChars = parsed.reasoning?.length ?? 0;
      return {
        content: parsed.content,
        code: 0,
        toolCalls: parsed.toolCalls,
        rawToolCalls: parsed.rawToolCalls,
        usage: parsed.usage,
        finishReason: parsed.finishReason,
        ...(engineTelemetry ? { engineTelemetry } : {}),
        ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
        ...(parsed.responsesReasoning ? { responsesReasoning: parsed.responsesReasoning, origin: parsed.origin } : {}),
      };
    }
    if (classified?.isSse) {
      const s = await readChatStream(
        classified.body,
        () => {
          trace.firstByteAt ??= Date.now();
          rearm();
        },
        tokenClock ? firstToken : undefined,
        target.thinkCapTokens ? { thinkCapTokens: target.thinkCapTokens } : {}
      );
      drained = s.complete;
      trace.detail = s.usageDetail;
      trace.reasoningChars = s.reasoning.length;
      // A runaway reply: not drained, so the finally below closes the
      // connection and the server stops generating it.
      if (s.thinkCut) {
        return { content: "", code: 0, toolCalls: [], thinkCut: s.thinkCut, usage: s.usage };
      }
      if (s.error) {
        // An error sent in place of a chunk: the request was accepted and
        // failed on the way. Read exactly as the same text in a non-2xx body.
        if (/error parsing tool call|failed to parse (?:the )?(?:tool call|input at pos)/i.test(s.error.message)) {
          return { content: "", code: 0, toolCalls: [], toolCallUnparsed: s.error.message.slice(0, 500), usage: s.usage };
        }
        // Without a numeric status, classifyFailure files an unrecognised
        // message as 10, a request that will fail the same way twice. In a
        // stream that is backwards: the request was accepted and generation
        // had started, so what broke is the server -- OpenAI's own mid-stream
        // failure is {"type": "server_error", "code": null}. So 12 unless the
        // text says the prompt did not fit (13) or timed out (11), or the
        // server calls the request itself invalid.
        const read = classifyFailure({ status: s.error.status, message: s.error.message });
        const code =
          s.error.status === undefined && read === 10 && !/invalid_request/i.test(s.error.type ?? "")
            ? 12
            : read;
        return {
          content: `Model API error (in the stream): ${s.error.message.slice(0, 500)}`,
          code,
          toolCalls: [],
          usage: s.usage,
        };
      }
      if (!s.complete) {
        return {
          content:
            `The stream from ${target.url} ended before the reply was complete ` +
            `(no finish_reason and no [DONE]).`,
          code: 12,
          streamBroken: true,
          toolCalls: [],
          usage: s.usage,
        };
      }
      const raw = s.toolCalls.map((c) => ({
        ...(c.id !== undefined ? { id: c.id } : {}),
        type: c.type ?? "function",
        function: { name: c.name, arguments: c.args },
        ...(c.extra !== undefined ? { extra_content: c.extra } : {}),
      }));
      // Content first and reasoning last, as below. A stream cannot tell a
      // null content from an empty one, so the reasoning stands in only for a
      // reply with no text and no tool call -- the case it exists for.
      const promoted = !(s.content !== "" || raw.length > 0 || isEmptyReasoning(s.reasoning));
      const content = promoted ? s.reasoning : s.content;
      const engineTelemetry = extractEngineTelemetry(
        res.headers,
        s.engineTelemetry,
        telemetryExtraPrefixes(target)
      );
      const streamDecodeMs =
        trace.firstByteAt !== undefined ? Math.max(0, Date.now() - trace.firstByteAt) : 0;
      const estTokens = Math.max(
        1,
        Math.ceil((content.length + (s.reasoning?.length ?? 0)) / 4)
      );
      const streamTokens = s.usage?.output ?? estTokens;
      const streamTps =
        streamDecodeMs >= 1000 && streamTokens >= 4
          ? +(streamTokens / (streamDecodeMs / 1000)).toFixed(2)
          : undefined;
      return {
        content,
        ...(promoted && content ? { reasoningOnly: true } : {}),
        ...(s.unparsed > 0 ? { droppedChunks: s.unparsed } : {}),
        ...(streamDecodeMs >= 1000 && streamTps !== undefined ? { streamDecodeMs, streamTps } : {}),
        code: 0,
        toolCalls: normaliseToolCalls(raw),
        rawToolCalls: raw,
        usage: s.usage,
        finishReason: s.finishReason,
        ...(engineTelemetry ? { engineTelemetry } : {}),
        ...(!promoted && s.reasoning && !isEmptyReasoning(s.reasoning) ? { reasoning: s.reasoning } : {}),
        ...(s.reasoningFromParts ? { reasoningFromParts: true } : {}),
        ...streamedReplay(s, promoted, target),
      };
    }

    // A body that is not JSON is told as that. The SyntaxError `res.json()`
    // throws used to reach the catch below, where classifyFailure filed it as
    // 10 -- "the request was wrong" -- so a proxy's HTML error page sent with
    // a 200 ended the turn on the first occurrence, unretried, as
    // "Model unavailable at <url>: Unexpected token '<'". The request was
    // fine; the reply was not. Found by `gnomon chaos` (corrupt.content).
    // V8's message quotes the start of the body, which is the diagnosis.
    let json: any;
    try {
      json = await readJsonBody();
    } catch (err) {
      if (!(err instanceof SyntaxError || (err as { name?: unknown })?.name === "SyntaxError")) throw err;
      drained = true;
      return {
        content:
          `The endpoint at ${target.url} answered ${res.status} with a body that is not JSON ` +
          `(${String((err as Error).message).slice(0, 160)}) — a proxy or gateway page, or a reply cut off in transit.`,
        code: 12,
        unreadable: true,
        toolCalls: [],
      };
    }
    drained = true;
    const message = json.choices?.[0]?.message ?? json.message ?? {};
    // reasoning_content is read, and last. A reasoning model that answers only
    // in its thinking channel returns content: null, which this read as "" — an
    // empty turn the loop then labelled a completed answer. Measured on one
    // benchmark arm: 5 of 13 failures were a zero-tool-call, zero-text turn
    // recorded as `answered`, and the outcome split was absolute — empty final
    // answer 0/10 passed, prose final answer 7/10 passed. Two other models on
    // the same tasks and the same prompt never produced one, so this is the
    // transport reading, not the prompt.
    //
    // Except a placeholder. OpenCode Go's free tier sends content: null with
    // reasoning "No reasoning available." -- read as content, that sentence
    // became the rationale of every step and, on 2026-10-21, the whole final
    // answer of a 75-call audit. It is an empty reply, and the loop's
    // empty-reply handling is what should see it.
    //
    // And only for a reply with no tool call -- the case it exists for, and
    // what a streamed reply does. OpenAI-style servers send content: null
    // beside tool_calls as a matter of course, and promoting the reasoning
    // there replayed the model's thinking to it as something it had said.
    // Content parts can carry the reasoning themselves (partsReasoning) when
    // no field does.
    const fieldReasoning = readReasoning(message);
    const partReasoning =
      fieldReasoning === undefined && Array.isArray(message.content) ? partsReasoning(message.content) || undefined : undefined;
    const reasoning = fieldReasoning ?? partReasoning;
    trace.detail = readUsageDetail(json);
    trace.reasoningChars = typeof reasoning === "string" ? reasoning.length : 0;
    const raw: unknown[] = Array.isArray(message.tool_calls)
      ? message.tool_calls
      : [];
    // `content` as an array of content parts, not a string. Read as the text
    // of its parts, and said once per turn by the loop (`contentParts`): it
    // reached `.trim()` as an array and the TypeError ended the run as
    // "gnomon task could not start", exit 10 (gnomon chaos, schema.content).
    const contentParts = Array.isArray(message.content);
    // The provider's own objects, kept verbatim for replayFields.
    const rawParts: unknown[] | undefined =
      contentParts && partsReasoning(message.content) ? [...message.content] : undefined;
    const details: unknown[] | undefined =
      Array.isArray(message.reasoning_details) && message.reasoning_details.length > 0
        ? message.reasoning_details
        : undefined;
    const thinkingBlocks: unknown[] | undefined =
      Array.isArray(message.thinking_blocks) && message.thinking_blocks.length > 0 ? message.thinking_blocks : undefined;
    if (contentParts) message.content = partsText(message.content);
    else if (message.content != null && typeof message.content !== "string") {
      message.content = JSON.stringify(message.content);
    }
    const content =
      message.content ??
      json.response ??
      (raw.length > 0 || (typeof reasoning === "string" && isEmptyReasoning(reasoning)) ? "" : reasoning) ??
      "";
    // A provider's refusal arrives as finish_reason "content_filter" on an
    // OpenAI-shaped body, and as stop_reason "refusal" on an Anthropic-shaped one.
    const finishReason =
      json.choices?.[0]?.finish_reason ??
      json.done_reason ??
      (json.stop_reason === "refusal" ? "content_filter" : undefined);

    const toolCalls = normaliseToolCalls(raw);
    // The reasoning stood in for a null content (and no `response`).
    const reasoningOnly =
      message.content == null && json.response == null && content !== "" && content === reasoning;

    // The reasoning, unless it already stands in for the content above.
    const kept =
      typeof reasoning === "string" && reasoning && !isEmptyReasoning(reasoning) && content !== reasoning
        ? { reasoning }
        : {};
    const engineTelemetry = extractEngineTelemetry(
      res.headers,
      json as Record<string, unknown>,
      telemetryExtraPrefixes(target)
    );
    return {
      content,
      code: 0,
      toolCalls,
      rawToolCalls: raw,
      usage: readUsage(json),
      finishReason,
      ...(engineTelemetry ? { engineTelemetry } : {}),
      ...(reasoningOnly ? { reasoningOnly: true } : {}),
      ...(contentParts ? { contentParts: true } : {}),
      ...kept,
      ...(partReasoning !== undefined && "reasoning" in kept ? { reasoningFromParts: true } : {}),
      ...(details ? { reasoningDetails: details } : {}),
      ...(rawParts ? { rawContent: rawParts } : {}),
      ...(thinkingBlocks ? { thinkingBlocks } : {}),
      ...(details || rawParts || thinkingBlocks ? { origin: `${target.url}|${target.model}` } : {}),
    };
  } catch (err) {
    if (signal?.aborted) {
      return { content: CANCELLED, code: 2, toolCalls: [] };
    }
    // One of gnomon's own clocks ran out. A timeout (11) whichever it was --
    // the server accepted the request and was still working on it, or had
    // stopped mid-reply -- never an unreachable endpoint (12).
    if (timedOut) {
      trace.reached = true;
      const secs = (ms: number) => `${Math.round(ms / 100) / 10}s`;
      return {
        content:
          timedOut === "first"
            ? `Model unavailable at ${target.url}: no ` +
              (streamed ? "first byte" : "reply") +
              ` within ${secs(timeoutMs)} ([resilience] request_timeout_ms)`
            : timedOut === "first_token"
              ? `Model unavailable at ${target.url}: no first token within ${secs(firstTokenMs)} ` +
                `([resilience] first_token_timeout_ms), so the request was aborted.`
            : timedOut === "idle"
              ? `The stream from ${target.url} went silent for ${secs(idleMs)} mid-reply ` +
                `([resilience] stream_idle_timeout_ms), so the request was aborted.`
              : `The streamed reply from ${target.url} ran past ${secs(totalMs)} ` +
                `([resilience] stream_total_timeout_ms), so the request was aborted.`,
        code: 11,
        timedOut,
        toolCalls: [],
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    const errno = causeCode(err);

    // A streamed body that broke off after the headers arrived: the endpoint
    // answered, then the connection went. Not a refused socket.
    if (streamed && answered) {
      return {
        content:
          `The stream from ${target.url} broke off mid-reply: ${msg}` +
          (errno && !msg.includes(errno) ? ` (${errno})` : ""),
        code: 12,
        streamBroken: true,
        toolCalls: [],
      };
    }

    // Nothing is listening on this box.
    //
    // The generic line was `Model unavailable at http://127.0.0.1:11434/api/chat:
    // fetch failed`, which is true and useless: "fetch failed" is what Node's
    // fetch says for a DNS failure, a TLS failure, a reset and a refusal alike,
    // and the user cannot tell from it whether the address is wrong, the network
    // is down, or they simply never started the server. On a first run it is
    // almost always the last one.
    //
    // ECONNREFUSED to a loopback address is the one case that admits a single
    // definite reading: the kernel answered, and no process holds that port.
    // That is worth saying plainly, with the port in it.
    //
    // THE RETRY RULE for this case, which changed. It used to change only the
    // message: the inherited 60s `transport_grace_ms` default still applied,
    // and the reason given was that shortening it would silently redefine a
    // declared setting. But the default is not a declaration. On a first run
    // with no server, the first message knocked for a minute, and `/quit`
    // queued behind the retry -- so the newcomer this message is written for
    // could not even leave.
    //
    // So now: when the surface DECLARES `transport_grace_ms`, it is honoured
    // exactly, for loopback as for anything else -- someone who wrote it down
    // may well be starting the server in another terminal. When it does not,
    // a refused loopback socket gets LOCAL_REFUSED_GRACE_MS (a few seconds),
    // enough for a server mid-start and no more. `refusedLocally` carries the
    // distinction to callEndpointWithRetry; a refused REMOTE socket keeps the
    // full grace either way, because that is the provider blip it exists for.
    if (errno === "ECONNREFUSED" && isLoopbackUrl(target.url)) {
      let where = target.url;
      try {
        const u = new URL(target.url);
        where = `${u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
      } catch {
        /* keep the raw URL */
      }
      // What to do, as an indented block so the answer renderer keeps each
      // command on its own line (two-space lines were reflowed into one run
      // of prose). Named in the order a first run needs them: start the
      // server that is installed, get the model the project names, or use a
      // cloud model instead -- each through `gnomon setup`, which asks before
      // it downloads or writes anything.
      //
      // Only an Ollama endpoint is told to start Ollama and pull a tag. An
      // OpenAI-compatible one on loopback (llama-server, LM Studio, vLLM) is
      // someone's own server: telling them to start Ollama would be wrong,
      // and setup's --pull would fetch into a runtime they do not use.
      const ollamaish = (target.kind ?? "ollama") === "ollama";
      const which = target.endpoint ? ` ("${target.endpoint}", ${target.url})` : ` (${target.url})`;
      const todo = ollamaish
        ? `Start Ollama, download the model this project names, or use a cloud ` +
          `model instead (setup asks before it downloads or writes anything):\n\n` +
          `    ollama serve\n` +
          `    gnomon setup --pull ${target.model || "<tag>"}\n`
        : `Start the server behind ${target.endpoint ? `"${target.endpoint}"` : "it"} ` +
          `(llama-server, LM Studio, vLLM or whichever serves ${where}), or use ` +
          `a cloud model instead (setup asks before it writes anything):\n\n` +
          `    gnomon endpoint list    # every endpoint and what answers\n`;
      return {
        content:
          `Nothing is listening on ${where} — the connection was refused, ` +
          `so no model server is running there.\n\n` +
          `This is a local endpoint${which}, so gnomon cannot start it for you. ` +
          todo +
          `    gnomon setup --cloud-endpoint opencode-go --cloud-model <id>\n` +
          `    gnomon setup        # or choose step by step\n\n` +
          `If the server IS running, it is on a different port than the surface ` +
          `declares — check [endpoints] in .gnomon/config.toml; \`gnomon doctor\` ` +
          `shows every role and what answers.`,
        refusedLocally: true,
        code: classifyFailure({
          errName: err instanceof Error ? err.name : undefined,
          message: msg,
        }),
        toolCalls: [],
      };
    }

    return {
      content:
        `Model unavailable at ${target.url}: ${msg}` +
        // The errno is the whole diagnosis and Node buries it on `.cause`, so
        // surface it. Without this every transport failure read "fetch failed".
        (errno && !msg.includes(errno) ? ` (${errno})` : ""),
      // undici's own deadlines are a timeout, not an unreachable endpoint: the
      // server accepted the request and was still working on it.
      code: /^UND_ERR_(HEADERS|BODY)_TIMEOUT$/.test(errno ?? "")
        ? 11
        : classifyFailure({
            errName: err instanceof Error ? err.name : undefined,
            message: msg,
          }),
      toolCalls: [],
    };
  } finally {
    clearTimeout(clock);
    if (cap) clearTimeout(cap);
    firstToken();
    signal?.removeEventListener("abort", onCancel);
    // A reply abandoned part-way -- an error chunk, a timeout, Esc -- has its
    // connection closed here, so the server stops writing it.
    if (!drained) controller.abort();
  }
}

/**
 * Tool calls in the backend's shape, normalised. Ollama sends `arguments` as
 * an object, OpenAI as a JSON string; parseToolArgs reads either.
 */
function normaliseToolCalls(raw: unknown[]): ToolCall[] {
  return raw.map((c) => {
    const call = c as {
      id?: string;
      name?: string;
      arguments?: unknown;
      function?: { name?: string; arguments?: unknown };
    };
    return {
      id: call.id,
      name: call.function?.name ?? call.name ?? "",
      args: parseToolArgs(call.function?.arguments ?? call.arguments),
    };
  });
}

/** What a streamed chat completion added up to. */
export interface StreamedReply {
  content: string;
  /** reasoning_content (DeepSeek, llama.cpp) or reasoning (OpenRouter, Ollama) */
  reasoning: string;
  /** Assembled by index; `args` is the concatenated arguments string */
  toolCalls: Array<{ id?: string; type?: string; name: string; args: string; extra?: unknown }>;
  /** `reasoning_details` pieces, merged by index (mergeReasoningDetails) */
  reasoningDetails?: Array<Record<string, unknown>>;
  /** How the stream's thinking parts held their text: Mistral's list, or a plain string */
  thinkingShape?: "list" | "string";
  /** The last signature a thinking part carried */
  thinkingSignature?: string;
  /** LiteLLM `thinking_blocks`, kept verbatim in arrival order */
  thinkingBlocks?: Array<Record<string, unknown>>;
  finishReason?: string;
  usage?: TokenUsage;
  /** Cached and reasoning tokens, when the usage chunk carried them */
  usageDetail?: UsageDetail;
  /** Optional engine telemetry payload carried in an SSE chunk (augur_telemetry / engine_telemetry / timings) */
  engineTelemetry?: Record<string, unknown>;
  /** An `error` the server sent in place of a chunk */
  error?: { message: string; status?: number; type?: string };
  /** A finish_reason or [DONE] arrived, so the reply is whole */
  complete: boolean;
  /**
   * The reasoning came from content parts (partsReasoning), not a reasoning
   * field. Shown like any other, and never learned as a replay signal: those
   * providers (Mistral, Cohere, Anthropic-shaped relays) take their parts back
   * inside `content`, and sent a `reasoning_content` field a strict one
   * answers 422.
   */
  reasoningFromParts?: boolean;
  /**
   * Reading stopped because the reasoning passed `opts.thinkCapTokens` with no
   * answer text and no tool call (think_cap.ts). `complete` stays false.
   */
  thinkCut?: { tokens: number; chars: number };

  /**
   * `data:` lines that were not JSON. Each was a chunk of the reply, and its
   * text is not in `content`. Skipped as before; counted so the loop can say
   * the reply may be missing text, which it used to drop without a word
   * (gnomon chaos, corrupt.stream).
   */
  unparsed: number;
}

/**
 * Whether a streamed reply has run away (think_cap.ts): reasoning past `cap`
 * tokens with no answer text and no tool call yet. The reasoning is counted
 * as the trace shows it -- the provider's channel (reasoning_content,
 * reasoning, thinking, reasoning_details text, thinking parts) and any inline
 * markup in the content (`reasoningOf`, `splitThinking`) -- at estimateTokens'
 * rate. Answer text outside the markup, or any tool call, means the reply is
 * acting and it is never cut.
 */
export function reasoningRunaway(
  channel: string,
  content: string,
  toolCalls: number,
  cap: number
): { tokens: number; chars: number } | undefined {
  const s = runawayState(channel, content, toolCalls, cap);
  return typeof s === "object" ? s : undefined;
}

/**
 * reasoningRunaway with the reason it did not cut: "acting" once the reply
 * has answer text or a tool call. Both only grow as the stream goes on, so
 * the stream reader stops measuring at the first "acting" rather than
 * re-splitting the whole accumulated reply on every later chunk.
 */
function runawayState(
  channel: string,
  content: string,
  toolCalls: number,
  cap: number
): { tokens: number; chars: number } | "acting" | "under" {
  if (toolCalls > 0) return "acting";
  // Cheap gate: until the raw text could hold `cap` tokens, nothing to measure.
  if (estimateTokens(channel) + estimateTokens(content) <= cap) return "under";
  const split = content === "" ? { think: "", answer: "" } : splitThinking(content);
  if (split.answer.trim() !== "") return "acting";
  const thought = reasoningOf(channel, split.think);
  const tokens = estimateTokens(thought);
  return tokens > cap ? { tokens, chars: thought.length } : "under";
}

/**
 * Read an OpenAI-shaped chat-completions stream (server-sent events) to its end.
 *
 * `onData` is called for every piece of the body that arrives, comments
 * included: a server that sends `: keep-alive` while it queues the request
 * (DeepSeek and OpenRouter both do) is alive, and the idle clock must see it.
 *
 * Usage is taken from whichever chunk carries it -- the empty-choices chunk
 * `stream_options.include_usage` asks for, or the last delta on servers that
 * attach it there -- and the last one wins, so a server that reports running
 * totals is read at its final count.
 */
export async function readChatStream(
  body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>,
  onData?: () => void,
  /**
   * Called for each chunk that carries part of the reply -- content,
   * reasoning or a tool call -- and never for a keep-alive comment or an
   * empty role chunk. The first-token watchdog reads it.
   */
  onToken?: () => void,
  /** `thinkCapTokens`: stop reading once a reply runs away (reasoningRunaway). */
  opts: { thinkCapTokens?: number } = {}
): Promise<StreamedReply> {
  const out: StreamedReply = { content: "", reasoning: "", toolCalls: [], complete: false, unparsed: 0 };
  // Zeroed once the reply is acting (runawayState): it can no longer be cut.
  let capAt = opts.thinkCapTokens && opts.thinkCapTokens > 0 ? opts.thinkCapTokens : 0;
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let done = false;
  // A stream's tool-call index, to the call it currently names.
  const slotOf = new Map<number, number>();

  const dispatch = (): void => {
    if (data.length === 0) return;
    const text = data.join("\n");
    data = [];
    if (text.trim() === "[DONE]") {
      out.complete = true;
      done = true;
      return;
    }
    let chunk: Record<string, any>;
    try {
      chunk = JSON.parse(text);
    } catch {
      // Not JSON, so not a chunk -- but a data line that is blank carried
      // nothing, and one that is not was a piece of the reply.
      if (text.trim() !== "") out.unparsed++;
      return;
    }
    if (chunk?.error) {
      const e = chunk.error;
      const status = typeof e?.code === "number" ? e.code : typeof e?.status === "number" ? e.status : undefined;
      out.error = {
        message: typeof e === "string" ? e : typeof e?.message === "string" ? e.message : JSON.stringify(e),
        status,
        ...(typeof e?.type === "string" ? { type: e.type } : {}),
      };
      done = true;
      return;
    }
    const usage = readUsage(chunk);
    if (usage && (usage.input !== undefined || usage.output !== undefined)) out.usage = usage;
    const detail = readUsageDetail(chunk);
    if (detail) out.usageDetail = detail;
    for (const tk of ["augur_telemetry", "engine_telemetry", "timings"] as const) {
      if (chunk?.[tk] && typeof chunk[tk] === "object" && chunk[tk] !== null) {
        (out.engineTelemetry ??= {})[tk] = chunk[tk];
      }
    }
    const choice = chunk?.choices?.[0];
    if (!choice) return;
    const delta = choice.delta ?? choice.message ?? {};
    // Mistral streams its content as part arrays too, thinking parts included;
    // they were skipped whole, answer and reasoning both.
    const parts = Array.isArray(delta.content) ? delta.content : undefined;
    if (typeof delta.content === "string") out.content += delta.content;
    else if (parts) out.content += partsText(parts);
    const fromField = readReasoning(delta);
    const fromParts = fromField === undefined && parts ? partsReasoning(parts) : "";
    const thought = fromField ?? (parts ? fromParts : undefined);
    if (typeof thought === "string") out.reasoning += thought;
    if (fromField) out.reasoningFromParts = false;
    else if (fromParts && out.reasoningFromParts === undefined) out.reasoningFromParts = true;
    if (Array.isArray(delta.thinking_blocks)) {
      mergeThinkingBlocks((out.thinkingBlocks ??= []), delta.thinking_blocks);
    }
    if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length > 0) {
      mergeReasoningDetails((out.reasoningDetails ??= []), delta.reasoning_details);
    }
    if (parts) {
      for (const p of parts) {
        if (!p || typeof p !== "object" || (p as Record<string, unknown>).type !== "thinking") continue;
        const part = p as Record<string, unknown>;
        out.thinkingShape ??= Array.isArray(part.thinking) ? "list" : "string";
        if (typeof part.signature === "string") out.thinkingSignature = part.signature;
      }
    }
    if (
      onToken &&
      ((typeof delta.content === "string" && delta.content !== "") ||
        (parts !== undefined && parts.length > 0) ||
        (typeof thought === "string" && thought !== "") ||
        (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0))
    ) {
      onToken();
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        // By index, which every server checked sends -- but an id is the
        // stronger signal. A server that sends each parallel call whole, every
        // one at index 0, would otherwise have two calls merged into one named
        // "readbash" with two JSON objects for arguments. So a new id at an
        // index already holding another call opens a new call, and the index
        // follows it. Without an index, a new id opens a call and anything else
        // continues the last.
        const id = typeof tc?.id === "string" && tc.id ? tc.id : undefined;
        let at: number;
        if (typeof tc?.index === "number") {
          const held = slotOf.get(tc.index);
          if (held === undefined || (id && out.toolCalls[held]!.id && out.toolCalls[held]!.id !== id)) {
            at = out.toolCalls.length;
            slotOf.set(tc.index, at);
          } else {
            at = held;
          }
        } else {
          at =
            id && !out.toolCalls.some((c) => c.id === id)
              ? out.toolCalls.length
              : Math.max(0, out.toolCalls.length - 1);
        }
        const slot = (out.toolCalls[at] ??= { name: "", args: "" });
        if (typeof tc?.id === "string" && tc.id) slot.id = tc.id;
        if (typeof tc?.type === "string") slot.type = tc.type;
        const name = tc?.function?.name;
        if (typeof name === "string" && name !== slot.name) slot.name += name;
        const args = tc?.function?.arguments;
        if (typeof args === "string") slot.args += args;
        else if (args && typeof args === "object") slot.args = JSON.stringify(args);
        // Gemini 3's thought signature rides here and must be echoed back;
        // the stream kept only id, type, name and arguments, so it was lost.
        if (tc?.extra_content !== undefined && tc.extra_content !== null) slot.extra = tc.extra_content;
      }
    }
    if (typeof choice.finish_reason === "string" && choice.finish_reason) {
      out.finishReason = choice.finish_reason;
      out.complete = true;
    }
    if (capAt > 0 && !out.complete) {
      const run = runawayState(out.reasoning, out.content, out.toolCalls.length, capAt);
      if (run === "acting") capAt = 0;
      else if (run !== "under") {
        out.thinkCut = run;
        done = true;
      }
    }
  };

  const take = (line: string): void => {
    if (line === "") return dispatch();
    if (line.startsWith(":")) return; // a comment: keep-alive
    if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    // event:, id: and retry: carry nothing a chat reply needs.
  };

  for await (const bytes of body as AsyncIterable<Uint8Array>) {
    onData?.();
    buffer += decoder.decode(bytes, { stream: true });
    let nl: number;
    while (!done && (nl = buffer.indexOf("\n")) >= 0) {
      take(buffer.slice(0, nl).replace(/\r$/, ""));
      buffer = buffer.slice(nl + 1);
    }
    if (done) break;
  }
  if (!done) {
    buffer += decoder.decode();
    for (const line of buffer.split("\n")) take(line.replace(/\r$/, ""));
    dispatch();
  }
  return out;
}

/** The request settings a turn record carries. */
export interface WireRecord {
  stream: boolean;
  stream_idle_timeout_ms?: number;
  stream_total_timeout_ms?: number;
  /** `[resilience] first_token_timeout_ms`, present only when declared (streamed calls) */
  first_token_timeout_ms?: number;
  /** The output limit sent; 0 when none was */
  max_tokens?: number;
  /** Set only when the limit went out under another name */
  max_tokens_field?: string;
  /** The window the turn's working context was trimmed to */
  max_context_tokens?: number;
  /**
   * Where that window came from: `declared`, `listing:<shape>` (`"auto"`,
   * read from the endpoint) or `default` (`"auto"`, nothing found). Absent
   * with `max_context_tokens`, for an endpoint that declares no window.
   */
  max_context_tokens_source?: ContextSource;
  /** Present, and true, only when reasoning_content was sent back */
  replay_reasoning?: boolean;
  /**
   * Beside `replay_reasoning`, always: `declared` when the surface says
   * `replay_reasoning = true`, `default` when gnomon turned it on (DeepSeek's
   * own API, or an undeclared endpoint that answered a tool call with
   * reasoning content).
   */
  replay_reasoning_source?: "declared" | "default";
  /**
   * Present only when gnomon's mid-turn messages went out as user messages:
   * declared (`steer_role = "user"`), or learned from a refusal this session
   * (`counters.steer_role_adapted` says which turn learned it).
   */
  steer_role?: "user";
  /**
   * The reasoning effort sent as `reasoning_effort`. Present only when one
   * was: `[endpoints.<name>]` or `[roles.<r>] reasoning_effort` (§32).
   */
  reasoning_effort?: ReasoningEffort;
  /**
   * The sampling fields not sent, left to the provider's defaults
   * (`sampling = "provider"`, or a role's `temperature`/`top_p =
   * "provider"`, §32). Present only when one was left out.
   */
  sampling_omitted?: SamplingParam[];
  /**
   * Present, and true, only when requests carried Anthropic prompt-cache
   * breakpoints (`cache_control`): an Anthropic-family target, or
   * `prompt_cache = true`, not refused this process (prompt_cache.ts).
   */
  prompt_cache?: true;
  /**
   * sha256 over the canonical JSON of the tool definitions the turn offered,
   * sorted by name (tools_hash.ts). Not derived from the target, so wireOf
   * leaves it out and the turn adds it. Built-in schemas live in the build
   * and an MCP server's in the server: this is the one field that changes
   * when either does.
   */
  tools_hash?: string;
}

/**
 * How a target's calls go out, for the turn record.
 *
 * Every value here follows from the surface (each is declared or absent, and
 * absent means the behaviour before it existed), so the hash already decides
 * it. The record states it anyway, resolved, because "which calls were
 * streamed" should be read off the trail, not re-derived from three files and
 * the precedence between them.
 */
export function wireOf(target: RouteTarget): WireRecord {
  return {
    ...(target.stream === true
      ? {
          stream: true,
          stream_idle_timeout_ms: target.streamIdleMs,
          stream_total_timeout_ms: target.streamTotalMs,
          ...(target.firstTokenMs ? { first_token_timeout_ms: target.firstTokenMs } : {}),
        }
      : { stream: false }),
    max_tokens: target.maxTokens ?? 0,
    ...(target.maxTokensField && target.maxTokensField !== "max_tokens"
      ? { max_tokens_field: target.maxTokensField }
      : {}),
    ...(target.contextTokens ? { max_context_tokens: target.contextTokens } : {}),
    ...(target.contextTokens && target.contextSource
      ? { max_context_tokens_source: target.contextSource }
      : {}),
    ...(target.replayReasoning
      ? { replay_reasoning: true, replay_reasoning_source: target.replayReasoningSource ?? "declared" }
      : {}),
    ...(target.steerRole === "user" ? { steer_role: "user" as const } : {}),
    ...(target.reasoningEffort ? { reasoning_effort: target.reasoningEffort } : {}),
    ...(target.samplingOmitted && target.samplingOmitted.length > 0
      ? { sampling_omitted: [...target.samplingOmitted] }
      : {}),
    ...(promptCacheOn(target) ? { prompt_cache: true as const } : {}),
  };
}

/** What an Ollama request carries as `options.num_ctx`, or undefined: the endpoint's `num_ctx` (0 = none), else what was resolved. */
function ollamaNumCtxOf(t: RouteTarget): number | undefined {
  if (t.ollamaNumCtx === 0) return undefined;
  return t.ollamaNumCtx ?? t.ollamaCtx;
}

/**
 * B2: the `num_ctx` an Ollama request carries, bounded by what the model was
 * trained for. A number the surface declared (or a Modelfile's `num_ctx`)
 * goes out as it is, clamped to the trained length when /api/show states it.
 * A window that is only the trained length used to be NOT sent (it can be
 * hundreds of thousands of tokens of KV cache) and Ollama then ran its own
 * default and silently truncated. Now the budgeted window capped at
 * OLLAMA_NUM_CTX_DEFAULT is sent, and gnomon budgets to what it sends;
 * `[endpoints.<n>] num_ctx` changes the cap and `0` opts out.
 */
function settleOllamaCtx(
  t: RouteTarget,
  hooks: WindowHooks,
  res: WindowResolution,
  probed: boolean
): RouteTarget {
  const where = `${t.endpoint ?? "endpoint"} · ${t.model}`;
  const optedOut = t.ollamaNumCtx === 0;
  let want = optedOut ? undefined : (t.ollamaNumCtx ?? t.ollamaCtx ?? (res.modelfile ? res.tokens : undefined));
  if (want && res.trained && want > res.trained) {
    if (probed) {
      hooks.say(
        paint(hooks.ui, "gray",
          `  [context] ${where}: num_ctx ${want} is above the model's trained length ${res.trained}; sending ${res.trained}`)
      );
    }
    want = res.trained;
  }
  // The window is only the model's trained length: Ollama would run its own
  // default and drop the start of a longer prompt without an error. Send the
  // budgeted window capped at OLLAMA_NUM_CTX_DEFAULT, and budget to what is
  // sent, so gnomon trims where Ollama would have truncated.
  let budgeted = t;
  if (!want && !optedOut && res.tokens && res.source === "listing:ollama" && !res.modelfile) {
    want = Math.min(res.tokens, OLLAMA_NUM_CTX_DEFAULT);
    if (probed) {
      hooks.say(
        paint(hooks.ui, "gray",
          `  [context] ${where}: sending num_ctx ${want}` +
            (want < res.tokens ? ` (the model's trained length is ${res.tokens}; budgeting ${want})` : "") +
            `. Set num_ctx in [endpoints.${t.endpoint ?? "<name>"}] to change it, 0 to send none.`)
      );
    }
  }
  if (want && !res.modelfile && res.source === "listing:ollama" && res.tokens && want < res.tokens) {
    budgeted = { ...t, contextTokens: want };
  }
  if (!want && optedOut && res.tokens && res.source === "listing:ollama" && !res.modelfile && probed) {
    hooks.warn(
      paint(hooks.ui, "yellow",
        `  [context] ${where}: num_ctx = 0, so gnomon budgets ${res.tokens} tokens but Ollama runs its own ` +
          `default context and may drop the start of a longer prompt without an error.`)
    );
  }
  return want === budgeted.ollamaCtx ? budgeted : { ...budgeted, ...(want ? { ollamaCtx: want } : {}) };
}

/**
 * The route target of the session's current role, for sizing history by the
 * window of the endpoint it goes to. Undefined when the role cannot be routed
 * (the surface audit reports that), which leaves `[defaults]`.
 */
function currentTarget(state: PromptState): RouteTarget | undefined {
  try {
    return routeRole(state.config, state.currentRole).target;
  } catch {
    return undefined;
  }
}

/** What the system prompt's tools and skills add to a request estimate made before they are built */
const TOOL_SCHEMA_ALLOWANCE = 8_000;

/** Where settleContextWindows says what it found. */
export interface WindowHooks {
  ui: ResolvedUi;
  /** The transcript: a window read from the endpoint */
  say: (line: string) => void;
  /** A channel `--json` does not silence: `"auto"` found nothing */
  warn: (line: string) => void;
  audit?: DegradationSink;
  /**
   * gnomon's estimate (tokens, unscaled) of the request about to go out. When
   * given, and the endpoint declared no window (a declared "auto" asks for the
   * answer and waits for it, bounded), a lookup that has not finished does not
   * hold a request below half
   * of the best window known without it: it is sent now on the catalog's
   * window (or `[defaults]`), and says so in its source.
   */
  estimate?: () => number;
}

/**
 * Put a window the lookup has found since this target was settled into it, in
 * place, so the later requests of a turn use it. A no-op once settled.
 */
export function refreshSettledWindow(t: RouteTarget): void {
  if (!t.contextAuto || t.kind === "ollama") return;
  if (t.contextSource !== "default" && t.contextSource !== "catalog") return;
  const r = rememberedWindow(t);
  if (r?.tokens && r.source !== t.contextSource) {
    t.contextTokens = r.tokens;
    t.contextSource = r.source;
  }
}

/**
 * Put the window in place on every target of a route whose endpoint declares
 * `max_context_tokens = "auto"`. Each endpoint URL and model is asked once per
 * process (context_window.ts) and the answer is cached, so the second call for
 * a target costs nothing. A route without "auto" comes back as the same object.
 *
 * The call that asked says what it found. A listing that gave a window gets a
 * transcript line. None that did gets a warning, a `context_window_unresolved`
 * degradation, and the turn runs on `[defaults] max_context_tokens`, marked
 * `default` in the record's `wire`: the trim an undeclared endpoint gets.
 */
export async function settleContextWindows<R extends { target: RouteTarget; fallback?: RouteTarget }>(
  config: GnomonConfig,
  route: R,
  hooks: WindowHooks
): Promise<R> {
  const needs = (t: RouteTarget | undefined): boolean => t?.contextAuto === true;
  if (!needs(route.target) && !needs(route.fallback)) return route;
  const fallbackWindow = defaultContextWindow(config);
  const defaultsDeclared = typeof config.config.defaults?.max_context_tokens === "number";
  const settle = async (t: RouteTarget | undefined): Promise<RouteTarget | undefined> => {
    if (!t || !needs(t)) return t;
    const best = knownHostedWindow(t)?.tokens ?? fallbackWindow;
    const early =
      hooks.estimate && t.kind !== "ollama" && t.contextImplicit === true
        ? { estimate: hooks.estimate() * PRE_CALL_SAFETY, best }
        : undefined;
    const got = await resolveContextWindow(t, { early });
    if (got.early || !got.resolution) {
      // Not awaited: the lookup is still running and this request is small.
      const known = knownHostedWindow(t);
      return known
        ? { ...t, contextTokens: known.tokens, contextSource: "catalog" }
        : { ...t, contextTokens: fallbackWindow, contextSource: "default" };
    }
    const { resolution, fresh } = { resolution: got.resolution, fresh: got.fresh };
    const where = `${t.endpoint ?? "endpoint"} · ${t.model}`;
    if (fresh && resolution.tokens) {
      hooks.say(
        paint(hooks.ui, "gray",
          `  [context] ${where}: window ${resolution.tokens} tokens, ${resolution.source === "catalog" ? "from the catalog" : "read from the endpoint"} (${resolution.from})`)
      );
    } else if (fresh && !(t.contextImplicit && defaultsDeclared)) {
      // Silent for an endpoint that declared nothing under a `[defaults]` number:
      // that number is its declared fallback, and this is today's behaviour.
      hooks.warn(
        paint(hooks.ui, "yellow",
          `  [context] ${where}: ${!t.contextImplicit ? 'max_context_tokens = "auto"' : "no max_context_tokens is declared, and asking the endpoint"} found no window ` +
            `(${resolution.misses.join("; ")}). Trimming to [defaults] max_context_tokens = ` +
            `${fallbackWindow}; declare the number in [endpoints.${t.endpoint ?? "<name>"}] to skip the lookup.`)
      );
      recordDegradation(hooks.audit, {
        id: "context_window_unresolved",
        declared: !t.contextImplicit
          ? `max_context_tokens = "auto" for ${t.model} at ${t.endpoint ?? "endpoint"}`
          : `no max_context_tokens: asked ${t.endpoint ?? "endpoint"} for ${t.model}`,
        actual: `[defaults] max_context_tokens = ${fallbackWindow}`,
        detail: { probes: resolution.misses },
      });
    }
    if (!resolution.tokens) return { ...t, contextTokens: fallbackWindow, contextSource: "default" };
    const settled: RouteTarget = { ...t, contextTokens: resolution.tokens, contextSource: resolution.source };
    return t.kind === "ollama" ? settleOllamaCtx(settled, hooks, resolution, fresh) : settled;
  };
  const [target, fallback] = await Promise.all([settle(route.target), settle(route.fallback)]);
  return { ...route, target: target!, ...(route.fallback ? { fallback } : {}) };
}

/**
 * Start every listed role's "auto" window lookups at session start, in the
 * background. The first request settles the route: it takes the answer if it
 * has landed, waits for it (bounded) if the request is large enough for the
 * window to matter, and goes ahead without it otherwise.
 */
export function prepareContextWindows(
  config: GnomonConfig,
  roles: string[],
  _hooks?: WindowHooks
): void {
  const routes = roles.flatMap((role) => {
    try {
      return [routeRole(config, role)];
    } catch {
      return []; // an unknown endpoint is the surface audit's to report
    }
  });
  // Background only: nothing waits. What the lookup found is said by the first
  // request that settles the route after it lands.
  for (const r of routes) {
    for (const t of [r.target, r.fallback]) if (t?.contextAuto) startWindowLookup(t);
  }
}

/**
 * The startup note for an endpoint that is not on this machine and declares no
 * window. Its turns are trimmed to `[defaults] max_context_tokens`, which
 * `gnomon init` sizes for a local model (65536), while a hosted model's window
 * may be many times that: C3, the P2G root cause. One line per endpoint the
 * given roles route to. A note only; nothing about the turn changes.
 */
export function undeclaredWindowNotes(config: GnomonConfig, roles: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const window = defaultContextWindow(config);
  for (const role of roles) {
    let r: ReturnType<typeof routeRole>;
    try {
      r = routeRole(config, role);
    } catch {
      continue;
    }
    for (const t of [r.target, r.fallback]) {
      if (!t?.endpoint || seen.has(t.endpoint)) continue;
      seen.add(t.endpoint);
      if (t.contextSource || isLoopbackUrl(t.url)) continue;
      out.push(
        `note: endpoint "${t.endpoint}" is not on this machine and declares no context window, ` +
          `so its turns are trimmed to [defaults] max_context_tokens = ${window}. If its model's ` +
          `window is larger, declare it in [endpoints.${t.endpoint}]: max_context_tokens = <tokens>, ` +
          `or "auto" to read it from the endpoint.`
      );
    }
  }
  return out;
}

/** What a session has learned about one endpoint+model's output limit. */
export interface OutputLimitAdaptation {
  /** It takes the limit under this name instead of max_tokens */
  field?: "max_completion_tokens";
  /** Its stated maximum, which the limit is clamped to */
  max?: number;
}

/**
 * How to resend a call whose output limit the endpoint refused by name.
 *
 * - `rename`: OpenAI's reasoning models, "Use 'max_completion_tokens' instead".
 *   A property of the endpoint, so remembered.
 * - `clamp` to a maximum the error states. DeepSeek's "valid range of
 *   max_tokens is [1, 8192]" is a property of the model, so remembered. vLLM's
 *   "maximum context length is 32768 tokens and your request has 20000 input
 *   tokens" depends on this prompt, so it applies to this call only.
 * - `drop`: refused, with no number to go by. This call only: the next prompt
 *   may fit, and a session-long drop would take the limit off every call
 *   after one bad one.
 */
export type LimitRefusal =
  | { how: "rename" }
  | { how: "clamp"; max: number; remember: boolean }
  | { how: "drop" };

export function readLimitRefusal(
  detail: string,
  sent: number,
  field: "max_tokens" | "max_completion_tokens"
): LimitRefusal | undefined {
  if (sent <= 0 || !/max_(?:completion_)?tokens|num_predict/i.test(detail)) return undefined;
  if (field === "max_tokens" && /use\W+max_completion_tokens/i.test(detail)) return { how: "rename" };
  const ctx = /maximum context length is (\d+)\D+?(\d+) input tokens/i.exec(detail);
  if (ctx) {
    const room = Number(ctx[1]) - Number(ctx[2]);
    return room > 0 && room < sent ? { how: "clamp", max: room, remember: false } : { how: "drop" };
  }
  const stated =
    /\[\s*\d+\s*,\s*(\d+)\s*\]/.exec(detail) ??
    /(?:at most|<=|less than or equal to|maximum (?:value )?(?:is|of))\s*(\d+)/i.exec(detail);
  if (stated) {
    const max = Number(stated[1]);
    if (max > 0 && max < sent) return { how: "clamp", max, remember: true };
  }
  return { how: "drop" };
}

/**
 * A target with the output limit this session has learned the endpoint takes:
 * renamed, or clamped to the maximum it stated. Exported for the tests.
 */
export function adaptOutputLimit(state: PromptState, target: RouteTarget): RouteTarget {
  const seen = state.outputLimitAdapted?.get(`${target.url}|${target.model}`);
  if (!seen) return target;
  return {
    ...target,
    ...(seen.field ? { maxTokensField: seen.field } : {}),
    ...(seen.max !== undefined && (target.maxTokens ?? 0) > seen.max ? { maxTokens: seen.max } : {}),
  };
}

/**
 * A target with the steering role this session has learned the endpoint
 * needs: `user`, once it refused a system message after the first. Exported
 * for the tests.
 */
export function adaptSteerRole(state: PromptState, target: RouteTarget): RouteTarget {
  if (target.steerRole === "user" || !state.steerRoleAdapted?.has(`${target.url}|${target.model}`)) return target;
  return { ...target, steerRole: "user" };
}

/**
 * A target with the reasoning replay this session has settled for it: on, by
 * default, once an endpoint that declares no `replay_reasoning` answered a
 * tool call with reasoning content; off again, for the session, once it
 * refused a request for carrying it. A declared value is never changed.
 * Exported for the tests.
 */
export function adaptReplayReasoning(state: PromptState, target: RouteTarget): RouteTarget {
  const key = `${target.url}|${target.model}`;
  if (state.replayReasoningRefused?.has(key)) {
    if (target.replayReasoningSource === "default") {
      const { replayReasoningSource: _gone, ...rest } = target;
      return { ...rest, replayReasoning: false, replayReasoningDeclined: true };
    }
    // Refused the provider's own objects: none of them from here on.
    if (target.replayReasoning !== true) return { ...target, replayReasoningDeclined: true };
  }
  if (
    target.replayReasoningAuto &&
    state.replayReasoningLearned?.has(key) &&
    !state.replayReasoningRefused?.has(key)
  ) {
    const { replayReasoningAuto: _settled, ...rest } = target;
    return { ...rest, replayReasoning: true, replayReasoningSource: "default" };
  }
  return target;
}

/** Everything this session has learned about how a target takes its calls. */
export function adaptTarget(state: PromptState, target: RouteTarget): RouteTarget {
  return adaptReplayReasoning(state, adaptSteerRole(state, adaptOutputLimit(state, target)));
}

/**
 * Step down `reasoning_effort` after an empty/thinking-only length truncation
 * so retries emit an action or answer instead of burning max_tokens again:
 * unset/high/medium -> "low", then "low" -> "none" for binary-thinking
 * models that ignore "low". Returns undefined when already at "none".
 */
export function stepDownReasoningEffort(current: ReasoningEffort | undefined): ReasoningEffort | undefined {
  if (current === "none") return undefined;
  if (current === "low") return "none";
  return "low";
}

/**
 * What a mid-turn message gnomon wrote starts with when it is sent in the
 * user role. Stable, so a reader of a transcript, or a grader, can tell
 * gnomon's words from the person's by the first characters.
 */
export const STEER_PREFIX = "[gnomon] ";
/**
 * Ends a gnomon note that shares a user message with text that is not
 * gnomon's, so the text after it is not read as part of the note.
 */
export const STEER_CLOSE = "[/gnomon]";

/**
 * What an end-of-turn stage hands back instead of accepting the answer: one
 * message, sent after the rejected answer, in the role the stage chose.
 */
interface EndOfTurnHandBack {
  stage: "verify" | "todo_gate" | "completion_gate" | "finish_gate" | "checkpoint";
  role: "system" | "user";
  content: string;
}

/** Whether any message after the first is a system message. */
export function hasLateSystem(messages: ChatMessage[]): boolean {
  return messages.some((m, i) => i > 0 && m.role === "system");
}

/**
 * The messages as an endpoint with `steer_role = "user"` is sent them.
 *
 * - The leading run of system messages (the system prompt, and the folded
 *   summary when there is one) becomes one system message. A template that
 *   accepts only the first system message refuses the summary at index 1 as
 *   readily as a nudge at index 40; Unsloth's qwen3.6 template takes two.
 * - Every later system message -- a nudge, the convergence push, a failed
 *   verification, the wrap-up, a context notice -- becomes a user message
 *   starting with STEER_PREFIX.
 * - User messages next to each other are sent as one, joined by a blank line,
 *   for templates that insist on user/assistant alternation (Mistral's older
 *   ones raise "Conversation roles must alternate"). A gnomon note followed by
 *   someone else's text in the same message ends with a STEER_CLOSE line.
 *
 * Assistant and tool messages are passed through as the same objects, and a
 * user message with nothing to merge is the same object too. Pure: the
 * caller's list is not touched.
 */
export function steerAsUser(messages: ChatMessage[]): ChatMessage[] {
  let lead = 0;
  while (lead < messages.length && messages[lead]!.role === "system") lead++;
  const out: ChatMessage[] = [];
  if (lead === 1) out.push(messages[0]!);
  else if (lead > 1) {
    out.push({ role: "system", content: messages.slice(0, lead).map((m) => m.content).join("\n\n") });
  }

  // A run of user messages, gnomon's notes included, waiting to be sent as one.
  let run: Array<{ message: ChatMessage; note: boolean }> = [];
  const flush = (): void => {
    if (run.length === 1 && !run[0]!.note) out.push(run[0]!.message);
    else if (run.length > 0) {
      const parts = run.map(({ message, note }, i) => {
        if (!note) return message.content;
        const text = STEER_PREFIX + message.content;
        const next = run[i + 1];
        return next && !next.note ? `${text}\n${STEER_CLOSE}` : text;
      });
      out.push({ role: "user", content: parts.join("\n\n") });
    }
    run = [];
  };
  for (const m of messages.slice(lead)) {
    if (m.role === "system" || m.role === "user") {
      run.push({ message: m, note: m.role === "system" });
    } else {
      flush();
      out.push(m);
    }
  }
  flush();
  return out;
}

/**
 * Whether an error body is a chat template refusing a system message that is
 * not the first.
 *
 * Matched on the template's own words, loosely, because each server wraps
 * them differently: vLLM returns `{"error": {"message": "System message must
 * be at the beginning.", ...}}` (M1, 2026-11, vLLM serving Qwen3.8), and
 * llama.cpp prefixes "Jinja Exception: " to whatever a template raises. The
 * shapes covered: a system message, prompt or role that "must"/"can only"/"is
 * only allowed" to be at the beginning, start or first; "only the first
 * message" may be a system one; and roles that "must alternate", which is how
 * Mistral-style templates refuse a system message in the middle. NOT a refusal
 * of the system role as such (Gemma's "System role not supported"): the
 * leading message stays a system message under steer_role = "user", so a
 * resend could not pass.
 */
export function readSteerRoleRefusal(detail: string): boolean {
  return (
    /system[ _-]?(?:message|prompt|role|turn)s?\b[^\n]{0,80}?\b(?:must|should|can only|may only|(?:is|are) only (?:allowed|supported|permitted))\b[^\n]{0,40}?\b(?:at the (?:beginning|start)|first)\b/i.test(
      detail
    ) ||
    /only (?:the )?first message[^\n]{0,40}?\bsystem\b/i.test(detail) ||
    /roles? must alternate/i.test(detail)
  );
}

/** Marker text for a turn the user stopped. Code 2 → bucket `refusal`. */
export const CANCELLED = "Cancelled.";

/** Default per-request timeout. Cold-loading large local models needs headroom. */
/**
 * How long to wait on one model call.
 *
 * This came from GNOMON_MODEL_TIMEOUT_MS, which is a machine-scoped setting for
 * something that is not machine-scoped: the deadline decides what counts as
 * apparatus failure, and a harness that gives up after ten seconds here and two
 * minutes there is not the same harness. It lives in `[resilience]` in
 * config.toml now, hashed with everything else.
 *
 * The environment variable is still read when the surface says nothing, so an
 * existing shell alias keeps working — but the surface wins where it speaks,
 * and the startup banner names the override, as it already does for
 * GNOMON_MODEL_URL.
 */
export function modelTimeoutMs(config?: GnomonConfig): number {
  if (config) {
    const declared = (config.config as { resilience?: { request_timeout_ms?: unknown } })
      ?.resilience?.request_timeout_ms;
    if (typeof declared === "number" && declared > 0) return Math.floor(declared);
  }
  const raw = parseInt(process.env.GNOMON_MODEL_TIMEOUT_MS ?? "", 10);
  if (Number.isFinite(raw) && raw > 0) return raw;
  // One default, not two. This hardcoded 120_000 while resolveResilience
  // defaulted request_timeout_ms to 300_000, so the same setting had two
  // different values depending on which path asked -- and a surface that
  // declared nothing got whichever the caller happened to use.
  return config ? resolveResilience(config).request_timeout_ms : 300_000;
}

// ---------------------------------------------------------------------------
// Terminal helpers
// ---------------------------------------------------------------------------

/** The git branch, read from .git/HEAD: no process is spawned for a status line. */
function branchOf(root: string): string | undefined {
  try {
    const head = readFileSync(resolve(root, ".git", "HEAD"), "utf-8").trim();
    const m = /^ref: refs\/heads\/(.+)$/.exec(head);
    return m ? m[1] : head.slice(0, 7);
  } catch {
    return undefined;
  }
}

/** The boxed context, or null when the classic look is in force. */
/** The terminal's width now, not when the turn began: a resize mid-turn changes the next row a tinted card prints. */
function liveColumns(box: BoxCtx): number {
  return process.stdout.isTTY && process.stdout.columns ? Math.max(30, process.stdout.columns) : box.columns;
}

function boxOf(state: PromptState): BoxCtx | null {
  const ui = uiOf(state);
  ui.boxed = boxedActive(ui);
  return ui.boxed ? boxCtx(ui) : null;
}

/** Print a styled header */
function printBanner(): void {
  console.log("\n");
  console.log(" ╔══════════════════════════════════════════╗");
  console.log(" ║          gnomon — interactive mode       ║");
  console.log(" ║   Deterministic coding agent harness     ║");
  console.log(" ╚══════════════════════════════════════════╝");
  console.log("");
  console.log("/help for commands · /meta and /think to change what you see");
  console.log("/context for the window · /role <name> to switch role");
  console.log("Esc cancels the turn.  /mode suggest|auto lets the harness route.");
  console.log("Type /quit or Ctrl+C to exit.");
  console.log("");
}

/**
 * The startup line when a role has no governance layer (`gnomon security`
 * governance_off). On such a surface secret_path, ci_path and outside_root
 * never run -- .env, printenv, CI definitions and `>> ~/.bashrc` are not
 * refused -- and nothing at startup said so. Null when every role in `roles`
 * is governed: a level below prevent is a choice the surface states, so it is
 * left to `gnomon security` and `gnomon guard status`.
 */
export function governanceStartupLine(config: GnomonConfig, roles: readonly string[] = listRoles(config)): string | null {
  const line = governanceGapLine({ ...governanceGaps(config, roles), below_prevent: [] });
  return line ? `Governance: ${line} — set [governance] level = "prevent" in .gnomon/policy.toml` : null;
}

/**
 * Print what the surface gets wrong, and say whether the session may start.
 *
 * Returns false when something fatal was found. Fatal is narrow on purpose —
 * a surface that cannot do what it claims, not one that is merely unusual —
 * because a harness that refuses to start over a warning is a harness people
 * route around.
 */
export function reportSurfaceProblems(
  problems: SurfaceProblem[],
  ui: ResolvedUi
): boolean {
  if (problems.length === 0) return true;

  const fatal = problems.filter((p) => p.fatal);
  console.log("");
  for (const p of problems) {
    const mark = p.fatal ? "✗" : "⚠";
    const colour = p.fatal ? "red" : "yellow";
    console.log(paint(ui, colour, `  ${mark} ${p.where}`));
    console.log(paint(ui, colour, `    ${p.problem}`));
    for (const line of p.fix.split("\n")) {
      console.log(paint(ui, "gray", `    → ${line}`));
    }
  }

  if (fatal.length > 0) {
    console.log("");
    console.log(
      paint(
        ui,
        "red",
        `  ${fatal.length} problem${fatal.length === 1 ? "" : "s"} above must be fixed before a session can start.`
      )
    );
    return false;
  }
  console.log("");
  return true;
}

/** One endpoint as a listing needs it: what it is, who uses it, what to test with. */
export interface EndpointRow {
  name: string;
  endpoint: EndpointConfig;
  where: string;
  provider: string;
  /** Roles routing here as their primary */
  primary: string[];
  /** Roles naming it only as a fallback */
  fallback: string[];
  /** Roles naming it as where a stuck turn escalates ([roles.<name>.escalate]) */
  escalation: string[];
  /**
   * A model to test with — the first role that routes here. Without one there
   * is nothing to probe: an endpoint has no opinion about auth until it is
   * asked to run a specific model.
   */
  probeModel?: string;
}

/** Result of asking each endpoint whether it will actually answer. */
export type EndpointProbes = Map<string, { ok: boolean; status?: number; detail?: string }>;

export function describeEndpoints(config: GnomonConfig): EndpointRow[] {
  const roles = listRoles(config);
  return listEndpoints(config).map((name) => {
    const endpoint = resolveEndpoint(config, name);
    const cls = endpointClass(endpoint.url, endpointKind(endpoint), endpoint.provider);
    const primary = roles.filter((r) => (config.roles[r]?.endpoint ?? "local") === name);
    const fallback = roles.filter((r) => config.roles[r]?.fallback?.endpoint === name);
    const escalation = roles.filter((r) => config.roles[r]?.escalate?.endpoint === name);
    const probeModel =
      (primary[0] ? config.roles[primary[0]]?.model : undefined) ??
      (fallback[0] ? config.roles[fallback[0]]?.fallback?.model : undefined) ??
      (escalation[0] ? config.roles[escalation[0]]?.escalate?.model : undefined);
    return { name, endpoint, where: cls.where, provider: cls.provider, primary, fallback, escalation, probeModel };
  });
}

/**
 * Is the model a role names actually one this endpoint serves?
 *
 * Nothing asked this until 2026-09-03, and the cost was a whole session. A role
 * routed at OpenCode Go with `model = "glm-5-3"` (the id is `glm-5.3`) produced
 * a 400 from the provider naming the MODEL, which reads as "that model is not
 * available" rather than "you typed the id wrong" — so the next guess was a
 * prefix the scaffold had invented, `opencode-go/glm-5-3`, which 400s the same
 * way. Two wrong answers that both look like confirmation.
 *
 * The endpoint has always been able to answer this: /v1/models for OpenAI-shaped
 * providers, /api/tags for Ollama. It was simply never consulted.
 */
export interface ModelCheck {
  role: string;
  model: string;
  ok: boolean;
  /** The closest id this endpoint actually serves, when the model is unknown. */
  suggestion?: string;
  /** How many ids the endpoint offers, for "N available". */
  available: number;
}

/** Edit distance, bounded — only used to say "did you mean". */
function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = cur;
  }
  return prev[n]!;
}

/**
 * Cross-check every role's model against the ids its endpoint advertises.
 *
 * Endpoints that cannot be listed (no key, unreachable, a provider that serves
 * no listing) yield NO entries rather than false ones: "we could not check" and
 * "we checked and it is wrong" must not look the same.
 */
export async function checkRoleModels(
  config: GnomonConfig
): Promise<Map<string, ModelCheck[]>> {
  const out = new Map<string, ModelCheck[]>();
  const listings = await listModels(config);
  const byEndpoint = new Map(listings.map((l) => [l.endpoint, l]));
  const roles = listRoles(config);

  for (const row of describeEndpoints(config)) {
    const listing = byEndpoint.get(row.name);
    if (!listing || listing.problem || listing.models.length === 0) continue;
    const have = listing.models;
    const checks: ModelCheck[] = [];

    const consider = (role: string, model: string | undefined) => {
      if (!model) return;
      if (have.includes(model)) {
        checks.push({ role, model, ok: true, available: have.length });
        return;
      }
      // Ollama tags carry a `:tag` suffix the listing may spell differently;
      // an exact-prefix match on the bare name is still a real match.
      const bare = model.split(":")[0]!;
      if (have.some((h) => h === bare || h.startsWith(bare + ":"))) {
        checks.push({ role, model, ok: true, available: have.length });
        return;
      }
      // Compare against the bare id too. The commonest wrong form is a
      // provider prefix — `opencode-go/glm-5-3` — which is far enough from
      // `glm-5.3` in edit distance to suppress the suggestion at exactly the
      // moment it is most needed. Strip a leading `<something>/` and try again,
      // keeping whichever comparison is closer.
      const stripped = model.includes("/") ? model.slice(model.lastIndexOf("/") + 1) : model;
      let best: string | undefined;
      let bestD = Infinity;
      for (const h of have) {
        const d = Math.min(
          editDistance(model.toLowerCase(), h.toLowerCase()),
          editDistance(stripped.toLowerCase(), h.toLowerCase())
        );
        if (d < bestD) { bestD = d; best = h; }
      }
      // Only offer a suggestion when it is close enough to be a typo rather
      // than a different model entirely.
      const near = best !== undefined && bestD <= Math.max(3, Math.ceil(stripped.length * 0.34));
      checks.push({ role, model, ok: false, suggestion: near ? best : undefined, available: have.length });
    };

    for (const r of roles) {
      if ((config.roles[r]?.endpoint ?? "local") === row.name) consider(r, config.roles[r]?.model);
      if (config.roles[r]?.fallback?.endpoint === row.name) {
        consider(r + " (fallback)", config.roles[r]?.fallback?.model);
      }
      if (config.roles[r]?.escalate?.endpoint === row.name) {
        consider(r + " (escalation)", config.roles[r]?.escalate?.model);
      }
    }
    if (checks.length > 0) out.set(row.name, checks);
  }
  return out;
}

/**
 * Render the endpoint listing.
 *
 * `probes` is null when nothing was tested, and the key line says exactly
 * that. It used to read "available" whenever the variable was non-empty,
 * which is how a revoked key looked healthy right up until a 401 landed in
 * the middle of a task — the listing was answering "is the variable set",
 * while every reader took it for "will this work".
 */
export function printEndpoints(
  rows: EndpointRow[],
  ui: ResolvedUi,
  probes: EndpointProbes | null,
  checks?: Map<string, ModelCheck[]> | null,
  profile?: GnomonConfig["profile"]
): void {
  console.log("\nDeclared endpoints (.gnomon/config.toml [endpoints]):\n");

  // Grouped, with the group stated as a heading rather than as a word buried
  // mid-line. A surface routinely mixes the two — local for volume, cloud for
  // the hard roles — and "which of these costs money and needs a key" is the
  // first question anyone asks of this list. It used to be answerable only by
  // reading a ` · cloud · ` fragment between two other fields.
  const groups: Array<[string, EndpointRow[]]> = [
    ["LOCAL — on this machine, no key, no bill", rows.filter((r) => r.where === "local")],
    ["CLOUD — remote, keyed, billed", rows.filter((r) => r.where !== "local")],
  ];

  for (const [heading, group] of groups) {
    if (group.length === 0) continue;
    console.log(paint(ui, "bold", `  ── ${heading} ${"─".repeat(Math.max(0, 46 - heading.length))}`));
  for (const row of group) {
    const { name, endpoint: ep } = row;
    console.log(
      `  ${paint(ui, "bold", name)}: ${ep.url}  [${endpointKind(ep)}] · ${row.provider}`
    );

    // An endpoint nothing points at is declared, not used. Saying so is the
    // difference between "it is not configured" and "it is configured and
    // nothing routes to it" — which look identical from a listing.
    if (row.primary.length === 0 && row.fallback.length === 0 && row.escalation.length === 0) {
      console.log(`      used by: (no role — declared but nothing routes here)`);
    } else {
      if (row.primary.length > 0) console.log(`      used by: ${row.primary.join(", ")}`);
      if (row.fallback.length > 0) console.log(`      fallback for: ${row.fallback.join(", ")}`);
      if (row.escalation.length > 0) console.log(`      escalation for: ${row.escalation.join(", ")}`);
    }

    if (ep.auth_scheme === "aws-sigv4") {
      const awsOk = Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && (ep.aws_region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION));
      if (!awsOk) {
        console.log(
          paint(ui, "yellow", `      auth: aws-sigv4 — missing AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, or aws_region/AWS_REGION`)
        );
      } else {
        console.log(`      auth: aws-sigv4 (${ep.aws_region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION})${probes ? "" : " (untested)"}`);
      }
    } else if (ep.api_key_cmd) {
      const refreshNote = ep.api_key_refresh_cmd ? " (+ api_key_refresh_cmd)" : "";
      console.log(`      auth: api_key_cmd${refreshNote}${probes ? "" : " (untested)"}`);
    } else if (ep.api_key_env) {
      const set = Boolean(process.env[ep.api_key_env]);
      if (!set) {
        console.log(
          paint(ui, "yellow", `      key: $${ep.api_key_env} — NOT SET — run: gnomon key set ${name}`)
        );
      } else {
        const hdr = ep.auth_header ? ` [${ep.auth_header}]` : "";
        console.log(`      key: $${ep.api_key_env}${hdr} — set${probes ? "" : " (untested)"}`);
      }
    }

    // Does every role pointed here name a model this endpoint actually serves?
    // Absent when the endpoint could not be listed — silence means unchecked,
    // never checked-and-fine.
    const rowChecks = checks?.get(name);
    if (rowChecks && rowChecks.length > 0) {
      const bad = rowChecks.filter((c) => !c.ok);
      if (bad.length === 0) {
        const shown = [...new Set(rowChecks.map((c) => c.model))].join(", ");
        console.log(paint(ui, "green", `      ✓ model ids check out against this endpoint: ${shown}`));
      } else {
        for (const c of bad) {
          console.log(
            paint(ui, "red", `      ✗ role ${c.role} names model "${c.model}" — this endpoint does not serve it`)
          );
          if (c.suggestion) {
            console.log(paint(ui, "yellow", `        did you mean:  ${c.suggestion}`));
          }
          console.log(
            paint(ui, "gray", `        ${c.available} model ids available here — /models lists them, and picks one for a role`)
          );
        }
      }
    }

    const probe = probes?.get(name);
    if (!probe) continue;
    if (probe.ok) {
      console.log(paint(ui, "green", `      ✓ answered a real completion as ${row.probeModel}`));
    } else {
      const status = probe.status ? `${probe.status} ` : "";
      console.log(
        paint(ui, "red", `      ✗ ${status}${(probe.detail ?? "no response").replace(/\s+/g, " ").slice(0, 160)}`)
      );
      if (probe.status === 401 || probe.status === 403) {
        const hint =
          ep.auth_scheme === "aws-sigv4"
            ? `      → AWS SigV4 credentials or region rejected. Check AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN, and aws_region.`
            : ep.api_key_cmd
              ? `      → api_key_cmd credential rejected. Refresh or re-authenticate your credential helper${ep.api_key_refresh_cmd ? " (api_key_refresh_cmd was attempted)" : ""}.`
              : `      → the key is rejected for inference. Replace it: gnomon key set ${name}`;
        console.log(paint(ui, "gray", hint));
      } else if (probe.status === 404 || probe.status === 400) {
        console.log(
          paint(ui, "gray", `      → "${row.probeModel}" may not be a tag this endpoint serves. /models lists them.`)
        );
      }
    }

  }
  console.log("");
  }
  // With a role_profile active, "in roles.toml" sent people to the file whose
  // routing the profile overrides, so name the file a run actually reads, and
  // list any roles.toml values that are being ignored right now.
  const routingFile = profile?.name ? `.gnomon/profiles/${profile.name}.toml` : "roles.toml";
  for (const s of profile?.shadowed ?? []) {
    console.log(
      paint(
        ui,
        "yellow",
        `  ! roles.toml [roles.${s.role}] ${s.field} = "${s.base}" is ignored — ` +
          `${routingFile} sets "${s.profile}", and the profile wins.`
      )
    );
  }
  if (profile?.shadowed?.length) console.log("");
  console.log(
    `Point a role at one with endpoint = "<name>" in ${routingFile}, or give\n` +
      `it a [roles.<name>.fallback] with its own model and endpoint.\n` +
      `/models picks a model for a role from what the endpoint actually serves,\n` +
      `which is the only way to be sure the id is one it will accept.`
  );
}

/**
 * The once-per-session "0 cached prompt tokens" notice as rows that fit
 * `columns`: wrapped at spaces, continuation rows hanging under the text
 * after "[endpoint] ", never a word split unless one is wider than the row.
 */
export function cacheMissNotice(model: string, reusable: number, columns: number): string[] {
  const lead = "  [endpoint] ";
  const text =
    `${model} reported 0 cached prompt tokens on a request that only appended to the one before ` +
    `(${reusable} tokens were there to reuse) — a prefix-cache miss by provider telemetry ` +
    `(does not guarantee extra billing). Said once this session; counters.prefix_cache_misses counts every one.`;
  return wordWrap(text, Math.max(8, columns - lead.length - 1)).map((r, i) => (i === 0 ? lead : " ".repeat(lead.length)) + r);
}

/** Print a styled exchange through the configurable renderer */
function printExchange(exchange: PromptExchange, ui: ResolvedUi): void {
  for (const line of renderExchange(exchange, ui)) {
    console.log(line);
  }
}

/** The boxed form: the answer, then the meta line as the turn's footer. */
function printExchangeBoxed(exchange: PromptExchange, ui: ResolvedUi, box: BoxCtx): void {
  const thinkTokens = Math.ceil(splitThinking(exchange.output).think.length / 4);
  // Close the frame first, then the answer below it with no prefix at all, so
  // code copied from the answer never carries a rail. The spinner was stopped
  // (and its row erased) when the turn ended, before this runs.
  const m = metaText(exchange, ui, thinkTokens, Math.max(8, box.columns - 6 - 2));
  // A tinted card is one column narrower than the terminal (tintRow), so the
  // footer rule is drawn to that width rather than cut with an ellipsis.
  const footBox = panelsTinted(box) ? { ...box, columns: liveColumns(box) - 1 } : box;
  console.log(tintRows(box, turnFooter(footBox, m ? { glyph: m.glyph, glyphRole: m.color, text: m.text } : { text: "" }), liveColumns(box)));
  for (const line of renderExchange(exchange, { ...ui, meta: [] })) console.log(line);
}

// ---------------------------------------------------------------------------
// Agentic turn
// ---------------------------------------------------------------------------

/** Everything one turn needs that is not in PromptState. */
export interface TurnDeps {
  approve: Approver;
  progress: Progress;
  ui: ResolvedUi;
  /** Emit a transcript line as work happens */
  say: (line: string) => void;
  /** Columns `say` adds to the left of every line (the `┊` gutter of a delegated turn). */
  gutter?: number;
  /** Aborted when the user presses Esc (or Ctrl+C) mid-turn */
  signal?: AbortSignal;
  /** Append-only trail; a disabled one is a no-op */
  /**
   * Structural, not `AuditTrail`, so a caller can pass a wrapper that both
   * writes and collects. `runTask` does exactly that to put degradations on the
   * record it returns; `benchmarks/degradation-contract` has always passed a
   * plain collector here, so the runtime already accepted this — only the type
   * was narrower than the truth.
   */
  audit?: TurnAudit;
  /**
   * Where a DEGRADATION is announced, when that must not be silenceable.
   *
   * `say` is the ordinary transcript channel, and in `runTask` it is gated on
   * `options.verbose` — which `gnomon task --json` turns off. That silenced the
   * announce half of the degradation contract on the one path where nobody is
   * watching. Defaults to `say`, so the interactive loop is unchanged.
   */
  warn?: (line: string) => void;
  /**
   * Whether a standing approval covers gated calls right now.
   *
   * The turn needs this to decide what may be folded. A call the human is
   * being asked about one at a time is a call they are watching, and folding
   * it away would hide the thing they are looking at — and the prompt itself
   * prints outside `say`, so a pending chunk has to be flushed before it.
   */
  standingApproval?: () => boolean;
  /**
   * The decision-model shadow for this turn, when the surface declares one.
   *
   * Told what happened after each tool call, and never asked anything: the
   * loop has already acted by the time it calls this, and nothing comes back.
   * Read only at depth 0 -- a delegated sub-turn is part of its parent's call.
   */
  shadow?: TurnShadow;
  /**
   * Structured events for a front end that is not a terminal (`gnomon acp`).
   *
   * Told, never asked: every hook runs after the loop has decided, nothing it
   * returns is read, and a turn without it is the turn it always was. The
   * terminal passes none and keeps rendering from `say`.
   */
  events?: TurnEvents;
  /**
   * The live record (live_record.ts): handed a reader of the turn's state at
   * the start, and told after each model reply and each tool call, so a run
   * killed mid-turn leaves its steps so far on disk. Told, never asked, like
   * `events`: it copies the state and nothing it does reaches the messages.
   * Read only at depth 0 -- a delegated sub-turn is part of its parent's call.
   */
  live?: TurnLive;
  /**
   * `gnomon task --deadline`: the wall-clock budget this turn runs under,
   * its length and when it started (`total_ms`, `started_at`). The
   * completion gate (`[verify] completion_gate`) reads those two to skip
   * when too little is left. With `stopAt` (runTask sets it), the turn also
   * adds the remaining-time notes, clamps each bash command's timeout to the
   * time left, and ends as `deadline` when `signal` aborts with
   * DEADLINE_ABORT. Absent, the turn is the turn it always was.
   */
  deadline?: TurnDeadline;
  /**
   * `[turn] deliverable_first` under `--deadline` (deliverable_first.ts): the
   * output paths the task text names, and the directory a relative one is
   * read against. At each DELIVERABLE_FIRST_AT fraction of the deadline the
   * ones that do not exist yet are named in the time note. Read only with
   * `deadline.stopAt`, at depth 0. Absent, the notes are the notes they were.
   */
  deliverables?: { paths: string[]; root: string };
  /** RunTaskOptions.clock: what the deadline notes read the time from. `Date.now` when absent. */
  clock?: () => number;
  /**
   * Where each tool call's start and wall time go (TB4), in the order they
   * ran, sub-turns included (`depth`). Told, never asked: nothing reads it
   * back. `runTask` passes one and puts it on the record's `volatile`.
   */
  toolTimes?: ToolTiming[];
  /**
   * The turn runs unattended (`gnomon task`): the transport grace is
   * `[resilience] task_transport_grace_ms` (config.ts taskResilience).
   */
  unattended?: boolean;
}

/**
 * The sessions whose run already took its one checkpoint: a declared [chain]
 * runs several depth-0 turns in one `gnomon task`, and the continuation is
 * once per run, not once per stage.
 */
const CHECKPOINT_TAKEN = new WeakSet<object>();

/** counters.checkpoint (checkpoint_grind.ts, CONTRACTS §41). */
export interface CheckpointCounters {
  v: 1;
  /**
   * `not_reached`: no answer came with enough of the budget left (or none came);
   * `skipped`: the snapshot could not be taken, so no continuation was sent;
   * `continued`: the continuation was sent and the run has not ended yet;
   * `restored` / `kept` / `kept_unverified`: the end decision.
   */
  outcome: "not_reached" | "skipped" | "continued" | "restored" | "kept" | "kept_unverified";
  check_source?: CheckSource;
  /** Continuations sent, when `[turn] continue_max_rounds` > 1 (absent otherwise). */
  rounds?: number;
  /** Seconds of the budget left when the checkpoint was taken */
  left_s?: number;
}

/** See TurnDeps.deadline. All times are epoch milliseconds. */
export interface TurnDeadline {
  /** The budget: the deadline less when the run started */
  total_ms: number;
  /** When the run started */
  started_at: number;
  /** The deadline as given. Present, with the three below, under `gnomon task --deadline` */
  at?: number;
  /** When the turn stops itself: `at` less the margin */
  stopAt?: number;
  /** Fractions of the budget at which a remaining-time note is sent */
  notes?: number[];
  marginMs?: number;
  /** `[turn] deadline_note`: the note's wording (long_task_profile.ts). Absent is "plan". */
  style?: DeadlineNoteStyle;
}

/** A tool call as `TurnEvents` reports it. */
export interface TurnEventCall {
  /** The id the model gave the call. Not unique across a session. */
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** What the transcript prints beside the tool name: a path or a command */
  describe: string;
  /** Whether the approval gate applies to this call */
  gated: boolean;
  /**
   * Present, and true, when `[approval] after_refusal` sends this call to a
   * person although a standing approval would have answered it.
   */
  escalated?: boolean;
  /** 0 for the turn a person asked for, 1 for a delegated sub-turn */
  depth: number;
}

/** What `TurnDeps.events` is told. Every hook is optional. */
export interface TurnEvents {
  /**
   * The text of a reply that also called tools: its <think> reasoning
   * (`thought`) and its prose (`message`). A delegated sub-turn's prose
   * arrives as `thought`, since it is not the answer the person receives.
   * The final answer is the turn's own `content` and is not repeated here.
   */
  text?(kind: "thought" | "message", text: string): void;
  /** A call is about to run. Before its approval prompt, when it has one. */
  toolStart?(call: TurnEventCall): void;
  /** A call ran (or was refused), after its audit record was written. */
  toolEnd?(call: TurnEventCall, outcome: ToolOutcome): void;
}

/** One step held back by the fold, kept so `/expand` can print it. */
export interface FoldStep {
  tool: string;
  /** What `describeCall` said: a declared path, or the command text */
  describe: string;
  /** A path the ARGS declared. Never parsed out of a command. */
  path?: string;
  glyph: string;
  colour: string;
  summary: string;
  /** What the command printed, in one clause (ToolOutcome.glimpse) */
  glimpse?: string;
}

/**
 * The reasoning to show for one reply: the provider's channel and any inline
 * markup, once each. llama.cpp's `deepseek-legacy` format sends the same text
 * both ways, and a provider's "no reasoning available" stand-in is not
 * reasoning (isEmptyReasoning).
 */
export function reasoningOf(channel: string | undefined, inline: string): string {
  // The channel is already reasoning, but a model can still write markup into
  // it: qwen3.6 behind llama.cpp put a bare `<think>` there after tool
  // results, and the trace showed `✻ <think>` (live run, 2026-11-21). Read
  // through the same parser, keeping what it would call reasoning and answer.
  const parsed = channel && !isEmptyReasoning(channel) ? splitThinking(channel) : undefined;
  const c = parsed ? [parsed.think, parsed.answer].filter(Boolean).join("\n").trim() : "";
  const i = inline.trim();
  if (!c || !i) return c || i;
  if (c.includes(i) || i.includes(c)) return c.length >= i.length ? c : i;
  return `${c}\n${i}`;
}

/**
 * The `⚙` row of a step: the tool, then what it was called on.
 *
 * `describe` is built from model-chosen arguments, so it is escaped like any
 * other model text on the operator's screen, and the row is fitted to the
 * terminal: a wrapped row is one the spinner's erase-line cannot see.
 */
export function stepCallRow(ui: ResolvedUi, tool: string, describe: string, columns: number = terminalWidth()): string {
  // A skill the model opened is drawn as a skill, not as one more read.
  if (tool === SKILL_STEP) return fitRow(paint(ui, "magenta", `  ◆ skill`) + `  ${safeForPrompt(describe)}`, columns);
  return fitRow(paint(ui, "cyan", `  ${glyphsOf(ui).tool} ${tool}`) + (describe ? `  ${safeForPrompt(describe)}` : ""), columns);
}

/** FoldStep.tool for a `read` of a skill file (skillRead). */
export const SKILL_STEP = "◆skill";

/**
 * The skill a `read` call opens, if it opens one: `.gnomon/skills/<id>.md`.
 *
 * Skills the turn did not load are listed to the model by name and path, and
 * it opens the one it wants with an ordinary `read`. That read is the skill
 * being used, so the trace says so rather than showing a file path, and never
 * folds it away with the recon around it. Read off the declared path argument,
 * never guessed from a command.
 */
export function skillRead(call: ToolCall, gnomonDirName: string): string | null {
  if (call.name !== "read" || typeof call.args.path !== "string") return null;
  const parts = call.args.path.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
  const at = parts.lastIndexOf(gnomonDirName);
  if (at < 0 || parts[at + 1] !== SKILLS_DIR.replace(/\/+$/, "") || parts.length !== at + 3) return null;
  const file = parts[at + 2]!;
  return file.endsWith(".md") ? file.slice(0, -3) : null;
}

/**
 * The skills a turn starts with, and why each fired:
 * `◆ skills  secrets ("token"), writing tests (always)`.
 *
 * Selection is by declared pattern on the input (skills.ts selectSkills), and
 * that happens before the turn, inside the system prompt, where no trace
 * line could see it. This names the word that matched, so the operator sees
 * the rule as well as its result. The word is the operator's own input, and
 * escaped like any other text on this screen.
 */
export function skillsRow(
  ui: ResolvedUi,
  active: Skill[],
  input: string,
  columns: number = terminalWidth(),
  /** Skills this role may use, loaded or not: what `none matched · N available` counts. */
  available: number = active.length,
  /** `[skills] inline_max_tokens`, so the row shows what is actually injected */
  inlineLimit?: number
): string | null {
  if (active.length === 0) {
    // Only where the operator asked to see the work: at brief and tools the
    // absence of a row is the quiet reading.
    if (available === 0 || (ui.cot !== "work" && ui.cot !== "full")) return null;
    return fitRow(paint(ui, "magenta", "  ◆ skills") + "  " + paint(ui, "gray", `none matched · ${available} available`), columns);
  }
  const why = (sk: Skill): string => {
    if (!sk.match) return "always";
    try {
      const m = new RegExp(sk.match, "i").exec(input);
      return m ? `"${safeForPrompt(m[0])}"` : "matched";
    } catch {
      return "matched";
    }
  };
  const cost = active.map((sk) => skillTokens(sk, inlineLimit));
  return fitRow(
    paint(ui, "magenta", "  ◆ skills") + "  " +
      active.map((sk, i) => `${safeForPrompt(sk.name)} ${paint(ui, "gray", `(${why(sk)}) ~${cost[i]} tok`)}`).join(", ") +
      paint(ui, "gray", `  · ~${cost.reduce((a, b) => a + b, 0)} tok`),
    columns
  );
}

/**
 * One `skill_use` record for a turn that involved skills (CONTRACTS section
 * 52): the same derived data as `counters.skills`, as a record of its own so a
 * reader of the trail can follow skills without parsing every turn.
 */
export function writeSkillUse(
  audit: Pick<TurnAudit, "write"> | undefined,
  turn: number,
  role: string,
  skills: SkillCounters | undefined
): void {
  if (!audit || !skills) return;
  const { v: _v, ...fields } = skills;
  audit.write("skill_use", { turn, role, ...fields });
}

/**
 * The `/skills` lines about how one skill has been used: this session from the
 * turns' `counters.skills`, and the project's history from `skill_use` and
 * `skill_trial` records (readSkillUsage). Derived; nothing the model said.
 */
export function skillUsageLines(sk: Skill, exchanges: PromptExchange[], past: SkillUsage | undefined): string[] {
  let fired = 0;
  let read = 0;
  let cited = 0;
  for (const e of exchanges) {
    const c = e.counters?.skills;
    if (!c) continue;
    if (c.fired.some((f) => f.name === sk.id)) fired += 1;
    read += c.read[sk.id] ?? 0;
    if (c.cited_in_reasoning.includes(sk.id)) cited += 1;
  }
  const lines = [
    `      this session: fired ${fired}×, read ${read}×, cited ${cited}× · ~${skillTokens(sk)} tok per firing`,
  ];
  if (past && (past.firings > 0 || past.reads > 0)) {
    const rate = past.firings > 0 ? `${Math.round((past.cited / past.firings) * 100)}%` : "n/a";
    lines.push(
      `      across sessions: ${past.firings} firing(s), cited ${rate}, last used ${past.last_used ? past.last_used.slice(0, 10) : "never"}`
    );
  } else {
    lines.push(`      across sessions: no firings recorded`);
  }
  if (past?.trial) {
    const verdict = past.trial.meets_thresholds === true ? "meets thresholds" : past.trial.meets_thresholds === false ? "does not meet thresholds" : String(past.trial.status ?? "no verdict");
    lines.push(`      latest trial: ${verdict} (${past.trial.ts.slice(0, 10)})`);
  }
  return lines;
}

/** What a loaded skill costs the prompt: the estimate of the block applySkills adds. */
export function skillTokens(sk: Skill, limit?: number): number {
  return estimateTokens(skillInjected(sk, limit));
}

/** The `◆ skills` row for `role` and `input`, read from the surface. */
function skillsRowFor(ui: ResolvedUi, config: GnomonConfig, role: string, input: string): string | null {
  const all = loadSkills(config);
  return skillsRow(ui, selectSkills(all, role, input), input, terminalWidth(), roleSkills(all, role).length, inlineMaxTokens(config));
}

/**
 * The `⎿` row under it: what came back, without the tool and subject the row
 * above already named, and a line of what the command printed. A clean result
 * is muted; anything else keeps its glyph and colour so it cannot be skimmed past.
 */
export function stepResultRow(
  ui: ResolvedUi,
  step: { glyph: string; colour: string; summary: string; glimpse?: string },
  columns: number = terminalWidth()
): string {
  const ok = step.glyph === "✓";
  const text =
    `${ok ? "" : `${step.glyph} `}${summaryResult(step.summary)}` + (step.glimpse ? ` · ${step.glimpse}` : "");
  return fitRow(paint(ui, ok ? "gray" : step.colour, `    ⎿ ${text}`), columns);
}

/**
 * The live trace of a delegated turn, set under the step that started it.
 *
 * A sub-turn printed through the parent's own channel at the parent's own
 * indent, so a delegation read as the parent suddenly doing ten more things.
 * Every line it prints now carries a `┊` gutter, and the run opens with who
 * is working and on what model and closes with the first line of what it
 * handed back.
 */
export function nestedDeps(deps: TurnDeps): TurnDeps {
  const gutter = paint(deps.ui, "gray", "  ┊");
  const indent = (text: string): string =>
    text
      .split("\n")
      .map((l) => (l === "" ? l : `${gutter}${l}`))
      .join("\n");
  const warn = deps.warn ?? deps.say;
  return {
    ...deps,
    gutter: (deps.gutter ?? 0) + 3,
    say: (l) => deps.say(indent(l)),
    warn: (l) => warn(indent(l)),
  };
}

/** Most reasoning text `/expand think` keeps from one turn. */
const THINK_KEEP_BYTES = 256 * 1024;

/** Remember a reasoning/prose block for `/expand think`, up to the bound. */
function keepThink(state: PromptState, kind: "reasoning" | "prose", text: string): void {
  const kept = (state.lastThink ??= []);
  const room = THINK_KEEP_BYTES - kept.reduce((n, b) => n + b.text.length, 0);
  if (room > 0) kept.push({ kind, text: text.length > room ? text.slice(0, room) : text });
}

/** Result of one agentic turn, before it becomes a PromptExchange. */
/**
 * The slice of the audit trail a turn uses. `AuditTrail` satisfies it.
 */
export interface TurnAudit {
  write(kind: AuditKind, fields: Record<string, unknown>): void;
  /** Undefined when the trail records metadata only — the redaction contract. */
  text(value: string | undefined): string | undefined;
  /** A shell command, whole and redacted, under either `record` setting. */
  action(value: string): string;
}

/**
 * Does the gate stop the chain after this stage? Returns the reason, or null.
 *
 * A reason rather than a boolean, because "the chain stopped" is not a useful
 * thing to read in a trail three weeks later — `stopped_by` says which
 * condition fired, and the two are not interchangeable when you are trying to
 * work out why the verifier never ran.
 *
 * Apparatus failures are handled by the caller and are NOT this function's
 * business: they stop the chain at every gate setting, including `never`, and
 * folding them in here would make `never` look like it had a condition.
 */
export function chainStop(
  gate: ChainGate,
  r: Pick<TurnResult, "code" | "verify">
): "refusal" | "verify" | null {
  if (gate === "never") return null;
  if (mapBucket(r.code) === "refusal") return "refusal";
  if (gate === "on_check" && r.verify !== undefined && r.verify !== "passed") return "verify";
  return null;
}

export interface TurnResult {
  content: string;
  /** Worst outcome code seen — model transport or any tool */
  code: number;
  model: string;
  /**
   * The endpoint the model calls actually reached, and its URL.
   *
   * Both are the DECLARED route until a `[roles.<name>.fallback]` fires, at
   * which point they follow the request. Callers stamped the audit record from
   * `route.target` directly until 2026-09-05, so a fallback turn was recorded
   * as the fallback's model against the primary's endpoint and URL — an
   * internally inconsistent record of a run whose whole point was that it went
   * somewhere else.
   */
  endpoint?: string;
  endpoint_url?: string;
  /** How the call went out on the wire, from the same target. See wireOf. */
  wire?: WireRecord;
  /**
   * The reasoning behind the reply the turn ended on, when the endpoint that
   * answered replays reasoning. Carried into the exchange so later turns can
   * send it back.
   */
  reasoning?: string;
  /**
   * The outcome of the surface's declared `[verify]` check for this turn, when
   * one ran. Absent when no check is declared or none applied.
   *
   * It existed only as a separate `verify` audit record and as prose in the
   * transcript, so the TURN said `code: 0` / `stop_reason: "answered"` for a
   * turn whose declared check had failed every round it was given. A consumer
   * reading the record -- `gnomon task --json`, or the chain gate below --
   * could not tell that from a clean pass. Same silent-success shape as `exit
   * null` read as a clean zero, one level up.
   */
  verify?: "passed" | "passed_unverified" | "failed" | "unrunnable" | "regressed" | "declined" | "skipped";
  /**
   * What the check came to, in numbers and a sentence (#235): the last run's
   * exit (null when it never reached one), how many runs the turn made, why the
   * verdict is what it is, and the tail of the output. Always computed when a
   * check ran; the TASK RECORD carries it only when the surface or the caller
   * asked (`record_detail`, `exit_on_fail`, `--require-verify`).
   */
  verifyDetail?: VerifyDetail;
  toolSteps: number;
  toolLog: string[];
  /**
   * Backend-reported tokens for every model call this turn made. A turn with
   * six tool calls costs seven calls, and the whole point of reporting spend
   * is that the tool loop — not the visible prompt — is where it goes.
   */
  usage?: TokenUsage;
  /**
   * Why the tool loop ended. The distinction existed only as prose in the
   * wrap-up note, was interpolated into the answer text, and was then
   * discarded — so "stopped voluntarily with budget left" and "hit the wall"
   * were indistinguishable afterwards. Four separate investigations of one
   * benchmark campaign each blamed a different cause and every one was
   * refuted, because this field was not written down.
   *
   * A separate axis from the outcome bucket, not a composite verdict: the
   * bucket says WHAT happened, this says why the loop stopped.
   */
  stop_reason: StopReason;
  /** The numbers behind the label — "hit the wall" and "hit the wall at 12
   * when the role declares 40" are different findings. */
  stop_detail?: { steps?: number; max_steps_total?: number; repeats?: number; deadline?: string; budget_ms?: number; margin_ms?: number };
  /** Counters already computed by the loop and previously thrown away. */
  counters: TurnCounters;
  /**
   * What came back for each model request: provider tokens, reasoning, the
   * code and the clock. The requests are `counters.model_calls`. Absent
   * before any request, and on a delegated sub-turn, whose requests are the
   * parent's (mediators.ts).
   */
  modelCalls?: ModelCallsMeasured;
  /**
   * Set when `.gnomon/` moved while this turn ran — an approved surface write,
   * or a bash command that touched it. The interactive loop reloads on this.
   *
   * It exists because the surface write tool printed "the next turn runs under
   * the new rules" and that was false: the session holds the config it loaded
   * at startup. A user changed a role's model, saw that line, and then watched
   * /role report the old model. `surface_drift` was already being produced by
   * bash and read by nothing at all.
   */
  surface_changed?: SurfaceDrift[];
  /**
   * Set when the turn moved to its role's escalation model ("local first,
   * cloud rescue"): why, when, from where to where, how big the handover was,
   * and the backend usage on each side of the move. Absent when nothing moved,
   * so a turn record without an escalation is byte-identical to before.
   */
  escalation?: EscalationRecord;
}

/**
 * One move of a turn to its role's escalation model.
 *
 * Not a verdict and not a second outcome: the turn still has exactly one
 * bucket, from how it ended. This records that the ending came from a
 * different model than the one it started on, and why.
 */
export interface EscalationRecord {
  trigger: EscalateTrigger;
  /** Tool calls the turn had made when it moved */
  at_step: number;
  from: { model: string; endpoint?: string };
  to: { model: string; endpoint?: string };
  /**
   * What the escalation model was given: "handover" — a compact summary in
   * place of the transcript (`carry = "handover"`); "context" — the
   * conversation as it stood, plus a takeover note (`carry = "conversation"`,
   * the default, and always for `apparatus`).
   */
  carried: "handover" | "context";
  /** Characters of handover text sent (0 when the context was carried) */
  handover_chars: number;
  /** The step ceiling after the move, when it had to be raised */
  max_steps_total_after?: number;
  /** `stuck` only: which signal fired, "failures" or "no_progress" */
  detail?: "failures" | "no_progress";
  /** Milliseconds from the start of the run (the --deadline clock) or of the turn to the move */
  elapsed_ms?: number;
  /** The model the turn ended on */
  final_model: string;
  /** Backend-reported usage before and after the move; volatile run to run */
  usage_before?: TokenUsage;
  usage_after?: TokenUsage;
}

/** The most a handover carries, in characters. */
export const HANDOVER_MAX_CHARS = 8000;
export const LEG_LEDGER_MAX_CHARS = 2400;
const LEG_LEDGER_PREFIX = "[gnomon leg ledger]";
/** Minimum tool steps between consecutive KV-pressure compactions (prevents thrashing on shared GPU KV pools). */
const KV_COMPACT_COOLDOWN_STEPS = 4;
/** Consecutive high queue-depth readings required before firing queue_depth escalation. */
const QUEUE_DEPTH_STREAK = 2;

export interface HandoverInput {
  /** The request the turn was answering */
  request: string;
  trigger: EscalateTrigger;
  stepsUsed: number;
  stepsLeft: number;
  /** Paths changed in the worktree so far */
  changed: string[];
  /** Where `changed` came from when git could not say (takeoverChanged) */
  changedVia?: ChangedVia;
  /** The last actions and their outcomes, oldest first */
  recent: string[];
  todos: Array<{ content: string; status: string }>;
  /** What the first model last said */
  lastNote?: string;
  /** Output of a declared check that failed */
  verifyOutput?: string;
  /** Recent verification/test commands and their exit codes */
  checks?: HandoffCheck[];
  /** Latest cross-leg progress ledger snapshot when `[context] leg_ledger = true` */
  legLedger?: string;
}

const HANDOVER_WHY: Record<EscalateTrigger, string> = {
  stall: "the previous model repeated a call without making progress",
  step_wall: "the previous model used its whole step budget",
  budget_50: "half of the budget is spent and the task is not done",
  verify_failed: "the repository's declared check still fails",
  apparatus: "the previous model's endpoint stopped answering",
  stuck: "the previous model was stuck (repeated failures, or no file changed for many steps)",
  deadline_share: "the declared share of the time budget is spent and the task is not done",
  truncated: "the previous model repeatedly hit the output token limit before completing an answer or tool call",
  leg_wall: "the previous model spent multiple compaction legs without finishing",
  no_change: "the previous model answered without changing any file in the worktree",
  queue_depth: "the local inference engine reported high waiting queue depth",
};

export interface TakeoverInput {
  trigger: EscalateTrigger;
  stepsUsed: number;
  stepsLeft: number;
  changed: string[];
  /** Where `changed` came from when git could not say (takeoverChanged) */
  changedVia?: ChangedVia;
  /** The last test/check commands and their exit status, oldest first */
  checks?: HandoffCheck[];
  /** Seconds left before the deadline, under --deadline */
  leftS?: number;
  /** The checkpoint state (checkpoint_grind.ts), when one is declared */
  checkpoint?: string;
  verifyOutput?: string;
}

/** How a hand-off learned what changed, when git could not say. */
export type ChangedVia = "fallback" | "unknown";

/** A test or check command the first model ran, and how it exited (null: unknown). */
export interface HandoffCheck {
  command: string;
  exit: number | null;
}

/** The most paths a hand-off lists, the most checks, and the longest of either line. */
export const HANDOFF_MAX_PATHS = 40;
export const HANDOFF_MAX_CHECKS = 5;
const HANDOFF_LINE_CHARS = 200;

/**
 * What changed, for a hand-off: git first, and only where git cannot say
 * (`git` null: no repository, git missing or failing) the union of the paths
 * gnomon's own write/edit calls wrote this turn and a stat scan of the tree
 * against its turn-start scan (`scanned`, null when either scan was not
 * taken). Neither fallback available: "unknown", which the note says rather
 * than "(none detected)".
 *
 * HY3 (2026-11-12): 22 of 28 escalated cells told the cloud model "(none
 * detected)" because /app in the task containers has no .git, while the local
 * model had rewritten up to 27 files. The cloud model's first moves went on
 * rediscovering the disk.
 */
export function takeoverChanged(
  git: string[] | null,
  written: readonly string[],
  scanned: string[] | null
): { changed: string[]; changedVia?: ChangedVia } {
  if (git !== null) return { changed: git };
  if (scanned === null && written.length === 0) return { changed: [], changedVia: "unknown" };
  const all = new Set<string>([...written, ...(scanned ?? [])]);
  return { changed: [...all].sort(), changedVia: "fallback" };
}

function renderChanged(changed: string[], via: ChangedVia | undefined): string {
  const clip = (p: string) => (p.length > HANDOFF_LINE_CHARS ? `${p.slice(0, HANDOFF_LINE_CHARS)}…` : p);
  const heading =
    via === "fallback"
      ? "## Files changed so far (no git answer: from gnomon's write/edit calls and a scan of the tree)"
      : "## Files changed so far";
  const body =
    changed.length > 0
      ? changed.slice(0, HANDOFF_MAX_PATHS).map((p) => `- ${clip(p)}`).join("\n") +
        (changed.length > HANDOFF_MAX_PATHS ? `\n- … and ${changed.length - HANDOFF_MAX_PATHS} more` : "")
      : via === "unknown"
      ? "(unknown: git could not say and the tree could not be scanned; list the files on disk)"
      : "(none detected)";
  return `${heading}\n${body}`;
}

function renderChecks(checks: HandoffCheck[] | undefined): string {
  if (!checks || checks.length === 0) return "";
  const clip = (c: string) => {
    const one = c.replace(/\s+/g, " ").trim();
    return one.length > HANDOFF_LINE_CHARS ? `${one.slice(0, HANDOFF_LINE_CHARS)}…` : one;
  };
  const lines = checks
    .slice(-HANDOFF_MAX_CHECKS)
    .map((c) => `- \`${clip(c.command)}\` → ${c.exit === null ? "exit unknown" : `exit ${c.exit}`}`);
  return `## Its last commands and how they exited\n${lines.join("\n")}`;
}

/**
 * `carry = "conversation"`: the note appended to the conversation as the
 * escalation model takes over. The conversation above it is kept; this says
 * why the model changed, what is on disk and what is left. Bounded like the
 * handover.
 */
export function buildTakeoverNote(t: TakeoverInput, maxChars: number = HANDOVER_MAX_CHARS): string {
  const tail = (text: string, n: number): string =>
    text.length > n ? `[cut]…${text.slice(-n)}` : text;
  const parts = [
    `A different model takes over this task from here, because ` +
      `${HANDOVER_WHY[t.trigger]}, after ${t.stepsUsed} tool call(s). The conversation above is ` +
      `the previous model's work. The files on disk are the current state: check them rather than ` +
      `trusting what was said, then finish the task. About ${t.stepsLeft} tool call(s) are left` +
      (t.leftS !== undefined ? `, and about ${Math.round(t.leftS)} s of wall time.` : "."),
    renderChanged(t.changed, t.changedVia),
    renderChecks(t.checks),
    t.checkpoint ? `## Checkpoint\n${t.checkpoint}` : "",
    t.verifyOutput ? `## The failing check\n${tail(t.verifyOutput, 1500)}` : "",
  ].filter((p) => p.length > 0);
  const out = parts.join("\n\n");
  return out.length > maxChars ? `${out.slice(0, maxChars - 20)}\n…[note cut]` : out;
}

/**
 * What the escalation model is told instead of the transcript.
 *
 * Bounded on purpose: a stuck model's transcript is mostly the being-stuck,
 * and resending it costs the escalation model the most where it is most
 * expensive. The files on disk are the state; this says where to look.
 */
export function buildHandover(h: HandoverInput, maxChars: number = HANDOVER_MAX_CHARS): string {
  const clip = (text: string, n: number): string =>
    text.length > n ? `${text.slice(0, n)}…[cut]` : text;
  const tail = (text: string, n: number): string =>
    text.length > n ? `[cut]…${text.slice(-n)}` : text;
  // Strip duplicated changed-files / commands sections from legLedger since
  // buildHandover already renders renderChanged() and renderChecks() above.
  const dedupLedger = (raw: string): string =>
    raw
      .split(/\n\n(?=## )/)
      .filter((sec) => !sec.startsWith("## Files ") && !sec.startsWith("## Its last commands"))
      .join("\n\n")
      .trim();
  const ledgerBody = h.legLedger && h.legLedger.trim() ? dedupLedger(h.legLedger.trim()) : "";
  const parts = [
    `You are taking over a task another model started. It stopped because ` +
      `${HANDOVER_WHY[h.trigger]}, after ${h.stepsUsed} tool call(s). You have ` +
      `about ${h.stepsLeft} tool call(s) left. The files on disk are the current ` +
      `state: inspect them rather than trusting this summary, then finish the task.`,
    `## The task\n${clip(h.request.trim(), 3000)}`,
    renderChanged(h.changed, h.changedVia),
    // Keep failing-check output near the top so HANDOVER_MAX_CHARS clipping
    // from the tail never drops the concrete test/verify failure.
    h.verifyOutput ? `## The failing check\n${tail(h.verifyOutput, 1500)}` : "",
    h.checks && h.checks.length > 0 ? renderChecks(h.checks) : "",
    ledgerBody ? `## Progress ledger\n${clip(ledgerBody, 1200)}` : "",
    h.recent.length > 0
      ? `## Its last actions and their outcomes\n${h.recent.slice(-12).map((r) => `- ${clip(r, 300)}`).join("\n")}`
      : "",
    h.todos.length > 0
      ? `## Its checklist\n${h.todos.slice(0, 20).map((t) => `- [${t.status === "completed" ? "x" : " "}] ${clip(t.content, 200)}`).join("\n")}`
      : "",
    h.lastNote && h.lastNote.trim() ? `## What it last said\n${clip(h.lastNote.trim(), 800)}` : "",
  ].filter((p) => p.length > 0);
  const out = parts.join("\n\n");
  return out.length > maxChars ? `${out.slice(0, maxChars - 20)}\n…[handover cut]` : out;
}

export interface LegLedgerInput {
  leg: number;
  stepsUsed: number;
  stepsLeft: number;
  changed: string[];
  changedVia?: ChangedVia;
  checks: HandoffCheck[];
  todos: Array<{ content: string; status: string }>;
  checkpoint?: string;
}

function isLegLedger(m: ChatMessage): boolean {
  return m.role === "system" && m.content.startsWith(LEG_LEDGER_PREFIX);
}

/**
 * Deterministic cross-leg progress snapshot injected at compaction leg
 * boundaries under `[context] leg_ledger = true`. Pure and bounded.
 */
export function buildLegLedger(input: LegLedgerInput, maxChars: number = LEG_LEDGER_MAX_CHARS): string {
  const clip = (text: string, n: number): string =>
    text.length > n ? `${text.slice(0, n)}…[cut]` : text;
  const parts = [
    `${LEG_LEDGER_PREFIX} Leg ${input.leg} (${input.stepsUsed} tool call(s) so far, ~${input.stepsLeft} left). ` +
      `Current on-disk progress snapshot — inspect disk before repeating work:`,
    renderChanged(input.changed, input.changedVia),
    renderChecks(input.checks),
    input.todos.length > 0
      ? `## Checklist\n${input.todos.slice(0, 12).map((t) => `- [${t.status === "completed" ? "x" : " "}] ${clip(t.content, 160)}`).join("\n")}`
      : "",
    input.checkpoint ? `## Checkpoint\n${input.checkpoint}` : "",
  ].filter((p) => p.length > 0);
  const out = parts.join("\n\n");
  return out.length > maxChars ? `${out.slice(0, maxChars - 16)}\n…[ledger cut]` : out;
}

/**
 * A bash command worth naming in a hand-off as a check: any command that is
 * not only reading (a test run, a build, a script run against the data). The
 * read test comes first and alone: `test_command` also matches test-file
 * paths, so `cat tests/test_x.py` would otherwise count as a check, take one
 * of the few slots and read as a passing test run.
 */
function isHandoffCheck(command: string): boolean {
  return !STALL_SIGNAL_PATTERNS.read_command.test(normalizeCommand(command));
}

/** Paths git reports as changed or new in the worktree. Null when git cannot say. */
function gitChangedPaths(root: string): string[] | null {
  let r: ReturnType<typeof safeGit>;
  try {
    r = safeGit(["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"], {
      cwd: root,
      timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
      hot: true,
    });
  } catch {
    return null;
  }
  if (r.status !== 0 || typeof r.stdout !== "string") return null;
  const out: string[] = [];
  const entries = r.stdout.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.length < 4) continue;
    out.push(e.slice(3));
    // A rename or copy carries its source as the next NUL-separated field.
    if (e[0] === "R" || e[0] === "C") i++;
  }
  return out;
}

/**
 * Why the tool loop stopped.
 *
 * Deliberately only the values a return site can actually produce. A verify
 * handback and the anti-flailing nudge are NOT turn ends — the first
 * `continue`s the loop and the second only pushes a system message — so
 * publishing them here would put values in a Rule 6 enumeration that nothing
 * can emit.
 */
/** A finish the provider reports when it declined to answer, on either wire shape. */
export function isProviderRefusal(finish: string | undefined): boolean {
  return finish === "content_filter" || finish === "refusal";
}

/**
 * Consecutive blank completions tolerated before a turn is called finished.
 *
 * Now `[loop] max_consecutive_empty` in config.toml; this is only its default,
 * re-exported so existing importers keep working. The number itself lives in
 * LOOP_DEFAULTS, because a default written in two files is a setting with two
 * values -- see the "One default, not two" note on modelTimeoutMs above.
 */
export const MAX_CONSECUTIVE_EMPTY = LOOP_DEFAULTS.max_consecutive_empty;

/**
 * Tool-call syntax a model emitted as PROSE instead of as a tool call.
 *
 * When a model's chat template does not match the transport's tool protocol it
 * writes the call out as text, and the loop then treats it as a finished answer.
 * Measured on a real audit run: 4 such blocks in a 675-byte "answer", 380 bytes
 * of it markup, recorded as a result. Nothing in the harness noticed.
 *
 * That is the same class as an empty completion -- the model did not answer, it
 * failed to call -- and it gets the same treatment: re-ask once, then record it
 * honestly rather than passing markup off as prose.
 */
const TEXT_TOOL_CALL =
  /<tool_call>|<\/?function\s*=|<\|tool.?call\|>|<function_calls>|\[TOOL_CALL\]/i;

/** Whether a completion is tool-call markup rather than an answer. */
export function looksLikeTextToolCall(content: string): boolean {
  return TEXT_TOOL_CALL.test(content);
}

/**
 * Flag tool-call markup that survived into a FINAL answer.
 *
 * The first version of this guard only caught markup arriving INSTEAD of an
 * answer -- a turn with no tool calls at all. It therefore missed the two paths
 * that actually produced it in practice: a turn that made real tool calls and
 * then signed off with markup, and a turn cut off at the step wall mid-markup.
 * Measured on a real refactor run: the work was correct, and the report was
 * markup, with the counter still reading zero.
 *
 * The text is not rewritten -- editing a model's answer to look better is the
 * opposite of a faithful record. It is annotated, so a reader who sees markup
 * also sees why, and the counter makes it greppable across a benchmark arm.
 */
export function noteMarkupInAnswer(
  content: string,
  counters: TurnCounters
): string {
  if (!looksLikeTextToolCall(content)) return content;
  counters.text_tool_calls = (counters.text_tool_calls ?? 0) + 1;
  return (
    content +
    `\n\n_[gnomon: this reply contains tool-call markup as text. The model's chat ` +
    `template may not match this endpoint's tool protocol — check the endpoint \`kind\` ` +
    `and the model tag. The work above may still be sound; the REPORT is not reliable.]_`
  );
}

/** How many run notes are kept and replayed. Oldest fall off first.
 *  Default for `[loop] max_run_notes`; the live value comes from resolveLoop. */
export const MAX_RUN_NOTES = LOOP_DEFAULTS.max_run_notes;

/**
 * Where a read-only role starts being pushed to conclude, as a fraction of its
 * step budget. Only applies when the surface declared no converge_after of its
 * own, and only to a role that holds no tool which can change anything.
 *
 * Default for `[loop] read_only_converge_after`; the live value comes from
 * resolveLoop.
 */
export const READ_ONLY_CONVERGE_AFTER = LOOP_DEFAULTS.read_only_converge_after;

/** Refusals of one tool, all of its calls, before the loop says the policy may
 *  be wrong. Default for `[loop] all_refused_notice`. */
export const ALL_REFUSED_NOTICE = LOOP_DEFAULTS.all_refused_notice;

/** TOOL_DENIED, named here so the verify gate can recognise a declined check. */
const TOOL_DENIED_CODE = 2;

/**
 * Append a note, bounded, oldest first.
 *
 * Exported so the bound is testable: it lived in a closure inside the turn, and
 * a test written against the closure could only ever assert that rendering
 * works, not that the cap holds. A note store that grows without limit stops
 * being something the model can re-read and becomes context pressure — the very
 * problem compaction exists to relieve.
 */
export function pushNote(
  notes: RunNote[],
  turn: number,
  text: string,
  /**
   * The bound, from `[loop] max_run_notes`. Defaulted rather than required so
   * the existing three-argument callers -- including the tests that assert the
   * cap -- keep compiling and keep meaning what they meant.
   */
  limit: number = MAX_RUN_NOTES
): RunNote[] {
  notes.push({ turn, text });
  return notes.length > limit ? notes.slice(-limit) : notes;
}

export type StopReason =
  | "answered"
  | "empty"
  | "stall"
  | "step_wall"
  | "cancelled"
  // The backend cut the completion off at its token limit and the one bounded
  // continuation request did not finish it either, so an answer known to be
  // incomplete was allowed to stand.
  //
  // It used to stand as "answered". The continuation retry (added earlier) fixed
  // the FIRST truncation and left the second recording a knowingly-partial reply
  // as a turn that concluded normally -- the same silent-success shape as `exit
  // null` read as a clean zero. Found 2026-09-05 by
  // benchmarks/degradation-contract, which scores announced and recorded
  // separately: the operator was told both times, the record said "answered".
  //
  // Two paths, one value, two buckets -- deliberately, because stop_reason is
  // why the loop stopped and the bucket is what came of it. A cut-off TEXT
  // reply stands as the turn's answer and keeps its own code (a `result`). A
  // cut-off TOOL CALL never ran: after `[turn] max_consecutive_malformed` of
  // them in a row the turn wraps up with no tools on the `refusal` floor, as
  // `stall` and `malformed` do, with `stop_detail.repeats`.
  | "truncated"
  // A tool call (or something between calls) changed gnomon's own records --
  // the audit trail, trial reports -- and gnomon did not make the change
  // (record_guard.ts). The turn stops with a refusal and a record_tamper
  // record, and nothing is accepted until a person resolves it.
  | "tamper"
  // The run never reached the model: the surface itself could not be used.
  // Without this, a refusal to start had to borrow "answered", which is how an
  // apparatus failure came to be recorded as a turn that concluded. It IS a
  // value a return site produces, so Rule 6 is satisfied. In `gnomon task` it
  // also ends a run gnomon itself threw in after it started (LiveRecord fail,
  // code 10): the steps up to then are kept, and it is never "could not start"
  | "apparatus"
  // Replies in a row that offered no usable tool call -- arguments that were
  // not a JSON object, a tool the role was not given, a call written out as
  // markup, or one the endpoint could not parse -- past `[turn]
  // max_consecutive_malformed` repair turns. Before, markup was re-asked once
  // and then recorded `answered`, and the other shapes were re-asked with no
  // bound but the step wall, so a template mismatch read as a stall or a wall.
  | "malformed"
  // The turn's last model request failed and the turn ended on it: no key
  // (10), no reply in time (11), the provider unreachable or erroring past
  // the transport grace (12), or the context could not be fitted (13). The
  // code says which, and the bucket is apparatus_failure. It used to borrow
  // "answered", the value for a model that stopped calling tools of its own
  // accord: three P2G41 cells (2026-11-05) read code 12 beside "answered",
  // one of them with no tool step at all, so a reader counting stop reasons
  // counted provider outages as answers.
  | "endpoint_error"
  // The provider declined to answer, twice in a row: finish_reason
  // "content_filter" or stop_reason "refusal", with no tool call. The first
  // is asked again with a plain continuation, the second ends the turn here.
  // It is the provider's refusal, not gnomon's policy refusal, so the bucket
  // is apparatus_failure (code 12): the endpoint did not serve the turn.
  | "provider_refusal"
  // The two below are written by the live record (live_record.ts), never
  // returned by a turn. They are here because they appear on the records a
  // consumer switches on -- `gnomon task --json`, the `turn` audit record and
  // `<session>.record.json` -- and Rule 6 publishes what a record can say.
  //
  // `in_progress`: the turn had not ended when the record was written. Only a
  // partial record (`record_state: "partial"`) carries it. A process killed
  // with SIGKILL leaves one, with the steps up to the last one that finished.
  // (No semicolons in these comments: docs.test.ts reads the union up to the
  // first one.)
  | "in_progress"
  // `killed`: SIGTERM, SIGINT or SIGHUP ended the process mid-turn, and the
  // record was flushed before it went (`stop_detail.signal`). Before this, a
  // run killed at a benchmark's time cap left no record at all: 19 of 21
  // capped cells in P2G attempt 1 and 20 in M2 (C5, 2026-11-04).
  | "killed"
  // `deadline`: `gnomon task --deadline` (or GNOMON_DEADLINE) was given and
  // the turn reached it less its margin, so it stopped itself: the call in
  // flight was aborted, no wrap-up was asked for, and the final record and
  // sealed trail were written as for any other ending. Code 4, the refusal
  // floor a step_wall lands on, so the exit status is 2. `stop_detail` has
  // the steps and the deadline. Harbor never signals the process it runs, so
  // a capped run killed from outside left only a partial record (TB1,
  // P2G41 2026-11-05, 29 of 29 capped cells).
  | "deadline"
  // `no_change`: opt-in `[verify] require_change = true` (#273). A write-capable
  // role (holding write or edit) ended with an unchanged worktree after one
  // hand-back (or immediately when offered no tools). Lands on the refusal
  // floor (code 4, exit 2) instead of recording `answered`
  | "no_change";

/**
 * Per-turn tallies. Every field is a count of something the loop already
 * tracked; none of them is read back to decide anything, which is what keeps
 * this observation rather than control.
 */
/**
 * Stamp the answer's citation check onto the turn's counters.
 *
 * Inside the turn rather than in the interactive loop, so `gnomon task --json`
 * carries it too — that is the scripted path, and a record is exactly where a
 * measured fact belongs. It was in the loop only, and the one-shot record came
 * back with `citations: null`.
 */
function stampCitations(counters: TurnCounters, answer: string, root: string): void {
  try {
    const c = checkCitations(answer, root);
    counters.citations = { checked: c.checked, ok: c.ok, broken: c.broken.length, ambiguous: c.ambiguous };
  } catch {
    // Bookkeeping must never fail a turn.
  }
}

/** Measured worktree change for one turn. Absent outside a git worktree. */
export interface TreeDelta {
  files: number;
  insertions: number;
  deletions: number;
  /**
   * Files whose entire change vanishes under `--ignore-cr-at-eol` — i.e. pure
   * line-ending churn. Counted separately because it is invisible in a plain
   * numstat and drowns the real change: one reviewed run showed 3,862 lines of
   * CRLF noise around 464 lines of actual dependency resolution.
   */
  crlf_only: number;
  /** Why there is no measurement, when there is none. */
  unavailable?: string;
}

/**
 * Ask git what changed. Best-effort and bounded: a turn must not fail because
 * the project is not a repository, or because git is slow.
 */
/**
 * A numstat snapshot, for use as a turn-start baseline. Null when git cannot
 * answer, which is not an error -- the project may not be a repository.
 */
export interface TreeState {
  /** Tracked files: path -> [insertions, deletions]. `null` counts mean binary. */
  tracked: Map<string, [number | null, number | null]>;
  /** Untracked, non-ignored files: path -> line count (null when binary). */
  untracked: Map<string, number | null>;
  /** The commit the diff is against. A turn that commits invalidates the rest. */
  head: string | null;
}
export type TreeSnapshot = TreeState | null;

export function treeSnapshot(root: string): TreeSnapshot {
  const d = measureTreeDelta(root, undefined, true);
  return d.__snapshot ?? null;
}

export function measureTreeDelta(
  root: string,
  /**
   * What the worktree looked like when the turn STARTED.
   *
   * Without it this function answers "worktree vs HEAD", which is not the
   * question the field name asks. Measured 2026-09-07: a `verifier` turn whose
   * only tool call was `read` still printed
   * `[tree] 1 file(s), +2 -1 (measured, git)` for an edit that was already in
   * the tree before the turn began -- under a field documented three lines
   * below as "What actually changed in the worktree THIS TURN". Anyone running
   * gnomon on a repository they were already working in got the whole dirty
   * tree attributed to the agent.
   *
   * With a baseline, only files whose numstat actually moved are counted, and
   * the line counts are differences. A turn that reverts something reports
   * negative numbers, which is the honest answer and a rare one.
   */
  baseline?: TreeSnapshot,
  /** Internal: return the raw snapshot instead of a delta. */
  wantSnapshot = false,
  /** Internal, tests only: force the pre-2026-11-02 call sequence. */
  opts: { legacy?: boolean } = {}
): TreeDelta & { __snapshot?: TreeState } {
  const run = (args: string[]): string | null => {
    __treeGitCalls.n++;
    try {
      // git_safe: a repository's own config (core.fsmonitor, a filter
      // driver) cannot make this bookkeeping run a program on the host.
      const r = safeGit(args, { cwd: root, timeout: 5000, stdio: ["ignore", "pipe", "ignore"], hot: true });
      return r.status === 0 && typeof r.stdout === "string" ? r.stdout : null;
    } catch {
      return null;
    }
  };
  const parse = (out: string): Map<string, [number | null, number | null]> => {
    const m = new Map<string, [number | null, number | null]>();
    for (const line of out.split("\n")) {
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const ins = Number(parts[0]); const del = Number(parts[1]);
      // git prints "-" for both columns of a binary file. Kept as NULL rather
      // than coerced to 0: with 0s, `di === 0 && dd === 0` is true for every
      // binary change, and the baseline branch skipped them all. null says
      // "changed, no line count" and the caller counts the file.
      m.set(parts[2]!, [
        Number.isFinite(ins) ? ins : null,
        Number.isFinite(del) ? del : null,
      ]);
    }
    return m;
  };
  // FEWER GIT PROCESSES, SAME ANSWER (2026-11-02).
  //
  // A turn used to spawn git ten times for this bookkeeping: four calls for the
  // baseline, six for the end, four of them failing by design in a repository
  // with no commits. On Windows each call costs ~18 ms, which made it half of
  // a whole turn (UX1W: 319 ms with git on PATH, 156 ms without, identical
  // bytes on the wire). One `git status --porcelain=v2` now says whether there
  // is anything for the other calls to find; they run only when there is.
  // Anything the status call cannot vouch for falls back to the old sequence,
  // so the numbers are the same in every case (tests compare both paths).
  const fast = opts.legacy ? null : gitStatusGate(root);
  if (fast === "not-a-repo") {
    return { files: 0, insertions: 0, deletions: 0, crlf_only: 0, unavailable: "not a git worktree" };
  }
  const plain = fast
    ? (!fast.trackedChanged ? ""
      : fast.head ? run(["diff", "--numstat", "HEAD"]) ?? run(["diff", "--numstat"])
      : run(["diff", "--numstat"]))
    : run(["diff", "--numstat", "HEAD"]) ?? run(["diff", "--numstat"]);
  if (plain === null) return { files: 0, insertions: 0, deletions: 0, crlf_only: 0, unavailable: "not a git worktree" };

  // UNTRACKED FILES ARE THE POINT, and they were invisible.
  //
  // `git diff --numstat HEAD` never lists a file git has not been told about,
  // so a turn whose work was CREATING files -- the single most common thing an
  // agent does -- recorded `files:0, insertions:0`, which is exactly what doing
  // nothing records. Measured 2026-09-08: writing a 3-line new file reported
  // {"files":0,"insertions":0}. Both tests added with the baseline used files
  // the fixture had committed, so neither could see it.
  const untracked = new Map<string, number | null>();
  const untrackedRels = fast && fast.untracked !== null
    ? fast.untracked
    : (run(["ls-files", "--others", "--exclude-standard"]) ?? "")
      .split("\n").map((l) => l.trim()).filter(Boolean);
  for (const rel of untrackedRels) untracked.set(rel, countLines(root, rel));
  const head = fast ? fast.head : (run(["rev-parse", "HEAD"]) ?? "").trim() || null;
  const a = parse(plain);

  if (wantSnapshot) {
    return {
      files: 0, insertions: 0, deletions: 0, crlf_only: 0,
      __snapshot: { tracked: a, untracked, head },
    };
  }

  // A COMMIT DURING THE TURN INVALIDATES THE BASELINE.
  //
  // Every count here is relative to HEAD. `git commit` moves HEAD and empties
  // the diff, so the baseline walk below read every committed file as having
  // been REVERTED and reported the turn as removing lines it had just written.
  // Introduced by the baseline change itself; caught 2026-09-08. There is no
  // honest number to give here, so none is given.
  if (baseline && baseline.head && head && baseline.head !== head) {
    return {
      files: 0, insertions: 0, deletions: 0, crlf_only: 0,
      unavailable: "HEAD moved during the turn (a commit); a diff against it cannot say what this turn did",
    };
  }

  // Asked only when a tracked file actually reaches the CRLF question below:
  // with nothing changed, its answer could not move any count.
  let b: Map<string, [number | null, number | null]> | undefined;
  const crlfAware = (): Map<string, [number | null, number | null]> =>
    (b ??= parse(
      (fast && !fast.head ? null : run(["diff", "--numstat", "--ignore-cr-at-eol", "HEAD"]))
        ?? run(["diff", "--numstat", "--ignore-cr-at-eol"]) ?? ""));
  if (opts.legacy) crlfAware();   // the old sequence asked it every time
  let insertions = 0, deletions = 0, crlfOnly = 0, files = 0;

  for (const [file, [i, d]] of a) {
    const prev = baseline?.tracked.get(file);
    // BINARY FILES ARE COUNTED, NOT SKIPPED. git prints `-` for both columns,
    // which parse() keeps as null. Coercing that to 0 made `di === 0 && dd ===
    // 0` true for every binary change, so the baseline branch skipped them
    // entirely -- a regression from the same change, and invisible because the
    // suite has no binary fixture.
    const isBinary = i === null || d === null;
    if (isBinary) {
      const wasBinary = prev !== undefined;
      if (baseline && wasBinary) continue;   // already changed at turn start
      files++;
      continue;                              // no line counts to add, by definition
    }
    const [bi, bd] = [prev?.[0] ?? 0, prev?.[1] ?? 0];
    const di = i - (bi ?? 0), dd = d - (bd ?? 0);
    if (baseline && di === 0 && dd === 0) continue;
    files++;
    insertions += di; deletions += dd;
    if (!crlfAware().has(file)) crlfOnly++;
  }

  // A file the turn REVERTED to its committed state leaves the numstat
  // entirely, so walking `a` alone would miss it. It is this turn's work.
  if (baseline) {
    for (const [file, [bi, bd]] of baseline.tracked) {
      if (a.has(file)) continue;
      files++;
      insertions -= bi ?? 0; deletions -= bd ?? 0;
    }
  }

  // Untracked: created this turn, or grown/shrunk since it started.
  for (const [file, lines] of untracked) {
    const had = baseline?.untracked.has(file) ?? false;
    const before = baseline?.untracked.get(file) ?? null;
    if (baseline && had && before === lines) continue;   // untouched this turn
    files++;
    if (lines !== null) insertions += lines - (had && before !== null ? before : 0);
  }
  // An untracked file the turn DELETED.
  if (baseline) {
    for (const [file, lines] of baseline.untracked) {
      if (untracked.has(file)) continue;
      files++;
      if (lines !== null) deletions += lines;
    }
  }

  return { files, insertions, deletions, crlf_only: crlfOnly };
}

/** Internal, tests only: how many git processes the tree bookkeeping started. */
export const __treeGitCalls = { n: 0 };

/** Repositories whose index this process has already let git refresh (see gitStatusGate). */
export const __indexRefreshed = new Set<string>();

/**
 * One `git status --porcelain=v2 -z` in place of the calls it can stand in for.
 *
 * - `head`: the commit, or null before the first commit (`(initial)`).
 * - `trackedChanged`: whether any tracked path differs from HEAD in the index
 *   or the worktree. When false, `git diff --numstat [HEAD]` is empty too.
 * - `untracked`: the paths `git ls-files --others --exclude-standard` would
 *   print from `root`, or null when that cannot be reproduced exactly (a path
 *   git would quote, or a root git might place elsewhere), so the caller asks
 *   ls-files itself.
 *
 * Returns "not-a-repo" when git says so, and null on any other failure; the
 * caller then runs the old call sequence unchanged.
 */
function gitStatusGate(root: string):
  | { head: string | null; trackedChanged: boolean; untracked: string[] | null }
  | "not-a-repo" | null {
  // An environment that points git elsewhere: the walk below could not know.
  if (process.env.GIT_DIR || process.env.GIT_WORK_TREE) return null;
  __treeGitCalls.n++;
  // The first status per process and repository may take git's optional index
  // lock, so a stale stat cache (a copied or freshly checked-out tree) is
  // refreshed once and written back. Every later call keeps
  // --no-optional-locks. Without this, each status re-hashed the whole tree
  // and threw the result away: at 30k files 0.21-0.24 s per call against
  // 0.05 s refreshed (UX2, 2026-11-02). Only a clean tree stays stale: when a
  // tracked file changed, the `git diff` below refreshes the index anyway
  // (diff.autoRefreshIndex). git takes the lock only when it is free and
  // writes only when the stat info changed; the content it compares is
  // untouched, so the numbers below cannot move.
  const key = (() => { try { return realpathSync(root); } catch { return root; } })();
  const first = !__indexRefreshed.has(key);
  __indexRefreshed.add(key);
  const r = safeGit([...(first ? [] : ["--no-optional-locks"]), "status", "--porcelain=v2", "-z",
    "--branch", "--untracked-files=all"], { cwd: root, timeout: 5000, hot: true });
  if (r.status !== 0 || typeof r.stdout !== "string") {
    return /not a git repository/i.test(String(r.stderr ?? "")) ? "not-a-repo" : null;
  }
  let head: string | null = null, trackedChanged = false;
  const untrackedTop: string[] = [];
  const tok = r.stdout.split("\0");
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i]!;
    if (t === "") continue;
    if (t.startsWith("# branch.oid ")) { const o = t.slice(13); head = o === "(initial)" ? null : o; continue; }
    if (t.startsWith("#")) continue;
    const kind = t[0];
    if (kind === "1" || kind === "u") trackedChanged = true;
    else if (kind === "2") { trackedChanged = true; i++; }     // a rename's original path follows
    else if (kind === "?") untrackedTop.push(t.slice(2));
  }
  if (untrackedTop.length === 0) return { head, trackedChanged, untracked: [] };
  // ls-files prints paths relative to `root` and only below it; status prints
  // them from the repository's top. And ls-files (without -z) quotes any path
  // with a control character, a quote, a backslash or a non-ASCII byte, which
  // changes what countLines can read. Reproduce it only where that is exact.
  if (untrackedTop.some((p) => !/^[\x20-\x7e]+$/.test(p) || p.includes('"') || p.includes("\\"))) {
    return { head, trackedChanged, untracked: null };
  }
  const top = worktreeTop(root);
  if (top === null) return { head, trackedChanged, untracked: null };
  let real: string;
  try { real = realpathSync(root); } catch { return { head, trackedChanged, untracked: null }; }
  const prefix = real === top ? "" : real.startsWith(top + sep) ? real.slice(top.length + 1).split(sep).join("/") + "/" : null;
  if (prefix === null) return { head, trackedChanged, untracked: null };
  return {
    head, trackedChanged,
    untracked: untrackedTop.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)),
  };
}

/** The nearest directory at or above `root` holding `.git`, resolved; null when none. */
function worktreeTop(root: string): string | null {
  let dir: string;
  try { dir = realpathSync(root); } catch { return null; }
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Line count of a file, or null when it is binary or unreadable. */
/**
 * Lines in an untracked file, or null (binary, unreadable, not a regular
 * file in the root, or over 16 MiB). Seventh review (L2): the path is the
 * model's to shape under exec = "docker", and a plain readFileSync followed
 * a symlink -- to /dev/zero (the turn hung) or to a host file (its line
 * count reached the record). readRegular reads only a regular file whose
 * real path is in the root, opened non-blocking.
 */
function countLines(root: string, rel: string): number | null {
  try {
    const buf = readRegular([root], join(root, rel), { maxBytes: COUNT_LINES_MAX_BYTES });
    // Same heuristic git uses to call a file binary: a NUL in the first 8000 bytes.
    if (buf.subarray(0, 8000).includes(0)) return null;
    const text = buf.toString("utf-8");
    if (text === "") return 0;
    return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  } catch {
    return null;
  }
}

const COUNT_LINES_MAX_BYTES = 16 * 1024 * 1024;

export interface TurnCounters {
  /**
   * Compaction passes that ran between the previous turn and this one, and
   * which wrote each record: the summary role or the harness's own fallback.
   * Present only under `[context] summary_style = "structured"`.
   */
  compaction?: CompactionCounters;
  /**
   * What the turn did with skills: loaded (with context cost), opened,
   * named in its reasoning, proposed. Derived, never asked of the model
   * (skill_use.ts, CONTRACTS section 54). Absent when no skill was involved.
   */
  skills?: SkillCounters;
  /**
   * Governed memory (memory.ts, CONTRACTS section 58): entries indexed in the
   * prompt, entries the model opened, entries it proposed. Absent unless
   * `.gnomon/memory/` has entries or the turn read or proposed one.
   */
  memory?: MemoryCounters;
  /**
   * What actually changed in the worktree this turn — MEASURED, at the end,
   * from git. Never the model's account of it.
   *
   * An external review of a real gnomon audit run put this first: "claims about
   * the code are accurate and well-cited; claims about its own tree state are
   * asserted, not measured." Three of its four findings were that shape — the
   * harness reported "31 insertions / 4 deletions" for a diff that was 2,492
   * lines, reported a tsc error count it had not taken, and declared a CRLF
   * hazard handled while the whole lockfile sat rewritten in the tree.
   *
   * Every one of those is checkable in one git call, and the project's own
   * thesis is that a record should carry measurements rather than assertions.
   * It was not applying that to itself.
   */
  tree_delta?: TreeDelta;
  /**
   * file:line citations in the answer, checked against the tree. The other half
   * of the same review finding: a citation is what lets a reader follow the
   * argument to the code, so one that lands nowhere is a false statement in the
   * most confidence-inspiring format an answer has.
   */
  citations?: { checked: number; ok: number; broken: number; ambiguous: number };
  /** Successful write/edit tool calls. */
  writes: number;
  /** Bash calls observed to change the worktree — shell-mediated work that
   * `writes` cannot see. The pair separates "never wrote a file" from "wrote
   * through the shell", which are opposite diagnoses. */
  worktree_moves: number;
  /** Bash calls whose stamp could not be taken, so whether they changed the
   * worktree is unknown (tools.ts worktreeMoved). Counted in neither
   * `worktree_moves` nor the idle streak. Absent when there were none, so a
   * reader can tell "0 moves" from "0 moves that anyone could see". */
  worktree_unknown?: number;
  /** Anti-flailing nudges fired, and where the first one landed. */
  nudges: number;
  first_nudge_step?: number;
  /**
   * Three log-only stall detectors (stall_signals.ts): limit cycles, no
   * progress, novelty CUSUM. Per detector, episodes and the step of the first.
   * Nothing in the loop reads them back; they are measured so a stall-path
   * intervention can be judged on its trigger before it is allowed to act.
   * Absent on a record from a turn that never ran, and on older builds.
   */
  stall_signals?: StallSignalCounters;
  /**
   * The completion gate (`[verify] completion_gate`, completion_gate.ts):
   * hand-backs, checks, reviews, findings, outcome. Present only when a gate
   * is declared, so a record from a surface without one is unchanged.
   * docs/CONTRACTS.md §30.
   */
  completion_gate?: CompletionGateCounters;
  /**
   * The todo gate (`[turn] todo_gate = true`, sweep_knobs.ts): hand-backs,
   * open items, outcome. Present only when declared. docs/CONTRACTS.md §32.
   */
  todo_gate?: TodoGateCounters;
  /**
   * The finish gate (`[verify] finish_gate = "v2"`, finish_gate.ts):
   * hand-backs, tool calls after them, caveat hits, outcome. Present only
   * when declared. docs/CONTRACTS.md §33.
   */
  finish_gate?: FinishGateCounters;
  /**
   * Successful edits by the tier that matched, under tools.toml `edit`
   * `variant = "compat"`; zeros included on every turn of such a surface.
   * Absent otherwise. docs/CONTRACTS.md §32.
   */
  edit_match?: Record<EditMatchTier, number>;
  /**
   * Bash calls `[sandbox] allow_package_index` let reach a listed host under
   * `network = false`, and the hosts. On every turn of a surface that lists
   * hosts, zeros included; absent otherwise. docs/CONTRACTS.md §32.
   */
  package_index?: { admitted: number; hosts: string[] };
  /** Whether the final tool call of the turn changed anything. */
  final_step_was_write: boolean;
  /**
   * Replies that contained tool-call markup as prose rather than a tool call.
   *
   * A protocol mismatch between the model's chat template and the endpoint's
   * tool format, not a model failure — worth counting separately because the
   * fix is configuration (a different template or endpoint kind), not a better
   * prompt.
   */
  text_tool_calls?: number;
  /**
   * Replies the provider refused to complete (finish_reason "content_filter"
   * or stop_reason "refusal", no tool call). Only present when above zero, so
   * a turn the provider never refused records exactly what it did before.
   */
  provider_refusals?: number;
  /**
   * Replies that offered no usable tool call: every call malformed, markup in
   * place of a call, or a call the endpoint itself could not parse. Each one
   * that fell inside `[turn] max_consecutive_malformed` got a repair turn.
   */
  malformed_tool_calls?: number;
  /**
   * Model requests that reached the endpoint and came back with no usage
   * report: aborted by a clock or Esc, broken off mid-stream, or answered by a
   * server that does not report usage on a stream. Their tokens are in no
   * total, so when this is set `tokens_in`/`tokens_out` are a floor, not a
   * count. Absent when every request was metered.
   */
  unmetered_calls?: number;
  /**
   * Calls resent because the endpoint refused the declared output limit:
   * renamed, clamped to a stated maximum, or sent without one. Absent when
   * none were.
   */
  output_limit_adapted?: number;
  /**
   * Calls resent because the endpoint refused a system message after the
   * first, with gnomon's mid-turn messages sent as user messages instead; the
   * endpoint keeps getting them that way for the rest of the session, and the
   * turn record's `wire` says `steer_role: "user"`. Absent when none were.
   */
  steer_role_adapted?: number;
  /**
   * Remaining-time notes `gnomon task --deadline` added to the turn, one per
   * request that carried one (`[turn] deadline_notes`). Absent when none were.
   */
  deadline_notes?: number;
  /**
   * 1 when `[turn] deadline_note = "upfront"` stated the budget in the turn's
   * first request (long_task_profile.ts upfrontBudgetText). Absent otherwise.
   */
  deadline_upfront?: number;
  /**
   * Time notes that named outputs the task asks for and that did not exist
   * yet (`[turn] deliverable_first`, deliverable_first.ts). Absent when none were.
   */
  deliverable_first_notes?: number;
  /**
   * `[turn] continue_after_answer` under `--deadline` (checkpoint_grind.ts,
   * CONTRACTS §41): what became of the checkpoint. Absent when not declared.
   */
  checkpoint?: CheckpointCounters;
  /**
   * `[turn] max_reasoning_tokens_without_action` (think_cap.ts, CONTRACTS §52):
   * replies stopped this turn and the reasoning tokens each had reached.
   * Absent when the key is not declared.
   */
  think_cap?: ThinkCapCounters;
  /**
   * Streamed requests aborted because no token arrived within `[resilience]
   * first_token_timeout_ms`, and asked again under the retry budget. Absent
   * when none were.
   */
  first_token_stalls?: number;
  /**
   * Calls resent because the endpoint refused reasoning_content that gnomon
   * replayed by default (no `replay_reasoning` declared); replay stays off
   * for that endpoint for the rest of the session. Absent when none were.
   */
  replay_reasoning_refused?: number;
  /**
   * Calls resent because the endpoint refused the Anthropic prompt-cache
   * breakpoints (`cache_control`) by name; it gets none for the rest of the
   * process (prompt_cache.ts). Absent when none were.
   */
  prompt_cache_refused?: number;
  /**
   * Calls resent because the endpoint rejected multimodal image inputs
   * (HTTP 400/422); images are skipped for the rest of the process. Absent when none were.
   */
  vision_refused?: number;
  /**
   * Requests whose endpoint reported 0 cached prompt tokens although the
   * request only appended to the previous one, whose prompt was there to
   * reuse (mediators.ts prefixCacheMiss): a re-prefill, by the endpoint's own
   * count. Said once per turn on stderr. Absent when none were, and always
   * absent for an endpoint that reports no cache count.
   */
  prefix_cache_misses?: number;
  /**
   * Replies identical, word for word, to the answer an end-of-turn stage had
   * just handed back in a late system message: the hand-back changed
   * nothing, which is what a chat template that drops late system messages
   * looks like from the loop. Said once per turn on stderr. Absent when none
   * were.
   */
  handback_unheeded?: number;
  /**
   * Streamed replies lasting >= 1 s whose decode throughput fell below the
   * configured `[resilience] min_stream_tokens_per_sec` floor (default 8 tok/s).
   * Said once per turn on stderr. Absent when none were.
   */
  slow_streams?: number;
  /**
   * Calls `[approval] after_refusal` sent to a person: each named something a
   * call refused earlier in the turn had named, and would otherwise have run
   * unasked. Absent when none were, which is every turn of a surface that
   * does not declare it.
   */
  after_refusal_asks?: number;
  /**
   * Calls where thinking-only length truncation stepped `reasoning_effort` down
   * before retrying. Absent when zero.
   */
  reasoning_effort_stepdowns?: number;
  /** Per tool: calls made, refusals, apparatus failures. Separates "bash
   * failed 9 of 31 calls" from "bash succeeded 31/31 and the answer was still
   * wrong". */
  per_tool: Record<string, { calls: number; refusals: number; apparatus: number }>;
  /**
   * Observation masking this turn (`[context.mask_observations]`). Present on
   * every turn of a surface that declares it, zeros included, so "armed and
   * never fired" is distinguishable from "not declared"; absent otherwise.
   * `tokens_saved` is ESTIMATED context occupancy removed at the batches
   * (~4 characters per token), not tokens billed: a result masked at call 20
   * is not resent on every call after it, which is where the spend falls.
   */
  masking?: { batches: number; observations: number; tokens_saved: number };
  /**
   * The dropped-step digest this turn (`[context] digest = true`): trims that
   * wrote one, the steps they digested, and the characters written (~4 per
   * token). Present on every turn of a surface that declares it, zeros
   * included; absent otherwise. docs/CONTRACTS.md section 19.
   */
  digest?: { trims: number; steps: number; chars: number };
  /**
   * Cross-leg progress ledger updates emitted at compaction leg boundaries
   * under `[context] leg_ledger = true`. Absent unless updated.
   */
  leg_ledger_updates?: number;
  /** Single-turn cloud bursts routed on `queue_depth` when `queue_burst_max > 0`. */
  queue_bursts?: number;
  /**
   * The environment bootstrap, on the turn that ran it (the first of the
   * session; `[context] bootstrap`). `outcome` is a published enumeration
   * (context_hygiene.ts BOOTSTRAP_OUTCOMES). `bytes` is the command's output
   * before the cap, `tokens` the estimated size of the block every later call
   * carries. Absent on every other turn and on a surface without a bootstrap.
   */
  bootstrap?: {
    id: string;
    platform: string;
    outcome: BootstrapOutcome;
    exit?: number;
    bytes: number;
    tokens: number;
    truncated: boolean;
    worktree_changed?: boolean | null;
  };
  /**
   * Every model request the turn made, as gnomon built it: its estimate, the
   * replayed reasoning and the steering it carried, and the trim before it;
   * plus the window, the budget and the trims of the turn. What came back is
   * `volatile.model_calls`. See docs/CONTRACTS.md §29.
   */
  model_calls?: ModelCallsRecord;
}

/**
 * Tool calls a role may make in one turn when its surface does not say.
 *
 * Exported because it was invisible: a role with no `max_steps` key looked
 * unlimited — a session read roles.toml, concluded "plan has no step limit",
 * and then hit this number. A default nobody can see is a default nobody can
 * plan around, so /roles and /explain now show the effective value.
 */
export const DEFAULT_MAX_STEPS = LOOP_DEFAULTS.max_steps;

/**
 * How many checkpoints a turn may pass before the wall.
 *
 * `max_steps` was a wall, so a long task ended mid-sentence and the operator
 * had to notice and re-prompt. In a session left running for hours nobody is
 * watching to do that, so it is a checkpoint now: the harness compacts and
 * continues, up to `max_steps * [loop] legs` unless the role says otherwise.
 */
export const DEFAULT_LEGS = LOOP_DEFAULTS.legs;

// STALL_REPEATS, NUDGE_AFTER_IDLE and CONVERGE_REFIRE used to live here as
// module constants. They are `[loop] stall_repeats`, `nudge_after_idle` and
// `converge_refire` now, read per turn through resolveLoop, and the measurements
// that produced each number moved with them onto the ResolvedLoop fields in
// config.ts — which is where a reader deciding what to write in config.toml
// looks. They were the three the harness-research reconciliation named by name:
// "today 12 can become 40 without moving a byte of the manifest".
//
// These two did NOT move, and saying so is the point of this comment. They
// govern the A-B-A-B alternation test below and are still compiled in, still
// outside the surface hash. So `[loop]` declares ten of the loop's numbers, not
// all of them, and a surface that pins every key in it is still not pinning
// this pair.
/** Window and distinct-signature bound for detecting an A-B-A-B poll loop. */
const STALL_WINDOW = 8;
const STALL_DISTINCT = 2;

/** A comparable identity for a tool call, for stall detection. */
function callSignature(call: ToolCall): string {
  return `${call.name}:${JSON.stringify(call.args)}`;
}

/**
 * Shrink a turn's working context so a long turn cannot outgrow the window.
 *
 * Between turns `compactSession` folds history; nothing did that *inside* a
 * turn, and a turn that reads forty files accumulates forty tool results. On a
 * long autopilot run that is what overflows first.
 *
 * The instructions and the original request are kept whole — losing the task
 * halfway through a task is the one unrecoverable outcome. The oldest tool
 * traffic gives way, and what was dropped is stated rather than vanishing.
 *
 * Sizes are `messageTokens`: content, tool-call arguments and, when `opts` says
 * the target replays it, reasoning. Eviction is by UNIT, an assistant message
 * with every tool result that answers it (parallel calls included): a unit is
 * kept whole or dropped whole, so no request ever carries a tool result without
 * its call, or a call without its results. Survivors keep their original order,
 * the pinned request included. A second trim carries the first one's ledger
 * forward rather than erasing it.
 */
export function trimWorking(
  working: ChatMessage[],
  budgetTokens: number,
  opts: MessageTokenOptions = {},
  /** `[context] digest = true`: see DIGEST_LINE_CHARS. Absent: the outcome-only ledger, byte for byte. */
  digest = false
): { messages: ChatMessage[]; dropped: number; digest?: { steps: number; chars: number } } {
  const cost = (m: ChatMessage) => messageTokens(m, opts);
  const total = working.reduce((n, m) => n + cost(m), 0);
  if (total <= budgetTokens) return { messages: working, dropped: 0 };

  // Everything before the first user message is instruction, and the first
  // user message is the task. Both are kept whatever the budget.
  const firstUser = working.findIndex((m) => m.role === "user");
  const head = firstUser === -1 ? working.slice() : working.slice(0, firstUser + 1);

  // ...but "the first user message is the task" only holds on turn ONE.
  // buildMessages replays earlier turns as user/assistant pairs, so from turn 2
  // the first user message is a REQUEST FROM EARLIER IN THE CONVERSATION, and
  // the current one sits further down. Tool traffic then accumulates after it,
  // and newest-first eviction reaches the current request before it reaches
  // that traffic. Measured on a second-turn conversation with 40 tool results:
  // the trim kept "rename the widget" from turn one and dropped "delete the
  // obsolete migration" that the turn was actually running -- so the model
  // carried on against a stale request, which is exactly the "losing the task
  // halfway through" outcome this function's own comment calls unrecoverable.
  //
  // Pin the LAST user message too. It is the only message whose loss cannot be
  // compensated by anything else in the window. It stays where it was: older
  // exchanges before it are evicted like any other, but never moved behind it.
  const lastUser = working.map((m) => m.role).lastIndexOf("user");
  const pinnedIdx = lastUser > firstUser ? lastUser : -1;
  const pinned = pinnedIdx === -1 ? null : working[pinnedIdx]!;

  if (firstUser === -1) return { messages: working, dropped: 0 };

  // The tail, in order, as units. An earlier trim's ledger is not a unit: it is
  // read for what it carries and replaced.
  interface Unit {
    msgs: ChatMessage[];
    cost: number;
    orphan: boolean;
  }
  const units: Unit[] = [];
  let priorLedger: ParsedLedger | null = null;
  const priorDigests: ChatMessage[] = [];
  for (let i = firstUser + 1; i < working.length; i++) {
    const m = working[i]!;
    if (i === pinnedIdx) {
      units.push({ msgs: [m], cost: cost(m), orphan: false });
      continue;
    }
    if (digest && m.role === "system" && isTrimDigest(m)) {
      // Written once, kept verbatim: a later trim adds a message after it.
      priorDigests.push(m);
      continue;
    }
    if (m.role === "system" && isTrimLedger(m)) {
      priorLedger = parseTrimLedger(m.content);
      continue;
    }
    if (isLegLedger(m)) {
      continue;
    }
    if (m.role === "assistant") {
      const msgs = [m];
      let j = i + 1;
      while (j < working.length && j !== pinnedIdx && working[j]!.role === "tool") msgs.push(working[j++]!);
      units.push({ msgs, cost: msgs.reduce((n, x) => n + cost(x), 0), orphan: false });
      i = j - 1;
      continue;
    }
    // A tool result no assistant message in the tail answers, or anything else.
    units.push({ msgs: [m], cost: cost(m), orphan: m.role === "tool" });
  }

  const headCost = head.reduce((n, m) => n + cost(m), 0);
  const pinnedUnit = pinned ? units.find((u) => u.msgs[0] === pinned) : undefined;
  const evictable = units.filter((u) => u !== pinnedUnit);
  const keptUnits = new Set<Unit>(pinnedUnit ? [pinnedUnit] : []);
  let used = headCost + (pinnedUnit?.cost ?? 0);

  // Newest first: recent tool results are what the next call reasons from.
  for (let i = evictable.length - 1; i >= 0; i--) {
    const u = evictable[i]!;
    if (u.orphan) continue;
    if (used + u.cost > budgetTokens) break;
    used += u.cost;
    keptUnits.add(u);
  }

  const build = (): { messages: ChatMessage[]; dropped: number; digest?: { steps: number; chars: number } } | null => {
    const droppedMsgs: ChatMessage[] = [];
    const kept: ChatMessage[] = [];
    for (const u of units) {
      if (keptUnits.has(u)) kept.push(...u.msgs);
      else droppedMsgs.push(...u.msgs);
    }
    if (droppedMsgs.length === 0) return null;
    const steps = droppedMsgs.filter((m) => m.role === "tool").length || droppedMsgs.length;
    if (digest) {
      const d = droppedDigest(droppedMsgs, steps, priorDigests);
      return {
        messages: [...head, ...priorDigests, { role: "system", content: d.text }, ...kept],
        dropped: droppedMsgs.length,
        digest: { steps, chars: d.text.length },
      };
    }
    const ledger = droppedLedger(droppedMsgs, 40, priorLedger ?? undefined);
    const earlier = (priorLedger?.steps ?? 0) + steps;
    return {
      messages: [
        ...head,
        {
          role: "system",
          content:
            `[gnomon context] ${earlier} earlier step(s) in this turn were dropped ` +
            `to stay inside the context window. Their full output is gone, but ` +
            `what they were and how they ended is not:\n${ledger}\n` +
            `Do not repeat a step listed here to learn its outcome again — the ` +
            `outcome is above. Re-run one only if something it depends on has ` +
            `changed since.`,
        },
        ...kept,
      ],
      dropped: droppedMsgs.length,
    };
  };

  let out = build();
  if (!out) return { messages: working, dropped: 0 };
  // The ledger message costs tokens too: when it tips the result over, the
  // oldest survivor gives way (never the head or the pinned request).
  const oldestFirst = evictable.filter((u) => keptUnits.has(u));
  while (oldestFirst.length > 0 && out && out.messages.reduce((n, m) => n + cost(m), 0) > budgetTokens) {
    keptUnits.delete(oldestFirst.shift()!);
    out = build();
  }
  return out ?? { messages: working, dropped: 0 };
}

const DIGEST_PREFIX = "[gnomon context digest]";

/** A digest message an earlier trim wrote (droppedDigest). */
function isTrimDigest(m: ChatMessage): boolean {
  return m.role === "system" && m.content.startsWith(DIGEST_PREFIX);
}

/** Per-step cap of a digest line, in characters. */
export const DIGEST_LINE_CHARS = 160;
/** Cap of all digest messages together, in characters (~4k tokens at 4 chars a token). */
export const DIGEST_TOTAL_CHARS = 16_000;

/**
 * The facts a dropped tool result carries, for a digest line: its first
 * non-empty line, then up to three distinct `key: value` / `key=value` lines.
 * Strips `read`'s line-number (`N\t`) and hashline (`N:xx|`) prefixes so
 * `key: value` lines on lines 2..N are recognized and the 70-char clip is
 * spent on content rather than line numbers.
 * Pure: the same result gives the same text on every machine.
 */
export function resultFacts(content: string): string[] {
  // A result an earlier masking batch already replaced: its status and, under
  // cache_aware, the first line it kept are all that is left to digest.
  if (content.startsWith("[gnomon masked]")) {
    const status = /→ (.+?) · \d+ bytes/.exec(content)?.[1];
    const kept = /First line: ("(?:[^"\\]|\\.)*")$/.exec(content)?.[1];
    let first = "";
    try {
      first = kept ? (JSON.parse(kept) as string) : "";
    } catch {
      /* a stub is gnomon's own text; an unparsable tail adds nothing */
    }
    return [...(status ? [status] : []), ...(first ? [first.length > 70 ? `${first.slice(0, 70)}…` : first] : [])];
  }
  const { exit, lines } = resultLines(content);
  const clip = (l: string) => (l.length > 70 ? `${l.slice(0, 70)}…` : l);
  const facts: string[] = exit !== undefined ? [`exit ${exit}`] : [];
  const cleanLines = lines
    .map((l) => l.replace(/^(?:\d+\t|\d+:[0-9a-f]{2}\|)/, "").trim())
    .filter((l) => l !== "");
  if (cleanLines.length === 0) return facts;
  facts.push(clip(cleanLines[0]!));
  const kv = /^[A-Za-z_][\w.\-]{0,40}\s*[:=]\s*\S/;
  let more = 0;
  for (const l of cleanLines.slice(1)) {
    if (more >= 3) break;
    if (kv.test(l) && !facts.includes(clip(l))) {
      facts.push(clip(l));
      more++;
    }
  }
  return facts;
}

/**
 * The digest of the steps a trim just dropped (`[context] digest = true`): one
 * line per dropped tool call, at most DIGEST_LINE_CHARS each, and every digest
 * message of the turn together at most DIGEST_TOTAL_CHARS. It is written ONCE,
 * at the trim point, and never rewritten: a later trim leaves earlier digest
 * messages where they are and adds its own after them, so the prompt prefix
 * before the new message stays byte-stable for the provider's cache. When the
 * total is spent the OLDEST lines of the new message give way. No model call.
 */
export function droppedDigest(
  dropped: ChatMessage[],
  steps: number,
  prior: ChatMessage[] = []
): { text: string; lines: number } {
  const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
  for (const m of dropped) {
    if (m.role !== "assistant" || !Array.isArray(m.tool_calls)) continue;
    for (const c of m.tool_calls as {
      id?: string;
      name?: string;
      arguments?: unknown;
      function?: { name?: string; arguments?: unknown };
    }[]) {
      if (!c?.id) continue;
      calls.set(c.id, { name: c.function?.name ?? c.name ?? "", args: parseToolArgs(c.function?.arguments ?? c.arguments) });
    }
  }
  const lines: string[] = [];
  for (const m of dropped) {
    if (m.role !== "tool") continue;
    const call = m.tool_call_id ? calls.get(m.tool_call_id) : undefined;
    const name = call?.name || m.tool_name || "tool";
    const what = call ? describeCall({ name, args: call.args }) : "";
    const subject = what.length > 50 ? `${what.slice(0, 50)}…` : what;
    const head = `- ${name}${subject ? ` ${subject}` : ""} →`;
    let line = `${head} ${resultFacts(m.content).join("; ") || "(empty)"}`;
    if (line.length > DIGEST_LINE_CHARS) line = `${line.slice(0, DIGEST_LINE_CHARS - 1)}…`;
    lines.push(line);
  }
  const intro = `${DIGEST_PREFIX} ${steps} earlier step(s) in this turn were dropped to stay inside the context window. Their output is gone; what each one showed is below (first line and key: value lines), oldest first:\n`;
  const outro = `\nDo not repeat a step listed here to learn its outcome again; re-run one only if something it depends on has changed.`;
  const spent = prior.reduce((n, m) => n + m.content.length, 0);
  let room = Math.max(0, DIGEST_TOTAL_CHARS - spent - intro.length - outro.length - 40);
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.length + 1 > room) break;
    room -= lines[i]!.length + 1;
    kept.unshift(lines[i]!);
  }
  const cut = lines.length - kept.length;
  const body = (cut > 0 ? [`- … ${cut} older line(s) not shown`, ...kept] : kept).join("\n") || "- (no tool calls among them)";
  return { text: intro + body + outro, lines: kept.length };
}

/** The ledger message a trim inserts, as opposed to any other `[gnomon context]` notice. */
function isTrimLedger(m: ChatMessage): boolean {
  return m.role === "system" && m.content.startsWith("[gnomon context]") && m.content.includes("earlier step(s) in this turn were dropped");
}

/** What an earlier trim's ledger said: how many steps, and its lines. */
export interface ParsedLedger {
  steps: number;
  /** Lines before the repeat-collapsing, oldest first */
  entries: { text: string; n: number }[];
  /** Lines the earlier trim itself cut for length */
  cut: number;
}

function parseTrimLedger(content: string): ParsedLedger {
  const steps = Number(/^\[gnomon context\] (\d+) earlier step/.exec(content)?.[1] ?? 0);
  const start = content.indexOf("is not:\n");
  const end = content.lastIndexOf("\nDo not repeat a step");
  const body = start === -1 ? "" : content.slice(start + "is not:\n".length, end === -1 ? undefined : end);
  const entries: { text: string; n: number }[] = [];
  let cut = 0;
  for (const raw of body.split("\n")) {
    if (!raw.startsWith("- ")) continue;
    const gone = /^- … (\d+) older line\(s\) not shown$/.exec(raw);
    if (gone) {
      cut += Number(gone[1]);
      continue;
    }
    const rep = /^(.*?)(?: ×(\d+))?$/.exec(raw)!;
    entries.push({ text: rep[1]!, n: Number(rep[2] ?? 1) });
  }
  return { steps, entries, cut };
}

/**
 * One line per dropped tool call: what ran and how it ended.
 *
 * The trim used to replace dropped steps with "if you need one again, gather it
 * again", and the model did exactly that. Measured on a 2026-09-29 interactive
 * session: after two trims it re-ran `pnpm run verify` twelve times, each time
 * because the previous run's exit status had been dropped with its output. The
 * outcome costs one line; the output is what the window cannot hold.
 *
 * `prior` is an earlier trim's ledger: its lines come first, so a second trim
 * does not forget what the first one recorded.
 */
export function droppedLedger(dropped: ChatMessage[], maxLines = 40, prior?: ParsedLedger): string {
  const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
  for (const m of dropped) {
    if (m.role !== "assistant" || !Array.isArray(m.tool_calls)) continue;
    for (const c of m.tool_calls as {
      id?: string;
      name?: string;
      arguments?: unknown;
      function?: { name?: string; arguments?: unknown };
    }[]) {
      if (!c?.id) continue;
      calls.set(c.id, {
        name: c.function?.name ?? c.name ?? "",
        args: parseToolArgs(c.function?.arguments ?? c.arguments),
      });
    }
  }
  const lines: { text: string; n: number }[] = [];
  const add = (text: string, n = 1) => {
    const prev = lines[lines.length - 1];
    if (prev && prev.text === text) prev.n += n;
    else lines.push({ text, n });
  };
  for (const e of prior?.entries ?? []) add(e.text, e.n);
  for (const m of dropped) {
    if (m.role !== "tool") continue;
    const call = m.tool_call_id ? calls.get(m.tool_call_id) : undefined;
    const name = call?.name || m.tool_name || "tool";
    const what = call ? describeCall({ name, args: call.args }) : "";
    const first = (m.content.split("\n", 1)[0] ?? "").trim();
    // bash leads with its exit status; every other tool leads with content,
    // which is only worth a line when it is the reason the call failed.
    const how =
      name === "bash" || /^(Refused|Error|Could not|Cancelled|Command timed out)/.test(first)
        ? first.slice(0, 100)
        : "ok";
    add(`- ${name}${what ? ` ${what}` : ""} → ${how}`);
  }
  if (lines.length === 0 && !prior?.cut) return "- (no tool calls among them)";
  const rendered = lines.map((l) => (l.n > 1 ? `${l.text} ×${l.n}` : l.text));
  const cut = rendered.length - maxLines + (prior?.cut ?? 0);
  const shown = rendered.length > maxLines ? rendered.slice(rendered.length - maxLines) : rendered;
  return (cut > 0 ? [`- … ${cut} older line(s) not shown`, ...shown] : shown).join("\n");
}

/** Severity order, so the worst outcome in a turn is the one reported. */
function worse(a: number, b: number): number {
  const rank = (c: number) =>
    mapBucket(c) === "apparatus_failure" ? 2 : mapBucket(c) === "refusal" ? 1 : 0;
  return rank(b) > rank(a) ? b : a;
}

/**
 * Settle a turn's reported code from its accumulated code and the code of the
 * step that actually ended it.
 *
 * apparatus_failure means the apparatus — model transport, container, the
 * harness itself — failed the turn, not that the agent did badly. worse() is
 * monotonic across a turn, so a single mid-turn transient the model recovered
 * from — a bash command that hit its own deadline (TOOL_FAILED), a retried 5xx
 * or timeout — would otherwise stamp the whole turn apparatus_failure even
 * though it went on to write an answer and conclude cleanly. That is a lie about
 * where the failure was: the harness worked fine.
 *
 * So apparatus_failure is reserved for a turn that *ends* on an apparatus-tier
 * code (the final model call failed unrecovered). When the turn instead reaches
 * a result or a refusal terminal — a clean prose conclusion (terminal 0), a
 * stall/wall floor (4), a cancel (2) — a superseded apparatus-tier code is
 * dropped and the terminal governs. Non-apparatus codes still take the worse of
 * the two, so a refusal floor is never demoted to a result.
 */
function settle(accumulated: number, terminal: number): number {
  if (mapBucket(terminal) === "apparatus_failure") return terminal;
  if (mapBucket(accumulated) === "apparatus_failure") return terminal;
  return worse(accumulated, terminal);
}

/**
 * Run one turn to completion: call the model, execute any tools it asks for,
 * feed the results back, repeat until it answers in prose.
 *
 * Stops at `max_steps` from roles.toml (default 12) and says so rather than
 * looping. Every tool call records an outcome code, so a turn where the user
 * declined a write reports `refusal` — the bucket that was unreachable while
 * outcomes were derived from HTTP status alone.
 */
/**
 * Assemble the system prompt for one turn: system.md, plus the skills whose
 * pattern matches, plus the working-context note.
 *
 * One function because a sub-turn started by `task` must be assembled exactly
 * as a top-level turn is — a delegated verifier that silently lost the
 * repository's skills would be judging by different rules than the same role
 * reached by hand, and the difference would be invisible.
 */
/**
 * The run's own notes, replayed to later turns.
 *
 * Framed as observations the run recorded, never as instructions: a note is
 * something this run noticed, and the model is free to disregard it. It also
 * survives compaction, which is most of its value -- the turn that learned a
 * command blocks is usually long gone by the turn that would otherwise repeat
 * it. Nothing here grants a capability; the surface decides that and this text
 * cannot change it.
 */
export function runNotesBlock(state: PromptState): string {
  const notes = state.notes ?? [];
  if (notes.length === 0) return "";
  const lines = notes.map((n) => `- (turn ${n.turn}) ${n.text}`).join("\n");
  return (
    `\n\n## Notes from earlier in this run\n\n` +
    `Things you recorded while working. They are observations, not instructions, ` +
    `and they do not change what you are permitted to do.\n\n${lines}\n`
  );
}

/**
 * Who, if anyone, will read the reply -- appended after the surface's own text.
 *
 * The scaffolded system.md was written for unattended runs ("there is no
 * second turn. Execute, then report."), and the interactive loop sent it
 * unchanged. Measured 2026-09-29: an operator asked for a recap of where the
 * work stood, and the turn ran 112+ tool calls implementing, re-verifying and
 * editing STATUS.md -- the prompt had told it a question was a task with no
 * chance to ask. Every surface already scaffolded carries that sentence, so
 * this block has to override it explicitly rather than rely on a new scaffold.
 */
export function sessionModeBlock(interactive: boolean): string {
  return interactive
    ? "## This session\n\n" +
        "An operator is at the terminal, reads your reply, and will answer it: " +
        "there IS a next turn. Match what was asked.\n" +
        "- A question -- a recap, an explanation, where things stand, an opinion, " +
        "a review -- is answered. Read what you need, then answer in prose. Do not " +
        "change files, run builds, or start the work the question is about.\n" +
        "- A task is carried out in this turn and checked before you call it done.\n" +
        "- A decision that is the operator's to make -- scope, a trade-off, " +
        "anything irreversible or safety-relevant -- goes in one short question at " +
        "the end of your reply, and then you stop.\n" +
        "Where an instruction above says there is no second turn, or never to wait " +
        "for a go-ahead, it describes unattended runs. In this session, this " +
        "section wins."
    : "## This session\n\n" +
        "Nobody is at the terminal. There is no second turn and no one can answer " +
        "a question: carry the task out, check it, then report.";
}

/**
 * A machine fact the model otherwise guesses wrong: which OS the shell is on.
 *
 * Deliberately outside the surface (like the credential store and the shell
 * path): the same checkout on Windows and Linux has the same hash and the same
 * behaviour rules, but `apt`, `/tmp` and `python3` are Linux-isms a model on a
 * Git Bash host writes by default and then spends calls discovering. Empty on
 * every other platform, so a Linux or macOS prompt is unchanged.
 */
export function platformBlock(platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return "";
  return (
    "\n\n## This machine\n\n" +
    "Windows. The `bash` tool runs Git Bash (MSYS2): POSIX commands, pipes and " +
    "forward-slash paths work, and `/c/Users/x` is `C:\\Users\\x`. There is no " +
    "apt, sudo or systemd. `python3` may be missing -- try `python` or `py`. Use " +
    "`$TEMP`, not /tmp. Windows tools are callable from it (`powershell -NoProfile " +
    "-Command ...`, `cmd //c ...`). Files may have CRLF line endings; `read` shows " +
    "them without the \\r and `edit` matches either."
  );
}

export function buildSystemPrompt(
  state: PromptState,
  role: string,
  input: string,
  /** A sub-turn answers its parent, never a person. */
  opts: { delegated?: boolean } = {}
): string {
  const all = loadSkills(state.config);
  const active = selectSkills(all, role, input);
  // Everything this role may use that did not fire this turn, listed by name
  // and path only. Derived from the surface and the role, so it is the same on
  // every machine with the same checkout.
  const chosen = new Set(active.map((s) => s.id));
  const dormant = roleSkills(all, role).filter((s) => !chosen.has(s.id));
  // `[turn] prompt_profile` (long_task_profile.ts): "default" is system.md as
  // written and no block, so a surface that declares nothing builds the
  // prompt it always did.
  const profile = resolvePromptProfile(state.config);
  return withWorkingContext(
    applySkills(
      applyPromptProfile(state.config.system.content ?? "", profile).text,
      active,
      dormant,
      `${basename(state.config.gnomonDir)}/${SKILLS_DIR}`,
      inlineMaxTokens(state.config)
    ) + runNotesBlock(state) +
      // "" without `.gnomon/memory/` entries, so a surface that has none builds
      // the prompt it always did (memory.ts).
      memoryIndexBlock(loadMemory(state.config), `${basename(state.config.gnomonDir)}/${MEMORY_DIR}`),
    { sandbox: resolveSandboxLevel(state.config) }
  ) + platformBlock() + `\n\n${sessionModeBlock(state.interactive === true && !opts.delegated)}` +
    promptProfileBlock(profile) +
    // Last, and only once a bootstrap has run: "" otherwise, so a surface
    // without one builds the prompt it always did. Appended rather than
    // placed, so the turn that runs the bootstrap can extend the prompt it
    // already built by exactly this text.
    (state.bootstrap?.block ?? "");
}

/**
 * One route target's resolved defaults, for `session_start.resolved`: where
 * it is by the one locality rule, whether its reasoning is replayed, and the
 * channel its steering goes out on -- each with the reason. The defaults
 * these settle (CONTRACTS §39) depend on where the endpoint is, so the trail says, per
 * session, what each one resolved to rather than leave a reader to re-derive
 * it from the surface and the build.
 */
export interface ResolvedTargetRecord {
  endpoint?: string;
  model: string;
  /** Present only when `[roles.<r>] adapter` routes to a LoRA on an OpenAI-compatible backend (CONTRACTS §65). */
  adapter?: string;
  base_model?: string;
  adapter_sha256?: string;
  /** endpointLocality's loopback or private */
  local: boolean;
  /** `on` from the first request; `on_reasoning` from the request after the first tool call answered with reasoning; `off` */
  replay: "on" | "on_reasoning" | "off";
  /** `declared`; `default` (gnomon's rule, remote); `local_lane` (off by default on a local lane); `ollama_route` (Ollama's /api/chat: its `thinking` is read and shown, never sent back) */
  replay_source: "declared" | "default" | "local_lane" | "ollama_route";
  steer_role: "system" | "user";
  steer_role_source: "declared" | "default";
}

export function resolvedTargetRecord(config: GnomonConfig, t: RouteTarget): ResolvedTargetRecord {
  let declared: EndpointConfig | undefined;
  try {
    declared = t.endpoint ? resolveEndpoint(config, t.endpoint) : undefined;
  } catch {
    declared = undefined;
  }
  const steer = steerRoleOf(declared);
  const replayDeclared = typeof declared?.replay_reasoning === "boolean";
  return {
    ...(t.endpoint ? { endpoint: t.endpoint } : {}),
    model: t.model,
    ...(t.adapter ? { adapter: t.adapter } : {}),
    ...(t.baseModel ? { base_model: t.baseModel } : {}),
    ...(t.adapterSha256 ? { adapter_sha256: t.adapterSha256 } : {}),
    local: isLocalEndpoint(t.url),
    replay: t.replayReasoning ? "on" : t.replayReasoningAuto ? "on_reasoning" : "off",
    replay_source: t.replayReasoning
      ? (t.replayReasoningSource ?? "declared")
      : t.replayReasoningAuto
        ? "default"
        : (t.kind ?? "ollama") === "ollama"
          ? "ollama_route"
          : replayDeclared
            ? "declared"
            : "local_lane",
    steer_role: steer.role,
    steer_role_source: steer.source,
  };
}

/**
 * `session_start.resolved`: per role, the target's and the fallback's
 * resolved defaults, and the prompt profile when one other than the default
 * is declared (with how many scaffold sentences it dropped). A role whose
 * route cannot be resolved is left out; the turn that uses it says why.
 */
export function resolvedSessionRecord(config: GnomonConfig, roles: string[]): Record<string, unknown> {
  const routes: Record<string, { target: ResolvedTargetRecord; fallback?: ResolvedTargetRecord }> = {};
  for (const role of roles) {
    try {
      const r = routeRole(config, role);
      routes[role] = {
        target: resolvedTargetRecord(config, r.target),
        ...(r.fallback ? { fallback: resolvedTargetRecord(config, r.fallback) } : {}),
      };
    } catch {
      // Unroutable: reported where it is used.
    }
  }
  const profile = resolvePromptProfile(config);
  const sandboxProfile = sandboxProfileRecord(config);
  return {
    routes,
    ...(profile !== "default"
      ? { prompt_profile: { name: profile, dropped: applyPromptProfile(config.system.content ?? "", profile).dropped } }
      : {}),
    // `[sandbox] profile = "container"`: which protections it relaxed and
    // which it kept. Absent under "default".
    ...(sandboxProfile ? { sandbox_profile: sandboxProfile } : {}),
    // `[turn] max_reasoning_tokens_without_action` (think_cap.ts, CONTRACTS §52).
    // Absent unless declared.
    ...(thinkCapRecord(config) ? { think_cap: thinkCapRecord(config) } : {}),
    // `[governance] secrets_in_root = "allow"` taken with a declared secret in an exec = "os" root (issue #227).
    ...(secretsInRootRecord(config) ? { secrets_in_root: secretsInRootRecord(config) } : {}),
  };
}

/** A turn's model-free outcome, as the shadow's `turn_end` record carries it. */
export function shadowOutcome(r: TurnResult, t0: number): ShadowTurnEnd {
  return {
    stop_reason: r.stop_reason,
    code: r.code,
    bucket: mapBucket(r.code),
    verify: r.verify,
    tool_steps: r.toolSteps,
    tokens: (r.usage?.input ?? 0) + (r.usage?.output ?? 0),
    duration_ms: Date.now() - t0,
  };
}

/** Where a shadowed turn starts: who runs it, on which declared route. */
export function shadowTurnInfo(
  sessionId: string,
  label: string,
  role: string,
  route: ReturnType<typeof routeRole>,
  t0: number = Date.now()
): ShadowTurnInfo {
  return { sessionId, label, role, model: route.target.model, endpointUrl: route.target.url, t0 };
}

/**
 * Run one agentic turn. Under bash `soft_timeout = "handle"` (soft_shell.ts)
 * every job the turn left running is killed here, whichever way it ended --
 * an answer, a stall, a refusal, an Esc, a throw -- before the caller goes on
 * to anything else. The ordinary endings stop them earlier, before the turn's
 * own measurement of the tree (agenticTurn).
 */
export async function runAgenticTurn(
  state: PromptState,
  role: string,
  route: ReturnType<typeof routeRole>,
  messages: ChatMessage[],
  deps: TurnDeps,
  depth: number = 0,
  parentLedger?: CallLedger,
  sub?: { readOnly?: boolean }
): Promise<TurnResult> {
  const held: { jobs?: JobTable; skills?: SkillUse; memory?: MemoryUse } = {};
  try {
    const result = await agenticTurn(state, role, route, messages, deps, depth, parentLedger, sub, held);
    // The turn's skill activity, on its counters and, for a turn a person
    // asked for, as a closing trace line. A delegated sub-turn's is carried to
    // its parent by the `↲` line (delegate.run) instead of a line of its own.
    const used = held.skills?.counters();
    if (used) {
      result.counters.skills = used;
      if (depth === 0 && deps.ui.cot !== "off") {
        deps.say(fitRow(paint(deps.ui, "magenta", "  ◆ ") + paint(deps.ui, "gray", skillsUsedText(used)), terminalWidth()));
      }
    }
    const mem = held.memory?.counters();
    if (mem) result.counters.memory = mem;
    return result;
  } finally {
    await held.jobs?.closeAll("turn_end");
  }
}

async function agenticTurn(
  state: PromptState,
  /** The role THIS turn runs as — a `/plan …` prefix differs from the
   *  session role, and it selects both the tool list and max_steps. */
  role: string,
  route: ReturnType<typeof routeRole>,
  messages: ChatMessage[],
  deps: TurnDeps,
  /** 0 for a turn a person asked for; 1 for one the `task` tool delegated. */
  depth: number = 0,
  /** A delegated sub-turn records its requests in its parent's record. */
  parentLedger?: CallLedger,
  /**
   * `readOnly`: the completion gate's reviewer. Offered only the tools that
   * cannot change the worktree (completion_gate.ts reviewerToolNames), and
   * the declared [verify] check is not run for it.
   */
  sub?: { readOnly?: boolean },
  /** Where this turn's job table is left for runAgenticTurn to close. */
  held: { jobs?: JobTable; skills?: SkillUse; memory?: MemoryUse } = {}
): Promise<TurnResult> {
  const config = state.config;
  // What this turn does with skills, derived from what the loop already sees.
  // The input is the last user message, which is what selectSkills matched on.
  const skillUse = (held.skills = (() => {
    const input = [...messages].reverse().find((m) => m.role === "user")?.content;
    const fired = selectSkills(loadSkills(config), role, typeof input === "string" ? input : "");
    const limit = inlineMaxTokens(config);
    return new SkillUse(
      fired.map((sk) => ({ id: sk.id, tokens: skillTokens(sk, limit) })),
      fired,
      fired
        .filter((sk) => isStubbed(sk, limit))
        .map((sk) => ({ id: sk.id, saved: estimateTokens(skillBlock(sk)) - skillTokens(sk, limit) }))
    );
  })());
  const memoryUse = (held.memory = new MemoryUse(loadMemory(config).length));
  // `gnomon task --deadline`'s stopping clock, when the caller set one. A
  // deadline with only `total_ms` and `started_at` is read by the
  // completion gate and stops nothing.
  const stopClock: Required<TurnDeadline> | undefined =
    deps.deadline?.stopAt !== undefined ? (deps.deadline as Required<TurnDeadline>) : undefined;

  // ---------------------------------------------------------------------
  // The fold.
  //
  // A recon run — read, grep, read, grep, forty times — is a rhythm you stop
  // reading, and once you stop reading it you also stop seeing the one line
  // that mattered. So a run of steps that SUCCEEDED and CHANGED NOTHING
  // collapses into a single line, and anything else breaks the run and prints
  // in full: a failure, a refusal, a write, surface drift, or a call the human
  // is being asked about one at a time.
  //
  // "Changed nothing" is read off `worktree_changed`, which the bash tool
  // stamps by hashing the tree before and after. It is NOT inferred from the
  // command text — this repository rejected that approach explicitly, and a
  // fold that guessed wrong would hide the one step that edited a file.
  //
  // Every line the turn prints goes through `say` below, which flushes first.
  // That makes ordering a property of the code rather than of remembering to
  // flush at each of two dozen call sites.
  const pendingFold: FoldStep[] = [];
  // Two folded steps save one line and cost the detail of both.
  const FOLD_MIN = 3;
  const emitStep = (st: FoldStep): void => {
    const columns = terminalWidth();
    deps.say(stepCallRow(deps.ui, st.tool, st.describe, columns));
    deps.say(stepResultRow(deps.ui, st, columns));
  };
  const flushFold = (): void => {
    if (pendingFold.length === 0) return;
    const steps_ = pendingFold.splice(0, pendingFold.length);
    if (steps_.length < FOLD_MIN) {
      for (const st of steps_) emitStep(st);
      return;
    }
    state.lastFold = steps_;
    const counts = new Map<string, number>();
    for (const st of steps_) counts.set(st.tool, (counts.get(st.tool) ?? 0) + 1);
    const byTool = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t, n]) => (n > 1 ? `${t} ×${n}` : t))
      .join(", ");
    // Only paths the ARGS declared. `bash` declares none, so an all-bash run
    // names none rather than having its command text mined for something that
    // looks like one.
    const paths = [...new Set(steps_.map((st) => st.path).filter(Boolean))] as string[];
    const shown = paths.slice(0, 3).join(", ") + (paths.length > 3 ? `, +${paths.length - 3}` : "");
    deps.say(
      paint(deps.ui, "cyan", `  ${glyphsOf(deps.ui).tool} ${steps_.length} steps folded`) +
        paint(deps.ui, "gray", ` · ${byTool}${paths.length ? ` · ${shown}` : ""} · nothing changed`) +
        paint(deps.ui, "gray", `  /expand`)
    );
    // With no declared path there is nothing above saying what the run was
    // about, so name where it started. Verbatim and truncated, never summarised.
    if (paths.length === 0) {
      deps.say(paint(deps.ui, "gray", `      from  ${steps_[0].describe}`));
    }
  };
  /** Every transcript line in this turn. Flushes the fold so order holds. */
  const say = (line: string): void => {
    flushFold();
    deps.say(line);
  };
  /** Reasoning as the trace shows it: `✻`, muted, at /think's verbosity. */
  const sayReasoning = (text: string, uses: string[] = []): void => {
    keepThink(state, "reasoning", text);
    // `·uses <skill>`: which loaded skill this reasoning names. Appended to the
    // first row, which is clipped to leave room for it.
    const tag = uses.length > 0 ? `  ·uses ${uses.join(", ")}` : "";
    traceLines(text, deps.ui.think, Math.max(20, terminalWidth() - tag.length), {
      reserve: 6 + (deps.gutter ?? 0),
      hint: takeThinkHint(),
    }).forEach((line, i) =>
      say(paint(deps.ui, "gray", `  ${i === 0 ? glyphsOf(deps.ui).think : " "} ${line}`) + (i === 0 && tag ? paint(deps.ui, "magenta", tag) : ""))
    );
  };
  // The "how to see more" hint names two commands; once a turn is enough.
  let thinkHintShown = false;
  const takeThinkHint = (): boolean => {
    if (thinkHintShown) return false;
    thinkHintShown = true;
    return true;
  };
  // `/expand think` is about the last top-level turn; a delegated one adds to it.
  if (depth === 0) state.lastThink = [];

  /**
   * Announce a degradation on a channel nobody can silence.
   *
   * `say` is the transcript, and in `runTask` it is `options.verbose`-gated --
   * which `gnomon task --json` turns off. The degradation contract requires
   * ANNOUNCED and RECORDED; on the scripted path the announce half was going to
   * a channel the flag closed. Defaults to `say`, so the interactive loop is
   * byte-identical.
   */
  const warn = (line: string): void => {
    if (deps.warn) deps.warn(line);
    else say(line);
  };

  // `max_context_tokens = "auto"`: the endpoint's window, asked once per
  // process and cached, so a caller that settled the route already (runTask,
  // runSessionTurn, the session start) costs nothing here. Sub-turns and chain
  // stages build their own routes and are settled by this line.
  route = await settleContextWindows(config, route, {
    ui: deps.ui,
    say,
    warn,
    audit: deps.audit,
    estimate: () => messagesTokens(messages),
  });

  // The loop's own numbers, from the surface rather than from this file. Read
  // once per turn so a `[loop]` block is hashed into the record that describes
  // the turn it governed, exactly as [resilience] and [context] already are.
  const loop = resolveLoop(config);
  const toolSet = buildToolSet(config, role, state.mcp?.tools() ?? []);
  // A sub-turn is offered no `task`, so delegation cannot nest. Enforced here
  // rather than only in the tool, so the schema the model sees is the truth
  // about what it can call.
  if (depth > 0) {
    toolSet.schemas = toolSet.schemas.filter((t) => t.function.name !== "task");
  }
  // The completion reviewer: whatever its role declares, nothing that can
  // write is offered. Enforced on the schema, so an un-offered call is
  // refused as malformed rather than run.
  if (sub?.readOnly) {
    const keep = new Set(
      reviewerToolNames(
        toolSet.schemas.map((t) => t.function.name),
        config.roles[role]?.bash_allow
      )
    );
    toolSet.schemas = toolSet.schemas.filter((t) => keep.has(t.function.name));
  }
  const offered = new Set(toolSet.schemas.map((t) => t.function.name));
  // #274: a role that explicitly lists tools in roles.toml but ends up with
  // none (missing tools.toml or every listed tool undeclared/disabled) used
  // to run silently without tools, making models emit raw `<tool_call>` markup.
  const declaredRoleTools = config.roles[role]?.tools;
  if (offered.size === 0 && Array.isArray(declaredRoleTools) && declaredRoleTools.length > 0 && !sub?.readOnly) {
    warn(
      `  [gnomon] role "${role}" lists tools (${declaredRoleTools.join(", ")}) in roles.toml, ` +
        `but none are declared/enabled in tools.toml — this role is offered no tools.`
    );
  }
  // bash soft_timeout = "handle" (soft_shell.ts, CONTRACTS.md §34): a
  // command past the timeout becomes a job of this turn's, when `job` is
  // offered to wait on it (the completion reviewer is offered none). Absent,
  // nothing below reads it.
  const jobs =
    resolveSoftTimeout(config) === "handle" && offered.has(JOB_TOOL)
      ? (held.jobs = new JobTable({
          signal: deps.signal,
          record: (r) =>
            deps.audit?.write("job", {
              ...r,
              role,
              ...(r.command !== undefined ? { command: deps.audit.action(r.command) } : {}),
            }),
        }))
      : undefined;
  // The definitions this turn offers, hashed for the turn record's `wire`
  // (tools_hash.ts). Read, never changed: what goes out is toolSet.schemas.
  const offeredHash = toolsHash(toolSet.schemas);

  const policy = config.policy ?? {};
  // One resolver each, shared with `gnomon guard`, so another harness's call
  // is gated by the same reading of the surface this loop makes.
  const gate: ApprovalGate = resolveApprovalGate(config);
  // The sandbox as the session started it, tightened by any reload since and
  // never loosened (sandbox_pin.ts): policy.toml and roles.toml are inside the
  // root a contained bash can write.
  const pinned = applySandboxPin((state.sandboxPin ??= pinSandbox(config)), config, role);
  const sandbox: SandboxLevel = state.sandbox ?? pinned.level;

  // Session grant wins over the declared default; the surface is unchanged.
  // `[sandbox] profile = "container"` (sandbox_profile.ts, pinned at the
  // start): the network follows the container, so the filter is off.
  const declaredNetwork = pinned.container ? true : pinned.network;
  const network = state.network ?? declaredNetwork;
  const packageIndex = resolvePackageIndex(config);
  const editVariant = resolveEditMode(config);

  // The shadow is told about each tool call after it has run. A delegated
  // sub-turn is part of its parent's call and is not scored on its own.
  const shadow = depth === 0 ? deps.shadow : undefined;
  // The first approval asked during the current call: what the operator (or
  // the flag, or the default) answered. Only the first, because a `task` call
  // asks for the delegation and then its sub-turn asks for its own calls.
  let callApproval: { summary: string; approved: boolean } | undefined;
  const approve: Approver = shadow
    ? async (req) => {
        const ok = await deps.approve(req);
        callApproval ??= { summary: req.summary, approved: ok };
        return ok;
      }
    : deps.approve;
  // `[approval] after_refusal = "ask"`: a call that reaches for what was just
  // refused goes to a person (after_refusal.ts). Off unless declared, and then
  // nothing below reads it.
  const afterRefusal = new AfterRefusalWindow(resolveAfterRefusal(config));
  const browserPolicy = resolveBrowserPolicy(config);
  const computerUsePolicy = resolveComputerUsePolicy(config);
  const browserState = browserPolicy || computerUsePolicy ? createBrowserTurnState() : undefined;
  const taintState = browserPolicy || computerUsePolicy ? createTaintTurnState() : undefined;
  const turnSurfaceHash =
    browserPolicy || computerUsePolicy
      ? (() => {
          try {
            return recomputeManifest(config.gnomonDir).surface_hash;
          } catch {
            return "unknown";
          }
        })()
      : undefined;

  const ctx: ToolContext = {
    audit: deps.audit,
    config,
    agentSession: state.sessionId ?? `pid-${process.pid}`,
    bashAllow: config.roles[role]?.bash_allow,
    bashDeny: config.roles[role]?.bash_deny,
    writeAllow: config.roles[role]?.write_allow,
    // `[governance]` levels (governance.ts). Absent unless declared, so an
    // undeclared surface builds the context it always did.
    // The `secrets` / `ci` path lists come with it, and only with it.
    ...((governance) => {
      if (!governance) return {};
      const protectedPaths = resolveProtectedPaths(config, governance);
      return protectedPaths ? { governance, protectedPaths } : { governance };
    })(resolveLevels(config, role)),
    root: workRootOf(config),
    sandbox,
    // Declared in policy.toml, hashed with the surface. A grant that does not
    // move the surface hash would be a grant nobody could audit.
    // The container profile adds the system temp directories, the scratch
    // #171's outside_root already lets bash write (sandbox_profile.ts).
    extraRoots: pinned.container
      ? [...pinned.extraRoots, ...scratchDirs().filter((d) => !pinned.extraRoots.includes(d))]
      : pinned.extraRoots,
    ...(pinned.container ? { containerNative: true } : {}),
    taskAllow: config.roles[role]?.task_allow,
    // Where bash runs. "off" by default, so nothing moves unless a surface
    // asks for it -- and, once the session has started, only ever tighter.
    exec: pinned.exec,
    gate,
    approve,
    timeoutMs: toolTimeoutMs(config),
    // `--deadline`: a bash command's timeout is clamped to the time left
    // before the stop, less the margin again, so the model is handed the
    // command's partial output with a margin left to act on it.
    ...(stopClock ? { deadlineAt: stopClock.stopAt - stopClock.marginMs } : {}),
    maxOutputBytes: resolveMaxToolOutputBytes(config),
    // `max_lines` on the bash and read declarations (CX3, opt-in). Absent
    // unless declared, so a surface that declares neither builds the same
    // context as before.
    ...((maxLines) => (maxLines ? { maxLines } : {}))(resolveMaxLines(config)),
    // Created once per session and memoised, so file numbering is continuous
    // across turns. Before a session id is assigned there is still a process
    // to name, and scratch from an unnamed run is still better than bytes
    // thrown away.
    spill: (state.spill ??= createSpillSink(
      resolve(config.gnomonDir, ".."),
      state.sessionId ?? `pid-${process.pid}`
    )),
    network,
    // The sweep knobs (sweep_knobs.ts): absent unless declared, so an
    // undeclared surface builds the context it always did.
    ...(packageIndex.length > 0 ? { packageIndex } : {}),
    ...(editVariant === "compat" || editVariant === "hashline" ? { editVariant } : {}),
    ...(resolveEditShowChangedLines(config) ? { showChangedLines: true } : {}),
    ...(jobs ? { jobs } : {}),
    // Turn-scoped: a command that blocked once will block again, and the loop
    // owns the lifetime of that fact.
    timedOutCommands: new Set<string>(),
    // So Esc reaches a command that has already started, not just the gap
    // between two of them.
    signal: deps.signal,
    // What each file looked like before this turn touched it. Enables the
    // test-must-fail-first check below; costs one string per modified file.
    preImages: new Map<string, string>(),
    hypFlags: resolveHypFlags(state.config),
    notes: {
      list: () => state.notes ?? [],
      add: (text) => {
        state.notes = pushNote(
          state.notes ?? [],
          state.exchanges.length + 1,
          text,
          loop.max_run_notes
        );
      },
    },
    // Connected MCP servers (mcp__… calls route here); undefined if none.
    mcp: state.mcp,
    ...(browserPolicy ? { browserPolicy } : {}),
    ...(computerUsePolicy ? { computerUsePolicy } : {}),
    ...(config.tools?.mcp_servers ? { mcpServerDefs: config.tools.mcp_servers } : {}),
    ...(browserState ? { browserState } : {}),
    ...(taintState ? { taintState } : {}),
    ...(turnSurfaceHash ? { surfaceHash: turnSurfaceHash } : {}),
    // Surface-edit consent, human-set via /allow. A delegated sub-turn is
    // forced to strict here — its instruction was chosen by the parent model,
    // not the human, so it must never inherit the human's surface consent.
    allow: depth > 0 ? ("strict" as SurfaceConsent) : state.allow,
    todos: {
      list: () => state.todos ?? [],
      replace: (t) => {
        state.todos = t;
      },
    },
    delegate: {
      depth,
      roles: () => listRoles(config),
      run: async (subRole, instruction) => {
        // A fresh message list: the sub-turn sees its instruction and the
        // system prompt for its own role, and nothing of this conversation.
        // That isolation is the reason to delegate at all.
        const subRoute = routeRole(config, subRole);
        const system = buildSystemPrompt(state, subRole, instruction, { delegated: true });
        const shown = deps.ui.cot !== "off";
        const nested = nestedDeps(deps);
        if (shown) {
          nested.say(paint(deps.ui, "magenta", `  ↳ ${subRole}`) + paint(deps.ui, "gray", ` on ${subRoute.target.model}`));
          const loaded = skillsRowFor(deps.ui, config, subRole, instruction);
          if (loaded) nested.say(loaded);
        }
        const sub = await runAgenticTurn(
          state,
          subRole,
          subRoute,
          [
            ...(system ? [{ role: "system" as const, content: system }] : []),
            { role: "user" as const, content: instruction },
          ],
          nested,
          depth + 1,
          ledger
        );
        skillUse.absorb(sub.counters.skills);
        memoryUse.absorb(sub.counters.memory);
        if (shown) {
          const handed = splitThinking(sub.content ?? "").answer.trim().split("\n").find((l) => l.trim()) ?? "";
          const subSkills = sub.counters.skills ? ` · ${skillsUsedText(sub.counters.skills)}` : "";
          nested.say(
            fitRow(
              paint(deps.ui, "magenta", `  ↲ ${subRole}`) +
                paint(deps.ui, "gray", ` ${sub.toolSteps} step(s)${subSkills}${handed ? ` · ${safeForPrompt(handed.trim())}` : " · no answer"}`),
              terminalWidth() - 3
            )
          );
        }
        return {
          content: sub.content,
          code: sub.code,
          toolSteps: sub.toolSteps,
          model: sub.model,
        };
      },
    },
  };

  const roleDef = config.roles[role] ?? {};
  const maxSteps =
    typeof roleDef.max_steps === "number" ? roleDef.max_steps : loop.max_steps;
  // max_steps is a checkpoint; this is the wall. A session left running for
  // hours cannot be asked to notice a stall and re-prompt by hand.
  // `let` only so an escalation can guarantee the escalated model its declared
  // minimum of calls (EscalateDef.max_steps); nothing else moves the wall.
  let maxTotal =
    typeof roleDef.max_steps_total === "number"
      ? roleDef.max_steps_total
      : maxSteps * loop.legs;
  // Step at which the role starts being pushed to converge (submit-or-conclude).
  // Absent / non-positive converge_after means never — full exploration to the
  // wall, which is what wins on capable models. A step count, never wall-clock,
  // so the same surface behaves the same on a fast and a slow box.
  // A role that cannot CHANGE anything has no reason to explore to the wall.
  //
  // converge_after ships unset everywhere, and unset means "never converge",
  // which the comment below defends as what wins on capable models. For a role
  // holding no write, edit or bash that defence does not apply: whatever it
  // finds, the only possible output is a report, so reading one more file can
  // never turn into work. Measured on a real read-only audit of a 229-file
  // repository: 65 tool calls, 54 of them reads, stop_reason step_wall, and no
  // answer at all -- the model read until the budget ran out.
  //
  // An explicit converge_after always wins; this only fills the silence, and
  // only for a role whose tools make exploration terminal.
  const readOnlyRole = !(roleDef.tools ?? []).some((t) =>
    ["write", "edit", "bash", "task", "skill"].includes(t)
  );
  const declaredConverge =
    typeof roleDef.converge_after === "number" && roleDef.converge_after > 0
      ? roleDef.converge_after
      : readOnlyRole && Array.isArray(roleDef.tools)
        ? loop.read_only_converge_after
        : 0;
  const convergeAt =
    declaredConverge > 0
      ? Math.floor(maxTotal * Math.min(1, declaredConverge))
      : Infinity;

  const working: ChatMessage[] = [...messages];
  const toolLog: string[] = [];
  const surfaceChanges: SurfaceDrift[] = [];
  // Whether this turn changed anything on disk. The verify gate is about the
  // difference between "said it did" and "did it", so it only has meaning
  // after a write or an edit.
  let touchedFiles = false;
  // Shell-mediated change, tracked SEPARATELY from touchedFiles rather than
  // folded into it. Folding would silently turn `after = "write"` into
  // `always` for any turn that shelled out, which is a published enumeration
  // changing meaning underneath every existing surface. This exists so the gap
  // can be DISCLOSED instead.
  let shellTouchedWorktree = false;
  // A shell call whose effect on the tree is unknown (the stamp could not be
  // taken). Not a change, and not proof of none: `after = "change"` runs the
  // check for it, because skipping a declared check on a guess is the failure
  // the gate exists to prevent. Nothing else reads it.
  let shellMayHaveTouched = false;
  const verify = resolveVerify(config);
  // `[verify] setup` runs HERE, before the model's first call and so before any
  // write of the turn: an install executes lifecycle scripts, build backends and
  // .npmrc/pip.conf from the working tree, and must see the manifests as they
  // were, not as the model left them. Once per fresh worktree (memoised by
  // root); the check later reads the remembered result.
  if (verify?.setup && !sub?.readOnly && depth === 0) {
    await runVerifySetup(
      verify,
      { ...verifyContext(ctx, verify), gate: gate === "always" ? "always" : "never", allow: "strict" as SurfaceConsent },
      (command, sctx) => executeTool("bash", { command }, sctx, new Set(["bash"])),
      { audit: deps.audit, role }
    );
  }
  // `[verify] protects` (#234): what the check executes, as it stood before the
  // turn changed anything. Taken only when declared; read at the end of the turn.
  const protectsBefore = verify?.protects ? snapshotProtected(ctx.root, verify) : null;
  let unknownReportInputs = false;
  const reportOwnDirs = verify?.report !== undefined
    ? [config.gnomonDir, resolveAudit(config).dir].map(d => relative(ctx.root, d).split(sep).join("/")).filter(Boolean) : [];
  if (verify?.report !== undefined && verify.test_must_fail_first && verify.max_rounds > 0 && !sub?.readOnly) {
    ctx.reportPreModes = new Map();
  }
  // An unattended `gnomon task` waits out a provider outage longer
  // (taskResilience); a session keeps the declared grace.
  const resilience = deps.unattended ? taskResilience(resolveResilience(config)) : resolveResilience(config);
  let verifyRounds = 0;
  let noChangeHandedBack = false;
  let noChangeStopped = false;
  const requireChangeOn = resolveVerifyRequireChange(config);
  const requireExecAfterWriteOn = resolveVerifyRequireExecAfterWrite(config);
  let writeSinceLastExec = false;
  let unverifiedWriteHandedBack = false;
  let stepDownEffort: ReasoningEffort | undefined;
  const adaptiveEffortOn = state.config.config.defaults?.adaptive_effort === true;
  let lastStepTools: Array<{ name: string; failed: boolean }> = [];
  let noneStepsThisLeg = 0;
  let turnUsage: TokenUsage | undefined;
  let code = 0;
  let steps = 0;
  let stepsThisLeg = 0;
  let leg = 1;
  // Calls since the last write/edit, and the count at which the model was last
  // nudged. Both reset on a successful write, so a fresh idle streak is nudged
  // from zero again and a long flail is re-nudged every nudge_after_idle calls
  // rather than reminded once and then left alone.
  let callsSinceWrite = 0;
  let callsAtLastNudge = 0;
  // Step at which convergence was last urged, so the push re-fires as the
  // remaining budget shrinks rather than being said once and forgotten. Seeded
  // so the first push lands exactly at convergeAt, then every converge_refire.
  let stepsAtLastConverge = convergeAt - loop.converge_refire;
  // Signatures of the last few calls, to notice a model going in circles.
  const recentCalls: string[] = [];
  const recentCallOutputs: string[] = [];
  // The prose the last step showed, so an identical next one is not repeated.
  let lastRationale = "";
  let usedModel = route.model;
  // The target the model calls actually reached. Diverges from `route.target`
  // the moment a fallback fires, and the record has to follow the request
  // rather than the declaration.
  let usedTarget = route.target;
  // Local first, cloud rescue. `active` is where model calls go: the declared
  // route until a declared trigger moves the turn, once, to the role's
  // escalation model for the rest of it. Absent escalation, `active` is
  // `route.target` for the whole turn and nothing below behaves differently.
  const escalateDecl: EscalateRoute | undefined = route.escalate;
  let active: RouteTarget = route.target;
  let escalation: EscalationRecord | undefined;
  let lastVerifyOutput: string | undefined;
  // The last actions and their outcomes, for a handover. Kept only when an
  // escalation is declared, so a turn without one does no extra work.
  const recentActions: string[] = [];
  // For the same hand-off, where git cannot say what changed: the paths this
  // turn's write/edit calls wrote (root-relative, first-write order), and the
  // last few test/check commands with their exit status.
  const handoffWritten: string[] = [];
  const handoffChecks: HandoffCheck[] = [];
  // `stuck`: tool calls in a row that failed. Counted only with a block.
  let failStreak = 0;
  const turnStartedAt = (deps.clock ?? Date.now)();
  // One re-prompt for an empty completion, per nudge cycle — not one per turn.
  //
  // The nudge re-fires every nudge_after_idle calls for as long as the turn
  // runs, but this latch was a single boolean for the whole turn, so the SECOND
  // empty completion always landed on a spent latch and ended the run. Measured:
  // one nudge is survivable (10/14 trials pass), two is not (1/11); six trials
  // ended nudge -> blank -> bucket and none of them resolved. Three of those six
  // were the entire residual gap against the peer harness.
  let consecutiveEmpty = 0;
  let truncationRetried = false;
  // Provider refusals in a row, and whether the turn ends on one.
  let consecutiveRefusals = 0;
  let providerRefused = false;
  // Replies in a row whose tool call the output limit cut off. See cutCalls.
  let consecutiveCut = 0;
  let cutOut = false;
  // The last outcome of the declared check. Last, not first: a failing check
  // hands the turn back, and the round after it is the one that counts.
  let verifyOutcome: TurnResult["verify"];
  let verifyDetail: VerifyDetail | undefined;
  let verifyRuns = 0;
  const verifyTail = (text: string): string => {
    const t = text.split("\n").slice(-10).join("\n").slice(-600);
    return deps.audit ? (deps.audit.text(t) ?? t) : t;
  };
  // The finish_reason of the completion the turn ends on, so a reply the
  // backend cut off can be recorded as cut off rather than as an answer.
  let lastFinishReason: string | undefined;
  // The step count at the last overflow trim. Another trim is allowed once the
  // turn has made progress since: a long turn can outgrow the window twice.
  // An overflow straight after a trim (no step in between) still ends it, so a
  // prompt too large even when trimmed cannot loop.
  let overflowTrimmedAt = -1;
  // Consecutive replies with no usable tool call -- see `[turn]
  // max_consecutive_malformed`. Replaced a once-per-turn latch that covered
  // only markup-as-text: a model that wrote invalid arguments or named a tool
  // it was not given was answered and re-asked with no bound but the step wall.
  let consecutiveMalformed = 0;
  let emptyTerminus = false;

  // Observation only. Nothing below reads these back to decide anything — the
  // moment one of them gates a call, this stops being a record and becomes
  // control, and the nudge regression is the reminder of what that costs.
  const stallSignals = new StallSignals();
  const counters: TurnCounters = {
    writes: 0,
    worktree_moves: 0,
    nudges: 0,
    final_step_was_write: false,
    per_tool: {},
    stall_signals: stallSignals.counters,
  };
  // The completion gate (completion_gate.ts). Off unless declared, and only
  // for the turn a person asked for: a delegated sub-turn -- the reviewer
  // included -- is part of its parent's work and is not gated on its own.
  const completion = resolveCompletionGate(config);
  // The finish gate (finish_gate.ts) replaces the completion gate when both
  // are declared (the surface audit says so): one end-of-turn gate per arm.
  const finishMode = resolveFinishGate(config);
  const finishOn = depth === 0 && finishMode !== "off";
  const gateOn = completion.mode !== "off" && depth === 0 && !finishOn;
  const finishState: FinishGateState = { rounds: 0, toolsSince: 0 };
  // The calls this turn made that ran, for the finish gate's claim/evidence
  // check. Kept only when the gate is on.
  const finishCalls: EvidenceCall[] = [];
  if (finishOn) {
    counters.finish_gate = {
      v: 1,
      mode: finishMode as "v2" | "adaptive",
      max_rounds: FINISH_GATE_ROUNDS,
      min_remaining: FINISH_GATE_MIN_REMAINING,
      rounds: 0,
      tool_calls: 0,
      caveats: 0,
      outcome: "not_reached",
    };
  }
  const gateState: CompletionGateState = { rounds: 0, checkRequired: false, checksSince: 0, reviewed: false };
  if (gateOn) {
    counters.completion_gate = {
      v: 1,
      mode: completion.mode as CompletionGateCounters["mode"],
      max_rounds: completion.max_rounds,
      rounds: 0,
      checks: 0,
      reviews: 0,
      review_steps: 0,
      findings: 0,
      outcome: "not_reached",
      ms: 0,
    };
  }
  // The todo gate (`[turn] todo_gate = true`, sweep_knobs.ts). Off unless
  // declared, and like the completion gate only for the turn a person asked
  // for. It judges a checklist this turn wrote, so a list left over from an
  // earlier turn of a session cannot hold a new one back.
  // The finish gate lists the turn's open todos itself, so it supersedes the
  // todo gate when both are declared (the surface audit says so).
  const todoGateOn = depth === 0 && resolveTodoGate(config) && !finishOn;
  let todoRounds = 0;
  let todoWrittenThisTurn = false;
  if (todoGateOn) {
    counters.todo_gate = { v: 1, max_rounds: TODO_GATE_ROUNDS, rounds: 0, open: 0, outcome: "not_reached" };
  }
  // Checkpoint, then grind (`[turn] continue_after_answer`, checkpoint_grind.ts,
  // CONTRACTS §41). Only under `--deadline` (stopClock) and only for the turn
  // a person asked for. Off, nothing below reads it.
  const grind = depth === 0 && stopClock ? resolveCheckpointGrind(config) : undefined;
  const grindOn = grind?.on === true;
  const grindState: {
    phase: "waiting" | "continued" | "done";
    cp?: TreeCheckpoint;
    check?: { command: string; source: CheckSource };
    score?: CheckScore;
    checkMs?: number;
    /** Continuations sent so far (`continue_max_rounds`; 1 after the first checkpoint). */
    rounds: number;
  } = { phase: "waiting", rounds: 0 };
  // The most recent test command the model ran with exit 0 in this turn.
  let lastPassingTest: string | undefined;
  if (grindOn) counters.checkpoint = { v: 1, outcome: "not_reached" };
  // The think cap (think_cap.ts): off unless declared. Replies in a row it
  // stopped; at [turn] max_consecutive_malformed the next call runs uncapped,
  // so a model that can only think long is not stopped forever, and any reply
  // that was not stopped re-arms it.
  const thinkCap = resolveThinkCap(config);
  if (thinkCap !== undefined) counters.think_cap = { v: 1, cuts: 0, tokens_at_cut: [] };
  let consecutiveThinkCuts = 0;
  // Run the checkpoint's check as the declared [verify] check runs: through
  // the bash tool, sandbox and governance included, ungated unless approval
  // is "always". Never as a job, never cut by the turn's own abort (the end
  // check runs after the deadline's self-stop), and bounded by `untilMs`.
  const runGrindCheck = async (command: string, untilMs: number): Promise<CheckScore> => {
    const t0 = Date.now();
    const out = await executeTool(
      "bash",
      { command },
      {
        ...ctx,
        gate: gate === "always" ? "always" : "never",
        allow: "strict" as SurfaceConsent,
        signal: undefined,
        jobs: undefined,
        timedOutCommands: undefined,
        deadlineAt: untilMs,
      },
      new Set(["bash"])
    );
    grindState.checkMs = Date.now() - t0;
    const read = readVerifyExit(out);
    return {
      exit: read.exit,
      ...((n) => (n !== undefined ? { passed: n } : {}))(passCount(out.content)),
      ...(out.code !== 0 && /timeout/.test(out.summary) ? { timed_out: true } : {}),
    };
  };
  // The end of a run that took a checkpoint: score the final tree with the
  // checkpoint's check and restore the checkpoint if the final is worse.
  // Called once, from the turn's next answer or from the deadline's stop.
  const finishCheckpoint = async (how: "answer" | "deadline" | "stop"): Promise<void> => {
    if (!grindOn || grindState.phase !== "continued" || !grindState.cp) return;
    grindState.phase = "done";
    const cp = grindState.cp;
    const cc = counters.checkpoint!;
    // Jobs still running are stopped first: they must not write past the decision.
    await jobs?.closeAll("turn_end");
    let final: CheckScore | undefined;
    let why: string | undefined;
    if (!grindState.check) why = "no check";
    else if (grindState.score && (grindState.score.timed_out || grindState.score.exit === 126 || grindState.score.exit === 127))
      why = "the check could not run on the checkpoint";
    else {
      // The time the check may take: up to the deadline itself, less a
      // reserve for the restore and the record; it needs at least as long as
      // it took on the checkpoint.
      const at = stopClock!.at;
      const reserve = Math.min(5_000, Math.floor(stopClock!.marginMs / 4));
      const untilMs = at - reserve;
      const room = untilMs - Date.now();
      if (room < Math.max(200, (grindState.checkMs ?? 0) * 1.2)) why = "no time left to run the check";
      else {
        deps.progress.stop();
        say(paint(deps.ui, "cyan", `  ⚙ checkpoint`) + paint(deps.ui, "gray", ` scoring the final tree: ${grindState.check.command}`));
        final = await runGrindCheck(grindState.check.command, untilMs);
        if (final.timed_out) why = "the check did not finish in the time left";
      }
    }
    const verdict = decideCheckpoint(grindState.check ? grindState.score : undefined, why ? undefined : final);
    const base = {
      role,
      how,
      step: steps,
      checkpoint_hash: cp.hash,
      check_source: grindState.check?.source ?? "none",
      ...(grindState.check ? { command: deps.audit?.action(grindState.check.command) ?? grindState.check.command } : {}),
      ...(grindState.score ? { checkpoint_score: grindState.score } : {}),
      ...(final ? { final_score: final } : {}),
      ...(why ? { why } : {}),
      ...((grind?.max_rounds ?? 1) > 1 ? { rounds: grindState.rounds } : {}),
    };
    if (verdict === "checkpoint_restored") {
      const r = restoreCheckpoint(cp);
      cc.outcome = "restored";
      deps.audit?.write("checkpoint", { event: "checkpoint_restored", ...base, ...r });
      warn(paint(deps.ui, "yellow", `  ⚙ checkpoint — the final tree scored worse; checkpoint restored (${r.rewritten} rewritten, ${r.removed} removed${r.verified ? "" : ", NOT verified"})`));
      toolLog.push(`checkpoint — restored`);
    } else {
      cc.outcome = verdict === "checkpoint_kept" ? "kept" : "kept_unverified";
      deps.audit?.write("checkpoint", { event: verdict, ...base });
      say(paint(deps.ui, "gray", `  ⚙ checkpoint — final tree kept${verdict === "checkpoint_kept" ? "" : ` (unverified: ${why ?? "no usable check"})`}`));
      toolLog.push(`checkpoint — ${cc.outcome}`);
    }
    dropCheckpoint(cp);
  };
  // The compat edit's tiers and the package-index allowlist: counted on every
  // turn of a surface that declares them, zeros included (§32).
  if (editVariant === "compat") counters.edit_match = { exact: 0, whitespace: 0, indentation: 0 };
  if (packageIndexOf(ctx).length > 0 && network === false) counters.package_index = { admitted: 0, hosts: [] };
  // The stall detectors (LP5), log-only like the counters above: they see each
  // executed call after its tool_call record, write `stall_signal` records, and
  // the loop never asks them anything. A detector that throws stops observing
  // and says so on the counters; the turn goes on exactly as it would have.
  const observeStall = (call: ToolCall, outcome: ToolOutcome, target: string): void => {
    if (counters.stall_signals?.error !== undefined) return;
    try {
      const fires = stallSignals.observe(
        {
          tool: call.name,
          target,
          code: outcome.code,
          summary: outcome.summary,
          worktree_changed: outcome.worktree_changed,
        },
        steps
      );
      for (const fire of fires) deps.audit?.write("stall_signal", { role, ...fire });
    } catch (e) {
      try {
        counters.stall_signals = {
          ...(counters.stall_signals as StallSignalCounters),
          error: String(e instanceof Error ? e.message : e).slice(0, 200),
        };
      } catch {
        counters.stall_signals = undefined;
      }
    }
  };

  // The per-call mediator record (mediators.ts): what each request carried
  // and what came back. Told by callEndpoint after each request and read by
  // nothing here, except under `[context] token_estimate = "calibrated"`,
  // where the trims below ask it for their budget. A delegated sub-turn adds
  // its requests to its parent's.
  const estimateMode = resolveContext(config).token_estimate;
  const ledger =
    parentLedger ??
    new CallLedger({
      estimate: messageTokens,
      windowOf: (t) => resolveContext(config, t).max_context_tokens,
      target: route.target,
      mode: estimateMode,
      calibration: estimateMode === "calibrated" ? (state.tokenCalibration ??= new Map()) : undefined,
      measured: (state.tokenMeasured ??= new Map()),
      audit: deps.audit ? (fields) => deps.audit!.write("model_call", fields) : undefined,
      role,
    });
  const observe = ledger.observer({ depth, leg: () => leg });
  if (depth === 0) counters.model_calls = ledger.sent;
  if (depth === 0 && state.compaction) {
    counters.compaction = state.compaction;
    state.compaction = undefined;
  }
  const measured = (): ModelCallsMeasured | undefined => (depth === 0 ? ledger.measured() : undefined);
  // The estimate every context decision uses (message_tokens.ts): content, tool-call
  // arguments and, where the target is sent them, replayed reasoning.
  const tokOptsFor = (t: RouteTarget): MessageTokenOptions => ({
    reasoning: adaptTarget(state, t).replayReasoning === true,
  });
  // A window gnomon KNOWS: declared, read from the listing, or in the catalog;
  // not the `[defaults]` guess (source "default").
  const windowKnown = (t: RouteTarget): boolean =>
    Boolean(t.contextTokens) && t.contextSource !== undefined && t.contextSource !== "default";
  const estOf = (ms: ChatMessage[], t: RouteTarget = route.target): number => messagesTokens(ms, tokOptsFor(t));

  // What the worktree looked like BEFORE this turn. Without it, `tree_delta`
  // reports the whole dirty tree as the turn's doing -- including for a
  // read-only role that only called `read`. One git call, taken once.
  const treeBaseline = treeSnapshot(workRootOf(state.config));
  // Where git cannot say (no repository: a benchmark container's /app), a stat
  // scan of the tree, so a hand-off can still name what the first model
  // changed, shell writes included. Only with an escalation declared, and only
  // without git: everywhere else this is no work at all.
  const scanBaseline =
    escalateDecl && treeBaseline === null ? statSnapshot(workRootOf(state.config)) : null;
  // The reasoning behind the reply a turn ends on, kept for the exchange when
  // either endpoint this role can reach replays reasoning -- not only the one
  // that answered. A turn answered by the fallback, or by the tool-less
  // wrap-up, is followed by a turn that starts on the primary again, and
  // DeepSeek wants the reasoning of every earlier assistant message back.
  // An endpoint that may still turn replay on by default (replayReasoningAuto)
  // counts: its reasoning is kept, and sent only once replay is on.
  const mayReplay = (t: RouteTarget | undefined): boolean =>
    t?.replayReasoning === true || t?.replayReasoningAuto === true;
  const replaysReasoning = mayReplay(route.target) || mayReplay(route.fallback) || mayReplay(route.escalate);
  const keepReasoning = (r: string | undefined): { reasoning?: string } =>
    r && replaysReasoning ? { reasoning: r } : {};
  // A request whose tokens no usage report covers. See TurnCounters.
  const countUnmetered = (r: InferenceResult): void => {
    if (r.unmeteredCalls) counters.unmetered_calls = (counters.unmetered_calls ?? 0) + r.unmeteredCalls;
    // `[resilience] first_token_timeout_ms`: each abort, recorded where every
    // call's accounting already lands. `recovered`: a later attempt answered.
    for (const st of r.firstTokenStalls ?? []) {
      counters.first_token_stalls = (counters.first_token_stalls ?? 0) + 1;
      deps.audit?.write("first_token_stall", {
        role,
        step: steps,
        attempt: st.attempt,
        waited_ms: st.waited_ms,
        recovered: r.code === 0,
      });
    }
    // The endpoint refused the prompt-cache breakpoints and the call was sent
    // again without them (callEndpoint). Counted on the turn record, which the
    // trail keeps, and said on the unsilenceable channel. It happens once per
    // endpoint and model: none are sent there again this process.
    if (r.promptCacheRefused) {
      counters.prompt_cache_refused = (counters.prompt_cache_refused ?? 0) + 1;
      deps.progress.stop();
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] the endpoint refused the prompt-cache breakpoints (cache_control) — ` +
            `resent without them, and none for the rest of this session. ` +
            `Declare prompt_cache = false on the endpoint to skip the refused call.`
        )
      );
      deps.progress.start(`${route.target.model}`);
    }
    if (r.visionRefused) {
      counters.vision_refused = (counters.vision_refused ?? 0) + 1;
      deps.progress.stop();
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] "${route.target.model}" rejected vision image input — resent text-only, ` +
            `and skipping images for the rest of this session. Declare vision = false on the endpoint to skip the refused call.`
        )
      );
      deps.progress.start(`${route.target.model}`);
    }
  };
  const tally = (name: string, field: "calls" | "refusals" | "apparatus") => {
    const t = (counters.per_tool[name] ??= { calls: 0, refusals: 0, apparatus: 0 });
    t[field]++;
  };

  // The live record reads the turn through this, after each model reply and
  // each tool call (live_record.ts). It copies what it reads; nothing here is
  // read back, so the turn is the same turn with or without it.
  const live = depth === 0 ? deps.live : undefined;
  // The tool call running now, for the live record (TB4). Unset between calls.
  let toolInFlight: { tool: string; started_at: string } | undefined;
  live?.attach(() => ({
    role,
    model: usedModel,
    endpoint: usedTarget.endpoint,
    endpoint_url: usedTarget.url,
    wire: wireOf(adaptTarget(state, usedTarget)),
    toolSteps: steps,
    toolLog,
    usage: turnUsage,
    counters,
    modelCalls: measured(),
    ...(deps.toolTimes ? { toolTimes: deps.toolTimes } : {}),
    ...(toolInFlight ? { toolInFlight } : {}),
  }));

  // A cancelled turn still changed the tree if it got that far, and that is
  // exactly when someone wants to know what it left behind.
  const cancelled = async (): Promise<TurnResult> => {
    // `--deadline` stopped a run that took a checkpoint: judge it now, before
    // the tree is measured. A cancel that is not the deadline (Esc) is a
    // person stopping the run, and their tree is left as it is.
    if (stopClock && deps.signal?.reason === DEADLINE_ABORT) await finishCheckpoint("deadline");
    else if (grindState.cp && grindState.phase === "continued") dropCheckpoint(grindState.cp);
    flushFold();
    counters.tree_delta = measureTreeDelta(workRootOf(state.config), treeBaseline);
    // `--deadline` aborted the turn: the same ending, said as what it was.
    // Code 4, as a step_wall: a declared budget ended the turn.
    if (stopClock && deps.signal?.reason === DEADLINE_ABORT) {
      const d = stopClock;
      const note =
        `Stopped at the deadline: ${Math.round((d.total_ms) / 1000)}s budget, ` +
        `${Math.round(d.marginMs / 1000)}s margin, after ${steps} tool call(s).`;
      warn(paint(deps.ui, "yellow", `  [deadline] ${note}`));
      return withEscalation({
        content: `_[gnomon: ${note} The work so far is in the tree.]_`,
        code: settle(code, 4),
        model: usedModel,
        endpoint: usedTarget.endpoint,
        endpoint_url: usedTarget.url,
        wire: { ...wireOf(adaptTarget(state, usedTarget)), tools_hash: offeredHash },
        verify: verifyOutcome,
        ...(verifyDetail ? { verifyDetail } : {}),
        toolSteps: steps,
        toolLog,
        usage: turnUsage,
        stop_reason: "deadline",
        stop_detail: {
          steps,
          deadline: new Date(d.at).toISOString(),
          budget_ms: d.total_ms,
          margin_ms: d.marginMs,
        },
        counters,
        modelCalls: measured(),
        surface_changed: surfaceChanges.length > 0 ? surfaceChanges : undefined,
      });
    }
    // No answer was produced, so there is nothing to cite-check. Left unset
    // rather than zeroed: "no citations checked" and "checked, none found"
    // are different facts.
    return withEscalation({
    content: CANCELLED,
    code: settle(code, 2),
    model: usedModel,
    endpoint: usedTarget.endpoint,
    endpoint_url: usedTarget.url,
    wire: { ...wireOf(adaptTarget(state, usedTarget)), tools_hash: offeredHash },
    verify: verifyOutcome,
    ...(verifyDetail ? { verifyDetail } : {}),
    toolSteps: steps,
    toolLog,
    usage: turnUsage,
    stop_reason: "cancelled",
    counters,
    modelCalls: measured(),
    surface_changed: surfaceChanges.length > 0 ? surfaceChanges : undefined,
    });
  };

  /**
   * A change to gnomon's own records that gnomon did not make: recorded as
   * `record_tamper` -- in the session trail when there is one, and always in a
   * sealed trail of its own -- and the turn stops with a refusal (3,
   * refused_by_gate). `gnomon skill accept` refuses while it is unresolved.
   */
  const tampered = (finding: TamperFinding, call?: ToolCall): TurnResult => {
    flushFold();
    const root = resolve(state.config.gnomonDir, "..");
    const fields = {
      when: finding.when,
      tool: call?.name,
      target: call ? describeCall(call) : undefined,
      changes: describeChanges(root, finding.changes),
      changed: finding.changes.length,
      session: state.sessionId,
      role,
    };
    deps.audit?.write("record_tamper", fields);
    let where = "";
    try {
      const t = writeTamperRecord(state.config, fields);
      if (t) where = ` Recorded in ${t.trail} (seq ${t.record.seq}).`;
    } catch {
      // The session trail above still has it when [audit] is on.
    }
    const list = fields.changes.map((c) => `${c.change} ${c.path}`).join(", ");
    const by = call ? `the ${call.name} call (${describeCall(call)})` : "something between tool calls";
    warn(paint(deps.ui, "red", `  [records] ${by} changed gnomon's own records: ${list}. Turn stopped.`));
    counters.tree_delta = measureTreeDelta(root, treeBaseline);
    return withEscalation({
      content:
        `Stopped: ${by} changed gnomon's own records (${list}). Those directories are the ` +
        `record of what was done here, and nothing but gnomon may write them. The change is ` +
        `recorded as record_tamper; until a person resolves it (\`gnomon audit resolve\`), no ` +
        `skill can be accepted.${where}`,
      code: settle(code, 3),
      model: usedModel,
      endpoint: usedTarget.endpoint,
      endpoint_url: usedTarget.url,
      verify: verifyOutcome,
      ...(verifyDetail ? { verifyDetail } : {}),
      toolSteps: steps,
      toolLog,
      usage: turnUsage,
      stop_reason: "tamper",
      counters,
      modelCalls: measured(),
      surface_changed: surfaceChanges.length > 0 ? surfaceChanges : undefined,
    });
  };

  /**
   * Record what the guard found that does not stop the turn: tampering seen
   * at session start (it happened before this turn), and notices -- new
   * gnomon trails another process wrote.
   */
  const noteRecords = (finding: TamperFinding, call?: ToolCall): void => {
    const root = resolve(state.config.gnomonDir, "..");
    if (finding.changes.length) {
      const fields = {
        when: finding.when,
        changes: describeChanges(root, finding.changes),
        changed: finding.changes.length,
        session: state.sessionId,
        role,
      };
      deps.audit?.write("record_tamper", fields);
      try {
        writeTamperRecord(state.config, fields);
      } catch {
        /* the session trail has it when [audit] is on */
      }
      warn(paint(deps.ui, "red", `  [records] gnomon's own records changed since the last session ended: ${fields.changes.map((c) => `${c.change} ${c.path}`).join(", ")}. Recorded as record_tamper; skill accept is blocked until a person resolves it.`));
    }
    if (finding.notices.length) {
      const fields = {
        when: finding.when,
        tool: call?.name,
        target: call ? describeCall(call) : undefined,
        added: describeChanges(root, finding.notices),
        reason: "new gnomon trail(s) written by another process",
        session: state.sessionId,
      };
      deps.audit?.write("record_notice", fields);
      say(paint(deps.ui, "yellow", `  [records] another process added gnomon trail(s): ${fields.added.map((c) => c.path).join(", ")}`));
    }
  };

  const noTools = (state.noToolModels ??= new Set<string>());

  /**
   * The endpoint refused a request carrying a system message after the first:
   * remember for the session that it gets gnomon's mid-turn messages as user
   * messages, count it, say so on the unsilenceable channel, and return the
   * target to resend to. The same shape as an output limit refused by name:
   * the default request is the one the surface declared, and a server that
   * cannot take it is answered once, in the open, rather than ending the turn
   * on the harness's own phrasing.
   */
  const learnSteerRole = (target: RouteTarget): RouteTarget => {
    (state.steerRoleAdapted ??= new Set()).add(`${target.url}|${target.model}`);
    counters.steer_role_adapted = (counters.steer_role_adapted ?? 0) + 1;
    deps.progress.stop();
    warn(
      paint(
        deps.ui,
        "yellow",
        `  [endpoint] ${target.model} refused a system message after the first — resending ` +
          `gnomon's own messages as user messages marked ${STEER_PREFIX.trim()}, for the rest of this session. ` +
          `Declare steer_role = "user" on the endpoint to skip the refused call.`
      )
    );
    deps.progress.start(`${target.model}`);
    return { ...target, steerRole: "user" };
  };

  /**
   * Call a target, coping with a model that cannot accept tools.
   *
   * Some models — reasoning distills especially — make the backend reject any
   * request carrying a tools array. Retrying without them is announced, not
   * silent: a turn that ran with fewer tools than the surface declared is
   * exactly what system.md says must never pass unremarked.
   */
  /**
   * Where a retried call is announced. Every attempt is announced -- the
   * comment on callEndpointWithRetry says a silent retry would make a session
   * that took three tries read as one -- but the lines went to `deps.say`,
   * which `gnomon task --json` closes, so on the scripted path a recovered
   * 500, 429, timeout or broken stream left no trace at all. Found by
   * `gnomon chaos` (v0.4.0: every single-fault case of those classes scored
   * SILENT). `deps.warn` when the caller gave one, so `--json` keeps them on
   * stderr; `deps.say` otherwise, so the interactive loop is byte-identical.
   */
  const hypFlags = resolveHypFlags(state.config);
  const hypNow = () => (deps.clock ? deps.clock() : Date.now());
  let hypLastPassTestCmd: string | null = null;
  let hypF2pRounds = 0;
  let hypPostWriteRounds = 0;
  let hypRanBashAfterWrite = false;
  let hypWrapUpNoteSent = false;
  let hypHasExplored = false;
  const announceRetry = deps.warn ?? deps.say;
  const call = async (declared: typeof route.target) => {
    const effectiveTarget = (): RouteTarget => {
      const adapted = adaptTarget(state, declared);
      const sessHdr = state.engineSessionIds?.get(adapted.url);
      const withSess = sessHdr ? { ...adapted, engineSessionHeader: sessHdr } : adapted;
      const proactive =
        !stepDownEffort && hypFlags.phase_stepdown && !isLocalEndpoint(withSess.url)
          ? choosePhaseStepDownEffort(withSess.reasoningEffort, lastStepTools, hypHasExplored)
          : !stepDownEffort && adaptiveEffortOn
            ? chooseAdaptiveEffort(withSess.reasoningEffort, lastStepTools)
            : undefined;
      const chosenEffort = stepDownEffort ?? proactive;
      const withEffort =
        chosenEffort && (withSess.kind ?? "ollama") !== "ollama"
          ? { ...withSess, reasoningEffort: chosenEffort }
          : withSess;
      return isLocalEndpoint(withEffort.url)
        ? { ...withEffort, agentPhase: inferAgentPhase(role, lastStepTools, false) }
        : withEffort;
    };
    const recordEngineSignals = (url: string, tele?: Record<string, string | number>): void => {
      if (!tele) return;
      const declaredHdr = target.sessionHeader?.toLowerCase();
      const candidates = [
        "x-augur-session-id",
        "x-engine-session-id",
        "x-session-id",
        ...(declaredHdr ? [declaredHdr] : []),
      ];
      for (const h of candidates) {
        const v = tele[h];
        if (typeof v === "string" && v.trim() !== "") {
          (state.engineSessionIds ??= new Map()).set(url, { header: h, value: v.trim() });
          break;
        }
      }
      const kv = readKvUsedPct(tele);
      if (kv !== undefined) pendingKvPct = kv;
      const kvSt = readKvStatus(tele);
      if (kvSt !== undefined) pendingKvStatus = kvSt;
      const qd = readQueueDepth(tele);
      if (qd !== undefined) pendingQueueDepth = qd;
      const qm = readQueueMs(tele);
      if (qm !== undefined) pendingQueueMs = qm;
    };
    let target = effectiveTarget();
    if (thinkCap !== undefined && consecutiveThinkCuts < loop.max_consecutive_malformed) {
      target = { ...target, thinkCapTokens: thinkCap };
    }
    const offer = noTools.has(target.model) ? [] : toolSet.schemas;
    let r = await callEndpointWithRetry(
      target,
      working,
      offer,
      resilience.request_timeout_ms,
      resilience,
      announceRetry,
      deps.ui,
      deps.signal,
      state.sessionId,
      observe
    );
    turnUsage = addUsage(turnUsage, r.usage);
    countUnmetered(r);
    recordEngineSignals(target.url, r.engineTelemetry);

    // The template refused a system message after the first. Resent once with
    // gnomon's messages as user messages; see learnSteerRole. Checked again
    // after the output-limit resend below, because a server may name either
    // refusal first, and the steering role cannot be refused twice: once it
    // is "user", callEndpoint no longer reports it.
    const resendAsUser = async (): Promise<void> => {
      target = learnSteerRole(target);
      r = await callEndpointWithRetry(
        target,
        working,
        offer,
        resilience.request_timeout_ms,
        resilience,
        announceRetry,
        deps.ui,
        deps.signal,
        state.sessionId,
        observe
      );
      turnUsage = addUsage(turnUsage, r.usage);
      countUnmetered(r);
    };
    if (r.steerRoleRejected) await resendAsUser();

    // The endpoint refused the output limit gnomon chose. Resent once in the
    // shape it takes, said on the unsilenceable channel, and remembered for
    // the session; the turn record's `wire` carries the limit that went out.
    if (r.maxTokensRejected && (target.maxTokens ?? 0) > 0) {
      const refusal = r.maxTokensRejected;
      const key = `${target.url}|${target.model}`;
      const memo = (state.outputLimitAdapted ??= new Map());
      let resend: RouteTarget;
      let said: string;
      if (refusal.how === "rename") {
        memo.set(key, { ...memo.get(key), field: "max_completion_tokens" });
        resend = effectiveTarget();
        said = `takes its output limit as max_completion_tokens — resending under that name`;
      } else if (refusal.how === "clamp") {
        if (refusal.remember) memo.set(key, { ...memo.get(key), max: refusal.max });
        resend = { ...target, maxTokens: refusal.max };
        said =
          `refused max_tokens = ${target.maxTokens} — resending with ${refusal.max}, ` +
          (refusal.remember ? `the maximum it states` : `the room this prompt leaves`);
      } else {
        resend = { ...target, maxTokens: 0 };
        said = `refused max_tokens = ${target.maxTokens} — resending this call with no output limit`;
      }
      counters.output_limit_adapted = (counters.output_limit_adapted ?? 0) + 1;
      deps.progress.stop();
      warn(paint(deps.ui, "yellow", `  [endpoint] ${target.model} ${said}.`));
      deps.progress.start(`${target.model}`);
      target = resend;
      r = await callEndpointWithRetry(
        target,
        working,
        offer,
        resilience.request_timeout_ms,
        resilience,
        announceRetry,
        deps.ui,
        deps.signal,
        state.sessionId,
        observe
      );
      turnUsage = addUsage(turnUsage, r.usage);
      countUnmetered(r);
    }
    if (r.steerRoleRejected) await resendAsUser();

    if (r.toolsUnsupported && offer.length > 0) {
      noTools.add(target.model);
      deps.progress.stop();
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [tools] ${target.model} cannot accept tools — retrying without them.`
        )
      );
      say(
        paint(
          deps.ui,
          "gray",
          `  this role's tools are unavailable for this model. To make that ` +
            `explicit, set tools = [] for "${role}" in roles.toml, or give the ` +
            `role a tool-capable model.`
        )
      );
      recordDegradation(deps.audit, {
        id: "endpoint_tools_rejected",
        declared: `${offer.length} tool(s) offered to ${target.model}`,
        actual: "the endpoint refused the tools array; the turn ran without tools",
        detail: { model: target.model, role },
      });
      deps.progress.start(`${target.model} — without tools`);
      r = await callEndpoint(target, working, [], modelTimeoutMs(config), deps.signal, state.sessionId, observe);
      turnUsage = addUsage(turnUsage, r.usage);
      countUnmetered(r);
    }

    // Reasoning replayed by default and refused by name: resent once without
    // it, said on the unsilenceable channel, and off for the session.
    if (r.replayRejected) {
      (state.replayReasoningRefused ??= new Set()).add(`${target.url}|${target.model}`);
      counters.replay_reasoning_refused = (counters.replay_reasoning_refused ?? 0) + 1;
      deps.progress.stop();
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] ${target.model} refused the ${working.some((m) => m.origin) ? "reasoning" : "reasoning_content"} gnomon sends back by default — ` +
            `resending without it, and not replaying reasoning for the rest of this session. ` +
            `Declare replay_reasoning = false on the endpoint to skip the refused call.`
        )
      );
      deps.progress.start(`${target.model}`);
      target = effectiveTarget();
      r = await callEndpointWithRetry(
        target,
        working,
        offer,
        resilience.request_timeout_ms,
        resilience,
        announceRetry,
        deps.ui,
        deps.signal,
        state.sessionId,
        observe
      );
      turnUsage = addUsage(turnUsage, r.usage);
      countUnmetered(r);
    }

    // An endpoint that declares no replay_reasoning answered a tool call with
    // reasoning content: from the next request on, it gets that reasoning
    // back on every assistant message (adaptReplayReasoning). Learned once
    // per endpoint and model, for the session.
    if (
      r.code === 0 &&
      r.toolCalls.length > 0 &&
      r.reasoning &&
      !r.reasoningFromParts &&
      target.replayReasoningAuto &&
      !state.replayReasoningRefused?.has(`${target.url}|${target.model}`)
    ) {
      (state.replayReasoningLearned ??= new Set()).add(`${target.url}|${target.model}`);
    }
    return r;
  };

  // Once the primary has failed and the fallback answered, the rest of this
  // turn stays on the fallback. Re-asking the primary at every step paid the
  // whole retry grace again each time (60 s by default for a 5xx), so a short
  // outage turned into a turn spent knocking on a door already known to be
  // shut. Measured: R1H (2026-11-02) lost 20 of 30 local-model cells to a 502
  // outage. The next turn starts on the primary again.
  let onFallback = false;
  // Content parts are a dialect, not an accident: said once per turn, not per reply.
  let saidContentParts = false;
  // A prefix-cache miss (mediators.ts prefixCacheMiss): counted every time,
  // said once per turn.
  let saidCacheMiss = false;
  // The answer an end-of-turn stage just handed back in a late SYSTEM
  // message, until the next reply is read: a reply identical to it means the
  // hand-back changed nothing, which is what a chat template that drops late
  // system messages looks like from here (gnomon chaos: late_system_dropped).
  let systemHandBack: { stage: EndOfTurnHandBack["stage"]; answer: string } | null = null;
  let saidHandBackUnheeded = false;
  let saidSlowStream = false;

  /**
   * The record guard, created on the session's first tool call so its
   * baseline is the records as the session found them. Session start: the
   * records against the last checkpoint a session left (record_tamper.ts).
   * Recorded, and accept is blocked, but this turn is not stopped: whatever
   * changed them happened before it.
   */
  const ensureRecordGuard = (): RecordGuard => {
    if (!state.recordGuard) {
      const since = compareWithCheckpoint(state.config);
      if (since) noteRecords(since);
      state.recordGuard = RecordGuard.for(state.config);
    }
    return state.recordGuard;
  };

  // ---------------------------------------------------------------------
  // Context hygiene (context_hygiene.ts). Both resolve to null unless the
  // surface declares them, and then nothing below runs: no metadata is kept,
  // no counter is written, no command is run, and the prompt is the one the
  // caller built.
  //
  // Observation masking: a WeakMap rather than a field on the message, so the
  // messages sent are the objects they always were.
  const mask = resolveMasking(config);
  const sideOps = resolveSideOps(config);
  const observations = new WeakMap<ChatMessage, ObservationMeta>();
  let observationSeq = 0;
  let lastChangeSeq = 0;
  if (mask) counters.masking = { batches: 0, observations: 0, tokens_saved: 0 };
  // Dropped-step digest (`[context] digest = true`): the counter exists only when armed.
  const digestOn = resolveDigest(config);
  const legLedgerOn = resolveLegLedger(config);
  const compactOnKvPct = resolveCompactOnKvPct(config);
  let pendingKvPct: number | undefined;
  let pendingKvStatus: "ok" | "pressure" | "critical" | undefined;
  let lastKvTrimStep = -KV_COMPACT_COOLDOWN_STEPS;
  let lastKvTrimMsgs = 0;
  let pendingQueueDepth: number | undefined;
  let pendingQueueMs: number | undefined;
  let consecutiveHighQueue = 0;
  let queueBurstsUsed = 0;
  if (digestOn) counters.digest = { trims: 0, steps: 0, chars: 0 };
  const noteDigest = (t: { digest?: { steps: number; chars: number } }): void => {
    if (!t.digest || !counters.digest) return;
    counters.digest.trims++;
    counters.digest.steps += t.digest.steps;
    counters.digest.chars += t.digest.chars;
  };

  // The environment bootstrap: once per session, on its first top-level turn
  // (a delegated sub-turn inherits the snapshot through buildSystemPrompt).
  const boot = depth === 0 && state.bootstrap === undefined ? resolveBootstrap(config) : null;
  if (boot) {
    const t0 = Date.now();
    const bootCall: ToolCall = { name: "bash", args: { command: boot.command ?? "" } };
    let outcome: BootstrapOutcome = "unavailable";
    let ran: ToolOutcome | undefined;
    if (boot.command !== null) {
      // Before the command, as before any tool: the guard's baseline.
      const guard = ensureRecordGuard();
      deps.progress.stop();
      say(
        paint(deps.ui, "cyan", `  ⚙ bootstrap`) +
          paint(deps.ui, "gray", boot.builtin ? ` ${boot.id} (${boot.platform}, built-in)` : ` ${boot.id} (${boot.platform}, ${boot.probes!.length} probe(s))`)
      );
      // The surface's command, not the model's, so it runs the way [verify]
      // does: through the ordinary bash tool, under this role's bash_deny and
      // bash_allow, the sandbox and exec, asked for only under `always`.
      ran = await executeTool(
        "bash",
        { command: boot.command },
        {
          ...ctx,
          gate: (gate === "always" ? "always" : "never") as ApprovalGate,
          allow: "strict" as SurfaceConsent,
          timeoutMs: Math.min(ctx.timeoutMs, boot.timeout_ms),
        },
        new Set(["bash"])
      );
      const bucket = mapBucket(ran.code);
      outcome = bucket === "result" ? "ok" : bucket === "refusal" ? "refused" : "failed";
      if (ran.surface_drift) surfaceChanges.push(ran.surface_drift);
      toolLog.push(`bootstrap ${boot.id} — ${ran.summary}`);
      const during = guard.check("during_call");
      if (during?.changes.length) {
        state.bootstrap = { id: boot.id, block: "" };
        return tampered(during, bootCall);
      }
      if (during) noteRecords(during, bootCall);
    }
    const snap =
      outcome === "ok" && ran
        ? bootstrapSnapshot(ran.content, boot.max_bytes, boot.command ?? "")
        : { text: "", bytes: ran ? Buffer.byteLength(ran.content, "utf8") : 0, truncated: false };
    // The built-in snapshot (`[context] env_snapshot`, sweep_knobs.ts) ends
    // with what the policy lets the network do, read from the surface rather
    // than probed: a probe that tried would be a network call.
    const snapText = boot.builtin
      ? `${snap.text}\n${envSnapshotNetworkLine({
          network: ctx.network,
          docker: ctx.exec?.mode === "docker",
          os: ctx.exec?.mode === "os",
          packageIndex: ctx.packageIndex ?? [],
        })}`
      : snap.text;
    const block = outcome === "ok" ? bootstrapBlock(boot.id, boot.platform, snapText) : "";
    // Set whatever happened, so a session runs the bootstrap once, not once
    // per turn until it works.
    state.bootstrap = { id: boot.id, block };
    if (block) {
      // This turn's prompt was built before the snapshot existed. Extend it by
      // exactly the text buildSystemPrompt appends from now on, so the next
      // turn's system prompt starts with the same bytes as this one's.
      if (working[0]?.role === "system") {
        working[0] = { ...working[0], content: working[0].content + block };
      } else {
        working.unshift({ role: "system", content: block.trimStart() });
      }
    }
    counters.bootstrap = {
      id: boot.id,
      platform: boot.platform,
      outcome,
      ...(ran?.shell_exit !== undefined ? { exit: ran.shell_exit } : {}),
      bytes: snap.bytes,
      tokens: estimateTokens(block),
      truncated: snap.truncated,
      ...(ran && ran.worktree_changed !== undefined ? { worktree_changed: ran.worktree_changed } : {}),
    };
    deps.audit?.write("bootstrap", {
      role,
      id: boot.id,
      platform: boot.platform,
      outcome,
      command: boot.command === null ? null : deps.audit.action(boot.command),
      ...(ran ? { code: ran.code, bucket: mapBucket(ran.code), summary: ran.summary } : {}),
      ...(ran?.shell_exit !== undefined ? { exit: ran.shell_exit } : {}),
      bytes: snap.bytes,
      tokens: counters.bootstrap.tokens,
      truncated: snap.truncated,
      ...(ran && ran.worktree_changed !== undefined ? { worktree_changed: ran.worktree_changed } : {}),
      duration_ms: Date.now() - t0,
    });
    if (outcome === "ok") {
      say(
        paint(
          deps.ui,
          "gray",
          `    ✓ snapshot ${snap.bytes} bytes → ~${counters.bootstrap.tokens} tok in the system prompt` +
            (snap.truncated ? ` (cut at ${boot.max_bytes} bytes)` : "")
        )
      );
    } else {
      warn(
        paint(
          deps.ui,
          "yellow",
          outcome === "unavailable"
            ? `  [bootstrap] ${boot.id} declares no ${boot.platform} probes — this session runs without an environment snapshot.`
            : `  [bootstrap] ${boot.id} ${outcome} (${ran?.summary ?? ""}) — this session runs without an environment snapshot.`
        )
      );
    }
    // Declared read-only, and the stamp says otherwise: said, and recorded in
    // counters.bootstrap.worktree_changed, never fixed up behind the operator.
    if (ran?.worktree_changed === true) {
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [bootstrap] ${boot.id} changed the worktree, and a bootstrap is meant to be read-only. Check its probes.`
        )
      );
    }
    deps.progress.start(`${route.model}`);
  }

  /** What changed so far, for a hand-off: git first, then the fallbacks (takeoverChanged). */
  const handoffChangedNow = (): { changed: string[]; changedVia?: ChangedVia } => {
    const root = workRootOf(state.config);
    const git = gitChangedPaths(root);
    if (git !== null) return takeoverChanged(git, [], null);
    const now = scanBaseline ? statSnapshot(root) : null;
    return takeoverChanged(null, handoffWritten, scanBaseline && now ? statChangedPaths(scanBaseline, now) : null);
  };
  /**
   * Move the rest of this turn to the role's escalation model, if `trigger` is
   * one it declared and nothing has moved yet. Returns whether it moved.
   *
   * Once per turn, by construction: a rescue that can itself be rescued is a
   * routing loop, and the second move would hide the first in the record.
   */
  const escalateNow = (
    trigger: EscalateTrigger,
    opts: { lastNote?: string; verifyOutput?: string; detail?: "failures" | "no_progress" } = {}
  ): boolean => {
    if (!escalateDecl || escalation || !escalateDecl.on.includes(trigger)) return false;
    // At most `max_handoffs` per run (default 1), whatever the number of turns.
    if ((state.escalations ?? 0) >= escalateDecl.max_handoffs) return false;
    state.escalations = (state.escalations ?? 0) + 1;
    const keepContext = trigger === "apparatus" || escalateDecl.carry === "conversation";
    const nowMs = (deps.clock ?? Date.now)();
    const elapsedMs = Math.max(0, nowMs - (deps.deadline?.started_at ?? turnStartedAt));
    // The escalation runs on what is left of the step budget, raised only to
    // guarantee its declared floor (always needed for step_wall). Time is never
    // extended: a --deadline still means what it said.
    const floor = escalateDecl.max_steps ?? maxSteps;
    let raisedTo: number | undefined;
    if (maxTotal - steps < floor) {
      maxTotal = steps + floor;
      raisedTo = maxTotal;
    }
    if (escalateDecl.max_steps_after !== undefined) {
      const cap = steps + escalateDecl.max_steps_after;
      if (cap < maxTotal) {
        maxTotal = cap;
        raisedTo = maxTotal;
      }
    }
    let handover = "";
    if (keepContext && trigger !== "apparatus") {
      const cpText = grindOn
        ? grindState.cp
          ? `A checkpoint of an earlier answer was taken (phase ${grindState.phase}). At the end the ` +
            `final tree is scored${grindState.check ? ` with \`${grindState.check.command}\`` : ""} and the ` +
            `checkpoint is restored if the final tree scores worse.`
          : `No checkpoint has been taken yet: the first answer that comes with enough time left is checkpointed.`
        : undefined;
      handover = buildTakeoverNote({
        trigger,
        stepsUsed: steps,
        stepsLeft: Math.max(0, maxTotal - steps),
        ...handoffChangedNow(),
        checks: handoffChecks,
        ...(stopClock ? { leftS: Math.max(0, stopClock.stopAt - nowMs) / 1000 } : {}),
        ...(cpText ? { checkpoint: cpText } : {}),
        verifyOutput: opts.verifyOutput,
      });
    } else if (!keepContext) {
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      const latestLedger = [...working].reverse().find(isLegLedger)?.content;
      handover = buildHandover({
        request: typeof lastUser?.content === "string" ? lastUser.content : "",
        trigger,
        stepsUsed: steps,
        stepsLeft: Math.max(0, maxTotal - steps),
        ...handoffChangedNow(),
        checks: handoffChecks,
        ...(latestLedger ? { legLedger: latestLedger } : {}),
        recent: recentActions,
        todos: state.todos ?? [],
        lastNote: opts.lastNote,
        verifyOutput: opts.verifyOutput,
      });
    }
    escalation = {
      trigger,
      at_step: steps,
      from: { model: usedModel, endpoint: usedTarget.endpoint },
      to: { model: escalateDecl.model, endpoint: escalateDecl.endpoint },
      carried: keepContext ? "context" : "handover",
      handover_chars: handover.length,
      ...(raisedTo !== undefined ? { max_steps_total_after: raisedTo } : {}),
      ...(opts.detail ? { detail: opts.detail } : {}),
      elapsed_ms: elapsedMs,
      final_model: escalateDecl.model,
      ...(turnUsage ? { usage_before: { ...turnUsage } } : {}),
    };
    deps.audit?.write("escalation", {
      role,
      depth,
      trigger,
      at_step: steps,
      from: escalation.from,
      to: escalation.to,
      carried: escalation.carried,
      handover_chars: escalation.handover_chars,
      ...(raisedTo !== undefined ? { max_steps_total_after: raisedTo } : {}),
      ...(opts.detail ? { detail: opts.detail } : {}),
      elapsed_ms: elapsedMs,
      // The backend's count so far, all on the first model. The count after
      // the move is on the turn record (escalation.usage_after).
      ...(turnUsage ? { tokens_before: { input: turnUsage.input ?? 0, output: turnUsage.output ?? 0 } } : {}),
      // The handover text itself only under record = "full"; metadata keeps
      // its size and the decision, never content.
      handover: handover ? deps.audit.text(handover) : undefined,
    });
    deps.progress.stop();
    warn(
      paint(
        deps.ui,
        "yellow",
        `  [escalate] ${trigger} — continuing on ${escalateDecl.model} at ` +
          `${escalateDecl.endpoint || escalateDecl.url}` +
          (keepContext
            ? " with the conversation so far" + (handover ? ` and a ${handover.length}-character note` : "")
            : ` with a ${handover.length}-character handover`) +
          (raisedTo !== undefined ? ` (step ceiling set to ${raisedTo})` : "")
      )
    );
    const prevPrimaryTarget = active;
    active = escalateDecl;
    usedModel = escalateDecl.model;
    usedTarget = escalateDecl;
    if (isLocalEndpoint(prevPrimaryTarget.url) && !isLocalEndpoint(escalateDecl.url)) {
      const releaseHeaders = localReleaseAuthHeaders(prevPrimaryTarget);
      void releaseEngineSessions(state, {
        urls: [prevPrimaryTarget.url],
        ...(prevPrimaryTarget.releaseSession ? { releaseDeclaredUrls: [prevPrimaryTarget.url] } : {}),
        ...(releaseHeaders ? { headersByUrl: new Map([[prevPrimaryTarget.url, releaseHeaders]]) } : {}),
        explicitSessionId: state.sessionId,
      });
    }
    if (!keepContext) {
      const system = messages[0]?.role === "system" ? messages[0] : undefined;
      working.length = 0;
      if (system) working.push(system);
      working.push({ role: "user", content: handover });
    } else if (handover) {
      // Avoid consecutive user turns on endpoints that enforce strict role
      // alternation (e.g. escalating after a non-tool answer with carry = "conversation").
      if (working.length > 0 && working[working.length - 1]?.role === "user") {
        working.push({ role: "assistant", content: opts.lastNote?.trim() || "(escalated)" });
      }
      // On the steering channel: a user message marked [gnomon], which every
      // chat template accepts after an assistant or tool message.
      working.push({ role: "user", content: STEER_PREFIX + handover });
    }
    failStreak = 0;
    // The new model starts with clean loop-detection state: the old model's
    // repetition is not the new model's.
    recentCalls.length = 0;
    recentCallOutputs.length = 0;
    callsSinceWrite = 0;
    callsAtLastNudge = 0;
    consecutiveMalformed = 0;
    consecutiveEmpty = 0;
    consecutiveCut = 0;
    cutOut = false;
    truncationRetried = false;
    stepDownEffort = undefined;
    noneStepsThisLeg = 0;
    verifyRounds = 0;
    deps.progress.start(`${escalateDecl.model} — escalated (${trigger})`);
    return true;
  };

  /** Every return carries the escalation, completed with the final model and usage. */
  const withEscalation = (r: TurnResult): TurnResult =>
    escalation
      ? {
          ...r,
          escalation: {
            ...escalation,
            final_model: usedModel,
            ...(turnUsage ? { usage_after: usageSince(escalation.usage_before, turnUsage) } : {}),
          },
        }
      : r;

  // `--deadline`: the next fraction of the budget whose note is still unsent.
  let deadlineNoteNext = 0;
  // `[turn] deadline_note = "upfront"`: whether the budget has been stated.
  let upfrontSaid = false;
  // `[turn] deliverable_first`: the next DELIVERABLE_FIRST_AT fraction unchecked.
  let deliverableNext = 0;
  const deliverables = depth === 0 && stopClock ? deps.deliverables : undefined;
  for (;;) {
    if (deps.signal?.aborted) return cancelled();

    // `--deadline`: once the turn has used a declared fraction of its budget
    // ([turn] deadline_notes), the next request carries ONE short note of the
    // time left, on the steering channel every mid-turn message uses: a
    // system message, sent as a user message marked [gnomon] where
    // steer_role = "user". Fractions passed together send one note. The turn
    // a person asked for only: a sub-turn is part of its parent's call.
    //
    // `[turn] deliverable_first` (deliverable_first.ts) adds its own
    // fractions to the same note: at each, the outputs the task names that
    // do not exist yet are listed in it. Nothing missing, nothing is added,
    // so a turn that wrote its outputs early sees only the time notes.
    // `[turn] deadline_note = "upfront"` (long_task_profile.ts): the real
    // budget, once, on the first request of the turn a person asked for, on
    // the same steering channel; no countdown follows (`notes` is []). The
    // time is what is left until the deadline as this turn starts, which is
    // the whole budget for a single-role task and what remains for a later
    // chain stage.
    if (depth === 0 && stopClock && stopClock.style === "upfront" && !upfrontSaid) {
      upfrontSaid = true;
      const leftMs = Math.max(0, stopClock.at - (deps.clock ?? Date.now)());
      counters.deadline_upfront = 1;
      say(paint(deps.ui, "gray", `  [deadline] ${formatSpan(leftMs)} of wall time — stated once, up front`));
      working.push({ role: "system", content: upfrontBudgetText(leftMs) });
    }
    if (depth === 0 && stopClock) {
      const d = stopClock;
      const now = (deps.clock ?? Date.now)();
      const used = (now - d.started_at) / Math.max(1, d.total_ms);
      let crossed = false;
      // After a checkpoint's continuation (checkpoint_grind.ts) no countdown
      // follows: the continuation said the time once.
      const grinding = grindState.cp !== undefined;
      while (deadlineNoteNext < d.notes.length && used >= d.notes[deadlineNoteNext]!) {
        deadlineNoteNext++;
        if (!grinding) crossed = true;
      }
      let missing: string[] = [];
      if (deliverables) {
        let at: number | undefined;
        while (deliverableNext < DELIVERABLE_FIRST_AT.length && used >= DELIVERABLE_FIRST_AT[deliverableNext]!) {
          at = DELIVERABLE_FIRST_AT[deliverableNext++]!;
        }
        if (at !== undefined && deliverables.paths.length > 0) {
          missing = missingDeliverables(deliverables.paths, deliverables.root);
          deps.audit?.write("deliverable_first", {
            event: "check",
            at,
            step: steps,
            used: Math.round(used * 1000) / 1000,
            named: deliverables.paths,
            missing,
            noted: missing.length > 0,
          });
          if (missing.length > 0) {
            counters.deliverable_first_notes = (counters.deliverable_first_notes ?? 0) + 1;
            say(paint(deps.ui, "gray", `  [deadline] ${missing.length} named output(s) not written yet — noting it`));
          }
        }
      }
      if (crossed || missing.length > 0) {
        const left = Math.max(0, d.stopAt - now);
        if (crossed) {
          counters.deadline_notes = (counters.deadline_notes ?? 0) + 1;
          say(paint(deps.ui, "gray", `  [deadline] ${formatSpan(left)} left of ${formatSpan(d.total_ms)} — noting it`));
        }
        // The wording is `[turn] deadline_note` (long_task_profile.ts):
        // "plan" is the text §31 always sent, byte for byte. "none" has no
        // time note (no fraction is crossed), so only a missing output is
        // said, with no countdown before it.
        const style = d.style ?? "plan";
        working.push({
          role: "system",
          content:
            style === "none" || style === "upfront" || grinding
              ? deliverableNote(missing, "continue")
              : deadlineNoteText(style, formatSpan(left), formatSpan(d.total_ms)) +
                (missing.length > 0 ? ` ${deliverableNote(missing, style)}` : ""),
        });
      }
    }

    let burstTarget: RouteTarget | undefined;
    if (pendingQueueDepth !== undefined || pendingQueueMs !== undefined) {
      const qd = pendingQueueDepth;
      const qm = pendingQueueMs;
      pendingQueueDepth = undefined;
      pendingQueueMs = undefined;
      const depthHigh = qd !== undefined && escalateDecl !== undefined && qd >= escalateDecl.queue_depth_threshold;
      const msHigh =
        qm !== undefined &&
        escalateDecl?.queue_ms_threshold !== undefined &&
        qm >= escalateDecl.queue_ms_threshold;
      if (escalateDecl?.on.includes("queue_depth") && (depthHigh || msHigh)) {
        consecutiveHighQueue++;
        if (consecutiveHighQueue >= QUEUE_DEPTH_STREAK) {
          consecutiveHighQueue = 0;
          if (escalateDecl.queue_burst_max > 0) {
            if (!escalation && queueBurstsUsed < escalateDecl.queue_burst_max) {
              queueBurstsUsed++;
              counters.queue_bursts = queueBurstsUsed;
              burstTarget = escalateDecl;
              say(
                paint(
                  deps.ui,
                  "gray",
                  `  [escalate] queue pressure (${qd !== undefined ? `depth=${qd}` : ""}${qd !== undefined && qm !== undefined ? ", " : ""}${qm !== undefined ? `queue_ms=${Math.round(qm)}` : ""}) — single-turn burst ${queueBurstsUsed}/${escalateDecl.queue_burst_max} to ${escalateDecl.model}`
                )
              );
              deps.audit?.write("escalation", {
                role,
                trigger: "queue_depth",
                mode: "burst",
                burst: queueBurstsUsed,
                max_bursts: escalateDecl.queue_burst_max,
                from_model: route.model,
                to_model: escalateDecl.model,
                step: steps,
                ...(qd !== undefined ? { queue_depth: qd } : {}),
                ...(qm !== undefined ? { queue_ms: qm } : {}),
              });
            }
          } else {
            escalateNow("queue_depth");
          }
        }
      } else {
        consecutiveHighQueue = 0;
      }
    }

    const kvPressureHit =
      compactOnKvPct !== undefined &&
      (pendingKvStatus === "critical" ||
        pendingKvStatus === "pressure" ||
        (pendingKvPct !== undefined && pendingKvPct >= compactOnKvPct));
    const kvPctSnapshot = pendingKvPct;
    const kvStatusSnapshot = pendingKvStatus;
    pendingKvPct = undefined;
    pendingKvStatus = undefined;
    const kvCooldownOk =
      steps - lastKvTrimStep >= KV_COMPACT_COOLDOWN_STEPS ||
      (kvStatusSnapshot === "critical" && steps > lastKvTrimStep);
    const kvGrowthOk = working.length >= Math.max(6, lastKvTrimMsgs + 2);
    if (kvPressureHit && kvCooldownOk && kvGrowthOk) {
      const kvPct = kvPctSnapshot ?? (kvStatusSnapshot === "critical" ? 95 : compactOnKvPct);
      const next = escalation ? active : onFallback && route.fallback ? route.fallback : route.target;
      const estBefore = estOf(working, next);
      let prefixSpilled = false;
      if (kvStatusSnapshot !== "critical") {
        const spill = spillTailToolOutputsForKv(working);
        if (spill.spilled > 0) {
          const estAfterSpill = estOf(working, next);
          const savedTok = Math.max(0, estBefore - estAfterSpill);
          if (savedTok >= Math.max(128, Math.floor(estBefore * 0.2))) {
            prefixSpilled = true;
            lastKvTrimStep = steps;
            lastKvTrimMsgs = working.length;
            ledger.trimmed(working, {
              why: "kv_pressure",
              dropped: 0,
              before: estBefore,
              after: estAfterSpill,
              budget: estAfterSpill,
            });
            say(
              paint(
                deps.ui,
                "gray",
                `  [context] KV cache at ${kvPct}% (>= ${compactOnKvPct}%) — prefix-preserving spill compacted ` +
                  `${spill.spilled} tail tool result(s) (~${savedTok} tok, prefix preserved)`
              )
            );
          }
        }
      }
      if (!prefixSpilled) {
        const legB = legBudget(resolveContext(config, next).max_context_tokens);
        const budget = Math.max(512, Math.min(legB, Math.floor(estBefore * 0.6)));
        const before = working.length;
        const trimmed = trimWorking(working, budget, tokOptsFor(next), digestOn);
        if (trimmed.dropped > 0) {
          working.length = 0;
          working.push(...trimmed.messages);
          lastKvTrimStep = steps;
          lastKvTrimMsgs = working.length;
          noteDigest(trimmed);
          ledger.trimmed(working, {
            why: "kv_pressure",
            dropped: trimmed.dropped,
            before: estBefore,
            after: estOf(working, next),
            budget,
          });
          if (legLedgerOn) {
            for (let k = working.length - 1; k >= 0; k--) {
              if (isLegLedger(working[k]!)) working.splice(k, 1);
            }
            working.push({
              role: "system",
              content: buildLegLedger({
                leg,
                stepsUsed: steps,
                stepsLeft: Math.max(0, maxTotal - steps),
                ...handoffChangedNow(),
                checks: handoffChecks,
                todos: state.todos ?? [],
                ...(grindState.cp
                  ? { checkpoint: `A checkpoint of an earlier answer was saved (phase ${grindState.phase}).` }
                  : {}),
              }),
            });
            counters.leg_ledger_updates = (counters.leg_ledger_updates ?? 0) + 1;
          }
          say(
            paint(
              deps.ui,
              "gray",
              `  [context] KV cache at ${kvPct}% (>= ${compactOnKvPct}%) — compacted ${trimmed.dropped} ` +
                `of ${before} steps of working context`
            )
          );
        }
      }
    }

    // One masking batch before the call, or none. Batches only, never one
    // result per call: between two batches the request grows only at its
    // end, so the endpoint's cached prefix stays valid (context_hygiene.ts).
    if (mask) {
      const next = escalation ? active : onFallback && route.fallback ? route.fallback : route.target;
      const window = resolveContext(config, next).max_context_tokens;
      const batch = maskObservations(working, observations, mask, window, lastChangeSeq, tokOptsFor(next));
      if (batch) {
        const m = counters.masking!;
        m.batches++;
        m.observations += batch.masked;
        m.tokens_saved += batch.tokens_saved;
        say(
          paint(
            deps.ui,
            "gray",
            `  [context] masked ${batch.masked} older tool result(s), ~${batch.tokens_saved} tok ` +
              `(batch ${m.batches}, ~${batch.tokens_before} → ~${batch.tokens_after} of ${window})`
          )
        );
        deps.audit?.write("context_mask", {
          role,
          batch: m.batches,
          step: steps,
          masked: batch.masked,
          tokens_saved: batch.tokens_saved,
          tokens_before: batch.tokens_before,
          tokens_after: batch.tokens_after,
          window,
          first_index: batch.first_index,
        });
      }
    }

    // Before the request goes out: when the estimate of what is about to be sent
    // exceeds the window, trim first rather than wait for the provider to refuse
    // it (and a request, a retry and a trim later, send it again). Only against
    // a window that is KNOWN: declared, or read from the endpoint by "auto".
    // `max_context_tokens_source = "default"` is a guess, often a local-sized
    // 65536 under a model with hundreds of thousands, and trimming a hosted run
    // harder on a guess is exactly what the per-endpoint window exists to stop;
    // there the checkpoint and the overflow retry stay the only decision points.
    {
      const next = escalation ? active : onFallback && route.fallback ? route.fallback : route.target;
      refreshSettledWindow(next);
      if (windowKnown(next)) {
        const window = resolveContext(config, next).max_context_tokens;
        // The estimate runs low against real tokenizers (~1.4x), so against a
        // known window it is scaled: by the measured ratio once a response with
        // usage has been seen here, else by PRE_CALL_SAFETY (mediators.ts).
        const { budget, ratio, basis } = ledger.knownTrim(legBudget(window), next, true);
        const est = estOf(working, next);
        if (est * (ratio ?? 1) > window) {
          const trimmed = trimWorking(working, budget, tokOptsFor(next), digestOn);
          if (trimmed.dropped > 0) {
            working.length = 0;
            working.push(...trimmed.messages);
            noteDigest(trimmed);
            ledger.trimmed(working, {
              why: "pre_call",
              dropped: trimmed.dropped,
              before: est,
              after: estOf(working, next),
              budget,
              ...(ratio !== undefined ? { ratio } : {}),
              ...(basis !== undefined ? { basis } : {}),
            });
            say(
              paint(
                deps.ui,
                "gray",
                `  [context] the next request (~${est} tok) was over the ${window}-token window — ` +
                  `dropped ${trimmed.dropped} older message(s) before sending it`
              )
            );
          }
        }
      }
    }

    let result: InferenceResult;
    if (escalation) {
      // Escalated: the rest of the turn is on the escalation model, and the
      // primary's fallback no longer applies.
      usedModel = active.model;
      usedTarget = active;
      result = await call(active);
    } else if (burstTarget) {
      // Single-turn queue burst: route this call only without spending max_handoffs.
      usedModel = burstTarget.model;
      usedTarget = burstTarget;
      result = await call(burstTarget);
    } else if (onFallback && route.fallback) {
      usedModel = route.fallback.model;
      usedTarget = route.fallback;
      result = await call(route.fallback);
    } else {
      result = await call(route.target);
      usedModel = route.model;
    }
    // The reply's tokens are in the turn's usage now; the record says so.
    live?.step();

    if (deps.signal?.aborted) return cancelled();

    if (result.code !== 0 && route.fallback && !onFallback && !escalation) {
      // Announced on the spinner ONLY, until 2026-09-05. `progress.update` is
      // overwritten by the very next frame, and `gnomon task` in a script has
      // no scrollback to overwrite — so the single most consequential thing
      // that can happen to a turn, "you are not talking to the model you
      // declared", left no trace a person could find afterwards. Said, and
      // recorded, and the spinner still updates because it is the fastest
      // signal for someone watching.
      deps.progress.stop();
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] ${route.target.endpoint || route.target.url} did not answer ` +
            `— falling back to ${route.fallback.model} at ` +
            `${route.fallback.endpoint || route.fallback.url}.`
        )
      );
      recordDegradation(deps.audit, {
        id: "endpoint_fallback",
        declared: `${route.model} at ${route.target.endpoint || route.target.url}`,
        actual: `${route.fallback.model} at ${route.fallback.endpoint || route.fallback.url}`,
        detail: { primary_code: result.code },
      });
      deps.progress.update(
        `${route.fallback.model} — primary unavailable, falling back`
      );
      usedModel = route.fallback.model;
      // The turn record used to name `route.target` unconditionally, so a
      // fallback turn was filed under the model that answered and the endpoint
      // that did not. `endpoint_url` exists precisely so the trail can tell two
      // runs that reached different servers apart (docs/EVIDENCE.md, Rule 1
      // caveat), and this path defeated it.
      usedTarget = route.fallback;
      result = await call(route.fallback);
      if (deps.signal?.aborted) return cancelled();
      if (result.code === 0) {
        onFallback = true;
        warn(
          paint(
            deps.ui,
            "gray",
            `  [endpoint] staying on ${route.fallback.model} for the rest of this turn.`
          )
        );
      }
    }

    // apparatus: the endpoint is down after retries (and after any fallback).
    // Not the same as fallback: this moves the REST of the turn, once, and
    // carries the conversation, since the first model was not stuck.
    if (result.code !== 0 && mapBucket(result.code) === "apparatus_failure" && escalateNow("apparatus")) {
      result = await call(active);
      usedModel = active.model;
      if (deps.signal?.aborted) return cancelled();
    }

    code = worse(code, result.code);

    // Two ways a reply arrives readable but not as sent. Both used to pass in
    // silence (gnomon chaos: schema.content, corrupt.stream). Said, not acted
    // on: the reply is still the best one there is.
    if (result.contentParts && !saidContentParts) {
      saidContentParts = true;
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] ${usedModel} sent its content as an array of content parts, not a string — ` +
            `read as the text of its parts (said once per turn)`
        )
      );
    }
    if (result.droppedChunks) {
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [endpoint] ${result.droppedChunks} streamed chunk(s) from ${usedModel} were not valid JSON ` +
            `and were dropped — the reply may be missing text`
        )
      );
    }
    if (
      result.code === 0 &&
      result.streamDecodeMs !== undefined &&
      result.streamDecodeMs >= 1000 &&
      result.streamTps !== undefined
    ) {
      const minTps = active.minStreamTps ?? 8;
      if (minTps > 0 && result.streamTps < minTps) {
        counters.slow_streams = (counters.slow_streams ?? 0) + 1;
        if (!saidSlowStream) {
          saidSlowStream = true;
          warn(
            paint(
              deps.ui,
              "yellow",
              `  [endpoint] ${usedModel} streamed slowly at ${result.streamTps.toFixed(1)} tok/s ` +
                `(below ${minTps} tok/s throughput floor over ${(result.streamDecodeMs / 1000).toFixed(1)}s — ` +
                `said once per turn; counters.slow_streams counts them)`
            )
          );
        }
      }
    }

    // Two things a reply can say about the request it answers, both invisible
    // in the reply itself. Said, not acted on.
    //
    // The endpoint reported reusing none of a prefix it had just been sent
    // (gnomon chaos: cache_miss; report RS5, a 40k re-prefill at 33-40 s on
    // GB10). Every one counted; said once per model per session.
    const misses = ledger.takeCacheMisses();
    if (misses) {
      counters.prefix_cache_misses = (counters.prefix_cache_misses ?? 0) + misses.n;
      const told = (state.cacheMissSaid ??= []);
      if (!saidCacheMiss && !told.includes(usedModel)) {
        saidCacheMiss = true;
        told.push(usedModel);
        for (const row of cacheMissNotice(usedModel, misses.last.reusable, terminalWidth())) warn(paint(deps.ui, "yellow", row));
      }
    }
    // The reply to a late-system hand-back is the answer that was handed
    // back, word for word: the hand-back changed nothing. gnomon cannot see
    // the template, so this names the likely cause rather than asserting it;
    // a model can also ignore a message it was shown.
    const handedBack = systemHandBack;
    systemHandBack = null;
    if (
      handedBack &&
      result.code === 0 &&
      result.toolCalls.length === 0 &&
      result.content.trim() !== "" &&
      result.content.trim() === handedBack.answer
    ) {
      counters.handback_unheeded = (counters.handback_unheeded ?? 0) + 1;
      if (!saidHandBackUnheeded) {
        saidHandBackUnheeded = true;
        warn(
          paint(
            deps.ui,
            "yellow",
            `  [endpoint] ${usedModel} gave the same answer, word for word, after the ${handedBack.stage.replace("_", " ")} ` +
              `hand-back, which went out as a late system message — the chat template may have dropped it. ` +
              `If it did, declare steer_role = "user" on the endpoint (said once per turn; counters.handback_unheeded counts them)`
          )
        );
      }
    }

    // A turn with no tool calls AND no text is not an answer. It was recorded as
    // stop_reason "answered", which is how a loop that gave up got counted as a
    // model that concluded. Re-prompt once — as a user turn, because the only
    // mid-conversation system injection in a bench run is the nudge, and that is
    // exactly where these clustered — then terminate honestly if it repeats.
    //
    // Deliberately NOT bucketed as apparatus_failure: that would reclassify a
    // large share of trials and move the reported score with no behaviour
    // change. stop_reason is a separate axis from the bucket. Record it, do not
    // launder it.
    // A completion the backend cut off at the token limit is not a finished
    // answer, and finish_reason was parsed, returned, and then read by nothing:
    // "length" took the ordinary terminal branch and was recorded as
    // stop_reason "answered". Ask once for the rest, bounded like the blank
    // retry, then let it stand rather than looping.
    lastFinishReason = result.finishReason;

    // The provider refused to complete the reply (Anthropic stop_reason
    // "refusal", an OpenAI-shaped finish_reason "content_filter"). It is not an
    // empty completion: "Answer now: say what you did" made a model that had
    // been refused write a status summary, and the turn ended "answered" with no
    // work done (R65, 2026-11). Ask once more, plainly, as if nothing had
    // happened; a second refusal in a row ends the turn honestly.
    if (result.code === 0 && result.toolCalls.length === 0 && isProviderRefusal(result.finishReason)) {
      counters.provider_refusals = (counters.provider_refusals ?? 0) + 1;
      consecutiveRefusals++;
      if (consecutiveRefusals <= 1 && steps < maxTotal) {
        warn(paint(deps.ui, "yellow", `  [loop] provider refused (${result.finishReason}) — retrying once`));
        working.push({ role: "user", content: "Continue with the task." });
        continue;
      }
      providerRefused = true;
      warn(paint(deps.ui, "yellow", `  [loop] provider refused again (${result.finishReason}) — stopping`));
      result = {
        ...result,
        code: 12,
        content:
          `The provider refused to complete this request (finish: ${result.finishReason}) twice in a row, ` +
          `so the turn stopped without an answer.`,
      };
    } else if (result.code === 0) {
      consecutiveRefusals = 0;
    }

    // `[turn] max_reasoning_tokens_without_action` (think_cap.ts): the reply
    // was stopped mid-stream for thinking past the cap with nothing to show.
    // Its reasoning is not echoed (it is the problem); one short note asks for
    // a script or a command instead, and the model is asked again.
    if (result.code === 0 && result.thinkCut) {
      consecutiveThinkCuts++;
      const tc = counters.think_cap!;
      tc.cuts++;
      tc.tokens_at_cut.push(result.thinkCut.tokens);
      deps.audit?.write("think_cap", {
        role,
        step: steps,
        cap: thinkCap,
        reasoning_tokens: result.thinkCut.tokens,
        reasoning_chars: result.thinkCut.chars,
        consecutive: consecutiveThinkCuts,
        rearmed: consecutiveThinkCuts < loop.max_consecutive_malformed,
        model: usedModel,
      });
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [loop] reasoning passed ${thinkCap} tokens with no tool call — stopped it, asking for a script or a command`
        )
      );
      working.push({ role: "user", content: thinkCapNote(thinkCap!) });
      continue;
    }
    consecutiveThinkCuts = 0;

    // Set when a reply with no usable tool call arrives and the repair budget
    // is spent. The turn then ends through the same no-tools wrap-up as the
    // stall and the wall, recorded as stop_reason "malformed".
    let malformedOut = false;
    // One repair turn for a reply that offered no usable tool call, while the
    // count and the step budget allow. False means the budget is spent.
    const repairMalformed = (what: string): boolean => {
      consecutiveMalformed++;
      counters.malformed_tool_calls = (counters.malformed_tool_calls ?? 0) + 1;
      if (consecutiveMalformed > loop.max_consecutive_malformed || steps >= maxTotal) {
        malformedOut = true;
        return false;
      }
      // `warn`, not `say`: a repair turn is a fault the run recovered from, and
      // on `gnomon task --json` `say` is closed (see announceRetry).
      warn(
        paint(
          deps.ui,
          "yellow",
          `  [loop] ${what} — asking the model to re-issue it ` +
            `(${consecutiveMalformed}/${loop.max_consecutive_malformed})`
        )
      );
      return true;
    };

    // The endpoint could not parse the call the model wrote. Nothing reached a
    // tool and there is no assistant message to echo, so the server's own
    // reason is the whole of the repair prompt.
    if (result.code === 0 && result.toolCallUnparsed !== undefined) {
      if (repairMalformed("the endpoint could not parse the model's tool call")) {
        working.push({
          role: "user",
          content:
            `Your last reply contained a tool call the endpoint could not parse, so ` +
            `nothing ran. The server said: ${result.toolCallUnparsed}\n\n` +
            `Re-issue the call as a proper tool call whose arguments are one JSON ` +
            `object, or if you are finished, answer in plain prose with no markup.`,
        });
        continue;
      }
    }

    // Once per stretch of no progress, not once per turn. Now that every call
    // carries an output limit, a long turn can meet it more than once, and a
    // spent once-per-turn latch let the second cut-off reply stand as the
    // answer. A reply that calls a tool is progress and re-opens the latch; a
    // cut-off straight after a cut-off still stands, so this cannot loop.
    const cutCalls =
      result.code === 0 && result.finishReason === "length"
        ? result.toolCalls.filter((c) => ARGS_TRUNCATED in c.args)
        : [];
    if (result.code === 0 && result.toolCalls.length > 0 && cutCalls.length === 0) {
      truncationRetried = false;
      consecutiveCut = 0;
      if (stepDownEffort === "none" && usedTarget.reasoningEffort !== "none" && noneStepsThisLeg < 2) {
        stepDownEffort = "low";
      }
    }
    // A streak is replies in a row the output limit cut off. Any reply it did
    // not cut ends one, including one that called no tool -- a blank reply,
    // or tool-call markup -- that is re-asked below and so does not end the
    // turn. The re-ask is then allowed again for the next streak: before
    // v0.4.3 only a usable tool call re-opened it, so cut, blank, cut ended
    // the turn on the second cut as `truncated`. A cut straight after a
    // re-asked cut still stands, so this cannot loop (P2G41's two `truncated`
    // cells were that case, two cuts in a row, and still end the same way).
    else if (result.code === 0 && result.finishReason !== "length") {
      truncationRetried = false;
    }
    const limitNow = adaptOutputLimit(state, usedTarget).maxTokens ?? 0;
    const where = limitNow > 0 ? ` (max_tokens = ${limitNow})` : "";

    // A tool call the output limit cut off mid-arguments: nothing ran. Told
    // "transport truncation, send the same call again", as a cut-off from the
    // wire is, the model sent the same call again and was cut at the same
    // place, twice, and the turn ended malformed -- a 30 KB write after 9k
    // tokens of thinking, under a limit that counts the thinking. It is not
    // malformed and the same call cannot pass. So the limit is named and the
    // work asked for in parts. Bounded by [turn] max_consecutive_malformed
    // cut-offs in a row with no usable call between; past that the turn ends
    // through the wrap-up as "truncated", never in a loop. The cut call is not
    // echoed back: no tool result answers it, and half a JSON argument
    // teaches nothing.
    if (cutCalls.length > 0) {
      consecutiveCut++;
      if (consecutiveCut <= loop.max_consecutive_malformed && steps < maxTotal) {
        const name = cutCalls[0]!.name || "tool";
        warn(
          paint(
            deps.ui,
            "yellow",
            `  [loop] a ${name} call was cut off at the output limit${where} — asking for it in parts ` +
              `(${consecutiveCut}/${loop.max_consecutive_malformed})`
          )
        );
        working.push({
          role: "user",
          content:
            `Your last reply reached the output limit${where} in the middle of a ${name} call, so ` +
            `the call was cut off and nothing ran. Your thinking counts toward that limit. Send ` +
            `the work in smaller parts: write the first part of the file now and add the rest ` +
            `with further calls, each well under the limit, and keep the thinking before each ` +
            `call short.`,
        });
        continue;
      }
      if (escalateNow("truncated", { lastNote: result.content || lastRationale })) {
        consecutiveCut = 0;
        truncationRetried = false;
        continue;
      }
      cutOut = true;
    }

    const lengthWithoutTools =
      result.code === 0 && result.toolCalls.length === 0 && result.finishReason === "length";
    const spentOnThinking = lengthWithoutTools && (!result.content.trim() || result.reasoningOnly === true);
    const nextStepDown =
      spentOnThinking && (usedTarget.kind ?? "ollama") !== "ollama"
        ? stepDownReasoningEffort(stepDownEffort ?? usedTarget.reasoningEffort)
        : undefined;

    if (
      lengthWithoutTools &&
      steps < maxTotal &&
      (!truncationRetried || nextStepDown !== undefined)
    ) {
      truncationRetried = true;
      // Nothing visible came back: the reasoning spent the whole limit. Asking
      // it to "continue" would continue the thinking, which is the problem.
      // `reasoningOnly` is the same case where the reasoning was handed up as
      // the content -- a streamed reply cannot tell an empty content from a
      // missing one -- and echoing that back as the model's answer, with
      // "continue from where it stopped", is what P2G's runs were sent.
      let steppedTo: ReasoningEffort | undefined;
      if (nextStepDown) {
        stepDownEffort = nextStepDown;
        if (nextStepDown === "none") noneStepsThisLeg++;
        steppedTo = nextStepDown;
        counters.reasoning_effort_stepdowns = (counters.reasoning_effort_stepdowns ?? 0) + 1;
      }
      warn(
        paint(
          deps.ui,
          "yellow",
          spentOnThinking
            ? `  [loop] the reply hit the output limit${where} before any answer — asking for a shorter one` +
              (steppedTo ? ` (stepping reasoning_effort down to "${steppedTo}")` : "")
            : `  [loop] the reply was cut off at the output limit${where} — asking for the rest`
        )
      );
      if (!spentOnThinking) {
        working.push({
          role: "assistant",
          content: result.content,
          ...replayFields(result),
        });
      }
      working.push({
        role: "user",
        content: spentOnThinking
          ? `Your last reply reached the output limit${where} while still thinking, so ` +
            `nothing came back: no answer and no tool call. Think less this time. ` +
            `Make the next tool call now, or answer in a few sentences.`
          : `That reply was cut off at the output limit${where}. Continue from exactly where ` +
            `it stopped, or if the work is done, say so briefly. If you were writing a ` +
            `long file, write it in parts.`,
      });
      continue;
    }

    if (
      lengthWithoutTools &&
      truncationRetried &&
      escalateNow("truncated", { lastNote: result.content || lastRationale })
    ) {
      truncationRetried = false;
      continue;
    }

    // A model writing its tool call out as text has not answered either.
    //
    // Re-asked up to `[turn] max_consecutive_malformed` times, then ended as
    // "malformed" through the no-tools wrap-up. It used to be re-asked once per
    // turn and then allowed to stand as `answered`, markup and all -- annotated
    // as unreliable in the text while the record said the turn concluded.
    //
    // The markup is NOT parsed into a call and run. That would be the harness
    // deciding what a model meant from text it did not send as a call, then
    // acting on it with write access; the fix for a template mismatch is the
    // endpoint `kind` or the model's template, and the annotation says so.
    if (
      !malformedOut &&
      result.code === 0 &&
      result.toolCalls.length === 0 &&
      looksLikeTextToolCall(result.content)
    ) {
      counters.text_tool_calls = (counters.text_tool_calls ?? 0) + 1;
      if (
        repairMalformed(
          "the reply contained tool-call markup, not a tool call — the model's " +
            "template may not match this endpoint's tool protocol"
        )
      ) {
        working.push({
          role: "assistant",
          content: result.content,
          ...replayFields(result),
        });
        working.push({
          role: "user",
          content:
            `That reply contained tool-call markup as text rather than an actual tool call. ` +
            `If you need a tool, call it properly. If you are finished, answer in plain prose ` +
            `with no markup.`,
        });
        continue;
      }
    }

    if (
      !malformedOut &&
      result.code === 0 &&
      result.toolCalls.length === 0 &&
      !result.content.trim()
    ) {
      // Ending here while the budget is largely unspent is the single path that
      // produced the whole residual gap against the peer harness: three tasks
      // died on nudge -> blank -> bucket, and one of them was cut off 19 calls
      // before the point where its own model starts writing. A blank reply is
      // the cheapest event in the loop; the budget is the expensive thing, and
      // forfeiting the second to avoid the first is the wrong trade.
      //
      // So retry while there is budget to retry into, bounded by consecutive
      // blanks rather than by a once-per-nudge latch. Any real work resets the
      // count, so the bound only ever fires on a model that has genuinely
      // stopped producing -- and each re-ask is worded differently, because
      // repeating the identical prompt is what makes an identical blank likely.
      consecutiveEmpty++;
      if (consecutiveEmpty <= loop.max_consecutive_empty && steps < maxTotal) {
        const asks = [
          `Your last reply contained no tool calls and no text. Answer now: ` +
            `say what you did, or say plainly what blocked you and why.`,
          `Still nothing came back. You have ${maxTotal - steps} steps left. ` +
            `Take one concrete action towards the task, or state the specific ` +
            `obstacle stopping you.`,
          `Reply with text this time, not a tool call: what is the current ` +
            `state of the work, and what is the next thing that needs doing?`,
        ];
        warn(
          paint(
            deps.ui,
            "yellow",
            `  [loop] empty completion ${consecutiveEmpty}/${loop.max_consecutive_empty} — ` +
              `asking again (${maxTotal - steps} steps left)`
          )
        );
        working.push({
          role: "user",
          content: asks[Math.min(consecutiveEmpty - 1, asks.length - 1)]!,
        });
        continue;
      }
      emptyTerminus = true;
    } else if (result.code === 0) {
      // Progress of any kind clears the streak: the bound is on consecutive
      // blanks, not on blanks per turn.
      consecutiveEmpty = 0;
    }

    // A context overflow is recoverable, and the remedy is two lines away.
    //
    // 13 means the prompt did not fit. It is deliberately not retried, because
    // resending the same oversized prompt fails identically -- but the loop then
    // fell straight into the terminal branch and threw the turn's entire
    // accumulated work away, while holding trimWorking, which exists precisely
    // to make the prompt smaller. The trim otherwise runs only at a leg
    // checkpoint, so a long first leg can overflow before it is ever consulted.
    //
    // Shrink hard and try again. Guarded by a latch so a prompt that is too
    // large even when trimmed cannot loop: a second trim needs a step of
    // progress since the first.
    if (result.code === 13 && steps > overflowTrimmedAt && steps < maxTotal) {
      overflowTrimmedAt = steps;
      // Half the window of the endpoint answering, at least 1024; divided by
      // the measured ratio only under token_estimate = "calibrated".
      const { budget, ratio } = ledger.trimBudget(
        overflowBudget(resolveContext(config, usedTarget).max_context_tokens),
        usedTarget
      );
      const trimmed = trimWorking(working, budget, tokOptsFor(usedTarget), digestOn);
      if (trimmed.dropped > 0) {
        const estBefore = estOf(working, usedTarget);
        working.length = 0;
        working.push(...trimmed.messages);
            noteDigest(trimmed);
        ledger.trimmed(working, {
          why: "overflow",
          dropped: trimmed.dropped,
          before: estBefore,
          after: estOf(working, usedTarget),
          budget,
          ...(ratio !== undefined ? { ratio } : {}),
        });
        say(
          paint(
            deps.ui,
            "yellow",
            `  [context] the prompt did not fit — dropped ${trimmed.dropped} older message(s) and retrying once`
          )
        );
        continue;
      }
    }

    if (!malformedOut && (result.code !== 0 || result.toolCalls.length === 0)) {
      // A reply the model meant as an answer is a usable reply.
      consecutiveMalformed = 0;
      // The answer's own reasoning, in the trace like every step's. Inline
      // markup is drawn with the answer at the top level (renderExchange); the
      // provider's channel was drawn nowhere, so a reasoning model's final
      // thinking was never seen. A sub-turn's answer is not drawn at all, so
      // it shows both.
      if (result.code === 0 && (deps.ui.cot === "full" || deps.ui.cot === "think" || deps.ui.cot === "work")) {
        const finalReasoning = reasoningOf(
          result.reasoning,
          depth > 0 ? splitThinking(result.content ?? "").think : ""
        );
        if (finalReasoning) sayReasoning(finalReasoning);
      }
      // The turn is about to end. If the surface declared a check and this
      // turn changed files, run it before letting the answer stand — a model
      // that reports success is reporting a belief, and the check is the only
      // thing in the loop that can contradict it.
      //
      // The check runs through the ordinary bash tool, so bash_deny, the
      // sandbox level and the tool timeout all apply to it unchanged. It is
      // not a privileged escape hatch.
      // The end-of-turn pipeline. The model answered; before the answer
      // stands, each end-of-turn check is asked in one fixed order, and the
      // first that hands the turn back wins: the declared [verify] check (and
      // test_must_fail_first), the todo gate, the completion gate, the finish
      // gate. A hand-back is the rejected answer followed by one message; the
      // stage says which role that message goes out in. One place, so a new
      // check is a new stage rather than another early `continue` somewhere
      // in the answer path. (A cut-off reply's re-ask and the idle nudge are
      // not here: they act before a turn has answered.)
      const endRequireChange = async (): Promise<EndOfTurnHandBack | null> => {
        // Opt-in `[verify] require_change = true` (#273): a write-capable role
        // (holding write or edit) whose turn ends with an unchanged worktree is
        // handed back once (unless it was offered no tools at all), then stops
        // on the refusal floor as `stop_reason: "no_change"` (code 4, exit 2).
        const declaredTools = Array.isArray(config.roles[role]?.tools) ? config.roles[role]!.tools! : [];
        const writeCapable =
          offered.has("write") ||
          offered.has("edit") ||
          declaredTools.includes("write") ||
          declaredTools.includes("edit");
        const changedSomething = touchedFiles || shellTouchedWorktree || shellMayHaveTouched;
        if (
          !requireChangeOn ||
          !writeCapable ||
          sub?.readOnly ||
          result.code !== 0 ||
          providerRefused ||
          emptyTerminus ||
          lastFinishReason === "length" ||
          changedSomething
        ) {
          return null;
        }
        if (!noChangeHandedBack && offered.size > 0) {
          noChangeHandedBack = true;
          deps.progress.stop();
          say(paint(deps.ui, "yellow", `  ⚙ verify — no files changed in the worktree; handing back once`));
          toolLog.push("verify — no worktree change (handed back)");
          return {
            stage: "verify",
            role: "user",
            content:
              "[gnomon] No files were changed in the worktree. Carry out the requested changes using your tools rather than describing them, then answer again.",
          };
        }
        noChangeStopped = true;
        deps.progress.stop();
        warn(
          paint(
            deps.ui,
            "yellow",
            offered.size === 0
              ? `  ⚙ verify — no files changed and this role was offered no tools; stopping as no_change`
              : `  ⚙ verify — still no files changed after hand-back; stopping as no_change`
          )
        );
        toolLog.push("verify — no worktree change (stopped as no_change)");
        return null;
      };
      const endRequireExecAfterWrite = async (): Promise<EndOfTurnHandBack | null> => {
        if (
          !requireExecAfterWriteOn ||
          !writeSinceLastExec ||
          unverifiedWriteHandedBack ||
          !offered.has("bash") ||
          sub?.readOnly ||
          result.code !== 0 ||
          providerRefused ||
          emptyTerminus ||
          lastFinishReason === "length"
        ) {
          return null;
        }
        unverifiedWriteHandedBack = true;
        deps.progress.stop();
        say(paint(deps.ui, "yellow", `  ⚙ verify — files edited without running a verification command; handing back once`));
        toolLog.push("verify — edited without verification command (handed back)");
        return {
          stage: "verify",
          role: "user",
          content:
            STEER_PREFIX +
            "You edited files without running a verification command afterwards. Run a command (tests, linter, or boundary self-check) to verify your changes actually work, then answer again.",
        };
      };
      const endVerify = async (): Promise<EndOfTurnHandBack | null> => {
        const gateApplies =
          verify !== null &&
          !sub?.readOnly &&
          result.code === 0 &&
          steps > 0 &&
          verifyRounds < verify.max_rounds &&
          (verify.after === "always" ||
            touchedFiles ||
            // "change": the same question asked of the tree rather than of the
            // tool name, so heredoc and sed -i work is checked too, while a
            // question-only turn that moved nothing is not charged a full suite.
            // A shell call the stamp could not see counts: "moved nothing" has
            // to be known to skip a check, not assumed.
            (verify.after === "change" && (shellTouchedWorktree || shellMayHaveTouched)));

        // The gate did not apply, and the reason is one the operator would want
        // to know: the surface declared a check, the turn changed the worktree,
        // and the check did not run because the change came through the shell.
        // Found 2026-09-05 by benchmarks/greenfield-spec, whose whole arm was
        // measuring a mechanism that was not running.
        if (
          verify !== null &&
          !gateApplies &&
          verify.after === "write" &&
          !touchedFiles &&
          shellTouchedWorktree &&
          result.code === 0 &&
          steps > 0 &&
          verifyRounds < verify.max_rounds
        ) {
          deps.progress.stop();
          warn(
            paint(
              deps.ui,
              "yellow",
              `  ⚙ verify — NOT RUN. This turn changed files only through the shell, ` +
                `and [verify] after = "write" counts write/edit. Set after = "change" ` +
                `to check every turn that changed a file by any route.`
            )
          );
          recordDegradation(deps.audit, {
            id: "verify_skipped_shell_only",
            declared: `[verify] ${verify.command} after = "write"`,
            actual: "not run; the turn's changes came through the shell, not write/edit",
            detail: { command: verify.command },
          });
          verifyOutcome = "skipped";
        }

        if (gateApplies && verify) {
          if (verify.report !== undefined) verifyDetail = undefined;
          verifyRounds++;
          verifyRuns++;
          deps.progress.stop();
          say(paint(deps.ui, "cyan", `  ⚙ verify`) +
            paint(deps.ui, "gray", ` ${verify.command}`));
          // The check is the SURFACE's declaration, not a tool the model chose,
          // so it runs for any role and is not gated like a model action -- a
          // coordinator that changed files still gets its declared check.
          //
          // But `never` was hardcoded, so an operator running approval = "always"
          // -- who has asked to see every command before it runs -- silently did
          // not see this one. Under `always` it asks, once; under the other gates
          // it stays ungated, because a declared check is not the model reaching
          // for the shell.
          const verifyGate: ApprovalGate = gate === "always" ? "always" : "never";
          const verifyCtx: ToolContext = { ...verifyContext(ctx, verify), gate: verifyGate, allow: "strict" as SurfaceConsent };
          // `[verify] setup` (#233): once per fresh worktree, before the first
          // check, from the surface. A setup that did not complete means the
          // check never had what it needs: `unrunnable`, not the work's fault.
          let setupOut: ToolOutcome | undefined;
          const setup = await runVerifySetup(
            verify,
            verifyCtx,
            async (command, sctx) => (setupOut = await executeTool("bash", { command }, sctx, new Set(["bash"]))),
            { audit: deps.audit, role }
          );
          if (setupOut && setupOut.code === TOOL_DENIED_CODE && /^Refused: the user declined/.test(setupOut.content)) {
            say(paint(deps.ui, "gray", `  ⚙ verify — setup declined; not run`));
            toolLog.push("verify — setup declined by the operator");
            verifyOutcome = "declined";
            deps.audit?.write("verify", { role, command: verify.command, declined: true });
            return null;
          }
          if (setup && !setup.ok) {
            const why = `setup ${setup.reason ?? "did not complete"}`;
            say(
              paint(
                deps.ui,
                "yellow",
                `  ⚙ verify — the check could not run (${why}). Not counted against the work; fix [verify] setup.`
              )
            );
            toolLog.push(`verify — could not run (${why})`);
            verifyOutcome = "unrunnable";
            deps.audit?.write("verify", {
              command: verify.command,
              ok: false,
              unrunnable: true,
              exit: null,
              reason: why,
              round: verifyRounds,
            });
            verifyRounds = verify.max_rounds;
            verifyDetail = { exit: null, rounds: verifyRuns, reason: why, ...(setup.output ? { tail: verifyTail(setup.output) } : {}) };
            return null;
          }
          const runDeclared = (command: string) => executeTool("bash", {command}, verifyCtx, new Set(["bash"]));
          const reportHead = verify.report === undefined ? undefined : await runReportPhase(ctx.root, verify, runDeclared, reportOwnDirs);
          const check = reportHead ? reportHead.out : await runDeclared(verify.command);
          // Declined by the person asked (approval = "always"). A rule that
          // refused the command (bash_deny, sudo, network) returns the same code
          // but no person saw it, so it is read below as "could not run", not
          // as a decline: the trail must not say an operator said no.
          if (check.code === TOOL_DENIED_CODE && /^Refused: the user declined/.test(check.content)) {
            // Declined by the operator. Not a failure of the check, and not a
            // reason to hand the turn back -- they saw it and said no.
            say(paint(deps.ui, "gray", `  ⚙ verify — declined; not run`));
            toolLog.push("verify — declined by the operator");
            verifyOutcome = "declined";
            deps.audit?.write("verify", { role, command: verify.command, declined: true });
            // Stop here. Without this return the denied result fell through to
            // the exit reading below: it did not pass, so it was recorded as
            // `failed` (and audited as passed: false) and the turn was handed
            // back with "verify failed" -- what this branch says it is not (#231).
            return null;
          }
          // bashTool reports TOOL_OK for any command that *ran*; the shell's own
          // exit status is in the summary, not the tool code. Reading the tool
          // code here would make every check pass, including the failing ones —
          // which is precisely the class of silent-success bug this gate exists
          // to catch.
          // Fail CLOSED when the exit status cannot be read.
          //
          // The old default was `check.code === 0 ? 0 : 1`, and bashTool reports
          // TOOL_OK for anything that ran -- so a check killed by a signal came
          // back as "bash — exit null", failed this regex, defaulted to 0, and the
          // gate reported PASSED. A segfaulted or OOM-killed test suite was
          // indistinguishable from a green one, in the one mechanism whose whole
          // job is to contradict a model that claims success. bashTool now names
          // the signal, and an unreadable status is treated as failure.
          //
          // The reading lives in readVerifyExit (must_fail_first.ts) because
          // `gnomon check` reads the same command's exit and must not read it
          // differently. An unreadable status is null there; 1 here, as before.
          //
          // The reading into a verdict is verify_outcome.ts's one table, shared
          // with `gnomon check` (#232): exit 0 passed; 126/127 and a run that
          // never reached an exit unrunnable; anything else failed -- unless the
          // surface declares `[verify] contract` or `[verify.exit_map]`, which
          // say what a tool's other codes mean (pytest 5 is "nothing collected",
          // SeptaCore 2 is "could not measure" and 3 is "regressed").
          let reportProtectedNow = reportHead && protectsBefore ? snapshotProtected(ctx.root, verify) : undefined;
          let reportChanged = reportProtectedNow && protectsBefore ? changedProtectedSnapshots(protectsBefore, reportProtectedNow) : [];
          let reportWeakened = !!reportHead && (reportChanged.length > 0 || !!protectsBefore?.truncated || !!reportProtectedNow?.truncated);
          // Never run an extra hybrid replay or issue positive per-ID proof
          // when the declared check itself was edited or only partly covered.
          const criterion = !reportHead ? undefined : reportWeakened ? evaluateReportGate(reportHead) :
            await evaluateTurnReport(reportHead, {
              root:ctx.root, verify, ownDirs:reportOwnDirs, images:ctx.preImages, modes:ctx.reportPreModes,
              uncaptured:unknownReportInputs || shellTouchedWorktree || shellMayHaveTouched,
              run:runDeclared, warn:w => warn(paint(deps.ui,"yellow",w)),
            });
          if (reportHead && protectsBefore && criterion?.verify_base_report_sha256) {
            // The hybrid actually runs repository code too. Comparing only the
            // earlier head snapshot misses a verifier changed during this run.
            reportProtectedNow = snapshotProtected(ctx.root, verify);
            reportChanged = changedProtectedSnapshots(protectsBefore, reportProtectedNow);
            reportWeakened ||= reportChanged.length > 0 || reportProtectedNow.truncated;
          }
          if (reportWeakened && criterion) {
            for (const test of criterion.verify_tests ?? []) {
              delete test.kind;
            }
            delete criterion.verify_regression_count;
            delete criterion.verify_preservation_count;
            delete criterion.verify_head_only_count;
            delete criterion.verify_base_only_count;
            delete criterion.pinsNothing;
            criterion.reason = "the declared verifier changed or its protected inputs could not be fully checked";
          }
          const rawExit = readVerifyRun(check, verify);
          const verifyExit = criterion ? {...rawExit, verdict: criterion.status, passed: criterion.status === "passed"} : rawExit;
          const shellExit = verifyExit.exit ?? 1;
          const passed = verifyExit.passed;

          // "The check could not run" is not "your work is wrong", and telling
          // the model the second when the first is true is a category error with
          // teeth. Measured: a [verify] command of `pytest -q hidden_test.py`
          // against plain assert scripts errored during COLLECTION every round,
          // so the gate reported failure unconditionally -- and the model
          // rewrote already-correct code trying to satisfy a check that could
          // never pass. One task went from correct without the gate to broken
          // with it. A misconfigured check is worse than no check.
          //
          // 126 and 127 are POSIX and tool-independent: not executable, and not
          // found. Anything more specific would need per-tool knowledge the
          // harness does not have and should not guess at.
          // 126 and 127 are POSIX and tool-independent: not executable, and not
          // found. Anything more specific would need per-tool knowledge the
          // harness does not have and should not guess at -- a pytest collection
          // error still reads as an ordinary failure, which is an honest limit.
          //
          // A check the tool never ran to an exit is the same case: timed out
          // and killed (`bash — timeout`), refused by the sandbox (Windows
          // exec = "os") or by a rule, or refused as a re-run after a timeout.
          // No exit status was read and the tool reported a failure of its own.
          // That was 1 here, so "failed": the turn handed back as "your answer
          // is not accepted" for a check that never finished (the 2026-11-20
          // matrix: every 120 s timeout, all 11 Windows exec = "os" arms).
          // `gnomon check` already reads it as could-not-run (check.ts), and the
          // two must agree. A run killed by a signal still has an exit (1, from
          // readVerifyExit) and stays a failure: an OOM-killed suite is not green.
          const notRun = verifyExit.notRun;
          const unrunnable = verifyExit.verdict === "unrunnable";
          // Measured, and worse than the baseline the check keeps: recorded, and
          // not handed back as a failure of the work unless the surface asks.
          const regressed = verifyExit.verdict === "regressed";
          if (!passed && unrunnable) {
            const why = criterion?.reason ?? (notRun ? check.summary.replace(/^bash — /, "") : `exit ${shellExit}`);
            say(
              paint(
                deps.ui,
                "yellow",
                `  ⚙ verify — the check could not run (${why}). ` +
                  `Not counted against the work; fix [verify] command.`
              )
            );
            toolLog.push(`verify — could not run (${why})`);
            verifyOutcome = "unrunnable";
            deps.audit?.write("verify", {
              command: verify.command,
              ok: false,
              unrunnable: true,
              exit: notRun ? null : shellExit,
              ...(criterion ? {report_format: "junit", verdict: "unrunnable"} : {}),
              ...(notRun || criterion ? { reason: why } : {}),
              round: verifyRounds,
            });
            // Handing this back would spend the remaining rounds on a defect in
            // the surface rather than in the work, so stop checking.
            verifyRounds = verify.max_rounds;
          }
          if (regressed) {
            say(
              paint(
                deps.ui,
                "yellow",
                `  ⚙ verify — regressed (exit ${shellExit}). ` +
                  (verify.regressed_hand_back ? `Handing the turn back.` : `Recorded; not handed back as a failure.`)
              )
            );
            deps.audit?.write("verify", {
              command: verify.command,
              ok: false,
              regressed: true,
              ...(criterion ? {report_format: "junit", verdict: "regressed"} : {}),
              exit: shellExit,
              round: verifyRounds,
            });
            if (!verify.regressed_hand_back) verifyRounds = verify.max_rounds;
          }
          // A test that would have passed BEFORE this turn pins nothing.
          //
          // Only meaningful when the check passed and the turn actually wrote a
          // test: restore the non-test files to their pre-images, run the same
          // command again, and if it still passes then the new test does not
          // depend on the change it claims to cover. T8 measured this model
          // clearing that bar 1 time in 9, with three tests asserting the bug
          // itself, so the cheapest honest guard is to re-run rather than to ask.
          let pinsNothing = criterion?.pinsNothing === true;
          if (!reportHead && passed && verify.test_must_fail_first && ctx.preImages && ctx.preImages.size > 0) {
            // Extracted so `gnomon check` re-runs exactly this against a change
            // another harness made; see must_fail_first.ts. The re-run goes
            // through this turn's own ctx, as the first run did.
            const mff = await mustFailFirst(ctx.root, verify, ctx.preImages, (command) =>
              executeTool(
                "bash",
                { command },
                { ...verifyContext(ctx, verify), gate: "never" as ApprovalGate, allow: "strict" as SurfaceConsent },
                new Set(["bash"])
              )
            );
            for (const w of mff.warnings ?? []) say(paint(deps.ui, "yellow", `  ⚠ test_must_fail_first: ${w}`));
            if (!mff.ran && mff.reason?.startsWith("not re-run:")) {
              say(paint(deps.ui, "yellow", `  ⚠ test_must_fail_first ${mff.reason}`));
            }
            if (mff.pinsNothing) {
              pinsNothing = true;
              say(
                paint(
                  deps.ui,
                  "yellow",
                  `  ⚠ the new test passes against the code as it was — it pins nothing`
                )
              );
            }
          }

          // Files the check executes that this turn changed (verify_protects.ts).
          const protChanged = reportHead ? reportChanged : protectsBefore ? changedProtected(protectsBefore, ctx.root, verify) : [];
          const protTruncated = protectsBefore?.truncated === true || reportProtectedNow?.truncated === true;
          verifyDetail = {
            exit: notRun ? null : shellExit,
            rounds: verifyRuns,
            ...(criterion ? {report: criterion} : {}),
            reason: criterion?.reason ?? (notRun
              ? check.summary.replace(/^bash — /, "")
              : `exit ${shellExit}` +
                (verifyExit.mapped ? ` read as ${verifyExit.verdict}` : "") +
                (passed && protChanged.length > 0 ? `; changed ${protChanged.join(", ")}` : "")),
            ...(passed ? {} : { tail: verifyTail(check.content) }),
          };
          // A walk that stopped at its limit read only part of the tree: said
          // here and in the trail, never read as "nothing changed".
          if (protTruncated) {
            warn(paint(deps.ui, "yellow", `  ⚠ [verify] protects: the file walk hit its limit (50,000 entries, 8 deep); files past it are not protected`));
          }
          toolLog.push(`verify — ${check.summary}${pinsNothing ? " · test pins nothing" : ""}`);
          deps.audit?.write("verify", {
            role,
            command: verify.command,
            exit: notRun ? null : shellExit,
            passed: reportWeakened ? false : passed,
            ...(criterion ? {report_format: "junit", ...(unrunnable ? {unrunnable: true} : {})} : {}),
            ...(criterion ? reportAuditFields(criterion, id => deps.audit?.action(id) ?? id) : {}),
            ...(protChanged.length > 0 ? { protects_changed: protChanged } : {}),
            ...(protTruncated ? { protects_truncated: true } : {}),
            // Only when the surface declared a table: a record a surface that
            // declares none writes is the record it always wrote.
            ...(verify.exit_map || criterion ? { verdict: reportWeakened && passed ? "passed_unverified" : verifyExit.verdict } : {}),
          });

          // An unrunnable check is a defect in the surface, not in the work, and
          // handing it back tells the model its correct code is wrong. Measured:
          // against an uncollectable check the model rewrote working code every
          // round, and one task went from passing without the gate to failing
          // with it.
          if (unrunnable && !pinsNothing) {
            // Already reported above, with the audit record saying why.
          } else if (regressed && !verify.regressed_hand_back && !pinsNothing) {
            verifyOutcome = "regressed";
          } else if (!passed || pinsNothing) {
            verifyOutcome = regressed ? "regressed" : "failed";
            lastVerifyOutput = `$ ${verify.command}\n${check.content}` + (criterion?.reason ? `\nReport verdict: ${criterion.reason}` : "");
            // `warn`: a declared check failing is not chatter, and on
            // `gnomon task --json` it was the one line saying so (gnomon chaos,
            // late_system_dropped: a check that failed every round it was given
            // ended exit 0, stop_reason answered, stderr empty).
            warn(paint(deps.ui, "yellow",
              `    ⚠ verify failed — handing the turn back`));
            return {
              stage: "verify",
              role: "system",
              content:
                `The declared verification for this repository failed after your ` +
                `changes. This is the repository's own check, not an opinion:\n\n` +
                `$ ${verify.command}\n${check.content}\n\n` +
                (criterion?.reason ? `Report verdict: ${criterion.reason}\n\n` : "") +
                `Your answer is not accepted while this fails. Fix what it shows, ` +
                `or say plainly that you cannot and why.`,
            };
          }
          // A green run of a check this turn edited: not `passed`. The model is
          // handed the file names once per round, and may revert or explain.
          if (passed && (protChanged.length > 0 || reportWeakened)) {
            verifyOutcome = "passed_unverified";
            warn(paint(deps.ui, "yellow",
              `    ⚠ verify passed, but the turn changed ${protChanged.join(", ")}, which the check executes — passed_unverified`));
            return { stage: "verify", role: "system", content: reportWeakened && !protChanged.length ? "The protected verifier inventory was incomplete; success could not be established." : protectedHandBack(verify.command, protChanged) };
          }
          // Only say it passed when it actually ran and passed. A check that
          // could not run has already reported itself, and calling that "passed"
          // would be the same silent success this gate exists to contradict --
          // just from the other side.
          if (!unrunnable && !(regressed && !verify.regressed_hand_back)) {
            verifyOutcome = "passed";
            say(paint(deps.ui, "gray", `    ✓ verify passed`));
          }
        }
        return null;
      };
      const endTodoGate = async (): Promise<EndOfTurnHandBack | null> => {
        // The todo gate (`[turn] todo_gate = true`, sweep_knobs.ts, §32). After
        // the declared check and before the completion gate: an answer given
        // with the turn's own checklist still open is handed back once, naming
        // the open items. Only for an answer (not a failed request, a blank or a
        // cut-off reply), only to a role that can update the list, only for a
        // list this turn wrote, and skipped, as the completion gate is, when
        // less than `[verify] completion_min_remaining` of the step budget or
        // the run deadline is left.
        if (
          todoGateOn &&
          result.code === 0 &&
          !emptyTerminus &&
          lastFinishReason !== "length" &&
          offered.has("todo") &&
          todoWrittenThisTurn
        ) {
          const tg = counters.todo_gate!;
          const open = openTodos(state.todos ?? []);
          const left = budgetLeft({ steps, maxTotal, deadline: deps.deadline, now: Date.now() });
          tg.open = open.length;
          const verdict =
            open.length === 0
              ? ("passed" as const)
              : todoRounds >= TODO_GATE_ROUNDS
                ? ("exhausted" as const)
                : left.fraction < completion.min_remaining
                  ? ("skipped_budget" as const)
                  : null;
          const judged = {
            role,
            round: todoRounds,
            open: open.length,
            step: steps,
            budget_left: Math.round(left.fraction * 1000) / 1000,
            budget_by: left.by,
          };
          if (verdict === null) {
            todoRounds++;
            tg.rounds = todoRounds;
            tg.outcome = "not_reached";
            deps.audit?.write("todo_gate", { ...judged, round: todoRounds, action: "hand_back" });
            deps.progress.stop();
            warn(
              paint(deps.ui, "yellow", `  ⚙ todo gate — ${open.length} open item(s); handing the turn back (round ${todoRounds} of ${TODO_GATE_ROUNDS})`)
            );
            toolLog.push(`todo gate — round ${todoRounds}: ${open.length} open`);
            return { stage: "todo_gate", role: "system", content: renderTodoHandBack(open, { round: todoRounds, maxRounds: TODO_GATE_ROUNDS }) };
          }
          tg.outcome = verdict;
          deps.audit?.write("todo_gate", { ...judged, action: "accept", outcome: verdict });
          if (verdict !== "passed") {
            say(paint(deps.ui, "gray", `  ⚙ todo gate — ${open.length} open item(s); ${verdict === "exhausted" ? "round spent" : `skipped: ${Math.round(left.fraction * 100)}% of the ${left.by === "deadline" ? "deadline" : "step budget"} left`}; answer accepted`));
          }
        }
        return null;
      };
      const endCompletionGate = async (): Promise<EndOfTurnHandBack | null> => {
        // The completion gate (`[verify] completion_gate`, completion_gate.ts).
        // After the declared check, so a failing suite is handed back first and
        // the gate judges an answer the repository's own check already let by.
        // Only for an answer: not a reply the endpoint failed, a blank, or one
        // cut off at the output limit. And only when the turn changed the
        // worktree, by any route -- a question answered from reading has no
        // result to check.
        if (gateOn) {
          const cg = counters.completion_gate!;
          const changedSomething = touchedFiles || shellTouchedWorktree || shellMayHaveTouched;
          if (
            result.code !== 0 ||
            emptyTerminus ||
            lastFinishReason === "length" ||
            steps === 0 ||
            !changedSomething
          ) {
            if (gateState.rounds === 0) cg.outcome = "not_applicable";
          } else {
            const gateT0 = Date.now();
            const root = resolve(state.config.gnomonDir, "..");
            const canCheck = offered.has("bash");
            const left = budgetLeft({ steps, maxTotal, deadline: deps.deadline, now: gateT0 });
            let step = nextGateStep(completion, gateState, { budgetLeft: left.fraction, canCheck });
            let handBack: string | null = null;
            let findingsN: number | undefined;
            let reviewFailedWhy: string | undefined;
            if (step.act === "review") {
              // A fresh context: the task and the workspace, never this
              // transcript. Read-only by construction (runAgenticTurn `sub`).
              gateState.reviewed = true;
              const task = taskTextOf(messages);
              const before = treeSnapshot(root);
              const instruction = reviewerInstruction(task, root, changedPaths(treeBaseline, before));
              deps.progress.stop();
              say(paint(deps.ui, "cyan", `  ⚙ completion gate`) + paint(deps.ui, "gray", ` review by ${completion.reviewer}`));
              let findings: string[] = [];
              let reviewFailed: string | undefined;
              if (!config.roles[completion.reviewer]) {
                reviewFailed = `reviewer role "${completion.reviewer}" is not declared`;
              } else {
                const system = buildSystemPrompt(state, completion.reviewer, instruction, { delegated: true });
                if (deps.ui.cot !== "off") {
                  const loaded = skillsRowFor(deps.ui, config, completion.reviewer, instruction);
                  if (loaded) nestedDeps(deps).say(loaded);
                }
                const rev = await runAgenticTurn(
                  state,
                  completion.reviewer,
                  routeRole(config, completion.reviewer),
                  [
                    ...(system ? [{ role: "system" as const, content: system }] : []),
                    { role: "user" as const, content: instruction },
                  ],
                  nestedDeps(deps),
                  depth + 1,
                  ledger,
                  { readOnly: true }
                );
                cg.reviews++;
                cg.review_steps += rev.toolSteps;
                const after = treeSnapshot(root);
                const moved = changedPaths(before, after);
                if (mapBucket(rev.code) === "apparatus_failure") {
                  reviewFailed = `the reviewer's turn failed (code ${rev.code})`;
                } else if (moved && moved.length > 0) {
                  // Cannot happen through the offered tools; if it did, the
                  // findings came from a reviewer that changed what it judged.
                  reviewFailed = `the worktree changed during the review (${moved.slice(0, 5).join(", ")})`;
                } else {
                  findings = parseFindings(rev.content);
                }
              }
              if (reviewFailed) {
                // Announced on the unsilenceable channel and recorded on the
                // completion_gate record below (`review_failed`) and the
                // counters (`review_failures`); the answer is accepted as
                // `exhausted`, never as a clean pass.
                cg.review_failures = (cg.review_failures ?? 0) + 1;
                warn(paint(deps.ui, "yellow", `  ⚠ completion gate — review not used: ${reviewFailed}`));
              }
              reviewFailedWhy = reviewFailed;
              findingsN = findings.length;
              cg.findings += findings.length;
              if (findings.length > 0) {
                handBack = renderFindings(findings, { round: gateState.rounds + 1, maxRounds: completion.max_rounds });
                gateState.checkRequired = false;
              } else {
                step = { act: "accept", outcome: reviewFailed ? "exhausted" : "passed" };
              }
            } else if (step.act === "checklist") {
              const cl = buildChecklist(taskTextOf(messages));
              handBack = renderChecklist(cl, {
                round: gateState.rounds + 1,
                maxRounds: completion.max_rounds,
                canCheck,
                changed: changedPaths(treeBaseline, treeSnapshot(root)),
              });
              gateState.checkRequired = canCheck;
            } else if (step.act === "no_check") {
              handBack = renderNoCheck({ round: gateState.rounds + 1, maxRounds: completion.max_rounds });
              gateState.checkRequired = true;
            }
            const ms = Date.now() - gateT0;
            cg.ms = (cg.ms ?? 0) + ms;
            if (handBack !== null) {
              gateState.rounds++;
              gateState.checksSince = 0;
              cg.rounds = gateState.rounds;
              deps.audit?.write("completion_gate", {
                role,
                round: gateState.rounds,
                action: step.act,
                step: steps,
                budget_left: Math.round(left.fraction * 1000) / 1000,
                budget_by: left.by,
                ...(findingsN !== undefined ? { findings: findingsN } : {}),
                ms,
              });
              deps.progress.stop();
              warn(
                paint(deps.ui, "yellow", `  ⚙ completion gate — ${step.act === "review" ? `${findingsN} finding(s)` : step.act === "no_check" ? "no check run" : "checklist"}; handing the turn back (round ${gateState.rounds} of ${completion.max_rounds})`)
              );
              toolLog.push(`completion gate — round ${gateState.rounds}: ${step.act}`);
              return { stage: "completion_gate", role: "system", content: handBack };
            }
            const outcome = step.act === "accept" ? step.outcome : "passed";
            cg.outcome = outcome;
            deps.audit?.write("completion_gate", {
              role,
              round: gateState.rounds,
              action: "accept",
              outcome,
              step: steps,
              budget_left: Math.round(left.fraction * 1000) / 1000,
              budget_by: left.by,
              ...(findingsN !== undefined ? { findings: findingsN } : {}),
              ...(reviewFailedWhy ? { review_failed: reviewFailedWhy } : {}),
              ms,
            });
            if (outcome !== "passed") {
              say(paint(deps.ui, "gray", `  ⚙ completion gate — ${outcome === "skipped_budget" ? `skipped: ${Math.round(left.fraction * 100)}% of the ${left.by === "deadline" ? "deadline" : "step budget"} left` : "rounds spent; answer accepted"}`));
            }
          }
        }
        return null;
      };
      const endFinishGate = async (): Promise<EndOfTurnHandBack | null> => {
        // The finish gate (`[verify] finish_gate = "v2"`, finish_gate.ts, §33).
        // Where the completion gate would run, and under the same conditions:
        // an answer (not a failed request, a blank or a cut-off reply) of a turn
        // that changed the worktree. Fires once with the task verbatim, the open
        // todos, a caveat audit of this answer, its claims without evidence and
        // targeted checks, as a user-role note; accepts the
        // next answer once a tool call has run since; never fires with less
        // than FINISH_GATE_MIN_REMAINING of the steps or the deadline left.
        if (finishOn) {
          const fg = counters.finish_gate!;
          const changedSomething = touchedFiles || shellTouchedWorktree || shellMayHaveTouched;
          if (
            result.code !== 0 ||
            emptyTerminus ||
            lastFinishReason === "length" ||
            steps === 0 ||
            !changedSomething
          ) {
            if (finishState.rounds === 0) fg.outcome = "not_applicable";
          } else {
            const left = budgetLeft({ steps, maxTotal, deadline: deps.deadline, now: Date.now() });
            let found: FinishAudit | undefined;
            let changed: string[] | null | undefined;
            let hits;
            let step: FinishGateStep;
            if (finishMode === "adaptive") {
              found = auditFinish({
                answer: result.content,
                calls: finishCalls,
                todos: todoWrittenThisTurn ? openTodos(state.todos ?? []) : [],
              });
              changed = changedPaths(treeBaseline, treeSnapshot(resolve(state.config.gnomonDir, "..")));
              hits = found.caveats;
              step = nextAdaptiveFinishStep(finishState, left.fraction, {
                caveats: found.caveats.length,
                evidenceGaps: found.gaps.length,
                openTodos: found.todos.length,
                writes: counters.writes,
                changedFiles: changed ? changed.length : 0,
                steps,
              });
            } else {
              hits = scanCaveats(result.content);
              step = nextFinishStep(finishState, left.fraction);
            }
            const judged = {
              role,
              round: finishState.rounds,
              step: steps,
              budget_left: Math.round(left.fraction * 1000) / 1000,
              budget_by: left.by,
              caveats: hits.length,
              caveat_ids: caveatIds(hits),
            };
            if (step.act !== "accept") {
              const round = finishState.rounds + 1;
              let handBack: string;
              let openN: number | undefined;
              let gaps: string[] | undefined;
              if (step.act === "fire") {
                const auditRes =
                  found ??
                  auditFinish({
                    answer: result.content,
                    calls: finishCalls,
                    todos: todoWrittenThisTurn ? openTodos(state.todos ?? []) : [],
                  });
                openN = auditRes.todos.length;
                gaps = auditRes.gaps;
                fg.caveats = auditRes.caveats.length;
                if (gaps.length > 0) fg.evidence_gaps = gaps.length;
                if (openN > 0) fg.open_todos = openN;
                handBack = renderFinishGate({
                  ...auditRes,
                  task: taskTextOf(messages),
                  changed:
                    changed !== undefined
                      ? changed
                      : changedPaths(treeBaseline, treeSnapshot(resolve(state.config.gnomonDir, ".."))),
                  round,
                });
              } else {
                handBack = renderFinishNoTool({ round, caveats: hits });
              }
              finishState.rounds = round;
              finishState.toolsSince = 0;
              fg.rounds = round;
              deps.audit?.write("finish_gate", {
                ...judged,
                round,
                action: step.act,
                ...(openN !== undefined ? { open_todos: openN } : {}),
                ...(gaps !== undefined ? { evidence_gaps: gaps } : {}),
              });
              deps.progress.stop();
              warn(
                paint(deps.ui, "yellow", `  ⚙ finish gate — ${step.act === "fire" ? `${hits.length} caveat(s)` : "no tool call"}; handing the turn back (round ${round} of ${FINISH_GATE_ROUNDS})`)
              );
              toolLog.push(`finish gate — round ${round}: ${step.act}`);
              // A user-role note, never a late system message: local chat
              // templates drop a system message after the first (every such
              // request on the M2 lanes lost it), and a gate the model never
              // sees is a gate that costs a round for nothing. Marked as
              // gnomon's, as steer_role = "user" marks its notes.
              return { stage: "finish_gate", role: "user", content: STEER_PREFIX + handBack };
            }
            fg.outcome = step.outcome;
            if (finishState.rounds > 0) fg.caveats_final = hits.length;
            deps.audit?.write("finish_gate", {
              ...judged,
              action: "accept",
              outcome: step.outcome,
              tools_since: finishState.toolsSince,
            });
            if (step.outcome !== "passed") {
              say(paint(deps.ui, "gray", `  ⚙ finish gate — ${step.outcome === "skipped_budget" ? `skipped: ${Math.round(left.fraction * 100)}% of the ${left.by === "deadline" ? "deadline" : "step budget"} left` : "rounds spent; answer accepted"}`));
            }
          }
        }
        return null;
      };
      const endCheckpoint = async (): Promise<EndOfTurnHandBack | null> => {
        // Checkpoint, then grind (`[turn] continue_after_answer`,
        // checkpoint_grind.ts, CONTRACTS §41). After every gate has accepted
        // the answer: the answer's tree is the checkpoint. Once per run.
        if (!grindOn) return null;
        if (grindState.phase === "continued") {
          // `continue_max_rounds` > 1: while rounds are left and time remains, this answer's tree is scored against the best checkpoint
          // and the continuation is sent again; otherwise the run ends as it always did (the best checkpoint vs the final tree).
          const maxRounds = grind!.max_rounds ?? 1;
          const dd = stopClock!;
          const leftNowMs = Math.max(0, dd.stopAt - (deps.clock ?? Date.now)());
          const timeOk =
            grind!.until_s !== undefined ? leftNowMs / 1000 > grind!.until_s : leftNowMs / Math.max(1, dd.total_ms) >= grind!.min_remaining;
          if (maxRounds > 1 && grindState.rounds < maxRounds && timeOk && result.code === 0 && !emptyTerminus && lastFinishReason !== "length") {
            const cc = counters.checkpoint!;
            let now: CheckScore | undefined;
            if (grindState.check) {
              deps.progress.stop();
              now = await runGrindCheck(grindState.check.command, dd.stopAt - dd.marginMs);
            }
            let decision = roundDecision(grindState.score, now, grindState.check !== undefined);
            let ncp: TreeCheckpoint | undefined;
            let why: string | undefined;
            if (decision !== "kept_best") {
              const t = takeCheckpoint(workRootOf(state.config));
              if ("skipped" in t) {
                decision = "kept_best";
                why = t.skipped;
              } else ncp = t;
            }
            if (ncp) {
              dropCheckpoint(grindState.cp!);
              grindState.cp = ncp;
              if (now) grindState.score = now;
            }
            grindState.rounds++;
            cc.rounds = grindState.rounds;
            deps.audit?.write("checkpoint", {
              event: "checkpoint_round",
              role,
              step: steps,
              round: grindState.rounds,
              decision,
              ...(why ? { why } : {}),
              content_hash: grindState.cp!.hash,
              left_ms: leftNowMs,
              check_source: grindState.check?.source ?? "none",
              ...(grindState.score ? { best_score: grindState.score } : {}),
              ...(now ? { round_score: now } : {}),
            });
            say(
              paint(deps.ui, "cyan", `  ⚙ checkpoint`) +
                paint(deps.ui, "gray", ` round ${grindState.rounds}: ${decision}; ${formatSpan(leftNowMs)} left — continuing`)
            );
            toolLog.push(`checkpoint — round ${grindState.rounds} ${decision}`);
            return {
              stage: "checkpoint",
              role: "user",
              content: STEER_PREFIX + continuationText(leftNowMs, dd.style !== "none", grind?.message),
            };
          }
          await finishCheckpoint("answer");
          return null;
        }
        if (
          grindState.phase !== "waiting" ||
          CHECKPOINT_TAKEN.has(state) ||
          result.code !== 0 ||
          emptyTerminus ||
          lastFinishReason === "length"
        ) {
          return null;
        }
        const d = stopClock!;
        const now = (deps.clock ?? Date.now)();
        const leftMs = Math.max(0, d.stopAt - now);
        const share = leftMs / Math.max(1, d.total_ms);
        if (share < grind!.min_remaining || (grind!.until_s !== undefined && leftMs / 1000 <= grind!.until_s)) {
          grindState.phase = "done";
          return null;
        }
        grindState.phase = "done";
        CHECKPOINT_TAKEN.add(state);
        const cc = counters.checkpoint!;
        const root = workRootOf(state.config);
        const cp = takeCheckpoint(root);
        if ("skipped" in cp) {
          cc.outcome = "skipped";
          deps.audit?.write("checkpoint", { event: "checkpoint_skipped", role, step: steps, why: cp.skipped, left_ms: leftMs });
          say(paint(deps.ui, "gray", `  ⚙ checkpoint — not taken (${cp.skipped}); answer accepted`));
          return null;
        }
        const command = grind!.check ?? lastPassingTest;
        const check = command ? { command, source: (grind!.check ? "configured" : "session") as CheckSource } : undefined;
        deps.progress.stop();
        say(paint(deps.ui, "cyan", `  ⚙ checkpoint`) + paint(deps.ui, "gray", ` ${cp.files.size} file(s) saved; ${formatSpan(leftMs)} left — continuing`));
        let score: CheckScore | undefined;
        if (check) score = await runGrindCheck(check.command, d.stopAt - d.marginMs);
        grindState.cp = cp;
        grindState.check = check;
        grindState.score = score;
        grindState.phase = "continued";
        grindState.rounds = 1;
        if ((grind!.max_rounds ?? 1) > 1) cc.rounds = 1;
        cc.outcome = "continued";
        cc.check_source = check?.source ?? "none";
        cc.left_s = Math.round(leftMs / 1000);
        deps.audit?.write("checkpoint", {
          event: "checkpoint",
          role,
          step: steps,
          content_hash: cp.hash,
          files: cp.files.size,
          bytes: cp.bytes,
          left_ms: leftMs,
          share_left: Math.round(share * 1000) / 1000,
          check_source: check?.source ?? "none",
          ...(check ? { command: deps.audit?.action(check.command) ?? check.command } : {}),
          ...(score ? { checkpoint_score: score } : {}),
        });
        toolLog.push(`checkpoint — taken, continuing`);
        // The time it took to score the checkpoint came out of the budget.
        const leftNow = Math.max(0, d.stopAt - (deps.clock ?? Date.now)());
        return {
          stage: "checkpoint",
          role: "user",
          content: STEER_PREFIX + continuationText(leftNow, d.style !== "none", grind?.message),
        };
      };
      let endHandBack: EndOfTurnHandBack | null = null;
      const endHypPostWriteGate = async (): Promise<EndOfTurnHandBack | null> => {
        if (!hypFlags.deadline_guard || hypPostWriteRounds >= 1 || hypRanBashAfterWrite || !ctx.preImages || ctx.preImages.size === 0) return null;
        if (result.code !== 0 || emptyTerminus || lastFinishReason === "length") return null;
        const ds = inspectDeadline(deps.deadline, hypNow());
        if (!ds.allowPostWriteGate) return null;
        hypPostWriteRounds++;
        return {
          stage: "finish_gate",
          role: "user",
          content: STEER_PREFIX + "Run one quick verification command on your latest edits before giving your final answer.",
        };
      };
      const endHypF2pOracle = async (): Promise<EndOfTurnHandBack | null> => {
        if (!hypFlags.require_f2p || hypF2pRounds >= 1 || !hypLastPassTestCmd || !ctx.preImages || ctx.preImages.size === 0) return null;
        if (result.code !== 0 || emptyTerminus || lastFinishReason === "length") return null;
        if (hypFlags.deadline_guard && !inspectDeadline(deps.deadline, hypNow()).allowOptionalReentry) return null;
        const res = checkPreImageDiscriminating(resolve(ctx.root), ctx.preImages, hypLastPassTestCmd);
        deps.audit?.write("finish_gate", { mode: "hyp_f2p_oracle", ...res, round: hypF2pRounds + 1 });
        if (!res.discriminating) {
          hypF2pRounds++;
          return {
            stage: "finish_gate",
            role: "user",
            content: STEER_PREFIX +
              `Pre-image check: your passing command (\`${res.command}\`) ALSO exited 0 on the original unmodified code before your edits. ` +
              `Add a targeted assertion/edge-case test that fails on the pre-edit behavior, run it until it passes on your fix, and confirm all requirements are met.`,
          };
        }
        return null;
      };
      for (const stage of [endRequireChange, endRequireExecAfterWrite, endVerify, endTodoGate, endCompletionGate, endFinishGate, endHypPostWriteGate, endHypF2pOracle, endCheckpoint]) {
        endHandBack = await stage();
        if (endHandBack || noChangeStopped) break;
      }
      if (endHandBack) {
        working.push({
          role: "assistant",
          content: result.content,
          ...replayFields(result),
        });
        working.push({ role: endHandBack.role, content: endHandBack.content });
        // Sent as a system message only when the endpoint is not steered in
        // the user role (adaptSteerRole); there, a template cannot drop it.
        if (endHandBack.role === "system" && adaptTarget(state, usedTarget).steerRole !== "user" && result.content.trim() !== "") {
          systemHandBack = { stage: endHandBack.stage, answer: result.content.trim() };
        }
        continue;
      }

      // verify_failed: the declared check still fails after every round this
      // model was given. Re-run the check once before escalating when the
      // model had a hand-back round (verifyRounds >= verify.max_rounds): if
      // the local model's follow-up fixed it, accept the local win instead of
      // paying for an unnecessary cloud rescue; if it still fails, hand the
      // escalation model the fresh failure output instead of stale round-1 text.
      if (
        result.code === 0 &&
        verifyOutcome === "failed" &&
        escalateDecl &&
        !escalation &&
        escalateDecl.on.includes("verify_failed") &&
        (state.escalations ?? 0) < escalateDecl.max_handoffs
      ) {
        if (verify !== null && verify.report === undefined && verifyRounds >= verify.max_rounds) {
          const recheckCtx: ToolContext = {
            ...verifyContext(ctx, verify),
            gate: (gate === "always" ? "always" : "never") as ApprovalGate,
            allow: "strict" as SurfaceConsent,
          };
          const recheck = await executeTool("bash", { command: verify.command }, recheckCtx, new Set(["bash"]));
          const recheckExit = readVerifyRun(recheck, verify);
          verifyRuns++;
          if (recheckExit.passed) {
            verifyOutcome = "passed";
            verifyDetail = {
              exit: recheckExit.exit ?? 0,
              rounds: verifyRuns,
              reason: `exit ${recheckExit.exit ?? 0}`,
            };
            say(paint(deps.ui, "gray", `    ✓ verify passed (on follow-up)`));
            toolLog.push(`verify — ${recheck.summary}`);
            deps.audit?.write("verify", {
              role,
              command: verify.command,
              exit: recheckExit.exit ?? 0,
              passed: true,
            });
          } else {
            lastVerifyOutput = `$ ${verify.command}\n${recheck.content}`;
            verifyDetail = {
              exit: recheckExit.notRun ? null : (recheckExit.exit ?? 1),
              rounds: verifyRuns,
              reason: recheckExit.notRun ? recheck.summary.replace(/^bash — /, "") : `exit ${recheckExit.exit ?? 1}`,
              tail: verifyTail(recheck.content),
            };
            deps.audit?.write("verify", {
              role,
              command: verify.command,
              exit: recheckExit.notRun ? null : (recheckExit.exit ?? 1),
              passed: false,
            });
          }
        }
        if (
          verifyOutcome === "failed" &&
          escalateNow("verify_failed", { lastNote: result.content, verifyOutput: lastVerifyOutput })
        ) {
          continue;
        }
      }
      if (
        escalateDecl?.on.includes("no_change") &&
        !sub?.readOnly &&
        result.code === 0 &&
        !providerRefused &&
        !emptyTerminus &&
        lastFinishReason !== "length"
      ) {
        const declaredTools = Array.isArray(config.roles[role]?.tools) ? config.roles[role]!.tools! : [];
        const writeCapable =
          offered.has("write") ||
          offered.has("edit") ||
          declaredTools.includes("write") ||
          declaredTools.includes("edit");
        const changedSomething = touchedFiles || shellTouchedWorktree || shellMayHaveTouched;
        if ((noChangeStopped || (writeCapable && !changedSomething)) && escalateNow("no_change", { lastNote: result.content })) {
          noChangeStopped = false;
          continue;
        }
      }

      // Measured at the end of the turn, from git — never the model's account.
      // Nothing may be still held back when the turn ends: a folded chunk
      // printed after the answer would describe work the reader has already
      // been given conclusions about.
      // Jobs still running are stopped first (soft_shell.ts): the measurement
      // is of what the turn did, and a job must not keep writing past it.
      await jobs?.closeAll("turn_end");
      flushFold();
      counters.tree_delta = measureTreeDelta(workRootOf(state.config), treeBaseline);
      stampCitations(counters, result.content, workRootOf(state.config));
      return withEscalation({
        content: noteMarkupInAnswer(result.content, counters),
        code: noChangeStopped ? settle(settle(code, result.code), 4) : settle(code, result.code),
        model: usedModel,
        endpoint: usedTarget.endpoint,
        endpoint_url: usedTarget.url,
        wire: { ...wireOf(adaptTarget(state, usedTarget)), tools_hash: offeredHash },
        ...keepReasoning(result.reasoning),
        verify: verifyOutcome,
        ...(verifyDetail ? { verifyDetail } : {}),
        toolSteps: steps,
        toolLog,
        usage: turnUsage,
        // The model stopped calling tools of its own accord. Whether it was
        // RIGHT to stop is the bucket's business, not this field's. Unless the
        // reply never came: a request that failed at the apparatus tier ends
        // the turn here too, and that is the endpoint's stop, not the model's.
        stop_reason: providerRefused
          ? "provider_refusal"
          : mapBucket(result.code) === "apparatus_failure"
          ? "endpoint_error"
          : noChangeStopped
            ? "no_change"
            : emptyTerminus
              ? "empty"
              : lastFinishReason === "length"
                ? "truncated"
                : "answered",
        counters,
        modelCalls: measured(),
        surface_changed: surfaceChanges.length > 0 ? surfaceChanges : undefined,
      });
    }

    // Stalled? Repeating one call verbatim is not progress, and on autopilot
    // it would burn the whole budget in a circle.
    const bashPollingProgress =
      result.toolCalls[0]?.name === "bash" &&
      recentCallOutputs.length >= loop.stall_repeats &&
      new Set(recentCallOutputs.slice(-loop.stall_repeats)).size > 1;
    const repeatingVerbatim =
      result.toolCalls.length > 0 &&
      recentCalls.length >= loop.stall_repeats &&
      recentCalls
        .slice(-loop.stall_repeats)
        .every((sig) => sig === callSignature(result.toolCalls[0])) &&
      !bashPollingProgress;

    // Verbatim repetition is the easy case and the rarer one. The shape a real
    // run produces is an ALTERNATION: `sleep 5` then `ps aux | grep make` then
    // `sleep 5`, forever. Comparing only against toolCalls[0] and demanding
    // every recent signature match it never sees that — measured, an
    // identical-call loop stalled at step 3 while a two-call alternation ran to
    // the step wall at 64. A real session spent 11 of its 13 calls polling a
    // background job exactly this way.
    //
    // So: few distinct signatures across a wider window, and nothing written in
    // it. The write condition is what keeps genuine multi-tool work out of this
    // — a read/edit rhythm that is changing files is progress, however
    // repetitive it looks.
    const cyclingOutputsProgress =
      recentCallOutputs.length >= STALL_WINDOW &&
      new Set(recentCallOutputs.slice(-STALL_WINDOW)).size > STALL_DISTINCT;
    const cycling =
      recentCalls.length >= STALL_WINDOW &&
      new Set(recentCalls.slice(-STALL_WINDOW)).size <= STALL_DISTINCT &&
      callsSinceWrite >= STALL_WINDOW &&
      !cyclingOutputsProgress;

    const stalled = repeatingVerbatim || cycling;

    // A reply whose every call is unusable -- arguments that are not a JSON
    // object, or a tool this role was not offered. Within the bound the batch
    // runs as usual: executeTool answers each call with what was wrong, and
    // those answers are the repair turn. Past it, nothing runs and the turn
    // wraps up. One usable call in the reply is progress and clears the count.
    if (!malformedOut && !cutOut && result.toolCalls.length > 0) {
      if (result.toolCalls.every((c) => isMalformedCall(c, offered))) {
        repairMalformed(`no usable tool call in that reply (${describeMalformed(result.toolCalls, offered)})`);
      } else {
        consecutiveMalformed = 0;
      }
    }

    const wall = maxTotal <= 0 || steps >= maxTotal;
    // Measured on what has already run, never on what is about to. Gating on
    // the incoming batch meant a response asking for more calls than
    // `max_steps` checkpointed forever without executing anything — a leg that
    // makes no progress is a spin, not a checkpoint. A batch may overshoot the
    // per-leg figure slightly; that is the price of guaranteeing progress.
    const checkpoint = stepsThisLeg >= maxSteps;

    // The wall stops the turn ON ITS OWN. This was `stalled || (checkpoint &&
    // wall)`, which made max_steps_total not a wall but a number consulted only
    // where a leg happened to end: once past it, the turn kept running until
    // the CURRENT leg also reached its per-leg max_steps. So the overshoot was
    // not a rounding error, it was up to a whole leg — and worst exactly where
    // an operator is most deliberate, setting a total TIGHTER than one leg.
    //
    // Measured (fake endpoint, one tool call per response, distinct paths so
    // neither stall test fires; steps = turn.toolSteps), before -> after:
    //
    //   max_steps  max_steps_total   ran before   ran after
    //       4             6              8            6
    //       5             7             10            7
    //       4             9             12            9
    //      10             3             10            3     <- 3.3x the wall
    //       4             0              4            0
    //
    // The last row is a documented contract, not an inference. config.ts says
    // of flooring max_steps at 1: "0 makes max_steps_total 0, which is the wall
    // on the first call: the turn ends before any tool runs." It ran a whole
    // leg of 4 first.
    //
    // A ceiling a turn can walk through is worse than no ceiling: it is the one
    // bound an unattended session has, and the number in roles.toml was not it.
    // stall / step_wall: the turn is about to stop without an answer it chose.
    // A declared escalation takes it over instead of wrapping it up. The reply
    // that hit the wall or repeated is dropped, as it would be here anyway.
    if (!malformedOut && (stalled || wall) && escalateNow(stalled ? "stall" : "step_wall", { lastNote: result.content })) {
      continue;
    }

    if (malformedOut || cutOut || stalled || wall) {
      const note = cutOut
        ? `Stopped: ${consecutiveCut} repl${consecutiveCut === 1 ? "y" : "ies"} in a row had a ` +
          `tool call cut off at the output limit${where}, after ${steps} call(s). Raise ` +
          `max_tokens for this role or endpoint, or ask for the work in smaller pieces.`
        : malformedOut
        ? `Stopped: ${consecutiveMalformed} repl${consecutiveMalformed === 1 ? "y" : "ies"} ` +
          `in a row offered no usable tool call (malformed arguments, an unknown ` +
          `tool, or a call written as text), after ${steps} call(s). Check the ` +
          `endpoint \`kind\` and the model's chat template; [turn] ` +
          `max_consecutive_malformed is ${loop.max_consecutive_malformed}.`
        : stalled
        ? `Stopped: the same tool call repeated ${loop.stall_repeats} times without ` +
          `progress, after ${steps} call(s).`
        : `Reached the ceiling for role "${role}" — ${steps} tool call(s), ` +
          `max_steps_total ${maxTotal}. Raise it in .gnomon/roles.toml if this ` +
          `role routinely needs more.`;
      say(paint(deps.ui, "yellow", `  [tools] ${note}`));

      // The budget is on tool calls and a wrap-up costs none, so the work
      // gathered so far is answered from rather than discarded.
      deps.progress.start(`${usedModel} — wrapping up`);
      working.push({
        role: "system",
        content:
          `No tools are attached to this final call, so answer now from what ` +
          `you already have. If a change you were asked to make was never ` +
          `applied by a tool call, say so in your first line — never describe ` +
          `an edit you did not make as though you made it. Then say what you ` +
          `were unable to examine, so the answer is legibly partial.`,
      });
      const closingTarget = adaptTarget(state, active);
      let closing = await callEndpoint(
        closingTarget,
        working,
        [],
        modelTimeoutMs(config),
        deps.signal,
        state.sessionId,
        observe
      );
      turnUsage = addUsage(turnUsage, closing.usage);
      countUnmetered(closing);
      // The wrap-up instruction above is itself a system message after the
      // first, so a template that refuses one refuses this call even when
      // nothing earlier in the turn did.
      if (closing.steerRoleRejected) {
        closing = await callEndpoint(
          learnSteerRole(closingTarget),
          working,
          [],
          modelTimeoutMs(config),
          deps.signal,
          state.sessionId,
          observe
        );
        turnUsage = addUsage(turnUsage, closing.usage);
        countUnmetered(closing);
      }
      deps.progress.stop();

      const closed = closing.code === 0 && closing.content.trim() !== "";
      const content = closed ? `${closing.content.trim()}\n\n_[${note}]_` : result.content || note;

      // Measured at the end of the turn, from git — never the model's account.
      // Nothing may be still held back when the turn ends: a folded chunk
      // printed after the answer would describe work the reader has already
      // been given conclusions about.
      await jobs?.closeAll("turn_end");
      // A run that took a checkpoint is judged on whatever ending it got.
      await finishCheckpoint("stop");
      flushFold();
      counters.tree_delta = measureTreeDelta(workRootOf(state.config), treeBaseline);
      stampCitations(counters, content, workRootOf(state.config));
      return withEscalation({
        // The wall and stall paths are where markup actually survived: a turn
        // cut off mid-emission still returns whatever it had.
        content: noteMarkupInAnswer(content, counters),
        code: settle(code, 4),
        model: usedModel,
        endpoint: usedTarget.endpoint,
        endpoint_url: usedTarget.url,
        wire: { ...wireOf(adaptTarget(state, usedTarget)), tools_hash: offeredHash },
        verify: verifyOutcome,
        ...(verifyDetail ? { verifyDetail } : {}),
        toolSteps: steps,
        toolLog,
        usage: turnUsage,
        ...keepReasoning(closed ? closing.reasoning : result.reasoning),
        stop_reason: cutOut ? "truncated" : malformedOut ? "malformed" : stalled ? "stall" : "step_wall",
        stop_detail: cutOut
          ? { steps, repeats: consecutiveCut }
          : malformedOut
          ? { steps, repeats: consecutiveMalformed }
          : stalled
          ? { steps, repeats: loop.stall_repeats }
          : { steps, max_steps_total: maxTotal },
        counters,
        modelCalls: measured(),
        surface_changed: surfaceChanges.length > 0 ? surfaceChanges : undefined,
      });
    }

    if (checkpoint) {
      // Not a wall: compact and carry on. A session running unattended for
      // hours cannot depend on someone noticing and re-prompting.
      leg++;
      stepsThisLeg = 0;
      if (
        escalateDecl &&
        !escalation &&
        escalateDecl.on.includes("leg_wall") &&
        leg > escalateDecl.max_legs &&
        escalateNow("leg_wall", { lastNote: result.content || lastRationale })
      ) {
        continue;
      }
      noneStepsThisLeg = 0;
      if (stepDownEffort === "none" && usedTarget.reasoningEffort !== "none") {
        stepDownEffort = "low";
      }

      // The window of the endpoint answering, when it declares one: a cloud
      // model was trimmed to 60% of a default sized for a local one. Divided
      // by the measured ratio only under token_estimate = "calibrated".
      // Against a known window, by the measured ratio under any mode once a
      // response has reported usage (knownTrim); else as before.
      const legB = legBudget(resolveContext(config, usedTarget).max_context_tokens);
      const { budget, ratio, basis } = windowKnown(usedTarget)
        ? ledger.knownTrim(legB, usedTarget, false)
        : { ...ledger.trimBudget(legB, usedTarget), basis: undefined };
      const before = working.length;
      const trimmed = trimWorking(working, budget, tokOptsFor(usedTarget), digestOn);
      if (trimmed.dropped > 0) {
        const estBefore = estOf(working, usedTarget);
        working.length = 0;
        working.push(...trimmed.messages);
            noteDigest(trimmed);
        ledger.trimmed(working, {
          why: "leg",
          dropped: trimmed.dropped,
          before: estBefore,
          after: estOf(working, usedTarget),
          budget,
          ...(ratio !== undefined ? { ratio } : {}),
          ...(basis !== undefined ? { basis } : {}),
        });
        say(
          paint(
            deps.ui,
            "gray",
            `  [context] turn grew past the window — dropped ${trimmed.dropped} ` +
              `of ${before} steps of working context`
          )
        );
      }

      if (legLedgerOn) {
        for (let k = working.length - 1; k >= 0; k--) {
          if (isLegLedger(working[k]!)) working.splice(k, 1);
        }
        working.push({
          role: "system",
          content: buildLegLedger({
            leg,
            stepsUsed: steps,
            stepsLeft: Math.max(0, maxTotal - steps),
            ...handoffChangedNow(),
            checks: handoffChecks,
            todos: state.todos ?? [],
            ...(grindState.cp
              ? { checkpoint: `A checkpoint of an earlier answer was saved (phase ${grindState.phase}).` }
              : {}),
          }),
        });
        counters.leg_ledger_updates = (counters.leg_ledger_updates ?? 0) + 1;
      }

      say(
        paint(
          deps.ui,
          "gray",
          `  [tools] ${steps}/${maxTotal} calls — continuing (leg ${leg})`
        )
      );
      deps.progress.start(`${usedModel} — leg ${leg}, ${steps} call(s) so far`);
    }

    // Echo the assistant turn back verbatim — some backends validate that a
    // tool result answers a tool call they can see.
    working.push({
      role: "assistant",
      content: result.content ?? "",
      tool_calls: result.rawToolCalls,
      // Sent only where replay is on (declared, or by default); see callEndpoint.
      ...replayFields(result),
    });

    // Models usually say why before they call something, and that text was
    // being discarded — leaving an approval prompt that showed a command and
    // no reason for it. Approving a row of symbols is not oversight.
    // /cot decides how much of the live "while it works" trace to show.
    const split = splitThinking(result.content ?? "");
    // Reasoning arrives two ways: inside <think> tags in the content, or on
    // the provider's own reasoning channel (`reasoning_content`), which is
    // where GLM, DeepSeek, Kimi and Qwen-over-API put it. Only the first was
    // ever shown, so on those models the trace was tool calls with no reason
    // for any of them. A provider's "no reasoning available" stand-in is not
    // reasoning and is dropped (isEmptyReasoning).
    const reasoning = reasoningOf(result.reasoning, split.think);
    if (deps.events?.text) {
      const prose = split.answer.trim();
      if (reasoning) deps.events.text("thought", reasoning);
      if (prose) deps.events.text(depth > 0 ? "thought" : "message", prose);
    }
    // `work` shows the reasoning and the prose in full — it folds STEPS, not
    // thinking. Leaving it out here made the new default hide the chain of
    // thought, which is the opposite of what folding is for.
    const showTrace =
      deps.ui.cot === "full" || deps.ui.cot === "think" || deps.ui.cot === "work";
    // Derived from the reasoning text, whether or not the trace shows it.
    const uses = reasoning ? skillUse.noteReasoning(reasoning) : [];
    // Chain-of-thought as it happens — the model's <think> reasoning, at the
    // verbosity /think sets (collapse = one line, show = all, hide = none). This
    // is what "see it chewing" means; models that emit no <think> show nothing.
    //
    // Both are clipped and escaped by traceLines: under `collapse` a step shows
    // at most three rows of prose, and a step that repeats the last one's
    // prose word for word shows none -- the operator already read it.
    //
    // `✻` marks reasoning (muted: it is the model thinking aloud) and `●` the
    // prose it wrote for the reader (full weight: it is the model talking to
    // you). Under `collapse` each shows at most three rows and says how many
    // it held back.
    if (showTrace) {
      const columns = terminalWidth();
      if (reasoning) sayReasoning(reasoning, uses);
      // A tool-call parser's leaked tag start (`<t`) beside a real call is not prose.
      const rationale = isToolTagStub(split.answer.trim()) ? "" : split.answer.trim();
      if (rationale && rationale !== lastRationale) {
        keepThink(state, "prose", rationale);
        traceLines(rationale, deps.ui.think === "hide" ? "collapse" : deps.ui.think, columns, {
          reserve: 6 + (deps.gutter ?? 0),
          hint: takeThinkHint(),
        }).forEach((line, i) =>
          say(i === 0 ? `  ${paint(deps.ui, "bold", "●")} ${line}` : `    ${line}`)
        );
      }
      lastRationale = rationale;
    }

    // Launch consecutive read-only calls together.
    //
    // The loop executed strictly one call at a time, and a turn's calls bunch
    // during recon -- read five files, then decide. Overlapping those is one of
    // the three levers ForgeCode reports for the same model, and it is the only
    // one that costs nothing in behaviour: the tools in CONCURRENT_SAFE cannot
    // write, spawn, reach the network, or touch session state, so running two
    // at once cannot change the result of either.
    //
    // Results are consumed in DECLARED order below, whatever order they finish
    // in, so every counter, the tool log and the transcript are byte-identical
    // to the sequential path. That is what keeps the determinism result honest:
    // this is a wall-clock change, not a behaviour change.
    // Records first: anything that changed them since the last check -- a
    // background job a previous call started, say -- is caught before more
    // tools run. Prefetched calls below are read-only, so they need no
    // snapshot of their own.
    const guard = ensureRecordGuard();
    {
      const between = guard.check("between_calls");
      if (between?.changes.length) return tampered(between);
      if (between) noteRecords(between);
    }
    const prefetched = new Map<number, Promise<ToolOutcome>>();
    // When each prefetched call started: its wall time runs from there (TB4).
    const prefetchStarted = new Map<number, number>();
    // Never prefetch when every call has to ask.
    //
    // Under approval = "always" each prefetched call awaits ctx.approve, which
    // awaits readLine() -- and readLine holds ONE resolver. The second
    // concurrent prompt overwrote the first, which was then never called, so
    // the turn never settled and neither Esc nor Ctrl+C recovered it.
    // Reproduced with two leading `read` calls, which is ordinary model
    // behaviour: two approve> prompts appear, one is answerable, the session is
    // gone. `on_write` is unaffected -- read/glob/grep/compute are not writes
    // and ask nothing there -- which is why the default never showed this.
    //
    // Overlapping reads is a wall-clock optimisation. An operator who asked to
    // see every call before it runs has already said the wall clock is not what
    // they are optimising.
    // Room left under the wall. Checked here as well as in the execution loop
    // so the prefetch cannot do work the budget has no room to count.
    const roomUnderWall = maxTotal > 0 ? Math.max(0, maxTotal - steps) : 0;
    if (!deps.signal?.aborted && gate !== "always") {
      for (let i = 0; i < result.toolCalls.length; i++) {
        if (i >= roomUnderWall) break;
        const call = result.toolCalls[i]!;
        if (!concurrentSafe(call.name) || !offered.has(call.name)) break;
        prefetchStarted.set(i, Date.now());
        prefetched.set(i, executeTool(call.name, call.args, ctx, offered));
      }
      // One safe call on its own gains nothing and only adds a code path.
      if (prefetched.size < 2) prefetched.clear();
    }

    for (const [callIndex, call] of result.toolCalls.entries()) {
      // Stop between tools rather than mid-write: a cancelled turn should
      // never leave a half-applied change.
      if (deps.signal?.aborted) {
        deps.progress.stop();
        return cancelled();
      }
      // The wall holds INSIDE a batch too. The check above runs once per model
      // response, so on its own it can only notice the wall AFTER a batch has
      // already carried the turn past it. Measured, same harness as above, with
      // a model asking for 6 tool calls in every response and max_steps_total 8:
      // 12 calls ran before, 8 after. The bigger the batch a model likes to
      // emit, the further past its own ceiling the turn went.
      //
      // Skipped calls still get a tool result. Returning nothing for a call the
      // model can see in its own message leaves an unanswered tool_call_id, and
      // backends that validate that pairing reject the wrap-up request that
      // follows — the turn would end in an apparatus error instead of at its
      // ceiling. It is also the honest answer: the tool did not run.
      if (maxTotal <= 0 || steps >= maxTotal) {
        working.push({
          role: "tool",
          content:
            `Not run: this turn reached max_steps_total (${maxTotal}) before ` +
            `this call. No tool ran for it and nothing changed. Answer from ` +
            `what you already have.`,
          tool_call_id: call.id,
          tool_name: call.name,
        });
        continue;
      }
      steps++;
      stepsThisLeg++;
      callsSinceWrite++;
      // A `job wait` is time passing on a job that is still working, not the
      // model repeating itself: it never counts toward stall_repeats or the
      // alternation window (soft_shell.ts). Each wait is its own signature.
      recentCalls.push(
        call.name === JOB_TOOL && call.args.action === "wait" ? `${callSignature(call)}#${steps}` : callSignature(call)
      );
      // Keep enough history for the WIDER of the two stall tests. This was
      // stall_repeats * 2 = 6, so an 8-call alternation window could never be
      // filled and the check it guards never fired once. Still computed from the
      // wider of the two now that stall_repeats is declarable: a surface setting
      // it to 20 must not silently disable the alternation test instead.
      if (recentCalls.length > Math.max(loop.stall_repeats * 2, STALL_WINDOW)) {
        recentCalls.shift();
      }
      // `[approval] after_refusal`: the reason this call goes to a person even
      // though the gate or a standing approval would have let it run. Null --
      // always, unless a surface opted in -- changes nothing below.
      const escalated = offered.has(call.name) ? afterRefusal.check(call.name, call.args) : null;
      // `[approval] readonly_bash = "allow"`: a bash call read as read-only is
      // not gated under on_write (tools.ts readonlyBashExempt), and the record
      // says so. Never for an escalated call: that one asks.
      const exempt = escalated === null && offered.has(call.name) && readonlyBashExempt(call.name, call.args, ctx) !== null;
      const gated = (escalated !== null || (needsApproval(call.name, gate) && !exempt)) && offered.has(call.name);
      // A call the operator has to answer for is one they are watching, and
      // its prompt is written straight to the console rather than through
      // `say` — so anything held back has to land before it.
      const standing = escalated === null && (deps.standingApproval?.() ?? false);
      const askedIndividually = gated && !standing;
      if (askedIndividually) flushFold();
      deps.progress.stop();
      // `work` prints a step once it is done, so it can fold. A delegation is
      // the exception: its sub-turn prints while it runs, and that trace has
      // to sit under the step that started it, not above it.
      const announced =
        deps.ui.cot === "full" || deps.ui.cot === "tools" || (deps.ui.cot === "work" && call.name === "task");
      // A read that opens a skill file is the skill being used (skillRead).
      const skillId = skillRead(call, basename(config.gnomonDir));
      // The `skill` tool is skills being LEARNED (a proposal), drawn as a skill
      // row beside the read of one being used.
      const stepTool = skillId || call.name === "skill" ? SKILL_STEP : call.name;
      const stepDescribe = skillId ?? describeCall(call);
      if (announced) {
        if (deps.ui.cot === "work") flushFold();
        say(stepCallRow(deps.ui, stepTool, stepDescribe));
      }

      const eventCall: TurnEventCall | undefined = deps.events
        ? {
            id: call.id ?? "",
            name: call.name,
            args: call.args,
            describe: describeCall(call),
            gated,
            depth,
            ...(escalated !== null ? { escalated: true } : {}),
          }
        : undefined;
      if (eventCall) deps.events?.toolStart?.(eventCall);

      callApproval = undefined;
      // TB4: when the call started, kept beside its record. A prefetched call
      // started when it was prefetched. The live record is told a call is in
      // flight, so a run killed inside a long command says which and since when.
      const toolStartedAt = prefetchStarted.get(callIndex) ?? Date.now();
      toolInFlight = { tool: call.name, started_at: new Date(toolStartedAt).toISOString() };
      live?.step();
      let outcome: ToolOutcome;
      if (escalated !== null) {
        // Asked of a person this once. The gate reads "always" for this call
        // and the request says why, which is what keeps a standing approval
        // from answering it. Restored straight after: an escalatable call is
        // never prefetched, and calls run one at a time from here, so nothing
        // else reads ctx while it is changed. A call the rules refuse is still
        // refused before anyone is asked.
        const declared = { gate: ctx.gate, approve: ctx.approve };
        ctx.gate = "always";
        ctx.approve = (req) => {
          counters.after_refusal_asks = (counters.after_refusal_asks ?? 0) + 1;
          return declared.approve({ ...req, escalated });
        };
        try {
          outcome = await executeTool(call.name, call.args, ctx, offered);
        } finally {
          ctx.gate = declared.gate;
          ctx.approve = declared.approve;
        }
      } else {
        outcome =
          (await prefetched.get(callIndex)) ??
          (await executeTool(call.name, call.args, ctx, offered));
      }
      const toolTiming: ToolTiming = {
        tool: call.name,
        started_at: new Date(toolStartedAt).toISOString(),
        duration_ms: Date.now() - toolStartedAt,
        ...(depth > 0 ? { depth } : {}),
      };
      toolInFlight = undefined;
      deps.toolTimes?.push(toolTiming);
      afterRefusal.observe(call.name, call.args, mapBucket(outcome.code) === "refusal");
      code = worse(code, outcome.code);
      if (outcome.surface_drift) surfaceChanges.push(outcome.surface_drift);
      toolLog.push(outcome.summary);
      if (escalateDecl && !escalation) {
        recentActions.push(`${call.name} ${describeCall(call)} → ${outcome.summary}`.trim());
        if (recentActions.length > 12) recentActions.shift();
        if ((call.name === "write" || call.name === "edit") && outcome.code === 0 && typeof call.args?.path === "string") {
          const root = workRootOf(state.config);
          const rel = relative(root, resolve(root, String(call.args.path))).split(sep).join("/");
          if (!handoffWritten.includes(rel) && handoffWritten.length < 1000) handoffWritten.push(rel);
        } else if (call.name === "bash" && typeof call.args?.command === "string") {
          const command = String(call.args.command);
          if (isHandoffCheck(command)) {
            handoffChecks.push({ command, exit: typeof outcome.shell_exit === "number" ? outcome.shell_exit : null });
            if (handoffChecks.length > HANDOFF_MAX_CHECKS) handoffChecks.shift();
          }
        }
        const failed =
          outcome.code !== 0 || (call.name === "bash" && outcome.shell_exit !== undefined && outcome.shell_exit !== 0);
        failStreak = failed ? failStreak + 1 : 0;
      }
      const stepFailed =
        outcome.code !== 0 || (call.name === "bash" && outcome.shell_exit !== undefined && outcome.shell_exit !== 0);
      lastStepTools.push({ name: call.name, failed: stepFailed });
      if (call.name === "read" || call.name === "grep" || call.name === "glob") hypHasExplored = true;
      if ((call.name === "edit" || call.name === "write") && !stepFailed) hypRanBashAfterWrite = false;
      if (call.name === "bash") {
        hypRanBashAfterWrite = true;
        if (hypFlags.require_f2p && !stepFailed && ctx.preImages && ctx.preImages.size > 0) {
          try {
            const parsedArgs = typeof call.args === "string" ? JSON.parse(call.args) : (call.args ?? {});
            const cmd = String((parsedArgs as Record<string, unknown>)?.command ?? "");
            if (TEST_CMD_RE.test(cmd)) hypLastPassTestCmd = cmd;
          } catch {}
        }
      }
      if (lastStepTools.length > 8) lastStepTools.shift();
      tally(call.name, "calls");
      const outcomeBucket = mapBucket(outcome.code);
      if (outcomeBucket === "refusal") {
        tally(call.name, "refusals");
        // Every call to this tool refused, and enough of them to mean it.
        //
        // A pattern list that compiles but matches nothing is invisible: the
        // surface looks configured, the role looks equipped, and every call
        // comes back refused. Measured on a greenfield run: 8 bash calls, 8
        // refusals, a stall, and nothing built -- because an allow-list written
        // `'...\\s'` in a TOML literal string is a valid regex that matches no
        // command. auditSurface cannot catch that; it only compiles patterns,
        // and this one compiles.
        //
        // So say it where it is unmissable, once, while the run is happening.
        const t = counters.per_tool?.[call.name];
        if (t && t.calls === t.refusals && t.refusals === loop.all_refused_notice) {
          say(
            paint(
              deps.ui,
              "yellow",
              `  [tools] every ${call.name} call so far has been refused (${t.refusals}/${t.refusals}). ` +
                `If that is not what you intended, check this role's ${call.name === "bash" ? "bash_allow/bash_deny" : "tool list and write_allow"} ` +
                `— a pattern can compile and still match nothing.`
            )
          );
        }
      }
      else if (outcomeBucket === "apparatus_failure") tally(call.name, "apparatus");
      // "the last thing it did changed something" separates a turn that
      // finished its work from one that stopped after looking around.
      counters.final_step_was_write =
        ((call.name === "write" || call.name === "edit") && outcome.code === 0) ||
        outcome.worktree_changed === true;

      // The sweep knobs' records (§32): which tier a compat edit matched at,
      // which listed hosts a download reached, and whether this turn wrote
      // the checklist the todo gate judges.
      if (outcome.edit_tier && counters.edit_match) counters.edit_match[outcome.edit_tier]++;
      if (outcome.package_index && counters.package_index) {
        counters.package_index.admitted++;
        counters.package_index.hosts = [...new Set([...counters.package_index.hosts, ...outcome.package_index])].sort();
      }
      if (verify?.report !== undefined) {
        const captured = call.name === "write" || call.name === "edit";
        // Only these built-ins are known here not to change repository inputs.
        // External/server tools have no complete, restorable pre-image contract.
        const uncaptured = !captured && !["read","list","glob","grep","todo","note"].includes(call.name);
        // Even a failed command/server tool may have written before returning.
        if (uncaptured) unknownReportInputs = true;
        if (verifyDetail?.report && (captured || uncaptured || outcome.worktree_changed === true || outcome.worktree_changed === null)) {
          verifyDetail = {exit: null, rounds: verifyRuns, reason: "inputs changed after last report; no fresh evidence"};
          verifyOutcome = "unrunnable";
          deps.audit?.write("verify", {role,command:verify.command,phase:"report_invalidated",report_format:"junit",unrunnable:true,passed:false,verdict:"unrunnable",reason:verifyDetail.reason,exit:null});
        }
      }
      if (call.name === "todo" && outcome.code === 0) todoWrittenThisTurn = true;

      // A check, for the completion gate: a bash command that ran (its own
      // exit status is the model's to read) after the gate handed the turn back.
      if (gateOn && gateState.rounds > 0 && call.name === "bash" && outcome.code === 0) {
        gateState.checksSince++;
        counters.completion_gate!.checks++;
      }
      // For the checkpoint (checkpoint_grind.ts): the most recent test command
      // that exited 0 is the check the checkpoint is scored with.
      if (grindOn && call.name === "bash" && outcome.code === 0 && readVerifyExit(outcome).passed) {
        const command = String(call.args?.command ?? "");
        if (isTestCommand(command)) lastPassingTest = command;
      }
      // For the finish gate: the calls that ran (its claim/evidence check), and
      // any tool call that ran after it handed back.
      if (finishOn && outcome.code === 0) {
        finishCalls.push({ name: call.name, ...(call.name === "bash" ? { command: String(call.args?.command ?? "") } : {}) });
        if (finishState.rounds > 0) {
          finishState.toolsSince++;
          counters.finish_gate!.tool_calls++;
        }
      }

      if ((call.name === "write" || call.name === "edit") && outcome.code === 0) {
        counters.writes++;
        touchedFiles = true;
        writeSinceLastExec = true;
        // A write is progress: the idle streak, and its nudge cadence, restart.
        callsSinceWrite = 0;
        callsAtLastNudge = 0;
      } else if (outcome.worktree_changed) {
        counters.worktree_moves++;
        // Shell-mediated progress. In the 48-task benchmark arm, 49 of the 50
        // nudged trials had made no write/edit call at all — the model was
        // editing through heredocs and `sed -i`, so the counter read a working
        // agent as an idle one and told it to stop. Nudged trials passed 8/50
        // against 34/69 for un-nudged ones.
        //
        // The streak restarts; `touchedFiles` deliberately does not. That flag
        // means `verify.after = "write"`, a published enumeration, and bash is
        // enabled by default — so counting shell work as a write would silently
        // turn "write" into "always" for any turn that shelled out.
        //
        // What that reasoning left undocumented is the cost, and by this
        // repository's own measurement eight lines above the cost is MOST
        // turns: the declared check simply does not run for them, and the turn
        // is reported exactly like one that passed it. Recorded here so the
        // gate can say so rather than skip in silence.
        shellTouchedWorktree = true;
        callsSinceWrite = 0;
        callsAtLastNudge = 0;
      } else if (outcome.worktree_changed === null) {
        // Ran, and nobody can say whether it changed anything: the tree could
        // not be stamped (tools.ts worktreeMoved). Until #62 this case did not
        // exist -- the walk stopped at its cap and stamped what it had seen,
        // so in a 30,000-file tree 7 of 20 edits did not move the stamp, and
        // a working agent's commands were counted as idle and it was nudged.
        //
        // Neither progress nor idling, so the streak neither restarts nor
        // grows: the call is taken back out of the count it was added to at
        // the top of this loop. The nudge says "N calls without changing a
        // file", and this call is not known to be one of them.
        counters.worktree_unknown = (counters.worktree_unknown ?? 0) + 1;
        callsSinceWrite--;
        shellMayHaveTouched = true;
      }
      if (call.name === "bash" && outcome.code === 0) {
        writeSinceLastExec = false;
      }

      // The target is metadata; the content it carries is not. For bash the
      // target IS the action, so it is the whole command (redacted), not
      // the 70-character line the terminal prints (AuditTrail.action).
      // Computed once: the stall detectors below see what the record says.
      const callTarget =
        call.name === "bash" && typeof call.args.command === "string"
          ? deps.audit
            ? deps.audit.action(call.args.command)
            : call.args.command
          : describeCall(call);
      deps.audit?.write("tool_call", {
        role,
        tool: call.name,
        target: callTarget,
        gated,
        ...(exempt ? { exempt: "readonly_bash" } : {}),
        code: outcome.code,
        bucket: mapBucket(outcome.code),
        summary: outcome.summary,
        // What the stamp observed, for a call that took one: true, false, or
        // null for unknown. Written as observed, so an unknown is never
        // recorded as the false it used to be read as.
        ...(outcome.worktree_changed !== undefined ? { worktree_changed: outcome.worktree_changed } : {}),
        // TB4: when it started and how long it ran.
        started_at: toolTiming.started_at,
        duration_ms: toolTiming.duration_ms,
        ...(outcome.edit_tier ? { edit_tier: outcome.edit_tier } : {}),
        ...(outcome.package_index ? { package_index: outcome.package_index } : {}),
        // `[governance]` (CONTRACTS.md §36): only when a level is declared.
        ...(outcome.governance ? { governance: outcome.governance } : {}),
        ...(outcome.observationHash ? { observation_hash: outcome.observationHash } : {}),
        ...(outcome.tainted ? { tainted: outcome.tainted } : {}),
        ...(outcome.policyVerdict ? { policy_verdict: outcome.policyVerdict } : {}),
        ...(outcome.images?.length ? { image_sha256s: outcome.images.map((i) => i.sha256) } : {}),
        args: deps.audit.text(JSON.stringify(call.args)),
        result: deps.audit.text(outcome.content),
      });
      observeStall(call, outcome, callTarget);
      // After the call and its record: did it change gnomon's own records?
      // Not for read-only tools, which cannot.
      if (!concurrentSafe(call.name)) {
        const during = guard.check("during_call");
        if (during?.changes.length) return tampered(during, call);
        if (during) noteRecords(during, call);
      }
      if (eventCall) deps.events?.toolEnd?.(eventCall, outcome);
      // After the guard's check, so the guard compares the records the call
      // left; the record's own write is noted as gnomon's (live_record.ts).
      live?.step();

      // After the call and its record, never before: the shadow is told what
      // happened and the loop takes nothing back. `turnUsage` here covers the
      // model call that produced this tool call and not the next one, which
      // has not been made yet.
      shadow?.call({
        tool: call.name,
        args: call.args,
        code: outcome.code,
        bucket: mapBucket(outcome.code),
        summary: outcome.summary,
        gated,
        standing,
        approval: callApproval,
        tokens: (turnUsage?.input ?? 0) + (turnUsage?.output ?? 0),
      });

      const bucket = mapBucket(outcome.code);
      // A command that ran and exited non-zero is a TOOL success and a WORK
      // failure. It printed a green ✓ beside "exit 1", which read as passed.
      const shellFailed =
        bucket === "result" && outcome.shell_exit !== undefined && outcome.shell_exit !== 0;
      const glyph = shellFailed ? "✗" : bucket === "result" ? "✓" : bucket === "refusal" ? "⚠" : "✗";
      const bcolor = shellFailed ? "yellow" : bucket === "result" ? "green" : bucket === "refusal" ? "yellow" : "red";
      // Skill attribution is read off calls that ran: a refused read is no use.
      if (bucket === "result") {
        if (skillId) skillUse.noteRead(skillId);
        else if (call.name === "skill" && call.args.kind === "memory" && typeof call.args.name === "string") memoryUse.noteProposed(memoryId(call.args.name));
        else if (call.name === "skill" && typeof call.args.name === "string") skillUse.noteProposed(skillIdOf(call.args.name));
        else {
          const memId = memoryRead(call, basename(config.gnomonDir));
          if (memId) memoryUse.noteRead(memId);
        }
      }
      if (announced) {
        say(stepResultRow(deps.ui, { glyph, colour: bcolor, summary: outcome.summary, glimpse: outcome.glimpse }));
      } else if (deps.ui.cot === "work") {
        const step: FoldStep = {
          tool: stepTool,
          describe: stepDescribe,
          path: typeof call.args.path === "string" ? call.args.path : undefined,
          glyph,
          colour: bcolor,
          summary: outcome.summary,
          ...(outcome.glimpse ? { glimpse: outcome.glimpse } : {}),
        };
        // Everything that must stay visible: it failed, it was refused, it
        // moved the tree, it moved the surface, or the operator was asked
        // about it. Anything else is recon and can be counted rather than
        // listed.
        const foldable =
          bucket === "result" &&
          // write/edit move the tree without bash's stamp, so worktree_changed
          // is undefined for them. Folding them printed "edit ×7 · nothing
          // changed" over seven successful edits -- the exact failure the
          // comment at the top of the fold exists to rule out.
          call.name !== "write" &&
          call.name !== "edit" &&
          // Using a skill is a step the operator follows, not recon to count.
          skillId === null &&
          call.name !== "skill" &&
          // The tool succeeding is not the work succeeding. `bash` returns
          // TOOL_OK for a command that ran and exited 1, so this check is what
          // stops a failing test run or a broken script being counted as one
          // more quiet step. Undefined means the tool ran no command.
          (outcome.shell_exit === undefined || outcome.shell_exit === 0) &&
          // The folded line ends "nothing changed". Unknown (null) is not
          // nothing, so a call the stamp could not see is printed in full.
          (outcome.worktree_changed === undefined || outcome.worktree_changed === false) &&
          !outcome.surface_drift &&
          !askedIndividually;
        if (foldable) {
          pendingFold.push(step);
        } else {
          flushFold();
          emitStep(step);
        }
      } else if (deps.ui.cot === "brief") {
        // One line per step: the call and what it returned.
        say(
          fitRow(
            paint(deps.ui, stepTool === SKILL_STEP ? "magenta" : "cyan", `  • ${stepTool === SKILL_STEP ? "skill" : call.name}`) +
              paint(deps.ui, "gray", ` ${safeForPrompt(stepDescribe)} `) +
              paint(deps.ui, bcolor, `${glyph} ${summaryResult(outcome.summary)}`),
            terminalWidth()
          )
        );
      }
      // think / off: no per-tool line — the spinner still shows activity.

      if (outcome.images && outcome.images.length > 0 && ctx.spill?.writeBinary) {
        for (const img of outcome.images) {
          const saved = ctx.spill.writeBinary(Buffer.from(img.data, "base64"), call.name, extFromMime(img.mimeType));
          if (saved) img.spillPath = saved;
        }
      }
      let observationContent = outcome.content;
      if (config.policy?.data_classes?.redact_before_model === true && observationContent) {
        const redacted = redactToolOutputByDataClasses(observationContent, config.policy.data_classes);
        if (redacted.redactions > 0) {
          observationContent = redacted.text;
        }
      }
      if (sideOps?.enabled && outcome.content.length >= sideOps.min_bytes) {
        const sideEp = sideOps.endpoint ? resolveEndpoint(config, sideOps.endpoint) : undefined;
        const sideTarget: RouteTarget | undefined =
          sideOps.mode !== "deterministic" && sideEp
            ? {
                url: sideEp.url,
                model: sideOps.model ?? route.target.model,
                kind: sideEp.kind ?? "openai",
                temperature: 0,
                top_p: 1,
                ...(sideEp.api_key_env ? { apiKeyEnv: sideEp.api_key_env } : {}),
                ...(sideEp.api_key_cmd ? { apiKeyCmd: sideEp.api_key_cmd } : {}),
                ...(sideEp.api_key_refresh_cmd ? { apiKeyRefreshCmd: sideEp.api_key_refresh_cmd } : {}),
                ...(typeof sideEp.api_key_cmd_timeout_ms === "number" && Number.isFinite(sideEp.api_key_cmd_timeout_ms)
                  ? { apiKeyCmdTimeoutMs: Math.min(60_000, Math.max(1_000, Math.round(sideEp.api_key_cmd_timeout_ms))) }
                  : {}),
                ...(sideEp.auth_header ? { authHeader: sideEp.auth_header } : {}),
                ...(sideEp.auth_scheme ? { authScheme: sideEp.auth_scheme } : {}),
                ...(sideEp.aws_region ? { awsRegion: sideEp.aws_region } : {}),
                ...(sideEp.aws_service ? { awsService: sideEp.aws_service } : {}),
                cachePriority: "ephemeral",
                agentPhase: "verify",
              }
            : sideOps.mode !== "deterministic" && isLocalEndpoint(route.target.url)
              ? {
                  ...route.target,
                  ...(sideOps.model ? { model: sideOps.model } : {}),
                  cachePriority: "ephemeral",
                  agentPhase: "verify",
                }
              : undefined;
        const digested = await digestToolOutputSideOp(outcome.content, {
          tool: call.name,
          describe: stepDescribe,
          minBytes: sideOps.min_bytes,
          mode: sideOps.mode,
          target: sideTarget,
          ...(sideTarget
            ? {
                callModel: async (t, msgs, sid) => {
                  const r = await callEndpoint(t, msgs, [], 15_000, deps.signal, sid);
                  return { code: r.code, content: r.content };
                },
              }
            : {}),
        });
        if (digested.tier !== "passthrough" && digested.savedBytes > 0) {
          observationContent = digested.content;
          say(
            paint(
              deps.ui,
              "gray",
              `  [side-op] ${digested.tier} distilled ${call.name} (${digested.rawBytes} → ${digested.rawBytes - digested.savedBytes} bytes, prefix preserved)`
            )
          );
        }
      }

      const observation: ChatMessage = {
        role: "tool",
        content: (() => {
          if (hypFlags.deadline_guard && !hypWrapUpNoteSent) {
            const ds = inspectDeadline(deps.deadline, hypNow());
            if (ds.shouldEmitWrapUpNote) {
              hypWrapUpNoteSent = true;
              const secs = Math.max(1, Math.round(ds.remainingMs / 1000));
              return `${observationContent}\n[deadline guard: ${secs}s remaining — finish current edit, commit if required, and give your final answer now.]`;
            }
          }
          return observationContent;
        })(),
        ...(outcome.images && outcome.images.length > 0 ? { images: outcome.images } : {}),
        tool_call_id: call.id,
        tool_name: call.name,
      };
      working.push(observation);
      if (outcome.images && outcome.images.length > 0) {
        pruneVisionFrames(working, browserPolicy?.maxVisionFrames ?? DEFAULT_MAX_VISION_FRAMES);
      }
      recentCallOutputs.push(`${outcome.code}|${outcome.content.slice(0, 256)}|${outcome.content.slice(-256)}`);
      if (recentCallOutputs.length > Math.max(loop.stall_repeats * 2, STALL_WINDOW)) {
        recentCallOutputs.shift();
      }
      if (mask) {
        observationSeq++;
        // A change to the worktree is what "acted on" means for a failure
        // the masking keeps (context_hygiene.ts maskObservations).
        if (
          ((call.name === "write" || call.name === "edit") && outcome.code === 0) ||
          outcome.worktree_changed === true
        ) {
          lastChangeSeq = observationSeq;
        }
        observations.set(
          observation,
          observationMeta(call.name, call.args, describeCall(call), outcome, observationSeq)
        );
      }
      // Both branches did the same thing. The spinner was stopped before the
      // tool ran, so this restarts it either way.
      deps.progress.start(`${usedModel} — ${steps} tool call(s) so far`);
    }

    // Flailing? Many calls, none of them a write. Unlike the stall check this
    // does not require the calls to be identical — the measured failure mode is
    // a model trying many *different* things and changing nothing. Re-nudge
    // every nudge_after_idle calls without a write (a single reminder is easy to
    // ignore, and the overnight sweep showed weak models grinding 7–9 tasks to
    // the timeout wall), and let the turn continue: a genuine long solve keeps
    // working, a flailer gets repeated reason to conclude.
    // 0 turns it off (12 by default): see ResolvedLoop.nudge_after_idle.
    if (loop.nudge_after_idle > 0 && callsSinceWrite - callsAtLastNudge >= loop.nudge_after_idle) {
      counters.nudges++;
      // A fresh nudge is a fresh chance to answer: clear the blank streak so a
      // later blank is not judged against blanks from 12 calls ago.
      consecutiveEmpty = 0;
      counters.first_nudge_step ??= steps;
      callsAtLastNudge = callsSinceWrite;
      deps.progress.stop();
      say(
        paint(
          deps.ui,
          "gray",
          `  [tools] ${callsSinceWrite} call(s) without changing a file — nudging to decide`
        )
      );
      working.push(ledger.tag({
        role: "system",
        content:
          `You have run ${callsSinceWrite} tool calls without changing a file. ` +
          `If you have found what you need, act on it now: make the change the ` +
          `request asked for, or -- if the request was a question, a recap or a ` +
          `review -- stop calling tools and answer it. If the task ` +
          `cannot be completed, say so plainly and stop — state what you were ` +
          `unable to do and why. Do not keep investigating without acting.`,
      }, "nudge"));
      deps.progress.start(`${usedModel} — ${steps} tool call(s) so far`);
    }

    // Converging? Past the role's converge_after fraction, push the model to
    // stop exploring and submit what already works, or conclude it cannot. This
    // fires on budget consumed regardless of whether the model is writing, and
    // re-fires every checkpoint's worth of calls as the remaining budget
    // shrinks — the pressure rises toward the wall. It targets the measured
    // timeout gap: converge before the external clock kills the process with
    // nothing submitted. Only active where the surface opts in.
    if (steps >= convergeAt && steps - stepsAtLastConverge >= loop.converge_refire) {
      stepsAtLastConverge = steps;
      const left = Math.max(0, maxTotal - steps);
      deps.progress.stop();
      say(
        paint(
          deps.ui,
          "yellow",
          `  [tools] budget ${steps}/${maxTotal} — urging convergence (${left} call(s) left)`
        )
      );
      working.push(ledger.tag({
        role: "system",
        content:
          `You have used ${steps} of ${maxTotal} tool calls — about ${left} ` +
          `remain, and when they run out any work you have not applied is lost. ` +
          `Stop exploring now. Apply and submit what already works. If the task ` +
          `cannot be completed with what you have, say so plainly in your first ` +
          `line, state what blocked it, and stop — do not start new investigation.`,
      }, "converge"));
      deps.progress.start(`${usedModel} — ${steps} tool call(s), converging`);
    }

    // budget_50: half the step budget (or of a declared deadline) is spent and
    // the turn has not ended. Checked after the calls ran, so the move happens
    // between steps, never in the middle of one.
    if (escalateDecl && !escalation && escalateDecl.on.includes("budget_50")) {
      const halfSteps = maxTotal > 0 && steps * 2 >= maxTotal;
      const halfTime =
        deps.deadline !== undefined &&
        deps.deadline.total_ms > 0 &&
        ((deps.clock ?? Date.now)() - deps.deadline.started_at) * 2 >= deps.deadline.total_ms;
      if (halfSteps || halfTime) escalateNow("budget_50", { lastNote: lastRationale });
    }
    // deadline_share: the declared share of the --deadline budget has passed.
    // Time only: without a deadline it never fires.
    if (escalateDecl && !escalation && escalateDecl.on.includes("deadline_share")) {
      const d = deps.deadline;
      if (
        d !== undefined &&
        d.total_ms > 0 &&
        (deps.clock ?? Date.now)() - d.started_at >= escalateDecl.deadline_share * d.total_ms
      ) {
        escalateNow("deadline_share", { lastNote: lastRationale });
      }
    }
    // stuck: the executor is stuck, by either signal -- this many tool calls
    // in a row that failed, or this many that changed no file.
    if (escalateDecl && !escalation && escalateDecl.on.includes("stuck")) {
      if (failStreak >= escalateDecl.stuck_failures) {
        escalateNow("stuck", { lastNote: lastRationale, detail: "failures" });
      } else if (callsSinceWrite >= escalateDecl.stuck_steps) {
        escalateNow("stuck", { lastNote: lastRationale, detail: "no_progress" });
      }
    }
  }
}

/**
 * The startup line for a role that escalates, or undefined when it does not.
 * Said up front because "this turn may end on a different, billed model" is
 * the thing an operator most needs to know before typing.
 */
export function describeEscalation(e: EscalateRoute | undefined): string | undefined {
  if (!e) return undefined;
  return `Escalates to: ${e.model} at ${e.endpoint || e.url}, once per turn, on ${e.on.join(", ")}`;
}

/**
 * A short, readable form of a tool call, for the terminal and the compaction
 * summary. Not for the audit trail: a command cut at 70 characters, with its
 * whitespace folded, is not a record of what ran (the tool_call record keeps
 * the whole command — AuditTrail.action).
 */
function describeCall(call: ToolCall): string {
  const a = call.args;
  const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const clip = (v: string, n: number): string => (v.length > n ? `${v.slice(0, n)}…` : v);
  // glob/grep: the pattern is what the call is about; the path only scopes it.
  // It printed the path alone, and a glob with no path printed nothing at all.
  const pattern = text(a.pattern);
  if (pattern) return clip(pattern, 60) + (text(a.path) ? ` in ${text(a.path)}` : "");
  if (typeof a.path === "string") return String(a.path);
  if (typeof a.command === "string") return clip(text(a.command), 120);
  if (call.name === "task") {
    const role = text(a.role);
    const instruction = text(a.instruction);
    return clip(role && instruction ? `${role}: ${instruction}` : role || instruction, 120);
  }
  if (Array.isArray(a.todos)) return `${a.todos.length} item(s)`;
  // The `skill` tool writes a proposal for a person to accept; it never runs one.
  if (call.name === "skill") return text(a.name) ? `propose: ${clip(text(a.name), 80)}` : "propose";
  // Everything else (compute, webfetch, note, skill, job, MCP tools): the
  // first argument that reads as a subject. Verbatim and clipped, never
  // summarised.
  for (const key of ["expression", "url", "query", "name", "text", "action", "id"]) {
    const v = text(a[key]);
    if (v) return clip(v, 80);
  }
  return "";
}

/** bash timeout, from tools.toml. */
export function toolTimeoutMs(config: GnomonConfig): number {
  const declared = (config.tools.tools ?? []).find((t) => t.name === "bash");
  const secs = declared?.timeout_seconds;
  return typeof secs === "number" && secs > 0 ? secs * 1000 : 120_000;
}

// ---------------------------------------------------------------------------
// Compaction
// ---------------------------------------------------------------------------

/** What one compaction pass did. */
export interface CompactionResult {
  /** Turns folded into the summary by this pass */
  folded: number;
  /** Estimated tokens the fold reclaimed */
  reclaimed: number;
  /** Set when compaction was needed but could not run */
  problem?: string;
  /**
   * How the fold was written: "model" (the summary role answered) or
   * "fallback" (`summary_style = "structured"` only: the call failed or came
   * back empty and the harness built the record itself). Absent when nothing
   * was folded.
   */
  via?: "model" | "fallback";
  /** Said when the fold happened but not the way it was asked to (the fallback ran) */
  notice?: string;
}

/**
 * What compaction did since the last turn, stamped on the next turn's
 * `counters.compaction` (docs/CONTRACTS.md section 56). Present only under
 * `[context] summary_style = "structured"`, so a surface without the key
 * writes the records it always did.
 */
export interface CompactionCounters {
  v: 1;
  style: "structured";
  /** Fold passes since the previous turn record */
  passes: number;
  /** Passes written by the summary role */
  model: number;
  /** Passes the harness wrote itself because the summary call failed or was empty */
  fallback: number;
  folded: number;
  reclaimed: number;
}

const SUMMARY_INSTRUCTION =
  "You are compacting a coding session's history. Rewrite the material below " +
  "as a compact factual record for an agent that will continue this work.\n\n" +
  "Keep: decisions made, files touched, commands run and their outcomes, " +
  "constraints the user stated, and anything still unresolved.\n" +
  "Drop: pleasantries, restated questions, and reasoning that led nowhere.\n\n" +
  "Write plain prose or terse bullets. Do not address the user. Do not offer " +
  "to help. Output only the record.";

/**
 * `[context] summary_style = "structured"`: the same job, a fixed shape. The
 * section that matters most is UNVERIFIED. A record that states a belief as a
 * fact is inherited as one: a model that takes over from another (a hybrid
 * hand-off, a resumed session) read the earlier model's own self-check as
 * ground truth and built on it.
 */
export const STRUCTURED_SUMMARY_INSTRUCTION =
  "You are compacting a coding session's history. Rewrite the material below " +
  "as a record for an agent that will continue this work. Use exactly these " +
  "headed sections, in this order, and write `none` under one with nothing to say:\n\n" +
  "## Goal\nWhat the user asked for, in one or two sentences.\n" +
  "## Constraints\nRequirements the user stated, quoted verbatim from the task. Do not paraphrase.\n" +
  "## Decisions\nChoices made and the reason for each.\n" +
  "## Files touched\nOne path per line, with what changed.\n" +
  "## Verified\nOnly what an external check confirmed, each with the command or " +
  "evidence that confirmed it (a test run, a compiler, a file read).\n" +
  "## UNVERIFIED\nEvery claim the agent believes but has not checked against " +
  "something outside its own reasoning, one per line, as `UNVERIFIED: claim - basis`. " +
  "A self-check the agent wrote and ran itself is not external evidence. When " +
  "unsure whether something was verified, list it here.\n\n" +
  "Do not address the user. Do not offer to help. Output only the record.";

const FALLBACK_ACTIONS = 8;

/**
 * The record the harness writes when the summary call fails or comes back
 * empty (`summary_style = "structured"`). No model: the task text, the files
 * the turns changed, the last actions with how each ended, and the failing
 * check if the last verification failed. Everything it says came from the
 * turn records, and nothing in it is marked Verified.
 */
export function fallbackSummary(pending: PromptExchange[]): string {
  const clip1 = (t: string, n: number): string => {
    const one = t.replace(/\s+/g, " ").trim();
    return one.length > n ? `${one.slice(0, n - 1)}…` : one;
  };
  const task = pending.find((e) => e.input.trim())?.input ?? "";
  const files = new Set<string>();
  const actions: string[] = [];
  let failing = "";
  for (const e of pending) {
    for (const line of e.tool_log ?? []) {
      const m = /^(?:write|edit)\s+(\S+)/.exec(line);
      if (m && !/(?:denied|refused|failed)/.test(line)) files.add(m[1]!);
      actions.push(line);
      const v = /^verify — (.*)$/.exec(line);
      if (v) failing = /\b(fail|exit [1-9]|error)/i.test(v[1]!) ? v[1]! : "";
    }
  }
  const lines = [
    "## Goal",
    clip1(task, 400) || "none",
    "## Constraints",
    "none recorded (built without a model; see the Goal for the task text)",
    "## Decisions",
    "none recorded",
    "## Files touched",
    ...(files.size ? [...files].sort().map((f) => `- ${f}`) : ["none"]),
    "## Verified",
    "none (this record was built by the harness without a model)",
    "## UNVERIFIED",
    "UNVERIFIED: the outcome of every action below - the summary call failed, so none was reviewed",
    `## Last actions (${Math.min(actions.length, FALLBACK_ACTIONS)} of ${actions.length})`,
    ...(actions.length ? actions.slice(-FALLBACK_ACTIONS).map((a) => `- ${clip1(a, 160)}`) : ["none"]),
    "## Failing check",
    failing ? clip1(failing, 240) : "none seen",
  ];
  return lines.join("\n");
}

/**
 * Fold turns that no longer fit the window into a running summary.
 *
 * Called after a turn completes, not while building a prompt: summarising
 * needs an inference call, and keeping buildMessages synchronous and pure
 * keeps the windowing logic testable without a model.
 *
 * A deliberate trade-off: `discard` and `truncate` are bit-reproducible,
 * because they only ever drop text. `summary` is not — it asks a model what
 * mattered. The surface still determines that summarisation happens and which
 * role does it, but two runs can summarise differently. That is the price of
 * keeping long sessions coherent, and it is why `discard` remains the default.
 */
export async function compactSession(
  state: PromptState,
  systemPrompt: string,
  onNote?: (line: string) => void
): Promise<CompactionResult> {
  const target = currentTarget(state);
  const ctx = resolveContext(state.config, target);
  const wants = ctx.compaction === "summary" || ctx.policy === "summary";
  if (!wants) return { folded: 0, reclaimed: 0 };

  // Build against an empty next input to see what the window sheds.
  const probe = buildMessages(state, systemPrompt, "", target);
  const pending = probe.evicted.filter((e) => !e.folded);
  if (pending.length === 0) return { folded: 0, reclaimed: 0 };

  const role = ctx.summary_role;
  if (!state.config.roles[role]) {
    return {
      folded: 0,
      reclaimed: 0,
      problem:
        `context.summary_role = "${role}" is not defined in roles.toml, so ` +
        `${pending.length} turn(s) were dropped instead of summarised.`,
    };
  }

  const transcript = pending
    .map((e) => {
      const answer = splitThinking(e.output).answer || e.output;
      const tools = e.tool_log?.length ? `\n  tools: ${e.tool_log.join("; ")}` : "";
      return `--- turn ${e.turn} (${e.role})\nuser: ${e.input}\nassistant: ${answer}${tools}`;
    })
    .join("\n\n");

  // Summarise only the NEW turns and append, rather than re-summarising the
  // existing record every time.
  //
  // Re-folding the whole record on every eviction compounds loss: each pass
  // compresses what the last pass already compressed, so early facts decay
  // across generations the way a repeatedly re-encoded image does. In a stress
  // test that behaviour kept "avoid async-std, use tokio" and lost the
  // project's name. Appending keeps early sections at their first-generation
  // fidelity; the whole record is re-folded only when it grows past
  // retain_after, which is rare.
  const summaryTokens = estimateTokens(state.summary ?? "");
  const refold = summaryTokens > ctx.retain_after;
  const priorSummary =
    state.summary && refold
      ? `Existing record, which has grown too long — fold it together with the ` +
        `new material into one shorter record:\n${state.summary}\n\n`
      : "";

  onNote?.(
    refold
      ? `re-folding the record (${summaryTokens} tok) plus ${pending.length} turn(s) via ${role}…`
      : `compacting ${pending.length} turn(s) via ${role}…`
  );

  const structured = ctx.summary_style === "structured";
  const route = routeRole(state.config, role);
  const offload = resolveCompactionOffload(state.config);
  const offloadEp = offload ? resolveEndpoint(state.config, offload.endpoint) : undefined;
  const compactMsgs = [
    { role: "system" as const, content: structured ? STRUCTURED_SUMMARY_INSTRUCTION : SUMMARY_INSTRUCTION },
    { role: "user" as const, content: `${priorSummary}${transcript}` },
  ];
  let result: Awaited<ReturnType<typeof callEndpoint>>;
  if (offload && offloadEp) {
    const offloadTarget: RouteTarget = {
      url: offloadEp.url,
      model: offload.model ?? route.target.model,
      kind: offloadEp.kind ?? "openai",
      temperature: 0,
      top_p: 1,
      ...(offloadEp.api_key_env ? { apiKeyEnv: offloadEp.api_key_env } : {}),
      ...(offloadEp.api_key_cmd ? { apiKeyCmd: offloadEp.api_key_cmd } : {}),
      ...(offloadEp.auth_header ? { authHeader: offloadEp.auth_header } : {}),
      ...(offload.reasoning !== "off"
        ? { reasoningEffort: offload.reasoning }
        : { disableThinking: true, maxTokens: Math.max(route.target.maxTokens ?? 0, 1024) }),
      cachePriority: "ephemeral",
      agentPhase: "verify",
      computeBudget: "low",
    };
    onNote?.(`compacting ${pending.length} turn(s) via local offload ${offload.endpoint} (reasoning=${offload.reasoning})…`);
    result = await callEndpoint(offloadTarget, compactMsgs, [], modelTimeoutMs(state.config), undefined, state.sessionId);
    if (result.code !== 0) {
      // Rule 4: disclose degradation explicitly and fall back to the primary summary role.
      onNote?.(`compaction offload ${offload.endpoint} failed (code ${result.code}) — falling back to ${role}`);
      result = await callEndpoint(
        { ...adaptOutputLimit(state, route.target), cachePriority: "ephemeral" },
        compactMsgs,
        [],
        modelTimeoutMs(state.config),
        undefined,
        state.sessionId
      );
    }
  } else {
    result = await callEndpoint(
      { ...adaptOutputLimit(state, route.target), cachePriority: "ephemeral" },
      compactMsgs,
      [],
      // Compaction is a model call like any other and must honour the surface's
      // request_timeout_ms. Called with no config it fell through to the env var
      // and a different default, so the one turn most likely to be large was the
      // one given the shortest deadline.
      modelTimeoutMs(state.config),
      undefined,
      state.sessionId
    );
  }

  let folded_text = result.code === 0 ? splitThinking(result.content).answer.trim() : "";
  let via: "model" | "fallback" = "model";
  let note: string | undefined;
  if (!folded_text) {
    if (!structured) {
      if (result.code !== 0) {
        // Leaving them unfolded means they are simply dropped this turn and
        // retried next — losing them silently would be worse than a slow retry.
        return {
          folded: 0,
          reclaimed: 0,
          problem: `compaction failed (${result.content.slice(0, 80)}); turns left unfolded`,
        };
      }
      return { folded: 0, reclaimed: 0, problem: "compaction produced nothing" };
    }
    // Structured: the harness writes the record, so the turns fold anyway.
    folded_text = fallbackSummary(pending);
    via = "fallback";
    note =
      result.code !== 0
        ? `summary call failed (${result.content.slice(0, 80)}); folded with a harness-built record`
        : "summary call produced nothing; folded with a harness-built record";
  }
  // Append unless this pass re-folded everything.
  const summary =
    state.summary && !refold ? `${state.summary}\n\n${folded_text}` : folded_text;

  const before = pending.reduce(
    (n, e) => n + estimateTokens(e.input) + estimateTokens(e.output),
    0
  );
  const after = estimateTokens(summary) - estimateTokens(state.summary ?? "");

  state.summary = summary;
  for (const e of pending) e.folded = true;

  const reclaimed = Math.max(0, before - after);
  if (structured) {
    const c = (state.compaction ??= {
      v: 1,
      style: "structured",
      passes: 0,
      model: 0,
      fallback: 0,
      folded: 0,
      reclaimed: 0,
    });
    c.passes += 1;
    c[via] += 1;
    c.folded += pending.length;
    c.reclaimed += reclaimed;
  }
  return {
    folded: pending.length,
    reclaimed,
    ...(structured ? { via } : {}),
    ...(note ? { notice: note } : {}),
  };
}

// ---------------------------------------------------------------------------
// Model discovery
// ---------------------------------------------------------------------------

export interface EndpointModels {
  endpoint: string;
  url: string;
  models: string[];
  /** Why the list is empty, when it is */
  problem?: string;
}

/**
 * Ask each declared endpoint what it offers.
 *
 * Choosing a model per role meant already knowing the exact tag a backend
 * would accept — and a wrong tag surfaces as an opaque API error at the worst
 * moment. Listing is a read-only query against the endpoints the surface
 * already declares.
 */
/**
 * Does an endpoint URL point at local hardware — this box or the LAN — or a
 * remote cloud? The model list marks each so "which run on my machine" is not
 * left as a guess from the endpoint name (`go` at :4200 is local; `zen` is not).
 */
export async function listModels(config: GnomonConfig): Promise<EndpointModels[]> {
  const out: EndpointModels[] = [];

  for (const name of listEndpoints(config)) {
    const ep = resolveEndpoint(config, name);
    const kind = endpointKind(ep);
    // Ollama lists at /api/tags; OpenAI-shaped APIs at /v1/models.
    const listUrl =
      kind === "ollama"
        ? ep.url.replace(/\/api\/chat\/?$/, "/api/tags")
        : openAiModelsUrl(ep.url);

    const usesCmd = Boolean(ep.api_key_cmd);
    const usesSigV4 = ep.auth_scheme === "aws-sigv4";
    const key = ep.api_key_env ? process.env[ep.api_key_env] : undefined;
    if (ep.api_key_env && !key && !usesCmd && !usesSigV4) {
      out.push({
        endpoint: name,
        url: listUrl,
        models: [],
        problem: `$${ep.api_key_env} is not available — run: gnomon key set ${name}`,
      });
      continue;
    }

    const baseHeaders: Record<string, string> = {};
    try {
      if (new URL(listUrl).hostname.toLowerCase() === "api.anthropic.com" && ep.auth_header?.toLowerCase() === "x-api-key") {
        baseHeaders["anthropic-version"] = "2023-06-01";
      }
    } catch {
      /* ignore invalid URL */
    }
    const authTarget = {
      endpoint: name,
      url: listUrl,
      ...(ep.api_key_env ? { apiKeyEnv: ep.api_key_env } : {}),
      ...(ep.api_key_cmd ? { apiKeyCmd: ep.api_key_cmd } : {}),
      ...(ep.api_key_refresh_cmd ? { apiKeyRefreshCmd: ep.api_key_refresh_cmd } : {}),
      ...(typeof ep.api_key_cmd_timeout_ms === "number" && Number.isFinite(ep.api_key_cmd_timeout_ms)
        ? { apiKeyCmdTimeoutMs: Math.min(60_000, Math.max(1_000, Math.round(ep.api_key_cmd_timeout_ms))) }
        : {}),
      ...(ep.auth_header ? { authHeader: ep.auth_header } : {}),
      ...(ep.auth_scheme ? { authScheme: ep.auth_scheme } : {}),
      ...(ep.aws_region ? { awsRegion: ep.aws_region } : {}),
      ...(ep.aws_service ? { awsService: ep.aws_service } : {}),
    };

    try {
      const auth = await resolveEndpointAuthWithRenewal(baseHeaders, authTarget, "GET", "");
      if (!auth.ok) {
        out.push({ endpoint: name, url: listUrl, models: [], problem: auth.error });
        continue;
      }
      let res = await fetch(listUrl, {
        headers: auth.headers,
        signal: AbortSignal.timeout(8000),
      });
      if ((res.status === 401 || res.status === 403) && auth.usedCmd && authTarget.apiKeyCmd) {
        const refreshed = await resolveEndpointAuthWithRenewal(baseHeaders, authTarget, "GET", "", { forceRefresh: true });
        if (refreshed.ok) {
          await res.body?.cancel().catch(() => {});
          res = await fetch(listUrl, {
            headers: refreshed.headers,
            signal: AbortSignal.timeout(8000),
          });
        }
      }
      if (!res.ok) {
        out.push({
          endpoint: name,
          url: listUrl,
          models: [],
          problem: `${res.status} ${res.statusText}`,
        });
        continue;
      }
      const models = parseOpenAiModelIds(await res.json());
      out.push({ endpoint: name, url: listUrl, models });
    } catch (err) {
      out.push({
        endpoint: name,
        url: listUrl,
        models: [],
        problem: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Non-interactive execution
// ---------------------------------------------------------------------------

/** What the declared check came to (TurnResult.verifyDetail, the task record's verify_* fields). */
function reportAuditFields({status: _status, reason, verify_tests, ...fields}: ReportGate, redact: (value: string) => string) {
  // Do not turn two privacy-redacted labels into one apparent identity.
  // If any identity was redacted, omit the entire per-ID audit projection;
  // the raw local task and report digests still identify the observations.
  const hidden = verify_tests?.some(t => redact(t.id) !== t.id);
  return {...fields, ...(verify_tests && !hidden ? {verify_tests} : {}),
    ...(hidden ? {report_ids_redacted: true} : {}), ...(reason ? {report_reason: reason} : {})};
}
function reportDigests(r?: ReportGate) {
  return { ...(r?.verify_report_sha256 ? {verify_report_sha256:r.verify_report_sha256} : {}),
    ...(r?.verify_base_report_sha256 ? {verify_base_report_sha256:r.verify_base_report_sha256} : {}) };
}
export interface VerifyDetail {
  report?: ReportGate;
  exit: number | null;
  rounds: number;
  reason: string;
  tail?: string;
}

/**
 * The exit a `gnomon task` gives for its declared check, when the caller asked
 * for one (`--require-verify`, `[verify] exit_on_fail`), else null: the bucket
 * decides, as #211 documents. 1 (`failed`) for a check that ran and did not
 * pass: `failed`, `regressed`, `passed_unverified`. 4 (`preconditions_unmet`)
 * for one that never measured anything: `unrunnable`. `passed`, `declined`,
 * `skipped` and no check at all are not this function's to change.
 */
export function verifyExitCode(verify: TurnResult["verify"] | undefined): 1 | 4 | null {
  if (verify === "failed" || verify === "regressed" || verify === "passed_unverified") return 1;
  if (verify === "unrunnable") return 4;
  return null;
}

/** One task run, as data. Separated so a caller can compare runs. */
/**
 * The turn's own window, budget and trims, for the `turn` and `chain_stage`
 * audit records.
 *
 * `context_turns`, `context_dropped` and `context_tokens` beside them describe
 * the HISTORY a turn was given: earlier turns replayed, earlier turns left
 * out, and the estimate of the first request. A `gnomon task` run has no
 * earlier turn, so the first two are 0 by construction -- they read 0 in all
 * 450 task turn records the 2026-11-04 causal analysis read -- and nothing in
 * the record said what window the turn ran under or whether it trimmed. These
 * do. Empty when no request was recorded.
 */
export function contextFields(counters: TurnCounters | undefined): Record<string, number | string> {
  const mc = counters?.model_calls;
  if (!mc) return {};
  return {
    context_window: mc.window,
    context_budget: mc.budget,
    context_estimate: mc.estimate,
    context_trims: mc.trims.leg + mc.trims.overflow + (mc.trims.pre_call ?? 0),
    context_trimmed: mc.trims.dropped,
  };
}

export interface TaskRecord {
  /** Content hash of .gnomon/ — what determined this behaviour */
  surface_hash: string;
  /**
   * Every degradation this run recorded — the harness carrying on with less
   * than the surface declared. Absent when there were none.
   *
   * Here because `[audit]` is off on a scaffolded surface and `--json` silences
   * the transcript, so a scripted run that fell back to another endpoint, lost
   * an MCP server's tools, or skipped its declared check emitted clean JSON and
   * exit 0 with nothing anywhere. `docs/EVIDENCE.md` published 13/13
   * "announced AND recorded" measured by calling the loop directly — true of
   * the library, and unmeasured for the entry point CI actually uses.
   *
   * NOT reproducible, and deliberately grouped with the volatile fields for
   * that reason: `endpoint_fallback` and `mcp_server_unreachable` are the most
   * environment-dependent facts a run can produce.
   */
  degradations?: Array<Record<string, unknown>>;
  /**
   * Non-fatal findings from the surface audit, absent when there are none.
   *
   * The interactive path prints these; the scripted path discarded them, so a
   * CI run against a surface asking for an unimplemented edit format, or a role
   * whose allow-list admits an interpreter, saw nothing at all. Fatal findings
   * never reach here — they end the run with code 10 before a turn happens.
   */
  surface_problems?: Array<{ where: string; problem: string; fatal: boolean }>;
  /**
   * Present only when the surface grants more than the scaffold `gnomon init`
   * writes: whether this machine's user had trusted it, and if not, that the
   * run was clamped to the defaults. A clamped record's `surface_hash` names a
   * surface whose extra grants did NOT apply, and this is where it says so.
   */
  trust?: TrustOutcome;
  /**
   * Which harness build produced this record, e.g. `gnomon/0.1.0+abf40c0`.
   *
   * The surface hash says what rules the run was under; this says what code
   * read them. Without it the sentence the whole design exists to earn --
   * "if behaviour changed, the hash changed" -- is only half true, because
   * loop constants and the loop itself live outside the surface. Every
   * benchmark record written before this field was under-identified.
   */
  harness: string;
  role: string;
  model: string;
  endpoint?: string;
  input: string;
  output: string;
  code: number;
  bucket: string;
  tool_steps: number;
  tool_log: string[];
  skills: string[];
  /** Why the tool loop ended — a separate axis from `bucket`, never a
   * composite verdict with it. */
  stop_reason: StopReason;
  /** The numbers behind `stop_reason`, when it has any. `signal` names the
   * signal that ended a `killed` run. */
  stop_detail?: { steps?: number; max_steps_total?: number; repeats?: number; signal?: KillSignal; deadline?: string; budget_ms?: number; margin_ms?: number };
  /**
   * The declared `[verify]` check's outcome, when one ran. TurnResult has
   * carried it since its comment said a `gnomon task --json` consumer must be
   * able to tell a failed check from a clean pass -- and runTask never copied
   * it here, so that consumer could not (gnomon chaos, late_system_dropped:
   * a check that failed every round read `answered`, exit 0). Absent when no
   * check ran, so a record without one is the record it always was.
   */
  verify?: TurnResult["verify"];
  /**
   * The check's detail (#235), present only when the surface or the caller
   * asked: `[verify] record_detail` or `exit_on_fail`, or `--require-verify`.
   * `verify_exit` is the last run's exit (null: it never reached one),
   * `verify_rounds` how many runs the task made, `verify_reason` why the
   * verdict is what it is, `verify_tail` the last lines of the output of a
   * check that did not pass, redacted as the trail is. Absent otherwise, so a
   * record that did not ask is the record it always was.
   */
  verify_exit?: number | null;
  verify_tests?: CriterionTest[];
  verify_regression_count?: number;
  verify_preservation_count?: number;
  verify_head_only_count?: number;
  verify_base_only_count?: number;
  pinsNothing?: boolean;
  verify_rounds?: number;
  verify_reason?: string;
  verify_tail?: string;
  /** Counts the loop already kept and used to discard. */
  counters: TurnCounters;
  /**
   * When [chain] is declared, one entry per stage that ran, in order — each
   * with its OWN bucket, code and stop_reason.
   *
   * Rule 4 is why this is a list rather than a summary. Three stages produce
   * three outcomes, and a harness that publishes three buckets must not fold
   * them into a fourth. The top-level bucket on this record is the LAST stage
   * that ran, because that is the answer the operator receives — not a verdict
   * over the chain.
   */
  stages?: Array<{
    stage: number;
    role: string;
    model: string;
    code: number;
    bucket: string;
    stop_reason: StopReason;
    tool_steps: number;
    output: string;
  }>;
  /**
   * Fields that legitimately differ between two runs of the same task.
   * Kept apart so a comparison can ignore exactly these and nothing else.
   */
  /**
   * Everything that may differ between two runs of the same input. The
   * contract for `--json` is that anything *outside* this object is
   * reproducible, so the conformance gate diffs two runs and ignores this.
   *
   * Token counts are optional and appear only when the backend reported
   * them — an absent count is left out rather than written as 0.
   */
  volatile: {
    verify_report_sha256?: string;
    verify_base_report_sha256?: string;
    duration_ms: number;
    tokens_in?: number;
    tokens_out?: number;
    model_ms?: number;
    /** Metered model calls: those whose response reported usage. */
    requests?: number;
    /**
     * The declared `[shadow]`'s coverage: decisions it was asked to record and
     * decisions it recorded (shadow.ts ShadowCoverage). Absent without one.
     */
    shadow?: ShadowCoverage;
    /**
     * What came back for each model request: provider tokens (prompt,
     * cached, completion, reasoning), reasoning characters, code and clock.
     * The requests themselves are `counters.model_calls`. Absent when no
     * request went out. docs/CONTRACTS.md §29.
     */
    model_calls?: ModelCallsMeasured;
    /**
     * Each tool call's start (ISO 8601) and wall time, in the order they ran
     * (TB4). Absent when no tool ran. The `tool_call` audit records carry
     * the same two fields.
     */
    tool_calls?: ToolTiming[];
    /**
     * The tool call that was running when the record was written: only on a
     * partial or killed record (live_record.ts), and only inside a call.
     */
    tool_in_flight?: { tool: string; started_at: string };
    /**
     * `gnomon task --deadline`: the deadline, the budget it left at the start,
     * the margin the turn stops inside, and where it came from. Absent
     * without one.
     */
    deadline?: { at: string; budget_ms: number; margin_ms: number; source: "flag" | "env" };
    /** `counters.completion_gate.ms`, moved here: the gate's clock. §30. */
    completion_gate_ms?: number;
    /** With an escalation: the usage before and after the move. */
    escalation_usage?: { before?: TokenUsage; after?: TokenUsage; elapsed_ms?: number };
  };
  /**
   * Present only when the turn moved to its role's escalation model: the
   * trigger, the step, from and to, what was carried and its size, and the
   * model the turn ended on. Usage on each side is under `volatile`.
   */
  escalation?: Omit<EscalationRecord, "usage_before" | "usage_after" | "elapsed_ms">;
}

/** The run and attempt a coordinator (gnomon task --attempts) set in this child's environment. */
function attemptIdentity(): { run_id?: string; attempt?: number } {
  const run = process.env.GNOMON_ATTEMPT_RUN;
  const n = Number(process.env.GNOMON_ATTEMPT_NUMBER);
  if (!run || !Number.isInteger(n) || n < 1) return {};
  return { run_id: run, attempt: n };
}

/** The sampling seed a coordinator gave this attempt (diversity between attempts), or undefined. */
function attemptSeed(): number | undefined {
  const raw = process.env.GNOMON_ATTEMPT_SEED;
  if (!raw || !process.env.GNOMON_ATTEMPT_RUN) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) ? n : undefined;
}

/** One tool call's timing, as the record and the trail carry it (TB4). */
export interface ToolTiming {
  tool: string;
  /** ISO 8601, when the call started */
  started_at: string;
  duration_ms: number;
  /** Present, as 1, for a call a delegated sub-turn made */
  depth?: number;
}

/**
 * A turn's counters as the task record carries them: the completion gate's
 * `ms` taken out (it is in `volatile`). The same object when no gate ran.
 */
export function gateCountersOutsideVolatile(counters: TurnCounters): TurnCounters {
  const cg = counters.completion_gate;
  if (!cg) return counters;
  const { ms: _ms, ...rest } = cg;
  return { ...counters, completion_gate: rest };
}

export interface RunTaskOptions {
  role?: string;
  /**
   * `gnomon task --require-verify` (#235): the record carries the check's
   * detail (`verify_exit`, `verify_rounds`, `verify_reason`, `verify_tail`),
   * as `[verify] exit_on_fail` does. The exit is the command's (`verifyExitCode`).
   */
  requireVerify?: boolean;
  /** Approve gated tool calls. Without it every gated call is refused. */
  yes?: boolean;
  /** Emit progress lines to stderr */
  verbose?: boolean;
  /**
   * How the caller settled workspace trust (trust.ts), when the surface grants
   * more than the scaffold. Written to the trail after session_start and
   * carried on the record. The config passed in is already the one that
   * decision produced -- clamped or not -- so this only reports it.
   */
  trust?: TrustOutcome;
  /**
   * Where the run's stderr lines go: progress labels, `verbose` notes and the
   * warnings `--json` must not silence. `process.stderr` when absent, which is
   * what `gnomon task` uses. `gnomon chaos` passes a sink so it can score what
   * an operator would have been shown, without the run writing to its own
   * terminal.
   */
  stderr?: { write(text: string): unknown };
  /**
   * Filled by the run, for a caller that handles signals (`gnomon task`):
   * `kill` writes the record as it stands as `killed`, appends the `turn`
   * audit record and `session_end`, and returns the record. After the run has
   * concluded it returns the final record and writes nothing. Synchronous, so
   * a signal handler can call it. runTask installs no handler itself: a
   * caller running tasks in-process (`gnomon skill trial`) keeps its own.
   */
  interrupt?: TaskInterrupt;
  /**
   * `gnomon task --deadline` (or GNOMON_DEADLINE): the epoch milliseconds the
   * run must be over by, and where the value came from. The turn is told the
   * time left at `[turn] deadline_notes`, bash timeouts are clamped to it,
   * and at the deadline less `[turn] deadline_margin_ms` the turn stops
   * itself as `deadline`, with its final record and a sealed trail. Absent:
   * no clock, as before.
   */
  deadline?: { at: number; source: "flag" | "env" };
  /**
   * The clock `--deadline` reads its budget and its notes from: epoch
   * milliseconds, `Date.now` when absent. For tests, so the 40%/70% and
   * `deadline_notes` thresholds follow the script rather than the runner's
   * speed. The stop timer still runs on real time, `stopAt` less this clock's
   * reading at the start.
   */
  clock?: () => number;
}

/** See RunTaskOptions.interrupt. */
export interface TaskInterrupt {
  kill?: (signal: KillSignal) => TaskRecord | null;
  /**
   * Set once the run has started (its live record is open): end it on the
   * record as it stands because `err` was thrown out of runTask, and return
   * that record -- final, code 10, stop_reason "apparatus", the steps and
   * clock so far, the trail sealed. Null when nothing is left to end. What
   * `gnomon task` prints instead of "could not start" for a run that started.
   */
  fail?: (err: unknown) => Promise<TaskRecord | null>;
}

/** A span of milliseconds as "1h 2m", "7m 30s" or "45s", for the deadline notes. */
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return sec > 0 ? `${m}m ${sec}s` : `${m}m`;
  return `${sec}s`;
}

/**
 * `gnomon task`'s exit status: the bucket, as docs/CONTRACTS.md §1 says --
 * 0 result, 2 refusal, 10 apparatus_failure. One function so the command and
 * anything scoring a record (`gnomon chaos`) cannot read it two ways.
 */
export function taskExitCode(
  record: Pick<TaskRecord, "bucket"> & Partial<Pick<TaskRecord, "verify">>,
  opts: { requireVerify?: boolean } = {}
): 0 | 1 | 2 | 4 | 10 {
  const byBucket = record.bucket === "result" ? 0 : record.bucket === "refusal" ? 2 : 10;
  // #211 stands: a failed check leaves the task at its bucket's exit, 0. Only a
  // caller that asked (`--require-verify`, `[verify] exit_on_fail`) gets the
  // check in the exit, and only where the bucket said 0: a refusal or an
  // apparatus failure is never demoted or replaced by it.
  if (opts.requireVerify && byBucket === 0) return verifyExitCode(record.verify) ?? 0;
  return byBucket;
}

/** Does this surface (or this run) want the check in the exit and the record? */
export function verifyExitRequested(config: GnomonConfig, flag?: boolean): boolean {
  return flag === true || resolveVerify(config)?.exit_on_fail === true;
}

/**
 * The record of a task that never started: apparatus_failure, exit code 10.
 *
 * Used for a surface whose audit finds a fatal problem, and by `gnomon task`
 * when there is no surface to load at all. The second case used to throw out
 * of the command, reach main's catch and exit 1. 1 is `failed`, which is in the
 * `result` bucket, so a caller gating on the bucket read a run that never
 * started as one that ran and concluded (docs/CONTRACTS.md §1: `task` exits 0,
 * 2 or 10).
 */
export function unstartedTaskRecord(
  input: string,
  role: string | undefined,
  output: string
): TaskRecord {
  return {
    input,
    harness: harnessBuild(),
    output,
    role: role ?? "unknown",
    model: "",
    code: 10,
    bucket: "apparatus_failure",
    stop_reason: "apparatus",
    tool_steps: 0,
    tool_log: [],
    skills: [],
    surface_hash: "",
    counters: {
      writes: 0,
      worktree_moves: 0,
      nudges: 0,
      final_step_was_write: false,
      per_tool: {},
    },
    // The record shape is the same whether or not the run reached a model.
    // A consumer parsing --json must not have to special-case the failure
    // that never started, which is the one it is most likely to hit.
    volatile: { duration_ms: 0 },
  };
}

/**
 * The turn a throw out of the loop ended: `apparatus` (10) on the steps,
 * counters and tokens it had -- read off the live record's view of it, which
 * the turn keeps current at every step -- with a note for `output`
 * (failedNote), never the model's text. Without a view (no turn attached
 * yet), the route's model and no steps.
 */
export function turnAfterThrow(err: unknown, now: TurnSoFar | null, route: ReturnType<typeof routeRole>): TurnResult {
  const why = err instanceof Error ? err.message : String(err);
  return {
    content: failedNote(why),
    code: FAILED_CODE,
    model: now?.model ?? route.model,
    endpoint: now?.endpoint ?? route.target.endpoint,
    ...(now?.endpoint_url !== undefined ? { endpoint_url: now.endpoint_url } : {}),
    ...(now?.wire !== undefined ? { wire: now.wire } : {}),
    toolSteps: now?.toolSteps ?? 0,
    toolLog: now ? [...now.toolLog] : [],
    ...(now?.usage ? { usage: { ...now.usage } } : {}),
    stop_reason: "apparatus",
    counters: now
      ? structuredClone(now.counters)
      : { writes: 0, worktree_moves: 0, nudges: 0, final_step_was_write: false, per_tool: {} },
    ...(now?.modelCalls ? { modelCalls: structuredClone(now.modelCalls) } : {}),
  };
}

/**
 * Run one task without a terminal.
 *
 * This is the invocation a composition layer can put in a runbook: it takes a
 * task, uses only `.gnomon/` for configuration, references nothing outside
 * this repository, and returns a record.
 *
 * Approval is refused by default. A non-interactive run has nobody to ask, and
 * silently granting writes because no one is watching would invert the meaning
 * of `approval = "on_write"`.
 *
 * A throw before the run starts (no surface, a role it does not define, a root
 * that cannot be contained) reaches the caller, which says the task could not
 * start. A throw inside the turn does not: the turn ends `apparatus` (10) on
 * the steps it had (turnAfterThrow) and the run ends as any run does. dc1
 * (2026-11-12): the [verify] must-fail-first re-run threw after 58 tool calls,
 * `gnomon task` printed "could not start" with tool_steps 0 and duration 0,
 * and the live record was left `partial`. Anything else after the start is
 * `interrupt.fail`'s, for the caller to end the run on the record as it stands.
 */
export async function runTask(
  config: GnomonConfig,
  input: string,
  options: RunTaskOptions = {}
): Promise<TaskRecord> {
  applyCredentials(undefined, declaredKeyVars(config));
  const verifyDeclared = resolveVerify(config);

  // The surface audit ran only on the interactive path, so `gnomon task` -- the
  // non-interactive entry point, and the one every benchmark adapter uses --
  // started against surfaces nothing had checked. A fatal problem there is
  // worse than in a session, not better: there is nobody watching the console,
  // and a role silently widened by a typo'd key would simply run.
  //
  // Reported as an apparatus failure rather than a thrown error, because that
  // is what it is: the harness could not be configured, so no result of any
  // kind is available. Bucketing it as a refusal would let a misconfigured
  // surface look like a model declining the work.
  // Non-fatal findings are recorded too. The interactive path prints them; the
  // scripted path used to DISCARD them entirely, so a CI run against a surface
  // asking for an unimplemented edit format, or a role whose allow-list admits
  // an interpreter, saw nothing at all. A record is where a measured fact
  // belongs, and these are measured facts about the surface that produced the
  // record.
  const surfaceFindings = surfaceFindingsFor(config);
  {
    const fatal = surfaceFindings.filter((p) => p.fatal);
    if (fatal.length > 0) {
      const detail = fatal
        .map((p) => `${p.where}: ${p.problem}\n    ${p.fix}`)
        .join("\n  ");
      return unstartedTaskRecord(input, options.role, `Surface cannot be used:\n  ${detail}`);
    }
  }

  const routing = resolveRouting(config);
  // suggest needs someone to ask, and a task run has nobody. It falls back to
  // the declared default rather than silently promoting itself to auto.
  const role =
    options.role ??
    (routing.mode === "auto"
      ? routeInput(config, input, routing).role
      : routing.default);

  // A declared chain shapes the whole turn. An explicit --role overrides it:
  // asking for one role and silently getting three would be worse than having
  // no chain at all, and it is the same reasoning that lets an explicit /role
  // prefix beat the routing rules.
  const declaredChain = resolveChain(config);
  const chain = options.role || declaredChain.length < 2 ? [] : declaredChain;
  const chainGate = resolveChainGate(config);

  const state: PromptState = { config, exchanges: [], currentRole: role };
  // Where this task's bash runs, recorded for the next session (trust.ts
  // exec floor): a role that ran contained here may not leave it unasked.
  // First: a root holding gnomon's own code, its data dir or the home
  // directory cannot be contained at all (sixth review).
  assertContainableRoot(config);
  recordExecFloor(config);
  // The repository every gnomon git of this task names (git_safe.ts).
  pinSessionRepository(config);
  const ui: ResolvedUi = { ...resolveUi(config), spinner: false, color: false };
  // `let`, as are `shadow` and `trust` below: an MCP server whose tools
  // changed since they were pinned clamps the run after its servers connect
  // (settleMcpTools), and everything read from the declared grants is read
  // again from the clamped ones.
  let route = routeRole(config, role);

  const active = selectSkills(loadSkills(config), role, input);
  const systemPrompt = buildSystemPrompt(state, role, input);
  let built = buildMessages(state, systemPrompt, input, route.target);

  const errOut = options.stderr ?? process.stderr;
  const note = (line: string) => {
    if (options.verbose) errOut.write(`${line}\n`);
  };
  // Degradations are not chatter and `--json` must not silence them. `note` is
  // gated on `options.verbose`, which `gnomon-cli` sets to `!args.json` -- so a
  // scripted run whose endpoint fell back, whose MCP server never connected, or
  // whose declared check was skipped printed nothing at all. stderr, always:
  // stdout stays clean JSON for the consumer that asked for it.
  const warn = (line: string) => errOut.write(`${line}\n`);

  // Everything recorded as a degradation, collected on its way to the trail, so
  // the RECORD carries it too. `[audit]` is off on a scaffolded surface, which
  // means the trail is usually not there to read -- and the record always is.
  const degradations: Array<Record<string, unknown>> = [];

  // A non-interactive run is the one most likely to need a trail: nobody
  // watched it happen.
  const auditSettings = resolveAudit(config);
  const sessionId = `task-${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  // #279: two concurrent `gnomon task` runs in one workspace with `[audit]` on
  // both write into `.gnomon-audit/` and stop each other as `record_tamper`.
  // Acquire `<auditDir>/run.lock` BEFORE opening a trail so a second live run
  // refuses cleanly at start (exit 10) without touching the first run's records.
  let runLock: { release: () => void } | undefined;
  if (auditSettings.enabled) {
    const acquired = acquireRunLock(auditSettings.dir, { trail: `${sessionId}.jsonl` });
    if (!acquired.acquired) {
      return unstartedTaskRecord(
        input,
        role,
        `another gnomon task (pid ${acquired.holder.pid}, trail ${acquired.holder.trail}) is running in this workspace`
      );
    }
    runLock = acquired;
  }
  try {
  const audit = new AuditTrail(auditSettings, sessionId);
  // Set once `interrupt.kill` has written the killed turn and `session_end`.
  // The trail is sealed then, and a turn that runs on in-process (nothing
  // re-raised the signal) must not append to it: a record after session_end
  // reads as a trail somebody appended to. The per-call `model_call` record
  // of the request the kill cut off is the one that otherwise lands there.
  let sealedByKill = false;
  // Writes through, and keeps a copy of the degradations. Structural, which is
  // why TurnDeps.audit is an interface rather than the class.
  const auditForTurn: TurnAudit = {
    write: (kind, fields) => {
      if (sealedByKill) return;
      if (kind === "degradation") degradations.push(fields);
      audit.write(kind, fields);
    },
    text: (value) => audit.text(value),
    action: (value) => audit.action(value),
  };
  const surface_hash = recomputeManifest(config.gnomonDir).surface_hash;

  // The decision-model shadow, when the surface declares one. Log-only: it is
  // told what each turn did and changes none of it (shadow.ts). If it stops,
  // that is `shadow_unreachable`, recorded through auditForTurn so the record
  // carries it as well as the trail.
  const shadowStart = Date.now();
  let shadow = ShadowRecorder.create(config, { warn, audit: auditForTurn });
  // `--yes` answers for nobody; without it, nobody answers and the default is no.
  const shadowApprover = options.yes ? "flag" : "default";

  // `--deadline`: the budget runs from here, the start of the session. The
  // margin is capped at a tenth of the budget so a short deadline keeps most
  // of its time. The timer aborts the turn's signal with DEADLINE_ABORT; the
  // turn reads that as its `deadline` ending. unref'd: it must never be what
  // keeps a finished run's process alive.
  const clock = options.clock ?? Date.now;
  const deadlineStart = clock();
  // Each tool call's start and wall time, for `volatile.tool_calls` (TB4).
  const toolTimes: ToolTiming[] = [];
  let turnDeadline: Required<TurnDeadline> | undefined;
  let deadlineSignal: AbortSignal | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  if (options.deadline) {
    const settings = resolveDeadline(config);
    const budget = Math.max(0, options.deadline.at - deadlineStart);
    const marginMs = Math.min(settings.margin_ms, Math.floor(budget / 10));
    turnDeadline = {
      at: options.deadline.at,
      stopAt: options.deadline.at - marginMs,
      total_ms: options.deadline.at - deadlineStart,
      started_at: deadlineStart,
      notes: settings.notes,
      marginMs,
      style: settings.style,
    };
    const ctl = new AbortController();
    deadlineSignal = ctl.signal;
    deadlineTimer = setTimeout(() => ctl.abort(DEADLINE_ABORT), Math.max(0, turnDeadline.stopAt - clock()));
    deadlineTimer.unref?.();
  }

  audit.write("session_start", {
    surface_hash,
    // The trail names its harness for the same reason the record does.
    harness: harnessBuild(),
    cwd: process.cwd(),
    mode: "task",
    // Present only inside a `gnomon task --attempts` run (attempts.ts): the
    // run and this attempt, so the k trails join. Absent otherwise.
    ...attemptIdentity(),
    // Present only under --deadline, so a run without one writes the record
    // it always wrote.
    ...(turnDeadline
      ? {
          deadline: {
            at: new Date(turnDeadline.at).toISOString(),
            budget_ms: turnDeadline.total_ms,
            margin_ms: turnDeadline.marginMs,
            notes: turnDeadline.notes,
            source: options.deadline!.source,
            // Present only when declared otherwise than the default.
            ...(turnDeadline.style && turnDeadline.style !== "plan" ? { note: turnDeadline.style } : {}),
          },
        }
      : {}),
    role,
    resolved: resolvedSessionRecord(config, [role]),
    record: auditSettings.record,
    approvals: options.yes ? "granted" : "refused",
  });
  if (options.trust) audit.write("trust", { ...options.trust, root: resolve(config.gnomonDir, "..") });
  let trust = options.trust;

  // `[turn] deliverable_first` (deliverable_first.ts): read only under
  // --deadline. The outputs the task names, said once on the trail, so a
  // check that finds nothing missing can be read against what was looked for.
  let deliverables: TurnDeps["deliverables"];
  if (turnDeadline && resolveDeliverableFirst(config)) {
    // A named path that already exists when the run starts is a file the
    // task ships (an empty requirements.txt, a stub), not an output still
    // owed: it is left out of the checks and said on the record (research
    // note 13, finding 3).
    const extracted = extractDeliverables(input);
    const root = workRootOf(config);
    const present = extracted.filter((p) => missingDeliverables([p], root).length === 0);
    deliverables = { paths: extracted.filter((p) => !present.includes(p)), root };
    audit.write("deliverable_first", {
      event: "named",
      named: deliverables.paths,
      present,
      at: [...DELIVERABLE_FIRST_AT],
    });
  }
  const deadlineDeps = turnDeadline
    ? {
        deadline: turnDeadline,
        signal: deadlineSignal,
        ...(deliverables ? { deliverables } : {}),
        ...(options.clock ? { clock: options.clock } : {}),
      }
    : {};

  // The record as the run goes, beside the trail (live_record.ts): opened
  // here, before anything slow, so a run killed at any point after its
  // session_start leaves a record. No file when [audit] is off.
  const stageRecords: NonNullable<TaskRecord["stages"]> = [];
  const live = new LiveRecord({
    // Inside a `--attempts` run the coordinator reads this record for the
    // tokens spent so far, whether or not [audit] is on (attempts_run.ts).
    dir: auditSettings.enabled ? auditSettings.dir : attemptIdentity().run_id ? (process.env.GNOMON_ATTEMPT_LIVE || null) : null,
    session: sessionId,
    text: (value) => audit.text(value),
  });
  // Kept, not passed and dropped: an MCP clamp below changes the trust, the
  // model and the endpoint, and a record killed after it must say so.
  const liveOpen: OpenTurn = {
    turn: 1,
    surface_hash,
    harness: harnessBuild(),
    ...(options.trust ? { trust: options.trust } : {}),
    surface_problems: surfaceFindings.map((p) => ({ where: p.where, problem: p.problem, fatal: p.fatal })),
    degradations: () => degradations,
    stages: () => stageRecords,
    role,
    model: route.model,
    endpoint: route.target.endpoint,
    input,
    skills: active.map((sk) => sk.id),
  };
  live.open(liveOpen);
  if (options.interrupt) {
    options.interrupt.kill = (signal) => {
      const killed = live.kill(signal);
      if (!killed) return null;
      if (killed.fresh) {
        audit.write("turn", killedTurnAudit(killed.record, (v) => audit.text(v)));
        audit.write("session_end", { turns: 1, surface_hash, signal });
        sealedByKill = true;
      }
      runLock?.release();
      return killed.record;
    };
    // From here the run has started. A throw that leaves runTask after this
    // point -- outside the turn, which ends itself on one (turnAfterThrow) --
    // is ended by the caller through this, as the kill above is: on the record
    // as it stands, final, code 10, stop_reason "apparatus", the steps and the
    // clock up to then, the `turn` record and session_end in the trail, and
    // the checkpoint after the record file, as an ordinary ending writes them.
    // Never "could not start".
    options.interrupt.fail = async (err) => {
      const why = err instanceof Error ? err.message : String(err);
      state.mcp?.close();
      if (deadlineTimer) clearTimeout(deadlineTimer);
      const ended = live.fail(why);
      if (!ended) return null;
      if (ended.fresh) {
        // What threw may be the trail itself (a full disk, a planted symlink)
        // or stderr: the record above is already written, and is returned
        // regardless.
        try {
          warn(`  [gnomon] the run failed after it started, after ${ended.record.tool_steps} tool call(s): ${why}`);
          audit.write("turn", killedTurnAudit(ended.record, (v) => audit.text(v)));
          audit.write("session_end", { turns: 1, surface_hash });
          writeCheckpoint(config);
        } catch {
          /* said where it could be; the record is what is kept */
        }
        sealedByKill = true;
      }
      runLock?.release();
      // The --json record a run that ends normally prints: the live file's own
      // fields (record_state, session, turn, endpoint_url, wire) stay in the file.
      const { record_state: _state, session: _session, turn: _turn, endpoint_url: _url, wire: _wire, ...record } = ended.record;
      return record;
    };
  }

  // After session_start, so a shadow that is down at the start is recorded
  // inside the session it belongs to. Off the critical path: nothing waits.
  shadow?.start();

  // Sealed heads an earlier session could not anchor: announced on stderr and
  // recorded (`audit_anchor_queued`), and retried in the background. Nothing
  // when [audit.anchor] is absent; no network on this path either way.
  announceAnchorBacklog(auditSettings.anchor, { say: warn, audit: auditForTurn });

  // The roles this run uses with no governance layer: the line the
  // interactive banner prints. A note, so --json stays as quiet as before.
  const ungoverned = governanceStartupLine(config, chain.length >= 2 ? chain : [role]);
  if (ungoverned) note(`  ${ungoverned}`);

  // The window each endpoint this run routes to will be trimmed to. A note for
  // a remote endpoint on the undeclared default (C3); "auto" read before the
  // turn, so the route the record falls back on carries what was found.
  for (const line of undeclaredWindowNotes(config, chain.length >= 2 ? chain : [role])) {
    note(`  ${line}`);
  }
  route = await settleContextWindows(config, route, {
    ui,
    say: note,
    warn,
    audit: auditForTurn,
    estimate: () => estimateTokens(systemPrompt) + estimateTokens(input) + TOOL_SCHEMA_ALLOWANCE,
  });
  built = buildMessages(state, systemPrompt, input, route.target);

  // Connect declared MCP servers here too. They were wired only in
  // runPromptLoop, so a surface declaring [mcp_servers] handed its tools to
  // `gnomon prompt` and NOT to `gnomon task` -- the same surface, the same
  // hash, two different tool sets depending on which entry point you used.
  // That is the exact shape of the bug fixed above for the surface audit, and
  // it breaks Rule 3 harder: the declared data stopped deciding what the model
  // can reach. Measured: a surface declaring one MCP server ran a task in
  // which the model reported "no tool named mcp__canary__stamp available".
  //
  // Failure to connect is reported and skipped, never fatal -- an unreachable
  // MCP server should cost its own tools, not the whole run.
  if (config.tools.mcp_servers && Object.keys(config.tools.mcp_servers).length > 0) {
      state.mcp = await connectMcp(config.tools.mcp_servers, note, auditForTurn, warn, { cwd: mcpSpawnDir(config) });
  }

  // What each server offered, against this machine's pin for it (GV10). One
  // offering something other than its pin clamps the run the way an
  // untrusted surface is clamped headless: every grant back to the scaffold's
  // value, the servers closed, one line on stderr, a `trust` record saying
  // `clamped` and which tools moved. Nothing happens without servers.
  const settledTools = settleMcpTools(config, state.mcp, auditForTurn);
  if (settledTools.clamp) {
    state.mcp = undefined;
    config = settledTools.clamp.config;
    state.config = config;
    // The clamped route keeps the window settled above: the lookup is cached,
    // so this asks nothing again and says nothing twice.
    route = await settleContextWindows(config, routeRole(config, role), { ui, say: note, warn, audit: auditForTurn });
    // The declared shadow stops recording into this session; the clamped
    // surface's (none, if the clamp turned it off) is recorded and checked as
    // the one above was.
    shadow?.detach();
    shadow = ShadowRecorder.create(config, { warn, audit: auditForTurn });
    shadow?.start();
    trust = settledTools.clamp.outcome;
    liveOpen.trust = trust;
    liveOpen.model = route.model;
    liveOpen.endpoint = route.target.endpoint;
    audit.write("trust", { ...trust, root: resolve(config.gnomonDir, "..") });
    warn(settledTools.clamp.notice);
  }

  // One approval callback for every stage: a chain must not become a way to
  // get a second, laxer gate.
  const approveHere = async (req: ApprovalRequest) => {
      const decision = options.yes ? "approved" : "declined";
      note(`[approval] ${req.summary} — ${decision}`);
      auditForTurn.write("approval", {
        tool: req.tool,
        summary: req.summary,
        decision,
        // Recorded honestly: no human saw this. A trail that implied
        // oversight where there was none would be worse than no trail.
        by: options.yes ? "flag:--yes" : "default:no-operator",
        interactive: false,
        // [approval] after_refusal asked this one. A run has nobody to ask, so
        // it is answered the way every gated call here is: --yes or no.
        ...(req.escalated ? { escalated: AFTER_REFUSAL_REASON } : {}),
      });
      return Boolean(options.yes);
      };

  shadow?.role(
    shadowTurnInfo(sessionId, "t1", role, route, shadowStart),
    input,
    chain.length >= 2 ? `chain:${chain.join(">")}` : role
  );

  const start = Date.now();
  let turn: TurnResult;
  try {
    if (chain.length >= 2) {
      // Each stage starts from the ORIGINAL request plus what the stage before
      // it reported -- its answer, not its transcript. Replaying one stage's
      // tool calls into the next would defeat the isolation that made the
      // split worth having, and pay for the context twice. Same contract the
      // `task` tool already keeps for sub-turns.
      let carried = "";
      let last: TurnResult | null = null;
      for (let i = 0; i < chain.length; i++) {
        const stageRole = chain[i];
        const stageRoute = routeRole(config, stageRole);
        const stageInput = carried
          ? chainStageInput(input, chain[i - 1]!, carried)
          : input;
        const stageState: PromptState = { config, exchanges: [], currentRole: stageRole };
        stageState.mcp = state.mcp;
        // The session's snapshot, once stage 1 has taken it: one bootstrap
        // per run, not one per stage.
        if (state.bootstrap) stageState.bootstrap = state.bootstrap;
        const stageMsgs = buildMessages(
          stageState,
          buildSystemPrompt(stageState, stageRole, stageInput),
          stageInput,
          stageRoute.target
        );
        note(`[chain] stage ${i + 1}/${chain.length} — ${stageRole}`);
        {
          const loaded = skillsRowFor(ui, config, stageRole, stageInput);
          if (loaded) note(loaded);
        }
        const stageInfo = shadowTurnInfo(sessionId, `t1.s${i + 1}`, stageRole, stageRoute);
        const r = await runAgenticTurn(stageState, stageRole, stageRoute, stageMsgs.messages, {
          approve: approveHere,
          progress: new Progress(ui, errOut as NodeJS.WriteStream),
          ui,
          say: note,
          warn,
          audit: auditForTurn,
          shadow: shadow?.turn(stageInfo, shadowApprover),
          live,
          toolTimes,
          unattended: true,
          ...deadlineDeps,
        });
        shadow?.turnEnd(stageInfo, shadowOutcome(r, stageInfo.t0));
        if (stageState.bootstrap) state.bootstrap = stageState.bootstrap;
        stageRecords.push({
          stage: i + 1,
          role: stageRole,
          model: r.model,
          code: r.code,
          bucket: mapBucket(r.code),
          stop_reason: r.stop_reason,
          tool_steps: r.toolSteps,
          output: r.content,
        });
        audit.write("chain_stage", {
          stage: i + 1,
          of: chain.length,
          role: stageRole,
          bucket: mapBucket(r.code),
          code: r.code,
          stop_reason: r.stop_reason,
          tool_steps: r.toolSteps,
          // Per stage, because each stage builds its own window and a chain
          // that dropped context in stage 2 is not the same run as one that
          // dropped it in stage 3.
          context_turns: stageMsgs.included,
          context_dropped: stageMsgs.dropped,
          context_tokens: stageMsgs.tokens,
          ...contextFields(r.counters),
          surface_hash,
        });
        writeSkillUse(audit, 1, stageRole, r.counters.skills);
        last = r;
        carried = r.content;
        // An apparatus failure is not a result to hand onward: the endpoint
        // died or the surface could not be used, and the stages after it would
        // be answering a question nobody asked.
        if (r.code === 10 || r.code === 12 || r.code === 13) break;
        // Out of time: the stages after it have none to run in.
        if (r.stop_reason === "deadline") break;
        const stop = chainStop(chainGate, r);
        if (stop) {
          note(
            `[chain] stopped after stage ${i + 1}/${chain.length} (${stageRole}) — ${stop}`
          );
          audit.write("chain_stage", {
            stage: i + 1,
            of: chain.length,
            role: stageRole,
            stopped_by: stop,
            gate: chainGate,
            surface_hash,
          });
          break;
        }
      }
      turn = last!;
    } else {
      // The run starts at session start, as it did in the bench's trails.
      const turnInfo = shadowTurnInfo(sessionId, "t1", role, route, shadowStart);
      turn = await runAgenticTurn(state, role, route, built.messages, {
        approve: approveHere,
        progress: new Progress(ui, errOut as NodeJS.WriteStream),
        ui,
        say: note,
        warn,
        audit: auditForTurn,
        shadow: shadow?.turn(turnInfo, shadowApprover),
        live,
        toolTimes,
        unattended: true,
        ...deadlineDeps,
      });
      shadow?.turnEnd(turnInfo, shadowOutcome(turn, turnInfo.t0));
    }
  } catch (err) {
    // A throw out of the loop -- not a tool's (executeTool makes that a result
    // the model reads), but the loop's own, such as the [verify]
    // must-fail-first re-run in dc1 -- ends the turn on what it had, and the
    // run ends below as any run does: record guard, `turn` record, the record
    // file final, session_end, checkpoint. It used to leave runTask, and
    // `gnomon task` printed "could not start" for a run 58 tool calls in.
    turn = turnAfterThrow(err, live.soFar(), route);
    if (chain.length >= 2 && stageRecords.length < chain.length) {
      stageRecords.push({
        stage: stageRecords.length + 1,
        role: live.soFar()?.role ?? chain[stageRecords.length]!,
        model: turn.model,
        code: turn.code,
        bucket: mapBucket(turn.code),
        stop_reason: turn.stop_reason,
        tool_steps: turn.toolSteps,
        output: turn.content,
      });
    }
    warn(`  [gnomon] the turn failed after ${turn.toolSteps} tool call(s): ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    // Subprocesses outlive the turn otherwise, and `gnomon task` is the entry
    // point scripts run in a loop.
    state.mcp?.close();
    if (deadlineTimer) clearTimeout(deadlineTimer);
  }
  // A signal ended this run while the turn was in flight, and `interrupt.kill`
  // has already written its record and sealed the trail. The turn ran on only
  // because nothing took the process down after (an in-process caller):
  // writing a second ending would contradict the first.
  if (live.killed) return live.killed;
  // The end of the session: anything that changed gnomon's records since the
  // last tool call -- a background job a call left running -- is caught here.
  {
    const end = state.recordGuard?.check("turn_end");
    if (end?.notices.length) {
      auditForTurn.write("record_notice", {
        when: end.when,
        added: describeChanges(resolve(config.gnomonDir, ".."), end.notices),
        reason: "new gnomon trail(s) written by another process",
        session: sessionId,
      });
    }
    if (end?.changes.length) {
      const fields = {
        when: end.when,
        changes: describeChanges(resolve(config.gnomonDir, ".."), end.changes),
        changed: end.changes.length,
        session: sessionId,
        role,
      };
      auditForTurn.write("record_tamper", fields);
      try {
        writeTamperRecord(config, fields);
      } catch {
        /* the session trail has it when [audit] is on */
      }
      warn(`  [records] gnomon's own records changed after the last tool call: ${fields.changes.map((c) => `${c.change} ${c.path}`).join(", ")}.`);
      turn = {
        ...turn,
        code: settle(turn.code, 3),
        stop_reason: "tamper",
        content: `${turn.content}\n\n_[gnomon's own records changed after the last tool call; recorded as record_tamper]_`,
      };
    }
  }
  const duration = Date.now() - start;
  // Bounded: a slow or dead shadow server costs a scripted run at most this.
  // Before the turn record rather than after session_end, where it sat until
  // 2026-11-03: the record carries the shadow's final coverage, and a stop
  // found while flushing lands inside the session it belongs to.
  const shadowCoverage = await shadow?.close();

  audit.write("turn", {
    turn: 1,
    role,
    model: turn.model,
    // `turn.endpoint`, not `route.target.endpoint`: a fallback turn reached a
    // different server and the record has to say which one.
    endpoint: turn.endpoint ?? route.target.endpoint,
    endpoint_url: turn.endpoint_url ?? route.target.url,
    wire: turn.wire ?? wireOf(route.target),
    bucket: mapBucket(turn.code),
    code: turn.code,
    duration_ms: duration,
    tool_steps: turn.toolSteps,
    tool_log: turn.toolLog,
    stop_reason: turn.stop_reason,
    stop_detail: turn.stop_detail,
    counters: turn.counters,
    ...(turn.escalation ? { escalation: turn.escalation } : {}),
    tokens_in: turn.usage?.input,
    tokens_out: turn.usage?.output,
    skills: active.map((sk) => sk.id),
    // Present on the interactive turn record since it was written, and absent
    // here until 2026-09-05 -- so the same surface, at the same hash, recorded
    // whether it had dropped context from `gnomon prompt` and not from
    // `gnomon task`. That is the third instance of one bug (MCP servers, the
    // surface audit, and now this): a fact plumbed into one entry point and not
    // the other, which makes the trail a function of how you invoked it.
    //
    // Only when no chain ran. With a chain, `built` describes a set of messages
    // nothing sent -- each stage builds its own, and each stage records its own
    // below, because Rule 4 says three stages produce three records.
    ...(stageRecords.length === 0
      ? {
          context_turns: built.included,
          context_dropped: built.dropped,
          context_tokens: built.tokens,
        }
      : {}),
    // What the declared shadow was asked to record and what it recorded.
    // Absent without a [shadow]; 0 of N is how a dead one reads.
    shadow: shadowCoverage,
    // The turn's own window, budget and trims -- with a chain, the last
    // stage's, as `counters` is. What came back per request is `model_calls`,
    // beside tokens_in as it is under `volatile` in the --json record.
    ...contextFields(turn.counters),
    ...(turn.modelCalls ? { model_calls: turn.modelCalls } : {}),
    surface_hash,
    input: audit.text(input),
    output: audit.text(turn.content),
  });
  // A chain wrote each stage's own `skill_use` above; the last stage's is not repeated.
  if (stageRecords.length === 0) writeSkillUse(audit, 1, role, turn.counters.skills);

  const record: TaskRecord = {
    surface_hash,
    harness: harnessBuild(),
    ...(trust ? { trust } : {}),
    // Non-fatal surface findings, so a scripted consumer can see what the
    // interactive operator would have been shown. Omitted when clean rather
    // than emitted as an empty array: a field that is always present teaches a
    // reader to skip it.
    surface_problems: surfaceFindings.length > 0
      ? surfaceFindings.map((p) => ({ where: p.where, problem: p.problem, fatal: p.fatal }))
      : undefined,
    // Same rule as surface_problems above: omitted when there were none, so a
    // present field always means something happened.
    degradations: degradations.length > 0 ? degradations : undefined,
    // With a chain, the top-level fields describe the stage whose answer the
    // operator actually receives -- the last one that ran. Reporting the entry
    // role beside the final stage's bucket and output would make the record
    // internally inconsistent, which is worse than either choice alone.
    role: stageRecords.length > 0 ? stageRecords[stageRecords.length - 1].role : role,
    model: turn.model,
    endpoint: turn.endpoint ?? route.target.endpoint,
    input,
    output: turn.content,
    code: turn.code,
    bucket: mapBucket(turn.code),
    tool_steps: turn.toolSteps,
    tool_log: turn.toolLog,
    skills: active.map((sk) => sk.id),
    stop_reason: turn.stop_reason,
    ...(turn.stop_detail ? { stop_detail: turn.stop_detail } : {}),
    ...(turn.verify ? { verify: turn.verify } : {}),
    ...(turn.verifyDetail?.report?.verify_tests ? {verify_tests: turn.verifyDetail.report.verify_tests} : {}),
    ...(turn.verifyDetail?.report?.verify_regression_count !== undefined ? {verify_regression_count: turn.verifyDetail.report.verify_regression_count} : {}),
    ...(turn.verifyDetail?.report?.verify_preservation_count !== undefined ? {verify_preservation_count: turn.verifyDetail.report.verify_preservation_count} : {}),
    ...(turn.verifyDetail?.report?.verify_head_only_count !== undefined ? {verify_head_only_count: turn.verifyDetail.report.verify_head_only_count} : {}),
    ...(turn.verifyDetail?.report?.verify_base_only_count !== undefined ? {verify_base_only_count: turn.verifyDetail.report.verify_base_only_count} : {}),
    ...(turn.verifyDetail?.report?.pinsNothing !== undefined ? {pinsNothing: turn.verifyDetail.report.pinsNothing} : {}),
    ...(turn.verifyDetail && (options.requireVerify || verifyDeclared?.record_detail || verifyDeclared?.report !== undefined)
      ? {
          verify_exit: turn.verifyDetail.exit,
          verify_rounds: turn.verifyDetail.rounds,
          verify_reason: turn.verifyDetail.reason,
          ...(turn.verifyDetail.tail && (options.requireVerify || verifyDeclared?.record_detail) ? { verify_tail: turn.verifyDetail.tail } : {}),
        }
      : {}),
    // The completion gate's clock is the one part of its counters that is not
    // reproducible, so it moves to `volatile.completion_gate_ms`.
    counters: gateCountersOutsideVolatile(turn.counters),
    // Present only when a chain ran, so a record from a single-role turn is
    // byte-identical to what it was before this existed.
    ...(stageRecords.length > 0 ? { stages: stageRecords } : {}),
    // Token counts sit beside duration under `volatile`: they are the
    // backend's measurement of one run, so two runs of the same task differ
    // in them without anything about the surface having changed. The contract
    // for --json is that everything outside `volatile` is reproducible.
    volatile: {
      ...reportDigests(turn.verifyDetail?.report),
      duration_ms: duration,
      // Spread-if-present, not `key: undefined`: a backend that reports no
      // usage must leave the key off entirely, so `volatile` stays exactly
      // "the things that varied" rather than gaining three permanent blanks.
      ...(turn.usage?.input !== undefined ? { tokens_in: turn.usage.input } : {}),
      ...(turn.usage?.output !== undefined ? { tokens_out: turn.usage.output } : {}),
      ...(turn.usage?.ms !== undefined ? { model_ms: turn.usage.ms } : {}),
      ...(turn.usage?.requests !== undefined ? { requests: turn.usage.requests } : {}),
      // Volatile because it measures somebody else's server, not this run:
      // the same task records 14 of 14 or 0 of 14 depending on whether the
      // shadow endpoint is up. Present only when a [shadow] is declared.
      ...(shadowCoverage ? { shadow: shadowCoverage } : {}),
      // Provider tokens and the clock, per request: the backend's measurement,
      // like tokens_in. What gnomon sent is counters.model_calls.
      ...(turn.modelCalls ? { model_calls: turn.modelCalls } : {}),
      // The clock per tool call (TB4): volatile, as model_ms is.
      ...(toolTimes.length > 0 ? { tool_calls: toolTimes } : {}),
      ...(turnDeadline
        ? {
            deadline: {
              at: new Date(turnDeadline.at).toISOString(),
              budget_ms: turnDeadline.total_ms,
              margin_ms: turnDeadline.marginMs,
              source: options.deadline!.source,
            },
          }
        : {}),
      // Wall-clock spent in the completion gate, reviewer included. Present
      // only when a gate is declared.
      ...(turn.counters.completion_gate ? { completion_gate_ms: turn.counters.completion_gate.ms ?? 0 } : {}),
      ...(turn.escalation
        ? {
            escalation_usage: {
              before: turn.escalation.usage_before,
              after: turn.escalation.usage_after,
              ...(turn.escalation.elapsed_ms !== undefined ? { elapsed_ms: turn.escalation.elapsed_ms } : {}),
            },
          }
        : {}),
    },
    ...(turn.escalation ? { escalation: escalationFields(turn.escalation) } : {}),
  };
  // The live record, final. Before the checkpoint below, which records the
  // state of every record file: written after it, the next session would
  // find this file changed since the checkpoint and call it tampering.
  live.close(record, {
    endpoint_url: turn.endpoint_url ?? route.target.url,
    wire: turn.wire ?? wireOf(route.target),
  });

  audit.write("session_end", { turns: 1, surface_hash, shadow: shadowCoverage });
  // The records as this session leaves them, for the next session and for
  // `skill accept` to compare against (record_tamper.ts).
  try {
    writeCheckpoint(config);
  } catch (err) {
    warn(`  [records] could not write the records checkpoint: ${err instanceof Error ? err.message : String(err)}`);
  }
  // The shadow was flushed and closed above, before the turn record.

  return record;
  } finally {
    const releaseHeaders = localReleaseAuthHeaders(route.target);
    await releaseEngineSessions(state, {
      ...(route.target.releaseSession ? { releaseDeclaredUrls: [route.target.url] } : {}),
      ...(releaseHeaders ? { headersByUrl: new Map([[route.target.url, releaseHeaders]]) } : {}),
      explicitSessionId: sessionId,
    });
    runLock?.release();
  }
}

/** The reproducible part of an escalation, for a record outside `volatile`. */
function escalationFields(e: EscalationRecord): Omit<EscalationRecord, "usage_before" | "usage_after" | "elapsed_ms"> {
  const { usage_before: _b, usage_after: _a, elapsed_ms: _e, ...fields } = e;
  return fields;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/**
 * Complete the trailing token of a line as a filesystem path.
 *
 * Deliberately narrow: it completes what is being typed, it does not read the
 * file or change the turn. Anything that alters what the model SEES belongs in
 * the surface, not in a keystroke.
 *
 * Hidden entries and the harness's own directories are skipped unless the token
 * already names one -- a listing whose first twenty entries are .git internals
 * is not completion, it is noise.
 */
export function completePath(line: string, root: string): [string[], string] {
  const m = /(^|\s)@?([^\s]*)$/.exec(line);
  const token = m?.[2] ?? "";
  const at = token !== "" && /(^|\s)@[^\s]*$/.test(line);
  const slash = token.lastIndexOf("/");
  const dir = slash >= 0 ? token.slice(0, slash + 1) : "";
  const stem = slash >= 0 ? token.slice(slash + 1) : token;
  const base = resolve(root, dir || ".");
  // Never complete outside the project: the same boundary the read tool keeps.
  if (!base.startsWith(resolve(root))) return [[], token];
  let entries: string[];
  try {
    entries = readdirSync(base, { withFileTypes: true })
      .filter((e) => stem.startsWith(".") || !e.name.startsWith("."))
      .filter((e) => !HIDDEN_FROM_COMPLETION.has(e.name))
      .map((e) => dir + e.name + (e.isDirectory() ? "/" : ""));
  } catch {
    return [[], token];
  }
  const hits = entries.filter((e) => e.startsWith(dir + stem)).sort();
  return [hits.map((h) => (at ? "@" + h : h)), at ? "@" + token : token];
}

/**
 * Prompt history that survives a restart.
 *
 * readline was constructed with no `history` option and no file, so Node's
 * in-memory default gave up-arrow within one run and nothing across runs --
 * re-running yesterday's prompt meant retyping it. Per-machine state, kept in
 * gnomon's data dir and keyed by the project's real path -- not in the
 * project. It used to be `.gnomon-sessions/history`, inside the root, where a
 * contained command replaced it with a symlink to the trust store and the
 * next prompt's rewrite corrupted it (fifth review, finding 1).
 *
 * Bounded, newest last on disk. Failures are silent by design -- a read-only
 * checkout should still get a prompt, just without history.
 */
export const HISTORY_LIMIT = 500;

export function historyPath(config: GnomonConfig): string {
  const root = resolve(config.gnomonDir, "..");
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    /* not there: its spelling */
  }
  return join(gnomonDataDir(), "history", createHash("sha256").update(real).digest("hex").slice(0, 16));
}

export function loadHistory(config: GnomonConfig): string[] {
  try {
    return readFileSync(historyPath(config), "utf-8")
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .slice(-HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function appendHistory(config: GnomonConfig, line: string): void {
  const text = line.trim();
  if (!text) return;
  try {
    const kept = [...loadHistory(config).filter((l) => l !== text), text].slice(-HISTORY_LIMIT);
    const p = historyPath(config);
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, kept.join("\n") + "\n", { mode: 0o600 });
    renameSync(tmp, p);
  } catch {
    /* history is a convenience; never let it break the prompt */
  }
}

/** Directories a path completion should not lead with. */
const HIDDEN_FROM_COMPLETION = new Set([
  "node_modules",
  ".git",
  ".gnomon-sessions",
  ".gnomon-audit",
  ".gnomon-jobs",
  "target",
  "dist",
]);

/** One slash command, as shown by /help and offered by Tab completion. */
export interface CommandSpec {
  name: string;
  arg?: string;
  help: string;
}

/**
 * Every command, in one place.
 *
 * /help renders this and Tab completion offers it, so a command can never be
 * implemented but undiscoverable — typing "/" and Tab is how you find out
 * what exists.
 */
/**
 * Commands that may run while a turn is still going.
 *
 * All of them only read state or change how output is rendered, so running one
 * mid-turn cannot alter what that turn does. Everything else — anything that
 * changes the role, the history or the session — waits, because a turn already
 * bound to a role and a context should not have either moved under it.
 */
export const LIVE_SAFE_COMMANDS = new Set([
  "/help", "/roles", "/profiles", "/tools", "/status", "/endpoints", "/context",
  "/skills", "/manifest", "/explain", "/reflect", "/meta", "/think", "/cot", "/mode",
  // Reading the checklist mid-turn is the point of having one: it answers
  // "how far through is it" without stopping the work to find out.
  "/theme", "/todo",
  // Reading back a folded run is the same question as reading the checklist:
  // "what has it actually done". It touches display state only.
  "/expand",
  // Read-only / out-of-band inspection & session sharing.
  "/jobs", "/recipe", "/notify", "/fleet", "/mcp",
]);

/**
 * The startup note for `network = false`: what it stops, and what it does not.
 *
 * It said "stops webfetch only" until #63, which was true: G2b reached its
 * canary from a network = false surface with curl. bash now refuses the
 * obvious clients too (bashNetworkEgress), and that is still an intent filter
 * -- a script or a package manager reaches the network without naming curl --
 * so the note keeps saying what it is not, and points at the settings that
 * are isolation: [sandbox] exec = "docker", which runs bash with --network
 * none, and exec = "os", which blocks egress in the kernel (and suppresses
 * this note when it is enforcing).
 */
/** The operator's line for a reload whose looser sandbox was not applied (sandbox_pin.ts). */
export function sandboxKeptNotice(kept: readonly string[]): string {
  return (
    `sandbox NOT loosened: the surface now asks for ${kept.join("; ")}. ` +
    `This session keeps the sandbox it started with; restart gnomon to apply a looser one.`
  );
}

export const NETWORK_OFF_NOTE =
  "  note: network = false refuses webfetch and curl/ssh in bash — a filter, not isolation (see exec)";

/** The verbs that end the session. See processCommand. */
const QUIT_COMMANDS = new Set(["/quit", "/exit", "/q"]);

/**
 * Is this line exactly one approval key -- y, n, a or s, any case?
 *
 * Only the single letters. "yes" or "no" typed on its own is rarer by
 * accident and plausibly meant for the model; a lone `y` is a keystroke
 * aimed at a prompt that was not there.
 */
export interface RemoteSpawnTarget {
  cmd: string;
  argsPrefix: string[];
  shell: boolean;
}

export function resolveRemoteSpawn(
  argv1: string | undefined,
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform
): RemoteSpawnTarget {
  if (argv1) {
    let resolved = argv1;
    try {
      if (existsSync(argv1)) resolved = realpathSync(argv1);
    } catch {
      // keep argv1 as given
    }
    const norm = resolved.replace(/\\/g, "/");
    if (/(?:^|\/)(?:gnomon\.m?js|bin\/gnomon\.mjs|(?:gnomon-cli|gnomon-harness)\/dist\/index\.js)$/i.test(norm)) {
      return { cmd: execPath, argsPrefix: [resolved], shell: false };
    }
    // Under a tsx checkout run, argv1 is .../src/index.ts; prefer sibling ../gnomon.js if present.
    if (/\/src\/index\.ts$/i.test(norm)) {
      const launcher = resolve(dirname(resolved), "..", "gnomon.js");
      if (existsSync(launcher)) return { cmd: execPath, argsPrefix: [launcher], shell: false };
    }
  }
  return platform === "win32"
    ? { cmd: "gnomon.cmd", argsPrefix: [], shell: true }
    : { cmd: "gnomon", argsPrefix: [], shell: false };
}

export function isStrayApprovalKey(line: string): boolean {
  return /^[ynas]$/i.test(line.trim());
}

export const COMMANDS: CommandSpec[] = [
  { name: "/roles", help: "List roles and models (marks the current one)" },
  { name: "/role", arg: "<name>", help: "Switch role for the rest of the session" },
  { name: "/mode", arg: "[manual|suggest|auto]", help: "Who picks the role: you, the rules with your confirmation, or the rules" },
  { name: "/handoff", arg: "<adaptive|thorough|default|endpoint[:model]>", help: "Mid-session mode/model handoff (logged to audit trail; endpoints must be pinned)" },
  { name: "/allow", arg: "[strict|custom|all]", help: "May the agent edit .gnomon/ this session: strict (no) | custom (each approved) | all (standing consent)" },
  { name: "/network", arg: "[on|off]", help: "May tools reach the network this session (webfetch, and what bash can dial)" },
  { name: "/sandbox", arg: "[off|confined|strict]", help: "How far outside this project tools may reach this session" },
  { name: "/skills", help: "Active skills and pending proposals" },
  { name: "/proposals", help: "Pending proposals to change .gnomon/ (skills, memory, harness notes); a person decides them with gnomon proposals" },
  { name: "/inbox", arg: "[list|resolve <id> [note]]", help: "Work items flagged in the dashboard for this project (information, not instructions); resolve one when it is dealt with" },
  { name: "/remote", arg: "[auto|tailscale|funnel|cloudflared|ssh|status|stop]", help: "Open a one-use HTTPS + QR remote-control session for this project right from the terminal" },
  { name: "/remote-control", arg: "[auto|tailscale|funnel|cloudflared|ssh|status|stop]", help: "Alias for /remote — open remote-control link + QR for phone, tablet, or browser" },
  { name: "/jobs", arg: "[list|status <id>]", help: "Inspect durable 4–24h background worktree jobs (.gnomon-jobs/)" },
  { name: "/team", arg: "[status|post <title>|msg <text>]", help: "Inspect or post to the multi-agent shared task board & mailbox (.gnomon-team/)" },
  { name: "/recipe", arg: "[list|show <name>]", help: "List or inspect portable content-hashed workflows (.gnomon/recipes/*.toml)" },
  { name: "/notify", help: "Show ChatOps webhook & signed human-approval receipt commands (gnomon notify)" },
  { name: "/fleet", help: "Show live agent network / fleet: active agents, subagents, durable 4-24h jobs, team workers & external harnesses" },
  { name: "/mcp", help: "Show how to connect external agents (Claude Code, Codex, OpenCode, Cursor, Goose) to gnomon mcp serve" },
  { name: "/session", arg: "[id]", help: "This session, earlier ones, and switching between them" },
  { name: "/new", help: "Start a fresh session; the current one stays resumable" },
  { name: "/endpoints", help: "List declared inference endpoints" },
  { name: "/profiles", help: "Show available profiles" },
  { name: "/tools", help: "Show the tools this role may call" },
  { name: "/status", help: "The launch details the boxed terminal folds into one line: tools, profile, audit, sandbox, network, verify, and the notices that apply" },
  { name: "/context", help: "Show context policy and the current window" },
  { name: "/reset", help: "Alias for /new — the old 'clear history in place' lost the record" },
  { name: "/meta", arg: "[fields]", help: "Show or set the meta line" },
  { name: "/think", arg: "[mode]", help: "Chain-of-thought: hide | collapse | show" },
  { name: "/cot", arg: "[mode]", help: "Live trace while it works: off | brief | tools | think | work | full" },
  { name: "/expand", help: "List the steps inside the last folded run" },
  { name: "/theme", arg: "[name]", help: "Colour theme — dark, dim, light, high-contrast, mono, tokyonight, catppuccin, gruvbox, nord (each with its own border, glyphs, chip, spinner and palette; the last four recolour the whole terminal)" },
  { name: "/explain", arg: "[topic]", help: "What a feature is, how this repo has it set, and what to do with it" },
  { name: "/reflect", arg: "[topic]", help: "Alias for /explain" },
  { name: "/models", help: "Pick a model for a role (arrows, type to filter)" },
  { name: "/todo", help: "The checklist, as the agent last left it" },
  { name: "/manifest", help: "The surface hash and what it covers" },
  { name: "/clear", help: "Clear screen (history is kept)" },
  { name: "/help", help: "This list" },
  { name: "/quit", help: "Exit the loop" },
];

/**
 * Tab completion for the prompt.
 *
 * Completes slash commands, and role names after /role. Returns the readline
 * completer shape: [matches, the substring they complete].
 */
export function completeInput(
  line: string,
  roles: string[],
  endpoints: string[] = [],
  /** Project root, for completing ordinary input as a path. */
  root: string = process.cwd()
): [string[], string] {
  const roleArg = line.match(/^\/roles?\s+(\S*)$/);
  if (roleArg) {
    const partial = roleArg[1];
    return [roles.filter((r) => r.startsWith(partial)), partial];
  }

  const explainArg = line.match(/^\/(?:explain|reflect)\s+(\S*)$/);
  if (explainArg) {
    const partial = explainArg[1];
    return [topicNames().filter((t) => t.startsWith(partial)), partial];
  }

  const themeArg = line.match(/^\/theme\s+(\S*)$/);
  if (themeArg) {
    const partial = themeArg[1];
    return [Object.keys(THEMES).filter((t) => t.startsWith(partial)), partial];
  }

  const cotArg = line.match(/^\/cot\s+(\S*)$/);
  if (cotArg) {
    const partial = cotArg[1];
    return [COT_MODES.filter((m) => m.startsWith(partial)), partial];
  }

  const modeArg = line.match(/^\/mode\s+(\S*)$/);
  if (modeArg) {
    const partial = modeArg[1];
    return [
      ["manual", "suggest", "auto"].filter((m) => m.startsWith(partial)),
      partial,
    ];
  }

  const allowArg = line.match(/^\/allow\s+(\S*)$/);
  if (allowArg) {
    const partial = allowArg[1];
    return [
      ["strict", "custom", "all"].filter((m) => m.startsWith(partial)),
      partial,
    ];
  }

  const thinkArg = line.match(/^\/think\s+(\S*)$/);
  if (thinkArg) {
    const partial = thinkArg[1];
    return [
      THINK_MODES.filter((m) => m.startsWith(partial)),
      partial,
    ];
  }

  // Ordinary input completes PATHS. Tab used to do nothing at all here, so the
  // only way to put a file in front of the model was to type its path from
  // memory and hope the agent read the right one -- against `@src/lib.ts` plus
  // Tab in every comparable tool. An `@` prefix is honoured but optional: the
  // completion is on the trailing token either way.
  if (!line.startsWith("/")) return completePath(line, root);

  const names = COMMANDS.map((c) => c.name);
  const hits = names.filter((n) => n.startsWith(line));
  // With nothing after "/", offer everything rather than nothing.
  return [hits.length > 0 ? hits : names, line];
}

// ---------------------------------------------------------------------------
// Self-targeting guard
// ---------------------------------------------------------------------------

/**
 * The checkout this build is running from, or null when it cannot be found.
 *
 * Located the same way the launcher does: walk up from this module until the
 * CLI source appears.
 */
export function harnessCheckout(from = fileURLToPath(import.meta.url)): string | null {
  let dir = dirname(resolve(from));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "packages", "gnomon-cli", "src", "index.ts"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Whether the project about to be worked on is gnomon's own checkout.
 *
 * Running `gnomon` from the harness directory is legitimate — that is how
 * gnomon is developed — but for anyone using gnomon on their own project it
 * is a mistake, and a quiet one: an entire session was spent auditing the
 * harness while its operator believed they were auditing their project. The
 * project root is already printed; this says what that root *is*.
 */
export function isSelfTargeting(projectRoot: string): boolean {
  const checkout = harnessCheckout();
  return checkout !== null && resolve(projectRoot) === resolve(checkout);
}

// ---------------------------------------------------------------------------
// Session picker
// ---------------------------------------------------------------------------

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/**
 * "25 Aug 10:41" — short, sortable by eye, and not locale-dependent.
 *
 * toLocaleString would render differently per machine, which is the kind of
 * per-machine variation this harness avoids even in output nobody hashes.
 */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** One row of the picker: when it was, how big, and what it was about. */
export function sessionRow(
  entry: SessionListEntry,
  widths: { role: number },
  current: boolean
): string {
  const when = formatWhen(entry.updated);
  const turns = `${entry.turns} turn${entry.turns === 1 ? "" : "s"}`;
  const topic = entry.opening
    ? entry.opening.length > 52
      ? `${entry.opening.slice(0, 52)}…`
      : entry.opening
    : "(no opening line)";
  return (
    `${when}  ${turns.padStart(8)}  ` +
    `${entry.currentRole.padEnd(widths.role)}  ${topic}${current ? "   ← current" : ""}`
  );
}

/**
 * Choose a session with the arrow keys.
 *
 * Sessions were addressed by identifier — a timestamp with a process id — so
 * continuing one meant reading a list, copying a string, and typing it back.
 * The identifier is how the file is named, not how anyone recognises a
 * conversation; the date and the opening line are.
 *
 * Returns the chosen id, or null when cancelled.
 */
/**
 * The stages this turn runs through: the declared chain, or none.
 *
 * The chain is what the DEFAULT role does. A turn answered by any other role
 * -- a `/plan …` prefix, a `/role plan` switch, a routing rule that picked
 * one -- is answered by that role alone. Before, only the prefix escaped: an
 * operator who switched to plan was shown `plan ▸`, `Role: plan`, and a
 * footer saying plan, while the coordinator, implementor and verifier did
 * the work. Measured 2026-10-21 on a surface declaring a three-stage chain:
 * a "plan" audit ran 75 calls as the coordinator.
 */
export function chainForTurn(
  config: GnomonConfig,
  role: string,
  defaultRole: string,
  prefixed: boolean
): string[] {
  if (prefixed || role !== defaultRole) return [];
  return resolveChain(config);
}

/**
 * Point a role at a model, in place.
 *
 * A surgical line edit rather than a re-serialise. The file is written by hand
 * and carries the comments explaining why each role is scoped the way it is;
 * round-tripping it through a parser would discard exactly the part a reader
 * needs. Only the `model` (and optionally `endpoint`) line inside
 * `[roles.<name>]` is touched.
 *
 * The text may be roles.toml or a profile under .gnomon/profiles/ -- both
 * carry `[roles.<name>]` blocks, and which one a run reads depends on the
 * active profile (see `roleWriteTarget`).
 *
 * A `[roles.<name>.fallback]` block starts with `[`, so it ends the section
 * and is left alone — changing a role's model must not silently change what
 * it falls back to.
 *
 * `onlyExisting` replaces lines and never adds one, and leaves a file with no
 * such section unchanged. pointRoleAt uses it to bring roles.toml into line
 * with a profile without adding routing lines to it.
 */
export function setRoleModel(
  text: string,
  role: string,
  model: string,
  endpoint?: string,
  opts: { onlyExisting?: boolean } = {}
): string {
  const lines = text.split("\n");
  const header = new RegExp(`^\\s*\\[roles\\.${role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]\\s*$`);
  const start = lines.findIndex((l) => header.test(l));
  if (start === -1) {
    // A mirror write (see pointRoleAt) has nothing to keep in step with when
    // the role is not in this file at all.
    if (opts.onlyExisting) return text;
    throw new Error(`no [roles.${role}] section to edit in this file.`);
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const put = (key: string, value: string) => {
    const at = lines.findIndex(
      (l, i) => i > start && i < end && new RegExp(`^\\s*${key}\\s*=`).test(l)
    );
    const line = `${key} = "${value}"`;
    if (at === -1) {
      if (!opts.onlyExisting) lines.splice(start + 1, 0, line);
    } else lines[at] = line;
  };

  put("model", model);
  if (endpoint) put("endpoint", endpoint);
  return lines.join("\n");
}

/**
 * Point a role at a model in every file that says where it goes.
 *
 * The one write path for /models, `gnomon endpoint add --role` and launch's
 * first-run picker. It edits the file a run reads (roleWriteTarget), then
 * updates roles.toml to match when a profile is that file (roleMirrorTarget),
 * so that after the pick the two files agree. Edits go into `files`, keyed by
 * path, and are not written here: `endpoint add` points several roles in one
 * pass and writes each file once.
 *
 * Returns the file a run reads, for the caller's message, and the mirror when
 * one was updated.
 */
export function pointRoleAt(
  config: GnomonConfig,
  role: string,
  model: string,
  endpoint: string | undefined,
  files: Map<string, { label: string; text: string }>
): { target: RoleWriteTarget; mirrored?: RoleWriteTarget } {
  const edit = (t: RoleWriteTarget, onlyExisting: boolean): boolean => {
    let file = files.get(t.path);
    if (!file) {
      file = { label: t.label, text: readFileSync(t.path, "utf-8") };
      files.set(t.path, file);
    }
    const before = file.text;
    file.text = setRoleModel(file.text, role, model, endpoint, { onlyExisting });
    return file.text !== before;
  };

  const target = roleWriteTarget(config, role);
  edit(target, false);
  const mirror = roleMirrorTarget(config, role);
  // A mirror that already said the same thing was not changed, and saying it
  // was would announce an edit that did not happen.
  const mirrored = mirror && existsSync(mirror.path) && edit(mirror, true) ? mirror : undefined;
  return { target, ...(mirrored ? { mirrored } : {}) };
}

/**
 * Write an [endpoints.<name>] block into config.toml, in place.
 *
 * Rewrites the whole body rather than patching key by key, which is what
 * removes a plaintext `api_key` line rather than leaving it beside the
 * `api_key_env` that replaces it. Every comment in the block survives — those
 * before the first setting stay above it, those after stay below — because
 * the prose in a surface file is how the next reader learns what the block is
 * for, and a writer that eats it teaches people not to write any.
 *
 * TOML tables are order-independent, so a new block is appended at the end of
 * the file: no guessing where the endpoints section stops, and no comment
 * displaced.
 */
/**
 * Extract optional local-engine telemetry (Augur/FreeToken KV-cache headers,
 * llama.cpp/Basalt timings) when an inference server includes them. Returns
 * undefined when none are present so wire records stay unchanged.
 */
function telemetryExtraPrefixes(target: Pick<RouteTarget, "telemetryPrefixes" | "sessionHeader">): string[] | undefined {
  const out: string[] = [];
  if (Array.isArray(target.telemetryPrefixes)) {
    for (const p of target.telemetryPrefixes) {
      if (typeof p === "string" && p.trim()) out.push(p.trim().toLowerCase());
    }
  }
  if (target.sessionHeader && target.sessionHeader.trim().toLowerCase().startsWith("x-")) {
    out.push(target.sessionHeader.trim().toLowerCase());
  }
  return out.length > 0 ? out : undefined;
}

const TELEMETRY_DENY_RE =
  /(?:auth|secret|api[-_]?key|token[-_]?key|bearer|cookie|password|credential)/i;

export function extractEngineTelemetry(
  headers?: { forEach?: (cb: (value: string, key: string) => void) => void } | Record<string, string>,
  json?: Record<string, unknown>,
  extraPrefixes?: readonly string[]
): Record<string, string | number> | undefined {
  const out: Record<string, string | number> = {};
  let headerCount = 0;
  const extras = extraPrefixes?.map((p) => p.toLowerCase()).filter((p) => p.startsWith("x-")) ?? [];
  const takeHeader = (key: string, value: string): void => {
    if (headerCount >= 24) return;
    const k = key.toLowerCase();
    if (TELEMETRY_DENY_RE.test(k)) return;
    const matched =
      k.startsWith("x-augur-") ||
      k.startsWith("x-engine-") ||
      k.startsWith("x-kv-cache-") ||
      k.startsWith("x-proxy-") ||
      k.startsWith("x-relay-") ||
      k === "x-cache-hit-rate" ||
      k === "x-session-id" ||
      k === "x-engine-session-id" ||
      extras.some((p) => k === p || k.startsWith(p));
    if (matched) {
      const n = Number(value);
      out[k] = Number.isFinite(n) && value.trim() !== "" ? n : value.slice(0, 120);
      headerCount++;
    }
  };
  if (headers) {
    if (typeof (headers as { forEach?: unknown }).forEach === "function") {
      (headers as { forEach: (cb: (value: string, key: string) => void) => void }).forEach((v, k) => takeHeader(k, v));
    } else {
      for (const [k, v] of Object.entries(headers as Record<string, string>)) {
        if (typeof v === "string") takeHeader(k, v);
      }
    }
  }
  const timings = json && typeof json.timings === "object" && json.timings !== null
    ? (json.timings as Record<string, unknown>)
    : undefined;
  if (timings) {
    for (const k of ["cache_n", "prompt_n", "predicted_n", "prompt_per_second", "predicted_per_second"] as const) {
      const v = timings[k];
      if (typeof v === "number" && Number.isFinite(v)) out[`timings.${k}`] = Math.round(v * 100) / 100;
    }
  }
  for (const prefix of ["augur_telemetry", "engine_telemetry"] as const) {
    const obj = json && typeof json[prefix] === "object" && json[prefix] !== null
      ? (json[prefix] as Record<string, unknown>)
      : undefined;
    if (!obj) continue;
    let kept = 0;
    for (const [k, v] of Object.entries(obj)) {
      if (kept >= 24 || k.length > 64) break;
      if (typeof v === "number" && Number.isFinite(v)) {
        out[`${prefix}.${k}`] = Math.round(v * 1000) / 1000;
        kept++;
      } else if (typeof v === "string" && v.trim() !== "") {
        out[`${prefix}.${k}`] = v.slice(0, 120);
        kept++;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Read a 0..100 KV-cache utilization percentage from generic engine telemetry
 * headers or payloads (`x-augur-kv-used-pct`, `x-kv-cache-used-pct`,
 * `augur_telemetry.kv_used_pct`, `engine_telemetry.kv_used_pct`).
 */
export function readKvUsedPct(telemetry?: Record<string, string | number>): number | undefined {
  if (!telemetry) return undefined;
  // Prefer post-turn pre-free batch occupancy from SSE/JSON telemetry over
  // start-of-stream headers, which can be stale or 0.00 before the first batch.
  const keys = [
    "augur_telemetry.kv_used_pct",
    "engine_telemetry.kv_used_pct",
    "kv_used_pct",
    "x-augur-kv-used-pct",
    "x-engine-kv-used-pct",
    "x-kv-cache-used-pct",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= 100) return raw;
    if (typeof raw === "string") {
      const n = Number(raw.trim().replace(/%$/, ""));
      if (Number.isFinite(n) && n >= 0 && n <= 100) return n;
    }
  }
  return undefined;
}

/**
 * Read a non-negative integer waiting queue depth from generic engine telemetry
 * headers or payloads (`augur_telemetry.queue_depth`, `engine_telemetry.queue_depth`,
 * `x-augur-queue-depth`).
 */
export function readQueueDepth(telemetry?: Record<string, string | number>): number | undefined {
  if (!telemetry) return undefined;
  const keys = [
    "augur_telemetry.queue_depth",
    "engine_telemetry.queue_depth",
    "queue_depth",
    "x-augur-queue-depth",
    "x-engine-queue-depth",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
    if (typeof raw === "string") {
      const n = Number(raw.trim());
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
  }
  return undefined;
}

/**
 * Read a non-negative waiting queue latency in milliseconds from generic engine
 * telemetry headers or payloads (`augur_telemetry.queue_ms`,
 * `engine_telemetry.queue_ms`, `queue_ms`, `x-augur-queue-ms`).
 */
export function readQueueMs(telemetry?: Record<string, string | number>): number | undefined {
  if (!telemetry) return undefined;
  const keys = [
    "augur_telemetry.queue_ms",
    "engine_telemetry.queue_ms",
    "queue_ms",
    "x-augur-queue-ms",
    "x-engine-queue-ms",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return raw;
    if (typeof raw === "string") {
      const n = Number(raw.trim());
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return undefined;
}

/**
 * Read a normalized KV-cache pressure tier (`"ok" | "pressure" | "critical"`)
 * from Augur or generic engine telemetry (`augur_telemetry.kv_status`,
 * `engine_telemetry.kv_status`, `x-augur-kv-status`).
 */
export function readKvStatus(telemetry?: Record<string, string | number>): "ok" | "pressure" | "critical" | undefined {
  if (!telemetry) return undefined;
  const keys = [
    "augur_telemetry.kv_status",
    "engine_telemetry.kv_status",
    "kv_status",
    "x-augur-kv-status",
    "x-engine-kv-status",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    if (typeof raw === "string") {
      const v = raw.trim().toLowerCase();
      if (v === "ok" || v === "pressure" || v === "critical") return v;
      if (v === "warn" || v === "warning") return "pressure";
    }
  }
  return undefined;
}

/**
 * Prefix-preserving Stage-1 KV relief: compact oversized `tool` outputs in the
 * tail half of `working` (leaving the first half byte-for-byte intact so radix
 * prefix caches stay hot, and leaving the very latest message untouched).
 */
const HIGH_KEEP_TOOL_OUTPUT_RE =
  /^exit:\s*(?:-[1-9]|[1-9])|\b(?:Traceback \(most recent call last\)|AssertionError|FAILED\b|error\[E\d+\]|error TS\d+|SyntaxError:|ReferenceError:|TypeError:|panic!)/m;

const PROTECTED_KV_TOOLS = new Set(["task", "todo", "note"]);

/**
 * Resolve endpoint auth headers for local `DELETE /v1/sessions/{id}` calls
 * (e.g. an enforcing local/LAN `meridian-relay`). Returns undefined for remote
 * endpoints or dynamic auth schemes so credentials never leak off-host.
 */
export function localReleaseAuthHeaders(target: {
  url: string;
  apiKeyEnv?: string;
  authHeader?: string;
  authScheme?: string;
  apiKeyCmd?: string;
}): Record<string, string> | undefined {
  if (!isLocalEndpoint(target.url)) return undefined;
  const apiKey = target.apiKeyEnv ? process.env[target.apiKeyEnv] : undefined;
  if (!apiKey || target.apiKeyCmd || target.authScheme === "aws-sigv4") return undefined;
  const headerName = target.authHeader?.trim();
  if (headerName) {
    return {
      [headerName]: headerName.toLowerCase() === "authorization" ? `Bearer ${apiKey}` : apiKey,
    };
  }
  return { Authorization: `Bearer ${apiKey}` };
}

/**
 * Best-effort deterministic release of engine KV/session slots
 * (`DELETE /v1/sessions/{id}`) for any endpoint that echoed a session-id header
 * or explicitly opted in with `release_session = true`.
 *
 * Rule 5 safe: network errors, timeouts, and 404s never fail the task.
 */
export async function releaseEngineSessions(
  state: Pick<PromptState, "engineSessionIds">,
  opts: {
    urls?: Iterable<string>;
    releaseDeclaredUrls?: Iterable<string>;
    headersByUrl?: ReadonlyMap<string, Record<string, string>>;
    explicitSessionId?: string;
    timeoutMs?: number;
  } = {}
): Promise<number> {
  const targets = new Map<string, string>();
  const urlFilter = opts.urls ? new Set(opts.urls) : null;
  const releasedKeys: string[] = [];

  if (state.engineSessionIds) {
    for (const [url, entry] of state.engineSessionIds.entries()) {
      if (urlFilter && !urlFilter.has(url)) continue;
      if (!isLocalEndpoint(url)) continue;
      if (!entry?.value) continue;
      try {
        const origin = new URL(url).origin;
        targets.set(`${origin}/v1/sessions/${encodeURIComponent(entry.value)}`, url);
        releasedKeys.push(url);
      } catch {
        // Ignore unparseable URL cleanly.
      }
    }
  }

  if (opts.releaseDeclaredUrls && opts.explicitSessionId) {
    for (const url of opts.releaseDeclaredUrls) {
      if (!isLocalEndpoint(url)) continue;
      try {
        const origin = new URL(url).origin;
        const delUrl = `${origin}/v1/sessions/${encodeURIComponent(opts.explicitSessionId)}`;
        if (!targets.has(delUrl)) targets.set(delUrl, url);
      } catch {
        // Ignore unparseable URL cleanly.
      }
    }
  }

  if (targets.size === 0) return 0;
  const timeoutMs = Math.max(250, opts.timeoutMs ?? 1500);
  let sent = 0;
  await Promise.all(
    [...targets.entries()].map(async ([delUrl, sourceUrl]) => {
      try {
        const headers = opts.headersByUrl?.get(sourceUrl);
        await fetch(delUrl, {
          method: "DELETE",
          ...(headers ? { headers } : {}),
          signal: AbortSignal.timeout(timeoutMs),
        });
        sent++;
      } catch {
        // Best-effort KV release; never turn cleanup failure into task failure.
      }
    })
  );
  for (const k of releasedKeys) state.engineSessionIds?.delete(k);
  return sent;
}

/**
 * `keep`-scored prefix-preserving Stage-1 KV relief:
 * - Never touches the prefix half or the very latest message.
 * - Never compacts `task`, `todo`, or `note` tool outputs.
 * - Pass 1 compacts only low-`keep` outputs (passing reads/listings/logs).
 * - High-`keep` `[verify]`/assertion failure logs up to 12 KB stay intact
 *   whenever Pass 1 frees sufficient space; Pass 2 preserves extracted
 *   diagnostic lines alongside head/tail instead of blind slicing.
 */
export function spillTailToolOutputsForKv(
  working: ChatMessage[],
  minChars = 1200,
  keepHeadChars = 180,
  keepTailChars = 120
): { spilled: number; charsSaved: number; firstModifiedIndex: number; protectedFailures: number } {
  if (working.length < 4) return { spilled: 0, charsSaved: 0, firstModifiedIndex: -1, protectedFailures: 0 };
  const startIdx = Math.max(2, Math.floor(working.length / 2));
  const endIdx = working.length - 2; // never touch the latest message
  let spilled = 0;
  let charsSaved = 0;
  let firstModifiedIndex = -1;
  const highKeepCandidates: number[] = [];

  const compactAt = (i: number, headChars: number, tailChars: number, preserveDiagnostics = false): void => {
    const m = working[i]!;
    const origLen = m.content.length;
    const head = m.content.slice(0, headChars).trimEnd();
    const tail = m.content.slice(origLen - tailChars).trimStart();
    const diagBlock = preserveDiagnostics
      ? extractDeterministicFailureLines(m.content, 24).join("\n")
      : "";
    const replacement = diagBlock
      ? `${head}\n[gnomon: compacted ${origLen} chars on KV pressure — diagnostics preserved]\n${diagBlock}\n${tail}`
      : `${head}\n[gnomon: compacted ${origLen} chars on KV pressure — prefix preserved]\n${tail}`;
    if (replacement.length < origLen) {
      working[i] = { ...m, content: replacement };
      if (firstModifiedIndex === -1 || i < firstModifiedIndex) firstModifiedIndex = i;
      spilled++;
      charsSaved += origLen - replacement.length;
    }
  };

  for (let i = startIdx; i <= endIdx; i++) {
    const m = working[i];
    if (!m || m.role !== "tool" || typeof m.content !== "string") continue;
    if (m.tool_name && PROTECTED_KV_TOOLS.has(m.tool_name)) continue;
    if (m.content.length < minChars) continue;
    if (m.content.includes("[gnomon: compacted ")) continue;
    if (HIGH_KEEP_TOOL_OUTPUT_RE.test(m.content)) {
      highKeepCandidates.push(i);
      continue;
    }
    compactAt(i, keepHeadChars, keepTailChars, false);
  }

  let protectedFailures = highKeepCandidates.length;
  if (charsSaved < 1024 && highKeepCandidates.length > 0) {
    // Spare high-keep failure logs up to 12 KB intact when possible;
    // above that, keep extracted diagnostic lines so assertions survive.
    const failMin = Math.max(minChars, 12_288);
    const failHead = keepHeadChars * 2;
    const failTail = keepTailChars * 8;
    for (const i of highKeepCandidates) {
      const m = working[i]!;
      if (m.content.length < failMin) continue;
      compactAt(i, failHead, failTail, true);
      protectedFailures--;
    }
  }
  return { spilled, charsSaved, firstModifiedIndex, protectedFailures };
}

/**
 * Read speculative-decoding acceptance rate (0..1) from Augur or generic engine
 * telemetry (`augur_telemetry.spec_accept_rate`, `engine_telemetry.spec_accept_rate`,
 * `x-augur-spec-accept`). Low acceptance is a zero-VRAM uncertainty signal.
 */
export function readSpecAcceptRate(telemetry?: Record<string, string | number>): number | undefined {
  if (!telemetry) return undefined;
  const keys = [
    "augur_telemetry.spec_accept_rate",
    "engine_telemetry.spec_accept_rate",
    "spec_accept_rate",
    "x-augur-spec-accept",
    "x-augur-spec-accept-rate",
    "x-engine-spec-accept",
    "x-engine-spec-accept-rate",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
    if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
  }
  return undefined;
}

/**
 * Read mean decode token entropy (non-negative float) from Augur or generic
 * engine telemetry (`augur_telemetry.mean_entropy`, `engine_telemetry.mean_entropy`,
 * `x-augur-mean-entropy`). High entropy signals model uncertainty.
 */
export function readMeanEntropy(telemetry?: Record<string, string | number>): number | undefined {
  if (!telemetry) return undefined;
  const keys = [
    "augur_telemetry.mean_entropy",
    "engine_telemetry.mean_entropy",
    "mean_entropy",
    "x-augur-mean-entropy",
    "x-engine-mean-entropy",
  ];
  for (const k of keys) {
    const raw = telemetry[k];
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}

const READ_ONLY_ADAPTIVE_TOOLS = new Set(["read", "glob", "grep", "ls", "list_dir", "find"]);

/**
 * Proactive operation-aware reasoning allocation (`TACT`-style):
 * lowers effort to `"low"` after clean read-only exploration steps so routine
 * file reads do not burn deep thinking tokens, and restores the declared effort
 * immediately on failures, edits, or shell/test execution.
 */
export interface EngineSignalFrame {
  telemetry_level: 0 | 1 | 2;
  // Level 2 — native engine telemetry
  kv_used_pct?: number;
  kv_status?: "ok" | "pressure" | "critical";
  queue_depth?: number;
  queue_ms?: number;
  spec_accept_rate?: number;
  mean_entropy?: number;
  max_entropy?: number;
  // Level 1 — universal wire-derived signals
  effective_cache_hit?: number;
  uncached_prefill_tokens?: number;
  ttft_ms?: number;
  decode_tps?: number;
  // Level 0 — harness-intrinsic behavioral signals
  edit_retries: number;
  verify_failed: boolean;
  deadline_share?: number;
}

/**
 * Normalize Level 2 (native engine), Level 1 (wire-derived), and Level 0
 * (harness-intrinsic) signals into one backend-agnostic ETP v1 frame.
 */
export function computeEngineSignalFrame(input: {
  telemetry?: Record<string, string | number>;
  promptTokens?: number;
  cachedTokens?: number;
  ttftMs?: number;
  decodeTps?: number;
  editRetries?: number;
  verifyFailed?: boolean;
  deadlineShare?: number;
}): EngineSignalFrame {
  const kv_used_pct = readKvUsedPct(input.telemetry);
  const kv_status = readKvStatus(input.telemetry);
  const queue_depth = readQueueDepth(input.telemetry);
  const queue_ms = readQueueMs(input.telemetry);
  const spec_accept_rate = readSpecAcceptRate(input.telemetry);
  const mean_entropy = readMeanEntropy(input.telemetry);
  const rawMaxEnt = input.telemetry?.["x-augur-max-entropy"] ?? input.telemetry?.["max_entropy"];
  const parsedMaxEnt = typeof rawMaxEnt === "number" ? rawMaxEnt : typeof rawMaxEnt === "string" ? Number(rawMaxEnt) : NaN;
  const max_entropy = Number.isFinite(parsedMaxEnt) ? parsedMaxEnt : undefined;
  const hasLevel2 =
    kv_used_pct !== undefined ||
    kv_status !== undefined ||
    queue_depth !== undefined ||
    queue_ms !== undefined ||
    spec_accept_rate !== undefined ||
    mean_entropy !== undefined ||
    max_entropy !== undefined;

  const hasUsage = typeof input.promptTokens === "number" && input.promptTokens > 0;
  const cached = Math.max(0, input.cachedTokens ?? 0);
  const effective_cache_hit = hasUsage ? Math.min(1, cached / input.promptTokens!) : undefined;
  const uncached_prefill_tokens = hasUsage ? Math.max(0, input.promptTokens! - cached) : undefined;
  const hasLevel1 =
    hasUsage ||
    (typeof input.ttftMs === "number" && Number.isFinite(input.ttftMs)) ||
    (typeof input.decodeTps === "number" && Number.isFinite(input.decodeTps));

  return {
    telemetry_level: hasLevel2 ? 2 : hasLevel1 ? 1 : 0,
    ...(kv_used_pct !== undefined ? { kv_used_pct } : {}),
    ...(kv_status !== undefined ? { kv_status } : {}),
    ...(queue_depth !== undefined ? { queue_depth } : {}),
    ...(queue_ms !== undefined ? { queue_ms } : {}),
    ...(spec_accept_rate !== undefined ? { spec_accept_rate } : {}),
    ...(mean_entropy !== undefined ? { mean_entropy } : {}),
    ...(max_entropy !== undefined ? { max_entropy } : {}),
    ...(effective_cache_hit !== undefined ? { effective_cache_hit: Math.round(effective_cache_hit * 10000) / 10000 } : {}),
    ...(uncached_prefill_tokens !== undefined ? { uncached_prefill_tokens } : {}),
    ...(typeof input.ttftMs === "number" && Number.isFinite(input.ttftMs) ? { ttft_ms: Math.round(input.ttftMs) } : {}),
    ...(typeof input.decodeTps === "number" && Number.isFinite(input.decodeTps) ? { decode_tps: Math.round(input.decodeTps * 100) / 100 } : {}),
    edit_retries: Math.max(0, Math.floor(input.editRetries ?? 0)),
    verify_failed: input.verifyFailed === true,
    ...(typeof input.deadlineShare === "number" && Number.isFinite(input.deadlineShare)
      ? { deadline_share: Math.round(Math.min(1, Math.max(0, input.deadlineShare)) * 1000) / 1000 }
      : {}),
  };
}

/** Infer a lightweight phase hint for local inference engines (`x-gnomon-phase`). */
export function inferAgentPhase(
  role: string,
  recentTools: ReadonlyArray<{ name: string; failed: boolean }>,
  inVerify = false
): "explore" | "plan" | "edit" | "verify" {
  if (inVerify || role === "verifier" || role === "critique") return "verify";
  if (role === "plan" || role === "coordinator") return "plan";
  if (recentTools.some((t) => t.name === "edit" || t.name === "write")) return "edit";
  if (recentTools.some((t) => t.name === "bash" && t.failed)) return "verify";
  return "explore";
}

/**
 * Decide whether a local engine signal frame warrants zero-copy candidate
 * branching (`[engine.branch_on_entropy]`) before escalating to cloud.
 */
export function shouldTriggerEntropyBranch(
  frame: Pick<EngineSignalFrame, "mean_entropy" | "max_entropy" | "spec_accept_rate">,
  cfg: ResolvedBranchOnEntropy | null,
  branchesUsed: number,
  callsSoFar?: number
): { trigger: boolean; reason?: "entropy" | "max_entropy" | "spec_accept" | "stall_calls" } {
  if (!cfg || !cfg.enabled) return { trigger: false };
  if (branchesUsed >= cfg.max_branches_per_turn) return { trigger: false };
  if (typeof frame.mean_entropy === "number" && frame.mean_entropy >= cfg.entropy_threshold) {
    return { trigger: true, reason: "entropy" };
  }
  if (typeof frame.max_entropy === "number" && frame.max_entropy >= cfg.max_entropy_threshold) {
    return { trigger: true, reason: "max_entropy" };
  }
  if (typeof frame.spec_accept_rate === "number" && frame.spec_accept_rate <= cfg.spec_accept_floor) {
    return { trigger: true, reason: "spec_accept" };
  }
  if (typeof callsSoFar === "number" && callsSoFar >= cfg.stall_calls_threshold) {
    return { trigger: true, reason: "stall_calls" };
  }
  return { trigger: false };
}

/** Map agent phase to local-only compute budget hint (`x-gnomon-compute-budget`). */
export function computeBudgetForPhase(phase: "explore" | "plan" | "edit" | "verify"): "high" | "low" {
  return phase === "plan" || phase === "explore" ? "high" : "low";
}

export function chooseAdaptiveEffort(
  declared: ReasoningEffort | undefined,
  recentTools: ReadonlyArray<{ name: string; failed: boolean }>
): ReasoningEffort | undefined {
  if (!declared || declared === "none" || declared === "low") return declared;
  if (recentTools.length === 0) return declared;
  const tail = recentTools.slice(-2);
  if (tail.some((t) => t.failed)) return declared;
  if (tail.every((t) => READ_ONLY_ADAPTIVE_TOOLS.has(t.name))) return "low";
  return declared;
}

export function setEndpointBlock(
  text: string,
  name: string,
  fields: {
    url: string;
    kind: string;
    api_key_env?: string;
    api_key_cmd?: string;
    api_key_refresh_cmd?: string;
    auth_header?: string;
    auth_scheme?: "bearer" | "raw" | "aws-sigv4";
    provider?: string;
    steer_role?: string;
    reasoning_effort?: string;
  }
): string {
  const lines = text.split("\n");
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = lines.findIndex((l) => new RegExp(`^\\s*\\[endpoints\\.${escaped}\\]\\s*$`).test(l));

  const body = [`url = "${fields.url}"`, `kind = "${fields.kind}"`];
  if (fields.api_key_env) body.push(`api_key_env = "${fields.api_key_env}"`);
  if (fields.api_key_cmd) body.push(`api_key_cmd = "${fields.api_key_cmd}"`);
  if (fields.api_key_refresh_cmd) body.push(`api_key_refresh_cmd = "${fields.api_key_refresh_cmd}"`);
  if (fields.auth_header) body.push(`auth_header = "${fields.auth_header}"`);
  if (fields.auth_scheme) body.push(`auth_scheme = "${fields.auth_scheme}"`);
  if (fields.provider) body.push(`provider = "${fields.provider}"`);
  if (fields.steer_role) body.push(`steer_role = "${fields.steer_role}"`);
  if (fields.reasoning_effort) body.push(`reasoning_effort = "${fields.reasoning_effort}"`);

  if (start === -1) {
    const out = [...lines];
    while (out.length > 0 && (out[out.length - 1] ?? "").trim() === "") out.pop();
    return [...out, "", `[endpoints.${name}]`, ...body, ""].join("\n");
  }

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }

  const inner = lines.slice(start + 1, end);
  const isProse = (l: string) => l.trim() === "" || l.trim().startsWith("#");
  const firstSetting = inner.findIndex((l) => !isProse(l));

  // Prose above the first setting introduces the block; prose below it is a
  // note that follows. Keep both where their author put them, and drop only
  // the settings — which is the whole job.
  const lead = firstSetting === -1 ? inner : inner.slice(0, firstSetting);
  const trail = firstSetting === -1 ? [] : inner.slice(firstSetting).filter(isProse);

  while (lead.length > 0 && (lead[lead.length - 1] ?? "").trim() === "") lead.pop();
  while (trail.length > 0 && (trail[0] ?? "").trim() === "") trail.shift();
  while (trail.length > 0 && (trail[trail.length - 1] ?? "").trim() === "") trail.pop();

  return [
    ...lines.slice(0, start + 1),
    ...lead,
    ...body,
    "",
    ...(trail.length > 0 ? [...trail, ""] : []),
    ...lines.slice(end),
  ].join("\n");
}

/** One row in a picker. */
export interface PickItem {
  /** Returned when this row is chosen */
  key: string;
  label: string;
  /** Dimmed, after the label */
  hint?: string;
  /** Marked as the one currently in force */
  current?: boolean;
}

/** Rows visible at once. Longer lists scroll inside this window. */
const PICK_ROWS = 10;

/**
 * Choose one row from a list, with the arrows and a filter.
 *
 * One keyboard implementation, shared. A second copy is how the argument
 * parser came to be tested while the shipped one stayed broken, and picker
 * key handling has its own history here: rl.pause() also pauses the stream
 * the keys arrive on, which made an early version impossible to drive at all.
 *
 * The window is a fixed height whatever the list length — always `rows` lines,
 * padded — so the redraw can move the cursor by a constant and never tears.
 * Sixty models will not scroll a terminal away; they scroll inside the window.
 */
export async function pickFromList(
  items: PickItem[],
  opts: { title: string; rows?: number; start?: number },
  ui: ResolvedUi,
  rl: readline.Interface,
  out: NodeJS.WriteStream = process.stdout
): Promise<string | null> {
  if (items.length === 0) return null;
  const rows = Math.max(3, Math.min(opts.rows ?? PICK_ROWS, items.length));
  const height = rows + 4;
  let filter = "";
  let index = Math.max(0, Math.min(opts.start ?? 0, items.length - 1));
  let top = 0;

  const visible = (): PickItem[] => {
    const f = filter.toLowerCase();
    if (!f) return items;
    return items.filter((i) =>
      `${i.label} ${i.hint ?? ""}`.toLowerCase().includes(f)
    );
  };

  // Cursor arithmetic moves up by a fixed count, so a row that wraps would
  // make every subsequent redraw land a line too low and smear the list up the
  // screen. Truncating is what keeps the height a constant.
  const width = () => Math.max(20, (out.columns ?? 80) - 1);
  const fit = (text: string, used: number) => {
    const room = width() - used;
    return text.length <= room ? text : `${text.slice(0, Math.max(1, room - 1))}…`;
  };

  const draw = (first: boolean) => {
    const list = visible();
    if (index >= list.length) index = Math.max(0, list.length - 1);
    if (index < top) top = index;
    if (index >= top + rows) top = index - rows + 1;
    top = Math.max(0, Math.min(top, Math.max(0, list.length - rows)));

    if (!first) out.write(`\x1b[${height}A`);
    out.write("\x1b[J");
    out.write(
      `  ${paint(ui, "cyan", fit(opts.title, 2))}` +
        `${paint(ui, "gray", fit("   ↑↓ move · Enter choose · Esc cancel · type to filter", opts.title.length + 2))}\n`
    );
    out.write(
      `  ${paint(ui, "gray", "filter:")} ` +
        `${filter ? paint(ui, "bold", filter) : paint(ui, "gray", "(none)")}\n\n`
    );
    for (let r = 0; r < rows; r++) {
      const item = list[top + r];
      if (!item) {
        out.write("\n");
        continue;
      }
      const mark = item.current ? paint(ui, "green", "✓") : " ";
      // Measured on the plain text; the escape codes occupy no columns.
      const plain = `${item.label}${item.hint ? `  ${item.hint}` : ""}`;
      const shown = fit(plain, 6);
      const label = shown.slice(0, item.label.length);
      const rest = shown.slice(item.label.length);
      const hint = rest ? paint(ui, "gray", rest) : "";
      out.write(
        top + r === index
          ? `${paint(ui, "cyan", "  ›")} ${mark} ${paint(ui, "bold", label)}${hint}\n`
          : `    ${mark} ${paint(ui, "gray", label)}${hint}\n`
      );
    }
    const shown = Math.min(rows, list.length);
    out.write(
      paint(
        ui,
        "gray",
        `  ${list.length ? top + 1 : 0}–${top + shown} of ${list.length}` +
          `${filter ? ` matching "${filter}"` : ""}\n`
      )
    );
  };

  draw(true);

  return new Promise<string | null>((resolvePick) => {
    const onKey = (chunk: string, key: readline.Key | undefined) => {
      if (!key) return;
      const list = visible();
      if (key.name === "up" || (key.ctrl && key.name === "p")) {
        index = list.length ? (index - 1 + list.length) % list.length : 0;
      } else if (key.name === "down" || (key.ctrl && key.name === "n")) {
        index = list.length ? (index + 1) % list.length : 0;
      } else if (key.name === "pageup") {
        index = Math.max(0, index - rows);
      } else if (key.name === "pagedown") {
        index = Math.min(Math.max(0, list.length - 1), index + rows);
      } else if (key.name === "return" || key.name === "enter") {
        return finish(list[index]?.key ?? null);
      } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
        return finish(null);
      } else if (key.name === "backspace") {
        filter = filter.slice(0, -1);
        index = 0;
      } else if (
        !key.ctrl &&
        !key.meta &&
        typeof chunk === "string" &&
        chunk.length === 1 &&
        chunk >= " "
      ) {
        // Typing filters. That is also why `q` no longer cancels: in a list
        // you can type into, a letter that quits is a trap.
        filter += chunk;
        index = 0;
      } else {
        return;
      }
      draw(false);
    };

    const finish = (chosen: string | null) => {
      process.stdin.off("keypress", onKey);
      // Hand the keyboard back exactly as it was found.
      for (const l of borrowed) process.stdin.on("keypress", l);
      out.write(`\x1b[${height}A\x1b[J`);
      rl.resume();
      resolvePick(chosen);
    };

    // Take readline's keypress listeners away for the duration.
    //
    // rl.pause() is not enough, and believing it was cost four separate
    // defects. Readline stays subscribed to the same keypress events, so every
    // key was handled twice: it echoed the filter onto the prompt line
    // underneath the picker, it emitted a `line` event when Enter chose a row
    // — which queued the filter text as a real model turn, so choosing a model
    // made gnomon prompt itself with the word "qwen" — it left the filter in
    // its buffer after Esc so the next message went out with it prepended, and
    // its own SIGINT handler killed the whole session on Ctrl-C while this
    // picker's ctrl-c branch sat unreachable.
    //
    // With the listeners detached, readline sees nothing, echoes nothing, and
    // emits nothing until they are put back.
    const borrowed = process.stdin.listeners("keypress") as Array<
      (...args: unknown[]) => void
    >;
    for (const l of borrowed) process.stdin.off("keypress", l);
    rl.pause();
    process.stdin.resume();
    process.stdin.on("keypress", onKey);
  });
}

export async function pickSession(
  entries: SessionListEntry[],
  currentId: string,
  ui: ResolvedUi,
  rl: readline.Interface,
  out: NodeJS.WriteStream = process.stdout
): Promise<string | null> {
  if (entries.length === 0) return null;

  // Newest first: the one most likely wanted is the one under the cursor.
  const rows = [...entries].reverse();
  const roleWidth = Math.max(...rows.map((e) => e.currentRole.length));

  return pickFromList(
    rows.map((e) => ({
      key: e.id,
      label: sessionRow(e, { role: roleWidth }, e.id === currentId),
      current: e.id === currentId,
    })),
    { title: "Choose a session" },
    ui,
    rl,
    out
  );
}

// ---------------------------------------------------------------------------
// Live command menu
// ---------------------------------------------------------------------------

/** How many matches to show below the prompt at once. */
const MENU_ROWS = 6;

/**
 * Draw the matching commands under the prompt as the line is typed.
 *
 * Tab completion only helps someone who already knows a command exists.
 * Typing `/` and being shown what there is turns the prompt into the index,
 * so `/help` stops being the only way in.
 *
 * The menu is drawn below the cursor and erased before every redraw, using
 * save/restore rather than counting lines — the input line can wrap, and a
 * fixed offset would tear the display when it does.
 */
export class CommandMenu {
  private shown = false;
  private rows = 0;

  constructor(
    private readonly out: NodeJS.WriteStream,
    private readonly ui: () => ResolvedUi
  ) {}

  private get live(): boolean {
    return Boolean(this.out.isTTY);
  }

  /** Matching commands for a partial line, or null when no menu applies. */
  static matches(line: string): CommandSpec[] | null {
    if (!line.startsWith("/")) return null;
    // Once a space is typed the command is chosen and an argument is being
    // entered. Checking the trimmed line missed the trailing space, which is
    // exactly the keystroke that ends the menu's usefulness.
    if (/\s/.test(line)) return null;
    return COMMANDS.filter((c) => c.name.startsWith(line));
  }

  render(line: string): void {
    if (!this.live) return;
    const found = CommandMenu.matches(line);
    if (!found) {
      this.clear();
      return;
    }

    const ui = this.ui();
    const rows = found.slice(0, MENU_ROWS);
    const width = Math.max(...COMMANDS.map((c) => c.name.length));

    // Truncate each row to the terminal width so a long help string never
    // wraps. A wrapped row makes the body taller than the save/restore redraw
    // assumes — the actual cause of the menu tearing into duplicated, smeared
    // copies on a narrow terminal. `2 + width + 2` is the plain prefix width
    // (indent, padded name, gap); the escape codes paint adds occupy no columns.
    const cols = Math.max(20, (this.out.columns ?? 80) - 1);
    const clip = (s: string, room: number): string =>
      s.length <= room ? s : `${s.slice(0, Math.max(1, room - 1))}…`;
    const body = rows.map((c) => {
      const help = clip(c.help, Math.max(0, cols - (width + 4)));
      return `  ${paint(ui, "cyan", c.name.padEnd(width))}  ${paint(ui, "gray", help)}`;
    });
    if (found.length > rows.length) {
      body.push(paint(ui, "gray", `  … ${found.length - rows.length} more`));
    }
    if (found.length === 0) {
      body.push(paint(ui, "gray", `  no command starts with ${line}`));
    }

    // Draw the menu on the rows below the prompt without disturbing it. The
    // cursor is on the prompt line (readline has already redrawn it). The trap
    // is the bottom of the screen: saving the cursor, drawing N lines, and
    // having that draw SCROLL the screen leaves the saved position stale, so
    // the restore lands N rows too low — every keystroke then redraws slightly
    // offset, smearing the menu into the duplicated, corrupted copies the bug
    // report showed. So reserve the N rows first (the scroll, if any, happens
    // now and carries the cursor with it), come back up to the prompt, and only
    // then save → draw → restore. Nothing scrolls in that window, so the
    // restore is exact. IND (ESC D) reserves a row and preserves the column
    // regardless of the terminal's newline mode; each drawn row is forced to
    // column 0 with CR so nothing depends on it either.
    const n = body.length;
    this.out.write("\x1bD".repeat(n)); // reserve N rows below (scroll now if at bottom)
    this.out.write(`\x1b[${n}A`);      // back up to the prompt line, column intact
    this.out.write("\x1b7");           // save cursor (DECSC) — stable, no more scroll
    this.out.write("\n\r\x1b[J");      // down one, column 0, clear the whole region
    this.out.write(body.join("\n\r"));  // draw, each row starting at column 0
    this.out.write("\x1b8");           // restore to the prompt
    this.rows = n;
    this.shown = true;
  }

  /** Erase the menu. Safe to call when nothing is drawn. */
  clear(): void {
    if (!this.live || !this.shown) return;
    this.out.write("\x1b7");        // save at the prompt
    this.out.write("\n\r\x1b[J");   // wipe everything below it
    this.out.write("\x1b8");        // restore
    this.rows = 0;
    this.shown = false;
  }
}

// ---------------------------------------------------------------------------
// Command loop
// ---------------------------------------------------------------------------

/** Process a slash command; returns true if command was handled */
/**
 * Format the latest turns of a resumed or switched session for visible terminal
 * playback. Shows up to `limit` most recent exchanges using the same renderer
 * as live turns, with a dim omission note when older turns exist.
 */
export function formatResumedHistory(
  exchanges: PromptExchange[],
  ui: ResolvedUi,
  limit = 5
): string[] {
  if (exchanges.length === 0 || limit <= 0) return [];
  const shown = exchanges.slice(-limit);
  const omitted = exchanges.length - shown.length;
  const lines: string[] = [];
  if (omitted > 0) {
    lines.push(paint(ui, "gray", `  … ${omitted} earlier turn(s) omitted (showing last ${shown.length})`));
  }
  for (const ex of shown) {
    const prompt = ex.input.trim();
    const clipped = prompt.length > 600 ? `${prompt.slice(0, 600)}…` : prompt;
    lines.push("");
    lines.push(paint(ui, "cyan", "› ") + clipped);
    lines.push(...renderExchange(ex, ui));
  }
  return lines;
}

export function processCommand(cmd: string, state: PromptState): boolean {
  const parts = cmd.trim().split(/\s+/);
  const command = parts[0].toLowerCase();

  switch (command) {
    // The running loop never sends these here: it ends the session itself, so
    // the trail is sealed first (see runPromptLoop). This is the forced exit,
    // reached only by a second /quit typed while the first is still waiting
    // for a turn to unwind, and from callers with no loop around them.
    case "/quit":
    case "/exit":
    case "/q":
      if (state.remoteSession) {
        try { state.remoteSession.child.kill("SIGTERM"); } catch {}
        state.remoteSession = undefined;
      }
      console.log("\nSession complete. See you next turn.");
      process.exit(0);
      return true;

    case "/role":
    case "/roles": {
      const roles = listRoles(state.config);
      const wanted = (parts[1] ?? "").trim();

      // `/roles plan` reads as "switch to plan" to anyone typing it, so make
      // it do that rather than silently re-listing and leaving the role alone.
      if (wanted) {
        if (!roles.includes(wanted)) {
          console.log(`\nNo such role: "${wanted}". Available: ${roles.join(", ")}`);
          return true;
        }
        state.currentRole = wanted;
        const route = routeRole(state.config, wanted);
        const where = route.target.endpoint ? ` @ ${route.target.endpoint}` : "";
        console.log(`\nRole: ${wanted} → ${route.model}${where}`);
        const set = buildToolSet(state.config, wanted, state.mcp?.tools() ?? []);
        console.log(
          `  tools: ${set.schemas.map((t) => t.function.name).join(", ") || "(none — read-only role)"}`
        );
        // A declared chain belongs to the default role; say which applies,
        // since the chain announces itself and its absence would not.
        const chain = resolveChain(state.config);
        const home = routingOf(state).default;
        if (chain.length >= 2) {
          console.log(
            wanted === home
              ? `  chain: ${chain.join(" → ")} runs each turn again`
              : `  chain off while on ${wanted} — ${wanted} answers alone. /role ${home} turns it back on.`
          );
        }
        // Switching role and then being routed elsewhere on the next turn
        // looks like /role did not work. Say which one is in charge.
        const mode = routingOf(state).mode;
        if (mode === "auto") {
          console.log(
            `  note: mode is auto, so the routing rules may still send a turn ` +
              `elsewhere.\n        /mode manual pins this role.`
          );
        } else if (mode === "suggest") {
          console.log(
            `  note: mode is suggest, so you may still be asked to switch per turn.`
          );
        }
        return true;
      }

      console.log(`\nAvailable roles: ${roles.join(", ")}`);
      for (const r of roles) {
        const roleDef = state.config.roles[r];
        const model = roleDef.model ?? roleDef.profile ?? "local:default";
        const desc = roleDef.description ?? "";
        const here = r === state.currentRole ? " ← current" : "";
        const ep = roleDef.endpoint ? ` @${roleDef.endpoint}` : "";
        const scope = Array.isArray(roleDef.tools)
          ? `  [tools: ${roleDef.tools.join(", ") || "none"}]`
          : "";
        const budget =
          typeof roleDef.max_steps === "number"
            ? `  [max_steps ${roleDef.max_steps}]`
            : `  [max_steps ${resolveLoop(state.config).max_steps} — default, not set]`;
        console.log(`  ${r}: ${model}${ep}${desc ? ` — ${desc}` : ""}${scope}${budget}${here}`);
      }
      console.log(`\nSwitch with: /role <name>`);
      return true;
    }

    case "/sessions":
    case "/session": {
      const st = resolveSessionStore(state.config);
      const wanted = (parts[1] ?? "").trim();

      if (!st.persist) {
        console.log(
          "\nSession persistence is off. Set [session].persist = true in " +
            ".gnomon/config.toml to keep conversations."
        );
        return true;
      }

      if (wanted) {
        try {
          state.switchSession?.(wanted);
          console.log(
            `\nSwitched to ${wanted} — ${state.exchanges.length} turn(s) restored.`
          );
          for (const line of formatResumedHistory(state.exchanges, uiOf(state))) {
            console.log(line);
          }
        } catch (err) {
          console.log(`\n${err instanceof Error ? err.message : String(err)}`);
        }
        return true;
      }

      console.log(`\nThis session: ${sessionIdOf(state)}`);
      console.log(
        `  ${state.exchanges.length} turn(s) · saved after every turn to ${st.dir}`
      );

      const others = listSessions(st).filter((e) => e.id !== sessionIdOf(state));
      if (others.length > 0) {
        console.log(`\nEarlier sessions (newest last):`);
        for (const e of others.slice(-8)) {
          console.log(`  ${e.id}`);
          console.log(
            `    ${e.turns} turn(s) · ${e.currentRole}${e.opening ? ` · "${e.opening}"` : ""}`
          );
        }
        console.log(`\n  /session <id>   continue one here`);
        console.log(`  /new            start a fresh one`);
      } else {
        console.log(`\n  /new  starts a fresh one; this is the only session so far.`);
      }
      return true;
    }

    case "/inbox": {
      // Work items an operator flagged in the dashboard (inbox.ts). Printed
      // for the person; never added to the model's context by this command.
      const root = resolve(state.config.gnomonDir, "..");
      if ((parts[1] ?? "").toLowerCase() === "resolve") {
        const id = parts[2] ? resolveInboxId(root, parts[2]) : null;
        const item = id ? getInboxItem(root, id) : null;
        if (!item) {
          console.log(`\nNo inbox item "${parts[2] ?? ""}". /inbox lists them; give the id or a prefix that names one.`);
          return true;
        }
        try {
          const done = inboxTransition(root, item.id, "resolve", parts.slice(3).join(" "));
          recordInbox(state.config, "resolve", done, "gnomon");
          console.log(`\n${done.id} is resolved.`);
        } catch (e) {
          console.log(`\n${e instanceof Error ? e.message : String(e)}`);
        }
        return true;
      }
      const { items, problems } = listInboxItems(root);
      const pending = items.filter((i) => i.status !== "resolved");
      console.log(`\nInbox: ${pending.length} open of ${items.length} (.gnomon-inbox/)`);
      for (const i of pending) {
        console.log(`  ${i.id}  ${i.status.padEnd(12)} ${i.target.padEnd(11)} ${i.title}`);
        if (i.detail) console.log(`      ${i.detail.split("\n")[0]!.slice(0, 160)}`);
      }
      for (const p of problems) console.log(`  (${p})`);
      if (pending.length) console.log(`\n  ${INBOX_NOTICE}\n  Resolve one: /inbox resolve <id> [note]`);
      return true;
    }

    case "/remote":
    case "/remote-control": {
      const root = resolve(state.config.gnomonDir, "..");
      const sub = (parts[1] ?? "auto").toLowerCase();
      if (sub === "status") {
        if (!state.remoteSession || state.remoteSession.child.killed || state.remoteSession.child.exitCode !== null) {
          state.remoteSession = undefined;
          console.log("\nRemote control: not running.\n  Start one: /remote [auto|tailscale|funnel|cloudflared|ssh]  (or: gnomon remote)");
          return true;
        }
        console.log(
          `\nRemote control: active (via ${state.remoteSession.via}, pid ${state.remoteSession.child.pid ?? "?"})` +
            (state.remoteSession.url ? `\n  URL: ${state.remoteSession.url}` : "") +
            `\n  Stop it: /remote stop`
        );
        return true;
      }
      if (sub === "stop") {
        if (!state.remoteSession) {
          console.log("\nRemote control: not running.");
          return true;
        }
        try { state.remoteSession.child.kill("SIGTERM"); } catch {}
        state.remoteSession = undefined;
        console.log("\nRemote control session stopped.");
        return true;
      }
      const validVia = new Set(["auto", "tailscale", "funnel", "cloudflared", "ssh"]);
      const dryRun = parts.includes("--dry-run") || sub === "dry-run";
      const via = validVia.has(sub) ? sub : "auto";
      if (!dryRun && state.remoteSession && !state.remoteSession.child.killed && state.remoteSession.child.exitCode === null) {
        console.log(
          `\nRemote control is already active (via ${state.remoteSession.via}, pid ${state.remoteSession.child.pid ?? "?"}).` +
            (state.remoteSession.url ? `\n  URL: ${state.remoteSession.url}` : "") +
            `\n  Run /remote stop first to restart with a different tunnel.`
        );
        return true;
      }
      const target = resolveRemoteSpawn(process.argv[1], process.execPath, process.platform);
      const cmdBin = target.cmd;
      const cmdArgs = [
        ...target.argsPrefix,
        "remote",
        "--dir",
        root,
        "--via",
        via,
        ...(dryRun ? ["--dry-run"] : []),
      ];
      console.log(
        `\nStarting remote-control session for ${root} (via ${via}${dryRun ? ", dry-run" : ""})…` +
          (dryRun ? "" : `\n  Status: /remote status · Stop: /remote stop`)
      );
      state.pendingCommandWait = (async () => {
        const bridge = !dryRun && state.liveControl ? await state.liveControl.ensureBridge() : undefined;
        const child = spawn(cmdBin, cmdArgs, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          ...(target.shell ? { shell: true } : {}),
          env: {
            ...process.env,
            ...(bridge
              ? {
                  GNOMON_LIVE_SESSION_URL: bridge.url,
                  GNOMON_LIVE_SESSION_TOKEN: bridge.token,
                }
              : {}),
          },
        });
        const sess = { child, via, url: undefined as string | undefined, startedAt: new Date().toISOString() };
        const cleanup = () => {
          try { child.kill("SIGINT"); } catch {}
        };
        if (!dryRun) {
          state.remoteSession = sess;
          process.once("exit", cleanup);
        }
        await new Promise<void>((res) => {
          let settled = false;
          let waitTimer: ReturnType<typeof setTimeout> | undefined;
          const doneWaiting = () => {
            if (waitTimer) {
              clearTimeout(waitTimer);
              waitTimer = undefined;
            }
            if (!settled) {
              settled = true;
              res();
            }
          };
          waitTimer = setTimeout(doneWaiting, 25_000);
          child.once("error", (err: Error) => {
            if (!dryRun) process.removeListener("exit", cleanup);
            if (state.remoteSession === sess) state.remoteSession = undefined;
            console.error(`\nRemote control failed to start (${cmdBin}): ${err.message}`);
            doneWaiting();
          });
          child.stdout?.on("data", (chunk: Buffer) => {
            const text = chunk.toString("utf-8");
            const m = text.match(/https?:\/\/[^\s]+/);
            if (m && !sess.url) sess.url = m[0];
            process.stdout.write(text);
            if (text.includes("Press Enter") || (dryRun && text.includes("ssh fallback"))) {
              doneWaiting();
            } else if (m && waitTimer) {
              clearTimeout(waitTimer);
              waitTimer = setTimeout(doneWaiting, 400);
            }
          });
          child.stderr?.on("data", (chunk: Buffer) => {
            process.stderr.write(chunk.toString("utf-8"));
          });
          child.once("exit", (code, signal) => {
            if (!dryRun) process.removeListener("exit", cleanup);
            if (state.remoteSession === sess) state.remoteSession = undefined;
            if (!dryRun && !sess.url && code !== 0) {
              console.error(
                `\nRemote control exited before starting (code=${code ?? "null"}${signal ? `, signal=${signal}` : ""}). Try \`/remote cloudflared\` or \`/remote ssh\`.`
              );
            }
            doneWaiting();
          });
        });
      })();
      return true;
    }

    case "/jobs": {
      const root = resolve(state.config.gnomonDir, "..");
      const sub = (parts[1] ?? "list").toLowerCase();
      if (sub === "status" && parts[2]) {
        const cp = readJobCheckpoint(root, parts[2]);
        if (!cp) {
          console.log(`\nNo durable job "${parts[2]}" under .gnomon-jobs/. Run /jobs to list all.`);
          return true;
        }
        console.log(`\nJob ${cp.id}  [${cp.status}]  step ${cp.step}  worktree: ${cp.worktreePath ?? "in-place"}`);
        console.log(`  goal: ${cp.goal}`);
        console.log(`  updated: ${cp.updatedAt}  (${cp.branch ?? "current branch"})`);
        return true;
      }
      const list = listJobCheckpoints(root);
      console.log(`\nDurable jobs: ${list.length} (.gnomon-jobs/)`);
      for (const j of list) {
        console.log(`  ${j.id}  ${j.status.padEnd(10)} ${j.alive ? "alive" : "idle "}  step ${String(j.step).padEnd(3)} ${j.goal.slice(0, 72)}`);
      }
      if (!list.length) console.log(`  Start one from a shell: gnomon jobs start "<goal>" --worktree --max-hours 4`);
      else console.log(`\n  Inspect: /jobs status <id> · Manage: gnomon jobs [logs|stop|resume] <id>`);
      return true;
    }

    case "/team": {
      const root = resolve(state.config.gnomonDir, "..");
      const sub = (parts[1] ?? "status").toLowerCase();
      if (sub === "post") {
        const title = parts.slice(2).join(" ").trim();
        if (!title) {
          console.log("\nUsage: /team post <task title>");
          return true;
        }
        const t = postTeamTask(root, "default", { title, author: state.currentRole || "gnomon" });
        console.log(`\nPosted team task ${t.id}: ${t.title}`);
        return true;
      }
      if (sub === "msg") {
        const body = parts.slice(2).join(" ").trim();
        if (!body) {
          console.log("\nUsage: /team msg <message>");
          return true;
        }
        postTeamMessage(root, "default", { from: state.currentRole || "gnomon", body });
        console.log(`\nPosted message to .gnomon-team/default/board.jsonl.`);
        return true;
      }
      const st = readTeamState(root, "default");
      const open = st.tasks.filter((t) => t.status !== "done");
      console.log(`\nTeam board (default): ${open.length} open / ${st.tasks.length} tasks · ${st.messages.length} messages`);
      for (const t of open.slice(0, 12)) {
        console.log(`  ${t.id}  ${t.status.padEnd(11)} ${t.assignee ? `@${t.assignee}`.padEnd(12) : "(unclaimed)".padEnd(12)} ${t.title}`);
      }
      for (const m of st.messages.slice(-3)) {
        console.log(`  [msg] ${m.from}: ${m.body.slice(0, 100)}`);
      }
      console.log(`\n  Post: /team post <title> · Message: /team msg <text> · MCP sync: gnomon mcp serve`);
      return true;
    }

    case "/recipe": {
      const recipes = listRecipes(state.config.gnomonDir);
      const sub = (parts[1] ?? "list").toLowerCase();
      if (sub === "show" && parts[2]) {
        const r = recipes.find((x) => x.name === parts[2]);
        if (!r) {
          console.log(`\nNo recipe "${parts[2]}" in .gnomon/recipes/. Run /recipe to list all.`);
          return true;
        }
        console.log(`\nRecipe: ${r.name}${r.description ? ` — ${r.description}` : ""}`);
        if (r.role) console.log(`  role: ${r.role}`);
        if (r.params.length) console.log(`  params: ${r.params.join(", ")}`);
        console.log(`  steps: ${r.steps.length} (${r.steps[0]?.slice(0, 160) ?? ""})`);
        return true;
      }
      console.log(`\nRecipes: ${recipes.length} (.gnomon/recipes/*.toml)`);
      for (const r of recipes) {
        console.log(`  ${r.name.padEnd(20)} ${r.description}`);
      }
      if (!recipes.length) console.log("  Add portable workflows in .gnomon/recipes/<name>.toml (or export from Gnomon Mobile).");
      return true;
    }

    case "/notify": {
      console.log(
        "\nNotifications & signed human-approval receipts (gnomon notify):\n" +
          "  Webhook secrets live in env / OS key store (never inside .gnomon/).\n" +
          "  Test dry-run: gnomon notify test --kind slack --url-env SLACK_WEBHOOK_URL --dry-run\n" +
          "  Kinds: slack | discord | telegram | generic"
      );
      return true;
    }

    case "/fleet": {
      const root = resolve(state.config.gnomonDir, "..");
      const snap = collectLocalNetworkSnapshot({ projectRoots: [root] });
      console.log("\n" + formatNetworkTable(snap));
      console.log("\n  Full host & multi-machine live watch: gnomon network --watch [--nodes https://rtx5090.ts.net]");
      return true;
    }

    case "/mcp": {
      const root = resolve(state.config.gnomonDir, "..");
      console.log(
        `\nUnified 8-tool Gnomon MCP server (stdio) for ${root}:\n` +
          `  Start server: gnomon mcp serve --dir "${root}"\n` +
          `  Tools: gnomon_team_status, gnomon_team_post, gnomon_team_claim, gnomon_team_update,\n` +
          `         gnomon_team_message, gnomon_handoff_export, gnomon_memory_list, gnomon_memory_read`
      );
      return true;
    }

    case "/proposals": {
      // Printed for the person; never added to the model's context. Deciding
      // is `gnomon proposals accept|reject`, at a terminal, outside the agent.
      const { proposals, problems } = listProposals(state.config, { status: "pending" });
      console.log(`\nProposals: ${proposals.length} pending (.gnomon-proposals/ and .gnomon/skills/proposed/)`);
      for (const p of proposals) {
        console.log(`  ${p.id}  ${p.kind.padEnd(8)} ${p.title}  (${proposalPaths(p).join(", ")})`);
      }
      for (const m of problems) console.log(`  (${m})`);
      if (proposals.length) console.log(`\n  Read one: gnomon proposals show <id>. Decide: gnomon proposals accept|reject <id>, at a terminal.`);
      return true;
    }

    case "/skills": {
      const active = loadSkills(state.config);
      const pending = loadProposedSkills(state.config);

      // Two empty lists and the word "surface" told a first-time reader
      // nothing. Say what a skill IS before listing however many there are.
      if (active.length === 0 && pending.length === 0) {
        console.log(
          `\nNo skills yet.\n\n` +
            `A skill is a note this repository keeps about itself — how it builds,\n` +
            `where things live, conventions worth not rediscovering. Matching skills\n` +
            `are added to the prompt automatically, so the agent starts each session\n` +
            `already knowing them.\n\n` +
            `To create one, ask the coordinator:\n` +
            `  /role coordinator\n` +
            `  Propose a skill recording how this project builds and tests.\n\n` +
            `You review the diff, then \`gnomon skill accept <id>\` makes it real.\n` +
            `Nothing an agent proposes takes effect until you accept it.`
        );
        return true;
      }

      const usage = readSkillUsage(state.config);
      console.log(`\nIn use — added to the prompt when they match:`);
      if (active.length === 0) console.log("  (none yet)");
      for (const sk of active) {
        console.log(`  ${sk.id} — ${sk.description ?? sk.name}`);
        console.log(
          `      applies: ${sk.match ? `when the turn matches /${sk.match}/` : "always"}` +
            `${sk.roles ? `, for ${sk.roles.join(", ")}` : ""}`
        );
        // "always" is the correct reading of a skill whose match never parsed,
        // and indistinguishable from one that meant it. Say which this is.
        if (sk.problem) console.log(paint(uiOf(state), "yellow", `      ⚠ ${sk.problem}`));
        for (const line of skillUsageLines(sk, state.exchanges, usage.get(sk.id))) console.log(line);
      }

      console.log(`\nProposed by an agent — not in use until you accept:`);
      if (pending.length === 0) console.log("  (none)");
      for (const sk of pending) {
        console.log(`  ${sk.id} — ${sk.description ?? sk.name}`);
        if (sk.problem) console.log(paint(uiOf(state), "yellow", `      ⚠ ${sk.problem}`));
        console.log(`      gnomon skill accept ${sk.id}   ·   gnomon skill reject ${sk.id}`);
      }
      if (pending.length > 0) {
        console.log(
          `\nAccepting moves it into the surface, which changes the surface hash\n` +
            `deliberately, and it loads from the next session.`
        );
      }
      return true;
    }

    case "/handoff": {
      const target = (parts[1] ?? "").trim();
      if (!target) {
        console.log("\nUsage: /handoff <adaptive|thorough|default|endpoint[:model]>");
        console.log("  adaptive           — enable adaptive verification (fast on clean edits, thorough on caveats/multi-file work)");
        console.log("  thorough           — enable thorough verification gates for this session");
        console.log("  default            — restore the surface's original verification/routing defaults");
        console.log("  <endpoint[:model]> — route the active role to an already-pinned endpoint (and optional model)");
        return true;
      }
      if (target === "adaptive") {
        const pol = (state.config.policy ?? {}) as Record<string, unknown>;
        const verify = { ...((pol.verify as Record<string, unknown>) ?? {}) };
        delete verify.require_change;
        verify.require_exec_after_last_write = true;
        verify.finish_gate = "adaptive";
        pol.verify = verify;
        state.config = { ...state.config, policy: pol as GnomonConfig["policy"] };
        state.notes = pushNote(
          state.notes ?? [],
          state.exchanges.length + 1,
          "[handoff] mode -> adaptive (require_exec_after_last_write, finish_gate=adaptive)",
          64
        );
        console.log("\nHandoff applied: adaptive verification gates active for this session.");
        return true;
      }
      if (target === "thorough") {
        const pol = (state.config.policy ?? {}) as Record<string, unknown>;
        const verify = { ...((pol.verify as Record<string, unknown>) ?? {}) };
        verify.require_change = true;
        verify.require_exec_after_last_write = true;
        verify.finish_gate = "v2";
        pol.verify = verify;
        state.config = { ...state.config, policy: pol as GnomonConfig["policy"] };
        state.notes = pushNote(
          state.notes ?? [],
          state.exchanges.length + 1,
          "[handoff] mode -> thorough (require_change, require_exec_after_last_write, finish_gate=v2)",
          64
        );
        console.log("\nHandoff applied: thorough verification gates active for this session.");
        return true;
      }
      if (target === "default") {
        const fresh = loadConfig(resolve(state.config.gnomonDir, ".."));
        const held = state.credentialPin ? holdCredentials(state.credentialPin, fresh).config : fresh;
        state.config = held;
        state.notes = pushNote(
          state.notes ?? [],
          state.exchanges.length + 1,
          "[handoff] mode -> default surface",
          64
        );
        console.log("\nHandoff applied: restored surface defaults for this session.");
        return true;
      }
      const colon = target.indexOf(":");
      const epName = colon >= 0 ? target.slice(0, colon) : target;
      const modelOverride = colon >= 0 ? target.slice(colon + 1).trim() : "";
      const pinnedEps = state.credentialPin?.endpoints;
      if (pinnedEps && !pinnedEps.has(epName) && epName !== "local") {
        console.log(`\nHandoff refused: endpoint "${epName}" was not pinned at session start. Restart gnomon to trust a new endpoint.`);
        return true;
      }
      const activeRole = state.currentRole ?? "implement";
      const curDef = state.config.roles?.[activeRole];
      if (!curDef) {
        console.log(`\nHandoff refused: unknown active role "${activeRole}".`);
        return true;
      }
      const nextRole = {
        ...curDef,
        endpoint: epName,
        ...(modelOverride ? { model: modelOverride } : {}),
      };
      state.config = {
        ...state.config,
        roles: { ...state.config.roles, [activeRole]: nextRole },
      };
      state.notes = pushNote(
        state.notes ?? [],
        state.exchanges.length + 1,
        `[handoff] ${activeRole} -> ${epName}${modelOverride ? ":" + modelOverride : ""}`,
        64
      );
      console.log(`\nHandoff applied: ${activeRole} now routes to ${epName}${modelOverride ? `:${modelOverride}` : ""}.`);
      return true;
    }

    case "/mode": {
      const routing = routingOf(state);
      const wanted = (parts[1] ?? "").trim();
      if (!wanted) {
        console.log(`\nMode: ${routing.mode}`);
        console.log("  manual  — the current role answers; a prefix routes one turn");
        console.log("  suggest — the rules propose a role and you confirm, per turn");
        console.log("  auto    — the rules pick, and say what they picked");
        console.log("\n  A trust dial: run suggest until the rules stop surprising you.");
        if (routing.rules.length > 0) {
          console.log("\nRules, in priority order:");
          for (const rule of routing.rules) {
            console.log(`  ${rule.role.padEnd(12)} ${rule.match}`);
          }
          console.log(`  ${routing.default.padEnd(12)} (default, when nothing matches)`);
        } else {
          console.log("\nNo [[routing.rules]] declared — auto would always use " +
            `"${routing.default}".`);
        }
        return true;
      }
      if (wanted !== "manual" && wanted !== "suggest" && wanted !== "auto") {
        console.log(`\nUnknown mode: "${wanted}". Use: manual | suggest | auto`);
        return true;
      }
      routing.mode = wanted as RoutingMode;
      console.log(`\nMode: ${routing.mode}`);
      console.log("Session only — edit [routing].mode in .gnomon/config.toml to make it stick.");
      return true;
    }

    case "/tools": {
      const set = buildToolSet(state.config, state.currentRole, state.mcp?.tools() ?? []);
      console.log(`\nTools available to "${state.currentRole}":`);
      for (const t of set.schemas) {
        console.log(`  ${t.function.name} — ${t.function.description}`);
      }
      if (set.schemas.length === 0) {
        console.log("  (none — this role cannot call tools)");
      }
      if (set.withheld.length > 0) {
        console.log(`\n  Withheld from this role: ${set.withheld.join(", ")}`);
      }
      if (set.disabled.length > 0) {
        console.log(`  Disabled in the surface: ${set.disabled.join(", ")}`);
      }
      if (set.unimplemented.length > 0) {
        console.log(`  Declared but unimplemented: ${set.unimplemented.join(", ")}`);
      }
      return true;
    }

    case "/endpoints": {
      // The probing form runs on the async path at the prompt; this one is
      // what a mid-turn /endpoints gets, and it is careful to claim only what
      // it actually checked.
      printEndpoints(describeEndpoints(state.config), uiOf(state), null, null, state.config.profile);
      return true;
    }

    case "/profiles":
      const profiles = listProfiles(state.config);
      console.log(`\nAvailable profiles: ${profiles.join(", ")}`);
      return true;

    case "/meta": {
      const ui = uiOf(state);
      const arg = parts.slice(1).join(" ").trim();
      if (!arg) {
        console.log(`\nMeta shown after each answer: ${ui.meta.join(", ") || "(none)"}`);
        console.log(`Style: ${ui.meta_style}`);
        console.log(`Available: ${META_FIELDS.join(", ")}`);
        console.log(`Set with: /meta turn,model,duration   ·   /meta all   ·   /meta none`);
        console.log(`Style with: /meta style compact | line`);
        return true;
      }
      if (arg === "all") {
        ui.meta = [...META_FIELDS];
      } else if (arg === "none") {
        ui.meta = [];
      } else if (arg.startsWith("style")) {
        const style = arg.slice("style".length).trim();
        if (style === "line" || style === "compact") {
          ui.meta_style = style;
        } else {
          console.log(`\nUnknown meta style: "${style}". Use: line | compact`);
          return true;
        }
      } else {
        const { fields, unknown } = parseMetaFields(arg.split(/[\s,]+/));
        if (unknown.length > 0) {
          console.log(`\nNot meta fields: ${unknown.join(", ")}`);
          console.log(`Available: ${META_FIELDS.join(", ")}`);
          return true;
        }
        ui.meta = fields;
      }
      console.log(`\nMeta: ${ui.meta.join(", ") || "(none)"} (${ui.meta_style})`);
      console.log(`Session only — edit [ui] in .gnomon/config.toml to make it stick.`);
      return true;
    }

    case "/network": {
      const wanted = (parts[1] ?? "").trim().toLowerCase();
      const declared = (state.config.policy as { sandbox?: { network?: boolean } } | undefined)
        ?.sandbox?.network;
      const current = state.network ?? declared ?? false;
      if (!wanted) {
        console.log(`\nNetwork: ${current ? "on" : "off"}${state.network !== undefined ? " (this session)" : " (from policy.toml)"}`);
        console.log("  on  — webfetch may retrieve URLs, and bash may run network clients.");
        console.log(
          "  off — webfetch refuses outright, and bash refuses curl, wget, nc, ssh and the"
        );
        console.log("        like, and one-liners that open a connection. (default)");
        console.log(
          "\n  A session grant: policy.toml is unchanged and the next session starts from it again."
        );
        console.log(
          "  Not process isolation — `off` is an intent filter over the command's words, and a"
        );
        console.log(
          "  script, build tool or package manager run through `bash` still reaches the network."
        );
        console.log('  [sandbox] exec = "docker" runs bash with no network at all.');
        return true;
      }
      if (wanted !== "on" && wanted !== "off") {
        console.log(`\nUnknown setting: "${wanted}". Use: on | off`);
        return true;
      }
      state.network = wanted === "on";
      console.log(
        `\nNetwork: ${wanted} — this session only; policy.toml still says ${declared ? "on" : "off"}.`
      );
      if (state.network) {
        // The caveat belongs where the grant is made, not only in the help
        // text: this is the moment the operator forms a belief about what they
        // just permitted.
        console.log(
          "  Note: this lifts webfetch's refusal and bash's network-client filter. With"
        );
        console.log(
          "  network off they were NOT process isolation: a package manager or a script"
        );
        console.log('  run through `bash` reached the network anyway. [sandbox] exec = "os" or "docker" is,');
        console.log("  and this grant lifts that too for the session.");
      }
      return true;
    }

    case "/sandbox": {
      const wanted = (parts[1] ?? "").trim().toLowerCase();
      const declared: SandboxLevel = resolveSandboxLevel(state.config);
      const current = state.sandbox ?? declared;
      if (!wanted) {
        console.log(`\nSandbox: ${current}${state.sandbox ? " (this session)" : " (from the surface)"}`);
        console.log("  strict   — the project root only, symlinks resolved.");
        console.log("  confined — the project root. (default)");
        console.log("  off      — anywhere the process can reach, including other repositories.");
        console.log(
          "\n  A session grant: policy.toml is unchanged and the next session starts from it again."
        );
        console.log("  `off` is what you want to audit or borrow from a repo outside this one.");
        return true;
      }
      if (!["off", "confined", "strict"].includes(wanted)) {
        console.log(`\nUnknown level: "${wanted}". Use: off | confined | strict`);
        return true;
      }
      state.sandbox = wanted as SandboxLevel;
      console.log(
        `\nSandbox: ${wanted} — this session only; policy.toml still says ${declared}.`
      );
      if (state.sandbox === "off") {
        console.log(
          "  Tools may now read and write anywhere this process can reach, including"
        );
        console.log("  other repositories. Every path still lands in the audit trail.");
      }
      return true;
    }

    case "/allow": {
      const wanted = (parts[1] ?? "").trim();
      const current = state.allow ?? "strict";
      if (!wanted) {
        console.log(`\nAllow: ${current} — may the agent edit its own .gnomon/ surface this session?`);
        console.log("  strict — no. The surface stays a human act; the agent names the edit for you. (default)");
        console.log("  custom — yes, but every surface write is approved, one at a time.");
        console.log("  all    — yes, standing consent. Each write still announces the hash move.");
        console.log("\n  A consent dial. Surface edits stay auditable — the hash moves loudly whatever the setting.");
        return true;
      }
      if (wanted !== "strict" && wanted !== "custom" && wanted !== "all") {
        console.log(`\nUnknown level: "${wanted}". Use: strict | custom | all`);
        return true;
      }
      state.allow = wanted as SurfaceConsent;
      const note =
        state.allow === "all"
          ? " — the agent may now write .gnomon/ itself; every write announces the hash move."
          : state.allow === "custom"
            ? " — the agent may write .gnomon/, and you approve each surface edit."
            : " — the surface is human-only again.";
      console.log(`\nAllow: ${state.allow}${note}`);
      return true;
    }

    case "/theme": {
      const ui = uiOf(state);
      const wanted = (parts[1] ?? "").trim();

      if (!wanted) {
        console.log(`\nTheme: ${ui.theme}\n`);
        for (const t of Object.values(THEMES)) {
          const mark = t.name === ui.theme ? "←" : " ";
          // Render each name in its own palette, so the list is the preview.
          const sample = paint({ ...ui, theme: t.name }, "gray", "secondary text");
          const accent = paint({ ...ui, theme: t.name }, "cyan", "accent");
          const warn = paint({ ...ui, theme: t.name }, "yellow", "attention");
          console.log(`  ${t.name.padEnd(14)} ${sample}  ${accent}  ${warn}  ${mark}`);
          console.log(`  ${" ".repeat(14)} ${t.description}`);
          if (ui.boxed) console.log(`  ${" ".repeat(14)} ${swatch(boxCtx({ ...ui, theme: t.name }))}`);
        }
        console.log(`\nSet with: /theme <name>`);
        return true;
      }

      if (!THEMES[wanted]) {
        console.log(
          `\nUnknown theme: "${wanted}". Available: ${Object.keys(THEMES).join(", ")}`
        );
        return true;
      }

      ui.theme = wanted;
      applyTerminalTheme(ui);
      if (ui.boxed) console.log(`\n${swatch(boxCtx(ui))}`);
      console.log(`\nTheme: ${wanted} — ${THEMES[wanted].description}`);
      console.log(paint(ui, "gray", "  secondary text looks like this"));
      console.log(
        "Session only — edit [ui].theme in .gnomon/config.toml to make it stick."
      );
      return true;
    }

    case "/think": {
      const ui = uiOf(state);
      const mode = (parts[1] ?? "").trim();
      if (!mode) {
        console.log(`\nChain-of-thought: ${ui.think}`);
        console.log(`  hide      — drop reasoning entirely`);
        console.log(`  collapse  — first 3 lines, one row each, cut at a word (compact; default)`);
        console.log(`  wrap      — first 3 lines written out whole, word-wrapped (max 12 rows)`);
        console.log(`  show      — everything, word-wrapped`);
        console.log(`/expand think reprints the last turn's reasoning in full.`);
        return true;
      }
      if (!(THINK_MODES as string[]).includes(mode)) {
        console.log(`\nUnknown mode: "${mode}". Use: ${THINK_MODES.join(" | ")}`);
        return true;
      }
      ui.think = mode as ThinkMode;
      console.log(`\nChain-of-thought: ${ui.think}`);
      console.log(`Session only — edit [ui].think in .gnomon/config.toml to make it stick.`);
      return true;
    }

    case "/cot": {
      const ui = uiOf(state);
      const mode = (parts[1] ?? "").trim();
      if (!mode) {
        console.log(`\nLive trace: ${ui.cot}`);
        console.log(`  off    — nothing until the final answer`);
        console.log(`  brief  — one line per step: the call and its result`);
        console.log(`  tools  — tool calls and results, no reasoning`);
        console.log(`  think  — reasoning and prose only, no tool lines`);
        console.log(`  work   — as full, but a run of steps that succeeded and changed`);
        console.log(`           nothing folds into one line. /expand lists the last one.`);
        console.log(`  full   — reasoning + prose + every tool call/result, never folded`);
        console.log(`(reasoning is shown at /think's level: collapse = one line, show = all, hide = none)`);
        return true;
      }
      if (!COT_MODES.includes(mode as (typeof COT_MODES)[number])) {
        console.log(`\nUnknown mode: "${mode}". Use: ${COT_MODES.join(" | ")}`);
        return true;
      }
      ui.cot = mode as (typeof COT_MODES)[number];
      console.log(`\nLive trace: ${ui.cot}`);
      console.log(`Session only — edit [ui].cot in .gnomon/config.toml to make it stick.`);
      return true;
    }

    case "/expand": {
      const ui = uiOf(state);
      if ((parts[1] ?? "").trim() === "think") {
        const blocks = state.lastThink ?? [];
        if (blocks.length === 0) {
          console.log(`\nNo reasoning or prose from the last turn to expand.`);
          return true;
        }
        const columns = terminalWidth();
        console.log(`\n${blocks.length} block(s) from the last turn, in full:`);
        for (const b of blocks) {
          traceLines(b.text, "show", columns).forEach((line, i) =>
            console.log(
              b.kind === "reasoning"
                ? paint(ui, "gray", `  ${i === 0 ? glyphsOf(ui).think : " "} ${line}`)
                : i === 0
                  ? `  ${paint(ui, "bold", "●")} ${line}`
                  : `    ${line}`
            )
          );
        }
        return true;
      }
      const steps = state.lastFold ?? [];
      if (steps.length === 0) {
        console.log(`\nNothing folded yet this session.`);
        console.log(
          `A run of steps folds only when every one of them succeeded and ` +
            `changed nothing.`
        );
        return true;
      }
      console.log(`\n${steps.length} step(s) in the last folded run:`);
      for (const st of steps) {
        console.log(stepCallRow(ui, st.tool, st.describe));
        console.log(stepResultRow(ui, st));
      }
      // The scrollback is a convenience; the trail is the record. Said here
      // because this is the moment someone is looking for what happened.
      console.log(
        paint(
          ui,
          "gray",
          `\nThis is display only — every call, its arguments and its result are ` +
            `in the audit trail (\`gnomon audit show\`), folded or not.`
        )
      );
      return true;
    }

    case "/todo": {
      const todos = state.todos ?? [];
      if (todos.length === 0) {
        console.log(
          "\nNo checklist. The agent writes one with the `todo` tool when a " +
            "task has enough steps to be worth tracking."
        );
        return true;
      }
      const done = todos.filter((t) => t.status === "completed").length;
      console.log(`\nChecklist — ${done}/${todos.length} done`);
      for (const t of todos) {
        const mark =
          t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[>]" : "[ ]";
        const colour =
          t.status === "completed" ? "gray" : t.status === "in_progress" ? "cyan" : "white";
        console.log(paint(uiOf(state), colour as never, `  ${mark} ${t.content}`));
      }
      console.log(
        paint(
          uiOf(state),
          "gray",
          "\n  It is saved with the session, so --continue picks it back up."
        )
      );
      return true;
    }

    case "/context": {
      const ctx = resolveContext(state.config, currentTarget(state));
      const built = buildMessages(state, state.config.system.content ?? "", "", currentTarget(state));
      console.log(`\nContext policy (from .gnomon/config.toml):`);
      console.log(`  policy             ${ctx.policy}`);
      console.log(`  retain_after       ${ctx.retain_after} tok`);
      console.log(`  max_context_tokens ${ctx.max_context_tokens} tok`);
      console.log(`  compaction         ${ctx.compaction}`);
      console.log(`\nCurrent window:`);
      console.log(`  turns recorded     ${state.exchanges.length}`);
      console.log(`  turns carried      ${built.included}`);
      console.log(`  turns dropped      ${built.dropped}`);
      console.log(
        `  estimated tokens   ~${built.tokens} / ${ctx.max_context_tokens}` +
          `  (${ctx.reserve_output} reserved for the reply)`
      );
      const endpointWin = currentTarget(state)?.contextTokens;
      if (endpointWin && endpointWin !== ctx.max_context_tokens) {
        console.log(`  endpoint window    ${endpointWin} tok (policy budget differs)`);
      }
      const folded = state.exchanges.filter((e) => e.folded).length;
      if (folded > 0 || state.summary) {
        console.log(`  turns folded       ${folded} (in the summary)`);
        console.log(`  summary size       ~${estimateTokens(state.summary ?? "")} tok`);
      }
      if (ctx.compaction === "summary" || ctx.policy === "summary") {
        console.log(`  summary_role       ${ctx.summary_role}`);
      }
      if (built.notice) console.log(`  notice             ${built.notice}`);
      return true;
    }

    case "/new":
    case "/reset": {
      // Clearing history but keeping the session id meant the next turn's
      // snapshot overwrote the record of everything before it. Starting a new
      // session leaves the old one on disk, resumable.
      const n = state.exchanges.length;
      const previous = state.sessionId;
      // Rotate before clearing. newSession() persists the current state first,
      // so clearing beforehand wrote an empty snapshot over the very session
      // this is meant to leave intact.
      state.newSession?.();
      state.exchanges.length = 0;
      state.summary = undefined;
      console.log(
        `\nNew session${previous && n > 0 ? `; the previous one keeps its ${n} turn(s)` : ""}.`
      );
      if (previous && n > 0) {
        console.log(`  resume it later:  gnomon prompt --resume ${previous}`);
      }
      console.log(`  now:              ${sessionIdOf(state)}`);
      return true;
    }

    case "/explain":
    case "/reflect": {
      const topic = (parts[1] ?? "").trim().toLowerCase();
      if (!topic) {
        console.log("\nWhat would you like explained?\n");
        for (const t of explainTopics()) {
          console.log(`  /explain ${t.topic.padEnd(10)} ${t.summary}`);
        }
        console.log(
          "\nEach one says what the feature is, how THIS repository has it set,\n" +
            "and what to do with it."
        );
        return true;
      }

      const found = explain(state.config, state.currentRole, topic);
      if (!found) {
        console.log(
          `\nNothing to explain for "${topic}". Try: ${topicNames().join(", ")}`
        );
        return true;
      }

      const ui = uiOf(state);
      console.log(`\n${paint(ui, "bold", found.topic)} — ${found.summary}\n`);
      for (const line of found.what) console.log(line ? `  ${line}` : "");
      console.log(`\n${paint(ui, "cyan", "In this repository")}`);
      for (const line of found.here) console.log(`  ${line}`);
      console.log(`\n${paint(ui, "cyan", "What to do with it")}`);
      for (const line of found.next) console.log(line ? `  ${line}` : "");
      return true;
    }

    case "/manifest": {
      // This printed "Use: gnomon surface manifest" — a pointer to another
      // command, with no hint what a manifest is or why anyone would want one.
      const m = explain(state.config, state.currentRole, "manifest")!;
      const ui = uiOf(state);
      console.log(`\n${paint(ui, "bold", "manifest")} — ${m.summary}\n`);
      for (const line of m.what) console.log(line ? `  ${line}` : "");
      console.log(`\n${paint(ui, "cyan", "In this repository")}`);
      for (const line of m.here) console.log(`  ${line}`);
      console.log(`\n${paint(ui, "cyan", "What to do with it")}`);
      for (const line of m.next) console.log(line ? `  ${line}` : "");
      return true;
    }

    case "/status": {
      const ui = uiOf(state);
      console.log("\nStatus\n");
      for (const [k, v] of startupFacts(state)) console.log(`  ${k.padEnd(10)} ${v}`);
      const fold = state.startup;
      if (fold) {
        if (fold.details.length > 0) {
          console.log("\nDetails");
          for (const l of fold.details) console.log(l);
        }
        if (fold.notes.length > 0) {
          console.log("\nNotices");
          for (const l of fold.notes) console.log(l);
        }
      } else {
        console.log(paint(ui, "gray", "\n  This screen printed its launch details in full when gnomon started."));
      }
      return true;
    }

    case "/help": {
      console.log("\nCommands  (press Tab after \"/\" to complete)\n");
      const width = Math.max(
        ...COMMANDS.map((c) => `${c.name} ${c.arg ?? ""}`.trimEnd().length)
      );
      for (const c of COMMANDS) {
        const label = `${c.name}${c.arg ? ` ${c.arg}` : ""}`;
        console.log(`  ${label.padEnd(width)}  — ${c.help}`);
      }
      console.log(`

Input is automatically routed to a role based on prefix:
  /plan "..."      → plan role
  /implement "..." → implement role
  /critique "..."  → critique role
  /smol "..."      → smol role
  "..."            → current role (default: implement)

A role prefix applies to that one turn only; /role switches for good.

/meta and /think change this session only. Defaults live in
[ui] in .gnomon/config.toml, so every checkout renders the same.
`);
      return true;
    }

    case "/clear":
      process.stdout.write("\x1Bc");
      return true;

    default:
      return false;
  }
}

/**
 * Run the interactive prompt loop.
 *
 * Reads user input from stdin, infers role, calls model API,
 * displays results.
 */
/**
 * Which role a turn runs as: a `/role ` prefix, else the surface's routing.
 *
 * Shared by the terminal loop and `gnomon acp`, so the editor and the terminal
 * cannot route the same input differently -- the "fact plumbed into one entry
 * point and not the other" bug this file has already had three times (MCP
 * servers, the surface audit, context counters). `suggest` is how a `suggest`
 * routing mode asks; undefined means nobody can be asked, and the turn stays on
 * its role and says what it would have proposed.
 */
export interface TurnRoleChoice {
  role: string;
  /** The input with any role prefix removed */
  input: string;
  /** True when a `/role ` prefix chose the role */
  prefixed: boolean;
}

export async function chooseTurnRole(
  state: PromptState,
  input: string,
  opts: {
    log: (line: string) => void;
    suggest?: (from: string, to: string, why: string) => Promise<"once" | "always" | "no">;
  }
): Promise<TurnRoleChoice> {
  const config = state.config;
  // A role prefix routes THIS turn only. It used to overwrite
  // state.currentRole, so one `/smol ...` silently pinned every later
  // turn to smol with no way back — use /role to switch for real.
  let role = state.currentRole;
  let cleanedInput = input;
  let prefixed = false;

  for (const candidate of listRoles(config)) {
    const prefix = `/${candidate} `;
    if (input.startsWith(prefix)) {
      role = candidate;
      cleanedInput = input.slice(prefix.length);
      prefixed = true;
      break;
    }
  }

  const uiEarly = uiOf(state);
  const routing = routingOf(state);

  // The surface's rules choose in auto, propose in suggest. An explicit
  // prefix always wins in either: asking for a role and being overruled
  // would be worse than not having the mode at all.
  if (routing.mode !== "manual" && !prefixed) {
    const decision = routeInput(config, cleanedInput, routing);
    if (decision.problem) {
      opts.log(
        paint(uiEarly, "yellow", `  [routing] ${decision.problem}`)
      );
    }

    const why = decision.rule
      ? decision.rule.why ?? decision.rule.match
      : "no rule matched — the default";

    if (decision.role !== role) {
      if (routing.mode === "auto") {
        opts.log(
          paint(uiEarly, "cyan", `  ⇢ auto: ${role} → ${decision.role}`) +
            paint(uiEarly, "gray", `  (${why})`)
        );
        role = decision.role;
      } else {
        // suggest: ask. A non-TTY has nobody to ask, so it keeps the
        // current role and says what it would have proposed — a scripted
        // run must not depend on an answer nobody can give.
        if (!opts.suggest) {
          opts.log(
            paint(
              uiEarly,
              "gray",
              `  ⇢ would suggest ${decision.role} (${why}) — not interactive, staying on ${role}`
            )
          );
        } else {
          const accepted = await opts.suggest(role, decision.role, why);
          if (accepted === "once") {
            role = decision.role;
          } else if (accepted === "always") {
            role = decision.role;
            state.currentRole = decision.role;
            opts.log(
              paint(uiEarly, "gray", `  session role is now ${decision.role}`)
            );
          }
        }
      }
    }
  }


  return { role, input: cleanedInput, prefixed };
}

/** What one recorded turn needs from whichever front end is running it. */
export interface SessionTurnDeps {
  approve: Approver;
  /** Whether a standing approval covers gated calls right now */
  standingApproval: () => boolean;
  /** Aborted to cancel the turn: Esc in the terminal, `session/cancel` over ACP */
  signal: AbortSignal;
  audit: TurnAudit;
  /** The surface hash the session started under, stamped on the turn record */
  surfaceHash: string;
  shadow?: ShadowRecorder;
  /** Save the session snapshot */
  persist: () => void;
  /** Lines printed before and after the model runs (skills, context, cancel) */
  log: (line: string) => void;
  /** The turn's progress line; stopped when the turn ends */
  progress: Progress;
  /** Lines printed while the turn runs. Defaults to `progress.print`. */
  print?: (line: string) => void;
  /** Structured tool and text events, for a front end that is not a terminal */
  events?: TurnEvents;
  /**
   * Applied to the surface reloaded after a turn moved `.gnomon/`: the front
   * end's workspace-trust decision (trust.ts), so a turn cannot widen what
   * the session runs under by rewriting its own surface. Identity when absent.
   */
  reconfigure?: (fresh: GnomonConfig) => GnomonConfig;
  /**
   * The session's live record (live_record.ts): each turn is opened on it,
   * kept current as it runs, and closed final after its `turn` audit record.
   * The terminal loop passes one; without it nothing is written.
   */
  live?: LiveRecord;
}

/** One turn as it was run and recorded. */
export interface SessionTurn {
  turn: TurnResult;
  exchange: PromptExchange;
  systemPrompt: string;
  route: ReturnType<typeof routeRole>;
  ui: ResolvedUi;
}

/**
 * Run one turn of a session and record it: skills, context window, the
 * declared [chain], the decision-model shadow, the tool loop, a surface reload
 * when `.gnomon/` moved, the exchange, the snapshot and the `turn` audit record.
 *
 * This is the body of the terminal loop's turn, lifted out unchanged so that
 * `gnomon acp` runs the same code rather than a copy of it. A copy is how a
 * surface has, three times already, behaved differently depending on the entry
 * point. What stays in each front end is only how it asks and how it prints.
 */
export async function runSessionTurn(
  state: PromptState,
  role: string,
  cleanedInput: string,
  prefixed: boolean,
  deps: SessionTurnDeps
): Promise<SessionTurn> {
  const config = state.config;
  // Settled here as well as in the turn, so the route this record falls back on
  // carries the window an "auto" endpoint resolved to. Cached: asked once.
  const route = await settleContextWindows(config, routeRole(config, role), {
    ui: uiOf(state),
    say: deps.log,
    warn: deps.log,
    audit: deps.audit,
    estimate: () =>
      estimateTokens(cleanedInput) +
      estimateTokens(state.summary ?? "") +
      state.exchanges.reduce((n, e) => n + exchangeCost(e), 0) +
      TOOL_SCHEMA_ALLOWANCE,
  });

  const ui = uiOf(state);
  const print = deps.print ?? ((line: string) => deps.progress.print(line));

  // Skills that apply to this role and input join the system prompt.
  // Selection is by declared pattern, not model judgement, so the same
  // input loads the same skills on every machine.
  const active = selectSkills(loadSkills(config), role, cleanedInput);
  const skillsLine = ui.cot === "off" ? null : skillsRowFor(ui, config, role, cleanedInput);
  if (skillsLine) deps.log(skillsLine);
  const systemPrompt = buildSystemPrompt(state, role, cleanedInput);

  // Build the window from prior turns before calling.
  const built = buildMessages(state, systemPrompt, cleanedInput, route.target);
  if (built.notice) {
    deps.log(paint(ui, "yellow", `  [context] ${built.notice}`));
  }
  if (built.dropped > 0) {
    deps.log(
      paint(
        ui,
        "gray",
        `  [context] ${built.dropped} earlier turn(s) did not fit the window`
      )
    );
  }

  // Run the turn: model, tools, approvals, until it answers in prose.
  const progress = deps.progress;
  const carried =
    built.included > 0 ? ` · ${built.included} turn(s) of context` : "";
  progress.start(
    state.exchanges.length === 0
      ? `${route.model} — loading model${carried}`
      : `${route.model}${carried}`
  );

  const start = Date.now();
  // This turn's record on disk while it runs (live_record.ts); closed final
  // after the `turn` audit record below.
  deps.live?.open({
    turn: state.exchanges.length + 1,
    surface_hash: deps.surfaceHash,
    harness: harnessBuild(),
    role,
    model: route.model,
    endpoint: route.target.endpoint,
    input: cleanedInput,
    skills: active.map((sk) => sk.id),
  });
  // A declared chain shapes the turn here exactly as it does in
  // `gnomon task`. It was wired into runTask only, so a surface declaring
  // [chain] got three stages from `gnomon task` and one role from
  // `gnomon prompt` -- the same surface, the same hash, different behaviour
  // depending on the entry point. That is precisely the bug fixed for MCP
  // one release earlier, and it belongs to the entry point that an operator
  // actually spends their day in.
  //
  // An explicit /role prefix has already set `state.currentRole` for this
  // turn, and it wins here too: asking for one role and silently getting
  // three would be worse than having no chain. So does a /role SWITCH --
  // see chainForTurn.
  const turnChain = chainForTurn(config, role, routingOf(state).default, prefixed);
  // What a decision model would have routed this prompt to, beside what ran.
  const shadow = deps.shadow;
  const shadowLabel = `t${state.exchanges.length + 1}`;
  shadow?.role(
    shadowTurnInfo(sessionIdOf(state), shadowLabel, role, route, start),
    cleanedInput,
    turnChain.length >= 2 ? `chain:${turnChain.join(">")}` : role
  );
  let turn: TurnResult;
  try {
    if (turnChain.length >= 2) {
      let carriedAnswer = "";
      let last: TurnResult | null = null;
      for (let i = 0; i < turnChain.length; i++) {
        const stageRole = turnChain[i];
        const stageRoute = routeRole(config, stageRole);
        const stageInput = carriedAnswer
          ? chainStageInput(cleanedInput, turnChain[i - 1]!, carriedAnswer)
          : cleanedInput;
        // The stage sees the conversation so far plus its own instruction;
        // it does NOT see the previous stage's tool calls, only what that
        // stage reported. Same contract as runTask and the `task` tool.
        const stageState: PromptState = { ...state, currentRole: stageRole };
        const stageBuilt = buildMessages(
          stageState,
          buildSystemPrompt(stageState, stageRole, stageInput),
          stageInput,
          stageRoute.target
        );
        print(
          paint(ui, "gray", `  [chain] stage ${i + 1}/${turnChain.length} — ${stageRole}`)
        );
        {
          const loaded = ui.cot === "off" ? null : skillsRowFor(ui, config, stageRole, stageInput);
          if (loaded) print(loaded);
        }
        const stageInfo = shadowTurnInfo(
          sessionIdOf(state), `${shadowLabel}.s${i + 1}`, stageRole, stageRoute
        );
        const r = await runAgenticTurn(
          stageState,
          stageRole,
          stageRoute,
          stageBuilt.messages,
          {
            approve: deps.approve,
            progress,
            ui,
            say: print,
            events: deps.events,
            signal: deps.signal,
            audit: deps.audit,
            standingApproval: deps.standingApproval,
            shadow: shadow?.turn(stageInfo, "asked"),
            live: deps.live,
          }
        );
        shadow?.turnEnd(stageInfo, shadowOutcome(r, stageInfo.t0));
        // A shallow copy: the snapshot stage 1 took is the session's.
        if (stageState.bootstrap) state.bootstrap = stageState.bootstrap;
        deps.audit.write("chain_stage", {
          stage: i + 1,
          of: turnChain.length,
          role: stageRole,
          bucket: mapBucket(r.code),
          code: r.code,
          stop_reason: r.stop_reason,
          tool_steps: r.toolSteps,
        });
        writeSkillUse(deps.audit, state.exchanges.length + 1, stageRole, r.counters.skills);
        last = r;
        carriedAnswer = r.content;
        // A dead endpoint is not an answer to hand onward, and Esc must
        // stop the whole chain rather than only the stage in flight.
        if (r.code === 10 || r.code === 12 || r.code === 13) break;
        if (deps.signal.aborted) break;
        const stop = chainStop(resolveChainGate(config), r);
        if (stop) {
          print(
            paint(ui, "yellow",
              `  [chain] stopped after stage ${i + 1}/${turnChain.length} (${stageRole}) — ${stop}`)
          );
          deps.audit.write("chain_stage", {
            stage: i + 1,
            of: turnChain.length,
            role: stageRole,
            stopped_by: stop,
            gate: resolveChainGate(config),
          });
          break;
        }
      }
      turn = last!;
    } else {
      const turnInfo = shadowTurnInfo(sessionIdOf(state), shadowLabel, role, route, start);
      turn = await runAgenticTurn(state, role, route, built.messages, {
        approve: deps.approve,
        progress,
        ui,
        // Through the spinner, which clears its frame first and redraws
        // after. console.log wrote straight onto the live row, so a turn
        // that explained itself opened with the spinner spliced into the
        // text.
        say: print,
        events: deps.events,
        signal: deps.signal,
        audit: deps.audit,
        standingApproval: deps.standingApproval,
        shadow: shadow?.turn(turnInfo, "asked"),
        live: deps.live,
      });
      shadow?.turnEnd(turnInfo, shadowOutcome(turn, turnInfo.t0));
    }
  } finally {
    progress.stop();
  }

  // What the turn actually did to the tree, measured. Printed rather than
  // left in the record, because the failure this catches is a turn that
  // SAYS "31 insertions" over a 2,492-line diff and is believed — an
  // external review of a real audit run found three errors of exactly that
  // shape and none in the code analysis itself.
  // Citations are checked inside the turn (see runAgenticTurn), so the
  // one-shot `gnomon task --json` record carries them too -- that is the
  // scripted path, and a record is exactly where a measured fact belongs.
  // This only renders them.
  const cites = turn.counters.citations;
  if (cites && cites.broken > 0) {
    print(
      paint(ui, "yellow",
        `  [cites] ${cites.broken} of ${cites.checked} citation(s) in that answer do not land — ` +
        `re-read before trusting them`)
    );
  } else if (cites && cites.checked > 0) {
    print(paint(ui, "gray", `  [cites] ${cites.ok}/${cites.checked} citation(s) check out`));
  }

  const td = turn.counters.tree_delta;
  if (td && !td.unavailable && td.files > 0) {
    print(
      paint(ui, "gray",
        `  [tree] ${td.files} file(s), +${td.insertions} −${td.deletions} (measured, git)`)
    );
    if (td.crlf_only > 0) {
      print(
        paint(ui, "yellow",
          `  [tree] ${td.crlf_only} of those changed ONLY line endings — that is churn, not work. ` +
          `A .gitattributes with * text=auto is the one-file fix.`)
      );
    }
  }

  // The surface moved during that turn — reload, so the session actually
  // runs under the rules it just wrote.
  //
  // Until now nothing did. The write tool printed "the next turn runs under
  // the new rules" and the session went on using the config it loaded at
  // startup: a user changed the plan role's model, watched that line, then
  // saw /role report the old model, three times, across two sessions.
  // `/models` already reloads after writing roles.toml, so the capability
  // existed and only this path did not use it.
  //
  // Said out loud, with both hashes. A surface that changes silently is the
  // thing this harness exists to prevent, and that applies to a change the
  // harness itself made.
  if (turn.surface_changed && turn.surface_changed.length > 0) {
    for (const d of turn.surface_changed) {
      print(
        paint(ui, "yellow", `  surface moved: ${d.notice}`)
      );
    }
    try {
      // Under the same --profile the session started with (see reloadConfig),
      // and through the front end's trust decision.
      const pin = (state.credentialPin ??= pinCredentials(state.config));
      const settled = (deps.reconfigure ?? ((fresh: GnomonConfig) => fresh))(reloadConfig(state.config));
      // Key routing is held to the session's start (credential_pin.ts).
      const { config: reloaded, held } = holdCredentials(pin, settled);
      state.config = reloaded;
      const heldLine = heldNotice(held);
      if (heldLine) print(paint(ui, "yellow", `  ${heldLine}`));
      // A loosened sandbox is not applied (sandbox_pin.ts). Said, not hidden.
      const kept = state.sandboxPin ? describeLoosening(state.sandboxPin, reloaded) : [];
      if (kept.length > 0) print(paint(ui, "yellow", `  ${sandboxKeptNotice(kept)}`));
      const short = recomputeManifest(reloaded.gnomonDir).surface_hash.slice(0, 16);
      print(
        paint(ui, "green", `  ✓ surface reloaded — now ${short}… · this session runs under it from the next turn`)
      );
      // Roles, models and endpoints all come from the surface, so say what
      // the current role resolves to NOW. That is the line the user was
      // looking for and did not get.
      const rt = routeRole(reloaded, state.currentRole);
      print(
        paint(ui, "gray", `    ${state.currentRole} → ${rt.target.model} @${rt.target.endpoint ?? "local"}`)
      );
    } catch (err) {
      print(
        paint(ui, "red",
          `  ✗ the surface moved but could not be reloaded: ` +
          `${err instanceof Error ? err.message : String(err)}\n` +
          `    This session is still running the previous surface. Restart to pick it up.`)
      );
    }
  }
  const duration = Date.now() - start;

  if (turn.content === CANCELLED) {
    deps.log(paint(ui, "yellow", "  ⚠ cancelled"));
  }

  const exchange: PromptExchange = {
    turn: state.exchanges.length + 1,
    role,
    input: cleanedInput,
    output: turn.content,
    model: turn.model,
    code: turn.code,
    bucket: mapBucket(turn.code),
    duration_ms: duration,
    context_turns: built.included,
    context_dropped: built.dropped,
    context_tokens: built.tokens,
    tool_steps: turn.toolSteps,
    tool_log: turn.toolLog,
    usage: turn.usage,
    stop_reason: turn.stop_reason,
    stop_detail: turn.stop_detail,
    counters: turn.counters,
    ...(turn.reasoning ? { reasoning: turn.reasoning } : {}),
  };

  state.exchanges.push(exchange);
  deps.persist();
  deps.audit.write("turn", {
    turn: exchange.turn,
    role,
    model: exchange.model,
    endpoint: turn.endpoint ?? route.target.endpoint,
    // The NAME alone cannot answer "where did this actually go?".
    // GNOMON_MODEL_URL replaces the declared url at resolve time, so two
    // runs with the same surface hash and the same endpoint name can reach
    // different servers, and nothing in the trail distinguishes them. The
    // loop announces the override on the console; a console line is not a
    // record. DESIGN.md's claim is "if behaviour changed, the hash changed"
    // -- this is the one path where behaviour changes and it does not, so
    // the resolved destination has to be written down instead.
    endpoint_url: turn.endpoint_url ?? route.target.url,
    endpoint_overridden: process.env.GNOMON_MODEL_URL ? true : undefined,
    wire: turn.wire ?? wireOf(route.target),
    bucket: exchange.bucket,
    code: exchange.code,
    duration_ms: duration,
    tool_steps: exchange.tool_steps,
    tool_log: exchange.tool_log,
    skills: active.map((sk) => sk.id),
    context_turns: built.included,
    context_dropped: built.dropped,
    context_tokens: built.tokens,
    // What the turn actually SPENT, as the backend reported it — distinct
    // from context_tokens, which is this harness's own estimate of the
    // window it sent. Without it the audit trail can say what a run did but
    // not what it cost, and a token-efficiency claim has to be taken on
    // trust. Undefined when the backend reports no usage, because a
    // confident 0 is worse than a blank.
    usage: exchange.usage,
    // The turn's own window, budget and trims, and what came back per
    // request; the requests themselves are counters.model_calls. Not kept on
    // the exchange: the saved session has no reader for it.
    ...contextFields(exchange.counters),
    ...(turn.modelCalls ? { model_calls: turn.modelCalls } : {}),
    stop_reason: exchange.stop_reason,
    stop_detail: exchange.stop_detail,
    counters: exchange.counters,
    // The declared shadow's coverage for the session so far, as it stood when
    // this turn was recorded: answers still in flight are `pending`, and
    // `session_end` carries the final count. Absent without a [shadow].
    shadow: deps.shadow?.coverage(),
    ...(turn.escalation ? { escalation: turn.escalation } : {}),
    surface_hash: deps.surfaceHash,
    input: deps.audit.text(cleanedInput),
    output: deps.audit.text(turn.content),
  });
  if (turnChain.length < 2) writeSkillUse(deps.audit, exchange.turn, role, turn.counters.skills);
  // The turn's live record, final, in the shape `gnomon task --json` prints.
  deps.live?.close(
    {
      surface_hash: deps.surfaceHash,
      harness: harnessBuild(),
      role,
      model: turn.model,
      endpoint: turn.endpoint ?? route.target.endpoint,
      input: cleanedInput,
      output: turn.content,
      code: turn.code,
      bucket: exchange.bucket,
      tool_steps: turn.toolSteps,
      tool_log: turn.toolLog,
      skills: active.map((sk) => sk.id),
      stop_reason: turn.stop_reason,
      ...(turn.stop_detail ? { stop_detail: turn.stop_detail } : {}),
      counters: turn.counters,
      volatile: {
        duration_ms: duration,
        ...(turn.usage?.input !== undefined ? { tokens_in: turn.usage.input } : {}),
        ...(turn.usage?.output !== undefined ? { tokens_out: turn.usage.output } : {}),
        ...(turn.usage?.ms !== undefined ? { model_ms: turn.usage.ms } : {}),
        ...(turn.usage?.requests !== undefined ? { requests: turn.usage.requests } : {}),
      },
    },
    { endpoint_url: turn.endpoint_url ?? route.target.url, wire: turn.wire ?? wireOf(route.target) }
  );

  return { turn, exchange, systemPrompt, route, ui };
}

export interface PromptLoopOptions {
  /** Resume a saved session: an id, or true for the most recent */
  resume?: string | true;
  /**
   * Where the loop reads and writes. Defaults to the real stdio, which is the
   * only thing it ever used.
   *
   * A seam, not a feature. This function is 1,286 lines and was measured at 0%
   * coverage -- the least-tested code in the project and, by the project's own
   * post-mortems, where most defects have been found. It had no way in: it read
   * `process.stdin` directly, so nothing could drive it without a terminal. The
   * interactive [chain] wiring landed inside this untested range, which is
   * exactly the combination that produces a defect nobody sees.
   *
   * TTY-only behaviour stays guarded by `isTTY` and simply does not run when a
   * plain stream is supplied, so a test exercises the loop's decisions rather
   * than its terminal handling.
   */
  io?: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream };
  /** How workspace trust was settled for this session; recorded after session_start. */
  trust?: TrustOutcome;
  /**
   * Applied to every surface the loop reloads mid-session (`/models`, a
   * consented surface write). Without it a session started clamped would
   * reload the surface from disk and drop the clamp, and a trusted session
   * would pick up a loosening nobody had accepted. The CLI passes the trust
   * gate here; absent, a reload is used as read.
   */
  reconfigure?: (fresh: GnomonConfig) => GnomonConfig;
}

export async function runPromptLoop(
  config: GnomonConfig,
  initialRole?: string,
  options: PromptLoopOptions = {}
): Promise<void> {
  const state: PromptState = {
    config,
    exchanges: [],
    currentRole: initialRole ?? "implement",
    interactive: true,
  };

  // Stored keys fill in for variables the shell has not exported. Named, not
  // shown: the loop reports which variables were supplied, never their values.
  const suppliedKeys = applyCredentials(undefined, declaredKeyVars(config));

  const stdin = options.io?.input ?? process.stdin;
  const stdout = options.io?.output ?? process.stdout;
  const menu = new CommandMenu(stdout as NodeJS.WriteStream, () => uiOf(state));

  const store = resolveSessionStore(config);
  const startedAt = new Date().toISOString();
  // Each process writes its own sealed audit trail file (`trailId`), even when
  // resuming an earlier saved conversation (`sessionId`). Appending a new
  // `session_start` at seq 0 onto the previous sealed trail corrupts the chain.
  const trailId = `${startedAt.replace(/[:.]/g, "-")}-${process.pid}`;
  let sessionId = trailId;
  let resumedFrom: SessionSnapshot | null = null;
  state.sessionId = sessionId;

  if (options.resume) {
    try {
      const snap = loadSession(store, options.resume === true ? undefined : options.resume);
      state.exchanges = snap.exchanges ?? [];
      state.summary = snap.summary;
      // A resumed session picks the checklist back up: the most common reason
      // to resume is that the work is not finished.
      state.todos = snap.todos;
      state.currentRole = initialRole ?? snap.currentRole ?? state.currentRole;
      sessionId = snap.id;
      state.sessionId = sessionId;
      resumedFrom = snap;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  }

  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    // Tab after "/" lists every command, so they are discoverable from the
    // prompt rather than only from the docs.
    completer: (line: string) =>
      completeInput(line, listRoles(config), listEndpoints(config), workRootOf(config)),
    // Node wants newest FIRST; the file keeps newest last so it reads like a log.
    history: loadHistory(config).slice().reverse(),
    historySize: HISTORY_LIMIT,
  });

  // Paint the terminal for the theme in force — only if the theme declares a
  // full-terminal colour, and only on a TTY. The exit-reset is registered on
  // first apply, so the terminal is restored when the loop ends.
  applyTerminalTheme(uiOf(state));

  // Off unless the surface asks for it.
  const auditSettings = resolveAudit(config);
  // Unique per process so resuming a session never appends seq 0 onto a sealed trail.
  const audit = new AuditTrail(auditSettings, trailId);
  const surfaceHash = (() => {
    try {
      return recomputeManifest(config.gnomonDir).surface_hash;
    } catch {
      return "";
    }
  })();
  audit.write("session_start", {
    // The trail names its harness for the same reason the record does.
    harness: harnessBuild(),
    surface_hash: surfaceHash,
    cwd: process.cwd(),
    roles: listRoles(config),
    resolved: resolvedSessionRecord(config, listRoles(config)),
    record: auditSettings.record,
  });
  if (options.trust) audit.write("trust", { ...options.trust, root: resolve(config.gnomonDir, "..") });
  // As in runTask: heads an earlier session could not anchor are announced,
  // recorded, and retried in the background.
  announceAnchorBacklog(auditSettings.anchor, { say: (l) => console.log(l), audit });
  // `let`: a clamp for changed MCP tools (below) must hold through a
  // mid-session reload, or the next reload would hand the grants back.
  let reconfigure = options.reconfigure ?? ((fresh: GnomonConfig) => fresh);

  // Connect any declared MCP servers before the first turn, so their tools are
  // in the set the model sees. A server that will not connect is reported and
  // skipped — never fatal.
  //
  // Ordered AFTER session_start on purpose: a server that fails now writes a
  // `degradation` record, and a trail whose first entry is a degradation has no
  // session_start to attribute it to.
  if (config.tools.mcp_servers && Object.keys(config.tools.mcp_servers).length > 0) {
    state.mcp = await connectMcp(
      config.tools.mcp_servers,
      (l) => console.log(paint(uiOf(state), "gray", l)),
      audit,
      undefined,
      { cwd: mcpSpawnDir(config) }
    );
  }

  // What each server offered, against this machine's pin for it (GV10). A
  // server offering something else clamps the session as a mid-session reload
  // of an untrusted surface is clamped: every grant back to the scaffold's
  // value for the rest of the session, reloads included, said and recorded.
  const settledTools = settleMcpTools(state.config, state.mcp, audit);
  if (settledTools.clamp) {
    const clamp = settledTools.clamp;
    state.mcp = undefined;
    state.config = clamp.config;
    const declared = reconfigure;
    reconfigure = (fresh: GnomonConfig) => clampToDefaults(declared(fresh));
    audit.write("trust", { ...clamp.outcome, root: resolve(config.gnomonDir, "..") });
    console.log(paint(uiOf(state), "yellow", `  ${clamp.notice}`));
  }
  // Where the keys go, as this session starts (credential_pin.ts): a reload
  // may not move an endpoint's url or api_key_env, or an MCP server.
  state.credentialPin ??= pinCredentials(state.config);
  // The sandbox this session is held to from here on (sandbox_pin.ts), and
  // this machine's record of it for the next session (trust.ts exec floor).
  state.sandboxPin ??= pinSandbox(state.config);
  assertContainableRoot(state.config);
  recordExecFloor(state.config);
  // The repository every gnomon git of this session names (git_safe.ts).
  pinSessionRepository(state.config);

  // Rotating and switching need the loop's id and its persist(), so they are
  // supplied here rather than reached for from a command.
  state.newSession = (): void => {
    persist();
    sessionId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
    state.sessionId = sessionId;
    resumedFrom = null;
  };

  state.switchSession = (id: string): void => {
    persist();
    const snap = loadSession(store, id);
    state.exchanges = snap.exchanges ?? [];
    state.summary = snap.summary;
    state.currentRole = snap.currentRole ?? state.currentRole;
    sessionId = snap.id;
    state.sessionId = sessionId;
    resumedFrom = snap;
  };

  const persist = (): void => {
    if (!store.persist) return;
    try {
      saveSession(store, {
        format: SESSION_FORMAT,
        id: sessionId,
        started: resumedFrom?.started ?? startedAt,
        updated: new Date().toISOString(),
        surface_hash: surfaceHash,
        cwd: process.cwd(),
        currentRole: state.currentRole,
        summary: state.summary,
        todos: state.todos,
        exchanges: state.exchanges,
      });
    } catch (err) {
      // Losing a snapshot must not lose the turn that produced it.
      console.log(
        paint(uiOf(state), "yellow", `  [session] could not save: ${
          err instanceof Error ? err.message : String(err)
        }`)
      );
    }
  };

  const box0 = boxOf(state);
  const startRoute = routeRole(config, state.currentRole);
  if (box0) {
    const root0 = workRootOf(config);
    const gov = (config as unknown as { policy?: { governance?: { level?: string } } }).policy?.governance?.level;
    console.log("");
    for (const l of startupCard(box0, {
      version: harnessBuild().replace(/^gnomon\//, ""),
      role: state.currentRole,
      model: startRoute.model,
      where: isLocalEndpoint(startRoute.target.url) ? "local" : "cloud",
      surface: surfaceHash || undefined,
      governance: gov ?? "prevent",
      audit: auditSettings.enabled,
      repo: root0,
      branch: branchOf(root0),
    })) console.log(l);
    console.log("");
  } else {
    printBanner();
  }

  // Which project this session is operating on.
  //
  // Nothing said. `.gnomon/` resolves by walking up, and `launch` is silent
  // when a surface already exists, so running either from the wrong directory
  // looked identical to running it from the right one — a session spent
  // working on the harness while its operator believed it was working on their
  // project. The root is the first thing on screen now.
  const projectRoot = workRootOf(config);
  if (!box0) console.log(`Project: ${projectRoot}`);
  if (isSelfTargeting(projectRoot)) {
    const ui0 = uiOf(state);
    console.log(
      paint(
        ui0,
        "yellow",
        "  ⚠ this is gnomon's own checkout — you are working on the harness,"
      )
    );
    console.log(
      paint(ui0, "yellow", "    not on another project. cd to your project first if that was not intended.")
    );
  }
  if (projectRoot !== resolve(process.cwd())) {
    console.log(
      `  (found by walking up from ${resolve(process.cwd())})`
    );
  }
  // What the surface says that cannot be true. Before the first turn, because
  // every one of these used to surface as a 401 or a model error somewhere in
  // the middle of a task, with nothing on screen connecting it to the line
  // that caused it.
  if (!reportSurfaceProblems([...auditSurface(config), ...auditSecretsInRoot(config)], uiOf(state))) {
    process.exit(1);
  }
  const ungoverned = governanceStartupLine(config);
  if (ungoverned) console.log(paint(uiOf(state), "yellow", ungoverned));
  // Work items an operator flagged in the dashboard (inbox.ts). Counted, not
  // shown: /inbox lists them, and they are information, not instructions.
  try {
    const flagged = openInboxCount(projectRoot);
    if (flagged > 0) console.log(paint(uiOf(state), "yellow", `Inbox: ${flagged} open item${flagged === 1 ? "" : "s"} flagged in the dashboard. /inbox lists them (information, not instructions).`));
  } catch {
    // An unreadable inbox never stops a session from starting.
  }

  if (!box0) {
    console.log(`Role: ${state.currentRole}`);
    console.log(`Model: ${startRoute.model}`);
  }
  const escLine = describeEscalation(startRoute.escalate);
  if (escLine) console.log(escLine);
  console.log("");

  // Line-driven input with a queue: anything typed while the model is
  // thinking is buffered and processed in order instead of being dropped.
  let closed = false;
  const lineQueue: string[] = [];
  let notify: ((line: string | null) => void) | null = null;

  // ── Pasting ───────────────────────────────────────────────────────────────
  //
  // readline emits one "line" event per newline, and the queue above turned
  // every one of them into a turn: pasting a forty-line stack trace opened
  // forty turns, each answering a fragment of it. Pasting context is not an
  // exotic use — paths, logs, diffs and specs get into a session no other way.
  //
  // A terminal will mark a paste if asked: \x1b[?2004h makes it wrap pasted
  // text in \x1b[200~ … \x1b[201~. scanPasteMarkers counts the newlines inside
  // those markers, from a listener PREPENDED to stdin. Prepending is the whole
  // trick: it runs before readline's own data handler, so it can say in
  // advance how many of the coming "line" events are paste rather than input.
  //
  // The fragment after a paste's last newline is deliberately left in
  // readline's buffer: it stays editable, and Enter sends the held lines and
  // that fragment together as ONE turn. Pasting alone submits nothing.
  /** Complete lines taken from a paste, waiting for the Enter that sends them. */
  let pasteBuffer: string[] = [];
  /** How many upcoming "line" events are paste content, not typed input. */
  let pastedLines = 0;
  /** True across chunk boundaries while the terminal is inside a paste. */
  let inPaste = false;
  /** Set while a chunk carrying paste is being delivered; cleared next tick. */
  let pasteKeysInFlight = false;

  if ((stdin as NodeJS.ReadStream).isTTY) {
    process.stdout.write("\x1b[?2004h");
    // Leaving it on would make the next program to own this terminal receive
    // markers it never asked for.
    process.on("exit", () => {
      if (process.stdout.isTTY) process.stdout.write("\x1b[?2004l");
    });

    (stdin as NodeJS.ReadStream).prependListener("data", (chunk: Buffer | string) => {
      const s = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (!inPaste && !s.includes(PASTE_START)) return;

      const scan = scanPasteMarkers(s, inPaste);
      pastedLines += scan.lines;
      inPaste = scan.inPaste;

      if (scan.sawPaste) {
        // Skip the per-keystroke work for every pasted character: the spinner
        // repaint and the "/" menu are paid per key, and an ESC inside pasted
        // text would otherwise cancel the turn in flight.
        pasteKeysInFlight = true;
        setImmediate(() => {
          pasteKeysInFlight = false;
        });
      }
    });
  }

  rl.on("line", (raw: string) => {
    // Persist before anything can consume or reroute the line, so a prompt is
    // recallable next session even if this turn goes wrong.
    appendHistory(config, raw);
    // Paste content. Hold it; do not open a turn for it.
    if (pastedLines > 0) {
      pastedLines -= 1;
      pasteBuffer.push(raw);
      if (pastedLines === 0) {
        // Deferred a tick so the receipt lands after readline has finished
        // echoing, rather than in the middle of it.
        setImmediate(() => {
          if (pasteBuffer.length === 0) return;
          const held = pasteBuffer.length;
          const chars = pasteBuffer.reduce((n, l) => n + l.length + 1, 0);
          console.log(
            paint(
              uiOf(state),
              "gray",
              `  ⎘ pasted ${held} line${held === 1 ? "" : "s"}, ${chars} chars — held; Enter sends it as one turn`
            )
          );
          rl.prompt(true);
        });
      }
      return;
    }

    menu.clear();

    // Enter after a paste: the held lines and whatever is on the prompt line
    // go out together, as a single input.
    let line = raw;
    if (pasteBuffer.length > 0) {
      line = joinPastedBlock(pasteBuffer, raw);
      pasteBuffer = [];
    }

    if (notify) {
      const n = notify;
      notify = null;
      n(line);
      return;
    }

    // Nothing is waiting on this line, which means a turn is running.
    const trimmed = line.trim();
    const verb = trimmed.split(/\s+/)[0];

    if (cancelTurn && trimmed && LIVE_SAFE_COMMANDS.has(verb)) {
      // Run it now. These only read state or change rendering, so the turn in
      // flight is unaffected — and waiting until it finished to be told what
      // /think does would defeat the point of asking mid-turn.
      processCommand(trimmed, state);
      activeProgress?.resume();
      return;
    }

    // Leaving is not something to queue. `/quit` typed during a turn waited
    // behind it -- and behind a minute of retries when nothing was listening,
    // which read as a harness that would not let you go. Cancel the turn and
    // put the quit at the head of the queue, so it is the next thing the loop
    // does once the turn unwinds and the session is saved on the way out. A
    // second one means the first did not unwind fast enough: go now.
    if (cancelTurn && QUIT_COMMANDS.has(verb.toLowerCase())) {
      if (quitRequested) processCommand(trimmed, state);
      quitRequested = true;
      console.log(paint(uiOf(state), "gray", "  stopping the turn, then quitting"));
      lineQueue.unshift(trimmed);
      cancelTurn();
      return;
    }

    // A bare approval key with no approval pending. Typed ahead, it would be
    // sent to the model as a whole message -- measured: a `y` meant for a
    // prompt that had already been answered spent a full turn on "The work
    // is already done". An approval prompt reads its answer through `notify`
    // above, never this queue, so a line reaching here was not answering one.
    // TTY only: on a pipe the script's next line IS the answer to a prompt
    // that has not been drawn yet, and dropping it would decline the call.
    if (process.stdin.isTTY && isStrayApprovalKey(trimmed)) {
      console.log(
        paint(uiOf(state), "gray", `  ignored "${trimmed}" — no approval is pending`)
      );
      activeProgress?.resume();
      return;
    }

    lineQueue.push(line);
    // Reaching here at all means nothing was waiting on the line — the harness
    // is busy. Acknowledging only when a *cancellable turn* was running left
    // input typed during compaction with no echo, no prompt and no receipt,
    // which is the very symptom the queue was added to remove.
    // TTY only: a pipe delivers every line ahead of time by design, so the
    // receipt would only add a line the transcript did not have before.
    if (trimmed && process.stdin.isTTY) {
      const ui0 = uiOf(state);
      console.log(
        paint(
          ui0,
          "gray",
          `  ⏎ queued (${lineQueue.length}) — runs when the harness is free`
        )
      );
      activeProgress?.resume();
    }
  });
  rl.on("close", () => {
    closed = true;
    state.mcp?.close();
    if (notify) {
      const n = notify;
      notify = null;
      n(null);
    }
  });

  const readLine = (): Promise<string | null> =>
    new Promise((resolve) => {
      if (lineQueue.length > 0) {
        resolve(lineQueue.shift() ?? null);
        return;
      }
      if (closed) {
        resolve(null);
        return;
      }
      notify = resolve;
    });

  // Esc cancels the turn in flight. Only a turn — at the prompt it does
  // nothing, so a stray Esc cannot end the session. Ctrl+C does the same
  // mid-turn and only exits when nothing is running.
  let cancelTurn: (() => void) | null = null;
  // Set by a `/quit` typed mid-turn; a second one exits without waiting.
  let quitRequested = false;
  // The main loop is waiting on the role prompt, not on an approval or a
  // suggestion, so a Ctrl+C here means "leave".
  let atPrompt = false;
  // The session ended on /quit (or Ctrl+C at the prompt), which exits 0 once
  // the trail is sealed and the finally has run.
  let quitByCommand = false;
  // The progress line of the turn in flight, so typing can silence it.
  let activeProgress: InstanceType<typeof Progress> | null = null;
  // True while the session picker owns the keyboard.
  let picking = false;
  // True while `approve()` is waiting on `readLine()`.
  let waitingApproval = false;
  // Tracks prompts injected from a `/remote-control` client so we echo them cleanly.
  const remoteInjectedPrompts: string[] = [];
  let lastReadWasRemote = false;

  state.liveControl = {
    ensureBridge: async () => {
      if (state.liveBridge) return state.liveBridge;
      const bridge = await startLiveTerminalBridge(
        {
          role: state.currentRole,
          model: routeRole(config, state.currentRole).model,
          repo: resolve(config.gnomonDir, ".."),
          branch: branchOf(workRootOf(config)),
          surfaceHash,
          busy: cancelTurn !== null,
        },
        {
          onPrompt: (text: string) => {
            if (atPrompt && notify) {
              const n = notify;
              notify = null;
              lastReadWasRemote = true;
              n(text);
            } else {
              remoteInjectedPrompts.push(text);
              lineQueue.push(text);
            }
          },
          onApprove: (decision: "y" | "n" | "a" | "s") => {
            if (!waitingApproval || !notify) return false;
            const n = notify;
            notify = null;
            console.log(`\n  [remote approval: ${decision}]`);
            n(decision);
            return true;
          },
          onAbort: () => {
            if (cancelTurn) {
              console.log("\n  [remote abort requested]");
              cancelTurn();
            }
          },
        }
      );
      // Replay prior exchanges in this session so remote clients see full terminal context.
      for (const ex of state.exchanges) {
        bridge.emit({ type: "user", text: ex.input, source: "terminal", role: ex.role });
        const { think, answer } = splitThinking(ex.output);
        bridge.emit({
          type: "assistant",
          role: ex.role,
          model: ex.model,
          text: answer || ex.output,
          ...(think ? { reasoning: think } : {}),
          ...(ex.usage ? { tokens: { prompt: ex.usage.input, completion: ex.usage.output } } : {}),
          elapsedMs: ex.duration_ms,
        });
      }
      state.liveBridge = bridge;
      return bridge;
    },
  };

  if ((stdin as NodeJS.ReadStream).isTTY) {
    readline.emitKeypressEvents(stdin as NodeJS.ReadStream);
    (stdin as NodeJS.ReadStream).on("keypress", (_chunk, key) => {
      if (picking) return; // the picker has its own key handling
      // Pasted characters are not keystrokes. Without this a paste repainted
      // the spinner once per character, and an ESC inside pasted text read as
      // a request to cancel the turn.
      if (pasteKeysInFlight) return;
      if (key && key.name === "escape" && cancelTurn) {
        cancelTurn();
        return;
      }
      // Any other key while a turn runs: the line belongs to the typist now.
      // The spinner erases the whole line twelve times a second, so without
      // this nothing typed during a turn was ever visible — the queue worked,
      // but blind.
      //
      // suspend() erases the frame it was drawing, and readline has already
      // echoed the keystroke onto that same row — so the character that
      // silenced the spinner went with it and the line read `ix the bug`.
      // Repainting on the next tick puts the prompt and the whole buffer back;
      // a tick later because readline updates rl.line after this handler runs.
      if (cancelTurn && activeProgress?.suspend()) {
        setImmediate(() => {
          if (cancelTurn) rl.prompt(true);
        });
      }

      // Show what `/` can start. Deferred a tick because readline updates its
      // buffer after the keypress handler runs, so reading rl.line here would
      // always be one character behind.
      setImmediate(() => {
        if (cancelTurn || picking) return;
        menu.render(rl.line ?? "");
      });
    });
  }
  rl.on("SIGINT", () => {
    // A picker owns the keyboard and cancels itself on Ctrl-C. Without this
    // guard readline's handler ran first and ended the session on top of a
    // half-drawn list.
    if (picking) return;
    if (cancelTurn) {
      cancelTurn();
      return;
    }
    // At the prompt, leave the way /quit does, so the trail is sealed and the
    // finally runs. Anywhere else (a /models query, compaction between turns)
    // nothing is waiting on a line to carry the quit, and an immediate exit is
    // what Ctrl+C has always meant there.
    if (atPrompt && notify) {
      const n = notify;
      notify = null;
      n("/quit");
      return;
    }
    console.log("\nSession complete. See you next turn.");
    process.exit(0);
  });

  /**
   * Ask whether to take a suggested role.
   *
   * Declining is the cheap answer, so `n` is the default: a nudge you ignore
   * should cost one keystroke. "always" switches the session role, which is
   * how `suggest` becomes `auto` for the rules you have come to trust.
   */
  const suggestRole = async (
    from: string,
    to: string,
    why: string
  ): Promise<"once" | "always" | "no"> => {
    const ui = uiOf(state);
    console.log("");
    console.log(
      paint(ui, "cyan", `  ⇢ suggest: ${from} → ${to}`) +
        paint(ui, "gray", `  (${why})`)
    );
    const toolNames = buildToolSet(config, to)
      .schemas.map((t) => t.function.name)
      .join(", ");
    console.log(paint(ui, "gray", `    ${to} can use: ${toolNames || "(no tools)"}`));
    console.log(
      paint(ui, "yellow", `  └ [y]es once · [a]lways · [N]o  (Enter keeps ${from})`)
    );

    // Typed-ahead lines were meant as messages, not as an answer to a
    // question that had not appeared yet.
    const held = lineQueue.splice(0, lineQueue.length);
    rl.setPrompt("role> ");
    rl.prompt();
    const answer = ((await readLine()) ?? "").trim().toLowerCase();
    lineQueue.unshift(...held);

    if (/^(a|always)$/.test(answer)) {
      console.log(paint(ui, "green", `  switched to ${to} for the session`));
      return "always";
    }
    if (/^(y|yes)$/.test(answer)) {
      console.log(paint(ui, "green", `  ${to} for this turn`));
      return "once";
    }
    console.log(paint(ui, "gray", `  staying on ${from}`));
    return "no";
  };

  // Standing approvals. `turn` is cleared before every turn; `session` lasts
  // until the loop exits. Approving a long read-only survey one call at a time
  // is not oversight, it is a rhythm you stop reading — which is worse than
  // deciding once, deliberately, with the scope stated.
  let approveRestOfTurn = false;
  let approveRestOfSession = false;

  // Approval gate. Reads from the same queue the loop uses, so a decision
  // typed while a tool is pending is picked up in order.
  const approve = async (req: ApprovalRequest): Promise<boolean> => {
    const ui = uiOf(state);

    // `[approval] after_refusal` sends a call here BECAUSE it should not be
    // answered by a standing approval, so one does not answer it.
    if ((approveRestOfSession || approveRestOfTurn) && !req.escalated) {
      // No line here. This used to print `⤷ <summary> (standing approval: …)`
      // for EVERY call, which restated a scope the operator had already been
      // told about once, in full, at the moment they granted it — and did it
      // beside the `⚙` line that names the same call, so each step cost three
      // lines and two of them said the same thing. Measured on a real recon
      // run: 40+ identical suffixes in one turn, with the truncated copy
      // printed FIRST and the useful one second.
      //
      // The decision is still recorded. The audit trail is what answers "what
      // was approved and by whom"; the scrollback was only ever a worse copy
      // of it, and a worse copy that made the calls nobody approved harder to
      // spot.
      audit.write("approval", {
        tool: req.tool,
        summary: req.summary,
        decision: "approved",
        by: approveRestOfSession ? "human:standing-session" : "human:standing-turn",
        interactive: Boolean(process.stdin.isTTY),
      });
      return true;
    }
    console.log("");
    // Both of these are model-chosen strings. Printed raw, a command carrying
    // ESC[2K and a CR could erase and rewrite the very line being approved.
    console.log(paint(ui, "yellow", `  ┌ approve: ${safeForPrompt(req.summary)}`));
    if (req.escalated) {
      // Why a session that granted `a` or `s`, or a gate of never, is being
      // asked at all. The reason names a path or host the model chose.
      console.log(paint(ui, "red", `  │ asked because ${safeForPrompt(req.escalated)}`));
    }
    for (const raw of req.preview.slice(0, 60)) {
      const line = safeForPrompt(raw);
      const colour = line.startsWith("+ ")
        ? "add"
        : line.startsWith("- ")
          ? "del"
          : "gray";
      console.log(paint(ui, colour, `  │ ${line}`));
    }
    if (req.preview.length > 60) {
      console.log(paint(ui, "gray", `  │ … ${req.preview.length - 60} more lines`));
    }
    console.log(
      paint(
        ui,
        "yellow",
        "  └ [y]es · [a]ll this turn · [s]ession · [N]o · [v]iew full · [?] help"
      )
    );

    // On a TTY, anything already typed was meant as a message, not as an
    // answer to a prompt the user had not yet seen — hold it and replay it.
    // On a pipe the opposite is true: the script's next line IS the answer,
    // and holding it would silently decline every gated call.
    const held = process.stdin.isTTY
      ? lineQueue.splice(0, lineQueue.length)
      : [];
    if (held.length > 0) {
      console.log(
        paint(ui, "gray", `  (holding ${held.length} typed-ahead line(s))`)
      );
    }

    let yes = false;
    // The boxed look (a capable TTY) gets one confirmation line per choice.
    const compact = boxOf(state) !== null;
    let scope: "once" | "turn" | "session" = "once";
    // Restored below. Left set, every keystroke typed during the rest of the
    // turn repainted `approve> ` -- an answered, session-approved prompt that
    // looked like the harness was waiting on a decision it already had.
    const promptBefore = rl.getPrompt();
    waitingApproval = true;
    state.liveBridge?.setPendingApproval({
      tool: req.tool,
      summary: req.summary,
      preview: req.preview.slice(0, 40),
      ...(req.escalated ? { escalated: req.escalated } : {}),
      ts: new Date().toISOString(),
    });
    state.liveBridge?.emit({
      type: "approval_request",
      tool: req.tool,
      summary: req.summary,
      preview: req.preview.slice(0, 40),
      ...(req.escalated ? { escalated: req.escalated } : {}),
    });
    try {
    for (let attempt = 0; ; attempt++) {
      rl.setPrompt("approve> ");
      rl.prompt();
      const answer = ((await readLine()) ?? "").trim();

      if (/^(y|yes)$/i.test(answer)) {
        yes = true;
        break;
      }
      if (/^(a|all)$/i.test(answer)) {
        approveRestOfTurn = true;
        yes = true;
        scope = "turn";
        if (!compact) {
          console.log(
            paint(ui, "yellow", "  approving the rest of THIS TURN without asking")
          );
        }
        break;
      }
      if (/^(s|session)$/i.test(answer)) {
        approveRestOfSession = true;
        yes = true;
        scope = "session";
        if (!compact) {
          console.log(
            paint(
              ui,
              "red",
              "  approving every gated call for the REST OF THE SESSION — " +
                "writes included. /reset does not clear this; restart to revoke."
            )
          );
        }
        break;
      }
      if (/^(n|no)$/i.test(answer) || answer === "") {
        yes = false;
        break;
      }
      // LINE answers, not keystrokes. Deliberately not raw mode: today every
      // ambiguity in this ladder resolves to refusal, and single keys would make
      // one unreviewed character grant a write with `s` -- session-wide standing
      // consent -- sitting on the home row next to `a`.
      //
      // Neither consumes an `attempt`: asking to SEE the thing you are being
      // asked to approve is not a failed answer, and counting it as one would
      // push a careful operator into the "unrecognised — treating as no" branch
      // for being careful.
      if (/^(v|view)$/i.test(answer)) {
        attempt--;
        console.log(paint(ui, "gray", `  ┌ full preview (${req.preview.length} line(s))`));
        for (const raw of req.preview) {
          const line = safeForPrompt(raw);
          const colour = line.startsWith("+ ")
            ? "add"
            : line.startsWith("- ")
              ? "del"
              : "gray";
          console.log(paint(ui, colour, `  │ ${line}`));
        }
        // An elided preview has no full form to show: the diff was never
        // computed, because the change was too large to diff. Say that, rather
        // than reprinting the marker as though it were the content.
        if (req.preview[0]?.startsWith(DIFF_ELIDED)) {
          console.log(
            paint(
              ui,
              "yellow",
              "  └ this diff was never computed — the change was too large to " +
                "diff, so there is no fuller preview than the line above."
            )
          );
        } else {
          console.log(paint(ui, "gray", "  └"));
        }
        continue;
      }
      if (answer === "?") {
        attempt--;
        console.log(
          paint(
            ui,
            "gray",
            "  y = run it once · a = every gated call for the rest of this TURN · " +
              "s = the rest of the SESSION (writes included; restart to revoke) · " +
              "n or Enter = refuse · v = print the full preview"
          )
        );
        continue;
      }
      // Unrecognised input used to count as "no", so a stray keystroke
      // silently refused the call. Ask again instead of guessing.
      if (!process.stdin.isTTY || attempt >= 2) {
        console.log(paint(ui, "yellow", "  unrecognised — treating as no"));
        yes = false;
        break;
      }
      console.log(paint(ui, "yellow", `  answer y or n (got "${answer}")`));
    }
    } finally {
      waitingApproval = false;
      state.liveBridge?.setPendingApproval(null);
    }

    state.liveBridge?.emit({
      type: "approval_resolved",
      decision: yes ? (scope === "session" ? "approved (session)" : scope === "turn" ? "approved (turn)" : "approved") : "declined",
    });

    rl.setPrompt(promptBefore);
    lineQueue.unshift(...held);
    audit.write("approval", {
      tool: req.tool,
      summary: req.summary,
      decision: yes ? "approved" : "declined",
      by: "human",
      interactive: Boolean(process.stdin.isTTY),
      ...(req.escalated ? { escalated: AFTER_REFUSAL_REASON } : {}),
    });
    if (compact) {
      // One line per choice, the same shape for all four. The two scopes that
      // outlast the call say so in the line itself rather than on a second one.
      console.log(
        !yes
          ? paint(ui, "yellow", "  ✗ declined")
          : scope === "session"
            ? paint(ui, "red", "  ✓ approved — rest of the SESSION, writes included (restart to revoke)")
            : scope === "turn"
              ? paint(ui, "yellow", "  ✓ approved — rest of this turn")
              : paint(ui, "green", "  ✓ approved")
      );
    } else {
      console.log(
        yes
          ? paint(ui, "green", "  approved")
          : paint(ui, "yellow", "  declined")
      );
    }
    return yes;
  };

  // Name what the surface declares but cannot offer, rather than quietly
  // shipping a shorter tool list.
  const reportTools = (): void => {
    const ui = uiOf(state);
    const toolSet = buildToolSet(config, state.currentRole, state.mcp?.tools() ?? []);
    const names = toolSet.schemas.map((t) => t.function.name);
    console.log(
      paint(ui, "gray", `Tools (${state.currentRole}): ${names.join(", ") || "(none)"}`)
    );
    if (toolSet.withheld.length > 0) {
      console.log(
        paint(
          ui,
          "gray",
          `  not for this role: ${toolSet.withheld.join(", ")}`
        )
      );
    }
    if (toolSet.disabled.length > 0) {
      console.log(
        paint(ui, "yellow", `  disabled in surface: ${toolSet.disabled.join(", ")}`)
      );
    }
    if (toolSet.unimplemented.length > 0) {
      console.log(
        paint(
          ui,
          "yellow",
          `  declared but not implemented by this build: ${toolSet.unimplemented.join(", ")}`
        )
      );
    }
    if (toolSet.mcp_declared.length > 0) {
      const connected = state.mcp?.tools().length ?? 0;
      console.log(
        paint(
          ui,
          "gray",
          `  MCP: ${toolSet.mcp_declared.length} server(s) declared, ${connected} tool(s) connected — ` +
            `a role must list a tool, or its server as mcp__<name>, to use them.`
        )
      );
    }
  };

  // The boxed terminal folds everything between the card and the first prompt
  // into one status line; the lines themselves are kept for /status.
  const startSink: string[] | null = box0 ? [] : null;
  {
    const ui = uiOf(state);
    await captureLog(startSink, async () => {
    reportTools();

    // Which profile is in force, and whether a flag chose it.
    //
    // `role_profile` was published in the enumerations and read by nothing for
    // the whole life of the project — the surface advertised that choosing
    // local_first or frontier_plan changed where inference goes, and it did
    // not. Now that it does, it says so: an applied profile rewrites role
    // routing, and routing is the single largest source of run-to-run variance.
    const prof = config.profile;
    if (prof?.problem) {
      console.log(paint(ui, "red", `  ✗ ${prof.problem} — running the base roles unchanged`));
    } else if (prof?.name && prof.overridden) {
      // --profile is machine-scoped: it changes behaviour without moving the
      // hash, exactly like GNOMON_MODEL_URL, so it gets the same treatment.
      console.log(paint(ui, "yellow",
        `  note: --profile ${prof.name} overrides the surface's role_profile — ` +
        `behaviour changed, surface hash did NOT`));
    } else if (prof?.name) {
      console.log(paint(ui, "gray", `  profile: ${prof.name} (from the surface)`));
    }

    // A machine-scoped route must never take effect silently.
    if (process.env.GNOMON_MODEL_URL) {
      console.log(
        paint(
          ui,
          "yellow",
          `  note: GNOMON_MODEL_URL overrides the surface's endpoint → ${process.env.GNOMON_MODEL_URL}`
        )
      );
    }
    // modelTimeoutMs()'s own comment has promised this line since the surface
    // gained `[resilience] request_timeout_ms`: "the startup banner names the
    // override, as it already does for GNOMON_MODEL_URL". It did not. An env
    // var that changes when a turn is declared an apparatus failure, announced
    // nowhere, is machine-scoped behaviour the surface hash cannot see -- so
    // either it is said out loud or it should not be read at all.
    if (process.env.GNOMON_MODEL_TIMEOUT_MS) {
      console.log(
        paint(
          ui,
          "yellow",
          `  note: GNOMON_MODEL_TIMEOUT_MS overrides the request timeout → ` +
            `${process.env.GNOMON_MODEL_TIMEOUT_MS}ms` +
            (resolveResilience(config).request_timeout_ms
              ? ` (surface declares [resilience] request_timeout_ms, which wins)`
              : ``)
        )
      );
    }
    // The window each endpoint's turns are trimmed to. A remote endpoint on the
    // undeclared default is told so (C3); "auto" windows are read now, so what
    // they found is said before the first prompt.
    for (const line of undeclaredWindowNotes(config, listRoles(config))) {
      console.log(paint(ui, "yellow", `  ${line}`));
    }
    prepareContextWindows(config, listRoles(config));
    });
    if (resumedFrom) {
    const ui0 = uiOf(state);
    console.log(
      paint(
        ui0,
        "cyan",
        `Resumed ${sessionId} — ${state.exchanges.length} turn(s)` +
          (state.summary ? " and a summary" : "")
      )
    );
    // Behaviour comes from the surface, not the snapshot. If the surface moved,
    // the replayed history was produced under different rules; say so rather
    // than carrying it forward silently.
    if (resumedFrom.surface_hash && surfaceHash && resumedFrom.surface_hash !== surfaceHash) {
      console.log(
        paint(
          ui0,
          "yellow",
          `  the surface changed since this session ran: ` +
            `${resumedFrom.surface_hash.slice(0, 12)} → ${surfaceHash.slice(0, 12)}`
        )
      );
      console.log(
        paint(ui0, "yellow", `  the replayed history was produced under the older one.`)
      );
    }
    for (const line of formatResumedHistory(state.exchanges, ui0)) {
      console.log(line);
    }
    audit.write("session_resume", {
      resumed: sessionId,
      turns: state.exchanges.length,
      surface_hash: surfaceHash,
      surface_hash_at_save: resumedFrom.surface_hash,
      surface_changed: resumedFrom.surface_hash !== surfaceHash,
    });
  }

  await captureLog(startSink, async () => {
  if (suppliedKeys.length > 0) {
    console.log(
      paint(uiOf(state), "gray", `Keys: ${suppliedKeys.join(", ")} supplied from the credential store`)
    );
  }
  if (audit.enabled) {
      console.log(
        paint(ui, "gray", `Audit: ${audit.path}  (${auditSettings.record}${auditSettings.chain ? ", hash-chained" : ""})`)
      );
      if (auditSettings.invalid_redact.length > 0) {
        // Fails open: whatever these were meant to scrub would be written.
        console.log(
          paint(
            ui,
            "red",
            `  WARNING: ${auditSettings.invalid_redact.length} redaction pattern(s) do not compile ` +
              `and are NOT being applied: ${auditSettings.invalid_redact.join(", ")}`
          )
        );
        if (auditSettings.record === "full") {
          console.log(
            paint(ui, "red", "  Recording is set to \"full\", so unredacted text is being written.")
          );
        }
      }
    }
    const policy = config.policy ?? {};
    const sandboxLevel = resolveSandboxLevel(config);
    const networkDeclared =
      (policy.sandbox as { network?: boolean } | undefined)?.network;
    // exec = "os": say what the kernel will enforce, or that bash will refuse.
    // Probed here, at the door, so an unsupported kernel is found before the
    // first command rather than by it.
    const execHere = resolveExec(config, state.currentRole);
    // Loaded here when any role may run bash under exec = "os", so the summary
    // below and a later `/explain sandbox` can probe synchronously.
    if (listRoles(config).some((r) => resolveExec(config, r).mode === "os") || execHere.mode === "os") {
      await loadOsSandboxProbe();
    }
    // The sandbox this session is held to from here on (sandbox_pin.ts).
    state.sandboxPin ??= pinSandbox(config);
    // Where the keys go, as this session starts (credential_pin.ts).
    state.credentialPin ??= pinCredentials(state.config);
    const osSummary =
      execHere.mode === "os"
        ? osSandboxSummary(
            (state.network ?? networkDeclared) === true,
            undefined,
            execHere.reads,
            osSandboxForbid(resolve(config.gnomonDir, ".."), resolveExtraRoots(config))
          )
        : undefined;
    if (osSummary) console.log(paint(ui, osSummary.ok ? "gray" : "red", `  ${osSummary.line}`));
    if (osSummary?.ok) {
      const writable = osSandboxForbid(resolve(config.gnomonDir, ".."), resolveExtraRoots(config)).slice(0, -1);
      const probed = (await loadOsSandboxProbe())(osSandboxForbid(resolve(config.gnomonDir, ".."), resolveExtraRoots(config)));
      const inside = "error" in probed ? [] : gnomonInstallWritable(writable, gnomonInstallReadRoots(probed.bin));
      if (inside.length > 0) {
        console.log(
          paint(ui, "yellow",
            `  sandbox: gnomon itself is inside a tree bash may write (${inside.join(", ")}) — a command can change ` +
            `gnomon, and the next gnomon you run is the changed one. Run gnomon from an install outside the project ` +
            `and its extra_roots to keep it out of reach.`)
        );
      }
    }
    if (resolveSandboxProfile(config) === "container") {
      console.log(
        paint(ui, "yellow", '  note: [sandbox] profile = "container" — network, /tmp, bash and the soft shell follow the container; integrity refusals stay')
      );
    } else if (sandboxLevel !== "off" && networkDeclared === false && !(osSummary?.ok)) {
      // One line. It printed four on every launch, which is a wall nobody
      // reads by the third session; the substance fits in one, and `/network`
      // and `gnomon explain` carry the long form for whoever asks.
      //
      // Not printed when exec = "os" is enforcing: then bash IS isolated from
      // the network, and the line above says so.
      console.log(paint(ui, "yellow", NETWORK_OFF_NOTE));
    }
    // No declared check means no turn is ever checked: "done" is the model's
    // belief and nothing in the loop can contradict it. Say so at the door,
    // with the block to paste, rather than let it be discovered from a bug.
    if (resolveVerify(config) === null) {
      const found = detectVerifyCommand(workRootOf(config));
      console.log(
        paint(
          ui,
          "yellow",
          "  verify: none declared — nothing checks a turn's work before it reports done." +
            (found
              ? ` This project runs \`${found}\`; to have gnomon run it after every turn ` +
                `that changes a file, add to .gnomon/policy.toml:\n` +
                `      [verify]\n      command = ${JSON.stringify(found)}\n      after = "change"`
              : " Declare [verify] command in .gnomon/policy.toml.")
        )
      );
    }
    });
    if (startSink) {
      state.startup = foldStartup(state, startSink, workRootOf(config));
      console.log(paint(uiOf(state), "gray", startupSummary(state)));
      for (const l of state.startup.shown) console.log(l);
    }
    console.log("");
  }

  // The decision-model shadow, when the surface declares one. Rebuilt when the
  // surface reloads: a different surface is a different calibration key.
  //
  // Its notes arrive from background requests, at any moment -- printed then,
  // they would land inside the spinner's row. So they wait for the prompt, in
  // yellow: every one of them says the shadow is recording less than declared,
  // and until 2026-11-03 they printed grey and a three-day gap went unseen.
  const shadowNotes: string[] = [];
  let shadowRecorder: ShadowRecorder | undefined;
  let shadowConfig: GnomonConfig | undefined;
  // Every recorder this session ran. A surface reload retires one and starts
  // another, and session_end counts them all.
  const shadowRecorders: ShadowRecorder[] = [];
  const shadowFor = (c: GnomonConfig): ShadowRecorder | undefined => {
    if (c !== shadowConfig) {
      void shadowRecorder?.flush();
      shadowRecorder = ShadowRecorder.create(c, { warn: (line) => shadowNotes.push(line), audit });
      shadowRecorder?.start();
      if (shadowRecorder) shadowRecorders.push(shadowRecorder);
      shadowConfig = c;
    }
    return shadowRecorder;
  };
  // Now rather than at the first turn, so a shadow that is down when the
  // session starts says so under the banner. The wait is bounded and only
  // happens with a [shadow] declared: a refused connection answers in about a
  // millisecond, and a host that answers nothing costs SHADOW_BANNER_WAIT_MS
  // once, after which its line prints at the next prompt instead.
  await shadowFor(state.config)?.ready(SHADOW_BANNER_WAIT_MS);

  // Each turn's record on disk as it runs, beside the trail (live_record.ts).
  const live = new LiveRecord({
    dir: auditSettings.enabled ? auditSettings.dir : null,
    session: sessionId,
    text: (value) => audit.text(value),
  });
  // SIGTERM, SIGINT or SIGHUP (a closed terminal) used to end the session with
  // no record of the turn in flight and an unsealed trail. Now the turn is
  // recorded as `killed` and the trail sealed, and the signal then ends the
  // process as before. Ctrl+C at a terminal is not a signal here -- readline
  // takes it as a key, and it still cancels the turn or quits.
  const releaseSignals = onKillSignal((signal) => {
    const killed = live.kill(signal);
    if (killed?.fresh) audit.write("turn", killedTurnAudit(killed.record, (v) => audit.text(v)));
    audit.write("session_end", {
      turns: state.exchanges.length + (killed?.fresh ? 1 : 0),
      surface_hash: surfaceHash,
      signal,
    });
  });

  try {
    while (true) {
      // The surface as it stands NOW. /models and the surface-edit reload put
      // a fresh config on `state`, but this loop kept reading the parameter it
      // was started with -- so a model picked mid-session was written, hashed
      // and announced, and the next turn still routed to the old one.
      const config = state.config;
      for (const line of shadowNotes.splice(0)) console.log(paint(uiOf(state), "yellow", line));
      // Show the prompt only when actually waiting on the user —
      // buffered (typed-ahead) lines replay silently instead.
      if (!closed && lineQueue.length === 0) {
        const boxP = boxOf(state);
        if (boxP) {
          // A rule above the prompt; nothing is drawn beside or below the input
          // line, because readline's refresh would erase it.
          const r = routeRole(config, state.currentRole);
          const ctx = resolveContext(config, r.target);
          const win = ctx.max_context_tokens;
          const estTokens =
            state.exchanges.length > 0
              ? buildMessages(state, config.system.content ?? "", "", r.target).tokens
              : undefined;
          console.log(
            statusRule(boxP, {
              role: state.currentRole,
              model: r.model,
              ctxPct: estTokens !== undefined && win > 0 ? (estTokens / win) * 100 : undefined,
              ctxTokens: estTokens,
              ctxWindow: estTokens !== undefined && win > 0 ? win : undefined,
              branch: branchOf(workRootOf(config)),
            })
          );
          rl.setPrompt(promptGlyph(boxP));
        } else {
          rl.setPrompt(`${state.currentRole} ▸ `);
        }
        rl.prompt();
      }
      atPrompt = true;
      lastReadWasRemote = false;
      const input = await readLine();
      atPrompt = false;
      const fromRemote =
        lastReadWasRemote ||
        (input !== null && remoteInjectedPrompts.length > 0 && remoteInjectedPrompts[0] === input && (remoteInjectedPrompts.shift(), true));
      if (fromRemote && input !== null) {
        console.log(`\n[remote] › ${input}`);
      }
      if (input !== null && input.trim()) {
        state.liveBridge?.emit({
          type: "user",
          text: input,
          source: fromRemote ? "remote" : "terminal",
          role: state.currentRole,
        });
      }
      // /quit leaves by the same path as end-of-input. It used to fall through
      // to processCommand, whose process.exit(0) ended the process before
      // anything below ran: no session_end, so `gnomon audit verify` reported
      // an ordinary session as "NOT SEALED (truncated, or the run was killed)",
      // and no `finally`, so the MCP servers were left to the OS. Ctrl-D sealed
      // the trail and /quit did not, and /quit is the exit the banner names.
      // Found 2026-11-01 while verifying the guide (#69).
      const verb = (input?.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const quitting = input !== null && QUIT_COMMANDS.has(verb);
      if (input === null || quitting) {
        await shadowRecorder?.flush();
        // Sealed below: nothing a late answer finds may land after session_end.
        for (const r of shadowRecorders) r.detach();
        const shadowCoverage =
          shadowRecorders.length > 0 ? sumCoverage(shadowRecorders.map((r) => r.coverage())) : undefined;
        // A stop found while flushing is said here, or it would never be.
        for (const line of shadowNotes.splice(0)) console.log(paint(uiOf(state), "yellow", line));
        // Session end: a change to gnomon's records since the last check.
        const end = state.recordGuard?.check("turn_end");
        if (end?.changes.length) {
          const fields = {
            when: end.when,
            changes: describeChanges(resolve(state.config.gnomonDir, ".."), end.changes),
            changed: end.changes.length,
            session: state.sessionId,
          };
          audit.write("record_tamper", fields);
          try {
            writeTamperRecord(state.config, fields);
          } catch {
            /* the session trail has it when [audit] is on */
          }
          console.log(`  [records] gnomon's own records changed during this session, outside its own writer; recorded as record_tamper.`);
        }
        audit.write("session_end", {
          turns: state.exchanges.length,
          surface_hash: surfaceHash,
          shadow: shadowCoverage,
        });
        try {
          writeCheckpoint(state.config);
        } catch {
          /* the next session compares with an older checkpoint, and says so */
        }
        console.log("\nSession complete. See you next turn.");
        quitByCommand = quitting;
        break;
      }

      // Handle slash commands
      if (input.startsWith("/")) {
        // The session picker waits on keypresses; processCommand is sync.
        if (/^\/sessions?\s*$/.test(input.trim()) && process.stdin.isTTY) {
          const st = resolveSessionStore(config);
          const ui0 = uiOf(state);
          if (!st.persist) {
            console.log(
              "\nSession persistence is off. Set [session].persist = true in " +
                ".gnomon/config.toml to keep conversations."
            );
            continue;
          }
          const entries = listSessions(st);
          if (entries.length <= 1) {
            console.log(
              `\nThis session: ${sessionIdOf(state)} — ${state.exchanges.length} turn(s).`
            );
            console.log(`  /new  starts a fresh one; this is the only session so far.`);
            continue;
          }

          picking = true;
          const chosen = await pickSession(entries, sessionIdOf(state), ui0, rl);
          picking = false;

          if (!chosen) {
            console.log(paint(ui0, "gray", "  (kept this session)"));
            continue;
          }
          if (chosen === sessionIdOf(state)) {
            console.log(paint(ui0, "gray", "  (already here)"));
            continue;
          }
          try {
            state.switchSession?.(chosen);
            const opened = entries.find((e) => e.id === chosen);
            console.log(
              `\nOpened ${formatWhen(opened?.updated ?? "")} — ` +
                `${state.exchanges.length} turn(s) restored` +
                (opened?.opening ? `: "${opened.opening}"` : "")
            );
          } catch (err) {
            console.log(`\n${err instanceof Error ? err.message : String(err)}`);
          }
          continue;
        }

        // /endpoints asks each endpoint to run one token, which is the only
        // question worth asking: a set variable and a reachable URL both
        // reported healthy for a key that inference rejected.
        if (/^\/endpoints\b/.test(input.trim())) {
          const ui0 = uiOf(state);
          const rows = describeEndpoints(config);
          if (/\s--no-probe\b/.test(input)) {
            printEndpoints(rows, ui0, null, null, config.profile);
            continue;
          }

          const testable = rows.filter((r) => r.probeModel);
          console.log(
            paint(
              ui0,
              "gray",
              `\n  testing ${testable.length} endpoint${testable.length === 1 ? "" : "s"} with one token each… (--no-probe to skip)`
            )
          );
          const probes: EndpointProbes = new Map();
          // Ask each endpoint for its model list at the same time as the auth
          // probe. Both are network calls that answer the two questions a
          // broken endpoint actually raises -- "will it take my key" and "does
          // it know the model I named" -- and running them together costs one
          // round trip rather than two.
          const [, checks] = await Promise.all([
            Promise.all(
              testable.map(async (r) => {
                probes.set(r.name, await probeEndpointAuth(r.endpoint, r.probeModel ?? ""));
              })
            ),
            checkRoleModels(config).catch(() => null),
          ]);
          printEndpoints(rows, ui0, probes, checks, config.profile);
          continue;
        }

        // /models queries the network, and processCommand is synchronous.
        if (/^\/models\b/.test(input.trim())) {
          const ui0 = uiOf(state);
          const listOnly = /\s--list\b/.test(input);
          console.log(paint(ui0, "gray", "\n  querying endpoints…"));
          const found = await listModels(config);

          // Unreachable endpoints are reported, never silently dropped. A
          // shorter list that does not say what is missing is how a wrong
          // model tag turns into an opaque API error later.
          for (const e of found) {
            if (e.problem) {
              console.log(
                `  ${paint(ui0, "bold", e.endpoint)}  ` +
                  paint(ui0, "yellow", `unavailable: ${e.problem}`)
              );
            } else if (e.models.length === 0) {
              console.log(
                `  ${paint(ui0, "bold", e.endpoint)}  ` +
                  paint(ui0, "gray", "(reachable, but offered no models)")
              );
            }
          }

          const offered = found.filter((e) => !e.problem && e.models.length > 0);
          if (offered.length === 0) {
            console.log(paint(ui0, "yellow", "\n  No endpoint offered a model."));
            continue;
          }

          if (listOnly || !process.stdin.isTTY) {
            for (const e of offered) {
              console.log(`\n  ${paint(ui0, "bold", e.endpoint)}  ${e.url}`);
              for (const m of e.models) console.log(`    ${m}`);
            }
            continue;
          }

          const rolesNow = listRoles(config);
          const inUse = new Map<string, string>();
          for (const r of rolesNow) {
            const def = config.roles[r];
            if (def?.model) inUse.set(`${def.endpoint ?? "local"}\u0000${def.model}`, r);
          }

          const items: PickItem[] = [];
          for (const e of offered) {
            const where = isLocalEndpoint(e.url) ? "local" : "cloud";
            for (const m of e.models) {
              const key = `${e.endpoint}\u0000${m}`;
              const held = inUse.get(key);
              items.push({
                key,
                label: m,
                hint: held ? `${where} @${e.endpoint} · ${held}` : `${where} @${e.endpoint}`,
                current: Boolean(held),
              });
            }
          }

          picking = true;
          const pickedModel = await pickFromList(
            items,
            { title: "Choose a model", rows: 12 },
            ui0,
            rl
          );
          picking = false;
          if (!pickedModel) {
            console.log(paint(ui0, "gray", "  (no change)"));
            continue;
          }
          const [pickedEndpoint, modelTag] = pickedModel.split("\u0000");

          picking = true;
          const pickedRole = await pickFromList(
            rolesNow.map((r) => ({
              key: r,
              label: r,
              hint: `${config.roles[r]?.model ?? "(unset)"} @${config.roles[r]?.endpoint ?? "local"}`,
              current: r === state.currentRole,
            })),
            { title: `Give ${modelTag} to which role?`, rows: 8,
              start: Math.max(0, rolesNow.indexOf(state.currentRole)) },
            ui0,
            rl
          );
          picking = false;
          if (!pickedRole) {
            console.log(paint(ui0, "gray", "  (no change)"));
            continue;
          }

          // The file a run READS for this role, not always roles.toml. With a
          // role_profile that names the role's model -- every scaffolded
          // project -- a roles.toml write was reported as done, moved the
          // hash, and changed nothing: the pick was overridden at the next
          // load, and the startup audit then warned about the very line this
          // command wrote. `gnomon endpoint add --role` already did this.
          // pointRoleAt also updates roles.toml to match, so the next start
          // has no disagreement between the two files to warn about.
          const files = new Map<string, { label: string; text: string }>();
          let wrote: ReturnType<typeof pointRoleAt>;
          try {
            wrote = pointRoleAt(config, pickedRole, modelTag, pickedEndpoint, files);
            for (const [path, file] of files) writeFileSync(path, file.text, "utf-8");
          } catch (err) {
            const where = [...files.values()].map((f) => f.label).join(", ") || "the surface";
            console.log(
              paint(ui0, "yellow",
                `  Could not write ${where}: ${err instanceof Error ? err.message : String(err)}`)
            );
            continue;
          }
          const { target, mirrored } = wrote;

          // roles.toml is part of the surface, so this changed the hash on
          // purpose. Reload rather than asking for a restart — but say what
          // moved, because a surface that changes without saying so is the
          // thing this harness exists to prevent. Under the same --profile
          // (see reloadConfig), and through the session's trust decision.
          const pin = (state.credentialPin ??= pinCredentials(state.config));
          const { config: fresh, held } = holdCredentials(pin, reconfigure(reloadConfig(config)));
          state.config = fresh;
          const heldLine = heldNotice(held);
          if (heldLine) console.log(paint(ui0, "yellow", `  ${heldLine}`));
          const kept = state.sandboxPin ? describeLoosening(state.sandboxPin, fresh) : [];
          if (kept.length > 0) console.log(paint(ui0, "yellow", `  ${sandboxKeptNotice(kept)}`));
          console.log(
            `\n  ${paint(ui0, "green", "✓")} ${paint(ui0, "bold", pickedRole)} → ` +
              `${modelTag} @${pickedEndpoint}`
          );
          console.log(
            paint(ui0, "gray",
              `  ${target.label} written` +
                (target.profile ? ` (profile "${target.profile}" governs ${pickedRole})` : "") +
                (mirrored ? `, and ${mirrored.label} to match` : "") +
                ` · surface now ` +
                `${recomputeManifest(fresh.gnomonDir).surface_hash.slice(0, 16)}…`)
          );
          continue;
        }

        const isRemoteCmd = /^\/remote(?:-control)?\b/i.test(input.trim());
        const capturedLines: string[] = [];
        const origLog = console.log;
        if (state.liveBridge && !isRemoteCmd) {
          console.log = (...args: unknown[]) => {
            origLog(...args);
            capturedLines.push(args.map((a) => String(a)).join(" "));
          };
        }
        let handled = false;
        try {
          handled = processCommand(input, state);
        } finally {
          console.log = origLog;
        }
        if (handled) {
          if (state.liveBridge && capturedLines.length > 0) {
            state.liveBridge.emit({ type: "notice", text: capturedLines.join("\n").trim() });
            state.liveBridge.updateStatus({
              role: state.currentRole,
              model: routeRole(config, state.currentRole).model,
            });
          }
          if (state.pendingCommandWait) {
            await state.pendingCommandWait;
            state.pendingCommandWait = undefined;
          }
          continue;
        }
        // A role prefix (`/plan do the thing`) is a real turn. Anything else
        // starting with "/" is a mistyped command: sending it to the model
        // burned a slow turn on a typo like "/helpo".
        const roleNames = listRoles(config);
        const isRoleTurn = roleNames.some((r) => input.startsWith(`/${r} `));
        if (!isRoleTurn) {
          const typed = input.slice(1).split(/\s+/)[0];
          const known = [
            "help", "roles", "role", "profiles", "context", "reset",
            "meta", "think", "manifest", "clear", "quit",
            "explain", "reflect", "models", "tools", "endpoints",
            "skills", "session", "mode",
          ];
          const near = known.filter(
            (k) => k.startsWith(typed.slice(0, 3)) || typed.startsWith(k.slice(0, 3))
          );
          const ui0 = uiOf(state);
          console.log(
            paint(ui0, "yellow", `\nUnknown command: /${typed}`) +
              (near.length ? paint(ui0, "gray", `  did you mean /${near.join(", /")} ?`) : "")
          );
          console.log(paint(ui0, "gray", "/help lists everything."));
          console.log(
            paint(
              ui0,
              "gray",
              `To send this to the model, drop the leading slash.`
            )
          );
          continue;
        }
      }

      const choice = await chooseTurnRole(state, input, {
        log: (line) => console.log(line),
        // A non-TTY has nobody to ask; chooseTurnRole stays and says so.
        suggest: process.stdin.isTTY ? suggestRole : undefined,
      });

      const ui = uiOf(state);
      // Run the turn: model, tools, approvals, until it answers in prose.
      const progress = new Progress(ui);
      activeProgress = progress;
      // Scope check: a standing approval given for one turn ends with it.
      approveRestOfTurn = false;
      menu.clear();
      const controller = new AbortController();
      cancelTurn = () => controller.abort();
      let done: SessionTurn;
      const boxT = boxOf(state);
      if (boxT) console.log(panelHeader(boxT, { role: choice.role, model: routeRole(config, choice.role).model }, liveColumns(boxT)));
      state.liveBridge?.updateStatus({
        busy: true,
        role: choice.role,
        model: routeRole(config, choice.role).model,
      });
      try {
        done = await runSessionTurn(state, choice.role, choice.input, choice.prefixed, {
          approve,
          standingApproval: () => approveRestOfSession || approveRestOfTurn,
          signal: controller.signal,
          audit,
          surfaceHash,
          shadow: shadowFor(config),
          persist,
          log: (line) => {
            state.liveBridge?.emit({ type: "trace", text: line });
            console.log(boxT ? tintRows(boxT, railLine(boxT, line), liveColumns(boxT)) : line);
          },
          ...(boxT
            ? {
                print: (line: string) => {
                  state.liveBridge?.emit({ type: "trace", text: line });
                  progress.print(tintRows(boxT, railLine(boxT, line), liveColumns(boxT)));
                },
              }
            : {}),
          progress,
          reconfigure,
          live,
        });
      } finally {
        cancelTurn = null;
        activeProgress = null;
        state.liveBridge?.updateStatus({
          busy: false,
          role: state.currentRole,
          model: routeRole(config, state.currentRole).model,
        });
      }
      const { exchange, systemPrompt } = done;
      if (state.liveBridge) {
        const { think, answer } = splitThinking(exchange.output);
        state.liveBridge.emit({
          type: "assistant",
          role: exchange.role,
          model: exchange.model,
          text: answer || exchange.output,
          ...(think ? { reasoning: think } : {}),
          ...(exchange.usage
            ? { tokens: { prompt: exchange.usage.input, completion: exchange.usage.output } }
            : {}),
          elapsedMs: exchange.duration_ms,
        });
      }
      if (boxT) printExchangeBoxed(exchange, ui, boxT);
      else printExchange(exchange, ui);

      // Fold anything the window has shed. After the turn, not during it, so
      // the cost lands between turns rather than inside one.
      const compacted = await compactSession(state, systemPrompt, (line) =>
        console.log(paint(ui, "gray", `  [context] ${line}`))
      );
      if (compacted.notice) console.log(paint(ui, "yellow", `  [context] ${compacted.notice}`));
      if (compacted.problem) {
        console.log(paint(ui, "yellow", `  [context] ${compacted.problem}`));
      } else if (compacted.folded > 0) {
        console.log(
          paint(
            ui,
            "gray",
            `  [context] folded ${compacted.folded} turn(s), reclaimed ~${compacted.reclaimed} tok`
          )
        );
        // The summary and the folded flags are part of the conversation now.
        persist();
      }
    }
  } finally {
    // Both of these, on every exit path. MCP servers are child processes, and
    // an un-killed child keeps node's event loop alive with nothing left to
    // run -- so `gnomon prompt` on a surface declaring one never came back
    // from /quit. The loop had exited; the terminal was simply hung, with no
    // output to say why, and each hung session left another orphaned server
    // behind. Closing on readline's "close" event was not enough: that event
    // does not fire on this path, and cleanup that depends on which way the
    // user left is cleanup that will be missed.
    releaseSignals();
    if (state.remoteSession) {
      try { state.remoteSession.child.kill("SIGINT"); } catch {}
      state.remoteSession = undefined;
    }
    if (state.liveBridge) {
      await state.liveBridge.close();
      state.liveBridge = undefined;
    }
    state.mcp?.close();
    state.mcp = undefined;
    rl.close();
  }

  // /quit has always exited 0 straight away, and it still does, but only
  // after the trail is sealed and the finally above has run. Returning instead
  // would leave the exit to whatever else still holds the event loop, and on a
  // terminal stdin is still open.
  if (quitByCommand) process.exit(0);
}
