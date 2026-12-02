'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'

import { type GitErrorNotifier, type GitTranslateFn, notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import { applyIncrementalCommitSuccess, type OptimisticGraphState } from '@/lib/git/optimistic-updates'
import type { GitCommit, GitLogView } from '@/lib/git/types'

export type RunWithGraphRollback = (updater: (state: OptimisticGraphState) => OptimisticGraphState, execute: () => Promise<unknown>, errorFallback: string) => Promise<boolean>

type UseOptimisticGitActionsOptions = {
  viewRef: MutableRefObject<GitLogView | null>
  commitsRef: MutableRefObject<GitCommit[]>
  setView: Dispatch<SetStateAction<GitLogView | null>>
  setCommits: Dispatch<SetStateAction<GitCommit[]>>
  onError: (message: string) => void
  edgeErrorHandler?: {
    notify: GitErrorNotifier
    t: GitTranslateFn
    onReload: (repo: string) => Promise<void>
  }
}

/**
 * Coordinates optimistic Git graph/sidebar state updates across Local and Edge drivers
 * with deterministic rollback and error-only toast notifications.
 */
export function useOptimisticGitActions({ viewRef, commitsRef, setView, setCommits, onError, edgeErrorHandler }: UseOptimisticGitActionsOptions) {
  const reportError = useCallback(
    (err: unknown, errorFallback: string) => {
      const msg = err instanceof Error ? err.message : errorFallback
      if (edgeErrorHandler) {
        const activeRepo = viewRef.current?.repo
        notifyGitWriteError({
          err,
          fallbackMessage: msg,
          repoId: activeRepo,
          notify: edgeErrorHandler.notify,
          t: edgeErrorHandler.t,
          onRetry: () => (activeRepo ? edgeErrorHandler.onReload(activeRepo) : Promise.resolve()),
        })
        return
      }
      onError(msg)
    },
    [edgeErrorHandler, onError, viewRef]
  )

  const runWithGraphRollback = useCallback<RunWithGraphRollback>(
    async (updater, execute, errorFallback) => {
      const prevView = viewRef.current
      const prevCommits = commitsRef.current
      if (!prevView) {
        try {
          await execute()
          return true
        } catch (err) {
          reportError(err, errorFallback)
          return false
        }
      }

      const targetRepo = prevView.repo
      const nextState = updater({ view: prevView, commits: prevCommits })
      viewRef.current = nextState.view
      commitsRef.current = nextState.commits
      setView(nextState.view)
      setCommits(nextState.commits)

      try {
        await execute()
        return true
      } catch (err) {
        if (viewRef.current?.repo === targetRepo) {
          viewRef.current = prevView
          commitsRef.current = prevCommits
          setView(prevView)
          setCommits(prevCommits)
        }
        reportError(err, errorFallback)
        return false
      }
    },
    [viewRef, commitsRef, setView, setCommits, reportError]
  )

  const handleCommitSuccess = useCallback(
    (params: { hash?: string; subject: string; remainingFilesCount?: number }) => {
      const currentView = viewRef.current
      if (!currentView) return
      const next = applyIncrementalCommitSuccess({ view: currentView, commits: commitsRef.current }, params)
      viewRef.current = next.view
      commitsRef.current = next.commits
      setView(next.view)
      setCommits(next.commits)
    },
    [viewRef, commitsRef, setView, setCommits]
  )

  return {
    runWithGraphRollback,
    handleCommitSuccess,
  }
}
