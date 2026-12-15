/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { SidebarModals } from '@/components/git/sidebar/SidebarModals'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/lib/git/driver', () => ({
  getGitDriver: () => ({ mode: 'local' }),
}))

jest.mock('@/components/sk', () => ({
  Button: ({ children, ...props }: React.ComponentProps<'button'>) => <button {...props}>{children}</button>,
  TextInput: (props: React.ComponentProps<'input'>) => <input {...props} />,
  Modal: ({ open, title, children }: { open: boolean; title?: string; children?: React.ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}))

describe('SidebarModals upstream error handling', () => {
  let root: Root
  let host: HTMLDivElement
  const origFetch = global.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    global.fetch = origFetch
    await act(async () => root.unmount())
    host.remove()
  })

  it('extracts message from structured ApiErrorResponse instead of passing [object Object] to notify.error', async () => {
    const detailedMessage = "fatal: the requested upstream branch 'origin/feat/missing' does not exist"
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        ok: false,
        error: { code: 'BAD_REQUEST', message: detailedMessage },
      }),
    })) as unknown as typeof fetch

    const notify = {
      success: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
    }

    const view = {
      repo: '/repos/demo',
      branch: 'feat/demo',
      branches: [{ name: 'feat/demo', current: true, tip: 'abc1234', upstream: 'origin/master' }],
      remotes: [{ name: 'origin', url: 'https://example.com/demo.git' }],
      worktrees: [],
      tags: [],
      stashes: [],
      commits: [],
    } as unknown as GitLogView

    await act(async () => {
      root.render(
        <SidebarModals
          view={view}
          notify={notify}
          deleteFolderModal={null}
          setDeleteFolderModal={jest.fn()}
          editRemoteState={{ open: false, remote: '', url: '' }}
          setEditRemoteState={jest.fn()}
          addRemoteOpen={false}
          setAddRemoteOpen={jest.fn()}
          setUpstreamBranch="feat/demo"
          setSetUpstreamBranch={jest.fn()}
        />
      )
    })

    const form = host.querySelector('form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith(detailedMessage)
    expect(notify.error).not.toHaveBeenCalledWith('[object Object]')
  })
})
