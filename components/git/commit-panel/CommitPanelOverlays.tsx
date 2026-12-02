'use client'

import type { Dispatch, RefObject, SetStateAction } from 'react'

import { FloatingMenu, type FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'

import { NewFileDialog } from './NewFileDialog'

interface CommitPanelOverlaysProps {
  commitSettingsAnchor: { x: number; y: number } | null
  setCommitSettingsAnchor: Dispatch<SetStateAction<{ x: number; y: number } | null>>
  commitSettingsBtnRef: RefObject<HTMLButtonElement | null>
  pushAfterCommit: boolean
  setPushAfterCommit: Dispatch<SetStateAction<boolean>>
  skipGitHooks: boolean
  setSkipGitHooks: Dispatch<SetStateAction<boolean>>
  contextMenu: { anchor: { x: number; y: number }; items: FloatingMenuItem[]; ariaLabel: string } | null
  setContextMenu: Dispatch<SetStateAction<{ anchor: { x: number; y: number }; items: FloatingMenuItem[]; ariaLabel: string } | null>>
  newFileDialog: { folderPath: string; fileName: string } | null
  setNewFileDialog: Dispatch<SetStateAction<{ folderPath: string; fileName: string } | null>>
  onSubmitNewFile: () => void
}

export function CommitPanelOverlays({
  commitSettingsAnchor,
  setCommitSettingsAnchor,
  commitSettingsBtnRef,
  pushAfterCommit,
  setPushAfterCommit,
  skipGitHooks,
  setSkipGitHooks,
  contextMenu,
  setContextMenu,
  newFileDialog,
  setNewFileDialog,
  onSubmitNewFile,
}: CommitPanelOverlaysProps) {
  const t = useT()
  return (
    <>
      {commitSettingsAnchor ? (
        <FloatingMenu
          anchor={commitSettingsAnchor}
          ignoreRef={commitSettingsBtnRef}
          ariaLabel={t('git.operations.commitOptions') || 'Commit options'}
          color="var(--accent)"
          onClose={() => setCommitSettingsAnchor(null)}
          items={[
            {
              key: 'push-after',
              label: t('git.operations.pushAfterCommit') || 'Push after committing',
              checked: pushAfterCommit,
              onSelect: () => setPushAfterCommit((v) => !v),
            },
            {
              key: 'skip-hooks',
              label: t('git.operations.skipGitHooks') || 'Skip Git hooks',
              checked: skipGitHooks,
              onSelect: () => setSkipGitHooks((v) => !v),
            },
          ]}
        />
      ) : null}

      {contextMenu ? (
        <FloatingMenu anchor={contextMenu.anchor} ariaLabel={contextMenu.ariaLabel} color="var(--accent)" onClose={() => setContextMenu(null)} items={contextMenu.items} />
      ) : null}

      {newFileDialog ? (
        <NewFileDialog
          dialog={newFileDialog}
          onClose={() => setNewFileDialog(null)}
          onChangeName={(fileName) => setNewFileDialog({ ...newFileDialog, fileName })}
          onSubmit={onSubmitNewFile}
        />
      ) : null}
    </>
  )
}
