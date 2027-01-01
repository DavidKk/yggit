'use client'

import React, { useEffect, useState } from 'react'
import { LuEraser } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Checkbox, Modal } from '@/components/sk'
import { cn } from '@/lib/utils'

export interface ChecklistModalItem {
  key: string
}

interface SidebarChecklistModalShellProps<T extends ChecklistModalItem> {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  items: T[]
  initialSelected?: 'all' | 'none'
  busy?: boolean
  onClose: () => void
  onConfirm: (selected: T[]) => Promise<void> | void
  renderItemContent: (item: T) => React.ReactNode
}

/**
 * Reusable confirmation modal with Select-All / indeterminate state and per-item
 * checkboxes for batch sidebar cleanup actions.
 */
export function SidebarChecklistModalShell<T extends ChecklistModalItem>({
  open,
  title,
  description,
  confirmLabel,
  items,
  initialSelected = 'all',
  busy = false,
  onClose,
  onConfirm,
  renderItemContent,
}: SidebarChecklistModalShellProps<T>) {
  const t = useT()
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])

  useEffect(() => {
    if (open) {
      setSelectedKeys(initialSelected === 'all' ? items.map((item) => item.key) : [])
    } else {
      setSelectedKeys([])
    }
  }, [open, items, initialSelected])

  const selectedSet = new Set(selectedKeys)
  const allSelected = items.length > 0 && selectedKeys.length === items.length
  const someSelected = selectedKeys.length > 0 && !allSelected

  if (!open || items.length === 0) return null

  const toggleAll = () => {
    setSelectedKeys(allSelected ? [] : items.map((item) => item.key))
  }

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const handleConfirm = async () => {
    const selectedItems = items.filter((item) => selectedSet.has(item.key))
    if (selectedItems.length === 0 || busy) return
    await onConfirm(selectedItems)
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
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="plain" size="md" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={onClose}>
            {t('common.cancel') || 'Cancel'}
          </Button>
          <Button variant="fail" size="md" className="shrink-0 whitespace-nowrap" disabled={selectedKeys.length === 0 || busy} loading={busy} onClick={() => void handleConfirm()}>
            <LuEraser className="size-3.5 shrink-0" aria-hidden />
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="overflow-hidden rounded-lg border border-line bg-surface-panel">
        <div className="flex items-center justify-between border-b border-line bg-panel-2/60 px-3 py-2 text-xs text-ink-soft">
          <Checkbox
            size="sm"
            checked={allSelected}
            indeterminate={someSelected}
            disabled={busy}
            onCheckedChange={toggleAll}
            labelClassName="font-medium text-ink"
            label={t('git.operations.pruneWorktreesSelectAll') || 'Select all'}
          />
          <span className="tabular-nums text-[11px]">
            {t('git.operations.pruneWorktreesSelectedCount', { selected: selectedKeys.length, total: items.length }) || `${selectedKeys.length} / ${items.length} selected`}
          </span>
        </div>
        <div className="max-h-56 overflow-y-auto divide-y divide-line/50">
          {items.map((item) => {
            const checked = selectedSet.has(item.key)
            return (
              <div key={item.key} className={cn('flex items-start px-3 py-2 text-xs hover:bg-[var(--overlay-06)] transition-opacity', !checked && 'opacity-55')}>
                <Checkbox
                  size="sm"
                  checked={checked}
                  disabled={busy}
                  onCheckedChange={() => toggleKey(item.key)}
                  className="w-full items-start gap-2.5"
                  label={<div className="min-w-0 flex-1 flex flex-col gap-0.5">{renderItemContent(item)}</div>}
                  labelClassName="min-w-0 flex-1"
                />
              </div>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
