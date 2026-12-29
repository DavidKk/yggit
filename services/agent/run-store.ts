import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import type {
  ClientServerPendingApprovalBranchCandidate,
  ClientServerPendingApprovalGenericCandidate,
  ClientServerPendingApprovalProjectCandidate,
  ClientServerPendingApprovalStashCandidate,
} from '@/lib/agent/local-server-sync'
import { MAX_AGENT_REFERENCE_CHARS } from '@/lib/agent/message-reference'
import type { AgentOperationRisk, AgentOperationScope, AgentPermissionCategory, AgentPermissionMode, AgentRuleAction, AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import { AGENT_CHAT_MAX_MESSAGES, AGENT_MAX_CONCURRENT_RUNS, type AgentChatMessage, type AgentProjectGroupingCardData } from '@/lib/agent/types'

export interface LocalAgentUiEffect {
  id: string
  tool: string
  args: Record<string, unknown>
  createdAt: number
}

export interface LocalAgentPendingApprovalStep {
  tool: string
  commandPreview: string
  risk: AgentOperationRisk
  scope: AgentOperationScope
  category: AgentPermissionCategory
  decision: AgentRuleAction
  summary: string
}

export interface LocalAgentPendingApproval {
  id: string
  tool: string
  args: Record<string, unknown>
  commandPreview: string
  risk: AgentOperationRisk
  scope?: AgentOperationScope
  category?: AgentPermissionCategory
  summary: string
  steps?: LocalAgentPendingApprovalStep[]
  stashCandidates?: ClientServerPendingApprovalStashCandidate[]
  branchCandidates?: ClientServerPendingApprovalBranchCandidate[]
  projectCandidates?: ClientServerPendingApprovalProjectCandidate[]
  itemCandidates?: ClientServerPendingApprovalGenericCandidate[]
  groupingPreview?: AgentProjectGroupingCardData
  createdAt: number
}

export type AgentRunOriginKind = 'chat' | 'workdesk_watch' | 'background_task'

export interface LocalAgentRunRecord {
  runId: string
  projectKey: string
  sessionId?: string
  kind?: AgentRunOriginKind
  title?: string
  phaseLabel?: string
  taskId?: string
  modelLabel?: string
  status: 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  startedAt: number
  updatedAt: number
  error?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
  pendingApproval?: LocalAgentPendingApproval | null
  uiEffects: LocalAgentUiEffect[]
  executionMode?: 'foreground' | 'background_detached'
}

export const MAX_CONCURRENT_RUNS_PER_THREAD = AGENT_MAX_CONCURRENT_RUNS

export interface LocalServerAgentThread {
  version: 1
  projectKey: string
  sessionId?: string
  updatedAt: number
  seq: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  activeRuns?: Record<string, LocalAgentRunRecord>
  activeRun: LocalAgentRunRecord | null
  lastCompletedRunId: string | null
}

/** Collect all non-terminal runs in a thread, newest first. */
export function getThreadActiveNonTerminalRuns(thread: Pick<LocalServerAgentThread, 'activeRuns' | 'activeRun'>): LocalAgentRunRecord[] {
  const byId = new Map<string, LocalAgentRunRecord>()
  if (thread.activeRuns) {
    for (const [id, rec] of Object.entries(thread.activeRuns)) {
      if (rec && (rec.status === 'running' || rec.status === 'awaiting_approval')) {
        byId.set(id, rec)
      }
    }
  }
  if (thread.activeRun && (thread.activeRun.status === 'running' || thread.activeRun.status === 'awaiting_approval')) {
    if (!byId.has(thread.activeRun.runId)) {
      byId.set(thread.activeRun.runId, thread.activeRun)
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.startedAt - a.startedAt)
}

/** Prune terminal runs from `activeRuns` while keeping all live runs and at most 2 recent terminal records. */
export function pruneThreadActiveRunsMap(map: Record<string, LocalAgentRunRecord>): Record<string, LocalAgentRunRecord> {
  const activeEntries: Array<[string, LocalAgentRunRecord]> = []
  const terminalEntries: Array<[string, LocalAgentRunRecord]> = []
  for (const [key, val] of Object.entries(map)) {
    if (!val || typeof val.runId !== 'string') continue
    if (val.status === 'running' || val.status === 'awaiting_approval') {
      activeEntries.push([key, val])
    } else {
      terminalEntries.push([key, val])
    }
  }
  terminalEntries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  return Object.fromEntries([...activeEntries, ...terminalEntries.slice(0, 2)])
}

/** Derive backward-compatible `activeRun` shim from multi-run map (prioritizes newest live run). */
export function selectPrimaryThreadActiveRun(activeRuns?: Record<string, LocalAgentRunRecord>, fallbackSingle?: LocalAgentRunRecord | null): LocalAgentRunRecord | null {
  const entries = Object.values(activeRuns ?? {}).filter((r): r is LocalAgentRunRecord => Boolean(r && typeof r.runId === 'string'))
  if (entries.length === 0) return fallbackSingle ?? null
  const live = entries.filter((r) => r.status === 'running' || r.status === 'awaiting_approval').sort((a, b) => b.startedAt - a.startedAt)
  if (live.length > 0) return live[0]
  return entries.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? fallbackSingle ?? null
}

const MAX_CONTENT_CHARS = 24_000
const MAX_TOOL_ARG_CHARS = 8_000

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n... [truncated for storage]`
}

function sanitizeMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  const sliced = messages.length > AGENT_CHAT_MAX_MESSAGES ? messages.slice(-AGENT_CHAT_MAX_MESSAGES) : messages.slice()
  while (sliced.length > 0 && sliced[0]?.role === 'tool') {
    sliced.shift()
  }
  return sliced.map((msg) => {
    const clean: AgentChatMessage = {
      id: msg.id,
      role: msg.role,
      content: truncate(typeof msg.content === 'string' ? msg.content : String(msg.content ?? ''), MAX_CONTENT_CHARS),
      createdAt: msg.createdAt,
    }
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      clean.tool_calls = msg.tool_calls.map((tc) => ({
        id: tc.id,
        type: tc.type,
        function: {
          name: tc.function.name,
          arguments: truncate(tc.function.arguments || '', MAX_TOOL_ARG_CHARS),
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
    if (msg.parentTaskRunId) clean.parentTaskRunId = msg.parentTaskRunId
    if (typeof msg.durationMs === 'number') clean.durationMs = msg.durationMs
    if (msg.approvalCard) clean.approvalCard = msg.approvalCard
    if (msg.suggestionCard) clean.suggestionCard = msg.suggestionCard
    if (msg.branchAuditFilters && msg.branchAuditRepo) {
      clean.branchAuditFilters = msg.branchAuditFilters
      clean.branchAuditRepo = msg.branchAuditRepo
    }
    if (msg.spotlightTargets?.length) clean.spotlightTargets = msg.spotlightTargets
    if (msg.sidebarSpotlightTargets?.length) clean.sidebarSpotlightTargets = msg.sidebarSpotlightTargets
    if (msg.spotlightRepo) clean.spotlightRepo = msg.spotlightRepo
    if (msg.quotedMessage) {
      clean.quotedMessage = {
        ...msg.quotedMessage,
        title: msg.quotedMessage.title?.slice(0, 240),
        content: truncate(msg.quotedMessage.content, msg.quotedMessage.role === 'reference' ? MAX_AGENT_REFERENCE_CHARS : 2_000),
      }
    }
    return clean
  })
}

/** Build a per-session storage key when `sessionId` is present while preserving legacy project-level keys. */
export function resolveServerThreadKey(projectKey: string, sessionId?: string): string {
  const cleanSession = sessionId?.trim()
  return cleanSession ? `${projectKey || 'local:global'}::session:${cleanSession}` : projectKey
}

export function getAgentChatsDir(dataDir = DATA_DIR): string {
  return path.join(dataDir, 'agent-chats')
}

export function getServerThreadFilePath(projectKey: string, dataDir = DATA_DIR, sessionId?: string): string {
  const threadKey = resolveServerThreadKey(projectKey, sessionId)
  const hash = crypto
    .createHash('sha256')
    .update(threadKey || 'local:global')
    .digest('hex')
    .slice(0, 32)
  return path.join(getAgentChatsDir(dataDir), `${hash}.json`)
}

export function emptyServerThread(projectKey: string, sessionId?: string): LocalServerAgentThread {
  return {
    version: 1,
    projectKey,
    ...(sessionId?.trim() ? { sessionId: sessionId.trim() } : {}),
    updatedAt: 0,
    seq: 0,
    messages: [],
    activeResultSummary: null,
    activeRun: null,
    lastCompletedRunId: null,
  }
}

export function readServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const cleanSession = options?.sessionId?.trim()
  const filePath = getServerThreadFilePath(projectKey, options?.dataDir, cleanSession)
  try {
    if (!fs.existsSync(filePath)) return emptyServerThread(projectKey, cleanSession)
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<LocalServerAgentThread> | null
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.messages)) {
      return emptyServerThread(projectKey, cleanSession)
    }
    const storedSession = typeof parsed.sessionId === 'string' && parsed.sessionId.trim() ? parsed.sessionId.trim() : cleanSession
    const rawActiveRun = parsed.activeRun && typeof parsed.activeRun.runId === 'string' ? parsed.activeRun : null
    const rawMap: Record<string, LocalAgentRunRecord> = {
      ...(parsed.activeRuns && typeof parsed.activeRuns === 'object' ? parsed.activeRuns : {}),
    }
    if (rawActiveRun && !rawMap[rawActiveRun.runId]) {
      rawMap[rawActiveRun.runId] = rawActiveRun
    }
    const prunedMap = pruneThreadActiveRunsMap(rawMap)
    const primaryActive = selectPrimaryThreadActiveRun(prunedMap, rawActiveRun)
    return {
      version: 1,
      projectKey: typeof parsed.projectKey === 'string' ? parsed.projectKey : projectKey,
      ...(storedSession ? { sessionId: storedSession } : {}),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      seq: typeof parsed.seq === 'number' ? parsed.seq : 0,
      messages: parsed.messages as AgentChatMessage[],
      activeResultSummary: typeof parsed.activeResultSummary === 'string' ? parsed.activeResultSummary : null,
      ...(Object.keys(prunedMap).length > 0 ? { activeRuns: prunedMap } : {}),
      activeRun: primaryActive,
      lastCompletedRunId: typeof parsed.lastCompletedRunId === 'string' ? parsed.lastCompletedRunId : null,
    }
  } catch {
    return emptyServerThread(projectKey, cleanSession)
  }
}

export function writeServerAgentThread(thread: LocalServerAgentThread, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const dir = getAgentChatsDir(options?.dataDir)
  fs.mkdirSync(dir, { recursive: true })
  const effectiveSession = options?.sessionId?.trim() || thread.sessionId?.trim()
  const filePath = getServerThreadFilePath(thread.projectKey, options?.dataDir, effectiveSession)
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const rawMap: Record<string, LocalAgentRunRecord> = {
    ...(thread.activeRuns ?? {}),
  }
  if (thread.activeRun && typeof thread.activeRun.runId === 'string') {
    rawMap[thread.activeRun.runId] = thread.activeRun
  }
  const prunedMap = pruneThreadActiveRunsMap(rawMap)
  const sanitized: LocalServerAgentThread = {
    ...thread,
    ...(effectiveSession ? { sessionId: effectiveSession } : {}),
    messages: sanitizeMessages(thread.messages),
    ...(Object.keys(prunedMap).length > 0 ? { activeRuns: prunedMap } : { activeRuns: undefined }),
    activeRun: selectPrimaryThreadActiveRun(prunedMap, thread.activeRun),
  }
  fs.writeFileSync(tmpPath, JSON.stringify(sanitized, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
  return sanitized
}

export function deleteServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): void {
  const filePath = getServerThreadFilePath(projectKey, options?.dataDir, options?.sessionId)
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
  } catch {
    // Ignore file removal error
  }
}
