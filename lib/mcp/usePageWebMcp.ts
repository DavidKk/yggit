'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'

import { recordLog } from '@/lib/logger'

import { registerPageTools } from './register-page-tools'
import { getDocumentModelContext, type WebMcpToolDefinition } from './webmcp'

export function usePageWebMcp(scope: string | null, buildTools: (signal: AbortSignal) => WebMcpToolDefinition[]): () => void {
  const buildToolsRef = useRef(buildTools)
  const controllerRef = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    buildToolsRef.current = buildTools
  }, [buildTools])

  useLayoutEffect(() => {
    if (scope === null || !window.isSecureContext || !getDocumentModelContext()) return
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      void registerPageTools(buildToolsRef.current(controller.signal), controller).catch((error) => {
        recordLog('error', 'mcp', 'WebMCP page tool registration failed.', error)
      })
    } catch (error) {
      controller.abort()
      recordLog('error', 'mcp', 'WebMCP page tool setup failed.', error)
    }
    return () => {
      controller.abort()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [scope])

  return useCallback(() => controllerRef.current?.abort(), [])
}
