'use client'

import { readApiErrorMessage } from '@/lib/api-error'
import { getDriverMode } from '@/lib/git/driver'
import { saveEdgePlatformOAuthCredential } from '@/lib/git/edge-platform-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { dispatchPlatformAuthUpdated } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { clearRemoteCapabilityCache } from '@/lib/git/remote-readonly-client'
import { fetchTeamProxy } from '@/lib/team/client-fetch'

export const YGGIT_OAUTH_BROADCAST_CHANNEL = 'yggit:mr_oauth_channel'
export const YGGIT_OAUTH_STORAGE_PULSE_KEY = 'yggit:mr_oauth_result'
export const YGGIT_PENDING_OAUTH_RETURN_KEY = 'yggit:pending_oauth_return'

/**
 * Returns true on mobile viewports (`< 768px`) or in-app mobile WebViews (Feishu, WeChat, DingTalk, iOS/Android)
 * where `window.open('_blank')` + `window.close()` cannot reliably return to the original tab,
 * so same-window OAuth redirect with `returnTo` should be used instead.
 */
export function isMobileSameWindowOAuthPreferred(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(max-width: 767px)').matches) return true
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : ''
  return /Mobile|Android|iPhone|iPad|iPod|MicroMessenger|Lark|Feishu|DingTalk/i.test(ua)
}

export interface OAuthCallbackMessagePayload {
  type?: string
  state?: string
  ok?: boolean
  mode?: 'local' | 'edge'
  provider?: PlatformProvider
  host?: string
  origin?: string
  username?: string
  accessToken?: string
  teamDelegated?: boolean
  code?: string
  redirectUri?: string
  codeVerifier?: string
  error?: string
}

export interface DirectTabOAuthTarget {
  provider: PlatformProvider
  origin: string
  host: string
  displayName: string
  clientId: string
  source?: 'builtin' | 'team'
  oauthFlow?: 'auto' | 'device' | 'pkce'
}

/**
 * Returns true when OAuth should open directly in a single new browser tab (Authorization Code + PKCE)
 * without opening an in-page Device Code modal.
 */
export function shouldUseDirectTabOAuth(target: { provider: PlatformProvider; clientId?: string; source?: 'builtin' | 'team'; oauthFlow?: 'auto' | 'device' | 'pkce' }): boolean {
  if (!target.clientId) return false
  if (target.oauthFlow === 'device') return false
  if (target.oauthFlow === 'pkce') return true
  if (target.source === 'team') return true
  return target.provider === 'gitlab'
}

/**
 * Subscribe to OAuth callback completion across `BroadcastChannel`, `localStorage` storage pulse,
 * and `window.opener.postMessage` (resilient even when GitLab/GitHub `Cross-Origin-Opener-Policy` severs `window.opener`).
 */
export function subscribeOAuthCallbackMessage(onPayload: (payload: OAuthCallbackMessagePayload) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  let handledKey = ''

  const deliverOnce = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return
    const data = raw as OAuthCallbackMessagePayload
    if (data.type !== 'yggit:mr_oauth_done') return
    const dedupeKey = data.state || `${data.origin || ''}:${data.code || data.accessToken || data.error || ''}`
    if (dedupeKey && handledKey === dedupeKey) return
    handledKey = dedupeKey
    onPayload(data)
  }

  const onWindowMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return
    deliverOnce(event.data)
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== YGGIT_OAUTH_STORAGE_PULSE_KEY || !event.newValue) return
    try {
      deliverOnce(JSON.parse(event.newValue))
    } catch {
      // Ignore malformed storage pulse
    }
  }

  let bc: BroadcastChannel | null = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(YGGIT_OAUTH_BROADCAST_CHANNEL)
      bc.onmessage = (event) => deliverOnce(event.data)
    } catch {
      bc = null
    }
  }

  window.addEventListener('message', onWindowMessage)
  window.addEventListener('storage', onStorage)

  return () => {
    window.removeEventListener('message', onWindowMessage)
    window.removeEventListener('storage', onStorage)
    if (bc) {
      try {
        bc.close()
      } catch {
        // Ignore close error
      }
    }
  }
}

/**
 * Finalize a callback payload (including Team Server confidential secret exchange when `teamDelegated` is true)
 * and persist/roam the resulting OAuth token.
 */
export async function finalizeOAuthCallbackPayload(
  target: { provider: PlatformProvider; origin: string; host: string },
  data: OAuthCallbackMessagePayload
): Promise<{ origin: string; username: string }> {
  if (!data.ok) {
    throw new Error(data.error || 'OAuth authorization failed')
  }
  let username = data.username || target.host
  let accessToken = data.accessToken

  if (data.teamDelegated && data.code && data.redirectUri) {
    const exRes = await fetchTeamProxy('/api/team/proxy/team/oauth/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: target.origin,
        code: data.code,
        redirectUri: data.redirectUri,
        codeVerifier: data.codeVerifier,
      }),
    })
    const exBody = (await exRes.json().catch(() => null)) as {
      ok?: boolean
      error?: string
      data?: { username?: string; accessToken?: string }
    } | null
    if (!exRes.ok || !exBody?.ok || !exBody.data?.accessToken) {
      throw new Error(exBody?.error || `Team OAuth token exchange failed (${exRes.status})`)
    }
    username = exBody.data.username || username
    accessToken = exBody.data.accessToken
  }

  if (data.mode === 'edge' && accessToken) {
    await saveEdgePlatformOAuthCredential({
      provider: target.provider,
      origin: target.origin,
      username,
      accessToken,
    })
  } else {
    if (data.teamDelegated) {
      await fetch('/api/git/auth/credentials', { cache: 'no-store' }).catch(() => undefined)
    }
    clearRemoteCapabilityCache()
    clearPlatformApiCache(`${target.origin}::`)
    clearMrClientCache()
    dispatchPlatformAuthUpdated(target.origin)
  }

  return { origin: target.origin, username }
}

/**
 * Open a single new browser tab (`_blank`, no popup window chrome, no extra modal) for GitLab/GitHub OAuth,
 * automatically closing that tab once login/authorization completes.
 */
export async function launchDirectTabOAuth(
  target: DirectTabOAuthTarget,
  options?: { preOpenedTab?: Window | null; timeoutMs?: number }
): Promise<{ origin: string; username: string }> {
  const useSameWindow = isMobileSameWindowOAuthPreferred()
  const authTab = useSameWindow ? null : options?.preOpenedTab !== undefined ? options.preOpenedTab : typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null
  if (useSameWindow && options?.preOpenedTab) {
    try {
      options.preOpenedTab.close()
    } catch {
      // Ignore
    }
  }
  const mode = getDriverMode()
  const isTeamSource = target.source === 'team'
  const returnTo = useSameWindow && typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : undefined

  let expectedState = ''
  try {
    const pkceRes = await fetch('/api/git/mr/oauth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: target.provider,
        origin: target.origin,
        host: target.host,
        mode,
        clientId: target.clientId,
        writeAccess: true,
        teamDelegated: isTeamSource,
        ...(returnTo ? { returnTo } : {}),
      }),
    })
    const pkceBody = (await pkceRes.json().catch(() => null)) as {
      ok?: boolean
      authorizeUrl?: string
      state?: string
      data?: { authorizeUrl?: string; state?: string }
      error?: string
    } | null
    const authorizeUrl = pkceBody?.authorizeUrl || pkceBody?.data?.authorizeUrl
    expectedState = pkceBody?.state || pkceBody?.data?.state || ''
    if (!pkceRes.ok || !pkceBody?.ok || !authorizeUrl) {
      throw new Error(readApiErrorMessage(pkceBody, 'Failed to launch OAuth authorization tab'))
    }
    if (useSameWindow && typeof window !== 'undefined') {
      window.location.assign(authorizeUrl)
      // Keep button in loading state while browser navigates away
      return await new Promise<{ origin: string; username: string }>(() => {})
    }
    if (authTab && !authTab.closed) {
      authTab.location.replace(authorizeUrl)
    } else if (typeof window !== 'undefined') {
      window.open(authorizeUrl, '_blank')
    }
  } catch (err) {
    try {
      authTab?.close()
    } catch {
      // Ignore close error
    }
    throw err
  }

  return new Promise<{ origin: string; username: string }>((resolve, reject) => {
    const timeoutId = window.setTimeout(
      () => {
        unsubscribe()
        window.clearInterval(closedPollId)
        reject(new Error('OAuth authorization timed out'))
      },
      options?.timeoutMs ?? 5 * 60 * 1000
    )

    let settled = false
    const cleanup = () => {
      window.clearTimeout(timeoutId)
      window.clearInterval(closedPollId)
      unsubscribe()
    }

    const unsubscribe = subscribeOAuthCallbackMessage((data) => {
      if (expectedState && data.state && data.state !== expectedState) return
      if (settled) return
      settled = true
      cleanup()
      try {
        authTab?.close()
      } catch {
        // Ignore cross-origin close error; callback HTML also calls window.close()
      }
      void finalizeOAuthCallbackPayload(target, data).then(resolve, reject)
    })

    // Detect if the user manually closed the OAuth tab before completing authorization
    const closedPollId = window.setInterval(() => {
      if (!authTab) return
      let isClosed = false
      try {
        isClosed = authTab.closed
      } catch {
        isClosed = false
      }
      if (isClosed) {
        // Grace delay so BroadcastChannel / storage pulse arriving on tab close settles first
        window.clearInterval(closedPollId)
        window.setTimeout(() => {
          if (!settled) {
            settled = true
            cleanup()
            reject(new Error('OAUTH_TAB_CLOSED'))
          }
        }, 600)
      }
    }, 800)
  })
}
