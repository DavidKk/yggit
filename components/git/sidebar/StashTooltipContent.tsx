'use client'

import React from 'react'

import * as LocaleModule from '@/components/i18n/LocaleProvider'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { GitStash } from '@/lib/git/types'
import { DEFAULT_LOCALE, type Locale, LOCALE_HTML_LANG } from '@/lib/i18n/locales'

function useSafeLocale(): Locale {
  const fn = (LocaleModule as { useLocaleCode?: () => Locale }).useLocaleCode
  return typeof fn === 'function' ? fn() : DEFAULT_LOCALE
}

export function formatStashTimestamp(dateStr: string | undefined, locale: Locale): string {
  const raw = dateStr?.trim() || ''
  if (!raw) return ''
  const parsed = Date.parse(raw)
  if (Number.isNaN(parsed)) return raw
  const lang = LOCALE_HTML_LANG[locale] || 'en-US'
  const exact = new Intl.DateTimeFormat(lang, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(parsed))
  const relative = formatCommitAgo(raw, locale)
  return relative && relative !== exact ? `${exact} · ${relative}` : exact
}

/** Structured hover tooltip content displaying the full stash title/name and creation timestamp. */
export function StashTooltipContent({ stash }: { stash: GitStash }) {
  const locale = useSafeLocale()
  const fullName = stash.subject?.trim() || stash.name
  const formattedTime = formatStashTimestamp(stash.date, locale)
  const shortHash = stash.hash ? stash.hash.slice(0, 7) : ''

  return (
    <div className="flex max-w-[280px] flex-col gap-1 text-left">
      <div className="break-words text-xs font-medium leading-snug text-ink">{fullName}</div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ink-soft">
        <span>{stash.name}</span>
        {shortHash ? <span className="opacity-75">{shortHash}</span> : null}
      </div>
      {formattedTime ? <div className="text-[11px] text-ink-soft">{formattedTime}</div> : null}
    </div>
  )
}
