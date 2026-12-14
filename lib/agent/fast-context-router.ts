import type { ModelBudgetTier } from './context-compaction'
import { resolveEpisodeScopeLabel, sanitizeMemoryText } from './episode-distiller'
import type { AgentEpisodeRecord, AgentPatternMemory, FastContextRouteResult } from './memory-types'
import { rankTextDocumentsWithBm25 } from './tool-bm25'

/**
 * 10-language deictic & replication cues ("just now", "previous page", "same approach as X").
 * Covers zh, cht, en, ja, ko, de, es, fr, ru, pt-BR.
 */
const DEICTIC_RECALL_RE =
  /(?:刚才|剛才|剛剛|刚看|剛看|上一[页頁个個条條仓倉]|前[一]?[页頁个個条條]|刚聊|剛聊|刚才那[个個]|剛才那[个個]|那套|(?:按|依照?).*?做法|跟.*?一样|跟.*?一樣|参考.*?做法|參考.*?做法|just\s*now|earlier|previous\s*(?:page|repo|session|tab)|last\s*(?:repo|page|analysis)|same\s*(?:way|approach|pattern)\s+as|like\s+[a-z0-9._-]+\s+did|さっき|先ほど|先程|前の(?:ページ|リポ)|と同様に|同じやり方|방금|아까|이전\s*(?:페이지|저장소)|방식대로|똑같이|vorhin|gerade\s+eben|vorherig|wie\s+bei|genauso\s+wie|pr[ée]c[ée]dent|tout\s+[àa]\s+l['’]heure|comme\s+(?:pour|dans)|pareil\s+[àa]|reci[ée]n|hace\s+un\s+momento|anterior|igual\s+que|como\s+en|только\s*что|ранее|предыдущ|как\s+в\s+|по\s+аналогии|agora\s*mesmo|anterior|mesmo\s+jeito|igual\s+ao)/iu

export function hasDeicticCrossScopeCue(prompt: string): boolean {
  return DEICTIC_RECALL_RE.test(prompt || '')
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
  const deictic = hasDeicticCrossScopeCue(params.prompt)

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

  // 2. Deictic link to the immediately preceding scope after route switch
  if (deictic && params.previousProjectKey && params.previousProjectKey !== params.activeProjectKey) {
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

  // 5. If user explicitly gave a deictic cue without previousProjectKey recorded, include most recent cross-scope episode
  if (deictic && prefetchedL1Digests.length === 0) {
    const otherEp = cleanEpisodes.find((ep) => ep.projectKey !== params.activeProjectKey) ?? cleanEpisodes[0]
    if (otherEp) {
      pushDigest(
        {
          episodeId: otherEp.episodeId,
          scopeLabel: otherEp.scopeLabel,
          content: otherEp.summaryL1,
          matchReason: 'recent_deictic',
          referenceFiles: otherEp.touchedFiles,
        },
        `ep:${otherEp.episodeId}`
      )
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
