import type { AuthPermission, AuthRole } from '@/lib/auth/types'
import type { MrCustomCheckRule } from '@/lib/git/mr-check-events'
import type { ManagedOAuthProviderDefinition } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'

export type TeamTokenScope = 'client:bind' | 'mcp:read' | 'mcp:specialist' | 'admin:manage'

export interface TeamHealthResponse {
  ok: boolean
  service: 'yggit-team-server'
  version: string
  needsSetup: boolean
  authModes: string[]
  embeddingDim: number
}

export interface TeamUserSummary {
  id: string
  username: string
  displayName: string
  role: AuthRole
  permissions: AuthPermission[]
  disabled: boolean
  source: 'builtin' | 'signet' | 'external' | 'env'
  createdAt: string
  updatedAt: string
}

export interface TeamPersonalAccessTokenSummary {
  id: string
  userId: string
  name: string
  tokenPrefix: string
  scopes: TeamTokenScope[]
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

export interface TeamLlmGatewayModelEntry {
  id: string
  name: string
  provider: string
  baseUrl: string
  model: string
  purpose: 'chat' | 'specialist' | 'embedding'
  hasApiKey: boolean
  enabled: boolean
  isDefault?: boolean
  embeddingDimensions?: number
}

export interface TeamLlmGatewayPublicConfig {
  models: TeamLlmGatewayModelEntry[]
  maxConcurrentRunsPerUser: number
  updatedAt?: string
}

export interface TeamOAuthProviderAdminEntry {
  id: string
  provider: PlatformProvider
  origin: string
  host: string
  displayName: string
  clientId: string
  hasClientSecret: boolean
  oauthFlow: 'auto' | 'device' | 'pkce'
  enabled: boolean
  updatedAt?: string
}

export interface TeamGovernanceBundle {
  lockPersonalModels: boolean
  lockPersonalRules: boolean
  mandatorySecretScan: boolean
  mandatoryCaseCollisionGuard: boolean
  teamSkills: Array<{
    id: string
    name: string
    description: string
    content: string
    enabled: boolean
  }>
  mrCheckRules: MrCustomCheckRule[]
  updatedAt?: string
}

export interface TeamBootstrapPayload {
  user: TeamUserSummary
  llmGateway: TeamLlmGatewayPublicConfig
  oauthProviders: ManagedOAuthProviderDefinition[]
  governance: TeamGovernanceBundle
}

export type TeamMemoryKind = 'conflict_resolution' | 'rollback_lesson' | 'troubleshooting'

export interface TeamEpisodicMemoryItem {
  id: string
  repoIdentity: string
  kind: TeamMemoryKind
  title: string
  summary: string
  touchedPaths: string[]
  authorUserId?: string | null
  score?: number
  createdAt: string
}

export interface TeamMrKnowledgeItem {
  id: string
  repoIdentity: string
  mrNumber: number
  sourceBranch: string
  targetBranch: string
  title: string
  digest: string
  touchedPaths: string[]
  webUrl?: string | null
  score?: number
  updatedAt: string
}

export interface TeamKnowledgeChunkItem {
  id: string
  docId: string
  repoScope: string
  heading: string
  content: string
  score?: number
  updatedAt: string
}

export interface TeamBranchActivityItem {
  repoIdentity: string
  userId: string
  username: string
  branch: string
  machineLabel: string
  touchedPaths: string[]
  updatedAt: string
}

export interface ClientTeamBindingStatus {
  connected: boolean
  serverOrigin?: string
  user?: TeamUserSummary | null
  llmGateway?: TeamLlmGatewayPublicConfig | null
  oauthProviders?: ManagedOAuthProviderDefinition[]
  governance?: TeamGovernanceBundle | null
  lastSyncedAt?: number
  syncError?: string
}
