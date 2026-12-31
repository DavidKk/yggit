'use client'

import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { type GitDriverMode } from '@/lib/git/driver'
import { remoteIdentity } from '@/lib/git/project-access'
import { driverModeFromPathname } from '@/lib/git/route-mode'

import { sanitizeSidebarSpotlightTargets, sanitizeSpotlightTargets } from './agent-message-spotlight'
import { isWorkdeskAutomationSessionId } from './automated-message'
import { MAX_AGENT_REFERENCE_CHARS } from './message-reference'
import { AGENT_CHAT_MAX_MESSAGES, type AgentChatMessage } from './types'

export { AGENT_CHAT_MAX_MESSAGES }

type ActiveAgentProject = NonNullable<ReturnType<typeof getActiveAgentProject>>

/** Resolve driver mode (`local` vs `edge`) from pathname or browser location. */
export function resolveAgentChatMode(pathname?: string | null): GitDriverMode {
  const path = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/')
  return driverModeFromPathname(path)
}

const CHAT_STORAGE_PREFIX = 'yggit.agent.chat.v1:'
const CHAT_SESSION_PREFIX = 'yggit.agent.session.v1:'
const CHAT_ALIAS_STORAGE_KEY = 'yggit.agent.chat.aliases.v1'
const CHAT_BROADCAST_CHANNEL = 'yggit:agent-chat:v1'

const MAX_ALIASES = 80
const MAX_CONTENT_CHARS = 24_000
const MAX_TOOL_ARG_CHARS = 8_000
export const AGENT_CHAT_RUN_STALE_MS = 18_000
export const AGENT_CHAT_HEARTBEAT_MS = 3_000
export const AGENT_CHAT_STREAM_FLUSH_MS = 100

export interface AgentChatRunState {
  tabId: string
  runId: string
  startedAt: number
  heartbeatAt: number
  managedBy?: 'tab' | 'server' | 'shared-worker'
}

export interface AgentStoredChatThread {
  version: 1
  projectKey: string
  updatedAt: number
  seq: number
  ownerTabId: string
  running: AgentChatRunState | null
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}

export interface AgentChatViewSnapshot {
  projectKey: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  isRemoteRunning: boolean
  running: AgentChatRunState | null
  updatedAt: number
  seq: number
}

type ThreadListener = (thread: AgentStoredChatThread) => void

const localSubscribers = new Set<{ tabId: string; onThread: ThreadListener }>()
const aliasListeners = new Set<() => void>()
let sharedBroadcastChannel: BroadcastChannel | null | undefined

function getSharedBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (sharedBroadcastChannel !== undefined) return sharedBroadcastChannel
  try {
    sharedBroadcastChannel = new BroadcastChannel(CHAT_BROADCAST_CHANNEL)
  } catch {
    sharedBroadcastChannel = null
  }
  return sharedBroadcastChannel
}

/** Create a unique identifier per browser tab / AgentProvider instance. */
export function createAgentChatTabId(): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `tab_${Date.now().toString(36)}_${random}`
}

/** Create a unique Session ID for an Agent conversation thread. */
export function createAgentSessionId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `sess_${Date.now().toString(36)}_${random}`
}

/** Create a unique Run ID for an individual Agent execution turn. */
export function createAgentRunId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `run_${Date.now().toString(36)}_${random}`
}

/** Read or initialize the active Session ID for a project chat thread. */
export function getOrCreateAgentSessionId(projectKey: string): string {
  const storageKey = `${CHAT_SESSION_PREFIX}${projectKey || 'global'}`
  if (typeof window === 'undefined') return createAgentSessionId()
  try {
    const existing = window.localStorage.getItem(storageKey)
    if (existing && existing.trim() && !isWorkdeskAutomationSessionId(existing)) return existing.trim()
    const created = createAgentSessionId()
    window.localStorage.setItem(storageKey, created)
    return created
  } catch {
    return createAgentSessionId()
  }
}
/** Rotate and persist a fresh Session ID when clearing conversation history. */
export function rotateAgentSessionId(projectKey: string): string {
  const storageKey = `${CHAT_SESSION_PREFIX}${projectKey || 'global'}`
  const created = createAgentSessionId()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey, created)
    } catch {
      // Ignore storage write errors
    }
  }
  return created
}

function isLocalPathLike(value: string): boolean {
  return value.startsWith('/') || value.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(value)
}

function normalizeLocalPathKey(value: string): string {
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized || '/'
}

function resolveRemoteIdentityKey(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const direct = remoteIdentity(trimmed)
  if (direct) return direct
  if (!isLocalPathLike(trimmed) && trimmed.includes('/')) {
    const firstSeg = trimmed.split('/')[0] || ''
    if (firstSeg.includes('.')) {
      return remoteIdentity(`https://${trimmed}`)
    }
  }
  return ''
}

function readAliases(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(CHAT_ALIAS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

function writeAliases(aliases: Record<string, string>): void {
  if (typeof window === 'undefined') return
  try {
    const entries = Object.entries(aliases)
    const bounded = entries.length > MAX_ALIASES ? Object.fromEntries(entries.slice(-MAX_ALIASES)) : aliases
    window.localStorage.setItem(CHAT_ALIAS_STORAGE_KEY, JSON.stringify(bounded))
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function formatCanonicalRemoteKey(mode: GitDriverMode, remoteIdOrKey: string): string {
  const stripped = remoteIdOrKey
    .trim()
    .replace(/^(?:local|edge):/, '')
    .replace(/^remote:/, '')
  return stripped ? `${mode}:remote:${stripped}` : ''
}

function formatRawRepoKey(mode: GitDriverMode, repoOrSlug: string): string {
  const trimmed = repoOrSlug.trim()
  if (!trimmed) return `${mode}:global`
  return isLocalPathLike(trimmed) ? `${mode}:path:${normalizeLocalPathKey(trimmed)}` : `${mode}:repo:${trimmed}`
}

/** Associate a local checkout key with its canonical remote key within a driver mode. */
export function registerAgentChatProjectAlias(localRepoPath: string, canonicalRemoteKey: string, mode: GitDriverMode = resolveAgentChatMode()): void {
  const trimmedPath = localRepoPath.trim()
  const remoteKey = formatCanonicalRemoteKey(mode, canonicalRemoteKey)
  if (!trimmedPath || !remoteKey) return
  const aliasKey = formatRawRepoKey(mode, trimmedPath)
  if (aliasKey === remoteKey) return

  const aliases = readAliases()
  if (aliases[aliasKey] === remoteKey) return
  aliases[aliasKey] = remoteKey
  writeAliases(aliases)

  // If a thread already exists under the raw path key while the canonical remote key is empty, migrate it seamlessly.
  if (typeof window !== 'undefined') {
    const localThread = readRawThreadByStorageKey(toStorageKey(aliasKey))
    const remoteThread = readRawThreadByStorageKey(toStorageKey(remoteKey))
    if (localThread && localThread.messages.length > 0 && (!remoteThread || remoteThread.messages.length === 0)) {
      const migrated: AgentStoredChatThread = {
        ...localThread,
        projectKey: remoteKey,
        seq: Math.max(localThread.seq, remoteThread?.seq ?? 0) + 1,
      }
      writeRawThread(migrated)
      try {
        window.localStorage.removeItem(toStorageKey(aliasKey))
      } catch {
        // Ignore cleanup failure
      }
    }
  }
  for (const listener of aliasListeners) {
    listener()
  }
}

/** Subscribe to alias registrations so open providers immediately switch to canonical remote keys. */
export function subscribeAgentChatAliases(listener: () => void): () => void {
  aliasListeners.add(listener)
  return () => {
    aliasListeners.delete(listener)
  }
}

function matchesActiveProject(candidate: string, project: ActiveAgentProject, mode: GitDriverMode): boolean {
  if (project.mode && project.mode !== mode) return false
  const trimmed = candidate.trim()
  if (!trimmed) return true
  if (project.repo && normalizeLocalPathKey(project.repo) === normalizeLocalPathKey(trimmed)) return true
  if (project.remoteKey && project.remoteKey === trimmed) return true
  const reqRemote = resolveRemoteIdentityKey(trimmed)
  if (reqRemote && (reqRemote === project.remoteKey || reqRemote === resolveRemoteIdentityKey(project.remoteUrl || ''))) {
    return true
  }
  return false
}

/**
 * Resolve any repository identifier (filesystem path, remote URL, URL slug, or empty global context)
 * into a mode-scoped deterministic per-project key (`edge:...` vs `local:...`) so EDGE and LOCAL stay isolated.
 */
export function resolveAgentChatProjectKey(repoOrSlug?: string | null, activeProject?: ActiveAgentProject | null, mode: GitDriverMode = resolveAgentChatMode()): string {
  const raw = (repoOrSlug || '').trim()
  const project = activeProject === undefined ? getActiveAgentProject() : activeProject

  if (project && matchesActiveProject(raw, project, mode)) {
    const projectRemote = project.remoteKey || resolveRemoteIdentityKey(project.remoteUrl || '')
    if (projectRemote) {
      const canonical = formatCanonicalRemoteKey(mode, projectRemote)
      if (project.repo) {
        registerAgentChatProjectAlias(project.repo, canonical, mode)
      }
      return canonical
    }
    if (project.repo) {
      return formatRawRepoKey(mode, project.repo)
    }
  }

  if (!raw) return `${mode}:global`

  const remoteKey = resolveRemoteIdentityKey(raw)
  if (remoteKey) {
    return formatCanonicalRemoteKey(mode, remoteKey)
  }

  const candidateKey = formatRawRepoKey(mode, raw)
  const aliases = readAliases()
  if (aliases[candidateKey]) {
    return aliases[candidateKey]
  }
  return candidateKey
}

/** Extract a fallback repo identifier from the current browser URL when activeRepo hasn't hydrated yet. */
export function extractRepoHintFromLocation(pathname?: string | null, search?: string | null): string {
  const targetSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '')
  if (targetSearch) {
    try {
      const params = new URLSearchParams(targetSearch)
      const remote = params.get('remote')?.trim()
      if (remote) return remote
      const repo = params.get('repo')?.trim()
      if (repo) return repo
    } catch {
      // Ignore malformed search strings
    }
  }
  const path = (pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '')).replace(/^\/local(?=\/|$)/, '')
  if (!path.startsWith('/git/')) return ''
  const match = path.match(/^\/git\/(.+?)(?:\/(?:commit|branch|tag|blob|tree)\/|$)/)
  return match?.[1] || ''
}

function toStorageKey(projectKey: string): string {
  return `${CHAT_STORAGE_PREFIX}${projectKey || 'global'}`
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n... [truncated for local storage]`
}

export function sanitizeMessagesForStorage(messages: AgentChatMessage[]): AgentChatMessage[] {
  const sliced = messages.length > AGENT_CHAT_MAX_MESSAGES ? messages.slice(-AGENT_CHAT_MAX_MESSAGES) : messages.slice()
  while (sliced.length > 0 && sliced[0]?.role === 'tool') {
    sliced.shift()
  }
  return sliced.map((msg) => {
    const clean: AgentChatMessage = {
      id: msg.id,
      role: msg.role,
      content: truncateText(typeof msg.content === 'string' ? msg.content : String(msg.content ?? ''), MAX_CONTENT_CHARS),
      createdAt: msg.createdAt,
    }
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      clean.tool_calls = msg.tool_calls.map((tc) => ({
        id: tc.id,
        type: tc.type,
        function: {
          name: tc.function.name,
          arguments: truncateText(tc.function.arguments || '', MAX_TOOL_ARG_CHARS),
        },
      }))
    }
    if (msg.name) clean.name = msg.name
    if (msg.tool_call_id) clean.tool_call_id = msg.tool_call_id
    if (msg.statusTool) clean.statusTool = { ...msg.statusTool }
    if (msg.isStreaming) clean.isStreaming = true
    if (msg.isError) clean.isError = true
    if (msg.isFallback) clean.isFallback = true
    if (msg.sessionId) clean.sessionId = msg.sessionId
    if (msg.runId) clean.runId = msg.runId
    if (msg.traceId) clean.traceId = msg.traceId
    if (msg.scopeKey) clean.scopeKey = msg.scopeKey
    if (msg.scopeLabel) clean.scopeLabel = msg.scopeLabel
    if (msg.executionMode) clean.executionMode = msg.executionMode
    if (msg.messageSource) clean.messageSource = msg.messageSource
    if (msg.parentTaskRunId) clean.parentTaskRunId = msg.parentTaskRunId
    if (msg.approvalCard) clean.approvalCard = msg.approvalCard
    if (msg.suggestionCard) clean.suggestionCard = msg.suggestionCard
    if (msg.branchAuditFilters && msg.branchAuditRepo) {
      clean.branchAuditFilters = msg.branchAuditFilters
      clean.branchAuditRepo = msg.branchAuditRepo
    }
    const spotlightTargets = sanitizeSpotlightTargets(msg.spotlightTargets)
    if (spotlightTargets) clean.spotlightTargets = spotlightTargets
    const sidebarSpotlightTargets = sanitizeSidebarSpotlightTargets(msg.sidebarSpotlightTargets)
    if (sidebarSpotlightTargets) clean.sidebarSpotlightTargets = sidebarSpotlightTargets
    if (msg.spotlightRepo) {
      clean.spotlightRepo = msg.spotlightRepo
    }
    if (msg.quotedMessage) {
      clean.quotedMessage = {
        ...msg.quotedMessage,
        title: msg.quotedMessage.title?.slice(0, 240),
        content: truncateText(msg.quotedMessage.content, msg.quotedMessage.role === 'reference' ? MAX_AGENT_REFERENCE_CHARS : 2_000),
      }
    }
    return clean
  })
}

export function isAgentChatRunStale(running: AgentChatRunState | null | undefined, now = Date.now()): boolean {
  if (!running) return true
  return now - running.heartbeatAt > AGENT_CHAT_RUN_STALE_MS
}

function finalizeMessagesFromStaleRun(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((msg) => (msg.isStreaming ? { ...msg, isStreaming: false } : msg))
}

function parseStoredThread(raw: string | null): AgentStoredChatThread | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<AgentStoredChatThread> | null
    if (!parsed || parsed.version !== 1 || typeof parsed.projectKey !== 'string' || !Array.isArray(parsed.messages)) {
      return null
    }
    return {
      version: 1,
      projectKey: parsed.projectKey,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      seq: typeof parsed.seq === 'number' ? parsed.seq : 0,
      ownerTabId: typeof parsed.ownerTabId === 'string' ? parsed.ownerTabId : '',
      running:
        parsed.running && typeof parsed.running.tabId === 'string' && typeof parsed.running.heartbeatAt === 'number'
          ? {
              tabId: parsed.running.tabId,
              runId: typeof parsed.running.runId === 'string' ? parsed.running.runId : '',
              startedAt: typeof parsed.running.startedAt === 'number' ? parsed.running.startedAt : parsed.running.heartbeatAt,
              heartbeatAt: parsed.running.heartbeatAt,
            }
          : null,
      messages: parsed.messages as AgentChatMessage[],
      activeResultSummary: typeof parsed.activeResultSummary === 'string' ? parsed.activeResultSummary : null,
    }
  } catch {
    return null
  }
}

function readRawThreadByStorageKey(storageKey: string): AgentStoredChatThread | null {
  if (typeof window === 'undefined') return null
  try {
    return parseStoredThread(window.localStorage.getItem(storageKey))
  } catch {
    return null
  }
}

function evictOldestThreads(keepStorageKey: string): boolean {
  if (typeof window === 'undefined') return false
  const candidates: Array<{ key: string; updatedAt: number }> = []
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i)
      if (!k || !k.startsWith(CHAT_STORAGE_PREFIX) || k === keepStorageKey) continue
      const parsed = readRawThreadByStorageKey(k)
      candidates.push({ key: k, updatedAt: parsed?.updatedAt ?? 0 })
    }
    candidates.sort((a, b) => a.updatedAt - b.updatedAt)
    if (candidates.length === 0) return false
    window.localStorage.removeItem(candidates[0].key)
    return true
  } catch {
    return false
  }
}

function writeRawThread(thread: AgentStoredChatThread): boolean {
  if (typeof window === 'undefined') return false
  const storageKey = toStorageKey(thread.projectKey)
  const serialized = JSON.stringify(thread)
  try {
    window.localStorage.setItem(storageKey, serialized)
    return true
  } catch {
    // Retry after evicting the oldest other project thread in case of QuotaExceededError
    if (evictOldestThreads(storageKey)) {
      try {
        window.localStorage.setItem(storageKey, serialized)
        return true
      } catch {
        // Fallback: keep only most recent 20 messages for this thread
        try {
          const compact: AgentStoredChatThread = {
            ...thread,
            messages: sanitizeMessagesForStorage(thread.messages.slice(-20)),
          }
          window.localStorage.setItem(storageKey, JSON.stringify(compact))
          return true
        } catch {
          return false
        }
      }
    }
    return false
  }
}

function broadcastThread(thread: AgentStoredChatThread): void {
  for (const subscriber of localSubscribers) {
    if (subscriber.tabId !== thread.ownerTabId) {
      subscriber.onThread(thread)
    }
  }
  const channel = getSharedBroadcastChannel()
  if (channel) {
    try {
      channel.postMessage(thread)
    } catch {
      // Ignore BroadcastChannel errors (e.g., restricted environments)
    }
  }
}

/** Normalize a stored thread into a view snapshot for a specific consumer tab. */
export function normalizeThreadForTab(thread: AgentStoredChatThread | null, projectKey: string, viewerTabId: string, now = Date.now()): AgentChatViewSnapshot {
  if (!thread) {
    return {
      projectKey,
      messages: [],
      activeResultSummary: null,
      isRemoteRunning: false,
      running: null,
      updatedAt: 0,
      seq: 0,
    }
  }
  const activeRun = thread.running && !isAgentChatRunStale(thread.running, now) ? thread.running : null
  const isRemoteRunning = Boolean(activeRun && activeRun.tabId !== viewerTabId)
  const messages = activeRun ? thread.messages : finalizeMessagesFromStaleRun(thread.messages)
  return {
    projectKey: thread.projectKey,
    messages,
    activeResultSummary: thread.activeResultSummary,
    isRemoteRunning,
    running: activeRun,
    updatedAt: thread.updatedAt,
    seq: thread.seq,
  }
}

/** Load the persisted thread snapshot for `projectKey` for the given tab. */
export function loadAgentChatSnapshot(projectKey: string, viewerTabId: string): AgentChatViewSnapshot {
  const thread = readRawThreadByStorageKey(toStorageKey(projectKey))
  return normalizeThreadForTab(thread, projectKey, viewerTabId)
}

/** Write and broadcast a project thread snapshot from the active tab. */
export function publishAgentChatThread(params: {
  projectKey: string
  tabId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  running: AgentChatRunState | null
  minSeq?: number
}): AgentStoredChatThread {
  const existing = readRawThreadByStorageKey(toStorageKey(params.projectKey))
  const nextSeq = Math.max((existing?.seq ?? 0) + 1, params.minSeq ?? 1)
  const thread: AgentStoredChatThread = {
    version: 1,
    projectKey: params.projectKey,
    updatedAt: Date.now(),
    seq: nextSeq,
    ownerTabId: params.tabId,
    running: params.running ? { ...params.running, heartbeatAt: Date.now() } : null,
    messages: sanitizeMessagesForStorage(params.messages),
    activeResultSummary: params.activeResultSummary,
  }
  writeRawThread(thread)
  broadcastThread(thread)
  return thread
}

/** Subscribe to real-time cross-tab updates (BroadcastChannel, storage events, and in-process peers). */
export function subscribeAgentChatSync(viewerTabId: string, onThread: ThreadListener): () => void {
  const entry = { tabId: viewerTabId, onThread }
  localSubscribers.add(entry)

  const handleChannelMessage = (event: MessageEvent<unknown>) => {
    const data = event.data as Partial<AgentStoredChatThread> | null
    if (!data || data.version !== 1 || typeof data.projectKey !== 'string' || !Array.isArray(data.messages)) return
    if (data.ownerTabId === viewerTabId) return
    onThread(data as AgentStoredChatThread)
  }

  const channel = getSharedBroadcastChannel()
  if (channel) {
    try {
      channel.addEventListener('message', handleChannelMessage)
    } catch {
      // Ignore listener registration errors
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null) {
      onThread({
        version: 1,
        projectKey: '*',
        updatedAt: Date.now(),
        seq: Number.MAX_SAFE_INTEGER,
        ownerTabId: '',
        running: null,
        messages: [],
        activeResultSummary: null,
      })
      return
    }
    if (!event.key.startsWith(CHAT_STORAGE_PREFIX)) return
    const projectKey = event.key.slice(CHAT_STORAGE_PREFIX.length)
    const thread = parseStoredThread(event.newValue)
    if (!thread) {
      onThread({
        version: 1,
        projectKey,
        updatedAt: Date.now(),
        seq: Number.MAX_SAFE_INTEGER,
        ownerTabId: '',
        running: null,
        messages: [],
        activeResultSummary: null,
      })
      return
    }
    if (thread.ownerTabId === viewerTabId) return
    onThread(thread)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage)
  }

  return () => {
    localSubscribers.delete(entry)
    if (channel) {
      try {
        channel.removeEventListener('message', handleChannelMessage)
      } catch {
        // Ignore cleanup errors
      }
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage)
    }
  }
}
