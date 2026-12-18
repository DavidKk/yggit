import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '成员管理 — 设置 — Yggit',
  description: '集中管理团队成员账号、角色权限、所属分组与账号状态。',
}

export default function SettingsUsersPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="users" />
    </Suspense>
  )
}
