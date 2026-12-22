import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { buildAdapterSpec, cmdAdapter } from "./adapter.js";

describe("gnomon adapter", () => {
  it("builds valid T3 Code ACP config for default and thorough modes", () => {
    const def = buildAdapterSpec("t3", { dir: "/repo" });
    expect(def.mode).toBe("acp-engine");
    expect(JSON.parse(def.snippet)).toMatchObject({ command: "gnomon", args: ["acp"], transport: "stdio" });
    expect(def.commands[0]).toBe("gnomon init");

    const th = buildAdapterSpec("t3", { dir: "/repo", thorough: true });
    expect(th.commands[0]).toBe("gnomon init --preset thorough");
    expect(JSON.parse(th.snippet).name).toContain("thorough");
  });

  it("builds Orca governance overlay commands and executes guard install with --write", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const runGnomon = vi.fn(() => ({ status: 0, stdout: "", stderr: "" }));
    const proj = resolve("/tmp/proj");
    try {
      const rc = await cmdAdapter(["orca", "--write", "--dir", "/tmp/proj", "--json"], proj, { runGnomon });
      expect(rc).toBe(0);
      expect(runGnomon).toHaveBeenCalledTimes(2);
      expect(runGnomon).toHaveBeenCalledWith(["guard", "install", "claude-code", "--dir", proj, "--write"], proj);
      expect(runGnomon).toHaveBeenCalledWith(["guard", "install", "opencode", "--dir", proj, "--write"], proj);
      const out = JSON.parse(String(log.mock.calls[0]?.[0]));
      expect(out.adapter.id).toBe("orca");
      expect(out.installed).toEqual([
        { host: "claude-code", status: 0 },
        { host: "opencode", status: 0 },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it("rejects unknown adapter target cleanly", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await cmdAdapter(["unknown"])).toBe(1);
    } finally {
      err.mockRestore();
    }
  });
});
