import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '接入令牌 — 设置 — Yggit',
  description: '管理当前团队下签发的 yggit_pat_* 个人接入令牌，供外部编码 Agent 连接 Team MCP。',
}

export default function SettingsTokensPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="tokens" />
    </Suspense>
  )
}
