/**
 * gnomon-core: zero-dependency AWS Signature Version 4 (SigV4) request signer.
 *
 * Uses only Node's built-in `node:crypto` so AWS Bedrock and AWS-compatible
 * endpoints work without bundling `@aws-sdk/*`.
 */

import { createHash, createHmac } from "node:crypto";

export interface SigV4SignInput {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  service: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}

export interface SigV4SignedHeaders {
  headers: Record<string, string>;
  amzDate: string;
  credentialScope: string;
  canonicalRequestHash: string;
  signature: string;
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function canonicalUri(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname
    .split("/")
    .map((seg) => rfc3986Encode(decodeURIComponent(seg)))
    .join("/");
}

function canonicalQueryString(searchParams: URLSearchParams): string {
  const pairs: Array<[string, string]> = [];
  searchParams.forEach((v, k) => {
    pairs.push([rfc3986Encode(k), rfc3986Encode(v)]);
  });
  pairs.sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Compute AWS SigV4 signed headers for an HTTP request.
 * Never mutates the input `headers` object.
 */
export function signAwsSigV4(input: SigV4SignInput): SigV4SignedHeaders {
  const parsed = new URL(input.url);
  const { amzDate, dateStamp } = formatAmzDate(input.now ?? new Date());
  const method = input.method.toUpperCase();
  const payload = input.body ?? "";
  const payloadHash = sha256Hex(payload);

  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    const lk = k.trim().toLowerCase();
    if (lk === "authorization" || lk === "x-amz-date" || lk === "x-amz-security-token") continue;
    lower[lk] = v.trim().replace(/\s+/g, " ");
  }
  lower["host"] = parsed.host.toLowerCase();
  lower["x-amz-date"] = amzDate;
  if (input.sessionToken) {
    lower["x-amz-security-token"] = input.sessionToken;
  }

  const sortedNames = Object.keys(lower).sort();
  const canonicalHeaders = sortedNames.map((k) => `${k}:${lower[k]}\n`).join("");
  const signedHeaders = sortedNames.join(";");

  const canonicalRequest = [
    method,
    canonicalUri(parsed.pathname),
    canonicalQueryString(parsed.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const canonicalRequestHash = sha256Hex(canonicalRequest);
  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, canonicalRequestHash].join("\n");

  const kDate = hmac(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const outHeaders: Record<string, string> = { ...(input.headers ?? {}) };
  // Drop case variants of headers we explicitly control
  for (const k of Object.keys(outHeaders)) {
    const lk = k.toLowerCase();
    if (lk === "authorization" || lk === "x-amz-date" || lk === "x-amz-security-token") delete outHeaders[k];
  }
  outHeaders["X-Amz-Date"] = amzDate;
  if (input.sessionToken) {
    outHeaders["X-Amz-Security-Token"] = input.sessionToken;
  }
  outHeaders["Authorization"] =
    `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    headers: outHeaders,
    amzDate,
    credentialScope,
    canonicalRequestHash,
    signature,
  };
}
