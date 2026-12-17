# Raw Results — Live RTX 5090 Augur & Terminal-Bench 4.0 (`v0.6.12`–`v0.6.13`)

Committed raw cell data backing the `v0.6.12` and `v0.6.13` release notes:

| File | Description | Headline Numbers |
|---|---|---|
| `native_augur_fp8_rtx5090_ab.json` | 16-cell zero-proxy paired A/B on RTX 5090 Augur `Qwen4-35B-A3B-FP8` (`v0.6.12`) | `16/16` pass, `165.83 tok/s` mean decode (`191.79` peak), max KV `63.8% → 24.48%` (`-61.6%`), avg peak prompt tokens `10,852 → 5,421` (`-50.0%`), cache hit `82% → 86%` |
| `native_augur_nvfp4_multilane_rtx5090.json` | 12-cell multi-lane (`B=1`, `B=2`, `B=4`) on RTX 5090 Augur `RadixArk-Qwen4-35B-A3B-NVFP4` | `12/12` pass, `B=2` sweet spot `27.73s` total (`1.33×` faster than `B=1` `36.77s`), `12/12` `audit verify` |
| `augur_rtx5090_phase1_and_kv_v2.json` | 20-task Phase 1 Exit Gate + 2-session contention paired A/B on RTX 5090 Augur FP8 (`#360`) | Part 1: `20/20` pass, `0` live disconnects (`123/123` telemetry, `162.7 tok/s`, `85.7%` cache hit); Part 2: `0/4 → 4/4` pass, `-36.7%` wall, `-40.5%` calls, `+8.1pp` cache hit |
| `v068_qwen4_augur_fp8_cells.jsonl` | 62-cell `v068-qwen4` 4-vertical sweep on RTX 5090 Augur FP8 (`--effort none`) | `52/62 (83.9%)` solved, `62/62` valid, beats Basalt NVFP4 (`80.6%`), ties `llama.cpp` on `hashline` (`90.9%`) & `ambiguity` (`62.5%`) |
| `e_tb_augur_fp8_fix360_summary.json` | 10-task Terminal-Bench 4.0 solo on RTX 5090 Augur FP8 (`$0`) | Disconnects `4/10 → 1/10 (-75%)`, 728 total steps (4× 128-step runs), `0/10` solo pass (counterfactual proving `0%` false escalations on TB4) |
| `e_tb_h7_handover_summary.json` | 3-task Terminal-Bench 4.0 pilot (`E-TB-H7`, pre-Fix 3) | `2/3` pass vs `1/3` in `E-TB-H2-V2` (pilot `n=3`) |
| `e_tb_h7_fix360_10_summary.json` | Full 10-task Terminal-Bench 4.0 hybrid handover (`E-TB-H7 + Fix 3`, DeepSeek → Opus 5.5) | `5/9 (55.6%)` valid pass (`3/3` on pilot subset), `-52.3%` to `-68.5%` fewer Opus 5.5 tokens vs Opus 5.5 Solo |
| `bench_prefix_kv_nvfp4_b2.json` | Live RTX 5090 NVFP4 `B=2` concurrent A/B (`master` full trim vs `#362` prefix-preserving spill) | `3/4 → 4/4 (100%)` pass, `4/4` `audit verify` |
| `shadow_router_bench_results.json` | 5-fold CV shadow escalation router eval over 72 real RTX 5090 Augur FP8 runs | Tiny learned router cuts false-escalation rate `31.3% → 0.0%` while saving `+18.4%` more local steps (`610` vs `515`) |
| `v0613_parallel_strong_augur_fp8_high_cells.jsonl` | 16-cell `parallel-strong` on RTX 5090 Augur FP8 with `--cand-effort high` (`gnomon v0.6.13`) | `11/16 (68.8%)`, `16/16` valid, median wall `47.75s → 33.21s (-30.4% faster)` |
| `v0613_parallel_strong_augur_fp8_hyb_cells.jsonl` | 16-cell `parallel-strong` live RTX 5090 Augur FP8 → Opus 5.5 hybrid (`gnomon v0.6.13`) | `13/16 (81.3%) (+12.5pp vs solo)`, `16/16` valid, median wall `28.19s (-41.0%)`, `54/62 (87.1%)` combined |
