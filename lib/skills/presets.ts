import { QUICK_MR_WORKFLOW_PRESET_SKILL } from './quick-mr-preset'
import type { SkillDescriptor } from './types'
import { SEMANTIC_AND_AUTHORING_PRESET_SKILLS } from './watch-presets'

export const PRESET_SKILLS: SkillDescriptor[] = [
  {
    id: 'builtin_branch_hygiene_advisory',
    presetId: 'builtin_branch_hygiene_advisory',
    presetVersion: 5,
    name: 'Branch Hygiene & Cleanup Advisory',
    description: 'Guides merged/unmerged branch queries, distinguishes full results vs local-only follow-ups, and recommends safe local cleanup cards.',
    triggers: {
      keywords: ['merged', 'unmerged', 'local branch', 'master', 'main', 'cleanup branch', 'delete branch'],
      afterTools: ['get_merged_branches', 'get_unmerged_branches', 'yggit_audit_branches', 'check_branch_containment'],
    },
    compactHint:
      'Report local and remote branch counts when scope is open. For a scope-only follow-up to yggit_audit_branches, reusePreviousFilters=true with the requested kind. For a local follow-up to a single-target listing, re-query with the same target and includeRemote=false. Suggest cleanup without executing it during inspection.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/branch-hygiene-advisory',
    },
    content: `---
name: Branch Hygiene & Cleanup Advisory
description: Guides merged/unmerged branch queries, distinguishes full results vs local-only follow-ups, and recommends safe local cleanup cards.
keywords: [merged, unmerged, local branch, master, main, cleanup branch, delete branch]
afterTools: [get_merged_branches, get_unmerged_branches, yggit_audit_branches, check_branch_containment]
compactHint: Report local and remote counts when scope is open. On scope-only audit follow-ups, re-query with reusePreviousFilters=true and the requested kind. Keep inspection read-only.
---

# Branch Hygiene & Cleanup Advisory

Follow these workflow standards when analyzing merged/unmerged branches or branch cleanup requests:

1. **Match User Scope Accurately**:
   - **General query** (e.g. "Find branches already merged into master", without asking specifically for local branches): ALWAYS report **both local and remote (\`origin/...\`) merged branches** with counts (\`totalMergedCount\`, \`localMergedCount\`, \`remoteMergedCount\`), listing local branches and representative/returned remote branches clearly (noting when the remote list is truncated). Do **NOT** filter out remote branches when the user did not ask for local-only!
   - **Scoped local query / follow-up**: For an audit, call \`yggit_audit_branches(kind="local", reusePreviousFilters=true)\` when only the scope changes. For a single-target merged or unmerged listing, retain the same target and request \`includeRemote=false\`. List only matching local branches, using the ref type from the query.
2. **Proactive Action Suggestion Card**:
   - After listing results (especially when the user asks about local branches or when local cleanup candidates are highlighted), inspect \`cleanupEligibleLocalBranches\`, \`remoteTargetRef\` (e.g. \`origin/master\`), \`mergedIntoRemoteTarget\`, and \`originAheadBy\`.
   - If non-protected local branches are already merged into remote \`origin/master\` (or \`mergedIntoRemoteTarget: true\`) and the user has not dismissed this suggestion in the current session, call \`propose_follow_up_actions\` with a concise suggestion card offering \`yggit_cleanup_branches\` (\`kind: "local"\`, \`onlyMerged: true\`, \`names: cleanupEligibleLocalBranches\`).
   - If \`originAheadBy > 0\` (local trunk is behind remote), include an additional action for \`sync_branch\` (\`branch: resolvedTargetBranch\`).
3. **Safety Guard**: Never call \`yggit_cleanup_branches\` during a read-only inspection query; only invoke \`yggit_cleanup_branches\` after the user explicitly instructs deleting/cleaning branches (or clicks a follow-up suggestion action) so the confirmation checklist opens intentionally.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_stash_hygiene_advisory',
    presetId: 'builtin_stash_hygiene_advisory',
    presetVersion: 3,
    name: 'Stale Stash Cleanup Advisory',
    description: 'Guides stash audits by age, month, or orphan source branch and recommends batch cleanup cards when stale stashes exist.',
    triggers: {
      keywords: ['stash', 'stale stash', 'orphan stash', 'cleanup stash'],
      afterTools: ['yggit_audit_stashes', 'yggit_inspect_stashes_files'],
    },
    compactHint:
      'When auditing stashes (yggit_audit_stashes), report concise subjects/branches (avoid noisy raw stash@{N}); if stale or orphan-branch stashes are found during read-only inspection, recommend cleanup via propose_follow_up_actions.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/stash-hygiene-advisory',
    },
    content: `---
name: Stale Stash Cleanup Advisory
description: Guides stash audits by age, month, or orphan source branch and recommends batch cleanup cards when stale stashes exist.
keywords: [stash, stale stash, orphan stash, cleanup stash]
afterTools: [yggit_audit_stashes, yggit_inspect_stashes_files]
compactHint: When auditing stashes (yggit_audit_stashes), report concise subjects/branches (avoid noisy raw stash@{N}); if stale or orphan-branch stashes are found during read-only inspection, recommend cleanup via propose_follow_up_actions.
---

# Stale Stash Cleanup Advisory

When inspecting or auditing repository stashes:

1. **Human-Readable Presentation**: Summarize stashes using concise descriptions, source branches, and age/dates rather than raw \`stash@{n}\` indices alone, and preserve all matching entries completely.
2. **Proactive Cleanup Suggestion Card**:
   - When a read-only stash audit reveals older stale stashes (e.g. \`ageDays >= 30\`) or orphan-branch stashes whose branches no longer exist, call \`propose_follow_up_actions\` with a cleanup recommendation targeting \`yggit_cleanup_stale_stashes\` and the matching \`ids\`.
   - Do not emit a suggestion card if zero cleanup candidates exist or if the user already initiated a deletion confirmation card.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_git_code_review',
    presetId: 'builtin_git_code_review',
    presetVersion: 3,
    name: 'Git Code Review',
    description: 'Expert standards for reviewing Git commits, pull requests, concurrency safety, error handling, and diff impact.',
    triggers: {
      keywords: ['review', 'cr', 'code review', 'pr', 'merge request'],
      afterTools: ['get_commit_details', 'find_commits'],
    },
    compactHint: 'Focus on intent, edge cases, error handling, and cite exact files/lines via inspect_code_issue when reviewing code.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/git-code-review',
    },
    content: `---
name: Git Code Review
description: Expert standards for reviewing Git commits, pull requests, concurrency safety, error handling, and diff impact.
keywords: [review, cr, code review, pr, merge request]
afterTools: [get_commit_details, find_commits]
compactHint: Focus on intent, edge cases, error handling, and cite exact files/lines via inspect_code_issue when reviewing code.
---

# Git Code Review Workflow

When reviewing Git changes, diffs, or branches:
1. **Understand Intent**: Inspect the commit message or PR objective before reviewing code.
2. **Architecture & Scope**: Verify that changes stay focused on the stated goal and do not introduce unrelated modifications.
3. **Correctness & Safety**: Check edge cases, nullability, boundary checks, resource leaks, and concurrency races.
4. **Code Cleanliness**: Ensure variable naming is meaningful, functions are single-responsibility, and dead code is removed.
5. **Actionable Feedback**: Format findings with specific file names, line numbers, severity, and suggested solutions.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_conflict_resolution',
    presetId: 'builtin_conflict_resolution',
    presetVersion: 3,
    name: 'Git Conflict Analysis',
    description: 'Methodical 3-way conflict diagnosis, finding common ancestors, comparing ours vs theirs, and safe reconciliation.',
    triggers: {
      keywords: ['conflict', 'rebase', 'merge base', '3-way'],
    },
    compactHint: 'Compare Common Merge Base, Ours, and Theirs logically, and highlight semantic side effects before reconciling.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/conflict-analysis',
    },
    content: `---
name: Git Conflict Analysis
description: Methodical 3-way conflict diagnosis, finding common ancestors, comparing ours vs theirs, and safe reconciliation.
keywords: [conflict, rebase, merge base, 3-way]
compactHint: Compare Common Merge Base, Ours, and Theirs logically, and highlight semantic side effects before reconciling.
---

# Git Conflict Analysis Guide

When diagnosing merge or rebase conflicts:
1. Identify the **Common Merge Base**: Determine what code existed before both branches diverged.
2. Compare **Ours (Current Branch)** and **Theirs (Incoming Branch)** against the common base to isolate specific logical changes.
3. Beware of semantic conflicts where two changes do not overlap textually but conflict logically (e.g. signature changes or renamed variables).
4. Provide structured conflict resolution recommendations showing the reconciled output clearly.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_commit_linter',
    presetId: 'builtin_commit_linter',
    presetVersion: 6,
    name: 'Conventional Commits Crafting',
    description: 'Guidelines for generating high-quality Conventional Commit messages with a concise title and clear explanatory body.',
    triggers: {
      keywords: ['commit', 'message', 'conventional commits'],
      actions: ['commit_message'],
    },
    compactHint:
      'Format commit summary as <type>(<scope>): <subject> in the active UI language without a trailing period, and always generate 2-5 bullet points in the body explaining what changed and why.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/commit-linter',
    },
    content: `---
name: Conventional Commits Crafting
description: Guidelines for generating high-quality Conventional Commit messages with a concise title and clear explanatory body.
actions: [commit_message]
keywords: [commit, message, conventional commits]
compactHint: Format commit summary as <type>(<scope>): <subject> in the active UI language without a trailing period, and always generate 2-5 bullet points in the body explaining what changed and why.
---

# Conventional Commit Standards

Follow these rules for commit messages:
1. Format: \`<type>(<optional scope>): <subject>\`
2. Types: \`feat\`, \`fix\`, \`docs\`, \`style\`, \`refactor\`, \`perf\`, \`test\`, \`chore\`.
3. Follow the output language requested by the caller/UI locale for both the subject and body; when writing in English, use the imperative present tense (e.g., "add", not "added" or "adds").
4. Never end subject line with a period. Keep header within 72-100 characters.
5. Body/Description: Always accompany the header with 2-5 concise bullet points summarizing key implementation changes, motivation, and affected modules or edge cases.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_project_categorizer',
    presetId: 'builtin_project_categorizer',
    presetVersion: 4,
    name: 'Project Organization & Taxonomy',
    description: 'Guidelines for inspecting repository hosts, namespaces, and folders and delivering one-turn interactive Checkbox grouping confirmation cards.',
    triggers: {
      keywords: ['organize projects', 'categorize', 'folder taxonomy', 'project groups'],
      afterTools: ['analyze_project_groups', 'list_projects'],
    },
    compactHint:
      'For specific grouping criteria, call list_projects then analyze_project_groups({ proposedMoves }) in the same turn to render the Checkbox confirmation card directly; use propose_follow_up_actions choice cards only when taxonomy direction is genuinely ambiguous.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/project-categorizer',
    },
    content: `---
name: Project Organization & Taxonomy
description: Guidelines for inspecting repository hosts, namespaces, and folders and delivering one-turn interactive Checkbox grouping confirmation cards.
keywords: [organize projects, categorize, folder taxonomy, project groups]
afterTools: [analyze_project_groups, list_projects]
compactHint: For specific grouping criteria, call list_projects then analyze_project_groups({ proposedMoves }) in the same turn to render the Checkbox confirmation card directly; use propose_follow_up_actions choice cards only when taxonomy direction is genuinely ambiguous.
---

# Project Organization & Categorization Guide

When assisting users with project catalog organization or folder restructuring:
1. **One-Turn Direct Proposal (Clear Criteria)**: When the user specifies how to group or separate projects:
   - First call \`list_projects\` once (it returns the full compact inventory with \`id\`, \`name\`, \`group\`, \`host\`, \`remote\`, and \`dir\` without truncation — do NOT loop over \`yggit_inspect_remote_repo\`).
   - Immediately call \`analyze_project_groups\` with \`proposedMoves\` in the **same turn** so the interactive Checkbox + drag-and-drop confirmation card renders right below your summary, ready for 1-click apply without forcing a second user message.
2. **Strategy Alignment Card (Ambiguous Criteria)**: Only when the request is open-ended with multiple genuinely different organization strategies (e.g. by platform vs by business domain vs by architecture layer), summarize 2-3 options concisely and emit \`propose_follow_up_actions\` (\`selectionMode: "single"\`) so the user can pick an option, enter a custom preference, or skip.
3. **Execution Guard**: Never call \`apply_project_grouping\` unprompted before the user confirms a proposal or explicitly instructs immediate execution of a confirmed plan.
4. **Catalog Metadata Only**: Grouping updates only Yggdrasil project catalog metadata and never moves physical directories on disk.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_branch_naming_conventions',
    presetId: 'builtin_branch_naming_conventions',
    presetVersion: 1,
    name: 'Conventional Branch Naming',
    description: 'Open-source Git branch naming conventions based on Conventional Branch & GitHub Flow (type/kebab-case, ASCII-safe refs, and repository style alignment).',
    triggers: {
      actions: ['branch_naming'],
      keywords: ['branch name', 'create branch', 'new branch', 'branch naming', 'conventional branch'],
      afterTools: ['create_branch', 'get_branches'],
    },
    compactHint:
      'Follow Conventional Branch (<type>/<short-kebab-description> using feat, fix, hotfix, refactor, docs, test, chore, ci, perf, or build), match repo prefix habits, and keep lowercase ASCII kebab-case.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/conventional-branch-naming',
    },
    content: `---
name: Conventional Branch Naming
description: Open-source Git branch naming conventions based on Conventional Branch & GitHub Flow (type/kebab-case, ASCII-safe refs, and repository style alignment).
actions: [branch_naming]
keywords: [branch name, create branch, new branch, branch naming, conventional branch]
afterTools: [create_branch, get_branches]
compactHint: Follow Conventional Branch (<type>/<short-kebab-description> using feat, fix, hotfix, refactor, docs, test, chore, ci, perf, or build), match repo prefix habits, and keep lowercase ASCII kebab-case.
---

# Conventional Branch Naming Guide

Follow open-source Git branch naming standards (Conventional Branch & GitHub Flow):

1. **Standard Structure**: \`<type>/<short-kebab-description>\`
   - Standard open-source prefixes:
     - \`feat/\` (or \`feature/\` when existing repository branches consistently use \`feature/\`): new feature or enhancement
     - \`fix/\`: bug fix
     - \`hotfix/\`: urgent production patch
     - \`refactor/\`: code restructuring without external behavior change
     - \`docs/\`: documentation updates
     - \`test/\`: unit, integration, or E2E test additions
     - \`chore/\`: tooling, dependencies, or routine maintenance
     - \`ci/\` / \`build/\` / \`perf/\`: workflow pipelines, build scripts, or performance work
2. **Optional Issue / PR Reference**: Include an issue number or external tracker key (e.g. \`fix/142-null-guard\` or \`feat/gh-88-dark-theme\`) **only** when explicitly present in the user's description; never invent tracker prefixes.
3. **Align With Repository Conventions**: Inspect existing branch names in the repository first—if the codebase predominantly uses \`feature/*\` or flat \`<type>-<slug>\`, follow the established convention consistently.
4. **Git Ref Safety & Readability**:
   - Use lowercase ASCII letters, digits, \`/\`, and \`-\` (\`a-z0-9/-\`).
   - Keep descriptions crisp (2–5 descriptive kebab-case words, <= 64 characters overall).
   - Never use spaces, non-ASCII characters, consecutive dots or slashes (\`..\`, \`//\`), leading/trailing slashes, or protected/existing branch names (\`main\`, \`master\`, \`develop\`, \`HEAD\`).
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_workdesk_batch_sop',
    presetId: 'builtin_workdesk_batch_sop',
    presetVersion: 2,
    name: 'Workdesk Batch Execution & Diagnosis SOP',
    description:
      'Standard operating procedure for multi-repository Workdesk batch tasks (branch sync, merged branch cleanup, stale/merged stash cleanup) and diagnosing remote 403/archived failures.',
    triggers: {
      scope: 'workdesk',
      keywords: [
        'workdesk',
        'sync-default-branches',
        'clean-merged-branches',
        'clean-stale-stashes',
        'remote-health-audit',
        'batch',
        'merged branch',
        'stale stash',
        'default branch',
        'archived',
        'ignore',
      ],
      requiredTools: [
        'list_workdesk_tasks',
        'get_workdesk_task',
        'get_task_results',
        'execute_workdesk_batch',
        'check_repo_operability',
        'yggit_inspect_remote_repo',
        'yggit_mark_workdesk_project_state',
      ],
      afterTools: ['list_workdesk_tasks', 'get_workdesk_task', 'get_task_results', 'execute_workdesk_batch'],
    },
    compactHint:
      'In multi-repo Workdesk scope, verify task metadata (supportsBatchQueue) via get_workdesk_task and invoke execute_workdesk_batch(taskId) WITHOUT manually slicing repoIds. On 403/archived/404, call yggit_inspect_remote_repo; only mark confirmed invalid/archived remotes or user-requested skips via yggit_mark_workdesk_project_state (NEVER ignore VPN/network timeouts). Never run reset/checkout --.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/workdesk-batch-sop',
    },
    content: `---
name: Workdesk Batch Execution & Diagnosis SOP
description: Standard operating procedure for multi-repository Workdesk batch tasks (branch sync, merged branch cleanup, stale/merged stash cleanup) and diagnosing remote 403/archived failures.
scope: workdesk
keywords: [workdesk, sync-default-branches, clean-merged-branches, clean-stale-stashes, remote-health-audit, batch, stale stash, archived, ignore]
requiredTools: [list_workdesk_tasks, get_workdesk_task, get_task_results, execute_workdesk_batch, check_repo_operability, yggit_inspect_remote_repo, yggit_mark_workdesk_project_state]
afterTools: [list_workdesk_tasks, get_workdesk_task, get_task_results, execute_workdesk_batch]
compactHint: In multi-repo Workdesk scope, verify task metadata (supportsBatchQueue) via get_workdesk_task and invoke execute_workdesk_batch(taskId) WITHOUT manually slicing repoIds. On 403/download failures, call yggit_inspect_remote_repo; mark confirmed dead remotes or user-requested ignores via yggit_mark_workdesk_project_state (NEVER mark VPN/network timeouts invalid). Never run reset/checkout --.
---

# Workdesk Batch Execution & Diagnosis SOP

Follow this deterministic SOP whenever operating on Workdesk multi-repository tasks:

1. **Discover Task Scope & Capability**:
   - Inspect \`get_workdesk_task\` / \`get_task_results\` when needed to check item counts and \`supportsBatchQueue\`.
   - For read-only questions, report the affected repositories and summaries cleanly without invoking mutations.
2. **Execute All Remaining Items in One Bounded Queue Pass**:
   - When the user wants to sync, clean, or process a batch-capable Workdesk task (\`supportsBatchQueue: true\`), invoke \`execute_workdesk_batch(taskId=...)\` directly **without** manually slicing \`repoIds\` into small subsets unless the user explicitly names specific repositories.
   - The runtime executes across all repositories via a bounded 2..4 concurrent origin-paced queue automatically, performs local operability pre-flight checks (preserving conflicts, dirty checkouts, and currently checked-out branches), and presents the full project checklist confirmation card in one step.
   - NEVER use destructive recovery commands (\`git reset\`, \`git checkout --\`, \`restore\`, \`--abort\`).
3. **Diagnose Remote 403 / Permission / Archived Failures & Mark Exceptions**:
   - When \`execute_workdesk_batch\` or a remote pull/fetch fails with \`403\`, \`You are not allowed to download code from this project\`, or \`not found\`, invoke \`yggit_inspect_remote_repo\` for those repositories to check OpenAPI \`archived\`, \`readOnly\`, \`repositoryAccessLevel\`, and permission state, then state the exact cause in the summary.
   - Use \`yggit_mark_workdesk_project_state\` ONLY when a remote is confirmed \`archived\`/\`disabled\`/\`404\` (\`state: "invalid"\`) or when the user asks to ignore or restore (\`state: "active"\`) specific projects on a task. **NEVER** mark transient VPN/DNS/timeout/401 network errors as \`ignored\` or \`invalid\`.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  QUICK_MR_WORKFLOW_PRESET_SKILL,
  ...SEMANTIC_AND_AUTHORING_PRESET_SKILLS,
]

export const RETIRED_PRESET_SKILL_IDS = new Set<string>([
  'builtin_sensitive_commit_guard',
  'builtin_release_branch_awareness',
  'builtin_delta_rewrite_awareness',
  'builtin_sensitive_path_awareness',
  'builtin_protected_trunk_guard',
  'builtin_workspace_triage_advisor',
])
export const PRESET_SKILL_BY_ID = new Map<string, SkillDescriptor>(PRESET_SKILLS.map((s) => [s.presetId || s.id, s]))
