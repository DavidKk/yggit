'use client'

import { useCallback, useEffect, useState } from 'react'

import {
  getAllowedAutomationLevels,
  getTaskAutomationLevel,
  getWorkdeskAutomationPolicies,
  isTaskAutomationSupported,
  setTaskAutomationLevel,
  subscribeWorkdeskAutomationPolicies,
  type WorkdeskAutoLevel,
} from '@/lib/workdesk/automation-policy'

/** Hook reading and updating persisted Workdesk task automation levels reactively across views. */
export function useWorkdeskAutomation() {
  const [policies, setPolicies] = useState<Record<string, Exclude<WorkdeskAutoLevel, 'off'>>>({})

  useEffect(() => {
    setPolicies(getWorkdeskAutomationPolicies())
    return subscribeWorkdeskAutomationPolicies(() => {
      setPolicies(getWorkdeskAutomationPolicies())
    })
  }, [])

  const getLevel = useCallback((taskId: string): WorkdeskAutoLevel => policies[taskId] ?? getTaskAutomationLevel(taskId), [policies])

  const setLevel = useCallback((taskId: string, level: WorkdeskAutoLevel) => {
    const next = setTaskAutomationLevel(taskId, level)
    setPolicies(next)
  }, [])

  return {
    policies,
    getLevel,
    setLevel,
    isSupported: isTaskAutomationSupported,
    getAllowedLevels: getAllowedAutomationLevels,
  }
}
