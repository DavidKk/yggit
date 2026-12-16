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

  it('collects reachable branch commits without queue shift regressions or false slash-prefix collisions', () => {
    const commits = sampleCommits()
    expect(Array.from(getBranchCommitHashes('feature/demo', commits))).toEqual(['f1', 'c0'])
    expect(Array.from(getBranchCommitHashes('main', commits))).toEqual(['c2', 'c1', 'c0'])

    const pagedCommits: GitCommit[] = [
      { hash: 'a1', short: 'a1', parents: ['unloaded-base'], refs: ['HEAD -> feat/JZY-3420/demo'], author: 'Dev', date: '2026-12-03', subject: 'feat' },
      { hash: 'b1', short: 'b1', parents: ['other-base'], refs: ['origin/merge/JZY-3420/demo'], author: 'Dev', date: '2026-12-02', subject: 'merge' },
    ]
    expect(Array.from(getBranchCommitHashes('feat/JZY-3420/demo', pagedCommits, ['origin']))).toEqual(['a1', 'unloaded-base'])
  })

  it('highlights the hovered branch lines and dims unrelated branch strokes & connectors semi-transparently like nodes without re-rendering parent wrappers', async () => {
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

      const strokePaths = () => Array.from(host.querySelectorAll<SVGPathElement>('svg g[stroke-linecap="round"] path'))
      const edgePathsBefore = strokePaths()
      expect(edgePathsBefore.length).toBeGreaterThan(0)
      expect(edgePathsBefore.every((p) => p.getAttribute('opacity') === '1')).toBe(true)

      await act(async () => {
        scheduleBranchHoverPreview('feature/demo', 1000)
        jest.advanceTimersByTime(1000)
      })

      expect(parentRenders).toBe(1)
      expect(host.querySelector('[data-git-commit-hash="c2"]')!.className).toContain('opacity-25')
      expect(host.querySelector('[data-git-commit-hash="f1"]')!.className).not.toContain('opacity-25')

      // Hovered branch strokes (f1 -> c0) stay full opacity ("1"), while unrelated branch strokes dim semi-transparently ("0.25") matching nodes
      const edgePathsDuring = strokePaths()
      const activeEdges = edgePathsDuring.filter((p) => p.getAttribute('opacity') === '1')
      const dimmedEdges = edgePathsDuring.filter((p) => p.getAttribute('opacity') === '0.25')
      expect(activeEdges.length).toBeGreaterThan(0)
      expect(dimmedEdges.length).toBeGreaterThan(0)
      expect(edgePathsDuring.some((p) => p.getAttribute('opacity') === '0')).toBe(false)
      for (const edge of activeEdges) {
        expect(edge.getAttribute('data-git-edge-child')).toBe('f1')
        expect(edge.getAttribute('data-git-edge-parent')).toBe('c0')
      }

      // Both badge connector lines remain rendered, with the non-hovered main branch connector dimmed semi-transparently
      const badgeLines = Array.from(host.querySelectorAll('[data-git-graph-pan] svg > line'))
      expect(badgeLines.length).toBe(2)
      expect(badgeLines.some((line) => line.getAttribute('stroke-opacity') === '0.18')).toBe(true)
      expect(badgeLines.some((line) => Number(line.getAttribute('stroke-opacity')) >= 0.7)).toBe(true)

      await act(async () => {
        clearBranchHoverPreview()
      })
      expect(host.querySelector('[data-git-commit-hash="c2"]')!.className).not.toContain('opacity-25')
      const edgePathsAfter = strokePaths()
      expect(edgePathsAfter.every((p) => p.getAttribute('opacity') === '1')).toBe(true)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
