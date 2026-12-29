# gnomon Bench Standards (GBS) v0.3 — Community Extension Suites

Six zero-dependency, open-source benchmark suites added after the December 2026
full-depth multi-machine validation campaign. Every suite supports `--json`,
runs cleanly in CI with no third-party dependencies, and includes explicit
negative controls.

| ID | Runner | What It Measures | Hardware Required |
|---|---|---|---|
| **GBS-ENGINE** | `gbs_engine.mjs` | ETP v1 headers, prefix KV byte-invariance, `ephemeral` side-op isolation (`0%` primary eviction), authenticated `DELETE /v1/sessions/{id}` VRAM release | None (`--self-test`) or live `--url` |
| **GBS-DISTILL** | `gbs_distill.mjs` | OOD multi-language messy log extraction (file/line/sig preservation, **hallucinated-path %**, compression, median latency ms) with pluggable `--cmd` | None |
| **GBS-QUANT-FLOOR** | `gbs_quant_floor.py` | 12-case diagnostic tool-call JSON / multiline edit / anti-loop / boundary probe + local-first hybrid crossover calculator | None (`--self-test`) or local `--url --model` |
| **GBS-CONFORMAL** | `gbs_conformal.mjs` | Zero-lookahead online prefix replay comparing naive heuristic vs Wald sequential e-process (`α ≤ 0.10`) + cross-protocol `ollama → openai` wire handover | None |
| **GBS-AIRGAP-EGRESS** | `gbs_airgap_egress.mjs` | Air-gap canary (chat + sessionless `/v1/responses` → `403`, `canary_hits == 0`), forbidden pack keys, auth-before-`400`, RFC 3161 DER `1..8` leading-`0x00` nonces, `1`-char tampered LoRA rejection | None |
| **GBS-ATIF-PARITY** | `gbs_atif_parity.py` | Harbor / Hugging Face Harness Leaderboard `ATIF-v1.7` trajectory conformance (paired `tool_calls`/`observations`, token accounting, sequential `step_id`) | None (`--self-test`) or `--file <traj.json>` |

## Quick Run

```bash
cd benchmarks/kit
node gbs_engine.mjs --self-test --json
node gbs_distill.mjs --json
python3 gbs_quant_floor.py --self-test --json
node gbs_conformal.mjs --json
node gbs_airgap_egress.mjs --json
python3 gbs_atif_parity.py --self-test --json
```
