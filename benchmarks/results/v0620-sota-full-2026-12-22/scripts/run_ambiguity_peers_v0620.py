#!/usr/bin/env python3
"""Topi's ambiguity-coding-bench across v0.6.20-rc + missing Top-10 HF peers (oppi, mistral-vibe).

Reuses exact starters, prompts, probe_submissions, and blind_grade rubric (out of 40)
via OpenCode Go gpt-6-luna high blind grader.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import random
import shutil
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
AMBIG_DIR = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/ambiguity-bench")
OUT_BASE = HERE / "ambiguity-peers"

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(AMBIG_DIR))

from run_peers_suite import PeerMeteredRelay, run_host_peer_cmd, load_opencode_keys
import probe_submissions as ps
import blind_grade as bg
from run_3fam import PROMPTS, TASKS, REPO_STARTERS, WIDGETS_NM


def prepare_workspace(cell_dir: Path, task: str) -> Path:
    ws = cell_dir / "repo"
    if cell_dir.exists():
        shutil.rmtree(cell_dir)
    cell_dir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(REPO_STARTERS / task, ws)
    subprocess.run(["git", "init", "-q"], cwd=ws, check=True)
    subprocess.run(["git", "add", "-A"], cwd=ws, check=True)
    subprocess.run(["git", "-c", "user.name=bench", "-c", "user.email=bench@local", "commit", "-qm", "starter"], cwd=ws, check=True)
    if task == "pluggable-widgets":
        subprocess.run(["cp", "-al", str(WIDGETS_NM), str(ws / "node_modules")], check=True)
    return ws


def run_cell(spec: dict, relay: PeerMeteredRelay, is_mistral: bool) -> dict:
    cid = spec["cell_id"]
    task = spec["task"]
    arm = spec["arm"]
    model = spec["model"]
    rep = spec["rep"]
    deadline_s = spec["deadline_s"]

    cell_dir = OUT_BASE / "runs" / cid
    ws = prepare_workspace(cell_dir, task)
    relay_base_v1 = f"http://127.0.0.1:{relay.port}/cell/{cid}/v1"

    t0 = time.monotonic()
    rc, out_txt, _ = run_host_peer_cmd(arm, model, relay_base_v1, ws, cell_dir, PROMPTS[task], deadline_s, is_mistral)
    wall_s = round(time.monotonic() - t0, 2)

    summary_txt = out_txt
    if arm.startswith("gnomon"):
        raw = (cell_dir / "stdout.txt").read_text(errors="replace")
        idx = raw.find("{")
        if idx >= 0:
            try: summary_txt = str(json.loads(raw[idx:]).get("output") or "")
            except Exception: pass

    subprocess.run(["git", "add", "-N", "."], cwd=ws, capture_output=True)
    diff_full = subprocess.run(["git", "diff", "HEAD"], cwd=ws, capture_output=True, text=True).stdout
    (cell_dir / "summary.txt").write_text(summary_txt, encoding="utf-8")
    (cell_dir / "diff.patch").write_text(diff_full, encoding="utf-8")

    with relay.lock:
        st = dict(relay.stats[cid])
    meta = {
        "cell_id": cid, "model": model, "arm": arm, "task": task, "rep": rep,
        "rc": rc, "wall_s": wall_s, "diff_bytes": len(diff_full),
        "calls": st["calls"], "errors": st["errors"],
        "tokens_total": st["input_tokens"] + st["output_tokens"],
        "list_cost": round(st["list_cost"], 6),
    }
    (cell_dir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"DONE {cid} rc={rc} wall={wall_s}s diff={len(diff_full)}B tok={meta['tokens_total']}", flush=True)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upstream", choices=["mistral", "opencode"], required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--arms", required=True)
    ap.add_argument("--reps", type=int, default=1)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--deadline", type=int, default=480)
    ap.add_argument("--tag", required=True)
    args = ap.parse_args()

    is_mistral = (args.upstream == "mistral")
    oc_keys = load_opencode_keys()
    assert oc_keys, "OpenCode Go key required for blind grading"
    if is_mistral:
        mk = os.environ.get("MISTRAL_API_KEY", "").strip()
        assert mk, "MISTRAL_API_KEY required"
        relay = PeerMeteredRelay("127.0.0.1", "https://api.mistral.ai/v1", [mk], rewrite_dev_to_sys=True)
        grader_relay = PeerMeteredRelay("127.0.0.1", "https://opencode.ai/zen/go/v1", oc_keys)
    else:
        relay = PeerMeteredRelay("127.0.0.1", "https://opencode.ai/zen/go/v1", oc_keys)
        grader_relay = relay

    models = [x.strip() for x in args.models.split(",") if x.strip()]
    arms = [x.strip() for x in args.arms.split(",") if x.strip()]
    res_dir = OUT_BASE / "results"
    res_dir.mkdir(parents=True, exist_ok=True)
    runs_dir = OUT_BASE / "runs"

    schedule = [
        {"cell_id": f"{args.tag}__{m}__{a}__{t}__r{r}", "model": m, "arm": a, "task": t, "rep": r, "deadline_s": args.deadline}
        for r in range(1, args.reps + 1) for t in TASKS for m in models for a in arms
    ]
    print(f"AMBIG PEERS tag={args.tag} cells={len(schedule)} workers={args.workers}", flush=True)
    results = []
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(run_cell, s, relay, is_mistral) for s in schedule]
            for f in concurrent.futures.as_completed(futs):
                results.append(f.result())
        results.sort(key=lambda x: (x["model"], x["arm"], x["task"], x["rep"]))
        (res_dir / f"cells_{args.tag}.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

        probes = {}
        for c in results:
            cid = c["cell_id"]
            ws = runs_dir / cid / "repo"
            probes[cid] = ps.probe_resumable_sync(ws) if c["task"] == "resumable-sync" else ps.probe_pluggable_widgets(ws)
        (res_dir / f"probes_{args.tag}.json").write_text(json.dumps(probes, indent=2), encoding="utf-8")

        bg.PORT = grader_relay.port
        rng = random.Random(20261225)
        order = list(results); rng.shuffle(order)
        grades = {}
        for i, c in enumerate(order, 1):
            sid = f"P{i:02d}"
            cid = c["cell_id"]
            diff_txt = bg.SCRUB_RE.sub("[HARNESS]", (runs_dir / cid / "diff.patch").read_text(errors="replace"))
            summary_txt = bg.SCRUB_RE.sub("[HARNESS]", (runs_dir / cid / "summary.txt").read_text(errors="replace"))
            try:
                g = bg.call_grader(c["task"], sid, diff_txt, summary_txt, probes[cid])
            except Exception as e:
                g = {"total": 0, "would_merge": "error", "error": str(e)}
            grades[cid] = {"blind_id": sid, "model": c["model"], "task": c["task"], "arm": c["arm"], "rep": c["rep"], **g}
            print(f"GRADE {sid} {cid}: {g.get('total')}/40 ({g.get('would_merge')})", flush=True)
        (res_dir / f"blind_grades_{args.tag}.json").write_text(json.dumps(grades, indent=2), encoding="utf-8")

        print(f"\n=== AMBIGUITY SUMMARY ({args.tag}) ===")
        by = defaultdict(list)
        for c in results:
            g = grades[c["cell_id"]]
            by[(c["model"], c["arm"])].append((float(g.get("total", 0)), c["tokens_total"], c["list_cost"], c["wall_s"]))
        for (m, a), rows in sorted(by.items()):
            print(f"  {m:22s} {a:15s} n={len(rows):2d} score={sum(r[0] for r in rows)/len(rows):5.2f}/40 tok={sum(r[1] for r in rows)/len(rows):8.0f} $={sum(r[2] for r in rows)/len(rows):.4f} w={sum(r[3] for r in rows)/len(rows):5.1f}s")
    finally:
        relay.stop()
        if grader_relay is not relay:
            grader_relay.stop()


if __name__ == "__main__":
    main()
