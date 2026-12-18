import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: '个人安全 — 设置 — Yggit',
  description: '查看当前团队账号身份并修改个人登录密码。',
}

export default function SettingsSecurityPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="security" />
    </Suspense>
  )
}
