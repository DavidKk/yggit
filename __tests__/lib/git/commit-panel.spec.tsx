/** @jest-environment jsdom */
import { act, type ComponentProps, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CustomScrollTextarea } from '@/components/git/commit-panel/CustomScrollTextarea'
import { GitCommitPanel } from '@/components/git/GitCommitPanel'
import { getGitDriver } from '@/lib/git/driver'
import { GIT_FOCUS_FLASH_CLASS } from '@/lib/git/focus-flash'
import { GIT_WORKTREE_COMMIT, type GitCommit } from '@/lib/git/types'
import { readGitUiPref, writeGitUiPref } from '@/lib/git/ui-prefs'

jest.mock('@/components/git/RefChipsCell', () => ({
  FloatingMenu: ({ items, onClose }: { items: { key: string; label: string; checked?: boolean; onSelect: () => void }[]; onClose: () => void }) => (
    <div>
      {items.map((item) => (
        <button
          key={item.key}
          data-menu-key={item.key}
          role="menuitemcheckbox"
          aria-checked={item.checked}
          onClick={() => {
            item.onSelect()
            onClose()
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}))

jest.mock('@/lib/git/driver', () => ({ getGitDriver: jest.fn() }))
jest.mock('@/components/i18n/LocaleProvider', () => {
  const t = (key: string, params?: { count?: number }) => (params?.count === undefined ? key : `${key}:${params.count}`)
  return { useT: () => t, useLocaleCode: () => 'zh' }
})
jest.mock('@/components/sk', () => ({
  Button: ({
    children,
    variant: _variant,
    size: _size,
    tooltip: _tooltip,
    tooltipSuppressed: _ts,
    ...props
  }: ComponentProps<'button'> & { variant?: string; size?: string; tooltip?: string; tooltipSuppressed?: boolean }) => <button {...props}>{children}</button>,
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SwitchToggle: ({
    checked,
    onCheckedChange,
    tooltip: _tooltip,
    size: _size,
    ...props
  }: {
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    tooltip?: string
    size?: string
  }) => <button {...props} role="switch" aria-checked={checked} onClick={() => onCheckedChange(!checked)} />,
  ScrollArea: ({ children, scrollProps }: { children: ReactNode; scrollProps?: ComponentProps<'div'> }) => <div {...scrollProps}>{children}</div>,
  VirtualList: jest.requireActual('@/components/sk/VirtualList').VirtualList,
  EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  Spinner: () => <span data-testid="spinner" />,
  TextInput: (props: ComponentProps<'input'>) => <input {...props} />,
  SegmentedNav: ({ items, value, onChange }: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) => (
    <div>
      {items.map((item) => (
        <button key={item.id} role="tab" aria-selected={item.id === value} onClick={() => onChange(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}))

const commit: GitCommit = { hash: 'a'.repeat(40), short: 'aaaaaaa', parents: [], refs: [], author: '', date: '', subject: 'Test' }
const readCommitDiff = jest.fn(async ({ hash, all }: { hash: string; all?: boolean }) => ({
  hash,
  files: [{ path: all ? 'unchanged.txt' : 'changed.txt', oldPath: '', status: all ? '' : 'M' }],
  patch: '',
  truncated: false,
}))
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.localStorage.clear()
  jest.mocked(getGitDriver).mockReturnValue({ readCommitDiff } as unknown as ReturnType<typeof getGitDriver>)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

function panel(selected: GitCommit) {
  return <GitCommitPanel repo="edge_test" commit={selected} width={408} selectedPath="" onSelect={jest.fn()} onClose={jest.fn()} />
}

function preference() {
  return readGitUiPref('commit.fileView', (value): value is string => typeof value === 'string')
}

it('keeps all-files available while a working-tree panel shares the preference', async () => {
  writeGitUiPref('commit.fileView', 'tree')
  await act(async () => {
    root.render(
      <>
        {panel(GIT_WORKTREE_COMMIT)}
        {panel(commit)}
      </>
    )
  })
  await act(async () => {
    const btn =
      container.querySelectorAll<HTMLButtonElement>('[aria-label="git.commit.fileViewsAria"]')[1] ||
      container.querySelectorAll<HTMLButtonElement>('[aria-label="视图与展开选项"]')[1]
    btn.click()
  })
  const allTab = container.querySelector<HTMLButtonElement>('[data-menu-key="view-all"]')!
  await act(async () => allTab.click())
  expect(preference()).toBe('all')
  expect(container.querySelectorAll('[role=tab]')).toHaveLength(0)
  expect(container.querySelector('[aria-label="git.commit.allFilesAria"]')?.textContent).toContain('unchanged.txt')
  expect(readCommitDiff).toHaveBeenCalledWith({ repo: 'edge_test', hash: commit.hash, tree: true, all: true })
  expect(readCommitDiff).not.toHaveBeenCalledWith(expect.objectContaining({ hash: GIT_WORKTREE_COMMIT.hash, all: true }))
})

it('uses a local tree fallback without replacing the saved all-files preference', async () => {
  writeGitUiPref('commit.fileView', 'all')
  await act(async () => root.render(panel(GIT_WORKTREE_COMMIT)))
  expect(preference()).toBe('all')
  expect(container.querySelector('[aria-label="git.commit.treeAria"]')).not.toBeNull()
  await act(async () => root.render(panel(commit)))
  expect(container.querySelector('[aria-label="git.commit.allFilesAria"]')?.textContent).toContain('unchanged.txt')
})

it('supports searching and filtering files with data-git-find attribute', async () => {
  await act(async () => root.render(panel(commit)))
  const aside = container.querySelector('aside')
  expect(aside?.getAttribute('data-git-find')).toBe('files')
  const searchButton =
    container.querySelector('button[aria-label="git.commit.changedFiles"]') ||
    container.querySelector('button[aria-label="git.commit.allFiles"]') ||
    container.querySelector('button[aria-label="搜索文件"]')
  expect(searchButton).not.toBeNull()
})

describe('conflict file controls', () => {
  beforeEach(() => {
    readCommitDiff.mockImplementation(async ({ hash }) => ({
      hash,
      files: [
        { path: 'theme/a.txt', oldPath: '', status: 'M' },
        { path: 'theme/nested/b.txt', oldPath: '', status: 'A' },
        { path: 'clean.txt', oldPath: '', status: 'M' },
      ],
      patch: '',
      truncated: false,
    }))
  })

  const conflictProps: Pick<ComponentProps<typeof GitCommitPanel>, 'conflictFiles' | 'conflictFileCounts' | 'conflictFileResolutions'> = {
    conflictFiles: ['theme/a.txt', 'theme/nested/b.txt'],
    conflictFileCounts: { 'theme/a.txt': 2, 'theme/nested/b.txt': 3 },
  }
  function conflictedPanel(
    selected = commit,
    props: Partial<Pick<ComponentProps<typeof GitCommitPanel>, 'conflictFiles' | 'conflictFileCounts' | 'conflictFileResolutions'>> = conflictProps
  ) {
    return <GitCommitPanel repo="edge_test" commit={selected} width={540} selectedPath="" onSelect={jest.fn()} onClose={jest.fn()} {...props} />
  }
  async function toggle() {
    await act(async () => {
      const btn =
        container.querySelector<HTMLButtonElement>('[aria-label="git.commit.fileViewsAria"]') || container.querySelector<HTMLButtonElement>('[aria-label="视图与展开选项"]')
      btn?.click()
    })
    await act(async () => container.querySelector<HTMLButtonElement>('[data-menu-key="conflicts-only"]')!.click())
  }

  it.each(['tree', 'path', 'all'])('filters conflicts in %s view and restores other files when disabled', async (view) => {
    writeGitUiPref('commit.fileView', view)
    await act(async () => root.render(conflictedPanel()))
    expect(container.textContent).toContain('clean.txt')
    await toggle()
    expect(container.querySelector('[role=switch]')).toBeNull()
    expect(container.textContent).not.toContain('clean.txt')
    expect(container.textContent).toContain('a.txt')
    expect(container.textContent).toContain('b.txt')
    await toggle()
    expect(container.textContent).toContain('clean.txt')
  })

  it('filters conflicts-only and multi-select severities from the header icon popover', async () => {
    await act(async () =>
      root.render(
        conflictedPanel(commit, {
          ...conflictProps,
          conflictFileResolutions: {
            'theme/a.txt': {
              critical: 1,
              high: 0,
              medium: 0,
              low: 0,
              unresolved: 1,
              newEdit: 0,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 0,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'critical',
            },
            'theme/nested/b.txt': {
              critical: 0,
              high: 0,
              medium: 1,
              low: 0,
              unresolved: 0,
              newEdit: 0,
              keepOurs: 1,
              keepTheirs: 0,
              bothMerged: 0,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'medium',
            },
          },
        })
      )
    )
    expect(container.textContent).toContain('clean.txt')
    const iconBtn = container.querySelector<HTMLButtonElement>('header button[aria-label="git.commit.conflictsOnly"]')!
    expect(iconBtn).not.toBeNull()
    expect(iconBtn.querySelectorAll('svg')).toHaveLength(1)
    await act(async () => iconBtn.click())
    // Opening the popover immediately defaults conflicts-only on.
    expect(container.textContent).not.toContain('clean.txt')
    expect(container.textContent).toContain('a.txt')
    expect(container.textContent).toContain('b.txt')
    const severityOptions = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-severity-option]'))
    expect(severityOptions.map((el) => el.dataset.severityOption)).toEqual(['critical', 'high', 'medium', 'low'])
    expect(document.body.querySelector<HTMLButtonElement>('[data-severity-option="high"]')?.disabled).toBe(true)
    expect(document.body.querySelector<HTMLButtonElement>('[data-severity-option="low"]')?.disabled).toBe(true)

    // Toggling conflicts-only off restores non-conflicted files.
    const toggleItem = document.body.querySelector<HTMLButtonElement>('[data-filter-item="conflicts-only"]')!
    await act(async () => toggleItem.click())
    expect(container.textContent).toContain('clean.txt')

    // Multi-select critical severity only (automatically narrows to conflicting files).
    const criticalItem = document.body.querySelector<HTMLButtonElement>('[data-severity-option="critical"]')!
    await act(async () => criticalItem.click())
    expect(container.textContent).toContain('a.txt')
    expect(container.textContent).not.toContain('b.txt')
    expect(container.textContent).not.toContain('clean.txt')
    expect(container.querySelector('[data-testid="severity-selected-count"]')?.textContent).toBe('1')
  })

  it('defaults conflicts-only filter on when entering in conflict view mode', async () => {
    await act(async () =>
      root.render(<GitCommitPanel repo="edge_test" commit={commit} width={540} selectedPath="" onSelect={jest.fn()} onClose={jest.fn()} defaultConflictsOnly {...conflictProps} />)
    )
    expect(container.textContent).not.toContain('clean.txt')
    expect(container.textContent).toContain('a.txt')
    expect(container.textContent).toContain('b.txt')

    const iconBtn = container.querySelector<HTMLButtonElement>('header button[aria-label="git.commit.conflictsOnly"]')!
    expect(iconBtn.getAttribute('aria-pressed')).toBe('true')
    await act(async () => iconBtn.click())
    const toggleItem = document.body.querySelector<HTMLButtonElement>('[data-filter-item="conflicts-only"]')!
    expect(toggleItem.getAttribute('aria-checked')).toBe('true')

    // User can manually turn conflicts-only off
    await act(async () => toggleItem.click())
    expect(container.textContent).toContain('clean.txt')
  })

  it('locates the selected file with the shared focus flash animation', async () => {
    jest.useFakeTimers()
    const scrollSpy = jest.fn()
    const scrollToSpy = jest.fn()
    const originalScrollIntoView = Element.prototype.scrollIntoView
    const originalScrollTo = Element.prototype.scrollTo
    Element.prototype.scrollIntoView = scrollSpy
    Element.prototype.scrollTo = scrollToSpy
    try {
      await act(async () =>
        root.render(<GitCommitPanel repo="edge_test" commit={commit} width={540} selectedPath="theme/a.txt" onSelect={jest.fn()} onClose={jest.fn()} {...conflictProps} />)
      )
      const locateBtn = container.querySelector<HTMLButtonElement>('header button[aria-label="git.operations.locateCurrentFile"]')!
      expect(locateBtn).not.toBeNull()
      await act(async () => locateBtn.click())
      await act(async () => {
        jest.advanceTimersByTime(60)
      })
      const row = container.querySelector<HTMLElement>('[data-git-file-path="theme/a.txt"]')!
      const rowButton = row.querySelector('button')!
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(rowButton.classList.contains(GIT_FOCUS_FLASH_CLASS)).toBe(true)
      await act(async () => {
        jest.advanceTimersByTime(800)
      })
      expect(rowButton.classList.contains(GIT_FOCUS_FLASH_CLASS)).toBe(false)
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView
      Element.prototype.scrollTo = originalScrollTo
      jest.useRealTimers()
    }
  })

  it('shows conflict regions per file and aggregates them on ancestor folders', async () => {
    await act(async () =>
      root.render(
        conflictedPanel(commit, {
          ...conflictProps,
          conflictFileResolutions: {
            'theme/a.txt': {
              critical: 0,
              high: 1,
              medium: 0,
              low: 0,
              unresolved: 0,
              newEdit: 1,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 0,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'high',
            },
            'theme/nested/b.txt': {
              critical: 0,
              high: 0,
              medium: 0,
              low: 1,
              unresolved: 0,
              newEdit: 0,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 1,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'low',
            },
          },
        })
      )
    )
    const folder = container.querySelector('[data-git-tree-id="theme"]')!
    const folderConflictMark = folder.querySelector('[aria-label^="git.commit.conflictLocations:5"]')!
    expect(folderConflictMark.textContent).toBe('5')
    // Highest severity among descendants ('high' vs 'low') wins on the parent folder
    expect(folderConflictMark.className).toContain('text-red-600')
    expect(folderConflictMark.getAttribute('aria-label')).toContain('git.commit.kindNewEdit:1')

    const nestedFolder = container.querySelector('[data-git-tree-id="theme/nested"]')!
    expect(nestedFolder.querySelector('[aria-label^="git.commit.conflictLocations:3"]')?.className).toContain('text-ok')

    const file = container.querySelector('[aria-label="git.status.modify a.txt"]')!
    const fileConflictMark = file.querySelector('[aria-label^="git.commit.conflictLocations:2"]')!
    expect(fileConflictMark.textContent).toBe('2')
    expect(fileConflictMark.className).toContain('text-red-600')
    expect(fileConflictMark.getAttribute('aria-label')).toContain('git.commit.kindNewEdit:1')
    expect(container.textContent).not.toContain('冲突')
    expect(container.querySelector('header')?.textContent).not.toContain('5')

    // Path view also picks the highest severity among files inside each directory group
    await act(async () => {
      writeGitUiPref('commit.fileView', 'path')
      root.render(
        conflictedPanel(commit, {
          ...conflictProps,
          conflictFileResolutions: {
            'theme/a.txt': {
              critical: 0,
              high: 1,
              medium: 0,
              low: 0,
              unresolved: 0,
              newEdit: 1,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 0,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'high',
            },
            'theme/nested/b.txt': {
              critical: 0,
              high: 0,
              medium: 0,
              low: 1,
              unresolved: 0,
              newEdit: 0,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 1,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'low',
            },
          },
        })
      )
    })
    expect(container.querySelector('[title="theme/"] [aria-label^="git.commit.conflictLocations:2"]')?.className).toContain('text-red-600')
    expect(container.querySelector('[title="theme/nested/"] [aria-label^="git.commit.conflictLocations:3"]')?.className).toContain('text-ok')
  })

  it('keeps conflict files omitted from the regular diff and resets filtering on a new commit', async () => {
    await act(async () => root.render(conflictedPanel(commit, { conflictFiles: ['omitted.txt'], conflictFileCounts: { 'omitted.txt': 1 } })))
    await toggle()
    expect(container.textContent).toContain('omitted.txt')
    expect(container.textContent).not.toContain('clean.txt')
    await act(async () => root.render(conflictedPanel({ ...commit, hash: 'b'.repeat(40) })))
    expect(container.querySelector('[role=switch]')).toBeNull()
    expect(container.textContent).toContain('clean.txt')
  })

  it('uses an unknown count for old cache records until refreshed', async () => {
    await act(async () =>
      root.render(<GitCommitPanel repo="edge_test" commit={commit} width={540} selectedPath="" onSelect={jest.fn()} onClose={jest.fn()} conflictFiles={['theme/a.txt']} />)
    )
    expect(container.querySelector('[aria-label="git.commit.conflictCountUnknown"]')?.textContent).toBe('?')
  })

  it('automatically expands ancestor directories for the selectedPath even when default collapsed', async () => {
    writeGitUiPref('commit.treeExpandDefault', false)
    const nestedDiff = jest.fn(async ({ hash }: { hash: string }) => ({
      hash,
      files: [{ path: 'deep/nested/folder/file.txt', oldPath: '', status: 'M' }],
      patch: '',
      truncated: false,
    }))
    jest.mocked(getGitDriver).mockReturnValue({ readCommitDiff: nestedDiff } as unknown as ReturnType<typeof getGitDriver>)

    await act(async () => {
      root.render(<GitCommitPanel repo="edge_test" commit={commit} width={408} selectedPath="deep/nested/folder/file.txt" onSelect={jest.fn()} onClose={jest.fn()} />)
    })

    expect(container.textContent).toContain('file.txt')
  })

  it('triggers onOpenFileHistory and onOpenFileBlame from file context menu', async () => {
    const onOpenFileHistory = jest.fn()
    const onOpenFileBlame = jest.fn()
    await act(async () => {
      root.render(
        <GitCommitPanel
          repo="edge_test"
          commit={commit}
          width={408}
          selectedPath=""
          onSelect={jest.fn()}
          onOpenFileHistory={onOpenFileHistory}
          onOpenFileBlame={onOpenFileBlame}
          onClose={jest.fn()}
        />
      )
    })
    const fileRow = container.querySelector('[aria-label="git.status.modify a.txt"]')
    expect(fileRow).not.toBeNull()
    await act(async () => {
      fileRow?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
    })
    const historyBtn = container.querySelector('[data-menu-key="file-history"]') as HTMLButtonElement
    expect(historyBtn).not.toBeNull()
    await act(async () => {
      historyBtn.click()
    })
    expect(onOpenFileHistory).toHaveBeenCalledWith('theme/a.txt')

    await act(async () => {
      fileRow?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
    })
    const blameBtn = container.querySelector('[data-menu-key="file-blame"]') as HTMLButtonElement
    expect(blameBtn).not.toBeNull()
    await act(async () => {
      blameBtn.click()
    })
    expect(onOpenFileBlame).toHaveBeenCalledWith('theme/a.txt')
  })

  it('expands worktree commit box upward only when both file sections are closed and commit has content', async () => {
    const worktreeDiff = jest.fn(async ({ hash }: { hash: string }) => ({
      hash,
      files: [{ path: 'src/app.ts', oldPath: '', status: 'M', unstaged: true, staged: false }],
      patch: '',
      truncated: false,
    }))
    jest.mocked(getGitDriver).mockReturnValue({ readCommitDiff: worktreeDiff } as unknown as ReturnType<typeof getGitDriver>)

    await act(async () => {
      root.render(<GitCommitPanel repo="/tmp/repo" commit={GIT_WORKTREE_COMMIT} width={408} selectedPath="" onSelect={jest.fn()} onClose={jest.fn()} />)
    })

    const commitBox = () => container.querySelector('[data-commit-box="true"]') as HTMLElement
    expect(commitBox()).not.toBeNull()
    expect(commitBox().dataset.expandedFill).toBeUndefined()

    // Collapse both Unstaged and Staged sections while commit inputs are empty -> stays bottom-docked
    const unstagedToggle = container.querySelector('[data-section-toggle="unstaged"]') as HTMLButtonElement
    const stagedToggle = container.querySelector('[data-section-toggle="staged"]') as HTMLButtonElement
    await act(async () => {
      unstagedToggle.click()
      stagedToggle.click()
    })
    expect(commitBox().dataset.expandedFill).toBeUndefined()

    // Populate commit summary -> lifts up to fill freed space
    const summaryInput = container.querySelector('input[placeholder="git.operations.commitPlaceholder"]') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(summaryInput, 'feat: lift commit pane')
      summaryInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(commitBox().dataset.expandedFill).toBe('true')

    // Reopen Unstaged section -> collapses back to docked height
    await act(async () => {
      unstagedToggle.click()
    })
    expect(commitBox().dataset.expandedFill).toBeUndefined()
  })

  it('renders custom vertical scrollbar indicator on overflowing CustomScrollTextarea', async () => {
    await act(async () => {
      root.render(<CustomScrollTextarea value={'line\n'.repeat(20)} onChange={jest.fn()} />)
    })
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    Object.defineProperty(textarea, 'clientHeight', { value: 100, configurable: true })
    Object.defineProperty(textarea, 'scrollHeight', { value: 300, configurable: true })
    Object.defineProperty(textarea, 'scrollTop', { value: 50, configurable: true })

    await act(async () => {
      textarea.dispatchEvent(new Event('scroll', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    const indicator = container.querySelector('[data-custom-scrollbar="vertical"]')
    expect(indicator).not.toBeNull()
  })
})
