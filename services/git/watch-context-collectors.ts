import crypto from 'node:crypto'

import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'

export type ReadOnlyGitRunner = (repoRoot: string, args: string[]) => Promise<string>

export interface UpstreamCommitDigest {
  oid: string
  author: string
  subject: string
}

export interface DependencyRemovalSignal {
  manifest: string
  packageName: string
  removedLine: string
}

export interface UpstreamSyncContext {
  targetRef: string
  mergeBase: string
  headTip: string
  targetTip: string
  aheadCount: number
  behindCount: number
  recentCommits: UpstreamCommitDigest[]
  upstreamChangedFiles: string[]
  overlappingFiles: string[]
  overlappingUpstreamHunks: string
  upstreamRemovedSymbols: string[]
  removedDependencies: DependencyRemovalSignal[]
  ignoredDependencyUpgrades: string[]
  localAddedImportsOrDeps: string[]
  predictedConflictFiles: string[]
  syncSignature: string
}

export interface UnpushedCommitDiffPair {
  oid: string
  subject: string
  diffSnippet: string
}

export interface StashDigestEntry {
  ref: string
  timestamp: number
  subject: string
  stat: string
  diffSnippet: string
}

export const WATCH_DIFF_EXCLUDES = [':(exclude)pnpm-lock.yaml', ':(exclude)package-lock.json', ':(exclude)yarn.lock', ':(exclude)Cargo.lock', ':(exclude)go.sum'] as const

const DEPENDENCY_MANIFEST_RE = /(?:^|\/)(go\.mod|package\.json|Cargo\.toml|requirements[^/]*\.txt|pyproject\.toml)$/i
const REMOVED_SYMBOL_OR_IMPORT_RE =
  /^\s*(?:import\b|from\s+["']|export\s+(?:default\s+)?(?:function|const|class|type|interface|enum)\b|func\s+|type\s+[A-Za-z0-9_]+\s+(?:struct|interface)\b|def\s+[A-Za-z0-9_]+\s*\(|class\s+[A-Za-z0-9_]+)/
const ADDED_IMPORT_OR_CALL_RE = /^\s*(?:import\b|from\s+["']|require\(|["'][@a-zA-Z0-9._/-]+\/[a-zA-Z0-9._/-]+["'])/
const CONTRACT_LINE_RE =
  /(?:interface\s+\w+|type\s+\w+\s*=|struct\s+\{?|message\s+\w+|service\s+\w+|rpc\s+\w+|json:"[^"]+"|export\s+(?:type|interface|const|function)\b|@(?:Get|Post|Put|Delete|Patch)|defineApiRoute|router\.(?:get|post|put|delete|patch)|\/api\/)/i

function sha1Short(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 12)
}

/**
 * Splits a unified diff by file and allocates bounded character budget fairly per file,
 * preventing one noisy file from hiding smaller high-signal diffs.
 */
export function buildBudgetedDiffSnippet(diffRaw: string, maxTotalChars = 3200, maxPerFile = 900): string {
  const trimmed = diffRaw.trim()
  if (!trimmed) return ''
  const sections = trimmed.split(/^diff --git /m).filter(Boolean)
  if (sections.length <= 1) {
    return redactSensitiveContentForAi(trimmed.slice(0, maxTotalChars))
  }
  const perFileBudget = Math.max(260, Math.min(maxPerFile, Math.floor(maxTotalChars / Math.min(sections.length, 6))))
  const out: string[] = []
  let used = 0
  for (const sec of sections) {
    if (used >= maxTotalChars) break
    const chunk = `diff --git ${sec}`.slice(0, perFileBudget)
    const redacted = redactSensitiveContentForAi(chunk)
    out.push(redacted)
    used += redacted.length + 2
  }
  return out.join('\n').slice(0, maxTotalChars)
}

function parseDepPackageToken(manifestPath: string, codeLine: string): string | null {
  const clean = codeLine.trim()
  if (!clean || clean.startsWith('//') || clean.startsWith('#')) return null
  if (manifestPath.endsWith('go.mod')) {
    const m = /^(?:require\s+)?([^\s()]+)\s+v?\d+/i.exec(clean)
    return m?.[1] || null
  }
  if (manifestPath.endsWith('package.json')) {
    const m = /^"([^"]+)"\s*:\s*"[^"]+"/.exec(clean)
    if (!m?.[1] || ['name', 'version', 'description', 'main', 'scripts'].includes(m[1])) return null
    return m[1]
  }
  const generic = /^([A-Za-z0-9_.-]+)/.exec(clean)
  return generic?.[1] || null
}

/**
 * Distinguishes benign dependency version progressions (e.g. Go v1.0 -> v1.2) from true deletions.
 */
export function analyzeUpstreamDiffSignals(diffText: string): {
  removedSymbols: string[]
  removedDependencies: DependencyRemovalSignal[]
  ignoredDependencyUpgrades: string[]
  hunksByFile: Map<string, string[]>
} {
  const removedSymbols: string[] = []
  const hunksByFile = new Map<string, string[]>()
  const depChanges = new Map<string, { manifest: string; pkg: string; removed: string[]; added: string[] }>()

  let currentFile = ''
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      const m = /\sb\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      continue
    }
    if (!currentFile || rawLine.startsWith('---') || rawLine.startsWith('+++') || rawLine.startsWith('index ')) continue

    const fileLines = hunksByFile.get(currentFile) || []
    if (fileLines.length < 40) fileLines.push(rawLine)
    hunksByFile.set(currentFile, fileLines)

    const isManifest = DEPENDENCY_MANIFEST_RE.test(currentFile)
    if (rawLine.startsWith('-')) {
      const code = rawLine.slice(1)
      if (isManifest) {
        const pkg = parseDepPackageToken(currentFile, code)
        if (pkg) {
          const key = `${currentFile}::${pkg}`
          const rec = depChanges.get(key) || { manifest: currentFile, pkg, removed: [], added: [] }
          rec.removed.push(code.trim())
          depChanges.set(key, rec)
        }
      } else if (REMOVED_SYMBOL_OR_IMPORT_RE.test(code) && removedSymbols.length < 25) {
        removedSymbols.push(`${currentFile}: ${redactSensitiveContentForAi(code.trim().slice(0, 120))}`)
      }
    } else if (rawLine.startsWith('+') && isManifest) {
      const code = rawLine.slice(1)
      const pkg = parseDepPackageToken(currentFile, code)
      if (pkg) {
        const key = `${currentFile}::${pkg}`
        const rec = depChanges.get(key) || { manifest: currentFile, pkg, removed: [], added: [] }
        rec.added.push(code.trim())
        depChanges.set(key, rec)
      }
    }
  }

  const removedDependencies: DependencyRemovalSignal[] = []
  const ignoredDependencyUpgrades: string[] = []
  for (const rec of depChanges.values()) {
    if (rec.removed.length > 0 && rec.added.length > 0) {
      ignoredDependencyUpgrades.push(`${rec.manifest}: ${rec.pkg}`)
    } else if (rec.removed.length > 0 && rec.added.length === 0) {
      removedDependencies.push({
        manifest: rec.manifest,
        packageName: rec.pkg,
        removedLine: redactSensitiveContentForAi(rec.removed[0].slice(0, 120)),
      })
    }
  }

  return { removedSymbols, removedDependencies, ignoredDependencyUpgrades, hunksByFile }
}

/**
 * Extracts added import paths and dependency additions from local diffs.
 */
export function extractLocalAddedImportsOrDeps(diffText: string): string[] {
  const hits: string[] = []
  let currentFile = ''
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      const m = /\sb\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      continue
    }
    if (!rawLine.startsWith('+') || rawLine.startsWith('+++')) continue
    const code = rawLine.slice(1)
    if (DEPENDENCY_MANIFEST_RE.test(currentFile)) {
      const pkg = parseDepPackageToken(currentFile, code)
      if (pkg) hits.push(`${currentFile}: +${pkg}`)
    } else if (ADDED_IMPORT_OR_CALL_RE.test(code)) {
      hits.push(`${currentFile}: ${redactSensitiveContentForAi(code.trim().slice(0, 120))}`)
    }
    if (hits.length >= 25) break
  }
  return hits
}

/**
 * Extracts high-signal API route, schema, struct, and interface hunks across a diff.
 */
export function extractContractDiffSignals(diffText: string, maxTotalChars = 2200): string {
  if (!diffText.trim()) return ''
  const out: string[] = []
  let currentFile = ''
  let fileEmitted = false
  let chars = 0

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      const m = /\sb\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      fileEmitted = false
      continue
    }
    if (!rawLine.startsWith('+') && !rawLine.startsWith('-')) continue
    if (rawLine.startsWith('+++') || rawLine.startsWith('---')) continue
    const pathMatchesContract = /(api|route|schema|proto|contract|types|model|dto|controller|endpoint)/i.test(currentFile)
    if (!pathMatchesContract && !CONTRACT_LINE_RE.test(rawLine)) continue

    if (!fileEmitted && currentFile) {
      const header = `[${currentFile}]`
      out.push(header)
      chars += header.length + 1
      fileEmitted = true
    }
    const line = redactSensitiveContentForAi(rawLine.slice(0, 160))
    out.push(line)
    chars += line.length + 1
    if (chars >= maxTotalChars) break
  }
  return out.join('\n')
}

async function resolveDefaultTargetRef(repoPath: string, defaultBranch: string | undefined, runGit: ReadOnlyGitRunner): Promise<string | null> {
  if (!defaultBranch?.trim()) return null
  const clean = defaultBranch.trim().replace(/^origin\//, '')
  const candidates = [`refs/remotes/origin/${clean}`, `refs/heads/${clean}`]
  for (const ref of candidates) {
    const oid = (await runGit(repoPath, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '')).trim()
    if (oid) return ref
  }
  return null
}

/**
 * Collects P0 incoming trunk context (merge-base, commit messages, removed imports/deps,
 * merge-tree predicted conflicts, and local added imports/deps) strictly read-only.
 */
export async function collectUpstreamSyncContext(
  repoPath: string,
  currentBranch: string,
  defaultBranch: string | undefined,
  dirtyPaths: string[],
  dirtyDiffRaw: string,
  runGit: ReadOnlyGitRunner
): Promise<UpstreamSyncContext | undefined> {
  const cleanDefault = defaultBranch?.trim().replace(/^origin\//, '')
  if (!cleanDefault || currentBranch === cleanDefault) return undefined

  const targetRef = await resolveDefaultTargetRef(repoPath, cleanDefault, runGit)
  if (!targetRef) return undefined

  const [headTip, targetTip, mergeBase] = await Promise.all([
    runGit(repoPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
      .then((s) => s.trim())
      .catch(() => ''),
    runGit(repoPath, ['rev-parse', '--verify', '--quiet', targetRef])
      .then((s) => s.trim())
      .catch(() => ''),
    runGit(repoPath, ['merge-base', 'HEAD', targetRef])
      .then((s) => s.trim())
      .catch(() => ''),
  ])
  if (!headTip || !targetTip || !mergeBase || headTip === targetTip) return undefined

  const [aheadRaw, behindRaw] = await Promise.all([
    runGit(repoPath, ['rev-list', '--count', `${mergeBase}..HEAD`]).catch(() => '0'),
    runGit(repoPath, ['rev-list', '--count', `${mergeBase}..${targetRef}`]).catch(() => '0'),
  ])
  const aheadCount = Number.parseInt(aheadRaw.trim(), 10) || 0
  const behindCount = Number.parseInt(behindRaw.trim(), 10) || 0
  if (behindCount <= 0) return undefined
  if (dirtyPaths.length === 0 && aheadCount <= 0) return undefined

  const [logOut, upstreamNamesOut, localNamesOut, upstreamDiffRaw, localBranchDiffRaw, mergeTreeOut] = await Promise.all([
    runGit(repoPath, ['log', '-n', '30', '--format=%h%x1f%an%x1f%s%x1e', `${mergeBase}..${targetRef}`]).catch(() => ''),
    runGit(repoPath, ['diff', '--name-only', `${mergeBase}..${targetRef}`]).catch(() => ''),
    aheadCount > 0 ? runGit(repoPath, ['diff', '--name-only', `${mergeBase}..HEAD`]).catch(() => '') : Promise.resolve(''),
    runGit(repoPath, ['diff', '--unified=1', '--no-ext-diff', `${mergeBase}..${targetRef}`, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => ''),
    aheadCount > 0 ? runGit(repoPath, ['diff', '--unified=1', '--no-ext-diff', `${mergeBase}..HEAD`, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => '') : Promise.resolve(''),
    runGit(repoPath, ['merge-tree', '--write-tree', `--merge-base=${mergeBase}`, targetRef, 'HEAD']).catch((err: unknown) => {
      const e = err as { stdout?: string; stderr?: string }
      return `${e?.stdout || ''}\n${e?.stderr || ''}`
    }),
  ])

  const recentCommits: UpstreamCommitDigest[] = []
  for (const rec of logOut.split('\x1e')) {
    const trimmed = rec.trim()
    if (!trimmed) continue
    const [oid = '', author = '', subject = ''] = trimmed.split('\x1f')
    if (!oid && !subject) continue
    recentCommits.push({
      oid: oid.trim(),
      author: author.trim(),
      subject: redactSensitiveContentForAi(subject.trim()),
    })
  }

  const upstreamChangedFiles = upstreamNamesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 60)
  const localChangedSet = new Set([
    ...dirtyPaths,
    ...localNamesOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  ])
  const overlappingFiles = upstreamChangedFiles.filter((f) => localChangedSet.has(f)).slice(0, 15)

  const upstreamSignals = analyzeUpstreamDiffSignals(upstreamDiffRaw.slice(0, 64 * 1024))
  const overlappingParts: string[] = []
  for (const f of overlappingFiles.slice(0, 5)) {
    const hunks = upstreamSignals.hunksByFile.get(f)
    if (hunks?.length) {
      overlappingParts.push(`[${f}]\n${redactSensitiveContentForAi(hunks.join('\n').slice(0, 450))}`)
    }
  }

  const localAddedImportsOrDeps = extractLocalAddedImportsOrDeps(`${localBranchDiffRaw.slice(0, 48 * 1024)}\n${dirtyDiffRaw.slice(0, 32 * 1024)}`)

  const conflictFiles = new Set<string>()
  for (const rawLine of mergeTreeOut.split(/\r?\n/)) {
    const tabParts = rawLine.split('\t')
    if (tabParts.length >= 2 && /^\d{6}\s+[0-9a-f]+\s+[123]$/.test(tabParts[0].trim())) {
      const p = tabParts[1].trim()
      if (p) conflictFiles.add(p)
      continue
    }
    const line = rawLine.trim()
    if (line.includes('冲突') && line.includes('于 ')) {
      const idx = line.lastIndexOf('于 ')
      const p = idx >= 0 ? line.slice(idx + 2).trim() : ''
      if (p) conflictFiles.add(p)
    } else if (/^CONFLICT\b/i.test(line)) {
      const m = /\bin\s+(.+)$/i.exec(line)
      if (m?.[1]) conflictFiles.add(m[1].trim())
    }
  }

  const syncSignature = `${targetTip.slice(0, 12)}:${headTip.slice(0, 12)}:${sha1Short(dirtyDiffRaw)}`

  return {
    targetRef: targetRef.replace(/^refs\/(?:remotes\/|heads\/)/, ''),
    mergeBase: mergeBase.slice(0, 10),
    headTip: headTip.slice(0, 10),
    targetTip: targetTip.slice(0, 10),
    aheadCount,
    behindCount,
    recentCommits,
    upstreamChangedFiles,
    overlappingFiles,
    overlappingUpstreamHunks: overlappingParts.join('\n\n').slice(0, 1800),
    upstreamRemovedSymbols: upstreamSignals.removedSymbols,
    removedDependencies: upstreamSignals.removedDependencies,
    ignoredDependencyUpgrades: upstreamSignals.ignoredDependencyUpgrades,
    localAddedImportsOrDeps,
    predictedConflictFiles: [...conflictFiles].slice(0, 20),
    syncSignature,
  }
}

/**
 * Collects paired commit subject + diff snippets for unpushed local commits (P1/P2).
 */
export async function collectUnpushedCommitDiffs(repoPath: string, branch: string, upstream: string, runGit: ReadOnlyGitRunner): Promise<UnpushedCommitDiffPair[]> {
  const logOut = await runGit(repoPath, ['log', '-n', '6', '--format=%h%x1f%s', `${upstream}..refs/heads/${branch}`]).catch(() => '')
  const rows = logOut
    .split(/\r?\n/)
    .map((line) => {
      const [oid = '', subject = ''] = line.split('\x1f')
      return { oid: oid.trim(), subject: subject.trim() }
    })
    .filter((r) => Boolean(r.oid))

  const pairs: UnpushedCommitDiffPair[] = []
  await Promise.all(
    rows.slice(0, 4).map(async (row) => {
      const rawDiff = await runGit(repoPath, ['show', '--format=', '--unified=1', '--no-ext-diff', row.oid, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => '')
      pairs.push({
        oid: row.oid,
        subject: redactSensitiveContentForAi(row.subject),
        diffSnippet: buildBudgetedDiffSnippet(rawDiff, 950, 480),
      })
    })
  )
  return pairs
}

/**
 * Collects recent local stash digests so the duplicate/forgotten-stash Watch Skill can inspect them read-only.
 */
export async function collectStashDigestContext(repoPath: string, runGit: ReadOnlyGitRunner): Promise<StashDigestEntry[]> {
  const listOut = await runGit(repoPath, ['stash', 'list', '-n', '6', '--format=%gd%x1f%ct%x1f%gs']).catch(() => '')
  const entries = listOut
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [ref = '', tsRaw = '0', subject = ''] = line.split('\x1f')
      return {
        ref: ref.trim(),
        timestamp: Number.parseInt(tsRaw, 10) || 0,
        subject: redactSensitiveContentForAi(subject.trim()),
      }
    })
    .filter((e) => Boolean(e.ref))

  const out: StashDigestEntry[] = []
  await Promise.all(
    entries.slice(0, 4).map(async (entry) => {
      const [statOut, showOut] = await Promise.all([
        runGit(repoPath, ['stash', 'show', '-u', '--stat', entry.ref]).catch(() => runGit(repoPath, ['stash', 'show', '--stat', entry.ref]).catch(() => '')),
        runGit(repoPath, ['stash', 'show', '-u', '-p', '--unified=1', entry.ref]).catch(() => runGit(repoPath, ['stash', 'show', '-p', '--unified=1', entry.ref]).catch(() => '')),
      ])
      out.push({
        ...entry,
        stat: statOut.trim().slice(0, 300),
        diffSnippet: buildBudgetedDiffSnippet(showOut, 700, 400),
      })
    })
  )
  return out
}
