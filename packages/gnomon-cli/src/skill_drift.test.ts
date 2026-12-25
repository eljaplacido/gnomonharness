/**
 * Doc size budgets + Skill-vs-CLI drift tests (Blood Pattern 5).
 */

import { describe, it, expect, beforeAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocBudgets } from "./doc_budget.js";
import {
  checkSkillDrift,
  introspectGnomonCli,
  type CliSurface,
} from "./skill_drift.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("Pattern 5a: doc size budgets & ratchets", () => {
  it("passes checkDocBudgets(repoRoot) with 0 over ratchet and reports grandfathered overCap monoliths", () => {
    const report = checkDocBudgets(repoRoot);
    expect(report.ok).toBe(true);
    expect(report.missing).toEqual([]);
    expect(report.overRatchet).toEqual([]);
    expect(report.totalDocs).toBe(10);

    expect(report.overCap.map((d) => d.path)).toEqual([
      "docs/GUIDE.md",
      "README.md",
      "docs/CONTRACTS.md",
    ]);
    for (const d of report.overCap) {
      expect(d.status).toBe("over_cap");
      expect(d.bytes).toBeGreaterThan(d.target_cap_bytes);
      expect(d.bytes).toBeLessThanOrEqual(d.ratchet_bytes);
      expect(d.lines).toBeGreaterThan(0);
    }

    expect(checkDocBudgets(repoRoot, undefined, { strictTarget: true }).ok).toBe(false);
  });

  it("fails when a doc exceeds ratchet_bytes, when missing, or under strictTarget > target_cap_bytes", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-doc-budget-"));
    try {
      mkdirSync(join(root, "docs"), { recursive: true });
      writeFileSync(
        join(root, "docs", "docs-budget.json"),
        JSON.stringify(
          {
            version: 1,
            docs: [
              {
                path: "AGENTS.md",
                target_cap_bytes: 8192,
                ratchet_bytes: 8192,
                role: "agent_instructions",
              },
              {
                path: "docs/GUIDE.md",
                target_cap_bytes: 65536,
                ratchet_bytes: 100000,
                role: "monolith_grandfathered",
              },
            ],
          },
          null,
          2
        )
      );

      // Case 1: AGENTS.md > 8192 ratchet_bytes (9000 bytes)
      writeFileSync(join(root, "AGENTS.md"), "a".repeat(9000));
      writeFileSync(join(root, "docs", "GUIDE.md"), "b".repeat(70000));
      const overRatchetReport = checkDocBudgets(root);
      expect(overRatchetReport.ok).toBe(false);
      expect(overRatchetReport.overRatchet.map((d) => d.path)).toEqual(["AGENTS.md"]);
      expect(overRatchetReport.overRatchet[0]!.status).toBe("over_ratchet");
      expect(overRatchetReport.overRatchet[0]!.over_ratchet_bytes).toBe(9000 - 8192);

      // Case 2: AGENTS.md shrinks below ratchet, GUIDE.md is between target_cap and ratchet
      writeFileSync(join(root, "AGENTS.md"), "a".repeat(1024));
      const grandfathered = checkDocBudgets(root);
      expect(grandfathered.ok).toBe(true);
      expect(grandfathered.overCap.map((d) => d.path)).toEqual(["docs/GUIDE.md"]);

      const strict = checkDocBudgets(root, undefined, { strictTarget: true });
      expect(strict.ok).toBe(false);
      expect(strict.overCap.map((d) => d.path)).toEqual(["docs/GUIDE.md"]);

      // Case 3: Missing file fails
      rmSync(join(root, "AGENTS.md"));
      const missing = checkDocBudgets(root);
      expect(missing.ok).toBe(false);
      expect(missing.missing.map((d) => d.path)).toEqual(["AGENTS.md"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Pattern 5b: skill-vs-CLI drift checker", () => {
  let liveSurface: CliSurface;

  beforeAll(() => {
    liveSurface = introspectGnomonCli(undefined, { cwd: repoRoot });
  }, 60_000);

  it("introspects live gnomon --help (plus chaos, guard, dashboard)", () => {
    expect(liveSurface.commands.has("skill")).toBe(true);
    expect(liveSurface.commands.has("key")).toBe(true);
    expect(liveSurface.commands.has("chaos")).toBe(true);
    expect(liveSurface.commands.has("guard")).toBe(true);
    expect(liveSurface.commands.has("dashboard")).toBe(true);
    expect(liveSurface.subcommands.get("skill")?.has("accept")).toBe(true);
    expect(liveSurface.subcommands.get("skill")?.has("export")).toBe(true);
    expect(liveSurface.subcommands.get("skill")?.has("trial")).toBe(true);
    expect(liveSurface.subcommands.get("chaos")?.has("serve")).toBe(true);
    expect(liveSurface.subcommands.get("guard")?.has("install")).toBe(true);
    expect(liveSurface.globalFlags.has("--dir")).toBe(true);
    expect(liveSurface.globalFlags.has("--profile")).toBe(true);
  });

  it("passes checkSkillDrift on live .gnomon/skills/*.md", () => {
    const report = checkSkillDrift({ root: repoRoot, cliSurface: liveSurface });
    expect(report.checkedFiles).toEqual([
      ".gnomon/skills/authenticated-tools.md",
      ".gnomon/skills/changing-the-surface.md",
      ".gnomon/skills/git-branching.md",
      ".gnomon/skills/verifying-changes.md",
    ]);
    expect(report.findings).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it("inspects AGENTS.md, llms.txt, and GETTING_STARTED.md explicitly against live CLI help", () => {
    const agents = checkSkillDrift({
      root: repoRoot,
      files: ["AGENTS.md"],
      cliSurface: liveSurface,
    });
    const llms = checkSkillDrift({
      root: repoRoot,
      files: ["llms.txt"],
      cliSurface: liveSurface,
    });
    const gettingStarted = checkSkillDrift({
      root: repoRoot,
      files: ["GETTING_STARTED.md"],
      cliSurface: liveSurface,
    });

    expect(agents.findings).toEqual([]);
    expect(llms.findings).toEqual([]);
    // GETTING_STARTED.md lines 192-193 use hidden alias `gnomon loops` (renamed to `gnomon loop` in --help)
    expect(gettingStarted.findings.map((f) => ({ line: f.line, kind: f.kind, message: f.message }))).toEqual([
      {
        line: 192,
        kind: "unknown_command",
        message: "`gnomon loops` not found in live CLI commands",
      },
      {
        line: 193,
        kind: "unknown_command",
        message: "`gnomon loops` not found in live CLI commands",
      },
    ]);
  });

  it("rejects synthetic skill files with stale commands, subcommands, flags, broken wikilinks, or missing frontmatter", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-skill-drift-"));
    try {
      const skillsDir = join(root, ".gnomon", "skills");
      mkdirSync(skillsDir, { recursive: true });

      writeFileSync(
        join(skillsDir, "stale-cmd.md"),
        [
          "+++",
          'name = "stale cmd"',
          'description = "Tests stale top-level command"',
          "match = 'stale'",
          "+++",
          "",
          "Run `gnomon frobnicate --dir .` to do work.",
          "",
        ].join("\n")
      );

      writeFileSync(
        join(skillsDir, "stale-subcmd.md"),
        [
          "+++",
          'name = "stale subcmd"',
          'description = "Tests stale subcommand"',
          "match = 'deploy'",
          "+++",
          "",
          "Run `gnomon skill deploy my-skill`.",
          "",
        ].join("\n")
      );

      writeFileSync(
        join(skillsDir, "stale-flag.md"),
        [
          "+++",
          'name = "stale flag"',
          'description = "Tests stale flag"',
          "match = 'flag'",
          "+++",
          "",
          "Run `gnomon key set local --nonexistent-flag`.",
          "",
        ].join("\n")
      );

      writeFileSync(
        join(skillsDir, "broken-wiki.md"),
        [
          "+++",
          'name = "broken wiki"',
          'description = "Tests broken wikilink and relative link"',
          "match = 'wiki'",
          "+++",
          "",
          "See [[does-not-exist]] and [missing](missing-doc.md).",
          "",
        ].join("\n")
      );

      writeFileSync(
        join(skillsDir, "no-frontmatter.md"),
        "Just prose without TOML frontmatter.\n"
      );

      writeFileSync(
        join(skillsDir, "yaml-frontmatter.md"),
        "---\nname: yaml\ndescription: wrong fence\n---\n\nBody.\n"
      );

      writeFileSync(
        join(skillsDir, "missing-match.md"),
        '+++\nname = "missing match"\ndescription = "Missing match key"\n+++\n\nBody.\n'
      );

      const report = checkSkillDrift({ root, cliSurface: liveSurface });
      expect(report.ok).toBe(false);

      const byFileKind = report.findings.map((f) => `${f.file}:${f.kind}`);
      expect(byFileKind).toContain(".gnomon/skills/stale-cmd.md:unknown_command");
      expect(byFileKind).toContain(".gnomon/skills/stale-subcmd.md:unknown_subcommand");
      expect(byFileKind).toContain(".gnomon/skills/stale-flag.md:unknown_flag");
      expect(byFileKind).toContain(".gnomon/skills/broken-wiki.md:broken_wikilink");
      expect(byFileKind).toContain(".gnomon/skills/broken-wiki.md:broken_link");
      expect(byFileKind).toContain(".gnomon/skills/no-frontmatter.md:missing_frontmatter");
      expect(byFileKind).toContain(".gnomon/skills/yaml-frontmatter.md:yaml_frontmatter");
      expect(byFileKind).toContain(".gnomon/skills/missing-match.md:missing_frontmatter_key");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
