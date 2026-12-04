import type { SkillDescriptor } from './types'

export const PRESET_SKILLS: SkillDescriptor[] = [
  {
    id: 'builtin_branch_hygiene_advisory',
    presetId: 'builtin_branch_hygiene_advisory',
    presetVersion: 2,
    name: 'Branch Hygiene & Cleanup Advisory',
    description: 'Guides merged/unmerged branch queries, distinguishes full results vs local-only follow-ups, and recommends safe local cleanup cards.',
    triggers: {
      keywords: ['合并', '已合并', '未合并', 'merged', 'unmerged', '本地分支', 'master', 'main', '清理分支', '删除分支'],
      afterTools: ['get_merged_branches', 'get_unmerged_branches', 'yggit_audit_branches', 'check_branch_containment'],
    },
    compactHint:
      'When user asks generally which branches are merged (no "本地"/"local"), report BOTH local and remote origin/... branches with counts. ONLY filter to localMergedBranches/includeRemote=false when the user asks specifically for local branches (e.g. "本地的分支有哪些？"). Suggest cleanup in plain text or via propose_follow_up_actions only—NEVER invoke yggit_cleanup_branches on read-only queries.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/branch-hygiene-advisory',
    },
    content: `---
name: Branch Hygiene & Cleanup Advisory
description: Guides merged/unmerged branch queries, distinguishes full results vs local-only follow-ups, and recommends safe local cleanup cards.
keywords: [合并, 已合并, 未合并, merged, unmerged, 本地分支, master, main, 清理分支, 删除分支]
afterTools: [get_merged_branches, get_unmerged_branches, yggit_audit_branches, check_branch_containment]
compactHint: When user asks generally which branches are merged (no "本地"/"local"), report BOTH local and remote origin/... branches with counts. ONLY filter to localMergedBranches/includeRemote=false when the user asks specifically for local branches (e.g. "本地的分支有哪些？"). Suggest cleanup in plain text or via propose_follow_up_actions only—NEVER invoke yggit_cleanup_branches on read-only queries.
---

# Branch Hygiene & Cleanup Advisory

Follow these workflow standards when analyzing merged/unmerged branches or branch cleanup requests:

1. **Match User Scope Accurately**:
   - **General query** (e.g. "找出已经合并到 master 的分支", without asking specifically for local/本地 branches): ALWAYS report **both local and remote (\`origin/...\`) merged branches** with counts (\`totalMergedCount\`, \`localMergedCount\`, \`remoteMergedCount\`), listing local branches and representative/returned remote branches clearly (noting when the remote list is truncated). Do **NOT** filter out remote branches when the user did not ask for local-only!
   - **Scoped local query / follow-up** (when the user explicitly asks for local branches, e.g. "本地的分支有哪些？" or "只看本地"): stay strictly scoped to the merged/unmerged result (read \`localMergedBranches\` / non-\`origin/\` branches, or call \`get_merged_branches(includeRemote=false)\` / \`yggit_audit_branches(kind="local", onlyMerged=true)\`). List every matching local branch completely; NEVER dump unrelated sidebar branches and NEVER ask the user to supply branch names.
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
    presetVersion: 1,
    name: 'Stale Stash Cleanup Advisory',
    description: 'Guides stash audits by age, month, or orphan source branch and recommends batch cleanup cards when stale stashes exist.',
    triggers: {
      keywords: ['stash', '暂存', '过期', '陈旧', '清理暂存'],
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
keywords: [stash, 暂存, 过期, 陈旧, 清理暂存]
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
    presetVersion: 1,
    name: 'Git Code Review',
    description: 'Expert standards for reviewing Git commits, pull requests, concurrency safety, error handling, and diff impact.',
    triggers: {
      keywords: ['review', 'cr', '审查', '代码审查', 'pr', '合入'],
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
keywords: [review, cr, 审查, 代码审查, pr, 合入]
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
    presetVersion: 1,
    name: 'Git Conflict Analysis',
    description: 'Methodical 3-way conflict diagnosis, finding common ancestors, comparing ours vs theirs, and safe reconciliation.',
    triggers: {
      keywords: ['冲突', 'conflict', 'rebase', 'merge base', '3-way'],
    },
    compactHint: 'Compare Common Merge Base, Ours, and Theirs logically, and highlight semantic side effects before reconciling.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/conflict-analysis',
    },
    content: `---
name: Git Conflict Analysis
description: Methodical 3-way conflict diagnosis, finding common ancestors, comparing ours vs theirs, and safe reconciliation.
keywords: [冲突, conflict, rebase, merge base, 3-way]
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
    presetVersion: 1,
    name: 'Conventional Commits Crafting',
    description: 'Guidelines for generating high-quality Conventional Commit messages with clear scopes and concise imperative mood.',
    triggers: {
      keywords: ['提交', 'commit', 'message', '规范', 'conventional'],
    },
    compactHint: 'Format commit messages as <type>(<scope>): <subject> using English imperative present tense without a trailing period.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/commit-linter',
    },
    content: `---
name: Conventional Commits Crafting
description: Guidelines for generating high-quality Conventional Commit messages with clear scopes and concise imperative mood.
keywords: [提交, commit, message, 规范, conventional]
compactHint: Format commit messages as <type>(<scope>): <subject> using English imperative present tense without a trailing period.
---

# Conventional Commit Standards

Follow these rules for commit messages:
1. Format: \`<type>(<optional scope>): <subject>\`
2. Types: \`feat\`, \`fix\`, \`docs\`, \`style\`, \`refactor\`, \`perf\`, \`test\`, \`chore\`.
3. Subject must be written in English, using the imperative present tense (e.g., "add", not "added" or "adds").
4. Never end subject line with a period. Keep header within 72-100 characters.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'builtin_project_categorizer',
    presetId: 'builtin_project_categorizer',
    presetVersion: 1,
    name: 'Project Organization & Taxonomy',
    description: 'Guidelines and heuristics for analyzing repository paths, remotes, and architecture domains to clean up bloated project folders into structured groups.',
    triggers: {
      keywords: ['整理项目', '分组', '目录归类', 'organize projects', 'categorize'],
      afterTools: ['analyze_project_groups'],
    },
    compactHint: 'Run analyze_project_groups first, present a clear grouping table, and ask confirmation (or propose_follow_up_actions) before calling apply_project_grouping.',
    source: {
      type: 'builtin',
      uri: 'builtin://skills/project-categorizer',
    },
    content: `---
name: Project Organization & Taxonomy
description: Guidelines and heuristics for analyzing repository paths, remotes, and architecture domains to clean up bloated project folders into structured groups.
keywords: [整理项目, 分组, 目录归类, organize projects, categorize]
afterTools: [analyze_project_groups]
compactHint: Run analyze_project_groups first, present a clear grouping table, and ask confirmation (or propose_follow_up_actions) before calling apply_project_grouping.
---

# Project Organization & Categorization Guide

When assisting users with project catalog cleanup, folder restructuring, or organizing bloated groups:
1. **Analyze Existing Catalog**: Call \`analyze_project_groups\` to inspect the project list, common physical path prefixes, and Git remote namespaces.
2. **Present Clear Proposal**: Present the proposed groups in a structured Markdown table, explaining the rationale for each cluster (e.g. Backend Services, Frontend Apps & Editors, Plugins & Components, Infrastructure, Worktrees).
3. **Execution Guard**: Explicitly ask the user for confirmation before executing (or emit a recommendation card via \`propose_follow_up_actions\`). Once approved, call \`apply_project_grouping\` with the proposed folder names and project moves.
4. **Safety Verification**: Ensure no disk operations are performed; only Yggit project catalog metadata is modified.
`,
    enabled: true,
    trusted: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
]

export const PRESET_SKILL_BY_ID = new Map<string, SkillDescriptor>(PRESET_SKILLS.map((s) => [s.presetId || s.id, s]))
