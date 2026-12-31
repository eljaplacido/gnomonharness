#!/usr/bin/env python3
"""Multi-family 2-bit local model benchmark (Mistral/Devstral, Gemma 4, Qwen 3.5, Llama 3.1).

Reuses DiagnosticRelay, Suite A (12-case probe), and Suite B (6 real Docker TB 2.1 tasks)
from run_2bit_bench.py. Runs one model at a time on ephemeral 127.0.0.1:18999 so
existing local services stay completely untouched.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import run_2bit_bench as base

MULTI_MODELS = {
    "devstral": {
        "label": "Devstral-2507-UD-IQ2_M",
        "alias": "devstral-iq2",
        "path": "/tmp/2bit-models/Devstral-Small-2507-UD-IQ2_M.gguf",
    },
    "gemma4": {
        "label": "Gemma4-26B-A4B-UD-IQ2_M",
        "alias": "gemma4-iq2",
        "path": "/tmp/2bit-models/gemma-4-26B-A4B-it-UD-IQ2_M.gguf",
    },
    "qwen35": {
        "label": "Qwen3.5-9B-UD-IQ2_M",
        "alias": "qwen35-iq2",
        "path": "/tmp/2bit-models/Qwen3.5-9B-UD-IQ2_M.gguf",
    },
    "llama31": {
        "label": "Llama3.1-8B-IQ2_M",
        "alias": "llama31-iq2",
        "path": "/tmp/2bit-models/Meta-Llama-3.1-8B-Instruct-IQ2_M.gguf",
    },
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="devstral,gemma4,qwen35,llama31")
    ap.add_argument("--deadline", type=int, default=180)
    ap.add_argument("--arms", default="gnomon_default,gnomon_adaptive,opencode")
    ap.add_argument("--tasks", default=",".join(base.TASKS))
    ap.add_argument("--skip-suite-a", action="store_true")
    args = ap.parse_args()

    # Register models into base.MODELS so helpers pick them up cleanly
    base.MODELS.update(MULTI_MODELS)

    model_keys = [m.strip() for m in args.models.split(",") if m.strip()]
    arms = [a.strip() for a in args.arms.split(",") if a.strip()]
    tasks = [t.strip() for t in args.tasks.split(",") if t.strip()]
    gw = base.docker_gateway()

    out_a = HERE / "multi_suite_a.jsonl"
    out_b = HERE / "multi_suite_b.jsonl"
    all_a = []
    all_b = []

    for mk in model_keys:
        spec = MULTI_MODELS[mk]
        if not Path(spec["path"]).is_file():
            print(f"[SKIP] Missing model file: {spec['path']}", flush=True)
            continue
        proc = None
        relay = None
        t_start = time.time()
        try:
            proc = base.start_llama(mk, port=base.LLAMA_PORT, parallel=1, ctx=32768)
            if not args.skip_suite_a:
                rows_a = base.run_suite_a(mk, base.LLAMA_PORT)
                all_a.extend(rows_a)
                with open(out_a, "a", encoding="utf-8") as f:
                    for r in rows_a:
                        f.write(json.dumps(r) + "\n")

            relay = base.DiagnosticRelay("0.0.0.0", base.LLAMA_PORT, spec["alias"])
            for task_id in tasks:
                for arm in arms:
                    row = base.run_tb_cell(mk, arm, task_id, gw, relay, deadline_s=args.deadline)
                    all_b.append(row)
                    with open(out_b, "a", encoding="utf-8") as f:
                        f.write(json.dumps(row) + "\n")
            print(f"=== Finished {spec['label']} in {(time.time()-t_start)/60:.1f} min ===", flush=True)
        except Exception as e:
            print(f"[ERROR] {spec['label']}: {e}", flush=True)
        finally:
            if relay:
                relay.close()
            base.stop_llama(proc)

    print(f"DONE: multi_suite_a={len(all_a)} new rows, multi_suite_b={len(all_b)} new rows", flush=True)


if __name__ == "__main__":
    main()
