/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CommitSearchFallbackEmpty } from '@/components/git/commit-panel/CommitSearchFallbackEmpty'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import type { GitFileChange } from '@/lib/git/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockReadCommitDiff = jest.fn()

jest.mock('@/lib/git/driver', () => ({
  getGitDriver: () => ({
    readCommitDiff: (...args: unknown[]) => mockReadCommitDiff(...args),
  }),
}))

describe('CommitSearchFallbackEmpty', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    jest.useFakeTimers()
    mockReadCommitDiff.mockReset()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    jest.useRealTimers()
  })

  it('lazily probes all repository files after debounce and triggers explicit switch on file click', async () => {
    const allRepoFiles: GitFileChange[] = [
      { path: 'storespeed/boot.go', oldPath: '', status: ' ' },
      { path: 'README.md', oldPath: '', status: ' ' },
    ]
    mockReadCommitDiff.mockResolvedValueOnce({ files: allRepoFiles })

    const onAllFilesLoaded = jest.fn()
    const onSelectFromAllFiles = jest.fn()
    const onSwitchToAllFiles = jest.fn()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <CommitSearchFallbackEmpty
            repo="/repos/admin"
            commitHash="ce842e7"
            query="storespeed/boot.go"
            canFallbackAllFiles
            allFiles={null}
            onAllFilesLoaded={onAllFilesLoaded}
            onSelectFromAllFiles={onSelectFromAllFiles}
            onSwitchToAllFiles={onSwitchToAllFiles}
            fallbackTitle="无匹配"
            fallbackMessage="换个关键词"
          />
        </LocaleProvider>
      )
    })

    expect(mockReadCommitDiff).not.toHaveBeenCalled()

    await act(async () => {
      jest.advanceTimersByTime(220)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mockReadCommitDiff).toHaveBeenCalledWith({ repo: '/repos/admin', hash: 'ce842e7', tree: true, all: true })
    expect(onAllFilesLoaded).toHaveBeenCalledWith(allRepoFiles)

    // Re-render with loaded allFiles
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <CommitSearchFallbackEmpty
            repo="/repos/admin"
            commitHash="ce842e7"
            query="storespeed/boot.go"
            canFallbackAllFiles
            allFiles={allRepoFiles}
            onAllFilesLoaded={onAllFilesLoaded}
            onSelectFromAllFiles={onSelectFromAllFiles}
            onSwitchToAllFiles={onSwitchToAllFiles}
            fallbackTitle="无匹配"
            fallbackMessage="换个关键词"
          />
        </LocaleProvider>
      )
    })

    expect(host.querySelector('[data-testid="commit-search-fallback-results"]')).not.toBeNull()
    expect(host.textContent).toContain('本次变更中未找到匹配文件')
    expect(host.textContent).toContain('来自全部文件（未变更 · 1）')
    expect(host.textContent).toContain('boot.go')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="commit-search-fallback-item"]')!.click()
      host.querySelector<HTMLButtonElement>('[data-testid="commit-search-switch-all-btn"]')!.click()
    })

    expect(onSelectFromAllFiles).toHaveBeenCalledWith('storespeed/boot.go', ' ')
    expect(onSwitchToAllFiles).toHaveBeenCalledTimes(1)
  })

  it('shows standard empty state when allFiles also has zero matches', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <CommitSearchFallbackEmpty
            repo="/repos/admin"
            commitHash="ce842e7"
            query="does-not-exist.go"
            canFallbackAllFiles
            allFiles={[{ path: 'storespeed/boot.go', oldPath: '', status: ' ' }]}
            onAllFilesLoaded={jest.fn()}
            onSelectFromAllFiles={jest.fn()}
            onSwitchToAllFiles={jest.fn()}
            fallbackTitle="无匹配"
            fallbackMessage="换个关键词"
          />
        </LocaleProvider>
      )
    })

    expect(host.querySelector('[data-testid="commit-search-fallback-results"]')).toBeNull()
    expect(host.textContent).toContain('无匹配')
  })
})
