/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CaseSensitivityBanner } from '@/components/git/commit-panel/CaseSensitivityBanner'
import { CaseIssueMark } from '@/components/git/commit-panel/commitTreeUtils'
import { detectCaseIssuesInFileChanges, findCaseCollisions } from '@/lib/git/case-sensitivity'
import type { GitFileChange } from '@/lib/git/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (k: string, params?: Record<string, unknown>) => {
    if (k === 'git.operations.caseRenameNotice') return `${params?.count ?? ''} case rename notice`
    if (k === 'git.operations.caseCollisionNotice') return `${params?.count ?? ''} case collision notice`
    return k
  },
}))

jest.mock('@/components/sk', () => ({
  Tooltip: ({ content, children }: { content?: React.ReactNode; children: React.ReactNode }) => (
    <span data-tooltip={typeof content === 'string' ? content : undefined}>{children}</span>
  ),
  Button: ({ children, onClick, 'data-testid': testId }: { children: React.ReactNode; onClick?: () => void; 'data-testid'?: string }) => (
    <button type="button" onClick={onClick} data-testid={testId}>
      {children}
    </button>
  ),
}))

describe('Git case-sensitivity detection helpers and CommitPanel UI', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('finds case collisions and unpaired D+A case renames in file lists', () => {
    expect(findCaseCollisions(['src/Button.tsx', 'src/button.tsx', 'src/Card.tsx'])).toEqual([['src/Button.tsx', 'src/button.tsx']])

    const renameFromPair = detectCaseIssuesInFileChanges([
      { status: 'D', path: 'src/Button.tsx', oldPath: '', staged: false, unstaged: true },
      { status: 'A', path: 'src/button.tsx', oldPath: '', staged: false, unstaged: true },
    ])
    expect(renameFromPair).toEqual([
      {
        kind: 'rename',
        oldPath: 'src/Button.tsx',
        newPath: 'src/button.tsx',
        paths: ['src/Button.tsx', 'src/button.tsx'],
        staged: false,
      },
    ])

    const collisionDetected = detectCaseIssuesInFileChanges([
      { status: 'M', path: 'src/Button.tsx', oldPath: '', staged: true, unstaged: false },
      { status: 'A', path: 'src/button.tsx', oldPath: '', staged: true, unstaged: false },
    ])
    expect(collisionDetected).toEqual([
      {
        kind: 'collision',
        oldPath: 'src/Button.tsx',
        newPath: 'src/button.tsx',
        paths: ['src/Button.tsx', 'src/button.tsx'],
        staged: true,
      },
    ])
  })

  it('renders CaseSensitivityBanner and triggers one-click fix', async () => {
    const onFix = jest.fn()
    act(() => {
      root.render(
        <CaseSensitivityBanner
          issues={[
            {
              kind: 'rename',
              oldPath: 'App.tsx',
              newPath: 'app.tsx',
              paths: ['App.tsx', 'app.tsx'],
              staged: false,
            },
          ]}
          onFix={onFix}
        />
      )
    })

    const banner = host.querySelector('[data-testid="worktree-case-warning-banner"]')
    expect(banner).not.toBeNull()
    expect(banner?.textContent).toContain('App.tsx -> app.tsx')

    const fixBtn = host.querySelector('[data-testid="worktree-fix-case-btn"]') as HTMLButtonElement | null
    expect(fixBtn).not.toBeNull()
    await act(async () => {
      fixBtn?.click()
    })
    expect(onFix).toHaveBeenCalledTimes(1)

    // Staged rename alone does not trigger unactionable warning banner
    act(() => {
      root.render(
        <CaseSensitivityBanner
          issues={[
            {
              kind: 'rename',
              oldPath: 'App.tsx',
              newPath: 'app.tsx',
              paths: ['App.tsx', 'app.tsx'],
              staged: true,
            },
          ]}
          onFix={onFix}
        />
      )
    })
    expect(host.querySelector('[data-testid="worktree-case-warning-banner"]')).toBeNull()
  })

  it('renders CaseIssueMark badge for rename and collision file rows', () => {
    const renameFile: GitFileChange = { status: 'R', path: 'app.tsx', oldPath: 'App.tsx', caseIssue: 'rename' }
    const collisionFile: GitFileChange = { status: 'M', path: 'app.tsx', oldPath: '', caseIssue: 'collision' }

    act(() => {
      root.render(
        <div>
          <CaseIssueMark file={renameFile} />
          <CaseIssueMark file={collisionFile} />
        </div>
      )
    })

    expect(host.querySelector('[data-tooltip="App.tsx → app.tsx"]')).not.toBeNull()
    expect(host.textContent).toContain('git.operations.caseRenameBadge')
    expect(host.textContent).toContain('git.operations.caseCollisionBadge')
  })
})
