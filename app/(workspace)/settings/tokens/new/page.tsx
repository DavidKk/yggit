import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新增接入令牌 — 设置 — Yggit',
  description: '创建团队专属 yggit_pat_* 令牌，可自定义生效时长与 MCP 能力范围。',
}

export default function SettingsTokenNewPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="tokens" itemId="new" />
    </Suspense>
  )
}
