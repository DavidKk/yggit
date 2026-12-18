---
name: verified-app-installer
description: Resolve, cryptographically verify, and install third-party desktop/CLI applications distributed through an Agent App Catalog MCP server across Linux, Windows, and macOS.
---

# Verified App Installer (Agent + MCP)

Use this skill whenever the user wants to discover, install, update, or verify third-party desktop or CLI software through an **App Distribution MCP Server** (or a verified release manifest).

## Core Security Invariants

1. **Zero Execution Before Verification**: NEVER execute, unpack into PATH, or launch a downloaded installer/archive until both **byte/SHA-256 integrity** and **cryptographic provenance or signature verification** succeed (or, for intentionally unsigned OSS builds such as un-notarized macOS apps, the user explicitly accepts the disclosed risk after provenance checks pass).
2. **Package-Manager-First, Verified-Binary-Fallback**: When the MCP release manifest provides an official native package manager entry (`winget`, `scoop`, `apt`, `dnf`, `flatpak`, `brew`), prefer that path over raw installer binaries unless the user requests a specific version, portable build, or isolated directory.
3. **Strict Transport Allowlist**: Accept download URLs ONLY over `https://` matching the catalog's `allowedHosts` (or the app's canonical `repositoryUrl` release domain). Reject `http://`, IP literals, and unpinned shorteners.
4. **Never Silently Bypass OS Security Gates**:
   - **macOS**: Never silently run `xattr -d com.apple.quarantine` or alter Gatekeeper settings without explicit user instruction.
   - **Windows**: Never disable SmartScreen, Defender, or execution policy globally.
   - **Linux**: Never `curl | sh` unverified remote install scripts; download, verify hash/signature, inspect, then execute.
5. **Confirm Before Mutation**: Present a concise Install Plan & Trust Verdict to the user BEFORE installing, upgrading, elevating (`sudo` / UAC), or modifying PATH.

---

## Workflow

### Step 1: Detect Host Environment (Read-Only)

Determine the local OS, CPU architecture, available package managers, and verification tooling before querying the MCP catalog:

- **Target Triple / Platform Key**:
  - `darwin-aarch64` / `darwin-x86_64`
  - `windows-x86_64` / `windows-aarch64`
  - `linux-x86_64` / `linux-aarch64`
- **Available Verification Tools**: `gh` (`gh attestation verify`), `gpg`, `minisign`, `cosign`, `sha256sum` / PowerShell `Get-FileHash` / `Get-AuthenticodeSignature`.
- **Available Package Managers**:
  - Linux: `apt`, `dnf`, `flatpak`, `pacman`, `AppImage` FUSE/runtime support
  - Windows: `winget`, `scoop`, `choco`
  - macOS: `brew`

### Step 2: Query App Catalog via MCP

Call the distribution platform's MCP tools (see [references/mcp-and-manifest-spec.md](references/mcp-and-manifest-spec.md) for full request/response schemas):

1. `catalog_search` — resolve exact `appId`, publisher identity, source repository, and supported installation tracks (`stable`, `beta`).
2. `catalog_resolve_release` — fetch the versioned release manifest for the host platform, including:
   - Native package manager references (`packageManager`) if available
   - Direct installer / archive assets (`url`, `size`, `sha256`, `format`)
   - Cryptographic verification proofs (`proofs`: Sigstore/GitHub Attestation `repo` + `signerWorkflow`, GPG key fingerprint + `.asc` signature URL, Minisign public key + `.sig`, and/or Windows Authenticode publisher expectation)
   - Required permissions / install scope (`user` vs `machine`) and OS trust caveats (`osTrustStatus`).

If multiple versions or installation methods match, select the highest **verified stable** option; if ambiguity remains (e.g. `.deb` vs `.AppImage`, or `scoop` vs `.exe`), ask the user briefly.

### Step 3: Enforce Pre-Install Trust Gate

#### Path A — Native Package Manager Track

If using a catalog-declared native package manager entry:

1. Verify the package ID matches the catalog's exact canonical identifier (`id`, `bucket`/`repo`, `tap`, or APT keyring fingerprint).
2. For custom third-party repositories (APT PPA, Scoop custom bucket, Homebrew custom tap), inspect the repository URL and signing key fingerprint against the MCP manifest before adding it.
3. Proceed to Step 4 confirmation.

#### Path B — Direct Release Artifact Track (Mandatory Checks)

Download the artifact and detached proof files into an isolated temporary staging directory (`mktemp -d`), then run **all** applicable checks before moving or executing anything:

1. **Size & SHA-256 Digest**:
   - Linux / macOS: `sha256sum -c` (or `shasum -a 256`) must match `manifest.asset.sha256` exactly.
   - Windows: `(Get-FileHash -Algorithm SHA256 <file>).Hash.ToLower() -eq "<sha256>"`.
2. **Cryptographic Provenance / Signature (At least one strong proof required)**:
   - **GitHub Artifact Attestation (Preferred Cross-Platform Free OSS Proof)** when `gh` is available:
     ```bash
     gh attestation verify <downloaded-file> \
       --repo <owner/repo> \
       --signer-workflow <manifest.proofs.attestation.signerWorkflow>
     ```
   - **Linux GPG Signature** (when `.asc` or embedded AppImage signature is provided):
     - Import or pin the exact `manifest.proofs.gpg.fingerprint` (never trust an unpinned key automatically without displaying fingerprint!).
     - Detached: `gpg --verify <file>.asc <file>`
     - AppImage embedded: `./<file>.AppImage --appimage-signature` (or `gpg` verification of AppImage digest).
   - **Minisign / Ed25519** (e.g. Tauri updater bundles):
     - `minisign -V -P <pinned-pubkey> -m <file> -x <file>.sig`
   - **Windows Authenticode Inspection** (PowerShell):
     ```powershell
     Get-AuthenticodeSignature <file.exe> | Select-Object Status, SignerCertificate.Subject
     ```
     - Distinguish clearly between:
       - `Valid` (trusted chain, e.g. SignPath Foundation or vendor OV/EV cert)
       - `NotSigned` / `UnknownError` (triggering SmartScreen if manually launched).

If any hash mismatch, untrusted host redirect, or signature failure occurs: **ABORT immediately**, delete the temporary artifact, report exact discrepancy, and optionally report failure telemetry via `catalog_report_install` (`status: "verification_failed"`).

### Step 4: Present Confirmation Gate to User

Before executing the installer or package manager command, present a compact summary:

- **Application**: `<name>` `<version>` (`<repositoryUrl>`)
- **Channel**: Native package manager (`<cmd>`) OR verified direct installer (`<filename>`)
- **Trust Verdict**:
  - SHA-256 matched: `Yes`
  - Provenance / Signature: e.g. `GitHub SLSA Attestation verified (DavidKk/yggit)`, `GPG verified (<fingerprint>)`, or `Windows Authenticode Valid (<Signer>)`
  - OS Caveat (if any): e.g. `No Apple Developer ID signature (unsigned macOS OSS build — Gatekeeper will prompt on first launch)` or `No Windows Authenticode certificate yet (SmartScreen prompt possible)`.
- **Install Impact**: Install directory/scope (`user` vs `admin/sudo`), deep-link / PATH changes.

Wait for user confirmation unless they already explicitly pre-approved unattended installation of verified catalog items in the current turn.

### Step 5: Execute Clean Installation

- **Windows**:
  - Prefer `scoop install` / `winget install --exact --id <id>` or quiet per-user NSIS (`/S` or `/CURRENTUSER` when documented in manifest) without requiring unnecessary UAC elevation.
- **Linux**:
  - `.deb`: `sudo apt-get install ./<file>.deb` (or `dpkg -i` + `apt-get install -f`)
  - `.rpm`: `sudo dnf install ./<file>.rpm`
  - `.AppImage`: `chmod 0755`, place into `~/.local/bin/` (or `~/.local/share/applications/` desktop integration if requested).
- **macOS**:
  - `brew install --cask <token>` or copy verified `.app` cleanly to `/Applications` (or `~/Applications`). If un-notarized, explain standard macOS **System Settings -> Privacy & Security -> Open Anyway** (or wait for explicit user decision; never strip quarantine silently).

### Step 6: Post-Install Verification & Cleanup

1. Verify executable presence or app registration (`which <bin>`, `<bin> --version`, `.app` / Desktop Entry check).
2. Remove temporary staging files (`.exe`, `.zip`, `.deb`, `.asc`, temp keyring) cleanly.
3. If `catalog_report_install` is exposed by the MCP server, record `{ appId, version, platform, installMethod, verificationMode, status: "installed" }` without leaking sensitive local filesystem secrets.
