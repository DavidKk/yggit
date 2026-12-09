'use client'

import { useRef } from 'react'

import { buildSkillsWebMcpTools, type SkillsWebMcpContext } from '@/components/git/agent/settings/skills-webmcp-tools'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'

export function useSkillsWebMcp(context: SkillsWebMcpContext, enabled: boolean = true) {
  const latestRef = useRef<SkillsWebMcpContext | null>(null)
  latestRef.current = context

  usePageWebMcp(enabled ? 'skills:list' : null, (signal) => buildSkillsWebMcpTools(() => (signal.aborted ? null : latestRef.current)))
}
