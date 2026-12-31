import { redirect } from 'next/navigation'
import React from 'react'

import { WorkdeskRisksTab } from '@/components/workdesk/pulse/WorkdeskRisksTab'
import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import { buildWorkdeskTabHref, parseWorkdeskSlug } from '@/lib/workdesk/pulse-routes'

export async function renderWorkdeskRisksSlugPage(
  params: Promise<{ slug: string[] }>,
  searchParams: Promise<{ remote?: string; branch?: string; file?: string; lines?: string }>,
  mode: 'edge' | 'local'
) {
  const { slug } = await params
  const search = await searchParams
  const target = parseWorkdeskSlug('risks', slug, search.remote)

  // Legacy commit-evidence share links (`/workdesk/risks/<repo>/commit/<hash>`) redirect to Tab 1 (`overview`).
  if (target?.commitHash) {
    const markedLines = serializeLineMarks(parseLineMarks(search.lines)) || undefined
    redirect(
      buildWorkdeskTabHref('overview', {
        repoSlug: target.repoSlug,
        remoteUrl: target.remoteUrl,
        branch: search.branch,
        commitHash: target.commitHash,
        file: search.file,
        lines: markedLines,
        mode,
      })
    )
  }

  return <WorkdeskRisksTab repoSlug={target?.repoSlug} repoKey={target?.repoKey} remoteUrl={target?.remoteUrl} repoName={target?.repoName} />
}

export default async function WorkdeskRisksSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>
  searchParams: Promise<{ remote?: string; branch?: string; file?: string; lines?: string }>
}) {
  return renderWorkdeskRisksSlugPage(params, searchParams, 'edge')
}
