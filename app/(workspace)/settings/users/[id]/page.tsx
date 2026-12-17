import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '成员详情 — 设置 — Yggit',
  description: '修改成员显示名称、角色权限、分组与启用状态。',
}

export default async function SettingsUserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="users" itemId={decodeURIComponent(id)} />
    </Suspense>
  )
}
