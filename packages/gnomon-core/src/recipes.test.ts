import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseRecipeToml, listRecipes, renderRecipePrompt } from "./recipes.js";

describe("portable content-hashed recipes (.gnomon/recipes/*.toml)", () => {
  it("parses, lists, validates required params, and renders deterministic recipe prompts", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-recipe-"));
    try {
      const rdir = join(dir, ".gnomon", "recipes");
      mkdirSync(rdir, { recursive: true });
      const toml = [
        'description = "Audit {{target}} for security regressions"',
        'role = "review"',
        'params = ["target"]',
        'steps = ["Read all files under {{target}}", "Run security checks and summarize findings"]',
        'check = "pnpm test"',
      ].join("\n");
      writeFileSync(join(rdir, "security-audit.toml"), toml);

      const parsed = parseRecipeToml("security-audit", toml);
      expect("recipe" in parsed).toBe(true);

      const listed = listRecipes(join(dir, ".gnomon"));
      expect(listed).toHaveLength(1);
      expect(listed[0]!.name).toBe("security-audit");

      const bad = renderRecipePrompt(listed[0]!, {});
      expect("missing" in bad && bad.missing).toEqual(["target"]);

      const good = renderRecipePrompt(listed[0]!, { target: "packages/gnomon-cli" });
      expect("prompt" in good).toBe(true);
      if ("prompt" in good) {
        expect(good.prompt).toContain("Audit packages/gnomon-cli");
        expect(good.prompt).toContain("Verification check: pnpm test");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
