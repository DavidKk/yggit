import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '管理团队服务 — 设置 — Yggit',
  description: '修改团队显示别名或重新登录当前团队服务器。',
}

export default async function SettingsTeamDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" itemId={decodeURIComponent(id)} />
    </Suspense>
  )
}
