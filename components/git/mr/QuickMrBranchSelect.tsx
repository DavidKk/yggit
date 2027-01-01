'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuCheck, LuChevronDown, LuGitBranch, LuSearch } from 'react-icons/lu'

import { Badge, TextInput } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { scoreSearchFields, sortRankedMatches } from '@/lib/git/search-rank'
import { cn } from '@/lib/utils'

export interface SearchableBranchSelectProps {
  id: string
  label: string
  value: string
  options: string[]
  currentBranch?: string
  defaultBranch?: string
  searchPlaceholder: string
  currentBadgeLabel: string
  defaultBadgeLabel: string
  onChange: (next: string) => void
}

export function SearchableBranchSelect({
  id,
  label,
  value,
  options,
  currentBranch,
  defaultBranch,
  searchPlaceholder,
  currentBadgeLabel,
  defaultBadgeLabel,
  onChange,
}: SearchableBranchSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    const handleOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('mousedown', handleOutside)
    }
  }, [open])

  const filtered = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed) return options
    return sortRankedMatches(options, trimmed, (name, q) => scoreSearchFields(q, [name, name.split('/').pop() || name]))
  }, [options, query])

  return (
    <div ref={wrapperRef} className="relative flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[11px] font-semibold text-ink-soft">
        {label}
      </label>
      <button
        id={id}
        type="button"
        data-testid={id}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(FORM_CONTROL_H, formControlChrome, 'flex w-full items-center justify-between gap-2 px-2.5 text-left text-xs text-ink cursor-pointer')}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <LuGitBranch className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
          <span className="truncate font-mono">{value || '—'}</span>
          {value && value === currentBranch ? (
            <Badge tone="accent" size="mini" dot={false}>
              {currentBadgeLabel}
            </Badge>
          ) : null}
          {value && value === defaultBranch ? (
            <Badge tone="neutral" size="mini" dot={false}>
              {defaultBadgeLabel}
            </Badge>
          ) : null}
        </span>
        <LuChevronDown className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 flex max-h-56 flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-lg">
          <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-1.5">
            <LuSearch className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
            <TextInput
              ref={inputRef}
              unstyled
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-ink outline-none placeholder:text-ink-soft/60"
            />
          </div>
          <div className="max-h-44 overflow-y-auto py-1">
            {filtered.map((branchName) => {
              const selected = branchName === value
              return (
                <button
                  key={branchName}
                  type="button"
                  onClick={() => {
                    onChange(branchName)
                    setOpen(false)
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-[var(--overlay-06)] cursor-pointer',
                    selected ? 'bg-accent/8 font-medium text-accent' : 'text-ink'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                    <span className="truncate">{branchName}</span>
                    {branchName === currentBranch ? (
                      <Badge tone="accent" size="mini" dot={false}>
                        {currentBadgeLabel}
                      </Badge>
                    ) : null}
                    {branchName === defaultBranch ? (
                      <Badge tone="neutral" size="mini" dot={false}>
                        {defaultBadgeLabel}
                      </Badge>
                    ) : null}
                  </span>
                  {selected ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
