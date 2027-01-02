/**
 * Hash-pinned, offline-verifiable Org Policy Bundles for Gnomon.
 *
 * Closes the org-wide policy distribution gap without violating Rule 1:
 * an organisation publishes a canonical policy bundle + SHA-256 digest;
 * each repository pins that digest in `.gnomon/` and checks in the bundle
 * (or verifies it offline). A repository can ONLY tighten the org baseline
 * (monotonic tightening) — never weaken denied commands, denied paths,
 * governance enforcement levels, sandbox requirements, or residency rules.
 *
 * Zero third-party runtime dependencies.
 */

import { createHash, timingSafeEqual } from "node:crypto";

function safeHexEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf-8");
  const y = Buffer.from(b, "utf-8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export const ORG_POLICY_SCHEMA = "gnomon.org-policy/1";

export type GovLevel = "observe" | "advise" | "prevent" | "enforce";
const LEVEL_RANK: Record<GovLevel, number> = {
  observe: 0,
  advise: 1,
  prevent: 2,
  enforce: 3,
};

export type SandboxMode = "none" | "confined" | "os" | "docker";
const SANDBOX_RANK: Record<SandboxMode, number> = {
  none: 0,
  confined: 1,
  os: 2,
  docker: 3,
};

export interface PolicyRuleset {
  bash_deny?: string[];
  write_deny?: string[];
  levels?: Partial<Record<"write" | "bash" | "network" | "secrets" | "rules" | "ci" | "holdout", GovLevel>>;
  min_sandbox?: SandboxMode;
  allowed_regions?: string[];
  require_audit?: boolean;
}

export interface OrgPolicyBundle {
  schema: typeof ORG_POLICY_SCHEMA;
  org: string;
  name: string;
  version: string;
  rules: PolicyRuleset;
  sha256: string;
}

export interface PolicyViolation {
  field: string;
  orgRequires: string;
  repoDeclares: string;
  message: string;
}

export interface MonotonicCheckResult {
  ok: boolean;
  violations: PolicyViolation[];
  merged: Required<PolicyRuleset>;
}

/** Deterministic canonical JSON serialization (sorted object keys recursively). */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

function normalizeRules(r: PolicyRuleset): PolicyRuleset {
  const dedupSort = (arr?: string[]) =>
    arr && arr.length > 0 ? Array.from(new Set(arr.map((s) => s.trim()).filter(Boolean))).sort() : undefined;
  return {
    ...(dedupSort(r.bash_deny) ? { bash_deny: dedupSort(r.bash_deny) } : {}),
    ...(dedupSort(r.write_deny) ? { write_deny: dedupSort(r.write_deny) } : {}),
    ...(r.levels && Object.keys(r.levels).length > 0 ? { levels: { ...r.levels } } : {}),
    ...(r.min_sandbox ? { min_sandbox: r.min_sandbox } : {}),
    ...(dedupSort(r.allowed_regions) ? { allowed_regions: dedupSort(r.allowed_regions) } : {}),
    ...(r.require_audit !== undefined ? { require_audit: Boolean(r.require_audit) } : {}),
  };
}

export function computeOrgPolicyDigest(payload: Omit<OrgPolicyBundle, "sha256">): string {
  const canonical = canonicalJson({
    schema: payload.schema,
    org: payload.org,
    name: payload.name,
    version: payload.version,
    rules: normalizeRules(payload.rules),
  });
  return createHash("sha256").update(canonical, "utf-8").digest("hex");
}

export function createOrgPolicyBundle(input: {
  org: string;
  name: string;
  version: string;
  rules: PolicyRuleset;
}): OrgPolicyBundle {
  const base: Omit<OrgPolicyBundle, "sha256"> = {
    schema: ORG_POLICY_SCHEMA,
    org: input.org.trim(),
    name: input.name.trim(),
    version: input.version.trim(),
    rules: normalizeRules(input.rules),
  };
  return { ...base, sha256: computeOrgPolicyDigest(base) };
}

export function verifyOrgPolicyBundle(
  bundle: OrgPolicyBundle,
  pinnedSha256?: string
): { ok: boolean; computed: string; reason?: string } {
  if (bundle.schema !== ORG_POLICY_SCHEMA) {
    return { ok: false, computed: "", reason: `Unexpected schema: ${String(bundle.schema)}` };
  }
  if (!bundle.rules || typeof bundle.rules !== "object" || Array.isArray(bundle.rules)) {
    return { ok: false, computed: "", reason: "Bundle rules must be an object" };
  }
  const computed = computeOrgPolicyDigest({
    schema: bundle.schema,
    org: bundle.org,
    name: bundle.name,
    version: bundle.version,
    rules: bundle.rules,
  });
  if (typeof bundle.sha256 !== "string" || !safeHexEqual(computed, bundle.sha256)) {
    return { ok: false, computed, reason: "Bundle content does not match embedded sha256 digest" };
  }
  if (pinnedSha256 && !safeHexEqual(computed, pinnedSha256.trim().toLowerCase())) {
    return {
      ok: false,
      computed,
      reason: `Bundle digest ${computed.slice(0, 12)} does not match repo-pinned sha256 ${pinnedSha256.slice(0, 12)}`,
    };
  }
  return { ok: true, computed };
}

/**
 * Enforces monotonic tightening: a repository policy may add deny patterns,
 * raise governance levels, strengthen sandbox isolation, or narrow allowed
 * residency regions, but may NEVER weaken any org-baseline constraint.
 */
export function enforceMonotonicPolicy(
  orgBaseline: PolicyRuleset,
  repoPolicy: PolicyRuleset
): MonotonicCheckResult {
  const violations: PolicyViolation[] = [];

  // 1. Governance levels: repo cannot lower any family below org baseline
  const families = ["write", "bash", "network", "secrets", "rules", "ci", "holdout"] as const;
  const mergedLevels: NonNullable<PolicyRuleset["levels"]> = {
    write: "prevent",
    bash: "prevent",
    network: "prevent",
    secrets: "prevent",
    rules: "prevent",
    ci: "observe",
  };
  for (const fam of families) {
    const orgLvl = orgBaseline.levels?.[fam];
    const repoLvl = repoPolicy.levels?.[fam];
    if (fam === "holdout" && !orgLvl && !repoLvl) continue;
    if (orgLvl && repoLvl && LEVEL_RANK[repoLvl] < LEVEL_RANK[orgLvl]) {
      violations.push({
        field: `levels.${fam}`,
        orgRequires: orgLvl,
        repoDeclares: repoLvl,
        message: `Repository lowered governance level for "${fam}" from org baseline "${orgLvl}" to "${repoLvl}"`,
      });
    }
    const effective =
      orgLvl && repoLvl
        ? LEVEL_RANK[repoLvl] >= LEVEL_RANK[orgLvl]
          ? repoLvl
          : orgLvl
        : orgLvl ?? repoLvl ?? mergedLevels[fam];
    mergedLevels[fam] = effective;
  }

  // 2. Sandbox isolation: repo cannot choose weaker sandbox than org baseline
  const orgSb = orgBaseline.min_sandbox;
  const repoSb = repoPolicy.min_sandbox;
  if (orgSb && repoSb && SANDBOX_RANK[repoSb] < SANDBOX_RANK[orgSb]) {
    violations.push({
      field: "min_sandbox",
      orgRequires: orgSb,
      repoDeclares: repoSb,
      message: `Repository weakened sandbox from org baseline "${orgSb}" to "${repoSb}"`,
    });
  }
  const mergedSandbox: SandboxMode =
    orgSb && repoSb
      ? SANDBOX_RANK[repoSb] >= SANDBOX_RANK[orgSb]
        ? repoSb
        : orgSb
      : orgSb ?? repoSb ?? "confined";

  // 3. Audit trail requirement
  if (orgBaseline.require_audit === true && repoPolicy.require_audit === false) {
    violations.push({
      field: "require_audit",
      orgRequires: "true",
      repoDeclares: "false",
      message: "Repository attempted to disable audit trail required by org baseline",
    });
  }
  const mergedAudit = Boolean(orgBaseline.require_audit || repoPolicy.require_audit);

  // 4. Residency regions: if org restricts allowed_regions, repo must be a subset
  const orgRegions = orgBaseline.allowed_regions?.map((s) => s.toUpperCase()) ?? [];
  const repoRegions = repoPolicy.allowed_regions?.map((s) => s.toUpperCase()) ?? [];
  let mergedRegions: string[] = [];
  if (orgRegions.length > 0 && repoRegions.length > 0) {
    const orgSet = new Set(orgRegions);
    const extras = repoRegions.filter((r) => !orgSet.has(r));
    if (extras.length > 0) {
      violations.push({
        field: "allowed_regions",
        orgRequires: orgRegions.join(","),
        repoDeclares: repoRegions.join(","),
        message: `Repository declared regions outside org residency policy: ${extras.join(", ")}`,
      });
    }
    mergedRegions = repoRegions.filter((r) => orgSet.has(r)).sort();
  } else if (orgRegions.length > 0) {
    mergedRegions = Array.from(new Set(orgRegions)).sort();
  } else {
    mergedRegions = Array.from(new Set(repoRegions)).sort();
  }

  // 5. Deny lists: union (always monotonic tightening)
  const mergedBashDeny = Array.from(
    new Set([...(orgBaseline.bash_deny ?? []), ...(repoPolicy.bash_deny ?? [])])
  ).sort();
  const mergedWriteDeny = Array.from(
    new Set([...(orgBaseline.write_deny ?? []), ...(repoPolicy.write_deny ?? [])])
  ).sort();

  return {
    ok: violations.length === 0,
    violations,
    merged: {
      bash_deny: mergedBashDeny,
      write_deny: mergedWriteDeny,
      levels: mergedLevels,
      min_sandbox: mergedSandbox,
      allowed_regions: mergedRegions,
      require_audit: mergedAudit,
    },
  };
}
