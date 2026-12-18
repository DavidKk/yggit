/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { QuickMrLaunchModal } from '@/components/git/mr/QuickMrLaunchModal'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import type { AgentOpenEventDetail } from '@/lib/agent/agent-quote'
import { buildFallbackMrContent, parseAiMrResponse } from '@/lib/agent/mr-composer'
import type { GitBranch, GitRemoteBranch } from '@/lib/git/types'

const SAMPLE_BRANCHES: GitBranch[] = [
  { name: 'main', upstream: 'origin/main', current: false, tip: '1111111' },
  { name: 'feature/JZY-3420/quick-mr', upstream: 'origin/feature/JZY-3420/quick-mr', current: true, tip: '2222222' },
  { name: 'stg/normal', upstream: 'origin/stg/normal', current: false, tip: '3333333' },
]

const SAMPLE_REMOTES: GitRemoteBranch[] = [
  { name: 'origin/main', remote: 'origin', branch: 'main', tip: '1111111' },
  { name: 'origin/stg/normal', remote: 'origin', branch: 'stg/normal', tip: '3333333' },
]

describe('QuickMrLaunchModal dual-mode UX (Direct Submit + Agent Fill vs Agent Quick Generate)', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    globalThis.fetch = originalFetch
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('renders only two footer action buttons (no Cancel button), defaults Source/Target, and dispatches Agent quick workflow', async () => {
    const onClose = jest.fn()
    const dispatched: AgentOpenEventDetail[] = []
    const listener = (e: Event) => {
      dispatched.push((e as CustomEvent<AgentOpenEventDetail>).detail)
    }
    window.addEventListener('yggit:agent_open', listener)

    try {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <QuickMrLaunchModal
              open
              repo="/tmp/demo-repo"
              provider="gitlab"
              remoteUrl="https://git.example.com/team/app.git"
              remoteName="origin"
              currentBranch="feature/JZY-3420/quick-mr"
              primaryBranch="main"
              branches={SAMPLE_BRANCHES}
              remotes={SAMPLE_REMOTES}
              status={{
                state: 'ready',
                provider: 'gitlab',
                host: 'git.example.com',
                apiBaseUrl: 'https://git.example.com/api/v4',
                repoSlug: 'team/app',
                username: 'david',
              }}
              onClose={onClose}
            />
          </LocaleProvider>
        )
      })

      const sourceBtn = document.querySelector('[data-testid="quick-mr-source-select"]')
      const targetBtn = document.querySelector('[data-testid="quick-mr-target-select"]')
      expect(sourceBtn?.textContent).toContain('feature/JZY-3420/quick-mr')
      expect(targetBtn?.textContent).toContain('main')

      // Verify footer has ONLY the 2 action buttons and NO Cancel button
      const quoteBtn = document.querySelector('[data-testid="quick-mr-submit-btn"]') as HTMLButtonElement
      const directSubmitBtn = document.querySelector('[data-testid="quick-mr-direct-submit-btn"]') as HTMLButtonElement
      expect(quoteBtn).not.toBeNull()
      expect(directSubmitBtn).not.toBeNull()
      expect(quoteBtn.textContent?.trim()).toBe('引用')
      expect(directSubmitBtn.textContent?.trim()).toBe('提交')
      expect(quoteBtn.disabled).toBe(false)
      // Direct submit requires title first
      expect(directSubmitBtn.disabled).toBe(true)

      const footerButtons = directSubmitBtn.parentElement?.querySelectorAll('button') ?? []
      expect(footerButtons).toHaveLength(2)
      expect(directSubmitBtn.parentElement?.textContent).not.toContain('取消')

      await act(async () => {
        quoteBtn.click()
      })

      expect(onClose).toHaveBeenCalledTimes(1)
      expect(dispatched).toHaveLength(1)
      // Quoting attaches reference chip to Yggi without auto-firing (autoSend is undefined/falsy)
      expect(dispatched[0].autoSend).toBeUndefined()
      expect(dispatched[0].reference).toMatchObject({
        title: 'MR: feature/JZY-3420/quick-mr → main',
        kind: 'branch',
        branch: 'feature/JZY-3420/quick-mr',
        repoId: '/tmp/demo-repo',
      })
      expect(dispatched[0].prompt).toContain('Quick MR')
      expect(dispatched[0].prompt).toContain('`feature/JZY-3420/quick-mr`')
      expect(dispatched[0].prompt).toContain('`main`')
    } finally {
      window.removeEventListener('yggit:agent_open', listener)
    }
  })

  it('fills MR title and content via inline Agent Generate button and submits directly via POST /api/git/mr/create', async () => {
    window.history.pushState({}, '', '/local/git/demo-repo')
    const onClose = jest.fn()
    const onDirectSubmitted = jest.fn()
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (!init?.method || init.method === 'GET') {
        expect(url).toContain('/api/git/mr/create?')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            data: {
              overview: {
                commits: [{ shortSha: 'a1b2c3d', subject: 'feat(JZY-3420): support dual quick MR creation modes' }],
                files: [{ path: 'components/git/mr/QuickMrLaunchModal.tsx', status: 'M', additions: 48, deletions: 12 }],
              },
              diffSnippets: [{ path: 'components/git/mr/QuickMrLaunchModal.tsx', diff: '+direct submit button' }],
            },
          }),
        } as Response
      }

      expect(init.method).toBe('POST')
      const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>
      expect(parsedBody).toMatchObject({
        repo: '/tmp/demo-repo',
        sourceBranch: 'feature/JZY-3420/quick-mr',
        targetBranch: 'main',
        title: 'feat(JZY-3420): support dual quick MR creation modes',
        pushSource: true,
      })
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: {
            mr: {
              action: 'created',
              provider: 'gitlab',
              number: 88,
              title: parsedBody.title,
              webUrl: 'https://git.example.com/team/app/-/merge_requests/88',
              sourceBranch: 'feature/JZY-3420/quick-mr',
              targetBranch: 'main',
            },
          },
        }),
      } as Response
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <QuickMrLaunchModal
            open
            repo="/tmp/demo-repo"
            provider="gitlab"
            remoteUrl="https://git.example.com/team/app.git"
            remoteName="origin"
            currentBranch="feature/JZY-3420/quick-mr"
            primaryBranch="main"
            branches={SAMPLE_BRANCHES}
            remotes={SAMPLE_REMOTES}
            status={{
              state: 'ready',
              provider: 'gitlab',
              host: 'git.example.com',
              apiBaseUrl: 'https://git.example.com/api/v4',
              repoSlug: 'team/app',
              username: 'david',
            }}
            onClose={onClose}
            onDirectSubmitted={onDirectSubmitted}
          />
        </LocaleProvider>
      )
    })

    const aiFillBtn = document.querySelector('[data-testid="quick-mr-ai-fill-btn"]') as HTMLButtonElement
    const titleInput = document.querySelector('[data-testid="quick-mr-title-input"]') as HTMLInputElement
    const descInput = document.querySelector('[data-testid="quick-mr-desc-input"]') as HTMLTextAreaElement
    const directSubmitBtn = document.querySelector('[data-testid="quick-mr-direct-submit-btn"]') as HTMLButtonElement

    expect(aiFillBtn).not.toBeNull()
    expect(directSubmitBtn.disabled).toBe(true)

    await act(async () => {
      aiFillBtn.click()
    })

    expect(titleInput.value).toBe('feat(JZY-3420): support dual quick MR creation modes')
    expect(descInput.value).toContain('feature/JZY-3420/quick-mr')
    expect(directSubmitBtn.disabled).toBe(false)

    await act(async () => {
      directSubmitBtn.click()
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(onDirectSubmitted).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('disables both footer buttons and shows warning when source branch equals target branch', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <QuickMrLaunchModal
            open
            provider="github"
            remoteUrl="https://github.com/example/app.git"
            remoteName="origin"
            currentBranch="main"
            primaryBranch="main"
            branches={SAMPLE_BRANCHES}
            remotes={SAMPLE_REMOTES}
            status={{
              state: 'ready',
              provider: 'github',
              host: 'github.com',
              apiBaseUrl: 'https://api.github.com',
              repoSlug: 'example/app',
              username: 'david',
            }}
            onClose={() => {}}
          />
        </LocaleProvider>
      )
    })

    expect(document.body.textContent).toContain('Quick PR')
    expect(document.querySelector('[data-testid="quick-mr-same-branch-hint"]')).not.toBeNull()
    const agentQuickBtn = document.querySelector('[data-testid="quick-mr-submit-btn"]') as HTMLButtonElement
    const directSubmitBtn = document.querySelector('[data-testid="quick-mr-direct-submit-btn"]') as HTMLButtonElement
    expect(agentQuickBtn.disabled).toBe(true)
    expect(directSubmitBtn.disabled).toBe(true)
  })

  it('parses structured JSON and fallback MR composer payloads accurately', () => {
    const parsed = parseAiMrResponse('```json\n{"title":"feat(JZY-3488): template hidden rule","description":"## 变更概述\\n- 新增隐藏规则校验"}\n```')
    expect(parsed).toEqual({
      title: 'feat(JZY-3488): template hidden rule',
      description: '## 变更概述\n- 新增隐藏规则校验',
    })

    const fallback = buildFallbackMrContent({
      sourceBranch: 'codex/JZY-3488/template',
      targetBranch: 'test',
      commits: [{ shortSha: '1234abc', subject: 'feat(JZY-3488): hidden rule check' }],
      files: [{ path: 'src/template.ts', status: 'M' }],
      locale: 'zh',
    })
    expect(fallback.title).toBe('feat(JZY-3488): hidden rule check')
    expect(fallback.description).toContain('## 变更概述')
    expect(fallback.description).toContain('`src/template.ts`')
  })
})
