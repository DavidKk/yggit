import {
  CONFLICT_RECORD_UPDATED_EVENT,
  fetchRemergeDiff,
  type MergeConflictRecord,
  needsConflictRecordRefresh,
  queryConflictsBatch,
  saveConflictToCache,
} from '@/lib/git/conflict-cache'
import { CONFLICT_ANALYSIS_VERSION, createEmptyConflictSummary } from '@/lib/git/conflict-types'
import * as driverModule from '@/lib/git/driver'

const mockSummary = { ...createEmptyConflictSummary(), high: 1, newEdit: 1, highestSeverity: 'high' as const }
const mockResolutions = { 'file.txt': mockSummary }

beforeEach(() => {
  jest.spyOn(driverModule, 'getDriverMode').mockReturnValue('local')
})

afterEach(() => {
  jest.restoreAllMocks()
})

const parents = ['first', 'second']
const legacy: MergeConflictRecord = { hash: 'merge', hasConflict: true, conflictFiles: ['file.txt'], status: 'conflicted', analyzedAt: 1 }

it('refreshes legacy conflict records so file region counts are available', async () => {
  const repo = 'conflict-count-cache-migration'
  await saveConflictToCache(repo, legacy)
  const updated: MergeConflictRecord = {
    ...legacy,
    conflictFileCounts: { 'file.txt': 4 },
    unresolvedConflictFiles: [],
    resolutionSummary: mockSummary,
    fileResolutions: mockResolutions,
    analysisVersion: CONFLICT_ANALYSIS_VERSION,
  }
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ conflicts: { merge: updated } }) } as Response)
  const result = await queryConflictsBatch(repo, [{ hash: 'merge', parents }])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(result.merge.conflictFileCounts).toEqual({ 'file.txt': 4 })
  await queryConflictsBatch(repo, [{ hash: 'merge', parents }])
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('keeps unavailable counts cached without repeatedly rerunning analysis', async () => {
  const repo = 'conflict-count-cache-unavailable'
  await saveConflictToCache(repo, { ...legacy, conflictFileCounts: { 'file.txt': null }, unresolvedConflictFiles: null })
  const fetchMock = jest.spyOn(globalThis, 'fetch')
  const result = await queryConflictsBatch(repo, [{ hash: 'merge', parents }])
  expect(fetchMock).not.toHaveBeenCalled()
  expect(result.merge.conflictFileCounts).toEqual({ 'file.txt': null })
})

it('refreshes counts-only records to inspect committed conflict markers', async () => {
  const repo = 'conflict-result-cache-migration'
  await saveConflictToCache(repo, { ...legacy, conflictFileCounts: { 'file.txt': 1 } })
  const updated: MergeConflictRecord = {
    ...legacy,
    conflictFileCounts: { 'file.txt': 1 },
    unresolvedConflictFiles: ['file.txt'],
    resolutionSummary: mockSummary,
    fileResolutions: mockResolutions,
    analysisVersion: CONFLICT_ANALYSIS_VERSION,
  }
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ conflicts: { merge: updated } }) } as Response)
  const result = await queryConflictsBatch(repo, [{ hash: 'merge', parents }])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(result.merge.unresolvedConflictFiles).toEqual(['file.txt'])
})

it('reuses singleton Edge driver and passes AbortSignal in edge mode', async () => {
  jest.spyOn(driverModule, 'getDriverMode').mockReturnValue('edge')
  const controller = new AbortController()
  const edgeRecord: MergeConflictRecord = {
    hash: 'edge-merge-1',
    hasConflict: true,
    conflictFiles: ['main.go'],
    conflictFileCounts: { 'main.go': 1 },
    unresolvedConflictFiles: [],
    resolutionSummary: mockSummary,
    fileResolutions: { 'main.go': mockSummary },
    analysisVersion: CONFLICT_ANALYSIS_VERSION,
    status: 'conflicted',
    analyzedAt: 2,
  }
  const detectConflictsBatch = jest.fn().mockResolvedValue({ 'edge-merge-1': edgeRecord })
  const driverSpy = jest.spyOn(driverModule, 'getGitDriver').mockReturnValue({
    mode: 'edge',
    detectConflictsBatch,
  } as unknown as driverModule.IGitDriver)

  const result = await queryConflictsBatch('edge_repo_singleton_test', [{ hash: 'edge-merge-1', parents }], controller.signal)
  expect(driverSpy).toHaveBeenCalledWith('edge')
  expect(detectConflictsBatch).toHaveBeenCalledWith('edge_repo_singleton_test', [{ hash: 'edge-merge-1', parents }], controller.signal)
  expect(result['edge-merge-1'].hasConflict).toBe(true)
})

it('keeps conflict records isolated between LOCAL and EDGE for the same repository', async () => {
  const repo = 'shared-repo-mode-switch'
  const local: MergeConflictRecord = {
    ...legacy,
    conflictFileCounts: { 'file.txt': 1 },
    unresolvedConflictFiles: [],
    resolutionSummary: mockSummary,
    fileResolutions: mockResolutions,
    analysisVersion: CONFLICT_ANALYSIS_VERSION,
  }
  const edge = { ...local, conflictFileCounts: { 'file.txt': 2 } }
  await saveConflictToCache(repo, local)
  jest.mocked(driverModule.getDriverMode).mockReturnValue('edge')
  const detectConflictsBatch = jest.fn().mockResolvedValue({ merge: edge })
  jest.spyOn(driverModule, 'getGitDriver').mockReturnValue({ mode: 'edge', detectConflictsBatch } as unknown as driverModule.IGitDriver)
  const batch = [{ hash: 'merge', parents }]

  expect(await queryConflictsBatch(repo, batch)).toEqual({ merge: edge })
  expect(detectConflictsBatch).toHaveBeenCalledTimes(1)
  jest.mocked(driverModule.getDriverMode).mockReturnValue('local')
  expect(await queryConflictsBatch(repo, batch)).toEqual({ merge: local })
})

it('identifies stale v1 conflict records and syncs server-enriched records on remerge fetch', async () => {
  const complete: MergeConflictRecord = {
    ...legacy,
    conflictFileCounts: { 'file.txt': 1 },
    unresolvedConflictFiles: [],
    resolutionSummary: mockSummary,
    fileResolutions: mockResolutions,
    analysisVersion: CONFLICT_ANALYSIS_VERSION,
  }
  expect(needsConflictRecordRefresh(null)).toBe(true)
  expect(needsConflictRecordRefresh({ ...complete, status: 'error' })).toBe(true)
  expect(needsConflictRecordRefresh({ hash: 'clean', hasConflict: false, status: 'clean', analyzedAt: 1 })).toBe(false)
  expect(needsConflictRecordRefresh({ ...complete, fileResolutions: undefined })).toBe(true)
  expect(needsConflictRecordRefresh({ ...complete, resolutionSummary: undefined })).toBe(true)
  expect(needsConflictRecordRefresh({ ...complete, analysisVersion: 1 })).toBe(true)
  expect(needsConflictRecordRefresh({ ...complete, analysisVersion: undefined })).toBe(true)
  expect(needsConflictRecordRefresh(complete)).toBe(false)

  // queryConflictsBatch refreshes stale v1 cache missing analysisVersion / fileResolutions
  const staleHash = 'a'.repeat(40)
  const repo = 'test/stale-v1-migration'
  await saveConflictToCache(repo, { ...complete, hash: staleHash, analysisVersion: 1, fileResolutions: undefined }, 'local')
  const fresh = { ...complete, hash: staleHash }
  const postMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ conflicts: { [staleHash]: fresh } }) } as Response)
  const refreshed = await queryConflictsBatch(repo, [{ hash: staleHash, parents }])
  expect(postMock).toHaveBeenCalledTimes(1)
  expect(refreshed[staleHash]?.analysisVersion).toBe(CONFLICT_ANALYSIS_VERSION)
  expect(refreshed[staleHash]?.fileResolutions).toEqual(mockResolutions)

  // fetchRemergeDiff dispatches update event even when server already populated resolutionSummary
  const eventSpy = jest.fn()
  const originalWindow = globalThis.window
  const listeners = new Map<string, Set<(e: Event) => void>>()
  if (!originalWindow) {
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: (type: string, fn: (e: Event) => void) => {
          if (!listeners.has(type)) listeners.set(type, new Set())
          listeners.get(type)!.add(fn)
        },
        removeEventListener: (type: string, fn: (e: Event) => void) => listeners.get(type)?.delete(fn),
        dispatchEvent: (e: Event) => {
          listeners.get(e.type)?.forEach((fn) => fn(e))
          return true
        },
      },
      configurable: true,
    })
  }
  const remergeHash = 'b'.repeat(40)
  const serverRecord = { ...complete, hash: remergeHash }
  jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ diff: '', files: ['file.txt'], record: serverRecord }) } as Response)
  globalThis.window.addEventListener(CONFLICT_RECORD_UPDATED_EVENT, eventSpy)
  try {
    await fetchRemergeDiff('test/remerge-sync-repo', remergeHash)
    expect(eventSpy).toHaveBeenCalledTimes(1)
  } finally {
    globalThis.window.removeEventListener(CONFLICT_RECORD_UPDATED_EVENT, eventSpy)
    if (!originalWindow) {
      delete (globalThis as { window?: Window }).window
    }
  }
})
