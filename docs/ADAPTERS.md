# Orchestrator Adapters: T3 Code & Orca

Gnomon stays a zero-dependency, single-process engine (~71 MB idle RSS) instead of cloning Electron desktops or SaaS relays. Use `gnomon adapter` to pair Gnomon cleanly with external orchestrators:

## T3 Code (ACP Engine)

Plug Gnomon's coding loop straight into T3 Code's desktop, web, iOS, and Android UI over ACP stdio JSON-RPC 2.0 (`gnomon acp`):

```bash
gnomon adapter t3 --thorough
```

## StablyAI Orca & VirtusLab Orca (Governance Overlay)

Orca orchestrators spawn external CLIs (`claude-code`, `opencode`, `codex`) without their own kernel sandbox or cryptographic audit chain. Install Gnomon's pre-tool guard in any Orca-managed repository:

```bash
gnomon adapter orca --write
gnomon security test --host all
```
