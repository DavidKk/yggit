/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { EdgeFolderPickerDemo, extractSharedLinkTargetFromLocation } from '@/components/git/EdgeFolderPickerDemo'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockCopyToClipboard = jest.fn<Promise<boolean>, [string]>()
const mockNotifySuccess = jest.fn()
const mockNotifyError = jest.fn()

jest.mock('@/lib/clipboard', () => ({
  copyToClipboard: (text: string) => mockCopyToClipboard(text),
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({
    success: mockNotifySuccess,
    error: mockNotifyError,
    info: jest.fn(),
    warning: jest.fn(),
  }),
}))

describe('EdgeFolderPickerDemo', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    jest.useFakeTimers()
    mockCopyToClipboard.mockReset()
    mockNotifySuccess.mockReset()
    mockNotifyError.mockReset()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    jest.useRealTimers()
    window.history.replaceState({}, '', '/')
  })

  it('extracts shared commit target details from the browser URL', () => {
    window.history.replaceState(
      {},
      '',
      '/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/ce842e7172f994cc5c1bb7163ae2820f58b9d334?file=storespeed%2Fboot.go&view=diff&remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fwebsite%2Fbackend%2Fadmin.git'
    )

    const target = extractSharedLinkTargetFromLocation()
    expect(target).toEqual({
      repoName: 'admin',
      repoKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
      remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
      commitHash: 'ce842e7172f994cc5c1bb7163ae2820f58b9d334',
      filePath: 'storespeed/boot.go',
      viewMode: 'diff',
    })
  })

  it('auto-cycles through button click, workspace pick, and browser allow with dynamic repo details', async () => {
    mockCopyToClipboard.mockResolvedValueOnce(true)
    const remoteUrl = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <EdgeFolderPickerDemo targetRepoName="admin" commitHash="ce842e7172f994cc5c1bb7163ae2820f58b9d334" filePath="storespeed/boot.go" remoteUrl={remoteUrl} />
        </LocaleProvider>
      )
    })

    // Phase 0: button click scene mirrors the shared target action button.
    expect(host.querySelector('[data-testid="edge-guide-scene-0"]')).not.toBeNull()
    expect(host.textContent).toContain('admin')

    // Sub-phase advances to click pulse.
    await act(async () => {
      jest.advanceTimersByTime(950)
    })
    expect(host.querySelector('[data-testid="edge-folder-picker-demo"]')?.getAttribute('data-subphase')).toBe('click')

    // Phase 1: workspace root folder picker scene.
    await act(async () => {
      jest.advanceTimersByTime(1700)
    })
    expect(host.querySelector('[data-testid="edge-guide-scene-1"]')).not.toBeNull()
    expect(host.textContent).toContain('~/Develop')
    expect(host.textContent).toContain('admin')

    // Phase 2: browser Allow prompt + target commit/file ready preview.
    await act(async () => {
      jest.advanceTimersByTime(2600)
    })
    expect(host.querySelector('[data-testid="edge-guide-scene-2"]')).not.toBeNull()
    expect(host.textContent).toContain('ce842e7')
    expect(host.textContent).toContain('boot.go')

    // Loops smoothly back to Phase 0.
    await act(async () => {
      jest.advanceTimersByTime(2600)
    })
    expect(host.querySelector('[data-testid="edge-guide-scene-0"]')).not.toBeNull()

    // Copy git clone fallback command.
    const copyBtn = host.querySelector<HTMLButtonElement>('[data-testid="edge-guide-copy-clone"]')
    expect(copyBtn).not.toBeNull()
    await act(async () => {
      copyBtn?.click()
      await Promise.resolve()
    })
    expect(mockCopyToClipboard).toHaveBeenCalledWith(`git clone ${remoteUrl}`)
    expect(mockNotifySuccess).toHaveBeenCalledTimes(1)
  })

  it('shows the re-authorize button label inside step 1 when isReauth is true', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en">
          <EdgeFolderPickerDemo targetRepoName="admin" isReauth compact />
        </LocaleProvider>
      )
    })

    expect(host.querySelector('[data-testid="edge-guide-scene-0"]')).not.toBeNull()
    expect(host.textContent).toContain('Re-authorize')
    expect(host.textContent).toContain('Click "Re-authorize"')
  })
})
