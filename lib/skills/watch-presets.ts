import type { SkillDescriptor } from './types'

const BUILTIN_TIMESTAMP = 1700000000000

/**
 * Built-in Meta-Skill + Semantic Workdesk Watch Skills defined in:
 * docs/prd/workdesk-semantic-agent-watch-presets.md
 */
export const SEMANTIC_AND_AUTHORING_PRESET_SKILLS: SkillDescriptor[] = [
  {
    id: 'builtin_yggit_skill_authoring',
    presetId: 'builtin_yggit_skill_authoring',
    presetVersion: 4,
    readOnly: true,
    name: 'Yggit Skill Authoring Guide',
    description:
      'Mandatory meta-guide explaining Yggit Skill modes, structured tools vs read-only context capabilities, and prohibiting raw git commands in background Watch Skills.',
    triggers: {
      keywords: ['skill', 'skills', 'author skill', 'create skill', 'watch rule', 'awareness', 'preset', 'create_skill'],
      afterTools: ['list_skills', 'list_workdesk_tasks', 'list_task_presets', 'yggit_list_skills'],
    },
    compactHint:
      'ALWAYS classify Yggit rules first: (1) Workdesk Watch rules run single-turn WITHOUT tools—NEVER ask them to run git/shell commands; rely on declared contextCapabilities and silent no-match return. (2) Chat Skills prioritize specialized tools (yggit_audit_branches, get_merged_branches, find_commits, get_commit_details, yggit_inspect_delta_snapshot) and propose_follow_up_actions before any write.',
    awarenessEnabled: false,
    source: {
      type: 'builtin',
      uri: 'builtin://skills/yggit-skill-authoring',
    },
    content: `---
name: Yggit Skill Authoring Guide
description: Mandatory meta-guide explaining Yggit Skill modes, structured tools vs read-only context capabilities, and prohibiting raw git commands in background Watch Skills.
keywords: [skill, skills, author skill, create skill, watch rule, awareness, preset, create_skill]
afterTools: [list_skills, list_workdesk_tasks, list_task_presets, yggit_list_skills]
compactHint: Workdesk Watch rules run single-turn WITHOUT tools (never instruct running git/shell commands). Interactive Chat Skills must prefer specialized Yggit tools + propose_follow_up_actions before any mutation.
---

# Yggit Skill Authoring Guide (Read First Before Creating or Editing Any Skill)

Whenever you create, edit, or recommend an Agent Skill in Yggit (via \`create_skill\`, Skills settings, or Workdesk Watch Rules), follow these strict platform boundaries:

## 1. Pick the Right Carrier First (Do Not Duplicate Program Tasks)
- **Deterministic Rules -> Program Tasks**: Regex secret/token checks (\`review-sensitive-secrets\`), case-sensitivity checks (\`standard-case-sensitivity\`), ahead/behind counts, and stale branch/stash pruning are handled deterministically by the Workdesk Program Engine (with on-demand "Verify with Agent"). Do **NOT** create Pure Agent Skills for static regex or pure path/count rules.
- **Semantic Judgment & Orchestration -> Agent Skill**: Use Skills only for intent alignment, semantic conflicts Git cannot catch, cross-file/cross-repo logic drift, or multi-step assistant workflows.

## 2. Strictly Separate the Two Skill Modes (Never Mix Them)

### Mode A: Workdesk Background Watch Skill (\`awarenessEnabled: true\`)
- **Execution Reality**: Evaluated in the background by \`workdesk-skill-watch-runner\` as a **single-turn JSON evaluation WITHOUT tool calling**.
- **CRITICAL REDLINE**: **NEVER** instruct a Workdesk Watch Skill to execute \`run_git_command\`, \`git diff\`, \`git log\`, \`git merge-tree\`, or any shell command. The background evaluator cannot run tools and will fail or hallucinate.
- **Required Anatomy**:
  - Rely strictly on the pre-probed read-only context slices declared via \`contextCapabilities\`:
    - \`upstreamSyncDelta\`: \`merge-base..origin/<default>\` commits, upstream removed imports/symbols/dependencies, local added imports/dependencies, and \`git merge-tree\` predicted conflict files.
    - \`unpushedDiffs\`: working-tree diffs + paired unpushed commit subjects and compact diffs.
    - \`stashDigest\`: recent local stash list subjects and compact diff snippets.
    - \`crossRepoContracts\`: compact API route / schema / struct / interface diff signals across active repositories.
  - Set \`category\` (\`branch\` | \`merge\` | \`standard\` | \`review\`) and \`events\` (\`['sync']\`, \`['revisit']\`, or \`['rewrite']\`).
  - Include an explicit **Silence & Noise Filter**: state what benign changes to ignore and instruct returning zero findings when no real risk exists.

### Mode B: Interactive Chat / Workflow Skill (\`triggers.keywords\` + \`triggers.afterTools\`)
- **Execution Reality**: Injected into interactive Agent turns and allowed to orchestrate registered Yggit tools.
- **Strict Tool Hierarchy**:
  1. **Always prefer specialized Yggit semantic tools**: \`yggit_audit_branches\`, \`get_merged_branches\`, \`get_unmerged_branches\`, \`check_branch_containment\`, \`get_branches\`, \`find_commits\`, \`get_commit_details\`, \`get_today_merges\`, \`spotlight_commits\`, \`inspect_code_issue\`, \`yggit_inspect_delta_snapshot\`, \`analyze_project_groups\`, \`apply_project_grouping\`, \`list_workdesk_tasks\`, \`create_skill\`.
  2. **Safety Gate on Mutations**: Read-only queries must NEVER run cleanup/delete tools automatically; propose optional mutations via \`propose_follow_up_actions\`.
  3. **\`run_git_command\` is Last-Resort Only**: Mention \`run_git_command\` only for read-only LOCAL queries when no specialized tool covers the question, never with shell syntax.

## 3. Required Metadata Checklist Before Saving
- Provide concise \`name\`, 1-line \`description\`, \`compactHint\` (<= 180 chars for compact model mode), and either \`triggers\` (Chat Mode) or \`awarenessEnabled: true\` + \`category\` + \`events\` + \`contextCapabilities\` (Workdesk Watch Mode).
- When invoked from Workdesk Settings ("Add via Agent") to create a new Skill: infer clear \`name\`, board \`category\` (\`branch\` | \`merge\` | \`standard\` | \`review\`), optional \`repoFilter\` / \`branchFilter\` / \`pathFilter\`, \`events\`, and \`contextCapabilities\`, then save via \`create_skill\`. If the user supplied no monitoring scenario yet, briefly ask what they want to monitor first.
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_trunk_sync_conflict_watch',
    presetId: 'builtin_trunk_sync_conflict_watch',
    presetVersion: 2,
    name: 'Trunk Sync & Semantic Conflict Pre-Check',
    description:
      'Summarizes recent commits merged to trunk, detects silent deleted-import or deleted-dependency breakages using merge-tree preview and two-way symbol diffing, and ignores benign dependency version bumps.',
    compactHint:
      'Summarize recent trunk commits, merge-tree overlaps, and removed upstream imports/functions/dependencies referenced by local additions; ignore benign Go/JS compatible version bumps and return empty when safe.',
    awarenessEnabled: true,
    contextCapabilities: ['upstreamSyncDelta'],
    awareness: {
      alwaysInclude: true,
      priority: 10,
      scope: { events: ['sync', 'revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/trunk-sync-conflict-watch',
    },
    content: `---
name: Trunk Sync & Semantic Conflict Pre-Check
description: Summarizes recent commits merged to trunk, detects silent deleted-import or deleted-dependency breakages using merge-tree preview and two-way symbol diffing, and ignores benign dependency version bumps.
contextCapabilities: [upstreamSyncDelta]
compactHint: Summarize recent trunk merges and true semantic conflicts or broken imports/dependencies; ignore benign dependency version progressions and return empty when safe.
---

# Trunk Sync & Semantic Conflict Pre-Check

Evaluate strictly from the provided read-only \`UpstreamSyncTarget\`, \`UpstreamRecentCommits\`, \`PredictedMergeTreeConflictFiles\`, \`UpstreamRemovedImportsOrSymbols\`, \`UpstreamRemovedDependencies\`, \`BenignDependencyVersionProgressions\`, and \`LocalAddedImportsOrDependencies\` slices:

1. **Real Risks That Must Be Flagged (\`blocking\` or \`warning\`)**:
   - **Silent Breakage (Git merges cleanly textually, but runtime/build fails)**: Upstream removed or refactored an \`import\`, function, method, type, or dependency package (e.g., removed from \`go.mod\` or \`package.json\`), while your local working slice newly references that symbol or package.
   - **True Logic Collision**: \`PredictedMergeTreeConflictFiles\` or \`OverlappingFilesWithLocalWork\` shows substantial conflicting edits to the same module logic (briefly explain both sides' intent to aid resolution).
2. **Explicit Noise Filtering Rules (Must Ignore)**:
   - **Ignore compatible forward dependency version bumps**: For example, upgrading the same package from \`v1.0\` / \`v1.1\` to \`v1.2\` in \`go.mod\` or \`package.json\` (listed in \`BenignDependencyVersionProgressions\`). Do **not** flag these as conflicts unless a dependency was removed while newly referenced locally.
   - **Ignore unrelated module progress**: If upstream changes have zero file overlap, zero symbol/dependency intersection with local work, and \`PredictedMergeTreeConflictFiles\` is empty, do not emit false warnings; only emit a brief \`info\` digest when \`behindCount\` is high enough to merit sync awareness, otherwise return \`{"matches":[]}\`.
3. **Output Format**: Start \`summary\` with one concise sentence highlighting recent trunk merge hotspots, then specify colliding files, removed symbols/dependencies, and recommended actions (e.g., \`rebase\` first or update references).
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_debug_bypass_and_halfbaked_watch',
    presetId: 'builtin_debug_bypass_and_halfbaked_watch',
    presetVersion: 2,
    name: 'Debug Bypass & Half-Baked Logic Guard',
    description: 'Catches forgotten debug short-circuits (e.g. if (true || ...)) and incomplete cross-file event/enum edits in workspace or unpushed commits.',
    compactHint:
      'Flag only clear debug bypasses (hardcoded test values or short-circuit auth skips) and unclosed event/enum/config references in workspace or unpushed diffs; ignore normal code, comments, or specs.',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 7,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/debug-bypass-and-halfbaked-watch',
    },
    content: `---
name: Debug Bypass & Half-Baked Logic Guard
description: Catches forgotten debug short-circuits (e.g. if (true || ...)) and incomplete cross-file event/enum edits in workspace or unpushed commits.
contextCapabilities: [unpushedDiffs]
compactHint: Report only concrete logic bypasses or half-finished cross-file broken wiring in workspace/unpushed diffs; return empty when clean.
---

# Debug Bypass & Half-Baked Logic Guard

Evaluate strictly based on the provided \`WorkingTreeDiffSnippet\` and \`UnpushedCommitDiff\` slices; never speculate about unseen code:

1. **Debug Bypass Compromise**: Check for logic short-circuits left behind from local debugging (such as \`if (true || ...)\`, \`if (false && ...)\`, early \`return true\` skipping auth/validation, or hardcoded local timeouts, feature flags, or tenant IDs).
2. **Half-Baked Wiring**: Check whether this change batch introduces a new event/enum/config key or removes a parameter while leaving mismatched naming or orphaned definitions elsewhere in the same diff batch.
3. **Noise Filtering**: Do not flag mock values inside test files (\`*.spec.*\` / \`*.test.*\`) or ordinary logging statements; return \`{"matches":[]}\` without concrete evidence.
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_scope_creep_watch',
    presetId: 'builtin_scope_creep_watch',
    presetVersion: 2,
    name: 'Scope Creep & Split Reminder',
    description:
      'Compares the active branch name and prior commit intent against workspace and unpushed diffs to flag unrelated shared-utility, global build, or formatting edits that should be split with partial staging.',
    compactHint:
      'Compare branch theme with changed paths/diffs and remind to split unrelated shared utilities, build scripts, or cross-task edits; ignore accompanying tests, i18n, or type updates.',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 6,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/scope-creep-watch',
    },
    content: `---
name: Scope Creep & Split Reminder
description: Compares the active branch name and prior commit intent against workspace and unpushed diffs to flag unrelated shared-utility, global build, or formatting edits that should be split with partial staging.
contextCapabilities: [unpushedDiffs]
compactHint: Only remind to split when a branch mixes clearly unrelated shared components or build scripts into the main task; accompanying unit tests or types are expected.
---

# Scope Creep & Split Reminder

Compare the branch name, \`UnpushedCommits\` subjects, and current \`WorkingTreeDirtyFiles\` / diff content:

1. **Target Risk**: A focused feature or bugfix branch (e.g. \`fix/...\`, \`feat/...\`) includes unrelated changes to shared utilities, global configs, build scripts, or sweeping formatting refactors across unrelated modules, increasing merge-conflict surface and complicating future rollback.
2. **Explicit Exclusions**: Updating matching unit tests, i18n locale entries, or related TypeScript types alongside feature code is expected and must **not** trigger an alert.
3. **Actionable Guidance**: When matched, name the off-topic files and suggest splitting them out via hunk/line partial staging in the Commit panel or Worktree view. Return \`{"matches":[]}\` if no clear scope drift exists.
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_cross_repo_contract_watch',
    presetId: 'builtin_cross_repo_contract_watch',
    presetVersion: 2,
    name: 'Cross-Repo Contract Drift Guard',
    description: 'Compares active repositories on Workdesk for API route, struct, schema, or exported type changes that drift from another active repository.',
    compactHint:
      'Compare ContractOrApiSchemaChanges and local diffs across simultaneously active repositories to catch endpoint, field name, or enum mismatches; return empty for single-repo or unrelated changes.',
    awarenessEnabled: true,
    contextCapabilities: ['crossRepoContracts', 'unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 6,
      scope: { events: ['sync', 'revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/cross-repo-contract-watch',
    },
    content: `---
name: Cross-Repo Contract Drift Guard
description: Compares active repositories on Workdesk for API route, struct, schema, or exported type changes that drift from another active repository.
contextCapabilities: [crossRepoContracts, unpushedDiffs]
compactHint: Alert only with concrete evidence of mismatched route paths, field names, or enum values across multiple active repositories; return empty otherwise.
---

# Cross-Repo Contract Drift Guard

Inspect multiple active repository contexts together (especially \`ContractOrApiSchemaChanges\` alongside each repo's \`WorkingTreeDiffSnippet\`):

1. **Alignment Check**: When Repository A modifies an API route path, JSON field tag, request/response schema, event name, or exported type signature, check whether active local/unpushed edits in Repository B still reference the previous field name, route, or enum value.
2. **Strict Noise Filtering**: Never force connections between unrelated projects or internal implementation details; report only when a clear contract symbol, path, or event name aligns and visibly diverges.
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_duplicate_and_stash_watch',
    presetId: 'builtin_duplicate_and_stash_watch',
    presetVersion: 2,
    name: 'Duplicate Work & Stash Recall',
    description: 'Matches current workspace edits against recent trunk commits and dormant local stashes to surface reusable or already-superseded implementations.',
    compactHint:
      'Compare current workspace goals with LocalStashes and UpstreamRecentCommits; gently notify only on clear semantic overlap or stashes superseded by trunk, ignoring unrelated entries.',
    awarenessEnabled: true,
    contextCapabilities: ['stashDigest', 'upstreamSyncDelta'],
    awareness: {
      alwaysInclude: false,
      priority: 5,
      scope: { events: ['revisit', 'sync'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/duplicate-and-stash-watch',
    },
    content: `---
name: Duplicate Work & Stash Recall
description: Matches current workspace edits against recent trunk commits and dormant local stashes to surface reusable or already-superseded implementations.
contextCapabilities: [stashDigest, upstreamSyncDelta]
compactHint: Emit info/warning only when active edits strongly overlap with a local stash or recent trunk implementation in business goal or helper behavior; return empty otherwise.
---

# Duplicate Work & Stash Recall

Combine \`LocalStashes\`, \`UpstreamRecentCommits\`, and the current \`WorkingTreeDiffSnippet\`:

1. **Surface Dormant Stashes**: If current feature work or modified files closely overlap with an existing dormant stash, suggest evaluating whether to apply/reuse or clean up that stash.
2. **Avoid Rebuilding Existing Trunk Helpers**: If recent trunk commits already introduced a comparable utility or fix, suggest reusing trunk capabilities instead of writing a parallel duplicate.
3. **Conservative Output**: Emit \`info\` or \`warning\` only when semantic similarity is unmistakable; keep unrelated stashes silent (\`{"matches":[]}\`).
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_intent_vs_behavior_watch',
    presetId: 'builtin_intent_vs_behavior_watch',
    presetVersion: 2,
    name: 'Commit Intent vs Behavior Regression Guard',
    description:
      'Checks unpushed commit messages against actual diffs to catch unannounced changes to timeouts, cache TTLs, default toggles, or removed error/concurrency guards under refactor/chore titles.',
    compactHint:
      'Compare UnpushedCommitDiff commit titles with actual code changes to catch refactor/chore commits altering runtime thresholds or dropping safety guards; ignore normal renames.',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 7,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/intent-vs-behavior-watch',
    },
    content: `---
name: Commit Intent vs Behavior Regression Guard
description: Checks unpushed commit messages against actual diffs to catch unannounced changes to timeouts, cache TTLs, default toggles, or removed error/concurrency guards under refactor/chore titles.
contextCapabilities: [unpushedDiffs]
compactHint: Report only unpushed commits whose commit message clashes sharply with behavioral diff changes (such as dropped error/idempotency guards or modified thresholds); ignore harmless renames.
---

# Commit Intent vs Behavior Regression Guard

Compare every unpushed commit subject in \`UnpushedCommitDiff\` against its actual diff snippet:

1. **Intent Mismatch Risk**: The commit message claims \`refactor\`, \`style\`, \`chore\`, or minor copy cleanup, while the diff silently alters network timeouts, retry counts, cache TTLs, pagination caps, or default flags.
2. **Silent Regression Risk**: Null guards, fallback error handling, concurrency locks, or idempotency checks were removed without explanation, risking silent production regressions.
3. **Noise Filtering**: Ordinary renames, private helper extraction, or comment updates should not alert; return \`{"matches":[]}\` when evidence is insufficient.
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
]
