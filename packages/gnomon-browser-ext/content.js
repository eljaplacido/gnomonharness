/**
 * Gnomon Browser Bridge — on-demand content script (injected ONLY into tabs
 * inside the user-shared Tab Group; never statically declared on <all_urls>).
 *
 * Provides:
 *   - Closed-ShadowRoot indicator pill with Esc x2 kill-switch to detach.
 *   - Compact AX/DOM interactive snapshot with @eN refs (passwords redacted).
 *   - WebMCP discovery (navigator.modelContext / form[data-mcp-tool]) & call.
 *   - Ref/selector click, type (blocks password inputs), select, scroll.
 *   - Ring-buffered console and fetch/XHR diagnostics.
 */

(() => {
  if (globalThis.__gnomonBridgeLoaded) return;
  globalThis.__gnomonBridgeLoaded = true;

  const api = globalThis.browser?.runtime ? globalThis.browser : globalThis.chrome;
  const MAX_RING = 60;
  const refMap = new Map();
  const consoleRing = [];
  const networkRing = [];
  let indicatorHost = null;
  let lastEscAt = 0;

  function pushRing(ring, entry) {
    ring.push(entry);
    if (ring.length > MAX_RING) ring.shift();
  }

  // Ring-buffer console events without mutating page logic.
  for (const level of ["log", "info", "warn", "error"]) {
    const orig = console[level];
    if (typeof orig !== "function") continue;
    console[level] = function (...args) {
      pushRing(consoleRing, {
        level,
        ts: new Date().toISOString(),
        text: args.map((a) => (typeof a === "string" ? a : String(a))).join(" ").slice(0, 400),
      });
      return orig.apply(this, args);
    };
  }

  // Ring-buffer fetch metadata (URL + status only; never captures bodies or cookies).
  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input?.url ?? "";
      const method = (init?.method ?? "GET").toUpperCase();
      const started = Date.now();
      try {
        const res = await origFetch(input, init);
        pushRing(networkRing, { method, url: String(url).slice(0, 300), status: res.status, ms: Date.now() - started });
        return res;
      } catch (err) {
        pushRing(networkRing, { method, url: String(url).slice(0, 300), status: 0, error: String(err).slice(0, 120) });
        throw err;
      }
    };
  }

  function showIndicator(surfaceHash) {
    if (indicatorHost) return;
    indicatorHost = document.createElement("div");
    indicatorHost.setAttribute("data-gnomon-indicator", "1");
    const shadow = indicatorHost.attachShadow({ mode: "closed" });
    const pill = document.createElement("button");
    pill.type = "button";
    const hashShort = typeof surfaceHash === "string" ? surfaceHash.slice(0, 12) : "attached";
    pill.textContent = `GNOMON · ${hashShort} · Esc×2 to detach`;
    pill.style.cssText =
      "position:fixed;bottom:14px;right:14px;z-index:2147483647;" +
      "background:#0e1116;color:#e6edf3;border:1px solid #38bdf8;" +
      "border-radius:999px;padding:6px 12px;font:600 11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;" +
      "box-shadow:0 8px 24px rgba(0,0,0,0.45);cursor:pointer;letter-spacing:0.02em;";
    pill.addEventListener("click", () => {
      api.runtime.sendMessage({ type: "gnomon:kill_switch" });
      hideIndicator();
    });
    shadow.appendChild(pill);
    (document.body || document.documentElement).appendChild(indicatorHost);
  }

  function hideIndicator() {
    if (indicatorHost) {
      indicatorHost.remove();
      indicatorHost = null;
    }
  }

  globalThis.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        const now = Date.now();
        if (now - lastEscAt < 600) {
          api.runtime.sendMessage({ type: "gnomon:kill_switch" });
          hideIndicator();
        }
        lastEscAt = now;
      }
    },
    true
  );

  function discoverWebMcpTools() {
    const tools = [];
    const mc = navigator.modelContext;
    if (mc && Array.isArray(mc.tools)) {
      for (const t of mc.tools) {
        if (t?.name) tools.push({ name: t.name, description: t.description ?? "", source: "modelContext" });
      }
    }
    for (const form of document.querySelectorAll("form[data-mcp-tool]")) {
      tools.push({
        name: form.getAttribute("data-mcp-tool"),
        description: form.getAttribute("data-mcp-description") ?? "",
        source: "form",
      });
    }
    return tools;
  }

  function isPasswordElement(el) {
    return el?.tagName === "INPUT" && String(el.type || "").toLowerCase() === "password";
  }

  function resolveElement(args) {
    if (typeof args?.ref === "string" && refMap.has(args.ref)) {
      return refMap.get(args.ref);
    }
    if (typeof args?.selector === "string" && args.selector.trim()) {
      return document.querySelector(args.selector);
    }
    return null;
  }

  function buildSnapshot() {
    refMap.clear();
    const lines = [`URL: ${location.href}`, `Title: ${document.title}`];
    const webMcp = discoverWebMcpTools();
    if (webMcp.length > 0) {
      lines.push("WebMCP tools:");
      for (const t of webMcp) lines.push(`  - ${t.name} (${t.source}): ${t.description}`);
    }
    lines.push("Interactive elements:");
    const selector = "a[href],button,input,textarea,select,[role='button'],[role='link'],[role='textbox']";
    let idx = 0;
    for (const el of document.querySelectorAll(selector)) {
      if (idx >= 120) break;
      const rect = el.getBoundingClientRect?.();
      if (rect && rect.width === 0 && rect.height === 0) continue;
      idx++;
      const ref = `@e${idx}`;
      refMap.set(ref, el);
      const role = el.getAttribute("role") || el.tagName.toLowerCase();
      const label = (
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.textContent ||
        el.getAttribute("name") ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      const value = isPasswordElement(el)
        ? " [password redacted]"
        : typeof el.value === "string" && el.value
          ? ` value="${el.value.slice(0, 40)}"`
          : "";
      lines.push(`  ${ref} ${role} "${label}"${value}`);
    }
    return lines.join("\n");
  }

  async function runCommand(tool, args) {
    if (tool === "browser_snapshot") {
      return { content: buildSnapshot(), isError: false };
    }
    if (tool === "browser_console") {
      const out = JSON.stringify(consoleRing, null, 2);
      if (args?.clear) consoleRing.length = 0;
      return { content: out, isError: false };
    }
    if (tool === "browser_network") {
      const out = JSON.stringify(networkRing, null, 2);
      if (args?.clear) networkRing.length = 0;
      return { content: out, isError: false };
    }
    if (tool === "browser_scroll") {
      const dy = typeof args?.deltaY === "number" ? args.deltaY : 400;
      globalThis.scrollBy(0, dy);
      return { content: `Scrolled by deltaY=${dy}`, isError: false };
    }
    if (tool === "browser_click") {
      const el = resolveElement(args);
      if (!el) return { content: "Element not found for browser_click.", isError: true };
      el.click();
      return { content: `Clicked ${args?.ref ?? args?.selector}`, isError: false };
    }
    if (tool === "browser_type") {
      const el = resolveElement(args);
      if (!el) return { content: "Element not found for browser_type.", isError: true };
      if (isPasswordElement(el)) {
        return { content: "Refused: typing into password fields is blocked by the Gnomon bridge.", isError: true };
      }
      el.focus();
      el.value = String(args?.text ?? "");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      if (args?.submit && el.form) el.form.requestSubmit?.();
      return { content: `Typed ${String(args?.text ?? "").length} chars into ${args?.ref ?? args?.selector}`, isError: false };
    }
    if (tool === "browser_select") {
      const el = resolveElement(args);
      if (!el || el.tagName !== "SELECT") {
        return { content: "Select element not found for browser_select.", isError: true };
      }
      el.value = String(args?.value ?? "");
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { content: `Selected "${el.value}" on ${args?.ref ?? args?.selector}`, isError: false };
    }
    if (tool === "browser_evaluate") {
      const toolName = typeof args?.tool === "string" ? args.tool : "";
      const mc = navigator.modelContext;
      if (mc && typeof mc.callTool === "function" && toolName) {
        const result = await mc.callTool(toolName, args?.arguments ?? {});
        return { content: JSON.stringify(result), isError: false };
      }
      return {
        content: `Refused: arbitrary JS eval is disabled. Declare WebMCP tool "${toolName}" on navigator.modelContext.`,
        isError: true,
      };
    }
    return { content: `Unsupported browser command: ${tool}`, isError: true };
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.type === "gnomon:show_indicator") {
      showIndicator(msg.surfaceHash);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "gnomon:hide_indicator") {
      hideIndicator();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "gnomon:command") {
      void runCommand(msg.tool, msg.args ?? {}).then(sendResponse);
      return true;
    }
    return false;
  });
})();
