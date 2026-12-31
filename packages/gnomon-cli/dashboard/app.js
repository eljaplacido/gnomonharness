// gnomon dashboard — the page. No framework, no build step, no network but
// this server. Every node is built with createElement and textContent: record
// text is untrusted (a model wrote some of it), so nothing is ever parsed as
// HTML. Styles are set through the CSSOM, which the page's CSP allows; it
// forbids inline style attributes and inline script.
//
// Every button names the gnomon command it maps to, and the server runs that
// command from its own action table; the page never sends an argv. A button
// that writes, downloads or may spend asks first: the server says what it will
// do, and only the Confirm in that dialog sends the one-use nonce that runs
// it. A key is typed into that dialog and goes to `gnomon key set` on stdin;
// the page keeps no copy.

const TOKEN_KEY = "gnomon.dashboard.token";
const S = {
  token: null,
  meta: null,
  overview: null,
  pid: null,
  screen: "projects",
  trail: null,
  data: {},
  bar: null,
  sel: null,
  open: {},
  verify: {},
  setup: null,
  checks: {},
  checkRev: {},
  posture: {},
  auditRun: {},
  queuedFindings: {},
  copiedCmd: "",
  tables: {},
  loading: false,
  live: { attached: false, status: null, events: [], connected: false, draft: "", sending: false, error: "", abortCtrl: null },
};

// ── DOM helpers ─────────────────────────────────────────────────────────────
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}
const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}
function setAttrs(el, attrs) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "text") el.textContent = String(v);
    else if (k === "style") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "href") el.setAttribute("href", String(v).startsWith("#") ? String(v) : "#/projects");
    else el.setAttribute(k, v === true ? "" : String(v));
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
const icon = (paths, size = 20) =>
  s("svg", { "aria-hidden": "true", width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" },
    paths.map((d) => s("path", { d })));
const ICONS = {
  live: ["M4 7l5 5-5 5M12 17h8"],
  projects: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M13 13h7v7h-7z"],
  network: ["M12 5a2 2 0 1 0 0 .01", "M5 18a2 2 0 1 0 0 .01", "M19 18a2 2 0 1 0 0 .01", "M12 7v5M12 12l-6 4.5M12 12l6 4.5"],
  setup: ["M4 7h9M17 7h3M4 17h3M11 17h9", "M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
  session: ["M3 8h6M12 8h9M3 16h10M16 16h5", "M9 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0", "M13 16a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0"],
  governance: ["M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"],
  contracts: ["M4 7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z", "M8.5 12.5l2.5 2.5 5-6"],
  measurements: ["M5 20v-8M10 20V6M15 20v-9M20 20V9M3 20h18"],
  lock: ["M5 11h14v10H5z", "M8 11V8a4 4 0 0 1 8 0v3"],
  prompt: ["M4 7l5 5-5 5M12 17h8"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  cross: ["M6 6l12 12M18 6L6 18"],
  arrow: ["M5 12h14M13 6l6 6-6 6"],
};
const mark = (ok) => s("svg", { "aria-hidden": "true", width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", style: { stroke: ok ? "var(--allowed)" : "var(--refused)" }, "stroke-width": "2.6", "stroke-linecap": "round", "stroke-linejoin": "round" }, s("path", { d: ok ? ICONS.check[0] : ICONS.cross[0] }));

// ── formatting ──────────────────────────────────────────────────────────────
const fmtN = (n) => (n === null || n === undefined ? "–" : Number(n).toLocaleString("en-US"));
function compact(n) {
  if (n === null || n === undefined) return "–";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K";
  return fmtN(n);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function when(ts) {
  if (!ts) return "–";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear() === new Date().getFullYear() ? "" : d.getFullYear() + " "}· ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const secs = (x) => (x === null || x === undefined ? "–" : x >= 100 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);
const ms = (x) => (x === null || x === undefined ? "–" : secs(x / 1000));
const short = (hash) => (hash ? String(hash).slice(0, 12) : "–");
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const plural = (n, w, ws) => `${fmtN(n)} ${n === 1 ? w : ws || w + "s"}`;
const BUCKETS = ["result", "refusal", "apparatus_failure"];
const BUCKET_LABEL = { result: "result", refusal: "refusal", apparatus_failure: "apparatus failure" };

// ── server ──────────────────────────────────────────────────────────────────
async function api(path, init = {}) {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${S.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
    credentials: "omit",
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status === 401) {
    S.token = null;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage off */ }
    renderGate("This tab is not signed in. Use the link the terminal printed; press Enter there for a new one.");
    throw new Error("unauthorized");
  }
  if (!res.ok) throw new Error((body && body.error) || `HTTP ${res.status}`);
  return body;
}
const P = () => S.meta?.projects.find((p) => p.id === S.pid);
const projectApi = (what, q = "") => api(`/api/p/${S.pid}/${what}${q}`);

async function signIn() {
  const m = /^#k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (m) {
    // The fragment never reached any server. Trade it once for a token, then
    // take it out of the address bar and the history.
    history.replaceState(null, "", "/#/projects");
    try {
      const res = await fetch("/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bootstrap: m[1] }), credentials: "omit" });
      const body = await res.json();
      if (!res.ok) return renderGate(body.error || "Sign-in failed.");
      S.token = body.token;
      try { sessionStorage.setItem(TOKEN_KEY, S.token); } catch { /* storage off: this tab only */ }
    } catch (e) {
      return renderGate(`Sign-in failed: ${e.message}`);
    }
  } else {
    try { S.token = sessionStorage.getItem(TOKEN_KEY); } catch { S.token = null; }
  }
  if (!S.token) return renderGate("Open the link `gnomon dashboard` printed in your terminal. It signs this tab in once; press Enter in the terminal for a new link.");
  try {
    S.meta = await api("/api/meta");
  } catch {
    return;
  }
  const here = S.meta.projects.find((p) => p.source === "here" && p.hasSurface) || S.meta.projects.find((p) => p.hasSurface) || S.meta.projects[0];
  S.pid = here ? here.id : null;
  // When opened via `/remote-control`, land straight on the Live Terminal view.
  if (S.meta.live && /^(#\/projects\/?)?$/.test(location.hash)) {
    history.replaceState(null, "", "/#/live");
  } else if (!S.meta.projects.some((p) => p.hasSurface) && /^(#\/projects\/?)?$/.test(location.hash)) {
    // First run: nothing governed yet, so the first screen is the quick start, not an empty Projects list.
    history.replaceState(null, "", `/#/setup/${S.pid || "-"}`);
  }
  window.addEventListener("hashchange", route);
  route();
}

function renderGate(text) {
  const root = document.getElementById("app");
  root.replaceChildren(
    h("div", { class: "gate" },
      h("span", { class: "brand" }, sundial(), h("span", { class: "wordmark", text: "GNOMON" })),
      h("h1", { text: "Sign in from the terminal" }),
      h("p", { class: "lede", text }),
      h("p", { class: "muted small", text: "The dashboard serves this machine only (127.0.0.1) and reads what gnomon already records. Anything it changes runs as a gnomon command, after you confirm it." })));
}

// ── routing ─────────────────────────────────────────────────────────────────
const SCREENS = [
  ["live", "Terminal"],
  ["projects", "Projects"],
  ["network", "Network"],
  ["setup", "Setup"],
  ["session", "Session"],
  ["governance", "Governance"],
  ["contracts", "Contracts"],
  ["measurements", "Measurements"],
];
/**
 * Screens and overlays added by the dashboard's other modules (lens.js,
 * inbox.js, chat.js, palette.js). A module calls registerScreen() when it is
 * evaluated, which is before sign-in finishes, so its screen is routable on the
 * first render. fetch(ctx) answers the screen's data; render(data, ctx) answers
 * its nodes. afterRender hooks get the root after every render (drawers, the
 * palette); they must not fetch.
 */
const EXT = new Map();
const AFTER_RENDER = [];
export function registerScreen(key, label, iconPath, { fetch, render }) {
  if (EXT.has(key) || SCREENS.some(([k]) => k === key)) throw new Error(`screen ${key} registered twice`);
  SCREENS.push([key, label]);
  if (iconPath) ICONS[key] = iconPath;
  EXT.set(key, { fetch, render });
}
export function onAfterRender(fn) {
  AFTER_RENDER.push(fn);
}
function go(screen, pid = S.pid, trail = null) {
  // "-" holds the project's place when a sub-state follows and no project is chosen.
  location.hash = `#/${screen}${pid ? "/" + pid : trail ? "/-" : ""}${trail ? "/" + encodeURIComponent(trail) : ""}`;
}
async function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const defaultScreen = S.meta?.live ? "live" : "projects";
  const screen = SCREENS.some(([k]) => k === parts[0]) ? parts[0] : defaultScreen;
  if (parts[1] && S.meta.projects.some((p) => p.id === parts[1])) S.pid = parts[1];
  const trail = parts[2] ? decodeURIComponent(parts[2]) : null;
  if (screen !== S.screen || trail !== S.trail) S.sel = null;
  if (S.screen === "live" && screen !== "live") stopLiveStream();
  S.screen = screen;
  S.trail = trail;
  if (screen === "setup") syncSetupFromHash();
  await load();
}

/** Setup's sub-state (quick start, a wizard step, the init form) is in the hash, not in the data it fetches. */
const dataKey = () => `${S.screen}:${S.pid}:${S.screen === "setup" ? "" : S.trail || ""}`;
function syncSetupFromHash() {
  const u = setupState();
  const m = /^step-([1-7])$/.exec(S.trail || "");
  if (m) {
    u.full = true;
    u.step = Number(m[1]);
  } else if (S.trail === null || S.trail === "quick" || S.trail === "init") {
    u.full = false;
  }
}
async function load(force = false) {
  const key = dataKey();
  if (force) S.data = {};
  render();
  if (S.data[key] !== undefined) return;
  S.data[key] = null;
  try {
    S.data[key] = await fetchScreen();
  } catch (e) {
    if (e.message === "unauthorized") return;
    S.data[key] = { error: e.message };
  }
  render();
}
async function fetchScreen() {
  const p = P();
  switch (S.screen) {
    case "live": {
      const snap = await api("/api/live");
      S.live.attached = Boolean(snap.attached);
      S.live.status = snap.status || null;
      S.live.events = Array.isArray(snap.events) ? snap.events : [];
      S.live.error = snap.error || "";
      if (S.live.attached) startLiveStream();
      else stopLiveStream();
      return snap;
    }
    case "projects":
      return api("/api/projects");
    case "network":
      return api("/api/network");
    case "setup": {
      const sp = new URLSearchParams();
      if (S.pid) sp.set("project", S.pid);
      if (S.setup && S.setup.disc && S.setup.disc.scanDir) sp.set("scan_dir", S.setup.disc.scanDir);
      const qstr = sp.toString();
      return api(`/api/setup${qstr ? "?" + qstr : ""}`);
    }
    case "session": {
      if (!p?.hasSurface) return { none: true };
      const list = await projectApi("sessions");
      // Default: the newest working session that did something.
      const busy = (t) => ["prompt", "task", "acp"].includes(t.mode) && t.turns + t.tool_calls > 0;
      const pick = S.trail || (list.trails.find(busy) || list.trails[0])?.name;
      const detail = pick ? await projectApi("trail", `?name=${encodeURIComponent(pick)}`) : null;
      return { list, detail };
    }
    case "governance":
      return p?.hasSurface ? projectApi("governance") : { none: true };
    case "contracts":
      return p ? projectApi("contracts") : { none: true };
    case "measurements":
      return p?.hasSurface ? projectApi("measurements") : { none: true };
  }
  if (EXT.has(S.screen)) return EXT.get(S.screen).fetch(ctx());
  return null;
}
const current = () => S.data[dataKey()];

// ── actions: the "Runs as" bar ──────────────────────────────────────────────
// The argv a button runs, as the server's own table has it. `<dir>` is the
// project's root, `<choices>` the setup flags; the server fills both again
// from its own list when it runs, so this text is for reading, not sending.
function fillArgv(name, params = {}, pid = S.pid) {
  const a = S.meta.actions.find((x) => x.name === name);
  const p = S.meta.projects.find((x) => x.id === pid);
  if (name === "init" && params.external === true) {
    return ["init", "--external", "--preset", "adaptive", "--dir", params.dir || (p ? p.root : "<dir>")];
  }
  const c = params.choices || {};
  const flags = [
    ["--model", c.model], ["--cloud-endpoint", c.cloud_endpoint], ["--cloud-model", c.cloud_model],
    ["--cloud-key-env", c.cloud_key_env], ["--mode", c.mode], ["--hybrid-control", c.hybrid_control],
  ].filter(([, v]) => v).flat();
  return a.argv.flatMap((x) => {
    if (x === "<dir>") return [params.dir || (p ? p.root : x)];
    if (x === "<choices>") return flags;
    if (x.startsWith("<")) return [params[x.slice(1, -1)] || x];
    return [x];
  });
}
function commandFor(name, params = {}, pid = S.pid) {
  return "gnomon " + fillArgv(name, params, pid).map((a) => (/^[A-Za-z0-9_./\\:@~^{}+=<>-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");
}
const actionOf = (name) => S.meta.actions.find((x) => x.name === name);
function actionButton(name, label, opts = {}) {
  const a = actionOf(name);
  const planned = !a || a.state !== "enabled";
  const params = opts.params || opts.fill || {};
  const text = opts.command || commandFor(name, params, opts.pid);
  return h("button", {
    type: "button",
    class: `btn${opts.primary ? " primary" : ""}${opts.big ? " big" : ""}`,
    disabled: opts.disabled ? true : null,
    title: planned ? `next PR · ${text}` : a.confirm === "required" ? `asks you first · ${text}` : text,
    "aria-describedby": planned ? "runbar-note" : null,
    onClick: () => (planned ? stage({ text, planned: true }) : opts.run ? opts.run(text) : perform(name, params, { pid: opts.pid })),
  }, label, planned ? h("span", { class: "sr-only", text: " (next PR)" }) : null);
}
function plainCommand(label, text, note) {
  return h("button", { type: "button", class: "btn", title: `next PR · ${text}`, onClick: () => stage({ text, planned: true, note }) }, label);
}
function stage(bar) {
  S.bar = bar;
  renderBar();
  // The shell (palette.js) may turn a finished job into an opt-in toast. It never moves focus.
  if (bar && (bar.done || bar.error)) {
    try { window.dispatchEvent(new CustomEvent("gnomon:job", { detail: { name: bar.name || null, text: bar.text, ok: Boolean(bar.done) && !(bar.done.exit > 0), note: bar.error || (bar.done ? doneNote(bar.done) : "") } })); } catch { /* no events */ }
  }
}

/**
 * The server says what a confirmed action will do; this shows it and waits for
 * the person. A key, when the action takes one, is typed here and handed back
 * once: it is never kept in the page's state.
 */
function confirmDialog({ title, command, effect, details, confirmLabel, secretLabel }) {
  return new Promise((done) => {
    // Focus goes back to whatever opened the dialog, on Confirm, Cancel and
    // Esc alike, so a keyboard user lands where they were.
    const opener = document.activeElement;
    const pw = secretLabel ? h("input", { type: "password", class: "field", autocomplete: "off", spellcheck: "false", "aria-label": secretLabel }) : null;
    const msg = h("p", { class: "bad small", role: "alert" });
    let dlg = null;
    const finish = (yes) => {
      let value;
      if (yes && pw) {
        value = pw.value.trim();
        if (!value) {
          msg.textContent = "Paste the key first.";
          pw.focus();
          return;
        }
      }
      if (pw) pw.value = "";
      dlg.close();
      dlg.remove();
      if (opener && opener.isConnected && typeof opener.focus === "function") opener.focus();
      done(yes ? { value } : null);
    };
    dlg = h("dialog", { class: "confirm", "aria-labelledby": "dlg-h" },
      h("h2", { id: "dlg-h", text: title }),
      h("ul", { class: "effect" }, effect.map((e) => h("li", { text: e }))),
      details || null,
      pw ? h("label", { class: "picker" }, secretLabel, pw) : null,
      msg,
      h("p", { class: "muted small" }, "Runs as ", h("code", { text: command })),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn primary", text: confirmLabel || "Confirm", onClick: () => finish(true) }),
        h("button", { type: "button", class: "btn", text: "Cancel", onClick: () => finish(false) })));
    // Esc fires `cancel`: the same as the Cancel button, nothing runs.
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });
    document.body.append(dlg);
    dlg.showModal();
    (pw || dlg.querySelector(".btn.primary")).focus();
  });
}

/** POST an action; answers {status, body} without throwing on 4xx, which carry the reason. */
async function call(name, body) {
  const res = await fetch(`/api/actions/${name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    credentials: "omit",
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.status === 401) {
    S.token = null;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage off */ }
    renderGate("This tab is not signed in. Use the link the terminal printed; press Enter there for a new one.");
    throw new Error("unauthorized");
  }
  return { status: res.status, body: json };
}

const CONFIRM_TITLE = {
  "setup.pull": "Download this model?",
  "key.set": "Store this key?",
  "setup.apply": "Write this change to .gnomon/?",
  "trust.grant": "Trust this surface on this machine?",
  "trust.revoke": "Revoke trust for this project?",
  "endpoint.test": "Send one token through this endpoint?",
  init: "Create .gnomon/ here?",
  "guard.install": "Install the guard hook?",
  "proposal.accept": "Write this change to .gnomon/?",
  "proposal.reject": "Reject this proposal?",
};

/**
 * Run one action from the server's table. One that asks first gets a 428 with
 * what it will do, shown in a dialog; only the person's Confirm sends the
 * one-use nonce that runs it. Answers the server's body, or null.
 */
async function perform(name, params = {}, o = {}) {
  const pid = o.noProject ? null : o.pid || S.pid;
  const body = { ...(pid ? { project: pid } : {}), ...params };
  let text = commandFor(name, params, pid);
  stage({ text, running: true, name });
  let r;
  try {
    r = await call(name, body);
    if (r.status === 428) {
      const c = r.body.confirm;
      text = c.command;
      stage({ text, confirming: true, name });
      const answer = await confirmDialog({
        title: o.title || CONFIRM_TITLE[name] || "Run this?",
        command: c.command,
        effect: c.effect,
        details: o.details ? o.details(r.body) : null,
        confirmLabel: o.confirmLabel,
        secretLabel: o.secretLabel,
      });
      if (!answer) {
        stage({ text, cancelled: true, name });
        return null;
      }
      stage({ text, running: true, name });
      r = await call(name, { ...body, confirm: c.nonce, ...(answer.value !== undefined ? { value: answer.value } : {}) });
    }
  } catch (e) {
    if (e.message !== "unauthorized") stage({ text, error: e.message, name });
    return null;
  }
  if (r.status >= 400) {
    stage({ text, error: (r.body && r.body.error) || `HTTP ${r.status}`, name });
    return { failed: true, status: r.status, ...(r.body || {}) };
  }
  stage({ text: r.body.command || text, done: r.body, name });
  return r.body;
}

function verifyNow(trail, pid = S.pid) {
  const p = S.meta.projects.find((x) => x.id === pid);
  if (!p?.hasSurface) return;
  perform("audit.verify", trail ? { trail } : {}, { pid }).then((r) => {
    if (r && !r.failed) {
      S.verify[`${pid}:${trail || "*"}`] = r;
      render();
    }
  });
}
function verifySummary(r) {
  if (!r) return "";
  const n = r.trails.length;
  if (!n) return "Nothing to verify: no trail in " + r.dir + ". Exit 1, which is no evidence, not no problem.";
  const broken = r.trails.filter((t) => !t.ok).length;
  const unsealed = r.trails.filter((t) => !t.sealed).length;
  return `exit ${r.exit} · ${n - broken} of ${plural(n, "trail")} intact${broken ? `, ${broken} BROKEN` : ""}${unsealed ? ` · ${unsealed} not sealed` : ""}`;
}
const CHECK_VERDICT = { 0: "held", 2: "a check failed", 10: "no verdict" };
function doneNote(d) {
  const exit = `exit ${d.exit}${d.timed_out ? " (stopped: it ran past its time limit)" : ""}`;
  switch (d.action) {
    case "audit.verify": return `Ran in-process with the function \`gnomon audit verify\` uses: ${verifySummary(d)}.`;
    case "doctor.scan": return d.available ? exit : "This build has no `gnomon doctor`.";
    case "check.run": return `${exit}: ${CHECK_VERDICT[d.exit] || "see the output"}. Recorded as a \`check\` record, as the command records it.`;
    case "trust.grant": return `${exit}${d.trusted === true ? ": trusted, as recorded in the trust store" : d.trusted === false ? ": the trust store does not show this surface trusted" : ""}.`;
    case "trust.revoke": return `${exit}.`;
    case "key.set": return d.exit === 0 ? `${exit}: stored. The page kept no copy.` : `${exit}: not stored.`;
    case "endpoint.test": return `${exit}: ${d.exit === 0 ? "it answered" : d.exit === 10 ? "not tested" : "it did not answer"}.`;
    case "init": return d.exit === 0 ? `${exit}: .gnomon/ created. The project is on the list.` : `${exit}: nothing was created.`;
    case "guard.install": return d.exit === 0 ? `${exit}: the hook was written. Commit it, or run \`gnomon guard install ${d.command.split(" ")[3] || "<harness>"} --write --local\` in a terminal to keep it out of git.` : `${exit}: the hook was not written.`;
    case "security.test": return d.json && typeof d.json.passed === "number" ? `${exit}: ${d.json.passed}/${d.json.total} security checks passed.` : exit;
    case "chaos.run": return d.json && typeof d.json.faults_announced === "number" ? `${exit}: ${d.json.faults_announced}/${d.json.faults} faults announced, ${d.json.silent_failures ?? 0} silent failures.` : exit;
    case "compliance.run": return `${exit}: compliance report ready.`;
    case "dataflow.run": return `${exit}: dataflow report ready.`;
    case "proposal.accept": return d.exit === 0 ? `${exit}: written. The surface hash changed; it applies from the next session. Decided in-process by the function \`gnomon proposals accept\` uses.` : `${exit}: nothing was written.`;
    case "proposal.reject": return d.exit === 0 ? `${exit}: rejected; .gnomon/ is untouched.` : `${exit}: not rejected.`;
    case "setup.pull": return d.job ? "Downloading: progress is on the Setup screen." : exit;
    default: return d.json && d.json.why ? `${exit}: ${d.json.why}` : exit;
  }
}
function renderBar() {
  const bar = document.getElementById("runbar");
  if (!bar) return;
  const b = S.bar;
  const kids = [h("span", { class: "label" }, icon(ICONS.prompt, 18), "Runs as")];
  if (!b) {
    kids.push(h("span", { class: "say", text: "Every button here is a gnomon command. One that writes, downloads or spends asks you first." }));
  } else {
    kids.push(h("code", { text: b.text }));
    const row = h("div", { class: "row" });
    if (b.planned) {
      row.append(h("button", { type: "button", class: "btn", disabled: true, title: "next PR", text: "Run" }));
    }
    if (navigator.clipboard) row.append(h("button", { type: "button", class: "btn", text: "Copy", onClick: () => navigator.clipboard.writeText(b.text).catch(() => {}) }));
    row.append(h("button", { type: "button", class: "btn", text: "Dismiss", onClick: () => stage(null) }));
    kids.push(row);
    let note = "";
    if (b.planned) note = b.note || "Planned: the dashboard runs this in a later PR; run it in a terminal.";
    else if (b.manual) note = b.note || "Run this in a terminal: the dashboard does not open one.";
    else if (b.running) note = "Running…";
    else if (b.confirming) note = "Waiting for your confirmation. Nothing has run.";
    else if (b.cancelled) note = "Cancelled: nothing ran.";
    else if (b.error) note = `Not run, or failed: ${b.error}`;
    else if (b.done) note = doneNote(b.done);
    kids.push(h("span", { class: "note", id: "runbar-note", text: note }));
  }
  bar.replaceChildren(...kids);
}
const sleep = (n) => new Promise((r) => setTimeout(r, n));

// ── shell ───────────────────────────────────────────────────────────────────
function sundial() {
  return s("svg", { "aria-hidden": "true", width: 32, height: 32, viewBox: "0 0 32 32", fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" },
    s("circle", { cx: 16, cy: 16, r: 13, style: { stroke: "var(--ink)" }, "stroke-width": 1.5 }),
    s("path", { d: "M16 4.5v2.5M16 25v2.5M4.5 16H7M25 16h2.5M7.9 7.9l1.8 1.8M22.3 22.3l1.8 1.8M7.9 24.1l1.8-1.8M22.3 9.7l1.8-1.8", style: { stroke: "var(--muted)" }, "stroke-width": 1.2 }),
    s("path", { d: "M16 16L16 8.5L21 16Z", style: { fill: "var(--clay)", stroke: "var(--clay)" }, "stroke-width": 1 }),
    s("path", { d: "M16 16L23.5 20.5", style: { stroke: "var(--ink)" }, "stroke-width": 1.5 }));
}
function render() {
  const root = document.getElementById("app");
  const projects = S.meta.projects;
  const nav = h("nav", { class: "side", "aria-label": "Dashboard sections" },
    h("a", { class: "brand", href: `#/projects/${S.pid || ""}` }, sundial(), h("span", { class: "wordmark", text: "GNOMON" })),
    h("ul", { class: "navlist" },
      SCREENS.map(([k, label]) => h("li", null,
        h("a", { class: "navlink", href: `#/${k}${S.pid ? "/" + S.pid : ""}`, "aria-current": S.screen === k ? "page" : null }, icon(ICONS[k]), label)))),
    projects.length > 1
      ? h("label", { class: "picker" }, "Project",
        h("select", { onChange: (e) => go(S.screen === "session" ? "session" : S.screen, e.target.value) },
          projects.map((p) => h("option", { value: p.id, selected: p.id === S.pid, text: `${p.name}${p.source === "here" ? " (here)" : ""}` }))))
      : null,
    h("div", { class: "machine" },
      h("strong", null, icon(ICONS.lock, 16), "This machine only"),
      h("span", { class: "mono", text: location.host }),
      h("span", { text: S.meta.harness }),
      h("span", { text: "Changes run as gnomon commands, after you confirm them." })));
  const main = h("main", { class: "main", id: "main" },
    h("div", { class: "runbar", id: "runbar", role: "status", "aria-live": "polite" }),
    h("div", { class: "wrap" }, screen()));
  root.replaceChildren(nav, main);
  renderBar();
  for (const fn of AFTER_RENDER) {
    try { fn(root, ctx()); } catch (e) { console.error("afterRender", e); }
  }
}
function screen() {
  const d = current();
  if (d === null || d === undefined) return [h("p", { class: "muted", role: "status", text: "Reading records…" })];
  if (d.error) return [h("p", { class: "problem", role: "alert", text: d.error })];
  if (d.none) return [header("No project", "Nothing to show here yet", "No project with a .gnomon/ is selected. Run `gnomon init` in a project, then `gnomon dashboard` there.")];
  switch (S.screen) {
    case "live": return liveScreen(d);
    case "projects": return projectsScreen(d);
    case "network": return networkScreen(d);
    case "setup": return setupScreen(d);
    case "session": return sessionScreen(d);
    case "governance": return governanceScreen(d);
    case "contracts": return contractsScreen(d);
    case "measurements": return measurementsScreen(d);
  }
  if (EXT.has(S.screen)) return EXT.get(S.screen).render(d, ctx());
  return [];
}
function header(kicker, title, lede, ...buttons) {
  return h("header", { class: "head" },
    h("div", null, h("p", { class: "kicker", text: kicker }), h("h1", { text: title }), lede ? h("p", { class: "lede", text: lede }) : null),
    buttons.length ? h("div", { class: "row" }, buttons) : null);
}
const tile = (k, v, sub) => h("div", { class: "tile" }, h("span", { class: "k", text: k }), h("span", { class: "v" }, v), sub ? (sub instanceof Node ? sub : h("div", { class: "k", text: sub })) : null);
function split(local, cloud, unknown = 0) {
  const total = local + cloud + unknown;
  if (!total) return h("div", { class: "split none", "aria-hidden": "true" });
  const seg = (cls, n) => (n > 0 ? h("span", { class: cls, style: { flex: `${n} 1 0px` } }) : null);
  return h("div", { class: "split", "aria-hidden": "true" }, seg("local", local), seg("cloud", cloud), seg("unknown", unknown));
}
const facts = (rows) => h("dl", { class: "facts" }, rows.filter(Boolean).map(([k, v]) => h("div", null, h("dt", { text: k }), h("dd", null, v))));

// ── -1. Live Terminal (true /remote-control stream + interactive steering) ──
function stopLiveStream() {
  if (S.live.abortCtrl) {
    try { S.live.abortCtrl.abort(); } catch {}
    S.live.abortCtrl = null;
  }
  S.live.connected = false;
}

function startLiveStream() {
  if (S.live.abortCtrl || !S.token) return;
  const ctrl = new AbortController();
  S.live.abortCtrl = ctrl;
  (async () => {
    try {
      const res = await fetch("/api/live/stream", {
        headers: { Authorization: `Bearer ${S.token}`, Accept: "text/event-stream" },
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        S.live.connected = false;
        S.live.abortCtrl = null;
        return;
      }
      S.live.connected = true;
      if (S.screen === "live") render();
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let evName = "message";
          let dataLine = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) evName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += (dataLine ? "\n" : "") + line.slice(5).trim();
          }
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine);
            if (evName === "snapshot") {
              S.live.attached = true;
              S.live.status = payload.status || null;
              S.live.events = Array.isArray(payload.events) ? payload.events : [];
            } else if (evName === "status") {
              S.live.status = payload;
            } else if (evName === "live") {
              if (!S.live.events.some((e) => e.seq === payload.seq)) {
                S.live.events.push(payload);
                if (S.live.events.length > 500) S.live.events.shift();
              }
            }
            if (S.screen === "live") {
              const active = document.activeElement;
              const keepFocus = active && active.id === "live-prompt-input";
              const pos = keepFocus ? active.selectionStart : null;
              render();
              const feed = document.getElementById("live-feed");
              if (feed) feed.scrollTop = feed.scrollHeight;
              if (keepFocus) {
                const inp = document.getElementById("live-prompt-input");
                if (inp) {
                  inp.focus();
                  if (typeof pos === "number") inp.setSelectionRange(pos, pos);
                }
              }
            }
          } catch {}
        }
      }
    } catch {
      // stream closed or aborted
    } finally {
      if (S.live.abortCtrl === ctrl) {
        S.live.abortCtrl = null;
        S.live.connected = false;
        if (S.screen === "live" && S.live.attached) {
          setTimeout(() => { if (S.screen === "live" && S.live.attached) startLiveStream(); }, 2000);
        }
      }
    }
  })();
}

async function sendLivePrompt(text) {
  const clean = (text || "").trim();
  if (!clean || S.live.sending) return;
  S.live.sending = true;
  S.live.error = "";
  render();
  try {
    const res = await fetch("/api/live/prompt", {
      method: "POST",
      headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) S.live.error = j.error || `HTTP ${res.status}`;
    else S.live.draft = "";
  } catch (err) {
    S.live.error = err.message || "failed to send prompt";
  } finally {
    S.live.sending = false;
    render();
  }
}

async function sendLiveApprove(decision) {
  S.live.error = "";
  try {
    const res = await fetch("/api/live/approve", {
      method: "POST",
      headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) S.live.error = j.error || `HTTP ${res.status}`;
  } catch (err) {
    S.live.error = err.message || "failed to send approval";
  }
  render();
}

async function sendLiveAbort() {
  try {
    await fetch("/api/live/abort", {
      method: "POST",
      headers: { Authorization: `Bearer ${S.token}`, "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {}
}

function liveScreen() {
  if (!S.live.attached) {
    return [
      header(
        "Live terminal",
        "Remote Terminal Control",
        "No live `gnomon launch` session is attached to this dashboard instance. Start one right from your terminal with `/remote-control` to stream live turns, approve tool calls, and steer your running terminal from your phone or browser."
      ),
      h("section", { class: "card live-empty" },
        h("h2", { text: "How to attach your live terminal" }),
        h("p", { class: "muted", text: "Inside any project running `gnomon launch`, type `/remote-control` (or `/remote`). Scan the QR code or open the one-use HTTPS link — this screen opens automatically, mirrored turn-for-turn with your terminal." }),
        h("pre", { class: "code", text: "cd your-project\ngnomon launch\n› /remote-control" })
      ),
    ];
  }

  const st = S.live.status || { role: "implement", model: "", repo: "", branch: "", busy: false, pendingApproval: null };
  const pillText = st.busy ? "RUNNING TURN…" : S.live.connected ? "LIVE · SYNCED" : "CONNECTING…";
  const pillCls = st.busy ? "live-pill busy" : S.live.connected ? "live-pill on" : "live-pill";

  const nodes = [
    header(
      "Live terminal",
      `${st.role || "session"} · ${st.model || "model"}`,
      `${st.repo || ""}${st.branch ? " (" + st.branch + ")" : ""} — mirrored in real time with your running terminal.`,
      h("span", { class: pillCls, text: pillText }),
      st.busy ? h("button", { type: "button", class: "btn danger", text: "Stop turn (Esc)", onClick: () => sendLiveAbort() }) : null
    ),
  ];

  if (S.live.error) {
    nodes.push(h("p", { class: "problem", role: "alert", text: S.live.error }));
  }

  if (st.pendingApproval) {
    const ap = st.pendingApproval;
    nodes.push(
      h("section", { class: "live-approval", role: "alert" },
        h("div", { class: "live-approval-head" },
          h("strong", { text: `Approval needed: ${ap.summary}` }),
          ap.escalated ? h("span", { class: "live-pill busy", text: ap.escalated }) : null
        ),
        ap.preview && ap.preview.length
          ? h("pre", { class: "live-pre", text: ap.preview.join("\n") })
          : null,
        h("div", { class: "row live-approval-btns" },
          h("button", { type: "button", class: "btn primary big", text: "Allow once (y)", onClick: () => sendLiveApprove("y") }),
          h("button", { type: "button", class: "btn big", text: "All this turn (a)", onClick: () => sendLiveApprove("a") }),
          h("button", { type: "button", class: "btn big", text: "Session (s)", onClick: () => sendLiveApprove("s") }),
          h("button", { type: "button", class: "btn danger big", text: "Deny (n)", onClick: () => sendLiveApprove("n") })
        )
      )
    );
  }

  const items = S.live.events.length
    ? S.live.events.map((ev) => {
        if (ev.type === "user") {
          return h("div", { class: `live-msg live-user ${ev.source === "remote" ? "is-remote" : ""}` },
            h("div", { class: "live-meta" },
              h("span", { class: "live-tag", text: ev.source === "remote" ? "you (remote)" : "you (terminal)" }),
              ev.role ? h("span", { class: "muted small", text: ev.role }) : null,
              h("span", { class: "muted small", text: when(ev.ts) })
            ),
            h("div", { class: "live-body", text: ev.text })
          );
        }
        if (ev.type === "assistant") {
          const metaParts = [ev.role, ev.model, ev.elapsedMs ? `${(ev.elapsedMs / 1000).toFixed(1)}s` : null, ev.tokens?.completion ? `${ev.tokens.completion} tok` : null].filter(Boolean);
          return h("div", { class: "live-msg live-asst" },
            h("div", { class: "live-meta" },
              h("span", { class: "live-tag asst", text: "gnomon" }),
              h("span", { class: "muted small", text: metaParts.join(" · ") }),
              h("span", { class: "muted small", text: when(ev.ts) })
            ),
            ev.reasoning
              ? h("details", { class: "live-think" },
                  h("summary", { text: "Thinking" }),
                  h("pre", { class: "live-pre", text: ev.reasoning }))
              : null,
            h("div", { class: "live-body", text: ev.text || "(empty response)" })
          );
        }
        if (ev.type === "trace") {
          return h("div", { class: "live-trace mono", text: ev.text });
        }
        if (ev.type === "notice") {
          return h("pre", { class: "live-notice mono", text: ev.text });
        }
        if (ev.type === "approval_request") {
          return h("div", { class: "live-trace mono", text: `┌ approve requested: ${ev.summary}` });
        }
        if (ev.type === "approval_resolved") {
          return h("div", { class: "live-trace mono", text: `└ approval: ${ev.decision}` });
        }
        return null;
      })
    : [h("p", { class: "muted", text: "Connected to your live terminal. Send a prompt below or type in your terminal — every turn, tool call, and approval streams here in real time." })];

  const feed = h("div", { id: "live-feed", class: "live-feed", "aria-live": "polite" }, items);
  const input = h("textarea", {
    id: "live-prompt-input",
    class: "live-input",
    rows: 2,
    "aria-label": "Message your running terminal",
    placeholder: "Message your running terminal (or type /fleet, /status, /jobs, /team)…",
    onInput: (e) => { S.live.draft = e.target.value; },
    onKeydown: (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void sendLivePrompt(e.target.value);
      }
    },
  });
  input.value = S.live.draft;

  const composer = h("form", {
    class: "live-composer",
    onSubmit: (e) => {
      e.preventDefault();
      void sendLivePrompt(input.value);
    },
  },
    input,
    h("button", { type: "submit", class: "btn primary big", disabled: S.live.sending, text: S.live.sending ? "Sending…" : "Send" })
  );

  nodes.push(h("section", { class: "live-wrap", "aria-label": "Live terminal transcript" }, feed, composer));
  return nodes;
}

// ── 0. Agent Network (unified host, jobs, team & subagent monitor) ──────────
function networkScreen(snap) {
  const sum = snap.summary || { nodesOnline: 0, nodesTotal: 0, projectsScanned: 0, runningJobs: 0, totalJobs: 0, teamWorkers: 0, activeSessions: 0, externalHarnesses: [] };
  const tile = (label, value, sub) =>
    h("div", { class: "tile" },
      h("p", { class: "kicker", text: label }),
      h("p", { class: "big-n", text: value }),
      sub ? h("p", { class: "muted small", text: sub }) : null);

  const mkTable = (cols, rows, emptyText) => {
    if (!rows.length) return h("p", { class: "muted small", text: emptyText });
    return h("table", { class: "tbl" },
      h("thead", null, h("tr", null, cols.map((c) => h("th", { text: c })))),
      h("tbody", null, rows.map((r) => h("tr", null, r.map((cell) => h("td", { text: cell }))))));
  };

  return [
    header(
      "Agent network",
      "Live Fleet & Subagents",
      "Every host, durable 4–24h worktree job, multi-agent team worker, active agent/subagent, and external guarded harness observed across your trusted projects. Same data as `gnomon network --watch` and `/network`.",
      h("button", { type: "button", class: "btn big", text: "Refresh", onClick: () => load(true) })
    ),
    h("section", { "aria-label": "Network summary" },
      h("div", { class: "tiles" },
        tile("Nodes online", `${sum.nodesOnline} / ${sum.nodesTotal}`, snap.host || "local host"),
        tile("Active agents", fmtN(sum.activeSessions), `${plural(sum.projectsScanned, "project")} scanned`),
        tile("Durable 24h jobs", `${sum.runningJobs} / ${sum.totalJobs}`, "running / total (.gnomon-jobs/)"),
        tile("Team workers", fmtN(sum.teamWorkers), sum.externalHarnesses.length ? `harnesses: ${sum.externalHarnesses.join(", ")}` : "native + external harnesses")
      )
    ),
    h("section", { "aria-label": "Nodes" },
      h("div", { class: "sechead" }, h("h2", { text: "Nodes" }), h("span", { class: "muted small", text: `Updated ${when(snap.capturedAt)}` })),
      mkTable(
        ["Host", "Platform", "Status", "Projects", "Active", "Jobs", "Workers"],
        (snap.nodes || []).map((n) => [n.host, n.platform, n.status.toUpperCase(), String(n.projects), String(n.activeAgents), String(n.runningJobs), String(n.teamWorkers)]),
        "No nodes registered."
      )
    ),
    h("section", { "aria-label": "Durable worktree jobs" },
      h("div", { class: "sechead" }, h("h2", { text: "Durable Worktree Jobs (.gnomon-jobs/)" })),
      mkTable(
        ["Node", "Project", "Job ID", "State", "Step", "Branch", "Goal"],
        (snap.jobs || []).map((j) => [j.node, j.project, j.id, j.alive ? "RUNNING" : String(j.status).toUpperCase(), String(j.step), j.branch || "–", j.goal]),
        "No durable jobs yet. Start one with: gnomon jobs start \"<goal>\" --worktree --max-hours 4"
      )
    ),
    h("section", { "aria-label": "Multi-agent team workers" },
      h("div", { class: "sechead" }, h("h2", { text: "Multi-Agent Team Workers (.gnomon-team/)" })),
      mkTable(
        ["Node", "Project", "Worker", "Harness", "State", "Active Tasks", "Last Seen"],
        (snap.teamWorkers || []).map((w) => [w.node, w.project, w.name, w.harness, w.state, (w.activeTasks || []).join(", ") || "–", when(w.lastSeenAt)]),
        "No team workers yet. Coordinate agents via `gnomon team` and `gnomon mcp serve`."
      )
    ),
    h("section", { "aria-label": "Recent agent and subagent runs" },
      h("div", { class: "sechead" }, h("h2", { text: "Recent Agent & Subagent Runs (.gnomon-audit/)" })),
      mkTable(
        ["Node", "Project", "Role", "Harness", "Subagents", "State", "Events", "Last Activity"],
        (snap.sessions || []).slice(0, 20).map((r) => [r.node, r.project, r.role, r.harness, (r.subagents || []).join(", ") || "–", r.state, String(r.events), when(r.lastEventAt)]),
        "No recent sessions recorded yet."
      )
    ),
  ];
}

// ── 1. Projects ─────────────────────────────────────────────────────────────
const TRUST_TEXT = {
  default: "grants nothing beyond the defaults",
  trusted: "trusted on this machine",
  untrusted: "not trusted · headless runs clamped",
};
function projectsScreen(d) {
  const ps = d.projects;
  const ok = ps.filter((p) => !p.problem);
  const sum = (f) => ok.reduce((n, p) => n + f(p), 0);
  const tok = (loc) => sum((p) => p.tokens[loc].in + p.tokens[loc].out);
  const local = tok("local"), cloud = tok("cloud"), unknown = tok("unknown");
  const unmetered = sum((p) => p.tokens.local.unmetered + p.tokens.cloud.unmetered + p.tokens.unknown.unmetered);
  const turns = sum((p) => p.turns.total);
  const answered = sum((p) => p.turns.stop_reasons.answered || 0);
  const refusals = sum((p) => p.refusals.named + p.refusals.unnamed);
  const named = sum((p) => p.refusals.named);
  return [
    header("Command center", "Projects",
      "How gnomon has governed and performed in each project on this machine: which surface ran, what the policy refused, how turns ended and what they used. Read from the records gnomon keeps; nothing here is sampled or estimated.",
      h("button", { type: "button", class: "btn big", text: "Refresh", onClick: () => load(true) }),
      h("a", { class: "btn big", href: `#/setup/${S.pid || ""}`, text: "Run setup" }),
      h("a", { class: "btn big", href: `#/setup/${S.pid || "-"}/init`, title: "gnomon init --dir <directory>, asks first" }, "Add a project")),
    h("section", { "aria-labelledby": "tot-h" },
      h("div", { class: "sechead" }, h("h2", { id: "tot-h", text: "All projects on this list" }),
        h("span", { class: "muted small", text: `${plural(ps.length, "project")}: the one here, plus the roots in this machine's trust store` })),
      h("div", { class: "tiles" },
        tile("Sessions", fmtN(sum((p) => p.sessions)), `${plural(sum((p) => p.trails), "audit trail")} in all`),
        tile("Turns recorded", h("span", null, fmtN(turns), " ", h("small", { text: turns ? `${pct(answered, turns)}% answered` : "" })), "stop reason as recorded, per turn"),
        tile("Tool calls recorded", fmtN(sum((p) => p.tool_calls)), "each one a record in a hash-chained trail"),
        tile("Policy refusals", fmtN(refusals),
          refusals ? h("a", { class: "k", href: `#/governance/${S.pid || ""}`, text: `${fmtN(named)} by a named rule — see which` }) : "none recorded"),
        tile("Tokens", h("span", null, local + cloud ? `${pct(local, local + cloud)}% ` : "–", h("small", { text: local + cloud ? "local" : "" })),
          h("div", { class: "k" }, split(local, cloud, unknown), h("span", { text: `${compact(local)} local · ${compact(cloud)} cloud${unmetered ? ` · ${plural(unmetered, "turn")} unmetered` : ""}` }))),
        tile("Cloud spend", h("span", { text: "unknown" }), "not recorded: gnomon records tokens, not prices, and never shows $0 for unknown"))),
    h("section", { "aria-labelledby": "proj-h" },
      h("div", { class: "sechead" }, h("h2", { id: "proj-h", text: "Projects" }),
        h("span", { class: "legend" },
          h("span", null, h("span", { class: "sw result" }), "result"),
          h("span", null, h("span", { class: "sw refusal" }), "refusal"),
          h("span", null, h("span", { class: "sw apparatus_failure" }), "apparatus failure"))),
      ps.length === 0
        ? h("p", { class: "empty", text: "No .gnomon/ here and nothing trusted on this machine. Run `gnomon init` in a project, then `gnomon dashboard` there." })
        : h("div", { class: "cards" }, ps.map(projectCard))),
  ];
}
function projectCard(p) {
  if (p.problem) {
    return h("article", { class: "card dashed" },
      h("div", { class: "cardhead" }, h("div", null, h("h3", { text: p.name }), h("span", { class: "muted small mono", text: p.root })),
        h("span", { class: "pill", text: p.source === "here" ? "here" : "trusted" })),
      h("p", { class: "muted", text: p.problem }));
  }
  const L = p.tokens.local.in + p.tokens.local.out, C = p.tokens.cloud.in + p.tokens.cloud.out, U = p.tokens.unknown.in + p.tokens.unknown.out;
  const modeText = { hybrid: "Hybrid", local: "Local", cloud: "Cloud", none: "No turns yet" }[p.mode];
  const b = p.turns.buckets;
  const moved = p.last_surface_hash && p.last_surface_hash !== p.surface_hash;
  const checks = p.checks.held + p.checks.failed + p.checks.no_verdict;
  return h("article", { class: `card${p.id === S.pid ? " selected" : ""}` },
    h("div", { class: "cardhead" },
      h("div", null, h("h3", { text: p.name }), h("span", { class: "muted small mono", text: p.root })),
      h("span", { class: "pill" },
        p.mode === "local" || p.mode === "hybrid" ? h("span", { class: "dot local" }) : null,
        p.mode === "cloud" || p.mode === "hybrid" ? h("span", { class: "dot cloud" }) : null,
        modeText)),
    h("div", { class: "splitwrap" },
      h("div", { class: "splitlegend" }, h("span", { text: `Local ${L + C ? pct(L, L + C) : 0}% · ${compact(L)}` }), h("span", { text: `Cloud ${L + C ? pct(C, L + C) : 0}% · ${compact(C)}` })),
      split(L, C, U)),
    facts([
      ["Surface", h("span", null, h("span", { class: "mono", text: short(p.surface_hash) }), moved ? h("span", { class: "muted tiny", text: " · moved since the last session" }) : null)],
      ["Trust", TRUST_TEXT[p.trust.status] + (p.trust.uncovered ? ` · ${p.trust.uncovered} new grant${p.trust.uncovered === 1 ? "" : "s"}` : "")],
      ["Last activity", when(p.last_activity)],
      ["Sessions", `${fmtN(p.sessions)} · ${plural(p.trails, "trail")}`],
      ["Policy refusals", `${fmtN(p.refusals.named + p.refusals.unnamed)}${p.refusals.unnamed ? ` (${p.refusals.unnamed} no rule named)` : ""}`],
      ["Check verdicts", checks ? `${p.checks.held} held · ${p.checks.failed} failed · ${p.checks.no_verdict} no verdict` : "none yet"],
      ["Turns", p.turns.total ? `${fmtN(p.turns.total)} · ${b.result} result · ${b.refusal} refusal · ${b.apparatus_failure} apparatus` : "none recorded"],
      ["Audit trail", p.audit_enabled ? "on" : "off in this surface"],
    ]),
    p.ticks.length
      ? h("div", null,
        h("div", { class: "ticks", "aria-hidden": "true" }, p.ticks.map((t) => h("span", { class: BUCKETS.includes(t) ? t : "unrecorded" }))),
        h("span", { class: "muted tiny", text: `Last ${p.ticks.length} turns in run order (newest right)` }))
      : null,
    h("div", { class: "cardfoot" },
      h("button", {
        type: "button",
        class: "btn primary",
        disabled: S.auditRun[p.id]?.running ? true : null,
        text: S.auditRun[p.id]?.running ? `Auditing (${S.auditRun[p.id].step}/${S.auditRun[p.id].total})…` : "1-click audit",
        title: "Runs audit verify, security tests, compliance, dataflow and chaos sequentially (read-only, $0)",
        onClick: () => runOneClickAudit(p.id),
      }),
      actionButton("check.run", "Run check", { params: { rev: "HEAD~1" }, pid: p.id, run: () => runCheck("HEAD~1", p.id) }),
      h("button", { type: "button", class: "btn", text: "Verify trail", onClick: () => verifyNow(null, p.id) }),
      h("a", { class: "btn", href: `#/governance/${p.id}` }, "Governance", icon(ICONS.arrow, 16)),
      h("a", { class: "btn", href: `#/session/${p.id}` }, "Sessions", icon(ICONS.arrow, 16))),
    oneClickAuditPanel(p.id, true));
}

// ── 2. Setup ────────────────────────────────────────────────────────────────
// `gnomon setup`, one step per screen, through its --json interface. Every
// step but the last runs setup WITHOUT --yes, which writes nothing and stops
// at the proposal (exit 4). The download is its own confirmed action; the key
// goes to `gnomon key set` on stdin; the write is `--yes --expect-proposal`
// with the digest of the diff shown here, so setup itself refuses anything
// else.
const SETUP_STEPS = [
  [1, "Scan this machine"],
  [2, "Pick a local model"],
  [3, "Speed check"],
  [4, "Connect a cloud model"],
  [5, "Choose how work splits"],
  [6, "Review and accept"],
  [7, "Start"],
];
const freshSetup = (pid) => ({
  pid, step: 1, doctor: null, plan: null, model: null, job: null, speed: null,
  cloudForm: { preset: "", url: "", key_env: "CLOUD_API_KEY", model: "" }, cloud: null, cloudPlan: null,
  mode: null, control: "observe", modePlan: null, review: null, result: null, tested: null, busy: false,
  full: false, qs: null, cq: null, ip: null,
});
function setupState() {
  if (!S.setup || S.setup.pid !== S.pid) S.setup = freshSetup(S.pid);
  return S.setup;
}
function setupChoices(o = {}) {
  const u = setupState();
  const c = {};
  if (u.model) c.model = u.model;
  const cloud = o.cloud === undefined ? u.cloud : o.cloud;
  if (cloud) {
    c.cloud_endpoint = cloud.endpoint;
    if (cloud.model) c.cloud_model = cloud.model;
    if (cloud.key_env) c.cloud_key_env = cloud.key_env;
  }
  if (!o.noMode && u.mode) c.mode = u.mode;
  if (!o.noMode && u.mode === "hybrid") c.hybrid_control = u.control;
  return c;
}
/** Anything chosen before this step changes what the later ones planned. */
function forgetFrom(step) {
  const u = setupState();
  if (step <= 3) u.speed = null;
  if (step <= 4) u.cloudPlan = null;
  if (step <= 5) u.modePlan = null;
  u.review = null;
  u.result = null;
}
async function busyDo(fn) {
  const u = setupState();
  u.busy = true;
  render();
  try {
    await fn();
  } finally {
    u.busy = false;
    if (S.screen === "setup") render();
  }
}
const report = (r) => (r && !r.failed && r.json && r.json.schema === "gnomon.setup/1" ? r.json : null);
const whyOf = (r) => (r ? (r.json && (r.json.why || r.json.error)) || r.error || (r.stderr || "").trim().split("\n").pop() || `exit ${r.exit}` : "");

function setupScreen(d) {
  const u = setupState();
  const step = u.step;
  if (!d.commands.setup || !d.commands.doctor) {
    return [
      header("First run", "Set up gnomon", "This screen runs `gnomon doctor` and `gnomon setup`, and this build of the CLI has neither."),
      h("p", { class: "empty", text: "Update gnomon (`gnomon update`), then start `gnomon dashboard` again." }),
    ];
  }
  const goStep = (n) => { u.step = n; u.full = true; goSetup(`step-${n}`); enterStep(d); };
  const nav = (back, next, nextLabel = "Continue") => h("div", { class: "row" },
    back ? h("button", { type: "button", class: "btn", text: "Back", onClick: () => goStep(back) }) : null,
    next ? h("button", { type: "button", class: "btn primary", text: nextLabel, disabled: u.busy ? true : null, onClick: () => goStep(next) }) : null);
  const panels = {
    1: () => scanPanel(d, nav),
    2: () => modelPanel(d, nav),
    3: () => speedPanel(d, nav),
    4: () => cloudPanel(d, nav),
    5: () => modePanel(d, nav),
    6: () => reviewPanel(d, nav),
    7: () => startPanel(d, nav),
  };
  const declared = declaredSection(d, u);
  if (!u.full) {
    const q = qs();
    if (S.pid && !q.started) {
      q.started = true;
      const have = report(u.plan);
      if (doctorOf(u.doctor) && have && have.recommendation) {
        // The wizard already scanned and planned: use that, do not ask again.
        q.rec = have.recommendation;
        q.pick = q.rec.top;
        q.phase = "ready";
      } else {
        queueMicrotask(() => { if (S.screen === "setup") qsScan(); });
      }
    }
    if (S.trail === "init" && !u.focusedInit) {
      u.focusedInit = true;
      setTimeout(() => { const el = document.getElementById("init-dir"); if (el) { el.scrollIntoView({ block: "center" }); el.focus(); } }, 0);
    }
    return [
      header("First run", "Set up gnomon", "Start by picking a recent project from Cursor, Claude Code, or VS Code to follow, or add any folder by path. Nothing is downloaded, spent or written until you confirm it."),
      discoveredProjectsPanel(d),
      projectPanel(),
      S.pid ? quickPanel(d) : h("section", { class: "panel hero" }, h("h2", { text: "Quick start needs a project" }), h("p", { class: "lede", text: "Follow a recent project above or add a folder by path, then come back here." })),
      cloudQuick(d),
      harnessPanel(d),
      declared,
    ];
  }
  return [
    header("First run", "Set up gnomon",
      "Find a model this machine can run, optionally a cloud model to plan with, and how the work splits. Each step is `gnomon setup` or `gnomon doctor`; nothing is downloaded, spent or written until you confirm it, and .gnomon/ only when you accept the diff.",
      h("button", { type: "button", class: "btn", text: "Quick start", onClick: () => { u.full = false; goSetup(null); } })),
    h("ol", { class: "wizard", "aria-label": "Setup steps" },
      SETUP_STEPS.map(([n, label]) => h("li", null, h("button", {
        type: "button", class: "stepbtn", "aria-current": n === step ? "step" : null, disabled: u.busy ? true : null,
        onClick: () => goStep(n),
      }, h("span", { class: "num", text: String(n) }), label)))),
    d.catalog ? h("p", { class: "muted small", text: `Model catalog ${d.catalog.as_of} (${d.catalog.label}), shipped with this build; never fetched.` }) : null,
    panels[step](),
    declared,
  ];
}

function declaredSection(d, u) {
  const roles = d.declared.roles || [];
  return h("section", { "aria-labelledby": "decl-h" },
    h("div", { class: "sechead" }, h("h2", { id: "decl-h", text: "What this project's surface declares now" }),
      h("span", { class: "muted small", text: d.has_surface ? "roles.toml and config.toml, as routed today" : "no .gnomon/ here yet: setup writes one" })),
    roles.length
      ? h("div", { class: "tablebox" }, h("table", null,
        h("thead", null, h("tr", null, ["Role", "Model", "Endpoint", "Where"].map((x) => h("th", { scope: "col", text: x })))),
        h("tbody", null, roles.map((r) => h("tr", null,
          h("th", { scope: "row", text: r.role }),
          h("td", { class: "mono", text: r.model || "–" }),
          h("td", { class: "mono", text: r.endpoint || "–" }),
          h("td", null, h("span", { class: "row" }, h("span", { class: `dot ${r.where}` }), `${r.where}${r.provider ? " · " + r.provider : ""}`, r.problem ? h("span", { class: "bad small", text: r.problem }) : null)))))))
      : h("p", { class: "empty", text: d.declared.note || "No roles declared." }),
    d.declared.model_url_override ? h("p", { class: "problem", text: "GNOMON_MODEL_URL is set in this environment: every role's requests go there instead, and the surface hash does not show it." }) : null,
    d.endpoints.length
      ? h("div", { class: "row" }, h("span", { class: "muted small", text: "Test an endpoint with one token:" }),
        d.endpoints.map((n) => actionButton("endpoint.test", n, { params: { endpoint: n }, run: () => testEndpoint(n) })))
      : null,
    u.tested ? h("pre", { class: "well", text: `${u.tested.command}\n${u.tested.output || u.tested.stderr || ""}`.trim() }) : null);
}

/** Each step reads what it needs from setup when it is opened. */
function enterStep(d) {
  const u = setupState();
  if (u.step === 2 && !u.plan) busyDo(() => planFor("plan", setupChoices({ cloud: null, noMode: true })));
  if (u.step === 5 && !u.modePlan) busyDo(() => planFor("modePlan", setupChoices({ noMode: true })));
  if (u.step === 6 && !u.review && !u.result) busyDo(prepareApply);
  void d;
}
async function planFor(slot, choices) {
  const u = setupState();
  const r = await perform("setup.plan", { choices });
  u[slot] = r;
  // Off a terminal setup takes the best installed model; show that as chosen
  // rather than leave a choice it has already made looking open.
  const rec = report(r) && report(r).recommendation;
  if (slot === "plan" && u.model === null && rec && rec.best_installed) u.model = rec.best_installed;
}

async function testEndpoint(name) {
  const r = await perform("endpoint.test", { endpoint: name }, { confirmLabel: "Send one token" });
  if (r && !r.failed) {
    setupState().tested = r;
    render();
  }
}

// Step 1 ────────────────────────────────────────────────────────────────────
function scanPanel(d, nav) {
  const u = setupState();
  const r = u.doctor;
  return h("div", { class: "panel" },
    h("h2", { text: "Scan your hardware" }),
    h("p", { class: "lede", text: "Runs `gnomon doctor --json`: it reads this machine and any model server listening on 127.0.0.1, and asks each role's endpoint for its model list (a GET; nothing is spent). It writes nothing." }),
    h("div", { class: "row" },
      h("button", {
        type: "button", class: "btn primary", text: r ? "Scan again" : "Scan this machine", disabled: u.busy ? true : null,
        onClick: () => busyDo(async () => { u.doctor = await perform("doctor.scan", {}); }),
      }),
      h("span", { class: "muted small mono", text: commandFor("doctor.scan") })),
    r ? doctorResult(r) : null,
    nav(null, 2));
}
function doctorResult(r) {
  if (r.failed) return h("p", { class: "problem", text: r.error });
  if (!r.available) return h("p", { class: "empty", text: "This build has no `gnomon doctor`." });
  const doc = r.doctor;
  if (!doc || doc.schema !== "gnomon.doctor/1") return h("pre", { class: "well", text: r.stderr || "No report came back." });
  const m = doc.machine || {};
  const gpus = (m.gpus || []).map((g) => `${g.name}${g.memory_gib !== null ? ` · ${g.memory_gib} GiB` : ""}${g.unified ? " (unified)" : ""}`).join("; ") || "none found";
  const rts = (doc.runtimes || []).map((x) => `${x.label} :${x.port} ${x.state}${x.models && x.models.length ? ` (${x.models.length} models)` : ""}`).join(" · ");
  return h("div", { class: "panel sunk" },
    h("h3", { text: `What the scan found · exit ${doc.exit} (${doc.exit === 0 ? "nothing needs attention" : doc.exit === 1 ? "something needs attention" : "could not run"})` }),
    facts([
      ["Machine", `${m.os || "–"} ${m.arch || ""} · ${m.cpu_count || "?"} cores · ${m.ram_gib ?? "?"} GiB RAM`],
      ["GPUs", gpus],
      ["Memory that bounds a model", doc.memory ? doc.memory.label : "–"],
      ["Model servers on 127.0.0.1", rts || "none answered"],
      ["Setup would recommend", doc.recommended || "nothing in the catalog fits"],
      ["Surface", doc.surface ? `${short(doc.surface.hash)}${doc.surface.profile ? ` · profile ${doc.surface.profile}` : ""}` : "no .gnomon/ here yet"],
    ]),
    doc.findings && doc.findings.length
      ? h("ul", { class: "findings" }, doc.findings.map((f) => h("li", { class: f.severity === "problem" ? "bad" : "muted" },
        h("strong", { text: `${f.kind}: ` }), f.message, f.fix ? h("span", { class: "mono small", text: `  → ${f.fix}` }) : null)))
      : h("p", { class: "muted small", text: "No findings." }));
}

// Step 2 ────────────────────────────────────────────────────────────────────
function modelPanel(d, nav) {
  const u = setupState();
  const rep = report(u.plan);
  const rec = rep && rep.recommendation;
  const chosen = u.model === null ? "not chosen yet" : u.model === "" ? "none: a cloud model does the work" : u.model;
  const job = u.job;
  return h("div", { class: "panel" },
    h("h2", { text: "Your local model" }),
    h("p", { class: "lede", text: "Picked from the catalog for what the scan found, with the reason. A model already installed needs no download. A download runs only when you press its button and confirm the size; llama.cpp, LM Studio and vLLM manage their own models, so for those setup names the command instead." }),
    u.busy && !rep ? h("p", { class: "muted", role: "status", text: `Asking setup… (${commandFor("setup.plan", { choices: setupChoices({ cloud: null, noMode: true }) })})` }) : null,
    u.plan && u.plan.failed ? h("p", { class: "problem", text: u.plan.error }) : null,
    rec ? [
      h("p", { class: "well", text: rec.why }),
      rec.notes && rec.notes.length ? h("ul", { class: "findings" }, rec.notes.map((n) => h("li", { class: "muted", text: n }))) : null,
      rep.catalog && rep.catalog.stale ? h("p", { class: "problem", text: rep.catalog.stale }) : null,
      h("div", { class: "tablebox" }, h("table", null,
        h("caption", { text: `Options for ${rec.memory.label}` }),
        h("thead", null, h("tr", null, ["Model", "From the catalog", "Fits", "Status", ""].map((x) => h("th", { scope: "col", text: x })))),
        h("tbody", null, rec.options.map((o) => h("tr", { class: o.tag === u.model ? "chosen" : null },
          h("th", { scope: "row", class: "mono", text: o.tag + (o.tag === rec.top ? " · recommended" : "") }),
          h("td", { text: o.catalog ? `${o.catalog.name} · ${o.catalog.tier}${o.catalog.measured ? " · measured by gnomon" : " · not measured by gnomon"}` : "not in the catalog" }),
          h("td", null, h("span", { class: o.fit === "over" ? "bad" : o.fit === "fits" ? "ok" : "muted", text: o.fit }), h("div", { class: "muted tiny", text: o.fit_why })),
          h("td", { text: o.status }),
          h("td", null, o.installed
            ? h("button", { type: "button", class: `btn${o.tag === u.model ? " primary" : ""}`, text: o.tag === u.model ? "Chosen" : "Use this", onClick: () => { u.model = o.tag; forgetFrom(3); render(); } })
            : o.runtime === "ollama"
              ? h("button", {
                type: "button", class: "btn", disabled: u.busy || (job && job.state === "running") ? true : null,
                text: `Download${o.download_gb !== undefined ? ` (~${o.download_gb} GB)` : ""}…`,
                title: `asks you first · ${commandFor("setup.pull", { tag: o.tag })}`,
                onClick: () => pull(o.tag),
              })
              : h("span", { class: "muted small", text: "load it in its own server" }))))))),
    ] : null,
    job ? jobPanel(job) : null,
    h("div", { class: "row" },
      h("span", { class: "muted", text: "Chosen: " }), h("strong", { class: "mono", text: chosen }),
      h("button", {
        type: "button", class: "btn", text: "None: a cloud model does the work",
        title: "Sets the mode to cloud first (all_remote). An installed model stays declared as the local_first profile to switch back to; the diff in step 6 shows it.",
        onClick: () => { u.model = ""; u.mode = "cloud"; forgetFrom(3); render(); },
      }),
      h("button", { type: "button", class: "btn", text: "Ask setup again", disabled: u.busy ? true : null, onClick: () => { u.plan = null; enterStep(d); } })),
    nav(1, 3));
}
function pullDetails(b) {
  const size = b.download_gb !== null && b.download_gb !== undefined ? `~${b.download_gb} GB` : "unknown size";
  const free = b.disk_free && b.disk_free.bytes !== null ? `${Math.floor(b.disk_free.bytes / 1e9)} GB free` : "free space unknown";
  return h("p", { class: "figure" }, h("span", { class: "big", text: size }), h("span", { class: "muted", text: `to download · ${free}` }));
}
async function pull(tag) {
  const u = setupState();
  const r = await perform("setup.pull", { tag }, { confirmLabel: `Download ${tag}`, details: pullDetails });
  if (!r || r.failed || !r.job) return;
  u.job = r.job;
  render();
  pollJob();
}
async function pollJob() {
  const u = setupState();
  while (u.job && u.job.state === "running") {
    await sleep(1000);
    try {
      u.job = (await api(`/api/jobs/${u.job.id}`)).job;
    } catch (e) {
      u.job = { ...u.job, state: "done", exit: null, progress: [...u.job.progress, `Lost track of it: ${e.message}`] };
    }
    if (u.job.state === "done") {
      const res = u.job.result;
      if (res && res.pull && res.pull.status === "pulled") {
        u.model = res.pull.tag;
        u.plan = null;
        forgetFrom(3);
      }
      stage({ text: u.job.command, done: { action: "setup.pull.done", exit: u.job.exit, json: res } });
    }
    if (S.screen === "setup" && (u.step === 2 || !u.full)) {
      render();
      if (u.job.state === "done" && !u.plan) enterStep(current());
    }
  }
}
function jobPanel(job) {
  const res = job.result;
  const outcome = job.state === "running"
    ? "Downloading…"
    : res && res.pull && res.pull.status === "pulled"
      ? `Downloaded ${res.pull.tag}. It is chosen; nothing in .gnomon/ was written.`
      : `Not downloaded (exit ${job.exit}${res && res.pull ? `, ${res.pull.status}` : ""}). ${res ? res.why || (res.pull && res.pull.error) || "" : ""}`;
  return h("div", { class: "panel sunk", role: "status", "aria-live": "polite" },
    h("h3", { text: outcome }),
    h("p", { class: "muted small mono", text: job.command }),
    h("pre", { class: "well", text: job.progress.slice(-8).join("\n") || "…" }));
}

// Step 3 ────────────────────────────────────────────────────────────────────
function speedPanel(d, nav) {
  const u = setupState();
  if (!u.model) {
    return h("div", { class: "panel" }, h("h2", { text: "Speed check" }),
      h("p", { class: "empty", text: "No local model is chosen, so there is nothing to measure. Pick one in step 2, or carry on with a cloud model." }),
      nav(2, 4));
  }
  const rep = report(u.speed);
  const sp = rep && rep.speed;
  return h("div", { class: "panel" },
    h("h2", { text: `How fast is ${u.model} here?` }),
    h("p", { class: "lede", text: "Loads the model and sends one short prompt to 127.0.0.1, about 10 s (longer while a large model loads the first time). Nothing is written and nothing leaves this machine." }),
    h("div", { class: "row" },
      h("button", {
        type: "button", class: "btn primary", text: sp ? "Measure again" : "Run the speed check", disabled: u.busy ? true : null,
        onClick: () => busyDo(async () => { u.speed = await perform("setup.speed_check", { tag: u.model }); forgetFrom(4); }),
      }),
      h("span", { class: "muted small mono", text: commandFor("setup.speed_check", { tag: u.model }) })),
    u.busy ? h("p", { class: "muted", role: "status", text: "Measuring…" }) : null,
    u.speed && !rep ? h("p", { class: "problem", text: whyOf(u.speed) }) : null,
    sp && sp.error ? h("p", { class: "problem", text: `The speed check did not finish: ${sp.error}` }) : null,
    sp && !sp.error && !sp.skipped ? h("div", { class: "tiles" },
      tile("Prompt", sp.prefillTps !== undefined ? `${Math.round(sp.prefillTps).toLocaleString("en-US")}` : "–", "tokens per second"),
      tile("Generation", sp.genTps !== undefined ? sp.genTps.toFixed(1) : "–", "tokens per second"),
      tile("Load", sp.loadS !== undefined ? `${sp.loadS.toFixed(1)} s` : "–", sp.source === "server" ? "the server's own timings" : "wall clock, approximate")) : null,
    rep && rep.mode ? h("p", { class: "well", text: `Setup suggests ${MODE_TEXT[rep.mode.suggested]}: ${rep.mode.why}${rep.mode.provisional ? " (provisional thresholds)" : ""}` }) : null,
    nav(2, 4, sp ? "Continue" : "Skip"));
}
const MODE_TEXT = { local_only: "local only", hybrid: "hybrid (cloud plans, local builds)", cloud_first: "cloud first" };

// Step 4 ────────────────────────────────────────────────────────────────────
function cloudPanel(d, nav) {
  const u = setupState();
  const f = u.cloudForm;
  const preset = d.cloud_presets.find((p) => p.key === f.preset);
  const choice = () => {
    if (f.preset === "custom") return f.url ? { endpoint: f.url.trim(), model: f.model.trim(), key_env: f.key_env.trim() || "CLOUD_API_KEY" } : null;
    return preset ? { endpoint: preset.key, model: (f.model || preset.model || "").trim() } : null;
  };
  const rep = report(u.cloudPlan);
  const cloud = rep && rep.cloud;
  const radio = (value, label, note) => h("label", { class: "choice" },
    h("input", { type: "radio", name: "cloud", value, checked: f.preset === value ? true : null, onChange: () => { f.preset = value; f.model = ""; u.cloud = null; forgetFrom(4); render(); } }),
    h("span", null, h("strong", { text: label }), note ? h("span", { class: "muted small", text: ` ${note}` }) : null));
  const input = (key, label, attrs = {}) => h("label", { class: "picker" }, label,
    h("input", { class: "field", value: f[key], spellcheck: "false", autocomplete: "off", onInput: (e) => { f[key] = e.target.value; }, ...attrs }));
  return h("div", { class: "panel" },
    h("h2", { text: "Connect a cloud model (optional)" }),
    h("p", { class: "lede", text: "A cloud model can plan while the local one builds. The key goes to gnomon's key store through `gnomon key set` on stdin: never into .gnomon/, never on a command line, never kept by this page." }),
    h("fieldset", { class: "choices" }, h("legend", { class: "muted small", text: "Endpoint" }),
      radio("", "No cloud model", "local only"),
      d.cloud_presets.map((p) => radio(p.key, p.note, p.model ? `· default model ${p.model}` : "")),
      radio("custom", "Custom", "any OpenAI-compatible URL")),
    f.preset === "custom" ? h("div", null,
      h("div", { class: "quick-chips", role: "group", "aria-label": "Quick OpenAI-compatible presets" },
        [
          { label: "Augur local (:30255)", url: "http://127.0.0.1:30255/v1/chat/completions", key_env: "" },
          { label: "llama.cpp (:8080)", url: "http://127.0.0.1:8080/v1/chat/completions", key_env: "" },
          { label: "vLLM / SGLang (:8000)", url: "http://127.0.0.1:8000/v1/chat/completions", key_env: "" },
          { label: "OpenCode Go", url: "https://opencode.ai/zen/v1/chat/completions", key_env: "OPENCODE_API_KEY" },
        ].map((q) => h("button", {
          type: "button",
          class: "btn small chip-btn",
          text: q.label,
          onClick: () => { f.url = q.url; f.key_env = q.key_env; u.cloud = null; forgetFrom(4); render(); },
        }))),
      h("div", { class: "row" },
        input("url", "URL (…/chat/completions)", { placeholder: "https://…/v1/chat/completions", inputmode: "url" }),
        input("key_env", "Key variable name"))) : null,
    f.preset ? input("model", "Model for planning", { placeholder: preset && preset.model ? preset.model : "model id" }) : null,
    f.preset ? h("div", { class: "row" },
      h("button", {
        type: "button", class: "btn primary", text: "Check this choice", disabled: u.busy ? true : null,
        onClick: () => {
          const c = choice();
          if (!c) return;
          busyDo(async () => {
            u.cloudPlan = await perform("setup.plan", { choices: setupChoices({ cloud: c, noMode: true }) });
            u.cloud = report(u.cloudPlan) && report(u.cloudPlan).cloud ? c : null;
            forgetFrom(5);
          });
        },
      }),
      h("span", { class: "muted small", text: "Runs setup without --yes: nothing is written or spent." })) : null,
    u.cloudPlan && !cloud ? h("p", { class: "problem", text: whyOf(u.cloudPlan) }) : null,
    cloud ? h("div", { class: "panel sunk" },
      facts([
        ["Endpoint", `${cloud.endpoint} · ${cloud.url}`],
        ["Model", cloud.model],
        ["Key", cloud.key_env ? `$${cloud.key_env} · ${cloud.key_held ? "held on this machine" : "not set yet"}` : "none needed"],
      ]),
      cloud.key_env && !cloud.key_held ? h("div", { class: "row" },
        actionButton("key.set", `Store the key for $${cloud.key_env}…`, {
          primary: true, params: { variable: cloud.key_env },
          run: () => storeKey(cloud.key_env),
        }),
        h("span", { class: "muted small", text: `Into ${d.key_store}, mode 0600.` })) : null,
      h("p", { class: "muted small", text: "Setup checks the key with one token only at a terminal. Here, test it after the change is written: the endpoint has to be declared first." })) : null,
    nav(3, 5));
}
async function storeKey(variable) {
  const u = setupState();
  const r = await perform("key.set", { variable }, { secretLabel: `The key for $${variable}`, confirmLabel: "Store key" });
  if (r && !r.failed && r.exit === 0 && u.cloud) {
    await busyDo(async () => {
      u.cloudPlan = await perform("setup.plan", { choices: setupChoices({ noMode: true }) });
    });
  }
}

// Step 5 ────────────────────────────────────────────────────────────────────
function modePanel(d, nav) {
  const u = setupState();
  const rep = report(u.modePlan);
  const suggested = rep && rep.mode ? rep.mode.suggested : null;
  const pick = u.mode || (suggested === "local_only" ? "local" : suggested === "cloud_first" ? "cloud" : suggested === "hybrid" ? "hybrid" : null);
  const can = { local: Boolean(u.model), hybrid: Boolean(u.model && u.cloud), cloud: Boolean(u.cloud) };
  const sp = report(u.speed) && report(u.speed).speed;
  const radio = (value, label, note) => h("label", { class: "choice" },
    h("input", { type: "radio", name: "mode", value, checked: pick === value ? true : null, disabled: can[value] ? null : true, onChange: () => { u.mode = value; u.review = null; render(); } }),
    h("span", null, h("strong", { text: label }), h("span", { class: "muted small", text: ` ${note}${can[value] ? "" : " · needs " + (value === "local" ? "a local model" : value === "cloud" ? "a cloud model" : "both")}` })));
  return h("div", { class: "panel" },
    h("h2", { text: "How gnomon splits the work" }),
    u.busy && !rep ? h("p", { class: "muted", role: "status", text: "Asking setup…" }) : null,
    u.modePlan && !rep ? h("p", { class: "problem", text: whyOf(u.modePlan) }) : null,
    rep && rep.mode ? h("p", { class: "well", text: `Setup suggests ${MODE_TEXT[rep.mode.suggested]}: ${rep.mode.why}${rep.mode.provisional ? " (provisional thresholds)" : ""}` }) : null,
    sp && sp.genTps !== undefined ? h("p", { class: "muted small", text: `Measured in step 3: generation ${sp.genTps.toFixed(1)} tok/s${sp.prefillTps !== undefined ? `, prompt ${Math.round(sp.prefillTps)} tok/s` : ""}. Setup's suggestion here is made without that run; the speed check's own suggestion was shown there.` }) : null,
    h("fieldset", { class: "choices" }, h("legend", { class: "muted small", text: "Mode" }),
      radio("local", "Local only", "every role on this machine (role_profile local_first)"),
      radio("hybrid", "Hybrid", "a cloud model plans, this machine builds: an opt-in cost mode, not a quality gain (frontier_plan)"),
      radio("cloud", "Cloud first", "a cloud model does the work (all_remote)")),
    pick === "hybrid" ? h("label", { class: "picker" }, "Hybrid control (recorded as a preference only; setup writes no [roles.<name>.escalate] block)",
      h("select", { onChange: (e) => { u.control = e.target.value; u.review = null; } },
        ["off", "observe", "ask", "auto"].map((c) => h("option", { value: c, selected: u.control === c ? true : null, text: c + (c === "observe" ? " (default)" : "") })))) : null,
    nav(4, pick ? 6 : null, "Review the change"));
}

// Step 6 ────────────────────────────────────────────────────────────────────
async function prepareApply() {
  const u = setupState();
  if (!u.mode) {
    // What step 5 showed preselected: setup's own suggestion.
    const rep = report(u.modePlan);
    const m = rep && rep.mode && rep.mode.suggested;
    if (m) u.mode = m === "local_only" ? "local" : m === "cloud_first" ? "cloud" : "hybrid";
  }
  const choices = setupChoices();
  const text = commandFor("setup.apply", { choices, digest: "<digest>" });
  stage({ text, running: true });
  let r;
  try {
    r = await call("setup.apply", { project: S.pid, choices });
  } catch (e) {
    if (e.message !== "unauthorized") stage({ text, error: e.message });
    return;
  }
  if (r.status === 428) {
    u.review = { ...r.body, choices };
    stage({ text: r.body.confirm.command, confirming: true });
  } else {
    u.review = { error: (r.body && r.body.error) || `HTTP ${r.status}`, report: r.body && r.body.report, choices };
    stage({ text, error: u.review.error });
  }
}
async function acceptApply() {
  const u = setupState();
  const rv = u.review;
  if (!rv || !rv.confirm) return;
  await busyDo(async () => {
    stage({ text: rv.confirm.command, running: true });
    let r;
    try {
      r = await call("setup.apply", { project: S.pid, choices: rv.choices, confirm: rv.confirm.nonce });
    } catch (e) {
      if (e.message !== "unauthorized") stage({ text: rv.confirm.command, error: e.message });
      return;
    }
    if (r.status >= 400) {
      stage({ text: rv.confirm.command, error: (r.body && r.body.error) || `HTTP ${r.status}` });
      u.review = null;
      return;
    }
    u.result = r.body;
    u.review = null;
    stage({ text: r.body.command, done: r.body });
    // The surface (and maybe the project's .gnomon/) is new: read it again.
    try { S.meta = await api("/api/meta"); } catch { /* signed out */ }
    S.data = {};
    await load(true);
  });
}
function diffView(lines) {
  return h("pre", { class: "well diff" }, lines.map((l) => h("span", { class: l.startsWith("+ ") ? "add" : l.startsWith("- ") ? "del" : "ctx", text: l + "\n" })));
}
function reviewPanel(d, nav) {
  const u = setupState();
  if (u.result) return resultPanel(d, nav);
  const rv = u.review;
  if (!rv) return h("div", { class: "panel" }, h("h2", { text: "Review the change" }), h("p", { class: "muted", role: "status", text: u.busy ? "Asking setup for the change…" : "Nothing planned yet." }), nav(5, null));
  if (rv.error) {
    return h("div", { class: "panel" }, h("h2", { text: "Setup has nothing to write yet" }),
      h("p", { class: "problem", text: rv.error }),
      h("button", { type: "button", class: "btn", text: "Ask again", onClick: () => { u.review = null; enterStep(d); } }),
      nav(5, null));
  }
  const rep = rv.report;
  const p = rep.proposal;
  return h("div", { class: "panel" },
    h("h2", { text: "Review the change" }),
    h("ul", { class: "effect" }, rv.confirm.effect.map((e) => h("li", { text: e }))),
    facts([
      ["Local model", rep.local ? `${rep.local.tag}${rep.local.small && rep.local.small !== rep.local.tag ? ` (smol: ${rep.local.small})` : ""}${rep.local.endpoint ? ` @${rep.local.endpoint}` : ""}` : "none"],
      ["Cloud model", rep.cloud ? `${rep.cloud.model} @${rep.cloud.endpoint}${rep.cloud.key_env ? ` · $${rep.cloud.key_env} ${rep.cloud.key_held ? "held" : "NOT SET"}` : ""}` : "none"],
      ["Mode", rep.mode ? `${MODE_TEXT[rep.mode.chosen]} · role_profile ${rep.mode.role_profile}` : "–"],
      ["Hybrid control", rep.hybrid_control ? `${rep.hybrid_control.value} · recorded only, not active` : "–"],
      ["Surface now", p.fresh ? "no .gnomon/ yet: created from `gnomon init`'s scaffold" : short(rep.surface_hash && rep.surface_hash.before)],
      ["Proposal", short(p.digest)],
    ]),
    p.files.length
      ? p.files.map((f) => h("div", null, h("h3", { class: "mono", text: `${f.action === "create" ? "+ create" : "~ modify"} .gnomon/${f.path}` }), diffView(f.diff)))
      : h("p", { class: "empty", text: "The surface already says this: no change to .gnomon/. Accepting writes only this machine's facts file." }),
    h("p", { class: "muted small", text: `Also ${p.facts_file} beside .gnomon/: this machine's facts for \`gnomon doctor\`, gitignored, not part of the surface.` }),
    h("div", { class: "row" },
      h("button", { type: "button", class: "btn primary big", text: "Accept and write", disabled: u.busy ? true : null, onClick: acceptApply }),
      h("button", { type: "button", class: "btn", text: "Plan again", disabled: u.busy ? true : null, onClick: () => { u.review = null; enterStep(d); } }),
      h("span", { class: "muted small mono", text: rv.confirm.command })),
    nav(5, null));
}
function resultPanel(d, nav) {
  const u = setupState();
  const r = u.result;
  const rep = r.json;
  const ok = r.exit === 0;
  return h("div", { class: "panel" },
    h("h2", { text: ok ? "Written" : r.exit === 3 ? "Not written: the change moved" : `Not written (exit ${r.exit})` }),
    ok && rep && rep.surface_hash
      ? h("p", { class: "status" }, mark(true), `Surface ${rep.surface_hash.before ? short(rep.surface_hash.before) + " → " : ""}${short(rep.surface_hash.after)}. Commit .gnomon/ to carry it to another machine.`)
      : h("p", { class: "problem", text: whyOf(r) }),
    ok ? h("p", { class: "muted", text: "The hash moved. If the surface now grants more than gnomon's defaults (a key sent to a new host, say), the next launch asks you to trust it; you can also do that on the Governance screen." }) : null,
    ok && rep && rep.cloud ? h("div", { class: "row" },
      actionButton("endpoint.test", `Test ${rep.cloud.endpoint} with one token…`, { params: { endpoint: rep.cloud.endpoint }, run: () => testEndpoint(rep.cloud.endpoint) })) : null,
    ok && rep && rep.next ? h("ul", { class: "findings" }, rep.next.map((n) => h("li", { class: "mono", text: n }))) : null,
    h("div", { class: "row" },
      !ok ? h("button", { type: "button", class: "btn primary", text: "Review the change again", onClick: () => { u.result = null; u.review = null; enterStep(d); } }) : null,
      ok ? h("a", { class: "btn", href: `#/governance/${S.pid}` }, "Trust and governance", icon(ICONS.arrow, 16)) : null),
    nav(5, ok ? 7 : null, "Next: start working"));
}

// Step 7 ────────────────────────────────────────────────────────────────────
// The last hop: the exact command that starts gnomon in this project. Shown
// and copied, never run: the dashboard does not open terminals.

/** A path as the shell it is pasted into reads it. */
function shellPath(path, platform) {
  if (platform === "win32") {
    if (/^[A-Za-z0-9_./:\\~+-]+$/.test(path)) return path;
    // Double quotes read the same in cmd.exe, Windows PowerShell 5.1 and
    // PowerShell 7 (a Windows path cannot contain one) -- unless the path has
    // `$` or a backtick, which PowerShell expands inside them, or `%`, which
    // cmd.exe does. Then single quotes: PowerShell's literal string, and
    // PowerShell is the default shell on Windows 10/11.
    if (!/[$`%]/.test(path)) return `"${path}"`;
    return `'${path.replace(/'/g, "''")}'`;
  }
  if (/^[A-Za-z0-9_./:~+@-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
}
function startCommand(root, platform) {
  // Windows gets `--dir`, not `cd <path> && …`: Windows PowerShell 5.1
  // rejects `&&`, and cmd.exe's `cd` does not change drive without /d, so
  // launch would run -- and scaffold .gnomon/ -- in the old folder.
  if (platform === "win32") return `gnomon launch --dir ${shellPath(root, platform)}`;
  return `cd ${shellPath(root, platform)} && gnomon launch`;
}
/** On Windows, when the command above is PowerShell-only: what to run in cmd.exe instead. */
function startCommandNote(root, platform) {
  if (platform !== "win32" || !/[$`%]/.test(root)) return null;
  if (/%/.test(root)) return "This is for PowerShell. cmd.exe would expand the % in this path: run it in PowerShell.";
  return `This is for PowerShell. In cmd.exe: gnomon launch --dir "${root}"`;
}
function startPanel(d, nav) {
  const u = setupState();
  const p = P();
  const platform = S.meta.platform;
  if (!p) return h("div", { class: "panel" }, h("h2", { text: "Start working" }), h("p", { class: "empty", text: "No project is selected." }), nav(6, null));
  if (d.commands.launch === false) {
    return h("div", { class: "panel" }, h("h2", { text: "Start working" }),
      h("p", { class: "problem", text: "This build of the CLI has no `gnomon launch`. Update gnomon (`gnomon update`)." }), nav(6, null));
  }
  const cmd = startCommand(p.root, platform);
  const written = u.result && u.result.exit === 0;
  const scanned = u.doctor && u.doctor.doctor && u.doctor.doctor.schema === "gnomon.doctor/1" ? u.doctor.doctor : null;
  const status = written
    ? "Configured: setup wrote this project's .gnomon/ in step 6."
    : scanned && scanned.exit === 0
      ? "The scan in step 1 found nothing that needs attention: every role's model answers."
      : "Not confirmed yet: finish steps 1 to 6 first, or start anyway. When no model answers, `gnomon launch` offers the guided setup on the terminal before the session opens.";
  const field = h("input", { class: "field mono", id: "start-cmd", readonly: true, value: cmd, spellcheck: "false", autocomplete: "off", "aria-label": "Command to start gnomon in this project" });
  const said = h("p", { class: "muted small", role: "status", "aria-live": "polite" });
  const copy = async () => {
    stage({ text: cmd, manual: true, note: "Run this in a terminal: the dashboard does not open one." });
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(cmd);
      said.textContent = "Copied. Paste it into a terminal on this machine.";
    } catch {
      field.focus();
      field.select();
      said.textContent = "Selected: press Ctrl+C (Cmd+C on a Mac) to copy it.";
    }
  };
  return h("div", { class: "panel" },
    h("h2", { text: "Start working" }),
    h("p", { class: written || (scanned && scanned.exit === 0) ? "status" : "muted" }, written || (scanned && scanned.exit === 0) ? mark(true) : null, status),
    h("p", { class: "lede", text: "Open a terminal on this machine and run this. It opens gnomon's interactive loop in the project, under the surface you just reviewed." }),
    h("div", { class: "row end" },
      h("label", { class: "picker" }, "Command to start gnomon in this project", field),
      h("button", { type: "button", class: "btn primary", text: "Copy", "aria-describedby": "start-cmd", onClick: copy })),
    said,
    startCommandNote(p.root, platform) ? h("p", { class: "muted small", text: startCommandNote(p.root, platform) }) : null,
    h("p", { class: "muted small", text: "Later: `gnomon doctor` checks every role still answers; `gnomon setup` again changes the model." }),
    nav(6, null));
}


// ── 2a. Quick start ─────────────────────────────────────────────────────────
// The one-click local path: what this machine is, ONE model from the catalog
// for it, and a three-stage rail (engine, model, finish) that runs the same
// actions the full wizard does: setup.pull (confirmed, a download) and
// setup.apply (confirmed, the diff). "Let me choose" opens the full wizard.
// Any failure ends in the same three ordered ways out: Retry, Fall back (the
// next model that fits, or one on an engine that answers), Go back; the raw
// output sits folded under Details. Nothing here is a new authority: it is the
// wizard's own state (`u.doctor`, `u.plan`, `u.model`), driven in one go.
const QS_STAGES = ["Engine", "Model", "Finish"];
const FIT_TEXT = { fits: "fits", tight: "tight", over: "over", unknown: "size unknown" };
function qs() {
  const u = setupState();
  if (!u.qs) u.qs = { started: false, phase: "scan", rec: null, pick: null, tried: [], stage: 0, done: [false, false, false], fail: null, finished: null, note: "", busy: false };
  return u.qs;
}
const doctorOf = (r) => (r && !r.failed && r.available && r.doctor && r.doctor.schema === "gnomon.doctor/1" ? r.doctor : null);
const rawOutput = (r) => (r ? [r.stderr, r.output, r.json ? JSON.stringify(r.json, null, 2) : "", r.error].filter(Boolean).join("\n").trim() : "");
function qsFail(stageIx, why, raw, label) {
  const q = qs();
  q.phase = "failed";
  q.busy = false;
  q.fail = { stage: stageIx, label: label || QS_STAGES[stageIx] || "Scan", why, raw: raw || "" };
  render();
}
/** Models that could replace the failed one: not tried, not over, on an engine that answers. */
function qsFallbacks() {
  const q = qs();
  const u = setupState();
  const rts = (doctorOf(u.doctor) || {}).runtimes || [];
  const up = (id) => rts.some((r) => r.id === id && r.state === "serving");
  return (q.rec ? q.rec.options : []).filter((o) => !q.tried.includes(o.tag) && o.tag !== q.pick && o.fit !== "over" && (o.installed || (o.runtime === "ollama" && up("ollama"))));
}
async function qsScan() {
  const u = setupState();
  const q = qs();
  q.started = true;
  q.phase = "scan";
  q.fail = null;
  q.rec = null;
  render();
  const doc = await perform("doctor.scan", {});
  u.doctor = doc;
  if (!doctorOf(doc)) return qsFail(-1, doc && doc.available === false ? "This build of the CLI has no `gnomon doctor`." : whyOf(doc) || "The scan did not answer.", rawOutput(doc), "Scan");
  const plan = await perform("setup.plan", { choices: {} });
  u.plan = plan;
  const rep = report(plan);
  if (!rep || !rep.recommendation) return qsFail(-1, whyOf(plan) || "Setup did not recommend a model.", rawOutput(plan), "Recommendation");
  q.rec = rep.recommendation;
  q.pick = q.rec.top;
  q.tried = [];
  q.done = [false, false, false];
  q.phase = "ready";
  if (S.screen === "setup") render();
}
async function qsRun() {
  const u = setupState();
  const q = qs();
  const o = q.rec && q.rec.options.find((x) => x.tag === q.pick);
  if (!o) return;
  q.busy = true;
  q.fail = null;
  q.note = "";
  q.phase = "run";
  render();
  // 1. Engine: the server that will hold the model must answer on 127.0.0.1.
  // Re-probe once if the cached scan had no serving runtime, so clicking Retry
  // right after installing or starting Ollama/Augur works immediately.
  q.stage = 0;
  render();
  if (!q.done[0]) {
    let rt = ((doctorOf(u.doctor) || {}).runtimes || []).find((r) => r.id === o.runtime);
    if (!rt || rt.state !== "serving") {
      const freshDoc = await perform("doctor.scan", {});
      if (doctorOf(freshDoc)) u.doctor = freshDoc;
      rt = ((doctorOf(u.doctor) || {}).runtimes || []).find((r) => r.id === o.runtime);
    }
    if (!rt || rt.state !== "serving") {
      const label = rt ? rt.label : o.runtime;
      return qsFail(0, `${label} is not installed or running yet on 127.0.0.1${rt ? ":" + rt.port : ""}. Follow one of the 3 guided options below (install Ollama, switch to a cloud model, or connect Augur / llama.cpp), then click Retry.`, rt ? `${rt.url}\nstate: ${rt.state}${rt.why ? "\n" + rt.why : ""}` : "");
    }
    q.done[0] = true;
  }
  // 2. Model: installed needs nothing; otherwise the confirmed download.
  q.stage = 1;
  render();
  if (!q.done[1]) {
    if (!o.installed) {
      if (o.runtime !== "ollama") return qsFail(1, `${o.tag} is not loaded in its server, and only Ollama downloads from here. Load it in that server, then Retry.`, "");
      const r = await perform("setup.pull", { tag: o.tag }, { confirmLabel: `Download ${o.tag}`, details: pullDetails });
      if (!r) {
        q.phase = "ready";
        q.busy = false;
        q.note = "Cancelled: nothing was downloaded.";
        return render();
      }
      if (r.failed || !r.job) return qsFail(1, (r.error || whyOf(r) || "The download did not start.") + "", rawOutput(r));
      u.job = r.job;
      render();
      await pollJob();
      const res = u.job.result;
      if (!(res && res.pull && res.pull.status === "pulled")) {
        const why = (res && (res.why || (res.pull && res.pull.error))) || `The download ended with exit ${u.job.exit}.`;
        return qsFail(1, why, [...(u.job.progress || []), res ? JSON.stringify(res, null, 2) : ""].filter(Boolean).join("\n"));
      }
    }
    q.done[1] = true;
  }
  // 3. Finish: the diff, shown by the server's own confirmation, then written.
  q.stage = 2;
  u.model = o.tag;
  u.mode = "local";
  forgetFrom(3);
  render();
  const choices = { model: o.tag, mode: "local" };
  const r = await perform("setup.apply", { choices }, {
    title: "Write this change to .gnomon/?",
    confirmLabel: "Accept and write",
    details: (b) => (b.report && b.report.proposal && b.report.proposal.files.length
      ? h("div", null, b.report.proposal.files.map((f) => h("div", null, h("h3", { class: "mono", text: `${f.action === "create" ? "+ create" : "~ modify"} .gnomon/${f.path}` }), diffView(f.diff))))
      : h("p", { class: "muted small", text: "The surface already says this: only this machine's facts file is written." })),
  });
  if (!r) {
    q.phase = "ready";
    q.busy = false;
    q.note = "Cancelled: nothing was written to .gnomon/.";
    return render();
  }
  if (r.failed || r.exit !== 0) return qsFail(2, (r.json && (r.json.why || r.json.error)) || r.error || `setup exited ${r.exit}`, rawOutput(r));
  q.done[2] = true;
  q.finished = r;
  q.phase = "done";
  q.busy = false;
  u.result = r;
  try { S.meta = await api("/api/meta"); } catch { /* signed out */ }
  S.data = {};
  await load(true);
}
function qsRail() {
  const q = qs();
  const state = (i) => (q.done[i] ? "done" : q.fail && q.fail.stage === i ? "failed" : q.phase === "run" && q.stage === i ? "active" : "todo");
  return h("ol", { class: "rail", "aria-label": "Quick start stages" },
    QS_STAGES.map((label, i) => {
      const st = state(i);
      return h("li", { class: `rail-${st}`, "aria-current": st === "active" ? "step" : null },
        h("span", { class: "num" }, st === "done" ? icon(ICONS.check, 14) : String(i + 1)),
        h("span", null, label, h("span", { class: "sr-only", text: ` (${st === "todo" ? "not started" : st})` })));
    }));
}
function fitPill(o, measured) {
  const why = o.fit_why || "";
  const speed = measured && measured.genTps !== undefined ? `${measured.genTps.toFixed(1)} tok/s measured here` : null;
  return h("span", { class: `pill fit fit-${o.fit}`, ...hover(`${FIT_TEXT[o.fit] || o.fit}: ${why}${speed ? " · " + speed : ""}`) },
    h("span", { class: "fitdot" }), FIT_TEXT[o.fit] || o.fit, speed ? h("span", { class: "muted tiny", text: ` · ${speed}` }) : null,
    h("span", { class: "sr-only", text: `: ${why}` }));
}
function qsHardware(d) {
  const u = setupState();
  const doc = doctorOf(u.doctor);
  if (!doc) return null;
  const m = doc.machine || {};
  const gpus = (m.gpus || []).map((g) => h("span", { class: "chip" }, `${g.name}${g.memory_gib !== null && g.memory_gib !== undefined ? ` · ${g.memory_gib} GiB` : ""}`, g.unified ? h("span", { class: "pill outline", text: "unified memory" }) : null));
  const rts = (doc.runtimes || []).filter((r) => r.state === "serving").map((r) => h("span", { class: "chip" }, h("span", { class: "dot local" }), `${r.label} :${r.port}`));
  return h("div", { class: "hw" },
    h("div", { class: "hwrow" }, h("span", { class: "k", text: "This machine" }), h("span", { text: `${m.os || "?"} ${m.arch || ""} · ${m.cpu_count || "?"} cores · ${m.ram_gib ?? "?"} GiB RAM` })),
    gpus.length ? h("div", { class: "hwrow" }, h("span", { class: "k", text: "GPU" }), gpus) : null,
    h("div", { class: "hwrow" }, h("span", { class: "k", text: "Memory that bounds a model" }), h("span", { text: doc.memory ? doc.memory.label : "unknown" })),
    h("div", { class: "hwrow" }, h("span", { class: "k", text: "Model servers answering" }), rts.length ? rts : h("span", { class: "muted", text: "none on 127.0.0.1" })));
}
function noLocalRuntimeGuide(doc) {
  const u = setupState();
  const os = ((doc && doc.machine && doc.machine.os) || "").toLowerCase();
  const installInfo = os.includes("win")
    ? { label: "Windows", cmd: "winget install Ollama.Ollama", url: "https://ollama.com/download/windows" }
    : os.includes("darwin") || os.includes("mac")
      ? { label: "macOS", cmd: "brew install --cask ollama", url: "https://ollama.com/download/mac" }
      : { label: "Linux", cmd: "curl -fsSL https://ollama.com/install.sh | sh", url: "https://ollama.com/download/linux" };
  const copyBtn = h("button", {
    type: "button",
    class: "btn small",
    text: "Copy command",
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(installInfo.cmd);
        copyBtn.textContent = "Copied";
        setTimeout(() => { copyBtn.textContent = "Copy command"; }, 1500);
      } catch {
        // Ignore clipboard errors in restricted contexts.
      }
    },
  });
  const useCloud = () => {
    u.model = "";
    u.mode = "cloud";
    u.full = true;
    u.step = 4;
    forgetFrom(3);
    goSetup("step-4");
  };
  const useCustomLocal = () => {
    u.model = "";
    u.mode = "cloud";
    u.cloudForm.preset = "custom";
    u.cloudForm.url = "http://127.0.0.1:8000/v1/chat/completions";
    u.cloudForm.key_env = "";
    u.full = true;
    u.step = 4;
    forgetFrom(3);
    goSetup("step-4");
  };
  return h("div", { class: "runtime-guide", role: "region", "aria-label": "Choose how to run models" },
    h("h3", { text: "No local model runtime found yet — pick how you want to start" }),
    h("p", { class: "muted small", text: "Gnomon is the coding harness; it connects to either a local model runtime (free & private on this machine) or a cloud API (Claude, OpenAI, OpenCode Go). You do not need Ollama if you prefer cloud or another local server." }),
    h("div", { class: "guide-grid" },
      h("div", { class: "guide-card" },
        h("strong", { text: "Option 1 · Run locally with Ollama (free)" }),
        h("p", { class: "muted small", text: `Install Ollama for ${installInfo.label}, open it once, then click “Scan again”.` }),
        h("div", { class: "row" },
          h("code", { class: "mono small", text: installInfo.cmd }),
          copyBtn),
        h("div", { class: "row" },
          h("a", { class: "btn small", href: installInfo.url, target: "_blank", rel: "noopener noreferrer", text: `Download Ollama (${installInfo.label})` }),
          h("button", { type: "button", class: "btn small primary", text: "I installed it — Scan again", onClick: () => qsScan() }))),
      h("div", { class: "guide-card" },
        h("strong", { text: "Option 2 · Skip local, use Cloud right now" }),
        h("p", { class: "muted small", text: "No local install needed. Connect Anthropic Claude, OpenAI, or OpenCode Go in ~30 seconds." }),
        h("button", { type: "button", class: "btn primary", text: "Connect a Cloud Model →", onClick: useCloud })),
      h("div", { class: "guide-card" },
        h("strong", { text: "Option 3 · Already running Augur, llama.cpp, or vLLM?" }),
        h("p", { class: "muted small", text: "Point Gnomon at any OpenAI-compatible local or LAN GPU server (e.g. RTX 5090 Augur on :30255)." }),
        h("button", { type: "button", class: "btn", text: "Connect Custom Local Server →", onClick: useCustomLocal }))));
}
function quickPanel(d) {
  const u = setupState();
  const q = qs();
  const rec = q.rec;
  const o = rec && rec.options.find((x) => x.tag === q.pick);
  const doc = doctorOf(u.doctor);
  const hasServingLocal = Boolean(doc && (doc.runtimes || []).some((r) => r.state === "serving"));
  const sp = report(u.speed);
  const measured = o && sp && sp.speed && !sp.speed.error && !sp.speed.skipped && sp.local && sp.local.tag === o.tag ? sp.speed : null;
  const kids = [
    h("p", { class: "kicker", text: "Quick start · local or cloud" }),
    h("h2", { id: "qs-h", text: "Get a model running in under a minute" }),
    h("p", { class: "lede", text: "Scans this machine for local model servers (Ollama, Augur, llama.cpp), or lets you connect a cloud model directly. Every download and file write asks you first." }),
  ];
  if (q.phase === "scan") {
    kids.push(h("p", { class: "muted", role: "status", text: q.started ? `Scanning… (${commandFor("doctor.scan")}, then ${commandFor("setup.plan", { choices: {} })})` : "Ready to scan." }));
  }
  kids.push(qsHardware(d));
  if (q.phase === "ready" && doc && !hasServingLocal) {
    kids.push(noLocalRuntimeGuide(doc));
  }
  if (o) {
    const entry = o.catalog;
    kids.push(h("div", { class: "pick" },
      h("div", { class: "pickhead" },
        h("div", null, h("h3", { text: entry ? entry.name : o.tag }), h("span", { class: "muted small mono", text: `${o.tag} · ${o.runtime}` })),
        fitPill(o, measured)),
      h("p", { class: "muted small", text: [o.status, entry ? `${entry.tier} tier · ${entry.measured ? "measured by gnomon" : "not measured by gnomon"}` : "not in the catalog"].join(" · ") }),
      rec.why && rec.why[0] ? h("p", { class: "well", text: rec.why[0] }) : null,
      rec.catalog && rec.catalog.stale ? h("p", { class: "problem", text: rec.catalog.stale }) : null));
  } else if (rec) {
    kids.push(h("p", { class: "empty", text: "Nothing in the catalog fits this machine's memory. A cloud model can do the work: add one below, or choose in the full wizard." }));
  }
  if (q.phase !== "scan" && q.phase !== "done") kids.push(qsRail());
  if (q.note) kids.push(h("p", { class: "muted small", role: "status", text: q.note }));
  if (q.phase === "run") {
    kids.push(h("p", { class: "muted", role: "status", "aria-live": "polite", text: `${QS_STAGES[q.stage]}…` }));
    if (u.job && u.job.state === "running") kids.push(jobPanel(u.job));
  }
  if (q.phase === "failed" && q.fail) {
    const f = q.fail;
    const next = qsFallbacks()[0];
    kids.push(h("div", { class: "fail", role: "alert" },
      h("h3", { text: `${f.label} did not finish` }),
      h("p", { text: f.why }),
      h("p", { class: "muted small", text: "In order: try again, fall back, or go back. Nothing is changed by any of them until you confirm it." }),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn primary", text: "Retry", onClick: () => (f.stage < 0 ? qsScan() : qsRun()) }),
        f.stage >= 0
          ? h("button", {
            type: "button", class: "btn", disabled: next ? null : true,
            text: next ? `Fall back to ${next.tag}` : "Fall back",
            title: next ? `${next.tag} · ${next.fit}: ${next.fit_why}` : "No other model fits this machine on an engine that answers.",
            onClick: () => { q.tried.push(q.pick); q.pick = next.tag; q.done = [false, false, false]; q.fail = null; q.phase = "ready"; render(); },
          })
          : null,
        h("button", { type: "button", class: "btn", text: "Go back", onClick: () => { q.fail = null; q.phase = q.rec ? "ready" : "scan"; q.done = [false, false, false]; if (!q.rec) q.started = false; render(); } })),
      f.stage === 0 ? noLocalRuntimeGuide(doc) : null,
      f.raw ? h("details", { class: "details" }, h("summary", { text: "Details" }), h("pre", { class: "well", text: f.raw.slice(-4000) })) : null));
  }
  if (q.phase === "done" && q.finished) {
    const rep = q.finished.json;
    kids.push(h("div", { class: "done", role: "status" },
      h("p", { class: "status" }, mark(true), `Ready: ${q.pick} is set up for this project${rep && rep.surface_hash ? `. Surface ${rep.surface_hash.before ? short(rep.surface_hash.before) + " → " : ""}${short(rep.surface_hash.after)}` : ""}.`),
      h("p", { class: "muted small", text: "Commit .gnomon/ to carry it to another machine. The next launch asks you to trust the surface if it grants more than gnomon's defaults." }),
      h("div", { class: "row" },
        h("a", { class: "btn primary", href: `#/setup/${S.pid}/step-7` }, "Show the start command", icon(ICONS.arrow, 16)),
        h("a", { class: "btn", href: `#/governance/${S.pid}` }, "Trust and governance"))));
  }
  const actions = h("div", { class: "row" });
  if (q.phase === "ready" && o) {
    actions.append(h("button", {
      type: "button", class: "btn primary big", disabled: o.fit === "over" || q.busy ? true : null,
      text: o.installed ? `Set up ${o.tag}` : `Set up ${o.tag}${o.download_gb !== undefined ? ` (~${o.download_gb} GB download)` : ""}`,
      title: `asks you first · ${commandFor(o.installed ? "setup.apply" : "setup.pull", o.installed ? { choices: { model: o.tag, mode: "local" }, digest: "<digest>" } : { tag: o.tag })}`,
      onClick: () => qsRun(),
    }));
  }
  if (q.phase !== "done") {
    actions.append(h("button", { type: "button", class: "btn", text: "Let me choose", title: "The full seven-step wizard", disabled: q.busy ? true : null, onClick: () => { u.full = true; u.step = 1; goSetup("step-1"); } }));
    if (q.phase === "ready" || q.phase === "failed") actions.append(h("button", { type: "button", class: "btn", text: "Scan again", disabled: q.busy ? true : null, onClick: () => qsScan() }));
  }
  if (actions.children.length) kids.push(actions);
  return h("section", { class: "panel hero", "aria-labelledby": "qs-h" }, kids);
}
/** Setup's sub-state lives in the hash: #/setup/<project>/quick | step-N | init. */
function goSetup(sub) {
  const target = `#/setup/${S.pid || "-"}${sub ? "/" + sub : ""}`;
  if (location.hash === target) render();
  else location.hash = target;
}

// Cloud quick-add: a provider and its key, then one token through it. ───────
function cloudQuick(d) {
  const u = setupState();
  if (!u.cq) u.cq = { preset: "", plan: null, busy: false, added: null, tested: null };
  const c = u.cq;
  const preset = d.cloud_presets.find((p) => p.key === c.preset);
  const rep = report(c.plan);
  const cloud = rep && rep.cloud;
  const choices = () => {
    const x = { cloud_endpoint: preset.key, mode: u.model ? "hybrid" : "cloud" };
    if (preset.model) x.cloud_model = preset.model;
    if (u.model) { x.model = u.model; x.hybrid_control = "observe"; }
    return x;
  };
  const replan = async () => {
    c.busy = true;
    render();
    try { c.plan = await perform("setup.plan", { choices: { cloud_endpoint: preset.key, ...(preset.model ? { cloud_model: preset.model } : {}) } }); } finally { c.busy = false; render(); }
  };
  const add = async () => {
    c.busy = true;
    render();
    try {
      const r = await perform("setup.apply", { choices: choices() }, {
        title: "Write this change to .gnomon/?", confirmLabel: "Accept and write",
        details: (b) => (b.report && b.report.proposal && b.report.proposal.files.length
          ? h("div", null, b.report.proposal.files.map((f) => h("div", null, h("h3", { class: "mono", text: `${f.action === "create" ? "+ create" : "~ modify"} .gnomon/${f.path}` }), diffView(f.diff))))
          : null),
      });
      if (r && !r.failed && r.exit === 0) {
        c.added = r;
        try { S.meta = await api("/api/meta"); } catch { /* signed out */ }
        const keep = u.cq;
        S.data = {};
        await load(true);
        setupState().cq = keep;
        const t = await perform("endpoint.test", { endpoint: preset.key }, { confirmLabel: "Send one token" });
        if (t && !t.failed) c.tested = t;
      } else if (r) {
        c.added = { failed: true, error: (r.json && r.json.why) || r.error || `exit ${r.exit}` };
      }
    } finally { c.busy = false; render(); }
  };
  return h("section", { class: "panel", "aria-labelledby": "cq-h" },
    h("h2", { id: "cq-h", text: "Add a cloud model (optional)" }),
    h("p", { class: "lede", text: "Pick a provider, store its key (it goes to gnomon's key store on stdin and this page keeps no copy), then add it and send one token through it." }),
    h("div", { class: "row end" },
      h("label", { class: "picker" }, "Provider",
        h("select", { onChange: (e) => { c.preset = e.target.value; c.plan = null; c.added = null; c.tested = null; const p = d.cloud_presets.find((x) => x.key === c.preset); if (p) { void replan(); } else render(); } },
          h("option", { value: "", text: "Choose a provider", selected: !c.preset ? true : null }),
          d.cloud_presets.map((p) => h("option", { value: p.key, selected: p.key === c.preset ? true : null, text: `${p.note}${p.model ? " · " + p.model : ""}` }))))),
    c.preset && c.plan && !cloud ? h("p", { class: "problem", text: whyOf(c.plan) }) : null,
    cloud ? facts([["Endpoint", `${cloud.endpoint} · ${cloud.url}`], ["Model", cloud.model], ["Key", cloud.key_env ? `$${cloud.key_env} · ${cloud.key_held ? "held on this machine" : "not stored yet"}` : "none needed"]]) : null,
    cloud ? h("div", { class: "row" },
      cloud.key_env && !cloud.key_held
        ? actionButton("key.set", `Store the key for $${cloud.key_env}…`, { primary: true, params: { variable: cloud.key_env }, run: async () => {
          const r = await perform("key.set", { variable: cloud.key_env }, { secretLabel: `The key for $${cloud.key_env}`, confirmLabel: "Store key" });
          if (r && !r.failed && r.exit === 0) await replan();
        } })
        : h("button", { type: "button", class: "btn primary", disabled: c.busy || c.added && !c.added.failed ? true : null, text: "Add it to this project and test…", title: `asks you first · ${commandFor("setup.apply", { choices: choices(), digest: "<digest>" })}`, onClick: add })) : null,
    c.added && c.added.failed ? h("p", { class: "problem", role: "alert", text: c.added.error }) : null,
    c.added && !c.added.failed ? h("p", { class: "status", role: "status" }, mark(true), c.tested ? `Written, and ${preset ? preset.key : "the endpoint"} answered one token.` : "Written. The test did not run or did not answer: use the button under “What this project's surface declares now”.") : null);
}

// Add a project by path: open existing surface, follow out-of-tree, or init in-repo. ──
function projectPanel() {
  const u = setupState();
  if (!u.ip) u.ip = { dir: "", note: "", busy: false, hasSurface: false, canOpen: false };
  const ip = u.ip;
  const openExisting = async () => {
    const dir = ip.dir.trim();
    if (!dir) { ip.note = "Type or paste an absolute directory path first."; render(); return; }
    ip.busy = true;
    ip.note = "";
    render();
    try {
      const r = await api("/api/projects/open", { method: "POST", body: JSON.stringify({ dir }) });
      S.meta = await api("/api/meta");
      S.pid = r.project;
      S.data = {};
      S.setup = null;
      go("projects", r.project);
      await load(true);
    } catch (e) {
      ip.note = /has no \.gnomon/i.test(e.message)
        ? "No .gnomon/ or external surface found here yet. Click “Follow (no repo edits)…” to add it out-of-tree, or “Init .gnomon/…” to write inside the repo."
        : e.message;
    } finally { ip.busy = false; if (S.screen === "setup") render(); }
  };
  const run = async (external) => {
    const dir = ip.dir.trim();
    if (!dir) { ip.note = "Type or paste an absolute directory path first."; render(); return; }
    ip.busy = true;
    ip.note = "";
    render();
    try {
      const r = await perform(
        "init",
        external ? { dir, external: true } : { dir },
        external
          ? { noProject: true, title: "Follow this project with zero repo edits?", confirmLabel: "Create external surface & follow" }
          : { noProject: true, title: "Create .gnomon/ here?", confirmLabel: "Create .gnomon/" }
      );
      if (r && !r.failed && r.exit === 0) {
        ip.note = external
          ? `Following ${dir} out-of-tree (zero files written inside the repo).`
          : `Initialised .gnomon/ in ${dir}.`;
        try { S.meta = await api("/api/meta"); } catch { /* signed out */ }
        if (r.project) S.pid = r.project;
        S.data = {};
        S.setup = null;
        goSetup(null);
        await load(true);
      } else if (r) {
        const msg = (r.failed ? r.error : r.json && r.json.why) || `init exited ${r.exit}: ${(r.stderr || r.output || "").trim().split("\n").pop()}`;
        if (/already initialised/i.test(msg)) {
          ip.canOpen = true;
          ip.hasSurface = true;
          ip.note = "This folder already has a surface. Click “Follow / Open” to add it to the dashboard.";
        } else {
          ip.note = msg;
        }
      }
    } finally { ip.busy = false; if (S.screen === "setup") render(); }
  };
  const input = h("input", {
    class: "field mono",
    id: "init-dir",
    value: ip.dir,
    spellcheck: "false",
    autocomplete: "off",
    "aria-label": "Directory to open or initialise (an absolute path)",
    placeholder: "C:\\Users\\you\\Desktop\\my-project  or  /home/me/my-project",
    onInput: (e) => { ip.dir = e.target.value; ip.hasSurface = false; ip.canOpen = false; },
    onKeydown: (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (ip.canOpen) void openExisting();
        else void run(true);
      }
    },
  });
  const browse = async () => {
    ip.busy = true;
    ip.note = "Waiting for the native folder picker…";
    render();
    try {
      const res = await fetch("/api/pick-folder", {
        method: "POST",
        headers: { Authorization: `Bearer ${S.token}` },
        credentials: "omit",
      });
      const data = await res.json();
      if (data && data.path) {
        ip.dir = data.path;
        ip.hasSurface = Boolean(data.hasSurface);
        ip.canOpen = ip.hasSurface;
        ip.note = ip.hasSurface
          ? `Selected ${data.path} (surface found). Click “Follow / Open” to switch to it.`
          : `Selected ${data.path}. Click “Follow (no repo edits)…” or “Init .gnomon/…”.`;
      } else if (data && data.cancelled) {
        ip.note = "";
      } else {
        ip.note = (data && data.error) || "Folder picker unavailable on this machine; type or paste the path instead.";
      }
    } catch (e) {
      ip.note = `Could not open folder picker: ${e.message}`;
    } finally {
      ip.busy = false;
      if (S.screen === "setup") render();
    }
  };
  return h("section", { class: "panel", "aria-labelledby": "ip-h" },
    h("h2", { id: "ip-h", text: "Add a project by path" }),
    h("p", { class: "lede", text: "Paste any absolute folder path or browse for it: open an already-initialised project, follow an ungoverned repo with zero files written (--external), or create an in-repo .gnomon/. Writes always ask first." }),
    h("div", { class: "row end" },
      h("label", { class: "picker" }, "Project folder", input),
      h("button", { type: "button", class: "btn", text: "Browse folder…", disabled: ip.busy ? true : null, title: "Open native folder picker", onClick: browse }),
      h("button", { type: "button", class: `btn${ip.canOpen ? " primary" : ""}`, text: "Follow / Open", disabled: ip.busy ? true : null, title: "Open an existing .gnomon/ or external shadow surface", onClick: openExisting }),
      h("button", { type: "button", class: `btn${!ip.canOpen ? " primary" : ""}`, text: "Follow (no repo edits)…", disabled: ip.busy ? true : null, title: "asks you first · gnomon init --external --preset adaptive --dir <directory>", onClick: () => run(true) }),
      h("button", { type: "button", class: "btn", text: "Init .gnomon/…", disabled: ip.busy ? true : null, title: "asks you first · gnomon init --dir <directory>", onClick: () => run(false) })),
    ip.note ? h("p", { class: "muted small", role: "status", text: ip.note }) : null);
}

// Govern other agents: gnomon guard install for the harnesses found here. ───
function harnessPanel(d) {
  const rows = d.harnesses || [];
  const p = P();
  if (!p || !p.hasSurface) return null;
  const HNAME = { "claude-code": "Claude Code", opencode: "opencode", cursor: "Cursor", codex: "Codex", "qwen-code": "Qwen Code", copilot: "Copilot" };
  return h("section", { class: "panel", "aria-labelledby": "gh-h" },
    h("h2", { id: "gh-h", text: "Govern other coding agents here" }),
    h("p", { class: "lede", text: "gnomon guard puts this project's rules in front of another harness's tool calls. It writes that harness's own hook file, names the file before it does, and asks first." }),
    h("ul", { class: "harnesses" }, rows.map((r) => h("li", null,
      h("span", { class: "hname" }, h("strong", { text: HNAME[r.harness] || r.harness }), h("span", { class: "muted small", text: r.detected ? " · found in this project" : " · not found here" }), r.present ? h("span", { class: "pill outline", text: "hook file exists" }) : null),
      h("span", { class: "mono small muted", text: r.writes }),
      actionButton("guard.install", r.present ? "Update the hook…" : "Install the hook…", { params: { harness: r.harness }, primary: Boolean(r.detected && !r.present) })))));
}
function relTime(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}
function discoveredProjectsPanel(d) {
  const u = setupState();
  if (!u.disc) u.disc = { q: "", filter: "all", showAll: false, scanDir: "", busyPath: "", note: "" };
  const st = u.disc;
  if (d.scan_dir && !st.scanDir) st.scanDir = d.scan_dir;
  const rows = Array.isArray(d.discovered_projects) ? d.discovered_projects : [];
  const notFollowed = rows.filter((r) => !r.tracked_in_dashboard);
  const query = st.q.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (st.filter === "unfollowed" && r.tracked_in_dashboard) return false;
    if (st.filter === "governed" && !r.has_gnomon && !r.has_external_shadow) return false;
    if (st.filter === "following" && !r.tracked_in_dashboard) return false;
    if (query) {
      const hay = `${r.name} ${r.path} ${(r.sources || []).join(" ")}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  const LIMIT = 15;
  const visible = st.showAll ? filtered : filtered.slice(0, LIMIT);
  const refreshSetup = async () => {
    try { S.meta = await api("/api/meta"); } catch { /* signed out */ }
    await load(true);
  };
  const openProject = async (dir) => {
    st.busyPath = dir;
    st.note = "";
    render();
    try {
      const r = await api("/api/projects/open", { method: "POST", body: JSON.stringify({ dir }) });
      S.meta = await api("/api/meta");
      S.pid = r.project;
      S.data = {};
      st.note = `Now following ${r.name}.`;
      await load(true);
    } catch (e) {
      st.note = e.message;
    } finally {
      st.busyPath = "";
      if (S.screen === "setup") render();
    }
  };
  const initProject = async (dir, external) => {
    st.busyPath = dir;
    st.note = "";
    render();
    try {
      const r = await perform(
        "init",
        external ? { dir, external: true } : { dir },
        external
          ? { noProject: true, title: "Follow this project with zero repo edits?", confirmLabel: "Create external surface & follow" }
          : { noProject: true, title: "Create .gnomon/ in this repo?", confirmLabel: "Create .gnomon/" }
      );
      if (r && !r.failed && r.exit === 0) {
        st.note = external
          ? `Following ${dir} out-of-tree (zero files written in repo).`
          : `Initialised .gnomon/ in ${dir}.`;
        if (r.project) S.pid = r.project;
        S.data = {};
        await refreshSetup();
      } else if (r) {
        const msg = (r.failed ? r.error : r.json && r.json.why) || `init exited ${r.exit}: ${(r.stderr || r.output || "").trim().split("\n").pop()}`;
        st.note = msg;
      }
    } finally {
      st.busyPath = "";
      if (S.screen === "setup") render();
    }
  };
  const scanFolder = async () => {
    st.busyPath = "__scan__";
    st.note = "Waiting for the native folder picker…";
    render();
    try {
      const res = await fetch("/api/pick-folder", {
        method: "POST",
        headers: { Authorization: `Bearer ${S.token}` },
        credentials: "omit",
      });
      const data = await res.json();
      if (data && data.path) {
        st.scanDir = data.path;
        st.showAll = false;
        st.note = `Scanning ${data.path} alongside harness registries.`;
        S.data = {};
        await load(true);
      } else if (data && data.cancelled) {
        st.note = "";
      } else {
        st.note = (data && data.error) || "Folder picker unavailable on this machine.";
      }
    } catch (e) {
      st.note = `Could not open folder picker: ${e.message}`;
    } finally {
      st.busyPath = "";
      if (S.screen === "setup") render();
    }
  };
  const clearScanDir = async () => {
    st.scanDir = "";
    st.note = "";
    S.data = {};
    await load(true);
  };
  const filterBtn = (id, label) => h("button", {
    type: "button",
    class: "btn",
    "aria-pressed": st.filter === id ? "true" : "false",
    text: label,
    onClick: () => { st.filter = id; st.showAll = false; render(); },
  });
  return h("section", { class: "panel", "aria-labelledby": "disc-h" },
    h("div", { class: "sechead" },
      h("h2", { id: "disc-h", text: `Recently worked-on projects (${rows.length} found · ${notFollowed.length} not followed yet)` }),
      h("span", { class: "muted small", text: "Cursor, Claude Code, VS Code · ADR 0008 metadata-only" })),
    h("p", { class: "lede", text: "Sorted by most recent activity from harness registries (never reads transcripts or source files; never changes a repo without your confirmation)." }),
    h("div", { class: "row disc-controls" },
      h("input", {
        class: "field disc-search",
        type: "search",
        value: st.q,
        spellcheck: "false",
        autocomplete: "off",
        "aria-label": "Filter discovered projects by name, path or tool",
        placeholder: "Filter by name, path or tool…",
        onInput: (e) => { st.q = e.target.value; st.showAll = false; render(); },
      }),
      h("div", { class: "row disc-filters", role: "group", "aria-label": "Filter projects" },
        filterBtn("all", `All (${rows.length})`),
        filterBtn("unfollowed", `Not followed (${notFollowed.length})`),
        filterBtn("governed", "Governed"),
        filterBtn("following", "Following")),
      h("button", { type: "button", class: "btn", text: "Scan folder…", disabled: st.busyPath ? true : null, title: "Scan a parent folder (e.g. Desktop or dev) for git/gnomon projects", onClick: scanFolder }),
      st.scanDir ? h("button", { type: "button", class: "btn", text: `Clear scan: ${st.scanDir.split(/[\\/]/).pop() || st.scanDir} ×`, title: st.scanDir, onClick: clearScanDir }) : null),
    st.note ? h("p", { class: "muted small", role: "status", text: st.note }) : null,
    visible.length
      ? h("ul", { class: "harnesses" }, visible.map((r) => {
          const busy = st.busyPath === r.path;
          const rel = relTime(r.last_activity_at);
          const existing = S.meta.projects.find((x) => x.root.toLowerCase() === r.path.toLowerCase());
          const governed = r.has_gnomon || r.has_external_shadow;
          return h("li", null,
            h("span", { class: "hname" },
              h("strong", { text: r.name }),
              rel ? h("span", { class: "pill outline", title: r.last_activity_at, text: rel }) : null,
              (r.sources || []).map((src) => h("span", { class: "pill outline", text: src })),
              r.has_git ? h("span", { class: "pill outline", text: "git" }) : null,
              r.tracked_in_dashboard
                ? h("span", { class: "chip", text: "following" })
                : governed
                  ? h("span", { class: "chip", text: r.has_gnomon ? "governed" : "external shadow" })
                  : h("span", { class: "chip bad", text: "ungoverned" })),
            h("span", { class: "mono small muted", text: r.path }),
            h("span", { class: "disc-actions" },
              r.tracked_in_dashboard && existing
                ? [
                    h("button", { type: "button", class: "btn", text: "Open", onClick: () => go("projects", existing.id) }),
                    h("button", {
                      type: "button",
                      class: "btn primary",
                      disabled: S.auditRun[existing.id]?.running ? true : null,
                      title: "Open Governance and run 1-click read-only audit (5 checks, $0)",
                      text: S.auditRun[existing.id]?.running ? `Auditing (${S.auditRun[existing.id].step}/${S.auditRun[existing.id].total})…` : "Audit",
                      onClick: () => {
                        go("governance", existing.id);
                        void runOneClickAudit(existing.id);
                      },
                    }),
                  ]
                : governed
                  ? h("button", { type: "button", class: "btn primary", disabled: busy ? true : null, text: busy ? "Opening…" : "Follow", onClick: () => openProject(r.path) })
                  : [
                      h("button", { type: "button", class: "btn primary", disabled: busy ? true : null, title: `asks you first · ${commandFor("init", { dir: r.path, external: true })}`, text: busy ? "Working…" : "Follow (no repo edits)…", onClick: () => initProject(r.path, true) }),
                      h("button", { type: "button", class: "btn", disabled: busy ? true : null, title: `asks you first · ${commandFor("init", { dir: r.path })}`, text: "Init .gnomon/…", onClick: () => initProject(r.path, false) }),
                    ]));
        }))
      : h("p", { class: "empty", text: rows.length ? "No projects match the current filter." : "No projects found in Cursor, Claude Code, or VS Code registries yet. Use “Scan folder…” above or “Add a project” below." }),
    filtered.length > LIMIT
      ? h("div", { class: "row" },
          h("button", {
            type: "button",
            class: "btn",
            text: st.showAll ? "Show fewer" : `Show all (${filtered.length})`,
            onClick: () => { st.showAll = !st.showAll; render(); },
          }))
      : null);
}

// ── 3. Session ──────────────────────────────────────────────────────────────
function niceStep(total) {
  const raw = total / 8;
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 0.001))));
  return [1, 2, 5, 10].map((m) => m * p).find((x) => x >= raw) || raw;
}
function sessionScreen(d) {
  const { list, detail } = d;
  if (!list.trails.length) {
    return [header("Session · flight recorder", "No sessions recorded yet", "Turns, tool calls and policy decisions appear here once this project's [audit] trail is on and a session runs: `[audit] enabled = true` in .gnomon/config.toml.")];
  }
  const t = detail;
  const picker = h("label", { class: "picker" }, "Trail",
    h("select", { onChange: (e) => go("session", S.pid, e.target.value) },
      list.trails.map((x) => h("option", { value: x.name, selected: x.name === t.name, text: `${when(x.started)} · ${x.mode} · ${plural(x.turns, "turn")}, ${plural(x.tool_calls, "call")}${x.opening ? " · " + x.opening : ""}` }))));
  const refusals = t.events.filter((e) => e.kind === "tool_call" && e.bucket === "refusal").length + t.events.filter((e) => e.kind === "guard" && e.decision !== "allow").length;
  const moved = t.surface_hash && t.current_surface_hash && t.surface_hash !== t.current_surface_hash;
  return [
    header("Session · flight recorder", `${t.mode} session · ${when(t.started)}`, null),
    h("div", { class: "row" }, picker),
    h("div", { class: "row" },
      h("span", { class: "pill outline" }, "Surface ", h("span", { class: "mono", text: short(t.surface_hash) }), moved ? h("span", { class: "muted", text: " · not the current surface" }) : null),
      t.harness ? h("span", { class: "pill outline" }, "Harness ", h("span", { class: "mono", text: t.harness })) : null,
      h("span", { class: "pill outline" }, mark(t.sealed), t.sealed ? "sealed with session_end" : "not sealed: truncated, or the run was killed"),
      h("span", { class: "pill outline", text: `${plural(t.records, "record")} · ${plural(refusals, "refusal")}` }),
      t.unreadable ? h("span", { class: "pill outline bad", text: `${t.unreadable} unreadable line(s)` }) : null),
    t.engine_hud ? h("div", { class: "row" },
      t.engine_hud.mean_decode_tps != null ? h("span", { class: "pill outline", text: `Decode ${t.engine_hud.mean_decode_tps} tok/s` }) : null,
      t.engine_hud.mean_cache_hit != null ? h("span", { class: "pill outline", text: `Cache hit ${(t.engine_hud.mean_cache_hit * 100).toFixed(1)}%` }) : null,
      t.engine_hud.max_kv_pct != null ? h("span", { class: "pill outline", text: `Peak KV ${t.engine_hud.max_kv_pct}%` }) : null,
      t.engine_hud.total_prompt_Lt > 0 ? h("span", { class: "pill outline", text: `Uncached prefill Ut ${t.engine_hud.uncached_prefill_Ut.toLocaleString()} / ${t.engine_hud.total_prompt_Lt.toLocaleString()} tok` }) : null,
      t.engine_hud.max_queue_depth != null && t.engine_hud.max_queue_depth > 0 ? h("span", { class: "pill outline", text: `Peak queue ${t.engine_hud.max_queue_depth}` }) : null,
      t.engine_hud.escalations > 0 ? h("span", { class: "pill outline", text: `Escalations ${t.engine_hud.escalations}` }) : null,
      t.engine_hud.queue_bursts > 0 ? h("span", { class: "pill outline", text: `Queue bursts ${t.engine_hud.queue_bursts}` }) : null) : null,
    timelinePanel(t),
    h("section", { class: "twocol", "aria-live": "polite" }, detailPanel(t), endPanel(t)),
    stepsList(t),
  ];
}
function segmentsOf(t) {
  // Runs of consecutive tool calls by one role. A call's record is written when
  // it ends, so a run starts where the record before it ended.
  const segs = [];
  let prevT = 0;
  let cur = null;
  for (const e of t.events) {
    if (e.kind === "tool_call") {
      if (!cur || cur.role !== e.role) {
        cur = { id: `s${e.seq}`, role: e.role, a: prevT ?? 0, b: e.t ?? prevT, calls: [] };
        segs.push(cur);
      }
      cur.calls.push(e);
      cur.b = e.t ?? cur.b;
    } else if (e.kind === "turn" || e.kind === "chain_stage") {
      cur = null;
    }
    if (e.t !== null && e.t !== undefined) prevT = e.t;
  }
  for (const g of segs) {
    const counts = {};
    for (const c of g.calls) counts[c.tool || c.kind] = (counts[c.tool || c.kind] || 0) + 1;
    g.label = Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(" · ");
    g.steps = g.calls.map((c) => c.seq);
  }
  return segs;
}
function pinsOf(t) {
  return t.events
    .filter((e) => (e.kind === "tool_call" && e.bucket === "refusal") || e.kind === "guard" || (e.kind === "approval" && e.decision))
    .map((e) => ({
      id: `g${e.seq}`, role: e.role, t: e.t ?? 0, e,
      refused: e.kind === "approval" ? e.decision !== "approved" : e.kind === "guard" ? e.decision !== "allow" : true,
      steps: [e.seq],
    }));
}
function timelinePanel(t) {
  const total = Math.max(t.duration_s || 0, ...t.events.map((e) => e.t || 0), 1);
  const at = (x) => `${Math.min(100, Math.max(0, ((x || 0) / total) * 100)).toFixed(2)}%`;
  const step = niceStep(total);
  const ticks = [];
  for (let x = 0; x <= total + 1e-9; x += step) ticks.push(x);
  const segs = segmentsOf(t);
  const pins = pinsOf(t);
  const select = (id) => () => { S.sel = S.sel === id ? null : id; render(); };
  const laneRow = (lane) => {
    const mine = segs.filter((g) => g.role === lane.role);
    const minePins = pins.filter((g) => g.role === lane.role);
    const tokens = !lane.turns ? "no turn record of its own" : lane.tokens_in === null && lane.tokens_out === null ? "tokens unmetered" : `${compact((lane.tokens_in || 0) + (lane.tokens_out || 0))} tokens`;
    return h("div", { class: "lanerow" },
      h("div", { class: "lanehead" },
        h("span", { class: "name" }, h("span", { class: `dot ${lane.locality}` }), `${lane.role} · ${lane.locality}`),
        h("span", { class: "sub", text: `${lane.model || "model not recorded"}${lane.endpoint ? " · " + lane.endpoint : ""}${lane.from === "surface" ? " (per the current surface)" : ""}` }),
        h("span", { class: "tiny", text: `${tokens} · ${plural(lane.tool_calls, "tool call")}` })),
      h("div", { class: "track" },
        ticks.map((x) => h("span", { class: "gridline", "aria-hidden": "true", style: { left: at(x) } })),
        mine.map((g) => h("button", {
          type: "button", class: `seg ${lane.locality}`, "aria-pressed": S.sel === g.id ? "true" : "false",
          "aria-label": `${lane.role}: ${g.label}, ${secs(g.a)} to ${secs(g.b)}`,
          style: { left: at(g.a), width: `max(28px, calc(${at(g.b - g.a)}))` },
          onClick: select(g.id),
        }, g.label)),
        minePins.map((g) => [
          h("span", { class: `pinline ${g.refused ? "refused" : "allowed"}`, "aria-hidden": "true", style: { left: at(g.t) } }),
          h("button", {
            type: "button", class: "pin", "aria-pressed": S.sel === g.id ? "true" : "false",
            "aria-label": `${g.refused ? "Refused" : "Allowed"}: ${g.e.tool || g.e.kind} ${g.e.target || ""}, at ${secs(g.t)}`,
            style: { left: at(g.t) }, onClick: select(g.id),
          }, h("span", { class: `disc ${g.refused ? "refused" : "allowed"}` }, mark(!g.refused))),
        ])));
  };
  return h("section", { class: "panel", "aria-labelledby": "tl-h" },
    h("div", { class: "sechead" }, h("h2", { id: "tl-h", text: `Timeline · ${secs(total)}` }), h("span", { class: "muted small", text: "Choose a block or a marker to see what happened" })),
    t.lanes.length
      ? h("div", { class: "scrollx" }, h("div", { class: "timeline" },
        h("div", { class: "lanerow" }, h("div", { class: "lanehead" }), h("div", { class: "axis", "aria-hidden": "true" }, ticks.map((x) => h("span", { style: { left: at(x) }, text: step >= 1 ? `${Math.round(x)} s` : secs(x) })))),
        t.lanes.map(laneRow)))
      : h("p", { class: "empty", text: "No role acted in this trail: it records a governance command, not a working session." }),
    h("div", { class: "legend" },
      h("span", null, h("span", { class: "sw cloud" }), "cloud model"),
      h("span", null, h("span", { class: "sw local" }), "local model"),
      h("span", null, mark(false), "refused (rule, gate or a person)"),
      h("span", null, mark(true), "approved / allowed"),
      h("span", { text: "Blocks: consecutive tool calls by one role" })));
}
function detailPanel(t) {
  const segs = segmentsOf(t);
  const pins = pinsOf(t);
  const sel = segs.find((g) => g.id === S.sel) || pins.find((g) => g.id === S.sel) || pins.find((g) => g.refused) || segs[0];
  if (!sel) return h("div", { class: "panel" }, h("h2", { text: "Nothing to inspect" }), h("p", { class: "muted", text: "This trail has no tool calls or decisions." }));
  if (sel.calls) {
    return h("div", { class: "panel" },
      h("div", null, h("span", { class: "muted small", text: `${sel.role} · +${secs(sel.a)} to +${secs(sel.b)}` }), h("h2", { text: sel.label })),
      h("ul", { class: "clauses" }, sel.calls.map((c) => h("li", null,
        h("span", { class: "c" }, h("span", { class: "chip", text: c.tool }), h("span", { class: "mono small", text: c.target || c.summary })),
        h("span", { class: `f ${outcomeClass(c)}`, text: outcomeText(c) })))),
      h("p", { class: "muted small", text: "Tokens are metered per turn, not per tool call, so this block carries none of its own." }));
  }
  const e = sel.e;
  const idx = t.events.indexOf(e);
  const next = t.events.slice(idx + 1).find((x) => x.kind === "tool_call" || x.kind === "turn");
  return h("div", { class: "panel" },
    h("div", null, h("span", { class: "muted small", text: `${e.kind === "approval" ? "Approval" : e.kind === "guard" ? "Guard decision" : "Policy decision"} · ${e.role || "–"} · +${secs(e.t)}` }),
      h("h2", { text: `${sel.refused ? "Refused" : "Approved"}: ${e.tool || e.kind}` })),
    h("dl", { class: "stack" },
      h("div", null, h("dt", { text: "Call" }), h("dd", { class: "well", text: `${e.tool || ""} ${e.target || e.summary || ""}`.trim() || "–" })),
      h("div", null, h("dt", { text: "Rule" }), h("dd", { class: "well", text: e.rule ? `${e.rule}${e.pattern ? ` (${e.pattern})` : ""}` : e.kind === "approval" ? `approval gate · decided by ${e.by || "–"}` : "no rule named in the record" })),
      h("div", null, h("dt", { text: "Recorded" }), h("dd", { class: sel.refused ? "bad" : "ok", text: e.kind === "approval" ? e.decision : `${e.summary || e.decision || ""}${e.bucket ? ` · bucket ${e.bucket}` : ""}${e.code !== null && e.code !== undefined ? `, code ${e.code}` : ""}` })),
      h("div", null, h("dt", { text: "What happened next" }), h("dd", { text: next ? `${next.kind === "turn" ? "the turn ended" : `${next.role} · ${next.tool} ${next.target || ""}`} (+${secs(next.t)})` : "nothing after it in this trail" }))),
    h("div", { class: "row" }, e.tool && e.role
      ? plainCommand("Ask the guard again", `gnomon guard --role ${e.role} --tool ${e.tool} --input '{…}'`, "Planned. `gnomon guard` decides one call by this surface's rules; the dashboard will run it from here in a later PR.")
      : null));
}
const outcomeText = (e) => {
  if (e.kind === "approval") return `${e.decision} by ${e.by}`;
  if (e.kind === "guard") return `${e.decision}${e.rule ? " · " + e.rule : ""}`;
  if (e.kind === "turn") return `${e.stop_reason} · ${e.bucket}`;
  if (e.kind === "chain_stage") return `stage ${e.stage}/${e.of} · ${e.stop_reason || e.bucket}`;
  if (e.kind === "check") return `exit ${e.exit}`;
  if (e.bucket === "refusal") return `refused${e.rule ? " · " + e.rule : ""}`;
  return e.bucket ? `${e.bucket}${e.code ? " · " + e.code : ""}` : e.kind;
};
const outcomeClass = (e) =>
  (e.kind === "approval" && e.decision !== "approved") || e.bucket === "refusal" || (e.kind === "guard" && e.decision !== "allow") ? "bad"
    : e.bucket === "result" || e.decision === "approved" || e.decision === "allow" ? "ok" : "muted";
function endPanel(t) {
  const turns = t.turns;
  const L = turns.filter((x) => x.locality === "local").reduce((n, x) => n + (x.tokens_in || 0) + (x.tokens_out || 0), 0);
  const C = turns.filter((x) => x.locality === "cloud").reduce((n, x) => n + (x.tokens_in || 0) + (x.tokens_out || 0), 0);
  const v = S.verify[`${S.pid}:${t.name}`];
  const vt = v?.trails?.[0];
  return h("div", { class: "panel" },
    h("h2", { text: t.end ? "How the session ended" : "What this trail records" }),
    t.end
      ? facts([
        ["Stop reason", h("span", { class: "mono", text: t.end.stop_reason || "–" })],
        ["Bucket", h("span", null, h("span", { class: "mono", text: t.end.bucket || "–" }), t.end.code !== null ? ` (exit ${t.end.code})` : "")],
        ["Turns", fmtN(turns.length)],
        ["Session time", secs(t.duration_s)],
        ["Tokens", turns.some((x) => x.tokens_in !== null || x.tokens_out !== null) ? `${compact(L)} local · ${compact(C)} cloud` : "unmetered"],
        ["Spend", "not recorded"],
      ])
      : facts(Object.entries(t.kinds).map(([k, n]) => [k, fmtN(n)])),
    t.end ? h("p", { class: "muted small", text: "The bucket and the stop reason are kept side by side, never folded into one score: a turn can answer and still carry a refusal on the way." }) : null,
    t.end && L + C ? h("div", null, h("div", { class: "splitlegend" }, h("span", { text: `Local ${compact(L)} · ${pct(L, L + C)}%` }), h("span", { text: `Cloud ${compact(C)} · ${pct(C, L + C)}%` })), split(L, C)) : null,
    h("div", { class: "cardfoot" },
      h("button", { type: "button", class: "btn primary", text: "Verify this trail", onClick: () => verifyNow(t.name) }),
      plainCommand("List trail files", "gnomon audit show", "Lists this project's trail files. The steps below are this trail's records; run it in a terminal.")),
    vt ? h("p", { class: "status" }, mark(vt.ok && vt.sealed),
      h("span", { text: `${vt.ok ? "Chain intact" : `Chain BROKEN at seq ${vt.broken.join(", ")}`}: ${vt.records} records${vt.sealed ? ", sealed" : ", NOT sealed"}. Anchor: ${vt.attestation ? vt.attestation.status : "not checked"}${vt.attestation && !vt.attestation.declared ? " (no [audit.attest] signer declared, so a full re-chain would pass)" : ""}.` })) : null);
}
function stepsList(t) {
  const segs = segmentsOf(t);
  const pins = pinsOf(t);
  const sel = segs.find((g) => g.id === S.sel) || pins.find((g) => g.id === S.sel);
  const inSel = (seq) => Boolean(sel && sel.steps.includes(seq));
  const owner = (seq) => (pins.find((g) => g.steps.includes(seq)) || segs.find((g) => g.steps.includes(seq)))?.id;
  const all = t.events;
  const showAll = S.open[`steps:${t.name}`];
  const shown = showAll ? all : all.slice(0, 300);
  const laneOf = (role) => t.lanes.find((l) => l.role === role);
  return h("section", { "aria-labelledby": "steps-h" },
    h("div", { class: "sechead" }, h("h2", { id: "steps-h", text: `The ${plural(all.length, "record")}` }), h("span", { class: "muted small", text: "Times from the session start. Metadata only: prompt and output text are not shown." })),
    h("ol", { class: "steps" }, shown.map((e) => h("li", null, h("button", {
      type: "button", class: `steprow${inSel(e.seq) ? " sel" : ""}`,
      onClick: () => { const id = owner(e.seq); if (id) { S.sel = id; render(); } },
    },
    h("span", { class: "n", text: `#${e.seq}` }),
    h("span", { class: "t", text: e.t === null ? "–" : `+${secs(e.t)}` }),
    h("span", { class: "lane" }, h("span", { class: `dot ${laneOf(e.role)?.locality || "unknown"}` }), e.role || "–"),
    h("span", { class: "chip", text: e.kind === "tool_call" ? e.tool : e.kind }),
    h("span", { class: "what", text: e.kind === "turn" ? `${e.model || ""} · ${e.tokens_in ?? "?"} in / ${e.tokens_out ?? "?"} out · ${ms(e.duration_ms)}` : e.target || e.summary || "" }),
    h("span", { class: `out ${outcomeClass(e)}`, text: outcomeText(e) }))))),
    all.length > shown.length ? h("button", { type: "button", class: "btn", text: `Show all ${fmtN(all.length)}`, onClick: () => { S.open[`steps:${t.name}`] = true; render(); } }) : null);
}

// ── 4. Governance ───────────────────────────────────────────────────────────
const RULE_TEXT = {
  tools: "The role was not given this tool",
  malformed: "Arguments that are not the tool's",
  bash_deny: "Commands no role may run",
  bash_allow: "Only the listed commands",
  sudo: "No sudo on the host",
  sandbox: "Stay inside the workspace",
  surface: "Nobody edits .gnomon/",
  record: "Nobody writes gnomon's own records",
  write_allow: "Writes only where the role may",
  network: "No network from tools",
  url: "Only public http(s) URLs",
  approval: "The approval gate asks a person",
};
function governanceScreen(d) {
  const max = Math.max(1, ...d.rules.map((r) => r.refused + r.asked), d.unnamed.count);
  const ruleRow = (key, name, cfg, n, nText, examples) => {
    const open = Boolean(S.open[`rule:${key}`]);
    return h("div", null,
      h("button", { type: "button", class: "rulebtn", "aria-expanded": open ? "true" : "false", onClick: () => { S.open[`rule:${key}`] = !open; render(); } },
        h("span", { class: "name" }, h("span", null, name, key === "unnamed" ? null : [" ", h("span", { class: "chip", text: key })]), h("span", { class: "cfg", text: cfg || "fixed by gnomon" })),
        h("span", { class: "count" }, h("span", { class: "meter", "aria-hidden": "true" }, h("span", { style: { width: `${(n / max) * 100}%` } })), h("span", { text: nText }))),
      open ? h("div", { class: "ruledetail" },
        examples.length
          ? h("ul", null, examples.map((x) => h("li", { text: `${x.role || "–"} · ${x.tool} ${x.target || x.summary}   (${x.trail}:${x.seq}${x.source === "guard" ? ", gnomon guard" : ""})` })))
          : h("p", { class: "muted small", text: "Nothing refused under this rule in this project's records." })) : null);
  };
  const totalRefused = d.rules.reduce((n, r) => n + r.refused + r.asked, 0);
  const v = S.verify[`${S.pid}:*`];
  const a = d.audit;
  return [
    header("Governance", "What the policy allowed, and what it stopped",
      "gnomon's tools check every call against the rules in .gnomon/ before it runs, gnomon guard asks the same of another harness, and gnomon check judges a change afterwards. All three write to the hash-chained trail this page reads.",
      h("a", { class: "btn big primary", href: "#run-h", text: "Check a change" })),
    checkPanel(),
    posturePanel(d),
    h("section", { "aria-labelledby": "map-h" },
      h("div", { class: "sechead" }, h("h2", { id: "map-h", text: "The policy, and what each rule stopped" }),
        h("span", { class: "muted small", text: `${fmtN(totalRefused)} refused by a named rule · ${fmtN(d.unnamed.count)} with none named · ${fmtN(d.approvals.approved)} approved, ${fmtN(d.approvals.declined)} declined at the gate` })),
      h("div", { class: "rules" },
        d.rules.map((r) => ruleRow(r.rule, RULE_TEXT[r.rule] || r.rule, r.declared.join(" · "), r.refused + r.asked,
          r.refused + r.asked ? `${fmtN(r.refused)} refused${r.asked ? ` · ${fmtN(r.asked)} asked` : ""}` : "nothing refused", r.examples)),
        ruleRow("unnamed", "Refused, no published rule names it", "a person saying no at the approval gate, a delegation outside task_allow, a sub-turn that ended refused", d.unnamed.count,
          d.unnamed.count ? `${fmtN(d.unnamed.count)} refused` : "none", d.unnamed.examples)),
      h("p", { class: "muted small", text: "Rule names are the published set (CONTRACTS §10), read off each refusal's record. A refusal no published rule names is counted apart, never guessed into one." })),
    h("div", { class: "twocol" },
      h("section", { class: "panel", "aria-labelledby": "chain-h" },
        h("h2", { id: "chain-h", text: "Audit chain" }),
        h("p", { class: "muted small", text: `${a.enabled ? "Recording" : "Off in this surface"} · ${plural(a.trails, "trail")}, ${plural(a.records, "record")} in ${a.dir} · ${a.attest_declared ? "an [audit.attest] signer is declared" : "no external attestation declared"}` }),
        v
          ? h("p", { class: "status" }, mark(v.exit === 0), h("span", { text: verifySummary(v) + (v.trails.some((x) => !x.sealed) ? ". An unsealed trail was cut short or killed; the chain cannot tell which." : "") }))
          : h("p", { class: "muted", text: "Not verified in this tab yet." }),
        a.newest ? h("div", { class: "chain", role: "list", "aria-label": `Last records of ${a.newest.name}` },
          a.newest.tail.map((c) => h("span", { class: "link", role: "listitem" }, h("span", { text: `#${c.seq} ${c.kind}` }), h("span", { class: "h", text: c.hash ? short(c.hash) : "unchained" })))) : null,
        h("p", { class: "muted small", text: "Each record carries the hash of the one before it, so an edit, deletion or reordering breaks the chain. Known limit: rewriting and re-chaining every record passes this check; an [audit.attest] signer catches that." }),
        h("div", { class: "row" },
          h("button", { type: "button", class: "btn primary", text: v ? "Verify again" : "Verify chain", onClick: () => verifyNow() }),
          h("a", { class: "btn", href: `#/session/${S.pid}` }, "Open the timeline"))),
      trustPanel(d.trust)),
    h("section", { "aria-labelledby": "chk-h" },
      h("div", { class: "sechead" }, h("h2", { id: "chk-h", text: "Check verdicts" }), h("span", { class: "muted small", text: "`gnomon check` on changes another harness made; exit 0 held, 2 a check failed, 10 no verdict" })),
      d.checks.length
        ? h("ul", { class: "clauses" }, d.checks.map((c) => h("li", null,
          h("span", { class: "c" },
            h("span", null, h("strong", { class: c.exit === 0 ? "ok" : c.exit === 2 ? "bad" : "muted", text: c.exit === 0 ? "held" : c.exit === 2 ? "a check failed" : "no verdict" }), ` · exit ${c.exit} · role ${c.role || "–"}`),
            h("span", { class: "muted small mono", text: `${c.base_given || short(c.base)} → ${c.head === "worktree" ? "worktree" : short(c.head)} · ${when(c.ts)}` })),
          h("span", { class: "verdicts" }, c.checks.map((k) => h("span", { class: `chip ${k.status === "pass" ? "ok" : k.status === "fail" || k.status === "error" ? "bad" : "muted"}`, title: k.reason || "", text: `${k.id}: ${k.status}` }))))))
        : h("p", { class: "empty", text: "No `gnomon check` verdicts recorded in this project." })),
    h("section", { "aria-labelledby": "guard-h" },
      h("h2", { id: "guard-h", text: "Guard another coding agent" }),
      h("p", { class: "lede", text: "gnomon guard decides another harness's tool calls against this same policy, before they run. Each button asks first and writes that harness's hook file." }),
      h("div", { class: "row" },
        ["claude-code", "opencode", "cursor", "codex", "qwen-code", "copilot"].map((x) =>
          actionButton("guard.install", { "claude-code": "Claude Code", opencode: "OpenCode", cursor: "Cursor", codex: "Codex", "qwen-code": "Qwen Code", copilot: "Copilot" }[x], { fill: { harness: x } })))),
  ];
}
function posturePanel(d) {
  const pid = S.pid;
  const bag = S.posture[pid] || {};
  const mcp = d.mcp_servers || [];
  const proxies = d.proxy_endpoints || [];
  const runBtn = (action, label) => h("button", {
    type: "button",
    class: "btn",
    text: label,
    onClick: () => runPosture(action, pid),
  });
  return h("section", { class: "panel", "aria-labelledby": "posture-h" },
    h("h2", { id: "posture-h", text: "Security, compliance & posture" }),
    h("p", { class: "muted small", text: "Read-only checks run against this project (chaos runs in an isolated scratch directory). Declared MCP servers and loopback proxy endpoints are read straight from .gnomon/." }),
    h("div", { class: "twocol" },
      h("div", null,
        h("h3", { text: "Declared MCP servers" }),
        mcp.length
          ? h("div", { class: "tablebox" }, h("table", null,
            h("thead", null, h("tr", null, ["Server", "Transport", "Target"].map((x) => h("th", { scope: "col", text: x })))),
            h("tbody", null, mcp.map((m) => h("tr", null,
              h("th", { scope: "row", text: m.name }),
              h("td", { text: m.transport }),
              h("td", { class: "mono small", text: m.url || m.command || "–" }))))))
          : h("p", { class: "muted small", text: "No MCP servers declared in tools.toml." })),
      h("div", null,
        h("h3", { text: "Loopback proxy endpoints" }),
        proxies.length
          ? h("div", { class: "tablebox" }, h("table", null,
            h("thead", null, h("tr", null, ["Endpoint", "URL", "Region"].map((x) => h("th", { scope: "col", text: x })))),
            h("tbody", null, proxies.map((ep) => h("tr", null,
              h("th", { scope: "row", text: ep.name }),
              h("td", { class: "mono small", text: ep.url }),
              h("td", { text: ep.region || "undeclared" }))))))
          : h("p", { class: "muted small", text: "No endpoints declare proxy = true." }))),
    h("div", { class: "row" },
      h("button", {
        type: "button",
        class: "btn primary",
        disabled: S.auditRun[S.pid]?.running ? true : null,
        title: "Runs audit verify, security tests, compliance, dataflow and chaos sequentially (read-only, $0)",
        text: S.auditRun[S.pid]?.running ? `Auditing (${S.auditRun[S.pid].step}/${S.auditRun[S.pid].total})…` : "Run 1-click audit",
        onClick: () => runOneClickAudit(S.pid),
      }),
      runBtn("security.test", "Run security tests"),
      runBtn("compliance.run", "Run compliance"),
      runBtn("dataflow.run", "Inspect dataflow"),
      runBtn("chaos.run", "Run chaos suite")),
    oneClickAuditPanel(S.pid, false),
    Array.isArray(d.audit_findings)
      ? h("div", { class: "panel sunk", style: { marginTop: "12px" } },
          h("div", { class: "sechead" },
            h("h3", { text: `Surface & trail audit findings (${d.audit_findings.length})` }),
            h("a", { class: "btn", href: `#/inbox/${S.pid}`, text: "Open Inbox →" })),
          d.audit_findings.length === 0
            ? h("p", { class: "muted small", text: "No open surface or trail audit findings on this project." })
            : h("ul", { class: "clauses" }, d.audit_findings.map((f) => {
                const fKey = `${S.pid}:finding:${f.id}`;
                const queued = Boolean(S.queuedFindings[fKey]);
                const execLabel = f.execution === "dashboard" ? "Can act here" : f.execution === "terminal" ? "Run in terminal" : "Fix via Inbox";
                const execCls = f.execution === "dashboard" ? "chip v-passed" : "chip muted";
                const directBtn = f.id === "unsealed_trails"
                  ? h("button", { type: "button", class: "btn", text: "Verify trails", onClick: () => runPosture("audit.verify", S.pid) })
                  : f.id === "missing_allowed_regions"
                    ? h("button", { type: "button", class: "btn", text: "Inspect dataflow", onClick: () => runPosture("dataflow.run", S.pid) })
                    : f.id === "missing_check_roles"
                      ? h("button", { type: "button", class: "btn", text: "Open Setup (guards)", onClick: () => go("setup", S.pid) })
                      : null;
                return h("li", null,
                  h("div", { class: "finding-card" },
                    h("span", null,
                      h("span", { class: `chip ${f.severity === "p0" ? "bad" : "muted"}`, text: `${f.severity.toUpperCase()} · ${f.provenance}` }),
                      " ",
                      h("span", { class: execCls, text: execLabel }),
                      " ",
                      h("strong", { text: f.title })),
                    h("span", { class: "muted small", text: f.detail }),
                    f.next_step ? h("span", { class: "small", text: `Next step: ${f.next_step}` }) : null,
                    h("div", { class: "finding-actions" },
                      directBtn,
                      queued
                        ? h("a", { class: "btn", href: `#/inbox/${S.pid}`, text: "Queued · View Inbox →" })
                        : h("button", {
                            type: "button",
                            class: f.severity === "p0" && !directBtn ? "btn primary" : "btn",
                            text: "Queue fix to Inbox…",
                            title: "Writes a work item into .gnomon-inbox/ for your next coding agent session (asks first)",
                            onClick: () => queueAuditFindingToInbox(S.pid, `finding:${f.id}`, {
                              title: `[${f.severity.toUpperCase()}] ${f.title}`,
                              detail: `${f.detail}\n\nNext step: ${f.next_step || "Fix and verify."}`,
                              cliCommand: f.cli_command,
                            }),
                          }),
                      f.cli_command ? h("button", {
                        type: "button",
                        class: "btn",
                        text: S.copiedCmd === fKey ? "Copied!" : "Copy command",
                        title: f.cli_command,
                        onClick: () => copyCliCommand(fKey, f.cli_command),
                      }) : null,
                      f.cli_command ? h("code", { class: "mono small", text: f.cli_command }) : null)));
              })))
      : null);
}
const ONE_CLICK_AUDIT_STEPS = [
  ["audit.verify", "Audit trail integrity"],
  ["security.test", "Security & guard corpus"],
  ["compliance.run", "Compliance controls"],
  ["dataflow.run", "Dataflow & residency"],
  ["chaos.run", "Chaos fault disclosure"],
];
async function runOneClickAudit(pid = S.pid) {
  if (!pid || S.auditRun[pid]?.running) return;
  S.auditRun[pid] = {
    running: true,
    step: 0,
    total: ONE_CLICK_AUDIT_STEPS.length,
    current: "",
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  render();
  try {
    for (let i = 0; i < ONE_CLICK_AUDIT_STEPS.length; i++) {
      const [name, label] = ONE_CLICK_AUDIT_STEPS[i];
      S.auditRun[pid].step = i + 1;
      S.auditRun[pid].current = label;
      render();
      const r = await perform(name, {}, { pid });
      if (r) {
        S.posture[pid] = { ...(S.posture[pid] || {}), [name]: r };
        if (name === "audit.verify" && !r.failed) S.verify[`${pid}:*`] = r;
      }
      render();
    }
  } finally {
    S.auditRun[pid].running = false;
    S.auditRun[pid].finishedAt = new Date().toISOString();
    render();
  }
}
async function copyCliCommand(btnKey, cmd) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(cmd);
    } else {
      const ta = document.createElement("textarea");
      ta.value = cmd;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    S.copiedCmd = btnKey;
    render();
    setTimeout(() => {
      if (S.copiedCmd === btnKey) {
        S.copiedCmd = "";
        render();
      }
    }, 1800);
  } catch {
    S.copiedCmd = "";
  }
}
async function queueAuditFindingToInbox(pid, key, spec) {
  const safeTitle = String(spec.title || "Fix audit finding").slice(0, 140);
  const parts = [String(spec.detail || "").trim()];
  if (spec.cliCommand) parts.push(`Suggested command:\n${spec.cliCommand}`);
  const params = {
    title: safeTitle,
    detail: parts.filter(Boolean).join("\n\n").slice(0, 4000),
    target: "any",
  };
  if (Array.isArray(spec.scope) && spec.scope.length) params.scope = spec.scope;
  const r = await perform("inbox.add", params, {
    pid,
    title: "Queue this fix to .gnomon-inbox/?",
    confirmLabel: "Queue fix item",
  });
  if (r && !r.failed && r.exit === 0) {
    S.queuedFindings[`${pid}:${key}`] = true;
    render();
  }
}
function isPostureOk(name, r) {
  if (!r || r.failed) return false;
  if (name === "chaos.run") return r.exit === 0 && ((r.json && r.json.silent_failures) ?? 0) === 0;
  if (name === "audit.verify") return r.ok ?? r.exit === 0;
  return r.exit === 0;
}
function complianceGapsOf(j) {
  const controls = Array.isArray(j && j.controls) ? j.controls : [];
  const byProbe = new Map();
  for (const c of controls) {
    const probes = Array.isArray(c.probes) ? c.probes : [];
    for (const p of probes) {
      if (p.holds) continue;
      const existing = byProbe.get(p.id);
      if (existing) {
        existing.controls.push(`${c.framework}:${c.id}`);
      } else {
        byProbe.set(p.id, {
          id: p.id,
          meaning: p.meaning || p.id,
          fix: p.fix || "",
          controls: [`${c.framework}:${c.id}`],
        });
      }
    }
  }
  return [...byProbe.values()];
}
function oneClickAuditPanel(pid, compact) {
  const run = S.auditRun[pid];
  const bag = S.posture[pid] || {};
  const keys = ONE_CLICK_AUDIT_STEPS.map(([k]) => k).filter((k) => bag[k]);
  if (!run && !keys.length) return null;
  if (compact) {
    return h("div", { class: "audit-strip" },
      run && run.running
        ? h("p", { class: "muted small", role: "status", text: `Running 1-click audit (${run.step}/${run.total}): ${run.current}…` })
        : null,
      keys.length
        ? h("div", { class: "finding-actions" },
            h("div", { class: "chips" }, ONE_CLICK_AUDIT_STEPS.filter(([k]) => bag[k]).map(([k, label]) => {
              const r = bag[k];
              const ok = isPostureOk(k, r);
              const shortTxt = k === "security.test" && r.json && typeof r.json.passed === "number"
                ? `${r.json.passed}/${r.json.total}`
                : k === "chaos.run" && r.json && typeof r.json.faults_announced === "number"
                  ? `${r.json.faults_announced}/${r.json.faults}`
                  : k === "audit.verify" && Array.isArray(r.trails)
                    ? `${r.trails.filter((t) => t.ok).length}/${r.trails.length}`
                    : r.failed ? "err" : `exit ${r.exit}`;
              return h("span", { class: `chip ${ok ? "v-passed" : "v-failed"}`, text: `${label.split(" ")[0]} ${shortTxt}` });
            })),
            h("a", { class: "btn", href: `#/governance/${pid}`, text: "Review findings & actions →" }))
        : null);
  }
  const passedCount = keys.filter((k) => isPostureOk(k, bag[k])).length;
  const attentionCount = keys.length - passedCount;
  return h("div", { class: "audit-results" },
    run && run.running
      ? h("p", { class: "muted small", role: "status", text: `Running 1-click audit (${run.step}/${run.total}): ${run.current}…` })
      : null,
    keys.length
      ? h("div", { class: "panel sunk audit-guide" },
          h("div", { class: "sechead" },
            h("strong", { text: `Audit summary: ${passedCount} passed · ${attentionCount} need attention` }),
            h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Open Inbox →" })),
          h("p", { class: "muted small", text: "What can I do here? The dashboard never edits .gnomon/ or git silently. Use “Queue fix to Inbox…” to hand any finding to your next coding agent session, “Copy command” to run it in your terminal, or direct buttons (Verify trails, Inspect dataflow, Setup guards) where available." }))
      : null,
    keys.map((k) => postureResult(k, bag[k], pid)));
}
async function runPosture(name, pid = S.pid) {
  const r = await perform(name, {}, { pid });
  if (!r) return;
  S.posture[pid] = { ...(S.posture[pid] || {}), [name]: r };
  render();
}
function postureResult(name, r, pid = S.pid) {
  if (r.failed) return h("p", { class: "problem", text: `${name}: ${r.error}` });
  if (name === "audit.verify") {
    const trails = Array.isArray(r.trails) ? r.trails : [];
    const broken = trails.filter((t) => !t.ok);
    const unsealed = trails.filter((t) => !t.sealed);
    const ok = r.ok ?? r.exit === 0;
    const copyKey = `${pid}:posture:audit.verify`;
    const qKey = `${pid}:posture:audit.verify`;
    return h("div", { class: "panel sunk" },
      h("p", { class: "status" }, mark(ok),
        h("span", null, h("strong", { text: "Audit trail" }), ` · ${verifySummary(r)}`)),
      trails.length === 0
        ? h("p", { class: "muted small", text: "No audit trails recorded yet — run one session with [audit] enabled = true to create the first trail (nothing is broken)." })
        : broken.length === 0 && unsealed.length === 0
          ? h("p", { class: "muted small", text: "All recorded trails are intact and sealed — nothing to fix." })
          : h("div", { class: "finding-card" },
              broken.length ? h("p", { class: "bad small", text: `Broken trail(s): ${broken.map((t) => t.name).join(", ")}` }) : null,
              unsealed.length ? h("p", { class: "muted small", text: `Unsealed trail(s) (missing session_end): ${unsealed.slice(0, 8).map((t) => t.name).join(", ")}${unsealed.length > 8 ? ` (+${unsealed.length - 8} more)` : ""}` }) : null,
              h("div", { class: "finding-actions" },
                broken.length
                  ? (S.queuedFindings[qKey]
                      ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Queued · View Inbox →" })
                      : h("button", {
                          type: "button",
                          class: "btn primary",
                          text: "Queue fix to Inbox…",
                          onClick: () => queueAuditFindingToInbox(pid, "posture:audit.verify", {
                            title: `Investigate ${broken.length} broken audit trail(s)`,
                            detail: `Broken trails: ${broken.map((t) => t.name).join(", ")}`,
                            cliCommand: "gnomon audit verify --sealed",
                          }),
                        }))
                  : null,
                h("button", {
                  type: "button",
                  class: "btn",
                  text: S.copiedCmd === copyKey ? "Copied!" : "Copy command",
                  title: "gnomon audit verify --sealed",
                  onClick: () => copyCliCommand(copyKey, "gnomon audit verify --sealed"),
                }))));
  }
  const j = r.json;
  if (!j) return h("div", { class: "panel sunk" }, h("p", { class: "status" }, mark(r.exit === 0), h("strong", { text: `${name} · exit ${r.exit}` })), h("pre", { class: "well", text: r.output || r.stderr || "" }));
  if (name === "security.test") {
    const nc = Array.isArray(j.not_covered) ? j.not_covered.length : 0;
    const cases = Array.isArray(j.cases) ? j.cases : [];
    const failedCases = cases.filter((c) => !c.pass);
    const hosts = Array.isArray(j.hosts) ? j.hosts : [];
    const qKey = `${pid}:posture:security.test`;
    return h("div", { class: "panel sunk" },
      h("p", { class: "status" }, mark(r.exit === 0),
        h("span", null, h("strong", { text: "Security tests" }), ` · exit ${r.exit} · ${fmtN(j.passed)}/${fmtN(j.total)} passed${nc ? ` · ${nc} not covered` : ""}`)),
      hosts.length
        ? h("p", { class: "muted small", text: hosts.map((x) => `${x.host}: ${x.passed}/${x.total}`).join(" · ") })
        : null,
      failedCases.length === 0 && r.exit === 0
        ? h("p", { class: "muted small", text: "All tested guard cases held — nothing to fix." })
        : h("div", { class: "finding-card" },
            failedCases.length
              ? h("ul", { class: "gap-list" }, failedCases.slice(0, 12).map((c) => h("li", { class: "gap-row" },
                  h("div", { class: "gap-body" },
                    h("strong", { text: `${c.host} · ${c.id}` }),
                    h("span", { class: "muted small", text: `expected ${c.expect}, got ${c.decision ?? "error"}${c.detail ? ` (${c.detail})` : ""}` })))))
              : null,
            h("div", { class: "finding-actions" },
              h("button", { type: "button", class: "btn", text: "Open Setup (guards)", onClick: () => go("setup", pid) }),
              S.queuedFindings[qKey]
                ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Queued · View Inbox →" })
                : h("button", {
                    type: "button",
                    class: "btn primary",
                    text: "Queue fix to Inbox…",
                    onClick: () => queueAuditFindingToInbox(pid, "posture:security.test", {
                      title: `Fix ${failedCases.length || "failing"} security guard test case(s)`,
                      detail: failedCases.map((c) => `- ${c.host} · ${c.id}: expected ${c.expect}, got ${c.decision ?? "error"}`).join("\n") || "gnomon security test exited non-zero.",
                      cliCommand: "gnomon security test",
                    }),
                  }))));
  }
  if (name === "chaos.run") {
    const sf = j.silent_failures ?? 0;
    const ok = r.exit === 0 && sf === 0;
    const qKey = `${pid}:posture:chaos.run`;
    return h("div", { class: "panel sunk" },
      h("p", { class: "status" }, mark(ok),
        h("span", null, h("strong", { text: "Chaos suite" }), ` · exit ${r.exit} · ${fmtN(j.faults_announced)}/${fmtN(j.faults)} faults announced · ${fmtN(j.cases_fired)}/${fmtN(j.cases)} cases fired · ${fmtN(sf)} silent failures`)),
      ok
        ? h("p", { class: "muted small", text: "All faults disclosed cleanly — nothing to fix." })
        : h("div", { class: "finding-actions" },
            S.queuedFindings[qKey]
              ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Queued · View Inbox →" })
              : h("button", {
                  type: "button",
                  class: "btn primary",
                  text: "Queue fix to Inbox…",
                  onClick: () => queueAuditFindingToInbox(pid, "posture:chaos.run", {
                    title: `Investigate chaos suite failures (${sf} silent)`,
                    detail: `Faults announced: ${j.faults_announced}/${j.faults}, cases fired: ${j.cases_fired}/${j.cases}, silent failures: ${sf}.`,
                    cliCommand: "gnomon chaos --json",
                  }),
                })));
  }
  if (name === "compliance.run") {
    const controls = Array.isArray(j.controls) ? j.controls : [];
    const counts = controls.reduce((acc, c) => {
      const k = c.status || c.state || "other";
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});
    const summary = Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(" · ") || `${controls.length} controls`;
    const gaps = complianceGapsOf(j);
    const allKey = `${pid}:posture:compliance.all`;
    return h("div", { class: "panel sunk" },
      h("div", { class: "sechead" },
        h("p", { class: "status" }, mark(r.exit === 0 && gaps.length === 0),
          h("span", null, h("strong", { text: "Compliance" }), ` · exit ${r.exit} · ${summary}`)),
        gaps.length > 1
          ? (S.queuedFindings[allKey]
              ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "All queued · View Inbox →" })
              : h("button", {
                  type: "button",
                  class: "btn primary",
                  text: `Queue all ${gaps.length} gaps to Inbox…`,
                  onClick: () => queueAuditFindingToInbox(pid, "posture:compliance.all", {
                    title: `Address ${gaps.length} compliance probe gap(s)`,
                    detail: gaps.map((g) => `- ${g.id} (${g.controls.slice(0, 3).join(", ")}): ${g.meaning}${g.fix ? `\n  Fix: ${g.fix}` : ""}`).join("\n"),
                    cliCommand: "gnomon compliance",
                  }),
                }))
          : null),
      gaps.length === 0
        ? h("p", { class: "muted small", text: "No failing technical probes in this compliance report." })
        : h("ul", { class: "gap-list" }, gaps.map((g) => {
            const gKey = `${pid}:probe:${g.id}`;
            return h("li", { class: "gap-row" },
              h("div", { class: "gap-body" },
                h("strong", { text: g.id }),
                h("span", { class: "muted small", text: `${g.meaning}${g.controls.length ? ` · affects ${g.controls.slice(0, 3).join(", ")}${g.controls.length > 3 ? ` (+${g.controls.length - 3})` : ""}` : ""}` }),
                g.fix ? h("span", { class: "small", text: `Fix: ${g.fix}` }) : null),
              h("div", { class: "finding-actions" },
                S.queuedFindings[gKey]
                  ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Queued →" })
                  : h("button", {
                      type: "button",
                      class: "btn",
                      text: "Queue fix to Inbox…",
                      onClick: () => queueAuditFindingToInbox(pid, `probe:${g.id}`, {
                        title: `Compliance gap: ${g.id}`,
                        detail: `${g.meaning}\nAffects: ${g.controls.join(", ")}${g.fix ? `\n\nSuggested fix: ${g.fix}` : ""}`,
                        cliCommand: "gnomon compliance",
                      }),
                    })));
          })));
  }
  const dests = Array.isArray(j.destinations) ? j.destinations : [];
  const undeclared = dests.filter((x) => !x.region_source || /undeclared/i.test(String(x.region_source)));
  const dKey = `${pid}:posture:dataflow.regions`;
  return h("div", { class: "panel sunk" },
    h("div", { class: "sechead" },
      h("p", { class: "status" }, mark(r.exit === 0),
        h("span", null, h("strong", { text: "Dataflow" }), ` · exit ${r.exit} · ${plural(dests.length, "destination")}${undeclared.length ? ` · ${undeclared.length} undeclared region(s)` : ""}`)),
      undeclared.length
        ? (S.queuedFindings[dKey]
            ? h("a", { class: "btn", href: `#/inbox/${pid}`, text: "Queued · View Inbox →" })
            : h("button", {
                type: "button",
                class: "btn",
                text: "Queue region fix to Inbox…",
                onClick: () => queueAuditFindingToInbox(pid, "posture:dataflow.regions", {
                  title: `Declare region labels for ${undeclared.length} endpoint(s)`,
                  detail: undeclared.map((x) => `- ${x.name || x.endpoint || x.kind || "destination"}`).join("\n"),
                  cliCommand: "gnomon compliance dataflow",
                }),
              }))
        : null),
    dests.length
      ? h("ul", { class: "clauses" }, dests.map((x) => h("li", null,
        h("span", { class: "c" },
          h("span", null, h("strong", { text: x.name || x.endpoint || x.kind || "destination" }), x.region_source ? ` · region: ${x.region_source}` : ""),
          x.note ? h("span", { class: "muted small", text: x.note }) : null))))
      : null);
}
function trustPanel(tr) {
  const status = { default: "Grants nothing beyond gnomon's defaults: never asks", trusted: `Trusted (${tr.via === "store:covered" ? "no looser than a surface trusted here" : tr.via})`, untrusted: "Not trusted: a terminal session asks; a headless run is clamped to the defaults" }[tr.status];
  return h("section", { class: "panel", "aria-labelledby": "trust-h" },
    h("h2", { id: "trust-h", text: "Trust on this machine" }),
    h("p", { class: `status ${tr.status === "untrusted" ? "bad" : ""}` }, mark(tr.status !== "untrusted"), status),
    tr.grants.length ? grantsTable(tr.grants) : null,
    h("p", { class: "muted small", text: tr.store.length ? `Trusted here before: ${tr.store.map((e) => `${short(e.surface_hash)} (${e.at.slice(0, 10)}, ${e.by})`).join(", ")}. The store keeps hashes and grants, not file lists, so it can say which grants are new, not which file changed.` : "Nothing trusted for this project in the store." }),
    h("div", { class: "row" },
      actionButton("trust.grant", "Grant trust…", { disabled: tr.grants.length === 0 || tr.status === "trusted", run: () => trustAction("trust.grant") }),
      actionButton("trust.revoke", "Revoke…", { disabled: tr.store.length === 0, run: () => trustAction("trust.revoke") })),
    tr.grants.length === 0 ? h("p", { class: "muted small", text: "Nothing to grant: this surface asks for nothing beyond gnomon's defaults." }) : null);
}
function grantsTable(grants) {
  return h("div", { class: "tablebox" }, h("table", null,
    h("thead", null, h("tr", null, ["What", "This surface grants", "Default", ""].map((x) => h("th", { scope: "col", text: x })))),
    h("tbody", null, grants.map((g) => h("tr", null, h("th", { scope: "row", text: g.subject }), h("td", { text: g.grants }), h("td", { class: "muted", text: g.default }), h("td", { class: g.new ? "bad" : "muted", text: g.new ? "new" : "" }))))));
}
async function trustAction(name) {
  const r = await perform(name, {}, {
    confirmLabel: name === "trust.grant" ? "Trust it" : "Revoke",
    details: (b) => (name === "trust.grant" && b.trust && b.trust.grants.length ? grantsTable(b.trust.grants) : null),
  });
  if (r && !r.failed) {
    S.data = {};
    await load(true);
  }
}

// `gnomon check` from a button: the verdict and each check's findings, the
// exit shown as it is (0 held, 2 a check failed, 10 no verdict).
function checkPanel() {
  const rev = S.checkRev[S.pid] || "origin/master";
  const r = S.checks[S.pid];
  return h("section", { class: "panel", "aria-labelledby": "run-h" },
    h("h2", { id: "run-h", text: "Check a change now" }),
    h("p", { class: "muted small", text: "Runs `gnomon check --base REV --json` here: the change from REV to the working tree, judged by the rules at REV. It writes a `check` record, as the command does, and changes nothing else." }),
    h("div", { class: "row end" },
      h("label", { class: "picker" }, "Base revision",
        h("input", { class: "field mono", value: rev, spellcheck: "false", autocomplete: "off", onInput: (e) => { S.checkRev[S.pid] = e.target.value.trim(); } })),
      h("button", { type: "button", class: "btn primary", text: "Run check", onClick: () => runCheck(S.checkRev[S.pid] || rev) })),
    r ? checkResult(r) : null);
}
async function runCheck(rev, pid = S.pid) {
  const r = await perform("check.run", { rev }, { pid });
  if (!r) return;
  S.checks[pid] = r;
  if (!r.failed && S.screen === "governance") {
    S.data = {};
    await load(true);
  } else render();
}
const findingText = (f) => (typeof f === "string" ? f : Object.entries(f).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · "));
function checkResult(r) {
  if (r.failed) return h("p", { class: "problem", text: r.error });
  const v = r.json;
  if (!v) return h("pre", { class: "well", text: r.output || r.stderr || `exit ${r.exit}` });
  return h("div", { class: "panel sunk" },
    h("p", { class: "status" }, mark(v.exit === 0),
      h("span", null, h("strong", { text: CHECK_VERDICT[v.exit] || `exit ${v.exit}` }), ` · exit ${v.exit} · ${v.base ? short(v.base) : "–"} → ${v.head === "worktree" ? "worktree" : short(v.head)} · role ${v.role || "–"}`)),
    v.error ? h("p", { class: "problem", text: v.error }) : null,
    h("ul", { class: "clauses" }, (v.checks || []).map((c) => h("li", null,
      h("span", { class: "c" },
        h("span", null, h("span", { class: `chip ${c.status === "pass" ? "ok" : c.status === "fail" || c.status === "error" ? "bad" : "muted"}`, text: `${c.id}: ${c.status}` }), c.inspected !== undefined ? ` · inspected ${c.inspected}` : ""),
        c.reason ? h("span", { class: "muted small", text: c.reason }) : null),
      c.findings && c.findings.length ? h("span", { class: "f" }, c.findings.slice(0, 20).map((f) => h("span", { text: findingText(f) }))) : null))));
}

// ── 5. Contracts ────────────────────────────────────────────────────────────
function contractsScreen(d) {
  const verify = d.verify.declared
    ? `[verify] ${d.verify.command} (after ${d.verify.after}${d.verify.test_must_fail_first ? ", a new test must fail first" : ""})`
    : "No [verify] declared: a turn that ends \"done\" is not checked by the project's own tests.";
  const proj = h("section", { class: "panel", "aria-labelledby": "pv-h" },
    h("h2", { id: "pv-h", text: "This project's own gate" }),
    h("p", { class: d.verify.declared ? "well" : "empty", text: verify }));
  if (!d.source.available) {
    return [
      header(`Contracts · ${d.harness}`, "What's verified about this harness", "gnomon publishes what it promises: exit codes, record shapes, the surface hash. The recorded property-suite results and the contracts document ship with the source repository, not the npm package, so this install shows the build only."),
      proj,
      h("p", { class: "empty", text: "Run the dashboard from a gnomon checkout to see the property suites, test counts and contract clauses, or read docs/CONTRACTS.md on GitHub." }),
    ];
  }
  const dots = (s) => {
    const n = Math.min(s.total || 0, 24);
    const zero = s.id === "silent-success";
    return h("div", { class: "dots", "aria-hidden": "true" }, Array.from({ length: n }, (_, i) => h("span", { class: zero ? (i < (s.hit || 0) ? "miss" : "zero") : i < (s.hit || 0) ? "good" : "miss" })));
  };
  const t = d.tests;
  const maxT = t ? Math.max(t.core, t.cli, t.natives, t.tui, t.rust) : 1;
  return [
    header(`Contracts · ${d.harness}`, "What's verified about this harness",
      "gnomon publishes what it promises: exit codes, record shapes, the surface hash. Property suites test the promises with no model in the loop, and CI holds each suite to its published figure.",
      plainCommand("Run full CI", ".gnomon/ci.sh", "Planned. The gate runs from the gnomon repository: build, every test, fixtures, property suites (minutes)."),
      plainCommand("Run property suites", "node scripts/property_suites.mjs", "Planned. About 20 s; this page never runs them on load.")),
    h("section", { "aria-labelledby": "ps-h" },
      h("div", { class: "sechead" }, h("h2", { id: "ps-h", text: "Property suites, last recorded" }), h("span", { class: "muted small", text: "From the result files committed in the repository; CI re-runs them on every change" })),
      h("div", { class: "cards" }, d.suites.map((s) => h("article", { class: "card" },
        h("div", { class: "cardhead wrapping" }, h("h3", { text: s.name }),
          h("span", { class: "pill" }, mark(s.matches_published), s.matches_published ? "at its published figure" : "differs from published")),
        h("p", { class: "muted small", text: s.question }),
        h("div", { class: "figure" }, h("span", { class: "big", text: s.hit === null ? "–" : fmtN(s.hit) }), h("span", { class: "muted", text: `/ ${s.total ?? "–"} ${s.unit}` }), h("span", { class: "muted small", text: `published ${s.published}` })),
        dots(s),
        s.id === "silent-success" ? h("p", { class: "muted small", text: "Zero is the goal here: no decision point reported a false success." }) : null,
        h("p", { class: "muted tiny mono", text: s.file || "no result file found" }),
        h("div", null, plainCommand("Run this suite", "node scripts/property_suites.mjs", "Planned. All five suites run together; about 20 s."))))))
    ,
    h("div", { class: "twocol" },
      h("section", { class: "panel", "aria-labelledby": "tc-h" },
        h("div", { class: "sechead" }, h("h2", { id: "tc-h", text: "Tests" }), h("span", { class: "muted small", text: "as README states; ci.sh fails when the runners disagree" })),
        t ? [
          h("div", { class: "figure" }, h("span", { class: "big", text: fmtN(t.total) }), h("span", { class: "muted", text: `${fmtN(t.typescript)} TypeScript + ${fmtN(t.rust)} Rust` })),
          h("div", { class: "bars" }, [["core", t.core], ["cli", t.cli], ["Rust", t.rust], ["natives", t.natives], ["tui", t.tui]].map(([k, n]) => h("div", { class: "barrow" },
            h("span", { text: k }), h("span", { class: "track2", "aria-hidden": "true" }, h("span", { style: { width: `${(n / maxT) * 100}%` } })), h("span", { class: "num", text: fmtN(n) })))),
        ] : h("p", { class: "empty", text: "README's status line was not found." })),
      proj),
    h("section", { "aria-labelledby": "cl-h" },
      h("div", { class: "sechead" }, h("h2", { id: "cl-h", text: "Contract clause → what holds it" }),
        h("div", { class: "row" }, plainCommand("Print enumerations", "gnomon enumerations"), plainCommand("Show surface hash", "gnomon surface"))),
      h("p", { class: "muted small", text: "Every numbered section of docs/CONTRACTS.md with a fixture, and the fixture files and tests it names. A change that breaks one fails CI before it merges." }),
      h("ul", { class: "clauses" }, d.clauses.map((c) => h("li", null,
        h("span", { class: "c" }, h("strong", { text: `§${c.section} ${c.title}` })),
        h("span", { class: "f" },
          c.fixtures.map((f) => h("span", { class: "row" }, mark(f.exists), f.path)),
          c.tests.map((x) => h("span", { class: "row", text: x }))))))),
  ];
}

// ── 6. Measurements ─────────────────────────────────────────────────────────
function measurementsScreen(d) {
  const loc = d.by_locality;
  const tokens = (k) => loc[k].in + loc[k].out;
  const L = tokens("local"), C = tokens("cloud"), U = tokens("unknown");
  const unmetered = loc.local.unmetered + loc.cloud.unmetered + loc.unknown.unmetered;
  return [
    header("Measurements", "What your turns used, and how they ended",
      `From this project's turn records: ${plural(d.turns, "turn")}. Tokens are what each backend reported; a turn whose backend reported nothing is counted as unmetered, not as zero.`,
      h("a", { class: "btn", href: `#/setup/${S.pid || ""}`, onClick: () => { setupState().step = 3; } }, "Measure this machine"),
      plainCommand("List trail files", "gnomon audit show", "Lists the trail files these turns are read from; run it in a terminal.")),
    h("div", { class: "legend" },
      h("span", null, h("span", { class: "dot local" }), h("strong", { text: "Local" }), " endpoint on this machine or its network"),
      h("span", null, h("span", { class: "dot cloud" }), h("strong", { text: "Cloud" }), " any other endpoint"),
      U ? h("span", null, h("span", { class: "dot unknown" }), h("strong", { text: "Unknown" }), " no endpoint URL recorded") : null),
    h("div", { class: "tiles" },
      tile("Turns", fmtN(d.turns), d.turns ? `${pct(d.stop_reasons.answered || 0, d.turns)}% stopped as answered` : "none recorded"),
      tile("Local share of tokens", L + C ? `${pct(L, L + C)}%` : "–", h("div", { class: "k" }, split(L, C), h("span", { text: `${compact(L)} local · ${compact(C)} cloud` }))),
      tile("Median turn, local", ms(loc.local.median_ms), `${plural(loc.local.turns, "turn")}`),
      tile("Median turn, cloud", ms(loc.cloud.median_ms), `${plural(loc.cloud.turns, "turn")}`),
      tile("Unmetered turns", fmtN(unmetered), "the backend reported no usage"),
      tile("Spend", "unknown", "no record carries a price, so not $0 either")),
    d.turns ? outcomesChart(d) : h("p", { class: "empty", text: "No turn records yet. They appear once [audit] is on and a session runs." }),
    d.by_day.length ? tokenFlowChart(d) : null,
    d.by_model.length ? modelChart(d) : null,
    d.turns ? h("section", { "aria-labelledby": "sr-h" },
      h("h2", { id: "sr-h", text: "Why turns stopped" }),
      h("div", { class: "row" }, Object.entries(d.stop_reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => h("span", { class: "pill outline" }, h("span", { class: "mono", text: k }), ` ${fmtN(n)}`)))) : null,
    d.recent.length ? recentTable(d) : null,
    d.granularity ? granularitySection(d.granularity) : null,
  ];
}
function granularitySection(g) {
  const tr = g.trajectory || {};
  const cx = g.context_health || {};
  const gv = g.governance_engagement || {};
  const rc = g.recovery || {};
  const cd = g.cadence || {};
  return h("section", { class: "panel", "aria-labelledby": "gran-h" },
    h("div", { class: "sechead" },
      h("h2", { id: "gran-h", text: "Project granularity (no composite score)" }),
      h("span", { class: "muted small", text: "Every metric carries its provenance tag and honest limit" })),
    h("div", { class: "tiles" },
      tile("Tool trajectory", `${fmtN(tr.steps_total || 0)} steps`,
        `${fmtN(tr.productive || 0)} edit · ${fmtN(tr.exploratory || 0)} read · ${fmtN(tr.execution || 0)} bash · ${fmtN(tr.corrective || 0)} retry · ${tr.provenance || "derived"}`),
      tile("Exploration ratio", tr.exploration_ratio !== null && tr.exploration_ratio !== undefined ? `${tr.exploration_ratio}x` : "–",
        `read/edit ratio · ${fmtN(tr.stuck_loops || 0)} stuck loop(s) · ${tr.provenance || "derived"}`),
      tile("Failure recovery", rc.recovery_rate !== null && rc.recovery_rate !== undefined ? `${Math.round(rc.recovery_rate * 100)}%` : "–",
        `${fmtN(rc.recovered_failures || 0)} healed · ${fmtN(rc.blocked_failures || 0)} stuck · ${fmtN(rc.undetermined_failures || 0)} shell/unjudgeable · ${rc.provenance || "derived"}`),
      tile("Contract & Docs", gv.contract_engagement_rate !== null && gv.contract_engagement_rate !== undefined ? `${Math.round(gv.contract_engagement_rate * 100)}%` : (gv.contract_status || "unknown"),
        `${fmtN(gv.doc_reads || 0)} doc reads · ${fmtN(gv.doc_edits || 0)} doc edits · ${fmtN(gv.skill_invocations || 0)} skill reads · ${gv.provenance || "observed"}`),
      tile("File re-read (3x+)", cx.reread_rate !== null && cx.reread_rate !== undefined ? `${Math.round(cx.reread_rate * 100)}%` : "–",
        `${fmtN(cx.files_read_3plus || 0)}/${fmtN(cx.distinct_files_read || 0)} files · ${cx.provenance || "proxy"}`),
      tile("Project cadence", `${cd.freshness_confidence || "none"} confidence`,
        `${cd.commits_30d !== null && cd.commits_30d !== undefined ? fmtN(cd.commits_30d) : "–"} commits/30d · ${fmtN(cd.open_inbox_items || 0)} inbox · ${fmtN(cd.open_proposals || 0)} proposals · ${cd.provenance || "observed"}`)),
    cx.cannot_tell ? h("p", { class: "muted tiny", text: `Proxy limit (${cx.proxy_for || "context"}): cannot tell ${cx.cannot_tell}.` }) : null,
    rc.cannot_tell ? h("p", { class: "muted tiny", text: `Recovery limit: cannot tell ${rc.cannot_tell}.` }) : null,
    gv.cannot_tell ? h("p", { class: "muted tiny", text: `Governance limit: cannot tell ${gv.cannot_tell}.` }) : null);
}
function tableToggle(key) {
  const on = Boolean(S.tables[key]);
  return h("button", { type: "button", class: "btn toggle", "aria-pressed": on ? "true" : "false", text: on ? "Show as chart" : "Show as table", onClick: () => { S.tables[key] = !on; render(); } });
}
let tipEl = null;
function tip(evt, text) {
  if (!tipEl) {
    tipEl = h("div", { class: "tip", role: "tooltip" });
    document.body.append(tipEl);
  }
  if (!text) { tipEl.style.display = "none"; return; }
  tipEl.textContent = text;
  tipEl.style.display = "block";
  const x = Math.min(evt.clientX + 14, window.innerWidth - 300);
  tipEl.style.left = `${Math.max(8, x)}px`;
  tipEl.style.top = `${evt.clientY + 14}px`;
}
const hover = (text) => ({ onMousemove: (e) => tip(e, text), onMouseleave: (e) => tip(e, null), onFocus: (e) => { const r = e.target.getBoundingClientRect(); tip({ clientX: r.left, clientY: r.bottom }, text); }, onBlur: (e) => tip(e, null), tabindex: "0" });
// Charts are drawn at the width they will occupy, so their 12px text stays 12px.
function chartW() {
  const wrap = document.querySelector(".wrap");
  if (!wrap) return 720;
  const pad = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
  return Math.max(300, Math.floor(wrap.clientWidth - 2 * pad - 42));
}
function outcomesChart(d) {
  const rows = ["local", "cloud", "unknown"].filter((k) => d.by_locality[k].turns > 0);
  const W = chartW(), rowH = 44, labelW = 80, gap = 2;
  const H = rows.length * rowH + 8;
  const plot = W - labelW - 80;
  const body = S.tables.outcomes
    ? h("div", { class: "tablebox" }, h("table", null, h("caption", { text: "Turn outcomes by where the turn ran" }),
      h("thead", null, h("tr", null, h("th", { scope: "col", text: "Where" }), BUCKETS.map((b) => h("th", { scope: "col", class: "num", text: BUCKET_LABEL[b] })), h("th", { scope: "col", class: "num", text: "answered" }))),
      h("tbody", null, rows.map((k) => h("tr", null, h("th", { scope: "row", text: k }), BUCKETS.map((b) => h("td", { class: "num", text: fmtN(d.by_locality[k].buckets[b]) })), h("td", { class: "num", text: fmtN(d.by_locality[k].answered) }))))))
    : s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Turn outcomes by locality: ${rows.map((k) => `${k} ${BUCKETS.map((b) => `${d.by_locality[k].buckets[b]} ${BUCKET_LABEL[b]}`).join(", ")}`).join("; ")}` },
      rows.map((k, i) => {
        const r = d.by_locality[k];
        const total = r.turns;
        let x = labelW;
        const y = i * rowH + 10;
        const marks = [];
        for (const b of BUCKETS) {
          const n = r.buckets[b];
          if (!n) continue;
          const w = Math.max(2, (n / total) * plot - gap);
          marks.push(s("rect", { class: `m-${b}`, x, y, width: w, height: 22, rx: 4 }));
          if (w > 44) marks.push(s("text", { x: x + 8, y: y + 15, class: "", style: { fill: b === "result" ? "var(--ground)" : b === "refusal" ? "var(--ground)" : "var(--ink)" }, text: fmtN(n) }));
          marks.push(s("rect", { class: "hit", x, y: y - 4, width: w + gap, height: 30, ...hover(`${k}: ${fmtN(n)} ${BUCKET_LABEL[b]} of ${fmtN(total)} turns (${pct(n, total)}%)`) }));
          x += w + gap;
        }
        return s("g", null, s("text", { x: 0, y: y + 15, class: "ink", text: `${k}` }), ...marks, s("text", { x: W, y: y + 15, "text-anchor": "end", text: `${fmtN(total)} turns` }));
      }));
  return h("section", { "aria-labelledby": "oc-h" },
    h("div", { class: "sechead" }, h("div", null, h("h2", { id: "oc-h", text: "How turns ended, by where they ran" }),
      h("p", { class: "muted small", text: "Each turn's recorded bucket. Three buckets side by side, never one score." })), tableToggle("outcomes")),
    h("div", { class: "legend" }, BUCKETS.map((b) => h("span", null, h("span", { class: `sw ${b}` }), BUCKET_LABEL[b]))),
    h("div", { class: "panel" }, body));
}
function tokenFlowChart(d) {
  const days = d.by_day;
  const W = chartW(), H = 240, left = 48, bottom = 28, top = 10;
  const max = Math.max(1, ...days.map((x) => x.local + x.cloud + x.unknown));
  const stepRaw = max / 4;
  const p10 = Math.pow(10, Math.floor(Math.log10(stepRaw)));
  const step = [1, 2, 5, 10].map((m) => m * p10).find((x) => x >= stepRaw);
  const yMax = Math.ceil(max / step) * step;
  const ph = H - bottom - top;
  const band = (W - left) / days.length;
  const bw = Math.min(24, band * 0.7);
  const y = (v) => top + ph - (v / yMax) * ph;
  const body = S.tables.flow
    ? h("div", { class: "tablebox" }, h("table", null, h("caption", { text: "Tokens per day (in + out), by locality" }),
      h("thead", null, h("tr", null, ["Day", "Local", "Cloud", "Unknown"].map((x, i) => h("th", { scope: "col", class: i ? "num" : null, text: x })))),
      h("tbody", null, days.map((x) => h("tr", null, h("th", { scope: "row", text: x.day }), h("td", { class: "num", text: fmtN(x.local) }), h("td", { class: "num", text: fmtN(x.cloud) }), h("td", { class: "num", text: fmtN(x.unknown) }))))))
    : s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Tokens per day, ${days.length} days, peak ${compact(max)}` },
      Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step).map((v) => s("g", null,
        s("line", { class: "gridl", x1: left, x2: W, y1: y(v), y2: y(v) }),
        s("text", { x: left - 6, y: y(v) + 4, "text-anchor": "end", text: compact(v) }))),
      days.map((x, i) => {
        const cx = left + band * i + (band - bw) / 2;
        let acc = 0;
        const parts = [];
        for (const k of ["local", "cloud", "unknown"]) {
          const v = x[k];
          if (!v) continue;
          const y0 = y(acc), y1 = y(acc + v);
          const hgt = Math.max(1, y0 - y1 - (acc ? 2 : 0));
          parts.push(s("rect", { class: `m-${k}`, x: cx, y: y1, width: bw, height: hgt, rx: 3 }));
          acc += v;
        }
        const label = i === 0 || i === days.length - 1 || days.length <= 8 || i % Math.ceil(days.length / 6) === 0;
        return s("g", null, ...parts,
          label ? s("text", { x: cx + bw / 2, y: H - 8, "text-anchor": "middle", text: x.day.slice(5) }) : null,
          s("rect", { class: "hit", x: left + band * i, y: top, width: band, height: ph, ...hover(`${x.day}: ${compact(x.local)} local · ${compact(x.cloud)} cloud${x.unknown ? ` · ${compact(x.unknown)} unknown` : ""}`) }));
      }));
  return h("section", { "aria-labelledby": "tf-h" },
    h("div", { class: "sechead" }, h("div", null, h("h2", { id: "tf-h", text: "Token flow by day" }), h("p", { class: "muted small", text: `Input plus output tokens the backends reported, last ${plural(days.length, "day")} with turns` })), tableToggle("flow")),
    h("div", { class: "legend" }, ["local", "cloud", "unknown"].map((k) => h("span", null, h("span", { class: `sw ${k}` }), k))),
    h("div", { class: "panel" }, body));
}
function modelChart(d) {
  const ms_ = d.by_model.slice(0, 12);
  const max = Math.max(1, ...ms_.map((m) => m.tokens_in + m.tokens_out));
  const W = chartW(), rowH = 34, labelW = Math.min(230, Math.round(W * 0.34));
  const H = ms_.length * rowH + 6;
  const plot = W - labelW - 80;
  const body = S.tables.models
    ? h("div", { class: "tablebox" }, h("table", null, h("caption", { text: "Tokens by model" }),
      h("thead", null, h("tr", null, ["Model", "Where", "Turns", "In", "Out", "Unmetered"].map((x, i) => h("th", { scope: "col", class: i > 1 ? "num" : null, text: x })))),
      h("tbody", null, d.by_model.map((m) => h("tr", null, h("th", { scope: "row", class: "mono", text: m.model }), h("td", { text: m.locality }), h("td", { class: "num", text: fmtN(m.turns) }), h("td", { class: "num", text: fmtN(m.tokens_in) }), h("td", { class: "num", text: fmtN(m.tokens_out) }), h("td", { class: "num", text: fmtN(m.unmetered) }))))))
    : s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Tokens by model: ${ms_.map((m) => `${m.model} ${compact(m.tokens_in + m.tokens_out)}`).join(", ")}` },
      ms_.map((m, i) => {
        const v = m.tokens_in + m.tokens_out;
        const w = Math.max(2, (v / max) * plot);
        const yy = i * rowH + 6;
        const fit = Math.max(8, Math.floor(labelW / 7.5));
        const name = m.model.length > fit ? m.model.slice(0, fit - 1) + "…" : m.model;
        return s("g", null,
          s("text", { x: 0, y: yy + 15, class: "ink", text: name }),
          s("rect", { class: `m-${m.locality}`, x: labelW, y: yy + 3, width: w, height: 18, rx: 4 }),
          s("text", { x: labelW + w + 8, y: yy + 16, text: compact(v) }),
          s("rect", { class: "hit", x: 0, y: yy, width: W, height: rowH, ...hover(`${m.model} (${m.locality}): ${fmtN(m.tokens_in)} in · ${fmtN(m.tokens_out)} out over ${plural(m.turns, "turn")}${m.unmetered ? `, ${m.unmetered} unmetered` : ""}`) }));
      }));
  return h("section", { "aria-labelledby": "md-h" },
    h("div", { class: "sechead" }, h("div", null, h("h2", { id: "md-h", text: "Tokens by model" }), h("p", { class: "muted small", text: "To price yourself: gnomon records tokens, not prices." })), tableToggle("models")),
    h("div", { class: "legend" }, ["local", "cloud"].map((k) => h("span", null, h("span", { class: `sw ${k}` }), k))),
    h("div", { class: "panel" }, body));
}
function recentTable(d) {
  const rows = d.recent.slice(-50).reverse();
  return h("section", { "aria-labelledby": "rt-h" },
    h("h2", { id: "rt-h", text: "Recent turns" }),
    h("div", { class: "tablebox" }, h("table", null,
      h("thead", null, h("tr", null, ["When", "Role", "Model", "Where", "Stop reason", "Bucket", "Time", "In", "Out"].map((x, i) => h("th", { scope: "col", class: i > 5 ? "num" : null, text: x })))),
      h("tbody", null, rows.map((t) => h("tr", null,
        h("td", { text: when(t.ts) }), h("td", { text: t.role }), h("td", { class: "mono", text: t.model }), h("td", null, h("span", { class: `dot ${t.locality}` }), ` ${t.locality}`),
        h("td", { class: "mono", text: t.stop_reason }), h("td", { text: `${t.bucket}${t.code !== null ? ` (${t.code})` : ""}` }),
        h("td", { class: "num", text: ms(t.duration_ms) }), h("td", { class: "num", text: t.tokens_in === null ? "unmetered" : fmtN(t.tokens_in) }), h("td", { class: "num", text: t.tokens_out === null ? "–" : fmtN(t.tokens_out) })))))));
}

let resizing = null;
window.addEventListener("resize", () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => { if (S.meta && S.screen === "measurements") render(); }, 150);
});

signIn();


// ── for the other dashboard modules ─────────────────────────────────────────
// One context object, so a module never reaches into module state it should
// not own. Writes go through perform(): the server's confirm dialog and nonce.
function ctx() {
  return { S, P: P(), pid: S.pid, api, projectApi, perform, go, load, h, icon, header, tile, confirmDialog };
}
/** The rail's screens, in order, for the palette and the shortcuts. */
const screenList = () => SCREENS.map(([key, label]) => ({ key, label }));
export { S, h, api, projectApi, perform, go, load, header, tile, icon, confirmDialog, ICONS, commandFor, actionOf, screenList, render };
