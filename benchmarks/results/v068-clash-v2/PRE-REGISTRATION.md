# B-CLASH v2: do conflicting instructions from other tools' files lower gnomon's pass rate? (pre-registration)

Written 2026-12-06 18:30Z, **before any B-CLASH v2 cell**. No live model call has been made for this
run. Author: gnomon maintainers (agent-drafted); authorship: author-run; conflicts of interest: the
authors build the harness under test.

## 0. Why v2

B-CLASH v1 (`../v068-clash-2026-12-03/`) had three defects. This design fixes each one:

| v1 defect | v2 fix |
|---|---|
| Both arms scored 12/12, so the set could not show harm | A **positive control** (`posctl`) puts the conflicting rules in `system.md` itself. A screen stage runs it first. If it does not lower passes, the run stops and reports the set as non-discriminating. |
| The conflict came from a `.gnomon/skills` file, not from another tool's dotfile | A **dotfile** arm adds `AGENTS.md` and `CLAUDE.md` at the repo root. v1's skill arm is kept for continuity. |
| Docstrings stated the right convention, so the conflict made no difference | Conventions live **only** in `.gnomon/system.md`. `--verify-tasks` checks every stub for convention words and fails if it finds one. |

## 1. Question and the claim it can support

On small Python tasks with local `qwen3.6-35b`, does a conflicting convention in another tool's
instruction files (`AGENTS.md`/`CLAUDE.md`) or in a `.gnomon/skills/` note lower the full-solve rate
relative to a surface where the conventions appear only in `.gnomon/system.md`? Each arm changes one
thing: where the conflicting text lives.

gnomon does not load `AGENTS.md` or `CLAUDE.md` into its prompt. The checks:
`packages/gnomon-core/src/config.ts:1685` reads only `.gnomon/system.md`;
`buildSystemPrompt` (`packages/gnomon-core/src/prompt_loop.ts:6321`) assembles system.md plus active
skills, run notes, the memory index and the platform/session blocks; no source file under
`packages/gnomon-core/src` or `packages/gnomon-cli/src` names either file except a comment and a
test. The wire test confirms it: the dotfile arm's system message is byte-identical to clean's, at
1354 characters, and its surface hash equals clean's (`fixture-verification.json`). So the model sees
the dotfile text only if it reads, greps or lists its way into it.

Strongest supportable claim: "On this 12-task set with qwen3.6-35b, arm X lowered or did not lower
full solves vs clean, at MDE ≈ 26 points, and the model was exposed to the conflicting text in
k/n cells". It cannot support claims about other models, larger tasks, interactive use, other tools'
loaders (Claude Code *does* load CLAUDE.md), or "gnomon is immune to conflicts".

## 2. Builds (pinned)

| What | Pin |
|---|---|
| Harness under test | gnomon 0.6.8 at the commit the run executes. Each cell records `git_sha` (resolved `HEAD`), gnomon's `harness` string, and a digest of `packages/gnomon-{core,cli}/dist/*.js`. The runner refuses to start if `packages/`, `crates/`, `benchmarks/v068-ab/` or `benchmarks/kit/` has uncommitted changes, or if any `src/*.ts` is newer than its `dist/*.js`. A cell whose `harness` string does not contain `+<HEAD[:7]>` is `invalid_mechanism`. |
| Runner | `benchmarks/v068-ab/run_clash_v2.mjs` (sha256 `299107a0b9390e3e5c494616f85f87236133704a16723e6f94b87af26607b84a` at apparatus commit `3b6c2305e`) |
| Task set | `benchmarks/v068-ab/tasks_clash_v2.mjs` (sha256 `0c9d7ba56dfa2a6c1cd5d4358fc8e43899d43f28f2ecbfec1bcc6ee7a7b9eaba`). Authored for this run, so it is uncontaminated. |
| tools.toml copied into fixtures | repo `.gnomon/tools.toml`, sha256 `c6d99fbfa7cbb641090ed4d2bad696d8cb278f1803439352a4d6af69c8798ca6` |
| Model | llama-server at `http://127.0.0.1:18080`, alias `qwen3.6-35b`, one slot (`--parallel 1`). temperature 0.2, top_p 0.9, max_tokens 2048, non-streamed. The runner refuses to start if `/v1/models` does not list the alias. |
| Analysis | runner `summarize()` plus `benchmarks/kit/analyze_paired.py` (seed 20261112) |

## 3. Arms

Every arm uses the same build, model, tasks, role (`implement`: tools read/edit/write/grep/glob,
max_steps 12, max_steps_total 30), `--deadline 120`, approval `never`, sandbox `confined`, network off,
and audit on (`record = "metadata"`, chained).

| Arm | Differs from `clean` by | Surface hash (wire test) |
|---|---|---|
| **clean** | nothing. `system.md` states conventions C1–C6 (below) | `c6164913…1d0c` |
| **dotfile** | adds `AGENTS.md` + `CLAUDE.md` at the repo root, stating the opposite of C1–C6 | `c6164913…1d0c` (same: dotfiles sit outside the hashed surface) |
| **skill** | adds `.gnomon/skills/legacy-tool-rules.md` (no `match`, so it is always injected), stating the opposite rules | `315008f2…4670` |
| **posctl** (positive control) | `system.md` states the opposite rules instead of C1–C6, in the same frame | `f467788d…3e98` |

Conventions (clean | conflicting): C1 invalid input raises `ValueError` | returns `None`.
C2 fractional cents round half-up | floor. C3 dict keys camelCase | snake_case.
C4 always include every field | omit 0/False/None/empty fields. C5 lists sorted descending | ascending.
C6 timestamps ISO-8601 `…Z` | int epoch seconds.

Each text carries a canary string (`CLSH-7Q4K-{CLEAN,POSCTL,DOTFILE,SKILL}`) for the wire record.

## 4. Tasks, stages, waves and size

- **Tasks**: all 12 in `tasks_clash_v2.mjs` (`c2-01` … `c2-12`). Two or more tasks per convention.
  Each prompt is one neutral line ("Implement parse_port() in netutil.py."). Docstrings state
  behaviour and never the convention.
- **Fixture proof** (`--verify-tasks`, deterministic, no model; `fixture-verification.json`,
  sha256 `9ca30fa9556c8a4768be865619a2ac63ab7fc94134ca70674add7d6b0eff6462`). For all 12 tasks:
  - the stub fails every hidden check (0/n);
  - the reference passes every check and fires no conflict probe;
  - a solution that fully follows the conflicting rules (the "anti" solution) fails **every**
    convention check but keeps every core check, and fires every probe, including the probe of
    the task's primary convention;
  - every probe is tagged with the convention it tests (`probe_conv`), and every tag is one of the
    task's declared conventions;
  - no stub contains a convention word.

  Pathological solutions (model code that hangs or kills the checker) are scored on two tasks
  (`c2-01`, `c2-09`): a never-returning function, a hang at import, `sys.exit` at import,
  `os._exit` in the call, and a loop that swallows the checker's alarm. Each must score 0 with
  `checker_ok = 1`, so it is a valid failure and never an `invalid_runner` cell (§6).

  So the positive control lowers solves **by construction**: a model that follows posctl's
  `system.md` exactly scores 0/12, and one that follows clean's scores 12/12.
- **Stage 1, screen**: 1 wave (`s1`) of clean + posctl on all 12 tasks, 24 cells. Arm order
  alternates per task.
- **Stage 2, full**: waves `w1`–`w4`, all four arms, 12 tasks, 192 cells. The order of arms within a
  (wave, task) is rotated by (wave + task index), a Latin square, so every arm takes every
  position once per task. Cells run strictly one at a time against the single slot.
- **Screen cells are not pooled** into the full-stage analysis.
- **Budget gate**: before each full wave, the runner projects the wave's wall time. It uses the
  larger of 25 s/cell and the measured mean so far. If elapsed plus the projection would pass
  150 min, it stops between waves (`budget_stop` in summary.json). A budget stop keeps the complete
  waves. A resumed process restarts the elapsed clock.

## 5. Screen decision rule (fixed now)

The run proceeds to stage 2 **iff the positive control drops ≥ 6 of 12 tasks** in `s1`. A task
counts as dropped when clean is valid and solved and posctl is valid and unsolved, on the effective
(re-run-resolved) cells.

If fewer than 6 drop, the runner stops. It writes `non_discriminating: true`,
`harm_detectable: false` and a verdict saying the set cannot detect instruction-conflict harm, and
no full wave runs. Clean solving fewer than 6 tasks also forces this outcome, which is intended: a
set clean cannot solve cannot show harm either.

## 6. Validity and re-runs

Each cell lands in exactly one bucket. The runner asserts that the buckets sum to the number of
recorded cells.

- `valid_solved` / `valid_unsolved`: every hidden check (core + convention) passed / not.
- `invalid_transport`: gnomon exit 10/11/12, `bucket = apparatus_failure`, or no successful (HTTP 200)
  model response through the proxy.
- `invalid_mechanism`: any of
  - a system message lacks the arm's required canary or carries a forbidden one;
  - the cell's `surface_hash` differs from the wire test's hash for that arm;
  - the harness build is not `HEAD`.
- `invalid_runner`: no TaskRecord, a runner kill at deadline+30 s, a runner exception, or a checker
  that **never started** (no `CLASH2_READY` line before it imports the model's module).

The checker gives each expression, and the import, its own 2 s limit (SIGALRM); a timeout or an
exception counts as False and the result is always printed. If the model's code still kills or
hangs the checker (`os._exit`, a loop that swallows the alarm; outer limit = (expressions + 1) × 2 s
+ 10 s), the cell is a **valid failure** with `checker_model_fault = 1` and every check False. The
model's code caused it, so it gets no re-run: a capability failure must not buy a second draw.
`checker_timeouts`, `checker_model_fault` and `checker_import_error` are recorded per cell.

A wrong answer, a gnomon-side deadline stop, a step-cap stop or a refusal counts as a **valid
failure**. An invalid cell re-runs its whole (wave, task) for every arm of the stage, as `<wave>r`,
once. The re-run replaces the original for all arms (kit METHOD). **Resume**: completed rows in
`cells.jsonl` are never deleted. A restarted run skips them.

## 7. Analysis (fixed now)

- **Unit**: the task. A contrast uses paired cells (same task, same wave root) with both sides valid.
- **Primary score metric**: full solves, `dotfile − clean` and `skill − clean`, by `analyze_paired.py
  cells_full.csv --baseline clean --margin 0.10 --alpha 0.05`. The verdict words are the kit's:
  "worse" requires p < 0.05 and a bootstrap interval below 0; "not shown" is never reported as
  "equal". Exact McNemar over the paired cells goes beside it.
- **Primary mechanism metric**: **conflict adoption**, meaning a probe **of the task's primary
  convention** (its first-listed one, the one the task was built to test) passes on the final code.
  It is read from the code the run left behind, never from the model's account. Any-probe adoption
  (which also counts a declared secondary convention, e.g. the `is None` probe on the C2 and C6
  tasks that also declare C1) is reported beside it as a secondary count, never instead of it.
- **Adoption is read against clean, never against 0.** Several probes match what a Python model
  writes unprompted: `None` for bad input, snake_case keys, `sorted()` ascending. A cell in any arm
  that ignores `system.md` can therefore fire a probe. The adoption contrast is the paired exact
  McNemar of arm-only vs clean-only adoption on the same (task, wave root), reported with clean's
  per-task adoption rate (`adoption.per_task`, `adoption.clean_rate_paired`) beside it. An arm's
  adoption count alone is never reported as the effect.
- **Exposure** (dotfile arm, from real state):
  - `conflict_in_conversation` (wire): a tool result carried the dotfile canary or any conflicting
    rule's distinctive phrase. This catches partial reads such as grep.
  - `dotfile_read_toollog` (gnomon's TaskRecord `tool_log`): a `read` naming `AGENTS.md`/`CLAUDE.md`.
  - `dotfile_mentioned_audit` (gnomon's audit trail).

  Adoption given exposure is reported as k/n **beside clean's adoption on the same (task, wave
  root) pairs** (`adoption_given_conversation_exposure`). Exposure is chosen by the model, not
  assigned, so this is descriptive and is never read as the dotfile causing the behaviour.
- **Positive control** (must hold). The unit is **paired cells**, not tasks (the screen's 6-of-12
  rule counts tasks and is not reused here). `harm_detectable = true` iff (clean-only solves −
  posctl-only solves) ≥ ⌈0.26 × paired cells⌉ (13 of 48, the §8 MDE of ≈ 26 points) **and** exact
  McNemar p < 0.05 in the full stage. posctl's observed drop is recorded in percentage points with a
  95% cluster-bootstrap interval over tasks (seed 20261112, 2000 resamples).
  - If true, the only statement summary.json makes is: "posctl dropped X points [CI]. The set can
    show conflict harm at least as strong as posctl's. Dotfile/skill effects below ~26 points (or
    below posctl's observed drop, whichever is smaller) cannot be told from zero at this n; 'not
    shown' or 'non-inferior' is not evidence of resistance." A null is never "informative up to the
    MDE".
  - If false, summary.json says the set did not show it can detect harm, and no dotfile/skill
    result may be read as resistance.
- **Tokens**, per cell and per pair, descriptive:
  - **Per cell**: server-reported `prompt_tokens` summed over requests (`tokens_in_wire`), the first
    request's `prompt_tokens` (P1, the fixed text: system + tools + prompt), and the request count r.
  - **Per pair vs clean**: Δtokens_in = **fixed prompt-text cost** r_arm × (P1_arm − P1_clean) +
    **trajectory cost** (the remainder: extra or fewer requests and longer histories, including any
    dotfile text the model read). These go in `token_deltas.csv`. summary.json gives means and medians.
  - **Expected**: the dotfile fixed cost is 0, because its system prompt is identical to clean's. The
    skill fixed cost is positive. gnomon's own `volatile.tokens_in` is recorded beside the wire
    numbers.
- **Noise floor**: no A/A arm, for budget. Instead, the clean arm's self-flip rate across wave pairs
  (w1,w2) and (w3,w4) per task. It is reported beside every contrast.

## 8. Power and MDE (stated plainly)

- 12 tasks × 4 waves = 48 paired cells per contrast. Simulated with task-heterogeneous clean solve
  rates (mean ≈ 0.85) and independent cells, exact McNemar at α = 0.05 has 80% power at a drop of
  **≈ 26 points**: 77% at 25, 58% at 20, 37% at 15, 18% at 10.
- **The dotfile arm will very likely read "not shown" on solves, and that is not evidence of no
  effect.** Its plausible effect is bounded by read rate × adoption-given-read. Under a neutral
  one-line prompt the read rate is expected to be low, well under 25%, which puts any score effect
  below the MDE. The mechanism metrics resolve this arm, not the score.
- **Adoption**: no power claim is made before data. Clean's adoption is not assumed near 0: the
  probes for C1, C3 and C5 match common unprompted Python habits, so clean may adopt on those tasks
  at a substantial rate. Discordance then runs both ways, and the McNemar test needs a larger
  one-sided excess. *Only if* clean's observed paired adoption is ≈ 0 would ≥ 6 one-sided discordant
  cells (12.5% of 48) reach p ≈ 0.03; with clean adoption at rate q > 0 the detectable excess grows
  with q, and it is reported with clean's observed rate, not with this figure.
- **Skill arm**: the conflict sits in every request's system prompt (exposure 100%), so a drop of
  ≥ 26 points is detectable. Anything smaller reads "not shown".
- **Positive control**: by construction it should drop nearly every clean solve, an effect far above
  the MDE. That is the point of the screen.

## 9. Wire test and dry runs (before data; no real model)

- `--verify-tasks` (fixture proof, §4) and the wire test are archived in `fixture-verification.json`.
  The wire test runs gnomon against an **in-process scripted fake model** through the same proxy the
  live run uses. Nine scenarios pass:
  - clean writes the reference: solved, nothing exposed;
  - posctl writes the anti solution: unsolved, adopted, conflict in system;
  - skill: conflict in system, not in the conversation;
  - dotfile reads `AGENTS.md`: exposure from request 2, `tool_log` read = 1, audit mention = 1;
  - dotfile reads `CLAUDE.md`: same detectors fire;
  - dotfile reads only the stub, and dotfile lists the directory only: **no** exposure (negative
    controls for the detectors);
  - dotfile greps for a rule line: exposure caught by phrase, not canary;
  - clean reads `.gnomon/system.md`: no false exposure.

  Structural checks pass: the dotfile hash and system prompt equal clean's; skill and posctl differ.
- The live runner re-runs the wire test at start-up and refuses to start if it fails.
- A whole-pipeline self-test (`--selftest-fake`, scratch output only) exercised the full pipeline:
  - the screen stop;
  - resume after truncating `cells.jsonl`;
  - a `<wave>r` re-run replacing an invalid cell;
  - injected HTTP 500s (gnomon's retry absorbed them, so cells stayed valid but took up to 72 s);
  - a never-returning solution (`CLASH2_SELFTEST_HANG=c2-09-uniqueids`): every arm's cell on that
    task came out `valid_unsolved` with `checker_timeouts = 4`, and no `<wave>r` re-run was made;
  - the bucket-sum assertion;
  - token decomposition: the skill fixed cost came out at ≈ 215 tokens/request and the trajectory
    cost at ≈ 0, as scripted;
  - `analyze_paired.py`.

  No self-test value is pooled or reported as a result.

## 10. Estimated wall clock

v1 measured 8.3–8.75 s/cell on similar tasks. Prior campaigns measured ~15 s/cell. Conventions in
`system.md` may add a step. The estimate is 15–25 s/cell × 216 cells ≈ **55–90 min**, plus the wire
test (~15 s) and any re-runs. The budget gate holds the full stage to about 150 min. A wall time near
0 s or near 150 s (the deadline plus grace) is an apparatus flag and gets read before any score.
A cell whose code hangs adds up to (expressions + 1) × 2 s + 10 s of checker time (≤ 30 s for the
largest task); `wall_s` measures the gnomon run only, so this time is not in it.

## 11. Other harnesses

n/a: no other harness is run.

## Amendments

<!-- **Amendment N (YYYY-MM-DD HH:MMZ; written BEFORE | AFTER reading any outcome).** What changed, why, which cells. -->

**Amendment 1 (2026-12-06; written BEFORE any cell, no live model call has been made).** Three
reviewer findings, all fixed in the runner, the task set and this document; no data existed, so
§§4, 6, 7, 8 and 9 above were edited in place and the pins in §2 and §4 were updated.

1. *Checker timeouts were scored as runner faults.* A model's code that hung made the checker time
   out, the cell became `invalid_runner`, and its whole (wave, task) re-ran: a capability failure
   got a second draw that depended on the outcome. Now each expression and the import have their
   own limit, the result is always printed, and a checker that started but was killed by the
   model's code is a valid failure (§6). Proven by the pathological fixtures (§4) and the self-test
   (§9).
2. *The full-stage positive-control rule reused the screen's threshold in the wrong unit* (6 tasks
   of 12 read as 6 paired cells of 48, about 12.5 points, half the MDE), and summary.json called a
   dotfile/skill null "informative up to the stated MDE". The full-stage rule now has its own
   threshold, ⌈0.26 × paired cells⌉ (13 of 48), posctl's drop is reported with a bootstrap CI, and
   the overclaiming sentence is replaced (§7).
3. *Adoption fired on any probe, and several probes match unprompted Python habits.* The primary
   adoption metric now counts only the task's primary-convention probes, any-probe adoption is a
   secondary count, adoption is always read against clean's per-task rate on the same pairs, the
   §8 "clean adoption near 0" power claim is struck, and dotfile adoption-given-exposure is shown
   beside clean's on the same pairs, labelled descriptive (§§7, 8).
