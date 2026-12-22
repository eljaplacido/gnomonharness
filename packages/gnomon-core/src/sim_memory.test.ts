import { describe, it, expect, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { loadConfig, recomputeManifest } from "./config.js";
import { runImprove, type DraftModel } from "./improve.js";
import {
  SIM_LEDGER_REL,
  SIM_SCHEMA,
  SIM_SOURCES,
  SIM_VERDICTS,
  appendSimEntry,
  groupSimByRootCause,
  rankRetargetComponents,
  readSimLedger,
  renderSimContext,
  simLedgerPath,
  type SimEntry,
} from "./sim_memory.js";
import type { EvalCellRunner } from "./eval.js";

const tmpRoots: string[] = [];
afterEach(() => {
  for (const r of tmpRoots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function makeRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "gnomon-sim-"));
  tmpRoots.push(d);
  return d;
}

describe("Self-Improvement Memory ledger (gnomon.sim/1)", () => {
  it("matches conformance/sim_memory.json contract", () => {
    const fixturePath = resolve(process.cwd(), "..", "..", "conformance", "sim_memory.json");
    const fx = JSON.parse(readFileSync(fixturePath, "utf-8")) as {
      schema: string;
      ledger_path: string;
      sources: string[];
      verdicts: string[];
      entry_keys: string[];
    };
    expect(SIM_SCHEMA).toBe(fx.schema);
    expect(SIM_LEDGER_REL).toBe(fx.ledger_path);
    expect([...SIM_SOURCES]).toEqual(fx.sources);
    expect([...SIM_VERDICTS]).toEqual(fx.verdicts);

    const root = makeRoot();
    const written = appendSimEntry(root, {
      ts: "2026-12-22T12:00:00.000Z",
      run: "r1",
      source: "improve",
      root_cause: "verify_failed",
      family: "harness",
      signature: "harness:sig1",
      title: "Run targeted check",
      paths: ["system.md"],
      model_family: "claude",
      predicted: { pass_delta: 0.1, rationale: "reduce blind finishes" },
      observed: { status: "probed", pass_delta: -0.05, token_delta: 0.12, regressed: true, improved: false },
      verdict: "regressed",
    });
    for (const k of fx.entry_keys) {
      expect(Object.prototype.hasOwnProperty.call(written, k)).toBe(true);
    }
  });

  it("appends, reads, ignores corrupt lines, and sets 0600 on POSIX", () => {
    const root = makeRoot();
    appendSimEntry(root, {
      ts: "2026-12-22T10:00:00.000Z",
      run: "run-1",
      source: "improve",
      root_cause: "loop_stall",
      family: "skill",
      signature: "skill:loop-1",
      title: "Recover from stalls",
      paths: ["skills/loop.md"],
      model_family: "claude",
      predicted: { rationale: "help stalled turns" },
      observed: { status: "probed", pass_delta: -0.1, token_delta: 0.25, regressed: true, improved: false },
      verdict: "regressed",
    });
    const file = simLedgerPath(root);
    expect(existsSync(file)).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    writeFileSync(file, readFileSync(file, "utf-8") + "\n{not valid json\n{\"schema\":\"wrong\"}\n", "utf-8");

    const entries = readSimLedger(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.verdict).toBe("regressed");
    expect(groupSimByRootCause(entries).get("loop_stall")).toHaveLength(1);
  });

  it("renders compact root-cause-grouped context with [CROSS-MODEL] flag and returns empty string when empty", () => {
    expect(renderSimContext([])).toBe("");
    const entries: SimEntry[] = [
      {
        schema: SIM_SCHEMA,
        ts: "2026-12-22T10:00:00.000Z",
        run: "r1",
        source: "improve",
        root_cause: "verify_failed",
        family: "harness",
        signature: "s1",
        title: "Old Opus workaround",
        paths: ["system.md"],
        model_family: "claude",
        predicted: { pass_delta: 0.1, rationale: "add checklist" },
        observed: { status: "probed", pass_delta: -0.08, token_delta: 0.2, regressed: true, improved: false },
        verdict: "regressed",
      },
      {
        schema: SIM_SCHEMA,
        ts: "2026-12-22T11:00:00.000Z",
        run: "r2",
        source: "ablate",
        root_cause: "skill:legacy",
        family: "skill",
        signature: "ablate:skill:legacy",
        title: "Legacy skill",
        paths: ["skills/legacy.md"],
        model_family: "gemini",
        predicted: { rationale: "ablate skill" },
        observed: { status: "measured", pass_delta: 0.0, token_delta: -0.15, regressed: false, improved: false },
        verdict: "neutral",
      },
    ];
    const ctx = renderSimContext(entries, { rootCause: "verify_failed", targetModelFamily: "gemini", maxChars: 900 });
    expect(ctx.indexOf("Root cause: verify_failed")).toBeLessThan(ctx.indexOf("Root cause: skill:legacy"));
    expect(ctx).toContain("[regressed]");
    expect(ctx).toContain("[CROSS-MODEL]");
    expect(ctx).toContain("pred: pass +0.100");
    expect(ctx).toContain("obs: pass -0.080, tok +20.0%");
    expect(ctx.length).toBeLessThanOrEqual(900);
  });

  it("prioritizes cross-model and regressed arms in rankRetargetComponents", () => {
    const entries: SimEntry[] = [
      {
        schema: SIM_SCHEMA,
        ts: "2026-12-22T10:00:00.000Z",
        run: "r1",
        source: "ablate",
        root_cause: "skill:alpha",
        family: "skill",
        signature: "ablate:skill:alpha",
        title: "Alpha",
        paths: ["skills/alpha.md"],
        model_family: "deepseek",
        predicted: { rationale: "same family" },
        observed: { status: "measured", pass_delta: 0, token_delta: 0, regressed: false, improved: false },
        verdict: "neutral",
      },
      {
        schema: SIM_SCHEMA,
        ts: "2026-12-22T10:05:00.000Z",
        run: "r2",
        source: "ablate",
        root_cause: "skill:beta",
        family: "skill",
        signature: "ablate:skill:beta",
        title: "Beta",
        paths: ["skills/beta.md"],
        model_family: "claude",
        predicted: { rationale: "other family regressed" },
        observed: { status: "measured", pass_delta: -0.2, token_delta: 0.3, regressed: true, improved: false },
        verdict: "regressed",
      },
      {
        schema: SIM_SCHEMA,
        ts: "2026-12-22T10:10:00.000Z",
        run: "r3",
        source: "ablate",
        root_cause: "skill:gamma",
        family: "skill",
        signature: "ablate:skill:gamma",
        title: "Gamma",
        paths: ["skills/gamma.md"],
        model_family: "claude",
        predicted: { rationale: "other family neutral" },
        observed: { status: "measured", pass_delta: 0, token_delta: 0, regressed: false, improved: false },
        verdict: "neutral",
      },
    ];
    const ranked = rankRetargetComponents(
      entries,
      [
        { id: "skill:alpha", files: ["skills/alpha.md"] },
        { id: "skill:gamma", files: ["skills/gamma.md"] },
        { id: "skill:beta", files: ["skills/beta.md"] },
        { id: "skill:delta", files: ["skills/delta.md"] },
      ],
      "deepseek"
    );
    expect(ranked.map((r) => r.id)).toEqual(["skill:beta", "skill:gamma", "skill:alpha", "skill:delta"]);
    expect(ranked[0]!.priorFamilies).toEqual(["claude"]);
    expect(ranked[0]!.priority).toBeGreaterThan(ranked[1]!.priority);
    expect(ranked[1]!.priority).toBeGreaterThan(ranked[2]!.priority);
  });

  it("wires SIM ledger into runImprove: logs regressed receipts, injects them into subsequent draft prompts, and leaves .gnomon/ hash untouched", async () => {
    const root = makeRoot();
    const gdir = join(root, ".gnomon");
    mkdirSync(join(gdir, "trials"), { recursive: true });
    writeFileSync(
      join(gdir, "config.toml"),
      [
        "[defaults]",
        'approval = "on_write"',
        "[endpoints.local]",
        'url = "http://127.0.0.1:9/api/chat"',
        'kind = "ollama"',
        "[audit]",
        "enabled = true",
        'dir = ".gnomon-audit"',
        'record = "metadata"',
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(gdir, "roles.toml"),
      ["[roles.implement]", 'endpoint = "local"', 'model = "deepseek-v4.1-flash"', "tools = ['read', 'write']"].join("\n") + "\n"
    );
    writeFileSync(
      join(gdir, "tools.toml"),
      ['[[tools]]', 'name = "read"', "enabled = true", "", '[[tools]]', 'name = "write"', "enabled = true"].join("\n") + "\n"
    );
    writeFileSync(
      join(gdir, "policy.toml"),
      ["[approval]", 'gate = "on_write"'].join("\n") + "\n"
    );
    writeFileSync(join(gdir, "system.md"), "You are a concise coding assistant.\n");
    writeFileSync(
      join(gdir, "trials", "default.toml"),
      [
        "[trial]",
        'role = "implement"',
        "attempts = 1",
        'order = "interleaved"',
        "",
        "[thresholds]",
        "max_pass_drop = 0",
        "min_output_token_gain = 0.10",
        "min_pass_gain = 1",
        "alpha = 0.05",
        "",
        "[[task]]",
        'id = "t1"',
        'prompt = "Create ok.txt"',
        'check = "true"',
      ].join("\n") + "\n"
    );
    writeFileSync(join(root, ".gitattributes"), ".gnomon/** text eol=lf\n");
    // Three sessions hitting the same refusal so improve_mine produces a candidate
    const adir = join(root, ".gnomon-audit");
    mkdirSync(adir, { recursive: true });
    for (let s = 1; s <= 3; s++) {
      const rec = {
        seq: s,
        ts: "2026-12-22T09:00:00.000Z",
        prev: null,
        kind: "tool_call",
        role: "implement",
        tool: "bash",
        target: "rm -rf /tmp/x",
        gated: false,
        code: 3,
        bucket: "refusal",
        summary: "bash — denied by bash_deny (rm -rf)",
        started_at: "x",
        duration_ms: 1,
      };
      writeFileSync(join(adir, `s${s}.jsonl`), `${JSON.stringify(rec)}\n`);
    }

    const cfgInit = loadConfig(root);
    const hashBefore = recomputeManifest(cfgInit.gnomonDir).surface_hash;
    const git = (...args: string[]) => {
      const r = spawnSync("git", ["-c", "user.email=t@e.invalid", "-c", "user.name=t", ...args], { cwd: root, encoding: "utf-8" });
      if (r.status !== 0) throw new Error(r.stderr || r.stdout);
      return r.stdout.trim();
    };
    git("init");
    git("config", "gc.auto", "0");
    git("add", "-A", ".gnomon", ".gitattributes");
    git("commit", "-m", "init surface");

    const cfg = loadConfig(root);

    // Seed a regressed cross-model Claude receipt so round 1 sees SIM immediately
    appendSimEntry(root, {
      ts: "2026-12-21T12:00:00.000Z",
      run: "seed-claude-1",
      source: "improve",
      root_cause: "refusal_boundary",
      family: "skill",
      signature: "seed:claude-rm-workaround",
      title: "Verbose Opus retry loop",
      paths: ["skills/old.md"],
      model_family: "claude",
      predicted: { pass_delta: 0.1, rationale: "force full suite rerun" },
      observed: { status: "probed", pass_delta: -0.2, token_delta: 0.35, regressed: true, improved: false },
      verdict: "regressed",
    });

    const seenPrompts: string[] = [];
    const model: DraftModel = async (req) => {
      seenPrompts.push(req.user);
      return {
        ok: true,
        text: JSON.stringify({
          name: "Safe cleanup boundary",
          description: "Applies when deleting temp directories.",
          body: "Remove only explicit single files inside the worktree because recursive force deletes are denied by policy.",
        }),
        tokens_in: 100,
        tokens_out: 40,
      };
    };

    // Fake probe runner matching runTask's record shape: base passes, candidate fails -> regressed!
    const runCell: EvalCellRunner = async (_wt, _prompt, o) => ({
      stop_reason: "answered",
      bucket: o.arm === "base" ? "result" : "refusal",
      code: o.arm === "base" ? 0 : 1,
      text: "done",
      volatile: { tokens_in: 50, tokens_out: 25, requests: 1 },
    } as never);

    const report = await runImprove(cfg, {
      run: true,
      model,
      runCell,
      k: 1,
      settleTrust: async () => "trusted",
    });

    // Surface hash MUST stay identical (SIM lives outside .gnomon/)
    expect(recomputeManifest(cfg.gnomonDir).surface_hash).toBe(hashBefore);
    expect(seenPrompts.length).toBeGreaterThan(0);
    // Draft prompt received the seeded Claude regressed receipt with [CROSS-MODEL]
    expect(seenPrompts[0]).toContain("Prior Self-Improvement Memory");
    expect(seenPrompts[0]).toContain("Verbose Opus retry loop");
    expect(seenPrompts[0]).toContain("[CROSS-MODEL]");
    // And runImprove recorded any newly written proposals in sim.jsonl
    const afterEntries = readSimLedger(root);
    expect(afterEntries.length).toBeGreaterThanOrEqual(1 + report.proposals.length);
  });
});
