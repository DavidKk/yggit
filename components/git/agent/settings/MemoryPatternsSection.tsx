'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuBrain, LuFolderGit2, LuSparkles, LuTrash2 } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { readStoredPatterns, upsertStoredPatterns } from '@/lib/agent/episode-store'
import { promotePatternMemoryToSkill } from '@/lib/agent/memory-promote'
import type { AgentPatternMemory } from '@/lib/agent/memory-types'
import { driverModeFromPathname } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { SettingsSectionCard } from './SettingsSectionCard'

export function MemoryPatternsSection() {
  const t = useT()
  const notify = useNotification()
  const [patterns, setPatterns] = useState<AgentPatternMemory[]>([])
  const [scopeFilter, setScopeFilter] = useState<string>('all')

  const isLocalMode = typeof window !== 'undefined' && driverModeFromPathname(window.location.pathname) === 'local'

  const loadPatterns = useCallback(async () => {
    const clientCached = readStoredPatterns()
    if (isLocalMode) {
      try {
        const res = await fetch('/api/git/agent/memory?limit=60')
        if (res.ok) {
          const payload = (await res.json()) as { patterns?: AgentPatternMemory[] }
          if (Array.isArray(payload.patterns)) {
            setPatterns(payload.patterns)
            upsertStoredPatterns(payload.patterns)
            return
          }
        }
      } catch {
        // Fallback to cached patterns
      }
    }
    setPatterns(clientCached)
  }, [isLocalMode])

  useEffect(() => {
    void loadPatterns()
  }, [loadPatterns])

  const scopes = useMemo(() => Array.from(new Set(patterns.map((p) => p.sourceScopeLabel).filter(Boolean))), [patterns])
  const visible = useMemo(() => (scopeFilter === 'all' ? patterns : patterns.filter((p) => p.sourceScopeLabel === scopeFilter)), [patterns, scopeFilter])

  const handleDelete = async (patternId: string) => {
    const next = patterns.filter((p) => p.patternId !== patternId)
    setPatterns(next)
    upsertStoredPatterns(next)
    if (isLocalMode) {
      try {
        await fetch(`/api/git/agent/memory?patternId=${encodeURIComponent(patternId)}`, { method: 'DELETE' })
      } catch {
        // Local state already removed
      }
    }
    notify.success(t('gitAgent.memoryDeleteSuccess' as MessageKey) || 'Memory entry deleted')
  }

  const handlePromoteToSkill = async (pattern: AgentPatternMemory) => {
    const skill = await promotePatternMemoryToSkill(pattern)
    const updatedList = patterns.map((p) => (p.patternId === pattern.patternId ? { ...p, promotedSkillId: skill.id, updatedAt: skill.updatedAt } : p))
    setPatterns(updatedList)
    upsertStoredPatterns(updatedList)
    if (isLocalMode) {
      try {
        await fetch('/api/git/agent/memory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'promote_pattern', patternId: pattern.patternId, skillId: skill.id }),
        })
      } catch {
        // Ignore background sync failure
      }
    }
    notify.success(t('gitAgent.memoryPromoteSuccess' as MessageKey, { name: pattern.title }) || `Promoted to Skill "${pattern.title}"`)
  }

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-2">
          <LuBrain className="size-4 text-accent" />
          <span>{t('gitAgent.memoryPatternsTitle' as MessageKey) || 'Distilled Agent Memory & Practices'}</span>
        </div>
      }
      description={
        t('gitAgent.memoryPatternsDesc' as MessageKey) ||
        'Reusable procedures, file pointers, and conventions learned across repositories. Promote useful practices into permanent Skills or delete outdated entries.'
      }
    >
      <div className="flex flex-col gap-2.5">
        {scopes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setScopeFilter('all')}
              className={cn(
                'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                scopeFilter === 'all' ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
              )}
            >
              {t('gitAgent.memoryFilterAll' as MessageKey, { count: patterns.length }) || `All (${patterns.length})`}
            </button>
            {scopes.map((scope) => (
              <button
                key={scope}
                type="button"
                onClick={() => setScopeFilter(scope)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  scopeFilter === scope ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
                )}
              >
                {scope}
              </button>
            ))}
          </div>
        )}

        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-paper-2 p-6 text-center text-[11px] text-ink-soft">
            {t('gitAgent.memoryPatternsEmpty' as MessageKey) || 'No distilled practices yet.'}
          </div>
        ) : (
          visible.map((pat) => (
            <div key={pat.patternId} className="flex flex-col gap-1.5 rounded-lg border border-line bg-panel p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="truncate font-semibold text-ink">{pat.title}</span>
                  <Badge size="mini" tone="neutral" className="inline-flex items-center gap-1">
                    <LuFolderGit2 className="size-2.5" aria-hidden="true" />
                    <span>{pat.sourceScopeLabel}</span>
                  </Badge>
                  <Badge size="mini" tone="accent">
                    {pat.kind}
                  </Badge>
                  {pat.promotedSkillId && (
                    <Badge size="mini" tone="ok">
                      {t('gitAgent.memoryPromotedBadge' as MessageKey) || 'Promoted'}
                    </Badge>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!pat.promotedSkillId && (
                    <Button type="button" size="sm" variant="default" onClick={() => void handlePromoteToSkill(pat)}>
                      <LuSparkles className="size-3 mr-1" />
                      <span>{t('gitAgent.memoryPromoteSkillBtn' as MessageKey) || 'Promote to Skill'}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('gitAgent.memoryDeleteBtn' as MessageKey) || 'Delete'}
                    onClick={() => void handleDelete(pat.patternId)}
                  >
                    <LuTrash2 className="size-3.5 text-ink-soft hover:text-fail" />
                  </Button>
                </div>
              </div>

              <p className="whitespace-pre-line text-[11px] leading-relaxed text-ink-soft">{pat.patternDigest}</p>

              {pat.referenceFiles.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5 font-mono text-[10px] text-ink-soft">
                  {pat.referenceFiles.slice(0, 5).map((f) => (
                    <span key={f} className="rounded bg-panel-2 px-1.5 py-0.5">
                      {f}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </SettingsSectionCard>
  )
}
