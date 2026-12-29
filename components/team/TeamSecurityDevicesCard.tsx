'use client'

import React from 'react'
import { LuLaptop, LuLogOut } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Tooltip } from '@/components/sk'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamDeviceSessionSummary } from '@/lib/team/types'

interface Props {
  devices: TeamDeviceSessionSummary[]
  onRefresh: () => Promise<void>
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function TeamSecurityDevicesCard({ devices, onRefresh }: Props) {
  const t = useT()
  const notify = useNotification()
  const confirm = useConfirm()

  const handleRevokeDevice = (dev: TeamDeviceSessionSummary) => {
    void confirm({
      title: t('gitAgent.teamDeviceRevokeConfirmTitle') || 'Sign out this device?',
      description: t('gitAgent.teamDeviceRevokeConfirmDesc') || 'The client running on that device will lose access immediately and must sign in again.',
      confirmLabel: t('gitAgent.teamLogoutProfileTooltip') || 'Sign out',
      confirmVariant: 'fail',
      onConfirm: async () => {
        const res = await fetchTeamProxy(`/api/team/proxy/team/security/devices?id=${encodeURIComponent(dev.id)}`, { method: 'DELETE' })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null
          notify.error(body?.error || `HTTP ${res.status}`)
          return
        }
        notify.success(t('gitAgent.teamDeviceRevokedToast') || 'Device signed out')
        await onRefresh()
      },
    })
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamDevicesTitle') || 'Logged-in Devices'}
      description={t('gitAgent.teamDevicesDesc') || 'Active Yggit Client sessions currently signed into your Team account.'}
    >
      {devices.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-paper-2 px-3.5 py-3 text-xs text-ink-soft">
          {t('gitAgent.teamDevicesEmptyHint') || 'No active client device sessions found.'}
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {devices.map((dev) => (
            <div key={dev.id} className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft">
                  <LuLaptop className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-semibold text-ink">{dev.name}</span>
                    {dev.isCurrent ? (
                      <Badge tone="ok" size="mini">
                        {t('gitAgent.teamDeviceCurrentBadge') || 'Current Device'}
                      </Badge>
                    ) : null}
                    <span className="font-mono text-[11px] text-ink-soft">{dev.tokenPrefix}…</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-soft">
                    {(t('gitAgent.teamDeviceActivityLabel') || 'Signed in {created} · Active {lastUsed}')
                      .replace('{created}', formatDate(dev.createdAt))
                      .replace('{lastUsed}', formatDate(dev.lastUsedAt || dev.createdAt))}
                  </div>
                </div>
              </div>
              {!dev.isCurrent ? (
                <Tooltip content={t('gitAgent.teamLogoutProfileTooltip') || 'Sign out'} placement="top">
                  <Button variant="ghost" size="sm" type="button" className="size-7 px-0 text-ink-soft hover:bg-fail/10 hover:text-fail" onClick={() => handleRevokeDevice(dev)}>
                    <LuLogOut className="size-3.5" aria-hidden="true" />
                  </Button>
                </Tooltip>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </SettingsSectionCard>
  )
}
