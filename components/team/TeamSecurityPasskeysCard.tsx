'use client'

import { startRegistration } from '@simplewebauthn/browser'
import React, { useEffect, useState } from 'react'
import { LuFingerprint, LuPlus, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Modal, TextInput, Tooltip } from '@/components/sk'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamWebAuthnCredentialSummary } from '@/lib/team/types'

interface Props {
  passkeys: TeamWebAuthnCredentialSummary[]
  onRefresh: () => Promise<void>
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function TeamSecurityPasskeysCard({ passkeys, onRefresh }: Props) {
  const t = useT()
  const notify = useNotification()
  const confirm = useConfirm()

  const [modalOpen, setModalOpen] = useState(false)
  const [deviceName, setDeviceName] = useState('')
  const [adding, setAdding] = useState(false)
  const [webAuthnSupported, setWebAuthnSupported] = useState(false)

  useEffect(() => {
    setWebAuthnSupported(typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined')
  }, [])

  const handleCloseModal = () => {
    if (adding) return
    setModalOpen(false)
    setDeviceName('')
  }

  const handleRegisterPasskey = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (adding || !webAuthnSupported) return
    setAdding(true)
    try {
      const rpId = window.location.hostname
      const optRes = await fetchTeamProxy('/api/team/proxy/team/security/webauthn/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rpId }),
      })
      const optBody = (await optRes.json().catch(() => null)) as {
        ok?: boolean
        error?: string
        data?: { challengeId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }
      } | null
      if (!optRes.ok || !optBody?.ok || !optBody.data) {
        throw new Error(optBody?.error || `HTTP ${optRes.status}`)
      }

      const attestation = await startRegistration({ optionsJSON: optBody.data.options })

      const verifyRes = await fetchTeamProxy('/api/team/proxy/team/security/webauthn/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optBody.data.challengeId,
          deviceName: deviceName.trim() || `${rpId} Passkey`,
          response: attestation,
          expectedOrigin: window.location.origin,
        }),
      })
      const verifyBody = (await verifyRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!verifyRes.ok || !verifyBody?.ok) {
        throw new Error(verifyBody?.error || `HTTP ${verifyRes.status}`)
      }

      setModalOpen(false)
      setDeviceName('')
      notify.success(t('gitAgent.teamPasskeyAddedToast') || 'Device passkey registered')
      await onRefresh()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setAdding(false)
    }
  }

  const handleDelete = (item: TeamWebAuthnCredentialSummary) => {
    void confirm({
      title: t('gitAgent.teamPasskeyDeleteConfirmTitle') || 'Remove this device passkey?',
      description: t('gitAgent.teamPasskeyDeleteConfirmDesc') || 'You will no longer be able to sign in with this passkey on that device.',
      confirmLabel: t('gitAgent.teamPasskeyDeleteBtn') || 'Remove',
      confirmVariant: 'fail',
      onConfirm: async () => {
        const res = await fetchTeamProxy(`/api/team/proxy/team/security/webauthn?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (!res.ok) {
          notify.error(`HTTP ${res.status}`)
          return
        }
        notify.success(t('gitAgent.teamPasskeyRemovedToast') || 'Passkey removed')
        await onRefresh()
      },
    })
  }

  return (
    <>
      <SettingsSectionCard
        title={t('gitAgent.teamPasskeysTitle') || 'Passkey Device Login (WebAuthn)'}
        description={t('gitAgent.teamPasskeysDesc') || 'Register Touch ID, Face ID, Windows Hello, or hardware security keys for passwordless Team login.'}
        titleAction={
          <Button variant="accent" size="sm" type="button" disabled={!webAuthnSupported} onClick={() => setModalOpen(true)}>
            <LuPlus className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamPasskeyAddBtn') || 'Register This Device'}</span>
          </Button>
        }
      >
        {passkeys.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-paper-2 px-3.5 py-3 text-xs text-ink-soft">
            {t('gitAgent.teamPasskeysEmptyHint') || 'No device passkeys registered yet.'}
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
            {passkeys.map((pk) => (
              <div key={pk.id} className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/12 text-accent">
                    <LuFingerprint className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">{pk.deviceName}</span>
                      <Badge tone="neutral" size="mini" dot={false}>
                        {pk.rpId}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-soft">
                      {(t('gitAgent.teamPasskeyLastUsedLabel') || 'Added {created} · Last used {used}')
                        .replace('{created}', formatDate(pk.createdAt))
                        .replace('{used}', formatDate(pk.lastUsedAt))}
                    </div>
                  </div>
                </div>
                <Tooltip content={t('gitAgent.teamPasskeyDeleteBtn') || 'Remove'} placement="top">
                  <Button variant="ghost" size="sm" type="button" className="size-7 px-0 text-ink-soft hover:bg-fail/10 hover:text-fail" onClick={() => handleDelete(pk)}>
                    <LuTrash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>
            ))}
          </div>
        )}
      </SettingsSectionCard>

      <Modal
        open={modalOpen}
        title={t('gitAgent.teamPasskeyAddBtn') || 'Register This Device'}
        description={t('gitAgent.teamPasskeysDesc') || ''}
        busy={adding}
        onClose={handleCloseModal}
        panelClassName="max-w-md"
        footer={
          <>
            <Button variant="default" size="md" type="button" disabled={adding} onClick={handleCloseModal}>
              <span>{t('common.cancel') || 'Cancel'}</span>
            </Button>
            <Button variant="accent" size="md" type="button" loading={adding} onClick={() => void handleRegisterPasskey()}>
              <LuFingerprint className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamPasskeyAddBtn') || 'Register This Device'}</span>
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleRegisterPasskey(e)} className="flex flex-col gap-2 text-xs">
          <label htmlFor="passkey-device-name-modal" className="font-medium text-ink">
            {t('gitAgent.teamPasskeyNamePlaceholder') || 'Device label (e.g. MacBook Touch ID)'}
          </label>
          <TextInput
            id="passkey-device-name-modal"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder={t('gitAgent.teamPasskeyNamePlaceholder') || 'Device label (e.g. MacBook Touch ID)'}
            maxLength={64}
            autoFocus
          />
        </form>
      </Modal>
    </>
  )
}
