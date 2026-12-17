import { SYNCABLE_USER_CONFIG_KEYS, type UserConfigEntry, type UserConfigKey } from '../../lib/team/types'
import { type SealedTeamSecret, sealTeamSecret, unsealTeamSecret } from './crypto-vault'
import type { TeamDbClient } from './db'

interface RawUserKvRow {
  config_key: string
  payload: unknown
  version: number
  updated_at: string | Date
}

export const KEEP_EXISTING_SECRET_SENTINEL = '__KEEP_SECRET__'
const SEALED_SECRET_TAG = '__sealedSecret'

const ALLOWED_KEY_SET = new Set<string>(SYNCABLE_USER_CONFIG_KEYS)

export function isValidUserConfigKey(key: string): key is UserConfigKey {
  return ALLOWED_KEY_SET.has(key)
}

function isSealedRecord(value: unknown): value is Record<string, unknown> & { [SEALED_SECRET_TAG]: SealedTeamSecret } {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  const sealed = rec[SEALED_SECRET_TAG] as Partial<SealedTeamSecret> | undefined
  return Boolean(sealed && typeof sealed === 'object' && sealed.v === 1 && typeof sealed.iv === 'string' && typeof sealed.ciphertext === 'string' && typeof sealed.tag === 'string')
}

function maskSecretPreview(secret: string): string {
  const trimmed = secret.trim()
  if (trimmed.length <= 8) return '••••••••'
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

function sealSecretField(userId: string, configKey: UserConfigKey, itemId: string, fieldName: string, plaintext: string) {
  const aad = `yggit:user-cfg:${userId}:${configKey}:${itemId}:${fieldName}`
  const sealed = sealTeamSecret(plaintext, aad)
  return {
    [SEALED_SECRET_TAG]: sealed,
    maskedHint: maskSecretPreview(plaintext),
  }
}

function tryUnsealSecretField(userId: string, configKey: UserConfigKey, itemId: string, fieldName: string, wrapped: Record<string, unknown>): string | undefined {
  if (!isSealedRecord(wrapped)) return undefined
  const aad = `yggit:user-cfg:${userId}:${configKey}:${itemId}:${fieldName}`
  try {
    return unsealTeamSecret(wrapped[SEALED_SECRET_TAG], aad)
  } catch {
    return undefined
  }
}

function getProfileSealedContainer(rec: Record<string, unknown>): Record<string, unknown> {
  if (rec.config && typeof rec.config === 'object' && !Array.isArray(rec.config)) {
    return rec.config as Record<string, unknown>
  }
  return rec
}

function extractExistingProfileSealedMap(existingPayload: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>()
  if (!existingPayload || typeof existingPayload !== 'object') return map
  const profiles = Array.isArray((existingPayload as Record<string, unknown>).profiles) ? ((existingPayload as Record<string, unknown>).profiles as unknown[]) : []
  for (const item of profiles) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const cfg = getProfileSealedContainer(rec)
    const sealed = rec.sealedApiKey ?? cfg.sealedApiKey
    if (typeof rec.id === 'string' && sealed && typeof sealed === 'object') {
      map.set(rec.id, sealed as Record<string, unknown>)
    }
  }
  return map
}

function extractExistingMcpSecretMap(existingPayload: unknown): Map<string, Record<string, Record<string, unknown>>> {
  const map = new Map<string, Record<string, Record<string, unknown>>>()
  if (!existingPayload || typeof existingPayload !== 'object') return map
  const servers = Array.isArray((existingPayload as Record<string, unknown>).servers) ? ((existingPayload as Record<string, unknown>).servers as unknown[]) : []
  for (const item of servers) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.id !== 'string') continue
    const secrets: Record<string, Record<string, unknown>> = {}
    const authObj = rec.auth && typeof rec.auth === 'object' ? (rec.auth as Record<string, unknown>) : null
    if (isSealedRecord(rec.sealedAuthToken)) secrets.authToken = rec.sealedAuthToken
    if (authObj && isSealedRecord(authObj.sealedToken)) secrets['auth.token'] = authObj.sealedToken
    if (authObj && authObj.sealedHeaders && typeof authObj.sealedHeaders === 'object') {
      for (const [k, v] of Object.entries(authObj.sealedHeaders as Record<string, unknown>)) {
        if (isSealedRecord(v)) secrets[`auth.header:${k}`] = v
      }
    }
    if (authObj && authObj.oauth && typeof authObj.oauth === 'object') {
      const oauth = authObj.oauth as Record<string, unknown>
      for (const k of ['clientSecret', 'accessToken', 'refreshToken']) {
        const sk = oauth[`sealed_${k}`]
        if (isSealedRecord(sk)) secrets[`auth.oauth.${k}`] = sk
      }
    }
    if (rec.sealedHeaders && typeof rec.sealedHeaders === 'object') {
      for (const [hdrKey, hdrVal] of Object.entries(rec.sealedHeaders as Record<string, unknown>)) {
        if (isSealedRecord(hdrVal)) secrets[`header:${hdrKey}`] = hdrVal
      }
    }
    map.set(rec.id, secrets)
  }
  return map
}

function preparePayloadForStorage(userId: string, configKey: UserConfigKey, incomingPayload: unknown, existingPayload: unknown): unknown {
  if (!incomingPayload || typeof incomingPayload !== 'object') {
    return incomingPayload ?? {}
  }

  if (configKey === 'personal_models') {
    const existingMap = extractExistingProfileSealedMap(existingPayload)
    const obj = incomingPayload as Record<string, unknown>
    const rawProfiles = Array.isArray(obj.profiles) ? obj.profiles : []
    const storedProfiles = rawProfiles.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const rec = { ...(raw as Record<string, unknown>) }
      const hasNestedConfig = rec.config && typeof rec.config === 'object' && !Array.isArray(rec.config)
      const cfg = hasNestedConfig ? { ...(rec.config as Record<string, unknown>) } : rec
      const id = typeof rec.id === 'string' && rec.id ? rec.id : 'default'
      const rawApiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : typeof rec.apiKey === 'string' ? rec.apiKey.trim() : ''
      const shouldClear = rec.clearApiKey === true || cfg.clearApiKey === true

      delete rec.apiKey
      delete rec.hasApiKey
      delete rec.apiKeyHint
      delete rec.clearApiKey
      delete rec.sealedApiKey
      if (hasNestedConfig) {
        delete cfg.apiKey
        delete cfg.hasApiKey
        delete cfg.apiKeyHint
        delete cfg.clearApiKey
        delete cfg.sealedApiKey
      }

      if (!shouldClear) {
        if (rawApiKey === KEEP_EXISTING_SECRET_SENTINEL || rawApiKey === '' || rawApiKey.includes('••••')) {
          const prev = existingMap.get(id)
          if (prev) {
            cfg.sealedApiKey = prev
          }
        } else {
          cfg.sealedApiKey = sealSecretField(userId, 'personal_models', id, 'apiKey', rawApiKey)
        }
      }

      if (hasNestedConfig) {
        rec.config = cfg
      }
      return rec
    })
    return { ...obj, profiles: storedProfiles }
  }

  if (configKey === 'mcp_servers') {
    const existingMap = extractExistingMcpSecretMap(existingPayload)
    const obj = incomingPayload as Record<string, unknown>
    const rawServers = Array.isArray(obj.servers) ? obj.servers : []
    const storedServers = rawServers.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const rec = { ...(raw as Record<string, unknown>) }
      const id = typeof rec.id === 'string' && rec.id ? rec.id : 'default'
      const prevSecrets = existingMap.get(id) || {}

      // Seal optional authToken if provided
      if (typeof rec.authToken === 'string') {
        const tok = rec.authToken.trim()
        delete rec.authToken
        delete rec.hasAuthToken
        if (tok === KEEP_EXISTING_SECRET_SENTINEL || tok === '' || tok.includes('••••')) {
          if (prevSecrets.authToken) rec.sealedAuthToken = prevSecrets.authToken
        } else {
          rec.sealedAuthToken = sealSecretField(userId, 'mcp_servers', id, 'authToken', tok)
        }
      } else if (prevSecrets.authToken && rec.hasAuthToken === true) {
        rec.sealedAuthToken = prevSecrets.authToken
      }
      delete rec.hasAuthToken

      // Seal structured McpServerConfig.auth tokens/headers/OAuth secrets
      if (rec.auth && typeof rec.auth === 'object' && !Array.isArray(rec.auth)) {
        const authObj = { ...(rec.auth as Record<string, unknown>) }
        if (typeof authObj.token === 'string') {
          const tok = authObj.token.trim()
          delete authObj.token
          if (tok === KEEP_EXISTING_SECRET_SENTINEL || tok === '' || tok.includes('••••')) {
            if (prevSecrets['auth.token']) authObj.sealedToken = prevSecrets['auth.token']
          } else {
            authObj.sealedToken = sealSecretField(userId, 'mcp_servers', id, 'auth.token', tok)
          }
        }
        if (Array.isArray(authObj.headers)) {
          const sealedAuthHeaders: Record<string, unknown> = {}
          authObj.headers = (authObj.headers as Array<Record<string, unknown>>).map((entry) => {
            if (!entry || typeof entry !== 'object') return entry
            const k = typeof entry.key === 'string' ? entry.key : ''
            const v = typeof entry.value === 'string' ? entry.value : ''
            if (!k || !/auth|token|key|secret|bearer|password/i.test(k)) return entry
            const trimmedVal = v.trim()
            if (trimmedVal === KEEP_EXISTING_SECRET_SENTINEL || trimmedVal === '' || trimmedVal.includes('••••')) {
              if (prevSecrets[`auth.header:${k}`]) {
                sealedAuthHeaders[k] = prevSecrets[`auth.header:${k}`]
                return { ...entry, value: KEEP_EXISTING_SECRET_SENTINEL }
              }
              return { ...entry, value: '' }
            }
            sealedAuthHeaders[k] = sealSecretField(userId, 'mcp_servers', id, `auth.header:${k}`, trimmedVal)
            return { ...entry, value: KEEP_EXISTING_SECRET_SENTINEL }
          })
          if (Object.keys(sealedAuthHeaders).length > 0) authObj.sealedHeaders = sealedAuthHeaders
        }
        if (authObj.oauth && typeof authObj.oauth === 'object' && !Array.isArray(authObj.oauth)) {
          const oauth = { ...(authObj.oauth as Record<string, unknown>) }
          for (const field of ['clientSecret', 'accessToken', 'refreshToken']) {
            if (typeof oauth[field] !== 'string') continue
            const rawVal = (oauth[field] as string).trim()
            delete oauth[field]
            if (rawVal === KEEP_EXISTING_SECRET_SENTINEL || rawVal === '' || rawVal.includes('••••')) {
              if (prevSecrets[`auth.oauth.${field}`]) oauth[`sealed_${field}`] = prevSecrets[`auth.oauth.${field}`]
            } else {
              oauth[`sealed_${field}`] = sealSecretField(userId, 'mcp_servers', id, `auth.oauth.${field}`, rawVal)
            }
          }
          authObj.oauth = oauth
        }
        rec.auth = authObj
      }

      // Seal HTTP headers if present
      if (rec.headers && typeof rec.headers === 'object' && !Array.isArray(rec.headers)) {
        const nextHeaders: Record<string, string> = {}
        const sealedHeaders: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(rec.headers as Record<string, unknown>)) {
          if (typeof v !== 'string') continue
          const isSensitive = /auth|token|key|secret|bearer|password/i.test(k)
          if (!isSensitive) {
            nextHeaders[k] = v
            continue
          }
          const trimmedVal = v.trim()
          if (trimmedVal === KEEP_EXISTING_SECRET_SENTINEL || trimmedVal === '' || trimmedVal.includes('••••')) {
            if (prevSecrets[`header:${k}`]) {
              sealedHeaders[k] = prevSecrets[`header:${k}`]
              nextHeaders[k] = KEEP_EXISTING_SECRET_SENTINEL
            }
          } else {
            sealedHeaders[k] = sealSecretField(userId, 'mcp_servers', id, `header:${k}`, trimmedVal)
            nextHeaders[k] = KEEP_EXISTING_SECRET_SENTINEL
          }
        }
        rec.headers = nextHeaders
        if (Object.keys(sealedHeaders).length > 0) {
          rec.sealedHeaders = sealedHeaders
        }
      }
      return rec
    })
    return { ...obj, servers: storedServers }
  }

  return incomingPayload
}

function presentPayloadForClient(userId: string, configKey: UserConfigKey, storedPayload: unknown, includeSecrets: boolean): unknown {
  if (!storedPayload || typeof storedPayload !== 'object') {
    return storedPayload ?? {}
  }

  if (configKey === 'personal_models') {
    const obj = storedPayload as Record<string, unknown>
    const rawProfiles = Array.isArray(obj.profiles) ? obj.profiles : []
    const presented = rawProfiles.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const rec = { ...(raw as Record<string, unknown>) }
      const hasNestedConfig = rec.config && typeof rec.config === 'object' && !Array.isArray(rec.config)
      const cfg = hasNestedConfig ? { ...(rec.config as Record<string, unknown>) } : rec
      const id = typeof rec.id === 'string' && rec.id ? rec.id : 'default'
      const sealedWrap = (cfg.sealedApiKey ?? rec.sealedApiKey) as Record<string, unknown> | undefined
      delete rec.sealedApiKey
      delete cfg.sealedApiKey
      if (sealedWrap && isSealedRecord(sealedWrap)) {
        cfg.hasApiKey = true
        cfg.apiKeyHint = typeof sealedWrap.maskedHint === 'string' ? sealedWrap.maskedHint : '••••••••'
        if (includeSecrets) {
          const plaintext = tryUnsealSecretField(userId, 'personal_models', id, 'apiKey', sealedWrap)
          if (plaintext !== undefined) {
            cfg.apiKey = plaintext
          }
        } else if (!hasNestedConfig) {
          cfg.apiKey = ''
        }
      } else {
        cfg.hasApiKey = false
      }
      if (hasNestedConfig) {
        rec.config = cfg
      }
      return rec
    })
    return { ...obj, profiles: presented }
  }

  if (configKey === 'mcp_servers') {
    const obj = storedPayload as Record<string, unknown>
    const rawServers = Array.isArray(obj.servers) ? obj.servers : []
    const presented = rawServers.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const rec = { ...(raw as Record<string, unknown>) }
      const id = typeof rec.id === 'string' && rec.id ? rec.id : 'default'
      const sealedAuth = rec.sealedAuthToken as Record<string, unknown> | undefined
      delete rec.sealedAuthToken
      if (sealedAuth && isSealedRecord(sealedAuth)) {
        rec.hasAuthToken = true
        if (includeSecrets) {
          const tok = tryUnsealSecretField(userId, 'mcp_servers', id, 'authToken', sealedAuth)
          if (tok !== undefined) rec.authToken = tok
        }
      }

      if (rec.auth && typeof rec.auth === 'object' && !Array.isArray(rec.auth)) {
        const authObj = { ...(rec.auth as Record<string, unknown>) }
        const sealedTok = authObj.sealedToken as Record<string, unknown> | undefined
        delete authObj.sealedToken
        if (sealedTok && isSealedRecord(sealedTok)) {
          if (includeSecrets) {
            const unsealed = tryUnsealSecretField(userId, 'mcp_servers', id, 'auth.token', sealedTok)
            if (unsealed !== undefined) authObj.token = unsealed
          } else {
            authObj.token = typeof sealedTok.maskedHint === 'string' ? sealedTok.maskedHint : '••••••••'
          }
        }
        const sealedAuthHeaders = authObj.sealedHeaders && typeof authObj.sealedHeaders === 'object' ? (authObj.sealedHeaders as Record<string, unknown>) : null
        delete authObj.sealedHeaders
        if (sealedAuthHeaders && Array.isArray(authObj.headers)) {
          authObj.headers = (authObj.headers as Array<Record<string, unknown>>).map((entry) => {
            if (!entry || typeof entry !== 'object') return entry
            const k = typeof entry.key === 'string' ? entry.key : ''
            const wrap = sealedAuthHeaders[k]
            if (!wrap || !isSealedRecord(wrap)) return entry
            if (includeSecrets) {
              const unsealed = tryUnsealSecretField(userId, 'mcp_servers', id, `auth.header:${k}`, wrap)
              return { ...entry, value: unsealed ?? '' }
            }
            return { ...entry, value: typeof wrap.maskedHint === 'string' ? wrap.maskedHint : '••••••••' }
          })
        }
        if (authObj.oauth && typeof authObj.oauth === 'object' && !Array.isArray(authObj.oauth)) {
          const oauth = { ...(authObj.oauth as Record<string, unknown>) }
          for (const field of ['clientSecret', 'accessToken', 'refreshToken']) {
            const wrap = oauth[`sealed_${field}`]
            delete oauth[`sealed_${field}`]
            if (!isSealedRecord(wrap)) continue
            if (includeSecrets) {
              const unsealed = tryUnsealSecretField(userId, 'mcp_servers', id, `auth.oauth.${field}`, wrap)
              if (unsealed !== undefined) oauth[field] = unsealed
            } else {
              oauth[field] = typeof wrap.maskedHint === 'string' ? wrap.maskedHint : '••••••••'
            }
          }
          authObj.oauth = oauth
        }
        rec.auth = authObj
      }

      const sealedHeaders = rec.sealedHeaders && typeof rec.sealedHeaders === 'object' ? (rec.sealedHeaders as Record<string, unknown>) : null
      delete rec.sealedHeaders
      if (sealedHeaders && rec.headers && typeof rec.headers === 'object') {
        const nextHeaders = { ...(rec.headers as Record<string, string>) }
        for (const [k, wrap] of Object.entries(sealedHeaders)) {
          if (!isSealedRecord(wrap)) continue
          if (includeSecrets) {
            const unsealed = tryUnsealSecretField(userId, 'mcp_servers', id, `header:${k}`, wrap)
            nextHeaders[k] = unsealed ?? ''
          } else {
            nextHeaders[k] = typeof wrap.maskedHint === 'string' ? wrap.maskedHint : '••••••••'
          }
        }
        rec.headers = nextHeaders
      }
      return rec
    })
    return { ...obj, servers: presented }
  }

  return storedPayload
}

function formatEntry(userId: string, row: RawUserKvRow, includeSecrets: boolean): UserConfigEntry | null {
  if (!isValidUserConfigKey(row.config_key)) return null
  return {
    configKey: row.config_key,
    payload: presentPayloadForClient(userId, row.config_key, row.payload, includeSecrets),
    version: Number(row.version) || 1,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }
}

export async function listUserConfigs(
  db: TeamDbClient,
  userId: string,
  options?: { keys?: UserConfigKey[]; includeSecrets?: boolean }
): Promise<Partial<Record<UserConfigKey, UserConfigEntry>>> {
  const includeSecrets = Boolean(options?.includeSecrets)
  const keys = options?.keys?.filter((k) => isValidUserConfigKey(k))
  const res =
    keys && keys.length > 0
      ? await db.query<RawUserKvRow>(
          'SELECT config_key, payload, version, updated_at FROM user_kv_configs WHERE user_id = $1 AND config_key = ANY($2::text[]) ORDER BY config_key ASC',
          [userId, keys]
        )
      : await db.query<RawUserKvRow>('SELECT config_key, payload, version, updated_at FROM user_kv_configs WHERE user_id = $1 ORDER BY config_key ASC', [userId])

  const out: Partial<Record<UserConfigKey, UserConfigEntry>> = {}
  for (const row of res.rows) {
    const entry = formatEntry(userId, row, includeSecrets)
    if (entry) {
      out[entry.configKey] = entry
    }
  }
  return out
}

export async function getUserConfig(db: TeamDbClient, userId: string, configKey: UserConfigKey, options?: { includeSecrets?: boolean }): Promise<UserConfigEntry | null> {
  const res = await db.query<RawUserKvRow>('SELECT config_key, payload, version, updated_at FROM user_kv_configs WHERE user_id = $1 AND config_key = $2', [userId, configKey])
  const row = res.rows[0]
  if (!row) return null
  return formatEntry(userId, row, Boolean(options?.includeSecrets))
}

export interface UpsertUserConfigResult {
  conflict?: boolean
  entry: UserConfigEntry
}

export async function upsertUserConfig(
  db: TeamDbClient,
  params: {
    userId: string
    configKey: UserConfigKey
    payload: unknown
    expectedVersion?: number
  }
): Promise<UpsertUserConfigResult> {
  const existingRes = await db.query<RawUserKvRow>('SELECT config_key, payload, version, updated_at FROM user_kv_configs WHERE user_id = $1 AND config_key = $2', [
    params.userId,
    params.configKey,
  ])
  const existing = existingRes.rows[0]

  if (typeof params.expectedVersion === 'number' && existing) {
    const currentVersion = Number(existing.version) || 1
    if (currentVersion !== params.expectedVersion) {
      const currentEntry = formatEntry(params.userId, existing, false)
      return {
        conflict: true,
        entry: currentEntry || {
          configKey: params.configKey,
          payload: {},
          version: currentVersion,
          updatedAt: new Date().toISOString(),
        },
      }
    }
  }

  const storedPayload = preparePayloadForStorage(params.userId, params.configKey, params.payload, existing?.payload)

  const upsertRes = await db.query<RawUserKvRow>(
    `
      INSERT INTO user_kv_configs (user_id, config_key, payload, version, updated_at)
      VALUES ($1, $2, $3::jsonb, 1, NOW())
      ON CONFLICT (user_id, config_key) DO UPDATE SET
        payload = EXCLUDED.payload,
        version = user_kv_configs.version + 1,
        updated_at = NOW()
      RETURNING config_key, payload, version, updated_at
    `,
    [params.userId, params.configKey, JSON.stringify(storedPayload)]
  )

  const saved = formatEntry(params.userId, upsertRes.rows[0], false)
  return {
    entry: saved || {
      configKey: params.configKey,
      payload: {},
      version: 1,
      updatedAt: new Date().toISOString(),
    },
  }
}

export async function deleteUserConfig(db: TeamDbClient, userId: string, configKey: UserConfigKey): Promise<boolean> {
  const res = await db.query('DELETE FROM user_kv_configs WHERE user_id = $1 AND config_key = $2', [userId, configKey])
  return (res.rowCount ?? 0) > 0
}
