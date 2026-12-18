/**
 * gnomon-core: portable, content-hashed multi-step recipes (`.gnomon/recipes/*.toml`).
 *
 * Goose-recipe ergonomics with Gnomon's deterministic TOML subset and surface
 * hash guarantees: teams commit parameterized coding, research, security-audit,
 * or design-review workflows inside `.gnomon/recipes/` and render or run them
 * reproducibly across any machine or model profile.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseToml } from "./config.js";

export const RECIPE_SCHEMA = "gnomon.recipe/1";

export interface RecipeSpec {
  schema: typeof RECIPE_SCHEMA;
  name: string;
  description: string;
  role: string;
  params: string[];
  steps: string[];
  check?: string;
}

export function parseRecipeToml(name: string, text: string): { recipe: RecipeSpec } | { errors: string[] } {
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(text);
  } catch (err) {
    return { errors: [(err as Error).message] };
  }
  const errors: string[] = [];
  const description = typeof doc.description === "string" ? doc.description.trim() : "";
  const role = typeof doc.role === "string" && doc.role.trim() ? doc.role.trim() : "implement";
  const check = typeof doc.check === "string" && doc.check.trim() ? doc.check.trim() : undefined;
  const params = Array.isArray(doc.params) ? doc.params.map(String) : [];
  const steps = Array.isArray(doc.steps) ? doc.steps.map((s) => String(s).trim()).filter(Boolean) : [];
  if (!description) errors.push("recipe requires a non-empty `description`");
  if (steps.length === 0) errors.push("recipe requires at least one step in `steps = [...]`");
  if (errors.length) return { errors };
  return {
    recipe: { schema: RECIPE_SCHEMA, name, description, role, params, steps, check },
  };
}

export function listRecipes(gnomonDir: string): RecipeSpec[] {
  const dir = join(gnomonDir, "recipes");
  if (!existsSync(dir)) return [];
  const out: RecipeSpec[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".toml")).sort()) {
    const name = basename(f, ".toml");
    const parsed = parseRecipeToml(name, readFileSync(join(dir, f), "utf-8"));
    if ("recipe" in parsed) out.push(parsed.recipe);
  }
  return out;
}

/** Substitute `{{param}}` placeholders; returns an error if any declared param is missing. */
export function renderRecipePrompt(
  recipe: RecipeSpec,
  vars: Record<string, string>
): { prompt: string } | { missing: string[] } {
  const missing = recipe.params.filter((p) => !vars[p] || !vars[p]!.trim());
  if (missing.length) return { missing };
  const sub = (s: string) => s.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);
  const lines = [
    `Recipe: ${recipe.name} (role: ${recipe.role})`,
    `Goal: ${sub(recipe.description)}`,
    "",
    "Steps:",
    ...recipe.steps.map((s, i) => `${i + 1}. ${sub(s)}`),
  ];
  if (recipe.check) lines.push("", `Verification check: ${sub(recipe.check)}`);
  return { prompt: lines.join("\n") };
}
