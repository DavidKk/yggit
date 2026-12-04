import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '新建 System Prompt — 设置 — Yggit',
  description: '创建新的自定义 Yggi System Prompt 并在模型接入中按需引用。',
}

export default function NewSystemPromptPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="prompts" promptId="new" />
    </Suspense>
  )
}
