# Pre-Registration: `E-TB-V069` — Terminal-Bench 4.0 External Baseline on `v0.6.9`

- **Date:** 2026-12-12
- **Harness:** `gnomon` `v0.6.9` (SHA256SUMS-verified GitHub release tarballs via Harbor `gnomon_harbor_v069:Gnomon`, `--role implementor --yes --trust --json`, `steer_role = "user"`, `[context] digest = true`, `[audit] enabled = true`)
- **Dataset:** First 10 pre-selected oracle-verified tasks of `tasks-p2.json` (Terminal-Bench 4.0, `--timeout-multiplier 0.5`):
  1. `react-lead-form`
  2. `roy-polymorph-cn`
  3. `lake-temp-glm`
  4. `wdm-design`
  5. `satb-audio-transcription`
  6. `payments-pipeline-fix`
  7. `layout-config-recreation`
  8. `interleaved-vigenere`
  9. `retro-console-soc`
  10. `ks-solver-cpp`
- **Arms:**
  - **Hosted primary:** OpenRouter `deepseek/deepseek-v4.1-flash` (`n_concurrent = 3`)
  - **Local diagnostic (same 10 tasks):** RTX 5090 `Augur` `qwen4-35b-nvfp4-augur` (`n_concurrent = 1`, `$0` cloud)
- **Primary Outcome:** Pass rate (`reward == 1.0`), apparatus failure count, and stop-reason attribution (`answered`, `truncated`, `stall`, `timeout`, `endpoint_error`).
