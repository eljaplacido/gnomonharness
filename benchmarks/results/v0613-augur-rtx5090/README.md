# Raw Results — Live RTX 5090 Augur & `E-TB-H7` Pilot (`v0.6.12`–`v0.6.13`)

Committed raw cell data backing the `v0.6.12` and `v0.6.13` release notes:

| File | Description | Headline Numbers |
|---|---|---|
| `native_augur_fp8_rtx5090_ab.json` | 16-cell zero-proxy paired A/B on RTX 5090 Augur `Qwen4-35B-A3B-FP8` (`v0.6.12`) | `16/16` pass, `165.83 tok/s` mean decode (`191.79` peak), max KV `63.8% → 24.48%` (`-61.6%`), avg peak prompt tokens `10,852 → 5,421` (`-50.0%`), cache hit `82% → 86%`, `16/16` `audit verify` |
| `native_augur_nvfp4_multilane_rtx5090.json` | 12-cell multi-lane (`B=1`, `B=2`, `B=4`) on RTX 5090 Augur `RadixArk-Qwen4-35B-A3B-NVFP4` | `12/12` pass, `B=2` sweet spot `27.73s` total (`1.33×` faster than `B=1` `36.77s`), `12/12` `audit verify` |
| `augur_rtx5090_phase1_and_kv_v2.json` | 20-task Phase 1 Exit Gate + 2-session contention paired A/B on RTX 5090 Augur `Qwen4-35B-A3B-FP8` (`#360` fixes) | Part 1: `20/20` pass, `0` live disconnects (`123/123` telemetry, `162.7 tok/s`, `85.7%` cache hit); Part 2: `0/4 → 4/4` pass, `-36.7%` wall, `-40.5%` calls, `+8.1pp` cache hit |
| `e_tb_h7_handover_summary.json` | 3-task Terminal-Bench 4.0 pilot (`E-TB-H7`, DeepSeek → Opus 5.5, `carry = "handover"`) | `2/3` pass vs `1/3` in `E-TB-H2-V2` (`01-react-lead-form` PASS `413.9s`, `06-payments-pipeline-fix` PASS `850.1s`, `08-interleaved-vigenere` FAIL `2,235s`); pilot `n=3` |
