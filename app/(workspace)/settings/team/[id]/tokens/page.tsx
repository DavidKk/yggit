import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '接入令牌管理 — 设置 — Yggit',
  description: '管理当前团队下外部编码 Agent (Team MCP) 的个人接入令牌与有效期。',
}

export default async function SettingsTeamTokensPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" itemId={decodeURIComponent(id)} subView="tokens" />
    </Suspense>
  )
}
