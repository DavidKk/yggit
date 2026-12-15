'use client'

import { useCallback, useEffect, useState } from 'react'

import {
  applyRecommendedAutomationPreset,
  applyWorkdeskAutomationPreset,
  detectActiveWorkdeskAutomationPreset,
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
  type WorkdeskAutomationPresetId,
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

  const applyPreset = useCallback((presetId: WorkdeskAutomationPresetId, watchTaskIds: readonly string[] = []) => {
    const res = applyWorkdeskAutomationPreset(presetId, watchTaskIds)
    setPolicies(res.policies)
    setWatchMap(res.watchPolicies)
    return res
  }, [])

  const resetAllManual = useCallback(() => {
    resetAllWorkdeskAutomationToManual()
    setPolicies({})
    setWatchMap({})
  }, [])

  const detectActivePreset = useCallback((watchTaskIds: readonly string[] = []) => detectActiveWorkdeskAutomationPreset(policies, watchMap, watchTaskIds), [policies, watchMap])

  const autoEnabledCount = Object.keys(policies).length + Object.keys(watchMap).length

  return {
    policies,
    watchMap,
    getLevel,
    setLevel,
    isSupported: isTaskAutomationSupported,
    getAllowedLevels: getAllowedAutomationLevels,
    isWatchEnabled,
    setWatchEnabled,
    applyRecommendedPreset,
    applyPreset,
    resetAllManual,
    detectActivePreset,
    autoEnabledCount,
  }
}
