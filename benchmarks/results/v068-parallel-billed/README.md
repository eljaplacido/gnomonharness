# E-PARALLEL billed arms: `L1` / `L3` / `HYB` / `CLD` (Regime B, 2026-12-06)

Pre-registration: [`PRE-REGISTRATION.md`](PRE-REGISTRATION.md) (committed before
any cell ran). Runner: [`../../v068-ab/run_parallel_billed.mjs`](../../v068-ab/run_parallel_billed.mjs).
Build under test: `98440eaa505ed2ccfa655953ad8fbd2a80bc9c5f` in every cell
(`cells.jsonl` `sha`). Run: 2026-12-06 18:35:06–19:48:27 UTC, `stop_reason =
complete` (`runs.jsonl`). Derived files are produced by
[`../../v068-ab/derive_parallel_billed.mjs`](../../v068-ab/derive_parallel_billed.mjs)
from the committed artifacts alone (`node benchmarks/v068-ab/derive_parallel_billed.mjs`).

**Scope.** 8 tasks × 2 waves, 16 pairs per contrast. The pre-registration says
results at this n are directional. Every p below is about these 8 tasks, this
local model (`qwen3.6-35b` on llama-server `:18080`, one slot), this cloud model
(`deepseek-v4.1-flash` on OpenCode Go) and a 120 s deadline per attempt. It does
not generalise beyond them.

## Headline

| Arm | What it is | Valid | Full solves | Hidden-test share (task-avg) | Mean / median / p90 wall (s) | Cloud requests | List $ |
|---|---|---:|---:|---:|---|---:|---:|
| `L1` | local, one attempt (control) | 16/16 | **1/16** (0.0625) | 0.812 | 48.44 / 42.61 / 102.4 | 0 | 0 |
| `L3` | local, `--attempts 3 --apply` | 16/16 | **9/16** (0.5625) | 0.674 | 104.18 / 106.98 / 218.7 | 0 | 0 |
| `HYB` | local + `[roles.implement.escalate]` → deepseek | 16/16 | **3/16** (0.1875) | 0.869 | 39.68 / 27.19 / 108.14 | 15 | 0.00733 |
| `CLD` | deepseek only | 16/16 | **13/16** (0.8125) | 0.975 | 82.11 / 81.89 / 102.01 | 272 | 0.107954 |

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
averaged 69.64 s; the 7 cells where no attempt passed ran every attempt and
averaged 148.58 s (`l3_apply.json` `mean_wall_s`). `HYB` is fast largely because
its local model stopped on its own early (14 cells `answered`, mean 29.89 s,
`escalations.json`), mostly without solving. A low `HYB` wall therefore partly
reflects `HYB` giving up, not doing the same work faster. This does not change
the rule's reading; it is why the rule's wall criterion is a poor proxy here.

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
An attempt-1 that passes the check is a single local run on the same surface
as `L1`, yet it passed in 6/16 cells where `L1` solved 1/16. Mean tool calls
per run were similar (`L1` 14.25, `L3` attempt 1 13.81, `l3_apply.json`
`mean_tool_calls`). This run does not explain the gap. It is consistent with the noise
floor below (`L1` solved 4/16 on 2026-12-03), which does not rule out other causes. Retries themselves added 3
solves.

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
about 48 s before the 108 s stop (120 s minus the 12 s margin). Both points
were declared handicaps of `HYB` at this deadline; neither is evidence about
escalation with a longer deadline or with a check-failure trigger, which this
run did not have.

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

So the lower share is the cost of `--apply` refusing unverified partial work:
`L3` is all-or-start-state, the other arms keep partial credit. Hidden share
here rewards partial edits that the strong check rejected.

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
the `L3` − `L1` contrast (8 vs 0 here) was 5 vs 1 on 2026-12-03 (p = 0.2188).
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

A cell overlaps a window when `[started_at, started_at + wall_s)` intersects
it ([`perturbation.json`](perturbation.json)). Overlapping cells: `L1` 9, `L3`
9, `HYB` 10, `CLD` 10.

| Pairs used | Pairs | `L3` / `HYB` solve | Solve ratio | `L3` / `HYB` mean wall (s) | Wall ratio | Rule would read |
|---|---:|---|---:|---|---:|---|
| All (registered) | 16 | 0.5625 / 0.1875 | 3.0 | 104.18 / 39.68 | 2.626 | do not recommend |
| Excluding pairs where `L3` or `HYB` overlaps | 6 | 0.5 / 0.1667 | 3.0 | 152.11 / 57.44 | 2.648 | do not recommend |
| Excluding pairs where any arm overlaps | 5 | 0.4 / 0.2 | 2.0 | 171.13 / 64.34 | 2.66 | do not recommend |

Both restricted sets are below the registered completeness floor of 12 pairs,
so neither could carry a decision. Within them the wall ratio moves by less
than 0.04 and the rule's reading does not change. Overlapping cells were not
slower: in every arm their mean wall was lower than the non-overlapping cells'
(`L3` 71.91 s vs 145.66 s; `HYB` 29.02 vs 57.44; `L1` 40.67 vs 58.44; `CLD`
73.53 vs 96.41). That comparison is confounded by task mix (the slowest task,
`par-expr-eval`, ran outside the windows in both waves), so it shows no
detectable slowdown from the declared windows, not the absence of one. The
undeclared slot clients and the constant CPU workload are not addressed by
this analysis.

## Limitations

- **Oracle check.** `L3`'s check is the grader (see Headline). This is the
  upper bound of what `--attempts` can do with a check; real project checks
  are weaker.
- **n = 16 pairs, 8 tasks**, one local and one cloud model, one 120 s deadline
  per attempt. The registered MDE at 80 % power is above 50 points.
- **`HYB` handicap, declared.** 120 s deadline with `deadline_share` at 60 s;
  only 2 cells escalated and both ran out of time. This run says nothing about
  escalation at longer deadlines.
- **Escalation column bug.** `cells.jsonl` `escalated` is 0 throughout (PR
  #327); use `escalations.json`. `summary.json` `escalated_cells = 0` and
  `escalation_triggers = {}` for `HYB` are wrong for the same reason.
- **Unexplained `L1` vs `L3` attempt-1 gap** (1/16 vs 6/16 under the same
  surface and model). Not investigated beyond tool-call counts.
- **Host not quiet** (see Perturbation); the slot was not sampled.
- **Harness label.** `L1`/`HYB`/`CLD` records report
  `gnomon/0.6.8+98440eaa5-dirty`; `L3` records carry no harness field and the
  row falls back to the runner's pin `gnomon/0.6.8+98440eaa5`. The SHA is the
  same in every cell; the source of the `-dirty` suffix was not investigated.
- `runner check_passed` in `cells.jsonl` is the task's visible smoke check, not
  the `[attempts]` check; it passes on some start states and is not a solve
  signal.

## Proposed EVIDENCE.md row

Replacement for the "`gnomon task --attempts 3`" row (not applied to
`docs/EVIDENCE.md`):

```
| **`gnomon task --attempts 3` (local `L3` vs `L1`, vs local-first escalation `HYB`, vs cloud `CLD`)** | [Regime A (weak smoke check)](../benchmarks/results/v068-parallel-local-2026-11-29/) · [Regime B (strong external check)](../benchmarks/results/v068-parallel-strong-2026-12-03/) · [Billed arms](../benchmarks/results/v068-parallel-billed/) · `v0.6.8` (`98440eaa5`) | **bounded by `[attempts] check` strength. With a check as strong as the grader, more full solves than one local run on these 8 tasks; pre-registered rule: "do not recommend" (wall clock 2.626× `HYB`, limit 2.5×).** Regime A (smoke check): null (`2/16` vs `3/16`, `p = 1.0`). Billed run (64 cells, 0 apparatus failures, `$0.115` list): `L3` **9/16** vs `L1` **1/16** (McNemar `8 vs 0`, p = 0.0078) and vs `HYB` **3/16** (`6 vs 0`, p = 0.0312); `CLD` 13/16. The check was the hidden suite itself, so every applied patch solved (9/9); 5 of the 8 wins over `L1` came at attempt 1, and `L1` was 4/16 in the confounded 2026-12-03 run (`L3` 8/16, p = 0.2188). `--apply` left the start state in all 7 cells where no attempt passed (hence lower hidden share). `HYB` escalated in 2/16 cells (`deadline_share`), solved 0 after escalating. Directional at n = 16 pairs; 8 tasks, `qwen3.6-35b`, 120 s per attempt |
```

## Files

- `cells.jsonl` / `cells.csv`: one row per cell; `summary.json`: per-arm and
  decision; `analysis.txt` / `analysis.json`: `benchmarks/kit/analyze_paired.py`
  over `analysis_input.csv` (includes the 2026-12-03 `L1_1203` / `L3_1203` rows).
- `relay/{cloud,local}/calls.jsonl`: wire metering per request.
- `traces/<task>.<wave>.<arm>.a1/`: `record.json`, `stderr.txt`, gnomon audit trails.
- Derived (this write-up): [`escalations.json`](escalations.json),
  [`l3_apply.json`](l3_apply.json), [`perturbation.json`](perturbation.json).
