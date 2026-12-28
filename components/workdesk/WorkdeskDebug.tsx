'use client'

import { useMemo } from 'react'

import { type DebugRegistration, useDebugMenuRegistration } from '@/components/debug/registry'
import { useT } from '@/components/i18n/LocaleProvider'
import {
  setWorkdeskDebugPreviewEmptyTasks,
  setWorkdeskDebugPreviewOnboarding,
  useWorkdeskDebugPreviewEmptyTasks,
  useWorkdeskDebugPreviewOnboarding,
} from '@/components/workdesk/workdesk-ui-debug'

/** Dev-only: registers Workdesk empty/onboarding preview toggles scoped to `/workdesk`. */
export function WorkdeskDebug() {
  const t = useT()
  const previewOnboarding = useWorkdeskDebugPreviewOnboarding()
  const previewEmptyTasks = useWorkdeskDebugPreviewEmptyTasks()

  const registration = useMemo<DebugRegistration>(
    () => ({
      id: 'workdesk:guide',
      order: 30,
      module: 'Workdesk',
      scope: ['/workdesk'],
      title: t('debug.workdeskGuideTitle') || 'Workdesk Guide Debug',
      actions: [
        {
          id: 'workdesk-onboarding-empty',
          label: t('debug.workdeskGuideEmptyPreview') || 'Preview New User Onboarding',
          active: previewOnboarding,
          closeOnRun: true,
          run: () => setWorkdeskDebugPreviewOnboarding(!previewOnboarding),
        },
        {
          id: 'workdesk-empty-tasks',
          label: t('debug.workdeskGuideEmptyTasksPreview') || 'Preview No Tasks State',
          active: previewEmptyTasks,
          closeOnRun: true,
          run: () => setWorkdeskDebugPreviewEmptyTasks(!previewEmptyTasks),
        },
      ],
    }),
    [previewEmptyTasks, previewOnboarding, t]
  )

  useDebugMenuRegistration(registration)
  return null
}
