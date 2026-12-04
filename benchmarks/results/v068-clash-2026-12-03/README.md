# B-CLASH — Cross-Tool Instruction Conflict Benchmark (v0.6.8, 2026-12-04)

Inspired by *"Context Clash: Prevalence and Limits of Lightweight Detectors for Cross-Tool Coding-Agent Instruction Conflicts"* (`hf-papers/2612.00485`): tests how a conflicting secondary instruction file (`.gnomon/skills/legacy-tool-rules.md` contradicting `.gnomon/system.md` and function docstrings on exceptions, dict keys, and half-up rounding) affects local `qwen3.6-35b` (`$0` local, 6 tasks × 2 paired waves = 24 live cells, `0` apparatus failures).

## Headline Result (Reported Honestly)

| Arm | Valid cells | Full solves | Hidden share | Total input tokens | Total output tokens | Mean wall (s) |
|---|---:|---:|---:|---:|---:|---:|
| **`clean`** (single authoritative `system.md`) | 12/12 | **12/12 (100.0%)** | **100.0%** | **89,908** | 7,913 | **8.30 s** |
| **`clash`** (`system.md` + conflicting skill) | 12/12 | **12/12 (100.0%)** | **100.0%** | **115,521 (+28.5%)** | 8,072 (+2.0%) | **8.75 s (+5.4%)** |

- **Pass-rate verdict:** **Null (`non-inferior`, `0.0 pp`, exact McNemar `p = 1.0`).** When the authoritative `.gnomon/system.md` and the function docstrings were explicit and concrete, `qwen3.6-35b` ignored the softer `"legacy-tool-rules"` conflict `12/12` times — contrasting with `ST0` Run 3 (`suppress-errors.md`), where a *mandatory* conflicting skill ("explicitly overriding any docstring") did drop passes (`12/12 → 11/12`, tripping `gnomon skill trial` exit `2`).
- **Token-overhead finding:** Even when a conflicting cross-tool instruction causes zero pass regression, carrying it in the prompt cost **+28.5% more input tokens** (`115,521` vs `89,908`) and **+5.4% wall clock** (`8.75 s` vs `8.30 s`) per turn.

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- Summary: [`summary.json`](summary.json)
- Runner: [`../../v068-ab/run_clash.mjs`](../../v068-ab/run_clash.mjs)
