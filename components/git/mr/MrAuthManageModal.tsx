'use client'

import { useState } from 'react'
import { LuKeyRound, LuShieldCheck, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Modal } from '@/components/sk'
import type { PlatformAuthStatus, PlatformRepoTarget } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

interface Props {
  open: boolean
  target: PlatformRepoTarget | null
  status: PlatformAuthStatus
  onClose: () => void
  onChooseOAuth: () => void
  onChooseToken: () => void
  onRevoke: () => Promise<boolean>
}

/**
 * Compact authorization management dialog for switching between OAuth / PAT or revoking stored origin credentials.
 */
export function MrAuthManageModal({ open, target, status, onClose, onChooseOAuth, onChooseToken, onRevoke }: Props) {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const [revoking, setRevoking] = useState(false)
  const [confirmingRevoke, setConfirmingRevoke] = useState(false)

  if (!target) return null

  const isConnected = status.state === 'ready'
  const username = status.state === 'ready' ? status.username || target.host : ''

  const handleRevoke = async () => {
    if (!isConnected || revoking) return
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

    setRevoking(true)
    try {
      const ok = await onRevoke()
      if (ok) {
        notify.success(t('git.mr.revokeSuccess'))
      } else {
        notify.error(t('git.mr.revokeFailed'))
      }
    } finally {
      setRevoking(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('git.mr.manageModalTitle', { host: target.host })}
      description={t('git.mr.manageModalDesc')}
      busy={confirmingRevoke || revoking}
      onClose={onClose}
      userConfirmOnly
    >
      <div className="flex flex-col gap-3.5 py-1 text-xs">
        <div className={cn('rounded-md border px-3 py-2.5', isConnected ? 'border-ok/30 bg-ok/8 text-ink' : 'border-line bg-panel-2 text-ink-soft')}>
          <p className="m-0 font-medium text-ink">{isConnected ? t('git.mr.manageStatusReady', { username }) : t('git.mr.manageStatusEmpty')}</p>
          <p className="m-0 mt-1 text-[11px] text-ink-soft">{t('git.mr.manageOriginHint')}</p>
        </div>

        <div className="flex flex-wrap items-center justify-start gap-2 border-t border-line pt-3">
          {isConnected ? (
            <Button
              variant="plain"
              size="sm"
              type="button"
              disabled={revoking}
              className="shrink-0 whitespace-nowrap text-fail hover:enabled:bg-fail/10 hover:enabled:text-fail"
              onClick={() => void handleRevoke()}
            >
              <LuTrash2 className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('git.mr.revokeAction')}</span>
            </Button>
          ) : (
            <>
              <Button
                variant="outline-accent"
                size="sm"
                type="button"
                className="shrink-0 whitespace-nowrap"
                disabled={revoking}
                onClick={() => {
                  onClose()
                  onChooseOAuth()
                }}
              >
                <LuShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('git.mr.connectOAuthAction')}</span>
              </Button>
              <Button
                variant="default"
                size="sm"
                type="button"
                className="shrink-0 whitespace-nowrap"
                disabled={revoking}
                onClick={() => {
                  onClose()
                  onChooseToken()
                }}
              >
                <LuKeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('git.mr.connectAction')}</span>
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
