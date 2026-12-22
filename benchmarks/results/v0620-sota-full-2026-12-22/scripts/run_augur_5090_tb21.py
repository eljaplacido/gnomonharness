#!/usr/bin/env python3
"""RTX 5090 Augur (R4ZZ3/Augur main @ 58c82e5) TB 2.1 core10 runner + live wire-contract check.

Verifies:
  - GET /ready (PR #17) returns 200 {"ready": true, "state": "serving", ...}
  - Live x-augur-* headers + augur_telemetry JSON (cache_hit_ratio, decode_tps, prefill_ms,
    spec_accept_rate, kv_used_pct, kv_status, moe_demand_copies_per_step, moe_slots, session_id)
  - Zero-egress local relay -> http://127.0.0.1:30255/v1
  - Paired TB 2.1 core10 (gnomon_default, reasoning_effort="low", 65536 ctx, 8192 out, deadline=240)
"""
from __future__ import annotations

import argparse
import json
import shutil
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import run_v0620_tb21 as base

AUGUR_BASE = "http://127.0.0.1:30255"
OUT_JSONL = base.OUT_DIR / "augur_main_core10_v0620_cells.jsonl"
SUMMARY_OUT = base.OUT_DIR / "augur_main_summary.json"


def wait_for_augur_ready(timeout_s: int = 360) -> tuple[str, dict]:
    deadline = time.monotonic() + timeout_s
    last = ""
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{AUGUR_BASE}/ready", timeout=5) as r:
                ready = json.loads(r.read().decode("utf-8"))
                if r.status == 200 and ready.get("ready") is True:
                    with urllib.request.urlopen(f"{AUGUR_BASE}/v1/models", timeout=5) as mr:
                        models = json.loads(mr.read().decode("utf-8"))
                        ids = [str(m.get("id", "")) for m in models.get("data", [])]
                        if ids:
                            print(f"AUGUR_READY /ready={ready} models={ids}", flush=True)
                            return ids[0], ready
        except Exception as e:
            last = f"{type(e).__name__}: {e}"
        time.sleep(5)
    raise RuntimeError(f"Augur /ready not ready after {timeout_s}s: {last}")


class AugurTelemetryRelay:
    def __init__(self, bind_host: str, upstream: str):
        self.upstream = upstream.rstrip("/")
        self.lock = threading.Lock()
        self.stats = defaultdict(lambda: {
            "calls": 0, "with_usage": 0, "input_tokens": 0, "cached_tokens": 0,
            "output_tokens": 0, "reasoning_tokens": 0, "model_ms": 0, "errors": 0,
            "x_augur_headers_seen": {}, "telemetry_samples": [],
            "decode_tps": [], "prefill_ms": [], "cache_hit_ratio": [],
            "spec_accept_rate": [], "kv_used_pct": [], "kv_statuses": set(),
            "moe_dc_per_step": [], "session_id_echo": False, "keepalives": 0,
        })
        relay = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass
            def do_POST(self):
                m = base.CELL_RE.match(self.path)
                cell_id, sub_path = (m.group(1), m.group(2)) if m else ("default", self.path)
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                is_stream = False
                try:
                    body = json.loads(raw.decode())
                    is_stream = bool(body.get("stream"))
                except Exception:
                    pass
                target_path = sub_path[3:] if (relay.upstream.endswith("/v1") and sub_path.startswith("/v1/")) else sub_path
                url = relay.upstream + target_path
                hdrs = {"Content-Type": "application/json", "Authorization": "Bearer local"}
                sid = self.headers.get("x-session-id") or self.headers.get("X-Session-Id")
                if sid:
                    hdrs["x-session-id"] = sid
                req = urllib.request.Request(url, data=raw, method="POST", headers=hdrs)
                t0 = time.monotonic()
                usage: dict = {}
                aug_tel: dict | None = None
                x_aug: dict[str, str] = {}
                keepalives = 0
                ok = False
                try:
                    with urllib.request.urlopen(req, timeout=600) as resp:
                        ok = (resp.status == 200)
                        for k, v in resp.headers.items():
                            if k.lower().startswith("x-augur-"):
                                x_aug[k.lower()] = v
                        ct = resp.headers.get("Content-Type", "application/json")
                        self.send_response(resp.status)
                        self.send_header("Content-Type", ct)
                        for k, v in x_aug.items():
                            self.send_header(k, v)
                        if "text/event-stream" in ct or is_stream:
                            self.send_header("Cache-Control", "no-cache")
                            self.send_header("Connection", "close")
                            self.end_headers()
                            for raw_line in resp:
                                self.wfile.write(raw_line)
                                self.wfile.flush()
                                line = raw_line.decode("utf-8", errors="ignore").strip()
                                if line.startswith(": keep-alive"):
                                    keepalives += 1
                                elif line.startswith("data:"):
                                    ds = line[5:].strip()
                                    if ds and ds != "[DONE]":
                                        try:
                                            ev = json.loads(ds)
                                            if ev.get("usage"):
                                                usage = base.parse_usage(ev)
                                            if isinstance(ev.get("augur_telemetry"), dict):
                                                aug_tel = ev["augur_telemetry"]
                                        except Exception:
                                            pass
                        else:
                            data = resp.read()
                            self.send_header("Content-Length", str(len(data)))
                            self.end_headers()
                            self.wfile.write(data)
                            try:
                                ev = json.loads(data.decode())
                                usage = base.parse_usage(ev)
                                if isinstance(ev.get("augur_telemetry"), dict):
                                    aug_tel = ev["augur_telemetry"]
                            except Exception:
                                pass
                except urllib.error.HTTPError as e:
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
                        s["keepalives"] += keepalives
                        if not ok:
                            s["errors"] += 1
                        if x_aug:
                            s["x_augur_headers_seen"].update(x_aug)
                            if "x-augur-session-id" in x_aug:
                                s["session_id_echo"] = True
                        if usage:
                            s["with_usage"] += 1
                            s["input_tokens"] += int(usage.get("input_tokens") or 0)
                            s["cached_tokens"] += int(usage.get("cached_tokens") or 0)
                            s["output_tokens"] += int(usage.get("output_tokens") or 0)
                            s["reasoning_tokens"] += int(usage.get("reasoning_tokens") or 0)
                        if aug_tel:
                            if len(s["telemetry_samples"]) < 3:
                                s["telemetry_samples"].append(aug_tel)
                            if aug_tel.get("session_id"):
                                s["session_id_echo"] = True
                            for key, dest in [
                                ("decode_tps", "decode_tps"),
                                ("prefill_ms", "prefill_ms"),
                                ("cache_hit_ratio", "cache_hit_ratio"),
                                ("spec_accept_rate", "spec_accept_rate"),
                                ("kv_used_pct", "kv_used_pct"),
                                ("moe_demand_copies_per_step", "moe_dc_per_step"),
                            ]:
                                v = aug_tel.get(key)
                                if isinstance(v, (int, float)):
                                    s[dest].append(float(v))
                            if aug_tel.get("kv_status"):
                                s["kv_statuses"].add(str(aug_tel["kv_status"]))

        self.server = ThreadingHTTPServer((bind_host, 0), H)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def run_cell(task_id: str, model_id: str, deadline: int, gw: str, relay: AugurTelemetryRelay) -> dict:
    td = base.TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text(encoding="utf-8")
    cell_id = f"augur_main__gnomon_default__{task_id}__a1"
    cname = f"tbaug-{task_id[:14]}-{uuid.uuid4().hex[:5]}"
    url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"

    subprocess.run(
        [
            "docker", "run", "-d", "--name", cname, "--network", "bridge",
            "--memory=4g", "--memory-swap=4g", "--cpus=2",
            "-v", f"{base.NODE_DIR}:/opt/node:ro",
            "-v", f"{base.DEFAULT_V0620_REPO}:/opt/gnomon:ro",
            img, "sleep", str(deadline + 300),
        ],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="tbaug-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)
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
execFileSync("/opt/node/bin/node", ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external"], {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
cfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 65536");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 8192");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "full"');
cfg += `\\n[endpoints.augur]\\nurl = {json.dumps(url)}\\nkind = "openai"\\nsampling = "provider"\\nreasoning_effort = "low"\\nmax_context_tokens = 65536\\nmax_tokens = 8192\\nstream = true\\n`;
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
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, `model = {json.dumps(model_id)}`);
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "augur"');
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
        if not timed_out:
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
            s = relay.stats[cell_id]
            rec = {
                "suite": "augur_main_58c82e5",
                "model": model_id,
                "arm": "gnomon_default",
                "task": task_id,
                "valid": 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0,
                "solved": reward if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0,
                "passed": reward,
                "exit": rc,
                "stop_reason": stop_reason,
                "calls": s["calls"],
                "errors": s["errors"],
                "prompt_tokens": s["input_tokens"],
                "cached_tokens": s["cached_tokens"],
                "completion_tokens": s["output_tokens"],
                "reasoning_tokens": s["reasoning_tokens"],
                "tokens_total": s["input_tokens"] + s["output_tokens"],
                "model_s": round(s["model_ms"] / 1000.0, 2),
                "agent_s": agent_s,
                "mean_decode_tps": round(statistics.mean(s["decode_tps"]), 1) if s["decode_tps"] else None,
                "mean_prefill_ms": round(statistics.mean(s["prefill_ms"]), 1) if s["prefill_ms"] else None,
                "mean_cache_hit_ratio": round(statistics.mean(s["cache_hit_ratio"]), 4) if s["cache_hit_ratio"] else None,
                "mean_spec_accept_rate": round(statistics.mean(s["spec_accept_rate"]), 4) if s["spec_accept_rate"] else None,
                "max_kv_used_pct": round(max(s["kv_used_pct"]), 2) if s["kv_used_pct"] else None,
                "kv_statuses": sorted(s["kv_statuses"]),
                "mean_moe_dc_per_step": round(statistics.mean(s["moe_dc_per_step"]), 2) if s["moe_dc_per_step"] else None,
                "session_id_echo": s["session_id_echo"],
                "keepalives": s["keepalives"],
                "x_augur_headers": sorted(s["x_augur_headers_seen"].keys()),
            }
        return rec
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--deadline", type=int, default=240)
    ap.add_argument("--wait-augur", type=int, default=360)
    args = ap.parse_args()

    model_id, ready_payload = wait_for_augur_ready(args.wait_augur)
    gw = base.docker_gateway()
    relay = AugurTelemetryRelay(gw, f"{AUGUR_BASE}/v1")
    base.OUT_DIR.mkdir(parents=True, exist_ok=True)
    if OUT_JSONL.exists():
        OUT_JSONL.unlink()

    cells = []
    try:
        for i, t in enumerate(base.CORE_10_TB21, 1):
            rec = run_cell(t, model_id, args.deadline, gw, relay)
            cells.append(rec)
            with OUT_JSONL.open("a", encoding="utf-8") as fp:
                fp.write(json.dumps(rec) + "\n")
            print(
                f"  AUG {i:2d}/10 {t:24s} v={rec['valid']} p={rec['passed']} stop={rec['stop_reason']:10s} "
                f"c={rec['calls']:2d} tok={rec['tokens_total']:6d} tps={rec['mean_decode_tps']} "
                f"hit={rec['mean_cache_hit_ratio']} spec={rec['mean_spec_accept_rate']} "
                f"kv={rec['max_kv_used_pct']} dc={rec['mean_moe_dc_per_step']} w={rec['agent_s']:5.1f}s",
                flush=True,
            )
    finally:
        relay.stop()

    val = [c for c in cells if c["valid"]]
    def _mean(k):
        xs = [c[k] for c in val if isinstance(c.get(k), (int, float))]
        return round(statistics.mean(xs), 4) if xs else None
    summary = {
        "augur_commit": "58c82e5",
        "ready_payload": ready_payload,
        "model": model_id,
        "valid": len(val),
        "solved": sum(c["solved"] for c in val),
        "solve_rate": round(sum(c["solved"] for c in val) / max(1, len(val)), 4),
        "mean_tokens": _mean("tokens_total"),
        "mean_wall_s": _mean("agent_s"),
        "mean_decode_tps": _mean("mean_decode_tps"),
        "mean_prefill_ms": _mean("mean_prefill_ms"),
        "mean_cache_hit_ratio": _mean("mean_cache_hit_ratio"),
        "mean_spec_accept_rate": _mean("mean_spec_accept_rate"),
        "max_kv_used_pct": max([c["max_kv_used_pct"] for c in val if c.get("max_kv_used_pct") is not None], default=None),
        "mean_moe_dc_per_step": _mean("mean_moe_dc_per_step"),
        "session_id_echo_cells": sum(1 for c in val if c["session_id_echo"]),
        "x_augur_headers_seen": sorted({h for c in val for h in c["x_augur_headers"]}),
        "keepalives_total": sum(c["keepalives"] for c in val),
    }
    SUMMARY_OUT.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"\n=== AUGUR 58c82e5 SUMMARY ===\n{json.dumps(summary, indent=2)}", flush=True)


if __name__ == "__main__":
    main()
