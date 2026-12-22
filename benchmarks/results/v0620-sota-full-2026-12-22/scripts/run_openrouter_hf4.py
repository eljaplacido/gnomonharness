#!/usr/bin/env python3
"""OpenRouter TB 2.1 core10 runner for the 4 remaining HF Harness Leaderboard models:
  - recursive/flint-v1.1:free         ($0.000 / $0.000 per M)
  - thinkingmachines/inkling-2-mini   ($0.025 / $0.099 per M)
  - qwen/qwen4-35b-a3b                ($0.020 / $0.150 per M)
  - ricursiveai/ripple-65b-preview    ($0.200 / $0.600 per M)

Reads OPENROUTER_API_KEY strictly in memory from local credential store; never logged or persisted.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import sys
import threading
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import run_v0620_tb21 as base

HF4_PRICES = {
    "recursive/flint-v1.1:free": (0.0, 0.0, 0.0),
    "thinkingmachines/inkling-2-mini": (0.025, 0.005, 0.099),
    "qwen/qwen4-35b-a3b": (0.020, 0.004, 0.150),
    "ricursiveai/ripple-65b-preview": (0.200, 0.040, 0.600),
}
base.PRICES_PER_M.update(HF4_PRICES)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=",".join(HF4_PRICES.keys()))
    ap.add_argument("--arms", default="gnomon_default,gnomon_thorough")
    ap.add_argument("--attempts", type=int, default=1)
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument("--deadline", type=int, default=240)
    ap.add_argument("--out-name", default="openrouter_hf4_core10_cells.jsonl")
    ap.add_argument("--resume", action="store_true")
    args = ap.parse_args()

    cred_path = Path.home() / ".local" / "share" / "gnomon" / "credentials.json"
    ork = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not ork and cred_path.exists():
        ork = str(json.loads(cred_path.read_text(encoding="utf-8")).get("OPENROUTER_API_KEY") or "").strip()
    assert ork, "OPENROUTER_API_KEY not found"

    models = [x.strip() for x in args.models.split(",") if x.strip()]
    arms = [x.strip() for x in args.arms.split(",") if x.strip()]
    tasks = base.CORE_10_TB21

    out_dir = base.OUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    out_jsonl = out_dir / args.out_name

    gw = base.docker_gateway()
    relay = base.GenericMeteredRelay(gw, "https://openrouter.ai/api/v1", [ork])
    print(f"TB2.1 OPENROUTER HF4 models={models} arms={arms} tasks={len(tasks)} att={args.attempts} lanes={args.lanes}", flush=True)

    schedule = [(t, a, arm, m) for a in range(1, args.attempts + 1) for t in tasks for m in models for arm in arms]
    cells = []
    if args.resume and out_jsonl.exists():
        for ln in out_jsonl.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                try: cells.append(json.loads(ln))
                except Exception: pass
        done = {(c["task"], c["attempt"], c["arm"], c["model"]) for c in cells}
        schedule = [x for x in schedule if x not in done]

    total = len(cells) + len(schedule)
    lock = threading.Lock()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = [
                ex.submit(
                    base.run_cell, "openrouter_hf4", t, a, arm, m, None, False,
                    131072, 16384, args.deadline, gw, relay,
                    base.DEFAULT_V0620_REPO, base.DEFAULT_V0619_REPO,
                )
                for (t, a, arm, m) in schedule
            ]
            for f in concurrent.futures.as_completed(futs):
                try:
                    rec = f.result()
                except Exception as e:
                    print(f"  CELL_ERROR: {type(e).__name__}: {e}", flush=True)
                    continue
                with lock:
                    cells.append(rec)
                    with out_jsonl.open("a", encoding="utf-8") as fp:
                        fp.write(json.dumps(rec) + "\n")
                    print(
                        f"  {len(cells):2d}/{total} {rec['arm']:15s} {rec['model'][:22]:22s} {rec['task']:24s} "
                        f"v={rec['valid']} p={rec['passed']} c={rec['calls']:2d} err={rec['errors']} 429={rec['http_429']} tok={rec['tokens_total']:7d} $={rec['list_cost']:.4f} w={rec['agent_s']:5.1f}s",
                        flush=True,
                    )
    finally:
        relay.stop()

    base.print_summary("openrouter_hf4", cells)


if __name__ == "__main__":
    main()
