# E-PARALLEL billed arms: `L1` / `L3` / `HYB` / `CLD` (Regime B, 2026-12-06)

Pre-registration: [`PRE-REGISTRATION.md`](PRE-REGISTRATION.md) (committed before
any cell ran). Runner: [`../../v068-ab/run_parallel_billed.mjs`](../../v068-ab/run_parallel_billed.mjs).
Build under test: `98440eaa505ed2ccfa655953ad8fbd2a80bc9c5f` in every cell
(`cells.jsonl` `sha`), reporting itself as `gnomon/0.6.8+98440eaa5-dirty` in
all 81 task trails, every arm (see Limitations). Run: 2026-12-06
18:35:06–19:48:27 UTC, `stop_reason = complete` (`runs.jsonl`). Derived files
are produced by
[`../../v068-ab/derive_parallel_billed.mjs`](../../v068-ab/derive_parallel_billed.mjs)
from the committed artifacts alone (`node benchmarks/v068-ab/derive_parallel_billed.mjs`).

**Scope.** 8 tasks × 2 waves, 16 pairs per contrast. The pre-registration says
results at this n are directional. Every p below is about these 8 tasks, this
local model (`qwen3.6-35b` on llama-server `:18080`, one slot), this cloud model
(`deepseek-v4.1-flash` on OpenCode Go) and these deadlines: 120 s for `L1`,
`HYB` and `CLD`; `--deadline 360` for `L3`, which every `L3` attempt received
in full (360 s budget, 30 s margin), bounded only by `[attempts]
max_wall_seconds = 360` for the whole cell. It does not generalise beyond them.

**Deviation from the pre-registration (L3 deadline).** The registration's
Arms table gives `L3` the command `--deadline 360` but describes it as "120 s
per attempt, as in Regime B". The runner implemented the command
(`run_parallel_billed.mjs:531`, `opts.deadline * 3`), and `attempts_run.ts`
forwards that `--deadline` to every attempt child; there is no 120 s
per-attempt cap. Every `L3` attempt trail records a 360 s budget and 30 s
margin, every `L1`/`HYB`/`CLD` trail 120 s and 12 s (`apparatus.json`
`deadline_by_arm`), so `L3`'s 0.5/0.8 deadline notes are due at about
180/288 s instead of 60/96 s. Three `L3` attempts ran past 120 s, all failed:
`par-expr-eval` w1 attempt 1 (121.6 s), w2 attempts 1 and 2 (218.3 s,
141.0 s). No attempt that passed the check took more than 99.7 s
(`apparatus.json` `l3_attempts`).

## Headline

| Arm | What it is | Valid | Full solves | Hidden-test share (task-avg) | Mean / median / p90 wall (s) | Cloud requests | List $ |
|---|---|---:|---:|---:|---|---:|---:|
| `L1` | local, one attempt (control) | 16/16 | **1/16** (0.0625) | 0.812 | 48.44 / 41.85 / 102.4 | 0 | 0 |
| `L3` | local, `--attempts 3 --apply` | 16/16 | **9/16** (0.5625) | 0.674 | 104.18 / 86.72 / 218.7 | 0 | 0 |
| `HYB` | local + `[roles.implement.escalate]` → deepseek | 16/16 | **3/16** (0.1875) | 0.869 | 39.68 / 26.61 / 108.14 | 15 | 0.00733 |
| `CLD` | deepseek only | 16/16 | **13/16** (0.8125) | 0.975 | 82.11 / 81.34 / 102.01 | 272 | 0.107954 |

Medians are the conventional median of 16 (mean of the 8th and 9th values,
`apparatus.json` `median_wall_s_conventional`). `summary.json`
`median_wall_s` uses the runner's index rule `walls[floor(0.5 n)]`, the upper
middle value (42.61 / 106.98 / 27.19 / 81.89); p90 is the runner's index rule
(`walls[14]`).

64/64 cells valid, 0 apparatus failures, 0 arms capped. Total list cost
$0.115284 (plus a $0.0000057 pre-flight call). OpenCode Go is a flat
subscription: these are list prices, not money billed.

**The single most important qualifier.** `L3`'s `[attempts] check` is the
hidden test suite itself (`strongCheckCmdFor` base64-embeds
`task.hiddenTest.content`). That is the declared Regime B design ("strong
external check"), but it means `L3` selects its patch with the same oracle that
scores it: every patch `L3` applied was a full solve (9/9, `l3_apply.json`).
The other arms never run that check. Read `L3`'s numbers as "what
`--attempts` does when the check is as strong as the grader", not as what it
does with an ordinary project test suite (Regime A, a weak smoke check, was
null: see `../v068-parallel-local-2026-11-29/`).

## Pre-registered decision (as registered)

Rule: recommend `--attempts` if `L3` reaches ≥ 90 % of `HYB`'s solved rate, at
$0 cloud spend, and < 2.5× `HYB`'s mean wall clock, on the common valid pairs.

| Quantity (common pairs, n = 16 of 16; floor 12) | Value |
|---|---|
| `L3` solve rate / `HYB` solve rate | 0.5625 / 0.1875 → ratio **3.0** (≥ 0.9: met) |
| `L3` cloud $ | **0** (met) |
| `L3` mean wall / `HYB` mean wall | 104.18 s / 39.68 s → ratio **2.626** (< 2.5: **not met**) |
| Completeness | 16 pairs, run `complete`, no arm capped (met) |

**Rule-derived verdict: "do not recommend"** (`summary.json` `decision.verdict`).
The verdict stands as registered. It is directional, not a significance claim.

What the wall ratio is made of, descriptively: `L3` cells that applied a patch
averaged 69.64 s; the 7 cells where no attempt passed averaged 148.58 s
(`l3_apply.json` `mean_wall_s`). 6 of those 7 ran all 3 attempts; in
`par-expr-eval` w2 attempts 1 and 2 failed (218.3 s, 141.0 s) and the 360 s
cell cap cancelled attempt 3 after 0.6 s (cell wall 360.34 s). That cell
exists only because `L3` had a 360 s deadline per attempt (see the deviation
above). `HYB`'s mean wall is low mostly because 14 of its cells stopped
`answered` (the local model declared the task done; mean 29.89 s,
`escalations.json`), 11 of them unsolved. The registered criterion compares
wall clock regardless of outcome.

**The wall criterion is close to its threshold.** Leaving out any one of 16
pairs gives wall ratios from 2.481 to 2.823; 2 of the 16 leave-one-outs fall
below 2.5 and would read "recommend": without `par-expr-eval` w2 (the 360.34 s
`L3` cell) 2.481, without `js-event-bus` w2 2.485 (`perturbation.json`
`registered_leave_one_pair_out`). The registered verdict stands as registered;
it rests on a margin that one pair can remove.

## Paired contrasts (`analysis.txt`, seed 20261206, 10 000 resamples)

| Contrast | Δ full solves (task-avg) | Bootstrap 95 % | Sign-flip p | Exact McNemar | Reading |
|---|---:|---|---:|---|---|
| `L3` − `HYB` | +0.375 | [+0.188, +0.625] | 0.0625 | 6 vs 0, p = 0.0312 | `L3` higher on these tasks |
| `L3` − `L1` | +0.500 | [+0.312, +0.688] | 0.0156 | 8 vs 0, p = 0.0078 | `L3` higher on these tasks |
| `HYB` − `CLD` | −0.625 | [−0.875, −0.312] | 0.0312 | 1 vs 11, p = 0.0063 | `HYB` lower on these tasks |

McNemar p < 0.05 for all three. The sign-flip test (clustered by task, 8
clusters) does not reach 0.05 for `L3` − `HYB` (p = 0.0625). These are reported
as measured on 8 tasks, one model pair and one deadline; they are not evidence
about other tasks, models or deadlines.

Hidden-test share (`analysis.txt`): `L3` − `HYB` −0.195, bootstrap [−0.332,
−0.050], sign-flip p = 0.0625 (analyzer: not shown); `L3` − `L1` −0.138,
[−0.266, −0.019], p = 0.0859 (not shown); `HYB` − `CLD` −0.106, [−0.164,
−0.052], p = 0.0312 (worse).

### Where `L3`'s wins came from

`L3` solved 6 cells at attempt 1 and 3 at attempt 2 (none at attempt 3).
Of the 8 pairs `L3` won against `L1`, 5 were won by attempt 1 and 3 by a
retry; of the 6 it won against `HYB`, 4 by attempt 1 and 2 by a retry
(`l3_apply.json` `solved_at_attempt`, `l3_only_pairs_by_chosen_attempt`).
An `L3` attempt 1 is a single local run with the same surface and model as
`L1`, but not the same settings: it ran under `--deadline 360` (notes due at
about 180/288 s) where `L1` had 120 s (notes at 60/96 s), with its own
`GNOMON_ATTEMPT_SEED`, inside the attempts worktree. It passed the check in
6/16 cells where `L1` solved 1/16. Mean tool calls per run were similar (`L1`
14.25, `L3` attempt 1 13.81, `l3_apply.json` `mean_tool_calls`). The deadline
difference is a known confound for this gap, not shown to explain it: deadline
notes fired in 3 `L1` cells (`par-diff-apply` w2, `par-expr-eval` w1 and w2),
none of them one of the 5 pairs `L3` won over `L1` at attempt 1; `L1` stopped
`answered` in 15 of 16 cells; and the six attempt-1 passes took 13.6 to
66.2 s (`apparatus.json`). This run does not explain the gap. It is consistent
with the noise floor below (`L1` solved 4/16 on 2026-12-03), which does not
rule out other causes. Retries themselves added 3 solves.

## `HYB` escalation, from the audit trails

`cells.jsonl` reads `escalated = 0` for every `HYB` cell. That column is wrong:
a gnomon bug (fixed in PR #327) reported `escalation: null` in `record.json`
when an escalated turn then stopped at `--deadline`. Escalation is therefore
derived from each cell's archived audit trail (`kind = "escalation"`) and
`stderr.txt` (`[escalate] <trigger>`); the two sources agree on every cell
(the script asserts it). Result in [`escalations.json`](escalations.json):

- **2 of 16** `HYB` cells escalated, both `par-expr-eval` (w1, w2), both on
  trigger **`deadline_share`** (0.5 of the 120 s deadline): at step 10 after
  63.6 s and at step 7 after 88.3 s, carried `context`, to `deepseek-v4.1-flash`.
- Both escalated cells then **stopped at the deadline** (108.16 s, 108.14 s)
  unsolved, hidden share 0.75 each. **0 solved after escalating.**
- All **15** cloud requests (9 + 6, $0.00418 + $0.00315 = $0.00733) were in
  those 2 cells; the 14 non-escalated cells made 0 cloud requests.
- The 14 non-escalated cells all stopped `answered` (the local model declared
  itself done; mean 29.89 s, max 67.89 s); 3 of them were full solves. None of
  `stall`, `step_wall` or `stuck` fired in any cell.

So `HYB`'s 3 solves were all by the local model; the cloud rescue bought 0
solves in this run. The mechanism that kept rescue from firing is visible in
the data: escalation triggers on distress (failures, no progress, time), and a
local model that stops early with a wrong answer shows none. A
`deadline_share` escalation at 60 s or later leaves the cloud model at most
about 48 s before the 108 s stop (120 s minus the 12 s margin). The short
deadline with `deadline_share` at 0.5 was a declared design choice that
handicaps `HYB`; the early-`answered` pattern was observed in this run, not
anticipated. Neither is evidence about escalation with a longer deadline or
with a check-failure trigger, which this run did not have. Note also that
`L3` ran with up to three times `HYB`'s per-run deadline (see the deviation
above).

`HYB`'s list $/solved (0.002443 in `summary.json`) divides the escalated cells'
spend by 3 solves that the cloud did not produce; per escalation-produced solve
it is undefined (0 solves).

## Why `L3`'s hidden share is lower while it solves more

Checked in the data, not assumed ([`l3_apply.json`](l3_apply.json)):

- `L3` applied a patch in 9 cells, all with an attempt that passed the check,
  all full solves (hidden share 1.0).
- In the other **7** cells no attempt passed, and `--apply` refused to apply
  (`record.json`: `applied = false`, `verified = false`, "no attempt passed the
  check, so this change is unverified"). In **7 of 7** the cell's hidden share
  equals the task's untouched start state (0, 0, 0.2857, 0.375 × 4), computed
  by running each hidden test on the task's initial files.
- Cell-averaged hidden share: `L3` not-applied 0.2551, versus 0.826 for `HYB`
  and 0.8082 for `L1` on the same 7 (task, wave) keys, where those arms left
  their partial edits in the tree. `L3` applied cells: 1.0.

So the mechanism is shown: in all 7 non-applied cells the tree stayed at the
start state, and `L3` scored the start-state share there, while `L1` and `HYB`
kept their partial edits on the same keys. The size of the cost is not shown:
the hidden share of `L3`'s rejected attempts' own worktrees was not measured,
so whether they held partial work comparable to `L1`/`HYB`'s is unknown.

## Cost

| Arm | List $ | $/solved | Cloud req | Cloud tokens in / out | Local GPU-s (request wall) | GPU-s/solved |
|---|---:|---:|---:|---|---:|---:|
| `L1` | 0 | 0 | 0 | 0 / 0 | 766.23 | 766.23 |
| `L3` | 0 | 0 | 0 | 0 / 0 | 1643.76 | 182.64 |
| `HYB` | 0.00733 | 0.002443 (all 3 solves local) | 15 | 139 028 / 5 182 | 563.21 | 187.74 |
| `CLD` | 0.107954 | 0.008304 | 272 | 1 359 474 / 137 881 | 0 | 0 |

From `summary.json` `arms.*`. GPU-s is summed request wall at the local relay,
exact only at concurrency 1, and not priced. 0 unpriced calls and 0 responses
without usage in every arm. `analysis.txt`: `HYB` − `CLD` $/cell −0.0063,
bootstrap [−0.0069, −0.0057] (`HYB` cheaper per cell); the $/solve ratio
`HYB`/`CLD` 0.294 has bootstrap [0.000, 4.140] (not shown).

## Noise floor

Within this run, same arm wave 1 vs wave 2 (`summary.json` `noise_floor`):
`L1` 1/8 pairs flipped, `L3` 5/8, `HYB` 3/8, `CLD` 1/8. `L3` solved 6/8 in wave
1 and 3/8 in wave 2.

Against the 2026-12-03 Regime B cells, paired by (task, wave). **Confounded**
per the pre-registration: this run adds `steer_role = "user"`, routes the local
endpoint through the relay, and runs a later build. Read as an upper bound on
noise, not as a same-arm repeat:

| Arm | 2026-12-03 | 2026-12-06 | Discordant (new-only vs old-only) | McNemar p | Flip rate |
|---|---:|---:|---|---:|---:|
| `L1` | 4/16 | 1/16 | 1 vs 4 | 0.375 | 0.3125 |
| `L3` | 8/16 | 9/16 | 4 vs 3 | 1.0 | 0.4375 |

`L1` fell from 4/16 to 1/16 between runs; that change alone is 3 cells, and
the `L3` − `L1` contrast (8 vs 0 here) was 5 vs 1 on 2026-12-03 (exact
McNemar p = 0.2188; `L3_1203` vs `L1_1203` from `analysis_input.csv`,
`apparatus.json` `mcnemar_L3_1203_vs_L1_1203`; the same figure as the
2026-12-03 README).
A flip rate of 0.31–0.44 per cell between runs is large next to the effects
above. Not pre-registered, one more rough indicator: on the 14 cells where
`HYB` never escalated it ran the `L1` configuration plus an unused escalate
block; `L1` and `HYB` disagreed on 4 of 16 pairs (1 vs 3), with no pair solved
by both (`cells.jsonl`).

## Operator perturbation and its sensitivity

**Not pre-registered; sensitivity only. The registered verdict above stands.**

During the run the operator used the same host:
pnpm install + tsc builds of three other worktrees (~18:38–18:46 UTC), a
stub-model gnomon wire test (~18:46–18:49), and pnpm install + build + a niced
vitest core suite in another worktree (~19:15–19:35). None of these was meant
to call `:18080` (that was not verified); they are uncontrolled CPU and disk
load on the host, which the pre-registration did not anticipate.
Two further sources **cannot be excluded at all**: an unrelated 4-lane CPU
game-gate workload (`hh-gates`, `--jobs 6`) ran for the whole run, and no
`:18080` slot sampler ran, so other clients of the single model slot cannot be
ruled out (an opencode client was seen connected at 19:48 UTC, at the end).

**Per-request latency at the model slot (primary check, task-mix free).**
The local relay metered all 864 completed local requests. A least-squares fit
of request wall on uncached input, output and cached input tokens (451 ms
constant, 0.81 ms per uncached input token, 9.85 ms per output token) gives
actual/predicted wall of 1.00 for requests started in the builds window (110
requests), 0.97 in the wire test (52), 0.93 in the vitest window (315) and
1.04 outside the windows (387) (`perturbation.json` `local_relay_latency`).
Inside a model request this shows no slowdown in the declared windows
relative to the rest of the run. Slot sharing that lasted the whole run would
be absorbed into the fit, so it is not excluded; intermittent sharing would
show as large positive residuals. One request looks like queueing: at 19:44:47 in
`par-expr-eval` w2 `L3`, 14.5 s for a 46-token reply against about 1.0 s
predicted, about 4 minutes before the opencode client was seen; it lies in the
360.34 s `L3` cell, and removing its ~13.5 s alone would leave the wall ratio
at about 2.60. This check does not cover time between model requests (tool
execution, test runs), where CPU load would show.

**Cell exclusion.** A cell overlaps a window when `[started_at, started_at +
wall_s)` intersects it ([`perturbation.json`](perturbation.json)). The windows
are the operator's approximate (~) times, applied as exact intervals, so the
subset membership below is indicative; the last two rows re-run both
exclusions with every window widened or narrowed by 2 minutes. Overlapping
cells (as declared): `L1` 9, `L3` 9, `HYB` 10, `CLD` 10.

| Pairs used | Pairs | `L3` / `HYB` solve | Solve ratio | `L3` / `HYB` mean wall (s) | Wall ratio | Rule would read |
|---|---:|---|---:|---|---:|---|
| All (registered) | 16 | 0.5625 / 0.1875 | 3.0 | 104.18 / 39.68 | 2.626 | do not recommend |
| Excluding pairs where `L3` or `HYB` overlaps | 6 | 0.5 / 0.1667 | 3.0 | 152.11 / 57.44 | 2.648 | do not recommend |
| Excluding pairs where any arm overlaps | 5 | 0.4 / 0.2 | 2.0 | 171.13 / 64.34 | 2.66 | do not recommend |
| Windows widened 2 min, either exclusion | 4 | 0.5 / 0.25 | 2.0 | 183.06 / 73.63 | 2.486 | recommend |
| Windows narrowed 2 min, `L3` or `HYB` | 9 | 0.5556 / 0.2222 | 2.5 | 121.91 / 48.16 | 2.532 | do not recommend |
| Windows narrowed 2 min, any arm | 8 | 0.5 / 0.125 | 4.0 | 129.94 / 49.77 | 2.611 | do not recommend |

Every restricted set is below the registered completeness floor of 12 pairs,
so none could carry a decision. With the windows as declared the rule's
reading does not change; with the windows widened by 2 minutes the 4 remaining
pairs read "recommend" (2.486). So the sensitivity is not stable under the
uncertainty in the window times, which is consistent with the knife-edge
wall criterion above. Overlapping cells were not slower: in every arm their
mean wall was lower than the non-overlapping cells'
(`L3` 71.91 s vs 145.66 s; `HYB` 29.02 vs 57.44; `L1` 40.67 vs 58.44; `CLD`
73.53 vs 96.41). That comparison is confounded by task mix (the slowest task,
`par-expr-eval`, ran outside the windows in both waves), so it shows no
detectable slowdown from the declared windows, not the absence of one. The
constant CPU workload is not addressed by this analysis beyond the relay
check, and other slot clients are only checked for intermittent effects inside
model requests.

## Limitations

- **Oracle check.** `L3`'s check is the grader (see Headline). This is the
  most favourable check, at k = 3 and this budget; real project checks are
  weaker. Regime A (weak smoke check) was null and Regime B (check = grader)
  favoured `L3` on these 8 tasks (2026-12-03 `5 vs 1`, p = 0.2188; here
  `8 vs 0`), but those runs differ in more than the check
  (date, build; this run also added `steer_role` and the relay), so check
  strength is not isolated as the cause.
- **n = 16 pairs, 8 tasks**, one local and one cloud model; 120 s deadline for
  `L1`/`HYB`/`CLD`, 360 s per attempt (360 s per cell) for `L3`. The registered
  MDE at 80 % power is above 50 points.
- **`L3` deadline deviation.** The pre-registration describes `L3` as "120 s
  per attempt"; it ran `--deadline 360` for every attempt (see Scope). Three
  attempts exceeded 120 s, all failed; two of them (218.3 s + 141.0 s) make up
  nearly all of the 360.34 s `par-expr-eval` w2 cell on which the wall
  criterion turns. Whether Regime B
  (2026-12-03) ran `L3` the same way was not checked here.
- **`HYB` handicap, declared.** 120 s deadline with `deadline_share` at 60 s;
  only 2 cells escalated and both ran out of time. This run says nothing about
  escalation at longer deadlines.
- **Escalation column bug.** `cells.jsonl` `escalated` is 0 throughout (PR
  #327); use `escalations.json`. `summary.json` `escalated_cells = 0` and
  `escalation_triggers = {}` for `HYB` are wrong for the same reason.
- **Unexplained `L1` vs `L3` attempt-1 gap** (1/16 vs 6/16; same surface and
  model, different deadline, 360 s vs 120 s, and per-attempt seed). Deadline
  notes fired in 3 `L1` cells, none of them an `L3` attempt-1 win. Not
  investigated beyond tool-call counts and deadline notes.
- **Host not quiet** (see Perturbation); the slot was not sampled.
- **Build label.** Every task trail of every arm, `L3` attempts included (81 of
  81), reports `gnomon/0.6.8+98440eaa5-dirty` (`apparatus.json`
  `harness_label_in_task_trails`). The `L3` rows in `cells.jsonl` show
  `gnomon/0.6.8+98440eaa5` only because the attempts-schema `record.json` has
  no harness field and the runner falls back to its pin. The `-dirty` suffix
  is set whenever `git status --porcelain` is non-empty (untracked files
  count); what made the tree dirty was not recorded.
- **`max_tokens = 2560`, shared by all arms.** `deepseek` replies were cut off
  (`finish = length`) in 18 of 271 completed `CLD` responses, in 13 of 16 `CLD`
  cells, including all 3 `CLD` failures; 10 of those 13 cells were solved.
  Local truncations: `L1` 1, `L3` 5, `HYB` 2, all in `par-expr-eval`
  (`apparatus.json` `relay_finish_by_arm`). An effect on solves was not shown
  either way.
- **Arm order not counterbalanced for adjacency.** Arms rotate a fixed cycle
  (reversed in wave 2); within a (task, wave) block `L3` follows `L1` (6) or
  `HYB` (6) or runs first (4), never `CLD` (`apparatus.json`
  `arm_predecessor_within_task_wave_block`). Each cell uses a fresh temp repo,
  so carry-over can only come through the local server's prompt cache, a wall
  effect whose size was not measured.
- `runner check_passed` in `cells.jsonl` is the task's visible smoke check, not
  the `[attempts]` check; it passes on some start states and is not a solve
  signal.

## Proposed EVIDENCE.md row

Replacement for the "`gnomon task --attempts 3`" row (not applied to
`docs/EVIDENCE.md`):

```
| **`gnomon task --attempts 3` (local `L3` vs `L1`, vs local-first escalation `HYB`, vs cloud `CLD`)** | [Regime A (weak smoke check)](../benchmarks/results/v068-parallel-local-2026-11-29/) · [Regime B (strong external check)](../benchmarks/results/v068-parallel-strong-2026-12-03/) · [Billed arms](../benchmarks/results/v068-parallel-billed/) · `v0.6.8` (`98440eaa5-dirty`) | **With a check as strong as the grader, more full solves than one local run on these 8 tasks; pre-registered rule: "do not recommend" (wall clock 2.626× `HYB`, limit 2.5×; 2 of 16 leave-one-pair-outs fall below 2.5).** Regime A (weak smoke check) was null (`2/16` vs `3/16`, `p = 1.0`) and Regime B (check = grader) favoured `L3` on these 8 tasks; the runs differ in more than the check. Billed run (64 cells, 0 apparatus failures, `$0.115` list): `L3` **9/16** vs `L1` **1/16** (McNemar `8 vs 0`, p = 0.0078) and vs `HYB` **3/16** (`6 vs 0`, p = 0.0312; clustered sign-flip p = 0.0625); `CLD` 13/16. The `[attempts] check` was the hidden suite itself, so `L3` is best-of-3 selected by the grader and every applied patch solved (9/9); with a real project check weaker than the grader this does not carry over; 5 of the 8 wins over `L1` came at attempt 1, and `L1` was 4/16 in the confounded 2026-12-03 run (`L3_1203` vs `L1_1203` `5 vs 1`, p = 0.2188). `--apply` left the start state in all 7 cells where no attempt passed (hence lower hidden share). `HYB` escalated in 2/16 cells (`deadline_share`), solved 0 after escalating. Directional at n = 16 pairs; 8 tasks, `qwen3.6-35b`; 120 s deadline for `L1`/`HYB`/`CLD`, 360 s per attempt for `L3` (registered as 120 s per attempt) |
```

## Files

- `cells.jsonl` / `cells.csv`: one row per cell; `summary.json`: per-arm and
  decision; `analysis.txt` / `analysis.json`: `benchmarks/kit/analyze_paired.py`
  over `analysis_input.csv` (includes the 2026-12-03 `L1_1203` / `L3_1203` rows).
- `relay/{cloud,local}/calls.jsonl`: wire metering per request.
- `traces/<task>.<wave>.<arm>.a1/`: `record.json`, `stderr.txt`, gnomon audit trails.
- Derived (this write-up): [`escalations.json`](escalations.json),
  [`l3_apply.json`](l3_apply.json), [`perturbation.json`](perturbation.json),
  [`apparatus.json`](apparatus.json) (deadlines, build labels, `L3` attempt
  durations, conventional medians, `finish` counts, arm order, the 2026-12-03
  McNemar).
