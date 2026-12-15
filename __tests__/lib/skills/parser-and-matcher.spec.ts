import { buildSkillsSystemPrompt, collectSkillDependentToolNames, extractSkillMatchContext, matchSkillsForAction, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { PRESET_SKILLS } from '@/lib/skills/presets'
import { checkAndUpdateGitHubSkill, discoverSkillsFromGitHub } from '@/lib/skills/providers/github-provider'
import { deleteSkill, isReadOnlySystemSkill, reconcilePresetSkills, saveSkill, toggleSkill } from '@/lib/skills/storage'
import type { SkillDescriptor } from '@/lib/skills/types'
import { inferWorkdeskDefaultsForSkill } from '@/lib/workdesk/agent-tasks'

describe('Agent Skills Parser & Matcher', () => {
  it('parses standard SKILL.md with YAML frontmatter', () => {
    const raw = `---
name: Go Concurrency Review
description: Guidelines for detecting race conditions and goroutine leaks in Go code.
author: Security Team
version: 1.2.0
---

# Go Concurrency Review Workflow

1. Check for shared state without mutex protection.
2. Ensure channels are closed properly.
`
    const parsed = parseSkillMarkdown(raw)
    expect(parsed.name).toBe('Go Concurrency Review')
    expect(parsed.description).toBe('Guidelines for detecting race conditions and goroutine leaks in Go code.')
    expect(parsed.metadata.author).toBe('Security Team')
    expect(parsed.metadata.version).toBe('1.2.0')
    expect(parsed.body).toContain('1. Check for shared state without mutex protection.')
  })

  it('falls back to markdown headings when frontmatter is absent', () => {
    const raw = `# Performance Optimization Guide

Focus on memory allocations and database indexes.
`
    const parsed = parseSkillMarkdown(raw)
    expect(parsed.name).toBe('Performance Optimization Guide')
    expect(parsed.description).toBe('Focus on memory allocations and database indexes.')
  })

  it('matches skills based on user prompt semantics', () => {
    const skills: SkillDescriptor[] = [
      {
        id: 'review-skill',
        name: 'Code Review Standards',
        description: 'Code review guidelines for Git commits.',
        source: { type: 'builtin', uri: 'builtin://cr' },
        content: 'Review carefully.',
        enabled: true,
        trusted: true,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'conflict-skill',
        name: 'Conflict Diagnosis',
        description: 'Resolves 3-way git conflicts.',
        source: { type: 'builtin', uri: 'builtin://conflict' },
        content: 'Reconcile 3-way diffs.',
        enabled: true,
        trusted: true,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'disabled-skill',
        name: 'Disabled Review',
        description: 'Should not match when disabled.',
        source: { type: 'builtin', uri: 'builtin://disabled' },
        content: 'Disabled.',
        enabled: false,
        trusted: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ]

    const matchedForCr = matchSkillsForPrompt('请帮我 review feature/login 分支的代码', skills)
    expect(matchedForCr.some((s) => s.id === 'review-skill')).toBe(true)
    expect(matchedForCr.some((s) => s.id === 'disabled-skill')).toBe(false)

    const matchedForConflict = matchSkillsForPrompt('master 和 feature 有冲突，请帮我分析 merge base', skills)
    expect(matchedForConflict.some((s) => s.id === 'conflict-skill')).toBe(true)

    const promptText = buildSkillsSystemPrompt(matchedForCr)
    expect(promptText).toContain('[Active Agent Skills]')
    expect(promptText).toContain('Review carefully.')
  })

  describe('GitHub Provider discovery & update', () => {
    const originalFetch = globalThis.fetch

    afterEach(() => {
      globalThis.fetch = originalFetch
    })

    it('discovers multiple skills from GitHub tree API', async () => {
      globalThis.fetch = jest.fn().mockImplementation((url: string) => {
        if (url.includes('/git/trees/')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              tree: [
                { path: 'agent-skills/go/code-review/SKILL.md', type: 'blob' },
                { path: 'agent-skills/frontend/react-review/SKILL.md', type: 'blob' },
                { path: 'README.md', type: 'blob' },
              ],
            }),
          } as Response)
        }
        if (url.includes('code-review')) {
          return Promise.resolve({
            ok: true,
            text: async () => '---\nname: Go Review\ndescription: Go review skill\n---\n# Guidelines',
          } as Response)
        }
        return Promise.resolve({
          ok: true,
          text: async () => '---\nname: React Review\ndescription: React review skill\n---\n# Guidelines',
        } as Response)
      })

      const skills = await discoverSkillsFromGitHub({
        repo: 'owner/agent-skills',
        directory: 'agent-skills',
      })

      expect(skills).toHaveLength(2)
      expect(skills[0].name).toBe('Go Review')
      expect(skills[1].name).toBe('React Review')
    })

    it('checks and updates GitHub skill when content changes', async () => {
      globalThis.fetch = jest.fn().mockResolvedValue({
        ok: true,
        text: async () => '---\nname: Go Review v2\ndescription: Updated description\n---\n# New Guidelines',
      } as Response)

      const existingSkill: SkillDescriptor = {
        id: 'gh_owner_repo_skill',
        name: 'Go Review',
        description: 'Old description',
        source: {
          type: 'github',
          uri: 'https://github.com/owner/repo',
          branch: 'main',
          directory: 'skills/go',
        },
        content: '---\nname: Go Review\ndescription: Old description\n---\n# Guidelines',
        enabled: true,
        trusted: true,
        createdAt: 0,
        updatedAt: 0,
      }

      const updateCheck = await checkAndUpdateGitHubSkill(existingSkill)
      expect(updateCheck.hasUpdate).toBe(true)
      expect(updateCheck.updatedSkill?.name).toBe('Go Review v2')
      expect(updateCheck.updatedSkill?.description).toBe('Updated description')
    })
  })

  describe('Declarative triggers, graded injection, and editable preset reconciliation', () => {
    it('parses triggers.keywords, triggers.afterTools, and compactHint from SKILL.md frontmatter', () => {
      const raw = `---
name: Custom Branch Advisory
description: Recommends branch cleanup.
triggers:
  keywords:
    - 已合并
    - 本地分支
  afterTools: [get_merged_branches, yggit_audit_branches]
compactHint: Check localMergedBranches and propose cleanup.
---

# Advisory Steps
1. List all local branches clearly.
`
      const parsed = parseSkillMarkdown(raw)
      expect(parsed.triggers?.keywords).toEqual(['已合并', '本地分支'])
      expect(parsed.triggers?.afterTools).toEqual(['get_merged_branches', 'yggit_audit_branches'])
      expect(parsed.compactHint).toBe('Check localMergedBranches and propose cleanup.')
    })

    it('parses actions frontmatter and matches enabled skills by action name', () => {
      const parsed = parseSkillMarkdown('---\nname: Action Skill\ndescription: Custom\nactions: [branch_naming, commit_message]\n---\nBody')
      expect(parsed.triggers?.actions).toEqual(['branch_naming', 'commit_message'])

      const branchActionMatches = matchSkillsForAction('branch_naming', PRESET_SKILLS)
      expect(branchActionMatches.some((s) => s.id === 'builtin_branch_naming_conventions')).toBe(true)
      const commitActionMatches = matchSkillsForAction('commit_message', PRESET_SKILLS)
      expect(commitActionMatches.some((s) => s.id === 'builtin_commit_linter')).toBe(true)
    })

    it('matches skills via afterTools context on short follow-ups and supports compact vs full injection', () => {
      const context = extractSkillMatchContext([
        { role: 'user', content: '找出已经合并到 master 的' },
        { role: 'tool', name: 'get_merged_branches', content: '{}' },
      ])
      const matched = matchSkillsForPrompt('本地的分支有哪些？', PRESET_SKILLS, context)
      expect(matched.some((s) => s.presetId === 'builtin_branch_hygiene_advisory')).toBe(true)

      const compactPrompt = buildSkillsSystemPrompt(matched, 'compact')
      expect(compactPrompt).toContain('[Active Agent Skills (Compact)]')
      expect(compactPrompt.length).toBeLessThan(700)

      const fullPrompt = buildSkillsSystemPrompt(matched, 'full')
      expect(fullPrompt).toContain('[Active Agent Skills]')
      expect(fullPrompt).toContain('propose_follow_up_actions')
    })

    it('reconciles new and upgraded presets without overwriting customized or dismissed user skills', () => {
      const existing: SkillDescriptor[] = [
        {
          ...PRESET_SKILLS[0],
          content: 'User edited rules: do not delete hotfix/*',
          isCustomized: true,
          enabled: false,
        },
        {
          ...PRESET_SKILLS[2],
          presetVersion: 0,
          content: 'Stale default content',
          isCustomized: false,
          enabled: false,
        },
      ]
      const dismissed = new Set(['builtin_stash_hygiene_advisory'])
      const { merged, changed } = reconcilePresetSkills(existing, dismissed, PRESET_SKILLS)

      // Customized skill stays untouched
      const customized = merged.find((s) => s.id === PRESET_SKILLS[0].id)
      expect(customized?.content).toBe('User edited rules: do not delete hotfix/*')
      expect(customized?.enabled).toBe(false)

      // Uncustomized older preset upgrades cleanly while keeping user enabled=false preference
      const upgraded = merged.find((s) => s.id === PRESET_SKILLS[2].id)
      expect(upgraded?.presetVersion).toBe(PRESET_SKILLS[2].presetVersion)
      expect(upgraded?.content).toBe(PRESET_SKILLS[2].content)
      expect(upgraded?.enabled).toBe(false)

      // Dismissed preset is not resurrected while missing presets are added
      expect(merged.some((s) => s.presetId === 'builtin_stash_hygiene_advisory')).toBe(false)
      expect(merged.some((s) => s.presetId === 'builtin_conflict_resolution')).toBe(true)
      expect(changed.length).toBeGreaterThanOrEqual(3)

      // Legacy pre-cleanup Chinese branch hygiene snapshot heals to pure-English current preset even if mistakenly flagged customized
      const legacyBranchHygiene: SkillDescriptor[] = [
        {
          ...PRESET_SKILLS[0],
          presetVersion: 1,
          isCustomized: true,
          content: '---\nname: Branch Hygiene & Cleanup Advisory\ndescription: Guides merged/unmerged branch follow-ups\n---\n(e.g. "本地的分支有哪些？")',
        },
      ]
      const healed = reconcilePresetSkills(legacyBranchHygiene, new Set(), PRESET_SKILLS)
      const healedBranch = healed.merged.find((s) => s.id === 'builtin_branch_hygiene_advisory')
      expect(healedBranch?.isCustomized).toBe(false)
      expect(healedBranch?.content).toBe(PRESET_SKILLS[0].content)
    })

    it('prioritizes builtin_yggit_skill_authoring Meta-Skill when writing skills or listing skills/tasks', async () => {
      const ctx = extractSkillMatchContext([
        { role: 'user', content: '查看现有规则' },
        { role: 'tool', name: 'list_skills', content: '[]' },
      ])
      const byPrompt = matchSkillsForPrompt('帮我写个 skill 监控 release 分支', PRESET_SKILLS)
      const byAfterTool = matchSkillsForPrompt('创建一个新规则', PRESET_SKILLS, ctx)
      expect(byPrompt.some((s) => s.id === 'builtin_yggit_skill_authoring')).toBe(true)
      expect(byAfterTool.some((s) => s.id === 'builtin_yggit_skill_authoring')).toBe(true)

      const authoringPreset = PRESET_SKILLS.find((s) => s.id === 'builtin_yggit_skill_authoring')!
      expect(authoringPreset.readOnly).toBe(true)
      expect(isReadOnlySystemSkill(authoringPreset)).toBe(true)

      // Even if dismissed or marked disabled/customized in legacy storage, reconciliation enforces readOnly system state
      const reconciled = reconcilePresetSkills(
        [{ ...authoringPreset, enabled: false, isCustomized: true, readOnly: false }],
        new Set(['builtin_yggit_skill_authoring']),
        PRESET_SKILLS
      )
      const restoredAuthoring = reconciled.merged.find((s) => s.id === 'builtin_yggit_skill_authoring')
      expect(restoredAuthoring?.readOnly).toBe(true)
      expect(restoredAuthoring?.enabled).toBe(true)
      expect(restoredAuthoring?.isCustomized).toBe(false)

      await expect(saveSkill({ ...authoringPreset, content: 'mutated' })).rejects.toThrow(/read-only/i)
      await expect(deleteSkill('builtin_yggit_skill_authoring')).rejects.toThrow(/read-only/i)
      await expect(toggleSkill('builtin_yggit_skill_authoring', false)).resolves.toBeUndefined()
    })

    it('keeps every preset skill healthy and in English across name, description, compactHint, and markdown body', () => {
      const cjkRe = /[\u4e00-\u9fff]/
      const seenIds = new Set<string>()
      expect(PRESET_SKILLS.length).toBeGreaterThanOrEqual(13)

      for (const preset of PRESET_SKILLS) {
        expect(seenIds.has(preset.id)).toBe(false)
        seenIds.add(preset.id)
        expect(preset.presetId).toBe(preset.id)
        expect(preset.name.trim().length).toBeGreaterThan(0)
        expect(preset.description.trim().length).toBeGreaterThan(0)
        expect(preset.compactHint?.trim().length).toBeGreaterThan(0)

        const parsed = parseSkillMarkdown(preset.content)
        expect(parsed.name).toBe(preset.name)
        expect(parsed.description).toBe(preset.description)
        expect(parsed.body.trim().length).toBeGreaterThan(0)

        expect(preset.name).not.toMatch(cjkRe)
        expect(preset.description).not.toMatch(cjkRe)
        expect(preset.compactHint).not.toMatch(cjkRe)
        expect(preset.content).not.toMatch(cjkRe)
        expect(JSON.stringify(preset)).not.toMatch(cjkRe)
        expect(parsed.body).not.toMatch(cjkRe)

        if (preset.awarenessEnabled) {
          expect(preset.contextCapabilities?.length).toBeGreaterThan(0)
          expect(parsed.contextCapabilities).toEqual(preset.contextCapabilities)
          expect(preset.awareness?.scope?.events?.length).toBeGreaterThan(0)
          expect(parsed.body).not.toMatch(/run_git_command|git diff|git log|git merge-tree/)

          const defaults = inferWorkdeskDefaultsForSkill(preset)
          expect(defaults.contextCapabilities).toEqual(preset.contextCapabilities)
        }
      }
    })

    it('parses scope, requiredTools, mcpServers and resolves Skill-first routing across paraphrased prompts', () => {
      const raw = `---
name: Jira Release Audit
description: Check Jira release issues before merging release branches.
scope: workdesk
requiredTools: [execute_workdesk_batch, yggit_inspect_remote_repo]
mcpServers: [jira]
compactHint: Check Jira release issues via mcp__jira__* before running batch actions.
---

# Jira Release Audit

1. Search linked Jira tickets via MCP.
`
      const parsed = parseSkillMarkdown(raw)
      expect(parsed.triggers?.scope).toBe('workdesk')
      expect(parsed.triggers?.requiredTools).toEqual(['execute_workdesk_batch', 'yggit_inspect_remote_repo'])
      expect(parsed.triggers?.mcpServers).toEqual(['jira'])
      expect(parsed.compactHint).toBe('Check Jira release issues via mcp__jira__* before running batch actions.')

      const repoOnlySkill: SkillDescriptor = {
        id: 'repo-only-skill',
        name: 'Single Repo Cleanup',
        description: 'Clean local merged branches inside a single git repository.',
        source: { type: 'local', uri: 'local://repo-only' },
        content: 'Clean single repo merged branches.',
        triggers: { scope: 'repo', keywords: ['clean', 'merged', 'branch'] },
        enabled: true,
        trusted: true,
        createdAt: 0,
        updatedAt: 0,
      }

      const workdeskMatches = matchSkillsForPrompt('帮我把那些合到主干没用的分支全清理了', [...PRESET_SKILLS, repoOnlySkill], {
        workspaceScope: 'workdesk',
      })
      expect(workdeskMatches.some((s) => s.id === 'builtin_workdesk_batch_sop')).toBe(true)
      expect(workdeskMatches.some((s) => s.id === 'repo-only-skill')).toBe(false)

      const availableNames = new Set(['execute_workdesk_batch', 'yggit_inspect_remote_repo', 'mcp__jira__search_issues', 'mcp__slack__post_message'])
      const pinned = collectSkillDependentToolNames(
        [
          {
            id: 'jira-sop',
            name: parsed.name || 'Jira Release Audit',
            description: parsed.description || '',
            source: { type: 'local', uri: 'local://jira' },
            content: raw,
            triggers: parsed.triggers,
            enabled: true,
            trusted: true,
            createdAt: 0,
            updatedAt: 0,
          },
        ],
        availableNames
      )
      expect(pinned).toEqual(expect.arrayContaining(['execute_workdesk_batch', 'yggit_inspect_remote_repo', 'mcp__jira__search_issues']))
      expect(pinned).not.toContain('mcp__slack__post_message')
    })
  })
})
