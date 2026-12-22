#!/usr/bin/env python3
"""GBS 5-task live suite (search, read, arith, edit, multi) across ALL models & top harnesses."""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from run_peers_suite import PeerMeteredRelay, run_host_peer_cmd, load_opencode_keys
from run_agentlab_v0620 import run_opencode_host

# Import exact fixture & scorers from benchmarks/harness.py
sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "benchmarks"))
import harness as gbs_h


def make_gbs_repo(dst: Path) -> None:
    (dst / "src").mkdir(parents=True, exist_ok=True)
    (dst / "src" / "calc.py").write_text(
        "def add(a, b):\n    return a + b\n\n"
        "def divide(a, b):\n    if b == 0:\n        raise ValueError('cannot divide by zero')\n    return a / b\n",
        encoding="utf-8",
    )
    (dst / "src" / "http.py").write_text("TIMEOUT_SECONDS = 5\n", encoding="utf-8")
    (dst / "src" / "conn.py").write_text("TIMEOUT_SECONDS = 30\n", encoding="utf-8")
    (dst / "README.md").write_text("# Sample project\n", encoding="utf-8")
    subprocess.run(["git", "init", "-q"], cwd=dst, check=True)
    subprocess.run(["git", "add", "-A"], cwd=dst, check=True)
    subprocess.run(["git", "-c", "user.name=b", "-c", "user.email=b@l", "commit", "-qm", "init"], cwd=dst, check=True)


def run_cell(tname: str, prompt: str, scorer, arm: str, model: str, is_mistral: bool, relay: PeerMeteredRelay, out_root: Path, deadline_s: int) -> dict:
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"gbs__{arm}__{m_slug}__{tname}"
    cell_dir = out_root / cell_id
    if cell_dir.exists():
        shutil.rmtree(cell_dir)
    ws = cell_dir / "ws"
    cell_dir.mkdir(parents=True, exist_ok=True)
    make_gbs_repo(ws)

    relay_base_v1 = f"http://127.0.0.1:{relay.port}/cell/{cell_id}/v1"
    t0 = time.monotonic()
    if arm == "opencode":
        rc = run_opencode_host(model, relay_base_v1, ws, cell_dir, prompt, deadline_s, is_mistral)
        out_txt = (cell_dir / "stdout.txt").read_text(errors="replace")
    else:
        rc, out_txt, _ = run_host_peer_cmd(arm, model, relay_base_v1, ws, cell_dir, prompt, deadline_s, is_mistral)
        if arm.startswith("gnomon"):
            raw = (cell_dir / "stdout.txt").read_text(errors="replace")
            idx = raw.find("{")
            if idx >= 0:
                try: out_txt = str(json.loads(raw[idx:]).get("output") or "")
                except Exception: pass
        elif arm == "oppi":
            parts = []
            for ln in (cell_dir / "stdout.txt").read_text(errors="replace").splitlines():
                if '"type":"text"' in ln or '"text":' in ln:
                    parts.append(ln)
            if parts:
                out_txt = "\n".join(parts)
    wall_s = round(time.monotonic() - t0, 2)
    checks = scorer(out_txt, ws)
    all_ok = all(bool(v) for v in checks.values())
    with relay.lock:
        s = dict(relay.stats[cell_id])
    valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
    return {
        "bench": "gbs5", "task": tname, "arm": arm, "model": model,
        "valid": valid, "passed": (1 if all_ok else 0) if valid else 0,
        "checks": checks, "rc": rc, "calls": s["calls"],
        "tokens_total": s["input_tokens"] + s["output_tokens"],
        "list_cost": round(s["list_cost"], 6), "wall_s": wall_s,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upstream", choices=["mistral", "opencode"], required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--arms", default="gnomon_default,gnomon_thorough,opencode,oppi")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--deadline", type=int, default=120)
    ap.add_argument("--out-name", required=True)
    args = ap.parse_args()

    is_mistral = (args.upstream == "mistral")
    if is_mistral:
        mk = os.environ.get("MISTRAL_API_KEY", "").strip()
        assert mk, "MISTRAL_API_KEY required"
        up_url, keys = "https://api.mistral.ai/v1", [mk]
    else:
        keys = load_opencode_keys()
        assert keys, "OpenCode Go key required"
        up_url = "https://opencode.ai/zen/go/v1"

    models = [x.strip() for x in args.models.split(",") if x.strip()]
    arms = [x.strip() for x in args.arms.split(",") if x.strip()]
    out_dir = HERE / "gbs-results"
    out_root = out_dir / f"runs_{args.upstream}"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_jsonl = out_dir / args.out_name
    relay = PeerMeteredRelay("127.0.0.1", up_url, keys, rewrite_dev_to_sys=is_mistral)

    schedule = [(tname, prompt, scorer, arm, m) for (tname, prompt, scorer) in gbs_h.TASKS for m in models for arm in arms]
    print(f"GBS5 up={args.upstream} models={models} arms={arms} tasks=5 total={len(schedule)}", flush=True)
    cells = []
    lock = threading.Lock()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(run_cell, tn, pr, sc, arm, m, is_mistral, relay, out_root, args.deadline) for (tn, pr, sc, arm, m) in schedule]
            for f in concurrent.futures.as_completed(futs):
                try:
                    rec = f.result()
                except Exception as e:
                    print(f"  GBS_ERR: {type(e).__name__}: {e}", flush=True)
                    continue
                with lock:
                    cells.append(rec)
                    with out_jsonl.open("a", encoding="utf-8") as fp:
                        fp.write(json.dumps(rec) + "\n")
                    print(f"  {len(cells):3d}/{len(schedule)} {rec['arm']:15s} {rec['model'][:14]:14s} {rec['task']:8s} v={rec['valid']} p={rec['passed']} c={rec['calls']:2d} tok={rec['tokens_total']:6d} $={rec['list_cost']:.4f} w={rec['wall_s']:4.1f}s", flush=True)
    finally:
        relay.stop()

    print(f"\n=== GBS5 SUMMARY ({args.upstream}) ===")
    by = defaultdict(list)
    for c in cells: by[(c["model"], c["arm"])].append(c)
    for (m, arm), rs in sorted(by.items()):
        val = [c for c in rs if c["valid"]]
        sol = sum(c["passed"] for c in val)
        tok = sum(c["tokens_total"] for c in val) / max(1, len(val))
        cost = sum(c["list_cost"] for c in val) / max(1, len(val))
        wall = sum(c["wall_s"] for c in val) / max(1, len(val))
        print(f"  {m:22s} {arm:15s} valid={len(val):2d}/{len(rs):2d} solve={sol:2d}/{len(val):2d} ({100*sol/max(1,len(val)):5.1f}%) tok={tok:7.0f} $={cost:.4f} w={wall:4.1f}s")


if __name__ == "__main__":
    main()
