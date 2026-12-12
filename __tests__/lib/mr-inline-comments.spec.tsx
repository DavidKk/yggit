/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockMonacoCalls: {
  positions: Array<{ lineNumber: number; column: number }>
  revealed: Array<{ lineNumber: number; column: number }>
} = { positions: [], revealed: [] }

jest.mock('@monaco-editor/react', () => {
  return {
    __esModule: true,
    default: function MockMonacoEditor(props: {
      value?: string
      onChange?: (value: string) => void
      onMount?: (
        editor: {
          focus: () => void
          addCommand: (k: number, cb: () => void) => void
          setPosition: (pos: { lineNumber: number; column: number }) => void
          revealPositionInCenter: (pos: { lineNumber: number; column: number }) => void
        },
        monaco: { KeyMod: { CtrlCmd: number }; KeyCode: { Enter: number; Escape: number } }
      ) => void
      options?: { readOnly?: boolean }
    }) {
      const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
      const onMountRef = React.useRef(props.onMount)
      onMountRef.current = props.onMount
      React.useEffect(() => {
        onMountRef.current?.(
          {
            focus: () => textareaRef.current?.focus(),
            addCommand: () => {},
            setPosition: (pos) => mockMonacoCalls.positions.push(pos),
            revealPositionInCenter: (pos) => mockMonacoCalls.revealed.push(pos),
          },
          { KeyMod: { CtrlCmd: 2048 }, KeyCode: { Enter: 3, Escape: 9 } }
        )
      }, [])
      return (
        <textarea
          ref={textareaRef}
          data-testid="monaco-comment-editor"
          readOnly={Boolean(props.options?.readOnly)}
          value={props.value || ''}
          onChange={(e) => props.onChange?.(e.target.value)}
        />
      )
    },
    DiffEditor: function MockMonacoDiffEditor() {
      return <div data-testid="monaco-comment-diff-editor" />
    },
  }
})

import { GitCodePane } from '@/components/git/GitCodePane'
import { resolveCodeSelection } from '@/components/git/mr/codeLineSelection'
import type { MrCodeReviewBridge } from '@/components/git/mr/GitPaneReviewSlot'
import { InlineReviewComposer } from '@/components/git/mr/InlineReviewComposer'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrDetailView } from '@/components/git/mr/MrDetailView'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { type AgentOpenEventDetail } from '@/lib/agent/agent-quote'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { summarizeStructuredToolCall } from '@/lib/agent/approval-summary'
import { filterAndShapeMrComments, MR_COMMENT_POST_TOOL_NAME, MR_COMMENT_READ_TOOL_NAME, parsePostMrCommentArgs } from '@/lib/agent/mr-comment-tools'
import * as openapiClient from '@/lib/agent/openapi-client'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import { polishReviewCommentWithAi } from '@/lib/agent/review-comment-ai'
import { AGENT_GIT_TOOLS } from '@/lib/agent/tools'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { resolveMarkdownClickPosition } from '@/lib/git/markdown-click-locator'
import { buildMrCommentsCacheKey, clearMrClientCache, readCachedMrComments, writeCachedMrComments } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache, createPlatformMrComment, listPlatformMrComments, resolvePlatformMrThread } from '@/lib/git/platform-api'
import { resolveMrDiffLinePair } from '@/lib/git/platform-api/diff-line-mapper'
import type { PlatformReviewThread } from '@/lib/git/platform-mr-types'

describe('MR/PR inline review discussions, code line context menu & quoting', () => {
  it('registers comment API routes with fail-closed local-only policies', () => {
    expect(resolveApiAccessScope('get:/api/git/mr/comments')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/mr/comments')).toBe('repo:read')
    expect(resolveApiAccessScope('post:/api/git/mr/comments')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('post:/api/git/mr/comments')).toBe('repo:write')
    expect(resolveApiAccessScope('patch:/api/git/mr/comments')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('patch:/api/git/mr/comments')).toBe('repo:write')
  })

  it('fetches, creates, replies, resolves, and maps write-scope 403 for GitLab & GitHub', async () => {
    const originalFetch = global.fetch
    clearPlatformApiCache()

    try {
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method || 'GET'
        if (url.includes('/projects/') && url.endsWith('/merge_requests/12')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              diff_refs: { base_sha: 'base-1', start_sha: 'start-1', head_sha: 'head-1' },
              web_url: 'https://git.example.com/team/repo/-/merge_requests/12',
            }),
          } as Response
        }
        if (url.includes('/discussions?per_page=100&page=1') && method === 'GET') {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => [
              {
                id: 'sys-only',
                individual_note: true,
                notes: [{ id: 1, body: 'changed title', system: true }],
              },
              {
                id: 'disc-inline-1',
                notes: [
                  {
                    id: 101,
                    body: 'Handle null path cleanly',
                    system: false,
                    resolvable: true,
                    resolved: false,
                    created_at: '2026-12-12T10:00:00Z',
                    author: { username: 'alice', name: 'Alice' },
                    position: { position_type: 'text', new_path: 'src/app.ts', old_path: 'src/app.ts', new_line: 2 },
                  },
                ],
              },
            ],
          } as Response
        }
        if (url.endsWith('/merge_requests/12/discussions') && method === 'POST') {
          const parsedBody = JSON.parse(String(init?.body || '{}'))
          expect(parsedBody.position).toEqual({
            position_type: 'text',
            base_sha: 'base-1',
            start_sha: 'start-1',
            head_sha: 'head-1',
            old_path: 'src/app.ts',
            new_path: 'src/app.ts',
            new_line: 3,
          })
          return {
            ok: true,
            status: 201,
            headers: new Headers(),
            json: async () => ({
              id: 'disc-new-2',
              notes: [
                {
                  id: 202,
                  body: parsedBody.body,
                  resolvable: true,
                  resolved: false,
                  created_at: '2026-12-12T10:05:00Z',
                  author: { username: 'bob' },
                  position: parsedBody.position,
                },
              ],
            }),
          } as Response
        }
        if (url.endsWith('/discussions/disc-inline-1') && method === 'PUT') {
          return {
            ok: false,
            status: 403,
            headers: new Headers(),
            text: async () => '{"error":"insufficient_scope"}',
          } as Response
        }
        if (url.includes('/repos/org/repo/pulls/7')) {
          if (url.endsWith('/pulls/7')) {
            return {
              ok: true,
              status: 200,
              headers: new Headers(),
              json: async () => ({ base: { sha: 'gh-base' }, head: { sha: 'gh-head' } }),
            } as Response
          }
          if (url.includes('/pulls/7/comments') && method === 'GET') {
            return {
              ok: true,
              status: 200,
              headers: new Headers(),
              json: async () => [
                {
                  id: 301,
                  body: 'Check edge case',
                  path: 'src/gh.ts',
                  line: 5,
                  side: 'RIGHT',
                  created_at: '2026-12-12T08:00:00Z',
                  user: { login: 'octocat' },
                },
                {
                  id: 302,
                  in_reply_to_id: 301,
                  body: 'Fixed in latest push',
                  path: 'src/gh.ts',
                  line: 5,
                  side: 'RIGHT',
                  created_at: '2026-12-12T08:10:00Z',
                  user: { login: 'author' },
                },
                {
                  id: 303,
                  body: 'Old line moved',
                  path: 'src/gh.ts',
                  line: null,
                  original_line: 12,
                  side: 'LEFT',
                  created_at: '2026-12-12T07:00:00Z',
                  user: { login: 'reviewer' },
                },
              ],
            } as Response
          }
          if (url.includes('/pulls/7/reviews')) {
            return { ok: true, status: 200, headers: new Headers(), json: async () => [] } as Response
          }
          if (url.endsWith('/pulls/7/comments/301/replies') && method === 'POST') {
            return {
              ok: true,
              status: 201,
              headers: new Headers(),
              json: async () => ({
                id: 305,
                body: 'LGTM',
                created_at: '2026-12-12T09:00:00Z',
                user: { login: 'reviewer' },
              }),
            } as Response
          }
        }
        if (url.includes('/repos/org/repo/issues/7/comments')) {
          return { ok: true, status: 201, headers: new Headers(), json: async () => [] } as Response
        }
        throw new Error(`Unexpected URL: ${method} ${url}`)
      }) as unknown as typeof fetch

      const gl = await listPlatformMrComments({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
        number: 12,
      })
      expect(gl.collection.diffRefs?.startSha).toBe('start-1')
      expect(gl.collection.threads).toHaveLength(1)
      expect(gl.collection.threads[0].position?.newLine).toBe(2)

      const created = await createPlatformMrComment({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
        number: 12,
        input: {
          body: 'Use fallback value',
          position: { filePath: 'src/app.ts', line: 3, side: 'source', diffRefs: gl.collection.diffRefs },
        },
      })
      expect(created.thread?.notes[0].body).toBe('Use fallback value')

      await expect(
        resolvePlatformMrThread({
          remoteUrl: 'https://git.example.com/team/repo.git',
          token: 'glpat-readonly',
          number: 12,
          threadId: 'disc-inline-1',
          resolved: true,
        })
      ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'INSUFFICIENT_WRITE_SCOPE' })
      expect(localizePlatformError('INSUFFICIENT_WRITE_SCOPE', translateForLocale('zh'))).toContain('只读权限')
      expect(localizePlatformError('Platform API request failed (400): Note {:line_code=>["can\'t be blank"]}', translateForLocale('zh'))).toContain('变更 Diff 范围内')

      const gh = await listPlatformMrComments({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
      })
      expect(gh.collection.threads).toHaveLength(2)
      const grouped = gh.collection.threads.find((th) => th.id === '301')
      const outdated = gh.collection.threads.find((th) => th.id === '303')
      expect(grouped?.notes).toHaveLength(2)
      expect(outdated?.position?.outdated).toBe(true)

      const ghReply = await createPlatformMrComment({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
        input: { body: 'LGTM', replyToThreadId: '301' },
      })
      expect(ghReply.note?.body).toBe('LGTM')
    } finally {
      clearPlatformApiCache()
      global.fetch = originalFetch
    }
  })

  it('caches and clears MR comments entries in mr-client-cache', () => {
    clearMrClientCache()
    const key = buildMrCommentsCacheKey({ mode: 'local', repo: '/tmp/repo-a', number: 12, headSha: 'abc' })
    writeCachedMrComments(key, { threads: [] })
    expect(readCachedMrComments(key)).not.toBeNull()
    clearMrClientCache('/tmp/repo-a')
    expect(readCachedMrComments(key)).toBeNull()
  })

  describe('UI inline comments, context menu & selection quote', () => {
    let container: HTMLDivElement
    let root: Root

    beforeEach(() => {
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
    })

    afterEach(() => {
      act(() => {
        root.unmount()
      })
      container.remove()
    })

    it('renders inline threads, opens context menu on code lines, quotes code to Agent, and posts inline suggestions preserving drafts on failure', async () => {
      const threadsByLine = new Map<number, PlatformReviewThread[]>([
        [
          2,
          [
            {
              id: 'th-open',
              provider: 'gitlab',
              kind: 'inline',
              resolved: false,
              resolvable: true,
              canReply: true,
              position: { filePath: 'src/app.ts', newLine: 2, side: 'source', outdated: false },
              notes: [{ id: 'n1', author: { username: 'alice' }, body: 'Add guard here', createdAt: '2026-12-12T08:00:00Z' }],
            },
            {
              id: 'th-resolved',
              provider: 'gitlab',
              kind: 'inline',
              resolved: true,
              resolvable: true,
              canReply: true,
              position: { filePath: 'src/app.ts', newLine: 2, side: 'source', outdated: false },
              notes: [{ id: 'n2', author: { username: 'bob' }, body: 'Resolved note body', createdAt: '2026-12-12T08:00:00Z' }],
            },
          ],
        ],
      ])
      const outdatedThread: PlatformReviewThread = {
        id: 'th-outdated',
        provider: 'gitlab',
        kind: 'inline',
        resolvable: false,
        canReply: true,
        position: { filePath: 'src/app.ts', newLine: 99, side: 'source', outdated: true },
        notes: [{ id: 'n3', author: { username: 'carol' }, body: 'Legacy line comment', createdAt: '2026-12-12T07:00:00Z' }],
      }

      let shouldFail = true
      const onSubmitComment = jest.fn(async () => {
        if (shouldFail) throw new Error('Read-only token rejected')
      })
      const onReplyThread = jest.fn(async () => {})
      const onToggleResolve = jest.fn(async () => {})

      const bridge: MrCodeReviewBridge = {
        mrNumber: 12,
        branch: 'feat/test',
        commitHash: 'abc1234',
        canPostComments: true,
        sourceThreadsByLine: threadsByLine,
        targetThreadsByLine: new Map(),
        outdatedThreads: [outdatedThread],
        onSubmitComment,
        onReplyThread,
        onToggleResolve,
      }

      const quotedEvents: AgentOpenEventDetail[] = []
      const onAgentOpen = (event: Event) => quotedEvents.push((event as CustomEvent<AgentOpenEventDetail>).detail)
      window.addEventListener('yggit:agent_open', onAgentOpen)

      try {
        await act(async () => {
          root.render(
            <LocaleProvider initialLocale="en">
              <NotificationProvider>
                <GitCodePane
                  label="Source"
                  path="src/app.ts"
                  rows={[
                    { text: 'const a = 1', number: 1, kind: 'context' },
                    { text: 'const b = foo()', number: 2, kind: 'add' },
                    { text: 'return b', number: 3, kind: 'add' },
                  ]}
                  mrReview={bridge}
                  reviewSide="source"
                  canComment
                  outdatedThreads={bridge.outdatedThreads}
                  repoId="/tmp/demo"
                />
              </NotificationProvider>
            </LocaleProvider>
          )
        })

        // Open thread renders body directly; resolved thread renders collapsed summary until clicked
        expect(container.textContent).toContain('Add guard here')
        expect(container.textContent).toContain('bob · 1 resolved comment(s) · Click to expand')
        expect(container.textContent).not.toContain('Resolved note body')
        const expandResolvedBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('resolved comment'))
        await act(async () => {
          expandResolvedBtn?.click()
        })
        expect(container.textContent).toContain('Resolved note body')

        // Outdated banner expands on click
        const outdatedBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Comments on outdated lines (1)'))
        expect(outdatedBtn).toBeTruthy()
        await act(async () => {
          outdatedBtn?.click()
        })
        expect(container.textContent).toContain('Legacy line comment')

        // Right click line 3 -> opens FloatingMenu with Suggestion + Quote to Yggi
        const line3Row = container.querySelector<HTMLElement>('[data-code-line-no="3"]')
        expect(line3Row).toBeTruthy()
        await act(async () => {
          line3Row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }))
        })
        const menuItems = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'))
        const quoteBtn = menuItems.find((b) => b.textContent?.includes('Quote line to Yggi'))
        expect(quoteBtn).toBeTruthy()
        await act(async () => {
          quoteBtn?.click()
        })
        expect(quotedEvents).toHaveLength(1)
        expect(quotedEvents[0].reference?.kind).toBe('code')
        expect(quotedEvents[0].reference?.path).toBe('src/app.ts')
        expect(quotedEvents[0].reference?.startLine).toBe(3)
        expect(quotedEvents[0].reference?.context).toBe('return b')

        // Open Suggestion composer via right click on line 3, verify draft preserved on failure, then succeeds on retry
        await act(async () => {
          line3Row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }))
        })
        const suggestBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button')).find((b) => b.textContent?.includes('Suggest change on this line'))
        await act(async () => {
          suggestBtn?.click()
        })
        const textarea = container.querySelector<HTMLTextAreaElement>('textarea')
        expect(textarea?.value).toContain('```suggestion\nreturn b\n```')
        const sendBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === 'Comment')
        await act(async () => {
          sendBtn?.click()
          await Promise.resolve()
        })
        // Draft stays intact on error and surfaces both fail text and Manage Auth quick trigger
        expect(container.textContent).toContain('Read-only token rejected')
        expect(container.querySelector('[role="alert"]')?.className).toContain('text-fail')
        const manageAuthBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('Manage Auth'))
        expect(manageAuthBtn).toBeTruthy()
        let authEventFired = false
        const onAuth = () => {
          authEventFired = true
        }
        window.addEventListener('yggit:open_mr_auth', onAuth)
        act(() => {
          manageAuthBtn?.click()
        })
        window.removeEventListener('yggit:open_mr_auth', onAuth)
        expect(authEventFired).toBe(true)
        expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toContain('return b')

        shouldFail = false
        await act(async () => {
          sendBtn?.click()
          await Promise.resolve()
        })
        expect(onSubmitComment).toHaveBeenCalledTimes(2)
        expect(container.querySelector('textarea')).toBeNull()
      } finally {
        window.removeEventListener('yggit:agent_open', onAgentOpen)
      }
    })

    it('resolves multi-line DOM selection ranges cleanly in resolveCodeSelection', () => {
      const host = document.createElement('div')
      host.innerHTML = `
        <div data-code-line-no="10" data-code-line-text="line ten"><span>line ten</span></div>
        <div data-code-line-no="11" data-code-line-text="line eleven"><span>line eleven</span></div>
        <div data-code-line-no="12" data-code-line-text="line twelve"><span>line twelve</span></div>
      `
      container.appendChild(host)
      const rows = host.querySelectorAll('[data-code-line-no]')
      const range = document.createRange()
      range.setStart(rows[0].firstElementChild!.firstChild!, 0)
      range.setEnd(rows[1].firstElementChild!.firstChild!, 5)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)

      const resolved = resolveCodeSelection({ container: host, clickedLineNo: 11, fallbackLineText: 'line eleven' })
      expect(resolved).toEqual({
        startLine: 10,
        endLine: 11,
        code: 'line ten\nline eleven',
        isMultiLine: true,
      })
      sel?.removeAllRanges()
    })

    it('renders MrDiscussionsSection in MrDetailView with jump-to-file callback', async () => {
      const onJump = jest.fn()
      const inlineThread: PlatformReviewThread = {
        id: 'th-jump',
        provider: 'github',
        kind: 'inline',
        canReply: true,
        position: { filePath: 'src/index.ts', newLine: 18, side: 'source', outdated: false },
        notes: [{ id: 'gh-1', author: { username: 'octocat' }, body: 'Rename variable', createdAt: '2026-12-12T08:00:00Z' }],
      }

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailView
                detail={{
                  number: 42,
                  provider: 'github',
                  title: 'feat: comments',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'feat/comments',
                  targetBranch: 'main',
                  headSha: 'abc',
                  mergeableStatus: 'mergeable',
                  author: { username: 'octocat' },
                  webUrl: 'https://github.com/org/repo/pull/42',
                  updatedAt: '2026-12-12T08:00:00Z',
                }}
                threads={[inlineThread]}
                onJumpToInlineThread={onJump}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      expect(container.textContent).toContain('Review Discussions (1)')
      const jumpBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('src/index.ts:18'))
      expect(jumpBtn).toBeTruthy()
      act(() => {
        jumpBtn?.click()
      })
      expect(onJump).toHaveBeenCalledWith(inlineThread)
    })

    it('renders CodeEditor Markdown composer without tabs/hints, blurs to preview, clicks preview back to source, and triggers right-side Agent polish icon', async () => {
      const onSubmit = jest.fn(async () => {})
      const onCancel = jest.fn()
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <InlineReviewComposer title="src/app.ts · L5" placeholder="Leave a comment on this line…" onCancel={onCancel} onSubmit={onSubmit} />
          </LocaleProvider>
        )
      })

      expect(container.querySelector('[data-slot="code-editor"]')).toBeTruthy()
      // No Edit/Preview toggle tabs and no Markdown formatting hint clutter
      expect(container.querySelector('[data-editor-view="source"]')).toBeNull()
      expect(container.querySelector('[data-editor-view="preview"]')).toBeNull()
      expect(container.textContent).not.toContain('Cmd+Enter')

      const textarea = container.querySelector('[data-testid="monaco-comment-editor"]') as HTMLTextAreaElement
      expect(textarea).toBeTruthy()
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
      act(() => {
        setter?.call(textarea, '**Review** check')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect((container.querySelector('[data-testid="monaco-comment-editor"]') as HTMLTextAreaElement).value).toBe('**Review** check')

      const cancelIconBtn = container.querySelector('button[aria-label="Cancel"]') as HTMLButtonElement
      expect(cancelIconBtn).toBeTruthy()
      expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Cancel')).toBe(false)

      // Agent Polish is an icon-only button on the right toolbar
      const polishBtn = container.querySelector('button[aria-label="Agent Polish"]') as HTMLButtonElement
      expect(polishBtn).toBeTruthy()
      expect(polishBtn.textContent?.trim()).toBe('')
      await act(async () => {
        polishBtn.click()
      })
      // Unconfigured standalone environment preserves draft and shows actionable error
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Configure and enable an Agent model')
      expect((container.querySelector('[data-testid="monaco-comment-editor"]') as HTMLTextAreaElement).value).toBe('**Review** check')

      // Blur outside CodeEditor switches to Markdown Preview automatically
      await act(async () => {
        const editorRoot = container.querySelector('[data-slot="code-editor"]') as HTMLElement
        editorRoot.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
        await new Promise((r) => setTimeout(r, 20))
      })
      const previewTrigger = container.querySelector('[data-testid="code-editor-preview-trigger"]') as HTMLElement
      expect(previewTrigger).toBeTruthy()
      expect(previewTrigger.textContent).toContain('**Review** check')
      expect(container.querySelector('[data-testid="monaco-comment-editor"]')).toBeNull()

      // Clicking the preview returns to raw Markdown source for editing/copying
      await act(async () => {
        previewTrigger.click()
      })
      const restoredEditor = container.querySelector('[data-testid="monaco-comment-editor"]') as HTMLTextAreaElement
      expect(restoredEditor).toBeTruthy()
      expect(restoredEditor.value).toBe('**Review** check')

      const submitBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Comment')
      expect(submitBtn).toBeTruthy()
      await act(async () => {
        submitBtn?.click()
      })
      expect(onSubmit).toHaveBeenCalledWith('**Review** check')

      act(() => {
        ;(container.querySelector('button[aria-label="Cancel"]') as HTMLButtonElement | null)?.click()
      })
      expect(onCancel).toHaveBeenCalledTimes(1)
    })

    it('jumps Monaco cursor straight to clicked bottom word/line when clicking Preview', async () => {
      mockMonacoCalls.positions = []
      mockMonacoCalls.revealed = []
      const multiLineMd = ['# Heading', 'top abc item', 'middle filler words', 'bottom target abc'].join('\n')

      expect(
        resolveMarkdownClickPosition({
          source: multiLineMd,
          clickedSnippet: 'bottom target abc',
          clickedWord: 'abc',
          caretOffsetInSnippet: 14,
          textProgress: 0.95,
        })
      ).toEqual({ lineNumber: 4, column: 15 })

      expect(
        resolveMarkdownClickPosition({
          source: multiLineMd,
          clickedWord: 'abc',
          textProgress: 0.25,
        })
      ).toEqual({ lineNumber: 2, column: 5 })

      expect(
        resolveMarkdownClickPosition({
          source: multiLineMd,
          verticalProgress: 1,
        })
      ).toEqual({ lineNumber: 4, column: 18 })

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <InlineReviewComposer initialValue={multiLineMd} autoFocus={false} placeholder="Leave a comment" onSubmit={async () => {}} />
          </LocaleProvider>
        )
        await new Promise((r) => setTimeout(r, 20))
      })

      const previewTrigger = container.querySelector('[data-testid="code-editor-preview-trigger"]') as HTMLElement
      expect(previewTrigger).toBeTruthy()
      const article = previewTrigger.querySelector('article') as HTMLElement
      expect(article).toBeTruthy()
      // Add an explicit bottom element node so click target hits the bottom `abc` occurrence
      const bottomSpan = document.createElement('span')
      bottomSpan.textContent = 'bottom target abc'
      article.appendChild(bottomSpan)

      await act(async () => {
        bottomSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }))
      })

      expect(container.querySelector('[data-testid="monaco-comment-editor"]')).toBeTruthy()
      expect(mockMonacoCalls.positions[mockMonacoCalls.positions.length - 1]).toEqual({ lineNumber: 4, column: 1 })
      expect(mockMonacoCalls.revealed[mockMonacoCalls.revealed.length - 1]).toEqual({ lineNumber: 4, column: 1 })
    })

    it('offers one-click quoted general MR comment fallback when inline line is outside diff range', async () => {
      const onSubmit = jest.fn(async () => {
        throw new Error('This line is outside the remote MR/PR diff range.')
      })
      const onPostQuotedGeneral = jest.fn(async () => {})

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <InlineReviewComposer
              title="src/index.ts:116 · Target"
              initialValue="Check parser contract"
              placeholder="Leave a comment"
              onSubmit={onSubmit}
              onPostQuotedGeneral={onPostQuotedGeneral}
            />
          </LocaleProvider>
        )
      })

      const sendBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Comment')
      await act(async () => {
        sendBtn?.click()
      })
      const fallbackBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Quote in MR Comments'))
      expect(fallbackBtn).toBeTruthy()

      await act(async () => {
        fallbackBtn?.click()
      })
      expect(onPostQuotedGeneral).toHaveBeenCalledWith('Check parser contract')
    })
  })

  it('resolves added, deleted, and unchanged/expanded line pairs via resolveMrDiffLinePair', () => {
    const sampleDiff = ['@@ -11,1 +11,3 @@', '-old', '+new1', '+new2', '+new3'].join('\n')
    expect(resolveMrDiffLinePair(sampleDiff, 12, 'source')).toEqual({ newLine: 12 })
    expect(resolveMrDiffLinePair(sampleDiff, 11, 'target')).toEqual({ oldLine: 11 })
    // Unchanged line after +2 delta maps to BOTH oldLine (10) and newLine (12) wait: after line 13 (+3 new, -1 old => delta=+2): line 116 source -> 114 old
    expect(resolveMrDiffLinePair(sampleDiff, 116, 'source')).toEqual({ oldLine: 114, newLine: 116 })
    expect(resolveMrDiffLinePair(sampleDiff, 114, 'target')).toEqual({ oldLine: 114, newLine: 116 })
  })

  it('polishes review comments via Agent completion while preserving code suggestions', async () => {
    const spy = jest.spyOn(openapiClient, 'sendAgentCompletion').mockResolvedValueOnce({
      id: 'cmp-1',
      content: '```markdown\nConsider checking `null` before reading `.id`:\n\n```suggestion\nconst id = item?.id\n```\n```',
    })

    try {
      const polished = await polishReviewCommentWithAi({
        draft: 'check null before item.id',
        locationLabel: 'src/app.ts · L12',
        mode: 'inline',
        config: {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: 'sk-test-token',
        },
      })
      expect(polished).toContain('Consider checking `null`')
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('exposes yggit_read_mr_comments & yggit_post_mr_comment tools with governance rules and filtering', () => {
    const toolNames = new Set(AGENT_GIT_TOOLS.map((t) => t.function.name))
    expect(toolNames.has(MR_COMMENT_READ_TOOL_NAME)).toBe(true)
    expect(toolNames.has(MR_COMMENT_POST_TOOL_NAME)).toBe(true)

    const readRisk = assessAgentToolCall(MR_COMMENT_READ_TOOL_NAME, { number: 12 })
    expect(readRisk.risk).toBe('readonly')
    expect(readRisk.scope).toBe('local')

    const postRisk = assessAgentToolCall(MR_COMMENT_POST_TOOL_NAME, { number: 12, body: 'Fix null check', filePath: 'src/a.ts', line: 8 })
    expect(postRisk.risk).toBe('write')
    expect(postRisk.scope).toBe('remote')

    expect(summarizeStructuredToolCall(MR_COMMENT_POST_TOOL_NAME, { number: 12, body: 'x', filePath: 'src/a.ts', line: 8 })?.summary).toContain('inline at src/a.ts:8')

    expect(parsePostMrCommentArgs({ body: '   ' }).ok).toBe(false)
    expect(parsePostMrCommentArgs({ body: 'ok', filePath: 'src/a.ts' }).ok).toBe(false)
    expect(parsePostMrCommentArgs({ body: 'ok', filePath: 'src/a.ts', line: 5, side: 'target' })).toEqual({
      ok: true,
      value: {
        repo: undefined,
        number: undefined,
        body: 'ok',
        replyToThreadId: undefined,
        position: { filePath: 'src/a.ts', line: 5, side: 'target' },
      },
    })

    const shaped = filterAndShapeMrComments({
      number: 12,
      filePath: './src/app.ts',
      state: 'unresolved',
      collection: {
        threads: [
          {
            id: 't1',
            provider: 'gitlab',
            kind: 'inline',
            resolved: false,
            canReply: true,
            position: { filePath: 'src/app.ts', newLine: 4, side: 'source', outdated: false },
            notes: [{ id: 'n1', author: { username: 'alice' }, body: 'Open note', createdAt: '2026-12-12T10:00:00Z' }],
          },
          {
            id: 't2',
            provider: 'gitlab',
            kind: 'inline',
            resolved: true,
            canReply: true,
            position: { filePath: 'src/app.ts', newLine: 9, side: 'source', outdated: false },
            notes: [{ id: 'n2', author: { username: 'bob' }, body: 'Done', createdAt: '2026-12-12T10:00:00Z' }],
          },
        ],
      },
    })
    expect(shaped.totalThreads).toBe(2)
    expect(shaped.unresolvedCount).toBe(1)
    expect(shaped.matchedCount).toBe(1)
    expect(shaped.threads[0].id).toBe('t1')
  })
})
