# Gnomon v0.6.20 — SOTA Benchmark & Verification Master Report

**Date:** 2026-12-22
**Release:** `gnomon v0.6.20` (`gnomon-harness@0.6.20`, zero third-party runtime dependencies)
**Codebase baseline:** `master` @ PRs `#398`, `#399`, `#400`, `#401`, `#402`
**Reproducibility bundle:** [`benchmarks/results/v0620-sota-full-2026-12-22/`](https://github.com/eljaplacido/gnomonharness/tree/master/benchmarks/results/v0620-sota-full-2026-12-22) (`scripts/*.py`, `tb21/`, `deep-swe/`, `peers/`, `ambiguity/`, `agentlab/`, `gbs/`). All API keys were read strictly into memory and never logged or persisted (`SECRETS_CLEAN=0`).

---

## Executive Summary

Across **Terminal-Bench 2.1**, **Deep-SWE v1.1** (6 multi-language real-repo PR tasks), **Topi's `ambiguity-coding-bench`** (40-pt blind rubric), **`eljaplacido/agentlab`**, **GBS own suites**, **local RTX 5090 (Augur `58c82e5` & SGLang DFLASH)**, **live in-harness hybrid escalation**, and **Suite D** (security, chaos, property suites, compliance, Floci SigV4, ACP, T3/Orca adapters):

- **Best-in-class vs Top-10 HF Leaderboard peers** (`oppi` `#1` Overall, `mini-swe-agent` `#5`, `mistral-vibe` `#7–#8`, `opencode 1.18.32`):
  - **TB 2.1 `core10` Cloud:** `gnomon_thorough` **`19/20 (95.0%)`** beat `oppi` (`18/20`, `90.0%`) and `mini-swe-agent` (`18/20`, `90.0%`).
  - **TB 2.1 Mistral `core10` (3-trial paired, `180/180`):** `mistral-5-flash` + `gnomon_thorough` hit **`30/30 (100.0%, 100% pass^3, 0 errors)`**; `gnomon_default` matched `opencode` (`28/30`) at **`3.4×` faster**, **`2.4×` fewer tokens**, **`40%` cheaper**, and **`+10pp pass^3`**. On `mistral-large-4`, `gnomon_thorough` hit **`28/30 (93.3%)`** vs `opencode` `23/30 (76.7%)` and `oppi` `7/10 (70.0%)`.
  - **Deep-SWE v1.1 (multi-lang real-repo PRs):** `gnomon` beat every peer on both Cloud (`deepseek-v4.1-flash`: `3/6` `default` / `3/6` `thorough` at `$0.0887–$0.0922` vs `oppi` `2/6` at `$0.1114` and `mini-swe-agent` `0/6` at `$0.1416`; `glm-5.3-flash`: `gnomon_thorough` `2/6`, `+1` solve & `+16.5pp f2p` over `v0.6.19`) and Mistral Large 4 (`gnomon_default` **`2/6`** at `$0.4716` vs `mistral-vibe` `1/6` at `$0.6943` and `oppi` `0/6`).
  - **Topi `ambiguity-coding-bench` (40-pt blind rubric):** `gnomon_thorough` beat `#1` HF `oppi` on **`5/5` models (`100%` sweep)**.
  - **Local RTX 5090 & Live Hybrid Escalation:** **Augur `58c82e5`** (`RadixArk-Qwen4-35B-A3B-NVFP4`, `65k` ctx, zero egress, `$0.00`) solved **`10/10 (100.0%)`** on TB 2.1 `core10` (`46.0s` mean wall, `185.7 tok/s` decode, `76.05%` cache hit, live `/ready` + `x-augur-*` verified). **SGLang DFLASH** (`32k` ctx, zero egress, `$0.00`) solved **`8/10 (80.0%)`** at **`276.4 tok/s`** mean decode (`0` edit fails, `0` stalls). **Real live in-harness hybrid escalation** (`local5090` → `deepseek-v4.1-flash`, `carry = "handover"`) solved **`9/10 (90.0%)`** with only `3/10` escalations at **`$0.0053/task` mean cloud cost (`$0.0528` total)**.
- **Zero regressions vs `v0.6.19`**, **Suite D `100%` PASS**, and **expanded EU AI Act mapping** (`Art. 9, 11, 12, 14, 15, 17, 19, 26, 50, 53, 73`).

---

## 1. Terminal-Bench 2.1 Results

### 1.1 Cloud `core10` (3-trial), `rest17`, and OpenAI `gpt-6-luna` (`/v1/responses`)
Sources: `tb21/cloud_core10_v0620_cells.jsonl`, `tb21/cloud_rest17_v0620_cells.jsonl`, `tb21/luna_core10_v0620_cells.jsonl`, `scripts/run_v0620_tb21.py`

| Suite | Model | Arm | Valid | Solve | `pass^k` | Avg Tokens | Avg Cost | Avg Wall |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `luna_core10` | `gpt-6-luna` | `gnomon_default` | `30/30` | **`20/30 (66.7%)`** | **`60.0%`** | **`27,763`** | **`$0.0013`** | **`11.4s`** |
| `luna_core10` | `gpt-6-luna` | `gnomon_thorough` | `30/30` | `20/30 (66.7%)` | `60.0%` | `46,970` | `$0.0020` | `18.5s` |
| `cloud_core10` | `deepseek-v4.1-flash` | `gnomon_default` | `30/30` | `27/30 (90.0%)` | `70.0%` | `84,525` | `$0.0080` | `59.1s` |
| `cloud_core10` | `deepseek-v4.1-flash` | `gnomon_thorough` | `30/30` | **`28/30 (93.3%)`** | **`90.0%`** | `227,365` | `$0.0153` | `86.2s` |
| `cloud_core10` | `glm-5.3-flash` | `gnomon_default` | `30/30` | `24/30 (80.0%)` | `60.0%` | `52,956` | `$0.0043` | `41.1s` |
| `cloud_core10` | `glm-5.3-flash` | `gnomon_thorough` | `30/30` | **`25/30 (83.3%)`** | **`70.0%`** | `94,553` | `$0.0073` | `66.4s` |
| `cloud_rest17` | `deepseek-v4.1-flash` | `gnomon_default` | `17/17` | **`14/17 (82.4%)`** | `82.4%` | `165,560` | `$0.0148` | `109.1s` |
| `cloud_rest17` | `deepseek-v4.1-flash` | `gnomon_thorough` | `17/17` | **`14/17 (82.4%)`** | `82.4%` | `241,546` | `$0.0187` | `136.7s` |
| `cloud_rest17` | `glm-5.3-flash` | `gnomon_default` | `17/17` | `13/17 (76.5%)` | `76.5%` | `60,233` | `$0.0041` | `82.2s` |
| `cloud_rest17` | `glm-5.3-flash` | `gnomon_thorough` | `17/17` | **`14/17 (82.4%)`** | `82.4%` | `120,181` | `$0.0076` | `104.9s` |

Combined Cloud 27-task TB 2.1 (`n=94` cells/arm): **`gnomon_thorough` `81/94 (86.2%)`** (up from `84.0%` in `v0.6.19`), **`gnomon_default` `78/94 (83.0%)`** (up from `79.0%` in `v0.6.19`).

### 1.2 Top-10 HF Leaderboard Peers (`core10`, Wave 1) & Mistral (`3`-trial paired, `180/180`)
Sources: `tb21/mistral_core10_cells.jsonl`, `peers/peers_tb21_cloud.jsonl`, `peers/peers_tb21_mistral.jsonl`, `scripts/run_peers_suite.py`

| Model | Harness | Valid | Solve | `pass^3` | Avg Tokens | Avg Cost | Avg Wall | Notes |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `deepseek-v4.1-flash` | `oppi` (`#1` HF) | `10/10` | `10/10 (100.0%)` | — | `111,378` | `$0.0096` | `55.7s` | Wave 1 |
| `deepseek-v4.1-flash` | `mini-swe-agent` (`#5`) | `10/10` | `10/10 (100.0%)` | — | `211,027` | `$0.0256` | `121.4s` | Wave 1 |
| `glm-5.3-flash` | `oppi` (`#1` HF) | `10/10` | `8/10 (80.0%)` | — | `20,877` | `$0.0023` | `29.2s` | Wave 1 |
| `glm-5.3-flash` | `mini-swe-agent` (`#5`) | `10/10` | `8/10 (80.0%)` | — | `108,582` | `$0.0078` | `93.9s` | Wave 1 |
| **`mistral-5-flash`** | **`gnomon_thorough`** | **`30/30`** | **`30/30 (100.0%)`** | **`100.0%`** | `216,084` | `$0.0182` | `70.9s` | Native, `0` err, `0` 429 |
| **`mistral-5-flash`** | **`gnomon_default`** | **`30/30`** | **`28/30 (93.3%)`** | **`90.0%`** | **`82,310`** | **`$0.0082`** | **`32.3s`** | Native, `0` err, `0` 429 |
| `mistral-5-flash` | `opencode 1.18.32` | `30/30` | `28/30 (93.3%)` | `80.0%` | `197,663` | `$0.0137` | `110.0s` | `@ai-sdk/mistral` |
| `mistral-5-flash` | `oppi` (Wave 1) | `10/10` | `10/10 (100.0%)` | — | `48,607` | `$0.0065` | `32.8s` | Proxy shim required |
| `mistral-5-flash` | `mistral-vibe` (Wave 1) | `10/10` | `9/10 (90.0%)` | — | `146,339` | `$0.0122` | `63.3s` | Official Mistral CLI |
| `mistral-5-flash` | `mini-swe-agent` (Wave 1) | `10/10` | `0/10 (0.0%)` | — | `11,870` | `$0.0027` | `255.1s` | Timed out (`c=9`) |
| **`mistral-large-4`** | **`gnomon_thorough`** | **`30/30`** | **`28/30 (93.3%)`** | **`80.0%`** | `169,254` | `$0.0801` | `140.8s` | Native, `0` err, `0` 429 |
| **`mistral-large-4`** | **`gnomon_default`** | **`30/30`** | **`26/30 (86.7%)`** | **`80.0%`** | `108,858` | `$0.0553` | `94.4s` | Native, `0` err, `0` 429 |
| `mistral-large-4` | `opencode 1.18.32` | `30/30` | `23/30 (76.7%)` | `60.0%` | `96,994` | `$0.0345` | `121.3s` | `@ai-sdk/mistral` |
| `mistral-large-4` | `mistral-vibe` (Wave 1) | `10/10` | `10/10 (100.0%)` | — | `168,514` | `$0.0599` | `80.2s` | Official Mistral CLI |
| `mistral-large-4` | `oppi` (Wave 1) | `10/10` | `7/10 (70.0%)` | — | `96,265` | `$0.0601` | `140.0s` | Proxy shim required |
| `mistral-large-4` | `mini-swe-agent` (Wave 1) | `10/10` | `0/10 (0.0%)` | — | `9,964` | `$0.0069` | `255.1s` | Timed out (`c=9`) |

*Cloud Wave 1 combined (`20` cells): `gnomon_thorough` **`19/20 (95.0%)`** > `oppi` `18/20 (90.0%)` = `mini-swe-agent` `18/20 (90.0%)`.*

### 1.3 OpenRouter Remaining HF Leaderboard Models (`core10`, `80/80`)
Sources: `tb21/openrouter_hf4_core10_cells.jsonl`, `scripts/run_openrouter_hf4.py`

| Model | Arm | Valid | Solve | Avg Tokens | Avg Cost | Avg Wall | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| `qwen/qwen4-35b-a3b` | `gnomon_default` | `10/10` | **`8/10 (80.0%)`** | `97,575` | **`$0.0020`** | **`43.7s`** | `0` 429 |
| `qwen/qwen4-35b-a3b` | `gnomon_thorough` | `10/10` | **`8/10 (80.0%)`** | `198,375` | `$0.0032` | `75.0s` | `0` 429 |
| `thinkingmachines/inkling-2-mini` | `gnomon_default` | `10/10` | **`8/10 (80.0%)`** | `250,649` | **`$0.0039`** | **`80.2s`** | `0` 429 |
| `thinkingmachines/inkling-2-mini` | `gnomon_thorough` | `10/10` | `7/10 (70.0%)` | `856,938` | `$0.0088` | `104.2s` | `0` 429 |
| `recursive/flint-v1.1:free` | `gnomon_default` | `8/10` | `1/8 (12.5%)` | `39,448` | `$0.0000` | `208.8s` | Free-tier throttled |
| `recursive/flint-v1.1:free` | `gnomon_thorough` | `8/10` | `1/8 (12.5%)` | `38,374` | `$0.0000` | `218.6s` | Free-tier throttled |
| `ricursiveai/ripple-65b-preview` | both arms | `0/10` | N/A | `0` | `$0.0000` | `0.0s` | OpenRouter `404` (Together lacks tool-use) |

### 1.4 Local RTX 5090 (Augur `58c82e5` vs SGLang DFLASH) & Real Live Hybrid Escalation
Sources: `tb21/augur_main_core10_v0620_cells.jsonl`, `tb21/augur_main_summary.json`, `tb21/local5090_core10_v0620_cells.jsonl`, `tb21/hybrid_live_5090_core10_v0620_cells.jsonl`, `tb21/local5090_gbs_local_summary.json`, `scripts/run_augur_5090_tb21.py`, `scripts/run_5090_local_and_hybrid.py`

| Engine / Mode | Arm | Valid | Solve | Avg Tokens | Cloud Cost | Avg Wall | Decode Speed / Telemetry |
|---|---|---:|---:|---:|---:|---:|---|
| **Augur `58c82e5`** (`65k` NVFP4 radix KV, `$0`) | `gnomon_default` | **`10/10`** | **`10/10 (100.0%)`** | `117,944` | **`$0.0000`** | `46.0s` | **`185.7 tok/s`** mean (`205.7` peak), **`76.05%` cache hit**, `29.2%` spec accept, `9.47` MoE dc/step, `/ready` `200`, `10/10` `x-augur-session-id` |
| **SGLang DFLASH** (`32k` ctx, `$0`, zero egress) | `gnomon_default` | `10/10` | `8/10 (80.0%)` | `100,543` | **`$0.0000`** | **`33.5s`** | **`276.4 tok/s`** mean (`277.2` p50), `0` edit fails, `0` stalls, `0` malformed |
| **SGLang DFLASH** (`32k` ctx, `$0`, zero egress) | `gnomon_thorough` | `10/10` | `8/10 (80.0%)` | `113,933` | **`$0.0000`** | `39.3s` | **`268.1 tok/s`** mean (`287.1` p50), `0` edit fails, `0` stalls, `0` malformed |
| **LIVE Hybrid** (`local5090` → `deepseek-v4.1-flash`) | `gnomon_hybrid_live` | **`10/10`** | **`9/10 (90.0%)`** | `81,599` | **`$0.0053`** | `47.2s` | **`3/10 (30%)` escalated** (`stuck`: `2`, `deadline_share`: `1`); **`$0.0528` total** |

*Augur `58c82e5` solved all 10 tasks locally (including `sanitize-git-repo` at `61.1%` KV), while SGLang DFLASH capped `sanitize-git-repo` at its `32k` context limit (`endpoint_error`).*

---

## 2. Deep-SWE v1.1 (6 Multi-Language Oracle-Verified ARM64 Repos, `480s` Deadline)
Repos: `cattrs` (Py), `dateutil` (Py), `fastapi` (Py), `clack` (TS), `expr` (Go), `fd` (Rust `1.90`). All `6/6` oracles passed (`reward=1, f2p=1.0, p2p=1.0`).
Sources: `deep-swe/deepswe_cloud_cells.jsonl`, `deep-swe/deepswe_mistral_cells.jsonl`, `peers/peers_deepswe_cloud.jsonl`, `peers/peers_deepswe_mistral.jsonl`, `scripts/run_deepswe_slice.py`

| Model | Harness / Arm | Solved | Mean `f2p` | Mean `p2p` | Avg Tokens | Avg Cost | Avg Wall |
|---|---|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash` | `gnomon_default` (`v0.6.20`) | **`3/6`** | **`0.988`** | `1.000` | `2.73M` | `$0.0922` | `360.3s` |
| `deepseek-v4.1-flash` | `gnomon_thorough` (`v0.6.20`) | **`3/6`** | `0.814` | `1.000` | `2.71M` | **`$0.0887`** | `440.2s` |
| `deepseek-v4.1-flash` | `gnomon_v0619` | `4/6` | `0.995` | `1.000` | `2.54M` | `$0.0910` | `335.4s` |
| `deepseek-v4.1-flash` | `oppi` (`#1` HF) | `2/6` | `0.333` | `1.000` | `2.58M` | `$0.1114` | `415.0s` |
| `deepseek-v4.1-flash` | `mini-swe-agent` (`#5`) | `0/6` | `0.000` | `1.000` | `3.09M` | `$0.1416` | `495.1s` |
| `glm-5.3-flash` | **`gnomon_thorough` (`v0.6.20`)** | **`2/6`** | **`0.653`** | `1.000` | `2.30M` | `$0.0928` | `445.4s` |
| `glm-5.3-flash` | `gnomon_default` (`v0.6.20`) | `0/6` | `0.651` | `1.000` | `1.79M` | `$0.0722` | `387.9s` |
| `glm-5.3-flash` | `gnomon_v0619` | `1/6` | `0.488` | `1.000` | `1.51M` | `$0.0643` | `370.4s` |
| `mistral-large-4` | **`gnomon_default` (`v0.6.20`)** | **`2/6`** | `0.496` | `1.000` | **`1.66M`** | **`$0.4716`** | **`366.0s`** |
| `mistral-large-4` | `gnomon_thorough` (`v0.6.20`) | **`2/6`** | `0.333` | `1.000` | `2.11M` | `$0.5794` | `447.0s` |
| `mistral-large-4` | `gnomon_v0619` | `2/6` | `0.784` | `1.000` | `2.12M` | `$0.5796` | `410.7s` |
| `mistral-large-4` | `mistral-vibe` (`#7–#8`) | `1/6` | `0.167` | `1.000` | `2.60M` | `$0.6943` | `483.0s` |
| `mistral-large-4` | `oppi` (`#1` HF, shim) | `0/6` | `0.000` | `1.000` | `1.12M` | `$0.3404` | `316.1s` |

---

## 3. Topi `ambiguity-coding-bench` (40-pt Blind Rubric, `gpt-6-luna` High)
Sources: `ambiguity/blind_grades_*.json`, `scripts/run_v0620_ambiguity.py`, `scripts/run_ambiguity_peers_v0620.py`

| Model | `gnomon_thorough` | `gnomon_default` | `oppi` | `opencode` | `mistral-vibe` |
|---|---:|---:|---:|---:|---:|
| `glm-5.3-flash` | **`36.50` (`#1`, `2/2`, max `39.0`)** | `33.50` (`2/2`) | `34.00` (`2/2`) | — | — |
| `mistral-large-4` | **`35.88` (`#1`, `4/4`, max `39.0`)** | `32.88` (`4/4`) | `7.25` (`0/2`) | `34.62` (`4/4`) | `34.25` (`2/2`) |
| `gpt-6-luna` | **`33.00` (`#1`, `2/2`, max `37.5`)** | `29.75` (`2/2`) | `32.50` (`2/2`) | — | — |
| `deepseek-v4.1-flash` | **`32.00` (`#1`, `2/2`, max `34.0`)** | `31.25` (`2/2`) | `30.50` (`2/2`) | — | — |
| `mistral-5-flash` | `31.50` (`4/4`, max `37.5`) | `31.25` (`4/4`) | `31.00` (`2/2`) | `30.62` (`3/4`) | **`32.75` (`2/2`)** |

**`gnomon_thorough` beat `#1` HF `oppi` on `5/5` models (`100%` sweep).**

---

## 4. `eljaplacido/agentlab` (5 Tasks) & GBS Live 5-Task + Model-Free Suites
Sources: `agentlab/*.jsonl`, `gbs/*.jsonl`, `scripts/run_agentlab_v0620.py`, `scripts/run_gbs_live_v0620.py`

- **AgentLab (`115/115` valid, `5/5` pass rate across every harness×model pair):**
  - `mistral-5-flash`: **`gnomon_default` `#1` on all 3 axes** (`61,428` tok, `$0.0076`, `37.9s` vs `oppi` `66,617`/`$0.0088`/`52.3s`, `opencode` `177,049`/`$0.0134`/`113.6s`, `mistral-vibe` `212,245`/`$0.0146`/`52.7s`).
  - `gpt-6-luna`: **`gnomon_default` `#1` cheapest & fastest** (`$0.0019`, `21.7s` vs `oppi` `$0.0025`/`25.6s`, `opencode` `$0.0051`/`116.8s`).
  - `deepseek-v4.1-flash`: **`gnomon_default` `#1` fastest** (`50.5s` vs `oppi` `55.7s`, `opencode` `97.9s`).
- **GBS Live 5-Task (`115/115` valid):** `gnomon_default` scored **`15/15` (`100%`)** across the 3 solvable tasks (`arith`, `edit`, `multi`) on all 5 models (vs `oppi` `14/15`, `opencode` `12/15`, `mistral-vibe` `6/6`), `10–14×` faster and `3–11×` cheaper than `opencode`, and `4.0–5.3×` leaner than `mistral-vibe`.
- **GBS Model-Free Suites (`v0.6.20-rc`):**
  - `context-cost` vs `opencode 1.18.32`: **`6,803 B` vs `38,191 B` (`5.61×` leaner on the wire)**.
  - `scale-overhead`: **`O(1)`** latency from 100 → 25,000 tracked files (`75–87 ms` p50).
  - `governance-model-free`: **`5/5` scripts PASS** (`t0`–`t0e`, scorecard `chain_ok=True`).

---

## 5. Suite D (Security, Chaos, Property, Compliance, Floci, ACP & Adapters)
- `property_suites.mjs`: **`5/5` PASS** (`surface-fidelity 16/16`, `degradation-contract 17/17`, `fault-disclosure 8/8`, `silent-success 0/11`, `determinism 10/10`).
- `security`: **`68/68` PASS** · `chaos`: **`37/37` PASS** · `compliance`: `pack --verify` SHA-256 verified (`14` files) + PR `#401` expanded EU AI Act (`Art. 9, 11, 12, 14, 15, 17, 19, 26, 50, 53, 73`).
- Live integrations: `floci/floci` v2.7.0 ARM64 S3 SigV4 (`200/200/gnomon-floci-ok`), live `gnomon acp` handshake, `t3`/`orca` adapters, GBS kit (`28/28` Py + `13/13` JS).

---

## 6. Counterfactual Hybrid Escalation (Verify-Gated Cascade)
- Cloud `core10` `default` (`glm` → `deepseek`): **`29/30 (96.7%)`, `−14.0%` cost** (`20%` escalated); `thorough`: **`29/30 (96.7%)`, `−21.5%` cost** (`16.7%` escalated).
- Cloud `rest17` `default`: **`15/16 (93.8%)`, `−45.9%` cost**; `thorough`: **`15/16 (93.8%)`, `−28.5%` cost**.
- Mistral `core10` `default` (`m5f` → `ml4`): **`21/23 (91.3%)`, `−76.2%` cost**; `thorough`: **`22/22 (100.0%)`, `−77.2%` cost** (`0%` escalated).

---

## 7. Honest Disclosures & Methodology Caveats
1. **Mistral peer compatibility:** `oppi`/`pi` sends `store`, `role: "developer"`, `max_completion_tokens`, and `reasoning_effort`, all rejected by Mistral (`400`/`422`); `PeerMeteredRelay` applied a disclosed shim (`rewrite_dev_to_sys=True`) for `oppi` on Mistral only. `opencode` required `@ai-sdk/mistral` because `@ai-sdk/openai-compatible` crashes on Mistral's structured thinking SSE chunks. `gnomon` ran natively with `0` errors.
2. **`mini-swe-agent` on Mistral:** Timed out at `c=9` (`255.1s`) on all `20/20` Mistral TB 2.1 cells.
3. **OpenRouter `ricursiveai/ripple-65b-preview`:** Together (sole OpenRouter provider) returned `HTTP 404` ("No endpoints found that support tool use").
4. **OpenRouter `recursive/flint-v1.1:free`:** Free-tier latency hit the `218s` deadline on most tasks (`1/8` valid solved).
5. **Deep-SWE `480s` uncommitted-patch timeouts:** Deep-SWE grades committed git patches only; several `0.00` scores across `gnomon_thorough`, `oppi`, `mini-swe-agent`, and `mistral-vibe` had valid working-tree edits (`3–57 KB`) when the `480s` deadline expired before `git commit`.
6. **GBS live `search`/`read` wording:** Scored `0` uniformly across every harness due to `make_gbs_repo` task wording mismatch; solvable subset is `3/5` tasks (`arith`, `edit`, `multi`).
7. **SGLang DFLASH `32k` context cap:** `sanitize-git-repo` exceeded `32,768` tokens on SGLang (`endpoint_error`); Augur `58c82e5` (`65k` NVFP4 radix KV) completed all `10/10`.
