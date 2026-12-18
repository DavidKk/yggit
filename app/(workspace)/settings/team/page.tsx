import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '团队服务 — 设置 — Yggit',
  description: '配置 Team Server 连接、视图切换（个人视图 / 团队视图）与个人访问令牌。',
}

export default function SettingsTeamPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" />
    </Suspense>
  )
}
