'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { type ComponentProps, useEffect, useState } from 'react'
import { LuMonitor } from 'react-icons/lu'

import { GitLogPage } from '@/components/git/GitLogPage'
import { useT } from '@/components/i18n/LocaleProvider'
import { Spinner } from '@/components/sk'
import { useMobileShellActive } from '@/lib/mobile-app/runtime-config'
import { resolveMobileWorkdeskRedirectFromGitUrl } from '@/lib/workdesk/pulse-routes'

export type GitShellBoundaryProps = ComponentProps<typeof GitLogPage>

/**
 * Keeps `/git` as a pure PC-only 3-column Git workbench.
 * On mobile viewports:
 * - Online `/git/...` share links transparently redirect to the canonical `/workdesk/risks/...` or `/workdesk/overview/...` route.
 * - Pure local/worktree links display a clear desktop-only notice.
 */
export function GitShellBoundary(props: GitShellBoundaryProps) {
  const isMobileShell = useMobileShellActive()
  const router = useRouter()
  const t = useT()
  const [desktopOnly, setDesktopOnly] = useState(false)

  useEffect(() => {
    if (!isMobileShell || typeof window === 'undefined') {
      setDesktopOnly(false)
      return
    }
    const resolved = resolveMobileWorkdeskRedirectFromGitUrl({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    })
    if (resolved.desktopOnly) {
      setDesktopOnly(true)
      return
    }
    if (resolved.href) {
      router.replace(resolved.href)
    }
  }, [isMobileShell, router])

  if (isMobileShell) {
    if (desktopOnly) {
      return (
        <div data-testid="mobile-git-desktop-only-notice" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-paper px-6 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl border border-line bg-panel text-accent">
            <LuMonitor className="size-5" aria-hidden="true" />
          </div>
          <div className="max-w-xs space-y-1">
            <h1 className="m-0 text-sm font-semibold text-ink">{t('gitAgent.workdeskDesktopOnlyTitle') || 'Desktop-only local workspace link'}</h1>
            <p className="m-0 text-xs leading-relaxed text-ink-soft">
              {t('gitAgent.workdeskDesktopOnlyDesc') || 'This link points to an uncommitted local worktree or offline repository. Please open it in Yggit on desktop.'}
            </p>
          </div>
          <Link
            href="/workdesk/overview"
            className="mt-1 inline-flex h-8 items-center justify-center rounded-md border border-accent/40 bg-accent/12 px-3 text-xs font-semibold text-accent"
          >
            {t('gitAgent.workdeskBackToOverviewBtn') || 'Go to Workdesk Overview'}
          </Link>
        </div>
      )
    }

    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-paper">
        <Spinner className="size-5 text-accent" />
      </div>
    )
  }

  return <GitLogPage {...props} />
}
