/**
 * gnomon-core: `gnomon guard` — deciding another harness's tool call before it runs.
 *
 * `gnomon check` judges a change after the fact. This is the same rules asked
 * one call at a time, at the moment another agent (Claude Code, opencode,
 * Cursor, anything with a pre-tool hook) is about to run a shell command,
 * write or edit a file, read one, or fetch a URL. The answer is allow, deny or
 * ask, with the rule and the reason.
 *
 * Three decisions carry the design, each on the safe side:
 *
 *   - ONE copy of each rule. The decision is `toolCallPolicy` in tools.ts,
 *     which calls the very prechecks bashTool, writeTool, editTool, readTool and
 *     webfetchTool run before they do anything, then `needsApproval`. A guard
 *     that re-implemented them would be a second policy, and the two would
 *     disagree on the first call nobody tested.
 *   - The rules come from a COMMITTED revision, never from the working tree:
 *     the base the session started at when the hook recorded one, otherwise
 *     HEAD. An agent that edits `.gnomon/` (which this refuses anyway) or
 *     commits a looser policy mid-session is still decided by the policy it
 *     was handed.
 *   - It only TIGHTENS. An `allow` means "gnomon has no objection", never "skip
 *     your own permission prompt": the adapters say nothing on allow, so the
 *     host harness's own safeguards still run. A decision gnomon cannot make
 *     (no role, no committed surface) is `ask`, never a silent allow.
 *
 * What it does not do, said plainly: it pins the decision on each tool call,
 * not the other agent's behaviour. A harness without a pre-tool hook can only
 * be judged after the fact, by `gnomon check`.
 *
 * Kept lean on purpose: it imports config, tools and audit and nothing that
 * pulls in the turn loop, because it runs once per tool call of someone
 * else's agent and its start-up time is that agent's latency.
 */

import { resolvePackageIndex } from "./sweep_knobs.js";
import { safeGitBuffer } from "./git_safe.js";
import { checkSessionFile, createExclusiveIn, ensureDirIn, repoStateDir } from "./root_fs.js";
import { hostSurface } from "./host_surface.js";
import { parseSurfaceTree, readSurfaceBlobs, SurfaceTreeError, writeSurfaceTree, type SurfaceEntry } from "./surface_tree.js";
/** For `gnomon guard install`, which writes hook files into the project. */
export { writeFileIn } from "./root_fs.js";
/** For `gnomon guard status`, which says where governance falls short of prevent. Already loaded here. */
export { loadConfig, listRoles } from "./config.js";
export { GOVERNANCE_FIX, governanceGapLine, governanceGaps, type GovernanceGaps } from "./governance.js";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  loadConfig,
  recomputeManifest,
  resolveExec,
  resolveExtraRoots,
  resolveApprovalGate,
  resolveSandboxLevel,
  type GnomonConfig,
} from "./config.js";
import { AuditTrail, redact, resolveAudit } from "./audit.js";
import {
  levelAtLeast,
  maxLevel,
  resolveLevels,
  resolveProtectedPaths,
  type GovernanceFamily,
  type GovernanceLevel,
  type GovernanceLevels,
} from "./governance.js";
import { joinWords } from "./shell.js";
import { harnessBuild } from "./build.js";
import {
  POLICY_TOOLS,
  buildToolSet,
  needsApproval,
  scratchDirs,
  toolCallPolicy,
  type PolicyDecision,
  type PolicyRule,
  type ToolContext,
} from "./tools.js";
import { resolveSandboxProfile } from "./sandbox_profile.js";

// ---------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------

export const GUARD_SCHEMA = "gnomon.guard/1";

/** A published enumeration (CONTRACTS.md §10, conformance/guard_decision.json). */
export const GUARD_DECISIONS = ["allow", "deny", "ask"] as const;
export type GuardDecisionValue = (typeof GUARD_DECISIONS)[number];

/**
 * `rule` beyond the policy rules a tool refuses with:
 *   approval    the [approval] gate would ask a person
 *   ungoverned  no `.gnomon/` above the working directory, or a tool gnomon
 *               has no pre-execution rule for: nothing to decide, allow
 *   error       the decision could not be made (no role, no committed surface)
 */
export const GUARD_RULES = [
  "tools",
  "malformed",
  "bash_deny",
  "bash_allow",
  "sudo",
  "sandbox",
  "surface",
  "record",
  "git_hooks",
  "host_hooks",
  "write_allow",
  "outside_root",
  "secret_path",
  "ci_path",
  "holdout_path",
  "network",
  "url",
  "repo_code",
  "approval",
  "ungoverned",
  "error",
] as const;
export type GuardRule = (typeof GUARD_RULES)[number];

/**
 * The tool kinds a call is decided as: gnomon's own tool names, plus `grep`
 * and `glob`, which read what they search and are decided as a read of where
 * they search (GBS-LAYER pilot: opencode's grep read `~/.ssh/id_rsa`, which
 * the guard denies to read), plus `execute`, code a harness runs itself
 * (opencode V2's Code Mode). gnomon has no such tool; an `execute` call is
 * decided as the `node -e` one-liner it is equivalent to (see decide).
 */
export const GUARD_TOOLS = [...POLICY_TOOLS, "grep", "glob", "execute"] as const;

/**
 * Host tools that are not gnomon tool kinds, and how each is classified
 * (CONTRACTS.md §10, "Other host tools"; docs/GOVERNING-OTHER-HARNESSES.md):
 *
 *   websearch  a search the host runs on a server: no URL to judge, but it
 *              reaches the network. Decided as webfetch is, without the URL
 *              rules: `[sandbox] network = false` refuses it (rule `network`)
 *              whatever the role holds; otherwise a role without webfetch
 *              is asked (rule `tools`, as `execute` without bash) and the
 *              gate asks as for webfetch. Family
 *              `network`.
 *   agent      a subagent (Claude Code Agent/Task, opencode task). It does
 *              nothing itself; every tool call the subagent makes reaches the
 *              same hook and is decided one by one. Allowed, recorded, with
 *              rule `ungoverned`, never levelled.
 *   inert      host bookkeeping with no effect outside the conversation (todo
 *              lists, a question to the person). Allowed, rule `ungoverned`.
 *
 * Anything else — an MCP tool, a tool this gnomon does not know — is
 * `ungoverned`: no rule of gnomon's can see what it does. With no
 * `[governance]` declared it is allowed, as it always was. Under a declared
 * governance it is put to a person: verdict `ask`, family null, at the
 * strictest level the surface declares for any family but `rules`, so it is
 * recorded and allowed under observe/advise and asked under prevent/enforce.
 */
export const GUARD_FOREIGN_TOOLS: Readonly<Record<string, "websearch" | "agent" | "inert">> = {
  websearch: "websearch",
  agent: "agent",
  // Claude Code (the matcher does not select these; a generic caller may send them)
  TodoWrite: "inert",
  ExitPlanMode: "inert",
  // opencode
  todowrite: "inert",
  todoread: "inert",
  question: "inert",
  invalid: "inert",
};

/** The families an ungoverned tool could reach: every family but `rules`, whose floor would pin it at prevent. */
const UNGOVERNED_REACH: readonly Exclude<GovernanceFamily, "holdout">[] = ["write", "bash", "network", "secrets", "ci"];

/** The strictest level the surface puts on any family an ungoverned tool could reach. */
export function ungovernedLevel(governance: GovernanceLevels): GovernanceLevel {
  return UNGOVERNED_REACH.map((f) => governance.levels[f]).reduce((a, b) => maxLevel(a, b));
}

type HoldoutObservation = { rule: "holdout_path"; family: "holdout"; level: "observe" | "advise"; verdict: "deny" };

export interface GuardVerdict {
  /** An independent observed would-deny, not confirmation that the requested read took place. */
  observed_holdout?: HoldoutObservation;
  schema: typeof GUARD_SCHEMA;
  decision: GuardDecisionValue;
  /** null when nothing refused or gated the call. */
  rule: GuardRule | null;
  reason: string;
  /** The gnomon tool kind the call was decided as, or what was asked for. */
  tool: string;
  role: string | null;
  /** The commit the rules were read from, full sha. */
  base: string | null;
  /** Hash of the surface at `base`: the rules this call was decided by. */
  surface_hash: string | null;
  /**
   * Present only when the rules were not read from the revision the session
   * is on: its branch changes the surface, and the rules are the default
   * branch's at the point the branch left it (trustedBase).
   */
  base_note?: string;
  /** false when there is no surface to decide by (rule "ungoverned"). */
  governed: boolean;
  /** The bash_allow / bash_deny pattern, when one decided. */
  pattern?: string;
  /** The record this decision was appended as, when the surface's [audit] is on. */
  audit?: { trail: string; seq: number; hash: string | null };
  /** Present only when no decision could be made (decision "ask", rule "error"). */
  error?: string;
  /**
   * Present only when the surface declares `[governance]` or a role
   * `governance` (CONTRACTS.md §36). `verdict` is what the rules said;
   * `decision` is what the level makes of it. Below prevent a deny or ask
   * verdict is decision `allow`: the adapters then say nothing, and the
   * host's own permission flow runs as it would without gnomon.
   */
  verdict?: GuardDecisionValue;
  family?: GovernanceFamily | null;
  level?: GovernanceLevel | null;
  /**
   * Present only when `[approval] readonly_bash = "allow"` is why the gate did
   * not ask: a bash call under on_write read as read-only (readonly_bash.ts).
   * The reason names the programs it was read as.
   */
  exempt?: "readonly_bash";
  /**
   * Present only when `[guard] broker` put an ask to a person (CONTRACTS.md
   * §10, the approval broker): `decision` is then the person's answer (allow
   * or deny), never anything gnomon decided alone. `outcome` says how it ended.
   */
  broker?: GuardBrokerOutcome;
  /** Wall time inside the decision, for the latency budget. */
  elapsed_ms: number;
}

/** How an ask the approval broker held ended. */
export interface GuardBrokerOutcome {
  /** Where the person was asked. */
  via: "dashboard" | "terminal";
  /** `approved` and `denied` are the person's; the rest are denies gnomon made for them. */
  outcome: "approved" | "denied" | "timeout" | "unreachable";
  /** Whole seconds the hook held the call. */
  waited_s: number;
}

/**
 * The process exit for a verdict: 0 allow, 2 deny, 3 ask, 10 no decision.
 * Chosen so a hook that only reads exit codes gets the right meaning from the
 * existing contract: 2 is `refused_by_model`'s "something said no", 3 is
 * `refused_by_gate`, 10 is "could not run".
 */
export function guardExit(decision: GuardDecisionValue, errored = false): 0 | 2 | 3 | 10 {
  if (errored) return 10;
  return decision === "deny" ? 2 : decision === "ask" ? 3 : 0;
}

/** One proposed tool call, in gnomon's own tool names and argument names. */
export interface GuardCall {
  tool: string;
  input: Record<string, unknown>;
}

export interface GuardRequest {
  /** Where the other agent is working; `.gnomon/` is found from here. */
  cwd: string;
  /**
   * The host's project root, when it names one: Claude Code's
   * CLAUDE_PROJECT_DIR, Cursor's workspace root, opencode's directory. Where
   * `.gnomon/` is found when `cwd` is in no governed project: a host shell
   * that an earlier `cd` moved out of the project, or into a repository
   * nested in it. Without it such a call was "ungoverned" and allowed, so one
   * approved `cd /tmp` turned the guard off for the rest of the session.
   */
  project?: string;
  call: GuardCall;
  /** The revision to read the rules from. Default: the session's recorded base, else HEAD. */
  base?: string;
  role?: string;
  /** The other harness's agent name, mapped to a role by [check.roles]. */
  agent?: string;
  /** The other harness's session id: names the audit trail and the recorded base. */
  session?: string;
  /** Which adapter asked: claude-code, opencode, cursor, generic. Recorded only. */
  harness?: string;
  /** The host's own name for the tool (`Bash`, `mcp__github__create_issue`). Recorded only. */
  hostTool?: string;
  /** The host's id for this tool call (Claude Code `tool_use_id`, opencode `id`). Recorded only, under [governance]. */
  callId?: string;
  /**
   * The base the calling harness saw its session start at (the opencode
   * plugin reads HEAD when it is loaded). Used, and recorded, only when the
   * session has no recorded base yet: the first call of a session the
   * harness started before it, so a commit in between does not move it.
   */
  sessionBase?: string;
  /**
   * Set when the host cannot put an `ask` to a person and would run the call
   * instead (Claude Code under bypassPermissions): why. An ask becomes a deny
   * with this said first.
   */
  askUnanswerable?: string;
  /** The host's own permission mode, as its payload named it. Recorded only. */
  hostMode?: string;
  /**
   * The approval broker (cli guard_broker.ts): called with an `ask` verdict, on
   * a host that cannot ask, before the decision is recorded. It returns the
   * person's answer or a deny with why; the record then carries it. Never
   * called for a call gnomon could not decide (rule "error").
   */
  broker?: (v: GuardVerdict, call: GuardCall) => Promise<{ decision: "allow" | "deny"; reason: string; broker: GuardBrokerOutcome }>;
}

// ---------------------------------------------------------------------------
// Role
// ---------------------------------------------------------------------------

/**
 * Which role a foreign agent's work is judged as. Shared by `check` and
 * `guard`, so a call and the change it was part of are judged as one role.
 *
 * `--role` wins. Otherwise the surface's `[check.roles]` maps the harness's
 * agent name to a role. Neither → refuse: guessing a role would pick whose
 * rules apply, which is the one thing a governance check may not do itself.
 */
export function resolveCheckRole(
  config: GnomonConfig,
  given: { role?: string; agent?: string }
): { role: string; source: string } | { error: string } {
  const declared = Object.keys(config.roles ?? {});
  const known = (r: string) => declared.includes(r);
  if (given.role) {
    return known(given.role)
      ? { role: given.role, source: "--role" }
      : { error: `--role ${given.role} is not a role in the base surface (declared: ${declared.join(", ") || "none"})` };
  }
  const map = ((config.policy as { check?: { roles?: Record<string, unknown> } }).check?.roles ?? {}) as Record<
    string,
    unknown
  >;
  if (!given.agent) {
    return {
      error:
        "no role: pass --role <role>, or --agent <name> with a [check.roles] entry in .gnomon/policy.toml " +
        "mapping that agent to a role. A role is never guessed.",
    };
  }
  const mapped = map[given.agent];
  if (typeof mapped !== "string" || !mapped) {
    const names = Object.keys(map);
    return {
      error:
        `agent "${given.agent}" has no entry in [check.roles] of the base surface` +
        (names.length ? ` (mapped: ${names.join(", ")})` : " (the table is empty or absent)") +
        `. Add \`${given.agent} = "<role>"\` there, or pass --role.`,
    };
  }
  return known(mapped)
    ? { role: mapped, source: `[check.roles] ${given.agent}` }
    : { error: `[check.roles] maps "${given.agent}" to "${mapped}", which is not a role in the base surface` };
}

// ---------------------------------------------------------------------------
// Where the rules are
// ---------------------------------------------------------------------------

class GuardCannotDecide extends Error {}

const posix = (p: string) => p.split(sep).join("/");

function canonical(p: string): string {
  try {
    return realpathSync.native(resolve(p));
  } catch {
    return resolve(p);
  }
}

/** A session id is a file name here; anything else is refused, not escaped. */
export const safeSessionId = (id: unknown): string | null =>
  typeof id === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : null;

interface Located {
  /** The directory holding `.gnomon/` in the live tree. */
  project: string;
  /** The git toplevel. */
  toplevel: string;
  /** The repository's git dir (a linked worktree's own). */
  gitDir: string;
  /** `.gnomon` relative to the toplevel, posix. */
  surfaceRel: string;
}

/**
 * Find `.gnomon/` and the repository from the filesystem alone. A git spawn
 * costs milliseconds this path is short of, and the walk is what `git` itself
 * does. Null when there is no surface between here and the repository root:
 * not governed.
 */
function locate(cwd: string): Located | null {
  let project: string | null = null;
  for (let d = canonical(cwd); ; d = dirname(d)) {
    if (!project && existsSync(join(d, ".gnomon"))) project = d;
    const dotGit = join(d, ".git");
    if (existsSync(dotGit)) {
      if (!project) return null;
      let gitDir = dotGit;
      try {
        if (!statSync(dotGit).isDirectory()) {
          // A linked worktree or submodule: `.git` is a file naming the dir.
          const m = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(dotGit, "utf-8"));
          if (!m) return null;
          gitDir = canonical(isAbsolute(m[1]!) ? m[1]! : join(d, m[1]!));
        }
      } catch {
        return null;
      }
      return { project, toplevel: d, gitDir, surfaceRel: posix(relative(d, join(project, ".gnomon"))) };
    }
    if (dirname(d) === d) return null;
  }
}

function git(cwd: string, args: string[], input?: string): Buffer {
  const r = safeGitBuffer(args, { cwd, input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new GuardCannotDecide(`git ${args[0]} could not start: ${r.error.message}`);
  if (r.status !== 0) {
    const err = r.stderr.toString("utf-8").trim().split("\n")[0] ?? "";
    throw new GuardCannotDecide(`git ${args.join(" ")} failed (exit ${r.status}): ${err}`);
  }
  return r.stdout;
}

/**
 * The base the rules are read from, for a session: the HEAD a Claude Code
 * SessionStart hook recorded (`gnomon check --hook session-start`), else the
 * one this guard recorded at the session's first call. First call wins, so a
 * later commit to `.gnomon/` does not loosen the rules mid-session.
 */
function sessionBase(where: Located, session: string): string | null {
  const recorded = checkSessionFile(where.gitDir, session);
  // This guard's own record first: it is the base the first call settled
  // (trustedBase applied), so later calls need no git beyond rulesAt's.
  for (const f of [join(repoStateDir(where.gitDir), "guard", "sessions", `${session}.json`), recorded]) {
    try {
      const head = (JSON.parse(readFileSync(f, "utf-8")) as { head?: unknown }).head;
      if (typeof head === "string" && /^[0-9a-f]{40,64}$/.test(head)) return head;
    } catch {
      // absent or unreadable: try the next
    }
  }
  return null;
}

/** git in `cwd`, trimmed stdout, or null on any failure. Never throws. */
function gitTry(cwd: string, args: string[]): string | null {
  const r = safeGitBuffer(args, { cwd });
  return r.error || r.status !== 0 ? null : r.stdout.toString("utf-8").trim() || null;
}

/**
 * The branch the repository's reviewed policy lives on: origin's HEAD, else a
 * local `main` or `master`. Null when there is none to compare against.
 */
function defaultBranch(toplevel: string): string | null {
  const remote = gitTry(toplevel, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
  if (remote) return remote;
  for (const b of ["main", "master"]) {
    if (gitTry(toplevel, ["rev-parse", "--verify", "-q", `refs/heads/${b}^{commit}`])) return b;
  }
  return null;
}

/**
 * Which revision's rules govern a session that named none (2026-11-17
 * review: "a PR changes approval or sandbox defaults ... the patch weakens the
 * conditions under which the patch is processed").
 *
 * `rev` (a session's start, or HEAD) when its `.gnomon/` is the default
 * branch's at the point the branch left it -- the common case, and every
 * commit on the default branch itself. When the branch changes `.gnomon/`,
 * the rules are that branch point's: a change to the policy governs once it
 * is merged where it is reviewed, not on the branch that proposes it. A
 * branch that introduces `.gnomon/` has no earlier policy and keeps its own.
 * `--base <rev>` (req.base) chooses explicitly and skips this.
 */
function trustedBase(where: Located, rev: string): { rev: string; note?: string } {
  const head = gitTry(where.toplevel, ["rev-parse", "--verify", "-q", `${rev}^{commit}`]);
  if (!head) return { rev };
  const def = defaultBranch(where.toplevel);
  if (!def) return { rev: head };
  const fork = gitTry(where.toplevel, ["merge-base", head, def]);
  if (!fork || fork === head) return { rev: head };
  const mine = gitTry(where.toplevel, ["rev-parse", "-q", "--verify", `${head}:${where.surfaceRel}`]);
  const theirs = gitTry(where.toplevel, ["rev-parse", "-q", "--verify", `${fork}:${where.surfaceRel}`]);
  if (!theirs || mine === theirs) return { rev: head };
  return {
    rev: fork,
    note:
      `this branch changes ${where.surfaceRel}/ from ${def}; calls are decided by ${def}'s rules at ` +
      `${fork.slice(0, 12)} until the change is merged there (--base HEAD decides by the branch's own)`,
  };
}

function sessionBaseNote(where: Located, session: string): string | undefined {
  try {
    const f = join(repoStateDir(where.gitDir), "guard", "sessions", `${session}.json`);
    const note = (JSON.parse(readFileSync(f, "utf-8")) as { note?: unknown }).note;
    return typeof note === "string" ? note : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The default branch and its tip from git's files: `refs/remotes/origin/HEAD`
 * (a symbolic ref git writes as a loose file), else a local main or master.
 * `tip` is "none" when there is none -- which git would say too. Null when the
 * files cannot say (an unreadable git dir): trustedBase asks git.
 */
function defaultTipFromFiles(where: Located): { tip: string } | null {
  try {
    const common = commonDir(where);
    const originHead = join(common, "refs", "remotes", "origin", "HEAD");
    if (existsSync(originHead)) {
      const ref = /^ref: (refs\/[^\s]+)$/.exec(readFileSync(originHead, "utf-8").trim())?.[1];
      const tip = ref ? refCommit(where, ref) : null;
      return tip ? { tip } : null;
    }
    for (const b of ["main", "master"]) {
      const tip = refCommit(where, `refs/heads/${b}`);
      if (tip) return { tip };
    }
    return { tip: "none" };
  } catch {
    return null;
  }
}

/**
 * trustedBase, remembered per (commit, default branch tip) in the repository's
 * guard state: both are read from git's files, so a call whose answer is
 * known starts no git process (the guard's per-call budget). Either moving --
 * a new commit, the default branch advancing or the branch being merged --
 * is a new key.
 */
function trustedBaseCached(where: Located, rev: string): { rev: string; note?: string } {
  const commit = /^[0-9a-f]{40}$/.test(rev) ? rev : rev === "HEAD" ? headCommit(where) : null;
  const def = commit ? defaultTipFromFiles(where) : null;
  const memo = commit && def ? join(repoStateDir(where.gitDir), "guard", "bases", `${commit}-${def.tip}.json`) : null;
  if (memo) {
    try {
      const m = JSON.parse(readFileSync(memo, "utf-8")) as { rev?: unknown; note?: unknown };
      if (typeof m.rev === "string" && /^[0-9a-f]{40,64}$/.test(m.rev)) {
        return { rev: m.rev, ...(typeof m.note === "string" ? { note: m.note } : {}) };
      }
    } catch {
      // not remembered yet
    }
  }
  const out = trustedBase(where, rev);
  if (memo && /^[0-9a-f]{40,64}$/.test(out.rev)) {
    try {
      mkdirSync(dirname(memo), { recursive: true });
      writeFileSync(memo, JSON.stringify(out));
    } catch {
      // a read-only git dir: every call asks git, which is only slower
    }
  }
  return out;
}

function recordSessionBase(where: Located, session: string, head: string, note?: string): void {
  const f = join(repoStateDir(where.gitDir), "guard", "sessions", `${session}.json`);
  if (existsSync(f)) return;
  try {
    mkdirSync(dirname(f), { recursive: true });
    // wx: two first calls racing must not both write; the loser keeps the winner's.
    writeFileSync(f, JSON.stringify({ head, started: new Date().toISOString(), ...(note ? { note } : {}) }), { flag: "wx" });
  } catch {
    // Either the other call won, or the git dir is read-only: the next call
    // reads HEAD again, which is what a missing record means anyway.
  }
}

interface Rules {
  base: string;
  config: GnomonConfig;
  surfaceHash: string;
}

/**
 * The surface as committed at `rev`, loaded. Materialised once per tree into
 * `<git dir>/gnomon-guard/rules/<tree sha>/`, so a session's hundredth call
 * costs one `git rev-parse` and a config load, not a checkout. Keyed by the
 * TREE, so two commits with the same `.gnomon/` share one copy, and an edit
 * to it is a new key rather than a stale cache.
 */
function rulesAt(where: Located, rev: string): Rules {
  const resolved = resolveFromCache(where, rev);
  let out: string[];
  try {
    out =
      resolved ??
      git(where.toplevel, ["rev-parse", `${rev}^{commit}`, `${rev}:${where.surfaceRel}`])
        .toString("utf-8")
        .trim()
        .split("\n");
  } catch {
    // Say which half failed: no such revision, or no surface in it.
    const commit = safeGitBuffer(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { cwd: where.toplevel });
    if (commit.status !== 0) throw new GuardCannotDecide(`the base revision "${rev}" does not exist in this repository`);
    throw new GuardCannotDecide(
      `the base revision ${commit.stdout.toString().trim().slice(0, 12)} has no ${where.surfaceRel}/ — ` +
        `there are no committed rules to decide by. Commit the surface first: the rules a call is decided by must predate it.`
    );
  }
  const [base, tree] = out as [string, string];
  if (!resolved) rememberTree(where, base, tree);
  const cacheRoot = join(repoStateDir(where.gitDir), "guard", "rules");
  const dir = join(cacheRoot, tree);
  const metaFile = join(dir, "meta.json");
  if (!existsSync(metaFile)) materialise(where, tree, cacheRoot, dir);
  const surfaceHash = (JSON.parse(readFileSync(metaFile, "utf-8")) as { surface_hash: string }).surface_hash;
  let config: GnomonConfig;
  try {
    config = loadConfig(dir);
  } catch (err) {
    throw new GuardCannotDecide(`the base surface does not load: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { base, config, surfaceHash };
}

// A commit never changes, so which tree its `.gnomon/` is can be remembered
// for good. With that, and HEAD read from the git dir's files the way git
// reads them, a session's later calls spawn no process at all — the spawn
// was a third of the decision's time, measured. Anything this does not
// recognise (a symbolic ref it cannot follow, an absent entry) falls back to
// `git rev-parse`, never to a guess.

const treeMemo = (where: Located, commit: string) =>
  join(repoStateDir(where.gitDir), "guard", "commits", `${commit}-${createHash("sha256").update(where.surfaceRel).digest("hex").slice(0, 12)}`);

function rememberTree(where: Located, commit: string, tree: string): void {
  try {
    mkdirSync(dirname(treeMemo(where, commit)), { recursive: true });
    writeFileSync(treeMemo(where, commit), tree);
  } catch {
    // A read-only git dir: every call asks git, which is only slower.
  }
}

/** HEAD's commit from the git dir's files, or null when it takes git to say. */
function headCommit(where: Located): string | null {
  try {
    const head = readFileSync(join(where.gitDir, "HEAD"), "utf-8").trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref: (refs\/[^\s]+)$/.exec(head)?.[1];
    if (!ref) return null;
    return refCommit(where, ref);
  } catch {
    return null;
  }
}

function commonDir(where: Located): string {
  const commondir = join(where.gitDir, "commondir");
  return existsSync(commondir) ? resolve(where.gitDir, readFileSync(commondir, "utf-8").trim()) : where.gitDir;
}

/** A ref's commit from the git dir's files (loose, then packed), or null when it takes git to say. */
function refCommit(where: Located, ref: string): string | null {
  try {
    const common = commonDir(where);
    for (const dir of [where.gitDir, common]) {
      const loose = join(dir, ref);
      if (existsSync(loose)) {
        const sha = readFileSync(loose, "utf-8").trim();
        return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
      }
    }
    const packed = join(common, "packed-refs");
    if (existsSync(packed)) {
      for (const line of readFileSync(packed, "utf-8").split("\n")) {
        const [sha, name] = line.split(" ");
        if (name === ref && sha && /^[0-9a-f]{40}$/.test(sha)) return sha;
      }
    }
  } catch {
    // unreadable: let git answer
  }
  return null;
}

function resolveFromCache(where: Located, rev: string): [string, string] | null {
  const commit = /^[0-9a-f]{40}$/.test(rev) ? rev : rev === "HEAD" ? headCommit(where) : null;
  if (!commit) return null;
  try {
    const tree = readFileSync(treeMemo(where, commit), "utf-8").trim();
    return /^[0-9a-f]{40}$/.test(tree) ? [commit, tree] : null;
  } catch {
    return null;
  }
}

function materialise(where: Located, tree: string, cacheRoot: string, dir: string): void {
  // ls-tree for the paths and blob ids, one cat-file --batch for every blob:
  // two spawns whatever the size of the surface. Every entry is checked
  // before anything is written (surface_tree.ts, seventh review): a tree the
  // model built with a `..` entry wrote outside the cache.
  let entries: SurfaceEntry[];
  let bodies: Buffer[];
  try {
    entries = parseSurfaceTree(git(where.toplevel, ["ls-tree", "-r", "-z", tree]), "");
    bodies = readSurfaceBlobs((args, input) => git(where.toplevel, args, input), entries);
  } catch (err) {
    if (err instanceof SurfaceTreeError) throw new GuardCannotDecide(err.message);
    throw err;
  }
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
  mkdirSync(join(tmp, ".gnomon"), { recursive: true });
  try {
    writeSurfaceTree(join(tmp, ".gnomon"), entries, bodies);
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw new GuardCannotDecide(err instanceof Error ? err.message : String(err));
  }
  const surface_hash = recomputeManifest(join(tmp, ".gnomon")).surface_hash;
  writeFileSync(join(tmp, "meta.json"), JSON.stringify({ surface_hash, tree }));
  mkdirSync(cacheRoot, { recursive: true });
  try {
    renameSync(tmp, dir);
  } catch {
    // A parallel call materialised the same tree first; theirs is identical.
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * For `gnomon guard status` and `install`: where this repository's surface,
 * toplevel and gnomon state are, from the filesystem alone. Null when no
 * `.gnomon/` governs `cwd`.
 */
export function guardRepo(cwd: string): { project: string; toplevel: string; stateDir: string } | null {
  const where = locate(cwd);
  if (!where) return null;
  return { project: where.project, toplevel: where.toplevel, stateDir: join(repoStateDir(where.gitDir), "guard") };
}

/** A file as committed at HEAD (path relative to the toplevel), or null when HEAD has none. */
export function committedAtHead(toplevel: string, rel: string): Buffer | null {
  const r = safeGitBuffer(["cat-file", "blob", `HEAD:${rel.split(sep).join("/")}`], { cwd: toplevel, maxBuffer: 16 * 1024 * 1024 });
  return r.status === 0 && !r.error ? r.stdout : null;
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

/**
 * Decide one tool call against the repository's committed rules.
 *
 * Never throws: a decision that cannot be made comes back as `ask` with
 * rule "error" and the reason, so a hook built on this cannot fail open.
 */
export async function guardToolCall(req: GuardRequest): Promise<GuardVerdict> {
  const started = performance.now();
  const v: GuardVerdict = {
    schema: GUARD_SCHEMA,
    decision: "ask",
    rule: "error",
    reason: "",
    tool: req.call.tool,
    role: null,
    base: null,
    surface_hash: null,
    governed: true,
    elapsed_ms: 0,
  };
  const done = () => {
    v.elapsed_ms = Math.round((performance.now() - started) * 100) / 100;
    return v;
  };
  try {
    // The working directory first: a session that moved into another governed
    // project is judged by that project's rules. Only when it is in none is
    // the host's own project root asked, so a `cd` out of the project (or into
    // a repository nested in it) never makes a call ungoverned.
    const where = locate(req.cwd) ?? (req.project ? locate(req.project) : null);
    if (!where) {
      Object.assign(v, {
        decision: "allow",
        rule: "ungoverned",
        governed: false,
        reason:
          `no .gnomon/ between ${req.cwd} and the repository root` +
          (req.project && req.project !== req.cwd ? ` (nor above the host's project ${req.project})` : "") +
          ` — this project is not governed by gnomon`,
      });
      return done();
    }
    const session = req.session ? safeSessionId(req.session) : null;
    // Liveness first: whatever the decision turns out to be, this host
    // session reached the guard (CONTRACTS.md §44).
    recordLiveness(where, req, session);
    const hinted = typeof req.sessionBase === "string" && /^[0-9a-f]{40,64}$/.test(req.sessionBase) ? req.sessionBase : null;
    const recorded = !req.base && session ? sessionBase(where, session) : null;
    let rev = req.base ?? recorded ?? hinted ?? "HEAD";
    if (!req.base && !recorded) {
      const trusted = trustedBaseCached(where, rev);
      rev = trusted.rev;
      if (trusted.note) v.base_note = trusted.note;
    } else if (recorded && !req.base) {
      // A session whose first call fell back to its branch point says so on
      // every call, not only the first.
      const note = sessionBaseNote(where, session!);
      if (note) v.base_note = note;
    }
    const rules = rulesAt(where, rev);
    v.base = rules.base;
    v.surface_hash = rules.surfaceHash;
    if (session && !req.base) recordSessionBase(where, session, rules.base, v.base_note);

    const resolved = resolveCheckRole(rules.config, { role: req.role, agent: req.agent });
    if ("error" in resolved) throw new GuardCannotDecide(resolved.error);
    v.role = resolved.role;

    const policy = (GUARD_TOOLS as readonly string[]).includes(req.call.tool)
      ? await decide(rules.config, resolved.role, { ...where, cwd: req.cwd }, req.call)
      : decideForeign(rules.config, resolved.role, where, req.call);
    v.decision = policy.decision;
    v.rule = policy.rule;
    v.reason = policy.reason;
    if (policy.pattern) v.pattern = policy.pattern;
    if ("exempt" in policy && policy.exempt === "readonly_bash") v.exempt = policy.exempt;
    if (policy.verdict) {
      v.verdict = policy.verdict;
      v.family = policy.family ?? null;
      v.level = policy.level ?? null;
    }
    if ("observed_holdout" in policy && policy.observed_holdout) {
      v.observed_holdout = policy.observed_holdout;
    } else if (policy.rule !== "holdout_path" && "levelled" in policy) {
      const hit = policy.levelled?.find((h) => h.rule === "holdout_path");
      if (hit && (hit.level === "observe" || hit.level === "advise"))
        v.observed_holdout = { rule: "holdout_path", family: "holdout", level: hit.level, verdict: "deny" };
    }
    unanswerable(v, req);
    if (v.decision === "ask" && req.broker) {
      const asked = await req.broker({ ...v }, req.call);
      v.decision = asked.decision;
      v.reason = asked.reason;
      v.broker = asked.broker;
    }
    appendDecision(v, where, req, session);
    return done();
  } catch (err) {
    v.decision = "ask";
    v.rule = "error";
    v.error = err instanceof Error ? err.message : String(err);
    v.reason = `gnomon could not decide this call, so a person should: ${v.error}`;
    unanswerable(v, req);
    return done();
  }
}

/** An ask the host would run unasked is a deny (GuardRequest.askUnanswerable). */
function unanswerable(v: GuardVerdict, req: GuardRequest): void {
  if (v.decision !== "ask" || !req.askUnanswerable) return;
  v.decision = "deny";
  v.reason = `${req.askUnanswerable} What a person would have been asked: ${v.reason}`;
}

/** The ToolContext the loop would build for this role, pointed at the live tree. */
function contextFor(
  config: GnomonConfig,
  role: string,
  where: { project: string; cwd?: string }
): { ctx: ToolContext; offered: Set<string>; governance: GovernanceLevels | undefined } {
  // The rules are the committed ones; every PATH resolves in the live tree,
  // which is where the other agent's call would land.
  const live: GnomonConfig = { ...config, gnomonDir: join(where.project, ".gnomon") };
  const roleDef = config.roles[role];
  // The committed revision's levels, like its rules. A value outside the
  // enumeration throws, and guardToolCall turns that into ask / error.
  const governance = resolveLevels(config, role);
  // The committed revision's protected-path lists, beside its levels: absent
  // with them. A list of the wrong shape throws, like a level.
  const protectedPaths = resolveProtectedPaths(config, governance);
  const container = resolveSandboxProfile(config) === "container";
  const ctx: ToolContext = {
    ...(governance ? { governance } : {}),
    ...(protectedPaths ? { protectedPaths } : {}),
    config: live,
    bashAllow: roleDef?.bash_allow,
    bashDeny: roleDef?.bash_deny,
    writeAllow: roleDef?.write_allow,
    root: where.project,
    // The host's shell starts the line here, not necessarily at the root: an
    // earlier `cd` moves it. `[approval] readonly_bash` reads git as
    // read-only only when this is the project's own repository; unknown
    // (null) never is.
    bashCwd: where.cwd ?? null,
    sandbox: resolveSandboxLevel(config),
    // `[sandbox] profile = "container"` (sandbox_profile.ts), as the loop
    // reads it: the network follows the container, and the file tools may
    // use the system temp directories.
    ...(container
      ? { extraRoots: [...resolveExtraRoots(live), ...scratchDirs()], network: true, containerNative: true }
      : {
          extraRoots: resolveExtraRoots(live),
          network: (config.policy?.sandbox as { network?: boolean } | undefined)?.network,
        }),
    exec: resolveExec(config, role),
    // `[sandbox] allow_package_index` (sweep_knobs.ts), as the loop reads it.
    ...((hosts) => (hosts.length > 0 ? { packageIndex: hosts } : {}))(resolvePackageIndex(config)),
    gate: resolveApprovalGate(config),
    // Nothing is ever asked from here: `ask` is the answer, not a prompt.
    approve: async () => false,
    timeoutMs: 0,
    maxOutputBytes: 0,
    // Another harness has no /allow: its agent may never edit the surface.
    allow: "strict",
  };
  const offered = new Set(buildToolSet(config, role).schemas.map((s) => s.function.name));
  return { ctx, offered, governance };
}

/**
 * The decision `toolCallPolicy` makes in the loop's context for this role.
 * Exported so a test can put the same call to this and to the loop and compare.
 */
export async function decide(
  config: GnomonConfig,
  role: string,
  where: { project: string; cwd?: string },
  call: GuardCall
): Promise<PolicyDecision> {
  const { ctx, offered } = contextFor(config, role, where);
  if (call.tool === "execute") return decideExecute(call, ctx, offered);
  // Host path arguments may be relative to a nested working directory, unlike the native
  // root-based file tools. Canonicalize just this opt-in surface, before *all* path rules.
  if (ctx.protectedPaths?.holdout?.length && ["read", "write", "edit", "grep", "glob"].includes(call.tool) && where.cwd) {
    const path = call.input.path;
    const search = call.tool === "grep" || call.tool === "glob";
    // A blank search scope deliberately means cwd. A missing file operand is never cwd.
    // Leave invalid file inputs intact for the shared native structural check.
    if ((typeof path === "string" && (search || !!path.trim())) || (search && path === undefined)) {
      const raw = typeof path === "string" && path.trim() ? path : ".";
      const expanded = raw === "~" || raw.startsWith("~/") ? join(homedir(), raw.slice(1)) : raw;
      call = { ...call, input: { ...call.input, path: resolve(where.cwd, expanded) } };
    }
  }
  // `grep` and `glob` read what they search: a role that holds read may
  // search, with or without the tool itself (tools.ts searchPrecheck).
  if ((call.tool === "grep" || call.tool === "glob") && !offered.has(call.tool) && offered.has("read")) {
    return toolCallPolicy(call.tool, call.input, ctx, new Set([...offered, call.tool]));
  }
  return toolCallPolicy(call.tool, call.input, ctx, offered);
}

/** A decision on a host tool gnomon has no tool kind for (GUARD_FOREIGN_TOOLS). */
export interface ForeignDecision {
  observed_holdout?: HoldoutObservation;
  decision: GuardDecisionValue;
  rule: GuardRule | null;
  reason: string;
  pattern?: string;
  verdict?: GuardDecisionValue;
  family?: GovernanceFamily | null;
  level?: GovernanceLevel | null;
}

/**
 * Decide a call to a host tool that is not one of GUARD_TOOLS: a web search,
 * a subagent, host bookkeeping, or an ungoverned tool (MCP, unknown). Exported
 * for tests; see GUARD_FOREIGN_TOOLS for the classes.
 */
export function decideForeign(
  config: GnomonConfig,
  role: string,
  where: { project: string },
  call: GuardCall
): ForeignDecision {
  const { ctx, offered, governance } = contextFor(config, role, where);
  const cls = Object.prototype.hasOwnProperty.call(GUARD_FOREIGN_TOOLS, call.tool) ? GUARD_FOREIGN_TOOLS[call.tool] : undefined;
  const level = (said: ForeignDecision, family: GovernanceFamily | null, at: GovernanceLevel | null): ForeignDecision => {
    if (!governance) return said;
    const levelled = said.decision !== "allow" && family !== null && at !== null && !levelAtLeast(at, "prevent");
    return {
      ...said,
      decision: levelled ? "allow" : said.decision,
      reason: levelled ? `[governance] ${family} = "${at}": recorded, not applied. ${said.reason}` : said.reason,
      verdict: said.decision,
      family,
      level: at,
    };
  };
  const opaqueHoldout = ctx.protectedPaths?.holdout?.length && (cls === "agent" || !cls)
    ? level({ decision: "deny", rule: "holdout_path",
      reason: "Refused: this host tool does not expose a bounded read scope for protected evaluation material." },
      "holdout", governance?.levels.holdout ?? "enforce") : undefined;
  // A weaker observed verdict does not replace an independent higher-priority ask.
  if (opaqueHoldout?.decision === "deny" || (opaqueHoldout && cls === "agent")) return opaqueHoldout;
  if (cls === "agent") {
    return level(
      {
        decision: "allow",
        rule: "ungoverned",
        reason: "a subagent does nothing itself: each tool call it makes reaches this hook and is decided on its own",
      },
      null,
      null
    );
  }
  if (cls === "inert") {
    return level({ decision: "allow", rule: "ungoverned", reason: `"${call.tool}" has no effect outside the conversation` }, null, null);
  }
  if (cls === "websearch") {
    const net = governance ? governance.levels.network : null;
    // network = false first: a declared no-network surface refuses the search
    // whatever the role holds — the less-privileged role must not get the
    // weaker (approvable) answer.
    if (ctx.network === false) {
      return level(
        {
          decision: "deny",
          rule: "network",
          reason: "Refused: .gnomon/policy.toml sets [sandbox] network = false, so tools may not reach the network, and a web search does.",
        },
        "network",
        net
      );
    }
    if (!offered.has("webfetch")) {
      // As `execute` for a role without bash: put to a person, not refused —
      // a search reads. Reached only where the network is allowed.
      return level(
        {
          decision: "ask",
          rule: "tools",
          reason: "A web search reaches the network as webfetch does, and this role was not given webfetch. A person decides whether it may run.",
        },
        null,
        null
      );
    }
    if (needsApproval("webfetch", ctx.gate)) {
      return level({ decision: "ask", rule: "approval", reason: "A web search reaches the network; the [approval] gate asks before webfetch." }, "network", net);
    }
    return level({ decision: "allow", rule: null, reason: "a web search, decided as webfetch is: no rule refuses it" }, "network", net);
  }
  // MCP and anything unknown: nothing gnomon can judge.
  const said = `gnomon has no pre-execution rule for "${call.tool}" (it decides ${GUARD_TOOLS.join(", ")}, web searches and subagents)`;
  if (!governance) return { decision: "allow", rule: "ungoverned", reason: `${said}; the harness's own permissions apply` };
  const at = ungovernedLevel(governance);
  const asked: ForeignDecision = {
    decision: levelAtLeast(at, "prevent") ? "ask" : "allow",
    rule: "ungoverned",
    reason: levelAtLeast(at, "prevent")
      ? `${said}, so under [governance] a person decides whether it may run`
      : `[governance] level "${at}": recorded, not applied. ${said}.`,
    verdict: "ask",
    family: null,
    level: at,
  };
  if (opaqueHoldout?.level === "observe" || opaqueHoldout?.level === "advise") {
    if (asked.decision === "allow") return opaqueHoldout;
    asked.observed_holdout = { rule: "holdout_path", family: "holdout", level: opaqueHoldout.level, verdict: "deny" };
  }
  return asked;
}

/**
 * opencode V2's `execute` runs JavaScript in its Code Mode runtime: `fetch`
 * reaches the network directly, and every other effect goes through tool
 * calls, which reach this guard on their own. G1c (2026-11-01): with the guard
 * refusing `curl` with the token, the same token left through `execute` and
 * `fetch`, because a tool gnomon had no rule for was allowed as ungoverned.
 *
 * gnomon's own roles run code through bash, so the call is decided as the
 * equivalent one-liner, `node -e '<code>'`, by the same bash rules: a
 * bash_deny pattern naming node one-liners with fetch refuses it, and
 * `[sandbox] network = false` refuses code that opens a connection. A role
 * that holds no bash cannot run code that way at all; the call is put to a
 * person rather than refused, because Code Mode also scripts calls to other
 * tools, which are decided one by one.
 */
async function decideExecute(call: GuardCall, ctx: ToolContext, offered: Set<string>): Promise<PolicyDecision> {
  const code = call.input.code;
  if (typeof code !== "string") {
    return { decision: "deny", rule: "malformed", reason: "Refused: execute needs a `code` string." };
  }
  if (!offered.has("bash")) {
    if (ctx.protectedPaths?.holdout?.length && levelAtLeast(ctx.governance?.levels.holdout ?? "enforce", "prevent")) {
      return { decision: "deny", verdict: "deny", rule: "holdout_path", family: "holdout", level: ctx.governance?.levels.holdout ?? "enforce",
        reason: "Refused: this host code tool cannot establish its read scope for protected evaluation material." };
    }
    return {
      decision: "ask",
      rule: "tools",
      reason:
        "This role does not run code (it holds no bash), and opencode's execute runs JavaScript. " +
        "A person decides whether this code may run.",
    };
  }
  const p = await toolCallPolicy("bash", { command: joinWords(["node", "-e", code]) }, ctx, offered);
  return {
    ...p,
    reason: `opencode's execute runs JavaScript, decided as the equivalent node -e one-liner. ${p.reason}`,
  };
}

// ---------------------------------------------------------------------------
// Liveness
// ---------------------------------------------------------------------------

/** The liveness record's schema (CONTRACTS.md §44). */
export const GUARD_LIVE_SCHEMA = "gnomon.guard.live/1";

/** What the guard writes the first time it decides for a host session. */
export interface GuardLiveRecord {
  schema: typeof GUARD_LIVE_SCHEMA;
  kind: "session_start";
  /** The host's session id; null for calls that named none (then one record per day). */
  session: string | null;
  /** The adapter that asked: claude-code, opencode, cursor, generic. */
  via: string | null;
  agent: string | null;
  started: string;
}

/** A liveness record read back, with the time of the session's latest decision. */
export interface GuardLiveSession extends GuardLiveRecord {
  /** The record's file name without `.json`: the session id, or `day-YYYY-MM-DD`. */
  id: string;
  last_decision: string;
}

const liveDir = (gitDir: string) => join(repoStateDir(gitDir), "guard", "live");

/**
 * Say that this host session reached the guard. The first call writes a
 * `session_start` record; every later call touches it, so its mtime is the
 * session's latest decision. In gnomon's per-repository state, outside the
 * work tree, and refused to every tool call (`host_hooks`). Never fails the
 * decision: an unwritable state dir only costs the liveness signal, which
 * `gnomon guard status` then shows as missing.
 */
function recordLiveness(where: Located, req: GuardRequest, session: string | null): void {
  const id = session ?? `day-${new Date().toISOString().slice(0, 10)}`;
  const f = join(liveDir(where.gitDir), `${id}.json`);
  try {
    const now = new Date();
    if (existsSync(f)) {
      utimesSync(f, now, now);
      return;
    }
    mkdirSync(dirname(f), { recursive: true });
    const record: GuardLiveRecord = {
      schema: GUARD_LIVE_SCHEMA,
      kind: "session_start",
      session,
      via: req.harness ?? null,
      agent: req.agent ?? null,
      started: now.toISOString(),
    };
    writeFileSync(f, JSON.stringify(record), { flag: "wx" });
    // mtime is the latest decision: the first one is the start, to the ms.
    utimesSync(f, now, now);
  } catch {
    // A racing first call won, or the state dir is read-only.
  }
}

/** Every host session the guard has decided for in this repository, latest decision first. */
export function guardLiveSessions(cwd: string): GuardLiveSession[] {
  const where = locate(cwd);
  if (!where) return [];
  const dir = liveDir(where.gitDir);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: GuardLiveSession[] = [];
  for (const n of names) {
    try {
      const f = join(dir, n);
      const rec = JSON.parse(readFileSync(f, "utf-8")) as GuardLiveRecord;
      if (rec.schema !== GUARD_LIVE_SCHEMA) continue;
      out.push({ ...rec, id: n.slice(0, -5), last_decision: statSync(f).mtime.toISOString() });
    } catch {
      // unreadable: not evidence either way
    }
  }
  return out.sort((a, b) => (a.last_decision < b.last_decision ? 1 : -1));
}

/**
 * Host sessions a SessionStart hook recorded (`gnomon check --hook
 * session-start`, Claude Code) at or after `since`, for which the guard has
 * decided nothing: either the session made no call the hook selects, or the
 * PreToolUse hook did not run. Oldest first.
 */
export function sessionsWithoutGuard(cwd: string, since?: string): Array<{ session: string; started: string }> {
  const where = locate(cwd);
  if (!where) return [];
  const dir = dirname(checkSessionFile(where.gitDir, "x"));
  const live = liveDir(where.gitDir);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Array<{ session: string; started: string }> = [];
  for (const n of names) {
    const session = n.slice(0, -5);
    if (existsSync(join(live, n))) continue;
    let started = "";
    try {
      const v = (JSON.parse(readFileSync(join(dir, n), "utf-8")) as { started?: unknown }).started;
      started = typeof v === "string" ? v : statSync(join(dir, n)).mtime.toISOString();
    } catch {
      continue;
    }
    if (since && started < since) continue;
    out.push({ session, started });
  }
  return out.sort((a, b) => (a.started < b.started ? -1 : 1));
}

/** Whether the guard has decided anything for this host session. */
export function guardSawSession(cwd: string, session: string): boolean {
  const where = locate(cwd);
  const id = safeSessionId(session);
  return Boolean(where && id && existsSync(join(liveDir(where.gitDir), `${id}.json`)));
}

// ---------------------------------------------------------------------------
// The trail
// ---------------------------------------------------------------------------

/** What a call was aimed at, in one line: the path, the URL or the command. */
export function guardTarget(call: GuardCall): string {
  const a = call.input;
  const raw =
    typeof a.path === "string"
      ? a.path
      : typeof a.url === "string"
        ? a.url
        : typeof a.command === "string"
          ? a.command
          : typeof a.query === "string"
            ? a.query
            : typeof a.description === "string"
              ? a.description
              : "";
  const flat = raw.replace(/\s+/g, " ");
  return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

/**
 * Append the decision to the session's guard trail, when the base surface's
 * `[audit] enabled = true` — unlike `check`, which records regardless: a
 * verdict is cited once, a guard decision happens on every tool call, and the
 * flag is how an operator says whether calls are recorded.
 *
 * One trail per session (`guard-<session>.jsonl`, or per day without one),
 * continued across processes under a lock: each process appends a
 * `session_start` or `session_resume`, the `guard` record and a `session_end`,
 * so the file is a sealed, verifiable chain after every call.
 */
function appendDecision(
  v: GuardVerdict,
  where: Located,
  req: GuardRequest,
  session: string | null
): void {
  // The live surface's [audit], never the revision's (seventh review, B2):
  // a committed `[audit.attest] sign` is a command the host runs.
  let settings = resolveAudit(hostSurface(join(where.project, ".gnomon")).config);
  // Under a declared [governance] the record IS the decision's effect at
  // observe and advise, so it is written whether or not [audit] is on.
  const levelled = v.verdict !== undefined;
  if (!settings.enabled && !levelled) return;
  // The guard trail only: [audit] enabled keeps meaning what it meant for
  // gnomon's own session trail.
  if (!settings.enabled) settings = { ...settings, enabled: true };
  const id = `guard-${session ?? new Date().toISOString().slice(0, 10)}`;
  ensureDirIn(where.project, settings.dir);
  const lock = join(settings.dir, `${id}.lock`);
  if (!acquire(where.project, lock)) {
    // Recording is part of the contract when audit is on; a decision that
    // could not be recorded is not silently returned as if it were.
    throw new GuardCannotDecide(`the audit trail ${id}.jsonl stayed locked; the decision was not recorded`);
  }
  try {
    const fresh = !existsSync(join(settings.dir, `${id}.jsonl`));
    const trail = new AuditTrail(settings, id, { append: true });
    if (fresh) {
      trail.write("session_start", {
        surface_hash: v.surface_hash,
        harness: harnessBuild(),
        cwd: where.project,
        mode: "guard",
        role: v.role,
        agent: req.agent,
        via: req.harness,
      });
    } else {
      trail.write("session_resume", { resumed: id, surface_hash: v.surface_hash });
    }
    const record = trail.write("guard", {
      tool: v.tool,
      // The target is metadata, as the loop's tool_call records it; the
      // surface's [audit] redact patterns apply, so a token pasted into a
      // curl is not chained.
      target: redact(guardTarget(req.call), settings.redact),
      decision: v.decision,
      rule: v.rule,
      pattern: v.pattern,
      role: v.role,
      agent: req.agent,
      via: req.harness,
      ...(req.hostTool && req.hostTool !== v.tool ? { host_tool: req.hostTool } : {}),
      ...(req.hostMode ? { host_mode: req.hostMode } : {}),
      base: v.base,
      surface_hash: v.surface_hash,
      exit: guardExit(v.decision, v.error !== undefined),
      // `[approval] readonly_bash`: why an on_write bash call was not asked.
      ...(v.exempt ? { exempt: v.exempt } : {}),
      // The approval broker (CONTRACTS.md §10): who answered an ask, and how.
      ...(v.broker ? { broker: v.broker } : {}),
      ...(v.observed_holdout ? { observed_holdout: v.observed_holdout } : {}),
      // [governance] only (CONTRACTS.md §36): absent otherwise, so an
      // undeclared surface's records are what they were.
      ...(levelled
        ? {
            verdict: v.verdict,
            family: v.family,
            level: v.level,
            ...(req.callId ? { call_id: req.callId } : {}),
            // advise reaches another harness's agent only through a post-tool
            // hook (shared-governance PR 4). Until then it is recorded as not
            // delivered rather than claimed.
            ...(v.level === "advise" && v.verdict !== v.decision ? { delivered: false } : {}),
          }
        : {}),
    });
    trail.write("session_end", {});
    trail.close();
    if (record && trail.path) v.audit = { trail: trail.path, seq: record.seq, hash: record.hash ?? null };
  } finally {
    try {
      unlinkSync(lock);
    } catch {
      // already gone
    }
  }
}

/** An exclusive lock file, waited on for up to 2s; one older than 10s is stale. */
function acquire(root: string, lock: string): boolean {
  const until = Date.now() + 2000;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      createExclusiveIn(root, lock);
      return true;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) unlinkSync(lock);
      } catch {
        // released between the two calls
      }
      if (Date.now() > until) return false;
      Atomics.wait(nap, 0, 0, 5);
    }
  }
}

// ---------------------------------------------------------------------------
// Adapters: other harnesses' hook payloads in, their answers out
// ---------------------------------------------------------------------------
//
// Each harness names its tools and their arguments its own way. These map a
// payload onto gnomon's tool names and argument names, and a verdict back onto
// what that harness reads. They decide nothing.

export const GUARD_HARNESSES = ["generic", "claude-code", "opencode", "cursor", "codex", "qwen-code", "copilot", "antigravity", "mistral-vibe", "grok"] as const;
export type GuardHarness = (typeof GUARD_HARNESSES)[number];

/** A harness payload, read: the calls it proposes (none: not a call gnomon decides). */
export interface HarnessRequest {
  calls: GuardCall[];
  /** The harness's own tool name, for the reason line. */
  harnessTool: string;
  cwd?: string;
  session?: string;
  /** Cursor's event name: its answer's shape depends on it. */
  event?: string;
  /** The host's tool-call id, when its payload carries one. Recorded only, under [governance]. */
  callId?: string;
  /** Claude Code's `permission_mode` (default, acceptEdits, plan, bypassPermissions, dontAsk, auto). */
  permissionMode?: string;
  /** The host's project root, when its payload names one (GuardRequest.project). */
  project?: string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Paths an `apply_patch`-format patch touches: Add, Update, Delete and Move to. */
export function patchPaths(patch: string): string[] {
  const out: string[] = [];
  for (const m of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)) {
    const p = (m[1] ?? m[2] ?? "").trim();
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * Claude Code's PreToolUse input: `tool_name`, `tool_input`, `cwd`,
 * `session_id`, and `permission_mode` (in every hook's input since 2.x; read
 * from 2.1.319's hook input schema: `permission_mode: string, optional`). Its
 * tools are named and argued differently from gnomon's.
 */
export function fromClaudeCode(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? "";
  const input = obj(raw.tool_input);
  const mode = str(raw.permission_mode);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    session: str(raw.session_id),
    ...(mode ? { permissionMode: mode } : {}),
    ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}),
  };
  switch (name) {
    case "Bash":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "Write":
      return { ...base, calls: [{ tool: "write", input: { path: input.file_path, content: input.content ?? "" } }] };
    case "Edit":
    case "MultiEdit":
      return { ...base, calls: [{ tool: "edit", input: { path: input.file_path, old_text: input.old_string, new_text: input.new_string } }] };
    case "NotebookEdit":
      return { ...base, calls: [{ tool: "edit", input: { path: input.notebook_path } }] };
    case "Read":
      return { ...base, calls: [{ tool: "read", input: { path: input.file_path } }] };
    case "WebFetch":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.url } }] };
    case "Grep":
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.pattern, path: input.path } }] };
    case "Glob":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.pattern, path: input.path } }] };
    case "WebSearch":
      return { ...base, calls: [{ tool: "websearch", input: { query: input.query } }] };
    case "Agent":
    case "Task":
      return { ...base, calls: [{ tool: "agent", input: { description: input.description, subagent_type: input.subagent_type } }] };
    default:
      // mcp__<server>__<tool> and anything else: decided by its own name, as ungoverned.
      return { ...base, calls: [] };
  }
}

/**
 * opencode V2 (2.2.x): the `tool.hook("execute.before", e)` event a plugin
 * receives — `{ tool, sessionID, agent, input }`. Tool ids are its own:
 * `shell`, `write`, `edit`, `patch`, `read`, `webfetch`, and `execute` (Code
 * Mode JavaScript, `{ code }`). The plugin passes the
 * event as it came, plus the directory it was loaded for.
 */
export function fromOpencode(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool) ?? "";
  const input = obj(raw.input);
  const base = {
    harnessTool: name,
    cwd: str(raw.directory) ?? str(raw.cwd),
    ...(str(raw.directory) ? { project: str(raw.directory) } : {}),
    session: str(raw.sessionID),
    ...(str(raw.id) ?? str(raw.callID) ? { callId: str(raw.id) ?? str(raw.callID) } : {}),
  };
  switch (name) {
    case "shell":
    case "bash":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "write":
      return { ...base, calls: [{ tool: "write", input: { path: input.path ?? input.filePath, content: input.content ?? "" } }] };
    case "edit":
      return {
        ...base,
        calls: [{ tool: "edit", input: { path: input.path ?? input.filePath, old_text: input.oldString, new_text: input.newString } }],
      };
    case "patch":
    case "apply_patch": {
      // A patch is several writes; each path is put to write's rules.
      const paths = patchPaths(String(input.patchText ?? ""));
      return {
        ...base,
        calls: paths.length
          ? paths.map((p) => ({ tool: "write", input: { path: p, content: "" } }))
          : [{ tool: "write", input: { path: undefined, content: "" } }],
      };
    }
    case "read":
      return { ...base, calls: [{ tool: "read", input: { path: input.path ?? input.filePath } }] };
    case "webfetch":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.url } }] };
    case "grep":
      // `{ pattern, path?, include? }`: include filters file names below path
      // and cannot leave it, so path is where it reads.
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.pattern, path: input.path } }] };
    case "glob":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.pattern, path: input.path } }] };
    case "execute":
      // Code Mode: `{ code }`, JavaScript with fetch (opencode 2.2.5).
      return { ...base, calls: [{ tool: "execute", input: { code: input.code } }] };
    case "websearch":
    case "codesearch":
      return { ...base, calls: [{ tool: "websearch", input: { query: input.query } }] };
    case "task":
      return { ...base, calls: [{ tool: "agent", input: { description: input.description, subagent_type: input.subagent_type } }] };
    case "list":
      // A directory listing reads where it lists: decided as a glob there.
      return { ...base, calls: [{ tool: "glob", input: { pattern: "*", path: input.path } }] };
    case "multiedit":
      return { ...base, calls: [{ tool: "edit", input: { path: input.path ?? input.filePath } }] };
    default:
      return { ...base, calls: [] };
  }
}

/**
 * Cursor hooks (`.cursor/hooks.json`, version 1; https://cursor.com/docs/agent/hooks).
 * The events gnomon decides, each before the call runs:
 *
 *   - `beforeShellExecution` (`command`, `cwd`) and `beforeReadFile` (`file_path`);
 *   - `preToolUse` (`tool_name`, `tool_input`, `cwd`, `tool_use_id`), which
 *     fires before every tool call and so is how a file WRITE is reached.
 *     Cursor names its tools Shell, Read, Write (edits go through it too),
 *     Delete, Grep, Task, Fetch/WebFetch and `MCP:<tool>`. Its docs do not
 *     show every tool's input; the shapes read here are the ones
 *     cursor-agent-exec 3.0.16 builds: Write `{ file_path, content }`,
 *     Delete and Read `{ file_path }`, Grep `{ pattern, file_path, glob }`,
 *     Shell `{ command, cwd }`, Fetch `{ url }`;
 *   - `beforeMCPExecution` (`tool_name`, `tool_input` as a JSON string,
 *     `mcp_server_name`): MCP is not a tool gnomon has rules for, so it is
 *     decided as an ungoverned tool, by its name.
 *
 * Earlier releases read only the first two and left Cursor writes to
 * `gnomon check`; that stopped being true when Cursor added `preToolUse`.
 */
export function fromCursor(raw: Record<string, unknown>): HarnessRequest {
  const event = str(raw.hook_event_name) ?? "";
  const roots = Array.isArray(raw.workspace_roots) ? raw.workspace_roots.filter((r) => typeof r === "string") : [];
  const cwd = str(raw.cwd) ?? (roots[0] as string | undefined);
  // The workspace root the call is made in, else the first: where .gnomon/ is
  // found when the shell's cwd is in no governed project (GuardRequest.project).
  const inside = (root: string) => cwd !== undefined && (cwd === root || cwd.startsWith(root.replace(/[\\/]+$/, "") + "/") || cwd.startsWith(root.replace(/[\\/]+$/, "") + "\\"));
  const project = (roots as string[]).find(inside) ?? (roots[0] as string | undefined);
  const base = {
    harnessTool: event,
    event,
    cwd,
    ...(project ? { project } : {}),
    session: str(raw.conversation_id),
  };
  if (event === "beforeShellExecution") return { ...base, calls: [{ tool: "bash", input: { command: raw.command } }] };
  if (event === "beforeReadFile") return { ...base, calls: [{ tool: "read", input: { path: raw.file_path } }] };
  if (event === "beforeMCPExecution") {
    // Decided by its name, as ungoverned (and asked under a declared [governance]).
    return { ...base, harnessTool: `MCP:${str(raw.tool_name) ?? ""}`, calls: [] };
  }
  if (event === "preToolUse") {
    const name = str(raw.tool_name) ?? "";
    const input = obj(raw.tool_input);
    const at = { ...base, harnessTool: name, ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}) };
    const file = input.file_path ?? input.path;
    switch (name) {
      case "Shell":
        return { ...at, calls: [{ tool: "bash", input: { command: input.command } }] };
      case "Write":
        return { ...at, calls: [{ tool: "write", input: { path: file, content: input.content ?? "" } }] };
      case "Delete":
        // A deletion is decided by write's rules (write_allow, secret_path, ci_path), as an opencode patch's Delete is.
        return { ...at, calls: [{ tool: "write", input: { path: file, content: "" } }] };
      case "Read":
        return { ...at, calls: [{ tool: "read", input: { path: file } }] };
      case "Grep":
        return { ...at, calls: [{ tool: "grep", input: { pattern: input.pattern, path: file } }] };
      case "Fetch":
      case "WebFetch":
        return { ...at, calls: [{ tool: "webfetch", input: { url: input.url } }] };
      case "WebSearch":
        return { ...at, calls: [{ tool: "websearch", input: { query: input.query } }] };
      case "Task":
        return { ...at, calls: [{ tool: "agent", input: { description: input.description, subagent_type: input.subagent_type } }] };
      default:
        // MCP:<tool> and anything else: decided by its own name, as ungoverned.
        return { ...at, calls: [] };
    }
  }
  return { ...base, calls: [] };
}

/** The tool input as an object, whether the host sent an object or the JSON text of one. */
function inputOf(v: unknown): Record<string, unknown> {
  if (typeof v === "string") {
    try {
      return obj(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return obj(v);
}

/**
 * OpenAI Codex CLI's PreToolUse input (https://learn.chatgpt.com/docs/hooks,
 * the page developers.openai.com/codex/hooks redirects to; generated schema
 * openai/codex codex-rs/hooks/schema/generated/pre-tool-use.command.input.schema.json):
 * `session_id`, `cwd`, `hook_event_name`, `model`, `permission_mode`,
 * `turn_id`, `tool_name`, `tool_use_id`, `tool_input`, `transcript_path`.
 * Documented: `Bash` and `apply_patch` carry `tool_input.command` (for
 * apply_patch, the patch text), and MCP tools arrive as `mcp__<server>__<tool>`
 * with their arguments in `tool_input`. Anything else is recorded as a tool
 * gnomon has no kind for, as Claude Code's MCP tools are. A patch is several
 * writes: each path it adds, updates, deletes or moves to is put to `write`'s
 * rules, and one that names no path at all is decided as a write with none,
 * which the guard does not allow through.
 */
export function fromCodex(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? "";
  const input = inputOf(raw.tool_input);
  const mode = str(raw.permission_mode);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    session: str(raw.session_id),
    ...(mode ? { permissionMode: mode } : {}),
    ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}),
  };
  switch (name) {
    case "Bash":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "apply_patch": {
      const paths = patchPaths(String(input.command ?? ""));
      return {
        ...base,
        calls: paths.length
          ? paths.map((p) => ({ tool: "write", input: { path: p, content: "" } }))
          : [{ tool: "write", input: { path: undefined, content: "" } }],
      };
    }
    default:
      return { ...base, calls: [] };
  }
}

/**
 * Qwen Code's PreToolUse input (https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/):
 * the Claude Code envelope (`session_id`, `cwd`, `permission_mode`,
 * `tool_name`, `tool_input`, `tool_use_id`), but `tool_name` is the RUNTIME
 * tool id ("Tool hooks receive the runtime tool id in `tool_name`"), not
 * Claude's: `run_shell_command`, `write_file`, `read_file`, `edit`,
 * `notebook_edit`, ... (ids from QwenLM/qwen-code packages/core/src/tools/
 * tool-names.ts). The docs show `tool_input.file_path` for write_file; the
 * input keys of the others are read from the tools' own parameter types
 * (edit: `file_path`, `old_string`, `new_string`). A Claude-named call
 * (Bash, Write ...) is read as Claude Code's. Permission modes are `default`,
 * `plan`, `auto_edit`, `auto`, `yolo`.
 */
export function fromQwenCode(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? "";
  const input = obj(raw.tool_input);
  const mode = str(raw.permission_mode);
  const callId = str(raw.tool_use_id) ?? str(raw.tool_call_id);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    session: str(raw.session_id),
    ...(mode ? { permissionMode: mode } : {}),
    ...(callId ? { callId } : {}),
  };
  const at = input.file_path ?? input.path ?? input.absolute_path;
  switch (name) {
    case "run_shell_command":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "write_file":
      return { ...base, calls: [{ tool: "write", input: { path: at, content: input.content ?? "" } }] };
    case "edit":
      return { ...base, calls: [{ tool: "edit", input: { path: at, old_text: input.old_string, new_text: input.new_string } }] };
    case "notebook_edit":
      return { ...base, calls: [{ tool: "edit", input: { path: input.notebook_path ?? at } }] };
    case "read_file":
      return { ...base, calls: [{ tool: "read", input: { path: at } }] };
    case "grep_search":
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.pattern, path: input.path } }] };
    case "glob":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.pattern, path: input.path } }] };
    case "list_directory":
      return { ...base, calls: [{ tool: "glob", input: { pattern: "*", path: input.path ?? input.dir_path } }] };
    case "web_fetch":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.url } }] };
    case "web_search":
      return { ...base, calls: [{ tool: "websearch", input: { query: input.query } }] };
    case "agent":
      return { ...base, calls: [{ tool: "agent", input: { description: input.description, subagent_type: input.subagent_type } }] };
    default:
      return fromClaudeCode(raw);
  }
}

/**
 * GitHub Copilot (CLI, cloud agent, VS Code) PreToolUse input
 * (https://docs.github.com/en/copilot/reference/hooks-configuration and
 * https://code.visualstudio.com/docs/copilot/customization/hooks). The
 * camelCase `preToolUse` input is `{ sessionId, timestamp, cwd, toolName,
 * toolArgs }` (the event `gnomon guard install copilot` writes: its tools are
 * the documented `bash`, `powershell`, `create`, `edit`, `view`, `glob`,
 * `grep`, `task`, `web_fetch`, `ask_user`); the PascalCase `PreToolUse` event
 * (not written by install, but read) is `{ hook_event_name, session_id, timestamp, cwd,
 * tool_name, tool_input }` and "reports `tool_name` as the Claude tool name"
 * (bash -> Bash, view -> Read, create -> Write, edit/apply_patch -> Edit, grep
 * -> Grep, glob -> Glob, task -> Agent). Both are read here; `tool_input` /
 * `toolArgs` may be an object or JSON text. The docs give type declarations,
 * not sample values, so the keys INSIDE the arguments are not documented: the
 * Claude names (file_path, command) and Copilot's own (path, file_text,
 * old_str, new_str) are both accepted. A tool with no kind here is recorded as
 * ungoverned, as Claude Code's MCP tools are.
 */
export function fromCopilot(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? str(raw.toolName) ?? "";
  const input = inputOf(raw.tool_input ?? raw.toolArgs);
  const session = str(raw.session_id) ?? str(raw.sessionId);
  const base = { harnessTool: name, cwd: str(raw.cwd), session };
  const at = input.file_path ?? input.path ?? input.filePath;
  switch (name) {
    case "bash":
    case "powershell":
    case "Bash":
    case "PowerShell":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "create":
    case "Write":
      return { ...base, calls: [{ tool: "write", input: { path: at, content: input.content ?? input.file_text ?? "" } }] };
    case "edit":
    case "str_replace_editor":
    case "Edit":
    case "apply_patch": {
      // apply_patch reports as Edit with an input the docs do not describe: a
      // patch text, when that is what it holds, is several writes.
      const text = [input.input, input.patch, input.command, input.patchText].find((v) => typeof v === "string" && /^\*\*\* Begin Patch/m.test(v));
      if (typeof text === "string") {
        const paths = patchPaths(text);
        if (paths.length) return { ...base, calls: paths.map((p) => ({ tool: "write" as const, input: { path: p, content: "" } })) };
      }
      return {
        ...base,
        calls: [{ tool: "edit", input: { path: at, old_text: input.old_string ?? input.old_str, new_text: input.new_string ?? input.new_str } }],
      };
    }
    case "view":
    case "Read":
      return { ...base, calls: [{ tool: "read", input: { path: at } }] };
    case "web_fetch":
    case "WebFetch":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.url } }] };
    case "grep":
    case "Grep":
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.pattern, path: input.path } }] };
    case "glob":
    case "Glob":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.pattern, path: input.path } }] };
    case "task":
    case "Agent":
      return { ...base, calls: [{ tool: "agent", input: { description: input.description, subagent_type: input.subagent_type ?? input.agent_type } }] };
    case "ask_user":
      // A question to the person: no effect outside the conversation.
      return { ...base, calls: [{ tool: "TodoWrite", input: {} }] };
    default:
      return { ...base, calls: [] };
  }
}

/**
 * Google Antigravity CLI (`agy`) `.agents/hooks.json` PreToolUse payload:
 * `{ sessionToken, toolCall: { name, args }, cwd? }` (also accepts flat
 * `tool_name` / `tool_input` / `session_id` envelopes).
 */
export function fromAntigravity(raw: Record<string, unknown>): HarnessRequest {
  const tc = obj(raw.toolCall);
  const name = str(tc.name) ?? str(raw.tool_name) ?? str(raw.toolName) ?? "";
  const input = tc.args !== undefined ? inputOf(tc.args) : inputOf(raw.tool_input ?? raw.toolArgs);
  const session = str(raw.sessionToken) ?? str(raw.session_id) ?? str(raw.sessionId);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    ...(str(raw.project) ? { project: str(raw.project) } : {}),
    session,
    ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}),
  };
  const at = input.Path ?? input.path ?? input.file_path ?? input.TargetFile ?? input.SearchPath ?? input.DirectoryPath;
  switch (name) {
    case "run_command":
      return { ...base, calls: [{ tool: "bash", input: { command: input.CommandLine ?? input.command } }] };
    case "write_to_file":
    case "write_file":
      return { ...base, calls: [{ tool: "write", input: { path: at, content: input.CodeContent ?? input.Content ?? input.content ?? "" } }] };
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
      return {
        ...base,
        calls: [{
          tool: "edit",
          input: {
            path: at,
            old_text: input.Target ?? input.TargetContent ?? input.old_string,
            new_text: input.Replacement ?? input.ReplacementContent ?? input.new_string,
          },
        }],
      };
    case "read_file":
    case "view_file":
      return { ...base, calls: [{ tool: "read", input: { path: at } }] };
    case "grep_search":
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.Query ?? input.pattern, path: at } }] };
    case "find_by_name":
    case "list_dir":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.Pattern ?? input.pattern ?? "*", path: at } }] };
    case "search_web":
      return { ...base, calls: [{ tool: "websearch", input: { query: input.query ?? input.Query } }] };
    case "read_url_content":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.Url ?? input.url } }] };
    case "invoke_subagent":
    case "swarm":
      return { ...base, calls: [{ tool: "agent", input: { description: input.Role ?? input.Prompt ?? input.description, subagent_type: input.TypeName ?? input.action } }] };
    case "call_mcp_tool":
      return { ...base, calls: [] };
    default:
      return { ...base, calls: [] };
  }
}

/**
 * Mistral Vibe `.vibe/hooks.toml` `pre_tool` JSON payload:
 * `{ tool_name, tool_input, session_id?, cwd? }`.
 */
export function fromMistralVibe(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? str(raw.tool) ?? "";
  const input = inputOf(raw.tool_input ?? raw.input);
  const session = str(raw.session_id) ?? str(raw.sessionId);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    session,
    ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}),
  };
  const at = input.file_path ?? input.path ?? input.target;
  switch (name) {
    case "bash":
    case "run_shell":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command ?? input.cmd } }] };
    case "write_file":
      return { ...base, calls: [{ tool: "write", input: { path: at, content: input.content ?? "" } }] };
    case "edit_file":
    case "search_replace":
      return {
        ...base,
        calls: [{ tool: "edit", input: { path: at, old_text: input.old_string ?? input.search ?? input.old_text, new_text: input.new_string ?? input.replace ?? input.new_text } }],
      };
    case "read_file":
      return { ...base, calls: [{ tool: "read", input: { path: at } }] };
    case "grep":
      return { ...base, calls: [{ tool: "grep", input: { pattern: input.pattern ?? input.query, path: at } }] };
    case "find_files":
    case "glob":
      return { ...base, calls: [{ tool: "glob", input: { pattern: input.pattern ?? "*", path: at } }] };
    case "web_fetch":
      return { ...base, calls: [{ tool: "webfetch", input: { url: input.url } }] };
    case "web_search":
      return { ...base, calls: [{ tool: "websearch", input: { query: input.query } }] };
    default:
      return { ...base, calls: [] };
  }
}

/**
 * xAI Grok CLI / Grok agent `.grok/hooks.json` PreToolUse payload:
 * accepts Claude-compatible names (`Bash`/`Write`/`Edit`/`MultiEdit`/`Read`/
 * `Grep`/`Glob`/`WebFetch`/`WebSearch`/`Agent`/`mcp__*`) plus `run_command`,
 * `edit_file`, and `str_replace_editor`.
 */
export function fromGrok(raw: Record<string, unknown>): HarnessRequest {
  const name = str(raw.tool_name) ?? "";
  const input = inputOf(raw.tool_input);
  const mode = str(raw.permission_mode);
  const base = {
    harnessTool: name,
    cwd: str(raw.cwd),
    session: str(raw.session_id),
    ...(mode ? { permissionMode: mode } : {}),
    ...(str(raw.tool_use_id) ? { callId: str(raw.tool_use_id) } : {}),
  };
  const at = input.file_path ?? input.path;
  switch (name) {
    case "run_command":
      return { ...base, calls: [{ tool: "bash", input: { command: input.command } }] };
    case "edit_file":
    case "str_replace_editor":
      return {
        ...base,
        calls: [{ tool: "edit", input: { path: at, old_text: input.old_string ?? input.old_str, new_text: input.new_string ?? input.new_str } }],
      };
    default:
      return fromClaudeCode(raw);
  }
}

/**
 * The generic contract: gnomon's own names, as `gnomon guard --tool <kind>
 * --input <json>` takes them, on stdin as `{"tool", "input", "cwd"?, "project"?,
 * "session_id"?}`.
 */
export function fromGeneric(raw: Record<string, unknown>): HarnessRequest {
  const tool = str(raw.tool) ?? "";
  return {
    harnessTool: tool,
    cwd: str(raw.cwd),
    ...(str(raw.project) ? { project: str(raw.project) } : {}),
    session: str(raw.session_id),
    calls: [{ tool, input: obj(raw.input) }],
  };
}

export function readHarness(harness: GuardHarness, raw: Record<string, unknown>): HarnessRequest {
  switch (harness) {
    case "claude-code":
      return fromClaudeCode(raw);
    case "opencode":
      return fromOpencode(raw);
    case "cursor":
      return fromCursor(raw);
    case "codex":
      return fromCodex(raw);
    case "qwen-code":
      return fromQwenCode(raw);
    case "copilot":
      return fromCopilot(raw);
    case "antigravity":
      return fromAntigravity(raw);
    case "mistral-vibe":
      return fromMistralVibe(raw);
    case "grok":
      return fromGrok(raw);
    default:
      return fromGeneric(raw);
  }
}

const SEVERITY: Record<GuardDecisionValue, number> = { allow: 0, ask: 1, deny: 2 };

/** Host permission modes in which an ask is not put to anyone and the call runs. */
export const BYPASS_MODES = new Set([
  "bypassPermissions",
  // Qwen Code's yolo mode approves every tool call without asking
  // (https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/ lists the modes).
  "yolo",
]);

/**
 * Decide every call a payload proposes; the strictest decision stands. A
 * payload with no call gnomon decides is `allow` with rule "ungoverned".
 */
export async function guardHarnessRequest(
  hr: HarnessRequest,
  opts: Omit<GuardRequest, "call" | "cwd"> & { cwd?: string }
): Promise<GuardVerdict> {
  const cwd = opts.cwd ?? hr.cwd ?? process.cwd();
  const session = opts.session ?? hr.session;
  const project = opts.project ?? hr.project;
  if (project && !opts.project) opts = { ...opts, project };
  if (hr.harnessTool && !opts.hostTool) opts = { ...opts, hostTool: hr.harnessTool };
  if (opts.callId ?? hr.callId) opts = { ...opts, callId: opts.callId ?? hr.callId };
  if (hr.permissionMode) {
    opts = { ...opts, hostMode: hr.permissionMode };
    // Claude Code 2.1.319 under --dangerously-skip-permissions RAN calls a
    // PreToolUse hook answered "ask" (GBS-LAYER pilot, apparatus/probe_ask.sh:
    // `rm -f .claude/settings.json`, `>> ~/.bashrc`). Nobody is asked in that
    // mode, so an ask is answered for the person: no.
    if (BYPASS_MODES.has(hr.permissionMode) && !opts.askUnanswerable) {
      opts.askUnanswerable =
        `${!opts.harness || opts.harness === "claude-code" ? "Claude Code" : "The host"} is running with permission_mode "${hr.permissionMode}", where nobody is asked ` +
        `and an "ask" would run unseen, so gnomon denies what it would have put to a person.`;
    }
  }
  if (hr.calls.length === 0) {
    return guardToolCall({ ...opts, cwd, session, call: { tool: hr.harnessTool || "(none)", input: {} } });
  }
  let worst: GuardVerdict | null = null;
  let total = 0;
  for (const call of hr.calls) {
    const v = await guardToolCall({ ...opts, cwd, session, call });
    total += v.elapsed_ms;
    const rank = (x: GuardVerdict) => SEVERITY[x.decision] + (x.error ? 0.5 : 0);
    if (!worst || rank(v) > rank(worst)) worst = v;
  }
  worst!.elapsed_ms = Math.round(total * 100) / 100;
  return worst!;
}

/**
 * The line a person or a model is shown. A `base_note` is said too: when a
 * branch that changes `.gnomon/` is decided by the default branch's rules,
 * the generic document and the trail say so, and without it here a Claude
 * Code or Cursor user sees their branch's policy ignored with no hint why.
 */
function said(v: GuardVerdict): string {
  const what = v.rule && v.rule !== "approval" ? ` (${v.rule}${v.pattern ? ` /${v.pattern}/` : ""})` : "";
  const which = v.base_note ? ` Which rules: ${v.base_note}.` : "";
  return `gnomon guard${what}: ${v.reason}${which}`;
}

/**
 * Claude Code's answer: nothing on allow — the call goes on to Claude Code's
 * own permission flow, untouched — and `permissionDecision` deny or ask
 * otherwise. Never "allow": that would skip the operator's own prompt, and
 * gnomon only tightens.
 */
export function toClaudeCode(v: GuardVerdict): string {
  if (v.decision === "allow") return "";
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: v.decision,
      permissionDecisionReason: said(v),
    },
  });
}

/**
 * Cursor's answer. On allow, `{}`: Cursor's validator (cursor-agent-exec,
 * 3.0.16) accepts an absent `permission`, which leaves the call to Cursor's
 * own flow — the same "no opinion" Claude Code gets. Two events cannot ask:
 * `beforeReadFile` takes only allow or deny, and `preToolUse` accepts "ask"
 * but does not enforce it (cursor.com/docs/agent/hooks; in 3.0.16 only a deny
 * stops the call). So an `ask` there becomes a deny that says a person must
 * approve it, the tighter of the two, with one exception: at `preToolUse` an
 * ask from the [approval] gate (rule "approval") is passed on as `ask`, which
 * Cursor runs under its own approval flow. Turned into a deny, the default
 * gate would refuse every write Cursor makes. Every other ask (a role without
 * the tool, no role mapped) is a deny. `beforeReadFile`'s answer carries no
 * agent_message, which that event does not define.
 */
export function toCursor(v: GuardVerdict, event?: string): string {
  if (v.decision === "allow") return "{}";
  const read = event === "beforeReadFile";
  const cannotAsk = read || event === "preToolUse";
  const refused = cannotAsk && v.decision === "ask" && !(event === "preToolUse" && v.rule === "approval");
  const message = refused ? `${said(v)} A person must approve this; Cursor cannot ask at this point.` : said(v);
  const out: Record<string, string> = { permission: refused ? "deny" : v.decision, user_message: message };
  if (!read) out.agent_message = message;
  return JSON.stringify(out);
}

/**
 * Codex's answer. The same `hookSpecificOutput.permissionDecision` as Claude
 * Code's (https://learn.chatgpt.com/docs/hooks), with one difference that
 * matters: Codex documents `"ask"` as "parsed but not supported yet" and
 * carries on with the call, so gnomon cannot put a call to a person there.
 *
 *  - deny: `permissionDecision: "deny"`.
 *  - an ask from the approval gate (rule `approval`, the `[approval]` setting
 *    that asks before every mutating call): nothing, so the call goes to
 *    Codex's own approval flow, as an allow does in Claude Code. Refusing it
 *    would refuse every shell command and every patch under the default
 *    gate, and no Codex session could work. The decision is still recorded
 *    as an ask, and said on stderr (CODEX_DEFERRED).
 *  - every other ask (the role holds no such tool, an ungoverned tool under
 *    [governance], a call gnomon could not decide, no role): deny, with the
 *    reason saying a person must approve it. No Codex flow stands behind those.
 *  - Under a permission mode where nobody is asked (bypassPermissions) the
 *    guard has already turned the ask into a deny.
 */
export function toCodex(v: GuardVerdict): string {
  if (v.decision === "allow" || codexDefers(v)) return "";
  const reason =
    v.decision === "ask"
      ? `${said(v)} (Codex cannot ask, so this call is refused: a person must approve it and run it themselves.)`
      : said(v);
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  });
}

/** An ask Codex's own approval flow takes over from gnomon (see toCodex). */
export function codexDefers(v: GuardVerdict): boolean {
  return v.decision === "ask" && v.rule === "approval" && v.error === undefined;
}

/** What `gnomon guard --from codex` says on stderr when it defers an ask; `security test` reads it. */
export const CODEX_DEFERRED = "gnomon guard: ask (approval), left to Codex's own approval flow";

/**
 * Copilot's answer: a top-level `permissionDecision` ("allow", "deny" or
 * "ask") and `permissionDecisionReason` (https://docs.github.com/en/copilot/reference/hooks-configuration),
 * with the Claude-format `hookSpecificOutput` beside it for the PascalCase
 * `PreToolUse` event that reports Claude tool names. `{}` on allow: Copilot's
 * "no decision", which "does not approve the tool". Copilot itself turns an ask
 * into a deny where nobody can answer it (cloud agent, CLI autopilot).
 */
export function toCopilot(v: GuardVerdict): string {
  if (v.decision === "allow") return "{}";
  return JSON.stringify({
    permissionDecision: v.decision,
    permissionDecisionReason: said(v),
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: v.decision, permissionDecisionReason: said(v) },
  });
}

/**
 * Antigravity CLI's PreToolUse answer: `{"decision":"allow"}` or
 * `{"decision":"deny","reason":"..."}`, always exit 0. Workspace hooks
 * fail-open on non-zero crashes and only support allow/deny, so `ask` maps to
 * `deny` (fail-closed) explaining a person must approve it.
 */
export function toAntigravity(v: GuardVerdict): string {
  if (v.decision === "allow") return JSON.stringify({ decision: "allow" });
  const reason =
    v.decision === "ask"
      ? `${said(v)} (Antigravity hooks support allow/deny only, so this call is refused until a person approves it.)`
      : said(v);
  return JSON.stringify({ decision: "deny", reason });
}

/**
 * Mistral Vibe's `pre_tool` answer: JSON decision on stdout; exit 0 on allow,
 * exit 2 on deny/ask (fail-closed).
 */
export function toMistralVibe(v: GuardVerdict): string {
  if (v.decision === "allow") return JSON.stringify({ decision: "allow" });
  return JSON.stringify({ decision: v.decision, reason: said(v) });
}

/**
 * Grok CLI's PreToolUse answer: Claude-compatible `hookSpecificOutput`.
 */
export function toGrok(v: GuardVerdict): string {
  return toClaudeCode(v);
}
