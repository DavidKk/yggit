import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '本地数据存储 — 设置 — Yggit',
  description: '查看应用数据目录、模块体积占用或清理本地缓存。',
}

export default function SettingsStoragePage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="storage" />
    </Suspense>
  )
}
