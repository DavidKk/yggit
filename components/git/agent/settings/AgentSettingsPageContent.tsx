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
import { withDriverModePath } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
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
const TeamAccountSecuritySection = dynamic(() => import('@/components/team/TeamAccountSecuritySection').then((m) => m.TeamAccountSecuritySection), { loading })
const UsersSettingsSection = dynamic(() => import('./UsersSettingsSection').then((m) => m.UsersSettingsSection), { loading })
const TeamConnectionSettingsCard = dynamic(() => import('@/components/team/TeamConnectionSettingsCard').then((m) => m.TeamConnectionSettingsCard), { loading })
const TeamProfileEditor = dynamic(() => import('@/components/team/TeamProfileEditor').then((m) => m.TeamProfileEditor), { loading })
const TeamTokenEditor = dynamic(() => import('@/components/team/TeamTokenEditor').then((m) => m.TeamTokenEditor), { loading })
const TeamWorkspaceCatalogCard = dynamic(() => import('@/components/team/TeamWorkspaceCatalogCard').then((m) => m.TeamWorkspaceCatalogCard))
const TeamTokensPanel = dynamic(() => import('@/components/team/TeamTokensPanel').then((m) => m.TeamTokensPanel), { loading })
const WorkdeskProgramTaskDetailEditor = dynamic(() => import('./WorkdeskProgramTaskDetailEditor').then((m) => m.WorkdeskProgramTaskDetailEditor), { loading })
const WorkdeskRuleDetailEditor = dynamic(() => import('./WorkdeskRuleDetailEditor').then((m) => m.WorkdeskRuleDetailEditor), { loading })
const WorkdeskSettingsSection = dynamic(() => import('./WorkdeskSettingsSection').then((m) => m.WorkdeskSettingsSection), { loading })

const AdminTeamUserEditor = dynamic(() => import('@/components/admin/AdminTeamUserEditor').then((m) => m.AdminTeamUserEditor), { loading })

interface AgentSettingsPageContentProps {
  itemId?: string
  subView?: 'members' | 'tokens'
  detailId?: string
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
  detailId,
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
  const { loading: teamLoading, isTeamAdmin, isPersonalModelControlledByTeam, isPersonalRuleControlledByTeam } = useTeamClientBinding()

  const canViewWebAuthAdmin = !isLocal && Boolean(session.authEnabled) && canAccessAdminUsersSettings(session)

  const renderManagedLockedCard = (title: string, adminTargetPath?: string) => (
    <SettingsSectionCard title={title} description={t('gitAgent.teamManagedReadonlyBanner') || ''}>
      <div className="flex flex-wrap items-center gap-2">
        {isTeamAdmin && adminTargetPath ? (
          <Button variant="accent" size="sm" type="button" onClick={() => router.push(adminTargetPath)}>
            <span>{t('gitAgent.adminOpenConsoleBtn') || 'Open Team Admin Console'}</span>
          </Button>
        ) : null}
        <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
          <span>{t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')}</span>
        </Button>
      </div>
    </SettingsSectionCard>
  )

  const renderUsersSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (isTeamAdmin) {
      return (
        <SettingsSectionCard title={t('gitAgent.teamAdminNavUsers') || 'Member Management'} description={t('gitAgent.teamAdminUsersCardDesc') || ''}>
          <Button variant="accent" size="sm" type="button" onClick={() => router.push('/admin/users')}>
            <span>{t('gitAgent.adminOpenConsoleBtn') || 'Open Team Admin Console'}</span>
          </Button>
        </SettingsSectionCard>
      )
    }
    if (!canViewWebAuthAdmin) {
      return (
        <SettingsSectionCard title={t('gitAgent.adminOnlyTitle') || t('gitAgent.tabUsers')} description={t('gitAgent.adminOnlyDesc')}>
          <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/general'))}>
            <span>{t('gitAgent.tabGeneral')}</span>
          </Button>
        </SettingsSectionCard>
      )
    }
    if (itemId) {
      return <AdminTeamUserEditor userId={itemId} isTeamMode={false} currentUserId={session.user?.id} basePath={modeHref('/settings/users')} />
    }
    return <UsersSettingsSection />
  }

  const renderSkillsSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (isPersonalRuleControlledByTeam) {
      return renderManagedLockedCard(t('gitAgent.tabSkills') || 'Agent Skills', '/admin/skills')
    }
    return skillId ? <SkillEditor skillId={skillId} /> : <SkillsSettingsSection />
  }

  const renderModelsSection = () => {
    if (teamLoading) return <SettingsSectionSkeleton />
    if (isPersonalModelControlledByTeam) {
      return <div className="max-w-4xl">{renderManagedLockedCard(t('gitAgent.tabModels'), '/admin/models')}</div>
    }
    return <ModelChannelSection />
  }

  return (
    <AgentSettingsShell
      section={section}
      itemId={itemId}
      subView={subView}
      detailId={detailId}
      menuActionId={menuActionId}
      skillId={skillId}
      workdeskSkillId={workdeskSkillId}
      mcpServerId={mcpServerId}
      promptId={promptId}
    >
      {section === 'team' && (
        <div className="max-w-4xl">
          {!isLocal ? (
            <SettingsSectionCard title={t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle')} description={t('gitAgent.generalRuntimeLocal') || ''}>
              <Button variant="accent" size="sm" type="button" onClick={() => router.push(withDriverModePath('/settings/team', 'local'))}>
                <span>{t('gitAgent.generalRuntimeLocal') || 'Switch to Local Mode'}</span>
              </Button>
            </SettingsSectionCard>
          ) : itemId === 'new' ? (
            <TeamProfileEditor mode="new" showBackToList />
          ) : itemId && subView === 'tokens' && detailId ? (
            <TeamTokenEditor profileId={itemId} tokenId={detailId} />
          ) : itemId && subView === 'tokens' ? (
            <TeamTokensPanel profileId={itemId} />
          ) : itemId ? (
            <TeamProfileEditor mode="edit" profileId={itemId} showBackToList />
          ) : (
            <div className="flex flex-col gap-3">
              <TeamConnectionSettingsCard />
              <TeamWorkspaceCatalogCard />
            </div>
          )}
        </div>
      )}
      {section === 'users' && <div className="max-w-4xl">{renderUsersSection()}</div>}
      {section === 'models' && renderModelsSection()}
      {section === 'prompts' &&
        (isPersonalRuleControlledByTeam ? (
          <div className="max-w-4xl">{renderManagedLockedCard(t('gitAgent.tabPrompts') || 'System Prompts', '/admin/governance')}</div>
        ) : promptId ? (
          <SystemPromptDetailEditor promptId={promptId} />
        ) : (
          <SystemPromptsSettingsSection />
        ))}
      {section === 'skills' && <div className="max-w-4xl">{renderSkillsSection()}</div>}
      {section === 'workdesk' &&
        (isPersonalRuleControlledByTeam ? (
          <div className="max-w-4xl">{renderManagedLockedCard(t('workdesk.customTasks.navLabel' as MessageKey) || 'Workdesk Tasks', '/admin/governance')}</div>
        ) : (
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
        ))}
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
      {section === 'security' && (
        <div className="max-w-4xl">
          <TeamAccountSecuritySection />
        </div>
      )}
      {section === 'tokens' && (
        <div className="max-w-4xl">
          {!isLocal ? (
            <SettingsSectionCard title={t('gitAgent.teamTokensListTitle') || 'Access Tokens'} description={t('gitAgent.generalRuntimeLocal') || ''}>
              <Button variant="accent" size="sm" type="button" onClick={() => router.push(withDriverModePath('/settings/tokens', 'local'))}>
                <span>{t('gitAgent.generalRuntimeLocal') || 'Switch to Local Mode'}</span>
              </Button>
            </SettingsSectionCard>
          ) : itemId ? (
            <TeamTokenEditor tokenId={itemId} />
          ) : (
            <TeamTokensPanel />
          )}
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
