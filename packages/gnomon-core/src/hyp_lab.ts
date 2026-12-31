/**
 * OPTIMA_APEX breakthrough mechanisms (H1v2, H2v2, H3v2, H4, H9v2, H10)
 * for clean 3-arm head-to-head benchmarking on gnomon v0.6.25. Zero runtime deps.
 * Every key defaults to off: absent, every code path is byte-identical to v0.6.25.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import type { GnomonConfig } from "./config.js";
import type { ReasoningEffort } from "./sweep_knobs.js";

export interface HypFlags {
  require_f2p: boolean;
  edit_sensor: boolean;
  impact_lens: boolean;
  smart_edit: boolean;
  phase_stepdown: boolean;
  deadline_guard: boolean;
}

export function resolveHypFlags(config: GnomonConfig): HypFlags {
  const v = (config.policy as { verify?: Record<string, unknown> } | undefined)?.verify;
  const t = (config.config as { turn?: Record<string, unknown> } | undefined)?.turn;
  return {
    require_f2p: v?.require_f2p === true,
    edit_sensor: v?.edit_sensor === true,
    impact_lens: v?.impact_lens === true,
    smart_edit: v?.smart_edit === true,
    phase_stepdown: t?.phase_stepdown === true,
    deadline_guard: t?.deadline_guard === true,
  };
}

export interface DeadlineWindow {
  total_ms: number;
  started_at: number;
  at?: number;
  stopAt?: number;
}

export interface DeadlineSnapshot {
  hasDeadline: boolean;
  remainingMs: number;
  remainingPct: number;
  allowOptionalReentry: boolean;
  allowPostWriteGate: boolean;
  shouldEmitWrapUpNote: boolean;
}

export function inspectDeadline(deadline: DeadlineWindow | undefined, nowMs: number): DeadlineSnapshot {
  if (!deadline || !(deadline.total_ms > 0)) {
    return {
      hasDeadline: false,
      remainingMs: Number.POSITIVE_INFINITY,
      remainingPct: 1,
      allowOptionalReentry: true,
      allowPostWriteGate: true,
      shouldEmitWrapUpNote: false,
    };
  }
  const endAt = deadline.stopAt ?? deadline.at ?? (deadline.started_at + deadline.total_ms);
  const remMs = Math.max(0, endAt - nowMs);
  const pct = remMs / deadline.total_ms;
  return {
    hasDeadline: true,
    remainingMs: remMs,
    remainingPct: pct,
    allowOptionalReentry: pct >= 0.35 && remMs >= 45_000,
    allowPostWriteGate: pct >= 0.30 && remMs >= 30_000,
    shouldEmitWrapUpNote: pct < 0.22 || remMs < 35_000,
  };
}

export function runFastEditSensor(absPath: string, content: string): string | null {
  const ext = extname(absPath).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(content);
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return `[syntax sensor] JSON syntax error in ${absPath}: ${msg.slice(0, 260)}`;
    }
  }
  try {
    if (ext === ".py") {
      const pyBin = process.platform === "win32" ? "python" : "python3";
      const r = spawnSync(pyBin, ["-c", "import ast,sys; ast.parse(sys.stdin.read(), sys.argv[1])", absPath], {
        input: content,
        encoding: "utf-8",
        timeout: 1500,
      });
      if (r.error || r.status === null) return null;
      if (r.status === 0) return null;
      const line = (r.stderr || r.stdout || "syntax error").trim().split(/\r?\n/).slice(-2).join(" | ");
      return `[syntax sensor] Python syntax error in ${absPath}: ${line.slice(0, 260)}`;
    }
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      const r = spawnSync(process.execPath, ["--check", absPath], {
        encoding: "utf-8",
        timeout: 1500,
      });
      if (r.error || r.status === null) return null;
      if (r.status === 0) return null;
      const line = (r.stderr || r.stdout || "syntax error").trim().split(/\r?\n/).slice(0, 3).join(" | ");
      return `[syntax sensor] JS syntax error in ${absPath}: ${line.slice(0, 260)}`;
    }
    if ((ext === ".sh" || ext === ".bash") && process.platform !== "win32") {
      const r = spawnSync("bash", ["-n", absPath], {
        encoding: "utf-8",
        timeout: 1500,
      });
      if (r.error || r.status === null) return null;
      if (r.status === 0) return null;
      const line = (r.stderr || r.stdout || "syntax error").trim().split(/\r?\n/).slice(0, 2).join(" | ");
      return `[syntax sensor] Shell syntax error in ${absPath}: ${line.slice(0, 260)}`;
    }
  } catch {
    return null;
  }
  return null;
}

const IGNORED_DIRS = new Set([".git", ".gnomon", ".gnomon-audit", "node_modules", "dist", "target", "build", "__pycache__", ".venv", "venv"]);
const SCAN_EXTS = new Set([".py", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".go", ".rs"]);
const SYM_RE = /^[+-]\s*(?:export\s+)?(?:async\s+)?(?:def|class|function|fn|interface|type)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/;
const SKIP_SYMS = new Set(["main", "init", "test", "setup", "teardown", "render", "parse", "value", "error", "config", "default"]);

export function extractModifiedSymbols(diff: readonly string[]): string[] {
  const syms: string[] = [];
  const seen = new Set<string>();
  for (const line of diff) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    const m = SYM_RE.exec(line);
    if (m && m[1] && !SKIP_SYMS.has(m[1].toLowerCase()) && !seen.has(m[1])) {
      seen.add(m[1]);
      syms.push(m[1]);
      if (syms.length >= 6) break;
    }
  }
  return syms;
}

export function findUntouchedCallSites(root: string, editedAbs: string, diff: readonly string[]): string | null {
  const syms = extractModifiedSymbols(diff);
  if (syms.length === 0) return null;
  const resolvedEdited = resolve(editedAbs);
  const codeFiles: string[] = [];

  const collect = (dir: string) => {
    if (codeFiles.length >= 64) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (codeFiles.length >= 64) return;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) { collect(full); continue; }
      if (!ent.isFile() || !SCAN_EXTS.has(extname(ent.name).toLowerCase())) continue;
      codeFiles.push(full);
    }
  };
  collect(root);
  if (codeFiles.length < 2) return null;

  const patterns = syms.map((s) => ({ sym: s, re: new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) }));
  const hits: Record<string, string[]> = {};
  for (const full of codeFiles) {
    if (resolve(full) === resolvedEdited) continue;
    try {
      const st = statSync(full);
      if (st.size > 262_144) continue;
      const lines = readFileSync(full, "utf-8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i]!;
        for (const { sym, re } of patterns) {
          if ((hits[sym]?.length ?? 0) >= 3) continue;
          if (re.test(ln)) {
            const rel = relative(root, full).replace(/\\/g, "/");
            (hits[sym] ??= []).push(`${rel}:${i + 1}`);
          }
        }
      }
    } catch {}
  }
  const parts = Object.entries(hits).map(([sym, locs]) => `${sym} -> ${locs.join(", ")}`);
  if (parts.length === 0) return null;
  return `[impact lens] Untouched files referencing modified symbol(s): ${parts.join("; ")}`;
}

export type SmartEditResult =
  | { ok: true; after: string; tier: "rtrim" | "indent_delta"; delta: number }
  | { ok: false; why: "blank" | "ambiguous" | "not_found"; hits?: number };

export function smartIndentEdit(before: string, oldTextRaw: string, newTextRaw: string): SmartEditResult {
  if (!oldTextRaw.trim()) return { ok: false, why: "blank" };
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const bLines = before.split(/\r?\n/);
  const oLines = oldTextRaw.replace(/\r?\n$/, "").split(/\r?\n/);
  const nLines = newTextRaw.replace(/\r?\n$/, "").split(/\r?\n/);
  const trailingNewline = oldTextRaw.endsWith("\n") && newTextRaw.endsWith("\n");
  if (oLines.length === 0 || oLines.length > bLines.length) return { ok: false, why: "not_found" };

  const rtrimMatches: number[] = [];
  for (let i = 0; i <= bLines.length - oLines.length; i++) {
    let ok = true;
    for (let j = 0; j < oLines.length; j++) {
      if (bLines[i + j]!.trimEnd() !== oLines[j]!.trimEnd()) { ok = false; break; }
    }
    if (ok) rtrimMatches.push(i);
  }
  if (rtrimMatches.length === 1) {
    const start = rtrimMatches[0]!;
    const out = [...bLines.slice(0, start), ...nLines, ...bLines.slice(start + oLines.length)];
    return { ok: true, after: out.join(eol) + (trailingNewline && !newTextRaw.endsWith("\n") ? eol : ""), tier: "rtrim", delta: 0 };
  }
  if (rtrimMatches.length > 1) return { ok: false, why: "ambiguous", hits: rtrimMatches.length };

  const leadSpaces = (s: string): number => { const m = /^( *)/.exec(s); return m ? m[1]!.length : 0; };
  const indentMatches: Array<{ start: number; delta: number }> = [];
  for (let i = 0; i <= bLines.length - oLines.length; i++) {
    let delta: number | null = null;
    let ok = true;
    for (let j = 0; j < oLines.length; j++) {
      const bl = bLines[i + j]!;
      const ol = oLines[j]!;
      if (bl.trim() === "" && ol.trim() === "") continue;
      if (bl.trim() !== ol.trim()) { ok = false; break; }
      if (bl.startsWith("\t") !== ol.startsWith("\t")) { ok = false; break; }
      const d = leadSpaces(bl) - leadSpaces(ol);
      if (delta === null) delta = d;
      else if (d !== delta) { ok = false; break; }
    }
    if (ok && delta !== null) indentMatches.push({ start: i, delta });
  }
  if (indentMatches.length === 1) {
    const { start, delta } = indentMatches[0]!;
    const shifted = nLines.map((ln) => {
      if (ln.trim() === "") return ln;
      if (delta >= 0) return " ".repeat(delta) + ln;
      const cur = leadSpaces(ln);
      return ln.slice(Math.min(cur, -delta));
    });
    const out = [...bLines.slice(0, start), ...shifted, ...bLines.slice(start + oLines.length)];
    return { ok: true, after: out.join(eol), tier: "indent_delta", delta };
  }
  if (indentMatches.length > 1) return { ok: false, why: "ambiguous", hits: indentMatches.length };
  return { ok: false, why: "not_found" };
}

export const TEST_CMD_RE = /(?:^|[\s;&|])(pytest|python3?\s+-m\s+(?:pytest|unittest)|npm\s+test|pnpm\s+test|node\s+--test|go\s+test|cargo\s+test)\b/;

export interface F2pOracleResult {
  checked: boolean;
  discriminating: boolean;
  command: string;
  pre_image_exit: number | null;
  reason: string;
}

export function checkPreImageDiscriminating(
  root: string,
  preImages: ReadonlyMap<string, string>,
  testCommand: string,
  timeoutMs = 8000,
): F2pOracleResult {
  const existingEdits = [...preImages.entries()].filter(([, prev]) => prev.length > 0);
  if (existingEdits.length === 0) {
    return { checked: false, discriminating: true, command: testCommand, pre_image_exit: null, reason: "no_existing_edits" };
  }
  const tmp = mkdtempSync(join(tmpdir(), "gnomon-f2p-"));
  try {
    cpSync(root, tmp, {
      recursive: true,
      filter: (src) => {
        const rel = relative(root, src);
        if (!rel) return true;
        const top = rel.split(/[\\/]/)[0] ?? "";
        return top !== ".git" && top !== ".gnomon-audit" && top !== "node_modules";
      },
    });
    const nm = join(root, "node_modules");
    if (existsSync(nm) && !existsSync(join(tmp, "node_modules"))) {
      try { symlinkSync(nm, join(tmp, "node_modules")); } catch {}
    }
    for (const [abs, prev] of existingEdits) {
      const rel = relative(root, abs);
      if (rel.startsWith("..") || !existsSync(join(tmp, rel))) continue;
      mkdirSync(resolve(join(tmp, rel), ".."), { recursive: true });
      writeFileSync(join(tmp, rel), prev, "utf-8");
    }
    const r = process.platform === "win32"
      ? spawnSync(testCommand, {
          cwd: tmp,
          shell: true,
          encoding: "utf-8",
          timeout: timeoutMs,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
        })
      : spawnSync("bash", ["-lc", testCommand], {
          cwd: tmp,
          encoding: "utf-8",
          timeout: timeoutMs,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
        });
    if (r.error || r.status === null) {
      return { checked: true, discriminating: true, command: testCommand, pre_image_exit: null, reason: "timeout_or_error" };
    }
    if (r.status === 0) {
      return { checked: true, discriminating: false, command: testCommand, pre_image_exit: 0, reason: "vacuous_passes_on_preimage" };
    }
    return { checked: true, discriminating: true, command: testCommand, pre_image_exit: r.status, reason: "fails_on_preimage_ok" };
  } finally {
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  }
}

export function choosePhaseStepDownEffort(
  declared: ReasoningEffort | undefined,
  recentTools: ReadonlyArray<{ name: string; failed: boolean }>,
  hasReadOrExplored: boolean,
): ReasoningEffort | undefined {
  if (!declared || declared === "none" || declared === "low") return declared;
  if (!hasReadOrExplored || recentTools.length === 0) return declared;
  const tail = recentTools.slice(-2);
  if (tail.some((t) => t.failed)) return declared;
  if (tail.some((t) => t.name === "edit" || t.name === "write" || t.name === "read" || t.name === "grep" || t.name === "glob")) {
    return "low";
  }
  return declared;
}