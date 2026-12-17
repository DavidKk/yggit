import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新增 Git 平台 OAuth — 设置 — Yggit',
  description: '添加 GitHub 或 GitLab OAuth 应用，供全员免填授权。',
}

export default function SettingsOAuthNewPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="oauth" itemId="new" />
    </Suspense>
  )
}
