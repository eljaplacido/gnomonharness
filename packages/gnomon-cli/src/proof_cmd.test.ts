import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdProof } from "./proof_cmd.js";
import { initSurface } from "./init.js";
import { handleMcpRequest } from "./mcp_serve.js";
import { createMandate, generateMandateKeyPair, mandatesDir, revokeMandate } from "gnomon-core";

describe("gnomon proof", () => {
  it("writes HTML, Markdown, and JSON Executive Proof Scorecards offline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-proof-"));
    try {
      await initSurface({ dir, noVerify: true });
      mkdirSync(join(dir, ".gnomon-audit"), { recursive: true });
      writeFileSync(join(dir, ".gnomon-audit", "t1.jsonl"), '{"kind":"run"}\n', "utf8");

      const htmlOut = join(dir, "scorecard.html");
      const mdOut = join(dir, "scorecard.md");
      const jsonOut = join(dir, "scorecard.json");

      await cmdProof(["--dir", dir, "--out", htmlOut]);
      await cmdProof(["--dir", dir, "--out", mdOut]);
      await cmdProof(["--dir", dir, "--out", jsonOut, "--format", "json"]);

      expect(readFileSync(htmlOut, "utf8")).toContain("Gnomon Executive Proof Scorecard");
      expect(readFileSync(mdOut, "utf8")).toContain("Cross-harness guard hosts supported | 9");
      const parsed = JSON.parse(readFileSync(jsonOut, "utf8")) as { schema: string; guard_hosts_supported: number; audit_trails: number };
      expect(parsed.schema).toBe("gnomon.proof/1");
      expect(parsed.guard_hosts_supported).toBe(9);
      expect(parsed.audit_trails).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("gnomon mcp serve --mandate", () => {
  it("allows scoped tools and fails closed on disallowed or revoked mandates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-mcp-mandate-"));
    try {
      await initSurface({ dir, noVerify: true });
      const { publicKeyPem, privateKeyPem } = generateMandateKeyPair();
      const mDir = mandatesDir(dir);
      mkdirSync(mDir, { recursive: true });
      writeFileSync(join(mDir, "signing.pub"), publicKeyPem, "utf8");
      const mandate = createMandate(
        {
          id: "mnd_mcp_test",
          issuer: "ops",
          agent_id: "worker-1",
          role: "default",
          allowed_tools: ["gnomon_team_status"],
          ttl_seconds: 3600,
        },
        privateKeyPem
      );
      const mandatePath = join(mDir, "mnd_mcp_test.json");
      writeFileSync(mandatePath, JSON.stringify(mandate, null, 2), "utf8");

      const allowed = handleMcpRequest(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "gnomon_team_status", arguments: {} } },
        dir,
        "default",
        { mandatePath }
      );
      expect((allowed?.result as { isError?: boolean })?.isError).not.toBe(true);

      const deniedTool = handleMcpRequest(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gnomon_team_post", arguments: { title: "x" } } },
        dir,
        "default",
        { mandatePath }
      );
      expect((deniedTool?.result as { isError?: boolean })?.isError).toBe(true);
      expect(JSON.stringify(deniedTool?.result)).toContain("mandate denied");

      revokeMandate(dir, "mnd_mcp_test", "compromised");
      const revoked = handleMcpRequest(
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "gnomon_team_status", arguments: {} } },
        dir,
        "default",
        { mandatePath }
      );
      expect((revoked?.result as { isError?: boolean })?.isError).toBe(true);
      expect(JSON.stringify(revoked?.result)).toContain("revoked");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
