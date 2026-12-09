import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'

export const metadata: Metadata = {
  title: 'Workdesk Task Configuration — Settings — Yggit',
  description: 'Configure Workdesk lane, detection trigger timing, and scope filters for a Skill.',
}

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function WorkdeskRuleDetailPage({ params }: PageProps) {
  const { id } = await params
  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="workdesk" workdeskSkillId={decodeURIComponent(id)} />
    </Suspense>
  )
}
