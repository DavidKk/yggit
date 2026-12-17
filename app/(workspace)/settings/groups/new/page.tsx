import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新建分组 — 设置 — Yggit',
  description: '创建新的团队分组并维护说明信息。',
}

export default function SettingsGroupNewPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="groups" itemId="new" />
    </Suspense>
  )
}
