#!/usr/bin/env python3
"""S8: Real Terminal-Bench 2.1 Dockerized Head-to-Head Suite (gnomon v0.6.14 vs Bionic 0.1.4-1).

Supports 3 parallel worker lanes (each with its own independent OpenCode Go key + `oc_relay.mjs`
bound strictly to the Docker bridge gateway, NEVER exposing keys to containers or logs).
Runs oracle-verified arm64 Terminal-Bench 2.1 Docker containers with zero contamination
(/tests copied ONLY after the agent finishes) and scores identically to HF Harness Leaderboard.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness_adapters import BIONIC_APP, REPO
from hlb_metrics import score_hlb

OUT_DIR = Path(__file__).resolve().parent / "raw"
OUT_DIR.mkdir(parents=True, exist_ok=True)
TB21_TASKS_DIR = Path(os.environ.get("TB21_TASKS_DIR", str(Path.home() / "terminal-bench-2-1/tasks")))
BIONIC_RUNNER = Path(os.environ.get("BIONIC_RUNNER", str(BIONIC_APP.parent / "bionic_runner.py")))
NODE_DIR = Path(os.environ.get("NODE_DIR", str(Path(shutil.which("node") or "/usr/bin/node").resolve().parents[1])))
OC_RELAY_JS = Path(__file__).resolve().parent / "oc_relay.mjs"
ANALYZE_PY = REPO / "benchmarks/kit/analyze_paired.py"

ORACLE_VERIFIED_TB21 = [
    "git-leak-recovery",
    "regex-log",
    "log-summary-date-ranges",
    "openssl-selfsigned-cert",
    "sqlite-db-truncate",
    "cancel-async-tasks",
    "vulnerable-secret",
    "sanitize-git-repo",
    "nginx-request-logging",
    "multi-source-data-merger",
]

# Exact HF Harness Leaderboard reference provider list prices (hlb/data/models.json, 2026-12-19):
#   deepseek-v4.1-flash      -> DeepInfra ($0.20 in / $0.006 cached / $0.60 out)
#   glm-5.3-flash            -> Baseten/Zai ($0.15 in / $0.03 cached / $0.50 out)
#   Qwen/Qwen4-35B-A3B-FP8   -> HF reference ($0.018743 in / $0.003749 cached / $0.062476 out)
HF_PRICES = {
    "_date": "2026-12-19",
    "_source": "harness-hub/harness-leaderboard hlb/data/models.json reference provider pricing (notional USD for HF Pareto index)",
    "deepseek-v4.1-flash": {"input": 0.20, "cached_input": 0.006, "output": 0.60},
    "glm-5.3-flash": {"input": 0.15, "cached_input": 0.03, "output": 0.50},
    "Qwen/Qwen4-35B-A3B-FP8": {"input": 0.018743, "cached_input": 0.003749, "output": 0.062476},
}


def docker_gateway() -> str:
    return subprocess.check_output(
        ["docker", "network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"],
        text=True,
    ).strip()


class LaneRelay:
    """Dedicated per-lane host relay (isolates per-cell traffic and key)."""

    def __init__(
        self,
        lane_id: int,
        upstream: str,
        bind_host: str,
        listen_port: int,
        counter_port: int,
        key_env_name: str,
        prices_path: Path,
        log_dir: Path,
        effort: str = "low",
        max_tokens: int = 16384,
    ):
        self.lane_id = lane_id
        self.bind_host = bind_host
        self.listen_port = listen_port
        self.counter_port = counter_port
        env = dict(os.environ)
        env["RELAY_UPSTREAM"] = upstream
        env["RELAY_LISTEN"] = f"{bind_host}:{listen_port}"
        env["RELAY_COUNTERS"] = f"127.0.0.1:{counter_port}"
        if key_env_name:
            env["RELAY_KEY_ENV"] = key_env_name
        else:
            env.pop("RELAY_KEY_ENV", None)
        env["RELAY_PRICES"] = str(prices_path)
        env["RELAY_LOG_DIR"] = str(log_dir / f"lane_{lane_id}")
        env["RELAY_FORCE_EFFORT"] = effort
        env["RELAY_FORCE_MAX_TOKENS"] = str(max_tokens)
        self.proc = subprocess.Popen(
            ["node", str(OC_RELAY_JS)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True
        )
        for _ in range(50):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{counter_port}/counters", timeout=1) as r:
                    if r.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError(f"oc_relay lane {lane_id} failed to start")

    def set_cell(self, cell_id: str | None) -> None:
        url = f"http://127.0.0.1:{self.counter_port}/cell" + (f"?id={cell_id}" if cell_id else "")
        req = urllib.request.Request(url, method="POST", data=b"")
        with urllib.request.urlopen(req, timeout=5) as r:
            r.read()

    def cell_counters(self, cell_id: str) -> dict:
        with urllib.request.urlopen(f"http://127.0.0.1:{self.counter_port}/counters", timeout=5) as r:
            return json.loads(r.read().decode()).get("cells", {}).get(cell_id, {})

    def stop(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def run_tb21_cell(task_id: str, arm: str, attempt: int, model: str, effort: str, deadline: int, relay: LaneRelay, context_window: int = 131072, max_tokens: int = 16384) -> dict:
    td = TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text()
    m_slug = model.replace("/", "_").replace(":", "_")
    cell_id = f"tb21_{m_slug}__{task_id}__a{attempt}__{arm}"
    cname = f"tb365-{relay.lane_id}-{task_id[:14]}-a{attempt}-{arm}-{int(time.time()*10) % 10000}"

    mounts = []
    if arm == "gnomon":
        mounts += ["-v", f"{NODE_DIR}:/opt/node:ro", "-v", f"{REPO}:/opt/gnomon:ro"]
    else:
        mounts += ["-v", f"{BIONIC_APP}:/opt/bionic/app:ro", "-v", f"{BIONIC_RUNNER}:/opt/bionic/runner.py:ro"]

    subprocess.run(
        ["docker", "run", "-d", "--name", cname, "--network", "bridge", *mounts, img, "sleep", "900"],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix=f"tb365-{arm}-"))
    try:
        inst_local = tmp / "instruction.txt"
        inst_local.write_text(instruction)
        subprocess.run(["docker", "cp", str(inst_local), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)

        # Prep container before agent clock starts (mirrors Harbor install())
        if arm == "bionic":
            prep_cmd = (
                'libs="$(ldconfig -p 2>/dev/null || true)"; missing=""; '
                'case "$libs" in *libatomic.so.1*) ;; *) missing="$missing libatomic1" ;; esac; '
                'case "$libs" in *libgomp.so.1*) ;; *) missing="$missing libgomp1" ;; esac; '
                'command -v python3 >/dev/null 2>&1 || missing="$missing python3"; '
                'if [ -n "$missing" ]; then DEBIAN_FRONTEND=noninteractive apt-get update -qq && apt-get install -y -qq --no-install-recommends $missing >/dev/null 2>&1; fi; '
                'mkdir -p /tmp/hlb-bionic /logs/agent; ln -sfn /opt/bionic/app /tmp/hlb-bionic/app; '
                'cp /tmp/hlb-instruction.txt /tmp/hlb-bionic/instruction.txt'
            )
            subprocess.run(["docker", "exec", cname, "bash", "-lc", prep_cmd], check=True, capture_output=True, text=True, timeout=180)
            cfg = {
                "base_url": f"http://{relay.bind_host}:{relay.listen_port}/v1",
                "model": model,
                "context_window": context_window,
                "max_output_tokens": max_tokens,
                "vision": False,
                "reasoning_effort": effort,
                "web_search": False,
                "exploration_subagent": True,
            }
            cfg_local = tmp / "config.json"
            cfg_local.write_text(json.dumps(cfg))
            subprocess.run(["docker", "cp", str(cfg_local), f"{cname}:/tmp/hlb-bionic/config.json"], check=True, capture_output=True)
        else:
            prep_js = f"""
const fs = require("node:fs");
const {{ execFileSync }} = require("node:child_process");
const env = {{ ...process.env, PATH: "/opt/node/bin:" + (process.env.PATH || ""), HOME: "/tmp/hlb-gnomon-home", XDG_CONFIG_HOME: "/tmp/hlb-gnomon-home/.config", XDG_DATA_HOME: "/tmp/hlb-gnomon-home/.local/share" }};
fs.mkdirSync("/tmp/hlb-gnomon-home", {{ recursive: true }});
fs.mkdirSync("/logs/agent", {{ recursive: true }});
execFileSync("/opt/node/bin/node", ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify"], {{ env, stdio: "pipe" }});
let t = fs.readFileSync(".gnomon/config.toml", "utf8");
t = t.replace(/url\\s*=\\s*"http:\\/\\/127\\.0\\.0\\.1:11434\\/api\\/chat"\\s*\\nkind\\s*=\\s*"ollama"/, 'url = "http://{relay.bind_host}:{relay.listen_port}/v1/chat/completions"\\nkind = "openai"');
t = t.replace(/(\\[audit\\][^\\[]*?)enabled\\s*=\\s*false/s, "$1enabled = true");
t = t.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
t = t.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = {context_window}");
t = t.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = {max_tokens}");
fs.writeFileSync(".gnomon/config.toml", t);
// Equal container permissions (ADAPTER-RECIPE §3): match Bionic's dangerouslyBypassPermissions=true
// inside the disposable TB 2.1 Docker sandbox using gnomon's documented container profile + level="off".
let pol = fs.readFileSync(".gnomon/policy.toml", "utf8");
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)level\\s*=\\s*"[^"]*"/s, '$1level = "off"\\nprofile = "container"');
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)network\\s*=\\s*false/s, "$1network = true");
fs.writeFileSync(".gnomon/policy.toml", pol);
for (const rel of [".gnomon/roles.toml", ".gnomon/profiles/local_first.toml"]) {{
  if (fs.existsSync(rel)) {{
    let rt = fs.readFileSync(rel, "utf8");
    rt = rt.replace(/model\\s*=\\s*"[^"]*"/g, 'model = "{model}"');
    rt = rt.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 80");
    fs.writeFileSync(rel, rt);
  }}
}}
"""
            prep_local = tmp / "prep_gn.cjs"
            prep_local.write_text(prep_js)
            subprocess.run(["docker", "cp", str(prep_local), f"{cname}:/tmp/prep_gn.cjs"], check=True, capture_output=True)
            subprocess.run(["docker", "exec", cname, "/opt/node/bin/node", "/tmp/prep_gn.cjs"], check=True, capture_output=True, text=True, timeout=90)

        # Metered agent phase
        relay.set_cell(cell_id)
        t0 = time.monotonic()
        timed_out = False
        if arm == "gnomon":
            run_cmd = (
                f'export PATH="/opt/node/bin:$PATH" HOME="/tmp/hlb-gnomon-home" '
                f'XDG_CONFIG_HOME="/tmp/hlb-gnomon-home/.config" XDG_DATA_HOME="/tmp/hlb-gnomon-home/.local/share"; '
                f'INSTR="$(cat /tmp/hlb-instruction.txt)"; '
                f'/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js task "$INSTR" '
                f'--yes --trust --json --effort {effort} --deadline {max(30, deadline - 10)} '
                f'>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err; '
                f'rc=$?; '
                f'mv .gnomon /logs/agent/surface 2>/dev/null || true; '
                f'mv .gnomon-audit /logs/agent/audit 2>/dev/null || true; '
                f'exit $rc'
            )
        else:
            run_cmd = (
                'export HLB_BIONIC_API_KEY="placeholder-key"; '
                'python3 /opt/bionic/runner.py --root /tmp/hlb-bionic --logs /logs/agent '
                '>/logs/agent/runner.out 2>/logs/agent/runner.err'
            )

        try:
            ar = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", run_cmd],
                capture_output=True, text=True, timeout=deadline + 15,
            )
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
            if arm == "gnomon":
                subprocess.run(["docker", "exec", cname, "bash", "-lc", "rm -rf .gnomon .gnomon-audit"], capture_output=True)
            else:
                subprocess.run(["docker", "exec", cname, "bash", "-lc", "python3 /opt/bionic/runner.py --root /tmp/hlb-bionic --cleanup || true"], capture_output=True)

        agent_s = round(time.monotonic() - t0, 2)
        relay.set_cell(None)

        stop_reason = "timeout" if timed_out else ("answered" if rc == 0 else f"exit_{rc}")
        if arm == "gnomon" and not timed_out:
            gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
            try:
                stop_reason = str(json.loads(gj.stdout).get("stop_reason", stop_reason))
            except Exception:
                pass

        # Zero-contamination verification: copy /tests ONLY after agent exits!
        subprocess.run(["docker", "cp", str(td / "tests"), f"{cname}:/tests"], check=True, capture_output=True)
        try:
            vr = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", "mkdir -p /logs/verifier && bash /tests/test.sh >/logs/verifier/test.log 2>&1; cat /logs/verifier/reward.txt 2>/dev/null || echo 0"],
                capture_output=True, text=True, timeout=180,
            )
            rew_txt = vr.stdout.strip().splitlines()[-1].strip() if vr.stdout.strip() else "0"
            try:
                reward = 1 if float(rew_txt) >= 1.0 else 0
            except ValueError:
                reward = 0
        except subprocess.TimeoutExpired:
            reward = 0
            if stop_reason == "answered":
                stop_reason = "verifier_timeout"

        c_all = relay.cell_counters(cell_id)
        in_unc = int(c_all.get("input_uncached", 0))
        in_cac = int(c_all.get("input_cached", 0))
        out_tok = int(c_all.get("output", 0))
        tot_tok = in_unc + in_cac + out_tok
        calls = int(c_all.get("model_calls", 0))
        with_u = int(c_all.get("responses_with_usage", 0))
        ref_usd = float(c_all.get("usd", 0.0))
        model_s = round(float(c_all.get("model_ms", 0.0)) / 1000.0, 2)
        valid = 1 if (calls >= 1 and with_u >= 1) else 0

        return {
            "benchmark": f"terminal-bench-2.1:{model}",
            "model": model,
            "effort": effort,
            "task": task_id,
            "task_uid": f"tb21/{model}/{task_id}",
            "wave": f"a{attempt}",
            "attempt": attempt,
            "arm": arm,
            "valid": valid,
            "solved": reward if valid else 0,
            "hidden_share": float(reward) if valid else 0.0,
            "passed": reward,
            "total": 1,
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
        }
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", default="deepseek-v4.1-flash,glm-5.3-flash")
    parser.add_argument("--effort", default="low")
    parser.add_argument("--attempts", type=int, default=3)
    parser.add_argument("--deadline", type=int, default=240)
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--tasks", default="", help="Comma-separated explicit task list (overrides --limit)")
    parser.add_argument("--lanes", type=int, default=3)
    parser.add_argument("--port-base", type=int, default=14120)
    parser.add_argument("--upstream", default="https://opencode.ai/zen/go/v1")
    parser.add_argument("--no-key", action="store_true", help="Upstream does not require OC_KEY_* auth")
    parser.add_argument("--context-window", type=int, default=131072)
    parser.add_argument("--max-tokens", type=int, default=16384)
    parser.add_argument("--tag", default="s8_tb21")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    models = [m.strip() for m in args.models.split(",") if m.strip()]
    if args.tasks.strip():
        tasks = [t.strip() for t in args.tasks.split(",") if t.strip()]
    else:
        tasks = ORACLE_VERIFIED_TB21[: args.limit]
    gw = docker_gateway()
    prices_path = OUT_DIR / "hf_prices.json"
    prices_path.write_text(json.dumps(HF_PRICES, indent=2) + "\n")

    if args.no_key:
        key_vars = ["" for _ in range(args.lanes)]
    else:
        avail_keys = [f"OC_KEY_{k}" for k in range(1, 16) if os.environ.get(f"OC_KEY_{k}")]
        if not avail_keys:
            raise RuntimeError("Missing env var OC_KEY_1 (no OC_KEY_* found)")
        key_vars = [avail_keys[i % len(avail_keys)] for i in range(args.lanes)]

    relays = [
        LaneRelay(
            i, args.upstream, gw,
            args.port_base + i, args.port_base + 100 + i, key_vars[i],
            prices_path, OUT_DIR / f"{args.tag}_relay_logs", effort=args.effort, max_tokens=args.max_tokens,
        )
        for i in range(args.lanes)
    ]

    jsonl_path = OUT_DIR / f"{args.tag}_cells.jsonl"
    csv_path = OUT_DIR / f"{args.tag}_cells.csv"
    cells = []
    done_keys = set()
    if args.resume and jsonl_path.exists():
        for ln in jsonl_path.read_text().splitlines():
            if ln.strip():
                c = json.loads(ln)
                cells.append(c)
                done_keys.add((c["model"], c["task"], c["wave"], c["arm"]))
    else:
        jsonl_path.unlink(missing_ok=True)

    # Build paired work queue: each unit is ONE paired (model, task, attempt) wave so both arms run on the SAME lane back-to-back!
    waves = []
    w_idx = 0
    for model in models:
        for attempt in range(1, args.attempts + 1):
            for t in tasks:
                w_idx += 1
                waves.append((w_idx, model, t, attempt))

    total_cells = len(waves) * 2
    lock = threading.Lock()
    print(f"=== S8 Terminal-Bench 2.1 ({args.lanes} parallel lanes): {len(models)} models x {len(tasks)} tasks x {args.attempts} attempts x 2 arms = {total_cells} cells ===", flush=True)

    def _sig(signum, frame):
        for r in relays:
            r.stop()
        raise SystemExit(128 + signum)
    signal.signal(signal.SIGTERM, _sig)
    signal.signal(signal.SIGINT, _sig)

    lane_queues = [[] for _ in range(args.lanes)]
    for idx, w in enumerate(waves):
        lane_queues[idx % args.lanes].append(w)

    def run_lane(lane_id: int):
        relay = relays[lane_id]
        for w_idx, model, task_id, attempt in lane_queues[lane_id]:
            order = ["gnomon", "bionic"] if (w_idx % 2 == 1) else ["bionic", "gnomon"]
            for arm in order:
                if (model, task_id, f"a{attempt}", arm) in done_keys:
                    continue
                row = run_tb21_cell(task_id, arm, attempt, model, args.effort, args.deadline, relay, context_window=args.context_window, max_tokens=args.max_tokens)
                with lock:
                    cells.append(row)
                    with jsonl_path.open("a") as fp:
                        fp.write(json.dumps(row) + "\n")
                    tag = "PASS" if row["solved"] else ("INVL" if not row["valid"] else "FAIL")
                    print(
                        f"  [L{lane_id} {len(cells):3d}/{total_cells}] {tag} {arm:6s} {model:19s} {task_id:26s} a{attempt} "
                        f"calls={row['calls']:2d} tok={row['tokens_total']:7d} ${row['ref_usd']:.4f} wall={row['agent_s']:5.1f}s mod={row['model_s']:5.1f}s stop={row['stop_reason']}",
                        flush=True,
                    )

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = [ex.submit(run_lane, i) for i in range(args.lanes)]
            for f in futs:
                f.result()
    finally:
        for r in relays:
            r.stop()

    with csv_path.open("w", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=["task", "wave", "arm", "valid", "solved", "hidden_share", "usd"])
        w.writeheader()
        for c in cells:
            w.writerow({
                "task": c["task_uid"], "wave": c["wave"], "arm": c["arm"],
                "valid": c["valid"], "solved": c["solved"],
                "hidden_share": c["hidden_share"], "usd": c["ref_usd"],
            })

    hlb = score_hlb(cells, seed=20261219)
    (OUT_DIR / f"{args.tag}_hlb_analysis.json").write_text(json.dumps(hlb, indent=2) + "\n")
    p = subprocess.run(
        [sys.executable, str(ANALYZE_PY), str(csv_path), "--baseline", "bionic", "--margin", "0.10", "--seed", "20261219", "--json", str(OUT_DIR / f"{args.tag}_kit_analysis.json")],
        capture_output=True, text=True,
    )
    (OUT_DIR / f"{args.tag}_kit_analysis.txt").write_text(p.stdout + ("\n" + p.stderr if p.stderr else ""))
    print("\n=== S8 Terminal-Bench 2.1 HF Leaderboard Metrics ===")
    print(json.dumps(hlb, indent=2))
    print("\n=== S8 Gnomon Kit Paired Analysis ===")
    print(p.stdout)


if __name__ == "__main__":
    main()
