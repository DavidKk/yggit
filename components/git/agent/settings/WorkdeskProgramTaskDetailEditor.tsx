'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React from 'react'
import { LuArrowLeft, LuExternalLink, LuLayoutDashboard } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, FormField, SwitchToggle } from '@/components/sk'
import { useWorkdeskProgramTasks } from '@/components/workdesk/useWorkdeskProgramTasks'
import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { WORKDESK_PROGRAM_TASKS } from '@/lib/workdesk/program-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'
import { WorkdeskTaskProjectMarksCard } from './WorkdeskTaskProjectMarksCard'

interface WorkdeskProgramTaskDetailEditorProps {
  taskId: string
}

/**
 * Detail configuration view for a deterministic Workdesk program task (`/settings/workdesk/[programTaskId]`),
 * providing task enablement, automation tier selection, and per-project invalid/ignored recovery switches.
 */
export function WorkdeskProgramTaskDetailEditor({ taskId }: WorkdeskProgramTaskDetailEditorProps) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const { isEnabled, setEnabled } = useWorkdeskProgramTasks()

  const taskMeta = WORKDESK_PROGRAM_TASKS.find((item) => item.id === taskId)
  if (!taskMeta) return null

  const title = t(`workdesk.cards.${taskMeta.i18nKey}.title` as MessageKey) || taskMeta.id
  const summary = t(`workdesk.cards.${taskMeta.i18nKey}.summary` as MessageKey) || ''
  const enabled = isEnabled(taskMeta.id)

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={
          <div className="flex items-center gap-2">
            <LuLayoutDashboard className="size-4 text-accent" aria-hidden="true" />
            <span>{title}</span>
            <Badge tone={enabled ? 'accent' : 'neutral'} size="mini">
              {enabled ? t('workdesk.customTasks.workdeskActiveBadge' as MessageKey) || 'Active' : t('gitAgent.skillDisabled') || 'Disabled'}
            </Badge>
          </div>
        }
        description={summary}
        titleAction={<SwitchToggle checked={enabled} size="sm" onCheckedChange={(next) => setEnabled(taskMeta.id, next)} aria-label={title} />}
      >
        <div className="flex flex-col gap-3">
          {enabled && (
            <FormField
              layout="horizontal"
              align="center"
              controlAlign="end"
              className="rounded-lg border border-line/50 bg-panel-2/30 px-3 py-2"
              label={t('workdesk.automation.detailBarLabel' as MessageKey) || 'Auto-Handle'}
              description={t('workdesk.programTasks.programSectionDesc' as MessageKey)}
            >
              <WorkdeskAutomationLevelSelect taskId={taskMeta.id} />
            </FormField>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3">
            <Button type="button" size="sm" variant="default" data-testid="workdesk-detail-back-to-list-btn" onClick={() => router.replace(modeHref('/settings/workdesk'))}>
              <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
              <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
            </Button>
            <Link href={modeHref(`/workdesk/tasks/${encodeURIComponent(taskMeta.id)}`)}>
              <Button type="button" size="sm" variant="default">
                <LuExternalLink className="size-3.5 mr-1" aria-hidden="true" />
                <span>{t('workdesk.programTasks.openCardBtn' as MessageKey) || 'Open Card'}</span>
              </Button>
            </Link>
          </div>
        </div>
      </SettingsSectionCard>

      <WorkdeskTaskProjectMarksCard taskId={taskMeta.id} />
    </div>
  )
}
