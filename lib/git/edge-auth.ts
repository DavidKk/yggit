import type { AuthCallback, AuthFailureCallback, AuthSuccessCallback, GitAuth } from 'isomorphic-git'

import { resolveGitCorsProxyPrefix } from '@/lib/git/cors-proxy-shared'
import { getEdgeRemoteProjects } from '@/lib/git/indexeddb-handles'
import { defaultGitAuthUsername, type ParsedGitRemoteLocation, parseGitRemoteLocation } from '@/lib/git/remote-location'
import { deleteEdgeSecret, isWebCryptoVaultSupported, openEdgeSecret, sealEdgeSecret } from '@/lib/security/edge-vault'

export interface StoredGitPatCredential {
  username: string
  password: string
}

export type EdgeGitOperation = 'push' | 'pull' | 'fetch' | 'clone' | 'delete_remote_branch' | 'sync_branch'

export interface EdgeGitAuthRequest {
  id: string
  mode?: 'edge' | 'local'
  protocol?: 'https' | 'http' | 'ssh'
  localSshFallback?: boolean
  operation: EdgeGitOperation
  remoteName: string
  remoteUrl: string
  origin: string
  host: string
  path?: string
  defaultUsername: string
  suggestedHttpsUrl?: string
  isRetry: boolean
  reason?: string
  /** True when the caller can re-open an OAuth authorization flow instead of Token entry. */
  canSwitchToOAuth?: boolean
  /** True when the platform is already authorized; modal opens read-only with controls disabled. */
  authorized?: boolean
  /** Optional revoke handler invoked after confirmation to clear MR/session auth state immediately. */
  onRevoke?: () => Promise<boolean> | boolean
}

export type EdgeGitAuthResponse =
  | { cancelled: true; switchToOAuth?: boolean }
  | {
      cancelled: false
      sshRetryOnly?: boolean
      username: string
      password: string
      remember: boolean
      reuseSaved?: boolean
      overrideUrl?: string
    }

export type EdgeGitAuthPromptHandler = (request: EdgeGitAuthRequest) => Promise<EdgeGitAuthResponse>

export type ParsedEdgeRemoteLocation =
  | { kind: 'http'; url: string; origin: string; host: string }
  | { kind: 'ssh'; url: string; suggestedHttpsUrl: string; origin: string; host: string }
  | Extract<ParsedGitRemoteLocation, { kind: 'local' | 'invalid' }>

const SESSION_CREDENTIALS = new Map<string, StoredGitPatCredential>()
const SKIP_REMOTE_PROJECT_TOKEN_ORIGINS = new Set<string>()
let promptHandler: EdgeGitAuthPromptHandler | null = null
let promptQueue: Promise<unknown> = Promise.resolve()

function vaultKeyForOrigin(origin: string): string {
  return `git-pat:${origin}`
}

export { defaultGitAuthUsername }

/** Parse a remote URL while preserving the backwards-compatible Edge shape. */
export function parseEdgeRemoteLocation(remoteUrl: string): ParsedEdgeRemoteLocation {
  const parsed = parseGitRemoteLocation(remoteUrl)
  if (parsed.kind === 'http') {
    return {
      kind: 'http',
      url: parsed.url,
      origin: parsed.origin,
      host: parsed.host,
    }
  }
  if (parsed.kind === 'ssh') {
    return {
      kind: 'ssh',
      url: parsed.url,
      suggestedHttpsUrl: parsed.suggestedHttpsUrl,
      origin: parsed.origin,
      host: parsed.host,
    }
  }
  return parsed
}

/** Register the active UI modal handler for Edge Git HTTPS authentication prompts. */
export function registerEdgeGitAuthHandler(handler: EdgeGitAuthPromptHandler): () => void {
  promptHandler = handler
  return () => {
    if (promptHandler === handler) {
      promptHandler = null
    }
  }
}

/** Serialize concurrent UI auth prompts so two operations never collide on one modal. */
export async function requestEdgeGitAuth(request: EdgeGitAuthRequest): Promise<EdgeGitAuthResponse> {
  if (!promptHandler) {
    throw new Error(`Authentication required for ${request.origin} (${request.operation}). Configure a Personal Access Token (PAT) in Remote Projects or retry from the UI.`)
  }

  const run = promptQueue.then(() => {
    if (!promptHandler) {
      return { cancelled: true } as EdgeGitAuthResponse
    }
    return promptHandler(request)
  })
  promptQueue = run.catch(() => undefined)
  return run
}

/** Clear session and encrypted vault PAT for an origin (e.g. after a 401 failure). */
export async function clearEdgeGitCredential(urlOrOrigin: string): Promise<void> {
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Use caller string if already origin
  }
  SESSION_CREDENTIALS.delete(origin)
  SKIP_REMOTE_PROJECT_TOKEN_ORIGINS.add(origin)
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('yggit.edge.auth.index.v1')
      if (raw) {
        const parsed = JSON.parse(raw) as Array<{ origin?: string }>
        if (Array.isArray(parsed)) {
          const lower = origin.toLowerCase()
          window.localStorage.setItem('yggit.edge.auth.index.v1', JSON.stringify(parsed.filter((e) => e?.origin?.toLowerCase() !== lower)))
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }
  if (isWebCryptoVaultSupported()) {
    await deleteEdgeSecret(vaultKeyForOrigin(origin)).catch(() => undefined)
  }
}

/** Persist a verified Edge Git PAT in memory and optionally encrypted in the browser vault. */
export async function saveEdgeGitCredential(urlOrOrigin: string, cred: StoredGitPatCredential, remember: boolean): Promise<void> {
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Use caller string if already origin
  }
  SESSION_CREDENTIALS.set(origin, cred)
  SKIP_REMOTE_PROJECT_TOKEN_ORIGINS.delete(origin)
  if (remember && isWebCryptoVaultSupported()) {
    await sealEdgeSecret(vaultKeyForOrigin(origin), JSON.stringify(cred))
  }
}

/** Read a saved credential from session cache, encrypted vault, or matching Remote Project records. */
export async function getStoredEdgeGitCredential(urlOrOrigin: string): Promise<StoredGitPatCredential | undefined> {
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Treat as origin string
  }

  const inMemory = SESSION_CREDENTIALS.get(origin)
  if (inMemory?.password) return inMemory

  if (isWebCryptoVaultSupported()) {
    try {
      const raw = await openEdgeSecret(vaultKeyForOrigin(origin))
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredGitPatCredential>
        if (parsed.password) {
          const cred: StoredGitPatCredential = {
            username: parsed.username || defaultGitAuthUsername(origin),
            password: parsed.password,
          }
          SESSION_CREDENTIALS.set(origin, cred)
          return cred
        }
      }
    } catch {
      // Ignore corrupt/unreadable vault entries and fall through
    }
  }

  if (!SKIP_REMOTE_PROJECT_TOKEN_ORIGINS.has(origin) && typeof indexedDB !== 'undefined') {
    try {
      const remotes = await getEdgeRemoteProjects()
      for (const item of remotes) {
        if (!item.token?.trim()) continue
        try {
          if (new URL(item.url).origin === origin) {
            return {
              username: defaultGitAuthUsername(origin),
              password: item.token.trim(),
            }
          }
        } catch {
          // Ignore malformed saved project URLs
        }
      }
    } catch {
      // IndexedDB unavailable in non-browser contexts
    }
  }

  return undefined
}

export interface EdgeGitAuthCallbacks {
  onAuth: AuthCallback
  onAuthFailure: AuthFailureCallback
  onAuthSuccess: AuthSuccessCallback
}

/** Build `isomorphic-git` HTTP authentication callbacks backed by the encrypted browser vault + modal UI. */
export function createEdgeGitAuthCallbacks(options: {
  operation: EdgeGitOperation
  remoteName: string
  initialCredential?: StoredGitPatCredential
  initialRemember?: boolean
}): EdgeGitAuthCallbacks {
  let pendingCred: StoredGitPatCredential | undefined = options.initialCredential
  let shouldRemember = options.initialRemember ?? false

  const promptForOrigin = async (url: string, isRetry: boolean, reason?: string): Promise<GitAuth> => {
    const parsedOrigin = (() => {
      try {
        return new URL(url).origin
      } catch {
        return url
      }
    })()
    const host = (() => {
      try {
        return new URL(url).host
      } catch {
        return url
      }
    })()

    const response = await requestEdgeGitAuth({
      id: `${options.operation}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      operation: options.operation,
      remoteName: options.remoteName,
      remoteUrl: url,
      origin: parsedOrigin,
      host,
      defaultUsername: defaultGitAuthUsername(host),
      isRetry,
      reason,
    })

    if (response.cancelled) {
      return { cancel: true }
    }

    const cred: StoredGitPatCredential = {
      username: response.username.trim() || defaultGitAuthUsername(host),
      password: response.password,
    }
    pendingCred = cred
    shouldRemember = response.remember
    SESSION_CREDENTIALS.set(parsedOrigin, cred)
    return cred
  }

  return {
    onAuth: async (url) => {
      if (pendingCred?.password) {
        const next = pendingCred
        pendingCred = undefined
        return next
      }

      const stored = await getStoredEdgeGitCredential(url)
      if (stored?.password) {
        pendingCred = stored
        return stored
      }

      return promptForOrigin(url, false)
    },

    onAuthFailure: async (url) => {
      pendingCred = undefined
      await clearEdgeGitCredential(url)
      return promptForOrigin(url, true, 'Authentication rejected by remote server. Verify Personal Access Token permissions.')
    },

    onAuthSuccess: async (url, auth) => {
      const password = auth.password || pendingCred?.password
      if (!password) return
      const cred: StoredGitPatCredential = {
        username: auth.username || pendingCred?.username || defaultGitAuthUsername(url),
        password,
      }
      await saveEdgeGitCredential(url, cred, shouldRemember)
    },
  }
}

/** Validate remote URL compatibility for Edge HTTP(S) transport and resolve corsProxy + auth callbacks. */
export async function prepareEdgeRemoteTransport(params: { operation: EdgeGitOperation; remoteName: string; remoteUrl: string }): Promise<{
  effectiveUrl: string
  corsProxy: string
  callbacks: EdgeGitAuthCallbacks
}> {
  const parsed = parseEdgeRemoteLocation(params.remoteUrl)
  if (parsed.kind === 'local') {
    throw new Error(
      `Remote "${params.remoteName}" points to a local filesystem path (${parsed.url}). Pure-browser Edge mode only supports HTTPS/HTTP remotes; switch to Local mode or use an HTTPS remote.`
    )
  }
  if (parsed.kind === 'invalid') {
    throw new Error(`Invalid remote URL configured for "${params.remoteName}": ${params.remoteUrl}`)
  }

  let effectiveUrl = parsed.kind === 'http' ? parsed.url : parsed.suggestedHttpsUrl
  let initialCredential: StoredGitPatCredential | undefined
  let initialRemember = false

  if (parsed.kind === 'ssh') {
    const response = await requestEdgeGitAuth({
      id: `${params.operation}-ssh-${Date.now()}`,
      operation: params.operation,
      remoteName: params.remoteName,
      remoteUrl: parsed.url,
      suggestedHttpsUrl: parsed.suggestedHttpsUrl,
      origin: parsed.origin,
      host: parsed.host,
      defaultUsername: defaultGitAuthUsername(parsed.host),
      isRetry: false,
      reason: 'Browser Edge mode cannot execute SSH transport directly. Confirm HTTPS URL + Personal Access Token to continue.',
    })
    if (response.cancelled) {
      throw new Error('Authentication cancelled by user')
    }
    const candidateUrl = response.overrideUrl?.trim() || parsed.suggestedHttpsUrl
    const reParsed = parseEdgeRemoteLocation(candidateUrl)
    if (reParsed.kind !== 'http') {
      throw new Error('Override URL must start with https:// or http://')
    }
    effectiveUrl = reParsed.url
    initialCredential = {
      username: response.username.trim() || defaultGitAuthUsername(reParsed.host),
      password: response.password,
    }
    initialRemember = response.remember
  }

  const corsProxy = resolveGitCorsProxyPrefix(effectiveUrl)
  if (!corsProxy) {
    throw new Error(`Unsupported protocol for Edge remote transport: ${effectiveUrl}`)
  }

  const callbacks = createEdgeGitAuthCallbacks({
    operation: params.operation,
    remoteName: params.remoteName,
    initialCredential,
    initialRemember,
  })

  return {
    effectiveUrl,
    corsProxy,
    callbacks,
  }
}

export interface StoredEdgeOAuthAppConfig {
  clientId: string
  clientSecret?: string
}

function oauthVaultKeyForOrigin(origin: string): string {
  return `mr-oauth-app:${origin}`
}

/** Save Edge OAuth Client ID and optional Client Secret encrypted inside WebCrypto Vault. */
export async function saveEdgeOAuthAppConfig(urlOrOrigin: string, config: StoredEdgeOAuthAppConfig): Promise<void> {
  if (!isWebCryptoVaultSupported()) return
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Use caller string if already origin
  }
  const cleanId = config.clientId.trim()
  if (!cleanId) return
  const payload: StoredEdgeOAuthAppConfig = {
    clientId: cleanId,
    ...(config.clientSecret?.trim() ? { clientSecret: config.clientSecret.trim() } : {}),
  }
  await sealEdgeSecret(oauthVaultKeyForOrigin(origin), JSON.stringify(payload)).catch(() => undefined)
}

/** Load Edge OAuth Client ID and optional Client Secret from encrypted WebCrypto Vault. */
export async function getEdgeOAuthAppConfig(urlOrOrigin: string): Promise<StoredEdgeOAuthAppConfig | null> {
  if (!isWebCryptoVaultSupported()) return null
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Use caller string if already origin
  }
  try {
    const raw = await openEdgeSecret(oauthVaultKeyForOrigin(origin))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredEdgeOAuthAppConfig>
    if (!parsed.clientId) return null
    return {
      clientId: parsed.clientId,
      clientSecret: parsed.clientSecret || undefined,
    }
  } catch {
    return null
  }
}

/** Delete stored Edge OAuth Client ID and Client Secret from WebCrypto Vault. */
export async function clearEdgeOAuthAppConfig(urlOrOrigin: string): Promise<void> {
  if (!isWebCryptoVaultSupported()) return
  let origin = urlOrOrigin
  try {
    origin = new URL(urlOrOrigin).origin
  } catch {
    // Use caller string if already origin
  }
  await deleteEdgeSecret(oauthVaultKeyForOrigin(origin)).catch(() => undefined)
}
