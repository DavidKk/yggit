/** @jest-environment jsdom */

import type { SpotlightProjectTarget } from '@/lib/agent/project-route-resolver'
import type { AgentChatMessage } from '@/lib/agent/types'
import { doesRepoMatchActive, resolveMessageSourceRepo, resolveSourceRepoProject } from '@/lib/git/message-source-repo'
import { measureUnobscuredScrollViewport } from '@/lib/git/unobscured-viewport'

function mockRect(rect: Partial<DOMRect>): DOMRect {
  const left = rect.left ?? 0
  const top = rect.top ?? 0
  const width = rect.width ?? (rect.right !== undefined ? rect.right - left : 0)
  const height = rect.height ?? (rect.bottom !== undefined ? rect.bottom - top : 0)
  return {
    left,
    top,
    width,
    height,
    right: rect.right ?? left + width,
    bottom: rect.bottom ?? top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

describe('message-source-repo & unobscured-viewport', () => {
  const projectLookup = new Map<string, SpotlightProjectTarget>([
    [
      'layout-design-editor',
      {
        id: 'proj-layout',
        name: 'layout-design-editor',
        localPath: '/Users/davidjones/Develop/sl/layout-design-editor',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/layout-design-editor.git',
        remoteKey: 'git.inshopline.com/shopline/center-1/website/frontend/layout-design-editor',
      },
    ],
    [
      'sline-theme-editor',
      {
        id: 'proj-theme',
        name: 'sline-theme-editor',
        localPath: '/Users/davidjones/Develop/sl/sline-theme-editor',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor.git',
        remoteKey: 'git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor',
      },
    ],
  ])

  it('resolves direct spotlightRepo and strips mode/session from scopeKey', () => {
    const directMsg: AgentChatMessage = {
      id: 'm1',
      role: 'assistant',
      content: 'Checked `f4f37308`',
      spotlightRepo: '/Users/davidjones/Develop/sl/layout-design-editor/',
    }
    expect(resolveMessageSourceRepo(directMsg)).toBe('/Users/davidjones/Develop/sl/layout-design-editor')

    const scopedMsg: AgentChatMessage = {
      id: 'm2',
      role: 'assistant',
      content: 'Checked `fc5741bb`',
      scopeKey: 'local:/Users/davidjones/Develop/sl/layout-design-editor::session:sess_my1hdx9m_7qlgex',
    }
    expect(resolveMessageSourceRepo(scopedMsg)).toBe('/Users/davidjones/Develop/sl/layout-design-editor')
  })

  it('recovers historical sourceRepo from sibling tool outputs in the same run', () => {
    const history: AgentChatMessage[] = [
      {
        id: 'msg_1798515328704_4',
        runId: 'run_hist_1',
        role: 'user',
        content: 'Check JZY-3497 on stg/normal',
      },
      {
        id: 'tool_1',
        runId: 'run_hist_1',
        role: 'tool',
        content: JSON.stringify({
          ok: true,
          repoPath: '/Users/davidjones/Develop/sl/layout-design-editor',
          head: 'f4f37308',
        }),
      },
      {
        id: 'msg_1798515524901_26',
        runId: 'run_hist_1',
        role: 'assistant',
        content: 'HEAD is `f4f37308` and JZY-3497 commit is `fc5741bb`.',
      },
    ]

    expect(resolveMessageSourceRepo(history[2], history)).toBe('/Users/davidjones/Develop/sl/layout-design-editor')
  })

  it('matches activeRepo across local paths and remote URLs via project catalog', () => {
    expect(
      doesRepoMatchActive(
        '/Users/davidjones/Develop/sl/layout-design-editor',
        'https://git.inshopline.com/shopline/center-1/website/frontend/layout-design-editor.git',
        projectLookup
      )
    ).toBe(true)

    expect(doesRepoMatchActive('/Users/davidjones/Develop/sl/layout-design-editor', '/Users/davidjones/Develop/sl/sline-theme-editor', projectLookup)).toBe(false)

    expect(resolveSourceRepoProject('/Users/davidjones/Develop/sl/layout-design-editor', projectLookup)?.id).toBe('proj-layout')
  })

  it('subtracts bottom quick-answer card and top spotlight overlays from scroll viewport', () => {
    document.body.innerHTML = ''
    const scrollEl = document.createElement('div')
    Object.defineProperty(scrollEl, 'clientHeight', { value: 800, configurable: true })
    scrollEl.getBoundingClientRect = () => mockRect({ left: 240, top: 80, width: 900, height: 800 })
    document.body.appendChild(scrollEl)

    const topNav = document.createElement('div')
    topNav.setAttribute('data-git-top-overlay', 'spotlight-nav')
    topNav.getBoundingClientRect = () => mockRect({ left: 420, top: 92, width: 560, height: 36 })
    document.body.appendChild(topNav)

    const quickCard = document.createElement('div')
    quickCard.setAttribute('data-git-bottom-overlay', 'quick-card')
    quickCard.getBoundingClientRect = () => mockRect({ left: 450, top: 500, width: 500, height: 320 })
    document.body.appendChild(quickCard)

    const pillBar = document.createElement('div')
    pillBar.setAttribute('data-git-bottom-overlay', 'bar')
    pillBar.getBoundingClientRect = () => mockRect({ left: 450, top: 830, width: 500, height: 40 })
    document.body.appendChild(pillBar)

    const metrics = measureUnobscuredScrollViewport(scrollEl)
    // scrollRect.top = 80, topNav.bottom = 128 => topOffset = 128 - 80 + 12 = 60
    expect(metrics.topOffset).toBe(60)
    // scrollRect.bottom = 880, quickCard.top = 500 => bottomInset = 880 - 500 + 16 = 396
    expect(metrics.bottomInset).toBe(396)
    expect(metrics.visibleHeight).toBe(800 - 60 - 396)

    // Non-overlapping pill dragged far to the right inspector pane should not reduce visibleHeight
    quickCard.remove()
    pillBar.getBoundingClientRect = () => mockRect({ left: 1200, top: 830, width: 132, height: 40 })
    const afterDragMetrics = measureUnobscuredScrollViewport(scrollEl)
    expect(afterDragMetrics.bottomInset).toBe(0)
    document.body.innerHTML = ''
  })
})
