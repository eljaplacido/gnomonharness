import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cmdTeam } from "./team.js";
import { handleMcpRequest } from "./mcp_serve.js";

describe("gnomon team & gnomon mcp serve", () => {
  it("runs CLI team lifecycle and exposes the same live board & governed memory over MCP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-mcp-team-"));
    mkdirSync(join(dir, ".gnomon", "memory"), { recursive: true });
    writeFileSync(join(dir, ".gnomon", "memory", "architecture.md"), "# Arch\nKeep zero runtime deps.\n");
    const logs: string[] = [];
    const orig = console.log;
    console.log = (s: unknown) => logs.push(String(s));
    try {
      expect(await cmdTeam(["post", "Add conformal tests", "--dir", dir, "--json"], dir)).toBe(0);
      const posted = JSON.parse(logs.pop()!);
      expect(posted.id).toBe("t-001");

      // External harness (Claude Code) initializes MCP and claims the task
      const init = handleMcpRequest({ id: 1, method: "initialize" }, dir);
      expect(init?.result).toBeTruthy();

      const tools = handleMcpRequest({ id: 2, method: "tools/list" }, dir);
      expect((tools?.result as { tools: unknown[] }).tools.length).toBeGreaterThanOrEqual(8);

      const claimed = handleMcpRequest({
        id: 3,
        method: "tools/call",
        params: { name: "gnomon_team_claim", arguments: { task_id: "t-001", worker: "claude-1", harness: "claude-code" } },
      }, dir);
      const claimedText = ((claimed?.result as { content: { text: string }[] }).content[0]!).text;
      expect(JSON.parse(claimedText).status).toBe("claimed");

      // Governed memory readable over MCP
      const mem = handleMcpRequest({
        id: 4,
        method: "tools/call",
        params: { name: "gnomon_memory_read", arguments: { name: "architecture" } },
      }, dir);
      const memText = ((mem?.result as { content: { text: string }[] }).content[0]!).text;
      expect(memText).toContain("Keep zero runtime deps.");

      // Cross-harness handoff packet export
      const handoff = handleMcpRequest({
        id: 5,
        method: "tools/call",
        params: { name: "gnomon_handoff_export", arguments: { failing_check: "FAIL test/a.ts" } },
      }, dir);
      const handoffText = ((handoff?.result as { content: { text: string }[] }).content[0]!).text;
      expect(JSON.parse(handoffText).markdown).toContain("FAIL test/a.ts");
    } finally {
      console.log = orig;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
