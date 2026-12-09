import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { LocalRefSnapshotEntry } from '@/lib/workdesk/delta-types'
import { captureAndBuildLocalDelta, diffRefSnapshots } from '@/services/git/workdesk-delta'
import { inspectLocalDeltaSnapshot } from '@/services/git/workdesk-delta-store'

function gitSync(cwd: string, args: string[], envOverrides?: Record<string, string>): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Init Bot',
      GIT_AUTHOR_EMAIL: 'init@example.com',
      GIT_COMMITTER_NAME: 'Init Bot',
      GIT_COMMITTER_EMAIL: 'init@example.com',
      ...envOverrides,
    },
  }).trim()
}

describe('workdesk-delta snapshot diffing and staged L0/L1 store', () => {
  let tmpRoot: string
  let repoDir: string
  let storeDir: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-delta-test-'))
    repoDir = path.join(tmpRoot, 'repo')
    storeDir = path.join(tmpRoot, 'store')
    fs.mkdirSync(repoDir, { recursive: true })
    fs.mkdirSync(storeDir, { recursive: true })

    gitSync(repoDir, ['init', '-b', 'main'])
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Test Repo\n', 'utf8')
    gitSync(repoDir, ['add', '.'])
    gitSync(repoDir, ['commit', '-m', 'chore: initial commit'])

    // Create a nested feature branch and a throwaway branch
    gitSync(repoDir, ['checkout', '-b', 'feat/checkout'])
    fs.mkdirSync(path.join(repoDir, 'src', 'payment'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'src', 'payment', 'refund.ts'), 'export const v = 1\n', 'utf8')
    gitSync(repoDir, ['add', '.'])
    gitSync(repoDir, ['commit', '-m', 'feat: scaffold checkout'])

    gitSync(repoDir, ['checkout', '-b', 'feat/temp', 'main'])
    gitSync(repoDir, ['checkout', 'main'])
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('keeps L0 lean without authors or file arrays while allowing on-demand staged drill-down', async () => {
    const baseline = await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })
    expect(baseline.skeleton.isBaselineInit).toBe(true)
    expect(baseline.skeleton.anomalies).toHaveLength(0)

    // Two different authors push changes touching a sensitive payment directory on a nested branch
    gitSync(repoDir, ['checkout', 'feat/checkout'])
    fs.writeFileSync(path.join(repoDir, 'src', 'payment', 'refund.ts'), 'export const v = 2\n', 'utf8')
    gitSync(repoDir, ['add', '.'])
    gitSync(repoDir, ['commit', '-m', 'fix: update refund validation'], {
      GIT_AUTHOR_NAME: 'Alice',
      GIT_AUTHOR_EMAIL: 'alice@example.com',
      GIT_COMMITTER_NAME: 'Alice',
      GIT_COMMITTER_EMAIL: 'alice@example.com',
    })

    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'tests', 'refund.spec.ts'), 'test("ok", () => {})\n', 'utf8')
    gitSync(repoDir, ['add', '.'])
    gitSync(repoDir, ['commit', '-m', 'test: add refund test'], {
      GIT_AUTHOR_NAME: 'Bob',
      GIT_AUTHOR_EMAIL: 'bob@example.com',
      GIT_COMMITTER_NAME: 'Bob',
      GIT_COMMITTER_EMAIL: 'bob@example.com',
    })

    const delta = await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })
    expect(delta.skeleton.isBaselineInit).toBe(false)
    expect(delta.skeleton.totalCommits).toBe(2)

    const checkoutGroup = delta.skeleton.groups.find((g) => g.branch === 'feat/checkout')
    expect(checkoutGroup).toBeDefined()
    expect(checkoutGroup?.contributorsCount).toBe(2)
    expect(checkoutGroup?.riskFlags).toEqual(expect.arrayContaining(['multi_contributor', 'sensitive_path']))

    // Ensure raw author names and exact file paths were stripped from L0 skeleton
    const l0Text = JSON.stringify(delta.skeleton)
    expect(l0Text).not.toContain('Alice')
    expect(l0Text).not.toContain('Bob')
    expect(l0Text).not.toContain('src/payment/refund.ts')

    // Drill down via staged snapshot query service
    const authorsRes = inspectLocalDeltaSnapshot({ snapshotId: delta.skeleton.snapshotId, view: 'authors', branch: 'feat/checkout' }, storeDir)
    expect(authorsRes.ok).toBe(true)
    expect(authorsRes.total).toBe(2)
    expect(authorsRes.items.map((i) => i.author)).toEqual(expect.arrayContaining(['Alice', 'Bob']))

    const filesRes = inspectLocalDeltaSnapshot({ snapshotId: delta.skeleton.snapshotId, view: 'files', pathPrefix: 'src/payment/' }, storeDir)
    expect(filesRes.ok).toBe(true)
    expect(filesRes.items[0]).toMatchObject({ path: 'src/payment/refund.ts', branch: 'feat/checkout', isHighRisk: true })
  })

  it('detects nested branch non-fast-forward history rewrites and vanished refs locally', async () => {
    await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })

    // Advance feat/checkout then rewrite it (reset + new commit) and delete feat/temp
    gitSync(repoDir, ['checkout', 'feat/checkout'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'wip: will be replaced'])
    const beforeRewrite = await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })
    const oldCheckoutOid = gitSync(repoDir, ['rev-parse', '--short=7', 'HEAD'])
    expect(beforeRewrite.skeleton.anomalies).toHaveLength(0)

    gitSync(repoDir, ['reset', '--hard', 'HEAD~1'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'refactor: rewritten history'])
    gitSync(repoDir, ['checkout', 'main'])
    gitSync(repoDir, ['branch', '-D', 'feat/temp'])

    const afterRewrite = await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })
    const rewriteAnomaly = afterRewrite.skeleton.anomalies.find((a) => a.branch === 'feat/checkout')
    const vanishedAnomaly = afterRewrite.skeleton.anomalies.find((a) => a.branch === 'feat/temp')

    expect(rewriteAnomaly).toBeDefined()
    expect(rewriteAnomaly?.kind).toBe('non_ff_rewrite')
    expect(rewriteAnomaly?.prevShortOid).toBe(oldCheckoutOid)

    expect(vanishedAnomaly).toBeDefined()
    expect(vanishedAnomaly?.kind).toBe('ref_vanished')

    const evidenceRes = inspectLocalDeltaSnapshot({ snapshotId: afterRewrite.skeleton.snapshotId, view: 'evidence', branch: 'feat/checkout' }, storeDir)
    expect(evidenceRes.ok).toBe(true)
    expect(evidenceRes.total).toBe(1)
    expect(evidenceRes.items[0]).toMatchObject({ branch: 'feat/checkout', kind: 'non_ff_rewrite' })
  })

  it('detects behind-to-ahead flips across snapshots and folds overflow groups cleanly', async () => {
    const headOid = gitSync(repoDir, ['rev-parse', 'HEAD'])
    const prevRefs: Record<string, LocalRefSnapshotEntry> = {
      'refs/heads/main': {
        ref: 'refs/heads/main',
        name: 'main',
        kind: 'local',
        tipOid: headOid,
        upstream: 'origin/main',
        ahead: 0,
        behind: 4,
      },
    }

    gitSync(repoDir, ['checkout', 'main'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'feat: local advance after flip'])
    const newHeadOid = gitSync(repoDir, ['rev-parse', 'HEAD'])
    const currRefs: Record<string, LocalRefSnapshotEntry> = {
      'refs/heads/main': {
        ref: 'refs/heads/main',
        name: 'main',
        kind: 'local',
        tipOid: newHeadOid,
        upstream: 'origin/main',
        ahead: 1,
        behind: 0,
      },
    }

    const anomalies = await diffRefSnapshots(repoDir, prevRefs, currRefs)
    expect(anomalies).toHaveLength(1)
    expect(anomalies[0].kind).toBe('behind_to_ahead_flip')
    expect(anomalies[0].prevBehind).toBe(4)
    expect(anomalies[0].currAhead).toBe(1)

    // Verify Top-N truncation counts remaining groups cleanly
    await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir })
    gitSync(repoDir, ['checkout', '-b', 'feat/extra-1', 'main'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'one'])
    gitSync(repoDir, ['checkout', '-b', 'feat/extra-2', 'main'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'two'])
    gitSync(repoDir, ['checkout', 'feat/checkout'])
    gitSync(repoDir, ['commit', '--allow-empty', '-m', 'three'])

    const truncated = await captureAndBuildLocalDelta({ repo: repoDir, storeBaseDir: storeDir, maxGroups: 2 })
    expect(truncated.skeleton.groups).toHaveLength(2)
    expect(truncated.skeleton.remainingGroupsCount).toBe(1)
    expect(truncated.skeleton.remainingCommitsCount).toBeGreaterThanOrEqual(1)
  })
})
