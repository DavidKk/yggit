'use client'

import React, { useState } from 'react'
import { LuCircleCheck, LuCopy, LuKeyRound, LuRefreshCw, LuShieldCheck, LuShieldOff } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, CopyField, Modal, PasswordInput, TextInput } from '@/components/sk'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamTotpSetupPayload, TeamTotpStatus } from '@/lib/team/types'

import { BrandedQrCode } from './BrandedQrCode'

interface Props {
  totp: TeamTotpStatus
  isBuiltinUser: boolean
  onRefresh: () => Promise<void>
}

export function TeamSecurityTotpCard({ totp, isBuiltinUser, onRefresh }: Props) {
  const t = useT()
  const notify = useNotification()

  const [setupData, setSetupData] = useState<TeamTotpSetupPayload | null>(null)
  const [verifyCode, setVerifyCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)

  const [regenOpen, setRegenOpen] = useState(false)
  const [regenCode, setRegenCode] = useState('')
  const [disableOpen, setDisableOpen] = useState(false)
  const [disableCredential, setDisableCredential] = useState('')

  const handleStartSetup = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/security/totp/setup', { method: 'POST' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: TeamTotpSetupPayload } | null
      if (!res.ok || !body?.ok || !body.data) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      setSetupData(body.data)
      setVerifyCode('')
      setRecoveryCodes(null)
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleVerifySetup = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (busy || verifyCode.trim().length < 6) return
    setBusy(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/security/totp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: verifyCode.trim() }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { recoveryCodes?: string[] } } | null
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      setSetupData(null)
      setVerifyCode('')
      setRecoveryCodes(body.data?.recoveryCodes || [])
      notify.success(t('gitAgent.team2faEnabledToast') || 'Two-factor authentication enabled')
      await onRefresh()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRegenerateCodes = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (busy || regenCode.trim().length < 6) return
    setBusy(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/security/totp/recovery-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: regenCode.trim() }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { recoveryCodes?: string[] } } | null
      if (!res.ok || !body?.ok || !body.data?.recoveryCodes) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      setRecoveryCodes(body.data.recoveryCodes)
      setRegenOpen(false)
      setRegenCode('')
      notify.success(t('gitAgent.team2faRecoveryRegeneratedToast') || 'Generated new recovery codes')
      await onRefresh()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDisable = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (busy || !disableCredential.trim()) return
    setBusy(true)
    try {
      const trimmed = disableCredential.trim()
      const looksLikeOtp = /^\d{6}$/.test(trimmed)
      const res = await fetchTeamProxy('/api/team/proxy/team/security/totp/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(looksLikeOtp ? { code: trimmed } : { password: disableCredential }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      setDisableOpen(false)
      setDisableCredential('')
      setRecoveryCodes(null)
      notify.success(t('gitAgent.team2faDisabledToast') || 'Two-factor authentication disabled')
      await onRefresh()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCopyRecoveryCodes = async () => {
    if (!recoveryCodes?.length) return
    await navigator.clipboard?.writeText(recoveryCodes.join('\n'))
    notify.success(t('gitAgent.team2faRecoveryCopiedToast') || 'Copied recovery codes')
  }

  return (
    <>
      <SettingsSectionCard
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t('gitAgent.team2faTitle') || 'Two-Factor Authentication (2FA)'}</span>
            {totp.enabled ? (
              <Badge tone="ok" size="mini">
                <LuCircleCheck className="mr-1 size-3" aria-hidden="true" />
                <span>{t('gitAgent.team2faEnabledBadge') || 'Enabled'}</span>
              </Badge>
            ) : (
              <Badge tone="neutral" size="mini" dot={false}>
                {t('gitAgent.team2faDisabledBadge') || 'Not Enabled'}
              </Badge>
            )}
          </span>
        }
        description={t('gitAgent.team2faDesc') || 'Require a 6-digit TOTP authenticator code when signing in with username and password.'}
        titleAction={
          !totp.enabled ? (
            <Button variant="accent" size="sm" type="button" loading={busy} onClick={() => void handleStartSetup()}>
              <LuShieldCheck className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.team2faEnableBtn') || 'Enable 2FA'}</span>
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="default" size="sm" type="button" onClick={() => setRegenOpen(true)}>
                <LuRefreshCw className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.team2faRegenRecoveryBtn') || 'Regenerate Codes'}</span>
              </Button>
              <Button variant="fail" size="sm" type="button" onClick={() => setDisableOpen(true)}>
                <LuShieldOff className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.team2faDisableBtn') || 'Disable 2FA'}</span>
              </Button>
            </div>
          )
        }
      >
        {!totp.enabled ? (
          <div className="rounded-lg border border-dashed border-line bg-paper-2 px-3.5 py-3 text-xs text-ink-soft">
            {t('gitAgent.team2faNotConfiguredHint') || 'Protect password sign-ins with an authenticator app.'}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-line bg-panel-2/35 px-3.5 py-2.5 text-xs text-ink-soft">
            <LuKeyRound className="size-3.5 text-accent" aria-hidden="true" />
            <span>{(t('gitAgent.team2faRecoveryRemainingLabel') || '{count} unused recovery codes remaining').replace('{count}', String(totp.remainingRecoveryCodes))}</span>
          </div>
        )}
      </SettingsSectionCard>

      {/* Setup TOTP Modal */}
      <Modal
        open={Boolean(setupData)}
        title={t('gitAgent.team2faEnableBtn') || 'Enable 2FA'}
        description={t('gitAgent.team2faDesc') || ''}
        busy={busy}
        onClose={() => {
          if (!busy) {
            setSetupData(null)
            setVerifyCode('')
          }
        }}
        panelClassName="max-w-lg"
        footer={
          <>
            <Button
              variant="default"
              size="md"
              type="button"
              disabled={busy}
              onClick={() => {
                setSetupData(null)
                setVerifyCode('')
              }}
            >
              <span>{t('common.cancel') || 'Cancel'}</span>
            </Button>
            <Button variant="accent" size="md" type="button" loading={busy} disabled={verifyCode.trim().length < 6} onClick={() => void handleVerifySetup()}>
              <LuShieldCheck className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.team2faVerifyEnableBtn') || 'Verify & Enable'}</span>
            </Button>
          </>
        }
      >
        {setupData ? (
          <form onSubmit={(e) => void handleVerifySetup(e)} className="flex flex-col gap-4 text-xs sm:flex-row sm:items-start">
            <div className="self-center sm:self-start">
              <BrandedQrCode value={setupData.otpauthUrl} size={164} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <div className="font-medium text-ink">
                {t('gitAgent.team2faScanQrHint') || '1. Scan this QR code in Google Authenticator, 1Password, or Microsoft Authenticator.'}
              </div>
              <CopyField value={setupData.secret} label={t('gitAgent.team2faTitle') || '2FA Secret'} />
              <label htmlFor="totp-verify-code-modal" className="font-medium text-ink">
                {t('gitAgent.team2faEnterVerifyHint') || '2. Enter the 6-digit code shown in your app to confirm:'}
              </label>
              <TextInput
                id="totp-verify-code-modal"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                placeholder="000000"
                inputMode="numeric"
                maxLength={8}
                className="font-mono"
                autoFocus
              />
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Recovery Codes Reveal Modal */}
      <Modal
        open={Boolean(recoveryCodes)}
        title={t('gitAgent.team2faRecoveryReadyTitle') || 'Save your backup recovery codes'}
        description={t('gitAgent.team2faRecoveryReadyDesc') || ''}
        onClose={() => setRecoveryCodes(null)}
        panelClassName="max-w-md"
        footer={
          <>
            <Button variant="default" size="md" type="button" onClick={() => void handleCopyRecoveryCodes()}>
              <LuCopy className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.team2faCopyRecoveryBtn') || 'Copy Codes'}</span>
            </Button>
            <Button variant="accent" size="md" type="button" onClick={() => setRecoveryCodes(null)}>
              <span>{t('common.done') || 'Done'}</span>
            </Button>
          </>
        }
      >
        {recoveryCodes ? (
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-paper-2 p-3 font-mono text-xs text-ink">
            {recoveryCodes.map((c) => (
              <span key={c} className="select-all rounded border border-line/60 bg-panel py-1 text-center">
                {c}
              </span>
            ))}
          </div>
        ) : null}
      </Modal>

      {/* Regenerate Recovery Codes Modal */}
      <Modal
        open={regenOpen}
        title={t('gitAgent.team2faRegenRecoveryBtn') || 'Regenerate Codes'}
        description={t('gitAgent.team2faCodePlaceholder') || 'Enter 6-digit TOTP code'}
        busy={busy}
        onClose={() => {
          if (!busy) {
            setRegenOpen(false)
            setRegenCode('')
          }
        }}
        panelClassName="max-w-sm"
        footer={
          <>
            <Button
              variant="default"
              size="md"
              type="button"
              disabled={busy}
              onClick={() => {
                setRegenOpen(false)
                setRegenCode('')
              }}
            >
              <span>{t('common.cancel') || 'Cancel'}</span>
            </Button>
            <Button variant="accent" size="md" type="button" loading={busy} disabled={regenCode.trim().length < 6} onClick={() => void handleRegenerateCodes()}>
              <span>{t('gitAgent.team2faConfirmRegenBtn') || 'Generate New Codes'}</span>
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleRegenerateCodes(e)} className="text-xs">
          <TextInput
            value={regenCode}
            onChange={(e) => setRegenCode(e.target.value)}
            placeholder={t('gitAgent.team2faCodePlaceholder') || 'Enter 6-digit TOTP code'}
            inputMode="numeric"
            maxLength={8}
            className="font-mono"
            autoFocus
          />
        </form>
      </Modal>

      {/* Disable 2FA Verification Modal */}
      <Modal
        open={disableOpen}
        title={t('gitAgent.team2faDisableBtn') || 'Disable 2FA'}
        description={
          isBuiltinUser ? t('gitAgent.team2faDisableVerifyPlaceholder') || 'Current password or 6-digit code' : t('gitAgent.team2faCodePlaceholder') || 'Enter 6-digit TOTP code'
        }
        busy={busy}
        onClose={() => {
          if (!busy) {
            setDisableOpen(false)
            setDisableCredential('')
          }
        }}
        panelClassName="max-w-sm"
        footer={
          <>
            <Button
              variant="default"
              size="md"
              type="button"
              disabled={busy}
              onClick={() => {
                setDisableOpen(false)
                setDisableCredential('')
              }}
            >
              <span>{t('common.cancel') || 'Cancel'}</span>
            </Button>
            <Button variant="fail" size="md" type="button" loading={busy} disabled={!disableCredential.trim()} onClick={() => void handleDisable()}>
              <span>{t('gitAgent.team2faConfirmDisableBtn') || 'Confirm Disable'}</span>
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleDisable(e)} className="text-xs">
          <PasswordInput
            value={disableCredential}
            onChange={(e) => setDisableCredential(e.target.value)}
            placeholder={
              isBuiltinUser
                ? t('gitAgent.team2faDisableVerifyPlaceholder') || 'Current password or 6-digit code'
                : t('gitAgent.team2faCodePlaceholder') || 'Enter 6-digit TOTP code'
            }
            autoFocus
          />
        </form>
      </Modal>
    </>
  )
}
