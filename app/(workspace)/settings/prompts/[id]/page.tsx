import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: 'System Prompt 详情 — 设置 — Yggit',
  description: '查看内置只读预设或编辑自定义 System Prompt 详情内容。',
}

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function SystemPromptDetailPage({ params }: PageProps) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="prompts" promptId={decodeURIComponent(id)} />
    </Suspense>
  )
}
