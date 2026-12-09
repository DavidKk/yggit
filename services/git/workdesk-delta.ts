import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'

import type {
  DeltaBranchGroupL0,
  DeltaRiskFlag,
  DeltaSkeletonL0,
  DeltaWorkdeskHeadline,
  LocalRefSnapshotEntry,
  LocalRepoBaselineSnapshot,
  RefRewriteAnomaly,
  RefRewriteAnomalyKind,
  StagedDeltaBundle,
  StagedDeltaCommit,
  StagedDeltaFileHotspot,
} from '@/lib/workdesk/delta-types'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { resolveGitRepo } from '@/services/git/read'
import { buildRepoSnapshotKey, readLocalRepoBaseline, writeLocalRepoBaseline, writeStagedDeltaBundle } from '@/services/git/workdesk-delta-store'

const execFileAsync = promisify(execFile)

const GIT_READ_TIMEOUT_MS = 5000
const GIT_MAX_BUFFER = 6 * 1024 * 1024
const MAX_ANCESTOR_CHECKS = 20
const MAX_CHANGED_BRANCHES = 25
const MAX_COMMITS_PER_BRANCH = 60
const DEFAULT_L0_MAX_GROUPS = 20
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
const SENSITIVE_PATH_RE = /(auth|pay|payment|billing|migration|migrations|schema|security|credential|secret|\.github\/workflows)/i

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: GIT_MAX_BUFFER,
    timeout: GIT_READ_TIMEOUT_MS,
    encoding: 'utf8',
  })
  return stdout
}

async function runReadOnlyGitExitCode(repoRoot: string, args: string[]): Promise<number> {
  try {
    await runReadOnlyGit(repoRoot, args)
    return 0
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'number') {
      return (err as { code: number }).code
    }
    return 1
  }
}

function parseTrackCounts(track: string): { ahead: number; behind: number } {
  const aheadMatch = /ahead\s+(\d+)/i.exec(track)
  const behindMatch = /behind\s+(\d+)/i.exec(track)
  return {
    ahead: aheadMatch ? Number.parseInt(aheadMatch[1], 10) : 0,
    behind: behindMatch ? Number.parseInt(behindMatch[1], 10) : 0,
  }
}

function refDisplayName(ref: string): { name: string; kind: 'local' | 'remote' } {
  if (ref.startsWith('refs/remotes/')) {
    return { name: ref.slice('refs/remotes/'.length), kind: 'remote' }
  }
  return { name: ref.replace(/^refs\/heads\//, ''), kind: 'local' }
}

/**
 * Collects exact `ref -> tipOid` snapshot for all local and remote-tracking branches,
 * avoiding nested `refs/heads/feat/*` staleness from directory-level mtime stats.
 */
export async function collectLocalRefSnapshots(repoRoot: string): Promise<Record<string, LocalRefSnapshotEntry>> {
  const stdout = await runReadOnlyGit(repoRoot, ['for-each-ref', 'refs/heads', 'refs/remotes', '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track)'])
  const refs: Record<string, LocalRefSnapshotEntry> = {}
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const [ref, tipOid, upstream = '', track = ''] = line.split('\0')
    if (!ref || !tipOid || ref.endsWith('/HEAD')) continue
    const { name, kind } = refDisplayName(ref)
    const { ahead, behind } = parseTrackCounts(track)
    refs[ref] = {
      ref,
      name,
      kind,
      tipOid,
      ...(upstream ? { upstream } : {}),
      ahead,
      behind,
    }
  }
  return refs
}

export async function diffRefSnapshots(
  repoRoot: string,
  prevRefs: Record<string, LocalRefSnapshotEntry>,
  currRefs: Record<string, LocalRefSnapshotEntry>
): Promise<RefRewriteAnomaly[]> {
  const anomalies: RefRewriteAnomaly[] = []

  // 1. Tracked branches present before that disappeared now
  for (const prev of Object.values(prevRefs)) {
    if (!currRefs[prev.ref]) {
      anomalies.push({
        id: `anom_${anomalies.length + 1}`,
        ref: prev.ref,
        branch: prev.name,
        kind: 'ref_vanished',
        prevShortOid: prev.tipOid.slice(0, 7),
        currShortOid: '',
        prevOid: prev.tipOid,
        prevAhead: prev.ahead,
        prevBehind: prev.behind,
        currAhead: 0,
        currBehind: 0,
        summary: `${prev.name} (previously at ${prev.tipOid.slice(0, 7)}) is no longer present in local refs.`,
      })
    }
  }

  // 2. Compare changed tips & behind->ahead flips (bounded to protect huge multi-branch repos)
  const changedEntries = Object.values(currRefs).filter((curr) => {
    const prev = prevRefs[curr.ref]
    return prev && prev.tipOid !== curr.tipOid
  })

  for (const curr of changedEntries.slice(0, MAX_ANCESTOR_CHECKS)) {
    const prev = prevRefs[curr.ref]
    if (!prev) continue

    const isAncCode = await runReadOnlyGitExitCode(repoRoot, ['merge-base', '--is-ancestor', prev.tipOid, curr.tipOid])
    let anomalyKind: RefRewriteAnomalyKind | null = null

    if (isAncCode !== 0) {
      const objExists = await runReadOnlyGitExitCode(repoRoot, ['cat-file', '-e', `${prev.tipOid}^{commit}`])
      anomalyKind = objExists === 0 ? 'non_ff_rewrite' : 'old_tip_unreachable'
    } else if (prev.behind > 0 && prev.ahead === 0 && curr.ahead > 0) {
      anomalyKind = 'behind_to_ahead_flip'
    }

    if (anomalyKind) {
      const shortPrev = prev.tipOid.slice(0, 7)
      const shortCurr = curr.tipOid.slice(0, 7)
      const detail =
        anomalyKind === 'behind_to_ahead_flip'
          ? `${curr.name} shifted from behind ${prev.behind} to ahead ${curr.ahead} (${shortPrev} -> ${shortCurr}).`
          : `${curr.name} baseline ${shortPrev} is no longer an ancestor of ${shortCurr}.`
      anomalies.push({
        id: `anom_${anomalies.length + 1}`,
        ref: curr.ref,
        branch: curr.name,
        kind: anomalyKind,
        prevShortOid: shortPrev,
        currShortOid: shortCurr,
        prevOid: prev.tipOid,
        currOid: curr.tipOid,
        prevAhead: prev.ahead,
        prevBehind: prev.behind,
        currAhead: curr.ahead,
        currBehind: curr.behind,
        summary: detail,
      })
    }
  }

  return anomalies
}

function parseCommitLogWithFiles(stdout: string, branch: string, groupId: string, baseRiskFlags: DeltaRiskFlag[]): StagedDeltaCommit[] {
  const commits: StagedDeltaCommit[] = []
  const blocks = stdout.split('__YGG_COMMIT__\n').filter(Boolean)
  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    const header = lines[0]?.trim()
    if (!header) continue
    const [oid, shortOid, author = 'unknown', authorEmail = '', committedAt = '', ...subjectParts] = header.split('\x1f')
    if (!oid) continue
    const subject = subjectParts.join(' ')
    const files = lines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
    const flags = new Set<DeltaRiskFlag>(baseRiskFlags)
    if (files.some((f) => SENSITIVE_PATH_RE.test(f))) {
      flags.add('sensitive_path')
    }
    commits.push({
      oid,
      shortOid: shortOid || oid.slice(0, 7),
      branch,
      groupId,
      author,
      ...(authorEmail ? { authorEmail } : {}),
      committedAt,
      subject,
      files,
      riskFlags: Array.from(flags),
    })
  }
  return commits
}

function extractTopModule(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean)
  if (parts.length <= 1) return parts[0] || 'root'
  if (parts.length === 2) return `${parts[0]}/`
  return `${parts[0]}/${parts[1]}/`
}

async function readBranchCommits(
  repoRoot: string,
  curr: LocalRefSnapshotEntry,
  prev: LocalRefSnapshotEntry | undefined,
  headTipOid: string | undefined,
  anomaliesForRef: RefRewriteAnomaly[],
  groupId: string
): Promise<StagedDeltaCommit[]> {
  const hasRewrite = anomaliesForRef.some((a) => a.kind === 'non_ff_rewrite' || a.kind === 'old_tip_unreachable')
  const baseRisk: DeltaRiskFlag[] = hasRewrite ? ['rewrite'] : []

  let revArg = ''
  if (prev && !hasRewrite) {
    revArg = `${prev.tipOid}..${curr.tipOid}`
  } else if (hasRewrite) {
    revArg = curr.tipOid
  } else if (headTipOid && headTipOid !== curr.tipOid) {
    revArg = `${headTipOid}..${curr.tipOid}`
  } else {
    revArg = curr.tipOid
  }

  const maxCount = !prev && !headTipOid ? 15 : hasRewrite ? 30 : MAX_COMMITS_PER_BRANCH
  const format = '__YGG_COMMIT__%n%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s'
  let stdout = ''
  try {
    stdout = await runReadOnlyGit(repoRoot, ['log', `-n`, String(maxCount), `--format=${format}`, '--name-only', revArg])
  } catch {
    // Fallback to bounded walk of current tip if excluded base is invalid/unborn
    stdout = await runReadOnlyGit(repoRoot, ['log', `-n`, '25', `--format=${format}`, '--name-only', curr.tipOid]).catch(() => '')
  }

  return parseCommitLogWithFiles(stdout, curr.name, groupId, baseRisk)
}

export interface CaptureLocalDeltaInput {
  repo: string
  repoAlias?: string
  workdeskHeadlines?: DeltaWorkdeskHeadline[]
  advanceBaseline?: boolean
  maxGroups?: number
  storeBaseDir?: string
}

/**
 * Computes baseline ref diff + compressed L0 skeleton and persists full L1/L2 staged bundle.
 */
export async function captureAndBuildLocalDelta(input: CaptureLocalDeltaInput): Promise<StagedDeltaBundle> {
  const repoRoot = await resolveGitRepo(input.repo)
  const repoKey = buildRepoSnapshotKey(repoRoot)
  const repoAlias = input.repoAlias?.trim() || path.basename(repoRoot) || repoKey
  const prevBaseline = readLocalRepoBaseline(repoKey, input.storeBaseDir)
  const currRefs = await collectLocalRefSnapshots(repoRoot)
  const now = Date.now()
  const snapshotId = `snap_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`

  const isBaselineInit = !prevBaseline
  const anomalies = prevBaseline ? await diffRefSnapshots(repoRoot, prevBaseline.refs, currRefs) : []
  const anomalyByRef = new Map<string, RefRewriteAnomaly[]>()
  for (const item of anomalies) {
    const arr = anomalyByRef.get(item.ref) || []
    arr.push(item)
    anomalyByRef.set(item.ref, arr)
  }

  const headRefName = (await runReadOnlyGit(repoRoot, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim()
  const headTipOid = headRefName ? currRefs[headRefName]?.tipOid : undefined

  const changedOrNew = prevBaseline
    ? Object.values(currRefs).filter((curr) => {
        const prev = prevBaseline.refs[curr.ref]
        return !prev || prev.tipOid !== curr.tipOid
      })
    : headRefName && currRefs[headRefName]
      ? [currRefs[headRefName]]
      : []

  // Prioritize refs with anomalies first so critical branches never get skipped by branch cap
  changedOrNew.sort((a, b) => {
    const aAnom = anomalyByRef.has(a.ref) ? 1 : 0
    const bAnom = anomalyByRef.has(b.ref) ? 1 : 0
    if (aAnom !== bAnom) return bAnom - aAnom
    return (a.kind === 'local' ? 0 : 1) - (b.kind === 'local' ? 0 : 1)
  })

  const commits: StagedDeltaCommit[] = []
  const groupsAll: DeltaBranchGroupL0[] = []
  const fileStatsMap = new Map<string, { path: string; branch: string; touches: number; authors: Set<string> }>()

  for (const [idx, curr] of changedOrNew.slice(0, MAX_CHANGED_BRANCHES).entries()) {
    const groupId = `grp_${idx + 1}`
    const prev = prevBaseline?.refs[curr.ref]
    const refAnoms = anomalyByRef.get(curr.ref) || []
    const branchCommits = await readBranchCommits(repoRoot, curr, prev, headTipOid, refAnoms, groupId)
    if (branchCommits.length === 0 && refAnoms.length === 0) continue

    commits.push(...branchCommits)

    const authors = new Set<string>()
    const uniqueFiles = new Set<string>()
    const moduleCounts = new Map<string, number>()
    const flags = new Set<DeltaRiskFlag>()

    for (const a of refAnoms) {
      if (a.kind === 'ref_vanished') flags.add('vanished')
      else flags.add('rewrite')
    }

    for (const c of branchCommits) {
      authors.add(c.author)
      for (const f of c.riskFlags) flags.add(f)
      for (const file of c.files) {
        uniqueFiles.add(file)
        const mod = extractTopModule(file)
        moduleCounts.set(mod, (moduleCounts.get(mod) || 0) + 1)
        const statKey = `${curr.name}::${file}`
        const stat = fileStatsMap.get(statKey) || { path: file, branch: curr.name, touches: 0, authors: new Set<string>() }
        stat.touches += 1
        stat.authors.add(c.author)
        fileStatsMap.set(statKey, stat)
      }
    }

    if (authors.size > 1) flags.add('multi_contributor')
    if (branchCommits.length >= 10 || uniqueFiles.size >= 25) flags.add('large_churn')

    const topModules = Array.from(moduleCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([m]) => m)

    const lead = branchCommits[0]
    groupsAll.push({
      groupId,
      branch: curr.name,
      ref: curr.ref,
      topModules,
      commitCount: branchCommits.length,
      fileCount: uniqueFiles.size,
      contributorsCount: authors.size,
      riskFlags: Array.from(flags),
      anomalyKinds: refAnoms.map((a) => a.kind),
      sampleOid: lead?.shortOid || curr.tipOid.slice(0, 7),
      sampleSubject: lead?.subject || (refAnoms[0]?.summary ?? ''),
    })
  }

  // Add synthetic group entries for vanished refs so L0 never drops vanished alerts
  for (const vanished of anomalies.filter((a) => a.kind === 'ref_vanished')) {
    if (!groupsAll.some((g) => g.ref === vanished.ref)) {
      groupsAll.unshift({
        groupId: `grp_vanished_${groupsAll.length + 1}`,
        branch: vanished.branch,
        ref: vanished.ref,
        topModules: [],
        commitCount: 0,
        fileCount: 0,
        contributorsCount: 0,
        riskFlags: ['vanished'],
        anomalyKinds: ['ref_vanished'],
        sampleOid: vanished.prevShortOid,
        sampleSubject: vanished.summary,
      })
    }
  }

  groupsAll.sort((a, b) => {
    const score = (g: DeltaBranchGroupL0) =>
      (g.anomalyKinds.length > 0 ? 1000 : 0) + (g.riskFlags.includes('sensitive_path') ? 200 : 0) + (g.riskFlags.includes('multi_contributor') ? 100 : 0) + g.commitCount
    return score(b) - score(a)
  })

  const maxGroups = Math.max(1, input.maxGroups ?? DEFAULT_L0_MAX_GROUPS)
  const keptGroups = groupsAll.slice(0, maxGroups)
  const droppedGroups = groupsAll.slice(maxGroups)
  const remainingCommitsCount = droppedGroups.reduce((acc, g) => acc + g.commitCount, 0)

  const totalUniqueFiles = new Set(commits.flatMap((c) => c.files)).size
  const fileHotspots: StagedDeltaFileHotspot[] = Array.from(fileStatsMap.values())
    .map((stat) => ({
      path: stat.path,
      branch: stat.branch,
      touches: stat.touches,
      contributorsCount: stat.authors.size,
      isHighRisk: stat.authors.size > 1 || SENSITIVE_PATH_RE.test(stat.path),
    }))
    .sort((a, b) => (b.isHighRisk ? 1 : 0) - (a.isHighRisk ? 1 : 0) || b.touches - a.touches)

  const anomalyEvidence: Record<string, Record<string, unknown>> = {}
  for (const a of anomalies) {
    anomalyEvidence[a.id] = {
      ref: a.ref,
      branch: a.branch,
      kind: a.kind,
      prevOid: a.prevOid,
      currOid: a.currOid,
      prevAhead: a.prevAhead,
      prevBehind: a.prevBehind,
      currAhead: a.currAhead,
      currBehind: a.currBehind,
      summary: a.summary,
    }
  }

  const skeleton: DeltaSkeletonL0 = {
    snapshotId,
    mode: 'local',
    repoKey,
    repoAlias,
    generatedAt: now,
    isBaselineInit,
    totalCommits: commits.length,
    totalFilesChanged: totalUniqueFiles,
    totalGroups: groupsAll.length,
    anomalies,
    groups: keptGroups,
    remainingGroupsCount: droppedGroups.length,
    remainingCommitsCount,
    workdeskHeadlines: input.workdeskHeadlines || [],
  }

  const bundle: StagedDeltaBundle = {
    version: 1,
    snapshotId,
    mode: 'local',
    repoKey,
    repoAlias,
    generatedAt: now,
    expiresAt: now + SNAPSHOT_TTL_MS,
    skeleton,
    commits,
    fileHotspots,
    anomalyEvidence,
  }

  const hasMeaningfulDelta = commits.length > 0 || anomalies.length > 0 || (input.workdeskHeadlines?.length ?? 0) > 0
  if (hasMeaningfulDelta) {
    writeStagedDeltaBundle(bundle, input.storeBaseDir)
  }
  if (input.advanceBaseline !== false && (isBaselineInit || hasMeaningfulDelta || changedOrNew.length > 0)) {
    const nextBaseline: LocalRepoBaselineSnapshot = {
      version: 1,
      repoKey,
      repoPath: repoRoot,
      capturedAt: now,
      refs: currRefs,
    }
    writeLocalRepoBaseline(nextBaseline, input.storeBaseDir)
  }

  return bundle
}
