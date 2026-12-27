import { getApi } from "./ext-api.js";

const api = getApi();
const statusCard = document.getElementById("status-card");
const attachedRoot = document.getElementById("attached-root");
const attachedHash = document.getElementById("attached-hash");
const attachedPolicy = document.getElementById("attached-policy");
const detachBtn = document.getElementById("detach-btn");
const refreshBtn = document.getElementById("refresh-btn");
const sessionList = document.getElementById("session-list");
const errorBox = document.getElementById("error-box");

function showError(msg) {
  if (!msg) {
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
    return;
  }
  errorBox.classList.remove("hidden");
  errorBox.textContent = msg;
}

function renderStatus(st) {
  if (st?.attached) {
    statusCard.classList.remove("hidden");
    attachedRoot.textContent = st.projectRoot || "";
    attachedHash.textContent = (st.surfaceHash || "").slice(0, 12);
    const origins = Array.isArray(st.policy?.allowOrigins) ? st.policy.allowOrigins.join(", ") : "(none)";
    attachedPolicy.textContent = `mode=${st.policy?.mode ?? "ephemeral"} · approval=${st.policy?.approval ?? "always"} · origins=${origins}`;
  } else {
    statusCard.classList.add("hidden");
  }
  showError(st?.lastError || null);
}

function renderSessions(sessions) {
  sessionList.textContent = "";
  if (!Array.isArray(sessions) || sessions.length === 0) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No active local sessions. Start `gnomon browser mcp` inside a project with .gnomon/.";
    sessionList.appendChild(p);
    return;
  }
  for (const s of sessions) {
    const item = document.createElement("div");
    item.className = "session-item";
    const root = document.createElement("div");
    root.className = "mono path";
    root.textContent = s.projectRoot;
    const hash = document.createElement("div");
    hash.className = "meta mono";
    hash.textContent = `surface ${(s.surfaceHash || "").slice(0, 12)}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = "Share Current Tab Group";
    btn.addEventListener("click", async () => {
      const resp = await api.runtime.sendMessage({ type: "gnomon:attach_group", sessionId: s.sessionId });
      if (!resp?.ok) showError(resp?.error ?? "Attach failed");
      setTimeout(() => void refresh(), 200);
    });
    item.appendChild(root);
    item.appendChild(hash);
    item.appendChild(btn);
    sessionList.appendChild(item);
  }
}

async function refresh() {
  try {
    const st = await api.runtime.sendMessage({ type: "gnomon:popup_state" });
    renderStatus(st);
    const resp = await api.runtime.sendMessage({ type: "gnomon:list_sessions" });
    if (resp?.error) showError(resp.error);
    renderSessions(resp?.sessions ?? []);
  } catch (err) {
    showError(err?.message ?? String(err));
  }
}

detachBtn.addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "gnomon:detach" });
  void refresh();
});

refreshBtn.addEventListener("click", () => void refresh());
void refresh();
