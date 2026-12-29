'use client'

import React from 'react'
import { LuArchive, LuArchiveRestore, LuBot, LuEraser, LuEyeOff, LuPencil, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import type { FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { quoteStashToAgent } from '@/lib/agent/agent-quote'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { useContextMenuConfig } from '@/lib/git/context-menu-config'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticStashDrop } from '@/lib/git/optimistic-updates'
import { setStashHidden } from '@/lib/git/stash-visibility'
import type { GitLogView } from '@/lib/git/types'

export interface UseStashContextMenuOptions {
  view: GitLogView
  onRefresh?: () => Promise<void> | void
  onStashAction?: (action: 'apply' | 'pop' | 'drop', index: number) => void | Promise<void>
  selectedStashes?: GitLogView['stashes']
  onClearStashSelection?: () => void
  onOpenCleanStaleStashes?: () => void
  cleanableStashCount?: number
  setContextMenu: (m: { anchor: { x: number; y: number }; ariaLabel: string; items: FloatingMenuItem[] } | null) => void
  setHiddenStashes: React.Dispatch<React.SetStateAction<string[]>>
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
  runWithGraphRollback?: RunWithGraphRollback
}

/**
 * Provides single-stash and multi-select batch stash context menus with confirmation
 * and optimistic stack drop rollback.
 */
export function useStashContextMenu({
  view,
  onRefresh,
  onStashAction,
  selectedStashes = [],
  onClearStashSelection,
  onOpenCleanStaleStashes,
  cleanableStashCount = 0,
  setContextMenu,
  setHiddenStashes,
  notify,
  runWithGraphRollback,
}: UseStashContextMenuOptions) {
  const t = useT()
  const confirmModal = useOptionalConfirm()
  const [contextConfig] = useContextMenuConfig()
  const disabledStashActions = new Set(contextConfig.disabledStashActions || [])
  const isReadOnlyEdge = contextConfig.hideUnavailableCapabilities && getGitDriver().mode === 'edge' && Boolean(view.readOnlyRemote || /^https?:\/\//i.test(view.repo))

  const executeStashAction = async (action: 'apply' | 'pop' | 'drop' | 'edit', index: number, message?: string, stashMeta?: { name: string; subject?: string }) => {
    if (action === 'drop') {
      const stashName = stashMeta?.name || `stash@{${index}}`
      const confirmed =
        contextConfig.dangerConfirm === false
          ? true
          : await requestDangerConfirm(confirmModal, {
              title: t('git.operations.deleteStash') || 'Delete Stash',
              description:
                t('git.operations.confirmDropStash', {
                  repo: view.repo,
                  stash: stashName,
                  subject: stashMeta?.subject || '',
                }) || `Permanently delete ${stashName} from ${view.repo}?`,
              confirmLabel: t('git.operations.deleteStash') || 'Delete Stash',
              confirmVariant: 'fail',
            })
      if (!confirmed) return
      if (runWithGraphRollback && !onStashAction) {
        const dropped = await runWithGraphRollback(
          (state) => applyOptimisticStashDrop(state, [stashName]),
          async () => {
            const driver = getGitDriver()
            const res = await driver.stash(view.repo, { action: 'drop', index })
            if (res && res.ok === false) throw new Error(res.message || 'Operation failed')
          },
          'Failed to delete stash'
        )
        if (dropped) await onRefresh?.()
        return
      }
    }
    if (onStashAction && action !== 'edit') {
      onStashAction(action, index)
      return
    }
    try {
      const driver = getGitDriver()
      const res = await driver.stash(view.repo, { action, index, message })
      notify.success(res.message || 'Operation succeeded')
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Operation failed')
    }
  }

  const executeBatchDropStashes = async (targets: GitLogView['stashes']) => {
    const confirmed =
      contextConfig.dangerConfirm === false
        ? true
        : await requestDangerConfirm(confirmModal, {
            title: t('git.operations.deleteSelectedStashes', { count: targets.length }) || `Delete ${targets.length} selected stashes`,
            description:
              t('git.operations.confirmDropSelectedStashes', { count: targets.length, repo: view.repo }) ||
              `Permanently delete ${targets.length} selected stashes from ${view.repo}? This cannot be undone.`,
            confirmLabel: t('git.project.delete') || 'Delete',
            confirmVariant: 'fail',
          })
    if (!confirmed) return

    // Sort descending by numeric stash@{idx} so dropping a stash never shifts subsequent indices.
    const sortedTargets = [...targets]
      .map((s) => ({ stash: s, idx: Number(s.name.match(/\d+/)?.[0] ?? -1) }))
      .filter((entry) => entry.idx >= 0)
      .sort((a, b) => b.idx - a.idx)

    onClearStashSelection?.()
    if (runWithGraphRollback && !onStashAction && sortedTargets.length > 0) {
      const dropped = await runWithGraphRollback(
        (state) =>
          applyOptimisticStashDrop(
            state,
            sortedTargets.map((entry) => entry.stash.name)
          ),
        async () => {
          const driver = getGitDriver()
          for (const entry of sortedTargets) {
            const res = await driver.stash(view.repo, { action: 'drop', index: entry.idx })
            if (res && res.ok === false) throw new Error(res.message || 'Operation failed')
          }
        },
        t('git.errors.operationFailed') || 'Failed to delete selected stashes'
      )
      if (dropped) await onRefresh?.()
      return
    }

    const driver = getGitDriver()
    let dropped = 0
    const errors: string[] = []
    for (const entry of sortedTargets) {
      try {
        if (onStashAction) {
          await onStashAction('drop', entry.idx)
        } else {
          const res = await driver.stash(view.repo, { action: 'drop', index: entry.idx })
          if (res && res.ok === false) throw new Error(res.message || 'Operation failed')
        }
        dropped++
      } catch (err) {
        errors.push(`${entry.stash.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    if (dropped > 0) {
      notify.success(t('git.operations.deleteSelectedStashesSuccess', { count: dropped }) || `Deleted ${dropped} stashes`)
      await onRefresh?.()
    }
    if (errors.length > 0) {
      notify.error(errors.join('\n'))
    }
  }

  return (e: React.MouseEvent, stash: { name: string; subject?: string; hash: string }) => {
    e.preventDefault()
    e.stopPropagation()

    if (selectedStashes.length > 1 && selectedStashes.some((s) => s.name === stash.name)) {
      if (contextConfig.enabledGroups.stashMulti === false) return
      const candidateMultiItems: FloatingMenuItem[] = [
        ...(isReadOnlyEdge
          ? []
          : [
              {
                key: 'drop-selected-stashes',
                label: t('git.operations.deleteSelectedStashes', { count: selectedStashes.length }) || `Delete ${selectedStashes.length} selected stashes`,
                icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
                danger: true,
                onSelect: () => void executeBatchDropStashes(selectedStashes),
              },
            ]),
        {
          key: 'hide-selected-stashes',
          label: t('git.operations.hideSelectedStashes', { count: selectedStashes.length }) || `Hide ${selectedStashes.length} selected stashes`,
          icon: <LuEyeOff className="size-3.5 shrink-0 text-ink-soft" />,
          dividerBefore: true,
          onSelect: () => {
            setHiddenStashes((prev) => selectedStashes.reduce((acc, s) => setStashHidden(acc, s, true), prev))
            onClearStashSelection?.()
          },
        },
        {
          key: 'clear-stash-selection',
          label: t('git.operations.clearStashSelection') || 'Clear selection',
          icon: <LuEraser className="size-3.5 shrink-0 text-ink-soft" />,
          dividerBefore: true,
          onSelect: () => onClearStashSelection?.(),
        },
      ]
      const multiItems = candidateMultiItems.filter((item) => !disabledStashActions.has(item.key))
      if (multiItems.length === 0) return
      setContextMenu({
        anchor: { x: e.clientX, y: e.clientY },
        ariaLabel: `${selectedStashes.length} stashes`,
        items: multiItems,
      })
      return
    }

    if (selectedStashes.length > 1) {
      onClearStashSelection?.()
    }
    if (contextConfig.enabledGroups.stash === false) return

    const idx = Number(stash.name.match(/\d+/)?.[0] ?? 0)
    const candidateItems: FloatingMenuItem[] = [
      {
        key: 'quote-stash-to-agent',
        label: t('git.operations.quoteStashToAgent') || 'Quote Stash to Agent',
        icon: <LuBot className="size-3.5 shrink-0 text-accent" />,
        shortcut: '⌥A',
        onSelect: () => {
          quoteStashToAgent(stash.name, stash.subject, view.repo)
        },
      },
      ...(isReadOnlyEdge
        ? []
        : [
            {
              key: 'apply-stash',
              label: t('git.operations.applyStash') || 'Apply Stash',
              icon: <LuArchive className="size-3.5 shrink-0 text-accent" />,
              onSelect: () => void executeStashAction('apply', idx),
            },
            {
              key: 'pop-stash',
              label: t('git.operations.popStash') || 'Pop Stash',
              icon: <LuArchiveRestore className="size-3.5 shrink-0 text-ok" />,
              onSelect: () => void executeStashAction('pop', idx),
            },
            {
              key: 'drop-stash',
              label: t('git.operations.deleteStash') || 'Delete Stash',
              icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
              danger: true,
              onSelect: () => void executeStashAction('drop', idx, undefined, stash),
            },
            ...(cleanableStashCount > 0 && onOpenCleanStaleStashes
              ? [
                  {
                    key: 'clean-stale-stashes',
                    label: t('git.operations.cleanStaleStashesAction', { count: cleanableStashCount }) || `Clean merged or stale stashes (${cleanableStashCount})`,
                    icon: <LuEraser className="size-3.5 shrink-0 text-warn" />,
                    onSelect: () => onOpenCleanStaleStashes(),
                  },
                ]
              : []),
            {
              key: 'edit-stash-message',
              label: t('git.operations.editStashMessage') || 'Edit stash message',
              icon: <LuPencil className="size-3.5 shrink-0 text-ink-soft" />,
              dividerBefore: true,
              onSelect: () => {
                const msg = window.prompt(t('git.operations.editStashPrompt') || 'Enter new stash message:', stash.subject || '')
                if (msg && msg.trim()) void executeStashAction('edit', idx, msg.trim())
              },
            },
          ]),
      {
        key: 'hide-stash',
        label: t('git.operations.hide') || 'Hide',
        icon: <LuEyeOff className="size-3.5 shrink-0 text-ink-soft" />,
        dividerBefore: true,
        onSelect: () => setHiddenStashes((prev) => setStashHidden(prev, stash, true)),
      },
    ]
    const items = candidateItems.filter((item) => !disabledStashActions.has(item.key))
    if (items.length === 0) return

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: stash.name,
      items,
    })
  }
}
