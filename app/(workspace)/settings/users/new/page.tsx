import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '添加成员 — 设置 — Yggit',
  description: '创建新的成员账号并分配角色权限。',
}

export default function SettingsUserNewPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="users" itemId="new" />
    </Suspense>
  )
}
