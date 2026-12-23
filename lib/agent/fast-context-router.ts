import type { ModelBudgetTier } from './context-compaction'
import { resolveEpisodeScopeLabel, sanitizeMemoryText } from './episode-distiller'
import type { AgentEpisodeRecord, AgentPatternMemory, FastContextRouteResult } from './memory-types'
import { rankTextDocumentsWithBm25 } from './tool-bm25'

export function hasDeicticCrossScopeCue(_prompt: string): boolean {
  // Deprecated: deictic keyword regexes are disabled; cross-scope routing uses structured scope/entity/BM25 signals.
  return false
}

function formatAgeLabel(updatedAt: number, now: number): string {
  const diffSec = Math.max(0, Math.round((now - updatedAt) / 1000))
  if (diffSec < 90) return 'just now'
  const diffMin = Math.round(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 48) return `${diffHr}h ago`
  return `${Math.round(diffHr / 24)}d ago`
}

function extractCandidateAliases(scopeLabel: string, projectKey: string, branch?: string): string[] {
  const aliases = new Set<string>()
  const add = (val?: string) => {
    const clean = (val || '').trim().toLowerCase()
    if (clean.length >= 2) aliases.add(clean)
  }
  add(scopeLabel)
  const slugParts = projectKey
    .replace(/^(local|edge):(remote:|path:)?/, '')
    .replace(/\.git$/i, '')
    .split(/[\\/]/)
    .filter(Boolean)
  const tail = slugParts[slugParts.length - 1]
  add(tail)
  if (slugParts.length >= 2) {
    add(`${slugParts[slugParts.length - 2]}/${tail}`)
  }
  if (branch && branch.length >= 3) add(branch)
  return [...aliases]
}

export interface ResolveCrossScopeContextParams {
  prompt: string
  activeProjectKey: string
  activeRepo?: string
  activeBranch?: string
  episodes: AgentEpisodeRecord[]
  patterns?: AgentPatternMemory[]
  previousProjectKey?: string | null
  handoffEpisodeId?: string | null
  budgetTier: ModelBudgetTier
  now?: number
}

/**
 * Deterministic <20ms context router that selects L0 recent footprints and Top-K L1 digests
 * using multilingual deictic cues, repo/branch entity matches, and Unicode BM25 ranking,
 * strictly bounded by the model's context budget tier.
 */
export function resolveCrossScopeContext(params: ResolveCrossScopeContextParams): FastContextRouteResult {
  const now = params.now ?? Date.now()
  const activeScope = resolveEpisodeScopeLabel(params.activeProjectKey, params.activeRepo)
  const activeAnchorLine = `Active scope: ${activeScope} (projectKey=${params.activeProjectKey}${params.activeBranch ? `, branch=${params.activeBranch}` : ''})`

  const maxCatalogItems = params.budgetTier === 'compact' ? 4 : 8
  const maxPrefetched = params.budgetTier === 'compact' ? 2 : 3
  const maxTotalChars = params.budgetTier === 'compact' ? 1600 : 4000

  const cleanEpisodes = [...params.episodes].filter((ep) => Boolean(ep?.episodeId && ep?.title)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))

  const cleanPatterns = [...(params.patterns ?? [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))

  const recentL0Catalog = cleanEpisodes.slice(0, maxCatalogItems).map((ep) => ({
    episodeId: ep.episodeId,
    scopeLabel: ep.scopeLabel,
    title: sanitizeMemoryText(ep.title).slice(0, 60),
    ageLabel: formatAgeLabel(ep.updatedAt || now, now),
  }))

  const prefetchedL1Digests: FastContextRouteResult['prefetchedL1Digests'] = []
  const seenKeys = new Set<string>()
  const promptLower = sanitizeMemoryText(params.prompt || '').toLowerCase()

  const pushDigest = (entry: FastContextRouteResult['prefetchedL1Digests'][number], uniqueKey: string) => {
    if (seenKeys.has(uniqueKey) || prefetchedL1Digests.length >= maxPrefetched) return
    seenKeys.add(uniqueKey)
    prefetchedL1Digests.push(entry)
  }

  // 1. Explicit handoff episode ID (e.g. jumped from Workdesk item)
  if (params.handoffEpisodeId) {
    const handoffEp = cleanEpisodes.find((ep) => ep.episodeId === params.handoffEpisodeId)
    if (handoffEp) {
      pushDigest(
        {
          episodeId: handoffEp.episodeId,
          scopeLabel: handoffEp.scopeLabel,
          content: handoffEp.summaryL1,
          matchReason: 'handoff',
          referenceFiles: handoffEp.touchedFiles,
        },
        `ep:${handoffEp.episodeId}`
      )
    }
  }

  // 2. Include immediately preceding scope after route switch (structured navigation signal, no keyword gating)
  if (params.previousProjectKey && params.previousProjectKey !== params.activeProjectKey) {
    const prevEp = cleanEpisodes.find((ep) => ep.projectKey === params.previousProjectKey)
    if (prevEp) {
      pushDigest(
        {
          episodeId: prevEp.episodeId,
          scopeLabel: prevEp.scopeLabel,
          content: prevEp.summaryL1,
          matchReason: 'previous_scope',
          referenceFiles: prevEp.touchedFiles,
        },
        `ep:${prevEp.episodeId}`
      )
    }
  }

  // 3. Entity-exact hits on other scopes ("like ticket-janitor", "in admin", branch name)
  if (promptLower.length >= 2) {
    for (const pat of cleanPatterns) {
      if (prefetchedL1Digests.length >= maxPrefetched) break
      const aliases = extractCandidateAliases(pat.sourceScopeLabel, pat.sourceProjectKey)
      if (aliases.some((alias) => alias !== activeScope.toLowerCase() && promptLower.includes(alias))) {
        pushDigest(
          {
            patternId: pat.patternId,
            scopeLabel: pat.sourceScopeLabel,
            content: `${pat.title}: ${pat.patternDigest}`,
            matchReason: 'entity_pattern',
            referenceFiles: pat.referenceFiles,
          },
          `pat:${pat.patternId}`
        )
      }
    }

    for (const ep of cleanEpisodes) {
      if (prefetchedL1Digests.length >= maxPrefetched) break
      const aliases = extractCandidateAliases(ep.scopeLabel, ep.projectKey, ep.branch)
      if (aliases.some((alias) => alias !== activeScope.toLowerCase() && promptLower.includes(alias))) {
        pushDigest(
          {
            episodeId: ep.episodeId,
            scopeLabel: ep.scopeLabel,
            content: ep.summaryL1,
            matchReason: 'entity_episode',
            referenceFiles: ep.touchedFiles,
          },
          `ep:${ep.episodeId}`
        )
      }
    }
  }

  // 4. Multilingual BM25 recall across patterns and episodes
  if (promptLower.length >= 2 && prefetchedL1Digests.length < maxPrefetched) {
    const docs = [
      ...cleanPatterns.map((p) => ({
        id: `pat:${p.patternId}`,
        text: `${p.sourceScopeLabel}\n${p.title}\n${p.patternDigest}\n${p.tags.join(' ')}\n${p.referenceFiles.join(' ')}`,
      })),
      ...cleanEpisodes.map((ep) => ({
        id: `ep:${ep.episodeId}`,
        text: `${ep.scopeLabel}\n${ep.title}\n${ep.summaryL1}\n${ep.tags.join(' ')}\n${ep.touchedFiles.join(' ')}`,
      })),
    ]
    const ranked = rankTextDocumentsWithBm25(params.prompt, docs)
    for (const hit of ranked) {
      if (hit.score < 1.2 || prefetchedL1Digests.length >= maxPrefetched) break
      if (hit.id.startsWith('pat:')) {
        const pid = hit.id.slice(4)
        const pat = cleanPatterns.find((p) => p.patternId === pid)
        if (pat) {
          pushDigest(
            {
              patternId: pat.patternId,
              scopeLabel: pat.sourceScopeLabel,
              content: `${pat.title}: ${pat.patternDigest}`,
              matchReason: 'bm25_pattern',
              referenceFiles: pat.referenceFiles,
            },
            hit.id
          )
        }
      } else if (hit.id.startsWith('ep:')) {
        const eid = hit.id.slice(3)
        const ep = cleanEpisodes.find((e) => e.episodeId === eid)
        if (ep) {
          pushDigest(
            {
              episodeId: ep.episodeId,
              scopeLabel: ep.scopeLabel,
              content: ep.summaryL1,
              matchReason: 'bm25_episode',
              referenceFiles: ep.touchedFiles,
            },
            hit.id
          )
        }
      }
    }
  }

  // Enforce strict character budget by dropping lowest-priority L1 / trailing L0 entries if needed
  let rendered = formatFastContextPromptBlock({
    activeAnchorLine,
    recentL0Catalog,
    prefetchedL1Digests,
    estimatedChars: 0,
  })
  while (rendered.length > maxTotalChars && (recentL0Catalog.length > 3 || prefetchedL1Digests.length > 1)) {
    if (prefetchedL1Digests.length > 1) {
      prefetchedL1Digests.pop()
    } else if (recentL0Catalog.length > 3) {
      recentL0Catalog.pop()
    }
    rendered = formatFastContextPromptBlock({
      activeAnchorLine,
      recentL0Catalog,
      prefetchedL1Digests,
      estimatedChars: 0,
    })
  }
  if (rendered.length > maxTotalChars && prefetchedL1Digests.length > 0) {
    prefetchedL1Digests[0] = {
      ...prefetchedL1Digests[0],
      content: prefetchedL1Digests[0].content.slice(0, Math.max(120, maxTotalChars - 420)),
    }
    rendered = formatFastContextPromptBlock({
      activeAnchorLine,
      recentL0Catalog,
      prefetchedL1Digests,
      estimatedChars: 0,
    })
  }

  return {
    activeAnchorLine,
    recentL0Catalog,
    prefetchedL1Digests,
    estimatedChars: rendered.length,
  }
}

/**
 * Formats the fast-routed cross-scope anchor, L0 directory, and L1 digests into a compact system prompt block.
 */
export function formatFastContextPromptBlock(route: FastContextRouteResult): string {
  const lines: string[] = [
    '[Workspace Anchor & Cross-Scope Memory]',
    `${route.activeAnchorLine}. Mutating tools default strictly to this active repository unless user explicitly targets another repo.`,
  ]

  if (route.recentL0Catalog.length > 0) {
    lines.push('Recent Footprints (use list_recent_episodes / inspect_episode for details):')
    for (const item of route.recentL0Catalog) {
      lines.push(`- [${item.episodeId}] ${item.scopeLabel}: ${item.title} (${item.ageLabel})`)
    }
  }

  if (route.prefetchedL1Digests.length > 0) {
    lines.push('Prefetched Cross-Scope Context (read live target files before coding from patterns):')
    for (const dig of route.prefetchedL1Digests) {
      const refNote = dig.referenceFiles && dig.referenceFiles.length > 0 ? ` | files: ${dig.referenceFiles.slice(0, 4).join(', ')}` : ''
      lines.push(`- [${dig.scopeLabel}] ${dig.content}${refNote}`)
    }
  }

  return lines.join('\n')
}
