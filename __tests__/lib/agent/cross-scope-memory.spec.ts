/** @jest-environment jsdom */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { collectContinuousTimelineMessages } from '@/lib/agent/continuous-timeline'
import { executeCrossScopeRecallTool } from '@/lib/agent/cross-scope-tools'
import { extractDeterministicEpisodeSummary, sanitizeMemoryText } from '@/lib/agent/episode-distiller'
import { inspectClientEpisode, listClientEpisodes, upsertStoredEpisode } from '@/lib/agent/episode-store'
import { formatFastContextPromptBlock, hasDeicticCrossScopeCue, resolveCrossScopeContext } from '@/lib/agent/fast-context-router'
import { LOCALES } from '@/lib/i18n/locales'
import { recordWorkdeskHandoffEpisode } from '@/lib/workdesk/handoff'
import { isEligibleForPatternDistillation, runPatternDistillationOnce } from '@/services/agent/memory-distiller'
import {
  deleteServerEpisode,
  deleteServerPattern,
  inspectServerEpisode,
  listServerEpisodes,
  listServerPatterns,
  markServerPatternPromoted,
  upsertServerEpisode,
  upsertServerPattern,
} from '@/services/agent/memory-store'

describe('Cross-scope continuous Agent context, L0/L1/L2 memory, and Phase 1-3 pipeline', () => {
  let tmpDir: string

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-memory-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('redacts secrets and persists L0/L1 episodes cleanly across client store and atomic server store (Phase 1)', () => {
    const rawPrompt = 'Analyze auth token ghp_1234567890abcdef1234567890abcdef and glpat-secretToken12345 in components/git/Directory.tsx'
    expect(sanitizeMemoryText(rawPrompt)).not.toContain('ghp_1234567890')
    expect(sanitizeMemoryText(rawPrompt)).not.toContain('glpat-secretToken')
    expect(sanitizeMemoryText('<think:6124c78e>internal chain of thought\n\nSummary result')).toBe('Summary result')

    const ep = extractDeterministicEpisodeSummary({
      episodeId: 'ep_tj_1',
      projectKey: 'local:remote:git.inshopline.com/shopline/center-1/website/ai/ticket-janitor',
      repo: 'ticket-janitor',
      branch: 'feat/auto-expand',
      sessionId: 'sess_1',
      userPrompt: rawPrompt,
      assistantReply: 'Updated tree filter to auto-expand parent folders on search match in components/git/Directory.tsx',
      outcome: 'completed',
      toolExecutions: [{ name: 'get_branches', ok: true }],
    })

    upsertStoredEpisode(ep)
    expect(listClientEpisodes({ repo: 'ticket-janitor' })).toHaveLength(1)
    expect(inspectClientEpisode('ep_tj_1')?.touchedFiles).toContain('components/git/Directory.tsx')
    expect(inspectClientEpisode('ep_tj_1')?.summaryL1).not.toContain('ghp_1234567890')

    upsertServerEpisode(ep, { dataDir: tmpDir })
    expect(listServerEpisodes({ dataDir: tmpDir })).toHaveLength(1)
    expect(inspectServerEpisode('ep_tj_1', { dataDir: tmpDir })?.scopeLabel).toBe('ticket-janitor')

    const recall = executeCrossScopeRecallTool(
      'list_recent_episodes',
      { repo: 'ticket-janitor', query: 'auto-expand' },
      {
        listEpisodes: (opts) => listServerEpisodes({ ...opts, dataDir: tmpDir }),
        inspectEpisode: (id) => inspectServerEpisode(id, { dataDir: tmpDir }),
        listPatterns: (opts) => listServerPatterns({ ...opts, dataDir: tmpDir }),
      }
    )
    expect(recall.ok).toBe(true)
    expect((recall.data?.episodes as Array<{ episodeId: string }>)[0]?.episodeId).toBe('ep_tj_1')

    expect(deleteServerEpisode('ep_tj_1', { dataDir: tmpDir })).toBe(true)
    expect(listServerEpisodes({ dataDir: tmpDir })).toHaveLength(0)
  })

  it('creates Workdesk handoff episodes and preserves write-scope lock anchor while recalling previous pages (Phase 1+2)', () => {
    const handoffId = recordWorkdeskHandoffEpisode({
      cardId: 'worktree-parallel-dev',
      cardTitle: 'Worktree Parallel Development',
      item: {
        id: 'item_parallel_1',
        cardId: 'worktree-parallel-dev',
        repoId: '/repos/admin',
        repoAlias: 'admin',
        name: 'feature/JZY-3104/subscription-grpc',
        summary: 'Parallel branch modified billing/sub.go in both worktrees',
        state: 'warn',
        findingIds: [],
        paths: ['billing/sub.go'],
      },
    })

    const routed = resolveCrossScopeContext({
      prompt: '就按刚才那个处理吧',
      activeProjectKey: 'local:remote:example.com/backend/admin',
      activeRepo: 'admin',
      activeBranch: 'master',
      episodes: listClientEpisodes({ limit: 10 }),
      handoffEpisodeId: handoffId,
      budgetTier: 'compact',
    })

    expect(routed.prefetchedL1Digests.length).toBeGreaterThanOrEqual(1)
    expect(routed.prefetchedL1Digests[0]?.scopeLabel).toBe('Workdesk')
    expect(routed.estimatedChars).toBeLessThanOrEqual(1600)
    const promptBlock = formatFastContextPromptBlock(routed)
    expect(promptBlock).toContain('Active scope: admin')
    expect(promptBlock).toContain('Mutating tools default strictly to this active repository')
  })

  it('retrieves relevant cross-scope L1 digests via entity/scope/BM25 across all 10 Yggit locales without keyword regexes (Phase 2)', () => {
    const cuesByLocale: Record<(typeof LOCALES)[number], string> = {
      en: 'Follow the same approach as ticket-janitor earlier',
      zh: '按照刚才 ticket-janitor 的做法来处理这个分支目录树',
      cht: '依照剛才 ticket-janitor 的做法來處理這個目錄樹',
      ja: 'さっきの ticket-janitor と同じやり方で進めて',
      ko: '방금 ticket-janitor 방식대로 처리해 주세요',
      fr: 'Fais pareil à ticket-janitor tout à l’heure',
      de: 'Mach es genauso wie vorhin bei ticket-janitor',
      es: 'Hazlo igual que ticket-janitor anterior',
      ru: 'Сделай по аналогии с ticket-janitor только что',
      'pt-BR': 'Faça do mesmo jeito que ticket-janitor agora mesmo',
    }

    const episodes = Array.from({ length: 24 }, (_, idx) =>
      extractDeterministicEpisodeSummary({
        episodeId: `ep_bulk_${idx}`,
        projectKey: idx === 5 ? 'local:remote:org/ticket-janitor' : `local:remote:org/svc-${idx}`,
        repo: idx === 5 ? 'ticket-janitor' : `svc-${idx}`,
        branch: idx === 5 ? 'feat/tree-search' : `branch-${idx}`,
        sessionId: `sess_${idx}`,
        userPrompt: idx === 5 ? 'tree search auto expand parent directory' : `unrelated task ${idx}`,
        assistantReply: idx === 5 ? 'Auto-expand folders on tree search filter match' : `done ${idx}`,
        outcome: 'completed',
        updatedAt: 1_700_000_000_000 + idx * 1000,
      })
    )

    const start = performance.now()
    for (const locale of LOCALES) {
      const q = cuesByLocale[locale]
      expect(hasDeicticCrossScopeCue(q)).toBe(false)
      const route = resolveCrossScopeContext({
        prompt: q,
        activeProjectKey: 'local:remote:org/admin',
        activeRepo: 'admin',
        episodes,
        budgetTier: 'compact',
      })
      expect(route.prefetchedL1Digests.some((d) => d.scopeLabel === 'ticket-janitor')).toBe(true)
      expect(route.estimatedChars).toBeLessThanOrEqual(1600)
    }
    const elapsedMs = performance.now() - start
    expect(elapsedMs).toBeLessThan(200)
  })

  it('merges cross-repository continuous timeline messages chronologically with scope labels (Phase 2)', () => {
    window.localStorage.setItem(
      'yggit.agent.chat.v1:local:global',
      JSON.stringify({
        version: 1,
        projectKey: 'local:global',
        messages: [{ id: 'wd_1', role: 'user', content: 'Check Workdesk conflicts', createdAt: 100 }],
      })
    )
    const timeline = collectContinuousTimelineMessages({
      activeProjectKey: 'local:remote:org/admin',
      activeRepo: 'admin',
      activeMessages: [{ id: 'adm_1', role: 'assistant', content: 'Ready on admin', createdAt: 200 }],
    })
    expect(timeline.map((m) => [m.scopeLabel, m.content])).toEqual([
      ['Workdesk', 'Check Workdesk conflicts'],
      ['admin', 'Ready on admin'],
    ])
  })

  it('enforces success-only distillation guardrails, BM25 deduplication, promotion, and immediate deletion (Phase 3)', async () => {
    const cancelledEp = extractDeterministicEpisodeSummary({
      episodeId: 'ep_cancelled',
      projectKey: 'local:remote:org/admin',
      sessionId: 's1',
      userPrompt: 'Delete branches',
      assistantReply: 'Cancelled',
      outcome: 'cancelled',
    })
    expect(
      isEligibleForPatternDistillation({
        episode: cancelledEp,
        toolExecutions: [{ name: 'yggit_delete_branch', ok: false }],
        hadRejectedOrBlocked: true,
      })
    ).toBe(false)

    const goodEp = extractDeterministicEpisodeSummary({
      episodeId: 'ep_good',
      projectKey: 'local:remote:org/ticket-janitor',
      repo: 'ticket-janitor',
      sessionId: 's2',
      userPrompt: 'Search directory auto expand in Directory.tsx',
      assistantReply: 'Implemented search auto expand recursively across parent folders in Directory.tsx',
      outcome: 'completed',
      toolExecutions: [
        { name: 'get_branches', ok: true },
        { name: 'inspect_code_issue', ok: true },
      ],
    })

    const distilled = await runPatternDistillationOnce({
      episode: goodEp,
      config: { provider: 'openai', model: 'gpt-4o-mini', baseUrl: '', apiKey: '' },
      dataDir: tmpDir,
      toolExecutions: [
        { name: 'get_branches', ok: true },
        { name: 'inspect_code_issue', ok: true },
      ],
      llmRunner: async () => ({
        content: JSON.stringify({
          kind: 'procedure',
          title: 'GitLab Directory Tree Search Auto Expand',
          patternDigest: '- Filter matching nodes and expand ancestor folder keys.\n- Inspect live target tree component before editing.',
          referenceFiles: ['components/Directory.tsx'],
          tags: ['search-tree', 'auto-expand'],
        }),
      }),
    })
    expect(distilled).not.toBeNull()
    expect(listServerPatterns({ dataDir: tmpDir })).toHaveLength(1)

    // Near-duplicate upsert merges in-place instead of inflating pattern list
    upsertServerPattern(
      {
        ...distilled!,
        patternId: 'pat_second_id',
        referenceFiles: ['components/DirectoryOrder.ts'],
        updatedAt: Date.now() + 1000,
      },
      { dataDir: tmpDir }
    )
    const afterDedupe = listServerPatterns({ dataDir: tmpDir })
    expect(afterDedupe).toHaveLength(1)
    expect(afterDedupe[0]?.referenceFiles).toEqual(['components/Directory.tsx', 'components/DirectoryOrder.ts'])

    const promoted = markServerPatternPromoted(afterDedupe[0]!.patternId, 'memory_skill_1', { dataDir: tmpDir })
    expect(promoted?.promotedSkillId).toBe('memory_skill_1')

    expect(deleteServerPattern(afterDedupe[0]!.patternId, { dataDir: tmpDir })).toBe(true)
    expect(listServerPatterns({ dataDir: tmpDir })).toHaveLength(0)
  })
})
