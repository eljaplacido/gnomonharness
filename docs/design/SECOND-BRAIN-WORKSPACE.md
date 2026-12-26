# Second Brain & Repo Workspace (`--preset workspace`)

**Status:** Draft RFC (`2026-12-26`)
**Scope:** Open Core (MIT, single-repo) vs. Enterprise / Meridian (multi-repo / fleet)
**Constitution check:** Preserves all Six Rules — zero hidden machine state (Rule 1), committed content-hashed `.gnomon/` surface, zero third-party runtime dependencies, and explicit role/tool boundaries.

---

## 1. Core Thesis: "RAG Is a Library; Work Is a Desk"

Heavy RAG, vector-DB, and knowledge-graph memory systems routinely fail on active personal and team workflows for three reasons:
1. **Maintenance stops** — pipelines decay as folder layouts and priorities shift weekly.
2. **Stale knowledge poisons outputs** — old notes get retrieved with the same authority as current decisions.
3. **Model/vendor lock-in** — new models obsolete brittle prompt/embedding glue every few months.

Instead of a hidden database, Gnomon treats the **Git repository itself as the Second Brain** — plain Markdown compatible with **Obsidian**, humans, and any AI agent — built on two rules:

1. **Tight boundaries** — enforce what each role can read, write, and execute inside `.gnomon/policy.toml` and `.gnomon/roles.toml` (hard capability containment, never polite prompt requests).
2. **One folder per job** — keep instructions, templates, background, active work, finished outputs, and archive as plain text in Git. **Swap the worker, the folder stays the same:** you can open the same vault in Gnomon, Claude Code, Gemini, Cursor, or Hermes, and run **cloud-polish → local-run at `$0`** (strong cloud model refines instructions/templates once; local model on GX10 / RTX 5090 / laptop runs recurring jobs for free).

Over-constraining frontier models with rigid step-by-step determinism makes them worse. Gnomon's job here is **transparency, SHA-256 auditability, and hard touch/don't-touch boundaries** while leaving synthesis and judgment flexible.

---

## 2. Proposed `--preset workspace` Layout

Scaffolding with `gnomon init --preset workspace` creates a clean, Obsidian-ready layout with zero proprietary formats:

```text
<vault-repo>/
├── .gnomon/
│   ├── config.toml          # endpoints, audit = "full" (or "metadata"), context rules
│   ├── policy.toml          # sandbox, approval, governance (secret_path, ci_path)
│   └── roles.toml           # synthesizer, worker, archivist (hard write_allow bounds)
├── inbox/                   # untrusted raw drops (web clips, transcripts, dumps)
├── wiki/                    # evergreen synthesized Markdown ([[wikilinks]], frontmatter)
│   └── index.md             # human + agent entry point
└── jobs/
    └── <job-name>/
        ├── instructions.md  # job contract (polished by cloud, executed by local)
        ├── templates/       # reusable output shapes
        ├── background/      # curated context for this job (not stale global RAG)
        ├── wip/             # active drafts written by `worker`
        ├── done/            # verified outputs promoted by `archivist`
        └── archive/         # retired runs kept in git history
```

Every note in `wiki/` uses minimal, human-editable YAML frontmatter:

```yaml
---
title: "Example Topic"
updated: 2026-12-26
source: inbox/2026-12-26-note.md
status: evergreen # draft | evergreen | stale
---
```

---

## 3. Enforced Role Separation (`.gnomon/roles.toml`)

Boundaries are enforced in tooling before execution — even if an untrusted clip in `inbox/` contains an indirect prompt injection:

| Role | Reads | `write_allow` | `bash` | Network | Purpose & Security Guarantee |
|---|---|---|---|---|---|
| **`synthesizer`** | `inbox/**`, `wiki/**`, `jobs/**` | `["wiki/**", "jobs/*/background/**"]` | **None** | **None** | Digests raw `inbox/` drops into linked `wiki/` notes & job background. Structurally immune to prompt-injection exfiltration or command execution. |
| **`worker`** | `wiki/**`, `jobs/**` | `["jobs/*/wip/**"]` | Optional (role/job scoped) | Default off | Executes a specific job folder. Supports cloud `plan` polishing `instructions.md` + local `implement` executing the job at `$0`. |
| **`archivist`** | `inbox/**`, `wiki/**`, `jobs/**` | `["jobs/*/done/**", "jobs/*/archive/**", "wiki/index.md"]` | Verify-only (`allow` list) | **None** | Checks frontmatter, broken `[[wikilinks]]`, and staleness dates; promotes `wip/ → done/ → archive/` only when checks pass. |

*(Optional: pair with `[roles.worker.escalate]` using `carry = "handover"` so a small local model handles routine jobs at `$0` and escalates only on `no_change`, `verify_failed`, or `stuck`.)*

---

## 4. Cross-Harness Governance & Audit Provenance

- **Works with any harness:** Opening the same vault in Claude Code, Cursor, OpenCode, Codex, Qwen Code, or Copilot enforces the exact same `.gnomon/policy.toml` boundaries through `gnomon guard --from <harness>`.
- **Full traceability:** `.gnomon-audit/*.jsonl` records *which* agent, model, role, and `surface_hash` created or modified *which* `wiki/` note or `jobs/*/done/` deliverable, with tamper-evident SHA-256 chain verification (`gnomon audit verify`).
- **Compounding workflow reuse:** Recurring `jobs/` successes can be distilled into reusable templates or `.gnomon/skills/` entries via `gnomon improve`, subject to human review (since editing `.gnomon/` moves the surface hash).

---

## 5. Open Core (MIT) vs. Enterprise / Meridian

Open Core stays genuinely complete for individuals and open-source teams — never artificially crippled. Enterprise / Meridian adds multi-user, multi-repo, and regulated-fleet controls:

| Dimension | **Gnomon Open Core (MIT, single-repo)** | **Enterprise / Meridian (Commercial Layer)** |
|---|---|---|
| **Storage & Format** | Plain Markdown folders in Git (Obsidian-compatible), committed `.gnomon/` | Multi-repo / org-wide federated vaults, signed knowledge packs, cross-team search index |
| **Boundaries & Security** | Local `write_allow`, role separation, OS/Docker sandbox, `gnomon audit verify` | RBAC / SSO / SCIM, org policy inheritance, central SIEM / OTLP audit ingestion (`#271`), DLP & taint approvals |
| **Execution & Models** | Single-user local (`Ollama` / `llama.cpp` / `Augur`) + cloud-polish → local-run | Shared multi-tenant Augur / vLLM clusters, `ETP v1` fleet routing, cost-center chargeback, data residency guarantees |
| **Knowledge Lifecycle** | Personal `inbox → wiki → jobs/archive`, CLI + local Dashboard | Team sign-off workflows for org-wide wiki/skill promotion, staleness SLAs, EU AI Act / ISO / SOC 2 evidence packs |
| **Multi-Harness Governance** | Per-repo `gnomon guard` hooks | Fleet-wide managed hook rollout & compliance posture dashboard across developer machines |

---

## 6. Phased Rollout & Exit Gates

### Phase 1 — Open Core `--preset workspace` Scaffold
- Add `workspace` preset to `gnomon init --preset workspace` scaffolding `inbox/`, `wiki/index.md`, `jobs/_example/`, and the `synthesizer` / `worker` / `archivist` roles in `roles.toml`.
- Add deterministic link/frontmatter hygiene check (reusing `[[wikilink]]` parsing from `skill_drift.ts`) verifying no broken `[[wikilinks]]`, valid `status`/`updated` frontmatter, and zero secrets in `wiki/`.
- **Exit gate:** Unit tests + live prompt-injection negative control confirming an injected command inside `inbox/` cannot execute `bash`, reach the network, or write outside `wiki/` under `synthesizer`.

### Phase 2 — Deterministic Session Taint for Untrusted Reads
- Track a zero-ML boolean session-taint flag whenever a turn reads from declared untrusted paths (e.g. `inbox/**`, external web fetch, or remote MCP output).
- When tainted, step up `[approval]` on sensitive sinks (`bash`, network, writes outside narrowed `write_allow`), breaking the "untrusted input + secrets + exfil/mutation" trifecta without brittle text classifiers.
- **Exit gate:** Deterministic taint test suite proving untrusted `inbox/` read forces escalation on sensitive sinks while clean `wiki/`-only turns run uninterrupted.

### Phase 3 — Enterprise / Meridian Federation & Audit Sync
- Wire `#271` (`gnomon audit export --since <session>:<seq> --format jsonl|otlp`) into Meridian's central ledger, add signed org-level knowledge pack promotion, and connect fleet-wide `gnomon guard` telemetry.
- **Exit gate:** Byte-identical range exports, tamper halt at modified sequence number, and OTLP export verified free of prompt text.

---

## 7. Explicit Non-Goals (Open Core)

- No mandatory vector database, embedding service, or proprietary note format.
- No hidden machine-local state holding knowledge outside Git.
- No LLM-based prompt-injection classifier inside the deterministic boundary layer.
- No automatic unreviewed mutation of `.gnomon/` or `wiki/` governance rules.
