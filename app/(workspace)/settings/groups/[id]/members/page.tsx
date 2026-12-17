import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '分组成员配置 — 设置 — Yggit',
  description: '为指定团队分组独立添加或移除成员。',
}

export default async function SettingsGroupMembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="groups" itemId={decodeURIComponent(id)} subView="members" />
    </Suspense>
  )
}
