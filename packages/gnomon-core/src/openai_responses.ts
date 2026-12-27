/**
 * Native OpenAI `/v1/responses` wire adapter (Layer 1 normalization).
 *
 * OpenAI's reasoning models (e.g., `gpt-6-luna`) reject function tools combined
 * with non-none `reasoning_effort` on `/v1/chat/completions`, requiring
 * `/v1/responses`. This module translates gnomon's internal `ChatMessage[]` and
 * tool definitions onto `/v1/responses` strictly when the endpoint URL ends in
 * `/responses`, leaving `/chat/completions` and Ollama requests byte-for-byte
 * unchanged.
 */
import type { RouteTarget } from "./config.js";
import { readUsageDetail, type UsageDetail } from "./mediators.js";
import type { ChatMessage, TokenUsage, ToolCall } from "./prompt_loop.js";

/** True when `url`'s pathname ends in `/responses` (case-insensitive). */
export function isResponsesUrl(url: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? "";
  }
  return /\/responses$/i.test(path.replace(/\/+$/, ""));
}

/**
 * Derive an OpenAI-compatible `/models` listing URL from either a
 * `/chat/completions` or `/responses` inference URL.
 */
export function openAiModelsUrl(url: string): string {
  return url.replace(/\/(?:chat\/completions|responses)\/?$/i, "/models");
}

/**
 * Extract model ids from OpenAI Platform (`data[].id`), Ollama (`models[].name`
 * / `model`), and OpenAI Sign-in-with-ChatGPT (`models[].slug` where
 * `visibility === "list"` when `visibility` is present).
 */
export function parseOpenAiModelIds(json: unknown): string[] {
  if (!json || typeof json !== "object") return [];
  const doc = json as {
    data?: Array<{ id?: unknown }>;
    models?: Array<{ name?: unknown; model?: unknown; slug?: unknown; visibility?: unknown }>;
  };
  const out: string[] = [];
  for (const m of doc.models ?? []) {
    if (!m || typeof m !== "object") continue;
    if (typeof m.slug === "string" && m.slug) {
      if (m.visibility === undefined || m.visibility === "list") out.push(m.slug);
      continue;
    }
    const id = typeof m.name === "string" ? m.name : typeof m.model === "string" ? m.model : "";
    if (id) out.push(id);
  }
  for (const d of doc.data ?? []) {
    if (d && typeof d === "object" && typeof d.id === "string" && d.id) out.push(d.id);
  }
  return [...new Set(out)].sort();
}

/**
 * True for OpenAI reasoning-by-default model families (o1/o3/o4, gpt-5+, gpt-6+)
 * that reject `temperature` / `top_p` on `/v1/responses` unless `reasoning.effort`
 * is explicitly set to `"none"`.
 */
export function isReasoningByDefaultModel(model: string): boolean {
  return /^(?:o[1-9]|gpt-[5-9])(?:[-.\s]|$)/i.test(model.trim());
}

/**
 * Decide whether an HTTP 200 body to a `stream: true` request is an SSE stream,
 * even when an OpenAI-compatible gateway or auth proxy omitted or mislabelled
 * `Content-Type` (e.g. missing header, `text/plain`, `application/octet-stream`).
 *
 * - Explicit `text/event-stream` -> `{ isSse: true, body }` (zero bytes read).
 * - Explicit JSON (`application/json`, `+json`) -> `{ isSse: false, body }` (zero bytes read).
 * - Otherwise -> peeks the first non-whitespace bytes and returns a replay
 *   stream that prepends the peeked chunks verbatim before forwarding `body`.
 */
export async function classifyStreamBody(
  body: ReadableStream<Uint8Array>,
  contentType: string
): Promise<{ isSse: boolean; body: ReadableStream<Uint8Array> }> {
  if (/text\/event-stream/i.test(contentType)) return { isSse: true, body };
  if (/(?:application\/json|\+json)/i.test(contentType)) return { isSse: false, body };

  const reader = body.getReader();
  const buffered: Uint8Array[] = [];
  const decoder = new TextDecoder();
  let sample = "";
  let done = false;

  try {
    while (!done && sample.trimStart().length < 16) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        break;
      }
      if (next.value && next.value.byteLength > 0) {
        buffered.push(next.value);
        sample += decoder.decode(next.value, { stream: true });
        if (sample.length >= 256) break;
      }
    }
  } catch (err) {
    reader.releaseLock();
    throw err;
  }

  const lead = sample.replace(/^\uFEFF/, "").trimStart();
  const isSse = /^(?:data:|event:|id:|retry:|:)/.test(lead);

  const replay = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const chunk of buffered) ctrl.enqueue(chunk);
      if (done) {
        reader.releaseLock();
        ctrl.close();
      }
    },
    async pull(ctrl) {
      if (done) return;
      try {
        const next = await reader.read();
        if (next.done) {
          done = true;
          reader.releaseLock();
          ctrl.close();
          return;
        }
        if (next.value) ctrl.enqueue(next.value);
      } catch (err) {
        reader.releaseLock();
        ctrl.error(err);
      }
    },
    async cancel(reason) {
      done = true;
      try {
        await reader.cancel(reason);
      } finally {
        reader.releaseLock();
      }
    },
  });

  return { isSse, body: replay };
}

/** Strip a Responses `reasoning` output item down to the replayable fields. */
export function cleanReasoningItem(item: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = { type: "reasoning" };
  if (typeof item.id === "string" && item.id) cleaned.id = item.id;
  cleaned.summary = Array.isArray(item.summary) ? item.summary : [];
  if (item.encrypted_content !== undefined) cleaned.encrypted_content = item.encrypted_content;
  return cleaned;
}

/**
 * Build an OpenAI `/v1/responses` request payload from gnomon's outgoing
 * message list and OpenAI-shaped function tool definitions.
 */
export function buildResponsesPayload(
  target: RouteTarget,
  outgoing: ChatMessage[],
  tools: unknown[],
  streamed: boolean,
  self: string,
  promptCacheKey?: string
): Record<string, unknown> {
  const input: Array<Record<string, unknown>> = [];

  for (const msg of outgoing) {
    const allowImages = target.vision !== false && Array.isArray(msg.images) && msg.images.length > 0;
    if (msg.role === "system") {
      input.push({ role: "developer", content: msg.content });
    } else if (msg.role === "user") {
      if (allowImages) {
        input.push({
          role: "user",
          content: [
            { type: "input_text", text: msg.content },
            ...msg.images!.map((i) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}` })),
          ],
        });
      } else {
        input.push({ role: "user", content: msg.content });
      }
    } else if (msg.role === "assistant") {
      if (
        !target.replayReasoningDeclined &&
        msg.origin === self &&
        Array.isArray(msg.responses_reasoning) &&
        msg.responses_reasoning.length > 0
      ) {
        for (const ri of msg.responses_reasoning) {
          if (ri && typeof ri === "object") {
            input.push(cleanReasoningItem(ri as Record<string, unknown>));
          }
        }
      }
      if (msg.content) {
        input.push({
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: msg.content }],
        });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const rawTc of msg.tool_calls) {
          const tc = rawTc as {
            id?: string;
            function?: { name?: string; arguments?: unknown };
          };
          const fn = tc?.function ?? {};
          const args =
            typeof fn.arguments === "string"
              ? fn.arguments
              : JSON.stringify(fn.arguments ?? {});
          input.push({
            type: "function_call",
            call_id: tc?.id ?? "",
            name: fn.name ?? "",
            arguments: args,
          });
        }
      }
    } else if (msg.role === "tool") {
      input.push({
        type: "function_call_output",
        call_id: msg.tool_call_id ?? "",
        output: allowImages
          ? [
              { type: "input_text", text: msg.content },
              ...msg.images!.map((i) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}` })),
            ]
          : msg.content,
      });
    }
  }

  const payload: Record<string, unknown> = {
    model: target.model,
    input,
    include: ["reasoning.encrypted_content"],
    store: false,
    stream: streamed,
    ...(typeof promptCacheKey === "string" && promptCacheKey.trim() !== "" && target.promptCache !== false
      ? { prompt_cache_key: promptCacheKey.trim() }
      : {}),
  };

  const maxTokens = Math.max(0, Math.floor(target.maxTokens ?? 0));
  if (maxTokens > 0) payload.max_output_tokens = maxTokens;

  const hasReasoning = Boolean(target.reasoningEffort && target.reasoningEffort !== "none");
  if (hasReasoning) {
    payload.reasoning = { effort: target.reasoningEffort };
  } else if (target.reasoningEffort === "none") {
    payload.reasoning = { effort: "none" };
    const omitted = new Set(target.samplingOmitted ?? []);
    if (!omitted.has("temperature") && target.temperature !== undefined) {
      payload.temperature = target.temperature;
    }
    if (!omitted.has("top_p") && target.top_p !== undefined) {
      payload.top_p = target.top_p;
    }
  } else if (!isReasoningByDefaultModel(target.model)) {
    const omitted = new Set(target.samplingOmitted ?? []);
    if (!omitted.has("temperature") && target.temperature !== undefined) {
      payload.temperature = target.temperature;
    }
    if (!omitted.has("top_p") && target.top_p !== undefined) {
      payload.top_p = target.top_p;
    }
  }

  if (tools.length > 0) {
    const outTools: Array<Record<string, unknown>> = [];
    for (const raw of tools) {
      const t = raw as {
        type?: string;
        function?: { name?: string; description?: string; parameters?: unknown };
      };
      if (t?.type === "function" && t.function && typeof t.function.name === "string") {
        outTools.push({
          type: "function",
          name: t.function.name,
          description: t.function.description ?? "",
          parameters: t.function.parameters ?? { type: "object", properties: {} },
          strict: false,
        });
      }
    }
    if (outTools.length > 0) payload.tools = outTools;
  }

  return payload;
}

export interface ParsedResponsesResult {
  content: string;
  reasoning?: string;
  responsesReasoning?: Array<Record<string, unknown>>;
  origin?: string;
  rawToolCalls: unknown[];
  toolCalls: ToolCall[];
  usage?: TokenUsage;
  usageDetail?: UsageDetail;
  finishReason: string;
}

/**
 * Parse a completed/incomplete OpenAI `/v1/responses` JSON object into the
 * normalized fields expected by `callEndpointOnce`.
 */
export function parseResponsesObject(
  respJson: unknown,
  target: Pick<RouteTarget, "url" | "model">,
  normaliseToolCalls: (raw: unknown[]) => ToolCall[]
): ParsedResponsesResult {
  const j = (respJson && typeof respJson === "object" ? respJson : {}) as Record<string, any>;
  const output = Array.isArray(j.output) ? j.output : [];

  const responsesReasoning: Array<Record<string, unknown>> = [];
  const reasoningSummary: string[] = [];
  const textParts: string[] = [];
  const rawToolCalls: Array<Record<string, unknown>> = [];

  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, any>;
    if (rec.type === "reasoning") {
      responsesReasoning.push(cleanReasoningItem(rec));
      if (Array.isArray(rec.summary)) {
        for (const s of rec.summary) {
          if (s && typeof s === "object" && typeof s.text === "string" && s.text) {
            reasoningSummary.push(s.text);
          }
        }
      }
    } else if (rec.type === "message") {
      if (Array.isArray(rec.content)) {
        for (const c of rec.content) {
          if (c && typeof c === "object" && c.type === "output_text" && typeof c.text === "string") {
            textParts.push(c.text);
          }
        }
      }
    } else if (rec.type === "function_call") {
      rawToolCalls.push({
        id: (typeof rec.call_id === "string" && rec.call_id) || rec.id || "",
        type: "function",
        function: {
          name: typeof rec.name === "string" ? rec.name : "",
          arguments: typeof rec.arguments === "string" ? rec.arguments : JSON.stringify(rec.arguments ?? {}),
        },
      });
    }
  }

  const u = j.usage;
  const usage: TokenUsage | undefined =
    u && typeof u === "object"
      ? {
          ...(typeof u.input_tokens === "number" ? { input: u.input_tokens } : {}),
          ...(typeof u.output_tokens === "number" ? { output: u.output_tokens } : {}),
        }
      : undefined;
  const usageClean = usage && (usage.input !== undefined || usage.output !== undefined) ? usage : undefined;
  const usageDetail = readUsageDetail(j);

  const incompleteReason = j.incomplete_details?.reason;
  const finishReason =
    rawToolCalls.length > 0
      ? "tool_calls"
      : incompleteReason === "max_output_tokens"
        ? "length"
        : "stop";

  const reasoning = reasoningSummary.length > 0 ? reasoningSummary.join("\n") : undefined;

  return {
    content: textParts.join(""),
    ...(reasoning ? { reasoning } : {}),
    ...(responsesReasoning.length > 0
      ? { responsesReasoning, origin: `${target.url}|${target.model}` }
      : {}),
    rawToolCalls,
    toolCalls: normaliseToolCalls(rawToolCalls),
    ...(usageClean ? { usage: usageClean } : {}),
    ...(usageDetail ? { usageDetail } : {}),
    finishReason,
  };
}

export interface ResponsesStreamResult {
  complete: boolean;
  response?: Record<string, unknown>;
  error?: { message: string; status?: number; type?: string; code?: string };
  unparsed: number;
}

const FIRST_TOKEN_EVENTS = new Set([
  "response.output_text.delta",
  "response.reasoning_summary_text.delta",
  "response.function_call_arguments.delta",
]);

function extractStreamError(obj: unknown): { message: string; status?: number; type?: string; code?: string } {
  const e = (obj && typeof obj === "object" ? obj : {}) as Record<string, any>;
  const code = typeof e.code === "string" ? e.code : undefined;
  const type = typeof e.type === "string" ? e.type : undefined;
  const message =
    typeof e.message === "string" && e.message
      ? e.message
      : JSON.stringify(e).slice(0, 500);
  let status = typeof e.status === "number" ? e.status : undefined;
  if (
    status === undefined &&
    (code === "rate_limit_exceeded" ||
      /rate[_ ]limit/i.test(message) ||
      /too many requests/i.test(message))
  ) {
    status = 429;
  }
  return {
    message,
    ...(status !== undefined ? { status } : {}),
    ...(type ? { type } : {}),
    ...(code ? { code } : {}),
  };
}

/**
 * Consume an OpenAI `/v1/responses` SSE body, keeping the idle watchdog armed
 * on every chunk and firing `onFirstToken` on the first generated delta.
 */
export async function readResponsesStream(
  body: ReadableStream<Uint8Array>,
  onChunk: () => void,
  onFirstToken?: () => void
): Promise<ResponsesStreamResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let complete = false;
  let response: Record<string, unknown> | undefined;
  let error: ResponsesStreamResult["error"];
  let unparsed = 0;
  let firstFired = false;

  const handleLine = (rawLine: string): void => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") return;
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(dataStr);
    } catch {
      unparsed++;
      return;
    }
    const etype = typeof ev.type === "string" ? ev.type : "";
    if (!firstFired && onFirstToken && FIRST_TOKEN_EVENTS.has(etype)) {
      firstFired = true;
      onFirstToken();
    }
    if (etype === "response.completed" || etype === "response.incomplete") {
      if (ev.response && typeof ev.response === "object") {
        response = ev.response as Record<string, unknown>;
        complete = true;
      }
    } else if (etype === "response.failed") {
      const errObj = (ev.response && typeof ev.response === "object" ? ev.response.error : undefined) ?? ev.error ?? ev;
      error = extractStreamError(errObj);
      complete = true;
    } else if (etype === "error") {
      error = extractStreamError(ev.error ?? ev);
      complete = true;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk();
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) handleLine(buf);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors after abort/cancel.
    }
  }

  return {
    complete,
    ...(response ? { response } : {}),
    ...(error ? { error } : {}),
    unparsed,
  };
}
