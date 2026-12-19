import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, processCommand, type PromptState } from "./prompt_loop.js";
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
