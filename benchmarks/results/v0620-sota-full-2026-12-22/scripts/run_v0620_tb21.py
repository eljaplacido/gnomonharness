#!/usr/bin/env python3
"""Suite A & C TB 2.1 runner for gnomon v0.6.20-rc (PR3 worktree) vs opencode 1.18.32.

Supports:
  --suite mistral_core10      (mistral-large-4 + mistral-5-flash, core10, arms: gnomon_default,gnomon_thorough,opencode)
  --suite cloud_core10        (deepseek-v4.1-flash + glm-5.3-flash, core10, arms: gnomon_default,gnomon_thorough)
  --suite cloud_rest17        (deepseek-v4.1-flash + glm-5.3-flash, rest17, arms: gnomon_default,gnomon_thorough)
  --suite luna_core10         (gpt-6-luna /v1/responses, core10, arms: gnomon_default,gnomon_thorough)

All API keys are read strictly from environment variables or local auth files into memory;
no key is ever logged, printed, written to disk, or passed inside containers.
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
import urllib.error
import urllib.request
import uuid
import zlib
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path("/home/eljaplacido/Desktop/gnomon/benchmarks/results/multi-365-2026-12-20")
BIONIC_DIR = BASE_DIR.parent / "bionic-365-2026-12-19"
AMBIG_DIR = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/ambiguity-bench")
sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(BIONIC_DIR))
sys.path.insert(0, str(AMBIG_DIR))

from run_multi_tb21 import CORE_10_TB21, REST_17_TB21, NODE_DIR, TB21_TASKS_DIR, OPENCODE_BIN
from run_s8_tb21 import docker_gateway
from run_tb21_luna import parse_usage, CELL_RE

DEFAULT_V0620_REPO = Path.home() / ".cache" / "gnomon-pr3-adapters"
DEFAULT_V0619_REPO = Path("/home/eljaplacido/Desktop/gnomon")
OUT_DIR = Path("/home/eljaplacido/.gemini/antigravity-cli/brain/2b099136-b5d8-403d-b2d8-a7e3a1cec0f9/scratch/bench-v0620-sota/tb21")

# Approximate published/list pricing per 1M tokens (input, cached_input, output)
PRICES_PER_M = {
    "mistral-large-4": (0.80, 0.20, 2.40),
    "mistral-5-flash": (0.15, 0.04, 0.60),
    "deepseek-v4.1-flash": (0.14, 0.014, 0.28),
    "glm-5.3-flash": (0.10, 0.01, 0.40),
    "gpt-6-luna": (0.20, 0.02, 0.80),
}


def load_opencode_keys() -> list[str]:
    env_k = os.environ.get("OC_KEYS", "").strip()
    if env_k:
        return [k.strip() for k in env_k.split(",") if k.strip()]
    keys: list[str] = []
    auth = Path.home() / ".local" / "share" / "opencode" / "auth.json"
    if auth.exists():
        try:
            d = json.loads(auth.read_text(encoding="utf-8"))
            oc = d.get("opencode-go") or {}
            if isinstance(oc, dict) and oc.get("key"):
                keys.append(str(oc["key"]))
        except Exception:
            pass
    cred = Path.home() / ".local" / "share" / "gnomon" / "credentials.json"
    if cred.exists():
        try:
            d = json.loads(cred.read_text(encoding="utf-8"))
            k = d.get("OPENCODE_API_KEY")
            if k and str(k) not in keys:
                keys.append(str(k))
        except Exception:
            pass
    return keys


class GenericMeteredRelay:
    def __init__(self, bind_host: str, upstream: str, keys: list[str]):
        self.upstream = upstream.rstrip("/")
        self.keys = keys
        self.stats = defaultdict(lambda: {
            "calls": 0, "with_usage": 0, "input_tokens": 0, "cached_tokens": 0,
            "cache_write_tokens": 0, "output_tokens": 0, "reasoning_tokens": 0,
            "list_cost": 0.0, "model_ms": 0, "errors": 0, "http_429": 0,
        })
        self.lock = threading.Lock()
        relay = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass
            def do_POST(self):
                m = CELL_RE.match(self.path)
                cell_id, sub_path = (m.group(1), m.group(2)) if m else ("default", self.path)
                key = relay.keys[zlib.crc32(cell_id.encode()) % len(relay.keys)] if relay.keys else "dummy"
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                is_stream = False
                req_model = ""
                try:
                    body = json.loads(raw.decode())
                    is_stream = bool(body.get("stream"))
                    req_model = str(body.get("model") or "")
                except Exception:
                    pass
                # Normalize duplicate /v1 prefix if opencode appends /chat/completions to .../v1
                if relay.upstream.endswith("/v1") and sub_path.startswith("/v1/"):
                    target_path = sub_path[3:]
                else:
                    target_path = sub_path
                url = relay.upstream + target_path
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {key}",
                }
                if "opencode.ai" in relay.upstream:
                    headers["User-Agent"] = "opencode/1.18.32"
                    headers["x-opencode-session"] = f"ses_{cell_id}"
                req = urllib.request.Request(url, data=raw, method="POST", headers=headers)
                t0 = time.monotonic()
                usage: dict = {}
                ok = False
                status_code = 0
                try:
                    with urllib.request.urlopen(req, timeout=600) as resp:
                        status_code = resp.status
                        ok = (resp.status == 200)
                        ct = resp.headers.get("Content-Type", "application/json")
                        self.send_response(resp.status)
                        self.send_header("Content-Type", ct)
                        if "text/event-stream" in ct or is_stream:
                            self.send_header("Cache-Control", "no-cache")
                            self.send_header("Connection", "close")
                            self.end_headers()
                            for raw_line in resp:
                                self.wfile.write(raw_line)
                                self.wfile.flush()
                                line = raw_line.decode("utf-8", errors="ignore").strip()
                                if line.startswith("data:"):
                                    ds = line[5:].strip()
                                    if ds and ds != "[DONE]":
                                        try:
                                            ev = json.loads(ds)
                                            if ev.get("usage"):
                                                usage = parse_usage(ev)
                                            elif ev.get("type") in ("response.completed", "response.incomplete") and isinstance(ev.get("response"), dict) and ev["response"].get("usage"):
                                                usage = parse_usage(ev["response"])
                                        except Exception:
                                            pass
                        else:
                            data = resp.read()
                            self.send_header("Content-Length", str(len(data)))
                            self.end_headers()
                            self.wfile.write(data)
                            try:
                                usage = parse_usage(json.loads(data.decode()))
                            except Exception:
                                pass
                except urllib.error.HTTPError as e:
                    status_code = e.code
                    data = e.read()
                    try:
                        self.send_response(e.code)
                        self.send_header("Content-Type", e.headers.get("Content-Type", "application/json"))
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    except Exception:
                        pass
                except Exception as e:
                    try:
                        data = json.dumps({"error": str(e)}).encode()
                        self.send_response(502)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    except Exception:
                        pass
                finally:
                    ms = int((time.monotonic() - t0) * 1000)
                    with relay.lock:
                        s = relay.stats[cell_id]
                        s["calls"] += 1
                        s["model_ms"] += ms
                        if not ok:
                            s["errors"] += 1
                        if status_code == 429:
                            s["http_429"] += 1
                        if usage:
                            s["with_usage"] += 1
                            for k, v in usage.items():
                                s[k] += v
                            if not usage.get("list_cost") and req_model in PRICES_PER_M:
                                pin, pcached, pout = PRICES_PER_M[req_model]
                                inp = int(usage.get("input_tokens") or 0)
                                cac = int(usage.get("cached_tokens") or 0)
                                out = int(usage.get("output_tokens") or 0)
                                uncached = max(0, inp - cac)
                                s["list_cost"] += (uncached * pin + cac * pcached + out * pout) / 1_000_000.0

        self.server = ThreadingHTTPServer((bind_host, 0), H)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def run_cell(
    suite: str, task_id: str, attempt: int, arm: str, model: str,
    effort: str | None, use_responses: bool, context_window: int, max_tokens: int,
    deadline: int, gw: str, relay: GenericMeteredRelay,
    gnomon_v0620_repo: Path, gnomon_v0619_repo: Path,
) -> dict:
    td = TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text(encoding="utf-8")
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"{suite}__{arm}__{m_slug}__{task_id}__a{attempt}"
    cname = f"tbm-{arm[:4]}-{m_slug[:6]}-{task_id[:12]}-a{attempt}-{uuid.uuid4().hex[:5]}"
    relay_base_v1 = f"http://{gw}:{relay.port}/cell/{cell_id}/v1"
    suffix = "/responses" if use_responses else "/chat/completions"
    endpoint_url = relay_base_v1 + suffix

    if arm in ("gnomon_default", "gnomon_thorough"):
        mounts = ["-v", f"{NODE_DIR}:/opt/node:ro", "-v", f"{gnomon_v0620_repo}:/opt/gnomon:ro"]
    elif arm == "gnomon_v0619":
        mounts = ["-v", f"{NODE_DIR}:/opt/node:ro", "-v", f"{gnomon_v0619_repo}:/opt/gnomon:ro"]
    elif arm == "opencode":
        mounts = ["-v", f"{OPENCODE_BIN}:/opt/opencode:ro"]
    else:
        raise ValueError(f"Unknown arm: {arm}")

    subprocess.run(
        [
            "docker", "run", "-d", "--name", cname, "--network", "bridge",
            "--memory=4g", "--memory-swap=4g", "--cpus=2",
            *mounts, img, "sleep", str(deadline + 300),
        ],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="tbm-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)

        if arm.startswith("gnomon"):
            preset_flag = '"--preset", "thorough"' if arm == "gnomon_thorough" else ''
            init_args = '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--external", "--preset", "thorough"]' if arm == "gnomon_thorough" else '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external"]'
            effort_line = f'reasoning_effort = {json.dumps(effort)}\\n' if effort else ''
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
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = {context_window}");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = {max_tokens}");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "full"');
cfg += `\\n[endpoints.harbor]\\nurl = {json.dumps(endpoint_url)}\\nkind = "openai"\\nsampling = "provider"\\nmax_context_tokens = {context_window}\\nstream = true\\n{effort_line}`;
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
                f'--task-file /tmp/hlb-instruction.txt --yes --trust --json --deadline {max(30, deadline - 10)} '
                '>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err'
            )
        else:
            is_mistral = (suite == "mistral_core10")
            prov_key = "mistral" if is_mistral else "relay"
            prov_npm = "@ai-sdk/mistral" if is_mistral else "@ai-sdk/openai-compatible"
            oc_cfg = {
                "$schema": "https://opencode.ai/config.json",
                "permission": "allow",
                "autoupdate": False,
                "autoshare": False,
                "share": "manual",
                "provider": {
                    prov_key: {
                        "npm": prov_npm,
                        "options": {"baseURL": relay_base_v1, "apiKey": "placeholder-key"},
                        "models": {
                            model: {
                                "name": model,
                                "limit": {"context": context_window, "output": max_tokens},
                            }
                        },
                    }
                },
            }
            (tmp / "opencode.json").write_text(json.dumps(oc_cfg), encoding="utf-8")
            subprocess.run(["docker", "cp", str(tmp / "opencode.json"), f"{cname}:/tmp/hlb-opencode.json"], check=True, capture_output=True)
            subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/tmp/hlb-oc-xdg"], check=True, capture_output=True)
            run_cmd = (
                'export HOME="/tmp/hlb-oc-xdg" '
                'XDG_CONFIG_HOME="/tmp/hlb-oc-xdg/config" XDG_DATA_HOME="/tmp/hlb-oc-xdg/data" '
                'XDG_CACHE_HOME="/tmp/hlb-oc-xdg/cache" XDG_STATE_HOME="/tmp/hlb-oc-xdg/state" '
                'OPENCODE_CONFIG="/tmp/hlb-opencode.json" OPENCODE_DISABLE_AUTOUPDATE=1 '
                'OPENCODE_FAKE_VCS=git PAGER=cat GIT_PAGER=cat; '
                'INSTR="$(cat /tmp/hlb-instruction.txt)"; '
                f'/opt/opencode run --pure --auto --print-logs -m {json.dumps(f"{prov_key}/{model}")} "$INSTR" '
                '</dev/null >/logs/agent/opencode.out 2>/logs/agent/opencode.err'
            )

        t0 = time.monotonic()
        timed_out = False
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 15)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)

        stop_reason = "timeout" if timed_out else ("answered" if rc == 0 else f"exit_{rc}")
        if not timed_out and arm.startswith("gnomon"):
            gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
            try:
                stop_reason = str(json.loads(gj.stdout).get("stop_reason", stop_reason))
            except Exception:
                pass

        subprocess.run(["docker", "cp", str(td / "tests"), f"{cname}:/tests"], check=True, capture_output=True)
        try:
            vr = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", "mkdir -p /logs/verifier && bash /tests/test.sh >/logs/verifier/test.log 2>&1; cat /logs/verifier/reward.txt 2>/dev/null || echo 0"],
                capture_output=True, text=True, timeout=180,
            )
            rew_txt = vr.stdout.strip().splitlines()[-1].strip() if vr.stdout.strip() else "0"
            reward = 1 if float(rew_txt) >= 1.0 else 0
        except Exception:
            reward = 0

        with relay.lock:
            s = dict(relay.stats[cell_id])
        valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
        tot = s["input_tokens"] + s["output_tokens"]
        return {
            "suite": suite,
            "model": model,
            "effort": effort or "",
            "task": task_id,
            "attempt": attempt,
            "arm": arm,
            "valid": valid,
            "solved": reward if valid else 0,
            "passed": reward,
            "exit": rc,
            "stop_reason": stop_reason,
            "timed_out": timed_out,
            "calls": s["calls"],
            "errors": s["errors"],
            "http_429": s["http_429"],
            "prompt_tokens": s["input_tokens"],
            "cached_tokens": s["cached_tokens"],
            "cache_write_tokens": s["cache_write_tokens"],
            "completion_tokens": s["output_tokens"],
            "reasoning_tokens": s["reasoning_tokens"],
            "tokens_total": tot,
            "list_cost": round(s["list_cost"], 6),
            "model_s": round(s["model_ms"] / 1000.0, 2),
            "agent_s": agent_s,
        }
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def print_summary(suite: str, cells: list[dict]):
    print(f"\n=== SUMMARY ({suite}) ===")
    by_key = defaultdict(list)
    for c in cells:
        by_key[(c["model"], c["arm"])].append(c)
    for (m, arm), rs in sorted(by_key.items()):
        val = [c for c in rs if c["valid"]]
        sol = sum(c["solved"] for c in val)
        by_t = defaultdict(list)
        for c in val:
            by_t[c["task"]].append(c["solved"])
        pass3 = sum(1 for ts in by_t.values() if ts and all(x == 1 for x in ts)) / max(1, len(by_t))
        avg_tok = sum(c["tokens_total"] for c in val) / max(1, len(val))
        avg_cac = sum(c["cached_tokens"] for c in val) / max(1, len(val))
        avg_cost = sum(c["list_cost"] for c in val) / max(1, len(val))
        avg_wall = sum(c["agent_s"] for c in val) / max(1, len(val))
        tot_429 = sum(c.get("http_429", 0) for c in rs)
        print(
            f"  {m:22s} {arm:16s} valid={len(val):2d}/{len(rs):2d} "
            f"solve={sol:2d}/{len(val):2d} ({100*sol/max(1,len(val)):5.1f}%) "
            f"pass^k={100*pass3:5.1f}% tok={avg_tok:8.0f} cac={avg_cac:7.0f} "
            f"$={avg_cost:.4f} wall={avg_wall:5.1f}s 429={tot_429}"
        )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--suite", choices=["mistral_core10", "cloud_core10", "cloud_rest17", "luna_core10"], required=True)
    ap.add_argument("--models", default="")
    ap.add_argument("--arms", default="")
    ap.add_argument("--attempts", type=int, default=3)
    ap.add_argument("--lanes", type=int, default=4)
    ap.add_argument("--deadline", type=int, default=240)
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--out-name", default="")
    args = ap.parse_args()

    if args.suite == "mistral_core10":
        mk = os.environ.get("MISTRAL_API_KEY", "").strip()
        assert mk, "MISTRAL_API_KEY must be set in environment memory"
        upstream = "https://api.mistral.ai/v1"
        keys = [mk]
        default_models = ["mistral-large-4", "mistral-5-flash"]
        default_arms = ["gnomon_default", "gnomon_thorough", "opencode"]
        tasks = CORE_10_TB21
        use_responses = False
        effort = None
        ctx, mout = 131072, 16384
    elif args.suite == "cloud_core10":
        keys = load_opencode_keys()
        assert keys, "No OpenCode Go key found in env or local auth"
        upstream = "https://opencode.ai/zen/go/v1"
        default_models = ["deepseek-v4.1-flash", "glm-5.3-flash"]
        default_arms = ["gnomon_default", "gnomon_thorough"]
        tasks = CORE_10_TB21
        use_responses = False
        effort = "medium"
        ctx, mout = 131072, 16384
    elif args.suite == "cloud_rest17":
        keys = load_opencode_keys()
        assert keys, "No OpenCode Go key found in env or local auth"
        upstream = "https://opencode.ai/zen/go/v1"
        default_models = ["deepseek-v4.1-flash", "glm-5.3-flash"]
        default_arms = ["gnomon_default", "gnomon_thorough"]
        tasks = REST_17_TB21
        use_responses = False
        effort = "medium"
        ctx, mout = 131072, 16384
    else:
        keys = load_opencode_keys()
        assert keys, "No OpenCode Go key found in env or local auth"
        upstream = "https://opencode.ai/zen/go/v1"
        default_models = ["gpt-6-luna"]
        default_arms = ["gnomon_default", "gnomon_thorough"]
        tasks = CORE_10_TB21
        use_responses = True
        effort = "low"
        ctx, mout = 200000, 32768

    models = [x.strip() for x in args.models.split(",") if x.strip()] if args.models else default_models
    arms = [x.strip() for x in args.arms.split(",") if x.strip()] if args.arms else default_arms

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_jsonl = OUT_DIR / (args.out_name or f"{args.suite}_cells.jsonl")
    gw = docker_gateway()
    relay = GenericMeteredRelay(gw, upstream, keys)
    print(f"TB2.1 V0620 suite={args.suite} models={models} arms={arms} tasks={len(tasks)} att={args.attempts} lanes={args.lanes} relay=http://{gw}:{relay.port}", flush=True)

    schedule = []
    for a in range(1, args.attempts + 1):
        for t in tasks:
            for m in models:
                for arm in arms:
                    schedule.append((t, a, arm, m))

    cells = []
    if args.resume and out_jsonl.exists():
        for line in out_jsonl.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    cells.append(json.loads(line))
                except Exception:
                    pass
        done = {(c["task"], c["attempt"], c["arm"], c["model"]) for c in cells}
        schedule = [x for x in schedule if x not in done]
        print(f"Resuming: {len(cells)} done, {len(schedule)} remaining", flush=True)

    total = len(cells) + len(schedule)
    lock = threading.Lock()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = [
                ex.submit(
                    run_cell, args.suite, t, a, arm, m, effort, use_responses,
                    ctx, mout, args.deadline, gw, relay, DEFAULT_V0620_REPO, DEFAULT_V0619_REPO,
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
                        f"  {len(cells):3d}/{total} {rec['arm']:15s} {rec['model'][:14]:14s} {rec['task']:24s} a{rec['attempt']} "
                        f"v={rec['valid']} p={rec['passed']} stop={rec['stop_reason']:10s} "
                        f"c={rec['calls']:2d} err={rec['errors']} tok={rec['tokens_total']:7d} $={rec['list_cost']:.4f} w={rec['agent_s']:5.1f}s",
                        flush=True,
                    )
    finally:
        relay.stop()

    print_summary(args.suite, cells)


if __name__ == "__main__":
    main()
