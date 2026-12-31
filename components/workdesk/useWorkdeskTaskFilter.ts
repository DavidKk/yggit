'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { getCachedTeamClientBindingStatus, YGGIT_TEAM_BINDING_UPDATED_EVENT } from '@/components/team/useTeamClientBinding'
import { getGitDriver } from '@/lib/git/driver'
import type { GitProjectView } from '@/lib/git/types'
import type { ClientTeamBindingStatus } from '@/lib/team/types'
import {
  DEFAULT_WORKDESK_TASK_FILTER,
  evaluateWorkdeskBoardFilter,
  readWorkdeskTaskFilter,
  resetWorkdeskTaskFilter,
  subscribeWorkdeskTaskFilter,
  type WorkdeskBoardFilterEvaluation,
  type WorkdeskTaskFilterState,
  writeWorkdeskTaskFilter,
} from '@/lib/workdesk/task-filter'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

export interface UseWorkdeskTaskFilterResult {
  filter: WorkdeskTaskFilterState
  setFilter: (next: WorkdeskTaskFilterState) => void
  patchFilter: (patch: Partial<WorkdeskTaskFilterState>) => void
  resetFilter: () => void
  evaluation: WorkdeskBoardFilterEvaluation
}

export function useWorkdeskTaskFilter(cards: readonly WorkCard[], itemsMap: Record<string, WorkItem>, scopedRepos?: readonly string[]): UseWorkdeskTaskFilterResult {
  const [filter, setFilterState] = useState<WorkdeskTaskFilterState>(() => DEFAULT_WORKDESK_TASK_FILTER)
  const [projects, setProjects] = useState<GitProjectView[]>([])
  const [teamStatus, setTeamStatus] = useState<ClientTeamBindingStatus | null>(() => getCachedTeamClientBindingStatus())

  useEffect(() => {
    setFilterState(readWorkdeskTaskFilter())
    return subscribeWorkdeskTaskFilter(() => {
      setFilterState(readWorkdeskTaskFilter())
    })
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncTeam = () => setTeamStatus(getCachedTeamClientBindingStatus())
    syncTeam()
    window.addEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, syncTeam)
    return () => window.removeEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, syncTeam)
  }, [])

  const loadCatalog = useCallback(async () => {
    try {
      if (typeof getGitDriver !== 'function') return
      const driver = getGitDriver()
      if (typeof driver?.getProjects !== 'function') return
      const catalog = await driver.getProjects()
      if (Array.isArray(catalog?.projects)) {
        setProjects(catalog.projects)
      }
    } catch {
      // Ignore catalog load errors in offline/guest views
    }
  }, [])

  useEffect(() => {
    void loadCatalog()
    if (typeof window === 'undefined') return
    const onProjectsUpdated = () => {
      void loadCatalog()
    }
    window.addEventListener('yggit:projects_updated', onProjectsUpdated)
    return () => {
      window.removeEventListener('yggit:projects_updated', onProjectsUpdated)
    }
  }, [loadCatalog])

  const setFilter = useCallback((next: WorkdeskTaskFilterState) => {
    const saved = writeWorkdeskTaskFilter(next)
    setFilterState(saved)
  }, [])

  const patchFilter = useCallback((patch: Partial<WorkdeskTaskFilterState>) => {
    const current = readWorkdeskTaskFilter()
    const saved = writeWorkdeskTaskFilter({ ...current, ...patch })
    setFilterState(saved)
  }, [])

  const resetFilter = useCallback(() => {
    const cleared = resetWorkdeskTaskFilter()
    setFilterState(cleared)
  }, [])

  const selfIdentityHints = useMemo(() => (teamStatus?.user ? [{ username: teamStatus.user.username, name: teamStatus.user.displayName }] : []), [teamStatus])

  const effectiveFilter = useMemo<WorkdeskTaskFilterState>(
    () => (scopedRepos && scopedRepos.length > 0 ? { ...filter, groups: [], repos: [], repoQuery: '' } : filter),
    [filter, scopedRepos]
  )

  const evaluation = useMemo(
    () =>
      evaluateWorkdeskBoardFilter({
        cards,
        itemsMap,
        projects,
        filter: effectiveFilter,
        scopedRepos,
        selfIdentityHints,
      }),
    [cards, effectiveFilter, itemsMap, projects, scopedRepos, selfIdentityHints]
  )

  return {
    filter,
    setFilter,
    patchFilter,
    resetFilter,
    evaluation,
  }
}
