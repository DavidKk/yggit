'use client'

import { useLayoutEffect, useRef } from 'react'

import { buildWorkdeskTools, type WorkdeskToolContext } from '@/components/workdesk/workdesk-webmcp-tools'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

type Options = WorkdeskToolContext & {
  enabled?: boolean
  scopeKey: string
}

export function useWorkdeskWebMcp({ enabled = true, scopeKey, ...contextProps }: Options) {
  const latestRef = useRef<WorkdeskToolContext | null>(null)

  useLayoutEffect(() => {
    latestRef.current = enabled ? contextProps : null
  })

  usePageWebMcp(enabled ? `workdesk:${scopeKey}` : null, (signal) => buildWorkdeskTools(() => (signal.aborted ? null : latestRef.current)))
}
