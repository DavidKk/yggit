import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import type { MrCustomCheckRule } from '@/lib/git/mr-check-events'
import { findProtectedPathMatches, matchesProtectedRepoPath, parseYggitRepoManifest } from '@/lib/team/repo-manifest'
import type { TeamGovernanceBundle, TeamKnowledgeChunkItem, TeamUserSummary } from '@/lib/team/types'
import { runMrLifecycleStageChecks } from '@/services/git/mr-check-runner'
import { readLocalYggitRepoManifest } from '@/services/team/repo-manifest-reader'
import type { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import { handleTeamMcpJsonRpc } from '@/services/team-server/mcp-handler'
import { filterMrCheckRulesForUser, filterTeamSkillsForUser } from '@/services/team-server/skills-helper'
import type { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

describe('Stage 4: Repository .yggit.json SOP manifest & group-scoped SOP governance', () => {
  it('registers get:/api/git/repo-manifest under local-only repo:read policy', () => {
    expect(resolveRequiredPermissionForPolicy('get:/api/git/repo-manifest')).toBe('repo:read')
    expect(resolveApiAccessScope('get:/api/git/repo-manifest')).toBe('local-only')
  })

  it('parses valid .yggit.json manifests, ignores unknown fields, and enforces size/version guards', () => {
    const parsed = parseYggitRepoManifest(
      JSON.stringify({
        version: 1,
        defaultTargetBranch: 'release/main',
        protectedPaths: ['./db/migrations/**', '/services/auth/', 'pnpm-lock.yaml'],
        requiredMrCheckIds: ['team_rule_temp_branch_guard'],
        teamSpecDocIds: ['spec-auth-v2'],
        recommendedSkillNames: ['website-frontend-release'],
        watchHints: ['Keep schema migrations backward-compatible'],
        arbitraryShellCommand: 'rm -rf /',
      })
    )

    expect(parsed).toEqual({
      version: 1,
      defaultTargetBranch: 'release/main',
      protectedPaths: ['db/migrations/**', 'services/auth/', 'pnpm-lock.yaml'],
      requiredMrCheckIds: ['team_rule_temp_branch_guard'],
      teamSpecDocIds: ['spec-auth-v2'],
      recommendedSkillNames: ['website-frontend-release'],
      watchHints: ['Keep schema migrations backward-compatible'],
    })
    expect((parsed as unknown as Record<string, unknown>).arbitraryShellCommand).toBeUndefined()

    expect(parseYggitRepoManifest(JSON.stringify({ version: 2 }))).toBeNull()
    expect(parseYggitRepoManifest('not-json')).toBeNull()
    expect(parseYggitRepoManifest('{"version":1,"pad":"' + 'x'.repeat(70_000) + '"}')).toBeNull()
  })

  it('matches protectedPaths globs and directory prefixes accurately', () => {
    const patterns = ['db/migrations/**', 'services/auth', '*.lock', 'package.json']
    expect(matchesProtectedRepoPath('db/migrations/20261218_init.sql', patterns)).toBe(true)
    expect(matchesProtectedRepoPath('services/auth/token.ts', patterns)).toBe(true)
    expect(matchesProtectedRepoPath('yarn.lock', patterns)).toBe(true)
    expect(matchesProtectedRepoPath('components/Button.tsx', patterns)).toBe(false)

    expect(findProtectedPathMatches(['components/Button.tsx', './services/auth/policy.ts', 'db/migrations/01.sql'], patterns)).toEqual([
      'db/migrations/01.sql',
      'services/auth/policy.ts',
    ])
  })

  it('reads regular .yggit.json from disk and rejects symlinks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-manifest-test-'))
    try {
      expect(readLocalYggitRepoManifest(tmpDir)).toBeNull()

      const manifestFile = path.join(tmpDir, '.yggit.json')
      fs.writeFileSync(
        manifestFile,
        JSON.stringify({
          version: 1,
          protectedPaths: ['services/team-server/**'],
          requiredMrCheckIds: ['team_rule_temp_branch_guard'],
        }),
        'utf8'
      )
      const loaded = readLocalYggitRepoManifest(tmpDir)
      expect(loaded?.protectedPaths).toEqual(['services/team-server/**'])
      expect(loaded?.requiredMrCheckIds).toEqual(['team_rule_temp_branch_guard'])

      const linkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-manifest-symlink-'))
      try {
        fs.symlinkSync(manifestFile, path.join(linkDir, '.yggit.json'))
        expect(readLocalYggitRepoManifest(linkDir)).toBeNull()
      } finally {
        fs.rmSync(linkDir, { recursive: true, force: true })
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('filters teamSkills and mrCheckRules by user group membership while keeping pre-approved disabled rules in scope', () => {
    const frontendUser: TeamUserSummary = {
      id: 'usr_fe',
      username: 'alice',
      displayName: 'Alice',
      role: 'developer',
      permissions: [],
      disabled: false,
      source: 'builtin',
      groupIds: ['grp_frontend'],
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    }

    const skills = filterTeamSkillsForUser(
      [
        { id: 's_all', name: 'Global SOP', description: '', content: '# Global', enabled: true, sourceType: 'local', updatedAt: '' },
        {
          id: 's_fe',
          name: 'Frontend SOP',
          description: '',
          content: '# FE',
          enabled: true,
          groupIds: ['grp_frontend'],
          sourceType: 'local',
          updatedAt: '',
        },
        {
          id: 's_infra',
          name: 'Infra SOP',
          description: '',
          content: '# Infra',
          enabled: true,
          groupIds: ['grp_infra'],
          sourceType: 'local',
          updatedAt: '',
        },
      ],
      frontendUser
    )
    expect(skills.map((s) => s.id)).toEqual(['s_all', 's_fe'])

    const rules: MrCustomCheckRule[] = [
      {
        id: 'r_global',
        name: 'Global Rule',
        enabled: true,
        stage: 'before_sync',
        severity: 'warning',
        executor: { kind: 'builtin' },
      },
      {
        id: 'r_fe_optional',
        name: 'FE Optional Repo Rule',
        enabled: false,
        groupIds: ['grp_frontend'],
        stage: 'before_sync',
        severity: 'blocking',
        executor: { kind: 'branch-glob-policy', config: { blockedSourceGlobs: ['wip/*'] } },
      },
      {
        id: 'r_infra_only',
        name: 'Infra Rule',
        enabled: true,
        groupIds: ['grp_infra'],
        stage: 'before_sync',
        severity: 'blocking',
        executor: { kind: 'builtin' },
      },
    ]

    const filteredRules = filterMrCheckRulesForUser(rules, frontendUser)
    expect(filteredRules.map((r) => r.id)).toEqual(['r_global', 'r_fe_optional'])
    expect(filteredRules.find((r) => r.id === 'r_fe_optional')?.enabled).toBe(false)
  })

  it('activates pre-approved disabled MR check rules declared in .yggit.json requiredMrCheckIds and ignores unknown IDs', async () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-mr-manifest-'))
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' })
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' })
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' })
      fs.writeFileSync(path.join(repoDir, 'README.md'), '# hello\n', 'utf8')
      fs.writeFileSync(
        path.join(repoDir, '.yggit.json'),
        JSON.stringify({
          version: 1,
          requiredMrCheckIds: ['team_rule_temp_branch_guard', 'untrusted_unknown_rule'],
        }),
        'utf8'
      )
      execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' })
      execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: repoDir, stdio: 'ignore' })

      const preApprovedDisabledRule: MrCustomCheckRule = {
        id: 'team_rule_temp_branch_guard',
        name: 'Block WIP Branches',
        enabled: false,
        stage: 'before_sync',
        severity: 'blocking',
        executor: {
          kind: 'branch-glob-policy',
          config: { blockedSourceGlobs: ['wip/*'] },
        },
      }

      const report = await runMrLifecycleStageChecks({
        stage: 'before_sync',
        repoPath: repoDir,
        sourceBranch: 'wip/experiment',
        targetBranch: 'main',
        extraRules: [preApprovedDisabledRule],
      })

      expect(report.blocked).toBe(true)
      expect(report.findings.some((f) => f.ruleId === 'team_rule_temp_branch_guard' && f.status === 'blocked')).toBe(true)
      expect(report.findings.some((f) => f.ruleId === 'untrusted_unknown_rule')).toBe(false)
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true })
    }
  })

  it('hydrates linkedSpecChunks and activeGroupIds via Team MCP yggit_get_team_governance', async () => {
    const user: TeamUserSummary = {
      id: 'usr_1',
      username: 'bob',
      displayName: 'Bob',
      role: 'developer',
      permissions: [],
      disabled: false,
      source: 'builtin',
      groupIds: ['grp_core'],
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    }
    const mockGov: TeamGovernanceBundle = {
      teamName: 'Core Team',
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [],
    }
    const mockChunks: TeamKnowledgeChunkItem[] = [
      {
        id: 'spec-core::0',
        docId: 'spec-core',
        repoScope: '*',
        heading: 'Database Rules',
        content: 'Never drop columns without two-phase migration.',
        score: 1,
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ]

    const authStore = {
      getEffectiveGovernanceBundle: jest.fn().mockResolvedValue(mockGov),
    } as unknown as TeamAuthAndConfigStore

    const vectorStore = {
      listKnowledgeChunksByDocIds: jest.fn().mockResolvedValue(mockChunks),
    } as unknown as TeamVectorKnowledgeStore

    const rpcRes = await handleTeamMcpJsonRpc({
      user,
      authStore,
      vectorStore,
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'yggit_get_team_governance',
          arguments: {
            repoIdentity: 'github.com/org/core',
            teamSpecDocIds: ['spec-core'],
          },
        },
      },
    })

    expect(rpcRes.status).toBe(200)
    const body = rpcRes.body as { result?: { content?: Array<{ type: string; text: string }>; isError?: boolean } }
    expect(body.result?.isError).toBe(false)
    expect(JSON.parse(body.result?.content?.[0]?.text || '{}')).toEqual({
      repoIdentity: 'github.com/org/core',
      activeGroupIds: ['grp_core'],
      governance: mockGov,
      linkedSpecChunks: mockChunks,
    })
  })
})
