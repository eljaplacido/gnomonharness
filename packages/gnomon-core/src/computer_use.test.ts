import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPUTER_USE_SCHEMA,
  DEFAULT_PROTECTED_APPS,
  OBSERVATION_RESIDENCY_SCHEMA,
  OBSERVATION_TAINT_POLICIES,
  computeObservationHash,
  evaluateComputerUseCall,
  evaluateObservationResidency,
} from "./computer_use.js";
import { auditSurface, loadConfig } from "./config.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, "../../../conformance/computer_use.json"), "utf-8"));

describe("governed computer-use policy contract (gnomon.computer_use/1)", () => {
  it("matches conformance/computer_use.json", () => {
    expect(COMPUTER_USE_SCHEMA).toBe(FIXTURE.schema);
    expect(OBSERVATION_RESIDENCY_SCHEMA).toBe(FIXTURE.observation_residency_schema);
    expect([...OBSERVATION_TAINT_POLICIES]).toEqual(FIXTURE.observation_taint_policies);
    expect(DEFAULT_PROTECTED_APPS).toEqual(FIXTURE.default_protected_apps);
    expect(FIXTURE.computer_use_rules).toContain("computer_use:host_browser_unapproved");
    expect(FIXTURE.computer_use_rules).toContain("computer_use:origin_not_allowed");
    expect(FIXTURE.observation_residency_rules).toContain("observation_residency:tainted_off_machine_blocked");
    expect(FIXTURE.observation_residency_rules).toContain("observation_residency:region_refused");
  });

  it("fails closed by default, blocks protected apps, out-of-bounds clicks, and secret typing", () => {
    const off = evaluateComputerUseCall({ action: "screenshot" }, { enabled: false }, "hash1");
    expect(off.decision).toBe("deny");
    expect(off.rule).toBe("computer_use:disabled");

    const pw = evaluateComputerUseCall(
      { action: "click", x: 100, y: 100, targetApp: "1Password" },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(pw.decision).toBe("deny");
    expect(pw.rule).toBe("computer_use:protected_app");

    const oob = evaluateComputerUseCall(
      { action: "click", x: 2500, y: 100 },
      { enabled: true, approval: "never", bounds: { width: 1920, height: 1080 } },
      "hash1"
    );
    expect(oob.decision).toBe("deny");
    expect(oob.rule).toBe("computer_use:out_of_bounds");

    const sec = evaluateComputerUseCall(
      { action: "type", text: "sk-proj-1234567890abcdef1234567890" },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(sec.decision).toBe("deny");
    expect(sec.rule).toBe("computer_use:secret_input");
  });

  it("enforces approval modes (always vs on_input) and emits deterministic SHA-256 audit digests", () => {
    const askAlways = evaluateComputerUseCall({ action: "screenshot" }, { enabled: true }, "hash1");
    expect(askAlways.decision).toBe("ask");

    const allowShot = evaluateComputerUseCall({ action: "screenshot" }, { enabled: true, approval: "on_input" }, "hash1");
    expect(allowShot.decision).toBe("allow");
    expect(allowShot.auditDigest).toMatch(/^[0-9a-f]{64}$/);

    const askClick = evaluateComputerUseCall(
      { action: "click", x: 50, y: 50, targetApp: "Firefox" },
      { enabled: true, approval: "on_input", bounds: { width: 1280, height: 720 }, allowApps: ["firefox"] },
      "hash1"
    );
    expect(askClick.decision).toBe("ask");
    expect(askClick.rule).toBe("computer_use:approval_on_input");
  });

  it("enforces NOCA observation-bound mutating actions and exempts read-only actions", () => {
    const obsA = computeObservationHash("frame-A");
    const obsB = computeObservationHash(Buffer.from("frame-B"));
    expect(obsA).toMatch(/^[0-9a-f]{64}$/);
    expect(obsA).not.toBe(obsB);

    // Missing observation hash denied when binding is required
    const missing = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20 },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(missing.decision).toBe("deny");
    expect(missing.rule).toBe("computer_use:observation_missing");

    // Stale observation hash denied
    const stale = evaluateComputerUseCall(
      { action: "type", text: "hello", expectedObservationHash: obsA },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsB },
      "hash1"
    );
    expect(stale.decision).toBe("deny");
    expect(stale.rule).toBe("computer_use:observation_stale");

    // Matching observation hash permitted (and digest reflects binding)
    const fresh = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20, expectedObservationHash: obsA },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(fresh.decision).toBe("allow");
    const unbound = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20 },
      { enabled: true, approval: "never" },
      "hash1"
    );
    expect(unbound.decision).toBe("allow");
    expect(fresh.auditDigest).not.toBe(unbound.auditDigest);

    // Read-only actions are exempt from observation binding
    const shot = evaluateComputerUseCall(
      { action: "screenshot" },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(shot.decision).toBe("allow");
    const wait = evaluateComputerUseCall(
      { action: "wait" },
      { enabled: true, approval: "never", requireObservationBinding: true, currentObservationHash: obsA },
      "hash1"
    );
    expect(wait.decision).toBe("allow");
  });

  it("fails closed on authenticated host browser (BYOB) reuse unless explicitly opted in with allowed origin", () => {
    const deniedByDefault = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://app.corp.local/dashboard", authenticatedSession: true },
      { enabled: true, approval: "never", allowOrigins: ["corp.local"] },
      "hash1"
    );
    expect(deniedByDefault.decision).toBe("deny");
    expect(deniedByDefault.rule).toBe("computer_use:host_browser_unapproved");

    const allowed = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://app.corp.local/dashboard", authenticatedSession: true },
      { enabled: true, approval: "on_input", allowAuthenticatedHostBrowser: true, allowOrigins: ["corp.local"] },
      "hash1"
    );
    expect(allowed.decision).toBe("allow");
    expect(allowed.auditDigest).toMatch(/^[0-9a-f]{64}$/);

    const askMutating = evaluateComputerUseCall(
      { action: "click", x: 10, y: 20, origin: "https://app.corp.local/dashboard", authenticatedSession: true },
      { enabled: true, approval: "on_input", allowAuthenticatedHostBrowser: true, allowOrigins: ["corp.local"] },
      "hash1"
    );
    expect(askMutating.decision).toBe("ask");
    expect(askMutating.rule).toBe("computer_use:approval_on_input");

    // Digest differs when authenticatedSession or origin is present
    const plain = evaluateComputerUseCall({ action: "screenshot" }, { enabled: true, approval: "on_input" }, "hash1");
    expect(allowed.auditDigest).not.toBe(plain.auditDigest);
  });

  it("enforces HTTP(S)-only origins, deny precedence, subdomain matching, and rejects suffix spoofing", () => {
    for (const badOrigin of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "not a url"]) {
      const v = evaluateComputerUseCall(
        { action: "screenshot", origin: badOrigin },
        { enabled: true, approval: "never" },
        "hash1"
      );
      expect(v.decision, badOrigin).toBe("deny");
      expect(v.rule, badOrigin).toBe("computer_use:invalid_origin");
    }

    // Missing origin fails closed when allowOrigins is set
    const missingOrigin = evaluateComputerUseCall(
      { action: "screenshot" },
      { enabled: true, approval: "never", allowOrigins: ["corp.local"] },
      "hash1"
    );
    expect(missingOrigin.decision).toBe("deny");
    expect(missingOrigin.rule).toBe("computer_use:origin_not_allowed");

    // Suffix spoofing rejected (evil-corp.local != corp.local)
    const spoofed = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://evil-corp.local/login" },
      { enabled: true, approval: "never", allowOrigins: ["corp.local"] },
      "hash1"
    );
    expect(spoofed.decision).toBe("deny");
    expect(spoofed.rule).toBe("computer_use:origin_not_allowed");

    // denyOrigins takes precedence over allowOrigins
    const denied = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://admin.corp.local/" },
      { enabled: true, approval: "never", allowOrigins: ["corp.local"], denyOrigins: ["admin.corp.local"] },
      "hash1"
    );
    expect(denied.decision).toBe("deny");
    expect(denied.rule).toBe("computer_use:origin_denied");

    // Exact origin rule checks scheme + port as well
    const exactOk = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://staging.example.com:8443/path" },
      { enabled: true, approval: "never", allowOrigins: ["https://staging.example.com:8443"] },
      "hash1"
    );
    expect(exactOk.decision).toBe("allow");

    const wrongPort = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://staging.example.com:9443/path" },
      { enabled: true, approval: "never", allowOrigins: ["https://staging.example.com:8443"] },
      "hash1"
    );
    expect(wrongPort.decision).toBe("deny");
    expect(wrongPort.rule).toBe("computer_use:origin_not_allowed");

    // Wildcard subdomain rule matches host and subdomains, not suffix spoofs
    const wildOk = evaluateComputerUseCall(
      { action: "screenshot", origin: "https://docs.example.com" },
      { enabled: true, approval: "never", allowOrigins: ["*.example.com"] },
      "hash1"
    );
    expect(wildOk.decision).toBe("allow");
  });

  it("enforces observation residency taint gating (gnomon.observation_residency/1)", () => {
    // Untainted observation allowed anywhere
    const untainted = evaluateObservationResidency(
      { tainted: false, source: "public_doc" },
      { url: "https://api.openai.com/v1", endpointName: "openai" },
      "surf1"
    );
    expect(untainted.schema).toBe(OBSERVATION_RESIDENCY_SCHEMA);
    expect(untainted.decision).toBe("allow");
    expect(untainted.rule).toBe("observation_residency:untainted");
    expect(untainted.auditDigest).toMatch(/^[0-9a-f]{64}$/);

    // Tainted observation allowed on genuine loopback endpoints under default local_only
    for (const localUrl of ["http://127.0.0.1:11434/v1", "http://localhost:8080/v1"]) {
      const ok = evaluateObservationResidency(
        { tainted: true, source: "host_browser", origin: "https://intranet.corp.local" },
        { url: localUrl, endpointName: "local" },
        "surf1"
      );
      expect(ok.decision, localUrl).toBe("allow");
      expect(ok.rule, localUrl).toBe("observation_residency:local_model_ok");
      expect(ok.locality, localUrl).toBe("loopback");
      expect(ok.forwardsOffMachine, localUrl).toBe(false);
    }

    // Tainted observation denied under default local_only for remote cloud, private LAN, and loopback proxy
    const cloudBlocked = evaluateObservationResidency(
      { tainted: true, source: "host_browser" },
      { url: "https://api.openai.com/v1", endpointName: "openai" },
      "surf1"
    );
    expect(cloudBlocked.decision).toBe("deny");
    expect(cloudBlocked.rule).toBe("observation_residency:tainted_off_machine_blocked");

    const lanBlocked = evaluateObservationResidency(
      { tainted: true, source: "host_browser" },
      { url: "http://192.168.1.50:8080/v1", endpointName: "lan-box" },
      "surf1"
    );
    expect(lanBlocked.decision).toBe("deny");
    expect(lanBlocked.rule).toBe("observation_residency:tainted_off_machine_blocked");
    expect(lanBlocked.locality).toBe("private");

    const proxyBlocked = evaluateObservationResidency(
      { tainted: true, source: "host_browser" },
      { url: "http://127.0.0.1:4000/v1", endpointName: "litellm-proxy", proxy: true },
      "surf1"
    );
    expect(proxyBlocked.decision).toBe("deny");
    expect(proxyBlocked.rule).toBe("observation_residency:tainted_off_machine_blocked");
    expect(proxyBlocked.forwardsOffMachine).toBe(true);

    // warn_cloud asks on admitted cloud route, denies if allowedRegions excludes it
    const warnAsk = evaluateObservationResidency(
      { tainted: true, policy: "warn_cloud", source: "host_browser" },
      { url: "https://eu.example.com/v1", endpointName: "eu-cloud", region: "eu", allowedRegions: ["eu"] },
      "surf1"
    );
    expect(warnAsk.decision).toBe("ask");
    expect(warnAsk.rule).toBe("observation_residency:tainted_cloud_confirm");

    const warnRegionDenied = evaluateObservationResidency(
      { tainted: true, policy: "warn_cloud", source: "host_browser" },
      { url: "https://us.example.com/v1", endpointName: "us-cloud", region: "us", allowedRegions: ["eu"] },
      "surf1"
    );
    expect(warnRegionDenied.decision).toBe("deny");
    expect(warnRegionDenied.rule).toBe("observation_residency:region_refused");

    // allow never bypasses [compliance] allowed_regions
    const allowRegionDenied = evaluateObservationResidency(
      { tainted: true, policy: "allow", source: "host_browser" },
      { url: "https://cloud.example.com/v1", endpointName: "undeclared", allowedRegions: ["eu"] },
      "surf1"
    );
    expect(allowRegionDenied.decision).toBe("deny");
    expect(allowRegionDenied.rule).toBe("observation_residency:region_refused");

    const allowOk = evaluateObservationResidency(
      { tainted: true, policy: "allow", source: "host_browser" },
      { url: "https://eu.example.com/v1", endpointName: "eu-cloud", region: "eu", allowedRegions: ["eu"] },
      "surf1"
    );
    expect(allowOk.decision).toBe("allow");
    expect(allowOk.rule).toBe("observation_residency:explicitly_allowed");

    // Determinism check on auditDigest
    const allowOk2 = evaluateObservationResidency(
      { tainted: true, policy: "allow", source: "host_browser" },
      { url: "https://eu.example.com/v1", endpointName: "eu-cloud", region: "eu", allowedRegions: ["eu"] },
      "surf1"
    );
    expect(allowOk2.auditDigest).toBe(allowOk.auditDigest);
  });

  it("accepts [computer_use] keys in .gnomon/policy.toml without auditSurface warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-cu-cfg-"));
    try {
      mkdirSync(join(dir, ".gnomon"), { recursive: true });
      writeFileSync(
        join(dir, ".gnomon/config.toml"),
        `[endpoints.local]\nurl = "http://127.0.0.1:11434/v1"\nkind = "ollama"\n`
      );
      writeFileSync(
        join(dir, ".gnomon/policy.toml"),
        [
          "[computer_use]",
          "enabled = false",
          'approval = "always"',
          'allow_apps = ["firefox"]',
          'deny_apps = ["1password"]',
          'allow_origins = ["localhost"]',
          'deny_origins = ["admin.corp.local"]',
          "allow_authenticated_host_browser = false",
          'observation_taint_policy = "local_only"',
          "max_actions_per_turn = 25",
          "require_observation_binding = true",
          "",
        ].join("\n")
      );
      writeFileSync(
        join(dir, ".gnomon/roles.toml"),
        `[roles.implement]\nmodel = "qwen3:8b"\nendpoint = "local"\ntools = ["read"]\n`
      );
      writeFileSync(join(dir, ".gnomon/tools.toml"), `[[tools]]\nname = "read"\n`);
      const cfg = loadConfig(dir);
      const cuFindings = auditSurface(cfg).filter((f) => /computer_use/.test(f.where) || /computer_use/.test(f.problem));
      expect(cuFindings).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
