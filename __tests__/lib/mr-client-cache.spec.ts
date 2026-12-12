/** @jest-environment jsdom */
import {
  buildMrDetailCacheKey,
  buildMrListCacheKey,
  clearMrClientCache,
  isMrDetailCacheFresh,
  isMrListCacheFresh,
  MR_DETAIL_FRESH_MS,
  MR_LIST_FRESH_MS,
  readCachedMrDetail,
  readCachedMrList,
  writeCachedMrDetail,
  writeCachedMrList,
} from '@/lib/git/mr-client-cache'

describe('MR client stale-while-revalidate cache', () => {
  beforeEach(() => {
    clearMrClientCache()
  })

  it('stores and reads MR list entries with freshness windows and repo-scoped invalidation', () => {
    const keyA = buildMrListCacheKey({ mode: 'local', repo: '/tmp/repo-a', scope: 'open' })
    const keyB = buildMrListCacheKey({ mode: 'local', repo: '/tmp/repo-b', scope: 'current', branch: 'main' })
    const now = 1_000_000

    writeCachedMrList(keyA, {
      status: { state: 'ready', provider: 'gitlab', host: 'git.example.com', apiBaseUrl: 'https://git.example.com/api/v4', repoSlug: 'a/b', username: 'alice' },
      items: [],
      totalCount: 5,
      cachedAt: now,
    })
    writeCachedMrList(keyB, {
      status: { state: 'ready', provider: 'gitlab', host: 'git.example.com', apiBaseUrl: 'https://git.example.com/api/v4', repoSlug: 'c/d', username: 'alice' },
      items: [],
      totalCount: 2,
      cachedAt: now,
    })

    const hitA = readCachedMrList(keyA)
    expect(hitA?.totalCount).toBe(5)
    expect(isMrListCacheFresh(hitA!, now + MR_LIST_FRESH_MS - 1)).toBe(true)
    expect(isMrListCacheFresh(hitA!, now + MR_LIST_FRESH_MS)).toBe(false)

    clearMrClientCache('/tmp/repo-a')
    expect(readCachedMrList(keyA)).toBeNull()
    expect(readCachedMrList(keyB)?.totalCount).toBe(2)
  })

  it('caches both MR details and negative null lookups within MR_DETAIL_FRESH_MS', () => {
    const detailKey = buildMrDetailCacheKey({ mode: 'local', repo: '/tmp/repo-a', commitHash: '625208ef' })
    const emptyKey = buildMrDetailCacheKey({ mode: 'local', repo: '/tmp/repo-a', commitHash: '0000000' })
    const now = 5_000_000

    writeCachedMrDetail(
      detailKey,
      {
        number: 720,
        provider: 'gitlab',
        title: 'fix: apm',
        state: 'open',
        isDraft: false,
        sourceBranch: 'feat/a',
        targetBranch: 'main',
        headSha: '625208ef',
        mergeableStatus: 'conflicting',
        author: { username: 'alice' },
        webUrl: 'https://git.example.com/mr/720',
        updatedAt: '2026-12-11T00:00:00Z',
      },
      now
    )
    writeCachedMrDetail(emptyKey, null, now)

    const hitDetail = readCachedMrDetail(detailKey)
    const hitEmpty = readCachedMrDetail(emptyKey)
    expect(hitDetail?.detail?.number).toBe(720)
    expect(hitEmpty?.detail).toBeNull()
    expect(isMrDetailCacheFresh(hitDetail!, now + MR_DETAIL_FRESH_MS - 1)).toBe(true)
    expect(isMrDetailCacheFresh(hitEmpty!, now + MR_DETAIL_FRESH_MS)).toBe(false)
  })
})
