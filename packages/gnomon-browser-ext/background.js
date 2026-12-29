/**
 * Gnomon Browser Bridge — MV3 background service worker / module script.
 *
 * Acts purely as a stateless sensor/actuator inside an explicitly user-shared
 * Tab Group (or active tab on Firefox). Stores zero policy rules, never touches
 * unshared tabs, and immediately severs access on detach or Esc x2 kill-switch.
 */

import {
  detectBrowserName,
  getApi,
  isAllowedInjectUrl,
  isTabInSharedScope,
  NATIVE_HOST_NAME,
} from "./ext-api.js";

const api = getApi();
const STORAGE_KEY = "gnomon_bridge_state";

let port = null;
let state = {
  attached: false,
  sessionId: null,
  projectRoot: null,
  surfaceHash: null,
  policy: null,
  sharedGroupId: null,
  sharedTabIds: [],
  lastError: null,
};

async function persistState() {
  try {
    await api.storage.session?.set?.({ [STORAGE_KEY]: state });
  } catch {
    try {
      await api.storage.local.set({ [STORAGE_KEY]: state });
    } catch {
      /* ignore */
    }
  }
}

function resetState(errorMessage = null) {
  state = {
    attached: false,
    sessionId: null,
    projectRoot: null,
    surfaceHash: null,
    policy: null,
    sharedGroupId: null,
    sharedTabIds: [],
    lastError: errorMessage,
  };
  void persistState();
}

function ensurePort() {
  if (port) return port;
  const next = api.runtime.connectNative(NATIVE_HOST_NAME);
  port = next;
  next.onMessage.addListener((msg) => {
    void handleNativeMessage(msg);
  });
  next.onDisconnect.addListener(() => {
    const err = api.runtime.lastError?.message ?? "Native messaging host disconnected";
    port = null;
    resetState(err);
  });
  return next;
}

function postNative(msg) {
  try {
    ensurePort().postMessage(msg);
  } catch (err) {
    resetState(err?.message ?? String(err));
  }
}

async function resolveTargetTab(requestedTabId) {
  const tabs = await api.tabs.query({});
  const scoped = tabs.filter((t) => isTabInSharedScope(t, state));
  if (scoped.length === 0) return null;
  if (typeof requestedTabId === "number") {
    const found = scoped.find((t) => t.id === requestedTabId);
    if (!found) return null;
    return found;
  }
  return scoped.find((t) => t.active) ?? scoped[0];
}

async function ensureContentInjected(tabId) {
  await api.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  try {
    await api.tabs.sendMessage(tabId, {
      type: "gnomon:show_indicator",
      surfaceHash: state.surfaceHash,
    });
  } catch {
    /* tab may still be loading */
  }
}

async function sendTabCommand(tabId, payload) {
  await ensureContentInjected(tabId);
  return api.tabs.sendMessage(tabId, payload);
}

async function executeBrowserCommand(tool, args) {
  if (!state.attached) {
    return { content: "No shared Tab Group is attached.", isError: true };
  }

  if (tool === "browser_navigate") {
    const url = typeof args?.url === "string" ? args.url : "";
    if (!isAllowedInjectUrl(url)) {
      return { content: `Refused non-http(s) URL: ${url}`, isError: true };
    }
    let tab = null;
    if (args?.newTab) {
      tab = await api.tabs.create({ url, active: true });
      state.sharedTabIds = [...new Set([...state.sharedTabIds, tab.id])];
      if (typeof state.sharedGroupId === "number" && api.tabs.group) {
        try {
          await api.tabs.group({ groupId: state.sharedGroupId, tabIds: [tab.id] });
        } catch {
          /* group may no longer exist */
        }
      }
      await persistState();
    } else {
      tab = await resolveTargetTab(args?.tabId);
      if (!tab) return { content: "No tab available inside shared Tab Group.", isError: true };
      await api.tabs.update(tab.id, { url });
    }
    return { content: `Navigated shared tab ${tab.id} to ${url}`, isError: false };
  }

  const tab = await resolveTargetTab(args?.tabId);
  if (!tab) {
    return { content: "Target tab is outside the user-shared Tab Group.", isError: true };
  }
  if (!isAllowedInjectUrl(tab.url)) {
    return { content: `Tab URL is not governable (http/https only): ${tab.url ?? "unknown"}`, isError: true };
  }

  if (tool === "browser_screenshot") {
    const dataUrl = await api.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const comma = dataUrl.indexOf(",");
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    return {
      content: `Captured PNG screenshot of ${tab.url}`,
      images: [{ mimeType: "image/png", data: b64 }],
      isError: false,
    };
  }

  const resp = await sendTabCommand(tab.id, {
    type: "gnomon:command",
    tool,
    args: args ?? {},
    surfaceHash: state.surfaceHash,
  });
  return {
    content: typeof resp?.content === "string" ? resp.content : JSON.stringify(resp ?? {}),
    isError: Boolean(resp?.isError),
  };
}

let pendingSessionsResolvers = [];

async function handleNativeMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "sessions") {
    const list = Array.isArray(msg.sessions) ? msg.sessions : [];
    const resolvers = pendingSessionsResolvers.splice(0);
    for (const r of resolvers) r(list);
    return;
  }
  if (msg.type === "attached") {
    state.attached = true;
    state.sessionId = msg.sessionId;
    state.projectRoot = msg.projectRoot;
    state.surfaceHash = msg.surfaceHash;
    state.policy = msg.policy ?? null;
    state.lastError = null;
    await persistState();
    for (const tabId of state.sharedTabIds) {
      try {
        await ensureContentInjected(tabId);
      } catch {
        /* ignore non-injectable tabs */
      }
    }
    return;
  }
  if (msg.type === "detached") {
    for (const tabId of state.sharedTabIds) {
      try {
        await api.tabs.sendMessage(tabId, { type: "gnomon:hide_indicator" });
      } catch {
        /* ignore */
      }
    }
    resetState(null);
    return;
  }
  if (msg.type === "command") {
    let result;
    try {
      result = await executeBrowserCommand(msg.tool, msg.args ?? {});
    } catch (err) {
      result = { content: err?.message ?? String(err), isError: true };
    }
    postNative({
      type: "tool_result",
      sessionId: msg.sessionId,
      callId: msg.callId,
      content: result.content,
      ...(Array.isArray(result.images) ? { images: result.images } : {}),
      isError: Boolean(result.isError),
    });
    return;
  }
  if (msg.type === "error") {
    state.lastError = msg.error ?? "bridge error";
    await persistState();
  }
}

async function listSessionsViaNative() {
  return new Promise((resolveList) => {
    const timer = setTimeout(() => {
      pendingSessionsResolvers = pendingSessionsResolvers.filter((r) => r !== resolveList);
      resolveList([]);
    }, 3000);
    const wrapped = (list) => {
      clearTimeout(timer);
      resolveList(list);
    };
    pendingSessionsResolvers.push(wrapped);
    postNative({ type: "list_sessions" });
  });
}

async function detachCurrentSession() {
  const sid = state.sessionId;
  for (const tabId of state.sharedTabIds) {
    try {
      await api.tabs.sendMessage(tabId, { type: "gnomon:hide_indicator" });
    } catch {
      /* ignore */
    }
  }
  if (sid) {
    postNative({ type: "detach", sessionId: sid });
  }
  resetState(null);
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "gnomon:popup_state") {
    sendResponse(state);
    return false;
  }

  if (msg.type === "gnomon:list_sessions") {
    void listSessionsViaNative().then((sessions) => sendResponse({ sessions, error: state.lastError }));
    return true;
  }

  if (msg.type === "gnomon:attach_group") {
    void (async () => {
      try {
        const [active] = await api.tabs.query({ active: true, currentWindow: true });
        if (!active) {
          sendResponse({ ok: false, error: "No active tab found." });
          return;
        }
        let sharedGroupId = null;
        let sharedTabIds = [active.id];
        if (typeof active.groupId === "number" && active.groupId >= 0) {
          sharedGroupId = active.groupId;
          const groupTabs = await api.tabs.query({ groupId: active.groupId });
          sharedTabIds = groupTabs.map((t) => t.id);
        } else if (api.tabs.group && api.tabGroups?.update) {
          try {
            sharedGroupId = await api.tabs.group({ tabIds: [active.id] });
            await api.tabGroups.update(sharedGroupId, { title: "Gnomon", color: "cyan" });
            sharedTabIds = [active.id];
          } catch {
            sharedGroupId = null;
          }
        }
        state.sharedGroupId = sharedGroupId;
        state.sharedTabIds = sharedTabIds;
        await persistState();
        postNative({
          type: "attach",
          sessionId: msg.sessionId,
          browser: detectBrowserName(),
          sharedGroupId,
          tabs: sharedTabIds.map((id) => ({ id })),
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message ?? String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "gnomon:detach" || msg.type === "gnomon:kill_switch") {
    if (msg.type === "gnomon:kill_switch" && sender?.tab && !isTabInSharedScope(sender.tab, state)) {
      return false;
    }
    void detachCurrentSession().then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
