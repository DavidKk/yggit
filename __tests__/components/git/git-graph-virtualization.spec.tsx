/** @jest-environment jsdom */
import React, { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'

import { GitGraph } from '@/components/git/GitGraph'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ROW } from '@/lib/git/graph-scene'
import type { GitCommit } from '@/lib/git/types'

function buildLinearCommits(count: number): GitCommit[] {
  return Array.from({ length: count }, (_, index) => {
    const hash = `commit-${index}`
    const nextHash = index + 1 < count ? `commit-${index + 1}` : undefined
    return {
      hash,
      short: `c${index}`,
      parents: nextHash ? [nextHash] : [],
      refs: index === 0 ? ['HEAD -> main'] : index % 15 === 0 ? [`origin/branch-${index}`] : [],
      author: 'Developer',
      date: '2026-12-02T00:00:00Z',
      subject: `Subject ${index}`,
    }
  })
}

describe('GitGraph virtualization', () => {
  const originalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
  })

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver
  })

  it('mounts only rows and dots near the viewport while preserving segment height', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const commits = buildLinearCommits(200)
    const scrollRef = createRef<HTMLDivElement>()

    try {
      await act(async () => {
        root.render(
          <NotificationProvider>
            <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" scrollRef={scrollRef} />
          </NotificationProvider>
        )
      })

      const scrollEl = scrollRef.current!
      expect(scrollEl).not.toBeNull()
      Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, value: ROW * 10 })

      await act(async () => {
        scrollEl.dispatchEvent(new Event('scroll'))
      })

      const ol = host.querySelector('ol')!
      expect(ol.style.height).toBe(`${200 * ROW}px`)

      const mountedRows = host.querySelectorAll('.git-commit-row')
      const mountedDots = host.querySelectorAll('[data-git-graph-dot]')
      expect(mountedRows.length).toBeGreaterThan(10)
      expect(mountedRows.length).toBeLessThan(60)
      expect(mountedDots.length).toBe(mountedRows.length)
      expect(host.querySelector('[data-git-commit-hash="commit-0"]')).not.toBeNull()
      expect(host.querySelector('[data-git-commit-hash="commit-150"]')).toBeNull()

      await act(async () => {
        scrollEl.scrollTop = 150 * ROW
        scrollEl.dispatchEvent(new Event('scroll'))
      })

      expect(host.querySelector('[data-git-commit-hash="commit-150"]')).not.toBeNull()
      expect(host.querySelector('[data-git-commit-hash="commit-0"]')).toBeNull()
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('reveals and mounts offscreen targets when focusRequest updates', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const commits = buildLinearCommits(200)
    const scrollRef = createRef<HTMLDivElement>()

    try {
      await act(async () => {
        root.render(
          <NotificationProvider>
            <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" scrollRef={scrollRef} focusRequest={null} />
          </NotificationProvider>
        )
      })

      Object.defineProperty(scrollRef.current!, 'clientHeight', { configurable: true, value: ROW * 10 })
      expect(host.querySelector('[data-git-commit-hash="commit-175"]')).toBeNull()

      await act(async () => {
        root.render(
          <NotificationProvider>
            <GitGraph commits={commits} worktree={null} remoteNames={['origin']} highlight="main" scrollRef={scrollRef} focusRequest={{ hash: 'commit-175' }} />
          </NotificationProvider>
        )
      })

      expect(host.querySelector('[data-git-commit-hash="commit-175"]')).not.toBeNull()
      expect(scrollRef.current!.scrollTop).toBeGreaterThan(100 * ROW)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
