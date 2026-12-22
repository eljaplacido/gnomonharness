#!/usr/bin/env python3
"""Head-to-head Top-10 HF Leaderboard missing-peer runner:
  - oppi          (#1 Overall HF Leaderboard: pi + oppi-v2.ts)
  - mini-swe-agent (#5 Overall Low, #2 GLM Low: mini-swe-agent 3.1.0)
  - mistral-vibe  (#7-#8 $/pass, official Mistral CLI: mistral-vibe 3.2.7)

Benchmarks:
  --bench tb21      (TB 2.1 core10 inside tb21-365-* Docker containers)
  --bench deepswe   (Deep-SWE v1.1 6/6 oracle-verified ARM64 images, fresh verifier)
  --bench ambiguity (Topi ambiguity-coding-bench, blind-graded via gpt-6-luna high)
  --bench agentlab  (feature_dev + swe_real_lite 5 tasks, objective pytest pass rate)

All keys are loaded strictly in memory; zero secrets written to disk.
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

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
REPO_ROOT = Path(__file__).resolve().parents[4]
BASE_DIR = Path(os.environ.get("BASE_DIR", REPO_ROOT / "benchmarks" / "results" / "multi-365-2026-12-20"))
BIONIC_DIR = BASE_DIR.parent / "bionic-365-2026-12-19"
AMBIG_DIR = Path(os.environ.get("AMBIG_DIR", Path.home() / ".cache" / "ambiguity-bench"))
sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(BIONIC_DIR))
sys.path.insert(0, str(AMBIG_DIR))

from run_v0620_tb21 import PRICES_PER_M, load_opencode_keys, DEFAULT_V0620_REPO
from run_multi_tb21 import CORE_10_TB21, NODE_DIR, TB21_TASKS_DIR
from run_s8_tb21 import docker_gateway
from run_tb21_luna import parse_usage, CELL_RE
from run_deepswe_slice import TASK_SPECS, DEEP_SWE_TASKS, verify_patch_in_fresh_container

PEERS = HERE / "peers"
OPPI_EXT = PEERS / "oppi-v2.ts"
PI_DIR = Path.home() / "pi-builds" / "pi"
PI_CLI = PI_DIR / "packages" / "coding-agent" / "dist" / "cli.js"
MSWE_VENV = PEERS / "venv-mswe"
VIBE_VENV = PEERS / "venv-vibe"
MINI_BIN = MSWE_VENV / "bin" / "mini"
VIBE_BIN = VIBE_VENV / "bin" / "vibe"


class PeerMeteredRelay:
    """Metered relay with optional Mistral role:developer->system compatibility shim for oppi."""
    def __init__(self, bind_host: str, upstream: str, keys: list[str], rewrite_dev_to_sys: bool = False):
        self.upstream = upstream.rstrip("/")
        self.keys = keys
        self.rewrite_dev_to_sys = rewrite_dev_to_sys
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
                    if relay.rewrite_dev_to_sys:
                        changed = False
                        if isinstance(body.get("messages"), list):
                            for msg in body["messages"]:
                                if isinstance(msg, dict) and msg.get("role") == "developer":
                                    msg["role"] = "system"
                                    changed = True
                        for drop_k in ("store", "reasoning_effort"):
                            if drop_k in body:
                                del body[drop_k]
                                changed = True
                        if "max_completion_tokens" in body and "max_tokens" not in body:
                            body["max_tokens"] = body.pop("max_completion_tokens")
                            changed = True
                        if changed:
                            raw = json.dumps(body).encode()
                except Exception:
                    pass
                if relay.upstream.endswith("/v1") and sub_path.startswith("/v1/"):
                    target_path = sub_path[3:]
                else:
                    target_path = sub_path
                url = relay.upstream + target_path
                headers = {"Content-Type": "application/json", "Authorization": f"Bearer {key}"}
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
                                s["list_cost"] += (max(0, inp - cac) * pin + cac * pcached + out * pout) / 1_000_000.0

        self.server = ThreadingHTTPServer((bind_host, 0), H)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def build_peer_cmd_in_container(peer: str, model: str, relay_base_v1: str, tmp: Path, cname: str, instr_path: str, is_mistral: bool, max_ctx: int = 131072, max_out: int = 16384) -> str:
    if peer == "oppi":
        pi_models = {
            "providers": {
                "relay": {
                    "api": "openai-completions",
                    "baseUrl": relay_base_v1,
                    "apiKey": "placeholder-key",
                    "models": [{"id": model, "contextWindow": max_ctx, "maxTokens": max_out, "reasoning": True}],
                }
            }
        }
        (tmp / "models.json").write_text(json.dumps(pi_models), encoding="utf-8")
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/tmp/hlb-pi"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tmp / "models.json"), f"{cname}:/tmp/hlb-pi/models.json"], check=True, capture_output=True)
        return (
            'export PATH="/opt/node/bin:$PATH" PI_CODING_AGENT_DIR="/tmp/hlb-pi"; '
            f'INSTR="$(cat {instr_path})"; '
            f'/opt/node/bin/node /opt/pi/packages/coding-agent/dist/cli.js '
            f'-e /opt/oppi-v2.ts --provider relay --model {json.dumps(model)} '
            '--no-session -p --mode json "$INSTR" '
            '>/logs/agent/oppi.jsonl 2>/logs/agent/oppi.err'
        )
    elif peer == "mini-swe-agent":
        cfg_y = (
            "model:\n"
            f"  model_name: openai/{model}\n"
            f"  context_window: {max_ctx}\n"
            "  model_kwargs:\n"
            f"    api_base: {relay_base_v1}\n"
            "    api_key: placeholder-key\n"
        )
        (tmp / "mswe.yaml").write_text(cfg_y, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "mswe.yaml"), f"{cname}:/tmp/mswe.yaml"], check=True, capture_output=True)
        return (
            'export OPENAI_API_KEY=placeholder-key MSWEA_CONFIGURED=true MSWEA_COST_TRACKING=ignore_errors HOME=/tmp/hlb-mswe; '
            'mkdir -p /tmp/hlb-mswe; '
            f'INSTR="$(cat {instr_path})"; '
            f'{MINI_BIN} --model {json.dumps("openai/" + model)} '
            '-c mini.yaml -c /tmp/mswe.yaml --yolo --exit-immediately --cost-limit 0 '
            '-t "$INSTR" -o /logs/agent/mswe.json '
            '>/logs/agent/mswe.out 2>/logs/agent/mswe.err'
        )
    elif peer == "mistral-vibe":
        backend = "mistral" if is_mistral else "generic"
        cfg_t = (
            'active_model = "bench_m"\n'
            '[[providers]]\n'
            'name = "relay"\n'
            f'api_base = "{relay_base_v1}"\n'
            'api_key_env_var = "MISTRAL_API_KEY"\n'
            f'backend = "{backend}"\n'
            '[[models]]\n'
            f'name = "{model}"\n'
            'provider = "relay"\n'
            'alias = "bench_m"\n'
        )
        (tmp / "vibe_config.toml").write_text(cfg_t, encoding="utf-8")
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/tmp/hlb-vibe"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tmp / "vibe_config.toml"), f"{cname}:/tmp/hlb-vibe/config.toml"], check=True, capture_output=True)
        return (
            'export VIBE_HOME=/tmp/hlb-vibe MISTRAL_API_KEY=placeholder-key HOME=/tmp/hlb-vibe-home; '
            'mkdir -p /tmp/hlb-vibe-home; '
            f'{VIBE_BIN} --auto-approve --trust --model bench_m --prompt-file {instr_path} '
            '--output-dir /logs/agent/vibe_out '
            '>/logs/agent/vibe.out 2>/logs/agent/vibe.err'
        )
    else:
        raise ValueError(f"Unknown peer: {peer}")


def run_host_peer_cmd(peer: str, model: str, relay_base_v1: str, ws: Path, cell_dir: Path, prompt: str, deadline_s: int, is_mistral: bool, max_ctx: int = 131072, max_out: int = 16384) -> tuple[int, str, str]:
    out_p = cell_dir / "stdout.txt"
    err_p = cell_dir / "stderr.txt"
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": str(cell_dir / "home"),
        "LANG": "C.UTF-8",
        "TERM": "dumb",
    }
    (cell_dir / "home").mkdir(parents=True, exist_ok=True)
    if peer == "oppi":
        pi_dir = cell_dir / "pi"; pi_dir.mkdir(parents=True, exist_ok=True)
        (pi_dir / "models.json").write_text(json.dumps({
            "providers": {"relay": {"api": "openai-completions", "baseUrl": relay_base_v1, "apiKey": "x", "models": [{"id": model, "contextWindow": max_ctx, "maxTokens": max_out, "reasoning": True}]}}
        }))
        env["PI_CODING_AGENT_DIR"] = str(pi_dir)
        cmd = ["node", str(PI_CLI), "-e", str(OPPI_EXT), "--provider", "relay", "--model", model, "--no-session", "-p", "--mode", "json", prompt]
    elif peer == "mini-swe-agent":
        cfg_y = cell_dir / "mswe.yaml"
        cfg_y.write_text(f"model:\n  model_name: openai/{model}\n  context_window: {max_ctx}\n  model_kwargs:\n    api_base: {relay_base_v1}\n    api_key: placeholder-key\n")
        env["OPENAI_API_KEY"] = "placeholder-key"
        env["MSWEA_CONFIGURED"] = "true"
        env["MSWEA_COST_TRACKING"] = "ignore_errors"
        cmd = [str(MINI_BIN), "--model", f"openai/{model}", "-c", "mini.yaml", "-c", str(cfg_y), "--yolo", "--exit-immediately", "--cost-limit", "0", "-t", prompt, "-o", str(cell_dir / "mswe.json")]
    elif peer == "mistral-vibe":
        vh = cell_dir / "vibe_home"; vh.mkdir(parents=True, exist_ok=True)
        backend = "mistral" if is_mistral else "generic"
        (vh / "config.toml").write_text(f'active_model = "bench_m"\n[[providers]]\nname = "relay"\napi_base = "{relay_base_v1}"\napi_key_env_var = "MISTRAL_API_KEY"\nbackend = "{backend}"\n[[models]]\nname = "{model}"\nprovider = "relay"\nalias = "bench_m"\n')
        pf = cell_dir / "prompt.txt"; pf.write_text(prompt, encoding="utf-8")
        env["VIBE_HOME"] = str(vh)
        env["MISTRAL_API_KEY"] = "placeholder-key"
        cmd = [str(VIBE_BIN), "--auto-approve", "--trust", "--model", "bench_m", "--prompt-file", str(pf), "--output-dir", str(cell_dir / "vibe_out")]
    elif peer.startswith("gnomon"):
        data = cell_dir / "data"; state = cell_dir / "state"
        data.mkdir(parents=True, exist_ok=True); state.mkdir(parents=True, exist_ok=True)
        env["XDG_CONFIG_HOME"] = str(cell_dir / "home/.config")
        env["XDG_DATA_HOME"] = str(data)
        env["XDG_STATE_HOME"] = str(state)
        env["GNOMON_NO_UPDATE_CHECK"] = "1"
        env["GNOMON_DUMMY_KEY"] = "dummy"
        gnomon_js = str(DEFAULT_V0620_REPO / "packages/gnomon-cli/gnomon.js")
        init_cmd = ["node", gnomon_js, "init", "--external"]
        if peer == "gnomon_thorough":
            init_cmd += ["--preset", "thorough"]
        subprocess.run(init_cmd, cwd=ws, env=env, capture_output=True, text=True, timeout=60, check=True)
        sdir = next(state.rglob("config.toml")).parent
        from run_3fam import patch_gnomon_surface
        patch_gnomon_surface(sdir, f"{relay_base_v1}/chat/completions", model, max_ctx, max_out, None)
        cp = sdir / "config.toml"
        cp.write_text(cp.read_text().replace('kind = "openai"', 'kind = "openai"\nsampling = "provider"'))
        cmd = ["node", gnomon_js, "task", prompt, "--role", "implement", "--yes", "--trust", "--deadline", str(deadline_s), "--json", "--dir", str(ws)]
    else:
        raise ValueError(f"Unknown peer: {peer}")

    with open(out_p, "w") as out_f, open(err_p, "w") as err_f:
        try:
            p = subprocess.run(cmd, cwd=ws, env=env, stdin=subprocess.DEVNULL, stdout=out_f, stderr=err_f, timeout=deadline_s + 90)
            rc = p.returncode
        except subprocess.TimeoutExpired:
            rc = 124
    return rc, out_p.read_text(errors="replace")[-8000:], err_p.read_text(errors="replace")[-2000:]


UV_PY_DIR = Path.home() / ".local" / "share" / "uv" / "python"

def peer_mounts(peer: str) -> list[str]:
    if peer == "oppi":
        return ["-v", f"{NODE_DIR}:/opt/node:ro", "-v", f"{PI_DIR}:/opt/pi:ro", "-v", f"{OPPI_EXT}:/opt/oppi-v2.ts:ro"]
    elif peer == "mini-swe-agent":
        return ["-v", f"{UV_PY_DIR}:{UV_PY_DIR}:ro", "-v", f"{MSWE_VENV}:{MSWE_VENV}:ro"]
    elif peer == "mistral-vibe":
        return ["-v", f"{UV_PY_DIR}:{UV_PY_DIR}:ro", "-v", f"{VIBE_VENV}:{VIBE_VENV}:ro"]
    raise ValueError(peer)


def run_tb21_cell(peer: str, model: str, task_id: str, gw: str, relay: PeerMeteredRelay, is_mistral: bool, deadline: int) -> dict:
    td = TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text(encoding="utf-8")
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"peer_tb21__{peer}__{m_slug}__{task_id}"
    cname = f"ptb-{peer[:4]}-{m_slug[:6]}-{task_id[:10]}-{uuid.uuid4().hex[:5]}"
    relay_base_v1 = f"http://{gw}:{relay.port}/cell/{cell_id}/v1"

    subprocess.run(
        ["docker", "run", "-d", "--name", cname, "--network", "bridge", "--memory=4g", "--memory-swap=4g", "--cpus=2", *peer_mounts(peer), img, "sleep", str(deadline + 240)],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="ptb-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)
        run_cmd = build_peer_cmd_in_container(peer, model, relay_base_v1, tmp, cname, "/tmp/hlb-instruction.txt", is_mistral)
        t0 = time.monotonic()
        timed_out = False
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 15)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)
        subprocess.run(["docker", "cp", str(td / "tests"), f"{cname}:/tests"], check=True, capture_output=True)
        try:
            vr = subprocess.run(["docker", "exec", cname, "bash", "-lc", "mkdir -p /logs/verifier && bash /tests/test.sh >/logs/verifier/test.log 2>&1; cat /logs/verifier/reward.txt 2>/dev/null || echo 0"], capture_output=True, text=True, timeout=180)
            reward = 1 if float(vr.stdout.strip().splitlines()[-1].strip()) >= 1.0 else 0
        except Exception:
            reward = 0
        with relay.lock:
            s = dict(relay.stats[cell_id])
        valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
        return {
            "bench": "tb21", "peer": peer, "model": model, "task": task_id,
            "valid": valid, "passed": reward if valid else 0, "exit": rc, "timed_out": timed_out,
            "calls": s["calls"], "errors": s["errors"], "http_429": s["http_429"],
            "tokens_total": s["input_tokens"] + s["output_tokens"],
            "cached_tokens": s["cached_tokens"],
            "list_cost": round(s["list_cost"], 6), "agent_s": agent_s,
        }
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def run_deepswe_cell(peer: str, model: str, task_id: str, gw: str, relay: PeerMeteredRelay, is_mistral: bool, deadline: int) -> dict:
    img, base_sha, lang = TASK_SPECS[task_id]
    instruction = (DEEP_SWE_TASKS / task_id / "instruction.md").read_text(encoding="utf-8")
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"peer_ds__{peer}__{m_slug}__{task_id}"
    cname = f"pds-{peer[:4]}-{m_slug[:6]}-{task_id[:10]}-{uuid.uuid4().hex[:5]}"
    relay_base_v1 = f"http://{gw}:{relay.port}/cell/{cell_id}/v1"

    subprocess.run(
        ["docker", "run", "-d", "--name", cname, "--network", "bridge", "--memory=6g", "--memory-swap=6g", "--cpus=2", *peer_mounts(peer), img, "sleep", str(deadline + 240)],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="pds-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent", "/logs/artifacts"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/ds-instruction.txt"], check=True, capture_output=True)
        run_cmd = build_peer_cmd_in_container(peer, model, relay_base_v1, tmp, cname, "/tmp/ds-instruction.txt", is_mistral)
        t0 = time.monotonic()
        timed_out = False
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 15)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)
        subprocess.run(["docker", "exec", cname, "bash", "-lc", f"cd /app && mkdir -p /logs/artifacts && git config --global --add safe.directory /app && git diff --binary {base_sha} HEAD > /logs/artifacts/model.patch"], capture_output=True, timeout=120)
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
        "bench": "deepswe", "peer": peer, "model": model, "task": task_id, "lang": lang,
        "valid": valid, "committed": head_sha != base_sha, "patch_bytes": len(patch_bytes), "uncommitted_bytes": wt_diff_bytes,
        "reward": int(ver.get("reward", 0)) if valid else 0,
        "f2p": float(ver.get("f2p", 0.0)), "p2p": float(ver.get("p2p", 0.0)), "partial": float(ver.get("partial", 0.0)),
        "exit": rc, "calls": s["calls"], "errors": s["errors"],
        "tokens_total": s["input_tokens"] + s["output_tokens"], "list_cost": round(s["list_cost"], 6), "agent_s": agent_s,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", choices=["tb21", "deepswe"], required=True)
    ap.add_argument("--upstream", choices=["opencode", "mistral"], required=True)
    ap.add_argument("--peers", required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--tasks", default="")
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument("--deadline", type=int, default=240)
    ap.add_argument("--out-name", required=True)
    ap.add_argument("--resume", action="store_true")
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

    peers = [x.strip() for x in args.peers.split(",") if x.strip()]
    models = [x.strip() for x in args.models.split(",") if x.strip()]
    if args.tasks:
        tasks = [x.strip() for x in args.tasks.split(",") if x.strip()]
    else:
        tasks = CORE_10_TB21 if args.bench == "tb21" else list(TASK_SPECS.keys())

    out_dir = HERE / "peer-results"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_jsonl = out_dir / args.out_name
    gw = docker_gateway()
    relay = PeerMeteredRelay(gw, up_url, keys, rewrite_dev_to_sys=is_mistral)
    print(f"PEER BENCH={args.bench} up={args.upstream} peers={peers} models={models} tasks={len(tasks)} lanes={args.lanes}", flush=True)

    schedule = [(p, m, t) for t in tasks for m in models for p in peers]
    cells = []
    if args.resume and out_jsonl.exists():
        for ln in out_jsonl.read_text().splitlines():
            if ln.strip():
                try: cells.append(json.loads(ln))
                except Exception: pass
        done = {(c["peer"], c["model"], c["task"]) for c in cells}
        schedule = [x for x in schedule if x not in done]

    total = len(cells) + len(schedule)
    lock = threading.Lock()
    fn = run_tb21_cell if args.bench == "tb21" else run_deepswe_cell
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = [ex.submit(fn, p, m, t, gw, relay, is_mistral, args.deadline) for (p, m, t) in schedule]
            for f in concurrent.futures.as_completed(futs):
                try:
                    rec = f.result()
                except Exception as e:
                    print(f"  PEER_ERR: {type(e).__name__}: {e}", flush=True)
                    continue
                with lock:
                    cells.append(rec)
                    with out_jsonl.open("a", encoding="utf-8") as fp:
                        fp.write(json.dumps(rec) + "\n")
                    if args.bench == "tb21":
                        print(f"  {len(cells):3d}/{total} {rec['peer']:14s} {rec['model'][:14]:14s} {rec['task']:24s} v={rec['valid']} p={rec['passed']} c={rec['calls']:2d} err={rec['errors']} tok={rec['tokens_total']:7d} $={rec['list_cost']:.4f} w={rec['agent_s']:5.1f}s", flush=True)
                    else:
                        print(f"  {len(cells):3d}/{total} {rec['peer']:14s} {rec['model'][:14]:14s} {rec['task'][:26]:26s} v={rec['valid']} r={rec['reward']} f2p={rec['f2p']:.2f} p2p={rec['p2p']:.2f} com={int(rec['committed'])} tok={rec['tokens_total']:7d} w={rec['agent_s']:5.1f}s", flush=True)
    finally:
        relay.stop()

    print(f"\n=== PEER SUMMARY ({args.bench} / {args.upstream}) ===")
    by = defaultdict(list)
    for c in cells: by[(c["model"], c["peer"])].append(c)
    for (m, p), rs in sorted(by.items()):
        val = [c for c in rs if c["valid"]]
        tok = sum(c["tokens_total"] for c in val) / max(1, len(val))
        cost = sum(c["list_cost"] for c in val) / max(1, len(val))
        wall = sum(c["agent_s"] for c in val) / max(1, len(val))
        if args.bench == "tb21":
            sol = sum(c["passed"] for c in val)
            print(f"  {m:22s} {p:15s} valid={len(val):2d}/{len(rs):2d} solve={sol:2d}/{len(val):2d} ({100*sol/max(1,len(val)):5.1f}%) tok={tok:8.0f} $={cost:.4f} w={wall:5.1f}s")
        else:
            rew = sum(c["reward"] for c in val)
            f2p = sum(c["f2p"] for c in val) / max(1, len(val))
            p2p = sum(c["p2p"] for c in val) / max(1, len(val))
            print(f"  {m:22s} {p:15s} valid={len(val):2d}/{len(rs):2d} solve={rew:2d}/{len(val):2d} f2p={f2p:.3f} p2p={p2p:.3f} tok={tok:8.0f} $={cost:.4f} w={wall:5.1f}s")


if __name__ == "__main__":
    main()
