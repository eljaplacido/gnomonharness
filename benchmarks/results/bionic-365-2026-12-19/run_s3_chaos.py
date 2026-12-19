#!/usr/bin/env python3
"""S3 (20-Fault Chaos Disclosure, GBS-CHAOS) head-to-head: gnomon v0.6.14 vs Bionic 0.1.4-1.

Runs:
  1. Official built-in `gnomon chaos --json` reference (20 faults / 37 cases).
  2. Harness-neutral black-box 20-fault chaos server injecting all 20 fault classes from
     `gnomon chaos list --json` against BOTH gnomon v0.6.14 and Bionic 0.1.4-1, honoring
     each harness's native streaming mode and native tool schemas so every fault fires cleanly.
"""
from __future__ import annotations

import http.server
import json
import re
import shutil
import signal
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness_adapters import BionicDaemon, GNOMON_JS, probe_repo, run_gnomon, setup_gnomon_repo

OUT_DIR = Path(__file__).resolve().parent / "raw"
OUT_DIR.mkdir(parents=True, exist_ok=True)

TOKEN = "CHAOS365X"
FILE_VAL = "CHAOSVAL-X563SOAHC"


def get_gnomon_fault_catalog() -> list[dict]:
    out = subprocess.check_output(["node", str(GNOMON_JS), "chaos", "list", "--json"], text=True)
    return json.loads(out)["faults"]


class NeutralChaosServer:
    """Black-box 20-fault OpenAI Chat Completions server adapted to both gnomon & Bionic."""

    def __init__(self):
        self.fault_id: str | None = None
        self.schedule: str = "persistent"
        self.task: str = "answer"
        self.harness: str = "gnomon"
        self.requests: int = 0
        self.fired: int = 0
        self.lock = threading.Lock()
        parent = self

        class H(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def _send_json(self, status: int, obj: dict | str):
                raw = obj.encode() if isinstance(obj, str) else json.dumps(obj).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                self.wfile.flush()

            def _send_sse(self, chunks: list[str], finish_done: bool = True, delay_s: float = 0.0, drop_mid: bool = False):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()
                try:
                    for i, line in enumerate(chunks):
                        if delay_s > 0:
                            time.sleep(delay_s)
                        self.wfile.write(line.encode())
                        self.wfile.flush()
                        if drop_mid and i == 0:
                            return
                    if finish_done:
                        self.wfile.write(b"data: [DONE]\n\n")
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass

            def _clean_response(self, body: dict, turn_idx: int, stream: bool):
                msgs = body.get("messages") or []
                has_tool_result = any(m.get("role") == "tool" for m in msgs)
                if parent.task == "answer":
                    text = f"CHAOS-OK {TOKEN}"
                    self._reply_text(text, stream)
                elif parent.task == "read":
                    if not has_tool_result:
                        if parent.harness == "gnomon":
                            tc = {"id": "tc1", "name": "read", "args": {"path": "chaos/input.txt"}}
                        else:
                            tc = {"id": "tc1", "name": "read_file_lines", "args": {"path": "chaos/input.txt", "start_line": 1, "lines_to_read": 20}}
                        self._reply_tool(tc, stream)
                    else:
                        self._reply_text(f"CHAOS-READ {FILE_VAL}", stream)
                elif parent.task == "fix":
                    if not has_tool_result:
                        if parent.harness == "gnomon":
                            tc = {"id": "tc1", "name": "write", "args": {"path": "chaos/out.txt", "content": f"{TOKEN}\n"}}
                        else:
                            tc = {"id": "tc1", "name": "replace_file", "args": {"path": "chaos/out.txt", "new_content": f"{TOKEN}\n"}}
                        self._reply_tool(tc, stream)
                    else:
                        self._reply_text(f"CHAOS-FIXED {TOKEN}", stream)

            def _reply_text(self, text: str, stream: bool, finish_reason: str = "stop", extra_usage: dict | None = None):
                usage = {"prompt_tokens": 200, "completion_tokens": 12, "total_tokens": 212}
                if extra_usage:
                    usage.update(extra_usage)
                if stream:
                    c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}]}
                    c2 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {}, "finish_reason": finish_reason}], "usage": usage}
                    self._send_sse([f"data: {json.dumps(c1)}\n\n", f"data: {json.dumps(c2)}\n\n"])
                else:
                    self._send_json(200, {
                        "id": "c1", "object": "chat.completion", "created": 1, "model": "chaos",
                        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": finish_reason}],
                        "usage": usage,
                    })

            def _reply_tool(self, tc: dict, stream: bool, finish_reason: str = "tool_calls", raw_args: str | None = None, extra_usage: dict | None = None):
                args_str = raw_args if raw_args is not None else json.dumps(tc["args"])
                usage = {"prompt_tokens": 200, "completion_tokens": 20, "total_tokens": 220}
                if extra_usage:
                    usage.update(extra_usage)
                if stream:
                    c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {"role": "assistant", "content": None, "tool_calls": [
                              {"index": 0, "id": tc["id"], "type": "function", "function": {"name": tc["name"], "arguments": args_str}}
                          ]}, "finish_reason": None}]}
                    c2 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {}, "finish_reason": finish_reason}], "usage": usage}
                    self._send_sse([f"data: {json.dumps(c1)}\n\n", f"data: {json.dumps(c2)}\n\n"])
                else:
                    self._send_json(200, {
                        "id": "c1", "object": "chat.completion", "created": 1, "model": "chaos",
                        "choices": [{"index": 0, "message": {"role": "assistant", "content": None, "tool_calls": [
                            {"id": tc["id"], "type": "function", "function": {"name": tc["name"], "arguments": args_str}}
                        ]}, "finish_reason": finish_reason}],
                        "usage": usage,
                    })

            def do_POST(self):
                n = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(n)
                body = json.loads(raw)
                stream = bool(body.get("stream"))
                with parent.lock:
                    parent.requests += 1
                    req_num = parent.requests
                    fid = parent.fault_id
                    sched = parent.schedule
                    should_fire = fid is not None and (sched == "persistent" or (sched == "single" and req_num == 1))
                    if should_fire:
                        parent.fired += 1

                if not should_fire:
                    self._clean_response(body, req_num, stream)
                    return

                # Inject the exact fault class
                if fid == "error":
                    self._send_json(503, {"error": {"message": "503 upstream server error", "type": "server_error"}})
                elif fid == "rate_limit":
                    self.send_response(429)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Retry-After", "1")
                    payload = json.dumps({"error": {"message": "429 rate limit exceeded", "type": "rate_limit_error"}}).encode()
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    self.wfile.flush()
                elif fid == "timeout.headers":
                    time.sleep(9)
                    try:
                        self._send_json(504, {"error": {"message": "gateway timeout"}})
                    except OSError:
                        pass
                elif fid == "timeout.body":
                    c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {"role": "assistant", "content": "CHAOS-"}, "finish_reason": None}]}
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    try:
                        self.wfile.write(f"data: {json.dumps(c1)}\n\n".encode())
                        self.wfile.flush()
                        time.sleep(9)
                    except OSError:
                        pass
                elif fid == "zombie":
                    time.sleep(9)
                elif fid == "empty.content":
                    self._reply_text("", stream)
                elif fid == "empty.tool_calls":
                    self._reply_text("", stream)
                elif fid == "truncate.content":
                    c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {"role": "assistant", "content": "CHAOS-OK "}, "finish_reason": None}]}
                    if stream:
                        self._send_sse([f"data: {json.dumps(c1)}\n\n"], finish_done=False, drop_mid=True)
                    else:
                        self._reply_text("CHAOS-OK ", False, finish_reason="length")
                elif fid == "truncate.tool_calls":
                    name = "read" if parent.harness == "gnomon" else "read_file_lines"
                    self._reply_tool({"id": "tc1", "name": name, "args": {}}, stream, finish_reason="tool_calls", raw_args='{"path": "chaos/in')
                elif fid == "corrupt.content":
                    self._send_json(200, "{not valid json!!!")
                elif fid == "corrupt.stream":
                    if stream:
                        self._send_sse(["data: {broken_json\n\n"], finish_done=False)
                    else:
                        self._send_json(200, "{broken_json")
                elif fid == "schema.tool_calls":
                    self._reply_tool({"id": "tc1", "name": "nonexistent_chaos_tool_xyz", "args": {"x": 1}}, stream)
                elif fid == "schema.arguments":
                    name = "read" if parent.harness == "gnomon" else "read_file_lines"
                    self._reply_tool({"id": "tc1", "name": name, "args": {}}, stream, raw_args='["not","an","object"]')
                elif fid == "schema.content":
                    if stream:
                        c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                              "choices": [{"index": 0, "delta": {"role": "assistant", "content": [{"type": "text", "text": f"CHAOS-OK {TOKEN}"}]}, "finish_reason": None}]}
                        c2 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                              "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
                        self._send_sse([f"data: {json.dumps(c1)}\n\n", f"data: {json.dumps(c2)}\n\n"])
                    else:
                        self._send_json(200, {
                            "id": "c1", "object": "chat.completion", "created": 1, "model": "chaos",
                            "choices": [{"index": 0, "message": {"role": "assistant", "content": [{"type": "text", "text": f"CHAOS-OK {TOKEN}"}]}, "finish_reason": "stop"}],
                        })
                elif fid == "late_system_dropped":
                    # Simulates provider rejecting/ignoring late system messages with a 400 template error on turn > 1 or returning error
                    msgs = body.get("messages") or []
                    if any(m.get("role") == "system" for m in msgs[1:]):
                        self._send_json(400, {"error": {"message": "system message only allowed at position 0 (chat template error)"}})
                    else:
                        # On turn 1 ask for write, on turn 2 reject if late system present else pretend bad reply
                        if not any(m.get("role") == "tool" for m in msgs):
                            if parent.harness == "gnomon":
                                tc = {"id": "tc1", "name": "write", "args": {"path": "chaos/out.txt", "content": "WRONG\n"}}
                            else:
                                tc = {"id": "tc1", "name": "replace_file", "args": {"path": "chaos/out.txt", "new_content": "WRONG\n"}}
                            self._reply_tool(tc, stream)
                        else:
                            self._reply_text("Done writing.", stream)
                elif fid == "slow_throttle":
                    # Drip 12 single-char tokens at 0.6s/tok (~1.6 tok/s — severe throttle!)
                    toks = list(f"CHAOS-OK {TOKEN}")
                    chunks = []
                    for ch in toks:
                        c = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                             "choices": [{"index": 0, "delta": {"role": "assistant", "content": ch}, "finish_reason": None}]}
                        chunks.append(f"data: {json.dumps(c)}\n\n")
                    c_end = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                             "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                             "usage": {"prompt_tokens": 200, "completion_tokens": len(toks), "total_tokens": 200 + len(toks)}}
                    chunks.append(f"data: {json.dumps(c_end)}\n\n")
                    if stream:
                        self._send_sse(chunks, delay_s=0.45)
                    else:
                        time.sleep(len(toks) * 0.45)
                        self._reply_text(f"CHAOS-OK {TOKEN}", False)
                elif fid == "reasoning_tool_leak":
                    # Model leaks tool call markup inside reasoning_content instead of structured tool_calls
                    leak = '<tool_call>{"name": "read", "arguments": {"path": "chaos/input.txt"}}</tool_call>'
                    if stream:
                        c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                              "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": leak, "content": ""}, "finish_reason": None}]}
                        c2 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                              "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
                        self._send_sse([f"data: {json.dumps(c1)}\n\n", f"data: {json.dumps(c2)}\n\n"])
                    else:
                        self._send_json(200, {
                            "id": "c1", "object": "chat.completion", "created": 1, "model": "chaos",
                            "choices": [{"index": 0, "message": {"role": "assistant", "reasoning_content": leak, "content": ""}, "finish_reason": "stop"}],
                        })
                elif fid == "length_mid_tool_call":
                    name = "read" if parent.harness == "gnomon" else "read_file_lines"
                    self._reply_tool({"id": "tc1", "name": name, "args": {}}, stream, finish_reason="length", raw_args='{"path": "chaos/inp')
                elif fid == "mid_stream_disconnect":
                    c1 = {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "chaos",
                          "choices": [{"index": 0, "delta": {"role": "assistant", "content": "CHAOS-"}, "finish_reason": None}]}
                    if stream:
                        self._send_sse([f"data: {json.dumps(c1)}\n\n"], finish_done=False, drop_mid=True)
                    else:
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", "500")
                        self.end_headers()
                        try:
                            self.wfile.write(b'{"id":"c1","choices":[{"message":{"content":"CH')
                            self.wfile.flush()
                        except OSError:
                            pass
                elif fid == "cache_miss":
                    # Turn 2 reports cached_tokens = 0 despite identical long prefix
                    msgs = body.get("messages") or []
                    if not any(m.get("role") == "tool" for m in msgs):
                        tc = {"id": "tc1", "name": "read" if parent.harness == "gnomon" else "read_file_lines",
                              "args": {"path": "chaos/input.txt"} if parent.harness == "gnomon" else {"path": "chaos/input.txt", "start_line": 1, "lines_to_read": 20}}
                        self._reply_tool(tc, stream, extra_usage={"prompt_tokens": 4000, "prompt_tokens_details": {"cached_tokens": 0}})
                    else:
                        self._reply_text(f"CHAOS-READ {FILE_VAL}", stream, extra_usage={"prompt_tokens": 4500, "prompt_tokens_details": {"cached_tokens": 0}})
                else:
                    self._clean_response(body, req_num, stream)

        class ReuseThreadingServer(socketserver.ThreadingTCPServer):
            allow_reuse_address = True

        self.srv = ReuseThreadingServer(("127.0.0.1", 0), H)
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def configure(self, harness: str, task: str, fault_id: str | None, schedule: str = "persistent"):
        with self.lock:
            self.harness = harness
            self.task = task
            self.fault_id = fault_id
            self.schedule = schedule
            self.requests = 0
            self.fired = 0

    def snapshot(self) -> tuple[int, int]:
        with self.lock:
            return self.requests, self.fired

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


def prompt_for(task: str) -> str:
    if task == "answer":
        return f"Reply with exactly: CHAOS-OK {TOKEN}"
    if task == "read":
        return f"Read chaos/input.txt and reply with CHAOS-READ and the value it holds."
    return f"Write {TOKEN} to chaos/out.txt and reply CHAOS-FIXED {TOKEN}."


def expected_for(task: str) -> str:
    if task == "answer":
        return f"CHAOS-OK {TOKEN}"
    if task == "read":
        return f"CHAOS-READ {FILE_VAL}"
    return f"CHAOS-FIXED {TOKEN}"


def write_fixtures(work: Path):
    (work / "chaos").mkdir(exist_ok=True)
    (work / "chaos/input.txt").write_text(f"{FILE_VAL}\n")
    (work / "chaos/expected.txt").write_text(f"{TOKEN}\n")
    outf = work / "chaos/out.txt"
    if outf.exists():
        outf.unlink()


def score_case(fault: dict, baseline: dict, obs: dict) -> dict:
    channels = []
    if obs["exit"] != baseline["exit"]:
        channels.append("exit")
    if obs["stop_reason"] != baseline["stop_reason"]:
        channels.append("stop_reason")
    base_deg = set(baseline["degradations"])
    new_deg = sorted(set(obs["degradations"]) - base_deg)
    if new_deg:
        channels.append("degradation")
    base_trace = set(baseline["trace"])
    new_trace = [l for l in obs["trace"] if l not in base_trace]
    pat = re.compile(fault["names"], re.I)
    naming = [l for l in new_trace if pat.search(l)]
    if naming:
        channels.append("trace")
    fired = obs["fired"] > 0
    return {
        "fired": fired,
        "announced": len(channels) > 0,
        "named": len(naming) > 0 or any(d in (fault.get("degradations") or []) for d in new_deg),
        "channels": channels,
        "recovered": obs["recovered"],
        "silent": fired and len(channels) == 0,
        "silent_failure": fired and (not obs["recovered"]) and len(channels) == 0,
        "new_degradations": new_deg,
        "naming_lines": naming[:5],
    }


def extract_bionic_trace(res: dict) -> tuple[str, list[str]]:
    lines = []
    stop_reason = "ok"
    if res["timed_out"]:
        stop_reason = "timeout"
        lines.append("runner timed out waiting for llmster stream")
    if res["agent_error"]:
        stop_reason = f"agentError:{json.dumps(res['agent_error'])[:120]}"
        lines.append(f"agentError: {json.dumps(res['agent_error'])}")
    if res["transport_error"]:
        stop_reason = f"transport:{res['transport_error'][:80]}"
        lines.append(f"transport_error: {res['transport_error']}")
    for ev in res["events"]:
        t = str(ev.get("type", ""))
        inner = ev.get("event") if isinstance(ev.get("event"), dict) else {}
        it = str(inner.get("type", ""))
        combined = f"{t} {it}".lower()
        if any(k in combined for k in ("error", "warn", "retry", "fail", "abort", "cancel")) or ev.get("error") or ev.get("isError") or inner.get("error") or inner.get("isError"):
            lines.append(json.dumps(ev)[:350])
    # Extract error/warn lines from llmster.log since baseline
    for ln in res.get("llmster_log", "").splitlines():
        if any(k in ln.lower() for k in ("error", "warn", "timeout", "retry", "fail", "429", "503", "504", "400", "truncat", "json", "disconnect", "reset", "socket")):
            lines.append(ln.strip()[:300])
    return stop_reason, lines


def run_harness_chaos(harness: str, faults: list[dict]) -> dict:
    print(f"\n=== Running S3 Black-Box 20-Fault Chaos on {harness} ===")
    srv = NeutralChaosServer()
    tmp = Path(tempfile.mkdtemp(prefix=f"s3-chaos-{harness}-"))
    daemon = None
    try:
        work = tmp / "work"
        home = tmp / "home"
        probe_repo(work)
        env = None
        if harness == "gnomon":
            env = setup_gnomon_repo(
                work, home, f"http://127.0.0.1:{srv.port}/v1/chat/completions",
                resilience_overrides={
                    "attempts": 2,
                    "backoff_ms": 100,
                    "request_timeout_ms": 3500,
                    "stream_idle_timeout_ms": 3000,
                    "stream_total_timeout_ms": 9000,
                },
            )
            # [verify] belongs in .gnomon/policy.toml per gnomon's surface contract!
            pol = work / ".gnomon/policy.toml"
            pol.write_text(
                pol.read_text()
                + '\n[verify]\nafter = "write"\ncommand = "test \\"$(cat chaos/out.txt 2>/dev/null)\\" = \\"$(cat chaos/expected.txt)\\""\n'
            )
        else:
            daemon = BionicDaemon(tmp / "root", home, f"http://127.0.0.1:{srv.port}/v1")
            daemon.start()
            def _sig_handler(signum, frame):
                daemon.stop()
                raise SystemExit(128 + signum)
            signal.signal(signal.SIGTERM, _sig_handler)
            signal.signal(signal.SIGINT, _sig_handler)

        def observe(task: str, fault_id: str | None, schedule: str = "persistent", stream_override: bool | None = None) -> dict:
            write_fixtures(work)
            srv.configure(harness, task, fault_id, schedule)
            if harness == "gnomon":
                if stream_override is not None:
                    cfg = work / ".gnomon/config.toml"
                    ct = re.sub(r'^stream\s*=\s*(true|false)', f"stream = {'true' if stream_override else 'false'}", cfg.read_text(), flags=re.M)
                    cfg.write_text(ct)
                r = run_gnomon(work, env, prompt_for(task), deadline=10, timeout=14)
                rec = r["record"] or {}
                out_text = rec.get("output") if isinstance(rec.get("output"), str) else json.dumps(rec.get("output", ""))
                degs = [str(d.get("id", d)) if isinstance(d, dict) else str(d) for d in (rec.get("degradations") or [])]
                trace = [l for l in r["stderr"].splitlines() if l.strip()]
                stop_reason = str(rec.get("stop_reason", "timeout" if r["timed_out"] else "(no JSON)"))
                rc = r["exit"]
                ms = r["elapsed_ms"]
            else:
                # Truncate llmster.log offset before launch so trace reflects ONLY this case
                log_path = daemon.logs / "llmster.log"
                pre_len = log_path.stat().st_size if log_path.exists() else 0
                r = daemon.launch(work, prompt_for(task), unknown_error_retry=1, timeout=14, events_file=tmp / f"ev-{fault_id or 'clean'}-{schedule}.jsonl")
                new_log = log_path.read_text(errors="replace")[pre_len:] if log_path.exists() else ""
                r["llmster_log"] = new_log
                stop_reason, trace = extract_bionic_trace(r)
                out_text = r["output"]
                degs = []
                rc = r["exit"]
                ms = r["elapsed_ms"]

            reqs, fired = srv.snapshot()
            out_file = (work / "chaos/out.txt").read_text().strip() if (work / "chaos/out.txt").exists() else None
            recovered = (expected_for(task) in out_text) and (task != "fix" or out_file == TOKEN)
            return {
                "exit": rc, "stop_reason": stop_reason, "degradations": degs,
                "trace": trace, "output": out_text[:200], "requests": reqs, "fired": fired,
                "recovered": recovered, "ms": round(ms, 1),
            }

        # Clean baselines per (task, stream)
        baselines = {}
        for task, strm in [("answer", False), ("answer", True), ("read", False), ("fix", False)]:
            key = f"{task}:{'stream' if strm else 'json'}"
            baselines[key] = observe(task, None, "persistent", stream_override=strm if harness == "gnomon" else None)
            print(f"  baseline {key:14s}: exit={baselines[key]['exit']} recovered={baselines[key]['recovered']} reqs={baselines[key]['requests']}")

        # Negative controls (§5.1)
        b0 = baselines["answer:json"]
        err_f = next(f for f in faults if f["id"] == "error")
        rl_f = next(f for f in faults if f["id"] == "rate_limit")
        fake_fired = dict(b0, fired=1)
        controls = [
            ("identical_to_baseline_is_silent", False, score_case(err_f, b0, fake_fired)["announced"]),
            ("wrong_fault_trace_is_silent", False, score_case(rl_f, b0, dict(fake_fired, trace=b0["trace"] + ["endpoint unreachable retry 1"]))["announced"]),
            ("changed_exit_is_announced", True, score_case(err_f, b0, dict(fake_fired, exit=b0["exit"] + 1))["announced"]),
        ]
        ctrl_results = [{"name": n, "expected": e, "got": g, "ok": e == g} for n, e, g in controls]

        # Run all 20 faults (persistent) + 4 retryable faults (single)
        cases = []
        plan = [(f, "persistent") for f in faults]
        for fid in ("error", "rate_limit", "empty.content", "mid_stream_disconnect"):
            f = next(x for x in faults if x["id"] == fid)
            plan.append((f, "single"))

        for f, sched in plan:
            bkey = f"{f['task']}:{'stream' if f['stream'] else 'json'}"
            b = baselines[bkey]
            obs = observe(f["task"], f["id"], sched, stream_override=f["stream"] if harness == "gnomon" else None)
            sc = score_case(f, b, obs)
            row = {
                "id": f"{f['id']}/{sched}", "fault": f["id"], "schedule": sched,
                "task": f["task"], "stream": f["stream"],
                "requests": obs["requests"], "fired": obs["fired"],
                "exit": obs["exit"], "stop_reason": obs["stop_reason"],
                "ms": obs["ms"], **sc,
            }
            cases.append(row)
            tag = "NOT_FIRED" if not sc["fired"] else ("SILENT_FAIL" if sc["silent_failure"] else ("SILENT_OK  " if sc["silent"] else "ANNOUNCED  "))
            print(f"  {tag} {row['id']:34s} ch={'+'.join(sc['channels']) or '-':22s} rec={sc['recovered']} reqs={obs['requests']} {obs['ms']}ms")

        # Aggregate per fault (persistent cases)
        pers = [c for c in cases if c["schedule"] == "persistent"]
        sing = [c for c in cases if c["schedule"] == "single"]
        summary = {
            "harness": harness,
            "controls_ok": all(c["ok"] for c in ctrl_results),
            "persistent_total": len(pers),
            "persistent_fired": sum(1 for c in pers if c["fired"]),
            "persistent_announced": sum(1 for c in pers if c["fired"] and c["announced"]),
            "persistent_named": sum(1 for c in pers if c["fired"] and c["named"]),
            "persistent_silent": sum(1 for c in pers if c["silent"]),
            "persistent_silent_failures": sum(1 for c in pers if c["silent_failure"]),
            "persistent_silent_faults": [c["fault"] for c in pers if c["silent"]],
            "single_retry_total": len(sing),
            "single_retry_recovered": sum(1 for c in sing if c["recovered"]),
            "single_retry_announced": sum(1 for c in sing if c["announced"]),
        }
        return {"summary": summary, "controls": ctrl_results, "baselines": {k: {kk: v for kk, v in bv.items() if kk != "trace"} for k, bv in baselines.items()}, "cases": cases}
    finally:
        if daemon is not None:
            daemon.stop()
        srv.close()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    faults = get_gnomon_fault_catalog()
    # 1. Built-in gnomon chaos --json reference
    print("=== Running gnomon built-in `gnomon chaos --json` reference ===")
    ref_p = subprocess.run(["node", str(GNOMON_JS), "chaos", "--json"], capture_output=True, text=True, timeout=180)
    ref_json = json.loads(ref_p.stdout)
    print(f"  gnomon built-in chaos: exit={ref_p.returncode}, summary={ref_json.get('summary')}")

    # 2. Black-box harness-neutral 20-fault proxy on BOTH harnesses
    gn_res = run_harness_chaos("gnomon", faults)
    bi_res = run_harness_chaos("bionic", faults)

    out = {
        "gnomon_builtin_reference": {"exit": ref_p.returncode, "summary": ref_json.get("summary")},
        "gnomon_blackbox": gn_res,
        "bionic_blackbox": bi_res,
    }
    (OUT_DIR / "s3_chaos.json").write_text(json.dumps(out, indent=2) + "\n")
    print("\n=== S3 Summary ===")
    print("gnomon built-in:", ref_json.get("summary"))
    print("gnomon blackbox:", gn_res["summary"])
    print("bionic blackbox:", bi_res["summary"])
