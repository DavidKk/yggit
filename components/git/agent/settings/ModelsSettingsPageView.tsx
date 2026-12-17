'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import React from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'

import { AgentSettingsShell } from './AgentSettingsShell'
import { ModelChannelSection } from './ModelChannelSection'
import { SettingsSectionCard } from './SettingsSectionCard'
import { SettingsSectionSkeleton } from './SettingsSectionSkeleton'

const AdminModelsPanel = dynamic(() => import('@/components/admin/AdminModelsPanel').then((m) => m.AdminModelsPanel), {
  loading: () => <SettingsSectionSkeleton />,
})

/**
 * Dedicated route view for `/settings/models` and `/local/settings/models`.
 * Serves Team gateway models directly when connected as a Team admin, and personal channels otherwise.
 */
export function ModelsSettingsPageView() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const { loading: teamLoading, isTeamAdmin, isModelLocked } = useTeamClientBinding()

  return (
    <AgentSettingsShell section="models">
      {teamLoading ? (
        <SettingsSectionSkeleton />
      ) : isTeamAdmin ? (
        <div className="max-w-4xl">
          <AdminModelsPanel />
        </div>
      ) : isModelLocked ? (
        <div className="max-w-4xl">
          <SettingsSectionCard title={t('gitAgent.tabModels')} description={t('gitAgent.teamManagedReadonlyBanner') || ''}>
            <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
              <span>{t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')}</span>
            </Button>
          </SettingsSectionCard>
        </div>
      ) : (
        <ModelChannelSection />
      )}
    </AgentSettingsShell>
  )
}
