# Pre-Registration — `E-HYB-V2` (Fixed Hybrid Escalation with `[verify]` + `carry = "handover"`)

**Date:** 2026-12-11
**Harness:** gnomon `v0.6.9` + PR `#336` (`fix/hyb-escalation-verify-and-handoff`)
**Runner:** `benchmarks/v068-ab/run_hyb_v2.mjs`
**GBS Level:** `harness` (paired A/B: identical `config.toml`, `policy.toml`, `tools.toml`; only `roles.toml` adds `[roles.implement.escalate]` on `HYB`)

## Motivation
In `v068-parallel-billed` (`#328`), `HYB` solved only `3/16` cells and `0/2` after escalating because:
1. `HYB` had no `[verify]` check and no `"verify_failed"` trigger, so `14/16` cells exited `answered` with `0.75–0.875` hidden share without escalating.
2. Both escalated cells fired `deadline_share` late (`>60s` of `120s`) with `carry = "conversation"` and timed out.
3. PR `#336` fixed `verify_failed` to re-check `[verify]` before escalating (preventing wasted rescue calls when the local model fixes the check on its follow-up round, and handing fresh failure output when it still fails).

## Design
- **Tasks:** 8 brownfield `PARALLEL_TASKS` × 2 interleaved waves = **32 cells** (`16` per arm).
- **Arms:**
  - `L1` (control): GX10 `qwen3.6-35b` (`:18080`) with `[verify]` (`after = "change"`, `max_rounds = 1`) and `steer_role = "user"`.
  - `HYB` (treatment): identical surface + `[roles.implement.escalate]` (`carry = "handover"`, `on = ["verify_failed", "stall", "step_wall", "stuck", "deadline_share"]`, `deadline_share = 0.45`, `max_steps = 20`) rescuing to OpenRouter `deepseek/deepseek-v4.1-flash` (the same rescue model as `#328`).
- **Primary metric:** full solve rate (`analyze_paired.py`, `--baseline L1`, `--seed 20261211`), plus rescue conversion rate (`escalated_solved / escalated`) and non-escalation rate on locally solved cells.
- **Decision rule:** `HYB` wins if solve rate improves with `p < 0.05` (exact McNemar / sign-flip) and rescue conversion rate `>= 50%` with `0` unnecessary escalations on locally-passing cells.
