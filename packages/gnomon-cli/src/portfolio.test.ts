import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AuditTrail, loadConfig, resolveAudit, sealAbandonedTrail, verifyTrail } from "gnomon-core";
import { initSurface } from "./init.js";
import {
  HARDEN_PROPOSAL_SCHEMA,
  PORTFOLIO_SCHEMA,
  RUBRIC_CAPS,
  applyHardening,
  planHardening,
  scanPortfolio,
} from "./portfolio.js";
import { cmdHarden, cmdScan } from "./portfolio_cmd.js";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

function mkTemp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function initGit(dir: string, commitMsg = "init"): void {
  const run = (args: string[]) =>
    spawnSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], {
      cwd: dir,
      encoding: "utf-8",
    });
  run(["init", "-q"]);
  run(["add", "-A"]);
  run(["commit", "-q", "-m", commitMsg]);
}

describe("gnomon.portfolio/1 (gnomon scan & gnomon harden)", () => {
  it("matches conformance/portfolio.json contract fixture", async () => {
    const fixture = JSON.parse(readFileSync(join(repoRoot, "conformance/portfolio.json"), "utf-8")) as {
      schema: string;
      rubric_caps: Record<string, number>;
      required_top_keys: string[];
      required_summary_keys: string[];
      required_project_keys: string[];
    };
    const root = mkTemp("gnomon-port-conf-");
    try {
      const app = join(root, "app");
      mkdirSync(join(app, "src"), { recursive: true });
      writeFileSync(join(app, "src/main.ts"), "export function helloWorld() { return 1; }\n");
      await initSurface({ dir: app });
      initGit(app);

      const report = scanPortfolio([root], { maxDepth: 2, homeDir: join(root, "empty-home") });
      expect(report.schema).toBe(fixture.schema);
      expect(RUBRIC_CAPS).toEqual(fixture.rubric_caps);
      for (const k of fixture.required_top_keys) expect(k in report).toBe(true);
      for (const k of fixture.required_summary_keys) expect(k in report.summary).toBe(true);
      expect(report.projects.length).toBe(1);
      const p = report.projects[0]!;
      for (const k of fixture.required_project_keys) expect(k in p).toBe(true);
      expect(p.rubric.V).toBeLessThanOrEqual(RUBRIC_CAPS.V);
      expect(p.rubric.C).toBeLessThanOrEqual(RUBRIC_CAPS.C);
      expect(p.rubric.G).toBeLessThanOrEqual(RUBRIC_CAPS.G);
      expect(p.rubric.A).toBeLessThanOrEqual(RUBRIC_CAPS.A);
      expect(p.rubric.L).toBeLessThanOrEqual(RUBRIC_CAPS.L);
      expect(p.rubric.F).toBeLessThanOrEqual(RUBRIC_CAPS.F);
      expect(p.rubric.total).toBeLessThanOrEqual(100);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("classifies active_code vs non_code, flags uncommitted .gnomon/ drift, and counts unsealed trails", async () => {
    const root = mkTemp("gnomon-port-scan-");
    try {
      const code = join(root, "service");
      mkdirSync(join(code, "src"), { recursive: true });
      writeFileSync(join(code, "src/index.ts"), "export function runService() { return true; }\n");
      await initSurface({ dir: code });
      initGit(code);

      // Introduce uncommitted drift in .gnomon/config.toml
      const cfgPath = join(code, ".gnomon/config.toml");
      writeFileSync(cfgPath, `${readFileSync(cfgPath, "utf-8")}\n# uncommitted edit\n`);

      // Create an unsealed intact audit trail
      const cfg = loadConfig(code);
      const trail = new AuditTrail(resolveAudit(cfg), "crashed-sess");
      trail.write("session_start", { mode: "task" });
      trail.write("turn", { stop_reason: "answered" });
      // Intentionally no trail.close()

      const notes = join(root, "notes");
      mkdirSync(notes, { recursive: true });
      writeFileSync(join(notes, "README.txt"), "just plain text notes\n");
      initGit(notes);

      // Fake home with a Claude Code coexisting hook
      const fakeHome = join(root, "home");
      mkdirSync(join(fakeHome, ".claude"), { recursive: true });
      writeFileSync(
        join(fakeHome, ".claude/settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              { hooks: [{ type: "command", command: "cockpit-hook.cmd" }] },
              { matcher: "Bash", hooks: [{ type: "command", command: "gnomon guard --from claude-code --agent claude-code" }] },
            ],
          },
        })
      );

      const report = scanPortfolio([root], { maxDepth: 2, homeDir: fakeHome, os: "linux" });
      const svc = report.projects.find((p) => p.name === "service")!;
      const doc = report.projects.find((p) => p.name === "notes")!;
      expect(svc.classification).toBe("active_code");
      expect(svc.uncommitted_surface_drift).toBe(true);
      expect(svc.dirty_surface_files.some((f) => f.includes(".gnomon"))).toBe(true);
      expect(svc.trails_unsealed).toBe(1);
      expect(svc.unsealed_stems).toEqual(["crashed-sess"]);
      expect(doc.classification).toBe("non_code");
      const ccIde = report.ide_configs.find((i) => i.ide === "claude-code")!;
      expect(ccIde.detected).toBe(true);
      expect(ccIde.hook_installed).toBe(true);
      expect(ccIde.coexisting_hooks.length).toBe(1);
      expect(ccIde.coexisting_hooks[0]!.order).toBe("before_gnomon");

      // Seal the unsealed trail with explicit recovery and re-scan
      sealAbandonedTrail(trail.path, { reason: "Host rebooted during run", actor: "tester" });
      const v = verifyTrail(trail.path);
      expect(v.ok).toBe(true);
      expect(v.sealed).toBe(true);
      const after = scanPortfolio([root], { maxDepth: 2, homeDir: fakeHome, os: "linux" });
      expect(after.projects.find((p) => p.name === "service")!.trails_unsealed).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("sealAbandonedTrail under [audit.attest] seals tail without fabricating heads/", async () => {
    const dir = mkTemp("gnomon-seal-attest-");
    try {
      await initSurface({ dir });
      const cfgPath = join(dir, ".gnomon/config.toml");
      writeFileSync(
        cfgPath,
        readFileSync(cfgPath, "utf-8") +
          `\n[audit.attest]\npublic_key = "-----BEGIN PUBLIC KEY-----\\nINVALID\\n-----END PUBLIC KEY-----\\n"\n`
      );
      const cfg = loadConfig(dir);
      const settings = resolveAudit(cfg);
      const trail = new AuditTrail(settings, "legacy-unattested");
      trail.write("task_start", { role: "implement" });
      const sealed = sealAbandonedTrail(trail.path, { reason: "Legacy crash recovery", actor: "tester" });
      expect(sealed.seq).toBe(1);
      expect(existsSync(join(settings.dir, "heads"))).toBe(false);
      const v = verifyTrail(trail.path, { attest: settings.attest });
      expect(v.ok).toBe(true);
      expect(v.sealed).toBe(true);
      expect(v.attestation?.status).toBe("unsigned");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gnomon harden dry-run is inert, gates allowed_regions on dataflow, is OS-aware, and --apply validates cleanly", async () => {
    const dir = mkTemp("gnomon-harden-");
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/app.ts"), "export function computeValue() { return 42; }\n");
      await initSurface({ dir });
      const beforePolicy = readFileSync(join(dir, ".gnomon/policy.toml"), "utf-8");

      // On Windows, proposes manual Docker guidance instead of exec = "os"
      const winProp = planHardening(dir, { os: "win32", noWrite: true });
      expect(winProp.schema).toBe(HARDEN_PROPOSAL_SCHEMA);
      expect(winProp.edits.some((e) => e.action === "manual" && /docker/i.test(e.summary))).toBe(true);
      expect(readFileSync(join(dir, ".gnomon/policy.toml"), "utf-8")).toBe(beforePolicy);

      // On Linux, dry-run writes proposal under .gnomon-proposals/ without mutating .gnomon/
      const dry = planHardening(dir, { os: "linux" });
      expect(dry.dry_run).toBe(true);
      expect(dry.proposal_file && existsSync(dry.proposal_file)).toBe(true);
      expect(dry.projected_score).toBeGreaterThanOrEqual(dry.before_score);
      expect(readFileSync(join(dir, ".gnomon/policy.toml"), "utf-8")).toBe(beforePolicy);

      // Apply updates policy + creates OS-safe smoke trial and validates cleanly
      const applied = applyHardening(dir, { os: "linux" });
      expect(applied.applied).toBe(true);
      expect(applied.validation_error).toBeUndefined();
      expect(applied.after_score).toBeGreaterThanOrEqual(applied.before_score);
      const updatedPolicy = readFileSync(join(dir, ".gnomon/policy.toml"), "utf-8");
      expect(updatedPolicy).toContain('exec = "os"');
      expect(updatedPolicy).toContain('reads = "scoped"');
      expect(updatedPolicy).toContain('readonly_bash = "allow"');
      expect(existsSync(join(dir, ".gnomon/trials/smoke.toml"))).toBe(true);
      expect(readFileSync(join(dir, ".gnomon/trials/smoke.toml"), "utf-8")).not.toContain(".env.canary");

      // CLI entrypoints emit valid JSON
      const scanLines: string[] = [];
      const hardenLines: string[] = [];
      const scanCode = await cmdScan(["--json", dir], (s) => scanLines.push(s));
      expect(scanCode).toBe(0);
      expect((JSON.parse(scanLines.join("\n")) as { schema: string }).schema).toBe(PORTFOLIO_SCHEMA);
      const hardenCode = await cmdHarden(["--dry-run", "--no-write", "--json", "--dir", dir], (s) => hardenLines.push(s));
      expect(hardenCode).toBe(0);
      expect((JSON.parse(hardenLines.join("\n")) as { schema: string }).schema).toBe(HARDEN_PROPOSAL_SCHEMA);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses [compliance] allowed_regions when an endpoint is remote and undeclared", async () => {
    const dir = mkTemp("gnomon-harden-remote-");
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/app.ts"), "export function remoteCall() { return 1; }\n");
      await initSurface({ dir });
      const cfgPath = join(dir, ".gnomon/config.toml");
      writeFileSync(
        cfgPath,
        `${readFileSync(cfgPath, "utf-8")}\n[endpoints.cloud]\nkind = "openai"\nurl = "https://api.example.com/v1/chat/completions"\n`
      );
      const rolesPath = join(dir, ".gnomon/roles.toml");
      writeFileSync(
        rolesPath,
        `${readFileSync(rolesPath, "utf-8")}\n[roles.cloud]\nendpoint = "cloud"\nmodel = "gpt-test"\ntools = ["read"]\n`
      );
      const prop = planHardening(dir, { os: "linux", noWrite: true });
      expect(prop.dataflow_clean).toBe(false);
      const polEdit = prop.edits.find((e) => e.file === ".gnomon/policy.toml");
      expect(polEdit?.content ?? "").not.toContain("allowed_regions");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
