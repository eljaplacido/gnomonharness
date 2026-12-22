#!/usr/bin/env python3
"""Suite B: Deep-SWE v1.1 native ARM64 slice runner (oracle-first + paired harness eval).

Uses exact task.toml [[verifier.collect]] command:
  cd /app && mkdir -p /logs/artifacts && git config --global --add safe.directory /app && git diff --binary <BASE_SHA> HEAD > /logs/artifacts/model.patch
and grades model.patch inside a FRESH, CLEAN verifier container running bash /tests/test.sh.
"""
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
import uuid
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from run_v0620_tb21 import (
    DEFAULT_V0619_REPO,
    DEFAULT_V0620_REPO,
    GenericMeteredRelay,
    NODE_DIR,
    docker_gateway,
    load_opencode_keys,
)

DEEP_SWE_TASKS = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/deep-swe/tasks")
OUT_DIR = HERE / "deep-swe-results"

TASK_SPECS = {
    "cattrs-partial-structuring-recovery": ("deepswe-arm64-cattrs:latest", "6bc4708fb9b2ac52d9a18997e923da6a58916102", "python"),
    "dateutil-rfc5545-timezone-interop": ("deepswe-arm64-dateutil:latest", "c981f9c7aa91b83cc9bd33a09ecee9e751b06e8d", "python"),
    "fastapi-implicit-head-options": ("deepswe-arm64-fastapi:latest", "11614be9021aa4ac078d4d0693a8b5250a1010d8", "python"),
    "clack-async-autocomplete-options": ("deepswe-arm64-clack:latest", "8a96e2dcd7f821d1250b58cf71c327679f94de25", "typescript"),
    "expr-try-catch-errors": ("deepswe-arm64-expr:latest", "851b241a301f7c74646e65e4009c69cf290993a8", "go"),
    "fd-deterministic-multi-key-sorting": ("deepswe-arm64-fd:latest", "227883606023d62275fb48701aeac90f2b604143", "rust"),
}


def verify_patch_in_fresh_container(task_id: str, patch_bytes: bytes, timeout_s: int = 420) -> dict:
    img, _base_sha, _lang = TASK_SPECS[task_id]
    tests_dir = DEEP_SWE_TASKS / task_id / "tests"
    vname = f"dsver-{task_id[:12]}-{uuid.uuid4().hex[:6]}"
    tmp = Path(tempfile.mkdtemp(prefix="dsver-"))
    try:
        patch_file = tmp / "model.patch"
        patch_file.write_bytes(patch_bytes)
        subprocess.run(
            ["docker", "run", "-d", "--name", vname, "--network", "none", "--memory=6g", "--memory-swap=6g", "--cpus=2", img, "sleep", str(timeout_s + 120)],
            check=True, capture_output=True, text=True,
        )
        subprocess.run(["docker", "exec", vname, "mkdir", "-p", "/logs/artifacts", "/logs/verifier"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(patch_file), f"{vname}:/logs/artifacts/model.patch"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tests_dir), f"{vname}:/tests"], check=True, capture_output=True)
        t0 = time.monotonic()
        try:
            vr = subprocess.run(
                ["docker", "exec", vname, "bash", "-lc", "export PATH=/usr/local/cargo/bin:/usr/local/go/bin:/go/bin:/opt/node-v22.17.0-linux-arm64/bin:$PATH; bash /tests/test.sh >/logs/verifier/test-stdout.txt 2>&1; echo EXIT=$?"],
                capture_output=True, text=True, timeout=timeout_s,
            )
            ver_rc = vr.returncode
        except subprocess.TimeoutExpired:
            return {"reward": 0, "f2p": 0.0, "p2p": 0.0, "partial": 0.0, "error": "verifier_timeout"}
        ver_s = round(time.monotonic() - t0, 2)
        rj = subprocess.run(["docker", "exec", vname, "cat", "/logs/verifier/reward.json"], capture_output=True, text=True)
        if rj.returncode == 0 and rj.stdout.strip():
            d = json.loads(rj.stdout)
            d["ver_s"] = ver_s
            return d
        rt = subprocess.run(["docker", "exec", vname, "cat", "/logs/verifier/reward.txt"], capture_output=True, text=True)
        tl = subprocess.run(["docker", "exec", vname, "tail", "-n", "40", "/logs/verifier/test-stdout.txt"], capture_output=True, text=True)
        return {"reward": 0, "reward_txt": rt.stdout.strip(), "ver_rc": ver_rc, "ver_s": ver_s, "tail": tl.stdout[-1500:]}
    finally:
        subprocess.run(["docker", "rm", "-f", vname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def run_oracle(task_id: str) -> dict:
    img, base_sha, lang = TASK_SPECS[task_id]
    sol_dir = DEEP_SWE_TASKS / task_id / "solution"
    cname = f"dsora-{task_id[:12]}-{uuid.uuid4().hex[:6]}"
    try:
        subprocess.run(
            ["docker", "run", "-d", "--name", cname, "--network", "none", "--memory=6g", "--memory-swap=6g", "--cpus=2", img, "sleep", "600"],
            check=True, capture_output=True, text=True,
        )
        subprocess.run(["docker", "cp", str(sol_dir), f"{cname}:/solution"], check=True, capture_output=True)
        sr = subprocess.run(
            ["docker", "exec", cname, "bash", "-lc", f"bash /solution/solve.sh && cd /app && mkdir -p /logs/artifacts && git config --global --add safe.directory /app && git diff --binary {base_sha} HEAD > /logs/artifacts/model.patch"],
            capture_output=True, text=True, timeout=180,
        )
        if sr.returncode != 0:
            return {"task": task_id, "lang": lang, "oracle_ok": False, "error": f"solve.sh failed: {sr.stderr[-500:]}"}
        patch_r = subprocess.run(["docker", "exec", cname, "cat", "/logs/artifacts/model.patch"], capture_output=True, check=True)
        patch_bytes = patch_r.stdout
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)

    res = verify_patch_in_fresh_container(task_id, patch_bytes)
    ok = (res.get("reward") == 1 and float(res.get("f2p", 0)) == 1.0 and float(res.get("p2p", 0)) == 1.0)
    return {"task": task_id, "lang": lang, "patch_bytes": len(patch_bytes), "oracle_ok": ok, **res}


def run_agent_cell(
    task_id: str, arm: str, model: str, upstream_name: str,
    gw: str, relay: GenericMeteredRelay, deadline: int,
    gnomon_v0620_repo: Path, gnomon_v0619_repo: Path,
) -> dict:
    img, base_sha, lang = TASK_SPECS[task_id]
    instruction = (DEEP_SWE_TASKS / task_id / "instruction.md").read_text(encoding="utf-8")
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"deepswe__{arm}__{m_slug}__{task_id}"
    cname = f"ds-{arm[:4]}-{m_slug[:6]}-{task_id[:10]}-{uuid.uuid4().hex[:5]}"
    repo = gnomon_v0619_repo if arm == "gnomon_v0619" else gnomon_v0620_repo
    endpoint_url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
    preset_flag = '"--preset", "thorough"' if arm == "gnomon_thorough" else ''
    init_args = '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--external", "--preset", "thorough"]' if arm == "gnomon_thorough" else '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external"]'
    effort = "medium" if upstream_name == "opencode" else None
    effort_line = f'reasoning_effort = {json.dumps(effort)}\\n' if effort else ''

    subprocess.run(
        [
            "docker", "run", "-d", "--name", cname, "--network", "bridge",
            "--memory=6g", "--memory-swap=6g", "--cpus=2",
            "-v", f"{NODE_DIR}:/opt/node:ro",
            "-v", f"{repo}:/opt/gnomon:ro",
            img, "sleep", str(deadline + 300),
        ],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="ds-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/ds-instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit", "/logs/artifacts"], check=True, capture_output=True)

        prep_js = f"""
const fs = require("node:fs");
const path = require("node:path");
const {{ execFileSync }} = require("node:child_process");
const rt = "/tmp/hlb-gnomon";
const env = {{
  ...process.env, PATH: "/opt/node/bin:" + (process.env.PATH || ""),
  XDG_STATE_HOME: rt + "/state", XDG_CONFIG_HOME: rt + "/config",
  XDG_DATA_HOME: rt + "/data", XDG_CACHE_HOME: rt + "/cache",
  GNOMON_NO_UPDATE_CHECK: "1",
}};
fs.mkdirSync(rt + "/state", {{ recursive: true }});
execFileSync("/opt/node/bin/node", {init_args}, {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');\ncfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 131072");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 16384");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "full"');
cfg += `\\n[endpoints.harbor]\\nurl = {json.dumps(endpoint_url)}\\nkind = "openai"\\nsampling = "provider"\\nmax_context_tokens = 131072\\nstream = true\\n{effort_line}`;
fs.writeFileSync(path.join(gdir, "config.toml"), cfg);
let pol = fs.readFileSync(path.join(gdir, "policy.toml"), "utf8");
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)level\\s*=\\s*"[^"]*"/s, '$1level = "off"\\nprofile = "container"');
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)network\\s*=\\s*false/s, "$1network = true");
pol = pol.replace(/(\\[governance\\][^\\[]*?)level\\s*=\\s*"[^"]*"/s, '$1level = "observe"');
fs.writeFileSync(path.join(gdir, "policy.toml"), pol);
for (const rel of ["roles.toml", "profiles/local_first.toml"]) {{
  const f = path.join(gdir, rel);
  if (fs.existsSync(f)) {{
    let t = fs.readFileSync(f, "utf8");
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, `model = {json.dumps(model)}`);
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "harbor"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 80");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = 320");
    fs.writeFileSync(f, t);
  }}
}}
"""
        (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "/opt/node/bin/node", "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=60)

        run_cmd = (
            'export PATH="/opt/node/bin:$PATH" GNOMON_NO_UPDATE_CHECK=1 '
            'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
            'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
            f'/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js task '
            f'--task-file /tmp/ds-instruction.txt --yes --trust --json --deadline {max(60, deadline - 15)} '
            '>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err'
        )
        t0 = time.monotonic()
        timed_out = False
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 20)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)

        stop_reason = "timeout" if timed_out else ("answered" if rc == 0 else f"exit_{rc}")
        edit_fails = 0
        if not timed_out:
            gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
            try:
                j = json.loads(gj.stdout)
                stop_reason = str(j.get("stop_reason", stop_reason))
                for ts in (j.get("tool_steps") or []):
                    if isinstance(ts, dict) and ts.get("tool") in ("edit", "write") and not ts.get("ok", True):
                        edit_fails += 1
            except Exception:
                pass

        # Exact task.toml [[verifier.collect]] command (HEAD only!)
        subprocess.run(
            ["docker", "exec", cname, "bash", "-lc", f"cd /app && mkdir -p /logs/artifacts && git config --global --add safe.directory /app && git diff --binary {base_sha} HEAD > /logs/artifacts/model.patch"],
            capture_output=True, timeout=120,
        )
        patch_bytes = subprocess.run(["docker", "exec", cname, "cat", "/logs/artifacts/model.patch"], capture_output=True).stdout
        wt_diff_bytes = len(subprocess.run(["docker", "exec", cname, "bash", "-lc", "cd /app && git diff --binary"], capture_output=True).stdout)
        head_sha = subprocess.run(["docker", "exec", cname, "bash", "-lc", "cd /app && git rev-parse HEAD"], capture_output=True, text=True).stdout.strip()
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)

    ver = verify_patch_in_fresh_container(task_id, patch_bytes)
    with relay.lock:
        s = dict(relay.stats[cell_id])
    valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
    return {
        "task": task_id,
        "lang": lang,
        "model": model,
        "arm": arm,
        "valid": valid,
        "committed": head_sha != base_sha,
        "patch_bytes": len(patch_bytes),
        "uncommitted_bytes": wt_diff_bytes,
        "reward": int(ver.get("reward", 0)) if valid else 0,
        "f2p": float(ver.get("f2p", 0.0)),
        "p2p": float(ver.get("p2p", 0.0)),
        "partial": float(ver.get("partial", 0.0)),
        "f2p_passed": ver.get("f2p_passed", 0),
        "f2p_total": ver.get("f2p_total", 0),
        "p2p_passed": ver.get("p2p_passed", 0),
        "p2p_total": ver.get("p2p_total", 0),
        "exit": rc,
        "stop_reason": stop_reason,
        "edit_fails": edit_fails,
        "calls": s["calls"],
        "errors": s["errors"],
        "http_429": s["http_429"],
        "prompt_tokens": s["input_tokens"],
        "cached_tokens": s["cached_tokens"],
        "completion_tokens": s["output_tokens"],
        "reasoning_tokens": s["reasoning_tokens"],
        "tokens_total": s["input_tokens"] + s["output_tokens"],
        "list_cost": round(s["list_cost"], 6),
        "agent_s": agent_s,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--oracle-only", action="store_true")
    ap.add_argument("--tasks", default=",".join(TASK_SPECS.keys()))
    ap.add_argument("--upstream", choices=["opencode", "mistral"], default="opencode")
    ap.add_argument("--models", default="")
    ap.add_argument("--arms", default="gnomon_v0619,gnomon_default,gnomon_thorough")
    ap.add_argument("--lanes", type=int, default=3)
    ap.add_argument("--deadline", type=int, default=480)
    ap.add_argument("--out-name", default="")
    ap.add_argument("--resume", action="store_true")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tasks = [t.strip() for t in args.tasks.split(",") if t.strip()]

    if args.oracle_only:
        print(f"DEEP-SWE ORACLE GATE tasks={len(tasks)}", flush=True)
        results = []
        for t in tasks:
            r = run_oracle(t)
            results.append(r)
            print(f"  ORACLE {t:38s} [{r['lang']:10s}] ok={r['oracle_ok']} reward={r.get('reward')} f2p={r.get('f2p')} p2p={r.get('p2p')} patch={r.get('patch_bytes', 0)}B", flush=True)
            if not r["oracle_ok"]:
                print(f"    DETAIL: {json.dumps(r)[:600]}", flush=True)
        (OUT_DIR / "oracle_gate.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
        ok_n = sum(1 for r in results if r["oracle_ok"])
        print(f"ORACLE SUMMARY: {ok_n}/{len(results)} passed", flush=True)
        sys.exit(0 if ok_n == len(results) else 1)

    if args.upstream == "mistral":
        mk = os.environ.get("MISTRAL_API_KEY", "").strip()
        assert mk, "MISTRAL_API_KEY must be set in environment memory"
        upstream_url = "https://api.mistral.ai/v1"
        keys = [mk]
        default_models = ["mistral-large-4"]
    else:
        keys = load_opencode_keys()
        assert keys, "No OpenCode Go key found"
        upstream_url = "https://opencode.ai/zen/go/v1"
        default_models = ["deepseek-v4.1-flash", "glm-5.3-flash"]

    models = [x.strip() for x in args.models.split(",") if x.strip()] if args.models else default_models
    arms = [x.strip() for x in args.arms.split(",") if x.strip()]
    out_jsonl = OUT_DIR / (args.out_name or f"deepswe_{args.upstream}_cells.jsonl")

    gw = docker_gateway()
    relay = GenericMeteredRelay(gw, upstream_url, keys)
    print(f"DEEP-SWE EVAL upstream={args.upstream} models={models} arms={arms} tasks={len(tasks)} lanes={args.lanes}", flush=True)

    schedule = [(t, arm, m) for t in tasks for m in models for arm in arms]
    cells = []
    if args.resume and out_jsonl.exists():
        for line in out_jsonl.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    cells.append(json.loads(line))
                except Exception:
                    pass
        done = {(c["task"], c["arm"], c["model"]) for c in cells}
        schedule = [x for x in schedule if x not in done]

    total = len(cells) + len(schedule)
    lock = threading.Lock()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = [
                ex.submit(
                    run_agent_cell, t, arm, m, args.upstream, gw, relay,
                    args.deadline, DEFAULT_V0620_REPO, DEFAULT_V0619_REPO,
                )
                for (t, arm, m) in schedule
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
                        f"  {len(cells):2d}/{total} {rec['arm']:15s} {rec['model'][:14]:14s} {rec['task'][:26]:26s} "
                        f"r={rec['reward']} f2p={rec['f2p']:.2f} p2p={rec['p2p']:.2f} com={int(rec['committed'])} "
                        f"pb={rec['patch_bytes']:5d} uncom={rec['uncommitted_bytes']:5d} c={rec['calls']:2d} tok={rec['tokens_total']:7d} w={rec['agent_s']:5.1f}s",
                        flush=True,
                    )
    finally:
        relay.stop()

    print("\n=== DEEP-SWE SUMMARY ===")
    by_k = defaultdict(list)
    for c in cells:
        by_k[(c["model"], c["arm"])].append(c)
    for (m, arm), rs in sorted(by_k.items()):
        val = [c for c in rs if c["valid"]]
        rew = sum(c["reward"] for c in val)
        avg_f2p = sum(c["f2p"] for c in val) / max(1, len(val))
        avg_p2p = sum(c["p2p"] for c in val) / max(1, len(val))
        avg_par = sum(c["partial"] for c in val) / max(1, len(val))
        avg_tok = sum(c["tokens_total"] for c in val) / max(1, len(val))
        avg_cost = sum(c["list_cost"] for c in val) / max(1, len(val))
        print(f"  {m:22s} {arm:16s} valid={len(val)}/{len(rs)} solve={rew}/{len(val)} f2p={avg_f2p:.3f} p2p={avg_p2p:.3f} partial={avg_par:.3f} tok={avg_tok:8.0f} $={avg_cost:.4f}")


if __name__ == "__main__":
    main()
