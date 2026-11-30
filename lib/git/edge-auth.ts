import type { AuthCallback, AuthFailureCallback, AuthSuccessCallback, GitAuth } from 'isomorphic-git'

import { resolveGitCorsProxyPrefix } from '@/lib/git/cors-proxy-shared'
import { getEdgeRemoteProjects } from '@/lib/git/indexeddb-handles'
import { deleteEdgeSecret, isWebCryptoVaultSupported, openEdgeSecret, sealEdgeSecret } from '@/lib/security/edge-vault'

export interface StoredGitPatCredential {
  username: string
  password: string
}

export type EdgeGitOperation = 'push' | 'pull' | 'fetch'

export interface EdgeGitAuthRequest {
  id: string
  operation: EdgeGitOperation
  remoteName: string
  remoteUrl: string
  origin: string
  host: string
  defaultUsername: string
  suggestedHttpsUrl?: string
  isRetry: boolean
  reason?: string
}

export type EdgeGitAuthResponse =
  | { cancelled: true }
  | {
      cancelled: false
      username: string
      password: string
      remember: boolean
      overrideUrl?: string
    }

export type EdgeGitAuthPromptHandler = (request: EdgeGitAuthRequest) => Promise<EdgeGitAuthResponse>

export type ParsedEdgeRemoteLocation =
  | { kind: 'http'; url: string; origin: string; host: string }
  | { kind: 'ssh'; url: string; suggestedHttpsUrl: string; origin: string; host: string }
  | { kind: 'local'; url: string }
  | { kind: 'invalid'; url: string }

const SESSION_CREDENTIALS = new Map<string, StoredGitPatCredential>()
const SKIP_REMOTE_PROJECT_TOKEN_ORIGINS = new Set<string>()
let promptHandler: EdgeGitAuthPromptHandler | null = null
let promptQueue: Promise<unknown> = Promise.resolve()

function vaultKeyForOrigin(origin: string): string {
  return `git-pat:${origin}`
}

function isWindowsDrivePath(value: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(value)
}

/** Determine a sensible HTTPS Git username default for PAT auth when user omits username. */
export function defaultGitAuthUsername(urlOrHost: string): string {
  const lower = urlOrHost.toLowerCase()
  if (lower.includes('gitlab')) return 'oauth2'
  if (lower.includes('github')) return 'x-access-token'
  if (lower.includes('bitbucket')) return 'x-token-auth'
  return 'git'
}

/** Parse and categorize an Edge repository remote URL (HTTPS/HTTP, SSH, or local disk path). */
export function parseEdgeRemoteLocation(remoteUrl: string): ParsedEdgeRemoteLocation {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return { kind: 'invalid', url: trimmed }

  if (trimmed.startsWith('file://') || trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../') || isWindowsDrivePath(trimmed)) {
    return { kind: 'local', url: trimmed }
  }

  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed)
      parsed.username = ''
      parsed.password = ''
      const cleanUrl = parsed.toString()
      return {
        kind: 'http',
        url: cleanUrl,
        origin: parsed.origin,
        host: parsed.host.toLowerCase(),
      }
    } catch {
      return { kind: 'invalid', url: trimmed }
    }
  }

  if (trimmed.startsWith('ssh://')) {
    try {
      const parsed = new URL(trimmed)
      const host = parsed.hostname.toLowerCase()
      const cleanPath = parsed.pathname.replace(/^\/+/, '')
      if (!host || !cleanPath) return { kind: 'invalid', url: trimmed }
      const suggestedHttpsUrl = `https://${host}/${cleanPath}`
      return {
        kind: 'ssh',
        url: trimmed,
        suggestedHttpsUrl,
        origin: `https://${host}`,
        host,
      }
    } catch {
      return { kind: 'invalid', url: trimmed }
    }
  }

  // SCP-style SSH syntax: git@github.com:owner/repo.git
  const scpMatch = trimmed.match(/^(?:[^@\s]+@)?([^:/\s]+):([^\s]+)$/)
  if (scpMatch) {
    const host = scpMatch[1].toLowerCase()
    const cleanPath = scpMatch[2].replace(/^\/+/, '')
    if (host && cleanPath) {
      const suggestedHttpsUrl = `https://${host}/${cleanPath}`
      return {
        kind: 'ssh',
        url: trimmed,
        suggestedHttpsUrl,
        origin: `https://${host}`,
        host,
      }
    }
  }

  return { kind: 'invalid', url: trimmed }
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
