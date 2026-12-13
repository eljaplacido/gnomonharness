# DESIGN — gnomon

The design in one sentence: **behaviour is a property of the repository, not
the machine.**

Everything else follows from holding that line. This document records the
decisions that line forced, and the ones it ruled out.

## The constraint

One directory, `.gnomon/`, declares everything that decides how the agent acts:
models, roles, tool scope, approval policy, context strategy. It is
content-hashed, and that hash is stamped on every record the harness emits.

If behaviour changed, the hash changed, and the diff says which file moved.

## What the constraint forced

**Skills are proposed, never self-applied.** A skill is a note the repository
keeps about itself, and it lives in the surface. An agent rewriting its own
skills mid-session would change the hash underneath the run that changed it —
so the `skill` tool writes to `skills/proposed/`, which is neither loaded nor
included in the surface hash (in both TypeScript and Rust walks). Accepting a
proposal moves the file into `skills/`, which is hashed, so the moment a skill
can affect behaviour is the moment it starts counting. Learning stays deliberate
and reviewable.

**Sessions and audit trails live outside the surface.** A log written inside a
content-hashed directory would change the hash on every turn and make drift
detection meaningless. They sit beside it, in `.gnomon-sessions/` and
`.gnomon-audit/`.

**Routing rules are declared regular expressions.** A model choosing its own
role would make routing unreproducible. The rules are data, first match wins,
and the same input picks the same role on every machine.

**Credentials are referenced by name.** The surface says
`api_key_env = "OPENCODE_API_KEY"` and never holds the value, which is what
makes `.gnomon/` safe to commit. The value lives machine-locally at mode 0600.
That is not an exception to the constraint: a credential changes nothing about
behaviour, only about access.

**Model tags are concrete, never aliases.** An alias like `local:large` would
have to be resolved per machine, which is exactly the machine-scoped
configuration the constraint forbids. `gnomon init` detects what is installed
and writes real tags once, at scaffold time; the result is fixed data.

## What is deliberately not deterministic

`compaction = "summary"` asks a model what mattered in the turns it is folding
away. Two runs can summarise differently. The surface still determines *that*
summarisation happens and *which role* does it, but the output is not
reproducible. `summary` is the default anyway, since 2026-09-04. `discard`,
the default before it, scored 0/9 on context retention against 9/9 for
`summary`, and a session that forgets and then answers as though it never knew
costs more than a summary worded differently on a second run. The trade-off is
stated wherever it appears, and `compaction = "discard"` remains for a surface
that needs the reproducibility more.

## The split between Rust and TypeScript

Rust owns the surface hash, because it must be checkable without trusting a
JavaScript runtime. `gnomon-surface` is the authority,
`conformance/manifest_golden.json` pins it, and the TypeScript side computes
the same hash independently with a test holding the two together. They
disagreed once; that test is why they no longer can.

`gnomon-edit` and `gnomon-enums` back CLI commands — `apply`, `simulate`,
`enumerations`. `gnomon-exec` backs **no CLI command**, and one tool: `bash`
under `[sandbox] exec = "os"` runs every command through `gnomon-exec sandbox`
(see [SANDBOX-DESIGN.md](SANDBOX-DESIGN.md)). `gnomon session` uses
`gnomon-surface` for its manifest and runs each command through Node's
`child_process.spawn`.

Those crates are otherwise outside the agent loop, which reaches files
through a TypeScript exact-string `edit` tool and processes through `spawn`.
Moving editing and execution into the crates would put a checkable boundary
around the loop's most dangerous operations. `exec = "os"` is the first piece
of that: the boundary around `bash` is now enforced by `gnomon-exec` and the
kernel rather than by reading the command's text. Editing is not moved.

TypeScript owns the loop — turns, tools, context, skills, audit, sessions —
where the cost of change is low and the shape is still moving.

## Capability over instruction

Role separation is enforced by absence, not by asking. A `verifier` has no
`write` tool in the schema list it receives, so it cannot alter what it judges.
`bash` is the exception that proves it: a role holding `bash` can write
anything, so `bash_allow` narrows which commands it may run. An audit of this
harness found a verifier creating a file through `bash` on its first attempt,
which is how that control came to exist.

## What this repository does not own

**A gate of its own.** Whether work is done is decided by a command the surface
names — any shell command satisfies the `verifier` role's `bash_allow`, and the
optional `[verify]` block runs one (`pytest`, `cargo test`, `make`,
`.gnomon/ci.sh`) after a turn and hands it back on failure. That works with
nothing external installed. SeptaCore (the author's own verification plane;
private and unreleased) is *one* such gate — a verification plane any shell can
drive — which the author's own surface uses; gnomon does not require it. A
second gate built into gnomon would be duplicated mechanism.

**An orchestrator that gates on prose.** `[chain] stages = ["plan", "implement",
"critique"]` is scaffolded by `gnomon init`, validated by `auditSurface` (a
stage naming a nonexistent role is fatal), and run by both `gnomon task` and the
interactive loop; each stage receives the original request plus what the
previous stage *reported*, never its transcript, and writes its own
`chain_stage` audit record.

`[chain] gate` has three positions: `never` (default — stops only on apparatus
failure, exit codes 10/12/13), `on_refusal` (also stops when a stage lands in
`refusal`), and `on_check` (also stops when a stage's declared `[verify]` check
fails). What it deliberately does **not** do is gate on a stage's *opinion* in
prose: a verifier writing "this is wrong" still exits 0, because parsing prose
as a composite pass/fail verdict would violate Rule 4. Only a check that ran
and failed stops the chain. Note: an ungated chain did not improve task
completion in [role-chain-2026-09-02](../benchmarks/results/role-chain-2026-09-02/README.md)
(48.7% vs 56.6%, within arm spread).

See [CONTRACTS.md](CONTRACTS.md) for the versioned interfaces and
[ROADMAP.md](ROADMAP.md) for what is built and what is not.
