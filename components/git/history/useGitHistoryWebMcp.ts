'use client'

import { usePathname } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { buildGitHistoryTools, type GitHistoryToolContext } from '@/components/git/history/history-webmcp-tools'
import { buildGitHistoryWriteTools, type CenterWriteConfirmKind, type CenterWriteConfirmPayload } from '@/components/git/history/history-write-webmcp-tools'
import type { sidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import { useT } from '@/components/i18n/LocaleProvider'
import { readAgentPermissionMode, shouldRequireAgentApproval } from '@/lib/agent/permissions'
import { getDriverMode } from '@/lib/git/driver'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

const confirmDescriptions = {
  mergeBranch: 'git.operations.confirmMergeBranch',
  rebaseBranch: 'git.operations.confirmRebaseBranch',
  rebaseContinue: 'git.operations.confirmRebaseContinue',
  rebaseAbort: 'git.operations.confirmRebaseAbort',
  cherryPick: 'git.operations.confirmCherryPick',
  cherryPickContinue: 'git.operations.confirmCherryPickContinue',
  cherryPickAbort: 'git.operations.confirmCherryPickAbort',
  revertCommit: 'git.operations.confirmRevertCommit',
  resetBranch: 'git.operations.confirmResetBranch',
  createTag: 'git.operations.confirmCreateTag',
  pushBranch: 'git.operations.confirmPushBranch',
  pullBranch: 'git.operations.confirmPullBranch',
  renameBranch: 'git.operations.confirmRenameBranch',
  deleteBranch: 'git.operations.confirmDeleteBranch',
} as const satisfies Record<CenterWriteConfirmKind, string>

function isGitPage(pathname: string) {
  const path = stripLocalPrefix(pathname)
  return path === '/git' || path.startsWith('/git/')
}

type Options = Omit<GitHistoryToolContext, 'mode' | 'source'> & {
  scope: string | null
  source: ReturnType<typeof sidebarToolSource> | null
  writable: boolean
  refresh: (isActive: () => boolean) => Promise<void>
}

export function useGitHistoryWebMcp({ scope, source, writable, refresh, ...contextProps }: Options) {
  const pathname = usePathname()
  const mode = driverModeFromPathname(pathname)
  const t = useT()
  const confirm = useOptionalConfirm()
  const latestRef = useRef<{ scope: string | null; context: GitHistoryToolContext; refresh: Options['refresh'] } | null>(null)
  const i18nRef = useRef({ t, confirm })

  useLayoutEffect(() => {
    i18nRef.current = { t, confirm }
    latestRef.current = scope && source ? { scope, context: { ...contextProps, mode, source }, refresh } : null
  })

  usePageWebMcp(scope && source ? JSON.stringify(['history', scope, writable]) : null, (signal) => {
    if (!source) return []
    const getActive = () => {
      const latest = latestRef.current
      if (signal.aborted || !latest || latest.scope !== scope || mode !== getDriverMode() || !isGitPage(window.location.pathname)) {
        return null
      }
      return latest
    }

    const readNavTools = buildGitHistoryTools(source, () => getActive()?.context ?? null)
    const writeTools = buildGitHistoryWriteTools(source, writable, () => {
      const active = getActive()
      if (!active) return null
      return {
        mode: active.context.mode,
        source: active.context.source,
        view: active.context.view,
        commits: active.context.commits,
        writable,
        refresh: active.refresh,
        confirmWrite(payload: CenterWriteConfirmPayload) {
          const risk = ['resetBranch', 'deleteBranch', 'rebaseAbort', 'cherryPickAbort'].includes(payload.kind) || payload.variant === 'fail' ? 'destructive' : 'write'
          if (!shouldRequireAgentApproval(readAgentPermissionMode(), risk)) {
            return Promise.resolve(true)
          }
          const { t, confirm } = i18nRef.current
          return (
            confirm?.({
              signal,
              title: t('git.operations.confirmCenterAction'),
              description: t(confirmDescriptions[payload.kind], {
                repo: payload.repo,
                branch: payload.branch,
                target: payload.target,
                mode: payload.mode ?? '',
                summary: payload.summary ?? '',
                tag: payload.tag ?? '',
                remote: payload.remote ?? 'origin',
              }),
              confirmVariant: payload.variant ?? 'warn',
            }) ?? Promise.resolve(false)
          )
        },
      }
    })

    return [...readNavTools, ...writeTools]
  })
}
