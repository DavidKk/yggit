---
name: yggit-skill-authoring
description: Guide for writing or modifying Agent Skills and Workdesk Watch Rules in the Yggit project, ensuring correct mode separation, capability declaration, and zero blind git/shell command usage.
---

# Yggit Skill Authoring Standard

When authoring or updating any Skill in Yggit (`lib/skills/presets.ts`, `lib/skills/watch-presets.ts`, `SKILL.md`, or via `create_skill`), follow these rules **before writing any instructions**:

1. **Choose the Right Engine First**:
   - Deterministic rules (secret regex scanning, case-sensitivity checks, ahead/behind counts, stale branch/stash pruning) belong to **Workdesk Program Tasks** (`lib/workdesk/detectors/`, `lib/workdesk/program-tasks.ts`) with optional on-demand AI review (`workdesk-agent-review.ts`)—never duplicate them as Pure Agent Watch Skills.
2. **Never Mix the Two Skill Modes**:
   - **Workdesk Background Watch Skills (`awarenessEnabled: true`)**: Run single-turn JSON evaluation without tool calling (`services/git/workdesk-skill-watch-runner.ts`). **NEVER** instruct a Workdesk Watch Skill to execute `run_git_command`, `git diff`, `git log`, `git merge-tree`, or shell commands. Instead, declare the read-only `contextCapabilities` (`upstreamSyncDelta`, `unpushedDiffs`, `stashDigest`, `crossRepoContracts`), `events` (`sync`, `revisit`, `rewrite`), target `category`, and explicit noise-filtering / empty-match silence instructions.
   - **Interactive Chat Skills (`triggers.keywords` + `triggers.afterTools`)**: Run in interactive turns and must prefer specialized Yggit tools (`yggit_audit_branches`, `get_merged_branches`, `get_unmerged_branches`, `check_branch_containment`, `find_commits`, `get_commit_details`, `yggit_inspect_delta_snapshot`, `propose_follow_up_actions`, `list_workdesk_tasks`, `create_skill`). Use `run_git_command` only as a read-only last resort. Never mutate branches/stashes in read-only inspection flows without confirmation or `propose_follow_up_actions`.
3. **Always Provide Metadata**:
   - Set concise `name`, 1-line `description`, compact summary `compactHint` (<= 180 chars), and `contextCapabilities` / `triggers` accurately.
