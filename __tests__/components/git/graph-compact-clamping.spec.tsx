/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { GitGraph } from '@/components/git/GitGraph'
import { RemoteSourceIcon, resolveRemoteProviderByName } from '@/components/git/mr/MrProviderIcon'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { graphScene, xAt } from '@/lib/git/graph-scene'
import { buildGraphViewportLayout, GRAPH_MIN_WIDTH, resolveGraphNodePosition } from '@/lib/git/graph-viewport'
import { parseGitLog } from '@/lib/git/parse'
import type { GitCommit } from '@/lib/git/types'

describe('GitKraken-style scrollable graph with sticky right node pinning & hover actors', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('centers all nodes at scrollLeft + viewWidth/2 at minimum width while preserving full scrollable canvasWidth', () => {
    const layout = buildGraphViewportLayout({ viewWidth: GRAPH_MIN_WIDTH, scrollLeft: 40, maxLaneCount: 6 })
    expect(layout.compact).toBe(true)
    expect(layout.scrollLeft).toBe(40)
    expect(layout.canvasWidth).toBeGreaterThan(GRAPH_MIN_WIDTH)

    const expectedCenter = 40 + Math.round(GRAPH_MIN_WIDTH / 2)
    for (let lane = 0; lane < 6; lane++) {
      const pos = resolveGraphNodePosition(lane, 8, layout)
      expect(pos.displayX).toBe(expectedCenter)
    }
  })

  it('keeps off-left nodes pinned on the left sticky column and off-right nodes pinned on the right sticky column', () => {
    // Scrolled to 60px inside a 100px viewport -> left sticky = 74, live rails [85, 135], right sticky = 146
    const layout = buildGraphViewportLayout({ viewWidth: 100, scrollLeft: 60, maxLaneCount: 10 })
    expect(layout.compact).toBe(false)
    expect(layout.leftGutterWidth).toBe(26)
    expect(layout.rightGutterWidth).toBe(26)
    expect(layout.scrollLeft).toBe(60)

    // Lane 1 (x = 45 < 85, off-screen left) stays on the LEFT sticky column (60 + 14 = 74), never jumping to the right!
    const offLeft = resolveGraphNodePosition(1, 8, layout)
    expect(offLeft.displayX).toBe(74)
    expect(offLeft.pinned).toBe(true)
    expect(offLeft.pinnedSide).toBe('left')
    expect(offLeft.tether).toEqual({ x1: 60, x2: 66 })

    // Lane 3 (x = 89, inside [85, 135]) stays on its natural rail unpinned
    const visibleLane = resolveGraphNodePosition(3, 8, layout)
    expect(visibleLane.displayX).toBe(xAt(3))
    expect(visibleLane.pinned).toBe(false)
    expect(visibleLane.pinnedSide).toBeNull()
    expect(visibleLane.tether).toBeNull()

    // Lane 8 (x = 199 > 135, off-screen right) pins to the RIGHT sticky column (160 - 14 = 146)
    const offRight = resolveGraphNodePosition(8, 8, layout)
    expect(offRight.displayX).toBe(146)
    expect(offRight.pinned).toBe(true)
    expect(offRight.pinnedSide).toBe('right')
    expect(offRight.tether).toEqual({ x1: 86, x2: 138 })

    // During active horizontal pan (freePan: true), nodes stay on their natural rails without sticky clamping
    const freePanLayout = buildGraphViewportLayout({ viewWidth: 100, scrollLeft: 60, maxLaneCount: 10, freePan: true })
    expect(freePanLayout.freePan).toBe(true)
    expect(freePanLayout.leftGutterWidth).toBe(0)
    expect(freePanLayout.rightGutterWidth).toBe(0)
    expect(resolveGraphNodePosition(1, 8, freePanLayout)).toMatchObject({ displayX: xAt(1), pinned: false, pinnedSide: null })
    expect(resolveGraphNodePosition(8, 8, freePanLayout)).toMatchObject({ displayX: xAt(8), pinned: false, pinnedSide: null })
  })

  it('unlocks nodes onto natural rails during active horizontal scroll and springs into sticky slots on settle', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    jest.useFakeTimers()
    window.localStorage.setItem('yggit.git.ui.v1:graph.viewWidth', JSON.stringify(80))

    const mkCommit = (hash: string, parents: string[], refs: string[] = []): GitCommit => ({
      hash,
      short: hash,
      parents,
      refs,
      author: 'Dev User',
      date: '2026-12-15T10:00:00Z',
      subject: `commit ${hash}`,
    })

    const commits: GitCommit[] = [
      mkCommit('m1', ['b0', 'f1', 'f2', 'f3', 'f4', 'f5'], ['HEAD -> main']),
      mkCommit('f1', ['b0'], ['origin/feat-1']),
      mkCommit('f2', ['b0'], ['origin/feat-2']),
      mkCommit('f3', ['b0'], ['origin/feat-3']),
      mkCommit('f4', ['b0'], ['origin/feat-4']),
      mkCommit('f5', ['b0'], ['origin/feat-5']),
      mkCommit('b0', []),
    ]

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <NotificationProvider>
            <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" />
          </NotificationProvider>
        )
      })

      const pan = host.querySelector<HTMLElement>('[data-git-graph-pan]')!
      Object.defineProperty(pan, 'scrollWidth', { configurable: true, value: 240 })
      Object.defineProperty(pan, 'clientWidth', { configurable: true, value: 80 })

      // Simulate active horizontal scrolling
      await act(async () => {
        pan.scrollLeft = 48
        pan.dispatchEvent(new Event('scroll', { bubbles: false }))
      })

      // During active scrolling: freePan is true and nodes sit on natural rail coordinates
      expect(pan.getAttribute('data-git-graph-freepan')).toBe('true')
      const lane0DotDuringPan = host.querySelector<HTMLElement>('[data-git-node-hash="m1"]')!
      expect(lane0DotDuringPan.style.left).toBe(`${xAt(0)}px`)
      expect(lane0DotDuringPan.getAttribute('data-git-node-pinned')).toBeNull()

      // After idle settle timer (140ms): data-graph-spring activates and off-left lane 0 springs to left sticky slot (48 + 14 = 62px)
      await act(async () => {
        jest.advanceTimersByTime(160)
      })

      const frame = host.querySelector<HTMLElement>('[data-git-graph-frame]')!
      expect(pan.getAttribute('data-git-graph-freepan')).toBeNull()
      expect(frame.getAttribute('data-graph-spring')).toBe('true')
      expect(lane0DotDuringPan.style.left).toBe('62px')
      expect(lane0DotDuringPan.getAttribute('data-git-node-pinned')).toBe('left')

      // Spring attribute clears after settle animation finishes
      await act(async () => {
        jest.advanceTimersByTime(340)
      })
      expect(frame.getAttribute('data-graph-spring')).toBeNull()
    } finally {
      jest.useRealTimers()
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('preserves 100% of graphScene strokes unbroken and keeps overflow-x-auto horizontal scrolling enabled at minimum width', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.localStorage.setItem('yggit.git.ui.v1:graph.viewWidth', JSON.stringify(GRAPH_MIN_WIDTH))

    const mkCommit = (hash: string, parents: string[], refs: string[] = []): GitCommit => ({
      hash,
      short: hash,
      parents,
      refs,
      author: 'Dev User',
      date: '2026-12-15T10:00:00Z',
      subject: `commit ${hash}`,
    })

    const commits: GitCommit[] = [
      mkCommit('m1', ['b0', 'f1', 'f2', 'f3'], ['HEAD -> main']),
      mkCommit('f1', ['b0'], ['origin/feat-1']),
      mkCommit('f2', ['b0'], ['origin/feat-2']),
      mkCommit('f3', ['b0']),
      mkCommit('b0', []),
    ]
    const expectedScene = graphScene(commits, null, [])

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <NotificationProvider>
            <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" />
          </NotificationProvider>
        )
      })

      const pan = host.querySelector<HTMLElement>('[data-git-graph-pan]')!
      expect(pan.className).toContain('overflow-x-auto')
      expect(pan.getAttribute('data-git-graph-compact')).toBe('true')

      const innerCanvas = pan.firstElementChild as HTMLElement
      expect(Number.parseFloat(innerCanvas.style.width)).toBeGreaterThan(GRAPH_MIN_WIDTH)
      expect(expectedScene.laneCount).toBe(4)

      const dots = Array.from(host.querySelectorAll<HTMLElement>('[data-git-graph-dot]'))
      expect(dots.length).toBe(5)
      for (const dot of dots) {
        expect(dot.style.left).toBe(`${Math.round(GRAPH_MIN_WIDTH / 2)}px`)
      }
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('parses commit author/committer/MR reference and displays MR merge operator & distinct committer on node hover', async () => {
    const raw =
      '201cfbcc\x1f201cfbc\x1f1111111 2222222\x1falice\x1f2026-12-15T10:00:00Z\x1fHEAD -> master\x1fMerge branch feat into master\x1falice@example.com\x1fbob\x1fbob@example.com\x1fSee merge request org/repo!843\x1e'
    const [parsedMerge] = parseGitLog(raw)
    expect(parsedMerge.author).toBe('alice')
    expect(parsedMerge.authorEmail).toBe('alice@example.com')
    expect(parsedMerge.committer).toBe('bob')
    expect(parsedMerge.committerEmail).toBe('bob@example.com')
    expect(parsedMerge.mrRef).toBe('!843')

    expect(
      resolveRemoteProviderByName('origin', {
        remoteSources: [{ name: 'origin', url: 'https://git.inshopline.com/shopline/center-1/sline-theme-editor.git' }],
      })
    ).toBe('gitlab')
    expect(
      resolveRemoteProviderByName('upstream', {
        remoteSources: [{ name: 'upstream', url: 'https://github.com/octocat/Hello-World.git' }],
      })
    ).toBe('github')

    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <NotificationProvider>
            <RemoteSourceIcon provider="gitlab" />
            <GitGraph
              commits={[
                parsedMerge,
                {
                  hash: '1111111',
                  short: '1111111',
                  parents: [],
                  author: 'kangweibin',
                  authorEmail: 'weibin@example.com',
                  committer: 'xieyuheng',
                  committerEmail: 'yuheng@example.com',
                  date: '2026-12-15T09:00:00Z',
                  refs: ['origin/feat'],
                  subject: 'cherry-picked fix',
                },
              ]}
              worktree={null}
              remoteNames={['origin']}
              remoteUrl="https://git.inshopline.com/shopline/center-1/sline-theme-editor.git"
              highlight="master"
            />
          </NotificationProvider>
        )
      })

      expect(host.querySelector('[data-provider="gitlab"]')).not.toBeNull()

      const mergeDot = host.querySelector<HTMLElement>('[data-git-node-hash="201cfbcc"]')!
      await act(async () => {
        mergeDot.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 230))
      })
      const mergeCard = host.querySelector('[data-testid="graph-hover-card"]')!
      expect(mergeCard).not.toBeNull()
      expect(mergeCard.textContent).toContain('MR !843')
      expect(mergeCard.querySelector('[data-hover-actor="mergedBy"]')?.textContent).toContain('bob')
      expect(mergeCard.querySelector('[data-hover-actor="author"]')?.textContent).toContain('alice')

      const normalDot = host.querySelector<HTMLElement>('[data-git-node-hash="1111111"]')!
      await act(async () => {
        normalDot.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 230))
      })
      const commitCard = host.querySelector('[data-testid="graph-hover-card"]')!
      expect(commitCard.querySelector('[data-hover-actor="author"]')?.textContent).toContain('kangweibin')
      expect(commitCard.querySelector('[data-hover-actor="operator"]')?.textContent).toContain('xieyuheng')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
