import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新增接入令牌 — 设置 — Yggit',
  description: '创建团队专属 yggit_pat_* 个人接入令牌并设置有效期与权限范围。',
}

export default async function SettingsTeamTokenNewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" itemId={decodeURIComponent(id)} subView="tokens" detailId="new" />
    </Suspense>
  )
}
