/**
 * gnomon-core: the test-must-fail-first re-run, and reading a check's exit.
 *
 * Both lived inline in the turn loop (`prompt_loop.ts`, the [verify] gate), so
 * the only way to ask "does this new test pin anything?" was to have gnomon's
 * own loop write the test. `gnomon check` asks the same question of a change
 * some other harness made, from git alone -- and a second copy of this logic
 * would drift from the first on its first edit, which is the failure the
 * repository keeps measuring in its prose. One function, two callers.
 *
 * Nothing here decides WHETHER to run. The caller owns that: the loop runs it
 * only after [verify] passed with `test_must_fail_first` declared; `check` runs
 * it under the same rule. This module only does the re-run, and restores the
 * tree whatever happens.
 */

import { relative, sep } from "node:path";
import {
  CONTAINED_READONLY_DIRS,
  identityOf,
  readExactIn,
  removeIn,
  sameIdentity,
  writeFileIn,
  RootWriteError,
  type FileIdentity,
} from "./root_fs.js";
import { foldTreeName, unsafeTreePath } from "./surface_tree.js";
import type { ResolvedVerify } from "./config.js";
import { classifyVerify, type ExitMapDecl, type VerifyReading, type VerifyVerdict } from "./verify_outcome.js";
import type { VerifyTest } from "./verify_report.js";
import { globToRegExp, type ToolOutcome } from "./tools.js";

/**
 * What a file looked like before the change.
 *
 * A string is what the loop has always recorded (write/edit read the old text
 * to build their diff, and a file that did not exist reads as ""). A Buffer is
 * what `git show <base>:<path>` gives, which may not be text. `null` means the
 * file did not exist before the change: during the re-run it is removed, not
 * emptied -- an empty module and a missing one are different programs.
 */
export type PreImage = string | Buffer | null;

/** How a [verify] command's run reads, decided once for every caller. */
export interface VerifyExit {
  /** The shell's status, or null when there was none to read. */
  exit: number | null;
  /** Ran, and exited 0. Nothing else is a pass. */
  passed: boolean;
  /**
   * 126 / 127: not executable, not found. The check could not run, which is a
   * defect in the surface, not a verdict on the work.
   */
  unrunnable: boolean;
}

/**
 * Read a verify run's outcome.
 *
 * Fail CLOSED when the exit status cannot be read. bashTool reports TOOL_OK for
 * anything that ran, so a check killed by a signal came back as "bash — exit
 * null"; the old default read that as 0 and the gate reported PASSED. A
 * segfaulted suite was indistinguishable from a green one, in the one mechanism
 * whose job is to contradict a model that claims success.
 *
 * 126 and 127 are POSIX and tool-independent. Anything more specific would need
 * per-tool knowledge the harness does not have and should not guess at -- a
 * pytest collection error still reads as an ordinary failure, an honest limit.
 */
export function readVerifyExit(outcome: Pick<ToolOutcome, "code" | "summary">): VerifyExit {
  const exitMatch = /exit (-?\d+)/.exec(outcome.summary);
  const killed = /killed by /.test(outcome.summary);
  const exit = exitMatch ? Number(exitMatch[1]) : killed ? 1 : null;
  const passed = outcome.code === 0 && exitMatch !== null && exit === 0;
  return { exit, passed, unrunnable: exit === 126 || exit === 127 };
}

/**
 * One run of the declared command, read into a verdict by the table every
 * caller shares (verify_outcome.ts). `gnomon task` and `gnomon check` both
 * call this, so a check cannot come out `unrunnable` in one and `failed` in
 * the other. `notRun`: the tool ran nothing to an exit (timed out and killed,
 * refused by the sandbox or a rule).
 */
export function readVerifyRun(
  outcome: Pick<ToolOutcome, "code" | "summary">,
  decl: ExitMapDecl | null | undefined
): VerifyExit & VerifyReading & { notRun: boolean } {
  const v = readVerifyExit(outcome);
  const notRun = !v.passed && outcome.code !== 0 && v.exit === null;
  const reading = classifyVerify({ exit: v.exit, passed: v.passed, notRun }, decl);
  return { ...v, ...reading, notRun };
}

/** Same paired observations and verdict for the native loop and `gnomon check`.
 * Status or labels supplied by the XML author are never gate inputs. */
export interface ReportPhase {
  out: ToolOutcome;
  reading: ReturnType<typeof readVerifyRun>;
  report?: { sha256: string; tests: VerifyTest[] };
  error?: string;
}
export interface CriterionTest extends VerifyTest {
  base_outcome?: VerifyTest["outcome"];
  kind?: "regression" | "preservation";
}
export interface ReportGate {
  status: VerifyVerdict;
  reason?: string;
  verify_tests?: CriterionTest[];
  verify_report_sha256?: string;
  verify_base_report_sha256?: string;
  verify_regression_count?: number;
  verify_preservation_count?: number;
  verify_head_only_count?: number;
  verify_base_only_count?: number;
  pinsNothing?: boolean;
}

/** A green head is necessary, never sufficient for fail-first. Compare the
 * same tests against original sources, not the original suite: an existing
 * test ID can genuinely change from red to green. No exit code alone proves
 * a per-ID result, and a skipped case never proves a criterion. */
export function evaluateReportGate(head: ReportPhase, base?: ReportPhase, requireFailFirst = false): ReportGate {
  const gate: ReportGate = { status: "unrunnable" };
  const end = (status: VerifyVerdict, reason?: string): ReportGate =>
    ({ ...gate, status, ...(reason ? { reason } : {}) });
  if (!head.report || head.error) return end("unrunnable", head.error ?? "head report missing");
  const rows: CriterionTest[] = head.report.tests.map(({ id, outcome }) => ({ id, outcome }));
  gate.verify_tests = rows;
  gate.verify_report_sha256 = head.report.sha256;
  if (!head.reading.passed) return end(head.reading.verdict, "the declared command did not pass on head");
  const red = (o: VerifyTest["outcome"]) => o === "failed" || o === "error";
  if (rows.some(t => red(t.outcome))) return end("unrunnable", "head report contradicts the passing command");
  if (!rows.some(t => t.outcome === "passed")) return end("unrunnable", "head report contains no measured pass");
  if (!requireFailFirst) return end("passed");
  if (!base?.report || base.error) return end("unrunnable", base?.error ?? "base-source report missing");
  gate.verify_base_report_sha256 = base.report.sha256;
  const prior = new Map(base.report.tests.map(t => [t.id, t.outcome]));
  // Conditional tests may be present on only one side. Preserve that fact;
  // never turn absence into a failure, a pass, or a reason to discard a
  // separate exact-ID comparison.
  const headIds = new Set(rows.map(t => t.id));
  for (const t of rows) {
    const observed = prior.get(t.id);
    if (observed !== undefined) t.base_outcome = observed;
  }
  // Do not infer proof from partial output of a failed reporter, a green
  // command that reports failures, or an exit mapped as unmeasured/regressed.
  if ((!base.reading.passed && base.reading.verdict !== "failed") ||
      base.reading.passed === base.report.tests.some(t => red(t.outcome)))
    return end("unrunnable", "base-source report contradicts the command or did not finish normally");
  let regression = 0, preservation = 0;
  for (const t of rows) {
    if (t.outcome !== "passed" || t.base_outcome === undefined) continue;
    if (red(t.base_outcome)) { t.kind = "regression"; regression++; }
    else if (t.base_outcome === "passed") { t.kind = "preservation"; preservation++; }
  }
  gate.verify_head_only_count = rows.filter(t => t.base_outcome === undefined).length;
  gate.verify_base_only_count = base.report.tests.filter(t => !headIds.has(t.id)).length;
  gate.verify_regression_count = regression;
  gate.verify_preservation_count = preservation;
  gate.pinsNothing = regression === 0;
  return regression ? end("passed") : end("failed", "no test failed or errored on base and passed on head");
}

/** Is this repo-relative path a test, by the surface's own `test_paths`? */
export function isTestPath(testPaths: string[], rel: string): boolean {
  return testPaths.some((g) => {
    try {
      return globToRegExp(g).test(rel);
    } catch {
      // A glob that will not compile names no test. Treating it as matching
      // everything would make every source file a "test" and the check moot.
      return false;
    }
  });
}

/** gnomon's own directories, by name: the surface and every state dir. */
const OWN_DIRS = new Set<string>([...CONTAINED_READONLY_DIRS, ".gnomon-jobs", ".gnomon-out"]);

/**
 * Why host gnomon must not put a pre-image at `rel` (repo- or root-relative,
 * `/`-separated), or null when it may (eighth review).
 *
 * The pre-images come from `git diff <base>`, and the base is a commit the
 * model can make: its tree can hold `.git/config` (an fsmonitor the user's own
 * git then runs) or a `.gnomon/` other than the live one. Either, written for
 * the re-run, is in the tree for its length -- and for good after a SIGKILL
 * in that window. So: nothing with a `.git` component at any depth, nothing
 * `..` or absolute (surface_tree.ts), and nothing under the surface or a
 * gnomon state dir. A change to those is judged by the other checks; it is
 * never something the re-run needs to undo.
 *
 * Components are compared folded (case, trailing dots and spaces,
 * HFS-ignorable code points), and a Windows short name (`GNOMON~1`) is
 * refused outright, as it can name any of them. `ownDirs` names the live
 * `[audit] dir` (relative, `/`-separated) when it is not a default one
 * (ninth review).
 */
export function unwritablePreImage(rel: string, ownDirs: readonly string[] = []): string | null {
  const bad = unsafeTreePath(rel);
  if (bad) return bad;
  const parts = rel.split("/").map(foldTreeName);
  for (const [i, folded] of parts.entries()) {
    if (OWN_DIRS.has(folded)) return `a path under gnomon's own ${rel.split("/")[i]}/`;
  }
  // The live [audit] dir by its configured name (ninth review): compared
  // folded, so a case or trailing-dot variant of it is refused as well.
  for (const own of ownDirs) {
    const want = own.split("/").filter(Boolean).map(foldTreeName);
    if (want.length > 0 && want.length <= parts.length && want.every((w, i) => parts[i] === w)) {
      return `a path under gnomon's own ${own}/`;
    }
  }
  return null;
}

export interface MustFailFirstResult {
  /** Whether the check was actually re-run against the pre-images. */
  ran: boolean;
  /** Re-run and still passed: the new or changed test pins nothing. */
  pinsNothing: boolean;
  /** Repo-relative test paths the change touched. */
  tests: string[];
  /** Repo-relative non-test paths put back to their pre-images for the re-run. */
  restored: string[];
  /** Why it did not run, when `ran` is false. */
  reason?: string;
  /**
   * Files NOT put back after the re-run because something replaced them
   * while it ran (the re-run executes the model's code): each says which and
   * why. The tree is left as that code left it, for a person to look at.
   */
  warnings?: string[];
}

/**
 * A test that would have passed BEFORE the change pins nothing.
 *
 * Meaningful only when the change wrote a test and something else: put every
 * non-test file back to its pre-image, run the same check again, and if it
 * still passes, the test does not depend on the change it claims to cover. T8
 * measured a model clearing that bar 1 time in 9, with three tests asserting
 * the bug itself -- so the cheapest honest guard is to re-run rather than ask.
 *
 * The tree is restored in a `finally`, byte for byte (read as Buffers, so a
 * non-UTF-8 file survives the round trip), whether the run passes, fails or
 * throws.
 *
 * `run` executes the verify command and returns its outcome. It is a parameter
 * because the two callers reach the shell differently -- the loop through its
 * own ToolContext (sandbox, exec, approval), `check` through one built from the
 * base surface -- and the re-run must go the way the first run went.
 */
export async function mustFailFirst(
  root: string,
  verify: Pick<ResolvedVerify, "command" | "test_paths">,
  preImages: Map<string, PreImage>,
  run: (command: string) => Promise<Pick<ToolOutcome, "code" | "summary">>
): Promise<MustFailFirstResult> {
  const rel = (abs: string) => relative(root, abs).split(sep).join("/");
  const isTest = (abs: string) => isTestPath(verify.test_paths, rel(abs));
  const tests = [...preImages.keys()].filter(isTest).map(rel);
  const sources = [...preImages.entries()].filter(([abs]) => !isTest(abs));
  const restored = sources.map(([abs]) => rel(abs));

  // Refused before anything is read or written: the loop's caller and
  // `check` both filter these, so one arriving here is a defect upstream.
  for (const abs of preImages.keys()) {
    const why = unwritablePreImage(rel(abs));
    if (why) {
      return { ran: false, pinsNothing: false, tests, restored: [], reason: `not re-run: ${rel(abs)} is ${why}; gnomon does not write it` };
    }
  }

  if (tests.length === 0) {
    return { ran: false, pinsNothing: false, tests, restored: [], reason: "the change touched no test" };
  }
  if (sources.length === 0) {
    // Only tests changed. With nothing to restore the re-run would be the
    // first run again; a characterisation test of existing behaviour is
    // legitimately green on both sides, so this says nothing either way.
    return {
      ran: false,
      pinsNothing: false,
      tests,
      restored: [],
      reason: "the change touched only tests — no other file to restore",
    };
  }

  // The re-run puts files back and later restores them, as host gnomon, in a
  // tree the model's code has been writing (sixth review). Every source path
  // is read without following anything and must be a regular single-link
  // file (or absent); a symlink there made the pre-image land in ~/.bashrc and
  // the "current" copy read a credentials file into src/. Anything else
  // refuses the check rather than touching it.
  const current = new Map<string, { data: Buffer; mode: number } | null>();
  for (const [abs] of sources) {
    try {
      current.set(abs, readExactIn(root, abs));
    } catch (e) {
      if (!(e instanceof RootWriteError)) throw e;
      return { ran: false, pinsNothing: false, tests, restored: [], reason: `not re-run: ${e.message}` };
    }
  }
  const put = (abs: string, content: string | Buffer | null, mode?: number) => {
    if (content === null) removeIn(root, abs);
    else writeFileIn(root, abs, content, mode);
  };
  // What each path is after gnomon wrote it; compared before the restore.
  const placed = new Map<string, FileIdentity | null>();
  const warnings: string[] = [];
  try {
    for (const [abs, pre] of sources) {
      try {
        put(abs, pre, current.get(abs)?.mode);
      } catch (e) {
        // A pre-image that cannot be put back refuses the check, as one that
        // cannot be read does above; the ones already put back are restored
        // by the finally below. It used to throw out of the turn: in dc1
        // (2026-11-12) putting `.gitignore` back hit writeFileIn's refusal of
        // its own temp file (rel_path.ts), and `gnomon task` lost a 58-call
        // run as "could not start".
        const why = e instanceof Error ? e.message : String(e);
        return { ran: false, pinsNothing: false, tests, restored: [], reason: `not re-run: ${rel(abs)} could not be put back: ${why}`, warnings };
      }
      placed.set(abs, identityOf(abs));
    }
    const again = await run(verify.command);
    const stillPasses = again.code === 0 && /exit 0\b/.test(again.summary);
    // `warnings` is filled by the finally below, after this object is built.
    return { ran: true, pinsNothing: stillPasses, tests, restored, warnings };
  } finally {
    for (const [abs, now] of current) {
      // Not written (put threw first): nothing of gnomon's to undo there.
      if (!placed.has(abs)) continue;
      const was = placed.get(abs) ?? null;
      const is = identityOf(abs);
      if (!sameIdentity(was, is)) {
        warnings.push(`${rel(abs)} was replaced while the check re-ran; not restored (left as the re-run left it)`);
        continue;
      }
      try {
        put(abs, now ? now.data : null, now?.mode);
      } catch (e) {
        warnings.push(`${rel(abs)} could not be restored: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
