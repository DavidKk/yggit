'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuExternalLink, LuGithub, LuGitlab, LuShieldCheck } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Modal, PasswordInput, TextInput } from '@/components/sk'
import { buildPatCreationDeepLink, normalizePlatformOriginInput } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

export interface PersonalPatModalProps {
  open: boolean
  mode?: 'add' | 'edit'
  initialProvider?: PlatformProvider
  initialOrigin?: string
  lockTarget?: boolean
  onClose: () => void
  onSubmitPat: (params: { provider: PlatformProvider; origin: string; token: string }) => Promise<{ origin: string; username: string }>
}

export function PersonalPatModal({ open, mode = 'add', initialProvider = 'github', initialOrigin, lockTarget = false, onClose, onSubmitPat }: PersonalPatModalProps) {
  const t = useT()
  const notify = useNotification()
  const [provider, setProvider] = useState<PlatformProvider>(initialProvider)
  const [originInput, setOriginInput] = useState(initialOrigin || (initialProvider === 'gitlab' ? 'https://gitlab.com' : 'https://github.com'))
  const [originTouched, setOriginTouched] = useState(Boolean(initialOrigin))
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setProvider(initialProvider)
    setOriginInput(initialOrigin || (initialProvider === 'gitlab' ? 'https://gitlab.com' : 'https://github.com'))
    setOriginTouched(Boolean(initialOrigin))
    setToken('')
    setError('')
    setSaving(false)
  }, [open, initialProvider, initialOrigin])

  const handleSelectProvider = (next: PlatformProvider) => {
    if (lockTarget) return
    setProvider(next)
    if (!originTouched || originInput.trim() === 'https://github.com' || originInput.trim() === 'https://gitlab.com') {
      setOriginInput(next === 'gitlab' ? 'https://gitlab.com' : 'https://github.com')
    }
  }

  const handleOriginBlur = () => {
    const trimmed = originInput.trim()
    if (!trimmed) return
    try {
      const normalized = normalizePlatformOriginInput(trimmed, provider)
      if (normalized.origin !== trimmed) {
        setOriginInput(normalized.origin)
      }
      if (!lockTarget) {
        if (normalized.host === 'github.com') setProvider('github')
        else if (normalized.host === 'gitlab.com') setProvider('gitlab')
      }
    } catch {
      // Keep raw input until submit validation
    }
  }

  const createTokenHref = useMemo(() => buildPatCreationDeepLink(provider, originInput), [provider, originInput])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    let normalizedOrigin = ''
    try {
      normalizedOrigin = normalizePlatformOriginInput(originInput, provider).origin
      setOriginInput(normalizedOrigin)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid platform URL')
      return
    }
    if (!token.trim()) {
      setError('Personal Access Token is required')
      return
    }

    setSaving(true)
    try {
      const result = await onSubmitPat({
        provider,
        origin: normalizedOrigin,
        token: token.trim(),
      })
      notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', result.origin).replace('{username}', result.username))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify token')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      busy={saving}
      title={mode === 'edit' ? t('gitAgent.authPatModalEditTitle') || 'Update Personal Access Token' : t('gitAgent.authPatModalAddTitle') || 'Add Personal Access Token'}
      description={t('gitAgent.authPatModalDesc')}
      onClose={onClose}
    >
      <form data-testid="personal-pat-form" onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5 py-1 text-xs">
        <div className="flex flex-col gap-1.5">
          <label className="font-medium text-ink">{t('gitAgent.authPatFieldProvider')}</label>
          <div className="grid grid-cols-2 gap-2">
            {(['github', 'gitlab'] as const).map((item) => {
              const Icon = item === 'gitlab' ? LuGitlab : LuGithub
              const selected = provider === item
              return (
                <button
                  key={item}
                  type="button"
                  disabled={lockTarget || saving}
                  data-testid={`pat-provider-${item}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectProvider(item)}
                  className={cn(
                    'flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                    selected ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-panel text-ink hover:border-accent/40'
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span>{item === 'github' ? 'GitHub' : 'GitLab'}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="personal-pat-origin" className="font-medium text-ink">
            {t('gitAgent.authPatFieldOrigin')}
          </label>
          <TextInput
            id="personal-pat-origin"
            data-testid="pat-origin-input"
            disabled={lockTarget || saving}
            value={originInput}
            placeholder={t('gitAgent.authPatFieldOriginPlaceholder')}
            onChange={(e) => {
              setOriginTouched(true)
              setOriginInput(e.target.value)
            }}
            onBlur={handleOriginBlur}
          />
          {!lockTarget ? <p className="m-0 text-[11px] text-ink-soft leading-relaxed">{t('gitAgent.authPatFieldOriginHint')}</p> : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="personal-pat-token" className="font-medium text-ink">
              {t('gitAgent.authPatFieldToken')}
            </label>
            <a
              href={createTokenHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="pat-create-deep-link"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
            >
              <span>{t('gitAgent.authPatOpenCreateLink')}</span>
              <LuExternalLink className="size-3 shrink-0" aria-hidden />
            </a>
          </div>
          <PasswordInput
            id="personal-pat-token"
            data-testid="pat-token-input"
            disabled={saving}
            value={token}
            placeholder={t('gitAgent.authPatFieldTokenPlaceholder')}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>

        {error ? (
          <p data-testid="pat-form-error" className="m-0 rounded-md border border-fail/30 bg-fail/8 px-2.5 py-2 text-xs text-fail">
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex items-center justify-end gap-2">
          <Button type="button" variant="default" size="sm" disabled={saving} onClick={onClose}>
            {t('common.cancel') || 'Cancel'}
          </Button>
          <Button type="submit" variant="accent" size="sm" loading={saving} data-testid="pat-submit-btn">
            <LuShieldCheck className="size-3.5" aria-hidden />
            <span>{t('gitAgent.authPatVerifyAndSaveBtn')}</span>
          </Button>
        </div>
      </form>
    </Modal>
  )
}
