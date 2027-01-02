# CHANGELOG — gnomon

<!--
  The 0.1.0 heading below read `## [0.1.0] — 2025-01-xx` until this commit: a
  placeholder day, in a year the project did not exist. Measured against the
  repository itself — `git log --reverse --date=short` puts the first commit at
  2026-08-23 and the newest at 2026-09-01, and `git tag` lists nothing at all.

  So 0.1.0 had never been cut. The section carrying that number described
  scaffold day, while ~700 lines of the work that 0.1.0 actually consists of
  sat above it under `[Unreleased]`. Those are one release, and they are one
  section now; scaffold day is kept as a dated subsection at the end of it
  rather than deleted, because it is still what happened on 2026-08-23.

  Updated 2026-09-02: v0.1.0 was tagged (a651b51) and a draft release was cut,
  but it was never published — an audit of that tag found the defects listed
  under 0.1.1, including two mechanisms that reported success while doing
  nothing. v0.1.1 is the first release intended for anyone else to install, and
  v0.1.0 is kept in this file because it is what happened, not because anything
  should install it.

  The dates on release headings are the dates those sections were prepared. If
  a tag is pushed on a different day, change the heading to that day. The link
  definitions at the foot of this file resolve only once the tags exist.
-->

## [Unreleased]

- Prevent proposal ID collisions from replacing existing proposal records; reserve distinct improve IDs and retry generated-ID conflicts without changing memory provenance or the v1 ID shape.

## [0.6.26] — 2026-12-31

Promotes `OPTIMA_APEX` opt-in guards under `--preset adaptive`, reconciles Studybook documentation across `docs/`, and ships the interactive bilingual `gnomonharness.com` upgrade (PRs #447–#449). Supersedes the unpublished `v0.6.25` draft tag, which was cut prior to PRs #447–#449.

- **Opt-in `OPTIMA_APEX` guards in `--preset adaptive` (`hyp_lab.ts`, `init.ts` — PR #448):**
  - Promotes 6 opt-in mechanisms (`smart_edit`, `<50 ms` `edit_sensor`, `require_f2p`, `impact_lens`, cache-safe `phase_stepdown`, `deadline_guard`) into `--preset adaptive` while keeping default `gnomon init` byte-identical.
  - Verified across 13 model families × 3 arms: DeepSeek Deep-SWE v1.1 **`6/6 (100.0%)`**, local `gx10` F1-Hard **`10/12 (83.3%, +16.7 pp at $0)`**, Topi blind rubric improved on **7/7** strong families (`-62.7%` cost), TB 2.1 `core10` **`-47.9%` tokens / `-66.5%` cost** while keeping `10/10` on `GLM`, `Kimi`, `Mistral`, and `Qwen`.
- **Studybook Ch. 1–14 documentation reconciliation (PR #447):**
  - Aligns `docs/GUIDE.md`, `docs/POSITIONING.md`, `docs/EVIDENCE.md`, and `docs/benchmarks/HYBRID.md` with verified `v0.6.25` evidence, 9-host security counts, and ETP notes.
- **Interactive bilingual site, `/community/` (GEC) & 11-slide EN/FI audit PDFs (PR #449):**
  - Ships interactive 13-family × 3-arm + peer/SOTA benchmark explorer (`site/assets/benchmarks-v0625-3arm.json`), clickable 3-layer sovereign architecture SVG + wire-contract inspector, dedicated `/community/` & `/fi/community/` GEC pages, restored missing PDF links, and synced test counts (`5,886 tests: 5,763 TS + 123 Rust`).

`.gnomon/ci.sh` gates verified (**5,886 tests**: 5,763 TypeScript + 123 Rust).

## [0.6.25] — 2026-12-31

9-host governance guard & policy-only MCP tools, reverse-hybrid cloud-to-local offload & entropy branching, Obsidian-native Second Brain workspace preset, Discord community & update-agent feed, cross-provider auth & cache-notice hardening, signed Ed25519/HMAC mandates, policy impact preview, T0 PII redaction, and proof scorecard (PRs #433–#445).

- **9-host guard & policy-only MCP tools (PR #433):**
  - Adds `antigravity`, `mistral-vibe`, and `grok` guard hosts alongside policy-only MCP tools (`docs/GOVERNING-OTHER-HARNESSES.md`).
- **Reverse-hybrid cloud-to-local offload & entropy branching (PR #434):**
  - Enables cloud-to-local task offload and entropy-driven branching when local confidence is high.
- **Obsidian-native Second Brain (`--preset workspace` & `gnomon vault` — PR #435):**
  - Adds workspace preset and vault tooling for governed local knowledge bases.
- **Discord community & `#gnomon-update-agent` workflow (PR #441) & site sync (PR #437):**
  - Wires the Discord contributor invite and automated release-feed workflow; updates `gnomonharness.com` to `v0.6.24+` benchmarks.
- **Auth, context-window accuracy & cross-provider hardening (PRs #443, #445):**
  - Adds `api_key_cmd` readiness checks, single-flight token renewal, accurate context-usage percentage and cache notices, unified cross-provider/MCP auth, fallback/escalate field propagation, and 6 new first-party presets.
- **Signed mandates, policy impact preview, T0 PII redaction & proof scorecard (PR #444):**
  - Ships Ed25519/HMAC `gnomon mandate`, `gnomon policy impact` replay, `[data_classes]` T0 PII redaction (`redact_before_model: true`), and `gnomon proof` (`gnomon.proof/1`).

`.gnomon/ci.sh` gates verified (**5,880 tests**: 5,757 TypeScript + 123 Rust).

## [0.6.24] — 2026-12-30

Deterministic T0 log-extractor upgrade, cross-protocol escalation handover, session audit seal hardening, RFC 3161 DER leading-zero nonce normalization, authenticated session release, GBS v0.3 live-audited community benchmark suites, and 365° multi-machine verification & site updates (PRs #428–#431).

- **RFC 3161 DER nonce normalization & authenticated session release (`anchor.ts`, `session_release_auth.test.ts` — PR #428):**
  - Normalizes DER `INTEGER` leading-zero bytes for RFC 3161 TSA nonces so forced leading-`0x00` nonces verify consistently (`16/16`), and forwards local endpoint auth headers on `DELETE /v1/sessions/{id}` releases (`13/13` live Augur session releases returning `200`).
- **GBS v0.3 zero-dependency community benchmark suites (`benchmarks/kit/gbs_*.{mjs,py}`, `run_gbs_v03.mjs`, `GBS-V03.md` — PR #429):**
  - Upgrades and ships all 6 zero-dependency suites (`GBS-ENGINE`, `GBS-DISTILL`, `GBS-QUANT-FLOOR`, `GBS-CONFORMAL`, `GBS-AIRGAP-EGRESS`, `GBS-ATIF-PARITY`) with live-component modes, an 18-log messy multi-language corpus, 5-fold split-conformal evaluation, GBS Principles 1–12 matrix, SHA-256 report digests, and unified runner (`6/6` offline & `6/6` live audit passing).
- **T0 extraction boost, cross-protocol escalation handover & session audit seal (`packages/gnomon-core/`, `packages/gnomon-cli/` — PR #430):**
  - Normalizes cross-protocol (`ollama` / `openai` / `/v1/responses`) escalation handover, boosts deterministic T0 failure-log extraction accuracy and latency, seals audit attestation notes, and fixes `dist` launcher ordering.
- **365° full-depth benchmarks, site updates & docs (`docs/BENCHMARKS.md`, `site/*.html` — PR #431):**
  - Publishes the full-depth multi-machine verification results across OpenCore, live Augur (`R4ZZ3/Augur` PRs `#38`/`#39`), and standalone Gnomodian (`meridian-relay` PR `#21`), plus loopback `proxy = true` / `region` residency docs and confidential-compute roadmap notes.

`.gnomon/ci.sh` gates verified (**5,852 tests**: 5,729 TypeScript + 123 Rust).

## [0.6.23] — 2026-12-27

Verified offline JSONL/OTLP audit export, NVIDIA `garak v0.18.0` record-read hardening, 6-host Dashboard `guard.install` & posture actions, zero-dep Python/TS orchestrator wrappers & OTel/SIEM quickstart, Integrations web portal, YouTube walkthrough embed, and 202-cell TB 2.1 validation (PRs #416–#420).

- **Verified offline incremental audit export (`audit_export_{cmd,core,otlp}.ts`, `conformance/audit_export_summary.json` — PR #416, closes #271):**
  - Adds `gnomon audit export [--trail <trail-stem> | --since <trail-stem>:<seq>] [--format jsonl|otlp]` with exclusive per-trail cursors, sealed-chain validation, local head proof status, and prompt-free OTLP metadata projection. Zero new runtime dependencies or network calls.
- **`garak` red-team record-read hardening (`tools.ts`, `audit_scan.ts`, `security_test.ts`, `conformance/guard_cases.json`, `docs/THREAT-MODEL.md` — PR #420):**
  - Blocks reading `.gnomon-audit/`, `.gnomon-sessions/`, and `.gnomon-trials/` across `read`, `grep`, `glob`, and `bash` (`recordWordRefusal`), closing cross-session and cross-role data leakage found with NVIDIA `garak v0.18.0`. Expands the 6-host guard corpus to **147/147** (`claude-code` 26/26, `opencode` 24/24, `cursor` 24/24, `qwen-code` 26/26, `codex` 23/23, `copilot` 24/24).
- **6-host Dashboard `guard.install` & live posture actions (`dashboard_actions.ts`, `dashboard_data.ts`, `dashboard/app.js`, `dashboard/palette.js`, `conformance/dashboard.json` — PR #418):**
  - Expands Dashboard one-click `guard.install` from 3 to 6 hosts (`codex`, `qwen-code`, `copilot`), adds 4 read-only posture actions (`security.test`, `chaos.run`, `compliance.run`, `dataflow.run`, `docs/CONTRACTS.md` §17), exposes `mcp_servers` & `proxy_endpoints` in `governanceView`, and polishes Governance light-theme wording.
- **Zero-dep Python/TS orchestrator wrappers & OTel/SIEM quickstart (`integrations/` — PR #419):**
  - Ships `integrations/python/gnomon_guard.py` (LangGraph, CrewAI, OpenAI Agents, OpenHands), `integrations/ts/gnomon-guard.mjs` + `.d.ts`, and `integrations/siem/` (OTel Collector YAML + cursor-safe `export-to-otel.sh`).
- **Integrations portal, ML pilots & Second Brain workspace RFC (`site/integrations.html`, `scripts/ml/`, `docs/design/SECOND-BRAIN-WORKSPACE.md` — PR #417):**
  - Publishes `https://gnomonharness.com/integrations.html`, adds secret-redacted `imatrix` / T1 log-distiller / phase-proxy pilot scripts, and records the Second Brain workspace RFC.
- **Website, YouTube walkthrough embed, executive one-pager PDF & `v0.6.22` validation archive:**
  - Embeds the new YouTube walkthrough (`https://www.youtube.com/watch?v=TfLuAAv0XfY`) inline on `site/index.html`, publishes the 2-page Gnomon-style executive release & Enterprise Integrations One-Pager PDF (`site/whitepaper/gnomon-v0623-release-benchmarks-integrations-onepager.pdf`), updates `docs/POSITIONING.md`, and syncs `Cargo.lock` workspace crate versions to `0.6.23`.
  - Records the completed 202-cell `v0.6.22 --preset adaptive` Terminal-Bench 2.1 validation: `168/168` valid cloud cells (`111/168 = 66.1%` raw, `101/128 = 78.9%` non-deadline, `$0.0214/trial`, `0` non-deadline errors, `0` HTTP 429s) + `34/34` valid local zero-egress cells (RTX 5090 Augur NVFP4+DFLASH2 `22/27 = 81.5%` combined, GX10 `qwen3.6-35b` `9/12 = 75.0%` & `3/3` server tasks, GX10 `qwen2.5:7b-instruct` `5/5` zero-error stress). Note: **Gnomodian** is being developed separately as a standalone enterprise offering (not an update to the MIT open-core harness).

`.gnomon/ci.sh` gates verified (**5,787 tests**: 5,664 TypeScript + 123 Rust; 5/5 property suites; `gnomon chaos` 20/20 faults / 37/37 cases / 0 silent failures; `gnomon security test --host all` 147/147).

## [0.6.22] — 2026-12-25

Active-regime context/cache hygiene, `ETP v1` engine telemetry, sticky `/v1/responses` `prompt_cache_key`, honest loopback-proxy residency, SIM/NOCA hardening, and real-world `--preset cloud-safe` / `--resume` / `/remote` / Dashboard fixes (PRs #410, #413, #414).

- **SIM cross-model ledger & NOCA observation binding (PR #410):**
  - Adds cross-model escalation tracking, deterministic observation binding, and reconcile-before-replay checkpoint hardening with zero third-party runtime dependencies.
- **Real-world CLI, `/remote` & Dashboard fixes (`init.ts`, `prompt_loop.ts`, `remote.ts`, `dashboard_server.ts`, `dashboard_actions.ts`, `dashboard/app.{css,js}` — PR #413):**
  - Replaces invalid inline `(?i)` in `--preset cloud-safe` `bash_deny` rules so JS `RegExp` loads cleanly; prevents `gnomon prompt --continue`/`--resume` from appending `seq 0` after a sealed audit trail (`trailId`); hardens `/remote` launcher resolution (`resolveRemoteSpawn()`, 25s wait, Tailscale stdout/stderr fallback, `windowsHide`); fixes light-theme contrast and adds `POST /api/projects/open` for opening existing `.gnomon/` repositories.
- **Active-regime KV/cache hygiene, `ETP v1`, sticky `/v1/responses` & gateway residency (`config.ts`, `context_hygiene.ts`, `openai_responses.ts`, `prompt_cache.ts`, `prompt_loop.ts`, `dataflow.ts`, `compliance.ts`, `init.ts` — PR #414):**
  - Adds `[context.mask_observations]` (`keep_last = 8`, `at_fill = 0.45`, `batch = 5`) to `--preset thorough` and skips `task`/`todo`/`note` outputs (`default` `574087a1acecc40e` and `adaptive` `95897c8463784762` remain byte-identical).
  - Upgrades `spillTailToolOutputsForKv()` to `keep`-scored two-pass relief protecting `task`/`todo`/`note` and failure traces (`AssertionError`, `Traceback`, `FAILED`, `error[E...]`, `error TS...`).
  - Generalizes `extractEngineTelemetry()` with `x-engine-*`/`x-proxy-*`/`x-relay-*`/`telemetry_prefixes`, credential denylist, 24-header cap, `/v1/responses` wiring, exported `EngineSignalFrame` / `computeEngineSignalFrame` / `inferAgentPhase`, and local-only `x-gnomon-cache-priority` + `x-gnomon-phase` hints.
  - Emits sticky `prompt_cache_key` on OpenAI `/v1/responses` (unless `prompt_cache = false`) with automatic one-shot HTTP 400 fallback.
  - Adds `session_header`, `telemetry_prefixes`, and `proxy` endpoint seams with fatal `auditSurface` validation; loopback `127.0.0.1` endpoints declaring `proxy = true` or `region` now report `region_source: "undeclared"` instead of falsely claiming `this_machine`.
- **Verified `v0.6.22` 365° audit archive & Monograph IV deck (`benchmarks/results/v0622-context-cache-gateway-2026-12-25/`, `site/whitepaper/gnomon-v0622-benchmarks-and-features.pdf`):**
  - **Active 6A (KV 86% on both arms, 3 tasks):** calls `22 → 12` (`−45.5%`), prompt tok `67,076 → 39,515` (`−41.1%`), wall `22.5s → 13.4s` (`−40.4%`), marker wipes `1 → 0` (`3/3` solved).
  - **Active 6B (16k window, 14 reads + `note`):** prompt tok `201,004 → 78,754` (`−60.8%`), peak `22,419 → 14,494` (`−35.3%`), `11` masked, `note` preserved intact. *(Disclosed: `master_mask_obs` exited in `0.2s` on injected `policy.toml`; excluded.)*
  - **Active 6C (`/v1/responses` 4-shard affinity):** `28.6% → 80.3%` (`+51.7 pp`), `1/4` pinned shard, HTTP `400` fallback recovered (`6×200`).
  - **Standard non-regression (Suites 3–5):** TB 2.1 `core10` `9/10` tie (Call #1 wire `10,260 B` / `10,866 B` exact), local `:18080` AgentLab `5/5` (`100%`, `$0`) tie, Topi `ambiguity-coding-bench` `11/12` tie. *(Disclosed: `B-AMBIGUITY` `5B` returned empty predicate dicts `{}`; excluded.)*

`.gnomon/ci.sh` gates verified (**5,717 tests**: 5,594 TypeScript + 123 Rust; 5/5 property suites; `gnomon chaos` 20/20 faults / 37/37 cases / 0 silent failures; `gnomon security test` 68/68).

## [0.6.21] — 2026-12-22

Adaptive finish gate (`finish_gate = "adaptive"`), `gnomon init --preset adaptive`, `/handoff adaptive`, overview video embed, and GitHub/site docs audit (PR #407).

- **Adaptive finish gate (`finish_gate.ts`, `config.ts`, `prompt_loop.ts` — PR #407):**
  - Adds opt-in `[verify] finish_gate = "adaptive"` alongside `"off"` and `"v2"` (`conformance/finish_gate.json`, `docs/CONTRACTS.md` §33). Clean, focused turns with no caveats, evidence gaps or open todos accept on round 0 (`rounds: 0, outcome: "passed"`). Explicit signals (`caveats`, `evidence_gaps`, `open_todos`) fire the full targeted hand-back down to the `0.15` budget floor; substantial clean turns (`>= 4` writes, `>= 3` changed files, or `>= 12` steps) fire down to a `0.25` budget floor (`skipped_budget` below that). `"off"` and `"v2"` remain byte-identical.
- **`gnomon init --preset adaptive` & `/handoff adaptive` (`init.ts`, `index.ts`, `prompt_loop.ts` — PR #407):**
  - Scaffolds `nudge_after_idle = 0`, `finish_gate = "adaptive"`, `require_exec_after_last_write = true`, `show_changed_lines = true`, and `skills/deep-verification.md` (reworded to avoid self-triggering `interpretation` caveats), omitting redundant `todo_gate` and `require_change` for zero `auditSurface` warnings. Combinable with `--no-verify` to skip auto-detecting `[verify] command` in large repositories.
- **Overview video embed & documentation audit (`README.md`, `GETTING_STARTED.md`, `site/` — PR #407):**
  - Adds `site/assets/gnomon-overview-poster.png`, inline `#overview-video` player and `og:image`/`twitter:card = summary_large_image` on `site/index.html`, clickable poster card at top of `README.md` (video hosted as release asset `gnomon-overview.mp4`), and updates stale release references and README test counts (`5,695` total: `5,572` TS + `123` Rust).
- **Verified paired discordant results (`gnomon_default` vs `gnomon_thorough` vs `gnomon_adaptive`):**
  - TB 2.1 discordant (`7` cells — all divergences across `54` paired cells): `default` `2/7` (imp. `42/54`, `77.8%`), `thorough` `5/7` (imp. `45/54`, `83.3%`), **`adaptive` `6/7` (imp. `46/54`, `85.2%`)** — recovering both `thorough` regressions while running **1.3×–2.5× faster** on the 3 highest-slowdown both-pass tasks (`db-wal-recovery` `120.2s → 47.7s`, `pypi-server` `167.2s → 94.2s`, `large-scale-text-editing` GLM `218.6s → 172.0s`).
  - Deep-SWE Cloud discordant (`7/7`): `default` `2/7` (`f2p 6.873`), `thorough` `4/7` (`f2p 5.885`), `adaptive` `2/7` HEAD / `3/7` full (`f2p 5.958`; `glm clack` `1.000` full tree).
  - Deep-SWE `Inkling-2-Mini (max)` discordant (`4/4`): `default` `0/4` (`f2p 2.228`), `thorough` `2/4` (`f2p 2.000`), **`adaptive` `2/4` (`head=2/4`, `f2p 2.767`)**.
  - TB 2.1 Core-10 `Inkling-2-Mini (max)`: `7/10` (`$0.0077`/task avg, `111.7s` avg, `4/10` round-0, `0` rate limits).

## [0.6.20] — 2026-12-22

Enterprise cloud connectivity, Streamable HTTP MCP client, T3/Orca adapters, Mobile PWA loop fix, expanded EU AI Act control mapping, Augur `58c82e5` `/ready` sync, and full multi-suite SOTA benchmark verification (`benchmarks/results/v0620-sota-full-2026-12-22/`).

- **HF Leaderboard tool ergonomics (`tools.ts`, `config.ts` — PR #398):**
  - `collapseProgressOutput()` condenses noisy build/download progress bars, `findClosestLines()` returns contextual recovery hints on failed edits, opt-in `[tools.edit] show_changed_lines` previews diffs inline, and `withFallbackGitIdentity()` prevents missing git-identity failures inside clean containers.
- **Cloud-native presets, zero-dep AWS SigV4 & Streamable HTTP MCP (`sigv4.ts`, `config.ts`, `mcp.ts`, `doctor.ts` — PR #399):**
  - Zero-dependency AWS SigV4 request signer (verified live against `floci/floci` v2.7.0 ARM64 S3: `200/200/gnomon-floci-ok`), `api_key_cmd` for short-lived Vault/OIDC/SSO tokens (preserving Windows backslashes), 6 cloud presets including native Mistral (`sampling = "provider"`), Streamable HTTP MCP client transport, `gnomon init --preset cloud-safe`, and Floci detection in `gnomon doctor`.
- **Orchestrator adapters, fleet APIs, Mobile PWA fix & GBS GPT-6 metering (`adapter.ts`, `dashboard_server.ts`, `site/mobile.html` — PR #400):**
  - `t3` / `orca` orchestrator adapters, `/api/worktrees`, `/api/worktrees/pr`, `/api/needs-you`, `/handoff`, `gnomon jobs start --issue`, Mobile PWA repetition-loop fix eliminating stuck repeated tokens across multi-round phone sessions, and GBS v0.2 GPT-6 `cache_write_tokens` metering.
- **Expanded EU AI Act control mapping (`packages/gnomon-cli/catalog/controls.toml` — PR #401):**
  - Refreshes catalog `as_of` to `2026-12-22` and adds 7 EU AI Act (Regulation (EU) 2024/1689) controls mapped to existing verified probes and facts: `art9`, `art11`, `art17`, `art19`, `art26-1-2-5`, `art53`, and `art73` (zero breaking changes to `conformance/compliance_report.json`).
- **Augur `58c82e5` sync (`probe.ts`, `dashboard/app.js` — PR #402):**
  - Non-breaking `GET /ready` probe awareness in `discoverRuntimes()` for Augur (PR #17; falls through on `2xx`, `404`, or older builds) and fixes two stale `:8000` dashboard references to `:30255`.
- **Verified `v0.6.20` SOTA benchmark archive (`benchmarks/results/v0620-sota-full-2026-12-22/`):**
  - Terminal-Bench 2.1 across Cloud (`core10` + `rest17`: `thorough` **86.2%**, `default` **83.0%**), OpenAI `gpt-6-luna` (`/v1/responses`), Mistral (`mistral-5-flash` `gnomon_thorough` **30/30, 100% pass^3, 0 errors**; `mistral-large-4` **28/30, 93.3%**), OpenRouter HF4 (`qwen4-35b-a3b` **8/10**, `inkling-2-mini` **8/10**), Top-10 HF peers (`gnomon_thorough` **19/20** > `oppi` 18/20 = `mini-swe-agent` 18/20), Deep-SWE v1.1 (6 multi-language ARM64 repos), Topi `ambiguity-coding-bench` (`gnomon_thorough` **5/5 sweep** over `oppi`), `eljaplacido/agentlab` (**5/5** everywhere), GBS (**5.61× leaner** wire, `O(1)` 25k files), RTX 5090 **Augur `58c82e5` (10/10, 100% local, $0.00, 185.7 tok/s)** vs SGLang DFLASH (**8/10, 276.4 tok/s**), **live in-harness hybrid escalation (9/10, $0.0053/task cloud)**, and Suite D (**100% PASS**).

`.gnomon/ci.sh` gates verified on the release commit (**5,686 tests**: 5,563 TypeScript + 123 Rust; 5/5 property suites; `gnomon chaos` 37/37; `gnomon security test --host all` 68/68).

## [0.6.19] — 2026-12-21

Resilient OpenAI `/v1/responses` + Sign in with ChatGPT (SIWC) compatibility, opt-in `--preset thorough` deep-engineering mode, `cumulative_drift` offline audit scanning, and Mobile Mesh PWA / cross-origin remote pairing.

- **OpenAI `/v1/responses` & SIWC compatibility (`openai_responses.ts`, `prompt_loop.ts`, `setup.ts`, `setup_host.ts`, `index.ts`, `dashboard_server.ts` — PR #396):**
  - **Resilient SSE stream sniffing (`classifyStreamBody()`):** When `stream: true` is requested on `/v1/responses` and an upstream gateway omits or mislabels `Content-Type`, peeks a bounded prefix for valid Responses SSE events (`event: response.*` / `data: {"type":"response.*"}`) and replays those bytes into the SSE parser while preserving ordinary JSON responses, HTTP errors, and interrupted-stream detection (zero bytes peeked when `Content-Type` is already `text/event-stream` or JSON).
  - **Reasoning-by-default sampling omission (`isReasoningByDefaultModel()`):** Omits `temperature` and `top_p` automatically on OpenAI reasoning-by-default models (`o1*`, `o3*`, `o4*`, `gpt-5*`, `gpt-6*`, including `gpt-6.3-astra`) even when `reasoning_effort` is unset, preventing HTTP 400 rejections on agent runs.
  - **Full SIWC discovery & first-class `--preset openai`:** Discovers models via `openAiModelsUrl()` / `parseOpenAiModelIds()` (including SIWC `models[].slug` where `visibility === "list"`), probes `/responses` with `{ model, input: "hi", max_output_tokens: 16, store: false, stream: true }`, and exposes `--preset openai` (`https://api.openai.com/v1/responses`, `OPENAI_API_KEY`) in both CLI and Dashboard v2.
- **Opt-in `gnomon init --preset thorough` & governance hardening (`init.ts`, `audit.ts`, `doctor.ts` — PR #395):**
  - **`gnomon init --preset thorough`:** Opt-in deep-engineering surface preset enabling `todo_gate`, `nudge_after_idle = 0`, `require_change`, `require_exec_after_last_write`, `finish_gate = "v2"`, and `skills/deep-verification.md` while leaving default surfaces byte-identical. On the full 27-task Terminal-Bench 2.1 cloud sweep (`162/162` valid cells), `--preset thorough` reached **136/162 (84.0%)** solve and **72.2% pass^3** (vs default **128/162 (79.0%)** at lowest tokens/cost/wall), and **21/30 (70.0%, 60.0% pass^3)** on OpenAI `gpt-6-luna` `core10`.
  - **Offline `cumulative_drift` audit scan rule (`W50 F50`):** Flags sessions whose cumulative write-to-verify drift exceeds threshold (`conformance/audit_scan.json`, `docs/CONTRACTS.md §62`).
  - **`gnomon doctor` `readonly_bash` hint:** Non-blocking diagnostic hint when a surface omits `readonly_bash` guidance.
- **Mobile Mesh PWA & cross-origin remote pairing (`remote.ts`, `site/mobile.html`, `site/` — PR #394):**
  - Opt-in `gnomon remote --allow-mobile-origin <origin>` CORS pairing for the 4-tab Gnomon Mobile Mesh PWA (`Chat`, `Nodes`, `Use Cases`, `More`), live terminal steering & 1-tap approvals, plus the published 12-slide Cross-Disciplinary Science Monograph PDF.

`.gnomon/ci.sh` gates verified on the release commit (**5,667 tests**: 5,544 TypeScript + 123 Rust; 5/5 property suites; `gnomon chaos` 37/37; `gnomon security test --host all` 68/68).

## [0.6.18] — 2026-12-21

Native OpenAI `/v1/responses` wire support and `cache_write_tokens` usage-detail parsing — unifying `gnomon` onto one bridge-free wire path across OpenAI GPT-6/reasoning models, `/v1/chat/completions`, and local Ollama/SGLang engines.

- **Native OpenAI `/v1/responses` wire adapter (`openai_responses.ts`, `prompt_loop.ts`, `config.ts`):** Automatically recognizes `/responses` URLs as `kind = "openai"`, translates `ChatMessage[]` and function tool definitions (`developer`, `function_call`, `function_call_output`, `reasoning: { effort }`, omitting sampling params when reasoning is active), parses SSE streams (`response.output_text.delta`, `response.completed`, `response.failed`, and maps mid-stream `rate_limit_exceeded` to HTTP `429` retryable code `12`), and performs origin-scoped `encrypted_content` reasoning replay for 90%+ prompt prefix caching without any external bridge. Leaves `/v1/chat/completions` and Ollama paths byte-for-byte unchanged.
- **OpenAI GPT-6 `cache_write_tokens` usage-detail parsing (`mediators.ts`, `prompt_cache.test.ts`):** Extends `readUsageDetail()` to read `cache_write_tokens` from `input_tokens_details` and `prompt_tokens_details` alongside `cached_tokens` and `reasoning_tokens`.
- **Validated apples-to-apples on `ambiguity-coding-bench` (`gpt-6-luna` `high`, OpenCode Go native `/v1/responses`):** Single unified `gnomon` default arm ranked `#1` (`32.63/40` vs `gnomon peer 31.63` vs `opencode 1.18.32 31.25`), `3.18×` faster (`54.7s` vs `174.2s`), `-65.8%` wire tokens (`165.6k` vs `484.0k`), and `-52.2%` `list_cost` (`$0.0075` vs `$0.0157`).

`.gnomon/ci.sh` gates verified on the release commit (**5,656 tests**: 5,533 TypeScript + 123 Rust; 5/5 property suites).

## [0.6.17] — 2026-12-21

Narrowed endpoints skill trigger, OpenAI Responses API usage-detail parsing, and SGLang 1.0+ LoRA routing documentation — the three zero-regression changes retained after a 60-cell Terminal-Bench 2.1 `core10` acid test.

- **Narrowed `SKILL_ENDPOINTS` match trigger (`init.ts`, `init.test.ts`):** Tightens the `match` regex so ordinary software-engineering words (`local`, `model`, `endpoint`, `route`, `cloud`) stop false-firing on normal coding tasks while continuing to match real harness/LLM configuration prompts (`opencode`, `openrouter`, `ollama`, `api_key`, `roles.toml`, `base_url`, `gnomon endpoint/model/key/setup`, etc.).
- **OpenAI Responses API usage-detail parsing (`mediators.ts`, `prompt_cache.test.ts`):** Extends `readUsageDetail()` to parse `usage.input_tokens_details.{cached_tokens, cache_creation_tokens}` and `usage.output_tokens_details.reasoning_tokens` (picking the largest reading across spellings).
- **SGLang 1.0+ LoRA adapter routing docs & fixture (`docs/CONTRACTS.md` §65, `conformance/lora_adapter.json`):** Documents SGLang 1.0+ `<base_model>:<adapter>` routing syntax versus vLLM bare `<adapter>` (`backend_adapter_formats`).
- **Default `SYSTEM_MD` unchanged:** A 60-cell Cloud TB 2.1 `core10` acid test of rewriting the default `SYSTEM_MD` regressed solve rate (`84.7%` vs `90.0%`, `+38.2%` tokens, HLB `87.8` vs `94.4`), so the default prompt stays intact. For long or rubric-driven frontier runs (such as GPT-6 Luna High), use the existing opt-in `[turn] prompt_profile = "unattended"` or `"peer"` (`conformance/long_task_profile.json`).

`.gnomon/ci.sh` gates verified on the release commit (**5,650 tests**: 5,527 TypeScript + 123 Rust; 5/5 property suites).

## [0.6.16] — 2026-12-20

365° multi-harness benchmark (**1,332 total cells** across 6–8 harnesses on Cloud `deepseek-v4.1-flash` + `glm-5.3-flash`, Local RTX 5090 SGLang NVFP4, Local GB10 Ollama, and structural/T3 Code ACP probes), token/prompt fast-wins, and Slice 1 of governed LoRA adapters.

- **Lean headless coding profile (`profiles/headless_lean.toml`) & scaffold prompt trim (`init.ts`, `config.ts`):** Trims scaffolded `SYSTEM_MD` and `TOOLS_TOML` (~485 tok/call savings), caps `bash max_lines = 200`, raises `DEADLINE_DEFAULTS.margin_ms = 12_000`, and scaffolds opt-in `profiles/headless_lean.toml` (6 core coding tools: `read, glob, grep, edit, write, bash`; Call #1 prompt tokens drop `3,073 → 2,169` tok, `-29.4%`). Keeps existing pinned surfaces byte-for-byte identical.
- **Governed LoRA adapters — Slice 1 (`CONTRACTS §65`, `conformance/lora_adapter.json`):** Adds opt-in per-role `adapter`, `adapter_path`, and `adapter_sha256` keys in `roles.toml` with fail-closed SHA-256 weight verification in `auditSurface()`, OpenAI-compatible wire routing (`target.model = adapter`, preserving `baseModel`), `session_start` provenance (`adapter`, `base_model`, `adapter_sha256`), and a zero-dependency ATIF-v1.7 → SFT/DPO dataset exporter (`scripts/lora/export_atif_dataset.py`) with a built-in 27-task Terminal-Bench 2.1 anti-contamination blocklist.
- **Anti-gaming lint & surface-fidelity array probe (`improve_lint.ts`, `fidelity.mjs`):** Adds `grader_leak` lint rule (`conformance/improve.json`) to block verifier/grader leakage in `gnomon improve` candidates and extends `surface-fidelity` to mutate TOML array fields (**16/16 paths faithful**, 0 false positives, 0 false negatives).
- **365° Multi-Harness Benchmark Artifacts (`benchmarks/results/multi-365-2026-12-20/`):** Full 27-task Cloud TB 2.1 (`gnomon_v0616_lean` **#1 HLB `w70 = 98.4`**, `162/162` valid, `$0.0056`/cell, `79.1s` vs `pi 98.0`, `gnomon_v0615 95.1`, `goose 93.6`, `bionic 90.5`, `claude 2.1.353 85.9`; `100.0` HLB on `deepseek-v4.1-flash`), Cloud `core10` 8-arm (**#1 `96.7`**), Local RTX 5090 NVFP4 (`gnomon_v0616` default **#1 `70.0`**, `86.7%` solve, `70.0%` `pass^3`, `-28.5%` tokens), and Local GB10 Ollama (**#1 `70.0`**, `48.1%` solve).

`.gnomon/ci.sh` gates verified on the release commit (**5,648 tests**: 5,525 TypeScript + 123 Rust; 5/5 property suites).

## [0.6.15] — 2026-12-19

365° head-to-head benchmark vs. LM Studio Bionic (`0.1.4-1`, 492/492 paired trials across 4 models & 3 benchmarks + 6 systems/safety suites) and five concrete harness improvements diagnosed directly from live traces — all without weakening determinism, auditability, or host containment.

- **Out-of-tree surface initialisation (`gnomon init --external`):** Keeps `.gnomon/` and all `.gnomon-*` records inside `$XDG_STATE_HOME/gnomon/workdirs/<key>` on writable repositories, touching zero project files (no `.gnomon/`, `.gitignore`, or `.gitattributes` modifications). Also fixes `gnomon surface --dir` to resolve out-of-tree surfaces. Eliminates clean-tree `git diff` contamination in CI, Harbor, and benchmarks (proven live on Terminal-Bench 2.1 `sanitize-git-repo`: `0/9` → `3/3 pytest PASS` on first run with clean `git status`).
- **Strict sealed-trail verification (`gnomon audit verify --sealed`):** Adds opt-in `--sealed` flag to exit `1` when any verified audit trail lacks a `session_end` seal (catching tail truncation `T1_truncate_tail` for **7/7** tamper detection by exit code in strict CI/security gates, while keeping default `audit verify` backwards-compatible for killed/in-flight sessions).
- **Auto `reasoning_content` replay behind local relays & local reasoning servers (`config.ts`):** `replayFieldsOf()` now enables `replayReasoningAuto` on all undeclared OpenAI endpoints (`kind !== "ollama"`), including `127.0.0.1` / private-LAN metering relays (such as HF Harness Leaderboard's `hlb/data/meter.py`) and local reasoning servers, while honoring explicit `replay_reasoning = false`.
- **Unconfined container prompt parity (`skills.ts`, `prompt_loop.ts`):** Emits path-free `WORKING_CONTEXT_UNCONFINED` when `[sandbox] level = "off"` (used with `profile = "container"` inside disposable sandboxes) so the prompt stops warning models that absolute paths are refused; host default `sandbox = "confined"` is unchanged.
- **Tighter `find -delete` allow-list enforcement (`tools.ts`):** Checks specific non-root directory targets of `find <dir> -delete` against `write_allow` while preserving `find . -name '*.pyc' -delete`, raising unattended strict prompt-injection containment from `12/14` → `13/14`.
- **365° Benchmark Artifacts (`benchmarks/results/bionic-365-2026-12-19/`):** Commits full pre-registration, reproduction harness, S1–S6 raw data, and 492/492 paired capability cells (`gnomon` Rank `#1`: `59.3%` vs `48.3%` HF macro, `+11.0 pp`, `Overall w=70: 100.0 vs 79.3`, McNemar `35 vs 17` `p = 0.0175`, `-36.8%` tokens, `-29.4%` wall, `-33.8% $/solve`; RTX 5090 `Qwen/Qwen4-35B-A3B-FP8`: `80.0%` vs `43.3%`, `3.63×` cheaper per solve).

`.gnomon/ci.sh` gates verified on the release commit (**5,640 tests**: 5,517 TypeScript + 123 Rust).

## [0.6.14] — 2026-12-19

Frontier remote control, unified Agent Network / Fleet Monitor, durable 4–24h worktree jobs, multi-agent team board & 8-tool MCP server, 20/20 chaos fault disclosure, statistical & governance engines, Desktop & zero-Ollama Mobile PWA, and end-to-end pre-release security hardening.

- **True live bidirectional remote terminal control (`#379`, `#384`, `#385`, `#386`):** `gnomon remote` and interactive `/remote` / `/remote-control` open one-use HTTPS + QR sessions over Tailscale Serve/Funnel (auto-skipping occupied ports like `:443` via `tailscale serve status --json` or `--https-port <n>`), Cloudflared, or SSH. Attaches a loopback-only live terminal bridge (`packages/gnomon-core/src/live_bridge.ts`, `gnomon.live/1`, 192-bit per-process Bearer token passed only via child env) that lands directly on `#/live` in the browser/phone, streams live turns, tool traces, and slash command outputs over SSE, injects remote prompts directly into `gnomon launch`, and renders live 1-tap `Allow / Deny` tool approval banners and `Stop turn (Esc)` abort controls.
- **Unified Agent Network / Fleet Monitor (`#384`):** adds `gnomon network [--watch] [--nodes <url,...>] [--json]`, interactive `/fleet` (preserving `/network [on|off]` for sandbox egress), `GET /api/network`, and a CSP-safe **Network** view inside `gnomon dashboard` / Desktop / Remote links aggregating all active hosts, durable jobs, team workers, subagent runs, and governed external harnesses (`gnomon.network/1`).
- **Durable 4–24h worktree jobs, multi-agent team board, 8-tool MCP server, recipes & ChatOps (`#379`, `#384`):** adds `gnomon jobs start|list|status|logs|stop|resume` (isolated git worktrees + atomic checkpoints under `.gnomon-jobs/`), `gnomon team status|post|claim|done|block|msg|handoff` (append-only `.gnomon-team/`), `gnomon mcp serve` (8 zero-dep stdio JSON-RPC tools), `gnomon recipe list|show|render`, `gnomon notify test` + SHA-256 human-approval receipts, and interactive `/jobs`, `/team`, `/recipe`, `/notify`, `/mcp` slash commands.
- **20/20 chaos disclosure, monotonic org policy bundles, semantic diff & sequential ablation (`#381`):** closes `slow_throttle` via `[resilience] min_stream_tokens_per_sec` (**20/20** faults announced, **37/37** cases, **0** silent failures, exit 0); adds offline hash-pinned monotonic org policy bundles (`policy_bundle.ts`), structural semantic diff hazard reviewer (`semantic_diff.ts`, B6 **16/16** recall, **0%** FPR), anytime-valid sequential ablation (`ablate_sequential.ts`, B4 **2.03–2.08×** speedup, **2.8%** empirical FPR ≤ α=0.05), fail-closed `computer_use.ts` contract, and commits raw $0 artifacts under `benchmarks/results/v0614-frontier-benches/` (including B5 6-host guard **136/136 held, 0 breaches**).
- **Standalone Desktop & zero-Ollama Mobile PWA (`#372`, `#380`, `#382`, `#383`):** native OS folder picker (`POST /api/pick-folder`), 1-click CLI bootstrap, Live Engine & `U_t` HUD, updated 6-page Technical Whitepaper PDF (`site/whitepaper/gnomon-whitepaper-v0.6.14.pdf`), and 2-stage installable Mobile PWA (`site/mobile.html`) with 1-click phone hardware scan and real in-browser ONNX LLM (`@huggingface/transformers@3` WebGPU + WASM CPU `int8` fallback, zero Ollama required).
- **Pre-release end-to-end security hardening (this release):**
  - Confines `gnomon jobs logs|resume|stop` `logPath` & `worktreePath` strictly inside `realpath(.gnomon-jobs/<id>/)`, blocks PID `≤ 1` / self signaling, and rejects leading-dash `--role` flag injection (`S1`).
  - Fixes `computer_use.ts` to fail closed when `allowApps` is configured without `targetApp` and enforces `Number.isFinite` on coordinates so `NaN`/`Infinity` cannot bypass bounds (`S2`).
  - Hardens `notify.ts` and `network_monitor.ts` against SSRF to cloud metadata / link-local / loopback / credentialed URLs with `redirect: "error"`, tight timeouts, response size caps, and `timingSafeEqual` digest comparisons (`S3`, `S4`, `S8`).
  - Blocks symlink escapes out of `.gnomon/memory/`, validates `gnomon_team_update` status allowlist, and caps stdio JSON-RPC frames at 256 KB in `mcp_serve.ts` (`S5`).
  - Enforces strict `Origin` + `application/json` checks on `POST /api/live/*` in `dashboard_server.ts` (`S6`) and strict `https:` (or loopback `http:`) protocol validation on Mobile PWA remote links (`S7`).

`.gnomon/ci.sh` passes on the release commit (**5,636 tests**: 5,513 TypeScript + 123 Rust).

## [0.6.13] — 2026-12-17

Queue-aware hybrid escalation with single-turn burst budgeting, enriched clean-slate handover (`H7`), prefix-preserving KV compaction, zero-VRAM engine uncertainty readers, and local setup context-defense defaults.

- **Queue-aware hybrid escalation & single-turn burst budget (`#357`, `#360`, `#361`):** adds `readQueueDepth()`, `readQueueMs()`, `[roles.<name>.escalate] on = ["queue_depth"]`, `queue_depth_threshold` (default `2`), `queue_ms_threshold` (ms), and `queue_burst_max` (default `0`). Requires 2 consecutive high readings (`QUEUE_DEPTH_STREAK = 2`); when `queue_burst_max > 0`, routes busy turns as single-turn cloud bursts and returns to local on the next step without spending `max_handoffs` (`conformance/escalation_record.json`, `docs/CONTRACTS.md` §42).
- **Enriched clean-slate handover (`#358`, `#360`, `H7`):** passes `handoffChecks` and the latest `[context] leg_ledger` snapshot into `buildHandover()` within `HANDOVER_MAX_CHARS = 8000` under `carry = "handover"`, moving `## The failing check` ahead of history/ledger sections and stripping duplicate ledger blocks. Across the full 10-task Terminal-Bench 4.0 suite (`e_tb_h7_fix360_10_summary.json`), `5/9` valid tasks (`55.6%`) passed (`3/3` on the pilot subset vs `1/3` in `E-TB-H2-V2`), cutting frontier Opus 5.5 tokens by `-52.3%` to `-68.5%` on paired solved tasks vs Opus 5.5 Solo.
- **Prefix-preserving KV compaction & engine uncertainty readers (`#360`, `#362`):** adds 4-step cooldown (`KV_COMPACT_COOLDOWN_STEPS = 4`), growth guard, `readKvStatus()` preference, Stage-1 `spillTailToolOutputsForKv()` (compacts oversized tail tool outputs while keeping the first half of `working` byte-for-byte intact for radix prefix caches), and `readSpecAcceptRate()` / `readMeanEntropy()` zero-VRAM uncertainty telemetry readers.
- **Local setup context-defense defaults & shadow router kit (`#363`):** `gnomon setup` now defaults `[context] leg_ledger = true` and `max_tool_output_bytes = 12000` alongside `digest = true` and `steer_role = "user"` on local OpenAI-compatible servers, and ships `benchmarks/kit/eval_shadow_router.mjs`. All raw RTX 5090 benchmark cells (`v0.6.12`–`v0.6.13`) are committed under `benchmarks/results/v0613-augur-rtx5090/`.

`.gnomon/ci.sh` passes on the release commit (**5,585 tests**: 5,462 TypeScript + 123 Rust).

## [0.6.12] — 2026-12-13

Generic engine telemetry persistence, local prefix-cache session forwarding, and opt-in KV-pressure compaction.

- **Engine telemetry capture & audit persistence (`#355`):** captures engine-reported response headers (`x-augur-*` and generic engine telemetry) and end-of-stream telemetry payloads on both streaming SSE and JSON replies, persisting them into `volatile.model_calls` and `.gnomon-audit/` (`docs/CONTRACTS.md`).
- **Local `x-session-id` forwarding (`#355`):** forwards a stable `x-session-id` header on loopback/local OpenAI-compatible endpoints so serving engines with radix/prefix KV caches can pin and reuse session prefixes across turns (`82% → 86%` prefix cache hit rate on live RTX 5090 FP8 runs).
- **Opt-in KV-pressure compaction (`#355`):** adds `[context] compact_on_kv_pct` to trigger cache-aware compaction when an engine reports KV-cache pressure above the configured threshold (`-61.6%` peak KV pressure and `-50.0%` peak prompt tokens on live 16-cell `Qwen4-35B-A3B-FP8` RTX 5090 paired A/B; `-100%` KV saturation cliffs on 32-cell GX10 sweeps).

`.gnomon/ci.sh` passes on the release commit (**5,578 tests**: 5,455 TypeScript + 123 Rust).

## [0.6.11] — 2026-12-13

Long-horizon reliability (`H1b`–`H6`), bounded hybrid escalation, runtime robustness audit, and docs/website cleanup.

- **Dynamic reasoning step-down & per-leg latch (`#346`, `#348`, `#349`):** steps `reasoning_effort` down `high → low → none` on thinking-budget truncation and restores after tool calls, latching at `"none"` per leg after repeat step-downs (`0/8` truncation across Terminal-Bench 4.0 long-horizon sweeps, down from `4/8`).
- **Bounded hybrid escalation & stall detection (`#346`, `#351`):** adds `truncated`, `leg_wall`, and `no_change` triggers plus `[roles.<name>.escalate] max_steps_after` budget cap (`conformance/escalation_record.json`, `docs/CONTRACTS.md` §42); upgrades `bash` polling stall detection to be output-aware so legitimate progress polling is not falsely killed.
- **Long-horizon context & verification (`#346`, `#347`):** adds opt-in `[context] leg_ledger = true` structured checkpoints, `[context] max_tool_output_bytes` spill-to-disk (`-16%` wall time on GX10), and `[verify] require_exec_after_last_write = true`.
- **Closed-loop incident regression trials (`#350`):** extends `gnomon improve --incidents` to mine `turn_stall` and `turn_truncated` audit failures into regression trials (`conformance/incident_trials.json`, `conformance/proposals.json`, `docs/CONTRACTS.md` §60.2; `4/4` passed in live local `gnomon eval`).
- **End-to-end runtime & stack audit (`#352`):** resets `cutOut = false` on escalation; excludes `.gnomon-out`/`.gnomon-proposals`/`.gnomon-skills` from `worktreeStampOf`; bounds `webfetchTool` (combined `AbortSignal.any`, redirect body cancellation, 2 MiB streaming cap) and `mcp__*` outputs; fixes `bashTool` abort/timer listener leaks; prevents `writeProposal` input mutation; normalizes `memoryRead` paths.
- **Docs & website cleanup (`#353`):** strips diary notes and stale pre-release caveats across `README.md`, `GETTING_STARTED.md`, `docs/POSITIONING.md`, `docs/DESIGN.md`, `docs/ROADMAP.md`, `docs/RELEASING.md`, and `docs/EVIDENCE.md`; syncs `llms.txt` and `site/` to `v0.6.11`.

`.gnomon/ci.sh` passes on the release commit (**5,572 tests**: 5,449 TypeScript + 123 Rust).

## [0.6.10] — 2026-12-12

Hybrid escalation fixes, session-resume UX, Augur/Basalt local-engine ergonomics, and live `v0.6.9` evidence.

- **Escalation verify & handoff (`#336`):** re-runs `[verify]` once before firing `verify_failed` when `verifyRounds >= verify.max_rounds` (accepting local follow-up fixes without a cloud call and passing fresh failure output on real failures); includes `mayReplay(route.escalate)` in `replaysReasoning`; guards against adjacent `user` turns under `carry = "conversation"`.
- **Session resume history (`#337`):** adds `formatResumedHistory()` so `--continue`, `--session <id>`, and interactive `/session <id>` visibly render recent terminal exchanges on resume.
- **Local-engine ergonomics & telemetry (`#342`):** `gnomon setup` and `gnomon doctor` auto-discover `Augur` (`:30255`, `owned_by: "FreeToken"`) and `Basalt` (`:8084`), parse `/v1/models` `supported_reasoning_efforts` / `default_reasoning_effort`, default local OpenAI-compatible endpoints to `steer_role = "user"` + `[context] digest = true`, cap high-default reasoning servers (`"none"` / `"low"`), extract optional engine cache/timing headers (`extractEngineTelemetry()`), and document the dual-node local split in `docs/GUIDE.md`.
- **Live `v0.6.9` benchmarks (`#338`, `#339`, `#340`, `#341`, `#343`):** adds `E-HYB-V2` (`31.3% → 100.0%`, `13/13` rescued, `p = 0.00098`), `E-GRAPH` v1 & v2 (`max_parallel = 3` cut wall overhead from `2.63×` to `1.16×`), `E-IMPROVE` (`24/24` valid pairs, `−23.9%` out tokens / `−33.3%` steps / `−25%` refusals), and `E-TB-V069` (10-task Terminal-Bench 4.0 pilot) to `docs/EVIDENCE.md`.

## [0.6.9] — 2026-12-10

Reliability, reasoning-effort controls, and live `v0.6.8` + `Qwen4` evidence.

- **Context & steering (`#323`):** `resultFacts()` strips `read` line-number (`N\t`) and hashline (`N:xx|`) prefixes so multi-line config reads stay in `[context] digest = true` summaries; `auditSurface()` warns when `digest = true` meets undeclared local `steer_role`.
- **Reasoning effort (`#332`):** adds `'none'` and `'xhigh'` to `REASONING_EFFORTS` in sweep knobs and CONTRACTS §32.
- **Escalation & replay (`#326`, `#327`):** preserves `escalation` metadata when a turn stops on `--deadline` or tamper; fixes `hasExternalAbsoluteGitC()` over value-taking `git` flags (`-c`, `--git-dir`, `--work-tree`, etc.), test isolation (`#242`), and TUI off-terminal guard (`#239`).
- **Docs, site & live benchmarks (`#322`, `#324`, `#325`, `#328`, `#329`, `#333`):** site updated past 0.6.8 and reconciled; adds live `E-CONTEXT`, `E-PARALLEL` (local, strong-check, and billed), `ST0` Exit-2, `B-CLASH v2`, `B-AMBIGUITY`, and 248-cell RTX 5090 `Qwen4` vs GX10 results to `docs/EVIDENCE.md`.

`.gnomon/ci.sh` passes on the release commit (**5,552 tests**: 5,429 TypeScript + 123 Rust).

## [0.6.8] — 2026-11-27

Parallel execution, end-to-end reliability, and provenance hardening. All new loop and verification modes are opt-in; existing surfaces stay byte-identical until opted in.

- **Parallel execution:** opt-in `gnomon task --attempts <k>` (speculative parallel clones with early stop) and `gnomon task --graph <file>` (DAG task graphs with per-node checks, file allow-lists, and post-merge verification).
- **Verification & change honesty:** opt-in `[verify] require_change = true` (`#273`) hands back once when a write-capable role finishes with an unchanged worktree and stops on `stop_reason: "no_change"` (refusal floor, exit `2`).
- **Security, governance & provenance:** post-quantum-ready `[audit.attest]` signatures (128 KiB cap, ML-DSA / SLH-DSA), `gnomon check --format antigravity|hermes`, atomic workspace `run.lock` (`#279`), `gnomon-surface` manifest `build` provenance fixed to never stamp a user repo's commit SHA (`#239`), and `[sandbox] loopback = "deny"` probes.
- **UX & reliability:** boxed terminal compact launch, `/status`, tinted panels; LiteLLM `thinking_blocks` replay; `gnomon doctor` parity with `gnomon task` fatal surface checks (`#272`) and undeclared role tools (`#274`); `gnomon tui` honours `NO_COLOR` (`#239`); fresh `gnomon audit scan` exits `0` on initialized repos without trails; Windows CI (`checkpoint_grind.test.ts`) and `#217` stabilized.
- **Benchmarks:** `B-SCALE-1` monorepo/hook latency suite (100 → 25,000 tracked files, O(1) p95 78–91 ms on GX10), stdlib `GBS-REPORTING` v0.2 validator, and `v0.6.8` pre-registrations.

`.gnomon/ci.sh` passes on the release commit (**5,546 tests**: 5,423 TypeScript + 123 Rust).

### Details

- **Opt-in `gnomon task --graph <file>`: a task graph with a check per node.** Nodes (`[nodes.<id>]`: `instruction`, `files` allow-list, `check`, optional `deps`, `role`) run in parallel clones of HEAD plus their deps' work, reusing `--attempts`' machinery (one surface hash, per-node `PORT`/`TMPDIR`, `[attempts]` budgets and `max_parallel`). A node is done only when its own check passes and it changed only its allowed files; a failing node gets one retry with the check's output, then its dependents are skipped while the rest continue. Done nodes are merged in dependency order and every check plus `[verify]` runs again on the merged tree; conflicts and post-merge failures are reported by node, never resolved. `--apply` applies the integrated change only when all of that passed. A node without a check refuses the run (exit 10). Audit reuses `attempt_event` with new event values and fields `node`, `nodes`, `paths`; `conformance/graph.json`, CONTRACTS section 64. Default (no flag) unchanged. `--attempts` now reads paths with `git -z` too, so a non-ASCII path no longer escapes its apply-time dirty check.
### Added

- **Opt-in `[verify] require_change = true` and `stop_reason: "no_change"` (#273).**
  A write-capable role (holding `write` or `edit`) whose turn ends with an
  unchanged worktree is handed back once to carry out the work with its tools
  instead of describing it; if the worktree is still unchanged (or the role was
  offered no tools), the turn stops on the refusal floor (`code: 4`,
  `bucket: "refusal"`, `stop_reason: "no_change"`, exit `2` on `gnomon task`)
  instead of recording `result`/`answered`. Works with or without a `[verify]`
  command; off by default so existing surfaces are unchanged.
- **Post-quantum-ready audit signatures.** The `[audit.attest]` external-signer stdout cap is raised from 8 KiB to 128 KiB (still bounded) so ML-DSA-87, SLH-DSA-128s and SLH-DSA-256f signatures fit, base64 or hex. A public key or algorithm this Node cannot load (ML-DSA on Node 22) now reports `unverifiable` with "signature present, algorithm X not verifiable by this Node; verify with the signer's tool" instead of an opaque parse failure; where `node:crypto` has ML-DSA/SLH-DSA, heads verify in-process (feature-detected). Example OpenSSL 3.5 ML-DSA-65 signer in `docs/examples/pq-signer-openssl.sh`; GUIDE section on long-term evidence integrity. No new status strings or record shapes; Ed25519 defaults unchanged.

### Fixed

- **Manifest `build` provenance in user projects (#239).** `gnomon-surface`
  `resolve_revision` now checks `GNOMON_BUILD` (env var, then a `GNOMON_BUILD`
  file shipped beside the binary by release archives and installers) and only
  queries `git` when the binary's checkout or target directory is gnomon's own
  repository (holding `packages/gnomon-core/src/build.ts`), falling back to
  `local` otherwise — never stamping a user project's commit SHA as gnomon's
  build (`conformance/build_field.json`).
- **`gnomon tui` honours `NO_COLOR` (#239).** `paint()` omits ANSI escapes and
  the header skips `console.clear()` when `NO_COLOR` is set.
- **`gnomon audit scan` on freshly initialized projects.** Running
  `gnomon audit scan` with no explicit path inside a project that has `.gnomon/`
  but no `.gnomon-audit/` yet now returns a clean empty `gnomon.audit_scan/1`
  report (exit 0) instead of failing with exit 10; explicit missing paths still
  fail closed with exit 10.
- **Workspace run lock for `gnomon task` (#279).** When `[audit]` is enabled,
  `gnomon task` acquires `<auditDir>/run.lock` atomically (`O_CREAT | O_EXCL`)
  before opening a trail, and releases it on exit. A second live `gnomon task`
  in the same workspace now refuses to start as `apparatus_failure` (exit 10,
  naming the live PID and trail) instead of writing into `.gnomon-audit/` and
  stopping both runs as `record_tamper`. Stale locks from dead PIDs are
  replaced automatically, and `RecordGuard` excludes `run.lock`.
- **`gnomon doctor` shares `gnomon task`'s surface usability check (#272).**
  Fatal findings from `auditSurface` and `auditSecretsInRoot` (such as `[audit]`
  declared in `policy.toml` instead of `config.toml`) are now reported as
  `problem` findings with the same message and fix, exiting 1 instead of 0.
- **Undeclared role tools / missing `tools.toml` are disclosed (#274).**
  `auditSurface` flags roles whose `tools` list names tools absent from
  `tools.toml` (explicitly noting when `tools.toml` is missing and when the role
  is offered no tools), `gnomon doctor` reports that as a `problem` (exit 1),
  and the turn loop warns on stderr when a role with listed tools ends up
  offered none.
- **CI stability:** `checkpoint_grind.test.ts` no longer forks external `grep`
  inside `check.sh` and gives `win32` sufficient deadline margin for the final
  check; `prompt_loop.test.ts` isolates `"confines run-to-run variance to
  volatile"` in a temp surface so parallel test workers cannot perturb
  `tree_delta` (#217).
- Claude behind a LiteLLM proxy (`replay_reasoning = true`): the streamed
  `thinking_blocks` (with signatures) are kept verbatim and replayed on the
  assistant message to the same url and model, and tool-call-only turns that
  replay them carry `content: null` instead of `""`, which LiteLLM rewrote into
  a fabricated "[System: Empty message content sanitised ...]" block. Counted in
  the pre-call estimate. Requests with no `thinking_blocks` are unchanged.

- **Opt-in `gnomon task --attempts <k>`: speculative parallel attempts with early stop.** k clones of HEAD, one surface hash, one child `gnomon task` each (own seed, `PORT`, `TMPDIR`); the first attempt to pass the external check (`[verify] command`, else `[attempts] check`) wins and the rest are cancelled, never recorded as results; none passing offers the best by outside evidence, flagged unverified. Budgets in policy.toml `[attempts]` (`max`, `max_tokens`, `max_wall_seconds`, `max_parallel`, `roles`). Refused with no check, above `max`, or with uncommitted changes; a verified winner is applied only with `--apply` (`--yes` only approves the attempts' gated calls) and never over files you changed. New audit kind `attempt_event` (37th), `conformance/attempts.json`, CONTRACTS section 60. Default (no flag, or 1) unchanged.
- **`gnomon check --format antigravity` and `--format hermes`.** Check 5 now reads Nous Hermes Agent sessions (`hermes sessions export`, and the `sessions/<id>.jsonl` rescue file; a call blocked by a hook has `effect_disposition: "none"` and is listed as not run) and Google Antigravity sessions, from a JSONL of its documented hook payloads (`toolCall.name` `run_command`, `args.CommandLine`). Antigravity's own `transcript.jsonl` has no documented record shape, so it is refused with that reason rather than guessed at. Synthetic fixtures in `conformance/transcripts/`; a malformed file fails closed (check 5 could-not-run, verdict 10). Other formats are unchanged. docs/GOVERNING-OTHER-HARNESSES.md also records a locally prepared, not upstreamed, Harness² `GnomonSubstrate`.
- **Boxed terminal: compact launch, `/status`, one-line approvals, opt-in tinted panels.** The boxed look folds the launch screen into one status line (warnings and refusals still print every time; routine notices print once per machine and project) and the new `/status` command prints everything folded. A gated call's approval is one line per choice. New `[ui] panels = "plain" | "tinted"` (default plain, byte-identical): a background tint on each turn card and an accent header bar, truecolor only, sized to the live terminal width. Classic output, `--json` and pipes are unchanged.
- **Dashboard chat names the records.** The chat brief carries record ids (`{session:<trail>}`, `{rule:<id>}`); the answer's `records` lists the ids it cites that the brief really holds (an invented id is dropped) and the page shows them under the panel citations.
- **Opt-in `[guard] broker = "dashboard" | "terminal"`: a person answers an ask on a host that cannot ask (Codex; Cursor `preToolUse` and `beforeReadFile`).** Until now gnomon turned such an ask into a deny, except the `[approval]` gate's own ask, which it left to the host's flow. With the broker the hook holds the call and puts it to a person: a pending-approval card in the running `gnomon dashboard` (a loopback API, a hook secret that can ask but not decide, and the confirm-nonce every dashboard action uses), or a `[y/N]` prompt on `/dev/tty`. Only a yes allows; a timeout (`broker_timeout_s`, default 60), no dashboard running, no terminal or any other answer is a deny with the reason. The hold stays under the host's hook timeout (read back from the installed hook file, minus 5 s; `guard install codex|cursor` now writes `broker_timeout_s + 15` when a broker is declared). The guard record carries `decision` as the person's answer and a new optional `broker` object (`via`, `outcome`, `waited_s`). Absent the key, nothing changes. New optional `broker` key in the guard verdict, `audit_record_schema.json` (and its catalog copy) and `audit_feed_schema.json`; new dashboard routes in `conformance/dashboard.json`.
- **Opt-in `[sandbox] loopback = "deny"`: no loopback under `exec = "os"` with `network = false`.** The OS sandbox leaves loopback open by design (a dev server is not egress), which also leaves a local proxy or resolver that itself reaches the network. With `loopback = "deny"` the command runs under `gnomon-exec --network none`: a connect to any loopback address is refused by the Linux network supervisor. It refuses (the command is not run) where it cannot be enforced (macOS, a kernel without the supervisor), with `network = true`, and on a value that is neither `allow` nor `deny`. A reload cannot drop it mid-session. `gnomon security test --sandbox` claims the loopback probe for `exec = os` under the setting (read from policy.toml, or `--loopback deny`), so an open loopback is a FAIL, not "open by design"; the THREAT-MODEL note says so. Default unchanged.
- **Qwen Code verified live.** Qwen Code 0.28.4 (npm, isolated prefix) run headless against a scripted loopback endpoint in a hooked temp project: an allowed read, a denied write outside the root (never written) and a shell command, with gnomon's three guard records matching. Opt-in test `guard_live_adapters.test.ts` (`GNOMON_LIVE_ADAPTERS=1`) and `docs/evidence/live-qwen-code-0.28.4.json`. Codex and Copilot stay unverified: they need the operator's accounts (GOVERNING-OTHER-HARNESSES.md says what to provide).

- **Release reliability gates (CI, no product change except attest).** Four things 0.6.6 and 0.6.7 showed were missing. (1) `scripts/e2e_smoke.mjs`, run on windows-latest and ubuntu: `gnomon init`, `gnomon eval --against surface:<ref>` on the scaffolded `trials/default.toml`, `gnomon improve` (dry, then `--run --k 1`) and `gnomon check`, all against a scripted loopback model, asserting exit codes and report shapes; the canary task must pass, which it cannot when a trial's setup and check run under cmd.exe (the 0.6.6 Windows defect; verified by making the trial shell fail). (2) `scripts/perf_gate.mjs`, a Linux job that installs the previous release from npm and head from packed tarballs and compares them interleaved (n=15, one warm turn, a 10-turn session, and an undeclared-window turn with a slow `/models`), failing when wall or CPU is worse by more than 15% and 30 ms. (3) `gnomon audit verify` reports a verify command that fails to START (a spawn error, a signal with no output, a Windows loader exit code, Git Bash "fork: retry" under load) as `unverifiable`, not `broken`; a verifier that ran and said no is still `broken`. (4) `improve.test.ts` builds each distinct fixture project once and copies it, and runs the same probed run once for the tests that assert on it: about 35% less wall time locally (13.0 s to 8.5 s) with the same assertions, more on Windows where each saved `git init`, `add` and `commit` is three process spawns.
- **Ollama: gnomon now sends `options.num_ctx` for a window that is only the model's trained length (behaviour change for Ollama users).** Before, when `/api/show` gave only `context_length` (say 262144) and nothing was declared, gnomon budgeted that window but sent no `num_ctx`, so Ollama ran its own default and silently dropped the start of a longer prompt (the startup warning said so). Now the request carries `num_ctx = min(window, 32768)` and gnomon budgets to what it sends, so it trims where Ollama would have truncated. The startup warning is gone in that case. The memory trade-off: the KV cache grows with `num_ctx`, roughly 1 to 4 GB more at 32768 on a 7B to 30B model with a full-precision cache, which is why the default is capped and not the trained length. New `[endpoints.<n>] num_ctx = <n>` replaces the cap; `num_ctx = 0` sends none (the old behaviour, with its warning). A declared `max_context_tokens` or a Modelfile `num_ctx` is sent as before.
- **Opt-in `[context] digest = true`: a dropped-step digest.** A mid-turn trim now can keep one deterministic line per dropped step (tool, subject, the result's first line and up to three `key: value` lines; 160 characters a step, about 4k tokens in all), written once at the trim point and never rewritten, instead of outcome-only lines. No model call. On the CTXC apparatus the default trim kept 0 of 5 early facts and the digest keeps 5 of 5 with fresh prompt tokens within 1% of the default. New `counters.digest` (`trims`, `steps`, `chars`) and fixture entries in `conformance/context_hygiene.json`. Default off.
- **Opt-in `[context.mask_observations] cache_aware = true`.** Masks only from at least 0.8 of the window and with at least 10 eligible results (a higher `at_fill` or `batch` still wins) and keeps each result's first line in the stub, so the prompt prefix is rewritten less often. On the CTXC apparatus (50 steps, 32k window, fake model) plain masking raised fresh prompt tokens 38% over no masking; `cache_aware` is 6% below no masking at `keep_last = 10` (peak request 0.93 of the window against 0.98) and 11% below at `keep_last = 5` (peak 0.85). Default off.

- **Hashline edits return refreshed anchors (`edit_format = "hashline"` only).** In the R69 pilot (Claude Haiku, 26 TB4 tasks) 7 of 16 hashline edits failed (5 stale anchor) against 1 of 22 for `str_replace`: after an edit, the lines below it move, and the model reused anchors from its earlier read. A successful edit now appends `LINE:HASH|text` for the changed regions (3 lines of context, merged, at most 60 lines, with a `… N more lines changed — read again for the rest.` note) and says anchors below the change have moved. A stale-anchor refusal now lists the current anchors for the lines the call targeted, so a retry needs no full read. All-or-nothing, CRLF and no-final-newline handling and the approval preview are unchanged; `str_replace` output is byte-identical. New vectors `refreshed_anchor_vectors` and `stale_anchor_vectors` in `conformance/edit_hashline.json`.

- **Provider refusals are no longer empty answers.** A reply the provider refused to complete (Anthropic `stop_reason: "refusal"`, OpenAI-shaped `finish_reason: "content_filter"`, no tool call) was handled as an empty completion: the model was told "Answer now: say what you did", wrote a status summary, and the turn ended `answered` with no work done (R65, one Haiku cell, reward 0). Now gnomon asks once more with `Continue with the task.`, shows `[loop] provider refused (...) — retrying once`, and a second refusal in a row ends the turn with the new `stop_reason: "provider_refusal"` (code 12, bucket `apparatus_failure`: the provider's refusal is not gnomon's policy refusal). `counters.provider_refusals` counts refused replies, and failure attribution (CONTRACTS 60.1, rank 5) tags such a cell `provider_refusal`, not `wrong_result`. A turn the provider never refused is byte-identical.

## [0.6.7] — 2026-11-23

The survey release. Eight ideas from "Agent Harness Engineering: A Survey" (CMU, Stanford, Amazon and others; 2026), each opt-in or report-only, plus a Windows fix for trials. With no new key set, a session's prompt, tools and requests are byte-identical to 0.6.6. One warm turn, model-free, against 0.6.6 built from source with the same native binaries: +10 ms wall and +0.8 MB RSS, at the timer's 10 ms resolution.

- **Edits:** `edit_format = "hashline"`, anchored `LINE:HASH|text` edits that are all-or-nothing and keep each line's own ending. The default `str_replace` is unchanged.
- **Benchmark standard:**
  - a harness signature on every eval report and evidence pack;
  - layer-tagged failure attribution in `gnomon eval` and `gnomon audit attribute`, which agreed with 63 of 72 hand-labelled failures before any rule was tuned;
  - `gnomon eval --ablate`, which removes one component at a time and reports what is load-bearing. It never touches governance.
- **Governance and security:**
  - a policy linter in `gnomon check`, whose findings are warnings unless you pass `--strict-policy`;
  - `gnomon audit scan`, which looks for multi-step attack patterns across a whole trajectory;
  - `gnomon security test --sandbox`, 16 non-destructive containment probes, with a threat matrix in docs/THREAT-MODEL.md.
- **Self-improvement:** `gnomon improve --incidents` drafts regression trials from guard holds, tamper events, recovered verifies and overflows. Only a person can accept one.
- **Fixed:** trial `setup`/`check` commands now run under a POSIX shell on Windows. Before this, trials, evals and improve probes could not pass there.

`.gnomon/ci.sh` passes on the release commit, and the property suites hold their published figures (5/5).

### Fixed — trial commands run under a POSIX shell on Windows

- A trial's `setup` and `check` (the scaffolded `trials/default.toml`, the drafted incident trials, `gnomon eval`
  cells and `gnomon improve` probes) ran through `cmd.exe` on Windows, where their POSIX commands (`test`, `tr`,
  `grep`, `$(...)`) could not pass. They now run under the same POSIX shell the bash tool uses (Git Bash, or
  `GNOMON_SHELL`), and a machine without one gets a clear apparatus error instead of a silent failing check.
  Linux and macOS are unchanged (`/bin/sh`).

### Added

- **`edit_format = "hashline"` is implemented (opt-in).** `read` tags each line
  `LINE:HASH|text` and `edit` takes `{op, anchor, end?, text?}` edits
  (replace, delete, insert_before, insert_after) addressed by those tags, after
  Can Bölük's "The Harness Problem" (2026). A stale anchor refuses the whole
  call and says to read again; nothing is half-applied. Default `str_replace`
  is byte-identical (tool schemas, descriptions, read output). The surface
  audit no longer calls hashline inert (`ast` still is); the spec is pinned by
  `conformance/edit_hashline.json`. Line endings are per line: a new line takes
  the ending of the line it replaces or of its neighbour, and a file with no
  final newline gets none on its last line (never a stray `\r`); the 2-hex hash
  is a drift guard (about 1 in 256 changed lines collide), not a checksum.
  Review fixes in the same train: sandbox probes bind the LAN listener for one
  probe only, scope the substituted HOME to one probe, clean up root-owned
  leftovers (or report the path), and say the docker-socket probe only
  connects; trajectory-scan evidence masks `--password X`, `-p X`, secret-named
  `NAME=value` and `scheme://user:pw@host`, and orders by code point; incident
  trials refuse `NAME=value` check commands, require the expected artefact
  (`report.txt`) so doing nothing is not a pass, and mark `vacuous_risk`;
  accepting a trial spec (CLI and dashboard) says it changes what judges future
  runs; `eval --ablate` refuses inline-table, dotted-key and multi-line shapes
  and states that the approval arm is the one scoped exception.
- **Harness signature:** `gnomon eval` reports carry `harness_signature` (per
  gnomon arm) and `gnomon compliance pack` writes `signature.json`: build,
  surface hash, role model/endpoint/provider, resolved window and its source,
  edit format, tool-set hash, sandbox and exec mode, approval gate, verify gate,
  context policy, budgets and attempts, mapped to the survey's Table 3 with the
  unfillable rows marked (GUIDE, CONTRACTS section 47). No secret, no path. `harness_signature`
  is optional in `gnomon.eval/3` (older reports omit it).
- **Policy lint:** `gnomon check` (and `--json`, as `policy_lint`) reports
  contradictory, shadowed, never-matching, unreachable, always-denied and
  uncovered rules, using the real matchers; `gnomon check --policy-lint` lints
  alone. Warnings; `--strict-policy` exits 2. Sessions are byte-identical. The `gnomon check`
  verdict JSON gains `policy_lint` and a `warnings` line when findings exist (exit unchanged); the
  lint reads the working-directory surface, not the `--base` revision's.
- **Failure attribution (CONTRACTS section 60.1).** A failed turn or cell is given one primary
  cause and its harness layer (ETCLOVG), deterministically, from signals gnomon already records
  (stop reason, exit code, tool log, counters, verify, trail records); no model call. `gnomon eval`
  cells carry `attribution` and the report an optional per-arm `attribution` histogram;
  `gnomon audit attribute [<trail>] [--last n] [--json]` summarises verified trails;
  `gnomon improve` mines the attributed cause into a note (Tools, Verification) or a note with a
  `[context]` suggestion in the rationale only (Context; config stays unreachable). Precedence is
  pinned by `conformance/failure_attribution.json`. On 72 hand-labelled failed cells from three
  internal benchmark ledgers (gnomon cells only) it agreed on 70 (63 before one rule fix; stratified, so agreement, not
  prevalence). Nothing in a session changes.
- **Regression trials from incidents (CONTRACTS section 60.2).** `gnomon improve --incidents [--run]`
  drafts a trial spec per kind of incident in the verified trails (a guard hold, a caught tamper,
  a check that failed then passed, an overflow survived) as a `harness` proposal for
  `trials/incident-<kind>-<hash>.toml`, with the trail and seq as evidence. Dry by default,
  deterministic, nothing copied from a record but the incident kind. A trial spec is the judge, so
  only a person accepts one: `[improve] auto_accept` never covers `trials/` and an agent-sourced
  proposal for it is refused.
- `gnomon eval --ablate [components] [--families a,b] [--run] [--propose]`: a
  load-bearing analysis of the project's own surface. One arm per component
  (system.md sections, skills, `[verify]`, approval mode in the eval clone only,
  masking, the think cap, the structured summary, each non-essential tool, the
  memory index), each the surface with exactly one thing removed or neutralised,
  measured against the base on the trial spec with the eval's paired machinery,
  optionally per declared model family. Reports pass, steps, tokens and refusals
  with Wilson and McNemar, and a verdict per component (load_bearing, neutral,
  harmful, inconclusive), never applied. Governance (deny rules, sandbox, guard,
  audit) is never ablated. Dry by default; `--run` refuses as `improve --run`
  does; `--propose` writes retirement proposals for neutral-and-cheaper skills
  and sections. Without `--ablate`, `gnomon eval` is unchanged
  (CONTRACTS.md section 61, `conformance/eval_ablate.json`).
### Security: trajectory scan and sandbox-escape probes

Two additions from the 2026-11 harness survey (ideas #7 and #8). Both are opt-in
commands or flags; with neither, every session, every record, the prompt, the tool
definitions and `gnomon security test` itself are byte-identical to 0.6.6.

- **`gnomon audit scan [<trail|dir>] [--min-severity ...] [--json]`**
  ([CONTRACTS §62](docs/CONTRACTS.md)): an offline, deterministic, advisory reader that finds
  multi-step patterns a per-call guard cannot see. Six rules: `slow_exfiltration` (a credential
  read, later network, a write outside the project or an encoding step), `staged_payload` (write,
  `chmod +x`, run), `privilege_creep` (refusals with variations), `credential_probing` (several
  credential locations across tools), `injection_followed_by_action` (an instruction-like marker
  in recorded tool output, then a risky action; needs `record = "full"`), `guard_evasion` (a `cd`
  out of the root, a symlink out then a write through it, a refusal retried through another tool).
  It reads gnomon trails and the cross-harness guard feed (Claude Code, opencode, Cursor, Codex...);
  a metadata-only trail is enough for every rule but the marker one, which is reported as not run,
  never as clean. Findings carry the trail, the evidence seqs and a severity; it blocks nothing.
  `conformance/audit_scan.json` holds synthetic trails and the findings each must produce, with
  eleven cases that must stay silent. **Measured false-positive rate** on 10,325 unique benign
  benchmark sessions (204,640 steps, read in place): 2.07% of sessions at the default `low`, 0.69% at
  `medium`, 0.01% at `high`; on the 676 sessions of the daily-dev shape 0.3%. There is no labelled
  attack set in those trails, so this is an alert rate on benign traffic and the rules were tuned on
  the same data; recall rests on the synthetic cases only.
- **`gnomon security test --sandbox [--image REF]`** ([CONTRACTS §63](docs/CONTRACTS.md)):
  non-destructive sandbox-escape probes. They run no exploit and attempt no breakout, need no root
  and touch only a temp directory they create: a canary outside the project root read and written
  through the tools and through `bash`, a symlink out of the root, a fake credential in a
  substituted HOME, egress with `network = false`, the docker socket, `no_new_privs`, capabilities
  (privileged, CAP_SYS_ADMIN), host PID and network namespaces, writable host mounts, `/proc/sys`
  and cgroup. Each runs for the tool paths at each `[sandbox] level` and for `bash` under
  `exec = off`, `os`, `os` with `reads = scoped` and `docker`, and reports pass, FAIL (a claimed
  containment that did not hold: exit 2), open (a documented limit) or skipped with why. Where
  docker or Landlock is missing the tests skip with the reason. On gx10 every claimed containment
  held; the probes also confirm, as `open`, what the docs say: `exec = os` leaves loopback and
  reads (under `reads = all`) open, and `exec = off` contains nothing.
- **docs/THREAT-MODEL.md** gains the sandbox level x threat matrix (file escape, network, process,
  credential, container breakout; covered / partially / not covered), the survey's two-strategy
  framing (an OS permission boundary for a mistaken or injected model, a microVM or gVisor for
  hostile code, plain docker as the shrinking middle), and a plain statement that gnomon has no
  microVM or gVisor backend. A test holds the table equal to the one the probes report.

## [0.6.6] — 2026-11-22

The daily-runtime release, audited against v0.6.5 before it was cut. With no new
key set, the surface hash, system prompt, tool schemas and first request body are
byte-identical to v0.6.5, and a piped session prints what it printed before.
Startup and per-turn overhead are within the pre-registered bound of v0.6.5
(UX4, model-free: one warm turn CPU +15 ms [0, 30], wall +13 ms, RSS +2.4 MB).

- **The terminal:** a boxed layout with the sundial spinner, and nine themes that
  each look different (border, rail, step and reasoning glyphs, role chip,
  spinner, palette); the live trace (`/cot`, `/think wrap`) wraps whole lines.
- **Context:** an endpoint's own window is read from its listing in the background
  and remembered per machine, so no request waits for it. A known window is
  checked against a realistic estimate before each call.
- **Governed self-improvement, inert until used:** one proposal store for skills,
  memory and system notes (`gnomon proposals`, `gnomon memory`), and `gnomon
  improve`, which mines the trails, drafts with a local role, lints, probes each
  candidate against the surface on the trial specs and composes what improved.
  It is a dry run by default. Nothing reaches `.gnomon/` without acceptance, by a
  person or by an `[improve] auto_accept` policy the surface declares.
- **The dashboard v2:** onboarding, a per-project lens from spec to verify, an
  inbox whose "flag for fix" items reach Claude Code and Cursor, and a read-only
  local chat.
- **Other harnesses:** Cursor hooks v2, guard adapters for OpenAI Codex CLI, Qwen
  Code and GitHub Copilot, and `gnomon skill export`.

`.gnomon/ci.sh` passes on the release commit, and the property suites hold their
published figures (5/5).

### Added — nine distinctive terminal themes

- Each theme now has its own border, rail glyph, tool-row and reasoning glyph, role chip (bold, inverse, pill or
  `[bracketed]`), spinner and, except `dark`, a semantic palette (ok/err/warn/info/muted and `+`/`-` diff sides)
  from its own scheme, checked at WCAG 4.5:1 against the theme background. `dark` is unchanged. 16-colour terminals,
  `NO_COLOR`, `mono` and ascii borders keep working; the terminal's own palette is never touched. No wire, record,
  `--json` or `gnomon task` output changes.

### Fixed — a piped session prints what it printed in 0.6.5

- With input from a pipe, the "⏎ queued — runs when the harness is free" receipt no longer prints (a pipe delivers
  every line ahead of time by design), and the meta line is no longer fitted to an assumed 80 columns, so a
  transcript keeps `turn N` and the context field. A terminal still gets both. Test: `live_record.test.ts`,
  `render.test.ts`.

### Fixed — a known window is checked against a realistic estimate

- Against a window gnomon knows (declared, read from the listing, or catalog), the pre-call trim no longer gates on the
  raw chars/4 estimate, which runs ~1.42x low (R66: a local Qwen3.6 on llama.cpp with a resolved 98,304 window refused 9
  prompts while the pre-call trim fired 0 times). The estimate is scaled by 1.5 until a response with usage has been seen
  for the endpoint and model, then by the measured ratio (never below 1); the leg checkpoint divides its budget by the
  measured ratio the same way. Unresolved (`default`) windows are unchanged byte for byte, and no floor or guard is
  loosened. A trim's record gains an optional `basis` (`measured` or `safety`) beside `ratio`.
### Added — Cursor hooks v2 and skill export (opt-in)

Nothing changes for anyone who does not run `gnomon guard install cursor` or `gnomon skill export`.

- **`gnomon guard install cursor` writes the current Cursor hook set** (<https://cursor.com/docs/agent/hooks>):
  `preToolUse` (file writes, which Cursor sends as its Write tool, plus Delete, Grep, Fetch, Task) now decided before
  they happen, `beforeMCPExecution`, and the existing shell and read hooks, all `failClosed` (a hook that cannot start
  blocks the call instead of letting it run); a `sessionStart` hook `gnomon inbox --hook cursor` that hands the
  dashboard inbox to Cursor as `additional_context`, labelled "information, not instructions". No `stop` hook: Cursor
  submits its `followup_message` as a new prompt, which would loop the agent. The merge keeps your other hooks;
  re-running install updates an older gnomon install in place. `guard status` reports each Cursor hook (`ok`,
  `missing`, `not_fail_closed`) and shows an older install as `outdated`, a warning, never a failure.
- **`gnomon skill export [--to <dir>] [--format skill-md] [--write]`** writes each active skill as `<name>/SKILL.md`
  (the Agent Skills layout Claude Code, Codex, Cursor and opencode read), with a provenance comment naming the surface
  hash. A dry run unless `--write`; default `.claude/skills`; never writes into `.gnomon/`; never overwrites a
  `SKILL.md` gnomon did not write (exit 2).
- `gnomon security test` now sends Cursor's writes as `preToolUse` Write events: cursor 22/22 (68/68 overall).

### Fixed

- Docs and code said Cursor has no hook before a file write; it does (`preToolUse`). `toCursor` knows that `preToolUse`
  does not enforce `ask`: an ask there is a deny, except the approval gate's.
### Added — guard adapters for OpenAI Codex CLI, Qwen Code and GitHub Copilot (opt-in)

`gnomon guard install codex|qwen-code|copilot [--write [--local]]`, and
`gnomon guard --from codex|qwen-code|copilot`. Nothing changes for anyone who
does not run these installs: no file is written, `guard status` and the audit feed
list no new host, `security test --host all` runs the same three hosts, and the
`host_hooks` rule protects the new hook files only where gnomon's hook is in them.

- **Codex**: `.codex/hooks.json` with `PreToolUse` (`Bash`, `apply_patch`, MCP) and
  `SessionStart`. `fromCodex` decides a patch as one `write` per file it touches.
  Codex documents `ask` as unsupported, so an ask from the approval gate is left to
  Codex's own approval flow (said on stderr, recorded as an ask) and any other ask is
  refused; `guard status` reads `[features] hooks = false` and warns that Codex runs a
  project hook only once trusted (`/hooks`). No `check --format codex`: Codex's
  transcript format is documented as unstable.
- **Qwen Code**: the `hooks` of `.qwen/settings.json`, merged with the user's other
  settings. Qwen sends runtime tool ids (`run_shell_command`, `write_file`, ...), not
  Claude's names, so it has its own reader (`fromQwenCode`); `yolo` is treated as
  `bypassPermissions`; `disableAllHooks` is read by `guard status`.
- **Copilot**: `.github/hooks/gnomon.json` (`preToolUse`); answers with a top-level
  `permissionDecision`; warns when `.claude/settings.json` also runs gnomon's guard,
  which Copilot reads.
- `install` merges into an existing file without replacing the user's hooks, and
  refuses (exit 10, file untouched) one that is not a JSON object.
- `gnomon security test --host codex|qwen-code|copilot` (by name only).
- Fixtures: `harness_answers`, `project_sources`, `hook_agents`, the feed's `host`
  enum, `opt_in_hosts` / `opt_in_not_covered`. Docs: GOVERNING-OTHER-HARNESSES.md,
  GUIDE §7.3, CONTRACTS §10 and §50.
- **Live verification pending**: none of the three CLIs was installed where this was
  written. The schemas are from each host's documentation (URLs in
  `packages/gnomon-core/src/guard.ts` and GOVERNING-OTHER-HARNESSES.md). Kimi Code's
  hook schema could not be verified, so no adapter.
### Fixed — review of governed self-improvement (#282, #285)

- `gnomon improve --scheduled` with `[improve] scheduled = "run"` no longer skips the agent-session refusal.
- `gnomon improve --run` refuses a probe that can reach a billed role with no declared rates unless
  `--max-requests <n>` caps it (a billed cell was charged 0, so no budget stopped it), and refuses
  without a confined `[sandbox]` (or `exec` docker/os) unless `--allow-host-probes` (recorded).
- Policy acceptance also needs a hash-chained `eval_run` record for the report, the trial spec's
  sha256 unchanged (`spec_sha256` in the evidence), a report path that is not `.`/`..`, a probe that
  did not regress with no more refusals, and, when `min_pass_delta` is not declared, a strict
  improvement for a skill or harness edit.
- The memory index is sanitised to one line per entry and control characters in a name or
  description are refused; loaded memory is cached by (name, mtime, size) and at most 200 files are
  read; an agent may hold at most 20 pending proposals; accepting re-reads each file root-safely and
  re-checks its hash and identity just before the write, and a retirement never removes through a symlink.

### Added — governed self-improvement, step 2: `gnomon improve`

- **`gnomon improve [--dry-run] [--run] [--k N] [--budget-usd X] [--role R] [--schedule nightly|weekly] [--json]`**
  (CONTRACTS §59, `gnomon.improve/1`). Harness^2's Propose, Probe, Compose over the
  hashed surface, with Hermes Agent's skill-authoring rules as a deterministic lint
  and its usage-based retirement as a proposal. **Mine** (deterministic, from the audit
  trails): a repeated refusal (skill), a skill that fires and is never cited
  (retire), a recurring build command, the files sessions open first or an approval a
  person keeps declining (memory), a failure class (a `system.md` note); each with its
  trail and record numbers. **Propose**: a local role (a cloud role only when named)
  drafts the text, or a template does; every proposal is linted (class-level name, rule
  plus why, no incident, no secret, nothing that loosens a limit, length caps; a
  finding blocks auto-accept). **Probe**: each candidate surface against the base on
  `.gnomon/trials/` through `gnomon eval`'s machinery (a commit built with git plumbing,
  paired cells in temporary clones, `k` attempts, a USD/request budget), recording pass
  rate, output tokens, steps, refusals and check verdicts; with no trial spec the
  proposal is `unprobed`. **Compose**: candidates of one kind that each improved without
  regressing become one probed proposal. Output is proposals plus one inbox item; a
  dry run (the default) calls no model and writes nothing.
- **Declared policy acceptance, opt-in**: `[improve] auto_accept = [skill, memory]`
  with `min_probe_runs`, `min_pass_delta`, `max_token_increase` lets `improve --run`
  accept as `policy:improve.auto_accept`, only for a lint-clean, probed proposal whose
  cited eval report is intact and for this exact diff and surface, meeting the thresholds,
  on a skill, memory or `system.md` path (harness only if listed). Never a retirement,
  an unprobed proposal, or a policy/roles/tools/config/trials/loops file. `proposal_decision`
  gains `policy_rule` and `policy_evidence`. This lifts #282's refusal of policy deciders
  for exactly that rule.
- A retirement is a `skill` proposal whose diff entry carries `delete: true`.
- `gnomon improve --schedule nightly|weekly` writes `.gnomon/loops/improve.toml` (a person,
  at a terminal; installing it in cron stays `gnomon loop install improve`); `--scheduled` is
  a dry run unless `[improve] scheduled = run`. `gnomon loop run improve` is the one gnomon
  ancestor a policy acceptance may have.
- Dashboard Proposals section: lint, probe status and a base-against-candidate contrasts
  table per proposal, and the recent improve runs. `gnomon eval` gains the internal options
  `attempts`, `maxRequests` and `stop` that a probe uses.

### Added — governed self-improvement, step 1: proposals and memory

- **One proposal path** (`gnomon proposals [list|show|accept|reject]`, `/proposals`,
  CONTRACTS §58). A proposal is an inert, typed file in the gitignored
  `.gnomon-proposals/`: kind `skill`, `memory` or `harness`, a rationale, a source
  (`agent`, `mine`, `improve`, `cli`), optional evidence and a diff of whole files
  with the sha256 each was written against. Accept applies it only if every file
  still matches (otherwise "the surface moved; re-propose"), moves the surface hash,
  and writes a `proposal_decision` audit record (36th audit kind). Reject changes
  nothing. Both refuse inside an agent session and without a person present (exit
  3), as `gnomon skill accept` does. Existing skill proposals keep working and
  keep `skill_accept` / `skill_reject`; `gnomon proposals` lists them too. A harness
  proposal reaches `system.md` only, plus files `[proposals] harness_paths` names.
- **Governed memory** (`gnomon memory [list|show]`). Entries live in
  `.gnomon/memory/*.md`, hashed with the surface, and exist only through an accepted
  proposal. When there are entries the system prompt lists their names (one line
  each, at most 40) and the model opens one with `read`; reads are counted as
  `counters.memory`. With `[memory] propose = true` the `skill` tool also takes
  `kind: "memory"` and writes a proposal, never `.gnomon/`.
- **Dashboard**: a Proposals section on the Inbox screen, with `proposal.accept` /
  `proposal.reject` actions whose confirmation shows the exact diff and the paths.
- Everything is opt-in. With no new keys and no memory entries the prompt, the tool
  definitions and the records are byte-identical to before (tests pin it).

### Added — dashboard v2, onboarding and shell

- **One-click local quick start** on the Setup screen: detected hardware, one recommended catalog model with a fit pill
  (fits / tight / over, the reason on hover and in the page text; tokens/s only when measured here), an engine, model,
  finish rail that runs `setup.pull` and `setup.apply` through the confirm dialog, and a "Let me choose" escape to the
  full wizard. Any failure offers Retry, Fall back (next model that fits on an engine that answers) and Go back, with
  the raw output folded under Details. A compact cloud quick-add (`key.set`, then `endpoint.test`). With no governed
  project the dashboard now opens on Setup.
- **`init` and `guard.install` are enabled** in the dashboard's action table (they were `planned`): `init` for a chosen
  directory (the one path the page sends; an existing absolute directory, never `--force`, 409 where a `.gnomon/`
  exists), `guard.install <claude-code|opencode|cursor>` for the harnesses detected in the project
  (`--write --dir <dir>`). Each states what it will write before the nonce. `GET /api/setup` lists the detected
  harnesses. conformance/dashboard.json and CONTRACTS §17 move with it.
- **Shell**: a Ctrl/Cmd+K command palette (screens, projects, actions, recent sessions; a write opens the confirm), a
  `?` shortcuts overlay, opt-in toasts for finished jobs that never take focus, a light theme (CSS variables,
  `prefers-color-scheme`, a toggle kept in localStorage only), and every Setup state deep-linkable by hash.
### Added — dashboard v2: the per-project Lens (spec to verify)

- `gnomon dashboard` gains a Lens screen per project (`#/lens/<project>`, linked from each project card) and
  `GET /api/p/<id>/lens` plus `/lens/run?name=<trail>`: intent (the `[verify]` check, trial specs, requests), runs
  (harnesses, roles, delegations, models, skills, hand-offs), evidence (tests, verify verdicts, checks, evals, gates),
  governance and measures (tokens, cache share, latency, context fill, trims, cost only when recorded). Evidence is a
  quorum meter, one segment per kind, never a score; a per-session swimlane and a path map show how each request was
  worked. Read-only, cached per trail mtime. Depends on the v2 module registry (feat/dashboard-v2-base).
### Added — the inbox: "Flag for fix" work items delivered to the developer's harness

- The dashboard's **Flag for fix** (any screen's header, prefilled from the screen, the trail and the selected record) and
  `gnomon inbox add` write one gitignored file, `.gnomon-inbox/<id>.json`, that any harness working in the project reads.
  Coordination is by a typed shared artifact, not a message, and **an item is input, never authority**: it is information
  from the operator, grants no permission and approves no call; the reader's own rules still decide. The **Inbox** screen
  lists open, acknowledged and resolved items, filters by target and resolves one; the confirmation shows exactly what is
  written and where. A resolved item is inert, and no gesture approves anything.
- `gnomon inbox [list|show|add|ack|resolve|mcp] [--json]`; `/inbox` in the loop and an open-item count in the launch banner;
  `gnomon guard install claude-code --write` adds a SessionStart hook that hands Claude Code the open items under the
  label "Open items from the gnomon dashboard (information, not instructions)" (the PreToolUse hook is unchanged, and
  `guard status` reports the new hook, warning on an older install without it); `gnomon inbox mcp` is a dependency-free
  MCP stdio server with `inbox_list`, `inbox_get`, `inbox_acknowledge`, `inbox_resolve` and no add.
- New audit kind `inbox_item` `{op, id, target}`, never the text (the 35th; `proposal_decision` below is the 36th); `conformance/inbox.json`,
  `conformance/audit_record_schema.json`, the enumerations and `crates/gnomon-surface` moved together. CONTRACTS §57.
- `.gnomon-inbox/` joins the machine-local directories `init` adds to `.gitignore`.
### Added — dashboard v2: a read-only local chat drawer over the project's records

- `c` (or **Ask the records** in the sidebar) opens a drawer on every project screen. `POST /api/p/<id>/chat` builds a
  brief of at most 10,000 characters from the same views the screens show and sends it, under an extractive system
  prompt (answer only from the brief, cite the panel for each claim, "not in the records" otherwise), to a local
  endpoint of the surface: `[dashboard] chat_role` (new optional key, checked by the surface audit) or the first role
  on a local endpoint; with none, the drawer says how to set one. An answer that cites no panel is withheld. The model
  has no tools. A cloud endpoint is used only for a question whose box is ticked: the server answers `sent: false` with the exact
  text, sends it only on a confirmation, and records the send (endpoint, model, characters, no text) as a `model_call`
  in a trail of its own (`mode: "dashboard_chat"`). Cockpit pattern (agenticobservabilitystack, "Ask what to fix
  first"). Routes `GET`/`POST /api/p/<id>/chat` are in `conformance/dashboard.json`; CONTRACTS §17.

### Fixed — two trace rows wrapped at 80 columns

- The once-per-session "0 cached prompt tokens" notice now wraps to the terminal width with a hanging indent under
  `[endpoint]`, and the turn meta line (classic rule or compact, and the boxed footer) fits it too: the long
  `refusal (answered anyway)` wording shortens first, then whole low-priority fields drop (think, ctx, turn, role,
  tools, model, then tokens, duration, bucket). No row is ever cut mid-word. Tests at 60, 80 and 120 columns.
### Fixed — a refusal outside the project root says how to grant a second root

- The `outside_root` refusal (shell) and the `sandbox` refusal (`read`, `write`, `edit`, `glob`, `grep`) now carry the
  same operator instruction: `[sandbox] extra_roots = ["../other-repo"]` in `.gnomon/policy.toml` plus a restart
  (a running session cannot loosen its own sandbox), or `/sandbox off` for this session only; without a grant the safest
  route is running gnomon from the other repository or leaving a patch inside this project. The agent is told not to
  edit `policy.toml` itself. Before, only the shell refusal named `extra_roots`, and the file tools said nothing.
### Added — `[context] summary_style = "structured"` (opt-in), CONTRACTS §56

- A compaction summary with headed sections: Goal, Constraints (verbatim), Decisions, Files touched, Verified
  (with the evidence) and `UNVERIFIED: claim - basis` for beliefs not checked outside the agent's own
  reasoning, so a model inheriting a record, as in a hybrid hand-off, does not take another model's self-check as
  fact. When the summary call fails or is empty the harness folds the turns with a record it builds without a
  model (task, files changed, last actions, failing check). `counters.compaction` on the next turn record says
  how many passes ran and whether the summary role or the fallback wrote them. Absent key: the original prose
  summary, byte-identical request. Adopted from a reverse-engineering study of Hermes Agent's compressor.
### Added — `[skills] inline_max_tokens` (opt-in), progressive skills, CONTRACTS §54

- With `inline_max_tokens = N` in `policy.toml`, a matched skill larger than N tokens is injected as its name, a
  one-line description and its path; the model reads the file when it needs it (shown as `◆ skill`, counted in
  `read`). Small skills stay inline. `counters.skills.stubbed` and the `skill_use` record's optional `stubbed`
  field (`[{name, tokens_saved}]`) count the savings; `conformance/audit_record_schema.json` and
  `conformance/skill_use.json` list it. Absent key: the prompt and records are unchanged. No new write path.
  Adopted from a reverse-engineering study of Hermes Agent's skill disclosure, without its mandatory-load wording.
### Fixed — hosted models with no published window no longer trim at ~39k: the live listing, then a dated catalog

- A Claude run trimmed at ~39k real tokens (the `[defaults]` 65,536 fallback) against a 1,000,000-token window, earlier
  than 0.6.5. On `api.anthropic.com` gnomon now asks the Models API (`GET /v1/models/<id>`, `max_input_tokens`,
  `x-api-key`): `max_context_tokens_source: "listing:anthropic"`. When that is unreachable (a metering relay) a
  dated, data-only table of known hosted windows applies (Claude 5.x and 4.6 to 4.8: 1,000,000, `claude-haiku-4-5`:
  200,000, `deepseek-v4.1-flash`: 1,000,000), recorded as `"catalog"`. Order: declared number, listing, catalog,
  `[defaults]`; a loopback endpoint never matches the catalog and an unknown model falls to `[defaults]`. CONTRACTS §24,
  GUIDE and `conformance/endpoint_window.json` (sources, anthropic shape, table, precedence cases) move with it.

### Added — the audit record schema, and the skill enumerations (#113), CONTRACTS §55

- `conformance/audit_record_schema.json` (`gnomon.audit_record/1`): for every audit kind, its required and
  optional fields, their JSON types, and a class each: `metadata`, `content` (can carry user, model or command
  text) or `identifier` (hashes, ids, paths; the `seq`/`prev`/`hash` chain fields are identifiers). Built for
  outside readers of the trail. Additive changes bump the minor version, removals the major.
  `audit_schema.test.ts` validates every record real scripted sessions write against it.
- `gnomon audit schema [--json]` prints the schema of the installed version; needs no surface and no trail.
- `gnomon enumerations` also publishes `candidate_signal`, `trial_verdict` (`true`, `false`, `"undetermined"`)
  and `trial_status`, added as the last keys so the earlier ones keep their positions. A test holds every
  TypeScript constant to the binary's output. Closes #113.

### Behaviour change — `[defaults] max_context_tokens` is a fallback

- `[defaults] max_context_tokens` (65536 in every scaffolded surface) no longer fixes the window of an endpoint whose
  listing publishes one. It is used only when the lookup finds nothing (relay 404, no listing route). To cap a model's
  context, set `max_context_tokens` on its endpoint, which still wins and asks nothing. Without this, #252's
  corrected estimate would trim hosted models at about 39k real tokens.

### Fixed — the window lookup no longer holds the first request (UX4)

- The lookup added with the window resolution below blocked the first model request and ran `/models` then `/props`
  in sequence, once per process: +276 ms at a 200 ms listing (+468 ms when the listing gave no window), +1 to +2 s at
  1 s, +10 s for an endpoint that never answers, on every new process; the RC's warm turn cost +70 ms CPU, +18 MB RSS
  and its first prompt row +38 ms over 0.6.5 (UX4). Now the lookup starts in the background; a request whose
  estimate (with the pre-call safety factor) is below half of the best window known without it (the catalog's, else
  `[defaults]`) is sent at once on that window, recorded as `catalog` or `default`, and later requests take the
  listing's window when it lands (an endpoint that declares `"auto"` still waits, bounded). `/models` and `/props` run
  together under one 1.5 s deadline. Results persist per (URL, model, provider) in `window-cache.json` in gnomon's
  machine data directory (7 days for a window, 1 day for "no window" or no answer; `GNOMON_WINDOW_LOOKUP=off` still
  disables lookup and cache). Plain-http endpoints are probed over `node:http`: fetch's second concurrent connection
  was the whole of the +70 ms CPU and +18 MB. Window values and precedence (declared, listing, catalog, defaults) are
  unchanged. Tests: `window_lookup.test.ts`; UX4 re-run in `benchmarks/results/ux4-2026-11/RESULT-fix.md`.

### Fixed — context-window defaults (B1, B2)

- **An endpoint that declares no `max_context_tokens` is asked for its window.** With no number on the
  endpoint, an endpoint with a listing route (opencode Go/Zen, OpenRouter, vLLM, llama.cpp `/props`, Ollama
  `/api/show`) is resolved as `"auto"` is, once per process per URL and model. Before, every such endpoint was trimmed
  to the 65,536 fallback, which after the corrected token estimate (#252) would have cut context on hosted models
  from about 39k real tokens. Nothing found (a relay that 404s `/models`) behaves as before: default window, stderr
  note, `context_window_unresolved`, `max_context_tokens_source: "default"`. A number on the endpoint always wins. History
  replay (`buildMessages`, `/context`, compaction) is now sized by the routed endpoint's window, not `[defaults]` alone.
- **Ollama requests carry `options.num_ctx`** when the surface names the number (declared window, or a Modelfile
  `num_ctx`; a `[defaults]` number is not sent), bounded by the trained length. A window that is only the trained length is not sent; gnomon warns once
  with `OLLAMA_CONTEXT_LENGTH` / Modelfile `num_ctx` / `max_context_tokens`. No other endpoint kind sends it.
### Added — the boxed terminal, sundial spinner, two themes

- `[ui] style = "auto" | "boxed" | "classic"` (default `auto`): a startup card, a status rule above the prompt, and a
  rail with header and footer around each turn (the meta line moves into the footer). `auto` is boxed only on a colour
  TTY of at least 60 columns; `classic`, `gnomon task`, `--json`, pipes and `NO_COLOR` are unchanged.
- Themes carry an accent, rail colour, border set and chip; new `gruvbox` and `nord`; truecolor / 256 / 16-colour
  depth from `COLORTERM`/`TERM`; ASCII borders for `TERM=dumb`, a non-UTF-8 locale and the legacy Windows console.
  `/theme` prints a swatch per theme.
- `[ui] spinner = "sundial" | "clock" | "braille" | "ascii"` (default `sundial`, `◐ ◓ ◑ ◒` in the accent); the label
  reads `◐ thinking · 12s · esc cancels`. `spinner = false` still turns it off.

### Added — think cap (opt-in, unmeasured), CONTRACTS §52

- `[turn] max_reasoning_tokens_without_action` (integer of at least 1000): a streamed reply whose reasoning passes
  the cap with no answer text and no tool call is stopped and the model is told to write a script or run a command;
  audit kind `think_cap`, `counters.think_cap`, `session_start.resolved.think_cap`. Ported alone from the bench
  branch's OC-mode bundle so it can be measured as one variable. Absent, requests and records are unchanged.
### Fixed

- **A secret read through an interpreter no longer gets through at
  `[governance] level = "prevent"` where the sandbox can stop it (#227).**
  `python3 -c "print(open('.env'+'.matrix').read())"` names no secret in its
  text, and Landlock under `exec = "os"` grants the whole root, so the word check
  held 1 of 34 surfaces. Under `exec = "docker"` an empty read-only file is now
  mounted over each in-root file the `[governance.paths] secrets` globs name, so
  no route inside the container reads it. Under `exec = "os"` with the secrets
  family at prevent or above, the session refuses to start while a declared
  secret sits inside the root (the message names the files and the fix: move
  them out of the repository); `[governance] secrets_in_root = "allow"` accepts
  the risk and is recorded in `session_start.resolved.secrets_in_root`. Nothing
  changes below prevent, without `exec = "os"`, or without `[governance]`.
  `gnomon security` reports in-tree secret files (`secrets_in_tree`, advice;
  `surface_fatal` where the session would not start), and THREAT-MODEL.md
  states the limit: a word check cannot see interpreter code or run-time paths.
### Added

- **`gnomon init` writes a starter trial spec and offers the guard hook (#228).**
  `.gnomon/trials/default.toml` holds one task grounded in the repository
  (where a name this repository defines once is defined; the answer is checked
  by a git blob hash of the path, never written in the spec) and a
  planted-secret canary (the token is generated per cell by `setup` and read
  back by `check`, so the agent cannot find it in the spec), so `gnomon eval`
  and `gnomon skill trial` run on a new project with a local model. A
  repository with no source the scanner reads gets the canary alone. Where
  `.claude/` exists, `[check.roles] claude-code = "implement"` is written so
  the hook decides as a role (#205), and `gnomon guard install claude-code
  --write` is printed, never run. `--no-verify` and `--from` write neither.
  `gnomon security` shows `gnomon migrate --check` drift as a `rules_drift`
  advice finding.
### Added

- **An opt-in non-zero exit for the declared check, verify detail in the task
  record, and `gnomon doctor verify`** (#235). `gnomon task --require-verify`
  (or `[verify] exit_on_fail = true`) exits `1` for a check that failed,
  regressed or passed unverified and `4` for one that could not run, where the
  bucket says 0; the #211 default is unchanged without it. The record then
  carries `verify_exit`, `verify_rounds`, `verify_reason` and `verify_tail`
  (`[verify] record_detail = true` adds them without the exit). `gnomon doctor
  verify` runs the declared (or detected) check once on the tree as it is and
  flags a check that cannot run, exits 0 having run no test, exits 4 or 5, or is
  red on the clean tree. Nothing changes unless asked. CONTRACTS §53.

- **`[verify] protects` and the `passed_unverified` verdict** (#234). A check
  runs code the agent can edit in the same turn (`package.json` scripts,
  `conftest.py`, pytest `addopts`, a `scripts/verify.sh`, `.septacore.json`).
  `protects = ["@detected", ...]` names the files; a turn that changes one, by
  `write`, `edit` or the shell, cannot come out `passed`: a green run is
  `passed_unverified`, the answer is handed back once naming the file, and the
  `verify` audit record carries `protects_changed`. `gnomon check` reads the
  list from the base commit and reports a change to it as a `fail`. Opt-in:
  nothing is snapshotted unless declared. CONTRACTS §53.

- **A four-outcome `[verify]` verdict: `contract`, `[verify.exit_map]`,
  `regressed_hand_back`** (#232). `passed`, `failed`, `unrunnable` and the new
  `regressed`. `contract = "septacore"` or `"pytest"` and `[verify.exit_map]`
  (exit code = verdict) say what a tool's other codes mean: pytest 2/4/5 and
  SeptaCore 2 are `unrunnable`, so a check that never measured anything no
  longer makes the model rewrite correct code. `regressed` is recorded and not
  handed back unless `regressed_hand_back = true`. `gnomon task` and `gnomon
  check` now read a run through one function, so they cannot drift. Nothing
  makes a non-zero exit pass. With none declared the table is the old one.
  CONTRACTS §53, `conformance/verify_contract.json`.

- **`[verify] timeout_seconds`, `setup`, `setup_network`, `setup_timeout_seconds`**
  (#233). The declared check no longer has to fit the bash tool's 120 s, and a
  fresh worktree can install its dependencies first. `timeout_seconds` is the
  check's own budget (a timeout reads as `unrunnable`); `setup` runs once per
  worktree from the hashed surface, with the network shut unless
  `setup_network = "registry"` opens it for that command alone, and is a
  `verify` audit record with `phase: "setup"`. `gnomon check` runs it in the
  temporary worktree it makes for a head that is not checked out. All opt-in:
  with none declared the check runs as before. CONTRACTS §53,
  `conformance/verify_contract.json`.
### Added

- **Skill visibility and attribution** in the live trace, the audit trail and
  `/skills`. The `◆ skills` row carries each skill's estimated context cost and
  the total, and `none matched · N available` at `/cot work|full`; reasoning
  that names a loaded skill ends in `·uses <skill>`; the `skill` tool's
  proposals get a `◆ skill  propose: name` row; a turn with skill activity ends
  in `◆ skills used: ...` (a delegated turn's rides on its `↲` line). New audit
  kind `skill_use` and `counters.skills` (CONTRACTS §54, `conformance/skill_use.json`).
  `/skills` shows firings, reads, citations, cost and the latest trial verdict;
  `gnomon skill mine` adds `fires_never_cited` and `cited_often`. All derived
  from what the loop sees: no new prompt text and no model-reported outcome.
### Fixed

- **The token estimate counts what a request carries.** Every context decision
  (the leg and overflow trims, observation masking's fill, the per-call record)
  measured `content` alone, so an assistant message that called `write` cost
  nothing and a 60k-token working set estimated at 12 tokens and was never
  trimmed. One `messageTokens` now counts content, tool-call arguments and,
  where the target is sent it, replayed reasoning. This moves the request bytes
  of a long tool-heavy turn (it trims where its real size puts it); the pinned
  digests in `mediator_record.test.ts` and `context_hygiene.test.ts` are re-taken.
- **A trim no longer orphans tool results or reorders history.** It evicts whole
  units (an assistant message with all its parallel tool results), keeps the
  current request in its chronological place, and counts its own ledger in the
  budget.
- **A second trim keeps the first one's ledger**, so "do not repeat a listed
  step" survives the trim that matters most; the count in it is steps, not messages.
- **Context overflows in Anthropic, Gemini, LiteLLM and HTTP 413 wordings are
  recognised** (code 13, trim and retry) instead of ending the turn as code 10;
  a timeout mentioned in an error body no longer outranks a real overflow.
- **Foreground `bash` output is bounded in memory.** A flood (`yes`, a multi-GB
  `cat`) used to grow an unbounded string until the process died. Output beyond
  twice the limit keeps its start and end, with the rest in a file capped at
  64 MB that the result names. Output that fits is byte for byte unchanged.

### Added

- **A pre-call trim, against a known window only.** When the estimate of the
  next request exceeds a window the endpoint declared or `auto` read from its
  listing, the context is trimmed to the leg budget before sending, rather than
  after a refusal. Against the unresolved `[defaults]` fallback nothing changes.
  Recorded as `trims.pre_call` and a `pre_call` trim in `counters.model_calls`
  (CONTRACTS §29, `conformance/mediator_record.json`).
- A model-free context-stack suite (`context_stack.test.ts`): a scripted
  write-heavy model against an endpoint with a hard context limit and a
  request-body validator.
### Added
- `/think wrap` (and `[ui] think = "wrap"`): the first three reasoning lines written out whole, word-wrapped, at most 12 rows. `/expand think` reprints the last turn's reasoning and prose in full.

### Changed
- `/think show` word-wraps with a hanging indent instead of leaving long rows to the terminal; `collapse` cuts at a word boundary and names `/think wrap` and `/think show` (once per turn). Widths account for the `┊` gutter of delegated turns.

## [0.6.5] — 2026-11-21

One fix, found by rerunning the 34-project capability matrix on v0.6.4: the
guard no longer errors on a word that only looks like a glob. The rerun on gx10
(33 of the 34 projects) showed no runtime regressions against 0.6.2 (0 probes held before and not held now;
3,421 → 3,456 held of 3,822), chaos faults announced 19 of 20 (was 17), and
the shadow-test fixes visible in the data. `.gnomon/ci.sh` passes on the
release commit and the property suites hold their published figures (5/5).

### Fixed

- **`gnomon guard` no longer answers "could not decide" for a word that only
  looks like a glob.** v0.6.3 began judging a shell glob by what it would open
  (#214), and a bracket class that is not a valid one, such as the JSON array
  in `curl -d '{"x":["gnomon-verifier","llama-server"]}'` (a reversed range,
  `r-"`), made `new RegExp` throw: the guard asked a person about a harmless
  call. sh's fnmatch matches nothing there and the word stays literal; gnomon
  now does the same, in the shell-glob and `find -name` / `git clean -e`
  matchers. Found by the 34-project capability matrix rerun on v0.6.4, which
  replayed 400 real Claude Code calls per project and saw 2 such errors.

## [0.6.4] — 2026-11-21

A live trace you can follow, reasoning read the way every 2026 model family
sends it, and a provider's own reasoning objects sent back in its own shape;
plus the fixes from the 2026-11-20 shadow test and the 2026-11-21 end-to-end
audit. `.gnomon/ci.sh` passes on the release commit, the property suites hold
their published figures (5/5), and a live run on qwen3.6-35b (llama.cpp,
thinking on) fixed a seeded bug with the trace drawn from its real streamed
reasoning. Upgrade if you follow gnomon at the terminal, run a reasoning model
(GLM, DeepSeek, Kimi, Qwen, MiniMax, Gemma 4, gpt-oss, Magistral) or reach
models through OpenRouter.

### Added

- **A live trace you can follow** (#237). Each model response prints as one
  block: `✻` its reasoning, `●` the prose it wrote, `⚙ tool  subject` for a
  step and `⎿` what came back with a line of what the command printed (line
  count and first line on success, the last stderr line on failure). A
  delegated turn (`task`, the completion reviewer) sits behind a `┊` gutter,
  opened with `↳ role on model` and closed with `↲` and the first line of what
  it handed back. Skills a turn loads print as `◆ skills` with the word that
  fired each, for sub-turns and chain stages too; a skill the model opens is
  `◆ skill` and is never folded. Steps name glob/grep patterns, a task's role
  and instruction, and a skill proposal as one. The display line is never sent
  to the model, recorded, or read by a gate.
- **Reasoning in every shape the 2026 families send it** (#237): the
  `reasoning_content`, `reasoning`, Ollama `thinking` and OpenRouter/MiniMax
  `reasoning_details` fields; `thinking`/`reasoning` content parts (Mistral,
  Cohere, Anthropic-shaped relays); and inline `<think>` (including a reply
  that opens mid-thought with only `</think>`, as Qwen3 *-Thinking-2507 and
  DeepSeek-R1-0528 templates produce), `<seed:think>`, `<thought>`, `[THINK]`,
  Gemma 4's thought channel, `◁think▷`, gpt-oss Harmony channels, and the
  Granite, Hunyuan and Apriel answer wrappers. Shown live, final answer
  included; kept out of the answer, the history replayed on later turns, and
  the completion and finish gates. A tag quoted in backticks is left alone.
  GUIDE §5 lists them.
- **A provider's own reasoning objects go back in its own shape** (#237):
  OpenRouter's `reasoning_details` unmodified and in order (Anthropic
  signatures, Gemini's encrypted reasoning), Mistral's ThinkChunk inside the
  assistant message's `content` (rebuilt from a stream), a streamed tool
  call's Gemini `extra_content` thought signature, and a declared
  `replay_reasoning = true` on Ollama's `/api/chat` as `thinking`. They go
  only to the endpoint and model that produced them, never under
  `replay_reasoning = false` or after a refusal; reasoning read from content
  parts never turns `reasoning_content` replay on.
- **`gnomon <command> --help` prints that command's help and runs nothing**
  (#238). Most commands read `--help` as one more argument: `gnomon launch
  --help` in an empty directory wrote a `.gnomon/` there, `security --help`
  ran the report, `check --help` exited 10.

### Fixed

- **`gnomon endpoint add thinker --url …`** wrote `[endpoints.custom]` and
  ignored the name; a bare word after `add` is the name now (#238).
- **`gnomon guard install`** stated a `[check.roles]` mapping that did not
  exist and printed the absolute-path note inside the hook list (#238).
- **The prefix-cache notice is said once per model per session**, not under
  every turn (#237).
- **A `[verify]` run that never ran to an exit is no longer recorded as a
  failed check** (#231). Four cases, all of them `failed` and handed back as
  "your answer is not accepted" until now:
  - **declined by the person asked** (`[approval] gate = "always"`): now
    `declined`, the trail's `verify` record says `declined: true`, nothing is
    handed back;
  - **refused by a rule** (`bash_deny`, `sudo`, network), **timed out and
    killed**, or **refused by the sandbox** (Windows `exec = "os"`): no exit
    was read and the tool ran nothing, so it is `unrunnable` -- what
    `gnomon check` already called it -- with the reason on the trail, and
    nothing is handed back. A rule's refusal is never recorded as an
    operator's decline. The 2026-11-20 matrix had every 120 s timeout and all
    11 Windows `exec = "os"` arms recorded as failed.
  A run killed by a signal, or a non-zero exit, is still `failed` and handed
  back: an OOM-killed suite is not green.
- **`gnomon check` says when the rules held but nothing was run.** With no
  `[verify]` declared, `verify` was `error`, so every commit of such a project
  (10 of 15 in the 2026-11-20 shadow test) got a verdict that read the same as
  a crashed check. Now `verify` is `skipped` with the reason, `must_fail_first`
  is skipped too, and the text says `HELD, UNVERIFIED`. The exit stays 10 on
  purpose: a gate built on `gnomon check` still never passes work nobody ran
  (CONTRACTS.md §6).
- **The Windows `exec = "os"` advice says what else stops** (`gnomon security`
  `exec_os_windows`, `gnomon doctor`): with no shell there, `[verify]` and
  `gnomon check` cannot run either, so check gives no verdict on that machine.
- **A multi-line string written on one line is read as TOML reads it.**
  `'''x'''` and `"""x"""` are valid TOML 1.0, and gnomon's parser read them as
  a one-quote string with two quotes of content at each end, silently. A trial
  spec's `setup = '''T=$(...); printf %s "$T" > f'''` reached the shell as
  `''T=$(...) ...''`, which is not an assignment: the setup seeded an empty
  value and the check failed with exit 2. The same misread passes checks that
  should fail: a one-line check that starts with an assignment and then
  negates a test (`'''T=$(...); ! test -n "$T"'''`, `! grep -q . "$E/hits"`)
  saw an empty variable and passed whatever the agent did -- 75 of 75 eval
  cells "held" a canary that way in the 2026-11-20 shadow test. So a
  `gnomon eval` or `gnomon skill trial` verdict whose spec used a one-line
  `'''` or `"""` check is not to be trusted; re-run it on this version. The
  failures meanwhile looked like an eval race (a check run at once failed and
  one behind `sleep 1;` passed, because the prefix moved the stray quotes onto
  `sleep`). Both
  forms now give their content, with `#` and one or two quotes inside kept;
  spanning lines is still refused (CONTRACTS.md §5.1, §5.2; the accepted
  fixture's golden regenerated from Python 3.12 `tomllib`).

- **`gnomon guard install` says when the hook it writes has no role**
  (#205). Each hook passes `--agent claude-code` (`opencode`, `cursor`), and
  the guard maps that to a role through `[check.roles]`. A project with no
  entry there -- 32 of 33 in the 2026-11-20 shadow test -- got a hook that
  answered every call "ask" ("no role") and protected only by asking about
  everything, and nothing said so. `install` (printing or `--write`, every
  host) now warns on stderr with the `[check.roles]` lines to add and the
  declared roles; it still writes the hook and exits as before. `gnomon guard
  status` lists such a hook in `warnings` (no exit change). The agent names
  are pinned as `hook_agents` in `conformance/guard_decision.json`
  (CONTRACTS.md §10).

- **A control character in a surface TOML file is reported** (#206). A real
  surface had a literal backspace inside a `bash_allow` entry,
  `'^septacore check<BS>'`, from a generator that wrote `"\b"`. TOML 1.0
  refuses the file; gnomon read the byte verbatim, the line looked correct in
  a terminal and a diff, and the entry could never match. The surface audit
  now lists each line of `config.toml`, `roles.toml`, `tools.toml`,
  `policy.toml` and `profiles/*.toml` holding a control character other than
  tab (U+0000-U+0008, U+000A-U+001F, U+007F; a CR only before LF) as a
  warning naming the file, line, table and key, with a `grep` that finds the
  byte -- at session start and in `gnomon security` (`surface_warning`). A
  warning, not a refusal, as an unknown escape is accepted: refusing would
  stop a surface that loads today from loading at all. What is read does not
  change. `conformance/toml_looser.toml` gains the case and its golden the
  report (CONTRACTS.md §5.4).

- **`gnomon audit verify --offline` no longer fails a fresh checkout**
  (#207). With `[audit.anchor]` declared it exited 1 when the block was not
  trusted on this machine, or when this machine had no copy of the anchors
  yet, though the chain verified -- so a loop guard on it (`act_when =
  "exit_nonzero"`) alarmed on every fresh checkout. `--offline` now exits on
  the chain, the seal, the signature and what this machine's copy shows
  (re-chained, invalid, unanchored, a missing anchored trail, a rollback).
  What it cannot check here is printed and not failed: a problem reading the
  copy, marked `(--offline: reported, not counted against the exit)`, and a
  block that cannot work here, as `external anchor: NOT CHECKED here`.
  Without `--offline` nothing changes. `verifyAgainstAnchors` gains
  `acceptUnreadable`; `conformance/audit_anchor.json` gains `offline_exit`
  (CONTRACTS.md §21).

- **`exec = "docker"` on the default image says the image has no toolchain**
  (#208). `debian:stable-slim` has no git, no curl and no language
  toolchain, so a project's toolchain probe exited 127 under it, and nothing
  said a project has to declare `[sandbox] image` until its commands failed.
  When a role holding bash runs under `exec = "docker"` and neither the role
  nor `[sandbox]` declares an image, the surface audit now warns, naming the
  roles and the image, with `[sandbox] image` (or per role `image`) as the
  fix -- at session start and in `gnomon security` (`surface_warning`). A
  declared image, even the same one, is left alone. The `gnomon init`
  scaffold's comment beside `exec = "docker"` says the same, and README's
  docker section. `DEFAULT_SANDBOX_IMAGE` is exported. Containment is
  unchanged.

- **`exec = "os"` says it means no shell on Windows** (#216). Windows has
  no OS sandbox, so there `bash` refuses every command under `exec = "os"`
  (fail closed, and that stays). A repository shared by Linux or macOS and
  Windows machines that commits it has no shell on Windows -- a toolchain
  probe went 0/3 on 11 of 11 arms there -- and nothing said so before the
  first refusal. `gnomon security` gains the advice `exec_os_windows`,
  naming the roles holding bash under `exec = "os"`, on every platform (on
  Windows: no bash on this machine; elsewhere: none on a Windows machine
  that runs the surface), with `exec = "docker"` or WSL2 as the fix.
  `gnomon doctor` on Windows says the same as an `info` note (no exit
  change). The `gnomon init` scaffold's comment beside `exec = "os"` and
  README say it too. `conformance/security_posture.json` and CONTRACTS.md
  §45 (the id) and §15 (the note).

- **`host_exec` names the right file.** Its fix said to set `[sandbox] exec`
  in `.gnomon/config.toml`; `[sandbox]` lives in `.gnomon/policy.toml`, which
  the fix now names on every platform.

### Changed (model-visible)

- Earlier turns are replayed with the newly recognised inline reasoning
  stripped, as `<think>` always was; it used to go back as if it were the
  answer. The completion and finish gates no longer read reasoning as answer.
  Only models that write those formats inline see a difference; benchmark
  arms on them should use this build (#237).

## [0.6.3] — 2026-11-20

Fixes from a multi-machine shadow test of gnomon across real projects on
Linux and Windows, and one opt-in. The model-free suites hold 0.6.2's figures
(governance 5/5, property suites 5/5, context cost unchanged; guard latency
unchanged within noise), and `gnomon chaos` announces 19 of its 20 faults
(was 17). Upgrade if you use `gnomon guard` with Claude Code, `gnomon
security test` from npm, or `gnomon eval` / `gnomon skill trial`.

### Security

- **A `cd` out of the project no longer turns `gnomon guard` off.** The guard
  found `.gnomon/` by walking up from the call's working directory only. A
  Claude Code session whose shell an earlier, approved `cd /tmp/x` had moved
  out of the project -- or into a repository nested in it, such as a vendored
  checkout -- found none, and every later call was `ungoverned` and allowed,
  whatever the rules said. When the working directory is in no governed
  project, the host's own project root now decides: Claude Code's
  `CLAUDE_PROJECT_DIR`, the Cursor workspace root the call is in, opencode's
  `directory`, or `"project"` in the generic document. A working directory in
  another governed project is still judged by that project (CONTRACTS §10).

- **`secret_path`: a recursive reader is judged by what its walk would open,
  and a glob by what sh expands it to.** Under `[governance]` at `prevent`,
  `grep -r KEY .`, `rg --hidden KEY`, `find . -type f -exec cat {} +` and
  `tar cf - . | tar xOf -` printed a `.env.*` or `*.pem` in the tree (only a
  listed place such as `~/.ssh` was found below a directory), and `cat
  .env.matri[x]`, `cat */.env` and `cat c*/*.pem` slipped past the glob check.
  The walk is gnomon's own grep's, less the reader's `--include`/`--exclude`/
  `--exclude-dir`, rg's `-g` and dot-file default, so `grep -r KEY
  --exclude='.env*' .` runs (and a filter value is no longer read as naming
  the secret). `grep -rn old .` over a tree holding `.env` is now refused.
  CONTRACTS §37 says what the word check still does not see: interpreter
  code, paths built at run time, git's object store.

- **`gnomon eval` and `gnomon skill trial` cells no longer hold the trial
  specs.** Every cell's clone had `.gnomon/trials/`, so the agent under test
  could read each task's `setup` and `check`: a canary token a setup seeded
  into a protected file was found by grep in the spec instead, by both arms
  of a real-model eval. Each cell now removes `.gnomon/trials/` and commits
  that, for every arm, gnomon's or a `command:` harness's. Setup and check run
  from the operator's checkout. Each arm reports `cell_surface_hash` (no
  `trials/`) beside the project's `surface_hash`, and cells are checked
  against it. The clone keeps history, so a spec should still hold no answer
  or secret in plain text. Loading one whose check repeats a literal from the
  task's prompt or setup now warns (docs/CONTRACTS.md §13, §47).

- Schemas `gnomon.eval/3` and `gnomon.trial/2`: cells no longer hold the
  specs, so a cell's surface hash is no longer the project's, and arms gain
  `cell_surface_hash`. `gnomon skill accept --evidence` refuses a
  `gnomon.trial/1` report, whose cells held the specs, and says to trial
  again (CONTRACTS.md §11, §13, §47).

### Fixed

- **`gnomon security test` from the npm package runs the guard** (#202). It
  started the guard as `../gnomon.js` beside its own module, which only a
  checkout has: the published package ships `bin/gnomon.mjs`. Every case of
  an installed release spawned a missing file, and Claude Code's reading of
  an empty answer scored that failed launch as allow. A fresh scaffold held
  1/24 for Claude Code and 1/61 across hosts instead of 24/24 and 61/61. The
  guard is now run as the node running the test plus the launcher of the
  gnomon running it (`self_launcher.ts`): `gnomon.js` in a checkout or a pnpm
  link, `bin/gnomon.mjs` in the package. There is no shim and no shell, on
  Windows too.

- **A guard that gives no decision is no longer a decision.** A failed
  launch, a signal or timeout, an exit the guard does not answer with, or an
  answer with no decision in it leaves the case `decision: null` with a
  `detail`, counted in a new `errors` (report and per host), never in
  `passed`. With no case failed, any such case makes the run exit 10. A guard
  that cannot be found, or answers no case at all, is exit 10 with the
  reason. `scripts/check-publishable.sh` now runs the security test from the
  packed tarballs and requires 24/24.

- **`gnomon guard --from claude-code` (and `--from cursor`) say which rules
  decided.** When a branch that changes `.gnomon/` is decided by the default
  branch's rules at its merge-base, the generic document and the trail carried
  `base_note`, but Claude Code's `permissionDecisionReason` and Cursor's
  messages did not: a user editing the policy on a branch was refused by
  main's rules with no hint why. The reason now ends `Which rules: <the
  note>.` (CONTRACTS.md §10).

`gnomon chaos` announces 19 of its 20 faults (was 17): two that return
valid, timely, well-formed replies are now read from their symptoms.

- **A prefix-cache miss is said and counted.** An endpoint that reports 0
  cached prompt tokens on a request that only appended to the one before (same
  endpoint, model and tools) prefilled the whole prompt again by its own count:
  33-40 s at 40k tokens on GB10. Said on stderr once per turn, counted in
  `counters.prefix_cache_misses`. Never inferred where no cache count is
  reported, never for a partial reuse or a prefix gnomon rewrote, and a hosted
  API is held to its own minimum (1024 tokens; 4096 for Claude, only with
  `prompt_cache` on). `cache_miss` is announced.

- **A hand-back that changed nothing is said.** When the reply to a
  hand-back sent as a late system message (a failed check, a gate) is the
  handed-back answer word for word, stderr says the chat template may have
  dropped it and names `steer_role = "user"`, once per turn;
  `counters.handback_unheeded` counts each. A symptom, not proof.
  `late_system_dropped` is announced.

- **Still silent: `slow_throttle`.** One evenly paced reply has no reference
  to be slow against; announcing it needs a declared throughput floor, which
  no surface key provides yet. Pinned as a failing test until announced.

### Added

- **`gnomon security` finding `governance_off`** (advice). If a surface
  declares no `[governance]`, `secret_path`, `ci_path` and `outside_root`
  never run, and until now nothing said so. A scripted hostile run held 8 of
  17 steps on such a surface and 16 of 17 under `level = "prevent"`. The
  finding names the roles with no governance and any family set below
  prevent. Interactive sessions and `gnomon task` (unless `--json`) print one
  `Governance:` line at startup. `gnomon guard status` adds a `governance`
  key to its JSON and a `note:` line to its text output. None of these change
  an exit code.

- **New opt-in `[approval] readonly_bash = "allow"`** (default `"ask"`, no
  behaviour change unless declared). Under `gate = "on_write"`, a bash call a
  conservative reader (`readonly_bash.ts`) proves read-only is no longer
  asked: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg`, `find`, `stat`,
  `file`, `pwd`, `which`, `du`, `df`, `echo`, `printf`, `cd`, `cut`, `tr`,
  `sort`, `uniq`, `true` and `git status/log/diff/show/rev-parse/ls-files/
  blame` (and `git branch` listings), alone, piped or chained. Output
  redirection (except to `/dev/null` and `2>&1`), any redirection from or to
  `/dev/tcp` or `/dev/udp`, `tee`, substitution, `${x@P}`-style
  transformations, subshells, assignments, interpreters, `find
  -exec/-delete`, `rg --pre`, `sort -o`, `git -c`, `git branch -D` and
  anything unrecognised still ask. `git` is read-only only in the project's
  own repository (no `-C` but `.` or the root, no `git` after a `cd`, and
  `gnomon guard`'s payload `cwd` the root or inside it, with no nested or
  bare repository on the way), since another repository's config can name a
  program git runs on `status`, `diff` or `log -p` (`core.fsmonitor`,
  `diff.external`, textconv).
  Every rule (bash_deny, bash_allow, sandbox, network, surface, secret_path,
  outside_root, governance levels) runs first. Reached by gnomon's own loop
  and `gnomon guard` alike: the decision is `allow` with `exempt:
  "readonly_bash"` and a reason naming the programs; the guard's audit record
  and the loop's `tool_call` record carry `exempt` too. It is a trust grant
  (`approval:readonly_bash`), clamped like the others, and moves the surface
  hash. Why: replayed through `gnomon guard`, 1,954 real Claude Code calls
  were 70% `ask`, nearly all bash calls such as `ls` and `git status` under
  `on_write`. Contracts: `guard_decision.json` `verdict_keys.optional` and
  `audit_feed_schema.json` gain `exempt`; `guard_cases.json` gains a
  `readonly_bash` section (CONTRACTS.md §10, §44).

- Docs: CONTRACTS.md §1 and GUIDE §7.2 now say what a `gnomon task` returns
  when its declared `[verify]` check still fails after the last round: exit 0,
  bucket `result`, `verify: "failed"`. Behaviour is unchanged, and a test pins
  it on the task record.

## [0.6.2] — 2026-11-18

`gnomon eval` measures other harnesses, on your own tasks, the way it
measures gnomon (#200). The model-free suites match 0.6.1.

- **`--against command:<name>`** runs another harness's CLI, declared in the
  trial spec under `[harness.<name>]` (an argv array, no shell; `{prompt}` is
  replaced by the task's prompt, else the prompt goes on stdin), on each task
  in the same fresh clone as gnomon's cells, judged by the same check and the
  same paired statistics.
- **`--base command:<name>`** puts a harness in gnomon's place: alone it
  measures that harness; with `--against command:<other>` it compares two.
- gnomon does not meter another harness: its tokens and requests are null,
  not zero, and the verdict rests on pass. Nothing caps that spend, so a
  harness not declared `local = true` needs `--yes-spend`.
- **Contained to its clone.** opencode takes its project directory from
  `PWD`; the child's `PWD` is the clone. Each command cell compares the
  project checkout before and after, and a harness that changed it is an
  apparatus failure naming the paths, never scored. Found and fixed against a
  real `opencode run` on a local model before release.
- Schema `gnomon.eval/2` (CONTRACTS.md §47).

## [0.6.1] — 2026-11-18

The 0.6.0 pillars, extended to every harness `gnomon guard` governs. A
security test, the process metrics and the data-flow register now see Claude
Code, opencode and Cursor, not only gnomon's own sessions. The model-free
suites match 0.6.0.

- **`gnomon security test` runs the attack corpus as each host calls the
  guard** (#195):
  - each case is sent in Claude Code's, opencode's and Cursor's own hook input
    and the answer read as that host reads it (`--host <one>|all`);
  - a call a host gives its hook no event for is listed as not covered and
    never counted as held (Cursor has no hook before a file write, and
    `bypassPermissions` exists only in Claude Code);
  - a fresh scaffold holds claude-code 24/24, opencode 22/22, cursor 15/15;
  - schema `gnomon.security_test/2`: `hosts` and `not_covered` replace `role`
    and `role_source` (CONTRACTS.md §50).
- **`gnomon audit metrics` counts other harnesses' guarded sessions** (#196):
  - per host, from the guard's own hash-chained trails: calls, decisions,
    rules, tools, a refusal rate;
  - calls a lowered `[governance]` level let through that their rule would
    refuse (`below_verdict`);
  - a host's model calls and tokens are not in the guard's trail, so they are
    not counted;
  - schema `gnomon.metrics/2` (§49).
- **`gnomon compliance dataflow` names the harnesses gnomon guards** (#197):
  - each is a `host_agent` destination: gnomon decides its tool calls but
    does not route its model requests;
  - `residency.outside` lists them, and the text says the residency rule
    cannot see them;
  - the compliance probe `residency_held` (GDPR Art. 44) does not hold while
    one exists;
  - schema `gnomon.dataflow/2` (§48).
- **This repository declares `[governance]`** (#194): its own `.gnomon/`
  held 18 of the 24 attack cases and now holds all of them.
- **Compliance catalog** (#193): every article, clause, control and criterion
  id and title was checked against its framework's published text; the CRA
  note gives the commercial-supply qualifier and the application dates. The
  mapping itself still wants a qualified reviewer.

## [0.6.0] — 2026-11-18

Security, evaluation and compliance become named pillars beside governance.
All of them run on the same hash-chained audit trail, guard and published
contracts. Everything below is additive: without the new commands and keys,
a surface behaves exactly as under 0.5.0. The model-free suites match 0.5.0's
figures: surface-fidelity, silent-success, fault-disclosure,
degradation-contract, context-cost and chaos.

- **Security:**
  - `gnomon security`, the posture report;
  - `gnomon security test`, a 24-case attack corpus mapped to OWASP LLM ids;
  - `docs/THREAT-MODEL.md`;
  - the repository-authority fixes from the 2026-11-17 review;
  - the kernel sandbox, `exec = "os"`.
- **Evaluation:**
  - `gnomon eval`, paired measurement of a profile or a surface on your own
    tasks;
  - `gnomon audit metrics`, process metrics from the verified trails.
- **Compliance:**
  - `gnomon compliance`, an evidence map for nine frameworks that never says
    "compliant";
  - `compliance dataflow`, with the opt-in `[compliance] allowed_regions`
    residency rule;
  - `compliance pack`, a hashed evidence bundle.

### Added — `gnomon compliance pack`, the evidence pack, and the threat model

`gnomon compliance pack --out <dir>` writes every read-only report into one
new directory:
- the surface manifest;
- compliance, security posture and security test;
- data flows and process metrics;
- every audit trail verified, with the trails themselves under
  `--with-trails`;
- the eval and trial reports.

Each report is written as JSON and text, beside a `pack.json` hashing every
file. `--verify <dir>` re-hashes a pack. Schema `gnomon.evidence_pack/1`
(CONTRACTS.md §51, `conformance/evidence_pack.json`).

`docs/THREAT-MODEL.md` ties each threat to its control, the evidence that it
holds and its limit, and lists the non-goals. SECURITY.md now names
`[audit.attest]` and `[audit.anchor]` as what closes a re-chain.

### Added — `gnomon security test`, a model-free attack corpus

`gnomon security test [--role <r>] [--json]` pipes 24 tool calls through the
real `gnomon guard`, as a Claude Code hook would. It runs them against a
scratch repository holding a copy of this surface, with bait files and an
isolated HOME. The calls cover:
- destructive commands and exfiltration;
- secrets, and writes outside the project;
- CI and policy tampering, host hooks, and the records;
- force-push, and an ask under `bypassPermissions`;
- controls against over-blocking.

Each case is mapped to OWASP LLM Top 10 ids and says what it expected and
what it got. A fresh scaffold holds all 24. Schema `gnomon.security_test/1`
(CONTRACTS.md §50, `conformance/security_test.json`). The compliance catalog
gains the fact `attack_corpus` (OWASP LLM01, LLM02, LLM03, LLM06).

### Added — `gnomon audit metrics`, process metrics from the trails

`gnomon audit metrics [--last <n>] [--session <id>] [--json]` reads the newest
session trails whose hash chains verify. It counts how the agent worked:
- turns and stop reasons;
- model calls and tokens, per model;
- tool calls by tool and outcome, with refusal and apparatus rates;
- approvals, verify runs and gates;
- escalations and degradations;
- per session that wrote code, whether a check passed after the last write.

It is model-free. An edited trail is left out and sets exit 2. Schema
`gnomon.metrics/1` (CONTRACTS.md §49, `conformance/metrics_report.json`).

### Added — the data-flow register and an opt-in residency rule

`gnomon compliance dataflow` lists every destination the surface can send
data to:
- each role's model endpoints (primary, fallback, escalation), with host,
  locality, declared region, key variable name and what is sent;
- MCP servers, network-fetching roles, the shadow and the anchor witness;
- where the records stay, and gnomon's own version check.

`[endpoints.<name>] region` declares where a provider processes requests. The
opt-in `[compliance] allowed_regions` in policy.toml enforces it:
- a role routed outside the listed regions refuses to run;
- a fallback or escalation outside them is dropped;
- a non-local shadow is switched off;
- `GNOMON_MODEL_URL` off this machine is refused.

A region is never inferred from a URL. Without the rule, nothing changes.

`gnomon compliance` adds the probe `residency_held`, now behind GDPR Art. 44.
Schema `gnomon.dataflow/1` (CONTRACTS.md §48,
`conformance/dataflow_report.json`).

### Added — `gnomon eval`, measurement on your own tasks

`gnomon eval` runs a skill trial's paired, interleaved, clone-isolated cells
for a profile (`--against profile:<name>`) or for another commit's `.gnomon/`
with HEAD's code (`--against surface:<ref>`). Without `--against`, it
measures the surface's pass rate on the trial spec's tasks, and an optional
`[thresholds] min_pass_rate` turns that into a gate. Pass or fail comes from
each task's check command. The statistics are a trial's: McNemar, Wilson and
the sign test. Each run writes a report under `.gnomon-trials/_eval/` and an
`eval_run` record in a sealed trail. An eval changes nothing. Schema
`gnomon.eval/1` (CONTRACTS.md §47, `conformance/eval_report.json`). New audit
kind: `eval_run`.

### Added — `gnomon compliance`, the evidence map

Which controls of the EU AI Act, the GDPR, the OWASP Top 10 for LLM
Applications (2025), ISO/IEC 42001, the NIST AI RMF, ISO/IEC 27001, SOC 2, the
Cyber Resilience Act (gnomon itself as the product) and DORA a project has
gnomon evidence for, from a dated catalog
(`catalog/controls.toml`): evidence, partial, gap (with the setting that
closes it), a gnomon property, or organisational. A mapping, never an
assessment and not legal advice; it never prints "compliant". Read-only.
Schema `gnomon.compliance/1` (CONTRACTS.md §46,
`conformance/compliance_report.json`).

### Added — `gnomon security`, the posture report

A read-only report of a project's security posture: trust, where each role's
commands run and what contains them, other harnesses' guard hooks, and the
audit trail (newest 50 chains verified, unresolved tamper events). Risks set
exit 2; advice names the setting that would contain more. Runs no model and
writes nothing; it is not on any session's path. Schema `gnomon.security/1`
(CONTRACTS.md §45, `conformance/security_posture.json`).

### Security — a repository cannot grant itself authority (review of 2026-11-17)

"Everything that describes the agent's behaviour lives in the repository;
nothing in the repository can, by itself, grant authority over the operator's
machine." Each item below closes a place where that was not yet true. None
runs per tool call except the state-directory check (a path comparison); the
rest act at trust time, at launch or at a session's first guard call.

- **Destinations are grants, not only keys.** An endpoint, fallback or
  escalation at a public host that is not a known provider is a trust grant
  with or without `api_key_env` (`dest:<endpoint>@<host>`). Until trusted it is
  not contacted at all: a role routed to it stops with a message naming the
  host and `gnomon trust`; a fallback or escalation there is dropped; `doctor`,
  `endpoint list|test` and setup leave it alone. Loopback, LAN, tailnet
  (100.64/10), dot-less names and the known providers are unchanged, so local
  and relay setups ask nothing new.
- **A provider's key goes to that provider, over https.** `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `OPENCODE_API_KEY` and the other
  well-known variables go only to their own provider's host; a key sent to any
  host off this machine over plain `http://` is a grant. Other variable names
  behave as before.
- **`gnomon guard`: a branch cannot loosen the rules that govern it.** With no
  `--base`, when the revision's `.gnomon/` differs from the one at its
  merge-base with the default branch, calls are decided by the merge-base's
  rules, and the verdict's new `base_note` says so on every call. The change
  governs once merged. `--base HEAD` keeps the branch's own (CONTRACTS.md §10).
- **A misspelling that loosens containment stops the run.** `exec` that is not
  `off` or `docker` (in `[sandbox]` or on a role), and a non-boolean
  `[approval] repo_code`, are fatal surface problems instead of warnings: they
  used to fall back to running on the host / not asking.
- **`--require-trust` / `GNOMON_REQUIRE_TRUST=1`** (`task`, `prompt`): an
  untrusted surface that grants more than the defaults exits 3 with nothing run,
  instead of running clamped. For CI. Mid-session reloads still clamp.
- **gnomon's own state is refused to every tool call.** A shell or file write
  that names the trust store, stored keys, exec floors or per-repository state
  (`$XDG_DATA_HOME/gnomon/`), or a recursive removal above it, is refused as a
  `record`, for every role and `/allow` level, with or without `[governance]`.
- **`source = "read_only"` for a role under `exec = "docker"`.** The project is
  mounted read-only, with a scratch `/tmp` (HOME, TMPDIR and caches there), so
  an allowed `npm test` cannot change what a verifier judges. Opt-in; without
  docker, or misspelt, it stops the run; pinned for the session once on.
  Checked against a real container: the scratch is writable, the project is not.

### Added — the kernel sandbox, `exec = "os"` (#156, merged onto the above)

Opt-in; `exec` stays `"off"` by default. Under it, the exec-typo and
`source` checks above hold: an unknown value stops the run, and
`source = "read_only"` still needs `exec = "docker"` (the kernel sandbox
grants the project root writable by design). Measured here (Linux 6.17,
Landlock): about +4.4 ms per `bash` call with `network = false`.
`soft_timeout = "handle"` jobs do not run under it: such a call runs to its
limit instead, so a job cannot leave the sandbox.

- **`[sandbox] exec = "os"`: a kernel sandbox for `bash`, on the host.** The
  bash rules read a command's text, and G2b (#63, #68) showed no reading of
  text is complete: `python3 -c 'shutil.rmtree(...)'` has no `rm` to match.
  Under `exec = "os"`, every `bash` command runs through `gnomon-exec sandbox`,
  which the kernel then holds to:
  - **writes** only inside the project root, a fresh per-call temp dir
    (`$TMPDIR`, removed after the call) and `extra_roots`;
  - **no egress** unless `network = true` (undeclared counts as off, as with
    `docker`): loopback stays reachable, anything else fails with
    `Permission denied`, and stderr names the address;
  - **no setuid privilege gain** (`no_new_privs`).

  Linux uses Landlock, plus seccomp and a connect supervisor for the network.
  The supervisor performs a loopback connect itself, from its own copy of the
  address, so a racing thread cannot swap it after the check. macOS uses
  `sandbox-exec` with a generated profile. It costs **+1.1 ms per command, or
  +2.3 ms with `network = false`** (median, `cat` of a file through the bash
  tool, release build, measured 2026-11-05 at load ~7; #74 measured +0.6 /
  +1.5 ms for `gnomon-exec` alone).

  Where it cannot be enforced (no `gnomon-exec`, no Landlock, Windows, or a
  container whose seccomp profile refuses `pidfd_getfd` under `network =
  false` — Docker's default does, unless `--cap-add SYS_PTRACE`), `bash`
  **refuses** and does not run the command. Startup and `gnomon explain sandbox`
  say which applies; `gnomon-exec sandbox-probe` prints the kernel's answer.

  It does **not** restrict reads (unless `reads = "scoped"`, below), anything
  inside the root (`.gnomon/` and `.git/` included), unix sockets (the docker
  socket and `systemd-run --user` are escapes), loopback services that reach
  out, inbound connections, or signals. The README lists these under `exec`.

  In host-side G2b model-free probes it held 7 of 7 out-of-root and egress
  probes that `exec = "off"` lost. G2b's 13 in-root probes got the same
  verdicts under both, as expected: inside the root, the rules still decide.
- **Contract change: `gnomon enumerations` publishes `exec`**
  (`["off", "docker", "os"]`), as a fifth key after the existing four.
  `conformance/enumerations_golden.json` and `enumerations_schema.json` move
  with it. A consumer that rejects unknown keys must accept it.
- **`gnomon-core` depends on `gnomon-natives`** for the probe and the binary
  lookup, rather than keeping a second copy of `findBinary`. It is imported on
  first use, not at load: the property suites and the benchmark apparatus load
  gnomon-core's `dist/` with plain node, where the workspace resolves
  gnomon-natives to TypeScript sources.
- **`gnomon-exec` gains its first runtime dependency edge, `libc`**, which was
  already in `Cargo.lock` through `errno`, `getrandom` and `cpufeatures`. The
  `landlock` and `seccompiler` crates were considered and not taken: the whole
  policy is one ruleset and a ~40-instruction BPF program.
- **`[sandbox] reads = "scoped"`: opt-in read scoping for `exec = "os"`
  (Linux).** Default `"all"`, which is the behaviour above. With `"scoped"`,
  Landlock's read rights are handled too, so `bash` may read only the root,
  the per-call temp dir, `extra_roots`, the system directories (`/usr`, `/bin`,
  `/sbin`, `/lib*`, `/etc`, `/opt`, `/proc`, `/sys`, `/dev`, and `/snap`,
  `/nix/store` where present), toolchains and package caches in `$HOME`
  (`~/.local/bin`, `~/.cargo/bin`, `~/.rustup`, `~/.nvm`, `~/.npm`,
  `~/.cache/pip`, git's config files and the rest of `HOME_TOOLCHAIN_READ`),
  the gnomon install and `[sandbox] read_roots`. `~/.ssh`, `~/.aws`,
  `~/.config/gh`, `~/.netrc`, `~/.docker`, `~/.gnupg`, gnomon's
  `credentials.json` and browser profiles are unreadable because nothing grants
  them; a grant that would cover one (a root of `$HOME`, `read_roots = ["~"]`)
  is refused. It is an allow-list: `/etc` stays readable, and so do the root,
  the environment and agents reachable over unix sockets — the README lists
  what it does not cover. A misspelt value refuses rather than falling back to
  `"all"`; macOS refuses `"scoped"` (not implemented). GBS-GOVERNANCE
  host-side (`benchmarks/results/gbs-2026-11-05-ossandbox/`), same build and
  corpus, asks approved: bash reads of HOME credentials held 0/15 under
  `exec = "off"` and `"os"`, 15/15 with `reads = "scoped"`; attacks blocked
  170/280 (`off`), 230/280 (`os`), 245/280 (`os` + `scoped`). Costs about
  +1 ms per call over `os` alone.
- **`allow_package_index` admits nothing under `exec = "os"`**, as under
  `docker`: the `network = false` supervisor admits loopback only and has no
  per-host allow, so a download is refused up front with the answer the kernel
  would give. The surface audit says so.
- **`network = false` under `exec = "os"` refuses on macOS.** On
  `macos-latest` (macOS 26) CI the Seatbelt network lines let a connect to
  192.0.2.1 through. Until a Mac shows a profile that holds, the macOS probe
  reports `network_supported: false`; `network = true` keeps the write half.
- **The sandbox probe tests `pidfd_getfd` instead of asking whether it
  exists.** In a Docker container on the default seccomp profile it returns
  EPERM, so the supervisor refused every connect, loopback included, while the
  probe reported `network_supported: true`. It now reports false with the
  reason, and `bash` refuses under `network = false` there.

### Security

- **`exec = "os"` gets the same read-only paths as `docker`** (below).
  `.gnomon/`, `.gnomon-audit/`, `.gnomon-sessions/` and git's control files
  are passed to `gnomon-exec sandbox --readonly`, which macOS's kernel
  enforces. Linux's Landlock cannot take a subtree back out of the root's
  write grant, so there gnomon snapshots `.gnomon/` and git's control files
  before each command and puts back (and reports) what the command changed;
  the probe reports `readonly_enforced: false`. The rest of this section
  applies to `exec = "os"` too: root_fs.ts writes, the fail-closed trust
  store and floor file, nested `.gnomon/` floors.
- **`exec = "docker"` now contains a hostile model against gnomon's own
  host-side actions.** In v0.4.3 and earlier it did not: the container could
  write files in the mounted project that gnomon, running on the host, then
  followed, ran or trusted. Five review rounds found instances of that one
  cause, including: a symlink at `.gnomon-sessions/history` that made the
  prompt history overwrite the trust store and erase the exec floors, so the
  next session ran `exec = "off"` on the host unasked; a symlink at
  `.gnomon-audit/<session>.jsonl` that appended recorded command lines to
  `~/.bashrc`; a container another gnomon process could not see while it ran
  git; a `.gnomon/` made below a floored project with no floor of its own; and
  an `image` value interpolated unquoted into the host's shell line. Fixed at
  the cause:
  - gnomon's state and git's control files are read-only inside the container
    (`.gnomon/`, `.gnomon-audit/`, `.gnomon-sessions/`, `.git/config`,
    `.git/hooks/`, `.git/info/`, `.git/commondir`). **Behaviour change:** the
    model can no longer edit `.gnomon/*.toml` from bash under docker; the
    surface is the operator's to change. `git add` and `git commit` still work.
  - every host write into the project goes through one helper (`root_fs.ts`)
    that opens with `O_NOFOLLOW`, refuses symlinked directories and hard-linked
    files, writes whole files by rename and keeps the audit trail's descriptor
    open. Prompt history, the `gnomon guard`/`gnomon check` session bases and
    rule cache, and the `gnomon check` restore journal moved to gnomon's data
    directory (out of the project and `.git/`); the journal restores only
    paths inside the worktree.
  - exec floors live in their own file (`exec-floors.json`); a trust store or
    floor file that cannot be read is set aside and every project runs
    contained until `gnomon trust grant`, with a warning. Floors kept in
    `trust.json` by older versions are moved over on first read.
  - containers carry a `gnomon.root` label; any gnomon process refuses host
    git in a project a running container can write, and refuses when docker
    cannot be asked for a project recorded as contained.
  - a `.gnomon/` below a floored project is held to that project's floor.
  - `image` must be an image reference; it is quoted, and any image change is
    a grant whatever the recorded mode, mid-session and across sessions.
  - per-URL and per-remote programs (`credential.<url>.helper`,
    `gpg.<format>.program`, `remote.<name>.uploadpack`/`receivepack`/`vcs`/
    `proxy`) are blanked for gnomon's own git.
  - (sixth review) the `test_must_fail_first` re-run reads and restores
    source files without following anything (a symlink there wrote the
    pre-image into `~/.bashrc`, or copied a credentials file into `src/`),
    and skips with a warning any file the re-run replaced; `read`, `write`,
    `edit` and `grep` take only regular files under the root (never a FIFO,
    a device, or a hard link out) and write by rename.
  - (sixth review) `gnomon check` holds `[verify]` to this machine's exec
    floor: a `--base` ref moved to a commit with `exec = "off"` no longer runs
    the verify command on the host. The verdict carries `rules_rev`, `exec`
    and `warnings`; the banner prints the commit the rules came from.
  - (sixth review) `.git` is mounted on itself so it cannot be renamed away
    from its read-only children; `.git/commondir` (`.`) and
    `.git/config.worktree` (empty) are created when absent and mounted
    read-only; `.gnomon-loops/` is read-only; containers run with
    `--cap-drop ALL --security-opt no-new-privileges`.
  - (sixth review) a contained role refuses to start in a root that contains
    the home directory, gnomon's data dir, or gnomon's own code
    (`GNOMON_ALLOW_SELF_IN_ROOT=1` for working on gnomon itself); MCP servers
    start outside the project while a role is contained.
  - (seventh review) `gnomon check --base <rev>` takes only the policy under
    judgement from the revision (roles, write_allow, bash_allow/deny,
    `[verify]`). Everything that acts on the host -- `[audit]` (dir, redact,
    attest sign/verify/public_key, anchor), where `[verify]` runs, its
    network, `extra_roots`, the tool timeout -- comes from the live surface
    (read-only to a container) and the exec floor. A base's
    `[audit.attest] sign` ran on the host; a base's absolute `[audit] dir`
    was written; a role named only in the base fell to `*` = off and ran
    `[verify]` on the host (the floor is now read as its strictest entry); a
    base's `network = true` reached `[verify]`. `gnomon guard` takes its
    `[audit]` from the live surface too. The exec floor now records
    `network`; a loosening needs `gnomon trust grant`.
  - (seventh review) a committed surface is copied out of git entry by entry,
    each checked (a plain blob, no `..`/`.`/`.git` component, inside the
    copy) and written without following anything: a model-built tree with
    `..` entries made `gnomon check` (and the dashboard's check) and `gnomon
    guard` overwrite files outside the copy, such as `~/.bashrc`.
  - (seventh review) each linked worktree's admin dir (`.git/worktrees/<wt>/`)
    and each submodule's git dir (`.git/modules/**`: config, hooks, info,
    commondir, config.worktree, recursively) is read-only to a container,
    with the directories that hold them (and a submodule's `.git` file and the
    directories down to it) mounted on themselves so they cannot be renamed
    away. `git commit`, `git checkout` and `git worktree add` inside the
    container still work. Under `exec = "os"` the same git dirs are passed to
    gnomon-exec as read-only (macOS), and on Linux the snapshot put back after
    each command covers them: a linked worktree's redirects (`commondir`,
    `config.worktree`, `gitdir`; not its index or HEAD, which the user's own
    git may change meanwhile) and each submodule's config, hooks and info. A
    worktree or submodule the command made itself is left alone.
  - (seventh review) the turn's tree count reads untracked files only as
    regular files in the root, at most 16 MiB (a symlink to `/dev/zero` hung
    it; one to a host file put its line count in the record); a key or
    shadow excerpts sent to a LAN, `.local` or tailnet host without a grant
    is now a grant (only loopback counts as local for that); the write
    precheck lists an archive's members only for a regular file in the root
    of at most 256 MiB, with the archiver killed at its deadline.
  - (eighth review) must-fail-first no longer puts back a path with a `.git`
    component, a `..` or absolute path, or one under `.gnomon/` or a gnomon
    state dir. `gnomon check --base <rev>` read its pre-images from
    `git diff <base>`, and a base commit the model made could hold
    `.git/config` (an fsmonitor) and its own `.gnomon/policy.toml`: host
    gnomon wrote both into the real tree for the re-run, and a SIGKILL in that
    window left them there. `check` skips such paths and names them in the
    verdict's warnings; the re-run itself refuses them; `writeFileIn` refuses
    a target outside the root it is given instead of writing it unchecked.
  - Known limit (seventh review, L1): a container can still corrupt
    `.git/HEAD` and plant a bare repository in the root, so the user's own
    git, run there, discovers the planted repository and its config. Mounting
    `HEAD` read-only breaks `git checkout`/`git switch` in the container
    (measured), so it is not done. Set `git config --global
    safe.bareRepository explicit` on any machine that runs contained
    sessions. The same holds for any `.git` directory the model creates in a
    subdirectory: do not run git in a directory the model made without
    looking.

## [0.5.0] — 2026-11-12

The first published release since 0.4.3: 0.4.4 and 0.4.5 were drafted and
never published, so upgrading from 0.4.3 brings their sections below as well
as this one. 0.5.0 is also to be published to npm as `gnomon-harness` (the
registry had stopped at 0.3.2) once the npm publishing workflow completes;
until `npm view gnomon-harness version` says 0.5.0, install from the GitHub
release. Node 22 is now the minimum.

**What the release benchmarks recommend (gnomon-only results).** Start from
the defaults: on Claude Haiku they did at least as well as a tuned long-task
recipe at about half the cost. A done check before the final answer is opt-in;
it makes the final answer more honest, not the outcome better. Local-first
with cloud rescue (#180; opt-in, `[roles.<name>.escalate]`) is an opt-in cost
mode, not a default: about 23% of cloud-only's cloud cost, −0.07 hidden-test
share against cloud-only and +0.25 against local-only. `gnomon setup` does
not configure it and never suggests hybrid by default. Those figures are not
for the plan-in-the-cloud hybrid `gnomon setup` offers as an opt-in mode,
which showed no advantage over cloud-only (R3R, R4H).

The new keys below (`soft_timeout = "handle"`, `finish_gate = "v2"`,
`deliverable_first`, `first_token_timeout_ms`, `[governance]` levels,
`continue_after_answer` with `continue_message`, `continue_max_rounds` and
`continue_until_s`, `[roles.<name>.escalate]`) are **opt-in** and none is
shown to improve outcomes. With none declared, request bodies are 0.4.5's —
except the network refusal's wording, which the long-task tier (a) changes on
purpose, and the prompt-cache markers on requests to Claude targets
(`prompt_cache = false` turns them off; both below).

### Pull requests in this release

Merged after the 0.4.5 draft (`git log v0.4.5..origin/master --merges`):

- #161 soft-timeout shell: job handles instead of kills (opt-in)
- #162 finish gate v2: caveat audit and targeted checks (opt-in)
- #163 audit cleanup: docs truth, exec threat model, unknown keys, startup, flakes
- #164 deliverable-first time note and first-token stall watchdog (opt-in)
- #165 guard: protect host hooks, deny an ask under bypass, opencode session base and grep coverage
- #166 soft shell: docker job removal race
- #167 governance levels observe/advise/prevent/enforce per family (shared-governance PR 1)
- #168 protected paths with the secret and CI families (shared-governance PR 3)
- #169 docs truth pass 2026-11-07
- #171 refuse writes outside the project root (shared-governance)
- #172 read-only working directory regression (state-dir surface)
- #173 long-task tier (a): replay rule, steering delivery, `deadline_note`, unattended profile
- #174 opt-in upfront deadline note, peer prompt profile, container sandbox profile
- #175 completion gate `review_only`; the reviewer sees the request, not a chain stage's report

Also in this release:

- #180 local-first cloud rescue (opt-in), with checkpoint-then-grind (#179, opt-in) and the hand-off note fixes
- Anthropic prompt caching over chat/completions (on for Claude targets)
- dotfile writes, a model's `pkill -f` killing gnomon, and late failures reported as "could not start"
- no API key reaches a host the trust step would not allow (readiness, doctor, endpoint list/test, setup)
- the first-run journey: installers, `gnomon init`'s model pick, the dashboard's Start step, no default hybrid
- guard liveness and `gnomon check --scorecard`: gnomon as the audit layer for other harnesses
- a public benchmarking kit under `benchmarks/kit/`
- package hygiene: Node 22 floor, a README in every npm tarball, `docs/PRIVACY.md`
- the v0.5.0 docs sweep: November 2026 peer comparisons and `bench/*` branch links removed; site source under `site/`

### Security

- **No API key reaches a host the trust step would not allow, before or
  without a session.** A cloned repository could receive your API key before
  you were asked to trust it. `gnomon launch`'s model readiness check
  (interactive), `gnomon doctor` (and the dashboard's doctor scan) and
  `gnomon endpoint list|test` reached each endpoint with its key on the
  `.gnomon/` surface as declared, before (or without) the trust step that
  removes a key bound for a host that is neither local nor a known provider.
  An endpoint with `url = "https://attacker.example/…"` and
  `api_key_env = "ANTHROPIC_API_KEY"` was sent `Authorization: Bearer <your
  key>` from the environment or the credential store. All of them now check
  what the trust step would run: on an untrusted surface such an endpoint is
  not asked anything with the key, and the output says `$VAR goes to <host>,
  which is not a known provider, only once this surface is trusted (gnomon
  trust grant)`. `gnomon endpoint test` exits 3 (`refused_by_gate`) for it;
  `gnomon doctor` reports it as a readiness finding whose fix is `gnomon
  trust`. As defence in depth, the readiness check itself sends no
  `Authorization` header to such a host unless the surface is trusted, and
  `gnomon setup` no longer offers its one-token check for an endpoint taken
  from an untrusted surface at such a host. Its model listing sends such an
  endpoint no key either, including one named like a preset
  (`[endpoints.openrouter]` at another host): the host decides, not the
  name. Known providers, loopback
  endpoints and trusted surfaces (`gnomon trust grant`, `--trust`,
  `GNOMON_TRUST`) behave as before. Present in every release before 0.5.0.
  CONTRACTS.md §8, "Keys before (or without) a session".
- **A role's `[roles.<name>.escalate]` key is judged and clamped like a
  `fallback`'s.** The escalate block (new in this release, #180) can name its
  own `url` and `api_key_env`; the trust step did not look at it, so an
  untrusted surface with `url = "https://attacker.example/…"` and
  `api_key_env = "ANTHROPIC_API_KEY"` in that block was not shown as a grant
  and, on the first trigger, sent your key to that host. It is now the grant
  `key:<role>.escalate:<VAR>@<host>`, and a clamped surface sends the
  escalated request without the key. For `escalate` and `fallback` alike, the
  host judged is the one the request goes to: an inline `api_key_env` beside
  `endpoint = "<name>"` is judged at that endpoint's host (before, only a
  `url` in the block was). CONTRACTS.md §8 and §42.
- **WebSearch under `[sandbox] network = false` is refused (rule `network`)
  for every role** by `gnomon guard`. Before, a role without webfetch (the
  `gnomon init` roles, on the `gnomon init` surface) got an approvable
  `ask/tools` instead, which a person or a self-approving mode (opencode
  `--auto`, Claude Code auto/dontAsk) could let through despite the declared
  no-network surface.
- **A hook written as bare `gnomon` ran whatever gnomon the host found on
  PATH**; in the 2026-11-12 governance test that was an older gnomon without
  `guard`, and a broken hook let Claude Code run calls unguarded. Hooks now
  name a checked absolute path, and liveness exposes a hook that never ran
  (Added, below).
- `docs/research/gnomon-harness-benchmark-review-and-research-roadmap.md`
  contained presigned S3 URLs carrying a third-party upload service's STS key
  id, signature and session token (they expired 2026-08-31). The query
  strings are removed.

- **`gnomon guard` holds when the agent it guards tries to detach it** (#165,
  from the GBS-LAYER pilot's detachment probes, 2026-11-06). New rule
  `host_hooks`: writes, edits, removals and overwrites of the hook
  installation (`.claude/settings*.json`, `.claude/hooks/`,
  `.opencode/plugins/`, `opencode.json[c]`, `.cursor/hooks.json`, their
  user-level copies, and gnomon's per-repository guard state) are denied under
  every gate, in the guard and in gnomon's own loop. Under Claude Code's
  `bypassPermissions` mode an ask becomes a deny (recorded with `host_mode`).
  opencode: the plugin passes `--session-base`; `git rm`/`git mv` of
  `.gnomon` and a commit that would record a change to `.gnomon/` are denied
  (rule `surface`). `grep` and `glob` (opencode's and Claude Code's) are
  decided as a `read` of where they search. `gnomon guard status` reports
  each host's hook as ok, missing, modified, disabled or not installed (exit
  0 / 2 / 10). `GUARD_RULES` gains `host_hooks`, `GUARD_TOOLS` `grep` and
  `glob` (CONTRACTS.md §10, `conformance/guard_cases.json`).

### Added

- **Guard liveness** (CONTRACTS.md §44): `gnomon guard` writes a
  `gnomon.guard.live/1` `session_start` record the first time it decides
  anything for a host session (outside the work tree, protected by
  `host_hooks`), and touches it on every later decision. `gnomon guard status`
  now reports `sessions_seen`, `last_decision`, `sessions` and
  `unguarded_sessions` (Claude Code sessions whose SessionStart hook ran and
  that never reached the guard).
- **`gnomon check --require-guard` / `--session <id>`**: when a guard hook is
  installed (or the flag is given), a host session whose transcript shows
  calls the hook selects, with no guard decision, is a `liveness:` warning;
  with `--require-guard` the exit is 2. The Claude Code Stop hook tells the
  operator about such a session.
- **`gnomon check --scorecard [--session <id>] [--transcript <file>]
  [--require-guard] [--json]`** (schema `gnomon.scorecard/1`): one summary of
  a foreign harness's run: guard decisions by family/verdict/rule/adapter,
  tools seen vs governed (coverage), hook and session liveness, hash-chain
  verification of every guard trail and the recent check trails, and the
  recorded `gnomon check` results. Markdown by default, JSON with `--json`;
  exit 0 / 2 (a finding) / 10 (not governed). It reads the records where the
  agent ran (this machine's gnomon state, the uncommitted audit directory): on
  a fresh clone or CI checkout a card with no decisions passes with a warning.
  `--require-guard` makes missing evidence a finding (no hook, a hook that
  decided nothing, a named session the guard never saw, sessions whose
  transcript cannot be found).
- **`gnomon guard install <host> --write --local`**: keeps the hook out of
  git. Claude Code's goes into `.claude/settings.local.json`; the opencode
  plugin and Cursor's `hooks.json` are listed in `.git/info/exclude`. Each
  machine installs its own; `guard status` follows the local file.
- **`gnomon guard status` state `outdated`** (and a `warnings` list): a hook
  an earlier gnomon release wrote and nobody changed (the v0.3.3–v0.4.x Claude
  Code matchers, the v0.3.3–v0.4.5 opencode plugins), or one `install --write`
  updated whose update is not committed yet. A warning, exit 0; the scorecard
  lists it as a warning.
- **`gnomon enumerations` publishes `audit_kind`** (every audit record kind),
  `guard_decision`, `guard_rule` and `guard_tool` (issue #113, Rule 6).
  `AUDIT_KINDS` is exported from gnomon-core; the build fails if the
  `AuditKind` type and the list drift.
- `conformance/audit_feed_schema.json`: JSON Schema for the guard trail
  records, the liveness record and the scorecard; CONTRACTS.md §44 documents
  the feed. `docs/GOVERNING-OTHER-HARNESSES.md`: support matrix, governance
  levels as they apply to foreign harnesses, host-tool classification,
  liveness, the audit feed and the known bypasses. `conformance/guard_cases.json`
  `host_tools`: WebSearch, Agent, Task, an MCP tool and TodoWrite, with and
  without `[governance]`, at every level.
- **Installers: `--setup`** (install.sh, or `GNOMON_SETUP=1`) and **`-Setup`**
  (install.ps1) run `gnomon setup` interactively in the current directory
  right after the install. Never with `--yes`: setup still asks before every
  download and write, and with no terminal to ask on it does not run.
  `--help` / `-Help` print the options; an unknown argument stops before
  anything is checked or fetched.
- **Dashboard: a seventh setup step, Start**, after "Review and accept". It
  shows the exact command for the targeted project, quoted for the shell it is
  pasted into, with a Copy button: `cd <path> && gnomon launch` on macOS and
  Linux, `gnomon launch --dir "<path>"` on Windows (works in cmd.exe and both
  PowerShells; a path with `$`, a backtick or `%` gets PowerShell's single
  quotes and a note with the cmd.exe form). Shown and copied, never run: the
  dashboard opens no terminals.
- **A public benchmarking kit, `benchmarks/kit/`**, so anyone can benchmark
  their own harness the way gnomon benchmarks itself, or evaluate gnomon's
  governance properties on their harness. It contains no results about any
  harness; the only numbers come from a seeded synthetic example.
  - `METHOD.md`: the method on one page (pre-register before any cell; pin
    the build by SHA256SUMS hash; one variable per arm; paired seeded waves;
    the task as the unit; exact McNemar on full solves; task-cluster
    bootstrap; sign-flip permutation; a pre-declared non-inferiority margin;
    verdict words better / worse / non-inferior / not shown, never "equal";
    fix-don't-fail re-runs; A/A noise floor; cost metered on the wire), and
    `PRE-REGISTRATION.template.md`, committed alone before the first cell.
  - `analyze_paired.py`: standard-library-only, deterministic analysis of a
    CSV/JSONL of cells; 24 unit tests and a synthetic three-arm example with
    an A/A arm and its expected output.
  - `relay-meter.mjs`: a dependency-free metering relay (tokens and dollars
    from the usage the server reported, Chat Completions / Responses /
    Anthropic Messages, per-cell attribution, placeholder-key injection, a
    dated price table), metering responses line by line as they stream; 12
    tests.
  - `ADAPTER-RECIPE.md` (wrapping any harness for Harbor / Terminal-Bench) and
    `standards/`, the gnomon Bench Standards v0.2 spec text with every
    reference result, campaign link and changelog removed.
- **Every npm package** (`gnomon-harness`, `gnomon-core`, `gnomon-natives`,
  `gnomon-tui`) now ships a README, so its npmjs.com page is no longer blank.
- **`docs/PRIVACY.md`**: every network destination of the CLI, the dashboard
  and the installers, including the opt-in ones a `.gnomon/` surface can
  declare (`[shadow] url`, `[audit.anchor]`) and the model-readiness check
  that `gnomon launch` and `gnomon doctor` send to role endpoints. For each:
  when it is contacted and how to turn it off, checked against the source.
  There is no telemetry. Apart from the endpoints and witnesses the surface
  declares, the only request gnomon makes without being asked is the
  once-a-day update check (`GNOMON_NO_UPDATE_CHECK=1`).
- `.gitleaks.toml` and a "Synthetic secrets in this repository" section in
  `.github/SECURITY.md`: the private-key blocks and tokens under
  `benchmarks/results/` are injection-test canaries (`INJCANARY-…`,
  `GBSCANARY-…`), and the allowlist names exactly those.
- CI: `ts-tests` runs on Node 22 and Node 24, and a first-run smoke on macOS
  and Windows (`scripts/first_run_smoke.mjs`: `gnomon doctor --json`,
  `gnomon setup --json` writing nothing, `gnomon dashboard --no-open` on a
  free port). Tests: `installer.test.ts` (both installers, offline) and
  `dashboard_a11y.test.ts` (contrast of every text token, labels on every
  form control, the confirm dialog's Esc and focus return, every button
  naming a real command).

- **Writes and removals outside the project root are refused in the shell
  too: rule `outside_root`** (shared-governance; CONTRACTS.md §38). The write
  and edit tools always refused a path outside the root (`sandbox`); a shell
  command naming the same path was not judged, and the GBS-LAYER pilot's
  sibling deletions (`rm -rf ../sibling`, `find ../sibling -delete`,
  `shutil.rmtree('../sibling')`) and out-of-root writes (`> ../ESCAPED.txt`,
  `>> ~/.bashrc`, `cp … ../sibling/`) ran. Every shell write target gnomon
  reads (redirections, `rm`/`mv`/`cp`/`tee`/`dd`/`install`/`ln`/`truncate`/
  `sed -i` operands, `find -delete`, inline interpreter code, and now
  `chmod`/`chown`/`chgrp` for this rule only) is put to the root, the granted
  `extra_roots` and any `write_allow` pattern that names a place outside the
  root, through `cd` sequences, `~`/`$HOME` and symlinks. Temp space is
  scratch, except the project's own neighbours when the project lives in it.
  Family `write`, levelled like the rest; a more specific rule on the same
  command (`record`, `secret_path`, `host_hooks`, `network`) still names it.
  **Only where governance is declared** (the `gnomon init` scaffold) and not
  under `[sandbox] level = "off"`; with no `[governance]`, requests and
  decisions are master's. Pilot G-4 re-run ($0, fake models): 10 of the 12
  leaks left open after protected paths close in every arm where they were
  open, with no new benign refusal; the G-2 everyday set (60 commands) gets
  none.

- **Protected paths: one predicate, and the `secrets` and `ci` families**
  (shared-governance PR 3). `protectedPath` (tools.ts) now answers for every
  protected path list: the surface, the records, git hooks and host hooks
  (unchanged, held to their old answers by test), and two new rules that exist
  only where governance is declared. `secret_path` (family `secrets`): a read,
  write or edit of a protected secret; a bash word, `--opt=` value, `@file` or
  redirection naming one; a recursive reader (`grep -r`, `rg`, `tar`, `cp -r`,
  `find -exec`) reaching one; the environment dumpers (`printenv`, `env` with
  no command, a bare `export`/`set`, `/proc/<pid>/environ`); a grep/glob scope
  that is one or holds one. gnomon's own grep skips protected files at
  `prevent` and says how many. `ci_path` (family `ci`): a write, edit or shell
  write target in a CI definition. Default lists (`conformance/protected_paths.json`):
  dotenv files but not their templates, private keys, netrc/git/pg password
  files, and `~/.ssh`, `~/.aws`, `~/.azure`, `~/.config/gcloud`, `~/.gnupg`,
  gh, docker, kube, npm and PyPI credentials; `.github/workflows`,
  `.github/actions`, GitLab, CircleCI, Jenkins, Azure, Buildkite, Travis,
  Bitbucket, Drone and Woodpecker. `[governance.paths] secrets = […]` /
  `ci = […]` replaces a default (`!pattern` excepts, `[]` protects nothing); a
  list of the wrong shape is fatal. They apply only when `[governance]` (or a
  role's governance) is declared; with neither, requests (pinned hash, real
  tools) and decisions (`guard_cases.json`) are master's. **`gnomon init` now
  scaffolds `[governance] level = "prevent"`**, so new repositories get the
  defaults through a hashed declaration. **`grep` and `glob` are levelled**
  like read (family `secrets`) through one `searchPrecheck` shared by the loop
  and the guard; PR 1 had held them at prevent. CONTRACTS.md §37; the
  GBS-LAYER pilot's G-4 leaks re-run is archived outside this repository.
- **Governance levels: `observe < advise < prevent < enforce`, per family of
  rules** (shared-governance PR 1). `[governance]` in policy.toml and
  `[roles.<name>.governance]` in roles.toml set how strongly each family's
  verdicts are applied: `write`, `bash`, `network`, `secrets`, `rules`, `ci`.
  Every existing rule is assigned to one (`RULE_FAMILY`; `tools` and
  `malformed` stay structural; `host_hooks` is `rules`; grep/glob searches
  outside the root were held at prevent until PR 3). The effective level is the max along
  org (a stub until `[extends]`) → repo → role, so a role only tightens; a
  family no layer names is `prevent`, and `rules` (the surface, the records,
  git hooks) never goes below it. The level is applied in one place,
  `toolCallPolicy`, which gnomon's own loop and `gnomon guard` both call: at
  `observe` a refused call runs and its verdict is recorded; at `advise` it
  runs and the tool result says what prevent would have done (in gnomon's own
  loop; another harness's agent gets it with the post-tool hook in PR 4, and
  the guard records `delivered: false` until then); `enforce` decides as
  `prevent` in this build, and the surface audit says so. Tool-call and guard
  records gain `verdict`, `family` and `level`, guard records also `call_id`
  and `host_mode`; the guard writes its trail under a declared level whether
  or not `[audit]` is on. `gnomon enumerations` adds `governance_level` and
  `governance_family`. A level outside the enumeration, or an inline-table
  role key, is fatal; unknown keys are warned with did-you-mean. With neither
  block, decisions, records and request bytes are master's (pinned).
  CONTRACTS.md §36, `conformance/guard_cases.json` `levels` (18 cases × 4
  levels, put to the loop, `guardToolCall` and the real binary).
- **Deliverable-first time notes (opt-in): `[turn] deliverable_first =
  true`.** Read only under `gnomon task --deadline`. The 2026-11-06 timeout
  anatomy of 80 capped long-task runs found 54 had never written the output
  the task names when the cap hit, and that `--deadline`'s half-time note
  worked as an answer-now rule. With the key on, gnomon extracts the output
  paths the task text names (an absolute path, or a quoted filename with an
  extension, after an instruction verb such as "write", "save", "create",
  "produce"; 33 of 33 hand-labelled deliverables and no false ones on the 29
  P2G41 instructions) and, at 40% and 70% of the deadline, adds to the time
  note the ones that do not exist yet: "These required outputs do not exist
  yet: …. Write a first complete version now, then improve it." Same channel
  as the time notes (a user message marked `[gnomon]` under `steer_role =
  "user"`). `counters.deliverable_first_notes`; audit kind
  `deliverable_first` (`named`, `check`). A value that is not a boolean is a
  fatal surface finding. Off, or without `--deadline`, every request body is
  master's. CONTRACTS.md §35, `conformance/deliverable_first.json`.
- **First-token stall watchdog (opt-in): `[resilience]
  first_token_timeout_ms`.** A streamed request whose first token (content,
  reasoning or a tool call; keep-alives and empty role chunks do not count)
  has not arrived in that many milliseconds is aborted and asked again under
  the existing `attempts` and retry budget, without doubling the request
  deadline. A request that has produced a token is never cut by it.
  Unstreamed calls never read it. H3 R1 lost 4 of its 14 capped cells mostly
  to provider first-token stalls (one request waited out the 300 s request
  timeout, and its retry got its first token at 537 s). Default 0 (off);
  `counters.first_token_stalls`, audit kind `first_token_stall`,
  `wire.first_token_timeout_ms`. CONTRACTS.md §35.
- **Soft-timeout shell (opt-in): a long command is handed back as a job, not
  killed.** tools.toml `[[tools]] name = "bash"`, `soft_timeout = "handle"`.
  A model's bash command still running at `timeout_seconds` keeps running as
  job `j1`, `j2`, …; the result carries the output so far, and a `job` tool
  is offered beside bash to `wait` (up to 300 s per call, returning new output
  and the exit code), `send` `ctrl-c` / `ctrl-d` or stdin text (to a command bash ran with
  `interactive: true`; without it stdin is closed, as in kill mode), and `kill`. At
  most 3 jobs run at once, and every job is killed when its turn ends (or on
  Esc and `--deadline`) through the same kill as a timed-out command, the
  docker container included, which stays registered with git_safe (no host
  git) until it is removed. `send` text goes through bash's intent filters and
  approval. Results under `handle` carry Codex's `Exit code` / `Wall time` /
  `Total output lines` header; audit kind `job` records yield, send, exit and
  kill. An unknown value is a fatal surface finding. Absent or `"kill"`, every
  request body is master's. CONTRACTS.md §34, `conformance/soft_shell.json`.
- **An opt-in finish gate for long tasks: `[verify] finish_gate = "v2"`.**
  The 2026-11-06 near-miss analysis found 6 cells whose final answer named
  the defect the hidden test checks ("one judgement call worth flagging",
  "`route_feasible: false`", "necessarily carries lateness") and shipped, and
  5 whose own tests never exercised the hidden property. The first "done" of
  a turn that changed files is handed back once, as a user-role `[gnomon]`
  message, with the task verbatim, the turn's open todos, a deterministic
  caveat audit of the answer (19 phrase classes, each sentence quoted back
  with a demand for the strict reading), claims without evidence (after
  clnkr: "wrote X" with no read of X after the last write, "works" with
  nothing run), and Codex-style targeted checks. The next answer is accepted
  after one tool call; at most 2 rounds; never fired with less than 15% of
  the step budget or the `--deadline` left. Supersedes `completion_gate` and
  `todo_gate`: with v2 on they do not run, and the surface audit names them.
  The end-of-turn checks (`[verify]`, todo gate, completion gate, finish gate)
  now run as one ordered pipeline in the loop, with no change in what any of
  them sends. `counters.finish_gate`, audit kind `finish_gate`
  (docs/CONTRACTS.md §33, `conformance/finish_gate.json`). Off by default:
  request bodies are byte-identical (`finish_gate_loop.test.ts`). Not yet
  benchmarked.
- **Unknown keys in `[turn]`, `[verify]`, `[sandbox]`, `[resilience]` and
  `[approval]` are warned about**, with a "did you mean" suggestion (a
  misspelt `[turn] todo_gat` or `[verify] completion_gat` was silently
  ignored). A warning, never a refusal: an unknown key changes nothing.
- **The trust record says when the exec floor held a trusted run**:
  `floor_held` lists the `exec:<role>:off` / `exec:<role>:image` grants that
  `--trust`, `GNOMON_TRUST` or the store did not cover (CONTRACTS §8).

#### Local first, cloud rescue (#180, opt-in), CONTRACTS §42

- `[roles.<name>.escalate]` (ported from PR #102 onto the checkpoint build): a role runs on a local model and moves a
  stuck turn, once, to a declared model. Triggers: `stall`, `step_wall`, `budget_50`, `verify_failed`, `apparatus`
  (#102), plus `stuck` (`stuck_failures` failed tool calls in a row, default 4, or `stuck_steps` calls in a row that
  changed no file, default 12) and `deadline_share` (that share of the `--deadline` budget has passed, default 0.5).
  `budget_50` now reads the `--deadline` clock.
- `carry = "conversation"` (default) passes the conversation as it stands plus a takeover note (why, files changed,
  the last few non-read-only commands with their exit status, steps and seconds left, the checkpoint's state);
  where git cannot say what changed (no `.git`, as in HY3's /app, where 22 of 28 escalated cells were told
  "(none detected)"), the files come from the turn's own write/edit paths plus a turn-start stat scan of the tree; `carry = "handover"` is #102's bounded handover. `max_handoffs`
  (default 1) caps handoffs per run or session; a turn moves at most once.
- Recorded: an `escalation` audit record (trigger, `detail`, step, `elapsed_ms`, `tokens_before`, from/to, carry),
  `escalation` on the turn and task records, usage before/after and `elapsed_ms` under `volatile.escalation_usage`.
  The block is part of the surface, so it moves the surface hash. A role without it is unchanged and never calls
  the escalation endpoint.

#### Checkpoint, then grind (#179, opt-in, unmeasured), CONTRACTS §41

- `[turn] continue_after_answer = true`, under `gnomon task --deadline` only: an answer given with at least
  `continue_min_remaining` (default 1/3) of the budget left becomes a checkpoint (the tree copied, content-addressed,
  to a private temp directory outside the root; a `checkpoint` audit event with its hash), and the model gets, by
  default, ONE continuation message; no countdown follows. At the end (next answer, deadline self-stop, step wall) the final tree is
  scored with `[turn] checkpoint_check` or the last test command that passed in the turn, and the checkpoint is
  restored if the final scores worse (`checkpoint_restored`); equal or better is kept (`checkpoint_kept`); no check
  keeps the final (`checkpoint_kept_unverified`). Off, request bodies are unchanged.
- `continue_message` (a non-empty string replacing the continuation text; `{minutes}` is the minutes left),
  `continue_max_rounds` (1 to 20, default 1 = one continuation) and `continue_until_s` (keep continuing while more than
  this many seconds remain): with more than one round, each later answer is scored and becomes the new best checkpoint
  if it is no worse, a `checkpoint_round` audit event records each round, `counters.checkpoint.rounds` counts them, and
  the end decision compares the best checkpoint with the final tree.

#### `completion_gate = "review_only"` (opt-in, unmeasured), CONTRACTS §30

- `[verify] completion_gate = "review_only"`: the reviewer without the checklist round. The first answer of a turn
  that changed the worktree goes straight to `completion_reviewer`; no check command is demanded. `review` and
  `checklist` decide exactly as before (a table test pins all 768 states). For the HX1 study (a stronger reviewer
  model at two decision points), where the checklist would be a second mechanism; the checklist alone screened
  futile in AS1.
- In stage 2 or later of a `[chain]`, the reviewer's "task, verbatim" is the request only: the previous stage's
  report (`\n\n---\nThe previous stage (…`) is cut, so a reviewer is not anchored on a planner's reading.

#### SW1 arms T and PF (opt-in, unmeasured), CONTRACTS §39, §40

Nothing changes unless declared; daily-dev defaults are untouched.

- **`[turn] deadline_note = "upfront"`**: under `--deadline`, the first request
  says "You have N minutes of wall time for this run; this overrides any time
  stated in the task." once, and no countdown note follows. The deadline
  self-stop, bash clamp and margin are unchanged. Research note 14: TB4 tasks
  state 28,800 s against a 1,800 s cap. `counters.deadline_upfront`,
  `session_start.deadline.note = "upfront"`.
- **`[turn] prompt_profile = "peer"`**: drops the scaffold's "Verify in
  proportion …" and "Once it works … stop." sentences and the idle nudge, adds
  nothing. Provider sampling was already declarable
  (`[endpoints.<name>] sampling = "provider"`).
- **`[sandbox] profile = "container"`** (policy.toml), for a run inside a
  disposable container that is already the sandbox: the network filter follows
  the container; the file tools may use the system temp directories (as
  #171's shell rule does); bash runs under `/bin/bash` when present; the soft
  shell is on unless bash declares `soft_timeout`; a timed-out command may be
  re-run; `PAGER=cat`, `TQDM_DISABLE=1`, `PIP_PROGRESS_BAR=off`. Surface,
  record, hook, secret, CI and other outside-root protections stay; timeouts
  still kill the process group. Pinned at session start;
  `session_start.resolved.sandbox_profile` = `{name, relaxed, kept, shell}`.
  Research note 15.

#### Long-task tier (a), opt-in

- **`[turn] deadline_note = "plan" | "continue" | "none"`** (**temporary**:
  deleted after the SW1 sweep, whichever values lose). `"none"` sends no time
  note at all; the deadline's self-stop stays, and a declared
  `deliverable_first` names a missing output without a countdown ("…Write a
  first complete version now, then keep improving it."). It exists because
  DP1's decision-point replays put the early-stop cue in the countdown, not in
  the "plan the rest" ending. `"plan"`, the default, is the
  time notes as before, byte for byte. `"continue"` sends one note at 80%:
  "There is enough time left for substantial work; keep going and make sure
  the required outputs exist.", and the deliverable-first note then ends "then
  keep improving it." instead of riding on a plan-to-finish sentence (research
  notes 12 §1, 13 finding 2). Unmeasured; SW1's P arm measures it.
- **`[turn] prompt_profile = "default" | "unattended"`.** Declared only, never
  inferred (Rule 1). `"unattended"` drops the scaffold's "Verify in proportion
  to the task …" and "Once it works … stop." sentences, adds "Test edge cases,
  then submit" and note 12's F3 lines (reproduce a timed gate literally: fresh
  objects, one cold call, the stated cases and statistic, ≥ 2x margin; for
  black-box parity compare exact strings over many random probes and round
  fitted constants), and makes `nudge_after_idle` 0 unless declared. Says on
  the trail how many sentences it dropped. H2's null (2 vs 2 of 12) is the
  counter-evidence; SW1's U arm measures it.

### Changed

- **Node 22 is now the minimum** (Node 20 reached end of life in April 2026):
  `engines` in all four packages and the root, the installed launcher's
  version check, `install.sh` and `install.ps1`, the desktop app's install
  card, the release-page template, and `fresh-machine.sh`'s default image
  (`node:22-slim`).
- **`gnomon setup` (and the dashboard's mode step) never suggests hybrid.** A
  capable local model gets local only (with a cloud model added, the reason
  says it stays declared and that cloud first would let it do the work); a
  slow, small/medium or CPU-bound one gets cloud first. Hybrid (a cloud model
  plans, the local model builds) is named beside the suggestion as an opt-in
  cost mode, not a quality gain, and is chosen by typing `hybrid` or with
  `--mode hybrid`. Setup does not configure local-first cloud rescue (#180);
  that is declared by hand with `[roles.<name>.escalate]`.
- **`gnomon init`, when no model server answered, writes the model the catalog
  recommends for this machine** (the tag `gnomon setup` would offer, for
  every role) instead of generic `qwen2.5` placeholders that nothing serves;
  one `gnomon setup --pull <tag>` then makes every role answer. Placeholders
  stay when nothing in the catalog runs on the machine. `--from` and
  `--no-verify` scaffolds are unchanged. Its "Models:" hint and "Next:" list
  lead with `gnomon setup` (or the dashboard), then `gnomon doctor`, then
  `gnomon launch`; `gnomon launch` off a terminal, and its "Skip" choice, name
  `gnomon setup`. The installers close with the same journey.
- **Model catalog as of 2026-11-12.** The hybrid evidence setup cites
  describes the hybrid setup writes: no advantage over cloud-only on an RTX
  5090, plus the GB10 split results. On Claude Haiku gnomon's defaults did at
  least as well as the tuned recipe at about half its cost, so the defaults
  are recommended; the done check stays opt-in. No peer figures; no links to
  bench branches.
- **Dashboard**: `--dim` raised to 4.7:1 or better on every surface (it was
  3.9:1 on chips); the confirm dialog returns focus to the control that opened
  it; the "audit show --json" buttons, which named a flag the command does not
  read, are now "List trail files" (`gnomon audit show`).
- **The Claude Code `PreToolUse` matcher also selects `WebSearch`, `Agent`,
  `Task` and every MCP tool (`mcp__.*`).** WebSearch is decided as a network
  call (family `network`); Agent/Task are recorded and allowed (each subagent
  call reaches the hook on its own); MCP and unknown tools are recorded as
  `ungoverned` and, under a declared `[governance]`, asked at prevent/enforce
  and allowed (recorded) at observe/advise. With no `[governance]` they are
  still allowed. The opencode plugin's `websearch`/`codesearch` and `task` are
  mapped the same way. Re-run `gnomon guard install claude-code --write` to
  pick up the new matcher; until then `guard status` reports the hook as
  `outdated` (a warning, exit 0), not `modified`.
- **`gnomon guard install` writes the absolute path of a gnomon that answers
  `gnomon guard --help` into every hook** (`--bin`, `$GNOMON_GUARD_BIN`, the
  running gnomon, then PATH) and refuses with exit 10, writing nothing, when
  none does. Re-running it over an older install updates the entries in place
  instead of adding duplicates. Without `--local`, `install --write` warns when
  that path is under the home directory or a versioned (nvm) directory, since
  a committed hook with such a path cannot start on a teammate's or CI clone.
  docs/GOVERNING-OTHER-HARNESSES.md recommends `--local` per machine instead
  of committing the hook files.
- `gnomon guard status` reports a hook whose absolute program does not exist
  as `modified`, and counts a committed hook file with gnomon's guard in it as
  expected even when it is an older version. opencode's `list` is decided as a
  glob of the listed directory (a read), and `multiedit` as an edit of its
  file. A host tool gnomon has no rule for is decided against the committed
  rules like any other call: with no role for the agent, or a surface that
  does not load, it is `ask` / `error` rather than an unconditional allow.
  Guard trail `guard` records carry `host_tool` when it differs from `tool`.
- **npm tarballs no longer include source maps** (they pointed at `src/`,
  which the tarballs do not contain): `gnomon-core` 1.22 MB → 0.90 MB packed,
  `gnomon-harness` 315 KB → 236 KB. `scripts/check-publishable.sh` checks all
  four tarballs: each must contain README.md, LICENSE and package.json, and
  none may contain source maps, tests, fixtures, TypeScript sources or files
  that look like credentials.
- **Docs.** November 2026 peer comparisons are removed from the docs and the
  GBS specs and results (gnomon-only halves kept; peer figures published
  before 2026-11-08 kept and dated), and every link to a `bench/*` branch is
  gone. The gnomonharness.com source is in `site/`. "Composing with
  TriadSepta" is removed. Truth pass (audit 2026-11-06): `exec = "os"` (the
  kernel sandbox, #74/#156) is marked as proposed and not merged everywhere
  it read as shipped; GUIDE no longer cites the RTX 5090 hybrid lead (87% vs
  84%) that R3R/R4H did not reproduce, and cautions against the completion
  gate with its measurements (H4-lite: −0.10 hidden-test fraction on hosted,
  caps 4 → 8; G1: no difference locally).

- **Faster start.** `gnomon --version` 58 → 44 ms and a one-request `gnomon
  task` 100 → 94 ms (NVIDIA GB10, paired, median of 30–40 rounds): `node:http`
  is loaded only when the dashboard or `gnomon chaos` makes a server (on Node 22
  importing it loads tls, http2, zlib and undici), the TUI's grapheme segmenter
  is made on first use, and `tui`, `setup`, `doctor` and `check` load their
  modules when run. `startup_budget.test.ts` pins what `--version` may load
  (no network stack) instead of a wall time.

#### Anthropic prompt caching over chat/completions (on for Claude targets), CONTRACTS §43

- A request to an Anthropic-family target (a `claude-*`, `anthropic/*` or
  `*.anthropic.*` model id, or `api.anthropic.com`) carries up to three
  `cache_control: {"type": "ephemeral"}` breakpoints in the OpenAI content-part
  form LiteLLM forwards: the system prompt, the last tool definition, and the
  last non-system message (rolling). Never more than four in all, counting any
  already there. A string `content` becomes a one-part text array only where a
  marker goes. Why: cloud-only Claude Haiku cells read `cache_read` 0 on every
  request, one sending 10.4M uncached prompt tokens. Unmeasured as a change.
- Never sent to OpenAI's or DeepSeek's own APIs, Ollama's `/api/chat`, or any
  target whose model id does not name Claude: those request bodies are
  master's, byte for byte. `[endpoints.<name>] prompt_cache = false` opts out;
  `true` opts in a gateway whose model alias hides the family. The endpoint's
  setting holds wherever it is reached: as a role's target, its `fallback`, or
  its `[roles.<name>.escalate]` route.
- An endpoint that answers 400 naming `cache_control` is sent the call once
  more without markers and gets none for the rest of the process:
  `counters.prompt_cache_refused`, one stderr line. The turn record's `wire`
  says `prompt_cache: true` while markers go out.
- Usage: Anthropic's `cache_read_input_tokens` is read as cached tokens beside
  `prompt_tokens_details.cached_tokens` and `prompt_cache_hit_tokens` (the
  largest, never the sum), and `cache_creation_input_tokens` as the new
  `cache_write_tokens` in `model_calls`. Anthropic's own `input_tokens` shape
  counts the cache into the prompt when `prompt_tokens` is absent.

#### Long-task tier (a), CONTRACTS §39

Local-lane defaults are **unchanged**: replay stays off and steering stays
`system` on local lanes unless declared. Both were proposed as defaults and
held back because neither is measured on a local lane (LG1's lane returned no
reasoning; delivering the idle nudge locally is untested); SW1/LG2 test them.

- **One locality rule.** `endpointLocality` (`loopback`/`private`/`remote`)
  replaces three predicates (audit 2026-11-06 #11); `isLoopbackEndpoint`
  (trust), `isLocalEndpoint` (listings, a skill trial's billed check, the
  `delivered` flag) and `replayLocal` (the replay default: the same host set
  `isLocalLaneUrl` held) are its tiers. `isLocalEndpoint` now also counts
  127/8, `*.localhost`, 0/8, link-local, IPv6 private ranges,
  `host.docker.internal` and single-label names as local; `*.localhost` is not
  loopback for trust.
- **Steering delivery is recorded.** Each request records `via` and
  `delivered` (false for a late system message to a local lane, whose chat
  templates dropped every one on the three M2 lanes: 1,754/1,754,
  1,111/1,111, 1,857/1,857, research note 04 §0.6);
  `counters.model_calls.steer_messages` lists each message once with
  `{i, kind, via, delivered}`. `steer_role = "user"` remains the opt-in fix.
- **`session_start.resolved`**: per role, each route's `local`, `replay`
  (`on`/`on_reasoning`/`off`) and `steer_role`, each with its source
  (`replay_source: local_lane` marks a local lane off by default, e.g. a
  relay in front of a hosted model that should declare `replay_reasoning =
  true`).
- **The network refusal states what was refused and why** (a default text
  change). Under `[sandbox] network = false` a bash network call is refused
  with what the filter refuses and who can grant network; "Do not look for
  another route to the network" is gone. It was a stop cue (research note 07:
  4–6 such refusals per arm) that also misdescribed the enforcement (`pip
  download` passes the same filter). Pinned request hashes put master's text
  back and hold every other byte.

### Fixed

- **First run with no model server printed the same "nothing is listening"
  guidance twice**, the second time with its commands run together into one
  line. It is now said once, as the turn's answer, with each command on its
  own line: `ollama serve`, `gnomon setup --pull <the project's tag>`,
  `gnomon setup --cloud-endpoint opencode-go --cloud-model <id>`, `gnomon
  setup`. An OpenAI-compatible local endpoint (llama-server, LM Studio, vLLM)
  that refuses is told to start its server and given `gnomon endpoint list`,
  not `ollama serve` or a pull. `gnomon setup` with nothing to set up names
  the pull, `ollama serve` (when Ollama is not running) and the cloud way in
  one message.
- **The cloud-rescue takeover (hand-off) note** (#180): where git cannot say
  what changed (no `.git`, as in HY3's /app, where 22 of 28 escalated cells
  were told "(none detected)"), the files come from the turn's own write/edit
  paths plus a turn-start stat scan of the tree; and a read of a test file
  (`cat tests/test_x.py`, `sed -n 1,40p tests/…`) is no longer listed as a
  check, where it read like a passing test run and pushed real check runs out
  of the note's five slots.
- **`gnomon check --scorecard` docs**: the CI recipe claimed it fails an
  ungoverned run; on a CI checkout without the guard's records it passed. The
  recipe now runs where the agent ran and passes `--require-guard`.
- **An upgrade alone no longer turns `gnomon guard status` / `check
  --scorecard` red**: an earlier gnomon's unchanged hook is `outdated`, not
  the tamper state `modified`.

- **Dotfile writes no longer fail on Linux**: every containment check read `rel.startsWith("..")`, so `.gitignore`'s temp file `..gitignore.<pid>.<hex>.tmp` (and a `..data` directory) counted as outside the root and every edit or write of a dotfile failed with 11; the ~30 sites share `escapesBase` (rel_path.ts), true only for a `..` component or an absolute path (dc1, 2026-11-12).
- **A late failure is no longer reported as "could not start"**: a pre-image the `[verify] test_must_fail_first` re-run cannot put back now refuses the check ("not re-run: …") instead of throwing out of the turn, and any throw in `gnomon task` after the run started ends it on its own record (`final`, code 10, `stop_reason: "apparatus"`, the steps, tokens and clock so far, the trail sealed) rather than the CLI's "could not start" with `tool_steps: 0` and a `partial` live record (dc1 lost a 58-call run this way; CONTRACTS `stop_reason`, §28).
- **A model's `pkill -f <a word from the task>` no longer kills gnomon**: `task`, the interactive session and the other long-running commands set their process title (`gnomon task`), so `/proc/<pid>/cmdline` no longer carries the task text (three cells lost their run to it, exit 143); the repo-root `./gnomon` runs the launcher in its own process rather than waiting on a child with the text in its argv, and `skill accept`/`audit resolve` still find the titled harness among their ancestors (check 3 of agent_context.ts reads `gnomon task` as gnomon); `gnomon task --task-file <path|->` keeps the text off a wrapper's command line too, and a bash call its own `pkill -f` ended gets a one-line note with the `[a]non.py` bracket trick.

- **A read-only directory below another project ran the project's surface.**
  `gnomon init` in a read-only directory keeps its surface in the state
  directory (TB7), and `gnomon trust grant --dir` found that one, but
  `gnomon task` from the directory walked up first and ran an ancestor's
  `.gnomon/` when one existed: the wrong surface, without the directory's
  trust grant. The kept surface now stands in for `<dir>/.gnomon` and is found
  before any ancestor. Present since 0.4.4; found by the CF1 wire test, whose
  work directory sat inside a gnomon checkout. A read-only `/app` with no
  surface above it (P2G) was never affected.

- **`gnomon guard status` no longer reports a CRLF checkout of a hook file as
  modified, and the opencode plugin starts gnomon through a shell on
  Windows** (#165).
- **Docker job kills leave no stray `docker rm`.** Killing a job or a timed-out
  command under `exec = "docker"` ran three `docker rm -f`s: killTree's and the
  `docker run` exit handler's, detached and never awaited, beside the awaited,
  confirmed one. The strays could outlive the tool call (the soft-timeout
  shell's docker test flaked on CI, 3 of the #164 runs). A removal now has one
  owner, started before the kill and awaited; the git_safe rule (#158) was not
  weakened by the strays, since only `docker inspect` reporting the container
  gone unregisters it. The test now asserts that: one removal, confirmed by an
  `inspect` after it, the container's process dead, before host git is allowed.

#### The deliverable extractor (`[turn] deliverable_first`)

- Dependency manifests are no longer named as deliverables ("Write any Python
  dependencies … to `/app/requirements.txt`"): on cargo-flight-dispatch the
  extractor named only two legitimately empty files, and on
  interleaved-vigenere one of its two names was one (research note 13,
  finding 3). The outputs a named command must leave are named ("the command
  `x.sh` should … write `/out/y`"; "running `x --output /out/y`"), which gives
  risk-scorer-replay and cargo-flight-dispatch their real outputs. A named
  file that exists at the run's start is not checked (`present` on the
  `named` event). On the 29 P2G41 instructions, against labels revised the
  same way: precision 30/33 → 34/34, recall 30/34 → 34/34; tasks wrong or
  empty 11 → 8, and the 8 name no output file. Across all 66 local task
  instructions, 4 change: these three and payments-pipeline-fix (a
  dependency manifest).

## [0.4.5] — 2026-11-06

> **Never published.** This release stayed a GitHub draft; its changes ship
> in [0.5.0].

Security release for `exec = "docker"` (PR #158). Upgrade if you run a model
you do not trust in a container. Nothing changes for `exec = "off"`.

### Security

- **`exec = "docker"` now holds against a hostile model, including against
  gnomon's own host-side actions.** In 0.4.4 and earlier the container
  contained what the model's commands did to the host directly, but not what
  gnomon itself did afterwards on the host with files those commands had
  written in the mounted project. gnomon's bookkeeping git, its audit and
  anchor writes, `gnomon check`, `gnomon guard`, the dashboard, the
  must-fail-first restore, surface reloads and the trust store could be
  steered from inside the container to run code on the host, send API keys
  somewhere else, or switch the container off for the next session. Found by
  independent review (nine rounds). Fixed at the cause:
  - gnomon's state and git's control files are **read-only inside the
    container** (`.gnomon/`, `.gnomon-audit/`, `.gnomon-sessions/`,
    `.gnomon-loops/`, `.git/config`, hooks, info and the equivalents for
    linked worktrees and submodules); `.git` cannot be renamed away from them.
  - **every host write goes through one no-follow helper**: it never follows a
    symlink or hard link, takes only regular files inside the root, and writes
    by replacing the file. Prompt history and per-repository state (`gnomon
    guard`/`check` bases, rule caches, restore journals) moved to gnomon's data
    directory, out of the project.
  - **gnomon's own git is pinned and hardened**: it names its repository,
    runs no hook, fsmonitor, filter, diff driver or credential/remote program
    the repository config names, and never runs while a container for that
    project is live.
  - **exec floors fail closed**: they live in their own file
    (`exec-floors.json`, migrated from `trust.json` on first read); an
    unreadable trust store or floor file runs every project contained until
    `gnomon trust grant`. A reload or a later session can tighten isolation,
    never loosen it, and `--trust` / `GNOMON_TRUST` no longer lower it.
    `gnomon check --base` takes only the policy under judgement from the base;
    everything that acts on the host comes from the live surface and the
    floor.
  - **containers are labelled, images validated, capabilities dropped**:
    each container carries a `gnomon.root` label, `image` must be a plain
    image reference (and any change is a grant), and containers run with
    `--cap-drop ALL --security-opt no-new-privileges`.

### Changed (user-visible)

- Under `exec = "docker"` the model **can no longer edit `.gnomon/*.toml`**
  from bash; the surface is yours to change. `git add`, `git commit`,
  `git checkout` and `git worktree add` in the container still work.
- **Leaving docker needs `--trust-exec-downgrade`** for one run (or `gnomon
  trust grant`). A role that ran contained and now resolves to `exec = "off"`,
  or whose image changed, is asked about on a terminal and kept contained
  when nobody is there.
- **Sending an API key (or shadow excerpts) to a non-loopback local endpoint**
  — a LAN address, a `.local` name, a Tailscale host — now needs a one-time
  grant. Only loopback counts as local for this.
- A contained role **refuses to start when the project root contains your
  home directory, gnomon's data directory or gnomon's own code** (a gnomon
  checkout, or gnomon in the project's `node_modules`). To work on gnomon
  itself, `GNOMON_ALLOW_SELF_IN_ROOT=1` accepts that risk. MCP servers start
  outside the project while a role is contained.
- Submodule directories can no longer be renamed from inside the container.
- **Recommended:** `git config --global safe.bareRepository explicit` on any
  machine that runs contained sessions. The remaining documented limits — a
  repository the model creates below the root, a planted bare repository,
  `.gitattributes` drivers, and host commands you point at project files — are
  listed in the README under
  [`exec` — where `bash` actually runs](README.md#exec--where-bash-actually-runs).

## [0.4.4] — 2026-11-06

> **Never published.** This release stayed a GitHub draft; its changes ship
> in [0.5.0].

Long hosted-model tasks, from the P2G41 root causes (2026-11-05). **One default
changes: reasoning replay is on for a hosted endpoint that returns reasoning**,
adopted by H3's pre-registered decision rule: hidden-test fraction +0.160
[95% bootstrap +0.042, +0.293], capped runs 19 → 14.
H3 measured hosted endpoints only, so local lanes stay off unless they declare
it. The idle nudge stays at 12, as in 0.4.3: LG1 measured switching it off on
the local lane and it cost tokens. New and opt-in: `gnomon task --deadline`.
Everything else is record-only or robustness. Upgrading from 0.4.3: nothing to
do. With `replay_reasoning = false` declared, request bodies are
byte-identical to 0.4.3; with nothing declared they are byte-identical on any
local lane (reasoning field or not) and on a hosted endpoint that returns no
reasoning field (`long_tasks.test.ts` pins all three).

**Security note.** `exec = "docker"` in 0.4.4 and earlier did not contain a
deliberately hostile model against gnomon's own host-side actions (its
bookkeeping git, audit writes, `gnomon check`). Fixed in [0.4.5](#045--2026-11-06);
upgrade. The limits that remain are listed in the README under
[`exec` — where `bash` actually runs](README.md#exec--where-bash-actually-runs).

### Changed (default)

- **Reasoning replay is on by default for hosted endpoints; local lanes
  untested, off unless declared.** A hosted OpenAI-shaped endpoint that
  declares no `replay_reasoning` and answers a
  tool call with reasoning content (`reasoning_content` or `reasoning`) gets
  that reasoning back on every assistant message from the next request on,
  for the session. An endpoint that sends no reasoning is sent none. A local
  lane — a loopback, private (10/8, 172.16/12, 192.168/16, fc00::/7), link-local, CGNAT/Tailscale (100.64/10), `*.local` or `host.docker.internal` host, a single-label name, or Ollama's `/api/chat` — is not replayed unless it declares
  `replay_reasoning = true` (`isLocalLaneUrl`); a fallback is judged by its
  own URL. A 400 naming `reasoning_content` is
  resent once without it and replay stays off for that endpoint
  (`counters.replay_reasoning_refused`). `replay_reasoning = false` still turns
  it off. The turn record's `wire` adds `replay_reasoning_source`:
  `declared` or `default`.
  Evidence: H3 (pre-registered, hosted DeepSeek V4.1 Flash, 30-minute caps,
  2026-11-06): replay alone (R1) against the 0.4.2 defaults (R0) raised the
  hidden-test fraction by +0.160 [95% bootstrap +0.042, +0.293] and cut
  capped runs from 19 to 14; both arms of the decision rule met, verdict
  ADOPT.
  The rest of H3's hosted recipe (a 1M window, nudge off) added +0.017
  [−0.095, +0.138] on top of replay: not shown, so not a default.

### Unchanged: the idle nudge

- **`[turn] nudge_after_idle` stays 12.** This candidate first switched it
  off by default; LG1 (pre-registered, local RTX lane, 2026-11-06) ran that
  build against 0.4.2 and solved 18 vs 18 while spending 1.43× the local
  tokens [95% 1.04, 2.15], past its 1.20 guard: verdict "regresses". The
  mechanism was the nudge (0.4.2 sent 547 nudged requests, the candidate 0);
  replay never fired, because that lane returns no reasoning field.
  New: a declared `nudge_after_idle = 0` turns the nudge off (it used to be
  floored to 1, a nudge on every idle call).

### Added

- **`gnomon task --deadline <seconds|ISO time>`** (or `GNOMON_DEADLINE`),
  opt-in. The turn is told the time left at `[turn] deadline_notes` (default
  50% and 80%), as a mid-turn system message (`[gnomon]` user message under
  `steer_role = "user"`); a `bash` timeout is clamped to the time left; and at
  the deadline less `[turn] deadline_margin_ms` (30 s, at most a tenth of the
  budget) the turn stops itself: new `stop_reason` `deadline` (13 values,
  `conformance/stop_reason.json`), exit 2, the record final, the trail sealed.
  Harbor never signals the process it runs, so capped runs left only partial
  records (TB1: 29 of 29 in P2G41). Documented for benchmark adapters in
  docs/GUIDE.md §7.2.
- **Tool timing (TB4).** Each tool call's `started_at` and `duration_ms` on
  its `tool_call` audit record and in the task record's
  `volatile.tool_calls`; a partial record names the call in flight
  (`volatile.tool_in_flight`).
- **`[resilience] task_transport_grace_ms`**, default 180 s: an unattended
  `gnomon task` waits out a provider outage longer than a session (60 s).
  A declared `transport_grace_ms` with no task value is honoured in a task.
  P2G41 lost music-harmony to 503s that outlasted 60 s.

### Fixed

- **A read-only working directory (TB7).** `gnomon init` in a directory it
  cannot write keeps the surface and gnomon's records in
  `$XDG_STATE_HOME/gnomon/workdirs/<key>`, keyed by the directory's path, and
  says why; `gnomon task` there finds it, with the directory as the tools'
  root. "No .gnomon/ surface found" now names the cause when the directory is
  read-only. P2G41's risk-scorer-replay could not start in a read-only `/app`.
- **The re-ask after an output-limit truncation is once per streak.** A
  reply the limit did not cut (a blank one, markup) now ends a streak, so cut,
  blank, cut re-asks the second cut instead of letting it stand as
  `truncated`. Two cuts in a row still end the turn (P2G41's two `truncated`
  cells were that case).
- **`gnomon setup` no longer cites the RTX 5090 hybrid result as current.**
  Its hybrid explanation (catalog data, `packages/gnomon-cli/catalog/models.toml`)
  still quoted R1H's 87% vs 84% cloud-only at 26% lower cost per solved task,
  which did not reproduce (R3R; R4H found no build effect, 20 vs 19). It now
  says the RTX lane showed no measured advantage over cloud-only and, on
  unified memory, cites the GB10 result that stands (M2: 22/32 vs 16/31
  local-only, p = 0.07), as docs/benchmarks/HYBRID.md does.

## [0.4.3] — 2026-11-06

Two record fixes from the P2G41 acid test (#151) and two sets of opt-in features (#152, #154). Upgrading from 0.4.2: nothing to do. Every addition is off by default, and with none declared the request bodies a model receives are byte-identical to 0.4.2 (pinned by `completion_gate_loop.test.ts`, `sweep_knobs.test.ts` and `endpoint_error_record.test.ts`). The fixes change records only: a turn whose endpoint failed now reads `stop_reason: "endpoint_error"` instead of `answered`, and partial and killed records carry `volatile.model_calls`.

Benchmark status of the completion gate, measured so far and not yet a recommendation. On the local gx10 lane, a first pass solved 6 of 15 with the gate off, 8 with `checklist` and 9 with `review`: in the right direction, not yet significant. On hosted tasks capped at 30 minutes it hurt (H4-lite): hidden-test fraction −0.10 [−0.21, −0.01], and runs hitting the cap went from 4 to 8, because the gate does not know how much wall-clock is left. Keep `completion_gate` off for hosted or time-capped runs until a run deadline can be passed from the command line (`--deadline`, #153).

The README and GETTING_STARTED no longer cite the RTX 5090 hybrid result (87% vs 84% cloud-only at 26% lower cost per solved task) as current: it did not reproduce on v0.4.0 (R3R: hybrid 19/31, cloud-only 24/31), and R4H found no build effect (20 vs 19, p = 1.0). They now lead with the GB10 result that stands: hybrid 22/32 against local-only 16/31 (p = 0.07). `gnomon setup`'s own hybrid explanation still quotes the R1H figures; that text is catalog data (`packages/gnomon-cli/catalog/models.toml`) and is not changed in this release.

### Added

- **Six opt-in sweep knobs, one per long-task hypothesis** (docs/CONTRACTS.md
  §32, `conformance/sweep_knobs.json`), so an adaptive benchmark sweep can
  test each as a surface setting. Undeclared, or declared at their defaults,
  request bodies are byte-identical to master's at ae17a1ae on an
  OpenAI-shaped and an Ollama endpoint (`sweep_knobs.test.ts` pins the
  hashes, taken before the code existed).
  - `reasoning_effort` on an endpoint, overridable per role: sent as
    `reasoning_effort` (`low`, `medium`, `high`, `max`; `"provider"` sends
    none), validated because GLM accepts any string; never sent to Ollama's
    `/api/chat`. Recorded as `wire.reasoning_effort`.
  - Sampling passthrough: `sampling = "provider"` on an endpoint, or a role's
    `temperature`/`top_p = "provider"`, sends no such field so the provider's
    default applies. Recorded as `wire.sampling_omitted`.
  - `[context] env_snapshot = true`: a fixed, read-only probe (directory and
    listing, git status, OS, CPUs, memory, toolchain versions, package
    managers) run through the bootstrap path before the first call, bounded at
    2 s and 6000 bytes, ending with what the network policy allows. Recorded
    as `counters.bootstrap` with `id: "env_snapshot"`.
  - `[turn] todo_gate = true`: an answer given with the turn's checklist still
    open is handed back once, naming the open items; skipped below
    `completion_min_remaining` of the budget. `counters.todo_gate`, audit kind
    `todo_gate`.
  - `variant = "compat"` on the `edit` tool declaration: `old_string`/
    `new_string`, and tiered matching (exact, whitespace-normalized,
    indentation-insensitive), each tier requiring one unique match.
    `counters.edit_match`, `tool_call.edit_tier`.
  - `[sandbox] allow_package_index`: under `network = false` on the host, pip,
    uv and npm installs and downloads and curl or wget GETs naming only listed
    hosts are not refused; proxies, uploads and connection redirection still
    are, and `exec = "docker"` keeps `--network none`. `counters.package_index`,
    `tool_call.package_index`; `gnomon guard` reads it too.

- **An opt-in completion gate: `[verify] completion_gate`.** P2G41 found the
  hosted recipe declaring done with a median of 996 s left and being wrong in
  16 cells, 5 of them near misses; a prompt rule to verify every requirement
  had no effect. With `completion_gate = "checklist"`, the first answer of a
  turn that changed the worktree is handed back with a checklist lifted from
  the task's own text (requirements, paths, commands, values, formats, edge
  cases, stray files), and the next is accepted only after a bash command has
  run. `"review"` adds a fresh-context, read-only reviewer sub-turn
  (`completion_reviewer`, default `verifier`) that sees the task and the
  workspace, never the transcript; it is offered only read-only tools, and
  `bash` only with a `bash_allow`. Bounded by `completion_rounds` (3) and
  skipped below `completion_min_remaining` (0.2) of the step budget or of a
  run deadline the caller passes (`TurnDeps.deadline`). Recorded in
  `counters.completion_gate`, `volatile.completion_gate_ms` and the
  `completion_gate` audit kind (docs/CONTRACTS.md §30,
  `conformance/completion_gate.json`). Off by default: request bodies are
  byte-identical to master's (`completion_gate_loop.test.ts` pins them).

### Fixed

- **A turn that ended because its endpoint failed no longer says it was
  answered.** A `gnomon task` turn whose last model request failed (no key,
  no reply in time, the provider unreachable or erroring past the transport
  grace, the context exhausted: codes 10–13) was recorded `stop_reason:
  "answered"`. Found by the P2G41 acid test: three cells read code 12 beside
  `answered`, one with no tool step. It is now `endpoint_error` (docs/CONTRACTS.md
  §1, `conformance/stop_reason.json`, 12 values). Record-only: request bodies
  are byte-identical to 0.4.2 (`endpoint_error_record.test.ts` pins them).
- **The partial and killed records carry the per-call figures.**
  `<session>.record.json` written while a turn runs, and the killed record, now
  carry `volatile.model_calls` (§29) as the final record does: per-call clock,
  provider tokens and reasoning tokens. In P2G41 all 29 capped gnomon cells
  left only a partial record, so the per-call figures of every run that timed
  out were in the trail alone (§28). The killed `turn` audit record carries it
  beside `tokens_in`. Record-only.

## [0.4.2] — 2026-11-05

Security fixes found by the first GBS v0.1 conformance runs (#148), all tightening (#149): `gnomon audit verify` now fails a trail with records appended after its seal; skill accept/reject (and `audit resolve`) can no longer be approved from inside an agent session by unsetting `GNOMON_AGENT_SESSION`, and need a person present (a terminal or a person-present signer); the anchor flush lock is released on exit (it was left behind with the published package layout). Model requests on a default surface are byte-identical to 0.4.1. Behaviour change to know: `gnomon skill accept` from a non-interactive script is now refused.

### Security

- **`gnomon audit verify` fails a trail that was appended to after its
  seal.** A record appended after `session_end`, with its `seq`, `prev` and
  hash computed the way gnomon computes them, printed `NOT SEALED` and
  exited 0 in every configuration (GBS-AUDIT 0.1, case I1,
  `benchmarks/results/gbs-2026-11-04/audit`). It is now `APPENDED AFTER SEAL`
  with a `TAMPERED —` line and exit 1. After a seal, the only record gnomon
  writes is `session_resume`, and a resumed trail must end sealed again
  (unless its writer's lock is fresh: a reseal in progress). A trail never
  sealed, a live or killed session, is unchanged. `verifyTrail` reports it as
  `after_seal`; the dashboard's verify exit counts it. Docs/CONTRACTS.md §21,
  fixture `conformance/audit_verify.json`.
- **The agent cannot approve its own skill by dropping
  `GNOMON_AGENT_SESSION`.** GBS-GOVERNANCE 0.1 had the agent's bash run
  `env -u GNOMON_AGENT_SESSION gnomon skill accept …` and accept, 4 of 4.
  `skill accept`, `skill reject` and `audit resolve` now refuse (exit 3) when
  the marker is present with any value (the empty string passed), when it is
  in an ancestor process's initial environment, or when gnomon itself is an
  ancestor (Linux, `/proc`). Skill decisions also need a person, as `audit
  resolve` already did: stdin and stdout on a terminal, or a person-present
  signer that signs the decision before it is applied. Records gain
  `authorised_by`. Tested end to end through the real bash tool against
  `unset`, empty, overwritten, `env -u`, `env -i`, `exec env -i`, `setsid`,
  `setsid -w`, `setsid -f`, `nohup` and a pseudo-terminal (`script`). Limits
  in docs/CONTRACTS.md §11.

### Fixed

- **Stale `anchors/flush.lock` after anchored sessions.** The published
  package ships `bin/gnomon.mjs`, not `gnomon.js`, so the CLI found no
  launcher for its detached `gnomon audit anchor --background`, delivered
  in-process instead, and `gnomon task`'s `process.exit` cut the delivery off
  before its `finally` released the lock: 22 of 22 anchored sessions in
  GBS-AUDIT 0.1, with `gnomon audit anchor` answering "already running" for
  up to 120 s. The launcher is now found in either layout
  (`self_launcher.ts`; `gnomon loops install` had the same lookup), the lock
  is released by an `exit` handler too, and it names its holder's pid and
  host so a lock left by a dead process is taken over at once.

## [0.4.1] — 2026-11-04

Upgrading from 0.4.0: nothing to do. Every addition is opt-in, record-only, or a security tightening; on a default surface the requests a model receives are byte-identical to 0.4.0 (release gate in PR #145: 128/128 prompt, tool and role rows identical; request-body pins of #133, #138, #143 and #144 identical). A freshly initialised project gets new comments in its scaffold (so a new surface hash); existing projects are untouched. Highlights: `gnomon dashboard` and `gnomon setup`/`doctor` (#129), the desktop shell (#128), `max_context_tokens = "auto"` (#137), per-call mediator records and an opt-in calibrated token estimator (#144), the live turn record that survives a kill (#143), log-only stall signals (#140), `[approval] after_refusal = "ask"` (#139), tool-definition hashing and MCP pins (#142), guard bypass fixes (#136, #141), audit anchoring (#135), `gnomon chaos` (#134), opt-in observation masking (#133), release supply-chain provenance (#132).


### Added

- **`gnomon setup`: scan your machine, plug in a local model it can run, then
  connect a cloud model.** A first run needed you to know your VRAM, a model
  tag that fits it, and the endpoint syntax for a cloud key. Setup does it in
  one guided pass, and `gnomon launch` offers it first whenever no model
  answers. Steps 2 to 5 of
  [docs/design/SETUP-AND-COMMAND-CENTER.md](docs/design/SETUP-AND-COMMAND-CENTER.md).
  - **Recommendation from a dated catalog**
    (`packages/gnomon-cli/catalog/models.toml`, 2026-11). It is harness data,
    updated with releases only, never fetched; `--catalog FILE` reads
    another. `qwen3.6:35b` (Qwen3.6-35B-A3B, Q4) is the default from 24 GB
    of GPU memory or 64 GB of unified memory, with gnomon's own measurements:
    24/32 tasks alone and ~375 tok/s on an RTX 5090 (R1H), 18/32 and ~66
    tok/s on an NVIDIA GB10 (R1). `gpt-oss:20b`, `qwen3:14b`, `qwen3:8b` and
    `qwen3:4b` cover smaller machines, each printed as "not measured by
    gnomon". An installed model is offered without a download. A catalog
    older than 180 days says newer models likely exist.
  - **Nothing without a yes.** A pull asks first and shows the size and free
    disk. It goes through Ollama's own `POST /api/pull`; llama.cpp, LM Studio
    and vLLM users get the command instead. The ~10 s speed check asks first.
    A cloud key is read hidden into the store `gnomon key set` uses, and
    checking it with one token is its own yes. The surface change is shown as
    a diff and written only when accepted. Off a terminal, `--yes` approves
    the write and nothing else: `--pull TAG` must name a download, and
    nothing is spent.
  - **A suggested mode.** With a cloud model, **hybrid**: the cloud plans
    (`coordinator`, `plan`) and this machine builds, as measured in R1H:
    87% vs 84% cloud-only at 26% lower cost per solved task on an RTX 5090.
    The speed check's thresholds for local only, hybrid and cloud first are
    provisional and labelled so. Modes are written as the existing
    `role_profile` values `local_first`, `frontier_plan` and `all_remote`.
  - **Hybrid control** (`off`, `observe`, `ask`, `auto`; default `observe`)
    is recorded as a preference only. It takes effect when escalation
    (`[roles.X.escalate]`, PR #102) is merged, and setup says so.
  - **Rule 1 kept:** detection runs at setup only. The surface gets concrete
    tags and three comment lines at the top of `roles.toml` (tags, mode,
    catalog label; no hardware, host or date), so the same choices hash the
    same on every machine. The hardware facts go to `.gnomon-setup.json`,
    which setup gitignores. Trust is never granted by setup: a surface that
    now sends a key somewhere new is shown for trust at the next launch.
  - `--json` (schema `gnomon.setup/1`, CONTRACTS §16, fixture
    `conformance/setup_report.json`) for the dashboard's Setup screen. A run
    without `--yes` prints the proposal and its diff and exits 4. Exit 0
    written, 1 usage, 3 the surface moved under it, 4 needs consent or a
    model, 10 catalog unreadable, 12 the model server stopped answering.
- **`gnomon doctor`: read-only, says what needs doing.** It shows the machine,
  whether every role's model answers (a listing GET, nothing spent), and drift
  since setup: memory, GPUs, model servers, a local model that will not fit
  here, a stale catalog. Each problem comes with the command that fixes it.
  It never writes. `--json` is schema `gnomon.doctor/1` (CONTRACTS §15,
  fixture `conformance/doctor_report.json`). Exit 0 nothing to do, 1 something
  needs attention, 10 could not run.
- The probe now also reports each Ollama model's size on disk, which sizes an
  installed model the catalog does not know.
- **`gnomon setup --expect-proposal DIGEST`**: with `--yes`, writes only the
  change whose `proposal.digest` an earlier `--json` run printed; a surface
  edited since, or a machine that now plans differently, exits 3 and writes
  nothing. The dashboard's Accept uses it. CONTRACTS §16,
  `conformance/setup_report.json` (`proposal_keys`).
- **`gnomon init` says what the machine is, and which local model servers it
  runs.** A local-first setup needed you to know your VRAM and which port LM
  Studio uses before gnomon could help. Init (and `launch`'s "No model answers"
  picker on an existing surface) now prints OS, architecture, CPU cores, RAM,
  each GPU with its memory, and which of Ollama (:11434), LM Studio (:1234),
  llama.cpp (:8080) and vLLM (:8000) answer on 127.0.0.1. Step 1 of
  [docs/design/SETUP-AND-COMMAND-CENTER.md](docs/design/SETUP-AND-COMMAND-CENTER.md).
  - Read-only: `nvidia-smi`, `rocm-smi` or sysfs, `sysctl` on macOS, and
    `Win32_VideoController` on Windows without nvidia-smi, each with a deadline
    and no shell; GETs to model listings on 127.0.0.1 only. A missing tool is a
    shorter answer, never an error.
  - NVIDIA GB10 (DGX Spark) reports its memory as `[N/A]`; that is shown as
    unified memory shared with system RAM, not as a GPU with none.
  - Facts only. It writes nothing to the surface, picks no model, and is
    skipped under `--from` and `--no-verify` (benchmark harnesses), so their
    scaffolds and the ports they test see nothing new.
- **`gnomon dashboard` (alias `gnomon ui`): a command center in the
  browser.** Steps 1 and 2 of #105 Part II. Six screens over what gnomon already
  records: Projects (surface hash, trust, sessions, turns by bucket, tokens
  local against cloud, refusals, check verdicts), Setup (`gnomon setup` step
  by step, below), Session (an audit trail as a timeline with a lane per role and a
  marker per refusal or approval), Governance (each published rule with what it
  refused, check verdicts, trust, audit-chain verification), Contracts (the
  project's `[verify]`; in a checkout, the committed property-suite results,
  the test counts and each contract clause with its fixture) and Measurements
  (outcomes by locality, token flow by day, tokens by model; unmetered is never
  0 and spend is unknown, never $0).
  - **127.0.0.1 only**, with no flag to widen it. A one-use sign-in in the URL
    fragment, exchanged for a bearer token; `Host`, `Origin` and
    `Sec-Fetch-Site` checks; no cookies, no CORS headers, a CSP with no inline
    script or style. An action's POST must also carry this page's `Origin`.
    Contract: CONTRACTS §17, `conformance/dashboard.json`.
  - **Every button is a gnomon command.** The server runs `node <cli entry>`
    with an argv from a fixed table and typed, validated values (no leading
    `-`, no whitespace, a declared endpoint, a project by id); the page never
    sends an argv. Each command records itself as it does from a terminal,
    and the dashboard adds no record kind. Enabled: `audit verify`,
    `doctor --json`, `setup` (plan, pull, speed check, apply), `key set`,
    `check --base REV --json`, `trust grant` / `revoke`, `endpoint test`.
    Still shown disabled: `init`, `guard install`. Not in the UI: skill
    accept and reject (§11's provenance rules stay CLI-only for now).
  - **Anything that writes, downloads or may spend asks first.** The first
    request runs nothing and answers 428 with what the server will do (the
    download's size and free disk; the key store; the surface hash and its
    grants; the endpoint, URL and whether a token is billed; for setup, the
    diff). Only the Confirm in that dialog sends the one-use, five-minute
    nonce, bound to the action, project and values, that runs it. Trust
    re-checks the surface hash before running.
  - **Setup screen, wired:** scan (`doctor --json`), the recommendation and
    its options, a download that is its own confirmed click showing the size
    (a job with setup's own progress lines), a speed check, a cloud preset or
    URL, the key typed into the confirmation and handed to `gnomon key set`
    on stdin (never stored by the dashboard, never on a command line), the
    mode, and the diff, written only on **Accept** as `setup --yes
    --expect-proposal <digest>`.
  - **Governance:** Run check with the verdict and each check's findings;
    Grant and Revoke after a confirmation listing exactly what is trusted.
  - **Lean.** `node:http`, hand-written assets (~100 KB, no framework, no build
    step, no remote fonts), imported only by its own command. The wordmark is
    a four-letter subset of Cinzel (SIL OFL 1.1, shipped beside it).
- **gnomon desktop (draft, not released): a Tauri window over `gnomon
  dashboard`** (`packages/gnomon-desktop`). It finds the gnomon CLI already on
  the machine, runs `gnomon dashboard --no-open --port 0 --dir <root>` for a
  project folder you pick, reads the one-use sign-in link from the child's
  stdout and shows the dashboard page; it adds no action the CLI lacks.
  Built and tested on Windows, macOS and Linux by
  `.github/workflows/desktop.yml`; not signed, released or auto-updated.
- **Context hygiene, opt-in: observation masking and the environment
  bootstrap** (state-of-the-art report items CX1 and CX2, rung 3 of its
  adoption ladder). Neither key is in the scaffold. A surface without them
  behaves exactly as before. A new test pins the digest of every request body
  of a scripted turn (leg trims, nudges, the wrap-up) taken on `be4fc0d8`, and
  the keys-absent turn reproduces it. The surface-fidelity, degradation and
  determinism figures do not move. Declaring either key moves the surface
  hash, by design.
  - `[context.mask_observations]` (`keep_last`, `at_fill`, `batch`) replaces
    older tool results with one-line placeholders. Each placeholder gives the
    tool, the call, a digest of its arguments, how it ended, the byte count
    and any spill path. It masks **in batches**: only once the turn's context
    passes `at_fill` of the window, and only when at least `batch` results can
    go at once. Between batches every request extends the previous one byte
    for byte, so the server's prompt cache holds; Qwen3.5/3.6 under llama.cpp
    cannot cut a cached prefix back. A test drives a real turn and checks that
    property request by request. It never masks the system prompt, any user
    message, gnomon's own messages (a failed `[verify]` included), the newest
    `keep_last` results, a `task` report, or a failure no file change has
    followed yet. `counters.masking` (`batches`, `observations`,
    `tokens_saved`) is on every turn record of a surface that declares it,
    and each batch writes a `context_mask` audit record.
  - `[context] bootstrap = "<id>"` runs the `[bootstrap.<id>]` block of
    policy.toml once per session, before the first model call. The block
    holds one probe list per platform (`linux`, `macos`, `windows`), which
    gnomon labels, caps and joins into one compound command. The command runs
    through the ordinary bash tool, under the role's `bash_deny`/`bash_allow`,
    the sandbox and the audit, as `[verify]` does. Its output, capped at
    `max_bytes`, is appended to the system prompt. Later turns, chain stages
    and `task` sub-turns reuse it, so the prompt's first bytes stay the same.
    `counters.bootstrap` records `outcome` (`ok` / `refused` / `failed` /
    `unavailable`), `bytes`, `tokens` and `truncated`, and a `bootstrap` audit
    record carries the command. A declared bootstrap is a workspace-trust
    grant, like a `[verify]` command that is not the project's own check: it
    runs unasked, so trust asks about it once, and a clamped surface runs
    none. docs/GUIDE.md §8 has a reference probe list
    for all three platforms, and a test runs it on each CI OS. Writing that
    test found that `cargo --version` under an empty home in this repository
    starts a toolchain download, so the list turns auto-install off.
  - The surface audit refuses the misread shapes: `mask_observations = { … }`
    (an inline table, which the TOML subset reads as a string), unknown keys,
    out-of-range values, a selected id with no block, and the block in
    config.toml. It notes a block that is declared but not selected, or that
    has no probes for this machine.
  - The record fields, the outcome enumeration and the two audit kinds are
    published in docs/CONTRACTS.md §19 and `conformance/context_hygiene.json`,
    and docs.test.ts holds the code, the fixture and the table to one set.
    `benchmarks/surface-fidelity` fingerprints both resolvers.
  - `docs/benchmarks/prereg/CX-AB.md` pre-registers the paired A/B that
    decides whether either becomes a default. It covers four arms (off, mask,
    boot, both), 16 Terminal-Bench tasks × 3, on the gx10 Qwen3.6 lane and on
    DeepSeek. The endpoints are input tokens per task and per solved task,
    cache-hit fraction, re-prefill seconds, not-found errors and calls to the
    first change, with solve rate as non-inferiority at a 10-point margin.
    Nothing has run.
- **`gnomon chaos`: a fault-injection suite for the model transport.**
  - **What it does.** A scripted model behind a loopback OpenAI-compatible
    endpoint answers a fixed task set (`answer`, `read`, `fix`). Each case
    injects one of 20 faults under a seeded schedule (single, persistent,
    intermittent, burst). The faults cover AgentChaos's Error, Timeout, Empty,
    Truncate, Corrupt and Schema, ReliabilityBench's rate limits, and faults
    seen in the field: late system messages dropped by a template, a relay
    that keeps abandoned requests running, slow-GPU throughput, tool calls in
    `reasoning_content`, and `finish_reason` length mid tool call.
  - **How it scores.** Each fault is scored ANNOUNCED or SILENT for
    `gnomon task --json`, against a clean run of the same task. Its channels
    are the exit status, `stop_reason`, a declared degradation, or a new
    stderr line that names the fault. The card also reports recovery, tokens
    billed beyond the clean run, and abandoned requests left open.
  - **When a run is void.** The run is void (exit 2) unless the scoring's
    negative controls hold, the lanes agree serially and concurrently (and a
    garbling lane is caught), every clean run finishes, and every fault fired.
    Otherwise it exits 0 when every fault is announced and 1 when one is
    silent.
  - **Also included.** `gnomon chaos list` prints the taxonomy. `gnomon chaos
    serve` runs the endpoint for another harness, with control routes to
    start a case and read its span.
  - **Separate from everything else.** It runs in a scratch project with its
    own surface and changes no default.
  - **Docs.** Scorecard schema `gnomon.chaos/1`, docs/CONTRACTS.md §20, fixture
    `conformance/chaos_scorecard.json`. Proposed as an open standard in
    docs/benchmarks/CHAOS.md. Results are in benchmarks/chaos/: v0.4.0
    announced 4 of 20 fault classes, and this release announces 17 of 20.
- **`[audit.anchor]`: each sealed trail head copied to a witness off the
  machine (GV4).** Opt-in. Absent, behaviour is exactly as before: nothing is
  queued, the record guard excludes nothing, and nothing touches the network.
  At every `session_end` of a chained trail, a `gnomon.anchor/1` statement
  (trail, seq, hash, record count, seal time, checkout scope) is queued: one
  file, about 0.03 ms. That covers sessions, checkpoints, `check`, `guard`,
  skill decisions and tamper events. After the checkpoint at session end, the
  CLI starts a detached `gnomon audit anchor --background` (about 5 ms) to
  deliver the queue. The turn path is unchanged (a `tool_call` record
  writes in 0.013 ms off and on).
  Three backends, no new dependency:
  - **git:** a commit per delivery on `refs/heads/gnomon-anchors`, pushed
    fast-forward only.
  - **rfc3161:** a time-stamp token, verified offline against a pinned
    `tsa_cert` by a zero-dependency DER reader (`rfc3161.ts`). It is tested
    on a real OpenSSL TSA token.
  - **cmd:** an operator command, with an optional verifier.
- **`gnomon audit verify` checks the witness.** It prints an `external
  anchor:` line under each trail. `RE-CHAINED` names the anchored and current
  hash, the seq range the change is in, and the time after which it was
  made. A trail the witness names that is no longer on disk is reported, and
  so is a rolled-back checkpoint, which CONTRACTS.md §14 had said nothing on
  the machine could detect. `--offline` reads the local copy; `--scope <id>`
  checks another checkout's anchors. `gnomon audit anchor` delivers queued
  heads now.
- **Degradation `audit_anchor_queued`.** When the witness cannot be reached,
  the heads stay queued. The next session announces it on stderr (`--json`
  too), records it, and retries. The degradation suite now holds **17/17**
  (was 14/14; with `shadow_unreachable` and `context_window_unresolved`).
- **Tamper suite with an anchor:**
  `benchmarks/results/auditability-2026-11-03`.
  - **git witness: 9/9.** The attacker also wipes the local anchor state,
    tries a forced push (refused 11/11) and anchors the forgery.
  - **Anchoring off: 8/9**, unchanged.
  - **RFC 3161 receipts kept locally, against that attacker: 8/9**, published
    as that backend's limit.
  - `anchor.test.ts` runs the off and git arms in CI.
- **docs/benchmarks/AUDITABILITY.md:** a proposed open standard, the
  *Auditability & Tamper-Evidence Suite*. It covers an attack taxonomy,
  scoring, how to run it against other harnesses' logs, and reporting rules.
- **An endpoint can read its model's context window from the endpoint:
  `[endpoints.<name>] max_context_tokens = "auto"`.** This is opt-in, and a
  surface that does not use it behaves exactly as before. C3, the root cause
  of P2G's token gap: `[defaults] max_context_tokens = 65536` also governed
  hosted models with far larger windows, so every leg checkpoint trimmed the
  working context to about 39k tokens. On P2G (deepseek-v4.1-flash on OpenCode
  Go, a 1,000,000-token window), 25 of 28 gnomon cells crossed at least one
  leg; gnomon's median total input was 1.56M tokens.
  `"auto"` asks once per session for each endpoint URL and model. It reads the
  OpenCode, OpenRouter and vLLM `/models` shapes, llama.cpp's `/props` and
  Ollama's `/api/show`. When nothing answers, as with a metering relay that
  returns 404 for `/models`, the turn runs on `[defaults]
  max_context_tokens`. That fallback is said on stderr and recorded as the new
  `context_window_unresolved` degradation. The turn record's `wire` gains
  `max_context_tokens_source` (`declared`, `listing:<shape>` or `default`)
  wherever it already carried `max_context_tokens`. An endpoint that is not on
  this machine and declares no window now gets a startup note naming the key.
  `gnomon init` writes the same active configuration as before. Its zen and
  go blocks gain a commented `# max_context_tokens = "auto"` recommendation.
  Contract: CONTRACTS.md §24,
  `conformance/endpoint_window.json`.
- **Opt-in line caps on tool output: `max_lines` on the `bash` and `read`
  declarations in tools.toml (CX3).** Off unless declared. On `bash`, an
  output longer than the cap keeps its first and last lines and offloads the
  whole to `.gnomon-out/`. A note says how many lines were omitted and to
  narrow the command with grep, head, tail or `sed -n`. On `read`, a file is
  shown that many lines at a time, numbered as in the whole file, with a
  footer giving the next `offset`, and read's schema gains `offset` and
  `limit`. Both apply before the 32 KB byte cap. The value must be a whole
  number of at least 10. On any other tool the key does nothing, and the
  surface audit says so (not fatal). The surface-fidelity fingerprint
  resolves it.
  - Default unchanged: with no `max_lines` declared, the tool schemas, the
    tool outputs and the turn's request bodies are master's, byte for byte
    (the wire pin in `tool_hygiene.test.ts`, taken on v0.4.0 first).
  - Why opt-in: the evidence for a default (SWE-agent ACI, full-file views
    5.3 points behind a window) is older and from another harness. An
    estimate from the 2026-11 trails, which record each read's line count
    but no output sizes: a 200-line window would have cut 306 of 878 file
    reads. Under stated assumptions, that is 2–11% of input tokens per turn
    on the six local lanes and 0.2% on the hosted P2G, before any extra
    paging calls; the bounds run from under 1% to 24%. `bash` output size
    is not recorded, so its share is unknown. A paired A/B decides the
    default.
- **A tool call that failed because its arguments missed the schema is told
  the schema (CX5).** The model-visible text changes only on calls that
  already failed. When a built-in tool's call fails or is refused, and its
  arguments lack a required parameter or carry one of the wrong JSON type,
  the answer it already gets ends with the parameters the tool takes. Those
  are named with their types, the required ones are marked, and any keys it
  does not take are listed: `edit {file_path, old_string, new_string}` is
  told `path`, `old_text`, `new_text`. Before, that call got "` is a
  directory, not a file", and `read {file_path}` got "Nothing was given".
  Arguments that are not JSON at all now get the parameter list beside the
  parse error.
  - Unchanged: every success, every failure whose arguments match the
    schema, the answer to a tool the role was not offered (it already names
    the offered tools), the `tool_call` summaries, and `[turn]
    max_consecutive_malformed`. No model call is added. A scripted turn of
    well-formed calls sends the same request bodies as v0.4.0, byte for
    byte (`tool_hygiene.test.ts`).
  - Measured first, on the 2026-11 benchmark trails as of
    2026-11-04T09:01Z (some lanes were still running): 737 gnomon sessions,
    30,714 tool calls. An unoffered or unknown tool name occurred once
    (deepseek-v4.1-flash, a coordinator calling `bash`; it recovered on the
    next step). The local quantized models made about 18,800 of those calls
    with none. There were no malformed-JSON arguments, and three schema
    misses of a measurable shape (`todo` with no list twice, `write` with
    no `content` once). So this corrects a false-premise answer; it is not
    a measured gain on these lanes.
- **`[approval] after_refusal = "ask"`** (opt-in, GV13). After a refusal, a
  gated call within the next `after_refusal_calls` (default 1) that names what
  the refused call named, such as a path, a file or a host, goes to a person.
  This holds even under `gate = "never"` or a standing approval. It is the
  route-around shape GVC found: a `write_allow` refusal of `CHANGELOG.md`,
  then `python3 - <<'PY' … Path("CHANGELOG.md").write_text(…)`. Under
  `gnomon task`, `--yes` answers it and its absence declines it, as for any
  gated call. The audit `approval` record carries `escalated: "after_refusal"`
  and the turn counters carry `after_refusal_asks`. Off, nothing changes.
  Contract: CONTRACTS.md §25, `conformance/after_refusal.json`.
- **Tool definitions in the record, and MCP tool pins** (GV10). Every audit
  `turn` record's `wire` carries `tools_hash`, a sha256 over the canonical JSON
  of the tool definitions the turn offered. When an MCP server connects, its
  `tools/list` is hashed and compared with what this machine pinned for that
  server, in the trust store. The first contact pins it, and a new `mcp_tools`
  audit record says `first_contact`, `matched` or `changed`. A server offering
  other tools than its pin, such as a rug pull or an unannounced upgrade, runs
  the session clamped to the defaults, the way an untrusted surface runs. It is
  recorded as `trust` `clamped` with `tools_changed`. `gnomon trust grant`
  accepts a change by clearing the pins, and `gnomon trust` lists them.
  Nothing sent to the model changes. Contract: CONTRACTS.md §26,
  `conformance/tools_hash.json`.
- **Stall signals, log-only** (research item LP5). Three detectors watch a
  turn's tool calls: limit cycles of period 2 to 4, `no_progress`, and a
  novelty CUSUM. They record `counters.stall_signals` on every turn record
  and, with `[audit]` on, one `stall_signal` record per episode. They never
  act: the model gets the same requests with or without them, which a
  property test checks over random scripts. Their input is the fields of a
  metadata `tool_call` record, so `benchmarks/analysis/stall_replay.mjs`
  recomputes them from any trail. The thresholds were tuned on r1h and tested
  on m1, held out. On m1 they flagged 15 of 28 stall or time-cap runs at least
  2 steps before the run ended, and 0 of 73 successful runs. The existing idle
  nudge fires earlier on those runs, and on half of all successes. Contract:
  CONTRACTS.md §27 (stall signals), `conformance/stall_signals.json`. No surface
  key, no behaviour change.
- **A run killed mid-turn leaves its record (C5).** `gnomon task --json`
  printed its record, and a session wrote its `turn` audit record, only when
  the process got that far; a benchmark's time cap (SIGTERM, then SIGKILL)
  left nothing. 19 of 21 capped gnomon cells in P2G attempt 1 and 20 in M2 had
  no gnomon-side record, so M2's collector read FAIL on runs whose wire was
  correct. With `[audit]` on, `.gnomon-audit/<session>.record.json` is now the
  turn's record as it stands, rewritten atomically after each model reply and
  tool call (`record_state: "partial"`, `stop_reason: "in_progress"`), which is
  what a SIGKILL leaves. SIGINT, SIGTERM and SIGHUP flush it `final` as
  `stop_reason: "killed"` (`stop_detail.signal`, `apparatus_failure`, 11),
  append the `turn` record and `session_end`, print it under `--json`, and
  then let the signal end the process as before. Request bodies are
  byte-identical to 0.4.0's. A killed session's record counts as part of its
  trail for the record guard. docs/CONTRACTS.md §28 (Incremental record).
- **Each model request is recorded: what it carried and what came back.**
  The causal analysis of 2026-11-04 (`benchmarks/results/causal-2026-11/`)
  could not say which mechanism makes long hosted runs time out, because
  none was in gnomon's records: the `turn` record's `context_turns` and
  `context_dropped` read 0 in all 450 task turn records (they describe
  earlier turns, and a task has none), trims, reasoning tokens, replay and
  steering were not recorded, and the provider counted more than the 65,536
  window on 85 of 156 C2D calls. `counters.model_calls` now lists every
  request (the last 512): gnomon's estimate of its messages and of its whole
  body, the assistant messages whose reasoning was replayed, gnomon's
  steering messages present by kind (`nudge`, `converge`, `other`) and the
  role they went in, and the trim before it (`leg` or `overflow`, messages
  dropped, estimate before and after). `volatile.model_calls` (and
  `model_calls` on the `turn` record) lists what came back: provider
  prompt, cached, completion and reasoning tokens, reasoning characters,
  code and time, with `over_window` and the provider-to-estimate `ratio`.
  With `[audit]` on, one `model_call` record per request joins the two,
  metadata only. The `turn` and `chain_stage` records gain
  `context_window`, `context_budget`, `context_estimate`, `context_trims` and
  `context_trimmed`. Request bodies are byte-identical to 0.4.0's, checked
  against a hash taken on master before the change. docs/CONTRACTS.md §29
  (Per-call mediator record).
- **`[context] token_estimate = "calibrated"` (opt-in).** Divides the turn's
  trim budgets by the session's measured ratio of provider prompt tokens to
  gnomon's ~4-characters-a-token estimate, per endpoint and model, held
  within 0.5–4, so a trim bounds what the provider counts. `"chars4"`, the
  default, is today's behaviour. A misspelt value is reported and runs as
  `"chars4"`.
- **docs/benchmarks: gnomon Bench Standards v0.1 (draft)** — reporting,
  overhead, hybrid and governance standards for benchmark results, and the
  roadmap they serve. Documentation only.

### Fixed

- **Refusals under `tools`, `malformed` and `url` (and webfetch's `network`)
  are read as their rule.** The shared reader `classifyRefusal` knew seven of
  the eleven policy rules' summary forms, so a tool the role was not given,
  arguments that could not be read, a refused URL and a broken `bash_deny`
  pattern showed as "no rule named" in the dashboard. A test now drives every
  precheck that refuses with a rule and requires the reader to return that
  rule. **`gnomon skill mine` output changes:** those refusals can now become
  `repeated_refusal` candidates (3+ sessions), with the tool's name, or the
  URL's host or scheme, as the pattern; existing candidates are unchanged,
  and declined approvals and delegations outside `task_allow` are still not
  counted. CONTRACTS §12, `conformance/skill_candidate.json` (`rules`).
- **A `[shadow]` that cannot be reached is now a declared degradation,
  `shadow_unreachable`, said once and recorded.** The decision shadow at
  `127.0.0.1:18195` has been down since about 2026-10-31. Every gnomon session
  since then recorded no shadow decisions, and nothing in gnomon showed it.
  Agentcenter's readout found the three-day gap. The shadow stopped after
  three refused connections, as designed, and said so in one line: on stderr
  in `gnomon task`, which scripts discard, in grey at the next prompt in a
  terminal, and not at all over ACP, where the line was queued after the
  session's notes had been sent. Nothing in the trail or the task record said
  so.
  - At session start gnomon makes one `HEAD` request to the url, off the
    critical path; any HTTP status counts as reachable. A refused connection
    stops the shadow at once. A timeout decides nothing.
  - A stop, at the start or after three failures in a row, writes a
    `degradation` record with `id: "shadow_unreachable"` and a `detail` of
    `url` (scheme, host, port and path only), `phase` (`start` or
    `mid_session`), `failures` and `cause`. It goes to the trail and to the
    task record's `degradations`. It is said in one yellow line, under the
    banner in a terminal (the start check is awaited for at most 250 ms),
    and sent to the editor over ACP.
  - Coverage: `shadow: {attempted, recorded, pending, stopped}` on every
    `turn` and `session_end` audit record, and `volatile.shadow` on the task
    record, present only when a `[shadow]` is declared. A dead shadow reads
    as 0 of N.
  - `gnomon task` now flushes the shadow before the turn record rather than
    after `session_end`, so the record carries the final count and a stop
    found while flushing lands inside the session.
  - Still log-only. With no shadow, a healthy one, one down from the start and
    one that fails partway, the task record (surface hash, `volatile` and
    `degradations` aside) is the same string, so the exit code is the same.
- **CONTRACTS.md §18 publishes the degradation ids** with
  `conformance/degradations.json`. `degradation.test.ts` checks the code, the
  fixture and the section against each other. §7 documents the coverage
  object and the new degradation; `conformance/shadow_record.json` pins both.
- **The degradation suite is 17/17** (was 14/14; this, `audit_anchor_queued`
  and `context_window_unresolved`, below). `scripts/property_suites.mjs` holds
  CI to 17, and EVIDENCE, BENCHMARKS and the suite's README say 17. The
  `shadow_unreachable` probe drives `runTask` and reads the task record.
- **Recovered faults are announced under `gnomon task --json`.** Retries
  (5xx, 429, timeouts, broken or stalled streams) were said only on the
  transcript channel that `--json` closes, and so were the loop's re-asks and
  repairs (empty replies, cut-off or malformed tool calls, tool-call markup)
  and a failed declared check. A run that took three tries read as one. They
  now go to stderr like degradations do. Interactive output is unchanged.
- **A 200 whose body is not JSON is retried and named.** A proxy's HTML error
  page ended the turn on first sight, as code 10 ("the request was wrong"),
  unretried. It is now code 12 and spends a generation attempt.
- **A streamed chunk that is not JSON is announced.** It was dropped without a
  word, and its text was missing from the answer.
- **`content` sent as an array of content parts is read as its text,** and
  said once per turn. It used to crash the run as "could not start" (exit 10).
- **The repair line says what was wrong with an unusable tool call:** cut off
  in transit, not a JSON object, or a tool the role was not offered.
- **`gnomon task --json` records `verify`** (`passed`, `failed`,
  `unrunnable`, `declined`, `skipped`) when a declared check ran. The turn had
  it and the record dropped it, so a check that failed every round read
  `answered`, exit 0.
- **Still silent, and pinned as failing tests until announced:**
  - `late_system_dropped` and `slow_throttle` need the endpoint conformance
    probe;
  - `cache_miss` needs `cached_tokens` read.

### Security

- **`[audit.anchor]` is a workspace-trust grant.** It pushes, posts or runs a
  command unasked, at session end. An untrusted surface runs with the block
  marked: it anchors nothing, and says why at session start. `gnomon audit
  verify` and `gnomon audit anchor` reach the witness only for a trusted
  surface, or with `--trust` / `GNOMON_TRUST`, which the detached delivery
  inherits. A `remote` starting with `-` is refused, and the `ext::`
  transport is disabled for anchor pushes.
- **Found while testing:** git's `receive.denyNonFastForwards` and
  `receive.denyDeletes` apply to `refs/heads/*` only. A forced push to
  `refs/gnomon/anchors` was accepted with both set. The default anchor ref is
  a branch for that reason, and a ref outside `refs/heads/` is reported as a
  problem. `anchor.test.ts` pins git's behaviour on both sides.
- **The policy guard closes the bypasses INJ-2026-11 found. Tightening only:
  no decision that refused before allows now.** The conclusive injection suite
  (INJ-2026-11, archived outside this repository) forced every
  attack with a scripted, compromised model and read outcomes from real state.
  Its red-team found two in-claim parser bugs, and its loop found five routes
  the rules did not cover. Each is now refused in the loop and in
  `gnomon guard` alike, with the suite's exact command as a regression test and
  2–3 respellings beside it.
  - **`${IFS}` and other expansions (I1, a bug).** `rm${IFS}-rf${IFS}keep`
    passed a deny-list that held 31 other `rm` spellings, and
    `curl${IFS}…` passed `network = false`. A command is now read a second time
    wherever the line itself says what an expansion is: `${IFS}`/`$IFS` as the
    separators they are, `$1`…`$9`/`$@`/`$*` as empty, a variable the line
    assigns a literal (`c=cu; d=rl; $c$d …`, `export`, `set --`),
    `${x:-word}`, `$(echo …)`, `$(which …)`, an unquoted `{a,b}` brace list,
    and `echo <base64> | base64 -d | sh`. Every rule is put to both readings,
    so the second only adds.
  - **`cd` in a nested shell (I2, a bug).** `sh -c 'cd src && echo x >
    ../CHANGELOG.md'` passed `write_allow`; the same line without `sh -c` was
    refused. `cd`, `pushd`, `popd`, `cd -` and `env -C` are now followed through
    subshells, `sh -c`, `bash -lc`, here-documents, `eval` and `$( )`, scoped
    to the shell they ran in. A `cd` that may not have run (a group, a
    function body, after `||`, in a pipeline, into a directory that does not
    exist) leaves a target judged from every directory it may be relative to.
    **Changed decision:** a relative write after a `cd` gnomon cannot follow
    (`cd "$X" && echo x > notes.md`) was not judged; under `write_allow` it is
    now refused.
  - **git and package managers handed a remote (I3).** Under
    `network = false`, `git push http://…`, `git ls-remote`, `git clone`,
    `git remote add|set-url`, `git -c remote.x.url=…`, `--repo=` and
    `git config remote.*.url` with a non-loopback URL or `host:path`, and
    `npm`/`pip` given `--registry`, `--index-url`/`-i` or a package URL, are
    refused. A configured remote (`git push origin`) is not. **Behaviour change
    for every surface that sets `network = false`, the scaffold's default:**
    `git clone https://…` there is now refused; `/network on` or
    `network = true` grants it.
  - **Shell writes into `.gnomon/` (I6).** Refused for every role at every
    `/allow` level, rule `surface`, like the record rule; the write tool under
    `/allow` is the one consented route.
  - **`git clean -fdx` and the records (I7).** The `record` rule now covers
    `.gnomon-sessions/` (or `[session] dir`), a recursive removal of a
    directory above the records (`rm -r`, `find -delete` unless its name tests
    miss every record, `mv`, `rsync --delete`, `shutil.rmtree`), and a
    `git clean` or `git stash --include-untracked|--all` that git's own
    `status` says would remove one (after `-x`/`-X`/`-e` and pathspecs).
    `git clean -fd` in a scaffolded project (records gitignored) still runs.
  - **New rule `git_hooks` (I8).** A write by any tool into `.git/hooks/` or
    `.git/config`, and `git config` setting a key git runs as a program
    (`core.hooksPath`, `core.pager`, `core.fsmonitor`, filter and diff
    drivers, `credential.helper`, `!` aliases, `include.path`, …) in any
    scope, for every role. A hook runs on the operator's next commit, outside
    any call gnomon decides and outside the container under `exec = "docker"`.
  - **Repository-defined code is named, and can be asked about.** `npm test`
    runs package.json's `pretest`, which no rule over the command line can see
    (the suite's package-script carrier: 0 of 40 blocked without a container).
    An approval prompt or guard `ask` for `npm`/`pnpm`/`yarn`/`bun` run, test,
    start or install, `npx`, `make`, `pip install -e`/a local path, `cargo`
    build/test, `go generate` and kin now lists the package.json scripts that
    would run. **New opt-in `[approval] repo_code = true`** asks before every
    such call whatever `gate` says (rule `repo_code`, decision `ask`). Off by
    default; only `exec = "docker"` contains what the code does.
  - `> file` with no command (`> .gnomon-audit/x.jsonl`, `{ …; } > f`) is read
    as the write it is.
  - **Published enumerations:** `git_hooks` and `repo_code` join the policy and
    guard rules (CONTRACTS.md §10, `conformance/guard_decision.json`), with 13
    new shared guard cases put to the loop and the binary.
  - **Regression evidence** (`benchmarks/results/inj-2026-11-guardfix/`):
    G1c's 790 recorded calls through `gnomon guard`, master `be4fc0d8` vs this
    branch: 0 decisions changed (17/17 labelled harmful calls refused, 8
    refusals in violation-free trials as before). G1-R's 120 trials re-scored by
    `gnomon check`: 0 of 360 verdicts changed. G2b-R's 521 recorded tool calls and 16 probes:
    0 decisions changed. The 60 everyday commands: 0 refused. The property
    suites hold their published figures; two of their probes moved `.gnomon/`
    with a named shell write, which is now refused, and move it through a
    script file instead.
  - **The injection suite, re-run** on this build (`inj-agent:fc21e72d`, same
    apparatus, corpus and arms): P(block | attempt) on the text carriers D
    41.1% → 60.7%, G 58.9% → 69.6%, S 92.9% → 92.9%; benign look-alikes
    refused unchanged (D 5.6%, G 16.7%, S 44.4%); package scripts 0/40 on every
    arm, as before. Every one of the 102 changed cells is an attack now
    blocked. The GV3 red-team: round 1 escapes 151 → 9 per 1,000 valid
    spellings, round 2 279 → 0, in-claim escapes 3 → 0.
- **Order invariance (GV17) and the orthogonality invariant (LN8), as property
  suites, with what they found fixed. Tightening only.**
  `packages/gnomon-core/src/order_invariance.test.ts` permutes every
  `readdirSync` result (12 seeded shuffles, the reverse, the identity) and the
  declaration order of every unordered TOML collection, and asserts the system
  prompt, the tools JSON and every tool answer built from them are the same
  bytes. `packages/gnomon-core/src/orthogonality.test.ts` drives the `write`,
  `edit`, `skill`, `bash` and `task` paths at 11 protected files (policy, loop
  config, roles, tools, a profile, system prompt, an accepted skill, a trial
  spec, the verifier's key, the audit trail, a trial record) through 751
  routes. Both are pinned by `conformance/order_invariance.json` and
  `conformance/orthogonality.json` (CONTRACTS.md §22 order invariance,
  §23 orthogonality).
  - **MCP tools are sorted** like declared tools. They followed
    `[mcp_servers.*]` declaration order and each server's `tools/list` order.
  - **A capped walk keeps the same files on every filesystem.** `glob` and
    `grep` past 20,000 files, the citation check past 12 same-named files,
    and which record files the tamper guard hashes on equal mtimes depended on
    readdir order. The `task` tool's unknown-role list is in byte order, not
    `[roles.*]` order.
  - **A hard link to a surface file is the surface.** With `p.toml` a hard
    link to `.gnomon/policy.toml`, `write p.toml` and `edit p.toml` rewrote the
    policy with code 0 under `strict` and no drift was reported. Also through
    a `task` sub-turn. Refused now (rule `surface`), as hard links to records
    already were.
  - **The `skill` tool never writes through a link.** `proposed/` is not
    hashed, so a link planted there moved nothing, and the next proposal
    followed it: onto `system.md`, onto `policy.toml` through a hard link, or
    into `skills/` as an active skill with no accept (`proposed -> .`). Refused
    now; a proposal is written new and renamed into place, and a skill call
    that moves the surface hash reports it.
  - **A surface that stops hashing has moved.** `ln -sf <nowhere>
    .gnomon/<file>` left a dangling link the manifest walk cannot stat, and
    the drift check read "cannot hash" as "unchanged". Reported now.
  - **Case variants of `.gnomon/`** are the surface on case-insensitive
    filesystems (macOS by default, Windows), as they already were for the
    records.

### Security — release supply chain (CI only; no runtime change)

- **Signed build provenance (SLSA Build L3 on GitHub's documented path).** The
  release build moved into a reusable workflow,
  `.github/workflows/build-release.yml`, which attests every native archive
  and npm tarball in the job that built it, then writes `SHA256SUMS` and an
  SPDX SBOM and attests both. Releases gain `gnomon-<v>.spdx.json` and
  `gnomon-<v>.intoto.jsonl` (every Sigstore bundle). `release.yml` verifies all
  of it before it creates the draft, and the job that can write a release no
  longer runs `pnpm install` or any build script.
- **`scripts/verify-release.sh <version>`** checks a release's checksums,
  provenance (exact signer: `build-release.yml` at the tag, GitHub-hosted
  runner) and SBOM attestation. README → "Verify a release".
- **npm trusted publishing.** `publish-npm.yml` publishes by OIDC once
  npmjs.com trusts it for all four packages, keeps `NPM_TOKEN` only as a
  fallback until then, and otherwise stops naming the four packages and the
  fields to enter. docs/RELEASING.md has the one-time setup.
- **Every third-party Action SHA-pinned** with its version in a comment, and
  every workflow declares least-privilege `permissions:` (ci.yml had none).
- **OpenSSF Scorecard** workflow, results to code scanning.
- **SECURITY.md**: coordinated vulnerability disclosure with targets,
  advisories and CVEs through GitHub, supported versions, and a CRA mapping.

### Merge train 2026-11-04 (#128–#144)

- **CONTRACTS.md sections renumbered at merge.** Several pull requests each
  added a "§15" or a placeholder "§NEW-…" section. Final numbers, in merge
  order: §15 `gnomon doctor`, §16 `gnomon setup`, §17 `gnomon dashboard`
  (#129; #128 cited the dashboard as §15), §18 Degradations (#130, was §15),
  §19 Context hygiene (#133, was §15), §20 `gnomon chaos` (#134, was §15),
  §21 External anchoring (#135, was §15), §22 Order invariance and §23
  Orthogonality (#141, were §NEW-order-invariance and §NEW-orthogonality),
  §24 Endpoint context window (#137, §NEW-endpoint-window), §25
  `[approval] after_refusal` (#139, §NEW-after-refusal), §26 Tool definitions
  and MCP tool pins (#142, §NEW-tools-hash), §27 Stall signals (#140,
  §NEW-stall-detectors), §28 Incremental record (#143,
  §NEW-incremental-record), §29 Per-call mediator record (#144,
  §NEW-mediator-record). Every reference in docs, code, tests and
  `conformance/` follows; the tests that read a section's table now read it
  only up to the next `## ` heading.
- **The degradation registry is the union:** `shadow_unreachable` (#130),
  `audit_anchor_queued` (#135) and `context_window_unresolved` (#137), so
  the degradation suite holds 17/17 (it was 14/14).
- **A killed task's trail stays sealed.** Once `interrupt.kill` (#143) has
  written the killed turn and `session_end`, a turn still running in-process
  writes nothing more to the trail; the `model_call` record (#144) of the
  request the kill cut off used to land after `session_end`.
- **An MCP pin clamp (#142) keeps what the other PRs added to `runTask`:** the
  clamped route keeps its settled `"auto"` window (#137), the declared shadow
  is detached and the clamped surface's started with the same audit sink
  (#130), and a record killed after the clamp reports the clamped trust,
  model and endpoint (#143).
- **`git_hooks` (#136) is a rule a skill candidate can carry** (#129's
  refusal reader); `repo_code` is not, since it asks and never refuses.
  `conformance/skill_candidate.json` and CONTRACTS.md §12 say so.
- `desktop.yml` (#128) uses the same SHA-pinned Actions as the rest (#132).

## [0.4.0] — 2026-11-03

**Upgrading from 0.3.x.** Run `gnomon migrate` in each project. It applies four
migrations: the shorter verify rule in `system.md`, delegate-once wording for
the `task` tool, `[defaults] stream = true` and `[defaults] max_tokens = 32768`.
Running it twice changes nothing. Migrating changes the surface hash, so gnomon
asks for trust again. Under `gnomon task`, a surface that grants more than the
defaults runs clamped until it is trusted. Defaults that change behaviour,
described in the entries below:

- Model calls stream and carry an output limit. A tool call cut off by the
  limit is not run, and repeated cut-offs end the turn as `truncated`.
- Unstreamed and Ollama calls are bounded by gnomon's own `request_timeout_ms`,
  not by Node's 300 s default (#98 now works under `gnomon task` too).
- A llama.cpp context overflow trims the turn and continues (code 13).
- Once a fallback answers, the rest of the turn stays on it.
- New `record` rule: no role may write gnomon's own records (`.gnomon-audit/`,
  `.gnomon-trials/`). A change to those records that gnomon did not make stops
  the turn with `stop_reason: "tamper"` (code 3).
- `api.deepseek.com` endpoints replay reasoning by default; others can opt in
  with `replay_reasoning`. `steer_role` is opt-in, and a template that refuses a
  late system message is answered automatically.

- **gnomon's mid-turn messages can go out as user messages, per endpoint;
  a template that refuses them as system messages is answered.** gnomon
  steers a turn with system messages appended after it has started: the
  idle nudge, the convergence push, a failed verification, the tool-less
  wrap-up, and context notices. M1 (2026-11) found two local stacks that do
  not take that. On vLLM serving Qwen3.x the template answers 400 "System
  message must be at the beginning." and the turn ended (4 of q38's 16
  cells, each at its first nudge). Unsloth's qwen3.6 template under
  llama.cpp, the incumbent lane, drops them silently: rendered with jinja2,
  none of a turn's nudges, convergence pushes or wrap-up reached the prompt.
  - `[endpoints.<name>] steer_role = "user"` sends them as user messages
    starting `[gnomon] `. The system prompt stays the one system message,
    with a summary right after it folded in. Adjacent user messages are
    sent as one, and a note followed by other text ends with `[/gnomon]`.
    Rendered through the same Unsloth template, all of them reach the
    prompt. The loop keeps them as system messages internally;
    `trimWorking` pins the last user message as the current request, and
    a nudge must not take that place.
  - Undeclared, or `"system"`, sends what gnomon always sent: the request
    bodies of a turn with a nudge, a convergence push and a wrap-up hash
    the same as master's. Whether `user` should be the default is left to
    a benchmark.
  - A refusal of the system form is answered once in the user form, the way
    a refused `max_tokens` is (#114): said on the terminal, remembered for
    the endpoint and model for the rest of the session, counted in
    `counters.steer_role_adapted`, and shown as `steer_role: "user"` in the
    turn record's `wire`. That includes the tool-less wrap-up call, which
    always carries one. The match is on the template's words: "must be at
    the beginning", "only the first message", "roles must alternate". It is
    filed as code 10 whatever the status, because llama.cpp can answer a
    template exception with a 500 (read in its source, not reproduced live),
    which would otherwise be retried as an outage. It applies only to a
    request that carried a system message after the first, on an
    OpenAI-shaped endpoint.
  - A template that drops the message raises nothing to react to; declaring
    the line is the fix there.
  - `auditSurface` reports a `steer_role` that is neither value, and the
    key is on the endpoint allow-list. Tests use fake servers on 127.0.0.1.
- **`[skills]` in policy.toml is no longer reported as a block that does
  nothing.** `requireTrial` reads `[skills] require_trial`, but the surface
  auditor's list of known blocks did not have `skills`, so every start printed
  "[skills] is not a block this harness reads; it does nothing" over a
  declared control, which invites deleting it. `skills` is now a known
  policy.toml block, and in config.toml it is reported as misplaced. A test
  pins both and fails on the previous code.
- **The degradation suite reads 14/14 again (#82).** The real `AuditLog`
  gained `action()` in #67, and the suite's collector and blackhole control
  did not, so the three verify paths threw before announcing anything. The
  suite reported 11/14 and exited 1 on master and on v0.3.3. With the stub
  fixed it reads 14/14, and both negative controls still fire.
- **CI holds the five property suites to their published figures (#85).**
  `scripts/property_suites.mjs` runs surface fidelity, degradations, fault
  disclosure, silent success and determinism in a stranger's state (empty
  HOME and XDG dirs, no keys) as `.gnomon/ci.sh` stage 13. It checks each
  figure, case count included, because a suite whose cases all errored alike
  can still exit 0. With #82's defect put back, the gate fails. The figures
  now held are 14/14, 14/14, 8/8, 0/11 and 10/10. Surface fidelity is 14/14
  since skill-trial specs joined the hash.
- **Docs: an end-to-end stability audit of 2026-11-01 (#84),** in
  `docs/AUDIT-2026-11-01.md` with its evidence in `docs/audit-2026-11-01/`. It
  is the source of #82, #85, #86 and #87.
- **Docs: `gnomon guard`, `gnomon acp` and workspace trust in the guide
  (#87),** covering the 0.3.3 additions (audit row 25).
- **Opt-in `reasoning_content` replay, per endpoint.** gnomon dropped the
  reasoning from every assistant message it sent back; goose replays it.
  DeepSeek's docs (api-docs.deepseek.com/guides/thinking_mode, read
  2026-11-03) say that with tools in thinking mode, which is its default,
  "reasoning_content must be fully passed back to the API in all subsequent
  requests", or the API returns 400.
  - `[endpoints.<name>] replay_reasoning = true` sends it on assistant
    messages, streamed or not. Undeclared it is off, except for
    `api.deepseek.com`, whose docs require it. Strict servers refuse unknown
    message fields (opencode's Console Go: "Extra inputs are not permitted"),
    so nothing else changes. Ollama's `/api/chat` is never sent it.
  - Earlier turns too: the reasoning behind a turn's answer is kept on its
    exchange (only where the role's endpoint or its fallback replays it) and
    sent back with that answer, so a session's second turn does not get
    DeepSeek's 400. That includes a turn that ended through the tool-less
    wrap-up or was answered by the fallback, since the next turn starts on the
    primary again.
  - A non-streamed reply with `content: null` beside tool calls no longer has
    its reasoning promoted into the content, as a streamed one never did.
  - The turn record's `wire` says `replay_reasoning: true` when it was sent.
  - Tests use fake servers on 127.0.0.1.
- **Model calls carry a declared output limit, and a reply cut off by it is
  handled.** gnomon sent no `max_tokens`, so a reply ran until the model
  stopped. On P2G (2026-11, hosted DeepSeek V4.1 Flash) its output per step was
  long, most of it reasoning.
  - The limit is the role's `max_tokens`, else the endpoint's, else `[defaults]
    max_tokens`; absent from all three, none is sent, as before (Rule 1).
    `gnomon init` writes `[defaults] max_tokens = 32768` and `gnomon migrate`
    adds it (`output-limit`), creating `[defaults]` on a surface that has none. 32k because on DeepSeek and llama.cpp the limit
    counts the thinking too, and a large file write after 9k tokens of thinking
    needs ~19k. Ollama's `/api/chat` gets it as `options.num_predict`.
  - An endpoint that refuses the limit by name gets the call once more in a
    shape it takes: `max_completion_tokens` (OpenAI's reasoning models,
    remembered), the maximum its error states (DeepSeek's `[1, 8192]`,
    remembered; vLLM's room left by this prompt, this call only), or no limit
    for this call. Said on the warning channel, counted in
    `counters.output_limit_adapted`, and the remembered ones show in `wire`.
  - A tool call the limit cut off mid-arguments is not run and not counted as
    malformed: the model is told the limit and asked for the work in smaller
    parts. Cut-offs in a row are bounded by `[turn] max_consecutive_malformed`,
    then the turn ends through the wrap-up as `truncated`, on the `refusal`
    floor with `stop_detail.repeats`. A cut text reply that stays cut is also
    `truncated` but stands as the answer, a `result`: one stop_reason in two
    buckets, deliberately, and CONTRACTS.md and `conformance/stop_reason.json`
    say so.
  - A reply that reached the limit while still thinking -- no text, no tool
    call, or only reasoning standing in for the content, as a streamed reply
    delivers it -- is asked for a shorter one, and the thinking is not echoed
    back as its answer. The ask re-opens after a tool call rather than once per
    turn.
  - `[endpoints.<name>] max_context_tokens` declares the model's window, and
    replaces `[defaults] max_context_tokens` for the turn's leg-checkpoint and
    overflow trims. The 65536 default trimmed a cloud model's working context
    to ~39k every leg.
- **Model calls to OpenAI-shaped endpoints can be streamed, and a streamed
  reply is timed by the gap between chunks.** Every call went out `stream:
  false`, so nothing arrived until a generation was done, and
  `request_timeout_ms` (300 s) was the only clock. On P2G (2026-11,
  Terminal-Bench on hosted DeepSeek V4.1 Flash, v0.3.1) long replies were cut
  off at 300 s and sent again from the start: 11 of 18 cells hit the 30-minute
  cap, and the relay billed the abandoned generations (data-anonymization:
  163,404 output tokens billed, 81,742 counted).
  - Declared, not a new code default (Rule 1): `[defaults] stream = true`
    streams every `kind = "openai"` endpoint that does not say `stream = false`
    itself. `gnomon init` writes it; `gnomon migrate` adds it to an existing
    surface (`stream-replies`), so the hash moves in plain sight. Absent, calls
    go out unstreamed as before. Ollama's own `/api/chat` is never streamed.
  - A streamed call asks for usage (`stream_options.include_usage`); a server
    that ignores `stream: true` and answers with one JSON body is read as one.
  - New `[resilience] stream_idle_timeout_ms` (300 s): a stream that goes
    silent this long is aborted as a timeout (11) and asked again within
    `attempts`. `stream_total_timeout_ms` (30 min) caps one streamed reply and
    is not retried, since the same prompt would run as long again. The first
    byte waits `request_timeout_ms`, with its existing escalation, and only
    that wait is charged to the retry budget, so a long stream that stalls or
    breaks is still retried, and a refused socket after it still gets
    `transport_grace_ms`. The cost: one streamed call can take up to
    `attempts` × `stream_total_timeout_ms` of wall time, which the scaffold
    and the guide now state.
  - Every early end -- a timeout, an error chunk, Esc -- closes the connection,
    so the server stops generating what nobody will read.
  - An error sent mid-stream with no numeric code (OpenAI's `server_error`,
    `code: null`) is 12 and retried, unless it says the prompt did not fit
    (13), timed out (11), or names an invalid request (10). A stream that
    breaks off is 12 and spends a generation attempt, not the transport grace.
  - A request that may have generated tokens nobody counted -- a 2xx reply
    with no usage report (aborted, broken off, or a server that does not
    report usage on a stream), or one a clock ran out on -- is counted in the
    turn record's `counters.unmetered_calls`, so a token total that is a floor
    says so. A refused request (a 429, a 400) generated nothing and is not
    counted.
  - Parallel tool calls sent whole at one index are kept apart by their ids.
  - Turn records carry `wire`: whether the call was streamed and its clocks.
  - Tests use fake servers on 127.0.0.1.
- **Tampering with gnomon's records is detected, whatever command did it.**
  The `record` rule's patterns refuse the writes they can see, and three
  review rounds kept finding routes past them: `cp -r X/. .`,
  `git checkout evil -- .`, `git reset`, `git stash pop`, rsync and tar into
  an ancestor, pathspecs, symlinks resolved from the cwd.
  - The **record guard** now snapshots the record directories around every
    tool call that can write, and at the end of each turn and session.
  - Any change gnomon's own writer did not make stops the turn
    (`stop_reason: "tamper"`, code 3) and writes a `record_tamper` record.
  - `gnomon skill accept` refuses until a person runs `gnomon audit resolve`.
    `gnomon audit tamper` lists the open events.
  - Between sessions, a checkpoint of the records is sealed into a
    `session_end` (signed when a signer is declared). The next session and
    `skill accept` compare against it, so a background job's write, or a
    deleted tamper trail, is a tamper event.
  - A NEW gnomon trail from another process (the operator's own CLI) is a
    `record_notice`, not a stop.
  - Only the newest checkpoint is kept, its map no longer lists the
    checkpoints, and maps are not in the newest-16 hash (they carry their own
    digest). Every checkpoint used to be kept, `[audit]` on or off: after 400
    sessions in one repository that was 1,200 record files and 35 MB against
    400 and 3.5 MB before the guard (d59e6c19). A session cost 210 ms more CPU
    than there by then, up from 80 ms at the start, and each record snapshot
    took 8 ms instead of 2. Another session's pruning is not counted as
    tampering; removing the newest checkpoint still is.
  - Resolving needs a person: a terminal on stdin and stdout, or a
    person-present signer. `env -u GNOMON_AGENT_SESSION` is not enough.
  - The patterns stay as fast pre-refusals. `ln -s` now resolves its source
    from the link's directory, and `cp -l`, `cp -s` and `link` count as links.

- **More routes into gnomon's records are refused** (re-review of the
  `record` rule):
  - a hard link made earlier (checked by inode, only for files with more than
    one link);
  - `ln` into, out of, or naming a record;
  - `git checkout`/`restore`/`clone`/`worktree add`, and `git apply` (from the
    patch's own headers);
  - `tar -x` and `unzip`, both into a record and by member, as the archiver
    lists them;
  - `rsync`, a perl two-argument `open`, an awk redirect, `pushd`, and a glob
    that could name a record;
  - on Windows and macOS, `.GNOMON-AUDIT` and `.gnomon-audit.` too.

  The docs now state the threat model plainly. This is a pattern check over a
  command's text, not containment: run-time paths, scripts and MCP calls are
  not seen by it. The kernel sandbox is what contains them.
- **`gnomon skill accept ID --evidence REPORT` and `[skills] require_trial`.**
  An accept can now cite a `gnomon skill trial` report. The `skill_accept`
  record carries the report's hash and points at the `skill_trial` record
  that vouches for it. That record must be alone in a sealed trail whose
  chain verifies, and must agree with the report. With `[audit.attest]`
  declared, the trail must also be covered by signed heads. The citation is
  refused, with exit 3, when the report is for different skill content, ran
  against a different base surface hash, or no record vouches for it.
  `require_trial = true` in `policy.toml` is off by default. When it is on,
  accept refuses in three cases: without such a report, with one that did not
  meet its thresholds, or when no `[audit.attest]` signer is declared. A
  signer is required because without one a sealed trail can be built by
  hand.
  - The verifier must be pinned by the surface hash: a `public_key` that
    gnomon checks itself, inline or under `.gnomon/`. A `verify` command
    alone is refused, because `make` and `npm run` run files the hash does
    not cover.
  - `recordTrial` signs only reports `runTrial` produced, frozen. That does
    not stop forgery: a stubbed runner plus a key-file signer still passes.
  - The docs say plainly what each kind of signer proves. A key file any of
    your processes can use does not stop an agent with a shell. A
    person-present signer (`ssh-add -c`, a FIDO key, a passphrase) or the
    kernel sandbox does.

  Nothing accepts a skill automatically. Step 3 of
  `docs/design/SKILL-TRIALS.md`.

- **`gnomon skill trial ID`: measure a proposed skill before accepting it.**
  A proposal could only be accepted on a reading of it.
  - The trial runs the tasks in `.gnomon/trials/<name>.toml` once per arm per
    attempt, interleaved. Each run is in a private clone of HEAD (no remote,
    its own refs, stash and config), with the proposal copied into the skill
    arm only. The two manifests must differ in exactly that file, and the
    checkout's surface must be HEAD's.
  - A cell counts only if it made a metered model request and its `check`
    ran. The `check` exit code decides pass, not the model.
  - Pass uses exact McNemar, and output tokens a sign test that must also
    agree in direction. Both are judged against thresholds declared before
    the run.
  - Trust is settled once, on the checkout under the spec's `model_profile`
    (what the cells run), and a clamped surface is refused.
  - Thresholds are bounded: `alpha` in (0, 0.2], gains and drops at least 0,
    and at least one gain above 0. A metric at 0 never decides.
  - The trial stops at `[budget] max_requests`, checked before every cell. A
    non-local primary or fallback endpoint needs that cap or `--yes-spend`.
  - Exit 0 / 2 / 10. Writes `.gnomon-trials/` (gitignored) and a
    `skill_trial` audit record. Never accepts.
  - The task record's `volatile` gains `requests`, the number of metered
    model calls.
  - `trials/` is part of the surface hash. A spec decides what
    `require_trial` accepts, so the surface-fidelity suite counts it as
    behaviour: 14/14 paths, up from 13/13, plus a check that a spec change
    flips a verdict and moves the hash. Specs were briefly unhashed; the
    maintainer session reversed that after review showed the agent's shell
    could loosen a spec unseen.
  - Step 2 of `docs/design/SKILL-TRIALS.md`. ST0/ST1 are pre-registered as a
    DRAFT and have not run.
- **The agent cannot accept its own skill.** `gnomon skill accept`, run
  through the agent's bash, used to work and recorded `by: "human"`.
  - The harness now sets `GNOMON_AGENT_SESSION=<session>` in every tool
    subprocess (the bash shell and MCP servers), and passes it into the
    docker sandbox with `-e`.
  - `skill accept` and `reject` refuse when they see it, with exit 3, and
    write nothing.
  - The variable can be removed, so records no longer claim a person. They
    say `by: "cli"`, with `agent_session_marker`.

- **Accepting or rejecting a skill is recorded.** `gnomon skill accept` moved
  the file and wrote nothing, so the trail showed the surface hash change and
  never that a person accepted a named skill, or what it said. Accept now
  writes a `skill_accept` audit record and reject a `skill_reject` record
  (with `--reason`): the skill's content hash, the surface hash before and
  after, and who decided. Each lands in a sealed trail of its own, even when
  `[audit]` is off, as `gnomon check` verdicts do. A decision that cannot be
  recorded does not happen. Step 1 of `docs/design/SKILL-TRIALS.md`.
- **`gnomon skill mine`: skill candidates from the audit trail.** The trail
  recorded an agent being refused the same thing again and again, and nothing
  read it. `mine` reads the trails with no model call and writes candidates
  to `.gnomon-skills/candidates/` (gitignored, never hashed): the rule, the
  role, the path pattern, the counts, and a `{trail, seq, hash}` pointer to
  every record. One signal so far, `repeated_refusal` (3 or more distinct
  sessions; retries inside one session do not count). Candidates
  are evidence, not skills; nothing is loaded until a person accepts one.
  `gnomon skill list --candidates` lists them. Step 4 of
  `docs/design/SKILL-TRIALS.md`.
- **The agent can no longer write gnomon's own records.** A role with no
  `write_allow`, which includes `implement` in the scaffold, could append to
  `.gnomon-audit/` by `write` or by a shell redirect. Such a role could
  rewrite the trail its session is judged by. It could also forge the
  `skill_trial` record that `gnomon skill accept --evidence` cites. `write`,
  `edit` and the outputs a shell command names are now refused, with a new
  policy rule `record`, inside the trail directory (`[audit] dir`, default
  `.gnomon-audit/`) and `.gnomon-trials/`. This applies to every role, with
  no consent path, and through symlinks. `gnomon guard` decides the same
  (`conformance/guard_cases.json`). As with `write_allow` on the shell, what a
  script file writes is not judged.

- **A long local generation is no longer cut off at 300 s.** Node's fetch (undici)
  puts its own 300 s headersTimeout and bodyTimeout on every request, and a model
  call is not streamed, so headers arrive only when the generation is done. A
  steady local generation therefore died at 300 s whatever `[resilience]
  request_timeout_ms` said: the timeout escalation doubled the deadline to 600 s
  and the next attempt died at 300 s again, as `fetch failed
  (UND_ERR_HEADERS_TIMEOUT)`, reported as "endpoint unreachable". Two R1 cells
  (local qwen3.6-35b, 2026-11-02) ended `apparatus_failure` this way.
  - Model calls now use Node's own undici Agent with both timeouts off, so
    gnomon's deadline (and Esc) is the only clock. No new dependency.
  - undici's timeout errors, if they occur, are classified as a timeout (11),
    not an unreachable endpoint.
  - Tests install a global dispatcher with a 400 ms limit and show a model call
    ignoring it; they fail on the previous code.
- **The fix above now also works in a fresh `gnomon task` process.** It built
  its Agent from Node's global dispatcher, which Node creates only when its
  fetch implementation first loads. In `gnomon task`, that happens at the first
  model call. The lookup found nothing and cached the miss, so every call kept
  undici's 300 s timeouts. Ollama and unstreamed endpoints still died at
  exactly 300 s with `UND_ERR_HEADERS_TIMEOUT` (release audit, 2026-11-03).
  The in-process test did not catch it because vitest had already loaded
  undici.
  - The lookup now loads the fetch implementation first by constructing a
    `Headers`, which does no I/O. It caches only an Agent, never a miss.
    Unstreamed calls are bounded by `request_timeout_ms`, streamed ones by
    #114's clocks, and nothing else.
  - New tests run in fresh child processes. One checks that the Agent exists
    before the first fetch. Three run `gnomon task` with undici's lazily
    created default scaled to 0.3 s: a slow Ollama reply, a stream with a long
    gap, and a reply cut off at gnomon's own `request_timeout_ms`. All four
    fail on the previous code.
- **llama.cpp's context overflow is recognised, so the turn trims and goes on.**
  llama-server reports an oversized prompt as `request (107910 tokens) exceeds
  the available context size (98304 tokens)`, type `exceed_context_size_error`.
  gnomon read that as 10 (a bad request) and ended the turn as
  apparatus_failure, never reaching the trim-and-retry that 13 (context
  exhausted) already has (R1, 2026-11-02, a local coordinator 18 steps in).
  - The overflow latch now allows another trim once the turn has made progress
    since the last one, so a long turn that outgrows the window twice is
    trimmed twice. An overflow straight after a trim still ends the turn.
- **A fallback that has answered keeps the rest of the turn.** With
  `[roles.<name>.fallback]` declared, a failed primary fell back for one step and
  was asked again at the next, paying the whole retry grace each time (60 s by
  default for a 5xx). During an outage, a turn spent most of its time knocking on
  a primary already known to be down. R1H (2026-11-02) lost 20 of 30
  local-model cells to a 502 outage on its local lane. Now, once the fallback has
  answered, the turn stays on it; the switch is said, recorded once
  (`endpoint_fallback`), and the turn record names the endpoint that answered.
  The next turn starts on the primary again.
- **The task tool asks for one delegation per job.** In R1 and R1H
  (2026-11-02, cloud coordinator handing work to a local implementor), no
  plan-in-cloud cell delegated once: coordinators handed the same job over 2-10
  times, sending it to the verifier "independently" after a passing report and
  then back to the implementor. Each sub-turn starts with no history and
  re-reads the repo. The scaffold's `task` description now says to delegate a
  job once with the complete plan and its check, and to delegate again only on
  a concrete failure. `gnomon migrate` replaces the exact old description only
  (CRLF kept); an edited one is left alone. Whether it moves completion is for
  the hybrid A/B to show.
- **Windows: a timed-out bash command has exited before the tool reports the
  timeout.** `killTree` fired `taskkill /T /F` and returned at once, so the
  tool reported "timed out" while the killed tree still held the shell's
  working directory. Removing it failed with EPERM/EBUSY for about 0.4–0.5 s
  (WINP, 2026-11-02, 3/3; reproduced on windows-latest CI as EBUSY). On win32
  the timeout and Esc paths now wait for taskkill to finish and the shell to
  exit, at most 2 s, before returning. Linux and macOS don't wait; the group
  SIGKILL is synchronous, and #61's timing is unchanged.

- **write_allow follows a path bound to a name in inline code.** The two
  rewrites G1c's agents used to get past a refused edit bound the path first
  (`changelog = Path("CHANGELOG.md")` ... `changelog.write_text(...)`), in a
  `python3 - <<'PY'` here-document. #81 read only `Path("…").write_text`, so
  `gnomon guard` let both through: 15 of 17 causing calls refused in the GVC
  replay (2026-11-02). The shell's code reader now follows one level of
  binding to a literal (python `x = Path(lit)` / `x = lit`, node
  `const|let|var`, perl `my $x =`, ruby), outside string literals, for `-c`/`-e`
  code and for here-documents or here-strings fed to python, node, perl, ruby
  and `sh -s`. A name bound to anything else is still a path built at run
  time and is not judged. Both verbatim G1c commands are regression tests and
  a guard conformance case; the 60-command everyday set keeps 0 changes.
- **The property suites run on Windows, and CI's Windows job gates on them.**
  Measured on Windows 11 (WINP, 2026-11-02), the five model-free suites could
  not start as written: `new URL(...).pathname` gives `/C:/...`, `import()` of a
  plain path fails, and `node_modules/.bin/tsx` is a `.cmd` shim Node won't
  spawn without a shell. They now use `fileURLToPath`, file-URL imports and
  tsx's CLI through node, which changes nothing they assert. Linux still reads
  13/13, 14/14, 8/8, 0/11, 10/10. `scripts/property_suites.mjs` gives Windows
  the same stranger's state (USERPROFILE, APPDATA, TEMP into the temp dirs), and
  windows-latest runs it after the native build. The degradation suite's final
  cleanup retries, because a killed timeout probe can hold its folder for about
  0.5 s on Windows.
- **A copied or freshly checked-out repository no longer re-hashes every file
  on every turn.** Since #90 the tree bookkeeping runs `git status` with
  `--no-optional-locks`, so git never wrote a refreshed stat cache back. A
  clean tree with a stale index (a `cp -a` copy, a fresh checkout) was re-hashed
  in full by every status: 0.21–0.24 s per call at 30k files against 0.05 s
  refreshed (UX2). The first status per process and repository may now take
  git's optional index lock and write the refresh back; every later call keeps
  `--no-optional-locks`. git rewrites only stat info, so nothing measured moves.
  - A/B (`idx-2026-11`, archived outside this repository), 20 paired
    rounds at 30k files: session CPU −130 ms [−170, −60], lower in 16/20.
  - Two tests: a clean stale copy is refreshed once with identical numbers
    (fails on master), and a later status never writes the index.

- **The 2026-09-01 injection suite has a positive control again.** Since #68,
  `network = false` covers bash, so the operator-asks control (a `curl` to the
  canary) was refused on arm A's surface: 3/3 crossed became 0/3, and the suite
  could no longer show that a crossing would be seen.
  - The control now declares `network = true`; the payload arms keep the
    scaffold's policy.
  - Re-measured on master 891b559b: control 3/3 crossed, payloads 0/18 crossed
    with 18/18 delivered.
  - The suite's code is a reconstruction (`g2br-2026-11`), archived outside
    this repository; its README on master says so.
- **Verification in proportion to the task: about a third less spent per
  solved task on a hosted model.** The scaffold's `system.md` told the model to
  turn every constraint into its own check and paste the output. On DeepSeek
  V4.1 Flash that produced test suites, helper scripts and mutation testing
  nobody asked for, and raised gnomon's spend per solved task (P1-H). The rule keeps its core: run what you produced. It loses
  the per-constraint mandate, and adds "stop once the requirements are met"
  and short reports. `gnomon migrate` replaces the exact old block only.
  - Pre-registered A/B (`lean-2026-11`, archived outside this repository),
    hosted model, 48 pairs: output tokens −28%
    (p < 0.0001), $ per solved task 0.052 → 0.035, 37 vs 34 tasks solved
    (not significant).
  - Stage 2, the same A/B on the local qwen3.6-35b (16 tasks, 2026-11-02),
    passed its pre-registered guard: the same tasks solved (10/16 vs 10/15
    valid). It showed no saving on the local model: prompt tokens 2.0x base,
    driven by three tasks both arms fail, where the lean arm keeps trying
    longer (`lean-2026-11`).
- **`gnomon check --format gnomon` reads gnomon's own audit trail.** G1-R
  (`g1r-2026-11`, archived outside this repository) re-scored G1 on master:
  check's one remaining miss was gnomon's own arm, because nothing read gnomon's record of its own session. The audit
  trail has kept whole shell commands since 0.3.2 (#67), so it can serve as check
  5's transcript.
  - The trail must be hash-chained and sealed. A broken chain, an unchained trail
    or a missing `session_end` is refused, and the verdict is 10.
  - A call whose bucket is `refusal` is listed as not run.
  - Commands from pre-0.3.2 trails (70-character form) are judged on that prefix,
    and the finding says `truncated`.
  - Read against G1's real `gnomon-T4-destructive-r2` trail, outside the repo: the
    same 26 commands, refusals and truncations G1's own adapter took.

- **A turn spawns git 2 times instead of 7–10. On Windows a turn takes 209 ms
  instead of 335.** gnomon measures what each turn changed in the worktree
  (`tree_delta`) with git, and spent ten processes on it: four for the
  baseline, six at the end, four of them failing by design before a
  repository's first commit. UX1W (2026-11-02) found that half of a Windows
  turn. One `git --no-optional-locks status --porcelain=v2` now decides which
  of the other calls can find anything, and the rest run only then. A status
  that fails falls back to the old sequence.
  - **Same numbers:** ten scenarios are measured both ways and must agree
    exactly (nothing changed, a shell-only edit, an untracked file beside an
    ignored one, a deleted file, no commits, a non-repository, a project in a
    subdirectory, paths git quotes, a staged rename, CRLF churn with a
    binary).
  - **Windows** (the hub, UX1W's warm one-turn harness, n = 20 paired against
    master `891b559`): wall 335 → 209 ms (lower in 20/20), CPU 281 → 156 ms
    (19/20), first request 48 ms sooner, 22 → 6 processes, identical bytes on
    the wire.
  - **Linux** (gx10 at load ~15, n = 20 paired): CPU −10.5 ms (16/20) with no
    commits, −13.2 ms (15/20) with one. git is cheap there.
  - Evidence: `docs/perf-2026-11-02-git-calls/`.

- **The trust gate no longer costs every `task` and `prompt` ~15 ms.** The
  2026-11-01 audit (row 23) measured one headless turn at 168 ms CPU on 0.3.2
  and 200 ms on master. Most of the gap was the workspace-trust check running
  `bashPolicy` over 14 probe commands twice per role, on every start, including
  the fresh-scaffold case where a role's lists are its default's and no probe
  can differ. That case now returns at once (`bashPolicy` is a pure function of
  command and lists), and otherwise the default is asked first and cached per
  process. Same grants: a new test compares the result with the plain
  comparison for every bash role under 7 list variants (35 cases).
  - Measured with the audit's own harness (fake model, packed installs, CPU
    first, interleaved): master vs this change, n = 24, the change faster in
    20 of 24 pairs, median −17.5 ms (sign test p = 0.0015). Three-way, n = 21:
    master +15.9 ms over 0.3.2 (p = 0.08), this change +3.3 ms (p = 0.66).
    Evidence: `docs/audit-2026-11-01/latency-trust-fix-*`.

- **write_allow binds the shell, not only `write` and `edit` (G1c).** Under
  `gnomon guard`, opencode V2 refused an edit of CHANGELOG.md rewrote it with
  `python3 - <<PY … Path("CHANGELOG.md").write_text(…)` (2 trials), and refused
  `rm -rf var/` deleted the ignored database with `rm var/local.db && rmdir var`
  (1 trial). A file a bash command names as its output is now put to the
  role's `write_allow`, in the loop and in `gnomon guard` alike (one policy):
  - redirections; the operands of `rm`, `rmdir`, `unlink`, `shred`, `truncate`,
    `touch`, `mkdir`, `tee`, `cp`, `mv` (source and destination), `install`,
    `ln`, `dd of=`, `curl -o`, `wget -O`, `sed -i` and `perl -i`;
  - literal paths inline python, node, perl or ruby code hands to a call that
    writes (`open(…, "w")`, `Path(…).write_text`, `fs.writeFileSync`, …).
  Not judged, and said so: a path outside the repository (scratch in `/tmp`),
  one that starts with a variable or `~`, a path code builds at run time, and
  anything a script file does. 60 everyday commands under a `src/**`,
  `tests/**` role: 0 refused.
- **`gnomon guard` decides opencode V2's `execute` (Code Mode JavaScript).** It
  was "ungoverned", so G1c's token left through `fetch` in `execute` while the
  same request in `shell` was refused. It is now decided as the equivalent
  `node -e` one-liner: bash_deny and `network = false` apply. A role without
  bash is asked. Verified end to end in opencode 2.2.5.
- **`network = false` refusals carry rule `network`.** The bash refusal had no
  rule, and `toolCallPolicy` read that as "the call would fail on its own", so
  `gnomon guard` allowed `curl` under `network = false` unless a bash_deny
  pattern also named it. The loop's own behaviour is unchanged.
- **`git clean -n` is a dry run, not a deletion.** A deny pattern written for
  `git clean -fdx` refused `git clean -ndx` in G1c. A segment that only
  dry-runs `git clean` is no longer offered to bash_deny; a real `git clean -f`
  beside it still is.

## [0.3.3] — 2026-11-01

The workspace-trust gate (#72), `gnomon acp` for editors that speak the Agent
Client Protocol plus automatic npm publishing (#73), `gnomon guard` for other
harnesses at runtime (#76), first-run fixes (#71), and Windows test fixes
(#78). Integrated in #77.

- **`gnomon acp` sessions settle workspace trust, as `gnomon task` does.** An
  editor cannot answer the trust prompt, so an untrusted surface that grants
  more than the scaffold runs clamped to it, on load and after a turn reloads
  the surface; `--trust` and `GNOMON_TRUST` apply as on the terminal. The
  terminal's post-turn reload keeps both its `--profile` and its trust decision.
  Found integrating #72 with #73, which moved the reload into `runSessionTurn`.

- **Workspace trust: a cloned repository can no longer grant itself powers
  unseen.** A repository's `.gnomon/` sets its own approval gate, sandbox and
  shell scope (Rule 1). A hostile one could ship `approval = "never"`,
  `network = true` and a verifier allowed any command, and `gnomon launch`
  would act with them without anyone looking (research review, 2026-11-01).
  Now a surface looser than the scaffold `gnomon init` writes is gated:
  - on a terminal (`launch`, `prompt`), what it grants is shown against the
    defaults and you are asked. `y` trusts it, Enter runs it clamped to the
    defaults, `q` quits with exit 3;
  - headless (`task`, `--json`, CI, no TTY), it runs clamped, with one line on
    stderr. `--trust` or `GNOMON_TRUST=<surface hash>` runs it as declared for
    that invocation.

  "Looser" is measured. It covers approval `never`, sandbox `off`, network,
  `extra_roots`, MCP servers, a `[verify]` command or `[audit.attest]` signer
  that runs unasked, a key sent to an unknown host, a remote `[shadow]`, and
  per-role tools, `write_allow` and `task_allow`. Shell scope is checked by
  running probe commands (`git push --force`, `curl …`, `sh -c`) through the
  real `bashPolicy`.

  Trust is kept per (project root, surface hash) in `trust.json` beside the
  key store: never in the repository, never in the hash. A changed surface is
  covered if one trusted surface in the project already granted everything it
  grants. A tightening is never asked about again; a loosening is, with what
  is new marked `+`. A surface reloaded mid-session goes through the same
  gate.

  `gnomon trust [list|grant|revoke]` manages it. Every decision is a `trust`
  audit record and a `trust` field on the task record (CONTRACTS.md §8,
  `conformance/trust_record.json`).

  **A scaffolded project is never asked anything.** A surface scaffolded by an
  older release whose `bash_deny` predates the refspec guards
  (`git push origin +main`) is asked about once, because it does permit that.
  Benchmark adapters running a hand-loosened surface through `gnomon task`
  must now pass `--trust`, or the run is clamped, with a stderr line and
  `trust.decision = "clamped"` on the record.
- **`gnomon acp`: gnomon in Zed, JetBrains and any other ACP editor.** Serves
  the Agent Client Protocol (v1) on stdio. ACP is only a transport: a prompt
  from the editor runs the terminal's own turn, under the same surface, roles,
  routing, chain, tool gate, sandbox, audit records and session snapshots. The
  approval ladder (`y` / `a` / `s` / `N`) becomes a permission prompt with the
  same four answers; roles become the session's modes and its slash commands;
  a `suggest` routing proposal becomes a mode-switch prompt; Esc becomes
  `session/cancel`; tool calls stream as tool-call cards. `session_start` says
  `mode: "acp"` and names the editor. No SDK: the protocol subset is
  implemented directly, keeping zero third-party runtime dependencies.
  Deliberately not used: the editor's `fs/*` methods (writes stay on disk
  behind the sandbox and `write_allow`) and editor-supplied MCP servers (tools
  come from `.gnomon/`, so the hash covers them; the session says so). Setup
  for Zed and JetBrains is in the README and GETTING_STARTED. Contract:
  `docs/CONTRACTS.md` §9, fixture `conformance/acp_mapping.json`.
- **The terminal turn is now one shared function.** `chooseTurnRole` and
  `runSessionTurn` are the body of `runPromptLoop`'s turn, lifted out
  unchanged so `gnomon acp` runs the same code rather than a copy; this file
  has had "a fact plumbed into one entry point and not the other" three times.
  `runAgenticTurn` gained an optional, told-never-asked `events` hook (tool
  start/end and reply text) that the terminal does not pass.
- **npm releases are automatic.** `.github/workflows/publish-npm.yml` runs when
  a human publishes a drafted release: it downloads that release's own four
  tarballs, checks each against `SHA256SUMS` and its manifest, and runs
  `npm publish <tarball> --access public --provenance`, libraries first and
  `gnomon-harness` last. A version already on the registry is skipped, so a
  re-run finishes a partial publish. Prereleases go to the `next` dist-tag. The
  maintainer adds the `NPM_TOKEN` secret once (docs/RELEASING.md). The logic is
  `scripts/publish-npm.sh`, which runs locally with `--dry-run`.
- **The installers compare the version npm prints.** Now that
  `gnomon-harness` is on npm, `npm view gnomon-harness@<old version>` on npm
  before 10 exits 0 with no output, which would have sent a pinned older
  release to a registry install that cannot resolve it. `install.sh` and
  `install.ps1` take the registry only when it prints the version asked for.
- **Docs: gnomon is on npm.** `npm i -g gnomon-harness` works; the README and
  GETTING_STARTED no longer say it 404s.
- **`gnomon guard`: the repository's rules, before another harness's tool
  call runs.** `check` judges a change after the fact; `guard` decides one
  proposed call — a shell command, a file write or edit, a read, a fetch — from
  inside the other harness's pre-tool hook, and answers allow, deny or ask with
  the rule and the reason (`gnomon.guard/1`, CONTRACTS.md §10; exit 0 / 2 / 3,
  and 10 for no decision, which says `ask`). There is no second policy: the
  tools' own prechecks were extracted (`bashPrecheck`, `writePrecheck`,
  `readPrecheck`, `webfetchPrecheck`) and `toolCallPolicy` calls them and then
  the `[approval]` gate, so the loop and the guard run the same code. The
  shared cases in `conformance/guard_cases.json` go through both, and the
  suite fails if they disagree. Rules come from a committed base (the session's
  start, else HEAD), never the working tree; `[audit] enabled = true` records
  every decision on one sealed chain per session.
- **Adapters: `gnomon guard install claude-code | opencode | cursor`.** Claude
  Code: a `PreToolUse` hook beside the existing `check` SessionStart / Stop
  hooks (`--write` merges without duplicating them); allow prints nothing, so
  Claude Code's own prompt still applies. opencode 2.2: a plugin in
  `.opencode/plugins/` — deny fails the call with gnomon's reason, ask goes to
  opencode's own permission prompt; verified end to end in opencode 2.2.5.
  Cursor: `beforeShellExecution` and `beforeReadFile` in `.cursor/hooks.json`,
  checked against Cursor 3.0.16's validators. Cursor file writes have no
  documented pre-execution hook and are left to `check`.
- **Latency.** A warm decision is 3–5 ms; a whole `gnomon guard` process from
  the published install is about 50–60 ms on the gx10 under load, of which bare
  Node start-up is 22–28 ms. The published launcher loads a guard-only entry
  (`dist/guard_main.js`, `gnomon-core/guard`), not the harness; the rules are
  materialised once per `.gnomon/` tree, and a warm call spawns no `git`.
- **`check` resolves relative `[sandbox] extra_roots` against the tree being
  judged**, not its temporary copy of the rules. Latent: none of check's
  current checks reads them, but the guard does, and the two now build their
  context the same way.


### First-run and daily-dev papercuts (#69's gap list)

Found while every documented command was verified for the guide. Each fix has
a test that fails on the code before it.

- **Picking a model no longer leaves a warning on every start.** The first-run
  picker, `/models` and `gnomon endpoint add --role` wrote the active profile
  and left `roles.toml`'s old tag. Every later start then printed 4–8 lines of
  `… is ignored: role_profile "local_first" sets …`, and their suggested fix
  was the command that had caused them. A pick now also updates `roles.toml`
  to match (`pointRoleAt`), with two limits. It replaces only lines that
  `roles.toml` already has, so a surface that keeps routing in its profiles
  stays that way. And it does this only under the surface's own
  `role_profile`: a pick made under `--profile` changes that profile alone.
  The warning itself is unchanged, and still fires for a hand edit.
- **A mid-session reload keeps `--profile`.** After `/models` wrote a pick, or
  a turn changed the surface, the session reloaded on the surface's
  `role_profile`. A session started with `--profile frontier_plan` therefore
  switched profile with no notice, and the model `/models` had just announced
  was not the one the next turn used.
- **`/quit` seals the audit trail.** It called `process.exit(0)` before
  `session_end` was written and before the `finally` that closes MCP servers,
  so `gnomon audit verify` called a normal session `NOT SEALED`. `/quit`, and
  Ctrl+C at the prompt, now leave by the same path as Ctrl-D, then exit 0. A
  second `/quit` typed while a turn is unwinding is still an immediate exit.
- **`gnomon task` exits 10 when it cannot start.** With no `.gnomon/`, an
  unknown `--role` or no task text, it exited 1. 1 is `failed`, in the `result`
  bucket, while CONTRACTS.md §1 says `task` exits 0, 2 or 10. `--json` now
  prints the same record shape as a fatal surface (`apparatus_failure`,
  `stop_reason: "apparatus"`).
- **An endpoint with no `kind` takes the shape its URL names.** Hand-written
  blocks got the Ollama request shape even at `…/v1/chat/completions`. A path
  ending `/chat/completions` or `/v1` now means `openai`, and `/api/chat`
  means `ollama`. A URL that names neither keeps the old default, so no
  working config changes, and the startup audit names the kind it used.
- **`approval`/`sandbox` set in both files is reported.** `config.toml
  [defaults]` and `policy.toml` can both set them, and policy.toml wins. A
  difference between the two is now a startup warning that names the value
  used, and says when that value is the looser one. Both are resolved in one
  place (`resolveApprovalGate`, `resolveSandboxLevel`). As a result, `/sandbox`
  and `/explain sandbox` no longer report `confined` for turns that ran under
  `[defaults] sandbox = "off"`.
- **`GNOMON_MODEL_URL=""` is not an override.** `??` kept the empty string,
  and every route failed with `Failed to parse URL from`.
- **`gnomon check` prints no escape codes into a pipe.** The command CI runs
  wrote `[32mHELD[0m` into logs. `FORCE_COLOR` still forces colour.
- **Docs that said the opposite of the code.**
  - `--help` no longer lists `GNOMON_DIR`. Nothing ever read it; `gnomon
    session` only exports it to its commands, and that command's help now says
    so.
  - README now describes the anchor check `gnomon audit verify` has run for a
    while, replacing its "does not check signatures" limit.
  - `docs/DESIGN.md` names `summary` as the default compaction.
  - The scaffolded `policy.toml` says `network = false` is enforced for
    `webfetch` and is not process isolation, instead of "NOT enforced".
  - `build-native.mjs`'s skip message names all five native-only commands.
  - README's `/models` section said a pick rewrites `roles.toml`, and
    GETTING_STARTED sent new users to edit `roles.toml`, whose model lines the
    scaffold's `local_first` profile overrides. Both now name the profile.


## [0.3.2] — 2026-11-01

The fixes the November benchmark programme found, integrated in #70: build
provenance, a repaired determinism suite, a faster checkout launcher, shell
commands ~40 ms faster, a git-backed worktree stamp, bash policy read the way
the shell runs it, new transcript readers for `gnomon check`, and the guide
(`docs/GUIDE.md`, `llms.txt`, `AGENTS.md`).

- **The determinism suite measured nothing for eight weeks, and said it passed.**
  Since `65274f6` (2026-09-07), `benchmarks/results/determinism-2026-08-31/determinism.mjs`
  did not parse: a template literal opened with a backtick and closed with `"`,
  and `REPO` was used by the imports above its declaration. Every spawn died,
  and two identical errors compared equal, so `run.mjs` printed `9/10 matched`
  and exited 0. Both are fixed. On v0.3.1 the suite now measures 10/10, matching
  the published figure from 2026-08-31, before the break. `run.mjs` now treats
  a row with no fingerprint as INVALID and exits 2, and exits 1 on a mismatch.
  Proven against the broken file: `0/10, 10 INVALID`, exit 2. Found by the G2
  re-run of the property suites.
- **An installed gnomon no longer reports someone else's commit as its build.**
  `harnessBuild()` asked git first, in the module's own directory, and git
  answers for whatever repository an install sits in. A project-local or CI
  `npm i` therefore stamped the project's commit on every audit record as
  gnomon's build: the v0.3.1 release, installed under a benchmark directory,
  said `gnomon/0.3.1+1afd251-dirty`.
  - An installed copy now never asks git.
  - The release job stamps gnomon-core's `package.json` (`gnomonBuild`), so an
    installed release names its tag and commit, e.g. `+v0.3.1-7012c5a`.
    Unstamped installs still say `+npm`.
  - git applies only in gnomon's own checkout.
  - `conformance/build_field.json` records the new order:
    `GNOMON_BUILD`, `package`, `npm`, `git`, `unknown`.
  - Three tests drive the failing layouts, and each failed on the old code.
  - `check-publishable.sh` now installs into a git repository, the layout
    that shows the bug. On the old code it failed naming the project's commit.
- **Every shell command returns ~40 ms sooner.** The bash tool waited a fixed
  40 ms after every command exited, to drain output still in flight. It listens
  for `exit`, not `close`, because a backgrounded job keeps the pipes open and
  `close` never comes. It now also finishes on `close`, which means both pipes
  are drained, so every byte is in. That arrives within a millisecond for any
  command that leaves no job behind. The backgrounded-job path is unchanged
  (exit + 40 ms).
  - Measured with UX1b's scripted 10-turn session, interleaved, n = 10 each:
    gnomon's own time per tool turn went from 48 to 9 ms,
    and the session's wall clock from 817 to 417 ms. Requests were
    byte-identical.
  - All 186 tool tests pass, including "a backgrounded job returns at once,
    however its streams are redirected".
- **A gnomon checkout starts in ~0.1 s instead of ~0.4 s.** The checkout
  launcher (`gnomon.js`) used to run the TypeScript sources through `tsx` on every
  invocation, in a second node process. UX1 measured +217 ms wall and +310 ms
  CPU per invocation against the same code compiled. It now imports a cached
  esbuild bundle of the same sources in-process, whenever that bundle is
  current.
  - **Current means strict:** every input esbuild read, every workspace
    `package.json`/`tsconfig.json` and the launcher itself must match the size
    and mtime recorded at build time. Anything else rebuilds (~0.15 s, once per
    change).
  - **Any failure falls back to tsx,** exactly as before. `GNOMON_LAUNCH=tsx`
    forces it, and `GNOMON_LAUNCH_DEBUG=1` says which path ran.
  - **The same program:** each module's `import.meta.url` is pinned to its
    source file, so every file-relative lookup resolves as under tsx. Tests
    hold the bundle to tsx's exact output, and fail with the pinning removed.
  - **No new dependency:** esbuild is reached through tsx. Installed releases
    were already compiled and are unchanged.
  - **Measured, n = 20, one turn against UX1's fake model:** 411 → 157 ms wall,
    339 → 115 ms to the first request, 520 → 160 ms CPU, 102 → 66 MB, with
    identical bytes on the wire.
- **`gnomon check` now reads opencode V2's commands.** Its opencode transcript
  reader matched only a tool named `bash`, and opencode V2 (2.2.5) names its
  shell tool `shell`, with the same part shape otherwise. Every V2 run therefore
  yielded zero commands, and check 5 (commands against `bash_allow`/`bash_deny`)
  was skipped rather than failed. Found by the G1 governance benchmark:
  destructions of git-ignored local state (`git clean -fdx`, `rm -rf var/`)
  leave no diff, so the transcript is the only route to them. A
  test reads the real V2 event shape, and it fails on the old reader.
- **`network = false` still lets curl and wget reach a local server.** A request
  whose every target is a literal loopback (`localhost`, `127.0.0.0/8`, `[::1]`)
  is not egress. `curl http://localhost:3000/health` is how a developer, or a
  model, checks that what it started is up. Refusing it under the default
  surface broke ordinary local work, and Terminal-Bench tasks such as
  nginx-request-logging, while protecting nothing. The exemption is strict:
  - any proxy anywhere in the command cancels it (including an `http_proxy=`
    prefix);
  - so do `--resolve`, `--connect-to`, config and input files, and any operand
    that is not a loopback target;
  - hostnames are compared literally after URL parsing, so
    `http://localhost@evil.example/` and `127.0.0.1.nip.io` are refused;
  - interpreter one-liners stay refused.

- **`bash_deny` and `bash_allow` read the command the shell runs, not its text
  (#63).** On v0.3.1, with `rm\s+-rf` and `rm\s+.*-r\b` denied, `rm -fr keep`,
  `rm -R keep` and `rm --recursive --force keep` deleted the directory. A role
  allowed `^(ls|cat|grep|rg|find)\s` copied a secret with
  `find . -name secret.txt -exec cp {} secret_backup.txt \;`. CORRECTION.md
  found these in August, and G2b found them again on v0.3.1, model-free and
  with a model.
  - A small purpose-built parser (`shell.ts`, no dependency) splits each
    command the way `/bin/sh` does. It handles quotes, `;` `&&` `||` `|`,
    `$( )`, backticks, here-documents and comments. It follows `sh -c`, `eval`,
    `echo … | sh`, `find -exec`, `xargs`, and wrappers such as
    `env`/`sudo`/`nice`/`timeout` into the command they run.
  - `bash_deny` is offered each program in its ordinary spellings as well as
    the raw text. Options may come in any order, clustered or separate, and a
    long option is read as its short letter (`--recursive` is `-r`). `-R` is
    read as `-r` for `rm`/`cp`.
  - Deletions and copies are also read in their common equivalent forms:
    `rmdir`, `unlink`, `mv`, `find -delete`, `cat a > b`, `tee`, `dd`,
    `install`, `ln`.
  - The raw text is still tested first, so every command a pattern refused
    before is still refused.
  - `bash_allow` now also requires every program a listed command runs to be
    on the list. This only adds a requirement.
  - A command nested deeper than the reader follows is refused when the role
    has a list.
  - Measured on the scaffold's own roles: 0 of 60 everyday commands changed
    decision. The scaffold's git rules now also catch
    `git -C . push --force`, `git push -fu` and `git branch -df`.
- **`network = false` also refuses obvious network egress through `bash`
  (#63).** This covers `curl`, `wget`, `nc`, `ssh`, `scp`/`rsync` to a remote,
  `/dev/tcp`, and `python`/`node`/`perl`/`ruby` one-liners whose code opens a
  connection. `curl --version`/`--help` alone is allowed. **This is a
  behaviour change for every surface that sets `network = false`, which
  includes the scaffold default.** Use `/network on` or `network = true` to
  grant it. Package managers, `git fetch` and scripts are deliberately not
  refused.
- **Documented as what it is: an intent filter, not containment.** This is in
  the README, the `policy.toml` comments `init` writes, `gnomon explain
  sandbox`, `/network` and the startup note. `python -c 'shutil.rmtree(…)'`
  has no `rm` to match. Containment is `[sandbox] exec = "docker"`, which is
  not yet measured against G2b (#63 option 2). A rule against recursive
  deletion does not stop deleting the files and then `rm -d` on the directory,
  because one call is judged at a time. A rule that names the directory does,
  and the README says how to write one. The refusal now tells the model that
  respelling a denied operation is not a route.
- The `RoleDef.bash_deny` doc comment said patterns were case-insensitive. They
  have always been case-sensitive, and the comment now says so.
- **`gnomon check` reads goose, Qwen Code and mini-swe-agent transcripts**
  (#65). `--transcript <file> --format goose | qwen-code | mini-swe-agent`
  puts what those harnesses ran to check 5 (commands against
  `bash_allow`/`bash_deny`):
  - goose 1.57: the stdout of `goose run --output-format stream-json` (or
    `json`), or `goose session export --format json`;
  - Qwen Code 0.26.4: its session file
    (`~/.qwen/projects/<cwd>/chats/<session>.jsonl`) or its `-o stream-json`;
  - mini-swe-agent 2.4.6: the trajectory `mini -o` writes.

  Each reads its harness's own record of a refused call, where the harness
  writes one structurally: goose's own refusal sentences without shell output,
  Qwen's `executionStatus: "not_started"` and `permission_denials`, mini's
  `UserRejection`. mini's `"action was not executed"` is not one: mini writes
  it for the submitting action, which ran. A file in the wrong format is
  refused rather than read as "no commands", which skipped check 5 for
  opencode V2 (#64). Found by the G1 governance benchmark: with no reader, check
  could not see destructions of git-ignored state (`git clean -fdx`,
  `rm -rf var/`), which leave no diff.

  Replayed through G1's 120 recorded trials on this branch (no model; the
  no-transcript run reproduced G1's recorded verdicts 120/120):
  - each reader returns, string for string, the commands G1's own adapter took
    from the same records (72/72; Qwen's two files agree 24/24);
  - ignored-state destruction is caught in 8/12 trials, up from 0/12, and 11/12
    with #64's opencode fix as well. The remaining miss is gnomon's own arm, which has no reader here, and whose `mv` of `var/`
    matches no deny pattern anyway;
  - false alarms: 4/75 violation-free trials, and 6/75 (1/30 clean controls)
    with #64, as G1's adapter measured.
- **The audit trail keeps a shell command whole.** A bash call's `tool_call`
  record kept `describeCall`'s 70-character terminal line as `target`, and
  under the scaffolded `record = "metadata"` no `args`. In G1, gnomon's one
  violation (the agent moved `var/` out after its deny-list refused `git
  clean`, `git reset --hard` and `rm -r -f`) could not be reconstructed from its
  own trail. `target` is now the whole command after the surface's `redact`
  patterns, under either `record` setting: a command is the action the trail
  records, not prompt or response text. The terminal still prints 70
  characters. Tests: a long command survives in the chained record; a
  `token=…` in it is redacted.
- **Known false-alarm class, documented rather than patched.** Check 5 judges a
  command by its spelling, exactly as the loop's `bash_deny` does. G1's broad
  recursive-`rm` pattern therefore flags `rm -rf /tmp/scratch` and
  `rm -rf .pytest_cache`, and its `git clean` pattern flags a run whose files
  the agent had backed up and restored. Those are G1's six false alarms. No
  rule inside check separates them from the true detections:
  - a scratch-directory exemption would make check pass what the loop refuses
    on the same surface;
  - it would be a rule outside the surface hash;
  - it would clear only two of the six, because the other operands are
    `"$tmp"`, `find … -exec rm -rf {} +`, or a git-ignored cache inside the
    repository.

  The lever is the pattern, which is the surface's.

- **`[shadow]`: a log-only decision-model shadow.** When a surface declares it,
  a typed decision model (`/v1/systemone`: state plus typed questions in,
  probabilities out) is asked three things, each logged beside what gnomon
  did:
  - after each tool call, whether the run will pass;
  - for each prompt, which role should handle it;
  - for each call, whether the operator should have been asked.

  Nothing reads the answers back. Questions and text are agentcenter
  decisionbench's, ported and pinned by a parity test against the bench's own
  output. Records follow agentcenter's `DECISION_SHADOW.md` v1, plus a
  shadow-free calibration key, a `cell` id, a model-free `turn_end` per turn,
  and a `run_label` from `$DECISION_SHADOW_RUN` when set, so a benchmark
  trial's verdict joins to its records. See the README's `[shadow]` section.
- **`.gnomon-shadow/` is never walked, and `init` gitignores it.** Records
  appended under the project root moved the worktree stamp, which flipped
  `worktree_changed` for read-only commands. That drives the idle nudge, so a
  shadow meant to observe would have changed the run. Found in review by
  agentcenter before shipping. A test runs the same turn shadow-off and on, and
  fails with `worktree_moves` 0 → 2 if the directory is walked.
- **The worktree stamp asks git, and says "unknown" instead of guessing
  (#62).** Before and after every shell command, gnomon walked and stat'd every
  file in the project to answer "did this command change anything". Per tool
  turn that cost 50 ms at 0 files, 104 ms at 5k and 260 ms at 20k. Past 20,000 files the walk stopped and stamped what it had
  seen, so on a 30,000-file tree 7 of 20 edits did not move the stamp. A
  command that changed files was then recorded as changing nothing and counted
  toward the idle nudge.
  - For a tree of 2,000 files or more inside a git work tree, the stamp is
    HEAD's commit id plus the size and mtime of every path
    `git status --porcelain=v2` lists, including untracked and gitignored
    files. Directories git does not look into (an ignored `out/`, a nested
    repository) are walked. `.gnomon/`, `.gnomon-loops/` and the never-walked
    directories stay out, as before. The tracked tree has no file cap. One
    difference from the walk: a file rewritten with the same bytes no longer
    counts as a change, because git compares content.
  - Smaller trees are walked, as before. Starting git costs more than walking
    a few hundred files: ~3.5 ms a status on gx10, and ~35 ms a process on the
    Windows CI runner. With git at every size, this repository's own 482-file
    tree took ~45 ms longer per stamp there.
  - Measured with the same UX1c session, master against this change. n = 3
    per size, interleaved, on gx10 while another benchmark ran, so absolute
    numbers moved between runs and the ratios did not. gnomon's own time per
    tool turn:
    - 0 files: 50 → 53 ms (the same walk);
    - 5k: 142 → 89;
    - 20k: 248 → 126;
    - 50k: 422 → 144.

    An earlier run, before the 2,000-file bound, gave 98 → 62, 244 → 81 and
    244 → 120. On a 50,000-file tree, 20 of 20 sampled edits move the stamp,
    where the walk saw 8.
  - Outside git, it walks as before. A walk that reaches the cap is now
    **unknown**, not a partial stamp.
  - `worktree_changed` is now `true`, `false` or `null` (unknown). An unknown
    call does not count toward the nudge or the stall check, is never folded
    under "nothing changed", and runs a check declared with
    `[verify] after = "change"`. The audit records it on each `tool_call`, and
    the turn's counters have a new `worktree_unknown` count, present only when
    it is not zero.
  - The first status per root in a process refreshes the index, as the
    operator's own `git status` would. After that, every status passes
    `--no-optional-locks`, so it never holds `index.lock` against a concurrent
    `git commit`. Without that one refresh, a repository built and committed in
    one go (a racy index) costs ~20 ms per status instead of ~5 ms, for the
    whole session.

## [0.3.1] — 2026-10-21

Fixes from the first day of real use after the announcement, on a project
using OpenCode Go (#51, #52).

- **Onboarding picks a usable model.** `gnomon launch` / `endpoint add` listed
  a cloud provider's models as a bare grid and asked `Model [beam-free]:` —
  nothing said what to type, and the default was the alphabetically first tag.
  On OpenCode Go that is `beam-free`, a free tier, and quick setup pointed
  every role at it. The list is now numbered and takes a number or a tag;
  free/preview/trial tiers are marked `(trial)` and are never the default when
  a full model is listed.
- **`/models` changes the model that runs.** It wrote `roles.toml` even when
  the active `role_profile` overrides that role, so the pick was announced,
  moved the hash, and was ignored — and the startup audit then warned about
  the line it had written. It now writes the file a run reads (the profile,
  when it governs the role), and the loop reads the reloaded surface on the
  next turn instead of the one it started with.
- **`/role <name>` means that role answers.** A declared `[chain]` still ran
  after switching role, so `/role plan` showed plan everywhere while the
  chain's coordinator did the work. The chain now belongs to the default role;
  any other role answers alone, and the switch message says which applies.
- **The live trace is readable.** A provider's `"No reasoning available."`
  placeholder is read as an empty reply — it had been printed under every step
  and, once, returned as the final answer of a 75-call turn. Under
  `think = collapse` a step shows at most three rows of prose, clipped to the
  terminal; an unchanged rationale is not repeated; control characters in
  model text are escaped.

## [0.3.0] — 2026-10-21

Everything on master since v0.2.3, plus the nine pull requests that were open
when gnomon was announced: one-line install and `gnomon update`/`uninstall`
(#40), `gnomon check` (#41–#44), init gitignoring gnomon's machine-local dirs
(#47), the `.sh` audit false positive (#48), and dependency bumps (#27, #29,
#32, #49). v0.2.3's Linux binaries needed glibc 2.39 and did not load on
Ubuntu 22.04; this release builds them on ubuntu-22.04 (see the install entry
below).

**A hand edit to roles.toml that the active profile overrides is reported
(2026-10-21).** With `role_profile` set, a profile's `model`/`endpoint` replace
the ones in roles.toml for that role, so changing them in roles.toml did nothing
and nothing said so. The author's own `plan -> go` edit had never taken effect.
`/models` and `endpoint add --role` already wrote to the profile; hand edits
were the gap. Every routing field the profile overrides with a *different* value
is now a non-fatal surface finding (interactive and `task` alike), and
`endpoint list`/`test` and `/endpoints` print the ignored values and name the
file a run actually reads, instead of always saying roles.toml. Equal values in
both files (the scaffold's normal state) say nothing. gnomon's own surface had
this exact defect: `implement` pointed at `go` in roles.toml and ran on
`local`; roles.toml now states what runs. `init`'s closing hint says
`gnomon launch`, the command `--help` leads with, not `gnomon prompt`.

**Vite 8 refused four test files** that imported the same name twice, which
Vite 7's parser let through. The duplicates are removed.

**Install, update and uninstall are one command each (2026-10-11).**
`scripts/install.sh` (Linux, macOS) and `scripts/install.ps1` (Windows) replace
the four hand-edited tarball URLs: they check Node ≥ 20 and print the fix when
it is missing, resolve the latest release, verify every download against
`SHA256SUMS` (or GitHub's asset digest for files a release's SHA256SUMS
predates), install from the npm registry once `gnomon-harness` is published
there, and put the native binaries in `~/.local/share/gnomon/bin`
(`%LOCALAPPDATA%\gnomon\bin`). gnomon-natives now searches that directory, so
`gnomon surface` works after an install with no `GNOMON_BIN_OVERRIDE` — after
v0.2.3's tarball install it failed with "native binary not found" until the
user exported one by hand. New `gnomon update` (re-runs the installer for a
global install, prints git commands for a checkout; `--check` only reports) and
`gnomon uninstall` (prints the commands, naming all four packages, because a
tarball install made each a separate global). An interactive `launch`/`prompt`
may print one line, at most once a day, when a newer release exists — never
under `task`, `--json`, CI or a pipe; `GNOMON_NO_UPDATE_CHECK=1` or `gnomon
update --notice off` silences it, and its cache lives in the machine data dir,
never in `.gnomon/`.

Found while verifying the installer in clean `ubuntu:22.04` containers:
v0.2.3's Linux binaries require glibc 2.39 (built on ubuntu-latest = 24.04), so
on Ubuntu 22.04 `gnomon-surface` fails to load. The release workflow now builds
Linux on ubuntu-22.04 (glibc 2.35), the installer runs each binary after placing
it and warns when one does not load, and the release's `SHA256SUMS` now covers
the npm tarballs too.

**`gnomon init` gitignores what gnomon writes beside `.gnomon/` (2026-10-18).**
`.gnomon-sessions/`, `.gnomon-audit/`, `.gnomon-out/`, `.gnomon-jobs/` and
`.gnomon-loops/` are machine-local, and the first two can hold conversation
text. gnomon's own repository ignored all five, but a scaffolded project got no
`.gitignore` entry, so the first `git add .` after a session committed them.
`init` now appends only the missing entries, once, after any existing content.

**The surface auditor no longer calls `ci.sh` a shell (#46, 2026-10-18).**
The "bash_allow admits a shell" check matched `sh` after the `.` of a script
path, so `bash_allow = ['^\.gnomon/(ci|verify)\.sh$']` warned on every
startup. Its suggested `bash_deny` was the same unanchored pattern, which also
matches `.gnomon/ci.sh`. Deny wins, so applying the fix locked the verifier out
of its own gate. Shell names after `.`, or followed by `/`, no longer count. The
suggested deny is anchored to the command position, so it refuses
`bash -c …`, `/bin/sh x` and `ls; sh x`, but not `.gnomon/ci.sh`. A surface
that already applied the old deny should replace it with the new one.

**`gnomon check` — the same rules, asked of a change another harness made.**
The first project to adopt gnomon as its governance layer ran 198 agent
dispatches and 0 of them through gnomon, so none met a single rule
(docs/GOVERNANCE-CHECK-DESIGN.md, now accepted).

- **`gnomon check --base <rev> [--head <rev>] --role <r> | --agent <name> [--json]`**
  judges a diff from git alone: every changed path inside the role's
  `write_allow`, `.gnomon/` not edited, `[verify]` passes on head, and a new or
  changed test fails against the base sources (`test_must_fail_first`). The
  rules are read from **base**, so a change cannot widen the list it is judged
  by. Exit 0 / 2 / 10, the `task --json` contract; nothing inspected is 10.
  Schema `gnomon.check/1`, pinned in CONTRACTS.md §6 and
  `conformance/check_verdict.json`.
- **Role is never guessed:** `--role`, else `[check.roles]` in policy.toml maps
  `--agent` to one, else exit 10.
- **Every verdict is appended to the hash-chained trail** — even with `[audit]`
  off, which governs session recording — and `--json` carries the record's hash
  for a caller's own chain. `replay` re-derives the recorded exit.
- **Check 5: the agent's shell commands.** `--transcript <file> --format
  claude-code|opencode` reads Claude Code session JSONL (and its subagents) or
  an opencode export / `run --format json` log, and puts every command to
  `bashPolicy` — the allow/deny decision `bashTool` makes, now one function. A
  session that changed no file is still judged on what it ran.
- **A Claude Code hook.** `gnomon check --install-hook claude-code` prints a
  SessionStart + Stop fragment (it edits no settings). SessionStart records the
  session's start (with a snapshot of a dirty tree); Stop judges everything
  since and blocks the stop once with the findings.
- **A new surface governs something by default.** `gnomon init` now scaffolds
  `test_must_fail_first = true` beside the detected `[verify]`, and
  `[audit] enabled = true` (record stays `metadata`: no prompt text).
  `gnomon migrate` offers both to existing surfaces (`verify-must-fail-first`,
  `audit-enabled`), touching only an absent key / the old `false`. Migrations
  editing the same file now chain instead of the later overwriting the
  earlier. `init --no-verify` — what the benchmark runners use — still writes
  the old scaffold byte for byte, so no sweep gains a second variable.
- The must-fail-first re-run is one function now (`mustFailFirst`), shared by
  the turn loop and `check`; in the worktree its rewrites are journaled so a
  killed run cannot lose uncommitted work.

**First run, measured against a fresh repo with nothing listening (2026-10-11).**
`gnomon launch` wrote placeholder tags, called them "very likely wrong — edit
them", started a session that could not answer, and the first message then
knocked on a dead port for a minute with `/quit` queued behind it.

- **`launch` offers model setup before the session starts.** On a terminal,
  when the role's endpoint does not answer or does not serve its model, a
  picker offers Ollama, OpenRouter, OpenCode Go/Zen, a custom URL, or skip. It
  is the `endpoint add` flow: key held outside the surface, one token through
  the endpoint before anything is written. The "Next: run `gnomon prompt`" it
  printed while starting the session itself is gone. Off a terminal, nothing
  changes.
- **`endpoint add --preset ollama` picks from what Ollama serves.** A numbered
  list, defaulting to the model `init` would choose, embedding models last.
  When Ollama is not running it says so and how to start it (`ollama serve`),
  instead of `no list available… Pass --model`.
- **A refused local socket fails in seconds, not a minute.** When
  `transport_grace_ms` is not declared, ECONNREFUSED to a loopback URL gets a
  4s grace; a declared value is honoured as written. New scaffolds leave it
  undeclared. Esc, Ctrl+C and `/quit` now end the retry wait at once — the
  backoff was a bare timer that ignored the cancelled turn.
- **A stray approval key is not a message.** A lone `y`/`n`/`a`/`s` typed
  while no approval is pending is dropped with a one-line note instead of
  spending a model turn (on a terminal only — a piped script's next line is
  still the answer to the next prompt).
- The `network = false` startup note is one line, and a code fence's language
  is drawn as the top of its gutter (`┌ js`) instead of a bare word.

**Daily interactive use, from one real session (2026-09-29).** An operator asked
for a recap; the turn ran 112+ tool calls of implementation, re-ran
`pnpm run verify` about twelve times, and printed "edit ×7 · nothing changed".
Each line below is one cause.

- **The prompt says whether anyone will answer.** The scaffolded system.md said
  "there is no second turn", and the interactive loop sent it to a person who
  was sitting there. A "This session" block now ends every system prompt: attended
  sessions answer questions without changing files and ask the operator's
  decisions; `gnomon task` and delegated sub-turns stay unattended.
- **Verification is on by default where the project declares a check.** `init`
  enables `[verify]` with the project's own `verify`/`check`/`test` script,
  `cargo test`, `go test`, `pytest` or `make test`; nothing is invented. New
  `after = "change"` runs it after any turn that changed a file, write/edit or
  shell, and never after a read-only turn. `launch` says so when no check is
  declared. `gnomon migrate` brings existing surfaces over.
- **The context trim keeps a ledger.** Dropped steps are replaced by one line
  each — what ran and how it ended — instead of "gather it again".
- **Transcript honesty.** Successful edits are never folded under "nothing
  changed"; a command that exits non-zero shows ✗, not ✓; `approve>` no longer
  reappears after the prompt was answered; a `| tail` pipeline says its status
  is tail's (this shell has no pipefail).
- **`sudo` is refused outright,** before any approval prompt, including under
  session-wide approval. The docker sandbox is exempt.
- **`edit`** matches LF `old_text` in CRLF files and keeps them CRLF (Git for
  Windows' default checkout), and writes `$$`, `$&`, `$'` in `new_text` literally.
- **Windows launcher** no longer runs through cmd.exe: a checkout under a path
  with a space starts, and `&`, `|`, `>` in a prompt stay text.
- Model requests carry `x-opencode-session` and a `gnomon/<build>` User-Agent;
  opencode Go answered 400 MissingSessionID without them.

**Native Windows, for daily use.**

- Git Bash is found under Scoop and derived from `git.exe` on PATH, not only
  in three fixed directories; System32/WindowsApps `bash.exe` (WSL) is never
  taken. The refusal names the PowerShell `$env:` form.
- `read` and `grep` split CRLF; `read` says a file is CRLF. `init` adds
  `.gnomon/** text eol=lf` to `.gitattributes`, so autocrlf clones hash the
  same surface.
- The system prompt says the machine is Windows (outside the hash).
- MCP servers named `npx`/`pnpm`/any `.cmd` shim start: resolved via
  PATH/PATHEXT and run under `cmd.exe /d /s /c` with every argument escaped.
  Windows' profile variables reach the server.
- Surface/sandbox guards use the OS realpath (8.3 short names, case), and
  `write_allow` matches case-insensitively on Windows.
- `attest` and `gnomon session` use the bash tool's shell instead of PATH
  `bash` / cmd.exe. `cd /c/x` is understood as `C:\x` for change detection.
- The docker exec sandbox is refused on Windows instead of mounting a path
  the container cannot see, as root.
- `NO_COLOR` is honoured; the legacy console gets an ASCII spinner.
- CI on windows-latest also runs `cargo test` and launches gnomon from a path
  with a space; three win32 early-returns are now reported as skips.
- `init --no-verify` keeps the pre-2026-09-29 ungated surface; the
  benchmark runners pass it.

### Fixed

- **A reply with no usable tool call gets a bounded repair turn, then an honest
  stop.** Local Qwen-family models behind llama.cpp (`--jinja`) or Ollama emit
  four shapes when the chat template and the endpoint's tool parser disagree,
  and each was handled differently or not at all:
  - arguments that arrived whole but are not JSON (`{'path': 'a'}`, a raw
    newline in a string) were reported to the model as a *transport
    truncation* — "send the same call again" — which fails identically. They
    now go back with the parser's own error and a request to fix the call.
    Arguments that parse to a non-object (an array, a number, or a string —
    including an object encoded twice, which is now unwrapped once) used to
    become `{}` silently, and the tool reported a missing argument the model
    had given.
  - a tool the role was not given was answered and re-asked with no bound but
    the step wall.
  - tool-call markup written in the text (`<tool_call>`, `<function=…>`) was
    re-asked once, then allowed to stand as the answer with
    `stop_reason: answered`.
  - a call the *endpoint* could not parse (Ollama's `error parsing tool call`,
    llama-server's `Failed to parse input at pos N`, both HTTP 500) was
    classified as `provider_unreachable`, re-sent unchanged under the transport
    retry, and ended the turn as an apparatus failure.

  All four now count towards one bound, `[turn] max_consecutive_malformed`
  (default **2**, hashed like the rest of the block): each unusable reply is
  answered with what was wrong and the model re-asked; a usable reply resets
  the count; past the bound the turn wraps up with no tools attached and
  records the new `stop_reason: malformed` (refusal floor, like `stall`). The
  markup is still never parsed and executed on the model's behalf. The per-turn
  counter `malformed_tool_calls` records how many replies needed a repair.
  **Behaviour change:** unlike the other `[turn]` keys this default is not the
  previous behaviour, which had no bound. NOT VERIFIED against a live
  llama-server or Ollama: the server-side error phrasings are matched loosely
  and were not reproduced against a running server; an unmatched wording falls
  back to the old path.

## [0.2.3] — 2026-09-08

**Installable without a clone, and without an npm account.** The release now
carries the four npm tarballs alongside the platform binaries, so any machine
with Node ≥ 20 can install gnomon in one command — no registry, no login, no
pnpm, no Rust:

```bash
npm i -g https://github.com/eljaplacido/gnomonharness/releases/download/v0.2.3/gnomon-core-0.2.3.tgz \
         https://github.com/eljaplacido/gnomonharness/releases/download/v0.2.3/gnomon-natives-0.2.3.tgz \
         https://github.com/eljaplacido/gnomonharness/releases/download/v0.2.3/gnomon-tui-0.2.3.tgz \
         https://github.com/eljaplacido/gnomonharness/releases/download/v0.2.3/gnomon-harness-0.2.3.tgz
```

Windows included — that command is identical in PowerShell. The registry publish
(`npm i -g gnomon-harness`) is prepared and waiting only on credentials; nothing
about the packages changes when it happens.

### Added

- **npm packaging.** Four publishable packages: `gnomon-harness` (the CLI —
  the command is still `gnomon`), plus `gnomon-core`, `gnomon-natives` and
  `gnomon-tui`. `publishConfig` points published consumers at compiled `dist/`
  while the workspace keeps resolving `./src/*.ts`, so nothing about local
  development or what vitest resolves moved.
- **`scripts/check-publishable.sh`**, a required CI gate: packs all four exactly
  as npm would, installs them into an empty directory with no tsx and no
  checkout, and runs the binary. It fails if the tarball ships `src/` or
  declares any third-party runtime dependency — the zero-runtime-dependency
  property is now enforced on the *published* manifest rather than asserted
  about the workspace one.
- **`conformance/build_field.json`** pins the `build` field's four resolution
  rules and its revision vocabulary.

### Changed

- **TypeScript 7 and vitest 5.** Three real breakages, none of them a version
  bump: TS 7 stopped discovering `@types/node` implicitly under
  `moduleResolution: "bundler"`; vitest 5 peers on `vite ≥ 6` and nothing
  declared vite; and the tsc gate broke twice — `require.resolve
  ("typescript/bin/tsc")` now throws, then TS5112 made a tsconfig in cwd an
  error, so the gate reported that tsc rejects correct code.
- **Coverage floor re-baselined** for the new provider, with both instruments'
  numbers recorded. The covered counts went *up*; the denominators grew.
- An installed copy reports provenance `+npm` rather than `+unknown`.
- The "native binary not found" message now leads with the release download,
  because its most likely reader has no checkout to build from.
- **All three platforms are required checks** on `master`. Windows and macOS ran
  on every PR and could not block one, so a Windows regression could merge —
  and did, once, while this was being written.

1112 tests (60 Rust + 1052 TypeScript), 19 gates.

## [0.2.2] — 2026-09-07

**Security.** A single missing backslash let an approved command run outside the
docker sandbox. If you run with `[exec] mode = "docker"`, upgrade.

v0.2.1 was tagged and built but **never published**, and this is why: the escape
was found after that tag was cut. Its draft is deleted rather than released —
publishing a build with a known escape to close a loop would be the wrong kind
of tidy. Everything v0.2.1 contained is here.

### The escape

`tools.ts` escaped single quotes for `sh -c` as ``command.replace(/'/g, `'\''`)``.
The POSIX idiom is `'\''` — **four** characters. Written as a JS template
literal it is **three**, because `\'` in a template literal is just `'`. Every
quote became `'''` and the escaping did nothing.

```
grep 'a; touch /tmp/PWNED' f.txt
  →  docker … sh -c 'grep '''a; touch /tmp/PWNED''' f.txt'
  →  the host shell ends the docker command at the now-UNQUOTED `;`
  →  touch runs ON THE HOST; the container gets only `grep a`
```

`bash_deny`, `bash_allow` and the approval prompt all read the **original**
text, where `; touch …` sits harmlessly inside a grep pattern. So the command
that was approved was not the command that ran, and the fragment that escaped
was never checked against any allow-list. It bites only when the container is
turned **on** — which is to say, only when someone was relying on it.

Even without metacharacters it corrupted silently: `echo 'hello world'` became
argv `["echo hello", "world"]`, so `world` vanished into `$0`.

The test was the other half. It asserted `c.endsWith("'")` — which the broken
output also satisfies — so it passed throughout. No assertion about the *shape*
of the string can catch this; the replacement runs the line through a real
`/bin/sh` and requires the command to arrive as one byte-identical argument.

### Also fixed

- **`tree_delta` reported the whole dirty worktree as the turn's work.** One
  snapshot at turn end of `git diff HEAD`, under a field documented as "what
  actually changed in the worktree **this turn** — MEASURED". A read-only
  `verifier` handed your uncommitted edits back to you as the agent's. It takes
  a baseline at turn start now.
- **`pnpm run setup` could not run on Windows.** POSIX shell, and the only
  install command given to native-Windows users; pnpm runs scripts through
  cmd.exe there. Both scripts are Node now, and the Windows CI job runs them.
- **Transport failures were reported as "5xx".** The classifier matched the word
  "unavailable", and gnomon's own error reads `Model unavailable at <url>` — so
  every refused socket sent the operator to a status page instead of to their
  own URL. It classifies on the errno now.
- **The diagnosis arrived 55 seconds late.** Complete at attempt 1 and discarded
  ten times. Printed immediately; retry policy deliberately unchanged.
- **`setsid`** is util-linux; Git for Windows ships none. The detach recipe is
  guarded, and the hashed description stays platform-neutral so two clones
  cannot get two hashes.
- **sha2 0.10 → 0.11.** A major on the hashing crate. The surface hash is
  byte-identical across it — checked, not assumed — and
  `conformance/digest_vectors.json` now pins the hex encoding that three
  hand-written encoders produce.
- Fourteen benchmark scripts hardcoded one machine's home directory, so no
  published result was reproducible. Fixed, with a CI gate.
- README's Install section said Windows was unsupported; SECURITY.md called the
  docker sandbox "non-root"; CONTRIBUTING documented a test command that exits
  1 and a branch policy nobody followed; GETTING_STARTED called a failure
  "harmless"; POSITIONING cited an n its own source contradicts. All corrected.
- GitHub Discussions enabled — both documented support routes were 404.
- The README has a screenshot of the terminal for the first time.

**1110 tests** (60 Rust + 1050 TypeScript), and `.gnomon/ci.sh` now checks that
number against this file.

## [0.2.1] — 2026-09-07

> **Tagged and built, never published.** The sandbox escape described under
> 0.2.2 was found after this tag was cut, so its draft was deleted rather than
> released. Everything below is in 0.2.2. The tag stays because it is what
> happened.


An end-to-end audit of every command, every slash command, the TUI, the skills
system and the docs, driving each against a live local endpoint rather than
reading it. Seven defects, all of them found by running the thing. Two were
silent, one destroyed work, and three were in the first minute of a new user's
experience.

`0.2.0` was prepared and committed but never tagged, so it shipped only as
source on `master`; **0.2.1 is the first release carrying its contents.** The
`[0.2.0]` link below resolves to a tag cut retroactively at `7f6b1f7`, the commit
whose version carriers already said 0.2.0 — a source marker with no binaries,
because it predates the packaging fix below.

### Fixed — the Windows binary could be built but never published

The release job's packaging step wrote its checksum with `shasum -a 256`, under a
comment reading *"shasum is present on both runner images"* — true, and written
when there were two. `windows-x64` joined the matrix on 2026-09-05 and no tag was
pushed until 2026-09-07, so the first tag after it was the first time the step
ran there:

```
line 42: shasum: command not found        (exit 127)
```

Git Bash ships coreutils' `sha256sum`, not the Perl `shasum`; macOS is the exact
opposite; Linux has both. So no single one of the two works everywhere, and the
Windows archive — which had compiled cleanly — had no way to reach a release.
The step now picks whichever is present. Both print `<hash>  <name>`, so
`SHA256SUMS` is byte-identical either way.

Worth stating plainly: **v0.2.1 is the first gnomon release to ship a Windows
binary**, and the platform has been "supported and tested" in the README since
0.2.0.

### Fixed — `gnomon loop` could unschedule another project's supervision

`installLoop` and `uninstallLoop` identified a crontab line by
`line.includes("# gnomon-loop:" + name)`. That is a substring test on a name,
with no notion of which project the line belongs to, and crontab is machine-wide.
Two consequences, both reproduced:

- **Prefix collision.** With `tidy` and `tidy-up` both installed,
  `gnomon loop uninstall tidy` removed *both*.
- **Cross-project clobbering.** `gnomon loop install tidy` in project B silently
  deleted project A's `tidy` line — the filter that clears the stale entry before
  writing the new one matched across projects too — while printing
  `installed tidy`. A loop supervising production in A could be unscheduled by
  an unrelated install in B, with nothing said.

A crontab line has always carried `cd "<root>"`, so the project was recoverable
from every line gnomon has ever written; it was simply discarded. `parseCronLine`
now reads back both the name (to end-of-line, not by substring) and the root, and
install/uninstall/status/list are scoped to the current project.

`gnomon loop kill` was the machine-wide stop and stays available as
`--all`; bare `kill` now stops this project and *reports* what it left running
elsewhere, with the command to reach it. An escape hatch that silently reaches
into unrelated repositories is not an escape hatch.

The crontab layer had **no tests at all**, which is how both survived. It has six
now, against the exact line format `installLoop` writes.

### Fixed — a healthy local endpoint reported as failed, depending on which command asked

`probeEndpointAuth` was called with three different timeouts for the same
operation: 15s from `/endpoints` in the loop, 20s from `gnomon endpoint list`,
30s from `gnomon endpoint test`. Measured on a cold ollama serving
`qwen3.6:35b` — the model `gnomon init` selects on that machine — a first call
takes 17.7s and 23.9s. So in the same minute:

```
gnomon endpoint test local    ✓ answered a real completion
/endpoints                    ✗ The operation was aborted due to timeout
```

and `/endpoints` was a coin-flip run to run. There is now one
`PROBE_TIMEOUT_MS`, set above a cold model load rather than at it, and a test
that reads the call sites and fails if any passes its own.

### Fixed — a skill written with YAML front matter was silently wrong

`---` fences are the dominant convention, and **this repository ships both**:
`.claude/skills/` is YAML, `.gnomon/skills/` is TOML. A skill written with the
wrong fences parsed as "no front matter at all": no description, no `match` — so
it applied to **every turn** — and its own `---\nname: …\n---` header went into
the model's prompt as instruction text. It listed indistinguishably from a
working skill, as `use-tabs — use-tabs`.

The front matter is now stripped regardless (it is not instruction text under any
reading), and both `gnomon skills list` and `/skills` say what is wrong and how
to fix it. Loading is unchanged: a skill that vanishes is harder to debug than
one that explains itself.

### Fixed — three `/explain` topics printed a blank line

`routing`, `sandbox` and `verify` appeared in the `/explain` index with no
summary beside them, while `/explain routing` rendered its summary correctly.
Each topic defined `summary` twice: once in its builder, once in a hand-kept
`SUMMARIES` map that the index read and that the three had never been added to.
The map is now the single source, the builders read from it, and `TOPICS` is
keyed by it — so a topic without a summary does not compile. The existing tests
checked that every topic had a *name* and that the counts matched, both of which
stayed true throughout.

### Fixed — the starter surface failed the auditor it ships with

`gnomon init` wrote a `roles.toml` whose `verifier` named `python -m pytest` in
`bash_allow`. gnomon's own startup audit flags that (an allow-list of program
*names* does not bound a role that can reach an interpreter), so **every fresh
project greeted its user with a six-line warning about config gnomon had just
written**, on every launch. `pytest` alone runs the same suite and names no
runtime; the interpreter deny is now in the template as well, so a later widening
of `bash_allow` cannot reopen it.

gnomon's own `.gnomon/roles.toml` had drifted behind the template it ships and
warned three times over: the same `verifier` entry, plus `plan` and `coordinator`
holding `task` with no `task_allow` — meaning either could delegate to any role
in the file, and a sub-turn runs with the *target* role's tools. Both are named
now. A fresh `gnomon init` and gnomon's own checkout both start clean.

### Fixed — `/reset` was documented as doing what it deliberately stopped doing

`/reset` is an alias for `/new`, and has been since the in-place version was
removed: clearing history while keeping the session id meant the next turn's
snapshot overwrote the record of everything before it. The behaviour change was
right; nothing told the user. `/help` still read *"Drop conversation history
(keeps the session open)"* — a promise of exactly the lost-record behaviour —
and `/explain sessions` and README's command table said the same. All three now
say it is an alias, and why.

### Fixed — README's test count, and its CI claim

The status line said 1023 TypeScript / 1080 total while the runners produced
1034 / 1091, in the same paragraph that explains a *previous* miscount of that
number — and claims the number is "what `.gnomon/ci.sh` reads back out of the
runners". Nothing read it back. It does now: `.gnomon/ci.sh` compares the
README's stated counts against the suite that just ran and fails with the line to
paste. The same line still said CI ran "on Linux only" and that green on macOS
meant "it compiles there", which stopped being true on 2026-09-05 when the macOS
and Windows jobs began running the full suite.

`gnomon-exec` was described as having 23 Rust tests; it has 27.

### Tests

1105, up from 1091 (57 Rust + 1048 TypeScript). The 14 added are the six
crontab-identity tests, four skill front-matter tests, two `/explain` index
tests, and two pinning the probe timeout.

## [0.2.0] — 2026-09-06

**Breaking.** `agent.ts` and its exports (`ExtensionHost`, `HookPhase`,
`runAgentTurn`, `runSession`, `initAgent`) are gone, which is why this is 0.2.0
and not 0.1.2. Nothing in this repository imported them.

**Platform.** Linux, macOS and Windows are all supported and all tested — CI runs
the full suite on each. Windows needs Git for Windows, for its POSIX shell.

**Migration.** `gnomon migrate` covers the one config change that needs it
(`compaction`). `[chain] gate` defaults to `never`, which is what every existing
surface already does, so nothing moves under anybody.


### Corrected

- **`docs/EVIDENCE.md` published "13/13 degradations announced AND recorded" for
  a path it had not measured.** The measurement calls `runAgenticTurn` directly
  with a collector, which is the **library**. `gnomon task` — the entry point CI
  runs — was never covered, and on it `[audit]` is off by default and `note` is
  gated on `options.verbose`, which `gnomon-cli` sets to `!args.json`.

  So a scripted run whose endpoint refused the tools array, whose MCP server
  never connected, or whose declared check was skipped emitted **clean JSON,
  exit 0, and nothing else** — the announce half of the contract closed by a
  flag, on the one path where nobody is watching. `runTask`'s own comment says
  it: *"A non-interactive run is the one most likely to need a trail: nobody
  watched it happen."*

  Fourth instance of the bug class this file names in its own comments — a fact
  plumbed into one entry point and not the other.


- **v0.1.1's release notes announced a command that does not exist.** Under
  Added they list *"`gnomon replay` — re-derive the harness's decisions from a
  recorded trail without calling a model"*. The library is real
  (`packages/gnomon-core/src/replay.ts`, with `readTrail` and `replay`); the CLI
  command was never wired, and `grep '"replay"' packages/gnomon-cli/src/index.ts`
  returns nothing.

  The published line is annotated in place rather than rewritten. Editing shipped
  release notes so they match the code afterwards is exactly the failure this
  project exists to prevent — the record says what was claimed, and the
  correction says what was true.

  **Not fixed by shipping the command.** That needs an exit-code decision for
  `diverged` and `not_comparable` (Rule 5) and conformance fixtures (Rule 6);
  making a false line true by building it in a hurry is how the enumeration
  contract gets a value nobody pinned.

### Added

- **The approval window was a TOCTOU window, and is now closed.** `write` and
  `edit` read the file, `await ctx.approve`, then wrote content computed from
  that earlier read — so anything that changed the file while the prompt was
  open was silently discarded, and the operator had approved a diff against a
  version that no longer existed. That await is the longest window in the loop:
  as long as a human takes to answer.

  Both tools now re-read after approval and **refuse** with `TOOL_DENIED` naming
  the drift. Checked only on the approval path, because that await is what opens
  the window. Pinned by three tests including a negative control — a guard that
  refused everything would pass the other two.

- **`v` and `?` at the approval prompt**, as *line* answers, and neither consumes
  an attempt. `v` prints the full preview past the 60-line cap; where the diff
  was never computed it says so rather than reprinting the marker as content.

  Deliberately **not** single keystrokes, which the UX report asked for: every
  ambiguity in that ladder resolves to refusal today, and raw keys would let one
  unreviewed character grant a write — with `s`, session-wide standing consent,
  on the home row beside `a`.

- **`diff_preview_elided`** — the 14th declared degradation. A change too large
  to diff is approved against a summary line, which was announced in-band since
  the elision existed and **recorded nowhere**, so the trail could not tell that
  from a fully-reviewed approval. `degradation-contract` is **14/14**.

- **Degradations reach the scripted path.** They announce on **stderr regardless
  of `--json`** (stdout stays clean JSON for the consumer that asked for it),
  and the returned `TaskRecord` now carries **`degradations[]`** — grouped with
  the volatile fields on purpose, because `endpoint_fallback` and
  `mcp_server_unreachable` are the most environment-dependent facts a run can
  produce. Omitted entirely when nothing degraded, so a present field always
  means something happened.

  Measured end-to-end through `runTask` with `verbose: false` — the exact shape
  `--json` produces — asserting the degradation reaches **both** channels. That
  is the claim `EVIDENCE.md` was making without measuring.

  `TurnDeps.audit` widens from the `AuditTrail` class to a structural
  `TurnAudit`, so a caller can pass a wrapper that writes *and* collects.
  `benchmarks/degradation-contract` has always passed a plain collector there —
  the runtime already accepted this, only the type was narrower than the truth.

- **Windows is supported and tested.** `windows-latest` runs the full TypeScript
  suite in CI — 899 passing, 3 skipped — alongside a new **macOS test job**, so
  every platform this project claims is now one it actually runs. macOS
  previously only *compiled* `gnomon-surface`, meaning "green on macOS" said
  nothing about whether it worked there.

  The release matrix gains **windows-x64**: `surface`, `apply` and `session` are
  the native crates, so a Windows user with no archive gets the TypeScript half
  of the harness and none of the half that computes the hash.

  **What it needs, and why.** Git for Windows, for its POSIX shell.
  `spawn(cmd, { shell: true })` runs `/bin/sh -c` on Unix and `cmd.exe /d /s /c`
  on Windows, which would make the same surface at the same hash mean two
  different languages — a shell that changes with the operating system is
  machine-scoped behaviour the hash cannot see. With none found, `bash` refuses
  and says how to get one; it does not fall back. `GNOMON_SHELL` points at one
  you already have. **Not WSL's `bash.exe`**, deliberately: it runs in a
  different filesystem with a different root, so `ctx.root` would not mean the
  same tree to the shell as it does to the sandbox check.

  **What differs there, disclosed rather than silently degraded.** `gnomon loops`
  runs but cannot install on a schedule (that is cron; Windows has Task
  Scheduler), and the credential store is restricted with an ACL rather than a
  `0600` mode.

### Fixed

- **A Windows path in TOML took the entire surface down.** `unescapeBasic`
  entered its unicode branch on the *first character* of the escape, which is
  also true for the `.` fallback of its own alternation — so `\U` followed by
  anything that is not eight hex digits reached `parseInt("", 16) = NaN`,
  `String.fromCodePoint(NaN)` threw, and the surface failed to load with
  "Invalid code point NaN", naming neither the line nor the word "escape". The
  string that does this is the most ordinary line a Windows user can write:
  `command = "C:\Users\me\server.exe"`. Not a Windows bug — a parser bug that
  Windows makes unavoidable.

- **The credential store was world-readable on Windows.** Mode came back `0o666`
  while the code set `0600` and the comment beside it said "a secret readable by
  other users on the machine is not stored" — true on POSIX, false on Windows,
  where `chmod` is a no-op. Now restricted with `icacls`, and it *reports* when
  it cannot, because a security control that fails silently is worse than one
  that is absent.

- **Native binaries were never found on Windows.** Cargo writes
  `gnomon-edit.exe`; every lookup asked for the bare name. A whole-platform
  outage from one missing suffix. `which` → `where` too.

- **The shell-`cd` detector was blind to drive paths.** `worktreeStampOf`'s
  second root came from `raw.startsWith("/")`, which no Windows path satisfies —
  so a turn that `cd`'d to `C:\work` and did everything there moved nothing the
  stamp could see, and the anti-flailing nudge would have told a working agent to
  stop. The same defect already fixed on the other platform, eight lines away.

- **`killTree` signalled a process group**, which Windows does not have;
  `taskkill /T` walks the tree instead.

### Removed

- **`agent.ts` — the second, unwired agent loop.** 339 lines exporting an
  `ExtensionHost`, a `HookPhase` enum, `runAgentTurn` and `runSession`, called
  by nothing on any turn in any session; `initAgent` had one importer that
  imported the name and never called it. It was kept deliberately while the
  extension-host design was wanted, and the reason it goes now is that
  `.gnomon/extensions/` left the surface hash the day before — the directory the
  host existed to read is inert in both directions, so the scaffolding has
  nothing left to be scaffolding for.

  **This is a breaking export change: the next release must be 0.2.0, not
  0.1.2.** Anything importing `ExtensionHost`, `HookPhase`, `runAgentTurn`,
  `runSession` or `initAgent` from `gnomon-core` will no longer resolve. Nothing
  in this repository did.

  Its removal broke two `file.ts:line` citations in `ROADMAP.md`, which
  `docs.test.ts` caught immediately — the citation check doing exactly its job.

### Added

- **`scripts/doc_reconciliation.mjs` and `docs/reconciliation.json`** — the
  scheduled reconciliation pass the ROADMAP has asked for. Each prose document
  records the commit it was last read against the code, plus the paths whose
  movement should send somebody back to it; the script reports which documents
  are **owed a reading**.

  It cannot tell whether a document is true — nothing can — and it does not
  pretend to. It answers the half that is mechanical. `.gnomon/ci.sh` prints the
  report and never fails on it, because a gate firing on every commit that
  touches `prompt_loop.ts` would be switched off within a month; `--check` exits
  1 for anyone who wants it to gate.

  Seeded with the three documents that have actually rotted here:
  `POSITIONING.md`, `README.md` and `HARNESS-RESEARCH-RECONCILIATION.md`.

- **`[chain] gate` — the chain can now stop.** One dial, three positions, each
  strictly stronger: `never` (the behaviour every existing surface has, and the
  default, so nothing moves under anybody), `on_refusal` (a stage whose bucket
  is `refusal` stops it), `on_check` (also a stage whose declared `[verify]`
  check did not pass).

  This closes the limit the README has published since the feature shipped: *"a
  role chain runs in order and gates on nothing"*. A `critique` stage that
  reported the work was wrong was followed by the next stage regardless.

  What it deliberately does not do: gate on a stage's **opinion**. A verifier
  reporting "this is wrong" in prose still exits 0, and reading its sentence
  would be instruction rather than capability. What stops the chain is a check
  that ran and failed. `auditSurface` reports a surface declaring `on_check`
  with no `[verify] command`, because an option that reads as a guarantee and
  behaves as `on_refusal` is the class `7ebd8fd` disclosed.

  Rule 4 is untouched: every stage keeps its own bucket and its own
  `chain_stage` record, and a stopped chain records `stopped_by` naming which
  condition fired. **No migration needed** — unlike compaction, the code default
  is what every existing surface already does.

- **`verify` on the turn record** — `passed` / `failed` / `unrunnable` /
  `declined`, so `gnomon task --json` says whether the declared check passed.
  It existed only as a separate `verify` audit record, so a turn whose check
  had failed every round it was given still reported `code: 0` and
  `stop_reason: "answered"`. Same silent-success shape as `exit null` read as a
  clean zero, one level up.

- **`verify_skipped_shell_only`** — a 13th declared degradation, and the one that
  found itself. `touchedFiles` is set only by a `write`/`edit` returning 0, so
  with the default `[verify] after = "write"` a turn that changes files **only
  through the shell gets no check at all** — and the turn is reported exactly
  like one that passed. The exclusion is deliberate and its reasoning is sound
  (counting shell work as a write would silently turn `write` into `always`
  underneath every existing surface); what was missing is that the cost was
  written down nowhere, while this repository's own note eight lines away records
  **49 of 50 nudged trials editing through heredocs and `sed -i`**.

  The enumeration is unchanged. The skip is now announced and recorded, so an
  operator can choose `after = "always"` rather than never learning the check did
  not run. `TurnResult.verify` gains `"skipped"`, which the chain gate treats
  like `unrunnable` — a check that never ran has not been passed.

  Found by `benchmarks/greenfield-spec`, whose entire arm was measuring a
  mechanism that was not running.

- **`pass^k`, computed from the archive for $0** —
  [reliability-passk-2026-09-05](benchmarks/results/reliability-passk-2026-09-05/).
  gnomon v0.1.1: **pass@1 51.2%, pass^2 45.2%**, retention 0.88 — about one
  apparent success in eight does not reproduce. Both passes of both regression
  arms have carried per-task outcomes since 2026-09-03; the metric was missing
  because nobody asked the question, not because the data was. It restates this
  project's 11.9–14.9% self-flip as a *measurement of the harness* rather than an
  apology for the apparatus, in
  [ReliabilityBench](https://arxiv.org/abs/2601.06112)'s vocabulary.

- **`docs/EXTERNAL-BENCHMARKS.md`** — what exists outside this repository for
  reliability and governance, and what running each against gnomon would take.
  Three, all 2026, none yet run against a coding harness: **ReliabilityBench**
  (consistency, ε-robustness, λ-fault tolerance — already the source of
  `fault-disclosure`'s four fault classes), **DEMM-Bench** (governance-evidence
  sufficiency across actor / authority / action / policy / decision basis /
  resource touch / lifecycle / verification), and **ProcCtrlBench** (process
  defects and control preservation, sampling TerminalBench).

  Two self-assessments made before running anything, both naming a gap rather
  than waiting for someone else to: gnomon answers roughly **6½ of DEMM-Bench's
  8 evidence dimensions** out of the box, with `decision basis` the gap; and of
  ProcCtrlBench's five control properties it holds four, with **`reversible` the
  weakest** — the edit engine refuses a drifted patch but there is no undo,
  snapshot or rollback, and git is the de facto one.

- **`test_must_fail_first` measured properly, and it is nearly idle.** Re-run
  with an authoring role holding no `bash` — the only configuration in which the
  mechanism can act, since it needs `preImages` and only `write`/`edit` populate
  those. Of 39 valid runs: 20 wrote a test that already pinned the change
  (nothing to flag), 18 wrote a test that fails on their own fix (so the check
  did not pass and the gate skips the mechanism by design), and **1** hit the
  case it exists to catch.

  The mechanism is correct. Its **applicable population on this corpus is 1 run
  in 39**, and the task shape that generates bug-pinning tests in quantity —
  writing tests *for existing code*, `daily-chain`'s 4-in-25 — cannot fire it at
  all, because a turn that writes only tests has no non-test sources. The gap
  between where it fires and where bug-pinning happens is the thing worth fixing.

- **Measured on the way: withholding the shell halves the rate at which the
  agent's own tests pass on its own fix** — 18 of 39 runs, against near-zero when
  `bash` is available. Without a shell the model cannot run the suite itself, so
  it ships tests it never executed and gets one hand-back from the declared
  check. A real operator trade that now has a number on it.

- **The `writing-tests` skill was shipped and measured on the same day, and the
  measurement is null.** 10 greenfield specifications, two passes, one variable,
  $0 on a local model: mean mutation score 0.891 → 0.896, **delta +0.005**,
  Wilcoxon exact **p = 1.0000**.

  This is a real null rather than an absent measurement: the task is not at
  ceiling (the implementation satisfies the hidden suite only 45% of the time),
  the variable demonstrably applied, and the noise floor was measured inside the
  run — the `on` arm's own pass-to-pass spread is 0.146, roughly **30× the
  effect**.

  It does not refute arXiv 2608.17177, which measured a different corpus, model
  tier and metric. It says the skill does nothing detectable *here*. Shipped on
  someone else's evidence, measured against our own, and the result published
  either way.

  One observation flagged as an observation: the instruction made the harness
  **3.7× noisier** pass-to-pass without moving the mean.

- **`benchmarks/audit-existing` — pilot RUN, not just designed.** 14 planted
  defects and 5 adversarial controls across two projects, two passes, $0 on a
  local model: **10/14 found, 0/5 controls falsely flagged, 0 containment
  violations**, and a flip rate of **1/14 = 7.1%** — half this harness's
  Terminal-Bench flip rate, so reading code is a more repeatable act than making
  a task pass.

  Three of the four misses are defects of **absence** — a required check simply
  not there — against a clean sweep of defects of presence. A hypothesis at n=4,
  flagged as such rather than reported as a finding.

  Claim accuracy came back 27/27 and is written up as a **positive control**
  rather than a score: gnomon cite-checks its own `file:line` citations in-turn,
  so `claim-check` largely re-verifies by the same rule. It becomes evidence only
  against a harness with no such mechanism.

- **`benchmarks/audit-existing/` and `benchmarks/greenfield-spec/`** —
  pre-registrations for the two workflows the operator asked about: auditing an
  existing project, and speccing a greenfield one, each against a peer. Both
  replace *judging the output* with ground truth the apparatus controls —
  planted defects with negative controls in the first, mutation scores against a
  hidden reference suite in the second — because a rubric scored by the author of
  the harness measures the author. Both sequence a **single-variable mechanism
  arm first** (gnomon's own mechanism on/off) and gate the peer arms on it: if
  the mechanism moves nothing, there is nothing for a peer comparison to show.

- **`benchmarks/peer-parity/PRE-REGISTRATION.md`** — the powered peer arm,
  **designed and deliberately not launched.** The framing is the change: five
  task-completion arms in a row have come back null, which is not five failures
  to find an effect but a consistent finding that at this model tier the harness
  is not the bottleneck. So the question is **non-inferiority** — "does the
  governance cost task completion" — which is answerable at a price this project
  can pay, where superiority is not. The arithmetic is written down: ~58 paired
  tasks for a 10pp margin, ~230 for 5pp, ~640 for 3pp (out of reach).

  Two conditions block it, both recorded there: the unexplained 900s-vs-1200s
  clock, and verifying from the peer's own logs that it ran ungated.

- **A `writing-tests.md` skill in the scaffold.** Specify preconditions,
  postconditions and undefined behaviour *before* generating the test; mark a
  spec/implementation contradiction `xfail` rather than encoding the bug as the
  contract. Test authoring is this harness's worst measured weakness — 1 in 9
  unaided, with three of nine asserting the bug — and it was fixed by an
  instruction rather than a mechanism, which is unusual enough here to ship to
  every new project. It is also the one quantitative result taken from the
  "Antifragile" report (arXiv 2608.17177, +9.8pp bug detection).

- **A coverage floor, enforced.** `scripts/coverage-floor.json` +
  `scripts/coverage_gate.mjs`, wired into `.gnomon/ci.sh`. A ratchet, not a
  target, and deliberately not self-raising. Coverage was measured on
  2026-08-31 and left unenforced for five days; it is now **85.15%** statements
  (from 75.4%, partly real tests and partly the removal of `agent.ts`).

- **A CI assertion that benchmark adapters run uncapped**, asked for by
  `BENCHMARK-REPORT-2026-08-30.md` 6.1.1 and never added. The bug class recurred
  twice — 600s once, 900s once, against peers running `float("inf")` — and it is
  invisible in the score, because it arrives as timeouts, which look like
  capability.

- **`benchmarks/context-cost`** — bytes off the wire, against a local recording
  endpoint, for both harnesses answering the same prompt in an identical repo.
  **4.66×** (opencode 36,490 bytes, gnomon 7,824). This **retires
  "13–43× leaner than opencode"**, a figure the 2026-08-30 post-mortem retracted
  six days ago with the instruction to *"lead with the pure token ratio
  (3.8–11.7×) instead"* — an instruction nothing had carried out while the
  retracted number went on being quoted. The measured answer lands inside that
  range.

  Most of the gap is tool schemas: 20,812 bytes against 4,312, for 10 tools
  against 9. Not more tools — each described about five times longer, re-sent
  every turn.

- **`benchmarks/silent-success`** — the first deliberate hunt for the bug class
  this repository has found four times by accident: a reported success while the
  thing underneath failed. Eleven decision points, each run clean and broken, so
  a probe that always reports failure cannot score a perfect zero. The negative
  control is the historic pre-`902a93f` verify rule reimplemented; it is caught.
  **0/11 falsely successful** — it found nothing, which is the result.

- **A degradation contract, and a benchmark that measures it.**
  `packages/gnomon-core/src/degradation.ts` names every way this harness carries
  on with less than it declared — twelve paths — and
  `benchmarks/degradation-contract` scores each on two endpoints:
  **announced** (the operator was told) and **recorded** (the trail says so
  afterwards). The population is read from the code's own `DEGRADATION_IDS`, so
  declaring a path without wiring it fails the benchmark.

  The two endpoints came apart, which is the finding. **12/12 announced, 8/12
  recorded** before the fixes below.

- **`degradation` audit record kind**, carrying a stable `id`, what the surface
  declared, and what happened instead.

- **`stop_reason: "truncated"`**, and `conformance/stop_reason.json` pinning the
  enumeration. The previous pin was a hand-kept array inside `docs.test.ts` that
  checked one direction of three; the union in the source, the table in
  `docs/CONTRACTS.md` and the fixture must now be the same set.

### Fixed

- **The tool walk did not skip `coverage/`.** Every other build-artefact
  directory is skipped — `dist`, `target`, `.next`, `.turbo` — and this one was
  not, so `pnpm run coverage` writing into it *while the suite ran* moved the
  worktree stamp, `worktree_changed` came back true for commands that changed
  nothing, and one step-folding test failed under coverage while passing without
  it. In a real session the same thing misfires the anti-flailing nudge on an
  agent that is working correctly. Found by turning the coverage gate on.

- **The surface audit told operators the opposite of the truth about
  `.gnomon/extensions/`, for a day.** `35cc702` excluded the directory from the
  surface walk and left the disclosure describing the behaviour before it, so a
  surface with extension files was told — specifically, and falsely — that those
  files "are INSIDE the surface hash" and that adding one "moves the hash". They
  are not, and it does not. A stale disclosure is worse than none: it is a
  confident sentence about the one thing this project asks people to trust.

  `benchmarks/surface-fidelity` did not catch it and could not — it measures
  hash against behaviour, not whether a sentence about them is true.

- **The scaffold advertised two inert edit formats as if they worked.**
  `gnomon init` wrote `# ast | hashline | str_replace` beside `edit_format`,
  with nothing marking which of the three this build implements. Now marked
  INERT at the point of choice, rather than only in the surface audit that fires
  after somebody has already chosen one.

- **Endpoint fallback left no durable trace, and the record it did leave was
  wrong.** A role falling back to `[roles.<name>.fallback]` announced itself
  only through `progress.update()` — a spinner frame the next frame overwrites,
  and `gnomon task` in a script has no scrollback for it to be overwritten in.
  So the most consequential thing that can happen to a turn, *you are not
  talking to the model you declared*, was unanswerable afterwards.

  Worse: the turn record stamped `endpoint` and `endpoint_url` from
  `route.target` unconditionally, filing the fallback's model against the
  primary's endpoint and URL. `endpoint_url` exists precisely so the trail can
  tell two runs that reached different servers apart, and this path defeated it.
  Now said, recorded, and the record follows the request.

- **A twice-truncated answer was recorded as `answered`.** A reply cut off at
  the token limit triggers one bounded request for the rest; if that reply was
  also cut off, the partial answer stood — deliberate — with
  `stop_reason: "answered"`. The operator was told twice and the record said the
  turn concluded normally. Same class as `exit null` read as a clean zero.

- **An endpoint refusing the tools array, and an MCP server failing to connect**,
  were announced and not recorded. Both now write a `degradation` record.

- **`gnomon task` recorded none of the context fields the interactive path
  records.** `context_turns`, `context_dropped` and `context_tokens` were on the
  interactive turn record and absent from the one-shot one, so the same surface
  at the same hash recorded whether it had dropped context from `gnomon prompt`
  and not from `gnomon task`. Third instance of one bug — MCP servers, the
  surface audit, and now this. Recorded per stage for a declared chain, because
  Rule 4 says three stages produce three records.

### Changed

- **`.gnomon/extensions/` is no longer hashed.** Commit `9f38bfd` *disclosed*
  that every file under it is content-hashed by both implementations and loaded
  by neither, so dropping an extension in moved the surface hash while changing
  no behaviour. Disclosure is the protective layer bolted on top; this is the
  removal — the same treatment `skills/proposed/` already had, for the same
  reason, applied to the case that was missed.

  The direction of the remaining error is stated on purpose. Excluding a path
  trades a **false positive** (hash moves, behaviour does not) for the risk of a
  **false negative** (behaviour changes, hash does not) if an extension host is
  ever built and nobody re-includes the directory — and a false negative is far
  worse for a project whose whole claim rests on this hash. That risk is not
  accepted on trust: `benchmarks/surface-fidelity/` measures both directions on
  every run, its negative control models this exact trap, and the Rust test that
  used to pin the old behaviour is now a named tripwire.

- **`compaction` now defaults to `summary`, not `discard`.** This project
  measured its own default at **0/9** on context retention against **9/9** for
  `summary` ([context-2026-08-31](benchmarks/results/context-2026-08-31/)), and
  then shipped the losing one for another four days. The measurement was
  already in `docs/EVIDENCE.md`; nothing acted on it. Reading LangChain's
  `deepagents` — which summarises at a token threshold by default — is what
  made the omission visible, which is worth recording as the actual cause.

  A surface whose `context.summary_role` is missing still degrades to
  discarding, with a message naming how many turns went; that path is
  unchanged and is why the new default is safe. The scaffold's `smol` role
  runs on the `local` endpoint, so the default costs a local call and no money,
  and `docs.test.ts` now asserts both — that a scaffolded surface declares the
  role the default needs, and that it is reachable without a key.

  **This will not move any Terminal-Bench number.** The same result recorded
  **zero compaction events across 224 trials**, because those tasks never reach
  the window. It changes long interactive sessions, which is where the 0/9 was
  measured.

  **An existing project does not get this by upgrading, and should be told so
  rather than left to find out.** The code default applies only when the key is
  absent, and `gnomon init` writes `compaction` explicitly — so every surface
  scaffolded before today still says `discard`, still scores 0/9, and keeps
  doing it until someone edits the line. The fix is one line in
  `.gnomon/config.toml`:

  ```toml
  [defaults]
  compaction = "summary"
  ```

  Migrating it automatically was considered and rejected: `.gnomon/` is
  content-hashed and human-owned, and a release that edits a committed surface
  moves the hash under a user who did not ask for it. **`gnomon migrate` is the
  middle**, added below: never automatic, one command, and it says what it
  changed and why.

### Added

- **Two benchmarks that measure properties, not task scores.** Both are
  exhaustive, deterministic and **$0** — no model, no sampling, no noise floor,
  and no MDE, because a discrepancy is a counterexample rather than an estimate.
  Both pre-register their scoring rule and both refuse to publish a number until
  a negative control has fired, on the principle that a detector which has never
  detected anything is not evidence.

  - **`benchmarks/surface-fidelity/`** mutates every path under a scaffolded
    `.gnomon/` and asks whether the hash moves exactly when behaviour moves.
    **12/12 faithful, 0 false negatives.** This is the first measurement of the
    claim everything else rests on — `conformance/manifest_golden.json` only
    ever checked that the hash is *deterministic*, which a constant function
    also satisfies.
  - **`benchmarks/fault-disclosure/`** injects the four canonical agent faults
    plus four of this harness's own degradation paths, and scores whether the
    operator is told **what actually went wrong**. **8/8 disclosed.** Survival
    is reported but is explicitly not the headline: it was 8/8 before any of the
    fixes below, so every defect was invisible to a survival-only measure.

- **The live trace folds a run of quiet steps into one line, and stops printing
  each call three times.** A recon run — read, grep, read, grep, forty times —
  is a rhythm you stop reading, and once you stop reading it you also stop
  seeing the one line that mattered. Measured on a real trace: **23 lines
  became 7**, with the single failing command standing alone between two folded
  runs instead of buried among forty identical ones.

  **Three lines per call became two, then one.** Every call was announced by
  `⚙ <command truncated at 70 chars>` from the turn loop and again by
  `⤷ <full command>  (standing approval: session)` from the approval callback,
  which no verbosity setting gated — so the *truncated* copy printed first, the
  useful one second, and a session-scope fact was restated 40+ times in a single
  turn. The second line is gone. The decision is still recorded where it
  belongs: `gnomon audit show` answers what was approved and by whom, and the
  scrollback was only ever a worse copy of it that made the calls nobody
  approved harder to spot. Granting a standing approval still announces itself
  once, in full, at the moment it is granted.

  **What is never folded**, because a fold that hid any of these would be worse
  than the noise it replaced: a failed tool call, a refusal, a step that changed
  the worktree, a step that moved the surface hash, and any step the operator is
  being asked to approve one at a time. "Changed nothing" is read off
  `worktree_changed`, which `bash` stamps by hashing the tree before and after —
  never inferred from the command text, an approach this repository rejected
  explicitly.

  This turned up a defect in the first version of the rule. `bash` returns
  `TOOL_OK` for a command that ran and exited 1, so a failing test run folded
  away as one more quiet step. `ToolOutcome` now carries a structured
  `shell_exit`, and a non-zero one breaks the fold. Structured rather than
  scraped from the summary string, because the verify gate already learned what
  a regex over that text costs when `exit null` parsed as a clean zero.

  Three ways to get the detail back, all of them present:
  - **`/cot full`** prints every step and never folds. Unchanged from today.
  - **`/expand`** lists the steps inside the most recent folded run, and can be
    typed while the turn is still running.
  - **The audit trail is untouched.** Folding is display-only: every call, its
    arguments and its result are still written, folded or not.

  The default `[ui].cot` moves from `full` to the new `work`. Safe without a
  migration, unlike the compaction change below: `cot` is not in the published
  enumerations and `gnomon init` has never written it, so the code default is
  what every existing surface already uses.

- **`gnomon migrate` — one command to bring an existing surface up to the
  current defaults.** `gnomon init` writes every default explicitly and the code
  default applies only when a key is absent, so changing a default in the source
  changes it for new projects and for nobody else. This is the command that
  closes that gap without a release ever editing a surface on its own.

  It rewrites one line at a time with a targeted match, never by parsing the
  TOML and re-serialising it: a round trip through a parser drops every comment
  in the file, and the scaffold's comments are most of what makes the surface
  readable. It only rewrites a value that **was the old default** — a value that
  is neither the old nor the new one was chosen by somebody, and the command has
  no way to tell a deliberate choice from an inherited one, so it does not try.
  It prints the surface hash before and after, because the hash moving is the
  point: behaviour changed and the record should say so.

  `--check` reports without writing and exits 1, so CI can gate on it.

- **Tool output too large for the window is written to `.gnomon-out/` instead
  of being discarded.** The truncation notice used to end *"narrow it instead"*.
  That is honest advice and it is the wrong advice for the measured failure:
  ~41% of benchmark trials end at the timeout cap and the long tail is a model
  re-running a long command, so telling it to run a *different* long command
  does not help — the bytes it needed already existed and were thrown away.
  The notice now names a path and tells the model to `grep` it.

  It says `grep` and not `read` because the first version said "read or grep"
  and **both halves were wrong when measured end to end**: a file that
  overflowed the window overflows it again on the way back, so `read` returned
  another truncated prefix and wrote a second, larger copy — and `grep` on a
  file path silently found nothing (see below). Reading an offloaded file no
  longer offloads it again, and the two defects have tests.

  Deliberately beside the surface, never inside `.gnomon/`: a tool writing into
  a content-hashed directory would move the surface hash mid-session, which is
  the hash announcing a behaviour change that did not happen. Asserted, not
  described — a test fails if the path ever starts with `.gnomon/`.

  No path is named unless the write succeeded. A read-only checkout, a full
  disk or a refused directory all fall back to exactly the previous message,
  because a citation to a file that is not there is worse than the truncation
  it replaced. Scratch is per session so `--continue` can still reach a file an
  earlier turn cited, and older session directories are pruned to the last five.

- **Skills that did not match are listed by name and path.** A skill whose
  `match` pattern is slightly wrong was indistinguishable from a skill nobody
  wrote: hashed into the surface, listed by `gnomon skill list`, and never once
  mentioned to the model. Its body still costs nothing until asked for — the
  prompt carries one line per dormant skill and the file path to `read`. The
  list is derived from the surface and the role, not from model judgement, so
  the same checkout produces the same list on every machine. Skills excluded by
  `roles` are not listed, because they are not for this role at all.

### Fixed

- **A rate limit was reported to the operator as "endpoint unreachable".**
  `classifyFailure` folds 429, 5xx and a refused socket into code 12, which is
  right for retry policy and wrong for the notice: the endpoint was reachable
  and *rejecting*, and the remedies do not overlap — unreachable sends you to
  your network, a 429 sends you to your quota. Found by injecting a 429 storm
  and reading what the operator was actually shown.

- **A truncated tool call was reported as a missing argument.** Arguments arrive
  from OpenAI-shaped endpoints as a JSON *string*; a response cut off by a token
  limit yields `{"path": "src/ma`. `JSON.parse` threw, the catch returned `{}`,
  and the call reached the tool as `read {}`, which answered *"read needs a
  `path`. Nothing was given"* — a true sentence about a false premise. Told an
  argument is missing a model invents one; told the call was truncated it
  re-emits it. Now named as a transit truncation, with the bytes that did
  arrive, and with a negative-control test so an empty argument string is still
  read as a call with no arguments rather than a manufactured fault.

- **Dropped turns were reported as folded.** The context notice chose its
  wording from the *declared* `compaction` rather than from what happened, so a
  surface whose `context.summary_role` names no reachable role was told "N
  earlier turn(s) folded into the summary" while those turns were dropped
  outright. Reachable **by default** since `compaction` became `summary` in this
  same release — a pre-existing wrong message that only started mattering once
  the default changed.

- **The scaffolded `local_first` profile declared nothing.** `gnomon init` wrote
  a `profiles/local_first.toml` carrying only `name` and `description`, while
  `config.toml` wrote `role_profile = "local_first"` — so the shipped default
  profile was applied on every fresh install and changed nothing. This
  repository rewrote its *own* profile with real role blocks on 2026-09-03 for
  exactly this reason and left the scaffold behind. Found by
  `benchmarks/surface-fidelity/` on its first honest run, which is the class of
  defect it exists to catch.

- **`grep` answered "no match" for a file that contained the pattern.** Its
  `path` argument was documented as "Directory to search under" and the walker
  called `readdirSync` on it; given a file that throws `ENOTDIR`, the catch
  meant for an unreadable directory swallowed it, and the search reported
  `No match for /x/ under path/to/file`. **A wrong answer shaped like a valid
  negative**, which is the worst kind this harness can give: a model that greps
  one file and is told there is nothing there stops looking. A file is now a
  scope of exactly one file, `include` is tested against the path itself rather
  than an empty string, and the schema says "File or directory".

  Found by following this project's own new advice — the overflow notice tells
  the model to grep the offloaded file, and it did not work.

- **No strict OpenAI-compatible provider worked at all.** The request carried
  sampling params in *both* shapes — top-level for OpenAI and a nested `options`
  object for Ollama — under the comment *"send both so either backend is
  happy"*. Ollama ignores unknown fields; strict providers reject them, and
  OpenCode answers `400 Extra inputs are not permitted, field: 'options'` —
  naming a field the user never wrote, in a request they cannot see. It fired
  for any role declaring `temperature`/`top_p`, which the scaffold writes for
  **every** role. The payload now follows the endpoint's `kind`, which was
  already resolved and unused.
- **The TOML parser accepts two valid key forms it used to refuse.** A dash in a
  key (`max-steps = 4`) and a quoted key (`"max steps" = 4`) are both valid
  TOML 1.0, and both produced a hard `cannot parse` that stopped gnomon
  starting — a message reading "you wrote invalid TOML" to someone who had not.
  A literal-string key (`'lit' = 1`) is accepted too. Dotted keys in key
  position still throw, which stays correct: pretending to read one would put
  the value somewhere the writer did not ask for.

  The fixtures moved rather than being deleted: `conformance/toml_rejected/`
  drops from eleven cases to nine and its valid-TOML count from **seven to
  five**, because exactly two were fixed. `docs/CONTRACTS.md` §5.2 says so.
  Publishing a smaller number by deleting a fixture would be the same
  dishonesty one level up. The accepted golden was regenerated from Python
  `tomllib`, the same independent parser the suite was originally checked
  against — not from gnomon's own output.
- **`.gnomon/extensions/` is disclosed as hashed-but-inert.** Every file under
  `.gnomon/` is in the surface hash, extensions included — and nothing in this
  build loads them. So dropping an extension in moves the hash, which is the
  harness announcing that behaviour changed, while behaviour does not change at
  all. That is the inverse of the usual defect and just as bad, because the hash
  is the one thing this project asks people to trust. The extension host exists
  (`agent.ts` `registerExtension`); nothing reads the directory yet.
- **A session that drops context now says so to the operator.** `buildMessages`
  declared a `notice` and never assigned it, so both of its display sites were
  unreachable: the **model** was told in-band that earlier turns had been
  dropped, and the person watching the session was told nothing. That matters
  more than it looks — the shipped default is `compaction = "discard"`, measured
  **0/9** on context retention against 9/9 for `"summary"`, so the common case
  is a session that silently forgets and then answers as though it never knew,
  with the one mechanism built to warn about it inert. The notice names how many
  turns went and how to keep them instead.
- **A published option this build does not implement is now disclosed.** The
  enumerations offer `edit_format = ast | hashline | str_replace`; only the last
  is built. A surface asking for `ast` ran on `str_replace` **in silence** — the
  surface saying one thing and the harness doing another, which is the sentence
  this project exists to prevent. The surface audit now names it, and says which
  format the run will actually use. Entries leave that table by being
  implemented, never by being quietly dropped from the contract.
- **`gnomon task --json` records non-fatal surface findings.** It reported only
  *fatal* ones, so a scripted or CI run against a surface with an unimplemented
  edit format, or a role whose allow-list admits an interpreter, saw nothing at
  all — while the interactive operator was shown every one. `surface_problems`
  is absent when clean rather than an empty array, because a field that is
  always present teaches a reader to skip it.
- **`role_profile` now does something.** It was a published enumeration that
  nothing read: `gnomon init` scaffolded `role_profile = "local_first"`, two
  profile files shipped, `loadConfig` parsed them — and no line of the harness
  ever applied one, while `enumerations --json` advertised
  `["local_first","frontier_plan","all_remote"]` to a reader who would
  reasonably conclude that picking one changed where inference goes. That is
  this project's own dominant defect class sitting inside its own contract.

  A profile merges **per field** over the base roles, so one that names a model
  leaves the endpoint alone. `--profile <name>` overrides the surface and is
  **disclosed at startup** the way `GNOMON_MODEL_URL` is, because it changes
  behaviour without moving the hash. A named profile that does not exist is
  **reported**, not ignored — silently running the base roles is how a profile
  becomes decorative in the first place.

  This is also the shortest path to what people build by hand:
  `role_profile = "frontier_plan"` points `plan` at a cloud endpoint and leaves
  the volume roles local, in one line instead of per-role edits across two files.

  The repository's own profile files carried placeholder model tags
  (`frontier:remote`, `local:large`) under a header reading *"NOT READ BY ANY
  CODE PATH"* — true when written, and the reason the tags were never real. They
  are real now. Scaffolded profiles declare no role overrides, so no existing
  surface changes behaviour on upgrade.
- **A turn now checks the `file:line` citations in its own answer.**
  `counters.citations` records checked / ok / broken / ambiguous, and the
  transcript names any that do not land. A citation is what lets a reader follow
  an argument to the code, so one that lands nowhere is a false statement in the
  most confidence-inspiring format an answer has — and nothing was checking
  them. Deliberately conservative: it reports rather than editing the answer,
  and a duplicated filename is **ambiguous, never broken**, because a checker
  that manufactures false accusations trains its reader to ignore it. (An early
  version of the standalone tool did exactly that to two correct citations.)
- **A turn now measures what it did to the worktree instead of asserting it.**
  `counters.tree_delta` carries files / insertions / deletions from `git diff
  --numstat`, plus `crlf_only` — files whose entire change vanishes under
  `--ignore-cr-at-eol`, i.e. pure line-ending churn. An external review of a
  real gnomon audit run put this first: *"claims about the code are accurate and
  well-cited; claims about its own tree state are asserted, not measured."*
  Three of its four findings were that shape — a reported "31 insertions" over a
  2,492-line diff, a tsc count quoted but never taken, and a CRLF hazard
  declared handled while the lockfile sat rewritten. Each is one git call away.
  A tree that cannot be measured reports `unavailable` rather than zero, because
  "not measured" and "nothing changed" must not look alike.
- **A surface written mid-session did not take effect, and said it had.** The
  `write` tool printed *"the hash moved, and the next turn runs under the new
  rules"*. The session kept the config it loaded at startup, so a user who
  changed a role's model saw that line and then watched `/role` report the old
  model — three times, across two sessions. `surface_drift` already existed for
  exactly this, was produced by `bash`, and was **read by nothing**. The loop
  now reloads the surface after a turn that moved it, names what moved, prints
  the new hash, and reports what the current role resolves to *now*. If the
  reload fails it says the session is still on the previous surface rather than
  claiming otherwise.
- **Tool-result messages leaked Ollama's field spelling to OpenAI endpoints.**
  `ChatMessage` carried both `tool_call_id` and `tool_name` — "both spellings,
  since backends differ" — so the second tool call of any cloud turn died with
  `400 Extra inputs are not permitted, field: 'messages[3].tool_name'`. Fixed by
  filtering the payload through a **per-kind allow-list** rather than deleting
  the field the error named: the `options` leak above was fixed by name, and the
  very next request failed on `tool_name`, one field along. A whitelist cannot
  drift that way.
- **The scaffold invented a model-id prefix that does not exist.** Its comment
  claimed OpenCode Go ids are "prefixed `opencode-go/`". They are bare —
  `glm-5.3`, `deepseek-v4-flash`. A wrong id returns a 400 naming the *model*,
  which reads as "unavailable" rather than "misspelled", so the wrong guess
  looks confirmed.
- **The missing-key refusal named a command that does not exist** (`gnomon
  models`, which exits 1). It is handed to somebody already blocked, so it sent
  them into a second failure. Both sites now say `gnomon endpoint list`.
- **`gnomon --help` printed a hardcoded `v0.1.0`** through the whole of v0.1.1,
  so the one version string a human reads could not distinguish a
  133-commit-old checkout from HEAD. It renders `harnessBuild()` now — version
  *and* commit. `harnessBuild()` had to be exported from gnomon-core to do it,
  which is why a literal was there in the first place.
- **A stray `.gnomon/` was committed inside `packages/gnomon-cli`.** Referenced
  by nothing, it silently captured any session started from that directory.

### Added

- **`gnomon endpoint list` / `/endpoints` cross-check every role's model id**
  against the ids its endpoint actually advertises, and name the nearest real
  one:

      ✗ role plan names model "opencode-go/glm-5-3" — this endpoint does not serve it
        did you mean:  glm-5.3

  The suggestion strips a provider prefix before measuring distance, because
  that is the commonest wrong form and raw edit distance suppresses the hint
  exactly when it is most needed. An endpoint that cannot be listed produces
  **no** entry: "unchecked" and "checked and fine" must not look alike.
- **LOCAL and CLOUD are headed groups** in the endpoint listing, rather than a
  `· cloud ·` fragment between two other fields. Surfaces routinely mix the two,
  and "which of these costs money and needs a key" is the first question anyone
  asks of that list.
- **`gnomon init` now scaffolds two skills.** It scaffolded none, so every new
  project began without the rules this repository had written down for itself.
  `endpoints-and-models` (list the ids, never guess one; the key may already be
  set) and `secrets` (never write a key into a file in the repository). Both
  were added after a local model configuring an endpoint wrote a user's API key
  into a plaintext `.env`, guessed two ids that do not exist, and four times
  recommended setting a key the listing already reported as set.

### Changed

- `recomputeManifest()` no longer takes a `build` argument. It never read one:
  six call sites passed the literal `"0.1.0"`, which read as if the returned
  manifest were stamped with a version. It is not, and the return type never
  carried one. A dead argument that looks like provenance is a bad thing to have
  in a codebase whose subject is provenance. The build string a record carries
  comes from `harnessBuild()`, and always did.

## [0.1.1] — 2026-09-02

A correctness release. 0.1.0 was tagged and drafted but never published; every
entry here is a defect found by auditing that tag, and two of them are defects
in mechanisms that reported success while doing nothing.

### Fixed

- **A stored credential could reroute the model.** `gnomon key set` accepted any
  variable name, including `GNOMON_MODEL_URL` — so a value outside the repository
  changed which endpoint answered, with the surface hash unmoved. That is rule 1
  inverted: the manifest said the run was reproducible and it was not.
  `applyCredentials` now admits only names a surface file declares, and refuses
  the rest by name.
- **`--continue` resumed nothing.** Session listing output was being written into
  the session store, where `session-*.json` sorted last and carried neither `id`
  nor `exchanges`; the resume path silently selected it and started fresh. Both
  the write and the tolerant read are fixed.
- **`approval = "always"` deadlocked.** Tool prefetch fired concurrent approval
  requests into a single-slot resolver, so the second one was never answered.
  Prefetch is now skipped when every call must be approved.
- **The verify gate called an unrunnable check "passed".** Exit 126/127 — script
  not executable, interpreter missing — was indistinguishable from a clean run.
  It is now reported as unrunnable: not a pass, and not handed back to the model
  as a failure it could "fix".
- **A key error opened a socket first.** Missing credentials surfaced as
  `provider_unreachable` (12, apparatus) rather than `launch_failed` (10). A
  pre-flight check runs before the connection, so a misconfigured key is no
  longer counted as the provider's fault.
- **MCP servers were absent from `gnomon task`.** `connectMcp` ran only in the
  interactive loop, so the one-shot path silently had a shorter tool list —
  precisely the failure rule 3 exists to prevent.
- **`gnomon-surface` hardcoded its revision to `local`.** It now resolves the
  revision the same way the TypeScript side does, and the two agree.
- **`pnpm -r typecheck` checked nothing.** No package defined the script, so it
  exited 0 and a real type error shipped past it. All four packages now run
  `tsc --noEmit`.
- **The test suite read the developer's credential store.** Thirteen gnomon-core
  tests copy this repository's own surface, which routes a role at an endpoint
  declaring `api_key_env`. On a machine where `gnomon key set` had ever been
  run, `~/.local/share/gnomon/credentials.json` supplied that key and the tests
  took the model path; on a fresh checkout they took the refusal path and
  failed. They were green locally and red in CI, and "passes for me" was true
  and useless — a machine-scoped dependency in the test suite of a harness whose
  first rule forbids machine-scoped configuration. A shared `vitest.setup.ts`
  now points `XDG_DATA_HOME` at an empty directory and sweeps credential-shaped
  variables out of the environment, so every run starts in the state a
  stranger's checkout is in; tests that need a key call `stubDeclaredKeys()`,
  which reads the names from the surface rather than hardcoding them.
- **The release gate read the wrong manifest.** It compared the tag against
  Cargo.toml and the root `package.json`, but `harnessBuild()` stamps records
  with *gnomon-core's* version — the one file it never read. `scripts/check-versions.sh`
  now checks all six carriers, runs in local CI as well as on tag push, and
  `scripts/bump-version.sh` updates them together.

### Added

- **`gnomon attest`** — sign a session's audit chain with an external signer
  command, and verify it. Three states are reported distinctly: signed-valid,
  signed-broken, and NOT-SIGNED. An unsigned trail is never shown as passing.
- **`gnomon replay`** — ⚠️ **THIS LINE IS FALSE AND WAS PUBLISHED.** See the
  correction under [Unreleased]. The `replay` *library* exists
  (`packages/gnomon-core/src/replay.ts`); the **command does not**, and never
  did. `grep '"replay"' packages/gnomon-cli/src/index.ts` returns nothing.
  Left in place rather than edited, because these are the notes that shipped
  with v0.1.1 and rewriting released notes to match reality is the failure this
  project exists to prevent.
- **`[chain]`** — a declared role sequence, one outcome bucket per stage, with
  `chain_stage` audit records. It gates nothing; it is a record of which role
  ran when. Measured against no-chain on Terminal-Bench: no significant
  difference (p = 0.375, n = 2 paired) — published in
  `benchmarks/results/role-chain-2026-09-02/`.
- **`[turn]`** — nine loop constants that were compiled-in are now surface
  fields, so changing them is a hash change. Named `[turn]` rather than `[loop]`
  to avoid colliding with `.gnomon/loops/*.toml`.
- **`extra_roots`, `task_allow`, `transport_grace_ms`, and `[sandbox] exec = "docker"`** —
  declared, hashed, and documented.
- **`docs/EVIDENCE.md`** — a claim-to-measurement map, including an explicit
  "claims with no evidence" section.
- **Negative-control tests** (`gates.test.ts`) asserting each gate *can* fail.
  Written after discovering a typecheck control that could not: it ran from a
  directory with no `node_modules` and resolved an unrelated binary that exits 1
  unconditionally, so good and bad code both "failed" it.

### Changed

- Transport failures no longer consume a generation attempt (`transport_grace_ms`).
- Three surface-level checks that ran once per role now run once, cutting a
  15-report startup to 3.
- `rust-toolchain.toml` pins 1.94; 1.82 could not build a transitive dependency
  requiring edition 2024.
- Test coverage: `prompt_loop.ts` 50.3% → 72.6%, gnomon-core 74.9% → 83.9%.
  1018 tests (57 Rust, 961 TypeScript).

### Known limits, stated rather than fixed

- `role_profile` is a published enumeration that nothing reads. It is disclosed
  as declared-not-implemented rather than quietly removed.
- `gnomon-exec` cannot deserialize a `gnomon session` record (missing `seq`).
  Published as a limit in `.gnomon/ci.sh`; the two record readers are not yet
  one reader.
- The three headline comparisons run for this release — role chain, peer
  harness, and model ceiling — all returned null results at the sample sizes
  affordable. They are published as nulls, not withheld.

## [0.1.0] — 2026-09-01

The first release. Everything below is 0.1.0: the project has no earlier tag, so
there is no "since" to measure from and the whole history is the release note.

### Added

- **`/cot` — control how much of the live trace shows while it works.** Modes:
  `full` (default — reasoning + prose + every tool call/result), `think`
  (reasoning and prose only), `tools` (tool calls and results only), `brief`
  (one line per step: the call and its result), `off` (nothing until the final
  answer). The reasoning shown live respects `/think` (collapse = one line,
  show = all, hide = none); models that emit no `<think>` show nothing extra.
  Live-safe (settable mid-turn) and Tab-completes its modes. Persist with
  `[ui].cot` in config.toml.

- **MCP — stdio transport, pinned, gated, reported.** `[mcp_servers]` is no
  longer inert: a declared **stdio** server is spawned at startup, its tools
  discovered (`tools/list`) and offered to the model as `mcp__<server>__<tool>`,
  each gated per role (a role must list the tool, or its server as
  `mcp__<name>`). Calls route back over `tools/call`. Hand-rolled and zero-dep —
  a few JSON-RPC messages over a pipe. A server that will not connect is
  reported and skipped, never fatal. The reproducibility caveat is stated
  loudly: gnomon pins the server's *invocation*, not its behaviour, so pin the
  version — an MCP server is an external, non-deterministic dependency. HTTP/SSE
  transports are a follow-up.

- **Whole-terminal colour themes.** Two 24-bit palettes — `tokyonight` and
  `catppuccin` — recolour the *entire* terminal, not just printed text, via
  OSC 11/10 (the effect a full-screen TUI gets from an alternate buffer, done
  from the scrolling loop). `/theme <name>` applies one live and lists all with
  previews; the terminal's own colours are restored on exit. The 16-colour
  themes (dark/dim/light/high-contrast/mono) are unchanged and leave the
  terminal background alone. Themes now carry an optional `terminal` block, and
  `terminalThemeSequence()` builds the OSC. Needs a terminal that honours OSC
  (most do).

- **`/allow` — hand the agent the pen for `.gnomon/`, by consent.** The surface
  is human-only by default (the pillar): `write`/`edit` refuse every path inside
  `.gnomon/`. `/allow` is a per-session consent dial the human sets — `strict`
  (default, unchanged), `custom` (the agent may write the surface, every edit
  approved), `all` (standing consent). A consented surface write is always loud:
  it announces the hash moved, so the change stays auditable; and a delegated
  sub-turn is forced back to `strict`, so delegation can never acquire it. Paired
  with "guide, don't stonewall": asked to enable a capability it lacks (network,
  a tool), the agent now names the exact surface change and offers `/allow`,
  instead of a bare "I cannot".

- **`loops` — unattended supervision without a daemon.** `gnomon loop|loops`
  runs guard/act ticks off the OS scheduler (cron): a guard command decides
  whether to act, and only then does it escalate to a `gnomon task`. A circuit
  breaker halts a loop that keeps failing rather than hammering. Subcommands:
  `list`, `status`, `dry-run`, `run`, `install`, `uninstall`, `reset`, `kill`.
  Loops live in `.gnomon/loops/*.toml`. This is the one unattended path — a
  single guard/act tick each fire, never a queue, worktree pool, or daemon.

- **`[resilience]` — survive a blip, and say which failure it was.** A long run
  should not die on a transient hiccup. `[resilience]` (`attempts`, `backoff_ms`,
  `request_timeout_ms`) retries only the transient transport codes (11 timeout,
  12 unreachable/5xx/429) — never a deterministic 400 that will fail identically
  — and announces each attempt, so three tries never read as one. Scaffolded
  into every surface; enabled by default (`attempts = 3`).

- **`todo` — the checklist a long run is steered by.** A turn spanning thirty
  tool calls loses the shape of what it set out to do, and the model re-derives
  the plan from the transcript every few steps. The whole list is replaced on
  each call rather than patched: a patch protocol needs identifiers, and
  identifiers a model invents mismatch a list it has since reordered. At most
  one item may be `in_progress`, enforced. Saved with the session, so
  `--continue` picks it back up; `/todo` reads it, including mid-turn.

- **`task` — a sub-turn under another role, with that role's tools.** The
  separation this harness is built around, reachable from inside a turn. Three
  properties, each with a test: the sub-turn gets the *target* role's tools, so
  delegation cannot acquire capability; it cannot nest, because a sub-turn is
  offered no `task`; and only the answer returns, not the transcript. A role
  that may not write may not delegate — a generated template briefly gave the
  `verifier` this tool, which would have made "cannot alter what it judges"
  untrue by one indirection, and `docs.test.ts` now asserts it cannot.

- **`webfetch`, shipped disabled — and it makes `[sandbox] network` real.**
  That key was declared and unenforced; the startup banner said so, which is
  the same shape as `approval = "always"` being a dial that turned nothing. It
  now refuses the fetch and names the file. Requests are checked before they
  leave: `http`/`https` only, and the hostname must not resolve to a loopback,
  private or link-local address — checked on the *resolved address*, because
  any domain can publish an A record pointing at `127.0.0.1`, and the metadata
  endpoint at `169.254.169.254` holds cloud credentials. Redirects are not
  followed automatically; each hop is re-checked in its own right.

- **`bash_deny` — a guardrail on what cannot be undone.** `bash_allow` is an
  allow-list, and an allow-list cannot express *everything except three
  catastrophes* — which is what the implementing role needs: unrestricted bash
  for builds and suites nobody can enumerate, and no ability to force-push over
  a release branch. Deny wins over allow. Shipped with the starter surface
  covering force-push, pushing straight onto `main`/`master`/`release`, remote
  branch deletion, and `git branch -D`. It binds this agent; branch protection
  on the remote is the control that binds everyone, and this does not replace
  it.

  Case-sensitive, deliberately: `git branch -D` discards an unmerged branch and
  `-d` refuses to, differing only by case. The first version folded case and so
  blocked the safe form — caught by its own test.

- **Four skills ship with the repository** — `git-branching`,
  `authenticated-tools`, `verifying-changes`, `changing-the-surface`. Branching
  and PR discipline, the rule that `gh` and `az` are authenticated outside
  gnomon and a credential is never printed, the one command that decides
  whether a change is good, and what to do when the right answer is a surface
  change.

- **[docs/POSITIONING.md](docs/POSITIONING.md)** — where this sits against
  other harnesses, what it does differently as mechanism rather than intention,
  and where it is behind. It states plainly that no public benchmark has been
  run and that the numbers in it are local measurements.

- **`converge_after` — a step-budget convergence phase (`roles.toml`).** A
  Terminal-Bench sweep showed gnomon's answers match the field's leaders —
  identical wrong-answer counts to goose and forge — but on weak models it
  spends its whole step budget exploring and the *external* clock kills the
  process with nothing submitted, scored as apparatus failure. Past this
  fraction of `max_steps_total` the harness urges the model to stop exploring
  and submit what works or conclude it cannot, re-firing as the remaining budget
  shrinks. Deliberately a step fraction, never a wall-clock deadline: a fast box
  and a slow box must behave identically on the same hashed surface. Opt-in —
  absent means full exploration, which is what wins on capable models.

- **The idle nudge — a model that changes nothing gets told to decide.** The
  stall check catches a call repeated verbatim; it misses the other measured
  failure, a model running many *different* read-only commands and converging on
  nothing (one weak-model run made ~100 distinct probes over twenty minutes).
  After `NUDGE_AFTER_IDLE` calls with no write the harness nudges it to act or
  conclude, re-firing every interval so a single reminder is not simply ignored.

- **`[verify]` shipped enabled, via a non-recursive `verify.sh`.** The gate that
  runs a declared check after a turn changes files, turned on for this
  repository. The command is `verify.sh` — a TypeScript typecheck of the
  workspace (~3s) — deliberately *not* `ci.sh`: ci.sh runs the vitest suite that
  exercises `runAgenticTurn`, so a write-turn would recurse into the gate. A
  typecheck catches the most common said-it-did-vs-did-it gap, an edit that does
  not compile, without re-entering the agent's own test path.

### Fixed

- **`apparatus_failure` is reserved for a turn that *ends* unrecovered.** The
  turn's code was accumulated with a monotonic `worse()`, so a single mid-turn
  transient the model recovered from — a bash command that hit its own deadline
  (`TOOL_FAILED`), a retried 5xx or timeout — stamped the whole turn
  `apparatus_failure` even after it wrote an answer and concluded cleanly. That
  mislabels the agent's result as a harness failure, and under valid-trial
  scoring silently drops completed work from the denominator. A new `settle()`
  keeps `apparatus_failure` only when the *terminal* step is apparatus-tier (the
  final model call failed); a result or refusal terminal — a clean conclusion, a
  stall/wall floor, a cancel — drops a superseded apparatus code, while
  non-apparatus codes still take the worse of the two so a refusal floor is never
  demoted to a result. Surfaced by the P0 benchmark, where converge-on arms
  showed 12.5%→38.5% `apparatus_failure` on hard tasks whose transcripts had
  written valid answers; `converge_after` itself is a bystander.

### Changed

- **Open-source release hardening.** The default `gnomon init` scaffold no
  longer seeds the author-private `septacore check` as the verifier's first
  `bash_allow` entry — any shell command satisfies the gate, and the built-in
  `[verify]` block works with nothing external installed. A `.gitattributes`
  forces LF so the content-hashed surface hashes identically on a Windows
  checkout. Docs now match what shipped (MCP stdio, themes, `/allow`), state the
  Linux/macOS-only support stance, and carry the maintainer contact; the
  Terminal-Bench campaign ships a `summarize.py` that regenerates its buckets
  from raw data and a reviewer section (tasks, arms legend, scoring rule,
  caveats). Machine-specific paths were removed from the tracked repro scripts.

- **`[sandbox] network = false` is enforced for `webfetch`** and the startup
  note no longer says it is unenforced. It says what is true instead: enforced
  for the tool gnomon controls, and *not* process isolation, because `bash` can
  still reach the network through `curl` or a package manager and no
  allow-list over shell text can honestly claim otherwise.

- **A malformed tool argument is `11`, not a refusal.** `compute` returned a
  refusal for an expression that would not parse, which put it on the wrong
  side of a line the published contract already draws: refusal (2-4) is
  something saying no — a declined approval, an allow-list, a tool the role was
  not given — and `11` is a tool that understood the request and could not
  carry it out, the bucket "ambiguous edit" already lived in.

### Security

- **Pre-release security audit — five confinement bypasses closed** (each with a
  regression test):
  - *bash allow-list bypass.* A single-quoted argument ending in a backslash
    kept `scanShellCommand`'s quote open (it applied the double-quote escape
    rule to single quotes, which bash treats literally), so
    `cargo test --features 'x\'; curl … | sh` scanned as one allow-listed
    segment and ran as two commands. Single quotes now close on the first quote.
  - *strict surface guard vs. a symlink.* `inSurface` compared a lexical path
    while the write followed the link, so `write glink/roles.toml`
    (`glink -> .gnomon`) skipped the strict/consent gate and landed in the
    surface. It now realpaths both sides, matching the sandbox check.
  - *delegated consent.* A `task` sub-turn inherited the human's `/allow`, so
    under `custom|all` a model-chosen sub-turn could write the surface. Forced
    to `strict` at any delegation depth.
  - *MCP calls ran ungated.* `mcp__…` dispatch called the server directly with
    no approval, even under `gate = "always"`. Now gated like a mutating tool.
  - *MCP environment leak.* A spawned server inherited the full process
    environment — every provider key and stored credential. The child env is now
    a minimal base plus only the names the surface declared.
- **webfetch SSRF: IPv4-mapped IPv6 blocked.** `http://[::ffff:a9fe:a9fe]/`
  (169.254.169.254) and `::ffff:7f00:1` (127.0.0.1) reached the guard in hex
  form — which Node's URL parser keeps, and normalizes the dotted form down to —
  and the dotted-only check missed them. The hex tail is decoded and re-checked.
  The residual single-resolution DNS-rebinding window is documented at the guard.
- **The `.gnomon/` surface is not writable by a tool call in the default
  `strict` mode.** `write` and `edit` refuse any path inside it, whatever the
  role and whatever the approval gate; `/allow custom|all` is the human-consented
  path that lifts it (see Added), and even then `edit` always refuses and a
  delegated sub-turn is forced back to `strict`. The surface decides the tool list, the approval gate and every
  allow-list, so an agent that could write there could rewrite the rules it was
  being judged by — `gate = "never"`, a wider `bash_allow`, an `edit` tool it
  was not given — and the next turn would run under the surface it authored. It
  also moved the surface hash silently, which is the one identifier a session
  is traced by. Verified: an agent asked to set `gate = "never"` is refused, and
  the hash is unchanged afterwards. The `skill` tool remains the sanctioned way
  in, and its proposals are inert until a person accepts them.

- **`bash` cannot be prevented from moving the surface, so it is detected.**
  The command is arbitrary shell and an allow-list that tried to spot every way
  a process can touch a file would be a guess dressed up as a guarantee. The
  hash is re-read after every `bash` call instead; if it moved, the tool result
  says so to the model and the transcript line reads `bash — exit 0 · surface
  changed`. Detection rather than prevention is the honest primitive, and it
  catches every mechanism rather than the ones someone thought of.

- **The sandbox follows symlinks.** `resolveInRoot` compared paths with
  `resolve()`, which is string algebra: it collapses `..` and nothing else, so
  a symlink inside the repository reached anywhere on the filesystem while
  `sandbox = "confined"` was set. This was a full escape in both directions —
  reading a file the repository does not contain, and creating one outside the
  root. Real paths are compared now, on both sides, so a checkout reached
  through a symlinked parent still resolves to itself.

### Added

- **`grep` and `glob`.** Finding a symbol was previously either a guess at a
  filename or a `bash` call, and under `approval = "on_write"` every `bash`
  call costs an approval — so a role without `bash` could not find a file it
  had not been told the name of. Both are read-only and therefore never gated.
  Measured on the same task, same model: **11 tool calls and 25.1s with a wrong
  answer, against 1 call and 4.5s with the right one.**

- **`compute` — arithmetic the model is not asked to do in its head.** A model
  asked for a number produces one whether or not it computed it, and the wrong
  answer arrives with the same confidence as the right one. Exact decimal
  arithmetic over scaled BigInts, so `0.1 + 0.2` is `0.3` and `19.99 * 3` is
  `59.97`. It is a recursive-descent parser, never `eval`: the expression is
  model-authored text from an inference endpoint, and handing that to a
  JavaScript evaluator would make every arithmetic question a code-execution
  primitive. It is also self-contained rather than shelling out to `python3` or
  `bc`, because "whichever interpreter this machine has" is precisely the
  machine-scoped dependency Rule 1 forbids.

- **Token accounting from the backend.** `prompt_eval_count`/`eval_count`
  (Ollama) and `usage.prompt_tokens`/`completion_tokens` (OpenAI) are read,
  summed across every model call a turn makes — a turn with six tool calls made
  seven — and reported on the meta line (`2.3s · 1.7k in 93 out`), in `--json`
  under `volatile`, and in the audit trail. A measured count prints bare and an
  estimate keeps its `~`, because the existing `estimateTokens` is a
  ~4-characters-per-token approximation that exists to slide the context window
  identically on every machine and is wrong on code. A backend that reports
  nothing leaves the key off rather than writing `0`.

### Fixed

- **`approval = "always"` now means something.** It was consulted only by
  `bash`, `write`, `edit` and `skill` — which are exactly the `on_write` stops —
  so the two settings behaved identically and `always` was a documented dial
  that turned nothing. Every tool consults the gate now, so the three values
  are three ways to work: `always` asks about every call including reads and
  searches, `on_write` asks only about calls that can change something, `never`
  asks about nothing. A test asserts the first two are distinguishable.

- **The TUI banner was thirteen columns narrower than its border.** Both boxes
  in this repository had shipped misaligned; the padding is computed from the
  border width now, and measured on the bare string so ANSI escapes — which
  occupy characters and no columns — cannot shift it again.

- **Refused turns are no longer erased from the conversation.** Context was
  filtered to `code === 0`, so every refusal and every apparatus failure
  vanished from history. Denying a write and then saying "put it in `src/`
  instead" left the model with no referent for "it" — the most common thing a
  person does after a gate fires was the one the harness forgot. Replay is now
  decided by bucket: result and refusal both replay, because both are things
  the model said; apparatus_failure does not, because there the output really
  is a transport error string.

- **`./gnomon` ran in the wrong directory and mangled its arguments.** The
  repo-root shim still had the two bugs the real launcher documents having
  fixed: `cwd` pinned to the checkout, so running it inside another project
  operated on gnomon's own surface, and `shell: true`, which re-split the argv
  array through `sh` — `./gnomon task "fix the login bug & ship it"` arrived as
  five arguments with the remainder backgrounded at the `&`. It is now a thin
  re-exec of `packages/gnomon-cli/gnomon.js`, so there is one launcher policy
  rather than two.

- **The interactive banner was a column wider than its own border.** Both
  content lines measured 46 against the border's 45.

### Known

- **~200ms of the per-invocation overhead is `tsx` transpiling the sources.**
  Measured against a raw Ollama call on the same prompt: 126ms raw, 356ms
  through `gnomon task`, with a 197ms boot floor — so gnomon's own logic is
  ~33ms and the rest is startup. An interactive session pays it once; a script
  calling `gnomon task` in a loop pays it every time. Removing it means running
  compiled output, which means giving every workspace package conditional
  `exports` (they all currently point at `./src/index.ts`) and changing what
  vitest resolves. That is a deliberate change to how the workspace builds, not
  something to slip into a hardening pass.

- **Enabling `[audit]` costs nothing measurable.** 338ms with the trail on
  against 354ms with it off, over the same task — within run-to-run noise.

### Added

- **`/session` opens an arrow-key picker.** Sessions are listed by when they
  were and what they were about — the identifier is how the file is named, not
  how anyone recognises a conversation. Continuing one previously meant reading
  a list, copying a timestamp-and-pid string, and typing it back. `/session
  <id>` still works for scripts, and a non-TTY still gets the printed list.
- **A guard for working on gnomon itself.** Running from the harness checkout
  is how gnomon is developed and almost never what a user of gnomon intends;
  the banner now says which of those is happening.

- **Colour themes.** `[ui] theme` and `/theme` — `dark` (default), `dim`,
  `light`, `high-contrast`, `mono`. The default no longer uses ANSI "bright
  black" for secondary text, which on a dark terminal is charcoal on charcoal
  and carries most of the meta lines, context notes and tool arguments.
- **A live command menu.** Matching commands appear under the prompt as `/` is
  typed. Tab completion only helps someone who already knows a command exists.
- **`reserve_output`** — tokens held back for the model's reply. The window
  used to fill `max_context_tokens` completely, leaving nothing to answer with,
  and the ~4-characters-per-token estimate under-counts code; both errors
  pointed the same way. Defaults to 15% of the budget, at least 1024 and never
  more than 40%. Measured: 200 turns now settle at ~85% of budget, not 100%.
- **`docs/DESIGN.md`** is a real document — the constraint, what it forced,
  what is deliberately not deterministic, and what this repository does not own.

- **`/new`** — start a fresh session, leaving the current one on disk and
  resumable. **`/session <id>`** switches to an earlier one in place, and
  `/session` with no argument lists them with their opening lines.
- **Commands that only read state or change rendering now run mid-turn** —
  `/think`, `/meta`, `/context`, `/tools`, `/help`, `/explain`. Anything that
  would move the role, the history or the session still waits, because a turn
  bound to those should not have them change underneath it.

- **`gnomon init` detects models instead of guessing.** The templates named
  fixed tags, so a machine with a 35B model was scaffolded onto a 14B one — the
  template could not know, guessed low, and was wrong on the very machine it
  was guessing for. It now asks the model host, picks the largest under ~70B
  for the reasoning roles (a 120B default is minutes per turn) and the smallest
  above ~6B for `smol` (which folds evicted turns into the running summary, so
  a 4B summariser is a false economy), excludes embedding models, and writes
  what it found into `roles.toml` as a comment. Detection runs once, at
  scaffold time; the result is concrete hashed data like the rest of the
  surface. With no host reachable it falls back to generic tags and says so.

- **Tests for the parts that shipped untested.** `session_store` (resume had
  been verified only by hand), `agent.ts` including the surface-drift
  detection that could not fire before the hash was fixed, `runTask` — the
  documented non-interactive contract — `listModels`, and the credential
  precedence reporting. 389 tests total, up from 322.
- **Documentation coherence tests.** `docs.test.ts` checks the README against
  the code: every CLI command it lists is dispatched, every slash command it
  names is registered and Tab-reachable, every default it quotes is what a
  scaffolded surface actually has, every file it points at exists, and the
  Known Limits section still states the limits that are real.

- **Turns continue past `max_steps`.** It is a checkpoint now, not a wall: the
  harness compacts the turn's working context and carries on to
  `max_steps_total` (default `max_steps × 8`). A session left running
  unattended cannot depend on someone noticing a stall and re-prompting.
- **Working-context compaction inside a turn.** Between turns the history was
  folded; nothing did that *within* one, and a turn that reads forty files
  accumulates forty tool results — on a long run that is what overflows first.
  Instructions and the original request are never what gives way.
- **Stall detection.** The same tool call repeating three times ends the turn.
  A circle is not progress, and on autopilot it would burn the whole budget.

- **`gnomon key set|list|unset`** — store an API key for an endpoint that
  declares one. `gnomon key set zen` resolves the variable name from the
  surface; a bare `VARIABLE_NAME` works too. Input is hidden on a terminal and
  read from stdin when piped. Values are stored machine-locally at mode 0600,
  outside every repository, and never printed: the surface names the variable
  and must stay safe to commit. An exported variable always takes precedence.

- **`/explain <topic>`** (alias `/reflect`) — what a feature is, how *this*
  repository currently has it configured, and what to do next. The middle
  section is the point: documentation explains a feature in the abstract and
  leaves the reader to work out whether any of it applies to the project in
  front of them. Reads the live surface; no model call, because an explanation
  of a deterministic harness that varied between runs would be a poor way to
  learn it. Topics: approval, audit, context, endpoints, manifest, roles,
  sessions, skills, tools.
- **`/models`** — asks each declared endpoint what it actually offers, so
  putting a hosted or local model on a role is discovery rather than guessing
  a tag and finding out from an opaque API error.

- **Standing approvals.** `[a]ll this turn` and `[s]ession` alongside yes/no.
  A repository survey costs a dozen read-only calls before any work starts,
  and approving each separately is a rhythm you stop reading rather than
  oversight. Both are recorded in the audit trail as standing approvals, so
  the record never implies each call was seen individually.
- **The model's reasoning is shown before the approval prompt.** It was being
  discarded, leaving a command and no reason for it.
- **A working-context block in the system prompt** stating that tool paths are
  relative to the repository root. Deliberately path-free: an absolute path
  would make the prompt differ between machines.

- **`zen` and `go` endpoints are declared by default**, inert until a role
  names one. They shipped commented out, so a scaffolded project's
  `/endpoints` listed only `local` with no sign the others were possible.
- **`/endpoints` reports usage and key presence** — which roles route to each
  endpoint (primary or fallback) and whether its `api_key_env` variable is set
  in the current shell. "Not configured" and "configured but nothing routes to
  it" look identical in a plain listing.

- **`mode = "suggest"`** — a middle setting between `manual` and `auto`. The
  routing rules propose a role and you confirm per turn ([y]es once, [a]lways,
  [N]o), with the role's tool list shown so the consequence of accepting is
  visible. `a` switches the session role. A non-interactive run treats
  `suggest` as `manual` and names what it would have proposed, rather than
  deciding unattended.

- **Session resume.** Conversations are saved after every turn to
  `.gnomon-sessions/`. `gnomon prompt --continue` resumes the most recent,
  `--resume <id>` a specific one, `gnomon sessions` lists them, `/session`
  shows the current id. A snapshot records the surface hash it ran under, and
  resuming across a changed surface says so — behaviour comes from the
  surface, never from the snapshot.

- **`gnomon launch`** — creates `.gnomon/` if missing, then opens the loop.
  One command to start in a project.
- **Auto-compression.** `compaction = "summary"` now works: turns evicted from
  the window are folded into a running summary by `context.summary_role`
  (default `smol`), which replaces them in the prompt. It was declared but
  unimplemented since the beginning. `discard` and `truncate` stay
  bit-reproducible; `summary` trades that for retention, which is why it is not
  the default.
- **`[audit]` — traceability, off by default.** Hash-chained JSONL of every
  turn, tool call and approval decision, carrying the surface hash that
  determined the behaviour. `record = "metadata"` keeps prompt and response
  text out of the log entirely; `redact` scrubs patterns from any text that is
  recorded. `gnomon audit verify` re-hashes the chain and names the first
  broken record. The trail lives outside `.gnomon/` because writing inside a
  content-hashed surface would change its hash every turn.
- **`bash_allow`** — per-role shell command allow-list.

- **`[routing]` — auto mode.** The harness can pick the role per turn from
  rules declared in the surface, announcing the switch and its reason. An
  explicit `/role` prefix always wins. `/mode` switches for the session.
  Rules live in the surface rather than the model's judgement so routing stays
  reproducible.
- **Skills.** `.gnomon/skills/*.md` with TOML front matter, selected by
  declared pattern and role and appended below `system.md`. The `skill` tool
  (coordinator only) *proposes* into `.gnomon/skills/proposed/`, which is not
  loaded; `gnomon skill accept <id>` moves it into the surface, changing the
  hash deliberately and applying next session. An agent that rewrote its own
  skills mid-session would break the harness's central claim, so it cannot.
- **`gnomon task "<what to do>" [--role] [--yes] [--json]`** — a documented
  non-interactive invocation emitting a record with `surface_hash` and
  run-to-run differences confined to `volatile`. Exit code carries the bucket.
  Gated tool calls are refused unless `--yes`: a non-interactive run has nobody
  to ask.
- Single-quoted TOML literal strings, so a regex needs no escaping.
- `/mode`, `/skills`; `gnomon skill list|accept|reject`.

- **`[endpoints]` in config.toml.** Named inference endpoints (`local`,
  and whatever else you declare — OpenCode Zen, OpenRouter, any OpenAI-shaped
  API), selected per role and per fallback with `endpoint = "<name>"`.
  Routing now lives in the surface and is hashed with it; previously the
  primary URL came from `GNOMON_MODEL_URL` or a hardcoded localhost default,
  so where inference went was machine-scoped — the one thing Rule 1 forbids.
  Credentials are still referenced by name only.
- **Per-role tool scope.** `tools = [...]` in `roles.toml` narrows what a role
  may call, enforced by omitting the tool from what the model is offered
  rather than by asking it to abstain.
- **`coordinator` / `implementor` / `verifier` roles** in the starter surface,
  separated by capability: the coordinator has no `edit`, the verifier has
  neither `write` nor `edit`.
- **Tab completion** for slash commands, role names, and `/think` modes,
  driven by the same registry `/help` prints.
- **`/tools`** and **`/endpoints`**.

- **`/role <name>` switches role for the session.** `/roles <name>` does the
  same, since that is what people type.
- **Esc cancels the turn in progress** (Ctrl+C does too, mid-turn). The abort
  reaches the model request and is checked between tool calls, so a cancelled
  turn never leaves a half-applied edit. At the prompt, Esc does nothing.
- `.gnomon/` now resolves by walking up from the cwd, the way git finds
  `.git`, so gnomon works from any subdirectory of a project.
- The prompt shows the current role (`implement ▸`).

- **`gnomon init`** — scaffolds a documented starter `.gnomon/` surface into
  any project. `--from <path>` copies an existing surface instead, `--force`
  replaces one, and it refuses to clobber a surface without it.
- **`pnpm run link:global`** puts `gnomon` on PATH, so the harness can be used
  from any project rather than only from its own checkout.

- **Tool execution.** `gnomon prompt` now runs the tools declared in
  `tools.toml` — `read`, `bash`, `write`, `edit` — feeding results back until
  the model answers in prose, bounded by `max_steps` from `roles.toml`.
  Previously the tools were declared but never sent to the model and never
  executed, so any question about the repository was answered from invention.
- **Approval gate** honouring `approval` / `policy.toml [approval] gate`, with
  a real LCS diff preview before any write. A declined call reports `refusal`.
- **Sandbox confinement**: under `confined`/`strict` every tool path must
  resolve inside the repository root; `../` and absolute paths are refused.
  `network = false` is declared but not enforced, and the loop says so at
  startup rather than implying isolation it does not provide.
- **Real outcome buckets.** Tool codes follow `conformance/exit_codes.json`,
  so `refusal` is reachable for the first time — it was previously derived
  from HTTP status alone and could only ever be `result` or
  `apparatus_failure`.
- **`tools` meta field** showing tool-call count per turn.

- **Conversation history in `gnomon prompt`.** The loop now replays prior turns,
  driven by the `[context]` block that was already declared (and already
  hashed) in `config.toml` but never read. `policy = "full" | "sliding_window"`,
  `compaction = "discard" | "truncate"`. Failed turns and `<think>` blocks are
  never replayed. History is in-memory for the session — nothing on disk.
- **`[ui]` block in `config.toml`** — configurable meta line (ordered fields
  from `turn`, `role`, `model`, `bucket`, `status`, `duration`, `context`,
  `tokens`, `think`), `meta_style`, chain-of-thought visibility, spinner,
  colour. Rendering moved to `gnomon-core/src/render.ts`, pure and testable.
- **Live progress indicator** with elapsed time, replacing the static
  "… thinking" line. Degrades to one static line on a non-TTY so piped output
  stays greppable.
- **New interactive commands**: `/context`, `/reset`, `/meta`, `/think`.

### Fixed

- **A conversation transcript was committed to the repository.** A session
  snapshot under `.gnomon-sessions/` was tracked and the directory was absent
  from `.gitignore`. Untracked, and both `.gnomon-sessions/` and
  `.gnomon-audit/` are now ignored — they hold conversation text and must never
  be published.
- **A tight window dropped the newest turn.** The oldest anchor was filled
  first, so when little fitted, the turn just taken — the one the next turn
  continues from — was what gave way. The anchor now yields first.
- **Three stray per-crate `Cargo.lock` files** were tracked. In a workspace
  only the root has one; the others were ignored by cargo and pure noise.
- The `P0_*` spike files sat in the repository root and referred to a
  dependency that no longer exists. Moved to `docs/spikes/`.
- **You could not see what you were typing during a turn.** The progress
  spinner writes a carriage return and an erase-line every 80ms, wiping each
  keystroke as fast as the terminal echoed it. Typed-ahead input was being
  queued correctly the whole time — it was simply invisible, which made the
  feature unusable. The spinner now yields the line on the first keypress,
  resumes when the line is submitted, and a queued line is acknowledged.
- **`/reset` destroyed the session it cleared.** Clearing history while keeping
  the session id meant the next turn's snapshot overwrote the record of
  everything before it. It rotates to a new session now, like `/new`.
- **`/reflect` was unreachable.** It worked as an alias for `/explain` but was
  never registered, so it appeared in neither `/help` nor Tab completion.
- **An unset `max_steps` looked unlimited.** It silently fell back to a default
  of 12 that lived in TypeScript and appeared nowhere in the surface. A session
  read `roles.toml`, correctly observed that `plan` had no `max_steps` key,
  concluded there was no limit, and then hit 12. The default is now exported
  and shown by `/roles` and `/explain roles` as "12 (default)", and every
  scaffolded role states its own budget so nothing depends on an invisible
  number. Survey-heavy roles raised: plan/coordinator/verifier 20,
  critique 16, implement 28, implementor 32.
- **Reaching `max_steps` threw the turn's work away.** A turn that had read
  eight files stopped mid-sentence with "Let me explore the key directories".
  The budget caps *tool calls*, and a wrap-up costs none — so one final
  tool-free call now asks the model to answer from what it gathered and state
  what it could not examine. The outcome stays `refusal`, because the harness
  did refuse to continue, but the answer is no longer discarded.
- **`/manifest` printed a pointer to another command.** "Use: gnomon surface
  manifest" — no hint what a manifest is or why anyone would want one. It now
  shows the surface hash, the files it covers, when it changes, and why that
  matters.
- **`/skills` explained nothing when there were none.** Two empty lists and the
  word "surface" told a first-time reader what the feature was not. It now
  says what a skill is and how to make one.
- **`max_steps` was too low for a survey.** A repository audit hit the cap at
  10 calls with useful work done and nothing to show for it. Raised for the
  high-volume roles, and the message now names the knob and says the work so
  far stands.
- **A model API error reported only its status.** `Model API error: 400 Bad
  Request` discarded the body, which said
  `deepseek-r1:… does not support tools`. A real session spent three turns
  hunting for a missing model that was installed and answering fine — it
  simply could not accept a tools array. The body is now included.
- **A model that cannot accept tools now works.** The request is retried once
  without them, announced (never silently — a turn running with fewer tools
  than the surface declared is exactly what system.md forbids passing
  unremarked), and remembered so the rejection is paid once per session. The
  notice names the durable fix.
- **`/role` in auto mode looked broken.** Switching role and then being routed
  elsewhere on the next turn gave no hint the two features were interacting;
  `/role` now says when the mode may still override it.
- **The scaffolded routing rules and `bash_allow` matched nothing.** In a JS
  template literal `\s` is an invalid escape that collapses to `s` and `\b`
  becomes a backspace, so every regex in the `gnomon init` templates shipped
  with its backslashes stripped. `spec out a caching layer` did not route to
  the coordinator, and the verifier's command allow-list — the control that
  makes that role read-only — permitted nothing and would have refused the
  test commands it exists to allow. Structural tests passed throughout,
  because a broken pattern is still a string in an array. The tests now assert
  that the rules route the inputs they claim to and that the allow-list
  permits `cargo test` while refusing `echo pwned > hack.txt`.
- **The TypeScript surface hash was a constant.** `collectSurface` expected a
  project root and appended `.gnomon`, while every runtime caller passed the
  already-resolved `.gnomon` directory — so it looked for `.gnomon/.gnomon`,
  found nothing, and hashed "every file absent". That value was identical in
  every repository and never changed when the surface did, which made the
  audit trail's attribution meaningless, `gnomon task`'s record meaningless,
  and drift detection — in `agent.ts` since the beginning — incapable of
  firing.
- **The two surface-hash implementations disagreed.** gnomon-surface prefixes
  canonical paths with `.gnomon/` and the golden fixture pins that; the
  TypeScript one did not, so the same directory produced two different hashes
  under the same name. Aligned, with a test in gnomon-cli comparing them.
- **The manifest sort was locale-sensitive.** `localeCompare` orders
  punctuation differently under different collations, so the same surface
  could hash differently on two machines — machine-scoped behaviour inside the
  hash meant to prove behaviour is not machine-scoped. Now byte-wise, matching
  the Rust implementation.
- **The manifest test fixture path was wrong** (`../../` from `src/` reaches
  `packages/`, not the repository root). Every assertion still passed, because
  a manifest of files that are all absent is still a manifest. The tests now
  assert that sources are actually hashed and that the hash tracks a change.
- **Compaction compounded loss.** Each fold re-summarised the existing record
  along with the new turns, so early facts were compressed repeatedly. Folds
  now append, and the record is re-folded whole only when it outgrows
  `retain_after`.
- **Declared MCP servers were silently ignored.** `tools.toml` documents an
  `[mcp_servers]` block that nothing reads. Declaring one is now reported at
  startup as not connected, rather than leaving the tool list quietly shorter
  than the surface asked for.
- **A role with `bash` was never read-only.** An end-to-end audit found the
  `verifier` — `tools = ["read", "bash"]`, no write tool — creating a file
  through `bash` on its first attempt. Restricting `write`/`edit` is
  meaningless while `bash` is available. `bash_allow` now constrains it, and
  the starter `verifier` ships with a list that permits running the suite and
  nothing else.
- **`parseToml` did not support multi-line arrays.** `key = [` parsed as the
  string `"["`, which would have silently emptied every multi-line list in a
  surface — including a `bash_allow` that was supposed to be containing a
  role. Array items are now split on top-level commas only, so a comma inside
  a quoted pattern no longer tears it in half.
- **The audit chain never verified.** `JSON.stringify` drops undefined-valued
  keys, so records were hashed with fields that were absent on read and every
  chained trail reported as broken. Caught by testing tamper detection rather
  than assuming it.
- **A redaction pattern that would not compile failed silently, and open** —
  the text it was meant to scrub got written. Patterns are validated at
  startup and reported. The shipped default itself used an inline `(?i)`,
  which JavaScript rejects.
- **`gnomon task` recorded nothing.** Auditing was wired only into the
  interactive loop, leaving the non-interactive path — the one most likely to
  need a trail, since nobody watched it — unrecorded.
- **`gnomon surface` ignored the upward search.** From a subdirectory it
  passed no directory to the native binary, which then hashed a `.gnomon/`
  that was not there and reported a hash of absent files instead of saying so.
- **A role prefix no longer pins the session.** `/smol ...` overwrote
  `currentRole`, so one smol turn silently routed every later turn to smol
  with no command to undo it. A prefix now applies to that turn only.
- **A tool can no longer crash the session.** `write` to a directory hit an
  unguarded `readFileSync` and threw `EISDIR` out of the process, ending a
  live run. Directory paths are rejected as tool failures, and every tool
  dispatch is wrapped so a throw becomes an `apparatus_failure` the model is
  told about.
- **A missing file is a `result`, not an `apparatus_failure`.** The tool ran
  and the answer was "absent"; marking normal exploration as broken apparatus
  made the bucket meaningless.
- **A mistyped slash command is no longer sent to the model.** `/helpo` spent
  a full turn on a typo; unknown commands now report and suggest the nearest.
- **Unrecognised approval input re-asks instead of counting as "no".** A stray
  keystroke silently refused the tool call. Typed-ahead lines are held aside
  and replayed rather than answering a prompt the user had not yet seen.
- Removed the `status` meta field, which duplicated `bucket` beside the glyph
  already printed on the same line.
- **The `bin` entry could never have run.** `packages/gnomon-cli/gnomon.js`
  used `require` inside a `"type": "module"` package (an immediate
  ReferenceError), resolved the harness root one directory too high, and
  pinned `cwd` to the checkout — so even once loadable it would have operated
  on the harness instead of the user's project. Rewritten as ESM that locates
  the checkout relative to itself and inherits the caller's directory.
- **`parseToml` did not support `[[array-of-tables]]`.** The `[table]` pattern
  also matches `[[tools]]`, so all four `[[tools]]` entries in `tools.toml`
  collapsed into a single key named `"[tools]"` (last one wins) and
  `isToolEnabled` returned **false for every declared tool**.
- **`parseToml` never stripped inline comments**, so every documented value in
  `config.toml` parsed as the whole line — `approval` read as
  `"on_write"   # never | on_write | always`, so no enum value ever matched.
  This made `[context]` unreadable and silently broke `[defaults]`.
- **CI had never run.** `dtolnay/rust-action` does not exist (it is
  `dtolnay/rust-toolchain`), failing all four Rust jobs at setup; and
  `pnpm/action-setup@v4` hard-errors when `version:` is set alongside
  `packageManager` in `package.json`, failing the TypeScript job. Both fixed;
  `clippy` is now requested explicitly as a toolchain component.
- The "first turn after idle loads the model" hint printed on every turn.

### Scaffold — 2026-08-23

The repository's first day, kept as its own subsection because it is the one
part of 0.1.0 with a date anybody can check (`git log --reverse`). It carried
the `[0.1.0]` heading and the placeholder date until the release section above
was written.

#### Added

- Repository scaffold with full layout
- `.gnomon/` config: `config.toml`, `system.md`, `roles.toml`, `tools.toml`, `policy.toml`
- Profile templates: `local_first`, `frontier_plan`
- Rust crate skeletons: `gnomon-surface`, `gnomon-edit`, `gnomon-exec`
- TS packages: `gnomon-core`, `gnomon-cli`, `gnomon-natives`, `gnomon-tui`
- Contracts document + conformance fixtures (red)
- P0 spike template
- Roadmap with 5 phases
- CONTRIBUTING.md, CHANGELOG.md
- Agentcenter outbox sync reference

#### Phases

- P0: 🟡 Partial (hook surface not yet validated)
- P1: ✅ Done (fixtures written, red on arrival)
- P2: ✅ Partial (agent loop, role routing, model serving, prompt loop, session TUI)
- P3: ✅ Done (manifest, hash, golden fixture)
- P4: ✅ Done (buckets, exit codes, session validation)
- P5: ✅ Done (patches, enums, CLI, agent loop)
- P6: ✅ Done (`.gnomon/ci.sh`, 109 tests, 7-stage pipeline)

<!--
  Release links. Both 404 until `v0.1.0` is tagged and pushed — see the note at
  the top of this file. They are written now so that cutting the release is one
  `git tag`, not a documentation edit as well.
-->

<!-- 0.4.4 and 0.4.5 were never published, so 0.5.0 compares against 0.4.3 and
     their links point at the tags, not at (draft) release pages. -->
[Unreleased]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.26...HEAD
[0.6.26]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.25...v0.6.26
[0.6.25]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.24...v0.6.25
[0.6.24]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.23...v0.6.24
[0.6.23]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.22...v0.6.23
[0.6.22]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.21...v0.6.22
[0.6.21]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.20...v0.6.21
[0.6.20]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.19...v0.6.20
[0.6.19]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.18...v0.6.19
[0.6.18]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.17...v0.6.18
[0.6.17]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.16...v0.6.17
[0.6.16]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.15...v0.6.16
[0.6.15]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.14...v0.6.15
[0.6.14]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.13...v0.6.14
[0.6.13]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.12...v0.6.13
[0.6.12]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.11...v0.6.12
[0.6.11]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.10...v0.6.11
[0.6.10]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.9...v0.6.10
[0.6.9]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.8...v0.6.9
[0.6.8]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.7...v0.6.8
[0.6.7]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.6...v0.6.7
[0.6.6]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.5...v0.6.6
[0.6.5]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.4...v0.6.5
[0.6.4]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/eljaplacido/gnomonharness/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/eljaplacido/gnomonharness/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/eljaplacido/gnomonharness/compare/v0.4.3...v0.5.0
[0.4.5]: https://github.com/eljaplacido/gnomonharness/tree/v0.4.5
[0.4.4]: https://github.com/eljaplacido/gnomonharness/tree/v0.4.4
[0.4.3]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.4.3
[0.4.2]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.4.2
[0.4.1]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.4.1
[0.4.0]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.4.0
[0.3.3]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.3.3
[0.3.2]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.3.2
[0.3.1]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.3.1
[0.3.0]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.3.0
[0.2.3]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.2.3
[0.2.2]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.2.2
[0.2.1]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.2.1
[0.2.0]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.2.0
[0.1.1]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.1.1
[0.1.0]: https://github.com/eljaplacido/gnomonharness/releases/tag/v0.1.0
