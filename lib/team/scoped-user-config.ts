import { fetchTeamProxy } from './client-fetch'
import { type ClientTeamBindingStatus, SYNCABLE_USER_CONFIG_KEYS, type UserConfigEntry, type UserConfigKey } from './types'

const ACTIVE_SCOPE_STORAGE_KEY = 'yggit.workspace.active_scope.v1'
const SCOPED_CONFIG_UPDATED_EVENT = 'yggit:scoped_user_config_updated'

export type WorkspaceScope =
  | { kind: 'personal' }
  | {
      kind: 'team'
      scopeHash: string
      serverOrigin: string
      userId: string
    }

interface StoredScopedEntry<T = unknown> {
  version: number
  updatedAt: string
  payload: T
}

let inMemoryScope: WorkspaceScope | null = null
const inMemoryTeamCache = new Map<string, StoredScopedEntry>()
const inMemoryListeners = new Set<(keys: UserConfigKey[]) => void>()
const pendingWriteQueue = new Map<string, Promise<unknown>>()

export function computeTeamScopeHash(serverOrigin: string, userId: string): string {
  const normalized = `${serverOrigin.trim().replace(/\/+$/, '')}::${userId.trim()}`
  // Dual 32-bit FNV-1a mix for deterministic cross-runtime cache namespacing without node:crypto
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < normalized.length; i += 1) {
    const c = normalized.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= (c + i) & 0xff
    h2 = Math.imul(h2, 0x01000193)
  }
  const part1 = (h1 >>> 0).toString(36).padStart(7, '0')
  const part2 = (h2 >>> 0).toString(36).padStart(7, '0')
  return `${part1}${part2}`.slice(0, 12)
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // Ignore storage access errors
  }
  return null
}

function scopedCacheKey(scopeHash: string, key: UserConfigKey): string {
  return `yggit.ws.${scopeHash}.user_cfg.${key}`
}

export function getActiveWorkspaceScope(): WorkspaceScope {
  if (inMemoryScope) return inMemoryScope
  const storage = getSafeLocalStorage()
  if (storage) {
    try {
      const raw = storage.getItem(ACTIVE_SCOPE_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspaceScope>
        if (parsed?.kind === 'team' && typeof parsed.scopeHash === 'string' && parsed.scopeHash && typeof parsed.serverOrigin === 'string' && typeof parsed.userId === 'string') {
          inMemoryScope = {
            kind: 'team',
            scopeHash: parsed.scopeHash,
            serverOrigin: parsed.serverOrigin,
            userId: parsed.userId,
          }
          return inMemoryScope
        }
      }
    } catch {
      // Ignore malformed stored scope
    }
  }
  return { kind: 'personal' }
}

export function isTeamWorkspaceScopeActive(): boolean {
  return getActiveWorkspaceScope().kind === 'team'
}

function notifyScopedConfigListeners(keys: UserConfigKey[]): void {
  if (keys.length === 0) return
  for (const listener of inMemoryListeners) {
    try {
      listener(keys)
    } catch {
      // Keep notifying other subscribers
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(SCOPED_CONFIG_UPDATED_EVENT, { detail: { keys } }))
    } catch {
      // Ignore dispatch errors
    }
  }
}

export function subscribeScopedUserConfig(listener: (keys: UserConfigKey[]) => void, filterKeys?: UserConfigKey[]): () => void {
  const filterSet = filterKeys ? new Set(filterKeys) : null
  const wrapped = (keys: UserConfigKey[]) => {
    if (!filterSet || keys.some((k) => filterSet.has(k))) {
      listener(keys)
    }
  }
  inMemoryListeners.add(wrapped)

  const onWindowEvent = (evt: Event) => {
    const custom = evt as CustomEvent<{ keys?: UserConfigKey[] }>
    const keys = Array.isArray(custom.detail?.keys) ? custom.detail.keys : [...SYNCABLE_USER_CONFIG_KEYS]
    if (!filterSet || keys.some((k) => filterSet.has(k))) {
      listener(keys)
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(SCOPED_CONFIG_UPDATED_EVENT, onWindowEvent as EventListener)
  }

  return () => {
    inMemoryListeners.delete(wrapped)
    if (typeof window !== 'undefined') {
      window.removeEventListener(SCOPED_CONFIG_UPDATED_EVENT, onWindowEvent as EventListener)
    }
  }
}

export function setActiveWorkspaceScope(nextScope: WorkspaceScope): boolean {
  const prev = getActiveWorkspaceScope()
  const changed = prev.kind !== nextScope.kind || (prev.kind === 'team' && nextScope.kind === 'team' && prev.scopeHash !== nextScope.scopeHash)

  inMemoryScope = nextScope
  const storage = getSafeLocalStorage()
  if (storage) {
    try {
      if (nextScope.kind === 'team') {
        storage.setItem(ACTIVE_SCOPE_STORAGE_KEY, JSON.stringify(nextScope))
      } else {
        storage.setItem(ACTIVE_SCOPE_STORAGE_KEY, JSON.stringify({ kind: 'personal' }))
      }
    } catch {
      // Ignore persistence errors
    }
  }

  if (changed) {
    notifyScopedConfigListeners([...SYNCABLE_USER_CONFIG_KEYS])
  }
  return changed
}

function readTeamCacheRecord<T>(scopeHash: string, key: UserConfigKey): StoredScopedEntry<T> | null {
  const fullKey = scopedCacheKey(scopeHash, key)
  const mem = inMemoryTeamCache.get(fullKey)
  if (mem) return mem as StoredScopedEntry<T>

  const storage = getSafeLocalStorage()
  if (storage) {
    try {
      const raw = storage.getItem(fullKey)
      if (raw) {
        const parsed = JSON.parse(raw) as StoredScopedEntry<T>
        if (parsed && typeof parsed === 'object' && 'payload' in parsed) {
          inMemoryTeamCache.set(fullKey, parsed)
          return parsed
        }
      }
    } catch {
      // Ignore malformed cache item
    }
  }
  return null
}

function writeTeamCacheRecord<T>(scopeHash: string, key: UserConfigKey, entry: StoredScopedEntry<T>): void {
  const fullKey = scopedCacheKey(scopeHash, key)
  inMemoryTeamCache.set(fullKey, entry)
  const storage = getSafeLocalStorage()
  if (storage) {
    try {
      storage.setItem(fullKey, JSON.stringify(entry))
    } catch {
      // Ignore quota errors
    }
  }
}

export function readScopedUserConfig<T>(key: UserConfigKey, scope = getActiveWorkspaceScope()): T | null {
  if (scope.kind !== 'team') return null
  const record = readTeamCacheRecord<T>(scope.scopeHash, key)
  return record ? record.payload : null
}

export function hydrateTeamUserConfigs(scope: Extract<WorkspaceScope, { kind: 'team' }>, userConfigs?: Partial<Record<UserConfigKey, UserConfigEntry>> | null): UserConfigKey[] {
  const updatedKeys: UserConfigKey[] = []
  if (!userConfigs) return updatedKeys

  for (const key of SYNCABLE_USER_CONFIG_KEYS) {
    const incoming = userConfigs[key]
    if (!incoming) continue
    const existing = readTeamCacheRecord(scope.scopeHash, key)
    const incomingUpdated = incoming.updatedAt || new Date().toISOString()
    const shouldReplace = !existing || incoming.version > existing.version || (incoming.version === existing.version && incomingUpdated !== existing.updatedAt)
    if (shouldReplace) {
      writeTeamCacheRecord(scope.scopeHash, key, {
        version: incoming.version,
        updatedAt: incomingUpdated,
        payload: incoming.payload,
      })
      updatedKeys.push(key)
    }
  }

  if (updatedKeys.length > 0) {
    notifyScopedConfigListeners(updatedKeys)
  }
  return updatedKeys
}

export function syncWorkspaceScopeFromTeamStatus(status: ClientTeamBindingStatus): WorkspaceScope {
  if (status.connected && !status.paused && status.serverOrigin && status.user?.id) {
    const nextScope: WorkspaceScope = {
      kind: 'team',
      scopeHash: computeTeamScopeHash(status.serverOrigin, status.user.id),
      serverOrigin: status.serverOrigin,
      userId: status.user.id,
    }
    setActiveWorkspaceScope(nextScope)
    hydrateTeamUserConfigs(nextScope, status.userConfigs)
    return nextScope
  }

  const personalScope: WorkspaceScope = { kind: 'personal' }
  setActiveWorkspaceScope(personalScope)
  return personalScope
}

export function writeScopedUserConfig<T>(
  key: UserConfigKey,
  payload: T,
  options?: { syncRemote?: boolean; expectedVersion?: number; scope?: WorkspaceScope }
): Promise<UserConfigEntry<T> | null> {
  const scope = options?.scope ?? getActiveWorkspaceScope()
  if (scope.kind !== 'team') {
    return Promise.resolve(null)
  }

  const prev = readTeamCacheRecord<T>(scope.scopeHash, key)
  const optimisticVersion = (prev?.version ?? 0) + 1
  const nowIso = new Date().toISOString()
  writeTeamCacheRecord(scope.scopeHash, key, {
    version: optimisticVersion,
    updatedAt: nowIso,
    payload,
  })
  notifyScopedConfigListeners([key])

  const shouldSyncRemote = options?.syncRemote !== false && typeof window !== 'undefined' && typeof fetch === 'function' && process.env.NODE_ENV !== 'test'

  if (!shouldSyncRemote) {
    return Promise.resolve({
      configKey: key,
      payload,
      version: optimisticVersion,
      updatedAt: nowIso,
    })
  }

  const queueKey = scopedCacheKey(scope.scopeHash, key)
  const priorPromise = pendingWriteQueue.get(queueKey) ?? Promise.resolve()

  const nextPromise = priorPromise
    .catch(() => null)
    .then(async (): Promise<UserConfigEntry<T> | null> => {
      try {
        const res = await fetchTeamProxy(`/api/team/proxy/team/user-configs/${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payload,
            ...(typeof options?.expectedVersion === 'number' ? { expectedVersion: options.expectedVersion } : {}),
          }),
        })
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean
          data?: { entry?: UserConfigEntry<T> }
        } | null
        const entry = json?.data?.entry
        if (entry) {
          writeTeamCacheRecord(scope.scopeHash, key, {
            version: entry.version,
            updatedAt: entry.updatedAt,
            payload: entry.payload,
          })
          return entry
        }
      } catch {
        // Keep local team cache so rapid edits survive transient offline errors
      }
      return null
    })

  pendingWriteQueue.set(queueKey, nextPromise)
  return nextPromise
}

export async function refreshScopedUserConfigFromRemote<T>(key: UserConfigKey, scope = getActiveWorkspaceScope()): Promise<T | null> {
  if (scope.kind !== 'team') return null
  if (typeof window === 'undefined' || typeof fetch !== 'function' || process.env.NODE_ENV === 'test') {
    return readScopedUserConfig<T>(key, scope)
  }
  try {
    const res = await fetchTeamProxy(`/api/team/proxy/team/user-configs/${encodeURIComponent(key)}`)
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean
      data?: { entry?: UserConfigEntry<T> | null }
    } | null
    const entry = json?.data?.entry
    if (res.ok && json?.ok && entry) {
      writeTeamCacheRecord(scope.scopeHash, key, {
        version: entry.version,
        updatedAt: entry.updatedAt,
        payload: entry.payload,
      })
      notifyScopedConfigListeners([key])
      return entry.payload
    }
  } catch {
    // Ignore transient fetch failures; cached value remains available
  }
  return readScopedUserConfig<T>(key, scope)
}

export function resetScopedUserConfigForTesting(): void {
  inMemoryScope = null
  inMemoryTeamCache.clear()
  pendingWriteQueue.clear()
  const storage = getSafeLocalStorage()
  if (storage) {
    storage.removeItem(ACTIVE_SCOPE_STORAGE_KEY)
  }
}
