'use client'

import { useState } from 'react'
import { LuKeyRound, LuShieldCheck, LuTrash2 } from 'react-icons/lu'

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
  const [revoking, setRevoking] = useState(false)

  if (!target) return null

  const isConnected = status.state === 'ready'
  const username = status.state === 'ready' ? status.username || target.host : ''

  const handleRevoke = async () => {
    setRevoking(true)
    try {
      const ok = await onRevoke()
      if (ok) {
        notify.success(t('git.mr.revokeSuccess'))
        onClose()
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
      description={t('git.mr.manageModalDesc', { host: target.host })}
      onClose={onClose}
      userConfirmOnly
    >
      <div className="flex flex-col gap-3.5 py-1 text-xs">
        <div className={cn('rounded-md border px-3 py-2.5', isConnected ? 'border-ok/30 bg-ok/8 text-ink' : 'border-line bg-panel-2 text-ink-soft')}>
          <p className="m-0 font-medium text-ink">{isConnected ? t('git.mr.manageStatusReady', { username }) : t('git.mr.manageStatusEmpty')}</p>
          <p className="m-0 mt-1 text-[11px] text-ink-soft">{t('git.mr.manageOriginHint', { origin: target.origin })}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline-accent"
            size="sm"
            type="button"
            onClick={() => {
              onClose()
              onChooseOAuth()
            }}
          >
            <LuShieldCheck className="size-3.5" aria-hidden="true" />
            <span>{t('git.mr.connectOAuthAction')}</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            type="button"
            onClick={() => {
              onClose()
              onChooseToken()
            }}
          >
            <LuKeyRound className="size-3.5" aria-hidden="true" />
            <span>{t('git.mr.connectAction')}</span>
          </Button>
        </div>

        <div className="flex items-center justify-between border-t border-line pt-3">
          {isConnected ? (
            <Button variant="plain" size="sm" type="button" disabled={revoking} className="text-fail hover:enabled:bg-fail/10" onClick={() => void handleRevoke()}>
              <LuTrash2 className="size-3.5" aria-hidden="true" />
              <span>{t('git.mr.revokeAction')}</span>
            </Button>
          ) : (
            <span />
          )}
          <Button variant="plain" size="sm" type="button" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
