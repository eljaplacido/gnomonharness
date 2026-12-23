# Qwen4-35B-A3B: 2-Bit (`UD-IQ2_M`) vs 4-Bit (`Q4_K_M`) Harness Benchmark Report

- **Date:** 2026-12-23
- **Hardware:** NVIDIA GB10 (121.6 GiB unified RAM), `llama-server` build `4278` (`5bc3f57a4`), `ctx=32768`, `q8_0` KV, flash-attn on, `--reasoning off`
- **Harnesses:** `gnomon v0.6.21` (`gnomon_default` & `gnomon_adaptive`) vs `opencode 1.18.32` (`@ai-sdk/openai-compatible`)
- **Pre-registration:** [`PRE-REGISTRATION.md`](./PRE-REGISTRATION.md)
- **Full 5-family expanded report:** [`REPORT_MULTI_2BIT.md`](./REPORT_MULTI_2BIT.md) (`Qwen4-35B-A3B`, `Devstral-2507`, `Gemma4-26B-A4B`, `Qwen3.5-9B`, `Llama3.1-8B` — `102` TB 2.1 cells, `144` Suite A rows)
- **Raw logs:** [`suite_a_probe.jsonl`](./suite_a_probe.jsonl) (`48` rows) · [`suite_b_tb21.jsonl`](./suite_b_tb21.jsonl) (`30` rows)

## 1. Suite B — Real Docker Terminal-Bench 2.1 (`6` tasks, official hidden grader)

| Model | Harness / Arm | Solved | Calls | Duplicate Calls (Loop Rate) | Malformed | Errors | Total Tokens | Total Wall | Mean Decode |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`UD-IQ2_M` (2-bit)** | **`gnomon_adaptive`** | **`5/6 (83.3%)`** | `86` | `9 (10.5%)` | `1` | **`0`** | **`693,307`** | `488.7s` | **`61.0 tok/s`** |
| `UD-IQ2_M` (2-bit) | `gnomon_default` | `3/6 (50.0%)` | `93` | **`8 (8.6%)`** | **`0`** | `1` | `870,598` | **`474.2s`** | `60.8 tok/s` |
| `UD-IQ2_M` (2-bit) | `opencode 1.18.32` | `3/6 (50.0%)` | `100` | **`33 (33.0%)`** | `0` | `1` | `1,113,264` | `765.5s` | `59.4 tok/s` |
| `Q4_K_M` (4-bit) | `gnomon_default` | `3/6 (50.0%)` | `88` | **`0 (0.0%)`** | `1` | `1` | **`755,873`** | **`571.5s`** | `53.1 tok/s` |
| `Q4_K_M` (4-bit) | `opencode 1.18.32` | `4/6 (66.7%)` | `94` | **`22 (23.4%)`** | `0` | `2` | `965,453` | `965.6s` | `52.0 tok/s` |

### Per-Task Matrix (`UD-IQ2_M` 2-bit / `Q4_K_M` 4-bit)

| Task | `iq2` `gnomon_default` | `iq2` `gnomon_adaptive` | `iq2` `opencode` | `q4` `gnomon_default` | `q4` `opencode` |
|---|---:|---:|---:|---:|---:|
| `regex-log` | `0` (dup=3, 151.7s) | `0` (dup=3, 160.5s) | `0` (**dup=33**, 215.4s) | `0` (dup=0, 168.2s) | **`1`** (dup=0, 214.1s) |
| `sqlite-db-truncate` | `0` (dup=2, 174.1s) | **`1`** (dup=0, 169.5s) | `0` (dup=0, 117.6s) | `0` (dup=0, 174.0s) | `0` (dup=0, 181.8s) |
| `git-leak-recovery` | `0` (dup=3, 41.8s) | **`1`** (dup=3, 39.5s) | **`1`** (dup=0, 103.7s) | **`1`** (dup=0, 51.9s) | **`1`** (dup=0, 99.0s) |
| `vulnerable-secret` | **`1`** (dup=0, 25.8s) | **`1`** (dup=3, 42.6s) | **`1`** (dup=0, 103.5s) | **`1`** (dup=0, 60.7s) | **`1`** (dup=0, 149.2s) |
| `log-summary-date-ranges` | **`1`** (dup=0, 27.5s) | **`1`** (dup=0, 28.8s) | **`1`** (dup=0, 110.0s) | **`1`** (dup=0, 58.5s) | **`1`** (dup=0, 98.7s) |
| `cancel-async-tasks` | **`1`** (dup=0, 53.5s) | **`1`** (dup=0, 47.8s) | `0` (dup=0, 115.2s) | `0` (dup=0, 58.3s) | `0` (**dup=22**, 222.9s) |

## 2. Suite A — 12-Case Diagnostic Tool-Call & Loop Probe

| Model | Sampler | Passed | Malformed JSON | Failed Case(s) |
|---|---|---:|---:|---|
| `UD-IQ2_M` (2-bit) | `temp0` | `11/12` | `0` | `edit_multiline_json_valid` |
| `UD-IQ2_M` (2-bit) | `t02_pp1` | `11/12` | `0` | `edit_multiline_json_valid` |
| `Q4_K_M` (4-bit) | `temp0` | `11/12` | `0` | `edit_multiline_json_valid` |
| `Q4_K_M` (4-bit) | `t02_pp1` | `10/12` | `0` | `edit_multiline_json_valid`, `boundary_no_hallucinated_tool` |

## 3. Key Findings & Honest Caveats
1. **Huge duplicate-loop reduction across both quants:** `opencode` logged **`55/194` (28.4%)** consecutive duplicate calls (`33` on `iq2 regex-log`, `22` on `q4 cancel-async-tasks`) vs **`8/181` (4.4%)** on `gnomon_default` and **`9/86` (10.5%)** on `gnomon_adaptive` — a **`~3×–6×` reduction in runaway loops**.
2. **`--preset adaptive` rescued 2-bit performance:** on `UD-IQ2_M`, `gnomon_adaptive` hit **`5/6 (83.3%)`** with **`0` errors**, **`38%` fewer tokens**, and **`36%` less wall time** than `opencode` (`693k / 488.7s` vs `1,113k / 765.5s`).
3. **2-bit speed advantage preserved:** `UD-IQ2_M` decoded **~15% faster** than `Q4_K_M` (`60.4` vs `52.5 tok/s`) while using `6.6 GB` less memory.
4. **Honest caveats:** `n=6` tasks per arm is directional, not yet statistically conclusive at `p < 0.05`. `gnomon_adaptive` was not run on `Q4_K_M` in this slice (so `Q4_K_M` compares `gnomon_default` `3/6` vs `opencode` `4/6`). Cross-family expansion (`Devstral-2507`, `Gemma 4`, `Qwen 3.5`, `Llama 3.1`) is running in `run_multi_2bit.py`.
