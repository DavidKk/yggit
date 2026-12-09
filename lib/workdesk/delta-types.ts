/**
 * Shared types for Workdesk local baseline ref snapshots, L0 compressed delta skeletons,
 * L1/L2 staged update bundles, and the `yggit_inspect_delta_snapshot` drill-down query service.
 */

export type RefRewriteAnomalyKind = 'non_ff_rewrite' | 'old_tip_unreachable' | 'behind_to_ahead_flip' | 'ref_vanished'

export interface LocalRefSnapshotEntry {
  ref: string
  name: string
  kind: 'local' | 'remote'
  tipOid: string
  upstream?: string
  ahead: number
  behind: number
}

export interface LocalRepoBaselineSnapshot {
  version: 1
  repoKey: string
  repoPath: string
  capturedAt: number
  refs: Record<string, LocalRefSnapshotEntry>
}

export interface RefRewriteAnomaly {
  id: string
  ref: string
  branch: string
  kind: RefRewriteAnomalyKind
  prevShortOid: string
  currShortOid: string
  prevOid?: string
  currOid?: string
  prevAhead: number
  prevBehind: number
  currAhead: number
  currBehind: number
  summary: string
}

export type DeltaRiskFlag = 'rewrite' | 'vanished' | 'multi_contributor' | 'large_churn' | 'sensitive_path'

/**
 * L0 compressed cluster sent to the Agent in the initial briefing pass.
 * Intentionally omits commit authors, full changed file lists, and commit bodies.
 */
export interface DeltaBranchGroupL0 {
  groupId: string
  branch: string
  ref: string
  topModules: string[]
  commitCount: number
  fileCount: number
  contributorsCount: number
  riskFlags: DeltaRiskFlag[]
  anomalyKinds: RefRewriteAnomalyKind[]
  sampleOid: string
  sampleSubject: string
}

export interface DeltaWorkdeskHeadline {
  itemId: string
  cardId: string
  severity: 'blocking' | 'warning' | 'info'
  kind: string
  headline: string
}

export interface DeltaSkeletonL0 {
  snapshotId: string
  mode: 'local' | 'edge'
  repoKey: string
  repoAlias: string
  generatedAt: number
  isBaselineInit: boolean
  totalCommits: number
  totalFilesChanged: number
  totalGroups: number
  anomalies: RefRewriteAnomaly[]
  groups: DeltaBranchGroupL0[]
  remainingGroupsCount: number
  remainingCommitsCount: number
  workdeskHeadlines: DeltaWorkdeskHeadline[]
}

export interface StagedDeltaCommit {
  oid: string
  shortOid: string
  branch: string
  groupId: string
  author: string
  authorEmail?: string
  committedAt: string
  subject: string
  files: string[]
  riskFlags: DeltaRiskFlag[]
}

export interface StagedDeltaFileHotspot {
  path: string
  branch: string
  touches: number
  contributorsCount: number
  isHighRisk: boolean
}

export interface StagedDeltaBundle {
  version: 1
  snapshotId: string
  mode: 'local' | 'edge'
  repoKey: string
  repoAlias: string
  generatedAt: number
  expiresAt: number
  skeleton: DeltaSkeletonL0
  commits: StagedDeltaCommit[]
  fileHotspots: StagedDeltaFileHotspot[]
  anomalyEvidence: Record<string, Record<string, unknown>>
}

export type InspectDeltaView = 'commits' | 'files' | 'authors' | 'evidence'

export interface InspectDeltaSnapshotArgs {
  snapshotId: string
  view: InspectDeltaView
  branch?: string
  groupId?: string
  pathPrefix?: string
  refOrFindingId?: string
  anomalyOnly?: boolean
  offset?: number
  limit?: number
}

export interface InspectDeltaSnapshotResult {
  ok: boolean
  snapshotId: string
  mode: 'local' | 'edge'
  view: InspectDeltaView
  unsupportedInEdge?: boolean
  availableSummary?: string
  total: number
  offset: number
  limit: number
  items: Array<Record<string, unknown>>
}
