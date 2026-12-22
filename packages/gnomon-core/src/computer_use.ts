/**
 * gnomon-core: fail-closed governance contract for computer-use actions
 * (`screenshot`, `click`, `double_click`, `type`, `key`, `scroll`, `wait`).
 *
 * Brings Codex-style computer-use reliability under Gnomon's Six Rules:
 *   - Disabled by default (`enabled = false`); must be explicitly opted in.
 *   - Defaults to `approval = "always"` (every mutating UI action asks first).
 *   - Refuses out-of-bounds coordinates, protected password-manager / keychain
 *     windows, and raw secret-like typed inputs (API keys, tokens).
 *   - Emits a deterministic SHA-256 `auditDigest` for every evaluated action.
 */

import { createHash } from "node:crypto";

export const COMPUTER_USE_SCHEMA = "gnomon.computer_use/1";

export type ComputerUseAction =
  | "screenshot"
  | "click"
  | "double_click"
  | "type"
  | "key"
  | "scroll"
  | "wait";

export interface ComputerUseCall {
  action: ComputerUseAction;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  deltaY?: number;
  targetApp?: string;
  /** SHA-256 hex digest of the screen observation this action was planned against. */
  expectedObservationHash?: string;
}

export interface ComputerUsePolicy {
  enabled: boolean;
  approval?: "always" | "on_input" | "never";
  bounds?: { width: number; height: number };
  allowApps?: string[];
  denyApps?: string[];
  maxActionsPerTurn?: number;
  /** When true, mutating actions must supply expectedObservationHash matching the latest observation. */
  requireObservationBinding?: boolean;
  /** Latest captured observation SHA-256 digest to compare expectedObservationHash against. */
  currentObservationHash?: string;
}

export interface ComputerUseVerdict {
  schema: typeof COMPUTER_USE_SCHEMA;
  decision: "allow" | "ask" | "deny";
  rule: string;
  reason: string;
  auditDigest: string;
}

export const DEFAULT_PROTECTED_APPS = [
  "1password",
  "bitwarden",
  "keepass",
  "keepassxc",
  "keychain",
  "keychain access",
  "gnome-keyring",
  "kwallet",
  "polkit",
  "sudo",
];

const SECRET_INPUT_RE = /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/;

const READ_ONLY_ACTIONS = new Set<ComputerUseAction>(["screenshot", "wait"]);

/** Deterministic lowercase SHA-256 hex digest for a screen/state observation. */
export function computeObservationHash(observation: string | Uint8Array): string {
  return createHash("sha256").update(observation).digest("hex");
}

function digestCall(call: ComputerUseCall, surfaceHash: string, decision: string, rule: string): string {
  // Never hash raw typed text in plaintext without length-only redaction when denied as secret
  const safeText = call.text ? `len:${call.text.length}` : "";
  const tuple = [COMPUTER_USE_SCHEMA, surfaceHash, call.action, call.x ?? null, call.y ?? null, call.targetApp ?? "", safeText, decision, rule];
  if (call.expectedObservationHash !== undefined) tuple.push(call.expectedObservationHash);
  return createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
}

export function evaluateComputerUseCall(
  call: ComputerUseCall,
  policy: ComputerUsePolicy,
  surfaceHash = "unknown",
  actionsSoFar = 0
): ComputerUseVerdict {
  const verdict = (decision: "allow" | "ask" | "deny", rule: string, reason: string): ComputerUseVerdict => ({
    schema: COMPUTER_USE_SCHEMA,
    decision,
    rule,
    reason,
    auditDigest: digestCall(call, surfaceHash, decision, rule),
  });

  if (!policy.enabled) {
    return verdict("deny", "computer_use:disabled", "computer use is disabled by default; opt in via [computer_use] enabled = true");
  }

  const maxActions = policy.maxActionsPerTurn ?? 25;
  if (actionsSoFar >= maxActions) {
    return verdict("deny", "computer_use:budget_exhausted", `exceeded max_actions_per_turn (${maxActions})`);
  }

  // Protected credential / privilege windows are ALWAYS denied
  const appLower = (call.targetApp ?? "").trim().toLowerCase();
  const denyList = [...DEFAULT_PROTECTED_APPS, ...(policy.denyApps ?? []).map((a) => a.toLowerCase())];
  if (appLower && denyList.some((p) => appLower.includes(p))) {
    return verdict("deny", "computer_use:protected_app", `target app "${call.targetApp}" is protected from automated computer use`);
  }

  if (policy.allowApps && policy.allowApps.length > 0) {
    if (!appLower) {
      return verdict("deny", "computer_use:app_not_allowed", "targetApp is required when [computer_use] allow_apps is configured");
    }
    const allowed = policy.allowApps.map((a) => a.toLowerCase());
    if (!allowed.some((a) => appLower.includes(a))) {
      return verdict("deny", "computer_use:app_not_allowed", `target app "${call.targetApp}" is not in [computer_use] allow_apps`);
    }
  }

  // Bounds enforcement on pointer actions (must reject NaN/Infinity as well)
  if ((call.action === "click" || call.action === "double_click" || call.action === "scroll") && policy.bounds) {
    if (
      typeof call.x !== "number" ||
      typeof call.y !== "number" ||
      !Number.isFinite(call.x) ||
      !Number.isFinite(call.y) ||
      call.x < 0 ||
      call.y < 0 ||
      call.x > policy.bounds.width ||
      call.y > policy.bounds.height
    ) {
      return verdict("deny", "computer_use:out_of_bounds", `coordinates (${call.x}, ${call.y}) outside bounds ${policy.bounds.width}x${policy.bounds.height}`);
    }
  }

  // Refuse typing raw API keys / credentials into UI fields
  if (call.action === "type" && call.text && SECRET_INPUT_RE.test(call.text)) {
    return verdict("deny", "computer_use:secret_input", "refused typing a secret/API token into a GUI window");
  }

  // NOCA-style observation-bound actions: refuse mutating UI actions when screen state is missing or stale.
  if (!READ_ONLY_ACTIONS.has(call.action)) {
    if (policy.requireObservationBinding && !call.expectedObservationHash) {
      return verdict(
        "deny",
        "computer_use:observation_missing",
        "mutating computer-use action requires expectedObservationHash binding to the latest observed screen state"
      );
    }
    if (
      call.expectedObservationHash &&
      policy.currentObservationHash &&
      call.expectedObservationHash !== policy.currentObservationHash
    ) {
      return verdict(
        "deny",
        "computer_use:observation_stale",
        "screen observation changed since action was planned; re-observe before acting"
      );
    }
  }

  const mode = policy.approval ?? "always";
  if (mode === "always") {
    return verdict("ask", "computer_use:approval_always", `computer use action "${call.action}" requires human confirmation`);
  }
  if (mode === "on_input" && !READ_ONLY_ACTIONS.has(call.action)) {
    return verdict("ask", "computer_use:approval_on_input", `mutating computer use action "${call.action}" requires human confirmation`);
  }
  return verdict("allow", "computer_use:allowed", `computer use action "${call.action}" permitted by policy`);
}
