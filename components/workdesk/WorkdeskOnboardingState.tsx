'use client'

import { useState } from 'react'
import { LuFolderGit2 } from 'react-icons/lu'

import { BrandMark } from '@/components/BrandLogo'
import { EdgeFolderPickerDemo } from '@/components/git/EdgeFolderPickerDemo'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button } from '@/components/sk'
import { importGitWorkspaceFromPicker } from '@/lib/git/import-workspace-picker'
import type { MessageKey } from '@/lib/i18n'

interface WorkdeskOnboardingStateProps {
  /** Called after one or more repositories are successfully added so Workdesk reloads & scans immediately. */
  onReposAdded?: () => void
}

/**
 * Split-screen new-user onboarding empty state for Workdesk, aligned with the Git home page.
 * Lets users add their workspace / local Git repositories directly without leaving Workdesk.
 */
export function WorkdeskOnboardingState({ onReposAdded }: WorkdeskOnboardingStateProps) {
  const t = useT()
  const notify = useNotification()
  const [picking, setPicking] = useState(false)
  const addLabel = t('git.project.addLocal') || 'Add local'

  const handleAddLocal = async () => {
    if (picking) return
    setPicking(true)
    try {
      const result = await importGitWorkspaceFromPicker(t('git.pickFolder.multi'))
      if (result.status === 'cancelled') return
      if (result.status === 'orphaned_worktree') {
        notify.error(
          t('git.errors.worktreeNeedsMainRepo', { name: result.name, mainRepo: result.mainRepoName }) ||
            `"${result.name}" is a linked worktree of "${result.mainRepoName}". Please select the workspace folder or "${result.mainRepoName}".`
        )
        return
      }
      if (result.status === 'empty') {
        notify.error(t('git.errors.noReposFound') || 'No Git repositories found')
        return
      }
      if (result.status === 'error') {
        notify.error(result.message || t('git.errors.openFolder') || 'Could not open folder')
        return
      }
      notify.success(
        result.mergedWorktrees > 0
          ? t('git.errors.importedReposWithWorktrees', { count: result.count, worktrees: result.mergedWorktrees }) ||
              `Imported ${result.count} repositories (merged ${result.mergedWorktrees} linked worktrees)`
          : t('git.project.importedCount', { count: result.count }) || `Imported ${result.count} Git repositories`
      )
      onReposAdded?.()
    } finally {
      setPicking(false)
    }
  }

  return (
    <div data-testid="workdesk-onboarding-state" className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-2">
      {/* Left half: distinct tinted tutorial stage matching Git home page */}
      <div
        className="relative flex min-h-[22rem] flex-col items-center justify-center overflow-hidden border-b border-line bg-panel-2/75 px-6 py-10 lg:min-h-0 lg:border-r lg:border-b-0 lg:px-12 lg:py-12"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 60% at 25% 15%, color-mix(in oklab, var(--accent) 12%, transparent), transparent 65%), radial-gradient(ellipse 70% 55% at 85% 90%, color-mix(in oklab, var(--wt-secondary) 12%, transparent), transparent 65%)',
        }}
      >
        <div className="pointer-events-none absolute -bottom-16 -left-16 select-none opacity-[0.06]" aria-hidden="true">
          <BrandMark className="size-72 object-contain" />
        </div>
        <EdgeFolderPickerDemo hero className="relative z-10 shrink-0" actionLabel={addLabel} />
      </div>

      {/* Right half: focused Step 1 action block aligned with Git home page */}
      <div className="flex flex-col items-center justify-center bg-paper/90 px-6 py-10 lg:px-14 lg:py-12">
        <section className="flex w-full max-w-md flex-col items-center gap-4 text-center lg:items-start lg:text-left">
          <div className="flex items-center gap-3">
            <BrandMark className="size-9 shrink-0 object-contain" priority />
            <h2 className="m-0 text-2xl font-semibold tracking-tight text-ink lg:text-[1.7rem]">
              {t('workdesk.onboarding.title' as MessageKey) || 'No repositories connected yet'}
            </h2>
          </div>
          <p className="m-0 text-sm leading-relaxed text-ink-muted">
            {t('workdesk.onboarding.desc' as MessageKey) ||
              'Add your local Git workspace first so Workdesk can surface branch hygiene, merge conflicts, standards, and review tasks.'}
          </p>
          <p className="m-0 text-xs leading-relaxed text-ink-soft">
            {t('workdesk.onboarding.hint' as MessageKey) || 'Once a repository is added, tasks appear across all four lanes automatically.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-3 lg:justify-start">
            <Button
              variant="accent"
              size="md"
              loading={picking}
              className="yggit-cta-focus-ring h-10 rounded-lg border-accent bg-accent/18 px-5 text-sm font-semibold hover:bg-accent/24"
              onClick={() => void handleAddLocal()}
            >
              <LuFolderGit2 className="size-4" aria-hidden />
              {addLabel}
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}
