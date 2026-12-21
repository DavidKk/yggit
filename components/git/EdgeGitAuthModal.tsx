'use client'

import { useEffect, useRef, useState } from 'react'
import { IoKeyOutline, IoWarningOutline } from 'react-icons/io5'
import { LuShieldCheck } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { ApiKeyInput, Button, Modal, resolveApiKeySaveAction, TextInput } from '@/components/sk'
import {
  clearEdgeGitCredential,
  clearEdgeOAuthAppConfig,
  type EdgeGitAuthRequest,
  type EdgeGitAuthResponse,
  getStoredEdgeGitCredential,
  registerEdgeGitAuthHandler,
} from '@/lib/git/edge-auth'
import { isWebCryptoVaultSupported } from '@/lib/security/edge-vault'

interface PendingPrompt {
  request: EdgeGitAuthRequest
  resolve: (response: EdgeGitAuthResponse) => void
}

function authUsernameStorageKey(host: string): string {
  return `yggit.git.auth.username:${host}`
}

/** Shared Remote Git Authentication modal for Edge (Browser Vault) and LOCAL (OS Keychain / SSH fallback). */
export function EdgeGitAuthModal() {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const [pending, setPending] = useState<PendingPrompt | null>(null)
  const [overrideUrl, setOverrideUrl] = useState('')
  const [username, setUsername] = useState('')
  const [token, setToken] = useState('')
  const [hasSavedToken, setHasSavedToken] = useState(false)
  const [tokenUnlocked, setTokenUnlocked] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmingRevoke, setConfirmingRevoke] = useState(false)
  const [revokedInSession, setRevokedInSession] = useState(false)
  const [vaultSupported, setVaultSupported] = useState(false)
  const [sshUseHttpsForm, setSshUseHttpsForm] = useState(false)
  const [error, setError] = useState('')
  const edgeSavedTokenRef = useRef<string | undefined>(undefined)
  const pendingRef = useRef<PendingPrompt | null>(null)
  pendingRef.current = pending

  useEffect(() => {
    const supported = isWebCryptoVaultSupported()
    setVaultSupported(supported)
    const unregister = registerEdgeGitAuthHandler(
      (request) =>
        new Promise<EdgeGitAuthResponse>((resolve) => {
          const rememberedUser = typeof window !== 'undefined' ? localStorage.getItem(authUsernameStorageKey(request.host)) || '' : ''
          setOverrideUrl(request.suggestedHttpsUrl || '')
          setUsername(rememberedUser || request.defaultUsername)
          setToken('')
          setHasSavedToken(false)
          setTokenUnlocked(false)
          setRevokedInSession(false)
          edgeSavedTokenRef.current = undefined
          setSshUseHttpsForm(false)
          setError('')
          setPending({ request, resolve })
        })
    )

    return () => {
      unregister()
      if (pendingRef.current) {
        pendingRef.current.resolve({ cancelled: true })
        pendingRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!pending) return
    const req = pending.request
    const allowReuse = !req.isRetry && Boolean(req.canSwitchToOAuth)
    let cancelled = false
    const rememberedUser = typeof window !== 'undefined' ? localStorage.getItem(authUsernameStorageKey(req.host)) || '' : ''

    if (req.mode === 'local') {
      if (typeof fetch === 'function') {
        void fetch(`/api/git/credentials?baseUrl=${encodeURIComponent(req.origin)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((body: { ok?: boolean; hasSavedToken?: boolean; username?: string } | null) => {
            if (cancelled || !body?.ok) return
            if (!rememberedUser && body.username) setUsername(body.username)
            if (allowReuse && body.hasSavedToken) setHasSavedToken(true)
          })
          .catch(() => {})
      }
    } else if (req.origin) {
      void getStoredEdgeGitCredential(req.origin)
        .then((stored) => {
          if (cancelled || !stored) return
          if (!rememberedUser && stored.username) setUsername(stored.username)
          if (allowReuse && stored.password) {
            edgeSavedTokenRef.current = stored.password
            setHasSavedToken(true)
          }
        })
        .catch(() => {})
    }

    return () => {
      cancelled = true
    }
  }, [pending])

  const handleCancel = () => {
    if (!pending) return
    const current = pending
    setPending(null)
    current.resolve({ cancelled: true })
  }

  const handleSwitchToOAuth = () => {
    if (!pending) return
    const current = pending
    setPending(null)
    current.resolve({ cancelled: true, switchToOAuth: true })
  }

  const handleRetrySsh = () => {
    if (!pending) return
    const current = pending
    setPending(null)
    current.resolve({
      cancelled: false,
      sshRetryOnly: true,
      username: '',
      password: '',
      remember: false,
    })
  }

  const handleRevoke = async () => {
    if (!pending) return
    const currentReq = pending.request
    const currentlyAuthorized = Boolean(currentReq.authorized && !currentReq.isRetry && !revokedInSession)
    if (!currentlyAuthorized || clearing) return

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
        localStorage.removeItem(authUsernameStorageKey(currentReq.host))
        localStorage.removeItem(`yggit.mr.oauth.clientId:${currentReq.host}`)
      } catch {
        // Ignore storage failures
      }
      if (currentReq.onRevoke) {
        const ok = await currentReq.onRevoke()
        if (!ok) {
          setError(t('git.mr.revokeFailed') || 'Failed to revoke authorization')
          return
        }
      } else if (currentReq.mode === 'local') {
        if (typeof fetch === 'function') {
          const res = await fetch(`/api/git/credentials?baseUrl=${encodeURIComponent(currentReq.origin)}`, { method: 'DELETE' })
          if (!res.ok) {
            setError(t('git.mr.revokeFailed') || 'Failed to revoke authorization')
            return
          }
          await fetch(`/api/git/mr/oauth/config?origin=${encodeURIComponent(currentReq.origin)}&mode=local`, { method: 'DELETE' }).catch(() => undefined)
        }
      } else {
        await clearEdgeGitCredential(currentReq.origin)
        await clearEdgeOAuthAppConfig(currentReq.origin).catch(() => undefined)
      }
      setUsername('')
      setToken('')
      setHasSavedToken(false)
      setTokenUnlocked(false)
      setRevokedInSession(true)
      edgeSavedTokenRef.current = undefined
      notify.success(t('git.mr.revokeSuccess'))
    } finally {
      setClearing(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!pending) return

    const tokenAction = resolveApiKeySaveAction({ unlocked: tokenUnlocked, value: token })
    const reuseLocalSaved = tokenAction.kind === 'keep' && hasSavedToken && pending.request.mode === 'local'
    const resolvedPassword = tokenAction.kind === 'set' ? tokenAction.token : tokenAction.kind === 'keep' && hasSavedToken ? edgeSavedTokenRef.current || '' : ''
    if (!reuseLocalSaved && !resolvedPassword) {
      setError(t('git.operations.edgeAuthTokenRequired') || 'Personal Access Token is required')
      return
    }

    const cleanOverride = pending.request.suggestedHttpsUrl ? overrideUrl.trim() : undefined
    if (pending.request.suggestedHttpsUrl && cleanOverride && !/^https?:\/\//i.test(cleanOverride)) {
      setError(t('git.operations.edgeAuthUrlInvalid') || 'URL must start with https:// or http://')
      return
    }

    const resolvedUsername = username.trim() || pending.request.defaultUsername
    try {
      localStorage.setItem(authUsernameStorageKey(pending.request.host), resolvedUsername)
    } catch {
      // Ignore storage failures
    }

    const current = pending
    setPending(null)
    current.resolve({
      cancelled: false,
      username: resolvedUsername,
      password: resolvedPassword,
      remember: current.request.mode === 'local' ? true : vaultSupported,
      reuseSaved: reuseLocalSaved || (tokenAction.kind === 'keep' && hasSavedToken),
      overrideUrl: cleanOverride,
    })
  }

  const req = pending?.request
  const isLocal = req?.mode === 'local'
  const isAuthorized = Boolean(req?.authorized && !req?.isRetry && !revokedInSession)
  const isLocalSshLanding = Boolean(isLocal && req?.localSshFallback && !sshUseHttpsForm)

  const title = isLocalSshLanding
    ? t('git.operations.localAuthSshTitle') || 'SSH Authentication Failed'
    : req?.host
      ? t('git.operations.edgeAuthTitle', { host: req.host }) || `Remote Git Authentication · ${req.host}`
      : 'Remote Git Authentication'

  const description = req
    ? isLocalSshLanding
      ? (t('git.operations.localAuthSshDesc') || 'SSH auth failed for {remote}. Check ~/.ssh keys or switch to HTTPS + Token.').replace('{remote}', req.remoteUrl)
      : req.suggestedHttpsUrl
        ? (t('git.operations.edgeAuthSshHint') || 'Browser Edge cannot use SSH ({remote}). Enter an HTTPS URL and token to continue.').replace('{remote}', req.remoteUrl)
        : t('git.operations.edgeAuthHttpsDesc') || 'Sign in with an HTTPS token (PAT) or password.'
    : undefined

  return (
    <Modal
      open={Boolean(req)}
      title={title}
      description={description}
      busy={confirmingRevoke || clearing}
      onClose={handleCancel}
      userConfirmOnly
      footer={
        isLocalSshLanding ? (
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="plain" type="button" className="shrink-0 whitespace-nowrap" onClick={handleCancel}>
              {t('git.operations.edgeAuthCancel') || 'Cancel'}
            </Button>
            <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" onClick={handleRetrySsh}>
              {t('git.operations.localAuthSshRetry') || 'Retry SSH'}
            </Button>
            {req?.suggestedHttpsUrl ? (
              <Button variant="accent" type="button" className="shrink-0 whitespace-nowrap" onClick={() => setSshUseHttpsForm(true)}>
                {t('git.operations.localAuthSshSwitchHttps') || 'Use HTTPS + Token'}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {isLocalSshLanding ? (
        <div className="flex flex-col gap-3.5 py-1">
          {req?.reason ? <div className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono text-[11px] text-ink-soft break-words">{req.reason}</div> : null}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 py-1">
          {req?.isRetry ? (
            <div className="flex items-start gap-2 rounded-md border border-fail/30 bg-fail/10 px-3 py-2 text-xs text-fail">
              <IoWarningOutline className="mt-0.5 shrink-0 text-sm" />
              <span>{t('git.operations.edgeAuthRetryHint') || 'Credentials rejected. Check your token/password or repo permissions.'}</span>
            </div>
          ) : req?.reason ? (
            <div className="rounded-md border border-line bg-panel-2 px-3 py-2 text-xs text-ink-soft break-words">{req.reason}</div>
          ) : null}

          {req?.suggestedHttpsUrl ? (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-ink" htmlFor="edge-git-auth-url">
                {t('git.operations.edgeAuthUrlLabel') || 'HTTPS Remote URL'}
              </label>
              <TextInput
                id="edge-git-auth-url"
                value={overrideUrl}
                disabled={isAuthorized}
                onChange={(e) => {
                  setOverrideUrl(e.target.value)
                  if (error) setError('')
                }}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink" htmlFor="edge-git-auth-username">
              {t('git.operations.edgeAuthUsernameLabel') || 'Username (PAT account)'}
            </label>
            <TextInput id="edge-git-auth-username" value={username} disabled={isAuthorized} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="edge-git-auth-token">
              <IoKeyOutline className="text-muted" />
              <span>{t('git.operations.edgeAuthTokenLabel') || 'Personal Access Token (PAT)'}</span>
            </label>
            <ApiKeyInput
              id="edge-git-auth-token"
              autoFocus={!isAuthorized}
              configured={hasSavedToken}
              value={token}
              unlocked={tokenUnlocked}
              disabled={isAuthorized}
              placeholder={t('git.operations.edgeAuthTokenPlaceholder') || 'Paste PAT (e.g. ghp_..., github_pat_..., glpat-...)'}
              onChange={(nextValue) => {
                setToken(nextValue)
                if (error) setError('')
              }}
              onUnlockedChange={setTokenUnlocked}
            />
            {error ? <span className="text-xs text-fail">{error}</span> : null}
          </div>

          <div className="mt-1 flex items-center justify-between gap-2">
            {req?.canSwitchToOAuth ? (
              <Button
                variant="plain"
                size="sm"
                type="button"
                disabled={isAuthorized || clearing}
                className="shrink-0 whitespace-nowrap bg-panel-2 hover:enabled:bg-[color-mix(in_oklab,var(--accent)_10%,transparent)] hover:enabled:text-accent"
                onClick={handleSwitchToOAuth}
              >
                <LuShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('git.mr.tokenSwitchOAuthBtn') || 'OAuth Auth'}</span>
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              {isAuthorized ? (
                <Button variant="default" size="sm" type="button" className="shrink-0 whitespace-nowrap" disabled={clearing} onClick={() => void handleRevoke()}>
                  <span>{t('git.mr.revokeAction') || 'Revoke'}</span>
                </Button>
              ) : null}
              <Button variant="accent" size="sm" type="submit" className="shrink-0 whitespace-nowrap" disabled={isAuthorized}>
                <span>{t('git.operations.edgeAuthSubmit') || 'Continue'}</span>
              </Button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  )
}
