import type { AuthPermission, AuthRole } from '@/lib/auth/types'
import type { MrCustomCheckRule } from '@/lib/git/mr-check-events'
import type { ManagedOAuthProviderDefinition } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'

export type TeamTokenScope = 'client:bind' | 'mcp:read' | 'mcp:specialist' | 'admin:manage'

export interface TeamHealthResponse {
  ok: boolean
  service: 'yggit-team-server'
  version: string
  teamName?: string
  needsSetup: boolean
  authModes: string[]
  embeddingDim: number
}

export interface TeamGroupSummary {
  id: string
  name: string
  description: string
  memberIds: string[]
  memberCount: number
  createdAt: string
  updatedAt: string
}

export interface TeamUserSummary {
  id: string
  username: string
  displayName: string
  role: AuthRole
  permissions: AuthPermission[]
  groupIds?: string[]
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

export interface TeamSkillEntry {
  id: string
  name: string
  description: string
  content: string
  enabled: boolean
  /** Empty or omitted means distributed to all team members; otherwise restricted to matching group IDs. */
  groupIds?: string[]
  sourceType?: 'local' | 'github'
  sourceUri?: string
  sourceBranch?: string
  sourceDirectory?: string
  updatedAt?: string
}

export interface TeamGovernanceBundle {
  teamName?: string
  lockPersonalModels: boolean
  lockPersonalRules: boolean
  mandatorySecretScan: boolean
  mandatoryCaseCollisionGuard: boolean
  teamSkills: TeamSkillEntry[]
  mrCheckRules: MrCustomCheckRule[]
  updatedAt?: string
}

export const SYNCABLE_USER_CONFIG_KEYS = ['general_prefs', 'system_prompts', 'context_menus', 'mcp_servers', 'personal_skills', 'workdesk_rules', 'personal_models'] as const

export type UserConfigKey = (typeof SYNCABLE_USER_CONFIG_KEYS)[number]

export interface UserConfigEntry<T = unknown> {
  configKey: UserConfigKey
  payload: T
  version: number
  updatedAt: string
}

export interface TeamBootstrapPayload {
  user: TeamUserSummary
  llmGateway: TeamLlmGatewayPublicConfig
  oauthProviders: ManagedOAuthProviderDefinition[]
  governance: TeamGovernanceBundle
  userConfigs?: Partial<Record<UserConfigKey, UserConfigEntry>>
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

export interface TeamConflictRadarWarning {
  userId: string
  username: string
  branch: string
  machineLabel: string
  severity: 'warn' | 'error'
  overlappingPaths: string[]
  conflictFiles: string[]
  updatedAt: string
  signature: string
  isSelfOtherMachine?: boolean
}

export interface TeamConflictRadarResult {
  connected: boolean
  repoIdentity: string
  currentBranch: string
  machineLabel: string
  localTouchedCount: number
  peerCount: number
  warnings: TeamConflictRadarWarning[]
  checkedAt: number
}

export interface TeamDirectoryMember {
  id: string
  username: string
  displayName: string
  role: AuthRole
  groupIds: string[]
}

export interface TeamDirectoryGroup {
  id: string
  name: string
  memberIds: string[]
}

export interface TeamDirectoryPayload {
  members: TeamDirectoryMember[]
  groups: TeamDirectoryGroup[]
}

export interface TeamProfileListItem {
  id: string
  label: string
  serverOrigin: string
  hasToken: boolean
  teamName?: string
  user?: TeamUserSummary | null
  lastSyncedAt?: number
}

export interface ClientTeamBindingStatus {
  connected: boolean
  paused?: boolean
  activeProfileId?: string | null
  activeProfileLabel?: string
  profiles?: TeamProfileListItem[]
  serverOrigin?: string
  teamName?: string
  user?: TeamUserSummary | null
  savedUser?: TeamUserSummary | null
  llmGateway?: TeamLlmGatewayPublicConfig | null
  oauthProviders?: ManagedOAuthProviderDefinition[]
  governance?: TeamGovernanceBundle | null
  userConfigs?: Partial<Record<UserConfigKey, UserConfigEntry>>
  lastSyncedAt?: number
  syncError?: string
}

export interface TeamTotpStatus {
  enabled: boolean
  verifiedAt: string | null
  remainingRecoveryCodes: number
}

export interface TeamTotpSetupPayload {
  secret: string
  otpauthUrl: string
  issuer: string
}

export interface TeamWebAuthnCredentialSummary {
  id: string
  credentialId: string
  deviceName: string
  rpId: string
  deviceType: string
  backedUp: boolean
  transports: string[]
  lastUsedAt: string | null
  createdAt: string
}

export interface TeamDeviceSessionSummary {
  id: string
  name: string
  tokenPrefix: string
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
  isCurrent: boolean
}

export interface TeamSecurityOverview {
  totp: TeamTotpStatus
  passkeys: TeamWebAuthnCredentialSummary[]
  devices: TeamDeviceSessionSummary[]
}

export interface TeamWorkspaceRepoEntry {
  remoteUrl: string
  defaultBranch: string
  roleTag?: string
  summary?: string
}

export interface TeamWorkspaceCatalog {
  id: string
  name: string
  description: string
  groupIds: string[]
  repos: TeamWorkspaceRepoEntry[]
  updatedAt: string
}
