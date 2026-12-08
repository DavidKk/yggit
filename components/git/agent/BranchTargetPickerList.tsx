'use client'

import React, { useMemo } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { InputSuggestion, type InputSuggestionOption } from '@/components/sk'
import type { AgentBranchTargetPicker } from '@/lib/agent/types'

interface BranchTargetPickerListProps {
  picker: AgentBranchTargetPicker
  selectedBranch: string
  disabled?: boolean
  onSelect: (branch: string) => void
}

/** Combined input + suggestion combobox for typing or selecting an exact target branch. */
export function BranchTargetPickerList({ picker, selectedBranch, disabled = false, onSelect }: BranchTargetPickerListProps) {
  const t = useT()

  const options = useMemo<InputSuggestionOption[]>(() => {
    const seen = new Set<string>()
    const merged: InputSuggestionOption[] = []
    for (const raw of [...picker.candidates, ...(picker.allBranches ?? [])]) {
      const name = raw.trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      merged.push({ value: name, label: name })
    }
    return merged
  }, [picker.allBranches, picker.candidates])

  const label = t('gitAgent.branchAudit.targetPickerCardTitle') || 'Confirm target branch'
  const placeholder = t('gitAgent.branchAudit.searchBranchPlaceholder') || 'Enter or select a branch...'
  const emptyMessage = t('gitAgent.branchAudit.noMatchCardTitle') || 'No matching branches found'

  return (
    <InputSuggestion
      value={selectedBranch}
      options={options}
      onChange={onSelect}
      placeholder={placeholder}
      aria-label={label}
      disabled={disabled}
      allowCustom={false}
      showChevron={false}
      emptyMessage={emptyMessage}
      className="font-mono text-[11px]"
    />
  )
}
