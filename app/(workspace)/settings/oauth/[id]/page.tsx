import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '编辑 Git 平台 OAuth — 设置 — Yggit',
  description: '修改 Git 平台 OAuth 应用配置与加密密钥。',
}

export default async function SettingsOAuthDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="oauth" itemId={decodeURIComponent(id)} />
    </Suspense>
  )
}
