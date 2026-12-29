# Gnomon Browser Bridge (`gnomon-browser-ext`)

A thin, zero-authority Manifest V3 WebExtension for **Chrome / Chromium** and
**Firefox** that attaches a single **user-shared Tab Group** to a local
`gnomon browser mcp` session over Native Messaging.

It adds no second policy engine and stores no rules in `chrome.storage`. Every
origin check, approval gate, NOCA observation hash check, secret-typing refusal,
and CaMeL taint boundary runs inside the project's committed `.gnomon/` surface.

## Security model

| Boundary | Enforcement |
|---|---|
| Zero browser authority | No allowlists, prompts, or tokens are persisted in extension storage. |
| No webpage ingress | No `externally_connectable`, no `web_accessible_resources`, strict CSP `script-src 'self'; object-src 'none'`. |
| On-demand injection | No static `<all_urls>` content scripts; `content.js` is injected via `scripting.executeScript` only into user-shared tabs. |
| Shared Tab Group scope | Commands referencing any tab outside the shared Tab Group are refused. |
| Password & eval protection | `input[type="password"]` values are redacted from snapshots and blocked from `browser_type`; `browser_evaluate` only calls declared WebMCP tools on `navigator.modelContext` (no arbitrary JS eval). |
| Kill switch | Double-press `Esc` or click the closed-ShadowRoot indicator pill to detach immediately. |
| Loopback broker isolation | `Origin` and `Sec-Fetch-Site` headers return `403`; Bearer tokens are verified with `timingSafeEqual` and never leave the local host process. |

## Install & use

```bash
# Register the Native Messaging host for Chrome, Chromium, Brave, Edge, and Firefox
# and unpack both browser bundles
gnomon browser install --unpack ./gnomon-browser-unpacked

# Load ./gnomon-browser-unpacked/chrome in chrome://extensions (Developer mode -> Load unpacked)
# or ./gnomon-browser-unpacked/firefox in about:debugging -> Load Temporary Add-on

# Check host manifests and active local bridge sessions
gnomon browser status
```

Inside a project's `.gnomon/tools.toml` (for `mode = "attached_tab_group"`):

```toml
[mcp_servers.gnomon_browser]
command = "gnomon"
args = ["browser", "mcp"]
kind = "browser"
```

Then click the **Gnomon Bridge** toolbar icon and choose **Share Current Tab Group**.

## Safari note

Safari WebExtensions require an Xcode macOS app bundle, Apple Developer signing,
notarization, and XPC IPC instead of standard `nativeMessaging` host manifests.
Cross-engine Safari rendering checks are already covered in Phase 1 via
Playwright MCP WebKit (`gnomon init --preset browser`).
