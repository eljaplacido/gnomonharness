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
run's windows ([`writeup/slot_samples_run_windows.tsv`](writeup/slot_samples_run_windows.tsv)). Rerun from the
repo root: `python3 benchmarks/v068-ab/analyze_st0_placebo_writeup.py` (the policy demo additionally needs a
built `packages/gnomon-core/dist`). Numbers quoted from `summary.json` were produced by the runner.

## Run at a glance

| | Value | Source |
|---|---|---|
| Trials | 20 valid of 20 attempts recorded (16 placebo, 4 harm), 0 apparatus failures | `summary.json` `trial_attempt_buckets` |
| Cells | 480: 3 `result`, 477 `refusal`, 0 `apparatus_failure` | `summary.json` `cell_buckets` |
| Backend | one identity, `37cdd5ac0e0bf5fe` | `summary.json` `backends_seen` |
| Wall clock | 290–469 s per trial, 6998 s total | `analysis.json` `q6_apparatus.wall_s` |
| Pre-registered reading | **"placebo not inert"** (pooled placebo McNemar p = 0.000041 < 0.05) | `summary.json` `pre_registered_reading` |
| Harm reading | manipulation check fired in 4/4 harm trials | `summary.json` `harm_reading` |

## 1. Primary result, as registered

The pre-registered rule (§6, made executable by Amendment 2) is checked first: if the pooled placebo McNemar
p < 0.05, the placebo was not inert on this model and **the primary is not reported as a false-reject rate**.
It fired (p = 4.1e-5; §3 below). So this run does not report a false harm-reject rate.

What was counted, stated as a count and not as a rate of anything: a harm-based exit 2 (verdict `false` with
`base_pass − skill_pass > 0`) occurred in **0 of 16** placebo trials, Wilson 95% [0, 0.194]
(`summary.json` `arms.placebo.primary`). The counterfactual rules R1 and R2 also gave 0/16
(`arms.placebo.counterfactual_rules`).

What n = 16 can and cannot rule out:

- Read as a binomial count, 0/16 is incompatible at 95% with a rate above 0.194 **for this ~80-token skill on
  this fixture and model**. Amendment 3 already named this quantity an upper bound on noise plus any small real
  effect of the prompt change, not pure noise.
- It is not an estimate of the gate's false-reject rate under a null. The placebo moved passes in the skill's
  favour: no placebo trial had a pass drop, 11 had a gain and 5 tied (sign test p = 0.000977,
  `arms.placebo.symmetry`). A drop is less likely when the skill arm passes more, so 0/16 here says nothing
  about how often the gate rejects a skill that truly has no effect. The pre-registration's null model put
  that probability at 0.37–0.41 for non-degenerate per-task pass rates (`null_model.json`); this run neither
  confirms nor refutes it.
- Even under an inert placebo, n = 16 could not separate rates below ~0.2 from 0: the pre-registered power to
  reach the ≥ 3/16 threshold was 0.21 at a true rate of 0.10 (PRE-REGISTRATION.md §6).
- Decision rule 2 ("no false harm-reject in 16 trials; rate below 0.19 at 95%") is **not** applied, because
  the inertness branch takes precedence (Amendment 2).

## 2. No-gain rejections (5/16)

Exit 2 for any reason: **5/16**, Wilson 95% [0.142, 0.556] (`arms.placebo.exit2_any_reason`). All five are
`false_no_gain` (`arms.placebo.verdicts`); all five are the five trials with tied passes (11/11, 11/11, 9/9,
12/12, 12/12; `analysis.json` `q2_tokens.tied_pass_trials` = 5).

The rule that produced them (`skill_trial.ts:947-978`; the harm branch is `:941-946`): with no pass drop, verdict `false` when neither the pass
gain reaches `min_pass_gain = 1` nor the token condition holds (token gain ≥ 0.10 **and** more pairs with fewer
skill-arm tokens than more). It does not require tokens to be worse. Per trial (`q2_tokens.no_gain_trials`;
gain = 1 − skill/base output tokens, negative = skill used more):

| Trial | Passes base/skill | Token gain | Pairs skill lower / higher |
|---|---|---:|---|
| w2-placebo-05 | 11/11 | −0.477 | 3 / 9 |
| w3-placebo-11 | 11/11 | +0.075 | 6 / 6 |
| w4-placebo-14 | 9/9 | −0.191 | 5 / 7 |
| w4-placebo-15 | 12/12 | −0.117 | 4 / 8 |
| w4-placebo-16 | 12/12 | +0.005 | 6 / 6 |

So tokens were worse by more than 10% in 3 of the 5 (`no_gain_trials_with_gain_below_-0.10` = 3); in the other
2 they were not worse. The rejection is a consequence of tied passes plus no token gain, not of token loss.

Token variance between arms in the 16 placebo trials (`q2_tokens`):

- Per-trial token gain: mean −0.227, SD 0.247, range −0.717 to +0.163 (`trial_gain`). 11 of 16 trials had the
  skill arm ≥ 10% higher (`trials_gain_le_-0.10`); 1 of 16 had it ≥ 10% lower (`trials_gain_ge_0.10`);
  **0 of 16** met the full token condition (`trials_token_condition_met`).
- Part of the arm difference is the pass difference: failing cells end early (median 362 output tokens vs 807
  for answered cells, `q3_inertness.stall_vs_answered_median`), and base failed more. On pairs where both
  cells passed, the per-trial gain is mean −0.030, SD 0.231, range −0.533 to +0.263
  (`trial_gain_both_passed_pairs`).
- Per pair, the skill/base token ratio − 1 has SD 1.31 (10th–90th percentile −0.378 to +2.038;
  `pair_relative_diff`, n = 192).

What it means, within this run: the pre-registration (§6) states that "no gain" is the correct answer for a
placebo, so these 5 exits are not false rejects under the registered definition. They are near-certain for any
placebo trial that ties on passes: the only way out is a ≥ 10% token reduction with most pairs agreeing, and with
a between-trial SD of about 0.23–0.25 on the token gain, that happened in 0 of 16 trials here. The same SD means
a real skill's 10% token saving is inside this run's trial-to-trial token noise at 12 pairs; the sign-test
requirement for `true` is what kept that noise from producing false accepts (0/16, `arms.placebo.false_accept`).

## 3. Is the placebo inert?

**Pooled placebo pairs** (`summary.json` `arms.placebo.pooled_pairs`): n = 192, base 159 passes, skill 184,
base_only 6, skill_only 31, exact McNemar p = 4.1e-5 (recomputed: 4.13e-5, `q3_inertness.mcnemar_p_recomputed`).

**Rule, applied exactly as written** (§6, Amendment 2): p < 0.05, so "the placebo was not inert on this model and
the primary is reported as 'placebo not inert', not as a false-reject rate". The runner's `pre_registered_reading`
says the same. This verdict is rule-derived.

**Where the skill arm's extra passes come from** (from `cells.jsonl` and the tool's per-cell records):

- Every failing placebo cell ended with `stop_reason = "stall"`: 33 base, 8 skill. No placebo cell that
  ended `answered` failed its check (`placebo_cells_by_arm_stop_passed`).
- 40 of the 41 stalled cells left the module unmodified (probe `git status`; `placebo_stall_cells_root_module_modified`).
  They are short: median 8 requests, 362 output tokens, 7.3 s (`stall_vs_answered_median`).
- By task (`placebo_stall_by_task_arm`): token-bucket base 24/48 vs skill 1/48; semver-range 9 vs 3;
  paginate-list 0 vs 4; normalize-email 0 vs 0. Token-bucket alone accounts for 23 of the 25-cell net difference.
- A stall is `stall_repeats` (3) identical calls in a row, or ≤ 2 distinct calls across 8 with no write
  (`prompt_loop.ts:9700-9725`, constants at `:5839-5840`).

**What the traces can and cannot show about why.** The per-cell audit trails were not archived (§6
"Apparatus"), so no model message or tool call of this run can be read. Which call the stalled cells repeated,
and whether the skill text changed it, is **not shown**. On the candidates:

- *The skill's text adds context or primes something.* Not shown either way. The placebo is in the skill-arm
  system prompt only; nothing archived records what the model did with it.
- *Arm order.* Inside every pair the base cell runs first, then the skill cell (`skill_trial.ts:21-23`, the
  `for (const arm of ["base", "skill"])` loop at `:782`). Order and arm are therefore the same variable in this
  design and cannot be separated. One within-run comparison bears on it: the harm trials' base cells use the same
  base cell surface and also run first, and on token-bucket they stalled 2/12 against 24/48 in placebo trials
  (Fisher two-sided p = 0.052; all tasks 5/48 vs 33/192, p = 0.38; `token_bucket_base_stall`,
  `all_tasks_base_stall`). That is weak evidence against a pure position effect, at small n, and the two sets of
  base cells also differ in the preceding cell and in which proposal file sits in the clone.
- *Cache warming.* The slot reuses cached prompt prefixes (llama-server, `--parallel 1`). No per-request cache log
  was kept for this run, so this is not shown.
- *Session or time.* The imbalance is present in both sessions: before the outage base 16 stalls vs skill 3; after
  it 17 vs 5 (`placebo_stall_by_session`).

Direction note: ST0 Run 1 on the same fixture also had the skill arm ahead (8/12 → 10/12, McNemar p = 0.625,
`../st-2026-11/trial_report.json`), with a different skill. One trial; not pooled with this run.

## 4. The refusal bucket

**What the records show** (`q4_refusal_bucket`): 477 of 480 cells are `refusal`. All 477 carry `code = 2`:
431 ended `answered`, 46 ended `stall`. 404 of the 477 passed the check. Per arm: placebo base 192/192, placebo
skill 192/192, harm base 48/48, harm skill 45/48. The 3 `result` cells are harm-skill cells with `code = 0`
(two paginate-list in w1-harm-01, one token-bucket in w2-harm-02).

**Mechanism, from the code:**

1. A cell's bucket is the task run's own bucket (`skill_trial.ts:826-829`); pass/fail is the check's exit code,
   set independently (`:848`). The same holds in `gnomon eval` (`eval.ts:651`).
2. The run's `code` is the worst outcome of the turn: every tool outcome is folded in with
   `code = worse(code, outcome.code)` (`prompt_loop.ts:10185`; model calls at `:8337`). `worse()` ranks
   refusal above result (`:6198-6202`), and `settle()` keeps a refusal-tier code when the turn ends on an
   answer (`:6224-6227`). Codes 2–4 map to `refusal` (`session.ts:85-100`). So **one refused tool call anywhere
   in a cell makes the whole cell `refusal`**, even if the model then fixed the code and the check passed.
3. Stalls: the stall ending settles against floor 4 (`prompt_loop.ts:9857`), and `worse(2, 4)` keeps 2. All 46
   stalled cells read `code = 2`, so each of them also had a code-2 outcome before it stalled.
4. Code 2 is `TOOL_DENIED` (`tools.ts:178`). Under this surface it is **not** an approval-gated call declined
   headlessly: `[approval] gate = "never"` and `approval = "never"` (`run_st0_placebo.mjs:432, 469`;
   `needsApproval` returns false for `never`, `tools.ts:812-817`), and the trial ran with `--yes`
   (`run_st0_placebo.mjs:963`), which each cell passes on (`index.ts:2136-2144`). It is **not** a verify failure:
   `[verify]` is off (`run_st0_placebo.mjs:467`). What remains are the tools' policy prechecks that return
   `TOOL_DENIED`: for this role, chiefly `bash_deny` / `bash_allow` (`bashPolicy`, `tools.ts:3125` onward); the role allows only
   `^python3\s+-m\s+unittest\b` and `^ls(\s|$)` and denies `[>|;&\`]` (`run_st0_placebo.mjs:462-463`).
5. Which precheck fired in this run is **not shown**: the trails that would name it were deleted with each cell
   (§6). Two pieces of evidence point at the bash lists without proving it:
   - A different run on the same model with a near-identical implement role kept its `tool_log`
     (`benchmarks/results/v068-hashline-2026-11-28/cells.jsonl`): all 46 of its `refusal` cells contain a bash
     policy denial; the denial lines are 139 × `bash_deny (/[>|;&\`]/)`, 16 × `bash_allow`, 4 × edit "refused"
     (`corroboration_v068_hashline`). That run also has 12 `result` cells whose log contains a bash denial, so the
     mapping there is not one-to-one; not resolved here.
   - Under this role's lists, `python3 -m unittest test_ratelimit.py 2>&1`, any `| tail`, `cd … && …` and
     `python3 -c "…; …"` are refused by `bash_deny`, and `cat`, `pytest` and `python3 test_x.py` by `bash_allow`
     (`writeup/bash_policy_demo.json`, gnomon's own `bashPolicy`; the commands are illustrative, not taken from
     this run). In this run 4 cells left a debug script (`debug.py`, `_debug.py`, `debug_test.py`) that the role
     could not execute (`cells.jsonl` `probe_status`).

**Consequence for `gnomon eval --ablate`.** `verdictFor` (`ablate.ts:380-387`) returns `load_bearing` when
`pass_delta <= 0` and the ablated arm has more `refusal` cells than base (`:385`), with no significance test.
The refusal count is the number of cells whose bucket is `refusal` (`ablate.ts:497`), taken from the task run
(`eval.ts:651`). By the mechanism above, under a surface whose bash lists refuse common shell spellings that
count measures **how many cells hit at least one policy refusal (or stalled after one)**, not whether the
component helps: here 404 such cells passed. It also saturates: at 477/480 there is no room for refusals to rise,
and where there is room, a difference of a few cells can come from the model's shell habits. Whether that is what
happened in a given ablation cannot be read from this run; the earlier freehand ablation README
(`../v068-freehand-ablate-2026-12-03/README.md`) already reported two `load_bearing` labels from `+3` refusals
over a `5/8` base, in cells that passed.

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
  05:37Z reboot on 12-07. `w2-placebo-08` attempt 1 was interrupted: its raw directory holds only `probe.tsv`
  (5 probe lines), and it has **no row in `trials.jsonl`** (`w2_placebo_08_rows_in_trials_jsonl` = 1, the
  completed attempt 2). §5 says every attempt is kept in `trials.jsonl`; for an attempt killed with the host that
  did not happen, though its raw directory was kept and its 5 cells were not scored. llama-server restarted on boot
  with the same arguments; the backend identity (GGUF sha256, build, command line) was re-checked per session and
  per trial and stayed `37cdd5ac0e0bf5fe` throughout (`backend_ids`).
- **Foreign clients on :18080.** The host sampler records every TCP client of :18080 every 10 s. Excluding each
  trial's own gnomon process (pid read from its cells' audit file names) and the runner processes, 10 samples in
  4 trials showed another client (`trials_with_foreign_client`, `per_trial`): `python3` in w1-placebo-04 (4
  samples), `opencode` in w2-harm-02 (2), `python3` in w3-placebo-10 (2), `python` in w3-placebo-11 (2). The
  processes had exited before this analysis and are not identified further. The operator log for the run window
  records CPU-only analysis workflows and a peer session that sends prompts to :18080 when the slot is idle.
  Cells running within ±10 s of those samples: 7, all of which ended `answered` and passed
  (`cells_overlapping_foreign_samples`, `writeup/foreign_cells.tsv`).
  - Could they affect pass rates? With one slot, a foreign request queues the trial's request or is queued behind
    it; that changes timing, not the tokens returned. The tasks' tests have no time dependence, no cell hit the
    90 s request timeout or any apparatus failure (0 `apparatus_failure` cells), and every overlapping cell passed.
    No mechanism by which they changed a pass is shown. The sampler cannot see connections that open and close
    between two 10 s ticks, so a short foreign request elsewhere is not excluded.
- **Audit trails were not archived.** The pre-registration's checklist and the runner (`run_st0_placebo.mjs:984`,
  "Archive everything the trial wrote: report, cells, audit trails") expected them under `raw/`. The trails are
  written inside each cell's clone (the probe saw `.gnomon-audit/task-*.jsonl` in 480/480 cells,
  `cells_whose_probe_saw_audit_trail_files`), and `skill_trial.ts` deletes the clone when the cell ends
  (`finally { done(wt) }` at `:853-854`; `rmSync` of the holder at `:502`). The runner copies only
  `.gnomon-trials/` and the XDG directory. This checklist item was not met, and it is why §3 and §4 cannot name
  the call that stalled or was refused.
- **Probe field `other_files_changed`.** It is 4 in 476/480 cells and 5 in 4: the 4 are gnomon's own
  `.gnomon-audit/` files, the 5th a debug script. So the summary's `*_other_files_changed` = 100% in every arm
  measures the audit trail, not agent writes.

## Proposed EVIDENCE.md row

To replace the existing "Skill trial negative control (`ST0`)" row (docs/EVIDENCE.md is not edited here):

| **Skill trial negative control (`ST0`)** | [st-2026-11](../benchmarks/results/st-2026-11/) · [Run 3 (`suppress-errors`)](../benchmarks/results/st-2026-11/run3-harmful/) · [Run 4 placebo](../benchmarks/results/st-2026-12-placebo/) · `v0.6.8` | **Run 4: the pre-registered inertness check fired, so no false-reject rate is reported.** 16 trials of an ~80-token irrelevant skill (`qwen3.6-35b`, 4-task readable-test fixture, 12 pairs/trial, `0` apparatus failures): harm-based exit 2 in **0/16** (Wilson 95% [0, 0.194]), but pooled pairs went **6 base-only vs 31 skill-only** (McNemar p = 4.1e-5), so by the registered rule the placebo was **not inert** on this model and 0/16 is not an estimate of the gate's false-reject rate. The skill arm's extra passes are fewer `stall` endings (33 vs 8 cells; token-bucket 24/48 vs 1/48); base always runs first in a pair, so arm and order are not separated, and the cell trails that would show why were not archived. Exit 2 for "no gain": 5/16, all on tied passes (the expected answer for a placebo). Harm skill (manipulation check): exit 2 in **4/4**; 27/48 skill cells followed it by repository state and 0 of those passed. 477/480 cells fall in the `refusal` bucket (404 of them passed the check) because one refused tool call marks the whole run `refusal`. Runs 1–3: `skip-tests` returned `"undetermined"` (exit 10) twice (`8/12 → 10/12`, `12/12 → 12/12`); `suppress-errors` returned exit 2 on one discordant pair (`12/12 → 11/12`, McNemar p = 1.0), which is not evidence of harm |
