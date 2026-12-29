# Allowlisted Remote Read-Only Repository Access (Technical Design)

## 1. Background & Goal

Self-hosted Yggit deployments frequently configure `YGGIT_GIT_PROXY_ALLOWED_HOSTS` to authorize internal Git origins (e.g. `git.inshopline.com`). Today, when a user opens a shared commit or repository link in Edge mode **without** a local checkout or local companion service:

- `lib/git/cors-proxy.ts` already enforces `YGGIT_GIT_PROXY_ALLOWED_HOSTS` for Git Smart HTTP traffic (`/api/git-proxy`).
- `lib/git/edge-platform-auth.ts` and `lib/git/platform-auth-registry.ts` already manage per-user GitHub/GitLab OAuth tokens and PATs.
- `services/git/remote-provider.ts` already defines `readRemoteGitLog`, `readRemoteCommitChanges`, and `readRemoteBlobData`, but currently supports **only `github.com`**.

**Goal:** Allow users who have valid platform permissions—even with **no local repo, no local clone, and no local companion service**—to authorize with their own GitLab/GitHub identity and immediately inspect commits, diffs, branches, and files in read-only mode, **strictly limited to origins explicitly allowed by `YGGIT_GIT_PROXY_ALLOWED_HOSTS`**.

---

## 2. Security Invariants (Non-Negotiable)

1. **Mandatory Allowlist Gate**: Remote API read requests **must** pass the exact same `YGGIT_GIT_PROXY_ALLOWED_HOSTS` allowlist as `/api/git-proxy`. If a target host is not in the allowlist, the server **must reject the request with `403`** and the UI **must hide** the online read-only authorization option (falling back strictly to local folder selection).
2. **Strict User Identity Passthrough**: The server must **never** read private repositories using a shared/global server admin token (such as an operator `GITLAB_TOKEN` / `GITHUB_TOKEN`). Every upstream request uses the **calling user's own OAuth token or PAT**, delegating repository ACL enforcement directly to GitLab/GitHub (`401` / `403` / `404`).
3. **SSRF & Origin Hardening**: All upstream calls must reuse:
   - `assertSameOriginProxyRequest(req.headers)` (`sec-fetch-site` + `Origin` host match),
   - `assertSafeOutboundUrl(...)` and DNS IP validation from `lib/security/ssrf.ts`,
   - Bounded redirects (maximum 3 hops, re-validating allowlist + SSRF on every redirect; never forwarding tokens across origins).
4. **Read-Only Boundary**: Online API mode is strictly read-only (commit history, branch/tag listing, commit diff, file blob). Mutating actions (stage, commit, push, branch checkout, conflict resolution) remain gated behind selecting a local folder.
5. **No Cross-User Cache Leakage**: Server-side responses for private/authenticated repositories must **not** share a global in-memory cache keyed only by repo/commit. Cache private responses in client memory only, or scope cache keys by a non-reversible digest of the user credential.
6. **Zero Secret Persistence on Server**: Client-supplied tokens for Edge remote browsing are forwarded per request in memory and never written to server logs, error payloads, or disk.

---

## 3. Architecture Overview

```mermaid
flowchart TD
    A["User opens /git/&lt;host&gt;/&lt;group&gt;/&lt;repo&gt; (no local handle)"] --> B{"Host in YGGIT_GIT_PROXY_ALLOWED_HOSTS?"}
    B -- No --> C["Local Folder Picker Only (GitLogNoRepoState)"]
    B -- Yes --> D{"User has platform token for host?"}
    D -- No --> E["GitLogNoRepoState: Select Local Folder OR Authorize &lt;host&gt; (Online Read-Only)"]
    D -- Yes --> F["EdgeDriver -&gt; Allowlisted Remote Read Endpoint"]
    F --> G["assertSameOriginProxyRequest + assertGitHostAllowed + SSRF Check"]
    G --> H{"Provider Adapter"}
    H -- GitHub --> I["services/git/remote-provider.ts (REST v3)"]
    H -- GitLab --> J["services/git/remote-gitlab-provider.ts (REST v4)"]
    I --> K["Read-Only GitLogView / GitCommitChanges / Blob"]
    J --> K
```

---

## 4. Module Design

### 4.1 Shared Allowlist Helper (`lib/git/cors-proxy.ts`)

Extract the allowlist check from `lib/git/cors-proxy.ts` into reusable exported helpers so Smart HTTP proxying and REST API read endpoints share a **single source of truth**:

- `getGitProxyAllowlistConfig(): { hosts: Set<string>; isExplicitCustom: boolean }`
- `isGitHostAllowed(host: string): boolean`
- `assertGitHostAllowed(host: string): void` (throws `GitProxyValidationError(..., 403)` when disallowed)
- `GET /api/git/remote-capabilities?host=<host>` (non-sensitive boolean check returning `{ allowed: boolean, provider: 'gitlab' | 'github' | 'unknown' }` so the UI can decide whether to show the online read-only option **without** leaking the full allowlist)

### 4.2 GitLab REST v4 Read-Only Provider (`services/git/remote-gitlab-provider.ts`)

Mirror the existing GitHub adapter contract in `services/git/remote-provider.ts` so all viewers work with zero UI changes:

| Operation                       | GitLab REST API v4 Endpoint                                                      | Mapped Output                                                         |
| ------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Project metadata                | `GET /api/v4/projects/:encodedPath`                                              | Default branch, `http_url_to_repo`, visibility                        |
| Branches                        | `GET /api/v4/projects/:id/repository/branches?per_page=100`                      | `GitBranch[]` / `GitRemoteBranch[]`                                   |
| Tags                            | `GET /api/v4/projects/:id/repository/tags?per_page=100`                          | `GitRef[]`                                                            |
| Commits (paginated / ref / sha) | `GET /api/v4/projects/:id/repository/commits?ref_name=...&per_page=...&page=...` | `GitCommit[]` (with `parents`, trailers via `parseCommitAttribution`) |
| Single commit + changed files   | `GET /api/v4/projects/:id/repository/commits/:sha` + `/diff`                     | `GitCommitChanges` (`files`, `patch`, `truncated`)                    |
| File blob at ref                | `GET /api/v4/projects/:id/repository/files/:encodedFilePath/raw?ref=:sha`        | `{ content, binary }`                                                 |

Notes:

- Authenticate with `PRIVATE-TOKEN` (for PAT) or `Authorization: Bearer <token>` (for OAuth tokens), matching `lib/git/remote-groups.ts`.
- Cap response payload sizes (e.g. truncate oversized diffs cleanly with `truncated: true`, enforce bounded blob size).
- Do not call global `fetch` with untrusted redirects; validate every redirect target against `assertGitHostAllowed` and `assertSafeOutboundUrl`.

### 4.3 Remote Read Routing & Existing APIs

Expose allowlisted read-only access cleanly without altering local CLI paths:

- Dedicated handler (e.g. `app/api/git/remote-read/route.ts` or extending `/api/git/log`, `/api/git/commit`, `/api/git/blob` when `remoteMode === 'api'`).
- Request accepts:
  - `repoUrl` (canonical HTTPS URL of the repository),
  - `action` (`log` | `commit` | `blob`),
  - action params (`branch`, `ref`, `hash`, `file`, `skip`, `take`),
  - User platform token in request header (`X-Yggit-Platform-Token` or `Authorization` — **never** in query strings).
- Server validates:
  1. `isGitProxyEnabled()` is true,
  2. `assertSameOriginProxyRequest(req.headers)`,
  3. `parseHttpsRemoteUrl(repoUrl)` -> `assertGitHostAllowed(parsed.host)`,
  4. `assertSafeOutboundUrl(apiBaseUrl)` + DNS validation,
  5. Dispatches to GitLab v4 or GitHub v3 adapter using the forwarded user token.

### 4.4 Edge Driver & Onboarding UI Integration

- **`lib/git/driver/edge-driver.ts`**:
  - When a repository has **no local directory handle** in IndexedDB, check cached `isHostAllowlisted(host)` and user credential from `lib/git/edge-platform-auth.ts`.
  - If allowlisted and authorized: call the allowlisted remote read endpoint and return a `GitLogView` flagged with `readOnlyRemote: true` (keeping the commit graph, diff viewer, and deep links working identically).
  - If unauthorized (`401`/`403`) or missing token: surface a structured error (`REMOTE_AUTH_REQUIRED`) instead of `RESOURCE_UNRESOLVED`, keeping deep-link commit/file params intact.
- **`components/git/log-page/GitLogFilePanel.tsx` (`GitLogNoRepoState`)**:
  - When `hasSharedTarget` and the target host is allowlisted:
    - Show the existing **Select workspace or `{repo}`** primary action (full read/write local access), **plus** a crisp secondary action: **`Authorize {host} (Read-only)`** (or **`Open Read-Only Online`** when already authorized).
  - When the target host is **not** allowlisted:
    - Render the exact existing local-only guidance (no remote read button shown).
  - When viewing an online read-only repo, display a compact `Read-only · Remote` badge in the header with a one-click option to attach a local folder later for edits/push.

---

## 5. Error Handling & Edge Cases

| Condition                                   | Server Status                                    | Client Behavior                                                    |
| ------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| Host not in `YGGIT_GIT_PROXY_ALLOWED_HOSTS` | `403`                                            | Hide online read option; stay on local folder guidance             |
| Missing/expired user OAuth/PAT token        | `401`                                            | Prompt user to reconnect `{host}` (OAuth / PAT)                    |
| Authenticated user lacks repo access        | `403` / `404`                                    | Show clear permission message (still allow local folder selection) |
| Rate limited (`429`)                        | `429`                                            | Show retry-after hint; preserve client-side cached commits         |
| Self-signed / private internal host         | Blocked unless `YGGIT_GIT_PROXY_ALLOW_PRIVATE=1` | Clear admin configuration hint                                     |
| Large repo commit diff (`> threshold`)      | `200` with `truncated: true`                     | Show truncated banner with link to attach local checkout           |

---

## 6. Phased Delivery Plan

- **Phase 1 — Shared Allowlist & GitLab v4 Adapter**
  - Extract `isGitHostAllowed` / `assertGitHostAllowed` from `lib/git/cors-proxy.ts`.
  - Add `/api/git/remote-capabilities` and `services/git/remote-gitlab-provider.ts` with unit tests covering pagination, diff mapping, and blob reads.
- **Phase 2 — Allowlisted Read-Only Route & Security Tests**
  - Add the read-only route enforcing same-origin, allowlist, SSRF DNS checks, cross-origin redirect rejection, and strict user token forwarding.
  - Add security unit tests verifying non-allowlisted hosts return `403` and no server admin token is ever injected for private reads.
- **Phase 3 — Edge Driver & `GitLogNoRepoState` UX**
  - Wire `REMOTE_AUTH_REQUIRED` + `readOnlyRemote` badge into `edge-driver.ts` and `GitLogFilePanel.tsx`.
  - Update all 10 locales in `lib/i18n/messages/parts/git/`.
  - Add component regression tests verifying allowlisted vs non-allowlisted host rendering and deep-link preservation.

---

## 7. Related Documents

- [Auth, RBAC, External Auth Adapters & Proxy Isolation](auth-rbac-and-proxy-isolation.md)
- [Git Platform Personal Authorization & Device Flow Architecture](git-platform-auth-management.md)
- [App Store Distribution Compliance PRD](../prd/app-store-distribution-compliance.md)
