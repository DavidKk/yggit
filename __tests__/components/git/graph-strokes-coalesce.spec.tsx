/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { GraphStrokes } from '@/components/git/graph/GraphPrimitives'
import { graphScene, ROW } from '@/lib/git/graph-scene'
import type { GitCommit } from '@/lib/git/types'

function buildCommits(): GitCommit[] {
  return [
    { hash: 'c5', short: 'c5', parents: ['c4'], refs: ['HEAD -> main'], author: 'Dev', date: '2026-12-05', subject: 'c5' },
    { hash: 'c4', short: 'c4', parents: ['c3'], refs: [], author: 'Dev', date: '2026-12-04', subject: 'c4' },
    { hash: 'c3', short: 'c3', parents: ['c2'], refs: [], author: 'Dev', date: '2026-12-03', subject: 'c3' },
    { hash: 'c2', short: 'c2', parents: ['c1'], refs: [], author: 'Dev', date: '2026-12-02', subject: 'c2' },
    { hash: 'c1', short: 'c1', parents: [], refs: [], author: 'Dev', date: '2026-12-01', subject: 'c1' },
  ]
}

describe('GraphStrokes SVG flattening & coalescing', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  it('coalesces contiguous straight same-lane rails and drops per-stroke <g> wrappers', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const scene = graphScene(buildCommits(), null, [])

    try {
      await act(async () => {
        root.render(
          <svg>
            <GraphStrokes strokes={scene.strokes} />
          </svg>
        )
      })

      // Single outer <g> wrapper with a single coalesced <path> spanning the linear trunk
      expect(host.querySelectorAll('g')).toHaveLength(1)
      const paths = host.querySelectorAll('path')
      expect(paths).toHaveLength(1)
      expect(paths[0].getAttribute('d')).toContain(`L ${scene.strokes[0].x1} ${4 * ROW + ROW / 2}`)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('splits coalesced runs cleanly when partial lineage highlighting is active', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const scene = graphScene(buildCommits(), null, [])

    try {
      await act(async () => {
        root.render(
          <svg>
            <GraphStrokes strokes={scene.strokes} lineageHashes={new Set(['c5', 'c4', 'c3'])} />
          </svg>
        )
      })

      const paths = Array.from(host.querySelectorAll('path'))
      expect(paths).toHaveLength(2)
      expect(paths.map((p) => p.getAttribute('opacity'))).toEqual(['1', '0.18'])
      expect(paths[0].getAttribute('data-git-edge-highlighted')).toBe('true')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
