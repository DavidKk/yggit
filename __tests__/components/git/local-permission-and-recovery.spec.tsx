/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { DebugMenuProvider, type DebugRegistration, useDebugMenuEntries, useDebugMenuRegistration } from '@/components/debug/registry'
import { EdgeGitAuthModal } from '@/components/git/EdgeGitAuthModal'
import { EdgeHandleReauthModal } from '@/components/git/EdgeHandleReauthModal'
import { GitRecoveryDebug } from '@/components/git/GitRecoveryDebug'
import { LocalPermissionModal } from '@/components/git/LocalPermissionModal'
import { requestEdgeGitAuth } from '@/lib/git/edge-auth'
import { reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { openEdgeHandleReauthModal } from '@/lib/git/edge-permission-ui'
import { executeWithLocalRecovery, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'
import { LocalActionRecoveryError } from '@/lib/git/recovery-types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => (key: string) => key, useLocaleCode: () => 'en' }))
jest.mock('@/lib/git/edge-permission', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/edge-permission')>('@/lib/git/edge-permission')
  return {
    ...actual,
    reauthorizeEdgeDirectoryHandle: jest.fn(async () => true),
  }
})
jest.mock('@/components/sk', () => ({
  ApiKeyInput: ({
    configured,
    value,
    onChange,
    unlocked,
    onUnlockedChange,
    id,
    placeholder,
    disabled,
  }: {
    configured: boolean
    value: string
    onChange: (value: string) => void
    unlocked: boolean
    onUnlockedChange: (unlocked: boolean) => void
    id?: string
    placeholder?: string
    disabled?: boolean
  }) => {
    const sealed = configured && !unlocked
    return (
      <input
        id={id}
        type="text"
        disabled={disabled}
        placeholder={sealed ? undefined : placeholder}
        value={sealed ? '••••••••' : value}
        onFocus={() => {
          if (sealed && !disabled) {
            onUnlockedChange(true)
            onChange('')
          }
        }}
        onChange={(e) => {
          if (!sealed && !disabled) onChange(e.target.value)
        }}
      />
    )
  },
  resolveApiKeySaveAction: ({ unlocked, value }: { unlocked: boolean; value: string }) => {
    const token = value.trim()
    if (token) return { kind: 'set', token }
    if (unlocked) return { kind: 'clear' }
    return { kind: 'keep' }
  },
  Button: ({ children, onClick, type = 'button', disabled }: { children: React.ReactNode; onClick?: () => void; type?: 'button' | 'submit'; disabled?: boolean }) => (
    <button type={type} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Checkbox: ({ checked, onCheckedChange, label }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: React.ReactNode }) => (
    <label>
      <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} />
      {label}
    </label>
  ),
  Modal: ({ open, title, description, children, footer }: { open: boolean; title?: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <h2>{title}</h2>
        <p>{description}</p>
        {children}
        {footer}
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

  it('triggers folder selection for missing handles and retry inside EdgeHandleReauthModal', async () => {
    await act(async () => {
      root.render(<EdgeHandleReauthModal />)
    })

    const onRetry = jest.fn(async () => {})
    await act(async () => {
      openEdgeHandleReauthModal({
        repoId: 'edge_repo_1',
        repoName: 'smoke-repo',
        mode: 'readwrite',
        reason: 'RESOURCE_UNRESOLVED: Directory handle not found.',
        onRetry,
      })
      await Promise.resolve()
    })

    expect(host.textContent).toContain('git.page.handleMissingTitle')
    const buttons = [...host.querySelectorAll('button')]
    const pickBtn = buttons.find((b) => b.textContent?.includes('git.page.guidePickWorkspaceOrRepo'))
    expect(pickBtn).toBeDefined()

    await act(async () => {
      pickBtn?.click()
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

  it('lets user switch back from EdgeGitAuthModal token dialog to OAuth when canSwitchToOAuth is true', async () => {
    await act(async () => {
      root.render(<EdgeGitAuthModal />)
    })

    const pendingPromise = requestEdgeGitAuth({
      id: 'switch-test',
      mode: 'local',
      protocol: 'https',
      operation: 'fetch',
      remoteName: 'origin',
      remoteUrl: 'https://git.inshopline.com/org/repo.git',
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      defaultUsername: 'git',
      isRetry: false,
      canSwitchToOAuth: true,
    })

    await act(async () => {
      await Promise.resolve()
    })

    const dialog = host.querySelector('[role="dialog"]')
    const switchBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes('git.mr.tokenSwitchOAuthBtn'))
    expect(switchBtn).toBeTruthy()
    await act(async () => {
      switchBtn?.click()
    })
    await expect(pendingPromise).resolves.toEqual({ cancelled: true, switchToOAuth: true })
  })

  it('remembers username + PAT via ApiKeyInput in EdgeGitAuthModal, disables revoke until authorized, and requires confirm to revoke & clear', async () => {
    const onRevoke = jest.fn(async () => true)
    globalThis.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        return { ok: true, json: async () => ({ ok: true, removed: true }) }
      }
      return { ok: true, json: async () => ({ ok: true, hasSavedToken: true, username: 'saved-pat-user' }) }
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <ConfirmProvider>
          <EdgeGitAuthModal />
        </ConfirmProvider>
      )
    })

    const pendingPromise = requestEdgeGitAuth({
      id: 'remember-pat-test',
      mode: 'local',
      protocol: 'https',
      operation: 'fetch',
      remoteName: 'origin',
      remoteUrl: 'https://git.inshopline.com/org/repo.git',
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      defaultUsername: 'git',
      isRetry: false,
      canSwitchToOAuth: true,
    })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const dialog = host.querySelector('[role="dialog"]')
    const userInput = dialog?.querySelector<HTMLInputElement>('#edge-git-auth-username')
    const tokenInput = dialog?.querySelector<HTMLInputElement>('#edge-git-auth-token')
    expect(userInput?.value).toBe('saved-pat-user')
    expect(tokenInput?.value).toBe('••••••••')

    const unauthButtons = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('form button') ?? [])
    expect(unauthButtons.find((b) => b.textContent?.includes('git.mr.revokeAction'))).toBeUndefined()
    expect(unauthButtons.find((b) => b.textContent?.includes('git.mr.tokenSwitchOAuthBtn'))?.disabled).toBe(false)

    await act(async () => {
      tokenInput?.focus()
    })
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(userInput, 'custom-user')
      userInput?.dispatchEvent(new Event('change', { bubbles: true }))
      setter?.call(tokenInput, 'glpat-new-secret')
      tokenInput?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await expect(pendingPromise).resolves.toMatchObject({
      cancelled: false,
      username: 'custom-user',
      password: 'glpat-new-secret',
      remember: true,
    })
    expect(localStorage.getItem('yggit.git.auth.username:git.inshopline.com')).toBe('custom-user')

    const lockedPromise = requestEdgeGitAuth({
      id: 'locked-pat-test',
      mode: 'local',
      protocol: 'https',
      operation: 'fetch',
      remoteName: 'origin',
      remoteUrl: 'https://git.inshopline.com/org/repo.git',
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      defaultUsername: 'git',
      isRetry: false,
      canSwitchToOAuth: true,
      authorized: true,
      onRevoke,
    })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const lockedDialog = host.querySelector('[role="dialog"]')
    expect(lockedDialog?.querySelector('p')?.textContent).toBe('git.operations.edgeAuthHttpsDesc')
    expect(lockedDialog?.querySelector<HTMLInputElement>('#edge-git-auth-username')?.disabled).toBe(true)
    expect(lockedDialog?.querySelector<HTMLInputElement>('#edge-git-auth-token')?.disabled).toBe(true)
    const lockedButtons = Array.from(lockedDialog?.querySelectorAll<HTMLButtonElement>('form button') ?? [])
    const lockedRevokeBtn = lockedButtons.find((b) => b.textContent?.includes('git.mr.revokeAction'))
    const lockedSwitchBtn = lockedButtons.find((b) => b.textContent?.includes('git.mr.tokenSwitchOAuthBtn'))
    const lockedSubmitBtn = lockedButtons.find((b) => b.textContent?.includes('git.operations.edgeAuthSubmit'))
    expect(lockedRevokeBtn?.disabled).toBe(false)
    expect(lockedSwitchBtn?.disabled).toBe(true)
    expect(lockedSubmitBtn?.disabled).toBe(true)

    await act(async () => {
      lockedRevokeBtn?.click()
    })
    const cancelBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === 'common.cancel')
    expect(cancelBtn).toBeTruthy()
    await act(async () => {
      cancelBtn?.click()
    })
    expect(onRevoke).not.toHaveBeenCalled()

    await act(async () => {
      lockedRevokeBtn?.click()
    })
    const confirmBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === 'git.mr.revokeConfirmBtn')
    expect(confirmBtn).toBeTruthy()
    await act(async () => {
      confirmBtn?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onRevoke).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('yggit.git.auth.username:git.inshopline.com')).toBeNull()
    expect(lockedDialog?.querySelector<HTMLInputElement>('#edge-git-auth-username')?.value).toBe('')
    expect(lockedDialog?.querySelector<HTMLInputElement>('#edge-git-auth-token')?.value).toBe('')
    expect(lockedDialog?.querySelector<HTMLInputElement>('#edge-git-auth-username')?.disabled).toBe(false)
    expect(lockedSwitchBtn?.disabled).toBe(false)
    expect(lockedSubmitBtn?.disabled).toBe(false)
    expect(Array.from(lockedDialog?.querySelectorAll<HTMLButtonElement>('form button') ?? []).find((b) => b.textContent?.includes('git.mr.revokeAction'))).toBeUndefined()

    await act(async () => {
      lockedSwitchBtn?.click()
    })
    await expect(lockedPromise).resolves.toEqual({ cancelled: true, switchToOAuth: true })
  })
})
