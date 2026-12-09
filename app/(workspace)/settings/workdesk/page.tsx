import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: 'Workdesk Watch Rules — Settings — Yggit',
  description: 'Configure Workdesk presets and lightweight custom watch rules.',
}

export default function SettingsWorkdeskPage() {
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="workdesk" />
    </Suspense>
  )
}
