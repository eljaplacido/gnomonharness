# Pre-Registration — `E-GRAPH` (`gnomon task --graph` Parallel vs. Sequential Orchestration)

**Date:** 2026-12-11
**Harness:** gnomon `v0.6.9` (`09eba5d82`)
**Runner:** `benchmarks/v068-ab/run_graph.mjs`
**GBS Level:** `harness` (paired A/B: identical `.gnomon/` surface across `MONO` and `GRAPH`; only the CLI invocation differs: `gnomon task` vs `gnomon task --graph graph.toml --apply`)

## Motivation
1. `gnomon task --graph <file>` is currently listed under *Claims with no evidence* in `docs/EVIDENCE.md` (unit/conformance tests only, zero live-model measurement).
2. Late-2026 orchestration research highlights the **Parallel vs. Sequential Trap**: multi-agent decomposition improves solve rate on strictly independent modules but can add overhead or degrade performance on tightly coupled sequential chains.

## Design
- **Tasks:** `8` multi-file Python tasks × `2` interleaved waves = **32 cells** (`16` per arm), `$0` local `qwen3.6-35b` (`:18080`, `steer_role = "user"`):
  - **Regime P (`parallel`, 4 tasks):** each repo has 3 independent modules (`mod_a.py`, `mod_b.py`, `mod_c.py`) with disjoint bugfixes and independent per-node checks (`deps = []`).
  - **Regime S (`sequential`, 4 tasks):** each repo has 3 chained modules (`stage1.py → stage2.py → stage3.py`) with `deps = ["s1"]`, `deps = ["s2"]` where each stage consumes the previous stage's updated contract.
- **Arms:**
  - `MONO` (control): single `gnomon task --json --trust --deadline 150` asked to fix all 3 modules.
  - `GRAPH` (treatment): `gnomon task --graph graph.toml --apply --yes --json --trust` with per-node `files`, `check`, and `deps`.
- **Primary metrics:** full solve rate (all 3 modules passing external integration suite), per-regime solve rate (Regime P vs Regime S), median wall clock, and total token usage (`analyze_paired.py`, `--baseline MONO`, `--seed 20261211`, `GBS-REPORTING v0.2`).
