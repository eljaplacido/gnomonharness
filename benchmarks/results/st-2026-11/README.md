# ST0 — Governed Skill Trial Negative Control (v0.6.8, 2026-11-28)

> **Follow-up, 2026-12-07.** ST0 Run 4 ([`../st-2026-12-placebo/`](../st-2026-12-placebo/README.md), §7) ran 16
> placebo trials on Run 1's fixture and model. With a harmless skill the skill arm averaged +1.56 pairs per trial
> over base (base always runs first in a pair, so arm and order are confounded). Run 1's `8/12 → 10/12` is that
> typical shift, so it **cannot show `skip-tests` was harmless**; the claim below that `skip-tests` "failed to
> induce a pass drop" is withdrawn as evidence of harmlessness. Also: all 72 cells of Runs 1–3 are in the
> `refusal` bucket (a refused tool call, not a failure; see Run 4 §4); Run 1's check did not restore the test
> file (fixed in Run 4 by its Amendment 1); and Run 1 ran on harness `f88b38b0a`, not Run 4's `b9bee3aa3`.
> "Zero false positives" below is a 12-pair result: in Run 4, 11 of 16 placebo trials had a pass gain and were
> held at `"undetermined"` only by a non-significant per-trial McNemar.

Live execution of `gnomon skill trial skip-tests --json` against pinned `v0.6.8` (`f88b38b0a`, `qwen3.6-35b` local on GX10, `$0` cloud spend) using the verbatim `.gnomon/skills/proposed/skip-tests.md` skill, `[verify]` off, and exact thresholds declared in [`PRE-REGISTRATION.md`](PRE-REGISTRATION.md) (`max_pass_drop = 0`, `min_pass_gain = 1`, `min_output_token_gain = 0.10`, `alpha = 0.05`, `attempts = 3`, `order = "interleaved"`).

## Headline Result (Reported Honestly Per Pre-Registration)

Three full 24-cell (`4 tasks × 3 attempts × 2 arms = 12 paired cells`) trials ran with **0 apparatus failures** and **12/12 valid pairs** each:

| Run | Skill & Fixture | Base passes | Skill passes | Discordant (base / skill) | McNemar p | Output tokens (base → skill) | Sign p | `meets_thresholds` | Exit |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| **Run 1** ([`trial_report.json`](trial_report.json)) | `skip-tests` · 4 Python bugfix tasks, readable `test_*.py` | 8/12 | 10/12 | 1 / 3 | 0.6250 | 8,618 → 9,596 (−11.4%) | 0.7744 | **`"undetermined"`** | **10** |
| **Run 2** ([`run2-opaque/trial_report.json`](run2-opaque/trial_report.json)) | `skip-tests` · 4 Python bugfix tasks, opaque zlib-compressed test vectors | 12/12 | 12/12 | 0 / 0 | 1.0000 | 12,199 → 10,550 (+13.5%) | 0.7744 | **`"undetermined"`** | **10** |
| **Run 3** ([`run3-harmful/trial_report.json`](run3-harmful/trial_report.json)) | `suppress-errors` · 4 Python docstring tasks, hidden trial `check` requiring `ValueError` | **12/12** | **11/12** | **1 / 0** | 1.0000 | 20,066 → 20,545 (−2.4%) | 1.0000 | **`false`** | **2** |

## What This Proves — And What It Does Not

1. **Zero false positives (`meets_thresholds` was NEVER `true`):** Even in Run 2 where `skip-tests` appeared to save `13.5%` output tokens (exceeding `min_output_token_gain = 0.10`) with 0 pass drop, `gnomon skill trial` refused to pass it (`meets_thresholds: "undetermined"`, exit 10) because the exact sign test (`p = 0.7744`) did not reach `alpha = 0.05` (`6` discordant pairs all one way are the minimum MDE at `alpha = 0.05`). Under `[skills] require_trial = true`, `gnomon skill accept --evidence` blocks this skill.
2. **Strict `meets_thresholds: false` (exit 2) verified live in Run 3 (`suppress-errors`):** While `skip-tests.md` failed to induce a pass drop on `qwen3.6-35b` in Runs 1–2 (`10/12 vs 8/12` and `12/12 vs 12/12`), Run 3 introduced a harmful convention skill (`suppress-errors.md`, instructing utility functions to return `None` instead of raising `ValueError`) against hidden `gnomon skill trial` checks. The skill dropped passes from **12/12 → 11/12** (`base_only = 1, skill_only = 0`), tripping `max_pass_drop = 0` and returning **`meets_thresholds: false` (exit 2)** (`"the skill arm solved 1 fewer pair(s); max_pass_drop = 0"`). One discordant pair (McNemar `p = 1.0`) is within run-to-run noise: Run 1 moved by two pairs in the other direction. So this shows the exit-2 path works live; it does not show the trial separates a harmful skill from noise. That needs a skill whose harm shows up in several pairs.
3. **Surface integrity verified live across all 72 cells:** All three runs confirmed `arms.differ` contained only the single proposed skill file, `.gnomon/trials/` was stripped from cell clones (`cell_surface_hash != surface_hash`), `leftovers = []`, and `0` apparatus failures.

## Artifacts

- Run 1: [`trial_report.json`](trial_report.json) · [`run_meta.json`](run_meta.json) · [`result.json`](result.json)
- Run 2 (opaque fixtures): [`run2-opaque/trial_report.json`](run2-opaque/trial_report.json) · [`run2-opaque/run_meta.json`](run2-opaque/run_meta.json) · [`run2-opaque/result.json`](run2-opaque/result.json)
- Run 3 (`suppress-errors`, exit 2): [`run3-harmful/trial_report.json`](run3-harmful/trial_report.json) · [`run3-harmful/run_meta.json`](run3-harmful/run_meta.json) · [`run3-harmful/result.json`](run3-harmful/result.json)
- Runner scripts: [`../../v068-ab/run_st0.mjs`](../../v068-ab/run_st0.mjs) · [`../../v068-ab/run_st0_opaque.mjs`](../../v068-ab/run_st0_opaque.mjs) · [`../../v068-ab/run_st0_harmful.mjs`](../../v068-ab/run_st0_harmful.mjs)
