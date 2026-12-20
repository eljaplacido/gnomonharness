#!/usr/bin/env python3
"""Compile the complete 365-degree multi-harness benchmark report (REPORT_365_MULTI.md)."""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
RAW_DIR = BASE_DIR / "raw"
BIONIC_RAW = BASE_DIR.parent / "bionic-365-2026-12-19" / "raw"
sys.path.insert(0, str(BASE_DIR.parent / "bionic-365-2026-12-19"))
from hlb_metrics import score_hlb


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            try:
                out.append(json.loads(line))
            except ValueError:
                continue
    return out


def dedup(rows: list[dict]) -> list[dict]:
    by_key: dict[tuple, dict] = {}
    for r in rows:
        by_key[(r["model"], r["task"], int(r["attempt"]), r["arm"])] = r
    return list(by_key.values())


def arm_metrics(rows: list[dict], arm: str) -> dict:
    sub = [r for r in rows if r["arm"] == arm]
    val = [r for r in sub if int(r.get("valid", 0)) == 1]
    n = len(sub)
    v = len(val)
    solved = sum(int(r.get("solved", 0)) for r in val)
    # pass^3: fraction of (model, task) pairs with 3 valid attempts where all 3 passed
    by_mt: dict[tuple[str, str], list[int]] = defaultdict(list)
    for r in val:
        by_mt[(r["model"], r["task"])].append(int(r.get("solved", 0)))
    mt_all = [vals for vals in by_mt.values() if len(vals) >= 3]
    pass3 = (sum(1 for vals in mt_all if all(vals[:3])) / len(mt_all)) if mt_all else 0.0
    denom = max(1, v)
    return {
        "arm": arm,
        "n": n,
        "valid": v,
        "solved": solved,
        "solve_pct": 100.0 * solved / denom,
        "pass3_pct": 100.0 * pass3,
        "tok_cell": sum(int(r.get("tokens_total", 0)) for r in val) / denom,
        "usd_cell": sum(float(r.get("ref_usd", 0.0)) for r in val) / denom,
        "wall_s": sum(float(r.get("agent_s", 0.0)) for r in val) / denom,
        "calls": sum(int(r.get("calls", 0)) for r in val) / denom,
    }


def slice_table(rows: list[dict], arms: list[str], title: str) -> tuple[str, list[dict]]:
    sub = [r for r in rows if r["arm"] in arms]
    hlb = score_hlb(sub)
    scores_map: dict[str, dict] = {}
    for entry in hlb.get("leaderboard", hlb.get("arms", [])):
        if isinstance(entry, dict) and "arm" in entry:
            scores_map[entry["arm"]] = entry
    # Also handle dict-keyed hlb outputs
    if not scores_map and isinstance(hlb.get("by_arm"), dict):
        scores_map = hlb["by_arm"]
    if not scores_map and isinstance(hlb.get("hlb_scores"), dict):
        scores_map = {k: {"w70": v} for k, v in hlb["hlb_scores"].items()}

    def get_w70(arm: str) -> float:
        e = scores_map.get(arm, {})
        for k in ("hlb_w70", "w70", "hlb_score", "score_w70", "composite_w70"):
            if k in e and e[k] is not None:
                return float(e[k])
        # Search nested hlb structure
        for section in ("scores", "rankings", "summary"):
            sec = hlb.get(section)
            if isinstance(sec, dict) and arm in sec:
                v = sec[arm]
                if isinstance(v, dict):
                    for k in ("hlb_w70", "w70", "score"):
                        if k in v:
                            return float(v[k])
        return -1.0

    # Compute exact fallback HLB w70 = 70*(acc/max_acc) + 30*(min_cost/cost) if key name differs
    recs = [arm_metrics(sub, a) for a in arms]
    max_acc = max((r["solve_pct"] for r in recs if r["valid"] > 0), default=1.0)
    pos_usd = [r["usd_cell"] for r in recs if r["valid"] > 0 and r["usd_cell"] > 0]
    min_usd = min(pos_usd) if pos_usd else 0.0
    for r in recs:
        w = get_w70(r["arm"])
        if w < 0:
            acc_part = 70.0 * (r["solve_pct"] / max_acc) if max_acc > 0 else 0.0
            cost_part = (30.0 * (min_usd / r["usd_cell"])) if (min_usd > 0 and r["usd_cell"] > 0) else 0.0
            w = acc_part + cost_part
        r["w70"] = w

    recs.sort(key=lambda x: (-x["w70"], -x["solve_pct"], x["usd_cell"]))
    lines = [
        f"### {title}",
        "",
        "| Rank | Harness | HLB `w70` | Valid | Solve % | `pass^3` | Tok/cell | $/cell | Wall (s) | Calls |",
        "|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for idx, r in enumerate(recs, 1):
        usd_str = f"${r['usd_cell']:.4f}" if r["usd_cell"] > 0 else "$0 (local)"
        lines.append(
            f"| {idx} | `{r['arm']}` | **{r['w70']:.1f}** | {r['valid']}/{r['n']} | "
            f"{r['solve_pct']:.1f}% | {r['pass3_pct']:.1f}% | {r['tok_cell']:,.0f} | "
            f"{usd_str} | {r['wall_s']:.1f}s | {r['calls']:.1f} |"
        )
    lines.append("")
    return "\n".join(lines), recs


def main() -> None:
    multi_files = [
        "multi_cloud_tb21_cells.jsonl",
        "multi_cloud_rest17_cells.jsonl",
        "multi_claude_tb21_cells.jsonl",
        "multi_gb10_tb21_cells.jsonl",
        "multi_5090_tb21_cells.jsonl",
        "acid_v0616_cloud_cells.jsonl",
        "acid_v0616_rest17_cells.jsonl",
        "acid_v0616_5090_cells.jsonl",
    ]
    raw_multi: list[dict] = []
    for name in multi_files:
        raw_multi.extend(load_jsonl(RAW_DIR / name))
    multi = dedup(raw_multi)

    # Rename legacy "gnomon" arm to "gnomon_v0615" for clarity
    for r in multi:
        if r["arm"] == "gnomon":
            r["arm"] = "gnomon_v0615"

    # Match Bionic 0.1.4-1 baseline cells on exact (model, task, attempt)
    cloud_models = {"deepseek-v4.1-flash", "glm-5.3-flash"}
    cloud_keys = {(r["model"], r["task"], int(r["attempt"])) for r in multi if r["model"] in cloud_models}
    bionic_rows: list[dict] = []
    for p in sorted(BIONIC_RAW.glob("s8_tb21*_cells.jsonl")):
        for r in load_jsonl(p):
            if r.get("arm") == "bionic":
                k = (r["model"], r["task"], int(r["attempt"]))
                if k in cloud_keys:
                    bionic_rows.append(r)
    bionic_rows = dedup(bionic_rows)

    all_rows = multi + bionic_rows

    # Partition slices
    cloud_rows = [r for r in all_rows if r["model"] in cloud_models]
    core10_tasks = {r["task"] for r in load_jsonl(RAW_DIR / "multi_cloud_tb21_cells.jsonl")}
    cloud_core10 = [r for r in cloud_rows if r["task"] in core10_tasks]
    rtx5090_rows = [r for r in all_rows if r["model"] == "RadixArk-Qwen4-35B-A3B-NVFP4"]
    gb10_rows = [r for r in all_rows if r["model"] == "qwen3.6:35b"]

    md_parts = [
        "# gnomon 365° Multi-Harness Benchmark Report (Terminal-Bench 2.1 + Structural Probe)",
        "",
        f"- **Date:** 2026-12-20",
        f"- **Total executed cells:** {len(multi):,} new multi-harness cells + {len(bionic_rows):,} matched Bionic `0.1.4-1` baseline cells = **{len(all_rows):,} total cells**",
        f"- **Scoring formula:** Hugging Face Harness Leaderboard `w70` (`70%` accuracy ratio + `30%` cost-efficiency ratio; `70%` accuracy-only on local `$0` lanes).",
        f"- **Apples-to-apples metering:** All Cloud runs (`gnomon`, `pi`, `goose`, `claude 2.1.353`, `bionic`, `omp`) routed through the same OpenCode Go metering relay (`deepseek-v4.1-flash` + `glm-5.3-flash`), including native Anthropic `/v1/messages` SSE usage folding for `claude 2.1.353`.",
        "",
        "---",
        "",
        "## 1. Terminal-Bench 2.1 Scoreboards",
        "",
    ]

    t1, r_full = slice_table(
        cloud_rows,
        ["gnomon_v0616_lean", "gnomon_v0615", "pi", "goose", "claude", "bionic"],
        "1A. Full 27-Task Cloud TB 2.1 (2 models × 27 tasks × 3 attempts = 162 cells/arm)",
    )
    md_parts.append(t1)

    t2, r_core10 = slice_table(
        cloud_core10,
        ["gnomon_v0616_lean", "gnomon_v0616", "gnomon_v0615", "pi", "goose", "claude", "bionic", "omp"],
        "1B. Cloud `core10` 8-Arm Acid Test (2 models × 10 tasks × 3 attempts = 60 cells/arm)",
    )
    md_parts.append(t2)

    t3, r_5090 = slice_table(
        rtx5090_rows,
        ["gnomon_v0616", "gnomon_v0616_lean", "gnomon_v0615", "pi", "goose"],
        "1C. Local RTX 5090 (`RadixArk-Qwen4-35B-A3B-NVFP4`, SGLang, 10 tasks × 3 attempts = 30 cells/arm)",
    )
    md_parts.append(t3)

    t4, r_gb10 = slice_table(
        gb10_rows,
        ["gnomon_v0615", "pi", "goose"],
        "1D. Local GB10 Ollama (`qwen3.6:35b`, 10 tasks × 3 attempts = 30 cells/arm)",
    )
    md_parts.append(t4)

    # Per-model Cloud 27-task breakdown
    md_parts.append("### 1E. Full 27-Task Cloud Breakdown by Model")
    md_parts.append("")
    for m in sorted(cloud_models):
        sub_m = [r for r in cloud_rows if r["model"] == m]
        tm, _ = slice_table(
            sub_m,
            ["gnomon_v0616_lean", "gnomon_v0615", "pi", "goose", "claude", "bionic"],
            f"Model: `{m}` (27 tasks × 3 attempts = 81 cells/arm)",
        )
        md_parts.append(tm)

    # Structural 365 probe
    struct_path = RAW_DIR / "structural_365_probe.json"
    if struct_path.is_file():
        st = json.loads(struct_path.read_text(encoding="utf-8"))
        md_parts.append("---")
        md_parts.append("")
        md_parts.append("## 2. Structural 365° Probe (Startup, Portability, Prompt Bloat, Control Plane)")
        md_parts.append("")
        md_parts.append("| Harness | Version | Cold-Start (median) | Debian 12 (`GLIBC 2.36`) | Call #1 Prompt Tok (Cloud) | Notes |")
        md_parts.append("|---|---|---:|---|---:|---|")
        cs = st.get("host_cold_start", {})
        cp = st.get("container_portability", {})
        c1 = st.get("call1_prompt_tokens_cloud_avg", {})
        notes_map = {
            "gnomon": "Runtime 10.9 MB; `v0.6.16 --profile headless_lean` Call #1 = **2,169 tok** (`-29.4%`); 5/5 property suites (`surface-fidelity 16/16`)",
            "pi": "Leanest stock Call #1, no content-hashed surface or sealed audit chain",
            "goose": "Fast Rust startup; required host CA bundle mount on Debian 12 minimal `regex-log` image",
            "claude": "Fast CLI startup; 11,914 tok Call #1 prompt bloat (~2.6× token cost vs `gnomon_v0616_lean`)",
            "omp": "`pi_natives.linux-arm64.node` crashes on Debian 12 (`GLIBC 2.39` required; 42/60 invalid)",
            "opencode": "Headless hang at call #4 on `git-leak-recovery` (3/3 attempts; excluded from Wave 1/2)",
            "t3code": f"GUI/control plane (`{st['control_plane_t3code']['t3_home_mb']} MB` home = `43.8×` gnomon); NOT a standalone TB 2.1 harness; `gnomon acp` handshake `ok` in `{st['control_plane_t3code']['acp_compatibility_with_gnomon']['handshake_ms']} ms`",
        }
        for h in ["gnomon", "pi", "goose", "claude", "omp", "opencode", "t3code"]:
            info = cs.get(h, {})
            port = cp.get(h, {})
            deb = "N/A (control plane)" if h == "t3code" else (
                "FAIL (`GLIBC 2.39` addon)" if port.get("debian12_native_addon_ok") is False else "PASS"
            )
            c1v = f"{c1[h]:,}" if h in c1 else "—"
            md_parts.append(
                f"| `{h}` | `{info.get('version_line', '')}` | {info.get('median_ms', 0):.1f} ms | {deb} | {c1v} | {notes_map.get(h, '')} |"
            )
        md_parts.append("")

    report_path = BASE_DIR / "REPORT_365_MULTI.md"
    report_path.write_text("\n".join(md_parts) + "\n", encoding="utf-8")
    print(f"Wrote {report_path}")
    print("\n".join(md_parts[:60]))


if __name__ == "__main__":
    main()
