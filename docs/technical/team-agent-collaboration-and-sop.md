# Technical Design: Team M2+ Collaboration, Agent Observability & Group-Scoped SOP

> Related Docs: [Team M2+ PRD](../prd/team-agent-collaboration-and-sop.md) · [Team Edition M1 Architecture](yggit-team-edition-m1.md) · [Team Config Sync & Multi-Server Architecture](team-personal-config-sync-and-multi-server.md) · [Quick MR & Conflict Architecture](quick-agent-mr-and-conflict-workflow.md) · [docs/README.md](../README.md)

---

## 1. Architecture Overview & Module Boundaries

M2+ builds incrementally on existing infrastructure across `services/team-server/`, `services/team/`, `lib/git/`, `lib/workdesk/`, and `components/git/`:

```mermaid
flowchart LR
    subgraph CLIENT["Yggit Local / Desktop Client"]
        GIT["services/git/* (parseGitLog trailers + merge-tree dry-run)"]
        RADAR["useTeamConflictRadar + TeamClient Bridge"]
        GRAPH["Commit Graph + Filters (human/agent/group) + Branch Inbox"]
        SPEC["Repo .yggit.json Reader + Notification Dispatcher"]
    end

    subgraph PROXY["Local API & Team Bridge (/api/team/proxy/*)"]
        BRIDGE["services/team/client-binding.ts (PAT + Active Profile Isolation)"]
    end

    subgraph SERVER["Headless Team Server (PostgreSQL + pgvector)"]
        ACT["team_branch_activities + Overlap/Merge Hints"]
        GRP["team_groups + team_user_groups (Group Resolution)"]
        GOV["yggit_get_team_governance (Group-Scoped SOP Merger)"]
        WS["team_workspace_catalogs (Stage 5 Repo Manifests)"]
    end

    GIT --> RADAR
    SPEC --> RADAR
    RADAR <--> BRIDGE <--> ACT
    GRP --> GOV
    BRIDGE <--> GOV
    BRIDGE <--> WS
    GIT --> GRAPH
    RADAR --> GRAPH
```

### Runtime Boundary Rule (Local vs Edge)

- **Local / Desktop Runtime**: Runs live heartbeat reporting, `git merge-tree` pre-checks, `.yggit.json` local filesystem reading, and `requiredMrChecks` shell rules.
- **Edge Runtime**: Never attempts `team/client` binding calls or `merge-tree` subprocesses; UI controls for Team Conflict Radar and Group Filtering are shown only when `isLocal && teamStatus.connected`.

---

## 2. Stage 1 (`TODO-3`): Cross-Machine Conflict Radar

### 2.1 Existing Server Foundations (Reused Without Schema Breaking)

- **Table**: `team_branch_activities` (`repo_identity`, `user_id`, `username`, `branch`, `machine_label`, `touched_paths TEXT[]`, `updated_at`) in `services/team-server/db.ts`.
- **Store**: `TeamVectorKnowledgeStore.reportBranchActivity` and `listRecentBranchActivities(repoIdentity, maxAgeHours)` in `services/team-server/vector-store.ts`.
- **Router Additions (`services/team-server/router.ts`)**:
  - Expose REST endpoints alongside MCP (`yggit_report_team_branch_activity` / `yggit_get_team_branch_activity`) so the Yggit client sidecar can call them directly via `/api/team/proxy/team/branch-activity`:
    - `POST /api/team/branch-activity`: Body `{ repoIdentity, branch, machineLabel, touchedPaths }`. Server attaches `caller.id`, `caller.username`, and optional `groupIds` resolved from `team_user_groups`.
    - `GET /api/team/branch-activity?repoIdentity=...&maxAgeHours=72`: Returns active entries across teammates (including the caller's _other_ `machineLabel` sessions so multi-machine self-Agent collisions are surfaced!) plus computed `overlaps` against caller-supplied `?paths=` or current branch.

### 2.2 Client Radar Service & Privacy Guardrails

- **New Helper Module**: `lib/team/conflict-radar.ts` + `hooks/useTeamConflictRadar.ts` (`<= 300` LOC each).
- **Trigger & Debounce**:
  - Trigger on branch switch, workspace status refresh, and commit completion (debounced `>= 10s`, skipped when `teamStatus.connected === false` or `isLocal === false`).
  - Also run a passive visibility-gated poll (`90s`, only when document is active/visible or Workdesk background probe is running) for active repositories.
- **Privacy Guarantee**: Only repo-relative `touchedPaths` (capped at `100` normalized paths), normalized `repoIdentity` (sanitized remote host/owner/repo slug, never full credentials), branch name, and `machineLabel` are transmitted. File diffs and file contents never leave the machine.
- **Two-Tier Collision Classification**:
  1. **File Overlap (`warn`)**: Same `repoIdentity`, different `(userId, machineLabel)` or different `branch`, intersecting normalized `touchedPaths`.
  2. **Confirmed Merge Conflict (`error`)**: When remote ref `origin/<teammateBranch>` exists locally after fetch/remote check, run read-only `git merge-tree --write-tree HEAD origin/<teammateBranch>` in Local driver (`services/git/`). If exit status indicates conflicts, classify as `error` with conflicting file list.
- **Notification Integration**: Dispatch deduplicated alert keys (`radar:<repoIdentity>:<branch>:<conflictSignature>`) into the existing Notification / Tauri tray alert pipeline; clicking navigates to `/local/git?...` with branch comparison / focus parameters.

---

## 3. Stage 2 (`TODO-1`): Hybrid Commit Trailers & Graph Filters

### 3.1 Standardized Commit Trailer Spec & Zero-Subprocess Parsing

Supported trailers (case-insensitive key matching per Git `interpret-trailers` conventions at the trailing block of commit body `%b`):

- `Generated-By`: `'yggi' | 'claude-code' | 'codex' | 'cursor' | 'aider' | string`
- `Agent-Task`: string (run ID, Workdesk task ID, or ticket reference)
- `Co-authored-by`: string (author/agent signature; recognizes known agent signatures such as `claude` / `anthropic` / `codex` / `copilot` / `cursor` as fallback agent detection when `Generated-By` is absent)

**Parser Integration (`lib/git/parse.ts` & `lib/git/types.ts`)**:

- `LOG_FORMAT` in `services/git/read.ts` already fetches `%b` into `parseGitLog(raw)`!
- Extend `GitCommit` in `lib/git/types.ts` with optional compact metadata:
  ```ts
  export interface GitCommitAttribution {
    kind: 'human' | 'agent'
    agentName?: string
    taskRef?: string
    coAuthors?: string[]
  }
  ```
- Implement `parseCommitTrailers(body: string): GitCommitAttribution` in a dedicated pure helper `lib/git/commit-attribution.ts` (`<= 180` LOC, shared by both `parseGitLog` in Local mode and `edgeLog` in `isomorphic-git` Edge mode).
- **Injection Points**:
  - Client AI Commit Composer & Workdesk commit actions append `Generated-By: yggi` (plus `Agent-Task` if run-bound) behind an opt-in/default preference toggle in General/Agent preferences.
  - Conflict Specialist (`services/git/mr-conflict-worktree.ts`) writes `Generated-By: yggi-specialist`.

### 3.2 Commit Graph & Branch Filters (`components/git/`)

- **Visual Badges**: Render compact `react-icons` icons (`LuBot` / `LuUser`) with tooltip attribution (`Generated-By`, `Agent-Task`, `Co-authored-by`) inside the Commit Graph author/subject cell without inflating row height.
- **Filter Controls**:
  - Author/Attribution filter pill (`All` | `Human Only` | `Agent Only` + specific agent chip);
  - When connected to Team Server: load cached member list & `/admin/groups` (`team_groups` + `memberUserIds`), map member usernames/emails cleanly against `commit.author` / `commit.authorEmail`, and offer 1-click filter by **Team Group** or **Teammate**.

---

## 4. Stage 3 (`TODO-2`): 30-Second Decision Summary & Branch Inbox

### 4.1 Branch Decision Card Data Model (`lib/git/branch-inbox.ts`)

Compose purely from existing local Git + Team signals without creating a duplicate PR review backend:

- **Net Diff Anchor**: `inspectBranchChangesOverview` (`merge-base..branch`: commit count, agent commit count vs human commit count, files touched, `+/-/isConfig`);
- **Risk & Gate Signals**:
  - `.yggit.json` protected path hits (once Stage 4 lands, optional before then);
  - Stage 1 Team Conflict Radar overlaps / `merge-tree` conflict prediction against trunk & teammates;
  - Linked MR/CI status badge (`useBranchCi` / `useBranchMr`);
- **On-Demand 30-Second AI Summary**: Cached per `(repoIdentity, branch, tipSha)` in local scoped storage; generates 1-sentence intent + breaking/contract surface bullets (`<= 150` words).

### 4.2 Branch Inbox UI Integration

- Add a lightweight filter/tab view inside the Branch Sidebar / Workspace Review Drawer listing actionable local/tracked branches across 3 crisp buckets:
  1. `Agent Ready for Review` (`>= 1` agent-attributed unmerged commit on top of default trunk);
  2. `Protected / Watched Path Touched`;
  3. `Collision / Conflict Predicted`.
- Selecting an entry switches directly to existing **Branch Overall Diff (`BranchCompareHeader`)** showing the 30-second Decision Card + Quick MR trigger button.

---

## 5. Stage 4 (`TODO-4`): Repo `.yggit.json` + Group-Scoped SOP Governance

### 5.1 Repository Manifest Schema (`lib/team/repo-manifest.ts`)

Strict parsed schema from `<repoRoot>/.yggit.json` (read-only, max `64 KB`, ignores executable hooks/arbitrary shell strings unless already permitted by existing MR governance policy):

```ts
export interface YggitRepoManifest {
  version: 1
  defaultTargetBranch?: string
  protectedPaths?: string[]
  requiredMrCheckIds?: string[]
  teamSpecDocIds?: string[]
  recommendedSkillNames?: string[]
  watchHints?: string[]
}
```

### 5.2 Group-Scoped Governance Resolution (`services/team-server/router.ts` & `mcp-handler.ts`)

- Extend `buildTeamGovernancePayload(authStore, userId?)`:
  - Resolve caller's `groupIds` via `groupStore.getUserGroupIds(userId)`.
  - Filter `teamSkills`: include skill if `!skill.groupIds?.length || skill.groupIds.some(g => userGroups.has(g))`.
  - Support optional `groupIds?: string[]` on `MrCustomCheckRule` (`services/team-server` & `/admin/governance`), applying global rules (`!groupIds?.length`) + rules targeting caller's groups.
- **Merged SOP Response**:
  - `GET /api/team/bootstrap` & MCP `yggit_get_team_governance` accept optional `?repoIdentity=` / `protectedPaths` summary and return deterministic merged `skills`, `mandatoryGuards`, `mrCheckRules`, and active `groupIds`, ensuring every connected Agent (`yggi` + external `mcp` tools) follows the exact group + repo SOP.

---

## 6. Stage 5 (`TODO-5` & `TODO-6`): Workspace Manifests, Cross-Repo MCP & Deep Linking

### 6.1 Multi-Repo Workspace Catalog (`TODO-5`)

- **PostgreSQL Table (`services/team-server/db.ts`)**:
  ```sql
  CREATE TABLE IF NOT EXISTS team_workspace_catalogs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    group_ids TEXT[] NOT NULL DEFAULT '{}',
    repos JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ remoteUrl, defaultBranch, roleTag, summary }]
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ```
- **Client 1-Click Import**: `/admin` or `/settings/team` lists catalogs visible to the user's groups and lets the developer batch-register missing repositories into their Local catalog.
- **Cross-Repo Read-Only MCP Tool (`yggit_query_workspace_repos` / `yggit_inspect_cross_repo_contract`)**: Read-only search over sibling catalog repositories (already cloned locally or indexed via Team MR/knowledge store) using existing path-redaction and size limits.

### 6.2 Unified Deep Linking (`TODO-6`)

- **Canonical Link Resolver (`lib/navigation/deep-link.ts`)**:
  - Web URL: `/local/git?repo=<repoId>&branch=<branch>&commit=<sha>&compareBase=<base>&file=<path>` (plus custom desktop protocol `yggit://open?...` registered via Tauri deep-link handler forwarding cleanly to the Web router).
  - Reused across Stage 1 notifications, Stage 3 Decision Inbox cards, Workdesk Agent briefings, and copy-link toolbar buttons.

---

## 7. Security, Performance & Modularity Checklist

- Keep all new files `<= 600–800` lines; split server route handlers (`branch-activity`, `workspace-catalogs`), parsers (`commit-attribution.ts`, `repo-manifest.ts`), and UI views cleanly.
- Never allow `.yggit.json` in an untrusted repository to inject arbitrary shell commands directly into auto-run checks—`.yggit.json` references **pre-approved rule IDs** or read-only `protectedPaths` / `teamSpecDocIds`, preserving the existing Team Admin governance approval boundary.
- Respect `AGENTS.md` rules: English code comments/logs, full 3-locale i18n keys (`zh`, `cht`, `en`), `react-icons` only, zero `pg` imports in client/desktop bundles.
