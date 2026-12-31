# Pre-Registration: Gnomon on 2-Bit Local Models (`Qwen4-35B-A3B-UD-IQ2_M` vs `Q4_K_M`)

- **Date:** 2026-12-23
- **Motivation:** Following the Mistral benchmark breakdown, a reader asked whether Gnomon can also help **2-bit quantized local models**.
- **Scope & Question:** On the exact same model architecture (`Qwen4-35B-A3B`), hardware (NVIDIA GB10, 121.6 GiB unified RAM), serving engine (`llama-server` build `4278`, commit `5bc3f57a4`), and context window (`32,768` tokens, `q8_0` KV cache, flash attention on), **does Gnomon mitigate 2-bit agentic failure modes better than `opencode 1.18.32` — and where do 2-bit weight limits still dominate regardless of harness?**

## 1. Existing Weight-Level Baseline (Already Measured vs `Q8_0`)

From `/home/eljaplacido/models/qwen4/kld/`:

| Corpus | Quantization | 99% Tail KLD | RMS Δp | Same top-p |
|---|---|---:|---:|---:|
| Corpus 1 | `Q4_K_M` (4-bit, 31.6 GB) | `0.929` | `7.371%` | `92.849%` |
| Corpus 1 | `UD-IQ2_M` (2-bit, 25.0 GB) | **`1.713`** (`1.84×`) | `10.754%` | `89.654%` |
| Corpus 2 | `Q4_K_M` (4-bit, 31.6 GB) | `0.406` | `4.924%` | `93.054%` |
| Corpus 2 | `UD-IQ2_M` (2-bit, 25.0 GB) | **`0.756`** (`1.86×`) | `7.282%` | `90.030%` |

*(No Mistal 2-bit GGUF is downloaded locally and free disk is 55 GB; therefore this controlled study uses `Qwen4-35B-A3B` `UD-IQ2_M` vs `Q4_K_M`, both already on disk, and states plainly that Mistral 2-bit results remain untested.)*

## 2. Two-Part Evaluation Design

### Suite A — Diagnostic 2-Bit Tool-Call & Loop Stress Probe (`12` deterministic cases, `0` Docker)
Directly measures the 4 literature failure modes of 2-bit coding agents through the live `llama-server`:
1. **Schema & JSON fidelity** (nested objects, escaped quotes, multiline code, array args, exact key names) — `4` cases
2. **Exact edit-patch precision** (unique substring match without corrupting whitespace/imports/brackets) — `3` cases
3. **Multi-turn state tracking / anti-loop** (seeing a failed tool result and changing approach rather than repeating the exact same call) — `3` cases
4. **Single-agent boundary / no phantom delegation** (executing directly instead of inventing fake sub-agents or stopping prematurely) — `2` cases

Run on **both** `UD-IQ2_M` (2-bit) and `Q4_K_M` (4-bit control) comparing:
- `temp = 0.0` vs `temp = 0.2, presence_penalty = 1.0` (standard 2-bit sampler check)

### Suite B — Real End-to-End Docker Coding Benchmark (`6` TB 2.1 tasks × paired arms)
Six diverse tasks from `CORE_10_TB21` (real Docker containers, official `tests/test_outputs.py` hidden grader, `deadline = 180s`):
1. `regex-log`
2. `sqlite-db-truncate`
3. `git-leak-recovery`
4. `vulnerable-secret`
5. `log-summary-date-ranges`
6. `cancel-async-tasks`

**Arms on `UD-IQ2_M` (2-bit, `18` cells):**
- `gnomon_default` (`gnomon init --no-verify --external`)
- `gnomon_adaptive` (`gnomon init --no-verify --external --preset adaptive`: `finish_gate = "adaptive"`, `require_exec_after_last_write`, `show_changed_lines`, `nudge_after_idle = 0`)
- `opencode` (`opencode 1.18.32`, `@ai-sdk/openai-compatible`)

**Control arms on `Q4_K_M` (4-bit, `12` cells):**
- `gnomon_default`
- `opencode` (`opencode 1.18.32`)

*(If `UD-IQ2_M` decode speed is fast enough after the smoke test, we also add `gnomon_2bit_opt` with `--reasoning off` / concise loop discipline and `presence_penalty` via relay, disclosed explicitly as a tuned arm separate from defaults.)*

## 3. Metrics & Pre-Set Interpretation Rules
- **Primary:** official hidden-test solve count (`passed / 6`)
- **2-bit failure diagnostics (captured directly in the transparent metered HTTP relay):**
  - `malformed_tool_calls` (invalid JSON arguments or non-existent tool names)
  - `duplicate_tool_calls` (identical consecutive `(tool_name, args)` calls — loop rate)
  - `empty_or_stop_no_tool` (turns returning empty text with zero tool calls)
  - `tokens_total`, `prompt_tokens`, `cached_tokens`, `completion_tokens`, `calls`, `wall_s`, `decode_tps`, `errors`, `timed_out`
- **Honest decision rule:**
  - Any claim of advantage requires **exact paired counts and exact McNemar / sign-test `p`-values** (no claiming significance on `n=6` unless discordant pairs are decisive).
  - Negative findings, timeouts, and 2-bit collapses are reported verbatim alongside wins.
