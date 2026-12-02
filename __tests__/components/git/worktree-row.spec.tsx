/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { GitGraph } from '@/components/git/GitGraph'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { GIT_WORKTREE_HASH, type GitCommit, type GitWorktree } from '@/lib/git/types'

function sampleCommits(): GitCommit[] {
  return [
    {
      hash: 'head-1',
      short: 'head-1',
      parents: [],
      refs: ['HEAD -> main'],
      author: 'Developer',
      date: '2026-12-01',
      subject: 'Initial commit',
    },
  ]
}

async function renderGraphWithWorktree(worktree: GitWorktree) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)

  await act(async () => {
    root.render(
      <NotificationProvider>
        <GitGraph commits={sampleCommits()} worktree={worktree} remoteNames={['origin']} highlight="main" />
      </NotificationProvider>
    )
  })

  return {
    host,
    cleanup: async () => {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    },
  }
}

describe('WorktreeRow file change breakdown', () => {
  it('renders modified, added, and deleted file counts alongside the worktree label', async () => {
    const { host, cleanup } = await renderGraphWithWorktree({
      files: 13,
      insertions: 40,
      deletions: 12,
      modifiedFiles: 10,
      addedFiles: 2,
      deletedFiles: 1,
    })

    try {
      const row = host.querySelector(`[data-git-commit-hash="${GIT_WORKTREE_HASH}"]`)!
      expect(row).not.toBeNull()
      expect(row.querySelector('.text-warn')?.textContent).toBe('10')
      expect(row.querySelector('.text-ok')?.textContent).toBe('2')
      expect(row.querySelector('.text-fail')?.textContent).toBe('1')
      const titled = row.querySelector('[title]')
      expect(titled?.getAttribute('title')).toContain('13')
      expect(titled?.getAttribute('title')).toContain('10')
      expect(titled?.getAttribute('title')).toContain('2')
      expect(titled?.getAttribute('title')).toContain('1')
    } finally {
      await cleanup()
    }
  })

  it('renders modified-only worktree counts instead of hiding them under file total', async () => {
    const { host, cleanup } = await renderGraphWithWorktree({
      files: 4,
      insertions: 12,
      deletions: 3,
      modifiedFiles: 4,
      addedFiles: 0,
      deletedFiles: 0,
    })

    try {
      const row = host.querySelector(`[data-git-commit-hash="${GIT_WORKTREE_HASH}"]`)!
      expect(row.querySelector('.text-warn')?.textContent).toBe('4')
      expect(row.querySelector('.text-ok')).toBeNull()
      expect(row.querySelector('.text-fail')).toBeNull()
    } finally {
      await cleanup()
    }
  })
})
