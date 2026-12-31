import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bashPrecheck, executeTool, type ToolContext } from "./tools.js";

describe("run write scope: explicit Docker dispatch", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "gnomon-scope-docker-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/a.txt"), "hello\n");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const c = (extras: Partial<ToolContext> = {}): ToolContext => ({
    root, sandbox: "confined", gate: "never", approve: vi.fn(async () => true),
    timeoutMs: 2000, maxOutputBytes: 800, writeAllow: ["src/**"], writeAllowRun: ["src/**"], ...extras,
  });
  const docker = { mode: "docker" as const, image: "fixture:1", network: true };
  const offered = new Set(["bash"]);

  it("recognizes arbitrary foreground commands only behind the explicit Docker boundary", () => {
    const command = "sh src/run-tests.sh";
    expect(bashPrecheck({ command }, c())).toMatchObject({ rule: "write_allow", pattern: "run:write_allow" });
    expect(bashPrecheck({ command }, c({ exec: { ...docker, mode: "os" } }))).toMatchObject({ rule: "write_allow", pattern: "run:write_allow" });
    expect(bashPrecheck({ command }, c({ exec: docker }))).toBeNull();
    expect(bashPrecheck({ command, interactive: true }, c({ exec: docker }))).toMatchObject({ rule: "write_allow", pattern: "run:write_allow" });
    expect(bashPrecheck({ command, background: true }, c({ exec: docker }))).toMatchObject({ rule: "write_allow", pattern: "run:write_allow" });
  });

  it("preserves role denial, role allow list and caller approvals with scoped Docker", async () => {
    const command = "sh src/run-tests.sh";
    expect(bashPrecheck({ command }, c({ exec: docker, bashDeny: ["sh"] }))).toMatchObject({ rule: "bash_deny" });
    expect(bashPrecheck({ command }, c({ exec: docker, bashAllow: ["^cat"] }))).toMatchObject({ rule: "bash_allow" });
    const deny = vi.fn(async () => false);
    const out = await executeTool("bash", { command }, c({ exec: docker, gate: "always", approve: deny }), offered);
    expect(deny).toHaveBeenCalledOnce();
    expect(out.code).toBe(2);
  });

  it("never runs on the host if the Docker planner cannot establish containment", async () => {
    const command = "echo fixture > src/not-created.txt";
    const ctx = c({ exec: { ...docker, image: "invalid image reference" } });
    const out = await executeTool("bash", { command }, ctx, offered);
    expect(out.code).not.toBe(0);
    expect(out.scoped_docker).toEqual({
      backend: "scoped_docker", status: "unavailable", start_confirmed: false, cleanup_confirmed: true,
    });
    // The Windows platform refusal precedes the planner. It must still
    // describe the failed backend without offering a host fallback.
    if (process.platform === "win32") expect(out.content).toContain("not retried on the host");
    expect(existsSync(join(root, "src/not-created.txt"))).toBe(false);
  });
});
