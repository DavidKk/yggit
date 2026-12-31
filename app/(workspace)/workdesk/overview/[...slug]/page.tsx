import React from 'react'

import { WorkdeskPulseOverview } from '@/components/workdesk/pulse/WorkdeskPulseOverview'
import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import { parseWorkdeskSlug } from '@/lib/workdesk/pulse-routes'

export default async function WorkdeskOverviewSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>
  searchParams: Promise<{ remote?: string; branch?: string; file?: string; lines?: string }>
}) {
  const { slug } = await params
  const search = await searchParams
  const target = parseWorkdeskSlug('overview', slug, search.remote)
  const markedLines = serializeLineMarks(parseLineMarks(search.lines)) || undefined

  return (
    <WorkdeskPulseOverview
      repoSlug={target?.repoSlug}
      repoKey={target?.repoKey}
      remoteUrl={target?.remoteUrl}
      repoName={target?.repoName}
      branch={search.branch}
      commitHash={target?.commitHash}
      initialFilePath={search.file}
      initialMarkedLines={markedLines}
    />
  )
}
