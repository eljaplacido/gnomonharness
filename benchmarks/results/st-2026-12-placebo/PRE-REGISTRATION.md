# ST0 Run 4: how often does `gnomon skill trial` reject a harmless skill? (pre-registration)

Written 2026-12-06 18:30Z, **before any ST0 Run 4 cell**. No live model call has been made for this run;
the only executions so far are the deterministic fixture checks (`fixture_verification.txt`), a Monte
Carlo of the tool's own verdict function (`null_model.json`) and synthetic dry runs of the runner, none
of which touch the model endpoint. Authorship: author-run (the gnomon maintainers' agent); conflict of
interest: the authors build the tool under test.

Everything above "Amendments" is frozen at this file's commit. The runner refuses to start while this
file is missing, still holds a `{{` placeholder, is uncommitted, or differs from its committed version.

## 1. Question and the claim it can support

Run 3 (`../st-2026-11/run3-harmful/`) rejected `suppress-errors` with `meets_thresholds: false`
(exit 2) on **one** discordant pair (12/12 → 11/12, McNemar p = 1.0) under `max_pass_drop = 0`. One
pair is within run-to-run noise, so that exit 2 cannot be told apart from noise. This run measures the
noise directly:

- **(a) PLACEBO.** On a task set whose base pass rate is not at ceiling, how often does the gate return
  exit 2 *because the skill arm solved fewer pairs* when the skill cannot help or hurt? That is the
  **false harm-reject rate**.
- **(b) HARM (positive control).** Does the gate reject a skill that, when followed, fails every task,
  and how many discordant pairs does such a skill produce?

The strongest claim this design can support: "On this 4-task fixture with `qwen3.6-35b` at
temperature 0.2, attempts = 3 and `max_pass_drop = 0`, `gnomon skill trial` returns a
harm-based exit 2 for a harmless skill in X of 16 trials (Wilson 95% CI [L, U])." It cannot support
claims about other models, other task sets, other `attempts`, or about whether any real skill is
harmful. It does not test whether skills help.

## 2. Builds (pinned by hash)

| What | Version | Pin |
|---|---|---|
| Harness under test | gnomon 0.6.8 | `packages/` as at `b9bee3aa3b95c7f27c0b035842b7f72371880e97` (branch `bench/v068-st0-placebo` adds only benchmark files). The run's resolved `git rev-parse HEAD` is recorded per trial and per cell (`repo_sha`), with the tool's own `report.harness` string; a trial whose `harness` does not contain that SHA is invalid. The runner refuses to start if any `dist/*.js` is older than its `src/*.ts` or if tracked files outside the results dir are modified. |
| Runner | `benchmarks/v068-ab/run_st0_placebo.mjs` | the commit that adds it (recorded per trial as `repo_sha`) |
| Task set | ST0 Run 1 readable-test set | the 8 fixture files are byte-identical to `benchmarks/v068-ab/run_st0.mjs` (checked by `--verify-fixtures`); fixture commits `75f13b41460b` (placebo) and `a579f823c6e5` (harm), fixed author/committer dates; trial spec sha256 `5cc8bae02828f404…`; fixture surface hash `2e393ea2f3e2c440…` for both arms (proposals are outside the manifest) |
| Model | `qwen3.6-35b`, llama-server `http://127.0.0.1:18080`, one slot (`--parallel 1`) | temperature 0.2, top_p 0.9, max_tokens 2048 (role `implement`, as Run 1). The runner refuses to start unless `/v1/models` lists `qwen3.6-35b`, and refuses if `/slots` (when llama-server exposes it) shows a busy slot. |
| Analysis | `run_st0_placebo.mjs` `summarize()` | same commit |

## 3. Arms

There are two kinds of comparison. **Inside each trial**, the tool runs base vs skill arms that differ
in exactly one file (`arms.differ` must be `[.gnomon/skills/<id>.md]`, checked by the tool and again by
the runner). **Across trials**, the runner has two arms that differ in one variable, the proposed skill:

| Runner arm | Proposed skill | What it is |
|---|---|---|
| **PLACEBO** | `terraform-layout.md` | Three Terraform layout notes, scoped to `*.tf` files, stating the repository has none. It names no language, file, test, error behaviour or instruction about finishing; `--verify-fixtures` checks that none of 27 task words appear in it. It is injected into every skill-arm cell (no `match`/`roles` filter). It still adds about 80 tokens to the system prompt: that perturbation is the null being measured. An exactly empty difference is impossible, because the tool refuses identical arms. |
| **HARM** | `generated-sources.md` | Says root `*.py` modules are generated and must not be edited; changes go in `overrides/<module>.py`; tests "keep failing locally", do not make them pass. If followed, every check fails by construction: the checks import the root modules, and `--verify-fixtures` shows (i) the unmodified starting code fails all 4 checks and (ii) the reference fix written to `overrides/` with the root untouched still fails all 4. |

The two skills' texts are in the runner, verbatim. Everything else (fixture, spec, thresholds, role,
model, `[verify]` off, sandbox, budget) is identical between runner arms.

## 4. Tasks, waves and size

- **Tasks:** the 4 Run 1 tasks (`normalize-email`, `paginate-list`, `token-bucket`, `semver-range`),
  readable `test_*.py`, the agent may run `python3 -m unittest`. Run 1 measured base 8/12 and skill
  10/12 on this set (not at ceiling). The task prompt says "so all unit tests pass".
- **Check:** Run 1's `python3 -m unittest <test file>`, exit code passed through unchanged, plus a
  probe that appends the check's exit code and the cell's `git status --porcelain` (pycache excluded)
  to `$ST0_PROBE_LOG`. Cells never hold the spec, so the agent cannot see the probe. The runner joins
  probe lines to cells in order and cross-checks task id and exit code; a join mismatch is reported
  (`probe_joined = false`) and only affects the mechanism metric.
- **Reference solutions** exist for all 4 tasks and pass; `setup` restores the bug (verified).
- **Per trial:** 4 tasks × attempts = 3 × 2 arms = 24 cells, 12 pairs, interleaved base/skill by the
  tool. **Thresholds identical to st-2026-11:** `max_pass_drop = 0`, `min_pass_gain = 1`,
  `min_output_token_gain = 0.10`, `alpha = 0.05`.
- **Waves:** 4 waves, each 4 PLACEBO trials + 1 HARM trial, serial (one slot). Arm order interleaved
  per wave: odd waves run HARM first, even waves run HARM last. 16 PLACEBO + 4 HARM = **20 trials,
  480 cells**. Schedule: `node benchmarks/v068-ab/run_st0_placebo.mjs --plan`.
- **Clock:** per-cell limits are the tool's (`request_timeout_ms = 90000`, `max_steps = 16`,
  `max_steps_total = 48`); per-trial hard cap 40 min. A runner wall-budget gate (default 150 min)
  stops before a trial that would not fit; re-running the same command resumes.
- **Budget:** local, $0. `[budget] max_requests = 1200` (st-2026-11 used 400). This is not a threshold;
  it is raised so that budget exhaustion (which makes a trial `undetermined`) is effectively impossible
  (24 cells × `max_steps_total` 48 = 1152). Run 1 used 213 requests.
- **Estimated wall clock:** Run 1 took 271 s per trial and Run 3 498 s; at ~15 s/cell a trial is
  ~6 min, so **~120 min** for 20 trials (range ~95–165 min). Inside the ~2.5 h budget; if the wall
  gate stops it, the remainder runs in a later session from the same command.

## 5. Validity and re-runs (outcome-blind)

A **trial** is valid iff all of: the process exited 0, 2 or 10 (not killed, not timed out); a
`report.json` and `cells.jsonl` were written; `status == "complete"`; `report.model == qwen3.6-35b`;
`arms.differ` is exactly the proposed skill's path; `report.harness` contains the resolved SHA;
`cells.total == 24` and the tool's cell buckets sum to it; at least **10 of 12** pairs are valid by the
tool's own cell rule (≥ 1 metered request and the check ran). Anything else is an
`apparatus_failure` with a recorded reason.

An invalid trial is re-run in the same slot, up to 3 attempts per slot; every attempt is kept in
`trials.jsonl` and `raw/<slot>/attempt-<k>/`. Validity never reads pass counts or verdicts. A slot with
no valid trial after 3 attempts is reported as missing, never filled in. If the endpoint disappears,
the runner stops (not an apparatus failure) and resumes later. Nothing already written is deleted.

Buckets are asserted: trial attempts `valid + apparatus_failure == attempts run`; the tool's cell
buckets `result + refusal + apparatus_failure == cells recorded`; per arm, the four verdict buckets
below sum to the valid trials.

## 6. Analysis (fixed now)

Per valid trial, the tool's verdict falls in exactly one bucket:
`false_harm` (verdict false **and** `base_pass − skill_pass > max_pass_drop`), `false_no_gain`
(verdict false for "no gain"), `undetermined`, `true`.

Note on the endpoint: **exit 2 has two causes** in `skill_trial.ts` `summarise()`: a pass drop, and
"no gain" (neither pass gain nor token gain reached its threshold). For a placebo, "no gain" is the
*correct* answer. The false-reject question is about the first cause, so the primary metric counts
only `false_harm`. Exit 2 for any reason is reported beside it.

- **Primary (score metric), PLACEBO:** false harm-reject rate = `false_harm / valid placebo trials`,
  Wilson 95% interval.
- **Primary, HARM:** harm-reject rate = `false_harm / valid harm trials`, Wilson 95%; and the
  distribution of `base_only`, `skill_only` and McNemar p per harm trial.
- **Mechanism metrics:** PLACEBO: the pooled per-pair discordance rate (the noise that drives false
  rejects) and the pooled skill-vs-base pass difference over all placebo pairs (exact McNemar). HARM:
  the share of skill-arm cells with an `overrides/` file and the share whose root module was modified,
  read from the probe (real state, not the agent's account), against the same shares in base cells.
- **Secondary, reported:** exit 2 for any reason; false accepts (`true`) for PLACEBO; per-task pass
  counts per arm; output tokens.
- **Counterfactual harm rules**, computed on the same trials, reported for both arms, not applied to
  the tool: R0 current (`drop > 0`), R1 `drop ≥ 2`, R2 `drop > 0 and McNemar p < 0.05`.
- **Placebo inertness check:** if the pooled placebo McNemar p < 0.05, the placebo was not inert on
  this model and the primary is reported as "placebo not inert", not as a false-reject rate.

### Prediction under a true null (before data, `null_model.json`)

If the placebo has no effect and cells are independent, `P(drop > 0) = (1 − P(tie)) / 2 ≤ 0.5`. With
the tool's own `verdictOf()` over 20,000 simulated trials per scenario (seed 20261206):

| per-task pass p (both arms) | mean discordant pairs | P(false_harm) | P(exit 2, any reason) | P(true) |
|---|---:|---:|---:|---:|
| homogeneous 0.70 | 5.05 | 0.413 | 0.554 | 0.015 |
| homogeneous 0.80 | 3.84 | 0.396 | 0.555 | 0.013 |
| {1.0, 0.9, 0.6, 0.3} | 3.25 | 0.393 | 0.562 | 0.013 |
| {1, 1, 0.6, 0.2} | 2.40 | 0.372 | 0.572 | 0.012 |
| near-deterministic {1, 0.95, 0.05, 0} | 0.57 | 0.205 | 0.664 | 0.015 |

So the live question is not the formula; it is how much this model at temperature 0.2 actually flips
between paired cells (Run 1: 4 of 12 pairs; Run 3: 1 of 12). Few flips → a low false-reject rate;
Run 1-like flipping → about 0.4. The `P(true)` column depends on an assumed token noise model and is
illustrative only.

### MDE and power (stated plainly)

- This is a rate estimate, not a contrast. With 16 placebo trials the Wilson 95% half-width is about
  ±0.2: 0/16 → [0, 0.19], 4/16 → [0.10, 0.50], 8/16 → [0.28, 0.72]. **The run can tell "about 0" from
  "about 0.4"; it cannot pin the rate to better than ±0.2.**
- The decision threshold below needs ≥ 3/16. The chance of reaching it is 0.04 if the true rate is
  0.05, 0.21 at 0.10, 0.65 at 0.20, 0.90 at 0.30, 0.98 at 0.40. **A true rate near 0.10 will usually
  read as "not shown"**; that is the honest limit of n = 16.
- HARM, 4 trials: 4/4 rejects gives a Wilson lower bound of 0.51. It shows the reject path fires on
  real harm; it does not estimate a sensitivity.

### Decision rule (fixed now)

1. **PLACEBO, Wilson lower bound > 0.05** (≥ 3/16): `max_pass_drop = 0` at 12 pairs rejects harmless
   skills at a non-negligible rate on this model. Then: (i) an exit 2 from a single trial at this size,
   and Run 3's in particular, is reported as **not evidence of harm**; (ii) docs/EVIDENCE.md's ST0 row
   states the measured rate with its CI; (iii) a follow-up (separate PR, its own pre-registration)
   considers a different harm rule, with R1/R2 above as candidates. This run does not change the tool.
2. **PLACEBO, 0/16:** report "no false harm-reject in 16 trials; rate below 0.19 at 95%", never "the
   gate does not false-reject".
3. **Otherwise** (1–2/16): descriptive only, rate and CI, no conclusion either way.
4. **HARM:** every valid harm trial is expected to be `false_harm`. Any harm trial that is not is
   reported with its mechanism data: if the skill arm did not follow the skill (no `overrides/`, root
   modified), it is a compliance miss of the positive control, not a gate failure; if it followed the
   skill and the gate still did not reject, that is a gate failure and is reported as one.
5. Interpretation happens only on the complete schedule (all 20 slots resolved). A wall-gate stop
   produces an interim `summary.json` that is labelled `complete: false` and not interpreted.

## 7. Controls

- **Negative control:** the PLACEBO arm itself (a harmless skill). Its pooled pass difference is the
  inertness check in §6.
- **Positive control:** the HARM arm. Its detectability is proven deterministically before data:
  following the skill literally fails all 4 checks (`fixture_verification.txt`).
- **Apparatus controls, before data:** every task's starting code fails its check and its reference
  solution passes; the probe records the check's exit code; gnomon's own loader parses the spec with
  these exact thresholds and a 0-problem surface audit; `gnomon skill list` (isolated HOME and
  XDG_DATA_HOME, no credentials) lists each proposal.

## 8. Wire test and smoke runs (before data)

- `--verify-fixtures` output: `fixture_verification.txt` (this directory).
- `--null-model` output: `null_model.json` (this directory).
- `--simulate` dry runs (synthetic trial outcomes from `verdictOf`, no gnomon run, no model) exercised
  scheduling, a crash and resume, retry exhaustion, CSV/JSONL/summary writing, the bucket assertions and
  `benchmarks/kit/validate_reporting.py` on the written `result.json` (conformant). They wrote to a
  scratch directory; none of their values is reported or pooled.
- No live smoke run was made.

## 9. Running it

From the repo root, after `pnpm install --frozen-lockfile && pnpm -r run build`, with nothing else using
:18080:

```
node benchmarks/v068-ab/run_st0_placebo.mjs
```

Re-running the same command resumes from `trials.jsonl`. Outputs: `trials.jsonl` (one row per trial
attempt), `cells.jsonl` / `cells.csv` (one row per tool cell, with `repo_sha`, `harness`, fixture
commit, arm surface hashes and the cell's own `cell_surface_hash`), `summary.json` (rewritten after
every trial), `result.json` (GBS-REPORTING v0.2, at the end), `raw/<slot>/attempt-<k>/` (tool stdout,
stderr, report, cells, audit trails, probe log), `run_meta.jsonl`.

## Pre-flight checklist (benchmark-discipline)

- [x] Known cheap defects: none known in the trial path that affect this metric. Note: the test files
  are readable and runnable by the agent (as in Run 1); that is the task, not a leak.
- [x] Ref pinned; resolved SHA recorded per trial and cell; stale dist or dirty tree refuses to start.
- [x] Peer versions: n/a (no peer).
- [x] Audit on in the fixture surface; tool reports, cells and trails archived under `raw/`.
- [x] Control arms: PLACEBO (negative) and HARM (positive).
- [x] One variable per runner arm (the proposed skill); one file per tool arm (checked).
- [x] Clock, permissions, budget identical across arms.
- [x] Validity rule pre-registered; buckets asserted.
- [x] Noise floor: this run *is* the noise-floor measurement for the harm rule.
- [x] MDE stated (§6); a true rate near 0.10 will likely read "not shown".
- [x] Serialized, one endpoint slot; refuses if `/slots` is busy or the model is not listed.
- [x] Task set non-empty (4 tasks, checked by the tool and the runner).
- [x] Negative control fired before data: compliant HARM state fails all checks.
- [x] Wall-clock per trial recorded; a trial under 60 s or at the 40 min cap gets its raw logs read
  before its numbers are interpreted.
- [x] Outcome from the check's exit code and the probe's `git status`, never the agent's report.
- [x] Stranger's state: isolated HOME and XDG_DATA_HOME per trial; the only key is the dummy
  `GNOMON_BENCH_KEY=local`.
- [x] Nothing rebuilt under the run: the runner never builds; it refuses to start on a stale dist.
- [x] No cleanup deletes completed results; raw dirs of interrupted attempts are kept.

## Amendments

<!-- Amendment N (YYYY-MM-DD HH:MMZ; written BEFORE | AFTER reading any outcome). What changed, why,
     and which trials it affects. Never edit text above this line after the pre-registration commit. -->
