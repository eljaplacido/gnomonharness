#!/usr/bin/env python3
"""Summarize multi-harness TB 2.1 results alongside the existing Bionic 0.1.4-1 baseline."""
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


def main() -> None:
    multi_cells: list[dict] = []
    for name in (
        "multi_cloud_tb21_cells.jsonl",
        "multi_cloud_rest17_cells.jsonl",
        "multi_claude_tb21_cells.jsonl",
        "multi_gb10_tb21_cells.jsonl",
        "multi_5090_tb21_cells.jsonl",
        "acid_v0616_cloud_cells.jsonl",
        "acid_v0616_rest17_cells.jsonl",
        "acid_v0616_5090_cells.jsonl",
    ):
        multi_cells.extend(load_jsonl(RAW_DIR / name))

    if not multi_cells:
        print("No multi-harness cells recorded yet in", RAW_DIR)
        return

    # Deduplicate by (model, task, attempt, arm) keeping latest
    by_key: dict[tuple, dict] = {}
    for c in multi_cells:
        by_key[(c["model"], c["task"], int(c["attempt"]), c["arm"])] = c
    multi_cells = list(by_key.values())

    # Load matching Bionic baseline cells on the EXACT same (model, task, attempt) tuples
    target_tuples = {(c["model"], c["task"], int(c["attempt"])) for c in multi_cells}
    bionic_by_key: dict[tuple, dict] = {}
    for p in sorted(BIONIC_RAW.glob("s8_tb21*_cells.jsonl")) + [
        BIONIC_RAW / "s9_tb21_rtx5090_qwen4_fp8_cells.jsonl"
    ]:
        for c in load_jsonl(p):
            if c.get("arm") != "bionic":
                continue
            key = (c["model"], c["task"], int(c["attempt"]))
            if key in target_tuples:
                bionic_by_key[key] = c

    all_cells = multi_cells + list(bionic_by_key.values())

    # Per-arm aggregate stats
    stats: dict[str, dict] = defaultdict(
        lambda: {"n": 0, "valid": 0, "solved": 0, "tok": 0, "usd": 0.0, "wall": 0.0, "calls": 0}
    )
    by_model_arm: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for c in all_cells:
        a = c["arm"]
        s = stats[a]
        s["n"] += 1
        if int(c.get("valid", 0)) == 1:
            s["valid"] += 1
            s["solved"] += int(c.get("solved", 0))
            s["tok"] += int(c.get("tokens_total", 0))
            s["usd"] += float(c.get("ref_usd", 0.0))
            s["wall"] += float(c.get("agent_s", 0.0))
            s["calls"] += int(c.get("calls", 0))
        by_model_arm[(c["model"], a)].append(c)

    print(f"=== Multi-Harness TB 2.1 Progress ({len(multi_cells)} new + {len(bionic_by_key)} Bionic baseline cells) ===")
    print(f"{'Arm':10s} {'Valid':>8s} {'Solve%':>8s} {'Tok/cell':>10s} {'$/cell':>9s} {'Wall(s)':>8s} {'Calls':>7s}")
    print("-" * 68)
    for arm, s in sorted(stats.items(), key=lambda kv: -(kv[1]["solved"] / max(1, kv[1]["valid"]))):
        v = max(1, s["valid"])
        print(
            f"{arm:10s} {s['valid']:3d}/{s['n']:<4d} "
            f"{100.0 * s['solved'] / v:7.1f}% "
            f"{s['tok'] / v:10,.0f} "
            f"${s['usd'] / v:8.4f} "
            f"{s['wall'] / v:8.1f} "
            f"{s['calls'] / v:7.1f}"
        )

    print("\n=== Breakdown by Model × Arm ===")
    for model in sorted({k[0] for k in by_model_arm}):
        print(f"  [{model}]")
        for (m, arm), rows in sorted(by_model_arm.items()):
            if m != model:
                continue
            val = [r for r in rows if int(r.get("valid", 0)) == 1]
            v = max(1, len(val))
            sol = sum(int(r.get("solved", 0)) for r in val)
            tok = sum(int(r.get("tokens_total", 0)) for r in val) / v
            usd = sum(float(r.get("ref_usd", 0.0)) for r in val) / v
            print(f"    {arm:10s} {sol:2d}/{len(val):<3d} ({100.0*sol/v:5.1f}%)  tok={tok:9,.0f}  $/cell=${usd:.4f}")

    # Run HF Harness Leaderboard scoring if we have >= 2 arms with valid cells
    valid_arms = [a for a, s in stats.items() if s["valid"] > 0]
    if len(valid_arms) >= 2:
        try:
            hlb = score_hlb(all_cells)
            out_path = RAW_DIR / "multi_combined_hlb_analysis.json"
            out_path.write_text(json.dumps(hlb, indent=2) + "\n", encoding="utf-8")
            print(f"\nSaved combined HLB metrics to {out_path}")
        except Exception as exc:
            print(f"\nNote: HLB scoring skipped for partial slice ({exc})")


if __name__ == "__main__":
    main()
