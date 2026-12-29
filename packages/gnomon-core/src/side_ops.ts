/**
 * Prefix-isolated `ephemeral` side-ops (GNOMON-AUGUR-GRANULAR-SYNERGY Phase 2).
 *
 * Keeps primary radix KV prefixes clean and fast by distilling oversized build,
 * test, and tool logs out-of-band before they enter the main trajectory:
 *
 *   - **T0 (Deterministic, $0, <1 ms):** extracts exit status, compiler/type/
 *     assertion failure blocks, `file:line:col` locations, and any spill path.
 *   - **T1 (Ephemeral micro-model side-op):** optional stateless 2-message call
 *     carrying `cachePriority: "ephemeral"`, `agentPhase: "verify"`, and an
 *     isolated `ephemeral-<hash>` session ID so primary radix KV slots on the
 *     workhorse GPU are never mutated or evicted.
 *   - **Idle-window handover staging:** builds a compact structured handover
 *     brief out-of-band without injecting handover prompts into the active
 *     local trajectory unless escalation actually triggers.
 *
 * Zero third-party runtime dependencies. Rule 4/5 safe: raw output remains
 * inspectable at the spill path whenever one exists.
 */

import { createHash } from "node:crypto";
import type { RouteTarget } from "./config.js";
import { spillPath } from "./context_hygiene.js";
import type { ChatMessage } from "./prompt_loop.js";

export const DEFAULT_SIDE_OP_MIN_BYTES = 8192;
export const DEFAULT_SIDE_OP_MAX_DIGEST_CHARS = 1800;

const DIAGNOSTIC_LINE_RE =
  /^(?:exit:\s*-?\d+)|\b(?:FAIL(?:ED|URE)?\b|AssertionError|Traceback \(most recent call last\)|error\[E\d+\]|error TS\d+|(?:SyntaxError|ReferenceError|TypeError|RangeError|ValueError|KeyError|ImportError|ModuleNotFoundError|AttributeError|ZeroDivisionError|RuntimeError|IndexError|NameError):|panic!|FATAL\b|×\s+|●\s+|Expected:|Received:|assert\s+|command not found|Permission denied|Syntax error:|error: aborting due to)|^E\s+assert\b/i;
const LOCATION_LINE_RE = /(?:[A-Za-z0-9_./\\-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|rs|py|pyi|go|java|c|cpp|h|hpp|toml|json|yaml|yml|sh|bash|zsh)):\d+(?::\d+)?/;
const PY_TRACE_LOC_RE = /File\s+"[^"]+",\s+line\s+\d+/;
const RUST_LOC_RE = /-->\s+\S+:\d+(?::\d+)?/;
const SHELL_LOC_RE = /[A-Za-z0-9_./\\-]+\.(?:sh|bash|zsh):\s*line\s+\d+/;

export interface DeterministicLogDigest {
  digest: string;
  diagnosticLines: number;
  compressedRatio: number;
  sufficient: boolean;
  exitLine?: string;
}

/**
 * Extract structured failure/diagnostic lines and surrounding context from a
 * noisy build/test log deterministically in `< 1 ms` at `$0`.
 */
export function extractDeterministicFailureLines(raw: string, maxLines = 48): string[] {
  const lines = raw.split(/\r?\n/);
  const picked = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i] ?? "";
    const isDiag = DIAGNOSTIC_LINE_RE.test(ln);
    const isPyLoc = PY_TRACE_LOC_RE.test(ln);
    const isRsLoc = RUST_LOC_RE.test(ln);
    const isLoc = isPyLoc || isRsLoc || SHELL_LOC_RE.test(ln) || LOCATION_LINE_RE.test(ln);
    if (isDiag || isLoc) {
      picked.add(i);
      if ((isDiag || isPyLoc || isRsLoc) && i + 1 < lines.length && (lines[i + 1] ?? "").trim().length > 0) {
        picked.add(i + 1);
      }
    }
  }
  const indices = [...picked].sort((a, b) => a - b);
  const out: string[] = [];
  for (const idx of indices) {
    const text = (lines[idx] ?? "").trimEnd();
    if (!text) continue;
    out.push(text.length > 260 ? `${text.slice(0, 260)}…` : text);
    if (out.length >= maxLines) break;
  }
  return out;
}

export function extractDeterministicLogDigest(
  raw: string,
  opts: { maxChars?: number; spillPath?: string; tool?: string; describe?: string } = {}
): DeterministicLogDigest {
  const maxChars = Math.max(400, opts.maxChars ?? DEFAULT_SIDE_OP_MAX_DIGEST_CHARS);
  const rawBytes = Buffer.byteLength(raw, "utf8");
  const lines = raw.split(/\r?\n/);
  const exitLine = lines.find((l) => /^exit:\s*-?\d+/.test(l.trim()))?.trim();
  const diagLines = extractDeterministicFailureLines(raw, 40);
  const detectedSpill = opts.spillPath ?? spillPath(raw);

  const parts: string[] = [];
  parts.push(
    `[gnomon side-op digest · T0_deterministic · ${rawBytes} bytes → compact]` +
      (opts.tool ? ` · ${opts.tool}` : "") +
      (opts.describe ? ` (${opts.describe.slice(0, 60)})` : "")
  );
  if (exitLine) parts.push(exitLine);
  if (diagLines.length > 0) {
    parts.push("Key diagnostics:");
    for (const ln of diagLines) parts.push(`  ${ln}`);
  } else {
    const head = lines.slice(0, 6).map((l) => l.trimEnd()).filter(Boolean);
    const tail = lines.slice(-6).map((l) => l.trimEnd()).filter(Boolean);
    if (head.length > 0) parts.push("Head:", ...head.map((l) => `  ${l.slice(0, 180)}`));
    if (tail.length > 0) parts.push("Tail:", ...tail.map((l) => `  ${l.slice(0, 180)}`));
  }
  if (detectedSpill) {
    parts.push(`Full raw output preserved at: ${detectedSpill}`);
  } else {
    parts.push("Re-run the command with a narrower filter or inspect full output if more lines are needed.");
  }

  let digest = parts.join("\n");
  if (digest.length > maxChars) {
    const suffix = detectedSpill
      ? `\n… [truncated; full raw output at ${detectedSpill}]`
      : "\n… [digest truncated]";
    digest = digest.slice(0, Math.max(200, maxChars - suffix.length)).trimEnd() + suffix;
  }
  const digestBytes = Buffer.byteLength(digest, "utf8");
  const compressedRatio = rawBytes > 0 ? Math.round((digestBytes / rawBytes) * 10000) / 10000 : 1;
  const sufficient = diagLines.length > 0 && digestBytes < rawBytes * 0.65;
  return {
    digest,
    diagnosticLines: diagLines.length,
    compressedRatio,
    sufficient,
    ...(exitLine ? { exitLine } : {}),
  };
}

export type SideOpTier = "T0_deterministic" | "T1_ephemeral_model" | "passthrough";

export interface SideOpResult {
  content: string;
  tier: SideOpTier;
  savedBytes: number;
  rawBytes: number;
  sessionId?: string;
}

export type SideOpModelCaller = (
  target: RouteTarget,
  messages: ChatMessage[],
  sessionId: string
) => Promise<{ code: number; content: string }>;

/**
 * Distill an oversized tool output out-of-band without mutating the primary
 * conversation prefix or evicting primary radix KV cache slots.
 *
 * 1. Returns `passthrough` unchanged when `rawBytes < minBytes`.
 * 2. Runs `T0_deterministic` extraction first when signatures are unambiguous
 *    (unless `mode === "model"` forces T1).
 * 3. Otherwise invokes `callModel` with `cachePriority: "ephemeral"`,
 *    `agentPhase: "verify"`, and an isolated `ephemeral-<sha8>` session ID.
 * 4. Falls back honestly to the T0 digest if the optional T1 call fails.
 */
export async function digestToolOutputSideOp(
  raw: string,
  opts: {
    tool: string;
    describe: string;
    spillPath?: string;
    minBytes?: number;
    maxChars?: number;
    mode?: "auto" | "deterministic" | "model";
    target?: RouteTarget;
    callModel?: SideOpModelCaller;
  }
): Promise<SideOpResult> {
  const rawBytes = Buffer.byteLength(raw, "utf8");
  const minBytes = Math.max(1024, opts.minBytes ?? DEFAULT_SIDE_OP_MIN_BYTES);
  if (rawBytes < minBytes) {
    return { content: raw, tier: "passthrough", savedBytes: 0, rawBytes };
  }

  const detectedSpill = opts.spillPath ?? spillPath(raw);
  const t0 = extractDeterministicLogDigest(raw, {
    maxChars: opts.maxChars ?? DEFAULT_SIDE_OP_MAX_DIGEST_CHARS,
    spillPath: detectedSpill,
    tool: opts.tool,
    describe: opts.describe,
  });

  const forceModel = opts.mode === "model";
  const allowModel = opts.mode !== "deterministic" && Boolean(opts.target && opts.callModel);
  if (!forceModel && (t0.sufficient || !allowModel)) {
    const outBytes = Buffer.byteLength(t0.digest, "utf8");
    return outBytes < rawBytes
      ? { content: t0.digest, tier: "T0_deterministic", savedBytes: rawBytes - outBytes, rawBytes }
      : { content: raw, tier: "passthrough", savedBytes: 0, rawBytes };
  }

  const sidHash = createHash("sha256")
    .update(`${opts.tool}|${opts.describe}|${raw.length}|${raw.slice(0, 256)}`)
    .digest("hex")
    .slice(0, 8);
  const sessionId = `ephemeral-${sidHash}`;
  const ephemeralTarget: RouteTarget = {
    ...opts.target!,
    cachePriority: "ephemeral",
    agentPhase: "verify",
  };
  // Bound the side-op input so even a 200 KB log fits comfortably on a 4B micro-model.
  const excerpt =
    raw.length <= 24_000
      ? raw
      : `${raw.slice(0, 8000)}\n… [${raw.length - 20_000} chars omitted] …\n${raw.slice(-12_000)}`;
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a stateless log-distillation side-op. Return ONLY a concise factual failure tuple " +
        "(exit status, failing test/compiler errors, exact file:line locations, root symptom). " +
        "Do not invent fixes or omit exact error names. Max 15 lines.",
    },
    {
      role: "user",
      content: `Tool: ${opts.tool} (${opts.describe})\n\n${excerpt}`,
    },
  ];

  try {
    const res = await opts.callModel!(ephemeralTarget, messages, sessionId);
    const body = res.content?.trim() ?? "";
    if (res.code === 0 && body.length > 0 && body.length < raw.length * 0.8) {
      const header = `[gnomon side-op digest · T1_ephemeral_model · ${rawBytes} bytes → compact] · ${opts.tool}`;
      const footer = detectedSpill ? `\nFull raw output preserved at: ${detectedSpill}` : "";
      const content = `${header}\n${body}${footer}`;
      const outBytes = Buffer.byteLength(content, "utf8");
      if (outBytes < rawBytes) {
        return {
          content,
          tier: "T1_ephemeral_model",
          savedBytes: rawBytes - outBytes,
          rawBytes,
          sessionId,
        };
      }
    }
  } catch {
    // Fall back to deterministic T0 digest cleanly without breaking the turn.
  }

  const outBytes = Buffer.byteLength(t0.digest, "utf8");
  return outBytes < rawBytes
    ? { content: t0.digest, tier: "T0_deterministic", savedBytes: rawBytes - outBytes, rawBytes }
    : { content: raw, tier: "passthrough", savedBytes: 0, rawBytes };
}

export interface HandoverBrief {
  goal: string;
  filesTouched: string[];
  failingChecks: string[];
  avoidRepeating: string[];
  text: string;
  tier: SideOpTier;
  sessionId?: string;
}

/**
 * Non-destructive idle-window handover stager: prepares a compact structured
 * handover brief out-of-band (`cachePriority: "ephemeral"`) without mutating
 * the active primary trajectory or evicting primary radix KV cache.
 */
export async function stageHandoverBriefSideOp(input: {
  goal: string;
  filesTouched: string[];
  failingChecks: string[];
  recentSteps: string[];
  target?: RouteTarget;
  callModel?: SideOpModelCaller;
}): Promise<HandoverBrief> {
  const goal = input.goal.trim().slice(0, 400);
  const filesTouched = [...new Set(input.filesTouched)].slice(0, 20);
  const failingChecks = [...new Set(input.failingChecks)].slice(0, 10);
  const avoidRepeating = [...new Set(input.recentSteps.slice(-6))].slice(0, 6);

  const deterministicText = [
    "Goal:",
    `  ${goal}`,
    "Files touched:",
    ...(filesTouched.length > 0 ? filesTouched.map((f) => `  - ${f}`) : ["  - (none yet)"]),
    "Failing checks:",
    ...(failingChecks.length > 0 ? failingChecks.map((c) => `  - ${c}`) : ["  - (none recorded)"]),
    "Avoid repeating:",
    ...(avoidRepeating.length > 0 ? avoidRepeating.map((s) => `  - ${s}`) : ["  - (none)"]),
  ].join("\n");

  if (!input.target || !input.callModel) {
    return {
      goal,
      filesTouched,
      failingChecks,
      avoidRepeating,
      text: deterministicText,
      tier: "T0_deterministic",
    };
  }

  const sidHash = createHash("sha256")
    .update(`handover|${goal}|${filesTouched.join(",")}|${failingChecks.join(",")}`)
    .digest("hex")
    .slice(0, 8);
  const sessionId = `ephemeral-handover-${sidHash}`;
  const ephemeralTarget: RouteTarget = {
    ...input.target,
    cachePriority: "ephemeral",
    agentPhase: "plan",
  };
  try {
    const res = await input.callModel(
      ephemeralTarget,
      [
        {
          role: "system",
          content:
            "Compress this coding-task state into a tight escalation handover brief with headings: " +
            "Goal, Files touched, Failing checks, Avoid repeating. Max 16 lines.",
        },
        { role: "user", content: deterministicText },
      ],
      sessionId
    );
    const body = res.content?.trim() ?? "";
    if (res.code === 0 && body.length > 0) {
      return {
        goal,
        filesTouched,
        failingChecks,
        avoidRepeating,
        text: body,
        tier: "T1_ephemeral_model",
        sessionId,
      };
    }
  } catch {
    // Non-fatal: deterministic brief is always valid.
  }

  return {
    goal,
    filesTouched,
    failingChecks,
    avoidRepeating,
    text: deterministicText,
    tier: "T0_deterministic",
  };
}
