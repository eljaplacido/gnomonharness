# Gnomon v0.6.21 on Aider Polyglot (225 Tasks)

- **Date:** 2026-12-22
- **Harness:** `gnomon v0.6.21` (`--no-verify --external --preset adaptive`, commit `820453407` / release tag `v0.6.21` at `c881abf11`)
- **Model:** `deepseek-v4.1-flash` (`reasoning_effort = "medium"`, OpenCode Go, `max_context_tokens = 131072`, `max_tokens = 16384`)
- **Benchmark:** [`Aider-AI/polyglot-benchmark`](https://github.com/Aider-AI/polyglot-benchmark) @ `7e0611e77b54e2dea774cdc0aa00cf9f7ed6144f` (all 225 practice exercises: C++, Go, Java, JavaScript, Python, Rust)
- **Self-reported:** Yes — full raw JSONL (`225/225` rows), Dockerfile, and runner script are archived in this directory for independent reproduction.

## Headline Result

**`224 / 225` (`99.56%`)** passed · **`$1.0876` total** (`$0.00483`/task) · **`2,260` LLM calls** · **`0` errors · `0` HTTP 429s · `0` timeouts**

> **Important comparability caveat:** This is a **multi-turn coding-agent evaluation** (Gnomon `v0.6.21` with bash/file/edit tools, compiler/test access, `max_steps = 80`, `deadline = 300s`, and `finish_gate = "adaptive"`). It is **not** an apples-to-apples comparison against Aider's standard 2-attempt edit-only leaderboard entries (`gpt-5`, `o3-pro`, `gemini-2.5-pro`), which test a weaker single-model edit-format loop without an agentic shell/test loop. Additionally, `deepseek-v4.1-flash` is a newer model than the 2025 entries on Steel's Aider Polyglot table.

## Per-Language Breakdown

| Language | Passed | Rate | Valid | Errors / 429 | Total Cost | Tokens (cache hit) | Median Agent Wall | Offline Test Wall [min, med, max] | `finish_gate` Fired / R0 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `cpp` | 26 / 26 | 100.0% | 26/26 | 0 / 0 | $0.0998 | 2,173,418 (87%) | 40.8s | [0.24s, 5.18s, 9.98s] | 18 / 8 |
| `go` | 39 / 39 | 100.0% | 39/39 | 0 / 0 | $0.1774 | 3,369,942 (87%) | 41.3s | [6.44s, 6.63s, 7.44s] | 16 / 23 |
| `java` | 46 / 47 | 97.9% | 47/47 | 0 / 0 | $0.3156 | 7,879,068 (91%) | 62.3s | [3.49s, 4.35s, 5.19s] | 36 / 11 |
| `javascript` | 49 / 49 | 100.0% | 49/49 | 0 / 0 | $0.2410 | 5,116,395 (89%) | 48.8s | [0.57s, 0.64s, 0.99s] | 40 / 9 |
| `python` | 34 / 34 | 100.0% | 34/34 | 0 / 0 | $0.1275 | 2,661,779 (88%) | 29.9s | [0.20s, 0.23s, 0.45s] | 17 / 17 |
| `rust` | 30 / 30 | 100.0% | 30/30 | 0 / 0 | $0.1263 | 3,012,291 (90%) | 24.2s | [0.14s, 0.17s, 0.53s] | 6 / 24 |
| **TOTAL** | **224 / 225** | **99.56%** | **225/225** | **0 / 0** | **$1.0876** | **24,212,893 (89.3%)** | **49.7s avg** | **2.87s avg** | **133 / 92** |

- **Token split:** `23,121,382` prompt tokens (`20,649,965` cached, `89.3%`) + `1,091,511` completion tokens.
- **`finish_gate = "adaptive"` behavior:** `92/225` (`40.9%`) accepted immediately on round 0; `133/225` (`59.1%`) fired a targeted hand-back (`116` with caveat hits, `12` with evidence gaps); `225/225` ended with `outcome = "passed"`.
- **Single failure (`java/ledger`):** `stop_reason = "answered"`, `23` calls, `610,034` tokens, `$0.0200`, `169.8s` — offline Gradle test suite failed (`1 tests completed, 2 failed`).

## Evaluation Protocol & Anti-Cheating Guarantees

1. **Reference solutions stripped:** `.meta/` (which holds Exercism example solutions) is excluded before mounting the workspace into the agent container.
2. **Untouched official tests restored before grading:** after the agent container exits and is removed, official test files, editor files, and build metadata (`CMakeLists.txt`, `build.gradle`, `package.json`, `babel.config.js`) are copied back from the pristine repo.
3. **Offline grading container:** grading executes in a separate `--network none` container (`4g` RAM, `2` CPUs) using `Dockerfile`.
4. **Disabled/ignored tests enabled:**
   - Java: `sed -i '/@Disabled/d'` across `src/test/java/**/*.java` (`0` multi-line `@Disabled(...)` in the corpus), then `gradle --offline --no-daemon test`.
   - Rust: `cargo test --offline -- --include-ignored` (all `33` test files containing `#[ignore]` executed).
   - C++: `cmake -DEXERCISM_RUN_ALL_TESTS=1 -G 'Unix Makefiles' .. && make -j2` and run all produced test executables (`0` exercises missing `add_executable`).
   - Go: `go test ./...` (`0` `t.Skip` in corpus).
   - Python: `pytest -q` (`0` `skip` in corpus).
   - JavaScript: `sed -i 's/\bxtest(/test(/g' *.spec.js && npm run test -- --watchAll=false`.
5. **Oracle verification prior to run:** `6/6` official reference solutions (one per language) passed offline in `18s` total.
6. **Secret isolation:** API keys stayed in host relay memory only; `0` secret matches across the archived JSONL.

## Minor Methodological Disclosures

- **JavaScript `test.skip(`:** `sed` converted `\bxtest(` → `test(` across all 49 exercises, leaving **2** upstream `test.skip(` lines untouched (`robot-name/robot-name.spec.js:103` and `palindrome-products/palindrome-products.spec.js:84`).
- **Rust / C++ incremental build directories:** `restore_official_tests()` used `shutil.copy2`, which preserves source mtimes, and did not delete `target/` or `build/` before offline grading. Agents were instructed not to modify test files, and `java`, `go`, `python`, and `javascript` run tests fresh without this artifact.
- **Cost accounting:** `list_cost` reflects OpenCode Go metered relay pricing for `deepseek-v4.1-flash` (`2026-12-22`).
- **Architecture:** container image built on ARM64 Linux (`buildpack-deps:bookworm`); the `Dockerfile` is architecture-aware for both `amd64` and `arm64`.

## Reproduction

```bash
# 1. Build the pre-warmed container image
docker build -t gnomon-polyglot:latest benchmarks/results/aider-polyglot-v0621-2026-12-22

# 2. Clone the exact benchmark commit
git clone --depth 1 https://github.com/Aider-AI/polyglot-benchmark /tmp/polyglot-benchmark

# 3. Run the oracle check (1 reference solution per language, offline)
POLYGLOT_DIR=/tmp/polyglot-benchmark POLYGLOT_IMAGE=gnomon-polyglot:latest \
  python3 benchmarks/results/aider-polyglot-v0621-2026-12-22/run_aider_polyglot.py --oracle-check

# 4. Run the full 225-task evaluation (requires OPENCODE_API_KEY in env or gnomon credentials)
POLYGLOT_DIR=/tmp/polyglot-benchmark POLYGLOT_IMAGE=gnomon-polyglot:latest \
  python3 benchmarks/results/aider-polyglot-v0621-2026-12-22/run_aider_polyglot.py --lanes 8 --deadline 300
```

## Archived Artifacts

- [`REPORT.md`](./REPORT.md) — this report
- [`aider_polyglot_v0621_deepseek.jsonl`](./aider_polyglot_v0621_deepseek.jsonl) — raw per-task records (`225` lines)
- [`run_aider_polyglot.py`](./run_aider_polyglot.py) — portable evaluation & offline grading runner
- [`Dockerfile`](./Dockerfile) — pre-warmed multi-language container image (`cpp`, `go`, `java`, `javascript`, `python`, `rust`)
