import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '操作权限 — 设置 — Yggit',
  description: '统一配置 Agent 操作审批模式与 LOCAL 模式兜底 Git 命令安全边界。',
}

export default function SettingsPermissionsPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="permissions" />
    </Suspense>
  )
}
