'use client'

import { useCallback, useEffect, useState } from 'react'

import {
  applyRecommendedAutomationPreset,
  getAllowedAutomationLevels,
  getTaskAutomationLevel,
  getWorkdeskAutomationPolicies,
  getWorkdeskWatchAutomationMap,
  isTaskAutomationSupported,
  isWatchTaskAutomationEnabled,
  resetAllWorkdeskAutomationToManual,
  setTaskAutomationLevel,
  setWatchTaskAutomationEnabled,
  subscribeWorkdeskAutomationPolicies,
  type WorkdeskAutoLevel,
} from '@/lib/workdesk/automation-policy'

/** Hook reading and updating persisted Workdesk rule & watch task automation policies reactively. */
export function useWorkdeskAutomation() {
  const [policies, setPolicies] = useState<Record<string, Exclude<WorkdeskAutoLevel, 'off'>>>({})
  const [watchMap, setWatchMap] = useState<Record<string, true>>({})

  useEffect(() => {
    setPolicies(getWorkdeskAutomationPolicies())
    setWatchMap(getWorkdeskWatchAutomationMap())
    return subscribeWorkdeskAutomationPolicies(() => {
      setPolicies(getWorkdeskAutomationPolicies())
      setWatchMap(getWorkdeskWatchAutomationMap())
    })
  }, [])

  const getLevel = useCallback((taskId: string): WorkdeskAutoLevel => policies[taskId] ?? getTaskAutomationLevel(taskId), [policies])

  const setLevel = useCallback((taskId: string, level: WorkdeskAutoLevel) => {
    const next = setTaskAutomationLevel(taskId, level)
    setPolicies(next)
  }, [])

  const isWatchEnabled = useCallback((taskId: string): boolean => watchMap[taskId] === true || isWatchTaskAutomationEnabled(taskId), [watchMap])

  const setWatchEnabled = useCallback((taskId: string, enabled: boolean) => {
    const next = setWatchTaskAutomationEnabled(taskId, enabled)
    setWatchMap(next)
  }, [])

  const applyRecommendedPreset = useCallback(() => {
    const next = applyRecommendedAutomationPreset()
    setPolicies(next)
    return next
  }, [])

  const resetAllManual = useCallback(() => {
    resetAllWorkdeskAutomationToManual()
    setPolicies({})
    setWatchMap({})
  }, [])

  const autoEnabledCount = Object.keys(policies).length + Object.keys(watchMap).length

  return {
    policies,
    getLevel,
    setLevel,
    isSupported: isTaskAutomationSupported,
    getAllowedLevels: getAllowedAutomationLevels,
    isWatchEnabled,
    setWatchEnabled,
    applyRecommendedPreset,
    resetAllManual,
    autoEnabledCount,
  }
}
