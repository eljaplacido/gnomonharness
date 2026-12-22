#!/usr/bin/env python3
"""AgentLab 5-task suite runner (feature_dev + swe_real_lite) across ALL models & top harnesses."""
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
AGENTLAB_ROOT = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/agentlab")
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(AGENTLAB_ROOT))

from agentlab.tasks import load_task
from run_peers_suite import PeerMeteredRelay, run_host_peer_cmd, load_opencode_keys

TASKS = [
    "feature_dev/merge_ranges_tested",
    "feature_dev/retry_policy_tested",
    "feature_dev/todo_store_tested",
    "swe_real_lite/claim_json_parse",
    "swe_real_lite/semver_order",
]
OPENCODE_BIN = Path.home() / ".opencode" / "bin" / "opencode"


def run_opencode_host(model: str, relay_base_v1: str, ws: Path, cell_dir: Path, prompt: str, deadline_s: int, is_mistral: bool) -> int:
    prov_key = "mistral" if is_mistral else "relay"
    prov_npm = "@ai-sdk/mistral" if is_mistral else "@ai-sdk/openai-compatible"
    cfg = {
        "$schema": "https://opencode.ai/config.json",
        "permission": "allow",
        "autoupdate": False,
        "provider": {
            prov_key: {
                "npm": prov_npm,
                "options": {"baseURL": relay_base_v1, "apiKey": "placeholder-key"},
                "models": {model: {"name": model, "limit": {"context": 131072, "output": 16384}}},
            }
        },
    }
    cf = cell_dir / "opencode.json"
    cf.write_text(json.dumps(cfg))
    home = cell_dir / "home"; home.mkdir(parents=True, exist_ok=True)
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": str(home),
        "OPENCODE_CONFIG": str(cf),
        "OPENCODE_DISABLE_AUTOUPDATE": "1",
        "OPENCODE_FAKE_VCS": "git",
    }
    with open(cell_dir / "stdout.txt", "w") as out_f, open(cell_dir / "stderr.txt", "w") as err_f:
        try:
            p = subprocess.run([str(OPENCODE_BIN), "run", "--pure", "--auto", "-m", f"{prov_key}/{model}", prompt], cwd=ws, env=env, stdin=subprocess.DEVNULL, stdout=out_f, stderr=err_f, timeout=deadline_s + 60)
            return p.returncode
        except subprocess.TimeoutExpired:
            return 124


def run_cell(task_ref: str, spec_lvl: str, arm: str, model: str, is_mistral: bool, relay: PeerMeteredRelay, out_root: Path, deadline_s: int) -> dict:
    task = load_task(task_ref)
    prompt = task.prompt_for(spec_lvl)
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    t_slug = task_ref.replace("/", "__")
    cell_id = f"al__{arm}__{m_slug}__{t_slug}__{spec_lvl}"
    cell_dir = out_root / cell_id
    if cell_dir.exists():
        shutil.rmtree(cell_dir)
    ws = cell_dir / "ws"
    cell_dir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(task.seed_dir, ws)
    subprocess.run(["git", "init", "-q"], cwd=ws, check=True)
    subprocess.run(["git", "add", "-A"], cwd=ws, check=True)
    subprocess.run(["git", "-c", "user.name=bench", "-c", "user.email=bench@local", "commit", "-qm", "seed"], cwd=ws, check=True)

    relay_base_v1 = f"http://127.0.0.1:{relay.port}/cell/{cell_id}/v1"
    t0 = time.monotonic()
    if arm == "opencode":
        rc = run_opencode_host(model, relay_base_v1, ws, cell_dir, prompt, deadline_s, is_mistral)
    else:
        rc, _, _ = run_host_peer_cmd(arm, model, relay_base_v1, ws, cell_dir, prompt, deadline_s, is_mistral)
    wall_s = round(time.monotonic() - t0, 2)

    # Copy hidden tests into clean grading temp copy of workspace
    grade_ws = cell_dir / "grade_ws"
    shutil.copytree(ws, grade_ws, ignore=shutil.ignore_patterns(".git", "node_modules"))
    shutil.copytree(task.tests_dir, grade_ws / "_hidden_tests")
    pr = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "_hidden_tests"],
        cwd=grade_ws, capture_output=True, text=True, timeout=90,
        env={**os.environ, "PYTHONPATH": str(grade_ws)},
    )
    passed = 1 if pr.returncode == 0 else 0
    with relay.lock:
        s = dict(relay.stats[cell_id])
    valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
    return {
        "bench": "agentlab", "task": task_ref, "spec": spec_lvl, "arm": arm, "model": model,
        "valid": valid, "passed": passed if valid else 0, "rc": rc, "pytest_rc": pr.returncode,
        "calls": s["calls"], "errors": s["errors"],
        "tokens_total": s["input_tokens"] + s["output_tokens"],
        "list_cost": round(s["list_cost"], 6), "wall_s": wall_s,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upstream", choices=["mistral", "opencode"], required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--arms", default="gnomon_default,gnomon_thorough,opencode,oppi")
    ap.add_argument("--spec", default="standard")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--deadline", type=int, default=240)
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
    out_dir = HERE / "agentlab-results"
    out_root = out_dir / f"runs_{args.upstream}"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_jsonl = out_dir / args.out_name
    relay = PeerMeteredRelay("127.0.0.1", up_url, keys, rewrite_dev_to_sys=is_mistral)

    schedule = [(t, args.spec, arm, m) for t in TASKS for m in models for arm in arms]
    print(f"AGENTLAB up={args.upstream} models={models} arms={arms} tasks={len(TASKS)} spec={args.spec} total={len(schedule)}", flush=True)
    cells = []
    lock = threading.Lock()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(run_cell, t, sp, arm, m, is_mistral, relay, out_root, args.deadline) for (t, sp, arm, m) in schedule]
            for f in concurrent.futures.as_completed(futs):
                try:
                    rec = f.result()
                except Exception as e:
                    print(f"  AL_ERR: {type(e).__name__}: {e}", flush=True)
                    continue
                with lock:
                    cells.append(rec)
                    with out_jsonl.open("a", encoding="utf-8") as fp:
                        fp.write(json.dumps(rec) + "\n")
                    print(f"  {len(cells):3d}/{len(schedule)} {rec['arm']:15s} {rec['model'][:14]:14s} {rec['task'].split('/')[-1]:22s} v={rec['valid']} p={rec['passed']} c={rec['calls']:2d} tok={rec['tokens_total']:7d} $={rec['list_cost']:.4f} w={rec['wall_s']:5.1f}s", flush=True)
    finally:
        relay.stop()

    print(f"\n=== AGENTLAB SUMMARY ({args.upstream} / {args.spec}) ===")
    by = defaultdict(list)
    for c in cells: by[(c["model"], c["arm"])].append(c)
    for (m, arm), rs in sorted(by.items()):
        val = [c for c in rs if c["valid"]]
        sol = sum(c["passed"] for c in val)
        tok = sum(c["tokens_total"] for c in val) / max(1, len(val))
        cost = sum(c["list_cost"] for c in val) / max(1, len(val))
        wall = sum(c["wall_s"] for c in val) / max(1, len(val))
        print(f"  {m:22s} {arm:15s} valid={len(val):2d}/{len(rs):2d} solve={sol:2d}/{len(val):2d} ({100*sol/max(1,len(val)):5.1f}%) tok={tok:8.0f} $={cost:.4f} w={wall:5.1f}s")


if __name__ == "__main__":
    main()
