'use client'

import { useState } from 'react'

import { DeviceFlowOAuthModal } from '@/components/git/agent/settings/auth/DeviceFlowOAuthModal'
import { PersonalPatModal } from '@/components/git/agent/settings/auth/PersonalPatModal'
import type { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { MrAuthManageModal } from '@/components/git/mr/MrAuthManageModal'
import { readApiErrorMessage } from '@/lib/api-error'
import { getDriverMode } from '@/lib/git/driver'
import { verifyAndSaveEdgePlatformPat } from '@/lib/git/edge-platform-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { dispatchPlatformAuthUpdated, findManagedOAuthProvider } from '@/lib/git/platform-auth-registry'
import type { PlatformAuthStatus, PlatformProvider } from '@/lib/git/platform-mr-types'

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

async function submitWorkbenchPat(params: { provider: 'github' | 'gitlab'; origin: string; token: string }): Promise<{ origin: string; username: string }> {
  const mode = getDriverMode()
  if (mode === 'edge') {
    const saved = await verifyAndSaveEdgePlatformPat(params)
    return { origin: saved.origin, username: saved.username }
  }
  const res = await fetch('/api/git/auth/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown; origin?: string; username?: string } | null
  if (!res.ok || !body?.ok) {
    throw new Error(readApiErrorMessage(body, `Failed to verify or save credential (${res.status})`))
  }
  clearPlatformApiCache(`${params.origin}::`)
  clearMrClientCache()
  dispatchPlatformAuthUpdated(params.origin)
  return { origin: body.origin || params.origin, username: body.username || params.origin }
}

/**
 * Shared Manage-Auth + Zero-Config Device Flow / Personal PAT modal pair scoped to a platform target.
 * Never prompts individual users to create or paste OAuth Client IDs / Secrets.
 */
export function MrAuthModalPair({ target, status, manageAuthOpen, oauthOpen, onCloseManageAuth, onOpenOAuth, onCloseOAuth, onAuthorizeToken, onRefresh, onRevoke }: Props) {
  const [fallbackPatOpen, setFallbackPatOpen] = useState(false)
  const managedDef = target ? findManagedOAuthProvider(target.origin) : null
  const hasManagedOAuth = Boolean(managedDef?.clientId)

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

      {target && hasManagedOAuth ? (
        <DeviceFlowOAuthModal
          open={oauthOpen}
          target={{
            provider: target.provider,
            origin: target.origin,
            host: target.host,
            displayName: managedDef?.displayName || (target.provider === 'gitlab' ? 'GitLab' : 'GitHub'),
            clientId: managedDef?.clientId,
          }}
          onClose={onCloseOAuth}
          onSuccess={() => onRefresh()}
          onSwitchToPat={() => {
            onCloseOAuth()
            setFallbackPatOpen(true)
          }}
        />
      ) : target ? (
        <PersonalPatModal
          open={oauthOpen || fallbackPatOpen}
          mode={status.state === 'ready' ? 'edit' : 'add'}
          initialProvider={target.provider as PlatformProvider}
          initialOrigin={target.origin}
          lockTarget
          onClose={() => {
            setFallbackPatOpen(false)
            onCloseOAuth()
          }}
          onSubmitPat={async (params) => {
            const res = await submitWorkbenchPat(params)
            onRefresh()
            return res
          }}
        />
      ) : null}

      {target && hasManagedOAuth && fallbackPatOpen ? (
        <PersonalPatModal
          open={fallbackPatOpen}
          mode={status.state === 'ready' ? 'edit' : 'add'}
          initialProvider={target.provider}
          initialOrigin={target.origin}
          lockTarget
          onClose={() => setFallbackPatOpen(false)}
          onSubmitPat={async (params) => {
            const res = await submitWorkbenchPat(params)
            onRefresh()
            return res
          }}
        />
      ) : null}
    </>
  )
}
