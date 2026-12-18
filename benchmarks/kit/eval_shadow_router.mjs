#!/usr/bin/env node
/**
 * Shadow Escalation Decision-Router Evaluator (`benchmarks/kit/eval_shadow_router.mjs`)
 *
 * Evaluates heuristic vs. lightweight learned escalation policies (5-fold CV)
 * across recorded gnomon benchmark runs (`cells.jsonl` and/or TB4 `summary.json`).
 *
 * Usage:
 *   node benchmarks/kit/eval_shadow_router.mjs --cells <path/to/cells.jsonl> [--tb4 <path/to/summary.json>]
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const arg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
};

const cellsPath = arg("--cells");
const tb4Path = arg("--tb4");
if (!cellsPath && !tb4Path) {
  console.error("Usage: node benchmarks/kit/eval_shadow_router.mjs --cells <cells.jsonl> [--tb4 <summary.json>]");
  process.exit(2);
}

const dataset = [];
if (cellsPath) {
  for (const line of readFileSync(cellsPath, "utf8").trim().split("\n")) {
    if (!line.trim()) continue;
    const c = JSON.parse(line);
    dataset.push({
      id: `cells:${c.suite ?? "s"}:${c.task ?? "t"}:w${c.wave ?? 1}`,
      solved_locally: Boolean(c.solved),
      steps: Number(c.steps ?? c.tool_steps ?? 8),
      wall_s: Number(c.wall_s ?? 0),
      stop_reason: c.stop_reason ?? (c.solved ? "answered" : "step_wall"),
      stepdowns: Number(c.reasoning_effort_stepdowns ?? 0),
      ledger: Number(c.leg_ledger_updates ?? 0),
    });
  }
}
if (tb4Path) {
  const raw = JSON.parse(readFileSync(tb4Path, "utf8"));
  for (const t of raw.tasks ?? []) {
    dataset.push({
      id: `tb4:${t.dir ?? t.task}`,
      solved_locally: t.reward === 1.0,
      steps: Number(t.tool_steps ?? 0),
      wall_s: Number(t.wall_s ?? 0),
      stop_reason: t.stop_reason ?? "unknown",
      stepdowns: Number(t.reasoning_effort_stepdowns ?? 0),
      ledger: Number(t.leg_ledger_updates ?? 0),
    });
  }
}

function feat(r) {
  const s = Math.max(1, r.steps);
  return [
    Math.min(r.wall_s, 120) / 120,
    Math.min(r.steps, 24) / 24,
    r.stepdowns > 0 ? 1 : 0,
    r.ledger > 0 ? 1 : 0,
    r.wall_s / s > 8 ? 1 : 0,
  ];
}

const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
function trainLogReg(train) {
  const d = 5;
  const w = new Array(d).fill(0);
  let b = 0;
  for (let epoch = 0; epoch < 300; epoch++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (const r of train) {
      const x = feat(r);
      const y = r.solved_locally ? 0 : 1;
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * x[j];
      const err = sigmoid(z) - y;
      gb += err;
      for (let j = 0; j < d; j++) gw[j] += err * x[j];
    }
    b -= (0.25 * gb) / train.length;
    for (let j = 0; j < d; j++) w[j] -= 0.25 * (gw[j] / train.length + 0.02 * w[j]);
  }
  return { w, b };
}

const cvProbs = new Array(dataset.length).fill(0);
for (let fold = 0; fold < 5; fold++) {
  const train = dataset.filter((_, i) => i % 5 !== fold);
  if (train.length === 0) continue;
  const model = trainLogReg(train);
  dataset.forEach((r, i) => {
    if (i % 5 === fold) {
      const x = feat(r);
      let z = model.b;
      for (let j = 0; j < x.length; j++) z += model.w[j] * x[j];
      cvProbs[i] = sigmoid(z);
    }
  });
}

function evalPolicy(name, decide) {
  let tp = 0, fp = 0, tn = 0, fn = 0, savedSteps = 0, savedWall = 0;
  for (let i = 0; i < dataset.length; i++) {
    const r = dataset[i];
    const d = decide(r, cvProbs[i]);
    const shouldEsc = !r.solved_locally;
    if (d.escalate && shouldEsc) {
      tp++;
      savedSteps += Math.max(0, r.steps - d.atStep);
      savedWall += Math.max(0, r.wall_s - d.atWall);
    } else if (d.escalate && !shouldEsc) fp++;
    else if (!d.escalate && !shouldEsc) tn++;
    else fn++;
  }
  const escalated = tp + fp;
  return {
    policy: name,
    tp, fp, tn, fn,
    escalated,
    precision_pct: escalated ? +(100 * tp / escalated).toFixed(1) : 100,
    recall_pct: tp + fn ? +(100 * tp / (tp + fn)).toFixed(1) : 0,
    false_escalation_rate_pct: escalated ? +(100 * fp / escalated).toFixed(1) : 0,
    local_steps_saved: Math.round(savedSteps),
    local_wall_s_saved: Math.round(savedWall),
  };
}

const out = {
  n_total: dataset.length,
  n_solved_locally: dataset.filter((r) => r.solved_locally).length,
  n_failed_locally: dataset.filter((r) => !r.solved_locally).length,
  policies: [
    evalPolicy("length_only_baseline (steps>=18)", (r) => ({
      escalate: r.steps >= 18,
      atStep: Math.min(r.steps, 18),
      atWall: Math.min(r.wall_s, 120),
    })),
    evalPolicy("heuristic_default", (r) => ({
      escalate: r.steps >= 24 || r.stop_reason === "stall" || r.stop_reason === "step_wall" || r.ledger >= 1,
      atStep: Math.min(r.steps, 24),
      atWall: Math.min(r.wall_s, 180),
    })),
    evalPolicy("learned_router_cv", (r, p) => ({
      escalate: p >= 0.6,
      atStep: Math.min(r.steps, 10),
      atWall: Math.min(r.wall_s, 60),
    })),
    evalPolicy("conformal_alpha_0.05_router", (r, p) => {
      // Split-conformal bound calibrated on negative scores (alpha=0.05)
      const negScores = dataset
        .map((x, idx) => ({ s: cvProbs[idx], neg: x.solved_locally }))
        .filter((x) => x.neg)
        .map((x) => x.s)
        .sort((a, b) => a - b);
      const k = Math.ceil((negScores.length + 1) * 0.95);
      const tau = k > negScores.length ? (negScores[negScores.length - 1] ?? 1) + 1e-6 : negScores[k - 1];
      return {
        escalate: p >= tau,
        atStep: Math.min(r.steps, 10),
        atWall: Math.min(r.wall_s, 60),
      };
    }),
    evalPolicy("hybrid_router_plus_heuristic", (r, p) => ({
      escalate: p >= 0.75 || r.steps >= 24 || r.stop_reason === "stall" || r.ledger >= 1,
      atStep: p >= 0.75 ? Math.min(r.steps, 10) : Math.min(r.steps, 24),
      atWall: p >= 0.75 ? Math.min(r.wall_s, 60) : Math.min(r.wall_s, 180),
    })),
  ],
};
console.log(JSON.stringify(out, null, 2));
