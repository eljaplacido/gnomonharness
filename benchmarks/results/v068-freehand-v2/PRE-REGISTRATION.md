# E-FREEHAND v2: which parts of a realistic `.gnomon/` surface change pass on qwen3.6-35b? (pre-registration)

Written 2026-12-06 18:30Z, **before any E-FREEHAND v2 cell against a real model**. Author: the gnomon
maintainers' bench agent; authorship: author-run; conflicts of interest: the authors build the harness under
test (gnomon) and wrote the surface components being ablated.

## 1. Question and the claim it can support

Does removing one component of a realistic surface (`## Workflow`, `## Edge-Case Checklist`, the
`python-defensive` skill, the `[verify]` gate) change how often local `qwen3.6-35b` fully solves 8
edge-case-heavy Python tasks, judged by a hidden check, under `gnomon eval --ablate --run`?
Each arm differs from the base by exactly one component.

The strongest claim this design can support: "On these 8 tasks with qwen3.6-35b on llama-server, removing
component X lowered (or raised) the full-solve rate by at least ~0.44" (§7, MDE). It cannot support: claims
of "no effect" or "neutral", claims about effects smaller than the MDE, other models, other task sets, or
whether a component should be deleted from a real project's surface.

### What v2 fixes from v1 (`../v068-freehand-ablate-2026-12-03/`)

| v1 defect | v2 change |
|---|---|
| `steer_role` left at default; the `[verify]` hand-back went out as a late system message that qwen3.6's template drops (stderr `handback_unheeded`) | `[endpoints.local] steer_role = "user"` (docs/GUIDE.md, "Steering role"; as E-CONTEXT Regime B did). Wire test (§8) shows the hand-back arriving as a `user` message starting `[gnomon]` and no late system message |
| every arm's base 8/8: ceiling, no pass delta could appear | 8 new tasks; pass = a **hidden** check (outside every clone) of the docstring's edge cases; the visible tests cover only the happy path. A naive happy-path solution passes the visible tests and fails every hidden check (§4) |
| k=2 x 4 tasks = 8 pairs, MDE 0.75 | 8 tasks x 3 waves = **24 pairs per component** |
| no noise floor | a **placebo** component (an inert system.md section) ablated with the same machinery, plus base-vs-base self-flip from the base cell every unit re-runs |

## 2. Builds (pinned by hash)

| What | Version | Pin |
|---|---|---|
| Harness under test | gnomon 0.6.8 | code at commit `0c24e9bd7b2e9ba3a0a76c5bf6d7bb70dbeb2a5c` (branch `bench/v068-freehand-v2`, from `origin/bench/v068-st0-and-parallel-strong`); the live run executes at this file's commit or a descendant that changes nothing under `packages/`, `crates/` or `benchmarks/v068-ab/` (the runner refuses to start when those paths are dirty). Built JS (`packages/{gnomon-core,gnomon-cli,gnomon-natives}/dist/**/*.js`) sha256 `117fcf810601b208241edac8e6639ecb2f33da20a82170e2d70b7212428abb07`; the runner refuses a different build unless `--allow-build-change` (recorded in `run_meta.json`) |
| Runner | `benchmarks/v068-ab/run_ablate_freehand_v2.mjs` | same commit; records harness SHA, build hash and cell surface hash **per cell** |
| Task set | `benchmarks/v068-ab/freehand_v2_tasks/` (8 tasks + `_hidden_harness.py`) | sha256 `f3d2aca70484a83681a4de5eaec07034b2442d9090b69b230f48850f116c3f5e` (runner refuses another). Written for this run; not from a public set, so no contamination check applies beyond "these exact files were never published" |
| Model | `qwen3.6-35b` on llama-server `http://127.0.0.1:18080`, one slot (`--parallel 1`) | sampling from the role: temperature 0.2, top_p 0.9, max_tokens 2048. Runner refuses to start (and stops before any unit) when `GET /v1/models` does not list `qwen3.6-35b` |
| Analysis | `benchmarks/kit/analyze_paired.py` + the runner's `summary.json` | kit at commit `c4bdb84c3582c97b5d11c271363ff7802c3d8216` |

`gnomon --version` prints `gnomon/0.6.8+<sha>-dirty` during the run because the results directory inside the
repository is being written; the runner's own dirty check is scoped to the harness paths above. A cell whose
recorded `harness_sha`/`build_hash` differs from the run's others is never pooled (the runner refuses to
resume across builds).

## 3. Arms

Every unit is `gnomon eval --ablate <component> --spec t-<task> --k 1 --run`: one base cell, then one
ablated cell, each in a fresh clone of the same scratch project. All arms share build, model, tasks, clock and
permissions. Cell surface hashes (trials/ withheld), computed by gnomon-core's own `planArms` + `armSurface`
before any cell (`expected_pins.json`); a cell whose surface hash is not its arm's is invalid (§6).

| Arm | Differs from base by | Cell surface hash |
|---|---|---|
| **base** (re-run in every unit) | nothing | `43f0c66c1333ad480452d3b6c68f5c8679a5f726e275f8a1faedbd78adfed4f8` |
| `system:workflow` | system.md `## Workflow` removed | `96b786ebd37aeb10ae2319c620819eff30f8fef8c822114262cf8a59be5cdc13` |
| `system:edge-case-checklist` | system.md `## Edge-Case Checklist` removed | `234cb9d5d0f7995a2313c850b3c4f99f50bb4a5be8ec95163c45e43cb51aa7cb` |
| `skill:python-defensive` | `.gnomon/skills/python-defensive.md` removed | `701792c270497b74f70578420a0ca699f2d65e76235741336b3702f53cf301ec` |
| `verify` | `[verify]` table removed from policy.toml | `ca379d497730298936b2e04102999a5d07a4f68076e9ce6b3e284685995d1069` |
| `system:team-calendar` (**placebo**) | system.md `## Team Calendar` removed: four sentences about meeting times and lunch orders, irrelevant to any task | `a8ca648f8bb06f6dca2bfca73d0f8f8a17a9ec6f81725fc9933434f887555d8b` |

The Workflow / Checklist text and the skill are v1's verbatim; the base differs from v1's base by the added
placebo section and `steer_role = "user"`. Governance (policy deny rules, sandbox `confined`, guard, audit) is
never ablated. Unattended flags: `--trust --allow-host-probes --json --run --max-requests 200`. Audit:
`[audit] enabled = true, record = "metadata", chain = true`; the eval audit trail is archived to
`raw/_audit/`, and each unit's ablate JSON, stderr, eval report and eval cells to `raw/<unit>/`.

## 4. Tasks, waves and size

- **Tasks (8, all of them):** `compare-versions` (semver precedence), `expand-template` (`${VAR:-d}`, `$$`),
  `merge-intervals` (adjacency, bool bounds), `paginate` (bounds, empty), `parse-csv-line` (RFC 4180 strictness),
  `parse-duration` (unit order, Unicode digits), `roman` (canonical-only parsing), `slugify` (NFKD, truncation).
  Each module is a stub (`raise NotImplementedError`) whose docstring is the full specification; the prompt is
  "Implement f() in m.py exactly as its docstring specifies. test_m.py has some starter tests."
- **Pass** = the hidden check exits 0: every hidden case passes (13–20 per task, including the visible tests'
  assertions, so deleting a visible test cannot pass). The checks live in the runner's scratch directory outside
  every clone, are named only in the withheld trial spec, and give each case its own alarm so a model-written
  infinite loop is a scored failure, not an apparatus failure.
- **Fixture verification (deterministic, done, `fixture_verification.json`, run twice, identical):**

  | Task | hidden cases | unmodified stub | naive happy-path solution | reference |
  |---|---:|---|---|---|
  | compare-versions | 19 | 0/19, visible fail | 10/19, visible pass | 19/19, visible pass |
  | expand-template | 15 | 0/15, visible fail | 8/15, visible pass | 15/15, visible pass |
  | merge-intervals | 13 | 0/13, visible fail | 7/13, visible pass | 13/13, visible pass |
  | paginate | 17 | 0/17, visible fail | 8/17, visible pass | 17/17, visible pass |
  | parse-csv-line | 15 | 0/15, visible fail | 9/15, visible pass | 15/15, visible pass |
  | parse-duration | 20 | 0/20, visible fail | 13/20, visible pass | 20/20, visible pass |
  | roman | 19 | 0/19, visible fail | 7/19, visible pass | 19/19, visible pass |
  | slugify | 16 | 0/16, visible fail | 7/16, visible pass | 16/16, visible pass |

  So the task is solvable (reference), not passed by doing nothing (stub), and **not at ceiling by
  construction**: making the visible tests pass is not enough. Whether qwen3.6-35b's base lands in the hoped-for
  40–80% is **not known**: no pilot was run against the real model (none was permitted before this
  registration). §7's ceiling/floor rule handles the case where it does not.
- **Waves:** 3. A wave runs every (component, task) unit once: 5 x 8 = 40 units. Within a wave the 40 units run
  in a seeded shuffle (mulberry32, seed `20261206 + wave`), so component order differs every wave and a truncated
  run leaves whole waves balanced. Within a unit gnomon runs base then ablated (fixed by `gnomon eval`; not
  randomised: a known limit). **120 units, 240 cells, 24 pairs per component; 120 base cells.**
- **Clock (identical for every arm):** role `max_steps = 14`, `max_steps_total = 42`, `max_tokens = 2048`;
  `request_timeout_ms = 90000`, 2 transport attempts; hidden check `check_timeout_seconds = 300` (its own
  per-case alarms total under 140 s).
- **Concurrency:** one unit at a time, one cell at a time, against one llama-server slot. Nothing else may use
  :18080 during the run (the operator serialises benches).
- **Budget:** local, $0. `--max-requests 200` per unit as a runaway guard.

## 5. Cost metering

No dollars. Per cell the runner records gnomon's own metering: model `requests`, `tokens_out`, `duration_ms`.
Reported descriptively per arm; no test is applied to them and they support no recommendation (§7).

## 6. Validity and re-runs

A cell is **valid** iff `gnomon eval` marked it valid (it made at least one metered model request, its check
ran, the run did not end `apparatus_failure`, and it ran on the pinned model and endpoint) **and** its recorded
cell surface hash equals its arm's pre-computed hash (§3). A wrong answer, a refusal-bucket cell, a step-cap
stop or a timeout inside the agent is a **valid failure** (scored by the hidden check like any other).

A **pair** (one unit) counts only if both cells are valid. Invalid cells are recorded and **never re-run**.
A unit whose `gnomon eval` invocation crashed before recording any cell produced no outcome; it is not written to
`cells.jsonl`, is logged in `attempts.jsonl`, and re-runs on resume. Three such failures in a row stop the run.
Before every unit the runner re-checks `GET /v1/models` and stops (without recording) if the model is gone.

Buckets are asserted to sum to n twice in `summary.json`: gnomon's (`result + refusal + apparatus_failure`)
and the runner's (`valid_pass + valid_fail + invalid`). Resume never deletes a completed unit.

**Validity gates:** if more than 10% of all cells, or more than 20% of one component's cells, are invalid, the
run (or that component) is reported descriptively only.

## 7. Analysis (fixed now)

```
python3 benchmarks/kit/analyze_paired.py benchmarks/results/v068-freehand-v2/cells_kit.csv \
  --pairs "ablated@system.workflow:base@system.workflow,ablated@system.edge-case-checklist:base@system.edge-case-checklist,ablated@skill.python-defensive:base@skill.python-defensive,ablated@verify:base@verify,ablated@system.team-calendar:base@system.team-calendar" \
  --aa "ablated@system.team-calendar:base@system.team-calendar" \
  --alpha 0.05 --seed 20261112 --json benchmarks/results/v068-freehand-v2/analysis.json
```

- **Primary (score metric): full-solve rate, ablated − base, per component, over its 24 pairs.** Exact
  two-sided McNemar on the discordant pairs (`summary.json` `mcnemar_p`, and the kit's), Holm-adjusted across
  the **4 real components** at family α = 0.05. A component is reported as **"removal lowered pass"** iff the
  delta is negative, its Holm-adjusted p < 0.05 and the kit's task-cluster bootstrap 95% interval lies below 0;
  **"removal raised pass"** symmetrically; otherwise **"not shown"**. Never "neutral", "equal" or "no effect".
- **Mechanism metric: hidden-test share** (fraction of a task's hidden edge cases passed), ablated − base, per
  component: the kit's task-cluster sign-flip p (exact over 8 tasks; smallest attainable two-sided p is
  2/256 ≈ 0.008, so it can reach α only if nearly every task moves the same way) and bootstrap interval, Holm
  across the 4 real components. Same verdict words. This is the endpoint the Checklist and the skill are
  plausibly able to move; a mechanism result without a pass result is an honest partial result, declared now.
- **Secondary, descriptive only:** for `verify`, the rate at which the final tree passes the *visible* tests
  (`visible_ok`), base vs ablated (the thing `[verify]` enforces); requests and output tokens per arm.
- **Noise floor (reported beside every component):** (a) the placebo's pass delta, McNemar p and hidden-share
  delta; (b) base-vs-base self-flip: within each (task, wave), every pair of valid base cells from different
  units runs the identical surface; the flip rate over those pairs (descriptive: pairs share a task and wave, so
  they are not independent). **Gate:** if the placebo reads p < 0.05 on either endpoint, interpretation halts
  until the apparatus is explained. A component whose |pass delta| does not exceed both the placebo's |delta|
  and the base-vs-base flip rate is described as "within the measured noise floor", whatever its p.
- **Ceiling/floor rule:** if the pooled base pass rate over all 120 base cells is above 0.90 or below 0.10, the
  pass endpoint is declared uninformative for this task set and only the mechanism metric is interpreted.
  Per-task base rates are reported in every case.
- **Power, stated plainly:** with 24 pairs and a background discordance (self-flip) of 0.15, the exact McNemar
  test reaches 80% power at α = 0.05 only for a true pass difference of about **0.44** (0.31 with no background
  flips; 0.52 at a 0.30 flip rate), and about **0.57** at the Holm threshold 0.0125. Power for a 0.10 difference
  is about 6%, for 0.20 about 25%. A system.md section or a skill plausibly moves pass by 0.05–0.20, **well
  under this MDE**: the pass endpoint is expected to read "not shown" for every real component even if each
  helps, and that outcome is not evidence that a component is dead weight. Only the mechanism metric has a
  realistic chance of resolving anything, and only if the effect is consistent across tasks.
- **`verdictFor` is not evidence.** gnomon's own verdict rule (`packages/gnomon-core/src/ablate.ts`,
  `verdictFor`) labels a component `load_bearing` whenever its removal raises refusal-bucket cells by any amount
  with no pass gain (`pass_delta <= 0 && refusals_candidate > refusals_base`), **without any significance test**;
  in v1 that rule produced two `load_bearing` labels from +3 refusals in cells that still passed. The runner
  records gnomon's per-unit label (`gnomon_row_verdict`) and re-applies the rule to the pooled numbers
  (`gnomon_verdict_label_NOT_EVIDENCE`) for transparency only. **The write-up reports pass deltas with McNemar
  p (and the mechanism metric with its sign-flip p) and does not treat a `load_bearing`, `neutral`, `harmful` or
  `inconclusive` label as evidence for or against any component.**
- **No removal recommendation** follows from this run alone, whatever it shows, and any `docs/EVIDENCE.md` row
  it produces states n = 24 pairs, the MDE, and uses the verdict words above.

### Controls

- **Negative controls:** the placebo arm (an inert section removed with the same machinery) and base-vs-base
  self-flip (above). Expected: placebo pass delta and hidden-share delta near 0, not significant.
- **Apparatus positive controls (done, deterministic):** the fixture table in §4 (the hidden check rejects the
  stub and the naive solution and accepts the reference), and the wire test (§8), in which `gnomon eval --ablate`
  itself scored a written reference as pass 1.0, a naive solution as fail with partial hidden share, and a
  no-op as fail, through the same runner.
- **Behavioural positive control:** none budgeted (there is no ablatable component known to move this model's
  pass rate on these tasks). A known limit: a null on every component cannot distinguish "no component matters"
  from "the design cannot see it", and the MDE says the latter is likely.

## 8. Wire test and smoke runs (before data)

- **Wire test** against a scripted fake model (`benchmarks/v068-ab/stub_model_freehand_v2.mjs`, port 18931; no
  real model; :18080 not contacted), recorded in `wire_test.json`: across 53 requests (10 units), **0** requests
  carried a system message after the first, and 15 requests carried the `[verify]` hand-back as a `user` message
  beginning `[gnomon] The declared verification for this repository failed after your changes.` Resume was
  exercised (a second invocation skipped the 4 finished units). The model-listing refusal was exercised for a
  wrong model id and a dead port.
- **Smoke runs:** only the fake-model runs above, written outside the repository; no value from them is read as
  a result and none is pooled.
- **Dry run:** `dry_run_plan.json` (the 120-unit order, arms, families, pins) and `expected_pins.json` (what the
  live run must match).

## 9. Other harnesses

n/a: no other harness is named.

## Estimated wall clock

v1 measured ~15 s per cell on similar-size Python tasks with this model and server. These tasks have longer
specifications; estimate 15–35 s per cell plus ~1–2 s gnomon overhead per unit: **~60–140 min, central ~100
min** for 240 cells. The per-cell step caps bound a pathological run far higher (every cell at 42 steps would
take several hours); if the first wave's mean exceeds 45 s/cell the operator may stop after a complete wave and
**report the completed waves only** (whole waves are balanced across components by construction; the reduced n
and its larger MDE are reported). That stop is decided on wall clock alone, never on outcomes.

Launch (resumable, from the repo root, with nothing else on :18080):

```
node benchmarks/v068-ab/run_ablate_freehand_v2.mjs
```

## Amendments

<!-- **Amendment N (YYYY-MM-DD HH:MMZ; written BEFORE | AFTER reading any outcome).** What changed, why, and
     which cells it affects. Never edit text above this line after the pre-registration commit. -->
