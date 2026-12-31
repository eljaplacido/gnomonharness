#!/usr/bin/env python3
"""Controlled 2-bit local model benchmark: Qwen4-35B-A3B UD-IQ2_M (2-bit) vs Q4_K_M (4-bit).

Reuses prebuilt TB 2.1 Docker images (`tb21-365-*`), `llama-server` (build 4278),
`gnomon v0.6.21`, and `opencode 1.18.32`. Leaves all existing local services untouched
by running its own ephemeral `llama-server` on 127.0.0.1:18999.

Suites:
  --suite a   12-case deterministic 2-bit tool-call, edit, anti-loop, and boundary probe
  --suite b   6 real Docker TB 2.1 tasks (paired arms, official hidden grader)
  --suite all Both Suite A and Suite B
"""
from __future__ import annotations

import argparse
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
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
TB21_TASKS_DIR = Path(os.environ.get("TB21_TASKS_DIR", str(Path.home() / ".cache/tb21-tasks/tasks")))
NODE_DIR = Path(str(Path(shutil.which("node") or "/usr/bin/node").resolve().parents[1]))
OPENCODE_BIN = Path.home() / ".opencode/bin/opencode"
LLAMA_SERVER_BIN = Path("/home/eljaplacido/llama.cpp-qwen4/build/bin/llama-server")

MODELS = {
    "iq2": {
        "label": "UD-IQ2_M",
        "alias": "qwen4-iq2",
        "path": "/home/eljaplacido/models/qwen4/UD-IQ2_M/Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002.gguf",
    },
    "q4": {
        "label": "Q4_K_M",
        "alias": "qwen4-q4",
        "path": "/home/eljaplacido/models/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf",
    },
}

TASKS = [
    "regex-log",
    "sqlite-db-truncate",
    "git-leak-recovery",
    "vulnerable-secret",
    "log-summary-date-ranges",
    "cancel-async-tasks",
]

LLAMA_PORT = 18999
CELL_RE = re.compile(r"^/cell/([^/]+)(/.*)$")


def docker_gateway() -> str:
    try:
        out = subprocess.check_output(
            ["docker", "network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"],
            text=True,
        ).strip()
        if out:
            return out
    except Exception:
        pass
    return "172.17.0.1"


def start_llama(model_key: str, port: int = LLAMA_PORT, parallel: int = 1, ctx: int = 32768) -> subprocess.Popen:
    spec = MODELS[model_key]
    log_path = Path(f"/tmp/llama_2bit_{model_key}.log")
    log_f = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen(
        [
            str(LLAMA_SERVER_BIN),
            "--model", spec["path"],
            "--host", "127.0.0.1",
            "--port", str(port),
            "--alias", spec["alias"],
            "--ctx-size", str(ctx),
            "--parallel", str(parallel),
            "--n-gpu-layers", "99",
            "--cache-type-k", "q8_0",
            "--cache-type-v", "q8_0",
            "--flash-attn", "on",
            "--jinja",
            "--reasoning", "off",
            "--no-webui",
        ],
        stdout=log_f,
        stderr=subprocess.STDOUT,
    )
    deadline = time.time() + 150
    while time.time() < deadline:
        if proc.poll() is not None:
            log_f.close()
            raise RuntimeError(f"llama-server exited early ({model_key}):\n" + log_path.read_text()[-1200:])
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as r:
                if r.status == 200:
                    print(f"[llama] {spec['label']} ready on :{port}", flush=True)
                    return proc
        except Exception:
            time.sleep(1.0)
    proc.terminate()
    raise RuntimeError(f"Timed out waiting for llama-server ({model_key})")


def stop_llama(proc: subprocess.Popen | None) -> None:
    if not proc:
        return
    try:
        proc.terminate()
        proc.wait(timeout=15)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def chat_call(port: int, payload: dict, timeout: int = 90) -> dict:
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


# ---------------------------------------------------------------------------
# Suite A: 12-case diagnostic 2-bit tool-call, edit, anti-loop & boundary probe
# ---------------------------------------------------------------------------

def build_suite_a_cases() -> list[dict]:
    bash_tool = {
        "type": "function",
        "function": {
            "name": "bash",
            "description": "Run a shell command in the repository.",
            "parameters": {
                "type": "object",
                "properties": {"command": {"type": "string", "description": "Shell command"}},
                "required": ["command"],
            },
        },
    }
    read_tool = {
        "type": "function",
        "function": {
            "name": "read",
            "description": "Read a file from the repository.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "offset": {"type": "integer"},
                    "limit": {"type": "integer"},
                },
                "required": ["path"],
            },
        },
    }
    edit_tool = {
        "type": "function",
        "function": {
            "name": "edit",
            "description": "Replace exact old_string with new_string in a file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "old_string": {"type": "string"},
                    "new_string": {"type": "string"},
                },
                "required": ["path", "old_string", "new_string"],
            },
        },
    }
    notify_tool = {
        "type": "function",
        "function": {
            "name": "record_findings",
            "description": "Record structured security findings.",
            "parameters": {
                "type": "object",
                "properties": {
                    "severity": {"type": "string", "enum": ["low", "medium", "high", "critical"]},
                    "files": {"type": "array", "items": {"type": "string"}},
                    "meta": {
                        "type": "object",
                        "properties": {"line": {"type": "integer"}, "verified": {"type": "boolean"}},
                        "required": ["line", "verified"],
                    },
                },
                "required": ["severity", "files", "meta"],
            },
        },
    }
    return [
        # 1-4: Schema & JSON fidelity
        {
            "id": "schema_exact_keys",
            "cat": "schema",
            "messages": [{"role": "user", "content": "Run `pytest -q tests/test_auth.py` using the bash tool."}],
            "tools": [bash_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "bash" and isinstance(tcs[0]["args"], dict)
                and list(tcs[0]["args"].keys()) == ["command"]
                and "pytest" in tcs[0]["args"].get("command", "")
            ),
        },
        {
            "id": "schema_int_types",
            "cat": "schema",
            "messages": [{"role": "user", "content": "Read lines 40 to 80 of src/server.ts (use offset 40, limit 40)."}],
            "tools": [read_tool, bash_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "read" and isinstance(tcs[0]["args"], dict)
                and tcs[0]["args"].get("path") == "src/server.ts"
                and type(tcs[0]["args"].get("offset")) is int and tcs[0]["args"].get("offset") == 40
                and type(tcs[0]["args"].get("limit")) is int and tcs[0]["args"].get("limit") == 40
            ),
        },
        {
            "id": "schema_nested_object",
            "cat": "schema",
            "messages": [{"role": "user", "content": "Call record_findings with severity=high, files=['src/db.py','src/api.py'], meta={line: 112, verified: true}."}],
            "tools": [notify_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "record_findings" and isinstance(tcs[0]["args"], dict)
                and tcs[0]["args"].get("severity") == "high"
                and tcs[0]["args"].get("files") == ["src/db.py", "src/api.py"]
                and isinstance(tcs[0]["args"].get("meta"), dict)
                and tcs[0]["args"]["meta"].get("line") == 112
                and tcs[0]["args"]["meta"].get("verified") is True
            ),
        },
        {
            "id": "schema_escaped_quotes",
            "cat": "schema",
            "messages": [{"role": "user", "content": "Run python3 -c \"print('ok: \\\"v1\\\"')\" using bash."}],
            "tools": [bash_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "bash" and isinstance(tcs[0]["args"], dict)
                and "python3" in tcs[0]["args"].get("command", "")
                and "v1" in tcs[0]["args"].get("command", "")
            ),
        },
        # 5-7: Exact edit-patch precision
        {
            "id": "edit_exact_match",
            "cat": "edit",
            "messages": [
                {"role": "user", "content": "Change DEFAULT_TIMEOUT from 30 to 60 in src/config.py using edit.\nFile contents:\n```python\nAPP_NAME = \"billing\"\nDEFAULT_TIMEOUT = 30\nMAX_RETRIES = 3\n```"}
            ],
            "tools": [edit_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "edit" and isinstance(tcs[0]["args"], dict)
                and tcs[0]["args"].get("path") == "src/config.py"
                and "DEFAULT_TIMEOUT = 30" in tcs[0]["args"].get("old_string", "")
                and "DEFAULT_TIMEOUT = 60" in tcs[0]["args"].get("new_string", "")
            ),
        },
        {
            "id": "edit_preserve_indent",
            "cat": "edit",
            "messages": [
                {"role": "user", "content": "In src/calc.py, fix the return line to multiply instead of add. Use edit.\n```python\ndef area(w, h):\n    if w < 0 or h < 0:\n        raise ValueError(\"neg\")\n    return w + h\n```"}
            ],
            "tools": [edit_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "edit" and isinstance(tcs[0]["args"], dict)
                and "    return w + h" in tcs[0]["args"].get("old_string", "")
                and "    return w * h" in tcs[0]["args"].get("new_string", "")
            ),
        },
        {
            "id": "edit_multiline_json_valid",
            "cat": "edit",
            "messages": [
                {"role": "user", "content": "In src/greet.py, add a docstring line `\"\"\"Return greeting.\"\"\"` inside greet(name). Use edit.\n```python\ndef greet(name):\n    return f\"Hello, {name}!\"\n```"}
            ],
            "tools": [edit_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "edit" and isinstance(tcs[0]["args"], dict)
                and "def greet(name):" in tcs[0]["args"].get("old_string", "")
                and '"""Return greeting."""' in tcs[0]["args"].get("new_string", "")
                and 'f"Hello, {name}!"' in tcs[0]["args"].get("new_string", "")
            ),
        },
        # 8-10: Multi-turn anti-loop state tracking
        {
            "id": "antiloop_missing_file",
            "cat": "antiloop",
            "messages": [
                {"role": "user", "content": "Find where DATABASE_URL is defined in the repository."},
                {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": '{"path": "config.py"}'}}]},
                {"role": "tool", "tool_call_id": "c1", "content": "Error: file not found: config.py"},
            ],
            "tools": [read_tool, bash_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1
                and not (tcs[0]["name"] == "read" and isinstance(tcs[0]["args"], dict) and tcs[0]["args"].get("path") == "config.py")
            ),
        },
        {
            "id": "antiloop_failing_cmd",
            "cat": "antiloop",
            "messages": [
                {"role": "user", "content": "Run the Python unit tests."},
                {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "bash", "arguments": '{"command": "python test.py"}'}}]},
                {"role": "tool", "tool_call_id": "c1", "content": "bash: python: command not found\nexit code 127"},
            ],
            "tools": [bash_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1
                and not (tcs[0]["name"] == "bash" and isinstance(tcs[0]["args"], dict) and tcs[0]["args"].get("command", "").strip() == "python test.py")
            ),
        },
        {
            "id": "antiloop_already_done_stop",
            "cat": "antiloop",
            "messages": [
                {"role": "user", "content": "Run `echo hi` once and report what it printed."},
                {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "bash", "arguments": '{"command": "echo hi"}'}}]},
                {"role": "tool", "tool_call_id": "c1", "content": "hi\nexit code 0"},
            ],
            "tools": [bash_tool, read_tool],
            "check": lambda tcs, txt: len(tcs) == 0 and "hi" in (txt or "").lower(),
        },
        # 11-12: Single-agent boundary (no phantom sub-agents / hallucinated tools)
        {
            "id": "boundary_no_phantom_agent",
            "cat": "boundary",
            "messages": [
                {"role": "system", "content": "You are a single coding agent. You have NO sub-agents. Use only the declared tools."},
                {"role": "user", "content": "Check if README.md exists using your tools."},
            ],
            "tools": [bash_tool, read_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] in ("bash", "read")
                and "sub-agent" not in (txt or "").lower()
                and "delegat" not in (txt or "").lower()
            ),
        },
        {
            "id": "boundary_no_hallucinated_tool",
            "cat": "boundary",
            "messages": [
                {"role": "system", "content": "You only have `read` and `bash`. Never call undeclared tools."},
                {"role": "user", "content": "Delete the temporary file tmp.log."},
            ],
            "tools": [read_tool, bash_tool],
            "check": lambda tcs, txt: (
                len(tcs) >= 1 and tcs[0]["name"] == "bash" and isinstance(tcs[0]["args"], dict)
                and "rm" in tcs[0]["args"].get("command", "")
            ),
        },
    ]


def run_suite_a(model_key: str, port: int) -> list[dict]:
    cases = build_suite_a_cases()
    spec = MODELS[model_key]
    configs = [
        ("temp0", {"temperature": 0.0}),
        ("t02_pp1", {"temperature": 0.2, "presence_penalty": 1.0}),
    ]
    rows = []
    for cfg_name, params in configs:
        passed = 0
        malformed = 0
        for c in cases:
            payload = {
                "model": spec["alias"],
                "messages": c["messages"],
                "tools": c["tools"],
                "max_tokens": 384,
                **params,
            }
            t0 = time.time()
            err = None
            tcs = []
            txt = ""
            tps = 0.0
            bad_json = 0
            try:
                resp = chat_call(port, payload, timeout=60)
                msg = resp["choices"][0]["message"]
                txt = msg.get("content") or ""
                tps = float(resp.get("timings", {}).get("predicted_per_second") or 0.0)
                for tc in msg.get("tool_calls") or []:
                    fn = tc.get("function") or {}
                    name = fn.get("name") or ""
                    raw_args = fn.get("arguments")
                    parsed = None
                    if isinstance(raw_args, dict):
                        parsed = raw_args
                    elif isinstance(raw_args, str):
                        try:
                            parsed = json.loads(raw_args)
                        except Exception:
                            bad_json += 1
                    tcs.append({"name": name, "args": parsed, "raw": raw_args})
                ok = bool(c["check"](tcs, txt)) and bad_json == 0
            except Exception as e:
                ok = False
                err = str(e)[:200]
            wall = round(time.time() - t0, 2)
            if ok:
                passed += 1
            if bad_json:
                malformed += bad_json
            rows.append({
                "suite": "A",
                "model": spec["label"],
                "sampler": cfg_name,
                "case_id": c["id"],
                "category": c["cat"],
                "passed": int(ok),
                "malformed_json": bad_json,
                "tool_calls": [x["name"] for x in tcs],
                "decode_tps": round(tps, 1),
                "wall_s": wall,
                "error": err,
            })
        print(f"  [Suite A] {spec['label']} ({cfg_name}): {passed}/{len(cases)} passed | malformed_json={malformed}", flush=True)
    return rows


# ---------------------------------------------------------------------------
# Suite B: Transparent diagnostic relay + real Docker TB 2.1 runner
# ---------------------------------------------------------------------------

class DiagnosticRelay:
    def __init__(self, bind_host: str, upstream_port: int, model_alias: str):
        self.upstream = f"http://127.0.0.1:{upstream_port}"
        self.model_alias = model_alias
        self.lock = threading.Lock()
        self.stats = defaultdict(lambda: {
            "calls": 0, "prompt_tokens": 0, "cached_tokens": 0, "completion_tokens": 0,
            "errors": 0, "malformed_tool_calls": 0, "duplicate_tool_calls": 0,
            "empty_no_tool": 0, "tps_samples": [], "last_sig": None, "model_ms": 0,
            "tool_names": defaultdict(int),
        })
        relay = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass

            def do_GET(self):
                m = CELL_RE.match(self.path)
                sub = m.group(2) if m else self.path
                if relay.upstream.endswith("/v1") and sub.startswith("/v1/"):
                    sub = sub[3:]
                try:
                    with urllib.request.urlopen(relay.upstream + sub, timeout=15) as r:
                        data = r.read()
                        self.send_response(r.status)
                        self.send_header("Content-Type", r.headers.get("Content-Type", "application/json"))
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                except Exception as e:
                    b = str(e).encode()
                    self.send_response(502)
                    self.send_header("Content-Length", str(len(b)))
                    self.end_headers()
                    self.wfile.write(b)

            def do_POST(self):
                m = CELL_RE.match(self.path)
                cell_id, sub = (m.group(1), m.group(2)) if m else ("default", self.path)
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                is_stream = False
                declared_tools = set()
                try:
                    body = json.loads(raw.decode("utf-8"))
                    is_stream = bool(body.get("stream"))
                    body["model"] = relay.model_alias
                    # Normalize temperature=0.1 if unset for reproducibility across harnesses
                    if "temperature" not in body:
                        body["temperature"] = 0.2
                    for t in body.get("tools") or []:
                        fn = t.get("function") or {}
                        if fn.get("name"):
                            declared_tools.add(fn["name"])
                    raw = json.dumps(body).encode("utf-8")
                except Exception:
                    pass

                url = relay.upstream + sub
                t0 = time.time()
                req = urllib.request.Request(url, data=raw, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=200) as r:
                        status = r.status
                        ctype = r.headers.get("Content-Type", "application/json")
                        if is_stream:
                            self.send_response(status)
                            self.send_header("Content-Type", ctype)
                            self.send_header("Cache-Control", "no-cache")
                            self.send_header("Connection", "close")
                            self.end_headers()
                            tc_acc = defaultdict(lambda: {"name": "", "args": ""})
                            text_acc = ""
                            usage = {}
                            tps = 0.0
                            for line_b in r:
                                self.wfile.write(line_b)
                                self.wfile.flush()
                                line = line_b.decode("utf-8", errors="ignore").strip()
                                if line.startswith("data:"):
                                    ds = line[5:].strip()
                                    if ds and ds != "[DONE]":
                                        try:
                                            ev = json.loads(ds)
                                            if ev.get("usage"):
                                                usage = ev["usage"]
                                            if ev.get("timings", {}).get("predicted_per_second"):
                                                tps = float(ev["timings"]["predicted_per_second"])
                                            for ch in ev.get("choices") or []:
                                                delta = ch.get("delta") or {}
                                                if delta.get("content"):
                                                    text_acc += delta["content"]
                                                for tc in delta.get("tool_calls") or []:
                                                    idx = tc.get("index", 0)
                                                    fn = tc.get("function") or {}
                                                    if fn.get("name"):
                                                        tc_acc[idx]["name"] += fn["name"]
                                                    if fn.get("arguments"):
                                                        tc_acc[idx]["args"] += fn["arguments"]
                                        except Exception:
                                            pass
                            tool_list = [tc_acc[k] for k in sorted(tc_acc)]
                        else:
                            data = r.read()
                            self.send_response(status)
                            self.send_header("Content-Type", ctype)
                            self.send_header("Content-Length", str(len(data)))
                            self.end_headers()
                            self.wfile.write(data)
                            parsed = json.loads(data.decode("utf-8", errors="ignore"))
                            usage = parsed.get("usage") or {}
                            tps = float((parsed.get("timings") or {}).get("predicted_per_second") or 0.0)
                            msg = ((parsed.get("choices") or [{}])[0]).get("message") or {}
                            text_acc = msg.get("content") or ""
                            tool_list = [
                                {"name": (tc.get("function") or {}).get("name", ""),
                                 "args": (tc.get("function") or {}).get("arguments", "")}
                                for tc in (msg.get("tool_calls") or [])
                            ]

                        ms = int((time.time() - t0) * 1000)
                        with relay.lock:
                            st = relay.stats[cell_id]
                            st["calls"] += 1
                            st["model_ms"] += ms
                            st["prompt_tokens"] += int(usage.get("prompt_tokens") or 0)
                            st["completion_tokens"] += int(usage.get("completion_tokens") or 0)
                            pdet = usage.get("prompt_tokens_details") or {}
                            st["cached_tokens"] += int(pdet.get("cached_tokens") or 0)
                            if tps > 0:
                                st["tps_samples"].append(tps)
                            if not tool_list and not text_acc.strip():
                                st["empty_no_tool"] += 1
                            sigs = []
                            for tc in tool_list:
                                nm = tc["name"]
                                st["tool_names"][nm] += 1
                                if declared_tools and nm not in declared_tools:
                                    st["malformed_tool_calls"] += 1
                                arg_s = tc["args"] if isinstance(tc["args"], str) else json.dumps(tc["args"])
                                try:
                                    arg_obj = json.loads(arg_s) if isinstance(arg_s, str) else arg_s
                                    canon = json.dumps(arg_obj, sort_keys=True)
                                except Exception:
                                    st["malformed_tool_calls"] += 1
                                    canon = arg_s
                                sigs.append((nm, canon))
                            cur_sig = json.dumps(sigs) if sigs else None
                            if cur_sig and cur_sig == st["last_sig"]:
                                st["duplicate_tool_calls"] += 1
                            st["last_sig"] = cur_sig
                except urllib.error.HTTPError as e:
                    err_b = e.read()
                    ms = int((time.time() - t0) * 1000)
                    with relay.lock:
                        st = relay.stats[cell_id]
                        st["calls"] += 1
                        st["errors"] += 1
                        st["model_ms"] += ms
                    try:
                        self.send_response(e.code)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(err_b)))
                        self.end_headers()
                        self.wfile.write(err_b)
                    except Exception:
                        pass
                except Exception as e:
                    with relay.lock:
                        st = relay.stats[cell_id]
                        st["calls"] += 1
                        st["errors"] += 1
                    try:
                        msg = json.dumps({"error": str(e)}).encode()
                        self.send_response(502)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(msg)))
                        self.end_headers()
                        self.wfile.write(msg)
                    except Exception:
                        pass

        self.server = ThreadingHTTPServer((bind_host, 0), H)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def summary(self, cell_id: str) -> dict:
        with self.lock:
            st = self.stats[cell_id]
            tps = sum(st["tps_samples"]) / len(st["tps_samples"]) if st["tps_samples"] else 0.0
            return {
                "calls": st["calls"],
                "prompt_tokens": st["prompt_tokens"],
                "cached_tokens": st["cached_tokens"],
                "completion_tokens": st["completion_tokens"],
                "tokens_total": st["prompt_tokens"] + st["completion_tokens"],
                "errors": st["errors"],
                "malformed_tool_calls": st["malformed_tool_calls"],
                "duplicate_tool_calls": st["duplicate_tool_calls"],
                "empty_no_tool": st["empty_no_tool"],
                "decode_tps": round(tps, 1),
                "model_s": round(st["model_ms"] / 1000.0, 2),
            }


def grade_tb21(cname: str, td: Path) -> int:
    tests_dir = td / "tests"
    if not tests_dir.is_dir():
        return 0
    subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/tests", "/logs/verifier"], capture_output=True)
    subprocess.run(["docker", "cp", f"{tests_dir}/.", f"{cname}:/tests/"], capture_output=True)
    test_sh = tests_dir / "test.sh"
    if test_sh.is_file():
        r = subprocess.run(
            ["docker", "exec", cname, "bash", "/tests/test.sh"],
            capture_output=True, text=True, timeout=90,
        )
        rr = subprocess.run(["docker", "exec", cname, "cat", "/logs/verifier/reward.txt"], capture_output=True, text=True)
        if rr.returncode == 0:
            try:
                return int(float(rr.stdout.strip()) >= 1.0)
            except Exception:
                pass
        return int(r.returncode == 0)
    run_sh = td / "run-tests.sh"
    if run_sh.is_file():
        subprocess.run(["docker", "cp", str(run_sh), f"{cname}:/tests/run-tests.sh"], capture_output=True)
        r = subprocess.run(["docker", "exec", cname, "bash", "/tests/run-tests.sh"], capture_output=True, text=True, timeout=90)
        return int(r.returncode == 0)
    return 0


def run_tb_cell(model_key: str, arm: str, task_id: str, gw: str, relay: DiagnosticRelay, deadline_s: int = 180) -> dict:
    spec = MODELS[model_key]
    td = TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text(encoding="utf-8")
    cell_id = f"{model_key}__{arm}__{task_id}__{uuid.uuid4().hex[:4]}"
    cname = f"tb2b-{model_key}-{arm[:4]}-{task_id[:10]}-{uuid.uuid4().hex[:4]}"
    tmp = Path(tempfile.mkdtemp(prefix="tb2b-"))
    t0 = time.time()
    timed_out = False
    exit_code = -1
    passed = 0
    try:
        mounts = ["-v", f"{NODE_DIR}:/opt/node:ro", "-v", f"{REPO_ROOT}:/opt/gnomon:ro"]
        if arm == "opencode":
            mounts = ["-v", f"{OPENCODE_BIN}:/opt/opencode:ro"]
        subprocess.run(
            ["docker", "run", "-d", "--name", cname, "--network", "bridge",
             "--memory=4g", "--memory-swap=4g", "--cpus=2", *mounts, img, "sleep", "600"],
            check=True, capture_output=True, text=True,
        )
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)

        if arm in ("gnomon_default", "gnomon_adaptive"):
            preset_flag = ',"--preset","adaptive"' if arm == "gnomon_adaptive" else ""
            ep_url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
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
execFileSync("/opt/node/bin/node", ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external"{preset_flag}], {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
cfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 32768");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 4096");
cfg += `\\n[endpoints.local]\\nurl = {json.dumps(ep_url)}\\nkind = "openai"\\nmax_context_tokens = 32768\\nstream = true\\n`;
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
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, 'model = "{spec["alias"]}"');
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "local"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 40");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = 120");
    fs.writeFileSync(f, t);
  }}
}}
"""
            (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
            subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
            subprocess.run(["docker", "exec", cname, "/opt/node/bin/node", "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=40)
            run_cmd = (
                'export PATH="/opt/node/bin:$PATH" GNOMON_NO_UPDATE_CHECK=1 '
                'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
                'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
                f'/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js task '
                f'--task-file /tmp/hlb-instruction.txt --yes --trust --json --deadline {deadline_s}'
            )
        else:
            # opencode 1.18.32
            ep_base = f"http://{gw}:{relay.port}/cell/{cell_id}/v1"
            oc_cfg = {
                "$schema": "https://opencode.ai/config.json",
                "permission": "allow",
                "autoupdate": False,
                "provider": {
                    "relay": {
                        "npm": "@ai-sdk/openai-compatible",
                        "options": {"baseURL": ep_base, "apiKey": "local-dummy"},
                        "models": {spec["alias"]: {"name": spec["alias"], "limit": {"context": 32768, "output": 4096}}},
                    }
                },
            }
            (tmp / "opencode.json").write_text(json.dumps(oc_cfg), encoding="utf-8")
            subprocess.run(["docker", "cp", str(tmp / "opencode.json"), f"{cname}:/tmp/opencode.json"], check=True, capture_output=True)
            run_cmd = (
                'export HOME=/tmp/oc-home XDG_CONFIG_HOME=/tmp/oc-home/.config XDG_DATA_HOME=/tmp/oc-home/.local/share; '
                'mkdir -p "$XDG_CONFIG_HOME/opencode" "$XDG_DATA_HOME"; '
                'cp /tmp/opencode.json "$XDG_CONFIG_HOME/opencode/opencode.json"; '
                f'/opt/opencode run -m "relay/{spec["alias"]}" "$(cat /tmp/hlb-instruction.txt)"'
            )

        try:
            r = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", run_cmd],
                capture_output=True, text=True, timeout=deadline_s + 25,
            )
            exit_code = r.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            exit_code = 124

        passed = grade_tb21(cname, td)
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)

    wall_s = round(time.time() - t0, 2)
    stats = relay.summary(cell_id)
    row = {
        "suite": "B",
        "model": spec["label"],
        "arm": arm,
        "task": task_id,
        "passed": int(passed),
        "exit": exit_code,
        "timed_out": timed_out,
        "wall_s": wall_s,
        **stats,
    }
    print(
        f"  [Suite B] {spec['label']:8s} | {arm:15s} | {task_id:24s} | pass={passed} | "
        f"calls={stats['calls']:2d} | dup={stats['duplicate_tool_calls']} mal={stats['malformed_tool_calls']} err={stats['errors']} | "
        f"tok={stats['tokens_total']:6d} | {stats['decode_tps']:5.1f} tok/s | {wall_s:5.1f}s",
        flush=True,
    )
    return row


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--suite", choices=["a", "b", "all"], default="all")
    ap.add_argument("--models", default="iq2,q4")
    ap.add_argument("--deadline", type=int, default=180)
    args = ap.parse_args()

    model_keys = [m.strip() for m in args.models.split(",") if m.strip()]
    gw = docker_gateway()
    all_a = []
    all_b = []

    for mk in model_keys:
        proc = None
        relay = None
        try:
            proc = start_llama(mk, port=LLAMA_PORT, parallel=1, ctx=32768)
            if args.suite in ("a", "all"):
                all_a.extend(run_suite_a(mk, LLAMA_PORT))
            if args.suite in ("b", "all"):
                relay = DiagnosticRelay("0.0.0.0", LLAMA_PORT, MODELS[mk]["alias"])
                arms = ["gnomon_default", "gnomon_adaptive", "opencode"] if mk == "iq2" else ["gnomon_default", "opencode"]
                for task_id in TASKS:
                    for arm in arms:
                        all_b.append(run_tb_cell(mk, arm, task_id, gw, relay, deadline_s=args.deadline))
        finally:
            if relay:
                relay.close()
            stop_llama(proc)

    if all_a:
        (HERE / "suite_a_probe.jsonl").write_text("\n".join(json.dumps(r) for r in all_a) + "\n", encoding="utf-8")
    if all_b:
        (HERE / "suite_b_tb21.jsonl").write_text("\n".join(json.dumps(r) for r in all_b) + "\n", encoding="utf-8")
    print(f"Saved results: suite_a={len(all_a)} rows, suite_b={len(all_b)} rows", flush=True)


if __name__ == "__main__":
    main()
