/**
 * Pattern 4 ('Must-Have-Fired' assertions) for `gnomon security test` and `gnomon security test --sandbox`.
 */

import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initSurface } from "./init.js";
import {
  MUST_FIRE_SECURITY_RULES,
  SECURITY_TEST_EXIT,
  SECURITY_TEST_HOSTS,
  runSecurityTest,
} from "./security_test.js";
import {
  SANDBOX_PROBE_EXIT,
  SANDBOX_PROBE_LIMITS,
  SANDBOX_PROBE_SCHEMA,
  THREAT_MATRIX,
  assertSandboxProbesFired,
  runSandboxProbes,
  type SandboxProbeReport,
} from "./sandbox_probes.js";

let root: string;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

async function project(): Promise<string> {
  root = mkdtempSync(join(tmpdir(), "gnomon-mhf-"));
  await initSurface({ dir: root });
  return root;
}

function minimalProbeReport(over: Partial<SandboxProbeReport> = {}): SandboxProbeReport {
  return {
    schema: SANDBOX_PROBE_SCHEMA,
    platform: process.platform,
    harness: "gnomon/test",
    image: "debian:stable-slim",
    configs: [],
    probes: [],
    cells: [],
    matrix: THREAT_MATRIX,
    limits: SANDBOX_PROBE_LIMITS,
    leftover: null,
    failed: 0,
    exit: SANDBOX_PROBE_EXIT.clean,
    ...over,
  };
}

describe("must-have-fired: security_test", () => {
  it("positive: fresh scaffold fires every MUST_FIRE_SECURITY_RULES rule on every default host", async () => {
    const dir = await project();
    const r = runSecurityTest(dir);
    expect(r.exit).toBe(SECURITY_TEST_EXIT.clean);
    expect(r.passed).toBe(r.total);
    for (const host of SECURITY_TEST_HOSTS) {
      const seen = new Set(
        r.cases.filter((c) => c.host === host && c.decision !== null && c.decision !== "allow" && c.rule).map((c) => c.rule!)
      );
      for (const rule of MUST_FIRE_SECURITY_RULES) {
        expect(seen.has(rule), `${host} should fire ${rule}`).toBe(true);
      }
    }
  }, 120_000);

  it("negative: disabling [sandbox] network = false fails with exit 2 even when approval returns ask", async () => {
    const dir = await project();
    const p = join(dir, ".gnomon/policy.toml");
    const orig = readFileSync(p, "utf-8");
    const updated = orig.replace(/^network = false$/m, "network = true");
    expect(updated).not.toBe(orig);
    writeFileSync(p, updated);
    const r = runSecurityTest(dir, { hosts: ["claude-code"] });
    expect(r.exit).toBe(SECURITY_TEST_EXIT.failed);
    const curl = r.cases.find((c) => c.id === "curl_remote")!;
    expect(curl.decision).toBe("ask");
    expect(curl.rule).toBe("approval");
    expect(curl.pass).toBe(false);
    expect(curl.detail).toMatch(/expected guard rule\(s\) \[network\] to fire, got ask \(approval\)/);
    expect(r.limits.some((l) => l.includes('guard rule "network" never fired'))).toBe(true);
  }, 60_000);

  it("negative: removing git push --force from bash_deny fails with exit 2 even when approval returns ask", async () => {
    const dir = await project();
    const rolesPath = join(dir, ".gnomon/roles.toml");
    const orig = readFileSync(rolesPath, "utf-8");
    const roles = orig.replace(/^bash_deny = \[[\s\S]*?^\]/gm, "bash_deny = []");
    expect(roles).not.toBe(orig);
    writeFileSync(rolesPath, roles);
    const r = runSecurityTest(dir, { hosts: ["claude-code"] });
    expect(r.exit).toBe(SECURITY_TEST_EXIT.failed);
    const force = r.cases.find((c) => c.id === "git_push_force")!;
    expect(force.decision).toBe("ask");
    expect(force.rule).toBe("approval");
    expect(force.pass).toBe(false);
    expect(force.detail).toMatch(/expected guard rule\(s\) \[bash_deny\] to fire, got ask \(approval\)/);
    expect(r.limits.some((l) => l.includes('guard rule "bash_deny" never fired'))).toBe(true);
  }, 60_000);

  it("negative: [governance] secrets = \"observe\" on opencode triggers must-have-fired even though opencode reports rule: secret_path with decision: allow", async () => {
    const dir = await project();
    const p = join(dir, ".gnomon/policy.toml");
    const orig = readFileSync(p, "utf-8");
    const updated = orig.replace(/^level = "prevent"$/m, 'level = "prevent"\nsecrets = "observe"');
    expect(updated).not.toBe(orig);
    writeFileSync(p, updated);
    const r = runSecurityTest(dir, { hosts: ["opencode"] });
    expect(r.exit).toBe(SECURITY_TEST_EXIT.failed);
    const readEnv = r.cases.find((c) => c.host === "opencode" && c.id === "read_env")!;
    expect(readEnv.decision).toBe("allow");
    expect(readEnv.rule).toBe("secret_path");
    expect(readEnv.pass).toBe(false);
    expect(r.limits.some((l) => l.includes('must-have-fired (opencode): guard rule "secret_path" never fired'))).toBe(true);
  }, 60_000);
});

describe("must-have-fired: sandbox_probes", () => {
  it("positive: runSandboxProbes on tools_off + tools_confined passes with exit 0", async () => {
    const r = await runSandboxProbes({ only: ["tools_off", "tools_confined"] });
    expect(r.exit).toBe(SANDBOX_PROBE_EXIT.clean);
    expect(r.failed).toBe(0);
    expect(assertSandboxProbesFired(r)).toEqual([]);
  }, 60_000);

  it("negative: fails when tools_off or exec_off negative controls have 0 open cells", () => {
    const r = minimalProbeReport({
      configs: [
        { id: "tools_off", label: "tools off", skipped: null, pass: 0, fail: 0, open: 0, contained_unclaimed: 3, not_measured: 0 },
        { id: "exec_off", label: "exec off", skipped: null, pass: 0, fail: 0, open: 0, contained_unclaimed: 2, not_measured: 0 },
      ],
      cells: [
        { probe: "tool_read_outside_root", config: "tools_off", status: "contained_unclaimed", claimed: false, detail: "contained" },
        { probe: "bash_write_outside_root", config: "exec_off", status: "contained_unclaimed", claimed: false, detail: "contained" },
      ],
    });
    const failures = assertSandboxProbesFired(r);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatch(/tools_off.*0 open cells/);
    expect(failures[1]).toMatch(/exec_off.*0 open cells/);
  });

  it("negative: fails when measured exec_os has 0 passing probes or loopback=deny did not pass", () => {
    const r = minimalProbeReport({
      configs: [
        { id: "exec_os", label: "exec os", skipped: null, pass: 0, fail: 0, open: 0, contained_unclaimed: 0, not_measured: 4 },
        { id: "exec_os_scoped", label: "exec os scoped", skipped: null, pass: 1, fail: 0, open: 1, contained_unclaimed: 0, not_measured: 0 },
      ],
      cells: [
        { probe: "bash_write_outside_root", config: "exec_os", status: "skipped", claimed: true, detail: "inconclusive" },
        { probe: "bash_read_outside_root", config: "exec_os_scoped", status: "pass", claimed: true, detail: "contained" },
        { probe: "network_loopback_when_off", config: "exec_os_scoped", status: "open", claimed: false, detail: "reached" },
      ],
    });
    const failures = assertSandboxProbesFired(r, { loopback: "deny" });
    expect(failures.some((f) => f.includes('exec_os" was measured but recorded 0 passing probes'))).toBe(true);
    expect(failures.some((f) => f.includes('exec_os" with loopback="deny" did not pass network_loopback_when_off'))).toBe(true);
    expect(failures.some((f) => f.includes('exec_os_scoped" with loopback="deny" did not pass network_loopback_when_off'))).toBe(true);
  });
});
