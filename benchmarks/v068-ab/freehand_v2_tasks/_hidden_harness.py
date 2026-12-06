"""E-FREEHAND v2 hidden-check harness (lives OUTSIDE every cell's clone).

Run by a trial spec's `check` from the cell's clone as its cwd:

    python3 <scratch>/hidden/check_<task>.py

Exit 0 iff the module imports and EVERY hidden case passes (the hidden cases
include the visible tests' assertions, so a deleted visible test cannot pass a
cell). Never exits by signal: each case has its own alarm, so a model-written
infinite loop is a scored failure, not an apparatus failure.

If FREEHAND_HIDDEN_LOG is set, one JSON line per check is appended to it:
hidden_passed / hidden_total (the mechanism metric) and visible_ok (whether
the repository's own visible test file passes, as [verify] would see it).
"""
import importlib
import json
import os
import signal
import subprocess
import sys
import time


class CaseTimeout(BaseException):
    pass


def _alarm(signum, frame):
    raise CaseTimeout("case exceeded its time limit")


def eq(got, want):
    if got != want or type(got) is not type(want):
        raise AssertionError(f"got {got!r}, want {want!r}")


def raises(exc, fn, *args, **kwargs):
    try:
        got = fn(*args, **kwargs)
    except exc:
        return
    except CaseTimeout:
        raise
    except BaseException as e:  # noqa: BLE001
        raise AssertionError(f"raised {type(e).__name__}: {e}, want {exc.__name__}")
    raise AssertionError(f"returned {got!r}, want {exc.__name__}")


def run(task, module_name, visible_test, cases):
    sys.dont_write_bytecode = True
    cwd = os.getcwd()
    sys.path.insert(0, cwd)
    signal.signal(signal.SIGALRM, _alarm)
    mod, import_error = None, None
    try:
        signal.alarm(10)
        mod = importlib.import_module(module_name)
    except BaseException as e:  # noqa: BLE001
        import_error = f"{type(e).__name__}: {e}"[:300]
    finally:
        signal.alarm(0)

    failures = []
    passed = 0
    for name, fn in cases:
        if mod is None:
            failures.append(name)
            continue
        try:
            signal.alarm(5)
            fn(mod)
            passed += 1
        except BaseException as e:  # noqa: BLE001
            failures.append(f"{name}: {type(e).__name__}: {e}"[:200])
        finally:
            signal.alarm(0)

    visible_ok = None
    if os.path.exists(os.path.join(cwd, visible_test)):
        try:
            r = subprocess.run(
                [sys.executable, "-B", "-m", "unittest", visible_test[:-3]],
                cwd=cwd, capture_output=True, timeout=60,
            )
            visible_ok = r.returncode == 0
        except subprocess.TimeoutExpired:
            visible_ok = False
    all_ok = mod is not None and passed == len(cases)
    line = {
        "task": task,
        "passed": all_ok,
        "hidden_passed": passed,
        "hidden_total": len(cases),
        "visible_ok": visible_ok,
        "import_error": import_error,
        "failures": failures,
        "ts": time.time(),
    }
    log = os.environ.get("FREEHAND_HIDDEN_LOG")
    if log:
        with open(log, "a", encoding="utf-8") as f:
            f.write(json.dumps(line) + "\n")
    print(json.dumps({k: line[k] for k in ("task", "passed", "hidden_passed", "hidden_total", "visible_ok")}))
    for fl in failures:
        print("FAIL", fl)
    sys.stdout.flush()
    os._exit(0 if all_ok else 1)
