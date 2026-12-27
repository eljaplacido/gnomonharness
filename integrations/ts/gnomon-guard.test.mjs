import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GnomonGuardAsk,
  GnomonGuardDenied,
  GnomonGuardError,
  decideToolCall,
  guardToolExecutor,
} from "./gnomon-guard.mjs";

function makeShim(dir, code, stdout) {
  const file = join(dir, `mock-${Math.random().toString(16).slice(2)}.mjs`);
  const payload = typeof stdout === "string" ? stdout : JSON.stringify(stdout);
  writeFileSync(
    file,
    `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(payload)});\nprocess.exit(${code});\n`,
    "utf8",
  );
  chmodSync(file, 0o755);
  return file;
}

test("allow, deny, ask, and fail-closed error behavior", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-guard-ts-"));
  try {
    const allowBin = makeShim(dir, 0, { decision: "allow", rule: null, reason: "ok" });
    const d = decideToolCall("bash", { command: "ls" }, { role: "implementor", gnomonBin: allowBin });
    assert.equal(d.allowed, true);
    const okExec = guardToolExecutor("bash", async (i) => `ran:${i.command}`, {
      role: "implementor",
      gnomonBin: allowBin,
    });
    assert.equal(await okExec({ command: "pwd" }), "ran:pwd");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deny, ask, onAsk approval, invalid JSON, and missing binary", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-guard-ts-"));
  try {
    const denyBin = makeShim(dir, 2, { decision: "deny", rule: "bash_deny", reason: "blocked" });
    let ran = false;
    const denyExec = guardToolExecutor("bash", () => { ran = true; }, { role: "implementor", gnomonBin: denyBin });
    await assert.rejects(() => denyExec({ command: "rm -rf /" }), GnomonGuardDenied);
    assert.equal(ran, false);

    const askBin = makeShim(dir, 3, { decision: "ask", rule: "approval", reason: "confirm" });
    const askExec = guardToolExecutor("bash", () => "ok", { role: "implementor", gnomonBin: askBin });
    await assert.rejects(() => askExec({ command: "touch a" }), GnomonGuardAsk);

    const approvedExec = guardToolExecutor("bash", () => "approved", {
      role: "implementor",
      gnomonBin: askBin,
      onAsk: async (dec) => dec.rule === "approval",
    });
    assert.equal(await approvedExec({ command: "touch a" }), "approved");

    const badBin = makeShim(dir, 0, "{not-json");
    const badExec = guardToolExecutor("bash", () => "never", { role: "implementor", gnomonBin: badBin });
    await assert.rejects(() => badExec({ command: "ls" }), GnomonGuardError);

    const missExec = guardToolExecutor("bash", () => "never", {
      role: "implementor",
      gnomonBin: join(dir, "missing-gnomon"),
    });
    await assert.rejects(() => missExec({ command: "ls" }), GnomonGuardError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
