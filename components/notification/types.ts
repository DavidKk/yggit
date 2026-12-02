export type NotificationType = 'success' | 'error' | 'warning' | 'info'

/** 与右上角 toast 保持一致 */
export const NOTIFICATION_DURATION_MS = {
  success: 3000,
  error: 3000,
  warning: 3000,
  info: 3000,
} as const

export interface NotificationAction {
  label: string
  onClick: () => void | Promise<void>
}

export interface NotificationItem {
  id: string
  type: NotificationType
  message: string
  duration: number
  createdAt: number
  action?: NotificationAction
}
