'use client'

import Link from 'next/link'
import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import { LuChevronsUpDown, LuFolderGit2, LuSettings } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { GitModeSwitcher } from '@/components/git/GitModeSwitcher'
import { GitProjectMenu } from '@/components/git/GitProjectMenu'
import { GitToolbar } from '@/components/git/GitToolbar'
import { repoName } from '@/components/git/log-page/gitLogUtils'
import { useProjectMenuShortcutLabels } from '@/components/git/project-menu/projectMenuShortcuts'
import type { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { CanIUseBadge } from '@/components/layout/CanIUseBadge'
import { WORKSPACE_HEADER_BAR_CLASS, WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { WorkspaceHeaderActionsSlot, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { Button, Spinner, Tooltip } from '@/components/sk'
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { TeamRadarToolbarButton } from '@/components/team/TeamRadarToolbarButton'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { maskUserHomePath } from '@/lib/format-home-path'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import type { AddRemoteProjectOptions } from '@/lib/git/driver/types'
import { saveLastGitUrl } from '@/lib/git/last-git-url'
import { buildWorktreeLabelMap } from '@/lib/git/parse'
import { isWebDualModeBuild } from '@/lib/git/route-mode'
import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { buildTeamRadarNotificationHref } from '@/lib/team/conflict-radar'
import { cn } from '@/lib/utils'

export function GitLogHeader({
  inWorkspace,
  view,
  viewRef,
  busy,
  picking,
  menuOpen,
  setMenuOpen,
  closeMenu,
  anchorRef,
  projectFindRef,
  projects,
  folders,
  projectSearchRequest,
  load,
  routerPush,
  chooseFolder,
  addRemote,
  cloneProject,
  createFolder,
  deleteFolder,
  renameFolder,
  clearFolder,
  setProjectLabel,
  removeProject,
  moveProject,
  refreshProjects,
  silentRefresh,
  onCreateBranch,
  t,
}: {
  inWorkspace: boolean
  view: GitLogView | null
  viewRef: MutableRefObject<GitLogView | null>
  busy: boolean
  picking: boolean
  menuOpen: boolean
  setMenuOpen: Dispatch<SetStateAction<boolean>>
  closeMenu: () => void
  anchorRef: RefObject<HTMLButtonElement | null>
  projectFindRef: RefObject<HTMLDivElement | null>
  projects: GitProjectView[]
  folders: string[]
  projectSearchRequest: number
  load: (repo: string) => Promise<void>
  routerPush: (href: string) => void
  chooseFolder: () => Promise<void>
  addRemote: (input: AddRemoteProjectOptions) => Promise<string>
  cloneProject: (project: GitProjectView) => Promise<string>
  createFolder: (name: string) => Promise<string>
  deleteFolder: (name: string) => Promise<{ error: string; removedCount?: number }>
  renameFolder: (oldName: string, newName: string) => Promise<string>
  clearFolder: (name: string) => Promise<string>
  setProjectLabel: (id: string, label: string) => Promise<string>
  removeProject: (id: string) => Promise<string>
  moveProject: (id: string, group: string, beforeId?: string) => Promise<string>
  refreshProjects: () => Promise<void>
  silentRefresh: () => Promise<void>
  onCreateBranch?: (name: string, startPoint?: string, checkout?: boolean) => Promise<void>
  t: ReturnType<typeof useT>
}) {
  const { isEdge } = useGitDriver()
  const modeHref = useModeHref()
  const shortcuts = useProjectMenuShortcutLabels()
  const worktreeLabels = view?.worktrees?.length ? buildWorktreeLabelMap(view.worktrees) : null
  const activeRepoLabel = view ? worktreeLabels?.get(view.repo) || repoName(view.repo, view.displayPath) : t('git.header.noRepo')
  const switcherTip = `${maskUserHomePath(view?.displayPath || view?.repo || '') || t('git.project.switcher')} (${shortcuts.toggleMenu})`
  const activeProjectPath = (!isEdge && view?.worktrees?.find((entry) => !entry.bare)?.path) || view?.repo || ''
  const projectSwitcher = (
    <div ref={projectFindRef} data-git-find="project-switcher" className="relative min-w-0 shrink">
      <Tooltip content={switcherTip} placement="bottom" suppressed={menuOpen}>
        <Button
          ref={anchorRef}
          variant="plain"
          aria-keyshortcuts={shortcuts.toggleMenu}
          className={cn(
            'h-8 max-w-[10rem] @min-[960px]/header:max-w-[16rem] justify-start gap-1.5 rounded-lg border-transparent bg-transparent px-2 font-normal text-ink outline-none focus:outline-none focus-visible:outline-none focus-visible:ring-0',
            'hover:enabled:border-transparent hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink',
            menuOpen && 'bg-[color-mix(in_oklab,var(--ink)_9%,transparent)] hover:enabled:bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]'
          )}
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {busy ? <Spinner className="size-3.5 shrink-0 text-accent" /> : <LuFolderGit2 className="size-3.5 shrink-0 text-ink-soft" aria-hidden />}
          <span className="min-w-0 truncate text-[0.8125rem] font-semibold">{busy ? t('common.loading') : activeRepoLabel}</span>
          {view?.readOnlyRemote ? (
            <span className="shrink-0 rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
              {t('git.page.readOnlyRemoteBadge') || 'Read-only'}
            </span>
          ) : null}
          <LuChevronsUpDown className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
        </Button>
      </Tooltip>
      <GitProjectMenu
        open={menuOpen}
        anchorRef={anchorRef}
        currentPath={activeProjectPath}
        projects={projects}
        folders={folders}
        busy={busy || picking}
        searchRequest={projectSearchRequest}
        onClose={closeMenu}
        onShow={() => setMenuOpen(true)}
        onOpen={(path) => {
          closeMenu()
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('yggit:clear_searches', { detail: { repo: path } }))
          }
          if (!path) {
            void load('')
            if (typeof window !== 'undefined' && window.location.pathname !== modeHref('/git')) {
              routerPush(modeHref('/git'))
            }
          } else {
            void load(path)
          }
        }}
        onAddLocal={() => void chooseFolder()}
        onAddRemote={addRemote}
        onClone={cloneProject}
        onCreateFolder={createFolder}
        onDeleteFolder={deleteFolder}
        onRenameFolder={renameFolder}
        onClearFolder={clearFolder}
        onSetProjectLabel={setProjectLabel}
        onRemoveProject={removeProject}
        onMoveProject={moveProject}
        onRefreshProjects={refreshProjects}
      />
    </div>
  )

  const toolbar = (
    <div className="flex flex-1 items-center justify-center min-w-0">
      {view?.repo ? (
        <GitToolbar
          repo={view.repo}
          currentBranch={view.head || view.branch}
          hasStashes={view.stashes.length > 0}
          disabled={busy}
          onRefresh={silentRefresh}
          onCreateBranch={onCreateBranch}
        />
      ) : null}
    </div>
  )

  const radarControl = view?.repo ? (
    <TeamRadarToolbarButton
      repo={view.repo}
      remoteUrl={view.remoteUrl}
      currentBranch={view.head || view.branch}
      onFocusBranch={(branch) => routerPush(buildTeamRadarNotificationHref(view.repo, branch))}
    />
  ) : null

  if (inWorkspace) {
    return (
      <>
        <WorkspaceHeaderSlot>
          {projectSwitcher}
          {toolbar}
        </WorkspaceHeaderSlot>
        {radarControl ? <WorkspaceHeaderActionsSlot>{radarControl}</WorkspaceHeaderActionsSlot> : null}
      </>
    )
  }

  return (
    <header data-desktop-titlebar="" className={WORKSPACE_HEADER_BAR_CLASS}>
      <BrandLogo
        href={modeHref('/git')}
        className="shrink-0"
        markClassName="size-7"
        wordmarkClassName="hidden @min-[520px]/header:inline text-[0.95rem]"
        onClick={(e) => {
          e.preventDefault()
          void load('')
          const baseGit = modeHref('/git')
          if (typeof window !== 'undefined' && window.location.pathname !== baseGit) {
            window.history.pushState(null, '', baseGit)
          }
        }}
      />
      <span className={WORKSPACE_HEADER_DIVIDER_CLASS} aria-hidden />
      {projectSwitcher}
      {toolbar}
      <div className="ml-auto flex shrink-0 items-center gap-1 @min-[960px]/header:gap-1.5">
        {isWebDualModeBuild() && (
          <GitModeSwitcher
            compact
            withTrailingDivider
            currentRepo={view?.repo}
            currentName={view?.displayPath || (view?.repo ? repoName(view.repo, view.displayPath) : '')}
            currentRemoteUrl={view?.remoteUrl}
            onSwitchRepo={async (_nextMode, targetRepo) => {
              const repoToLoad = targetRepo || viewRef.current?.repo || ''
              if (repoToLoad) {
                await load(repoToLoad)
                void refreshProjects()
              }
            }}
          />
        )}
        {radarControl}
        {isEdge ? <CanIUseBadge compact /> : null}
        <ThemeSwitcher compact />
        <LocaleSwitcher compact />
        <Tooltip content={t('gitAgent.settingsTitle')} placement="bottom">
          <Link
            href={modeHref('/settings/models')}
            onClick={() => {
              if (typeof window !== 'undefined') {
                saveLastGitUrl(window.location.pathname + window.location.search)
              }
            }}
            className={dropdownTriggerClass}
            aria-label={t('gitAgent.settingsTitle')}
          >
            <LuSettings className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only @min-[1240px]/header:not-sr-only">{t('gitAgent.settingsTitle')}</span>
          </Link>
        </Tooltip>
      </div>
    </header>
  )
}
