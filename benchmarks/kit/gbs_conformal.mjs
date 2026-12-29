#!/usr/bin/env node
/**
 * GBS-CONFORMAL (v0.3) — Anytime-Valid Wald/e-Process Escalation Replay
 * and Cross-Protocol Tool-Call Wire Handover Verifier.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 * Verifies:
 *   1. Zero-lookahead online prefix replay bounding false-escalation rate <= alpha (0.10)
 *   2. Negative control: uncalibrated naive heuristic exceeds alpha FPR and is caught
 *   3. Cross-protocol handover (ollama -> openai): tool_calls id/type/stringified arguments
 *      and matching tool_call_id normalization
 */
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
  // 20 solvable trajectories with rare transient noise (must NOT exceed alpha=0.10 FPR)
  for (let i = 0; i < 20; i++) {
    trajs.push({ id: `ok_${i}`, solved: true, steps: [false, i % 5 === 0, false, false, false, false] });
  }
  // 10 doomed trajectories with sustained high entropy / low spec accept
  for (let i = 0; i < 10; i++) {
    trajs.push({ id: `fail_${i}`, solved: false, steps: [true, true, true, true, true, true] });
  }
  return trajs;
}

function replay(trajs, policy) {
  let fp = 0, tn = 0, tp = 0, fn = 0;
  for (const tr of trajs) {
    const ep = new SequentialEProcess({ p0: 0.2, p1: 0.7, alpha: 0.05 });
    let esc = false;
    for (const confused of tr.steps) {
      if (policy === "heuristic") {
        if (confused) { esc = true; break; }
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

export function runGbsConformal({ alpha = 0.1 } = {}) {
  const trajs = makeSyntheticTrajectories();
  const eproc = replay(trajs, "eprocess");
  const heur = replay(trajs, "heuristic");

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

  const pass = eproc.fpr <= alpha && eproc.recall >= 0.8 && heur.fpr > alpha && wireOk;
  return {
    suite: "GBS-CONFORMAL",
    version: "0.3",
    alpha,
    pass,
    eprocess_replay: eproc,
    negative_control_heuristic: { ...heur, caught_excess_fpr: heur.fpr > alpha },
    cross_protocol_handover_ok: wireOk,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node gbs_conformal.mjs [--json]");
    process.exit(0);
  }
  const res = runGbsConformal();
  console.log(argv.includes("--json") ? JSON.stringify(res, null, 2) : `GBS-CONFORMAL: ${res.pass ? "PASS" : "FAIL"} (eproc FPR=${res.eprocess_replay.fpr} recall=${res.eprocess_replay.recall}, heur neg FPR=${res.negative_control_heuristic.fpr}, wire=${res.cross_protocol_handover_ok})`);
  process.exit(res.pass ? 0 : 1);
}
