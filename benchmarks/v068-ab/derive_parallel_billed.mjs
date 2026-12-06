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
 *                     host (windows as declared and padded by 2 min), leave-one-
 *                     pair-out on the registered pairs, and per-request local
 *                     relay latency by window. Sensitivity only: the registered
 *                     verdict stands.
 *   apparatus.json    how the cells actually ran: deadline budgets per arm,
 *                     build labels in the task trails, L3 attempt durations,
 *                     conventional medians, relay finish counts, arm order,
 *                     and the 2026-12-03 L3_1203 vs L1_1203 McNemar.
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
    ...(pairKeys.length < keys.length ? { pair_keys: pairKeys } : {}),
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
// The windows are approximate: re-run the two exclusions with every window
// widened, then narrowed, by 2 minutes on each side.
const PAD_MS = 2 * 60_000;
const overlapsPadded = (r, pad) => {
  const s = Date.parse(r.started_at), e = s + r.wall_s * 1000;
  return WINDOWS.filter((w) => s < w.b + pad && e > w.a - pad && w.b + pad > w.a - pad).length > 0;
};
const cleanPadded = (k, arms, pad) => arms.every((a) => !overlapsPadded(rows.get(`${k}|${a}`), pad));
const padded = (pad) => ({
  excluding_pairs_where_L3_or_HYB_overlaps: decision(keys.filter((k) => cleanPadded(k, ["L3", "HYB"], pad))),
  excluding_pairs_where_any_arm_overlaps: decision(keys.filter((k) => cleanPadded(k, ["L1", "L3", "HYB", "CLD"], pad))),
});
// Leave-one-pair-out on the registered 16 pairs: how close the wall criterion is.
const loo = keys.map((k) => ({ left_out: k, ...(({ l3_wall_ratio_vs_hyb, rule_would_read }) => ({ l3_wall_ratio_vs_hyb, rule_would_read }))(decision(keys.filter((x) => x !== k))) }));

// Per-request latency at the local relay, independent of task mix: fit
// wall_ms ~ 1 + input_uncached + output + input_cached by least squares over
// every completed local request, then compare actual / predicted wall by window.
const localCalls = readFileSync(join(OUT, "relay/local/calls.jsonl"), "utf-8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l))
  .filter((x) => x.status === 200 && x.usage && typeof x.wall_ms === "number");
function lstsq(X, y) {
  const p = X[0].length, A = Array.from({ length: p }, () => new Array(p + 1).fill(0));
  for (let i = 0; i < X.length; i++) for (let j = 0; j < p; j++) {
    for (let k = 0; k < p; k++) A[j][k] += X[i][j] * X[i][k];
    A[j][p] += X[i][j] * y[i];
  }
  for (let c = 0; c < p; c++) {
    let piv = c; for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((row, i) => row[p] / row[i]);
}
const feat = (x) => [1, x.usage.input_uncached || 0, x.usage.output || 0, x.usage.input_cached || 0];
const beta = lstsq(localCalls.map(feat), localCalls.map((x) => x.wall_ms));
const pred = (x) => feat(x).reduce((a, v, i) => a + v * beta[i], 0);
const inWin = (x) => { const t = Date.parse(x.t); const w = WINDOWS.find((w) => t >= w.a && t < w.b); return w ? w.id : "outside"; };
const latencyBy = {};
for (const x of localCalls) {
  const g = (latencyBy[inWin(x)] ||= { requests: 0, actual_ms: 0, predicted_ms: 0 });
  g.requests++; g.actual_ms += x.wall_ms; g.predicted_ms += pred(x);
}
for (const g of Object.values(latencyBy)) { g.actual_over_predicted = round(g.actual_ms / g.predicted_ms, 3); g.actual_ms = Math.round(g.actual_ms); g.predicted_ms = Math.round(g.predicted_ms); }
const largestResiduals = localCalls.map((x) => ({ n: x.n, t: x.t, cell: x.cell, output: x.usage.output, wall_ms: x.wall_ms, predicted_ms: Math.round(pred(x)), excess_ms: Math.round(x.wall_ms - pred(x)) }))
  .sort((a, b) => b.excess_ms - a.excess_ms).slice(0, 5);

write("perturbation.json", {
  label: "SENSITIVITY ONLY. The pre-registered rule and its verdict (summary.json decision) stand as registered.",
  windows_note: "operator-reported, approximate (~); padded_2min re-runs the exclusions with each window widened / narrowed by 2 min",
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
  windows_widened_2min: padded(PAD_MS),
  windows_narrowed_2min: padded(-PAD_MS),
  registered_leave_one_pair_out: {
    flips_to_recommend: loo.filter((x) => x.rule_would_read === "recommend").map((x) => x.left_out),
    min_wall_ratio: Math.min(...loo.map((x) => x.l3_wall_ratio_vs_hyb)),
    max_wall_ratio: Math.max(...loo.map((x) => x.l3_wall_ratio_vs_hyb)),
    pairs: loo,
  },
  local_relay_latency: {
    what: "least-squares fit of request wall_ms on (1, input_uncached, output, input_cached) over all completed local requests; actual/predicted summed per window (request start time). Covers time inside a model request only, not time between requests.",
    requests: localCalls.length,
    coefficients_ms: { constant: round(beta[0], 1), per_uncached_input_token: round(beta[1], 4), per_output_token: round(beta[2], 3), per_cached_input_token: round(beta[3], 4) },
    by_window: latencyBy,
    largest_positive_residuals: largestResiduals,
  },
  per_arm_mean_wall_s: Object.fromEntries(["L1", "L3", "HYB", "CLD"].map((a) => [a, {
    overlapping: armWall(a, (r) => overlaps(r).length > 0),
    not_overlapping: armWall(a, (r) => overlaps(r).length === 0),
  }])),
  cells: perCell,
});
// ------------------------------------------------------------- apparatus.json
// Facts about how the cells actually ran, read from the task trails' first
// line (session_start), record.json, the relay metering and cells.jsonl.
const ARMS = ["L1", "L3", "HYB", "CLD"];
const taskTrails = (r) => readdirSync(traceDir(r)).filter((f) => /task-.*\.jsonl$/.test(f)).sort().map((f) => {
  const text = readFileSync(join(traceDir(r), f), "utf-8");
  const first = JSON.parse(text.split("\n")[0]);
  const att = /__attempt-(\d+)__/.exec(f);
  const notes = [...text.matchAll(/"deadline_notes":(\d+)/g)].reduce((m, x) => Math.max(m, Number(x[1])), 0);
  return { attempt: att ? Number(att[1]) : 1, harness: first.harness, budget_ms: first.deadline?.budget_ms ?? null, margin_ms: first.deadline?.margin_ms ?? null, deadline_notes: notes };
});
const trails = cells.map((r) => ({ r, t: taskTrails(r) }));
const tally = (xs) => xs.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
const deadlineByArm = Object.fromEntries(ARMS.map((a) => {
  const ts = trails.filter((x) => x.r.arm === a).flatMap((x) => x.t);
  return [a, {
    task_trails: ts.length,
    budget_s_rounded: tally(ts.map((t) => Math.round(t.budget_ms / 1000))),
    margin_ms: tally(ts.map((t) => t.margin_ms)),
    cells_with_deadline_notes: trails.filter((x) => x.r.arm === a && x.t.some((t) => t.deadline_notes > 0)).map((x) => `${x.r.task}|${x.r.wave}` + (a === "L3" ? `|attempt-${x.t.find((t) => t.deadline_notes > 0).attempt}` : "")),
  }];
}));
const l3Attempts = cells.filter((r) => r.arm === "L3").map((r) => {
  const rec = JSON.parse(readFileSync(join(traceDir(r), "record.json"), "utf-8"));
  return { task: r.task, wave: r.wave, wall_s: r.wall_s, budget_stop: rec.budget_stop ?? null,
    attempts: (rec.attempts || []).map((a) => ({ status: a.status, duration_s: round(a.duration_ms / 1000, 1) })) };
});
const allAtt = l3Attempts.flatMap((c) => c.attempts.map((a) => ({ ...a, cell: `${c.task}|${c.wave}` })));
const relayFinish = (side) => {
  const out = {};
  for (const l of readFileSync(join(OUT, `relay/${side}/calls.jsonl`), "utf-8").split("\n")) {
    if (!l.trim()) continue;
    const x = JSON.parse(l); const parts = String(x.cell || "").split("|");
    if (parts.length < 3 || !x.finish) continue; // preflight, aborted / reset lines
    const g = (out[parts[2]] ||= { completed: 0, finish: {}, length_cells: new Set() });
    g.completed++; g.finish[x.finish] = (g.finish[x.finish] || 0) + 1;
    if (x.finish === "length") g.length_cells.add(`${parts[0]}|${parts[1]}`);
  }
  for (const [arm, g] of Object.entries(out)) {
    g.length_cells = [...g.length_cells].sort().map((k) => ({ key: k, solved: rows.get(`${k}|${arm}`).solved }));
  }
  return out;
};
const blocks = {};
for (const r of cells) (blocks[`${r.task}|${r.wave}`] ||= []).push(r);
const predecessor = Object.fromEntries(ARMS.map((a) => [a, {}]));
for (const b of Object.values(blocks)) {
  b.sort((x, y) => Date.parse(x.started_at) - Date.parse(y.started_at));
  b.forEach((r, i) => { const p = i ? b[i - 1].arm : "first_in_block"; predecessor[r.arm][p] = (predecessor[r.arm][p] || 0) + 1; });
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const ai = readFileSync(join(OUT, "analysis_input.csv"), "utf-8").trim().split("\n").slice(1).map((l) => l.split(","));
const solvedAt = (arm) => Object.fromEntries(ai.filter((c) => c[2] === arm).map((c) => [`${c[0]}|${c[1]}`, Number(c[4])]));
function mcnemar(a, b) {
  const A = solvedAt(a), B = solvedAt(b); let x = 0, y = 0;
  for (const k of Object.keys(A)) { if (A[k] && !B[k]) x++; if (!A[k] && B[k]) y++; }
  const n = x + y, m = Math.min(x, y); let p = 0, c = 1;
  for (let i = 0; i <= n; i++) { if (i <= m) p += c; c = (c * (n - i)) / (i + 1); }
  return { [`${a}_only`]: x, [`${b}_only`]: y, exact_two_sided_p: round(Math.min(1, (2 * p) / 2 ** n), 5) };
}
write("apparatus.json", {
  source: "task trails' session_start (traces/*/audit*task-*.jsonl), traces/*.L3.a1/record.json, relay/*/calls.jsonl, cells.jsonl, analysis_input.csv",
  harness_label_in_task_trails: tally(trails.flatMap((x) => x.t.map((t) => t.harness))),
  deadline_by_arm: deadlineByArm,
  l3_attempts: {
    note: "runner passes --deadline 360 to L3 (opts.deadline * 3) and attempts_run forwards it to every attempt; the only other cap is [attempts] max_wall_seconds = 360 for the whole cell",
    over_120s: allAtt.filter((a) => a.duration_s > 120).map((a) => ({ cell: a.cell, status: a.status, duration_s: a.duration_s })),
    max_passing_attempt_s: Math.max(...allAtt.filter((a) => a.status === "passed").map((a) => a.duration_s)),
    cells: l3Attempts,
  },
  median_wall_s_conventional: Object.fromEntries(ARMS.map((a) => [a, round(median(cells.filter((r) => r.arm === a).map((r) => r.wall_s)), 3)])),
  median_note: "summary.json median_wall_s / p90 use walls[floor(p*n)]: for n = 16 that is the upper of the two middle values",
  relay_finish_by_arm: { local: relayFinish("local"), cloud: relayFinish("cloud"), max_tokens: 2560 },
  arm_predecessor_within_task_wave_block: predecessor,
  mcnemar_L3_1203_vs_L1_1203: mcnemar("L3_1203", "L1_1203"),
});

console.log(`wrote escalations.json, l3_apply.json, perturbation.json, apparatus.json in ${OUT}`);
