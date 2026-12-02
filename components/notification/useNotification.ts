'use client'

import { useCallback, useMemo } from 'react'

import { useOptionalNotificationContext } from '@/components/notification/NotificationProvider'
import { NOTIFICATION_DURATION_MS, type NotificationAction } from '@/components/notification/types'

export function useNotification() {
  const ctx = useOptionalNotificationContext()
  const notify = useMemo(() => ctx?.notify ?? (() => {}), [ctx?.notify])

  const success = useCallback(
    (message: string, duration: number = NOTIFICATION_DURATION_MS.success, action?: NotificationAction) => notify('success', message, duration, action),
    [notify]
  )
  const error = useCallback(
    (message: string, duration: number = NOTIFICATION_DURATION_MS.error, action?: NotificationAction) => notify('error', message, duration, action),
    [notify]
  )
  const warning = useCallback(
    (message: string, duration: number = NOTIFICATION_DURATION_MS.warning, action?: NotificationAction) => notify('warning', message, duration, action),
    [notify]
  )
  const info = useCallback((message: string, duration: number = NOTIFICATION_DURATION_MS.info, action?: NotificationAction) => notify('info', message, duration, action), [notify])

  return useMemo(() => ({ success, error, warning, info }), [success, error, warning, info])
}
