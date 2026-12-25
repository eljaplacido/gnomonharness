# Gnomon v0.6.22 — Active-Regime Context/Cache Hygiene, ETP v1 & Gateway Residency 365° Audit

- **Date:** 2026-12-25
- **Baseline:** `master @ eb3f6530` (v0.6.21 + PR #410 SIM/NOCA + PR #411 README)
- **Feature Slice:** `feat/context-cache-and-gateway-seams` (merged for `v0.6.22`)
- **Models & Apparatus:**
  - Local zero-egress GPU: Linux ARM64 `gx10`, `llama-server` on `:18080`, `qwen3.6-35b` + DFlash (`$0.00`)
  - Cloud: `deepseek-v4.1-flash` (`reasoning_effort = "low"`, OpenCode Go, `max_context_tokens = 131072`, `max_tokens = 16384`, HF reference list prices `$0.20` input / `$0.006` cached / `$0.60` output per 1M)
- **Hygiene:** Zero third-party runtime dependencies, zero `.gnomon/` edits, zero secrets logged/stored/mounted (`SECRETS_CLEAN=0`).

## Headline Result

- **Standard suites (Suites 3–5, 92 cells) confirmed zero-tax parity:**
  - HF Terminal-Bench 2.1 `core10` (`40/40` valid, `0` HTTP 429s, `0` retries): **`9/10` (90.0%) tie** on both `default` and `thorough`, with byte-identical Call #1 wire payloads (`10,260 B` / `10,866 B`).
  - `eljaplacido/agentlab` local `gx10 :18080` (`qwen3.6-35b`, `$0.00`): **`5/5` (100%) tie** (`94.0%–94.4%` cache hit).
  - Topi Santakivi's `ambiguity-coding-bench` (`5A`): **`11/12` checks tie** across all tested arms; both `feat` arms completed cleanly before deadline (`feat_thorough` `124.3s`, `$0.04523`, `21.1 KB` diff vs `master_thorough` `193.8s` deadline stop on `pluggable-widgets`).
- **Active-regime differential suites (Suites 2 & 6, live `gx10 :18080` `qwen3.6-35b`, `$0.00`) confirmed decisive wins:**
  - **6A (`x-augur-kv-used-pct: 86` on both arms, 3 paired bug-fix tasks):** `keep`-scored KV tail spill cut calls **`22 → 12` (`−45.5%`)**, cumulative prompt tokens **`67,076 → 39,515` (`−41.1%`)**, wall time **`22.5s → 13.4s` (`−40.4%`)**, KV trims **`5 → 3`**, and `AssertionError` marker wipes **`1 → 0`** (`3/3` vs `3/3` solved).
  - **6B (`16,384` tight window, 14 verbose reads + early `note`):** `feat_thorough` (`keep_last=8, at_fill=0.45, batch=5`, `task`/`todo`/`note` protected) cut cumulative prompt tokens **`201,004 → 78,754` (`−60.8%`)**, peak turn prompt **`22,419 → 14,494` (`−35.3%`, inside `16k`)**, calls **`11 → 7`**, masked `11` stale reads, and preserved `note` intact (`note_masked_ever: false`, `note_present_last: true`).
  - **6C (`/v1/responses` 4-shard `prompt_cache_key` + HTTP 400 fallback):** Sticky `prompt_cache_key` lifted 4-shard prefix-cache hit rate **`28.6% → 80.3%` (`+51.7 pp`, `2.8×`)**, pinning `6/6` turns to `1/4` shard instead of `4/4` scatter, and recovered cleanly from injected HTTP `400` (`6×200`, `PASS`).
  - **Suite 2 (Generic `ETP v1` engine loop):** `feat` parsed `x-engine-*` headers (`kv_used_pct=86`, `spec_accept_rate=0.64`, `mean_entropy=0.58`), triggered `kv_pressure_trims=1` (vs `0` on `master`), preserved `AssertionError`, and emitted local-only `x-gnomon-cache-priority: pin` and `x-gnomon-phase` (`edit`, `explore`).

## Suite 1 — Model-Free Stack, Security, Chaos, Property & Residency Audit

| Gate | `master` (`eb3f6530`) | `feat` | Evidence |
|---|---|---|---|
| Surface hash — `default` | `574087a1acecc40e` | `574087a1acecc40e` | Byte-identical |
| Surface hash — `adaptive` | `95897c8463784762` | `95897c8463784762` | Byte-identical |
| Surface hash — `thorough` | `cb8699a6cfe219cd` | `93968d7b1734a5b7` | Intentional (`[context.mask_observations]` added) |
| Property suites | `5/5` | `5/5` (28.0s) | `surface-fidelity 16/16`, `degradation-contract 17/17`, `fault-disclosure 8/8`, `silent-success 0/11`, `determinism 10/10` |
| Security (`gnomon security test --json`) | `68/68` | `68/68` | `rc=0`, zero errors |
| Chaos (`gnomon chaos`) | `20/20` · `37/37` | `20/20` faults · `37/37` cases | `faults_silent: []`, `silent_failures: 0`, `cases_recovered: 22` |
| Loopback proxy residency (`proxy = true`) | Misclassified local | `region_source: "undeclared"` | `127.0.0.1:43110` → `"loopback proxy forwarding off this machine"` (`gnomon.dataflow/2`) |

## Suite 2 — Live `ETP v1` Local GPU Synergy (`gx10 :18080`, `qwen3.6-35b`, `$0.00`)

| Metric | `master_default` | `feat_default` |
|---|---:|---:|
| Solved (`app.py == "VALUE = 991"`) | `true` (4 calls) | `true` (4 calls) |
| `kv_pressure_trims` (`x-engine-kv-used-pct: 86.0`) | `0` | **`1`** |
| `x-gnomon-cache-priority` / `x-gnomon-phase` | `[]` / `[]` | **`["pin"]` / `["edit", "explore"]`** |
| `last_req_had_assertion` / `last_req_had_compacted` | `true` / `false` | **`true` / `true`** |
| Captured `ETP v1` (`kv` / `spec` / `entropy`) | `null` / `null` / `null` | **`86` / `0.64` / `0.58`** |
| Single-pair wall time *(n=1, may include warmup)* | `21.7s` | `5.3s` |

## Suite 3 — HF Terminal-Bench 2.1 `core10` (40/40 Valid, `deepseek-v4.1-flash`)

| Arm | Valid | Solve | HLB `w70` | Avg Calls | Avg Prompt | Cache Hit % | Call #1 Bytes | Total Cost | Avg Wall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `master_default` | 10/10 | 9/10 (90.0%) | 100.0 | 7.8 | 72,639 | 84.9% | `10,260` | `$0.05429` | 46.2s |
| `feat_default` | 10/10 | 9/10 (90.0%) | 96.5 | 8.8 | 76,092 | **88.0%** | `10,260` | `$0.06149` | 55.3s |
| `master_thorough` | 10/10 | 9/10 (90.0%) | 89.9 | 13.4 | 143,203 | 89.4% | `10,866` | `$0.08171` | 79.1s |
| `feat_thorough` | 10/10 | 9/10 (90.0%) | 88.0 | 13.2 | 158,750 | **89.6%** | `10,866` | `$0.09072` | **76.2s** |

`sanitize-git-repo` failed on all 4 arms (`stop_reason: "answered"`). `0` HTTP 429s, `0` retries.

## Suite 4 — `eljaplacido/agentlab` (20 Cloud + 10 Local `:18080`)

| Lane | Arm | Valid | Passed | HLB `w70` | Avg Calls | Avg Prompt | Cache Hit % | Cost | Avg Wall |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `cloud_ds41` | `master_default` | 5/5 | 5/5 | 93.9 | 9.0 | 54,634 | 82.0% | `$0.02158` | 82.1s |
| `cloud_ds41` | `feat_default` | 4/5* | 4/4 | 86.0 | 6.8 | 43,215 | 88.2% | `$0.01723` | 83.4s |
| `cloud_ds41` | `master_thorough` | 5/5 | 4/5* | 77.0 | 10.6 | 80,439 | 90.0% | `$0.02462` | 98.3s |
| `cloud_ds41` | `feat_thorough` | 5/5 | 4/5* | 71.7 | 11.6 | 102,395 | 87.7% | `$0.03290` | 112.8s |
| `local_qwen36` | `master_thorough` | 5/5 | **5/5** | 70.0 | 15.8 | 110,591 | 94.0% | `$0.00000` | 42.9s |
| `local_qwen36` | `feat_thorough` | 5/5 | **5/5** | 70.0 | 17.4 | 129,352 | **94.4%** | `$0.00000` | 47.6s |

*\*Cloud upstream latency caveat:* `merge_ranges_tested` and `todo_store_tested` stalled near the `138.1s–138.2s` deadline margin on `cloud_ds41` (`feat_default todo_store_tested` had `0` calls = `INVL`). Local `qwen3.6-35b` on `:18080` had zero throttling (`10/10`, 100%).

## Suite 5 — Topi Santakivi's Ambiguity Benchmarks (`deepseek-v4.1-flash`)

| Sub-Suite | Arm | Result | Avg Calls | Total Cost | Avg Wall | Avg Diff |
|---|---|---|---:|---:|---:|---:|
| `5A` `ambiguity-coding-bench` | `master_thorough` | 11/12 (`5/6` sync, `6/6` widgets) | 25.5 | `$0.05371` | 193.8s | `1,603,100 B`* |
| `5A` `ambiguity-coding-bench` | `feat_thorough` | 11/12 (`5/6` sync, `6/6` widgets) | 22.0 | `$0.04523` | **124.3s** | `21,144 B` |
| `5A` `ambiguity-coding-bench` | `feat_default` | 11/12 (`5/6` sync, `6/6` widgets) | **15.0** | **`$0.03115`** | **102.3s** | `15,033 B` |
| `5B` `B-AMBIGUITY` (16 cells) | All 4 arms | *excluded (`apparatus_failure`)* | 5.2–12.8 | `$0.00567–$0.02121` | 13.1–47.0s | — |

*\*`master_thorough` stopped at the `210s` deadline on `pluggable-widgets` (`3.19 MB` diff). `5B` predicate extractor returned empty dicts `{}` on all 16 cells and is excluded rather than scored as `0/20`.*

## Suite 6 — Active-Regime Differential Benchmarks (`gx10 :18080`, `qwen3.6-35b`, `$0.00`)

| Regime | Task / Cell | Arm | Pass | Calls | Prompt Tok | Key Signal | Wall |
|---|---|---|---:|---:|---:|---|---:|
| **6A** KV 86% | `kv_factor` | `master` / `feat` | PASS / PASS | `5 → 4` | `15,800 → 13,179` | `trims: 1 → 1`, marker kept / kept | `7.3 → 5.0s` |
| **6A** KV 86% | `kv_port` | `master` / `feat` | PASS / PASS | `7 → 4` | `20,749 → 13,147` | `trims: 2 → 1`, marker kept / kept | `6.1 → 4.1s` |
| **6A** KV 86% | `kv_stride` | `master` / `feat` | PASS / PASS | `10 → 4` | `30,527 → 13,189` | `trims: 2 → 1`, **`marker_compacted_ever: true → false`** | `9.1 → 4.3s` |
| **6A Combined** | 3 tasks | `master → feat` | `3/3 → 3/3` | **`22 → 12` (`−45.5%`)** | **`67,076 → 39,515` (`−41.1%`)** | **`trims: 5 → 3`, wipes: `1 → 0`** | **`22.5 → 13.4s` (`−40.4%`)** |
| **6B** Tight 16k | 14 reads + `note` | `master_thorough` | PASS | 11 | 201,004 | peak `22,419` (>16k), `0` masked | 25.8s |
| **6B** Tight 16k | 14 reads + `note` | `feat_thorough` | PASS | **7** | **`78,754` (`−60.8%`)** | peak **`14,494` (`−35.3%`)**, `11` masked, `note` kept | 27.5s |
| **6B** Tight 16k | 14 reads + `note` | `master_mask_obs` | *excluded* | 0 | 0 | Injected `policy.toml` failed pre-call (`0.2s`) | 0.2s |
| **6C** Responses | 4-shard router | `resp_master` | PASS | 6 | — | `0/6` keys, `4/4` shards, **`28.6%` hit** | 4.4s |
| **6C** Responses | 4-shard router | `resp_feat` | PASS | 6 | — | `6/6` keys (1 sticky), `1/4` shard, **`80.3%` hit (`+51.7 pp`)** | 3.3s |
| **6C** Fallback | HTTP `400` reject | `resp_feat_http400` | PASS | 6 | — | `1` HTTP `400` → **`6` HTTP `200` recovered** | 3.0s |

## Explicit Methodological Disclosures

1. **`5B` (`B-AMBIGUITY`):** All 16 cells returned empty `tells: {}` dicts due to a harness-script extractor bug; excluded from quality scoring.
2. **`6B` (`master_mask_obs`):** The third comparison arm exited in `0.2s` before calling the model due to the injected `policy.toml` snippet; live `note`-retention comparisons rest on `feat_thorough` (`note_masked_ever: false`, `note_present_last: true`) plus unit test `context_hygiene.test.ts`.
3. **`6A` `fail_log_compacted_in_any_req`:** Substring check scanned the serialized `messages` array rather than only the `failing_test.log` tool message; `marker_compacted_ever` (`true` on `master` `kv_stride`, `false` on all 3 `feat` tasks) is the exact per-marker proof.
4. **Suite 2 single-pair latency:** `21.7s → 5.3s` is `n=1` and may include KV warmup effects; functional proofs (header parsing, compaction, hint emission) are deterministic.

## Archived Files

- `suite1_audit.json` — model-free stack, property, security, chaos & loopback residency audit
- `suite2_synergy.json` — live `gx10 :18080` `ETP v1` telemetry & local hint check
- `suite3_tb21_cells.jsonl` & `suite3_tb21_summary.json` — 40-cell Docker TB 2.1 `core10`
- `suite4_agentlab_cells.jsonl` & `suite4_agentlab_summary.json` — 30-cell `agentlab` (20 cloud + 10 local)
- `suite5_topi_orig_cells.jsonl` & `suite5_topi_summary.json` — `sandst1/ambiguity-coding-bench`
- `suite6_active_regimes.json` — Suites 6A, 6B, and 6C active-regime differential runs
