/**
 * gnomon-core: Core library
 *
 * Exports:
 * - Config resolution from .gnomon/ tree
 * - Session model and lifecycle
 * - The live agent loop — `prompt_loop.ts:runAgenticTurn`
 *
 * There was a second, unwired agent loop here — `agent.ts`, with an
 * `ExtensionHost`, a `HookPhase` enum and its own tests — exported from this
 * file and called by nothing, on any turn, in any session. Removed 2026-09-05.
 * See the CHANGELOG entry: it is a breaking export change, and the reason it
 * went is that `.gnomon/extensions/` left the surface hash the day before, so
 * the directory the host existed to read is now inert in both directions too.
 *
 * No TUI dependencies — pure logic layer.
 */

export * from "./config.js";
export * from "./sigv4.js";
export * from "./endpoint_auth.js";
export * from "./openai_responses.js";
export * from "./secrets_in_root.js";
export * from "./git_safe.js";
export * from "./root_fs.js";
// Whether a relative path leaves its base: `..` as a component, not a name
// that starts with two dots (`.gitignore`'s temp file, `..data`).
export * from "./rel_path.js";
// The endpoint's context window, read from its listing for
// `max_context_tokens = "auto"` (CONTRACTS.md §24).
export * from "./context_window.js";
export * from "./session.js";
export * from "./prompt_loop.js";
// Observation masking and the environment bootstrap: opt-in context hygiene,
// pure functions the loop calls only when the surface declares them.
export * from "./context_hygiene.js";
// The per-call mediator record: what each model request carried and what came
// back (docs/CONTRACTS.md §29).
export * from "./mediators.js";
// The completion gate (`[verify] completion_gate`): checklist, required check
// and read-only reviewer at the end of a turn (docs/CONTRACTS.md §30).
export * from "./completion_gate.js";
export * from "./verify_outcome.js";
export * from "./verify_probe.js";
// The finish gate (`[verify] finish_gate = "v2"`): task verbatim, caveat
// audit, claims against evidence, targeted checks. CONTRACTS.md §33.
export * from "./finish_gate.js";
// Deliverable-first time notes (`[turn] deliverable_first`, under --deadline):
// the task's named outputs that do not exist yet, in the time note.
export * from "./deliverable_first.js";
// Checkpoint, then grind (`[turn] continue_after_answer`, under --deadline):
export * from "./checkpoint_grind.js";
export * from "./think_cap.js";
// The sweep knobs: reasoning effort, sampling passthrough, the environment
// snapshot, the todo gate, the edit variant and the package-index allowlist,
// each opt-in (docs/CONTRACTS.md §32).
export * from "./sweep_knobs.js";
// The degradation contract: every way this harness carries on with less than
// it declared, and the record each one writes. Read by
// `benchmarks/degradation-contract`, which measures the declaration against
// behaviour rather than keeping its own copy of the list.
export * from "./degradation.js";
// `gnomon chaos`: a fault-injecting endpoint and the suite that scores whether
// each injected fault was announced. Loaded by nothing in the turn loop.
export * from "./chaos.js";
export * from "./chaos_suite.js";
export * from "./render.js";
export * from "./tools.js";
// `[approval] after_refusal`: after a refusal, a call naming what was refused
// goes to a person even under a standing approval (GV13).
export * from "./after_refusal.js";
// How bash_deny, bash_allow and network = false read a shell command: as the
// shell will run it, not as text. An intent filter, not containment.
export * from "./shell.js";
// The test-must-fail-first re-run, shared by the turn loop and `gnomon check`.
export * from "./must_fail_first.js";
// `gnomon check`: the same rules, asked of a change another harness made.
export * from "./check.js";
export * from "./policy_lint.js";
export * from "./harness_signature.js";
// `gnomon guard`: the same rules, asked of one tool call another harness is about to make.
export * from "./guard.js";
export * from "./transcripts.js";
export * from "./skills.js";
export * from "./skill_export.js";
export * from "./record_guard.js";
export * from "./record_tamper.js";
export * from "./run_lock.js";
// A turn's record on disk while it runs, and the signals that flush it.
export * from "./live_record.js";
export * from "./skill_mine.js";
export * from "./skill_use.js";
export * from "./skill_trial.js";
// `gnomon eval`: the trial's cells, for a profile or a surface instead of a skill.
export * from "./eval.js";
export * from "./attempts.js";
export * from "./task_graph.js";
export * from "./audit.js";
// The inbox: work items an operator flags for a harness (`gnomon inbox`).
export * from "./inbox.js";
// Proposals (the one path by which the surface changes itself) and governed memory.
export * from "./proposals.js";
// `gnomon improve`: mine, propose, probe, compose, and the declared policy that may accept (CONTRACTS.md section 59).
export { agentReason, decisionContext } from "./agent_context.js";
export * from "./improve_lint.js";
export * from "./improve_policy.js";
export * from "./failure_attribution.js";
export * from "./incident_trials.js";
export * from "./improve_mine.js";
export * from "./improve.js";
export * from "./ablate.js";
export * from "./sequential_eprocess.js";
export * from "./memory.js";
// [audit.anchor]: sealed heads copied to a witness the trail's writer cannot
// rewrite (a remote ref, an RFC 3161 authority, an operator command).
export * from "./anchor.js";
export * from "./rfc3161.js";
// Provenance. Not exported until 2026-09-03, which is why the CLI's own help
// banner carried a hardcoded version literal instead: the function that knows
// which build is running was not reachable from the package that prints it.
export * from "./build.js";
// The decision-model shadow: log-only records for agentcenter's readout.
export * from "./shadow.js";
// The stall detectors (LP5): log-only counters and `stall_signal` records,
// and the same module benchmarks/analysis/stall_replay.mjs runs over trails.
export * from "./stall_signals.js";
export * from "./session_store.js";
export * from "./explain.js";
export * from "./credentials.js";
export * from "./loops.js";
// Workspace trust: whether this machine's user accepted what a surface grants.
export * from "./trust.js";
// Governance levels per role, read by `gnomon security` (the posture report),
// and where they fall short of prevent (governance_off, `gnomon guard status`).
export {
  DEFAULT_SECRET_PATHS,
  GOVERNANCE_FIX,
  GOVERNANCE_LEVEL_SOURCES,
  GOVERNANCE_RULES,
  UNDECLARED_OFF,
  declaredRuleNames,
  governanceGapLine,
  governanceGaps,
  resolveLevels,
  resolveProtectedPaths,
  resolveRuleLevel,
  resolveUngovernedLevel,
  type GovernanceGaps,
  type GovernanceLevelSource,
  type GovernanceLevels,
  type GovernanceRule,
  type ResolvedLevel,
} from "./governance.js";
// The tool definitions a model was offered, hashed, and MCP servers' tools
// against this machine's pins (GV10).
export * from "./tools_hash.js";
// `gnomon acp`: the Agent Client Protocol server. A transport for the same
// session turn the terminal runs (prompt_loop.ts:runSessionTurn), nothing more.
export * from "./acp.js";
export * from "./checkpoint.js";
export * from "./team_board.js";
export * from "./notify.js";
export * from "./recipes.js";
export * from "./computer_use.js";
export * from "./browser_policy.js";
export * from "./policy_bundle.js";
export * from "./semantic_diff.js";
export * from "./ablate_sequential.js";
export * from "./network_monitor.js";
export * from "./live_bridge.js";
export * from "./sim_memory.js";
export * from "./side_ops.js";
export * from "./routing_sim.js";
export * from "./etp_frame.js";
