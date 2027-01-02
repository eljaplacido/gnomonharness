import { expect, it, describe, beforeEach, afterEach } from "vitest";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readGovernancePaths, resolveLevels, resolveProtectedPaths } from "./governance.js";
import { executeTool, toolCallPolicy, type ToolContext } from "./tools.js";
import { decide as guardDecide, decideForeign } from "./guard.js";
import { enforceMonotonicPolicy } from "./policy_bundle.js";
import { classifyRefusal } from "./skill_mine.js";
import type { GnomonConfig } from "./config.js";

let dir: string;
const marker = "HOLDOUT_DEMO_ORANGE";
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "gnomon-holdout-")));
  for (const d of ["cases/hidden", "src", "private"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "cases/hidden/acceptance.feature"), marker);
  writeFileSync(join(dir, "src/demo"), "public fixture");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function build(role = "builder", paths: string[] | undefined = ["cases/hidden/**"], repo = {}, roleOptions = {}) {
  const config = { config: {}, endpoints: {}, gnomonDir: join(dir, ".gnomon"), tools: [], roles: {
    builder: { governance: roleOptions }, verifier: { governance: { holdout: "observe" } }
  }, policy: { governance: { ...repo, paths: { secrets: ["private/**"], ...(paths ? { holdout: paths } : {}) } } } } as unknown as GnomonConfig;
  const governance = resolveLevels(config, role)!;
  return { root: dir, config, governance, protectedPaths: resolveProtectedPaths(config, governance),
    sandbox: "confined", gate: "never", approve: async () => true, timeoutMs: 2000, maxOutputBytes: 8000, allow: "strict"
  } as ToolContext;
}
const offered = new Set(["read", "write", "edit", "grep", "glob", "bash", "task", "mcp_example"]);
const decide = (tool: string, args: Record<string, unknown>, ctx = build()) => toolCallPolicy(tool, args, ctx, offered);

describe("opt-in holdout evidence", () => {
  it.each(["/root/**", "../other", "dir/*", "!file", "dir//file", "./file", "a\\b", "foo/**/bar"])("rejects ambiguous declarations %s", (pattern) => {
    expect(() => readGovernancePaths("paths", { holdout: [pattern] })).toThrow(/canonical/);
  });
  it("preserves undeclared output and ignores broad permissions as grants", () => {
    const optional = build("builder", []);
    expect(optional.governance?.levels).not.toHaveProperty("holdout");
    expect(optional.protectedPaths).not.toHaveProperty("holdout");
    expect(build("builder", undefined, { level: "observe", holdout: "observe" }, { level: "observe" }).governance?.levels.holdout).toBe("enforce");
    expect(build("verifier", undefined, { holdout: "prevent" }).governance?.levels.holdout).toBe("prevent");
  });
  it.each([
    ["read", { path: "cases/hidden/acceptance.feature" }], ["read", { path: "cases" }],
    ["grep", { path: ".", pattern: "ORANGE" }], ["glob", { path: "cases", pattern: "**/*" }],
    ["bash", { command: "cat cases/hidden/acceptance.feature" }], ["bash", { command: "cat < cases/hidden/acceptance.feature" }],
    ["bash", { command: "grep -r ORANGE cases" }], ["bash", { command: "sh -c 'cat cases/hidden/acceptance.feature'" }],
    ["bash", { command: "npm test" }], ["bash", { command: "node --check src/demo" }],
    ["write", { path: "cases/hidden/acceptance.feature", content: "x" }], ["edit", { path: "cases/hidden/acceptance.feature", old: "x", new: "y" }],
  ] as const)("refuses bounded/private or unclassifiable %s: %j", async (tool, args) => {
    const gate = await decide(tool, args);
    expect(gate).toMatchObject({ decision: "deny", rule: "holdout_path", family: "holdout", level: "enforce" });
    expect(gate.reason).not.toContain("cases/hidden"); expect(gate.reason).not.toContain(marker);
  });
  it.each([["read",{path:"src/demo"}],["grep",{path:"src",pattern:"fixture"}],["glob",{path:"src",pattern:"*"}],["bash",{command:"cat src/demo"}]] as const)(
    "preserves bounded public %s", async (tool,args) => { expect((await decide(tool,args)).decision).toBe("allow"); }
  );
  it("runs explicitly authorized verifier read and emits content-free typed evidence", async () => {
    const res = await executeTool("read", { path: "cases/hidden/acceptance.feature" }, build("verifier"), offered);
    expect(res.content).toContain(marker); expect(res.governance).toMatchObject({ decision: "allow", verdict: "deny", rule: "holdout_path", family: "holdout", level: "observe" });
    expect(JSON.stringify(res.governance)).not.toContain(marker);
  });
  it("does not turn blank host file operands into public cwd; blank host search scopes still mean cwd", async () => {
    const ctx = build();
    const config = ctx.config!;
    config.roles.builder.tools = ["read", "write", "edit", "grep", "glob"];
    config.tools = { tools: config.roles.builder.tools.map((name: string) => ({ name, enabled: true })) } as GnomonConfig["tools"];
    const where = {project:dir, cwd:join(dir,"src")};
    for (const path of ["", "  ", undefined]) {
      for (const tool of ["read", "write", "edit"]) {
        const input = { path, content:"example", old_text:"a", new_text:"b" };
        const v = await guardDecide(config,"builder",where,{tool,input});
        expect(v, tool).toMatchObject({decision:"deny",rule:"malformed"});
        expect((await toolCallPolicy(tool,input,ctx,offered)).rule).toBe("malformed");
      }
      for (const tool of ["grep", "glob"]) {
        const scope = (p: string | undefined) => guardDecide(config,"builder",where,{tool,input:{path:p,pattern:"x"}});
        expect(await scope(path)).toEqual(await scope("."));
        expect((await scope(path)).decision).toBe("allow");
      }
    }
  });
  it("credential rule still applies when verifier can inspect holdouts", async () => {
    const gate = await decide("read", { path: "private/data" }, build("verifier", ["private/**"]));
    expect(gate).toMatchObject({ decision: "deny", rule: "secret_path" });
  });
  it("actual public path aliases to multiply-linked fixture are conservatively refused", async () => {
    linkSync(join(dir,"cases/hidden/acceptance.feature"), join(dir,"src/extra"));
    expect((await decide("read",{path:"src/extra"})).rule).toBe("holdout_path");
    expect((await decide("grep",{path:"src",pattern:"ORANGE"})).rule).toBe("holdout_path");
  });
  it("unclassified native extensions and builder delegation to verifier fail before dispatch", async () => {
    for (const [tool, args] of [["mcp_example", {}], ["task", { role: "verifier", instruction: "Demo" }]] as const) {
      expect((await executeTool(tool, args, build(), offered)).governance).toMatchObject({decision:"deny",rule:"holdout_path"});
    }
  });
  it("an unknown host tool does not lose its independent approval requirement", () => {
    const ctx = build("verifier", undefined, {level:"prevent"});
    expect(decideForeign(ctx.config!, "verifier", {project:dir}, {tool:"no_op_example",input:{}}))
      .toMatchObject({decision:"ask", rule:"ungoverned"});
  });
  it("never mines a temporary evaluation denial as a role skill", () => {
    expect(classifyRefusal({kind:"tool_call",bucket:"refusal",rule:"holdout_path",tool:"read",target:"case"})).toBeNull();
  });
  it("allows explicit monotone organization policy without altering pre-existing bundles", () => {
    expect(enforceMonotonicPolicy({},{}).merged.levels).not.toHaveProperty("holdout");
    expect(enforceMonotonicPolicy({levels:{holdout:"prevent"}},{levels:{holdout:"observe"}}).ok).toBe(false);
  });
});
