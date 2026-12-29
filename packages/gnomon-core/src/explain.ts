/**
 * gnomon-core: Self-explanation
 *
 * `/explain <topic>` answers three questions about a feature, in order:
 * what it is, how *this* repository currently has it set, and what to do next.
 *
 * The middle one is the point. Documentation explains the feature in the
 * abstract; a reader then has to work out whether any of it applies to the
 * project in front of them. These explanations read the live surface, so
 * "approval is on_write" is a fact about your repository rather than a default
 * someone might have changed.
 *
 * No model call: an explanation that varied run to run would be a poor way to
 * learn what a deterministic harness does.
 */

import { GnomonConfig, resolveContext, resolveRouting, resolveEndpoint, listEndpoints, endpointClass, listRoles, recomputeManifest, resolveVerify, resolveExtraRoots, resolveApprovalGate, resolveReadonlyBash, resolveSandboxLevel, endpointKind, resolveExec } from "./config.js";
import { resolve as resolvePath } from "node:path";
import { resolveAudit } from "./audit.js";
import { resolveSessionStore } from "./session_store.js";
import { loadSkills, loadProposedSkills } from "./skills.js";
import { buildToolSet, MUTATING, RULE_FAMILY, osSandboxSummary, osSandboxForbid } from "./tools.js";
import { resolveAfterRefusal } from "./after_refusal.js";
import {
  GOVERNANCE_FAMILIES,
  GovernanceError,
  declaredRuleNames,
  resolveLevels,
  resolveRuleLevel,
  resolveUngovernedLevel,
  type GovernanceFamily,
  type GovernanceRule,
} from "./governance.js";

export interface Explanation {
  topic: string;
  /** One line for the topic list */
  summary: string;
  /** What it is */
  what: string[];
  /** How this repository has it — read from the live surface */
  here: string[];
  /** What to do with it */
  next: string[];
}

const bullet = (s: string) => `  ${s}`;

type Builder = (config: GnomonConfig, role: string) => Explanation;

/**
 * The one-line summary for every topic — the single source of truth.
 *
 * There were two. Each builder carried a `summary:` string literal, and this
 * map restated them for the `/explain` index, which is the only place the
 * one-liner is shown as a list. Three topics were never added to the map, so
 * `/explain` printed:
 *
 *     /explain routing
 *     /explain sandbox
 *     /explain verify
 *
 * with nothing after the name, while `/explain routing` itself rendered its
 * summary correctly. A duplicated string is a string that will disagree with
 * itself; the builders now read from here, and `TOPICS` is keyed by this
 * object, so a topic with no summary — or a summary with no topic — does not
 * compile.
 */
const SUMMARIES = {
  approval: "Which tool calls need your sign-off before they run",
  audit: "A tamper-evident record of what happened and who approved it",
  context: "How much of the conversation the model still sees",
  endpoints: "Where inference goes — local, or any OpenAI-shaped API",
  governance: "How strongly each rule family — and any per-rule override — is applied",
  manifest: "The content hash of everything that decides how the agent behaves",
  roles: "Who answers a turn, and what they are allowed to touch",
  routing: "Which role answers a turn, and why that is a declared rule rather than a judgement",
  sandbox: "What the level actually confines — and what it does not",
  sessions: "Conversations survive closing the terminal",
  skills: "Notes the repository keeps about itself, reused every session",
  tools: "What the agent can actually do, and what it cannot",
  verify: "The one check that can contradict the model's account of its own work",
} as const satisfies Record<string, string>;

export type ExplainTopic = keyof typeof SUMMARIES;

const TOPICS: Record<ExplainTopic, Builder> = {
  routing: (config, role) => {
    const r = resolveRouting(config);
    const rules = r.rules ?? [];
    return {
      topic: "routing",
      summary: SUMMARIES.routing,
      what: [
        "Three modes. 'manual' — your current role answers, and a /role prefix",
        "routes one turn. 'suggest' — a rule proposes and you confirm. 'auto' —",
        "the rule picks and the harness says which one fired.",
        "",
        "The rules are regexes in config.toml, not the model's opinion. The same",
        "input picks the same role on every machine, which is what makes a routed",
        "run reproducible. An explicit prefix always wins, in every mode.",
      ],
      here: [
        `mode            ${r.mode}`,
        `default role    ${r.default}`,
        `current role    ${role}`,
        `rules declared  ${rules.length}`,
        ...rules.slice(0, 8).map((x) => bullet(`${x.role.padEnd(12)} ${x.match}${x.why ? `   — ${x.why}` : ""}`)),
        ...(rules.length > 8 ? [bullet(`… and ${rules.length - 8} more`)] : []),
      ],
      next: [
        "/mode manual|suggest|auto changes it for this session; config.toml changes",
        "it for the repository — and moves the surface hash, so the change is",
        "visible in the trail.",
        "",
        "Run 'suggest' until the rules stop surprising you, then promote to 'auto'.",
        "A non-interactive run has nobody to ask, so it treats 'suggest' as manual",
        "rather than promoting itself.",
      ],
    };
  },

  verify: (config) => {
    const v = resolveVerify(config);
    return {
      topic: "verify",
      summary: SUMMARIES.verify,
      what: [
        "A command the surface names, run by the harness after a turn that changed",
        "files. Not the agent's own test call — the agent reports a belief, and",
        "this is the only thing in the loop that can disagree with it.",
        "",
        "It exists because a benchmark turn once wrote a hundred-line setup script,",
        "ran 'bash -n' on it, reported 'syntax check passed' and stopped. Nothing",
        "had been installed: bash -n parses, it does not run.",
        "",
        "There is no default command. A repository that declares nothing pays",
        "nothing — running whatever the agent just wrote would be a destructive",
        "default, since deploy.sh is a shell script too.",
      ],
      here: v
        ? [
            `command         ${v.command}`,
            `runs            ${v.after === "write" ? "after a turn that changed files" : "after every turn"}`,
            `max rounds      ${v.max_rounds}`,
            ...(v.test_must_fail_first ? [bullet("new tests must fail before they pass")] : []),
          ]
        : [
            "No [verify] block — nothing is run, and nothing can contradict the",
            "model here. That is the default, and it is a deliberate one.",
          ],
      next: [
        "Declare it in policy.toml, e.g. command = \"pnpm -r test\". It runs through",
        "the ordinary bash tool, so bash_deny, the sandbox level and the tool",
        "timeout all apply — it is not a privileged path.",
        "",
        "Under approval = \"always\" it asks before running, like everything else.",
        "A declined check is recorded as declined rather than passed.",
      ],
    };
  },

  sandbox: (config, role) => {
    const policy = (config.policy ?? {}) as { sandbox?: { level?: string; network?: boolean } };
    const level = resolveSandboxLevel(config);
    const extra = resolveExtraRoots(config);
    const allow = config.roles[role]?.bash_allow ?? [];
    const deny = config.roles[role]?.bash_deny ?? [];
    const ex = resolveExec(config, role);
    const execLine =
      ex.mode === "os"
        ? `os — ${osSandboxSummary(policy.sandbox?.network === true, undefined, ex.reads, osSandboxForbid(resolvePath(config.gnomonDir, ".."), extra)).line.replace(/^sandbox: exec = "os" /, "")}`
        : ex.invalid !== undefined
          ? `${JSON.stringify(ex.invalid)} — not a value this build knows: bash REFUSES every command until it is "off", "docker" or "os"`
        : ex.mode === "docker"
          ? `docker (${ex.image}), network ${ex.network ? "on" : "none"}`
          : "off — bash runs on the host, bounded by the rules above only";
    return {
      topic: "sandbox",
      summary: SUMMARIES.sandbox,
      what: [
        "Under 'confined' and 'strict', every TOOL PATH is resolved and must land",
        "inside the repository root, or inside a root the surface has granted.",
        "'../' and absolute paths are both caught, and symlinks are resolved",
        "first, so a link inside the repository cannot redirect a write out of it.",
        "",
        "It does NOT govern bash. 'strict' will still run 'cat /etc/passwd'. A role",
        "that runs builds and installers cannot have its shell enumerated in",
        "advance, so bash is bounded by bash_allow and bash_deny instead — and an",
        "allow-list is only as tight as its least-constrained entry. One that",
        "admits an interpreter or a compiler admits everything they can run.",
        "",
        "bash_allow and bash_deny read each command as the shell will run it —",
        "`rm -fr` is `rm -rf`, and what `find -exec`, `xargs` or `sh -c` runs is",
        "checked too — but they are an INTENT FILTER, not containment. They stop",
        "a denied operation asked for in another common spelling; they cannot",
        "stop code. `python -c 'shutil.rmtree(...)'` has no `rm` in it to match.",
        "",
        "network = false refuses webfetch, and refuses curl, wget, nc, ssh,",
        "connecting one-liners, git to a URL and a registry URL in bash — the",
        "same kind of filter. A script or a package manager still reaches the",
        "network.",
        "",
        "[sandbox] exec decides where bash runs, and is the containment. 'off' is",
        "the host. 'docker' is a container that sees only the repository, with no",
        "network unless network = true. 'os' is the host under a kernel sandbox",
        "(Landlock on Linux, sandbox-exec on macOS): writes only inside the root",
        "and a per-call temp dir, and with network = false no egress (loopback",
        "stays reachable). With reads = 'scoped' (Linux) reads are confined too:",
        "credential stores in $HOME are unreadable. 'os' refuses to run a command",
        "on a machine that cannot enforce it.",
      ],
      here: [
        `level           ${level}`,
        `network         ${policy.sandbox?.network === false ? "declared off (webfetch and network clients in bash refused; not isolation)" : "not declared off"}`,
        `granted roots   ${extra.length === 0 ? "none — the repository root only" : `${extra.length} declared`}`,
        ...extra.map((r) => bullet(r)),
        `bash_allow      ${allow.length === 0 ? `none declared — role "${role}" may run anything not denied` : `${allow.length} pattern(s)`}`,
        ...allow.slice(0, 6).map((x) => bullet(x)),
        `bash_deny       ${deny.length} pattern(s)`,
        `exec            ${execLine}`,
        `reads           ${ex.reads === "scoped" ? `scoped${ex.readRoots.length > 0 ? `, ${ex.readRoots.length} read_roots declared` : ""}` : ex.reads}` +
          (ex.mode === "os" ? "" : ' (read only under exec = "os")'),
      ],
      next: [
        "To let the agent reach one other checkout, name it rather than turning",
        "the sandbox off:  extra_roots = [\"../sibling-checkout\"]  in policy.toml.",
        "Relative, so it means the same thing on every clone, and hashed with the",
        "rest of the surface so the grant is visible in the trail.",
        "",
        "gnomon warns at startup when a role's bash_allow admits something that",
        "runs arbitrary code. That warning is worth reading rather than silencing.",
      ],
    };
  },

  governance: (config, role) => {
    const here: string[] = [`role            ${role}`];
    try {
      const g = resolveLevels(config, role);
      if (!g) {
        here.push(
          "status          undeclared — neither [governance] nor [roles." + role + ".governance] is set",
          "                secret_path, ci_path and outside_root are off; other rules decide at prevent"
        );
      } else {
        here.push(`layers          ${g.layers.join(" → ")}`);
        here.push("families");
        for (const f of GOVERNANCE_FAMILIES) {
          here.push(bullet(`${f.padEnd(14)} ${g.levels[f].padEnd(8)} (${g.familySources[f]})`));
        }
        const overridden = declaredRuleNames(g);
        if (overridden.length === 0) {
          here.push("rule overrides  none declared");
        } else {
          here.push(`rule overrides  ${overridden.length} declared`);
          for (const rule of overridden) {
            const decls = g.declaredLayers
              .filter((l) => l.rules?.[rule] !== undefined)
              .map((l) => `${l.name}=${l.rules![rule]}`);
            const rf = rule === "ungoverned" ? null : RULE_FAMILY[rule as keyof typeof RULE_FAMILY];
            if (rule === "ungoverned") {
              const res = resolveUngovernedLevel(g);
              const detail =
                res.source === "rule"
                  ? `rule override (${decls.join(", ")})`
                  : `${res.source} (declared ${decls.join(", ")}; stricter layer holds)`;
              here.push(bullet(`${rule.padEnd(14)} ${res.level.padEnd(8)} (${detail})`));
            } else if (rf === "by_tool") {
              const fams: GovernanceFamily[] =
                rule === "sandbox" ? ["write", "bash", "secrets"] : ["write", "bash", "network"];
              const resolved = fams.map((f) => ({ f, res: resolveRuleLevel(g, rule as GovernanceRule, f) }));
              const same = resolved.every(
                (x) => x.res.level === resolved[0]!.res.level && x.res.source === resolved[0]!.res.source
              );
              if (same) {
                const { level, source } = resolved[0]!.res;
                const detail =
                  source === "rule"
                    ? `rule override (${decls.join(", ")}; by-tool across ${fams.join("/")})`
                    : `${source} (declared ${decls.join(", ")}; stricter layer holds)`;
                here.push(bullet(`${rule.padEnd(14)} ${level.padEnd(8)} (${detail})`));
              } else {
                const parts = resolved.map((x) => `${x.f}=${x.res.level}[${x.res.source}]`).join(", ");
                here.push(bullet(`${rule.padEnd(14)} ${parts} (declared ${decls.join(", ")})`));
              }
            } else if (rf) {
              const res = resolveRuleLevel(g, rule as GovernanceRule, rf);
              const famLevel = g.levels[rf];
              const detail =
                res.source === "rule"
                  ? `rule override (${decls.join(", ")}; family ${rf} is ${famLevel})`
                  : `${res.source} (declared ${decls.join(", ")}; family ${rf} is ${famLevel})`;
              here.push(bullet(`${rule.padEnd(14)} ${res.level.padEnd(8)} (${detail})`));
            }
          }
        }
      }
    } catch (err) {
      here.push(`ERROR           ${err instanceof GovernanceError ? err.message : String(err)}`);
    }
    return {
      topic: "governance",
      summary: SUMMARIES.governance,
      what: [
        "Four levels — observe, advise, prevent, enforce — decide what a rule's",
        "deny or ask verdict does. Set per family (write, bash, network, secrets,",
        "rules, ci) under [governance] in policy.toml and per role under",
        "[roles.<name>.governance] in roles.toml.",
        "",
        "Individual rules can be promoted or shadowed one at a time through",
        "[governance.rules] and [roles.<name>.governance.rules]. Within a layer,",
        "a rule override wins over its family level and layer default; across",
        "layers only max applies, so a role can tighten its repository and never",
        "loosen it. The rules family (surface, record, git_hooks, host_hooks)",
        "has a floor of prevent.",
      ],
      here,
      next: [
        "Promote one rule out of shadow without moving its whole family:",
        "  [governance]",
        '  write = "observe"',
        "  [governance.rules]",
        '  outside_root = "enforce"',
        "",
        "Tighten a single rule for one role in .gnomon/roles.toml:",
        `  [roles.${role}.governance.rules]`,
        '  secret_path = "enforce"',
      ],
    };
  },

  manifest: (config) => {
    const { manifest, surface_hash } = recomputeManifest(config.gnomonDir);
    const present = manifest.filter((s) => s.sha256);
    return {
      topic: "manifest",
      summary: SUMMARIES.manifest,
      what: [
        "Every file in .gnomon/ is hashed -- except skills/proposed/ and",
        "extensions/, which are excluded because nothing loads them -- and those",
        "hashes are folded into one surface hash. Absence counts: a missing file",
        "is not an empty file.",
        "",
        "It answers 'why did it behave that way' — behaviour is a function of the",
        "surface, so identical hashes mean identical rules.",
      ],
      here: [
        `surface hash   ${surface_hash}`,
        `files hashed   ${present.length} of ${manifest.length} declared`,
        ...present.slice(0, 12).map((s) => bullet(`${s.sha256!.slice(0, 12)}  ${s.path}`)),
        ...(present.length > 12 ? [bullet(`… and ${present.length - 12} more`)] : []),
      ],
      next: [
        "The hash changes when you edit anything in .gnomon/ — that is intended,",
        "and it is how accepting a skill or changing a model becomes visible.",
        "",
        "It is stamped on every audit record, so a trail can be traced back to the",
        "exact configuration that produced it. `gnomon surface manifest` prints the",
        "full JSON.",
      ],
    };
  },

  approval: (config, role) => {
    const gate = resolveApprovalGate(config);
    const set = buildToolSet(config, role);
    const gated = set.schemas
      .map((t) => t.function.name)
      .filter((n) => gate === "always" || MUTATING.has(n));
    const afterRefusal = resolveAfterRefusal(config);
    return {
      topic: "approval",
      summary: SUMMARIES.approval,
      what: [
        "Nothing that changes your repository runs without you seeing it first.",
        "Writes and edits show a real diff; commands show the command.",
        "",
        "bash is gated too, because a command can write anything.",
      ],
      here: [
        `gate           ${gate}`,
        `gated for ${role}   ${gated.join(", ") || "(nothing — this role cannot mutate)"}`,
        `repo_code      ${(config.policy as { approval?: { repo_code?: unknown } } | undefined)?.approval?.repo_code === true ?"on — npm test, make, pip install -e . and the like always ask" : "off — they ask only as the gate says"}`,
        `readonly_bash  ${resolveReadonlyBash(config) === "allow" ? "allow — under on_write, a bash call read as read-only (ls, cat, rg, git status/log/diff) does not ask" : "ask — under on_write every bash call asks"}`,
        // Only when declared: a line saying "off" on every surface would be a
        // setting nobody asked about, printed as if it mattered.
        ...(afterRefusal.mode === "ask"
          ? [
              `after_refusal  ask — for ${afterRefusal.calls} gated call${afterRefusal.calls === 1 ? "" : "s"} after a refusal,`,
              `               one naming what was refused is asked, standing approval or not`,
            ]
          : []),
      ],
      next: [
        "At a prompt: [y]es, [a]ll this turn, [s]ession, [N]o.",
        "'all this turn' is the one to reach for during a survey.",
        "",
        "Change it in .gnomon/policy.toml → [approval] gate.",
        "repo_code = true there asks before every call that runs code the",
        "repository defines (package.json scripts, a Makefile): the command line",
        "does not show that code, so no rule can judge it. A sandbox contains it.",
        "readonly_bash = \"allow\" there stops on_write asking before a bash call a",
        "conservative reader proves read-only; anything it cannot account for asks.",
      ],
    };
  },

  roles: (config, role) => {
    const routing = resolveRouting(config);
    return {
      topic: "roles",
      summary: SUMMARIES.roles,
      what: [
        "A role bundles a model, an endpoint, and a tool list. The tool list is",
        "the real boundary — a verifier has no write tool, so it cannot alter what",
        "it judges, however it is prompted.",
        "",
        "max_steps is a checkpoint, not a wall: on reaching it the harness",
        "compacts the turn's working context and continues. max_steps_total is",
        "where it actually stops — a session left running unattended cannot",
        "depend on someone noticing a stall and re-prompting.",
        "",
        "A turn also stops early if the same tool call repeats: a circle is not",
        "progress, and on autopilot it would burn the whole budget.",
      ],
      here: [
        `current        ${role}`,
        "steps          per-leg / ceiling",
        `mode           ${routing.mode}`,
        ...listRoles(config).map((r) => {
          const def = config.roles[r];
          const tools = Array.isArray(def.tools) ? def.tools.join(", ") : "all declared";
          // An unset max_steps is not "unlimited" — it is a default of 12 that
          // used to be invisible. Show the effective number either way.
          const per = typeof def.max_steps === "number" ? def.max_steps : 12;
          const total =
            typeof def.max_steps_total === "number" ? def.max_steps_total : per * 8;
          const steps = `${per}/${total}${
            typeof def.max_steps === "number" ? "" : " (default)"
          }`;
          return bullet(
            `${r.padEnd(12)} ${(def.model ?? "?").padEnd(22)} ${steps.padEnd(14)} ${tools}${
              r === role ? "  ← current" : ""
            }`
          );
        }),
      ],
      next: [
        "/role <name>       switch for the session",
        "/plan <text>       route one turn without switching",
        "/mode suggest      let the rules propose, you confirm",
        "",
        "Edit .gnomon/roles.toml to change a model, endpoint, or tool list.",
      ],
    };
  },

  endpoints: (config) => {
    const roles = listRoles(config);
    return {
      topic: "endpoints",
      summary: SUMMARIES.endpoints,
      what: [
        "An endpoint is a URL and a request shape. Roles point at one by name.",
        "Declaring an endpoint does nothing on its own; nothing reaches it until",
        "a role names it.",
        "",
        "Credentials are referenced by variable NAME, never by value, so the",
        "surface can be committed.",
      ],
      here: listEndpoints(config).flatMap((name) => {
        const ep = resolveEndpoint(config, name);
        const primary = roles.filter((r) => (config.roles[r]?.endpoint ?? "local") === name);
        const fb = roles.filter((r) => config.roles[r]?.fallback?.endpoint === name);
        const key = ep.api_key_env
          ? `  key $${ep.api_key_env} ${process.env[ep.api_key_env] ? "(set)" : "(NOT SET)"}`
          : "";
        const cls = endpointClass(ep.url, endpointKind(ep), ep.provider);
        return [
          bullet(`${name.padEnd(8)} ${ep.url}  [${endpointKind(ep)}] · ${cls.where} · ${cls.provider}${key}`),
          bullet(
            `         ${
              primary.length || fb.length
                ? `${primary.length ? `used by ${primary.join(", ")}` : ""}${
                    fb.length ? `${primary.length ? "; " : ""}fallback for ${fb.join(", ")}` : ""
                  }`
                : "nothing routes here"
            }`
          ),
        ];
      }),
      next: [
        "/models            what each endpoint actually offers",
        "",
        "The model tag must be one the endpoint hosts: a cloud endpoint (zen,",
        "openrouter) serves its own tags; a local one (Ollama) serves your local",
        "models. Do not put a local tag on a cloud endpoint, or the reverse.",
        "",
        "To put a role on a hosted (cloud) model:",
        '  [roles.plan]',
        '  model = "a-tag-that-endpoint-hosts"',
        '  endpoint = "zen"',
        "",
        "Or keep a local model primary and reach the cloud only on failure:",
        '  [roles.implement.fallback]',
        '  model = "a-tag-that-endpoint-hosts"',
        '  endpoint = "zen"',
      ],
    };
  },

  context: (config) => {
    const ctx = resolveContext(config);
    return {
      topic: "context",
      summary: SUMMARIES.context,
      what: [
        "Older turns fall out of the window as it fills. What happens to them is",
        "`compaction`: dropped, reduced to their prompts, or folded into a running",
        "summary by a cheap model.",
        "",
        "Failed turns and <think> blocks are never replayed.",
      ],
      here: [
        `policy         ${ctx.policy}`,
        `budget         ${ctx.max_context_tokens} tokens`,
        `keep oldest    ${ctx.retain_after} tokens`,
        `compaction     ${ctx.compaction}${
          ctx.compaction === "summary" ? ` (via ${ctx.summary_role})` : ""
        }`,
      ],
      next: [
        "/context           what is in the window right now",
        "/reset             the same as /new; it does not clear in place",
        "",
        'compaction = "summary" keeps long sessions coherent, at the cost of exact',
        "reproducibility — it asks a model what mattered.",
      ],
    };
  },

  skills: (config) => {
    const active = loadSkills(config);
    const pending = loadProposedSkills(config);
    return {
      topic: "skills",
      summary: SUMMARIES.skills,
      what: [
        "A skill is a durable fact about this project — how it builds, where things",
        "live, a convention worth not rediscovering. Matching skills are added to",
        "the prompt automatically.",
        "",
        "An agent can propose one but cannot activate it. .gnomon/ is hashed, and",
        "an agent rewriting its own instructions mid-session would break the claim",
        "that the same surface produces the same behaviour.",
      ],
      here: [
        `in use         ${active.length}`,
        ...active.map((s) => bullet(`${s.id} — ${s.description ?? s.name}`)),
        `proposed       ${pending.length}`,
        ...pending.map((s) => bullet(`${s.id} — ${s.description ?? s.name}`)),
      ],
      next: [
        "/role coordinator, then ask it to propose a skill.",
        "gnomon skill accept <id>    review, then activate — changes the surface hash",
        "gnomon skill reject <id>    discard",
      ],
    };
  },

  audit: (config) => {
    const a = resolveAudit(config);
    return {
      topic: "audit",
      summary: SUMMARIES.audit,
      what: [
        "Every turn, tool call and approval decision, appended to a hash-chained",
        "JSONL trail carrying the surface hash that produced the behaviour.",
        "",
        "record = 'metadata' writes decisions and outcomes but no prompt or",
        "response text, so a trail can be kept where the content cannot.",
      ],
      here: [
        `enabled        ${a.enabled}`,
        `directory      ${a.dir}`,
        `detail         ${a.record}`,
        `chained        ${a.chain}`,
        ...(a.invalid_redact.length
          ? [`WARNING        ${a.invalid_redact.length} redaction pattern(s) do not compile`]
          : []),
      ],
      next: [
        "gnomon audit verify   re-hash the chain; exit 1 if a record was altered",
        "",
        "Turn it on in .gnomon/config.toml → [audit] enabled = true.",
        "It is an evidence layer, not a compliance claim.",
      ],
    };
  },

  sessions: (config) => {
    const st = resolveSessionStore(config);
    return {
      topic: "sessions",
      summary: SUMMARIES.sessions,
      what: [
        "The conversation is saved after every turn. Resuming replays it — but not",
        "the rules that produced it, which always come from the current surface.",
        "A snapshot records the hash it ran under, so a changed surface is reported.",
      ],
      here: [`persist        ${st.persist}`, `directory      ${st.dir}`, `keep           ${st.keep}`],
      next: [
        "gnomon sessions              list them",
        "gnomon prompt --continue     resume the most recent",
        "/session                     this session's id",
      ],
    };
  },

  tools: (config, role) => {
    const set = buildToolSet(config, role);
    const allow = config.roles[role]?.bash_allow;
    const paths = config.roles[role]?.write_allow;
    return {
      topic: "tools",
      summary: SUMMARIES.tools,
      what: [
        "read, bash, write, edit, skill. The model receives schemas for whatever",
        "this role may call and nothing else — a withheld tool is not something it",
        "is asked to avoid, it is absent.",
        "",
        "bash can write anything, so a role holding it is not read-only unless",
        "bash_allow narrows which commands it may run. Withholding edit stops a",
        "role revising a file, not creating one, so write_allow is what confines",
        "it to a part of the tree.",
      ],
      here: [
        `role           ${role}`,
        `available      ${set.schemas.map((t) => t.function.name).join(", ") || "(none)"}`,
        ...(set.withheld.length ? [`withheld       ${set.withheld.join(", ")}`] : []),
        ...(set.disabled.length ? [`disabled       ${set.disabled.join(", ")}`] : []),
        `bash_allow     ${allow?.length ? allow.join("  ") : "(any command)"}`,
        `write_allow    ${paths?.length ? paths.join("  ") : "(anywhere in the sandbox)"}`,
      ],
      next: [
        "/tools             this list, any time",
        "",
        'Narrow a role in .gnomon/roles.toml: tools = ["read", "bash"], and',
        "bash_allow = ['^cargo\\\\s'] to make read-only mean it.",
        'write_allow = ["docs/**"] confines what a writing role may touch.',
      ],
    };
  },
};

export function explainTopics(): Array<{ topic: ExplainTopic; summary: string }> {
  return (Object.keys(TOPICS) as ExplainTopic[])
    .sort()
    .map((topic) => ({ topic, summary: SUMMARIES[topic] }));
}

/** Build the explanation for a topic, or null when it is not one. */
export function explain(
  config: GnomonConfig,
  role: string,
  topic: string
): Explanation | null {
  // `topic` is whatever the user typed, so it is narrowed here rather than
  // asserted: an unknown name is a null return, not an index into the table.
  const key = topic.toLowerCase().trim();
  if (!Object.prototype.hasOwnProperty.call(TOPICS, key)) return null;
  return TOPICS[key as ExplainTopic](config, role);
}

/** Topic names, for completion and the index. */
export function topicNames(): string[] {
  return Object.keys(TOPICS).sort();
}
