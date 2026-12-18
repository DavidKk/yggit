import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新增团队服务 — 设置 — Yggit',
  description: '绑定新的 Team Server 并支持多团队一键切换。',
}

export default function SettingsTeamNewPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="team" itemId="new" />
    </Suspense>
  )
}
