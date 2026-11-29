/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GraphNodesOverlay } from '@/components/git/graph/GraphNodesOverlay'
import { graphScene } from '@/lib/git/graph-scene'
import type { GitCommit } from '@/lib/git/types'

const authorAvatarUrl = 'https://avatars.githubusercontent.com/u/123?v=4&s=32'
const firstCommit: GitCommit = {
  hash: 'abcdef1',
  short: 'abcdef1',
  parents: [],
  author: 'Remote Author',
  date: '2026-11-28T00:00:00Z',
  refs: [],
  subject: 'Add avatar support',
  authorAvatarUrl,
}

let host: HTMLDivElement
let root: Root
const select = jest.fn()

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

async function render(commit: GitCommit) {
  await act(async () =>
    root.render(
      <GraphNodesOverlay
        graphScrollRef={null}
        syncGraphEdge={jest.fn()}
        contentWidth={160}
        scene={graphScene([commit], null, [])}
        commits={[commit]}
        isSpotlightActive={false}
        isHoverBranchActive={false}
        isBranchActive={false}
        branchHashes={null}
        remoteNames={[]}
        branchAt={new Map()}
        contextMenu={null}
        hoveredHash={null}
        checkedOut={new Set()}
        headIndex={0}
        visibleStashes={[]}
        isScrollingRef={{ current: false }}
        hoveredNode={null}
        setHoveredHash={jest.fn()}
        setHoveredNode={jest.fn()}
        setContextMenu={jest.fn()}
        onSelect={select}
        locale="en"
        t={() => ''}
      />
    )
  )
  return host.querySelector<HTMLElement>('[data-git-graph-dot]')!
}

it('replaces initials after the remote avatar loads and preserves node selection', async () => {
  const node = await render(firstCommit)
  const avatar = node.querySelector('img')!
  expect(node.textContent).toBe('RA')
  expect(avatar.getAttribute('src')).toBe(authorAvatarUrl)
  expect(avatar.getAttribute('referrerpolicy')).toBe('no-referrer')
  await act(async () => {
    avatar.dispatchEvent(new Event('load'))
    node.click()
  })
  expect(node.textContent).toBe('')
  expect(avatar.style.opacity).toBe('1')
  expect(node.getAttribute('aria-label')).toBe('Remote Author')
  expect(select).toHaveBeenCalledWith(firstCommit)
})

it('shows initials when the avatar is unavailable and retries a changed URL', async () => {
  const node = await render(firstCommit)
  await act(async () => {
    node.querySelector('img')!.dispatchEvent(new Event('error'))
  })
  expect(node.textContent).toBe('RA')
  expect(node.querySelector('img')).toBeNull()

  const nextUrl = 'https://avatars.githubusercontent.com/u/456?v=4&s=32'
  await render({ ...firstCommit, authorAvatarUrl: nextUrl })
  expect(node.querySelector('img')?.getAttribute('src')).toBe(nextUrl)

  await render({ ...firstCommit, authorAvatarUrl: undefined })
  expect(node.querySelector('img')).toBeNull()
  expect(node.textContent).toBe('RA')
})

it('shows already-cached images immediately when img.complete is true on mount', async () => {
  const originalComplete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete')
  const originalWidth = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth')
  Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true })
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 32 })
  try {
    const node = await render({ ...firstCommit, hash: 'cached-1', authorAvatarUrl: 'https://avatars.githubusercontent.com/u/789?v=4&s=32' })
    const avatar = node.querySelector('img')!
    expect(avatar).not.toBeNull()
    expect(avatar.style.opacity).toBe('1')
    expect(node.textContent).toBe('')
  } finally {
    if (originalComplete) Object.defineProperty(HTMLImageElement.prototype, 'complete', originalComplete)
    if (originalWidth) Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', originalWidth)
  }
})
