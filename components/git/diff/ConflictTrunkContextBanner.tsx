'use client'

import React, { useEffect, useState } from 'react'
import { LuBot, LuGitMerge } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button } from '@/components/sk'
import { quoteToAgent } from '@/lib/agent/agent-quote'
import { getDriverMode } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

interface TrunkConflictContextPayload {
  repoKey: string
  repoAlias: string
  branch: string
  targetRef: string
  behindCount: number
  recentCommitsSummary: string[]
  upstreamRemovedSymbols: string[]
  removedDependencies: string[]
  predictedConflictFiles: string[]
  aiSummary?: string
}

export function ConflictTrunkContextBanner({ repo, filePath, conflictActive }: { repo: string; filePath: string; conflictActive: boolean }) {
  const t = useT()
  const [context, setContext] = useState<TrunkConflictContextPayload | null>(null)

  useEffect(() => {
    if (!conflictActive || !repo || getDriverMode() !== 'local' || process.env.NODE_ENV === 'test') return
    let active = true
    void fetch(`/api/git/workdesk/conflict-context?repo=${encodeURIComponent(repo)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { context?: TrunkConflictContextPayload | null } } | null) => {
        if (active && json?.data?.context) {
          setContext(json.data.context)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [conflictActive, repo])

  if (!conflictActive || !context) return null

  const handleAskAgent = () => {
    const sections = [
      `请结合主干同步缓存上下文协助分析文件 ${filePath} 的合并冲突：`,
      `- 仓库/分支：${context.repoAlias} / ${context.branch} (对比 ${context.targetRef}，落后 ${context.behindCount} 个提交)`,
      context.aiSummary ? `- 预先风险摘要：${context.aiSummary}` : '',
      context.recentCommitsSummary.length ? `- 近期合入主干：\n  ${context.recentCommitsSummary.slice(0, 6).join('\n  ')}` : '',
      context.upstreamRemovedSymbols.length ? `- 上游已删除符号/import：\n  ${context.upstreamRemovedSymbols.slice(0, 8).join('\n  ')}` : '',
      context.removedDependencies.length ? `- 上游已删除依赖：${context.removedDependencies.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    quoteToAgent({
      title: `${filePath} (${context.targetRef})`,
      kind: 'file',
      path: filePath,
      repoId: repo,
      branch: context.branch,
      context: sections,
      prompt: sections,
    })
  }

  return (
    <div
      data-testid="conflict-trunk-context-banner"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-info/20 bg-info/8 px-3 py-1.5 text-[11px] text-ink"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <LuGitMerge className="size-3.5 shrink-0 text-info" aria-hidden="true" />
        <Badge tone="info" size="mini" className="shrink-0">
          {t('workdesk.customTasks.conflictTrunkBanner' as MessageKey, {
            target: context.targetRef,
            count: context.behindCount,
          }) || `${context.targetRef} (+${context.behindCount})`}
        </Badge>
        <span className="truncate text-ink-soft">{context.aiSummary || context.recentCommitsSummary[0] || ''}</span>
      </div>
      <Button type="button" size="xs" variant="accent" onClick={handleAskAgent} className="h-6 shrink-0 gap-1 px-2 text-[11px]">
        <LuBot className="size-3" aria-hidden="true" />
        <span>{t('workdesk.customTasks.conflictAskAgentBtn' as MessageKey) || 'Ask Agent with Trunk Context'}</span>
      </Button>
    </div>
  )
}
