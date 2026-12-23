'use client'

import type { AgentOperationRisk, AgentOperationScope, AgentPermissionCategory, AgentPermissionMode, AgentRuleAction, AgentRuntimePermissionConfig } from './permissions'
import type { RedactionOptions } from './redact/types'
import type { AgentWorkspaceScope } from './tool-scope'
import type { AgentChatMessage, AgentProjectGroupingCardData, EphemeralAgentConfig } from './types'

export interface ClientServerUiEffect {
  id: string
  tool: string
  args: Record<string, unknown>
  createdAt: number
}

export interface ClientServerPendingApprovalStep {
  tool: string
  commandPreview: string
  risk: AgentOperationRisk
  scope: AgentOperationScope
  category: AgentPermissionCategory
  decision: AgentRuleAction
  summary: string
}

export interface ClientServerPendingApprovalStashCandidate {
  id: string
  date?: string
  ageDays?: number | null
  subject?: string
  sourceBranch?: string
  sourceBranchExists?: boolean | null
}

export interface ClientServerPendingApprovalBranchCandidate {
  id: string
  name: string
  kind: 'local' | 'remote'
  date?: string
  ageDays?: number | null
  upstream?: string
  latestCommitHash?: string
  mergedIntoTarget?: boolean | null
}

export interface ClientServerPendingApprovalProjectCandidate {
  id: string
  repoId: string
  name: string
  branch?: string
  itemIds?: string[]
  remote?: string
  origin?: string
  remoteUrl?: string
  localPath?: string
  operable?: boolean
  defaultSelected?: boolean
  severityTier?: 1 | 2 | 3
  status?: 'operable' | 'skipped' | 'succeeded' | 'already_up_to_date' | 'failed'
  reasonCode?: string
  reasonMessage?: string
  suggestion?: string
  autoIgnored?: boolean
}

export interface ClientServerPendingApprovalGenericCandidate {
  id: string
  kind: 'file' | 'worktree' | 'tag'
  label: string
  subtitle?: string
  badge?: string
  scope?: 'local' | 'remote'
}

export type AgentApprovalDecision = boolean | { approved: boolean; selectedIds?: string[] }

export interface ClientServerPendingApproval {
  id: string
  tool: string
  args: Record<string, unknown>
  commandPreview: string
  risk: AgentOperationRisk
  scope?: AgentOperationScope
  category?: AgentPermissionCategory
  summary: string
  steps?: ClientServerPendingApprovalStep[]
  stashCandidates?: ClientServerPendingApprovalStashCandidate[]
  branchCandidates?: ClientServerPendingApprovalBranchCandidate[]
  projectCandidates?: ClientServerPendingApprovalProjectCandidate[]
  itemCandidates?: ClientServerPendingApprovalGenericCandidate[]
  groupingPreview?: AgentProjectGroupingCardData
  createdAt: number
}

export interface ClientGlobalActiveRun {
  runId: string
  projectKey: string
  sessionId?: string
  kind: 'chat' | 'workdesk_watch' | 'background_task'
  title: string
  phaseLabel?: string
  taskId?: string
  modelLabel?: string
  status: 'running' | 'awaiting_approval'
  startedAt: number
  updatedAt: number
  cancellable: boolean
}

export interface ClientGlobalRunFinishedEvent {
  runId: string
  projectKey: string
  sessionId?: string
  kind: 'chat' | 'workdesk_watch' | 'background_task'
  title: string
  taskId?: string
  modelLabel?: string
  status: 'completed' | 'failed' | 'cancelled'
  summary: string
  targetHref?: string
  finishedAt: number
}

export const AGENT_RUNS_CHANGED_EVENT = 'yggit:agent_runs_changed'

export function notifyAgentRunsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AGENT_RUNS_CHANGED_EVENT))
  }
}

export interface ClientServerRunRecord {
  runId: string
  projectKey: string
  sessionId?: string
  kind?: 'chat' | 'workdesk_watch' | 'background_task'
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
  pendingApproval?: ClientServerPendingApproval | null
  uiEffects: ClientServerUiEffect[]
  executionMode?: 'foreground' | 'background_detached'
}

export interface ClientServerThreadPayload {
  version: 1
  projectKey: string
  sessionId?: string
  updatedAt: number
  seq: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  activeRun: ClientServerRunRecord | null
  activeRuns?: Record<string, ClientServerRunRecord>
  lastCompletedRunId: string | null
}

/** Fetch persisted LOCAL project/session thread and active run state from Node server. */
export async function fetchLocalServerThread(projectKey: string, sessionId?: string): Promise<ClientServerThreadPayload | null> {
  if (typeof fetch !== 'function' || !projectKey) return null
  try {
    const query = new URLSearchParams({ projectKey })
    if (sessionId?.trim()) query.set('sessionId', sessionId.trim())
    const res = await fetch(`/api/git/agent/threads?${query.toString()}`, {
      method: 'GET',
      cache: 'no-store',
    })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: { thread?: ClientServerThreadPayload }; thread?: ClientServerThreadPayload }
    return json?.data?.thread ?? json?.thread ?? null
  } catch {
    return null
  }
}

/** Submit a detached LOCAL background run to Node server; returns `'conflict'` on 409 or `null` when unavailable. */
export async function startLocalServerRun(params: {
  projectKey: string
  messages: AgentChatMessage[]
  assistantMsgId: string
  config: EphemeralAgentConfig
  profileId?: string
  repo?: string
  workspaceScope?: AgentWorkspaceScope
  matchedSkillTools?: string[]
  branch?: string
  redactionOptions?: RedactionOptions
  extraSystemPrompt?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
  sessionId?: string
  runId?: string
  steer?: boolean
  mode?: 'auto' | 'new' | 'steer'
  targetRunId?: string
  quotedMessageRunId?: string
}): Promise<{ ok: true; runId: string; thread: ClientServerThreadPayload; routing?: unknown } | { ok: false; conflict: boolean; limitReached?: boolean } | null> {
  if (typeof fetch !== 'function') return null
  try {
    // Strip plaintext apiKey when a saved profileId exists so credential lookup happens strictly server-side.
    const safeConfig: EphemeralAgentConfig = params.profileId ? { ...params.config, apiKey: undefined } : params.config
    const res = await fetch('/api/git/agent/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, config: safeConfig }),
    })
    if (res.status === 429) {
      return { ok: false, conflict: false, limitReached: true }
    }
    if (res.status === 409) {
      return { ok: false, conflict: true }
    }
    if (!res.ok) return null
    const json = (await res.json()) as {
      data?: { runId?: string; thread?: ClientServerThreadPayload; routing?: unknown }
      runId?: string
      thread?: ClientServerThreadPayload
      routing?: unknown
    }
    const runId = json?.data?.runId ?? json?.runId
    const thread = json?.data?.thread ?? json?.thread
    const routing = json?.data?.routing ?? json?.routing
    if (!runId || !thread) return null
    return { ok: true, runId, thread, routing }
  } catch {
    return null
  }
}

/** Subscribe to real-time SSE snapshots for an active LOCAL server run. Disconnecting does not cancel the run. */
export function subscribeLocalServerRunStream(params: {
  projectKey: string
  sessionId?: string
  runId: string
  onThread: (thread: ClientServerThreadPayload) => void
  onEnd?: () => void
}): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  const query = new URLSearchParams({ projectKey: params.projectKey })
  if (params.sessionId?.trim()) query.set('sessionId', params.sessionId.trim())
  const url = `/api/git/agent/runs/${encodeURIComponent(params.runId)}/stream?${query.toString()}`
  const es = new EventSource(url)
  let closed = false

  const close = () => {
    if (closed) return
    closed = true
    es.close()
    params.onEnd?.()
  }

  es.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as { type?: string; thread?: ClientServerThreadPayload }
      if (parsed?.type === 'thread' && parsed.thread) {
        params.onThread(parsed.thread)
        const run = parsed.thread.activeRuns?.[params.runId] ?? (parsed.thread.activeRun?.runId === params.runId ? parsed.thread.activeRun : undefined)
        if (!run || (run.status !== 'running' && run.status !== 'awaiting_approval')) {
          close()
        }
      }
    } catch {
      // Ignore malformed SSE message
    }
  }

  es.onerror = () => {
    close()
  }

  return close
}

/** Explicitly cancel an active LOCAL server background run. */
export async function cancelLocalServerRun(runId: string): Promise<boolean> {
  if (typeof fetch !== 'function' || !runId) return false
  try {
    const res = await fetch(`/api/git/agent/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' })
    return res.ok
  } catch {
    return false
  }
}

/** Approve or reject an awaiting LOCAL server background run tool step. */
export async function approveLocalServerRun(runId: string, approvalId: string, approved: boolean, options?: { selectedIds?: string[] }): Promise<boolean> {
  if (typeof fetch !== 'function' || !runId || !approvalId) return false
  try {
    const res = await fetch(`/api/git/agent/runs/${encodeURIComponent(runId)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approvalId,
        approved,
        ...(Array.isArray(options?.selectedIds) ? { selectedIds: options.selectedIds } : {}),
      }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Delete persisted LOCAL server thread for a project or specific session. */
export async function clearLocalServerThread(projectKey: string, sessionId?: string): Promise<void> {
  if (typeof fetch !== 'function' || !projectKey) return
  try {
    const query = new URLSearchParams({ projectKey })
    if (sessionId?.trim()) query.set('sessionId', sessionId.trim())
    await fetch(`/api/git/agent/threads?${query.toString()}`, { method: 'DELETE' })
  } catch {
    // Ignore network cleanup failure
  }
}

/** Fetch all currently active LOCAL server runs across chat and Workdesk watch tasks. */
export async function fetchGlobalActiveServerRuns(): Promise<ClientGlobalActiveRun[]> {
  if (typeof fetch !== 'function') return []
  try {
    const res = await fetch('/api/git/agent/runs', { method: 'GET', cache: 'no-store' })
    if (!res.ok) return []
    const json = (await res.json().catch(() => null)) as { data?: { runs?: ClientGlobalActiveRun[] }; runs?: ClientGlobalActiveRun[] } | null
    const list = json?.data?.runs ?? json?.runs
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** Subscribe to real-time process-wide active model run updates in LOCAL mode via SSE. */
export function subscribeGlobalActiveServerRuns(onRuns: (runs: ClientGlobalActiveRun[]) => void, onRunFinished?: (event: ClientGlobalRunFinishedEvent) => void): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  let closed = false
  const es = new EventSource('/api/git/agent/runs?stream=1')
  const close = () => {
    if (closed) return
    closed = true
    es.close()
  }
  es.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as {
        type?: string
        runs?: ClientGlobalActiveRun[]
        event?: ClientGlobalRunFinishedEvent
      }
      if (parsed?.type === 'runs' && Array.isArray(parsed.runs)) {
        onRuns(parsed.runs)
      } else if (parsed?.type === 'run_finished' && parsed.event) {
        onRunFinished?.(parsed.event)
      }
    } catch {
      // Ignore malformed SSE message
    }
  }
  es.onerror = () => {
    close()
  }
  return close
}
