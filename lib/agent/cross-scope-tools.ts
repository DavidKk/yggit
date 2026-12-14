import { inspectClientEpisode, listClientEpisodes, readStoredPatterns } from './episode-store'
import type { AgentEpisodeRecord, AgentPatternMemory } from './memory-types'
import { rankTextDocumentsWithBm25 } from './tool-bm25'
import type { AgentToolDefinition } from './types'

export const CROSS_SCOPE_TOOL_NAMES = new Set(['list_recent_episodes', 'inspect_episode'])

export const CROSS_SCOPE_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_recent_episodes',
      description:
        'Read-only cross-scope recall: search recent Agent episodes (L0 catalog) and distilled procedural patterns across Workdesk and all Git repositories to answer "just now", "previous page", or "follow X repo approach" queries.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Optional keyword or topic filter in any supported language.' },
          repo: { type: 'string', description: 'Optional repository slug, alias, or projectKey filter (e.g. "admin", "ticket-janitor", "Workdesk").' },
          limit: { type: 'integer', description: 'Maximum episodes to return (default 8, max 20).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_episode',
      description:
        'Read-only cross-scope drilldown: inspect the L1 summary, touched file pointers, tools used, and redacted excerpts for a specific episodeId or patternId before replicating practices in the active repository.',
      parameters: {
        type: 'object',
        properties: {
          episodeId: { type: 'string', description: 'Episode ID returned by list_recent_episodes or Recent Footprints.' },
          includeMessages: { type: 'boolean', description: 'Include concise redacted Q&A excerpts when true (default true).' },
        },
        required: ['episodeId'],
      },
    },
  },
]

export interface CrossScopeMemoryProvider {
  listEpisodes: (params: { query?: string; repo?: string; limit?: number }) => AgentEpisodeRecord[]
  inspectEpisode: (episodeId: string) => AgentEpisodeRecord | null
  listPatterns?: (params: { query?: string; repo?: string; limit?: number }) => AgentPatternMemory[]
}

const CLIENT_DEFAULT_PROVIDER: CrossScopeMemoryProvider = {
  listEpisodes: (params) => listClientEpisodes(params),
  inspectEpisode: (episodeId) => inspectClientEpisode(episodeId),
  listPatterns: () => readStoredPatterns(),
}

function rankAndFilterEpisodes(episodes: AgentEpisodeRecord[], query: string, repo: string, limit: number): AgentEpisodeRecord[] {
  let pool = episodes
  if (repo) {
    const r = repo.toLowerCase()
    pool = pool.filter((ep) => ep.scopeLabel.toLowerCase().includes(r) || ep.projectKey.toLowerCase().includes(r) || (ep.repoPath || '').toLowerCase().includes(r))
  }
  if (!query || pool.length === 0) {
    return pool.slice(0, limit)
  }
  const ranked = rankTextDocumentsWithBm25(
    query,
    pool.map((ep) => ({
      id: ep.episodeId,
      text: `${ep.scopeLabel}\n${ep.title}\n${ep.summaryL1}\n${ep.tags.join(' ')}\n${ep.touchedFiles.join(' ')}`,
    }))
  )
  const scoreMap = new Map(ranked.map((r) => [r.id, r.score]))
  return [...pool]
    .filter((ep) => {
      const score = scoreMap.get(ep.episodeId) ?? 0
      const hay = `${ep.scopeLabel} ${ep.title} ${ep.summaryL1} ${ep.tags.join(' ')} ${ep.touchedFiles.join(' ')}`.toLowerCase()
      return score > 0 || hay.includes(query.toLowerCase())
    })
    .sort((a, b) => (scoreMap.get(b.episodeId) ?? 0) - (scoreMap.get(a.episodeId) ?? 0) || b.updatedAt - a.updatedAt)
    .slice(0, limit)
}

/**
 * Execute `list_recent_episodes` or `inspect_episode` safely in read-only mode on either client or server.
 */
export function executeCrossScopeRecallTool(
  toolName: string,
  args: Record<string, unknown> = {},
  provider: CrossScopeMemoryProvider = CLIENT_DEFAULT_PROVIDER
): { ok: boolean; data?: Record<string, unknown>; error?: string } {
  if (toolName === 'list_recent_episodes') {
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const repo = typeof args.repo === 'string' ? args.repo.trim() : ''
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(20, Math.max(1, Math.trunc(args.limit))) : 8
    const allEpisodes = provider.listEpisodes({ limit: 40 })
    const matchedEpisodes = rankAndFilterEpisodes(allEpisodes, query, repo, limit)
    const patterns = (provider.listPatterns?.({ query, repo, limit: 4 }) ?? []).filter((p) => {
      if (!repo && !query) return true
      const hay = `${p.sourceScopeLabel} ${p.title} ${p.patternDigest} ${p.tags.join(' ')}`.toLowerCase()
      return (!repo || p.sourceScopeLabel.toLowerCase().includes(repo.toLowerCase())) && (!query || hay.includes(query.toLowerCase()))
    })
    return {
      ok: true,
      data: {
        episodes: matchedEpisodes.map((ep) => ({
          episodeId: ep.episodeId,
          scope: ep.scopeLabel,
          projectKey: ep.projectKey,
          branch: ep.branch || null,
          title: ep.title,
          summaryL1: ep.summaryL1,
          touchedFiles: ep.touchedFiles,
          tags: ep.tags,
          outcome: ep.outcome,
          updatedAt: ep.updatedAt,
        })),
        patterns: patterns.slice(0, 4).map((p) => ({
          patternId: p.patternId,
          kind: p.kind,
          scope: p.sourceScopeLabel,
          title: p.title,
          digest: p.patternDigest,
          referenceFiles: p.referenceFiles,
        })),
      },
    }
  }

  if (toolName === 'inspect_episode') {
    const episodeId = typeof args.episodeId === 'string' ? args.episodeId.trim() : ''
    if (!episodeId) {
      return { ok: false, error: 'episodeId is required' }
    }
    const ep = provider.inspectEpisode(episodeId)
    if (!ep) {
      return { ok: false, error: `Episode "${episodeId}" was not found` }
    }
    const includeMessages = args.includeMessages !== false
    return {
      ok: true,
      data: {
        episodeId: ep.episodeId,
        scope: ep.scopeLabel,
        projectKey: ep.projectKey,
        repoPath: ep.repoPath || null,
        branch: ep.branch || null,
        title: ep.title,
        summaryL1: ep.summaryL1,
        touchedFiles: ep.touchedFiles,
        toolsUsed: ep.toolsUsed,
        tags: ep.tags,
        outcome: ep.outcome,
        updatedAt: ep.updatedAt,
        ...(includeMessages && ep.excerpts ? { excerpts: ep.excerpts } : {}),
        guardrailNote: 'Inspect live files in the target repository before generating or editing code; never mutate another repository unless explicitly targeted.',
      },
    }
  }

  return { ok: false, error: `Unknown cross-scope tool: ${toolName}` }
}
