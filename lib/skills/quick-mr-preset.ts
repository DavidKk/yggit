import type { SkillDescriptor } from './types'

export const QUICK_MR_WORKFLOW_PRESET_SKILL: SkillDescriptor = {
  id: 'builtin_quick_mr_workflow',
  presetId: 'builtin_quick_mr_workflow',
  presetVersion: 1,
  name: 'Quick MR / PR & Conflict Resolution Workflow',
  description:
    'Orchestrates progressive full-branch diff inspection, structured or incremental MR/PR authoring, pre-merge conflict verification, and isolated merge/* dual-MR conflict resolution.',
  triggers: {
    keywords: ['quick mr', 'quick pr', 'create mr', 'create pr', 'open mr', 'open pr', 'merge request', 'pull request'],
    afterTools: ['yggit_preflight_mr_pipeline', 'yggit_inspect_branch_changes_overview', 'yggit_prepare_conflict_merge_worktree'],
  },
  compactHint:
    'Run yggit_preflight_mr_pipeline & L0/L1 branch diff tools first. Never dump full raw diffs. Clean: upsert 1 MR/PR. Conflict: upsert primary MR + resolve in isolated merge/* worktree & upsert 2nd MR.',
  source: {
    type: 'builtin',
    uri: 'builtin://skills/quick-mr-workflow',
  },
  content: `---
name: Quick MR / PR & Conflict Resolution Workflow
description: Orchestrates progressive full-branch diff inspection, structured or incremental MR/PR authoring, pre-merge conflict verification, and isolated merge/* dual-MR conflict resolution.
keywords: [quick mr, quick pr, create mr, create pr, open mr, open pr, merge request, pull request]
afterTools: [yggit_preflight_mr_pipeline, yggit_inspect_branch_changes_overview, yggit_prepare_conflict_merge_worktree]
compactHint: Run yggit_preflight_mr_pipeline & L0/L1 branch diff tools first. Never dump full raw diffs. Clean: upsert 1 MR/PR. Conflict: upsert primary MR + resolve in isolated merge/* worktree & upsert 2nd MR.
---

# Quick MR / PR & Isolated Conflict Resolution SOP

Follow this end-to-end procedure whenever creating or updating a Merge Request (GitLab) or Pull Request (GitHub) for \`sourceBranch -> targetBranch\`:

## 1. Preflight Sync & Two-Tier Progressive Diff Inspection (Zero Context Overload)

1. **Sync & Pre-Merge Gate**:
   - Call \`yggit_preflight_mr_pipeline(sourceBranch, targetBranch, pushSource=true)\`.
   - If \`ok === false\` (\`blockedStage\` is returned), stop immediately and present the blocking check finding and remediation to the user.
2. **L0 Full-Branch Overview**:
   - Call \`yggit_inspect_branch_changes_overview(sourceBranch, targetBranch)\` to obtain the Three-Dot net file list (\`merge-base..source\`), commit summaries, \`isConfig\` flags, and \`existingOpenMr\`.
3. **L1 Selective Diff Reading**:
   - **NEVER** request all files or large lockfiles (\`isGeneratedOrLock: true\`) at once.
   - Call \`yggit_read_branch_file_diff\` in focused batches (3-8 paths per call) covering:
     1. Core business logic, API, and schema files with meaningful additions or deletions;
     2. **Every** file flagged \`isConfig: true\` so configuration impacts are verified accurately.
   - If \`existingOpenMr?.lastUpdateMarkerSha\` exists, pass \`baseShaOverride: lastUpdateMarkerSha\` to inspect only newly added changes since the previous update.

## 2. Authoring Standards (First Creation vs Idempotent Incremental Append)

Write all section headings and descriptions in the user's active conversation language. Never expose real secrets, tokens, or passwords in descriptions.

- **Case A - New MR/PR (\`existingOpenMr === null\`)**: pass \`description\` to \`yggit_create_or_update_merge_request\` structured with localized equivalents of:
  1. \`## Background\` - Merge direction (\`<source> -> <target>\`) and business or technical purpose.
  2. \`## Core Changes\` - Thematic summary of *what changed*, *why*, and *where reviewers should focus* (do not merely paste commit titles).
  3. \`## Configuration Impact\` - Mandatory section: list each \`isConfig\` file with changed keys, non-sensitive old -> new default values, compatibility, and rollback notes (explicitly label format-only config diffs as non-logical; explicitly state when no configuration files were modified).
  4. \`## Verification & Gates\` - Checklist \`[x]\` for passed preflight, pre-merge, and custom check events, and \`[ ]\` for pending manual regression checks.
  5. \`## Risks & Review Focus\` - Include any \`warned\` check findings, deleted upstream symbols, or conflict resolution notes.
  6. \`## Commit Index\` - Concise index of up to 20 commits (\`<shortSha> <subject>\`).

- **Case B - Existing Open MR/PR (\`existingOpenMr !== null\`)**:
  - Do **NOT** rewrite historical description text. Pass \`updateSectionMarkdown\` (a localized \`## Latest Update: \`<shortSha>\`\` section summarizing only new commits, affected files, and config delta) plus \`sourceTipSha\` so Yggit preserves human-authored notes.

## 3. Clean Path vs Conflict Dual-MR Resolution Path

- **If \`hasConflicts === false\` (Clean Path)**:
  - Call \`yggit_create_or_update_merge_request\` once for \`sourceBranch -> targetBranch\` (passing \`sourceTipSha\`) and return the MR/PR link and check summary.

- **If \`hasConflicts === true\` (Isolated Dual-MR Conflict Resolution Path)**:
  - Do **NOT** stop after creating a conflicting MR/PR, and **NEVER** merge \`target\` directly back into \`source\` or touch the user's active working tree:
  1. **Ensure Primary MR/PR Exists**: Call \`yggit_create_or_update_merge_request\` for \`sourceBranch -> targetBranch\`, noting in the Risks section that conflicts with \`<target>\` will be resolved via a dedicated \`merge/*\` companion MR/PR.
  2. **Open Isolated Merge Worktree**: Call \`yggit_prepare_conflict_merge_worktree(sourceBranch, targetBranch)\`.
  3. **Six-Step Semantic Conflict Resolution**:
     - Read each conflicted file via \`yggit_read_conflict_worktree_file\` (and read neighboring downstream caller or type files if signatures changed).
     - Strip formatting, whitespace, and import-order noise (noise in \`source\` must not overwrite \`target\`).
     - Prioritize \`source\` business intent only where \`source\` intentionally changed behavior; otherwise retain \`target\` baseline behavior.
     - **Carry \`source\` intent on \`target\`'s latest structure**: adapt \`source\` logic to \`target\`'s renamed variables, updated types or APIs, and downstream call chains (set \`isCallChainAdaptation: true\` if adapting a non-conflicted caller file).
     - Write each resolved file via \`yggit_write_conflict_worktree_file\` with zero leftover \`<<<<<<<\` / \`=======\` / \`>>>>>>>\` markers and zero unrelated refactoring.
  4. **Finalize & Verify Gates**: Call \`yggit_finalize_conflict_merge_worktree(sessionId)\` to verify zero markers, scope isolation, and \`TARGET_DRIFT=none\`, and push \`merge/*\`.
  5. **Create Companion Conflict-Resolution MR/PR**: Call \`yggit_create_or_update_merge_request\` for \`mergeBranch -> targetBranch\` (title \`Resolve conflicts: <source> -> <target>\`), cross-referencing the primary MR (\`!iid\` / \`#number\`) and documenting per-file conflict choices, structural or call-chain adaptations, and any business assumptions requiring human review.
  6. **Strict Redline**: Never auto-merge any MR/PR into the target branch.
`,
  enabled: true,
  trusted: true,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
}
