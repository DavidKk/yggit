/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { DebugMenuProvider, type DebugRegistration, useDebugMenuEntries, useDebugMenuRegistration } from '@/components/debug/registry'
import { EdgeGitAuthModal } from '@/components/git/EdgeGitAuthModal'
import { EdgeHandleReauthModal } from '@/components/git/EdgeHandleReauthModal'
import { GitRecoveryDebug } from '@/components/git/GitRecoveryDebug'
import { LocalPermissionModal } from '@/components/git/LocalPermissionModal'
import { reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { openEdgeHandleReauthModal } from '@/lib/git/edge-permission-ui'
import { executeWithLocalRecovery, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'
import { LocalActionRecoveryError } from '@/lib/git/recovery-types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => (key: string) => key }))
jest.mock('@/lib/git/edge-permission', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/edge-permission')>('@/lib/git/edge-permission')
  return {
    ...actual,
    reauthorizeEdgeDirectoryHandle: jest.fn(async () => true),
  }
})
jest.mock('@/components/sk', () => ({
  Button: ({ children, onClick, type = 'button', disabled }: { children: React.ReactNode; onClick?: () => void; type?: 'button' | 'submit'; disabled?: boolean }) => (
    <button type={type} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Modal: ({ open, title, description, children }: { open: boolean; title?: string; description?: string; children: React.ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <h2>{title}</h2>
        <p>{description}</p>
        {children}
      </div>
    ) : null,
  PasswordInput: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input type="password" {...props} />,
  TextInput: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input type="text" {...props} />,
}))

describe('LOCAL Keychain recovery, LocalPermissionModal, and EdgeHandleReauthModal', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    jest.clearAllMocks()
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('intercepts commit({ pushAfter }) auth failure, saves Keychain credential, and retries push-only without re-committing', async () => {
    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, persistence: 'keychain' }),
    })) as unknown as typeof fetch

    await act(async () => {
      root.render(<EdgeGitAuthModal />)
    })

    const commitFn = jest.fn(async () => {
      throw new LocalActionRecoveryError('AUTH_REQUIRED', 'Authentication required', {
        kind: 'https_auth',
        operation: 'push',
        remoteName: 'origin',
        remoteUrl: 'https://github.com/org/repo.git',
        protocol: 'https',
        host: 'github.com',
        defaultUsername: 'x-access-token',
        useHttpPath: false,
        committedHash: 'deadbeef1234567',
      })
    })
    const pushOnlyRetry = jest.fn(async () => ({ ok: true, message: 'Pushed after auth', hash: 'deadbeef1234567' }))

    const pendingResult = executeWithLocalRecovery(commitFn, {
      repo: '/repo/demo',
      onCommittedPushOnlyRetry: pushOnlyRetry,
    })

    await act(async () => {
      await Promise.resolve()
    })

    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const tokenInput = dialog?.querySelector<HTMLInputElement>('#edge-git-auth-token')
    expect(tokenInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(tokenInput, 'ghp_1234567890')
      tokenInput?.dispatchEvent(new Event('input', { bubbles: true }))
      tokenInput?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const out = await pendingResult
    expect(commitFn).toHaveBeenCalledTimes(1)
    expect(pushOnlyRetry).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ ok: true, hash: 'deadbeef1234567' })
  })

  it('offers Finder settings + manual path entry in LocalPermissionModal when automation is denied', async () => {
    await act(async () => {
      root.render(<LocalPermissionModal />)
    })

    const pending = requestLocalPermissionResolution(
      {
        kind: 'local_permission',
        permissionScope: 'automation',
        hostProcessHint: 'Yggit',
        canRevealTarget: false,
        allowManualPathInput: true,
      },
      'Not authorized to send Apple events to Finder. (-1743)'
    )

    await act(async () => {
      await Promise.resolve()
    })

    const pathInput = host.querySelector<HTMLInputElement>('#local-perm-manual-path')
    expect(pathInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(pathInput, '/Users/demo/Develop/smoke-repo')
      pathInput?.dispatchEvent(new Event('input', { bubbles: true }))
      pathInput?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      pathInput?.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    await expect(pending).resolves.toEqual({ action: 'manual_path', manualPath: '/Users/demo/Develop/smoke-repo' })
  })

  it('triggers two-tier reauthorization and retry inside EdgeHandleReauthModal', async () => {
    await act(async () => {
      root.render(<EdgeHandleReauthModal />)
    })

    const onRetry = jest.fn(async () => {})
    act(() => {
      openEdgeHandleReauthModal({
        repoId: 'edge_repo_1',
        repoName: 'smoke-repo',
        mode: 'readwrite',
        reason: 'RESOURCE_UNRESOLVED: Directory handle not found.',
        onRetry,
      })
    })

    const buttons = [...host.querySelectorAll('button')]
    const reauthBtn = buttons.find((b) => b.textContent?.includes('git.operations.edgeHandleReauthBtn'))
    expect(reauthBtn).toBeDefined()

    await act(async () => {
      reauthBtn?.click()
    })

    expect(reauthorizeEdgeDirectoryHandle).toHaveBeenCalledWith('edge_repo_1', 'readwrite')
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps DebugMenu entry order deterministic across state updates and renders GitRecoveryDebug actions', async () => {
    let observedIds: string[] = []
    function Probe({ tick }: { tick: number }) {
      const regA = React.useMemo<DebugRegistration>(() => ({ id: 'late', order: 90, title: `Late-${tick}`, actions: [] }), [tick])
      const regB = React.useMemo<DebugRegistration>(() => ({ id: 'early', order: 10, title: `Early-${tick}`, actions: [] }), [tick])
      useDebugMenuRegistration(regA)
      useDebugMenuRegistration(regB)
      const entries = useDebugMenuEntries()
      observedIds = entries.map((e) => e.id)
      return null
    }

    await act(async () => {
      root.render(
        <DebugMenuProvider>
          <Probe tick={1} />
          <GitRecoveryDebug />
          <LocalPermissionModal />
        </DebugMenuProvider>
      )
    })
    expect(observedIds).toEqual(['early', 'git:recovery', 'late'])

    await act(async () => {
      root.render(
        <DebugMenuProvider>
          <Probe tick={2} />
          <GitRecoveryDebug />
          <LocalPermissionModal />
        </DebugMenuProvider>
      )
    })
    expect(observedIds).toEqual(['early', 'git:recovery', 'late'])
  })
})
