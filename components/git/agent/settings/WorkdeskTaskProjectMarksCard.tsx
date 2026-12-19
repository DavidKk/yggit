'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuEyeOff, LuFolderGit2, LuRotateCcw, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle, TextInput } from '@/components/sk'
import { localizeWorkdeskSummary } from '@/components/workdesk/workdesk-detail-helpers'
import { getGitDriver } from '@/lib/git/driver'
import { scoreSearchFields } from '@/lib/git/search-rank'
import type { GitProjectView } from '@/lib/git/types'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { getWorkdeskTaskMarks, matchesIgnoredWorkdeskTarget, subscribeWorkdeskIgnoredTargets } from '@/lib/workdesk/ignored-targets'
import type { WorkdeskIgnoredTarget } from '@/lib/workdesk/types'

import { SettingsSectionCard } from './SettingsSectionCard'

interface WorkdeskTaskProjectMarksCardProps {
  taskId: string
}

interface ProjectRowModel {
  repoId: string
  repoAlias: string
  mark?: WorkdeskIgnoredTarget
}

/**
 * Per-task project exclusion & recovery panel (`WorkdeskTaskProjectMarksCard`).
 * Allows users to view program/Agent-marked `invalid` or `ignored` repositories for a specific task
 * and manually toggle any repository back ON (`active`) or exclude it (`ignored`) as a reliable fallback.
 */
export function WorkdeskTaskProjectMarksCard({ taskId }: WorkdeskTaskProjectMarksCardProps) {
  const t = useT()
  const notify = useNotification()
  const [projects, setProjects] = useState<GitProjectView[]>([])
  const [marks, setMarks] = useState<WorkdeskIgnoredTarget[]>(() => getWorkdeskTaskMarks(taskId))
  const [searchQuery, setSearchQuery] = useState('')
  const [showAllRepos, setShowAllRepos] = useState(false)

  useEffect(() => {
    setMarks(getWorkdeskTaskMarks(taskId))
    return subscribeWorkdeskIgnoredTargets(() => {
      setMarks(getWorkdeskTaskMarks(taskId))
    })
  }, [taskId])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await getGitDriver().getProjects()
        if (active && Array.isArray(res?.projects)) {
          setProjects(res.projects)
        }
      } catch {
        // Catalog unavailable in isolated unit renders
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const rows = useMemo<ProjectRowModel[]>(() => {
    const out: ProjectRowModel[] = []
    const matchedMarks = new Set<WorkdeskIgnoredTarget>()

    for (const proj of projects) {
      const repoId = proj.id || proj.localPath || proj.name
      const repoAlias = proj.label || proj.name
      const hit = marks.find((m) => matchesIgnoredWorkdeskTarget(m, taskId, repoId, repoAlias))
      if (hit) matchedMarks.add(hit)
      out.push({ repoId, repoAlias, mark: hit })
    }

    for (const mark of marks) {
      if (matchedMarks.has(mark)) continue
      out.push({
        repoId: mark.repoId,
        repoAlias: mark.repoAlias || mark.repoId.split('/').pop() || mark.repoId,
        mark,
      })
    }

    const q = searchQuery.trim()
    if (!q) {
      return out.sort((a, b) => {
        const aMarked = a.mark ? 0 : 1
        const bMarked = b.mark ? 0 : 1
        if (aMarked !== bMarked) return aMarked - bMarked
        return a.repoAlias.localeCompare(b.repoAlias)
      })
    }
    return out
      .map((row) => ({
        row,
        score: scoreSearchFields(q, [row.repoAlias], [row.repoId, row.mark?.reason]),
      }))
      .filter((entry): entry is { row: ProjectRowModel; score: number } => entry.score !== null)
      .sort((left, right) => {
        if (left.score !== right.score) return left.score - right.score
        const aMarked = left.row.mark ? 0 : 1
        const bMarked = right.row.mark ? 0 : 1
        if (aMarked !== bMarked) return aMarked - bMarked
        return left.row.repoAlias.localeCompare(right.row.repoAlias)
      })
      .map((entry) => entry.row)
  }, [marks, projects, searchQuery, taskId])

  const visibleRows = useMemo(() => {
    if (showAllRepos || searchQuery.trim() || marks.length === 0) {
      return rows
    }
    return rows.filter((r) => Boolean(r.mark))
  }, [marks.length, rows, searchQuery, showAllRepos])

  const markedCount = marks.length

  const handleToggleProject = async (row: ProjectRowModel, nextActive: boolean) => {
    await workdeskEngine.setProjectMark({
      taskId,
      repoId: row.repoId,
      repoAlias: row.repoAlias,
      state: nextActive ? 'active' : 'ignored',
      markedBy: 'user',
      reason: nextActive ? undefined : t('workdesk.programTasks.manualIgnoredReason' as MessageKey) || 'Manually excluded in task settings',
    })
    notify.success(
      nextActive
        ? t('workdesk.programTasks.projectRestoredToast' as MessageKey, { name: row.repoAlias }) || `Restored "${row.repoAlias}"`
        : t('workdesk.programTasks.projectIgnoredToast' as MessageKey, { name: row.repoAlias }) || `Ignored "${row.repoAlias}"`
    )
  }

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-2">
          <LuFolderGit2 className="size-4 text-accent" aria-hidden="true" />
          <span>{t('workdesk.programTasks.projectMarksTitle' as MessageKey) || 'Project Exceptions & Invalid Remotes'}</span>
          {markedCount > 0 && (
            <Badge tone="warn" size="mini" dot={false} className="font-mono text-[10px]">
              {markedCount}
            </Badge>
          )}
        </div>
      }
      description={
        t('workdesk.programTasks.projectMarksDesc' as MessageKey) ||
        'Projects marked as invalid or ignored for this task are skipped automatically. Toggle any repository back ON anytime if it was marked due to temporary VPN or remote issues.'
      }
      titleAction={
        markedCount > 0 ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            data-testid="workdesk-task-restore-all-marks-btn"
            onClick={() => {
              void workdeskEngine.clearIgnoredTargets(taskId)
              notify.info(t('workdesk.programTasks.ignoredClearedToast' as MessageKey) || 'Cleared marks and re-scanning')
            }}
          >
            <LuRotateCcw className="size-3" aria-hidden="true" />
            <span>{t('workdesk.programTasks.restoreAllBtn' as MessageKey) || 'Restore All'}</span>
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-2.5">
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[180px] flex-1">
              <TextInput
                search
                clearable
                fullWidth
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('workdesk.programTasks.projectMarksSearchPlaceholder' as MessageKey) || 'Filter repositories...'}
              />
            </div>
            {markedCount > 0 && rows.length > markedCount && !searchQuery.trim() && (
              <Button type="button" size="xs" variant="ghost" onClick={() => setShowAllRepos((v) => !v)}>
                {showAllRepos
                  ? t('workdesk.programTasks.showMarkedOnlyBtn' as MessageKey) || 'Marked Only'
                  : t('workdesk.programTasks.showAllReposBtn' as MessageKey, { count: rows.length }) || `All Projects (${rows.length})`}
              </Button>
            )}
          </div>
        )}

        {visibleRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line/70 bg-paper-2/50 px-3 py-4 text-center text-[11px] text-ink-soft">
            {t('workdesk.programTasks.projectMarksEmpty' as MessageKey) || 'No repositories are marked invalid or ignored for this task.'}
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line/60 divide-y divide-line/45 bg-panel">
            {visibleRows.map((row) => {
              const isActive = !row.mark
              const isInvalid = row.mark?.markState === 'invalid'
              const sourceText =
                row.mark?.markedBy === 'agent'
                  ? t('workdesk.programTasks.markedByAgent' as MessageKey) || 'Agent'
                  : row.mark?.markedBy === 'program'
                    ? t('workdesk.programTasks.markedByProgram' as MessageKey) || 'Program'
                    : t('workdesk.programTasks.markedByUser' as MessageKey) || 'Manual'
              return (
                <div
                  key={row.repoId}
                  data-testid={`workdesk-project-mark-row-${row.repoAlias}`}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-[var(--overlay-06)] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn('truncate font-medium', isActive ? 'text-ink' : 'text-ink-soft')}>{row.repoAlias}</span>
                      {row.mark && (
                        <>
                          <Badge tone={isInvalid ? 'warn' : 'neutral'} size="mini" dot={false}>
                            {isInvalid ? (
                              <LuTriangleAlert className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                            ) : (
                              <LuEyeOff className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                            )}
                            <span>
                              {isInvalid
                                ? t('workdesk.programTasks.stateInvalidBadge' as MessageKey) || 'Invalid'
                                : t('workdesk.programTasks.stateIgnoredBadge' as MessageKey) || 'Ignored'}
                            </span>
                          </Badge>
                          <Badge tone="neutral" size="mini" dot={false}>
                            {sourceText}
                          </Badge>
                        </>
                      )}
                    </div>
                    {row.mark?.reason && <div className="mt-0.5 truncate text-[11px] text-ink-soft">{localizeWorkdeskSummary(row.mark.reason, t)}</div>}
                  </div>
                  <SwitchToggle
                    size="sm"
                    checked={isActive}
                    onCheckedChange={(next) => void handleToggleProject(row, next)}
                    aria-label={row.repoAlias}
                    data-testid={`workdesk-project-mark-toggle-${row.repoAlias}`}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </SettingsSectionCard>
  )
}
