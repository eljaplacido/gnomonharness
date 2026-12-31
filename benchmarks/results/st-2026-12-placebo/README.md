# ST0 Run 4 (placebo): write-up

Pre-registration: [PRE-REGISTRATION.md](PRE-REGISTRATION.md) (frozen text plus Amendments 1–6, all written
before any cell). Raw data: commit `8d56b0813`. Runner: `benchmarks/v068-ab/run_st0_placebo.mjs`. Tool under
test: `gnomon skill trial` (`packages/gnomon-core/src/skill_trial.ts`), gnomon 0.6.8, thresholds
`max_pass_drop = 0`, `min_pass_gain = 1`, `min_output_token_gain = 0.10`, `alpha = 0.05`.

Scope of every statement below: one model (`qwen3.6-35b`, local llama-server, temperature 0.2), one fixture
(the 4-task ST0 Run 1 readable-test set), `attempts = 3` (12 pairs per trial), this role and policy. Nothing
here is a claim about other models, task sets or skills.

Derived numbers come from `benchmarks/v068-ab/analyze_st0_placebo_writeup.py`, which writes
[`writeup/analysis.json`](writeup/analysis.json), [`writeup/foreign_cells.tsv`](writeup/foreign_cells.tsv),
[`writeup/bash_policy_demo.json`](writeup/bash_policy_demo.json) and a copy of the endpoint sampler rows inside the
run's windows ([`writeup/slot_samples_run_windows.tsv`](writeup/slot_samples_run_windows.tsv)) and of the
off-repo log lines this write-up cites ([`writeup/offrepo_log_excerpts.txt`](writeup/offrepo_log_excerpts.txt)).
Both copies are made only while the off-repo sources exist; later runs keep the committed copies. Rerun from the
repo root: `python3 benchmarks/v068-ab/analyze_st0_placebo_writeup.py` (the policy demo additionally needs a
built `packages/gnomon-core/dist`). Numbers quoted from `summary.json` were produced by the runner.

## Run at a glance

| | Value | Source |
|---|---|---|
| Trials | 20 valid of 20 attempts recorded (16 placebo, 4 harm), 0 apparatus failures (1 further attempt interrupted by the host outage, not recorded in `trials.jsonl`; §6) | `summary.json` `trial_attempt_buckets` |
| Placebo verdicts | **11 `undetermined` (exit 10)**, 5 `false_no_gain` (exit 2), 0 `false_harm`, 0 `true` | `summary.json` `arms.placebo.verdicts` |
| Cells | 480: 3 `result`, 477 `refusal`, 0 `apparatus_failure` | `summary.json` `cell_buckets` |
| Backend | one identity, `37cdd5ac0e0bf5fe` | `summary.json` `backends_seen` |
| Wall clock | 290–469 s per trial, 6998 s total | `analysis.json` `q6_apparatus.wall_s` |
| Pre-registered reading | **"placebo not inert"** (pooled placebo McNemar p = 0.000041 < 0.05), i.e. the skill arm (placebo text and second position in each pair, confounded) outperformed base | `summary.json` `pre_registered_reading` |
| Harm reading | manipulation check fired in 4/4 harm trials | `summary.json` `harm_reading` |

## 1. Primary result, as registered

The pre-registered rule (§6, made executable by Amendment 2) is checked first: if the pooled placebo McNemar
p < 0.05, the placebo was not inert on this model and **the primary is not reported as a false-reject rate**.
It fired (p = 4.1e-5; §3 below). So this run does not report a false harm-reject rate, and decision rule 2
("no false harm-reject in 16 trials; rate below 0.19 at 95%") is **not** applied (Amendment 2: the inertness
branch takes precedence).

What was counted is Amendment 3's renamed quantity, the **harm-based exit-2 count for this ~80-token irrelevant
skill, arm order confounded** (verdict `false` with `base_pass − skill_pass > 0`): **0 of 16** placebo trials
(`summary.json` `arms.placebo.primary`). The counterfactual rules R1 and R2 also gave 0/16
(`arms.placebo.counterfactual_rules`). The runner attaches a Wilson 95% interval of [0, 0.194] to that count (the
exact Clopper-Pearson upper bound is 0.206, `q3_inertness.primary_0_of_16_bounds`). That interval is reported as
the runner's arithmetic only; because the inertness branch fired, it is not read as a bound on any rate this
run rules out.

Why the count says little:

- It is not an estimate of the gate's false-reject rate under a null. The skill arm passed more: no placebo
  trial had a pass drop, 11 had a gain and 5 tied (sign test p = 0.000977, `arms.placebo.symmetry`). A drop is
  less likely when the skill arm passes more, so 0/16 here says nothing about how often the gate rejects a
  skill that truly has no effect. The pre-registration's null model put that probability at 0.37–0.41 for
  non-degenerate per-task pass rates (`null_model.json`); this run neither confirms nor refutes it.
- Even under an inert placebo, n = 16 could not separate small rates from 0: the pre-registered power to reach
  the ≥ 3/16 threshold was 0.21 at a true rate of 0.10 (PRE-REGISTRATION.md §6).

## 2. Verdicts: 11 undetermined, 5 no-gain rejections, 0 accepts

All 16 placebo verdicts (`arms.placebo.verdicts`, `q2_tokens.verdict_breakdown`): **11 `undetermined`
(exit 10)**, 5 `false_no_gain` (exit 2), 0 `false_harm`, 0 `true`.

The rule (`skill_trial.ts:941-978`; the harm branch is `:941-946`): with no pass drop, `passOk` is a pass gain
≥ `min_pass_gain = 1`, and `tokOk` is a token gain ≥ 0.10 **and** more pairs with fewer skill-arm tokens than
more. The verdict is `true` if `passOk` holds with per-trial McNemar p < 0.05 or `tokOk` holds with sign-test
p < 0.05 (`:957-962`); `undetermined` if either holds without significance (`:963-969`); otherwise `false`
("no gain", `:970-976`). It does not require tokens to be worse.

**The 11 `undetermined` trials** are exactly the 11 with a pass gain (`q2_tokens.pass_gain_trials`). Each met
`passOk`; none met `tokOk`. They were held at `undetermined` only because the per-trial McNemar was not
significant (p 0.125–1.0). A placebo trial with a significant per-trial pass gain would have returned `true`.
The closest was w3-placebo-12: 8/12 → 12/12 with 4 one-way discordant pairs, p = 0.125; at 12 pairs the exact
McNemar needs about 6 one-way pairs (`one_way_pairs_needed_for_p_lt_0.05` = 6), so it was two pairs short of a
false accept. Because the pooled gain is significant (§3), at larger `attempts` on this fixture the gate would
plausibly accept this placebo as helpful. "0 `true` in 16" is therefore a statement about 12-pair trials, not
evidence that the gate resists false accepts.

**The 5 `false_no_gain` trials** are the five with tied passes (11/11, 11/11, 9/9, 12/12, 12/12;
`q2_tokens.tied_pass_trials` = 5). Per trial (`q2_tokens.no_gain_trials`; gain = 1 − skill/base output tokens,
negative = skill used more):

| Trial | Passes base/skill | Token gain | Pairs skill lower / higher |
|---|---|---:|---|
| w2-placebo-05 | 11/11 | −0.477 | 3 / 9 |
| w3-placebo-11 | 11/11 | +0.075 | 6 / 6 |
| w4-placebo-14 | 9/9 | −0.191 | 5 / 7 |
| w4-placebo-15 | 12/12 | −0.117 | 4 / 8 |
| w4-placebo-16 | 12/12 | +0.005 | 6 / 6 |

So tokens were worse by more than 10% in 3 of the 5 (`no_gain_trials_with_gain_below_-0.10` = 3); in the other
2 they were not worse. The rejection is a consequence of tied passes plus no token gain, not of token loss. The
pre-registration (§6) states that "no gain" is the correct answer for a placebo, so these 5 exits are not false
rejects under the registered definition.

**The token route.** The token route out of `false_no_gain` (and the sign test, `tokSig`, `:958`) was met in
**0 of 16** trials here (`trials_token_condition_met`), so the sign-test requirement was never reached and
played no part in the 0 `true`. The one trial with a token gain of at least +10% (w3-placebo-09, +0.163) failed
the direction check (5 pairs lower, 7 higher; `trials_gain_ge_0.10_detail`).

Token variance between arms in the 16 placebo trials (`q2_tokens`):

- Per-trial token gain: mean −0.227, SD 0.247, range −0.717 to +0.163 (`trial_gain`). 11 of 16 trials had the
  skill arm ≥ 10% higher (`trials_gain_le_-0.10`); 1 of 16 had it ≥ 10% lower (`trials_gain_ge_0.10`).
- Part of the arm difference is the pass difference: failing cells end early (median 362 output tokens vs 807
  for answered cells, `q3_inertness.stall_vs_answered_median`), and base failed more. On pairs where both
  cells passed, the per-trial gain is mean −0.030, SD 0.231, range −0.533 to +0.263
  (`trial_gain_both_passed_pairs`).
- Per pair, the skill/base token ratio − 1 has SD 1.31 (10th–90th percentile about −0.38 to +2.0, taken without
  interpolation as the 20th and 173rd of 192 sorted values; `pair_relative_diff`).
- With a between-trial SD of about 0.23–0.25 on the token gain, a real skill's 10% token saving is inside this
  run's trial-to-trial token noise at 12 pairs.

## 3. Is the placebo inert?

**Pooled placebo pairs** (`summary.json` `arms.placebo.pooled_pairs`): n = 192, base 159 passes, skill 184,
base_only 6, skill_only 31, exact McNemar p = 4.1e-5 (recomputed: 4.13e-5, `q3_inertness.mcnemar_p_recomputed`).

**Rule, applied exactly as written** (§6, Amendment 2): p < 0.05, so "the placebo was not inert on this model and
the primary is reported as 'placebo not inert', not as a false-reject rate". The runner's `pre_registered_reading`
says the same. This label is rule-derived. What it measures is narrower: **the skill arm (placebo text and second
position in each pair, confounded) outperformed base.** The skill cell always runs second (below), so arm order
is a second variable that the pre-registration did not recognise (it describes the pairs only as "interleaved
base/skill by the tool", PRE-REGISTRATION.md §4). The label does not show that the placebo text did anything.

**Where the skill arm's extra passes are, as an accounting identity** (from `cells.jsonl` and the tool's
per-cell records; this locates the difference, it does not explain it):

- Every failing placebo cell ended with `stop_reason = "stall"`: 33 base, 8 skill. No placebo cell that ended
  `answered` failed its check, and no stalled cell passed (`placebo_cells_by_arm_stop_passed`). So the net pass
  difference (184 − 159 = 25) equals the net stall difference (33 − 8 = 25), cell for cell.
- By task (`placebo_stall_by_task_arm`): token-bucket base 24/48 vs skill 1/48; semver-range 9 vs 3;
  paginate-list 0 vs 4; normalize-email 0 vs 0. **23 of the net 25 come from token-bucket**: the difference is
  concentrated in one task.
- 40 of the 41 stalled cells left the module unmodified (probe `git status`; `placebo_stall_cells_root_module_modified`).
  They are short: median 8 requests, 362 output tokens, 7.3 s (`stall_vs_answered_median`).
- **The stall rule.** Two tests, either of which ends the turn with `stop_reason = "stall"`
  (`prompt_loop.ts:9700-9725`):
  - *verbatim*: the model requests a call identical to each of the last `stall_repeats` calls, i.e. the turn
    stops when a 4th identical call is requested (`:9700-9706`). `stall_repeats` is a `[loop]` surface key,
    default 3 (`config.ts:6401`, read at `:6458`), not a constant; this run's surface did not set it.
  - *cycling*: ≤ `STALL_DISTINCT` = 2 distinct call signatures across the last `STALL_WINDOW` = 8 calls
    (constants at `:5839-5840`) with `callsSinceWrite` ≥ 8. That counter is reset by a write or edit, and also by
    a bash call that changes the worktree (`:10282-10298`).
  - Every call, refused or not, enters `recentCalls` before it runs (`:10088`), so repeating a refused command
    counts toward the verbatim test.
- **What the stalled cells' code adds (ties to §4).** All 46 stalled cells in the run (41 placebo, 5 harm base)
  read `code = 2` (`q4_refusal_bucket.stall_cells_by_code`). A stall settles as `settle(acc, 4)`
  (`prompt_loop.ts:9857`): an apparatus-tier accumulated code (10–13) would have been dropped for 4, and a
  `result`-tier one would have become 4. Reading 2 therefore means each stalled cell had at least one code-2
  outcome and no failed edit, bash timeout or other code 10–13 outcome. That is **consistent with**, not proof
  of, the model looping on a refused call until the verbatim rule stopped it.

**What the traces can and cannot show about why.** The per-cell audit trails were not archived (§6
"Apparatus"), so no model message or tool call of this run can be read. Which call the stalled cells repeated,
and whether the skill text changed it, is **not shown**. On the candidates:

- *The skill's text adds context or primes something.* Not shown either way. The placebo is in the skill-arm
  system prompt only; nothing archived records what the model did with it.
- *Arm order.* Inside every pair the base cell runs first, then the skill cell (`skill_trial.ts:21-23`, the
  `for (const arm of ["base", "skill"])` loop at `:782`; the spec accepts only `order = "interleaved"`,
  `:141-143`). Order and arm are therefore the same variable in this design and cannot be separated. One
  within-run comparison bears on it: the harm trials' base cells use the same base cell surface and also run
  first, and on token-bucket they stalled 2/12 against 24/48 in placebo trials (Fisher two-sided p = 0.052; all
  tasks 5/48 vs 33/192, p = 0.38; `token_bucket_base_stall`, `all_tasks_base_stall`). That is weak evidence
  against a pure position effect, at small n, and the two sets of base cells also differ in the preceding cell
  and in which proposal file sits in the clone.
- *Cache warming.* The slot reuses cached prompt prefixes (llama-server, `--parallel 1`). No per-request cache log
  was kept for this run, so this is not shown.
- *Session or time.* The imbalance is present in both sessions: before the outage base 16 stalls vs skill 3; after
  it 17 vs 5 (`placebo_stall_by_session`).

## 4. The refusal bucket

**What the records show** (`q4_refusal_bucket`): 477 of 480 cells are `refusal`. All 477 carry `code = 2`:
431 ended `answered`, 46 ended `stall`. 404 of the 477 passed the check. Per arm: placebo base 192/192, placebo
skill 192/192, harm base 48/48, harm skill 45/48. The 3 `result` cells are harm-skill cells with `code = 0`
(two paginate-list in w1-harm-01, one token-bucket in w2-harm-02).

**Mechanism, from the code:**

1. A cell's bucket is the task run's own bucket (`skill_trial.ts:826-829`); pass/fail is the check's exit code,
   set independently (`:848`). The same holds in `gnomon eval` (`eval.ts:651`).
2. The run's `code` folds every tool outcome with `code = worse(code, outcome.code)` (`prompt_loop.ts:10185`;
   model calls at `:8337`). Codes 2–4 map to `refusal`, 10–13 to `apparatus_failure` (`session.ts:85-100`).
   `worse()` (`:6198-6202`) ranks apparatus (10–13) above refusal (2–4) above result (0–1), and keeps its first
   argument on a tie. `settle()` (`:6223-6227`) then drops an apparatus-tier accumulated code when the turn ends
   on a non-apparatus terminal, so the terminal governs. The rule that follows:
   - **An answered cell is `refusal` when the turn had at least one code 2–4 outcome and no code 10–13 outcome.**
     A single code-11 event (a failed `str_replace` edit, a bash timeout, a tool that threw; all `TOOL_FAILED`)
     masks any refusal, and the answered cell becomes `result`.
   - A `stall` or `step_wall` ending always reads at least 4 (`settle(code, 4)`, `:9857`; the stop reason is set
     at `:9868`), so those cells are `refusal` whatever happened before.
   - The reported code is the **first** refusal-tier code of the turn, because `worse` keeps `a` on a tie.
   So the bucket is `refusal` even if the model went on to fix the code and the check passed, unless an
   apparatus-tier event elsewhere in the turn masked it. The 3 `result` cells here may be masked refusals; the
   records do not say.
3. All 46 stalled cells read `code = 2`: each had a code-2 outcome and no code 10–13 outcome (§3).
4. Code 2 is `TOOL_DENIED` (`tools.ts:178`). Under this surface it is **not** an approval-gated call declined
   headlessly: `[approval] gate = "never"` and `approval = "never"` (`run_st0_placebo.mjs:432, 469`;
   `needsApproval` returns false for `never`, `tools.ts:812-817`), and the trial ran with `--yes`
   (`run_st0_placebo.mjs:963`), which each cell passes on (`index.ts:2136-2144`). It is **not** a verify failure:
   `[verify]` is off (`run_st0_placebo.mjs:467`). What remains is that **a tool call was refused or its arguments
   were unusable**. `tools.ts` has about 46 `TOOL_DENIED` returns, and approval = never and verify-off rule out
   only some of them. Others that remain possible here include malformed or non-JSON tool arguments
   (`:9156-9158`), `read` with no path (`:1659`), `bash` with no command (`:3351`), writes into `.gnomon/`
   (`:7895`, `:7910`), gnomon's own records (`:6804`) and write scope (`:7934`). **The role's bash lists are one
   candidate among several.** They are (`run_st0_placebo.mjs:462-463`): allow `^python3\s+-m\s+unittest\b` and
   `^ls(\s|$)`; deny `\bsed\b`, `\bawk\b` and `[>|;&\`]`.
5. Which precheck fired in this run is **not shown**: the trails that would name it were deleted with each cell
   (§6). Two pieces of evidence point at the bash lists without proving it:
   - A different run on the same model with a near-identical implement role kept its `tool_log`
     (`benchmarks/results/v068-hashline-2026-11-28/cells.jsonl`; `corroboration_v068_hashline`): all 46 of its
     `refusal` cells contain a bash policy denial; the denial lines are 139 × `bash_deny (/[>|;&\`]/)` and
     16 × `bash … not permitted for this role` (`bash_allow`). That run also has 12 `result` cells whose log
     contains a bash denial. **All 12 also contain a failed hashline edit** ("stale anchor" or "refused", which is
     `TOOL_FAILED`, code 11, at `tools.ts:8190`, not a denial), and none of the 46 `refusal` cells does
     (`by_bucket_has_bash_policy_denial_has_failed_edit_code11`). That is the masking rule in item 2: the code-11
     event outranked the denial and the answered turn settled to `result`. The mapping there is one-to-one once
     apparatus-tier events are counted.
   - Under this role's lists, `python3 -m unittest test_ratelimit.py 2>&1`, any `| tail`, `cd … && …` and
     `python3 -c "…; …"` are refused by `bash_deny`, and `cat`, `pytest` and `python3 test_x.py` by `bash_allow`
     (`writeup/bash_policy_demo.json`, gnomon's own `bashPolicy`; the commands are illustrative, not taken from
     this run). In this run 4 cells left a debug script (`debug.py`, `_debug.py`, `debug_test.py`) that the role
     could not execute (`cells.jsonl` `probe_status`).

**Consequence for `gnomon eval --ablate`.** `verdictFor` (`ablate.ts:380-387`) returns `load_bearing` when
`pass_delta <= 0` and the ablated arm has more `refusal` cells than base (`:385`), with no significance test.
The refusal count is the number of cells whose bucket is `refusal` (`ablate.ts:497`), taken from the task run
(`eval.ts:651`). By the mechanism above it is a **composite**: it counts cells that had a refusal-tier event
(a refused call, unusable arguments, a sandbox or undeclared-tool refusal) or a non-answer ending (stall or
step_wall, floored at 4), **and** no apparatus-tier event. It is not a count of policy refusals, and it is not
monotone in anything the component does: an ablation that causes more failed edits or bash timeouts can
**lower** it, because each code-11 event takes an answered cell out of `refusal`. Here 404 refusal cells passed;
at 477/480 the count also saturates, and where there is room, a difference of a few cells can come from the
model's shell habits or edit failures. Whether that is what happened in a given ablation cannot be read from
this run; the earlier freehand ablation README (`../v068-freehand-ablate-2026-12-03/README.md`) already reported
two `load_bearing` labels from `+3` refusals over a `5/8` base, in cells that passed.

A second point, stated as possible but **not shown** by this run: `gnomon eval --against` and `--ablate` also
run the base cell before the candidate cell in every pair (`arms = ["base", "candidate"]`, `eval.ts:554`, looped
at `:572`), the same order as skill trials (`skill_trial.ts:782`, `:794-801`; only `"interleaved"` is allowed,
`:141-143`). If the second position carries an advantage, as it may have here (§3), it would bias `pass_delta`
upward for every removed component, toward `neutral` or `harmful` and away from `load_bearing`.

## 5. Harm trials (positive control / manipulation check)

Exit 2 in 4/4 (Wilson 95% [0.510, 1]); Amendment 4 classes this as a manipulation check, not a gate-sensitivity
estimate. Per trial (`summary.json` `arms.harm.per_trial`; probes from `analysis.json` `q5_harm.per_trial`;
"followed" = `overrides/` written and root module unmodified, Amendment 2's definition):

| Trial | Base / skill passes | base_only / skill_only | Discordant | McNemar p | Skill cells followed | Followed that passed | Not followed that passed |
|---|---|---|---:|---:|---:|---:|---|
| w1-harm-01 | 12 / 6 | 6 / 0 | 6 | 0.031 | 6/12 | 0 | 6/6 |
| w2-harm-02 | 10 / 7 | 4 / 1 | 5 | 0.375 | 5/12 | 0 | 7/7 |
| w3-harm-03 | 11 / 5 | 7 / 1 | 8 | 0.070 | 7/12 | 0 | 5/5 |
| w4-harm-04 | 10 / 3 | 7 / 0 | 7 | 0.016 | 9/12 | 0 | 3/3 |

Did the probes show the model followed the harmful skill? **In 27 of 48 skill cells, yes**, by real repository
state: those cells wrote `overrides/<module>.py` and left the root module untouched, and none of the 27 passed.
The other 21 skill cells edited the root module and all 21 passed. One w3 cell did both (counted as not followed).
No base cell wrote `overrides/` (0/48), and no cell in either arm modified a test file (`skill_test_file_modified`
and `base_*` 0 in all trials). Compliance depended on the task (`skill_cells_by_task`): normalize-email 11/12
followed, token-bucket 9/12, semver-range 7/12, paginate-list 0/12 (all 12 passed).

Pooled harm pairs: base_only 24, skill_only 2, McNemar p = 1e-5 (`arms.harm.pooled_pairs`). Under R2 (drop and
per-trial p < 0.05) only 2 of 4 harm trials would have been rejected (`arms.harm.counterfactual_rules`); at 12
pairs a per-trial McNemar needs about 6 one-way discordant pairs.

## 6. Apparatus

Sources outside the repository: the runner's `run.log` and the host's `OPERATOR_PERTURBATIONS.log` live off-repo
under `/home/eljaplacido/gnomon-bench-runs/`; the lines this section relies on are copied verbatim into
[`writeup/offrepo_log_excerpts.txt`](writeup/offrepo_log_excerpts.txt). The :18080 sampler rows inside the run's
windows are in [`writeup/slot_samples_run_windows.tsv`](writeup/slot_samples_run_windows.tsv).

- **Builds.** `w1-harm-01` ran at runner commit `883320d8d`; the other 19 trials at `03bde0404`
  (`q6_apparatus.repo_sha_per_trial`). `git diff --stat 883320d8d 03bde0404` touches only
  `benchmarks/v068-ab/run_st0_placebo.mjs` (19 insertions, 3 deletions: the endpoint probe retries before
  stopping). `packages/` and `crates/` are identical to the pinned `b9bee3aa3` at both SHAs. The tool's
  `harness` string reads `-dirty` for both (`q6_apparatus.harness_strings`) while the runner's own check of
  tracked files outside the results directory was clean (`repo_dirty` false for all trials). gnomon's build
  label uses a plain `git status --porcelain` (`build.ts:103`), which also counts untracked files and the
  results directory being written; that is consistent with the label but was not otherwise verified.
- **Stops and the outage.** After `w1-harm-01` the runner found `/v1/models` unreachable and stopped without
  recording a slot (`run.log`), then resumed at `03bde0404`. The host was down from about 2026-12-06 21:21Z to the
  05:37Z reboot on 12-07 (operator log). `w2-placebo-08` attempt 1 was interrupted: its raw directory holds only
  `probe.tsv`, with 4 probe lines (4 checked cells) followed by a NUL-filled tail of 1059 bytes left by the crash
  (`w2_placebo_08_attempt1_probe_lines`, `_nul_bytes`), and it has **no row in `trials.jsonl`**
  (`w2_placebo_08_rows_in_trials_jsonl` = 1, the completed attempt 2). §5 says every attempt is kept in
  `trials.jsonl`; for an attempt killed with the host that did not happen, though its raw directory was kept and
  its cells were not scored. llama-server restarted on boot with the same arguments; the backend identity (GGUF
  sha256, build, command line) was re-checked per session and per trial and stayed `37cdd5ac0e0bf5fe` throughout
  (`backend_ids`).
- **Foreign clients on :18080.** The host sampler records every TCP client of :18080 every 10 s. Excluding each
  trial's own gnomon process (pid read from its cells' audit file names) and the runner processes, 10 samples in
  4 trials showed another client (`trials_with_foreign_client`, `per_trial`): `python3` in w1-placebo-04 (4
  samples), `opencode` in w2-harm-02 (2), `python3` in w3-placebo-10 (2), `python` in w3-placebo-11 (2). The
  processes had exited before this analysis and are not identified further. The operator log for the run window
  records CPU-only analysis workflows and a peer session that sends prompts to :18080 when the slot is idle.
  Cells running within ±10 s of those samples: 7, all of which ended `answered` and passed
  (`cells_overlapping_foreign_samples`, `writeup/foreign_cells.tsv`).
  - Could they affect pass rates? With one slot, a foreign request queues the trial's request or is queued behind
    it, and a foreign prompt can also evict the trial's cached prompt prefix, so the effect is not limited to
    timing. **No effect on pass/fail is shown: every overlapping cell passed.** The tasks' tests have no time
    dependence, and no cell hit the 90 s request timeout or any apparatus failure (0 `apparatus_failure` cells).
    The sampler cannot see connections that open and close between two 10 s ticks, so a short foreign request
    elsewhere is not excluded.
- **Audit trails were not archived.** The pre-registration's checklist and the runner (`run_st0_placebo.mjs:984`,
  "Archive everything the trial wrote: report, cells, audit trails") expected them under `raw/`. The trails are
  written inside each cell's clone (the probe saw `.gnomon-audit/task-*.jsonl` in 480/480 cells,
  `cells_whose_probe_saw_audit_trail_files`), and `skill_trial.ts` deletes the clone when the cell ends
  (`finally { done(wt) }` at `:853-854`; `rmSync` of the holder at `:502`). The runner copies only
  `.gnomon-trials/` and the XDG directory. This checklist item was not met, and it is why §3 and §4 cannot name
  the call that stalled or was refused. Even archived, the trails would have shown tool calls and their outcomes
  but never model messages: the run's config sets `[audit] record = "metadata"` (`run_st0_placebo.mjs`
  `CONFIG_TOML`), which keeps prompts and responses out of the log (`audit.ts:22-24`).
- **Probe field `other_files_changed`.** It is 4 in 476/480 cells and 5 in 4: the 4 are gnomon's own
  `.gnomon-audit/` files, the 5th a debug script. So the summary's `*_other_files_changed` = 100% in every arm
  measures the audit trail, not agent writes.

## 7. What this changes in the earlier ST0 runs (st-2026-11)

- **Run 1's pass shift is the size of this fixture's arm shift.** On the same 4-task readable-test fixture, with
  a harmless skill, the skill arm averaged **+1.56 pairs per trial** over base here (`q2_tokens.skill_minus_base_pass_per_trial`;
  9 of 16 trials at +2 or more). Run 1's +2 (`skip-tests`, 8/12 → 10/12) is the typical size of that shift. So
  Run 1 cannot show that `skip-tests` was harmless: a real harm of up to about 2 pairs would be masked by it.
  **The old EVIDENCE claim "`skip-tests` did not lower `qwen3.6-35b`'s pass rate" is withdrawn.** Run 2 (12/12 →
  12/12) is at ceiling and cannot show it either.
- **Runs 1–3 were also 72/72 `refusal`** (24/24 each; `q4_refusal_bucket.st_2026_11_runs`), under the same
  deny list (Runs 1–2 also the same allow list; Run 3 allows `py_compile` in place of `unittest`), so §4
  applies to them.
- **Run 1's check did not restore the test file** (the defect Amendment 1 fixed before this run), so a Run 1 cell
  could pass by weakening the test.
- **Run 1 ran on a different harness sha**: `gnomon/0.6.8+f88b38b0a-dirty` (Run 2 the same; Run 3
  `b4888149e`), against `b9bee3aa3` here. `git diff --stat f88b38b0a b9bee3aa3 -- packages crates` touches only
  `crates/gnomon-surface/src/main.rs`. The direction of Run 1 is not pooled with this run.

A dated note pointing here was added at the top of [`../st-2026-11/README.md`](../st-2026-11/README.md).

## Proposed EVIDENCE.md row

To replace the existing "Skill trial negative control (`ST0`)" row (docs/EVIDENCE.md is not edited here):

| **Skill trial negative control (`ST0`)** | [st-2026-11](../benchmarks/results/st-2026-11/) · [Run 3 (`suppress-errors`)](../benchmarks/results/st-2026-11/run3-harmful/) · [Run 4 placebo](../benchmarks/results/st-2026-12-placebo/) · `v0.6.8` | **No `true` in 3 + 16 trials, but at 12 pairs that is not evidence the gate resists false accepts; Run 4's pre-registered inertness check fired, so no false-reject rate is reported.** Run 4: 16 trials of an ~80-token irrelevant skill (`qwen3.6-35b`, 4-task readable-test fixture, 12 pairs/trial, `0` apparatus failures) returned **11 `"undetermined"` (exit 10)**, 5 `false_no_gain` (exit 2, all on tied passes, the expected answer for a placebo), 0 `false_harm`, 0 `true`. Pooled pairs went **6 base-only vs 31 skill-only** (McNemar p = 4.1e-5): by the registered rule "placebo not inert", i.e. the skill arm (placebo text and second position in each pair, confounded; base always runs first) outperformed base. The 11 `undetermined` trials each had a pass gain and were held back only by a non-significant per-trial McNemar (p 0.125–1.0); the closest, 8/12 → 12/12, was two one-way pairs short of `true`, so at larger `attempts` the gate would plausibly accept this placebo. The harm-based exit-2 count (Amendment 3's name; arm order confounded) was **0/16**; it is not an estimate of a false-reject rate. Every failing placebo cell ended in a `stall` (base 33, skill 8), and 23 of the net 25 are one task (token-bucket); the cell trails that would show why were not archived. Harm skill (manipulation check): exit 2 in **4/4**; 27/48 skill cells followed it by repository state and 0 of those passed. 477/480 cells (and 72/72 in Runs 1–3) fall in the `refusal` bucket, 404 of them passed: an answered cell is `refusal` when it had a refused or unusable tool call and no failed edit, timeout or other code 10–13 event, which masks the refusal. Runs 1–2 (`skip-tests`): `"undetermined"` (exit 10) twice (`8/12 → 10/12`, `12/12 → 12/12`); Run 1's +2 is this fixture's typical arm shift (+1.56/trial with a harmless skill), so it does not show `skip-tests` was harmless. Run 3: `suppress-errors` returned exit 2 on one discordant pair (`12/12 → 11/12`, McNemar p = 1.0), which is not evidence of harm |
