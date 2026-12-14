import { sanitizeMemoryText } from '@/lib/agent/episode-distiller'
import { syncEpisodeToServerApi, upsertStoredEpisode } from '@/lib/agent/episode-store'
import type { AgentEpisodeRecord } from '@/lib/agent/memory-types'
import type { WorkItem } from '@/lib/workdesk/types'

export const PENDING_HANDOFF_STORAGE_KEY = 'yggit.agent.pending_handoff.v1'

export function appendHandoffQueryParam(url: string, episodeId: string): string {
  const cleanId = episodeId.trim()
  if (!cleanId) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}handoffEpisodeId=${encodeURIComponent(cleanId)}`
}

export function readPendingHandoffEpisodeId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const params = new URLSearchParams(window.location.search)
    const fromUrl = params.get('handoffEpisodeId')?.trim()
    if (fromUrl) return fromUrl
    const fromSession = window.sessionStorage.getItem(PENDING_HANDOFF_STORAGE_KEY)?.trim()
    return fromSession || null
  } catch {
    return null
  }
}

export function clearPendingHandoffEpisodeId(): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY)
  } catch {
    // Ignore sessionStorage errors
  }
}

/**
 * Records a lightweight Workdesk -> Git repository handoff episode before navigating
 * so the destination repository Agent inherits full context automatically.
 */
export function recordWorkdeskHandoffEpisode(params: { cardId: string; cardTitle?: string; item: WorkItem }): string {
  const { cardId, cardTitle, item } = params
  const now = Date.now()
  const episodeId = `ep_wd_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const repoLabel = item.repoAlias || item.repoId
  const cleanSummary = sanitizeMemoryText(item.summary || '')
  const touchedFiles = (item.paths || []).map((p) => sanitizeMemoryText(p)).slice(0, 8)
  const record: AgentEpisodeRecord = {
    episodeId,
    projectKey: 'local:global',
    scopeLabel: 'Workdesk',
    repoPath: item.repoId,
    branch: item.name,
    sessionId: 'workdesk_handoff',
    title: sanitizeMemoryText(`${cardTitle || cardId}: ${repoLabel} · ${item.name}`).slice(0, 60),
    summaryL1: sanitizeMemoryText(
      `Goal: Inspect Workdesk item "${cardId}" for ${repoLabel} (branch ${item.name})\nResult: ${cleanSummary}${item.commit ? ` (commit ${item.commit.slice(0, 8)})` : ''}`
    ).slice(0, 480),
    touchedFiles,
    toolsUsed: ['Workdesk item handoff'],
    tags: Array.from(new Set(['workdesk', 'handoff', cardId, item.name, repoLabel].filter(Boolean))).slice(0, 8),
    outcome: 'completed',
    updatedAt: now,
  }

  upsertStoredEpisode(record)
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(PENDING_HANDOFF_STORAGE_KEY, episodeId)
    } catch {
      // Ignore storage errors
    }
    if (window.location.pathname.startsWith('/local')) {
      void syncEpisodeToServerApi(record)
    }
  }
  return episodeId
}
