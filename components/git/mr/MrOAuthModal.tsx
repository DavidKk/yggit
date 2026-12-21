'use client'

import { useEffect, useRef, useState } from 'react'
import { LuCopy, LuKeyRound, LuShieldCheck } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { ApiKeyInput, Button, Checkbox, Modal, resolveApiKeySaveAction, TextInput } from '@/components/sk'
import { copyToClipboard } from '@/lib/clipboard'
import { getDriverMode } from '@/lib/git/driver'
import { clearEdgeGitCredential, clearEdgeOAuthAppConfig, defaultGitAuthUsername, getEdgeOAuthAppConfig, saveEdgeGitCredential, saveEdgeOAuthAppConfig } from '@/lib/git/edge-auth'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import type { PlatformRepoTarget } from '@/lib/git/platform-mr-types'

interface Props {
  open: boolean
  target: PlatformRepoTarget | null
  authorized?: boolean
  onClose: () => void
  onSuccess: () => Promise<void> | void
  onSwitchToToken: () => void
  onRevoke?: () => Promise<boolean>
}

function clientIdStorageKey(host: string): string {
  return `yggit.mr.oauth.clientId:${host}`
}

/**
 * OAuth 2.0 + PKCE popup authorization modal for GitHub / GitLab platforms.
 * Zero secrets are persisted in browser storage; Local saves token to host credentials
 * while Edge keeps the received token solely inside WebCrypto Vault.
 */
export function MrOAuthModal({ open, target, authorized = false, onClose, onSuccess, onSwitchToToken, onRevoke }: Props) {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const [confirmingRevoke, setConfirmingRevoke] = useState(false)
  const mode = getDriverMode()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [hasSavedSecret, setHasSavedSecret] = useState(false)
  const [secretUnlocked, setSecretUnlocked] = useState(false)
  const edgeSavedSecretRef = useRef<string | undefined>(undefined)
  const [callbackUrl, setCallbackUrl] = useState('')
  const [waitingPopup, setWaitingPopup] = useState(false)
  const [writeAccess, setWriteAccess] = useState(true)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !target) return
    setError('')
    setClientSecret('')
    setHasSavedSecret(false)
    setSecretUnlocked(false)
    edgeSavedSecretRef.current = undefined
    setWaitingPopup(false)
    const activeMode = getDriverMode()
    const fallbackCallback = typeof window !== 'undefined' ? `${window.location.origin}/api/git/mr/oauth/callback` : ''
    setCallbackUrl(fallbackCallback)
    const rememberedId = typeof window !== 'undefined' ? localStorage.getItem(clientIdStorageKey(target.host)) || '' : ''
    if (rememberedId) setClientId(rememberedId)

    let cancelled = false
    if (activeMode === 'edge') {
      void getEdgeOAuthAppConfig(target.origin)
        .then((vaultApp) => {
          if (cancelled || !vaultApp) return
          if (!rememberedId && vaultApp.clientId) setClientId(vaultApp.clientId)
          if (vaultApp.clientSecret) {
            edgeSavedSecretRef.current = vaultApp.clientSecret
            setHasSavedSecret(true)
          }
        })
        .catch(() => {})
    }

    void fetch(`/api/git/mr/oauth/config?provider=${encodeURIComponent(target.provider)}&origin=${encodeURIComponent(target.origin)}&mode=${activeMode}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { ok?: boolean; defaultClientId?: string; hasSavedClientSecret?: boolean; callbackUrl?: string } | null) => {
        if (cancelled || !body?.ok) return
        if (body.callbackUrl) setCallbackUrl(body.callbackUrl)
        if (!rememberedId && body.defaultClientId) setClientId(body.defaultClientId)
        if (activeMode === 'local' && body.hasSavedClientSecret) setHasSavedSecret(true)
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
    if (!cleanId) {
      setError(t('git.mr.oauthClientIdRequired'))
      return
    }
    const secretAction = resolveApiKeySaveAction({ unlocked: secretUnlocked, value: clientSecret })
    const clearSecret = secretAction.kind === 'clear' && hasSavedSecret
    setError('')
    try {
      localStorage.setItem(clientIdStorageKey(target.host), cleanId)
    } catch {
      // Ignore storage failures
    }
    const activeMode = getDriverMode()
    if (activeMode === 'edge') {
      const nextEdgeSecret = secretAction.kind === 'set' ? secretAction.token : secretAction.kind === 'clear' ? undefined : edgeSavedSecretRef.current
      edgeSavedSecretRef.current = nextEdgeSecret
      await saveEdgeOAuthAppConfig(target.origin, {
        clientId: cleanId,
        clientSecret: nextEdgeSecret,
      })
    }

    const res = await fetch('/api/git/mr/oauth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: target.provider,
        origin: target.origin,
        host: target.host,
        mode: activeMode,
        clientId: cleanId,
        clientSecret: secretAction.kind === 'set' ? secretAction.token : undefined,
        clearSavedSecret: clearSecret,
        writeAccess: target.provider === 'gitlab' ? writeAccess : true,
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

  const handleRevoke = async () => {
    if (!authorized || clearing) return
    setConfirmingRevoke(true)
    const confirmed = await (
      confirm
        ? confirm({
            title: t('git.mr.revokeConfirmTitle'),
            description: t('git.mr.revokeConfirmDesc'),
            confirmLabel: t('git.mr.revokeConfirmBtn'),
            confirmVariant: 'fail',
          })
        : Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(t('git.mr.revokeConfirmDesc')) : true)
    ).finally(() => setConfirmingRevoke(false))
    if (!confirmed) return

    setClearing(true)
    setError('')
    try {
      try {
        localStorage.removeItem(clientIdStorageKey(target.host))
        localStorage.removeItem(`yggit.git.auth.username:${target.host}`)
      } catch {
        // Ignore storage failures
      }
      const activeMode = getDriverMode()
      if (onRevoke) {
        const ok = await onRevoke()
        if (!ok) {
          setError(t('git.mr.revokeFailed'))
          return
        }
      } else if (activeMode === 'edge') {
        await clearEdgeGitCredential(target.origin)
        await clearEdgeOAuthAppConfig(target.origin)
      } else {
        const credSearch = new URLSearchParams({ host: target.provider, baseUrl: target.origin })
        const credRes = await fetch(`/api/git/credentials?${credSearch.toString()}`, { method: 'DELETE' })
        if (!credRes.ok) {
          setError(t('git.mr.revokeFailed'))
          return
        }
        await fetch(`/api/git/mr/oauth/config?provider=${encodeURIComponent(target.provider)}&origin=${encodeURIComponent(target.origin)}&mode=${activeMode}`, {
          method: 'DELETE',
        }).catch(() => undefined)
      }
      setClientId('')
      setClientSecret('')
      setHasSavedSecret(false)
      setSecretUnlocked(false)
      edgeSavedSecretRef.current = undefined
      setWaitingPopup(false)
      notify.success(t('git.mr.revokeSuccess'))
    } catch {
      setError(t('git.mr.revokeFailed'))
    } finally {
      setClearing(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('git.mr.oauthModalTitle', { host: target.host })}
      description={t('git.mr.oauthModalDesc')}
      busy={confirmingRevoke || clearing}
      onClose={onClose}
      userConfirmOnly
    >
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
            disabled={authorized}
            placeholder={t('git.mr.oauthClientIdPlaceholder')}
            onChange={(e) => {
              setClientId(e.target.value)
              if (error) setError('')
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="font-medium text-ink" htmlFor="mr-oauth-client-secret">
            {t('git.mr.oauthClientSecretLabel')}
          </label>
          <ApiKeyInput
            id="mr-oauth-client-secret"
            configured={hasSavedSecret}
            value={clientSecret}
            unlocked={secretUnlocked}
            disabled={authorized}
            onChange={setClientSecret}
            onUnlockedChange={setSecretUnlocked}
            placeholder={t('git.mr.oauthClientSecretPlaceholder')}
          />
        </div>

        {target.provider === 'gitlab' ? <Checkbox checked={writeAccess} onCheckedChange={setWriteAccess} disabled={authorized} label={t('git.mr.oauthWriteScopeLabel')} /> : null}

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
            disabled={authorized || clearing}
            className="shrink-0 whitespace-nowrap bg-panel-2 hover:enabled:bg-[color-mix(in_oklab,var(--accent)_10%,transparent)] hover:enabled:text-accent"
            onClick={() => {
              onClose()
              onSwitchToToken()
            }}
          >
            <LuKeyRound className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('git.mr.oauthSwitchTokenBtn')}</span>
          </Button>
          <div className="flex items-center gap-2">
            {authorized ? (
              <Button variant="default" size="sm" type="button" className="shrink-0 whitespace-nowrap" disabled={clearing} onClick={() => void handleRevoke()}>
                <span>{t('git.mr.revokeAction')}</span>
              </Button>
            ) : null}
            <Button variant="accent" size="sm" type="submit" className="shrink-0 whitespace-nowrap" disabled={authorized || waitingPopup}>
              <span>{t('git.mr.oauthSubmitBtn')}</span>
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
