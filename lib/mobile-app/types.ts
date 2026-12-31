import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'

export interface MobileRemoteProjectItem {
  id: string
  name: string
  description?: string
  fullPath: string
  repoKey: string
  httpsUrl: string
  origin: string
  host: string
  provider: PlatformProvider
  defaultBranch?: string
  updatedAt?: string
  visibility?: 'public' | 'internal' | 'private'
  flaggedCount?: number
  latestPulseNote?: string
}

export type MobileFlaggedSignalKind = 'env_pollution' | 'merge_collision' | 'remerge_loss' | 'branch_sanity' | 'ci_gate_fail'

export type MobileSignalSeverity = 'error' | 'warn'

export type MobileSignalSource = 'program' | 'radar' | 'agent'

export interface MobileFlaggedSignal {
  id: string
  signature: string
  kind: MobileFlaggedSignalKind
  severity: MobileSignalSeverity
  source: MobileSignalSource
  title: string
  reason: string
  sourceBranch?: string
  targetBranch?: string
  commitHash?: string
  shortHash?: string
  author?: string
  date?: string
  primaryFile?: string
  involvedFiles: string[]
  markedLines?: string
  verified?: boolean
}

export type MobileBranchHealthState = 'polluted' | 'collision' | 'diverged' | 'healthy'

export interface MobileBranchFlowItem {
  name: string
  baseBranch: string
  targetBranch: string
  isPrimary: boolean
  health: MobileBranchHealthState
  tipHash: string
  shortHash: string
  lastSubject: string
  lastAuthor: string
  lastDate: string
  ageDays: number
  uniqueCommitsSampled: number
  behindEstimate: number
  pollutedFrom?: string
  overlappingFiles?: string[]
}

export interface MobileModuleHotspot {
  moduleName: string
  touchCount: number
  percentage: number
  sampleFiles: string[]
}

export interface MobileFeatureBatch {
  id: string
  title: string
  sourceBranch?: string
  targetBranch: string
  headHash: string
  shortHash: string
  author: string
  date: string
  commitCount: number
  mrRef?: string
  touchedFiles: string[]
  isMerge: boolean
}

export interface MobileRepoPulseSnapshot {
  repoUrl: string
  repoKey: string
  repoName: string
  repoDescription?: string
  primaryBranch: string
  signals: MobileFlaggedSignal[]
  activeSignalsCount: number
  branchFlows: MobileBranchFlowItem[]
  moduleHotspots: MobileModuleHotspot[]
  perceivedModules?: PerceivedRepoModule[]
  featureBatches: MobileFeatureBatch[]
  recentWindowCommits: number
  recentWindowMerges: number
  topModuleName?: string
  topModulePct?: number
}

export interface MobileEvidenceLine {
  type: 'context' | 'add' | 'del'
  oldLine: number | null
  newLine: number | null
  text: string
  isMarked: boolean
}

export interface MobileEvidenceSlice {
  id: string
  header: string
  hiddenBefore: number
  lines: MobileEvidenceLine[]
  hiddenAfter: number
}
