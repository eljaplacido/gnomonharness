/**
 * gnomon-cli: `gnomon vault <check|sync|canvas>` — 100% Obsidian-native
 * Second Brain tooling over plain Git Markdown (zero third-party deps).
 *
 * Never touches `.obsidian/`. Never reads or writes hidden machine state.
 * Never exports raw secrets or prompt bodies into wiki notes.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { loadConfig, recomputeManifest } from "gnomon-core";

export interface VaultFrontmatter {
  raw: Record<string, string>;
  tags: string[];
  hasFrontmatter: boolean;
}

export interface VaultCheckReport {
  schema: "gnomon.vault.check/1";
  dir: string;
  notes: number;
  broken_links: Array<{ file: string; target: string }>;
  missing_frontmatter: Array<{ file: string; missing: string[] }>;
  stale_notes: Array<{ file: string; updated: string; age_days: number }>;
  secret_hits: Array<{ file: string; kind: string }>;
  ok: boolean;
}

const SECRET_PATTERNS: ReadonlyArray<{ kind: string; re: RegExp }> = [
  { kind: "openai_key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { kind: "github_token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { kind: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: "private_key", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { kind: "generic_api_key", re: /\bgz_live_[A-Za-z0-9]{16,}\b/ },
];

const WIKILINK_RE = /!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function parseFrontmatter(content: string): VaultFrontmatter {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!m) return { raw: {}, tags: [], hasFrontmatter: false };
  const raw: Record<string, string> = {};
  const tags: string[] = [];
  let inTags = false;
  for (const line of m[1]!.split(/\r?\n/)) {
    if (/^\s*-\s+(.+)$/.test(line) && inTags) {
      tags.push(line.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, ""));
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) {
      inTags = false;
      continue;
    }
    const key = kv[1]!.toLowerCase();
    const val = kv[2]!.trim();
    raw[key] = val.replace(/^["']|["']$/g, "");
    inTags = key === "tags" && val === "";
    if (key === "tags" && val.startsWith("[") && val.endsWith("]")) {
      for (const item of val.slice(1, -1).split(",")) {
        const clean = item.trim().replace(/^["']|["']$/g, "");
        if (clean) tags.push(clean);
      }
    }
  }
  return { raw, tags, hasFrontmatter: true };
}

export function extractWikilinks(content: string): string[] {
  const stripped = content.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
  const out: string[] = [];
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(stripped)) !== null) {
    const target = m[1]!.trim();
    if (target) out.push(target);
  }
  return out;
}

function collectMarkdown(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === ".obsidian" || entry === ".git" || entry === "node_modules") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectMarkdown(full, out);
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

export function checkVault(dir: string, nowMs = Date.now(), staleDays = 180): VaultCheckReport {
  const root = resolve(dir);
  const wikiDir = join(root, "wiki");
  const allMd = collectMarkdown(root);
  const wikiMd = existsSync(wikiDir) ? collectMarkdown(wikiDir) : [];

  const indexByName = new Set<string>();
  const indexByRel = new Set<string>();
  for (const f of allMd) {
    const rel = relative(root, f).replace(/\\/g, "/");
    const relNoExt = rel.replace(/\.md$/i, "");
    indexByRel.add(rel.toLowerCase());
    indexByRel.add(relNoExt.toLowerCase());
    indexByName.add(basename(f, ".md").toLowerCase());
    indexByName.add(basename(f).toLowerCase());
  }

  const broken_links: VaultCheckReport["broken_links"] = [];
  const missing_frontmatter: VaultCheckReport["missing_frontmatter"] = [];
  const stale_notes: VaultCheckReport["stale_notes"] = [];
  const secret_hits: VaultCheckReport["secret_hits"] = [];

  for (const f of wikiMd) {
    const rel = relative(root, f).replace(/\\/g, "/");
    const content = readFileSync(f, "utf-8");
    const fm = parseFrontmatter(content);
    const missing: string[] = [];
    if (!fm.raw.title) missing.push("title");
    if (!fm.raw.updated) missing.push("updated");
    if (!fm.raw.status) missing.push("status");
    if (missing.length > 0) missing_frontmatter.push({ file: rel, missing });

    if (fm.raw.updated && /^\d{4}-\d{2}-\d{2}$/.test(fm.raw.updated)) {
      const ts = Date.parse(`${fm.raw.updated}T00:00:00Z`);
      if (Number.isFinite(ts)) {
        const age = Math.floor((nowMs - ts) / 86_400_000);
        if (age > staleDays) stale_notes.push({ file: rel, updated: fm.raw.updated, age_days: age });
      }
    }

    for (const target of extractWikilinks(content)) {
      const norm = target.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
      const base = basename(target).replace(/\.md$/i, "").toLowerCase();
      const resolved =
        indexByRel.has(norm) ||
        indexByRel.has(`wiki/${norm}`) ||
        indexByName.has(base) ||
        existsSync(join(root, target)) ||
        existsSync(join(wikiDir, target));
      if (!resolved) broken_links.push({ file: rel, target });
    }

    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(content)) secret_hits.push({ file: rel, kind: pat.kind });
    }
  }

  return {
    schema: "gnomon.vault.check/1",
    dir: root,
    notes: wikiMd.length,
    broken_links,
    missing_frontmatter,
    stale_notes,
    secret_hits,
    ok: broken_links.length === 0 && secret_hits.length === 0,
  };
}

function redactSecrets(text: string): string {
  let out = text;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(new RegExp(pat.re.source, "g"), `[REDACTED:${pat.kind}]`);
  }
  return out;
}

export function buildVaultCanvas(dir: string): { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } {
  const root = resolve(dir);
  const nodes: Array<Record<string, unknown>> = [];
  const edges: Array<Record<string, unknown>> = [];
  nodes.push({ id: "gnomon-surface", type: "text", x: 0, y: 0, width: 280, height: 110, color: "4", text: "## .gnomon/\nContent-hashed policy, roles & tools" });
  nodes.push({ id: "role-synthesizer", type: "text", x: -340, y: 180, width: 260, height: 100, color: "5", text: "### synthesizer\nReads inbox/wiki\nWrites wiki/ only (no bash/net)" });
  nodes.push({ id: "role-worker", type: "text", x: 0, y: 180, width: 260, height: 100, color: "3", text: "### worker\nExecutes jobs/*/wip/\nCloud-polish -> Local-run" });
  nodes.push({ id: "role-archivist", type: "text", x: 340, y: 180, width: 260, height: 100, color: "2", text: "### archivist\nChecks links/frontmatter\nPromotes wip -> done -> archive" });
  edges.push({ id: "e-syn", fromNode: "gnomon-surface", fromSide: "bottom", toNode: "role-synthesizer", toSide: "top" });
  edges.push({ id: "e-wrk", fromNode: "gnomon-surface", fromSide: "bottom", toNode: "role-worker", toSide: "top" });
  edges.push({ id: "e-arc", fromNode: "gnomon-surface", fromSide: "bottom", toNode: "role-archivist", toSide: "top" });

  if (existsSync(join(root, "wiki", "index.md"))) {
    nodes.push({ id: "wiki-index", type: "file", file: "wiki/index.md", x: -340, y: 360, width: 260, height: 90 });
    edges.push({ id: "e-wiki", fromNode: "role-synthesizer", fromSide: "bottom", toNode: "wiki-index", toSide: "top" });
  }
  const jobsDir = join(root, "jobs");
  if (existsSync(jobsDir)) {
    const jobs = readdirSync(jobsDir).filter((n) => statSync(join(jobsDir, n)).isDirectory()).sort().slice(0, 6);
    jobs.forEach((job, i) => {
      const id = `job-${job}`;
      nodes.push({ id, type: "text", x: 0 + i * 240, y: 360, width: 210, height: 90, text: `### jobs/${job}\nPlain Markdown folder` });
      edges.push({ id: `e-${id}`, fromNode: "role-worker", fromSide: "bottom", toNode: id, toSide: "top" });
    });
  }
  return { nodes, edges };
}

export function syncVault(dir: string, outDir?: string): { out: string; files_written: string[]; surface_hash: string | null } {
  const root = resolve(dir);
  const target = resolve(outDir ?? root);
  const wikiDir = join(target, "wiki");
  const memOutDir = join(wikiDir, "memory");
  const sessOutDir = join(wikiDir, "sessions");
  mkdirSync(memOutDir, { recursive: true });
  mkdirSync(sessOutDir, { recursive: true });

  const today = new Date().toISOString().slice(0, 10);
  const gdir = join(root, ".gnomon");
  const surfaceHash = existsSync(gdir) ? recomputeManifest(gdir).surface_hash : null;
  let roles: string[] = [];
  try {
    if (existsSync(gdir)) roles = Object.keys(loadConfig(root).roles?.roles ?? {}).sort();
  } catch {
    roles = [];
  }

  const files_written: string[] = [];
  const memLinks: string[] = [];
  const memSrc = join(root, ".gnomon", "memory");
  if (existsSync(memSrc)) {
    for (const f of readdirSync(memSrc).filter((n) => n.endsWith(".md")).sort()) {
      const body = redactSecrets(readFileSync(join(memSrc, f), "utf-8"));
      const slug = basename(f, ".md");
      const outFile = join(memOutDir, f);
      const fm = [
        "---",
        `title: ${JSON.stringify(slug)}`,
        `updated: ${today}`,
        'status: evergreen',
        `gnomon_surface: ${JSON.stringify(surfaceHash ?? "none")}`,
        "tags: [gnomon/memory, workspace]",
        "---",
        "",
      ].join("\n");
      writeFileSync(outFile, body.startsWith("---") ? body : `${fm}${body}\n`, "utf-8");
      files_written.push(relative(target, outFile).replace(/\\/g, "/"));
      memLinks.push(`- [[memory/${slug}|${slug}]]`);
    }
  }

  const sessLinks: string[] = [];
  const auditDir = join(root, ".gnomon-audit");
  if (existsSync(auditDir)) {
    for (const f of readdirSync(auditDir).filter((n) => n.endsWith(".jsonl")).sort().slice(-25)) {
      const lines = readFileSync(join(auditDir, f), "utf-8").split(/\r?\n/).filter((l) => l.trim());
      const slug = basename(f, ".jsonl");
      let outcome = "result";
      for (const l of lines) {
        try {
          const ev = JSON.parse(l) as { bucket?: string; kind?: string };
          if (ev.bucket === "apparatus_failure") outcome = "apparatus_failure";
          else if (ev.bucket === "refusal" && outcome !== "apparatus_failure") outcome = "refusal";
        } catch {
          // skip unreadable line
        }
      }
      const callout = outcome === "result" ? "success" : outcome === "refusal" ? "warning" : "failure";
      const note = [
        "---",
        `title: ${JSON.stringify(`Session ${slug}`)}`,
        `updated: ${today}`,
        'status: evergreen',
        `gnomon_trail: ${JSON.stringify(slug)}`,
        `gnomon_surface: ${JSON.stringify(surfaceHash ?? "none")}`,
        `outcome_bucket: ${outcome}`,
        "tags: [gnomon/session]",
        "---",
        "",
        `> [!${callout}] Outcome: \`${outcome}\` (${lines.length} chained record(s))`,
        "",
        `- Back to [[Gnomon-MOC]]`,
        "",
      ].join("\n");
      const outFile = join(sessOutDir, `${slug}.md`);
      writeFileSync(outFile, note, "utf-8");
      files_written.push(relative(target, outFile).replace(/\\/g, "/"));
      sessLinks.push(`- [[sessions/${slug}|${slug}]] (\`${outcome}\`)`);
    }
  }

  const mocPath = join(wikiDir, "Gnomon-MOC.md");
  const moc = [
    "---",
    'title: "Gnomon MOC"',
    `updated: ${today}`,
    'status: evergreen',
    `gnomon_surface: ${JSON.stringify(surfaceHash ?? "none")}`,
    "tags: [gnomon/moc, workspace]",
    "---",
    "",
    `> [!info] Content-hashed surface \`${(surfaceHash ?? "none").slice(0, 12)}\` · Roles: ${roles.join(", ") || "none"}`,
    "",
    "## Memory",
    ...(memLinks.length ? memLinks : ["- *(no governed memory notes yet)*"]),
    "",
    "## Recent Audit Trails",
    ...(sessLinks.length ? sessLinks : ["- *(no audit trails yet)*"]),
    "",
    "## Map",
    "- [[Workspace-Map.canvas]]",
    "",
  ].join("\n");
  writeFileSync(mocPath, moc, "utf-8");
  files_written.push(relative(target, mocPath).replace(/\\/g, "/"));

  const canvasPath = join(wikiDir, "Workspace-Map.canvas");
  writeFileSync(canvasPath, JSON.stringify(buildVaultCanvas(target), null, 2) + "\n", "utf-8");
  files_written.push(relative(target, canvasPath).replace(/\\/g, "/"));

  return { out: target, files_written, surface_hash: surfaceHash };
}

export function vaultHelp(): string {
  return [
    "gnomon vault check [--dir <path>] [--json]",
    "gnomon vault sync [--dir <path>] [--out <vault-dir>] [--json]",
    "gnomon vault canvas [--dir <path>] [--out <file.canvas>]",
    "",
    "  Obsidian-native Second Brain tooling over plain Git Markdown (no .obsidian/ edits,",
    "  zero third-party deps, zero leaked secrets).",
  ].join("\n");
}

export function cmdVault(argv: string[], cwd = process.cwd()): number {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(vaultHelp());
    return 0;
  }
  const rest = argv.slice(1);
  const flag = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  const asJson = rest.includes("--json");
  const dir = resolve(cwd, flag("--dir") ?? ".");

  switch (sub) {
    case "check": {
      const rep = checkVault(dir);
      if (asJson) console.log(JSON.stringify(rep, null, 2));
      else {
        console.log(`Vault check: ${rep.notes} note(s), ${rep.broken_links.length} broken link(s), ${rep.missing_frontmatter.length} incomplete frontmatter, ${rep.stale_notes.length} stale, ${rep.secret_hits.length} secret hit(s).`);
        for (const b of rep.broken_links) console.log(`  broken link: ${b.file} -> [[${b.target}]]`);
        for (const s of rep.secret_hits) console.log(`  SECRET HIT: ${s.file} (${s.kind})`);
      }
      return rep.ok ? 0 : 2;
    }
    case "sync": {
      const outDir = flag("--out") ? resolve(cwd, flag("--out")!) : undefined;
      const res = syncVault(dir, outDir);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Vault synced (${res.files_written.length} file(s)) to ${res.out}`);
      return 0;
    }
    case "canvas": {
      const canvas = buildVaultCanvas(dir);
      const outPath = resolve(cwd, flag("--out") ?? join(dir, "wiki", "Workspace-Map.canvas"));
      mkdirSync(resolve(outPath, ".."), { recursive: true });
      writeFileSync(outPath, JSON.stringify(canvas, null, 2) + "\n", "utf-8");
      console.log(`Wrote JSON Canvas v1.0 (${canvas.nodes.length} nodes, ${canvas.edges.length} edges) to ${outPath}`);
      return 0;
    }
    default:
      console.error(`gnomon vault: unknown subcommand "${sub}" (expected: check, sync, canvas)`);
      return 1;
  }
}
