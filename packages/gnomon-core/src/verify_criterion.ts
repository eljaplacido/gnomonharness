/** Per-ID check evidence, opt-in. The shell's exit never proves which test failed. */
import type { ResolvedVerify } from "./config.js";
import { relative, resolve, sep } from "node:path";
import { lstatSync } from "node:fs";
import {
  isTestPath, mustFailFirst, readVerifyRun, unwritablePreImage, evaluateReportGate,
  type PreImage, type ReportPhase, type ReportGate,
} from "./must_fail_first.js";
import { readExactIn } from "./root_fs.js";
import type { ToolOutcome } from "./tools.js";
import { parseVerifyReportSpec, withVerifierReport } from "./verify_report.js";
export { evaluateReportGate, type CriterionTest, type ReportPhase, type ReportGate } from "./must_fail_first.js";

export async function runReportPhase(
  root: string, verify: ResolvedVerify,
  run: (command: string) => Promise<ToolOutcome>, ownDirs: readonly string[] = []
): Promise<ReportPhase> {
  const result = await withVerifierReport(root, verify.report ?? "", () => run(verify.command), ownDirs);
  const out = result.output ?? {code: 11, summary: "verify — report check could not run", content: ""};
  const reading = readVerifyRun(out, verify);
  if (result.error || !result.evidence) {
    return {out, reading, error: result.error ?? "declared report missing; other paths are not considered"};
  }
  // An interrupted runner can leave a well-formed but partial report. Never
  // promote it to an assertion failure, even if a test happened to fail first.
  if (reading.notRun || reading.verdict === "unrunnable" || out.code !== 0 ||
      !/\bexit \d+\b/.test(out.summary) || /killed by /.test(out.summary)) {
    return {out, reading, error: "the verifier did not complete a measurable check"};
  }
  // Pytest documents only 0 (pass) and 1 (test failure) as measured
  // outcomes. An internal/usage/interrupt error can leave well-formed XML.
  if (verify.contract === "pytest" && ![0,1].includes(reading.exit ?? -1))
    return {out, reading, error:"pytest did not finish normally (expected exit 0 or 1)"};
  return {out, reading, report: result.evidence};
}

/** Compare the head verifier with the same tests on original sources. Only captured, faithfully restorable source
 * changes qualify. Shell/server changes and mode changes cannot be inferred. */
export async function evaluateTurnReport(
  head: ReportPhase,
  opts: {
    root: string; verify: ResolvedVerify; ownDirs: readonly string[];
    images?: Map<string,string>; modes?: Map<string,number|null>; uncaptured: boolean;
    run: (command:string) => Promise<ToolOutcome>; warn: (reason:string) => void;
  }
): Promise<ReportGate> {
  const {root,verify,ownDirs} = opts;
  const headOnly = evaluateReportGate(head);
  if (!verify.test_must_fail_first || headOnly.status !== "passed") return headOnly;
  const refuse = (why: string): ReportGate => ({
    ...headOnly, status: "unrunnable", reason: why,
  });
  // An unobserved write cannot establish that only tests or only sources
  // changed. Failing closed takes precedence over that exemption.
  if (opts.uncaptured) return refuse("changes outside captured write/edit pre-images; original sources not established");
  // The explicitly declared untracked report slot is disposable output,
  // including when the model previously wrote it. It is not a source change.
  const relOutput = parseVerifyReportSpec(verify.report);
  const output = relOutput ? resolve(root, relOutput) : undefined;
  const images = new Map<string,PreImage>();
  for (const [file, text] of opts.images ?? []) {
    if (file === output) continue;
    const rel = relative(root, file).split(sep).join("/");
    const mode = opts.modes?.get(file);
    if (unwritablePreImage(rel, ownDirs) || mode === undefined || text.includes("\ufffd"))
      return refuse("base source pre-images could not be reconstructed exactly");
    // ToolContext remembers the *first write attempt*, not the final diff.
    // Compare the actual bytes and mode: a no-op save or reverted edit must
    // not turn a test-only/source-only change into a paired proof obligation.
    try {
      const current = lstatSync(file, { throwIfNoEntry: false });
      if (mode === null && !current) continue;  // added, then removed
      if (current && (!current.isFile() || current.nlink !== 1))
        return refuse("changed files must be regular files with one link");
      if (current && mode !== null && (current.mode & 0o7777) === mode &&
          current.size === Buffer.byteLength(text)) {
        const original = Buffer.from(text);
        if (readExactIn(root, file)?.data.equals(original)) continue;
      }
    } catch { return refuse("could not establish the final bytes of a captured change"); }
    images.set(file, mode === null ? null : text);
  }
  const test = (f: string) => isTestPath(verify.test_paths, relative(root, f).split(sep).join("/"));
  const changed = [...images.keys()];
  if (!changed.some(test) || !changed.some(f => !test(f))) return headOnly;
  // Restoring source text must also preserve the original permissions.
  for (const file of changed) {
    const mode = opts.modes!.get(file)!;
    if (mode === null || test(file)) continue;
    let current;
    try { current = lstatSync(file, { throwIfNoEntry: false }); }
    catch { return refuse("original source mode cannot be read"); }
    if (!current?.isFile() || (current.mode & 0o7777) !== mode ||
        (mode & 0o7000) !== 0 || (mode & process.umask()) !== 0)
      return refuse("original source mode cannot be faithfully restored");
  }
  let base: ReportPhase | undefined;
  const rerun = await mustFailFirst(root, verify, images, async () => {
    base = await runReportPhase(root, verify, opts.run, ownDirs);
    return base.out;
  });
  if (!rerun.ran || rerun.warnings?.length) {
    for (const warning of rerun.warnings ?? []) opts.warn(warning);
    return refuse("could not establish or restore original sources for the base-source check");
  }
  return evaluateReportGate(head, base, true);
}
