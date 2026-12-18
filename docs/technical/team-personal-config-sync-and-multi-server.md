# Technical Design: Workspace-Isolated User Config Sync (Phase 1) & Multi-Team Server Switching (Phase 2)

> Related Docs: [Team User Config & Multi-Server PRD](../prd/team-personal-config-sync-and-multi-server.md) · [Team Edition M1 Architecture](yggit-team-edition-m1.md) · [Git Platform Auth Architecture](git-platform-auth-management.md) · [docs/README.md](../README.md)

---

## 1. Architecture Overview & Strict Isolation Model

To enforce hard boundaries between **Pure Personal (Local Device)** and **Team-Scoped Personal Configs**—and prepare cleanly for connecting one client to multiple Team Servers—the client introduces an explicit active **Workspace Scope Key**:

- `'personal'`: Standalone local device workspace (no Team Server network calls, reads/writes only local personal stores).
- `'team:<profileId>'`: Connected to a specific Team Server entry (`serverOrigin` + `userId`). All syncable personal configs read/write against that server (`user_kv_configs` / `user_platform_credentials`) with an isolated per-profile local cache namespace (`yggit.ws.<hash>`).

```mermaid
flowchart TB
    subgraph HEADER["WorkspaceHeader Dropdown + /settings/team"]
        SW["Active Workspace Switcher ('personal' | profileId[])"]
    end

    subgraph STORE_ROUTER["Client Scoped Storage Router"]
        DISP["dispatchTeamBindingUpdated() + Storage Subscribers"]
        SCOPE{"Active Scope?"}
    end

    subgraph LOCAL["Local Standalone Stores (Pure Personal)"]
        L_PREF["localStorage: system-prompts · menus · theme/locale"]
        L_IDB["IndexedDB / Local Vault: mcp · skills · models · auth"]
    end

    subgraph TEAM_PROXY["Team Client Bridge (/api/team/proxy/*)"]
        P_CACHE["Namespaced Cache per (serverOrigin, userId)"]
        P_AUTH["Unsealed PAT Bearer Injection"]
    end

    subgraph SERVERS["Multiple Headless Team Servers (Phase 2)"]
        TS1["Team Server A (PostgreSQL: user_kv_configs + user_platform_credentials)"]
        TS2["Team Server B (PostgreSQL: user_kv_configs + user_platform_credentials)"]
    end

    SW --> SCOPE
    SCOPE -->|"personal"| LOCAL
    SCOPE -->|"team:profile_a"| TEAM_PROXY --> TS1
    SCOPE -->|"team:profile_b"| TEAM_PROXY --> TS2
    TEAM_PROXY <--> P_CACHE
    SW --> DISP
```

---

## 2. Phase 1: Persistent User Config Storage on Team Server

### 2.1 PostgreSQL Schema (`services/team-server/db.ts`)

Add an idempotent per-user KV table inside `runTeamMigrations`:

```sql
CREATE TABLE IF NOT EXISTS user_kv_configs (
  user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
  config_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, config_key)
);
CREATE INDEX IF NOT EXISTS idx_user_kv_configs_user ON user_kv_configs (user_id);
```

Supported `config_key` whitelist (reject unknown keys with `400` to keep server storage bounded and clean):

| `config_key`        | Stored Contents                                                                                                      | Secret Sealing Strategy                                                                                                                                 |
| :------------------ | :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `'general_prefs'`   | Theme, locale, branch hover spotlight preferences                                                                    | None                                                                                                                                                    |
| `'system_prompts'`  | Custom prompts + active prompt selection                                                                             | None                                                                                                                                                    |
| `'context_menus'`   | Quick actions, group ordering/visibility, custom menu actions, safety flags                                          | None                                                                                                                                                    |
| `'mcp_servers'`     | User HTTP MCP server definitions (`id`, `name`, `url`, `enabled`, `tools`, `hasAuthToken`)                           | Any `auth.token` sealed in companion `sealed_secrets` map (`AAD = yggit:user-kv:${userId}:mcp_servers:${serverId}`), stripped from plain JSON responses |
| `'personal_models'` | User LLM channels (only writable/returned when `lockPersonalModels === false` or admin override permitted)           | `apiKey` sealed via `sealTeamSecret` (`AAD = yggit:user-kv:${userId}:personal_models:${profileId}`), returning `hasApiKey: true` only                   |
| `'personal_skills'` | User-authored or user-imported GitHub `SKILL.md` entries & dismissed preset IDs (when `lockPersonalRules === false`) | Optional GitHub token sealed if persisted; prefer ephemeral import                                                                                      |
| `'workdesk_rules'`  | Watch rule settings & repo-identity marks (keyed by `repoIdentity`, **strictly omitting local filesystem paths**)    | None                                                                                                                                                    |

> Note: Personal GitHub/GitLab OAuth & PAT bindings continue using the dedicated **`user_platform_credentials`** table already provisioned in `services/team-server/db.ts` and exposed at `/api/team/credentials` in `services/team-server/router.ts`.

### 2.2 Team Server Endpoints (`services/team-server/router.ts`)

1. **`GET /api/team/bootstrap`**:
   - Extended response (`TeamBootstrapPayload`) optionally includes `userConfigs: Record<string, { payload: unknown; version: number; updatedAt: string }>` and sanitized `platformCredentialsSummary` (list of authorized `{ origin, provider, username, authMethod }` without plaintext tokens) so a single bootstrap call hydrates the entire client upon login or device switch!
2. **`GET /api/team/user-configs`**:
   - Authenticated Bearer endpoint returning all `user_kv_configs` rows for `caller.id` (or filtered by `?keys=prompts,menus`). Secrets stripped, `hasSecret` / `hasApiKey` booleans hydrated.
3. **`PUT /api/team/user-configs/:key`**:
   - Validates `:key` against `ALLOWED_USER_CONFIG_KEYS` and payload size (`<= 512 KB`).
   - Supports optional `expectedVersion` optimistic check (returns `409 Conflict` with latest server state if stale, or unconditional upsert when omitted).
   - Seals sensitive subfields (`apiKey`, `authToken`) with `sealTeamSecret` before persisting; retains existing sealed blob if client sends sentinel `KEEP_EXISTING` on metadata-only edits.
4. **`DELETE /api/team/user-configs/:key`**:
   - Resets that module's server config back to defaults for `caller.id`.
5. **Client Bridge Proxy (`/api/team/proxy/[...slug]`)**:
   - Existing sidecar proxy `forwardAuthenticatedTeamRequest` already forwards `GET/POST/PUT/DELETE` `/api/team/*` with the user's unsealed `yggit_pat_*`. Ensure `PUT` is forwarded cleanly alongside `GET/POST/PATCH/DELETE` and `lib/auth/policy.ts` / `lib/security/same-origin.ts` allowlist covers `/api/team/proxy/team/user-configs`.

### 2.3 Client Scoped Storage Adapter Refactoring

Create a small shared helper module `lib/team/scoped-user-config.ts` (`<= 250` LOC) consumed by client config modules:

- Tracks current runtime workspace state synced from `useTeamClientBinding` / `/api/team/client` snapshot:
  - `activeScope`: `{ kind: 'personal' } | { kind: 'team'; scopeKey: string; serverOrigin: string; userId: string }`.
- **When `kind === 'personal'`**:
  - Each module (`lib/agent/system-prompts.ts`, `lib/git/context-menu-config.ts`, `lib/mcp/storage.ts`, `lib/skills/storage.ts`, `app/api/git/agent/profiles/route.ts`, `lib/git/platform-auth-registry.ts`, `lib/workdesk/`) reads and writes ONLY its original standalone local storage (`localStorage` / `IndexedDB` / `DATA_DIR/*.json`).
- **When `kind === 'team'`**:
  - Modules read from the Team Server snapshot hydrated during `bootstrap` / `sync` (cached cleanly under `yggit.team-cache.<scopeKey>.<configKey>` so synchronous hooks like `getSystemPromptById` render without flicker).
  - Writes issue `PUT /api/team/proxy/team/user-configs/<key>` (updating the team-namespaced cache immediately and dispatching listeners).
  - **Strict Isolation Rule**: Switching between `'personal'` and `'team:<scopeKey>'` MUST NOT copy or fall back between local personal data and team data. Every store module subscribes to `YGGIT_TEAM_BINDING_UPDATED_EVENT` (`yggit:team_binding_updated`) so switching views immediately updates every open Settings panel and Workbench component cleanly.
- **Git Credentials Sync Hook**:
  - When `kind === 'team'` and the user completes GitHub/GitLab Device Flow OAuth or saves a personal PAT in `/settings/auth`, the client persists the credential to `/api/team/proxy/team/credentials` (encrypted in `user_platform_credentials`) rather than local personal `git-auth-vault`.

---

## 3. Phase 2: Multi-Team Server Registry & Fast Switching

### 3.1 Upgrade Binding File Format (`v1` -> `v2`)

Upgrade `PersistedClientBindingFile` in `services/team/client-binding.ts` with transparent automatic migration on read:

```ts
export interface PersistedTeamProfileRecord {
  id: string // e.g. 'srv_<hash>' or uuid
  label: string // User-defined alias (e.g. 'Company Core Team')
  serverOrigin: string // Normalized origin (http://localhost:9010)
  sealedToken?: SealedTeamSecret | null
  snapshot?: TeamBootstrapPayload | null
  lastSyncedAt: number
}

export interface PersistedClientBindingFileV2 {
  v: 2
  activeProfileId: string | null // null => Personal Workspace; string => active Team profile ID
  profiles: PersistedTeamProfileRecord[]
}
```

- **Zero-Downtime Migration (`readPersistedBinding`)**:
  - If file on disk has `v === 1`: wrap `{ serverOrigin, sealedToken, snapshot, lastSyncedAt }` into a single `PersistedTeamProfileRecord` (`id: deriveProfileId(v1.serverOrigin)`, `label: new URL(v1.serverOrigin).host`), set `activeProfileId = v1.paused ? null : id`, persist atomically as `v: 2`!
- **`ClientTeamBindingStatus` Extension**:
  ```ts
  export interface TeamProfileListItem {
    id: string
    label: string
    serverOrigin: string
    hasToken: boolean
    user?: TeamUserSummary | null
    lastSyncedAt?: number
  }

  export interface ClientTeamBindingStatus {
    connected: boolean
    paused?: boolean // True when activeProfileId === null and profiles.length > 0
    activeProfileId?: string | null
    activeProfileLabel?: string
    profiles?: TeamProfileListItem[]
    // Existing fields kept intact for full backward compatibility:
    serverOrigin?: string
    user?: TeamUserSummary | null
    savedUser?: TeamUserSummary | null
    llmGateway?: TeamLlmGatewayPublicConfig | null
    oauthProviders?: ManagedOAuthProviderDefinition[]
    governance?: TeamGovernanceBundle | null
    lastSyncedAt?: number
    syncError?: string
  }
  ```

### 3.2 Switching Engine (`services/team/client-binding.ts` & `/api/team/client`)

Add clean profile management actions to `POST /api/team/client`:

- `action: 'switch'` (`{ targetProfileId: string | 'personal' }`):
  - If `'personal'`: sets `activeProfileId = null`, saves immediately, returns `{ connected: false, paused: profiles.length > 0, profiles }`.
  - If `<profileId>`: looks up `profiles.find(p => p.id === profileId)`.
    - If `!profile.sealedToken`: returns `{ code: 'AUTH_REQUIRED', serverOrigin, profileId }` or throws clear re-login prompt scoped ONLY to that profile.
    - Fetches fresh `fetchBootstrapWithToken(profile.serverOrigin, unsealedToken)` (including `userConfigs`), updates `snapshot`, sets `activeProfileId = profileId`, saves atomically, and returns active connected status!
- `action: 'rename-profile'` (`{ profileId, label }`): updates user-friendly team label.
- `action: 'logout-profile'` (`{ profileId }`): nulls `sealedToken` and `snapshot` for that specific profile (leaving other teams and Personal Workspace untouched; switches `activeProfileId = null` if logging out the active team).
- `DELETE /api/team/client?profileId=...`: removes a specific Team Server entry (or clears all if omitted).

### 3.3 UI & Navigation Updates

1. **`WorkspaceHeader.tsx` Unified Dropdown**:
   - Lists `个人工作区 (Personal Workspace)` + every saved `profiles` item as a `Menu.RadioGroup` / single-click switcher inside `[data-testid="header-user-menu-trigger"]`.
   - Clicking a Team item with valid saved credentials activates it in 1 click; clicking one whose token expired redirects cleanly to `/login?profileId=<id>` or opens inline re-auth on `/local/settings/team`.
   - Shows contextual actions below: `设置` (`handleOpenSettings`), `管理团队连接` (`/settings/team` if multiple servers), and `退出当前团队` (when a Team profile is active).
2. **`/local/settings/team` (`TeamConnectionSettingsCard.tsx` refactored into modular subcomponents)**:
   - List card showing `Personal Workspace` + saved Team Servers (status badge, user `@username · role`, label edit, Sync, Activate/Switch, Logout, Remove).
   - `+ 添加团队服务` button navigates cleanly to `/local/settings/team/new` (reusing the exact Probe -> Setup Admin / Login / PAT form pattern).
   - Respects `<600–800` LOC limit by decomposing list vs add-connection editor (`TeamProfileEditor.tsx`).

---

## 4. Security, Failure Modes & Testing Plan

1. **Token Isolation**: `resolveUnsealedTeamBindingAuth` binds crypto AAD to `serverOrigin` AND verifies `activeProfileId` before forwarding any `/api/team/proxy/*` call; Team Server A tokens can never be sent to Team Server B.
2. **Stale/Conflict Config Protection**: `PUT /api/team/user-configs/:key` prevents silent overwrites of device-local settings (`permissions`, `storage`) and returns structured errors if offline.
3. **Zero Client `pg` Coupling**: All Postgres migrations and queries live strictly inside `services/team-server/` so `pnpm build:app` stays `pg`-free.
4. **Automated Test Matrix**:
   - `services/team-server`: unit/integration tests for `user_kv_configs` CRUD, secret sealing/unsealing round-trips, `user_id` isolation (User A cannot read/write User B configs), and `version` tracking.
   - `services/team/client-binding`: unit tests for `v1 -> v2` migration, multi-server switch (`Personal <-> Team A <-> Team B`), scoped storage isolation verification (modifying Prompts/Menus/MCP under Team A leaves Personal and Team B completely untouched), and single-profile logout isolation.
   - UI tests (`Jest` + `jsdom`): multi-server dropdown switching in `WorkspaceHeader` and `/settings/team` list + add flow.
