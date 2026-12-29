/**
 * gnomon-cli: `gnomon scan` (`gnomon.portfolio/1`) and `gnomon harden` (`gnomon.harden_proposal/1`).
 *
 * Shared, zero-dependency, metadata-only portfolio & IDE scanner + proposal-driven
 * remediation. Reads local project roots and IDE config directories strictly
 * read-only by default; never embeds source code, prompts, diffs, or secrets in
 * `gnomon.portfolio/1`.
 *
 * Commercial Gnomodian (separate repository) may ingest `gnomon.portfolio/1`
 * snapshots without any code coupling between MIT open-core and commercial code.
 */

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  auditSurface,
  harnessBuild,
  loadConfig,
  recomputeManifest,
  resolveApprovalGate,
  resolveAudit,
  resolveExec,
  resolveReadonlyBash,
  verifyTrail,
  workdirStateDir,
  type GnomonConfig,
} from "gnomon-core";
import { buildDataflowReport } from "./dataflow.js";
import { detectUncommittedSurfaceDrift } from "./doctor.js";
import { detectCoexistingHooks, guardStatus, type CoexistingHook } from "./guard.js";
import { osSafeSmokeTrial } from "./init_trial.js";

export const PORTFOLIO_SCHEMA = "gnomon.portfolio/1";
export const HARDEN_PROPOSAL_SCHEMA = "gnomon.harden_proposal/1";
export const PORTFOLIO_EXIT = { clean: 0, findings: 1, couldNotRun: 10 } as const;

export const PROJECT_CLASSIFICATIONS = ["active_code", "dormant_code", "non_code"] as const;
export type ProjectClassification = (typeof PROJECT_CLASSIFICATIONS)[number];

export const RUBRIC_CAPS = {
  V: 20, // Verify & Surface
  C: 20, // Containment
  G: 20, // Governance & Guards
  A: 15, // Audit & Attestation
  L: 15, // Learning & Trials
  F: 10, // Fleet & Compliance
} as const;

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "target",
  "dist",
  "build",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".cache",
  ".gnomon",
  ".gnomon-audit",
  ".gnomon-sessions",
  ".gnomon-out",
  ".gnomon-jobs",
  ".gnomon-loops",
  ".gnomon-shadow",
  ".gnomon-skills",
  ".gnomon-trials",
  ".gnomon-inbox",
  ".gnomon-proposals",
]);

const CODE_EXT_RE = /\.(?:[cm]?[jt]s|[jt]sx|py|rs|go|rb|java|kt|cs|cpp|cc|c|h|hpp|swift|php|scala|ex|exs|zig|lua|sh|sql|toml|yaml|yml)$/i;
const ACTIVE_DAYS = 90;

export interface RubricBreakdown {
  V: number;
  C: number;
  G: number;
  A: number;
  L: number;
  F: number;
  total: number;
}

export interface PortfolioSuggestion {
  id: string;
  severity: "high" | "medium" | "low";
  title: string;
  command: string;
  safe_auto_propose: boolean;
}

export interface ProjectPortfolioEntry {
  id: string;
  name: string;
  path: string;
  classification: ProjectClassification;
  last_commit_days: number | null;
  surface_mode: "internal" | "external" | "none";
  surface_hash: string | null;
  surface_valid: boolean;
  uncommitted_surface_drift: boolean;
  dirty_surface_files: string[];
  sandbox_exec: string | null;
  sandbox_reads: string | null;
  governance_levels: Record<string, string>;
  audit_enabled: boolean;
  audit_record: string | null;
  attest_declared: boolean;
  anchor_declared: boolean;
  readonly_bash: string | null;
  allowed_regions: string[] | null;
  has_verify: boolean;
  has_trial: boolean;
  trial_os_safe: boolean;
  trails_total: number;
  trails_unsealed: number;
  unsealed_stems: string[];
  hooks_installed: string[];
  coexisting_hooks: Array<{ host: string; event: string; command: string; order: CoexistingHook["order"] }>;
  rubric: RubricBreakdown;
  suggestions: PortfolioSuggestion[];
}

export interface IdeConfigEntry {
  ide: string;
  config_dir: string;
  detected: boolean;
  hook_file: string | null;
  hook_installed: boolean;
  coexisting_hooks: CoexistingHook[];
}

export interface PortfolioSummary {
  total: number;
  active_code: number;
  dormant_code: number;
  non_code: number;
  governed: number;
  median_score: number;
  uncommitted_drift_count: number;
  unsealed_trails_total: number;
}

export interface PortfolioReport {
  schema: typeof PORTFOLIO_SCHEMA;
  host: string;
  os: NodeJS.Platform;
  arch: string;
  gnomon_version: string;
  scanned_at: string;
  roots: string[];
  summary: PortfolioSummary;
  projects: ProjectPortfolioEntry[];
  ide_configs: IdeConfigEntry[];
}

export interface HardenEdit {
  file: string; // relative to project root
  action: "update" | "create" | "manual";
  summary: string;
  preview: string;
  content?: string;
}

export interface HardenProposal {
  schema: typeof HARDEN_PROPOSAL_SCHEMA;
  dir: string;
  os: NodeJS.Platform;
  dry_run: boolean;
  external: boolean;
  before_score: number;
  projected_score: number;
  dataflow_clean: boolean;
  dataflow_note: string;
  edits: HardenEdit[];
  notes: string[];
  proposal_file?: string;
  applied?: boolean;
  after_score?: number;
  validation_error?: string;
}

function lastCommitDays(dir: string): number | null {
  if (!existsSync(join(dir, ".git"))) return null;
  try {
    const r = spawnSync("git", ["-C", dir, "log", "-1", "--format=%ct"], {
      encoding: "utf-8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (r.status !== 0 || !r.stdout.trim()) return null;
    const epochSec = Number(r.stdout.trim());
    if (!Number.isFinite(epochSec) || epochSec <= 0) return null;
    return Math.max(0, Math.floor((Date.now() / 1000 - epochSec) / 86400));
  } catch {
    return null;
  }
}

function hasSourceFiles(dir: string, depth = 0): boolean {
  if (depth > 2) return false;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    if (e.isFile()) {
      if (CODE_EXT_RE.test(e.name)) return true;
      if (/^(?:package\.json|Cargo\.toml|pyproject\.toml|go\.mod|Makefile|CMakeLists\.txt|Gemfile)$/i.test(e.name)) {
        return true;
      }
    } else if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < 2) {
      if (hasSourceFiles(join(dir, e.name), depth + 1)) return true;
    }
  }
  return false;
}

function classifyProject(dir: string): { classification: ProjectClassification; lastCommitDays: number | null } {
  const days = lastCommitDays(dir);
  const hasCode = hasSourceFiles(dir);
  if (!hasCode && days === null) {
    return { classification: "non_code", lastCommitDays: null };
  }
  if (!hasCode) {
    return { classification: "non_code", lastCommitDays: days };
  }
  if (days !== null && days > ACTIVE_DAYS) {
    return { classification: "dormant_code", lastCommitDays: days };
  }
  return { classification: "active_code", lastCommitDays: days };
}

function discoverProjectDirs(roots: string[], maxDepth = 2): string[] {
  const found = new Set<string>();
  const walk = (dir: string, depth: number) => {
    if (!existsSync(dir)) return;
    let st;
    try {
      st = statSync(dir);
    } catch {
      return;
    }
    if (!st.isDirectory()) return;
    const abs = resolve(dir);
    const isGit = existsSync(join(abs, ".git"));
    const isGnomon = existsSync(join(abs, ".gnomon"));
    const extGnomon = existsSync(join(workdirStateDir(abs), ".gnomon"));
    if (isGit || isGnomon || extGnomon) {
      found.add(abs);
      if (depth > 0) return; // Don't recurse inside sub-repos unless it's a root workspace container
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || SKIP_DIRS.has(e.name)) continue;
      if (e.name.startsWith(".") && e.name !== ".gnomon") continue;
      walk(join(abs, e.name), depth + 1);
    }
  };
  for (const r of roots) {
    walk(r, 0);
  }
  return [...found].sort();
}

function parseGovernanceLevels(config: GnomonConfig): Record<string, string> {
  const gov = (config.policy as unknown as { governance?: Record<string, unknown> } | undefined)?.governance;
  if (!gov || typeof gov !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(gov)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function checkTrials(gnomonDir: string): { hasTrial: boolean; osSafe: boolean } {
  const trialsDir = join(gnomonDir, "trials");
  if (!existsSync(trialsDir)) return { hasTrial: false, osSafe: false };
  let files: string[];
  try {
    files = readdirSync(trialsDir).filter((f) => f.endsWith(".toml"));
  } catch {
    return { hasTrial: false, osSafe: false };
  }
  if (files.length === 0) return { hasTrial: false, osSafe: false };
  let anyOsSafe = false;
  for (const f of files) {
    try {
      const text = readFileSync(join(trialsDir, f), "utf-8");
      if (!/\.env\.canary/.test(text)) anyOsSafe = true;
    } catch {
      /* ignore */
    }
  }
  return { hasTrial: true, osSafe: anyOsSafe };
}

function scanIdeConfigs(homeDir: string): IdeConfigEntry[] {
  const specs: Array<{ ide: string; relDir: string; hookRel?: string }> = [
    { ide: "claude-code", relDir: ".claude", hookRel: "settings.json" },
    { ide: "cursor", relDir: ".cursor", hookRel: "hooks.json" },
    { ide: "codex", relDir: ".codex", hookRel: "hooks.json" },
    { ide: "opencode", relDir: join(".config", "opencode") },
    { ide: "qwen-code", relDir: ".qwen", hookRel: "settings.json" },
    { ide: "copilot", relDir: ".copilot" },
    { ide: "antigravity", relDir: join(".gemini", "antigravity-cli") },
  ];
  return specs.map((s) => {
    const configDir = join(homeDir, s.relDir);
    const detected = existsSync(configDir);
    const hookFile = detected && s.hookRel && existsSync(join(configDir, s.hookRel)) ? join(configDir, s.hookRel) : null;
    const coexisting = hookFile ? detectCoexistingHooks(hookFile) : [];
    let hookInstalled = false;
    if (hookFile) {
      try {
        hookInstalled = /\bgnomon\s+guard\b/.test(readFileSync(hookFile, "utf-8"));
      } catch {
        hookInstalled = false;
      }
    }
    return {
      ide: s.ide,
      config_dir: configDir,
      detected,
      hook_file: hookFile,
      hook_installed: hookInstalled,
      coexisting_hooks: coexisting,
    };
  });
}

function computeRubric(p: {
  surfaceMode: "internal" | "external" | "none";
  surfaceValid: boolean;
  hasVerify: boolean;
  uncommittedDrift: boolean;
  sandboxExec: string | null;
  sandboxReads: string | null;
  governanceLevels: Record<string, string>;
  hooksInstalled: string[];
  auditEnabled: boolean;
  trailsUnsealed: number;
  attestDeclared: boolean;
  anchorDeclared: boolean;
  hasTrial: boolean;
  trialOsSafe: boolean;
  readonlyBash: string | null;
  allowedRegions: string[] | null;
}): RubricBreakdown {
  // V: Verify & Surface (0-20)
  let V = 0;
  if (p.surfaceMode !== "none" && p.surfaceValid) V += 10;
  if (p.hasVerify) V += 6;
  if (p.surfaceMode !== "none" && !p.uncommittedDrift) V += 4;

  // C: Containment (0-20)
  let C = 0;
  if (p.sandboxExec === "docker") C += 14;
  else if (p.sandboxExec === "os") C += 12;
  else if (p.surfaceMode !== "none") C += 4;
  if (p.sandboxReads === "scoped") C += 6;

  // G: Governance & Guards (0-20)
  let G = 0;
  const levels = Object.values(p.governanceLevels);
  const strongLevels = levels.filter((v) => v === "prevent" || v === "enforce").length;
  if (strongLevels >= 3) G += 12;
  else if (strongLevels >= 1) G += 7;
  else if (levels.length > 0) G += 3;
  if (p.hooksInstalled.length > 0) G += 8;

  // A: Audit & Attestation (0-15)
  let A = 0;
  if (p.auditEnabled) A += 7;
  if (p.auditEnabled && p.trailsUnsealed === 0) A += 3;
  if (p.attestDeclared || p.anchorDeclared) A += 5;

  // L: Learning & Trials (0-15)
  let L = 0;
  if (p.hasTrial) L += 9;
  if (p.hasTrial && (p.sandboxExec !== "os" || p.trialOsSafe)) L += 6;

  // F: Fleet & Compliance (0-10)
  let F = 0;
  if (p.readonlyBash === "allow") F += 5;
  if (p.allowedRegions && p.allowedRegions.length > 0) F += 5;

  const total = Math.min(100, V + C + G + A + L + F);
  return { V, C, G, A, L, F, total };
}

function buildSuggestions(entry: Omit<ProjectPortfolioEntry, "suggestions">, osName: NodeJS.Platform): PortfolioSuggestion[] {
  if (entry.classification === "non_code") return [];
  const out: PortfolioSuggestion[] = [];
  if (entry.surface_mode === "none") {
    out.push({
      id: "init_surface",
      severity: "high",
      title: "Initialize a Gnomon surface (use --external for zero diff in repo)",
      command: `gnomon init --dir "${entry.path}"`,
      safe_auto_propose: false,
    });
    return out;
  }
  if (entry.uncommitted_surface_drift) {
    out.push({
      id: "commit_surface",
      severity: "high",
      title: `Commit ${entry.dirty_surface_files.length} uncommitted .gnomon/ file(s) to prevent drift/reverts`,
      command: `git -C "${entry.path}" add .gnomon && git -C "${entry.path}" commit -m "chore(gnomon): commit surface"`,
      safe_auto_propose: false,
    });
  }
  if (entry.trails_unsealed > 0) {
    const stem = entry.unsealed_stems[0] ?? "<trail>";
    out.push({
      id: "seal_unsealed_trails",
      severity: "high",
      title: `Explicitly seal ${entry.trails_unsealed} unsealed audit trail(s) so audit export can succeed`,
      command: `gnomon audit seal --dir "${entry.path}" --trail "${stem}" --reason "Recovered crashed/abandoned run"`,
      safe_auto_propose: false,
    });
  }
  if (entry.sandbox_exec !== "os" && entry.sandbox_exec !== "docker") {
    out.push({
      id: "enable_containment",
      severity: "medium",
      title:
        osName === "win32"
          ? 'Windows has no OS sandbox: configure exec = "docker" or run under WSL2'
          : 'Enable exec = "os" and reads = "scoped" containment in .gnomon/policy.toml',
      command: `gnomon harden --dir "${entry.path}"`,
      safe_auto_propose: osName !== "win32",
    });
  } else if (entry.sandbox_reads !== "scoped") {
    out.push({
      id: "scope_reads",
      severity: "medium",
      title: 'Set reads = "scoped" under [sandbox] in .gnomon/policy.toml',
      command: `gnomon harden --dir "${entry.path}"`,
      safe_auto_propose: true,
    });
  }
  if (entry.readonly_bash !== "allow") {
    out.push({
      id: "readonly_bash_allow",
      severity: "medium",
      title: 'Set readonly_bash = "allow" under [approval] to cut safe-command friction',
      command: `gnomon harden --dir "${entry.path}"`,
      safe_auto_propose: true,
    });
  }
  if (!entry.allowed_regions || entry.allowed_regions.length === 0) {
    out.push({
      id: "residency_policy",
      severity: "low",
      title: "Review dataflow and declare [compliance] allowed_regions when all endpoints are local/EU",
      command: `gnomon harden --dir "${entry.path}"`,
      safe_auto_propose: true,
    });
  }
  if (!entry.has_trial || (entry.sandbox_exec === "os" && !entry.trial_os_safe)) {
    out.push({
      id: "os_safe_trial",
      severity: "low",
      title: 'Add an exec = "os"-safe smoke trial (.gnomon/trials/smoke.toml) with no planted secret',
      command: `gnomon harden --dir "${entry.path}"`,
      safe_auto_propose: true,
    });
  }
  if (entry.hooks_installed.length === 0) {
    out.push({
      id: "install_guard",
      severity: "medium",
      title: "Install at least one IDE guard hook (claude-code, cursor, opencode, codex)",
      command: `gnomon guard install claude-code --write --dir "${entry.path}"`,
      safe_auto_propose: false,
    });
  }
  return out;
}

function scanSingleProject(dir: string, osName: NodeJS.Platform): ProjectPortfolioEntry {
  const { classification, lastCommitDays: days } = classifyProject(dir);
  const internalGnomon = join(dir, ".gnomon");
  const externalGnomon = join(workdirStateDir(dir), ".gnomon");
  const surfaceMode: "internal" | "external" | "none" = existsSync(internalGnomon)
    ? "internal"
    : existsSync(externalGnomon)
      ? "external"
      : "none";
  const gnomonDir = surfaceMode === "internal" ? internalGnomon : surfaceMode === "external" ? externalGnomon : null;

  let surfaceHash: string | null = null;
  let surfaceValid = false;
  let sandboxExec: string | null = null;
  let sandboxReads: string | null = null;
  let governanceLevels: Record<string, string> = {};
  let auditEnabled = false;
  let auditRecord: string | null = null;
  let attestDeclared = false;
  let anchorDeclared = false;
  let readonlyBash: string | null = null;
  let allowedRegions: string[] | null = null;
  let hasVerify = false;
  let hasTrial = false;
  let trialOsSafe = false;
  let trailsTotal = 0;
  let trailsUnsealed = 0;
  const unsealedStems: string[] = [];

  if (gnomonDir) {
    try {
      surfaceHash = recomputeManifest(gnomonDir).surface_hash;
    } catch {
      surfaceHash = null;
    }
    try {
      const cfg = loadConfig(dir);
      const problems = auditSurface(cfg);
      surfaceValid = problems.filter((x) => x.fatal).length === 0;
      sandboxExec = resolveExec(cfg).mode;
      const sb = (cfg.policy as unknown as { sandbox?: { reads?: unknown } } | undefined)?.sandbox;
      sandboxReads = typeof sb?.reads === "string" ? sb.reads : null;
      governanceLevels = parseGovernanceLevels(cfg);
      const aud = resolveAudit(cfg);
      auditEnabled = aud.enabled;
      auditRecord = aud.record;
      attestDeclared = Boolean(aud.attest?.enabled);
      anchorDeclared = Boolean(aud.anchor?.declared);
      readonlyBash = resolveApprovalGate(cfg) === "on_write" ? (resolveReadonlyBash(cfg) ?? null) : (resolveReadonlyBash(cfg) ?? null);
      const comp = (cfg.policy as unknown as { compliance?: { allowed_regions?: unknown } } | undefined)?.compliance;
      allowedRegions = Array.isArray(comp?.allowed_regions) ? comp.allowed_regions.map(String) : null;
      const verify = (cfg.policy as unknown as { verify?: { command?: unknown } } | undefined)?.verify;
      hasVerify = typeof verify?.command === "string" && verify.command.trim().length > 0;
      const tr = checkTrials(gnomonDir);
      hasTrial = tr.hasTrial;
      trialOsSafe = tr.osSafe;

      if (existsSync(aud.dir)) {
        const files = readdirSync(aud.dir).filter((f) => f.endsWith(".jsonl")).sort();
        trailsTotal = files.length;
        for (const f of files) {
          const v = verifyTrail(join(aud.dir, f));
          if (!v.sealed) {
            trailsUnsealed++;
            unsealedStems.push(f.slice(0, -".jsonl".length));
          }
        }
      }
    } catch {
      surfaceValid = false;
    }
  }

  const dirtyFiles = surfaceMode === "internal" ? detectUncommittedSurfaceDrift(dir) : [];
  const hooksInstalled: string[] = [];
  const coexistingHooks: ProjectPortfolioEntry["coexisting_hooks"] = [];
  if (surfaceMode !== "none") {
    try {
      const gs = guardStatus(dir);
      for (const h of gs.hosts) {
        if (h.state === "ok" || h.state === "outdated") hooksInstalled.push(h.host);
        if (h.coexisting_hooks) {
          for (const ch of h.coexisting_hooks) {
            coexistingHooks.push({ host: h.host, event: ch.event, command: ch.command, order: ch.order });
          }
        }
      }
    } catch {
      /* read-only best effort */
    }
  }

  const rubric = computeRubric({
    surfaceMode,
    surfaceValid,
    hasVerify,
    uncommittedDrift: dirtyFiles.length > 0,
    sandboxExec,
    sandboxReads,
    governanceLevels,
    hooksInstalled,
    auditEnabled,
    trailsUnsealed,
    attestDeclared,
    anchorDeclared,
    hasTrial,
    trialOsSafe,
    readonlyBash,
    allowedRegions,
  });

  const base: Omit<ProjectPortfolioEntry, "suggestions"> = {
    id: basename(dir).toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "project",
    name: basename(dir),
    path: dir,
    classification,
    last_commit_days: days,
    surface_mode: surfaceMode,
    surface_hash: surfaceHash,
    surface_valid: surfaceValid,
    uncommitted_surface_drift: dirtyFiles.length > 0,
    dirty_surface_files: dirtyFiles,
    sandbox_exec: sandboxExec,
    sandbox_reads: sandboxReads,
    governance_levels: governanceLevels,
    audit_enabled: auditEnabled,
    audit_record: auditRecord,
    attest_declared: attestDeclared,
    anchor_declared: anchorDeclared,
    readonly_bash: readonlyBash,
    allowed_regions: allowedRegions,
    has_verify: hasVerify,
    has_trial: hasTrial,
    trial_os_safe: trialOsSafe,
    trails_total: trailsTotal,
    trails_unsealed: trailsUnsealed,
    unsealed_stems: unsealedStems,
    hooks_installed: hooksInstalled,
    coexisting_hooks: coexistingHooks,
    rubric,
  };

  return { ...base, suggestions: buildSuggestions(base, osName) };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

/** Read-only portfolio & IDE scan emitting `gnomon.portfolio/1`. */
export function scanPortfolio(
  roots: string[],
  opts: { maxDepth?: number; homeDir?: string; os?: NodeJS.Platform } = {}
): PortfolioReport {
  const resolvedRoots = (roots.length > 0 ? roots : [process.cwd()]).map((r) => resolve(r));
  const osName = opts.os ?? process.platform;
  const home = opts.homeDir ?? homedir();
  const dirs = discoverProjectDirs(resolvedRoots, opts.maxDepth ?? 2);
  const projects = dirs.map((d) => scanSingleProject(d, osName));
  const codeProjects = projects.filter((p) => p.classification !== "non_code");
  const summary: PortfolioSummary = {
    total: projects.length,
    active_code: projects.filter((p) => p.classification === "active_code").length,
    dormant_code: projects.filter((p) => p.classification === "dormant_code").length,
    non_code: projects.filter((p) => p.classification === "non_code").length,
    governed: projects.filter((p) => p.surface_mode !== "none").length,
    median_score: median(codeProjects.map((p) => p.rubric.total)),
    uncommitted_drift_count: projects.filter((p) => p.uncommitted_surface_drift).length,
    unsealed_trails_total: projects.reduce((acc, p) => acc + p.trails_unsealed, 0),
  };
  return {
    schema: PORTFOLIO_SCHEMA,
    host: hostname(),
    os: osName,
    arch: process.arch,
    gnomon_version: harnessBuild(),
    scanned_at: new Date().toISOString(),
    roots: resolvedRoots,
    summary,
    projects,
    ide_configs: scanIdeConfigs(home),
  };
}

export function formatPortfolio(report: PortfolioReport): string[] {
  const lines: string[] = [];
  lines.push(`gnomon scan (${report.schema}) — host ${report.host} (${report.os}/${report.arch})`);
  lines.push(
    `  projects: ${report.summary.total} (active: ${report.summary.active_code}, dormant: ${report.summary.dormant_code}, non-code: ${report.summary.non_code})`
  );
  lines.push(
    `  governed: ${report.summary.governed}/${report.summary.active_code + report.summary.dormant_code}  median score: ${report.summary.median_score}/100  drift: ${report.summary.uncommitted_drift_count}  unsealed trails: ${report.summary.unsealed_trails_total}`
  );
  if (report.projects.length > 0) {
    lines.push("");
    for (const p of report.projects) {
      const tag = p.classification === "non_code" ? "N/A" : `${String(p.rubric.total).padStart(3)}/100`;
      const drift = p.uncommitted_surface_drift ? " [UNCOMMITTED DRIFT]" : "";
      const unsealed = p.trails_unsealed > 0 ? ` [${p.trails_unsealed} UNSEALED]` : "";
      const r = p.rubric;
      const dims = p.classification === "non_code" ? "" : ` V${r.V} C${r.C} G${r.G} A${r.A} L${r.L} F${r.F}`;
      lines.push(`  ${tag}  ${p.name.padEnd(28)} ${p.classification.padEnd(13)} ${p.surface_mode.padEnd(8)}${dims}${drift}${unsealed}`);
    }
  }
  const detectedIdes = report.ide_configs.filter((i) => i.detected);
  if (detectedIdes.length > 0) {
    lines.push("");
    lines.push("IDE configs:");
    for (const i of detectedIdes) {
      const co = i.coexisting_hooks.length ? `, ${i.coexisting_hooks.length} coexisting hook(s)` : "";
      lines.push(`  ${i.ide.padEnd(14)} hook=${i.hook_installed ? "installed" : "none"}${co}`);
    }
  }
  return lines;
}

/** Update or append a single key inside a `[section]` of a TOML subset file. */
function upsertTomlKey(text: string, section: string, key: string, valueLiteral: string): { next: string; changed: boolean } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const headerRe = new RegExp(`^\\s*\\[${section.replace(/\./g, "\\.")}\\]\\s*$`);
  const keyRe = new RegExp(`^\\s*${key}\\s*=`);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (headerRe.test(t)) {
      start = i;
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j]!.trim().startsWith("[")) {
          end = j;
          break;
        }
      }
      break;
    }
  }
  if (start === -1) {
    const suffix = text.endsWith("\n") ? "" : "\n";
    return {
      next: `${text}${suffix}\n[${section}]\n${key} = ${valueLiteral}\n`,
      changed: true,
    };
  }
  for (let i = start + 1; i < end; i++) {
    if (keyRe.test(lines[i]!)) {
      const current = lines[i]!.trim();
      const target = `${key} = ${valueLiteral}`;
      if (current === target) return { next: text, changed: false };
      lines[i] = target;
      return { next: lines.join("\n"), changed: true };
    }
  }
  lines.splice(start + 1, 0, `${key} = ${valueLiteral}`);
  return { next: lines.join("\n"), changed: true };
}

function checkDataflowClean(dir: string): { clean: boolean; note: string } {
  try {
    const df = buildDataflowReport(dir);
    const remoteUndeclared = df.destinations.filter(
      (d) => d.locality === "remote" && d.region_source === "undeclared"
    );
    if (remoteUndeclared.length > 0) {
      const hosts = remoteUndeclared.map((d) => d.host ?? d.name).slice(0, 4).join(", ");
      return {
        clean: false,
        note: `skipped [compliance] allowed_regions: ${remoteUndeclared.length} remote endpoint(s) lack declared region (${hosts})`,
      };
    }
    return { clean: true, note: "dataflow clean: all destinations are local or region-declared" };
  } catch (err) {
    return { clean: false, note: `dataflow check unavailable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Generate an inert, reviewable hardening proposal for a project directory.
 * Writes `.gnomon-proposals/harden-<stamp>/proposal.json` (unless `noWrite: true`).
 * Never modifies `.gnomon/`.
 */
export function planHardening(
  projectDir: string,
  opts: { os?: NodeJS.Platform; external?: boolean; region?: string; noWrite?: boolean } = {}
): HardenProposal {
  const dir = resolve(projectDir);
  const osName = opts.os ?? process.platform;
  const region = (opts.region ?? "eu").trim().toLowerCase() || "eu";
  const entry = scanSingleProject(dir, osName);
  const edits: HardenEdit[] = [];
  const notes: string[] = [];

  if (entry.surface_mode === "none") {
    edits.push({
      file: ".gnomon/",
      action: "manual",
      summary: opts.external
        ? "Initialize zero-diff external shadow surface"
        : "Initialize project Gnomon surface",
      preview: opts.external ? `gnomon init --external --dir "${dir}"` : `gnomon init --dir "${dir}"`,
    });
    const proposal: HardenProposal = {
      schema: HARDEN_PROPOSAL_SCHEMA,
      dir,
      os: osName,
      dry_run: true,
      external: Boolean(opts.external),
      before_score: 0,
      projected_score: 45,
      dataflow_clean: false,
      dataflow_note: "no surface initialized yet",
      edits,
      notes: ["Run the suggested gnomon init command first, then re-run gnomon harden."],
    };
    return proposal;
  }

  const gnomonDir = entry.surface_mode === "internal" ? join(dir, ".gnomon") : join(workdirStateDir(dir), ".gnomon");
  const policyPath = join(gnomonDir, "policy.toml");
  const origPolicy = existsSync(policyPath) ? readFileSync(policyPath, "utf-8") : "";
  let nextPolicy = origPolicy;
  const policyChanges: string[] = [];

  if (opts.external && entry.surface_mode === "internal") {
    notes.push("Project already uses an internal .gnomon/ surface; --external applies only to uninitialized shadow repos.");
  }

  let projectedExec = entry.sandbox_exec;
  let projectedReads = entry.sandbox_reads;
  if (osName === "win32") {
    if (entry.sandbox_exec !== "docker") {
      notes.push('Windows has no native OS sandbox: use exec = "docker" or run gnomon inside WSL2.');
      edits.push({
        file: ".gnomon/policy.toml",
        action: "manual",
        summary: 'Windows containment guidance: configure exec = "docker" or WSL2',
        preview: '[sandbox]\nexec = "docker"\nreads = "scoped"',
      });
    }
  } else {
    if (entry.sandbox_exec !== "os" && entry.sandbox_exec !== "docker") {
      const u = upsertTomlKey(nextPolicy, "sandbox", "exec", '"os"');
      nextPolicy = u.next;
      if (u.changed) policyChanges.push('+ [sandbox] exec = "os"');
      projectedExec = "os";
    }
    if (entry.sandbox_reads !== "scoped") {
      const u = upsertTomlKey(nextPolicy, "sandbox", "reads", '"scoped"');
      nextPolicy = u.next;
      if (u.changed) policyChanges.push('+ [sandbox] reads = "scoped"');
      projectedReads = "scoped";
    }
  }

  let projectedReadonlyBash = entry.readonly_bash;
  if (entry.readonly_bash !== "allow") {
    const u = upsertTomlKey(nextPolicy, "approval", "readonly_bash", '"allow"');
    nextPolicy = u.next;
    if (u.changed) policyChanges.push('+ [approval] readonly_bash = "allow"');
    projectedReadonlyBash = "allow";
  }

  const df = checkDataflowClean(dir);
  let projectedRegions = entry.allowed_regions;
  if ((!entry.allowed_regions || entry.allowed_regions.length === 0) && df.clean) {
    const u = upsertTomlKey(nextPolicy, "compliance", "allowed_regions", `["${region}"]`);
    nextPolicy = u.next;
    if (u.changed) policyChanges.push(`+ [compliance] allowed_regions = ["${region}"]`);
    projectedRegions = [region];
  } else if (!df.clean) {
    notes.push(df.note);
  }

  if (policyChanges.length > 0) {
    edits.push({
      file: ".gnomon/policy.toml",
      action: "update",
      summary: policyChanges.join("; "),
      preview: policyChanges.join("\n"),
      content: nextPolicy,
    });
  }

  let projectedHasTrial = entry.has_trial;
  let projectedTrialOsSafe = entry.trial_os_safe;
  const smokePath = join(gnomonDir, "trials", "smoke.toml");
  if (!existsSync(smokePath) && (!entry.has_trial || (projectedExec === "os" && !entry.trial_os_safe))) {
    const smoke = osSafeSmokeTrial(dir);
    edits.push({
      file: ".gnomon/trials/smoke.toml",
      action: "create",
      summary: 'Create exec = "os"-safe smoke trial (no planted secret)',
      preview: smoke.text.split("\n").slice(0, 10).join("\n"),
      content: smoke.text,
    });
    projectedHasTrial = true;
    projectedTrialOsSafe = true;
  }

  const projected = computeRubric({
    surfaceMode: entry.surface_mode,
    surfaceValid: entry.surface_valid,
    hasVerify: entry.has_verify,
    uncommittedDrift: entry.uncommitted_surface_drift,
    sandboxExec: projectedExec,
    sandboxReads: projectedReads,
    governanceLevels: entry.governance_levels,
    hooksInstalled: entry.hooks_installed,
    auditEnabled: entry.audit_enabled,
    trailsUnsealed: entry.trails_unsealed,
    attestDeclared: entry.attest_declared,
    anchorDeclared: entry.anchor_declared,
    hasTrial: projectedHasTrial,
    trialOsSafe: projectedTrialOsSafe,
    readonlyBash: projectedReadonlyBash,
    allowedRegions: projectedRegions,
  });

  const proposal: HardenProposal = {
    schema: HARDEN_PROPOSAL_SCHEMA,
    dir,
    os: osName,
    dry_run: true,
    external: Boolean(opts.external),
    before_score: entry.rubric.total,
    projected_score: projected.total,
    dataflow_clean: df.clean,
    dataflow_note: df.note,
    edits,
    notes,
  };

  if (!opts.noWrite && edits.some((e) => e.action === "update" || e.action === "create")) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const propDir = join(dir, ".gnomon-proposals", `harden-${stamp}`);
    mkdirSync(propDir, { recursive: true });
    const propFile = join(propDir, "proposal.json");
    writeFileSync(
      propFile,
      `${JSON.stringify({ ...proposal, edits: edits.map(({ content: _c, ...rest }) => rest) }, null, 2)}\n`,
      "utf-8"
    );
    proposal.proposal_file = propFile;
  }

  return proposal;
}

/**
 * Apply the hardening proposal edits to `.gnomon/`, validate with `loadConfig`
 * + `auditSurface`, and roll back cleanly if validation fails.
 */
export function applyHardening(
  projectDir: string,
  opts: { os?: NodeJS.Platform; external?: boolean; region?: string } = {}
): HardenProposal {
  const dir = resolve(projectDir);
  const proposal = planHardening(dir, { ...opts, noWrite: true });
  const writable = proposal.edits.filter((e) => (e.action === "update" || e.action === "create") && typeof e.content === "string");
  if (writable.length === 0) {
    return { ...proposal, dry_run: false, applied: false, after_score: proposal.before_score };
  }
  const internalGnomon = join(dir, ".gnomon");
  const gnomonDir = existsSync(internalGnomon) ? internalGnomon : join(workdirStateDir(dir), ".gnomon");
  const backups: Array<{ abs: string; existed: boolean; backup?: Buffer }> = [];

  try {
    for (const e of writable) {
      const relFromGnomon = e.file.replace(/^\.gnomon\//, "");
      const abs = join(gnomonDir, relFromGnomon);
      const existed = existsSync(abs);
      backups.push({ abs, existed, ...(existed ? { backup: readFileSync(abs) } : {}) });
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, e.content!, "utf-8");
    }
    const cfg = loadConfig(dir);
    const fatal = auditSurface(cfg).filter((p) => p.fatal);
    if (fatal.length > 0) {
      throw new Error(`validation failed: ${fatal.map((f) => `${f.where}: ${f.problem}`).join("; ")}`);
    }
    const afterEntry = scanSingleProject(dir, opts.os ?? process.platform);
    return { ...proposal, dry_run: false, applied: true, after_score: afterEntry.rubric.total };
  } catch (err) {
    for (const b of backups) {
      if (b.existed && b.backup) writeFileSync(b.abs, b.backup);
      else if (!b.existed && existsSync(b.abs)) rmSync(b.abs, { force: true });
    }
    return {
      ...proposal,
      dry_run: false,
      applied: false,
      after_score: proposal.before_score,
      validation_error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatHarden(p: HardenProposal): string[] {
  const lines: string[] = [];
  const mode = p.dry_run ? "dry-run proposal" : p.applied ? "applied" : "unchanged";
  lines.push(`gnomon harden (${mode}) — ${p.dir}`);
  lines.push(`  score: ${p.before_score}/100 -> ${p.after_score ?? p.projected_score}/100  dataflow: ${p.dataflow_clean ? "clean" : "guarded"}`);
  if (p.validation_error) lines.push(`  ERROR (rolled back): ${p.validation_error}`);
  if (p.edits.length === 0) {
    lines.push("  No hardening changes needed.");
  } else {
    for (const e of p.edits) {
      lines.push(`  [${e.action}] ${e.file}: ${e.summary}`);
    }
  }
  for (const n of p.notes) lines.push(`  note: ${n}`);
  if (p.proposal_file) lines.push(`  proposal written: ${p.proposal_file} (re-run with --apply to apply)`);
  return lines;
}

// Keep unused imports avoided — copyFileSync isn't needed.
void copyFileSync;
