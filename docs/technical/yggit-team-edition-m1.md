# Technical Design: Yggit Team Edition M1 (Headless `~3 MB` Node Team Server, `PostgreSQL + pgvector` & Client-Unlocked `/admin`)

> Related Docs: [Team Edition M1 PRD](../prd/yggit-team-edition-m1.md) · [Enterprise Vision PRD](../prd/yggit-enterprise-edition.md) · [Auth, RBAC & Proxy Isolation](auth-rbac-and-proxy-isolation.md) · [Git Platform Auth Architecture](git-platform-auth-management.md) · [Quick MR & Check Pipeline Architecture](quick-agent-mr-and-conflict-workflow.md)

---

## 1. Architecture Overview (Plan A: 100% Headless Team Server + Client `/admin`)

> **Login Policy:** Only **Team Edition / Team Server connections** require login (whether from an **Edge** client or a **Local / Desktop** client connected to a Team Server). Standalone Personal Local/Desktop and unconnected Edge clients never require login (see [Auth, RBAC & Proxy Isolation §1.1](auth-rbac-and-proxy-isolation.md#11-team-only-login-policy-authoritative-rule)).

By hosting `/admin` inside the Yggit Client (unlocked dynamically when the authenticated team user has `role === 'admin'`) and stripping **100% of frontend/Next.js/React assets** from the Team Server, the system achieves clean physical separation from a single TypeScript monorepo/codebase:

```mermaid
flowchart LR
    subgraph CLIENT["Yggit Client (Tauri Desktop App ~15MB / Local Web Client)"]
        GIT_LOC["Local Native Git CLI & Multi-Worktree Engine"]
        WB_UI["Git Workbench + Role-Locked Settings"]
        ADM_UI["/admin Governance UI (Unlocked when teamUser.role === 'admin')"]
        PROXY["Local Sidecar Team Bridge (Seals yggit_pat_* in local vault)"]
        WB_UI --> PROXY
        ADM_UI --> PROXY
    end

    subgraph EXT["External Coding Agents (Claude / Cursor / Codex)"]
        MCP_CLI["HTTP MCP Client (Bearer yggit_pat_*)"]
    end

    subgraph SERVER["Headless Team Server (~2-3 MB Pure Node HTTP + pg, ZERO Next.js/React)"]
        HTTP_API["Node HTTP Router: /api/team/* · /api/admin/* · /api/mcp"]
        LLM_GW["Team LLM & /v1/embeddings Gateway (AES-256-GCM Sealed Keys)"]
        SPEC["Server Specialist Runner & Hybrid Memory Recall"]
        HTTP_API --> LLM_GW
        HTTP_API --> SPEC
    end

    subgraph DB["PostgreSQL 16/17 + pgvector"]
        REL["Multi-Tenant Tables: team_users · PATs · user_threads · user_credentials · team_kv_configs"]
        VEC["HNSW Vector + FTS: team_episodic_memories · team_mr_knowledge · team_knowledge_chunks"]
    end

    PROXY -->|HTTP/HTTPS Bearer Auth| HTTP_API
    MCP_CLI -->|HTTP/HTTPS Bearer Auth| HTTP_API
    SERVER -->|Async pg Pool| DB
```

---

## 2. Build & Dependency Separation (`build:app` vs `build:server`)

Because Team Server does **not** run Next.js or serve React bundles, `build:server` bypasses `next build` completely and bundles a pure Node.js server entrypoint via `esbuild` / `tsup`:

| Artifact                                  | Build Command                                               | Included Runtime Dependencies                                                                                | Excluded Bloat                                                                                                        | Resulting Size & Memory                              |
| :---------------------------------------- | :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------- |
| **Yggit Client (`build:app`)**            | `pnpm build:app` (Next Standalone + Tauri)                  | Next UI, Monaco, Shiki, local Git services, `/admin` UI views, Team Client Bridge                            | **`pg` driver (0 KB)**, `services/team-server/*`, `287 MB` `onnxruntime-node`, `17 MB` `sharp`                        | Unchanged slim Desktop App                           |
| **Headless Team Server (`build:server`)** | `pnpm build:server` (`scripts/build/build-team-server.mjs`) | Pure Node `node:http`, `node:crypto`, shared pure `lib/` validators/redaction/schemas, **`pg` (`< 500 KB`)** | **Next.js, React, Monaco (102M), Shiki, isomorphic-git, ONNX/Transformers (557M), Sharp (17M) -> ~700+ MB excluded!** | **`~2–3 MB` total**, `< 100ms` boot, `~35–50 MB` RSS |

- **Flexible Deployment Targets from the Same `< 1–2 MB` Single-File Bundle**:
  1. **Direct Node Execution**: `DATABASE_URL="postgres://..." node dist-team-server/yggit-team-server.mjs --port 9009` (`esbuild` bundles pure-JS `pg` directly with `pg-native` externalized so zero `node_modules` installation is needed on the target host)
  2. **Lightweight NPM Package** _(optional)_: `npx @yggit/team-server --port 9009`
  3. **Docker Compose**: `Dockerfile.team` (`node:24-bookworm-slim` + `git`) paired with `pgvector/pgvector:pg17` in `docker-compose.team.yml`.
- **Vault Key Sentinel (`vault_key_check`)**:
  - Team Server seals upstream API keys and OAuth secrets using `YGGIT_CREDENTIAL_ENCRYPTION_KEY` (or `${YGGIT_DATA_DIR}/credential.key` persisted with `0600` mode) and stores an encrypted sentinel in `team_kv_configs`. On restart, if a container loses its encryption key, startup immediately logs an explicit English diagnostic.

---

## 3. Day-0 Secure Bootstrap & Headless Auth Protocol

### 3.1 Anti-Hijack Day-0 Bootstrap (`Setup Token`)

Because there is no unauthenticated web `/setup` page exposed to opportunistic browsers:

1. On startup, Team Server checks `SELECT COUNT(*) FROM team_users`:
   - If `0` users exist and `YGGIT_ADMIN_USERNAME` + `YGGIT_ADMIN_PASSWORD` env vars are provided, it seeds the initial `admin` user idempotently.
   - Otherwise, it generates a 256-bit one-time `setupToken` (`yggit_setup_<random>`), holds its SHA-256 hash in memory, prints it prominently to stdout logs, and writes it with `0600` permissions to `${YGGIT_DATA_DIR}/bootstrap-setup-token.txt`.
2. **`GET /api/team/health`** (public metadata):
   ```json
   {
     "ok": true,
     "service": "yggit-team-server",
     "version": "0.1.0",
     "needsSetup": true,
     "authModes": ["password", "signet", "external-headers", "external-webhook"]
   }
   ```
3. **`POST /api/team/bootstrap-admin`**:
   - Accepts `{ setupToken, username, displayName, password }` from Yggit Client's inline **Initialize Team Server** dialog.
   - Verifies `setupToken` in constant time inside a serializable Postgres transaction (`COUNT(*) = 0`), creates the `admin` user, deletes `bootstrap-setup-token.txt`, clears the in-memory hash, and returns an initial `yggit_pat_*` client binding token!

### 3.2 Authentication & SSO Browser Handoff (Zero React Required)

1. **Password Login from Client (`POST /api/team/auth/login`)**:
   - Verifies `scrypt` password hash against `team_users`, issues a scoped `yggit_pat_*` token (`scopes: ["client:bind","mcp:read","mcp:specialist"]`) directly to the Client, which seals it in local `credential-vault.ts`.
2. **Browser SSO Handoff (`GET /api/team/auth/sso/start?callbackPort=<localPort>&state=<nonce>`)**:
   - Redirects system browser to Signet / OIDC / External SSO provider.
   - On `/api/team/auth/sso/callback`, issues a short-lived 60-second one-time `exchangeCode` and returns a **20-line static HTML response** (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`) that redirects to `http://127.0.0.1:<callbackPort>/api/team/client/sso-complete?code=<exchangeCode>&state=<nonce>` (with a fallback one-click copy code if using a remote web client).
3. **External Coding Agent Personal Tokens (`yggit_pat_*`)**:
   - Members manage named tokens via `GET/POST/DELETE /api/team/tokens` from Client Settings and distribute `http(s)://<team-host>/api/mcp` (`Authorization: Bearer yggit_pat_...`) to Claude Code, Cursor, Codex, and Antigravity using the existing `skill-distributor.ts` engine!

---

## 4. `PostgreSQL + pgvector` Schema & Hybrid Retrieval Engine

### 4.1 Relational Multi-Tenant Schema (`services/team-server/schema.ts`)

1. **`team_users`**: `id`, `username` (`UNIQUE`), `display_name`, `password_hash`, `role` (`'admin' | 'developer' | 'viewer'`), `permissions` (`JSONB`), `disabled`, `source`, `created_at`, `updated_at`.
2. **`team_groups` & `team_user_groups`**: `team_groups` (`id`, `name UNIQUE`, `description`, `created_at`, `updated_at`) and many-to-many membership join table `team_user_groups` (`(user_id, group_id)` composite PK with `ON DELETE CASCADE` on both FKs), managed via `GET/POST/PATCH/DELETE /api/admin/groups` and exposed as `groupIds` on `TeamUserSummary`.
3. **`personal_access_tokens`**: `id`, `user_id` (`REFERENCES team_users ON DELETE CASCADE`), `name`, `token_prefix`, `token_sha256` (`UNIQUE`), `scopes` (`JSONB`), `last_used_at`, `expires_at`, `created_at`.
4. **`user_agent_threads`**: `(user_id, project_key, thread_id)` composite PK, `title`, `messages` (`JSONB`), `updated_at` — strict per-user conversation isolation.
5. **`user_platform_credentials`**: `(user_id, origin)` composite PK, `provider`, `username`, `auth_method`, `sealed_secret` (AES-256-GCM bound to AAD `uid + origin`), `expires_at`, `updated_at`.
6. **`team_kv_configs`**: `config_key` PK (`'llm_gateway' | 'oauth_providers' | 'governance_bundle' | 'mr_check_rules'`), `payload` (`JSONB` with upstream API keys & OAuth secrets AES-256-GCM sealed), `updated_by`, `updated_at`.

### 4.2 Dynamic `pgvector` HNSW + Full-Text Hybrid Tables

Enabled automatically via `CREATE EXTENSION IF NOT EXISTS vector;`:

1. **`team_episodic_memories`**: stores redacted conflict-resolution patterns, rollback lessons, and troubleshooting episodes (`repo_identity`, `kind`, `title`, `summary`, `touched_paths TEXT[]`, `fts tsvector`, `embedding vector(1536)` with HNSW cosine index + GIN FTS index).
2. **`team_mr_knowledge`**: archives semantic summaries of merged/submitted MRs & PRs (`repo_identity`, `mr_number`, `source_branch`, `target_branch`, `title`, `digest`, `touched_paths TEXT[]`, `fts tsvector`, `embedding vector(1536)`).
3. **`team_knowledge_chunks`**: stores chunked team architecture specs & custom SOP documents uploaded via Client `/admin` (`doc_id`, `repo_scope`, `heading`, `content`, `fts tsvector`, `embedding vector(1536)`).

- **Configurable Vector Dimensions (`768` / `1024` / `1536` / `3072`)**:
  - Default vector dimension is `1536` (matching `text-embedding-3-small`), configurable via `YGGIT_EMBEDDING_DIM` or `/admin/models` (e.g. `1024` for `bge-m3`, `768` for `nomic-embed-text`). Switching dimensions automatically alters `vector(<dim>)` and rebuilds HNSW indexes.
- **Hybrid Reciprocal Rank Fusion (RRF)**:
  - Combines HNSW cosine similarity (`embedding <=> $1`) and Postgres `ts_rank_cd(fts, plainto_tsquery('simple', $2))` + `touched_paths && $3` boost in a single SQL CTE.
  - Gracefully falls back to `tsvector` + `touched_paths` ranking whenever no `/v1/embeddings` model is configured yet.
- **Remote Team MCP vs Local Sidecar MCP Split (M1)**:
  - Remote `POST /api/mcp` on Team Server exposes `repoIdentity`-scoped team brain tools (`yggit_recall_team_memory`, `yggit_record_team_memory`, `yggit_search_team_mr_knowledge`, `yggit_report_team_branch_activity`, `yggit_get_team_branch_activity`, `yggit_get_team_governance`) that never assume access to a developer laptop's local filesystem path; local worktree filesystem tools run on the developer's local Sidecar `/api/mcp` while transparently querying the bound Team Server.

---

## 5. Headless Team Server API Surface & Client Integration

### 5.1 Headless Team Server Endpoints (`services/team-server/router.ts`)

| Endpoint                                         | Required Scope / Role       | Purpose                                                                                                                                                      |
| :----------------------------------------------- | :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/team/health`                           | Public                      | Liveness, version, `needsSetup`, and supported SSO modes                                                                                                     |
| `POST /api/team/bootstrap-admin`                 | One-time `setupToken`       | Day-0 first `admin` creation & initial binding token issuance                                                                                                |
| `POST /api/team/auth/login` & `/sso/*`           | Public                      | Password / SSO login returning `yggit_pat_*` binding token                                                                                                   |
| `GET /api/team/bootstrap`                        | Authenticated (`repo:read`) | Returns current `user`, `role`, sanitized team model list, public team OAuth `ManagedOAuthProviderDefinition[]`, and read-only governance + `mr-check-rules` |
| `GET/POST/DELETE /api/team/tokens`               | Authenticated               | Self-service Personal Agent Token (`yggit_pat_*`) CRUD for caller `user_id`                                                                                  |
| `POST /api/team/llm/completions` & `/embeddings` | Authenticated (`agent:use`) | Proxies chat/tool completions & embeddings through sealed Team AI Gateway                                                                                    |
| `POST /api/team/memory/query` & `/record`        | Authenticated (`agent:use`) | Hybrid `pgvector` + FTS recall & redacted episode ingestion                                                                                                  |
| `POST /api/mcp`                                  | Bearer `yggit_pat_*`        | Team-aware MCP endpoint for external coding Agents (peer activity, hybrid memory recall, specialist advice)                                                  |
| `GET/POST/PATCH/DELETE /api/admin/users`         | **`admin` (`team:manage`)** | Team user & SSO configuration CRUD                                                                                                                           |
| `GET/POST/DELETE /api/admin/models`              | **`admin` (`team:manage`)** | Team Chat, Specialist & Embedding gateway CRUD (seals keys)                                                                                                  |
| `GET/POST/DELETE /api/admin/oauth-providers`     | **`admin` (`team:manage`)** | Team GitHub/GitLab/self-hosted OAuth `Client ID` & sealed `Client Secret` CRUD                                                                               |
| `GET/POST /api/admin/governance` & `/knowledge`  | **`admin` (`team:manage`)** | Team Skills, client guard locks, `MrCustomCheckRule[]`, and `pgvector` doc chunk indexing                                                                    |

### 5.2 Client-Side Team Binding & Role-Unlocked `/admin`

1. **Client Team Connection Manager (`services/team/client-binding.ts` & `/settings/team`)**:
   - Local Desktop Sidecar stores `{ serverOrigin, user }` metadata and seals the `yggit_pat_*` token in `~/.yggit/` via `credential-vault.ts`.
   - When connected:
     - Local `callServerLlmStep`, `composeCommitMessageWithAi`, `composeMergeRequestWithAi`, and `runSpecialistAgent` route LLM calls through `${serverOrigin}/api/team/llm/completions` and enrich context via `${serverOrigin}/api/team/memory/query`!
     - `GET /api/team/bootstrap` hydrates `ManagedOAuthProviderDefinition[]` (`source: 'team'`) into `/settings/auth` and locks personal model/rule editors for non-admins.
2. **Client `/admin` Console (`components/admin/*`)**:
   - Visible in Client navigation whenever standalone local admin OR `teamBinding.user.role === 'admin'`.
   - Modular panels (`<= 600 LOC` each): `AdminUsersPanel`, `AdminModelsPanel`, `AdminOAuthProvidersPanel`, `AdminGovernancePanel` — backed by the local Team Bridge forwarding `/api/admin/*` requests to `serverOrigin`.

---

## 6. Staged Implementation Roadmap

1. **Stage 1 — Headless Team Server Core & `PostgreSQL + pgvector` (`services/team-server/*` + `pnpm build:server`)**:
   - Add pure-JS `pg`, implement `services/team-server/` (`node:http` router, Postgres auto-migrations + `pgvector` HNSW tables, Day-0 `Setup Token` bootstrap, `yggit_pat_*` auth, `/api/admin/*`, `/api/team/*`, and `esbuild` bundler emitting the `~2–3 MB` standalone `dist-team-server/index.mjs` + `Dockerfile.team` & `docker-compose.team.yml`).
   - Ensure `pnpm build:app` excludes `pg` and `services/team-server/*` completely.
2. **Stage 2 — Client Team Connection Bridge & Member Convergence**:
   - Implement `services/team/client-binding.ts`, Client **"Connect to Team Server"** + Day-0 Bootstrap modal + Personal Agent Token (`yggit_pat_*`) card, LLM/Memory proxy routing to Team Server, team OAuth `Client ID` hydration, and non-admin settings read-only lock.
3. **Stage 3 — Client-Embedded 4-Section `/admin` Console**:
   - Expand `AdminSideNav.tsx` and build `AdminModelsPanel.tsx`, `AdminOAuthProvidersPanel.tsx`, and `AdminGovernancePanel.tsx` (`<= 600 LOC` per file, full `lib/i18n/` support), unlocked automatically when `teamBinding.user.role === 'admin'`.
4. **Stage 4 — Hybrid `pgvector` Memory Integration & External Agent Team MCP Distribution**:
   - Connect Conflict/MR Specialist & Yggi Agent runs to `team_episodic_memories` / `team_mr_knowledge` / `team_knowledge_chunks` hybrid recall, and allow one-click MCP distribution of `http(s)://<team-server>/api/mcp` (`Bearer yggit_pat_*`) to local external coding Agents.
