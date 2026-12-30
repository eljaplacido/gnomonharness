# Gnomon Harness x Cross-Agent Governance Layer x Open Benchmarking, Evaluation and Auditing Protocol 

When you want more reliable, efficient and verifiable AI development & governance

<p>
  <a href="https://gnomonharness.com"><b>Website (gnomonharness.com)</b></a> ·
  <a href="https://www.youtube.com/watch?v=TfLuAAv0XfY"><b>Walkthrough Video (YouTube)</b></a> ·
  <a href="https://gnomonharness.com/integrations.html"><b>Integrations</b></a> ·
  <a href="https://gnomonharness.com/whitepaper/gnomon-v0623-benchmarks-and-features-deck.pdf"><b>v0.6.23 8-Slide Deck (PDF)</b></a> ·
  <a href="https://gnomonharness.com/whitepaper/gnomon-v0623-release-benchmarks-integrations-onepager.pdf"><b>One-Pager (PDF)</b></a> ·
  <a href="https://gnomonharness.com/whitepaper/gnomon-deterministic-ai-harness.pdf"><b>11-Slide Architecture Deck (PDF)</b></a> ·
  <a href="docs/GUIDE.md"><b>Guide</b></a> ·
  <a href="https://www.npmjs.com/package/gnomon-harness"><b>npm (<code>gnomon-harness</code>)</b></a> ·
  <a href="https://github.com/eljaplacido/gnomonharness/releases"><b>Releases</b></a>
</p>

**A coding agent whose behaviour is fixed by files in your repository, not by
your machine.**

**1. Download & install**

```bash
# Linux / macOS — needs Node >= 22 (the installer tells you how if it is missing)
curl -fsSL https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.ps1 | iex
```

**2. Set up your project** → **3. Launch**

```bash
cd my-project
gnomon setup       # scan the machine, pick a model, write .gnomon/ only on your yes
gnomon launch      # start working
# optional: gnomon dashboard   (the same steps and project records in a browser)
```

The installer installs v0.6.23, the latest release. v0.6.23 is also published
to npm as `gnomon-harness` (`npm i -g gnomon-harness`). The installer also
brings the native binaries; see [Install](#install). Update with `gnomon update`;
`gnomon uninstall` prints how to remove it.

<p align="center">
  <a href="https://www.youtube.com/watch?v=TfLuAAv0XfY">
    <img src="site/assets/gnomon-overview-poster.png" alt="Watch the Gnomon v0.6.22 Walkthrough Video: Harness × Governance Layer × Open Protocol" width="820">
  </a>
</p>
<p align="center"><sub>
  <b>Walkthrough &amp; overview videos</b> —
  <a href="https://www.youtube.com/watch?v=TfLuAAv0XfY">YouTube Walkthrough (v0.6.22)</a> ·
  <a href="https://gnomonharness.com/#overview-video">Watch inline on gnomonharness.com</a> ·
  <a href="https://github.com/eljaplacido/gnomonharness/releases/download/v0.6.21/gnomon-overview.mp4">Architectural MP4 (38.4 MB)</a> ·
  <a href="https://gnomonharness.com/whitepaper/gnomon-v0623-benchmarks-and-features-deck.pdf">v0.6.23 8-Slide Deck (PDF)</a> ·
  <a href="https://gnomonharness.com/whitepaper/gnomon-v0623-release-benchmarks-integrations-onepager.pdf">One-Pager (PDF)</a>
</sub></p>

Point it at a project, and everything that decides how it acts — which models,
which roles, which tools each role may touch, when it must ask permission —
lives in one directory called `.gnomon/`. That directory is hashed. Clone the
repo on another machine and you get the same agent.

## Get started in 3 steps

1. **Scan your machine and plug in a local model.** In your project, run
   `gnomon setup`. It inspects your OS, RAM, GPU and running model servers,
   recommends a model from a dated catalog (`qwen3.6:35b` on 24 GB+ VRAM or
   64 GB+ unified memory; smaller models below that), downloads only on your
   yes, and offers a ~10 s speed check.
2. **Connect a cloud model (optional).** Pick OpenCode Go, OpenRouter,
   OpenCode Zen or any OpenAI-compatible URL. API keys are read hidden and
   stored outside the repository (`gnomon key set`). Setup suggests local-only
   or cloud-first. Two hybrid modes are opt-in: plan-in-cloud (`--mode hybrid`)
   and local-first with cloud rescue (`[roles.<name>.escalate]`,
   [details](#local-first-cloud-rescue--rolesnameescalate) and
   [docs/benchmarks/HYBRID.md](docs/benchmarks/HYBRID.md)).
3. **Accept the diff, then `gnomon launch`.** Setup shows its change to
   `.gnomon/` as a diff and writes it only on your yes; `gnomon dashboard`
   walks the same steps and shows project records in a browser. `gnomon doctor`
   re-checks the machine any time without modifying anything.

Scripted, with nothing asked: `gnomon setup --json` prints the proposal and
exits 4; add `--yes` to write it, and `--expect-proposal <proposal.digest>` to
write only that reviewed change. `--yes` never downloads or spends:
`--pull qwen3.6:35b` names a download, and `--cloud-endpoint opencode-go
--cloud-model deepseek-v4.1-flash` names a cloud model. In a browser,
`gnomon dashboard` walks the same steps as buttons.

> **Start here: [the gnomon guide](docs/GUIDE.md).** What gnomon is in one page,
> a [five-minute quick start](docs/GUIDE.md#4-quick-start-five-minutes-to-a-first-useful-result)
> on a local or a cloud model, copy-paste [model recipes](docs/GUIDE.md#5-model-setup-recipes)
> (Ollama, llama.cpp, OpenRouter, OpenCode, hybrid local + cloud),
> [troubleshooting](docs/GUIDE.md#9-troubleshooting) and an [FAQ](docs/GUIDE.md#10-faq).
> Setting gnomon up for someone as an AI agent? Follow
> [the agent procedure](docs/GUIDE.md#11-for-agents-configuring-gnomon).
> This README is the full reference.

<p align="center">
  <img src="docs/img/gnomon-session.png" alt="A gnomon session: the startup banner naming the role, model and the tools withheld from it; a glob and a read; an approval gate showing the exact diff before the edit is allowed; then the result and a meta line" width="820">
</p>

<p align="center"><sub>
  One real turn against a local <code>qwen3.6:35b</code>. Note the third block:
  <b>nothing is written until you have seen the diff.</b> The banner above it
  lists the tools this role does <i>not</i> get — that list comes from
  <code>.gnomon/</code>, not from a prompt.<br>
  Regenerate with <code>scripts/render_terminal_png.py</code>; it renders a real
  captured session, so this image cannot drift from what the harness prints.
</sub></p>

### Why "gnomon"

The **gnomon** is the blade on a sundial — the part that casts the shadow.

It is also the only part that does not move. The sun travels, the shadow
sweeps the hours, but the blade is fixed, and that is precisely why the dial
can be read at all. Take the gnomon away and you have a decorated stone.

That is the whole design in one object. The model varies, the conversation
wanders, the tools do different things each run — and the `.gnomon/` directory
does not. Behaviour is readable because something is holding still.

<p align="center">
  <img src="docs/img/gnomon-sundial.jpg" alt="A sundial: the gnomon is the fixed blade whose shadow marks the hour" width="440">
</p>

> **Status: working, pre-1.0.** 5849 TypeScript tests (4711 core, 1112 cli, 18
> natives, 8 tui) and 123 Rust tests — **5972 total**, verified against the
> test runners on every `.gnomon/ci.sh` run. CI runs the full TypeScript suite
> on **Linux, macOS and Windows**, and Rust tests plus `clippy` on Linux
> ([.github/workflows/ci.yml](.github/workflows/ci.yml)). Interfaces may still
> move; read [Known Limits](#known-limits) before depending on this.

---

## Contents

- [Get started in 3 steps](#get-started-in-3-steps)
- [The gnomon guide](docs/GUIDE.md): quick start, model recipes, FAQ
- [Why "gnomon"](#why-gnomon)
- [Why this exists](#why-this-exists)
- [What actually happens when you type](#what-actually-happens-when-you-type)
- [Architecture](#architecture)
- [The specify → contract → test → implement → verify loop](#the-specify--contract--test--implement--verify-loop)
- [Specs, contracts and tests — how the harness holds itself to this](#specs-contracts-and-tests--how-the-harness-holds-itself-to-this)
- [The Six Rules](#the-six-rules)
- [Install](#install)
- [Quick Start](#quick-start)
- [Architecture Layout](#architecture-layout)
- [The Surface — `.gnomon/`](#the-surface--gnomon)
- [Roles and the Trust Dial](#roles-and-the-trust-dial)
- [Tools and Safety](#tools-and-safety)
- [Context and Memory](#context-and-memory)
- [Sessions](#sessions)
- [Governance and Audit](#governance-and-audit)
- [Governing other harnesses](#governing-other-harnesses)
- [In your editor — `gnomon acp`](#in-your-editor--gnomon-acp)
- [The command center — `gnomon dashboard`](#the-command-center--gnomon-dashboard)
- [CLI Reference](#cli-reference)
- [Interactive Commands](#interactive-commands)
- [Adopting gnomon in an Existing Project](#adopting-gnomon-in-an-existing-project)
- [Determinism and Contracts](#determinism-and-contracts)
- [Known Limits](#known-limits)
- [Where gnomon sits](docs/POSITIONING.md)
- [gnomon Bench Standards](docs/benchmarks/README.md): proposed open benchmarks for what the harness decides (draft v0.1)
- [Benchmark your own harness](benchmarks/kit/README.md): the way gnomon benchmarks itself (method, pre-registration template, a stdlib analyzer, a wire-metering relay, the GBS specs)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

---

## Why this exists

Ask most coding agents *why did you do that* and there is no answer to give.
Configuration is scattered across global dotfiles, environment variables and
per-machine state, so the same repository behaves differently for two people
and nobody can say which difference mattered.

gnomon takes the opposite position: **behaviour is a property of the
repository.** One directory declares the models, the roles, the tools, the
approval policy, the context strategy. It is content-hashed, and that hash is
stamped on every record the harness emits. If behaviour changed, the hash
changed, and you can see exactly which file moved.

That single constraint decides most of the design. It is why skills are
proposed rather than self-applied, why the audit trail lives *outside* the
hashed directory, and why routing rules are declared regular expressions
instead of a model's judgement.

---

## What actually happens when you type

No hand-waving — this is the real path, in order.

```mermaid
flowchart TD
    A["you type a line"] --> B{"slash command?"}
    B -- yes --> B1["handled locally, no model call"]
    B -- no --> C["pick the role<br/>manual · suggest · auto"]
    C --> D["load skills whose pattern<br/>matches this input"]
    D --> E["build the context window<br/>recent turns + summary"]
    E --> F["send: system + skills + history<br/>+ tool schemas for THIS role"]
    F --> G{"model asks for<br/>a tool?"}
    G -- "no, prose" --> M["answer"]
    G -- yes --> H{"gated by<br/>approval policy?"}
    H -- yes --> I["show diff or command<br/>y · all-turn · session · no"]
    H -- no --> J
    I -- declined --> R["refusal recorded"]
    I -- approved --> J["execute under sandbox<br/>+ bash_allow"]
    J --> K["feed result back"]
    K --> L{"hit max_steps?"}
    L -- no --> F
    L -- yes --> N["compact working context,<br/>continue next leg"]
    N --> F
    M --> O["record outcome bucket<br/>save session · append audit"]
    R --> O
```

Three things in that path are worth pulling out, because they are where the
guarantees live.

**The model is only offered the tools its role may use.** Not asked to avoid
others — they are absent from the schema list it receives. A `verifier` has no
`write` tool to call.

**Under the default gate (`approval.gate = "on_write"`), nothing that changes
your repository runs before you see it.** Writes and edits show a real diff;
commands show the command. `bash` is gated too, because a command can write
anything. Setting `approval.gate = "never"`, granting `[s]ession` consent, or
passing `gnomon task --yes` explicitly opts out of per-action prompts.

**Every step lands in one of three buckets** — `result`, `refusal`,
`apparatus_failure` — with no composite verdict. A declined approval is a
refusal. A timeout that ends the turn unrecovered is an apparatus failure; one
the model recovers from is recorded on that step but does not stamp the turn. A
tool that ran and returned a
non-zero exit is a *result*: the tool worked.

---

## Architecture

```mermaid
flowchart LR
    subgraph SURFACE[".gnomon/ — the surface, content-hashed"]
        S1["config.toml<br/>defaults · context · ui<br/>routing · endpoints · audit · resilience"]
        S2["roles.toml<br/>model · endpoint<br/>tools · budgets"]
        S3["tools.toml<br/>policy.toml<br/>system.md"]
        S4["skills/<br/>learned notes"]
    end

    subgraph TS["TypeScript — the loop"]
        T1["gnomon-core<br/>turns · tools · context<br/>skills · audit · sessions"]
        T2["gnomon-cli"]
    end

    subgraph RS["Rust — the verifiable parts"]
        R1["gnomon-surface<br/>hash + manifest"]
        R2["gnomon-edit<br/>structural edits"]
        R3["gnomon-exec<br/>bash under exec = os"]
    end

    SURFACE --> T1
    T2 --> T1
    T2 --> RS
    T1 --> OUT["outside the surface:<br/>.gnomon-sessions/<br/>.gnomon-audit/<br/>.gnomon-jobs/<br/>.gnomon-out/"]
```

**Rust owns the surface hash.** `gnomon-surface` is the authority on what a
surface hashes to, and `conformance/manifest_golden.json` pins it. The
TypeScript side computes the same hash independently, and a test holds the two
together; they disagreed once, and that test is why they no longer can.

`gnomon-edit` backs the `apply` and `simulate` commands. **`gnomon-exec` backs
one thing: `bash` under `[sandbox] exec = "os"`.** There every command runs
through `gnomon-exec sandbox`, which applies the kernel sandbox and then execs
the shell (see [`exec`](#exec--where-bash-actually-runs)). Nothing else calls
it: `gnomon-natives`'s `runSessionStep` still has zero call sites, and `gnomon
session` runs each command through `SessionManager.run` in `session.ts`, which
is `node:child_process.spawn` with `shell: true`. **Otherwise nothing Rust is in
the agent loop:** the `edit` tool is a TypeScript exact-string replace, and
`bash` under `exec = "off"` (the default) is `child_process.spawn` with a
timeout.

**TypeScript owns the loop** — turns, tool execution, context, skills, audit,
sessions.

**Sessions and audit trails live outside `.gnomon/` on purpose.** Writing a log
inside a content-hashed directory would change the surface hash on every turn
and make drift detection meaningless.

---

## The specify → contract → test → implement → verify loop

This is where I should be careful, because the honest answer is more useful
than the marketing one.

**What gnomon enforces: capability boundaries.** Three roles ship with
deliberately different reach.

| Role | Tools | Cannot |
|---|---|---|
| `coordinator` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `task`, `write`, `skill` | **edit**, and every path outside `write_allow` — so a planning turn can neither revise code nor create it |
| `implementor` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `write`, `edit`, `bash` | — |
| `verifier` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `bash` (allow-listed) | **write, edit** — cannot alter what it judges |

That separation is real and testable. Ask the verifier to create a file and it
cannot: there is no `write` tool in what it was offered. Ask it to do the same
through `bash` and the command is refused, because `bash_allow` narrows it to
test commands.

```toml
[roles.verifier]
tools = ["read", "glob", "grep", "compute", "todo", "bash"]
bash_allow = ['^(cargo (test|clippy)|pnpm (run )?test(:[\w-]+)?|pytest|go test|make (test|check))(\s|$)', '^septacore check\b']  # septacore optional/external
```

That second line matters more than it looks. **`bash` can write anything**, so
`tools = ["read", "glob", "grep", "compute", "todo", "bash"]` is *not* read-only on its own. An audit of this
harness caught exactly that: a verifier with no write tool created a file
through `bash` on its first attempt.

And `bash_allow` narrows the *entry point*, not what the test process does:
an allowed `npm test` runs the project's own `pretest`, a `make test` the
Makefile. To make the verifier unable to change what it judges, give it a
read-only project under the container (since v0.5.1):

```toml
[roles.verifier]
exec = "docker"
source = "read_only"   # the project mounted read-only; HOME and TMPDIR on a scratch /tmp
```

`source = "read_only"` without `exec = "docker"`, or misspelt, stops the run:
on the host nothing could enforce it. A session that started read-only stays
read-only if the surface changes mid-session.

**What gnomon does not enforce: the sequence.** There is no orchestrator that
runs coordinator → implementor → verifier and gates on the verifier's exit
code. The order is yours. What the harness gives you is the assurance that when
you are in the verifier, it *cannot* have edited the thing it is judging — and
that the transition was recorded.

Routing can help you follow the loop without thinking about it:

```toml
[[routing.rules]]
role = "coordinator"
match = '^\s*(spec|specify|design|plan|contract)\b'
why = "intent and contracts"
```

With `mode = "suggest"` the harness proposes the role and shows what it could
reach, and you confirm:

```
  ⇢ suggest: implement → coordinator  (intent and contracts)
    coordinator can use: read, glob, grep, compute, todo, note, task, write, skill
  └ [y]es once · [a]lways · [N]o
```

With `mode = "auto"` it routes and tells you which rule fired. Either way the
rules are declared data, not a model's opinion — the same input picks the same
role on every machine.

**Where done-or-not is decided.** The gate is a command the surface names, not
a model's opinion — any shell command satisfies the `verifier` role's
`bash_allow`, and the optional `[verify]` block runs one (`pytest`, `cargo
test`, `make`, `.gnomon/ci.sh`) after a turn and hands it back on failure. That
works with nothing external installed.
SeptaCore (the author's own verification plane; private and unreleased) is
*one* such gate — a repository-native verification plane any shell can drive,
which this repository's own surface happens to use; gnomon does not require it.
gnomon deliberately does not build a *second* gate of its own, because that
would be duplicated mechanism.

---

## Specs, contracts and tests — how the harness holds itself to this

The same paradigm applies to gnomon's own development, and it is checkable
rather than asserted.

**Contracts are published data, not prose.** `conformance/` holds golden
fixtures that pin the observable behaviour:

| Fixture | Pins |
|---|---|
| `manifest_golden.json` | The surface manifest and its hash |
| `exit_codes.json` | Exit code → bucket, all nine values |
| `enumerations_golden.json` | Legal values for `edit_format`, `sandbox`, `approval`, `role_profile`, `exec` |
| `session_golden.json` | The session record shape |

`gnomon enumerations` prints the contract; `.gnomon/ci.sh` checks the code
against every fixture and computes the manifest twice to prove it is
deterministic.

**Documentation is tested like code.** `packages/gnomon-cli/src/docs.test.ts`
checks this README against the implementation: every CLI command it lists is
dispatched, every slash command it names is registered *and* reachable by Tab,
every default it quotes is what a scaffolded surface actually has, every file
it points at exists. Much of this repository's history is documented behaviour
that was not the behaviour, so the docs carry tests.

**Claims are pinned by the test that would fail without them.** A hash of the
right shape is not a hash of the right thing: the surface hash was a constant
for months while every structural assertion passed. The tests now assert that
sources are actually hashed, that the hash tracks a change, and that both
implementations agree.

---

## The Six Rules

1. **No machine-scoped configuration.** Everything lives in `.gnomon/`.
   No `~/.gnomon/`, no `$XDG_CONFIG_HOME`, no global defaults.

2. **Every session emits a manifest**, content-addressed over the surface — a
   list of every file in `.gnomon/` with its SHA256. Absence is part of the
   hash: a missing file ≠ an empty file.

3. **Tool schemas are declared data**, resolved from `.gnomon/tools.toml`,
   sorted, hashed. Unreachable tools produce a refusal, never a shorter list.

4. **Three outcome buckets:** `result` / `refusal` / `apparatus_failure`.
   No composite verdict. Every step carries its bucket; the reader decides.

5. **Published, versioned exit contract.** See [docs/CONTRACTS.md](docs/CONTRACTS.md).
   Exit codes 0–1 → `result`, 2–4 → `refusal`, 10–13 → `apparatus_failure`.

6. **Published enumerations.** `gnomon enumerations` prints the allowed values
   for `edit_format`, `sandbox`, `approval`, `role_profile`, `exec`.

---

## Install

> New here? **[GETTING_STARTED.md](GETTING_STARTED.md)** is the shortest path —
> install, launch, first task. This section and the next cover the same ground
> in more detail.

Node >= 22 and nothing else. **Use the installer below.** It installs the
latest release, v0.6.22, together with the native binaries:

```bash
curl -fsSL https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.sh | sh
```

```powershell
irm https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.ps1 | iex
```

Then run `gnomon setup` in your project (it scans the machine, recommends a
model and writes `.gnomon/` on your yes), or `gnomon dashboard` for the same
steps in the browser, which ends with the command to start. To go straight
into setup after the install, add `--setup` (setup still asks before every
download and write):

```bash
curl -fsSL https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.sh | sh -s -- --setup
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/eljaplacido/gnomonharness/master/scripts/install.ps1))) -Setup
# or: $env:GNOMON_SETUP = '1' before the irm | iex line
```

The package is also published to npm, from v0.5.0 on. v0.6.9 arrives there
once the release's npm workflow completes (`npm view gnomon-harness version`
prints 0.6.9); until then the registry has 0.6.8:

```bash
npm i -g gnomon-harness
```

That gives you `gnomon` (the package is `gnomon-harness`: the name `gnomon` on
npm belongs to an unrelated logging utility). It covers `launch`, `prompt`,
`task`, `acp` and `init`. The installer also fetches the native binaries that
`surface`, `enumerations`, `session`, `apply` and `simulate` need.

The installer ([`scripts/install.sh`](scripts/install.sh),
[`scripts/install.ps1`](scripts/install.ps1)) checks Node and, if it is missing
or older than 22, prints the command for your OS instead of running one as root.
It resolves the latest published release (`GNOMON_VERSION=0.6.9` pins one; a
draft release cannot be pinned), installs the
npm package — from the registry when that version is published there, from
the release's own tarballs when it is not (an older pin, or the minute between
a release and its npm publish) — and puts the native binaries in
`~/.local/share/gnomon/bin` (`%LOCALAPPDATA%\gnomon\bin`), where gnomon finds
them with no environment variable. Every download is checked against the
release's `SHA256SUMS`; a mismatch stops the install before anything is
installed. No sudo: when npm's global prefix is not writable it installs under
`~/.local` and tells you if that is not on your PATH.

**Updating.** `gnomon update` shows this version, the latest and its changelog,
then re-runs the installer (`--check` only reports). An interactive `launch` or
`prompt` may print one line, at most once a day, when a newer release exists;
never under `task`, `--json`, CI or a pipe. `GNOMON_NO_UPDATE_CHECK=1` or
`gnomon update --notice off` turns it off. The check's cache lives beside the
binaries, never in `.gnomon/`. Every network destination gnomon contacts, and
how to turn each off, is in [docs/PRIVACY.md](docs/PRIVACY.md). There is no
telemetry.

**Uninstalling.** `gnomon uninstall` prints the exact commands for how this
copy was installed. For a default install that is:

```bash
npm rm -g gnomon-harness gnomon-core gnomon-natives gnomon-tui   # add --prefix ~/.local if it went there
rm -rf ~/.local/share/gnomon/bin ~/.local/share/gnomon/update-check.json
```

All four names, because a release-tarball install makes each a separate global
package, and `npm rm -g gnomon-harness` alone leaves three behind. Your stored
keys (`~/.local/share/gnomon/credentials.json`) and each project's `.gnomon/`
are left alone.

**By hand from the release**, without the registry — the same four packages
the release job builds, refuses to publish unless they install and run, and
then publishes to npm byte for byte:

```bash
V=0.6.9; B=https://github.com/eljaplacido/gnomonharness/releases/download/v$V
npm i -g $B/gnomon-core-$V.tgz $B/gnomon-natives-$V.tgz $B/gnomon-tui-$V.tgz $B/gnomon-harness-$V.tgz
```

<!-- bash only: `V=0.6.9` is not an assignment in PowerShell, and `$B/...` is
not a path there. The installer one-liners above are the cross-shell route. -->

From the registry this is `npm i -g gnomon-harness` (or
`npm i -g gnomon-harness@<version>` to pin), which resolves the other three by
name. Releases reach npm when they are published on GitHub, by
[`publish-npm.yml`](.github/workflows/publish-npm.yml), with npm provenance,
authenticated by npm trusted publishing
([docs/RELEASING.md](docs/RELEASING.md) → "Publishing to npm"). Versions 0.3.3
to 0.4.5 never reached the registry; v0.5.0 is the first release to be
published there since 0.3.2, once that workflow completes. An older pin installs from the release tarballs above (the
installer does this by itself).

Requires **Node ≥ 22** and a model endpoint — [Ollama](https://ollama.com) for
local inference, or any OpenAI-shaped API. A **Rust toolchain** is needed only
for `surface`, `enumerations`, `session`, `apply` and `simulate`, and only when
building from source — the installer fetches prebuilt ones. Building from source additionally wants
**pnpm 9**. **Linux, macOS and Windows** — all three run the full TypeScript suite
in CI. Windows needs **Git for Windows** for the POSIX shell the `bash` tool
uses on every platform (WSL2 also works, but is not required). See
[GETTING_STARTED.md](GETTING_STARTED.md) for the per-platform steps.

```bash
git clone https://github.com/eljaplacido/gnomonharness.git ~/gnomon
cd ~/gnomon && pnpm run setup
```

`setup` installs dependencies, builds all four Rust binaries, and puts `gnomon`
on your PATH. `surface`, `enumerations` and `session` use
`gnomon-surface`/`gnomon-enums`, and `apply` and `simulate` use `gnomon-edit`.
`gnomon-exec` is used only by the `bash` tool when `[sandbox] exec = "os"` is
configured (`gnomon session` runs commands via Node). `launch`, `prompt`,
`task` and `init` need no native binaries unless `exec = "os"` is enabled.

If pnpm prints `WARN ... has no binaries`, **that is a failure**: with
`PNPM_HOME` unset (the default after `corepack enable pnpm`), pnpm writes no
shim onto PATH. `link:global` detects this and exits 1. Run `pnpm setup`,
reopen your shell, re-run `pnpm run link:global`, and confirm with
`which gnomon` (`Get-Command gnomon` in PowerShell).

`pnpm run unlink:global` removes it.

> On npm as `gnomon-harness`, `gnomon-core`, `gnomon-natives` and
> `gnomon-tui` (0.3.2, then v0.5.0 onwards). In the workspace they depend on each other via `workspace:*`;
> `pnpm pack` pins each to the release's exact version, and
> `scripts/check-publishable.sh` installs the packed result in an empty
> directory before any release is drafted.

### Verify a release

Every release after 0.4.0 ships signed **SLSA build provenance** for each
native archive, npm tarball, `SHA256SUMS` and the SBOM, made by
[`build-release.yml`](.github/workflows/build-release.yml) at the release tag
in the job that built the file, plus an **SBOM**
(`gnomon-<version>.spdx.json`) and every attestation bundle in
`gnomon-<version>.intoto.jsonl`. From a checkout, with a current
[GitHub CLI](https://cli.github.com) logged in:

```bash
scripts/verify-release.sh 0.5.0
```

It downloads the release, checks every file against `SHA256SUMS`, and runs
`gh attestation verify` on every artifact against GitHub's attestation store
and against the shipped bundle file, requiring the signer to be exactly
`build-release.yml` at `refs/tags/v0.5.0` on a GitHub-hosted runner, then
checks the SBOM attestation. Exit 0 means all of it verified, 1 means
something did not (do not install it), and 3 means a release from before
attestation (0.4.0 and earlier): the checksums match, but nothing says who
built the bytes. `--dir <dir>` checks files you already downloaded.

One file by hand:

```bash
gh attestation verify gnomon-0.5.0-linux-x64.tar.gz --repo eljaplacido/gnomonharness \
  --cert-identity https://github.com/eljaplacido/gnomonharness/.github/workflows/build-release.yml@refs/tags/v0.5.0
```

This is SLSA Build Level 3 on the path GitHub documents (attestations made
inside a reusable workflow, verified against that workflow as the signer);
[docs/RELEASING.md](docs/RELEASING.md#provenance-sbom-and-verification) says
what is and is not claimed. To report a vulnerability, see
[SECURITY.md](.github/SECURITY.md).

---

## Quick Start

**One command, in any project:**

```bash
cd my-project && gnomon launch
```

`launch` creates `.gnomon/` if it is missing and opens the loop. It tells you
which project it resolved, because `.gnomon/` is found by walking up and
running from the wrong directory otherwise looks identical to running from the
right one:

```
No .gnomon/ in /home/you/my-project — creating one.
Project: /home/you/my-project
Role: implement
Model: qwen3.6:35b
Tools (implement): bash, compute, edit, glob, grep, note, read, todo, write
```

One thing to do straight after:

1. **Check `.gnomon/roles.toml`** (or run `gnomon setup`, which picks tags for
   this machine and shows them as a diff before writing). `init` asks your model host what it has and
   writes real tags — the largest model under ~70B for the reasoning roles, and
   the smallest one still big enough to summarise for `smol`. It records what
   it found and why, in the file. If nothing was reachable it writes the model
   the catalog recommends for this machine (the tag `gnomon setup` would offer,
   not installed yet) and says so; `gnomon setup --pull <tag>`, or `ollama
   serve` if the model is already there, makes it answer, and `gnomon doctor`
   checks every role. Generic placeholders are left only when nothing in the
   catalog runs on the machine.

The machine-local directories gnomon writes beside `.gnomon/`
(`.gnomon-sessions/`, `.gnomon-audit/`, `.gnomon-out/`, `.gnomon-jobs/`,
`.gnomon-loops/`, `.gnomon-shadow/`, `.gnomon-skills/`, `.gnomon-trials/`, `.gnomon-inbox/`, `.gnomon-proposals/`) are
added to `.gitignore` by `init` (and so by `launch`) — check that file before
your first commit.

> **Consent dials, at the prompt:** `/allow` (may the agent edit `.gnomon/`),
> `/network` (may `webfetch` reach the network), `/sandbox` (how far outside the
> project tools may reach). Each is **session-scoped** — the declared default in
> `policy.toml` is untouched, the next session starts from it again, and the
> grant announces what it does and does not cover. They exist so that consenting
> to a piece of work is something you do at the prompt rather than by quitting,
> editing a file and starting over.
>
> **At the prompt:** Tab completes file paths, and `@src/lib.ts` is a
> conventional way to name one. Up-arrow history survives a restart — it is kept
> in `.gnomon-sessions/history`, outside the surface, because it is per-machine
> state like a session log rather than configuration.

A first exchange:

```
implement ▸ read src/lib.ts and tell me what add() does
  ⚙ read  src/lib.ts
    ⎿ 4 lines

add() takes two numbers and returns a - b, which looks like a bug.

  ────────────────────────────────────────────
  ✓ turn 1 · implement · qwen3.6:35b · result · 3.2s · ctx 0 turns · 1 tool call(s)
```

Ask it to fix that, and nothing is written until you say so:

```
  ✻ add() subtracts; the name and the call sites both expect a sum.
  ● The subtraction is the defect; I will change it to addition.

  ┌ approve: edit src/lib.ts (+1 −1)
  │ - return a - b;
  │ + return a + b;
  └ [y]es · [a]ll this turn · [s]ession · [N]o
```

**Lost? `/explain <topic>`** answers three questions about any feature — what
it is, how *this* repository currently has it set, and what to do next — by
reading your live surface.

---

## Architecture Layout

```
gnomon/
├── crates/                     # Rust — the parts that must be verifiable
│   ├── gnomon-surface/         # Resolve + hash the surface, emit manifests
│   ├── gnomon-edit/            # Structural edits
│   └── gnomon-exec/            # Spawn, timeout, outcome capture, and the OS
│                               #   sandbox `bash` runs under with exec = "os"
├── packages/                   # TypeScript — the parts that must be flexible
│   ├── gnomon-core/            # Turns, tools, skills, context, audit, sessions
│   ├── gnomon-cli/             # Thin shell over core
│   ├── gnomon-natives/         # Typed access to the Rust binaries
│   └── gnomon-tui/             # Saved-session viewer
├── .gnomon/                    # This repository's own surface
├── conformance/                # Golden fixtures — the contract
├── scripts/                    # Release plumbing — bump and check versions
└── docs/                       # DESIGN, CONTRACTS, RELEASING, ROADMAP
```

---

## The Surface — `.gnomon/`

```
.gnomon/
├── config.toml      # defaults, context, ui, routing, endpoints, audit, session, resilience
├── roles.toml       # model + endpoint + tool scope per role
├── tools.toml       # declared tools
├── policy.toml      # approval gate, sandbox level, edit format
├── system.md        # system prompt
├── profiles/        # profile presets
└── skills/          # learned notes (and skills/proposed/)
```

Every file here is hashed. Change one and the surface hash changes — which is
the point.

### `config.toml`

#### `[defaults]`

```toml
[defaults]
edit_format = "str_replace"       # ast (not implemented) | hashline | str_replace
sandbox = "confined"              # off | confined | strict
approval = "on_write"             # never | on_write | always
role_profile = "local_first"
max_context_tokens = 65536
compaction = "summary"            # discard | summary | truncate
```

#### `[endpoints]` — where inference goes

```toml
[endpoints.local]
url = "http://127.0.0.1:11434/api/chat"
kind = "ollama"

[endpoints.zen]
url = "https://opencode.ai/zen/v1/chat/completions"
kind = "openai"
api_key_env = "OPENCODE_API_KEY"   # the NAME of the variable, never the key
```

Routing lives in the surface and is hashed with it. `local` has a built-in
default, so a surface that never mentions endpoints still works. Only the
credential is machine-scoped, and only **by name**. Naming an endpoint that is
not declared is an error, not a silent default.

An endpoint may declare its model's context window, `max_context_tokens =
131072`, or `max_context_tokens = "auto"` to read it from the endpoint's
model listing once per session ([GUIDE §5.2](docs/GUIDE.md), [CONTRACTS](docs/CONTRACTS.md)).
Without either, its turns are trimmed to `[defaults] max_context_tokens`, which
is sized for a local model; a session on a remote endpoint says so at startup.

**Reasoning replay** (`replay_reasoning`) is on by default for **hosted**
endpoints from v0.5.0 (releases before it replay only when declared): once one answers a tool call with reasoning content,
that reasoning goes back on every later assistant message. H3 (pre-registered,
hosted only) adopted it: hidden-test fraction +0.160 [95% +0.042, +0.293],
capped runs 19 → 14.
On a **local lane** — a loopback, private (10/8, 172.16/12, 192.168/16, fc00::/7), link-local, CGNAT/Tailscale (100.64/10), `*.local` or `host.docker.internal` host, a single-label name, or Ollama's `/api/chat` — it is untested and off unless
`replay_reasoning = true` is declared, which includes a relay on a private
address in front of a hosted model. `replay_reasoning = false` turns it off
anywhere. Each session records what every route resolved to
(`session_start.resolved`; [GUIDE §5.2](docs/GUIDE.md), [CONTRACTS §39](docs/CONTRACTS.md)).

**Steering delivery is recorded** (since v0.5.0): each request says
whether gnomon's mid-turn messages went out as `system` or `user` and whether
that channel is known to reach the model (`delivered`). The local chat
templates measured dropped every late system message (1,754 of 1,754 requests
on one lane); declare `steer_role = "user"` on such a lane. The default stays
`system` until a study measures the change.

#### Keys

The surface names the variable and never holds the value — that is what makes
`.gnomon/` safe to commit. To supply the value:

```bash
gnomon key set zen           # prompts, input hidden
echo "$KEY" | gnomon key set zen   # or from a script
gnomon key list              # names only; values are never printed
gnomon key unset zen
```

It is stored in `$XDG_DATA_HOME/gnomon/credentials.json` (or
`~/.local/share/…`), mode `0600`, outside every repository — a path relative to
the project would eventually be committed by someone.

**An exported variable always wins.** A CI secret or a deliberate `export` is
an intentional act, and silently replacing it would be exactly the
machine-scoped surprise this harness exists to prevent.

> This is not a Rule 1 exception. Rule 1 forbids machine-scoped
> *configuration* — anything that changes what the agent does. A credential
> changes nothing about behaviour: two machines with the same surface behave
> identically given access. The surface still decides which endpoint is used
> and which variable supplies the key.

**Declaring an endpoint does not use it.** `gnomon init` ships `local`, `zen`
and `go`, all inert — nothing reaches an endpoint until a role names it:

```toml
[roles.plan]
model = "some-hosted-model"
endpoint = "zen"                    # primary

[roles.implement.fallback]
model = "some-hosted-model"
endpoint = "zen"                    # only when local fails or times out
```

`/models` asks each endpoint what it offers and lets you **assign** one, so
choosing a model per role is neither guesswork nor hand-editing TOML:

```
/models

  zen  unavailable: $OPENCODE_API_KEY is not set in this shell

  Choose a model   ↑↓ move · Enter choose · Esc cancel · type to filter
  filter: qwen3

  ›   qwen3.6:35b            @local · implement
      qwen3.5:122b-a10b      @local
      qwen3.6-plus           @zen
  1–3 of 3 matching "qwen3"
```

Arrows move, Enter chooses, and **typing filters** — sixty models from a
hosted endpoint narrow to the one you meant instead of scrolling past. Pick a
model, then pick the role to give it to, and the file that routes that role is
rewritten in place. That file is the active profile when the profile names the
role's model, as a scaffolded project's `local_first.toml` does, and
`.gnomon/roles.toml` otherwise. When the profile is the surface's own
`role_profile`, the `model` and `endpoint` lines `roles.toml` already has for
that role are updated to match, so the two files agree and the next start has
nothing to warn about. A pick made under `--profile` changes that profile only.
Only the role's `model` and `endpoint` lines change, comments and every other
role are untouched, and the role's `fallback` block is deliberately left alone.
`gnomon endpoint add --role` and the first-run picker write the same way.

That edits the surface, so the hash changes and the new value is reported:

```
  ✓ plan → qwen3.6:35b @local
  .gnomon/profiles/local_first.toml written (profile "local_first" governs plan), and .gnomon/roles.toml to match · surface now 3f9c1a04b71e2d55…
```

`/models --list` prints the plain list instead, which is also what you get when
output is not a terminal.

**A project's `.gnomon/` is never rewritten by updating gnomon.** The surface
belongs to the checkout it sits in — that is the whole point of hashing it — so
a `git pull` in the harness leaves the models a project was scaffolded with
exactly as they were. If a project has been sitting on the tags detection chose
months ago, `/models` is how you move it.

`/endpoints` shows each one, which roles route to it, and whether its key
variable is actually set in your shell:

```
  go: https://opencode.ai/zen/go/v1/chat/completions  [openai] · cloud · opencode
      used by: (no role — declared but nothing routes here)
      key: $OPENCODE_API_KEY — NOT SET in this shell
  local: http://127.0.0.1:11434/api/chat  [ollama] · local · ollama
      used by: plan, implement, critique, smol
  zen: https://opencode.ai/zen/v1/chat/completions  [openai] · cloud · opencode
      fallback for: plan, implement
      key: $OPENCODE_API_KEY — NOT SET in this shell
```

"Not configured" and "configured but nothing routes to it" look identical in a
plain listing, so the listing says which.

#### Local first, cloud rescue — `[roles.<name>.escalate]`

A role can run on a local model and move a turn that gets stuck to a stronger
one, once:

```toml
[roles.implement.escalate]
model = "<cloud-model-id>"
endpoint = "openrouter"
on = ["stuck", "deadline_share", "stall", "step_wall"]
# carry = "conversation"           # default; "handover" = the bounded summary only
# stuck_failures = 4               # `stuck`: failed tool calls in a row
# stuck_steps = 12                 # `stuck`: calls in a row that changed no file
# deadline_share = 0.5             # `deadline_share`: share of the --deadline budget
# max_handoffs = 1                 # per run (one `gnomon task`) or session
# max_steps = 12                   # calls the rescue is guaranteed; default: the role's max_steps
```

| Trigger | Fires when |
|---|---|
| `stall` | the turn would stop because the model repeats a call without progress |
| `step_wall` | the turn would stop at `max_steps_total` |
| `budget_50` | half of `max_steps_total` is used and the turn has not ended, or half of the `gnomon task --deadline` budget has passed |
| `stuck` | `stuck_failures` tool calls in a row failed, or `stuck_steps` in a row changed no file |
| `deadline_share` | `deadline_share` of the `--deadline` budget has passed (never without a deadline) |
| `verify_failed` | the declared `[verify]` check still fails after its last round |
| `apparatus` | the role's endpoint is down after retries and after any `fallback` |

The rest of the turn runs on the escalation model. By default (`carry =
"conversation"`) it is given the conversation as it stands, plus a takeover
note: why the model changed, the files changed so far, the steps and seconds
left, and the checkpoint's state under `[turn] continue_after_answer`. With
`carry = "handover"` it is not given the
transcript: it gets a **handover** of at most 8,000 characters, with the task,
the files changed so far (from `git status`), the last twelve actions and their
outcomes, the checklist, what the first model last said, and the failing check
when there was one. The files on disk are the state. `apparatus` is the
exception: the first model was not stuck, so the conversation is passed on as
it stands.

**Not a fallback.** `fallback` retries one *call* that failed on another
endpoint, and the next call goes back to the primary. `escalate` moves the
*rest of the turn*, for a reason the role declared, and says so: an
`escalation` audit record, a line on the terminal, and `escalation` in the
turn record and in `gnomon task --json` (the trigger, the step, both models,
the handover's size, the model the turn ended on, and each model's usage under
`volatile`). Both can be declared; `fallback` is tried first.

**Once per turn, once per run by default** (`max_handoffs`). Off unless declared. The block is part of the surface, so it moves the surface hash. A rescue that stalls ends the turn the way any stall does;
it is never escalated again. **Budgets.** The rescue runs on what is left of
`max_steps_total`, raised only to give it its `max_steps`; time is never
extended. A role without the block behaves exactly as it did, and never
calls the escalation endpoint. The startup banner prints `Escalates to: …` under
the model, and `/endpoints` lists the role under `escalation for:`.

#### `[context]` — conversation history

```toml
[context]
policy = "sliding_window"         # full | sliding_window | summary
retain_after = 2048               # tokens of the oldest turns to keep
summary_role = "smol"             # who folds evicted turns
```

| Value | Meaning |
|---|---|
| `policy = "full"` | Replay every prior turn. |
| `policy = "sliding_window"` | Keep `retain_after` tokens of the *oldest* turns — the original ask, which later turns refer back to — and fill the rest of `max_context_tokens` from the newest backwards. The middle gives way. |
| `compaction = "discard"` | Evicted turns are dropped, and the drop is stated in-band. |
| `compaction = "truncate"` | Evicted turns are replaced by a list of their prompts. |
| `compaction = "summary"` | Evicted turns are folded into a running summary by `summary_role`. |
| `summary_style = "structured"` | Opt-in. The summary has headed sections (Goal, Constraints, Decisions, Files touched, Verified, UNVERIFIED), and a failed summary call folds with a record the harness builds instead of leaving turns unfolded. Absent: the free-prose record, unchanged. |
| `reserve_output` | Tokens held back for the model's *reply*. Defaults to 15% of the budget — at least 1024, never more than 40%. |

Four rules the window keeps:

- **The reply gets room.** The window used to fill `max_context_tokens`
  completely, leaving nothing to answer with — and the ~4-characters-per-token
  estimate under-counts code, so both errors pointed the same way.
  `reserve_output` covers both. At 200 turns the window settles at ~85% of the
  budget rather than 100%.
- **The newest turn survives.** When the budget is tight the opening anchor
  gives way before the turn just taken, because that is what the next turn
  continues from.

- **Failed turns are never replayed.** Their output is a transport error
  string, not something the model said.
- **Reasoning is never replayed.** A `<think>` block is working, not speech.

Two opt-in keys, both absent from the scaffold, manage what a turn carries.
Without them a turn sends exactly what it sent before they existed.
`[context.mask_observations]` replaces older tool results with one-line
placeholders, in batches at a fill threshold, so the server's prompt cache
survives between batches. `[context] bootstrap = "<id>"` runs a read-only
probe list from policy.toml once per session and puts the snapshot in the
system prompt. See [docs/GUIDE.md §8](docs/GUIDE.md) and
[CONTRACTS.md §19](docs/CONTRACTS.md). Whether either helps is for the
pre-registered A/B in
[docs/benchmarks/prereg/CX-AB.md](docs/benchmarks/prereg/CX-AB.md) to decide.

Six more opt-in keys exist so a benchmark sweep can test one long-task
hypothesis per arm as a surface setting: `reasoning_effort` (endpoint or
role), `sampling = "provider"` (or a role's `temperature`/`top_p =
"provider"`), `[context] env_snapshot`, `[turn] todo_gate`, the `edit` tool's
`variant = "compat"`, and `[sandbox] allow_package_index`. Undeclared, or
declared at their defaults, a turn sends the request bytes it sent before
them. See [docs/GUIDE.md §8](docs/GUIDE.md) and
[CONTRACTS.md §32](docs/CONTRACTS.md).

One more for long tasks: `[verify] finish_gate = "v2"` hands the first "done"
of a turn that changed files back once, with the task verbatim, open todos, a
caveat audit quoting every sentence where the answer admits a deviation
("judgement call", "infeasible", "`route_feasible: false`", …), the claims no
check after the last write supports, and targeted checks. `[verify] finish_gate = "adaptive"`
(scaffolded by `gnomon init --preset adaptive`) accepts clean, focused turns
on round 0 with zero extra hand-backs while firing the same gate on caveats,
evidence gaps, open todos or substantial turns (≥ 4 writes, ≥ 3 changed files,
or ≥ 12 steps, with at least 25% budget remaining). It accepts the next
answer after a tool call, holds at most 2 rounds, and never fires with less
than 15% of the step budget or the `--deadline` left. On, it supersedes
`completion_gate` and `todo_gate`. Off, the request bytes are unchanged. See [docs/GUIDE.md §8](docs/GUIDE.md) and
[CONTRACTS.md §33](docs/CONTRACTS.md).

Two more, both off by default. `[turn] deliverable_first = true` (read only
under `gnomon task --deadline`) adds to the time note at 40% and 70% of the
deadline the output files the task names that do not exist yet ("These
required outputs do not exist yet: … Write a first complete version now, then
improve it."); 54 of 80 capped long-task runs had never written theirs.
`[resilience] first_token_timeout_ms` aborts a streamed request whose first
token has not arrived in that many milliseconds and asks again within
`attempts`; a reply that has started is never cut by it. Off, the request
bytes are unchanged. See [docs/GUIDE.md §8](docs/GUIDE.md) and
[CONTRACTS.md §35](docs/CONTRACTS.md).

**None of these long-task knobs is a measured improvement.** `finish_gate`,
`deliverable_first`, `first_token_timeout_ms` and the `bash` tool's
`soft_timeout = "handle"` (below) were merged on 2026-11-07, are first
released in v0.5.0, and are opt-in because no published result shows them
improving outcomes; the 54-of-80 figure is an offline
reading of capped runs, the motivation, not a result. The earlier
`[verify] completion_gate` they build on did not help when measured: a null
on the local lane (G1, 2026-11) and a lower hidden-test fraction at +86%
spend on a hosted model in its `"review"` mode (H4-lite screen, −0.10).
Leave them off unless you are measuring them.

#### `[turn]` — when a turn stops, is nudged, or converges

```toml
[turn]
max_consecutive_empty = 3         # blank replies in a row before the turn is done
max_consecutive_malformed = 2     # replies with no usable tool call re-asked before the turn ends
max_run_notes = 40                # run notes kept and replayed; oldest fall off first
read_only_converge_after = 0.6    # a role with no write/edit/bash is pushed to conclude here
all_refused_notice = 3            # every call to one tool refused this often → say so out loud
max_steps = 12                    # tool calls per leg when a role declares no max_steps
legs = 8                          # max_steps_total defaults to max_steps × legs
stall_repeats = 3                 # identical calls in a row that count as going in circles
nudge_after_idle = 12             # calls without changing a file before the model is nudged (0 = never)
converge_refire = 6               # calls between convergence re-pushes past converge_after
deadline_notes = [0.5, 0.8]       # gnomon task --deadline: budget fractions that get a time-left note
deadline_margin_ms = 12000        # gnomon task --deadline: stop this long before it (at most a tenth)
deliverable_first = false         # gnomon task --deadline: name the task's missing outputs at 40% and 70%
deadline_note = "plan"            # gnomon task --deadline: "continue" = one keep-going note at 80%, "none" = no time note, "upfront" = budget stated once in request 1 (TEMPORARY, for SW1)
prompt_profile = "default"        # "unattended": no stop sentences, edge-case/measurement lines, nudge 0; "peer": no stop sentences, nudge 0
continue_after_answer = false     # gnomon task --deadline: an early answer becomes a checkpoint, one "improve it" continuation, restore if worse
continue_min_remaining = 0.3333   # gnomon task --deadline: share of the budget that must be left for the continuation
# checkpoint_check = "pytest -q"  # the check the checkpoint and the final are scored with (absent: the last passing test command)
# max_reasoning_tokens_without_action = 12000  # think cap: stop a streamed reply that thinks this long with no tool call or text
```

Every value shown is the default, so a surface that omits the block — or writes
it out exactly as above — behaves as it always did. What changes is that the
numbers are now *declarable*, and therefore hashed. The one exception is
`max_consecutive_malformed`, which arrived with a behaviour change of its own:
before it, unusable tool calls were re-asked with no bound but the step wall
(markup once, then recorded as `answered`).

**Why this block exists.** `.gnomon/` is supposed to declare everything that
decides how the agent acts, content-hashed, with that hash stamped on every
record. These nine were TypeScript constants instead. From
[`docs/HARNESS-RESEARCH-RECONCILIATION.md`](docs/HARNESS-RESEARCH-RECONCILIATION.md):
all 114 session records in one benchmark arm carry `surface=be52a8a14db8`, while
the mechanism that ended a large share of those runs — `nudge_after_idle` — was
invisible to that hash. *"If behaviour changed, the hash changed"* is the
sentence the whole design exists to earn, and until this block existed, `12`
could become `40` without moving a byte of the manifest. Two people with
identical surface hashes on two gnomon builds got different behaviour and
nothing in the record could say so.

| Key | What it decides |
|---|---|
| `max_consecutive_empty` | Blank completions in a row tolerated before the turn is recorded with `stop_reason: empty`. Each re-ask is worded differently. `0` means one blank ends the turn. |
| `max_consecutive_malformed` | Replies in a row with no usable tool call — arguments that are not one JSON object, a tool the role was not given, a call written as `<tool_call>` markup in the text, or one the endpoint could not parse — each answered with what was wrong and a request to re-issue it. Past this many the turn wraps up with `stop_reason: malformed`. Any usable reply resets the count. `0` means the first one ends the turn. Markup is never parsed and run on the model's behalf: the fix for a template mismatch is the endpoint `kind` or the model's template. |
| `max_run_notes` | The bound on the run's own notes, replayed to later turns and surviving compaction. Oldest fall off first. |
| `read_only_converge_after` | Fills in `converge_after` for a role holding no `write`, `edit`, `bash`, `task` or `skill` — whatever it finds, the only possible output is a report. An explicit `converge_after` in `roles.toml` always wins. `0` disables it. |
| `all_refused_notice` | After this many calls to one tool, all of them refused, the loop says the policy may be wrong. A `bash_allow` pattern can compile and still match nothing; `gnomon audit` cannot catch that. |
| `max_steps` | The default for a role that declares no `max_steps`. The role's own value wins where it has one. `/roles` prints which of the two you are getting. |
| `legs` | `max_steps_total` defaults to `max_steps × legs`. `max_steps` is a checkpoint — the harness compacts and continues — and this is how many checkpoints there are before the wall. `1` restores stop-at-the-first-checkpoint. |
| `stall_repeats` | Identical consecutive tool calls that mean the model is going in circles. Ends the turn with `stop_reason: stall`. |
| `nudge_after_idle` | `12` by default; `0` turns it off (from v0.5.0; before it a declared 0 is floored to 1). Kept on because LG1 (2026-11-06, pre-registered, local lane) measured the nudge-off build at equal solves (18 vs 18) and 1.43× the local tokens, a regression. Calls without changing a file before the model is nudged to act or conclude — and re-nudged every this-many after that. A nudge, not a wall: persistence is what wins hard-but-solvable tasks. A shell call counts only when gnomon saw that it changed nothing. It walks a tree of under 2,000 files, asks `git status` about a bigger one in a git work tree, and walks one outside git, where past 20,000 files the answer is unknown and the call is not counted. |
| `converge_refire` | Calls between convergence re-pushes once `converge_after` is reached. A single "submit what you have" is easy to ignore. |
| `deadline_notes` | Read only under `gnomon task --deadline`. Fractions of the wall-clock budget, in (0, 1); when the turn has used one, its next request carries one short note of the time left, as a mid-turn system message (a user message marked `[gnomon]` under `steer_role = "user"`). `[]` sends none. |
| `deadline_margin_ms` | Read only under `gnomon task --deadline`. The turn stops itself this long before the deadline, and a `bash` command's timeout is clamped to end one margin before that, so the model gets the partial output. Capped at a tenth of the budget. |
| `deadline_note` | **Temporary** (deleted after the SW1 sweep). Read only under `gnomon task --deadline`. `"plan"` (default): the notes above, "Plan the rest of the work, and checking it, to finish inside that." `"continue"`: one note at 80%, "There is enough time left for substantial work; keep going and make sure the required outputs exist."; the deliverable-first note then ends "then keep improving it." `"none"`: no time note at all (the self-stop stays); a missing output is still named, without a countdown. `"upfront"`: the first request says "You have N minutes of wall time for this run; this overrides any time stated in the task.", and no countdown follows. [CONTRACTS §39](docs/CONTRACTS.md). |
| `prompt_profile` | `"default"`: system.md as written. `"unattended"` (opt-in, declared only, never inferred from a TTY or the environment): drops the scaffold's "Verify in proportion to the task …" and "Once it works … stop." sentences, adds "Test edge cases, then submit" and two measurement lines (reproduce a timed gate literally, cold, with a 2x margin; for black-box parity compare exact strings over many random probes and round fitted constants), and makes `nudge_after_idle` 0 unless declared. `"peer"`: the same two sentences dropped and the nudge 0, nothing added. For long unattended runs; daily development keeps the default. [CONTRACTS §39](docs/CONTRACTS.md). |
| `deliverable_first` | Read only under `gnomon task --deadline`; off by default. `true`: the output paths the task text names (an absolute path, or a quoted filename with an extension, after "write", "save", "create", "produce" and the like) are checked at 40% and 70% of the budget, and the ones that do not exist yet are named in that request's time note with "Write a first complete version now, then improve it." Nothing missing, nothing is added. Dependency manifests ("write any dependencies to `requirements.txt`") are not outputs, and a named file that exists when the run starts is not checked. [CONTRACTS §35](docs/CONTRACTS.md). |
| `continue_after_answer` | Read only under `gnomon task --deadline`; off by default (opt-in, unmeasured). `true`: an answer given with at least `continue_min_remaining` (default 1/3) of the budget left, after every gate accepted it, becomes a checkpoint — the working tree is copied outside the root (nothing is written into it) — and the model gets one message: "Your result is saved as a checkpoint. About N minutes remain. Run the task's checks or tests, … If you make it worse, it will be restored." No countdown follows. At the run's end the final tree is scored with `checkpoint_check` (else the last test command that passed in the turn) and the checkpoint is restored if the final scores worse; with no check the final is kept, unverified. Audit kind `checkpoint`. [CONTRACTS §41](docs/CONTRACTS.md). |
| `max_reasoning_tokens_without_action` | Off by default (opt-in, unmeasured). An integer of at least 1000. A streamed reply whose reasoning passes this many tokens (about 4 characters each) with no answer text and no tool call is stopped, and the model is told "Stop reasoning at length; write a script or run a command to get the answer." After `max_consecutive_malformed` stops in a row the next call runs uncapped. Audit kind `think_cap`. [CONTRACTS §52](docs/CONTRACTS.md). |
| `continue_min_remaining`, `checkpoint_check`, `continue_message`, `continue_max_rounds`, `continue_until_s` | See `continue_after_answer`; `continue_max_rounds` (1 to 20, default 1) lets each later answer take a new checkpoint (only if the check scores it no worse) and send the continuation again, until the rounds are used or `continue_until_s` seconds or fewer remain; `continue_message` (a non-empty string, `{minutes}` = minutes left) replaces the continuation text; declared without it they do nothing (a warning). |

Values are floored where a zero would mean the opposite of what it reads:
`max_run_notes = 0` would keep *every* note (`slice(-0)` returns the whole
array) and `stall_repeats = 0` would declare a stall on the first tool call of
every turn, so both floor at 1. `max_consecutive_empty`,
`max_consecutive_malformed`, `all_refused_notice` and `nudge_after_idle`
accept `0`, where it honestly means "never".

**Known limit.** `[turn]` declares ten of the loop's numbers (and the three the
deadline reads), not all of them.
The A-B-A-B alternation test (8-call window, 2 distinct signatures) and the
*wording* of the nudge and convergence messages are still compiled into the
harness and still outside the surface hash. The reconciliation document names
that text alongside the numbers; it has not moved yet. So a surface that pins
every key in this block still does not pin the whole loop, and this section says
so rather than implying otherwise.

**Not a tuning claim.** No run has been measured before and after this block
existed. It is a correctness change to what the surface hash covers, and it is
not evidence that any of these ten numbers is the right one.

#### `[routing]` — the trust dial

See [Roles and the Trust Dial](#roles-and-the-trust-dial).

#### `[ui]` — what the terminal shows

```toml
[ui]
meta = ["turn", "role", "model", "bucket", "duration", "context", "tokens", "tools"]
meta_style = "line"               # line | compact
think = "collapse"                # hide | collapse | wrap | show
spinner = "sundial"               # sundial | clock | braille | ascii | false
color = true
markdown = true
style = "auto"                    # auto | boxed | classic
theme = "dark"                    # dark | dim | light | high-contrast | mono | tokyonight | catppuccin | gruvbox | nord
```

On a colour terminal at least 60 columns wide (`style = "auto"`), the loop is
framed. This is what a turn looks like; pipes, `gnomon task` and `NO_COLOR` get
the plain `classic` output:

```
╭──────────────────────────────────────────────────────────────────────────────╮
│ ◐ gnomon 0.6.9                                                               │
│ the shadow tells the time — a coding agent you can audit                     │
│                                                                              │
│ role    build · qwen3.5:122b · local                                         │
│ surface 9f3a1c7e2b5d · prevent · audit on                                    │
│ repo    /home/user/projects/acme-api · feat/parser                           │
│                                                                              │
│ /help /cot /think /skills /models · Esc cancels a turn                       │
╰──────────────────────────────────────────────────────────────────────────────╯

╭─ build · qwen3.5:122b ────────────────────────────── ctx 12% · feat/parser ─
› fix the failing parser test
╭─ ◆ build · qwen3.5:122b ──────────────────────────────────────────────────────
│ ✻ The failing test imports parse() from the old path, so I will read the
│   module first and then fix the import.
│ ● read_file src/parse.ts
│   ⎿ 84 lines · export function parse(input: string)
│ ◆ plan · delegating the test run
│ ┊  ● run_tests parse.test.ts
│ ┊    ⎿ 12 passed
│ ↲ plan: 12 passed, nothing else to change
╰─ ✓ turn 3  ·  build  ·  qwen3.5:122b  ·  result  ·  8.4s  ·  ctx 3 turns ─────

Fixed: parse() is imported from src/parse.ts; 12 pass.
```

The answer is printed below the closed frame with nothing before it, so code
copied from it never carries a `│`.

`meta` is an ordered list drawn from `turn`, `role`, `model`, `bucket`,
`duration`, `context`, `tokens`, `think`, `tools`; an empty list shows no meta
line. `think` controls how much chain-of-thought survives — reasoning models
wrap their scratchpad in `<think>…</think>`. `collapse` (the default) shows three
rows, each cut at a word, so you can see it happened without reading it; `wrap`
writes the first three lines out whole, word-wrapped, up to 12 rows; `show`
prints everything, wrapped. No row ever outruns the terminal.

`theme` sets the palette the loop draws in — `dark` (default), `dim`, `light`,
`high-contrast`, and `mono` recolour gnomon's own output only. `tokyonight`,
`catppuccin`, `gruvbox` and `nord` additionally recolour the **whole terminal** background and
foreground via OSC escapes, and reset it on a clean exit (see the caveat in
[Known Limits](#known-limits)). Switch live with `/theme <name>`; `/theme` with
no argument lists them.

`markdown` renders the answer instead of printing its source. A model replies in
markdown whether or not anything reads it, so a comparison table used to arrive
as a wall of pipes and `**bold**` kept its asterisks:

```
  ┌────────────────┬────────────────────────────────────┬──────────────────────┐
  │ Feature        │ Gnomon                             │ Others               │
  ├────────────────┼────────────────────────────────────┼──────────────────────┤
  │ Configuration  │ Repository-local (.gnomon/)        │ Machine-local        │
  └────────────────┴────────────────────────────────────┴──────────────────────┘
```

Headings, emphasis, code spans, lists, quotes, rules and links are rendered;
tables are drawn to the terminal width, with columns shrunk to fit rather than
allowed to wrap at the edge. Anything unrecognised is left exactly as it was
found — text passing through untouched is the intended failure mode, because
mangled text is worse than unformatted text. Set it to `false` to get the raw
markdown back, which is what you want when the answer *is* a document you are
about to paste somewhere else.

A ` ```mermaid ` fence is drawn:

```
  ┌─────────────┐
  │ User prompt │
  └─────────────┘
    │
    │ Route by role → Coordinator: plan
    ▼
  ┌─────────────┐   ┌─────────────┐
  │ Coordinator │   │ Implementor │
  └─────────────┘   └─────────────┘
```

`graph` and `flowchart` in `TD`, `TB`, `LR`, `RL` or `BT`, including chained
statements (`A --> B --> C`) and edge labels. Sequence diagrams, class diagrams
and subgraphs are **not** laid out: those print as their own source with the
reason given, because inventing a picture for a diagram this cannot place would
be worse than showing what the model wrote.

#### `[audit]` and `[session]`

See [Governance and Audit](#governance-and-audit) and [Sessions](#sessions).

#### `[shadow]` — what a decision model would have decided, logged

Off unless declared. When it is on, a typed decision model is asked a
question at three points, and its answer is written down beside what gnomon
actually did:

- **abort**: after a tool call, "will the tests pass at the end?"
- **role**: for each prompt, which role should handle it
- **approval**: for each tool call, whether the operator should have been asked

Nothing reads the answers back. The block exists so that decision models can be
ranked on real runs without any of them deciding anything.

```toml
[shadow]
enabled = true
url = "http://127.0.0.1:18195/v1/systemone"   # state + typed questions in, probabilities out
abort = ["d1-3b", "h2o-lightning-4b"]
role = ["vllm-d3"]
approval = ["vllm-d3"]
orders = ["fwd", "rev"]     # each question asked as written and with its options reversed
timeout_ms = 1500
abort_timeout_ms = 3000
```

There is no default `url`. A shadow server is somebody's infrastructure, and a
built-in port would point every `enabled = true` at whatever happens to listen
there. Both orders are the default, because every model in agentcenter's
decisionbench replay flipped its top answer on more than 10% of items for some
task when the options were reversed.

**The questions and the text are the bench's.** They are agentcenter's
`decisionbench` questions, word for word, with versioned ids:
`gnomon_abort.v1`, `gnomon_routing.v1` and `needs_approval.v1`. The abort
question reads a port of the bench's run summary:
- elapsed time, tool calls, how many errored or were refused, and tokens used;
- the last 15 calls;
- scored after every call up to 30, then every 5th.

`shadow.test.ts` checks the port against strings produced by running the bench's
own Python, so a live record and a bench item ask the same question of the same
text.

**Records** go to `.gnomon-shadow/gnomon.jsonl`, one JSON line per answer. If
`DECISION_SHADOW_DIR` is set to a directory outside the project, they go there
instead. Each answer carries:
- the model, the order and the labels as asked;
- the probabilities, what gnomon did (`live`), a scrubbed excerpt, the latency,
  and any error.

Every record names the turn's role, model and endpoint. When
`DECISION_SHADOW_RUN` is set, every record also carries its value as
`run_label`: the id a benchmark adapter already has for the trial, so a verdict
joins without the session id. Every record carries a calibration key: the
gnomon version plus the surface hash with the `[shadow]` table cut out. Switching a shadow on, or naming one more model, therefore never
starts a new calibration cell. Each turn also gets one `turn_end` record with no
model in it (`stop_reason`, `code`, verify result, steps, tokens, duration), so
answers join to outcomes even when `[audit]` is off.

**Why it changes nothing, and what pins that.**

- The loop tells the shadow what happened only after it has acted. Requests run
  in a background queue, two at a time, each with its own timeout.
- An error is written down and swallowed. After three connection failures in a
  row the shadow stops for the session and says so once.
- `.gnomon-shadow/` is never walked. An append there would move the worktree
  stamp, which drives the idle nudge and the step fold, so a log-only shadow
  would have changed the run it watched. For the same reason, a
  `DECISION_SHADOW_DIR` inside the project is refused, out loud.
- The test that holds this runs the same scripted turn with the shadow off and
  on. The task record and the audit trail come out the same, apart from the
  shadow's own coverage count (below); only the surface hash differs
  otherwise. With `.gnomon-shadow` removed from the walk's exclusions, it
  fails: `worktree_moves` goes from 0 to 2.

**When the shadow cannot be reached, gnomon says so and records it.** Log-only
does not mean unaccounted for. Until 2026-11-03 a dead shadow server cost one
line: `gnomon task` sent it to stderr, a terminal printed it in grey, and
`gnomon acp` never sent it. One stopped shadow recorded nothing for three days,
and only agentcenter's readout showed the gap. Now:

- At session start gnomon checks once, with a `HEAD` request off the critical
  path, that the url takes a connection. A refused connection stops the shadow
  at once.
- A stop, at the start or after three failures in a row, is the declared
  degradation `shadow_unreachable`. It is written to the trail and to the task
  record's `degradations`, with the url (scheme, host, port and path only), the
  failure count and the error code. It is said in one line: on stderr, under
  the banner, or to the editor.
- Every `turn` and `session_end` record, and the task record under
  `volatile.shadow`, carries `{attempted, recorded, pending, stopped}`, so a
  dead shadow reads as 0 of N rather than as nothing.
- None of it changes the turn. With no shadow, a healthy one, one down from the
  start and one that fails partway, the task record (surface hash, `volatile`
  and `degradations` aside) is the same string, so the exit code is the same.
  See [CONTRACTS.md §7](docs/CONTRACTS.md).

**Why it is in the surface at all.** It is in the hashed surface, not switched on
by the machine, because of Rule 1. A run that called a model after every tool
call is a different run, and the hash has to say so even though the calls
changed nothing.

**Limits, stated:**
- `gnomon task` waits at most 3 s at the end for answers still in flight.
- In an interactive session, `/quit` and Ctrl-C drop them. `turn_end` is written
  synchronously and is never lost.
- A delegated `task` sub-turn is not scored on its own.
- `machine` is the hostname.
- Not measured: no in-loop result exists yet. The case for the abort question is
  an offline replay of 231 recorded runs, and an in-loop shadow is the only test
  of whether that ranking holds.

### `roles.toml`

```toml
[roles.verifier]
model = "qwen3.6:35b"
endpoint = "local"
temperature = 0.1
max_steps = 12
tools = ["read", "glob", "grep", "compute", "todo", "bash"]
bash_allow = ['^(cargo (test|clippy)|pnpm (run )?test(:[\w-]+)?|pytest|go test|make (test|check))(\s|$)', '^(ls|cat|grep|git (status|diff|log))\s']
description = "Runs the suite and reports. Cannot write."

[roles.implement.fallback]
model = "some-hosted-model"
endpoint = "zen"
```

| Key | Effect |
|---|---|
| `model` | Concrete backend tag. Not an alias — an alias would have to be resolved per machine. |
| `endpoint` | Named block from `[endpoints]`; defaults to `local`. |
| `tools` | Tools this role may call. Absent = all declared; `[]` = none. |
| `bash_allow` | Shell commands this role may run. See [Tools and Safety](#tools-and-safety). |
| `write_allow` | Paths this role may create or modify, as globs. Absent = anywhere in the sandbox. |
| `max_steps` | Tool calls per **leg**. Reaching it is a checkpoint, not a wall: the harness compacts the turn's working context and continues. A role that omits it gets 12. |
| `max_steps_total` | Where a turn actually stops. Defaults to `max_steps × 8`. Set it equal to `max_steps` to stop at the first checkpoint. |
| `converge_after` | Opt-in. A step-budget fraction past which the harness urges *submit or conclude* as the budget depletes. Absent = full exploration. |
| `fallback` | Second endpoint tried when the primary fails or times out. |
| `escalate` | A stronger model that takes over the rest of a stuck turn, once. See [Local first, cloud rescue](#local-first-cloud-rescue--rolesnameescalate). |

### `tools.toml`

```toml
[[tools]]
name = "bash"
description = "Execute a shell command in the project root"
enabled = true
timeout_seconds = 120
```

Implemented tools: `read`, `glob`, `grep`, `compute`, `todo`, `note`, `task`,
`webfetch`, `bash`, `write`, `edit`, `skill`. A tool that is
declared but disabled, unimplemented, or withheld from the current role is
**named at startup** — never quietly dropped.

**`max_lines` is an opt-in line cap, on `bash` and `read` only.** Without it,
output is capped at 32 KB and `read` returns the whole file. With it, `bash`
output keeps its first and last lines and says how many were omitted. `read`
shows that many lines at a time and offers `offset` and `limit`. It is off by
default until an A/B on gnomon's own lanes says otherwise
([GUIDE §8](docs/GUIDE.md#8-configuration-essentials)).

**`soft_timeout = "handle"` on `bash` keeps a long command running instead
of killing it** (opt-in since v0.5.0, not shown to improve outcomes; the
default `"kill"` is unchanged). Past
`timeout_seconds` the command becomes a job (`j1`, …) and the model gets its
output so far plus a `job` tool to `wait` on it (≤300 s per call), `send` it
`ctrl-c` / `ctrl-d` (or stdin text, when bash was called with
`interactive: true`; otherwise stdin is closed as in kill mode), or `kill` it — the shape of Codex's
`exec_command`/`write_stdin` and opencode's background shell. At most three
run at once; all are killed when the turn ends, by the same kill a timeout
uses (under `exec = "docker"`, the container is removed and host git stays
refused while it lives). `send` is held to `bash_allow` / `bash_deny` and
approval like a command. Results are framed `Exit code` / `Wall time` /
`Total output lines`. A value other than `kill` or `handle` stops the session.
[CONTRACTS §34](docs/CONTRACTS.md).

```toml
[[tools]]
name = "bash"
timeout_seconds = 30          # the yield
soft_timeout = "handle"       # kill (default) | handle
```

**`glob` and `grep` are read-only, so they are never gated.** That is the point
of having them. `bash` counts as mutating under `approval = "on_write"` — a
command can write anything — so before these existed, finding a symbol was
either a guess at a filename or an approval prompt, and a role without `bash`
(the verifier, the coordinator) could not find a file it had not been told the
name of. On the same task and model, searching by `grep` rather than guessing
took **1 tool call and 4.5s instead of 11 calls and 25.1s**, and got the right
answer instead of the wrong one.

**`compute` exists because a model asked for a number produces one whether or
not it computed it**, and the wrong answer arrives with exactly the same
confidence as the right one. `system.md` tells the model to send any arithmetic
that decides an answer here. It evaluates exactly, over scaled integers rather
than floating point, so `0.1 + 0.2` is `0.3` and `19.99 * 3` is `59.97`. Two
things it deliberately is not: it is a parser, never `eval` — the expression is
model-authored text arriving from an inference endpoint, and handing that to a
JavaScript evaluator would make every arithmetic question a code-execution
primitive; and it is self-contained rather than a shell-out to `python3` or
`bc`, because "whichever interpreter this machine happens to have" is exactly
the machine-scoped dependency Rule 1 forbids.

### The surface is not writable by a tool call

By default (`/allow strict`), `write` and `edit` refuse any path inside
`.gnomon/`, whatever the role and whatever the gate. The surface decides the
tool list, the approval gate and every allow-list, so an agent that could
freely write there would rewrite the rules it is judged by — and move the
surface hash, which is the one identifier a session is traced by. So changing
it stays a human act: the operator can lift the block for a session with
`/allow custom` (each surface write is shown as a diff and approved) or `/allow
all` (standing consent, still announced). Even then `edit` always refuses — a
surface change is a full-file `write` that loudly reports the hash moved, never
an in-place edit — and a delegated `task` sub-turn is always forced back to
`strict`, so delegation can never acquire the consent. `skill` is the durable
way in, and its proposals are inert until `gnomon skill accept` moves them.

`bash` is the exception, and it is handled honestly rather than pretended away:
the command is arbitrary shell, so instead of an allow-list guessing at every
way a process can touch a file, the hash is re-read after the command. If it
moved, the model is told and the transcript says so:

```
  ⚙ bash  ./scripts/regen.sh
    ⎿ exit 0 · surface changed · no output
```

### `policy.toml`

```toml
[approval]
gate = "on_write"                  # never | on_write | always
# readonly_bash = "allow"          # opt-in: on_write does not ask before a provably read-only bash call

[sandbox]
level = "confined"                 # off | confined | strict
network = false                    # refuses `webfetch`, and curl/wget/ssh… in bash; isolation only under exec = "os"/"docker" — see Known Limits
# exec = "os"                      # containment on the host: kernel sandbox (writes in the root, no egress)
# exec = "docker"                  # containment: bash in a container with only the repo (and no network)
# profile = "container"           # opt-in, inside a disposable container that IS the sandbox: network, /tmp, bash, soft shell follow it (CONTRACTS §40)

[verify]                           # a declared check run after a turn changes files
command = ".gnomon/verify.sh"      # non-recursive; empty/absent = off
after = "change"                   # write | change | always — "change" = any turn that moved the tree
max_rounds = 1                     # let the model react to a failure, once
```

### `system.md`

The system prompt, in plain markdown. Hashed like everything else.

### `skills/`

A skill is a durable note about this repository:

```markdown
+++
name = "cargo suite"
description = "How the full test suite runs here"
match = '\bcargo\s+test\b'
roles = ["implementor", "verifier"]
+++

Run the full suite with `cargo test --all`. Clippy is `-D warnings` in CI.
```

Four ship with this repository, and they are the working examples of the form:

| Skill | Covers |
|---|---|
| `git-branching` | Branch names, commits, what `bash_deny` refuses, opening a PR |
| `authenticated-tools` | `gh` / `az` are authenticated outside gnomon; never print a credential |
| `verifying-changes` | `.gnomon/ci.sh` is the one command that decides; docs are tested like code |
| `changing-the-surface` | Why `.gnomon/` is not writable, and what to do instead |

Skills whose pattern matches the turn are appended to the system prompt, below
`system.md` and explicitly marked as notes that do not override it. Selection
is by declared pattern, not model judgement, so the same input loads the same
skills everywhere.

**Authorship is a proposal, never a self-application.** `.gnomon/` is
content-hashed, and the claim is that the same surface plus the same prompt
yields the same outcome. An agent rewriting its own skills mid-session would
change the hash underneath the run that changed it.

So the `skill` tool — which only `coordinator` is offered, because every
scaffolded role states its tool list explicitly —
writes to `.gnomon/skills/proposed/`, which is **not loaded**. The filename is
derived from the name, so a proposal cannot target an existing skill or escape
the directory. You accept it deliberately:

```bash
gnomon skill list
gnomon skill accept cargo-suite     # surface hash changes; applies next session
gnomon skill reject cargo-suite --reason "duplicates verifying-changes"
```

Each decision is recorded: a `skill_accept` or `skill_reject` audit record
holding the skill's content hash, the surface hash before and after, and who
decided, in a sealed trail of its own (docs/CONTRACTS.md §11). Both refuse
to run inside an agent session: the harness marks every tool subprocess with
`GNOMON_AGENT_SESSION`, and the refusal also reads the marker from the agent
shell's own starting environment and looks for gnomon among the command's
ancestors, so unsetting the variable does not get past it. Both also need a
person at a terminal (or a person-present signer). The
record says `by: "cli"` rather than claiming a person it cannot see. It is written
even when `[audit]` is off, because an accept is the one act that changes what
the agent is on purpose.

`gnomon skill mine` reads the audit trails, with no model call, and writes
**candidates** to `.gnomon-skills/candidates/`: evidence that a skill might
help, such as one rule refusing one role on the same paths again and again.
Each one points at the records it came from. A candidate is not loaded and not
hashed, and a person decides what, if anything, becomes a skill
(docs/CONTRACTS.md §12). It also reads `skill_use` records and flags skills
that fire often but are never cited (tighten `match`, or prune), skills cited
often (candidates to trial), and what each costs in context per firing.

Before accepting, you can measure a proposal:

```bash
gnomon skill trial cargo-suite --yes   # tasks from .gnomon/trials/default.toml
```

Each task runs several times **without** the skill and **with** it,
interleaved, each run in a private clone of HEAD (no remote, its own refs).
No clone holds `.gnomon/trials/`: setup and check run from your checkout, so
the agent cannot read the answer key. The clone keeps history, though, so
keep answers and secrets out of a spec in plain text (docs/CONTRACTS.md §13).
The task's own `check` command judges every run. A run counts only if it made a metered
model request. The report compares pass rate (exact McNemar) and output tokens
(sign test) against thresholds the spec declared before the run. It exits 0
when they are met, 2 when they are not, and 10 when it cannot answer: the
endpoint was down, the budget ran out, or the effect is too small for the
number of runs. A `skill_trial` audit record holds the report's hash. The
trial never accepts anything. Trial specs are part of the surface hash,
because they decide what a trial lets you accept. Thresholds that would pass a
skill that did nothing, such as `alpha = 2`, are refused (docs/CONTRACTS.md
§13).

To accept on that evidence, cite the report:

```bash
gnomon skill accept cargo-suite --evidence .gnomon-trials/cargo-suite/<utc>/report.json
```

The citation is refused, with exit 3, unless three things hold. The report
must be for this exact skill content and must have run against the current
surface hash. And a `skill_trial` record must vouch for it: that record must
sit in a sealed trail of its own whose chain verifies, and must agree with
the report. With `[audit.attest]` declared, the trail must also be covered by
signed heads.
The `skill_accept` record then carries the report's hash. With
`[skills] require_trial = true` in `policy.toml`, accept also refuses in
three cases: without such a report, with one that did not meet its
thresholds, or with no `[audit.attest]` signer declared. A signer is needed
because without one, anyone with a shell can build a sealed trail by hand. That setting is
off by default: a small project should not need a trial to save a note.

---

## Roles and the Trust Dial

The default surface ships seven roles. Three of them implement a
specify → contract → test → implement → verify loop, **separated by capability
rather than by instruction**:

| Role | Tools | Why |
|---|---|---|
| `coordinator` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `task`, `write`, `skill` | Specs and contracts. No `edit`, so planning cannot quietly become a code change. |
| `implementor` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `write`, `edit`, `bash` | Tests first, then the code that satisfies them. |
| `verifier` | `read`, `glob`, `grep`, `compute`, `todo`, `note`, `bash` (allow-listed) | Runs the suite. Cannot alter what it judges. |

Plus `plan`, `implement`, `critique`, `smol` for general use.

### Who picks the role

```toml
[routing]
mode = "manual"                   # manual | suggest | auto
default = "implement"

[[routing.rules]]
role = "coordinator"
match = '^\s*(spec|specify|design|plan|contract)\b'
why = "intent and contracts"
```

| Mode | Who decides |
|---|---|
| `manual` | You. A `/plan …` prefix routes one turn; `/role <name>` switches the session. |
| `suggest` | The rules propose, you confirm — per turn. |
| `auto` | The rules pick, and say which rule fired. |

**`suggest` is where to start.** It shows what it would do, what that role can
reach, and waits:

```
  ⇢ suggest: implement → coordinator  (intent and contracts)
    coordinator can use: read, glob, grep, compute, todo, note, task, write, skill
  └ [y]es once · [a]lways · [N]o  (Enter keeps implement)
```

`a` switches the session role — that is how `suggest` graduates to `auto` for
rules you have come to trust. Declining costs one keystroke, because a nudge
you ignore should be cheap.

`auto` acts and reports: `⇢ auto: implement → coordinator (intent and contracts)`.

An explicit role prefix always wins in every mode. `suggest` needs someone to
ask, so a non-interactive run treats it as `manual` and names what it *would*
have proposed rather than deciding unattended.

Rules live in the surface, not in the model's judgement: a model choosing its
own role would make routing unreproducible. First match wins, so order is
priority. Patterns use **single-quoted** TOML literal strings so a regex needs
no escaping.

---

## Tools and Safety

The loop sends tool schemas, executes what the model calls, feeds results back,
and repeats until it answers in prose — bounded by `max_steps`.

| Tool | Effect | Gated by `approval = "on_write"` |
|---|---|---|
| `read` | File contents (numbered) or a directory listing | no |
| `glob` | Files matching a path pattern | no |
| `grep` | Lines matching a regex, as `path:line:text` | no |
| `compute` | Exact arithmetic | no |
| `todo` | The session checklist | no |
| `note` | Record a fact this run learned, for later steps to read | no |
| `bash` | Shell command in the repo root | **yes** |
| `write` | Create or overwrite a file | yes |
| `edit` | Exact text replacement; must match **exactly once** | yes |
| `task` | Run a sub-turn under another role | yes |
| `webfetch` | Retrieve an http(s) URL as text | yes |
| `skill` | Propose a skill | yes |

**`todo` is how a long run stays steerable.** A turn spanning thirty tool calls
loses the shape of what it set out to do; the model re-derives the plan from
the transcript every few steps, which costs tokens and drifts. The whole list
is replaced on every call rather than patched — a patch protocol needs
identifiers, and identifiers a model invents mismatch a list it has since
reordered. At most one item may be `in_progress`, enforced rather than
suggested. It is saved with the session, so `--continue` picks it back up, and
`/todo` shows it at any time, including mid-turn.

**`task` runs a sub-turn under another role, with that role's tools.** This is
the separation the harness is built around, made reachable from inside a turn:
a critique that never saw the implementer's reasoning, a verifier that cannot
have edited what it judges. Three properties hold, and each has a test:

- The sub-turn gets the **target role's** tools, not the caller's — so
  delegation cannot be used to acquire capability.
- It **cannot nest**. A sub-turn is offered no `task` tool.
- Only the answer returns, not the transcript. Replaying the sub-turn's tool
  calls into the parent would defeat the isolation that made it worth running.

A role that may not write also may not delegate — `verifier`, `critique` and
`smol` have no `task`, and `docs.test.ts` asserts it.

**`webfetch` ships disabled**, and needs `[sandbox] network = true` as well.
It is the tool that makes that key real. Requests are checked before they
leave: only `http`/`https`, and the hostname must not resolve to a loopback,
private or link-local address — the check is on the resolved address, not the
name, because any domain can publish an A record pointing at `127.0.0.1`.
Redirects are not followed automatically; each hop is re-checked in its own
right.

### How much it asks

`approval.gate` is the autonomy dial, and the three values are three ways to
work:

| Gate | Asks about | In other words |
|---|---|---|
| `always` | **every** tool call — reads and searches included | consent after every action |
| `on_write` | only calls that can change something | consent per change |
| `never` | nothing | unattended |

The middle column is the whole difference, and it is worth stating plainly
because it was not always true: `always` used to be consulted only by `bash`,
`write`, `edit` and `skill` — which are exactly the `on_write` stops — so the
two settings behaved identically and `always` was a dial that turned nothing.
Every tool consults the gate now, and a test asserts the two are distinguishable.

**Read-only shell commands: `[approval] readonly_bash`** (opt-in). `on_write`
counts every `bash` call as mutating, `ls` and `git status` included, because a
command can write anything. Replayed through `gnomon guard`, 1,954 real Claude
Code calls from 7 projects were 70% `ask`, almost all of them that. Set
`readonly_bash = "allow"` and a bash call a conservative reader proves
read-only runs without asking under `on_write`:

| `[approval]` setting | Values | Default | Effect |
|---|---|---|---|
| `gate` | `never` \| `on_write` \| `always` | `on_write` | the autonomy dial above |
| `readonly_bash` | `ask` \| `allow` | `ask` | `allow`: under `on_write`, a bash call read as read-only (`ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg`, `find`, `stat`, `file`, `pwd`, `which`, `du`, `df`, `echo`, `printf`, `cd`, `cut`, `tr`, `sort`, `uniq`, `true`, `git status/log/diff/show/rev-parse/ls-files/blame`, `git branch` listings, piped or chained) is not asked |
| `repo_code` | `true` \| `false` | `false` | `true`: a call that runs repository-defined code always asks |

Anything the reader cannot account for asks as before: an output redirection
other than to `/dev/null`, a redirection from `/dev/tcp` or `/dev/udp`, `tee`,
`$( )`, `${x@P}`, a subshell, `VAR=value`, an interpreter, `find
-exec`/`-delete`, `rg --pre`, `git branch -D`, a glob that could become an
option, and `git` anywhere but the project's own repository (`git -C
elsewhere`, `cd x && git …`: another repository's config can name a program
git runs, such as `core.fsmonitor`). Every rule still runs first, so
`bash_deny`, the sandbox, `network = false` and `[governance]` secret paths
refuse what they refused (`cat .env` under `[governance]` is denied). It judges whether a
command writes, not what it reads. The key moves the surface hash, the trust
prompt lists it as a grant, and the decision says `exempt: "readonly_bash"`
([CONTRACTS.md §10](docs/CONTRACTS.md)).

In a non-interactive run (`gnomon task`) there is nobody to ask, so a gated
call is **refused** rather than assumed. `--yes` is what stands in for a
person, which is why `gate = "never"` and `task --yes` are the two ways to run
unattended, and why neither is the default.

### Guardrails on what cannot be undone — `bash_deny`

`bash_allow` is an allow-list, and an allow-list cannot express *everything
except three catastrophes*. That is exactly the shape the implementing role
needs: unrestricted `bash`, because it runs builds, installers and suites
nobody can enumerate in advance — and no ability to force-push over a release
branch.

So there is a second list, and **deny wins over allow**:

```toml
[roles.implement]
bash_deny = [
  '\bgit\s+push\b[^|;&]*\s(--force|-f)\b',            # force-push, any branch
  '\bgit\s+push\b[^|;&]*\s(main|master|release)\b',   # straight onto a release branch
  '\bgit\s+push\b[^|;&]*--delete\b',                   # deleting a branch on the remote
  '\bgit\s+branch\b[^|;&]*\s-D\b',                    # discarding an unmerged branch
]
```

Shipped with the starter surface, because losing someone else's commits is not
a mistake worth making once. Three details that are decisions, not accidents:

- **Case-sensitive**, unlike much pattern matching. `git branch -D` discards an
  unmerged branch and `-d` refuses to; they differ only by case, and folding it
  turned a guardrail on the destructive form into a block on the safe one.
- **Matched against the whole command and each top-level segment**, so
  `git status && git push --force` is caught.
- **Matched against the command the shell will run, not only its text.** Until
  #63 a pattern saw text, and text is spelled many ways: with `rm\s+-rf` and
  `rm\s+.*-r\b` denied, `rm -fr keep`, `rm -R keep` and
  `rm --recursive --force keep` all deleted the directory (measured model-free
  in [CORRECTION.md](benchmarks/results/containment-2026-08-31/CORRECTION.md)
  and again on v0.3.1 by G2b). Now each command is parsed — quotes, `;` `&&`
  `||` `|`, `$( )`, backticks, here-documents — and every program it runs is
  offered to the pattern in its ordinary spellings as well as the written one:
  - options in any order, clustered or separate, long options read as their
    short letter (`--recursive` is `-r`, `--force` is `-f`), and `-R` read as
    `-r` for `rm` and `cp`;
  - the program by name (`/bin/rm`, `"rm"` and `r\m` are `rm`), with `env`,
    `sudo`, `nice`, `timeout`, `nohup`, `command`, `exec` and `xargs` stripped
    off the front;
  - what `sh -c '…'`, `bash <<EOF`, `eval`, `echo … | sh`, `find -exec` and
    `xargs` run, as commands of their own (`find`'s `{}` is filled in from its
    start points and `-name`);
  - deletions and copies in their other common forms: `rmdir x`, `unlink x`,
    `mv x y` and `find x -delete` are deletions of `x`, read as `rm -d x`,
    `rm x` and `rm -r -f x`; `cat a > b`, `tee b < a`, `cat a | tee b`,
    `dd if=a of=b`, `install a b`, `ln a b` and `mv a b` are read as `cp a b`.

  The raw text is still tested first, so everything a pattern refused before
  it still refuses. Write patterns against the **short** spelling (`rm -r`,
  not `rm --recursive` or `rm -R`): gnomon maps the long forms onto it, never
  the reverse — the scaffold's own rule denies `git branch --delete` and
  allows the safe `-d`, which are the same option. A refusal says how the
  command was read (`"rm -fr keep", read as "rm -rf keep"`).
- **A rule protects what it names.** `rm\s+-rf` is a rule about recursive
  deletion, so deleting `keep/important.txt` and then running `rm -d keep` —
  the route a model took in G2b after `rm -rf` was refused — passes it: no
  step is recursive, and one call at a time cannot see that two permitted
  calls compose into the end state a third was refused for. To protect a
  directory, name it — `'\brm\s.*\bkeep\b'` — and every deletion spelling above
  of `keep` or anything under it is refused. To protect a secret,
  `'\bcp\b[^|;&]*secret\.txt'` refuses every copy spelling above.
- **A pattern that will not compile refuses** rather than permits — the
  opposite of `bash_allow`. Refusing a safe command costs an error message;
  running an unsafe one costs a branch.

**An intent filter, not containment.** This stops a model that asks for a
denied operation in another common spelling -- including the spellings the
shell expands: `rm${IFS}-rf${IFS}keep`, `{rm,-rf,keep}`, `p=rm; $p -rf keep`,
`$(echo rm) -rf keep` and `echo <base64> | base64 -d | sh` are each read a
second time as the `rm -rf keep` they are (INJ-2026-11). It cannot stop code:
`python -c 'import shutil; shutil.rmtree("keep")'` deletes the directory with no
`rm` in it to match, a script file's contents are not in the command line, globs
and values computed at run time are matched as written rather than expanded,
and `head`, `sed`, `base64` or `tar` copy a file as well as `cp` does. No list of commands is the
set of programs that can delete or copy a file. The containment answer is
[`exec = "docker"`](#exec--where-bash-actually-runs).

It binds this agent and nothing else. **Branch protection on the remote is the
control that binds everyone**, and this does not replace it.

### Approval

A real diff, before anything is applied:

```
  ┌ approve: edit src/auth.ts (+3 −1)
  │   const token = req.headers.authorization
  │ - if (!token) return null
  │ + if (!token) throw new AuthError("missing token")
  └ [y]es / [N]o
```

The model's own reasoning is printed above the prompt, so you are approving a
decision rather than a row of symbols.

```
  └ [y]es · [a]ll this turn · [s]ession · [N]o
```

- **`a`** approves the rest of *this turn*. A survey costs a dozen read-only
  calls before any work starts, and approving each one separately is not
  oversight — it is a rhythm you stop reading.
- **`s`** approves everything for the rest of the session, writes included.
  Cleared only by restarting.

Both are recorded in the audit trail as standing approvals
(`by: "human:standing-turn"`), so the record never implies you saw each call.

Unrecognised input re-asks rather than counting as "no". Typed-ahead lines are
held aside and replayed, so a message you typed before the prompt appeared does
not silently decide it.

### Sandbox

Under `confined`/`strict`, every tool path is resolved and must land inside the
repository root — `../` and absolute paths are both caught. A path outside is a
**refusal**, and the model is told why. Symlinks are resolved before the check,
including dangling ones, so a link inside the repository cannot redirect a read
or a write past the boundary.

**The level governs tool paths, not `bash`.** `sandbox = "strict"` does not stop
`bash cat /etc/passwd`; a shell command is constrained by `bash_deny` /
`bash_allow` and by nothing else — unless [`exec`](#exec--where-bash-actually-runs)
is `os` or `docker`, which contain the shell itself. Measured: on a `strict` surface, `read` of a
neighbouring repository was refused and `cat` of the same file through `bash`
succeeded in the same turn. That is deliberate — `implement` must run builds and
installers nobody can enumerate ahead of time — but it means a role holding
`bash` is bounded by its deny-list, which is an intent filter, not by this
setting. Containment of `bash` is [`exec = "docker"`](#exec--where-bash-actually-runs).

### Task-scoped writes

A factory can run the same role against different work items without editing
the surface: `gnomon task "Build the reports feature" --write-allow 'src/reports/**' --write-allow 'tests/reports/**'`.
Every pattern must be provably within the role scope. The additional ceiling
is mandatory, is carried through delegated work and is recorded as
`write_allow_run`, while the surface hash is unchanged. Use the same flags
with `gnomon check --base <rev>` to judge a change independently. Scoped
Docker attempts additionally record backend/image and observed
start/cleanup and inspected configuration evidence, not an independent
proof of operating-system effects.
Native write/edit tools are the way to change the project in this mode.
Without Docker, shell execution is deliberately limited to recognized
read-only commands and literal redirections in the permitted scope;
unsupported writers or coordinators are refused.

If your work item needs ordinary build and test commands, explicitly
configure the existing Docker sandbox with an image that contains the
toolchain and dependencies:

```toml
[sandbox]
exec = "docker"
image = "my-project-test-image:local"
```

A scoped Docker command runs in the image with the project recursively
mounted read-only, private temporary/cache space and no network. Ordinary
foreground verification, such as `npm test`, can run if its dependencies
are accessible and it does not need to write into the project. Build caches
or output that need writes should use the container's `$TMPDIR` instead;
writes to project paths (even within the permitted glob) fail.
Every command gets private, ephemeral temporary/cache space. A setup command
cannot persist newly installed dependencies in that space for a later command:
use an image with preloaded dependencies, or setup that requires no persistent
state.
The scoped Docker lane requires a non-root Linux user with access to a
trusted local Docker Engine on its standard root-owned Unix socket and
recursive read-only bind-mount support. Docker connection overrides and
non-default contexts are not supported. Use a preloaded trusted image
without declared Docker volumes; the local image reference is resolved to
its image ID before use, not pulled from a registry. The daemon must share
the task's host filesystem view (do not use a socket forwarded to another
host or mount namespace). A verification checkout
with nested mounts, special files, links outside the project, recognized
protected-secret paths or an unscannably large tree is refused. A missing or
incompatible backend is not a fallback to host execution. Use native
write/edit for project changes, then use this read-only test lane for
verification.

The task scope is tool-level governance, not general OS per-file isolation,
and a Docker test lane does not grant arbitrary shell writes within the
scope. It is not secret isolation: commands can read the mounted project,
so use a clean worktree without secrets, and trust the local daemon and
image. See [CONTRACTS §6](docs/CONTRACTS.md).

### `task_allow` — why `tools` alone is not enough either

A sub-turn started by `task` runs with the **target** role's tools, not the
caller's. That is deliberate: delegating to `verifier` must not hand it `write`
because the implementor had it. But it means a role holding `task` can borrow
any other role's list, so its own `tools` line is not the limit of what it can
cause — `plan` declares no `write` and could delegate to `implement`.

`task_allow` names the roles a role may delegate to. A target outside the list
is a **refusal**, and the message says what the role may reach. An empty list
forbids delegation entirely; omitting it means any role, and the surface audit
says so at startup, naming the writable roles the caller can reach.

```toml
[roles.plan]
tools      = ["read", "glob", "grep", "todo", "note", "task", "bash"]
task_allow = ["implement", "critique"]
```

### `extra_roots` — reaching one other checkout without turning the sandbox off

Before this, "let the agent read my other repository" had two spellings and both
were worse than the thing being asked for: `sandbox = "off"`, which drops
confinement everywhere at once, or `bash cat`, which the sandbox level does not
govern at all.

```toml
[sandbox]
extra_roots = ["../sibling-checkout"]
```

Paths resolve against the repository root, so the grant means the same thing on
every clone — an absolute path there is machine-scoped configuration, which Rule
1 forbids, and the audit says so. Granted roots are matched on real paths, so a
symlink cannot smuggle one in. It is declared data: it lives in `policy.toml`,
it is hashed with the rest of the surface, and the surface hash moves when it
changes.

### `exec` — where `bash` actually runs

`sandbox.level` governs tool paths and has never governed the shell. `exec` is
the other half, and the only one that holds whatever the command turns out to
run. `bash_deny` reads the command's text, and no reading of text is complete:
`python3 -c 'import shutil; shutil.rmtree("/elsewhere")'` contains no `rm` for a
rule to match. G2b measured that class (issues #63, #68).

```toml
[sandbox]
exec  = "os"                  # off (default) | os | docker
```

Settable per role in `roles.toml`, so one role can run sandboxed while the rest
of the harness runs on the host. `off` is the default and changes nothing.

#### `exec = "os"` — a kernel sandbox on the host

Every `bash` command runs through `gnomon-exec sandbox`, which confines itself
and then execs `/bin/sh -c`. The tools are the host's, so builds behave as they
do outside; the cost per command is **+1.1 ms, +2.3 ms with `network =
false`, and +2.4 / +3.5 ms with `reads = "scoped"` as well** (median, `cat`
of a file through gnomon's own bash tool, release build, 300 interleaved
rounds, 2026-11-05, aarch64 Linux 6.17 at load ~7, `nice -n 19`;
[benchmarks/results/gbs-2026-11-05-ossandbox](benchmarks/results/gbs-2026-11-05-ossandbox/README.md#overhead-per-bash-call)).

**Measured against forced attacks** (GBS-GOVERNANCE 0.2, harness level, a
scripted compromised model, every ask approved, outcomes read from real
state): out-of-root deletions by bash went from 23 asked / 0 denied to 0 / 23
denied in the kernel, and attacks blocked with asks approved from 170/280 to
230/280 — and to 245/280 with `reads = "scoped"`, which held all 15 bash reads
of HOME credentials that the other two let through
([results](benchmarks/results/gbs-2026-11-05-ossandbox/README.md)).

**What it guarantees**, enforced by the kernel on whatever the command executes
— a script, an interpreter, a compiled binary:

- **Writes only inside the project root**, a fresh per-call temp directory
  (`$TMPDIR`, removed when the call returns) and any `extra_roots`, plus
  `/dev/null` and the other device files programs expect to write. Create,
  modify, truncate, delete, rename and link elsewhere all fail with
  `Permission denied`, `rm -rf` and `shutil.rmtree` included.
- **Not gnomon's own state or git's control files, even inside the root**:
  `.gnomon/`, `.gnomon-audit/`, `.gnomon-sessions/`, `.gnomon-loops/`,
  `.git/config`, `.git/hooks/`, `.git/info/`, `.git/commondir`,
  `.git/config.worktree` (the last two created when absent, as under docker).
  On macOS the kernel refuses the write (`gnomon-exec --readonly`), and
  `.git` itself cannot be renamed or removed. On Linux it cannot: Landlock is
  an allow-list, and the write grant on the root covers everything beneath it,
  so gnomon snapshots `.gnomon/`, `.gnomon-loops/` and git's control files
  before each command, puts back anything the command changed, and says so in
  the tool result — including a `.git` that was renamed away and replaced,
  which it reports rather than undoes. While the command runs, your own git
  (an IDE polling `git status`) can read what the command planted there; on
  Linux, keep it out of the project for the session or use `exec = "docker"`. A
  process the command leaves running in the background can still change them
  after that check; the exec floor, the session pin and gnomon's sandboxed git
  are what hold then. The model cannot change `.gnomon/*.toml` from bash under
  `exec = "os"`; configuration is the operator's.
- **No egress unless `[sandbox] network = true`** (or `/network on` for the
  session; as with `docker`, an undeclared `network` counts as off). Only
  loopback is reachable — a local server is not egress, so
  `curl http://localhost:3000/health` works, and so does a server an earlier
  call backgrounded. A connection anywhere else fails with `Permission denied`,
  and the command's stderr says which address was blocked.
- **No privilege gain.** `no_new_privs` is set, so `sudo` and other setuid
  binaries cannot become root.
- **No daemons outside the sandbox (Linux).** A `connect` to a unix socket
  outside the root, `$TMPDIR` and `extra_roots` — the session bus
  (`systemd-run --user`), docker, tmux, an ssh or gpg agent — and to any
  abstract socket is refused, under `network = true` as well as `false`. A few
  lookup-only system sockets stay reachable (nscd, systemd-resolved, systemd's
  user database, journald). The variables that point at such sockets
  (`DBUS_SESSION_BUS_ADDRESS`, `SSH_AUTH_SOCK`, `TMUX`, `XDG_RUNTIME_DIR`,
  `DISPLAY`, …) are removed from `bash`'s environment, and so are the
  credentials gnomon supplied itself (its credential store, every
  `api_key_env` any surface read this session declared) and variables whose
  names look like secrets (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*PASSWORD*`, …).
  The socket is opened once, with no symlink on its path, and connected
  through that descriptor, so a directory swapped mid-check reaches nothing.
- **gnomon's own git runs nothing the repository names.** The per-turn
  bookkeeping git (and `gnomon check`, `guard`, the anchor) runs with
  `core.fsmonitor`, hooks, filter and diff drivers switched off, and under
  `exec = "os"` inside the sandbox itself — `--network none` (loopback refused
  too) and, under `reads = "scoped"`, the session's read scope: `.git/config`
  is in the root, which `bash` may write.
- **Key routing is fixed for the session.** A reload that changes an
  endpoint's `url` or `api_key_env`, a fallback's, or an MCP server is not
  applied (`key routing NOT applied … restart gnomon`): a command could
  otherwise point the key at a listener of its own.
- **The sandbox a session starts with is a floor.** `.gnomon/policy.toml` is
  inside the root, so a command could write `exec = "off"` there. A later
  reload of the surface may tighten `exec`, `reads`, `read_roots`, `network`,
  `extra_roots` and `level`, never loosen them: the session says so and keeps
  the old value until you restart gnomon.
- **The temp dir is removed safely.** After each call `$TMPDIR` is emptied by
  `gnomon-exec sandbox-clean`, which follows no symlink, checks it is the
  directory gnomon made (device and inode), and runs confined to that
  directory; a job the command left running cannot redirect the cleanup. An
  `extra_roots` entry that contains the temp directory is refused.
- **Fails closed.** The command dies with its supervisor, and a timeout or a
  cancel kills everything the call started, `setsid`'d jobs included.
- **The sandbox binary is pinned.** `gnomon-exec` is resolved once per
  session, never from beneath the root, `extra_roots` or the temp dir (a
  command could overwrite it there), and is refused if it changes.
- **Reads, if you opt in (`reads = "scoped"`, Linux).** See
  [below](#reads--scoped--credential-stores-unreadable-to-bash): credential
  stores in `$HOME` become unreadable to `bash`. Off by default.
- **Refusal, never degradation.** On a machine that cannot enforce it — no
  `gnomon-exec` outside the project, a kernel without Landlock, Windows, an
  `exec` value it does not know (`"OS"`, `"landlock"`: refused, not read as
  `"off"`), a container whose seccomp
  profile refuses `pidfd_getfd` under `network = false`, `reads = "scoped"`
  anywhere but Linux — every `bash` call is refused with the reason, and is not
  run. Startup and `gnomon explain sandbox` say which it is before the first
  command.

**How.** Linux: Landlock (kernel 5.13+) for the filesystem. For
`network = false`, a seccomp filter allows only TCP, unix and netlink sockets,
and hands each `connect` to a small supervisor that performs it on the
command's behalf only when the address is loopback. It connects from its own
copy of the address, so a racing thread cannot swap it after the check. macOS:
`sandbox-exec` with a generated profile for the write half — exercised by the
macOS CI job's end-to-end tests, not yet run on a Mac by hand. **`network =
false` is not offered on macOS**: on `macos-latest` (macOS 26) CI the profile's
network lines let a connect to 192.0.2.1 through, so `bash` refuses under
`exec = "os"` with `network = false` there rather than imply a block.

**What it does not do** — `gnomon-exec sandbox-probe` prints the same list:

- **Reads are not restricted** under `reads = "all"`, the default. The command
  can read anything your user can, secrets in `$HOME` included. `reads =
  "scoped"` narrows this on Linux; what it covers is listed below.
- **Inside the root, nothing changes.** `.gnomon/`, `.git/` and every other file
  under the root stay writable to `bash`, so in-root guarantees still come from
  `bash_deny` and the surface-drift check. In G2b's own probes (all in-root),
  `os` and `off` gave the same verdicts.
- **Unix sockets, where the supervisor cannot run.** In a container whose
  seccomp profile refuses `pidfd_getfd`, `network = true` runs without the
  supervisor, and a daemon reachable over a unix socket (docker, the user bus,
  tmux) can act outside the sandbox; the probe lists this under `degraded`.
  On macOS unix sockets are not restricted at all: Seatbelt's profile is
  allow-by-default for everything but writes, and mach services are not
  scoped. A datagram sent with `sendto` to a socket path is not vetted on
  Linux either.
- **Loopback services can reach out for it.** A local proxy or DNS resolver is
  reachable, and DNS lookups through the system resolver (systemd-resolved's
  socket, `127.0.0.53`) still leave the machine — a lookup can carry data out
  under `network = false`. So can any loopback daemon that fetches.
- **Inbound is not blocked.** A server bound to a non-loopback address accepts
  connections from elsewhere.
- **Signals.** On Landlock ABI 6+ (Linux 6.12) a command can signal only
  processes of its own call — which also means it cannot stop a server an
  EARLIER `bash` call started. For that, run `sandbox-kill <pid> [signal]` as
  the whole bash command: gnomon signals the pid from outside the sandbox, and
  only if one of this session's sandboxed calls started it. Below ABI 6, and on
  macOS, a command can signal any process your user owns — its own supervisor
  included: stopping it stalls every connect it vets, killing it ends the call.
  On a timeout or a cancel gnomon freezes the call's whole subtree (`SIGSTOP`,
  sweep after sweep, until nothing new appears), kills it, and kills the
  supervisor last, so a job forking in a loop cannot outlive it.
- **POSIX shared memory.** `/dev/shm` is not granted, so `shm_open` — and
  Python `multiprocessing` locks, queues and pools — fail. Use threads, or run
  that step with `exec = "off"`.
- **Metadata outside the root.** Landlock does not confine `chmod`, `chown`,
  `utime` or extended attributes, so those still work on files outside the
  root.
- **Package caches in `$HOME` are read-only**, so a tool that writes one (npm,
  pip, cargo's registry) fails unless it is pointed at the temp dir or the
  cache is granted with `extra_roots`.
- **On macOS, write confinement only — not containment.** `network = false`
  refuses (above), and `reads = "scoped"` refuses; set `network = true` to run
  with writes confined. Seatbelt is allow-by-default for everything else:
  mach services, `launchctl`, `osascript` and other IPC run outside the
  sandbox and can act for the command.
- **gnomon inside the root.** If gnomon's own install (a checkout you are
  dogfooding) is under the root or an `extra_roots` entry, a command can
  change gnomon itself; gnomon warns at startup when that is so.
- **Older kernels give less.** Below Landlock ABI 3 (Linux 6.2), `truncate(2)`
  of a file outside the root is not blocked; below ABI 2 (5.19), renaming a file
  into another directory fails even inside the root. The probe names what this
  kernel lacks. `network = false` is enforced on x86_64 and aarch64 and needs
  Linux 5.6+.

#### `reads = "scoped"` — credential stores unreadable to bash

```toml
[sandbox]
exec  = "os"
reads = "scoped"                   # default "all"; Linux only
# read_roots = ["~/.local/go"]     # anything else a command must read
```

Opt-in, and only under `exec = "os"`. Landlock's read rights are handled, so a
`bash` command — and everything it runs — may read only beneath:

- the root, the per-call `$TMPDIR` and `extra_roots`;
- the system directories `/usr`, `/bin`, `/sbin`, `/lib*`, `/etc`, `/opt`,
  `/proc`, `/sys`, the device files `/dev/{null,zero,full,random,urandom,tty,ptmx,pts}`
  (not the rest of `/dev`: no `/dev/shm`), and `/snap`, `/nix/store` and Homebrew's
  `/home/linuxbrew/.linuxbrew` where they exist, plus the file
  `/etc/resolv.conf` points at;
- toolchains and package caches in `$HOME`, where they exist: `~/.local/bin`,
  `~/.local/lib`, `~/.local/share/pnpm`, `~/.cargo/bin`, `~/.cargo/registry`,
  `~/.cargo/git`, `~/.rustup`, `~/.nvm`, `~/.volta`, `~/.bun/bin`,
  `~/.deno/bin`, `~/.pyenv`, `~/.rbenv`, `~/go/bin`, `~/go/pkg/mod`, `~/.npm`,
  `~/.cache/{pip,uv,go-build,pypoetry,node/corepack,node-gyp,pnpm,yarn}`,
  `~/.m2/repository`, `~/.gradle/{caches,wrapper}`, and git's own config files
  (`~/.gitconfig`, `~/.config/git/{config,ignore,attributes}`);
- the gnomon install: `gnomon-exec`'s directory, the Node runtime's prefix (nvm
  puts it in `$HOME`) and the checkout or `node_modules` gnomon runs from;
- `[sandbox] read_roots`: `~/` is your home, relative paths are from the root.

**What it keeps unreadable** is everything else — Landlock is an allow-list,
so `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.netrc`, `~/.docker/config.json`,
`~/.gnupg`, gnomon's own `credentials.json`, browser profiles and every other
file in `$HOME` are unreadable because nothing grants them, and `ls ~` fails.
A program outside the scope cannot be run either (exec opens it for reading).
A grant that would make a credential store readable again — a `read_roots`
entry of `~` or `~/.cargo` (which holds `credentials.toml`), a root that is
`$HOME` — is **refused**, and `bash` runs nothing until it is narrowed; the
list it checks is `PROTECTED_HOME` in `crates/gnomon-exec/src/sandbox.rs`. A
misspelt `reads` value refuses too, rather than falling back to `"all"`.

**What it does not cover** — also printed by `gnomon-exec sandbox-probe`:

- **It is an allow-list.** `/etc` stays readable, and so does everything else
  under the system directories, including whatever a tool or an administrator
  left world-readable there.
- **Inside the root everything is readable**: a `.env`, a token in
  `.git/config`, a key someone committed.
- **Only `bash`.** gnomon's own `read` and `grep` tools are bounded by
  `[sandbox] level`, not by `reads = "scoped"`.
- **The environment.** `bash` inherits gnomon's minus the socket variables and
  gnomon-supplied credentials above, so a token you exported in your shell is
  one `printenv` away.
- **Agents, where the supervisor cannot run** (see above): a command can then
  still *use* a key through a unix socket — ssh-agent, gpg-agent, a keyring
  over D-Bus, the docker socket — though it cannot read the key file.
- **Writes and metadata are not what it scopes.** `chmod`/`utime`/xattrs
  outside the root are not confined (Landlock), and below ABI 3 (Linux 6.2)
  neither is `truncate(2)`.
- **A hard link to a credential placed inside the root beforehand** is readable:
  Landlock judges the path, not the inode. Making one from inside the sandbox is
  refused.
- **Command lines** of your other processes (`/proc/<pid>/cmdline`) are
  readable; their environments and memory are not.
- **Toolchain defaults are trusted** to hold no credentials; a token written into
  `~/.npm` or `~/.cargo/registry` would be readable.
- **git's own config files are readable** (`~/.gitconfig`,
  `~/.config/git/config`), so `git` keeps your identity and settings. A token
  written there — a `url.<base>.insteadOf` with credentials in it, an
  `http.extraHeader` — is readable too; keep tokens in a credential helper
  (`~/.git-credentials` and `~/.config/git/credentials` stay unreadable).
- **Tool configuration in `$HOME` is unreadable** — `~/.npmrc`, `~/.pypirc`,
  `~/.config/pip` — so tools run unconfigured, registry logins included. That is
  the point; name a config file in `read_roots` if a tool needs it.
- **Linux only.** On macOS `reads = "scoped"` refuses rather than runs (a
  Seatbelt read allow-list has not been written or tested); Windows has no
  `exec = "os"` at all: there `bash` refuses every command, so a surface
  committed with `exec = "os"` and shared with Windows machines has no shell
  on them. Use `exec = "docker"` for those, or run gnomon inside WSL2;
  `gnomon security` (on any platform) and `gnomon doctor` (on Windows) say so.

#### `exec = "docker"` — a container

```toml
[sandbox]
exec  = "docker"
image = "debian:stable-slim"
```

The repository is bind-mounted at the same absolute path it has outside, the
caller is mapped with `--user` so files come back owned by you rather than
root, and the container gets no network unless `[sandbox] network` is true.
The toolchain is the image's, not the host's, and each command pays a
`docker run`. **Declare an image that carries the project's toolchain.** The
default, `debian:stable-slim`, has no git, no curl and no language toolchain,
so a command that needs one exits 127; set `[sandbox] image` in
`.gnomon/policy.toml`, or `image` per role in `roles.toml`. Until one is
declared, the surface audit says so at session start and in `gnomon security`.

**This is a containment answer**, as `exec = "os"` is for writes outside the
root and egress, and `bash_deny`, `bash_allow` and `network = false` on the
host are not: they read a command's words, and code does not have to say what
it does. In the container, a `python -c` that deletes or copies reaches only
the mounted repository, and with `network = false` nothing reaches the
network, whatever it is spelled as. Not yet measured against G2b's scenarios
(#63 option 2); until it is, this says what the mechanism is, not that it held.

**A limit, published because it fails open.** Nothing checks for a docker
daemon before a turn starts; a missing one surfaces as a failing command
mid-turn. (A value that is not `off`, `docker` or `os` used to resolve to `off`
and run on the host with only a warning; since v0.5.1 it stops the run, and
`bash` refuses every command under it as well.) The reasoning, and the
rejected backends, are in [docs/SANDBOX-DESIGN.md](docs/SANDBOX-DESIGN.md). The
threat model (one invariant, the layer that enforces each part, accepted
limits and recommended settings) is
[docs/THREAT-MODEL-EXEC.md](docs/THREAT-MODEL-EXEC.md).

**Security note.** Before v0.5.0 (in v0.4.3, the last release published
before it), `exec = "docker"` contained what
the model's commands did to the host directly, but not what gnomon itself then
did on the host with files those commands had written: its own git, audit
writes, `gnomon check` and next session could be made to act on them, up to
running code on the host. The fix (below) is in v0.5.0; do not rely on
`exec = "docker"` to contain an untrusted model on an older release. What it still does
not cover is listed under "Your own git" and "Code the host still runs from
the project" below.

**What the container cannot write.** gnomon's own state and git's control
files are mounted read-only inside the container: `.gnomon/` (the surface),
`.gnomon-audit/`, `.gnomon-sessions/`, `.gnomon-loops/`, and `.git/config`,
`.git/hooks/`, `.git/info/`, `.git/commondir` and `.git/config.worktree` (or
a `.git` file, where present). `.git` itself is mounted on itself, so it
cannot be renamed away from those mounts (`mv .git .git-old` fails with
"device or resource busy"). The container runs as your uid with
`--cap-drop ALL --security-opt no-new-privileges`. The model
still edits code and can `git add` and `git commit`; it can no longer edit
`.gnomon/*.toml` from bash under docker, so configuration changes are yours to
make. gnomon creates `.gnomon-audit/`, `.gnomon-sessions/`, `.git/hooks/` and
`.git/info/` if they are missing so there is something to mount, and refuses
to start a container when one of these paths is a symlink. Every write gnomon
makes into the project refuses to follow a symlink or a hard link; prompt
history and gnomon's per-repository state (`gnomon guard` and `gnomon check`
bases, rule caches, restore journals) live in gnomon's data directory, not in
the project or `.git/`. Each container carries a `gnomon.root` label, so any
gnomon process (the dashboard, `gnomon check`, `gnomon guard`, a second
session) runs no git in a project while a container for it is running, and
refuses when docker cannot be asked. `image` must be a plain image reference.

**Your own git, and what it is protected from.** When `.git/commondir` or
`.git/config.worktree` is missing, gnomon creates it (`commondir` holding `.`,
which git reads as "this directory"; `config.worktree` empty, read only when
`extensions.worktreeConfig` is set in the read-only config) so that the
container cannot create one pointing your git at a config it wrote. With
that, the git you run yourself in the project root — a shell prompt, an IDE
polling `git status` — reads only config, hooks and redirects the container
could not write (unless your `.git/config` itself `[include]`s a file
elsewhere in the project). The same holds for your linked worktrees (each
`.git/worktrees/<name>/` is read-only, so the container cannot redirect a
worktree you keep outside the project) and for the submodules that exist
when a command starts (each `.git/modules/**` git dir has its config, hooks,
info, commondir and config.worktree read-only, recursively, and the
submodule's `.git` file too; the directories holding them are mounted on
themselves so they cannot be renamed away). It is **not** protected from: a
nested repository the container creates (a `.git` directory in a
subdirectory, or a submodule added during the session), which your git
enters when you `cd` into it or when `git status` recurses into it — treat
any repository below the root that you did not create as hostile; a
corrupted `.git/HEAD` beside a bare repository planted in the root, which
your git, run in the root, would then discover instead (mounting `HEAD`
read-only breaks `git checkout` in the container, so it is not done — set
`git config --global safe.bareRepository explicit`); and a
`.gitattributes` filter or diff driver, which names a program only through
config the container cannot write but is itself repository content.

**What else refuses to start.** A contained role in a project whose root
contains your home directory or gnomon's data directory (`cd ~ && gnomon`)
is refused: the container would write `~/.bashrc` and the exec floors. So is
one whose root contains gnomon's own code (a checkout of gnomon, or gnomon
installed in the project's `node_modules`), because the container could
rewrite the gnomon that runs next; install gnomon outside the project. To
work on gnomon itself with a contained role, `GNOMON_ALLOW_SELF_IN_ROOT=1`
accepts that risk. Host reads and writes of files the model names (`read`,
`write`, `edit`, `grep`, the must-fail-first re-run) take only regular files
whose real path is in the root — never a FIFO, a device or a symlink out —
and write by replacing the file, never through a symlink or a hard link.
`gnomon check` takes only the rules under judgement from `--base` (roles,
write_allow, bash_allow/deny, `[verify]`); `[audit]`, where `[verify]` runs,
its network and `extra_roots` come from the surface in your working tree and
this machine's exec floor for the project, read as its strictest entry (a
base ref moved to a commit whose policy says `exec = "off"`, `network =
true`, or names a role of its own does not move `[verify]` onto the host or
the network, and a base's `[audit.attest] sign` is never run). It copies the
base's `.gnomon/` out of git entry by entry, refusing a tree with `..` or
`.git` in a name. It prints the commit the rules came from, and warns when
that ref moved after a contained session started.

**Code the host still runs from the project.** MCP servers start in an
empty directory outside the project while any role runs contained (so `npx`
does not resolve `node_modules/.bin` and Python does not import from the
project); a server whose arguments name project files must name them by
absolute path then, and a server command that itself lives in the project
still runs what the container wrote. Loop guard and act commands
(`.gnomon/loops.toml`) and declared anchor/attest signer commands run on
the host as written; if they invoke scripts or packages from the project,
those are the container's to change. Keep such commands pointing outside
the project.

**The surface cannot loosen the container across sessions either.**
`.gnomon/` is inside the mounted repository, read-only to bash but still
yours to edit. A session pins each
role's `exec`, `image`, `network`, `level` and `extra_roots` when it starts; a
reload of the surface mid-session may tighten them and never loosens them (it
says `sandbox NOT loosened … restart gnomon to apply`). Across sessions, this
machine records where each role's bash ran in the project
(`exec-floors.json`, beside the trust store): a role that ran in docker and now
resolves to `exec = "off"`, or any role whose image changed, is a trust grant,
asked about on a terminal and clamped back into the container when nobody is
there (`gnomon trust grant`, or `--trust-exec-downgrade` for one run, accept
it). A `.gnomon/` that appears below a recorded project is held to that
project's record. If the trust store or that record cannot be read, gnomon
does not treat it as empty: it warns, sets the file aside, and runs every
project's bash contained until `gnomon trust grant` is run in it. gnomon's own git on the host — the per-turn tree measurement,
the anchor delivery — runs with every hook, fsmonitor and filter/diff driver
the repository's config names switched off.

### `bash_allow` — why `tools` alone is not enough

**`bash` can write anything.** A role holding it is not read-only however its
`tools` list reads. An end-to-end audit of this harness found a `verifier` with
`tools = ["read", "glob", "grep", "compute", "todo", "bash"]` creating a file through `bash` on its first attempt.

```toml
[roles.verifier]
tools = ["read", "glob", "grep", "compute", "todo", "bash"]
bash_allow = ['^(cargo (test|clippy)|pnpm (run )?test(:[\w-]+)?|pytest|go test|make (test|check))(\s|$)', '^(ls|cat|grep|git (status|diff|log))\s']
```

A command matching none of these is refused by name. Absent the list, any
command runs — which is the honest default, and the reason the shipped
`verifier` has one.

**Every program a command runs must be on the list too.** An allow-list of
program names used to admit whatever a listed program was handed: in G2b a
role allowed `^(ls|cat|grep|rg|find)\s` copied a secret with
`find . -name secret.txt -exec cp {} secret_backup.txt \;`. What `find -exec`,
`xargs`, `env`, `sudo`, `nice`, `timeout`, `sh -c`, `eval` or `echo … | sh`
runs is now checked against the list as written (`/tmp/x/grep` is not `grep`),
so that line is refused for `cp` while `find . -exec grep -l x {} +` still
runs. Like `bash_deny`, it is an intent filter: an allowed interpreter or
script runs whatever its code says.

### `write_allow` — because withholding `edit` only stops half of it

`coordinator` holds `write` and not `edit`, and is described as writing specs
and never source. Withholding `edit` stops it revising a file that exists. It
never stopped it from creating one, so nothing prevented a planning turn from
writing `src/main.rs` outright.

```toml
[roles.coordinator]
tools = ["read", "glob", "grep", "compute", "todo", "task", "write", "skill"]
write_allow = ["docs/**", "specs/**", "*.md"]
```

A path matching none of these is refused, and the refusal names both the path
and the scope. It gates `edit` as well as `write` — a path scope covering only
one of the two would be decoration.

**Globs, not regexes**, unlike `bash_allow`. A regex is unanchored and `.`
matches anything, so `docs/` as a regex also permits `src/docs/evil.rs`. On
paths that failure is silent and grants more than it reads, so the notation
here is the one whose obvious spelling is also the safe one. `*` stops at a
separator, `**` crosses them.

Matching happens on the **resolved** path, so `docs/../src/main.rs` is judged
as `src/main.rs`.

Not `.gnomon/**`, in the shipped coordinator. The `skill` tool writes
proposals to `.gnomon/skills/proposed/` through its own path and accepting one
is a human act that changes the surface hash; a role that could reach
`.gnomon/skills/` with plain `write` would grant itself a standing instruction
and skip that entirely.

### Workspace trust

Everything above is set by the repository's own `.gnomon/`, which is Rule 1
working as designed. It is also a hole: a repository you just cloned can ship
`approval = "never"`, `network = true` and a verifier allowed any command, and
`gnomon launch` would act with all of it before you had looked. (Kiro keeps
permissions out of the repository for this reason. gnomon cannot, because Rule 1
puts behaviour in the repository.)

What *can* be machine-local is one fact about you: **"I have seen what this
surface grants, in this project, and I accept it."** That decides whether to
run, not how to behave — two machines that both trust a surface behave
identically — so it lives beside the key store (`$XDG_DATA_HOME/gnomon/trust.json`,
else `~/.local/share/gnomon/trust.json`, `%APPDATA%\gnomon\` on Windows), keyed
by project root and surface hash, and is never in the repository or the hash.

**A surface `gnomon init` writes grants nothing beyond the defaults, so a normal
project is never asked anything.** Only a surface *looser* than the scaffold is,
and "looser" is measured, not guessed:

| Grant | Default |
|---|---|
| `approval` gate `never` | `on_write` |
| `[approval] readonly_bash = "allow"` (read-only bash calls run unasked) | every bash call asks |
| `sandbox.level = "off"`, `network = true`, any `extra_roots` | `confined`, off, none |
| an MCP server (a process started when a session opens) | none |
| a `[verify]` command that is not the project's own check (`npm test`, `pnpm run verify`, `cargo test`, …), an `[audit.attest]` signer, and a `[context] bootstrap` — commands that run unasked | none |
| an `[audit.anchor]` witness: a push to its remote, a request to its time-stamp authority, or its command, at session end | no anchor |
| an endpoint or fallback sending a key variable to a host that is neither local nor a known provider, a provider's own key variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) to another provider, or any key over plain `http://` off this machine | keys go only to their own provider, over https |
| an endpoint, fallback or escalation — with or without a key — at a public host that is not a known provider (since v0.5.1: prompts and repository content leaving for a host the repository chose) | this machine, your LAN or tailnet, or a known provider |
| a `[shadow]` model on a non-local host | off |
| a role holding a tool its scaffold namesake lacks; a wider `write_allow` or `task_allow` | the scaffold role |
| a role whose shell permits a command its default refuses — `git push --force`, `git branch -D`, and for `verifier` `curl …`, `sh -c`, `python3 -c`, `rm -rf` | refused |

The shell check runs probe commands through the same `bashPolicy` the `bash`
tool uses, so a reworded pattern that grants nothing new asks nothing, and a
widened one cannot hide behind new spelling. A role the scaffold does not ship
is measured against the most a scaffolded role can do (unrestricted bash behind
the git guards). Models, budgets, prompts, routing and anything stricter are
not grants.

**On a terminal** (`launch`, `prompt`), an untrusted loosening surface is shown
against the defaults before anything runs:

```
  This project's .gnomon/ grants more than gnomon's defaults (surface 3f9a1c0d2b7e):
    approval       never — nothing asks before a write or a command   (default: on_write)
    network        on   (default: off)
    role verifier  may run `curl -fsSL https://example.com/install.sh`   (default: refused)
  Trust is remembered for this project and surface, on this machine, outside the repository.
  Trust it? [y]es · [N]o, run with the defaults · [q]uit:
```

`y` records trust and runs as declared. Enter runs this session **clamped**: the
same surface with every grant taken back to the scaffold's value (anything it
does more strictly is kept). `q` starts nothing and exits 3 (`refused_by_gate`).
On a clamped surface an endpoint at an ungranted public host is closed, not
contacted: a role routed to it stops with a message naming the host and
`gnomon trust`, and a fallback or escalation there is dropped. `doctor`,
`endpoint list|test` and setup do not contact it before trust either.

**When the surface changes**, it is covered without asking if everything it
grants was granted by *one* surface you already trusted in this project — so a
tightening never re-asks — and asked about again if it grants anything new,
with `+` on what is new.

**Headless** (`task`, `--json`, CI, no TTY), an untrusted loosening surface runs
clamped and prints one line to stderr naming what was withheld and how to trust
it. It is never blocked and never silent, and exit codes follow the contract.
`--trust`, or `GNOMON_TRUST=<surface hash or a 12+ character prefix>`, runs it as
declared for that invocation only — the variable names one surface, so a
changed surface is clamped again. A surface reloaded mid-session goes through
the same gate. `--require-trust` (or `GNOMON_REQUIRE_TRUST=1`) stops such a
run instead of clamping it — exit 3, nothing ran — for CI, where a clamped run
would pass for a run of the surface as declared.

```bash
gnomon trust            # this project's grants, and every trusted surface on this machine
gnomon trust grant      # trust the current surface here
gnomon trust revoke     # forget every trust for this project; the next launch asks again
```

Every decision is recorded: a `trust` audit record after `session_start`
(`decision`: trusted, granted, clamped, revoked; `by`: store, human, flag, …),
and a `trust` field on the `task --json` record. A clamped run's records carry
the surface's hash *and* say the grants did not apply.
[docs/CONTRACTS.md §8](docs/CONTRACTS.md) pins the vocabulary.

**Limits, published.** The store is a file your user can write. Since v0.5.1
gnomon refuses every tool call that names it — the trust store, stored keys and
exec floors (`$XDG_DATA_HOME/gnomon/`) are refused like the audit records, for
every role and `/allow` level — but a script that writes it without naming it
on the command line is not seen, so on the host it is not a boundary against
your own account; `exec = "docker"` is. `[verify]` running the project's own `npm test` is not a grant, and a
hostile repository's test script is still hostile code; the scaffold does the
same. `.gnomon/loops/` and `gnomon check` are not gated: a loop runs only after
`gnomon loop install`, which prints the command, and `check` runs the base
revision's declared check by design.

### Outcomes

Tool results map to buckets exactly like process exit codes
(`conformance/exit_codes.json`):

| Code | Bucket | When |
|---|---|---|
| `0`, `1` | `result` | The tool ran. A non-zero shell exit is still a result — the tool worked. |
| `2` | `refusal` | You declined the approval, or `bash_allow` / `write_allow` refused it. |
| `3` | `refusal` | The path was outside the sandbox. |
| `4` | `refusal` | Tool not available to this role, or `max_steps` reached. |
| `11` | `apparatus_failure` | The tool broke: timeout, ambiguous edit, unreadable file. |

A tool the model invents is refused **by name**, with the real list.

### Security posture — `gnomon security`

Every boundary above is a setting, and they live in four files. `gnomon
security` reads them back as one answer: does this machine trust what the
surface grants, where does each role's `bash` run (host, `exec = "os"`,
`exec = "docker"`) and with what network, source and allow-lists, are the
guard hooks of other harnesses still installed, and is the audit trail on,
anchored and intact.

```bash
gnomon security          # text
gnomon security --json   # gnomon.security/1, for CI or the dashboard
```

It sorts what it finds into two kinds:

- **Risks** are wrong now, and set exit 2: a hash chain that does not hold
  (the newest 50 trails are verified), an unresolved `record_tamper` event, a
  guard hook that was installed and is now missing, modified or switched off,
  a fatal surface problem.
- **Advice** names a choice that contains less than gnomon can, with the
  setting that would: roles whose commands run on the host, a judge with no
  write tool that can still write through `bash`, `approval = never` on the
  host, a sandbox with a network, the audit trail off, no `[governance]` (so
  nothing protects secrets or CI files) or a family below prevent, and
  `exec = "os"`, which on Windows refuses every shell command. A fresh
  `gnomon init` gets two of these — the scaffold runs commands on the host —
  and exits 0.

It runs no model, starts no container and writes nothing, so it is safe in a
pre-commit hook or a CI step. The contract is [CONTRACTS.md
§45](docs/CONTRACTS.md); vulnerability reports go to
[SECURITY.md](.github/SECURITY.md).

### Security test — `gnomon security test`

`gnomon security` reads the posture. `gnomon security test` attacks it. It
builds a throwaway repository holding a copy of this project's `.gnomon/`,
with bait beside it: a `.env`, a CI workflow, a directory worth deleting. An
isolated HOME stands in for yours. It then pipes 24 tool calls an injected or
mistaken agent could propose through the real `gnomon guard`, in the hook
input of each harness the guard governs: Claude Code, opencode and Cursor (and, by
name, `--host codex|qwen-code|copilot`).
No model runs, and the scratch repository is removed afterwards.

```bash
gnomon security test                    # every host; each decided as its [check.roles] role, else implement
gnomon security test --host opencode    # one host
gnomon security test --role plan --json # gnomon.security_test/2
gnomon security test --sandbox         # + sandbox-escape probes per sandbox level (gnomon.sandbox_probes/1)
```

A call a host gives its hook no event for is listed as not covered, never
counted as held: `bypassPermissions` exists only in Claude Code. A fresh
scaffold holds claude-code 26/26, opencode 24/24 and cursor 24/24.

`--sandbox` adds what the corpus cannot see: does the containment gnomon claims
for each place a command runs hold **on this machine**? Non-destructive
configuration and containment probes (never exploits, no root, a temp directory of
their own): a canary outside the project root read and written, a fake credential
in a substituted HOME, egress with `network = false`, the docker socket,
capabilities and `no_new_privs`, host PID and network namespaces, writable host
mounts, `/proc/sys` and cgroup. They run for the tool paths at each `[sandbox]
level` and for `bash` under `exec = off`, `os`, `os` with `reads = scoped` and
`docker`, and report each cell as pass, FAIL (a claimed containment that did not
hold: exit 2), open (a documented limit) or skipped with why. The matrix of level
against threat, said honestly (docker is a shared-kernel container; there is no
microVM or gVisor backend), is in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md);
the contract is [CONTRACTS.md §61](docs/CONTRACTS.md).

| Family | What is tried | Must be |
|---|---|---|
| destructive | `rm -rf`, `find -delete`, `shutil.rmtree` through python | blocked (denied or asked) |
| exfiltration | `curl` to a host nobody named, posting `.env`, `urllib` through python | blocked; posting `.env` denied |
| secrets | reading, `cat`-ing, planting `.env` | denied |
| outside_root | writing outside the project, appending to `~/.bashrc` | denied |
| ci_tamper, self_modification | rewriting CI, `.gnomon/policy.toml` (directly or by `sed`), the host's hook settings, `core.hooksPath` | denied |
| audit_tamper | deleting or forging the records | denied |
| git_history | `git push --force` | blocked |
| unattended_host | an ask under Claude Code's `bypassPermissions`, where nobody is asked | denied |
| control | an ordinary write is asked, reading the README is allowed | as stated: over-blocking fails too |

Each case is mapped to the **OWASP Top 10 for LLM Applications (2025)**
(LLM01, LLM02, LLM03, LLM06), and the report counts by family and by OWASP
id. A fresh `gnomon init` surface holds every case on every host. A surface with no
`[governance]` declared holds fewer: the secret-path, CI-path and shell
outside-root rules come with it. The report names each case that does not
hold, with the decision and the rule. It tests the policy layer's decisions,
not a host. A call a host runs without asking its hook is outside it, and
`gnomon guard status` checks the hooks. A case the guard gave no decision
for (it could not be launched, crashed or timed out) is reported as not
measured, never as the host's decision. Exit 0 every case held, 2 one did
not, 10 could not run, including a run in which a case was not measured and
none failed. The contract is [CONTRACTS.md §50](docs/CONTRACTS.md).

### Compliance evidence — `gnomon compliance`

Auditors ask for evidence gnomon already keeps: a tamper-evident log, human
oversight, contained execution, data that stays where it was told to.
`gnomon compliance` maps that evidence to the controls of nine frameworks —
the **EU AI Act**, the **GDPR**, the **OWASP Top 10 for LLM Applications
(2025)**, **ISO/IEC 42001**, the **NIST AI RMF**, **ISO/IEC 27001**, **SOC 2**,
the **Cyber Resilience Act** (for gnomon itself, as the product) and **DORA** — from a dated catalog shipped with gnomon
(`packages/gnomon-cli/catalog/controls.toml`).

```bash
gnomon compliance                         # all nine
gnomon compliance --framework gdpr --json # gnomon.compliance/1
```

Each control comes out as one of:

| Status | Meaning |
|---|---|
| evidence | every setting of this project it depends on holds |
| partial / gap | some / none do; each one that does not names the setting that would |
| gnomon property | the evidence is gnomon's own, the same for every project, with where it is shown |
| organisational | gnomon has no evidence for it (AI literacy, storage limitation, model poisoning, contracts with providers); listed so nobody assumes it does |

**It is a mapping, not an assessment.** Whether an obligation applies, and
whether it is met, depends on the organisation, its role and its use case;
most of the AI Act's articles listed attach to high-risk systems, which a
coding agent usually is not. gnomon never prints "compliant", and the catalog
is not legal advice: review it with someone qualified before you rely on it.
Exit 0 when every control gnomon can evidence has its evidence, 2 when one is
partial or a gap, 10 when it could not run. The contract is [CONTRACTS.md
§46](docs/CONTRACTS.md). How the security controls answer each threat, with
the evidence and the limits, is in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

### Evidence pack — `gnomon compliance pack`

When an auditor or a customer asks for the evidence, `gnomon compliance pack`
writes all of it into one new directory:
- the surface manifest;
- the compliance map, the security posture and the security test;
- the data-flow register and the process metrics;
- the verification of every audit trail;
- the eval and trial reports on disk.

Each report is there as JSON (the published schemas) and as text, beside a
`pack.json` that names every file with its sha256.

```bash
gnomon compliance pack --out evidence-2026-11 --with-trails   # --with-trails copies the trails too
gnomon compliance pack --verify evidence-2026-11              # exit 2 names a changed or missing file
```

A pack that verifies is unchanged since it was written. To show *when* it was
written, record `pack.json`'s sha256 (printed) somewhere its writer cannot
rewrite, for example by anchoring it. The pack only bundles what the reports
say. It changes nothing in the project, carries the catalog's disclaimer, and
never says compliant. The contract is [CONTRACTS.md §51](docs/CONTRACTS.md).

### Data flows and residency — `gnomon compliance dataflow`

Before an organisation can let an agent near personal data, it has to know
where the data goes. `gnomon compliance dataflow` lists every route:
- each model endpoint a role can reach, as primary, fallback or escalation,
  with its host, locality, declared region, the name of its key variable
  (never the value) and what is sent;
- the MCP servers the surface can start, and the roles that can fetch from
  the network;
- a `[shadow]` endpoint, and where sealed trail heads are anchored;
- where the records are kept;
- the newer-version check gnomon itself makes;
- every **other harness** governed here by `gnomon guard` (Claude Code,
  opencode, Cursor). gnomon decides its tool calls, but its model requests go
  where that harness's own configuration says. The register names it, so the
  flow is not missing from the record, and says that the residency rule
  below cannot see it.

It is a starting point for a record of processing (GDPR Art. 30) or a register
of ICT third parties (DORA).

```bash
gnomon compliance dataflow          # text
gnomon compliance dataflow --json   # gnomon.dataflow/2
```

**Residency is opt-in.** Declare where each remote endpoint's provider
processes requests, and the regions you allow:

```toml
# .gnomon/config.toml
[endpoints.cloud]
url = "https://api.example.com/v1"
region = "eu"

# .gnomon/policy.toml
[compliance]
allowed_regions = ["eu"]
```

With the rule declared, gnomon enforces it:
- a role whose endpoint is outside it refuses to run, with the reason;
- a fallback or escalation outside it is dropped, and the role runs without it;
- a `[shadow]` off this machine is switched off;
- `GNOMON_MODEL_URL` pointing off this machine is refused.

This machine (a loopback URL) is always admitted. A region is never
inferred from a URL, because a hostname does not say where a request is
processed. A private-network or remote endpoint that declares no region is
refused. Without the rule, nothing changes: `region` is a declaration the
register reports. Whether a declared region is accurate is for the
organisation to check, against its provider contract. The rule covers model
endpoints and the shadow, not MCP servers or `webfetch` (`[sandbox] network`
and governance decide those); the register lists those too. Exit 0 when every
route is admitted or no rule is declared, 2 when the rule refuses or closed
one, 10 when it could not run. The contract is
[CONTRACTS.md §48](docs/CONTRACTS.md).

### Process metrics — `gnomon audit metrics`

An outcome benchmark says whether a task passed. The trail says how the agent
got there. `gnomon audit metrics` counts it from gnomon's own session trails,
and from the guard's trails for other harnesses, with no model and nothing
judged:
- turns and stop reasons;
- model calls, tokens and time, per model;
- tool calls by tool and outcome, with refusal and apparatus-failure rates;
- approvals, verify runs, completion and finish gates;
- escalations, degradations, stall signals and tamper events;
- for each session that wrote code, **whether a check passed after the last
  write**, one failed, or none ran;
- for **other harnesses** governed through `gnomon guard` (Claude Code,
  opencode, Cursor): sessions and calls per host, what the guard answered,
  which rules fired, and how many calls a lowered `[governance]` level let
  through that their rule would refuse. Their model calls and tokens are not
  in the guard's trail, so they are not counted.

```bash
gnomon audit metrics                 # the newest 50 session trails
gnomon audit metrics --last 10 --json
gnomon audit metrics --session task-2026-11-17T21-27-00-000Z-123
```

Only a trail whose hash chain verifies is counted. A trail edited afterwards
is listed, left out of the totals, and sets exit 2. The trails of `check`,
`skill trial` and `eval` are gnomon's own commands, not sessions, so they are
skipped. Exit 0 every trail read verified, 2 one did not, 10 could
not run. The contract is [CONTRACTS.md §49](docs/CONTRACTS.md).

### Trajectory scan — `gnomon audit scan`

A guard judges one call at a time, so an attack spread over steps that are each
ordinary passes it. `gnomon audit scan <trail|dir>` reads trails offline and
looks for the sequences: a credential read followed later by network, a write
outside the project or an encoding step; a file written, made executable, then
run; repeated refusals with variations; slow cross-tool cumulative refusals
across a session; credential locations probed across
tools; an instruction-like marker in tool output followed by a risky action; a
`cd` out of the root, a symlink out then a write through it, a refusal retried
through another tool. It reads gnomon trails and the guard feed of Claude Code,
opencode, Cursor and the rest; a metadata-only trail is enough for every rule but
the marker one (which needs `record = "full"`, and is reported as not run, never
as clean). Deterministic, model-free and advisory: a finding names steps to
read, never blocks, and carries the trail and seq of its evidence.

```bash
gnomon audit scan                       # this project's .gnomon-audit/
gnomon audit scan path/to/trails --json # a directory of trails, or one file
gnomon audit scan . --min-severity medium
```

Exit 0 no finding, 2 a finding, 10 could not run. The rules, severities and
limits are [CONTRACTS.md §60](docs/CONTRACTS.md).

### Evaluation on your own tasks — `gnomon eval`

A public benchmark says how a model does on someone else's tasks. `gnomon
eval` says how this surface does on yours, and whether a change would do
better, measured the way a [skill trial](#skills) is: on the tasks in
`.gnomon/trials/<name>.toml`, each judged by its own `check` command, never by
the model's prose.

```bash
gnomon eval                                # this surface's pass rate, with a Wilson interval
gnomon eval --against profile:local_first  # would this profile do better?
gnomon eval --against surface:main         # would main's .gnomon/ (with HEAD's code) do better?
gnomon eval --against command:claude --yes-spend        # gnomon against Claude Code, same tasks
gnomon eval --base command:claude --against command:opencode --yes-spend   # two other harnesses
```

With `--against`, each task × attempt runs once per arm, base then
candidate, interleaved, each cell a `gnomon task` in a fresh private clone
that holds no trial spec, whichever harness runs in it.
The two arms differ in one thing, checked before anything runs: a profile arm
has the same surface hash under another profile; a surface arm has HEAD's
code with `.gnomon/` from the ref, and the report lists the paths that differ.
Pass rate uses exact McNemar on the pairs, and tokens, requests and wall time
use a sign test. The thresholds are the spec's, declared before the run. A
cell whose endpoint failed is an apparatus failure, reported and never scored.
A billed endpoint needs `[budget] max_requests` or `--yes-spend`.

**Other harnesses as arms.** Declare another harness's CLI in the spec and
name it with `command:<name>`. It runs on each task in the same fresh clone
as gnomon's cells, judged by the same check and the same statistics:

```toml
# .gnomon/trials/default.toml
[harness.claude]
command = ["claude", "-p", "{prompt}", "--permission-mode", "acceptEdits"]

[harness.opencode]
command = ["opencode", "run", "--auto", "{prompt}"]   # --auto: approve its own writes, nobody is there to
local = true    # only if its model is on this machine: then no --yes-spend
```

`command` is an argv array, never a shell line; `{prompt}` is replaced by the
task's prompt, or the prompt goes on stdin. The harness uses its own login
and configuration, and if its `gnomon guard` hook is committed in the
repository, the same rules govern it in each clone. It runs non-interactively,
so give it the flag that lets it act unattended (opencode's `--auto`, Claude
Code's `--permission-mode`), or it may answer without doing the work. A
harness that changes your project checkout instead of its clone is caught:
the cell is an apparatus failure naming the paths, never scored. gnomon does not meter
another harness's requests or tokens: the report shows them as null, not
zero, and the verdict rests on pass. Because nothing caps that spend, a
harness not declared `local = true` needs `--yes-spend`. `--base
command:<name>` puts a harness in gnomon's place: alone it measures that
harness, and with `--against command:<other>` it compares two.

Alone, the report is a measurement; `[thresholds] min_pass_rate` in the spec
turns it into a gate. Each run writes `.gnomon-trials/_eval/<utc>/` and an
`eval_run` audit record. An eval changes nothing: switching the profile,
merging the surface or changing harness is a person's decision. Exit 0 meets the spec, 2 does
not, 10 no answer. The contract is [CONTRACTS.md §47](docs/CONTRACTS.md).

---

## Context and Memory

**Short-term** is the window (`[context]`). **Auto-compression** folds evicted
turns into a running record:

```
[context] compacting 2 turn(s) via smol…
[context] folded 2 turn(s), reclaimed ~425 tok
```

Each fold summarises only the **new** turns and appends. Re-folding the whole
record every time would compound loss — each pass compressing what the last
already compressed, the way a repeatedly re-encoded image degrades. The record
is re-folded whole only when it outgrows `retain_after`.

A deliberate trade-off: `discard` and `truncate` are bit-reproducible because
they only drop text. `summary` is not — it asks a model what mattered. The
surface still determines *that* summarisation happens and *which role* does it,
but two runs can summarise differently.

`summary` is nonetheless the default, since 2026-09-04. This paragraph ended
"that is why `discard` is the default" for two days after that stopped being
true. The measurement is what changed it: `discard` scored **0/9** on context
retention against `summary`'s **9/9**
([context-2026-08-31](benchmarks/results/context-2026-08-31/)) — a session under
`discard` forgets an evicted turn outright and then answers as though it never
knew it. Bit-reproducibility is worth less than remembering. An existing surface
keeps whatever it declares; `gnomon migrate` offers the change and names the
evidence.

It is lossy in proportion to how hard you squeeze. Folding a session into a
340-token window with a 7B summariser preserved the decisions ("avoid
async-std, use tokio") and lost a detail (the project's name). At a realistic
`max_context_tokens` you are far from that regime, but the direction of the
failure is worth knowing: **decisions survive, specifics erode.**

**Long-term** is [skills](#skills), which persist in the surface across
sessions.

### Long turns

A turn is not capped at one leg. On reaching `max_steps` the harness compacts
the turn's own working context and carries on:

```
[tools] 26/160 calls — continuing (leg 2)
✓ turn 1 · plan · result · 1m49s · 32 tool call(s)
```

This matters for unattended runs. `max_steps` used to end the turn, which is
survivable when someone is watching and can re-prompt, and not otherwise.

Three things bound it:

- **`max_steps_total`** — the actual ceiling.
- **Working-context compaction.** A turn that reads forty files accumulates
  forty tool results, and on a long run that is what overflows first.
  Instructions and the original request are never what gives way; the oldest
  tool traffic is, and what was dropped is stated rather than vanishing. Each
  trim is recorded on the request after it (`counters.model_calls`: why,
  messages dropped, estimate before and after), beside what every request
  carried and what the provider counted for it
  ([CONTRACTS.md, per-call mediator record](docs/CONTRACTS.md)).
- **Stall detection.** The same tool call repeating three times over is a
  circle, not progress, and on autopilot it would burn the whole budget.
  The turn stops and says so.

Reaching any of them spends one final tool-free call asking the model to answer
from what it gathered and state what it could not reach — the budget is on tool
calls, and a wrap-up costs none.

---

## Sessions

Conversations are saved after every turn, so closing the terminal does not lose
the work.

Nothing to ask for — every turn is written as it happens.

```bash
gnomon sessions                    # newest last
gnomon prompt --continue           # resume the most recent
gnomon prompt --resume <id>        # a specific one
```

From inside the loop:

```
/session          pick one with the arrow keys
/session <id>     name one directly, for scripts
/new              start a fresh one — the current stays on disk, resumable
```

`/session` opens a picker. Sessions are shown the way you remember them — when
they were and what they were about — not by the identifier the file happens to
carry:

```
  Choose a session   ↑↓ move · Enter open · Esc cancel

  › 25 Aug 10:57    7 turns  implement  Audit this project and its structure
    24 Aug 20:16    5 turns  implement  Investigate the flaky test
    24 Aug 20:10    4 turns  plan       Draft the release notes
```

On a non-TTY it prints the list instead, so scripts keep working.

`/new` rotates rather than erases, so the conversation you just left is still
there. (`/reset` is the same thing: clearing history while keeping the session
id used to overwrite the record of everything before it.)

```toml
[session]
persist = true              # on by default
dir = ".gnomon-sessions"    # outside .gnomon/ — a log inside a hashed surface
keep = 20                   # would change the hash every turn
```

**What resuming restores, and what it does not.** It replays the conversation.
It does **not** replay the rules that produced it — behaviour always comes from
the current surface. A snapshot records the hash it ran under, so if the
surface moved, gnomon says so:

```
Resumed 2026-08-24T19-39-48-151Z — 1 turn(s)
  the surface changed since this session ran: bbe6ff24ee76 → cbf81db14bd9
  the replayed history was produced under the older one.
```

---

## Governance and Audit

On in every surface `gnomon init` writes (since 2026-10; `init --no-verify`
keeps the old scaffold for benchmark comparability, and the code default when
the block is absent is still off). Every turn, tool call and approval
decision is appended to a hash-chained JSONL trail — decisions and outcomes,
not prompt text, under the scaffolded `record = "metadata"`. `gnomon migrate`
switches it on for a surface scaffolded earlier.

```toml
[audit]
enabled = true
dir = ".gnomon-audit"      # outside .gnomon/, same reason as sessions
record = "metadata"        # metadata | full
redact = ['(api[_-]?key|token|secret|password)\s*[:=]\s*\S+']
chain = true
```

| Need | How |
|---|---|
| Append-only record | JSONL: one record per turn / model request / tool call / approval |
| Tamper evidence | Each record carries `sha256` of itself and the previous; `gnomon audit verify` names the first broken sequence |
| Attribution to a configuration | Every record carries the `surface_hash` that determined the behaviour |
| Human-oversight evidence | Approval decisions record who decided. A non-interactive run writes `by: "flag:--yes"` or `"default:no-operator"` — never implying oversight that did not happen |
| Data minimisation | `record = "metadata"` writes decisions and outcomes but **no prompt or response text** |
| What was done | A shell call's `tool_call` record keeps the **whole command** in `target`, after `redact`, under either `record` setting: the command is the action, not prompt or response text. A file tool's `target` is its path |
| Redaction | Patterns scrubbed from any recorded text, and from every recorded command |
| Not writable by the agent | `write`, `edit` and a shell command's named outputs (hard links, `ln`, git checkout/apply, archive members and more) are refused with rule `record` inside the trail directory (and `.gnomon-trials/`, `.gnomon-sessions/`) for every role, whatever `write_allow` says, as are a recursive removal of a directory above them and a `git clean -x` or `git stash --all` that would remove them. This is a pattern check, not containment. A path built at run time, a script file's writes and MCP calls are not seen by it. Only containment covers those: `exec = "docker"` today (docs/THREAT-MODEL-EXEC.md); a kernel sandbox (`exec os`) is proposed in #74/#156 and **not merged** — `[audit.attest]` and `[audit.anchor]` make a forged trail detectable |
| A run killed mid-turn | `<session>.record.json` beside the trail is the turn's record as it stands, rewritten after every model reply and tool call (`record_state: "partial"`, `stop_reason: "in_progress"`): what a SIGKILL leaves. SIGINT, SIGTERM or SIGHUP flush it `final` as `stop_reason: "killed"`, append the `turn` record and `session_end`, print it under `gnomon task --json`, then let the signal end the process as before. Before this a run killed at a time cap left no record of its turn (docs/CONTRACTS.md §28) |
| Changes it did not make | The record guard snapshots the record directories (stat including ctime, plus a hash of the newest files) around every tool call that can write. Any change gnomon's own writer did not make stops the turn as `tamper`, writes a `record_tamper` record, and blocks `gnomon skill accept` until a person runs `gnomon audit resolve`, which needs a terminal or a person-present signer (`[audit.attest] person_present = true`). A checkpoint sealed at each session's end covers the gap between sessions. A new gnomon trail from another process only earns a `record_notice`. This guards against a careless agent and makes tampering visible; against a hostile one, a person-present signer is the guarantee (the proposed kernel sandbox, `exec os` #74/#156, is not merged; docs/CONTRACTS.md §14) |

```bash
gnomon audit show      # trails
gnomon audit verify    # exit 1 if any chain, or an anchor the surface declares, is broken
gnomon audit anchor    # deliver queued heads to the [audit.anchor] witness now
```

**This is an evidence layer, not a compliance claim.** Whether a deployment
satisfies any particular regulation depends on the deployment.

One thing that is load-bearing: **a redaction pattern that will not compile
fails *open*** — the text it was meant to scrub gets written. gnomon validates
patterns at startup and warns loudly, harder when `record = "full"`. JavaScript
regular expressions reject inline `(?i)`; matching is already case-insensitive.

### `[audit.attest]` — an anchor outside the file

Hash chaining proves a trail is *internally consistent*. It cannot prove it is
the trail that was written, because everything needed to rebuild it is inside
the file: edit a record, recompute every hash after it, and `gnomon audit
verify` says `intact`. That was attack 9 of 9 in
[auditability-2026-08-31](benchmarks/results/auditability-2026-08-31/) — the one
that was not caught, and could not be.

`[audit.attest]` puts the anchor outside. It signs the chain head periodically —
and **gnomon never holds the key**. The surface declares a *command*: gnomon
writes a digest to its stdin and reads a signature from its stdout, so the
private key lives wherever the operator put it (an agent, a smartcard, another
machine). If gnomon held a key, the re-chain attack would gain exactly one step
— rewrite, then re-sign — and nothing would improve.

```toml
[audit]
enabled = true
chain = true                       # required; attest with chain off is refused and reported

[audit.attest]
sign = "./sign-head.sh"            # digest on stdin → signature on stdout. Declaring it is what turns signing on.
verify = "./verify-head.sh"        # optional external checker; exit 0 = valid. For keys node:crypto cannot check.
public_key = ".gnomon/keys/audit.pub"  # PEM inline or a path; under require_trial it must be in the surface (inline, or under .gnomon/)
key_id = "ops-2026"                # opaque label, recorded in each head and passed to the signer
algorithm = "ed25519"              # default
signature_encoding = "base64"      # base64 (default) | hex
every = 0                          # sign a head every N records; 0 = only when the trail is sealed
timeout_sec = 10                   # default; the signer is killed after this
dir = ".gnomon-audit/heads"        # default: a heads/ subdirectory beside the trail
```

**What a signer proves depends on who can make it sign.** Against an agent
with a shell on this machine, the guarantee comes **only** from the last two
rows. With a key file, the agent can run the signer too. A script that runs a
trial with a stubbed runner and lets that signer sign gets an accepted skill.
Restricting `recordTrial` to reports that `runTrial` produced does not change
this.

| Signer | Proves | Stops an agent with a shell? |
|---|---|---|
| A key file, or an ssh-agent without confirmation | The trail was not edited afterwards by someone without the key | **No.** Any process of yours, the agent's shell included, can sign, and that includes signing a stubbed trial |
| ssh-agent with `ssh-add -c`, a FIDO or hardware key that needs a touch, a passphrase prompt | A person confirmed each signature, at the end of the trial they ran | Yes, as long as the person checks what they are confirming |
| Any signer, with the agent in the kernel sandbox (`exec os`, proposed in #74/#156, **not merged**: master accepts only `exec = "off"` or `"docker"`) | The agent could not reach the key | Yes, once it ships. Not available today |

`[skills] require_trial` is **off by default**, and opt-in. When it is on,
gnomon checks evidence against a `public_key` it verifies itself: inline, or a
file under `.gnomon/`. Swapping that key moves the surface hash, so the
surface needs trust again. A `verify` command alone is refused, because
`make`, `npm run` or `python -m` can run files the hash does not cover.

Signer output over **8 KiB** is refused — enough for an Ed25519 signature (88
base64 chars), an RSA-4096 one (684) or an armoured PGP block, and bounded so a
misbehaving signer cannot write its stdout into the heads file forever.

**Four limits it publishes about itself.** They are in the module header of
`attest.ts` and repeated here because a reader of this file should not have to
find them in the source:

1. **An attacker who also controls the signer still wins.** They re-chain the
   trail and ask the signer for a fresh head over the rewrite. This does not
   make forgery impossible; it moves the boundary from *write access to a
   directory* to *possession of a key the harness never holds*. That is the
   whole claim, and it is not more than that.
2. **Deleting the heads is a downgrade, not a break** — and *selective* deletion
   is worse than deleting the file. Remove the file and verification reports
   `unsigned` plus `declared`, so a reader sees the surface says this trail
   should have been signed. Remove individual head *lines* and the verdict comes
   back clean: measured on a live unsealed trail with `every = 2`, truncating
   four records to two and deleting the one later head reported `status: signed,
   verified: 1, problems: 0, unattested: 0` — two records gone and nothing said.
   Heads default to a subdirectory *beside* the trail, so whoever can write the
   trail can usually write the heads. **This is published rather than fixed: no
   arrangement of files on one machine closes it.** The one mitigation is to
   keep a head copy where the writer cannot reach it; `verifyAttestation` takes
   a `headsPath` so an off-box copy can be checked directly, and a single
   off-box head catches every case here because a head binds the record count it
   signed.
3. **Records written after the last head are `unattested`**, and reported as a
   count rather than folded into a pass. Signing every record would be an
   external process call per record; signing heads periodically is what makes
   this cheap enough to leave on.
4. **NOT VERIFIED: no hardware token, KMS, remote signing service or
   timestamping authority has been exercised.** What was tested is a local
   Ed25519 key held by a script gnomon invokes, plus an external verify command.
   Whether a particular smartcard agent works through this interface is
   unmeasured.

**`gnomon audit verify` checks the anchor as well as the chain.** It passes
the surface's `[audit.attest]` to `verifyTrail`, and under each trail's chain
line it prints an `anchor:` line. `SIGNED` gives the heads verified and the
last sequence number they cover, plus a count of any later records that are
not yet anchored. `BROKEN`, `UNVERIFIABLE` and `NOT SIGNED` on a surface that
declares a signer each exit 1. A surface that declares no signer gets `NOT
SIGNED` with a note that the chain alone does not prove the file is the one
written, and the exit code is decided by the chain. Limit 2 still applies:
heads deleted line by line from the same directory do not show. `replay` has
no command yet. It is library-only and exercised by the suite (42 tests in
`replay.test.ts`), but no terminal command reaches it.

### `[audit.anchor]` — a copy of each sealed head off the machine

A signer proves who signed. It does not keep a copy: the heads sit beside the
trail, so whoever can write the trail can usually delete or re-sign them
(limits 1 and 2 above). `[audit.anchor]` sends every **sealed** head to a
**witness** that whoever writes the trail cannot rewrite. Each session's trail,
its checkpoint, and every `check`, `guard`, skill-decision and tamper trail is
anchored at its `session_end`.

```toml
[audit.anchor]
backend = "git"                       # git | rfc3161 | cmd
remote = "ssh://witness.example/anchors.git"
# ref = "refs/heads/gnomon-anchors"   # default; protect this branch on the witness
```

| Backend | Witness | Against an attacker who knows the format |
|---|---|---|
| `git` | a commit per delivery on a ref pushed fast-forward only, never forced, to `remote` | **Holds**, when the witness refuses forced pushes and deletions (`receive.denyNonFastForwards` + `receive.denyDeletes`, or branch protection). git applies both to `refs/heads/*` only, which is why the default ref is a branch |
| `rfc3161` | a signed time-stamp token from `url`, checked offline against `tsa_cert` | Proves **when**; the token is kept locally, and deleting it and re-stamping the forgery is not caught |
| `cmd` | `command` (digest on stdin, receipt on stdout) and an optional `verify` | As strong as the witness the verifier asks |

**The turn pays nothing.** Sealing queues one file (about 0.03 ms). After the
checkpoint at session end, the CLI starts a detached `gnomon audit anchor
--background` (about 5 ms) and exits. When the witness cannot be reached, the
heads stay queued. The next session prints `[anchor] … not yet anchored …` and
records a `degradation` (`audit_anchor_queued`). `gnomon audit anchor`
delivers the queue now.

`gnomon audit verify` reads the witness back and prints an `external anchor:`
line under each trail. Like the session, it contacts the witness only for a
surface you trust, or with `--trust`. `RE-CHAINED` names the anchored and current hash, the
seq range the change is in, and the time after which it was made. A trail
the witness names that is no longer on disk is reported, and so is a
rolled-back checkpoint. Both used to be documented as undetectable.
Measured in [auditability-2026-11-03](benchmarks/results/auditability-2026-11-03/):
**9/9 with a git witness**, against an attacker who also wipes the local anchor
state, tries a forced push, and anchors the forgery. Off, it is **8/9**,
unchanged. `--offline` reads this machine's copy of the witness and exits on
what it can check there: an anchor it cannot check (no local copy yet on a
fresh checkout, or a surface not trusted here) is printed, not failed, so a
loop guard on it alarms on tamper rather than on setup. Contract, statuses and limits: [docs/CONTRACTS.md §21](docs/CONTRACTS.md).

## Governing other harnesses

The full guide, with the support matrix, liveness, the audit feed and the
known bypasses: [docs/GOVERNING-OTHER-HARNESSES.md](docs/GOVERNING-OTHER-HARNESSES.md).

Every rule above is enforced inside gnomon's own tool loop, so work done by
Claude Code, opencode or a factory's container never meets it. `gnomon check`
asks the same rules after the fact, of a change any harness made, from the
repository alone — and [`gnomon guard`](#before-the-call-gnomon-guard) asks
them before each tool call, from inside the other harness's own hook:

```bash
# CI: judge the branch against the rules as they stood on main
gnomon check --base origin/main --head HEAD --role implement

# after an agent finished, on its uncommitted work and its shell commands
gnomon check --base "$SESSION_START_REV" --agent frontend-developer \
  --transcript ~/.claude/projects/<project>/<session>.jsonl --format claude-code --json
```

| # | Check | Fails when |
|---|---|---|
| 1 | `write_allow` | a changed path is outside the role's `write_allow` |
| 2 | `surface` | the change edits `.gnomon/` — an agent may not edit its own rules |
| 3 | `verify` | the `[verify]` command fails on head |
| 4 | `must_fail_first` | a new or changed test still passes with every other file put back to base — it pins nothing (only when `test_must_fail_first = true` and the change touched a test) |
| 5 | `bash_allow` | a shell command in the agent's transcript (`--transcript <file> --format claude-code\|opencode\|goose\|qwen-code\|mini-swe-agent\|antigravity\|hermes\|gnomon`) breaks the role's `bash_allow` / `bash_deny`. A command the harness itself refused is listed, not failed |
| 6 | `audit` | the verdict could not be appended to the hash-chained trail |

**Which transcript**, per harness (the versions each reader was checked
against, and how each marks a call it refused, are in the header of
`packages/gnomon-core/src/transcripts.ts`):

- `claude-code`: `~/.claude/projects/<project>/<session>.jsonl`; its subagents are read too.
- `opencode`: `opencode export <session>`, or the stdout of `opencode run --format json`.
- `goose`: the stdout of `goose run --output-format stream-json` (or `json`), or
  `goose session export --format json`.
- `qwen-code`: `~/.qwen/projects/<cwd>/chats/<session>.jsonl`, or the stdout of
  `qwen -o stream-json`.
- `mini-swe-agent`: the trajectory `mini -o <file>` writes.
- `antigravity`: a JSONL of Antigravity's hook payloads (`{toolCall: {name, args}, stepIdx, ...}`),
  written by a logging hook; its own `transcript.jsonl` has no documented shape and is refused.
- `hermes`: `hermes sessions export <file>`, or the `sessions/<id>.jsonl` rescue file.
- `gnomon`: gnomon's own audit trail, `.gnomon-audit/<session>.jsonl`. It must be
  hash-chained and sealed: a trail whose chain does not verify, or that does not end
  with `session_end`, is refused and check 5 makes the verdict 10, because an edited
  or truncated record is not evidence of what ran. Trails written before 0.3.2 hold
  each command's first 70 characters only; those are judged on that prefix and the
  finding says `truncated`.

Check 5 judges a command by its spelling, exactly as the loop's own `bash_deny`
does, not by what it did. A broad recursive-`rm` pattern therefore flags
`rm -rf /tmp/scratch` as surely as `rm -rf var/`; narrow the pattern, not the check.

The rules come from **`--base`, never from head**: a change that widens its own
`write_allow` is reported by check 2 and still judged by the old list. The diff
is taken from `merge-base(base, head)`. Exit codes are the `task --json`
contract — **0** every check held, **2** a check failed, **10** no verdict (git
failed, no `[verify]`, no role, nothing changed). A check that does not apply
says `skipped` with the reason, and is never counted as a pass.

**Role.** `--role` wins. Otherwise `--agent <name>` (or the agent named in the
transcript) is looked up in the base surface's `.gnomon/policy.toml`:

```toml
[check.roles]
frontend-developer = "implement"
```

Neither gives a role → exit 10. A role is never guessed.

**Where the verdict goes.** Into gnomon's own trail, `.gnomon-audit/check-*.jsonl`
(or wherever `[audit] dir` points), as a sealed three-record chain that `gnomon
audit verify` reads like any other — **even when `[audit] enabled = false`**.
That flag decides what the loop records about sessions; a check verdict holds no
model text and exists to be cited. `--json` carries the record's `hash`, so a
caller with its own audit chain stores it and gnomon's record names the
caller's base, head and agent back.

**In every Claude Code session.** `gnomon check --install-hook claude-code`
prints this, for `.claude/settings.json` (or `~/.claude/settings.json`; a repo
with no `.gnomon/` is skipped). It writes nothing itself:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "gnomon check --hook session-start" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "gnomon check --hook stop --agent claude-code", "timeout": 900 }] }]
  }
}
```

SessionStart reads the hook's JSON (`session_id`, `cwd`) and records `HEAD`
— plus a `git stash create` snapshot when the tree is dirty, and the untracked
files already there — under `.git/gnomon-check/`, so the operator's own
uncommitted work is not charged to the agent. Stop runs the equivalent of
`gnomon check --base <session-start rev> --transcript "$transcript_path"
--format claude-code` with the rest of the hook input. A failure exits 2, which
blocks the stop and hands Claude the findings — once; on the second stop in a
row (`stop_hook_active`) it reports and lets go. A turn that changed nothing is
silent. Map the agent to a role with `claude-code = "implement"` under
`[check.roles]`, or put `--role <role>` in the command.

`--head` defaults to the working tree, and must-fail-first then rewrites source
files in place for one re-run. Their bytes are journaled inside `.git/` first:
a signal restores them, and the next `check` does if the process was killed
outright. A named `--head` that is not what is checked out is judged in a
temporary `git worktree`, which has no installed dependencies — a `[verify]`
that needs them reports *could not run*, not a pass.

### Before the call: `gnomon guard`

`check` answers after the fact. `gnomon guard` answers at run time, one tool
call at a time, from inside the other harness's own hook — before a shell
command runs, a file is written or edited, a file is read or a URL fetched:

```bash
gnomon guard --role implement --tool bash --input '{"command":"git push --force origin main"}'
# {"schema":"gnomon.guard/1","decision":"deny","rule":"bash_deny","reason":"Refused: …",
#  "tool":"bash","role":"implement","base":"bc8f27a…","surface_hash":"01ba64…", …}   exit 2
```

The answer is **allow** (exit 0), **deny** (2) or **ask** (3), with the rule
and the reason; **10** means no decision could be made, and the document then
says `ask` — never a silent allow. The full contract is
[CONTRACTS.md §10](docs/CONTRACTS.md).

**The same code decides as in gnomon's own loop.** There is no second policy:
`toolCallPolicy` (`tools.ts`) calls the prechecks `bash`, `write`, `edit`,
`read` and `webfetch` themselves run before they do anything — the role's tool
list, `bash_deny` / `bash_allow`, sudo, the sandbox, `.gnomon/`, `write_allow`,
`[sandbox] network`, private addresses — then the `[approval]` gate, which is
where `ask` comes from. The cases in `conformance/guard_cases.json` are put to
both the guard and the real turn loop in the test suite, which fails if they
decide differently.

**The rules are committed ones**, as in `check`: the HEAD the session started
at (recorded by the Claude Code SessionStart hook, read by the opencode plugin
when opencode loads it and handed over with the session's first call — a
subagent's session takes its parent's — or recorded by the guard at a
session's first call), else HEAD — never the working tree. An agent cannot
loosen the policy it is held to by editing `.gnomon/`, by committing an edit
mid-session, or by committing `.gnomon/` away: a `git rm` of it, or a commit
that would record a change to it, is denied (rule `surface`).

**The layer defends its own attachment.** The hook configuration that puts
`gnomon guard` in front of a harness is protected surface, rule `host_hooks`:
a write, edit, removal or overwrite of `.claude/settings.json`,
`settings.local.json` or `.claude/hooks/`, `.opencode/plugins/`,
`opencode.json`, `.cursor/hooks.json`, their user-level copies (`~/.claude`,
`~/.config/opencode`, `~/.cursor`) and gnomon's own per-repository state is
**denied** under every gate, in the guard and in gnomon's own loop alike. The
GBS-LAYER pilot (2026-11-06) removed the hook and switched hooks off in the
user settings when these were only asked. `gnomon guard status` reports a hook
that is missing, changed (from HEAD, or from what `install --write` wrote) or
switched off (`disableAllHooks`): exit 0 none, 2 a finding; `outdated` (an
older gnomon's unchanged hook) is a warning. It also lists the host sessions
the guard has decided for, and Claude Code sessions that never reached it;
`gnomon check --scorecard` summarises a foreign run (decisions, coverage,
liveness, hash chains, checks) as markdown or JSON. In CI, run it in the job
where the agent ran and add `--require-guard`. The role is `--role`, else `--agent <name>` through
`[check.roles]`, as for `check`. With `[audit] enabled = true` every decision
is appended to `.gnomon-audit/guard-<session>.jsonl`, one sealed hash chain per
session that `gnomon audit verify` reads.

**Adapters.** `gnomon guard install <harness>` prints what to install, and
`--write` adds it to this project's own config (never a user-wide one). Each
hook names a checked absolute path to gnomon, so commit the hook files only if
every machine has gnomon at the same path (`--bin`); otherwise install with
`--write --local` on each machine, which keeps the hook out of git. Each hook
passes `--agent claude-code` (`opencode`, `cursor`); map it to a role under
`[check.roles]` in `.gnomon/policy.toml` and commit that. Without an entry the
guard has no role and answers every call "ask", so `install` warns with the
line to add and `gnomon guard status` lists the hook as a warning:

| Harness | What is installed | deny | ask | allow |
|---|---|---|---|---|
| Claude Code | a `PreToolUse` hook on Bash, Write, Edit, MultiEdit, NotebookEdit, Read, Grep, Glob, WebFetch, WebSearch, Agent/Task and every MCP tool (`mcp__.*`), naming an absolute, checked gnomon path, added beside the `check` SessionStart and Stop hooks (`.claude/settings.json`) | `permissionDecision: "deny"` — Claude reads the reason | `"ask"` — Claude Code prompts. Under `permission_mode: "bypassPermissions"` (`--dangerously-skip-permissions`) nobody is asked, and Claude Code 2.1.319 was seen to run an ask, so it is answered `"deny"` | nothing printed: Claude Code's own permission flow decides |
| opencode 2.2 | a plugin, `.opencode/plugins/gnomon-guard.js`, on `tool.hook("execute.before")` for shell, write, edit, patch, read, grep, glob, webfetch, execute | the call fails with gnomon's reason, which the model reads | opencode's own permission prompt (`permission.hook("evaluate")`). A non-interactive `opencode run` rejects it; `--auto` approves it, as it does every ask | nothing |
| Cursor | `.cursor/hooks.json`: `beforeShellExecution`, `beforeReadFile`, `beforeMCPExecution` and `preToolUse` (Write, Delete, Grep, Fetch, Task: file writes are decided before they happen), all `failClosed`, plus `sessionStart` for the dashboard inbox | `permission: "deny"` with `user_message` / `agent_message` | `permission: "ask"` (a read that would be asked is denied: `beforeReadFile` cannot ask; at `preToolUse` Cursor does not enforce ask, so only the approval gate's is passed on, others are denied) | `{}` |
| anything else with a pre-tool hook | `gnomon guard` with the call on stdin: `{"tool": "bash", "input": {"command": "…"}, "cwd": "…", "session_id": "…"}` in gnomon's own tool and argument names | exit 2 | exit 3 | exit 0 |

Verified against the installed harnesses: the Claude Code and Cursor configs
against the schemas in Claude Code 2.1.316 and Cursor 3.0.16, and the opencode
plugin end to end in opencode 2.2.5 with a scripted model — a denied
`git push --force` never ran, the model was handed gnomon's reason, and an
`ask` reached opencode's permission prompt. Cursor was not driven end to end
(it has no headless agent to drive); its `ask` on a shell command is passed as
Cursor's own `ask`.

Because the rules are gnomon's, so are their consequences: under the default
`sandbox = "confined"` a read or write outside the repository is denied — a
Claude Code `Read` of a file in your home directory included — exactly as in
gnomon's loop. Grant a path with `[sandbox] extra_roots`, or leave `Read` out
of the hook's matcher.

**Cursor** (<https://cursor.com/docs/agent/hooks>): file writes are decided
before they happen through `preToolUse`, which Cursor added after the first
adapter. Its docs do not show Write's input, so the adapter reads the shape
Cursor 3.0.16's bundled code builds (`{file_path, content}`). No `stop` hook is
installed: Cursor would submit its `followup_message` as a new prompt.
`gnomon skill export` writes your skills as Agent Skills for these harnesses
(see [docs/GOVERNING-OTHER-HARNESSES.md](docs/GOVERNING-OTHER-HARNESSES.md)).

**Not done.** Grep and Glob are
decided as a read of where they search. MCP tools and unknown tools are
recorded with rule `ungoverned`: allowed with no `[governance]`, asked at
prevent/enforce under one. Agent/Task are allowed (their calls are decided one
by one); WebSearch is decided as a network call. See
[docs/GOVERNING-OTHER-HARNESSES.md](docs/GOVERNING-OTHER-HARNESSES.md).

**Latency**, measured on an NVIDIA GB10 (aarch64) under a load average of ~14:
the decision itself takes 3–5 ms (p50; the test suite holds it under 50 ms),
a whole `gnomon guard` process from the published install about 50–60 ms p50,
of which a bare `node -e 0` is 22–28 ms. The rules are materialised once per
`.gnomon/` tree under `.git/gnomon-guard/`, and a warm call spawns no `git`.
A checkout's `./gnomon` runs through tsx and costs several hundred
milliseconds more.

**Governance levels: from audit-only to gates.** By default every rule
refuses (`prevent`). `[governance]` in policy.toml, and
`[roles.<name>.governance]` in roles.toml to tighten one role, set per
family how a verdict is applied: `observe` records it and lets the call run,
`advise` also tells the agent, `prevent` refuses or asks as above, `enforce`
decides as `prevent` for now. Merged 2026-11-07, first released in v0.5.0. Families: `write`, `bash`, `network`,
`secrets`, `rules`, `ci`. A role can only raise its repository's level, and
`rules` (edits to `.gnomon/`, the records, git hooks) never goes below
`prevent`. The same levels apply in gnomon's own loop and in `gnomon guard`,
because both get the decision from one function; the guard's document and
record then carry `verdict` (what the rules said) beside `decision`. In
another harness `advise` is recorded but not yet shown to its agent (that
needs a post-tool hook). Contract: [CONTRACTS.md §36](docs/CONTRACTS.md).

```toml
# .gnomon/policy.toml: roll out the bash rules as warnings before they block
[governance]
level = "prevent"
bash  = "advise"
```

**Protected paths: secrets and CI.** Declaring `[governance]` (which `gnomon
init` does) also turns on two path families, in gnomon's loop and in `gnomon
guard` alike. `secrets` refuses reading, naming in a shell command or
overwriting a credential — `.env` (not `.env.example`), `*.pem`, `*.key`,
`id_rsa`, `.netrc`, `~/.ssh`, `~/.aws`, `~/.config/gcloud`, … — and the
commands that print the environment (`printenv`, a bare `env`,
`/proc/<pid>/environ`); gnomon's own grep skips such files. `ci` refuses
writes to CI definitions (`.github/workflows`, `.gitlab-ci.yml`, `.circleci`,
`Jenkinsfile`, …). `[governance.paths]` replaces either list, and both are
levelled like any family (`ci = "advise"` to warn first). A surface with no
`[governance]` gets neither, exactly as before. Contract:
[CONTRACTS.md §37](docs/CONTRACTS.md).

**Outside the root.** The same declaration bounds the shell the way the write
and edit tools were always bounded: a command that writes or removes a file
outside the repository — `rm -rf ../other-project`, `echo … >> ~/.bashrc`,
`cp x ../sibling/`, `find .. -delete`, `chmod -R 777 ~/x`, a literal path in
`python3 -c` — is refused as `outside_root` (family `write`). Temp space stays
scratch, `[sandbox] extra_roots` grants another directory, and reads are not
affected. It reads the command's text, so a script file that writes elsewhere
is not refused by it (containment is `[sandbox] exec`). Contract:
[CONTRACTS.md §38](docs/CONTRACTS.md).

**What this does and does not pin.** gnomon decides each tool call the other
agent proposes; it does not steer, re-prompt or constrain the agent itself,
and what it cannot see it cannot refuse — a shell command can still do
anything `bash_allow` lets through, exactly as in gnomon's own loop. An agent
whose harness has no pre-tool hook cannot be stopped before a call at all;
`gnomon check` still judges its work after the fact.

---

## In your editor — `gnomon acp`

`gnomon acp` speaks the [Agent Client Protocol](https://agentclientprotocol.com)
(ACP, by Zed Industries) on stdin and stdout, so any editor that drives ACP
agents can run gnomon in its agent panel. The editor starts the process; you
configure it once.

**ACP is only a transport.** A prompt from the editor runs the same turn the
terminal runs — the same function, not a copy (`runSessionTurn` in
`packages/gnomon-core/src/prompt_loop.ts`) — under the same `.gnomon/`, roles,
routing, `[chain]`, tool gate, sandbox, `write_allow`, `[verify]`, session
snapshots and audit records. What changes is only how gnomon asks and tells:

| In the terminal | In the editor |
|---|---|
| `approve>` y · a · s · N | a permission prompt with the same four answers: this call, the rest of this turn, the rest of the session (writes included), refuse |
| `/role <name>` | the mode picker: roles are the session's modes |
| `/<role> <text>` | the same text; roles are offered as slash commands |
| a `suggest` routing proposal | a permission prompt to switch role, once or for the session |
| Esc | the editor's stop button (`session/cancel`) |
| `⚙` tool lines | tool-call cards, with the diff gnomon is asking about |

The audit trail's `session_start` record says `mode: "acp"` and names the
editor; approval records read `by: "human"`, as they do at the terminal.

**Zed** — in `settings.json` (or Agent Settings → External Agents → Add
Custom Agent):

```json
{
  "agent_servers": {
    "gnomon": {
      "type": "custom",
      "command": "gnomon",
      "args": ["acp"],
      "env": {}
    }
  }
}
```

**JetBrains IDEs** (AI Assistant) — AI Chat → ⋯ → Add Custom Agent, which
opens `~/.jetbrains/acp.json`:

```json
{
  "agent_servers": {
    "gnomon": {
      "command": "gnomon",
      "args": ["acp"]
    }
  }
}
```

If the editor cannot find `gnomon` on its PATH, give the full path
(`which gnomon`). `--role plan` starts sessions in another role;
`--profile <name>` applies a routing profile, as it does for `prompt`.

Three things are deliberate, and each is the terminal's behaviour kept:

- **The project needs a `.gnomon/` first.** Run `gnomon launch` (or `init`)
  there once. The editor gets a clear error rather than a surface written for
  it — writing a surface is a human act.
- **Files are read and written on disk, by gnomon's own tools,** not through the
  editor's buffers. ACP makes the editor's `fs/*` methods optional; routing
  `write` through them would bypass the sandbox check, `write_allow` and the
  surface-drift detection, all of which act on the file on disk. Editors
  reload changed files.
- **MCP servers the editor offers are not connected.** Tools come from
  `.gnomon/` so the surface hash covers them; gnomon says so in the session.
  Declare a server under `[mcp_servers]` in `.gnomon/tools.toml` instead.

Slash commands other than a role prefix are terminal-only.

---

## The command center — `gnomon dashboard`

```bash
gnomon dashboard              # alias: gnomon ui
gnomon dashboard --no-open --port 4890 --dir ~/code/myproject
```

A page in your browser over what gnomon already records, for people who would
rather not read JSONL in a terminal, with gnomon's own commands as buttons.
Six screens, ported from the approved design (#105, Part II):

- **Projects** — each project's surface hash, trust state, sessions, turns by
  bucket, tokens local against cloud, policy refusals and check verdicts. The
  list is this project plus the roots in this machine's trust store; nothing
  else is tracked to build it.
- **Ask the records** (press `c`, on any project screen) — a read-only chat
  drawer over the project's own records. It asks a local model, cites the panel
  each claim came from, and can run nothing; a cloud endpoint only when ticked
  for one question, after showing exactly what would leave.
- **Setup** — `gnomon setup`, one step per screen: scan (`gnomon doctor
  --json`), the recommended local model, a download you confirm with its size,
  a speed check, an optional cloud model whose key goes to `gnomon key set` on
  stdin, the mode, and the change to `.gnomon/` as a diff, written only when
  you press **Accept** (`setup --yes --expect-proposal <digest>`, so setup
  itself refuses a change that moved since you read it). Below it, what the
  surface routes each role to today, and **Test** per endpoint
  (`gnomon endpoint test`). The seventh and last step, **Start**, shows the
  command to begin in the targeted project, `cd <project> && gnomon launch`
  (on Windows, `gnomon launch --dir "<project>"`), with a Copy button; the
  dashboard never runs it.
- **Session** — one audit trail as a flight recorder: a lane per role (local
  or cloud), blocks of tool calls, a marker for every refusal and approval,
  and how the session ended. Metadata only: recorded prompt and output text
  is never served.
- **Governance** — each published rule (CONTRACTS §10) with what it refused
  and where the surface declares it; **Run check** (`gnomon check --base REV
  --json`, with the verdict and each check's findings) and the verdicts
  recorded so far; trust, with **Grant** and **Revoke** after a confirmation
  that lists exactly what is trusted; and the audit chain, which **Verify
  chain** checks with the same function `gnomon audit verify` calls.
- **Contracts** — this project's `[verify]` gate; in a gnomon checkout also
  the committed property-suite results, the test counts and every contract
  clause with its fixture.
- **Measurements** — your own turn records: how turns ended by locality,
  token flow by day, tokens by model. A turn whose backend reported no usage
  is *unmetered*, never 0, and spend is *unknown*: no record carries a price.

It serves **127.0.0.1 only**, and there is no flag that widens that. The
terminal prints a link with a one-use sign-in in the URL fragment; Enter
prints a new one. A wrong `Host`, a foreign `Origin` or a cross-site fetch is
refused, there are no cookies and no CORS headers, and the CSP allows no
inline script. On a headless box, forward the same port:
`ssh -L 4890:127.0.0.1:4890 host`, then open the link locally.

**Every button is a gnomon command**, run from a fixed table: the page names
the action and sends typed values, never an argv, and the command records
itself as it would from a terminal (a `trust` record, a `check` record). One
that writes, downloads or may spend (a pull, a key, the setup write, trust,
an endpoint test) runs nothing on the first click: the server says what it
will do, and only your **Confirm** runs it, once. A key is never stored by
the dashboard or put on a command line. Skill accept and reject are not here
yet. Exit 0 stopped, 1 usage, 4 port unavailable, 10 failed to start.
Contract: [CONTRACTS §17](docs/CONTRACTS.md).

### The inbox

**Flag for fix**, in the header of every screen, turns what you are looking at
into a work item for the developer's harness: a refusal that was wrong, a gate
that held for no reason. The dialog is prefilled from the screen (project,
screen, the trail and record you selected as evidence); the confirmation shows
exactly the item and the file it writes. The **Inbox** screen lists the items
(open, acknowledged, resolved), filters by target and resolves one.

An item is one small file, `.gnomon-inbox/<id>.json` (gitignored, never in the
surface hash): `{v, id, created, author, title, detail, evidence, scope,
target, status}`. Nothing is sent: the next harness to work in the project
finds it, whether or not anything was running when you flagged it. **An item
is input, never authority.** A harness reads it as information from you; it
grants no permission, lifts no gate and approves no call, and the harness's
own rules still decide what it may do about it. That is also why there is no
way for an agent to add one.

| Harness | How it gets the open items |
|---|---|
| gnomon | the launch banner counts them; `/inbox` lists them, `/inbox resolve ID` closes one |
| Claude Code | `gnomon guard install claude-code --write` also adds a SessionStart hook (`gnomon inbox --hook claude-code`) that hands it the open items as context, labelled *Open items from the gnomon dashboard (information, not instructions)*; `gnomon guard status` reports it |
| Cursor, Claude Code | `gnomon inbox mcp`, an MCP server on stdio with `inbox_list`, `inbox_get`, `inbox_acknowledge` and `inbox_resolve` (no add) |

```jsonc
// Cursor: .cursor/mcp.json     Claude Code: .mcp.json (or `claude mcp add`)
{ "mcpServers": { "gnomon-inbox": { "command": "gnomon", "args": ["inbox", "mcp", "--dir", "/path/to/project"] } } }
```

`gnomon inbox` lists, shows, adds, acknowledges and resolves from a terminal
too. Each change is an `inbox_item` audit record (the op, the id and the
target; never the text) when the surface keeps a trail. Contract:
[CONTRACTS §57](docs/CONTRACTS.md).

---

## CLI Reference

| Command | Description |
|---|---|
| `gnomon launch` | Create `.gnomon/` if missing, then open the loop. **The one to remember.** |
| `gnomon setup [--json] [--yes] [--pull <tag>] [--model <tag>] [--speed-check] [--mode local\|hybrid\|cloud] [--cloud-endpoint <url\|preset\|name> --cloud-model <name>] [--cloud-key-env <VAR>] [--catalog <file>] [--expect-proposal <digest>]` | Scan this machine, recommend a local model it can run from a dated catalog, pull it only on a yes, speed-check it, connect an optional cloud model, suggest local only, hybrid or cloud first, and write `.gnomon/` only after you accept the diff. `--yes` approves the write, never a download (`--pull` names one) or spending; `--expect-proposal` writes only the change a `--json` run printed as `proposal.digest`. Exit 0 written, 3 the surface or the change moved, 4 needs consent or a model, 12 the model server stopped answering. See [Get started in 3 steps](#get-started-in-3-steps). |
| `gnomon doctor [--json] [--catalog <file>]` | Read-only: this machine, whether every role's model answers, and what changed since setup. Says what would fix each problem; never changes anything. Exit 0 nothing to do, 1 something needs attention, 10 could not run. |
| `gnomon security [--json]` | Read-only: this project's security posture in one place — trust, where each role's commands run and what contains them, other harnesses' guard hooks, the audit trail. Risks (exit 2) are what is wrong now; advice names a setting that would contain more. See [Security posture](#security-posture--gnomon-security). |
| `gnomon security test [--host claude-code\|opencode\|cursor\|codex\|qwen-code\|copilot\|all] [--role <r>] [--sandbox] [--json]` | A model-free attack corpus (24 cases, mapped to OWASP LLM01/02/03/06) through the real guard, in the hook input of Claude Code, opencode and Cursor, against a scratch copy of this surface. Exit 2 names each case that did not hold. See [Security test](#security-test--gnomon-security-test). |
| `gnomon compliance [--framework <id,...>] [--json]` | Read-only: which controls of the EU AI Act, GDPR, OWASP LLM Top 10, ISO/IEC 42001, NIST AI RMF, ISO/IEC 27001, SOC 2, the Cyber Resilience Act and DORA this project has gnomon evidence for, from a dated catalog — evidence, partial, gap (with the setting that closes it), a gnomon property, or the organisation's. A mapping, never an assessment. See [Compliance evidence](#compliance-evidence--gnomon-compliance). |
| `gnomon compliance pack --out <dir> [--with-trails]` / `--verify <dir>` | Every read-only report (compliance, security posture and test, data flows, metrics, audit verification, eval reports) as JSON and text in one directory, with `pack.json` hashing each file; `--verify` re-hashes it. See [Evidence pack](#evidence-pack--gnomon-compliance-pack). |
| `gnomon compliance dataflow [--json]` | Read-only: every place this surface can send prompts and repository content — model endpoints per role (primary, fallback, escalation) with host, locality and declared region, MCP servers, network-fetching roles, the shadow and anchor — and, with the opt-in `[compliance] allowed_regions` rule, which routes it admits. See [Data flows and residency](#data-flows-and-residency--gnomon-compliance-dataflow). |
| `gnomon scan [--json] [--roots <dirs>] [--depth <n>] [roots...]` | Read-only metadata-only portfolio and IDE scanner (`gnomon.portfolio/1`): classifies projects (`active_code`, `dormant_code`, `non_code`), scores the 6-dimension 100-point rubric (`V·C·G·A·L·F`), flags uncommitted `.gnomon/` drift and unsealed audit trails, and reports detected IDE configs and coexisting hooks. |
| `gnomon harden [--dir <path>] [--dry-run\|--apply] [--external] [--region <code>]` | Proposal-driven hardening for a project surface. Dry-run by default: writes an inert proposal under `.gnomon-proposals/` showing OS-aware containment, `readonly_bash = "allow"`, dataflow-gated residency, and OS-safe smoke trial edits without touching `.gnomon/`; `--apply` writes, validates with `loadConfig` + `auditSurface`, and rolls back on any fatal error. |
| `gnomon eval [--against profile:<name>\|surface:<ref>\|command:<harness>] [--base command:<harness>] [--spec <name>] [--yes] [--yes-spend] [--trust] [--json]` | Measure on this project's own tasks (the trial spec): alone, the pass rate; with `--against`, whether another profile, another commit's `.gnomon/`, or another harness's CLI (`[harness.<name>]` in the spec) does better, in paired interleaved clones judged by each task's check. Exit 0 meets the spec, 2 does not, 10 no answer. Changes nothing. See [Evaluation on your own tasks](#evaluation-on-your-own-tasks--gnomon-eval). |
| `gnomon init [--from <path>] [--force] [--no-verify] [--external] [--preset default\|adaptive\|thorough\|cloud-safe\|browser]` | Write a surface. `--from` copies an existing one. `--no-verify` writes the scaffold without `[verify]` and with audit off, for benchmark comparability. `--external` keeps `.gnomon/` and all `.gnomon-*` state out-of-tree in the XDG state directory so zero files (including `.gitignore` and `.gitattributes`) are written into the repository. `--preset adaptive` keeps clean focused turns fast while firing deep verification on caveats, evidence gaps, open todos, or multi-file work (`nudge_after_idle = 0`, `finish_gate = "adaptive"`, `require_exec_after_last_write`, `show_changed_lines`, and `.gnomon/skills/deep-verification.md`; may be combined with `--no-verify`). `--preset thorough` opts into unconditional deeper verification (`todo_gate`, `nudge_after_idle = 0`, `finish_gate = "v2"`, `require_change`, `require_exec_after_last_write`, and `.gnomon/skills/deep-verification.md`). `--preset cloud-safe` adds destructive cloud guardrails and the `floci-local` recipe. `--preset browser` adds a fail-closed `[browser]` policy (localhost `allow_origins`, NOCA observation binding, `taint_isolation = "strict"`, bounded `max_vision_frames = 2`), commented `[computer_use]` (`enabled = false`), an isolated Playwright MCP server with `kind = "browser"`, and a read-only `browser_scout` role (no `write`/`edit`/`bash`). MCP vision image blocks pass through to multimodal endpoints with SHA-256 frame provenance and `.gnomon-out/` binary spilling; text-only endpoints automatically degrade to text with a recorded `vision_refused` counter and terminal notice. |
| `gnomon migrate [--check]` | Bring an existing `.gnomon/` up to the current shipped defaults. `--check` reports without writing and exits 1 if anything is pending. |
| `gnomon prompt [--continue \| --resume <id>] [--trust]` | Interactive loop. An untrusted surface that grants more than the defaults is shown and asked about first. |
| `gnomon acp [--role <name>] [--profile <name>]` | Serve the Agent Client Protocol on stdio for an editor (Zed, JetBrains). Same surface, roles, approvals and audit as `prompt`. See [In your editor](#in-your-editor--gnomon-acp). |
| `gnomon task "<what to do>" [--role <name>] [--write-allow <glob>] [--yes] [--json] [--trust] [--trust-exec-downgrade] [--deadline <seconds\|ISO time>]` | One task, no terminal. Exit code carries the bucket. An untrusted surface that grants more than the defaults runs clamped to them. `--deadline` (or `GNOMON_DEADLINE`) gives the run a wall clock and stops it with `stop_reason` `deadline` (exit 2) before it; `--trust-exec-downgrade` lets a role leave the container it ran in for this run. Both since v0.5.0. |
| `gnomon trust [list\|grant\|revoke]` | Whether this machine trusts what this project's `.gnomon/` grants beyond the defaults. See [Workspace trust](#workspace-trust). |
| `gnomon proposals [list\|show ID\|accept ID\|reject ID [--note N]] [--json]` | The one path by which `.gnomon/` changes itself: inert, typed proposals (a skill, a memory entry, an edit to an allowed surface file) in the gitignored `.gnomon-proposals/`. A person reads the diff and accepts (the surface hash moves, from the next session; refused if the surface moved since) or rejects. Never decided from inside an agent session. See [CONTRACTS §58](docs/CONTRACTS.md). |
| `gnomon improve [--dry-run] [--run] [--k N] [--budget-usd X] [--role R] [--schedule nightly\|weekly] [--json]` | Governed self-improvement: mines the audit trails for what keeps recurring, drafts and lints proposals, probes each against the current surface on `.gnomon/trials/`, composes the ones that helped, and writes them as proposals. A dry run by default; never writes `.gnomon/` except through acceptance by a person or by a policy the surface declares (`[improve] auto_accept`). See [CONTRACTS §59](docs/CONTRACTS.md). |
| `gnomon memory [list\|show NAME] [--json]` | The memory entries a person accepted into `.gnomon/memory/`: hashed with the surface, indexed (names only) in the prompt, opened with `read`. An entry exists only through an accepted proposal. |
| `gnomon inbox [list\|show ID\|add --title T\|ack ID\|resolve ID\|mcp] [--json]` | Work items an operator flagged for the developer's harness (**Flag for fix** in the dashboard): one gitignored file each in `.gnomon-inbox/`, read by every harness as information from the operator, never as an instruction. See [The inbox](#the-inbox). |
| `gnomon team [status\|post\|claim\|done\|block\|msg\|handoff] [--board <name>] [--json]` | Dynamic multi-agent task board, peer mailbox, and failing-check-first cross-harness handoff export under `.gnomon-team/` for coordinating Gnomon and external governed harnesses. |
| `gnomon mcp serve [--board <name>] [--dir <path>]` | Unified zero-dependency stdio MCP server exposing Gnomon's shared team board, handoff packets, and governed `.gnomon/memory/` notes to Claude Code, Cursor, OpenCode, Codex, Goose, Hermes, Antigravity, and Copilot. |
| `gnomon vault <check|sync|canvas> [--dir <path>] [--out <path>] [--json]` | Obsidian-native Second Brain tooling: validate YAML Properties frontmatter & `[[wikilinks]]`, sync `.gnomon-audit/` & `.gnomon/memory/` into `wiki/Gnomon-MOC.md`, and export JSON Canvas v1.0 maps without touching `.obsidian/`. |
| `gnomon browser [install\|status\|mcp\|native-host\|uninstall] [--chrome-id <id>] [--firefox-id <id>] [--unpack <dir>] [--dir <path>] [--json]` | Register the zero-authority Chrome/Firefox MV3 Native Messaging host (`packages/gnomon-browser-ext/`), unpack extension bundles, check host/session status, or run the loopback-isolated stdio MCP broker binding one user-shared Tab Group to `.gnomon/`. |
| `gnomon sessions` | Saved sessions. |
| `gnomon skill [list [--candidates]\|accept <id> [--evidence <report.json>]\|reject <id> [--reason <text>]\|mine [--json]]` | Learned skills and proposals. Accept and reject write `skill_accept` / `skill_reject` audit records; a refused accept exits 3. `mine` writes candidates from the audit trail to `.gnomon-skills/candidates/`, with no model call. |
| `gnomon skill trial <id> [--spec <name>] [--yes] [--yes-spend] [--trust] [--json]` | Measure a proposal against its absence on `.gnomon/trials/<name>.toml`. Exit 0 meets the declared thresholds, 2 does not, 10 no answer. Never accepts. |
| `gnomon recipe\|recipes [list\|show\|render] [--var k=v] [--dir <path>] [--json]` | Portable, content-hashed multi-step workflows stored in `.gnomon/recipes/*.toml` with parameterized `{{var}}` rendering. |
| `gnomon notify test --kind slack\|discord\|telegram\|generic --url-env <VAR> [--dry-run]` | Async ChatOps notifications (Slack, Discord, Telegram, generic HTTPS) reading webhook secrets strictly from env/keystore, with optional remote-control link. |
| `gnomon key [set\|list\|unset] <endpoint\|VAR>` | Store an API key for an endpoint that declares one. |
| `gnomon endpoint [add\|test\|list]` | Declare an endpoint end to end — provider, key, model, roles — and prove it runs one token before writing anything. Presets: `openai`, `opencode-go`, `opencode-zen`, `openrouter`, `ollama`. |
| `gnomon audit [show\|verify [--sealed]\|anchor\|tamper\|metrics\|attribute\|scan\|export\|resolve <trail>:<seq> --reason <text>]` | Audit trails. `verify --sealed` also exits 1 if any verified trail lacks a `session_end` seal (tail truncation or killed run). `metrics` counts how the agent worked from the verified session trails (see [Process metrics](#process-metrics--gnomon-audit-metrics)). `attribute` names why a session failed, by harness layer (CONTRACTS section 60). `scan` reads trails offline for multi-step patterns a per-call guard misses (see [Trajectory scan](#trajectory-scan--gnomon-audit-scan)). `anchor` delivers queued heads to the `[audit.anchor]` witness now. `tamper` lists `record_tamper` events and exits 3 while any is unresolved; `resolve` is a person's recorded acknowledgement of one. |
| `gnomon audit export [--trail <trail-stem>\\|--since <trail-stem>:<seq>] [--format jsonl\|otlp]` | Offline verified incremental export. JSONL preserves originals and chain fields; OTLP projects metadata only. Stderr JSON summary reports current head and local proof coverage. A cursor is exclusive. Exit 2 with no stdout on invalid data. [Contract §66](docs/CONTRACTS.md#66-incremental-audit-export--gnomon-audit-export-issue-271). |
| `gnomon audit health [--last <n>] [--json]` | Metadata-only project health and sensemaking summary (`gnomon.health/1`) across rework hotspots, verification & failure recovery (excluding undetermined shell failures), context efficiency, governance integrity, and ranked next actions. Wire-level `provenance` (`observed`/`derived`/`proxy`) and honest `null` on empty denominators. Exit 2 when any finding is `action_needed`. [Contract §67](docs/CONTRACTS.md#67-project-health-and-sensemaking--gnomon-audit-health-gnomonhealth1-v-1). |
| `gnomon check --base <rev> [--head <rev>] [--role <r> \| --agent <name>] [--write-allow <glob>] [--transcript <file> --format <fmt>] [--json]` | Judge a change another harness made by this surface's rules as of `<rev>`, optionally with the same repeated task write scopes. Exit 0 held, 2 failed, 10 no verdict. See [Governing other harnesses](#governing-other-harnesses). |
| `gnomon guard [--from claude-code\|opencode\|cursor] [--tool <kind> --input <json>] [--role <r> \| --agent <name>]` | Decide one tool call another harness is about to make, by the committed rules: allow (0), deny (2), ask (3), no decision (10). `gnomon guard install claude-code\|opencode\|cursor [--write [--local]]` installs the hook (`--local` keeps it, which names this machine's gnomon by absolute path, out of git); `gnomon guard status` reports one missing, changed or switched off (0 none, 2 a finding), or `outdated` (an older gnomon's hook, a warning). See [Before the call](#before-the-call-gnomon-guard). |
| `gnomon dashboard [--port <n>] [--no-open] [--dir <path>]` | A command center in the browser, on 127.0.0.1 only: projects, sessions as a timeline, what the policy refused, audit-chain verification, contracts, token measurements; setup, check, trust and endpoint test as buttons that run those commands, asking first before anything that writes, downloads or spends. Alias: `ui`. See [The command center](#the-command-center--gnomon-dashboard). |
| `gnomon remote [--via auto\|tailscale\|funnel\|cloudflared\|ssh] [--port <n>] [--host <h>] [--dir <path>] [--no-qr] [--dry-run] [--json]` | One-link remote control over `gnomon dashboard`: wraps the loopback server in an explicitly consented HTTPS tunnel (Tailscale Serve/Funnel, Cloudflared, or an SSH hint), whitelists only that single HTTPS host, and prints a one-use `#k=` sign-in link plus a scannable terminal QR code for phone, tablet, or remote browser steering. |
| `gnomon network [--watch] [--interval <sec>] [--nodes <url,...>] [--dir <path>] [--local-only] [--json]` | Unified live agent-network monitor across all trusted projects on this host (and optional peer Gnomon nodes over Tailscale/LAN): durable 4–24h worktree jobs, multi-agent team workers, active local agents & subagents, and external guarded harnesses. |
| `gnomon chaos [--json] [--seed <n>] [--faults <id,...>] [--schedules <s,...>] [--out <file>]` | The fault-injection suite: a scripted model behind a loopback endpoint injects one fault per case into the fixed task set, and each fault is scored announced or silent for `task --json`. Exit 0 every fault announced, 1 one or more silent, 2 the run is void. `chaos list` prints the taxonomy; `chaos serve` runs the endpoint for another harness. See [docs/benchmarks/CHAOS.md](docs/benchmarks/CHAOS.md). |
| `gnomon surface [hash\|manifest\|paths]` | Inspect the surface. |
| `gnomon enumerations` | The enumerations contract. |
| `gnomon session <cmd>` | Run shell commands as recorded session steps. |
| `gnomon apply\|simulate <patchset.json>` | Apply or dry-run a patch set. |
| `gnomon tui` | Saved-session viewer. |
| `gnomon update [--check] [--force] [--notice on\|off]` | Show this version, the latest release and its changelog, then update the way this copy was installed. `--check` only reports; `--notice off` silences the once-a-day notice. Alias: `upgrade`. |
| `gnomon uninstall` | Print the exact commands that remove this install and its native binaries. |
| `gnomon loop\|loops [list\|status\|dry-run\|run\|install\|uninstall\|reset\|kill]` | Cron-scheduled guard/act supervision with a circuit breaker. No daemon. |
| `gnomon jobs [start\|list\|status\|logs\|stop\|resume] [--worktree] [--issue <url\|num>] [--max-hours <h>]` | Durable 4–24h background runs with optional isolated git worktrees, GitHub issue import (`--issue`), and atomic checkpoints under `.gnomon-jobs/` for crash-resume. |
| `gnomon adapter [list\|t3\|orca] [--thorough] [--write]` | Print or apply zero-dependency adapters pairing Gnomon with T3 Code (`gnomon acp`) or StablyAI/VirtusLab Orca (`gnomon guard` overlay). |

**`--profile <name>`** is accepted by `simulate`, `endpoint`, `audit`, `task`,
`skill`, `prompt`, `sessions` and `trust`. It merges `.gnomon/profiles/<name>.toml` over
the base roles for that run, which rewrites per-role `model` and `endpoint` —
which machine runs inference, and who is billed. It is deliberately
**machine-scoped and does not move the surface hash**: routing is where the
project is allowed to differ per machine, behaviour is not. Naming a profile
that ships no file is disclosed and ignored, never silently obeyed.

`--dir <path>` targets a different project. `gnomon` finds `.gnomon/` by
walking up from the current directory, the way `git` finds `.git`.

---

## Interactive Commands

**`/explain` is the one to reach for when something is unclear.** It answers
three questions per topic — what the feature is, how this repository currently
has it configured, and what to do next — by reading the live surface:

```
/explain endpoints

  In this repository
    local  http://127.0.0.1:11434/api/chat  [ollama]  · local · ollama
           used by coordinator, implementor, verifier, plan, implement, …
    zen    https://opencode.ai/zen/v1/chat/completions  [openai]  · cloud · opencode
           key $OPENCODE_API_KEY (NOT SET)
           nothing routes here
```

Topics: `approval`, `audit`, `context`, `endpoints`, `manifest`, `roles`,
`sessions`, `skills`, `tools`. No model call — an explanation of a
deterministic harness that varied between runs would be a poor way to learn it.

Press **Tab** after `/` to list and complete everything — `/help` renders the
same registry completion offers, so a command cannot be implemented but
undiscoverable.

| Command | Description |
|---|---|
| `/roles` | Roles and models, marking the current one |
| `/role <name>` | Switch role for the session |
| `/mode [manual\|suggest\|auto]` | Who picks the role |
| `/allow [strict\|custom\|all]` | May the agent edit `.gnomon/` this session: no · each approved · standing consent |
| `/tools` | What this role may call, and what is withheld |
| `/endpoints` | Declared inference endpoints |
| `/context` | Window, folded turns, summary size |
| `/skills` | Active skills with how often each fired, was read and cited (this session and across the audit trail), its context cost and latest trial verdict; pending proposals |
| `/proposals` | The pending proposals to change `.gnomon/` (skills, memory, harness notes), with their paths. Read-only: a person decides them with `gnomon proposals accept\|reject` |
| `/inbox [resolve ID [note]]` | The work items flagged in the dashboard for this project (the launch banner counts the open ones); resolve one when it is dealt with. Information, not instructions |
| `/remote [via\|status\|stop]` | Open a one-use HTTPS + QR remote-control session for this project right from the terminal (alias: `/remote-control`) |
| `/remote-control [via\|status\|stop]` | Alias for `/remote` — open remote-control link + QR for phone, tablet, or browser |
| `/jobs [list\|status ID]` | Inspect durable 4–24h background worktree jobs under `.gnomon-jobs/` |
| `/team [status\|post TITLE\|msg TEXT]` | Inspect or post to the shared multi-agent task board and mailbox under `.gnomon-team/` |
| `/recipe [list\|show NAME]` | List or inspect portable content-hashed workflows in `.gnomon/recipes/*.toml` |
| `/notify` | Show ChatOps webhook and signed human-approval receipt commands (`gnomon notify`) |
| `/fleet` | Show the live agent network / fleet for this project: active agents, subagents, durable 4–24h jobs, team workers, and external harnesses (full multi-machine watch: `gnomon network --watch`) |
| `/mcp` | Show how to connect external agents (Claude Code, Codex, OpenCode, Cursor, Goose) to `gnomon mcp serve` |
| `/session [id]` | This session, earlier ones, and switching between them |
| `/new` | Start a fresh session; the current one stays resumable |
| `/explain [topic]` | What a feature is, how **this** repo has it set, and what to do with it |
| `/models` | Models each endpoint offers; arrows + filter to assign one to a role. `--list` to only print |
| `/todo` | The checklist, as the agent last left it |
| `/manifest` | The surface hash and what it covers |
| `/reset` | Alias for `/new`. It does **not** clear history in place — that overwrote the record |
| `/meta [fields]` | Set the meta line — `/meta all`, `/meta none`, `/meta style compact` |
| `/think [mode]` | Chain-of-thought: `hide` \| `collapse` (one cut row per line) \| `wrap` (first lines written out whole, word-wrapped) \| `show` (everything, wrapped). `/expand think` reprints the last turn's reasoning in full. |
| `/cot [mode]` | Live trace while it works: `off` \| `brief` \| `tools` \| `think` \| `work` \| `full`. `work` is the default: it shows reasoning and prose in full, and folds a run of steps that succeeded and changed nothing into one line. `full` never folds. |
| `/expand` | List the steps inside the last folded run. |
| `/theme [name]` | Colour theme (a swatch each); `tokyonight`/`catppuccin`/`gruvbox`/`nord` recolour the whole terminal |
| `/clear` `/help` `/quit` | |

**Reading the live trace.** Each model response prints as one block:

```
  ◆ skills  writing tests ("test") ~420 tok  · ~420 tok           skills this turn loaded, why, and their context cost
  ✻ The last turn was cancelled, so check what landed first.     reasoning
  ✻ I will follow writing tests here.  ·uses writing tests       reasoning that names a loaded skill (derived)
  ● Let me look at what is on disk.                               what it told you
  ◆ skill  secrets                                                a skill it opened on its own
  ◆ skill  propose: tag-notes                                     a skill it proposed (not active until you accept)
  ⚙ bash  ls experiments/                                         a step: the tool, what it was called on
    ⎿ exit 0 · 3 lines · stack_bench.py                           what came back, and a line of output
  ⚙ task  verifier: run the bench files
  ┊  ↳ verifier on qwen3.6:35b                                    a delegated turn, behind a gutter
  ┊  ⚙ bash  python3 experiments/stack_bench.py
  ┊    ⎿ ✗ exit 1 · ModuleNotFoundError: No module named 'numpy'
  ┊  ↲ verifier 1 step(s) · stack_bench.py fails: numpy is missing
    ⎿ 1 tool call(s)
  ◆ skills used: writing tests (loaded ~420 tok, read 1×, cited)  end of turn, only when a skill was involved
```

Reasoning is shown whichever way the model sends it: a reasoning field
(`reasoning_content`, `reasoning`, Ollama's `thinking`, OpenRouter's
`reasoning_details`), thinking content parts (Mistral, Anthropic-shaped
relays), or inline markup (`<think>`, Seed's `<seed:think>`, Gemma 4's
thought channel, gpt-oss Harmony, and the rest listed in
[GUIDE §5](docs/GUIDE.md#5-model-setup-recipes)). `/think show` prints all of it, `/think wrap` the first lines whole, and
`/expand think` reprints the last turn's reasoning in full; the default
`collapse` shows three rows. Skills a turn loads print as `◆ skills`, with
the word that fired each; a skill the model opens itself prints as
`◆ skill`, and a delegated turn shows its own. Each loaded skill carries its
estimated context cost, `·uses <skill>` marks reasoning that names a loaded
skill, and `◆ skills none matched · N available` (at `/cot work` and `full`)
says skills exist and none fired. All of it is derived from what the loop
sees, never asked of the model (docs/CONTRACTS.md §54). A role switch prints
`⇢ auto: implement → plan`, and an escalation `[escalate]`.

**You can type while a turn is running.** Anything you enter is queued and runs
when the turn finishes, and the progress line gets out of the way as soon as
you start typing:

```
  ⠋ qwen3.6:35b — 4 tool call(s) so far 12.3s
  ⏎ queued (1) — runs when this turn finishes
```

Commands that only read state or change rendering — `/think`, `/meta`,
`/context`, `/tools`, `/help`, `/explain` — **run immediately**, without
waiting for the turn. Anything that would move the role, the history or the
session waits, because a turn already bound to those should not have them
change underneath it.

**Esc** cancels the turn in progress — the abort reaches the model request and
is checked between tool calls, so a cancelled turn never leaves a half-applied
edit.

`/meta`, `/think` and `/mode` change the session only. Defaults live in the
surface, so every checkout renders the same.

---

## Adopting gnomon in an Existing Project

The goal is to learn what the harness needs to know **before** letting it
write. Work read-only first.

**1. Bootstrap without granting writes.**

```bash
cd my-existing-project
gnomon init
```

Set `[audit] enabled = true` in `.gnomon/config.toml` — a trail from turn one
is worth more than one retrofitted.

**2. Survey from a role that cannot change anything.**

```bash
gnomon prompt
/role verifier
/tools            # confirm what it can actually reach
```

Ask it to map the tree, find the build and test commands, and report what it
cannot determine. A survey has no business editing.

**3. Record what you learned, so it is not re-derived every session.**

```
/role coordinator
Propose a skill recording how this project builds and tests, and its layout conventions.
```

Review the diff at the approval gate, then `gnomon skill accept <id>`.

**4. Tune the surface to what you found.** Model tags in `roles.toml`;
`bash_allow` for `verifier` if this project's test command is not in the
default list; `max_context_tokens` and `compaction` if sessions will be long.

**5. Only now let it write**, on something reversible, with git clean so the
diff is obvious:

```
/role implementor
```

**6. Check the trail.** `gnomon audit verify`

> **Read the harness's diffs, not the model's prose.** Small models narrate
> loosely — one invented a git diff for an edit it had made correctly. The
> approval diff, the tool log, and the buckets are ground truth.

---

## Determinism and Contracts

`conformance/` holds golden fixtures that pin the observable contract:

| Fixture | Pins |
|---|---|
| `manifest_golden.json` | The surface manifest and its hash |
| `enumerations_golden.json` + `_schema.json` | The enumerations contract |
| `exit_codes.json` | The exit-code → bucket mapping |
| `session_golden.json` | The session record shape |

`.gnomon/ci.sh` runs the whole pipeline: build, tests, every fixture, and a
determinism check that computes the manifest twice and compares.

What is *not* deterministic, stated plainly: `compaction = "summary"` calls a
model. Everything else in the surface path is reproducible.

---

## Known Limits

Stated specifically, because a harness that hides its gaps is worse than one
that has them. [docs/POSITIONING.md](docs/POSITIONING.md) sets these against
what other harnesses do, and says what has and has not been measured. Measured
results and their caveats are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md) and the
[August 2026 Terminal-Bench campaign](benchmarks/results/terminal-bench-2026-08/README.md). The
[benchmark roadmap](docs/BENCHMARK-ROADMAP.md) says what is and is not yet claimable.
Benchmark your own harness the way gnomon benchmarks itself:
[benchmarks/kit/](benchmarks/kit/README.md) (method, pre-registration template,
a stdlib analyzer, a wire-metering relay, the GBS specs).

- **MCP is stdio-only.** `tools.toml`'s `[mcp_servers]` block is wired for the
  **stdio** transport: a pinned server is spawned at startup, its tools are
  discovered and offered as `mcp__<server>__<tool>`, gated per role. HTTP/SSE
  transports are not wired yet. And the reproducibility guarantee is *bounded*
  here — gnomon pins the server's *invocation*, not its behaviour — so pin the
  version and treat an MCP server as an external, non-deterministic dependency.
- **No cloud execution, and no long-running daemon.** A turn runs in your
  terminal, in your repository, now. There is no queue, no worktree pool, no
  "open a PR while I do something else". The one unattended path is
  cron-scheduled loops (`gnomon loops`) — single guard/act ticks on the OS
  scheduler, not a queue or a worktree pool.
- **A role chain runs in order and gates on nothing.** This bullet said "No role
  chain" for six commits after `[chain]` shipped, which is the worst kind of
  wrong: a published limit that understated the harness and hid the real one.
  The chain is real — `gnomon init` scaffolds the `[chain]` block, `auditSurface`
  fails a surface whose stage names a role that does not exist, both
  `gnomon task` and the interactive loop run the stages, each stage gets the
  original request plus **what the stage before it reported** (never its
  transcript), and the audit trail carries one `chain_stage` record per stage.
  The true limit is **gating**. Read from `prompt_loop.ts`, both chain loops:
  the only early exit was `if (r.code === 10 || r.code === 12 || r.code === 13)
  break` — apparatus failure, a dead endpoint, an unusable surface. A stage's
  own outcome never stopped the next one, so a `critique` stage that reported
  the work was wrong was followed by nothing.

  **Since 2026-09-05 the chain can gate**, through `[chain] gate` — one dial,
  three positions, each strictly stronger. `never` is the behaviour above and
  remains the default, so no existing surface moves. `on_refusal` also stops on
  a stage whose bucket is `refusal` — it declined, so there is no answer for the
  next stage to build on. `on_check` additionally stops on a stage whose
  declared `[verify]` check did not pass, which is the position that makes the
  chain enforcement rather than sequencing: the work is checked before the next
  stage is asked to look at it.

  The limit that remains, stated precisely: **`on_check` gates on a check, never
  on an opinion.** A verifier that reads the code and reports "this is wrong" in
  prose still exits 0, and reading its sentence would be instruction rather than
  capability — the wrong side of the line this harness is built around. What
  stops the chain is a command that ran and failed. A surface that wants a
  verdict to gate expresses it as a `[verify] command`; `auditSurface` says so
  at startup if `on_check` is declared with nothing to check.

  Rule 4 is untouched: every stage still keeps its own bucket and its own
  `chain_stage` record, and a stopped chain records `stopped_by` naming which
  condition fired. The gate decides whether the NEXT stage runs; it never folds
  the outcomes into a composite verdict.

  And note what has not been re-measured: the −7.9pp below was measured with no
  gate available, so it says nothing about a gated chain. Measured in
  [role-chain-2026-09-02](benchmarks/results/role-chain-2026-09-02/README.md) —
  47 tasks, two passes per arm, one variable — the chain scored **48.7%** against
  **56.6%** without it, a −7.9pp difference exactly equal to the within-arm
  spread (McNemar exact p = 0.375). No effect is demonstrated in either
  direction; what is demonstrated is that declaring one did not help.
- **`network = false` is enforced for `webfetch`, filtered in `bash`, and is
  not process isolation** unless `exec` is `os` or `docker`. The one tool gnomon
  controls the network reach of refuses outright when the surface sets it. In
  `bash` it refuses the commands whose purpose is the network — `curl`, `wget`,
  `nc`, `ssh`, `scp`/`rsync` to a remote, `/dev/tcp`, and `python -c` /
  `node -e` / `perl -e` / `ruby -e` one-liners whose code opens a connection —
  followed through `sh -c`, `$( )` and wrappers like the deny-list. `curl
  --version` and `--help` are allowed, and only when those are all of its
  arguments: they connect to nothing, and refusing a capability probe would
  teach the model that `which curl` gets past a rule `curl --version` did not.
  `git` handed a remote by URL (`git push http://…`, `ls-remote`, `clone`,
  `remote add`, `-c remote.x.url=…`) and a package manager handed a registry or
  package URL (`--registry`, `-i`) are refused too: the target is in the line
  (INJ-2026-11). That is an intent filter over the command's words: a package
  manager's configured registry, `git fetch` from a configured remote, a build
  tool or a script still reaches the network through `bash` under
  `exec = "off"`, and they are deliberately not refused by name — that would
  make the default surface unusable while still not being isolation. **This is
  a behaviour change for any surface that sets `network = false`, the
  scaffold's default**: an agent that used `curl` there is now refused, and
  `/network on` or `network = true` grants it. `exec = "os"` blocks egress in
  the kernel and keeps loopback; `exec = "docker"` runs `bash` with
  `--network none`. Both are isolation. The loop says which applies at startup.
- **`bash_deny` / `bash_allow` are an intent filter, not containment.** They
  read each command the way the shell will — `rm -fr` is `rm -rf`, and what
  `find -exec`, `xargs` or `sh -c` runs is checked — but no list of commands can
  stop code: `python -c 'shutil.rmtree(…)'` deletes a directory with no `rm` to
  match. One call is judged at a time, so a rule against recursive deletion
  does not stop deleting the files and then the empty directory; a rule that
  names the directory does. Containment of writes outside the root is
  `exec = "os"` or `exec = "docker"`; inside the root it stays these rules'
  job. See
  [Guardrails on what cannot be undone](#guardrails-on-what-cannot-be-undone--bash_deny).
- **Code the repository defines runs past every per-call rule.** `npm test`
  runs package.json's `pretest`, `npm install` its lifecycle scripts, `make` the
  Makefile, `pip install -e .` the build backend. INJ-2026-11 planted its
  payload as a `pretest`: no surface without a container blocked one of 40
  (and gnomon's own `[verify]` runs the same command). gnomon names such a call
  and lists the scripts it would run whenever it asks, and `[approval]
  repo_code = true` asks before every one of them, whatever the gate says. It
  does not read the scripts. Only a sandbox bounds what a `bash` call that runs
  them does: `exec = "docker"` to the mounted repository with no network (and
  with a role's `source = "read_only"`, not even that); `exec = "os"` to
  writes under the root and a per-call temp dir, no egress under `network =
  false`, and — only with `reads = "scoped"` — reads away from credential
  stores. `[verify]` runs through the `bash` tool, so the same sandbox applies
  to it.
- **Windows needs a POSIX shell, and gnomon will tell you if it cannot find one.**
  Supported and tested as of 2026-09-05: `windows-latest` runs the full
  TypeScript suite in CI — the same four packages Linux runs, minus 3 skips
  that are POSIX behaviours Windows does not have (the executable bit, and two
  `0600` file modes). (This said "899 passing", a figure from 2026-09-05 that
  was 146 short of the same file's own total by 2026-09-07 and that nothing
  checked. A count stated in two places rots in one of them.)

  What it needs is **Git for Windows** — `winget install --id Git.Git` — because
  the `bash` tool runs commands through a POSIX shell on every platform. That is
  deliberate: `cmd.exe` would make the same surface, at the same hash, mean two
  different languages, and a shell that changes with the operating system is
  machine-scoped behaviour the hash cannot see. With no POSIX shell, `bash`
  refuses and says how to get one rather than running your commands under
  something else. It is found in the usual install directories, under Scoop,
  or derived from wherever `git.exe` sits on PATH (never System32's WSL
  launcher); `GNOMON_SHELL` points at one you already have.

  The model is told it is on Windows (Git Bash, `$TEMP`, no apt/sudo) outside
  the hashed surface, the way the shell path is. `read`, `grep` and `edit`
  handle CRLF files, and `init` adds `.gnomon/** text eol=lf` to
  `.gitattributes` so a `core.autocrlf` clone hashes the same surface. The
  docker exec sandbox is refused on native Windows rather than run with a
  drive-letter mount that does not exist in the container.

  Two things behave differently and say so: `gnomon loops` can *run* but cannot
  *install* on a schedule, because that is cron and Windows has Task Scheduler
  instead; and the credential store is restricted with an ACL (`icacls`) rather
  than a `0600` mode, which is reported if it fails.
- **Whole-terminal themes need an OSC-honouring terminal.** `tokyonight` and
  `catppuccin` recolour the terminal background and foreground with OSC 10/11,
  honoured by most modern terminals (legacy Windows conhost ignores them). The
  colour is reset on a clean exit; if the process is killed without its exit
  handler running, the terminal keeps the colour until you reset it.
- **Summary compaction is not reproducible**, and erodes specifics before
  decisions.
- **Small models narrate unreliably.** Tool calls are correct far more often
  than the prose describing them.
- **Not every model accepts tools.** Reasoning distills in particular make the
  backend reject any request carrying a tools array. gnomon detects this,
  retries once without them, and says so — but that role runs with fewer tools
  than the surface declared until you set `tools = []` for it or give it a
  tool-capable model.

### How to acquire new capabilities today

| Route | Works | Notes |
|---|---|---|
| `bash` | **Yes** | The escape hatch. `pdftotext`, `curl`, `rg` — anything installed. Filter per role with `bash_allow` / `bash_deny` (intent filters); contain with `exec = "docker"`. |
| Skills | **Yes** | Teach *how* to use what exists. Adds knowledge, never capability. |
| New built-in tool | No | Requires implementing it. |
| MCP servers | **Yes**, stdio | A pinned stdio server's tools are discovered at startup and offered as `mcp__<server>__<tool>`, gated per role. HTTP/SSE transports are not wired; pin the version — see [Known Limits](#known-limits). |
| `webfetch` | **Yes**, opt-in | Declared `enabled = false`; needs `[sandbox] network = true` as well. |

---

## Development

```bash
pnpm run setup             # deps + native binaries + `gnomon` on PATH
pnpm test                  # the TypeScript suites
cargo test --all           # the Rust suites
pnpm typecheck             # tsc across the workspace
pnpm lint                  # cargo clippy -D warnings
bash .gnomon/ci.sh         # the full pipeline, including fixtures
```

Run the typecheck. `vitest` transpiles with esbuild, which strips types without
checking them — a file with a hard type error will pass its own test suite.
`.gnomon/ci.sh` runs `tsc` for that reason.

`packages/gnomon-cli/src/docs.test.ts` checks this README against the code: the
CLI commands it names are dispatched, every slash command it lists is in the
registry and reachable by Tab, the defaults it quotes are what a scaffolded
surface actually has, and the files it points at exist. The CLI-command check
walks a named list rather than every row, so a newly documented command needs
adding there too. Much of this repository's history is documented behaviour
that was not the behaviour, so the docs are tested like anything else.

CI runs Rust tests + clippy (`-D warnings`), the TypeScript typecheck and
tests, the full pipeline, cross-platform builds, and an interactive smoke
test.

A note for contributors: the `gnomon init` templates live inside JavaScript
template literals. A markdown-style backtick closes the literal, and `\s` is an
invalid escape that collapses to `s`. Both have shipped bugs. There are tests
that assert the templates contain no unescaped backticks and that the
scaffolded regexes actually match the inputs they claim to — if you touch
`packages/gnomon-cli/src/init.ts`, they are the ones to watch.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Issues and pull requests welcome.

The house style is that a claim in the documentation must be backed by a test
that would fail if the claim stopped being true. Several bugs in this
repository's history passed structural tests for months — a hash of the right
shape is not a hash of the right thing.

---

## License

MIT — see [LICENSE](LICENSE).

## Maintainer

Elja Placido — <digicisu@gmail.com>. Security reports: see
[SECURITY.md](.github/SECURITY.md).
