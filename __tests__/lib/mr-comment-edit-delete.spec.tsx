/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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
    }) {
      const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
      const onMountRef = React.useRef(props.onMount)
      onMountRef.current = props.onMount
      React.useEffect(() => {
        onMountRef.current?.(
          {
            focus: () => textareaRef.current?.focus(),
            addCommand: () => {},
            setPosition: () => {},
            revealPositionInCenter: () => {},
          },
          { KeyMod: { CtrlCmd: 2048 }, KeyCode: { Enter: 3, Escape: 9 } }
        )
      }, [])
      return <textarea ref={textareaRef} data-testid="monaco-comment-editor" value={props.value || ''} onChange={(e) => props.onChange?.(e.target.value)} />
    },
    DiffEditor: function MockMonacoDiffEditor() {
      return <div data-testid="monaco-comment-diff-editor" />
    },
  }
})

import { InlineReviewThreadCard } from '@/components/git/mr/InlineReviewThreadCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { clearPlatformApiCache, deletePlatformMrComment, updatePlatformMrComment } from '@/lib/git/platform-api'
import type { PlatformReviewThread } from '@/lib/git/platform-mr-types'

describe('MR/PR comment edit & delete', () => {
  it('registers delete:/api/git/mr/comments policy as local-only repo:write', () => {
    expect(resolveApiAccessScope('delete:/api/git/mr/comments')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('delete:/api/git/mr/comments')).toBe('repo:write')
  })

  it('updates and deletes comments on GitLab and GitHub via platform adapters', async () => {
    const originalFetch = global.fetch
    clearPlatformApiCache()
    const calls: Array<{ url: string; method: string; body?: string }> = []

    try {
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method || 'GET'
        calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined })

        if (url.includes('/merge_requests/12/notes/101') && method === 'PUT') {
          const payload = {
            id: 101,
            body: 'Updated GitLab body',
            created_at: '2026-12-12T08:00:00Z',
            updated_at: '2026-12-12T09:00:00Z',
            author: { username: 'alice' },
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify(payload),
            json: async () => payload,
          } as Response
        }

        if (url.includes('/merge_requests/12/notes/101') && method === 'DELETE') {
          return {
            ok: true,
            status: 204,
            headers: new Headers(),
            text: async () => '',
            json: async () => null,
          } as Response
        }

        if (url.includes('/pulls/comments/501') && method === 'PATCH') {
          const payload = {
            id: 501,
            body: 'Updated PR inline body',
            created_at: '2026-12-12T08:00:00Z',
            updated_at: '2026-12-12T09:00:00Z',
            user: { login: 'alice' },
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify(payload),
            json: async () => payload,
          } as Response
        }

        if (url.includes('/issues/comments/801') && method === 'PATCH') {
          const payload = {
            id: 801,
            body: 'Updated PR issue body',
            created_at: '2026-12-12T08:00:00Z',
            updated_at: '2026-12-12T09:00:00Z',
            user: { login: 'alice' },
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify(payload),
            json: async () => payload,
          } as Response
        }

        if ((url.includes('/pulls/comments/501') || url.includes('/issues/comments/801')) && method === 'DELETE') {
          return {
            ok: true,
            status: 204,
            headers: new Headers(),
            text: async () => '',
            json: async () => null,
          } as Response
        }

        return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' } as Response
      }) as typeof fetch

      const glUpdated = await updatePlatformMrComment({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
        number: 12,
        noteId: '101',
        body: 'Updated GitLab body',
      })
      expect(glUpdated.note?.id).toBe('101')
      expect(glUpdated.note?.body).toBe('Updated GitLab body')

      await deletePlatformMrComment({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
        number: 12,
        noteId: '101',
      })

      const ghInlineUpdated = await updatePlatformMrComment({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
        noteId: '501',
        body: 'Updated PR inline body',
      })
      expect(ghInlineUpdated.note?.id).toBe('501')
      expect(ghInlineUpdated.note?.body).toBe('Updated PR inline body')

      const ghIssueUpdated = await updatePlatformMrComment({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
        noteId: 'issue:801',
        body: 'Updated PR issue body',
      })
      expect(ghIssueUpdated.note?.id).toBe('issue:801')
      expect(ghIssueUpdated.note?.body).toBe('Updated PR issue body')

      await deletePlatformMrComment({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
        noteId: 'issue:801',
      })
      await deletePlatformMrComment({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
        number: 7,
        noteId: '501',
      })

      await expect(
        deletePlatformMrComment({
          remoteUrl: 'https://github.com/org/repo.git',
          token: 'ghp-test',
          number: 7,
          noteId: 'review:999',
        })
      ).rejects.toThrow(/review summaries/i)

      expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/merge_requests/12/notes/101'))).toBe(true)
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/merge_requests/12/notes/101'))).toBe(true)
      expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/comments/801'))).toBe(true)
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/pulls/comments/501'))).toBe(true)
    } finally {
      clearPlatformApiCache()
      global.fetch = originalFetch
    }
  })

  describe('InlineReviewThreadCard edit & delete controls', () => {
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

    it('renders edit/delete only for own mutable notes, edits via composer, and confirms before delete', async () => {
      const thread: PlatformReviewThread = {
        id: 'th-1',
        provider: 'gitlab',
        kind: 'inline',
        resolvable: true,
        resolved: false,
        canReply: true,
        notes: [
          { id: 'note-mine', author: { username: 'alice' }, body: 'Original comment', createdAt: '2026-12-12T08:00:00Z' },
          { id: 'note-other', author: { username: 'bob' }, body: 'Teammate comment', createdAt: '2026-12-12T08:05:00Z' },
          { id: 'review:9', author: { username: 'alice' }, body: 'PR review summary', createdAt: '2026-12-12T08:06:00Z' },
        ],
      }

      const onEditNote = jest.fn(async () => {})
      const onDeleteNote = jest.fn(async () => {})

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <InlineReviewThreadCard thread={thread} currentUsername="alice" onEditNote={onEditNote} onDeleteNote={onDeleteNote} />
          </LocaleProvider>
        )
      })

      const editButtons = container.querySelectorAll('button[aria-label="Edit comment"]')
      const deleteButtons = container.querySelectorAll('button[aria-label="Delete comment"]')
      expect(editButtons).toHaveLength(1)
      expect(deleteButtons).toHaveLength(1)

      // Open edit composer for note-mine and submit updated text
      await act(async () => {
        ;(editButtons[0] as HTMLButtonElement).click()
      })
      const editor = container.querySelector('[data-testid="monaco-comment-editor"]') as HTMLTextAreaElement
      expect(editor).not.toBeNull()
      expect(editor.value).toBe('Original comment')

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        setter?.call(editor, 'Edited markdown body')
        editor.dispatchEvent(new Event('input', { bubbles: true }))
        editor.dispatchEvent(new Event('change', { bubbles: true }))
      })

      const saveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save')
      expect(saveBtn).toBeDefined()
      await act(async () => {
        saveBtn!.click()
      })
      expect(onEditNote).toHaveBeenCalledWith('th-1', 'note-mine', 'Edited markdown body')

      // Delete confirmation: cancel first, then confirm
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
      try {
        const deleteBtn = container.querySelector('button[aria-label="Delete comment"]') as HTMLButtonElement
        await act(async () => {
          deleteBtn.click()
        })
        expect(onDeleteNote).not.toHaveBeenCalled()

        await act(async () => {
          deleteBtn.click()
        })
        expect(onDeleteNote).toHaveBeenCalledWith('th-1', 'note-mine')
      } finally {
        confirmSpy.mockRestore()
      }
    })
  })
})
