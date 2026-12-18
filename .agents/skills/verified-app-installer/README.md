# Verified App Installer (`verified-app-installer`)

> **Status: Preview / Standalone Protocol**
>
> The hosted **Agent App Distribution Platform (App Catalog MCP Server)** is not yet live. This directory holds the standalone Agent Skill and MCP tool contract (`catalog_search`, `catalog_resolve_release`, `catalog_report_install`) so early adopters, Skill consumers, and platform builders can inspect or install it in advance, and migrate cleanly once the distribution service launches.

## What This Skill Does

`verified-app-installer` instructs an AI coding Agent to follow a strict fail-closed verification flow before installing or updating third-party desktop/CLI software on **Linux**, **Windows**, or **macOS**:

1. Inspect host OS, architecture, installed package managers, and local verification tools (`gh`, `gpg`, `minisign`, `sha256sum` / `Get-FileHash`, `Get-AuthenticodeSignature`).
2. Query an App Distribution MCP Server conforming to [`references/mcp-and-manifest-spec.md`](./references/mcp-and-manifest-spec.md).
3. Enforce cryptographic integrity and provenance checks (`SHA-256`, GitHub SLSA Attestations, GPG signatures, Minisign `.sig`, and Windows Authenticode status) before executing any installer.
4. Present an explicit confirmation summary (channel, trust verdict, OS Gatekeeper/SmartScreen caveats, scope) prior to installation and cleanup.

---

## Installing This Skill

### Option 1: Install for Local Coding Agents (Recommended)

Copy or symlink `.agents/skills/verified-app-installer` from a cloned copy of `yggit` into your Agent's global skills directory:

```bash
# Shared .agents directory (multi-agent standard)
mkdir -p ~/.agents/skills
cp -R .agents/skills/verified-app-installer ~/.agents/skills/verified-app-installer

# Or specific agent directories (pick the tools you use):
# Claude Code:  ~/.claude/skills/verified-app-installer
# Codex CLI:    ~/.codex/skills/verified-app-installer
# Cursor:       ~/.cursor/skills/verified-app-installer
```

If you do not want to clone the full `yggit` repository, pull only this Skill folder with sparse checkout:

```bash
git clone --filter=blob:none --sparse https://github.com/DavidKk/yggit.git /tmp/yggit-skill
git -C /tmp/yggit-skill sparse-checkout set .agents/skills/verified-app-installer
mkdir -p ~/.agents/skills
cp -R /tmp/yggit-skill/.agents/skills/verified-app-installer ~/.agents/skills/verified-app-installer
rm -rf /tmp/yggit-skill
```

### Option 2: Import into Yggit

Inside the Yggit desktop or web workbench, open **`/settings/skills`** and import [`SKILL.md`](./SKILL.md) either from your local clone or directly via its GitHub URL:

```text
https://github.com/DavidKk/yggit/tree/main/.agents/skills/verified-app-installer
```

---

## Prerequisite & Usage Before Platform Launch

- **With a compatible MCP Server**: Configure your Agent's MCP client to connect to any server implementing [`references/mcp-and-manifest-spec.md`](./references/mcp-and-manifest-spec.md) (`catalog_search` + `catalog_resolve_release`).
- **Without an MCP Server yet (direct GitHub Release verification)**: You can still ask your Agent to apply the verification rules in [`SKILL.md`](./SKILL.md) directly against official Yggit releases using `gh attestation verify`, `SHA256SUMS`, `.asc` GPG signatures, and `.sig` Minisign files as documented in the root [Verifying Desktop Releases](../../../README.md#verifying-desktop-releases) section.

## Migration Plan

When the standalone Agent App Distribution Platform launches, this directory (`.agents/skills/verified-app-installer/`) is designed to move as a self-contained package to the distribution catalog repository without requiring structural rewrites to Yggit's core documentation.
