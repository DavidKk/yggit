import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '编辑分组 — 设置 — Yggit',
  description: '修改分组名称与说明。',
}

export default async function SettingsGroupDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="groups" itemId={decodeURIComponent(id)} />
    </Suspense>
  )
}
