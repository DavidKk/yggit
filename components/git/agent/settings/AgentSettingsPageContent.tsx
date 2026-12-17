'use client'

import dynamic from 'next/dynamic'
import React from 'react'

import { WORKDESK_PROGRAM_TASKS } from '@/lib/workdesk/program-tasks'

import { AgentSettingsShell } from './AgentSettingsShell'
import { SettingsColumns } from './SettingsColumns'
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
const SystemPromptDetailEditor = dynamic(() => import('./SystemPromptDetailEditor').then((m) => m.SystemPromptDetailEditor), { loading })
const SystemPromptsSettingsSection = dynamic(() => import('./SystemPromptsSettingsSection').then((m) => m.SystemPromptsSettingsSection), { loading })
const WorkdeskProgramTaskDetailEditor = dynamic(() => import('./WorkdeskProgramTaskDetailEditor').then((m) => m.WorkdeskProgramTaskDetailEditor), { loading })
const WorkdeskRuleDetailEditor = dynamic(() => import('./WorkdeskRuleDetailEditor').then((m) => m.WorkdeskRuleDetailEditor), { loading })
const WorkdeskSettingsSection = dynamic(() => import('./WorkdeskSettingsSection').then((m) => m.WorkdeskSettingsSection), { loading })

interface AgentSettingsPageContentProps {
  menuActionId?: string
  skillId?: string
  workdeskSkillId?: string
  mcpServerId?: string
  promptId?: string
  section?: SettingsSectionKey
}

export function AgentSettingsPageContent({ section = 'models', menuActionId, skillId, workdeskSkillId, mcpServerId, promptId }: AgentSettingsPageContentProps = {}) {
  return (
    <AgentSettingsShell section={section} menuActionId={menuActionId} skillId={skillId} workdeskSkillId={workdeskSkillId} mcpServerId={mcpServerId} promptId={promptId}>
      {section === 'models' && <ModelChannelSection />}
      {section === 'prompts' && (promptId ? <SystemPromptDetailEditor promptId={promptId} /> : <SystemPromptsSettingsSection />)}
      {section === 'skills' && <div className="max-w-4xl">{skillId ? <SkillEditor skillId={skillId} /> : <SkillsSettingsSection />}</div>}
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
