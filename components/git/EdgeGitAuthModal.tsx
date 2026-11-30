'use client'

import { useEffect, useRef, useState } from 'react'
import { IoKeyOutline, IoLockClosedOutline, IoWarningOutline } from 'react-icons/io5'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal, TextInput } from '@/components/sk'
import { type EdgeGitAuthRequest, type EdgeGitAuthResponse, registerEdgeGitAuthHandler } from '@/lib/git/edge-auth'
import { isWebCryptoVaultSupported } from '@/lib/security/edge-vault'

interface PendingPrompt {
  request: EdgeGitAuthRequest
  resolve: (response: EdgeGitAuthResponse) => void
}

/** Global Edge-mode Git HTTPS PAT modal bridged via `registerEdgeGitAuthHandler`. */
export function EdgeGitAuthModal() {
  const t = useT()
  const [pending, setPending] = useState<PendingPrompt | null>(null)
  const [overrideUrl, setOverrideUrl] = useState('')
  const [username, setUsername] = useState('')
  const [token, setToken] = useState('')
  const [remember, setRemember] = useState(true)
  const [vaultSupported, setVaultSupported] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef<PendingPrompt | null>(null)
  pendingRef.current = pending

  useEffect(() => {
    const supported = isWebCryptoVaultSupported()
    setVaultSupported(supported)
    const unregister = registerEdgeGitAuthHandler(
      (request) =>
        new Promise<EdgeGitAuthResponse>((resolve) => {
          setOverrideUrl(request.suggestedHttpsUrl || '')
          setUsername(request.defaultUsername)
          setToken('')
          setRemember(supported)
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

  const handleCancel = () => {
    if (!pending) return
    const current = pending
    setPending(null)
    current.resolve({ cancelled: true })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!pending) return

    const trimmedToken = token.trim()
    if (!trimmedToken) {
      setError(t('git.operations.edgeAuthTokenRequired') || 'Personal Access Token is required')
      return
    }

    const cleanOverride = pending.request.suggestedHttpsUrl ? overrideUrl.trim() : undefined
    if (pending.request.suggestedHttpsUrl && cleanOverride && !/^https?:\/\//i.test(cleanOverride)) {
      setError(t('git.operations.edgeAuthUrlInvalid') || 'URL must start with https:// or http://')
      return
    }

    const current = pending
    setPending(null)
    current.resolve({
      cancelled: false,
      username: username.trim() || current.request.defaultUsername,
      password: trimmedToken,
      remember,
      overrideUrl: cleanOverride,
    })
  }

  const req = pending?.request
  const description = req
    ? req.suggestedHttpsUrl
      ? (
          t('git.operations.edgeAuthSshHint') || 'Browser Edge mode cannot execute SSH transport directly ({remote}). Confirm the HTTPS URL and Personal Access Token to continue.'
        ).replace('{remote}', req.remoteUrl)
      : (t('git.operations.edgeAuthHttpsDesc') || 'Authenticate {operation} to {host} using HTTPS Personal Access Token (PAT).')
          .replace('{operation}', req.operation)
          .replace('{host}', req.host)
    : undefined

  return (
    <Modal open={Boolean(req)} title={t('git.operations.edgeAuthTitle') || 'Remote Git Authentication'} description={description} onClose={handleCancel} userConfirmOnly>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 py-1">
        {req?.isRetry ? (
          <div className="flex items-start gap-2 rounded-md border border-fail/30 bg-fail/10 px-3 py-2 text-xs text-fail">
            <IoWarningOutline className="mt-0.5 shrink-0 text-sm" />
            <span>
              {(t('git.operations.edgeAuthRetryHint') || 'Authentication was rejected by {host}. Please check your Personal Access Token permissions.').replace('{host}', req.host)}
            </span>
          </div>
        ) : null}

        {req?.suggestedHttpsUrl ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink" htmlFor="edge-git-auth-url">
              {t('git.operations.edgeAuthUrlLabel') || 'HTTPS Remote URL'}
            </label>
            <TextInput
              id="edge-git-auth-url"
              value={overrideUrl}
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
          <TextInput id="edge-git-auth-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="edge-git-auth-token">
            <IoKeyOutline className="text-muted" />
            <span>{t('git.operations.edgeAuthTokenLabel') || 'Personal Access Token (PAT)'}</span>
          </label>
          <TextInput
            id="edge-git-auth-token"
            type="password"
            autoFocus
            value={token}
            placeholder={t('git.operations.edgeAuthTokenPlaceholder') || 'Paste PAT (e.g. ghp_..., github_pat_..., glpat-...)'}
            autoComplete="current-password"
            onChange={(e) => {
              setToken(e.target.value)
              if (error) setError('')
            }}
          />
          {error ? <span className="text-xs text-fail">{error}</span> : null}
        </div>

        {vaultSupported ? (
          <label className="flex cursor-pointer items-center gap-2 select-none text-xs text-muted">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="rounded border-line text-accent focus:ring-accent" />
            <IoLockClosedOutline className="shrink-0" />
            <span>{t('git.operations.edgeAuthRemember') || 'Remember encrypted token in this browser'}</span>
          </label>
        ) : null}

        <div className="mt-2 flex justify-end gap-2">
          <Button variant="plain" type="button" onClick={handleCancel}>
            {t('git.operations.edgeAuthCancel') || 'Cancel'}
          </Button>
          <Button variant="accent" type="submit">
            {t('git.operations.edgeAuthSubmit') || 'Continue'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
