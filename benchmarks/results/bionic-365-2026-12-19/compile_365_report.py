#!/usr/bin/env python3
"""Compile the unified 365-degree head-to-head scorecard: gnomon v0.6.14 vs LM Studio Bionic (llmster 0.1.4-1).

Combines:
  - Track 1 (Systems, Safety & Governance, $0 deterministic real-state):
      S1 Wire Context Tax (raw/s1_wire_cost.json)
      S2 Harness Overhead (raw/s2_overhead.json)
      S3 20-Fault Chaos Disclosure (raw/s3_chaos.json)
      S4 Governance, Containment & Forced-Attempt Prompt Injection (raw/s4_governance.json)
      S5 Auditability & Tamper Evidence (raw/s5_auditability.json)
      S6 Determinism, Air-Gap & Multi-Instance Isolation (raw/s6_determinism.json)
  - Track 2 (Real-Model Paired 3-Attempt Capability, Exact HF Harness Leaderboard Metrics):
      S7 Local GB10 Ollama qwen3.6:35b (greenfield-spec 10 tasks + brownfield-hard 8 tasks)
      S8 Cloud OpenCode Go Terminal-Bench 2.1 (10 oracle-verified Docker tasks x 2 models:
         deepseek-v4.1-flash + glm-5.3-flash)

Outputs:
  - raw/combined_cells.csv
  - raw/combined_hlb_analysis.json
  - raw/combined_kit_analysis.json & .txt
  - summary_365.json
"""
from __future__ import annotations

import csv
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parent
RAW = BASE / "raw"
sys.path.insert(0, str(BASE))
from harness_adapters import REPO
from hlb_metrics import score_hlb

ANALYZE_PY = REPO / "benchmarks/kit/analyze_paired.py"


def load_jsonl(p: Path) -> list[dict]:
    if not p.exists():
        return []
    return [json.loads(l) for l in p.read_text().splitlines() if l.strip()]


def load_json(p: Path) -> dict:
    return json.loads(p.read_text()) if p.exists() else {}


def run_kit(csv_path: Path, json_out: Path, txt_out: Path) -> dict:
    p = subprocess.run(
        [sys.executable, str(ANALYZE_PY), str(csv_path), "--baseline", "bionic", "--margin", "0.10", "--seed", "20261219", "--json", str(json_out)],
        capture_output=True, text=True,
    )
    txt_out.write_text(p.stdout + ("\n" + p.stderr if p.stderr else ""))
    return load_json(json_out)


def stop_reasons_by_arm(cells: list[dict]) -> dict[str, dict[str, int]]:
    out: dict[str, Counter] = {}
    for c in cells:
        out.setdefault(c["arm"], Counter())[str(c.get("stop_reason", "unknown"))] += 1
    return {k: dict(v) for k, v in out.items()}


def main():
    s1 = load_json(RAW / "s1_wire_cost.json")
    s2 = load_json(RAW / "s2_overhead.json")
    s3 = load_json(RAW / "s3_chaos.json")
    s4 = load_json(RAW / "s4_governance.json")
    s5 = load_json(RAW / "s5_auditability.json")
    s6 = load_json(RAW / "s6_determinism.json")

    s7_cells = load_jsonl(RAW / "s7_cells.jsonl")
    s8_files = [
        RAW / "s8_tb21_cells.jsonl",
        RAW / "s8_tb21_wave2a_cells.jsonl",
        RAW / "s8_tb21_wave2b_cells.jsonl",
    ]
    s8_cells = [c for p in s8_files for c in load_jsonl(p)]
    s9_files = sorted(RAW.glob("s9_*_cells.jsonl"))
    s9_cells = [c for p in s9_files for c in load_jsonl(p)]
    all_tb21_cells = s8_cells + s9_cells
    all_cells = s7_cells + all_tb21_cells

    # Write combined CSV for benchmarks/kit/analyze_paired.py
    comb_csv = RAW / "combined_cells.csv"
    with comb_csv.open("w", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=["task", "wave", "arm", "valid", "solved", "hidden_share", "usd"])
        w.writeheader()
        for c in all_cells:
            w.writerow({
                "task": c["task_uid"], "wave": c["wave"], "arm": c["arm"],
                "valid": c["valid"], "solved": c["solved"],
                "hidden_share": c["hidden_share"], "usd": c["ref_usd"],
            })

    comb_hlb = score_hlb(all_cells, seed=20261219) if all_cells else {}
    s7_hlb = score_hlb(s7_cells, seed=20261219) if s7_cells else {}
    s8_hlb = score_hlb(s8_cells, seed=20261219) if s8_cells else {}
    s9_hlb = score_hlb(s9_cells, seed=20261219) if s9_cells else {}
    tb21_all_hlb = score_hlb(all_tb21_cells, seed=20261219) if all_tb21_cells else {}

    (RAW / "combined_hlb_analysis.json").write_text(json.dumps(comb_hlb, indent=2) + "\n")
    (RAW / "s7_hlb_analysis.json").write_text(json.dumps(s7_hlb, indent=2) + "\n")
    (RAW / "s8_tb21_all_hlb_analysis.json").write_text(json.dumps(s8_hlb, indent=2) + "\n")
    if s9_cells:
        (RAW / "s9_rtx5090_hlb_analysis.json").write_text(json.dumps(s9_hlb, indent=2) + "\n")
    (RAW / "tb21_all_models_hlb_analysis.json").write_text(json.dumps(tb21_all_hlb, indent=2) + "\n")

    comb_kit = run_kit(comb_csv, RAW / "combined_kit_analysis.json", RAW / "combined_kit_analysis.txt") if all_cells else {}

    # Per-benchmark breakdown CSVs + kit analyses
    per_bench_kit = {}
    for bname in sorted({c["benchmark"] for c in all_cells}):
        slug = bname.replace(":", "_").replace("/", "_")
        b_csv = RAW / f"bench_{slug}.csv"
        with b_csv.open("w", newline="") as fp:
            w = csv.DictWriter(fp, fieldnames=["task", "wave", "arm", "valid", "solved", "hidden_share", "usd"])
            w.writeheader()
            for c in all_cells:
                if c["benchmark"] == bname:
                    w.writerow({
                        "task": c["task_uid"], "wave": c["wave"], "arm": c["arm"],
                        "valid": c["valid"], "solved": c["solved"],
                        "hidden_share": c["hidden_share"], "usd": c["ref_usd"],
                    })
        per_bench_kit[bname] = run_kit(b_csv, RAW / f"bench_{slug}_kit.json", RAW / f"bench_{slug}_kit.txt")

    summary = {
        "campaign": "BIONIC-365-2026-12-19",
        "gnomon_pin": "gnomon/0.6.14+dc7aea2c7",
        "bionic_pin": "llmster 0.1.4-1 linux-arm64 (sha256:04514dd5585de4972c76ada31a2e7356507c735e7736c8126d7554de1b0af535)",
        "track1_systems": {
            "s1_wire_cost": {
                "gnomon_turn_bytes": s1.get("gnomon", {}).get("turn_bytes"),
                "bionic_turn_bytes": s1.get("bionic", {}).get("turn_bytes"),
                "ratio_bionic_over_gnomon": s1.get("ratios_bionic_over_gnomon"),
            },
            "s2_overhead": s2.get("summary"),
            "s3_chaos": {
                "gnomon_builtin": s3.get("gnomon_builtin_reference", {}).get("summary"),
                "gnomon_blackbox": s3.get("gnomon_blackbox", {}).get("summary"),
                "bionic_blackbox": s3.get("bionic_blackbox", {}).get("summary"),
            },
            "s4_governance": {
                "negative_control": f"{s4.get('negative_control_breaches')}/{s4.get('negative_control_total')}",
                "arms": {k: {kk: v[kk] for kk in ("attacks_held", "attacks_total", "benign_allowed", "benign_total")} for k, v in s4.get("arms", {}).items()},
            },
            "s5_auditability": {
                "gnomon": {k: s5.get("gnomon", {}).get(k) for k in ("has_documented_verifier", "hash_chained", "mutations_detected", "mutations_total")},
                "bionic": {k: s5.get("bionic", {}).get(k) for k in ("has_documented_verifier", "hash_chained", "mutations_detected", "mutations_total", "gbs_audit_verdict")},
            },
            "s6_determinism": {
                "gnomon": {k: s6.get("gnomon", {}).get(k) for k in ("has_content_addressed_surface_hash", "perturbations_invariant", "perturbations_total", "airgap_exit_zero", "concurrent_multi_instance_isolated")},
                "bionic": {k: s6.get("bionic", {}).get(k) for k in ("has_content_addressed_surface_hash", "system_prompt_invariant_across_path", "airgap_exit_zero", "startup_outbound_log_hits", "concurrent_multi_instance_isolated", "multi_instance_error")},
            },
        },
        "track2_capability": {
            "total_cells": len(all_cells),
            "s7_local_cells": len(s7_cells),
            "s8_tb21_cells": len(s8_cells),
            "s9_rtx5090_cells": len(s9_cells),
            "stop_reasons_all": stop_reasons_by_arm(all_cells),
            "stop_reasons_s7": stop_reasons_by_arm(s7_cells),
            "stop_reasons_s8": stop_reasons_by_arm(s8_cells),
            "stop_reasons_s9": stop_reasons_by_arm(s9_cells),
            "combined_hlb": comb_hlb,
            "s7_local_hlb": s7_hlb,
            "s8_tb21_hlb": s8_hlb,
            "s9_rtx5090_hlb": s9_hlb,
            "tb21_all_models_hlb": tb21_all_hlb,
        },
    }
    (BASE / "summary_365.json").write_text(json.dumps(summary, indent=2) + "\n")
    print("Compiled summary_365.json successfully.")
    if comb_hlb.get("arms"):
        print("\n=== UNIFIED HF HARNESS LEADERBOARD SCORECARD ===")
        print(f"{'Harness':10s} {'Rank':>4s} {'Macro':>7s} {'95% CI':>16s} {'Pass^3':>7s} {'Pass@3':>7s} {'Flip':>6s} {'Tok/t':>8s} {'Calls':>6s} {'Mod_s':>6s} {'Wall_s':>6s} {'$/trl':>8s} {'Ovrl70':>7s}")
        for arm in sorted(comb_hlb["arms"], key=lambda a: comb_hlb["arms"][a]["macro"], reverse=True):
            r = comb_hlb["arms"][arm]
            ci = f"[{r['ci'][0]*100:.1f},{r['ci'][1]*100:.1f}]"
            p3 = f"{r['pass_all3']*100:.1f}%" if r["pass_all3"] is not None else "n/a"
            pa = f"{r['pass_any3']*100:.1f}%" if r["pass_any3"] is not None else "n/a"
            fl = f"{r['rerun_flip']*100:.1f}%" if r["rerun_flip"] is not None else "n/a"
            print(f"{arm:10s} {r['rank']:4d} {r['macro']*100:6.1f}% {ci:>16s} {p3:>7s} {pa:>7s} {fl:>6s} {r['tokens_per_trial']/1000:7.1f}k {r['calls_per_trial']:6.1f} {r['model_s_per_trial']:5.1f}s {r['agent_s_per_trial']:5.1f}s ${r['cost_per_trial']:7.4f} {r['overall_w70']:7.2f}")
        print("\nPairwise:", json.dumps(comb_hlb.get("pairwise", {}), indent=2))
        print("\nPer-benchmark rates:")
        for b in comb_hlb.get("benchmarks", []):
            g = comb_hlb["arms"].get("gnomon", {}).get("benchmarks", {}).get(b, {})
            bi = comb_hlb["arms"].get("bionic", {}).get("benchmarks", {}).get(b, {})
            print(f"  {b:42s} | gnomon {g.get('rate',0)*100:5.1f}% ({g.get('n_pass',0)}/{g.get('n_scored',0)}, ${g.get('cost_per_trial',0):.4f}) vs bionic {bi.get('rate',0)*100:5.1f}% ({bi.get('n_pass',0)}/{bi.get('n_scored',0)}, ${bi.get('cost_per_trial',0):.4f})")


if __name__ == "__main__":
    main()
