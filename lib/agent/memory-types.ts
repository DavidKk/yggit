export type AgentEpisodeOutcome = 'completed' | 'partial' | 'cancelled'

export interface AgentEpisodeMessageExcerpt {
  role: 'user' | 'assistant'
  content: string
  createdAt?: number
}

export interface AgentEpisodeRecord {
  episodeId: string
  projectKey: string
  scopeLabel: string
  repoPath?: string
  branch?: string
  sessionId: string
  runId?: string
  title: string
  summaryL1: string
  touchedFiles: string[]
  toolsUsed: string[]
  tags: string[]
  outcome: AgentEpisodeOutcome
  excerpts?: AgentEpisodeMessageExcerpt[]
  updatedAt: number
}

export type AgentPatternKind = 'procedure' | 'preference' | 'convention'

export interface AgentPatternMemory {
  patternId: string
  kind: AgentPatternKind
  title: string
  patternDigest: string
  sourceProjectKey: string
  sourceScopeLabel: string
  referenceFiles: string[]
  tags: string[]
  promotedSkillId?: string
  createdAt: number
  updatedAt: number
  lastRecalledAt?: number
}

export interface FastContextRouteResult {
  activeAnchorLine: string
  recentL0Catalog: Array<{
    episodeId: string
    scopeLabel: string
    title: string
    ageLabel: string
  }>
  prefetchedL1Digests: Array<{
    episodeId?: string
    patternId?: string
    scopeLabel: string
    content: string
    matchReason: string
    referenceFiles?: string[]
  }>
  estimatedChars: number
}

export interface AgentContinuousTimelineMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  createdAt: number
  projectKey: string
  scopeLabel: string
  repoPath?: string
  sessionId?: string
  runId?: string
  isError?: boolean
  isStreaming?: boolean
}
