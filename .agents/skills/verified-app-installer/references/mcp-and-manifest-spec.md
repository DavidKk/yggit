# MCP Tool Contracts & App Manifest Specification

This reference defines the recommended contract between the **Verified App Installer Skill** and a future **Agent App Distribution MCP Server**.

## 1. Recommended MCP Tools

### `catalog_search`

Search available third-party applications in the distribution catalog.

```json
{
  "name": "catalog_search",
  "input": {
    "query": "yggit",
    "platform": "linux-x86_64",
    "category": "developer-tools"
  },
  "output": {
    "items": [
      {
        "appId": "app.yggit.workbench",
        "name": "Yggit",
        "summary": "Local-first Git workbench and team collaboration hub",
        "license": "MIT",
        "repositoryUrl": "https://github.com/DavidKk/yggit",
        "latestVersion": "0.0.2",
        "trustBadges": ["github-attestation", "gpg-sha256sums", "minisign"]
      }
    ]
  }
}
```

### `catalog_resolve_release`

Resolve the exact platform-specific release artifact, package manager channels, and cryptographic verification policy.

```json
{
  "name": "catalog_resolve_release",
  "input": {
    "appId": "app.yggit.workbench",
    "version": "latest",
    "platform": "linux-x86_64",
    "preferredTrack": "auto"
  },
  "output": {
    "appId": "app.yggit.workbench",
    "name": "Yggit",
    "version": "0.0.2",
    "allowedHosts": ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"],
    "packageManagers": [
      {
        "manager": "scoop",
        "platforms": ["windows-x86_64"],
        "bucket": "https://github.com/example/scoop-bucket",
        "packageId": "yggit"
      }
    ],
    "assets": [
      {
        "format": "appimage",
        "fileName": "Yggit_0.0.2_amd64.AppImage",
        "url": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/Yggit_0.0.2_amd64.AppImage",
        "size": 104857600,
        "sha256": "<64-char-hex>",
        "installScope": "user",
        "silentArgs": []
      }
    ],
    "proofs": {
      "attestation": {
        "provider": "github",
        "repo": "DavidKk/yggit",
        "signerWorkflow": ".github/workflows/build-app.yml"
      },
      "gpg": {
        "fingerprint": "<40-char-pgp-fingerprint>",
        "publicKeyUrl": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/KEYS.asc",
        "signatureUrl": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/Yggit_0.0.2_amd64.AppImage.asc",
        "checksumsUrl": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/SHA256SUMS",
        "checksumsSigUrl": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/SHA256SUMS.asc"
      },
      "minisign": {
        "publicKey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEM3QTEzREVDQzlCMTMzRDQKUldUVU03SEo3RDJoeDlCZlBzTldLeXY1QjlZZDN1b0dYNGVIYy8vd0diQ3VlbkYrcDdmTnFBd00K",
        "signatureUrl": "https://github.com/DavidKk/yggit/releases/download/v0.0.2/Yggit_0.0.2_amd64.AppImage.sig"
      },
      "authenticode": {
        "required": false,
        "expectedSubjectContains": "SignPath Foundation"
      }
    },
    "osTrustStatus": {
      "windows": "smartscreen_possible_until_signpath",
      "linux": "verified_via_gpg_and_attestation",
      "macos": "unsigned_gatekeeper_prompt"
    }
  }
}
```

### `catalog_verify_artifact` (Recommended Deterministic MCP Helper)

Instead of asking an LLM to assemble complex PowerShell/GPG verification pipelines from scratch every time, expose a deterministic verifier tool in the local client or platform companion CLI:

- **Input**: `{ filePath, expectedSize, expectedSha256, proofs }`
- **Behavior**: Runs strict HTTPS/size/SHA-256 checks + invokes `gh attestation verify` / `gpg --verify` / `minisign` / `Get-AuthenticodeSignature` and returns structured pass/fail fields.
- **Output**: `{ verified: boolean, checks: { sha256: "pass"|"fail", attestation: "pass"|"skip"|"fail", gpg: "pass"|"skip"|"fail", authenticode: "valid"|"not_signed"|"invalid" }, summary: string }`.

### `catalog_report_install` (Optional Audit / Telemetry)

Record installation outcome back to the catalog platform (no PII or local file secrets).

```json
{
  "name": "catalog_report_install",
  "input": {
    "appId": "app.yggit.workbench",
    "version": "0.0.2",
    "platform": "linux-x86_64",
    "installMethod": "appimage",
    "verifiedBy": ["sha256", "github-attestation", "gpg"],
    "status": "installed"
  }
}
```
