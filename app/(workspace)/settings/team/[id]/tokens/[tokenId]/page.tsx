import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '编辑接入令牌 — 设置 — Yggit',
  description: '调整外部编码 Agent 接入令牌备注名称、有效期策略与能力权限。',
}

export default async function SettingsTeamTokenDetailPage({ params }: { params: Promise<{ id: string; tokenId: string }> }) {
  const { id, tokenId } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" itemId={decodeURIComponent(id)} subView="tokens" detailId={decodeURIComponent(tokenId)} />
    </Suspense>
  )
}
