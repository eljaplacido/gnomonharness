# Gnomon v0.6.14 Frontier Sweep Benchmarks (`2026-12-18`)

All measurements below were executed locally at **$0 API cost** on `feat/v0614-final-sweep` (on top of `master` `638c4b6d1`). Raw JSON artifacts live beside this file.

| Benchmark | Raw File | Setup | Verified Result |
|---|---|---|---|
| **B4 — Anytime-Valid Sequential Ablation** | [`b4_sequential_ablation.json`](b4_sequential_ablation.json) | 62-cell horizon, `alpha=0.05`, `beta=0.10`, `p1=0.80`; 1,000 null-parity + 200 superior (`p=0.85`) + 200 inferior (`p=0.15`) Monte Carlo sweeps | Null Type-I FPR: **2.8%** (`0.028 ≤ 0.05`), **1.41×** speedup (`43.8/62` cells). True improvement: **95.5% power** at **2.03×** speedup (`30.5/62` cells). True regression: **92.0% power** at **2.08×** speedup (`29.8/62` cells). |
| **B5 — Fresh-Machine Governance, 6-Host Guard & 20/20 Chaos** | [`b5_onboarding_e2e.json`](b5_onboarding_e2e.json) | Isolated `HOME` / `XDG_DATA_HOME`, fresh git repo | `gnomon init --yes`: **223.8 ms**. `gnomon security test` across all 6 hosts (`claude-code` 24/24, `qwen-code` 24/24, `opencode` 22/22, `cursor` 22/22, `codex` 22/22, `copilot` 22/22): **136/136 held, 0 breaches**. `gnomon chaos --json`: **20/20 faults announced** (37/37 cases, **0 silent failures**, exit `0`, `slow_throttle` closed). |
| **B6 — Structural Semantic Diff & Org Policy Bundle** | [`b6_semantic_diff.json`](b6_semantic_diff.json) | 16 planted-hazard PR diffs + 8 clean control diffs + SHA-256 monotonic org policy checks | Semantic diff: **16/16 (100% recall)**, **0/8 (0% FPR)** on clean refactors. Org policy bundle: valid pin accepted, tampered bundle rejected fail-closed, weakening repo rejected monotonically. |
