import type { AgentRunOriginKind } from './run-store'

export interface GlobalActiveAgentRun {
  runId: string
  projectKey: string
  sessionId?: string
  kind: AgentRunOriginKind
  title: string
  phaseLabel?: string
  taskId?: string
  modelLabel?: string
  status: 'running' | 'awaiting_approval'
  startedAt: number
  updatedAt: number
  cancellable: boolean
}

export interface GlobalRunFinishedEvent {
  runId: string
  projectKey: string
  sessionId?: string
  kind: AgentRunOriginKind
  title: string
  taskId?: string
  modelLabel?: string
  status: 'completed' | 'failed' | 'cancelled'
  summary: string
  targetHref?: string
  finishedAt: number
}

interface RegisteredRunEntry {
  meta: GlobalActiveAgentRun
  onCancel?: () => void
}

type GlobalRunsListener = (runs: GlobalActiveAgentRun[]) => void
type GlobalRunFinishedListener = (event: GlobalRunFinishedEvent) => void

const globalState = globalThis as typeof globalThis & {
  __yggitGlobalActiveRunsMap?: Map<string, RegisteredRunEntry>
  __yggitGlobalActiveRunsListeners?: Set<GlobalRunsListener>
  __yggitGlobalRunFinishedListeners?: Set<GlobalRunFinishedListener>
}

const registryMap = (globalState.__yggitGlobalActiveRunsMap ??= new Map())
const listeners = (globalState.__yggitGlobalActiveRunsListeners ??= new Set())
const finishedListeners = (globalState.__yggitGlobalRunFinishedListeners ??= new Set())

function notifyListeners(): void {
  const snapshot = listGlobalActiveRuns()
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore individual subscriber failures
    }
  }
}

/** Snapshot all currently active server-side AI runs sorted newest first. */
export function listGlobalActiveRuns(): GlobalActiveAgentRun[] {
  return Array.from(registryMap.values(), (entry) => ({ ...entry.meta })).sort((a, b) => b.startedAt - a.startedAt)
}

/** Register an active chat or background model run in the global process-wide registry. */
export function registerGlobalActiveRun(meta: GlobalActiveAgentRun, onCancel?: () => void): void {
  registryMap.set(meta.runId, { meta: { ...meta }, onCancel })
  notifyListeners()
}

/** Update live phase, status, or model label on an active registered run. */
export function updateGlobalActiveRun(runId: string, patch: Partial<Pick<GlobalActiveAgentRun, 'title' | 'phaseLabel' | 'modelLabel' | 'status' | 'cancellable'>>): void {
  const existing = registryMap.get(runId)
  if (!existing) return
  existing.meta = {
    ...existing.meta,
    ...patch,
    updatedAt: Date.now(),
  }
  notifyListeners()
}

/** Remove a completed, failed, or cancelled run from the global active registry. */
export function unregisterGlobalActiveRun(runId: string): boolean {
  const deleted = registryMap.delete(runId)
  if (deleted) notifyListeners()
  return deleted
}

/** Find an active registered run by runId or taskId. */
export function findGlobalActiveRunById(runId: string): GlobalActiveAgentRun | undefined {
  const found = registryMap.get(runId)
  return found ? { ...found.meta } : undefined
}

/** Find an active background run currently bound to a Workdesk taskId. */
export function findGlobalActiveRunByTaskId(taskId: string): GlobalActiveAgentRun | undefined {
  for (const entry of registryMap.values()) {
    if (entry.meta.taskId === taskId) {
      return { ...entry.meta }
    }
  }
  return undefined
}

/** Trigger cancellation on any registered active run outside or alongside chat run-manager. */
export function cancelRegisteredGlobalRun(runId: string): boolean {
  const existing = registryMap.get(runId)
  if (!existing?.onCancel) return false
  existing.onCancel()
  return true
}

/** Subscribe to real-time updates whenever any server-side AI run starts, changes phase, or finishes. */
export function subscribeGlobalActiveRuns(listener: GlobalRunsListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Notify subscribers that a background or foreground model run reached a terminal state. */
export function emitGlobalRunFinished(event: GlobalRunFinishedEvent): void {
  for (const listener of finishedListeners) {
    try {
      listener(event)
    } catch {
      // Ignore individual subscriber failures
    }
  }
}

/** Subscribe to real-time terminal completion events for background/foreground model runs. */
export function subscribeGlobalRunFinished(listener: GlobalRunFinishedListener): () => void {
  finishedListeners.add(listener)
  return () => {
    finishedListeners.delete(listener)
  }
}

/** Clear all entries (test helper). */
export function resetGlobalActiveRunsForTest(): void {
  registryMap.clear()
  finishedListeners.clear()
  notifyListeners()
}
