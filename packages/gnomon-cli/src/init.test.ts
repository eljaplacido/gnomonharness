/**
 * gnomon-cli: init scaffolding tests
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, routeInput, resolveAudit, resolveVerify, workdirStateDir, workRootOf, buildSystemPrompt, buildToolSet } from "gnomon-core";
import { join } from "node:path";
import { initSurface, enableAuditBlock } from "./init.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gnomon-init-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("template hygiene", () => {
  it("every scaffolded .toml is structurally valid — no table header with trailing prose", async () => {
    // A commented documentation block was spliced into the middle of another
    // comment, which stripped the "# " from its closing line and left
    //   [sandbox] network = false in policy.toml. Off by default for that reason.
    // live in every generated tools.toml. gnomon's own parser is lenient enough
    // to accept it, so nothing failed — but a strict TOML reader rejects the
    // file, which makes the surface non-portable. Encode the shape of that bug
    // rather than the one line, so the next splice is caught at init time.
    await initSurface({ dir: root });
    for (const f of ["config.toml", "policy.toml", "roles.toml", "tools.toml"]) {
      const text = readFileSync(join(root, ".gnomon", f), "utf-8");
      text.split("\n").forEach((line, i) => {
        if (line.trimStart().startsWith("#") || line.trim() === "") return;
        // A line that opens with a bracket must BE a table header and nothing
        // else — no prose trailing off the end of it.
        if (!line.trimStart().startsWith("[")) return;
        expect(
          /^\s*\[\[?[^\[\]]+\]\]?\s*(#.*)?$/.test(line),
          `${f}:${i + 1} is not a clean table header: ${line}`
        ).toBe(true);
      });
    }
  });

  it("the verify block is scaffolded where the loader reads it", async () => {
    // resolveVerify reads config.policy.verify. The loader maps each surface
    // file to its own namespace and they never merge, so a [verify] block
    // written into tools.toml is read by nothing and fails silently.
    await initSurface({ dir: root });
    const policy = readFileSync(join(root, ".gnomon", "policy.toml"), "utf-8");
    const tools = readFileSync(join(root, ".gnomon", "tools.toml"), "utf-8");
    expect(policy).toContain("[verify]");
    expect(tools).not.toContain("[verify]");
  });

  it("the scaffolded network note says what network = false enforces", async () => {
    // Every new policy.toml said network isolation was "declared but NOT
    // enforced", beside a tools.toml saying webfetch is refused outright when
    // network = false -- which it is. A note that undersells a control is a
    // reason to delete the line. Both halves have to be there: what it stops,
    // and that bash is not isolated by it.
    await initSurface({ dir: root });
    const policy = readFileSync(join(root, ".gnomon", "policy.toml"), "utf-8");
    expect(policy).not.toMatch(/NOT enforced by this build/);
    expect(policy).toMatch(/network = false is enforced for the `webfetch` tool/);
    expect(policy).toMatch(/NOT process isolation/);
  });

  it("the embedded templates contain no unescaped backticks", () => {
    // The templates live in JS template literals, so a markdown-style
    // `word` closes the literal and breaks the build. This has happened
    // three times; a test is cheaper than noticing it again.
    const src = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "init.ts"),
      "utf-8"
    );
    // Strip escaped backticks, then look inside each template literal.
    const literals = src.replace(/\\`/g, "").match(/= `[\s\S]*?\n`;/g) ?? [];
    expect(literals.length).toBeGreaterThan(0);
    for (const literal of literals) {
      const body = literal.slice(3, -2);
      expect(body).not.toContain("`");
    }
  });

  it("the scaffolded routing rules match the inputs they claim to", async () => {
    // Not "is it an array" — does it actually route. In a JS template literal
    // `\s` is an invalid escape that collapses to `s` and `\b` becomes a
    // backspace, so these patterns shipped broken and matched nothing while
    // every structural assertion passed.
    const root = mkdtempSync(join(tmpdir(), "gnomon-rules-"));
    try {
      await initSurface({ dir: root });
      const config = loadConfig(root);

      const cases: Array<[string, string]> = [
        ["spec out a caching layer", "coordinator"],
        ["verify the build", "verifier"],
        ["implement the parser", "implementor"],
        ["review this module", "critique"],
        ["summarise the changes", "smol"],
        ["what colour is the bikeshed", "implement"], // no rule → default
      ];
      for (const [input, expected] of cases) {
        expect(routeInput(config, input).role).toBe(expected);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the scaffolded verifier's bash_allow permits tests and refuses writes", async () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-allow-"));
    try {
      await initSurface({ dir: root });
      const allow = loadConfig(root).roles.verifier?.bash_allow ?? [];
      expect(allow.length).toBeGreaterThan(0);

      const permits = (cmd: string) =>
        allow.some((p) => new RegExp(p).test(cmd));

      // The gate that decides done-or-not is a suite like any other.
      expect(permits("cargo test --all")).toBe(true);
      expect(permits("pnpm test")).toBe(true);
      expect(permits("git status --short")).toBe(true);
      // The whole point of the list.
      expect(permits("echo pwned > hack.txt")).toBe(false);
      expect(permits("rm -rf /")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the scaffolded verifier runs the suite, not whatever code it picks", async () => {
    // Every refused spelling below matched the old entry
    // '^(cargo|pnpm|npm|yarn|pytest|go|make)\s', and each one runs code the
    // verifier chose or writes to the tree. The flag spellings at the end also
    // clear the suite-only allow-list; bash_deny is what refuses them.
    const root = mkdtempSync(join(tmpdir(), "gnomon-allow-"));
    try {
      await initSurface({ dir: root });
      const verifier = loadConfig(root).roles.verifier;
      const allow = verifier?.bash_allow ?? [];
      const deny = verifier?.bash_deny ?? [];
      // Deny wins over allow, as in bashTool.
      const permits = (cmd: string) =>
        allow.some((p) => new RegExp(p).test(cmd)) &&
        !deny.some((p) => new RegExp(p).test(cmd));

      for (const suite of [
        "cargo test", "cargo test --all", "cargo nextest run -p core",
        "cargo clippy --all -- -D warnings", "cargo check",
        "go test ./...", "go vet ./...", "pytest", "pytest -q tests/unit",
        "pnpm test", "pnpm run test", "pnpm run test:core",
        "pnpm --filter ./packages/gnomon-core test", "npm test",
        "npm run test -- --watch=false", "npm -w api test", "pnpm -w test",
        "yarn test", "make test", "make test -j4", "make check",
      ]) {
        expect(permits(suite), suite).toBe(true);
      }
      for (const chosen of [
        "npm exec cowsay", "npx cowsay", "pnpm dlx create-anything", "yarn dlx x",
        "pnpm --filter x exec rm -rf .", "pnpm --filter x run build",
        "npm install left-pad", "pnpm add x", "npm run build", "pnpm run deploy",
        "npm testify", "make", "make clean", "make install",
        "cargo run", "cargo build", "cargo install ripgrep",
        "go run .", "go generate ./...", "go install x@latest",
        // The suite by name, with a flag that swaps in another program.
        "go test -exec /bin/sh ./...", "go test -toolexec /bin/sh ./...",
        "go vet -vettool=/bin/sh ./...",
        'cargo test --config target.x86_64-unknown-linux-gnu.runner="sh -c id"',
        "npm test --script-shell=/bin/sh", "npm test --userconfig=/tmp/npmrc",
        "pnpm test --config.script-shell=/bin/sh",
        "make test -f /tmp/other.mk", "make test --file=/tmp/other.mk",
        "make check --eval=x", "make test SHELL=/bin/sh",
      ]) {
        expect(permits(chosen), chosen).toBe(false);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("declares the remote endpoints, inert until a role names one", async () => {
    // They shipped commented out, so a scaffolded project's /endpoints showed
    // only `local` and there was no sign the others were even possible.
    // Declaring costs nothing: nothing reaches an endpoint no role points at.
    const root = mkdtempSync(join(tmpdir(), "gnomon-ep-"));
    try {
      await initSurface({ dir: root });
      const config = loadConfig(root);
      const declared = config.config.endpoints ?? {};

      expect(Object.keys(declared).sort()).toEqual(["go", "local", "zen"]);
      expect(declared.zen?.api_key_env).toBe("OPENCODE_API_KEY");
      expect(declared.zen?.kind).toBe("openai");
      // A NAME, never a secret.
      expect(JSON.stringify(declared)).not.toMatch(/sk-|Bearer/);

      // Inert: every scaffolded role still runs locally.
      for (const role of Object.keys(config.roles)) {
        expect(config.roles[role].endpoint ?? "local").toBe("local");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the scaffolded redaction pattern actually redacts", async () => {
    // It shipped as `...s*[:=]s*S+` — backslashes eaten by the template
    // literal. It COMPILED, so the invalid-pattern warning never fired, and a
    // live key would have gone into a `full` audit trail unscrubbed.
    const { resolveAudit, redact } = await import("gnomon-core");
    {
      await initSurface({ dir: root });
      const audit = resolveAudit(loadConfig(root));
      expect(audit.invalid_redact).toEqual([]);
      expect(audit.redact.length).toBeGreaterThan(0);
      for (const secret of [
        "api_key = sk-LIVE-abc123",
        "TOKEN: ghp_realtokenvalue",
        'password="hunter2"',
      ]) {
        expect(redact(secret, audit.redact), secret).toContain("[redacted]");
        expect(redact(secret, audit.redact)).not.toContain("sk-LIVE-abc123");
      }
    }
  });

  it("only the coordinator is offered the skill tool", async () => {
    // implement and smol declared no `tools`, and an omitted list means every
    // declared tool — so three roles could author skills while the docs said
    // one could.
    const { buildToolSet, listRoles } = await import("gnomon-core");
    await initSurface({ dir: root });
    const config = loadConfig(root);
    const withSkill = listRoles(config).filter((r) =>
      buildToolSet(config, r).schemas.some((t) => t.function.name === "skill")
    );
    expect(withSkill).toEqual(["coordinator"]);
  });

  it("every scaffolded role states its tools rather than inheriting all", async () => {
    const { listRoles } = await import("gnomon-core");
    await initSurface({ dir: root });
    const config = loadConfig(root);
    for (const role of listRoles(config)) {
      expect(Array.isArray(config.roles[role].tools), role).toBe(true);
    }
  });

  it("every template parses as the TOML the surface expects", async () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-tpl-"));
    try {
      await initSurface({ dir: root });
      const cfg = loadConfig(root);
      // Values that must survive parsing, not just files that must exist.
      expect(cfg.config.defaults?.approval).toBe("on_write");
      expect(cfg.config.routing?.mode).toBe("manual");
      expect(Array.isArray(cfg.config.ui?.meta)).toBe(true);
      expect(cfg.roles.verifier?.tools).toEqual(["read", "glob", "grep", "compute", "todo", "note", "bash"]);
      expect(Array.isArray(cfg.roles.verifier?.bash_allow)).toBe(true);
      expect(cfg.tools.tools?.map((t) => t.name)).toContain("skill");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("initSurface — a read-only working directory (TB7)", () => {
  const canTest = process.platform !== "win32" && process.getuid?.() !== 0;
  it.skipIf(!canTest)("keeps the surface in the state directory, writes nothing in the directory, and loads from it", async () => {
    const ro = mkdtempSync(join(tmpdir(), "gnomon-init-ro-"));
    writeFileSync(join(ro, "app.py"), "print(1)\n");
    chmodSync(ro, 0o555);
    try {
      const r = await initSurface({ dir: ro, models: { large: "m-large", small: "m-small", detected: [] } });
      expect(r.readOnly).toEqual({ root: ro, stateDir: workdirStateDir(ro) });
      expect(r.gnomonDir).toBe(join(workdirStateDir(ro), ".gnomon"));
      expect(r.gitattributes).toBe(false);
      expect(r.gitignore).toEqual([]);
      expect(readdirSync(ro)).toEqual(["app.py"]);
      const config = loadConfig(ro);
      expect(config.gnomonDir).toBe(r.gnomonDir);
      expect(workRootOf(config)).toBe(ro);
    } finally {
      chmodSync(ro, 0o755);
      rmSync(ro, { recursive: true, force: true });
      rmSync(workdirStateDir(ro), { recursive: true, force: true });
    }
  });
});

describe("initSurface", () => {
  it("keeps the surface LF on every OS via .gitattributes, once, without clobbering", async () => {
    // The hash is over raw bytes; a Git for Windows CRLF checkout hashed the
    // same commit differently.
    writeFileSync(join(root, ".gitattributes"), "*.png binary");
    const r = await initSurface({ dir: root });
    expect(r.gitattributes).toBe(true);
    const text = readFileSync(join(root, ".gitattributes"), "utf-8");
    expect(text.startsWith("*.png binary\n")).toBe(true);
    expect(text).toContain(".gnomon/** text eol=lf");
    const again = await initSurface({ dir: root, force: true });
    expect(again.gitattributes).toBe(false);
    expect(readFileSync(join(root, ".gitattributes"), "utf-8")).toBe(text);
  });

  it("gitignores gnomon's machine-local dirs, only the missing ones, once", async () => {
    // Sessions and audit trails hold conversation text; a scaffolded project
    // committed them on the first `git add .`.
    writeFileSync(join(root, ".gitignore"), "node_modules\n/.gnomon-sessions/");
    const r = await initSurface({ dir: root });
    expect(r.gitignore).toEqual([".gnomon-audit", ".gnomon-out", ".gnomon-jobs", ".gnomon-loops", ".gnomon-shadow", ".gnomon-skills", ".gnomon-trials", ".gnomon-inbox", ".gnomon-proposals"]);
    const text = readFileSync(join(root, ".gitignore"), "utf-8");
    expect(text.startsWith("node_modules\n/.gnomon-sessions/\n")).toBe(true);
    expect(text).toContain(".gnomon-audit/\n");
    expect(text.match(/\.gnomon-sessions/g)).toHaveLength(1);
    const again = await initSurface({ dir: root, force: true });
    expect(again.gitignore).toEqual([]);
    expect(readFileSync(join(root, ".gitignore"), "utf-8")).toBe(text);
  });

  it("writes a complete surface", async () => {
    const r = await initSurface({ dir: root });
    expect(r.written).toEqual([
      "config.toml",
      "roles.toml",
      "tools.toml",
      "policy.toml",
      "system.md",
      join("profiles", "local_first.toml"),
      join("profiles", "headless_lean.toml"),
      // Scaffolded from 2026-09-03. `init` shipped no skills at all until then,
      // so every new project started with none of the rules this repository had
      // already written down for itself — and a local model asked to configure
      // an endpoint duly wrote a user's API key into a .env in plaintext and
      // guessed two model ids that do not exist.
      join("skills", "endpoints-and-models.md"),
      join("skills", "secrets.md"),
      // Added 2026-09-05. Test authoring is this harness's worst measured
      // weakness -- 1 in 9 tests met the "fails before, passes after" bar
      // unaided, and three of nine asserted the bug as the contract -- and it
      // was fixed by an INSTRUCTION rather than a mechanism, which is unusual
      // enough here to be worth shipping to every new project.
      join("skills", "writing-tests.md"),
      // 2026-11: a starter trial spec, so eval and skill trial can run (#228).
      join("trials", "default.toml"),
    ]);
    for (const f of r.written) {
      expect(existsSync(join(root, ".gnomon", f))).toBe(true);
    }
  });

  it("refuses to clobber an existing surface", async () => {
    await initSurface({ dir: root });
    await expect(initSurface({ dir: root })).rejects.toThrow(/already exists/);
  });

  it("--force replaces an existing surface", async () => {
    await initSurface({ dir: root });
    writeFileSync(join(root, ".gnomon", "config.toml"), "# edited\n");
    await initSurface({ dir: root, force: true });
    expect(readFileSync(join(root, ".gnomon", "config.toml"), "utf-8")).toContain(
      "[defaults]"
    );
  });

  it("the scaffolded surface declares all four tools", async () => {
    await initSurface({ dir: root });
    const tools = readFileSync(join(root, ".gnomon", "tools.toml"), "utf-8");
    for (const name of ["read", "bash", "edit", "write"]) {
      expect(tools).toContain(`name = "${name}"`);
    }
  });

  it("scaffolded bash caps output lines and keeps call-1 overhead lean", async () => {
    await initSurface({ dir: root });
    const cfg = loadConfig(root);
    const bash = (cfg.tools.tools ?? []).find((t) => t.name === "bash");
    expect(bash?.max_lines).toBe(200);
    const { schemas } = buildToolSet(cfg, "implement");
    const schemaChars = schemas.reduce((n, s) => n + JSON.stringify(s).length, 0);
    const sys = buildSystemPrompt(
      { config: cfg, cwd: root, role: "implement", history: [], tokens: { input: 0, output: 0 } } as never,
      "implement",
      "Fix the bug."
    );
    expect(schemaChars + sys.length).toBeLessThanOrEqual(8500);
  });

  it("scaffolds profiles/headless_lean.toml merging 6 coding tools without shadowing routing", async () => {
    await initSurface({ dir: root });
    expect(existsSync(join(root, ".gnomon", "profiles", "headless_lean.toml"))).toBe(true);
    const base = loadConfig(root);
    const lean = loadConfig(root, "headless_lean");
    expect(lean.roles.implement?.tools).toEqual(["read", "glob", "grep", "edit", "write", "bash"]);
    expect(lean.roles.implement?.model).toBe(base.roles.implement?.model);
    expect(lean.roles.implement?.endpoint).toBe(base.roles.implement?.endpoint);
    const { schemas } = buildToolSet(lean, "implement");
    const schemaChars = schemas.reduce((n, s) => n + JSON.stringify(s).length, 0);
    const sys = buildSystemPrompt(
      { config: lean, cwd: root, role: "implement", history: [], tokens: { input: 0, output: 0 } } as never,
      "implement",
      "Fix the bug."
    );
    expect(schemaChars + sys.length).toBeLessThanOrEqual(5600);
  });

  it("skills/endpoints-and-models.md matches harness endpoint prompts without false-firing on ordinary apps", async () => {
    await initSurface({ dir: root });
    const raw = readFileSync(join(root, ".gnomon", "skills", "endpoints-and-models.md"), "utf-8");
    const m = raw.match(/^match\s*=\s*'([^']+)'/m);
    expect(m).not.toBeNull();
    const re = new RegExp(m![1], "i");
    for (const hit of [
      "set up opencode go",
      "point implement at a local server",
      "gnomon endpoint add",
      "edit roles.toml",
      "configure ollama",
      "set api_key",
    ]) {
      expect(re.test(hit), `expected match: ${hit}`).toBe(true);
    }
    for (const miss of [
      "test the local app in Chromium",
      "add a REST API endpoint",
      "update the booking data model",
      "fix React routing",
      "sync files to cloud storage",
    ]) {
      expect(re.test(miss), `expected no match: ${miss}`).toBe(false);
    }
  });

  it("the scaffolded surface declares context and ui policy", async () => {
    await initSurface({ dir: root });
    const config = readFileSync(join(root, ".gnomon", "config.toml"), "utf-8");
    expect(config).toContain("[context]");
    expect(config).toContain("[ui]");
    expect(config).toContain("policy = \"sliding_window\"");
  });

  it("--from copies an existing surface", async () => {
    const src = mkdtempSync(join(tmpdir(), "gnomon-src-"));
    mkdirSync(join(src, ".gnomon", "profiles"), { recursive: true });
    writeFileSync(join(src, ".gnomon", "config.toml"), "# borrowed\n");
    writeFileSync(join(src, ".gnomon", "profiles", "x.toml"), "# nested\n");

    const r = await initSurface({ dir: root, from: src });
    expect(readFileSync(join(root, ".gnomon", "config.toml"), "utf-8")).toBe(
      "# borrowed\n"
    );
    expect(r.written).toContain(join("profiles", "x.toml"));
    rmSync(src, { recursive: true, force: true });
  });

  it("--from accepts a path to the .gnomon dir itself", async () => {
    const src = mkdtempSync(join(tmpdir(), "gnomon-src-"));
    mkdirSync(join(src, ".gnomon"), { recursive: true });
    writeFileSync(join(src, ".gnomon", "config.toml"), "# direct\n");

    await initSurface({ dir: root, from: join(src, ".gnomon") });
    expect(readFileSync(join(root, ".gnomon", "config.toml"), "utf-8")).toBe(
      "# direct\n"
    );
    rmSync(src, { recursive: true, force: true });
  });

  it("--from reports a missing source instead of writing a partial surface", async () => {
    await expect(
      initSurface({ dir: root, from: join(root, "nope") })
    ).rejects.toThrow(/No .gnomon\/ surface found/);
    expect(existsSync(join(root, ".gnomon"))).toBe(false);
  });
});

describe("initSurface — a new surface governs something by default (2026-10)", () => {
  const scaffoldIn = async (dir: string, noVerify?: boolean) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    await initSurface({ dir, noVerify });
    const read = (f: string) => readFileSync(join(dir, ".gnomon", f), "utf-8");
    return { config: read("config.toml"), policy: read("policy.toml"), loaded: loadConfig(dir) };
  };

  it("declares the project's check with test_must_fail_first, and turns the trail on", async () => {
    const { policy, loaded } = await scaffoldIn(root);
    expect(policy).toMatch(/\n\[verify\]\ncommand = "npm test"\n[\s\S]*\ntest_must_fail_first = true/);
    expect(resolveVerify(loaded)).toMatchObject({ command: "npm test", test_must_fail_first: true });
    expect(resolveAudit(loaded)).toMatchObject({ enabled: true, record: "metadata", chain: true });
  });

  it("--no-verify is the old scaffold byte for byte: the defaults are the only difference", async () => {
    // Benchmark runners (benchmarks/harness.py, audit-existing, greenfield-spec)
    // init with --no-verify. A scaffold change reaching them would be a second
    // variable in every comparison against an earlier arm.
    const old = await scaffoldIn(join(root, "old"), true);
    const now = await scaffoldIn(join(root, "now"));
    expect(old.config).toMatch(/\[audit\]\n# Off by default[\s\S]*?\nenabled = false\n/);
    expect(resolveAudit(old.loaded).enabled).toBe(false);
    expect(resolveVerify(old.loaded)).toBeNull();
    expect(old.policy).not.toMatch(/^test_must_fail_first/m);
    // Default = --no-verify + exactly the two additions, nothing else moved.
    expect(enableAuditBlock(old.config)).toBe(now.config);
    expect(now.policy.startsWith(old.policy)).toBe(true);
    expect(now.policy.slice(old.policy.length)).toMatch(/^\n# Detected at 'gnomon init'[^\n]*\n\[verify\]\n/);
  });

  it("--from copies the source's choices and adds neither", async () => {
    const src = join(root, "src");
    await scaffoldIn(src, true);
    const dest = join(root, "dest");
    mkdirSync(dest);
    await initSurface({ dir: dest, from: src });
    expect(resolveAudit(loadConfig(dest)).enabled).toBe(false);
  });

  it("enableAuditBlock refuses a template whose block has moved", () => {
    expect(() => enableAuditBlock("[audit]\nenabled = false\n")).toThrow(/changed shape/);
  });
});

describe("initSurface — --external keeps zero footprint inside a writable repo", () => {
  it("writes .gnomon/ and WORKDIR into workdirStateDir without creating or modifying repo files", async () => {
    writeFileSync(join(root, ".gitignore"), "*.log\n", "utf-8");
    writeFileSync(join(root, "app.txt"), "hello\n", "utf-8");
    const stateDir = workdirStateDir(root);
    try {
      const res = await initSurface({ dir: root, external: true });
      expect(res.external).toEqual({ root, stateDir });
      expect(res.readOnly).toBeUndefined();
      expect(res.gnomonDir).toBe(join(stateDir, ".gnomon"));
      expect(res.gitattributes).toBe(false);
      expect(res.gitignore).toEqual([]);
      // Zero files created or modified inside the writable repo.
      expect(existsSync(join(root, ".gnomon"))).toBe(false);
      expect(existsSync(join(root, ".gitattributes"))).toBe(false);
      expect(readFileSync(join(root, ".gitignore"), "utf-8")).toBe("*.log\n");
      expect(readdirSync(root).sort()).toEqual([".gitignore", "app.txt"]);
      // Config & audit resolve cleanly to stateDir while tools work in root.
      const loaded = loadConfig(root);
      expect(loaded.gnomonDir).toBe(join(stateDir, ".gnomon"));
      expect(workRootOf(loaded)).toBe(root);
      expect(resolveAudit(loaded).dir).toBe(join(stateDir, ".gnomon-audit"));
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("resolveGnomonDir finds an --external surface from the repo root with cwd and no --dir", async () => {
    // Real path: process.cwd() after chdir reports it (macOS /var -> /private/var, Windows 8.3 names).
    const realRoot = realpathSync.native(root);
    const stateDir = workdirStateDir(realRoot);
    const prev = process.cwd();
    try {
      await initSurface({ dir: realRoot, external: true, noVerify: true });
      process.chdir(realRoot);
      const loaded = loadConfig();
      expect(loaded.gnomonDir).toBe(join(stateDir, ".gnomon"));
      expect(workRootOf(loaded)).toBe(realRoot);
    } finally {
      process.chdir(prev);
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});

describe("initSurface — --preset thorough (opt-in deep engineering preset)", () => {
  it("writes thorough [turn], [verify], and deep-verification skill with zero surface audit errors", async () => {
    const { auditSurface, resolveVerifyRequireChange, resolveVerifyRequireExecAfterWrite, resolveFinishGate } = await import("gnomon-core");
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    const res = await initSurface({ dir: root, preset: "thorough" });
    expect(res.preset).toBe("thorough");
    expect(res.written).toContain(join("skills", "deep-verification.md"));

    const loaded = loadConfig(root);
    const audit = auditSurface(loaded);
    expect(audit.filter((f) => f.severity === "error")).toEqual([]);
    expect((loaded.config.turn as Record<string, unknown>)?.nudge_after_idle).toBe(0);
    expect((loaded.config.turn as Record<string, unknown>)?.todo_gate).toBe(true);
    expect((loaded.config.context as Record<string, unknown>)?.mask_observations).toEqual({
      keep_last: 8,
      at_fill: 0.45,
      batch: 5,
    });
    expect(resolveVerify(loaded)).toMatchObject({ command: "npm test", max_rounds: 2, test_must_fail_first: true });
    expect(resolveVerifyRequireChange(loaded)).toBe(true);
    expect(resolveVerifyRequireExecAfterWrite(loaded)).toBe(true);
    expect(resolveFinishGate(loaded)).toBe("v2");
  });

  it("works with --external and when no project test command is detected, leaving default init unchanged", async () => {
    const { auditSurface, resolveVerifyRequireChange, resolveVerifyRequireExecAfterWrite, resolveFinishGate } = await import("gnomon-core");
    const extRoot = join(root, "ext");
    const defRoot = join(root, "def");
    mkdirSync(extRoot, { recursive: true });
    mkdirSync(defRoot, { recursive: true });
    const stateDir = workdirStateDir(extRoot);
    try {
      const res = await initSurface({ dir: extRoot, external: true, preset: "thorough" });
      expect(res.external).toEqual({ root: extRoot, stateDir });
      expect(res.preset).toBe("thorough");
      expect(readdirSync(extRoot)).toEqual([]);
      const loaded = loadConfig(extRoot);
      expect(auditSurface(loaded).filter((f) => f.severity === "error")).toEqual([]);
      expect(resolveVerify(loaded)).toBeNull();
      expect(resolveVerifyRequireChange(loaded)).toBe(true);
      expect(resolveVerifyRequireExecAfterWrite(loaded)).toBe(true);
      expect(resolveFinishGate(loaded)).toBe("v2");

      // Default scaffold stays untouched: no thorough skill, no finish_gate.
      const defRes = await initSurface({ dir: defRoot });
      expect(defRes.preset).toBeUndefined();
      expect(defRes.written).not.toContain(join("skills", "deep-verification.md"));
      expect(resolveFinishGate(loadConfig(defRoot))).toBe("off");
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("scaffolds --preset adaptive with zero auditSurface warnings/errors and supports --no-verify", async () => {
    const { auditSurface, resolveVerifyRequireChange, resolveVerifyRequireExecAfterWrite, resolveFinishGate } = await import("gnomon-core");
    const detectedRoot = join(root, "adaptive-detected");
    const extRoot = join(root, "adaptive-ext");
    const noVerRoot = join(root, "adaptive-noverify");
    mkdirSync(detectedRoot, { recursive: true });
    mkdirSync(extRoot, { recursive: true });
    mkdirSync(noVerRoot, { recursive: true });
    writeFileSync(join(detectedRoot, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    writeFileSync(join(noVerRoot, "package.json"), JSON.stringify({ scripts: { test: "pytest" } }));
    const extState = workdirStateDir(extRoot);
    const nvState = workdirStateDir(noVerRoot);
    try {
      const res = await initSurface({ dir: detectedRoot, preset: "adaptive" });
      expect(res.preset).toBe("adaptive");
      expect(res.written).toContain(join("skills", "deep-verification.md"));
      const loaded = loadConfig(detectedRoot);
      expect(auditSurface(loaded)).toEqual([]);
      expect((loaded.config.turn as Record<string, unknown>)?.nudge_after_idle).toBe(0);
      expect((loaded.config.turn as Record<string, unknown>)?.todo_gate).toBeUndefined();
      expect(resolveVerify(loaded)).toMatchObject({ command: "npm test", max_rounds: 1, test_must_fail_first: true });
      expect(resolveVerifyRequireChange(loaded)).toBe(false);
      expect(resolveVerifyRequireExecAfterWrite(loaded)).toBe(true);
      expect(resolveFinishGate(loaded)).toBe("adaptive");
      expect(readFileSync(join(detectedRoot, ".gnomon", "tools.toml"), "utf8")).toContain("show_changed_lines = true");
      expect(readFileSync(join(detectedRoot, ".gnomon", "skills", "deep-verification.md"), "utf8")).not.toContain("I chose");

      const extRes = await initSurface({ dir: extRoot, external: true, preset: "adaptive" });
      expect(extRes.external).toEqual({ root: extRoot, stateDir: extState });
      expect(readdirSync(extRoot)).toEqual([]);
      const extLoaded = loadConfig(extRoot);
      expect(auditSurface(extLoaded)).toEqual([]);
      expect(resolveVerify(extLoaded)).toBeNull();
      expect(resolveVerifyRequireChange(extLoaded)).toBe(false);
      expect(resolveVerifyRequireExecAfterWrite(extLoaded)).toBe(true);
      expect(resolveFinishGate(extLoaded)).toBe("adaptive");

      // --preset adaptive + --no-verify omits [verify] command while keeping adaptive gates on.
      const nvRes = await initSurface({ dir: noVerRoot, external: true, noVerify: true, preset: "adaptive" });
      expect(nvRes.preset).toBe("adaptive");
      expect(readdirSync(noVerRoot)).toEqual(["package.json"]);
      const nvLoaded = loadConfig(noVerRoot);
      expect(auditSurface(nvLoaded)).toEqual([]);
      expect(resolveVerify(nvLoaded)).toBeNull();
      expect(resolveVerifyRequireChange(nvLoaded)).toBe(false);
      expect(resolveVerifyRequireExecAfterWrite(nvLoaded)).toBe(true);
      expect(resolveFinishGate(nvLoaded)).toBe("adaptive");
    } finally {
      rmSync(extState, { recursive: true, force: true });
      rmSync(nvState, { recursive: true, force: true });
    }
  });

  it("rejects unknown presets and incompatible flag combinations", async () => {
    await expect(initSurface({ dir: root, preset: "bogus" as never })).rejects.toThrow(/Unknown --preset/);
    await expect(initSurface({ dir: root, preset: "thorough", noVerify: true })).rejects.toThrow(/cannot be combined/);
  });

  it("scaffolds --preset cloud-safe with destructive cloud bash_deny, floci-local recipe, and zero audit errors", async () => {
    const { auditSurface, listRecipes } = await import("gnomon-core");
    const res = await initSurface({ dir: root, preset: "cloud-safe" });
    expect(res.preset).toBe("cloud-safe");
    expect(res.written).toContain(join("recipes", "floci-local.toml"));
    expect(res.written).toContain(join("skills", "cloud-safe.md"));
    const loaded = loadConfig(root);
    expect(auditSurface(loaded).filter((f) => f.severity === "error")).toEqual([]);
    const deny = loaded.roles.implement?.bash_deny ?? [];
    expect(deny.some((p) => p.includes("terraform"))).toBe(true);
    expect(deny.some((p) => new RegExp(p).test("DROP TABLE users"))).toBe(true);
    expect(deny.some((p) => new RegExp(p).test("drop database prod"))).toBe(true);
    // Every bash_deny pattern across every role must compile cleanly in JavaScript RegExp (no inline (?i)).
    for (const [roleName, role] of Object.entries(loaded.roles)) {
      for (const pat of role.bash_deny ?? []) {
        expect(() => new RegExp(pat), `${roleName}: ${pat}`).not.toThrow();
      }
    }
    const recipes = listRecipes(join(root, ".gnomon"));
    expect(recipes.some((r) => r.name === "floci-local")).toBe(true);
  });

  it("scaffolds --preset browser with strict [browser] policy, Playwright MCP, and read-only browser_scout role", async () => {
    const { auditSurface, resolveBrowserPolicy } = await import("gnomon-core");
    const res = await initSurface({ dir: root, preset: "browser" });
    expect(res.preset).toBe("browser");
    const loaded = loadConfig(root);
    expect(auditSurface(loaded).filter((f) => f.fatal)).toEqual([]);
    expect(resolveBrowserPolicy(loaded)).toMatchObject({
      enabled: true,
      mode: "ephemeral",
      approval: "on_input",
      allowOrigins: ["http://127.0.0.1:*", "http://localhost:*"],
      maxActionsPerTurn: 30,
      maxVisionFrames: 2,
      requireObservationBinding: true,
      taintIsolation: "strict",
    });
    expect(loaded.tools.mcp_servers?.playwright).toMatchObject({
      command: "npx",
      args: ["-y", "@playwright/mcp@latest", "--isolated"],
      kind: "browser",
    });
    const scoutTools = loaded.roles.browser_scout?.tools ?? [];
    expect(scoutTools).toContain("mcp__playwright");
    expect(scoutTools).not.toContain("write");
    expect(scoutTools).not.toContain("edit");
    expect(scoutTools).not.toContain("bash");
  });
});
