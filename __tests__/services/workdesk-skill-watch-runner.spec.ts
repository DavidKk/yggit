import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { buildDefaultSeededPresetTasks, evaluateAgentTaskAgainstDelta, matchBranchPatterns, WORKDESK_TASK_PRESETS } from '@/lib/workdesk/agent-tasks'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { detectCodeReview } from '@/lib/workdesk/detectors/code-review'
import { detectStandardHygiene } from '@/lib/workdesk/detectors/standard-hygiene'
import { WORKDESK_PROGRAM_TASKS } from '@/lib/workdesk/program-tasks'
import {
  isSensitiveCommitError,
  isSensitiveFilePath,
  redactSensitiveContentForAi,
  scanCommitMessageForSecrets,
  scanDiffTextForSecrets,
} from '@/lib/workdesk/sensitive-commit-guard'
import type { ActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { gitCommit } from '@/services/git/operations'
import { scanLocalRepoSensitiveFindings } from '@/services/git/sensitive-scan'
import { getTrunkConflictContextForRepo } from '@/services/git/watch-eval-cache'
import { reviewWorkdeskItemWithAgent } from '@/services/git/workdesk-agent-review'
import { createServerAgentTask, listServerAgentTasks, runServerAgentWorkdeskTask } from '@/services/git/workdesk-agent-tasks-store'
import { writeStagedDeltaBundle } from '@/services/git/workdesk-delta-store'
import { runAllEnabledServerWorkdeskTasksLive, runServerAgentWorkdeskTaskWithLiveScan, runSyncTriggeredWatchTasks } from '@/services/git/workdesk-skill-watch-runner'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  }).trim()
}

const FAKE_SERVER_TARGET: ActiveServerLlmTarget = {
  profileId: 'test-profile',
  profileName: 'Test LLM',
  config: {
    provider: 'openai',
    model: 'gpt-4o-mini',
    stream: false,
  },
}

describe('Workdesk Program Tasks + Pure Agent Skill Watch runner', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-watch-runner-'))
  let storeDir: string

  beforeEach(() => {
    storeDir = path.join(root, `store-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    fs.mkdirSync(storeDir, { recursive: true })
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('prunes all retired presets (including old fake sensitive skill preset) while seeding real P0 semantic watch preset', () => {
    expect(WORKDESK_TASK_PRESETS.some((p) => p.presetId === 'preset_trunk_sync_conflict_watch')).toBe(true)
    expect(buildDefaultSeededPresetTasks().some((t) => t.presetId === 'preset_trunk_sync_conflict_watch')).toBe(true)
    expect(WORKDESK_PROGRAM_TASKS.some((p) => p.id === 'review-sensitive-secrets')).toBe(true)

    fs.writeFileSync(
      path.join(storeDir, 'agent-tasks.json'),
      JSON.stringify({
        version: 1,
        initialized: true,
        tasks: [
          {
            id: 'agent_builtin_sensitive_commit_guard',
            source: 'agent',
            origin: 'preset',
            skillId: 'builtin_sensitive_commit_guard',
            presetId: 'builtin_sensitive_commit_guard',
            title: 'Pre-Commit Sensitive Info Guard',
            description: 'Legacy',
            instruction: 'Legacy',
            category: 'review',
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'agent_preset_release_readiness',
            source: 'agent',
            origin: 'preset',
            presetId: 'preset_release_readiness',
            title: 'Release Branch Readiness',
            description: 'Legacy',
            instruction: 'Legacy',
            category: 'merge',
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
      'utf8'
    )

    const tasks = listServerAgentTasks(storeDir)
    expect(tasks.some((t) => t.presetId === 'builtin_sensitive_commit_guard')).toBe(false)
    expect(tasks.some((t) => t.presetId === 'preset_release_readiness')).toBe(false)
    expect(tasks.some((t) => t.presetId === 'preset_trunk_sync_conflict_watch' && t.enabled)).toBe(true)
  })

  it('runs custom Skill Watch tasks with Pure Agent LLM evaluation directly (no deterministic regex pre-filter)', async () => {
    const repoAlpha = path.join(root, 'repo-alpha')
    const repoBeta = path.join(root, 'repo-beta')

    fs.mkdirSync(path.join(repoAlpha, 'src', 'checkout'), { recursive: true })
    git(repoAlpha, ['init', '-b', 'feat/search-ui'])
    git(repoAlpha, ['config', 'user.email', 'dev@example.com'])
    git(repoAlpha, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoAlpha, 'README.md'), 'alpha\n')
    git(repoAlpha, ['add', 'README.md'])
    git(repoAlpha, ['commit', '-m', 'init alpha'])
    fs.writeFileSync(path.join(repoAlpha, 'src', 'checkout', 'cart.css'), '.cart { color: red; }\n')

    fs.mkdirSync(path.join(repoBeta, 'docs'), { recursive: true })
    git(repoBeta, ['init', '-b', 'main'])
    git(repoBeta, ['config', 'user.email', 'dev@example.com'])
    git(repoBeta, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoBeta, 'README.md'), 'beta\n')
    git(repoBeta, ['add', 'README.md'])
    git(repoBeta, ['commit', '-m', 'init beta'])
    fs.writeFileSync(path.join(repoBeta, 'docs', 'notes.md'), 'updated docs\n')

    const projects: GitProjectView[] = [
      { id: 'proj_alpha', name: 'repo-alpha', group: 'work', host: 'local', localPath: repoAlpha, httpsUrl: '', local: true, remote: false, authorized: true },
      { id: 'proj_beta', name: 'repo-beta', group: 'work', host: 'local', localPath: repoBeta, httpsUrl: '', local: true, remote: false, authorized: true },
    ]

    const customSkillTask = createServerAgentTask(
      {
        title: 'Check CSS changes missing tests',
        description: 'Custom semantic Skill without pathFilter regexes',
        instruction: 'Identify any repository editing CSS styling in checkout components without companion tests.',
        category: 'review',
        repoFilter: [],
        enabled: true,
      },
      storeDir
    )

    // Without a configured server model, pure Agent watch reports `no_model` cleanly with zero fake hits
    const noModelRes = await runServerAgentWorkdeskTaskWithLiveScan(customSkillTask.id, { baseDir: storeDir, projects, activeTarget: null })
    expect(noModelRes.ok).toBe(true)
    if (noModelRes.ok) {
      expect(noModelRes.matches).toEqual([])
      expect(noModelRes.task.lastRunStatus).toBe('no_model')
    }

    // With an Agent LLM runner, full custom instruction + repo contexts are evaluated directly by the LLM
    const llmPrompts: string[] = []
    const liveRes = await runServerAgentWorkdeskTaskWithLiveScan(customSkillTask.id, {
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_SERVER_TARGET,
      llmRunner: async (opts) => {
        llmPrompts.push(opts.messages.map((m) => m.content).join('\n'))
        return {
          content: JSON.stringify({
            matches: [
              {
                repoKey: 'proj_alpha',
                repoAlias: 'repo-alpha',
                branch: 'feat/search-ui',
                paths: ['src/checkout/cart.css'],
                severity: 'warning',
                summary: 'Checkout CSS was modified without accompanying test changes.',
              },
            ],
          }),
        }
      },
    })

    expect(liveRes.ok).toBe(true)
    if (!liveRes.ok) return
    expect(llmPrompts[0]).toContain('Identify any repository editing CSS styling in checkout components')
    expect(llmPrompts[0]).toContain('repo-alpha')
    expect(liveRes.matches).toHaveLength(1)
    expect(liveRes.matches[0].repoAlias).toBe('repo-alpha')
    expect(liveRes.matches[0].paths).toEqual(['src/checkout/cart.css'])
    expect(liveRes.task.lastRunStatus).toBe('ok')

    const allRes = await runAllEnabledServerWorkdeskTasksLive({
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_SERVER_TARGET,
      bypassCache: true,
      llmRunner: async () => ({ content: '{"matches":[]}' }),
    })
    expect(allRes.tasks.find((t) => t.id === customSkillTask.id)?.lastResults).toEqual([])
  })

  it('aggregates persisted workdesk findings (without items) and staged delta snapshots when snapshotId is omitted', () => {
    const task = createServerAgentTask(
      {
        title: 'Release Watch',
        description: 'Watch release branches and migrations across repos',
        instruction: 'Alert on release/* issues',
        category: 'merge',
        branchFilter: ['release/*'],
        enabled: true,
      },
      storeDir
    )

    const findingMatches = evaluateAgentTaskAgainstDelta(task, null, {
      version: 1,
      lastChecked: Date.now(),
      findings: [
        {
          id: 'f_sync_gamma',
          fingerprint: 'fp_gamma',
          repoId: 'proj_gamma',
          repoAlias: 'gamma-service',
          kind: 'sync',
          source: 'git',
          severity: 'warning',
          lifecycle: 'open',
          freshness: 'fresh',
          target: { name: 'release/2026.1' },
          evidence: { ruleId: 'default-branch-sync', details: { conclusion: '落后远端 3 个提交', behind: 3, stateKind: 'warn' } },
          observedAt: Date.now(),
          baseCommitOid: 'abc',
          engineVersion: '1.0.0',
        },
      ],
    })
    expect(findingMatches.map((m) => m.repoAlias)).toEqual(['gamma-service'])

    writeStagedDeltaBundle(
      {
        version: 1,
        snapshotId: 'snap_test_delta',
        mode: 'local',
        repoKey: 'proj_delta',
        repoAlias: 'delta-api',
        generatedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        skeleton: {
          snapshotId: 'snap_test_delta',
          mode: 'local',
          repoKey: 'proj_delta',
          repoAlias: 'delta-api',
          generatedAt: Date.now(),
          isBaselineInit: false,
          totalCommits: 4,
          totalFilesChanged: 12,
          totalGroups: 1,
          remainingGroupsCount: 0,
          remainingCommitsCount: 0,
          anomalies: [],
          workdeskHeadlines: [],
          groups: [
            {
              groupId: 'grp_1',
              branch: 'release/2026.2',
              ref: 'refs/heads/release/2026.2',
              topModules: ['src/payment/'],
              commitCount: 4,
              fileCount: 12,
              contributorsCount: 1,
              riskFlags: ['sensitive_path'],
              anomalyKinds: [],
              sampleOid: 'deadbeef',
              sampleSubject: 'touch checkout API',
            },
          ],
        },
        commits: [],
        fileHotspots: [{ path: 'src/payment/stripe.ts', branch: 'release/2026.2', touches: 4, contributorsCount: 1, isHighRisk: true }],
        anomalyEvidence: {},
      },
      storeDir
    )

    const aggregated = runServerAgentWorkdeskTask(task.id, undefined, storeDir)
    expect(aggregated.ok).toBe(true)
    if (!aggregated.ok) return
    expect((aggregated.matches || []).map((m) => m.repoAlias)).toContain('delta-api')
  })

  it('detects common tokens, .env, code diffs, and commit messages in program tasks and redacts before Agent review', async () => {
    const patterns = ['main', 'master', 'release/*']
    expect(matchBranchPatterns('main', patterns)).toBe(true)
    expect(matchBranchPatterns('feature/JZY-3115/merchant-bff-remaining-apis', patterns)).toBe(false)
    expect(matchBranchPatterns('trunk', ['@default'], { defaultBranch: 'trunk' })).toBe(true)

    const fakeOpenAi = ['sk-', 'live_abcdefghijklmnopqrstuvwxyz1234'].join('')
    const fakeStripe = ['sk_', 'live_', '1234567890abcdefghijklmnop'].join('')
    const fakeAnthropic = ['sk-', 'ant-', 'api03-abcdefghijklmnopqrstuvwxyz'].join('')
    const fakeWebhook = ['https://', 'hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'].join('')

    expect(isSensitiveFilePath('.env.local')).not.toBeNull()
    expect(isSensitiveFilePath('.env.example')).toBeNull()
    expect(isSensitiveFilePath('certs/prod.pem')).not.toBeNull()

    const diffHits = scanDiffTextForSecrets(
      [
        'diff --git a/src/config.ts b/src/config.ts',
        '+++ b/src/config.ts',
        `+const openAiKey = "${fakeOpenAi}"`,
        `+const stripeKey = "${fakeStripe}"`,
        `+const claudeKey = "${fakeAnthropic}"`,
        `+const webhook = "${fakeWebhook}"`,
        '+const safePlaceholder = "your_api_key_here"',
      ].join('\n')
    )
    expect(diffHits.length).toBeGreaterThanOrEqual(4)
    expect(redactSensitiveContentForAi(`key=${fakeOpenAi}`)).not.toContain(fakeOpenAi)

    const msgHits = scanCommitMessageForSecrets(`feat: update auth with token ${fakeOpenAi}\n\nconnect to 10.24.8.12\nCo-authored-by: Dev <dev@example.com>`)
    expect(msgHits.some((h) => h.severity === 'blocking')).toBe(true)
    expect(msgHits.some((h) => h.reason.includes('内网 IP'))).toBe(true)
    expect(scanCommitMessageForSecrets('fix: refactor search bar\n\nCo-authored-by: Alice <alice@example.com>')).toEqual([])

    // Program task pipeline: scanLocalRepoSensitiveFindings -> detectCodeReview -> clusterFindingsToCards -> Agent real review
    const bareRemote = path.join(root, 'remote-prog-sec.git')
    const repoDir = path.join(root, 'repo-prog-sec')
    fs.mkdirSync(bareRemote, { recursive: true })
    git(bareRemote, ['init', '--bare', '-b', 'main'])
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    git(repoDir, ['init', '-b', 'main'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])
    git(repoDir, ['remote', 'add', 'origin', bareRemote])
    fs.writeFileSync(path.join(repoDir, 'src/clean.ts'), 'export const v = 1\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'init'])
    git(repoDir, ['push', '-u', 'origin', 'main'])

    // Pre-commit guard blocks sensitive commit message & code secrets until explicitly allowed
    fs.writeFileSync(path.join(repoDir, 'src/clean.ts'), `export const secret = '${fakeOpenAi}'\n`)
    await expect(gitCommit(repoDir, `chore: temp key=${fakeOpenAi}`, { stageAll: true })).rejects.toThrow()
    try {
      await gitCommit(repoDir, `chore: temp key=${fakeOpenAi}`, { stageAll: true })
    } catch (e) {
      expect(isSensitiveCommitError(e)).toBe(true)
    }

    // Explicit allow creates an unpushed commit with both leaked code and leaked commit message
    const forced = await gitCommit(repoDir, `chore: test ${fakeOpenAi}`, { stageAll: true, allowSensitiveCommit: true })
    expect(forced.ok).toBe(true)

    const scanRes = await scanLocalRepoSensitiveFindings(repoDir, 'main', [{ name: 'main', upstream: 'origin/main', ahead: 1 }])
    expect(scanRes.findings.some((f) => f.scope === 'unpushed' && f.filePath === 'src/clean.ts')).toBe(true)
    expect(scanRes.findings.some((f) => f.scope === 'unpushed_message')).toBe(true)

    const fakeLogView: GitLogView = {
      repo: repoDir,
      displayPath: repoDir,
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', upstream: 'origin/main', current: true, tip: forced.hash || '', ahead: 1, behind: 0 }],
      remotes: [],
      tags: [],
      stashes: [],
      worktrees: [],
      submodules: [],
      commits: [],
      hasMore: false,
      marks: {},
      worktree: null,
      sensitiveFindings: scanRes.findings,
    }
    const proj: GitProjectView = {
      id: 'proj-sec',
      name: 'sec-app',
      group: 'work',
      host: 'local',
      localPath: repoDir,
      httpsUrl: '',
      local: true,
      remote: false,
      authorized: true,
    }

    const findings = detectCodeReview({ project: proj, logView: fakeLogView })
    const clustered = clusterFindingsToCards(findings)
    const secCard = clustered.cards.find((c) => c.id === 'review-sensitive-secrets')
    expect(secCard).toBeDefined()
    expect(secCard?.categorySource).toBe('rule')

    // Handing program finding to Agent for real review must mask raw tokens before calling LLM
    let capturedPrompt = ''
    const reviewRes = await reviewWorkdeskItemWithAgent(
      {
        repoId: 'proj-sec',
        cardId: 'review-sensitive-secrets',
        itemId: secCard!.itemIds[0],
        branch: 'main',
        summary: clustered.items[secCard!.itemIds[0]].summary,
        paths: ['src/clean.ts'],
        commit: forced.hash,
      },
      {
        repoPathOverride: repoDir,
        activeTarget: FAKE_SERVER_TARGET,
        llmRunner: async (opts) => {
          capturedPrompt = opts.messages.map((m) => m.content).join('\n')
          return {
            content: JSON.stringify({
              verdict: 'confirmed_risk',
              analysis: 'Confirmed real API token committed to src/clean.ts on unpushed branch.',
              recommendation: 'Remove token and amend commit before pushing.',
            }),
          }
        },
      }
    )

    expect(reviewRes.available).toBe(true)
    expect(reviewRes.verdict).toBe('confirmed_risk')
    expect(capturedPrompt).not.toContain(fakeOpenAi)
    expect(capturedPrompt).toContain('[REDACTED_')

    // Case-sensitivity program detector & card clustering
    expect(WORKDESK_PROGRAM_TASKS.some((p) => p.id === 'standard-case-sensitivity')).toBe(true)
    const caseLogView: GitLogView = {
      ...fakeLogView,
      sensitiveFindings: undefined,
      caseIssues: [
        {
          kind: 'rename',
          oldPath: 'src/Button.tsx',
          newPath: 'src/button.tsx',
          paths: ['src/Button.tsx', 'src/button.tsx'],
          staged: false,
        },
        {
          kind: 'collision',
          oldPath: 'src/Card.ts',
          newPath: 'src/card.ts',
          paths: ['src/Card.ts', 'src/card.ts'],
          staged: true,
        },
      ],
    }
    const stdFindings = detectStandardHygiene({ project: proj, logView: caseLogView })
    const stdClustered = clusterFindingsToCards(stdFindings)
    const caseCard = stdClustered.cards.find((c) => c.id === 'standard-case-sensitivity')
    expect(caseCard).toBeDefined()
    expect(caseCard?.categorySource).toBe('rule')
    expect(caseCard?.itemIds).toHaveLength(2)
    expect(stdClustered.items[caseCard!.itemIds[1]].state).toBe('bad')
    expect(stdClustered.items[caseCard!.itemIds[1]].meta?.cleanupAction).toBe('fix_case_issues')
  })

  it('deduplicates sync-triggered evaluations via fingerprint cache and records P0 trunk conflict context', async () => {
    const syncRepo = path.join(root, 'repo-sync-cache')
    fs.mkdirSync(path.join(syncRepo, 'src'), { recursive: true })
    git(syncRepo, ['init', '-b', 'main'])
    git(syncRepo, ['config', 'user.email', 'dev@example.com'])
    git(syncRepo, ['config', 'user.name', 'Dev'])

    fs.writeFileSync(path.join(syncRepo, 'src/helper.ts'), 'export function deprecatedHelper() { return 1 }\n')
    git(syncRepo, ['add', '.'])
    git(syncRepo, ['commit', '-m', 'chore: init'])

    git(syncRepo, ['checkout', '-b', 'feat/new-order'])
    fs.writeFileSync(path.join(syncRepo, 'src/order.ts'), 'import { deprecatedHelper } from "./helper"\nexport const x = deprecatedHelper()\n')
    git(syncRepo, ['add', '.'])
    git(syncRepo, ['commit', '-m', 'feat: add order module calling helper'])

    git(syncRepo, ['checkout', 'main'])
    fs.writeFileSync(path.join(syncRepo, 'src/helper.ts'), '// helper removed cleanly\n')
    git(syncRepo, ['add', '.'])
    git(syncRepo, ['commit', '-m', 'refactor: drop unused deprecatedHelper'])

    git(syncRepo, ['checkout', 'feat/new-order'])

    const projects = [
      {
        id: 'repo-sync-cache',
        name: 'sync-cache-app',
        localPath: syncRepo,
        local: true,
      },
    ] as GitProjectView[]

    let llmCalls = 0
    let seenPrompt = ''
    const firstRun = await runSyncTriggeredWatchTasks(syncRepo, {
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_SERVER_TARGET,
      llmRunner: async (opts) => {
        llmCalls += 1
        seenPrompt = opts.messages.map((m) => m.content).join('\n')
        return {
          content: JSON.stringify({
            matches: [
              {
                repoKey: 'repo-sync-cache',
                repoAlias: 'sync-cache-app',
                branch: 'feat/new-order',
                paths: ['src/helper.ts', 'src/order.ts'],
                severity: 'warning',
                summary: '主干删掉了 deprecatedHelper，而当前分支新引入了该函数调用。',
              },
            ],
          }),
        }
      },
    })

    expect(llmCalls).toBe(1)
    expect(seenPrompt).toContain('UpstreamRemovedImportsOrSymbols')
    expect(seenPrompt).toContain('deprecatedHelper')
    const p0Task = firstRun.tasks.find((t) => t.presetId === 'preset_trunk_sync_conflict_watch')
    expect(p0Task?.lastResults).toHaveLength(1)

    const conflictCtx = getTrunkConflictContextForRepo(syncRepo, storeDir)
    expect(conflictCtx?.behindCount).toBe(1)
    expect(conflictCtx?.aiSummary).toContain('deprecatedHelper')

    // Re-running without repo or task changes hits fingerprint cache and makes zero extra LLM calls
    await runSyncTriggeredWatchTasks(syncRepo, {
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_SERVER_TARGET,
      llmRunner: async () => {
        llmCalls += 1
        return { content: '{"matches":[]}' }
      },
    })
    expect(llmCalls).toBe(1)
  })
})
