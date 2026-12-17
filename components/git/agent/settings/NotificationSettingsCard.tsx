'use client'

import React, { useEffect, useState } from 'react'
import { LuBell, LuBellRing, LuCheckCheck, LuExternalLink, LuInfo, LuShieldAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, FormField, FormSection, SwitchToggle } from '@/components/sk'
import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { getDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import {
  detectNotificationEnvironment,
  dispatchSystemNotification,
  getBrowserNotificationPermission,
  markAllSystemNotificationsRead,
  type NotificationEnvironmentCapability,
  querySystemNotificationPermission,
  requestSystemNotificationOptIn,
  subscribeNotificationPermissionChanges,
  updateSystemNotificationPrefs,
  useSystemNotifications,
} from '@/lib/notifications/system-notifications'

import { SettingsSectionCard } from './SettingsSectionCard'

export function NotificationSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const { prefs, unreadCount } = useSystemNotifications()
  const [envCap, setEnvCap] = useState<NotificationEnvironmentCapability>('web_supported')
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default')
  const [requesting, setRequesting] = useState(false)

  useEffect(() => {
    const detected = detectNotificationEnvironment()
    setEnvCap(detected)
    setPermission(getBrowserNotificationPermission())
    void querySystemNotificationPermission().then((perm) => setPermission(perm))

    return subscribeNotificationPermissionChanges((nextPerm) => {
      setPermission(nextPerm)
      if (nextPerm === 'denied' && detected !== 'desktop_native') {
        updateSystemNotificationPrefs({ enabled: false })
      }
    })
  }, [])

  const desktopShell = envCap === 'desktop_native'
  const bannerSupported = envCap === 'desktop_native' || envCap === 'web_supported'

  const handleToggleMaster = async (nextChecked: boolean) => {
    if (!nextChecked) {
      updateSystemNotificationPrefs({ enabled: false, paused: false })
      return
    }
    if (!bannerSupported) return

    setRequesting(true)
    try {
      const result = await requestSystemNotificationOptIn()
      setPermission(result.permission)
      if (!result.granted) {
        updateSystemNotificationPrefs({ enabled: false })
        notify.error(t('gitAgent.generalNotificationsPermissionDeniedToast'))
        return
      }
      updateSystemNotificationPrefs({
        enabled: true,
        paused: false,
      })
      notify.success(t('gitAgent.generalNotificationsEnabledToast'))
    } finally {
      setRequesting(false)
    }
  }

  const handleToggleTray = (nextChecked: boolean) => {
    updateSystemNotificationPrefs({
      trayEnabled: nextChecked,
      ...(nextChecked ? { paused: false } : {}),
    })
  }

  const handleOpenOsNotificationSettings = async () => {
    const bridge = getYggitDesktopBridge()
    await bridge?.openPrivacySettings?.('notifications')
  }

  const handleSendTest = async () => {
    if (!bannerSupported) return
    if (permission !== 'granted') {
      const res = await requestSystemNotificationOptIn()
      setPermission(res.permission)
      if (!res.granted) {
        notify.error(t('gitAgent.generalNotificationsPermissionDeniedToast'))
        return
      }
    }
    dispatchSystemNotification({
      key: `test:${Date.now()}`,
      category: 'agent',
      title: t('gitAgent.generalNotificationsTestTitle'),
      body: t('gitAgent.generalNotificationsTestBody'),
      href: withDriverModePath('/workdesk', getDriverMode()),
      force: true,
    })
  }

  const anyActive = (bannerSupported && prefs.enabled) || (desktopShell && prefs.trayEnabled)
  const statusBadge =
    envCap === 'web_insecure_context'
      ? { tone: 'warn' as const, label: t('gitAgent.generalNotificationsStatusInsecure') }
      : envCap === 'web_unsupported'
        ? { tone: 'neutral' as const, label: t('gitAgent.generalNotificationsStatusUnsupported') }
        : permission === 'denied' && (!desktopShell || prefs.enabled || !prefs.trayEnabled)
          ? { tone: 'fail' as const, label: t('gitAgent.generalNotificationsStatusDenied') }
          : !anyActive
            ? { tone: 'neutral' as const, label: t('gitAgent.generalNotificationsStatusOff') }
            : prefs.paused
              ? { tone: 'warn' as const, label: t('gitAgent.generalNotificationsStatusPaused') }
              : { tone: 'ok' as const, label: t('gitAgent.generalNotificationsStatusOn') }

  return (
    <SettingsSectionCard
      title={t('gitAgent.generalNotificationsTitle')}
      description={t('gitAgent.generalNotificationsDesc')}
      titleAction={<Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>}
    >
      <FormSection divided>
        {envCap === 'web_insecure_context' ? (
          <div data-testid="notification-insecure-guide" className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-ink">
            <LuInfo className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden="true" />
            <span>{t('gitAgent.generalNotificationsInsecureGuide')}</span>
          </div>
        ) : null}

        {envCap === 'web_unsupported' ? (
          <div data-testid="notification-unsupported-guide" className="flex items-start gap-2 rounded-lg border border-line bg-panel-2/60 px-3 py-2 text-xs text-ink-soft">
            <LuInfo className="mt-0.5 size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
            <span>{t('gitAgent.generalNotificationsUnsupportedGuide')}</span>
          </div>
        ) : null}

        {bannerSupported && permission === 'denied' ? (
          <div
            data-testid="notification-denied-guide"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-fail/35 bg-fail/10 px-3 py-2 text-xs text-ink"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <LuShieldAlert className="mt-0.5 size-3.5 shrink-0 text-fail" aria-hidden="true" />
              <span>{desktopShell ? t('gitAgent.generalNotificationsDesktopDeniedGuide') : t('gitAgent.generalNotificationsBrowserDeniedGuide')}</span>
            </div>
            {desktopShell ? (
              <Button variant="default" size="xs" onClick={() => void handleOpenOsNotificationSettings()} className="shrink-0 gap-1">
                <span>{t('gitAgent.generalNotificationsOpenOsSettingsBtn')}</span>
                <LuExternalLink className="size-3" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}

        {desktopShell ? (
          <FormField
            layout="horizontal"
            controlWidth="wide"
            controlAlign="end"
            label={t('gitAgent.generalNotificationsTrayLabel')}
            description={t('gitAgent.generalNotificationsTrayDesc')}
          >
            <SwitchToggle
              checked={prefs.trayEnabled}
              onCheckedChange={handleToggleTray}
              size="sm"
              data-testid="notification-tray-switch"
              aria-label={t('gitAgent.generalNotificationsTrayLabel')}
            />
          </FormField>
        ) : null}

        <FormField
          layout="horizontal"
          controlWidth="wide"
          controlAlign="end"
          label={t('gitAgent.generalNotificationsMasterLabel')}
          description={desktopShell ? t('gitAgent.generalNotificationsMasterDescApp') : t('gitAgent.generalNotificationsMasterDescWeb')}
        >
          <SwitchToggle
            checked={bannerSupported && prefs.enabled}
            disabled={requesting || !bannerSupported}
            onCheckedChange={(checked) => void handleToggleMaster(checked)}
            size="sm"
            aria-label={t('gitAgent.generalNotificationsMasterLabel')}
          />
        </FormField>

        <FormField
          layout="horizontal"
          controlWidth="wide"
          controlAlign="end"
          label={t('gitAgent.generalNotificationsBackgroundOnlyLabel')}
          description={desktopShell ? t('gitAgent.generalNotificationsBackgroundOnlyDescApp') : t('gitAgent.generalNotificationsBackgroundOnlyDescWeb')}
        >
          <SwitchToggle
            checked={prefs.backgroundOnly}
            disabled={!bannerSupported || !prefs.enabled}
            onCheckedChange={(checked) => updateSystemNotificationPrefs({ backgroundOnly: checked })}
            size="sm"
            aria-label={t('gitAgent.generalNotificationsBackgroundOnlyLabel')}
          />
        </FormField>

        <FormField
          layout="horizontal"
          controlWidth="wide"
          controlAlign="end"
          label={t('gitAgent.generalNotificationsAgentLabel')}
          description={t('gitAgent.generalNotificationsAgentDesc')}
        >
          <SwitchToggle
            checked={prefs.agentUpdates}
            disabled={!anyActive}
            onCheckedChange={(checked) => updateSystemNotificationPrefs({ agentUpdates: checked })}
            size="sm"
            aria-label={t('gitAgent.generalNotificationsAgentLabel')}
          />
        </FormField>

        <FormField
          layout="horizontal"
          controlWidth="wide"
          controlAlign="end"
          label={t('gitAgent.generalNotificationsWorkdeskLabel')}
          description={t('gitAgent.generalNotificationsWorkdeskDesc')}
        >
          <SwitchToggle
            checked={prefs.workdeskUpdates}
            disabled={!anyActive}
            onCheckedChange={(checked) => updateSystemNotificationPrefs({ workdeskUpdates: checked })}
            size="sm"
            aria-label={t('gitAgent.generalNotificationsWorkdeskLabel')}
          />
        </FormField>

        {anyActive ? (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {unreadCount > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => markAllSystemNotificationsRead()} className="gap-1.5">
                <LuCheckCheck className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.generalNotificationsClearUnreadBtn', { count: unreadCount })}</span>
              </Button>
            ) : null}
            {bannerSupported ? (
              <Button variant="default" size="sm" onClick={() => void handleSendTest()} className="gap-1.5" data-testid="notification-send-test-btn">
                {prefs.paused ? <LuBell className="size-3.5" aria-hidden="true" /> : <LuBellRing className="size-3.5" aria-hidden="true" />}
                <span>{t('gitAgent.generalNotificationsTestBtn')}</span>
              </Button>
            ) : null}
          </div>
        ) : null}
      </FormSection>
    </SettingsSectionCard>
  )
}
