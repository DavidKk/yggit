import React from 'react'

import { WorkdeskBranchesTab } from '@/components/workdesk/pulse/WorkdeskBranchesTab'
import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import { parseWorkdeskSlug } from '@/lib/workdesk/pulse-routes'

export default async function WorkdeskBranchesSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>
  searchParams: Promise<{ remote?: string; branch?: string; file?: string; lines?: string }>
}) {
  const { slug } = await params
  const search = await searchParams
  const target = parseWorkdeskSlug('branches', slug, search.remote)
  const markedLines = serializeLineMarks(parseLineMarks(search.lines)) || undefined

  return (
    <WorkdeskBranchesTab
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
