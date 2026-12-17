'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import React from 'react'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { WORKDESK_PROGRAM_TASKS } from '@/lib/workdesk/program-tasks'

import { AgentSettingsShell } from './AgentSettingsShell'
import { SettingsColumns } from './SettingsColumns'
import { SettingsSectionCard } from './SettingsSectionCard'
import { SettingsSectionSkeleton } from './SettingsSectionSkeleton'
import type { SettingsSectionKey } from './SettingsSideNav'

const loading = () => <SettingsSectionSkeleton />

const AboutSettingsSection = dynamic(() => import('./AboutSettingsSection').then((m) => m.AboutSettingsSection), { loading })
const AgentMenuActionEditor = dynamic(() => import('./AgentMenuActionEditor').then((m) => m.AgentMenuActionEditor), { loading })
const ContextMenuPreviewToolbar = dynamic(() => import('./ContextMenuPreviewToolbar').then((m) => m.ContextMenuPreviewToolbar))
const GeneralSettingsSection = dynamic(() => import('./GeneralSettingsSection').then((m) => m.GeneralSettingsSection), { loading })
const McpServerEditor = dynamic(() => import('./McpServerEditor').then((m) => m.McpServerEditor), { loading })
const McpSettingsSection = dynamic(() => import('./McpSettingsSection').then((m) => m.McpSettingsSection), { loading })
const MenuSettingsSection = dynamic(() => import('./MenuSettingsSection').then((m) => m.MenuSettingsSection), { loading })
const ModelChannelSection = dynamic(() => import('./ModelChannelSection').then((m) => m.ModelChannelSection), { loading })
const PermissionsSettingsSection = dynamic(() => import('./PermissionsSettingsSection').then((m) => m.PermissionsSettingsSection), { loading })
const PlatformAuthSettingsSection = dynamic(() => import('./auth/PlatformAuthSettingsSection').then((m) => m.PlatformAuthSettingsSection), { loading })
const PrivacyRedactSection = dynamic(() => import('./PrivacyRedactSection').then((m) => m.PrivacyRedactSection), { loading })
const SkillEditor = dynamic(() => import('./SkillEditor').then((m) => m.SkillEditor), { loading })
const SkillsSettingsSection = dynamic(() => import('./SkillsSettingsSection').then((m) => m.SkillsSettingsSection), { loading })
const StorageSettingsSection = dynamic(() => import('./StorageSettingsSection').then((m) => m.StorageSettingsSection), { loading })
const SystemPromptDetailEditor = dynamic(() => import('./SystemPromptDetailEditor').then((m) => m.SystemPromptDetailEditor), { loading })
const SystemPromptsSettingsSection = dynamic(() => import('./SystemPromptsSettingsSection').then((m) => m.SystemPromptsSettingsSection), { loading })
const UsersSettingsSection = dynamic(() => import('./UsersSettingsSection').then((m) => m.UsersSettingsSection), { loading })
const TeamConnectionSettingsCard = dynamic(() => import('@/components/team/TeamConnectionSettingsCard').then((m) => m.TeamConnectionSettingsCard), { loading })
const WorkdeskProgramTaskDetailEditor = dynamic(() => import('./WorkdeskProgramTaskDetailEditor').then((m) => m.WorkdeskProgramTaskDetailEditor), { loading })
const WorkdeskRuleDetailEditor = dynamic(() => import('./WorkdeskRuleDetailEditor').then((m) => m.WorkdeskRuleDetailEditor), { loading })
const WorkdeskSettingsSection = dynamic(() => import('./WorkdeskSettingsSection').then((m) => m.WorkdeskSettingsSection), { loading })

const AdminGovernancePanel = dynamic(() => import('@/components/admin/AdminGovernancePanel').then((m) => m.AdminGovernancePanel), { loading })
const AdminGroupEditor = dynamic(() => import('@/components/admin/AdminGroupEditor').then((m) => m.AdminGroupEditor), { loading })
const AdminGroupMembersEditor = dynamic(() => import('@/components/admin/AdminGroupMembersEditor').then((m) => m.AdminGroupMembersEditor), { loading })
const AdminGroupsPanel = dynamic(() => import('@/components/admin/AdminGroupsPanel').then((m) => m.AdminGroupsPanel), { loading })
const AdminModelChannelEditor = dynamic(() => import('@/components/admin/AdminModelChannelEditor').then((m) => m.AdminModelChannelEditor), { loading })
const AdminModelsPanel = dynamic(() => import('@/components/admin/AdminModelsPanel').then((m) => m.AdminModelsPanel), { loading })
const AdminOAuthProviderEditor = dynamic(() => import('@/components/admin/AdminOAuthProviderEditor').then((m) => m.AdminOAuthProviderEditor), { loading })
const AdminOAuthProvidersPanel = dynamic(() => import('@/components/admin/AdminOAuthProvidersPanel').then((m) => m.AdminOAuthProvidersPanel), { loading })
const AdminSkillEditor = dynamic(() => import('@/components/admin/AdminSkillEditor').then((m) => m.AdminSkillEditor), { loading })
const AdminSkillsPanel = dynamic(() => import('@/components/admin/AdminSkillsPanel').then((m) => m.AdminSkillsPanel), { loading })
const AdminTeamUserEditor = dynamic(() => import('@/components/admin/AdminTeamUserEditor').then((m) => m.AdminTeamUserEditor), { loading })
const AdminTeamUsersPanel = dynamic(() => import('@/components/admin/AdminTeamUsersPanel').then((m) => m.AdminTeamUsersPanel), { loading })

interface AgentSettingsPageContentProps {
  itemId?: string
  subView?: 'members'
  menuActionId?: string
  skillId?: string
  workdeskSkillId?: string
  mcpServerId?: string
  promptId?: string
  section?: SettingsSectionKey
}

export function AgentSettingsPageContent({
  section = 'models',
  itemId,
  subView,
  menuActionId,
  skillId,
  workdeskSkillId,
  mcpServerId,
  promptId,
}: AgentSettingsPageContentProps = {}) {
  const t = useT()
  const router = useRouter()
  const { isLocal } = useGitDriver()
  const modeHref = useModeHref()
  const { session } = useAuthSession()
  const { status: teamStatus, loading: teamLoading, isTeamAdmin, isModelLocked, isRuleLocked } = useTeamClientBinding()

  const canViewWebAuthAdmin = !isLocal && Boolean(session.authEnabled) && canAccessAdminUsersSettings(session)
  const canViewUsersAdmin = isTeamAdmin || canViewWebAuthAdmin

  const renderNotTeamAdminCard = (title: string) => (
    <SettingsSectionCard title={title} description={t('gitAgent.teamAdminNotBoundHint') || ''}>
      <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
        <span>{t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')}</span>
      </Button>
    </SettingsSectionCard>
  )

  const renderManagedLockedCard = (title: string) => (
    <SettingsSectionCard title={title} description={t('gitAgent.teamManagedReadonlyBanner') || ''}>
      <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
        <span>{t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')}</span>
      </Button>
    </SettingsSectionCard>
  )

  const renderUsersSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (!canViewUsersAdmin) {
      if (isLocal && !teamStatus.connected) {
        return renderNotTeamAdminCard(t('gitAgent.teamAdminNavUsers') || t('gitAgent.tabUsers'))
      }
      return (
        <SettingsSectionCard title={t('gitAgent.adminOnlyTitle') || t('gitAgent.tabUsers')} description={t('gitAgent.adminOnlyDesc')}>
          <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/general'))}>
            <span>{t('gitAgent.tabGeneral')}</span>
          </Button>
        </SettingsSectionCard>
      )
    }
    if (itemId) {
      return <AdminTeamUserEditor userId={itemId} isTeamMode={isTeamAdmin} currentUserId={isTeamAdmin ? teamStatus.user?.id : session.user?.id} />
    }
    return isTeamAdmin ? <AdminTeamUsersPanel currentUserId={teamStatus.user?.id} /> : <UsersSettingsSection />
  }

  const renderTeamOnlySection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (section === 'groups') {
      if (!isTeamAdmin) return renderNotTeamAdminCard(t('gitAgent.teamAdminNavGroups') || 'Group Management')
      if (itemId && subView === 'members') return <AdminGroupMembersEditor groupId={itemId} />
      return itemId ? <AdminGroupEditor groupId={itemId} /> : <AdminGroupsPanel />
    }
    if (section === 'oauth') {
      if (!isTeamAdmin) return renderNotTeamAdminCard(t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth')
      return itemId ? <AdminOAuthProviderEditor providerId={itemId} /> : <AdminOAuthProvidersPanel />
    }
    if (section === 'governance') {
      if (!isTeamAdmin) return renderNotTeamAdminCard(t('gitAgent.teamAdminNavGovernance') || 'Governance & MR Rules')
      return <AdminGovernancePanel />
    }
    return null
  }

  const renderSkillsSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (isTeamAdmin) {
      return skillId ? <AdminSkillEditor skillId={skillId} /> : <AdminSkillsPanel />
    }
    if (isRuleLocked) {
      return renderManagedLockedCard(t('gitAgent.tabSkills') || 'Agent Skills')
    }
    return skillId ? <SkillEditor skillId={skillId} /> : <SkillsSettingsSection />
  }

  const renderModelsSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (isTeamAdmin) {
      return <div className="max-w-4xl">{itemId ? <AdminModelChannelEditor modelId={itemId} /> : <AdminModelsPanel />}</div>
    }
    if (isModelLocked) {
      return <div className="max-w-4xl">{renderManagedLockedCard(t('gitAgent.tabModels'))}</div>
    }
    return <ModelChannelSection />
  }

  return (
    <AgentSettingsShell
      section={section}
      itemId={itemId}
      subView={subView}
      menuActionId={menuActionId}
      skillId={skillId}
      workdeskSkillId={workdeskSkillId}
      mcpServerId={mcpServerId}
      promptId={promptId}
    >
      {section === 'team' && (
        <div className="max-w-4xl">
          <TeamConnectionSettingsCard />
        </div>
      )}
      {section === 'users' && <div className="max-w-4xl">{renderUsersSection()}</div>}
      {(section === 'groups' || section === 'oauth' || section === 'governance') && <div className="max-w-4xl">{renderTeamOnlySection()}</div>}
      {section === 'models' && renderModelsSection()}
      {section === 'prompts' && (promptId ? <SystemPromptDetailEditor promptId={promptId} /> : <SystemPromptsSettingsSection />)}
      {section === 'skills' && <div className="max-w-4xl">{renderSkillsSection()}</div>}
      {section === 'workdesk' && (
        <div className="max-w-4xl">
          {workdeskSkillId ? (
            WORKDESK_PROGRAM_TASKS.some((task) => task.id === workdeskSkillId) ? (
              <WorkdeskProgramTaskDetailEditor taskId={workdeskSkillId} />
            ) : (
              <WorkdeskRuleDetailEditor targetId={workdeskSkillId} />
            )
          ) : (
            <WorkdeskSettingsSection />
          )}
        </div>
      )}
      {section === 'mcp' && <div className="max-w-4xl">{mcpServerId ? <McpServerEditor serverId={mcpServerId} /> : <McpSettingsSection />}</div>}
      {section === 'privacy' && <PrivacyRedactSection />}
      {section === 'permissions' && (
        <div className="max-w-4xl">
          <PermissionsSettingsSection />
        </div>
      )}
      {section === 'auth' && (
        <div className="max-w-4xl">
          <PlatformAuthSettingsSection />
        </div>
      )}
      {section === 'storage' && (
        <div className="max-w-4xl">
          <StorageSettingsSection />
        </div>
      )}
      {section === 'general' && (
        <div className="max-w-4xl">
          <GeneralSettingsSection />
        </div>
      )}
      {section === 'about' && (
        <div className="max-w-4xl">
          <AboutSettingsSection />
        </div>
      )}
      {section === 'menus' &&
        (menuActionId ? (
          <div className="max-w-4xl">
            <AgentMenuActionEditor key={menuActionId} actionId={menuActionId} />
          </div>
        ) : (
          <SettingsColumns className="max-w-[1400px] @min-[960px]/settings:grid-cols-[minmax(0,1fr)_360px]" tools={<ContextMenuPreviewToolbar />}>
            <MenuSettingsSection />
          </SettingsColumns>
        ))}
    </AgentSettingsShell>
  )
}
