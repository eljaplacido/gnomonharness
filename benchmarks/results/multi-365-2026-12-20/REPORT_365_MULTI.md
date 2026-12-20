# gnomon 365° Multi-Harness Benchmark Report (Terminal-Bench 2.1 + Structural Probe)

- **Date:** 2026-12-20
- **Total executed cells:** 1,170 new multi-harness cells + 162 matched Bionic `0.1.4-1` baseline cells = **1,332 total cells**
- **Scoring formula:** Hugging Face Harness Leaderboard `w70` (`70%` accuracy ratio + `30%` cost-efficiency ratio; `70%` accuracy-only on local `$0` lanes).
- **Apples-to-apples metering:** All Cloud runs (`gnomon`, `pi`, `goose`, `claude 2.1.353`, `bionic`, `omp`) routed through the same OpenCode Go metering relay (`deepseek-v4.1-flash` + `glm-5.3-flash`), including native Anthropic `/v1/messages` SSE usage folding for `claude 2.1.353`.

---

## 1. Terminal-Bench 2.1 Scoreboards

### 1A. Full 27-Task Cloud TB 2.1 (2 models × 27 tasks × 3 attempts = 162 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `gnomon_v0616_lean` | **98.4** | 162/162 | 77.8% | 61.1% | 75,674 | $0.0056 | 79.1s | 9.5 |
| 2 | `pi` | **98.0** | 162/162 | 79.6% | 59.3% | 75,553 | $0.0060 | 84.8s | 8.4 |
| 3 | `gnomon_v0615` | **95.1** | 160/162 | 79.4% | 64.2% | 99,170 | $0.0066 | 82.7s | 10.1 |
| 4 | `goose` | **93.6** | 156/162 | 79.5% | 61.5% | 104,953 | $0.0071 | 81.3s | 9.9 |
| 5 | `bionic` | **90.5** | 162/162 | 76.5% | 57.4% | 128,904 | $0.0072 | 91.7s | 9.8 |
| 6 | `claude` | **85.9** | 159/162 | 77.4% | 63.5% | 166,287 | $0.0093 | 90.6s | 9.1 |

### 1B. Cloud `core10` 8-Arm Acid Test (2 models × 10 tasks × 3 attempts = 60 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `gnomon_v0616_lean` | **96.7** | 60/60 | 90.0% | 75.0% | 55,101 | $0.0045 | 50.8s | 7.7 |
| 2 | `pi` | **95.8** | 60/60 | 90.0% | 70.0% | 59,244 | $0.0046 | 52.5s | 6.6 |
| 3 | `goose` | **95.2** | 54/60 | 92.6% | 77.8% | 76,405 | $0.0051 | 47.3s | 7.7 |
| 4 | `gnomon_v0615` | **95.1** | 60/60 | 90.0% | 70.0% | 66,460 | $0.0047 | 52.3s | 7.8 |
| 5 | `gnomon_v0616` | **94.4** | 60/60 | 90.0% | 80.0% | 60,396 | $0.0049 | 49.3s | 7.8 |
| 6 | `omp` | **87.9** | 18/60 | 94.4% | 83.3% | 119,353 | $0.0075 | 68.5s | 5.8 |
| 7 | `bionic` | **85.2** | 60/60 | 83.3% | 60.0% | 107,511 | $0.0057 | 59.1s | 8.9 |
| 8 | `claude` | **83.4** | 60/60 | 90.0% | 75.0% | 160,802 | $0.0080 | 66.5s | 8.7 |

### 1C. Local RTX 5090 (`RadixArk-Qwen4-35B-A3B-NVFP4`, SGLang, 10 tasks × 3 attempts = 30 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `gnomon_v0616` | **70.0** | 30/30 | 86.7% | 70.0% | 92,523 | $0 (local) | 45.6s | 9.5 |
| 2 | `gnomon_v0616_lean` | **67.3** | 30/30 | 83.3% | 60.0% | 68,322 | $0 (local) | 32.4s | 7.8 |
| 3 | `pi` | **67.3** | 30/30 | 83.3% | 60.0% | 77,084 | $0 (local) | 30.0s | 8.6 |
| 4 | `gnomon_v0615` | **66.8** | 29/30 | 82.8% | 55.6% | 129,421 | $0 (local) | 47.6s | 9.8 |
| 5 | `goose` | **56.8** | 27/30 | 70.4% | 44.4% | 124,502 | $0 (local) | 43.4s | 9.2 |

### 1D. Local GB10 Ollama (`qwen3.6:35b`, 10 tasks × 3 attempts = 30 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `gnomon_v0615` | **70.0** | 27/30 | 48.1% | 22.2% | 110,638 | $0 (local) | 222.0s | 11.0 |
| 2 | `pi` | **65.2** | 29/30 | 44.8% | 44.4% | 85,981 | $0 (local) | 225.6s | 8.8 |
| 3 | `goose` | **53.8** | 27/30 | 37.0% | 22.2% | 54,488 | $0 (local) | 219.7s | 7.6 |

### 1E. Full 27-Task Cloud Breakdown by Model

### Model: `deepseek-v4.1-flash` (27 tasks × 3 attempts = 81 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `gnomon_v0616_lean` | **100.0** | 81/81 | 86.4% | 74.1% | 97,436 | $0.0067 | 69.2s | 9.4 |
| 2 | `pi` | **96.6** | 81/81 | 85.2% | 74.1% | 93,111 | $0.0072 | 76.7s | 7.7 |
| 3 | `gnomon_v0615` | **91.7** | 81/81 | 81.5% | 66.7% | 121,989 | $0.0078 | 76.3s | 10.1 |
| 4 | `goose` | **90.3** | 78/81 | 80.8% | 65.4% | 127,266 | $0.0080 | 82.8s | 9.8 |
| 5 | `claude` | **86.2** | 81/81 | 80.2% | 70.4% | 174,896 | $0.0094 | 82.1s | 8.6 |
| 6 | `bionic` | **84.7** | 81/81 | 77.8% | 63.0% | 172,050 | $0.0092 | 111.0s | 10.7 |

### Model: `glm-5.3-flash` (27 tasks × 3 attempts = 81 cells/arm)

| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `pi` | **94.9** | 81/81 | 74.1% | 44.4% | 57,996 | $0.0047 | 92.9s | 9.0 |
| 2 | `gnomon_v0615` | **93.9** | 79/81 | 77.2% | 61.5% | 75,774 | $0.0054 | 89.3s | 10.1 |
| 3 | `bionic` | **93.3** | 81/81 | 75.3% | 51.9% | 85,758 | $0.0052 | 72.4s | 9.0 |
| 4 | `goose` | **92.2** | 78/81 | 78.2% | 57.7% | 82,639 | $0.0061 | 79.9s | 10.0 |
| 5 | `gnomon_v0616_lean` | **91.9** | 81/81 | 69.1% | 48.1% | 53,913 | $0.0045 | 89.1s | 9.5 |
| 6 | `claude` | **81.1** | 78/81 | 74.4% | 56.0% | 157,346 | $0.0092 | 99.5s | 9.5 |

---

## 2. Structural 365° Probe (Startup, Portability, Prompt Bloat, Control Plane)

| Harness | Version | Cold-Start (median) | Debian 12 (`GLIBC 2.36`) | Call #1 Prompt Tok (Cloud) | Notes |
|---|---|---:|---|---:|---|
| `gnomon` | `gnomon/0.6.15+1c5990491-dirty` | 138.9 ms | PASS | 3,073 | Runtime 10.9 MB; `v0.6.16 --profile headless_lean` Call #1 = **2,169 tok** (`-29.4%`); 5/5 property suites (`surface-fidelity 16/16`) |
| `pi` | `0.84.2` | 558.7 ms | PASS | 1,639 | Leanest stock Call #1, no content-hashed surface or sealed audit chain |
| `goose` | `1.64.0` | 9.6 ms | PASS | 2,811 | Fast Rust startup; required host CA bundle mount on Debian 12 minimal `regex-log` image |
| `claude` | `2.1.353 (Claude Code)` | 11.5 ms | PASS | 11,914 | Fast CLI startup; 11,914 tok Call #1 prompt bloat (~2.6× token cost vs `gnomon_v0616_lean`) |
| `omp` | `omp/17.3.8` | 56.1 ms | FAIL (`GLIBC 2.39` addon) | 16,690 | `pi_natives.linux-arm64.node` crashes on Debian 12 (`GLIBC 2.39` required; 42/60 invalid) |
| `opencode` | `1.18.32` | 483.1 ms | PASS | — | Headless hang at call #4 on `git-leak-recovery` (3/3 attempts; excluded from Wave 1/2) |
| `t3code` | `t3 v0.1.17` | 53.8 ms | N/A (control plane) | — | GUI/control plane (`477.3 MB` home = `43.8×` gnomon); NOT a standalone TB 2.1 harness; `gnomon acp` handshake `ok` in `122.1 ms` |

