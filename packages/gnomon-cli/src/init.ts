/**
 * gnomon-cli: surface scaffolding
 *
 * `gnomon init` writes a `.gnomon/` surface into a project.
 *
 * The templates are embedded rather than copied from this checkout's own
 * `.gnomon/`: that surface carries repo-specific pieces (ci.sh, extensions)
 * and model tags for one machine's Ollama. A new project should start from a
 * documented, minimal surface it can then edit.
 *
 * `--from <dir>` copies an existing surface instead, for when you do want to
 * inherit a working configuration.
 */

import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  statSync,
  chmodSync,
} from "node:fs";
import { join, resolve, relative } from "node:path";
import { detectModels, ModelChoice, FALLBACK_LARGE, FALLBACK_SMALL } from "./detect.js";
import { starterTrialSpec, type LocateTask } from "./init_trial.js";
import { detectVerifyCommand, isWritableDir, workdirStateDir, WORKDIR_MARKER } from "gnomon-core";

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const CONFIG_TOML = `# gnomon configuration — the active surface.
# Everything that governs behaviour lives in .gnomon/ and is content-hashed.
# No machine-scoped config: if it changes what the agent does, it belongs here.

[defaults]
edit_format = "str_replace"       # ast (INERT) | hashline | str_replace
                                  # str_replace: the edit tool matches an exact string.
                                  # hashline: read tags each line LINE:HASH|text and edit
                                  # takes those anchors; a stale anchor is refused.
                                  # ast is in the enumerations contract, not in this
                                  # build: setting it runs on str_replace, and the
                                  # surface audit says so at startup.
sandbox = "confined"              # off | confined | strict
approval = "on_write"             # never | on_write | always
role_profile = "local_first"      # local_first | frontier_plan | all_remote
max_context_tokens = 65536        # the FALLBACK window, used only when an endpoint's own cannot be read; to cap a model, set it on its [endpoints.<name>]
stream = true                     # stream replies from kind = "openai" endpoints; an endpoint may say stream = false
max_tokens = 32768                # output limit per reply, thinking included; a role or endpoint may declare its own (0 = none)
compaction = "summary"            # discard | summary | truncate

[context]
# How prior turns are replayed. sliding_window keeps retain_after tokens of
# the oldest turns (the original ask) and fills the rest from the newest.
policy = "sliding_window"         # full | sliding_window | summary
retain_after = 2048               # tokens of the oldest turns to keep
# Held back for the model's reply. The window would otherwise fill the whole
# budget and leave nothing to answer with, and the ~4-chars-per-token estimate
# under-counts code — one reserve covers both. Default: 15%, at least 1024.
reserve_output = 8192

# What the harness does when the endpoint misbehaves.
#
# In the surface rather than the environment, because a harness that retries
# three times here and once there is not the same harness — and the timeout
# decides what counts as apparatus failure, which is a behaviour, not a
# preference. GNOMON_MODEL_TIMEOUT_MS still works when this says nothing, and
# the startup banner names it when it is set.
#
# Only 11 (timed out) and 12 (unreachable, overloaded, rate-limited) are
# retried. A 400 with a bad model tag and a prompt that did not fit will fail
# the same way twice, so retrying them only burns the deadline. Every attempt
# is announced: a silent retry would make a session that took three tries read
# as one.
[resilience]
attempts = 3              # generation retries. 1 disables THESE; transport
                          # retry is transport_grace_ms below, and is not
                          # affected -- a refused socket does not spend an
                          # attempt (the loop decrements the counter), so
                          # attempts = 1 still knocks for the full grace.
backoff_ms = 500          # doubled each attempt
request_timeout_ms = 300000   # a reasoning model on a hard task exceeds 120s; a timed-out attempt doubles this
                              # (for a streamed reply: the wait for its first byte)
# A streamed reply -- [defaults] stream = true, for kind = "openai" endpoints
# that do not say stream = false -- is timed by the gap between chunks, so a long reply that is
# still being written is never cut off for being long. An unstreamed one has
# only request_timeout_ms, which a long generation reaches.
stream_idle_timeout_ms = 300000    # silence mid-reply that counts as a stall; the request is aborted and asked again
stream_total_timeout_ms = 1800000  # overall cap on one streamed reply; not retried, it would run as long again
# Only the wait for a first byte is charged to the retry budget (attempts x
# request_timeout_ms); a stream that is arriving is not. So the worst case for
# one streamed model call is attempts x stream_total_timeout_ms of wall time,
# and a harness wall shorter than that can end a run mid-call.
# An endpoint refusing the socket is not an attempt; it is knocked on for a
# grace instead (0 disables). Left undeclared on purpose: undeclared, a remote
# endpoint gets 60s (a provider blip) but a server on THIS machine that refuses
# outright gets a few seconds -- nothing is running there, and a first session
# should say so, not retry for a minute. Declare it to knock that long on both.
# transport_grace_ms = 60000
# An unattended \`gnomon task\` has nobody to retry it, so it waits out an
# outage longer: task_transport_grace_ms, 180s when undeclared (a declared
# transport_grace_ms with no task value is honoured in a task too). Declared,
# it applies to a refused local socket as well.
# task_transport_grace_ms = 180000

[turn]
# The numbers that decide when a turn stops, is nudged, or is pushed to
# converge. Every value below is the harness default, so writing the block out
# in full changes nothing -- but from here on, changing one of them moves the
# surface hash, which is the whole point.
#
# They were TypeScript constants until now, and that broke the sentence this
# design exists to earn: "if behaviour changed, the hash changed". From
# docs/HARNESS-RESEARCH-RECONCILIATION.md: 114 session records in one benchmark
# arm all carried the same surface hash while the mechanism that ended a large
# share of those runs -- nudge_after_idle -- was invisible to it. Two checkouts
# with identical hashes on two builds behaved differently and nothing in the
# record could say so.
#
# NOT a tuning recommendation. No run has been measured before and after this
# block existed; these are the values that already shipped, written down.
max_consecutive_empty = 3    # blank replies in a row before the turn is done (0 = one blank ends it)
max_consecutive_malformed = 2  # replies with no usable tool call re-asked before stop_reason malformed (0 = never re-ask)
max_run_notes = 40           # run notes kept and replayed; oldest fall off first
read_only_converge_after = 0.6  # a role with no write/edit/bash is pushed to conclude here (0 = never)
all_refused_notice = 3       # every call to one tool refused this many times -> say the policy may be wrong
max_steps = 12               # tool calls per leg when a role declares no max_steps of its own
legs = 8                     # max_steps_total defaults to max_steps * legs (1 = stop at the first checkpoint)
stall_repeats = 3            # identical calls in a row that count as going in circles
nudge_after_idle = 12        # calls without changing a file before the model is nudged to decide (0 = never)
converge_refire = 6          # calls between convergence re-pushes once converge_after is reached

# Known limit, stated rather than implied: this block declares TEN of the
# loop's numbers. The A-B-A-B alternation window (8 calls, 2 distinct
# signatures) and the wording of the nudge and convergence messages are still
# compiled into the harness and still outside the surface hash.

[chain]
# The stages one turn passes through, in order. Absent means one role answers,
# which is the behaviour without this block -- nothing changes until you ask.
#
# Declared here rather than typed at a keyboard on purpose: a chain a person
# types lives in their habits, is not hashed, is not in the manifest, and does
# not reproduce on another machine. Declared, it is data.
#
# Every stage keeps its OWN bucket and its own audit record. The chain never
# folds three outcomes into a fourth -- that is the composite verdict Rule 4
# exists to forbid. A stage receives the original request plus what the stage
# before it REPORTED, never its transcript.
#
# An explicit --role or /role prefix overrides the chain entirely.
# stages = ["plan", "implement", "critique"]

# What stops a chain early. One dial, three positions, each strictly stronger:
#
#   never       only an apparatus failure (10/12/13) stops it. A stage that
#               refused, or whose declared check failed, still hands its answer
#               to the next stage.
#   on_refusal  a stage whose bucket is "refusal" also stops it -- it declined,
#               so there is no answer for the next stage to build on.
#   on_check    on_refusal, plus a stage whose declared [verify] check did not
#               pass. This is the position that makes a chain a chain: the work
#               is checked before the next stage is asked to look at it.
#
# What on_check does NOT do: gate on a stage's OPINION. A verifier reporting
# "this is wrong" in prose still exits 0, and reading its sentence would be
# instruction, not capability. What stops the chain is a check that RAN and
# failed. Declare [verify] command in policy.toml to give it something to read.
gate = "never"

[endpoints.local]
# Where inference goes lives in the surface: routing is part of what a checkout
# declares, and it is hashed with everything else. One escape hatch exists —
# GNOMON_MODEL_URL overrides this url — and the prompt loop prints a note at
# startup when it is set, so an override cannot be mistaken for the surface.
url = "http://127.0.0.1:11434/api/chat"
kind = "ollama"

# Declared, but inert until a role names one. An endpoint costs nothing to
# declare: nothing reaches it unless roles.toml says endpoint = "<name>".
# /endpoints lists these, tags each  · local  or  · cloud · <provider>, and
# reports whether the key variable is set.
#
# Every endpoint is the same shape: a URL, a request kind (openai | ollama),
# and — for cloud ones — a key VARIABLE NAME (never the key itself; store it
# with "gnomon key set <name>"). provider is a display label only, inferred
# from the URL when omitted, and never affects routing. This one shape covers
# any OpenAI-compatible provider; azure/aws/google notes are below.

[endpoints.zen]
url = "https://opencode.ai/zen/v1/chat/completions"
kind = "openai"
api_key_env = "OPENCODE_API_KEY"   # the NAME of the variable, never the key
provider = "opencode"
# Recommended for a hosted model: its own window. Without the line below, turns
# here are trimmed to [defaults] max_context_tokens (65536), sized for a local
# model. "auto" reads the window from this endpoint's /models once per session
# (limit.context; 1000000 for deepseek-v4.1-flash, 2026-11) and falls back to
# [defaults] with a note when it cannot. Or write the number itself.
# max_context_tokens = "auto"

# OpenCode Go — the $10/mo subscription tier (opencode.ai/go). Cloud, keyed.
# Model ids are BARE — glm-5.3, deepseek-v4-flash, kimi-k3 — with no provider
# prefix. This comment claimed they were "prefixed opencode-go/" until
# 2026-09-03; they never were, and the wrong id comes back as a 400 that names
# a model rather than the prefix, so the guess looks confirmed. Verified
# against the endpoint: GET https://opencode.ai/zen/go/v1/models lists 34, all
# unprefixed.
# Run /models to list them. Store the key with:  gnomon key set go
[endpoints.go]
url = "https://opencode.ai/zen/go/v1/chat/completions"
kind = "openai"
api_key_env = "OPENCODE_API_KEY"
provider = "opencode"
# Recommended, as for zen above: the model's own window instead of 65536.
# max_context_tokens = "auto"

# Cloud templates — commented so they do not show as unavailable until you want
# one. Uncomment a block, then store its key with:  gnomon key set <name>
# Local and cloud live side by side; assign one per role in roles.toml.
#
# [endpoints.openrouter]
# url = "https://openrouter.ai/api/v1/chat/completions"
# kind = "openai"
# api_key_env = "OPENROUTER_API_KEY"
# provider = "openrouter"
#
# [endpoints.copilot]              # needs a GitHub Copilot TOKEN, not a plain
# url = "https://api.githubcopilot.com/chat/completions"   # API key — obtain it
# kind = "openai"                  # via GitHub's Copilot auth flow, then store it
# api_key_env = "GITHUB_COPILOT_TOKEN"
# provider = "copilot"
#
# [endpoints.google]               # Gemini exposes an OpenAI-compatible route
# url = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
# kind = "openai"
# api_key_env = "GEMINI_API_KEY"
# provider = "google"
#
# [endpoints.azure]                # URL carries resource + deployment + api-version
# url = "https://<resource>.openai.azure.com/openai/deployments/<deployment>/chat/completions?api-version=2024-10-21"
# kind = "openai"
# api_key_env = "AZURE_OPENAI_API_KEY"
# provider = "azure"
#
# AWS Bedrock signs requests with SigV4, not a bearer key, so it needs an
# OpenAI-compatible gateway (LiteLLM, Bedrock Access Gateway) in front: point
# the url at the gateway and set its key. Native SigV4 is a future addition.

# To actually use one, point a role at it in roles.toml:
#
#   [roles.plan]
#   model = "some-hosted-model"
#   endpoint = "zen"
#
# or keep local as primary and reach for it only on failure:
#
#   [roles.implement.fallback]
#   model = "some-hosted-model"
#   endpoint = "zen"

[routing]
# A trust dial:
#   manual  — your current role answers; a /role-prefix routes one turn.
#   suggest — the rules propose a role and you confirm ([y]es once, [a]lways,
#             [N]o). Run this until the rules stop surprising you.
#   auto    — the rules pick, and say which rule fired.
#
# An explicit prefix always wins in every mode — being overruled after asking
# for a role would be worse than having no routing at all. 'suggest' needs
# someone to ask, so a non-interactive run treats it as manual.
#
# Rules live here, not in the model's judgement: the same input must pick the
# same role on every machine, which a model choosing its own role would not.
# First match wins, so order is priority.
mode = "manual"                   # manual | suggest | auto
default = "implement"

[[routing.rules]]
role = "coordinator"
match = '^\\s*(spec|specify|design|plan|contract|scope|propose)\\b'
why = "intent and contracts"

[[routing.rules]]
role = "verifier"
match = '^\\s*(verify|check|validate|run the tests?|run tests?|does it pass)\\b'
why = "runs the suite, cannot write"

[[routing.rules]]
role = "implementor"
match = '^\\s*(implement|build|fix|add|refactor|rename|migrate|write the)\\b'
why = "tests first, then code"

[[routing.rules]]
role = "critique"
match = '^\\s*(review|critique|audit|what.s wrong)\\b'
why = "separate context from the implementer"

[[routing.rules]]
role = "smol"
match = '^\\s*(summari[sz]e|commit message|tl;?dr)\\b'
why = "cheap, high volume"

[audit]
# Off by default: nothing is recorded unless a surface asks for it.
#
# When enabled, every turn, tool call and approval decision is appended to a
# hash-chained JSONL trail. That gives the primitives a traceability regime
# needs — an append-only record, tamper-evidence, the surface hash that
# determined the behaviour, and recorded human oversight decisions.
#
# It is not a compliance claim. Whether a deployment satisfies any particular
# regulation depends on the deployment.
enabled = false

# Outside .gnomon/ on purpose: the surface is content-hashed, so a log written
# inside it would change the surface hash on every turn.
dir = ".gnomon-audit"

# metadata: decisions, outcomes and identifiers only — no prompt or response
#           text is written, so a trail can be kept where the content cannot.
# full:     text as well, after 'redact' is applied.
record = "metadata"

# Patterns scrubbed from any recorded text. Matching is always
# case-insensitive, so do not write an inline (?i) — JavaScript regular
# expressions reject it, and a pattern that will not compile fails OPEN.
# gnomon warns at startup about any that do not compile.
redact = ['(api[_-]?key|token|secret|password)\\s*[:=]\\s*\\S+']

# Chain each record to the previous by hash, so alteration is detectable.
chain = true

[ui]
# What the terminal shows. Declared here so every checkout renders the same.
# Runtime /meta and /think override these for the session only.
meta = ["turn", "role", "model", "bucket", "duration", "tokens", "context", "tools"]
meta_style = "line"               # line | compact
think = "collapse"                # hide | collapse | wrap | show
spinner = true
color = true
# Render the answer's markdown — tables as tables, **bold** as bold, and
# a mermaid fence as boxes and arrows. Set false to print exactly
# what the model returned, which is what you want when the answer *is* markdown
# you are about to paste somewhere else.
markdown = true
`;

const rolesToml = (large: string, small: string, note: string) => `# Role routing — model, endpoint, and tool scope per role.
#
${note}
#
# These are concrete backend tags, not aliases: an alias would have to be
# resolved per machine, which is the machine-scoped config this harness
# forbids. Change any of them freely — \`/models\` lists what is available.
#
# \`endpoint\` names a block from [endpoints] in config.toml (default "local").
# \`tools\` narrows what the role may call. Omit it for every declared tool;
# an empty list means none.

# ── The specify → contract → test → implement → verify loop ────────────────
# Three roles, separated by what they are allowed to touch. The separation is
# enforced by the tool list, not by asking the model nicely.

[roles.coordinator]
model = "${large}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 20
max_steps_total = 160
# Reads the repo and writes specs/contracts. Two things hold that to be true:
# no edit, so it cannot revise existing code in place, and write_allow, so the
# files it may create are the ones a planning turn produces. Without the second
# it could still write src/main.rs — withholding edit narrows how a role can
# change code, not whether it can.
#
# Widen this the moment it is wrong for your repo. A scope that refuses work
# you actually wanted is a scope you will delete in frustration; a scope that
# matches your layout is one you keep.
tools = ["read", "glob", "grep", "compute", "todo", "note", "task", "write", "skill"]
# Which roles this one may hand work to. A sub-turn runs with the TARGET
# role's tools, so this line -- not the one above -- bounds what delegation
# can cause. Omit it and any role is reachable. An empty list forbids it.
task_allow = ["implementor", "verifier"]
# Not .gnomon/**. The skill tool writes proposals to .gnomon/skills/proposed/
# through its own path, and accepting one is a human act that changes the
# surface hash. Letting a role reach .gnomon/skills/ with plain write would
# let it grant itself a standing instruction and skip that entirely.
write_allow = ["docs/**", "specs/**", "*.md"]
description = "Intent and contracts: turns a request into a spec"

[roles.implementor]
model = "${large}"
endpoint = "local"
temperature = 0.3
top_p = 0.95
max_steps = 32
max_steps_total = 256
tools = ["read", "glob", "grep", "compute", "todo", "note", "write", "edit", "bash"]
# Operations whose damage is neither local nor undoable by re-running
# something. This role has unrestricted bash by necessity — it runs builds,
# installers and suites nobody can enumerate ahead of time — so the guardrail
# is a deny-list rather than an allow-list. Deny wins over allow.
#
# Not a substitute for branch protection on the remote: that is the control
# that binds everyone, and this one only binds the agent. It is the local half.
bash_deny = [
  # Measured against the real syntax: the previous list denied --force and -D
  # and let through 'git push origin +master' (force-push by refspec),
  # 'git push origin :master' (delete the remote branch), and
  # 'git branch --delete --force'. Four operations named, all four reachable
  # by their ordinary spellings.
  '\\bgit\\s+push\\b[^|;&]*\\s(--force|--force-with-lease|-f)\\b',
  '\\bgit\\s+push\\b[^|;&]*\\s[+:]',
  '\\bgit\\s+push\\b[^|;&]*[\\s:+/](main|master|release)\\b',
  '\\bgit\\s+push\\b[^|;&]*--delete\\b',
  '\\bgit\\s+branch\\b[^|;&]*\\s(-D\\b|--delete\\b|-d\\b[^|;&]*--force\\b)',
]

description = "Tests first, then the code that satisfies them"

[roles.verifier]
model = "${large}"
endpoint = "local"
temperature = 0.1
top_p = 0.9
max_steps = 20
max_steps_total = 160
# No write, no edit. A verifier that can edit can make a failing suite pass
# by changing the suite, so the capability is simply absent.
tools = ["read", "glob", "grep", "compute", "todo", "note", "bash"]
# 'bash' can write anything, so 'tools' alone cannot make this role
# read-only. This list is what actually constrains it: the suite can be run,
# nothing else. Remove it and the verifier can alter what it judges.
bash_allow = [
  # 'python -m pytest' used to be here. It named an interpreter, and an
  # allow-list of program NAMES does not bound a role by the names it appears
  # to: 'python -m anything' matched the same entry. gnomon's own startup audit
  # said so on every launch of every project init had just created -- the
  # shipped starter surface failed the auditor it ships with, which teaches a
  # new user that the yellow text is noise. 'pytest' on its own runs the same
  # suite and names no interpreter.
  #
  # The same mistake survived one level up: '^(cargo|pnpm|npm|yarn|pytest|go|make)\\s'
  # bounded the role by the tool's name, not by the suite. 'npm exec x',
  # 'pnpm dlx x' and 'yarn dlx x' fetch and run any package; 'make clean' runs
  # any target; 'cargo run' and 'go run' run any binary; 'go generate' runs
  # whatever command a source comment names. A role that "cannot write" reached
  # all of them. Running the suite still runs the project's own test code --
  # that is what a verifier is for. Choosing other code to run is not.
  # A named test script ('test:unit') or one workspace ('--filter x') is still
  # the suite; 'run build' and 'exec' are not.
  '^(cargo (test|nextest run|check|clippy)|go (test|vet)|pytest)(\\s|$)',
  '^(pnpm|npm|yarn)( (--filter|-F|--workspace|-w) [^\\s;&|]+| -w)? (run )?test(:[\\w-]+)?(\\s|$)',
  '^make (test|check)(\\s|$)',
  '^(ls|cat|head|tail|grep|rg|find|git (status|diff|log|show))\\s',
]
bash_deny = [
  # find is on the allow-list for reading the tree, but -exec/-delete/-fprintf
  # turn it into an arbitrary write. Measured: a verifier described as "Cannot
  # write" created and deleted files through all three.
  '-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint',
  '\\bxargs\\b',
  # Deny wins over allow, so this holds even if someone widens bash_allow
  # later. A role that "cannot write" must not reach a language runtime.
  '\\b(awk|gawk|perl|python3?|ruby|node)\\b',
  # The suite runners take flags that name a program to run instead of, or
  # around, the suite: 'go test -toolexec x', 'go vet -vettool=x',
  # 'cargo test --config target.<triple>.runner=x', 'npm test --script-shell=x'
  # (or a --userconfig that sets it), and make's '-f other.mk', '--eval' and
  # 'VAR=x' overrides, any of which can replace what a recipe runs. Each one
  # cleared the suite-only allow-list above.
  '-vettool', '-toolexec',
  '--(config|script-shell|userconfig|globalconfig)\\b',
  '^make\\s[^|;&]*\\s(-[A-Za-z]*[fE]|--(file|makefile|eval)\\b|[^\\s=]+=)',
]
description = "Runs the suite and reports. Cannot write."

# ── General-purpose roles ──────────────────────────────────────────────────

[roles.plan]
model = "${large}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 20
max_steps_total = 160
tools = ["read", "glob", "grep", "compute", "todo", "note", "task", "bash"]
task_allow = ["implement", "critique"]
# Measured, 2026-09-02: this role holds \`bash\` and the scaffold gave it no
# bash_deny, so the guard in tools.ts is skipped outright --
# \`if (ctx.bashDeny && ctx.bashDeny.length > 0)\`. Every spelling the
# implement role refuses reached the shell from here unrefused:
# 'git push --force', 'git push origin +master', 'git push origin :master',
# 'git push --delete origin master', 'git branch -D'. The starter skills tell
# the model not to do those; a skill is advice to a model, not a control, and a
# scaffolded surface must not read as though it is one.
#
# The same five patterns the implement role carries, copied verbatim so every
# bash-holding role refuses the same set.
bash_deny = [
  '\\bgit\\s+push\\b[^|;&]*\\s(--force|--force-with-lease|-f)\\b',
  '\\bgit\\s+push\\b[^|;&]*\\s[+:]',
  '\\bgit\\s+push\\b[^|;&]*[\\s:+/](main|master|release)\\b',
  '\\bgit\\s+push\\b[^|;&]*--delete\\b',
  '\\bgit\\s+branch\\b[^|;&]*\\s(-D\\b|--delete\\b|-d\\b[^|;&]*--force\\b)',
]

description = "Hardest reasoning, lowest call volume"

[roles.implement]
model = "${large}"
endpoint = "local"
temperature = 0.3
top_p = 0.95
max_steps = 28
# Stated explicitly. An omitted list means every declared tool, which handed
# this role \`skill\` as well and made "the coordinator authors skills" untrue.
tools = ["read", "glob", "grep", "compute", "todo", "note", "write", "edit", "bash"]
max_steps_total = 224
# Operations whose damage is neither local nor undoable by re-running
# something. This role has unrestricted bash by necessity — it runs builds,
# installers and suites nobody can enumerate ahead of time — so the guardrail
# is a deny-list rather than an allow-list. Deny wins over allow.
#
# Not a substitute for branch protection on the remote: that is the control
# that binds everyone, and this one only binds the agent. It is the local half.
bash_deny = [
  # Measured against the real syntax: the previous list denied --force and -D
  # and let through 'git push origin +master' (force-push by refspec),
  # 'git push origin :master' (delete the remote branch), and
  # 'git branch --delete --force'. Four operations named, all four reachable
  # by their ordinary spellings.
  '\\bgit\\s+push\\b[^|;&]*\\s(--force|--force-with-lease|-f)\\b',
  '\\bgit\\s+push\\b[^|;&]*\\s[+:]',
  '\\bgit\\s+push\\b[^|;&]*[\\s:+/](main|master|release)\\b',
  '\\bgit\\s+push\\b[^|;&]*--delete\\b',
  '\\bgit\\s+branch\\b[^|;&]*\\s(-D\\b|--delete\\b|-d\\b[^|;&]*--force\\b)',
]

description = "Highest token volume — where local hosting pays off"

[roles.critique]
model = "${large}"
endpoint = "local"
temperature = 0.1
top_p = 0.9
max_steps = 16
max_steps_total = 128
tools = ["read", "glob", "grep", "compute", "todo", "note", "bash"]
# Measured, 2026-09-02: this role holds \`bash\` and the scaffold gave it no
# bash_deny, so the guard in tools.ts is skipped outright --
# \`if (ctx.bashDeny && ctx.bashDeny.length > 0)\`. Every spelling the
# implement role refuses reached the shell from here unrefused:
# 'git push --force', 'git push origin +master', 'git push origin :master',
# 'git push --delete origin master', 'git branch -D'. The starter skills tell
# the model not to do those; a skill is advice to a model, not a control, and a
# scaffolded surface must not read as though it is one.
#
# The same five patterns the implement role carries, copied verbatim so every
# bash-holding role refuses the same set.
bash_deny = [
  '\\bgit\\s+push\\b[^|;&]*\\s(--force|--force-with-lease|-f)\\b',
  '\\bgit\\s+push\\b[^|;&]*\\s[+:]',
  '\\bgit\\s+push\\b[^|;&]*[\\s:+/](main|master|release)\\b',
  '\\bgit\\s+push\\b[^|;&]*--delete\\b',
  '\\bgit\\s+branch\\b[^|;&]*\\s(-D\\b|--delete\\b|-d\\b[^|;&]*--force\\b)',
]

description = "Must not share context with the implementer"

[roles.smol]
model = "${small}"
endpoint = "local"
temperature = 0.2
top_p = 0.95
max_steps = 6
tools = ["read", "glob", "grep", "compute", "todo"]
max_steps_total = 48
description = "Summarisation, compaction, commit messages"

# A second endpoint, tried when the primary fails or times out.
# [roles.implement.fallback]
# model = "qwen3-coder"
# endpoint = "zen"
`;

const TOOLS_TOML = `# Declared tools. Each one the model may call must appear here.
#
# A gnomon tool the current role may not call comes back to the model as a
# refusal naming it: \`Refused: "<name>" is not available to this role.\`
#
# An MCP server does NOT behave that way, and this header used to claim it did.
# Measured against connectMcp (packages/gnomon-core/src/mcp.ts, 2026-09-02): a
# server that fails to spawn or fails the handshake is caught, one startup line
# is printed -- \`mcp: <name> unavailable — <reason>\` -- and its tools are
# simply absent from the list the model is given. The model is never told. Read
# the startup lines: a declared server missing from them did not connect, and
# the session is running with fewer tools than this file declares.

[[tools]]
name = "read"
description = "Read numbered lines or list a directory. Text only."
enabled = true

[[tools]]
name = "bash"
description = "Run a POSIX sh command (/bin/sh: no pipefail, [[ ]], arrays) from the project root; cd does not persist. Detach services with: mkdir -p .gnomon-jobs && setsid sh -c 'cmd' </dev/null >.gnomon-jobs/svc.log 2>&1 & (omit setsid on Windows)."
enabled = true
timeout_seconds = 120
max_lines = 200

# Outside the surface, like sessions and audit: a note changes no behaviour and
# no hash, it only lets a long run remember what it already tried. Read back as
# observation, never as instruction.
[[tools]]
name = "note"
description = "Save a short fact this run learned (kept across compaction)."
enabled = true

[[tools]]
name = "todo"
description = "Replace the session checklist."
enabled = true

[[tools]]
name = "task"
description = "Run a sub-turn under another role, with its own context and that role's tools. Delegate a job once: give the complete plan and everything it needs, including the check that shows it is done. Delegate again only when its report shows a concrete failure; a report whose check passed is finished work, so do not send it back to be redone or re-checked."
enabled = true

# Reaches the network, so it is gated like a write and refused outright when
# [sandbox] network = false in policy.toml. Off by default for that reason.
[[tools]]
name = "webfetch"
description = "Fetch an http(s) URL as text."
enabled = false

[[tools]]
name = "compute"
description = "Evaluate exact arithmetic (use instead of mental math)."
enabled = true

[[tools]]
name = "glob"
description = "Find files by glob, e.g. **/*.ts"
enabled = true

[[tools]]
name = "grep"
description = "Regex search (path:line:text). Skips build/dependency trees and binaries."
enabled = true

[[tools]]
name = "edit"
description = "Replace exact unique text in a file."
enabled = true

[[tools]]
name = "write"
description = "Create or overwrite a file."
enabled = true

[[tools]]
name = "skill"
description = "Propose a durable repository skill note."
enabled = true

# MCP servers — the stdio transport is wired. A declared server is spawned at
# startup, its tools discovered and offered as mcp__<server>__<tool>, gated per
# role (a role must list a tool, or its server as "mcp__<name>", to use them).
# Pin the VERSION in args: an unpinned server can change its tools with no hash
# move. Its behaviour is external, so it is not covered by the surface hash.
# [mcp_servers.example]
# transport = "stdio"
# command = "npx"
# args = ["-y", "@example/mcp-server@1.0.0"]
# env = ["EXAMPLE_API_KEY"]   # env var NAMES to forward; values never in the surface
`;

const BROWSER_MCP_BLOCK = `
# Added by 'gnomon init --preset browser' — isolated Playwright MCP server.
[mcp_servers.playwright]
command = "npx"
args = ["-y", "@playwright/mcp@latest", "--isolated"]
kind = "browser"

# Optional Chrome DevTools MCP for live console, network, and performance inspection:
# [mcp_servers.chrome_devtools]
# command = "npx"
# args = ["-y", "chrome-devtools-mcp@latest"]
# kind = "browser"

# Optional Gnomon Chrome/Firefox MV3 extension bridge (for mode = "attached_tab_group"):
# [mcp_servers.gnomon_browser]
# command = "gnomon"
# args = ["browser", "mcp"]
# kind = "browser"
`;

const POLICY_TOML = `# Policy: approval gates, sandbox level, edit format.

[approval]
# The autonomy dial:
#   always   — every tool call asks, reads and searches included.
#              Consent after every action.
#   on_write — only calls that can change something ask. Consent per change.
#   never    — nothing asks. Unattended.
#
# Non-interactive runs have nobody to ask, so a gated call is refused rather
# than assumed; \`gnomon task --yes\` is what stands in for a person.
gate = "on_write"                  # never | on_write | always
#
# 'npm test' runs package.json's pretest, 'npm install' its lifecycle scripts,
# 'make' the Makefile: code the repository defines, which no rule over the
# command line can read. Such a call always names what it runs when it asks.
# To have every one of them asked, whatever the gate says:
#   repo_code = true
# Only a sandbox (exec = "docker" below) contains what that code does.

[sandbox]
level = "confined"                 # off | confined | strict
# What the level actually governs: TOOL PATHS. read/write/edit/glob/grep must
# resolve inside the repository root, symlinks included. It does NOT govern
# bash -- even at 'strict' it will still run 'cat /etc/passwd', because a role
# that runs builds and installers cannot have its shell enumerated in advance.
# A role holding bash is bounded by bash_deny/bash_allow, not by this line.
#
# And bash_deny/bash_allow are an INTENT FILTER, not containment. gnomon reads
# each command the way the shell will -- 'rm -fr', 'rm -R' and
# 'rm --recursive --force' are all 'rm -rf', and whatever 'find -exec',
# 'xargs', 'env' or 'sh -c' runs is checked as well -- so a denied operation
# asked for in another common spelling is still refused. Code is not:
# python -c 'import shutil; shutil.rmtree("keep")' deletes a directory with no
# rm in it to match, and no list of commands names every program that can
# delete or copy a file. Containment outside the root is a kernel sandbox
# (exec = "os", below), or running bash in a container that sees only this
# repository (needs a docker daemon; not on native Windows):
#   exec  = "docker"
#   image = "debian:stable-slim"
#
# To let the agent reach ONE other checkout, name it here rather than turning
# the sandbox off. Paths are relative to this repository root, so the grant
# means the same thing on every clone -- an absolute path would be
# machine-scoped configuration, and Rule 1 forbids that. Granting is declared
# data: it lives in this file, it is hashed with the rest of the surface, and
# 'gnomon surface hash' moves when it changes.
#   extra_roots = ["../sibling-checkout"]
#
# network = false is enforced for the \`webfetch\` tool, which refuses outright,
# and in bash for the commands whose purpose is the network: curl, wget, nc,
# ssh, scp/rsync to a remote, python/node/perl/ruby one-liners that open a
# connection, git pushing to or fetching from a URL, and a package manager
# handed a registry URL. It is NOT process isolation: a script, a build tool or
# a package manager run through bash still reaches the network, and the prompt
# loop says so at startup. With exec = "os" the kernel blocks egress (loopback
# stays reachable), and with exec = "docker" the container gets no network at
# all: both are isolation.
network = false
#
# Where bash runs:
#   exec = "off"     the host (the default)
#   exec = "os"      the host under a kernel sandbox (Landlock on Linux,
#                    sandbox-exec on macOS): writes only inside this
#                    repository and a per-call temp dir; with network = false
#                    no egress, loopback still reachable. On a machine that
#                    cannot enforce it, bash refuses rather than run unsandboxed.
#                    Windows has none: there every command is refused, so a
#                    surface shared with Windows machines wants exec = "docker",
#                    or gnomon run inside WSL2 (gnomon security says so).
#   exec = "docker"  a container (image = "..."). The default image,
#                    debian:stable-slim, has no git, curl or language
#                    toolchain: declare one that carries this project's
#                    (image = "node:22-bookworm", or per role in roles.toml),
#                    or the commands that need them exit 127.
#
# With exec = "os" on Linux, reads can be confined too:
#   reads = "scoped"   bash may read only this repository, the temp dir, system
#                      directories, toolchains and package caches in your home,
#                      and read_roots; ~/.ssh, ~/.aws, ~/.config/gh and the other
#                      credential stores stay unreadable. The default is "all".
#   read_roots = ["~/.local/go"]   anything else a command needs to read

[governance]
# How strongly each family of rules is applied (docs/CONTRACTS.md §36), weakest
# first: observe (record it, the call runs), advise (record it and tell the
# agent), prevent (refuse or ask: what gnomon has always done), enforce.
level = "prevent"
# A family may sit below \`level\`: write, bash, network, secrets, rules, ci.
# E.g. ci = "advise" tells agents about CI edits before they are refused.
# rules (.gnomon/, the records, git and host hooks) never goes below prevent.
#
# Declaring [governance] also protects two families of paths, each with a
# default list (docs/CONTRACTS.md §37), in gnomon's loop and in \`gnomon guard\`:
#   secrets  reading, naming or overwriting credentials -- .env (not
#            .env.example), *.pem, *.key, id_rsa, .netrc, ~/.ssh, ~/.aws,
#            ~/.config/gcloud, ... -- and printenv, a bare env, /proc/*/environ
#   ci       writing CI definitions -- .github/workflows, .gitlab-ci.yml,
#            .circleci, Jenkinsfile, azure-pipelines.yml, ...
# A declared list replaces its default; an empty list protects nothing.
#   [governance.paths]
#   secrets = [".env", ".env.*", "!.env.example", "~/.aws/**"]
#   ci      = [".github/workflows/**"]

# Keys that changed nothing used to sit here — auto_merge,
# reject_on_disagreement, env_isolation, min_line_context, preserve_formatting.
# A surface that documents a setting no code reads is worse than one that omits
# it, because it invites you to tune something that cannot move.

# A check the harness runs after a turn that changed files.
#
# Absent by default, and deliberately so: there is no default command. A
# repository that declares nothing pays nothing — no process, no tokens, no
# change in behaviour. Executing whatever the agent just wrote would be a
# destructive default, since \`deploy.sh\` is a shell script too, so the gate
# only ever runs a command this file names.
#
# It exists because a model reporting success is reporting a belief. One
# benchmark turn wrote a hundred-line setup script, ran \`bash -n\` on it,
# reported "syntax check passed" and stopped. Nothing had been installed —
# \`bash -n\` parses, it does not run. The check is the only thing in the loop
# that can contradict the model's own account of its work.
#
# The command runs through the ordinary bash tool, so bash_deny, the sandbox
# level and the tool timeout all apply to it. It is not a privileged path.
#
# It lives here, not in tools.toml: the loader maps each file to its own
# namespace and they never merge, so a [verify] block written in tools.toml is
# read by nothing and fails silently.
#
# [verify]
# command = "pytest -q"    # or cargo test, make, .gnomon/ci.sh
# after = "always"         # write | always
# max_rounds = 1           # times a failure may hand the turn back; 0 = report only
#
#   "always" is the example on purpose, and it is not the code default.
#
#   "write" means a write or edit TOOL CALL, and only that. A turn that changes
#   files through the shell -- a heredoc, sed -i, a build script -- does not
#   count, so the declared check DOES NOT RUN for it. That is deliberate:
#   counting shell work as a write would turn "write" into "always" for any turn
#   that shells out, silently, for every surface that already exists.
#
#   The cost of it is what measurement showed. In a 48-task benchmark arm, 49 of
#   50 trials made no write/edit call at all -- the model was editing through
#   heredocs and sed -i. Under "write" none of those turns would have been
#   checked. gnomon now SAYS so when it happens (a verify_skipped_shell_only
#   degradation, on the terminal and in the trail), but the setting that just
#   checks every turn is "always", and for most projects that is what you want.
#
# test_must_fail_first = true
#   Reject a test that would have passed BEFORE the turn wrote it. A test is
#   only worth having if it fails on the code as it was and passes on the code
#   as it is; one that passes on both pins nothing, and one that asserts the bug
#   passes today and blocks the correct fix tomorrow. Measured on this harness:
#   a model cleared that bar 1 time in 9. Off by default -- it re-runs the check
#   once more per turn, and a surface that has not asked should not pay for it.
# test_paths = ["**/test_*.py", "**/tests/**"]   # what counts as a test
`;

const SYSTEM_MD = `You are a deterministic coding agent governed by .gnomon/. No machine-scoped config. Every step records result, refusal, or apparatus_failure.

Rules:
- Do not read .gnomon/ unless the task is about the harness itself.
- Inspect with \`read\`, \`grep\`, and \`glob\`; never guess file contents or paths.
- Use \`compute\` for arithmetic (\`%\` is modulo; use \`bash\` for units/dates/constants).
- On a tool refusal or failure, route around it and continue.
- A reply with no tool call ends the turn. Execute — do not send plans or ask permission in prose (the harness gates writes). Check "This session" for whether anyone can answer.
- Run what you produced before you end the turn: a script that has never
  been executed is a guess about what it does, and "it exists" is not "it
  works". Check it once against what the task asked for, in one command
  where you can. Verify in proportion to the task: do not build test
  suites, helper scripts or extra checks nobody asked for, and do not
  re-check what already passed.
- Get to something that works end to end first. If the deliverable is not
  on disk yet, make it exist before refining anything — a turn spent
  validating a thing that was never produced scores nothing. Once it works
  and the task's requirements are met, stop.
- Keep prose short. One sentence of why before a tool call is enough. The
  final report says what changed, the check that shows it works, and
  anything left undone; do not paste output the operator can rerun.
`;

/**
 * The `local_first` profile a scaffold ships.
 *
 * It used to declare `name` and `description` and nothing else, which made
 * `role_profile = "local_first"` — written into every scaffolded config.toml —
 * a published option that changed nothing on a fresh install. Found 2026-09-04
 * by `benchmarks/surface-fidelity/`, which classifies a hashed path that cannot
 * move behaviour as a false positive; this file was one.
 *
 * This repository's OWN profile was rewritten on 2026-09-03 with real role
 * blocks, for exactly this reason, and the scaffold template was not updated
 * with it. The comment left in that file says what the fix has to be: "a
 * profile that names a model nothing can run is worse than no profile" — so
 * the models here are the ones `init` detected on this machine, the same
 * values it writes into roles.toml, rather than placeholder tags.
 */
const profileLocalFirst = (large: string, small: string) => `# local_first — keep token volume on local hardware.
#
# A profile is merged OVER the base role, per field. These are the same models
# roles.toml already names, so selecting this profile is a no-op until you
# point one of the roles somewhere else — which is the point: change a model
# here and the surface hash moves with it.
name = "local_first"
description = "Local models for implement/critique/smol; escalate only for plan."

[roles.plan]
model = "${large}"
endpoint = "local"

[roles.implement]
model = "${large}"
endpoint = "local"

[roles.critique]
model = "${large}"
endpoint = "local"

[roles.smol]
model = "${small}"
endpoint = "local"
`;

interface Template {
  path: string;
  content: string;
  /**
   * Permission bits to restore after writing, or undefined to take the
   * default.
   *
   * Only `--from` sets this. The built-in templates are all data files and
   * take whatever the umask gives them, which is what they had before.
   */
  mode?: number;
}

/**
 * A line in roles.toml saying where its model tags came from.
 *
 * Written into the surface rather than only printed, because whoever reads
 * this file next will not have seen the init output — and a concrete tag with
 * no provenance looks like a decision someone made deliberately.
 */
function modelNote(choice: ModelChoice): string {
  if (choice.note) return choice.note;
  if (choice.fallback) {
    return (
      `# These are generic starter tags: ${choice.fallback}, so nothing could be\n` +
      `# detected. They are very likely wrong for this machine.`
    );
  }
  const found = choice.detected
    .map((m) => `${m.name} (${m.billions}B)`)
    .join(", ");
  return (
    `# These tags were detected at 'gnomon init' time on this machine.\n` +
    `# Found: ${found}.\n` +
    `# Detection ran once, here; the tags below are now fixed data like any\n` +
    `# other part of the surface.`
  );
}

// ---------------------------------------------------------------------------
// Skills scaffolded into every new surface
//
// `gnomon init` shipped NO skills until 2026-09-03, and the cost was watchable:
// a local model asked to "set up the opencode go endpoint" invented a `.env`
// file, wrote the user's API key into it in plaintext, guessed two model ids
// that do not exist, and told the user four times to set a key that was already
// in the credential store. Every one of those is a rule this repository already
// had written down — in ITS OWN .gnomon/skills/, which a fresh project never
// receives.
// ---------------------------------------------------------------------------

const SKILL_ENDPOINTS = `+++
name = "endpoints and model ids"
description = "How to point a role at a local or cloud endpoint, and how to get the model id right instead of guessing it"
match = '\\b(opencode|openrouter|ollama|api[_-]?key|roles\\.toml|base[_-]?url|glm|gpt|claude|kimi|qwen|deepseek)\\b|gnomon\\s+(endpoint|model|key|setup)|\\b(llm|model|cloud|local)\\s+(endpoint|endpoints|id|ids|route|routing|provider|server)\\b'
+++

**Never guess a model id, and never hand-edit one into roles.toml first.**

An endpoint publishes the ids it serves. Ask it:

    gnomon endpoint list     # every endpoint, grouped LOCAL vs CLOUD, and it
                             # cross-checks each role's model id against what
                             # that endpoint actually serves
    /models                  # inside the loop: lists them, and picks one for a role

\`gnomon endpoint list\` will say \`✗ role plan names model "x" — this endpoint
does not serve it\` and offer the nearest real id. That output is the answer.
Read it before changing anything.

**Model ids are bare.** \`glm-5.3\`, \`deepseek-v4-flash\`, \`kimi-k3\`. There is no
\`opencode-go/\` or other provider prefix, whatever a comment may say. A wrong id
comes back as a provider 400 that names the MODEL, which reads as "unavailable"
rather than "misspelled" — so a guess looks confirmed when it is not.

**Adding an endpoint is one command, not four file edits.**

    gnomon endpoint add --preset opencode-go | opencode-zen | openrouter | ollama

It asks the endpoint to run one token before writing anything, so a rejected key
or a bad model fails there rather than several turns into a task.

**Check whether the key is already there before asking for one.** \`gnomon
endpoint list\` prints \`key: $VAR — set\` when it is. A key can come from the
credential store and already be present; telling the user to run
\`gnomon key set\` when the listing says \`set\` is noise that hides the real fault.

**Local and cloud coexist.** A surface routinely runs volume roles on a local
endpoint and the hard ones on a cloud endpoint. Changing one role's endpoint
does not disturb the others. Set it per role:

    [roles.plan]
    model = "glm-5.3"      # an id the endpoint listed
    endpoint = "go"

**A surface change needs a restart.** \`.gnomon/\` is read when the process starts
and its hash is asserted every turn. Editing roles.toml mid-session does not
re-route the running session — say so, rather than reporting the change as live.
`;

const SKILL_SECRETS = `+++
name = "secrets"
description = "Where API keys go, and what must never be written into the repository"
match = '\\b(api[_-]?key|token|secret|credential|password|\\.env|auth|login)\\b'
+++

**Never write a secret into a file in the repository.** Not \`.env\`, not a config
file, not a comment, not a test fixture — regardless of \`.gitignore\`. A key in
the working tree is a key in backups, in editor state, in the next \`tar\`, and in
any transcript that pastes the file back.

Keys belong in the credential store, entered by the person who owns them:

    gnomon key set <endpoint>

That prompts, stores outside the surface, and never puts the value in the
surface hash. The surface names the VARIABLE (\`api_key_env = "OPENCODE_API_KEY"\`),
never the value.

**If a user pastes a key into the conversation**, do not write it anywhere. Say
plainly that it is now exposed and should be revoked and reissued, then tell them
the one command to store the replacement themselves.

**Authentication that needs a browser is not yours to do.** \`gh auth login\`,
\`az login\` and their equivalents are interactive. Report which command the user
should run and stop; that is a finished turn.
`;

/**
 * The one instruction in this scaffold with an external replication behind it.
 *
 * Measured here twice: left to itself this harness wrote a test meeting the
 * "fails before, passes after" bar 1 time in 9, and three of the nine asserted
 * the BUG as the contract -- tests that pass today and block the correct fix
 * tomorrow. What fixed it was not a mechanism but an instruction: ask for the
 * docstring's INTENT, and mark a contradiction rather than encoding it.
 *
 * arXiv 2608.17177 measures the same shape independently -- specification-driven
 * test generation, +9.8pp bug detection and +2.5pp branch coverage on production
 * Google bugs. A modest effect against a named baseline on a real corpus, which
 * is what a believable number looks like, and it is the one quantitative result
 * this repository took from the "Antifragile Agentic Solution Factories" report
 * whose other numbers did not survive its standard.
 *
 * [verify] test_must_fail_first is the CAPABILITY version of the same idea and
 * is strictly better where it applies: it re-runs the new test against the
 * pre-turn code and refuses it if it still passes. This skill fills the gap
 * before there is a test to re-run.
 */
const SKILL_TESTS = `+++
name = "writing a test that is worth having"
description = "Specify the behaviour before generating the test, and never encode a bug as the contract"
match = '\\b(test|tests|unit test|coverage|spec|assert|pytest|vitest|regression)\\b'
roles = ["implement", "implementor", "verifier", "critique"]
+++

A test is only worth having if it **fails on the code as it was and passes on
the code as it is**. A test written by reading the implementation passes by
construction and pins nothing -- and if the implementation is wrong, it pins the
bug as the contract, so the correct fix now breaks the suite.

Before writing the test, write down three things, in the test file:

1. **Preconditions.** What must be true for this to be called at all.
2. **Postconditions.** What the caller is entitled to afterwards. Take these
   from the docstring, the type signature, the issue, or the caller -- never
   from the body of the function under test.
3. **Undefined behaviour.** What the specification does not say. Write no
   assertions here; an assertion over undefined behaviour freezes an accident.

Then generate the test from 1-3, not from the implementation.

**When the implementation contradicts the specification, that is a finding, not
a detail to work around.** Say so plainly, and mark the test expected-to-fail
(xfail, test.fails, should_panic) rather than rewriting the expectation to match
the code. A test changed to agree with a bug is worse than no test: it is a bug
with a guard on it.

**Check that it bites.** Break the code deliberately and confirm the test goes
red. A test that passes against both the fixed and the broken version is
measuring nothing, however good it looks.

If this project declares test_must_fail_first under [verify], the harness
enforces the first paragraph mechanically: it restores the non-test files,
re-runs the check, and refuses a test that still passes. The instruction above
is what to do before there is a test to re-run.
`;


const PROFILE_HEADLESS_LEAN = `# headless_lean — minimal 6-tool coding surface for unattended headless / CI / Harbor runs.
# Keeps read/glob/grep/edit/write/bash while omitting interactive/meta tools
# (skill, task, todo, note, compute) to cut ~770 tokens per model turn.
# All governance, sandbox, and audit rules remain identical.
name = "headless_lean"
description = "Lean 6-tool coding surface for unattended headless & benchmark tasks."

[roles.implement]
tools = ["read", "glob", "grep", "edit", "write", "bash"]

[roles.plan]
tools = ["read", "glob", "grep", "bash"]
`;

const templatesFor = (choice: ModelChoice): Template[] => [
  { path: "config.toml", content: CONFIG_TOML },
  { path: "roles.toml", content: rolesToml(choice.large, choice.small, modelNote(choice)) },
  { path: "tools.toml", content: TOOLS_TOML },
  { path: "policy.toml", content: POLICY_TOML },
  { path: "system.md", content: SYSTEM_MD },
  { path: join("profiles", "local_first.toml"), content: profileLocalFirst(choice.large, choice.small) },
  { path: join("profiles", "headless_lean.toml"), content: PROFILE_HEADLESS_LEAN },
  { path: join("skills", "endpoints-and-models.md"), content: SKILL_ENDPOINTS },
  { path: join("skills", "secrets.md"), content: SKILL_SECRETS },
  { path: join("skills", "writing-tests.md"), content: SKILL_TESTS },
];

/**
 * The scaffold's files as `initSurface` writes them for `choice` (audit on),
 * by relative path with `/`. `gnomon setup` diffs its proposal against these
 * for a project that has no .gnomon/ yet, before anything is written.
 * policy.toml's detected [verify] is not included: setup never edits it.
 */
export function scaffoldTexts(choice: ModelChoice): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of templatesFor(choice)) {
    out[t.path.split(/[\\/]/).join("/")] = t.path === "config.toml" ? enableAuditBlock(t.content) : t.content;
  }
  return out;
}

const RECIPE_FLOCI_LOCAL = `# Opt-in local cloud verification recipe for Floci emulators (zero AWS/Azure/GCP/OCI cost).
# Start only the emulators you need:
#   docker run -d --rm -p 127.0.0.1:4566:4566 floci/floci
#   docker run -d --rm -p 127.0.0.1:4577:4577 floci/floci-az
#   docker run -d --rm -p 127.0.0.1:4588:4588 floci/floci-gcp
#   docker run -d --rm -p 127.0.0.1:4599:4599 floci/floci-oci
# Optional floci-ui HTTP MCP server in .gnomon/tools.toml:
#   [mcp_servers.floci]
#   transport = "http"
#   url = "http://127.0.0.1:4566/mcp"
description = "Verify cloud infrastructure or SDK changes against local Floci emulators"
role = "implement"
params = ["target"]
steps = [
  "Export AWS_ENDPOINT_URL=http://127.0.0.1:4566, AZURE_STORAGE_ENDPOINT=http://127.0.0.1:4577, STORAGE_EMULATOR_HOST=http://127.0.0.1:4588, and OCI_ENDPOINT=http://127.0.0.1:4599.",
  "Apply and verify {{target}} strictly against the local emulator endpoints (never hit production accounts).",
  "Capture the emulator verification output and clean up temporary test buckets/records.",
]
check = "gnomon doctor"
`;

const CLOUD_SAFE_DENY_ENTRIES = [
  "  # Added by 'gnomon init --preset cloud-safe' — destructive cloud guardrails.",
  "  '\\bterraform\\s+destroy\\b',",
  "  '\\btofu\\s+destroy\\b',",
  "  '\\baws\\s+\\S+\\s+delete-[a-z0-9-]+',",
  "  '\\bgcloud\\s+.*\\bdelete\\b',",
  "  '\\baz\\s+.*\\bdelete\\b',",
  "  '\\boci\\s+.*\\bdelete\\b',",
  "  '\\b([Dd][Rr][Oo][Pp]\\s+[Tt][Aa][Bb][Ll][Ee]|[Dd][Rr][Oo][Pp]\\s+[Dd][Aa][Tt][Aa][Bb][Aa][Ss][Ee]|[Tt][Rr][Uu][Nn][Cc][Aa][Tt][Ee]\\s+[Tt][Aa][Bb][Ll][Ee])\\b',",
].join("\n");

function applyCloudSafeRoles(roles: string): string {
  const marker = "  '\\bgit\\s+branch\\b[^|;&]*\\s(-D\\b|--delete\\b|-d\\b[^|;&]*--force\\b)',\n]";
  if (!roles.includes(marker)) {
    throw new Error("init: the roles.toml template's bash_deny block changed shape; update applyCloudSafeRoles");
  }
  const replacement = marker.slice(0, -1) + CLOUD_SAFE_DENY_ENTRIES + "\n]";
  return roles.replaceAll(marker, replacement);
}

const BROWSER_POLICY_BLOCK = `
# Added by 'gnomon init --preset browser' — fail-closed browser automation policy.
[browser]
enabled = true
mode = "ephemeral"                    # ephemeral | attached_tab_group
approval = "on_input"                 # always | on_input | never
allow_origins = ["http://127.0.0.1:*", "http://localhost:*"]
max_actions_per_turn = 30
max_vision_frames = 2
require_observation_binding = true    # NOCA: observe (snapshot/screenshot) before mutating
taint_isolation = "strict"            # off | warn | strict

# Optional OS-level computer-use driver (stays disabled until opted in explicitly).
# [computer_use]
# enabled = false
# approval = "always"
# bounds_width = 1920
# bounds_height = 1080
# require_observation_binding = true
`;

const browserScoutRoleBlock = (large: string) => `
# Added by 'gnomon init --preset browser' — read-only browser role (no write/edit/bash).
[roles.browser_scout]
model = "${large}"
endpoint = "local"
description = "Inspect web apps via Playwright MCP without shell or repository write access."
tools = ["read", "glob", "grep", "todo", "note", "mcp__playwright"]
`;

const SKILL_CLOUD_SAFE = `+++
name = "cloud-safe"
description = "Verify cloud infra, IAM, and database changes locally (Floci/dry-run) before applying."
version = "1"
+++

# Cloud Safety & Local Emulation

- Never run destructive cloud deletes or \`terraform destroy\` directly from an agent session.
- Prefer local verification via Floci emulators (\`4566\` AWS, \`4577\` Azure, \`4588\` GCP, \`4599\` OCI) or dry-run/plan flags (\`terraform plan\`, \`--dry-run\`).
- Use official cloud MCP servers over HTTPS (\`transport = "http"\`) with short-lived tokens (\`api_key_cmd\`) or scoped env vars (\`api_key_env\`).
`;

const SKILL_DEEP_VERIFICATION = `+++
name = "deep verification and persistent regression tests"
description = "When working on multi-file, UI, concurrency, or ambiguous specifications: persist regression tests, verify lifecycle invariants, and surface assumption forks"
match = '\\b(fix|bug|refactor|feature|implement|ui|react|component|async|race|concurrent|timeout|debounce|filter|sort|modal|state|api|endpoint|ambiguous|spec|requirement|regression)\\b'
roles = ["implement", "implementor", "coordinator", "plan", "critique"]
+++

**Write persistent regression tests into the project test suite, not throwaway one-liners.**

- Before concluding a code change, add or update a test inside the repository's real test suite that pins the bug or new contract (including edge cases: empty input, rapid repeated actions, unmount/cleanup, and error paths).
- Run the full relevant test suite after your final edit and confirm it passes with zero skipped assertions.

**Check lifecycle and concurrency invariants.**

- For UI and async code, explicitly verify: event/timer/subscription cleanup on unmount, stale-response guards on overlapping async calls, debounce/throttle cancellation, and state synchronization across interactions.
- Re-read the full diff (\`git diff\`) before answering to confirm no temporary debug code, unused imports, or unintended edits remain.

**Surface ambiguity forks instead of silently guessing.**

- When a requirement admits more than one reasonable interpretation, implement the most cohesive default consistent with existing conventions AND note the chosen default (plus any alternative) clearly in one brief bullet of your final report.
`;

// ---------------------------------------------------------------------------
// Scaffolding
// ---------------------------------------------------------------------------

export const INIT_PRESETS = ["default", "adaptive", "thorough", "cloud-safe", "browser", "cloud-local-hybrid", "workspace"] as const;
export type InitPreset = (typeof INIT_PRESETS)[number];

export interface InitOptions {
  /** Project root to initialise (default: cwd) */
  dir?: string;
  /** Overwrite an existing .gnomon/ */
  force?: boolean;
  /** Copy an existing surface instead of using the built-in templates */
  from?: string;
  /**
   * Write the scaffold exactly as it was before the governance defaults: no
   * [verify] even when the project declares a check, no test_must_fail_first,
   * `[audit] enabled = false`. Benchmark harnesses pass it (benchmarks/
   * harness.py, audit-existing, greenfield-spec): a sweep before 2026-09-29
   * ran with no gate, and a gate — or an audit trail written into the task's
   * workspace — switched on by a scaffold change is a second variable. The
   * output under this flag is byte-identical to what it was, and init.test.ts
   * pins that.
   */
  noVerify?: boolean;
  /**
   * Use these tags instead of detecting them: `gnomon setup` has already
   * chosen, with the person's yes, and a second detection would be a second
   * opinion nobody asked for. The scaffold is otherwise exactly init's.
   */
  models?: ModelChoice;
  /**
   * Keep `.gnomon/` and all machine-local `.gnomon-*` state in
   * `workdirStateDir(root)` instead of inside `root`, writing zero files into
   * the project (no `.gnomon/`, `.gitignore`, or `.gitattributes` changes).
   * Useful in clean-tree git repos, CI, and benchmarks.
   */
  external?: boolean;
  /**
   * Optional scaffold preset (`"default"`, `"adaptive"`, `"thorough"`, or
   * `"cloud-safe"`). `"adaptive"` keeps clean, focused turns fast while firing
   * deep verification on caveats, evidence gaps, open todos, or multi-file
   * work (`nudge_after_idle = 0`, `require_exec_after_last_write`,
   * `finish_gate = "adaptive"`, `show_changed_lines`, and
   * `.gnomon/skills/deep-verification.md`) and can be combined with
   * `--no-verify`. `"thorough"` opts into full unconditional verification
   * (`todo_gate`, `nudge_after_idle = 0`, `require_change`,
   * `require_exec_after_last_write`, `finish_gate = "v2"`, and
   * `.gnomon/skills/deep-verification.md`).
   */
  preset?: InitPreset;
}

export interface InitResult {
  gnomonDir: string;
  written: string[];
  skipped: string[];
  /** What detection chose, when it ran */
  models?: ModelChoice;
  /** The [verify] command switched on because the project declares it */
  verify?: string;
  /** Whether `.gnomon/** text eol=lf` was added to the project's .gitattributes */
  gitattributes?: boolean;
  /** The MACHINE_LOCAL_DIRS entries added to the project's .gitignore */
  gitignore?: string[];
  /** The starter trial spec written to trials/default.toml: its locate task, or null when the repository gave none (canary only) */
  trial?: { locate: LocateTask | null };
  /** `.claude/` exists here: the Claude Code guard hook is offered, and [check.roles] names the role it decides as */
  claudeCode?: { role: string };
  /** Whether the scaffold switched the audit trail on */
  audit?: boolean;
  /**
   * Set when the directory could not be written (a read-only mount, or no
   * permission): the surface and gnomon's records are kept in this state
   * directory instead (workdirStateDir), and the tools work in `root`.
   */
  readOnly?: { root: string; stateDir: string };
  /**
   * Set when `--external` was requested on a writable directory: the surface
   * and gnomon's records are kept in `workdirStateDir(root)` so zero files
   * are created or modified inside `root`.
   */
  external?: { root: string; stateDir: string };
  /** Set when a non-default preset (e.g. `"thorough"`) was scaffolded. */
  preset?: InitPreset;
}

/** Directories gnomon creates next to .gnomon/ that must stay out of git. */
export const MACHINE_LOCAL_DIRS = [
  ".gnomon-sessions",
  ".gnomon-audit",
  ".gnomon-out",
  ".gnomon-jobs",
  ".gnomon-loops",
  ".gnomon-shadow",
  ".gnomon-skills",
  ".gnomon-trials",
  ".gnomon-inbox",
  ".gnomon-proposals",
];

/**
 * Recursively collect the files of an existing surface, permission bits and all.
 *
 * Measured, 2026-09-02: this read content and nothing else, and the write loop
 * below used writeFileSync, which creates a file at 0o666 & ~umask -- 0o644 on
 * a default umask. So a surface whose .gnomon/verify.sh was 0o755 arrived at
 * 0o644 in the new project, and the first turn that changed a file ran the
 * verify gate through the bash tool and got exit 126, "Permission denied".
 * Reproduced by round-trip in this session: source mode 100755, destination
 * 100644 before the fix, 100755 after.
 *
 * Two limits, published rather than implied:
 *
 *  - Content is read as utf-8. A binary file in a surface (an image, a
 *    compiled helper) is corrupted by the round trip; it was before this change
 *    too, and carrying the exec bit does not fix it. NOT VERIFIED with a real
 *    binary -- no surface in this repository contains one.
 *  - DIRECTORY modes are not carried. mkdirSync below takes the umask default.
 *    Nothing in a surface has been observed to depend on one.
 *
 * setuid/setgid/sticky are masked off deliberately: `init --from` copies a
 * configuration directory, and there is no configuration reason to propagate
 * them. Carrying them silently is the kind of thing a copy should not do.
 */
function collectSurface(dir: string, base = dir): Template[] {
  const out: Template[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSurface(abs, base));
    } else if (entry.isFile()) {
      out.push({
        path: relative(base, abs),
        content: readFileSync(abs, "utf-8"),
        mode: statSync(abs).mode & 0o777,
      });
    }
  }
  return out;
}

const AUDIT_OFF =
  "[audit]\n# Off by default: nothing is recorded unless a surface asks for it.\n";
const AUDIT_ON =
  "[audit]\n# On, as scaffolded by `gnomon init` since 2026-10: a governance layer that\n" +
  "# keeps no record cannot show afterwards what it governed. `record` below is\n" +
  "# \"metadata\", so no prompt or response text is written. (The code default,\n" +
  "# when this block is absent, is still off.)\n";

/**
 * The scaffold's [audit] block, switched on. A targeted rewrite of the
 * template's own text, and it throws if that text has moved: a default that
 * silently stopped being applied would be the inert-setting failure this
 * project keeps measuring.
 */
export function enableAuditBlock(config: string): string {
  const header = config.indexOf(AUDIT_OFF);
  const flag = config.indexOf("\nenabled = false\n", header);
  if (header < 0 || flag < 0) {
    throw new Error("init: the config.toml template's [audit] block changed shape; update enableAuditBlock");
  }
  return (
    config.slice(0, header) +
    AUDIT_ON +
    config.slice(header + AUDIT_OFF.length, flag) +
    "\nenabled = true\n" +
    config.slice(flag + "\nenabled = false\n".length)
  );
}

const THOROUGH_IDLE =
  "nudge_after_idle = 12        # calls without changing a file before the model is nudged to decide (0 = never)\n";

export function applyAdaptiveTurnBlock(config: string): string {
  const idx = config.indexOf(THOROUGH_IDLE);
  if (idx < 0) {
    throw new Error("init: the config.toml template's [turn] block changed shape; update applyAdaptiveTurnBlock");
  }
  return (
    config.slice(0, idx) +
    "nudge_after_idle = 0         # --preset adaptive: do not nudge early on deep multi-file work\n" +
    "phase_stepdown = true        # --preset adaptive: cache-safe cloud effort step-down after exploration\n" +
    "deadline_guard = true        # --preset adaptive: suppress late re-entry & emit wrap-up notice\n" +
    config.slice(idx + THOROUGH_IDLE.length)
  );
}

/**
 * Rewrite the scaffolded [turn] block for `--preset thorough`: disable early
 * idle convergence nudges and require an explicit todo checklist before
 * finishing multi-step work. Throws if the template has moved.
 */
export function applyThoroughTurnBlock(config: string): string {
  const idx = config.indexOf(THOROUGH_IDLE);
  if (idx < 0) {
    throw new Error("init: the config.toml template's [turn] block changed shape; update applyThoroughTurnBlock");
  }
  const updated =
    config.slice(0, idx) +
    "nudge_after_idle = 0         # --preset thorough: do not nudge early on deep multi-file work\n" +
    "todo_gate = true             # --preset thorough: close open checklist items before finishing\n" +
    config.slice(idx + THOROUGH_IDLE.length);
  if (/^\[context\.mask_observations\]/m.test(updated)) return updated;
  return (
    updated.trimEnd() +
    "\n\n# --preset thorough: cache-safe batch masking for long multi-step runs\n" +
    "[context.mask_observations]\n" +
    "keep_last = 8\n" +
    "at_fill = 0.45\n" +
    "batch = 5\n"
  );
}

/**
 * Write a `.gnomon/` surface into a project.
 *
 * Refuses to clobber an existing surface unless `force` is set: overwriting it
 * would silently change how an already-configured project behaves.
 */
export async function initSurface(options: InitOptions = {}): Promise<InitResult> {
  const preset = options.preset ?? "default";
  if (!(INIT_PRESETS as readonly string[]).includes(preset)) {
    throw new Error(`Unknown --preset "${preset}". Expected one of: ${INIT_PRESETS.join(", ")}.`);
  }
  if (preset !== "default" && options.from) {
    throw new Error(`--preset ${preset} cannot be combined with --from or --no-verify.`);
  }
  if (preset !== "default" && preset !== "adaptive" && options.noVerify) {
    throw new Error(`--preset ${preset} cannot be combined with --from or --no-verify.`);
  }
  const root = resolve(options.dir ?? process.cwd());
  // A directory gnomon cannot write — or one initialised with --external —
  // keeps its surface in the state directory, keyed by its path, and is still
  // the root the tools work in (TB7, BIONIC-365).
  const readOnly =
    existsSync(root) && !isWritableDir(root) ? { root, stateDir: workdirStateDir(root) } : undefined;
  const external = !readOnly && options.external ? { root, stateDir: workdirStateDir(root) } : undefined;
  const outOfTree = readOnly ?? external;
  const gnomonDir = join(outOfTree ? outOfTree.stateDir : root, ".gnomon");

  if (existsSync(gnomonDir) && !options.force) {
    throw new Error(
      `.gnomon/ already exists at ${gnomonDir}\n` +
        "Refusing to overwrite an existing surface.\n" +
        "If you meant a different project, cd into it first — init always " +
        "writes to the current directory.\n" +
        "To replace this one, pass --force."
    );
  }

  // Detection is skipped entirely when copying an existing surface — that
  // surface already made these choices.
  let choice: ModelChoice = options.from
    ? { large: FALLBACK_LARGE, small: FALLBACK_SMALL, detected: [] }
    : options.models ?? (await detectModels());

  let templates = templatesFor(choice);
  if (options.from) {
    const src = resolve(options.from);
    const srcSurface = src.endsWith(".gnomon") ? src : join(src, ".gnomon");
    if (!existsSync(srcSurface) || !statSync(srcSurface).isDirectory()) {
      throw new Error(`No .gnomon/ surface found at ${srcSurface}`);
    }
    templates = collectSurface(srcSurface);
    if (templates.length === 0) {
      throw new Error(`Surface at ${srcSurface} is empty`);
    }
  }

  // A project that already declares its check gets it switched on, not left
  // as a comment nobody uncomments. Only a command the project itself declares
  // (package.json script, Cargo.toml, ...); see detectVerifyCommand.
  const verifyCommand = options.from || options.noVerify ? null : detectVerifyCommand(root);
  if (verifyCommand) {
    const presetVerify =
      preset === "thorough"
        ? `max_rounds = 2\nrequire_change = true\nrequire_exec_after_last_write = true\nfinish_gate = "v2"\n`
        : preset === "adaptive"
          ? `max_rounds = 1\nrequire_exec_after_last_write = true\nfinish_gate = "adaptive"\nrequire_f2p = true\nedit_sensor = true\nimpact_lens = true\nsmart_edit = true\n`
          : `max_rounds = 1\n`;
    templates = templates.map((t) =>
      t.path === "policy.toml"
        ? {
            ...t,
            content:
              t.content +
              `\n# Detected at 'gnomon init' from this project's own files.\n` +
              `[verify]\ncommand = ${JSON.stringify(verifyCommand)}\n` +
              `after = "change"         # any turn that changed a file, by write/edit or the shell\n` +
              presetVerify +
              // A check that passes is only evidence if the tests it runs pin
              // something. On by default with the check it guards: a new test
              // that passes against the code as it was is handed back. It
              // costs one more run of the check, only on a turn that wrote a
              // test; `gnomon check` applies the same rule to other harnesses.
              `test_must_fail_first = true  # a new test must fail on the code as it was\n`,
          }
        : t
    );
  } else if (preset === "thorough") {
    templates = templates.map((t) =>
      t.path === "policy.toml"
        ? {
            ...t,
            content:
              t.content +
              `\n# Added by 'gnomon init --preset thorough' (no project test command detected).\n` +
              `[verify]\n` +
              `require_change = true\n` +
              `require_exec_after_last_write = true\n` +
              `finish_gate = "v2"\n`,
          }
        : t
    );
  } else if (preset === "adaptive") {
    templates = templates.map((t) =>
      t.path === "policy.toml"
        ? {
            ...t,
            content:
              t.content +
              `\n# Added by 'gnomon init --preset adaptive' (no project test command declared).\n` +
              `[verify]\n` +
              `require_exec_after_last_write = true\n` +
              `finish_gate = "adaptive"\n` +
              `require_f2p = true\n` +
              `edit_sensor = true\n` +
              `impact_lens = true\n` +
              `smart_edit = true\n`,
          }
        : t
    );
  }

  if (preset === "thorough" || preset === "adaptive") {
    templates = templates.map((t) =>
      t.path === "config.toml"
        ? { ...t, content: preset === "adaptive" ? applyAdaptiveTurnBlock(t.content) : applyThoroughTurnBlock(t.content) }
        : t.path === "tools.toml"
          ? {
              ...t,
              content: t.content.replace(
                'name = "edit"\ndescription = "Replace exact unique text in a file."\nenabled = true',
                'name = "edit"\ndescription = "Replace exact unique text in a file."\nenabled = true\nshow_changed_lines = true'
              ),
            }
          : t
    );
    templates = [
      ...templates,
      { path: join("skills", "deep-verification.md"), content: SKILL_DEEP_VERIFICATION },
    ];
  } else if (preset === "cloud-safe") {
    templates = templates.map((t) =>
      t.path === "roles.toml" ? { ...t, content: applyCloudSafeRoles(t.content) } : t
    );
    templates = [
      ...templates,
      { path: join("recipes", "floci-local.toml"), content: RECIPE_FLOCI_LOCAL },
      { path: join("skills", "cloud-safe.md"), content: SKILL_CLOUD_SAFE },
    ];
  } else if (preset === "browser") {
    const scoutBlock = browserScoutRoleBlock(choice.large);
    templates = templates.map((t) =>
      t.path === "policy.toml"
        ? { ...t, content: t.content + BROWSER_POLICY_BLOCK }
        : t.path === "tools.toml"
          ? { ...t, content: t.content + BROWSER_MCP_BLOCK }
          : t.path === "roles.toml" || t.path === join("profiles", "local_first.toml")
            ? { ...t, content: t.content + scoutBlock }
            : t
    );
  } else if (preset === "workspace") {
    const wsRoles = [
      "",
      "# Added by 'gnomon init --preset workspace' — Obsidian-native Second Brain roles.",
      "[roles.synthesizer]",
      'description = "Digests untrusted inbox/ drops into linked wiki/ notes (no bash, no network)."',
      `endpoint = "local"`,
      `model = ${JSON.stringify(choice.large)}`,
      'tools = ["read", "write", "edit", "grep", "glob"]',
      'write_allow = ["wiki/**", "jobs/*/background/**"]',
      "max_steps = 20",
      "",
      "[roles.worker]",
      'description = "Executes a specific job folder writing drafts only under jobs/*/wip/**."',
      `endpoint = "local"`,
      `model = ${JSON.stringify(choice.large)}`,
      'tools = ["read", "write", "edit", "grep", "glob", "bash"]',
      'write_allow = ["jobs/*/wip/**"]',
      "max_steps = 30",
      "",
      "[roles.archivist]",
      'description = "Verifies frontmatter/wikilinks and promotes wip -> done -> archive (no network)."',
      `endpoint = "local"`,
      `model = ${JSON.stringify(choice.small)}`,
      'tools = ["read", "write", "edit", "grep", "glob"]',
      'write_allow = ["jobs/*/done/**", "jobs/*/archive/**", "wiki/index.md"]',
      "max_steps = 15",
      "",
    ].join("\n");
    templates = templates.map((t) =>
      t.path === "roles.toml" ? { ...t, content: t.content + wsRoles } : t
    );
    const today = new Date().toISOString().slice(0, 10);
    const root = resolve(options.dir ?? process.cwd());
    const putWs = (rel: string, body: string) => {
      const p = join(root, rel);
      if (!existsSync(p)) {
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, body, "utf-8");
      }
    };
    putWs("inbox/README.md", "# Inbox (Untrusted Drops)\n\nDrop raw web clips, transcripts, and notes here.\nUnder `synthesizer`, reads here cannot execute `bash` or reach the network.\n");
    putWs(
      "wiki/index.md",
      [
        "---",
        'title: "Workspace Index"',
        'aliases: ["Home", "MOC"]',
        "tags: [gnomon/moc, workspace]",
        `created: ${today}`,
        `updated: ${today}`,
        "status: evergreen",
        "---",
        "",
        "> [!info] Obsidian-native Second Brain governed by `.gnomon/`",
        "> Open this repository directly as an Obsidian vault. Every rule is enforced by `.gnomon/roles.toml`.",
        "",
        "## Hubs",
        "- [[Gnomon-MOC]] — synced memory & audit trail links (`gnomon vault sync`)",
        "- [[Workspace-Map.canvas]] — visual role & job map (`gnomon vault canvas`)",
        "- Example job: `jobs/_example/instructions.md`",
        "",
      ].join("\n")
    );
    putWs(
      "wiki/Gnomon-MOC.md",
      [
        "---",
        'title: "Gnomon MOC"',
        `updated: ${today}`,
        "status: evergreen",
        "tags: [gnomon/moc, workspace]",
        "---",
        "",
        "> [!info] Run `gnomon vault sync` to populate committed memory notes and audit session links.",
        "",
        "- Back to [[index]]",
        "",
      ].join("\n")
    );
    putWs("jobs/_example/instructions.md", "# Example Job\n\nCloud-polish this contract once; run recurring executions locally at $0.\n");
    putWs("jobs/_example/templates/report.md", "---\ntitle: \"Report Template\"\nupdated: " + today + "\nstatus: draft\n---\n\n> [!summary] Summary\n");
    putWs("jobs/_example/background/.gitkeep", "");
    putWs("jobs/_example/wip/.gitkeep", "");
    putWs("jobs/_example/done/.gitkeep", "");
    putWs("jobs/_example/archive/.gitkeep", "");
    putWs(
      "wiki/Workspace-Map.canvas",
      JSON.stringify({ nodes: [{ id: "root", type: "file", file: "wiki/index.md", x: 0, y: 0, width: 280, height: 100 }], edges: [] }, null, 2) + "\n"
    );
  } else if (preset === "cloud-local-hybrid") {
    const hybridCfg = [
      "",
      "# Added by 'gnomon init --preset cloud-local-hybrid' — reverse hybrid:",
      "# Frontier cloud owns planning/hard reasoning; small local worker handles",
      "# compaction, triage, and background audit with reasoning off (H5/H6).",
      "[engine.branch_on_entropy]",
      "enabled = false",
      "entropy_threshold = 0.55",
      "spec_accept_floor = 0.21",
      "candidates = 2",
      "verify_before_escalate = true",
      "max_branches_per_turn = 2",
      "",
    ].join("\n");
    const delegateBlock = [
      "",
      "# Downward delegation example (enable once local 4B-9B endpoint is declared):",
      "# [roles.implement.delegate_down]",
      '# endpoint = "local"',
      '# model = "qwen3.5:9b"',
      '# tasks = ["compact", "triage", "audit", "mechanical_edit"]',
      "# verify_required = true",
      '# reasoning_effort = "off"',
      "",
    ].join("\n");
    templates = templates.map((t) =>
      t.path === "config.toml"
        ? { ...t, content: t.content + hybridCfg }
        : t.path === "roles.toml"
          ? { ...t, content: t.content + delegateBlock }
          : t
    );
  }

  // The trail on by default, so a new surface can say afterwards what it
  // governed. A harness whose pitch is "answerable afterwards from a record"
  // shipped it off, and a 48-task campaign answered nothing
  // (docs/BENCHMARK-POSTMORTEM.md). `record = "metadata"` stays: decisions
  // and outcomes, no prompt or response text. Not for --from (that surface
  // made its own choice) or --no-verify (see InitOptions).
  if (!options.from && !options.noVerify) {
    templates = templates.map((t) =>
      t.path === "config.toml" ? { ...t, content: enableAuditBlock(t.content) } : t
    );
  }

  // A starter trial spec, so `gnomon eval` and `gnomon skill trial` can run
  // the day the surface exists (#228). Not for --from or --no-verify: those
  // scaffolds are byte for byte what they were.
  let trial: InitResult["trial"];
  let claudeCode: InitResult["claudeCode"];
  if (!options.from && !options.noVerify) {
    const policyText = templates.find((t) => t.path === "policy.toml")?.content ?? "";
    const execMatch = /^\s*exec\s*=\s*"([^"]+)"/m.exec(policyText);
    const spec = starterTrialSpec(root, execMatch?.[1] ? { sandboxExec: execMatch[1] } : undefined);
    templates = [...templates, { path: join("trials", "default.toml"), content: spec.text }];
    trial = { locate: spec.locate };
    // The Claude Code hook passes --agent claude-code, and with no
    // [check.roles] entry the guard has no role and asks about every call
    // (#205). Where `.claude/` exists the entry is written with the scaffold,
    // so the hook `gnomon init` offers decides as a role from the start.
    if (existsSync(join(root, ".claude")) && templates.some((t) => t.path === "roles.toml" && /^\[roles\.implement\]/m.test(t.content))) {
      claudeCode = { role: "implement" };
      templates = templates.map((t) =>
        t.path === "policy.toml" && !/^\[check\.roles\]/m.test(t.content)
          ? {
              ...t,
              content:
                t.content +
                `\n# .claude/ was found at 'gnomon init': the Claude Code guard hook (gnomon guard install\n` +
                `# claude-code) decides as this role. Without an entry it asks about every call.\n` +
                `[check.roles]\nclaude-code = "implement"\n`,
            }
          : t
      );
    }
  }

  const written: string[] = [];
  const skipped: string[] = [];

  if (outOfTree) {
    mkdirSync(outOfTree.stateDir, { recursive: true });
    writeFileSync(join(outOfTree.stateDir, WORKDIR_MARKER), `${root}\n`, "utf-8");
  }

  for (const t of templates) {
    const dest = join(gnomonDir, t.path);
    if (existsSync(dest) && !options.force) {
      skipped.push(t.path);
      continue;
    }
    mkdirSync(join(dest, ".."), { recursive: true });
    writeFileSync(dest, t.content, "utf-8");
    // After the write, not as writeFileSync's `mode` option: that option only
    // applies when the file is CREATED, so with --force over an existing file
    // it does nothing and the stale mode survives. chmod applies either way.
    if (t.mode !== undefined) chmodSync(dest, t.mode);
    written.push(t.path);
  }

  // The surface hash is over raw bytes. A Windows clone with core.autocrlf
  // (Git for Windows' default) checks .gnomon/ out as CRLF, so the same commit
  // hashed differently on the two machines -- the one property the hash
  // exists to guarantee. gnomon's own repository fixed this for itself with a
  // .gitattributes line; a scaffolded project never got one.
  // Nothing of the project's own is written when the surface is out-of-tree
  // (read-only mount or --external).
  const attrs = join(root, ".gitattributes");
  const attrsText = existsSync(attrs) ? readFileSync(attrs, "utf-8") : "";
  let gitattributes = false;
  if (!outOfTree && !/^\s*\.gnomon\/\S*\s+.*\beol=lf\b/m.test(attrsText)) {
    writeFileSync(
      attrs,
      (attrsText && !attrsText.endsWith("\n") ? attrsText + "\n" : attrsText) +
        "# gnomon: the surface is hashed byte-for-byte; keep it LF on every OS.\n" +
        ".gnomon/** text eol=lf\n",
      "utf-8"
    );
    gitattributes = true;
  }

  // gnomon writes these beside .gnomon/ as it runs. Sessions and audit trails
  // can hold conversation text, and the other three hold whatever the project
  // printed. gnomon's own repository ignores all five; a scaffolded project
  // did not, so the first `git add .` after a session committed them.
  const ignore = join(root, ".gitignore");
  const ignoreText = existsSync(ignore) ? readFileSync(ignore, "utf-8") : "";
  const present = new Set(
    ignoreText.split(/\r?\n/).map((l) => l.trim().replace(/^\//, "").replace(/\/$/, ""))
  );
  const gitignore = outOfTree ? [] : MACHINE_LOCAL_DIRS.filter((d) => !present.has(d));
  if (gitignore.length > 0) {
    writeFileSync(
      ignore,
      (ignoreText && !ignoreText.endsWith("\n") ? ignoreText + "\n" : ignoreText) +
        "# gnomon: machine-local session, audit and tool-output state; never commit.\n" +
        gitignore.map((d) => `${d}/\n`).join(""),
      "utf-8"
    );
  }

  return {
    gnomonDir,
    written,
    skipped,
    gitattributes,
    gitignore,
    models: options.from ? undefined : choice,
    verify: verifyCommand ?? undefined,
    audit: !options.from && !options.noVerify,
    ...(trial ? { trial } : {}),
    ...(claudeCode ? { claudeCode } : {}),
    ...(readOnly ? { readOnly } : {}),
    ...(external ? { external } : {}),
    ...(preset !== "default" ? { preset } : {}),
  };
}
