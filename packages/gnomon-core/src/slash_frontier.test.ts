import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, processCommand, resolveRemoteSpawn, type PromptState } from "./prompt_loop.js";
import { loadConfig } from "./config.js";

function makeTempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-slash-"));
  const g = join(dir, ".gnomon");
  mkdirSync(join(g, "recipes"), { recursive: true });
  writeFileSync(join(g, "config.toml"), '[defaults]\nsandbox = "confined"\n');
  writeFileSync(join(g, "roles.toml"), '[roles.default]\nmodel = "stub"\ntools = ["read"]\n');
  writeFileSync(join(g, "tools.toml"), '[[tools]]\nname = "read"\ndescription = "read"\nenabled = true\n');
  writeFileSync(join(g, "policy.toml"), '[approval]\ngate = "on_write"\n');
  writeFileSync(
    join(g, "recipes", "patrol.toml"),
    'description = "Security check"\nrole = "default"\nsteps = ["Run security checks"]\n'
  );
  return dir;
}

describe("interactive frontier slash commands (/remote, /remote-control, /jobs, /team, /recipe, /notify)", () => {
  it("registers all frontier slash commands in COMMANDS", () => {
    const names = new Set(COMMANDS.map((c) => c.name));
    for (const cmd of ["/remote", "/remote-control", "/jobs", "/team", "/recipe", "/notify", "/fleet", "/mcp"]) {
      expect(names.has(cmd)).toBe(true);
    }
  });

  it("resolves /remote spawn target for npm bin/gnomon.mjs, checkout gnomon.js, built dist/index.js, and fallback", () => {
    expect(resolveRemoteSpawn("/usr/local/lib/node_modules/gnomon-harness/bin/gnomon.mjs", "/usr/bin/node", "linux")).toEqual({
      cmd: "/usr/bin/node",
      argsPrefix: ["/usr/local/lib/node_modules/gnomon-harness/bin/gnomon.mjs"],
      shell: false,
    });
    const winBin = "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\gnomon-harness\\bin\\gnomon.mjs";
    expect(resolveRemoteSpawn(winBin, "C:\\Program Files\\nodejs\\node.exe", "win32")).toEqual({
      cmd: "C:\\Program Files\\nodejs\\node.exe",
      argsPrefix: [winBin],
      shell: false,
    });
    expect(resolveRemoteSpawn("/repo/packages/gnomon-cli/gnomon.js", "/usr/bin/node", "linux")).toEqual({
      cmd: "/usr/bin/node",
      argsPrefix: ["/repo/packages/gnomon-cli/gnomon.js"],
      shell: false,
    });
    expect(resolveRemoteSpawn("/usr/lib/node_modules/gnomon-harness/dist/index.js", "/usr/bin/node", "linux")).toEqual({
      cmd: "/usr/bin/node",
      argsPrefix: ["/usr/lib/node_modules/gnomon-harness/dist/index.js"],
      shell: false,
    });
    expect(resolveRemoteSpawn(undefined, "/usr/bin/node", "win32")).toEqual({
      cmd: "gnomon.cmd",
      argsPrefix: [],
      shell: true,
    });
    expect(resolveRemoteSpawn(undefined, "/usr/bin/node", "linux")).toEqual({
      cmd: "gnomon",
      argsPrefix: [],
      shell: false,
    });
  });

  it("handles /remote status, /remote-control stop, /jobs, /team, /recipe, and /notify cleanly", () => {
    const dir = makeTempProject();
    try {
      const state: PromptState = {
        config: loadConfig(dir),
        exchanges: [],
        currentRole: "default",
      };
      expect(processCommand("/remote status", state)).toBe(true);
      expect(processCommand("/remote-control stop", state)).toBe(true);
      expect(processCommand("/jobs", state)).toBe(true);
      expect(processCommand("/team post Check auth flow", state)).toBe(true);
      expect(processCommand("/team msg Ready for review", state)).toBe(true);
      expect(processCommand("/team status", state)).toBe(true);
      expect(processCommand("/recipe", state)).toBe(true);
      expect(processCommand("/recipe show patrol", state)).toBe(true);
      expect(processCommand("/notify", state)).toBe(true);
      expect(processCommand("/fleet", state)).toBe(true);
      expect(processCommand("/mcp", state)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
