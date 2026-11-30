import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: 'Users & Access — Settings — Yggit',
  description: 'Manage login protection, RBAC users and roles, and external authentication adapters.',
}

export default function SettingsUsersPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="users" />
    </Suspense>
  )
}
