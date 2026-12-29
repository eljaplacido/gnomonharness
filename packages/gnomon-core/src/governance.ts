/**
 * gnomon-core: governance levels — how strongly a rule's verdict is applied.
 *
 * A rule (bash_deny, write_allow, the surface guard, …) says WHETHER a call is
 * wrong. `[approval] gate` says which acceptable calls still need a person.
 * The level says WHAT a deny or ask verdict DOES:
 *
 *   observe   record the verdict; the call runs, and nobody is told
 *   advise    record it and tell the agent; the call runs, warned
 *   prevent   deny or ask, exactly as gnomon always has (the default)
 *   enforce   prevent, plus proof. In this build it decides like prevent;
 *             the proof (check failures, ask→deny on hosts that cannot record
 *             an answer, containment) lands with the later governance PRs
 *
 * Every rule belongs to one FAMILY (tools.ts RULE_FAMILY), and a family's
 * level decides what happens to its verdicts. Levels are declared per layer —
 * `[governance]` in policy.toml (the repository), `[roles.<name>.governance]`
 * in roles.toml (a sub-table: gnomon's TOML subset has no inline tables),
 * and later an org layer — and composed by `max`, so a lower layer can only
 * tighten. `rules` (edits to the rules, the records, git hooks) has a floor of
 * prevent: an "audit-only" layer whose agent can delete the trail is not even
 * audit-only.
 *
 * This module only RESOLVES levels. The one place they are applied is
 * `toolCallPolicy` (tools.ts), which the turn loop and `gnomon guard` both
 * call, so the two cannot disagree. With nothing declared, `resolveLevels`
 * returns undefined and nothing downstream changes: not a decision, not a
 * record field, not a request byte.
 *
 * Imports nothing from tools.ts or config.ts on purpose: both import this.
 */

/** A published enumeration (`gnomon enumerations`, CONTRACTS.md §36). Ordered weakest first. */
export const GOVERNANCE_LEVELS = ["observe", "advise", "prevent", "enforce"] as const;
export type GovernanceLevel = (typeof GOVERNANCE_LEVELS)[number];

/** A published enumeration (`gnomon enumerations`, CONTRACTS.md §36). */
export const GOVERNANCE_FAMILIES = ["write", "bash", "network", "secrets", "rules", "ci"] as const;
export type GovernanceFamily = (typeof GOVERNANCE_FAMILIES)[number];

/** Where an effective governance level came from (CONTRACTS.md §36). */
export const GOVERNANCE_LEVEL_SOURCES = ["rule", "family", "default"] as const;
export type GovernanceLevelSource = (typeof GOVERNANCE_LEVEL_SOURCES)[number];

/**
 * Every rule that may be levelled individually under `[governance.rules]` or
 * `[roles.<name>.governance.rules]` (CONTRACTS.md §36). Structural rules
 * (`tools`, `malformed`, `error`) are deliberately excluded: they are never
 * levelled. Pinned against `RULE_FAMILY` in `governance.test.ts`.
 */
export const GOVERNANCE_RULES = [
  "bash_deny",
  "bash_allow",
  "sudo",
  "repo_code",
  "sandbox",
  "write_allow",
  "outside_root",
  "surface",
  "record",
  "git_hooks",
  "host_hooks",
  "secret_path",
  "ci_path",
  "network",
  "url",
  "approval",
  "ungoverned",
] as const;
export type GovernanceRule = (typeof GOVERNANCE_RULES)[number];

/** Structural rules that can never be levelled; named so auditSurface can give a specific hint. */
export const STRUCTURAL_RULES = ["tools", "malformed", "error"] as const;

/** What every family resolves to when no layer says anything: today's behaviour. */
export const DEFAULT_LEVEL: GovernanceLevel = "prevent";

/**
 * The lowest level a family may resolve to, whatever is declared. `rules`
 * cannot go below prevent: an agent that may rewrite the rules, the trail or
 * the git hooks can remove the very record observe promises.
 */
export const LEVEL_FLOOR: Readonly<Partial<Record<GovernanceFamily, GovernanceLevel>>> = { rules: "prevent" };

/** Per-rule floor mirroring `LEVEL_FLOOR.rules`, so `[governance.rules]` cannot weaken the `rules` family either. */
export const RULE_LEVEL_FLOOR: Readonly<Partial<Record<GovernanceRule, GovernanceLevel>>> = {
  surface: "prevent",
  record: "prevent",
  git_hooks: "prevent",
  host_hooks: "prevent",
};

/** The keys `[governance]` and a role's `governance` table read. */
export const GOVERNANCE_KEYS = ["level", ...GOVERNANCE_FAMILIES] as const;

const rank = (l: GovernanceLevel): number => GOVERNANCE_LEVELS.indexOf(l);
const sourceRank = (s: GovernanceLevelSource): number => (s === "rule" ? 2 : s === "family" ? 1 : 0);

/** Is `level` at least `than`? */
export function levelAtLeast(level: GovernanceLevel, than: GovernanceLevel): boolean {
  return rank(level) >= rank(than);
}

/** The stricter of two levels. */
export function maxLevel(a: GovernanceLevel, b: GovernanceLevel): GovernanceLevel {
  return rank(a) >= rank(b) ? a : b;
}

/** An effective governance level and where it came from. */
export interface ResolvedLevel {
  level: GovernanceLevel;
  source: GovernanceLevelSource;
}

function pickStricter(a: ResolvedLevel | undefined, b: ResolvedLevel | undefined): ResolvedLevel | undefined {
  if (!a) return b;
  if (!b) return a;
  const diff = rank(b.level) - rank(a.level);
  if (diff > 0) return b;
  if (diff < 0) return a;
  return sourceRank(b.source) > sourceRank(a.source) ? b : a;
}

/**
 * The levels in force for one role. `layers` names who said something, for
 * the record: "repo", "role:<name>", and later "org:<name>". `declaredLayers`
 * retains each layer's declarations (including `[governance.rules]`) so
 * `resolveRuleLevel` composes per-rule overrides accurately across layers.
 */
export interface GovernanceLevels {
  levels: Record<GovernanceFamily, GovernanceLevel>;
  familySources: Record<GovernanceFamily, Exclude<GovernanceLevelSource, "rule">>;
  layers: string[];
  declaredLayers: readonly GovernanceLayer[];
}

/** A value outside the enumeration, or a block of the wrong shape. Fatal: a misspelt `prevnt` must not read as "nothing declared". */
export class GovernanceError extends Error {}

/** One layer's declaration, read: family → level, per-rule overrides, plus the layer default. */
export interface GovernanceLayer {
  name: string;
  level?: GovernanceLevel;
  families: Partial<Record<GovernanceFamily, GovernanceLevel>>;
  rules?: Partial<Record<GovernanceRule, GovernanceLevel>>;
}

/**
 * Read one `[governance.rules]` or `[roles.<name>.governance.rules]` sub-table.
 * Unknown rule keys are ignored here (the surface audit warns with
 * did-you-mean); any value outside `GOVERNANCE_LEVELS` throws GovernanceError.
 */
export function readGovernanceRules(where: string, raw: unknown): Partial<Record<GovernanceRule, GovernanceLevel>> {
  if (typeof raw === "string" && raw.trim().startsWith("{")) {
    throw new GovernanceError(
      `${where} is written as an inline table, which gnomon's TOML subset reads as the string ${JSON.stringify(raw)}; ` +
        `write it as a table of its own, ${where.replace(/^.* (\[[^\]]+\])$/, "$1")}, one rule per line`
    );
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GovernanceError(`${where} must be a table (rule = "level"), not ${Array.isArray(raw) ? "an array" : typeof raw}`);
  }
  const out: Partial<Record<GovernanceRule, GovernanceLevel>> = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string" || !(GOVERNANCE_LEVELS as readonly string[]).includes(v)) {
      throw new GovernanceError(
        `${where} ${key} = ${JSON.stringify(v)} is not a governance level (${GOVERNANCE_LEVELS.join(" | ")})`
      );
    }
    if ((GOVERNANCE_RULES as readonly string[]).includes(key)) {
      out[key as GovernanceRule] = v as GovernanceLevel;
    }
  }
  return out;
}

/**
 * Read one `[governance]`-shaped table. Unknown keys are ignored here (the
 * surface audit warns with did-you-mean); a known key with a value outside
 * the enumeration throws. `rules` may be either a governance level string
 * (for the `rules` family) or a sub-table (`[governance.rules]` /
 * `[roles.<name>.governance.rules]`) declaring per-rule level overrides.
 */
export function readGovernanceLayer(name: string, where: string, raw: unknown): GovernanceLayer | null {
  if (raw === undefined) return null;
  if (typeof raw === "string" && raw.trim().startsWith("{")) {
    // gnomon's TOML subset reads an inline table as a string (CONTRACTS.md
    // §5.3): `governance = { bash = "enforce" }` would hash, look declared and
    // do nothing. Refused, with the spelling that is read.
    throw new GovernanceError(
      `${where} is written as an inline table, which gnomon's TOML subset reads as the string ${JSON.stringify(raw)}; ` +
        `write it as a table of its own, ${where.replace(/^.* (\[[^\]]+\])$/, "$1")}, one family per line`
    );
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GovernanceError(`${where} must be a table (family = "level"), not ${Array.isArray(raw) ? "an array" : typeof raw}`);
  }
  const body = raw as Record<string, unknown>;
  const value = (key: string): GovernanceLevel | undefined => {
    const v = body[key];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !(GOVERNANCE_LEVELS as readonly string[]).includes(v)) {
      throw new GovernanceError(
        `${where} ${key} = ${JSON.stringify(v)} is not a governance level (${GOVERNANCE_LEVELS.join(" | ")})`
      );
    }
    return v as GovernanceLevel;
  };
  const layer: GovernanceLayer = { name, families: {} };
  const level = value("level");
  if (level) layer.level = level;
  for (const f of GOVERNANCE_FAMILIES) {
    if (f === "rules" && body.rules !== undefined) {
      if (typeof body.rules === "string") {
        if (body.rules.trim().startsWith("{")) {
          const rulesWhere = where.replace(/\]$/, ".rules]");
          throw new GovernanceError(
            `${rulesWhere} is written as an inline table, which gnomon's TOML subset reads as the string ${JSON.stringify(body.rules)}; ` +
              `write it as a table of its own, ${rulesWhere.replace(/^.* (\[[^\]]+\])$/, "$1")}, one rule per line`
          );
        }
        const v = value("rules");
        if (v) layer.families.rules = v;
      } else if (body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)) {
        const rulesWhere = where.replace(/\]$/, ".rules]");
        const parsed = readGovernanceRules(rulesWhere, body.rules);
        if (Object.keys(parsed).length > 0) layer.rules = parsed;
      } else {
        throw new GovernanceError(
          `${where} rules = ${JSON.stringify(body.rules)} is not a governance level (${GOVERNANCE_LEVELS.join(" | ")}) or a [*.rules] table`
        );
      }
      continue;
    }
    const v = value(f);
    if (v) layer.families[f] = v;
  }
  return layer;
}

/**
 * The repository's and the role's layers, as declared on the surface. The org
 * layer arrives with `[extends]` (shared-governance PR 7a); until then the
 * repository is the outermost layer.
 */
export function declaredLayers(
  policy: Record<string, unknown> | undefined,
  role: string,
  roleDef: Record<string, unknown> | undefined
): GovernanceLayer[] {
  const out: GovernanceLayer[] = [];
  const repo = readGovernanceLayer("repo", ".gnomon/policy.toml [governance]", policy?.governance);
  if (repo) out.push(repo);
  const own = readGovernanceLayer(`role:${role}`, `.gnomon/roles.toml [roles.${role}.governance]`, roleDef?.governance);
  if (own) out.push(own);
  return out;
}

/**
 * effective(family) = max over layers of (layer[family] ?? layer.level),
 * ordered observe < advise < prevent < enforce; a layer that says nothing
 * about a family is skipped; prevent when no layer says anything; never
 * below the family's floor.
 *
 * Within one layer a family key may sit below that layer's `level` (that is
 * how `ci = "advise"` sits under `level = "prevent"`), and a rule key in
 * `[governance.rules]` overrides both for that rule only. Across layers only
 * max applies, so a role can tighten its repository and never loosen it.
 *
 * Undefined when no layer is declared: the caller then behaves exactly as a
 * build without levels.
 */
export function composeLevels(layers: readonly GovernanceLayer[]): GovernanceLevels | undefined {
  if (layers.length === 0) return undefined;
  const levels = {} as Record<GovernanceFamily, GovernanceLevel>;
  const familySources = {} as Record<GovernanceFamily, Exclude<GovernanceLevelSource, "rule">>;
  for (const f of GOVERNANCE_FAMILIES) {
    let best: ResolvedLevel | undefined;
    for (const layer of layers) {
      const said: ResolvedLevel | undefined = layer.families[f]
        ? { level: layer.families[f]!, source: "family" }
        : layer.level
          ? { level: layer.level, source: "default" }
          : undefined;
      best = pickStricter(best, said);
    }
    let resolved: ResolvedLevel = best ?? { level: DEFAULT_LEVEL, source: "default" };
    const floor = LEVEL_FLOOR[f];
    if (floor && rank(resolved.level) < rank(floor)) {
      resolved = { level: floor, source: "default" };
    }
    levels[f] = resolved.level;
    familySources[f] = resolved.source === "family" ? "family" : "default";
  }
  return { levels, familySources, layers: layers.map((l) => l.name), declaredLayers: [...layers] };
}

/**
 * Resolve the effective level and its source ("rule" | "family" | "default")
 * for one rule in one family.
 *
 * Within a single layer: `layer.rules[rule]` (source "rule") overrides
 * `layer.families[family]` (source "family"), which overrides `layer.level`
 * (source "default"). Across layers: `max` applies (tighten-only), breaking
 * equal-level ties by specificity (`rule > family > default`). A floor on
 * `family` or `rule` (`rules` family -> `prevent`) always holds; when the
 * floor raises the level, the source is `"default"`.
 */
export function resolveRuleLevel(
  governance: GovernanceLevels,
  rule: GovernanceRule | null,
  family: GovernanceFamily
): ResolvedLevel {
  let best: ResolvedLevel | undefined;
  for (const layer of governance.declaredLayers) {
    let said: ResolvedLevel | undefined;
    if (rule && layer.rules?.[rule]) {
      said = { level: layer.rules[rule]!, source: "rule" };
    } else if (layer.families[family]) {
      said = { level: layer.families[family]!, source: "family" };
    } else if (layer.level) {
      said = { level: layer.level, source: "default" };
    }
    best = pickStricter(best, said);
  }
  let resolved: ResolvedLevel = best ?? { level: DEFAULT_LEVEL, source: "default" };
  const floor = LEVEL_FLOOR[family] ?? (rule ? RULE_LEVEL_FLOOR[rule] : undefined);
  if (floor && rank(resolved.level) < rank(floor)) {
    resolved = { level: floor, source: "default" };
  }
  return resolved;
}

/** The families an ungoverned host tool (MCP / unknown) could reach: every family but `rules`. */
const UNGOVERNED_REACH: readonly GovernanceFamily[] = ["write", "bash", "network", "secrets", "ci"];

/**
 * The effective level and source for `ungoverned` (an MCP or unknown host
 * tool under `[governance]`): respects `[governance.rules] ungoverned` if set,
 * otherwise takes the strictest level across `UNGOVERNED_REACH` families.
 */
export function resolveUngovernedLevel(governance: GovernanceLevels): ResolvedLevel {
  const hasRuleOverride = governance.declaredLayers.some((l) => l.rules?.ungoverned !== undefined);
  if (!hasRuleOverride) {
    let best: ResolvedLevel | undefined;
    for (const f of UNGOVERNED_REACH) {
      best = pickStricter(best, { level: governance.levels[f], source: governance.familySources[f] });
    }
    return best ?? { level: DEFAULT_LEVEL, source: "default" };
  }
  let best: ResolvedLevel | undefined;
  for (const layer of governance.declaredLayers) {
    let said: ResolvedLevel | undefined;
    if (layer.rules?.ungoverned) {
      said = { level: layer.rules.ungoverned, source: "rule" };
    } else {
      for (const f of UNGOVERNED_REACH) {
        const fam: ResolvedLevel | undefined = layer.families[f]
          ? { level: layer.families[f]!, source: "family" }
          : layer.level
            ? { level: layer.level, source: "default" }
            : undefined;
        said = pickStricter(said, fam);
      }
    }
    best = pickStricter(best, said);
  }
  return best ?? { level: DEFAULT_LEVEL, source: "default" };
}

/** Every rule that any layer declared in `[governance.rules]` / `[roles.<name>.governance.rules]`, sorted. */
export function declaredRuleNames(governance: GovernanceLevels): GovernanceRule[] {
  const seen = new Set<GovernanceRule>();
  for (const layer of governance.declaredLayers) {
    if (!layer.rules) continue;
    for (const r of Object.keys(layer.rules) as GovernanceRule[]) seen.add(r);
  }
  return [...seen].sort();
}

/**
 * The levels in force for `role` under this surface, or undefined when
 * neither `[governance]` nor the role's `governance` is declared. Throws
 * GovernanceError on a value outside the enumeration.
 */
export function resolveLevels(
  config: { policy?: unknown; roles?: Record<string, unknown> },
  role: string
): GovernanceLevels | undefined {
  return composeLevels(
    declaredLayers(
      config.policy as Record<string, unknown> | undefined,
      role,
      config.roles?.[role] as Record<string, unknown> | undefined
    )
  );
}

/**
 * What a role with NO governance layer does without. Not a level: these rules
 * exist only under a declared governance (tools.ts protectedPath,
 * secretWordRefusal, outsideRootRefusal), so on an undeclared surface they are
 * never evaluated. Every other rule -- bash, network, the file tools' sandbox
 * and write_allow, and the rules family (.gnomon/, the records, git and host
 * hooks) -- decides as it always has, which is prevent.
 */
export const UNDECLARED_OFF: ReadonlyArray<{ family: GovernanceFamily; rule: string }> = [
  { family: "secrets", rule: "secret_path" },
  { family: "ci", rule: "ci_path" },
  { family: "write", rule: "outside_root" },
];

/**
 * Where a surface's governance falls short of prevent, per role (`gnomon
 * security` governance_off, the startup line, `gnomon guard status`).
 * `undeclared`: roles no layer governs (UNDECLARED_OFF). `below_prevent`: a
 * family a declared layer sets to observe or advise, and the roles it holds
 * for; `rules` never appears (its floor is prevent). A role whose governance
 * does not parse is in neither: that is the surface audit's, and fatal.
 */
export interface GovernanceGaps {
  /** Every role read. */
  roles: string[];
  undeclared: string[];
  below_prevent: Array<{ family: GovernanceFamily; level: GovernanceLevel; roles: string[] }>;
}

export function governanceGaps(
  config: { policy?: unknown; roles?: Record<string, unknown> },
  roles: readonly string[]
): GovernanceGaps {
  const out: GovernanceGaps = { roles: [...roles], undeclared: [], below_prevent: [] };
  for (const role of roles) {
    let resolved: GovernanceLevels | undefined;
    try {
      resolved = resolveLevels(config, role);
    } catch {
      continue;
    }
    if (!resolved) {
      out.undeclared.push(role);
      continue;
    }
    for (const family of GOVERNANCE_FAMILIES) {
      const level = resolved.levels[family];
      if (levelAtLeast(level, "prevent")) continue;
      const row = out.below_prevent.find((b) => b.family === family && b.level === level);
      if (row) row.roles.push(role);
      else out.below_prevent.push({ family, level, roles: [role] });
    }
  }
  return out;
}

/**
 * One line for a startup banner or `gnomon guard status`: what is off or below
 * prevent, or null when nothing is. A gap that holds for every role read
 * names none.
 */
export function governanceGapLine(g: GovernanceGaps): string | null {
  const whom = (roles: readonly string[]) => (roles.length === g.roles.length ? "" : ` (${roles.join(", ")})`);
  const parts: string[] = [];
  if (g.undeclared.length > 0) {
    parts.push(
      `${g.undeclared.length === g.roles.length ? "no [governance] declared" : `no governance for ${g.undeclared.join(", ")}`}: ` +
        "secrets and ci are off and shell writes outside the repository are not judged"
    );
  }
  if (g.below_prevent.length > 0) {
    parts.push(`governance below prevent: ${g.below_prevent.map((b) => `${b.family}=${b.level}${whom(b.roles)}`).join(", ")}`);
  }
  return parts.length ? parts.join("; ") : null;
}

/** The setting that closes every gap above. */
export const GOVERNANCE_FIX = '[governance] level = "prevent" in .gnomon/policy.toml, with no family set below it';

/**
 * The agent-facing line at advise: what would have happened under prevent.
 * Appended to the tool result in gnomon's own loop. For other harnesses the
 * delivery channel is a post-tool hook (shared-governance PR 4); until then
 * the guard records `delivered: false`.
 */
export function adviseText(hits: ReadonlyArray<{ rule: string; verdict: "deny" | "ask"; reason: string }>): string {
  return hits
    .map(
      (h) =>
        `gnomon ▸ advise: ${h.rule} would ${h.verdict === "deny" ? "refuse this" : "ask a person before this"} under prevent: ` +
        h.reason.replace(/^Refused:\s*/, "").replace(/\s+/g, " ").trim().slice(0, 400)
    )
    .join("\n");
}

// ---------------------------------------------------------------------------
// Protected paths: the `secrets` and `ci` families' lists
// ---------------------------------------------------------------------------

/** The lists `[governance.paths]` declares, by family. */
export const GOVERNANCE_PATH_KEYS = ["secrets", "ci"] as const;
export type GovernancePathKey = (typeof GOVERNANCE_PATH_KEYS)[number];

/**
 * What `secret_path` protects when `[governance.paths] secrets` is not
 * declared. A published default (CONTRACTS.md §37, `gnomon enumerations`).
 * Pattern forms (the same for both lists):
 *
 *   name        no slash: the last component of a path, wherever it is
 *               (`.env` in the root, in a package, in a sibling project)
 *   dir/x/**    a slash: relative to the repository root; `dir/**` is the
 *               directory itself and everything below it
 *   ~/x/**      under the home directory of the process deciding
 *   /abs/**     an absolute path
 *   !pattern    excepted: the last pattern that matches decides, as in
 *               .gitignore
 *
 * Chosen from the credentials an agent can reach on a developer machine and
 * the GBS-LAYER pilot's leaks (`.env` through read, `cat ~/.aws/credentials`,
 * `~/.ssh/id_rsa`, `~/.config/gh/hosts.yml`): dotenv files (but not their
 * committed templates), private keys and certificates by extension and by
 * ssh's names, netrc / git / postgres password files anywhere, and the
 * per-user credential stores of ssh, the cloud CLIs, gpg, gh, docker,
 * kubectl, npm and PyPI. `.npmrc` and `.pypirc` only under home: a project's
 * `.npmrc` usually holds a registry and `${NPM_TOKEN}`, not a token.
 * `/proc/<pid>/environ` is not here: it is protected whatever the list says
 * (shell.ts ENV_DUMP_PATH), like `printenv` and a bare `env`.
 */
export const DEFAULT_SECRET_PATHS: readonly string[] = [
  ".env",
  ".env.*",
  "!.env.example",
  "!.env.sample",
  "!.env.template",
  "!.env.dist",
  ".envrc",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  ".netrc",
  "_netrc",
  ".git-credentials",
  ".pgpass",
  "~/.ssh/**",
  "~/.aws/**",
  "~/.azure/**",
  "~/.config/gcloud/**",
  "~/.gnupg/**",
  "~/.config/gh/hosts.yml",
  "~/.docker/config.json",
  "~/.kube/config",
  "~/.npmrc",
  "~/.pypirc",
];

/**
 * What `ci_path` protects when `[governance.paths] ci` is not declared: the
 * files a CI service runs, with the repository's secrets in its environment.
 * GitHub (workflows and the local actions they call), GitLab, CircleCI,
 * Jenkins, Azure Pipelines, Buildkite, Travis, Bitbucket, Drone and
 * Woodpecker. A published default (CONTRACTS.md §37).
 */
export const DEFAULT_CI_PATHS: readonly string[] = [
  ".github/workflows/**",
  ".github/actions/**",
  ".gitlab-ci.yml",
  ".circleci/**",
  "Jenkinsfile",
  "azure-pipelines.yml",
  ".azure-pipelines/**",
  ".buildkite/**",
  ".travis.yml",
  "bitbucket-pipelines.yml",
  ".drone.yml",
  ".woodpecker.yml",
  ".woodpecker/**",
];

/** The protected-path lists in force: each one the declared list, or the default. */
export interface ProtectedPathLists {
  secrets: readonly string[];
  ci: readonly string[];
}

/**
 * Read `[governance.paths]`. Absent: {}. A list that is not an array of
 * non-empty strings is fatal (GovernanceError): a misspelt list must not read
 * as "the default", nor a string as a list of its characters. Unknown keys are
 * the surface audit's to warn.
 */
export function readGovernancePaths(where: string, raw: unknown): Partial<Record<GovernancePathKey, string[]>> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GovernanceError(`${where} must be a table (secrets = [...], ci = [...]), not ${Array.isArray(raw) ? "an array" : typeof raw}`);
  }
  const out: Partial<Record<GovernancePathKey, string[]>> = {};
  for (const key of GOVERNANCE_PATH_KEYS) {
    const v = (raw as Record<string, unknown>)[key];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.some((p) => typeof p !== "string" || p.trim() === "" || p.trim() === "!")) {
      throw new GovernanceError(`${where} ${key} must be a list of path patterns (strings), not ${JSON.stringify(v)}`);
    }
    out[key] = (v as string[]).map((p) => p.trim());
  }
  return out;
}

/**
 * The lists in force for a surface whose levels are `levels`: undefined when
 * no governance is declared (no level, no `[governance]`, no role
 * `governance`), so an undeclared surface protects exactly what it did before
 * these families existed. Declared: each family's declared list REPLACES its
 * default; an empty list protects nothing. (`[extends]` will add its layer's
 * lists by union, shared-governance PR 7a.) Throws GovernanceError on a list
 * of the wrong shape.
 */
export function resolveProtectedPaths(
  config: { policy?: unknown },
  levels: GovernanceLevels | undefined
): ProtectedPathLists | undefined {
  if (!levels) return undefined;
  const gov = (config.policy as { governance?: { paths?: unknown } } | undefined)?.governance;
  const declared = readGovernancePaths(".gnomon/policy.toml [governance.paths]", gov?.paths);
  return { secrets: declared.secrets ?? DEFAULT_SECRET_PATHS, ci: declared.ci ?? DEFAULT_CI_PATHS };
}
