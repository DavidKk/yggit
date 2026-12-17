import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '分组管理 — 设置 — Yggit',
  description: '集中管理团队人员分组与组内成员归属。',
}

export default function SettingsGroupsPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="groups" />
    </Suspense>
  )
}
