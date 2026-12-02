'use client'

import { useEffect } from 'react'

import { useOptionalAgent } from '@/lib/agent/agent-context'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import type { GitLogView } from '@/lib/git/types'

/** Synchronizes active repository/branch context with Agent and Spotlight navigation. */
export function useGitAgentSpotlightSync({
  view,
  selectedHash,
  selectedFile,
  setSelectedHash,
  setSelectedFile,
  setFocusRequest,
  setConflictViewActive,
}: {
  view: GitLogView | null
  selectedHash: string
  selectedFile: string
  setSelectedHash: (hash: string) => void
  setSelectedFile: (file: string) => void
  setFocusRequest: (req: { hash: string } | null) => void
  setConflictViewActive: (active: boolean) => void
}) {
  const spotlight = useOptionalSpotlight()
  const agent = useOptionalAgent()

  useEffect(() => {
    if (view?.repo && agent?.setActiveRepo) {
      agent.setActiveRepo(view.repo)
    }
    const currentBranch = view?.head || view?.branch || ''
    if (currentBranch && agent?.setActiveBranch) {
      agent.setActiveBranch(currentBranch)
    }
  }, [view?.repo, view?.head, view?.branch, agent])

  useEffect(() => {
    if (spotlight?.registerNavigateHandler) {
      return spotlight.registerNavigateHandler((hash) => {
        setSelectedHash(hash)
        setFocusRequest({ hash })
      })
    }
  }, [spotlight, setFocusRequest, setSelectedHash])

  useEffect(() => {
    if (spotlight?.codeAnnotation) {
      const ann = spotlight.codeAnnotation
      if (ann.commitHash && ann.commitHash !== selectedHash) {
        setSelectedHash(ann.commitHash)
        setFocusRequest({ hash: ann.commitHash })
      }
      if (ann.file && ann.file !== selectedFile) {
        setConflictViewActive(false)
        setSelectedFile(ann.file)
      }
    }
  }, [spotlight?.codeAnnotation, selectedHash, selectedFile, setConflictViewActive, setFocusRequest, setSelectedFile, setSelectedHash])
}
