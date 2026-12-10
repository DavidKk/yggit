'use client'

import { useCallback, useEffect, useState } from 'react'

import { getDisabledProgramTaskIdSet, resetProgramTasksEnabled, setProgramTaskEnabled, subscribeDisabledProgramTaskIds, WORKDESK_PROGRAM_TASKS } from '@/lib/workdesk/program-tasks'

export function useWorkdeskProgramTasks() {
  const [disabledIds, setDisabledIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    setDisabledIds(getDisabledProgramTaskIdSet())
    return subscribeDisabledProgramTaskIds(() => {
      setDisabledIds(getDisabledProgramTaskIdSet())
    })
  }, [])

  const isEnabled = useCallback((taskId: string) => !disabledIds.has(taskId), [disabledIds])

  const setEnabled = useCallback((taskId: string, enabled: boolean) => {
    const next = setProgramTaskEnabled(taskId, enabled)
    setDisabledIds(new Set(next))
  }, [])

  const enableAll = useCallback(() => {
    resetProgramTasksEnabled()
    setDisabledIds(new Set())
  }, [])

  const totalCount = WORKDESK_PROGRAM_TASKS.length
  const disabledCount = disabledIds.size
  const enabledCount = Math.max(0, totalCount - disabledCount)

  return {
    disabledIds,
    isEnabled,
    setEnabled,
    enableAll,
    totalCount,
    enabledCount,
    disabledCount,
  }
}
