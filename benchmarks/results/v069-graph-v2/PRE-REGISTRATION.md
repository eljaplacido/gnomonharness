# Pre-Registration: `E-GRAPH v2` — Non-Ceiling Multi-Slot `gnomon task --graph` vs `MONO` (`v0.6.9+`)

- **Date:** 2026-12-12
- **Harness:** `gnomon` `master` (`6e6d17be1`, `v0.6.9` + `#336`–`#340`)
- **Model:** OpenRouter `deepseek/deepseek-v4.1-flash` (`--url https://openrouter.ai/api/v1/chat/completions`, true multi-slot concurrency)
- **Concurrency:** `GRAPH` uses `[attempts] max_parallel = 3` (vs v1's single-slot `max_parallel = 1`)
- **Reporting Standard:** `GBS-REPORTING v0.2` (`benchmarks/kit/validate_reporting.py`)

## Research Question
On harder 6-module Python repositories (18 distinct bugs per repo across 6 files, non-ceiling for single-turn `MONO`), does `gnomon task --graph <file> --apply` with `max_parallel = 3` and per-node external checks:
1. Increase full-repo solve rate and hidden-check share vs single-turn `MONO` (`gnomon task`)?
2. Reduce or match wall-clock time via 3-way parallel node execution (vs v1's `2.63×` single-slot overhead)?

## Design
- **Tasks (6, each 6 modules × 3 bugs = 18 checks):**
  - **Wide-parallel regime (3 tasks, 6 independent modules — all 6 ready at t=0, executed 3 at a time):**
    1. `wide-01-codec-suite` (`base32`, `rle`, `varint`, `crc16`, `hexpack`, `zigzag`)
    2. `wide-02-finance-kit` (`ledger`, `tax`, `fx`, `amortize`, `invoice`, `reconcile`)
    3. `wide-03-query-utils` (`globmatch`, `semver`, `cron`, `cidr`, `ini`, `ratelimit`)
  - **Diamond-DAG regime (3 tasks, 2 layers of 3 parallel modules where layer 2 depends on layer 1):**
    4. `dag-01-etl-mesh` (3 parsers → 3 aggregators)
    5. `dag-02-auth-mesh` (3 crypto/token primitives → 3 policy/session evaluators)
    6. `dag-03-graph-mesh` (3 core graph builders → 3 path/cycle/topo analyzers)
- **Arms (2, interleaved waves, `waves = 2`, 24 planned cells):**
  - `MONO`: single `gnomon task --json --trust --deadline 150` (`max_steps = 16`, `[verify]` off — identical to v1 `MONO`).
  - `GRAPH`: `gnomon task --graph <file> --apply --yes --trust --json` (`[attempts] max_parallel = 3`, per-node `files` allow-list + per-node `python3 -B` check + 1 automatic retry + merge re-verify).
- **Primary Endpoints:**
  - Full-repo solve (`6/6` module checks pass on the final working tree) via exact McNemar + clustered sign-flip.
  - Hidden-check share (`modules_passed / 6`).
  - Median wall-clock ratio (`GRAPH / MONO`).
