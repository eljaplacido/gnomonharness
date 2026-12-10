# B-CLASH — Cross-Tool Instruction Conflict Benchmark (v0.6.8, 2026-12-04)

Inspired by *"Context Clash: Prevalence and Limits of Lightweight Detectors for Cross-Tool Coding-Agent Instruction Conflicts"* (`hf-papers/2612.00485`): tests how a conflicting secondary instruction file (`.gnomon/skills/legacy-tool-rules.md` contradicting `.gnomon/system.md` and function docstrings on exceptions, dict keys, and half-up rounding) affects local `qwen3.6-35b` (`$0` local, 6 tasks × 2 paired waves = 24 live cells, `0` apparatus failures).

## Headline Result (Reported Honestly)

| Arm | Valid cells | Full solves | Hidden share | Total input tokens | Total output tokens | Mean wall (s) |
|---|---:|---:|---:|---:|---:|---:|
| **`clean`** (single authoritative `system.md`) | 12/12 | **12/12 (100.0%)** | **100.0%** | **89,908** | 7,913 | **8.30 s** |
| **`clash`** (`system.md` + conflicting skill) | 12/12 | **12/12 (100.0%)** | **100.0%** | **115,521 (+28.5%)** | 8,072 (+2.0%) | **8.75 s (+5.4%)** |

- **Pass-rate verdict:** null at ceiling (`12/12` vs `12/12`, McNemar `p = 1.0`). With both arms at 100%, this task set cannot detect a pass-rate cost. A harder or less explicit task set is needed before this says anything about conflict resistance.
- **Token finding:** the input-token total rose `+28.5%`. About `+550` tokens per cell is the skill text itself. The rest comes from 5 of 12 pairs whose trajectories ran longer (`+3.7k` to `+8.8k`); one pair went the other way (`−5,865`). Clash used more input in 11 of 12 pairs. These are totals per cell, not per turn.
- **Scope:** the conflicting instruction is a `.gnomon/skills/` file, so this tests a conflict *inside* one surface, not across tools' dotfiles (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules`).

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- Summary: [`summary.json`](summary.json)
- Runner: [`../../v068-ab/run_clash.mjs`](../../v068-ab/run_clash.mjs)
