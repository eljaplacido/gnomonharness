# E-PARALLEL (Local-Only Lane: `L3` `--attempts 3` vs `L1`) (v0.6.8, 2026-11-29)

**Headline verdict (pinned `v0.6.8` / `09c96aac4`, `qwen3.6-35b` local on GX10, `$0` cloud spend, 8 hard brownfield tasks × 2 paired waves = 32 live cells, 0 apparatus failures):**
- **No quality lift over `L1` when `[attempts] check` is a weak smoke test (`not shown` on solves, `non-inferior` on hidden share):**
  - **Full solves (external hidden suite):** `L3` (`--attempts 3 --apply`) **2/16 (12.5%)** vs `L1` **3/16 (18.8%)** — delta **−6.2 pp**, exact McNemar `1 vs 2`, **p = 1.0000** (`not shown`).
  - **Hidden-test share:** `L3` **84.3%** vs `L1` **83.8%** — delta **+0.5 pp**, bootstrap 95% CI `[−4.7, +5.6] pp`, sign-flip **p = 1.0000** (`non-inferior`).
  - **Why (`mechanism`):** Both `L1` and `L3` passed the in-repo `[attempts] check` on **16/16 (100%)** of cells. Because `gnomon task --attempts 3` stops as soon as Attempt 1 passes `[attempts] check`, `L3` triggered **early-stop on 16/16 cells** (`mean_attempts_run = 1.0`, `chosen_attempt > 1` was **0/16**). Attempts 2 and 3 were cleanly cancelled with 0 wasted tokens, but because the smoke check did not catch the remaining hidden edge-case bugs, `L3` could never improve over Attempt 1.
  - **Latency & tokens:** `L3` averaged `50.49 s` (`123,411` total tokens) vs `L1` `41.73 s` (`76,435` total tokens) — variance driven by one long `par-expr-eval` run at `temperature = 0.6`; worktree creation + external check overhead itself was negligible.

## Operational Takeaway

`gnomon task --attempts <k>` is **strictly bounded by the strength of `[attempts] check`**:
1. Early-stop cancellation works cleanly (`16/16` cancelled attempts 2–3 when Attempt 1 passed `[attempts] check`).
2. Running `--attempts 3` against a shallow smoke test adds zero hidden-test accuracy over `k = 1`, because Attempt 1 passes the smoke check and short-circuits retries. To gain value from speculative attempts, `[attempts] check` must be a comprehensive test suite capable of rejecting broken first attempts.
3. Cloud-rescue (`HYB`) and cloud-only (`CLD`) Terminal-Bench arms from [`../v068-nextgen/PRE-REGISTRATION.md`](../v068-nextgen/PRE-REGISTRATION.md) remain pending (require billed cloud endpoints).

## Apparatus

- **Harness build:** `gnomon/0.6.8` (`09c96aac4`)
- **Surface:** Identical `.gnomon/` per task across `L1` and `L3` (`temperature = 0.6`, `top_p = 0.95`, `[attempts] max = 3, max_parallel = 1`); only CLI invocation differed (`--attempts 3 --apply` vs single `gnomon task`).
- **Tasks (8 non-saturating brownfield Python/Node tasks):** `dup-handlers`, `whitespace-table`, `state-machine-transitions`, `js-event-bus`, `par-cron-matcher`, `par-glob-matcher`, `par-diff-apply`, `par-expr-eval`.

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- GBS-REPORTING v0.2 record: [`result.json`](result.json)
