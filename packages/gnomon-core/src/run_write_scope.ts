/**
 * Compile one glob to an anchored RegExp.
 *
 * Globs, not regexes, unlike bash_allow. A path pattern written as a regex is
 * over-permissive by default in a way that is easy to miss: `docs/` matches
 * `src/docs/anything`, because an unanchored regex matches a substring and `.`
 * is any character. A scope that silently permits more than it reads is worse
 * than no scope, so paths take the notation where the obvious spelling is also
 * the safe one.
 *
 * `*` stops at a separator, `**` crosses them, and `**` followed by a
 * separator also matches nothing at all — so `**\/*.md` covers both `NOTES.md`
 * and `docs/NOTES.md`.
 */
export function globToRegExp(glob: string, flags = ""): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`, flags);
}


// Scope patterns are data: no surface mutation, directory enumeration or inference
// from what happens to exist today. A false negative is a usage error, not a grant.
const PORTABLE_PART = /^[A-Za-z0-9._+@*? -]+$/;
const DOS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
export function isRunScopePath(path: string, glob = false): boolean {
  if (!path || path.length > 1024 || path.trim() !== path || /[\x00-\x1f\x7f]/.test(path)) return false;
  const parts = path.split("/");
  return parts.length <= 64 && parts.every((s) => !!s && s !== "." && s !== ".." &&
    PORTABLE_PART.test(s) && !/[. ]$/.test(s) && !DOS_DEVICE.test(s) &&
    (glob ? (!s.includes("**") || s === "**") : !/[*?]/.test(s)));
}

function validPattern(p: string): boolean {
  return isRunScopePath(p, true) && (p.match(/[*?]/g)?.length ?? 0) <= 8;
}

export function scopeGlobMatches(pattern: string, rel: string): boolean {
  const match = globToRegExp(pattern, process.platform === "win32" ? "i" : "").exec(rel);
  return match !== null && match[0] === rel;
}

function covers(role: string, requested: string): boolean {
  if (!validPattern(role)) return false;
  if (role === requested || role === "**" || role === "**/*") return true;
  if (!/[*?]/.test(requested)) return scopeGlobMatches(role, requested);
  // A literal directory plus a slash cannot also name a similarly prefixed sibling.
  const subtree = /^([^*?]+)\/\*\*$/.exec(role);
  return !!subtree && requested.startsWith(subtree[1]! + "/");
}

export function validateRunWriteScope(
  requested: readonly string[] | undefined,
  roleAllow: readonly string[] | undefined
): readonly string[] | undefined {
  if (requested === undefined) return undefined;
  if (!Array.isArray(requested) || !requested.length || requested.length > 64) {
    throw new Error("--write-allow requires 1 to 64 non-empty project-relative globs");
  }
  const ceiling = (roleAllow ?? []).filter((p) => p.trim().length > 0);
  for (const p of requested) {
    if (typeof p !== "string" || !validPattern(p)) {
      throw new Error("--write-allow: invalid or unsupported project-relative glob: " + JSON.stringify(p));
    }
    if (ceiling.length && !ceiling.some((r) => covers(r, p))) {
      throw new Error("--write-allow: cannot prove " + JSON.stringify(p) + " is within the role's write_allow");
    }
  }
  return Object.freeze([...new Set<string>(requested)].sort());
}
