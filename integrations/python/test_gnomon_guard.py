from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from gnomon_guard import (
    GnomonGuardAsk,
    GnomonGuardDenied,
    GnomonGuardError,
    crewai_before_tool_hook,
    decide_tool_call,
    enforce_tool_call,
    openai_agents_tool_guard,
    openhands_action_guard,
    wrap_crewai_tool,
    wrap_langgraph_tool,
)


def _make_mock_gnomon(tmpdir: Path, script_body: str) -> str:
    fd, name = tempfile.mkstemp(dir=tmpdir, prefix="mock_gnomon_", suffix=".py")
    os.close(fd)
    path = Path(name)
    path.write_text(f"#!/usr/bin/env python3\n{script_body}\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return str(path)


class TestGnomonGuard(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _shim(self, code: int, body: dict | str) -> str:
        text = json.dumps(body) if isinstance(body, dict) else body
        return _make_mock_gnomon(
            self.tmp,
            f"import json, sys\n_ = sys.stdin.read()\nsys.stdout.write({text!r})\nsys.exit({code})",
        )

    def test_allow_deny_ask_and_errors(self) -> None:
        allow_bin = self._shim(0, {"decision": "allow", "rule": None, "reason": "ok"})
        d = decide_tool_call("bash", {"command": "ls"}, role="implementor", gnomon_bin=allow_bin)
        self.assertTrue(d.allowed)
        self.assertEqual(d.exit_code, 0)

        deny_bin = self._shim(2, {"decision": "deny", "rule": "bash_deny", "reason": "blocked"})
        with self.assertRaises(GnomonGuardDenied):
            enforce_tool_call("bash", {"command": "rm -rf /"}, role="implementor", gnomon_bin=deny_bin)

        ask_bin = self._shim(3, {"decision": "ask", "rule": "approval", "reason": "confirm"})
        with self.assertRaises(GnomonGuardAsk):
            enforce_tool_call("bash", {"command": "touch a"}, role="implementor", gnomon_bin=ask_bin)
        approved = enforce_tool_call(
            "bash",
            {"command": "touch a"},
            role="implementor",
            gnomon_bin=ask_bin,
            on_ask=lambda dec: dec.rule == "approval",
        )
        self.assertEqual(approved.decision, "ask")

        bad_json = self._shim(0, "{not-json")
        with self.assertRaises(GnomonGuardError):
            enforce_tool_call("bash", {"command": "ls"}, role="implementor", gnomon_bin=bad_json)

        no_dec = self._shim(10, {"decision": "ask", "rule": "error", "reason": "no surface"})
        with self.assertRaises(GnomonGuardError):
            # decision == "ask" raises GnomonGuardAsk (subclass of GnomonGuardError)
            enforce_tool_call("bash", {"command": "ls"}, role="implementor", gnomon_bin=no_dec)

    def test_timeout_and_missing_binary_fail_closed(self) -> None:
        slow_bin = _make_mock_gnomon(self.tmp, "import time; time.sleep(2)")
        with self.assertRaises(GnomonGuardError):
            decide_tool_call("bash", {"command": "ls"}, role="implementor", gnomon_bin=slow_bin, timeout_s=0.1)

        with self.assertRaises(GnomonGuardError):
            decide_tool_call("bash", {"command": "ls"}, role="implementor", gnomon_bin=str(self.tmp / "nope"))

    def test_langgraph_and_crewai_adapters(self) -> None:
        calls: list[dict] = []

        class FakeLangGraphTool:
            name = "bash"

            def invoke(self, inp):
                calls.append(inp)
                return f"ran:{inp['command']}"

        allow_bin = self._shim(0, {"decision": "allow", "rule": None, "reason": "ok"})
        deny_bin = self._shim(2, {"decision": "deny", "rule": "bash_deny", "reason": "no"})

        tool = wrap_langgraph_tool(FakeLangGraphTool(), role="implementor", gnomon_bin=allow_bin)
        self.assertEqual(tool.invoke({"command": "echo hi"}), "ran:echo hi")
        self.assertEqual(len(calls), 1)

        blocked = wrap_langgraph_tool(FakeLangGraphTool(), role="implementor", gnomon_bin=deny_bin)
        with self.assertRaises(GnomonGuardDenied):
            blocked.invoke({"command": "rm -rf /"})
        self.assertEqual(len(calls), 1)

        class FakeCrewTool:
            name = "write"

            def _run(self, **kwargs):
                return kwargs

        crew_tool = wrap_crewai_tool(FakeCrewTool(), role="implementor", gnomon_bin=allow_bin)
        self.assertEqual(crew_tool._run(path="a.txt", content="ok"), {"path": "a.txt", "content": "ok"})

        hook = crewai_before_tool_hook(role="implementor", gnomon_bin=deny_bin)
        with self.assertRaises(GnomonGuardDenied):
            hook("bash", {"command": "rm -rf /"})

    def test_openai_agents_and_openhands_adapters(self) -> None:
        allow_bin = self._shim(0, {"decision": "allow", "rule": None, "reason": "ok"})
        deny_bin = self._shim(2, {"decision": "deny", "rule": "bash_deny", "reason": "no"})

        @openai_agents_tool_guard("bash", role="implementor", gnomon_bin=allow_bin)
        def run_ok(command: str) -> str:
            return f"ok:{command}"

        @openai_agents_tool_guard("bash", role="implementor", gnomon_bin=deny_bin)
        def run_no(command: str) -> str:
            raise AssertionError("should not run")

        self.assertEqual(run_ok(command="ls"), "ok:ls")
        with self.assertRaises(GnomonGuardDenied):
            run_no(command="rm -rf /")

        dec = openhands_action_guard(
            {"action": "bash", "args": {"command": "pwd"}},
            role="implementor",
            gnomon_bin=allow_bin,
        )
        self.assertTrue(dec.allowed)
        with self.assertRaises(GnomonGuardDenied):
            openhands_action_guard(
                {"action": "bash", "args": {"command": "rm -rf /"}},
                role="implementor",
                gnomon_bin=deny_bin,
            )


if __name__ == "__main__":
    unittest.main()
