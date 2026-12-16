import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '授权管理 — 设置 — Yggit',
  description: '统一管理个人在 GitHub 与 GitLab 平台的账号授权与个人访问令牌。',
}

export default function SettingsAuthPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="auth" />
    </Suspense>
  )
}
