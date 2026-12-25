/**
 * Skill-vs-CLI drift checker (adapted from Blood Pattern 5 / sdd-skill-drift).
 *
 * Introspects the live `gnomon --help` (plus `chaos --help`, `guard --help`,
 * `dashboard --help`) with `GNOMON_LAUNCH=tsx` and checks `.gnomon/skills/*.md`
 * (or explicitly supplied Markdown docs) for:
 *   1. TOML `+++ ... +++` frontmatter (`name`, `description`, `match` non-empty)
 *   2. `[[wikilinks]]` resolving inside `.gnomon/skills/`
 *   3. Relative Markdown links `[label](target)` resolving on disk
 *   4. `gnomon <cmd> [subcmd] [--flags...]` invocations matching live `CliSurface`
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface CliSurface {
  prog: string;
  globalFlags: Set<string>;
  globalValueFlags: Set<string>;
  commands: Map<string, Set<string>>;
  aliases: Map<string, string>;
  subcommands: Map<string, Map<string, Set<string>>>;
  positionalTailCommands: Set<string>;
}

export type SkillDriftKind =
  | "missing_file"
  | "missing_frontmatter"
  | "unclosed_frontmatter"
  | "yaml_frontmatter"
  | "missing_frontmatter_key"
  | "broken_wikilink"
  | "broken_link"
  | "unknown_command"
  | "unknown_subcommand"
  | "unknown_flag";

export interface SkillDriftFinding {
  file: string;
  line: number;
  kind: SkillDriftKind;
  message: string;
}

export interface SkillDriftReport {
  ok: boolean;
  surface: {
    prog: string;
    globalFlags: string[];
    commands: string[];
    subcommands: Record<string, string[]>;
  };
  checkedFiles: string[];
  findings: SkillDriftFinding[];
}

const LONG_FLAG_RE = /(?<![A-Za-z0-9-])(--[a-z][a-z0-9-]*)/g;
const VALUE_FLAG_RE =
  /(?<![A-Za-z0-9-])(--[a-z][a-z0-9-]*)(?:=|\s+)(?:<[^>]+>|[A-Z][A-Z0-9_-]*)/g;
const IDENT_RE = /^[a-z][a-z0-9-]*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const SHELL_FENCE_LANGS = new Set([
  "",
  "sh",
  "bash",
  "zsh",
  "shell",
  "console",
  "text",
  "powershell",
  "ps1",
]);

function defaultGnomonEntry(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../gnomon.js");
}

function runHelpCommand(
  gnomonBinArgs: string[],
  helpArgs: string[],
  cwd?: string
): string {
  const proc = spawnSync(process.execPath, [...gnomonBinArgs, ...helpArgs], {
    encoding: "utf-8",
    timeout: 60_000,
    cwd,
    env: {
      ...process.env,
      GNOMON_LAUNCH: "tsx",
      NO_COLOR: "1",
    },
  });
  const combined = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`;
  if (proc.error) {
    throw new Error(
      `Failed to spawn gnomon help (${helpArgs.join(" ")}): ${proc.error.message}`
    );
  }
  if (proc.status !== 0 && !/usage:|commands:/i.test(combined)) {
    throw new Error(
      `gnomon help failed (${proc.status}) for [${helpArgs.join(" ")}]:\n${combined.trim()}`
    );
  }
  return combined;
}

function extractFlags(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(LONG_FLAG_RE)) {
    out.add(m[1]!);
  }
  return out;
}

function extractValueFlags(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(VALUE_FLAG_RE)) {
    out.add(m[1]!);
  }
  return out;
}

/** Extract top-level `[...]` groups with balanced bracket tracking. */
function extractBracketGroups(line: string): string[] {
  const groups: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "[") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === "]") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          groups.push(line.slice(start, i));
          start = -1;
        }
      }
    }
  }
  return groups;
}

/** Split by top-level `|` outside nested `[...]` and `<...>`. */
function splitTopLevelPipes(text: string): string[] {
  const parts: string[] = [];
  let bracketDepth = 0;
  let angleDepth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "[") bracketDepth++;
    else if (ch === "]" && bracketDepth > 0) bracketDepth--;
    else if (ch === "<") angleDepth++;
    else if (ch === ">" && angleDepth > 0) angleDepth--;
    else if (ch === "|" && bracketDepth === 0 && angleDepth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function ensureCommand(surface: CliSurface, cmd: string): Set<string> {
  let flags = surface.commands.get(cmd);
  if (!flags) {
    flags = new Set(surface.globalFlags);
    surface.commands.set(cmd, flags);
  }
  return flags;
}

function ensureSubcommand(
  surface: CliSurface,
  cmd: string,
  subcmd: string
): Set<string> {
  ensureCommand(surface, cmd);
  let subMap = surface.subcommands.get(cmd);
  if (!subMap) {
    subMap = new Map();
    surface.subcommands.set(cmd, subMap);
  }
  let subFlags = subMap.get(subcmd);
  if (!subFlags) {
    subFlags = new Set(surface.globalFlags);
    subMap.set(subcmd, subFlags);
  }
  return subFlags;
}

function parseTopLevelHeaderLine(
  line: string,
  surface: CliSurface
): { cmd: string; subcommands: string[] } | null {
  const m = /^ {2}([a-z][a-z0-9-]*)(?:\s+(.*))?$/.exec(line);
  if (!m) return null;
  const cmd = m[1]!;
  const rest = (m[2] ?? "").trim();
  const cmdFlags = ensureCommand(surface, cmd);
  for (const f of extractFlags(rest)) cmdFlags.add(f);

  const discoveredSubs: string[] = [];
  if (rest.startsWith("[")) {
    const groups = extractBracketGroups(rest);
    const first = groups[0];
    if (first) {
      const branches = splitTopLevelPipes(first);
      // Only treat as subcommand list if first branch starts with a subcommand identifier (not `--flag` or `<...>`)
      if (branches.length > 0 && IDENT_RE.test(branches[0]!.split(/\s+/)[0] ?? "")) {
        for (const branch of branches) {
          const head = branch.split(/\s+/)[0] ?? "";
          if (IDENT_RE.test(head)) {
            discoveredSubs.push(head);
            const subFlags = ensureSubcommand(surface, cmd, head);
            for (const f of extractFlags(branch)) {
              subFlags.add(f);
              cmdFlags.add(f);
            }
          }
        }
      }
    }
  } else if (rest) {
    const second = rest.split(/\s+/)[0] ?? "";
    if (IDENT_RE.test(second)) {
      discoveredSubs.push(second);
      const subFlags = ensureSubcommand(surface, cmd, second);
      for (const f of extractFlags(rest)) {
        subFlags.add(f);
        cmdFlags.add(f);
      }
    }
  }

  if (cmd === "session" && /<command>/.test(rest)) {
    surface.positionalTailCommands.add(cmd);
  }

  return { cmd, subcommands: discoveredSubs };
}

function parseDedicatedCommandHelp(
  cmd: string,
  helpOut: string,
  surface: CliSurface
): void {
  const cmdFlags = ensureCommand(surface, cmd);
  for (const f of extractFlags(helpOut)) {
    cmdFlags.add(f);
  }
  const usageRe = new RegExp(`^\\s*(?:Usage:\\s*)?gnomon\\s+${cmd}\\s+(.+)$`, "gm");
  for (const m of helpOut.matchAll(usageRe)) {
    const rest = m[1]!.trim();
    const firstTok = rest.split(/\s+/)[0] ?? "";
    if (IDENT_RE.test(firstTok)) {
      const subFlags = ensureSubcommand(surface, cmd, firstTok);
      for (const f of cmdFlags) subFlags.add(f);
    }
  }
  const subMap = surface.subcommands.get(cmd);
  if (subMap) {
    for (const subFlags of subMap.values()) {
      for (const f of cmdFlags) subFlags.add(f);
    }
  }
}

export function introspectGnomonCli(
  gnomonBinArgs?: string[],
  opts: { cwd?: string } = {}
): CliSurface {
  const binArgs =
    gnomonBinArgs && gnomonBinArgs.length > 0
      ? gnomonBinArgs
      : [defaultGnomonEntry()];

  const rootHelp = runHelpCommand(binArgs, ["--help"], opts.cwd);

  const globalFlags = new Set<string>([
    "--help",
    "-h",
    "--version",
    "-v",
    "-V",
  ]);
  const globalValueFlags = new Set<string>();

  const crossIdx = rootHelp.indexOf("Flags that apply across commands:");
  if (crossIdx >= 0) {
    const tail = rootHelp.slice(crossIdx);
    const endIdx = tail.search(/\n(?:One-shot mode:|Environment:)/);
    const crossBlock = endIdx >= 0 ? tail.slice(0, endIdx) : tail;
    for (const f of extractFlags(crossBlock)) globalFlags.add(f);
    for (const vf of extractValueFlags(crossBlock)) globalValueFlags.add(vf);
  }

  const surface: CliSurface = {
    prog: "gnomon",
    globalFlags,
    globalValueFlags,
    commands: new Map(),
    aliases: new Map(),
    subcommands: new Map(),
    positionalTailCommands: new Set(),
  };

  const lines = rootHelp.split(/\r?\n/);
  const commandsStart = lines.findIndex((l) => l.trim() === "Commands:");
  const commandsLines: string[] = [];
  if (commandsStart >= 0) {
    for (let i = commandsStart + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (/^\S/.test(line)) break;
      commandsLines.push(line);
    }
  }

  // Group into command blocks anchored at 2-space command headers
  let activeCmd: string | null = null;
  let activeSubs: string[] = [];
  let activeBodyLines: string[] = [];

  const flushActiveBlock = () => {
    if (!activeCmd) return;
    const body = activeBodyLines.join("\n");
    const cmdFlags = ensureCommand(surface, activeCmd);
    for (const f of extractFlags(body)) cmdFlags.add(f);

    // Capture alias declarations in body: "Alias for `prompt`" or "Alias: ui."
    const aliasFor = /Alias for `([a-z][a-z0-9-]*)`/.exec(body);
    if (aliasFor) {
      surface.aliases.set(activeCmd, aliasFor[1]!);
    }
    const aliasColon = /\bAlias:\s+([a-z][a-z0-9-]*)\b/.exec(body);
    if (aliasColon) {
      ensureCommand(surface, aliasColon[1]!);
      surface.aliases.set(aliasColon[1]!, activeCmd);
    }

    // Merge command flags into any subcommands declared on this block
    const subMap = surface.subcommands.get(activeCmd);
    if (subMap) {
      for (const sub of activeSubs) {
        const sf = subMap.get(sub);
        if (sf) {
          for (const f of cmdFlags) sf.add(f);
        }
      }
      for (const sf of subMap.values()) {
        for (const f of cmdFlags) sf.add(f);
      }
    }
    activeBodyLines = [];
    activeSubs = [];
  };

  for (const line of commandsLines) {
    if (/^ {2}[a-z]/.test(line)) {
      const parsed = parseTopLevelHeaderLine(line, surface);
      if (parsed) {
        if (activeCmd !== null && activeCmd !== parsed.cmd) {
          flushActiveBlock();
        }
        activeCmd = parsed.cmd;
        activeSubs.push(...parsed.subcommands);
        continue;
      }
    }
    if (activeCmd !== null) {
      activeBodyLines.push(line);
    }
  }
  flushActiveBlock();

  // Introspect dedicated command --help handlers
  for (const dedicated of ["chaos", "guard", "dashboard"] as const) {
    const out = runHelpCommand(binArgs, [dedicated, "--help"], opts.cwd);
    parseDedicatedCommandHelp(dedicated, out, surface);
  }

  // Propagate flags & subcommands to aliases (e.g. `run` -> `prompt`, `ui` -> `dashboard`)
  for (const [alias, target] of surface.aliases.entries()) {
    const targetFlags = surface.commands.get(target);
    if (targetFlags) {
      const aliasFlags = ensureCommand(surface, alias);
      for (const f of targetFlags) aliasFlags.add(f);
    }
    const targetSubs = surface.subcommands.get(target);
    if (targetSubs) {
      for (const [sub, sf] of targetSubs.entries()) {
        const aliasSubFlags = ensureSubcommand(surface, alias, sub);
        for (const f of sf) aliasSubFlags.add(f);
      }
    }
  }

  return surface;
}

function parseTomlStringValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return null;
}

export function checkSkillFrontmatter(relFile: string, text: string): SkillDriftFinding[] {
  const lines = text.split(/\r?\n/);
  if (lines.length === 0 || lines[0]!.trim() !== "+++") {
    if (lines[0]?.trim() === "---") {
      return [
        {
          file: relFile,
          line: 1,
          kind: "yaml_frontmatter",
          message: "skill uses YAML --- frontmatter; gnomon skills require TOML +++ frontmatter",
        },
      ];
    }
    return [
      {
        file: relFile,
        line: 1,
        kind: "missing_frontmatter",
        message: "skill file must start with TOML +++ frontmatter",
      },
    ];
  }

  let endIdx = -1;
  for (let i = 1; i < Math.min(lines.length, 100); i++) {
    if (lines[i]!.trim() === "+++") {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) {
    return [
      {
        file: relFile,
        line: 1,
        kind: "unclosed_frontmatter",
        message: "skill TOML +++ frontmatter is unclosed",
      },
    ];
  }

  const kv = new Map<string, string>();
  for (let i = 1; i < endIdx; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = parseTomlStringValue(line.slice(eq + 1));
    if (val !== null) {
      kv.set(key, val);
    }
  }

  const findings: SkillDriftFinding[] = [];
  for (const required of ["name", "description", "match"] as const) {
    const val = kv.get(required);
    if (!val || !val.trim()) {
      findings.push({
        file: relFile,
        line: 1,
        kind: "missing_frontmatter_key",
        message: `skill TOML frontmatter missing non-empty "${required}"`,
      });
    }
  }
  return findings;
}

function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, "");
}

export function checkSkillLinks(
  root: string,
  docPath: string,
  relFile: string,
  text: string
): SkillDriftFinding[] {
  const findings: SkillDriftFinding[] = [];
  const skillsDir = join(root, ".gnomon", "skills");
  const lines = text.split(/\r?\n/);
  let inFence: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const lineno = i + 1;
    const line = lines[i]!;
    const fm = FENCE_RE.exec(line);
    if (fm) {
      const ch = fm[1]![0]!;
      inFence = inFence === ch ? null : inFence === null ? ch : inFence;
      continue;
    }
    if (inFence !== null) continue;

    const prose = stripInlineCode(line);

    // [[wikilinks]] -> .gnomon/skills/<target>.md
    for (const m of prose.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g)) {
      const rawTarget = m[1]!.trim();
      if (!rawTarget) continue;
      const targetName = rawTarget.endsWith(".md") ? rawTarget : `${rawTarget}.md`;
      const resolved = join(skillsDir, targetName);
      if (!existsSync(resolved)) {
        findings.push({
          file: relFile,
          line: lineno,
          kind: "broken_wikilink",
          message: `wikilink [[${rawTarget}]] target does not exist at .gnomon/skills/${targetName}`,
        });
      }
    }

    // Relative markdown links [label](target)
    for (const m of prose.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const raw = m[1]!.trim().split(/\s+/)[0] ?? "";
      if (
        !raw ||
        raw.startsWith("#") ||
        raw.startsWith("http://") ||
        raw.startsWith("https://") ||
        raw.startsWith("mailto:") ||
        raw.startsWith("file://")
      ) {
        continue;
      }
      const pathPart = raw.split("#", 1)[0] ?? "";
      if (!pathPart) continue;
      const resolved = resolve(dirname(docPath), pathPart);
      if (!existsSync(resolved)) {
        findings.push({
          file: relFile,
          line: lineno,
          kind: "broken_link",
          message: `relative link target does not exist: ${pathPart}`,
        });
      }
    }
  }

  return findings;
}

interface CommandCandidate {
  line: number;
  text: string;
}

function extractCommandCandidates(text: string): CommandCandidate[] {
  const candidates: CommandCandidate[] = [];
  const lines = text.split(/\r?\n/);

  let inFence: string | null = null;
  let fenceLang = "";
  let paragraphLines: { line: number; text: string }[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.map((p) => p.text).join("\n");
    const lineStarts: number[] = [];
    let pos = 0;
    for (const p of paragraphLines) {
      lineStarts.push(pos);
      pos += p.text.length + 1;
    }

    const lineForOffset = (offset: number): number => {
      let idx = 0;
      for (let i = 0; i < lineStarts.length; i++) {
        if (lineStarts[i]! <= offset) idx = i;
        else break;
      }
      return paragraphLines[idx]!.line;
    };

    for (const m of joined.matchAll(/`([^`]+)`/g)) {
      const inner = m[1]!.replace(/\s*\n\s*/g, " ").trim();
      if (inner.includes("gnomon")) {
        candidates.push({
          line: lineForOffset(m.index ?? 0),
          text: inner,
        });
      }
    }
    paragraphLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const lineno = i + 1;
    const line = lines[i]!;
    const fm = FENCE_RE.exec(line);
    if (fm) {
      flushParagraph();
      const ch = fm[1]![0]!;
      const lang = fm[2]!.trim().toLowerCase().split(/\s+/)[0] ?? "";
      if (inFence === ch) {
        inFence = null;
        fenceLang = "";
      } else if (inFence === null) {
        inFence = ch;
        fenceLang = lang;
      }
      continue;
    }

    if (inFence !== null) {
      if (!SHELL_FENCE_LANGS.has(fenceLang)) continue;
      let combined = line;
      const startLine = lineno;
      while (combined.trimEnd().endsWith("\\") && i + 1 < lines.length) {
        combined = combined.trimEnd().slice(0, -1) + " " + lines[++i]!.trim();
      }
      if (combined.includes("gnomon")) {
        candidates.push({ line: startLine, text: combined });
      }
      continue;
    }

    if (/^(?: {4}|\t)\S/.test(line)) {
      flushParagraph();
      let combined = line;
      const startLine = lineno;
      while (combined.trimEnd().endsWith("\\") && i + 1 < lines.length) {
        combined = combined.trimEnd().slice(0, -1) + " " + lines[++i]!.trim();
      }
      if (combined.includes("gnomon")) {
        candidates.push({ line: startLine, text: combined });
      }
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    paragraphLines.push({ line: lineno, text: line });
  }
  flushParagraph();

  return candidates;
}

interface ShellToken {
  value: string;
  quoted: boolean;
}

/** Split a command candidate on shell separators `&&`, `||`, `;`, `|` outside quotes. */
function splitShellPipelines(text: string): string[] {
  const segments: string[] = [];
  let quote: '"' | "'" | null = null;
  let angle = 0;
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "<") {
      angle++;
      continue;
    }
    if (ch === ">" && angle > 0) {
      angle--;
      continue;
    }
    if (angle > 0) continue;

    if (ch === ";" || ch === "|") {
      if (ch === "|" && text[i + 1] === "|") {
        segments.push(text.slice(start, i));
        i++;
        start = i + 1;
      } else {
        segments.push(text.slice(start, i));
        start = i + 1;
      }
    } else if (ch === "&" && text[i + 1] === "&") {
      segments.push(text.slice(start, i));
      i++;
      start = i + 1;
    }
  }
  segments.push(text.slice(start));
  return segments;
}

/** Tokenize a single shell command segment, stripping `#` comments outside quotes. */
function tokenizeShellSegment(segment: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  let i = 0;
  const s = segment.trim().replace(/^[$>]\s+/, "");

  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i]!)) i++;
    if (i >= s.length) break;

    if (s[i] === "#") {
      // Shell comment to end of line
      break;
    }

    // Keep `<placeholder>` with spaces together as one token
    if (s[i] === "<") {
      const close = s.indexOf(">", i + 1);
      if (close > i) {
        let end = close + 1;
        while (end < s.length && !/\s/.test(s[end]!)) end++;
        tokens.push({ value: s.slice(i, end), quoted: false });
        i = end;
        continue;
      }
    }

    let val = "";
    let quoted = false;
    while (i < s.length && !/\s/.test(s[i]!)) {
      const ch = s[i]!;
      if (ch === '"' || ch === "'") {
        quoted = true;
        const q = ch;
        i++;
        while (i < s.length && s[i] !== q) {
          if (q === '"' && s[i] === "\\" && i + 1 < s.length) {
            i++;
          }
          val += s[i]!;
          i++;
        }
        if (i < s.length && s[i] === q) i++;
      } else {
        val += ch;
        i++;
      }
    }
    if (val) tokens.push({ value: val, quoted });
  }

  return tokens;
}

function stripRunnerPrefix(tokens: ShellToken[]): ShellToken[] | null {
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!.value)) {
    idx++;
  }
  if (idx >= tokens.length) return null;

  const head = tokens[idx]!;
  if (head.quoted) return null;

  const base = basename(head.value);
  if (base === "gnomon") {
    return tokens.slice(idx + 1);
  }
  if (base === "node" && idx + 1 < tokens.length) {
    const next = tokens[idx + 1]!.value;
    if (next === "gnomon.js" || next.endsWith("/gnomon.js") || next.endsWith("\\gnomon.js")) {
      return tokens.slice(idx + 2);
    }
  }
  return null;
}

function isPlaceholder(tok: ShellToken): boolean {
  if (tok.quoted) return false;
  const v = tok.value;
  return (
    v.startsWith("<") ||
    v.startsWith("[") ||
    v === "..." ||
    v === "…" ||
    v.includes("<")
  );
}

export function checkCliInvocations(
  relFile: string,
  text: string,
  surface: CliSurface
): SkillDriftFinding[] {
  const findings: SkillDriftFinding[] = [];
  const candidates = extractCommandCandidates(text);

  for (const cand of candidates) {
    for (const seg of splitShellPipelines(cand.text)) {
      const tokens = tokenizeShellSegment(seg);
      const args = stripRunnerPrefix(tokens);
      if (!args || args.length === 0) continue;

      let idx = 0;
      let cmd: string | null = null;
      let subcmd: string | null = null;

      // Consume leading global flags before the command
      while (idx < args.length && args[idx]!.value.startsWith("-") && !args[idx]!.quoted) {
        const raw = args[idx]!.value;
        if (raw === "--" || isPlaceholder(args[idx]!)) break;
        const flag = raw.split("=", 1)[0]!.replace(/[.,;)]+$/, "");
        if (flag.startsWith("--") && !surface.globalFlags.has(flag)) {
          findings.push({
            file: relFile,
            line: cand.line,
            kind: "unknown_flag",
            message: `\`gnomon\` global flag ${flag} not found in live --help`,
          });
        }
        idx++;
        if (!raw.includes("=") && surface.globalValueFlags.has(flag) && idx < args.length) {
          idx++;
        }
      }

      if (idx >= args.length) continue;
      if (args[idx]!.value === "--") continue;

      const cmdTok = args[idx]!;
      if (isPlaceholder(cmdTok) || cmdTok.quoted) continue;

      const cmdName = cmdTok.value.replace(/[.,;)]+$/, "");
      if (!IDENT_RE.test(cmdName)) continue;

      if (!surface.commands.has(cmdName)) {
        findings.push({
          file: relFile,
          line: cand.line,
          kind: "unknown_command",
          message: `\`gnomon ${cmdName}\` not found in live CLI commands`,
        });
        continue;
      }

      cmd = surface.aliases.get(cmdName) ?? cmdName;
      idx++;

      // `session` passes remaining tokens to the child shell command
      if (surface.positionalTailCommands.has(cmd)) {
        while (idx < args.length && args[idx]!.value.startsWith("-") && !args[idx]!.quoted) {
          const raw = args[idx]!.value;
          const flag = raw.split("=", 1)[0]!.replace(/[.,;)]+$/, "");
          const allowed = surface.commands.get(cmd) ?? surface.globalFlags;
          if (flag.startsWith("--") && !allowed.has(flag)) {
            findings.push({
              file: relFile,
              line: cand.line,
              kind: "unknown_flag",
              message: `\`gnomon ${cmd}\` flag ${flag} not found in live --help`,
            });
          }
          idx++;
          if (!raw.includes("=") && surface.globalValueFlags.has(flag) && idx < args.length) {
            idx++;
          }
        }
        continue;
      }

      // Check optional subcommand immediately after `cmd`
      const subMap = surface.subcommands.get(cmd);
      if (subMap && subMap.size > 0 && idx < args.length) {
        const subTok = args[idx]!;
        if (!subTok.quoted && !subTok.value.startsWith("-") && !isPlaceholder(subTok)) {
          const candSub = subTok.value.replace(/[.,;)]+$/, "");
          if (IDENT_RE.test(candSub)) {
            if (subMap.has(candSub)) {
              subcmd = candSub;
              idx++;
            } else {
              findings.push({
                file: relFile,
                line: cand.line,
                kind: "unknown_subcommand",
                message: `\`gnomon ${cmdName} ${candSub}\` not found in live subcommands (${[...subMap.keys()].sort().join(", ")})`,
              });
              continue;
            }
          }
        }
      }

      const allowedFlags =
        (subcmd ? subMap?.get(subcmd) : undefined) ??
        surface.commands.get(cmd) ??
        surface.globalFlags;
      const scope = subcmd ? `gnomon ${cmdName} ${subcmd}` : `gnomon ${cmdName}`;

      for (let j = idx; j < args.length; j++) {
        const tok = args[j]!;
        if (tok.quoted) continue;
        if (tok.value === "--") break;
        if (isPlaceholder(tok)) continue;
        if (!tok.value.startsWith("--") || tok.value.length <= 2) continue;
        const flag = tok.value.split("=", 1)[0]!.replace(/[.,;)]+$/, "");
        if (!/^--[a-z][a-z0-9-]*$/.test(flag)) continue;
        if (!allowedFlags.has(flag)) {
          findings.push({
            file: relFile,
            line: cand.line,
            kind: "unknown_flag",
            message: `\`${scope}\` flag ${flag} not found in live --help`,
          });
        }
      }
    }
  }

  return findings;
}

function defaultSkillFiles(root: string): string[] {
  const skillsDir = join(root, ".gnomon", "skills");
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".md"))
    .map((d) => join(".gnomon", "skills", d.name))
    .sort();
}

export function checkSkillDrift(opts: {
  root: string;
  files?: string[];
  cliSurface?: CliSurface;
  checkFrontmatter?: boolean;
}): SkillDriftReport {
  const root = resolve(opts.root);
  const surface = opts.cliSurface ?? introspectGnomonCli(undefined, { cwd: root });
  const targetFiles = opts.files ?? defaultSkillFiles(root);
  const findings: SkillDriftFinding[] = [];
  const checkedFiles: string[] = [];

  for (const f of targetFiles) {
    const abs = isAbsolute(f) ? f : resolve(root, f);
    const rel = relative(root, abs).replace(/\\/g, "/");
    checkedFiles.push(rel);

    if (!existsSync(abs)) {
      findings.push({
        file: rel,
        line: 1,
        kind: "missing_file",
        message: `file does not exist: ${rel}`,
      });
      continue;
    }

    const text = readFileSync(abs, "utf-8");
    const shouldCheckFm =
      opts.checkFrontmatter ??
      /(?:^|\/)\.gnomon\/skills\/[^/]+\.md$/.test(rel);
    if (shouldCheckFm) {
      findings.push(...checkSkillFrontmatter(rel, text));
    }
    findings.push(...checkSkillLinks(root, abs, rel, text));
    findings.push(...checkCliInvocations(rel, text, surface));
  }

  const subRecord: Record<string, string[]> = {};
  for (const [cmd, subs] of [...surface.subcommands.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    subRecord[cmd] = [...subs.keys()].sort();
  }

  return {
    ok: findings.length === 0,
    surface: {
      prog: surface.prog,
      globalFlags: [...surface.globalFlags].sort(),
      commands: [...surface.commands.keys()].sort(),
      subcommands: subRecord,
    },
    checkedFiles,
    findings,
  };
}
