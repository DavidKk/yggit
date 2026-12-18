'use client'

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

/**
 * Dedicated personal route view for `/settings/models` and `/local/settings/models`.
 * Team gateway model administration lives strictly in `/admin/models`.
 */
export function ModelsSettingsPageView() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const { loading: teamLoading, isTeamAdmin, isPersonalModelControlledByTeam } = useTeamClientBinding()

  return (
    <AgentSettingsShell section="models">
      {teamLoading ? (
        <SettingsSectionSkeleton />
      ) : isPersonalModelControlledByTeam ? (
        <div className="max-w-4xl">
          <SettingsSectionCard title={t('gitAgent.tabModels')} description={t('gitAgent.teamManagedReadonlyBanner') || ''}>
            <div className="flex flex-wrap items-center gap-2">
              {isTeamAdmin ? (
                <Button variant="accent" size="sm" type="button" onClick={() => router.push('/admin/models')}>
                  <span>{t('gitAgent.adminOpenConsoleBtn') || 'Open Team Admin Console'}</span>
                </Button>
              ) : null}
              <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
                <span>{t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')}</span>
              </Button>
            </div>
          </SettingsSectionCard>
        </div>
      ) : (
        <ModelChannelSection />
      )}
    </AgentSettingsShell>
  )
}
