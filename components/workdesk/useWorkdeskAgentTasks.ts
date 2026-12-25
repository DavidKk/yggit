'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { YGGIT_TEAM_BINDING_UPDATED_EVENT } from '@/components/team/useTeamClientBinding'
import { subscribeScopedUserConfig } from '@/lib/team/scoped-user-config'
import { cleanScopeList, resolveAgentTaskOrigin, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import {
  createWorkdeskAgentTaskUi,
  deleteWorkdeskAgentTaskUi,
  fetchWorkdeskAgentTasks,
  runWorkdeskAgentTaskUi,
  updateWorkdeskAgentTaskUi,
  WORKDESK_AGENT_TASKS_CHANGED_EVENT,
} from '@/lib/workdesk/agent-tasks-client'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

export interface ProjectAgentCardOptions {
  totalProjectCount?: number
}

export function projectAgentTaskToCard(task: WorkdeskAgentTask, options?: ProjectAgentCardOptions): WorkCard {
  const matchCount = task.lastResults?.length ?? 0
  const cleanRepos = cleanScopeList(task.repoFilter)
  const cleanBranches = cleanScopeList(task.branchFilter)
  const cleanPaths = cleanScopeList(task.pathFilter)
  const allProjects = cleanRepos.length === 0 || cleanRepos.includes('*')
  const matchedRepoCount = new Set((task.lastResults || []).map((m) => m.repoKey || m.repoAlias).filter(Boolean)).size
  const explicitTotal = options?.totalProjectCount && options.totalProjectCount > 0 ? options.totalProjectCount : 0
  const projectCount = allProjects ? Math.max(explicitTotal, matchedRepoCount) : Math.max(matchedRepoCount, cleanRepos.length)
  const scopeParts = [allProjects ? '*' : cleanRepos.join(', '), cleanBranches.length ? cleanBranches.join(', ') : '', cleanPaths.length ? cleanPaths.join(', ') : ''].filter(
    Boolean
  )
  return {
    id: task.id,
    groupKey: task.presetId && !task.isCustomized ? `agent:${task.presetId}` : `agent:${task.id}`,
    title: task.title,
    summary: task.lastResults?.[0]?.summary || task.description || task.instruction,
    scope: scopeParts.join(' · ') || `${matchCount} matches`,
    projectCount,
    allProjects,
    iconName: 'LuBot',
    categoryId: task.category,
    categorySource: 'agent',
    originTag: resolveAgentTaskOrigin(task),
    state: matchCount > 0 ? 'waiting' : 'prepared',
    itemIds: task.lastResults?.map((_m, idx) => `${task.id}__m_${idx}`) || [],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

export function projectAgentTasksToCards(agentTasks: WorkdeskAgentTask[], options?: ProjectAgentCardOptions): WorkCard[] {
  return agentTasks.filter((task) => task.enabled).map((task) => projectAgentTaskToCard(task, options))
}

export function projectAgentTaskItems(task: WorkdeskAgentTask): WorkItem[] {
  if (!task.lastResults?.length) return []
  return task.lastResults.map((match, idx) => ({
    id: `${task.id}__m_${idx}`,
    cardId: task.id,
    repoId: match.repoKey,
    repoAlias: match.repoAlias || match.repoKey,
    name: match.branch || match.paths?.[0] || task.branchFilter?.[0] || task.pathFilter?.[0] || task.title,
    summary: match.summary,
    state: match.severity === 'blocking' ? 'bad' : match.severity === 'warning' ? 'warn' : 'safe',
    findingIds: [],
    ...(match.commit ? { commit: match.commit } : {}),
    paths: match.paths?.length ? [...match.paths] : task.pathFilter ? [...task.pathFilter] : undefined,
    meta: {
      isAgentWatchItem: true,
      watchInstruction: task.instruction,
      ...(task.presetId ? { watchPresetId: task.presetId } : {}),
      ...(task.skillId ? { watchSkillId: task.skillId } : {}),
      ...(task.isCustomized ? { watchCustomized: true } : {}),
      ...(match.targetBranch ? { targetBranch: match.targetBranch } : {}),
      ...(match.codeSnippet ? { codeSnippet: match.codeSnippet } : {}),
      ...(match.detailsUrl ? { detailsUrl: match.detailsUrl } : {}),
      ...(match.projectGroup ? { projectGroup: match.projectGroup } : {}),
      ...(match.author ? { author: match.author } : {}),
      ...(match.authorEmail ? { authorEmail: match.authorEmail } : {}),
      ...(typeof match.isMine === 'boolean' ? { isMine: match.isMine } : {}),
      ...(typeof match.repoHasMyActivity === 'boolean' ? { repoHasMyActivity: match.repoHasMyActivity } : {}),
    },
  }))
}

export function projectAgentTasksToItemsMap(agentTasks: WorkdeskAgentTask[]): Record<string, WorkItem> {
  const map: Record<string, WorkItem> = {}
  for (const task of agentTasks) {
    if (!task.enabled) continue
    for (const item of projectAgentTaskItems(task)) {
      map[item.id] = item
    }
  }
  return map
}

export function useWorkdeskAgentTasks() {
  const [agentTasks, setAgentTasks] = useState<WorkdeskAgentTask[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const list = await fetchWorkdeskAgentTasks()
      setAgentTasks(list)
    } catch {
      // Keep previous list on transient read error
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void fetchWorkdeskAgentTasks()
      .then((list) => {
        if (active) setAgentTasks(list)
      })
      .catch(() => {
        // Keep previous list on transient read error
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    if (typeof window === 'undefined') {
      return () => {
        active = false
      }
    }
    const onChanged = () => {
      if (active) void refresh()
    }
    const unsubscribeScoped = subscribeScopedUserConfig(onChanged, ['workdesk_rules'])
    window.addEventListener(WORKDESK_AGENT_TASKS_CHANGED_EVENT, onChanged)
    window.addEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, onChanged)
    return () => {
      active = false
      unsubscribeScoped()
      window.removeEventListener(WORKDESK_AGENT_TASKS_CHANGED_EVENT, onChanged)
      window.removeEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, onChanged)
    }
  }, [refresh])

  const runTaskOptimistic = useCallback(async (taskId: string, options?: { notifyTarget?: { projectKey?: string; sessionId?: string } }) => {
    const result = await runWorkdeskAgentTaskUi(taskId, options)
    if (result.task && result.task.title) {
      setAgentTasks((prev) => {
        const idx = prev.findIndex((item) => item.id === result.task.id)
        if (idx === -1) return prev
        const next = [...prev]
        next[idx] = result.task
        return next
      })
    }
    return result
  }, [])

  const agentCards = useMemo(() => projectAgentTasksToCards(agentTasks), [agentTasks])
  const agentItemsMap = useMemo(() => projectAgentTasksToItemsMap(agentTasks), [agentTasks])

  return {
    agentTasks,
    agentCards,
    agentItemsMap,
    loading,
    refresh,
    createTask: createWorkdeskAgentTaskUi,
    updateTask: updateWorkdeskAgentTaskUi,
    deleteTask: deleteWorkdeskAgentTaskUi,
    runTask: runTaskOptimistic,
  }
}
