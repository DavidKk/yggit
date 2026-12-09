'use client'

import React from 'react'
import { LuCaseSensitive, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import type { GitCaseIssue } from '@/lib/git/case-sensitivity'
import { cn } from '@/lib/utils'

interface CaseSensitivityBannerProps {
  issues: GitCaseIssue[]
  onFix: () => void | Promise<void>
}

export function CaseSensitivityBanner({ issues, onFix }: CaseSensitivityBannerProps) {
  const t = useT()
  const actionable = issues.filter((issue) => issue.kind === 'collision' || !issue.staged)
  if (actionable.length === 0) return null

  const collisions = actionable.filter((issue) => issue.kind === 'collision')
  const isCollision = collisions.length > 0
  const headline = isCollision
    ? (t('git.operations.caseCollisionNotice') || '{count} case-collision path(s) in Git index').replace('{count}', String(collisions.length))
    : (t('git.operations.caseRenameNotice') || '{count} case-only path rename(s) detected').replace('{count}', String(actionable.length))

  const previewList = actionable
    .slice(0, 2)
    .map((issue) => (issue.kind === 'collision' ? issue.paths.join(' / ') : `${issue.oldPath} -> ${issue.newPath}`))
    .join(', ')
  const suffix = actionable.length > 2 ? ` (+${actionable.length - 2})` : ''

  return (
    <div
      data-testid="worktree-case-warning-banner"
      className={cn(
        'flex items-center justify-between gap-2 border-t px-2.5 py-1.5 text-[11px]',
        isCollision ? 'border-fail/30 bg-fail/10 text-fail' : 'border-warn/30 bg-warn/10 text-warn'
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {isCollision ? <LuTriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : <LuCaseSensitive className="size-3.5 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{headline}</div>
          {previewList && (
            <div className="truncate font-mono text-[10px] opacity-85" title={`${previewList}${suffix}`}>
              {previewList}
              {suffix}
            </div>
          )}
        </div>
      </div>
      <Button type="button" size="xs" variant="default" data-testid="worktree-fix-case-btn" onClick={() => void onFix()} className="shrink-0">
        {t('git.operations.fixCaseBtn') || 'Fix & Stage'}
      </Button>
    </div>
  )
}
