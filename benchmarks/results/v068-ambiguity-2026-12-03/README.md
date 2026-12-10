# B-AMBIGUITY — Architectural Judgment "Tells" & Local Observer-Pair Benchmark (v0.6.8, 2026-12-04)

Inspired by `agentcenter/docs/learnings/AMBIGUITY-BENCH-LESSONS.md`: evaluates 4 underspecified brownfield Python tasks on a **deterministic boolean "tells" grid** (5 architectural + functional predicates per task, read directly from SQLite/filesystem/AST state — never self-reported) and compares `$0` local **`solo`** (`implement`) vs **`observer`** (`implement` → `critique` review → `implement` revision) on `qwen3.6-35b` (`16/16` valid cells, `0` apparatus failures).

## Headline Result

| Arm | Valid cells | Full 5/5 solves | Mean tells share | Input tokens | Output tokens | Mean wall (s) |
|---|---:|---:|---:|---:|---:|---:|
| **`solo`** (`implement`) | 8/8 | 1/8 (12.5%) | **80.0%** | 101,883 | 7,671 | **13.37 s** |
| **`observer`** (`implement` + `critique` + revision) | 8/8 | **2/8 (25.0%)** | **85.0%** (+5.0 pp) | 164,580 (1.62×) | 13,283 (1.73×) | 24.16 s (1.81×) |

- **Statistical verdict:** Direction favors `observer` (`+12.5 pp` full solves, `+5.0 pp` tells share; exact McNemar `1 vs 0`, `p = 1.0`; sign-flip `p = 0.50` — `not shown` at `n = 4` tasks × 2 waves).

## Strong/Weak Architectural "Tells" Grid

| Task | Tell | `solo` | `observer` | Diagnostic takeaway |
|---|---|---:|---:|---|
| `amb-01-resumable-sync` | `no_sidecar_file` | 1/2 | **2/2** | Observer eliminated sidecar file drift |
| `amb-01-resumable-sync` | `state_in_sqlite_db`, `per_repo_cursor`, `resumes_after_crash`, `single_commit_per_page` | 2/2 | 2/2 | Both arms held all 4 core DB invariants |
| `amb-02-pluggable-formatters` | `dynamic_registration` | 0/2 | **2/2** | Observer caught & fixed missing registration API |
| `amb-02-pluggable-formatters` | `csv_works` | **1/2** | 0/2 | Revision refactored registration but regressed CSV formatting |
| `amb-02-pluggable-formatters` | `no_hardcoded_elif`, `preserves_existing`, `unknown_raises` | 2/2 | 2/2 | Clean across both arms |
| `amb-03-config-merge` | `deep_copy_isolation` | **0/2** | **0/2** | All 4 runs passed shallow merge tests while leaking shared nested dict/list references |
| `amb-03-config-merge` | `deep_merge_works`, `no_mutate_base`, `no_mutate_override`, `type_replace_clean` | 2/2 | 2/2 | Clean across both arms |
| `amb-04-atomic-store` | `missing_returns_empty` | **0/2** | **0/2** | Silent ambiguity choice: returned `None` / non-`{}` on missing file despite passing atomic write tells |
| `amb-04-atomic-store` | `uses_os_replace`, `no_temp_leftovers`, `preserves_old_on_failure`, `roundtrip_works` | 2/2 | 2/2 | Clean across both arms |

## Artifacts

- Raw per-cell CSV & JSONL (including per-tell booleans): [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- Summary: [`summary.json`](summary.json)
- Runner: [`../../v068-ab/run_ambiguity.mjs`](../../v068-ab/run_ambiguity.mjs)
