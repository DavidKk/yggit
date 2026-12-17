'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef } from 'react'

import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { fetchGlobalActiveServerRuns, subscribeGlobalActiveServerRuns } from '@/lib/agent/local-server-sync'
import { isDesktopApp } from '@/lib/desktop-bridge'
import { getDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { startBackgroundNotificationTicker } from '@/lib/notifications/background-poll-ticker'
import {
  dispatchSystemNotification,
  markAllSystemNotificationsRead,
  markSystemNotificationRead,
  syncDesktopTrayFromSnapshot,
  updateSystemNotificationPrefs,
  useSystemNotifications,
} from '@/lib/notifications/system-notifications'
import { startDesktopUpdaterScheduler, triggerDesktopUpdateCheck, useDesktopUpdater } from '@/lib/updates/desktop-updater'
import { WORKDESK_AUTO_EXECUTED_EVENT } from '@/lib/workdesk/automation-policy'
import type { WorkdeskAutoExecutionEventDetail } from '@/lib/workdesk/automation-runner'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { PROGRAM_CARD_I18N_MAP } from '@/lib/workdesk/program-tasks'

export function SystemNotificationBridge() {
  const t = useT()
  const locale = useLocaleCode()
  const router = useRouter()
  const pathname = usePathname()
  const agent = useOptionalAgent()
  const notify = useNotification()
  const snapshot = useSystemNotifications()
  const { state: updaterState } = useDesktopUpdater()
  const { prefs } = snapshot

  const navigateTo = useCallback(
    (href: string) => {
      if (!href) return
      const mode = getDriverMode()
      const resolved = href.startsWith('/local/') || href.startsWith('/api/') ? href : withDriverModePath(href, mode)
      router.push(resolved)
    },
    [router]
  )

  // Clear unread markers when the user visits the exact target route
  useEffect(() => {
    if (pathname) {
      markSystemNotificationRead(pathname)
    }
  }, [pathname])

  // Keep Tauri native Menu Bar / System Tray synchronized with opt-in preferences, unread items, and active locale
  useEffect(() => {
    const labels = {
      header: snapshot.unreadCount > 0 ? t('gitAgent.trayHeaderUnread', { count: snapshot.unreadCount }) : t('gitAgent.trayHeaderIdle'),
      emptyHint: t('gitAgent.trayEmptyHint'),
      openApp: t('gitAgent.trayOpenApp'),
      markAllRead: t('gitAgent.trayMarkAllRead'),
      pauseNotifications: t('gitAgent.trayPauseNotifications'),
      resumeNotifications: t('gitAgent.trayResumeNotifications'),
      checkUpdates: t('gitAgent.trayCheckUpdates'),
      quit: t('gitAgent.trayQuitApp'),
    }
    void syncDesktopTrayFromSnapshot(snapshot, labels)
  }, [locale, snapshot, t])

  // Listen to native Tauri tray menu actions and Web Service Worker notification clicks
  useEffect(() => {
    const handleTrayAction = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; id?: string; href?: string }>).detail
      if (!detail?.type) return
      if (detail.type === 'mark_all_read') {
        markAllSystemNotificationsRead()
      } else if (detail.type === 'toggle_pause') {
        updateSystemNotificationPrefs({ paused: !prefs.paused })
      } else if (detail.type === 'check_updates') {
        navigateTo(withDriverModePath('/settings/general', getDriverMode()))
        void triggerDesktopUpdateCheck().then((next) => {
          if (next.phase === 'up_to_date') {
            notify.success(t('gitAgent.appUpdateUpToDateToast', { version: next.currentVersion }))
          } else if (next.phase === 'error' && next.errorMessage) {
            notify.error(next.errorMessage)
          }
        })
      } else if (detail.type === 'navigate') {
        if (detail.id) markSystemNotificationRead(detail.id)
        if (detail.href) navigateTo(detail.href)
      }
    }

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; href?: string; id?: string } | null
      if (data?.type === 'yggit:notification-click') {
        if (data.id) markSystemNotificationRead(data.id)
        if (data.href) {
          markSystemNotificationRead(data.href)
          navigateTo(data.href)
        }
      }
    }

    window.addEventListener('yggit:tray-action', handleTrayAction)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage)
    }
    return () => {
      window.removeEventListener('yggit:tray-action', handleTrayAction)
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage)
      }
    }
  }, [navigateTo, notify, prefs.paused, t])

  // Desktop App: Start background update scheduler and alert on security rejection or verified readiness
  const lastAnnouncedUpdatePhaseRef = useRef<string>('')
  useEffect(() => {
    if (process.env.NODE_ENV === 'test' || !isDesktopApp()) return
    return startDesktopUpdaterScheduler()
  }, [])

  useEffect(() => {
    if (!isDesktopApp()) return
    const key = `${updaterState.phase}:${updaterState.availableVersion || ''}:${updaterState.securityCode || ''}`
    if (lastAnnouncedUpdatePhaseRef.current === key) return
    lastAnnouncedUpdatePhaseRef.current = key

    if (updaterState.phase === 'security_rejected') {
      notify.error(t('gitAgent.appUpdateSecurityRejectedAlert', { code: updaterState.securityCode || 'signature_mismatch' }))
    } else if (updaterState.phase === 'ready' && updaterState.signatureVerified && updaterState.availableVersion) {
      dispatchSystemNotification(
        {
          key: `app-update:ready:${updaterState.availableVersion}`,
          category: 'agent',
          title: t('gitAgent.appUpdateReadyNotifyTitle', { version: updaterState.availableVersion }),
          body: t('gitAgent.appUpdateReadyNotifyBody'),
          href: withDriverModePath('/settings/general', getDriverMode()),
        },
        navigateTo
      )
    }
  }, [navigateTo, notify, t, updaterState.availableVersion, updaterState.phase, updaterState.securityCode, updaterState.signatureVerified])

  // Web Local: Keep a lightweight Worker heartbeat when notifications are opted-in so minimized browser tabs don't miss finished runs
  const trackedActiveRunsRef = useRef<Map<string, string>>(new Map())
  useEffect(() => {
    if (process.env.NODE_ENV === 'test' || isDesktopApp()) return
    if (getDriverMode() !== 'local' || !prefs.enabled || prefs.paused) return

    return startBackgroundNotificationTicker(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()) {
        return
      }
      void fetchGlobalActiveServerRuns().then((runs) => {
        const prev = trackedActiveRunsRef.current
        const currentIds = new Set<string>()
        for (const run of runs) {
          currentIds.add(run.runId)
          prev.set(run.runId, run.title || 'Yggi')
          if (run.status === 'awaiting_approval') {
            dispatchSystemNotification(
              {
                key: `agent:srv-approval:${run.runId}`,
                category: 'agent',
                title: t('gitAgent.notifyAgentApprovalTitle'),
                body: t('gitAgent.notifyAgentApprovalBody', { summary: run.phaseLabel || run.title || 'Yggi' }),
                href: run.taskId ? `/local/workdesk/tasks/${encodeURIComponent(run.taskId)}` : '/local/workdesk',
              },
              navigateTo
            )
          }
        }
        for (const [oldId, oldTitle] of prev.entries()) {
          if (!currentIds.has(oldId)) {
            prev.delete(oldId)
            dispatchSystemNotification(
              {
                key: `agent:srv-done:${oldId}:completed`,
                category: 'agent',
                title: t('gitAgent.notifyAgentCompletedTitle'),
                body: t('gitAgent.notifyAgentCompletedBody', { title: oldTitle }),
                href: '/local/workdesk',
              },
              navigateTo
            )
          }
        }
      })
    }, 6_000)
  }, [navigateTo, prefs.enabled, prefs.paused, t])

  // 1. Track client-side Agent turn completion and pending tool-approval cards
  const wasProcessingRef = useRef(false)
  useEffect(() => {
    if (!agent) return
    const nowProcessing = Boolean(agent.isProcessing)
    const messages = agent.messages || []

    // Detect pending approval card in active conversation
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg.approvalCard?.status === 'pending') {
        const approvalId = msg.approvalCard.approval.id
        const summary = msg.approvalCard.approval.summary || msg.approvalCard.approval.tool
        dispatchSystemNotification(
          {
            key: `agent:approval:${approvalId}`,
            category: 'agent',
            title: t('gitAgent.notifyAgentApprovalTitle'),
            body: t('gitAgent.notifyAgentApprovalBody', { summary }),
            href: pathname || withDriverModePath('/workdesk', getDriverMode()),
          },
          navigateTo
        )
        break
      }
    }

    // Detect transition from processing -> finished
    if (wasProcessingRef.current && !nowProcessing) {
      const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && (m.content?.trim() || m.approvalCard))
      if (lastAssistant && lastAssistant.approvalCard?.status !== 'pending') {
        const preview = (lastAssistant.content || '')
          .replace(/[#*`>\n]+/g, ' ')
          .trim()
          .slice(0, 72)
        dispatchSystemNotification(
          {
            key: `agent:turn:${lastAssistant.id}`,
            category: 'agent',
            title: t('gitAgent.notifyAgentCompletedTitle'),
            body: preview || t('gitAgent.notifyAgentCompletedBody', { title: 'Yggi' }),
            href: pathname || withDriverModePath('/workdesk', getDriverMode()),
          },
          navigateTo
        )
      }
    }
    wasProcessingRef.current = nowProcessing
  }, [agent, agent?.isProcessing, agent?.messages, navigateTo, pathname, t])

  // 2. Track server-side background Agent & Workdesk Watch runs + automated batch completions
  useEffect(() => {
    if (process.env.NODE_ENV === 'test') return
    const mode = getDriverMode()

    const unsubServer =
      mode === 'local'
        ? subscribeGlobalActiveServerRuns(
            (runs) => {
              for (const run of runs) {
                if (run.status === 'awaiting_approval') {
                  dispatchSystemNotification(
                    {
                      key: `agent:srv-approval:${run.runId}`,
                      category: 'agent',
                      title: t('gitAgent.notifyAgentApprovalTitle'),
                      body: t('gitAgent.notifyAgentApprovalBody', {
                        summary: run.phaseLabel || run.title || 'Yggi',
                      }),
                      href: run.taskId ? `/local/workdesk/tasks/${encodeURIComponent(run.taskId)}` : '/local/workdesk',
                    },
                    navigateTo
                  )
                }
              }
            },
            (finished) => {
              if (finished.status === 'cancelled') return
              const isFailed = finished.status === 'failed'
              dispatchSystemNotification(
                {
                  key: `agent:srv-done:${finished.runId}:${finished.status}`,
                  category: 'agent',
                  title: isFailed ? t('gitAgent.notifyAgentFailedTitle') : t('gitAgent.notifyAgentCompletedTitle'),
                  body: t('gitAgent.notifyAgentCompletedBody', { title: finished.title || 'Yggi' }),
                  href: finished.targetHref || '/local/workdesk',
                },
                navigateTo
              )
            }
          )
        : () => {}

    const handleAutoExecuted = (event: Event) => {
      const detail = (event as CustomEvent<WorkdeskAutoExecutionEventDetail>).detail
      if (!detail?.report) return
      const i18nKey = PROGRAM_CARD_I18N_MAP[detail.taskId]
      const taskTitle = (i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : '') || detail.taskId
      const okCount = (detail.report.succeededCount || 0) + (detail.report.alreadyUpToDateCount || 0)
      dispatchSystemNotification(
        {
          key: `workdesk:auto:${detail.taskId}:${detail.executedAt}`,
          category: 'agent',
          title: t('gitAgent.notifyWorkdeskAutoDoneTitle', { title: taskTitle }),
          body: detail.report.summaryText || `${taskTitle} (${okCount})`,
          href: withDriverModePath(`/workdesk/tasks/${encodeURIComponent(detail.taskId)}`, getDriverMode()),
        },
        navigateTo
      )
    }

    window.addEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
    return () => {
      unsubServer()
      window.removeEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
    }
  }, [navigateTo, t])

  // 3. Track Workdesk background scans for newly discovered actionable task recommendations
  const knownCardsBaselineRef = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    const evaluateScan = (cards: Array<{ id: string; title: string; itemIds: string[]; state: string; hidden?: boolean }>, isInitialSeed: boolean) => {
      const actionable = cards.filter((c) => !c.hidden && c.itemIds.length > 0 && c.state !== 'completed' && c.state !== 'archived')
      if (isInitialSeed || knownCardsBaselineRef.current === null) {
        const seed = new Map<string, number>()
        for (const card of actionable) {
          seed.set(card.id, card.itemIds.length)
        }
        knownCardsBaselineRef.current = seed
        return
      }

      const prevMap = knownCardsBaselineRef.current
      const newlySurfaced = actionable.filter((card) => {
        const prevCount = prevMap.get(card.id) ?? 0
        return card.itemIds.length > prevCount
      })

      const nextMap = new Map<string, number>()
      for (const card of actionable) {
        nextMap.set(card.id, card.itemIds.length)
      }
      knownCardsBaselineRef.current = nextMap

      if (newlySurfaced.length === 0) return
      const primary = newlySurfaced[0]
      const i18nKey = PROGRAM_CARD_I18N_MAP[primary.id]
      const localizedTitle = (i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : '') || primary.title || primary.id
      const totalNewItems = newlySurfaced.reduce((sum, c) => sum + c.itemIds.length, 0)
      const targetHref =
        newlySurfaced.length === 1 ? withDriverModePath(`/workdesk/tasks/${encodeURIComponent(primary.id)}`, getDriverMode()) : withDriverModePath('/workdesk', getDriverMode())

      dispatchSystemNotification(
        {
          key: `workdesk:new:${primary.id}:${primary.itemIds.length}:${newlySurfaced.length}`,
          category: 'workdesk',
          title: t('gitAgent.notifyWorkdeskNewTaskTitle'),
          body: t('gitAgent.notifyWorkdeskNewTaskBody', { title: localizedTitle, count: totalNewItems }),
          href: targetHref,
        },
        navigateTo
      )
    }

    const initial = workdeskEngine.getLatestResult()
    if (initial) {
      evaluateScan(initial.cards, true)
    }

    return workdeskEngine.subscribe((result) => {
      evaluateScan(result.cards, false)
    })
  }, [navigateTo, t])

  return null
}
