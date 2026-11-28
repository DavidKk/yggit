'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'

import { driverModeFromPathname, stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

import { buildProjectMenuTools, type ProjectMenuToolContext } from './webmcp-tools'

function pageScope(pathname: string | null, workdesk: boolean) {
  if (!pathname) return null
  const page = workdesk ? '/workdesk' : '/git'
  const path = stripLocalPrefix(pathname)
  return path === page || path.startsWith(`${page}/`) ? `${driverModeFromPathname(pathname)}:${page}` : null
}

export function useProjectMenuWebMcp(workdesk: boolean, context: Omit<ProjectMenuToolContext, 'openWorkdesk'>) {
  const pathname = usePathname()
  const router = useRouter()
  const scope = pageScope(pathname, workdesk)
  const current = useRef(context)

  useLayoutEffect(() => {
    current.current = context
  }, [context])

  usePageWebMcp(scope, () =>
    buildProjectMenuTools(() => {
      if (scope !== pageScope(window.location.pathname, workdesk)) return null
      return {
        ...current.current,
        openWorkdesk() {
          current.current.close()
          if (!workdesk) {
            router.push(withDriverModePath('/workdesk', driverModeFromPathname(window.location.pathname)))
          }
          return { ok: true, status: workdesk ? 'already_open' : 'accepted' }
        },
      }
    })
  )
}
