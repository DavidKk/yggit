/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { DebugMenuProvider, type DebugRegistration, isDebugEntryVisible, useDebugMenuEntries, useDebugMenuRegistration } from '@/components/debug/registry'
import { AgentStatusBubbleDebug } from '@/components/git/agent/AgentStatusBubbleDebug'
import { setGitUiDebugPreviewAgentBgRun } from '@/components/git/git-ui-debug'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

function EntryCounter({ onChange }: { onChange: (ids: string[]) => void }) {
  const entries = useDebugMenuEntries()
  React.useEffect(() => {
    onChange(entries.map((entry) => entry.id))
  }, [entries, onChange])
  return null
}

function ScopedModule({ id, scope }: { id: string; scope?: string[] }) {
  const entry = React.useMemo<DebugRegistration>(
    () => ({
      id,
      module: 'Test',
      scope,
      title: id,
      actions: [],
    }),
    [id, scope]
  )
  useDebugMenuRegistration(entry)
  return null
}

describe('DebugMenu scoped registration', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    setGitUiDebugPreviewAgentBgRun(false)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    setGitUiDebugPreviewAgentBgRun(false)
    await act(async () => root.unmount())
    host.remove()
  })

  it('filters entries by logical route prefixes across Edge and Local modes', () => {
    const gitEntry: DebugRegistration = { id: 'git:ui', scope: ['/git'], title: 'Git', actions: [] }
    const teamEntry: DebugRegistration = { id: 'team:setup-modes', scope: ['/settings/team', '/setup', '/login'], title: 'Team', actions: [] }
    const globalEntry: DebugRegistration = { id: 'caniuse:capabilities', title: 'CanIUse', actions: [] }

    expect(isDebugEntryVisible(gitEntry, '/git')).toBe(true)
    expect(isDebugEntryVisible(gitEntry, '/local/git/owner/repo')).toBe(true)
    expect(isDebugEntryVisible(gitEntry, '/workdesk')).toBe(false)
    expect(isDebugEntryVisible(gitEntry, '/settings/team')).toBe(false)
    expect(isDebugEntryVisible(gitEntry, '/git-other')).toBe(false)

    expect(isDebugEntryVisible(teamEntry, '/settings/team')).toBe(true)
    expect(isDebugEntryVisible(teamEntry, '/local/settings/team/new')).toBe(true)
    expect(isDebugEntryVisible(teamEntry, '/setup')).toBe(true)
    expect(isDebugEntryVisible(teamEntry, '/login')).toBe(true)
    expect(isDebugEntryVisible(teamEntry, '/git')).toBe(false)

    expect(isDebugEntryVisible(globalEntry, '/workdesk')).toBe(true)
  })

  it('registers on module mount and unregisters on module unmount', async () => {
    let seen: string[] = []
    const onChange = (ids: string[]) => {
      seen = ids
    }

    await act(async () => {
      root.render(
        <DebugMenuProvider>
          <EntryCounter onChange={onChange} />
          <ScopedModule id="git:guide" scope={['/git']} />
        </DebugMenuProvider>
      )
    })
    expect(seen).toEqual(['git:guide'])

    await act(async () => {
      root.render(
        <DebugMenuProvider>
          <EntryCounter onChange={onChange} />
        </DebugMenuProvider>
      )
    })
    expect(seen).toEqual([])
  })

  it('registers AgentStatusBubbleDebug only when panel is open or an Agent preview is active', async () => {
    let seen: string[] = []
    const onChange = (ids: string[]) => {
      seen = ids
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <DebugMenuProvider>
            <EntryCounter onChange={onChange} />
            <AgentStatusBubbleDebug panelOpen={false} />
          </DebugMenuProvider>
        </LocaleProvider>
      )
    })
    expect(seen).toEqual([])

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <DebugMenuProvider>
            <EntryCounter onChange={onChange} />
            <AgentStatusBubbleDebug panelOpen />
          </DebugMenuProvider>
        </LocaleProvider>
      )
    })
    expect(seen).toEqual(['agent:ui'])

    // Even when collapsed, keep entry registered while a preview toggle is active so it can be cleared.
    await act(async () => {
      setGitUiDebugPreviewAgentBgRun(true)
    })
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <DebugMenuProvider>
            <EntryCounter onChange={onChange} />
            <AgentStatusBubbleDebug panelOpen={false} />
          </DebugMenuProvider>
        </LocaleProvider>
      )
    })
    expect(seen).toEqual(['agent:ui'])

    // Turning the active preview off removes the entry again while collapsed.
    await act(async () => {
      setGitUiDebugPreviewAgentBgRun(false)
    })
    expect(seen).toEqual([])
  })
})
