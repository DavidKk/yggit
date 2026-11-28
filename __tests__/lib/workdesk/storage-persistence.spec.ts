/** @jest-environment jsdom */
import { loadWorkdeskStore, saveWorkdeskStore } from '@/lib/workdesk/storage'
import type { WorkdeskStoreData } from '@/lib/workdesk/types'

let currentMode: 'local' | 'edge' = 'edge'

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => currentMode,
}))

describe('Workdesk storage persistence', () => {
  beforeEach(() => {
    currentMode = 'edge'
    window.localStorage.clear()
    jest.restoreAllMocks()
  })

  it('loads persisted findings-only snapshots without requiring precomputed cards in Edge and Local modes', async () => {
    const snapshot: WorkdeskStoreData = {
      version: 1,
      lastChecked: 1_700_000_000_000,
      findings: [
        {
          id: 'finding-1',
          fingerprint: 'fp-1',
          repoId: '/tmp/fixture',
          repoAlias: 'fixture',
          kind: 'merge',
          source: 'git',
          severity: 'warning',
          lifecycle: 'open',
          freshness: 'fresh',
          target: { name: 'feat/a' },
          observedAt: 1_700_000_000_000,
          baseCommitOid: 'a'.repeat(40),
          engineVersion: '1',
          evidence: {},
        },
      ],
    }

    await saveWorkdeskStore(snapshot)
    const restoredEdge = await loadWorkdeskStore()
    expect(restoredEdge).not.toBeNull()
    expect(restoredEdge?.lastChecked).toBe(snapshot.lastChecked)
    expect(restoredEdge?.findings).toHaveLength(1)

    currentMode = 'local'
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, data: snapshot }),
    })) as unknown as typeof fetch

    const restoredLocal = await loadWorkdeskStore()
    expect(restoredLocal).not.toBeNull()
    expect(restoredLocal?.findings).toHaveLength(1)
  })
})
