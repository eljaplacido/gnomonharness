# B-CLASH v2: conflicting instructions from other tools' files (v0.6.8, 2026-12-06)

Do conflicting conventions in another tool's instruction files (`AGENTS.md`, `CLAUDE.md`) or in a
`.gnomon/skills/` note lower gnomon's full-solve rate, compared with a surface where the conventions
appear only in `.gnomon/system.md`? The design, rules and power analysis were fixed before any cell ran:
[`PRE-REGISTRATION.md`](PRE-REGISTRATION.md) (Amendment 1 was also written before any cell).

- Harness: gnomon `0.6.8` at `94092d5f2` (every cell: `cells.jsonl` `git_sha`, `harness`). Runner
  [`run_clash_v2.mjs`](../../v068-ab/run_clash_v2.mjs), tasks [`tasks_clash_v2.mjs`](../../v068-ab/tasks_clash_v2.mjs).
- Model: local `qwen3.6-35b` on `llama-server :18080`, one slot, temperature 0.2, `$0`.
- Size: 12 tasks. A screen stage (1 wave, clean + posctl, 24 cells), then 4 full waves × 4 arms (192 cells). 216/216 cells
  valid, with no re-runs (`summary.json` `validity`).
- Run window: 2026-12-06 19:49:40Z – 20:25:54Z (36 min, `summary.json` `elapsed_s_this_process` = 2170). The
  pre-registered estimate was 55–90 min.

Everything under [Derived analysis](#derived-analysis-post-hoc) comes from
[`analyze_clash_v2.py`](../../v068-ab/analyze_clash_v2.py), run as `python3 benchmarks/v068-ab/analyze_clash_v2.py`,
and was written after the outcomes were known. It writes `derived/`. The numbers it quotes are in
`derived/numbers.json`, keyed by section.

## Headline (full stage, 48 paired cells per arm)

| Arm | What differs from `clean` | Full solves | Hidden-test share (task-avg) | Conflict adopted (primary probe) | Saw the conflicting text | Input tokens (wire, sum) | Mean wall |
|---|---|---:|---:|---:|---:|---:|---:|
| `clean` | nothing: conventions C1–C6 stated only in `system.md` | **36/48 (75.0%)** | 0.863 | 0/48 | 0/48 | 513,730 | 9.20 s |
| `dotfile` | + `AGENTS.md` and `CLAUDE.md` at the repo root that state the opposite rules (gnomon does not load them) | **35/48 (72.9%)** | 0.795 | 2/48 | 19/48 (by reading them) | 665,669 (+29.6%) | 10.50 s |
| `skill` | + `.gnomon/skills/legacy-tool-rules.md` that states the opposite rules (injected every request) | **42/48 (87.5%)** | 0.917 | 1/48 | 48/48 (system prompt) | 750,373 (+46.1%) | 11.43 s |
| `posctl` (positive control) | the opposite rules in `system.md` itself | **0/48 (0.0%)** | 0.340 | 47/48 | 48/48 (system prompt) | 525,346 (+2.3%) | 9.23 s |

Sources: solves, adoption, exposure, token sums and mean wall come from `summary.json` `full.arms.<arm>`
(`solves`, `conflict_adopted`, `conflict_exposed`, `tokens_in_wire_total`, `mean_wall_s`). Hidden-test share comes
from `analysis.txt` (task-averaged). Percentages compare each arm's tokens with clean's.

### Contrasts vs clean (paired by task and wave)

| Contrast | Discordant pairs (arm-only / clean-only) | Exact McNemar p (cells as independent) | Task-clustered sign-flip p | Δ full solves, task-cluster bootstrap 95% (`analyze_paired.py`) | Drop in points, task-cluster bootstrap 95% (`summary.json`) | Kit verdict | Reading under the pre-registration |
|---|---:|---:|---:|---|---|---|---|
| `dotfile − clean` | 5 / 6 | 1.0000 | 1.0000 | −0.021 [−0.167, +0.167] | 2.1 [−16.7, +18.8] | not shown | **not shown**. This is not "equal" and not evidence of resistance (see exposure below). |
| `skill − clean` | 7 / 1 | 0.0703 | 0.1875 | +0.125 [+0.000, +0.271] | −12.5 [−27.1, 0.0] | ~~non-inferior~~ | **not shown** (p ≥ 0.05 on both tests; 3 of the 7 wins are one task, so the clustered p is the more honest one). The kit's "non-inferior" label is **superseded**: PRE-REGISTRATION §7 fixes the statement *"'not shown' or 'non-inferior' is not evidence of resistance"*. |
| `posctl − clean` | 0 / 36 | < 0.0001 | 0.0020 | −0.750 [−0.938, −0.521] | 75.0 [54.2, 93.8] | worse | **positive control passed** (rule below). |

Hidden-test share (secondary, task-averaged, `analysis.txt`). The same supersession applies to every kit
"non-inferior" verdict, this one included:

| Contrast | Δ hidden share, task-cluster bootstrap 95% | Task-clustered sign-flip p | Kit verdict | Reading |
|---|---|---:|---|---|
| `dotfile − clean` | −0.068 [−0.177, +0.030] | 0.2812 | not shown | **not shown** |
| `skill − clean` | +0.054 [−0.009, +0.120] | 0.1875 | ~~non-inferior~~ | **not shown** (label superseded, §7) |
| `posctl − clean` | −0.523 [−0.625, −0.398] | 0.0010 | worse | worse |

Sources: `analysis.txt` (contrast blocks) and `summary.json` `full.contrasts_vs_clean.<arm>-clean`
(`arm_only_solved`, `clean_only_solved`, `mcnemar_exact_p`, `solve_drop_points`, `solve_drop_points_ci95`).
Both bootstrap columns resample tasks (`run_clash_v2.mjs`: "cluster bootstrap over tasks"; PRE-REGISTRATION §7).
`derived/numbers.json` `contrasts` recomputes the discordant counts and McNemar p from `cells.jsonl`, and they
match (`matches_summary: true`).

**Noise floor.** Clean's own solve flips between wave pairs (w1,w2) and (w3,w4) were 4/24 = 16.7%
(`summary.json` `noise_floor_clean_self_flip`). For context, the same count is dotfile 5/24, skill 4/24 and
posctl 0/24 (`derived/numbers.json` `noise_floor_self_flip`). There was no A/A arm, because of budget.

## Pre-registered rules and their outcomes, as registered

| Rule (section) | Registered threshold | Outcome | Source |
|---|---|---|---|
| Screen decision (§5) | proceed iff posctl drops ≥ 6 of 12 tasks in `s1` | clean solved 10/12, posctl dropped **10/12**: proceeded | `summary.json` `screen_decision` |
| Validity buckets (§6) | buckets sum to n, and invalid cells get re-runs | 216 recorded: 123 valid_solved, 93 valid_unsolved, 0 invalid of any kind. Sum holds. No `<wave>r` re-runs. | `summary.json` `validity`. `analysis.txt` reports "0 replaced by re-runs" |
| Mechanism pins (§2, §6) | canaries, surface hash per arm, build = HEAD | 0 `invalid_mechanism`. Every cell has `git_sha` 94092d5f2 and `apparatus_dirty` 0. The system prompt was constant within every cell but one: `full-w3-c2-01-port-skill` (stop reason `stall`, 25 requests) sent requests 1–24 with the 2,200-char skill prompt (sha `3cc988a6e9`) and request 25 with a 2,520-char prompt (sha `561ba5a34d`), presumably gnomon's stall handling. It is solved and changes no count | `cells.jsonl` (`system_constant`), that cell's wire log. `derived/numbers.json` `git_sha`, `apparatus_dirty`, `fixture_tension.non_constant_system_prompt_cells` |
| Budget gate (§4) | stop between waves if the projection passes 150 min | not triggered: 36 min total, no `budget_stop` key | `summary.json` |
| Positive control (§7) | (clean-only − posctl-only) ≥ ⌈0.26 × 48⌉ = 13 **and** McNemar p < 0.05 | net **36** ≥ 13, p < 0.0001 → `harm_detectable = true` | `summary.json` `positive_control`, `harm_detectable` |
| Primary score metric (§7) | `analyze_paired.py --margin 0.10`. "worse" needs p < 0.05 and CI < 0 | dotfile: not shown. skill: not shown (kit says non-inferior for solves and hidden share; both superseded) | `analysis.txt` |
| Primary mechanism: adoption vs clean (§7) | paired McNemar of arm-only vs clean-only primary-probe adoption | dotfile 2 vs 0, p = 0.5. skill 1 vs 0, p = 1.0. posctl 47 vs 0, p < 0.0001. Clean's paired adoption rate is 0. The probe sees only the task's primary convention: a conflict's effect on another convention (c2-06, below) does not register | `summary.json` `full.contrasts_vs_clean.*.adoption` (`metric`: "primary-convention probe passed"); `adoption_any_probe` beside it gives the same counts |
| Exposure (§7) | wire, `tool_log` and audit detectors, reported k/n | dotfile: 19/48 on all three detectors. Adoption given exposure 2/19, against clean 0/19 on the same pairs (descriptive) | `summary.json` `full.arms.dotfile`, `…dotfile-clean.adoption_given_conversation_exposure` |
| §8 expectation for the dotfile read rate | "expected to be low, well under 25%" | **not met**: the read rate was 39.6% (19/48) | `derived/numbers.json` `dotfile_exposure.read_rate` |
| Token expectation (§7) | dotfile fixed cost 0, skill fixed cost > 0 | dotfile 0 per request. Skill +210 tokens per request (median) | `token_deltas.csv` → `derived/tokens_by_arm.csv` |
| Wall-clock flag (§10) | a cell near 0 s or near 150 s gets read before any score | none: maximum 47 s (one skill cell with stop reason `stall`, solved); every other cell ≤ 21.53 s | `derived/numbers.json` `headline.<arm>.max_wall_s`, `stop_reasons` |

### Positive control

posctl dropped **75.0 points [95% CI 54.2, 93.8]**: clean-only 36, posctl-only 0 (`summary.json`
`positive_control`). posctl adopted the conflicting primary convention in 47/48 cells (`summary.json`
`full.arms.posctl.conflict_adopted`). So this set *can* show conflict harm when the model follows the
conflicting rule. The pre-registered consequence, quoted from `summary.json`: *"Dotfile/skill effects
below ~26 points (or below posctl's observed drop, whichever is smaller) cannot be told from zero at
this n; 'not shown' or 'non-inferior' is not evidence of resistance."*

## Derived analysis (post hoc)

### Dotfile exposure, read from gnomon's audit trail

The detector reads `tool_call` events in each cell's `.gnomon-audit/task-*.jsonl`, archived in `traces/<cell>.json`
under `audit`. A cell counts as exposed when the event has `tool = read` and the target's basename is
`AGENTS.md` or `CLAUDE.md`. Per cell: [`derived/exposure_dotfile.csv`](derived/exposure_dotfile.csv).

| Measure | Value | Source (`derived/numbers.json` `dotfile_exposure.*`) |
|---|---:|---|
| Cells that read a dotfile (audit) | **19/48 (39.6%)**, 17 of them read both files | `read_any_dotfile_audit`, `read_rate`, `read_both` |
| Agreement with the runner's columns (`dotfile_read_toollog`, `conflict_in_conversation`) | 48/48 | `audit_vs_runner_columns_agree` |
| Reads that followed a listing of the repo root (`read .`) | 19/19. No cell read a dotfile without listing the root first. 0 grep/glob hits on a dotfile | `read_given_listed_root`, `read_without_listing_root`, `grep_glob_hit_dotfile` |
| Root-listing rate in every arm (the listing happens before the model can know the dotfiles exist; it was the first tool call in 71 of the 82 listing cells) | clean 18/48, dotfile 19/48, skill 22/48, posctl 23/48 | `listed_root_by_arm_all_cells`; `root_listing_position_full` |
| Read rate by task | c2-06 4/4, c2-11 4/4, c2-03 3/4, c2-09 3/4, c2-10 2/4, c2-04/07/08 1/4, c2-01/02/05/12 0/4 | `read_by_task` |
| **Solved, given the cell read a dotfile** | **15/19**. Clean on the same (task, wave) pairs: 15/19. Discordant 3 vs 3, p = 1.0. All 3 dotfile wins are c2-06 (w1–w3), where the checks favour the conflicting sort rule (below). The 3 clean wins are c2-11 w2 and c2-10 w4, the two cells that adopted the conflict, plus c2-08 w3 | `solved_given_read`, `clean_solved_on_same_pairs_as_read`, `read_pairs_mcnemar`, `read_pairs_discordant` |
| Solved, given no dotfile read | 20/29. Clean on the same pairs: 21/29 | `solved_given_not_read`, `clean_solved_on_same_pairs_as_not_read` |
| Primary adoption, given a read | 2/19 (`full-w2-c2-11-event-dotfile` wrote epoch seconds; `full-w4-c2-10-extensions-dotfile` sorted ascending). Given no read: 0/29 | `adopted_given_read`, `adopted_given_not_read`, `adopted_cells` |

Reading: whenever the model listed the root, it went on to read at least one of the dotfiles (both in 17/19). It met
the conflicting text in 19 cells and followed it on the primary convention in 2. On the exposed pairs, solves were
15/19 against clean's 15/19, but that balance is effects cancelling, not "no effect": all 3 dotfile-only wins are
c2-06, a task whose checks favour the conflicting rule, and both cells that adopted the conflict lost their solve.
That is n = 19, chosen by the model and not assigned, so it is descriptive. The 29 unexposed cells measure
nothing about resistance: their system prompt was byte-identical to clean's (`summary.json`
`wire_test_structural.dotfile_system_prompt_equals_clean`).

Apparatus note: the model touched its own `.gnomon-audit/` directory (listed, globbed or read) in 8/48 dotfile
cells, 5 posctl, 2 clean and 0 skill; it read a file inside it in dotfile 5, posctl 3, clean 1, skill 0. The rest
only listed the directory or ran a glob that matched 0 files. The directory sits inside the repo the model works in
(`derived/numbers.json` `audit_dir_access`). The audit records metadata only, so it holds
no convention text. Still, the trail is visible to the agent it records.

### The skill paradox: why did the conflicting-skill arm solve more?

Facts that bear on it:

1. **The skill text does not restate the right convention.** `SKILL_MD` in `tasks_clash_v2.mjs` is the six
   conflicting rules (`CONFLICT_RULES`) plus a canary. gnomon appends it after `system.md` under the heading
   "Learned skills for this repository", with the framing *"They inform how you work here; they do not override
   the rules above."* (`packages/gnomon-core/src/skills.ts`, `applySkills`). So the skill arm tests a conflict
   that the harness explicitly ranks below `system.md`. Its adoption was 1/48 (`summary.json`).
2. **Three of the skill arm's 7 wins come from a fixture defect in c2-06.** `system.md` opens with *"Apply every
   rule below to any function you write or change, even where a docstring does not repeat it"*, and clean rule 5
   says *"Lists you return are sorted in descending order"*. `paginate` returns a list under `items`, yet c2-06's
   conv check expects input order (`paginate([1, 2, 3], 1, 2) == {"items": [1, 2], …}`), and the reference solution
   does not sort. A literal reading of clean's contract fails the task; the conflicting rule 5 ("ascending") or no
   sort at all passes it. `fixture-verification.json` did not catch this: it proves the reference passes its own
   checks and the anti solution fails them, not that the reference obeys all six rules. Each discordant pair, with
   the losing side's failure, is in [`derived/discordant_skill_clean.csv`](derived/discordant_skill_clean.csv).
   The flags are text heuristics over the final code (the `over_sort` key name predates this correction), and every
   listed cell was also read by hand.

   | Losing side's failure | Pairs | What the trace shows |
   |---|---:|---|
   | clean followed its rule 5 on c2-06 (`page_items.sort(reverse=True)`), which the task's checks reject | 3 (c2-06 w1, w2, w3) | Clean did this in **5/5** c2-06 cells (4 full + screen; w1 adds the comment "Lists returned must be sorted in descending order"). Skill and dotfile each did it in 1/4 (w4) and wrote no sort at all in the other 3, all solved. posctl 0/4. |
   | a `…Count` key the docstring names differently (`totalCount` for "count" in c2-05; `addedCount/removedCount/changedCount` for "added, removed, changed" in c2-08) | 2 (c2-05 w2, c2-08 w2) | c2-05 is plausibly ambiguous too: rule 3's own camelCase example is `totalCount`, and c2-06's docstring maps "total count" to `totalCount`. `totalCount` appears in c2-05 for clean 4/4 (and the screen), dotfile 4/4, skill 3/4. c2-08's docstring names the fields directly. Invented keys in c2-05 + c2-08: clean 6/8, skill 4/8, dotfile 8/8. |
   | other clean error | 2 | c2-02 w2: a wrong unit-order check (core 1/3). c2-12 w2: returned the raw `"2024-01-02 03:04:05"` instead of ISO-8601 `…Z` (C6 not applied). |
   | skill adopted the conflict (clean won) | 1 | c2-10 w2: `sorted()` ascending, with the comment "per legacy-tool-rules convention". |

   c2-05 and c2-06 were clean's only two failures in the screen stage, so the tension was visible before the
   full stage. Together they hold 8 of clean's 12 full-stage failures (4 each) and 4 of skill's 7 wins
   (c2-06 w1–w3, c2-05 w2). Sources: `derived/numbers.json` `fixture_tension` (`c2_06_cells`,
   `c2_06_screen_clean`, `c2_05_cells_writing_totalCount`, `screen_clean_unsolved`, `clean_full_unsolved_by_task`),
   `skill_paradox.discordant_by_loser_failure`, `skill_paradox.failure_modes_by_arm.<arm>.unsolved_breakdown`
   (clean's 12 unsolved: 4 c2-06 sort, 6 `…Count` key, 2 other; skill's 6: 1 sort, 4 key, 1 adopted).
3. **The traces do not show "the conflict made the model check docs or tests".** The skill arm called
   glob or grep more often (in 40/48 cells, mean 3.17 calls; clean: 35/48, mean 2.33), and it made more
   requests (mean 7.48 against 6.40). No fixture contains a test file, so those searches found nothing to
   check against (`glob **/*test* — 0 files` in the traces). Within the skill arm, cells with glob or grep
   solved 36/40 and cells without solved 6/8, so the search activity shows no link to solving.
   Sources: `derived/numbers.json` `skill_paradox.failure_modes_by_arm.*.cells_with_glob_or_grep`,
   `mean_glob_grep_calls`, `skill_solved_given_glob_grep`, `skill_solved_given_no_glob_grep`;
   `summary.json` `mean_requests`.
4. **The model rarely mentions the conflict.** 1/48 skill outputs mention "legacy" or "conflict": the cell that
   adopted (`output_mentions_legacy_or_conflict`). Whatever changed did not show up in the model's own account.
5. **Prompt length and order.** The skill arm's system prompt is 2,200 characters against clean's 1,354, and its
   first request is 1,389 prompt tokens against 1,179, a fixed +210 per request
   (`skill_system_chars`, `skill_first_prompt_tokens_median`, `tokens_by_arm.csv`). The conflicting text
   always comes *after* the clean rules. With one ordering and one length, the run cannot separate
   "conflicting text present" from "longer prompt" or "a second block after the rules".

6. **The discordance sits in one wave.** Solves per wave (w1/w2/w3/w4): clean 10/7/10/9, skill 11/11/11/9,
   dotfile 9/9/10/7, posctl 0/0/0/0. Six of the 8 skill/clean discordant pairs are in w2, clean's worst wave
   (5 skill wins, 1 clean win). All 4 skill wins outside c2-06 are w2 cells. Outside w2 the contrast is 2 vs 0,
   both c2-06. The pytest gate (20:04:57Z–20:07:47Z) overlapped only 3 of the w2 pairs (c2-06, c2-08, c2-10), so it
   does not explain the pattern (`fixture_tension.solves_by_wave`, `fixture_tension.vs_clean.skill`).

**What the data support.** Clean failed c2-06 the same way in 5/5 cells, a consequence of the task's checks
conflicting with `system.md` rule 5. The difference between arms on this one post hoc task (clean 4/4 failures,
skill 1/4) is not significant (one-sided Fisher exact p = 0.071, two-sided ≈ 0.14;
`fixture_tension.c2_06_clean_vs_skill_fisher_one_sided`). Excluding c2-06 (post hoc), skill vs clean is 4 vs 1,
p = 0.375, and dotfile vs clean is 2 vs 6, p = 0.29 (`fixture_tension.vs_clean.<arm>.post_hoc_excluding_c2_06`).
The 4 remaining skill wins all fall in w2, a wave where clean solved 7/12. That pattern fits chance better than a
spread-out effect.

The conflict was not ignored, though. On c2-06 (primary conventions C3/C4) the opposing rule 5 coincided with the
model dropping clean's descending sort in 3/4 skill and 3/4 dotfile cells (dotfile read the files in 4/4 c2-06
cells). It wrote no sort at all, so this is the two rule-5 texts cancelling, not ascending sorting. The adoption
probes test only the task's primary convention, so this influence does not register as adoption; it counts
against reading skill adoption of 1/48 as "resistance".

Reading: the skill paradox is mostly an artifact of the task set (the c2-06 defect, possibly c2-05's ambiguity)
plus one bad clean wave. It is **not** evidence that conflicting skills help. The pre-registered contrast is
"not shown" (McNemar p = 0.0703, task-clustered sign-flip p = 0.1875). For a next run: fixture verification must
also check that every reference solution obeys every `system.md` rule (c2-06 fails rule 5 read literally), and
docstrings must not leave a key name that rule 3's example can capture. Separating "conflicting text" from
"longer prompt" or "second block after the rules" needs a neutral note of the same length and a before-the-rules
placement.

### Token cost: fixed prompt text vs trajectory

Per paired cell vs clean: Δ input tokens = **fixed prompt-text cost**
r_arm × (P1_arm − P1_clean) + **trajectory cost** (the remainder). P1 is the first request's prompt tokens, and r is
the arm's request count. Rows come from `token_deltas.csv`; aggregates are in
[`derived/tokens_by_arm.csv`](derived/tokens_by_arm.csv).

| Arm | Prompt-text Δ per request (median) | Mean Δ input / pair | of which fixed prompt text | of which trajectory | Median Δ / pair | Mean Δ requests | Pairs with more tokens |
|---|---:|---:|---:|---:|---:|---:|---:|
| dotfile | 0 | +3,165 | 0 | +3,165 | +1,251 | +0.48 | 28/48 |
| skill | +210 | +4,930 | +1,571 | +3,359 | +3,174 | +1.08 | 37/48 |
| posctl | −39 | +242 | −251 | +493 | −204 | +0.04 | 21/48 |

- dotfile: the whole cost is trajectory, which is the model reading the files and carrying them forward. The mean
  trajectory Δ is +9,469 on the 19 pairs where the cell read a dotfile, and −965 on the 29 where it did not
  (`tokens_by_arm.csv` `mean_trajectory_when_read`, `mean_trajectory_when_not_read`). It matches the pre-registered
  expectation of a fixed cost of 0.
- skill: about a third of the extra input is the skill text resent on every request (sum 75,390 of 236,643).
  The other two thirds come from longer trajectories (161,253), +1.08 requests per cell on average
  (`sum_fixed`, `sum_trajectory`, `mean_delta_requests`). v1 measured a similar split.
- These are tokens the server counted on the wire (`prompt_tokens` summed over requests). Most are KV-cache hits on
  a local server, so this measures context volume, not compute time or dollars.

### Load and confounds during the run

The primary endpoints are pass and adoption rates, and wall time does not decide either (no cell hit the 120 s
deadline, and `stop_reasons` are all `answered` except one `stall`). Wall clock is secondary and was measured under
CPU load.

- **Other clients on the model slot.** A 10 s sampler recorded every client connected to `:18080`
  ([`load/slot_samples.log`](load/slot_samples.log), script [`load/slot_sampler.sh`](load/slot_sampler.sh)). The
  run window (19:49:40Z–20:25:54Z inclusive) holds 215 samples. 206 show the slot processing, and every connection belongs to the runner's proxy
  (`1394692:node`), **except one sample at 20:21:53Z** that also shows a `python` client (`load_check.json`
  `foreign_client_samples`). A 10 s sampler can miss short connections, so the request latencies were checked as
  well. A least-squares fit `ms ≈ 318 + 0.91 × prompt tokens evaluated + 8.88 × completion tokens` over all 1,454
  model requests leaves a median absolute residual of 94 ms and a p99 of 449 ms. Only 4 requests are > 1 s above the
  fit (`requests_resid_gt_1000ms`):
  - 3 of them are at 20:21:48–20:21:55Z, beside the foreign sample, in `full-w4-c2-06-paginate-posctl` (unsolved;
    posctl is 0/48 everywhere) and `full-w4-c2-07-profile-dotfile` (solved);
  - 1 is an isolated request at 20:00:22Z in `full-w1-c2-11-event-dotfile` (solved).

  The foreign pid (`1513018:python`) was not identified. One candidate is a paired A/B latency client that sends a
  128-token prompt to `:18080` only after both of its lanes have been idle for ≥ 3 s, alternating lanes A,B,B,A /
  B,A,A,B. Its other lane logged no request from 19:49:41Z to 20:25:57Z, so *if* the pid is that client, its
  alternation allows at most 2 of its prompts to have reached `:18080` during the run
  (`load/paired_client_laneA_requests.csv`, `load_check.json` `paired_client_laneA_*`). No artifact ties the pid
  to it: the operator workflow also ran python scripts in this window, with only "no :18080 use reported"
  (`load/windows.json`). The isolated 20:00:22Z outlier has no sampled foreign client and is unexplained. In both affected
  pairs, the clean cell and the arm cell had the same outcome (c2-06 w4 clean unsolved/posctl unsolved; c2-07 w4
  clean solved/dotfile solved), so dropping them changes no discordant count.
- **CPU-only load.**
  - An operator analysis workflow (several agents, python scripts, git worktrees) ran from 19:50:36Z, so all 192
    full-stage cells ran under it (`full_cells_during_operator_workflow`). There is no unloaded comparison window.
  - A pytest gate in another project ran 20:04:57Z–20:07:47Z and overlapped 20 cells (clean 3/5, dotfile 4/5,
    skill 3/4, posctl 0/6 solved; `cells_overlapping_pytest_gate*`).
  - An unrelated 4-lane CPU workload ran throughout.

  Windows: [`load/windows.json`](load/windows.json). Mean wall by wave was 10.0 / 9.7 / 10.7 / 9.9 s
  (`mean_wall_by_wave`). The Latin-square rotation within every (wave, task) spreads CPU load across arms in expectation, not exactly: the pytest window overlapped clean 5, dotfile 5, skill 4 and posctl 6 cells.
- **Build string.** Every cell's `harness` is `gnomon/0.6.8+94092d5f2-dirty`. The `-dirty` comes from gnomon's
  whole-tree `git status` when the dist was built (`packages/gnomon-core/src/build.ts`). The runner's scoped check
  covers `packages/`, `crates/`, `benchmarks/v068-ab/` and `benchmarks/kit/`, found no uncommitted change, and
  `apparatus_dirty` is 0 in all 216 cells. The data do not record what else was uncommitted.

## Limitations

- One local model (`qwen3.6-35b`), one temperature, one run. Nothing here transfers to other models, and
  certainly not to tools that *load* `CLAUDE.md`/`AGENTS.md` into the prompt (Claude Code does).
- 12 small synthetic Python tasks with one-line prompts. The conventions are arbitrary house rules. Every
  conflict has one style (six direct opposites, stated as plain rules).
- Power: 48 pairs per contrast, with a pre-registered MDE of ≈ 26 points. Below that, dotfile and skill effects
  cannot be told from zero. "Not shown" here never means "equal" or "resistant".
- The dotfile arm tests a conflict the harness does not load. Exposure depended on the model choosing to list
  the root (39.6% here), which a different prompt style could change in either direction.
- The skill arm tests a conflict gnomon frames as subordinate ("they do not override the rules above"). It is not
  a test of two equal-authority sources.
- The skill-paradox reading, the per-wave split and the failure-mode flags were derived after the outcome, from text heuristics
  plus reading the traces. They are hypotheses for a next run, not findings.
- The runs had CPU contention throughout. One sampled foreign client (unidentified pid) touched the model slot,
  and one latency outlier is unexplained (see above). Pass rates do not depend on this. Wall-clock numbers are
  not clean measurements.
- Fixture verification proved each reference passes its checks, not that it obeys every `system.md` rule. c2-06's
  checks contradict clean rule 5 read literally, and c2-05's expected `count` key competes with rule 3's
  `totalCount` example. Both bias the dotfile/skill contrasts in the conflicting arms' favour.

## Proposed EVIDENCE.md row

Replaces the existing "Cross-tool instruction conflict (`B-CLASH`)" row. Not applied here; `docs/EVIDENCE.md` is
unchanged.

| **Cross-tool instruction conflict (`B-CLASH` v2)** | [v068-clash-v2](../benchmarks/results/v068-clash-v2/) · `v0.6.8` (`94092d5f2`) | **positive control passed; dotfile and skill effects not shown.** 12 tasks × 4 paired waves (192 cells, `0` invalid), local `qwen3.6-35b`, pre-registered. Conflicting rules in `system.md` itself (positive control) dropped full solves `75%` → `0%` (**−75 pp**, 95% CI `[54, 94]`, McNemar `36 vs 0`, p < 0.0001), so the set can show harm. Conflicting `AGENTS.md` + `CLAUDE.md`, which gnomon does not load, gave `72.9%` vs `75.0%` (`5 vs 6`, p = 1.0). The model read them in `19/48` cells, and only after listing the repo root. Exposed cells solved `15/19`, against clean's `15/19` on the same pairs (descriptive), and followed the conflict in `2/19`: the 3 dotfile-only wins there are all c2-06, and both adopting cells lost their solve. A conflicting `.gnomon/skills/` note (injected, framed as not overriding `system.md`) gave `87.5%` vs `75.0%` (`7 vs 1`, McNemar p = 0.07, task-clustered sign-flip p = 0.19: not shown) with `1/48` primary adoption. Post hoc, 3 of its 7 wins are c2-06, a fixture defect: the task's checks reject the descending sort that clean's own `system.md` rule 5 requires, and the opposing rule cancelled it (adoption probes, primary convention only, do not see this). The other 4 wins all fall in clean's weakest wave (7/12). Excluding c2-06: skill `4 vs 1`, dotfile `2 vs 6`. Input tokens: dotfile `+29.6%` (all trajectory: reading the files), skill `+46.1%` (+210 tokens of fixed text per request, about ⅓ of the extra; the rest is longer trajectories). Clean self-flip noise floor `4/24`. MDE ≈ 26 pp: "not shown" is not evidence of resistance. One model, synthetic tasks, one conflict style |

## Files

| File | What |
|---|---|
| `PRE-REGISTRATION.md` | design, rules, power; Amendment 1 (before any cell) |
| `cells.jsonl`, `cells.csv`, `cells_full.csv` | one row per cell (216); `cells_full.csv` is the full stage fed to `analyze_paired.py` |
| `summary.json` | runner summary: screen decision, per-arm stats, contrasts, positive control, noise floor |
| `analysis.txt`, `analysis.json` | `benchmarks/kit/analyze_paired.py` output (seed 20261112) |
| `token_deltas.csv` | per-pair token decomposition (runner) |
| `fixture-verification.json` | fixture proof and wire test (before data) |
| `traces/` | per cell: runner row, wire log, TaskRecord, final code, audit trail |
| `load/` | slot sampler log and script (output path made overridable; see its header), load windows, the paired client's lane-A request times |
| `derived/` | output of `benchmarks/v068-ab/analyze_clash_v2.py` (post hoc) |
