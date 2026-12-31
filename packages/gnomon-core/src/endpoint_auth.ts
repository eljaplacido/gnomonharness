/**
 * gnomon-core: short-lived endpoint token helper (`api_key_cmd`) and header
 * assembly (`auth_header`, `auth_scheme = "bearer" | "raw" | "aws-sigv4"`).
 *
 * Security invariants:
 *  - `api_key_cmd` is split on whitespace and executed via `execFileSync` (NO
 *    shell expansion, no pipes/subshells/injection).
 *  - `trust.ts` strips `api_key_cmd` on untrusted surfaces (`clampToDefaults`)
 *    and requires an explicit trust grant before it ever runs.
 *  - `credential_pin.ts` pins `api_key_cmd`, `auth_header`, `auth_scheme`,
 *    `aws_region`, and `aws_service` at session start so reloads cannot mutate
 *    them.
 *  - Tokens are cached strictly in memory (default 5-minute TTL) and never
 *    written to disk or audit records.
 */

import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { signAwsSigV4 } from "./sigv4.js";

const execFileAsync = promisify(execFile);

export const API_KEY_CMD_TTL_MS = 5 * 60 * 1000;
export const API_KEY_CMD_TIMEOUT_MS = 10_000;
export const API_KEY_REFRESH_TIMEOUT_MS = 30_000;

export type AuthScheme = "bearer" | "raw" | "aws-sigv4";

export interface EndpointAuthInput {
  endpoint?: string;
  url: string;
  apiKeyEnv?: string;
  apiKeyCmd?: string;
  apiKeyRefreshCmd?: string;
  apiKeyCmdTimeoutMs?: number;
  authHeader?: string;
  authScheme?: AuthScheme;
  awsRegion?: string;
  awsService?: string;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const refreshInFlight = new Map<string, Promise<void>>();

/** Clear in-memory `api_key_cmd` token cache (for tests or after HTTP 401). */
export function clearApiKeyCmdCache(cmd?: string): void {
  if (cmd === undefined) tokenCache.clear();
  else tokenCache.delete(cmd);
}

/**
 * Split a command line into argv tokens without invoking a shell.
 * Supports simple single/double quotes for arguments containing spaces.
 */
export function splitCmdArgv(cmd: string, platform: NodeJS.Platform = process.platform): string[] {
  const isWin = platform === "win32";
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;

  const trimmed = cmd.trim();
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (escaping) {
      cur += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      if (!isWin || trimmed[i + 1] === '"') {
        escaping = true;
        continue;
      }
      cur += ch;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (quote) throw new Error("api_key_cmd has an unterminated quote");
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

/**
 * Resolve a short-lived token from `api_key_cmd` using an in-memory TTL cache.
 * Throws a clear error if execution fails or prints nothing.
 */
export function resolveApiKeyCmd(
  cmd: string,
  opts: { forceRefresh?: boolean; ttlMs?: number; now?: number; timeoutMs?: number } = {}
): string {
  const key = cmd.trim();
  if (!key) throw new Error("api_key_cmd is empty");
  const now = opts.now ?? Date.now();
  const ttlMs = opts.ttlMs ?? API_KEY_CMD_TTL_MS;
  if (!opts.forceRefresh) {
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt > now) return cached.token;
  }
  const argv = splitCmdArgv(key);
  if (argv.length === 0) throw new Error("api_key_cmd has no executable");
  const [file, ...args] = argv;
  const raw = execFileSync(file!, args, {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? API_KEY_CMD_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const token = raw.trim();
  if (!token) {
    throw new Error(`api_key_cmd "${file}" returned empty output`);
  }
  tokenCache.set(key, { token, expiresAt: now + ttlMs });
  return token;
}

/**
 * Build auth headers for a model HTTP request.
 * Supports:
 *  - `bearer` (default): `Authorization: Bearer <key>` (or custom `auth_header`)
 *  - `raw`: `<auth_header || "api-key">: <key>` (Azure OpenAI / AI Foundry)
 *  - `aws-sigv4`: signs request via zero-dep Node `node:crypto` SigV4
 */
export function applyEndpointAuthHeaders(
  headers: Record<string, string>,
  target: EndpointAuthInput,
  method: string,
  body: string,
  opts: { forceRefresh?: boolean; apiKeyOverride?: string; now?: Date } = {}
): { ok: true; headers: Record<string, string>; usedCmd: boolean } | { ok: false; error: string } {
  const scheme: AuthScheme =
    target.authScheme ??
    (target.authHeader && target.authHeader.toLowerCase() !== "authorization" ? "raw" : "bearer");

  if (scheme === "aws-sigv4") {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID ?? "";
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY ?? "";
    const sessionToken = process.env.AWS_SESSION_TOKEN || undefined;
    const region = target.awsRegion ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "";
    const service = target.awsService ?? "bedrock";
    if (!accessKeyId || !secretAccessKey || !region) {
      return {
        ok: false,
        error:
          `AWS SigV4 auth requires AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and aws_region ` +
          `(or AWS_REGION) for endpoint "${target.endpoint ?? target.url}".`,
      };
    }
    const signed = signAwsSigV4({
      method,
      url: target.url,
      headers,
      body,
      service,
      region,
      accessKeyId,
      secretAccessKey,
      sessionToken,
      now: opts.now,
    });
    return { ok: true, headers: signed.headers, usedCmd: false };
  }

  let token = opts.apiKeyOverride;
  let usedCmd = false;
  if (!token && target.apiKeyCmd) {
    try {
      token = resolveApiKeyCmd(target.apiKeyCmd, {
        forceRefresh: opts.forceRefresh,
        timeoutMs: target.apiKeyCmdTimeoutMs,
      });
      usedCmd = true;
    } catch (err) {
      return {
        ok: false,
        error: `api_key_cmd failed for endpoint "${target.endpoint ?? target.url}": ${(err as Error).message}`,
      };
    }
  } else if (!token && target.apiKeyEnv) {
    token = process.env[target.apiKeyEnv];
  }

  if (token) {
    const out = { ...headers };
    if (scheme === "raw") {
      const hName = target.authHeader?.trim() || "api-key";
      out[hName] = token;
    } else {
      const hName = target.authHeader?.trim() || "Authorization";
      out[hName] = `Bearer ${token}`;
    }
    return { ok: true, headers: out, usedCmd };
  }

  return { ok: true, headers: { ...headers }, usedCmd: false };
}

/**
 * Run a separate credential-renewal command (`api_key_refresh_cmd`) using
 * single-flight serialization so concurrent callers share one renewal instead
 * of racing credential writers. Never prints stdout/stderr tokens.
 */
export async function runApiKeyRefreshCmd(
  cmd: string,
  opts: { timeoutMs?: number; invalidateCmd?: string } = {}
): Promise<void> {
  const key = cmd.trim();
  if (!key) throw new Error("api_key_refresh_cmd is empty");
  const existing = refreshInFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const argv = splitCmdArgv(key);
    if (argv.length === 0) throw new Error("api_key_refresh_cmd has no executable");
    const [file, ...args] = argv;
    await execFileAsync(file!, args, {
      encoding: "utf8",
      timeout: opts.timeoutMs ?? API_KEY_REFRESH_TIMEOUT_MS,
      windowsHide: true,
    });
    if (opts.invalidateCmd) clearApiKeyCmdCache(opts.invalidateCmd);
    else clearApiKeyCmdCache();
  })();

  refreshInFlight.set(key, promise);
  try {
    await promise;
  } finally {
    refreshInFlight.delete(key);
  }
}

/**
 * Build auth headers and, if `api_key_cmd` fails pre-HTTP (e.g. near expiry
 * after a long approval wait) and `api_key_refresh_cmd` is configured, run one
 * serialized renewal and re-read the token once without replaying any tool call.
 */
export async function resolveEndpointAuthWithRenewal(
  headers: Record<string, string>,
  target: EndpointAuthInput,
  method: string,
  body: string,
  opts: { forceRefresh?: boolean; apiKeyOverride?: string; now?: Date } = {}
): Promise<{ ok: true; headers: Record<string, string>; usedCmd: boolean; renewed?: boolean } | { ok: false; error: string }> {
  const first = applyEndpointAuthHeaders(headers, target, method, body, opts);
  if (first.ok) {
    if (!opts.forceRefresh || !target.apiKeyRefreshCmd || !first.usedCmd) return first;
  }
  if (!target.apiKeyCmd || !target.apiKeyRefreshCmd) return first;

  try {
    await runApiKeyRefreshCmd(target.apiKeyRefreshCmd, {
      timeoutMs: target.apiKeyCmdTimeoutMs ? Math.max(target.apiKeyCmdTimeoutMs, API_KEY_REFRESH_TIMEOUT_MS) : API_KEY_REFRESH_TIMEOUT_MS,
      invalidateCmd: target.apiKeyCmd,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const label = target.endpoint ?? target.url;
    return {
      ok: false,
      error:
        `api_key_refresh_cmd failed for endpoint "${label}": ${detail}. ` +
        `Re-authenticate your credential helper and retry (applied tool edits are preserved and will not be replayed).`,
    };
  }

  const second = applyEndpointAuthHeaders(headers, target, method, body, { ...opts, forceRefresh: true });
  return second.ok ? { ...second, renewed: true } : second;
}
