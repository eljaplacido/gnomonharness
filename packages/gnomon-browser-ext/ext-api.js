/**
 * Unified Chrome/Firefox WebExtension API wrapper and Tab-Group scope helpers.
 * Zero policy lives here: the active .gnomon/ surface is the sole authority.
 */

export const NATIVE_HOST_NAME = "com.gnomonharness.browser";

export function getApi() {
  if (typeof globalThis.browser !== "undefined" && globalThis.browser?.runtime) {
    return globalThis.browser;
  }
  return globalThis.chrome;
}

export function detectBrowserName() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/Firefox\//i.test(ua)) return "firefox";
  if (/Edg\//i.test(ua)) return "edge";
  if (/Chrome\//i.test(ua)) return "chrome";
  return "chromium";
}

export function isTabInSharedScope(tab, scope) {
  if (!tab || !scope || !scope.attached) return false;
  if (typeof scope.sharedGroupId === "number" && tab.groupId === scope.sharedGroupId) {
    return true;
  }
  if (Array.isArray(scope.sharedTabIds) && scope.sharedTabIds.includes(tab.id)) {
    return true;
  }
  return false;
}

export function isAllowedInjectUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  return rawUrl.startsWith("http://") || rawUrl.startsWith("https://");
}
