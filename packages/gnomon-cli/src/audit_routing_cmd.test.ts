import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { ROUTING_SIM_SCHEMA } from "gnomon-core";

const cli = join(dirname(fileURLToPath(import.meta.url)), "../gnomon.js");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("gnomon audit routing CLI", () => {
  it("runs offline JSON simulation via --from-audit", () => {
    const auditDir = mkdtempSync(join(tmpdir(), "gnomon-cli-rt-"));
    dirs.push(auditDir);
    writeFileSync(
      join(auditDir, "trail.jsonl"),
      [
        JSON.stringify({ kind: "tool_result", tool: "ls", bytes: 300, bucket: "result" }),
        JSON.stringify({ kind: "tool_result", tool: "bash", bytes: 20000, exit: 1, usage: { total_tokens: 5000 } }),
        JSON.stringify({ kind: "model_call", role: "implement", usage: { prompt_tokens: 3000, completion_tokens: 500 } }),
      ].join("\n") + "\n"
    );
    const out = execFileSync(process.execPath, [cli, "audit", "routing", "--from-audit", auditDir, "--json"], {
      encoding: "utf-8",
    });
    const parsed = JSON.parse(out);
    expect(parsed.schema).toBe(ROUTING_SIM_SCHEMA);
    expect(parsed.events_analyzed).toBe(3);
    expect(parsed.savings_vs_cloud_pct).toBeGreaterThan(0);
  });
});
