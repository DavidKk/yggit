'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { useNotification } from '@/components/notification/useNotification'
import type { GitDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import { tNow } from '@/lib/i18n/current'
import { notifyWorkdeskAgentTasksChanged } from '@/lib/workdesk/agent-tasks-client'
import { WORKDESK_WATCH_RUN_FINISHED_EVENT } from '@/lib/workdesk/automation-policy'

import type { useOptionalRouter } from './agent-context-types'
import {
  AGENT_RUNS_CHANGED_EVENT,
  cancelLocalServerRun,
  type ClientGlobalActiveRun,
  type ClientGlobalRunFinishedEvent,
  fetchGlobalActiveServerRuns,
  notifyAgentRunsChanged,
  subscribeGlobalActiveServerRuns,
} from './local-server-sync'

function notifyGlobalWatchRunFinished(params: {
  event: ClientGlobalRunFinishedEvent
  chatMode: GitDriverMode
  pathname: string
  notify: ReturnType<typeof useNotification>
  router: ReturnType<typeof useOptionalRouter>
}) {
  const { event, chatMode, pathname, notify, router } = params
  if (event.status === 'cancelled' || event.kind !== 'workdesk_watch') return
  const resolvedHref = event.targetHref ? withDriverModePath(event.targetHref, chatMode) : ''
  const currentPath = typeof window !== 'undefined' ? window.location.pathname : pathname
  const alreadyViewingTask = Boolean(event.taskId && currentPath.includes(`/workdesk/tasks/${encodeURIComponent(event.taskId)}`))
  const toastMsg = event.status === 'failed' ? tNow('gitAgent.bgRunFailedToast', { title: event.title }) : tNow('gitAgent.bgRunCompletedToast', { title: event.title })
  const action = resolvedHref && router && !alreadyViewingTask ? { label: tNow('gitAgent.bgRunViewResult'), onClick: () => router.push(resolvedHref) } : undefined
  if (event.status === 'failed') {
    notify.error(toastMsg, undefined, action)
  } else {
    notify.success(toastMsg, undefined, action)
  }
}

/**
 * Tracks all active server-side AI runs across chats and Workdesk background tasks in LOCAL mode.
 * Notifies Workdesk task views and dispatches jumpable toasts whenever a background watch run finishes.
 */
export function useGlobalAgentRuns(
  chatMode: GitDriverMode,
  options?: {
    pathname?: string
    notify?: ReturnType<typeof useNotification>
    router?: ReturnType<typeof useOptionalRouter>
    onWatchRunFinished?: (event: ClientGlobalRunFinishedEvent) => void
  }
) {
  const [globalActiveRuns, setGlobalActiveRuns] = useState<ClientGlobalActiveRun[]>([])
  const prevWatchTaskIdsRef = useRef<Set<string>>(new Set())
  const optionsRef = useRef(options)
  optionsRef.current = options

  const applyRunsSnapshot = useCallback((runs: ClientGlobalActiveRun[]) => {
    setGlobalActiveRuns(runs)
    const nextWatchTaskIds = new Set(runs.filter((r) => r.kind === 'workdesk_watch' && r.taskId).map((r) => r.taskId!))
    let watchEnded = false
    for (const prevId of prevWatchTaskIdsRef.current) {
      if (!nextWatchTaskIds.has(prevId)) {
        watchEnded = true
        break
      }
    }
    prevWatchTaskIdsRef.current = nextWatchTaskIds
    if (watchEnded) {
      notifyWorkdeskAgentTasksChanged()
    }
  }, [])

  const refreshGlobalRuns = useCallback(async () => {
    if (chatMode !== 'local') {
      applyRunsSnapshot([])
      return
    }
    const list = await fetchGlobalActiveServerRuns()
    applyRunsSnapshot(list)
  }, [applyRunsSnapshot, chatMode])

  useEffect(() => {
    if (chatMode !== 'local' || process.env.NODE_ENV === 'test') {
      setGlobalActiveRuns([])
      return
    }

    let active = true
    void fetchGlobalActiveServerRuns().then((list) => {
      if (active) applyRunsSnapshot(list)
    })

    const unsubscribe = subscribeGlobalActiveServerRuns(
      (runs) => {
        if (active) applyRunsSnapshot(runs)
      },
      (event) => {
        if (!active) return
        if (event.kind === 'workdesk_watch') {
          notifyWorkdeskAgentTasksChanged()
          if (event.status === 'completed' && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(WORKDESK_WATCH_RUN_FINISHED_EVENT, { detail: event }))
          }
        }
        const opts = optionsRef.current
        opts?.onWatchRunFinished?.(event)
        if (opts?.notify) {
          notifyGlobalWatchRunFinished({
            event,
            chatMode,
            pathname: opts.pathname || '',
            notify: opts.notify,
            router: opts.router ?? null,
          })
        }
      }
    )

    const onChanged = () => {
      if (active) {
        void fetchGlobalActiveServerRuns().then((list) => {
          if (active) applyRunsSnapshot(list)
        })
      }
    }
    window.addEventListener(AGENT_RUNS_CHANGED_EVENT, onChanged)

    return () => {
      active = false
      unsubscribe()
      window.removeEventListener(AGENT_RUNS_CHANGED_EVENT, onChanged)
    }
  }, [applyRunsSnapshot, chatMode])

  const cancelGlobalRun = useCallback(async (runId: string) => {
    if (!runId) return false
    const ok = await cancelLocalServerRun(runId)
    notifyAgentRunsChanged()
    return ok
  }, [])

  return {
    globalActiveRuns,
    refreshGlobalRuns,
    cancelGlobalRun,
  }
}
