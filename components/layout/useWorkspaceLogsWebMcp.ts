'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'

import { driverModeFromPathname, withDriverModePath } from '@/lib/git/route-mode'
import { buildWorkspaceLogsTools, type WorkspaceLogsToolContext } from '@/lib/mcp/logs-webmcp-tools'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

/**
 * Registers workspace-wide diagnostic log and Agent trace WebMCP tools across all workspace pages.
 */
export function useWorkspaceLogsWebMcp() {
  const router = useRouter()
  const pathname = usePathname() || '/'
  const contextRef = useRef<WorkspaceLogsToolContext | null>(null)

  useLayoutEffect(() => {
    const mode = driverModeFromPathname(pathname)
    contextRef.current = {
      openLogsPage(tab) {
        router.push(withDriverModePath(tab === 'context' ? '/dev/agent-logs' : '/dev/logs', mode))
      },
    }
  }, [pathname, router])

  usePageWebMcp('workspace-logs', () => buildWorkspaceLogsTools(() => contextRef.current))
}
