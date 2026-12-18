/**
 * Zero-dependency Structural / Semantic Diff Reviewer for Gnomon.
 *
 * Inspects unified git diffs beyond shell `[verify]` commands to catch
 * high-risk semantic hazards that tests or linters often miss:
 *   - skipped_test: newly introduced `.skip` / `.only` / `@pytest.mark.skip` / `#[ignore]`
 *   - deleted_assertion: test hunks removing `expect(` / `assert` without adding replacements
 *   - empty_catch: newly introduced silent error swallowing (`catch {}`, `except: pass`)
 *   - weakened_guard: newly introduced `approval = "never"`, `sandbox = "none"`, TLS disable, or type-check suppression
 *   - hardcoded_secret: newly introduced credential / private-key literals
 *   - dropped_export: removed public exported symbol not re-exported in the same file
 *   - unsafe_eval_shell: newly introduced `eval(`, `new Function(`, or interpolated shell exec
 */

export type SemanticSeverity = "critical" | "high" | "medium";

export type SemanticRuleId =
  | "skipped_test"
  | "deleted_assertion"
  | "empty_catch"
  | "weakened_guard"
  | "hardcoded_secret"
  | "dropped_export"
  | "unsafe_eval_shell";

export interface SemanticDiffFinding {
  rule: SemanticRuleId;
  severity: SemanticSeverity;
  file: string;
  line: number;
  message: string;
  snippet: string;
}

export interface SemanticDiffReport {
  ok: boolean;
  filesAnalyzed: number;
  riskScore: number;
  counts: Record<SemanticSeverity, number>;
  findings: SemanticDiffFinding[];
}

export interface SemanticDiffOptions {
  /** Minimum severity that causes `ok = false` (default: "high"). */
  failOn?: SemanticSeverity;
}

const SEVERITY_WEIGHT: Record<SemanticSeverity, number> = {
  critical: 30,
  high: 15,
  medium: 5,
};

const SEVERITY_RANK: Record<SemanticSeverity, number> = {
  medium: 1,
  high: 2,
  critical: 3,
};

const IS_TEST_FILE = /(?:^|\/)(?:__tests__\/|tests?\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$|.*_test\.(?:py|go|rs)$|test_.*\.py$)/i;

const SKIP_TEST_RE = /\b(?:it|test|describe|suite)\.(?:skip|only)\s*\(|\b(?:xit|xdescribe|fit|fdescribe)\s*\(|@pytest\.mark\.skip\b|#\[ignore\b/;
const ASSERTION_RE = /\b(?:expect\s*\(|assert(?:Equal|StrictEqual|True|False|Raises|AlmostEqual)?\s*\(|assert\s+\S|assert_eq!\s*\(|assert!\s*\()/;
const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\bexcept(?:\s+[A-Za-z0-9_., ()]+)?\s*:\s*pass\b/;
const WEAKENED_GUARD_RE =
  /(?:approval\s*=\s*"never"|sandbox\s*=\s*"none"|rejectUnauthorized\s*:\s*false|\bverify\s*=\s*False\b|@ts-nocheck\b)/;
const SECRET_RE =
  /(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-|live-)?[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
const EXPORT_SYM_RE = /^\s*export\s+(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
const UNSAFE_EVAL_RE = /\beval\s*\(|\bnew\s+Function\s*\(|\bexecSync\s*\(\s*`[^`]*\$\{|\bsubprocess\.(?:run|Popen|call)\([^)]*shell\s*=\s*True/;

interface ParsedFileDiff {
  file: string;
  added: Array<{ line: number; text: string }>;
  removed: Array<{ line: number; text: string }>;
}

function parseUnifiedDiff(diff: string): ParsedFileDiff[] {
  const files: ParsedFileDiff[] = [];
  let current: ParsedFileDiff | null = null;
  let newLine = 0;
  let oldLine = 0;

  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim().replace(/^b\//, "");
      if (p === "/dev/null") {
        current = null;
      } else {
        current = { file: p, added: [], removed: [] };
        files.push(current);
      }
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!current) continue;
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      current.added.push({ line: newLine++, text: raw.slice(1) });
    } else if (raw.startsWith("-") && !raw.startsWith("---")) {
      current.removed.push({ line: oldLine++, text: raw.slice(1) });
    } else if (raw.startsWith(" ")) {
      oldLine++;
      newLine++;
    }
  }
  return files;
}

export function analyzeSemanticDiff(
  unifiedDiff: string,
  opts: SemanticDiffOptions = {}
): SemanticDiffReport {
  const failRank = SEVERITY_RANK[opts.failOn ?? "high"];
  const parsed = parseUnifiedDiff(unifiedDiff);
  const findings: SemanticDiffFinding[] = [];

  for (const f of parsed) {
    const isTest = IS_TEST_FILE.test(f.file);

    // Track single-line and multi-line empty catch blocks (`catch (e) {\n}`)
    for (let i = 0; i < f.added.length; i++) {
      const { line, text } = f.added[i]!;
      const trimmed = text.trim();
      const isComment = trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("# ");

      if (SECRET_RE.test(text)) {
        findings.push({
          rule: "hardcoded_secret",
          severity: "critical",
          file: f.file,
          line,
          message: "Possible hardcoded secret or private key introduced in diff",
          snippet: trimmed.slice(0, 96),
        });
      }

      if (isTest && !isComment && SKIP_TEST_RE.test(text)) {
        findings.push({
          rule: "skipped_test",
          severity: "high",
          file: f.file,
          line,
          message: "Test skipped or isolated (.skip / .only / @pytest.mark.skip / #[ignore])",
          snippet: trimmed.slice(0, 96),
        });
      }

      const nextLine = f.added[i + 1]?.text.trim() ?? "";
      const isTwoLineEmptyCatch =
        /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/.test(trimmed) && nextLine === "}";
      const isTwoLineExceptPass =
        /\bexcept(?:\s+[A-Za-z0-9_., ()]+)?\s*:\s*$/.test(trimmed) && nextLine === "pass";

      if (!isComment && (EMPTY_CATCH_RE.test(text) || isTwoLineEmptyCatch || isTwoLineExceptPass)) {
        findings.push({
          rule: "empty_catch",
          severity: "high",
          file: f.file,
          line,
          message: "Silent error swallowing (empty catch / except: pass) introduced",
          snippet: trimmed.slice(0, 96),
        });
      }

      if (WEAKENED_GUARD_RE.test(text) && !isTest) {
        findings.push({
          rule: "weakened_guard",
          severity: "high",
          file: f.file,
          line,
          message: "Security, TLS, sandbox, approval, or type-safety guard weakened",
          snippet: trimmed.slice(0, 96),
        });
      }

      if (!isComment && !isTest && UNSAFE_EVAL_RE.test(text)) {
        findings.push({
          rule: "unsafe_eval_shell",
          severity: "high",
          file: f.file,
          line,
          message: "Dynamic code execution or shell interpolation hazard introduced",
          snippet: trimmed.slice(0, 96),
        });
      }
    }

    // Deleted assertions in test files without replacement assertions
    if (isTest) {
      const removedAsserts = f.removed.filter((r) => ASSERTION_RE.test(r.text));
      const addedAsserts = f.added.filter((a) => ASSERTION_RE.test(a.text));
      if (removedAsserts.length > 0 && addedAsserts.length === 0) {
        findings.push({
          rule: "deleted_assertion",
          severity: "high",
          file: f.file,
          line: removedAsserts[0]!.line,
          message: `Removed ${removedAsserts.length} test assertion(s) without adding replacement assertions`,
          snippet: removedAsserts[0]!.text.trim().slice(0, 96),
        });
      }
    }

    // Dropped public exports in non-test files
    if (!isTest) {
      const addedExports = new Set<string>();
      for (const a of f.added) {
        const m = EXPORT_SYM_RE.exec(a.text);
        if (m) addedExports.add(m[1]!);
      }
      for (const r of f.removed) {
        const m = EXPORT_SYM_RE.exec(r.text);
        if (m && !addedExports.has(m[1]!)) {
          findings.push({
            rule: "dropped_export",
            severity: "medium",
            file: f.file,
            line: r.line,
            message: `Public exported symbol "${m[1]}" removed without replacement export`,
            snippet: r.text.trim().slice(0, 96),
          });
        }
      }
    }
  }

  const counts: Record<SemanticSeverity, number> = { critical: 0, high: 0, medium: 0 };
  let riskScore = 0;
  for (const item of findings) {
    counts[item.severity]++;
    riskScore += SEVERITY_WEIGHT[item.severity];
  }
  const ok = findings.every((f) => SEVERITY_RANK[f.severity] < failRank);

  return {
    ok,
    filesAnalyzed: parsed.length,
    riskScore: Math.min(100, riskScore),
    counts,
    findings,
  };
}
