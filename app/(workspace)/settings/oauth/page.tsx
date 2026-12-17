import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: 'Git 平台免配 OAuth — 设置 — Yggit',
  description: '配置团队统一的 GitHub / GitLab OAuth 应用。',
}

export default function SettingsOAuthPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="oauth" />
    </Suspense>
  )
}
