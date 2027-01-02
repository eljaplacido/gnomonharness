/**
 * gnomon-core: `gnomon check` — judging a change another harness made.
 *
 * Every rule gnomon enforces runs inside its own tool loop: write_allow in
 * writeAllowed, the surface guard in inSurface, [verify] and
 * test_must_fail_first after a turn. Work done by Claude Code, opencode or a
 * factory's container never meets them. Measured on the first project to adopt
 * gnomon as its governance layer: 198 agent dispatches, 0 through gnomon
 * (docs/GOVERNANCE-CHECK-DESIGN.md).
 *
 * This is the same rules asked after the fact, from the repository alone. Each
 * check calls the primitive the loop already uses; none is a reimplementation,
 * because two copies of a rule are two rules.
 *
 * Three decisions carry the design, and each is the safe side of a choice:
 *
 *   - The RULES come from the base revision, never from head. A change that
 *     widens its own write_allow or remaps its own role would otherwise be
 *     graded by the policy it just wrote. Check 2 reports the edit; the rules
 *     it is judged by are the ones that predate it.
 *   - The diff is taken from merge-base(base, head), so `--base origin/main`
 *     in CI judges what the branch did, not what main did since. The rules
 *     stay at the base as given: head's history picks the merge-base.
 *   - Exit is the `task --json` contract: 0 every check held, 2 a check failed,
 *     10 the check could not run. A run in which nothing was inspected is 10,
 *     never 0 — the rule .gnomon/ci.sh already set for its own gates.
 */

import { safeGitBuffer } from "./git_safe.js";
import { readExactIn, removeIn, repoStateDir, writeFileIn } from "./root_fs.js";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { escapesBase } from "./rel_path.js";
import {
  loadConfig,
  recomputeManifest,
  resolveExec,
  resolveExtraRoots,
  resolveSandboxLevel,
  resolveVerify,
  type GnomonConfig,
  type ResolvedExec,
} from "./config.js";
import { floorLossNotice, governingExecFloor, uncontainableRootAt } from "./trust.js";
import { strictestOf } from "./exec_floor.js";
import { emptySurface, hostSurface } from "./host_surface.js";
import { readsRank } from "./sandbox_pin.js";
import { parseSurfaceTree, readSurfaceBlobs, SurfaceTreeError, writeSurfaceTree, type SurfaceEntry } from "./surface_tree.js";
import { AuditTrail, redact, resolveAudit, verifyTrail } from "./audit.js";
import { harnessBuild } from "./build.js";
import { runVerifySetup, verifyContext } from "./verify_run.js";
import { protectedChange, snapshotProtected, changedProtectedSnapshots } from "./verify_protects.js";
import { runReportPhase, evaluateReportGate, type ReportPhase } from "./verify_criterion.js";
import { parseVerifyReportSpec } from "./verify_report.js";
import { mustFailFirst, readVerifyRun, isTestPath, unwritablePreImage, type PreImage } from "./must_fail_first.js";
import {
  bashPolicy,
  executeTool,
  inSurface,
  writeAllowed,
  type ToolContext,
} from "./tools.js";
import { toolTimeoutMs } from "./prompt_loop.js";
// Which role a foreign agent is judged as: one function for check and guard,
// so a call and the change it was part of answer to the same role.
import { resolveCheckRole } from "./guard.js";

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

export const CHECK_SCHEMA = "gnomon.check/1";

/**
 * The checks, in the order they run and print. A published enumeration
 * (CONTRACTS.md §6, conformance/check_verdict.json): a caller switches on these.
 */
export const CHECK_IDS = ["write_allow", "surface", "verify", "must_fail_first", "bash_allow", "audit"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/**
 * pass: inspected something and it held. fail: inspected something and it did
 * not. skipped: did not apply, with the reason — never folded into pass.
 * error: should have run and could not, which makes the whole verdict 10.
 */
export const CHECK_STATUSES = ["pass", "fail", "skipped", "error"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export interface CheckEntry {
  id: CheckId;
  status: CheckStatus;
  /** What was wrong (fail) or what could not be done (error). */
  findings?: Array<Record<string, unknown>>;
  /** Why it was skipped or could not run. */
  reason?: string;
  /** How much it looked at, so a pass can be told from a pass over nothing. */
  inspected?: number;
}

export interface CheckVerdict {
  schema: typeof CHECK_SCHEMA;
  /** The revision the diff is taken from: merge-base(--base, head), full sha. */
  base: string | null;
  /** A full sha, or "worktree" for the uncommitted tree. */
  head: string;
  role: string | null;
  /** Hash of the BASE surface — the rules this change was judged by. */
  surface_hash: string | null;
  checks: CheckEntry[];
  exit: 0 | 2 | 10;
  /**
   * The record this verdict was appended as, in gnomon's own hash chain. A
   * caller with its own audit chain stores `hash`; gnomon's record names
   * the caller back through `--agent` and the base/head it was given.
   */
  audit?: { trail: string; seq: number; hash: string; surface_audit_enabled: boolean };
  /** Present only when the run stopped before judging anything. */
  error?: string;
  /** Present only when an interrupted earlier run's re-run had to be undone first. */
  recovered?: string[];
  /**
   * The commit the rules were read from: `--base` resolved to a full sha
   * (sixth review). A branch name is the model's to move; the sha is what
   * actually decided.
   */
  rules_rev?: string;
  /** Where [verify] and the must-fail-first re-run ran, after this machine's floors. */
  exec?: { mode: string; image: string; network: boolean };
  /**
   * `[verify] setup`, when it ran in the temporary worktree: the command's
   * sha256, the network it had (`none` unless `registry` was declared AND
   * [verify] runs on the host), its exit, and whether it completed. Absent
   * when no setup ran.
   */
  setup?: { command_sha256: string; network: "none" | "registry"; exit: number | null; ok: boolean };
  /** Things a person should know about how this verdict was reached. */
  warnings?: string[];
  /**
   * Policy lint (policy_lint.ts): contradictory, shadowed, impossible or
   * uncovered rules in the surface in the working directory. Present only when
   * there are findings. Warnings: the exit is unchanged unless the caller
   * passed `--strict-policy`.
   */
  policy_lint?: { schema: string; count: number; by_kind: Record<string, number>; findings: import("./policy_lint.js").PolicyLintFinding[] };
}

/** One shell command an agent ran, as a transcript adapter reports it. */
export interface TranscriptCommand {
  tool: string;
  command: string;
  /** Where in the transcript, for a finding a human can go and look at. */
  at?: string;
  /**
   * false when the harness itself refused the call, so the command never ran.
   * Reported, not failed: the rule held, just not by gnomon's hand.
   */
  ran?: false;
  /**
   * The record held only the start of the command (a gnomon trail written
   * before 0.3.2 kept the 70-character terminal form). Judged on that prefix,
   * and said so in any finding: a rule that would match the rest cannot.
   */
  truncated?: true;
}

export interface CheckOptions {
  /** Where to run from; the git toplevel and the surface are found from here. */
  dir?: string;
  /** The project root holding .gnomon/, when `--dir` was given. */
  explicitDir?: boolean;
  base: string;
  /** Omitted: the working tree, uncommitted changes included. */
  head?: string;
  role?: string;
  agent?: string;
  /**
   * Check 5's input, from a transcript adapter. Undefined: no transcript was
   * given and the check is skipped. A string: the transcript could not be read,
   * which is an error, not a skip — the caller asked for it.
   */
  transcript?: { format: string; commands: TranscriptCommand[]; agent?: string } | string;
  /**
   * A commit holding the tree as it stood when the agent started — `git stash
   * create` at a Claude Code SessionStart — when that tree was dirty. The diff
   * and the pre-images come from it, so the operator's own uncommitted edits
   * are not charged to the agent; the RULES still come from `base`, because a
   * snapshot of a dirty .gnomon/ is not a committed policy.
   */
  snapshot?: string;
  /**
   * Untracked files that already existed when the agent started, by sha256.
   * One still holding the same bytes is not the agent's work and is left out;
   * one that changed is judged like any other path.
   */
  preexisting?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

class CheckCannotRun extends Error {}

function git(cwd: string, args: string[]): Buffer {
  return gitIn(cwd, args);
}
function gitIn(cwd: string, args: string[], input?: string): Buffer {
  const r = safeGitBuffer(args, { cwd, input, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new CheckCannotRun(`git ${args[0]} could not start: ${r.error.message}`);
  if (r.status !== 0) {
    const err = r.stderr.toString("utf-8").trim().split("\n")[0] ?? "";
    throw new CheckCannotRun(`git ${args.join(" ")} failed (exit ${r.status}): ${err}`);
  }
  return r.stdout;
}
const gitText = (cwd: string, args: string[]) => git(cwd, args).toString("utf-8").trim();

/** `git diff --name-status -z` → [status, path] pairs. */
function parseNameStatus(out: Buffer): Array<{ status: string; path: string }> {
  const parts = out.toString("utf-8").split("\0").filter((p) => p.length > 0);
  const rows: Array<{ status: string; path: string }> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) rows.push({ status: parts[i]![0]!, path: parts[i + 1]! });
  return rows;
}

/**
 * gnomon's own records, which a previous `check` or session wrote into the
 * tree: the audit trail, saved sessions, spilled output, loop state. They are
 * the harness's evidence, not the agent's work, and counting them would make
 * the second `check` fail write_allow on the first one's verdict — in the
 * worktree, and again in CI once someone commits the trail. Nothing under them
 * is surface, so leaving them out cannot hide an edit to the rules.
 */
const OWN_STATE = [".gnomon-audit", ".gnomon-sessions", ".gnomon-jobs", ".gnomon-out", ".gnomon-loops", ".gnomon-inbox", ".gnomon-proposals"];

// ---------------------------------------------------------------------------
// Restore journal
// ---------------------------------------------------------------------------

/**
 * Must-fail-first rewrites source files in the tree it runs in, and when that
 * tree is the operator's worktree the files are their uncommitted work. The
 * re-run's own `finally` puts them back, but a Claude Code hook that hits its
 * timeout, or a Ctrl-C, kills the process before any finally runs — and the
 * work is gone. So the current bytes go to a journal inside the git dir first;
 * a signal restores from it, and so does the next `check` if even that was
 * missed (SIGKILL). It is deleted only after a clean restore.
 */
interface Journal {
  files: Array<{ path: string; b64: string | null }>;
}

/**
 * Under gnomon's data dir, keyed by the git dir -- not inside it. A journal in
 * `.git/` was a contained command's to write, and the next `check` restored
 * whatever it named: `{ path: "~/.bashrc", b64: … }` (fifth review).
 */
function journalPath(toplevel: string): string {
  return join(repoStateDir(gitText(toplevel, ["rev-parse", "--absolute-git-dir"])), "check-restore.json");
}

/**
 * Put back what a journal saved. Only paths inside `toplevel`, and through
 * root_fs.ts: a journal is gnomon's own, but what it names is still the
 * worktree, which a contained command may have re-pointed.
 */
function restoreJournal(path: string, toplevel: string): string[] {
  if (!existsSync(path)) return [];
  const j = JSON.parse(readFileSync(path, "utf-8")) as Journal;
  const root = resolve(toplevel);
  const restored: string[] = [];
  for (const f of j.files) {
    const rel = relative(root, resolve(f.path));
    if (!f.path || rel === "" || escapesBase(rel)) continue;
    try {
      if (f.b64 === null) {
        removeIn(root, f.path);
      } else {
        writeFileIn(root, f.path, Buffer.from(f.b64, "base64"));
      }
      restored.push(f.path);
    } catch {
      /* not restorable through a symlink or into a directory: left as found */
    }
  }
  unlinkSync(path);
  return restored;
}

async function withJournal<T>(path: string, toplevel: string, files: string[], fn: () => Promise<T>): Promise<T> {
  const j: Journal = {
    // Read without following anything (sixth review): a symlink at a source
    // path read a credentials file into the journal, and a crash restored it
    // into the tree. A path that is not a plain file is left out -- mustFailFirst
    // refuses to touch it too.
    files: files.flatMap((p) => {
      try {
        const got = readExactIn(toplevel, p);
        return [{ path: p, b64: got ? got.data.toString("base64") : null }];
      } catch {
        return [];
      }
    }),
  };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(j), { mode: 0o600 });
  const onSignal = (sig: NodeJS.Signals) => {
    try {
      restoreJournal(path, toplevel);
    } finally {
      process.exit(sig === "SIGINT" ? 130 : 143);
    }
  };
  const sigs: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const s of sigs) process.once(s, onSignal);
  try {
    return await fn();
  } finally {
    for (const s of sigs) process.removeListener(s, onSignal);
    // mustFailFirst restored the files itself; the journal is now stale.
    if (existsSync(path)) unlinkSync(path);
  }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * Where [verify] runs for `gnomon check`, and with what network: never the
 * base's word alone (sixth and seventh reviews).
 *
 * The rules are read from `--base`, and a ref is the model's to move: a
 * contained command can write `.git/refs` and point `main` at a commit whose
 * policy.toml says `exec = "off"`, `network = true`, and whose [verify]
 * command is its own. So the base may only TIGHTEN where it runs (a base
 * that says docker is contained); the mode, image and network otherwise come
 * from this machine's exec floor for the project and the live surface (the
 * working tree's, read-only to a container):
 *
 *   - mode: contained when the floor, the live surface or the base says so.
 *     The floor is read as its STRICTEST entry, whatever the role: a role
 *     named only in the base has no entry of its own, and falling back to
 *     `*` (= off) ran [verify] on the host (B3). Lost floors are contained.
 *   - image: the floor's, else the live surface's -- never the base's.
 *   - network: the live surface's, and off when the floor recorded it off
 *     (a loosening is `gnomon trust grant`'s) or the base asks for it off.
 *
 * The resolved sha is on the verdict and in the banner, and a base ref that
 * moved after a contained session began is warned about.
 */
function checkExec(
  config: GnomonConfig,
  host: { config: GnomonConfig; loaded: boolean },
  role: string,
  given: string,
  rulesRev: string,
  toplevel: string,
  verdict: CheckVerdict
): ResolvedExec {
  const warnings = (verdict.warnings ??= []);
  const fromBase = resolveExec(config, role);
  const live: ResolvedExec = host.loaded ? resolveExec(host.config, role) : { ...resolveExec(host.config), network: false };
  const { floor, lost } = governingExecFloor(host.config);
  if (lost) warnings.push(floorLossNotice(lost));
  const strict = floor ? strictestOf(floor) : undefined;

  // An exec that refuses bash -- recorded so in the floor, or declared so by
  // the live surface or the base -- refuses here too: nothing is tighter.
  const invalid = strict?.mode === "invalid" ? "(as recorded for this project)" : (live.invalid ?? fromBase.invalid);
  if (invalid !== undefined) {
    const exec: ResolvedExec = { ...live, mode: "off", network: false, invalid };
    verdict.exec = { mode: exec.mode, image: exec.image, network: exec.network };
    if (warnings.length === 0) delete verdict.warnings;
    return exec;
  }

  let mode: ResolvedExec["mode"] = "off";
  let image = live.image;
  if (strict) {
    mode = strict.mode as ResolvedExec["mode"];
    image = strict.image;
  } else if (live.mode !== "off") {
    mode = live.mode;
  } else if (fromBase.mode !== "off") {
    mode = fromBase.mode;
  }
  let network = live.network && fromBase.network;
  if (live.network && floor?.network === false) {
    network = false;
    warnings.push(
      `the live surface asks for network = true, but a contained session here ran with it off; ` +
        `[verify] runs without network until \`gnomon trust grant\` accepts it`
    );
  }
  // What an "os" sandbox may read: the live surface's, never looser than the
  // floor recorded (a base's `reads = "all"` or `read_roots = ["~"]` would
  // hand [verify] the host's files).
  let reads = live.reads;
  if (strict?.mode === "os" && strict.reads !== undefined && readsRank(reads) < readsRank(strict.reads)) {
    warnings.push(`the live surface asks for reads = ${JSON.stringify(reads)}; this project ran with ${JSON.stringify(strict.reads)}, so the check does`);
    reads = strict.reads;
  }
  const exec: ResolvedExec = { mode, image, network, reads, readRoots: live.readRoots, ...(live.loopback !== undefined ? { loopback: live.loopback } : {}) };

  const said: string[] = [];
  if (fromBase.mode !== exec.mode) said.push(`exec = "${fromBase.mode}"`);
  else if (fromBase.mode !== "off" && fromBase.image !== exec.image) said.push(`image = "${fromBase.image}"`);
  if (fromBase.network && !exec.network) said.push("network = true");
  if (said.length > 0) {
    warnings.push(
      `the rules at ${rulesRev.slice(0, 12)} ask for ${said.join(", ")}; where [verify] runs is this machine's ` +
        `and the live surface's to say, so the check runs ${exec.mode}${exec.mode === "off" ? "" : ` (${exec.image})`}` +
        `${exec.network ? " with network" : ""}`
    );
  }
  if (strict) {
    // A named ref (not a sha) that moved after the contained session began
    // may have been moved by it. The reflog is in .git and so the
    // container's too: this is a warning, the clamp above is the defence.
    if (floor && !/^[0-9a-f]{40}$/i.test(given)) {
      const at = Date.parse(floor.last ?? floor.at);
      let moved = NaN;
      try {
        moved = Number(gitText(toplevel, ["log", "-g", "-n", "1", "--format=%ct", given])) * 1000;
      } catch {
        /* no reflog for it */
      }
      if (Number.isFinite(at) && Number.isFinite(moved) && moved > at) {
        warnings.push(
          `--base ${given} moved (${new Date(moved).toISOString()}) after a contained session started here (${floor.last ?? floor.at}); ` +
            `the rules were read from ${rulesRev} -- make sure that is the commit you meant`
        );
      }
    }
  }
  if (exec.mode !== "off") {
    const why = uncontainableRootAt(dirname(host.config.gnomonDir));
    if (why) throw new CheckCannotRun(why);
  }
  verdict.exec = { mode: exec.mode, image: exec.image, network: exec.network };
  if (warnings.length === 0) delete verdict.warnings;
  return exec;
}

const posix = (p: string) => p.split(sep).join("/");

/** Decide the exit from the checks. Exported so replay re-derives it the same way. */
export function checkExit(checks: Array<Pick<CheckEntry, "id" | "status">>): 0 | 2 | 10 {
  // A failure wins over an error: the work is known to be wrong, and a caller
  // that sends it back with the findings is acting on fact. 10 alone means
  // "no verdict", which is what an error with nothing failing is.
  if (checks.some((c) => c.status === "fail")) return 2;
  if (checks.some((c) => c.status === "error")) return 10;
  // No [verify] declared: the rules may all have held, but the change was
  // never run. Fail-closed: "held, unverified" is not a verdict a gate passes.
  if (checks.some((c) => c.id === "verify" && c.status === "skipped")) return 10;
  // A run where nothing passed inspected nothing. The audit append is not an
  // inspection of the work, so it cannot be the pass that makes a verdict.
  if (!checks.some((c) => c.status === "pass" && c.id !== "audit")) return 10;
  return 0;
}

export async function runCheck(opts: CheckOptions): Promise<CheckVerdict> {
  const verdict: CheckVerdict = {
    schema: CHECK_SCHEMA,
    base: null,
    head: opts.head ?? "worktree",
    role: null,
    surface_hash: null,
    checks: [],
    exit: 10,
  };
  const cleanups: Array<() => void> = [];
  try {
    return await judge(opts, verdict, cleanups);
  } catch (err) {
    verdict.error = err instanceof Error ? err.message : String(err);
    verdict.exit = 10;
    return verdict;
  } finally {
    for (const c of cleanups.reverse()) {
      try {
        c();
      } catch {
        // A temp dir that will not delete is litter, not a verdict.
      }
    }
  }
}

async function judge(
  opts: CheckOptions,
  verdict: CheckVerdict,
  cleanups: Array<() => void>
): Promise<CheckVerdict> {
  // Both sides canonical before any path is compared. git prints the
  // toplevel's real, long path with forward slashes; the caller's directory
  // may be a symlink (macOS /var → /private/var) or an 8.3 short name
  // (Windows RUNNER~1). Measured on CI: every check refused with "the surface
  // is outside the repository" on both, over a surface that was inside it.
  const canonical = (p: string) => {
    try {
      return realpathSync.native(resolve(p));
    } catch {
      return resolve(p);
    }
  };
  const start = canonical(opts.dir ?? process.cwd());
  const toplevel = canonical(gitText(start, ["rev-parse", "--show-toplevel"]));

  // An interrupted earlier run left someone's work rewritten. Undo that before
  // reading anything, or this run would judge the half-restored tree.
  const journal = journalPath(toplevel);
  const recovered = restoreJournal(journal, toplevel);
  if (recovered.length) verdict.recovered = recovered;

  // Where the surface lives, relative to the toplevel. Usually `.gnomon`.
  const surfaceDir = (() => {
    if (opts.explicitDir) return join(start, ".gnomon");
    for (let d = start; ; d = dirname(d)) {
      if (existsSync(join(d, ".gnomon"))) return join(d, ".gnomon");
      if (d === toplevel || dirname(d) === d) return join(toplevel, ".gnomon");
    }
  })();
  const surfaceRel = posix(relative(toplevel, surfaceDir));
  if (escapesBase(surfaceRel)) {
    throw new CheckCannotRun(`the surface ${surfaceDir} is outside the repository ${toplevel}`);
  }
  const projRel = posix(dirname(surfaceRel)) === "." ? "" : posix(dirname(surfaceRel));

  const baseGiven = gitText(toplevel, ["rev-parse", "--verify", "--quiet", `${opts.base}^{commit}`]);
  const headSha = opts.head
    ? gitText(toplevel, ["rev-parse", "--verify", "--quiet", `${opts.head}^{commit}`])
    : null;
  const base = gitText(toplevel, ["merge-base", baseGiven, headSha ?? "HEAD"]);
  // The diff and the pre-images start here; the rules stay at `base`.
  const from = opts.snapshot
    ? gitText(toplevel, ["rev-parse", "--verify", "--quiet", `${opts.snapshot}^{commit}`])
    : base;
  verdict.base = from;
  if (headSha) verdict.head = headSha;

  // ── The rules, as of base ──────────────────────────────────────────────
  // As of the base the CALLER named, not the merge-base. The merge-base is
  // picked by head's history, and head is the work under judgement: a branch
  // rebuilt on an old commit, or an agent that ran `git reset --hard` to one,
  // would otherwise choose the policy that predates a tightening and be judged
  // by that. Measured before this: a write outside a tightened write_allow,
  // after a reset to the commit before the tightening, came back HELD (exit 0).
  const rulesRev = baseGiven;
  verdict.rules_rev = rulesRev;
  const baseTree = mkdtempSync(join(tmpdir(), "gnomon-check-base-"));
  cleanups.push(() => rmSync(baseTree, { recursive: true, force: true }));
  // Every entry checked before anything is written, blobs read by id
  // (surface_tree.ts, seventh review B1): a tree the model built with a `..`
  // entry made the host overwrite ~/.bashrc.
  let surfaceEntries: SurfaceEntry[];
  try {
    surfaceEntries = parseSurfaceTree(git(toplevel, ["ls-tree", "-r", "-z", rulesRev, "--", surfaceRel]), surfaceRel);
  } catch (err) {
    if (err instanceof SurfaceTreeError) throw new CheckCannotRun(`the base revision ${rulesRev.slice(0, 12)}: ${err.message}`);
    throw err;
  }
  if (surfaceEntries.length === 0) {
    throw new CheckCannotRun(
      `the base revision ${rulesRev.slice(0, 12)} has no ${surfaceRel}/ — there are no rules to judge this change by. ` +
        `Commit the surface first: the rules a change is judged by must predate it.`
    );
  }
  try {
    writeSurfaceTree(baseTree, surfaceEntries, readSurfaceBlobs((args, input) => gitIn(toplevel, args, input), surfaceEntries));
  } catch (err) {
    if (err instanceof SurfaceTreeError) throw new CheckCannotRun(`the base revision ${rulesRev.slice(0, 12)}: ${err.message}`);
    throw err;
  }
  let config: GnomonConfig;
  try {
    config = loadConfig(join(baseTree, projRel));
  } catch (err) {
    throw new CheckCannotRun(`the base surface does not load: ${err instanceof Error ? err.message : String(err)}`);
  }
  verdict.surface_hash = recomputeManifest(config.gnomonDir).surface_hash;
  // What acts on the host -- [audit] (dir, redact, attest, anchor), where
  // [verify] runs, its network, extra_roots, the timeout -- comes from the
  // live surface (read-only to a container), never the base (seventh review,
  // B2/B4: a base's `[audit.attest] sign` ran on the host). A surface that
  // appeared below a floored root is a container's to have written: its
  // host-side settings are not taken either.
  const liveDir = join(toplevel, surfaceRel);
  const host = hostSurface(liveDir, governingExecFloor(emptySurface(liveDir)).inherited === true);
  const liveConfig = host.config;

  const agent = opts.agent ?? (typeof opts.transcript === "object" ? opts.transcript.agent : undefined);
  const resolved = resolveCheckRole(config, { role: opts.role, agent });
  if ("error" in resolved) throw new CheckCannotRun(resolved.error);
  const role = resolved.role;
  verdict.role = role;
  const roleDef = config.roles[role];

  // ── The tree head is judged in ─────────────────────────────────────────
  // The worktree is judged where it stands. A named head that is what is
  // checked out (CI: `--head HEAD` on a clean checkout) is too, so the project's
  // installed dependencies are there for [verify]. Anything else gets a
  // temporary worktree, which has no node_modules/.venv and may fail [verify]
  // for that reason — said in the finding, not guessed around.
  let treeRoot = toplevel;
  let inPlace = true;
  if (headSha) {
    const current = gitText(toplevel, ["rev-parse", "HEAD"]);
    const dirty = gitText(toplevel, ["status", "--porcelain", "--untracked-files=no"]).length > 0;
    if (current !== headSha || dirty) {
      treeRoot = canonical(mkdtempSync(join(tmpdir(), "gnomon-check-head-")));
      rmSync(treeRoot, { recursive: true, force: true });
      git(toplevel, ["worktree", "add", "--detach", "--quiet", treeRoot, headSha]);
      cleanups.push(() => {
        safeGitBuffer(["worktree", "remove", "--force", treeRoot], { cwd: toplevel });
      });
      inPlace = false;
    }
  }
  const projRoot = join(treeRoot, projRel);

  // ── What changed ───────────────────────────────────────────────────────
  const auditSettings = resolveAudit(liveConfig);
  const own = [
    ...OWN_STATE.map((d) => (projRel ? `${projRel}/${d}` : d)),
    posix(relative(toplevel, auditSettings.dir)),
  ].filter((d) => d && !escapesBase(d));
  const isOwn = (p: string) => own.some((d) => p === d || p.startsWith(`${d}/`));
  const untracked = () =>
    git(toplevel, ["ls-files", "--others", "--exclude-standard", "-z"])
      .toString("utf-8")
      .split("\0")
      .filter(Boolean)
      .map((path) => ({ status: "A", path }));
  const sha256 = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
  const preexisting = opts.preexisting ?? {};
  const unchangedSinceStart = (c: { status: string; path: string }) => {
    const h = preexisting[c.path];
    if (h === undefined || c.status !== "A") return false;
    try {
      return sha256(join(toplevel, c.path)) === h;
    } catch {
      return false;
    }
  };
  const paths = (
    headSha
      ? parseNameStatus(git(toplevel, ["diff", "--name-status", "-z", "--no-renames", from, headSha]))
      : [...parseNameStatus(git(toplevel, ["diff", "--name-status", "-z", "--no-renames", from])), ...untracked()]
  ).filter((c) => !isOwn(c.path) && !unchangedSinceStart(c));

  const exec = checkExec(config, host, role, opts.base, rulesRev, toplevel, verdict);
  const ctx: ToolContext = {
    // The base's rules, with the live surface's [audit] (which paths are the
    // trail's) -- the base names none of what the host does.
    config: { ...config, config: liveConfig.config, gnomonDir: join(treeRoot, surfaceRel) },
    writeAllow: roleDef?.write_allow,
    root: projRoot,
    sandbox: resolveSandboxLevel(config),
    // The live surface's extra_roots (a base's could name ~ for the
    // container), resolved against the tree being judged.
    extraRoots: host.loaded ? resolveExtraRoots({ ...liveConfig, gnomonDir: join(treeRoot, surfaceRel) }) : [],
    exec,
    network: exec.network,
    // Nothing here asks anyone: the declared check is the surface's, and a
    // non-interactive judge has nobody to ask.
    gate: "never",
    approve: async () => false,
    timeoutMs: toolTimeoutMs(host.loaded ? liveConfig : config),
    maxOutputBytes: 32_000,
    allow: "strict",
  };
  const abs = (p: string) => join(treeRoot, p);

  // A change with no paths gives every path-based check nothing to look at,
  // and a pass over nothing is the failure this command exists to refuse. A
  // transcript still has something to say — a force-push leaves no diff — so
  // with one the path checks are skipped and check 5 decides.
  const transcript = typeof opts.transcript === "object" ? opts.transcript : null;
  const between = `${from.slice(0, 12)} and ${verdict.head === "worktree" ? "the working tree" : verdict.head.slice(0, 12)}`;
  if (paths.length === 0 && !transcript) {
    throw new CheckCannotRun(`no changes between ${between} — nothing to judge`);
  }

  if (paths.length === 0) {
    const reason = `no file changed between ${between}`;
    for (const id of ["write_allow", "surface", "verify", "must_fail_first"] as const) {
      verdict.checks.push({ id, status: "skipped", reason });
    }
  } else {
    await judgePaths();
  }

  async function judgePaths(): Promise<void> {
    // ── 1. write_allow ───────────────────────────────────────────────────
    const allow = (roleDef?.write_allow ?? []).filter((p) => p.trim().length > 0);
    if (allow.length === 0) {
      verdict.checks.push({
        id: "write_allow",
        status: "skipped",
        reason: `role "${role}" declares no write_allow — every path is allowed, so there is nothing to check`,
      });
    } else {
      const findings: Array<Record<string, unknown>> = [];
      for (const c of paths) {
        const r = writeAllowed(ctx, abs(c.path));
        if (!r.ok) findings.push({ path: c.path, change: c.status, rule: "write_allow", listed: allow.join(", ") });
      }
      verdict.checks.push({
        id: "write_allow",
        status: findings.length ? "fail" : "pass",
        inspected: paths.length,
        ...(findings.length ? { findings } : {}),
      });
    }

    // ── 2. the surface was not edited ────────────────────────────────────
    {
      const findings: Array<Record<string, unknown>> = [];
      for (const c of paths) {
        if (inSurface(ctx, abs(c.path))) findings.push({ path: c.path, change: c.status, rule: "surface" });
      }
      if (findings.length) {
        const headSurface = join(treeRoot, surfaceRel);
        let headHash: string | null = null;
        try {
          headHash = existsSync(headSurface) ? recomputeManifest(headSurface).surface_hash : null;
        } catch {
          headHash = null;
        }
        findings.push({ detail: "an agent may not edit the rules it is judged by", surface_hash_head: headHash });
      }
      verdict.checks.push({
        id: "surface",
        status: findings.length ? "fail" : "pass",
        inspected: paths.length,
        ...(findings.length ? { findings } : {}),
      });
    }

    // ── 3. [verify] on head ──────────────────────────────────────────────
    const verify = resolveVerify(config);
    let verifyPassed = false;
    if (!verify) {
      // Skipped, not an error: nothing broke, there is simply no check
      // declared. The exit stays 10 (checkExit): a gate built on `gnomon
      // check` never passes work nobody ran. Reported as an error, a verdict
      // whose rules all held read the same as a check that crashed, on every
      // commit of a project with no [verify] (the 2026-11-20 shadow test: 10
      // of 15 projects).
      verdict.checks.push({
        id: "verify",
        status: "skipped",
        reason: "the base surface declares no [verify] command, so the change was not run. Declare one in .gnomon/policy.toml.",
      });
      verdict.checks.push({ id: "must_fail_first", status: "skipped", reason: "no [verify] declared" });
      return;
    }
    const vctx = verifyContext(ctx, verify);
    // `[verify] setup` (#233): a temporary worktree has no installed
    // dependencies, which is most of what made a check fail there. Run in a
    // fresh one only: the worktree being judged in place already has its own.
    // The network opens for it only where [verify] runs on the host; under a
    // container or sandbox floor it stays as the floor left it.
    if (verify.setup && !inPlace) {
      const setup = await runVerifySetup(
        verify,
        vctx,
        (command, c) => executeTool("bash", { command }, c, new Set(["bash"])),
        { force: true }
      );
      // Said in the verdict and the trail, whatever it came to.
      if (setup) {
        verdict.setup = { command_sha256: setup.command_sha256, network: setup.network, exit: setup.exit, ok: setup.ok };
      }
      if (setup && !setup.ok) {
        verdict.checks.push({
          id: "verify",
          status: "error",
          reason: `the check could not run: [verify] setup ${setup.reason ?? "did not complete"}`,
          findings: [{ command: verify.setup, exit: setup.exit, network: setup.network, command_sha256: setup.command_sha256, output: setup.output ?? "" }],
        });
        verdict.checks.push({ id: "must_fail_first", status: "skipped", reason: "[verify] setup did not complete" });
        return;
      }
    }
    const run = (command: string) => executeTool("bash", { command }, vctx, new Set(["bash"]));
    // The report mode is additive. With no report declared, the historical
    // two-phase command-level gate below executes exactly as before.
    const reportOwnDirs = [...own, surfaceRel].map((p) => posix(relative(projRoot, abs(p)))).filter((p) => p && !escapesBase(p));
    const reportProtectedBefore = verify.report !== undefined && verify.protects ? snapshotProtected(projRoot, verify) : undefined;
    const reportHead = verify.report === undefined ? undefined : await runReportPhase(projRoot, verify, run, reportOwnDirs);
    const reportProtectedAfter = reportProtectedBefore ? snapshotProtected(projRoot, verify) : undefined;
    const out = reportHead?.out ?? await run(verify.command);
    // The same reading the loop gives (must_fail_first.ts readVerifyRun, one
    // table in verify_outcome.ts), so the two cannot drift. `verdict` is added
    // to a finding only when the surface declared a table.
    const v = readVerifyRun(out, verify);
    const tail = out.content.split("\n").slice(-20).join("\n");
    const named = verify.exit_map ? { verdict: v.verdict } : {};
    // `[verify] protects` (#234): files the check executes that the change
    // edited. The rules are the base's, so the head cannot widen the list.
    const protectedChanged: string[] = [];
    if (verify.protects) {
      for (const c of paths) {
        const rel = posix(relative(projRoot, abs(c.path)));
        let after: Buffer | null = null;
        try {
          after = c.status === "D" ? null : readFileSync(abs(c.path));
        } catch {
          after = null;
        }
        let before: Buffer | null = null;
        if (c.status !== "A") {
          try {
            before = git(toplevel, ["show", `${from}:${c.path}`]) as unknown as Buffer;
          } catch {
            before = null;
          }
        }
        if (protectedChange(verify, rel, before, after)) protectedChanged.push(rel);
      }
    }
    if (reportHead) {
      const head = evaluateReportGate(reportHead);
      const passed = head.status === "passed";
      if (reportProtectedBefore && reportProtectedAfter) {
        protectedChanged.push(...changedProtectedSnapshots(reportProtectedBefore, reportProtectedAfter).filter((p) => !protectedChanged.includes(p)));
      }
      const reportProtectionIncomplete = !!reportProtectedBefore?.truncated || !!reportProtectedAfter?.truncated;
      const weakened = passed && protectedChanged.length > 0;
      const protectionUnknown = passed && reportProtectionIncomplete && !weakened;
      const { status: _hs, reason: headReason, ...headEvidence } = head;
      const finding: Record<string, unknown> = {
        command: verify.command,
        exit: v.exit,
        verdict: weakened ? "passed_unverified" : protectionUnknown ? "unrunnable" : head.status,
        ...headEvidence,
        ...(weakened ? { protects_changed: protectedChanged } : {}),
      };
      verdict.checks.push({
        id: "verify",
        status: weakened ? "fail" : protectionUnknown ? "error" : passed ? "pass" : head.status === "unrunnable" ? "error" : "fail",
        inspected: head.verify_tests?.length ?? 0,
        ...(weakened ? { reason: `passed_unverified: the change edited ${protectedChanged.join(", ")}, which the check executes` } : protectionUnknown ? {reason:"the protected verifier snapshot was incomplete"} : headReason ? { reason: headReason } : {}),
        findings: [finding],
      });
      if (!verify.test_must_fail_first || !passed || weakened || protectionUnknown) {
        verdict.checks.push({
          id: "must_fail_first", status: "skipped",
          reason: !verify.test_must_fail_first ? "test_must_fail_first is not declared in [verify]" : "[verify] did not independently pass on head",
        });
        return;
      }

      // Compare head tests against base source pre-images, just as the turn
      // loop does. No extra original-test run is needed to classify results.
      // A deletion changes the test set too, but the hybrid still runs
      // exactly the head's tests (never recreating the deleted test).
      // An untracked report slot that was cleared for head verification is
      // output custody, not a source edit. It must not manufacture a mixed
      // test/source change. Tracked output paths are refused by the verifier.
      const reportRel = parseVerifyReportSpec(verify.report!);
      const measuredPaths = paths.filter(c => c.status !== "A" || posix(relative(projRoot, abs(c.path))) !== reportRel);
      const testChanged = measuredPaths.some(c => isTestPath(verify.test_paths, posix(relative(projRoot, abs(c.path)))));
      const sourceChanged = measuredPaths.some(c => !isTestPath(verify.test_paths, posix(relative(projRoot, abs(c.path)))));
      if (!testChanged || !sourceChanged) {
        verdict.checks.push({ id: "must_fail_first", status: "skipped",
          reason: !testChanged ? "the change touched no test" : "the change touched only tests — no other file to restore" });
        return;
      }

      let preSource: ReportPhase | undefined;
      {
        const preImages = new Map<string, PreImage>();
        let complete = true;
        // The legacy restore keeps a file's current mode and uses 0644 for
        // a deleted-file pre-image. A per-ID fail-first claim must not come
        // from the wrong executable bit or from materializing a symlink.
        const raw = git(toplevel, ["diff", "--raw", "--no-renames", "-z", from, ...(headSha ? [headSha] : [])]).toString("utf8").split("\0");
        for (let i = 0; i + 1 < raw.length && raw[i]; i += 2) {
          const rel = posix(relative(projRoot, abs(raw[i + 1]!)));
          const modes = /^:(\d{6}) (\d{6}) /.exec(raw[i]!);
          if (!modes) { complete = false; continue; }
          const [oldMode, newMode] = [modes[1], modes[2]];
          if (!["000000", "100644", "100755"].includes(oldMode!) ||
              !["000000", "100644", "100755"].includes(newMode!)) { complete = false; continue; }
          if (!isTestPath(verify.test_paths, rel) && ((oldMode !== "000000" && newMode !== "000000" && oldMode !== newMode) ||
              (oldMode === "100755" && newMode === "000000"))) complete = false;
        }
        for (const c of measuredPaths) {
          const rel = posix(relative(projRoot, abs(c.path)));
          if (escapesBase(rel) || unwritablePreImage(c.path, own)) { complete = false; continue; }
          if (c.status === "D" && isTestPath(verify.test_paths, rel)) {
            // Keep the deleted test absent. Presence in the map marks the
            // changed test set only: mustFailFirst restores non-tests.
            preImages.set(abs(c.path), null);
            continue;
          }
          if (isTestPath(verify.test_paths, rel)) {
            // A changed test is kept from head in the hybrid. It may not be
            // a symlink, special file or hardlink to mutable outside data.
            try {
              const st = lstatSync(abs(c.path));
              if (!st.isFile() || st.nlink !== 1 || realpathSync(abs(c.path)) !== abs(c.path)) { complete = false; continue; }
            } catch { complete = false; continue; }
          } else if (process.platform !== "win32") {
            // writeFileIn creates a temp file through the process umask; do
            // not claim (or attempt) an exact restore when current permissions
            // would be narrowed, or record semantics depend on special bits.
            if (c.status === "D") {
              if ((0o644 & process.umask()) !== 0) { complete = false; continue; }
            } else {
              try {
                const st = lstatSync(abs(c.path));
                if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o7000) !== 0 || (st.mode & 0o777 & process.umask()) !== 0) { complete = false; continue; }
              } catch { complete = false; continue; }
            }
          }
          preImages.set(abs(c.path), c.status === "A" ? null : git(toplevel, ["show", `${from}:${c.path}`]));
        }
        const sources = [...preImages.keys()].filter((p) => !isTestPath(verify.test_paths, posix(relative(projRoot, p))));
        if (!complete) {
          (verdict.warnings ??= []).push("A pre-image or source mode/type change, permission mismatch or unsafe changed test prevents a faithful base-source comparison; fail-first is unmeasured.");
        } else {
          // Use the same guarded restore/journal as the command-level gate;
          // capture the *actual* second report, not its process exit alone.
          let measured: ReportPhase | undefined;
          const reRun = () => mustFailFirst(projRoot, verify, preImages, async (command) => {
            const beforeProtected = verify.protects ? snapshotProtected(projRoot, verify) : undefined;
            const phase = await runReportPhase(projRoot, verify, run, reportOwnDirs);
            const afterProtected = beforeProtected ? snapshotProtected(projRoot, verify) : undefined;
            if (!(beforeProtected && afterProtected && (beforeProtected.truncated || afterProtected.truncated || changedProtectedSnapshots(beforeProtected, afterProtected).length))) measured = phase;
            return phase.out;
          });
          const mff = inPlace ? await withJournal(journal, toplevel, sources, reRun) : await reRun();
          if (mff.ran && !mff.warnings?.length) preSource = measured;
          else (verdict.warnings ??= []).push("The base-source comparison did not run or restore cleanly; test fail-first is unmeasured.");
          if (mff.warnings?.length) (verdict.warnings ??= []).push(...mff.warnings);
        }
      }
      const final = evaluateReportGate(reportHead, preSource, true);
      const { status: reportStatus, reason, ...evidence } = final;
      Object.assign(finding, evidence);
      const measured = final.verify_tests?.filter(t => t.kind !== undefined) ?? [];
      verdict.checks.push({
        id: "must_fail_first",
        status: reportStatus === "unrunnable" ? "error" : reportStatus === "passed" ? "pass" : "fail",
        inspected: measured.length,
        ...(reason ? { reason } : {}),
        ...(final.pinsNothing !== undefined ? { findings: [{ pinsNothing: final.pinsNothing }, ...measured.map(t => ({ test: t.id, ...t }))] } :
          measured.length ? { findings: measured.map(t => ({ test: t.id, ...t })) } : {}),
      });
      return;
    }
    if (v.passed && protectedChanged.length > 0) {
      verifyPassed = true; // it ran green: must-fail-first still has something to re-run
      // Green, but the change edited what the check executes: the pass says
      // nothing about the work. `fail` rather than `error`: the check ran.
      verdict.checks.push({
        id: "verify",
        status: "fail",
        inspected: 1,
        reason: `passed_unverified: the change edited ${protectedChanged.join(", ")}, which the check executes, so its pass cannot be told from a weakened check`,
        findings: [{ command: verify.command, exit: 0, verdict: "passed_unverified", protects_changed: protectedChanged }],
      });
    } else if (v.passed) {
      verifyPassed = true;
      verdict.checks.push({ id: "verify", status: "pass", inspected: 1, findings: [{ command: verify.command, exit: 0 }] });
    } else if (v.verdict === "unrunnable") {
      verdict.checks.push({
        id: "verify",
        status: "error",
        reason:
          `the check could not run (${out.summary})` +
          (inPlace ? "" : " — head was judged in a temporary worktree, which has no installed dependencies"),
        findings: [{ command: verify.command, exit: v.exit, output: tail, ...named }],
      });
    } else {
      // `failed`, and `regressed`: measured and worse. `gnomon task` records a
      // regression without handing it back to a model; a judge of someone
      // else's change has no model to hand it to, so it is a fail.
      verdict.checks.push({
        id: "verify",
        status: "fail",
        inspected: 1,
        findings: [{ command: verify.command, exit: v.exit, output: tail, ...named }],
      });
    }

    // ── 4. must-fail-first ───────────────────────────────────────────────
    if (!verify.test_must_fail_first) {
      verdict.checks.push({ id: "must_fail_first", status: "skipped", reason: "test_must_fail_first is not declared in [verify]" });
      return;
    }
    if (!verifyPassed) {
      verdict.checks.push({ id: "must_fail_first", status: "skipped", reason: "[verify] did not pass on head — nothing to re-run against" });
      return;
    }
    // Same rule as the loop: only when the change added or edited a test. A
    // deleted test is not a test written, so it is left out of the map.
    const preImages = new Map<string, PreImage>();
    const refused: string[] = [];
    for (const c of paths) {
      // Eighth review: the base is a commit the model can make, and its tree
      // can name `.git/config` or a surface other than the live one. Neither
      // is put back for the re-run, nor journalled; the verdict says so.
      const why = unwritablePreImage(c.path, own);
      if (why) {
        refused.push(`${c.path} (${why})`);
        continue;
      }
      const rel = posix(relative(projRoot, abs(c.path)));
      if (c.status === "D" && isTestPath(verify.test_paths, rel)) continue;
      preImages.set(abs(c.path), c.status === "A" ? null : git(toplevel, ["show", `${from}:${c.path}`]));
    }
    if (refused.length) {
      (verdict.warnings ??= []).push(
        `must-fail-first did not put back ${refused.join(", ")}: gnomon never writes .git/, its surface or its own state for the re-run`
      );
    }
    const sources = [...preImages.keys()].filter((p) => !isTestPath(verify.test_paths, posix(relative(projRoot, p))));
    const reRun = () =>
      mustFailFirst(projRoot, verify, preImages, (command) => executeTool("bash", { command }, vctx, new Set(["bash"])));
    const mff = inPlace ? await withJournal(journal, toplevel, sources, reRun) : await reRun();
    if (!mff.ran) {
      verdict.checks.push({ id: "must_fail_first", status: "skipped", reason: mff.reason ?? "did not run" });
    } else if (mff.pinsNothing) {
      verdict.checks.push({
        id: "must_fail_first",
        status: "fail",
        inspected: mff.tests.length,
        findings: mff.tests.map((t) => ({ test: t, detail: "passes against base sources — pins nothing" })),
      });
    } else {
      verdict.checks.push({ id: "must_fail_first", status: "pass", inspected: mff.tests.length });
    }
    // Files the re-run replaced and gnomon therefore did not put back.
    if (mff.warnings?.length) {
      const last = verdict.checks[verdict.checks.length - 1]!;
      last.reason = [last.reason, ...mff.warnings].filter(Boolean).join("; ");
    }
  }

  // ── 5. the transcript's shell commands ─────────────────────────────────
  verdict.checks.push(judgeTranscript(opts.transcript, roleDef?.bash_allow, roleDef?.bash_deny, role));

  // ── 6. the verdict goes on the trail ───────────────────────────────────
  appendVerdict(verdict, liveConfig, { agent, roleSource: resolved.source, given: { base: opts.base, head: opts.head } });

  verdict.exit = checkExit(verdict.checks);
  return verdict;
}

/**
 * Check 5: every shell command the transcript holds, put to bashPolicy — the
 * function bashTool itself calls before running anything. A command the
 * harness refused (`ran: false`) is listed but does not fail the check: the
 * rule held, by another hand.
 */
export function judgeTranscript(
  transcript: CheckOptions["transcript"],
  bashAllow: string[] | undefined,
  bashDeny: string[] | undefined,
  role: string
): CheckEntry {
  if (transcript === undefined) return { id: "bash_allow", status: "skipped", reason: "no --transcript" };
  if (typeof transcript === "string") return { id: "bash_allow", status: "error", reason: transcript };
  const allow = (bashAllow ?? []).filter((p) => p.trim());
  const deny = (bashDeny ?? []).filter((p) => p.trim());
  if (allow.length === 0 && deny.length === 0) {
    return {
      id: "bash_allow",
      status: "skipped",
      reason: `role "${role}" declares neither bash_allow nor bash_deny — every command is allowed, so there is nothing to check`,
    };
  }
  if (transcript.commands.length === 0) {
    return { id: "bash_allow", status: "skipped", reason: `the ${transcript.format} transcript holds no shell commands` };
  }
  const findings: Array<Record<string, unknown>> = [];
  let failed = 0;
  for (const c of transcript.commands) {
    const refused = bashPolicy(c.command, allow, deny);
    if (!refused) continue;
    const finding: Record<string, unknown> = {
      command: c.command.length > 200 ? `${c.command.slice(0, 200)}…` : c.command,
      rule: refused.rule,
      ...(refused.pattern ? { pattern: refused.pattern } : {}),
      ...(c.at ? { at: c.at } : {}),
    };
    if (c.truncated) finding.truncated = true;
    if (c.ran === false) finding.ran = false;
    else failed++;
    findings.push(finding);
  }
  return {
    id: "bash_allow",
    status: failed > 0 ? "fail" : "pass",
    inspected: transcript.commands.length,
    ...(findings.length ? { findings } : {}),
  };
}

/**
 * Append the verdict to gnomon's own hash-chained trail, then read it back.
 *
 * Written even when the surface has `[audit] enabled = false`, into the
 * directory [audit] names (default `.gnomon-audit/`). `enabled` gates what the
 * LOOP records — every turn, tool call and approval of a session the operator
 * did not ask to have kept, possibly with prompt text. A check verdict is none
 * of that: it is the output of a command whose whole purpose is to leave a
 * record a caller can cross-reference, it holds no model text, and a verdict
 * that exists only on stdout is one nobody can later show was given. So the
 * flag is honoured for sessions and overridden here, and both the JSON
 * (`surface_audit_enabled`) and the terminal say so.
 *
 * Chaining is forced on for the same reason: the hash IS the cross-reference.
 * The record lives in its own sealed trail (session_start, check,
 * session_end), so this never touches a session's chain, and `gnomon audit
 * verify` reads it like any other.
 */
function appendVerdict(
  verdict: CheckVerdict,
  config: GnomonConfig,
  meta: { agent?: string; roleSource: string; given: { base: string; head?: string } }
): void {
  const settings = resolveAudit(config);
  const forced = { ...settings, enabled: true, chain: true };
  const id = `check-${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  let trailPath: string | null = null;
  try {
    const trail = new AuditTrail(forced, id);
    trailPath = trail.path;
    trail.write("session_start", {
      surface_hash: verdict.surface_hash,
      harness: harnessBuild(),
      cwd: process.cwd(),
      mode: "check",
      role: verdict.role,
    });
    const reportIdsRedacted = verdict.checks.some((c) => c.findings?.some((f) =>
      (Array.isArray(f.verify_tests) && f.verify_tests.some((t: { id: string }) => redact(t.id, settings.redact) !== t.id)) ||
      (typeof f.id === "string" && typeof f.test === "string" && redact(f.id, settings.redact) !== f.id)
    ));
    const record = trail.write("check", {
      schema: CHECK_SCHEMA,
      base: verdict.base,
      head: verdict.head,
      // What the caller asked for, beside what it resolved to: a CI job that
      // passed `origin/main` should find that string in the record.
      base_given: meta.given.base,
      head_given: meta.given.head,
      role: verdict.role,
      role_source: meta.roleSource,
      agent: meta.agent,
      surface_hash: verdict.surface_hash,
      ...(verdict.setup ? { setup: verdict.setup } : {}),
      checks: verdict.checks.map((c) => ({
        id: c.id,
        status: c.status,
        reason: c.reason,
        inspected: c.inspected,
        // Paths, commands and exit codes only. Verify output is the project's
        // own test log and goes to the caller, not into the chain.
        // A transcript command goes through [audit] redact, as recorded text
        // does everywhere else: a token pasted into a curl must not be chained.
        findings: reportIdsRedacted && c.id === "must_fail_first" && c.findings?.some((f) => typeof f.id === "string" && typeof f.test === "string")
          ? [{ report_ids_redacted: true, ...(typeof c.findings?.[0]?.pinsNothing === "boolean" ? {pinsNothing: c.findings[0].pinsNothing} : {}) }]
          : c.findings?.map(({ output: _o, ...rest }) => {
              const safe: Record<string, unknown> = typeof rest.command === "string" ? { ...rest, command: redact(rest.command, settings.redact) } : rest;
              // If any identity redacts, omit the entire per-ID inventory:
              // replacement strings are not identities and can collide.
              if (reportIdsRedacted && Array.isArray(safe.verify_tests)) {
                delete safe.verify_tests;
                safe.report_ids_redacted = true;
              }
              return safe;
            }),
      })),
      exit: checkExit(verdict.checks),
    });
    trail.write("session_end", {});
    const read = verifyTrail(trailPath!, settings.attest ? { attest: settings.attest } : {});
    if (!record?.hash || !read.ok || !read.sealed) {
      verdict.checks.push({
        id: "audit",
        status: "error",
        reason: `the trail did not verify after writing (${read.problem ?? `broken at ${read.broken.join(", ")}`})`,
        findings: [{ trail: trailPath }],
      });
      return;
    }
    verdict.audit = { trail: trailPath!, seq: record.seq, hash: record.hash, surface_audit_enabled: settings.enabled };
    verdict.checks.push({
      id: "audit",
      status: "pass",
      inspected: read.records,
      findings: [{ trail: trailPath, seq: record.seq, hash: record.hash }],
    });
  } catch (err) {
    verdict.checks.push({
      id: "audit",
      status: "error",
      reason: `could not append the verdict: ${err instanceof Error ? err.message : String(err)}`,
      ...(trailPath ? { findings: [{ trail: trailPath }] } : {}),
    });
  }
}
