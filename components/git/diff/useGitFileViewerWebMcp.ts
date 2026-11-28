'use client'

import { usePathname } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'

import { buildGitFileViewerTools, type GitFileViewerToolContext } from '@/components/git/diff/file-viewer-webmcp-tools'
import type { sidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import { getDriverMode } from '@/lib/git/driver'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

function isGitPage(pathname: string) {
  const path = stripLocalPrefix(pathname)
  return path === '/git' || path.startsWith('/git/')
}

type Options = Omit<GitFileViewerToolContext, 'mode' | 'source'> & {
  scope: string | null
  source: ReturnType<typeof sidebarToolSource> | null
}

export function useGitFileViewerWebMcp({ scope, source, ...props }: Options) {
  const pathname = usePathname()
  const mode = driverModeFromPathname(pathname)
  const latestRef = useRef<{ scope: string | null; context: GitFileViewerToolContext } | null>(null)

  useLayoutEffect(() => {
    latestRef.current = scope && source ? { scope, context: { ...props, mode, source } } : null
  })

  usePageWebMcp(scope && source ? JSON.stringify(['file-viewer', scope]) : null, (signal) => {
    if (!source) return []
    return buildGitFileViewerTools(source, () => {
      const latest = latestRef.current
      if (signal.aborted || !latest || latest.scope !== scope || mode !== getDriverMode() || !isGitPage(window.location.pathname)) {
        return null
      }
      return latest.context
    })
  })
}
