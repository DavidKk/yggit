'use client'

import { useEffect } from 'react'

import { useOptionalAgent } from '@/lib/agent/agent-context'
import { registerAgentChatProjectAlias } from '@/lib/agent/chat-storage'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { remoteIdentity } from '@/lib/git/project-access'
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
  onLocateCommit,
}: {
  view: GitLogView | null
  selectedHash: string
  selectedFile: string
  setSelectedHash: (hash: string) => void
  setSelectedFile: (file: string) => void
  setFocusRequest: (req: { hash: string } | null) => void
  setConflictViewActive: (active: boolean) => void
  onLocateCommit?: (hash: string) => void
}) {
  const spotlight = useOptionalSpotlight()
  const agent = useOptionalAgent()
  const activeRepo = agent?.activeRepo
  const activeBranch = agent?.activeBranch
  const setActiveRepo = agent?.setActiveRepo
  const setActiveBranch = agent?.setActiveBranch
  const registerNavigateHandler = spotlight?.registerNavigateHandler

  useEffect(() => {
    if (view?.repo) {
      const remote = view.remoteKey || remoteIdentity(view.remoteUrl || '')
      if (remote) {
        registerAgentChatProjectAlias(view.repo, remote)
      }
      if (setActiveRepo && view.repo !== activeRepo) {
        setActiveRepo(view.repo)
      }
    }
    const currentBranch = view?.head || view?.branch || ''
    if (currentBranch && setActiveBranch && currentBranch !== activeBranch) {
      setActiveBranch(currentBranch)
    }
  }, [view?.repo, view?.remoteKey, view?.remoteUrl, view?.head, view?.branch, activeRepo, activeBranch, setActiveRepo, setActiveBranch])

  useEffect(() => {
    const locate = (hash: string) => {
      if (!hash) return
      if (onLocateCommit) {
        onLocateCommit(hash)
        return
      }
      setSelectedHash(hash)
      setFocusRequest({ hash })
    }
    const onLocateEvent = (e: Event) => {
      const hash = (e as CustomEvent<{ hash?: string }>).detail?.hash
      if (typeof hash === 'string' && hash.trim()) locate(hash.trim())
    }
    window.addEventListener('yggit:locate_commit', onLocateEvent)
    const unregister = registerNavigateHandler ? registerNavigateHandler(locate) : undefined
    return () => {
      window.removeEventListener('yggit:locate_commit', onLocateEvent)
      unregister?.()
    }
  }, [onLocateCommit, registerNavigateHandler, setFocusRequest, setSelectedHash])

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
