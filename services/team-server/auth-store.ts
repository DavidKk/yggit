import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { normalizeAuthRole, resolveEffectivePermissions } from '@/lib/auth/types'
import { normalizePlatformOriginInput } from '@/lib/git/platform-auth-registry'
import type {
  TeamGovernanceBundle,
  TeamGroupSummary,
  TeamLlmGatewayModelEntry,
  TeamLlmGatewayPublicConfig,
  TeamOAuthProviderAdminEntry,
  TeamPersonalAccessTokenSummary,
  TeamSkillEntry,
  TeamTokenScope,
  TeamUserSummary,
} from '@/lib/team/types'

import {
  hashTeamPassword,
  logTeamServer,
  resolveTeamDataDir,
  type SealedTeamSecret,
  sealTeamSecret,
  sha256Hex,
  timingSafeStringEqual,
  unsealTeamSecret,
  verifyTeamPassword,
} from './crypto-vault'
import type { TeamDbClient } from './db'
import { createTeamGroup, deleteTeamGroup, listTeamGroups, listUserGroupMap, setUserGroups, updateTeamGroup } from './group-store'
import { checkOrConsumeUserTotpFactor } from './security-factors'
import { filterMrCheckRulesForUser, filterTeamSkillsForUser, upsertTeamSkillsList } from './skills-helper'

interface StoredLlmModelRecord extends Omit<TeamLlmGatewayModelEntry, 'hasApiKey'> {
  sealedApiKey?: SealedTeamSecret | null
}

interface StoredOAuthProviderRecord extends Omit<TeamOAuthProviderAdminEntry, 'hasClientSecret'> {
  sealedClientSecret?: SealedTeamSecret | null
}

const VAULT_SENTINEL_AAD = 'yggit:team-vault-sentinel'
const VAULT_SENTINEL_PLAINTEXT = 'yggit-team-vault-ok-v1'

function mapUserRow(row: Record<string, unknown>): TeamUserSummary {
  const role = normalizeAuthRole(row.role)
  const rawPerms = Array.isArray(row.permissions) ? (row.permissions as string[]) : []
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name || row.username),
    role,
    permissions: resolveEffectivePermissions(role, rawPerms),
    disabled: Boolean(row.disabled),
    source: (row.source as TeamUserSummary['source']) || 'builtin',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || new Date().toISOString()),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || new Date().toISOString()),
  }
}

export class TeamAuthAndConfigStore {
  private setupTokenSha256: string | null = null
  private setupTokenFile: string

  constructor(
    private readonly db: TeamDbClient,
    private readonly dataDir = resolveTeamDataDir()
  ) {
    this.setupTokenFile = path.join(this.dataDir, 'bootstrap-setup-token.txt')
  }

  /**
   * Verifies the encryption key sentinel and initializes Day-0 Bootstrap state (either env-seeded admin or one-time Setup Token).
   */
  async initializeOnBoot(): Promise<{ needsSetup: boolean; generatedSetupToken?: string }> {
    await this.verifyOrInitializeVaultSentinel()

    const countRes = await this.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM team_users')
    const userCount = Number(countRes.rows[0]?.count || '0')
    if (userCount > 0) {
      this.clearSetupTokenArtifacts()
      return { needsSetup: false }
    }

    const envUser = process.env.YGGIT_ADMIN_USERNAME?.trim()
    const envPass = process.env.YGGIT_ADMIN_PASSWORD?.trim()
    if (envUser && envPass) {
      await this.createUser({
        username: envUser,
        displayName: process.env.YGGIT_ADMIN_DISPLAY_NAME?.trim() || envUser,
        password: envPass,
        role: 'admin',
        source: 'env',
      })
      this.clearSetupTokenArtifacts()
      logTeamServer('info', `Seeded initial administrator "${envUser}" from environment variables.`)
      return { needsSetup: false }
    }

    const fixedSetupToken = process.env.YGGIT_SETUP_TOKEN?.trim()
    const setupToken = fixedSetupToken || `yggit_setup_${crypto.randomBytes(24).toString('base64url')}`
    this.setupTokenSha256 = sha256Hex(setupToken)

    try {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(this.setupTokenFile, `${setupToken}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch {
      // Ignore write failures in read-only filesystems; stdout log below always displays the token
    }

    if (!fixedSetupToken) {
      logTeamServer('info', `Day-0 Bootstrap required. One-time Setup Token: ${setupToken}`)
    }
    return { needsSetup: true, generatedSetupToken: setupToken }
  }

  private async verifyOrInitializeVaultSentinel(): Promise<void> {
    const res = await this.db.query<{ payload: { sealed?: SealedTeamSecret } }>(`SELECT payload FROM team_kv_configs WHERE config_key = 'vault_key_check'`)
    const existing = res.rows[0]?.payload?.sealed
    if (!existing) {
      const sealed = sealTeamSecret(VAULT_SENTINEL_PLAINTEXT, VAULT_SENTINEL_AAD)
      await this.db.query(
        `INSERT INTO team_kv_configs (config_key, payload, updated_at)
         VALUES ('vault_key_check', $1::jsonb, NOW())
         ON CONFLICT (config_key) DO NOTHING`,
        [JSON.stringify({ sealed })]
      )
      return
    }
    try {
      const plain = unsealTeamSecret(existing, VAULT_SENTINEL_AAD)
      if (plain !== VAULT_SENTINEL_PLAINTEXT) {
        throw new Error('Sentinel mismatch')
      }
    } catch {
      logTeamServer(
        'error',
        'CRITICAL: YGGIT_CREDENTIAL_ENCRYPTION_KEY does not match existing encrypted secrets in PostgreSQL! Persist YGGIT_CREDENTIAL_ENCRYPTION_KEY or re-save gateway credentials in /admin.'
      )
    }
  }

  private clearSetupTokenArtifacts(): void {
    this.setupTokenSha256 = null
    try {
      if (fs.existsSync(this.setupTokenFile)) {
        fs.rmSync(this.setupTokenFile, { force: true })
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  async needsSetup(): Promise<boolean> {
    const countRes = await this.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM team_users')
    return Number(countRes.rows[0]?.count || '0') === 0
  }

  async bootstrapFirstAdmin(params: {
    setupToken: string
    username: string
    displayName?: string
    password: string
  }): Promise<{ user: TeamUserSummary; rawToken: string; tokenSummary: TeamPersonalAccessTokenSummary }> {
    const cleanToken = params.setupToken.trim()
    if (!cleanToken || !this.setupTokenSha256) {
      throw new Error('Team Server is already initialized or Setup Token is unavailable')
    }
    if (!timingSafeStringEqual(sha256Hex(cleanToken), this.setupTokenSha256)) {
      throw new Error('Invalid Day-0 Setup Token')
    }
    if (!(await this.needsSetup())) {
      this.clearSetupTokenArtifacts()
      throw new Error('Team Server already has an administrator')
    }
    if (params.password.length < 8) {
      throw new Error('Administrator password must be at least 8 characters')
    }

    const user = await this.createUser({
      username: params.username,
      displayName: params.displayName || params.username,
      password: params.password,
      role: 'admin',
      source: 'builtin',
    })
    this.clearSetupTokenArtifacts()

    const issued = await this.issuePersonalAccessToken({
      userId: user.id,
      name: 'Admin Client Binding',
      scopes: ['client:bind', 'mcp:read', 'mcp:specialist', 'admin:manage'],
    })
    return { user, rawToken: issued.rawToken, tokenSummary: issued.summary }
  }

  async listUsers(): Promise<TeamUserSummary[]> {
    const [res, groupMap] = await Promise.all([this.db.query('SELECT * FROM team_users ORDER BY created_at ASC'), listUserGroupMap(this.db)])
    return res.rows.map((row) => {
      const user = mapUserRow(row)
      return { ...user, groupIds: groupMap.get(user.id) || [] }
    })
  }

  async createUser(params: {
    username: string
    displayName?: string
    password?: string
    role?: string
    source?: TeamUserSummary['source']
    groupIds?: string[]
  }): Promise<TeamUserSummary> {
    const username = params.username.trim().toLowerCase()
    if (!/^[a-z0-9._@-]{2,64}$/.test(username)) {
      throw new Error('Username must be 2-64 characters (letters, digits, ., _, -, @)')
    }
    const role = normalizeAuthRole(params.role)
    const permissions = resolveEffectivePermissions(role)
    const id = `usr_${crypto.randomBytes(8).toString('hex')}`
    const passwordHash = params.password ? hashTeamPassword(params.password) : null

    const res = await this.db.query(
      `INSERT INTO team_users (id, username, display_name, password_hash, role, permissions, disabled, source, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, FALSE, $7, NOW(), NOW())
       RETURNING *`,
      [id, username, (params.displayName || username).trim(), passwordHash, role, JSON.stringify(permissions), params.source || 'builtin']
    )
    const assignedGroups = Array.isArray(params.groupIds) && params.groupIds.length > 0 ? await setUserGroups(this.db, id, params.groupIds) : []
    return { ...mapUserRow(res.rows[0]!), groupIds: assignedGroups }
  }

  async updateUser(userId: string, patch: { displayName?: string; role?: string; disabled?: boolean; password?: string; groupIds?: string[] }): Promise<TeamUserSummary> {
    const existingRes = await this.db.query('SELECT * FROM team_users WHERE id = $1', [userId])
    const existing = existingRes.rows[0]
    if (!existing) throw new Error('User not found')

    const nextRole = patch.role !== undefined ? normalizeAuthRole(patch.role) : normalizeAuthRole(existing.role)
    const nextPerms = resolveEffectivePermissions(nextRole)
    const nextDisplayName = patch.displayName?.trim() || String(existing.display_name)
    const nextDisabled = typeof patch.disabled === 'boolean' ? patch.disabled : Boolean(existing.disabled)
    const nextPasswordHash = patch.password ? hashTeamPassword(patch.password) : (existing.password_hash as string | null)

    const res = await this.db.query(
      `UPDATE team_users
       SET display_name = $2, role = $3, permissions = $4::jsonb, disabled = $5, password_hash = $6, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [userId, nextDisplayName, nextRole, JSON.stringify(nextPerms), nextDisabled, nextPasswordHash]
    )
    let groupIds: string[]
    if (Array.isArray(patch.groupIds)) {
      groupIds = await setUserGroups(this.db, userId, patch.groupIds)
    } else {
      const groupMap = await listUserGroupMap(this.db)
      groupIds = groupMap.get(userId) || []
    }
    return { ...mapUserRow(res.rows[0]!), groupIds }
  }

  async changeOwnPassword(userId: string, currentPassword: string, newPassword: string): Promise<TeamUserSummary> {
    const existingRes = await this.db.query('SELECT * FROM team_users WHERE id = $1', [userId])
    const existing = existingRes.rows[0]
    if (!existing || Boolean(existing.disabled)) {
      throw new Error('User not found or disabled')
    }
    const source = (existing.source as string | undefined) || 'builtin'
    if (source !== 'builtin') {
      throw new Error('Password changes are managed by your external identity provider')
    }
    if (!currentPassword || !verifyTeamPassword(currentPassword, existing.password_hash as string | null)) {
      throw new Error('Current password is incorrect')
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters')
    }
    const nextPasswordHash = hashTeamPassword(newPassword)
    const res = await this.db.query(
      `UPDATE team_users
       SET password_hash = $2, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [userId, nextPasswordHash]
    )
    const groupMap = await listUserGroupMap(this.db)
    return { ...mapUserRow(res.rows[0]!), groupIds: groupMap.get(userId) || [] }
  }

  async deleteUser(userId: string): Promise<void> {
    await this.db.query('DELETE FROM team_user_groups WHERE user_id = $1', [userId]).catch(() => null)
    await this.db.query('DELETE FROM team_users WHERE id = $1', [userId])
  }

  async listGroups(): Promise<TeamGroupSummary[]> {
    return listTeamGroups(this.db)
  }

  async createGroup(params: { name: string; description?: string; memberIds?: string[] }): Promise<TeamGroupSummary> {
    return createTeamGroup(this.db, params)
  }

  async updateGroup(groupId: string, patch: { name?: string; description?: string; memberIds?: string[] }): Promise<TeamGroupSummary> {
    return updateTeamGroup(this.db, groupId, patch)
  }

  async deleteGroup(groupId: string): Promise<void> {
    await deleteTeamGroup(this.db, groupId)
  }

  async issueClientSessionForRow(
    row: Record<string, unknown>,
    clientLabel = 'Yggit Client'
  ): Promise<{ user: TeamUserSummary; rawToken: string; tokenSummary: TeamPersonalAccessTokenSummary }> {
    const userBase = mapUserRow(row)
    const groupMap = await listUserGroupMap(this.db)
    const user: TeamUserSummary = { ...userBase, groupIds: groupMap.get(userBase.id) || [] }
    const scopes: TeamTokenScope[] = user.role === 'admin' ? ['client:bind', 'mcp:read', 'mcp:specialist', 'admin:manage'] : ['client:bind', 'mcp:read', 'mcp:specialist']
    const issued = await this.issuePersonalAccessToken({
      userId: user.id,
      name: clientLabel,
      scopes,
    })
    return { user, rawToken: issued.rawToken, tokenSummary: issued.summary }
  }

  async authenticatePassword(
    usernameInput: string,
    password: string,
    clientLabel = 'Yggit Client',
    totpCode?: string
  ): Promise<{ user: TeamUserSummary; rawToken: string; tokenSummary: TeamPersonalAccessTokenSummary }> {
    const username = usernameInput.trim().toLowerCase()
    const res = await this.db.query('SELECT * FROM team_users WHERE username = $1', [username])
    const row = res.rows[0]
    if (!row || Boolean(row.disabled)) {
      throw new Error('Invalid username or password')
    }
    if (!verifyTeamPassword(password, row.password_hash as string | null)) {
      throw new Error('Invalid username or password')
    }
    await checkOrConsumeUserTotpFactor(this.db, String(row.id), totpCode)
    return this.issueClientSessionForRow(row, clientLabel)
  }

  async issuePersonalAccessToken(params: {
    userId: string
    name: string
    scopes?: TeamTokenScope[]
    expiresInDays?: number | null
    expiresAt?: string | null
  }): Promise<{ rawToken: string; summary: TeamPersonalAccessTokenSummary }> {
    const rawSecret = crypto.randomBytes(24).toString('base64url')
    const rawToken = `yggit_pat_${rawSecret}`
    const tokenPrefix = rawToken.slice(0, 16)
    const tokenHash = sha256Hex(rawToken)
    const id = `pat_${crypto.randomBytes(6).toString('hex')}`
    const scopes: TeamTokenScope[] = params.scopes && params.scopes.length > 0 ? params.scopes : ['mcp:read', 'mcp:specialist']
    let expiresAt: string | null = null
    if (typeof params.expiresInDays === 'number' && params.expiresInDays > 0) {
      expiresAt = new Date(Date.now() + params.expiresInDays * 86_400_000).toISOString()
    } else if (typeof params.expiresAt === 'string' && params.expiresAt.trim()) {
      const parsedMs = new Date(params.expiresAt).getTime()
      if (!Number.isNaN(parsedMs)) expiresAt = new Date(parsedMs).toISOString()
    }

    const res = await this.db.query(
      `INSERT INTO personal_access_tokens (id, user_id, name, token_prefix, token_sha256, scopes, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NOW())
       RETURNING *`,
      [id, params.userId, params.name.trim() || 'Agent Token', tokenPrefix, tokenHash, JSON.stringify(scopes), expiresAt]
    )
    const row = res.rows[0]!
    return {
      rawToken,
      summary: {
        id: String(row.id),
        userId: String(row.user_id),
        name: String(row.name),
        tokenPrefix,
        scopes,
        lastUsedAt: null,
        expiresAt,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || new Date().toISOString()),
      },
    }
  }

  async updatePersonalAccessToken(
    userId: string,
    tokenId: string,
    patch: {
      name?: string
      scopes?: TeamTokenScope[]
      expiresInDays?: number | null
      expiresAt?: string | null
    }
  ): Promise<TeamPersonalAccessTokenSummary> {
    const existingRes = await this.db.query('SELECT * FROM personal_access_tokens WHERE id = $1 AND user_id = $2', [tokenId, userId])
    const existing = existingRes.rows[0]
    if (!existing) {
      throw new Error('Token not found')
    }
    const existingScopes: TeamTokenScope[] = Array.isArray(existing.scopes) ? (existing.scopes as TeamTokenScope[]) : ['mcp:read']
    const nextName = typeof patch.name === 'string' ? patch.name.trim() || String(existing.name) : String(existing.name)
    let nextScopes = existingScopes
    if (Array.isArray(patch.scopes)) {
      const allowedMcp = patch.scopes.filter((s): s is TeamTokenScope => s === 'mcp:read' || s === 'mcp:specialist')
      const preservedPrivileged = existingScopes.filter((s) => s === 'client:bind' || s === 'admin:manage')
      const fallbackRead: TeamTokenScope[] = ['mcp:read']
      nextScopes = [...new Set<TeamTokenScope>([...preservedPrivileged, ...(allowedMcp.length > 0 ? allowedMcp : fallbackRead)])]
    }

    let nextExpiresAt: string | null = existing.expires_at ? new Date(String(existing.expires_at)).toISOString() : null
    if (patch.expiresInDays === null || patch.expiresInDays === 0 || patch.expiresAt === null) {
      nextExpiresAt = null
    } else if (typeof patch.expiresInDays === 'number' && patch.expiresInDays > 0) {
      nextExpiresAt = new Date(Date.now() + patch.expiresInDays * 86_400_000).toISOString()
    } else if (typeof patch.expiresAt === 'string' && patch.expiresAt.trim()) {
      const parsedMs = new Date(patch.expiresAt).getTime()
      if (!Number.isNaN(parsedMs)) nextExpiresAt = new Date(parsedMs).toISOString()
    }

    const updatedRes = await this.db.query(
      `UPDATE personal_access_tokens
       SET name = $3, scopes = $4::jsonb, expires_at = $5
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [tokenId, userId, nextName, JSON.stringify(nextScopes), nextExpiresAt]
    )
    const row = updatedRes.rows[0]!
    return {
      id: String(row.id),
      userId: String(row.user_id),
      name: String(row.name),
      tokenPrefix: String(row.token_prefix),
      scopes: Array.isArray(row.scopes) ? (row.scopes as TeamTokenScope[]) : nextScopes,
      lastUsedAt: row.last_used_at ? new Date(String(row.last_used_at)).toISOString() : null,
      expiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
      createdAt: new Date(String(row.created_at || Date.now())).toISOString(),
    }
  }

  async verifyBearerToken(rawToken: string): Promise<{ tokenId: string; user: TeamUserSummary; scopes: TeamTokenScope[] } | null> {
    const trimmed = rawToken.trim()
    if (!trimmed.startsWith('yggit_pat_')) return null
    const tokenHash = sha256Hex(trimmed)

    const res = await this.db.query(
      `SELECT p.id AS pat_id, p.scopes AS pat_scopes, p.expires_at AS pat_expires_at, u.*
       FROM personal_access_tokens p
       JOIN team_users u ON u.id = p.user_id
       WHERE p.token_sha256 = $1`,
      [tokenHash]
    )
    const row = res.rows[0]
    if (!row || Boolean(row.disabled)) return null
    if (row.pat_expires_at && new Date(String(row.pat_expires_at)).getTime() < Date.now()) {
      return null
    }

    void this.db.query('UPDATE personal_access_tokens SET last_used_at = NOW() WHERE id = $1', [row.pat_id]).catch(() => null)
    const scopes: TeamTokenScope[] = Array.isArray(row.pat_scopes) ? (row.pat_scopes as TeamTokenScope[]) : ['mcp:read']
    const userBase = mapUserRow(row)
    const groupMap = await listUserGroupMap(this.db)
    return { tokenId: String(row.pat_id), user: { ...userBase, groupIds: groupMap.get(userBase.id) || [] }, scopes }
  }

  async listPersonalAccessTokens(userId: string): Promise<TeamPersonalAccessTokenSummary[]> {
    const res = await this.db.query('SELECT * FROM personal_access_tokens WHERE user_id = $1 ORDER BY created_at DESC', [userId])
    return res.rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      name: String(row.name),
      tokenPrefix: String(row.token_prefix),
      scopes: Array.isArray(row.scopes) ? (row.scopes as TeamTokenScope[]) : ['mcp:read'],
      lastUsedAt: row.last_used_at ? new Date(String(row.last_used_at)).toISOString() : null,
      expiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
      createdAt: new Date(String(row.created_at || Date.now())).toISOString(),
    }))
  }

  async revokePersonalAccessToken(userId: string, tokenId: string, allowAdminOverride = false): Promise<boolean> {
    const res = allowAdminOverride
      ? await this.db.query('DELETE FROM personal_access_tokens WHERE id = $1', [tokenId])
      : await this.db.query('DELETE FROM personal_access_tokens WHERE id = $1 AND user_id = $2', [tokenId, userId])
    return (res.rowCount || 0) > 0
  }

  // --- Team KV Configs (Models Gateway, Team OAuth Apps, Governance Bundle) ---

  private async readKv<T>(key: string, fallback: T): Promise<{ payload: T; updatedAt?: string }> {
    const res = await this.db.query<{ payload: T; updated_at?: Date | string }>('SELECT payload, updated_at FROM team_kv_configs WHERE config_key = $1', [key])
    if (!res.rows[0]) return { payload: fallback }
    const updatedAt = res.rows[0].updated_at instanceof Date ? res.rows[0].updated_at.toISOString() : res.rows[0].updated_at ? String(res.rows[0].updated_at) : undefined
    return { payload: res.rows[0].payload, updatedAt }
  }

  private async writeKv(key: string, payload: unknown, updatedBy: string): Promise<void> {
    await this.db.query(
      `INSERT INTO team_kv_configs (config_key, payload, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (config_key) DO UPDATE SET payload = EXCLUDED.payload, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [key, JSON.stringify(payload), updatedBy]
    )
  }

  async getPublicLlmGatewayConfig(): Promise<TeamLlmGatewayPublicConfig> {
    const { payload, updatedAt } = await this.readKv<{ models: StoredLlmModelRecord[]; maxConcurrentRunsPerUser: number }>('llm_gateway', {
      models: [],
      maxConcurrentRunsPerUser: 3,
    })
    return {
      maxConcurrentRunsPerUser: payload.maxConcurrentRunsPerUser || 3,
      models: (payload.models || []).map(({ sealedApiKey, ...rest }) => ({
        ...rest,
        hasApiKey: Boolean(sealedApiKey),
      })),
      ...(updatedAt ? { updatedAt } : {}),
    }
  }

  async upsertLlmGatewayModel(input: Omit<TeamLlmGatewayModelEntry, 'hasApiKey'> & { apiKey?: string }, updatedBy: string): Promise<TeamLlmGatewayPublicConfig> {
    const { payload } = await this.readKv<{ models: StoredLlmModelRecord[]; maxConcurrentRunsPerUser: number }>('llm_gateway', {
      models: [],
      maxConcurrentRunsPerUser: 3,
    })
    const models = [...(payload.models || [])]
    const id = input.id?.trim() || `mdl_${crypto.randomBytes(5).toString('hex')}`
    const existingIdx = models.findIndex((m) => m.id === id)
    const prev = existingIdx >= 0 ? models[existingIdx] : undefined

    const sealedApiKey = typeof input.apiKey === 'string' && input.apiKey.trim() ? sealTeamSecret(input.apiKey.trim(), `yggit:team-llm:${id}`) : (prev?.sealedApiKey ?? null)

    if (input.isDefault) {
      for (const m of models) {
        if (m.purpose === input.purpose) m.isDefault = false
      }
    }

    const record: StoredLlmModelRecord = {
      id,
      name: input.name.trim() || input.model.trim(),
      provider: input.provider.trim() || 'openai',
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      purpose: input.purpose,
      enabled: input.enabled !== false,
      isDefault: Boolean(input.isDefault),
      ...(input.embeddingDimensions ? { embeddingDimensions: input.embeddingDimensions } : {}),
      sealedApiKey,
    }

    if (existingIdx >= 0) models[existingIdx] = record
    else models.push(record)

    await this.writeKv('llm_gateway', { models, maxConcurrentRunsPerUser: payload.maxConcurrentRunsPerUser || 3 }, updatedBy)
    return this.getPublicLlmGatewayConfig()
  }

  async deleteLlmGatewayModel(modelId: string, updatedBy: string): Promise<TeamLlmGatewayPublicConfig> {
    const { payload } = await this.readKv<{ models: StoredLlmModelRecord[]; maxConcurrentRunsPerUser: number }>('llm_gateway', {
      models: [],
      maxConcurrentRunsPerUser: 3,
    })
    const nextModels = (payload.models || []).filter((m) => m.id !== modelId)
    await this.writeKv('llm_gateway', { models: nextModels, maxConcurrentRunsPerUser: payload.maxConcurrentRunsPerUser || 3 }, updatedBy)
    return this.getPublicLlmGatewayConfig()
  }

  async resolveUnsealedLlmModel(purpose: 'chat' | 'specialist' | 'embedding', requestedModelId?: string): Promise<(TeamLlmGatewayModelEntry & { apiKey?: string }) | null> {
    const { payload } = await this.readKv<{ models: StoredLlmModelRecord[]; maxConcurrentRunsPerUser: number }>('llm_gateway', {
      models: [],
      maxConcurrentRunsPerUser: 3,
    })
    const enabled = (payload.models || []).filter((m) => m.enabled)
    const chosen =
      (requestedModelId ? enabled.find((m) => m.id === requestedModelId || m.model === requestedModelId) : undefined) ||
      enabled.find((m) => m.purpose === purpose && m.isDefault) ||
      enabled.find((m) => m.purpose === purpose) ||
      (purpose === 'specialist' ? enabled.find((m) => m.purpose === 'chat') : undefined)
    if (!chosen) return null

    let apiKey: string | undefined
    if (chosen.sealedApiKey) {
      apiKey = unsealTeamSecret(chosen.sealedApiKey, `yggit:team-llm:${chosen.id}`)
    }
    const { sealedApiKey, ...rest } = chosen
    return { ...rest, hasApiKey: Boolean(sealedApiKey), apiKey }
  }

  async listAdminOAuthProviders(): Promise<TeamOAuthProviderAdminEntry[]> {
    const { payload } = await this.readKv<{ providers: StoredOAuthProviderRecord[] }>('oauth_providers', { providers: [] })
    return (payload.providers || []).map(({ sealedClientSecret, ...rest }) => ({
      ...rest,
      hasClientSecret: Boolean(sealedClientSecret),
    }))
  }

  async resolveUnsealedOAuthProvider(originUrl: string): Promise<(TeamOAuthProviderAdminEntry & { clientSecret?: string }) | null> {
    const normalized = normalizePlatformOriginInput(originUrl)
    const { payload } = await this.readKv<{ providers: StoredOAuthProviderRecord[] }>('oauth_providers', { providers: [] })
    const found = (payload.providers || []).find((p) => p.enabled && p.clientId && p.origin.toLowerCase() === normalized.origin.toLowerCase())
    if (!found) return null
    let clientSecret: string | undefined
    if (found.sealedClientSecret) {
      clientSecret = unsealTeamSecret(found.sealedClientSecret, `yggit:team-oauth:${found.origin}`)
    }
    const { sealedClientSecret, ...rest } = found
    return {
      ...rest,
      hasClientSecret: Boolean(sealedClientSecret),
      ...(clientSecret ? { clientSecret } : {}),
    }
  }

  async upsertAdminOAuthProvider(
    input: {
      id?: string
      provider: 'github' | 'gitlab'
      origin: string
      displayName?: string
      clientId: string
      clientSecret?: string
      oauthFlow?: 'auto' | 'device' | 'pkce'
      enabled?: boolean
    },
    updatedBy: string
  ): Promise<TeamOAuthProviderAdminEntry[]> {
    const normalized = normalizePlatformOriginInput(input.origin, input.provider)
    const { payload } = await this.readKv<{ providers: StoredOAuthProviderRecord[] }>('oauth_providers', { providers: [] })
    const providers = [...(payload.providers || [])]
    const id = input.id?.trim() || `team_oauth_${normalized.host.replace(/[^a-z0-9.-]/gi, '_')}`
    const existingIdx = providers.findIndex((p) => p.id === id || p.origin === normalized.origin)
    const prev = existingIdx >= 0 ? providers[existingIdx] : undefined

    let prevUnsealedSecret: string | undefined
    if (prev?.sealedClientSecret && prev.origin !== normalized.origin) {
      try {
        prevUnsealedSecret = unsealTeamSecret(prev.sealedClientSecret, `yggit:team-oauth:${prev.origin}`)
      } catch {
        prevUnsealedSecret = undefined
      }
    }

    const rawSecretToSeal = typeof input.clientSecret === 'string' && input.clientSecret.trim() ? input.clientSecret.trim() : prevUnsealedSecret
    const sealedClientSecret = rawSecretToSeal
      ? sealTeamSecret(rawSecretToSeal, `yggit:team-oauth:${normalized.origin}`)
      : prev?.origin === normalized.origin
        ? (prev?.sealedClientSecret ?? null)
        : null

    const rawDisplayName = input.displayName?.trim()
    const effectiveDisplayName = rawDisplayName && rawDisplayName !== prev?.host ? rawDisplayName : normalized.host

    const record: StoredOAuthProviderRecord = {
      id: prev?.id || id,
      provider: input.provider,
      origin: normalized.origin,
      host: normalized.host,
      displayName: effectiveDisplayName,
      clientId: input.clientId.trim(),
      oauthFlow: input.oauthFlow || 'auto',
      enabled: input.enabled !== false,
      updatedAt: new Date().toISOString(),
      sealedClientSecret,
    }

    if (existingIdx >= 0) providers[existingIdx] = record
    else providers.push(record)

    await this.writeKv('oauth_providers', { providers }, updatedBy)
    return this.listAdminOAuthProviders()
  }

  async deleteAdminOAuthProvider(idOrOrigin: string, updatedBy: string): Promise<TeamOAuthProviderAdminEntry[]> {
    const { payload } = await this.readKv<{ providers: StoredOAuthProviderRecord[] }>('oauth_providers', { providers: [] })
    const next = (payload.providers || []).filter((p) => p.id !== idOrOrigin && p.origin !== idOrOrigin)
    await this.writeKv('oauth_providers', { providers: next }, updatedBy)
    return this.listAdminOAuthProviders()
  }

  async getGovernanceBundle(): Promise<TeamGovernanceBundle> {
    const defaultBundle: TeamGovernanceBundle = {
      teamName: '',
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [],
    }
    const { payload, updatedAt } = await this.readKv<TeamGovernanceBundle>('governance_bundle', defaultBundle)
    return {
      ...defaultBundle,
      ...payload,
      teamName: typeof payload?.teamName === 'string' ? payload.teamName.trim().slice(0, 64) : '',
      ...(updatedAt ? { updatedAt } : {}),
    }
  }

  async getEffectiveGovernanceBundle(user: TeamUserSummary): Promise<TeamGovernanceBundle> {
    const bundle = await this.getGovernanceBundle()
    return {
      ...bundle,
      teamSkills: filterTeamSkillsForUser(bundle.teamSkills, user),
      mrCheckRules: filterMrCheckRulesForUser(bundle.mrCheckRules || [], user),
    }
  }

  async upsertTeamSkills(incoming: Array<Record<string, unknown>>, updatedBy: string): Promise<TeamSkillEntry[]> {
    const current = await this.getGovernanceBundle()
    const nextSkills = upsertTeamSkillsList(current.teamSkills, incoming)
    const updated = await this.updateGovernanceBundle({ teamSkills: nextSkills }, updatedBy)
    return updated.teamSkills
  }

  async deleteTeamSkill(id: string, updatedBy: string): Promise<TeamSkillEntry[]> {
    const current = await this.getGovernanceBundle()
    const nextSkills = current.teamSkills.filter((s) => s.id !== id)
    const updated = await this.updateGovernanceBundle({ teamSkills: nextSkills }, updatedBy)
    return updated.teamSkills
  }

  async updateGovernanceBundle(patch: Partial<TeamGovernanceBundle>, updatedBy: string): Promise<TeamGovernanceBundle> {
    const current = await this.getGovernanceBundle()
    const merged: TeamGovernanceBundle = {
      teamName: typeof patch.teamName === 'string' ? patch.teamName.trim().slice(0, 64) : current.teamName || '',
      lockPersonalModels: typeof patch.lockPersonalModels === 'boolean' ? patch.lockPersonalModels : current.lockPersonalModels,
      lockPersonalRules: typeof patch.lockPersonalRules === 'boolean' ? patch.lockPersonalRules : current.lockPersonalRules,
      mandatorySecretScan: typeof patch.mandatorySecretScan === 'boolean' ? patch.mandatorySecretScan : current.mandatorySecretScan,
      mandatoryCaseCollisionGuard: typeof patch.mandatoryCaseCollisionGuard === 'boolean' ? patch.mandatoryCaseCollisionGuard : current.mandatoryCaseCollisionGuard,
      teamSkills: Array.isArray(patch.teamSkills) ? patch.teamSkills : current.teamSkills,
      mrCheckRules: Array.isArray(patch.mrCheckRules) ? patch.mrCheckRules : current.mrCheckRules,
    }
    await this.writeKv('governance_bundle', merged, updatedBy)
    return this.getGovernanceBundle()
  }
}
