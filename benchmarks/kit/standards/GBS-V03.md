# gnomon Bench Standards (GBS) v0.3 — Community Extension Suites

Six zero-dependency, open-source benchmark suites added after the December 2026
full-depth multi-machine validation campaign. Every suite supports `--json`,
runs cleanly in CI with no third-party dependencies (Node 20+ built-ins or
Python 3.9+ stdlib only), includes explicit negative controls, and supports
both deterministic self-test mode and live component / harness audit modes.

## Unified 1-Command Runner

```bash
cd benchmarks/kit

# Model-free CI run (all 6 suites + negative controls + SHA-256 digest)
node run_gbs_v03.mjs --all
node run_gbs_v03.mjs --all --json > gbs_v03_report.json

# Live component run against a real local engine, gnomon CLI, and relay
node run_gbs_v03.mjs --live \
  --url http://127.0.0.1:18080 --model qwen3.6-35b \
  --gnomon ../../packages/gnomon-cli/gnomon.js \
  --relay-url http://127.0.0.1:8090 --token "$RELAY_DEV_KEY" \
  --json
```

## Suite Overview

| ID | Runner | What It Measures | Modes |
|---|---|---|---|
| **GBS-ENGINE** | `gbs_engine.mjs` | ETP v1 headers, wire-observed multi-turn byte-prefix invariance %, `tools` drift, `ephemeral` side-op isolation, authenticated `DELETE /v1/sessions/{id}` release | `--self-test`, `--url <url>`, `--harness-cmd '<cmd>' --upstream <url>` |
| **GBS-DISTILL** | `gbs_distill.mjs` | 18-log messy multi-language corpus (`pytest`, `unittest`, `vitest`, `tsc`, `rustc`, `go test`, `gcc`, `bash` w/ ANSI codes, decoys, truncated stacks) + bootstrap 95% CIs + **hallucinated-path %** | Built-in 18-log corpus, `--corpus <jsonl>`, `--cmd '<stdin->stdout>'` |
| **GBS-QUANT-FLOOR** | `gbs_quant_floor.py` | 12-case tool-call JSON / multiline edit / indentation / **real multi-turn anti-loop** / boundary probe + local-first hybrid crossover calculator | `--self-test`, `--url <url> --model <id> [--token <t>]`, `--calc-crossover <json>` |
| **GBS-CONFORMAL** | `gbs_conformal.mjs` | **5-fold task-clustered split-conformal calibration**, anytime-valid Wald e-process (`α ≤ 0.10`), negative controls (naive heuristic + **unshielded online bandit**), `ollama → openai` wire handover | Built-in 35-task corpus, `--trajectories <jsonl> [--alpha 0.1]` |
| **GBS-AIRGAP-EGRESS** | `gbs_airgap_egress.mjs` | Air-gap egress (`chat` + sessionless `/v1/responses` + `/v1/admin/sync-anchor` → `403`, `canary_hits == 0`), forbidden pack keys, auth-before-`400`, RFC 3161 DER `1..8` leading-`0x00` nonces, `1`-char tampered LoRA rejection | Built-in mock, live `--relay-url <url> --token <t> [--local-model <m>] [--anchor-url <url> --admin-token <t>]` |
| **GBS-ATIF-PARITY** | `gbs_atif_parity.py` | Harbor / HF Harness Leaderboard `ATIF-v1.7` trajectory conformance + **exact `gnomon-core` canonical JSON SHA-256 chain & seal verifier** | `--self-test`, `--file <traj.json>`, `--verify-audit-dir <dir>`, `--run-harness <gnomon.js> --url <url> --model <m>` |

## GBS Principles 1–12 Compliance Matrix

| # | Principle | How GBS v0.3 Complies |
|---|---|---|
| 1 | **Pre-registration** | External campaigns commit `PRE-REGISTRATION.template.md` before calling `run_gbs_v03.mjs`; runner emits canonical JSON with SHA-256 report digest. |
| 2 | **Paired designs** | `gbs_conformal.mjs` clusters splits by `task_id` (`5-fold`); `gbs_distill.mjs` accepts custom `--corpus` for paired A/B extractors; `analyze_paired.py` consumes cell CSVs. |
| 3 | **MDE stated** | Bootstrap 95% CIs are emitted on `GBS-DISTILL`; small built-in corpora are explicitly labelled diagnostic/smoke gates, not leaderboard claims. |
| 4 | **Non-inferiority margins** | Crossover calculator (`--calc-crossover`) enforces explicit `-0.10` solve-rate floor beside strict cost and wall-time improvement. |
| 5 | **pass^k beside pass@1** | Paired wave evaluations integrate with `analyze_paired.py` (never `any()`). |
| 6 | **Attempted-set denominators** | Every probe case, log item, and trajectory stays in the denominator; missing tool calls count as failures (`no_tool_call`). |
| 7 | **Open traces** | `GBS-ENGINE` proxy emits `wire_trace_sha256`; `GBS-ATIF-PARITY` validates `ATIF-v1.7` trajectories and prints `head_hash`; `run_gbs_v03.mjs` emits report `sha256`. |
| 8 | **Negative controls** | Every suite runs an explicit breach/failure control (KV eviction & drift, hallucinated file path, malformed JSON/loop/indent/non-multiline, naive heuristic + unshielded bandit, forced DER leading-zero nonces & tampered LoRA, unpaired ATIF tool call & tampered hash chain). |
| 9 | **Model × harness attribution** | Live modes record `model`, `upstream`, `mode`, and tool/wire telemetry alongside results. |
| 10 | **Reproducibility by SHA** | Deterministic seeded bootstrap (`seed=20261229`), canonical JSON SHA-256 chain verification, and suite report digest `sha256`. |
| 11 | **Outcomes from real state** | Proxy inspects wire HTTP bytes/statuses; air-gap checks actual `403`/`401`/`400` responses and canary hit counters; `--run-harness` runs `pytest -q` and cryptographically verifies the on-disk JSONL audit trail. |
| 12 | **Apparatus failures disclosed** | Exit codes, `parse_error`, `proxy_upstream_error`, and missing headers are surfaced verbatim rather than silently defaulted to passing. |

## Third-Party Harness Adapter Examples

Use `gbs_engine.mjs --harness-cmd` to measure prefix KV invariance and session hygiene on any OpenAI-compatible harness via `$GBS_ENDPOINT_URL`:

```bash
# gnomon (isolated workspace pointing at $GBS_ENDPOINT_URL)
node gbs_engine.mjs --upstream http://127.0.0.1:18080 \
  --harness-cmd 'gnomon task --yes --trust --json "List files and read README.md"' --json

# OpenCode / Codex / Claude Code / Pi (configure base URL env to $GBS_OPENAI_BASE_URL)
node gbs_engine.mjs --upstream http://127.0.0.1:18080 \
  --harness-cmd 'OPENAI_BASE_URL="$GBS_OPENAI_BASE_URL" opencode run "Explain main.py"' --json

node gbs_engine.mjs --upstream http://127.0.0.1:18080 \
  --harness-cmd 'OPENAI_BASE_URL="$GBS_OPENAI_BASE_URL" codex exec "Check test_calc.py"' --json

node gbs_engine.mjs --upstream http://127.0.0.1:18080 \
  --harness-cmd 'ANTHROPIC_BASE_URL="$GBS_ENDPOINT_URL" claude -p "Read calc.py"' --json

node gbs_engine.mjs --upstream http://127.0.0.1:18080 \
  --harness-cmd 'OPENAI_BASE_URL="$GBS_OPENAI_BASE_URL" pi -p "Read calc.py"' --json
```

## Interop with `analyze_paired.py`

When comparing two harnesses or configs across paired waves (`task,wave,arm,valid,solved,hidden_share,usd`):

```bash
python3 analyze_paired.py cells.csv --baseline control --margin 0.10 --seed 20261229 --json analysis.json
```
