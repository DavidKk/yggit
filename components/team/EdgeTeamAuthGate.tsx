'use client'

import { usePathname, useRouter } from 'next/navigation'
import React, { type ReactNode, useEffect, useRef, useState } from 'react'

import { useGitDriver } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { doesEdgeRequireTeamLogin } from '@/lib/team/edge-client-binding'

const TEAM_BINDING_UPDATED_EVENT = 'yggit:team_binding_updated'

/**
 * Client-side authentication gate for Edge mode when bound to an active (unpaused) Team Server.
 * - Personal Edge (unbound or paused into Personal View) never requires login and renders immediately.
 * - Active Team Edge without a valid session never mounts GitLog / Workdesk content and redirects straight to `/login`.
 */
export function EdgeTeamAuthGate({ children }: { children: ReactNode }) {
  const { isEdge } = useGitDriver()
  const pathname = usePathname() || ''
  const router = useRouter()
  const routerRef = useRef(router)
  routerRef.current = router

  const logicalPath = stripLocalPrefix(pathname)
  const isExemptPath =
    logicalPath === '/login' || logicalPath === '/setup' || logicalPath.startsWith('/dev') || logicalPath === '/settings/team' || logicalPath.startsWith('/settings/team/')

  const [gateState, setGateState] = useState<{ checked: boolean; blocked: boolean }>(() => {
    if (!isEdge || isExemptPath) return { checked: true, blocked: false }
    if (typeof window === 'undefined') return { checked: false, blocked: false }
    const check = doesEdgeRequireTeamLogin()
    return { checked: true, blocked: check.required }
  })

  useEffect(() => {
    if (!isEdge || isExemptPath) {
      setGateState((prev) => (prev.checked && !prev.blocked ? prev : { checked: true, blocked: false }))
      return
    }

    const evaluate = () => {
      const check = doesEdgeRequireTeamLogin()
      if (check.required) {
        setGateState((prev) => (prev.checked && prev.blocked ? prev : { checked: true, blocked: true }))
        const fullNext = `${window.location.pathname}${window.location.search}`
        const qs = new URLSearchParams()
        qs.set('mode', 'edge')
        if (check.serverOrigin) qs.set('teamOrigin', check.serverOrigin)
        qs.set('next', fullNext || '/git')
        routerRef.current.replace(`/login?${qs.toString()}`)
      } else {
        setGateState((prev) => (prev.checked && !prev.blocked ? prev : { checked: true, blocked: false }))
      }
    }

    evaluate()
    window.addEventListener(TEAM_BINDING_UPDATED_EVENT, evaluate)
    window.addEventListener('storage', evaluate)
    return () => {
      window.removeEventListener(TEAM_BINDING_UPDATED_EVENT, evaluate)
      window.removeEventListener('storage', evaluate)
    }
  }, [isEdge, isExemptPath, pathname])

  if (isEdge && !isExemptPath && (!gateState.checked || gateState.blocked)) {
    return <div className="flex min-h-0 flex-1 bg-paper" data-testid="edge-team-auth-gate-pending" />
  }

  return <>{children}</>
}
