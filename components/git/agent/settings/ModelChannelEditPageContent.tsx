'use client'

import { useRouter } from 'next/navigation'
import React from 'react'
import { LuArrowLeft } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { useAgent } from '@/lib/agent/agent-context'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

import { AgentSettingsShell } from './AgentSettingsShell'
import { ModelChannelEditor } from './ModelChannelEditor'
import { SettingsSectionCard } from './SettingsSectionCard'
import { SettingsSectionSkeleton } from './SettingsSectionSkeleton'

interface Props {
  profileId?: string
  isNew?: boolean
}

export function ModelChannelEditPageContent({ profileId, isNew = false }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const { profiles } = useAgent()
  const { loading: teamLoading, isTeamAdmin, isPersonalModelControlledByTeam } = useTeamClientBinding()

  if (teamLoading) {
    return (
      <AgentSettingsShell section="models" itemId={isNew ? 'new' : profileId}>
        <div className="max-w-4xl">
          <SettingsSectionSkeleton />
        </div>
      </AgentSettingsShell>
    )
  }

  if (isPersonalModelControlledByTeam) {
    return (
      <AgentSettingsShell section="models" itemId={isNew ? 'new' : profileId || 'new'}>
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
      </AgentSettingsShell>
    )
  }

  const profile = profileId ? profiles.find((p) => p.id === profileId) : undefined
  const handleBackToList = () => {
    router.replace(modeHref('/settings/models'))
  }

  return (
    <AgentSettingsShell section="models" itemId={isNew ? 'new' : profileId || 'new'}>
      <div className="grid w-full gap-3">
        {profileId && !profile && !isNew ? (
          <div className="space-y-3 rounded-xl border border-line bg-panel p-6 text-center">
            <p className="text-xs text-ink-soft">{t('gitAgent.modelNotFoundDesc') || 'Model configuration not found. It may have been removed or not loaded yet.'}</p>
            <button type="button" onClick={handleBackToList} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-accent hover:underline">
              <LuArrowLeft className="size-3.5" />
              {t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}
            </button>
          </div>
        ) : (
          <ModelChannelEditor showTools profile={profile} isNew={isNew} onBack={handleBackToList} />
        )}
      </div>
    </AgentSettingsShell>
  )
}
