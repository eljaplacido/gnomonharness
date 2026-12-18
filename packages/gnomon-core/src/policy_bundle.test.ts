import { describe, expect, it } from "vitest";
import {
  createOrgPolicyBundle,
  enforceMonotonicPolicy,
  verifyOrgPolicyBundle,
} from "./policy_bundle.js";

describe("org policy bundles (hash-pinned monotonic inheritance)", () => {
  it("produces deterministic SHA-256 digests regardless of array ordering", () => {
    const a = createOrgPolicyBundle({
      org: "rihmasto",
      name: "corp-baseline",
      version: "1.0.0",
      rules: {
        bash_deny: ["rm -rf /", "curl * | sh"],
        write_deny: [".env", ".gnomon/**"],
        levels: { write: "prevent", bash: "enforce" },
        min_sandbox: "os",
        allowed_regions: ["EU", "NO"],
        require_audit: true,
      },
    });
    const b = createOrgPolicyBundle({
      org: "rihmasto",
      name: "corp-baseline",
      version: "1.0.0",
      rules: {
        bash_deny: ["curl * | sh", "rm -rf /"],
        write_deny: [".gnomon/**", ".env"],
        levels: { bash: "enforce", write: "prevent" },
        min_sandbox: "os",
        allowed_regions: ["NO", "EU"],
        require_audit: true,
      },
    });
    expect(a.sha256).toBe(b.sha256);
    expect(verifyOrgPolicyBundle(a, b.sha256).ok).toBe(true);
  });

  it("fails closed when bundle content is tampered or pin mismatches", () => {
    const bundle = createOrgPolicyBundle({
      org: "rihmasto",
      name: "corp-baseline",
      version: "1.0.0",
      rules: { min_sandbox: "os", require_audit: true },
    });
    const tampered = {
      ...bundle,
      rules: { ...bundle.rules, min_sandbox: "none" as const },
    };
    expect(verifyOrgPolicyBundle(tampered).ok).toBe(false);
    expect(verifyOrgPolicyBundle(bundle, "0".repeat(64)).ok).toBe(false);
  });

  it("allows monotonic tightening and merges deny lists", () => {
    const org = {
      bash_deny: ["rm -rf /"],
      write_deny: [".env"],
      levels: { write: "prevent" as const, bash: "prevent" as const },
      min_sandbox: "os" as const,
      allowed_regions: ["EU", "NO"],
      require_audit: true,
    };
    const repo = {
      bash_deny: ["git push --force"],
      write_deny: ["secrets/**"],
      levels: { write: "enforce" as const, bash: "enforce" as const },
      min_sandbox: "docker" as const,
      allowed_regions: ["EU"],
      require_audit: true,
    };
    const res = enforceMonotonicPolicy(org, repo);
    expect(res.ok).toBe(true);
    expect(res.violations).toEqual([]);
    expect(res.merged.bash_deny).toEqual(["git push --force", "rm -rf /"]);
    expect(res.merged.write_deny).toEqual([".env", "secrets/**"]);
    expect(res.merged.min_sandbox).toBe("docker");
    expect(res.merged.allowed_regions).toEqual(["EU"]);
  });

  it("rejects any repo attempt to weaken org governance, sandbox, audit, or residency", () => {
    const org = {
      levels: { bash: "enforce" as const, write: "prevent" as const },
      min_sandbox: "os" as const,
      allowed_regions: ["EU"],
      require_audit: true,
    };
    const weakRepo = {
      levels: { bash: "observe" as const },
      min_sandbox: "confined" as const,
      allowed_regions: ["EU", "US"],
      require_audit: false,
    };
    const res = enforceMonotonicPolicy(org, weakRepo);
    expect(res.ok).toBe(false);
    expect(res.violations.map((v) => v.field)).toEqual([
      "levels.bash",
      "min_sandbox",
      "require_audit",
      "allowed_regions",
    ]);
    // Effective merged policy still holds the org baseline floor
    expect(res.merged.levels.bash).toBe("enforce");
    expect(res.merged.min_sandbox).toBe("os");
    expect(res.merged.require_audit).toBe(true);
    expect(res.merged.allowed_regions).toEqual(["EU"]);
  });
});
