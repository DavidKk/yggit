import { buildSkillsSystemPrompt, extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { PRESET_SKILLS } from '@/lib/skills/presets'
import { checkAndUpdateGitHubSkill, discoverSkillsFromGitHub } from '@/lib/skills/providers/github-provider'
import { reconcilePresetSkills } from '@/lib/skills/storage'
import type { SkillDescriptor } from '@/lib/skills/types'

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
    })

    it('prioritizes builtin_yggit_skill_authoring Meta-Skill when writing skills or listing skills/tasks', () => {
      const ctx = extractSkillMatchContext([
        { role: 'user', content: '查看现有规则' },
        { role: 'tool', name: 'list_skills', content: '[]' },
      ])
      const byPrompt = matchSkillsForPrompt('帮我写个 skill 监控 release 分支', PRESET_SKILLS)
      const byAfterTool = matchSkillsForPrompt('创建一个新规则', PRESET_SKILLS, ctx)
      expect(byPrompt.some((s) => s.id === 'builtin_yggit_skill_authoring')).toBe(true)
      expect(byAfterTool.some((s) => s.id === 'builtin_yggit_skill_authoring')).toBe(true)
    })
  })
})
