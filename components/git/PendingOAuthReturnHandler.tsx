'use client'

import { useEffect, useRef } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { finalizeOAuthCallbackPayload, type OAuthCallbackMessagePayload, YGGIT_PENDING_OAUTH_RETURN_KEY } from '@/lib/git/client-pkce-oauth'

/**
 * Headless listener that completes same-window OAuth redirects on mobile browsers and in-app WebViews
 * (Feishu, WeChat, DingTalk, iOS Safari, Android Chrome) after `/api/git/mr/oauth/callback` redirects back to `returnTo`.
 */
export function PendingOAuthReturnHandler() {
  const t = useT()
  const notify = useNotification()
  const handledRef = useRef(false)

  useEffect(() => {
    if (handledRef.current || typeof window === 'undefined') return
    let raw: string | null = null
    try {
      raw = window.sessionStorage.getItem(YGGIT_PENDING_OAUTH_RETURN_KEY)
      if (raw) {
        window.sessionStorage.removeItem(YGGIT_PENDING_OAUTH_RETURN_KEY)
      }
    } catch {
      raw = null
    }
    if (!raw) return
    handledRef.current = true

    try {
      const payload = JSON.parse(raw) as OAuthCallbackMessagePayload
      const provider = payload.provider === 'github' ? 'github' : 'gitlab'
      const origin = payload.origin || ''
      const host = payload.host || (origin ? new URL(origin).host : '')
      if (!origin) return

      void finalizeOAuthCallbackPayload({ provider, origin, host }, payload)
        .then((info) => {
          notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', info.origin).replace('{username}', info.username))
        })
        .catch((err) => {
          notify.error(err instanceof Error ? err.message : 'OAuth authorization failed')
        })
    } catch {
      // Ignore malformed sessionStorage payload
    }
  }, [notify, t])

  return null
}
