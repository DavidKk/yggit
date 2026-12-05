/** @jest-environment jsdom */

import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useGitAgentSpotlightSync } from '@/components/git/hooks/useGitAgentSpotlightSync'
import { AgentContext, type AgentContextValue } from '@/lib/agent/agent-context'
import { SpotlightContext, type SpotlightContextValue } from '@/lib/agent/spotlight-context'
import type { GitLogView } from '@/lib/git/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

function makeView(repo = '/tmp/admin', head = 'main'): GitLogView {
  return {
    repo,
    displayPath: 'admin',
    head,
    branch: head,
    remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
    branches: [],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('useGitAgentSpotlightSync', () => {
  it('syncs repo and branch cleanly without re-render loops when AgentContext identity updates', async () => {
    const setActiveRepoSpy = jest.fn()
    const setActiveBranchSpy = jest.fn()
    let renderCount = 0

    function Harness({ view }: { view: GitLogView }) {
      const [activeRepo, setActiveRepoState] = useState('')
      const [activeBranch, setActiveBranchState] = useState('')
      const [selectedHash, setSelectedHash] = useState('')
      const [selectedFile, setSelectedFile] = useState('')

      const setActiveRepo = (repo: string) => {
        setActiveRepoSpy(repo)
        setActiveRepoState(repo)
      }
      const setActiveBranch = (branch: string) => {
        setActiveBranchSpy(branch)
        setActiveBranchState(branch)
      }

      // Intentionally pass a fresh object on every render (mirrors unmemoized/volatile context value)
      const agentValue = {
        activeRepo,
        activeBranch,
        setActiveRepo,
        setActiveBranch,
      } as unknown as AgentContextValue

      const spotlightValue = {
        registerNavigateHandler: undefined,
        codeAnnotation: null,
      } as unknown as SpotlightContextValue

      function Inner() {
        renderCount += 1
        useGitAgentSpotlightSync({
          view,
          selectedHash,
          selectedFile,
          setSelectedHash,
          setSelectedFile,
          setFocusRequest: jest.fn(),
          setConflictViewActive: jest.fn(),
        })
        return null
      }

      return (
        <AgentContext.Provider value={agentValue}>
          <SpotlightContext.Provider value={spotlightValue}>
            <Inner />
          </SpotlightContext.Provider>
        </AgentContext.Provider>
      )
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(<Harness view={makeView('/tmp/admin', 'main')} />)
      })

      expect(setActiveRepoSpy).toHaveBeenCalledTimes(1)
      expect(setActiveRepoSpy).toHaveBeenCalledWith('/tmp/admin')
      expect(setActiveBranchSpy).toHaveBeenCalledTimes(1)
      expect(setActiveBranchSpy).toHaveBeenCalledWith('main')
      expect(renderCount).toBeLessThanOrEqual(4)

      // Re-rendering parent with fresh agent object reference must NOT invoke setters again when values already match
      await act(async () => {
        root.render(<Harness view={makeView('/tmp/admin', 'main')} />)
      })

      expect(setActiveRepoSpy).toHaveBeenCalledTimes(1)
      expect(setActiveBranchSpy).toHaveBeenCalledTimes(1)
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })
})
