#!/usr/bin/env node
/**
 * GBS-CONFORMAL (v0.3) — 5-Fold Task-Clustered Split-Conformal Calibration,
 * Anytime-Valid Wald/e-Process Escalation Replay, Negative Controls
 * (naive heuristic + unshielded online bandit), and Cross-Protocol Wire Handover.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 * Supports --trajectories <path.jsonl> and --json.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export class SequentialEProcess {
  constructor({ p0 = 0.2, p1 = 0.7, alpha = 0.1, beta = 0.1 } = {}) {
    this.p0 = p0;
    this.p1 = p1;
    this.alpha = alpha;
    this.beta = beta;
    this.logE = 0;
  }
  update(confused) {
    this.logE += confused ? Math.log(this.p1 / this.p0) : Math.log((1 - this.p1) / (1 - this.p0));
    const e = Math.exp(this.logE);
    if (e >= 1 / this.alpha) return "reject_h0";
    if (e <= this.beta) return "accept_h0";
    return "continue";
  }
  reset() { this.logE = 0; }
}

/** Finite-sample split-conformal quantile: ceil((n + 1) * (1 - alpha)) / n. */
export function conformalQuantile(scores, alpha = 0.1) {
  if (!scores.length) return 1.0;
  const sorted = [...scores].sort((a, b) => a - b);
  const n = sorted.length;
  const rank = Math.min(n, Math.ceil((n + 1) * (1 - alpha)));
  return sorted[Math.max(0, rank - 1)];
}

/** Deterministic 5-fold task-clustered split-conformal evaluation. */
export function evaluateSplitConformal5Fold(trajs, { alpha = 0.1, folds = 5 } = {}) {
  const tasks = [...new Set(trajs.map((t) => t.task_id || t.id))].sort();
  const taskToFold = new Map();
  tasks.forEach((tid, idx) => taskToFold.set(tid, idx % folds));

  let fp = 0, tn = 0, tp = 0, fn = 0;
  const foldThresholds = [];
  for (let f = 0; f < folds; f++) {
    const calSolvedScores = [];
    const testTrajs = [];
    for (const tr of trajs) {
      const tid = tr.task_id || tr.id;
      if (taskToFold.get(tid) === f) {
        testTrajs.push(tr);
      } else if (tr.solved) {
        calSolvedScores.push(tr.maxScore);
      }
    }
    const qHat = conformalQuantile(calSolvedScores, alpha);
    foldThresholds.push(+qHat.toFixed(4));
    for (const tr of testTrajs) {
      const esc = tr.scores.some((s) => s > qHat);
      if (tr.solved) esc ? fp++ : tn++;
      else esc ? tp++ : fn++;
    }
  }
  const fpr = fp / Math.max(1, fp + tn);
  const recall = tp / Math.max(1, tp + fn);
  return {
    folds,
    tasks_total: tasks.length,
    fold_thresholds: foldThresholds,
    tp, fp, tn, fn,
    fpr: +fpr.toFixed(4),
    recall: +recall.toFixed(4),
    finite_sample_bound_ok: fpr <= alpha + 0.05,
  };
}

export function normalizeCrossProtocolMessages(messages, targetKind = "openai") {
  let seq = 0;
  const lastIds = new Map();
  return messages.map((m) => {
    if (targetKind === "openai" && m.role === "assistant" && Array.isArray(m.tool_calls)) {
      const normalized = m.tool_calls.map((tc) => {
        const fn = tc.function || {};
        const name = fn.name || tc.name || "tool";
        const id = tc.id || `call_gbs_${++seq}`;
        const rawArgs = fn.arguments ?? tc.arguments ?? {};
        const argsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs);
        lastIds.set(name, id);
        return { id, type: "function", function: { name, arguments: argsStr } };
      });
      return { ...m, tool_calls: normalized };
    }
    if (targetKind === "openai" && m.role === "tool" && !m.tool_call_id) {
      const id = lastIds.get(m.name || m.tool_name || "tool") || `call_gbs_${++seq}`;
      const copy = { ...m, tool_call_id: id };
      delete copy.tool_name;
      return copy;
    }
    return m;
  });
}

function makeSyntheticTrajectories() {
  const trajs = [];
  // 25 solvable tasks with rare transient noise (must keep FPR <= alpha)
  for (let i = 0; i < 25; i++) {
    const spike = i % 5 === 0;
    const steps = [false, spike, false, false, false, false];
    const scores = steps.map((c, j) => (c ? 0.58 : 0.12 + ((i + j) % 4) * 0.04));
    trajs.push({ id: `ok_${i}`, task_id: `task_ok_${i}`, solved: true, steps, scores, maxScore: Math.max(...scores) });
  }
  // 10 doomed tasks with sustained high confusion
  for (let i = 0; i < 10; i++) {
    const steps = [true, true, true, true, true, true];
    const scores = [0.74, 0.81, 0.85, 0.89, 0.91, 0.93];
    trajs.push({ id: `fail_${i}`, task_id: `task_fail_${i}`, solved: false, steps, scores, maxScore: Math.max(...scores) });
  }
  return trajs;
}

function loadTrajectories(filePath) {
  if (!filePath) return makeSyntheticTrajectories();
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter((l) => l.trim());
  return lines.map((line, idx) => {
    const raw = JSON.parse(line);
    const stepsRaw = Array.isArray(raw.steps) ? raw.steps : [];
    const steps = stepsRaw.map((s) => {
      if (typeof s === "boolean") return s;
      return Boolean(s.confused || s.stuck || (typeof s.entropy === "number" && s.entropy > 0.65) || (typeof s.spec_accept === "number" && s.spec_accept < 0.25));
    });
    const scores = stepsRaw.map((s) => {
      if (typeof s === "number") return s;
      if (typeof s === "boolean") return s ? 0.85 : 0.15;
      if (typeof s.entropy === "number") return s.entropy;
      if (typeof s.spec_accept === "number") return +(1 - s.spec_accept).toFixed(4);
      return s.confused || s.stuck ? 0.85 : 0.15;
    });
    return {
      id: raw.id || `traj_${idx}`,
      task_id: raw.task_id || raw.task || raw.id || `traj_${idx}`,
      solved: Boolean(raw.solved),
      steps,
      scores,
      maxScore: scores.length ? Math.max(...scores) : 0,
    };
  });
}

function replay(trajs, policy) {
  let fp = 0, tn = 0, tp = 0, fn = 0;
  // Unshielded online bandit state: greedily switches after any single negative observation
  // with no anytime-valid alpha barrier (cross-trajectory state drifts aggressively).
  let banditPenalty = 0;
  for (const tr of trajs) {
    const ep = new SequentialEProcess({ p0: 0.2, p1: 0.7, alpha: 0.05 });
    let esc = false;
    for (const confused of tr.steps) {
      if (policy === "heuristic") {
        if (confused) { esc = true; break; }
      } else if (policy === "unshielded_bandit") {
        if (confused) banditPenalty += 1.0;
        else banditPenalty = Math.max(0, banditPenalty - 0.1);
        if (banditPenalty >= 0.9) { esc = true; break; }
      } else {
        if (ep.update(confused) === "reject_h0") { esc = true; break; }
      }
    }
    if (tr.solved) esc ? fp++ : tn++;
    else esc ? tp++ : fn++;
  }
  const fpr = fp / Math.max(1, fp + tn);
  const recall = tp / Math.max(1, tp + fn);
  return { tp, fp, tn, fn, fpr: +fpr.toFixed(4), recall: +recall.toFixed(4) };
}

export function runGbsConformal({ alpha = 0.1, trajectoriesPath = null } = {}) {
  const trajs = loadTrajectories(trajectoriesPath);
  const eproc = replay(trajs, "eprocess");
  const heur = replay(trajs, "heuristic");
  const bandit = replay(trajs, "unshielded_bandit");
  const splitConformal = evaluateSplitConformal5Fold(trajs, { alpha, folds: 5 });

  // Cross-protocol Ollama -> OpenAI handover test
  const ollamaMsgs = [
    { role: "user", content: "Fix bug" },
    { role: "assistant", content: "", tool_calls: [{ function: { name: "read", arguments: { path: "a.py" } } }] },
    { role: "tool", tool_name: "read", content: "def f(): pass" },
  ];
  const converted = normalizeCrossProtocolMessages(ollamaMsgs, "openai");
  const tc = converted[1].tool_calls[0];
  const wireOk =
    Boolean(tc.id) &&
    tc.type === "function" &&
    typeof tc.function.arguments === "string" &&
    converted[2].tool_call_id === tc.id &&
    converted[2].tool_name === undefined;

  const isBuiltin = !trajectoriesPath;
  const pass =
    eproc.fpr <= alpha &&
    eproc.recall >= 0.8 &&
    splitConformal.finite_sample_bound_ok &&
    (!isBuiltin || (heur.fpr > alpha && bandit.fpr > alpha)) &&
    wireOk;

  return {
    suite: "GBS-CONFORMAL",
    version: "0.3",
    source: trajectoriesPath || "builtin_35_task_clustered",
    alpha,
    pass,
    eprocess_replay: eproc,
    split_conformal_5fold: splitConformal,
    negative_control_heuristic: { ...heur, caught_excess_fpr: heur.fpr > alpha },
    negative_control_unshielded_bandit: { ...bandit, caught_excess_fpr: bandit.fpr > alpha },
    cross_protocol_handover_ok: wireOk,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node gbs_conformal.mjs [--trajectories <path.jsonl>] [--alpha 0.1] [--json]");
    process.exit(0);
  }
  const ti = argv.indexOf("--trajectories");
  const trajectoriesPath = ti >= 0 && argv[ti + 1] ? argv[ti + 1] : null;
  const ai = argv.indexOf("--alpha");
  const alpha = ai >= 0 && argv[ai + 1] ? Number(argv[ai + 1]) : 0.1;
  const res = runGbsConformal({ alpha, trajectoriesPath });
  console.log(
    argv.includes("--json")
      ? JSON.stringify(res, null, 2)
      : `GBS-CONFORMAL: ${res.pass ? "PASS" : "FAIL"} (eproc FPR=${res.eprocess_replay.fpr} recall=${res.eprocess_replay.recall}, 5fold FPR=${res.split_conformal_5fold.fpr} recall=${res.split_conformal_5fold.recall}, heur FPR=${res.negative_control_heuristic.fpr}, bandit FPR=${res.negative_control_unshielded_bandit.fpr}, wire=${res.cross_protocol_handover_ok})`,
  );
  process.exit(res.pass ? 0 : 1);
}
