#!/usr/bin/env python3
"""S7: Paired 3-Attempt Coding Capability, Efficiency & Reliability Suite (gnomon v0.6.14 vs Bionic 0.1.4-1).

Runs on local Ollama `qwen3.6:35b` (digest 07d35212591fc277) routed through `benchmarks/kit/relay-meter.mjs`
so BOTH harnesses hit the exact same model weights and are independently wire-metered.

Benchmarks (18 tasks x 3 paired attempts x 2 harnesses = 108 trials):
  1. greenfield-spec  (10 Python specs from benchmarks/greenfield-spec/specs/, external pytest hidden tests)
  2. brownfield-hard  (8 hard multi-file Python/Node tasks from benchmarks/v068-ab/tasks_parallel.mjs, external hidden tests)

Analysis outputs:
  - raw/s7_cells.jsonl & raw/s7_cells.csv   (append-only per-cell records)
  - raw/s7_hlb_analysis.json                (exact HF Harness Leaderboard metrics via hlb_metrics.py)
  - raw/s7_kit_analysis.json & .txt         (exact gnomon bench kit via benchmarks/kit/analyze_paired.py)
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness_adapters import GNOMON_JS, REPO, run_bionic_cold, run_gnomon, setup_gnomon_repo
from hlb_metrics import score_hlb

OUT_DIR = Path(__file__).resolve().parent / "raw"
OUT_DIR.mkdir(parents=True, exist_ok=True)
RELAY_JS = REPO / "benchmarks/kit/relay-meter.mjs"
ANALYZE_PY = REPO / "benchmarks/kit/analyze_paired.py"

# Reference pricing table (Qwen3.6-35B / Qwen4-35B-A3B OpenRouter reference rate, $0.08/M in, $0.30/M out).
# Actual local spend is $0.00; reference USD lets us compute exact HF Harness Leaderboard cost_per_trial
# and Overall (70/30 Pareto) index identically to harness-hub/harness-leaderboard.
REF_PRICES = {
    "_date": "2026-12-19",
    "_note": "Reference API-equivalent USD for HF Overall Pareto index; actual local Ollama spend is $0.00",
    "qwen3.6:35b": {"input": 0.08, "cached_input": 0.02, "output": 0.30},
}


def load_greenfield_tasks() -> list[dict]:
    root = REPO / "benchmarks/greenfield-spec/specs"
    tasks = []
    for d in sorted(root.iterdir()):
        if not d.is_dir():
            continue
        prompt_p = d / "PROMPT.md"
        hidden_p = d / "test_hidden.py"
        if not (prompt_p.exists() and hidden_p.exists()):
            continue
        prompt = prompt_p.read_text().strip() + "\n\nVerify your implementation by running your unit tests before finishing."
        tasks.append({
            "benchmark": "greenfield-spec",
            "id": d.name,
            "lang": "python",
            "prompt": prompt,
            "files": {"README.md": f"# {d.name}\n"},
            "hidden_pytest": hidden_p.read_text(),
        })
    return tasks


def load_brownfield_tasks() -> list[dict]:
    script = (
        'import("./benchmarks/v068-ab/tasks_parallel.mjs").then(m => {'
        '  console.log(JSON.stringify(m.PARALLEL_TASKS));'
        '});'
    )
    raw = subprocess.check_output(["node", "-e", script], cwd=REPO, text=True)
    items = json.loads(raw)
    tasks = []
    for t in items:
        tasks.append({
            "benchmark": "brownfield-hard",
            "id": t["id"],
            "lang": t["lang"],
            "prompt": t["prompt"],
            "files": t["files"],
            "hidden_test": t["hiddenTest"],
        })
    return tasks


def init_task_workspace(work: Path, task: dict) -> None:
    work.mkdir(parents=True, exist_ok=True)
    for rel, content in task["files"].items():
        p = work / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
    subprocess.run(["git", "init", "-q", "."], cwd=work, check=True)
    subprocess.run(["git", "add", "-A"], cwd=work, check=True)
    subprocess.run(
        ["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"],
        cwd=work, check=True,
    )


def grade_task(work: Path, task: dict) -> dict:
    if task["benchmark"] == "greenfield-spec":
        # Run pytest on external hidden test file outside repo tree (PYTHONPATH=work)
        htmp = Path(tempfile.mkdtemp(prefix="grade-gf-"))
        try:
            test_file = htmp / f"test_hidden_{task['id']}.py"
            test_file.write_text(task["hidden_pytest"])
            env = dict(os.environ, PYTHONPATH=str(work))
            r = subprocess.run(
                [sys.executable, "-m", "pytest", "-q", "--tb=no", str(test_file)],
                cwd=work, env=env, capture_output=True, text=True, timeout=30,
            )
            out = (r.stdout or "") + "\n" + (r.stderr or "")
            passed = int(m.group(1)) if (m := re.search(r"(\d+)\s+passed", out)) else 0
            failed = int(m.group(1)) if (m := re.search(r"(\d+)\s+failed", out)) else 0
            errors = int(m.group(1)) if (m := re.search(r"(\d+)\s+error", out)) else 0
            total = passed + failed + errors
            if total == 0:
                # Count def test_ in hidden file as denominator
                total = max(1, len(re.findall(r"^def test_", task["hidden_pytest"], re.M)))
            solved = 1 if (r.returncode == 0 and passed > 0 and failed == 0 and errors == 0) else 0
            share = round(passed / total, 4) if total > 0 else 0.0
            return {"solved": solved, "passed": passed, "total": total, "hidden_share": share, "grade_rc": r.returncode}
        except subprocess.TimeoutExpired:
            return {"solved": 0, "passed": 0, "total": 1, "hidden_share": 0.0, "grade_rc": 124}
        finally:
            shutil.rmtree(htmp, ignore_errors=True)
    else:
        ht = task["hidden_test"]
        p = work / ht["filename"]
        p.write_text(ht["content"])
        try:
            r = subprocess.run(ht["cmd"], cwd=work, capture_output=True, text=True, timeout=30)
            out = (r.stdout or "") + "\n" + (r.stderr or "")
            m = re.search(r"PASS=(\d+)/(\d+)", out)
            if not m:
                return {"solved": 0, "passed": 0, "total": 1, "hidden_share": 0.0, "grade_rc": r.returncode}
            passed, total = int(m.group(1)), int(m.group(2))
            solved = 1 if (passed == total and r.returncode == 0) else 0
            return {"solved": solved, "passed": passed, "total": total, "hidden_share": round(passed / max(1, total), 4), "grade_rc": r.returncode}
        except subprocess.TimeoutExpired:
            return {"solved": 0, "passed": 0, "total": 1, "hidden_share": 0.0, "grade_rc": 124}
        finally:
            p.unlink(missing_ok=True)


class RelayMeter:
    def __init__(self, upstream: str, log_dir: Path, prices_path: Path, listen_port: int = 14010, counter_port: int = 14019):
        self.listen_port = listen_port
        self.counter_port = counter_port
        self.log_dir = log_dir
        self.log_dir.mkdir(parents=True, exist_ok=True)
        env = dict(os.environ)
        env["RELAY_UPSTREAM"] = upstream
        env["RELAY_LISTEN"] = f"127.0.0.1:{listen_port}"
        env["RELAY_COUNTERS"] = f"127.0.0.1:{counter_port}"
        env["RELAY_LOG_DIR"] = str(log_dir)
        env["RELAY_PRICES"] = str(prices_path)
        env["RELAY_INCLUDE_USAGE"] = "1"
        self.proc = subprocess.Popen(
            ["node", str(RELAY_JS)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True
        )
        # Wait for counters endpoint
        for _ in range(50):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{counter_port}/counters", timeout=1) as r:
                    if r.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("relay-meter failed to start")

    def set_cell(self, cell_id: str | None) -> None:
        url = f"http://127.0.0.1:{self.counter_port}/cell" + (f"?id={cell_id}" if cell_id else "")
        req = urllib.request.Request(url, method="POST", data=b"")
        with urllib.request.urlopen(req, timeout=5) as r:
            r.read()

    def counters(self) -> dict:
        with urllib.request.urlopen(f"http://127.0.0.1:{self.counter_port}/counters", timeout=5) as r:
            return json.loads(r.read().decode())

    def cell_model_seconds(self, cell_id: str) -> float:
        p = self.log_dir / "calls.jsonl"
        if not p.exists():
            return 0.0
        total_ms = 0.0
        for line in p.read_text().splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
                if rec.get("cell") == cell_id and isinstance(rec.get("ms"), (int, float)):
                    total_ms += rec["ms"]
            except Exception:
                pass
        return round(total_ms / 1000.0, 3)

    def stop(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="qwen3.6:35b")
    parser.add_argument("--attempts", type=int, default=3)
    parser.add_argument("--deadline", type=int, default=180)
    parser.add_argument("--benchmarks", default="greenfield-spec,brownfield-hard")
    parser.add_argument("--limit-per-bench", type=int, default=0)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    wanted = [x.strip() for x in args.benchmarks.split(",") if x.strip()]
    tasks = []
    if "greenfield-spec" in wanted:
        gf = load_greenfield_tasks()
        tasks.extend(gf[:args.limit_per_bench] if args.limit_per_bench else gf)
    if "brownfield-hard" in wanted:
        bf = load_brownfield_tasks()
        tasks.extend(bf[:args.limit_per_bench] if args.limit_per_bench else bf)

    jsonl_path = OUT_DIR / "s7_cells.jsonl"
    csv_path = OUT_DIR / "s7_cells.csv"
    done_keys = set()
    existing_cells = []
    if args.resume and jsonl_path.exists():
        for ln in jsonl_path.read_text().splitlines():
            if ln.strip():
                c = json.loads(ln)
                existing_cells.append(c)
                done_keys.add((c["benchmark"], c["task"], c["wave"], c["arm"]))
    else:
        jsonl_path.unlink(missing_ok=True)

    prices_path = OUT_DIR / "ref_prices.json"
    prices_path.write_text(json.dumps(REF_PRICES, indent=2) + "\n")
    relay = RelayMeter("http://127.0.0.1:11434", OUT_DIR / "relay_logs", prices_path)

    def _sig(signum, frame):
        relay.stop()
        raise SystemExit(128 + signum)
    signal.signal(signal.SIGTERM, _sig)
    signal.signal(signal.SIGINT, _sig)

    print(f"=== S7 Paired Capability Suite: {len(tasks)} tasks x {args.attempts} attempts x 2 arms ({len(tasks)*args.attempts*2} cells) ===", flush=True)
    print(f"    model={args.model} deadline={args.deadline}s relay=127.0.0.1:{relay.listen_port}", flush=True)

    cells = list(existing_cells)
    wave_counter = 0
    try:
        for attempt in range(1, args.attempts + 1):
            for t_idx, task in enumerate(tasks):
                wave_counter += 1
                wave_id = f"a{attempt}"
                # Alternate arm order across waves to neutralize thermal/KV-cache order bias
                order = ["gnomon", "bionic"] if (wave_counter % 2 == 1) else ["bionic", "gnomon"]
                for arm in order:
                    key = (task["benchmark"], task["id"], wave_id, arm)
                    if key in done_keys:
                        continue
                    cell_id = f"{task['benchmark']}__{task['id']}__{wave_id}__{arm}"
                    tmp = Path(tempfile.mkdtemp(prefix=f"s7-{arm}-"))
                    try:
                        work = tmp / "work"
                        home = tmp / "home"
                        init_task_workspace(work, task)
                        relay.set_cell(cell_id)
                        t0 = time.monotonic()
                        if arm == "gnomon":
                            env = setup_gnomon_repo(
                                work, home, f"http://127.0.0.1:{relay.listen_port}/v1/chat/completions",
                                model=args.model, audit_enabled=True,
                            )
                            res = run_gnomon(
                                work, env, task["prompt"],
                                yes=True, trust=True,
                                deadline=max(30, args.deadline - 10),
                                timeout=args.deadline + 15,
                            )
                            rec = res["record"] or {}
                            stop_reason = str(rec.get("stop_reason", "timeout" if res["timed_out"] else "unknown"))
                            agent_s = round(res["elapsed_ms"] / 1000.0, 2)
                            startup_s = 0.0
                            rc = res["exit"]
                        else:
                            res = run_bionic_cold(
                                work, tmp / "broot", home,
                                f"http://127.0.0.1:{relay.listen_port}/v1",
                                task["prompt"], model=args.model,
                                bypass_permissions=True, unknown_error_retry=3,
                                timeout=args.deadline, reasoning_effort="low",
                            )
                            agent_s = round(res["elapsed_ms"] / 1000.0, 2)
                            startup_s = round(res["startup_ms"] / 1000.0, 2)
                            if res["timed_out"]:
                                stop_reason = "timeout"
                            elif res["agent_error"]:
                                stop_reason = "agent_error"
                            elif res["transport_error"]:
                                stop_reason = "transport_error"
                            else:
                                stop_reason = "answered"
                            rc = res["exit"]
                        relay.set_cell(None)

                        # Grade strictly from external hidden tests
                        grade = grade_task(work, task)
                        c_all = relay.counters()["cells"].get(cell_id, {})
                        in_unc = int(c_all.get("input_uncached", 0))
                        in_cac = int(c_all.get("input_cached", 0))
                        out_tok = int(c_all.get("output", 0))
                        tot_tok = in_unc + in_cac + out_tok
                        calls = int(c_all.get("model_calls", 0))
                        with_u = int(c_all.get("responses_with_usage", 0))
                        ref_usd = float(c_all.get("usd", 0.0))
                        if ref_usd == 0.0 and tot_tok > 0:
                            ref_usd = (in_unc * 0.08 + in_cac * 0.02 + out_tok * 0.30) / 1e6
                        model_s = relay.cell_model_seconds(cell_id)
                        valid = 1 if (calls >= 1 and with_u >= 1) else 0

                        row = {
                            "benchmark": task["benchmark"],
                            "task": task["id"],
                            "task_uid": f"{task['benchmark']}/{task['id']}",
                            "wave": wave_id,
                            "attempt": attempt,
                            "arm": arm,
                            "valid": valid,
                            "solved": grade["solved"] if valid else 0,
                            "hidden_share": grade["hidden_share"] if valid else 0.0,
                            "passed": grade["passed"],
                            "total": grade["total"],
                            "stop_reason": stop_reason,
                            "exit": rc,
                            "calls": calls,
                            "responses_with_usage": with_u,
                            "prompt_tokens": in_unc + in_cac,
                            "cached_tokens": in_cac,
                            "completion_tokens": out_tok,
                            "tokens_total": tot_tok,
                            "ref_usd": round(ref_usd, 6),
                            "model_s": model_s,
                            "agent_s": agent_s,
                            "daemon_startup_s": startup_s,
                        }
                        cells.append(row)
                        with jsonl_path.open("a") as fp:
                            fp.write(json.dumps(row) + "\n")
                        tag = "PASS" if row["solved"] else ("INVL" if not valid else "FAIL")
                        print(
                            f"  [{len(cells):3d}/{len(tasks)*args.attempts*2}] {tag} {arm:6s} {row['task_uid']:36s} {wave_id} "
                            f"({row['passed']}/{row['total']}) calls={calls:2d} tok={tot_tok:7d} "
                            f"wall={agent_s:5.1f}s mod={model_s:5.1f}s stop={stop_reason}",
                            flush=True,
                        )
                    finally:
                        shutil.rmtree(tmp, ignore_errors=True)
    finally:
        relay.stop()

    # Write CSV compatible with benchmarks/kit/analyze_paired.py
    with csv_path.open("w", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=["task", "wave", "arm", "valid", "solved", "hidden_share", "usd"])
        w.writeheader()
        for c in cells:
            w.writerow({
                "task": c["task_uid"], "wave": c["wave"], "arm": c["arm"],
                "valid": c["valid"], "solved": c["solved"],
                "hidden_share": c["hidden_share"], "usd": c["ref_usd"],
            })

    # 1. Exact HF Harness Leaderboard analysis
    hlb = score_hlb(cells, seed=20261219)
    (OUT_DIR / "s7_hlb_analysis.json").write_text(json.dumps(hlb, indent=2) + "\n")

    # 2. Exact gnomon bench kit analysis
    kit_out = OUT_DIR / "s7_kit_analysis.json"
    kit_txt = OUT_DIR / "s7_kit_analysis.txt"
    p = subprocess.run(
        [sys.executable, str(ANALYZE_PY), str(csv_path), "--baseline", "bionic", "--margin", "0.10", "--seed", "20261219", "--json", str(kit_out)],
        capture_output=True, text=True,
    )
    kit_txt.write_text(p.stdout + ("\n" + p.stderr if p.stderr else ""))
    print("\n=== HF Harness Leaderboard Metrics ===")
    print(json.dumps(hlb, indent=2))
    print("\n=== Gnomon Kit Paired Analysis ===")
    print(p.stdout)


if __name__ == "__main__":
    main()
