'use client'

import type { RefObject } from 'react'
import { AiOutlineCloudSync } from 'react-icons/ai'
import { LuFolderGit2, LuHardDrive } from 'react-icons/lu'
import { TbFolderPlus } from 'react-icons/tb'

import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useProjectMenuShortcutLabels } from '@/components/git/project-menu/projectMenuShortcuts'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'

export function ProjectMenuToolbar({
  busy,
  localButton,
  onAddLocal,
  onAddRemote,
  onImportGroup,
  onCreateFolder,
  query,
  onQueryChange,
  onSearchOpenChange,
}: {
  busy: boolean
  localButton: RefObject<HTMLButtonElement | null>
  onAddLocal: () => void
  onAddRemote: () => void
  onImportGroup: () => void
  onCreateFolder: () => void
  query: string
  onQueryChange: (value: string) => void
  onSearchOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const shortcuts = useProjectMenuShortcutLabels()
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
      <h2 className="m-0 min-w-0 flex-1 truncate px-1 text-xs font-medium whitespace-nowrap text-ink">{t('git.project.switcher')}</h2>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          ref={localButton}
          variant="plain"
          size="icon"
          className="size-7 shrink-0 outline-none focus:outline-none focus-visible:ring-0"
          aria-label={t('git.project.addLocal')}
          aria-keyshortcuts={shortcuts.openLocal}
          tooltip={`${t('git.project.addLocal')} (${shortcuts.openLocal})`}
          disabled={busy}
          onClick={onAddLocal}
        >
          <LuHardDrive className="size-3.5" aria-hidden />
        </Button>
        <Button
          variant="plain"
          size="icon"
          className="size-7 shrink-0 outline-none focus:outline-none focus-visible:ring-0"
          aria-label={t('git.project.addRemote')}
          aria-keyshortcuts={shortcuts.addRemote}
          tooltip={`${t('git.project.addRemote')} (${shortcuts.addRemote})`}
          disabled={busy}
          onClick={onAddRemote}
        >
          <AiOutlineCloudSync className="size-3.5" aria-hidden />
        </Button>
        <Button
          variant="plain"
          size="icon"
          className="size-7 shrink-0 outline-none focus:outline-none focus-visible:ring-0"
          aria-label={t('git.project.addRemoteGroup')}
          aria-keyshortcuts={shortcuts.importGroup}
          tooltip={`${t('git.project.addRemoteGroup')} (${shortcuts.importGroup})`}
          disabled={busy}
          onClick={onImportGroup}
        >
          <LuFolderGit2 className="size-3.5" aria-hidden />
        </Button>
        <Button
          variant="plain"
          size="icon"
          className="size-7 shrink-0 outline-none focus:outline-none focus-visible:ring-0"
          aria-label={t('git.project.newFolder')}
          aria-keyshortcuts={shortcuts.createFolder}
          tooltip={`${t('git.project.newFolder')} (${shortcuts.createFolder})`}
          disabled={busy}
          onClick={onCreateFolder}
        >
          <TbFolderPlus className="size-3.5" aria-hidden />
        </Button>
        <GitSearchDropdown
          className="mr-0 size-7 outline-none focus:outline-none focus-visible:ring-0"
          label={t('git.project.searchProjects')}
          placeholder={t('git.project.searchName')}
          value={query}
          onChange={onQueryChange}
          onOpenChange={onSearchOpenChange}
        />
      </div>
    </div>
  )
}
