# E-PARALLEL (Regime B — Local-Only Lane with Strong External `[attempts] check`: `L3` vs `L1`) (v0.6.8, 2026-12-03/04)

**Headline verdict (pinned `v0.6.8` / `b4888149e`, `qwen3.6-35b` local on GX10, `$0` cloud spend, 8 hard brownfield tasks × 2 paired waves = 32 live cells, 0 apparatus failures):**
- **Full solves doubled (`50.0%` vs `25.0%`, `+25.0 pp`) once `[attempts] check` was a discriminating external regression suite (direction favors `L3`; underpowered for `p < 0.05` at `n = 16` pairs):**
  - **Full solves (external hidden suite):** `L3` (`--attempts 3 --apply`) **8/16 (50.0%)** vs `L1` **4/16 (25.0%)** — delta **+25.0 pp**, bootstrap 95% CI `[−6.2, +62.5] pp`, exact McNemar `5 vs 1`, **p = 0.2188** (`not shown`).
  - **Mechanism — retries actually fired and recovered solves:** Unlike Regime A ([`../v068-parallel-local-2026-11-29/`](../v068-parallel-local-2026-11-29/), where a weak smoke check passed `16/16` on Attempt 1 and caused `mean_attempts_run = 1.00`), the strong external check rejected broken Attempt 1 patches cleanly: `mean_attempts_run = 2.13`, `early_stop_cells = 8`, `chosen_attempt > 1` on **9 cells**, including live multi-attempt solve recoveries on `whitespace-table` (w1: Attempt 3 passed `8/8`) and `state-machine-transitions` (w2: Attempt 2 passed `8/8`).
  - **Clean-worktree safety explains the `hidden_share` inversion (`62.9%` vs `87.1%`):** On the 8 cells where *no* attempt passed the full regression check (`par-cron-matcher`, `par-glob-matcher`, `par-diff-apply`, `js-event-bus`), `gnomon task --attempts 3 --apply` **refused to apply an unverified partial patch**, leaving the worktree cleanly at HEAD (initial baseline `0/5`–`3/8`), whereas `L1` left broken `7/8` partial edits in the working tree.
  - **Compute & latency trade-off:** `L3` averaged `119.78 s` (`196,207` total tokens, `$0` local) vs `L1` `46.52 s` (`60,688` total tokens) — **2.57× wall clock** for **2× full solves** with zero unverified partial patches applied.

## Contrast With Regime A (Weak Smoke Check)

| Regime | `[attempts] check` | `L1` solves | `L3` solves | `L3` `mean_attempts_run` | `L3` `early_stop` | Verdict |
|---|---|---:|---:|---:|---:|---|
| **Regime A** ([`v068-parallel-local-2026-11-29`](../v068-parallel-local-2026-11-29/)) | Shallow in-repo smoke test | 3/16 (18.8%) | 2/16 (12.5%) | 1.00 | 16/16 | Null (`p = 1.0`) — smoke check never rejected Attempt 1 |
| **Regime B** (this run) | Full external edge-case regression suite | 4/16 (25.0%) | **8/16 (50.0%)** | **2.13** | 8/16 | **+25.0 pp** (McNemar `5 vs 1`, `p = 0.2188`; `not shown` at `n = 16`, retries & clean-reject verified) |

## Apparatus

- **Harness build:** `gnomon/0.6.8` (`b4888149e`)
- **Surface:** Identical `.gnomon/` per task across `L1` and `L3` (`temperature = 0.6`, `top_p = 0.95`, `[attempts] max = 3, max_parallel = 1`, external full regression suite in `[attempts] check`); only CLI invocation differed (`--attempts 3 --apply` vs single `gnomon task`).
- **Tasks:** Identical 8 non-saturating brownfield Python/Node tasks as Regime A (`dup-handlers`, `whitespace-table`, `state-machine-transitions`, `js-event-bus`, `par-cron-matcher`, `par-glob-matcher`, `par-diff-apply`, `par-expr-eval`).

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- GBS-REPORTING v0.2 record: [`result.json`](result.json)
- Runner: [`../../v068-ab/run_parallel.mjs`](../../v068-ab/run_parallel.mjs) (`--strong-check`)
