'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import React from 'react'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { SettingsSectionSkeleton } from '@/components/git/agent/settings/SettingsSectionSkeleton'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { withDriverModePath } from '@/lib/git/route-mode'
import { shouldUseBrowserEdgeTeamBinding } from '@/lib/team/client-fetch'

import { AdminConsoleShell } from './AdminConsoleShell'
import type { AdminSectionKey } from './AdminSideNav'

const loading = () => <SettingsSectionSkeleton />

const AdminGovernancePanel = dynamic(() => import('./AdminGovernancePanel').then((m) => m.AdminGovernancePanel), { loading })
const AdminGroupEditor = dynamic(() => import('./AdminGroupEditor').then((m) => m.AdminGroupEditor), { loading })
const AdminGroupMembersEditor = dynamic(() => import('./AdminGroupMembersEditor').then((m) => m.AdminGroupMembersEditor), { loading })
const AdminGroupsPanel = dynamic(() => import('./AdminGroupsPanel').then((m) => m.AdminGroupsPanel), { loading })
const AdminModelChannelEditor = dynamic(() => import('./AdminModelChannelEditor').then((m) => m.AdminModelChannelEditor), { loading })
const AdminModelsPanel = dynamic(() => import('./AdminModelsPanel').then((m) => m.AdminModelsPanel), { loading })
const AdminOAuthProviderEditor = dynamic(() => import('./AdminOAuthProviderEditor').then((m) => m.AdminOAuthProviderEditor), { loading })
const AdminOAuthProvidersPanel = dynamic(() => import('./AdminOAuthProvidersPanel').then((m) => m.AdminOAuthProvidersPanel), { loading })
const AdminSkillEditor = dynamic(() => import('./AdminSkillEditor').then((m) => m.AdminSkillEditor), { loading })
const AdminSkillsPanel = dynamic(() => import('./AdminSkillsPanel').then((m) => m.AdminSkillsPanel), { loading })
const AdminTeamUserEditor = dynamic(() => import('./AdminTeamUserEditor').then((m) => m.AdminTeamUserEditor), { loading })
const AdminTeamUsersPanel = dynamic(() => import('./AdminTeamUsersPanel').then((m) => m.AdminTeamUsersPanel), { loading })
const AdminWorkspacesPanel = dynamic(() => import('./AdminWorkspacesPanel').then((m) => m.AdminWorkspacesPanel), { loading })

interface Props {
  section: AdminSectionKey
  itemId?: string
  subView?: string
}

export function AdminConsolePageContent({ section, itemId, subView }: Props) {
  const t = useT()
  const router = useRouter()
  const { status: teamStatus, loading: teamLoading, isTeamAdmin } = useTeamClientBinding()

  const targetSettingsMode = shouldUseBrowserEdgeTeamBinding() ? 'edge' : 'local'

  const renderSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />

    if (!teamStatus.connected) {
      return (
        <SettingsSectionCard title={t('gitAgent.teamAdminConsoleTitle') || 'Team Admin'} description={t('gitAgent.teamAdminNotBoundHint') || ''}>
          <Button variant="accent" size="sm" type="button" onClick={() => router.push(withDriverModePath('/settings/team', targetSettingsMode))}>
            <span>{t('gitAgent.teamManageServersMenu') || 'Manage Team Servers'}</span>
          </Button>
        </SettingsSectionCard>
      )
    }

    if (!isTeamAdmin) {
      return (
        <SettingsSectionCard title={t('gitAgent.adminOnlyTitle') || 'Admin Access Required'} description={t('gitAgent.adminOnlyDesc')}>
          <Button variant="default" size="sm" type="button" onClick={() => router.push(withDriverModePath('/settings/general', targetSettingsMode))}>
            <span>{t('gitAgent.adminSwitchToPersonalBtn') || 'Personal Settings'}</span>
          </Button>
        </SettingsSectionCard>
      )
    }

    if (section === 'users') {
      return itemId ? (
        <AdminTeamUserEditor userId={itemId} isTeamMode currentUserId={teamStatus.user?.id} basePath="/admin/users" />
      ) : (
        <AdminTeamUsersPanel currentUserId={teamStatus.user?.id} />
      )
    }
    if (section === 'groups') {
      if (itemId && subView === 'members') return <AdminGroupMembersEditor groupId={itemId} />
      return itemId ? <AdminGroupEditor groupId={itemId} /> : <AdminGroupsPanel />
    }
    if (section === 'models') {
      return itemId ? <AdminModelChannelEditor modelId={itemId} /> : <AdminModelsPanel />
    }
    if (section === 'oauth') {
      return itemId ? <AdminOAuthProviderEditor providerId={itemId} /> : <AdminOAuthProvidersPanel />
    }
    if (section === 'skills') {
      return itemId ? <AdminSkillEditor skillId={itemId} /> : <AdminSkillsPanel />
    }
    if (section === 'workspaces') {
      return <AdminWorkspacesPanel />
    }
    if (section === 'governance') {
      return <AdminGovernancePanel />
    }
    return null
  }

  return (
    <AdminConsoleShell section={section} itemId={itemId} subView={subView}>
      <div className="max-w-4xl">{renderSection()}</div>
    </AdminConsoleShell>
  )
}
