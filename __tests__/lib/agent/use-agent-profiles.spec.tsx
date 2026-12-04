/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { DEFAULT_BROWSER_AI_PROFILE } from '@/lib/agent/model-profiles'
import { type ResolvedProfileSnapshot, useAgentProfiles } from '@/lib/agent/use-agent-profiles'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
}))

const mockGetBrowserAiAvailability = jest.fn(async () => ({ status: 'available' as const }))
jest.mock('@/lib/agent/browser-ai', () => ({
  getBrowserAiAvailability: () => mockGetBrowserAiAvailability(),
}))

describe('useAgentProfiles local startup gate', () => {
  let root: Root
  let host: HTMLDivElement
  const origFetch = global.fetch

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    global.fetch = origFetch
    await act(async () => {
      root.unmount()
    })
    host.remove()
    jest.clearAllMocks()
  })

  it('waits for pending /api/git/agent/profiles fetch in local mode before resolving active config', async () => {
    let resolveProfiles!: (res: Response) => void
    global.fetch = jest.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveProfiles = resolve
        })
    ) as unknown as typeof fetch

    let ensureFn!: () => Promise<ResolvedProfileSnapshot>
    function Harness() {
      const api = useAgentProfiles('/local/git/repo')
      ensureFn = api.ensureProfilesLoaded
      return null
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const pendingSnap = ensureFn()
    await act(async () => {
      resolveProfiles({
        ok: true,
        json: async () => ({
          stored: {
            profiles: [DEFAULT_BROWSER_AI_PROFILE],
            activeId: DEFAULT_BROWSER_AI_PROFILE.id,
          },
        }),
      } as unknown as Response)
      await Promise.resolve()
    })

    const resolved = await pendingSnap
    expect(resolved.activeProfileId).toBe(DEFAULT_BROWSER_AI_PROFILE.id)
    expect(resolved.config.provider).toBe('browser-ai')
  })

  it('prefers native Browser AI over unauthenticated cloud default when local vault is empty', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ stored: null }),
    })) as unknown as typeof fetch

    let ensureFn!: () => Promise<ResolvedProfileSnapshot>
    function Harness() {
      const api = useAgentProfiles('/local/git/repo')
      ensureFn = api.ensureProfilesLoaded
      return null
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const resolved = await ensureFn()
    expect(resolved.activeProfileId).toBe(DEFAULT_BROWSER_AI_PROFILE.id)
    expect(resolved.config.provider).toBe('browser-ai')
  })
})
