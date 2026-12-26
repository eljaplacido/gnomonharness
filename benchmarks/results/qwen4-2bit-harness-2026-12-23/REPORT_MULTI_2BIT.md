# Multi-Family 2-Bit Quantized Local Model × Harness Benchmark Report

- **Date:** 2026-12-23
- **Hardware:** NVIDIA GB10 (`121.6 GiB` unified RAM), `llama-server` build `4278` (`5bc3f57a4`), `ctx = 32768`, `q8_0` KV, flash-attn on, `--reasoning off`
- **Harnesses:** `gnomon v0.6.21` (`gnomon_default` & `gnomon_adaptive` via `--preset adaptive`) vs `opencode 1.18.32` (`@ai-sdk/openai-compatible`)
- **Models tested (`5` families, `2`-bit + `1` `4`-bit control):**
  1. `Qwen4-35B-A3B` (`UD-IQ2_M`, 2-bit MoE, `--deadline 180s`) + `Q4_K_M` (4-bit control, `--deadline 180s`)
  2. `Devstral-Small-2507` (`UD-IQ2_M`, Mistral dense 24B, `--deadline 150s`)
  3. `Gemma-4-26B-A4B-it` (`UD-IQ2_M`, Gemma 4 MoE, `--deadline 150s`)
  4. `Qwen3.5-9B` (`UD-IQ2_M`, Qwen dense 9B, `--deadline 150s`)
  5. `Meta-Llama-3.1-8B-Instruct` (`IQ2_M`, Llama dense 8B, `--deadline 150s`)
- **Pre-registration:** [`PRE-REGISTRATION.md`](./PRE-REGISTRATION.md)
- **Prior single-family report:** [`REPORT_QWEN4_2BIT.md`](./REPORT_QWEN4_2BIT.md)
- **Raw logs (`246` total rows, `0` leaked secrets):**
  - [`suite_a_probe.jsonl`](./suite_a_probe.jsonl) (`48` rows) · [`multi_suite_a.jsonl`](./multi_suite_a.jsonl) (`96` rows) — **144** Suite A probe rows
  - [`suite_b_tb21.jsonl`](./suite_b_tb21.jsonl) (`30` rows) · [`multi_suite_b.jsonl`](./multi_suite_b.jsonl) (`72` rows) — **102** Suite B real Docker TB 2.1 cells
- **Runners:** [`run_2bit_bench.py`](./run_2bit_bench.py) · [`run_multi_2bit.py`](./run_multi_2bit.py)

---

## Executive Summary

**Can Gnomon help with 2-bit quantized local models?** **Yes — in two distinct ways, with one honest ceiling:**

1. **Massive runaway-loop & token-burn containment (clearest result):** Across all 5 2-bit model families (`n = 30` paired Docker TB 2.1 tasks/arm), **`opencode 1.18.32` spent `75.2%` of all tool calls in consecutive duplicate loops (`713 / 948`)**, spiraling past `50` duplicates on `5/30` cells (peaking at **`150/156` dup / `1.50M` tokens** on Gemma 4 and **`143/149` dup / `1.94M` tokens** on Qwen 3.5). **Gnomon kept duplicates at `10.1%`** (`39/387` `default`, `40/398` `adaptive`) with **`0/30` cells reaching `dup ≥ 10`** — an **`18×` reduction in duplicate calls**, **`4.2×–5.0×` fewer tokens** (`2.68M` / `2.26M` vs `11.31M`), and **`1.66×–1.69×` faster total wall time** (exact paired sign test **`p = 0.0161`**, `22/30` faster for both Gnomon arms).
2. **2× higher solve rate with `--preset adaptive` (directional, not yet `p < 0.05`):** Pooled across all 5 2-bit models, **`gnomon_adaptive` solved `8/30 (26.7%)`** vs **`4/30 (13.3%)`** for both `gnomon_default` and `opencode` (exact McNemar `adaptive` vs `opencode`: `5` vs `1`, `p = 0.2188`; `adaptive` vs `default`: `4` vs `0`, `p = 0.1250`). It won or tied on every single model family.
3. **Honest weight-level ceiling:** **No harness can invent reasoning that 2-bit weights lost.** Dense `8B–9B` 2-bit models (`Qwen3.5-9B-UD-IQ2_M`, `Llama3.1-8B-IQ2_M`) scored **`0/18` each across every harness** despite clean single-turn tool-call JSON. `Devstral-2507` (Mistral dense 24B, 2-bit) solved `1/18` (`gnomon_adaptive`). **Where 2-bit becomes genuinely usable for coding agents is larger sparse MoE models** (`Qwen4-35B-A3B UD-IQ2_M`: **`5/6 = 83.3%`** at `61 tok/s`; `Gemma4-26B-A4B UD-IQ2_M`: **`2/6 = 33.3%`** at `71 tok/s`) paired with loop-capping and adaptive verification.

---

## 1. Suite B — Pooled Across All 5 2-Bit Model Families (`n = 30` Tasks / Arm)

| Cohort | Harness / Arm | Solved | Calls | Duplicate Calls (Rate) | Cells `dup≥10` / `dup≥50` | Malformed | Errors | Total Tokens | Total Wall |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **All 5 2-bit** (`n=30`) | **`gnomon_adaptive`** | **`8/30 (26.7%)`** | `398` | **`40 (10.1%)`** | **`0` / `0`** | `4` | `11` | **`2,258,140`** | **`2,245.0s`** |
| All 5 2-bit (`n=30`) | `gnomon_default` | `4/30 (13.3%)` | `387` | **`39 (10.1%)`** | **`0` / `0`** | `2` | `12` | `2,679,589` | `2,279.9s` |
| All 5 2-bit (`n=30`) | `opencode 1.18.32` | `4/30 (13.3%)` | `948` | **`713 (75.2%)`** | **`10` / `5`** | **`1`** | **`9`** | `11,312,192` | `3,785.4s` |
| **4 new 2-bit** (`n=24`, `150s`) | **`gnomon_adaptive`** | **`3/24 (12.5%)`** | `312` | **`31 (9.9%)`** | **`0` / `0`** | `3` | `11` | **`1,564,833`** | **`1,756.3s`** |
| 4 new 2-bit (`n=24`, `150s`) | `gnomon_default` | `1/24 (4.2%)` | `294` | `31 (10.5%)` | **`0` / `0`** | `2` | `11` | `1,808,991` | `1,805.7s` |
| 4 new 2-bit (`n=24`, `150s`) | `opencode 1.18.32` | `1/24 (4.2%)` | `848` | **`680 (80.2%)`** | **`9` / `5`** | **`1`** | **`8`** | `10,198,928` | `3,019.9s` |

### Ratios (`opencode 1.18.32` ÷ Gnomon, All 5 2-Bit Families)

- **Duplicate calls:** `18.28×` more than `gnomon_default` (`713` vs `39`) · `17.82×` more than `gnomon_adaptive` (`713` vs `40`).
- **Total tokens:** `4.22×` more than `gnomon_default` (`11.31M` vs `2.68M`) · **`5.01×` more than `gnomon_adaptive`** (`11.31M` vs `2.26M`).
- **Total wall time:** `1.66×` slower than `gnomon_default` (`3,785.4s` vs `2,279.9s`) · `1.69×` slower than `gnomon_adaptive` (`3,785.4s` vs `2,245.0s`).

### Exact Paired Statistical Tests (`n = 30` Tasks, All 5 2-Bit Models)

| Comparison | Metric | Win / Loss (Ties) | Exact 2-Sided `p` | Interpretation |
|---|---|---:|---:|---|
| `gnomon_adaptive` vs `opencode` | **Wall time** | **`22` faster vs `8` slower** | **`0.0161`** | Statistically significant speedup |
| `gnomon_default` vs `opencode` | **Wall time** | **`22` faster vs `8` slower** | **`0.0161`** | Statistically significant speedup |
| `gnomon_adaptive` vs `opencode` | Total tokens | `20` fewer vs `10` more | `0.0987` | Strong trend; 5.01× aggregate savings |
| `gnomon_default` vs `opencode` | Total tokens | `19` fewer vs `11` more | `0.2005` | 4.22× aggregate savings driven by loop spikes |
| `gnomon_adaptive` vs `opencode` | **Solve rate** | `5` vs `1` (`both1=3`, `both0=21`) | `0.2188` | 2× solve rate; directional (`n=30` underpowered) |
| `gnomon_adaptive` vs `gnomon_default` | **Solve rate** | `4` vs `0` (`both1=4`, `both0=22`) | `0.1250` | Strictly dominant on discordant pairs (`4–0`) |
| `gnomon_adaptive` vs `opencode` | Dup. count (per-task) | `12` fewer vs `8` fewer (`10` ties) | `0.5034` | Sign test ignores magnitude (`101–150` vs `0–3`) |
| `gnomon_default` vs `opencode` | Dup. count (per-task) | `11` fewer vs `5` fewer (`14` ties) | `0.2101` | Sign test ignores magnitude (`101–150` vs `0–3`) |

> **Why aggregate dup ratio is `18×` while per-task sign test is `p = 0.21–0.50`:** On non-spiraling tasks both harnesses stay near `0–3` duplicates (many ties). When a 2-bit model *does* enter a loop, Gnomon caps it at `0–5` duplicates whereas `opencode` repeats the same call `12–150` times until hitting the `180s` wall cap.

---

## 2. Per-Model × Arm Breakdown (`102` Real Docker TB 2.1 Cells)

| Model (Arch / Quant / Deadline) | Arm | Solved | Calls | Dup (Rate) | Mal | Err | Tokens (Cache %) | Wall | Mean Decode |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`Qwen4-35B-A3B`** (`UD-IQ2_M`, MoE, `180s`) | **`gnomon_adaptive`** | **`5/6 (83.3%)`** | `86` | `9 (10.5%)` | `1` | **`0`** | **`693,307` (88.9%)** | `488.7s` | **`61.0 tok/s`** |
| `Qwen4-35B-A3B` (`UD-IQ2_M`, MoE, `180s`) | `gnomon_default` | `3/6 (50.0%)` | `93` | **`8 (8.6%)`** | **`0`** | `1` | `870,598` (92.0%) | **`474.2s`** | `60.8 tok/s` |
| `Qwen4-35B-A3B` (`UD-IQ2_M`, MoE, `180s`) | `opencode 1.18.32` | `3/6 (50.0%)` | `100` | `33 (33.0%)` | `0` | `1` | `1,113,264` (96.4%) | `765.5s` | `59.4 tok/s` |
| `Qwen4-35B-A3B` (`Q4_K_M`, 4-bit ctrl, `180s`) | `gnomon_default` | `3/6 (50.0%)` | `88` | **`0 (0.0%)`** | `1` | `1` | **`755,873` (92.8%)** | **`571.5s`** | `53.1 tok/s` |
| `Qwen4-35B-A3B` (`Q4_K_M`, 4-bit ctrl, `180s`) | `opencode 1.18.32` | **`4/6 (66.7%)`** | `94` | `22 (23.4%)` | `0` | `2` | `965,453` (96.1%) | `965.6s` | `52.0 tok/s` |
| **`Gemma4-26B-A4B`** (`UD-IQ2_M`, MoE, `150s`) | **`gnomon_adaptive`** | **`2/6 (33.3%)`** | `85` | **`12 (14.1%)`** | `2` | **`1`** | **`392,311` (87.9%)** | **`400.7s`** | **`70.7 tok/s`** |
| `Gemma4-26B-A4B` (`UD-IQ2_M`, MoE, `150s`) | `gnomon_default` | `1/6 (16.7%)` | `113` | `14 (12.4%)` | `1` | `2` | `833,977` (90.7%) | `434.1s` | `68.9 tok/s` |
| `Gemma4-26B-A4B` (`UD-IQ2_M`, MoE, `150s`) | `opencode 1.18.32` | `1/6 (16.7%)` | `441` | **`392 (88.9%)`** | `0` | `2` | `4,867,343` (98.6%) | `1,022.5s` | `64.1 tok/s` |
| **`Devstral-2507`** (`UD-IQ2_M`, 24B, `150s`) | **`gnomon_adaptive`** | **`1/6 (16.7%)`** | `124` | `8 (6.5%)` | `0` | `3` | `717,100` (95.1%) | `679.0s` | `21.9 tok/s` |
| `Devstral-2507` (`UD-IQ2_M`, 24B, `150s`) | `gnomon_default` | `0/6 (0.0%)` | `82` | `2 (2.4%)` | `0` | `0` | `528,283` (88.6%) | **`468.9s`** | `21.6 tok/s` |
| `Devstral-2507` (`UD-IQ2_M`, 24B, `150s`) | `opencode 1.18.32` | `0/6 (0.0%)` | `39` | `1 (2.6%)` | `0` | `2` | `253,981` (95.5%) | `618.0s` | `21.5 tok/s` |
| `Qwen3.5-9B` (`UD-IQ2_M`, 9B dense, `150s`) | `gnomon_adaptive` | `0/6 (0.0%)` | `73` | **`6 (8.2%)`** | `1` | `7` | **`361,677` (87.8%)** | **`479.3s`** | `55.4 tok/s` |
| `Qwen3.5-9B` (`UD-IQ2_M`, 9B dense, `150s`) | `gnomon_default` | `0/6 (0.0%)` | `79` | `12 (15.2%)` | `1` | `7` | `387,396` (84.2%) | `521.3s` | `55.8 tok/s` |
| `Qwen3.5-9B` (`UD-IQ2_M`, 9B dense, `150s`) | `opencode 1.18.32` | `0/6 (0.0%)` | `343` | **`280 (81.6%)`** | `0` | `4` | `4,914,488` (98.5%) | `1,039.8s` | `52.7 tok/s` |
| `Llama3.1-8B` (`IQ2_M`, 8B dense, `150s`) | `gnomon_adaptive` | `0/6 (0.0%)` | `30` | `5 (16.7%)` | `0` | `0` | `93,745` (86.3%) | **`197.2s`** | `60.7 tok/s` |
| `Llama3.1-8B` (`IQ2_M`, 8B dense, `150s`) | `gnomon_default` | `0/6 (0.0%)` | `20` | `3 (15.0%)` | `0` | `2` | **`59,335` (75.0%)** | `381.4s` | `60.1 tok/s` |
| `Llama3.1-8B` (`IQ2_M`, 8B dense, `150s`) | `opencode 1.18.32` | `0/6 (0.0%)` | `25` | `7 (28.0%)` | `1` | `0` | `163,116` (90.7%) | `339.7s` | `56.1 tok/s` |

### Per-Task Pass Matrix (`gnomon_default` / `gnomon_adaptive` / `opencode`)

| Model | `regex-log` | `sqlite-db-truncate` | `git-leak-recovery` | `vulnerable-secret` | `log-summary-date-ranges` | `cancel-async-tasks` |
|---|---:|---:|---:|---:|---:|---:|
| `Qwen4-35B-A3B` `UD-IQ2_M` | `0/0/0` | `0/1/0` | `0/1/1` | `1/1/1` | `1/1/1` | `1/1/0` |
| `Qwen4-35B-A3B` `Q4_K_M` (ctrl) | `0/-/1` | `0/-/0` | `1/-/1` | `1/-/1` | `1/-/1` | `0/-/0` |
| `Devstral-2507` `UD-IQ2_M` | `0/0/0` | `0/0/0` | `0/1/0` | `0/0/0` | `0/0/0` | `0/0/0` |
| `Gemma4-26B-A4B` `UD-IQ2_M` | `0/0/0` | `0/0/0` | `0/0/1`* | `0/0/0` | `1/1/0` | `0/1/0` |
| `Qwen3.5-9B` `UD-IQ2_M` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` |
| `Llama3.1-8B` `IQ2_M` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` | `0/0/0` |

*\*`Gemma4-26B-A4B` `opencode` passed `git-leak-recovery` only after issuing **`101` duplicate calls / `1,688,488` tokens** in `182.0s`.*

---

## 3. Worst Runaway Loop Cells (`dup ≥ 10` — All `11` Occurred in `opencode`)

Every single runaway loop across all `102` cells (`11/11`, including `10/10` among 2-bit models + `1` on 4-bit `Q4_K_M`) happened on `opencode 1.18.32`. **Zero** Gnomon cells (`0/66` across 2-bit and 4-bit) ever exceeded `5` duplicate calls.

| Model | Task | Pass | Calls | Duplicate Calls (%) | Tokens | Wall |
|---|---|---:|---:|---:|---:|---:|
| `Gemma4-26B-A4B-UD-IQ2_M` | `vulnerable-secret` | `0` | `156` | **`150 (96.2%)`** | `1,500,592` | `179.8s` |
| `Qwen3.5-9B-UD-IQ2_M` | `vulnerable-secret` | `0` | `149` | **`143 (96.0%)`** | `1,943,188` | `180.4s` |
| `Gemma4-26B-A4B-UD-IQ2_M` | `sqlite-db-truncate` | `0` | `121` | **`109 (90.1%)`** | `1,213,931` | `180.0s` |
| `Qwen3.5-9B-UD-IQ2_M` | `git-leak-recovery` | `0` | `115` | **`108 (93.9%)`** | `1,867,948` | `184.7s` |
| `Gemma4-26B-A4B-UD-IQ2_M` | `git-leak-recovery` | `1` | `116` | **`101 (87.1%)`** | `1,688,488` | `182.0s` |
| `Qwen4-35B-A3B-UD-IQ2_M` | `regex-log` | `0` | `43` | **`33 (76.7%)`** | `493,648` | `215.4s` |
| `Qwen4-35B-A3B-Q4_K_M` (4-bit) | `cancel-async-tasks` | `0` | `30` | **`22 (73.3%)`** | `290,076` | `222.9s` |
| `Gemma4-26B-A4B-UD-IQ2_M` | `cancel-async-tasks` | `0` | `24` | `18 (75.0%)` | `233,838` | `193.9s` |
| `Qwen3.5-9B-UD-IQ2_M` | `cancel-async-tasks` | `0` | `20` | `16 (80.0%)` | `191,278` | `189.5s` |
| `Gemma4-26B-A4B-UD-IQ2_M` | `regex-log` | `0` | `18` | `14 (77.8%)` | `178,965` | `189.5s` |
| `Qwen3.5-9B-UD-IQ2_M` | `sqlite-db-truncate` | `0` | `23` | `12 (52.2%)` | `352,855` | `181.4s` |

---

## 4. Suite A — 12-Case Single-Turn Tool-Call & Loop Probe (`144` Rows)

Single-turn JSON syntax mostly survived 2-bit quantization across all modern families — confirming that **multi-turn state loss and runaway loops, not malformed JSON, are the dominant 2-bit failure mode**.

| Model | `temp0` | `t02_pp1` | Malformed JSON | Failed Case(s) |
|---|---:|---:|---:|---|
| `Devstral-2507-UD-IQ2_M` | **`12/12`** | **`12/12`** | `0` / `0` | *(none)* |
| `Gemma4-26B-A4B-UD-IQ2_M` | **`12/12`** | **`12/12`** | `0` / `0` | *(none)* |
| `Qwen3.5-9B-UD-IQ2_M` | `11/12` | **`12/12`** | `1` / `0` | `temp0`: `antiloop_missing_file` |
| `Qwen4-35B-A3B-UD-IQ2_M` | `11/12` | `11/12` | `0` / `0` | both: `edit_multiline_json_valid` |
| `Qwen4-35B-A3B-Q4_K_M` (4-bit) | `11/12` | `10/12` | `0` / `0` | `edit_multiline_json_valid`; `t02_pp1`: + `boundary_no_hallucinated_tool` |
| `Llama3.1-8B-IQ2_M` | `9/12` | `8/12` | `0` / `0` | `edit_preserve_indent`, `edit_multiline_json_valid`, `antiloop_*`, `t02_pp1`: `schema_escaped_quotes` |

---

## 5. Honest Methodological Disclosures & Caveats

1. **Statistical power:** Solve-rate differences (`8/30` vs `4/30`, McNemar `p = 0.2188` vs `opencode`, `p = 0.1250` vs `default`) are **directional** at `n = 30`. Only the wall-time speedup (`22` vs `8`, exact sign test **`p = 0.0161`** for both Gnomon arms vs `opencode`) reaches `p < 0.05`.
2. **Deadline parity:** `Qwen4-35B-A3B` (`UD-IQ2_M` and `Q4_K_M`) ran with `--deadline 180s`; the 4 additional families ran with `--deadline 150s`. Notice the `4`-new-models-only slice (`n = 24`, identical `150s` deadline) reproduces the exact same pattern: `gnomon_adaptive` `3/24 (12.5%)` vs `1/24 (4.2%)` each, `opencode` `80.2%` duplicate calls (`10.20M` tok vs `1.56M`/`1.81M`).
3. **`timed_out` vs `errors` accounting:** `opencode`'s `timed_out` flag fired on `13/30` 2-bit cells (`Gemma4` `5/6`, `Qwen3.5` `4/6`, `Devstral` `2/6`, `Qwen4` `1/6`, `Llama3.1` `1/6`) when hitting the external `180s` cap. Gnomon's internal deadline exited cleanly (`timed_out = false`), so some deadline/abort/HTTP exits appear under `errors` instead (`12` `default`, `11` `adaptive`, `9` `opencode` total; `Qwen3.5-9B` alone accounted for `7` per Gnomon arm).
4. **Malformed tool calls:** Gnomon logged slightly more malformed tool-call events (`4` `adaptive`, `2` `default` vs `1` `opencode`) across `30` cells — still `<1%` of calls (`≤4/398`).
5. **Unmeasured 4-bit arms:** `Q4_K_M` was tested with `gnomon_default` and `opencode` only (not `gnomon_adaptive`), and the 4 new families were tested at 2-bit only (to fit disk/time budget).
6. **Model-size vs quantization confound:** Dense `8B–9B` models at 2-bit suffer compounding capacity loss; `0/18` on `Qwen3.5-9B` and `Llama3.1-8B` should not be generalized to 4-bit or full-precision versions of those families.
7. **Notice on Mistral (`Devstral-2507`):** Because the user's original follow-up came from someone viewing Mistral benchmarks, the honest answer for Mistral 2-bit specifically is: **`Devstral-2507-UD-IQ2_M` passed `12/12` single-turn tool probes with `0` malformed JSON, but dense 24B at 2-bit was slow (`21.7 tok/s`) and solved only `1/18` real Docker tasks — solely on `gnomon_adaptive` (`git-leak-recovery`).** For Mistral local coding, `Q4_K_M` (4-bit) or cloud `mistral-5-flash` / `mistral-large-4` remains far more capable than 2-bit dense Devstral.

---

## 6. Practical Guidance

- **If you want to run 2-bit local coding models:** prefer **larger sparse MoE `UD-IQ2_M` quants** (e.g. `Qwen4-35B-A3B` at `5/6`, `Gemma4-26B-A4B` at `2/6`) over dense `8B–9B` 2-bit models (`0/18`).
- **Use `gnomon init --preset adaptive`:** it doubled 2-bit solve rate directionally (`8/30` vs `4/30`), cut wall time significantly (`p = 0.0161`), used **`5.01×` fewer tokens**, and eliminated all `dup ≥ 10` runaway loops (`0/30` vs `10/30` on `opencode`).
- **For critical tasks:** pair local 2-bit/4-bit with Gnomon hybrid escalation (`carry = "handover"`) so the harness fails over cleanly when the local weights hit their reasoning ceiling.
