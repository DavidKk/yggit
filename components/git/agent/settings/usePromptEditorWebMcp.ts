'use client'

import { useLayoutEffect, useRef } from 'react'

import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

import { buildPromptEditorWebMcpTools, type PromptEditorWebMcpContext } from './prompt-webmcp-tools'

type Options = PromptEditorWebMcpContext & {
  enabled?: boolean
  scopeKey: string
}

export function usePromptEditorWebMcp({ enabled = true, scopeKey, ...contextProps }: Options) {
  const latestRef = useRef<PromptEditorWebMcpContext | null>(null)

  useLayoutEffect(() => {
    latestRef.current = enabled ? contextProps : null
  })

  usePageWebMcp(enabled ? `prompt-editor:${scopeKey}` : null, (signal) => buildPromptEditorWebMcpTools(() => (signal.aborted ? null : latestRef.current)))
}
