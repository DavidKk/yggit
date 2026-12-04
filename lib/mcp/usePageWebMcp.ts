'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'

import { recordLog } from '@/lib/logger'

import { publishLivePageTools } from './live-page-tools'
import { registerPageTools } from './register-page-tools'
import { getDocumentModelContext, type WebMcpToolDefinition } from './webmcp'

export function usePageWebMcp(scope: string | null, buildTools: (signal: AbortSignal) => WebMcpToolDefinition[]): () => void {
  const buildToolsRef = useRef(buildTools)
  const controllerRef = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    buildToolsRef.current = buildTools
  }, [buildTools])

  useLayoutEffect(() => {
    if (scope === null) return
    const controller = new AbortController()
    controllerRef.current = controller
    const tools = buildToolsRef.current(controller.signal)
    const unpublish = publishLivePageTools(scope, tools)

    if (typeof window !== 'undefined' && window.isSecureContext && getDocumentModelContext()) {
      try {
        void registerPageTools(tools, controller).catch((error) => {
          recordLog('error', 'mcp', 'WebMCP page tool registration failed.', error)
        })
      } catch (error) {
        controller.abort()
        recordLog('error', 'mcp', 'WebMCP page tool setup failed.', error)
      }
    }

    return () => {
      unpublish()
      controller.abort()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [scope])

  return useCallback(() => controllerRef.current?.abort(), [])
}
