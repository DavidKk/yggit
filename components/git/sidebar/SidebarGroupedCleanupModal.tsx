'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuEraser, LuGitMerge, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { cn } from '@/lib/utils'

export interface CleanupGroupItem<TMeta = unknown> {
  key: string
  label: string
  meta?: string
  defaultChecked: boolean
  ignoreKey: string
  payload: TMeta
}

export interface CleanupGroupSection<TMeta = unknown> {
  id: 'merged' | 'abandoned'
  title: string
  items: CleanupGroupItem<TMeta>[]
}

interface SidebarGroupedCleanupModalProps<TMeta> {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  sections: CleanupGroupSection<TMeta>[]
  ignoredCount?: number
  extraOptions?: React.ReactNode
  busy?: boolean
  onClose: () => void
  onConfirm: (selected: CleanupGroupItem<TMeta>[], unchecked: CleanupGroupItem<TMeta>[]) => Promise<void> | void
  onIgnoreAll: (allItems: CleanupGroupItem<TMeta>[]) => void
  onRestoreIgnored?: () => void
  renderItemIcon?: (sectionId: 'merged' | 'abandoned', item: CleanupGroupItem<TMeta>) => React.ReactNode
}

function GroupCheckbox({
  checked,
  indeterminate,
  disabled,
  ariaLabel,
  onChange,
}: {
  checked: boolean
  indeterminate: boolean
  disabled: boolean
  ariaLabel: string
  onChange: () => void
}) {
  const ref = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate
    }
  }, [indeterminate])

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={onChange}
      className="size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
    />
  )
}

/**
 * Multi-section confirmation modal separating "Merged into primary" from "Abandoned/Missing" items.
 * Items left unchecked on submission are automatically passed back so callers persist them as exceptions.
 */
export function SidebarGroupedCleanupModal<TMeta>({
  open,
  title,
  description,
  confirmLabel,
  sections,
  ignoredCount = 0,
  extraOptions,
  busy = false,
  onClose,
  onConfirm,
  onIgnoreAll,
  onRestoreIgnored,
  renderItemIcon,
}: SidebarGroupedCleanupModalProps<TMeta>) {
  const t = useT()
  const nonEmptySections = useMemo(() => sections.filter((section) => section.items.length > 0), [sections])
  const allItems = useMemo(() => nonEmptySections.flatMap((section) => section.items), [nonEmptySections])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])

  useEffect(() => {
    if (open) {
      setSelectedKeys(allItems.filter((item) => item.defaultChecked).map((item) => item.key))
    } else {
      setSelectedKeys([])
    }
  }, [open, allItems])

  if (!open || allItems.length === 0) return null

  const selectedSet = new Set(selectedKeys)
  const selectedItems = allItems.filter((item) => selectedSet.has(item.key))
  const uncheckedItems = allItems.filter((item) => !selectedSet.has(item.key))

  const toggleGroup = (section: CleanupGroupSection<TMeta>) => {
    const groupKeys = section.items.map((item) => item.key)
    const groupKeySet = new Set(groupKeys)
    const groupAllChecked = groupKeys.every((key) => selectedSet.has(key))
    setSelectedKeys((prev) => (groupAllChecked ? prev.filter((key) => !groupKeySet.has(key)) : [...new Set([...prev, ...groupKeys])]))
  }

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  return (
    <Modal
      open={open}
      busy={busy}
      title={title}
      description={description}
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <div className="flex w-full flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-soft">
            <span className="min-w-0 flex-1 truncate whitespace-nowrap" title={t('git.operations.cleanupUncheckedIgnoreHint') || 'Unchecked items are hidden next time'}>
              {t('git.operations.cleanupUncheckedIgnoreHint') || 'Unchecked items are hidden next time'}
            </span>
            {ignoredCount > 0 && onRestoreIgnored ? (
              <button
                type="button"
                disabled={busy}
                onClick={onRestoreIgnored}
                className="shrink-0 whitespace-nowrap text-accent hover:underline cursor-pointer disabled:opacity-50"
              >
                {t('git.operations.cleanupRestoreIgnored', { count: ignoredCount }) || `Restore ${ignoredCount} ignored`}
              </button>
            ) : null}
          </div>
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="plain" size="md" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={onClose}>
              {t('common.cancel') || 'Cancel'}
            </Button>
            {selectedItems.length === 0 ? (
              <Button variant="ghost" size="md" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => onIgnoreAll(allItems)}>
                {t('git.operations.cleanupIgnoreAllBtn', { count: allItems.length }) || `Ignore All (${allItems.length})`}
              </Button>
            ) : null}
            <Button
              variant="fail"
              size="md"
              className="shrink-0 whitespace-nowrap"
              disabled={selectedItems.length === 0 || busy}
              loading={busy}
              onClick={() => void onConfirm(selectedItems, uncheckedItems)}
            >
              <LuEraser className="size-3.5 shrink-0" aria-hidden />
              {confirmLabel || t('git.operations.pruneWorktreesConfirmBtn') || 'Clean'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-2.5">
        {nonEmptySections.map((section) => {
          const groupSelectedCount = section.items.filter((item) => selectedSet.has(item.key)).length
          const allChecked = groupSelectedCount === section.items.length && section.items.length > 0
          const someChecked = groupSelectedCount > 0 && !allChecked
          return (
            <div key={section.id} data-testid={`cleanup-group-${section.id}`} className="overflow-hidden rounded-lg border border-line bg-surface-panel">
              <div className="flex items-center justify-between border-b border-line bg-panel-2/60 px-3 py-2 text-xs text-ink-soft">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-ink">
                  <GroupCheckbox
                    checked={allChecked}
                    indeterminate={someChecked}
                    disabled={busy}
                    ariaLabel={`${section.title} ${t('git.operations.pruneWorktreesSelectAll') || 'Select all'}`}
                    onChange={() => toggleGroup(section)}
                  />
                  {section.id === 'merged' ? (
                    <LuGitMerge className="size-3.5 shrink-0 text-ok" aria-hidden />
                  ) : (
                    <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden />
                  )}
                  <span>{section.title}</span>
                </label>
                <span className="tabular-nums text-[11px]">
                  {t('git.operations.pruneWorktreesSelectedCount', { selected: groupSelectedCount, total: section.items.length }) ||
                    `${groupSelectedCount} / ${section.items.length}`}
                </span>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-line/50">
                {section.items.map((item) => {
                  const checked = selectedSet.has(item.key)
                  return (
                    <label
                      key={item.key}
                      className={cn('flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-[var(--overlay-06)] transition-opacity', !checked && 'opacity-60')}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy}
                        aria-label={item.label}
                        onChange={() => toggleKey(item.key)}
                        className="mt-0.5 size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
                      />
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5 font-medium text-ink">
                          {renderItemIcon ? renderItemIcon(section.id, item) : null}
                          <span className="min-w-0 flex-1 truncate font-mono">{item.label}</span>
                        </div>
                        {item.meta ? <div className="pl-[18px] text-[11px] text-ink-soft truncate">{item.meta}</div> : null}
                      </div>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
        {extraOptions}
      </div>
    </Modal>
  )
}
