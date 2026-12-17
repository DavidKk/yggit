import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '系统提示词 — 设置 — Yggit',
  description: '管理 Yggi Agent 的标准预设、小模型预设与多套自定义系统提示词。',
}

export default function SettingsPromptsPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="prompts" />
    </Suspense>
  )
}
