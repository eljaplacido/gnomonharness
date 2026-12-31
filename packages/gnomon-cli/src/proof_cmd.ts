/**
 * gnomon-cli: `gnomon proof` — one-command offline Executive Proof Scorecard.
 *
 * Aggregates surface integrity, mandate status, declarative PII data classes,
 * audit chain presence, and sandbox/policy posture into a single self-contained
 * HTML, Markdown, or JSON scorecard (zero API calls, zero third-party deps).
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import {
  listMandates,
  loadConfig,
  recomputeManifest,
  resolveAudit,
  resolveDataClasses,
  resolveExec,
  GUARD_HARNESSES,
} from "gnomon-core";

export interface ProofScorecard {
  schema: "gnomon.proof/1";
  generated_at: string;
  project_dir: string;
  surface_hash: string | null;
  exec_sandbox: string;
  audit_enabled: boolean;
  audit_trails: number;
  guard_hosts_supported: number;
  mandates_total: number;
  mandates_active: number;
  mandates_revoked: number;
  data_classes_redaction: boolean;
  data_classes_columns: string[];
  data_classes_patterns: number;
  verdict: "PASS" | "WARN";
  notes: string[];
}

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildProofScorecard(dir: string, now = new Date()): ProofScorecard {
  const gdir = join(dir, ".gnomon");
  const hasSurface = existsSync(gdir);
  const manifest = hasSurface ? recomputeManifest(gdir) : null;
  const notes: string[] = [];

  let execSandbox = "unconfigured";
  let auditEnabled = false;
  let dcRedaction = false;
  let dcColumns: string[] = [];
  let dcPatterns = 0;

  if (hasSurface) {
    try {
      const cfg = loadConfig(dir);
      const ex = resolveExec(cfg, "implement");
      execSandbox = ex.mode;
      auditEnabled = resolveAudit(cfg).enabled;
      const dc = resolveDataClasses(cfg.policy);
      dcRedaction = dc.redact_before_model;
      dcColumns = dc.pii_columns;
      dcPatterns = dc.pii_patterns.length;
    } catch (err) {
      notes.push(`surface load error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    notes.push("no .gnomon/ directory present (run gnomon init)");
  }

  const auditDir = join(dir, ".gnomon-audit");
  const auditTrails = existsSync(auditDir)
    ? readdirSync(auditDir).filter((f) => f.endsWith(".jsonl")).length
    : 0;

  const { mandates, revokedIds } = listMandates(dir);
  const nowMs = now.getTime();
  const mandatesActive = mandates.filter((m) => !revokedIds.has(m.id) && Date.parse(m.expires_at) > nowMs).length;
  const mandatesRevoked = mandates.filter((m) => revokedIds.has(m.id)).length;

  if (!auditEnabled) notes.push("audit trail is disabled");
  if (!dcRedaction) notes.push("declarative [data_classes].redact_before_model is off (opt-in)");

  const verdict: "PASS" | "WARN" = hasSurface && auditEnabled ? "PASS" : "WARN";
  return {
    schema: "gnomon.proof/1",
    generated_at: now.toISOString(),
    project_dir: dir,
    surface_hash: manifest?.surface_hash ?? null,
    exec_sandbox: execSandbox,
    audit_enabled: auditEnabled,
    audit_trails: auditTrails,
    guard_hosts_supported: GUARD_HARNESSES.filter((h) => h !== "generic").length,
    mandates_total: mandates.length,
    mandates_active: mandatesActive,
    mandates_revoked: mandatesRevoked,
    data_classes_redaction: dcRedaction,
    data_classes_columns: dcColumns,
    data_classes_patterns: dcPatterns,
    verdict,
    notes,
  };
}

export function renderProofMarkdown(s: ProofScorecard): string {
  const lines = [
    `# Gnomon Executive Proof Scorecard — ${s.verdict}`,
    "",
    `- **Generated:** ${s.generated_at}`,
    `- **Project:** \`${s.project_dir}\``,
    `- **Surface SHA-256:** \`${s.surface_hash ?? "none"}\``,
    "",
    "| Control | Status |",
    "|---|---|",
    `| Execution sandbox | \`${s.exec_sandbox}\` |`,
    `| Audit trail | ${s.audit_enabled ? "enabled" : "disabled"} (${s.audit_trails} trail(s)) |`,
    `| Cross-harness guard hosts supported | ${s.guard_hosts_supported} |`,
    `| Signed mandates | ${s.mandates_active} active / ${s.mandates_revoked} revoked / ${s.mandates_total} total |`,
    `| T0 PII redaction (\`[data_classes]\`) | ${s.data_classes_redaction ? `enabled (${s.data_classes_columns.length} cols, ${s.data_classes_patterns} patterns)` : "off (opt-in)"} |`,
  ];
  if (s.notes.length > 0) {
    lines.push("", "## Notes", ...s.notes.map((n) => `- ${n}`));
  }
  return `${lines.join("\n")}\n`;
}

export function renderProofHtml(s: ProofScorecard): string {
  const badge = s.verdict === "PASS" ? "#2D6A4F" : "#A83B0B";
  const rows: Array<[string, string]> = [
    ["Surface SHA-256", s.surface_hash ?? "none"],
    ["Execution sandbox", s.exec_sandbox],
    ["Audit trail", `${s.audit_enabled ? "enabled" : "disabled"} (${s.audit_trails} trail(s))`],
    ["Guard hosts supported", String(s.guard_hosts_supported)],
    ["Signed mandates", `${s.mandates_active} active / ${s.mandates_revoked} revoked / ${s.mandates_total} total`],
    ["T0 PII redaction", s.data_classes_redaction ? `enabled (${s.data_classes_columns.length} cols, ${s.data_classes_patterns} patterns)` : "off (opt-in)"],
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Gnomon Executive Proof Scorecard</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #FAFAF6; color: #171717; max-width: 760px; margin: 2rem auto; padding: 0 1.25rem; }
  .badge { display: inline-block; padding: 0.2rem 0.65rem; border-radius: 3px; background: ${badge}; color: #fff; font-weight: 600; font-size: 0.82rem; }
  table { width: 100%; border-collapse: collapse; margin-top: 1.25rem; }
  th, td { text-align: left; padding: 0.6rem 0.75rem; border-bottom: 1px solid #D8D3C8; font-size: 0.92rem; }
  th { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: #5C5C58; }
  code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.84rem; background: #EBE7DE; padding: 0.1rem 0.3rem; }
  .meta { color: #5C5C58; font-size: 0.85rem; }
</style>
</head>
<body>
  <p class="meta">gnomon.proof/1 &middot; ${escHtml(s.generated_at)}</p>
  <h1>Gnomon Executive Proof Scorecard <span class="badge">${escHtml(s.verdict)}</span></h1>
  <p class="meta">Project: <code>${escHtml(s.project_dir)}</code></p>
  <table>
    <thead><tr><th>Control</th><th>Measured State</th></tr></thead>
    <tbody>
      ${rows.map(([k, v]) => `<tr><td>${escHtml(k)}</td><td><code>${escHtml(v)}</code></td></tr>`).join("\n      ")}
    </tbody>
  </table>
  ${s.notes.length ? `<h2>Notes</h2><ul>${s.notes.map((n) => `<li>${escHtml(n)}</li>`).join("")}</ul>` : ""}
</body>
</html>
`;
}

export function proofHelp(): string {
  return [
    "Usage: gnomon proof [--dir <path>] [--out <file>] [--format json|md|html] [--json]",
    "",
    "Generate a one-page offline Executive Proof Scorecard summarizing surface",
    "hash, sandbox mode, audit trail, guard host coverage, signed mandates,",
    "and declarative [data_classes] PII redaction. Zero API calls.",
  ].join("\n");
}

export async function cmdProof(argv: string[], cwd = process.cwd()): Promise<number> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") {
      console.log(proofHelp());
      return 0;
    }
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[k] = next;
        i++;
      } else flags[k] = "true";
    }
  }
  const dir = resolve(flags.dir ?? cwd);
  const scorecard = buildProofScorecard(dir);
  const outPath = flags.out ? resolve(flags.out) : undefined;
  const inferred = outPath && extname(outPath).toLowerCase() === ".html" ? "html" : outPath && extname(outPath).toLowerCase() === ".md" ? "md" : undefined;
  const format = flags.json === "true" ? "json" : (flags.format ?? inferred ?? "md");
  const body =
    format === "json"
      ? `${JSON.stringify(scorecard, null, 2)}\n`
      : format === "html"
        ? renderProofHtml(scorecard)
        : renderProofMarkdown(scorecard);

  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, body, "utf8");
    console.log(flags.json === "true" ? JSON.stringify({ ok: true, out: outPath, verdict: scorecard.verdict }) : `Wrote ${format} proof scorecard to ${outPath} (${scorecard.verdict})`);
  } else {
    process.stdout.write(body);
  }
  return scorecard.verdict === "PASS" ? 0 : 1;
}
