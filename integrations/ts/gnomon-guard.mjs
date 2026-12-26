/**
 * Zero-dependency ESM Node wrapper around `gnomon guard --from generic`.
 * Fails closed on deny (exit 2), ask (exit 3 unless approved), timeouts,
 * missing binaries, and malformed JSON.
 */
import { spawnSync } from "node:child_process";

export class GnomonGuardError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "GnomonGuardError";
  }
}

export class GnomonGuardDenied extends GnomonGuardError {
  /** @param {import("./gnomon-guard.d.ts").GnomonGuardDecision} decision */
  constructor(decision) {
    super(`gnomon guard denied (${decision.rule ?? "policy"}): ${decision.reason}`);
    this.name = "GnomonGuardDenied";
    this.decision = decision;
  }
}

export class GnomonGuardAsk extends GnomonGuardError {
  /** @param {import("./gnomon-guard.d.ts").GnomonGuardDecision} decision */
  constructor(decision) {
    super(`gnomon guard ask (${decision.rule ?? "approval"}): ${decision.reason}`);
    this.name = "GnomonGuardAsk";
    this.decision = decision;
  }
}

/**
 * Evaluate one tool call against `gnomon guard --from generic`.
 * @param {string} tool
 * @param {Record<string, unknown>} input
 * @param {import("./gnomon-guard.d.ts").GuardOptions} opts
 * @returns {import("./gnomon-guard.d.ts").GnomonGuardDecision}
 */
export function decideToolCall(tool, input, opts) {
  if (typeof tool !== "string" || !tool.trim()) {
    throw new GnomonGuardError("tool must be a non-empty string");
  }
  if (!opts || typeof opts.role !== "string" || !opts.role.trim()) {
    throw new GnomonGuardError("opts.role must be a non-empty string");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new GnomonGuardError("input must be a plain object");
  }

  const bin = opts.gnomonBin ?? "gnomon";
  const argv = ["guard", "--from", "generic", "--role", opts.role, "--dir", opts.cwd ?? "."];
  if (opts.session) argv.push("--session", opts.session);
  if (opts.base) argv.push("--base", opts.base);

  const res = spawnSync(bin, argv, {
    input: JSON.stringify({ tool, input }),
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 30_000,
    windowsHide: true,
  });

  if (res.error) {
    throw new GnomonGuardError(`could not invoke gnomon guard (${bin}): ${res.error.message}`);
  }
  const stdout = (res.stdout ?? "").trim();
  if (!stdout) {
    throw new GnomonGuardError(`gnomon guard returned empty output (exit ${res.status}): ${(res.stderr ?? "").trim()}`);
  }
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch (err) {
    throw new GnomonGuardError(`gnomon guard returned invalid JSON (exit ${res.status}): ${err.message}`);
  }
  if (!raw || typeof raw !== "object" || typeof raw.decision !== "string") {
    throw new GnomonGuardError(`gnomon guard returned unexpected payload (exit ${res.status})`);
  }

  return {
    decision: raw.decision,
    rule: typeof raw.rule === "string" ? raw.rule : null,
    reason: typeof raw.reason === "string" ? raw.reason : "",
    exitCode: res.status ?? 10,
    allowed: res.status === 0 && raw.decision === "allow",
    raw,
  };
}

/**
 * Wrap any async/sync tool executor `(input) => result` with pre-execution guard checks.
 * @template TInput extends Record<string, unknown>
 * @template TResult
 * @param {string} tool
 * @param {(input: TInput) => TResult | Promise<TResult>} execute
 * @param {import("./gnomon-guard.d.ts").EnforceOptions} opts
 * @returns {(input: TInput) => Promise<TResult>}
 */
export function guardToolExecutor(tool, execute, opts) {
  return async (input) => {
    const decision = decideToolCall(tool, input, opts);
    if (decision.allowed) return await execute(input);
    if (decision.exitCode === 2 || decision.decision === "deny") {
      throw new GnomonGuardDenied(decision);
    }
    if (decision.exitCode === 3 || decision.decision === "ask") {
      if (typeof opts.onAsk === "function" && (await opts.onAsk(decision))) {
        return await execute(input);
      }
      throw new GnomonGuardAsk(decision);
    }
    throw new GnomonGuardError(
      `gnomon guard returned no allow decision (exit ${decision.exitCode}, decision=${decision.decision}): ${decision.reason}`,
    );
  };
}
