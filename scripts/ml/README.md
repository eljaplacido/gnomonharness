# Gnomon ML & Augur Research Pilots (`scripts/ml/`)

Zero-dependency Python 3.10+ scripts connecting Gnomon's hash-chained audit
trails (`.gnomon-audit/*.jsonl`) and ATIF-v1.7 trajectories to GX10 (121 GiB
unified RAM) and RTX 5090 (`cuda01`) experiments via `ailab`, `agentcenter`,
and `inferencefinetuninglab`.

All exporters enforce:
- **Anti-contamination:** built-in Terminal-Bench 2.1 blocklist imported from
  `scripts/lora/export_atif_dataset.py` (override only with `--allow-eval-export`).
- **Secret redaction:** private keys, bearer tokens, AWS/API keys, and long
  credential assignments are scrubbed before writing any corpus or dataset.
- **Provenance:** manifests carry SHA-256 hashes; LoRA recipes pair with
  governed `adapter_sha256` (`docs/CONTRACTS.md §65`).

## 1. Coding-Trace `imatrix` Calibration (`build_imatrix_corpus.py`)

Builds a balanced calibration corpus covering tool-call JSON, diffs, error
traces, shell commands, and reasoning text — addressing WikiText's blind spot
on 2-bit/3-bit coding quants — plus prints exact `llama-imatrix` /
`llama-quantize` commands for GX10.

```bash
python3 scripts/ml/build_imatrix_corpus.py --self-test
python3 scripts/ml/build_imatrix_corpus.py \
  --input .gnomon-audit/ \
  --out-dir /tmp/gnomon-imatrix
```

## 2. T1 Log-Distiller SFT & Contrastive DPO Exporter (`export_log_distiller_dataset.py`)

Produces compact noisy-output → structured failure-tuple pairs (`distiller_sft.jsonl`)
for a T1 `ephemeral` side-op specialist (zero primary KV eviction), wraps
`scripts/lora/export_atif_dataset.py` for contrastive pass/fail/early-stop DPO
pairs, and emits `lora_recipe.json` with `adapter_sha256` governance snippet.

```bash
python3 scripts/ml/export_log_distiller_dataset.py --self-test
python3 scripts/ml/export_log_distiller_dataset.py \
  --input .gnomon-audit/ \
  --out-dir /tmp/gnomon-distiller
```

## 3. Phase-Conditioned Expert-Proxy Bridge (`phase_expert_proxy.py`)

Measures `x-gnomon-phase` (`explore | plan | edit | triage | verify`) dwell
times, persistence, implied EMA decay vs. Augur PR #22 (`ema_decay = 0.97`,
`22.8`-step half-life), and compares pooled vs. phase-conditioned expert
predictability on `ailab/experiments/expert_features.py` JSONL router traces.

```bash
python3 scripts/ml/phase_expert_proxy.py --self-test
python3 scripts/ml/phase_expert_proxy.py \
  --audit .gnomon-audit/ \
  --expert-trace ~/Desktop/ailab/experiments/data/expert_trace.jsonl \
  --report /tmp/phase_expert_report.json
```
