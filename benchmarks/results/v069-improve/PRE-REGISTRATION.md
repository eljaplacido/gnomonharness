# Pre-Registration: `E-IMPROVE` — Live End-to-End `gnomon improve --run` Pilot (`v0.6.9`)

- **Date:** 2026-12-11
- **Harness:** `gnomon` `v0.6.9` (`node packages/gnomon-cli/gnomon.js`)
- **Primary Model:** Local GX10 server (`--url`, default `http://100.86.231.23:18081/v1`, model `qwen4-35b-q8`, `$0.00` cloud spend; configurable via `--url`/`--model`).
- **Reporting Standard:** `GBS-REPORTING v0.2` (`benchmarks/kit/validate_reporting.py`).

## Research Question
Does `gnomon improve --run` (mine audit trails → draft proposal with a live local model → lint → paired interleaved probe on `.gnomon/trials/default.toml` → write `PROPOSALS` without mutating `.gnomon/`) work end-to-end on a real codebase with a live local LLM, and does a mined refusal-avoidance skill measurably reduce refusals or improve pass rate on paired trial tasks?

## Design
- **Scenarios (2):**
  1. `refusal-skill`: Python project with `bash_deny = ["pytest"]` (requiring `python3 -B -m unittest`), 3 seeded audit trails with recurring `pytest` refusals, and 4 Python bugfix tasks in `.gnomon/trials/default.toml` (`k = 2` interleaved pairs per candidate = 16 live probe cells + 1 live draft call).
  2. `memory-and-note`: Python project with 3 seeded audit trails containing a recurring successful verification command (`python3 -B -m unittest discover -s tests`) and recurring `edit_failed` turn stops, plus 4 Python bugfix tasks in `.gnomon/trials/default.toml` (`k = 2` interleaved pairs per candidate).
- **Governance Invariants (must all hold):**
  - `--dry-run --json` makes `0` model calls, writes `0` files, and deterministically mines the expected candidate family.
  - `--run --allow-host-probes --k 2 --json` exits `0`, produces lint-clean proposal(s), runs paired probe cells (`0` apparatus failures), writes `PROPOSALS`, and leaves `.gnomon/` surface hash byte-identical before human acceptance.
- **Primary Outcomes:**
  1. End-to-end governance & pipeline completion rate (`dry_run_ok`, `surface_unchanged`, `lint_clean`, `probed_pairs_valid`).
  2. Paired probe delta (`candidate` vs `base`): pass rate, refusal count (`base.refusals -> candidate.refusals`), output token delta, and step count delta — reported honestly whether `improved`, `neutral`, or `regressed`.

## Stopping & Reporting Rule
- No cherry-picking: both scenarios and all probe pairs are reported in full.
- Any endpoint preemption or transport error is logged as an apparatus failure (`valid = 0`), never silently folded into `solved = 0`.
