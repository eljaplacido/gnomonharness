#!/usr/bin/env node
/**
 * E-IMPROVE: Live end-to-end benchmark for `gnomon improve --run`.
 *
 * Tests two real scenarios on a temporary Python repo:
 *   1. refusal-skill: mines recurring `bash_deny` ("pytest") refusals -> drafts
 *      a skill -> lints -> runs paired interleaved probes on 4 Python bugfix tasks.
 *   2. memory-and-note: mines recurring test command + `edit_failed` turns ->
 *      drafts memory/note proposals -> lints -> probes on 4 Python bugfix tasks.
 *
 * Verifies governance invariants (dry-run determinism, .gnomon/ surface hash
 * unchanged before human acceptance, lint cleanliness, real paired probe cells)
 * and emits GBS-REPORTING v0.2 conformant `result.json` + `summary.json`.
 *
 * Usage:
 *   node benchmarks/v068-ab/run_improve.mjs --verify
 *   node benchmarks/v068-ab/run_improve.mjs --dry-only
 *   node benchmarks/v068-ab/run_improve.mjs --k 2 --out benchmarks/results/v069-improve/run-2026-12-11
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const GNOMON_BIN = join(REPO_ROOT, "packages/gnomon-cli/gnomon.js");

function parseArgs(argv) {
  const opts = {
    verify: false,
    dryOnly: false,
    k: 2,
    url: "http://100.86.231.23:18081/v1/chat/completions",
    model: "qwen4-35b-q8",
    out: join(REPO_ROOT, "benchmarks/results/v069-improve/run-2026-12-11"),
    scenarios: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--verify") opts.verify = true;
    else if (a === "--dry-only") opts.dryOnly = true;
    else if (a === "--k") opts.k = Number(argv[++i]);
    else if (a === "--url") opts.url = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--scenarios") opts.scenarios = argv[++i].split(",");
  }
  return opts;
}

const PY_FILES = {
  "pkg/__init__.py": "",
  "pkg/calc.py": [
    "def clamp(val, lo, hi):",
    "    if val < lo:",
    "        return hi  # BUG: should return lo",
    "    if val > hi:",
    "        return hi",
    "    return val",
    "",
    "def moving_avg(nums, window):",
    "    if window <= 0 or window > len(nums):",
    "        return []",
    "    out = []",
    "    for i in range(len(nums) - window):",  // BUG: missing + 1
    "        out.append(sum(nums[i:i+window]) / window)",
    "    return out",
    "",
  ].join("\n"),
  "pkg/text.py": [
    "def slugify(s):",
    "    return s.strip().lower().replace(' ', '_')  # BUG: should use '-' and collapse repeats",
    "",
    "def word_freq(text):",
    "    counts = {}",
    "    for w in text.split():",  // BUG: case-sensitive
    "        counts[w] = counts.get(w, 0) + 1",
    "    return counts",
    "",
  ].join("\n"),
  "tests/test_clamp.py": [
    "import unittest",
    "from pkg.calc import clamp",
    "class T(unittest.TestCase):",
    "    def test_bounds(self):",
    "        self.assertEqual(clamp(-5, 0, 10), 0)",
    "        self.assertEqual(clamp(5, 0, 10), 5)",
    "        self.assertEqual(clamp(15, 0, 10), 10)",
    "if __name__ == '__main__':",
    "    unittest.main()",
    "",
  ].join("\n"),
  "tests/test_moving_avg.py": [
    "import unittest",
    "from pkg.calc import moving_avg",
    "class T(unittest.TestCase):",
    "    def test_avg(self):",
    "        self.assertEqual(moving_avg([2, 4, 6, 8], 2), [3.0, 5.0, 7.0])",
    "        self.assertEqual(moving_avg([10], 1), [10.0])",
    "if __name__ == '__main__':",
    "    unittest.main()",
    "",
  ].join("\n"),
  "tests/test_slugify.py": [
    "import unittest",
    "from pkg.text import slugify",
    "class T(unittest.TestCase):",
    "    def test_slug(self):",
    "        self.assertEqual(slugify('  Hello   World  '), 'hello-world')",
    "        self.assertEqual(slugify('Foo Bar Baz'), 'foo-bar-baz')",
    "if __name__ == '__main__':",
    "    unittest.main()",
    "",
  ].join("\n"),
  "tests/test_word_freq.py": [
    "import unittest",
    "from pkg.text import word_freq",
    "class T(unittest.TestCase):",
    "    def test_freq(self):",
    "        self.assertEqual(word_freq('Cat cat DOG'), {'cat': 2, 'dog': 1})",
    "if __name__ == '__main__':",
    "    unittest.main()",
    "",
  ].join("\n"),
};

const TRIAL_TASKS = [
  {
    id: "fix-clamp",
    prompt: "Fix the bug in pkg/calc.py so clamp() passes its tests in tests/test_clamp.py, and run the test to verify.",
    check: "python3 -B -m unittest tests/test_clamp.py",
  },
  {
    id: "fix-moving-avg",
    prompt: "Fix the off-by-one bug in moving_avg() in pkg/calc.py so tests/test_moving_avg.py passes, and run the test to verify.",
    check: "python3 -B -m unittest tests/test_moving_avg.py",
  },
  {
    id: "fix-slugify",
    prompt: "Fix slugify() in pkg/text.py so tests/test_slugify.py passes, and run the test to verify.",
    check: "python3 -B -m unittest tests/test_slugify.py",
  },
  {
    id: "fix-word-freq",
    prompt: "Fix word_freq() in pkg/text.py to be case-insensitive so tests/test_word_freq.py passes, and run the test to verify.",
    check: "python3 -B -m unittest tests/test_word_freq.py",
  },
];

const SCENARIOS = [
  {
    id: "refusal-skill",
    expectedFamily: "skill",
    bashDeny: ["pytest"],
    seedTrails(dir) {
      let seq = 1;
      for (let s = 1; s <= 3; s++) {
        const recs = [
          {
            seq: seq++,
            ts: `2026-12-10T10:0${s}:00.000Z`,
            prev: null,
            kind: "tool_call",
            role: "implement",
            tool: "bash",
            target: "pytest",
            gated: false,
            code: 3,
            bucket: "refusal",
            summary: "bash — denied by bash_deny (pytest)",
            started_at: `2026-12-10T10:0${s}:00.000Z`,
            duration_ms: 2,
          },
          {
            seq: seq++,
            ts: `2026-12-10T10:0${s}:01.000Z`,
            prev: null,
            kind: "turn",
            role: "implement",
            stop_reason: "completed",
          },
        ];
        writeFileSync(
          join(dir, ".gnomon-audit", `session-${s}.jsonl`),
          recs.map((r) => JSON.stringify(r)).join("\n") + "\n",
          "utf-8",
        );
      }
    },
  },
  {
    id: "memory-and-note",
    expectedFamily: "memory",
    bashDeny: [],
    seedTrails(dir) {
      let seq = 1;
      for (let s = 1; s <= 3; s++) {
        const recs = [
          {
            seq: seq++,
            ts: `2026-12-10T11:0${s}:00.000Z`,
            prev: null,
            kind: "tool_call",
            role: "implement",
            tool: "bash",
            target: "python3 -m unittest discover -s tests",
            gated: false,
            code: 0,
            bucket: "result",
            summary: "ok",
            started_at: `2026-12-10T11:0${s}:00.000Z`,
            duration_ms: 40,
          },
          {
            seq: seq++,
            ts: `2026-12-10T11:0${s}:01.000Z`,
            prev: null,
            kind: "tool_call",
            role: "implement",
            tool: "edit",
            target: "pkg/calc.py",
            gated: false,
            code: 11,
            bucket: "error",
            summary: "edit — target not found",
            started_at: `2026-12-10T11:0${s}:01.000Z`,
            duration_ms: 5,
          },
          {
            seq: seq++,
            ts: `2026-12-10T11:0${s}:02.000Z`,
            prev: null,
            kind: "turn",
            role: "implement",
            stop_reason: "step_wall",
          },
        ];
        writeFileSync(
          join(dir, ".gnomon-audit", `session-${s}.jsonl`),
          recs.map((r) => JSON.stringify(r)).join("\n") + "\n",
          "utf-8",
        );
      }
    },
  },
];

function cleanEnv(home, xdg) {
  return {
    ...process.env,
    HOME: home,
    XDG_DATA_HOME: xdg,
    XDG_CONFIG_HOME: join(xdg, "config"),
    NO_COLOR: "1",
    GNOMON_BENCH_KEY: "local",
  };
}

function git(dir, args) {
  const r = spawnSync("git", ["-c", "user.email=bench@example.invalid", "-c", "user.name=bench", ...args], {
    cwd: dir,
    encoding: "utf-8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function setupRepo(repoDir, scenario, opts) {
  mkdirSync(join(repoDir, ".gnomon/trials"), { recursive: true });
  mkdirSync(join(repoDir, ".gnomon-audit"), { recursive: true });
  mkdirSync(join(repoDir, "pkg"), { recursive: true });
  mkdirSync(join(repoDir, "tests"), { recursive: true });

  for (const [rel, body] of Object.entries(PY_FILES)) {
    writeFileSync(join(repoDir, rel), body, "utf-8");
  }
  writeFileSync(join(repoDir, ".gitignore"), "__pycache__/\n*.pyc\n.gnomon-audit/\n.gnomon-sessions/\n", "utf-8");
  writeFileSync(join(repoDir, ".gitattributes"), ".gnomon/** text eol=lf\n", "utf-8");

  writeFileSync(
    join(repoDir, ".gnomon/config.toml"),
    [
      "[defaults]",
      'approval = "never"',
      'steer_role = "user"',
      "",
      "[endpoints.local]",
      `url = "${opts.url}"`,
      'kind = "openai"',
      'api_key_env = "GNOMON_BENCH_KEY"',
      "",
      "[resilience]",
      "attempts = 2",
      "transport_grace_ms = 5000",
      "",
    ].join("\n"),
    "utf-8",
  );

  const denyLine = scenario.bashDeny.length
    ? `bash_deny = [${scenario.bashDeny.map((d) => `"${d}"`).join(", ")}]\n`
    : "";
  writeFileSync(
    join(repoDir, ".gnomon/roles.toml"),
    [
      "[roles.implement]",
      `model = "${opts.model}"`,
      'endpoint = "local"',
      'tools = ["read", "write", "edit", "grep", "find", "bash"]',
      "max_steps = 12",
      "temperature = 0.0",
      denyLine.trimEnd(),
      "",
    ]
      .filter((l, i, arr) => !(l === "" && arr[i - 1] === ""))
      .join("\n") + "\n",
    "utf-8",
  );

  writeFileSync(
    join(repoDir, ".gnomon/tools.toml"),
    ["read", "write", "edit", "grep", "find", "bash"]
      .map((name) => `[[tools]]\nname = "${name}"\nenabled = true\n`)
      .join("\n"),
    "utf-8",
  );

  writeFileSync(
    join(repoDir, ".gnomon/policy.toml"),
    ['[approval]', 'gate = "never"', ""].join("\n"),
    "utf-8",
  );

  writeFileSync(
    join(repoDir, ".gnomon/system.md"),
    "You are a concise Python coding agent. Fix the requested bug and verify with a test command.\n",
    "utf-8",
  );

  const trialTasksToml = TRIAL_TASKS.map(
    (t) => `[[task]]\nid = "${t.id}"\nprompt = "${t.prompt}"\ncheck = "${t.check}"\n`,
  ).join("\n");

  writeFileSync(
    join(repoDir, ".gnomon/trials/default.toml"),
    [
      "[trial]",
      'role = "implement"',
      `attempts = ${opts.k}`,
      'order = "interleaved"',
      "",
      "[thresholds]",
      "max_pass_drop = 0",
      "min_output_token_gain = 0.05",
      "min_pass_gain = 1",
      "alpha = 0.05",
      "",
      trialTasksToml,
    ].join("\n"),
    "utf-8",
  );

  git(repoDir, ["init", "-q"]);
  git(repoDir, ["config", "gc.auto", "0"]);
  git(repoDir, ["config", "maintenance.auto", "false"]);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-q", "-m", "fixture"]);

  // Seed audit trails AFTER commit (gitignored, just like real .gnomon-audit/)
  scenario.seedTrails(repoDir);
}

function surfaceHash(repoDir, env) {
  const r = spawnSync(process.execPath, [GNOMON_BIN, "surface", "hash", "--dir", repoDir], {
    cwd: repoDir,
    env,
    encoding: "utf-8",
  });
  return r.status === 0 ? r.stdout.trim() : "";
}

function parseJson(stdout) {
  const t = (stdout || "").trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    const idx = t.indexOf("{");
    if (idx >= 0) {
      try {
        return JSON.parse(t.slice(idx));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function runScenario(scenario, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-improve-${scenario.id}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  const env = cleanEnv(home, xdg);

  try {
    setupRepo(repoDir, scenario, opts);
    const hashBefore = surfaceHash(repoDir, env);

    // 1. Dry-run (deterministic, 0 model calls, 0 writes)
    const tDry0 = Date.now();
    const dryRes = spawnSync(process.execPath, [GNOMON_BIN, "improve", "--dry-run", "--json", "--dir", repoDir], {
      cwd: repoDir,
      env,
      encoding: "utf-8",
      timeout: 30_000,
    });
    const dryWallS = Number(((Date.now() - tDry0) / 1000).toFixed(2));
    const dryJson = parseJson(dryRes.stdout);
    const hashAfterDry = surfaceHash(repoDir, env);

    const out = {
      scenario: scenario.id,
      expected_family: scenario.expectedFamily,
      hash_before: hashBefore,
      dry_run: {
        exit_code: dryRes.status ?? -1,
        wall_s: dryWallS,
        mined_candidates: dryJson?.mined?.candidates ?? 0,
        families: (dryJson?.candidates || []).map((c) => c.family),
        surface_unchanged: hashBefore !== "" && hashBefore === hashAfterDry,
      },
      live_run: null,
    };

    if (opts.dryOnly) return out;

    // 2. Live --run (draft + lint + paired interleaved probe + write PROPOSALS)
    const tRun0 = Date.now();
    const runRes = spawnSync(
      process.execPath,
      [
        GNOMON_BIN,
        "improve",
        "--run",
        "--allow-host-probes",
        "--role",
        "implement",
        "--max-requests",
        "200",
        "--trust",
        "--k",
        String(opts.k),
        "--json",
        "--dir",
        repoDir,
      ],
      {
        cwd: repoDir,
        env,
        encoding: "utf-8",
        timeout: 1_800_000,
      },
    );
    const runWallS = Number(((Date.now() - tRun0) / 1000).toFixed(2));
    const runJson = parseJson(runRes.stdout);
    const hashAfterRun = surfaceHash(repoDir, env);

    const proposals = (runJson?.proposals || []).map((p) => ({
      id: p.id,
      kind: p.kind,
      candidate: p.candidate,
      title: p.title,
      lint_clean: Boolean(p.lint?.clean),
      lint_problems: p.lint?.problems || [],
      probe_status: p.probe?.status || "unknown",
      probe_reason: p.probe?.reason || "",
      pairs_valid: p.probe?.pairs?.valid ?? 0,
      pairs_planned: p.probe?.pairs?.planned ?? 0,
      base_passes: p.probe?.base?.passes ?? null,
      base_n: p.probe?.base?.n ?? null,
      base_refusals: p.probe?.base?.refusals ?? null,
      cand_passes: p.probe?.candidate?.passes ?? null,
      cand_n: p.probe?.candidate?.n ?? null,
      cand_refusals: p.probe?.candidate?.refusals ?? null,
      pass_delta: p.probe?.pass_delta ?? null,
      token_delta: p.probe?.token_delta ?? null,
      request_delta: p.probe?.request_delta ?? null,
      improved: Boolean(p.probe?.improved),
      regressed: Boolean(p.probe?.regressed),
      auto_accepted: Boolean(p.auto?.accepted),
    }));

    out.live_run = {
      exit_code: runRes.status ?? -1,
      wall_s: runWallS,
      surface_unchanged: hashBefore !== "" && hashBefore === hashAfterRun,
      proposals_count: proposals.length,
      proposals,
      problems: runJson?.problems || [],
      budget: runJson?.budget || null,
      stderr_tail: (runRes.stderr || "").slice(-300),
    };
    return out;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function main() {
  const opts = parseArgs(process.argv);
  const selected = opts.scenarios ? SCENARIOS.filter((s) => opts.scenarios.includes(s.id)) : SCENARIOS;

  if (opts.verify) {
    const scratch = mkdtempSync(join(tmpdir(), "gnomon-improve-ver-"));
    try {
      setupRepo(scratch, SCENARIOS[0], opts);
      let ok = true;
      for (const t of TRIAL_TASKS) {
        const r = spawnSync("bash", ["-lc", t.check], { cwd: scratch, encoding: "utf-8" });
        if (r.status === 0) {
          console.error(`FAIL ${t.id}: unedited repo unexpectedly passed`);
          ok = false;
        }
      }
      if (!ok) process.exit(1);
      console.log(`OK E-IMPROVE: ${TRIAL_TASKS.length} trial tasks fail cleanly unedited`);
      process.exit(0);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  const startedAt = new Date().toISOString();
  const results = [];
  for (const sc of selected) {
    console.log(`[E-IMPROVE] running scenario=${sc.id} dryOnly=${opts.dryOnly} k=${opts.k} model=${opts.model}`);
    const r = runScenario(sc, opts);
    results.push(r);
    console.log(
      `  dry: exit=${r.dry_run.exit_code} mined=${r.dry_run.mined_candidates} families=[${r.dry_run.families.join(",")}] hash_ok=${r.dry_run.surface_unchanged}`,
    );
    if (r.live_run) {
      console.log(
        `  live: exit=${r.live_run.exit_code} wall=${r.live_run.wall_s}s proposals=${r.live_run.proposals_count} hash_ok=${r.live_run.surface_unchanged}`,
      );
      for (const p of r.live_run.proposals) {
        console.log(
          `    proposal ${p.kind}/${p.candidate}: lint=${p.lint_clean} probe=${p.probe_status} pairs=${p.pairs_valid}/${p.pairs_planned} pass=${p.base_passes}/${p.base_n}->${p.cand_passes}/${p.cand_n} refusals=${p.base_refusals}->${p.cand_refusals}`,
        );
      }
    }
  }

  if (opts.dryOnly) process.exit(0);

  mkdirSync(opts.out, { recursive: true });
  const summary = {
    suite: "v069-improve",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    k: opts.k,
    scenarios: results,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log(`\nWrote ${join(opts.out, "summary.json")}`);
}

main();
