#!/usr/bin/env python3
"""Ambiguity-coding-bench runner for v0.6.20-rc (PR3 worktree) + Mistral + OpenCode.

Reuses exact starters, prompts, probe_submissions, and blind_grade rubric
from scratch/ambiguity-bench for apples-to-apples scoring (out of 40).
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
AMBIG_DIR = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/ambiguity-bench")
OUT_BASE = HERE / "ambiguity"

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(AMBIG_DIR))

from run_v0620_tb21 import GenericMeteredRelay, load_opencode_keys, OPENCODE_BIN, DEFAULT_V0620_REPO
import probe_submissions as ps
import blind_grade as bg
from run_3fam import PROMPTS, TASKS, REPO_STARTERS, WIDGETS_NM, patch_gnomon_surface


def prepare_workspace(cell_dir: Path, task: str) -> Path:
    ws = cell_dir / "repo"
    if cell_dir.exists():
        shutil.rmtree(cell_dir)
    cell_dir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(REPO_STARTERS / task, ws)
    subprocess.run(["git", "init", "-q"], cwd=ws, check=True)
    subprocess.run(["git", "add", "-A"], cwd=ws, check=True)
    subprocess.run(
        ["git", "-c", "user.name=bench", "-c", "user.email=bench@local", "commit", "-qm", "starter"],
        cwd=ws, check=True,
    )
    if task == "pluggable-widgets":
        subprocess.run(["cp", "-al", str(WIDGETS_NM), str(ws / "node_modules")], check=True)
    return ws


def run_cell(spec: dict, relay: GenericMeteredRelay, gnomon_js: str) -> dict:
    cell_id = spec["cell_id"]
    task = spec["task"]
    model = spec["model"]
    arm = spec["arm"]
    rep = spec["rep"]
    deadline_s = spec["deadline_s"]
    max_ctx = spec["max_ctx"]
    max_out = spec["max_out"]

    runs_dir = OUT_BASE / "runs"
    cell_dir = runs_dir / cell_id
    ws = prepare_workspace(cell_dir, task)
    home = cell_dir / "home"
    data = cell_dir / "data"
    state = cell_dir / "state"
    for d in (home, data, state):
        d.mkdir(parents=True, exist_ok=True)

    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": str(home),
        "XDG_CONFIG_HOME": str(home / ".config"),
        "XDG_DATA_HOME": str(data),
        "XDG_STATE_HOME": str(state),
        "LANG": "C.UTF-8",
        "TERM": "dumb",
        "GNOMON_NO_UPDATE_CHECK": "1",
        "GNOMON_DUMMY_KEY": "dummy",
    }

    prompt = PROMPTS[task]
    t0 = time.monotonic()
    stdout_path = cell_dir / "stdout.txt"
    stderr_path = cell_dir / "stderr.txt"
    summary_text = ""
    extra: dict = {}
    rc = -1

    try:
        if arm.startswith("gnomon"):
            init_cmd = ["node", gnomon_js, "init", "--external"]
            if arm == "gnomon_thorough":
                init_cmd += ["--preset", "thorough"]
            subprocess.run(init_cmd, cwd=ws, env=env, capture_output=True, text=True, timeout=60, check=True)
            sdirs = list(state.rglob("config.toml"))
            assert sdirs, f"External surface not found for {cell_id}"
            sdir = sdirs[0].parent
            url = f"http://127.0.0.1:{relay.port}/cell/{cell_id}/v1/chat/completions"
            patch_gnomon_surface(sdir, url, model, max_ctx, max_out, None)
            cp = sdir / "config.toml"
            cp.write_text(cp.read_text().replace('kind = "openai"', 'kind = "openai"\nsampling = "provider"'))
            with open(stdout_path, "w") as out_f, open(stderr_path, "w") as err_f:
                proc = subprocess.run(
                    [
                        "node", gnomon_js, "task", prompt,
                        "--role", "implement", "--yes", "--trust",
                        "--deadline", str(deadline_s), "--json", "--dir", str(ws),
                    ],
                    cwd=ws, env=env, stdout=out_f, stderr=err_f, timeout=deadline_s + 120,
                )
            rc = proc.returncode
            raw_out = stdout_path.read_text(errors="replace")
            idx = raw_out.find("{")
            if idx >= 0:
                j = json.loads(raw_out[idx:])
                summary_text = str(j.get("output") or "")
                extra["stop_reason"] = j.get("stop_reason")
        else:
            relay_base = f"http://127.0.0.1:{relay.port}/cell/{cell_id}/v1"
            oc_cfg = {
                "$schema": "https://opencode.ai/config.json",
                "permission": "allow",
                "autoupdate": False,
                "autoshare": False,
                "share": "manual",
                "provider": {
                    "mistral": {
                        "npm": "@ai-sdk/mistral",
                        "options": {"baseURL": relay_base, "apiKey": "placeholder-key"},
                        "models": {
                            model: {"name": model, "limit": {"context": max_ctx, "output": max_out}}
                        },
                    }
                },
            }
            cfg_file = cell_dir / "opencode.json"
            cfg_file.write_text(json.dumps(oc_cfg), encoding="utf-8")
            env["OPENCODE_CONFIG"] = str(cfg_file)
            env["OPENCODE_DISABLE_AUTOUPDATE"] = "1"
            env["OPENCODE_FAKE_VCS"] = "git"
            with open(stdout_path, "w") as out_f, open(stderr_path, "w") as err_f:
                proc = subprocess.run(
                    [str(OPENCODE_BIN), "run", "--pure", "--auto", "--print-logs", "-m", f"mistral/{model}", prompt],
                    cwd=ws, env=env, stdin=subprocess.DEVNULL, stdout=out_f, stderr=err_f, timeout=deadline_s + 120,
                )
            rc = proc.returncode
            summary_text = stdout_path.read_text(errors="replace")[-8000:]
    except subprocess.TimeoutExpired:
        rc = 124
        extra["timed_out"] = True
    except Exception as e:
        rc = 99
        extra["runner_error"] = f"{type(e).__name__}: {e}"

    wall_s = round(time.monotonic() - t0, 2)
    subprocess.run(["git", "add", "-N", "."], cwd=ws, capture_output=True)
    diff_full = subprocess.run(["git", "diff", "HEAD"], cwd=ws, capture_output=True, text=True).stdout
    (cell_dir / "summary.txt").write_text(summary_text, encoding="utf-8")
    (cell_dir / "diff.patch").write_text(diff_full, encoding="utf-8")
    with relay.lock:
        st = dict(relay.stats[cell_id])
    meta = {
        "cell_id": cell_id, "family": model, "model": model, "arm": arm, "task": task, "rep": rep,
        "rc": rc, "wall_s": wall_s, "diff_bytes": len(diff_full),
        "calls": st["calls"], "errors": st["errors"],
        "tokens_total": st["input_tokens"] + st["output_tokens"],
        "list_cost": round(st["list_cost"], 6),
        **extra,
    }
    (cell_dir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"DONE {cell_id} rc={rc} wall={wall_s}s diff={len(diff_full)}B tok={meta['tokens_total']}", flush=True)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--suite", choices=["mistral"], default="mistral")
    ap.add_argument("--models", default="mistral-large-4,mistral-5-flash")
    ap.add_argument("--arms", default="gnomon_default,gnomon_thorough,opencode")
    ap.add_argument("--reps", type=int, default=2)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--deadline", type=int, default=600)
    args = ap.parse_args()

    mk = os.environ.get("MISTRAL_API_KEY", "").strip()
    assert mk, "MISTRAL_API_KEY must be set in env memory"
    oc_keys = load_opencode_keys()
    assert oc_keys, "OpenCode Go key required for blind grading"

    gnomon_js = str(DEFAULT_V0620_REPO / "packages" / "gnomon-cli" / "gnomon.js")
    res_dir = OUT_BASE / "results"
    res_dir.mkdir(parents=True, exist_ok=True)
    runs_dir = OUT_BASE / "runs"

    relay = GenericMeteredRelay("127.0.0.1", "https://api.mistral.ai/v1", [mk])
    grader_relay = GenericMeteredRelay("127.0.0.1", "https://opencode.ai/zen/go/v1", oc_keys)

    models = [x.strip() for x in args.models.split(",") if x.strip()]
    arms = [x.strip() for x in args.arms.split(",") if x.strip()]
    schedule = []
    for rep in range(1, args.reps + 1):
        for task in TASKS:
            for m in models:
                for arm in arms:
                    schedule.append({
                        "cell_id": f"{m}__{arm}__{task}__r{rep}",
                        "model": m, "arm": arm, "task": task, "rep": rep,
                        "deadline_s": args.deadline, "max_ctx": 131072, "max_out": 16384,
                    })

    print(f"AMBIGUITY V0620 suite={args.suite} cells={len(schedule)} workers={args.workers}", flush=True)
    results = []
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(run_cell, s, relay, gnomon_js) for s in schedule]
            for f in concurrent.futures.as_completed(futs):
                results.append(f.result())
        results.sort(key=lambda x: (x["model"], x["arm"], x["task"], x["rep"]))
        (res_dir / f"cells_{args.suite}.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

        probes = {}
        for c in results:
            cid = c["cell_id"]
            ws = runs_dir / cid / "repo"
            probes[cid] = ps.probe_resumable_sync(ws) if c["task"] == "resumable-sync" else ps.probe_pluggable_widgets(ws)
        (res_dir / f"probes_{args.suite}.json").write_text(json.dumps(probes, indent=2), encoding="utf-8")

        bg.PORT = grader_relay.port
        rng = random.Random(20261224)
        order = list(results)
        rng.shuffle(order)
        grades = {}
        blind_map = {}
        for i, c in enumerate(order, 1):
            sid = f"M{i:02d}"
            cid = c["cell_id"]
            blind_map[sid] = cid
            diff_txt = bg.SCRUB_RE.sub("[HARNESS]", (runs_dir / cid / "diff.patch").read_text(errors="replace"))
            summary_txt = bg.SCRUB_RE.sub("[HARNESS]", (runs_dir / cid / "summary.txt").read_text(errors="replace"))
            try:
                g = bg.call_grader(c["task"], sid, diff_txt, summary_txt, probes[cid])
            except Exception as e:
                g = {"total": 0, "would_merge": "error", "error": str(e)}
            grades[cid] = {"blind_id": sid, "model": c["model"], "task": c["task"], "arm": c["arm"], "rep": c["rep"], **g}
            print(f"GRADE {sid} {cid}: {g.get('total')}/40 ({g.get('would_merge')})", flush=True)

        (res_dir / f"blind_map_{args.suite}.json").write_text(json.dumps(blind_map, indent=2), encoding="utf-8")
        (res_dir / f"blind_grades_{args.suite}.json").write_text(json.dumps(grades, indent=2), encoding="utf-8")

        print("\n=== AMBIGUITY SUMMARY ===")
        by_k = defaultdict(list)
        for c in results:
            g = grades[c["cell_id"]]
            by_k[(c["model"], c["arm"])].append((float(g.get("total", 0)), c["tokens_total"], c["list_cost"], c["wall_s"]))
        for (m, arm), rows in sorted(by_k.items()):
            avg_s = sum(r[0] for r in rows) / len(rows)
            avg_t = sum(r[1] for r in rows) / len(rows)
            avg_c = sum(r[2] for r in rows) / len(rows)
            avg_w = sum(r[3] for r in rows) / len(rows)
            print(f"  {m:22s} {arm:16s} n={len(rows):2d} score={avg_s:5.2f}/40 tok={avg_t:8.0f} $={avg_c:.4f} wall={avg_w:5.1f}s")
    finally:
        relay.stop()
        grader_relay.stop()


if __name__ == "__main__":
    main()
