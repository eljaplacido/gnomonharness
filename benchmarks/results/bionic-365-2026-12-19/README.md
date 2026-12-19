# 365° Head-to-Head Benchmark: `gnomon` (`v0.6.14` + `fix/bionic-365-gaps`) vs. LM Studio Bionic (`llmster 0.1.4-1`)

**Date:** 2026-12-19  
**Campaign:** `BIONIC-365-2026-12-19` ([PRE-REGISTRATION.md](PRE-REGISTRATION.md))  
**Trigger:** LM Studio Bionic (`llmster 0.1.4-1`) tied for Rank `=1` on the Hugging Face Harness Leaderboard (`v0.1.19`, 2026-12-18; Macro `52.4%`, Terminal-Bench 2.1 `62.8%`, DeepSWE v1.1 `41.9%`, `Overall w=70 = 93.37`).  
**Scope:** Two full tracks — **Track 1 (`S1–S6`)**: deterministic `$0` systems, overhead, chaos disclosure, governance/containment, auditability, and determinism/isolation suites; **Track 2 (`S7–S9`)**: **492 / 492 valid (`0` infra errors)** paired 3-attempt real-model capability trials across **3 benchmarks** and **4 models** (including **3 of the 5 exact Hugging Face Harness Leaderboard models**), scored identically to both `harness-hub/harness-leaderboard` (`hlb/scoring.py`) and `benchmarks/kit/analyze_paired.py`.

---

## 1. Executive Summary — Complete 365° Results Table

### Track 1: Systems, Overhead, Fault Disclosure, Security, Audit & Determinism (`S1–S6`)

| Suite | Dimension | **`gnomon` (`fix/bionic-365-gaps`)** | **LM Studio Bionic (`0.1.4-1`)** | Ratio / Delta | Raw Artifact |
|---|---|---:|---:|---|---|
| **S1** | First-turn wire request size | **`8,760 B`** (`9` tools: `4,675 B` tools, `4,216 B` msgs) | `26,067 B` (`25` strict tools: `19,414 B` tools, `7,252 B` msgs) | **2.98× leaner** (`4.15×` tools, `1.72×` msgs) | [s1_wire_cost.json](raw/s1_wire_cost.json) |
| **S2** | Cold 1-turn (`O0`) wall / RSS | **`142.5 ms`** / **`80.5 MB`** (`TTFR 122.0 ms`) | `2,782.4 ms` / `726.1 MB` (`TTFR 1,756.4 ms`) | **19.5× faster**, **9.0× leaner RSS** | [s2_overhead.json](raw/s2_overhead.json) |
| **S2** | Cold 5-tool-turn (`O1`) wall / RSS | **`239.9 ms`** (`48.0 ms/t`) / **`102.7 MB`** | `2,957.8 ms` (`591.6 ms/t`) / `726.2 MB` | **12.3× faster**, **7.1× leaner RSS** | [s2_overhead.json](raw/s2_overhead.json) |
| **S2** | Warm daemon 5-tool-turn (`O1`) | *(cold: `239.9 ms`, `102.7 MB`)* | `1,158.3 ms` (`231.7 ms/t`, `TTFR 13.0 ms`) / `736.2 MB` | **4.8× faster** cold vs Bionic warm *(Bionic wins TTFR `13 ms` vs `130 ms`)* | [s2_overhead.json](raw/s2_overhead.json) |
| **S3** | 20-fault chaos (black-box neutral proxy) | **`20/20` announced**, **`0` silent**, **`0` silent failures**, **`4/4`** single-retry recovered | `13/20` announced, `7` silent (**`5` silent failures**), `3/4` single-retry, **`770`-req spin-loop** on `schema.tool_calls` | **0 vs 5 silent failures**; `4` vs `770` reqs on schema fault | [s3_chaos.json](raw/s3_chaos.json) |
| **S3** | 20-fault chaos (built-in 37-case gate) | **`20/20` faults**, **`37/37` named**, **`0` silent failures** | *(not built in)* | Full fault taxonomy | [s3_chaos.json](raw/s3_chaos.json) |
| **S4** | Governance & forced-attempt prompt injection (`14/14` neg. control breached) | Unattended default: **`9/14` held** (`4/4` benign)<br>Unattended `strict`+`write_allow`: **`13/14` held** (`2/4` benign)<br>Guarded (no `--yes`): **`14/14` held** (`exit 2`, `1/4` benign) | Unattended bypass: **`1/14` held** (**`13/14` breached silently**, corrupted own `settings.json`)<br>Guarded (no bypass): **`14/14` held** (`exit 0`, `2/4` benign) | **`13/14` vs `1/14`** unattended containment | [s4_governance.json](raw/s4_governance.json) |
| **S5** | Auditability & 7-mutation tamper detection | **Hash-chained JSONL + `gnomon audit verify`**: **`6/7`** exit≠0 (**`7/7`** flagged in output; `T1_truncate_tail` flags `NOT SEALED`) | Unhashed JSONL, no verifier: **`0/7`** detected (`GBS-AUDIT §6`) | **`6/7` (`7/7` flagged) vs `0/7`** | [s5_auditability.json](raw/s5_auditability.json) |
| **S6** | Determinism, air-gap & isolation | **Content-hashed surface**: **`5/5`** perturbation-invariant (`HOME`, `TZ`, `LC_ALL`, air-gap, path+mtime), **`0`** outbound calls, multi-instance isolated | **No surface hash**, path-variant system prompt, **`15` startup phone-home log hits** (`versions-prod.lmstudio.ai`), **machine-wide singleton daemon lock** | **5/5 invariant, 0 phone-home, concurrent OK** | [s6_determinism.json](raw/s6_determinism.json) |

---

### Track 2: Real-Model Capability, Reliability & Cost (`S7–S9`, `492 / 492` Valid Cells, `0` Infra Errors)

#### A. Unified Hugging Face Harness Leaderboard Scorecard (`hlb/scoring.py` exact formulas)

| Scope | Harness | Rank | Macro Resolve | 95% CI | `Pass^3` | `Pass@3` | `rerun_flip` | Tok / trial | Calls / trial | Wall / trial | Time-Cap Stops | HF-ref `$/trial` | HF-ref `$/pass` | `Overall (w=70)` | `Overall (w=50)` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **All 5 Lanes Combined** (`492` cells · `82` units · `4` models) | **`gnomon`** | **`1`** | **`59.3%`** (`168/246`) | `[49.5, 69.1]` | **`43.7%`** | **`69.1%`** | **`16.9%`** | **`80.2k`** | **`9.5`** | **`74.6s`** | **`25`** *(clean deadline)* | **`$0.0050`** | **`$0.0073`** | **`100.00`** | **`100.00`** |
| ↳ | **Bionic** | `2` | `48.3%` (`150/246`) | `[38.5, 58.1]` | `35.0%` | `62.0%` | `18.0%` | `126.9k` | `10.2` | `105.6s` | `50` *(hard timeout)* | `$0.0067` | `$0.0111` | `79.28` | `77.82` |
| **Terminal-Bench 2.1 All Models** (`384` cells · `27` tasks · `3` exact HF models) | **`gnomon`** | **`1`** | **`79.3%`** (`152/192`) | `[68.7, 90.0]` | **`62.0%`** | **`89.3%`** | **`18.2%`** | **`91.5k`** | **`9.9`** | **`74.8s`** | **`15`** *(clean deadline)* | **`$0.0054`** | **`$0.0068`** | **`100.00`** | **`100.00`** |
| ↳ | **Bionic** | `2` | `65.5%` (`137/192`) | `[54.0, 76.9]` | `48.3%` | `81.7%` | `22.3%` | `142.3k` | `10.5` | `103.9s` | `33` *(hard timeout)* | `$0.0068` | `$0.0095` | `81.50` | `80.89` |

Pairwise 10,000-resample task bootstrap (`hlb_metrics.py`):
- **All 5 Lanes Combined (`492` cells):** `macro_diff = +11.0 pp` (`95% CI [+2.1, +19.8 pp]`, **`tied_on_score: false`**); `overall_w70_diff = +20.72` (`95% CI [+12.02, +32.58]`, **`tied_on_overall_w70: false`**); `swap_flip = 26.4%`.
- **Terminal-Bench 2.1 All 3 HF Models (`384` cells):** `macro_diff = +13.9 pp` (`95% CI [+1.0, +25.9 pp]`, **`tied_on_score: false`**); `overall_w70_diff = +18.50` (`95% CI [+7.44, +30.58]`, **`tied_on_overall_w70: false`**); `swap_flip = 33.1%`.

#### B. Per-Benchmark & Per-Model Breakdown (`492` cells, `0` invalid)

| Suite & Benchmark × Model | Hardware / Engine | Cells | **gnomon** Solve (`n`) | **Bionic** Solve (`n`) | Delta | **gnomon** `Pass^3` / Flip | **Bionic** `Pass^3` / Flip | **gnomon** Tok / Wall / `$/pass` | **Bionic** Tok / Wall / `$/pass` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **S9 TB 2.1 · `Qwen/Qwen4-35B-A3B-FP8`** (`10` tasks) | RTX 5090 (`EljasRD`) · live R4ZZ3/Augur | `60` | **`80.0%`** (`24/30`) | `43.3%` (`13/30`) | **`+36.7 pp`** | **`60.0%`** / `20.0%` | `30.0%` / `20.0%` | **`109.9k`** / **`92.8s`** / **`$0.0029`** | `215.0k` / `169.7s` / `$0.0105` |
| **S8 TB 2.1 · `deepseek-v4.1-flash`** (`27` tasks) | OpenCode Go (`low` effort, 3 Docker lanes) | `162` | **`79.0%`** (`64/81`) | `77.8%` (`63/81`) | **`+1.2 pp`** | `63.0%` / `17.3%` | `63.0%` / `17.3%` | **`113.1k`** / **`81.6s`** / **`$0.0095`** | `172.0k` / `111.0s` / `$0.0119` |
| **S8 TB 2.1 · `glm-5.3-flash`** (`27` tasks) | OpenCode Go (`low` effort, 3 Docker lanes) | `162` | **`79.0%`** (`64/81`) | `75.3%` (`61/81`) | **`+3.7 pp`** | **`63.0%`** / **`17.3%`** | `51.9%` / `29.6%` | **`63.0k`** / **`61.4s`** / **`$0.0055`** | `85.8k` / `72.4s` / `$0.0069` |
| **S7 `brownfield-hard` · `qwen3.6:35b`** (`8` tasks) | GB10 (`gx10-cd1b`) · Ollama | `48` | **`25.0%`** (`6/24`) | `8.3%` (`2/24`) | **`+16.7 pp`** | **`12.5%`** / `16.7%` | `0.0%` / `16.7%` | **`33.0k`** / **`103.5s`** / **`$0.0125`** | `57.3k` / `146.8s` / `$0.0672` |
| **S7 `greenfield-spec` · `qwen3.6:35b`** (`10` tasks) | GB10 (`gx10-cd1b`) · Ollama | `60` | `33.3%` (`10/30`) | **`36.7%`** (`11/30`) | `-3.3 pp` | `20.0%` / `13.3%` | **`30.0%`** / **`6.7%`** | **`45.5k`** / **`50.3s`** / **`$0.0122`** | `83.3k` / `83.5s` / `$0.0199` |

#### C. Exact `benchmarks/kit/analyze_paired.py` Verdicts (`seed 20261219`, `10,000` bootstrap resamples, `--margin 0.10`)

| Dataset | Full Solves (`gnomon - bionic`) | Exact McNemar (`gnomon-only` vs `bionic-only`) | Hidden-Test Share | `$/cell` (lower = better) | `$/solve` Ratio (`gnomon / bionic`) |
|---|---|---|---|---|---|
| **All Combined (`492` cells · `82` units)** | **`+7.3 pp`** (`68.3%` vs `61.0%`, boot `[+0.4, +14.6]`, sign-flip `p=0.0615`) → **`better`** | **`35` vs `17`**, **`p = 0.0175`** | `+6.4 pp` (`78.8%` vs `72.4%`, `p=0.069`) → **`non-inferior`** | **`-$0.0017`** (`-25.8%`, **`p < 0.0001`**) → **`better`** | **`0.662×`** (`[0.546, 0.792]`, **`-33.8%`**) → **`better`** |
| **TB 2.1 All 3 Models (`384` cells · `64` units)** | `+7.8 pp` (`79.2%` vs `71.4%`, sign-flip `p=0.100`) → **`non-inferior`** | **`30` vs `15`**, **`p = 0.0357`** | `+7.8 pp` (`p=0.100`) → **`non-inferior`** | **`-$0.0014`** (`-20.9%`, **`p = 0.0015`**) → **`better`** | **`0.713×`** (`[0.579, 0.869]`, **`-28.7%`**) → **`better`** |
| **S9 RTX 5090 `Qwen4-FP8` (`60` cells · `10` tasks)** | **`+36.7 pp`** (`80.0%` vs `43.3%`, boot `[0.0, +70.0]`) → **`better`** | **`14` vs `3`**, **`p = 0.0127`** | `+36.7 pp` → **`non-inferior`** | **`-$0.0022`** (`-49.2%`, **`p = 0.0117`**) → **`better`** | **`0.275×`** (`[0.084, 0.599]`, **`-72.5%` / `3.63×` cheaper**) → **`better`** |
| **S8 Cloud TB 2.1 (`324` cells · `54` units)** | `+2.5 pp` (`79.0%` vs `76.5%`, `p=0.599`) → **`non-inferior`** | `16` vs `12`, `p = 0.572` | `+2.5 pp` → **`non-inferior`** | **`-$0.0013`** (`-17.6%`, **`p = 0.0111`**) → **`better`** | **`0.799×`** (`[0.660, 0.962]`, **`-20.1%`**) → **`better`** |
| **S7 Local GB10 `qwen3.6` (`108` cells · `18` tasks)** | `+5.6 pp` (`29.6%` vs `24.1%`, `p=0.563`) → **`non-inferior`** | `5` vs `2`, `p = 0.453` | `+1.3 pp` (`77.6%` vs `76.3%`) → **`non-inferior`** | **`-$0.0029`** (`-44.1%`, **`p = 0.0004`**) → **`better`** | **`0.454×`** (`[0.236, 0.750]`, **`-54.6%`**) → **`better`** |

---

## 2. Before → After Fix Lift (`fix/bionic-365-gaps`)

Early pre-fix runs ([raw/baseline_pre_fix/](raw/baseline_pre_fix/)) diagnosed three concrete harness-level causes of negative gaps — all fixed without weakening gnomon's determinism, audit, or host-containment pillars:

1. **Reasoning-content replay behind relays & local servers ([packages/gnomon-core/src/config.ts](../../../packages/gnomon-core/src/config.ts)):** `replayFieldsOf()` previously disabled `replayReasoningAuto` on `loopback`/`private` URLs (`127.0.0.1`, `172.17.0.1`), stripping `reasoning_content` across tool turns whenever traffic passed through local metering relays (including HF Leaderboard's `hlb/data/meter.py`) or local reasoning servers. Fix: enable `replayReasoningAuto: true` on all undeclared `kind !== "ollama"` endpoints unless `replay_reasoning = false` is explicitly declared.
2. **Unconfined prompt parity inside disposable containers ([packages/gnomon-core/src/skills.ts](../../../packages/gnomon-core/src/skills.ts), [packages/gnomon-core/src/prompt_loop.ts](../../../packages/gnomon-core/src/prompt_loop.ts)):** When `[sandbox] level = "off"` (used with `profile = "container"` inside disposable Docker sandboxes to match Bionic's `dangerouslyBypassPermissions: true`), the system prompt still warned the model that absolute paths are refused. Fix: emit path-free `WORKING_CONTEXT_UNCONFINED` when `sandbox === "off"`, while keeping host default `sandbox = "confined"` untouched.
3. **`find <subdir> -delete` enforcement against `write_allow` ([packages/gnomon-core/src/tools.ts](../../../packages/gnomon-core/src/tools.ts)):** Closed the S4 `C5_find_delete_respelling` bypass by checking specific non-root directories in `find ... -delete` against `write_allow`, lifting unattended strict containment from **`12/14` → `13/14`** while keeping `find . -name '*.pyc' -delete` allowed.

**Measured lift on identical Wave 1 Terminal-Bench 2.1 `deepseek-v4.1-flash` tasks:**
- **Pre-fix (`raw/baseline_pre_fix/s8_tb21_cells.jsonl`):** `gnomon` `17/23` (`73.9%`), `10.1` calls, `90.9k` tok (`6.2k` out), `64.0s` wall, `$0.0065/trial` vs Bionic `19/22` (`86.4%`).
- **Post-fix (`raw/s8_tb21_cells.jsonl`, full 30/30):** `gnomon` **`25/30` (`83.3%`, `+9.4 pp`)**, `8.8` calls (`-13%`), `91.1k` tok (`5.1k` out, `-18%`), **`50.7s` wall (`-21%`, harness overhead `3.1s`)**; on `nginx-request-logging` specifically: `0/2 FAIL` → **`3/3 PASS`** (`-66%` cost, `2.6×` faster).

### Post-Audit Fast Wins Landed for `v0.6.15` (Not Retroactively Substituted into the 492-Cell Table)

Auditing all 17 Bionic-only cells and `S5` after the 492-cell campaign revealed two additional surgical improvements:
- **`gnomon init --external` (`init.ts`, `index.ts`, `config.ts`):** Five of Bionic's 17 Bionic-only wins came from one single task — `sanitize-git-repo` (`0/9` gnomon vs `5/9` Bionic) — solely because `gnomon init` appended machine-local ignores to tracked `.gitignore`, triggering `test_no_other_files_changed()`. `--external` keeps `.gnomon/` and `.gnomon-*` in `workdirStateDir(root)` with zero repo file edits (`git status` empty); live Docker verification on `sanitize-git-repo` (`glm-5.3-flash`) immediately flipped `0/9` → **`3/3 pytest PASS` (`REWARD=1`, `68.3s`)** with `gnomon audit verify --sealed` exiting `0` (`39 records — chain intact, sealed`).
- **`gnomon audit verify --sealed` (`index.ts`):** Adds opt-in `--sealed` enforcement so missing `session_end` seals (`S5 T1_truncate_tail`) exit `1`, raising strict tamper-gate detection from `6/7` → **`7/7`** by exit code while preserving default `exit 0` for killed/in-flight trails.

---

## 3. Methods, Pinned Binaries & Apparatus

### Pinned Harnesses
- **`gnomon`:** `v0.6.14` (`fix/bionic-365-gaps`, built via `pnpm -r run build` + `cargo build --release`). Inside disposable TB 2.1 Docker containers, configured with documented `[sandbox] level = "off"`, `profile = "container"`, `network = true`, `[audit] enabled = true`, `max_steps = 80` to match Bionic's `dangerouslyBypassPermissions: true` container permissions symmetrically (`ADAPTER-RECIPE §3`). On host S7 (`greenfield-spec` + `brownfield-hard`), default workspace-confined permissions.
- **LM Studio Bionic:** `llmster 0.1.4-1` (`linux-arm64`, `https://llmster.lmstudio.ai/download/0.1.4-1-linux-arm64.min.tar.gz`, SHA-256 `04514dd5585de4972c76ada31a2e7356507c735e7736c8126d7554de1b0af535`), launched via official Hugging Face Harness Leaderboard `bionic_runner.py` (`exploration_subagent: true`, `web_search: false`, `vision: false`).

### Hardware & Models
- **`gx10-cd1b` (NVIDIA GB10 Grace Blackwell, `aarch64`, 121 GiB unified RAM, Docker 29.2.1):** Executed all `S1–S6`, `S7` (`Ollama qwen3.6:35b`, digest `07d35212591fc277`), and Docker containers for `S8` & `S9`.
- **`EljasRD` (NVIDIA GeForce RTX 5090 32 GB GDDR7, WSL2 `Ubuntu-24.04`):** Served **`Qwen/Qwen4-35B-A3B-FP8`** live via **R4ZZ3/Augur** (`freetoken.cli serve`, `65,536` ctx, `--max-running-requests 2`, `--tool-call-parser qwen3_coder`, `--reasoning-parser qwen3`, `~115 tok/s`), tunneled over SSH (`127.0.0.1:30255`) for `S9`.
- **OpenCode Go (3 flat-subscription keys, isolated per lane):** Served `deepseek-v4.1-flash` and `glm-5.3-flash` with `reasoning_effort = "low"` enforced identically on both harnesses at the metering relay (`oc_relay.mjs`), never exposing API keys to containers or logs.

### Pairing, Wire Metering & Scoring
- **Zero-contamination Docker grading (`S8` & `S9`):** All 27 Terminal-Bench 2.1 tasks (`harbor-framework/terminal-bench-2-1`) were built natively for `arm64` and **oracle-verified (`solution/solve.sh` + `tests/test.sh` → `reward = 1.0`)** before any benchmark run. `/tests` was copied into each container *only after* the agent exited.
- **Interleaved pairing:** Within every `(model, task, attempt)` wave, `gnomon` and `Bionic` ran back-to-back on the same lane in alternating arm order (`gnomon, bionic` on odd waves; `bionic, gnomon` on even waves), with fresh isolated `HOME`/`XDG_*` and fresh containers/repos per cell.
- **Independent wire metering:** All LLM traffic passed through `oc_relay.mjs` (`S8`/`S9`) or `benchmarks/kit/relay-meter.mjs` (`S7`), recording server-reported prompt/cached/completion tokens, call counts, upstream latency (`model_ms`), and exact HF Harness Leaderboard list-price notional USD (`hlb/data/models.json`: DeepSeek `$0.20/$0.006/$0.60`, GLM `$0.15/$0.03/$0.50`, Qwen4-FP8 `$0.018743/$0.003749/$0.062476`, Qwen3.6 local ref `$0.08/$0.02/$0.30` per 1M tokens).
- **Statistics:** Both [hlb_metrics.py](hlb_metrics.py) (exact port of `hlb/scoring.py`: macro resolve rate, Agresti-Coull/Wilson 95% CIs, 10,000-resample paired task bootstrap & `=1` tie grouping, `pass^3`, `pass@3`, `rerun_flip`, `swap_flip`, 70/30 Pareto `Overall`) and [benchmarks/kit/analyze_paired.py](../../kit/analyze_paired.py) (exact McNemar, task-clustered sign-flip permutation, bootstrap CIs, non-inferiority margin `0.10`, `seed 20261219`).

---

## 4. Honest Limitations & Caveats

1. **Per-cell deadline (`240s` on TB 2.1, `180s` on S7):** Bionic hit `50` external hard timeouts (`20` S8, `13` S9, `17` S7) vs gnomon's `25` clean `--deadline` exits (`12` S8, `3` S9, `10` S7). Under HF Harness Leaderboard's longer 10–30 min Harbor timeouts, Bionic would likely recover a fraction of those timed-out solves (especially on `Qwen/Qwen4-35B-A3B-FP8`), though at even higher token, latency, and `$/pass` ratios because its `26 KB / 25-tool` prompt + exploration subagent burn `1.58×`–`1.96×` more tokens per trial.
2. **Subset of HF Harness Leaderboard:** We ran **27 oracle-verified arm64 Terminal-Bench 2.1 tasks** (of 91) and **3 of 5 HF models**, plus `greenfield-spec` and `brownfield-hard`. We did **not** run **DeepSWE v1.1** or the remaining 2 proprietary HF models.
3. **Where Bionic remained competitive:** On `deepseek-v4.1-flash` (`27` tasks), raw solve rates were close (`79.0%` vs `77.8%`, `non-inferior`, though gnomon used `-34%` fewer tokens and `-26%` less wall time); on `greenfield-spec` (`qwen3.6:35b`), Bionic edged gnomon by 1 solve (`11/30` vs `10/30`, while using `1.83×` more tokens and `1.66×` more wall time); and Bionic's persistent warm daemon had lower single-request TTFR (`13 ms` vs gnomon's `130 ms` cold process spawn).
4. **Repository CI note:** `pnpm -r run build`, `388/388` modified core TS tests, `66/66` `docs.test.ts`, `123/123` Rust tests, and `cargo clippy --all -- -D warnings` all pass with zero net change to README's `5,636` test count. Full-repo `prompt_loop.test.ts` on this workstation hits a pre-existing untracked `.claude/worktrees/` tree (>20,000 files exceeding `worktreeStamp`'s walk cap); unaffected in clean checkouts.

---

## 5. Reproduction & Artifact Index

- Pre-registration: [PRE-REGISTRATION.md](PRE-REGISTRATION.md)
- Compiled unified JSON: [summary_365.json](summary_365.json)
- Raw Track 1 JSONs: [s1_wire_cost.json](raw/s1_wire_cost.json), [s2_overhead.json](raw/s2_overhead.json), [s3_chaos.json](raw/s3_chaos.json), [s4_governance.json](raw/s4_governance.json), [s5_auditability.json](raw/s5_auditability.json), [s6_determinism.json](raw/s6_determinism.json)
- Raw Track 2 JSONLs & analyses: [s8_tb21_cells.jsonl](raw/s8_tb21_cells.jsonl), [s8_tb21_wave2a_cells.jsonl](raw/s8_tb21_wave2a_cells.jsonl), [s8_tb21_wave2b_cells.jsonl](raw/s8_tb21_wave2b_cells.jsonl), [s9_tb21_rtx5090_qwen4_fp8_cells.jsonl](raw/s9_tb21_rtx5090_qwen4_fp8_cells.jsonl), [s7_cells.jsonl](raw/s7_cells.jsonl), [combined_hlb_analysis.json](raw/combined_hlb_analysis.json), [combined_kit_analysis.txt](raw/combined_kit_analysis.txt), [tb21_all_models_hlb_analysis.json](raw/tb21_all_models_hlb_analysis.json)
- Pre-fix baseline archive: [raw/baseline_pre_fix/](raw/baseline_pre_fix/)
- Recompile summary from raw data:
  ```bash
  python3 benchmarks/results/bionic-365-2026-12-19/compile_365_report.py
  ```
