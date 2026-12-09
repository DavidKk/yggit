import { DELTA_SNAPSHOT_TOOL_NAME } from '@/lib/agent/delta-snapshot-tool'
import { storeClientDeltaSnapshot } from '@/lib/workdesk/delta-query'
import type { DeltaBranchGroupL0, DeltaSkeletonL0, DeltaWorkdeskHeadline, StagedDeltaBundle } from '@/lib/workdesk/delta-types'

const EDGE_SNAPSHOT_TTL_MS = 4 * 60 * 60 * 1000

export function shouldSuppressProactiveBriefing(skeleton: DeltaSkeletonL0): boolean {
  if (skeleton.isBaselineInit && skeleton.workdeskHeadlines.every((h) => h.severity === 'info')) {
    return true
  }
  const hasAnomaly = skeleton.anomalies.length > 0
  const hasSeriousHeadline = skeleton.workdeskHeadlines.some((h) => h.severity === 'blocking' || h.severity === 'warning')
  const hasRiskyGroup = skeleton.groups.some(
    (g) => g.anomalyKinds.length > 0 || g.riskFlags.includes('sensitive_path') || g.riskFlags.includes('multi_contributor') || g.riskFlags.includes('large_churn')
  )
  if (!hasAnomaly && !hasSeriousHeadline && !hasRiskyGroup && skeleton.totalCommits <= 3) {
    return true
  }
  return false
}

export function serializeDeltaSkeletonForPrompt(skeleton: DeltaSkeletonL0): string {
  const payload = {
    snapshotId: skeleton.snapshotId,
    mode: skeleton.mode,
    repo: skeleton.repoAlias,
    totalCommits: skeleton.totalCommits,
    totalFilesChanged: skeleton.totalFilesChanged,
    anomalies: skeleton.anomalies.map((a) => ({
      id: a.id,
      branch: a.branch,
      kind: a.kind,
      prevShortOid: a.prevShortOid,
      currShortOid: a.currShortOid,
      prevAhead: a.prevAhead,
      prevBehind: a.prevBehind,
      currAhead: a.currAhead,
      currBehind: a.currBehind,
      summary: a.summary,
    })),
    groups: skeleton.groups.map((g) => ({
      groupId: g.groupId,
      branch: g.branch,
      topModules: g.topModules,
      commitCount: g.commitCount,
      fileCount: g.fileCount,
      contributorsCount: g.contributorsCount,
      riskFlags: g.riskFlags,
      sampleOid: g.sampleOid,
      sampleSubject: g.sampleSubject,
    })),
    remainingGroupsCount: skeleton.remainingGroupsCount,
    remainingCommitsCount: skeleton.remainingCommitsCount,
    workdeskHeadlines: skeleton.workdeskHeadlines,
  }
  return JSON.stringify(payload)
}

/**
 * Builds the concise 1-2 paragraph briefing synthesis instruction around an L0 delta skeleton.
 */
export function buildDeltaBriefingPrompt(skeleton: DeltaSkeletonL0, matchedAwarenessRules: string[] = []): string {
  const rulesSection = matchedAwarenessRules.length > 0 ? `\n[Active Awareness Rules]\n${matchedAwarenessRules.map((rule, i) => `${i + 1}. ${rule}`).join('\n')}\n` : ''

  return [
    'You are summarizing recent repository changes for the user returning to this workspace.',
    'Write STRICTLY 1 to 2 short, natural conversational paragraphs (highlight the top 1-2 concrete risks/rewrites/conflicts + give one practical next-step recommendation).',
    'Formatting rules:',
    '- Inline clickable anchors directly in sentences: mention branch names verbatim, wrap or bracket short commit hashes like `[abcd123]` or `` `abcd123` ``, and link Workdesk items using `[Label](/workdesk/tasks/<cardId>/items/<itemId>)` when cardId and itemId are present.',
    '- NEVER output headings (`#`), multi-row Markdown tables, long bullet lists, or author/file-list dumps.',
    '- NEVER speculate about who force-pushed remotely; state only observable history/ref facts.',
    `- Tool usage: answer directly from the L0 skeleton WITHOUT calling \`${DELTA_SNAPSHOT_TOOL_NAME}\` whenever the skeleton is clear enough. Call \`${DELTA_SNAPSHOT_TOOL_NAME}\` ONLY if a suspected rewrite, conflict, or multi-contributor hotspot needs confirming specific authors or file paths.`,
    rulesSection,
    `[L0 Delta Skeleton]\n${serializeDeltaSkeletonForPrompt(skeleton)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export interface EdgeBranchSummaryInput {
  name: string
  ahead?: number
  behind?: number
  tip?: string
}

/**
 * Builds a lightweight EDGE staged delta bundle purely from already-loaded client branch state and
 * Workdesk headlines without forcing deep browser history traversal.
 */
export function buildEdgeLightweightDelta(input: {
  repoKey: string
  repoAlias: string
  workdeskHeadlines: DeltaWorkdeskHeadline[]
  branches?: EdgeBranchSummaryInput[]
}): StagedDeltaBundle {
  const now = Date.now()
  const snapshotId = `edge_${now.toString(36)}`
  const groups: DeltaBranchGroupL0[] = (input.branches || [])
    .filter((b) => (b.ahead ?? 0) > 0 || (b.behind ?? 0) > 0)
    .slice(0, 15)
    .map((b, idx) => ({
      groupId: `edge_grp_${idx + 1}`,
      branch: b.name,
      ref: `refs/heads/${b.name}`,
      topModules: [],
      commitCount: (b.ahead ?? 0) + (b.behind ?? 0),
      fileCount: 0,
      contributorsCount: 0,
      riskFlags: (b.ahead ?? 0) > 0 && (b.behind ?? 0) > 0 ? ['rewrite'] : [],
      anomalyKinds: [],
      sampleOid: b.tip ? b.tip.slice(0, 7) : '',
      sampleSubject: `ahead ${b.ahead ?? 0}, behind ${b.behind ?? 0}`,
    }))

  const anomalyEvidence: Record<string, Record<string, unknown>> = {}
  for (const h of input.workdeskHeadlines) {
    anomalyEvidence[h.itemId] = {
      cardId: h.cardId,
      severity: h.severity,
      kind: h.kind,
      headline: h.headline,
      mode: 'edge',
    }
  }

  const skeleton: DeltaSkeletonL0 = {
    snapshotId,
    mode: 'edge',
    repoKey: input.repoKey,
    repoAlias: input.repoAlias,
    generatedAt: now,
    isBaselineInit: false,
    totalCommits: 0,
    totalFilesChanged: 0,
    totalGroups: groups.length,
    anomalies: [],
    groups,
    remainingGroupsCount: Math.max(0, (input.branches?.length ?? 0) - groups.length),
    remainingCommitsCount: 0,
    workdeskHeadlines: input.workdeskHeadlines,
  }

  const bundle: StagedDeltaBundle = {
    version: 1,
    snapshotId,
    mode: 'edge',
    repoKey: input.repoKey,
    repoAlias: input.repoAlias,
    generatedAt: now,
    expiresAt: now + EDGE_SNAPSHOT_TTL_MS,
    skeleton,
    commits: [],
    fileHotspots: [],
    anomalyEvidence,
  }

  storeClientDeltaSnapshot(bundle)
  return bundle
}
