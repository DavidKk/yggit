/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { WorktreeFileSections } from '@/components/git/commit-panel/WorktreeFileSections'
import { alignFile, HunkBlock, parseHunks, PlainRows } from '@/components/git/diff/DiffViewHelpers'
import { type DiffPartialActions, WorktreeScopeBanner, WorktreeScopeControl } from '@/components/git/diff/WorktreeDiffActions'
import { LocalGitDriver } from '@/lib/git/driver/local-driver'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
  useLocaleCode: () => 'en',
}))

jest.mock('@/components/git/GitHighlightedCode', () => ({
  useGitLineTokens: () => null,
  GitDiffCodeText: ({ text }: { text: string }) => <span>{text}</span>,
}))

let root: Root
let host: HTMLDivElement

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

const SAMPLE_PATCH = ['@@ -1,3 +1,4 @@', ' line 1', '-line 2', '+line 2 updated', '+line 2 extra', ' line 3'].join('\n')

function buildActions(overrides?: Partial<DiffPartialActions>): DiffPartialActions {
  return {
    scope: 'unstaged',
    busyKey: null,
    onStageHunk: jest.fn(),
    onUnstageHunk: jest.fn(),
    onDiscardHunk: jest.fn(),
    onStageLine: jest.fn(),
    onUnstageLine: jest.fn(),
    onDiscardLine: jest.fn(),
    ...overrides,
  }
}

describe('Worktree partial diff stage and discard controls', () => {
  it('renders hunk and single-line stage/discard actions in HunkBlock for unstaged scope', async () => {
    const hunks = parseHunks(SAMPLE_PATCH)
    const actions = buildActions({ scope: 'unstaged' })

    await act(async () => {
      root.render(<HunkBlock hunk={hunks[0]} hunkIndex={0} path="src/example.html" partialActions={actions} />)
    })

    const stageHunkBtn = host.querySelector('[data-testid="diff-hunk-stage-btn-0"]') as HTMLButtonElement | null
    const discardHunkBtn = host.querySelector('[data-testid="diff-hunk-discard-btn-0"]') as HTMLButtonElement | null
    expect(stageHunkBtn).not.toBeNull()
    expect(discardHunkBtn).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-hunk-unstage-btn-0"]')).toBeNull()

    // Context lines (indices 0 and 4) must not have line buttons; changed lines (1, 2, 3) must have them
    expect(host.querySelector('[data-testid="diff-line-stage-btn-0-0"]')).toBeNull()
    expect(host.querySelector('[data-testid="diff-line-stage-btn-0-1"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-line-stage-btn-0-2"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-line-stage-btn-0-3"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-line-discard-btn-0-2"]')).not.toBeNull()

    await act(async () => {
      stageHunkBtn!.click()
      ;(host.querySelector('[data-testid="diff-line-stage-btn-0-2"]') as HTMLButtonElement).click()
      ;(host.querySelector('[data-testid="diff-line-discard-btn-0-1"]') as HTMLButtonElement).click()
    })

    expect(actions.onStageHunk).toHaveBeenCalledWith(0)
    expect(actions.onStageLine).toHaveBeenCalledWith(0, 2)
    expect(actions.onDiscardLine).toHaveBeenCalledWith(0, 1)
  })

  it('switches to unstage hunk and line actions when scope is staged', async () => {
    const hunks = parseHunks(SAMPLE_PATCH)
    const actions = buildActions({ scope: 'staged' })

    await act(async () => {
      root.render(<HunkBlock hunk={hunks[0]} hunkIndex={0} path="src/example.html" partialActions={actions} />)
    })

    const unstageHunkBtn = host.querySelector('[data-testid="diff-hunk-unstage-btn-0"]') as HTMLButtonElement | null
    const unstageLineBtn = host.querySelector('[data-testid="diff-line-unstage-btn-0-2"]') as HTMLButtonElement | null
    expect(unstageHunkBtn).not.toBeNull()
    expect(unstageLineBtn).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-hunk-stage-btn-0"]')).toBeNull()

    await act(async () => {
      unstageHunkBtn!.click()
      unstageLineBtn!.click()
    })

    expect(actions.onUnstageHunk).toHaveBeenCalledWith(0)
    expect(actions.onUnstageLine).toHaveBeenCalledWith(0, 2)
  })

  it('maps changed rows in PlainRows back to exact hunkIndex and lineIndex', async () => {
    const hunks = parseHunks(SAMPLE_PATCH)
    const content = ['line 1', 'line 2 updated', 'line 2 extra', 'line 3'].join('\n')
    const aligned = alignFile(content, false, hunks)
    const actions = buildActions({ scope: 'unstaged' })

    await act(async () => {
      root.render(<PlainRows rows={aligned} hunks={hunks} path="src/example.html" partialActions={actions} />)
    })

    const line3StageBtn = host.querySelector('[data-testid="diff-line-stage-btn-0-3"]') as HTMLButtonElement | null
    expect(line3StageBtn).not.toBeNull()

    await act(async () => {
      line3StageBtn!.click()
    })

    expect(actions.onStageLine).toHaveBeenCalledWith(0, 3)
  })

  it('renders icon scope toggle when both unstaged and staged changes exist and distinct banners', async () => {
    const onScopeChange = jest.fn()

    await act(async () => {
      root.render(
        <div>
          <WorktreeScopeControl enabled scope="unstaged" hasBothScopes hasChanges onScopeChange={onScopeChange} />
          <WorktreeScopeBanner enabled scope="staged" hasChanges />
        </div>
      )
    })

    const buttons = Array.from(host.querySelectorAll('button'))
    expect(buttons).toHaveLength(2)
    expect(buttons[0].querySelector('svg')).not.toBeNull()
    expect(buttons[1].querySelector('svg')).not.toBeNull()
    expect(host.querySelector('[data-testid="diff-worktree-scope-banner"]')?.getAttribute('data-worktree-scope')).toBe('staged')
    await act(async () => {
      buttons[1].click()
    })
    expect(onScopeChange).toHaveBeenCalledWith('staged')
  })

  it('highlights only the selected section in WorktreeFileSections and passes scope on click', async () => {
    const onSelect = jest.fn()
    const file = { status: 'M', path: 'src/sections/predictive-search/predictive-search.html', oldPath: '', staged: true, unstaged: true }
    const noop = () => {}

    const handleDiscardAll = jest.fn()
    await act(async () => {
      root.render(
        <WorktreeFileSections
          openUnstaged
          setOpenUnstaged={noop}
          openStaged
          setOpenStaged={noop}
          unstagedFiles={[file]}
          stagedFiles={[file]}
          filteredUnstagedFiles={[file]}
          filteredStagedFiles={[file]}
          unstagedQuery=""
          setUnstagedQuery={noop}
          stagedQuery=""
          setStagedQuery={noop}
          handleStageAll={noop}
          handleUnstageAll={noop}
          handleDiscardAll={handleDiscardAll}
          view="path"
          selectedPath={file.path}
          selectedScope="staged"
          conflictCounts={{}}
          onSelect={onSelect}
          handleFileContextMenu={noop}
          handleFolderContextMenu={noop}
          handleStage={noop}
          handleUnstage={noop}
          handleDiscard={noop}
          repo="/tmp/repo"
          openPaths={new Set()}
          toggleFolder={noop}
          setFolderOpen={noop}
          isSearching={false}
        />
      )
    })

    const unstagedSection = host.querySelector('[data-git-find="worktree-unstaged"]')!
    const stagedSection = host.querySelector('[data-git-find="worktree-staged"]')!
    expect(unstagedSection.querySelector('[aria-pressed="true"]')).toBeNull()
    expect(stagedSection.querySelector('[aria-pressed="true"]')).not.toBeNull()

    const discardAllBtn = unstagedSection.querySelector('[data-action="discard-all"]') as HTMLButtonElement | null
    expect(discardAllBtn).not.toBeNull()
    await act(async () => {
      discardAllBtn?.click()
    })
    expect(handleDiscardAll).toHaveBeenCalledTimes(1)

    await act(async () => {
      ;(unstagedSection.querySelector(`[data-git-file-path="${file.path}"] button`) as HTMLButtonElement).click()
      ;(stagedSection.querySelector(`[data-git-file-path="${file.path}"] button`) as HTMLButtonElement).click()
    })

    expect(onSelect).toHaveBeenNthCalledWith(1, file.path, 'M', 'unstaged')
    expect(onSelect).toHaveBeenNthCalledWith(2, file.path, 'M', 'staged')
  })

  it('dispatches yggit:worktree_changed after stage, unstage, and discard so open diff views refresh', async () => {
    const events: Array<{ repo?: string; paths?: string[]; metadataChanged?: boolean }> = []
    const listener = (e: Event) => {
      events.push((e as CustomEvent<{ repo?: string; paths?: string[]; metadataChanged?: boolean }>).detail)
    }
    window.addEventListener('yggit:worktree_changed', listener)
    const origFetch = globalThis.fetch
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true, message: 'ok' }) }) as Response)

    try {
      const driver = new LocalGitDriver()
      await driver.stage('/tmp/repo', ['a.html'])
      await driver.unstage('/tmp/repo', ['a.html'])
      await driver.discard('/tmp/repo', ['a.html'])
      expect(events).toHaveLength(3)
      expect(events[1]).toEqual({ repo: '/tmp/repo', paths: ['a.html'], metadataChanged: true })
    } finally {
      globalThis.fetch = origFetch
      window.removeEventListener('yggit:worktree_changed', listener)
    }
  })
})
