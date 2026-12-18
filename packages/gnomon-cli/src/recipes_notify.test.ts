import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cmdRecipe, cmdNotify } from "./recipes_notify.js";

describe("gnomon recipe & gnomon notify CLI", () => {
  it("lists and renders recipes and previews notify payloads with --dry-run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-rn-cli-"));
    mkdirSync(join(dir, ".gnomon", "recipes"), { recursive: true });
    writeFileSync(
      join(dir, ".gnomon", "recipes", "review.toml"),
      'description = "Review {{pr}}"\nrole = "review"\nparams = ["pr"]\nsteps = ["Inspect diff for {{pr}}"]\n'
    );
    const logs: string[] = [];
    const orig = console.log;
    console.log = (s: unknown) => logs.push(String(s));
    try {
      expect(await cmdRecipe(["render", "review", "--var", "pr=#42", "--dir", dir, "--json"], dir)).toBe(0);
      const r = JSON.parse(logs.pop()!);
      expect(r.prompt).toContain("Review #42");

      expect(await cmdNotify(["test", "--kind", "slack", "--dry-run", "--title", "Build green"], dir)).toBe(0);
      const n = JSON.parse(logs.pop()!);
      expect(n.dry_run).toBe(true);
      expect(n.kind).toBe("slack");
      expect(String(n.body.text)).toContain("Build green");
    } finally {
      console.log = orig;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
