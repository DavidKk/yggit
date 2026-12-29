import type { SpotlightProjectTarget } from '@/lib/agent/project-route-resolver'
import type { AgentChatMessage } from '@/lib/agent/types'
import { remoteIdentity } from '@/lib/git/project-access'

function normalizeRepoToken(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return ''
  return raw.trim().replace(/\\/g, '/').replace(/\/+$/, '')
}

function stripModePrefix(raw?: string | null): string {
  const clean = normalizeRepoToken(raw)
  if (!clean) return ''
  if (clean.startsWith('local:')) return clean.slice('local:'.length).trim()
  if (clean.startsWith('edge:')) return clean.slice('edge:'.length).trim()
  return clean
}

function extractRepoFromScopeKey(scopeKey?: string | null): string {
  const stripped = stripModePrefix(scopeKey)
  if (!stripped || stripped === 'global' || stripped === 'none' || stripped.startsWith('global::')) return ''
  const sessionIdx = stripped.indexOf('::session:')
  const base = sessionIdx >= 0 ? stripped.slice(0, sessionIdx) : stripped
  return base && base !== 'global' && base !== 'none' ? base : ''
}

function extractDirectRepoFromMessage(msg?: AgentChatMessage | null): string {
  if (!msg) return ''
  const spotlight = normalizeRepoToken(msg.spotlightRepo)
  if (spotlight) return spotlight
  const approvalRepo = normalizeRepoToken(msg.approvalCard?.repo)
  if (approvalRepo) return approvalRepo
  const auditRepo = stripModePrefix(msg.branchAuditRepo)
  if (auditRepo) return auditRepo
  const fromScope = extractRepoFromScopeKey(msg.scopeKey)
  if (fromScope) return fromScope
  if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg.content) as { repo?: unknown; repoPath?: unknown }
      const toolRepo = typeof parsed.repo === 'string' ? parsed.repo : typeof parsed.repoPath === 'string' ? parsed.repoPath : ''
      const normalized = normalizeRepoToken(toolRepo)
      if (normalized) return normalized
    } catch {
      // Ignore non-JSON or truncated tool payloads
    }
  }
  return ''
}

/**
 * Resolve which repository an Agent message pertains to, checking direct persisted metadata first
 * and falling back to sibling messages / tool outputs in the same run for historical conversations.
 */
export function resolveMessageSourceRepo(message?: AgentChatMessage | null, allMessages?: ReadonlyArray<AgentChatMessage>): string | undefined {
  if (!message) return undefined
  const direct = extractDirectRepoFromMessage(message)
  if (direct) return direct

  if (allMessages && allMessages.length > 0) {
    if (message.runId) {
      let inRunWindow = false
      for (let i = 0; i < allMessages.length; i += 1) {
        const item = allMessages[i]
        if (item.runId === message.runId) {
          inRunWindow = true
          const hit = extractDirectRepoFromMessage(item)
          if (hit) return hit
          continue
        }
        if (inRunWindow) {
          if (item.role === 'tool' && !item.runId) {
            const hit = extractDirectRepoFromMessage(item)
            if (hit) return hit
            continue
          }
          if (item.role === 'user' || (item.runId && item.runId !== message.runId)) {
            inRunWindow = false
          }
        }
      }
    }

    const msgIdx = allMessages.findIndex((item) => item.id === message.id)
    if (msgIdx > 0) {
      for (let i = msgIdx - 1; i >= 0; i -= 1) {
        const prev = allMessages[i]
        const hit = extractDirectRepoFromMessage(prev)
        if (hit) return hit
        if (prev.role === 'user') break
      }
    }
  }

  const label = normalizeRepoToken(message.scopeLabel)
  return label && label !== 'Global' ? label : undefined
}

/** Look up a `SpotlightProjectTarget` matching a repository path, URL, remote key, ID, or basename. */
export function resolveSourceRepoProject(sourceRepo?: string | null, projectLookup?: Map<string, SpotlightProjectTarget>): SpotlightProjectTarget | undefined {
  const clean = normalizeRepoToken(sourceRepo)
  if (!clean || !projectLookup || projectLookup.size === 0) return undefined
  const lower = clean.toLowerCase()
  const direct = projectLookup.get(lower)
  if (direct) return direct

  const rKey = remoteIdentity(clean)
  if (rKey) {
    const rKeyLower = rKey.toLowerCase()
    const byRemote = projectLookup.get(rKeyLower)
    if (byRemote) return byRemote
    for (const target of projectLookup.values()) {
      const targetRemote = normalizeRepoToken(target.remoteKey).toLowerCase()
      const targetHttps = target.httpsUrl ? remoteIdentity(target.httpsUrl)?.toLowerCase() : ''
      if ((targetRemote && targetRemote === rKeyLower) || (targetHttps && targetHttps === rKeyLower)) {
        return target
      }
    }
  }

  const base = lower.split('/').filter(Boolean).pop() || ''
  if (base) {
    const candidates = new Map<string, SpotlightProjectTarget>()
    for (const target of projectLookup.values()) {
      const targetLocal = normalizeRepoToken(target.localPath).toLowerCase()
      if (targetLocal && targetLocal === lower) return target
      if (target.name.toLowerCase() === base || (targetLocal && targetLocal.endsWith(`/${base}`))) {
        candidates.set(target.id, target)
      }
    }
    if (candidates.size === 1) {
      return candidates.values().next().value
    }
  }
  return undefined
}

/** Determine whether a message's `sourceRepo` refers to the currently open `activeRepo`. */
export function doesRepoMatchActive(sourceRepo?: string | null, activeRepo?: string | null, projectLookup?: Map<string, SpotlightProjectTarget>): boolean {
  const src = normalizeRepoToken(sourceRepo)
  const act = normalizeRepoToken(activeRepo)
  if (!src || !act) return false
  if (src.toLowerCase() === act.toLowerCase()) return true

  const srcRemote = remoteIdentity(src)
  const actRemote = remoteIdentity(act)
  if (srcRemote && actRemote && srcRemote === actRemote) return true

  const srcProj = resolveSourceRepoProject(src, projectLookup)
  const actProj = resolveSourceRepoProject(act, projectLookup)
  if (srcProj && actProj) {
    if (srcProj.id === actProj.id) return true
    if (srcProj.localPath && actProj.localPath && normalizeRepoToken(srcProj.localPath).toLowerCase() === normalizeRepoToken(actProj.localPath).toLowerCase()) {
      return true
    }
    if (srcProj.remoteKey && actProj.remoteKey && srcProj.remoteKey.toLowerCase() === actProj.remoteKey.toLowerCase()) {
      return true
    }
  }
  return false
}
