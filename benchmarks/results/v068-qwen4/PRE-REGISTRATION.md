# Pre-Registration — Qwen4-35B-A3B Multi-Vertical gnomon Sweep (`v068-qwen4`)

**Date:** 2026-12-09
**Harness:** gnomon `v0.6.8+` (pinned surface hash recorded per run; requires `feat/qwen4-reasoning-effort` PR `#332` when using `reasoning_effort = "none"` or `"xhigh"`)
**Runner:** `benchmarks/v068-ab/run_qwen4_sweep.mjs`
**GBS Level:** `system` (cross-model / cross-engine comparison under one identical, content-hashed gnomon surface)

---

## 1. Motivation & Hypotheses

Recent RTX 5090 + GX10 engine sweeps (`ailab/experiments/data/reports/qwen4_5090_engine_sweep.md`, `ailab/docs/model-sweep-2026-12-09.md`) showed:
- `Basalt v0.7.1` serving `Qwen4-35B-A3B` NVFP4 + DFlash2 reaches `852.8 tok/s` decode (`1,212.8 tok/s` refactor, `26,986 tok/s` 12k prefill), `3.3x–4.7x` faster than `llama.cpp` Q4_K_M + MTP (`255.2 tok/s`), while scoring `3/6` vs `4/6` on a 6-task coding smoke.
- Standard small tasks (`semver`, `todo_store`) are already at ceiling (`78/80`, `80/80`) for 35B-A3B models and cannot discriminate between Qwen3.6, Qwen4 Q4_K_M, and Qwen4 NVFP4.
- `Basalt v0.7.1` requires `reasoning_effort = "none"` to disable thinking cleanly without prompt-hack leakage.

We pre-register a paired, interleaved multi-vertical sweep across **four non-saturating gnomon verticals** (plus an optional `hyb` cloud-rescue arm on `parallel-strong`):

- **H1 (Tool-Calling Gate):** Both baseline and candidate endpoints must pass a deterministic `5/5` structured tool-call smoke gate before any benchmark cell runs. Failure (`< 5/5`) aborts immediately with exit code `2` (never wastes a sweep on broken tool-call parsing or NVFP4 quantization collapse).
- **H2 (Wall-Time & Multi-Attempt Leverage — `parallel-strong`):** Under `gnomon task --attempts 3 --apply` with strong external checks (`8` brownfield tasks where `qwen3.6-35b` scored `8/16 = 50%`), Qwen4 achieves non-inferior or higher solve rate while reducing median cell wall-time by `>= 2x` on Basalt NVFP4.
- **H3 (Surgical Edit Precision — `hashline`):** Under `[defaults] edit_format = "hashline"` (`11` tasks), Qwen4 maintains `>= 90%` edit-apply precision without malformed tool-call regressions.
- **H4 (Working-Set Trimming Recall — `context`):** Under `max_context_tokens = 6000`, `[context] digest = true`, `steer_role = "user"` (`8` tasks, 10 shards each), Qwen4 preserves early-shard recall (`>= 80%`) and full solve rate.
- **H5 (Architectural Judgment Beyond Pass/Fail — `ambiguity`):** Across `4` underspecified brownfield tasks scored on `20` deterministic boolean "tells" (state persistence, atomic transactions, isolation, zero sidecars), Qwen4 maintains or improves total tell score relative to `qwen3.6-35b`.
- **H6 (Optional Hybrid Rescue — `hyb`):** When `--cloud-endpoint` and `--cloud-model` are provided, `[escalate]` cloud rescue on `parallel-strong` increases solve rate over local-only while keeping cloud spend bounded to failed/stalled local attempts.

---

## 2. Pre-Run Diagnostic Gates (Run Automatically Before Wave 1)

1. **5/5 Tool-Smoke Kill-Gate (per endpoint):**
   - Five isolated, deterministic single-turn tool-calling probes (`read`, `write`, `edit`, `bash`, `glob`) executed through `gnomon task --json`.
   - **Kill rule:** If either `base` or `cand` scores `< 5/5`, the runner writes `smoke_gate.json` and exits with code `2` without executing benchmark waves. (`--skip-smoke` is forbidden for published runs and recorded in `deviations` if used.)
2. **`steer_role = "system"` Delivery Probe (1 call per endpoint, non-blocking diagnostic):**
   - Sends a synthetic multi-turn conversation containing a mid-conversation `role: "system"` instruction with a canary token.
   - Records whether the endpoint's chat template honors or silently drops mid-conversation system messages (the exact failure mode discovered on `qwen3.6-35b` in PR `#322`).

---

## 3. Experimental Design

| Parameter | Value |
|---|---|
| Pairing | Within-task, within-wave interleaved (`wave 1: base, cand`; `wave 2: cand, base`; alternating order) |
| Default waves | `3` per suite (full sweep: `(8 + 11 + 8 + 4) * 3 * 2 = 186` cells; `--smoke` runs `1` wave of `1` task per suite = `8` cells) |
| Isolation | Fresh temp `HOME`, `XDG_DATA_HOME`, and `git` repo per cell; outer agent-session env vars stripped |
| Surface parity | Identical `.gnomon/tools.toml`, `policy.toml`, `roles.toml`, `config.toml` (only endpoint URL, model ID, and optional `reasoning_effort` differ between arms) |
| Hidden checks | Never placed in workspace during the turn (except `parallel-strong`'s `[attempts] check` which matches PR `#325` Regime B) |
| Permutation test | `benchmarks/kit/analyze_paired.py`, `50,000` resamples, `--seed 20261209`, `--baseline base` |
| Reporting schema | `GBS-REPORTING v0.2` (`result.json`), validated with `benchmarks/kit/validate_reporting.py` |

---

## 4. Decision Rule (`D-20260929`)

Promote `cand` over `base` for a vertical (or overall) if and only if:
1. Tool-smoke kill-gate passed `5/5` on both arms;
2. Apparatus failure rate `<= 2%` on both arms;
3. **Either** primary solve rate improves with paired permutation `p < 0.05` (two-sided), **or** primary solve rate is non-inferior (`cand - base >= -0.03`) **and** median wall-time improves by `>= 2.0x`.

Any negative result, null difference, or quantization regression is reported verbatim in `result.json` and `docs/EVIDENCE.md`.

---

## 5. Planned Comparisons

1. **Lane A (RTX 5090 Basalt vs GX10 Qwen3.6):**
   - `base`: `qwen3.6-35b` (`http://127.0.0.1:18080/v1/chat/completions`)
   - `cand`: `Qwen4-35B-A3B` NVFP4+DFlash2 on Basalt v0.7.1 (`http://<5090-host>:8082/v1/chat/completions`, `--cand-effort none`)
2. **Lane B (Qwen4 Quantization / Engine Parity — NVFP4 vs Q4_K_M):**
   - `base`: `Qwen4-35B-A3B` Q4_K_M+MTP on `llama.cpp` (`:18099` or `:8080`)
   - `cand`: `Qwen4-35B-A3B` NVFP4+DFlash2 on Basalt v0.7.1 (`:8082`, `--cand-effort none`)
3. **Lane C (GX10 Local-to-Local — Qwen4 Q4_K_M+MTP vs Qwen3.6-35B):**
   - `base`: `qwen3.6-35b` (`http://127.0.0.1:18080/v1/chat/completions`)
   - `cand`: `Qwen4-35B-A3B-Q4_K_M` (`http://127.0.0.1:18099/v1/chat/completions`)
