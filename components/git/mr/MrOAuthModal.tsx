'use client'

import { useEffect, useState } from 'react'
import { LuCopy, LuExternalLink, LuKeyRound, LuShieldCheck } from 'react-icons/lu'

import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Modal, PasswordInput, TextInput } from '@/components/sk'
import { copyToClipboard } from '@/lib/clipboard'
import { getDriverMode } from '@/lib/git/driver'
import { defaultGitAuthUsername, getEdgeOAuthAppConfig, saveEdgeGitCredential, saveEdgeOAuthAppConfig } from '@/lib/git/edge-auth'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import type { PlatformRepoTarget } from '@/lib/git/platform-mr-types'

interface Props {
  open: boolean
  target: PlatformRepoTarget | null
  onClose: () => void
  onSuccess: () => Promise<void> | void
  onSwitchToToken: () => void
}

function clientIdStorageKey(host: string): string {
  return `yggit.mr.oauth.clientId:${host}`
}

/**
 * OAuth 2.0 + PKCE popup authorization modal for GitHub / GitLab platforms.
 * Zero secrets are persisted in browser storage; Local saves token to host credentials
 * while Edge keeps the received token solely inside WebCrypto Vault.
 */
export function MrOAuthModal({ open, target, onClose, onSuccess, onSwitchToToken }: Props) {
  const t = useT()
  const notify = useNotification()
  const mode = getDriverMode()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [hasSavedSecret, setHasSavedSecret] = useState(false)
  const [clearSavedSecret, setClearSavedSecret] = useState(false)
  const [callbackUrl, setCallbackUrl] = useState('')
  const [waitingPopup, setWaitingPopup] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !target) return
    setError('')
    setClientSecret('')
    setHasSavedSecret(false)
    setClearSavedSecret(false)
    setWaitingPopup(false)
    const fallbackCallback = typeof window !== 'undefined' ? `${window.location.origin}/api/git/mr/oauth/callback` : ''
    setCallbackUrl(fallbackCallback)
    const rememberedId = typeof window !== 'undefined' ? localStorage.getItem(clientIdStorageKey(target.host)) || '' : ''
    if (rememberedId) setClientId(rememberedId)

    let cancelled = false
    if (mode === 'edge') {
      void getEdgeOAuthAppConfig(target.origin)
        .then((vaultApp) => {
          if (cancelled || !vaultApp) return
          if (!rememberedId && vaultApp.clientId) setClientId(vaultApp.clientId)
          if (vaultApp.clientSecret) {
            setClientSecret(vaultApp.clientSecret)
            setHasSavedSecret(true)
          }
        })
        .catch(() => {})
    }

    void fetch(`/api/git/mr/oauth/config?provider=${encodeURIComponent(target.provider)}&origin=${encodeURIComponent(target.origin)}&mode=${mode}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { ok?: boolean; defaultClientId?: string; hasSavedClientSecret?: boolean; callbackUrl?: string } | null) => {
        if (cancelled || !body?.ok) return
        if (body.callbackUrl) setCallbackUrl(body.callbackUrl)
        if (!rememberedId && body.defaultClientId) setClientId(body.defaultClientId)
        if (mode === 'local' && body.hasSavedClientSecret) setHasSavedSecret(true)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [open, target, mode])

  useEffect(() => {
    if (!open || !target || typeof window === 'undefined') return
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const data = event.data as {
        type?: string
        ok?: boolean
        mode?: 'local' | 'edge'
        host?: string
        origin?: string
        accessToken?: string
        error?: string
      } | null
      if (!data || data.type !== 'yggit:mr_oauth_done') return
      setWaitingPopup(false)
      if (!data.ok) {
        setError(data.error || 'OAuth authorization failed')
        return
      }
      void (async () => {
        if (data.mode === 'edge' && data.accessToken && data.origin) {
          await saveEdgeGitCredential(
            data.origin,
            {
              username: defaultGitAuthUsername(data.host || target.host),
              password: data.accessToken,
            },
            true
          )
        }
        clearPlatformApiCache(`${target.origin}::`)
        notify.success(t('git.mr.oauthSuccess'))
        onClose()
        await onSuccess()
      })()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [open, target, notify, t, onClose, onSuccess])

  if (!target) return null

  const handleStartOAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanId = clientId.trim()
    const cleanSecret = clientSecret.trim()
    if (!cleanId) {
      setError(t('git.mr.oauthClientIdRequired'))
      return
    }
    setError('')
    try {
      localStorage.setItem(clientIdStorageKey(target.host), cleanId)
    } catch {
      // Ignore storage failures
    }
    if (mode === 'edge') {
      await saveEdgeOAuthAppConfig(target.origin, {
        clientId: cleanId,
        clientSecret: cleanSecret || undefined,
      })
    }

    const res = await fetch('/api/git/mr/oauth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: target.provider,
        origin: target.origin,
        host: target.host,
        mode,
        clientId: cleanId,
        clientSecret: cleanSecret || undefined,
        clearSavedSecret,
      }),
    })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; authorizeUrl?: string; error?: { message?: string } } | null
    if (!res.ok || !body?.ok || !body.authorizeUrl) {
      setError(body?.error?.message || 'Failed to initiate OAuth flow')
      return
    }

    setWaitingPopup(true)
    const popup = window.open(body.authorizeUrl, 'yggit-mr-oauth', 'width=620,height=720,noopener=no,noreferrer=no')
    if (!popup) {
      window.open(body.authorizeUrl, '_blank', 'noopener,noreferrer')
    }
  }

  return (
    <Modal open={open} title={t('git.mr.oauthModalTitle', { host: target.host })} description={t('git.mr.oauthModalDesc', { host: target.host })} onClose={onClose} userConfirmOnly>
      <form onSubmit={handleStartOAuth} className="flex flex-col gap-3.5 py-1 text-xs">
        {callbackUrl ? (
          <div className="flex flex-col gap-1">
            <span className="font-medium text-ink">{t('git.mr.oauthCallbackLabel')}</span>
            <div className="flex items-center gap-1.5 rounded border border-line bg-panel-2 px-2.5 py-1.5">
              <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-soft">{callbackUrl}</code>
              <Button
                variant="plain"
                size="mini"
                type="button"
                aria-label={t('git.mr.copyUrl')}
                onClick={() => void copyToClipboard(callbackUrl).then(() => notify.success(t('git.mr.oauthCallbackCopied')))}
              >
                <LuCopy className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <label className="font-medium text-ink" htmlFor="mr-oauth-client-id">
            {t('git.mr.oauthClientIdLabel')}
          </label>
          <TextInput
            id="mr-oauth-client-id"
            value={clientId}
            placeholder={t('git.mr.oauthClientIdPlaceholder')}
            onChange={(e) => {
              setClientId(e.target.value)
              if (error) setError('')
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <label className="font-medium text-ink" htmlFor="mr-oauth-client-secret">
              {t('git.mr.oauthClientSecretLabel')}
            </label>
            {mode === 'local' && hasSavedSecret && !clearSavedSecret && !clientSecret ? (
              <button
                type="button"
                className="cursor-pointer text-[11px] text-ink-soft hover:text-fail"
                onClick={() => {
                  setClearSavedSecret(true)
                  setHasSavedSecret(false)
                }}
              >
                {t('git.mr.oauthClearSavedSecret')}
              </button>
            ) : null}
          </div>
          <PasswordInput
            id="mr-oauth-client-secret"
            value={clientSecret}
            placeholder={
              mode === 'local' && hasSavedSecret && !clearSavedSecret && !clientSecret ? t('git.mr.oauthClientSecretSavedPlaceholder') : t('git.mr.oauthClientSecretPlaceholder')
            }
            onChange={(e) => {
              setClientSecret(e.target.value)
              if (e.target.value.trim()) setClearSavedSecret(false)
            }}
          />
        </div>

        {waitingPopup ? (
          <div className="inline-flex items-center gap-1.5 rounded border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-accent">
            <LuShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('git.mr.oauthWaitingPopup')}</span>
          </div>
        ) : null}

        {error ? <p className="m-0 text-xs text-fail">{localizePlatformError(error, t, 'git.mr.errStartOAuthFailed')}</p> : null}

        <div className="mt-1 flex items-center justify-between gap-2">
          <Button
            variant="plain"
            size="sm"
            type="button"
            onClick={() => {
              onClose()
              onSwitchToToken()
            }}
          >
            <LuKeyRound className="size-3.5" aria-hidden="true" />
            <span>{t('git.mr.oauthSwitchTokenBtn')}</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="plain" size="sm" type="button" onClick={onClose}>
              {t('git.operations.edgeAuthCancel')}
            </Button>
            <Button variant="accent" size="sm" type="submit">
              <LuExternalLink className="size-3.5" aria-hidden="true" />
              <span>{t('git.mr.oauthSubmitBtn')}</span>
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
