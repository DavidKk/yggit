import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '团队治理与门禁 — 设置 — Yggit',
  description: '管理成员端锁定策略与 MR 自动化检测门禁规则。',
}

export default function SettingsGovernancePage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="governance" />
    </Suspense>
  )
}
