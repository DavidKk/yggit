/** @jest-environment jsdom */
import React, { act, memo } from 'react'
import { createRoot } from 'react-dom/client'

import { GitGraph } from '@/components/git/GitGraph'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { clearBranchHoverPreview, scheduleBranchHoverPreview } from '@/lib/git/branch-hover-store'
import { getBranchCommitHashes } from '@/lib/git/topology'
import type { GitCommit } from '@/lib/git/types'

function sampleCommits(): GitCommit[] {
  return [
    { hash: 'c2', short: 'c2', parents: ['c1'], refs: ['HEAD -> main'], author: 'Dev', date: '2026-12-02', subject: 'main tip' },
    { hash: 'f1', short: 'f1', parents: ['c0'], refs: ['feature/demo'], author: 'Dev', date: '2026-12-01', subject: 'feature work' },
    { hash: 'c1', short: 'c1', parents: ['c0'], refs: [], author: 'Dev', date: '2026-11-30', subject: 'main mid' },
    { hash: 'c0', short: 'c0', parents: [], refs: [], author: 'Dev', date: '2026-11-29', subject: 'root' },
  ]
}

describe('branch hover isolation & topology traversal', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    jest.useFakeTimers()
    clearBranchHoverPreview()
  })

  afterEach(() => {
    clearBranchHoverPreview()
    jest.useRealTimers()
  })

  it('collects reachable branch commits without queue shift regressions', () => {
    const commits = sampleCommits()
    expect(Array.from(getBranchCommitHashes('feature/demo', commits))).toEqual(['f1', 'c0'])
    expect(Array.from(getBranchCommitHashes('main', commits))).toEqual(['c2', 'c1', 'c0'])
  })

  it('highlights branch lineage in GitGraph without re-rendering parent wrappers', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    let parentRenders = 0
    const commits = sampleCommits()

    const MemoGraph = memo(function MemoGraph() {
      return (
        <NotificationProvider>
          <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" currentBranch="main" />
        </NotificationProvider>
      )
    })

    function ParentShell() {
      parentRenders += 1
      return <MemoGraph />
    }

    try {
      await act(async () => {
        root.render(<ParentShell />)
      })
      expect(parentRenders).toBe(1)

      const mainRow = host.querySelector('[data-git-commit-hash="c2"]')!
      expect(mainRow.className).not.toContain('opacity-25')

      await act(async () => {
        scheduleBranchHoverPreview('feature/demo', 1000)
        jest.advanceTimersByTime(1000)
      })

      expect(parentRenders).toBe(1)
      expect(host.querySelector('[data-git-commit-hash="c2"]')!.className).toContain('opacity-25')
      expect(host.querySelector('[data-git-commit-hash="f1"]')!.className).not.toContain('opacity-25')

      await act(async () => {
        clearBranchHoverPreview()
      })
      expect(host.querySelector('[data-git-commit-hash="c2"]')!.className).not.toContain('opacity-25')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
