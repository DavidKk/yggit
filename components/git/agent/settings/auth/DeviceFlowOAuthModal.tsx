'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { LuCheck, LuCopy, LuExternalLink, LuGithub, LuGitlab, LuKeyRound, LuRefreshCw } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Modal, Spinner } from '@/components/sk'
import { readApiErrorMessage } from '@/lib/api-error'
import { copyToClipboard } from '@/lib/clipboard'
import { getDriverMode } from '@/lib/git/driver'
import { saveEdgePlatformOAuthCredential } from '@/lib/git/edge-platform-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { dispatchPlatformAuthUpdated } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'

export interface DeviceFlowTarget {
  provider: PlatformProvider
  origin: string
  host: string
  displayName: string
  clientId?: string
}

interface Props {
  open: boolean
  target: DeviceFlowTarget | null
  onClose: () => void
  onSuccess?: (info: { origin: string; username: string }) => void
  onSwitchToPat?: (target: DeviceFlowTarget) => void
}

export function DeviceFlowOAuthModal({ open, target, onClose, onSuccess, onSwitchToPat }: Props) {
  const t = useT()
  const notify = useNotification()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'pkce_popup' | 'expired' | 'denied' | 'error'>('loading')
  const [sessionId, setSessionId] = useState('')
  const [userCode, setUserCode] = useState('')
  const [verificationUrl, setVerificationUrl] = useState('')
  const [pollIntervalSec, setPollIntervalSec] = useState(5)
  const [copied, setCopied] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPollTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const startFlow = useCallback(async () => {
    if (!target) return
    clearPollTimer()
    setPhase('loading')
    setErrorMessage('')
    setUserCode('')
    setSessionId('')
    setCopied(false)
    const mode = getDriverMode()

    try {
      const res = await fetch('/api/git/mr/oauth/device/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: target.provider,
          origin: target.origin,
          mode,
          clientId: target.clientId,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        error?: string
        kind?: 'device' | 'fallback_pkce'
        clientId?: string
        sessionId?: string
        userCode?: string
        verificationUri?: string
        verificationUriComplete?: string
        interval?: number
      } | null

      if (!res.ok || !body?.ok) {
        throw new Error(readApiErrorMessage(body, `Failed to initiate OAuth (${res.status})`))
      }

      if (body.kind === 'fallback_pkce' && body.clientId) {
        const pkceRes = await fetch('/api/git/mr/oauth/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: target.provider,
            origin: target.origin,
            host: target.host,
            mode,
            clientId: body.clientId,
            writeAccess: true,
          }),
        })
        const pkceBody = (await pkceRes.json().catch(() => null)) as { ok?: boolean; authorizeUrl?: string; error?: string } | null
        if (!pkceRes.ok || !pkceBody?.ok || !pkceBody.authorizeUrl) {
          throw new Error(readApiErrorMessage(pkceBody, 'Failed to launch PKCE authorization window'))
        }
        window.open(pkceBody.authorizeUrl, 'yggit_oauth_popup', 'width=640,height=740,noopener=no')
        setPhase('pkce_popup')
        return
      }

      const code = body.userCode || ''
      const verifyTarget = body.verificationUriComplete || body.verificationUri || ''
      setSessionId(body.sessionId || '')
      setUserCode(code)
      setVerificationUrl(verifyTarget)
      setPollIntervalSec(Math.max(3, body.interval || 5))
      setPhase('ready')
      if (code) {
        void copyToClipboard(code).then((ok) => {
          if (ok) setCopied(true)
        })
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start Device Flow')
      setPhase('error')
    }
  }, [target, clearPollTimer])

  useEffect(() => {
    if (!open || !target) {
      clearPollTimer()
      return
    }
    void startFlow()
    return () => clearPollTimer()
  }, [open, target, startFlow, clearPollTimer])

  // Listen for PKCE popup completion fallback on self-hosted GitLab < 17.2
  useEffect(() => {
    if (!open || phase !== 'pkce_popup' || !target || typeof window === 'undefined') return
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const data = event.data as {
        type?: string
        ok?: boolean
        mode?: 'local' | 'edge'
        origin?: string
        username?: string
        accessToken?: string
        error?: string
      } | null
      if (!data || data.type !== 'yggit:mr_oauth_done') return
      if (!data.ok) {
        setErrorMessage(data.error || 'OAuth authorization failed')
        setPhase('error')
        return
      }
      const finish = async () => {
        const username = data.username || target.host
        if (data.mode === 'edge' && data.accessToken) {
          await saveEdgePlatformOAuthCredential({
            provider: target.provider,
            origin: target.origin,
            username,
            accessToken: data.accessToken,
          })
        } else {
          clearPlatformApiCache(`${target.origin}::`)
          clearMrClientCache()
          dispatchPlatformAuthUpdated(target.origin)
        }
        notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', target.origin).replace('{username}', username))
        onSuccess?.({ origin: target.origin, username })
        onClose()
      }
      void finish()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [open, phase, target, notify, t, onSuccess, onClose])

  // Device Flow background polling loop
  useEffect(() => {
    if (!open || phase !== 'ready' || !sessionId || !target) return
    let active = true

    const scheduleNext = (delaySec: number) => {
      clearPollTimer()
      timerRef.current = setTimeout(async () => {
        if (!active) return
        try {
          const res = await fetch('/api/git/mr/oauth/device/poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            status?: 'pending' | 'expired' | 'denied' | 'authorized'
            interval?: number
            mode?: 'local' | 'edge'
            username?: string
            accessToken?: string
            error?: string
          } | null
          if (!active) return
          if (!res.ok || !body?.ok) {
            setErrorMessage(readApiErrorMessage(body, 'Device token polling failed'))
            setPhase('error')
            return
          }
          if (body.status === 'pending') {
            scheduleNext(Math.max(3, body.interval || pollIntervalSec))
            return
          }
          if (body.status === 'expired') {
            setPhase('expired')
            return
          }
          if (body.status === 'denied') {
            setPhase('denied')
            return
          }
          if (body.status === 'authorized') {
            const username = body.username || target.host
            if (body.mode === 'edge' && body.accessToken) {
              await saveEdgePlatformOAuthCredential({
                provider: target.provider,
                origin: target.origin,
                username,
                accessToken: body.accessToken,
              })
            } else {
              clearPlatformApiCache(`${target.origin}::`)
              clearMrClientCache()
              dispatchPlatformAuthUpdated(target.origin)
            }
            notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', target.origin).replace('{username}', username))
            onSuccess?.({ origin: target.origin, username })
            onClose()
          }
        } catch {
          if (active) scheduleNext(pollIntervalSec)
        }
      }, delaySec * 1000)
    }

    scheduleNext(pollIntervalSec)
    return () => {
      active = false
      clearPollTimer()
    }
  }, [open, phase, sessionId, pollIntervalSec, target, clearPollTimer, notify, t, onSuccess, onClose])

  if (!target) return null
  const ProviderIcon = target.provider === 'gitlab' ? LuGitlab : LuGithub
  const modalTitle = (t('gitAgent.authDeviceModalTitle') || 'Connect {platform} Account').replace('{platform}', target.displayName)

  return (
    <Modal open={open} title={modalTitle} description={t('gitAgent.authDeviceModalDesc')} onClose={onClose}>
      <div className="flex flex-col gap-4 py-1 text-xs">
        {phase === 'loading' ? (
          <div className="flex items-center justify-center gap-2 py-8 text-ink-soft">
            <Spinner className="size-4 text-accent" />
            <span>{t('gitAgent.authDevicePollingHint')}</span>
          </div>
        ) : null}

        {phase === 'ready' ? (
          <>
            <div className="flex flex-col items-center gap-2 rounded-lg border border-line bg-paper-2 px-4 py-4">
              <span className="text-[11px] text-ink-soft">{t('gitAgent.authDeviceCodeLabel')}</span>
              <div className="flex items-center gap-2">
                <code data-testid="device-flow-user-code" className="font-mono text-xl font-bold tracking-widest text-ink select-all">
                  {userCode}
                </code>
                <Button
                  type="button"
                  variant="plain"
                  size="icon"
                  aria-label={t('common.copy') || 'Copy'}
                  onClick={() => {
                    void copyToClipboard(userCode).then((ok) => {
                      if (ok) {
                        setCopied(true)
                        notify.success(t('gitAgent.authDeviceCodeCopied') || 'Copied')
                      }
                    })
                  }}
                >
                  {copied ? <LuCheck className="size-4 text-ok" /> : <LuCopy className="size-4" />}
                </Button>
              </div>
            </div>

            <Button
              type="button"
              variant="accent"
              size="md"
              className="w-full justify-center"
              onClick={() => {
                if (userCode) void copyToClipboard(userCode)
                if (verificationUrl) window.open(verificationUrl, '_blank', 'noopener,noreferrer')
              }}
            >
              <ProviderIcon className="size-4 shrink-0" aria-hidden />
              <span>{(t('gitAgent.authDeviceOpenBrowserBtn') || 'Open {platform} Verification Page').replace('{platform}', target.displayName)}</span>
              <LuExternalLink className="size-3.5 shrink-0" aria-hidden />
            </Button>

            <div className="flex items-center justify-center gap-2 text-[11px] text-ink-soft">
              <Spinner className="size-3.5 text-accent" />
              <span>{t('gitAgent.authDevicePollingHint')}</span>
            </div>
          </>
        ) : null}

        {phase === 'pkce_popup' ? (
          <div className="flex items-center justify-center gap-2 py-6 text-ink-soft">
            <Spinner className="size-4 text-accent" />
            <span>{t('gitAgent.authDevicePollingHint')}</span>
          </div>
        ) : null}

        {phase === 'expired' || phase === 'denied' || phase === 'error' ? (
          <div className="flex flex-col gap-3 rounded-lg border border-fail/30 bg-fail/8 p-3 text-xs">
            <p className="m-0 text-fail">{phase === 'expired' ? t('gitAgent.authDeviceExpiredError') : phase === 'denied' ? t('gitAgent.authDeviceDeniedError') : errorMessage}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="default" size="sm" onClick={() => void startFlow()}>
                <LuRefreshCw className="size-3.5" aria-hidden />
                <span>{t('gitAgent.authDeviceRetryBtn')}</span>
              </Button>
              {onSwitchToPat ? (
                <Button
                  type="button"
                  variant="outline-accent"
                  size="sm"
                  onClick={() => {
                    onClose()
                    onSwitchToPat(target)
                  }}
                >
                  <LuKeyRound className="size-3.5" aria-hidden />
                  <span>{t('gitAgent.authUsePatInsteadBtn')}</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
