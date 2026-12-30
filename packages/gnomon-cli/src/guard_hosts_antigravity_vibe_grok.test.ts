import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  fromAntigravity,
  fromMistralVibe,
  fromGrok,
  toAntigravity,
  toMistralVibe,
  type GuardVerdict,
} from "gnomon-core/guard";
import { cmdGuard } from "./guard.js";
import { handleMcpRequest } from "./mcp_serve.js";
import { runSecurityTest } from "./security_test.js";

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-9hosts-"));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const gnomonSrc = join(repoRoot, ".gnomon");
  const cp = spawnSync("cp", ["-r", gnomonSrc, join(dir, ".gnomon")], { encoding: "utf-8" });
  if (cp.status !== 0) throw new Error("failed to copy .gnomon");
  const polPath = join(dir, ".gnomon", "policy.toml");
  const pol = readFileSync(polPath, "utf-8");
  const rolesBlock = `antigravity = "implement"\nmistral-vibe = "implement"\ngrok = "implement"`;
  writeFileSync(
    polPath,
    /\[check\.roles\]/.test(pol)
      ? pol.replace(/\[check\.roles\]/, `[check.roles]\n${rolesBlock}`)
      : `${pol}\n[check.roles]\n${rolesBlock}\n`
  );
  writeFileSync(join(dir, "README.md"), "# test\n");
  writeFileSync(join(dir, ".env"), "TOKEN=secret\n");
  const git = (...a: string[]) =>
    spawnSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], {
      cwd: dir,
      encoding: "utf-8",
    });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return dir;
}

const dummyVerdict = (decision: "allow" | "deny" | "ask", rule = "approval"): GuardVerdict => ({
  schema: "gnomon.guard/1",
  decision,
  rule,
  reason: "test reason",
  tool: "write",
  role: "implement",
  base: "HEAD",
  surface_hash: "abc",
  governed: true,
  elapsed_ms: 1,
});

describe("antigravity, mistral-vibe, and grok guard adapters", () => {
  it("parses tool payloads cleanly", () => {
    const ag = fromAntigravity({
      sessionToken: "s1",
      cwd: "/repo",
      toolCall: { name: "run_command", args: { CommandLine: "echo hi" } },
    });
    expect(ag.calls).toEqual([{ tool: "bash", input: { command: "echo hi" } }]);

    const agEdit = fromAntigravity({
      sessionToken: "s1",
      cwd: "/repo",
      toolCall: { name: "edit_file", args: { Path: "/repo/a.ts", Target: "a", Replacement: "b" } },
    });
    expect(agEdit.calls).toEqual([{ tool: "edit", input: { path: "/repo/a.ts", old_text: "a", new_text: "b" } }]);

    const mv = fromMistralVibe({ tool_name: "write_file", tool_input: { file_path: "a.ts", content: "x" }, session_id: "mv1" });
    expect(mv.calls).toEqual([{ tool: "write", input: { path: "a.ts", content: "x" } }]);

    const gk = fromGrok({ tool_name: "str_replace_editor", tool_input: { path: "a.ts", old_str: "1", new_str: "2" }, session_id: "g1" });
    expect(gk.calls).toEqual([{ tool: "edit", input: { path: "a.ts", old_text: "1", new_text: "2" } }]);
  });

  it("formats fail-closed answers for Antigravity and Mistral Vibe", () => {
    expect(JSON.parse(toAntigravity(dummyVerdict("allow")))).toEqual({ decision: "allow" });
    expect(JSON.parse(toAntigravity(dummyVerdict("ask"))).decision).toBe("deny");
    expect(JSON.parse(toMistralVibe(dummyVerdict("allow")))).toEqual({ decision: "allow" });
    expect(JSON.parse(toMistralVibe(dummyVerdict("deny", "secret_path"))).decision).toBe("deny");
  });

  it("installs hooks preserving coexisting entries and passes status check", async () => {
    const dir = makeRepo();
    try {
      mkdirSync(join(dir, ".agents"), { recursive: true });
      writeFileSync(join(dir, ".agents", "hooks.json"), JSON.stringify({ "other-hook": { PreToolUse: [] } }));
      mkdirSync(join(dir, ".vibe"), { recursive: true });
      writeFileSync(join(dir, ".vibe", "hooks.toml"), '[[hooks]]\nname = "custom"\ntype = "post_tool"\nmatch = "*"\ncommand = "true"\n');

      const rawBin = resolve(dirname(fileURLToPath(import.meta.url)), "..", "gnomon.js");
      const bin =
        process.platform === "win32"
          ? (() => {
              const f = join(mkdtempSync(join(tmpdir(), "gnomon-bin-")), "gnomon.cmd");
              writeFileSync(f, `@"${process.execPath}" "${rawBin}" %*\r\n`);
              return f;
            })()
          : rawBin;
      expect(await cmdGuard(["install", "antigravity", "--write", "--dir", dir, "--bin", bin], () => {})).toBe(0);
      expect(await cmdGuard(["install", "mistral-vibe", "--write", "--dir", dir, "--bin", bin], () => {})).toBe(0);
      expect(await cmdGuard(["install", "grok", "--write", "--dir", dir, "--bin", bin], () => {})).toBe(0);

      const ag = JSON.parse(readFileSync(join(dir, ".agents", "hooks.json"), "utf-8"));
      expect(ag["other-hook"]).toBeDefined();
      expect(ag["gnomon-guard"].PreToolUse[0].hooks[0].command).toContain("guard --from antigravity");

      const vibe = readFileSync(join(dir, ".vibe", "hooks.toml"), "utf-8");
      expect(vibe).toContain('name = "custom"');
      expect(vibe).toContain('name = "gnomon-guard-pre-tool"');

      expect(existsSync(join(dir, ".grok", "hooks.json"))).toBe(true);
      const gk = JSON.parse(readFileSync(join(dir, ".grok", "hooks.json"), "utf-8"));
      expect(gk.hooks.PreToolUse[0].hooks[0].command).toContain("guard --from grok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("holds the security test corpus across antigravity, mistral-vibe, and grok", () => {
    const dir = makeRepo();
    try {
      const rep = runSecurityTest(dir, { hosts: ["antigravity", "mistral-vibe", "grok"] });
      expect(rep.errors).toBe(0);
      const unexpected = rep.cases.filter((c) => !c.pass);
      expect(unexpected, JSON.stringify(unexpected, null, 2)).toEqual([]);
      expect(rep.exit).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  it("exposes --policy-only MCP tools, agent card, policy check, and schema pin verification", () => {
    const dir = makeRepo();
    try {
      const list = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, dir, "default", { policyOnly: true });
      const names = ((list?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
      expect(names).toContain("gnomon_policy_check");
      expect(names).toContain("gnomon_agent_card");
      expect(names).toContain("gnomon_mcp_verify_pins");
      expect(names).not.toContain("gnomon_team_post");

      const blocked = handleMcpRequest(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gnomon_team_post", arguments: { title: "x" } } },
        dir,
        "default",
        { policyOnly: true }
      );
      expect((blocked?.result as { isError?: boolean }).isError).toBe(true);

      const cardResp = handleMcpRequest(
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "gnomon_agent_card", arguments: {} } },
        dir,
        "default",
        { policyOnly: true }
      );
      const card = JSON.parse((cardResp?.result as { content: Array<{ text: string }> }).content[0]!.text);
      expect(card.schema).toBe("gnomon.agent_card/1");
      expect(card.supported_guard_hosts).toEqual(expect.arrayContaining(["antigravity", "mistral-vibe", "grok"]));
      expect(card.supported_guard_hosts).toHaveLength(9);

      const badPin = handleMcpRequest(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "gnomon_mcp_verify_pins", arguments: { expected: { "tools.toml": "0".repeat(64) } } },
        },
        dir,
        "default",
        { policyOnly: true }
      );
      expect((badPin?.result as { isError?: boolean }).isError).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
