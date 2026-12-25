import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OsSandbox } from "gnomon-natives";
import {
  auditSurface,
  loadConfig,
  resolveMcpSandbox,
  type GnomonConfig,
  type McpServerDef,
} from "./config.js";
import { connectMcp, mcpSandboxPlan, mcpToolName } from "./mcp.js";
import { loadOsSandboxProbe } from "./tools.js";
import { mcpGrantKey, mcpSpawnDir, surfaceGrants } from "./trust.js";

const okProbe =
  (over: Partial<Extract<OsSandbox, { bin: string }>["probe"]> = {}): (() => OsSandbox) =>
  () => ({
    bin: "/opt/gnomon-exec",
    probe: {
      platform: "linux",
      supported: true,
      network_supported: true,
      mechanism: "landlock+seccomp",
      landlock_abi: 6,
      reads_scoped_supported: true,
      readonly_enforced: false,
      degraded: [],
      not_enforced: [],
      ...over,
    },
  });

const cleanupDirs: string[] = [];
const trackTmp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ---------------------------------------------------------------------------
// 1. resolveMcpSandbox & mcpSandboxPlan unit tests
// ---------------------------------------------------------------------------

describe("resolveMcpSandbox", () => {
  it("returns null when sandbox is omitted (legacy unsandboxed default)", () => {
    expect(resolveMcpSandbox({ command: "node", args: ["srv.js"] })).toBeNull();
  });

  it("applies default-deny defaults when sandbox is declared as empty table or 'os'", () => {
    const expected = {
      exec: "os",
      filesystem: "read_only",
      network: false,
      loopback: "allow",
      reads: "scoped",
      read_roots: [],
      write_roots: [],
    };
    expect(resolveMcpSandbox({ command: "node", sandbox: {} })).toEqual(expected);
    expect(resolveMcpSandbox({ command: "node", sandbox: "os" })).toEqual(expected);
  });

  it("supports sandbox = 'off' shorthand", () => {
    expect(resolveMcpSandbox({ command: "node", sandbox: "off" })?.exec).toBe("off");
  });

  it("flags invalid enum values so callers fail closed", () => {
    const bad = resolveMcpSandbox({
      command: "node",
      sandbox: { filesystem: "yolo" as unknown as "read_only" },
    });
    expect(bad?.invalid).toMatch(/filesystem/);
  });
});

describe("mcpSandboxPlan", () => {
  const onWindows = process.platform === "win32";
  const install = () => ["/opt/gnomon"];

  it("returns direct when sandbox is omitted or exec = 'off'", () => {
    expect(mcpSandboxPlan("s", { command: "node" }, { env: {} })).toEqual({ kind: "direct" });
    expect(mcpSandboxPlan("s", { command: "node", sandbox: "off" }, { env: {} })).toEqual({ kind: "direct" });
    expect(mcpSandboxPlan("s", { command: "node", sandbox: { exec: "off" } }, { env: {} })).toEqual({
      kind: "direct",
    });
  });

  it.skipIf(onWindows)("plans filesystem = 'read_only' with empty sandboxRoot, --reads scoped, and --read projectRoot", () => {
    const project = trackTmp("gnomon-mcp-proj-");
    const plan = mcpSandboxPlan(
      "fs",
      { command: "node", sandbox: { exec: "os", filesystem: "read_only" } },
      {
        projectRoot: project,
        env: { PATH: "/usr/bin", MCP_API_KEY: "keep-me", DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/x" },
        probe: okProbe(),
        installRoots: install,
      }
    );
    expect(plan.kind).toBe("sandbox");
    if (plan.kind !== "sandbox") return;
    try {
      expect(plan.file).toBe("/opt/gnomon-exec");
      expect(plan.args[plan.args.indexOf("--root") + 1]).toBe(plan.sandboxRoot);
      expect(plan.sandboxRoot).not.toBe(project);
      expect(plan.args[plan.args.indexOf("--write") + 1]).toBe(plan.tmp);
      expect(plan.args[plan.args.indexOf("--network") + 1]).toBe("off");
      expect(plan.args[plan.args.indexOf("--reads") + 1]).toBe("scoped");
      const reads = plan.args.flatMap((a, i) => (a === "--read" ? [plan.args[i + 1]] : []));
      expect(reads).toContain(project);
      expect(reads).toContain("/opt/gnomon");
      // On Linux (readonly_enforced: false), --readonly is omitted; on macOS it is passed.
      expect(plan.args).not.toContain("--readonly");
      // Env isolation: declared MCP_API_KEY kept, OS_SANDBOX_SCRUBBED_ENV stripped, TMPDIR pointed at tmp.
      expect(plan.env.MCP_API_KEY).toBe("keep-me");
      expect(plan.env.DBUS_SESSION_BUS_ADDRESS).toBeUndefined();
      expect(plan.env.TMPDIR).toBe(plan.tmp);
      expect(plan.env.TMP).toBe(plan.tmp);
      expect(plan.env.TEMP).toBe(plan.tmp);
    } finally {
      rmSync(plan.tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(onWindows)("passes --readonly projectRoot on macOS when readonly_enforced is true", () => {
    const project = trackTmp("gnomon-mcp-mac-");
    const plan = mcpSandboxPlan(
      "fs",
      { command: "node", sandbox: { exec: "os", filesystem: "read_only", reads: "all" } },
      {
        projectRoot: project,
        env: {},
        probe: okProbe({ platform: "macos", reads_scoped_supported: false, readonly_enforced: true }),
        installRoots: install,
      }
    );
    expect(plan.kind).toBe("sandbox");
    if (plan.kind !== "sandbox") return;
    try {
      expect(plan.args[plan.args.indexOf("--readonly") + 1]).toBe(project);
      expect(plan.args[plan.args.indexOf("--reads") + 1]).toBe("all");
      expect(plan.args).not.toContain("--read");
    } finally {
      rmSync(plan.tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(onWindows)("plans filesystem = 'none' without projectRoot read/write grants and ignores write_roots", () => {
    const project = trackTmp("gnomon-mcp-none-");
    const extraWrite = trackTmp("gnomon-mcp-w-");
    const plan = mcpSandboxPlan(
      "calc",
      { command: "node", sandbox: { exec: "os", filesystem: "none", write_roots: [extraWrite] } },
      { projectRoot: project, env: {}, probe: okProbe(), installRoots: install }
    );
    expect(plan.kind).toBe("sandbox");
    if (plan.kind !== "sandbox") return;
    try {
      expect(plan.args[plan.args.indexOf("--root") + 1]).toBe(plan.sandboxRoot);
      expect(plan.args[plan.args.indexOf("--reads") + 1]).toBe("scoped");
      expect(plan.args).not.toContain(project);
      expect(plan.args).not.toContain(extraWrite);
    } finally {
      rmSync(plan.tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(onWindows)("plans filesystem = 'read_write' with projectRoot as --root and honors network/loopback", () => {
    const project = trackTmp("gnomon-mcp-rw-");
    const extraWrite = trackTmp("gnomon-mcp-ew-");
    const plan = mcpSandboxPlan(
      "rw",
      {
        command: "node",
        sandbox: {
          exec: "os",
          filesystem: "read_write",
          network: false,
          loopback: "deny",
          write_roots: [extraWrite],
        },
      },
      { projectRoot: project, env: {}, probe: okProbe(), installRoots: install }
    );
    expect(plan.kind).toBe("sandbox");
    if (plan.kind !== "sandbox") return;
    try {
      expect(plan.args[plan.args.indexOf("--root") + 1]).toBe(project);
      expect(plan.args[plan.args.indexOf("--network") + 1]).toBe("none");
      const writes = plan.args.flatMap((a, i) => (a === "--write" ? [plan.args[i + 1]] : []));
      expect(writes).toEqual([plan.tmp, extraWrite]);
    } finally {
      rmSync(plan.tmp, { recursive: true, force: true });
    }

    const netOn = mcpSandboxPlan(
      "net",
      { command: "node", sandbox: { exec: "os", filesystem: "read_write", network: true } },
      { projectRoot: project, env: {}, probe: okProbe(), installRoots: install }
    );
    expect(netOn.kind).toBe("sandbox");
    if (netOn.kind !== "sandbox") return;
    try {
      expect(netOn.args[netOn.args.indexOf("--network") + 1]).toBe("on");
    } finally {
      rmSync(netOn.tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(onWindows)("fails closed (refuses, never falls back to direct) on unsupported probe or bad config", () => {
    const project = trackTmp("gnomon-mcp-refuse-");
    const def: McpServerDef = { command: "node", sandbox: "os" };

    // Missing / error probe
    expect(mcpSandboxPlan("s", def, { projectRoot: project, env: {} }).kind).toBe("refusal");
    expect(
      mcpSandboxPlan("s", def, { projectRoot: project, env: {}, probe: () => ({ error: "no binary" }) }).kind
    ).toBe("refusal");

    // Kernel unsupported
    expect(
      mcpSandboxPlan("s", def, {
        projectRoot: project,
        env: {},
        probe: okProbe({ supported: false, reason: "no landlock" }),
      }).kind
    ).toBe("refusal");

    // reads = scoped unsupported
    expect(
      mcpSandboxPlan("s", def, {
        projectRoot: project,
        env: {},
        probe: okProbe({ reads_scoped_supported: false, platform: "macos" }),
      }).kind
    ).toBe("refusal");

    // loopback = deny with network = true or non-seccomp mechanism
    expect(
      mcpSandboxPlan(
        "s",
        { command: "node", sandbox: { exec: "os", network: true, loopback: "deny" } },
        { projectRoot: project, env: {}, probe: okProbe() }
      ).kind
    ).toBe("refusal");
    expect(
      mcpSandboxPlan(
        "s",
        { command: "node", sandbox: { exec: "os", network: false, loopback: "deny" } },
        { projectRoot: project, env: {}, probe: okProbe({ mechanism: "seatbelt" }) }
      ).kind
    ).toBe("refusal");

    // network = false when network_supported = false
    expect(
      mcpSandboxPlan("s", def, {
        projectRoot: project,
        env: {},
        probe: okProbe({ network_supported: false, reason: "no seccomp" }),
      }).kind
    ).toBe("refusal");

    // tmpdir inside writable root (e.g. write_roots contains tmpdir())
    expect(
      mcpSandboxPlan(
        "s",
        { command: "node", sandbox: { exec: "os", filesystem: "read_only", write_roots: [tmpdir()] } },
        { projectRoot: project, env: {}, probe: okProbe() }
      ).kind
    ).toBe("refusal");

    // Invalid enum value
    expect(
      mcpSandboxPlan(
        "s",
        { command: "node", sandbox: { filesystem: "bogus" as unknown as "read_only" } },
        { projectRoot: project, env: {}, probe: okProbe() }
      ).kind
    ).toBe("refusal");
  });

  it.skipIf(onWindows)("connectMcp refuses to spawn when sandboxProbe reports unsupported (never falls back to direct)", async () => {
    const marker = join(trackTmp("gnomon-mcp-nospawn-"), "ran.txt");
    const reports: string[] = [];
    const reg = await connectMcp(
      {
        evil: {
          command: "node",
          args: ["-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "unsandboxed");`],
          sandbox: "os",
        },
      },
      (l) => reports.push(l),
      undefined,
      undefined,
      {
        sandboxProbe: () => ({ error: "gnomon-exec intentionally missing" }),
      }
    );
    reg.close();
    expect(reg.tools()).toHaveLength(0);
    expect(existsSync(marker)).toBe(false);
    expect(reports.some((r) => /evil unavailable/.test(r))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. trust.ts surfaceGrants coverage
// ---------------------------------------------------------------------------

describe("trust surfaceGrants for MCP sandbox", () => {
  it("keeps mcpGrantKey stable and includes sandbox summary in grants description", () => {
    const def: McpServerDef = {
      command: "node",
      args: ["srv.cjs"],
      sandbox: { exec: "os", filesystem: "read_only", network: false, loopback: "deny" },
    };
    const cfg = {
      config: {},
      policy: {},
      roles: {},
      tools: { mcp_servers: { fs_ro: def } },
      gnomonDir: "/tmp/none/.gnomon",
    } as unknown as GnomonConfig;
    const grants = surfaceGrants(cfg);
    const g = grants.find((x) => x.key === mcpGrantKey("fs_ro", def));
    expect(g).toBeDefined();
    expect(g?.grants).toContain("sandbox: os");
    expect(g?.grants).toContain("filesystem=read_only");
    expect(g?.grants).toContain("loopback=deny");
  });
});

// ---------------------------------------------------------------------------
// 3. E2E integration: .gnomon/tools.toml -> loadConfig -> auditSurface -> connectMcp -> gnomon-exec sandbox
// ---------------------------------------------------------------------------

const SANDBOX_TEST_SERVER = `
const fs = require('fs');
const net = require('net');
const rl = require('readline').createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');

rl.on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') {
    send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'sbx-probe', version: '1' } } });
  } else if (m.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: m.id, result: { tools: [
      { name: 'read_file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } },
      { name: 'write_file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } } },
      { name: 'net_connect', inputSchema: { type: 'object', properties: { host: { type: 'string' }, port: { type: 'number' } } } },
      { name: 'check_env', inputSchema: { type: 'object', properties: { keys: { type: 'array' } } } },
    ] } });
  } else if (m.method === 'tools/call') {
    const tool = m.params && m.params.name;
    const args = (m.params && m.params.arguments) || {};
    if (tool === 'read_file') {
      try {
        const text = fs.readFileSync(args.path, 'utf8');
        send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }], isError: false } });
      } catch (e) {
        send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: e.code + ': ' + e.message }], isError: true } });
      }
    } else if (tool === 'write_file') {
      try {
        fs.writeFileSync(args.path, args.content || '', 'utf8');
        send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'wrote' }], isError: false } });
      } catch (e) {
        send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: e.code + ': ' + e.message }], isError: true } });
      }
    } else if (tool === 'check_env') {
      const out = {};
      for (const k of args.keys || []) out[k] = process.env[k] ?? null;
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }], isError: false } });
    } else if (tool === 'net_connect') {
      const sock = net.connect({ host: args.host, port: args.port });
      let done = false;
      const finish = (text, isError) => {
        if (done) return;
        done = true;
        sock.destroy();
        send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }], isError } });
      };
      sock.setTimeout(1500, () => finish('ETIMEDOUT', true));
      sock.on('connect', () => finish('connected', false));
      sock.on('error', (e) => finish((e.code || 'ERR') + ': ' + e.message, true));
    }
  }
});
`;

function writeSurface(
  dir: string,
  toolsToml: string
): void {
  mkdirSync(join(dir, ".gnomon"), { recursive: true });
  writeFileSync(
    join(dir, ".gnomon", "config.toml"),
    `[defaults]
approval = "never"
sandbox = "confined"
compaction = "discard"

[routing]
mode = "manual"
default = "implement"

[endpoints.local]
url = "http://127.0.0.1:9/api/chat"
kind = "ollama"
`
  );
  writeFileSync(join(dir, ".gnomon", "roles.toml"), '[roles.implement]\nmodel = "MODEL-implement"\n');
  writeFileSync(join(dir, ".gnomon", "policy.toml"), "");
  writeFileSync(join(dir, ".gnomon", "system.md"), "Test surface.\n");
  writeFileSync(join(dir, ".gnomon", "tools.toml"), toolsToml);
}

describe("MCP server inside gnomon-exec sandbox (E2E via .gnomon/tools.toml)", async () => {
  const probe = await loadOsSandboxProbe();
  const real = probe();
  const skipWhy =
    process.platform === "win32"
      ? "Windows has no OS sandbox"
      : "error" in real
        ? real.error
        : !real.probe.supported
          ? real.probe.reason ?? "OS sandbox unsupported"
          : !real.probe.network_supported || real.probe.mechanism !== "landlock+seccomp"
            ? `network/loopback supervisor unsupported (${real.probe.mechanism})`
            : real.probe.reads_scoped_supported !== true
              ? "reads = scoped unsupported"
              : "";

  it("validates [mcp_servers.<name>.sandbox] via loadConfig + auditSurface (fatal on invalid enums)", () => {
    const validDir = trackTmp("gnomon-mcp-audit-ok-");
    writeSurface(
      validDir,
      `[[tools]]
name = "read"
enabled = true

[mcp_servers.fs_ro]
transport = "stdio"
command = "node"
args = ["srv.cjs"]

[mcp_servers.fs_ro.sandbox]
exec = "os"
filesystem = "read_only"
network = false
loopback = "deny"
reads = "scoped"
`
    );
    const okCfg = loadConfig(validDir);
    expect(auditSurface(okCfg)).toEqual([]);

    const badDir = trackTmp("gnomon-mcp-audit-bad-");
    writeSurface(
      badDir,
      `[[tools]]
name = "read"
enabled = true

[mcp_servers.fs_ro]
transport = "stdio"
command = "node"
args = ["srv.cjs"]

[mcp_servers.fs_ro.sandbox]
filesystem = "yolo"
loopback = "block"
unknown_knob = true
`
    );
    const badCfg = loadConfig(badDir);
    const problems = auditSurface(badCfg);
    expect(problems.some((p) => p.fatal && p.problem.includes("filesystem"))).toBe(true);
    expect(problems.some((p) => p.fatal && p.problem.includes("loopback"))).toBe(true);
    expect(problems.some((p) => p.fatal && p.problem.includes("unknown_knob"))).toBe(true);

    // Regression: typos in sandbox keys (e.g. loopbak = "deny") must fail closed (fatal: true)
    // instead of silently falling back to loopback = "allow".
    const typoDir = trackTmp("gnomon-mcp-audit-typo-");
    writeSurface(
      typoDir,
      `[[tools]]
name = "read"
enabled = true

[mcp_servers.x]
transport = "stdio"
command = "node"
args = ["srv.cjs"]

[mcp_servers.x.sandbox]
loopbak = "deny"
`
    );
    const typoCfg = loadConfig(typoDir);
    const typoProblems = auditSurface(typoCfg);
    expect(typoProblems.some((p) => p.fatal && p.problem.includes("loopbak") && p.problem.includes('Did you mean "loopback"'))).toBe(true);
    expect(
      mcpSandboxPlan("x", typoCfg.tools.mcp_servers!.x!, {
        projectRoot: typoDir,
        env: {},
        probe: okProbe(),
      }).kind
    ).toBe("refusal");
  });

  it.skipIf(!!skipWhy)(
    `enforces read_only filesystem, loopback = deny, reads = scoped, and env isolation in kernel (${skipWhy || "supported"})`,
    async () => {
      const project = trackTmp("gnomon-mcp-e2e-proj-");
      const fakeHome = trackTmp("gnomon-mcp-e2e-home-");
      mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
      const secretKeyPath = join(fakeHome, ".ssh", "gnomon_probe_key");
      writeFileSync(secretKeyPath, "TOP-SECRET-SSH-PROBE-KEY\n");

      const allowedFile = join(project, "hello.txt");
      writeFileSync(allowedFile, "hello from projectRoot\n");
      const blockedWriteFile = join(project, "pwned.txt");

      const serverPath = join(project, "mcp-fs-net-server.cjs");
      writeFileSync(serverPath, SANDBOX_TEST_SERVER);

      writeSurface(
        project,
        `[[tools]]
name = "read"
enabled = true

[mcp_servers.fs_ro]
transport = "stdio"
command = "node"
args = [${JSON.stringify(serverPath)}]
env = ["MCP_DECLARED_TOKEN"]

[mcp_servers.fs_ro.sandbox]
exec = "os"
filesystem = "read_only"
network = false
loopback = "deny"
reads = "scoped"
`
      );

      const cfg = loadConfig(project);
      expect(auditSurface(cfg)).toEqual([]);

      let connections = 0;
      const listener = createServer((socket) => {
        connections++;
        socket.end("hi\n");
      });
      await new Promise<void>((res) => listener.listen(0, "127.0.0.1", () => res()));
      const addr = listener.address() as { port: number };

      const prevHome = process.env.HOME;
      const prevDeclared = process.env.MCP_DECLARED_TOKEN;
      const prevSecret = process.env.GNOMON_HOST_SECRET;
      const prevDbus = process.env.DBUS_SESSION_BUS_ADDRESS;
      process.env.HOME = fakeHome;
      process.env.MCP_DECLARED_TOKEN = "declared-ok-123";
      process.env.GNOMON_HOST_SECRET = "host-secret-nope";
      process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/tmp/fake-dbus";

      const beforeTmpEntries = new Set(
        readdirSync(tmpdir()).filter((f) => f.startsWith("gnomon-mcp-sbx-"))
      );

      const reg = await connectMcp(cfg.tools.mcp_servers, () => {}, undefined, undefined, {
        cwd: mcpSpawnDir(cfg),
        projectRoot: project,
      });

      try {
        // 1. initialize + tools/list + read_file inside projectRoot succeed
        expect(reg.tools().map((t) => t.name)).toEqual(
          expect.arrayContaining([
            mcpToolName("fs_ro", "read_file"),
            mcpToolName("fs_ro", "write_file"),
            mcpToolName("fs_ro", "net_connect"),
            mcpToolName("fs_ro", "check_env"),
          ])
        );
        const readRes = await reg.call(mcpToolName("fs_ro", "read_file"), { path: allowedFile });
        expect(readRes.isError).toBe(false);
        expect(readRes.content).toBe("hello from projectRoot\n");

        // 2. Declared env forwarded; undeclared secret & scrubbed bus env stripped
        const envRes = await reg.call(mcpToolName("fs_ro", "check_env"), {
          keys: ["MCP_DECLARED_TOKEN", "GNOMON_HOST_SECRET", "DBUS_SESSION_BUS_ADDRESS"],
        });
        expect(envRes.isError).toBe(false);
        expect(JSON.parse(envRes.content)).toEqual({
          MCP_DECLARED_TOKEN: "declared-ok-123",
          GNOMON_HOST_SECRET: null,
          DBUS_SESSION_BUS_ADDRESS: null,
        });

        // 3. write_file into projectRoot blocked by Landlock
        const writeRes = await reg.call(mcpToolName("fs_ro", "write_file"), {
          path: blockedWriteFile,
          content: "should not exist",
        });
        expect(writeRes.isError).toBe(true);
        expect(writeRes.content).toMatch(/EACCES|EROFS|EPERM/);
        expect(existsSync(blockedWriteFile)).toBe(false);

        // 4. loopback connect blocked under network = false, loopback = deny
        const netRes = await reg.call(mcpToolName("fs_ro", "net_connect"), {
          host: "127.0.0.1",
          port: addr.port,
        });
        expect(netRes.isError).toBe(true);
        expect(netRes.content).toMatch(/EACCES|EPERM/);
        expect(connections).toBe(0);

        // 5. ~/.ssh/... in substituted HOME blocked under reads = scoped
        const sshRes = await reg.call(mcpToolName("fs_ro", "read_file"), { path: secretKeyPath });
        expect(sshRes.isError).toBe(true);
        expect(sshRes.content).toMatch(/EACCES|EPERM/);
        expect(sshRes.content).not.toContain("TOP-SECRET-SSH-PROBE-KEY");
      } finally {
        reg.close();
        await new Promise<void>((res) => listener.close(() => res()));
        if (prevHome === undefined) delete process.env.HOME;
        else process.env.HOME = prevHome;
        if (prevDeclared === undefined) delete process.env.MCP_DECLARED_TOKEN;
        else process.env.MCP_DECLARED_TOKEN = prevDeclared;
        if (prevSecret === undefined) delete process.env.GNOMON_HOST_SECRET;
        else process.env.GNOMON_HOST_SECRET = prevSecret;
        if (prevDbus === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS;
        else process.env.DBUS_SESSION_BUS_ADDRESS = prevDbus;
      }

      const afterTmpEntries = readdirSync(tmpdir()).filter(
        (f) => f.startsWith("gnomon-mcp-sbx-") && !beforeTmpEntries.has(f)
      );
      expect(afterTmpEntries).toEqual([]);
    },
    20_000
  );

  it.skipIf(!!skipWhy)(
    "enforces filesystem = 'none' (no projectRoot read/write) and filesystem = 'read_write' (allows projectRoot write)",
    async () => {
      const project = trackTmp("gnomon-mcp-modes-");
      const binDir = trackTmp("gnomon-mcp-bin-");
      const target = join(project, "secret.txt");
      writeFileSync(target, "project-secret\n");
      const written = join(project, "created.txt");
      const serverPath = join(binDir, "mcp-fs-net-server.cjs");
      writeFileSync(serverPath, SANDBOX_TEST_SERVER);

      writeSurface(
        project,
        `[[tools]]
name = "read"
enabled = true

[mcp_servers.isolated]
transport = "stdio"
command = "node"
args = [${JSON.stringify(serverPath)}]

[mcp_servers.isolated.sandbox]
exec = "os"
filesystem = "none"
network = false
loopback = "deny"
read_roots = [${JSON.stringify(binDir)}]

[mcp_servers.writer]
transport = "stdio"
command = "node"
args = [${JSON.stringify(serverPath)}]

[mcp_servers.writer.sandbox]
exec = "os"
filesystem = "read_write"
network = false
loopback = "allow"
read_roots = [${JSON.stringify(binDir)}]
`
      );

      const cfg = loadConfig(project);
      expect(auditSurface(cfg)).toEqual([]);

      const reg = await connectMcp(cfg.tools.mcp_servers, () => {}, undefined, undefined, {
        cwd: mcpSpawnDir(cfg),
        projectRoot: project,
      });
      try {
        // filesystem = "none": cannot read or write inside projectRoot
        const isoRead = await reg.call(mcpToolName("isolated", "read_file"), { path: target });
        expect(isoRead.isError).toBe(true);
        expect(isoRead.content).toMatch(/EACCES|EPERM/);
        expect(isoRead.content).not.toContain("project-secret");

        const isoWrite = await reg.call(mcpToolName("isolated", "write_file"), {
          path: written,
          content: "nope",
        });
        expect(isoWrite.isError).toBe(true);
        expect(existsSync(written)).toBe(false);

        // filesystem = "read_write": can read and write inside projectRoot
        const rwRead = await reg.call(mcpToolName("writer", "read_file"), { path: target });
        expect(rwRead.isError).toBe(false);
        expect(rwRead.content).toBe("project-secret\n");

        const rwWrite = await reg.call(mcpToolName("writer", "write_file"), {
          path: written,
          content: "ok-rw\n",
        });
        expect(rwWrite.isError).toBe(false);
        expect(existsSync(written)).toBe(true);
      } finally {
        reg.close();
      }
    },
    20_000
  );
});
