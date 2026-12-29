# Technical Design: Auth, RBAC, External Auth Adapters & Proxy Isolation

## 1. Security Model, Login Policy & Deployment Posture

### 1.1 Team-Only Login Policy (Authoritative Rule)

Authentication is **required ONLY when operating in Team mode / connected to a Team Server**:

| Client Mode / Scenario                                  | Connected to Team Server? | Login Required? | Notes                                                                                     |
| ------------------------------------------------------- | ------------------------- | --------------- | ----------------------------------------------------------------------------------------- |
| Pure Personal Local / Desktop (`local` / `app`)         | No                        | **No**          | Zero-login local experience; never gate local repo picking, Git reads, or writes on auth. |
| Pure Browser Edge (`edge` / hosted public demo)         | No                        | **No**          | Zero-login browser experience using local directory handles or read-only remote browsing. |
| Edge Client connecting to Team Server                   | **Yes**                   | **Yes**         | Authenticate against the bound Team Server to access team memory, sync, and governance.   |
| Local / Desktop Client connecting to Team Server        | **Yes**                   | **Yes**         | Authenticate against the bound Team Server (e.g. session / `yggit_pat_*` Bearer token).   |
| Explicit Self-Hosted Override (`YGGIT_AUTH_REQUIRED=1`) | Any                       | **Yes**         | Opt-in operator override only; never enabled by default for personal/local clients.       |

> **Implementation Behavior:** When no Team Server is actively bound (and `YGGIT_AUTH_REQUIRED !== '1'`), both Personal Local/Desktop (`/local/*`) and unconnected Edge (`/git`) routes bypass the local SQLite login wall in `lib/auth/service.ts` while still resolving signed-in user identity (so logged-in sessions continue showing the username, and unauthenticated users seamlessly use local mode). `/api/auth/*` management routes and `/admin` remain strictly protected.

### 1.2 Hosted Demo vs Private / Self-Hosted Posture

Yggit applies separate defaults for the **hosted public Demo** vs **self-hosted / private deployments**:

| Dimension                                                    | Hosted Public Demo (`remote` / Vercel)                                                                                                               | Private / Self-Hosted (`server` / `local`)                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login Gate (`YGGIT_AUTH_REQUIRED`)                           | **OFF by default** so visitors can explore immediately                                                                                               | **OFF by default for Personal Local/Desktop**; **ON only for Team Server connections** (or explicit `YGGIT_AUTH_REQUIRED=1` self-hosted override)                                                                                                                                         |
| Git Smart HTTP Proxy Hosts (`YGGIT_GIT_PROXY_ALLOWED_HOSTS`) | **Default open-source allowlist** (`github.com`, `gitlab.com`, `bitbucket.org`, `codeberg.org`, `gitee.com`)                                         | Same default allowlist; private/LAN targets allowed **only** for hosts explicitly listed in `YGGIT_GIT_PROXY_ALLOWED_HOSTS`                                                                                                                                                               |
| Private Repositories via `/api/git-proxy`                    | **Blocked by default** (`YGGIT_GIT_PROXY_ALLOW_PRIVATE` unset): probes unauthenticated `git-upload-pack` and rejects `401`/`403`/`404` private repos | **Allowed** (or gated by `YGGIT_GIT_PROXY_ALLOW_PRIVATE=0`)                                                                                                                                                                                                                               |
| SSRF / Socket Pinning                                        | Blocks private/loopback/metadata IPs + non-`443` ports + pins validated DNS IPs onto socket `lookup`                                                 | Blocks loopback (`127.0.0.0/8`, `::1`, `localhost`) and unlisted LAN IPs by default in **both** `local` and desktop `app` modes (opt in via `YGGIT_OUTBOUND_ALLOWED_HOSTS` / `YGGIT_ALLOW_PRIVATE_NETWORK=1`; local Ollama `:11434` remains scoped-open unless `YGGIT_ALLOW_LOCAL_LLM=0`) |

---

## 2. Authentication & Pluggable External Adapter Architecture

All session & RBAC logic lives cleanly under `lib/auth/`:

- `lib/auth/types.ts`: roles (`admin`, `developer`, `viewer`), permissions (`repo:read`, `repo:write`, `proxy:use`, `agent:use`, `settings:read`, `users:manage`).
- `lib/auth/policy.ts`: maps every `defineApiRoute(policyId, ...)` route policy ID and `proxy:git` to its required permission.
- `lib/auth/session-cookie.ts`: edge-compatible Web Crypto `HMAC-SHA256` signed session cookie (`yggit_session`) checked in `proxy.ts` when `YGGIT_AUTH_REQUIRED=1`.
- `lib/auth/sqlite-store.ts`: Node built-in `node:sqlite` (`DatabaseSync`) persistence under `YGGIT_DATA_DIR/auth/auth.db` for users, `scrypt` password hashes, sessions, and runtime auth config.
- `lib/auth/env-admin.ts`: stateless Edge administrator confirmation via environment variables (`YGGIT_ADMIN_USERS`, `YGGIT_ADMIN_USERNAME`/`ACCESS_USERNAME`, `YGGIT_ADMIN_EMAIL`/`ACCESS_EMAIL`, and optional `YGGIT_ADMIN_PASSWORD`/`ACCESS_PASSWORD`). Edge (`remote`/`cloud`) skips `/setup` entirely and elevates matching Signet identities or verifies env admin credentials directly with HMAC session cookies (`yggit_session`).
- `lib/auth/signet.ts`: integrates the Signet (`vercel-2fa`) third-party 2FA SSO protocol (`/api/auth/signet/start` + `/api/auth/signet/callback` + `POST <SIGNET_ORIGIN>/api/auth/verify`), validating SSRF-safe origins and signed CSRF state cookies while mapping verified identities into SQLite RBAC or stateless Cloud/Edge sessions.
- `lib/auth/service.ts`: unified resolver supporting interchangeable flows:
  1. **`builtin` / `env`**: Yggit SQLite user management (`/setup`, `/login`, `/settings/users`) for disk deployments, and zero-setup env-configured administrators (`/login`) for stateless Edge deployments.
  2. **`signet` (`vercel-2fa`)**: Third-party 2FA login via `SIGNET_ORIGIN` (`https://vercel-2fa.vercel.app` by default, enabled unless `ENABLE_SIGNET_LOGIN=0`), promoting identities listed in `YGGIT_ADMIN_USERS` / `ACCESS_USERNAME` / `ACCESS_EMAIL` to `admin`.
  3. **`external-headers`**: Reverse-proxy/gateway identity injection (`X-Auth-User`, `X-Auth-Name`, `X-Auth-Roles`) verified via constant-time shared secret (`YGGIT_AUTH_TRUSTED_SECRET`).
  4. **`external-webhook`**: Delegates session/token introspection to an external verification URL (`YGGIT_AUTH_WEBHOOK_URL`) validated via `assertSafeOutboundUrl(..., { failClosedDns: true })`.

---

## 3. Request Enforcement Gates

1. **Page SSR & Edge Route Gates**:
   - `proxy.ts` redirects unauthenticated requests when `YGGIT_AUTH_REQUIRED=1`.
   - `app/(workspace)/layout.tsx` calls `getServerAuthSession()` and `getClientTeamBindingStatus()` on every workspace render. When a Team Server is actively bound and unauthenticated (or `YGGIT_AUTH_REQUIRED=1` and unauthenticated), it redirects immediately to `/login?next=...` before rendering any GitLog/Workdesk content.
2. **Backend API Gate**:
   - `initializer/controller.ts` runs `assertSameOriginApiRequest(request)` (blocks cross-site CSRF mutations and pins loopback `Host` in desktop `app` mode against DNS rebinding) and `assertAuthorizedRequest(request, policyId)` before every route handler.
3. **Git Smart HTTP CORS Proxy Gate**:
   - `app/api/git-proxy/[...target]/route.ts` enforces `assertAuthorizedRequest(req, 'proxy:git')` alongside `assertSameOriginProxyRequest` and SSRF/allowlist validation.
4. **Outbound Proxies, Git Remotes & Desktop App Isolation**:
   - `lib/security/outbound-http.ts`: DNS-pinned `http`/`https` client with `redirect: 'error'`, header stripping (`Host`/`Cookie`/`X-Forwarded-*`), and bounded response buffers shared across `/api/mcp/oauth/token`, `/api/git/agent/gateway`, and `/api/git/agent/models`.
   - `services/git/remotes.ts` & `services/git/projects.ts`: reject `ext::`/`fd::` Git transports, `-` option injection, path traversal on clone target directories, and SSRF remote URLs.
   - `electron/main.cjs`: denies arbitrary OS permission prompts, validates `http:`/`https:` schemes before `shell.openExternal`, and blocks `will-navigate` / `will-redirect` transitions outside `ROOT_URL` origin.
