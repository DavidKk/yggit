'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { fetchWorkdeskAgentTasks, WORKDESK_AGENT_TASKS_CHANGED_EVENT } from '@/lib/workdesk/agent-tasks-client'
import { getIgnoredWorkdeskTargets, subscribeWorkdeskIgnoredTargets } from '@/lib/workdesk/ignored-targets'
import { loadWorkdeskStore } from '@/lib/workdesk/storage'
import type { WorkdeskIgnoredTarget, WorkdeskStoreData } from '@/lib/workdesk/types'

const FOCUS_REFRESH_COOLDOWN_MS = 60_000

export interface RepoWorkdeskInboxState {
  store: WorkdeskStoreData | null
  agentTasks: WorkdeskAgentTask[]
  ignoredTargets: WorkdeskIgnoredTarget[]
}

/**
 * Lightweight subscription feeding persisted Workdesk rule cards, Agent Watch task matches,
 * and shared ignore marks into the current repository's sidebar Inbox window.
 * Intentionally avoids polling timers; refreshes on repo change, explicit Workdesk events,
 * and throttled tab focus.
 */
export function useRepoWorkdeskInbox(repo: string): RepoWorkdeskInboxState {
  const [store, setStore] = useState<WorkdeskStoreData | null>(null)
  const [agentTasks, setAgentTasks] = useState<WorkdeskAgentTask[]>([])
  const [ignoredTargets, setIgnoredTargets] = useState<WorkdeskIgnoredTarget[]>([])
  const lastFetchedAtRef = useRef(0)
  const activeRepoRef = useRef(repo)
  activeRepoRef.current = repo

  const refresh = useCallback(
    async (force = false) => {
      const targetRepo = repo.trim()
      if (!targetRepo) {
        setStore(null)
        setAgentTasks([])
        return
      }
      const now = Date.now()
      if (!force && now - lastFetchedAtRef.current < FOCUS_REFRESH_COOLDOWN_MS) return
      lastFetchedAtRef.current = now

      const [nextStore, nextAgentTasks] = await Promise.all([loadWorkdeskStore(targetRepo).catch(() => null), fetchWorkdeskAgentTasks().catch(() => [])])
      if (activeRepoRef.current !== targetRepo) return
      setStore(nextStore)
      setAgentTasks(Array.isArray(nextAgentTasks) ? nextAgentTasks : [])
    },
    [repo]
  )

  useEffect(() => {
    setIgnoredTargets(getIgnoredWorkdeskTargets())
    return subscribeWorkdeskIgnoredTargets(() => {
      setIgnoredTargets(getIgnoredWorkdeskTargets())
    })
  }, [])

  useEffect(() => {
    lastFetchedAtRef.current = 0
    void refresh(true)
  }, [repo, refresh])

  useEffect(() => {
    const onTasksChanged = () => {
      void refresh(true)
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void refresh(false)
      }
    }
    window.addEventListener(WORKDESK_AGENT_TASKS_CHANGED_EVENT, onTasksChanged)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener(WORKDESK_AGENT_TASKS_CHANGED_EVENT, onTasksChanged)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refresh])

  return { store, agentTasks, ignoredTargets }
}
