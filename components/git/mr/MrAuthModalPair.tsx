'use client'

import type { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { MrAuthManageModal } from '@/components/git/mr/MrAuthManageModal'
import { MrOAuthModal } from '@/components/git/mr/MrOAuthModal'
import type { PlatformAuthStatus } from '@/lib/git/platform-mr-types'

interface Props {
  target: ReturnType<typeof useMergeRequests>['target']
  status: PlatformAuthStatus
  manageAuthOpen: boolean
  oauthOpen: boolean
  onCloseManageAuth: () => void
  onOpenOAuth: () => void
  onCloseOAuth: () => void
  onAuthorizeToken: () => void
  onRefresh: () => void
  onRevoke: () => Promise<boolean>
}

/** Shared Manage-Auth + OAuth modal pair scoped to a single platform target (`provider + origin`). */
export function MrAuthModalPair({ target, status, manageAuthOpen, oauthOpen, onCloseManageAuth, onOpenOAuth, onCloseOAuth, onAuthorizeToken, onRefresh, onRevoke }: Props) {
  return (
    <>
      <MrAuthManageModal
        open={manageAuthOpen}
        target={target}
        status={status}
        onClose={onCloseManageAuth}
        onChooseOAuth={onOpenOAuth}
        onChooseToken={onAuthorizeToken}
        onRevoke={onRevoke}
      />

      <MrOAuthModal
        open={oauthOpen}
        target={target}
        authorized={status.state === 'ready'}
        onClose={onCloseOAuth}
        onSuccess={onRefresh}
        onSwitchToToken={onAuthorizeToken}
        onRevoke={onRevoke}
      />
    </>
  )
}
