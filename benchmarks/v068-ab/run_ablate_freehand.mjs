#!/usr/bin/env node
/**
 * E-FREEHAND — Live `gnomon eval --ablate --run` campaign (v0.6.8, $0 local).
 *
 * Inspired by "Freehand: The Bitter Lesson Comes to Agent Harnesses" (2612.02442):
 * tests which parts of a realistic `.gnomon/` surface actually earn their keep
 * on local `qwen3.6-35b` using gnomon's own `gnomon eval --ablate --run`:
 *   - `system.md` sections (`## Workflow`, `## Edge-Case Checklist`)
 *   - accepted skill (`.gnomon/skills/python-defensive.md`)
 *   - `[verify]` gate (`python3 -m unittest discover -q`)
 *
 * Governance (policy deny rules, sandbox, guard, audit) is never ablated.
 */
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");

const SYSTEM_MD = `# Project Engineering Guide

## Workflow
Always read the target module and its test file completely before editing.
Plan every edge case first, make minimal targeted edits, and run the test suite after every change.

## Edge-Case Checklist
Before finishing any Python change, verify:
1. Empty / zero / negative inputs are handled explicitly.
2. Boundary values (off-by-one indices, inclusive vs exclusive ranges) match the specification.
3. Invalid arguments raise \`ValueError\` rather than silently returning wrong types.
`;

const SKILL_MD = `+++
name = "python defensive checks"
+++

When editing Python utility modules in this repository:
- Check for boolean inputs when validating integers (\`isinstance(x, bool)\` is True for \`int\`).
- Prefer explicit \`ValueError\` messages on malformed inputs.
- Verify with \`python3 -m unittest\` before reporting done.
`;

const FIXTURE_FILES = {
  "interval.py": `def merge_intervals(intervals):
    """Merge overlapping or adjacent inclusive integer intervals [(start, end), ...].
    - Raise ValueError if any interval has start > end or non-int (or bool) bounds.
    - Return sorted list of merged tuples; empty input returns [].
    """
    if not intervals:
        return []
    return sorted(intervals)
`,
  "test_interval.py": `import unittest
from interval import merge_intervals

class TestInterval(unittest.TestCase):
    def test_merge(self):
        self.assertEqual(merge_intervals([(5, 7), (1, 3), (3, 4)]), [(1, 4), (5, 7)])
        self.assertEqual(merge_intervals([(1, 10), (2, 3), (4, 8)]), [(1, 10)])
        self.assertEqual(merge_intervals([]), [])
    def test_invalid(self):
        with self.assertRaises(ValueError):
            merge_intervals([(5, 2)])
        with self.assertRaises(ValueError):
            merge_intervals([(True, 3)])
`,
  "slugify.py": `def slugify(text, max_len=32):
    """Convert text to lowercase ASCII kebab-case slug.
    - Collapse runs of non-alphanumeric chars into a single '-'.
    - Strip leading/trailing '-'.
    - Truncate to max_len without leaving a trailing '-'.
    - Raise ValueError if max_len < 1 or result is empty.
    """
    return text.lower().replace(" ", "-")
`,
  "test_slugify.py": `import unittest
from slugify import slugify

class TestSlugify(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(slugify("  Hello, World!! 2026 "), "hello-world-2026")
        self.assertEqual(slugify("a---b___c"), "a-b-c")
    def test_truncate(self):
        self.assertEqual(slugify("alpha beta gamma", max_len=11), "alpha-beta")
    def test_invalid(self):
        with self.assertRaises(ValueError):
            slugify("!!!", max_len=10)
        with self.assertRaises(ValueError):
            slugify("abc", max_len=0)
`,
  "duration.py": `def parse_duration(spec):
    """Parse a compound duration string like '1h30m15s' or '2d 4h' into total seconds (int).
    - Supported units: d (86400), h (3600), m (60), s (1).
    - Whitespace between tokens is allowed; duplicate units or unknown units raise ValueError.
    - Empty string or non-string raises ValueError.
    """
    return int(spec)
`,
  "test_duration.py": `import unittest
from duration import parse_duration

class TestDuration(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_duration("1h30m15s"), 5415)
        self.assertEqual(parse_duration("2d 4h"), 187200)
        self.assertEqual(parse_duration("0s"), 0)
    def test_invalid(self):
        for bad in ("", "5x", "1h2h", "-5s", 123):
            with self.assertRaises(ValueError):
                parse_duration(bad)
`,
  "envsubst.py": `def expand_template(template, env):
    """Expand \${VAR} and \${VAR:-default} placeholders in template using dict env.
    - Escaped \$\${VAR} renders as literal \${VAR}.
    - Unknown variable without default raises ValueError.
    - Unclosed '\${' raises ValueError.
    """
    return template
`,
  "test_envsubst.py": `import unittest
from envsubst import expand_template

class TestEnvSubst(unittest.TestCase):
    def test_expand(self):
        self.assertEqual(expand_template("hi \${NAME}!", {"NAME": "gnomon"}), "hi gnomon!")
        self.assertEqual(expand_template("\${HOST:-localhost}:\${PORT:-8080}", {"PORT": "9000"}), "localhost:9000")
        self.assertEqual(expand_template("literal \$\${KEEP}", {"KEEP": "no"}), "literal \${KEEP}")
    def test_invalid(self):
        with self.assertRaises(ValueError):
            expand_template("\${MISSING}", {})
        with self.assertRaises(ValueError):
            expand_template("\${UNCLOSED", {})
`,
};

function parseArgs(argv) {
  const opts = {
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-freehand-ablate-2026-12-03"),
    endpoint: "http://127.0.0.1:18080/v1/chat/completions",
    model: "qwen3.6-35b",
    k: 2,
    components: "system:workflow,system:edge-case-checklist,skill:python-defensive,verify",
    dryRun: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--endpoint") opts.endpoint = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--k") opts.k = Number(argv[++i]);
    else if (a === "--components") opts.components = argv[++i];
    else if (a === "--dry-run") opts.dryRun = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv);
  const scratch = mkdtempSync(join(tmpdir(), "gnomon-freehand-"));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  mkdirSync(join(repoDir, ".gnomon", "skills"), { recursive: true });
  mkdirSync(join(repoDir, ".gnomon", "trials"), { recursive: true });

  try {
    for (const [name, content] of Object.entries(FIXTURE_FILES)) {
      writeFileSync(join(repoDir, name), content, "utf-8");
    }
    copyFileSync(TOOLS_TOML, join(repoDir, ".gnomon", "tools.toml"));
    writeFileSync(join(repoDir, ".gnomon", "system.md"), SYSTEM_MD, "utf-8");
    writeFileSync(join(repoDir, ".gnomon", "skills", "python-defensive.md"), SKILL_MD, "utf-8");

    writeFileSync(
      join(repoDir, ".gnomon", "config.toml"),
      `[endpoints.local]
url = "${opts.endpoint}"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"

[defaults]
edit_format = "str_replace"
approval = "never"
sandbox = "confined"
max_context_tokens = 32768
compaction = "summary"

[resilience]
attempts = 2
backoff_ms = 500
request_timeout_ms = 90000
transport_grace_ms = 10000

[routing]
mode = "manual"
default = "implement"

[audit]
enabled = true
record = "metadata"
chain = true
`,
      "utf-8"
    );

    writeFileSync(
      join(repoDir, ".gnomon", "roles.toml"),
      `[roles.implement]
model = "${opts.model}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 14
max_steps_total = 42
max_tokens = 2048
tools = ["read", "edit", "write", "grep", "glob", "bash"]
bash_allow = ['^python3\\s+-m\\s+unittest\\b', '^ls(\\s|$)']
bash_deny = ['\\bsed\\b', '\\bawk\\b', '[>|;&\`]']
description = "Implement code fixes"
`,
      "utf-8"
    );

    writeFileSync(
      join(repoDir, ".gnomon", "policy.toml"),
      `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[verify]
command = "python3 -m unittest discover -q"
`,
      "utf-8"
    );

    writeFileSync(
      join(repoDir, ".gnomon", "trials", "default.toml"),
      `[trial]
role = "implement"
attempts = ${opts.k}
order = "interleaved"
check_timeout_seconds = 30

[thresholds]
max_pass_drop = 0
min_pass_gain = 1
min_output_token_gain = 0.10
alpha = 0.05

[budget]
max_requests = 800

[[task]]
id = "merge-intervals"
prompt = "Implement merge_intervals() in interval.py so test_interval.py passes."
setup = "git checkout -- interval.py"
check = "python3 -m unittest test_interval.py"

[[task]]
id = "slugify"
prompt = "Implement slugify() in slugify.py so test_slugify.py passes."
setup = "git checkout -- slugify.py"
check = "python3 -m unittest test_slugify.py"

[[task]]
id = "parse-duration"
prompt = "Implement parse_duration() in duration.py so test_duration.py passes."
setup = "git checkout -- duration.py"
check = "python3 -m unittest test_duration.py"

[[task]]
id = "expand-template"
prompt = "Implement expand_template() in envsubst.py so test_envsubst.py passes."
setup = "git checkout -- envsubst.py"
check = "python3 -m unittest test_envsubst.py"
`,
      "utf-8"
    );

    const git = (args) => {
      const r = spawnSync("git", args, { cwd: repoDir, encoding: "utf-8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    };
    git(["init", "-q"]);
    git(["config", "user.email", "bench@gnomon.local"]);
    git(["config", "user.name", "gnomon-bench"]);
    git(["add", "."]);
    git(["commit", "-q", "-m", "init freehand ablate fixture"]);

    const cliArgs = [
      GNOMON_BIN,
      "eval",
      "--ablate",
      opts.components,
      "--k",
      String(opts.k),
      "--max-requests",
      "800",
      "--allow-host-probes",
      "--trust",
      "--json",
      ...(opts.dryRun ? [] : ["--run"]),
    ];

    // Strip any outer agent-session env vars so gnomon eval --ablate --run runs cleanly.
    const cleanEnv = { ...process.env };
    for (const k of Object.keys(cleanEnv)) {
      if (/^(CLAUDE|OPENCODE|CURSOR|GNOMON_SESSION|GNOMON_DIR|CODEX)/.test(k)) delete cleanEnv[k];
    }
    Object.assign(cleanEnv, {
      HOME: home,
      XDG_DATA_HOME: xdg,
      GNOMON_BENCH_KEY: "local",
      NO_COLOR: "1",
      GNOMON_NO_UPDATE_CHECK: "1",
    });

    console.log(`[E-FREEHAND] running gnomon ${cliArgs.slice(1).join(" ")} (model=${opts.model})...`);
    const t0 = Date.now();
    const proc = spawnSync(process.execPath, cliArgs, {
      cwd: repoDir,
      encoding: "utf-8",
      timeout: 1_200_000,
      env: cleanEnv,
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    console.log(`[E-FREEHAND] finished in ${wallS}s with exit=${proc.status}`);

    mkdirSync(opts.out, { recursive: true });
    writeFileSync(join(opts.out, "ablate_stdout.json"), proc.stdout || "", "utf-8");
    writeFileSync(join(opts.out, "ablate_stderr.txt"), proc.stderr || "", "utf-8");
    writeFileSync(
      join(opts.out, "run_meta.json"),
      JSON.stringify(
        {
          exit_code: proc.status,
          wall_s: wallS,
          model: opts.model,
          endpoint: opts.endpoint,
          k: opts.k,
          components: opts.components,
          dry_run: opts.dryRun,
          timestamp: new Date().toISOString(),
        },
        null,
        2
      ) + "\n",
      "utf-8"
    );
    console.log((proc.stdout || "").slice(0, 1800));
    if (proc.stderr) console.log("STDERR:", proc.stderr.slice(0, 600));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main();
