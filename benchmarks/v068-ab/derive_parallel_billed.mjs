#!/usr/bin/env node
/**
 * Derived files for the E-PARALLEL billed run
 * (benchmarks/results/v068-parallel-billed/). Reads only committed artifacts
 * (cells.jsonl, traces/) plus the task definitions; makes no model calls.
 *
 *   escalations.json  per-HYB-cell escalation, read from the archived audit
 *                     trail (kind "escalation") and stderr ("[escalate] <trigger>").
 *                     The cells' `escalated` column is 0 for every HYB cell
 *                     because of a gnomon bug (fixed in PR #327): a turn that
 *                     escalated and then stopped at --deadline reported
 *                     `escalation: null` in record.json.
 *   l3_apply.json     per-L3-cell `applied` / `verified` from record.json, and
 *                     the hidden share of each task's untouched start state
 *                     (what `--apply` leaves when no attempt passed the check).
 *   perturbation.json sensitivity of the pre-registered L3/HYB ratios to the
 *                     cells that overlapped declared operator activity on the
 *                     host. Sensitivity only: the registered verdict stands.
 *
 * Usage: node benchmarks/v068-ab/derive_parallel_billed.mjs [resultsDir]
 */
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PARALLEL_TASKS } from "./tasks_parallel.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.argv[2] || join(HERE, "../results/v068-parallel-billed"));
const TRACES = join(OUT, "traces");

// Last row per (task, wave, arm), as the pre-registration's analysis does.
const rows = new Map();
for (const line of readFileSync(join(OUT, "cells.jsonl"), "utf-8").split("\n")) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  rows.set(`${r.task}|${r.wave}|${r.arm}`, r);
}
const cells = [...rows.values()];
const traceDir = (r) => join(TRACES, `${r.task}.${r.wave}.${r.arm}.a${r.attempt}`);
const round = (x, d = 4) => (x == null || Number.isNaN(x) ? null : Number(x.toFixed(d)));
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj, null, 2) + "\n", "utf-8");

// ------------------------------------------------------------ escalations.json
const hyb = cells.filter((r) => r.arm === "HYB" && r.valid === 1);
const escCells = hyb.map((r) => {
  const dir = traceDir(r);
  const events = [];
  for (const f of readdirSync(dir).filter((f) => f.startsWith("audit__") && f.endsWith(".jsonl"))) {
    for (const line of readFileSync(join(dir, f), "utf-8").split("\n")) {
      if (!line.includes('"escalation"')) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.kind === "escalation") events.push({ file: f, ...e });
    }
  }
  const stderr = readFileSync(join(dir, "stderr.txt"), "utf-8");
  const stderrTriggers = [...stderr.matchAll(/\[escalate\] (\S+)/g)].map((m) => m[1]);
  const deadlineStop = /\[deadline\] Stopped at the deadline/.test(stderr);
  const ev = events[0];
  return {
    task: r.task, wave: r.wave,
    escalated: events.length > 0 || stderrTriggers.length > 0 ? 1 : 0,
    escalated_record_json: r.escalated,
    audit_events: events.length,
    trigger_audit: ev?.trigger ?? null,
    trigger_stderr: stderrTriggers[0] ?? null,
    at_step: ev?.at_step ?? null,
    elapsed_ms_at_escalation: ev?.elapsed_ms ?? null,
    carried: ev?.carried ?? null,
    handover_chars: ev?.handover_chars ?? null,
    to_model: ev?.to?.model ?? null,
    stopped_at_deadline: deadlineStop ? 1 : 0,
    stop_reason: r.stop_reason,
    solved: r.solved, hidden_share: r.hidden_share,
    cloud_requests: r.cloud_requests, usd: r.usd, wall_s: r.wall_s,
  };
});
for (const c of escCells) {
  if ((c.trigger_audit ?? null) !== (c.trigger_stderr ?? null)) {
    throw new Error(`${c.task} ${c.wave}: audit trigger ${c.trigger_audit} != stderr trigger ${c.trigger_stderr}`);
  }
}
const escd = escCells.filter((c) => c.escalated);
const notEscd = escCells.filter((c) => !c.escalated);
const triggers = escd.reduce((m, c) => ((m[c.trigger_audit] = (m[c.trigger_audit] || 0) + 1), m), {});
write("escalations.json", {
  source: "traces/<task>.<wave>.HYB.a1/audit__*.jsonl (kind=escalation) and stderr.txt ([escalate] <trigger>); cells.jsonl last row per key",
  why: "cells.jsonl `escalated` is 0 for every HYB cell: gnomon reported escalation:null in record.json when an escalated turn stopped at --deadline (fixed in PR #327)",
  hyb_valid_cells: escCells.length,
  escalated_cells: escd.length,
  escalated_record_json_column: escCells.reduce((a, c) => a + c.escalated_record_json, 0),
  triggers,
  escalated_solved: escd.filter((c) => c.solved).length,
  escalated_stopped_at_deadline: escd.filter((c) => c.stopped_at_deadline).length,
  cloud_requests_escalated_cells: escd.reduce((a, c) => a + c.cloud_requests, 0),
  cloud_requests_non_escalated_cells: notEscd.reduce((a, c) => a + c.cloud_requests, 0),
  usd_escalated_cells: round(escd.reduce((a, c) => a + c.usd, 0), 6),
  not_escalated: {
    cells: notEscd.length,
    solved: notEscd.filter((c) => c.solved).length,
    stop_reasons: notEscd.reduce((m, c) => ((m[c.stop_reason] = (m[c.stop_reason] || 0) + 1), m), {}),
    mean_wall_s: round(mean(notEscd.map((c) => c.wall_s)), 2),
    max_wall_s: Math.max(...notEscd.map((c) => c.wall_s)),
  },
  cells: escCells,
});

// --------------------------------------------------------------- l3_apply.json
function startState(task) {
  const d = mkdtempSync(join(tmpdir(), `gnomon-parb-start-${task.id}-`));
  try {
    for (const [rel, c] of Object.entries(task.files)) {
      mkdirSync(dirname(join(d, rel)), { recursive: true });
      writeFileSync(join(d, rel), c, "utf-8");
    }
    writeFileSync(join(d, task.hiddenTest.filename), task.hiddenTest.content, "utf-8");
    const [cmd, ...args] = task.hiddenTest.cmd;
    const r = spawnSync(cmd, args, { cwd: d, encoding: "utf-8", timeout: 30_000 });
    const m = /PASS=(\d+)\/(\d+)/.exec(`${r.stdout || ""}\n${r.stderr || ""}`);
    const passed = m ? Number(m[1]) : 0, total = m ? Number(m[2]) : 1;
    return { passed, total, share: round(passed / total) };
  } finally { rmSync(d, { recursive: true, force: true }); }
}
const start = Object.fromEntries(PARALLEL_TASKS.map((t) => [t.id, startState(t)]));
const l3 = cells.filter((r) => r.arm === "L3" && r.valid === 1).map((r) => {
  const rec = JSON.parse(readFileSync(join(traceDir(r), "record.json"), "utf-8"));
  const atts = rec.attempts || [];
  return {
    task: r.task, wave: r.wave,
    chosen_attempt: rec.chosen ?? null,
    applied: rec.applied === true ? 1 : 0,
    verified: rec.verified === true ? 1 : 0,
    attempts_passed_check: atts.filter((a) => a.status === "passed").length,
    attempts_failed: atts.filter((a) => a.status === "failed").length,
    attempts_cancelled: atts.filter((a) => a.status === "cancelled").length,
    solved: r.solved, hidden_share: r.hidden_share, wall_s: r.wall_s,
    start_state_hidden_share: start[r.task].share,
    hidden_share_equals_start_state: r.hidden_share === start[r.task].share ? 1 : 0,
  };
});
function toolCalls(dir, re) {
  const files = readdirSync(dir).filter((f) => re.test(f) && f.endsWith(".jsonl"));
  if (files.length !== 1) throw new Error(`${dir}: expected one trail matching ${re}, got ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8").split("\n").filter((l) => l.includes('"kind":"tool_call"')).length;
}
const sameKey = (arm, c) => rows.get(`${c.task}|${c.wave}|${arm}`);
const notApplied = l3.filter((c) => !c.applied);
const applied = l3.filter((c) => c.applied);
write("l3_apply.json", {
  source: "traces/<task>.<wave>.L3.a1/record.json (applied, verified, attempts[].status); start state = task files from tasks_parallel.mjs with the hidden test run on them",
  start_state_hidden: start,
  l3_cells: l3.length,
  applied: applied.length,
  applied_solved: applied.filter((c) => c.solved).length,
  not_applied: notApplied.length,
  not_applied_hidden_share_equals_start_state: notApplied.filter((c) => c.hidden_share_equals_start_state).length,
  mean_hidden_share: {
    L3_all: round(mean(l3.map((c) => c.hidden_share))),
    L3_applied: round(mean(applied.map((c) => c.hidden_share))),
    L3_not_applied: round(mean(notApplied.map((c) => c.hidden_share))),
    HYB_same_keys_as_L3_not_applied: round(mean(notApplied.map((c) => sameKey("HYB", c).hidden_share))),
    L1_same_keys_as_L3_not_applied: round(mean(notApplied.map((c) => sameKey("L1", c).hidden_share))),
    HYB_same_keys_as_L3_applied: round(mean(applied.map((c) => sameKey("HYB", c).hidden_share))),
  },
  mean_wall_s: {
    L3_applied: round(mean(applied.map((c) => c.wall_s)), 2),
    L3_not_applied: round(mean(notApplied.map((c) => c.wall_s)), 2),
  },
  // Tool calls per run, counted from the archived task trails (kind tool_call).
  mean_tool_calls: {
    L1: round(mean(cells.filter((r) => r.arm === "L1").map((r) => toolCalls(traceDir(r), /^audit__repo__\.gnomon-audit__task-/))), 2),
    L3_attempt_1: round(mean(l3.map((c) => toolCalls(traceDir(rows.get(`${c.task}|${c.wave}|L3`)), /__attempt-1__task-/))), 2),
  },
  solved_at_attempt: l3.filter((c) => c.solved).reduce((m, c) => ((m[c.chosen_attempt] = (m[c.chosen_attempt] || 0) + 1), m), {}),
  // Where the L3 wins of each paired contrast came from: a first attempt that
  // passed the check (a single local run, as in L1) or a retry.
  l3_only_pairs_by_chosen_attempt: Object.fromEntries(["L1", "HYB"].map((arm) => [arm,
    l3.filter((c) => c.solved && !sameKey(arm, c).solved)
      .reduce((m, c) => ((m[`attempt_${c.chosen_attempt}`] = (m[`attempt_${c.chosen_attempt}`] || 0) + 1), m), {})])),
  note: "cell-averaged here; analysis.txt hidden shares are task-averaged, so they differ slightly",
  cells: l3,
});

// ----------------------------------------------------------- perturbation.json
// Declared operator activity on the host during the run (UTC, 2026-12-06),
// as reported by the operator after the run; times are approximate.
const WINDOWS = [
  { id: "builds", from: "2026-12-06T18:38:00Z", to: "2026-12-06T18:46:00Z", what: "pnpm install + tsc builds of three other worktrees" },
  { id: "wire_test", from: "2026-12-06T18:46:00Z", to: "2026-12-06T18:49:00Z", what: "stub-model gnomon wire test" },
  { id: "vitest", from: "2026-12-06T19:15:00Z", to: "2026-12-06T19:35:00Z", what: "pnpm install + build + niced vitest core suite in another worktree" },
].map((w) => ({ ...w, a: Date.parse(w.from), b: Date.parse(w.to) }));
const overlaps = (r) => {
  const s = Date.parse(r.started_at), e = s + r.wall_s * 1000;
  return WINDOWS.filter((w) => s < w.b && e > w.a).map((w) => w.id);
};
const keys = [...new Set(cells.map((r) => `${r.task}|${r.wave}`))];
function decision(pairKeys) {
  const L3 = pairKeys.map((k) => rows.get(`${k}|L3`)), H = pairKeys.map((k) => rows.get(`${k}|HYB`));
  const l3s = mean(L3.map((r) => r.solved)), hs = mean(H.map((r) => r.solved));
  const l3w = mean(L3.map((r) => r.wall_s)), hw = mean(H.map((r) => r.wall_s));
  const solveRatio = hs > 0 ? l3s / hs : null, wallRatio = hw > 0 ? l3w / hw : null;
  return {
    pairs: pairKeys.length,
    l3_solve_rate: round(l3s), hyb_solve_rate: round(hs),
    l3_mean_wall_s: round(l3w, 2), hyb_mean_wall_s: round(hw, 2),
    l3_share_of_hyb_solve_rate: round(solveRatio, 3), l3_wall_ratio_vs_hyb: round(wallRatio, 3),
    rule_would_read: solveRatio == null ? "undefined (HYB solve rate 0)"
      : solveRatio >= 0.9 && wallRatio < 2.5 ? "recommend" : "do not recommend",
    meets_registered_completeness_floor_12_pairs: pairKeys.length >= 12,
  };
}
const perCell = cells.map((r) => ({ task: r.task, wave: r.wave, arm: r.arm, started_at: r.started_at, wall_s: r.wall_s, windows: overlaps(r) }));
const clean = (k, arms) => arms.every((a) => overlaps(rows.get(`${k}|${a}`)).length === 0);
const armWall = (arm, pred) => {
  const xs = cells.filter((r) => r.arm === arm && pred(r));
  return { cells: xs.length, mean_wall_s: round(mean(xs.map((r) => r.wall_s)), 2) };
};
write("perturbation.json", {
  label: "SENSITIVITY ONLY. The pre-registered rule and its verdict (summary.json decision) stand as registered.",
  windows: WINDOWS.map(({ a, b, ...w }) => w),
  not_excludable: [
    "an unrelated 4-lane CPU game-gate workload (hh-gates, --jobs 6) ran for the whole run",
    "no :18080 slot sampler ran, so other clients of the single model slot cannot be excluded (an opencode client was seen connected at 19:48 UTC)",
  ],
  overlap_rule: "a cell overlaps a window when [started_at, started_at + wall_s) intersects it",
  cells_overlapping_by_arm: Object.fromEntries(["L1", "L3", "HYB", "CLD"].map((a) => [a, perCell.filter((c) => c.arm === a && c.windows.length).length])),
  registered_all_pairs: decision(keys),
  excluding_pairs_where_L3_or_HYB_overlaps: decision(keys.filter((k) => clean(k, ["L3", "HYB"]))),
  excluding_pairs_where_any_arm_overlaps: decision(keys.filter((k) => clean(k, ["L1", "L3", "HYB", "CLD"]))),
  per_arm_mean_wall_s: Object.fromEntries(["L1", "L3", "HYB", "CLD"].map((a) => [a, {
    overlapping: armWall(a, (r) => overlaps(r).length > 0),
    not_overlapping: armWall(a, (r) => overlaps(r).length === 0),
  }])),
  cells: perCell,
});
console.log(`wrote escalations.json, l3_apply.json, perturbation.json in ${OUT}`);
