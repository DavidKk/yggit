'use client'

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IoAlertCircleOutline, IoCheckmarkCircleOutline, IoCloseOutline, IoInformationCircleOutline, IoWarningOutline } from 'react-icons/io5'

import { NOTIFICATION_DURATION_MS, type NotificationAction, type NotificationItem, type NotificationType } from '@/components/notification/types'
import { cn } from '@/lib/utils'
import { stripAnsi } from '@/lib/utils/strip-ansi'

interface NotificationContextValue {
  notify: (type: NotificationType, message: string, duration?: number, action?: NotificationAction) => void
}

const NotificationContext = createContext<NotificationContextValue | null>(null)

function createNotificationId(): string {
  return `notification-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

const iconTone: Record<NotificationType, string> = {
  success: 'text-ok',
  warning: 'text-warn',
  error: 'text-fail',
  info: 'text-accent',
}

function NotificationToast({ notification, onClose, onDetailsChange }: { notification: NotificationItem; onClose: () => void; onDetailsChange?: (expanded: boolean) => void }) {
  const [visible, setVisible] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [hovered, setHovered] = useState(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (hovered || showDetails || notification.duration <= 0) return
    const timer = setTimeout(() => {
      onCloseRef.current()
    }, notification.duration)
    return () => clearTimeout(timer)
  }, [hovered, showDetails, notification.duration])

  const cleanMessage = stripAnsi(notification.message).trim()
  const lines = cleanMessage.split(/\r?\n/).filter(Boolean)
  const headline = lines[0] || ''
  const details = lines.slice(1).join('\n')
  const hasDetails = lines.length > 1

  const Icon =
    notification.type === 'success'
      ? IoCheckmarkCircleOutline
      : notification.type === 'warning'
        ? IoWarningOutline
        : notification.type === 'error'
          ? IoAlertCircleOutline
          : IoInformationCircleOutline

  return (
    <div
      className={cn(
        'pointer-events-auto flex flex-col rounded-md border border-line bg-panel p-3',
        'shadow-[0_8px_24px_rgb(0_0_0_/_0.35),inset_0_1px_0_rgb(255_255_255_/_0.04)]',
        'transition-[opacity,transform] duration-200 ease-out',
        visible ? 'translate-x-0 opacity-100' : 'translate-x-2 opacity-0'
      )}
      role={notification.type === 'error' ? 'alert' : 'status'}
      aria-live={notification.type === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex items-start gap-2">
        <Icon className={cn('shrink-0 mt-0.5', iconTone[notification.type])} size={16} aria-hidden />
        <span className="min-w-0 flex-1 text-sm font-medium leading-[1.35] text-ink break-words">{headline}</span>
        <button
          type="button"
          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-ink-soft transition-[background,color] duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] hover:text-ink"
          onClick={onClose}
          aria-label="关闭通知"
        >
          <IoCloseOutline size={14} aria-hidden />
        </button>
      </div>
      {hasDetails && (
        <div className="mt-1.5 pl-6">
          <button
            type="button"
            onClick={() => {
              setShowDetails((prev) => {
                const next = !prev
                onDetailsChange?.(next)
                return next
              })
            }}
            className="text-[11px] text-accent hover:underline cursor-pointer select-none inline-flex items-center gap-1"
          >
            {showDetails ? '收起详情' : `查看详情 (${lines.length - 1} 行)`}
          </button>
          {showDetails && (
            <pre className="mt-1 max-h-36 overflow-y-auto rounded bg-panel-2 p-1.5 text-[11px] font-mono leading-relaxed text-ink-soft whitespace-pre-wrap break-all border border-line/60">
              {details}
            </pre>
          )}
        </div>
      )}
      {notification.action ? (
        <div className="mt-2 flex justify-end pl-6">
          <button
            type="button"
            onClick={() => {
              const run = notification.action?.onClick
              onClose()
              void run?.()
            }}
            className="inline-flex cursor-pointer items-center rounded border border-accent/40 bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent/25"
          >
            {notification.action.label}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function NotificationHost({
  notifications,
  onRemove,
  onDetailsChange,
  portalContainer,
}: {
  notifications: NotificationItem[]
  onRemove: (id: string) => void
  onDetailsChange: (id: string, expanded: boolean) => void
  portalContainer?: Element | null
}) {
  if (notifications.length === 0) return null

  const mount = portalContainer ?? (typeof document !== 'undefined' ? document.body : null)
  if (!mount) return null

  return createPortal(
    <div className="pointer-events-none fixed inset-x-3 top-28 z-toast flex w-auto max-w-none flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-[min(calc(100vw-2rem),20rem)]">
      {notifications.map((notification) => (
        <NotificationToast
          key={notification.id}
          notification={notification}
          onClose={() => onRemove(notification.id)}
          onDetailsChange={(expanded) => onDetailsChange(notification.id, expanded)}
        />
      ))}
    </div>,
    mount
  )
}

export function NotificationProvider({
  children,
  portalContainer,
}: {
  children: ReactNode
  /** 局内 Shadow 等：通知挂到带 token 的容器，避免落到 document.body 无样式 */
  portalContainer?: Element | null
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const expandedIdsRef = useRef<Set<string>>(new Set())

  const removeNotification = useCallback((id: string) => {
    expandedIdsRef.current.delete(id)
    setNotifications((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const handleDetailsChange = useCallback((id: string, expanded: boolean) => {
    if (expanded) expandedIdsRef.current.add(id)
    else expandedIdsRef.current.delete(id)
  }, [])

  const notify = useCallback((type: NotificationType, message: string, duration?: number, action?: NotificationAction) => {
    const resolvedDuration = duration ?? NOTIFICATION_DURATION_MS[type]
    const item: NotificationItem = {
      id: createNotificationId(),
      type,
      message,
      duration: resolvedDuration,
      createdAt: Date.now(),
      action,
    }
    setNotifications((prev) => {
      const next = [...prev, item]
      if (next.length <= 4) return next
      const overflow = next.length - 4
      let dropped = 0
      const kept = next.filter((entry) => {
        if (dropped < overflow && entry.duration > 0 && !expandedIdsRef.current.has(entry.id)) {
          dropped += 1
          return false
        }
        return true
      })
      return kept.length > 6 ? kept.slice(-6) : kept
    })
  }, [])

  const value = useMemo(() => ({ notify }), [notify])

  return (
    <NotificationContext.Provider value={value}>
      {children}
      {typeof document !== 'undefined' ? (
        <NotificationHost notifications={notifications} onRemove={removeNotification} onDetailsChange={handleDetailsChange} portalContainer={portalContainer} />
      ) : null}
    </NotificationContext.Provider>
  )
}

export function useNotificationContext(): NotificationContextValue {
  const context = useContext(NotificationContext)
  if (!context) {
    throw new Error('useNotificationContext must be used within NotificationProvider')
  }
  return context
}

export function useOptionalNotificationContext(): NotificationContextValue | null {
  return useContext(NotificationContext)
}
