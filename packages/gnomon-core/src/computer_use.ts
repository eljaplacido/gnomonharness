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
import { endpointForwardsOffMachine, endpointLocality, type EndpointLocality } from "./config.js";

export const COMPUTER_USE_SCHEMA = "gnomon.computer_use/1";
export const OBSERVATION_RESIDENCY_SCHEMA = "gnomon.observation_residency/1";

export const OBSERVATION_TAINT_POLICIES = ["local_only", "warn_cloud", "allow"] as const;
export type ObservationTaintPolicy = (typeof OBSERVATION_TAINT_POLICIES)[number];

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
  /** Page URL/origin when operating a browser surface (CDP / Playwright MCP). */
  origin?: string;
  /** True when attached to a logged-in host browser (BYOB) profile/session. */
  authenticatedSession?: boolean;
}

export interface ComputerUsePolicy {
  enabled: boolean;
  approval?: "always" | "on_input" | "never";
  bounds?: { width: number; height: number };
  allowApps?: string[];
  denyApps?: string[];
  /** Fail-closed HTTP(S) origin or hostname allowlist for browser-bound actions. */
  allowOrigins?: string[];
  /** Explicit HTTP(S) origin or hostname denylist (takes precedence over allowOrigins). */
  denyOrigins?: string[];
  /** Disabled by default: authenticated host browser (BYOB) reuse must be opted in explicitly. */
  allowAuthenticatedHostBrowser?: boolean;
  /** Policy for routing tainted GUI / authenticated-browser observations off-machine. */
  observationTaintPolicy?: ObservationTaintPolicy;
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

export interface ObservationResidencyInput {
  tainted: boolean;
  source?: string;
  policy?: ObservationTaintPolicy;
  origin?: string;
}

export interface ObservationRouteTarget {
  url: string;
  endpointName?: string;
  region?: string;
  proxy?: boolean;
  allowedRegions?: string[] | null;
}

export interface ObservationResidencyVerdict {
  schema: typeof OBSERVATION_RESIDENCY_SCHEMA;
  decision: "allow" | "ask" | "deny";
  rule: string;
  reason: string;
  locality: EndpointLocality;
  forwardsOffMachine: boolean;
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

function parseHttpOrigin(raw: string): { origin: string; hostname: string } | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return {
      origin: parsed.origin.toLowerCase(),
      hostname: parsed.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

function originMatchesRule(parsed: { origin: string; hostname: string }, rawRule: string): boolean {
  const rule = rawRule.trim().toLowerCase();
  if (!rule) return false;
  if (rule.includes("://")) {
    const ruleParsed = parseHttpOrigin(rule);
    return ruleParsed !== null && parsed.origin === ruleParsed.origin;
  }
  const host = rule.startsWith("*.") ? rule.slice(2) : rule;
  if (!host || host.includes("/") || host.includes("?")) return false;
  return parsed.hostname === host || parsed.hostname.endsWith(`.${host}`);
}

function digestCall(call: ComputerUseCall, surfaceHash: string, decision: string, rule: string): string {
  // Never hash raw typed text in plaintext without length-only redaction when denied as secret
  const safeText = call.text ? `len:${call.text.length}` : "";
  const tuple: (string | number | boolean | null)[] = [COMPUTER_USE_SCHEMA, surfaceHash, call.action, call.x ?? null, call.y ?? null, call.targetApp ?? "", safeText, decision, rule];
  if (call.expectedObservationHash !== undefined) tuple.push(call.expectedObservationHash);
  if (call.origin !== undefined) tuple.push(call.origin);
  if (call.authenticatedSession !== undefined) tuple.push(call.authenticatedSession);
  return createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
}

function digestObservationResidency(
  obs: ObservationResidencyInput,
  target: ObservationRouteTarget,
  locality: EndpointLocality,
  forwardsOffMachine: boolean,
  surfaceHash: string,
  decision: string,
  rule: string
): string {
  const tuple = [
    OBSERVATION_RESIDENCY_SCHEMA,
    surfaceHash,
    obs.tainted,
    obs.source ?? "",
    obs.policy ?? "local_only",
    obs.origin ?? "",
    target.endpointName ?? "",
    locality,
    forwardsOffMachine,
    target.region ?? "",
    decision,
    rule,
  ];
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

  // Authenticated host browser (BYOB) reuse is denied by default (fail closed).
  if (call.authenticatedSession === true && policy.allowAuthenticatedHostBrowser !== true) {
    return verdict(
      "deny",
      "computer_use:host_browser_unapproved",
      "authenticated host browser (BYOB) access is disabled by default; opt in via [computer_use] allow_authenticated_host_browser = true with an isolated profile and allow_origins"
    );
  }

  // Origin / domain boundaries for browser-bound actions (http/https only).
  const hasAllowOrigins = Array.isArray(policy.allowOrigins) && policy.allowOrigins.length > 0;
  const hasDenyOrigins = Array.isArray(policy.denyOrigins) && policy.denyOrigins.length > 0;
  if (call.origin !== undefined || hasAllowOrigins || hasDenyOrigins) {
    const parsedOrigin = call.origin !== undefined ? parseHttpOrigin(call.origin) : null;
    if (call.origin !== undefined && parsedOrigin === null) {
      return verdict(
        "deny",
        "computer_use:invalid_origin",
        `origin "${call.origin}" is not a valid http(s) URL`
      );
    }
    if (parsedOrigin && hasDenyOrigins && policy.denyOrigins!.some((r) => originMatchesRule(parsedOrigin, r))) {
      return verdict(
        "deny",
        "computer_use:origin_denied",
        `origin "${parsedOrigin.origin}" is blocked by [computer_use] deny_origins`
      );
    }
    if (hasAllowOrigins) {
      if (!parsedOrigin) {
        return verdict(
          "deny",
          "computer_use:origin_not_allowed",
          "origin is required when [computer_use] allow_origins is configured"
        );
      }
      if (!policy.allowOrigins!.some((r) => originMatchesRule(parsedOrigin, r))) {
        return verdict(
          "deny",
          "computer_use:origin_not_allowed",
          `origin "${parsedOrigin.origin}" is not in [computer_use] allow_origins`
        );
      }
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

/**
 * Evaluate whether a GUI or authenticated-browser observation may be sent to a
 * model endpoint. Tainted observations default to `local_only`, blocking cloud
 * endpoints, private/LAN hosts, and loopback proxies that forward off-machine.
 * `[compliance] allowed_regions` always takes precedence over `warn_cloud` / `allow`.
 */
export function evaluateObservationResidency(
  obs: ObservationResidencyInput,
  target: ObservationRouteTarget,
  surfaceHash = "unknown"
): ObservationResidencyVerdict {
  const locality = endpointLocality(target.url);
  const forwardsOffMachine = endpointForwardsOffMachine({ proxy: target.proxy, region: target.region });
  const isStrictlyLocal = locality === "loopback" && !forwardsOffMachine;
  const declaredRegion = typeof target.region === "string" && target.region.trim() ? target.region.trim().toLowerCase() : null;
  const label = target.endpointName || target.url;

  const verdict = (decision: "allow" | "ask" | "deny", rule: string, reason: string): ObservationResidencyVerdict => ({
    schema: OBSERVATION_RESIDENCY_SCHEMA,
    decision,
    rule,
    reason,
    locality,
    forwardsOffMachine,
    auditDigest: digestObservationResidency(obs, target, locality, forwardsOffMachine, surfaceHash, decision, rule),
  });

  if (!obs.tainted) {
    return verdict("allow", "observation_residency:untainted", "observation is not tainted as local-only sensitive content");
  }

  if (isStrictlyLocal) {
    return verdict("allow", "observation_residency:local_model_ok", `tainted observation routed strictly to local loopback endpoint "${label}"`);
  }

  const mode: ObservationTaintPolicy = obs.policy ?? "local_only";
  if (mode === "local_only") {
    const via = forwardsOffMachine ? "forwards off-machine (proxy/region declared)" : `is non-loopback (${locality})`;
    return verdict(
      "deny",
      "observation_residency:tainted_off_machine_blocked",
      `tainted observation blocked by observation_taint_policy = "local_only": endpoint "${label}" ${via}`
    );
  }

  if (target.allowedRegions != null) {
    const allowedLower = target.allowedRegions.map((r) => r.trim().toLowerCase()).filter(Boolean);
    if (!declaredRegion || !allowedLower.includes(declaredRegion)) {
      return verdict(
        "deny",
        "observation_residency:region_refused",
        `tainted observation refused for endpoint "${label}": declared region ${declaredRegion ? `"${declaredRegion}"` : "(none)"} is not admitted by [compliance] allowed_regions`
      );
    }
  }

  if (mode === "warn_cloud") {
    return verdict(
      "ask",
      "observation_residency:tainted_cloud_confirm",
      `tainted observation would be sent off-machine to "${label}" (${locality}${declaredRegion ? `, region "${declaredRegion}"` : ""}); human confirmation required`
    );
  }

  return verdict(
    "allow",
    "observation_residency:explicitly_allowed",
    `tainted observation permitted to "${label}" by observation_taint_policy = "allow"`
  );
}
