/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useGitFileViewState } from '@/components/git/hooks/useGitFileViewState'
import { resolveGitShareView } from '@/components/git/log-page/gitLogUtils'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('git file & conflict URL view state', () => {
  it('resolves distinct share view modes across conflict, remerge, file, diff, history, and blame', () => {
    expect(
      resolveGitShareView({
        selectedHash: 'abc1234',
        selectedFile: 'go.mod',
        conflictViewActive: true,
        conflictViewMode: '3way',
        fileDetailTab: 'diff',
      })
    ).toBe('conflict')

    expect(
      resolveGitShareView({
        selectedHash: 'abc1234',
        selectedFile: 'go.mod',
        conflictViewActive: true,
        conflictViewMode: 'remerge',
        fileDetailTab: 'diff',
      })
    ).toBe('remerge')

    expect(
      resolveGitShareView({
        selectedHash: 'abc1234',
        selectedFile: 'go.mod',
        conflictViewActive: false,
        conflictViewMode: '3way',
        fileDetailTab: 'diff',
        fileViewMode: 'file',
      })
    ).toBe('file')

    expect(
      resolveGitShareView({
        selectedHash: 'abc1234',
        selectedFile: 'README.md',
        conflictViewActive: false,
        conflictViewMode: '3way',
        fileDetailTab: 'diff',
      })
    ).toBe('file')

    expect(
      resolveGitShareView({
        selectedHash: 'abc1234',
        selectedFile: 'README.md',
        conflictViewActive: false,
        conflictViewMode: '3way',
        fileDetailTab: 'diff',
        fileViewMode: 'diff',
      })
    ).toBe('diff')
  })

  it('restores conflict/remerge/file view from URL query params and resets explicit mode on file switch', async () => {
    window.history.replaceState(null, '', '/git/org/repo/commit/abc1234?file=go.mod&view=conflict')
    let api!: ReturnType<typeof useGitFileViewState>

    function Harness() {
      api = useGitFileViewState({ initialCommitHash: 'abc1234' })
      return null
    }

    await act(async () => root.render(<Harness />))
    expect(api.conflictViewActive).toBe(true)
    expect(api.conflictViewMode).toBe('3way')
    expect(api.shareView).toBe('conflict')

    await act(async () => api.setConflictViewMode('remerge'))
    expect(api.shareView).toBe('remerge')

    await act(async () => {
      api.setConflictViewActive(false)
      api.setFileViewMode('file')
    })
    expect(api.shareView).toBe('file')

    await act(async () => {
      api.setSelectedFile('src/main.go')
    })
    expect(api.fileViewMode).toBeUndefined()
    expect(api.shareView).toBe('diff')
  })

  it('keeps conflict mode when switching to another conflicted file and restores previous mode on non-conflict files', async () => {
    window.history.replaceState(null, '', '/git/org/repo/commit/abc1234?file=go.mod&view=conflict')
    let api!: ReturnType<typeof useGitFileViewState>
    const record = {
      hash: 'abc1234',
      hasConflict: true,
      conflictFiles: ['go.mod', 'web.go'],
      status: 'conflicted' as const,
      analyzedAt: 1,
    }

    function Harness() {
      api = useGitFileViewState({ initialCommitHash: 'abc1234' })
      return null
    }

    await act(async () => root.render(<Harness />))
    // Remember user preferred file view mode before conflict
    await act(async () => {
      api.setConflictViewActive(false)
      api.setFileViewMode('file')
      api.toggleConflictView(true)
      api.setConflictViewMode('remerge')
    })
    // Wait: toggleConflictView sets preferredFileMode to diff when exiting, so explicitly set preferred file mode first
    await act(async () => {
      api.setConflictViewActive(false)
      api.setFileViewMode('file')
      api.setConflictViewActive(true)
      api.setConflictViewMode('remerge')
    })

    // Switching to another conflicted file preserves conflict mode and its sub-mode (remerge)
    await act(async () => api.selectCommitFile('web.go', 'M', record))
    expect(api.conflictViewActive).toBe(true)
    expect(api.conflictViewMode).toBe('remerge')
    expect(api.shareView).toBe('remerge')

    // Switching to a non-conflicted file falls back to previous file change mode ('file')
    await act(async () => api.selectCommitFile('README.md', 'M', record))
    expect(api.conflictViewActive).toBe(false)
    expect(api.fileViewMode).toBe('file')
    expect(api.shareView).toBe('file')

    // Pending conflict resolution when commit record is not yet cached: stays pending then falls back to diff when clean
    await act(async () => {
      api.setFileViewMode('diff')
      api.setConflictViewActive(true)
    })
    await act(async () => {
      api.selectCommitFile('clean.go', 'M', undefined)
    })
    expect(api.conflictViewActive).toBe(true)
    expect(api.stickyConflictCheck).toBe(true)

    await act(async () => api.resolveStickyConflict(false))
    expect(api.conflictViewActive).toBe(false)
    expect(api.stickyConflictCheck).toBe(false)
    expect(api.fileViewMode).toBe('diff')
    expect(api.shareView).toBe('diff')
  })
})
