import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { redactSensitiveContentForAi, scanDiffTextForSecrets } from '@/lib/workdesk/sensitive-commit-guard'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { listGitProjects } from '@/services/git/projects'
import { parsePorcelainDirtyPaths } from '@/services/git/sensitive-scan'
import { WATCH_DIFF_EXCLUDES } from '@/services/git/watch-context-collectors'

const execFileAsync = promisify(execFile)

export interface WorkdeskEvidenceBranchRef {
  name: string
  role: 'source' | 'target'
  ahead?: number
  behind?: number
}

export interface WorkdeskEvidenceCommitRef {
  oid: string
  subject: string
}

export interface WorkdeskEvidenceCodeLine {
  lineNumber?: number
  kind: 'add' | 'del' | 'context' | 'match'
  text: string
  highlight?: boolean
}

export interface WorkdeskEvidenceCodeBlock {
  filePath: string
  label?: string
  commit?: string
  lines: WorkdeskEvidenceCodeLine[]
}

export interface WorkdeskItemEvidencePayload {
  branchRefs: WorkdeskEvidenceBranchRef[]
  commits: WorkdeskEvidenceCommitRef[]
  files: string[]
  codeBlocks: WorkdeskEvidenceCodeBlock[]
}

export interface WorkdeskItemEvidenceRequest {
  repoId: string
  cardId: string
  branch: string
  targetBranch?: string
  commit?: string
  paths?: string[]
  codeSnippet?: string
  caseOldPath?: string
  caseNewPath?: string
  isAgentWatchItem?: boolean
}

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: 2 * 1024 * 1024,
    timeout: 4500,
    encoding: 'utf8',
  })
  return stdout
}

function parseUnifiedDiffToBlocks(diffText: string, maxFiles = 3, maxLinesPerFile = 18, highlightTerms: string[] = []): WorkdeskEvidenceCodeBlock[] {
  if (!diffText.trim()) return []
  const blocks: WorkdeskEvidenceCodeBlock[] = []
  let currentFile = ''
  let lines: WorkdeskEvidenceCodeLine[] = []
  let currentLineNo = 0

  const flush = () => {
    if (currentFile && lines.length > 0 && blocks.length < maxFiles) {
      blocks.push({ filePath: currentFile, lines })
    }
    lines = []
  }

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      flush()
      if (blocks.length >= maxFiles) break
      const m = /\sb\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      currentLineNo = 0
      continue
    }
    if (!currentFile || rawLine.startsWith('index ') || rawLine.startsWith('---') || rawLine.startsWith('+++')) continue
    if (rawLine.startsWith('@@')) {
      const m = /\+(\d+)/.exec(rawLine)
      currentLineNo = m ? Number.parseInt(m[1], 10) - 1 : 0
      continue
    }
    if (lines.length >= maxLinesPerFile) continue

    const redacted = redactSensitiveContentForAi(rawLine.slice(1).slice(0, 220))
    const hasHighlightTerm = highlightTerms.some((term) => term && redacted.includes(term)) || redacted.includes('[REDACTED_')
    if (rawLine.startsWith('+')) {
      currentLineNo += 1
      lines.push({
        lineNumber: currentLineNo,
        kind: hasHighlightTerm ? 'match' : 'add',
        text: `+${redacted}`,
        highlight: hasHighlightTerm,
      })
    } else if (rawLine.startsWith('-')) {
      lines.push({
        kind: hasHighlightTerm ? 'match' : 'del',
        text: `-${redacted}`,
        highlight: hasHighlightTerm,
      })
    } else if (rawLine.startsWith(' ')) {
      currentLineNo += 1
      lines.push({ lineNumber: currentLineNo, kind: 'context', text: ` ${redacted}` })
    }
  }
  flush()
  return blocks
}

function extractSnippetNeedles(snippet: string): string[] {
  return snippet
    .split(/\r?\n/)
    .map((line) => line.replace(/^[+-]\s*/, '').trim())
    .filter((line) => line.length >= 4)
    .slice(0, 8)
}

function findBestFileMatchInDiff(diffText: string, needles: string[]): { filePath: string; score: number } | null {
  if (!diffText.trim() || needles.length === 0) return null
  let currentFile = ''
  const seenNeedles = new Set<string>()
  let best: { filePath: string; score: number } | null = null

  const flush = () => {
    if (currentFile && seenNeedles.size > 0 && (!best || seenNeedles.size > best.score)) {
      best = { filePath: currentFile, score: seenNeedles.size }
    }
    seenNeedles.clear()
  }

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      flush()
      const m = /\sb\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      continue
    }
    if (!currentFile || rawLine.startsWith('---') || rawLine.startsWith('+++') || rawLine.startsWith('@@')) continue
    if (!rawLine.startsWith('+') && !rawLine.startsWith('-')) continue
    const content = rawLine.slice(1)
    for (const needle of needles) {
      if (content.includes(needle)) seenNeedles.add(needle)
    }
  }
  flush()
  return best
}

async function resolveSnippetFilePath(params: { repoPath: string; files: string[]; snippet: string; commit?: string; branch?: string; targetBranch?: string }): Promise<string> {
  const { repoPath, files, snippet, commit, branch, targetBranch } = params
  if (files.length === 0) return ''
  if (files.length === 1) return files[0]

  const needles = extractSnippetNeedles(snippet)
  if (needles.length === 0) return ''

  const pathArgs = ['--', ...files.slice(0, 20)]
  const diffCommands: string[][] = []
  if (commit) {
    diffCommands.push(['show', '--format=', '--unified=0', '--no-ext-diff', commit, ...pathArgs])
  } else {
    if (branch && targetBranch && branch !== targetBranch) {
      diffCommands.push(['diff', '--unified=0', '--no-ext-diff', `${branch}..${targetBranch}`, ...pathArgs])
      diffCommands.push(['diff', '--unified=0', '--no-ext-diff', `${targetBranch}..${branch}`, ...pathArgs])
    }
    diffCommands.push(['diff', 'HEAD', '--unified=0', '--no-ext-diff', ...pathArgs])
  }

  let best: { filePath: string; score: number } | null = null
  for (const args of diffCommands) {
    const diffOut = await runReadOnlyGit(repoPath, args).catch(() => '')
    const hit = findBestFileMatchInDiff(diffOut, needles)
    if (hit && (!best || hit.score > best.score)) {
      best = hit
      if (best.score === needles.length) return best.filePath
    }
  }
  if (best) return best.filePath

  // Fallback: inspect small candidate working-tree files for literal matches.
  const resolvedRoot = path.resolve(repoPath)
  for (const rel of files.slice(0, 12)) {
    try {
      const cleanRel = rel.replace(/^[/\\]+/, '')
      const abs = path.resolve(resolvedRoot, cleanRel)
      if (!abs.startsWith(`${resolvedRoot}${path.sep}`)) continue
      const stat = await fs.promises.stat(abs)
      if (!stat.isFile() || stat.size > 32 * 1024) continue
      const raw = await fs.promises.readFile(abs, 'utf8')
      const score = needles.filter((n) => raw.includes(n)).length
      if (score > 0 && (!best || score > best.score)) {
        best = { filePath: rel, score }
        if (best.score === needles.length) return best.filePath
      }
    } catch {
      // Ignore missing or unreadable files
    }
  }

  return best?.filePath || ''
}

const LOCKFILE_RE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum)$|\.(?:min\.js|min\.css|map)$/i
const MAX_EVIDENCE_CODE_BLOCKS = 4

function buildSnippetBlock(snippet: string, resolvedPath: string): WorkdeskEvidenceCodeBlock | null {
  const cleaned = snippet.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '')
  if (!cleaned.trim()) return null
  const lines: WorkdeskEvidenceCodeLine[] = cleaned
    .split(/\r?\n/)
    .slice(0, 14)
    .map((raw) => {
      const redacted = redactSensitiveContentForAi(raw.slice(0, 220))
      if (redacted.startsWith('+')) return { kind: 'add', text: redacted, highlight: true }
      if (redacted.startsWith('-')) return { kind: 'del', text: redacted, highlight: true }
      if (redacted.startsWith(' ')) return { kind: 'context', text: redacted, highlight: false }
      return { kind: 'match', text: redacted, highlight: true }
    })
  return { filePath: resolvedPath, lines }
}

/**
 * Collects sanitized branch comparisons, commits, touched files, and code highlight hunks
 * for a Workdesk card item strictly read-only.
 */
export async function collectWorkdeskItemEvidence(input: WorkdeskItemEvidenceRequest, deps?: { repoPathOverride?: string }): Promise<WorkdeskItemEvidencePayload> {
  const result: WorkdeskItemEvidencePayload = {
    branchRefs: [],
    commits: [],
    files: [...new Set((input.paths || []).filter(Boolean))].slice(0, 20),
    codeBlocks: [],
  }

  const projects = deps?.repoPathOverride ? [] : listGitProjects()
  const matchedProject = projects.find((p) => p.id === input.repoId || p.name === input.repoId || p.localPath === input.repoId)
  const repoPath = deps?.repoPathOverride || matchedProject?.localPath || ''
  if (!repoPath || !fs.existsSync(repoPath)) {
    if (input.codeSnippet) {
      const preBlock = buildSnippetBlock(input.codeSnippet, result.files.length === 1 ? result.files[0] : '')
      if (preBlock) result.codeBlocks.push(preBlock)
    }
    return result
  }

  // 1. Inspect source & target branch status
  const trackOut = await runReadOnlyGit(repoPath, ['for-each-ref', 'refs/heads', '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track)']).catch(() => '')
  const branchInfo = new Map<string, { upstream: string; ahead: number; behind: number }>()
  for (const row of trackOut.split(/\r?\n/)) {
    if (!row.trim()) continue
    const [bName = '', upstream = '', track = ''] = row.split('\0')
    const ahead = Number.parseInt(/ahead\s+(\d+)/i.exec(track)?.[1] || '0', 10) || 0
    const behind = Number.parseInt(/behind\s+(\d+)/i.exec(track)?.[1] || '0', 10) || 0
    branchInfo.set(bName, { upstream, ahead, behind })
  }

  const sourceInfo = branchInfo.get(input.branch)
  if (input.branch) {
    result.branchRefs.push({
      name: input.branch,
      role: 'source',
      ...(sourceInfo ? { ahead: sourceInfo.ahead, behind: sourceInfo.behind } : {}),
    })
  }
  const resolvedTarget = input.targetBranch?.trim() || sourceInfo?.upstream || ''
  if (resolvedTarget && resolvedTarget !== input.branch) {
    result.branchRefs.push({
      name: resolvedTarget,
      role: 'target',
      ...(sourceInfo ? { ahead: sourceInfo.behind, behind: sourceInfo.ahead } : {}),
    })
  }

  // Resolve the actual file owning `codeSnippet` against real Git diffs so multi-file findings
  // never falsely attribute a snippet to `files[0]` (e.g. `.gitignore`).
  if (input.codeSnippet) {
    const snippetPath = await resolveSnippetFilePath({
      repoPath,
      files: result.files,
      snippet: input.codeSnippet,
      commit: input.commit,
      branch: input.branch,
      targetBranch: resolvedTarget,
    })
    const preBlock = buildSnippetBlock(input.codeSnippet, snippetPath)
    if (preBlock) result.codeBlocks.push(preBlock)
  }

  // Non-code simple housekeeping cards only need branch & ref metadata (avoid unnecessary diff I/O)
  if (input.cardId === 'sync-default-branches' || input.cardId === 'standard-project-organization') {
    return result
  }

  // 2. Inspect relevant commits
  if (input.commit) {
    const subjectOut = await runReadOnlyGit(repoPath, ['show', '--no-patch', '--format=%s', input.commit]).catch(() => '')
    result.commits.push({
      oid: input.commit.slice(0, 8),
      subject: redactSensitiveContentForAi(subjectOut.trim()) || input.commit.slice(0, 8),
    })
  } else if (resolvedTarget && input.branch && (input.cardId === 'review-pending-commits' || input.cardId === 'merge-diverged-branches' || input.isAgentWatchItem)) {
    const range = input.cardId === 'merge-diverged-branches' || input.isAgentWatchItem ? `${input.branch}..${resolvedTarget}` : `${resolvedTarget}..${input.branch}`
    const logOut = await runReadOnlyGit(repoPath, ['log', '-n', '5', '--format=%h%x1f%s', range]).catch(() => '')
    for (const line of logOut.split(/\r?\n/)) {
      if (!line.trim()) continue
      const [oid = '', subject = ''] = line.split('\x1f')
      if (oid) {
        result.commits.push({ oid: oid.trim(), subject: redactSensitiveContentForAi(subject.trim()) })
      }
    }
  }

  // 3. Case-sensitivity pair visualization
  if (input.cardId === 'standard-case-sensitivity' && (input.caseOldPath || input.caseNewPath)) {
    const oldP = input.caseOldPath || result.files[0] || ''
    const newP = input.caseNewPath || result.files[1] || ''
    if (oldP && newP) {
      result.codeBlocks.push({
        filePath: newP,
        label: 'Case Path Mismatch',
        lines: [
          { kind: 'del', text: `- ${oldP}`, highlight: true },
          { kind: 'add', text: `+ ${newP}`, highlight: true },
        ],
      })
    }
  }

  // 4. Populate touched files if empty on pending commits / worktree changes
  if (result.files.length === 0 && input.cardId === 'review-pending-commits') {
    const porcelainOut = await runReadOnlyGit(repoPath, ['status', '--porcelain', '-uall']).catch(() => '')
    const { dirtyPaths } = parsePorcelainDirtyPaths(porcelainOut)
    if (dirtyPaths.length > 0) {
      result.files = dirtyPaths.slice(0, 20)
    } else if (resolvedTarget && input.branch) {
      const changedOut = await runReadOnlyGit(repoPath, ['diff', '--name-only', `${resolvedTarget}..${input.branch}`]).catch(() => '')
      result.files = changedOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20)
    }
  }

  // 5. Extract live sanitized code hunks across remaining touched files (up to MAX_EVIDENCE_CODE_BLOCKS total)
  const existingBlockFiles = new Set(result.codeBlocks.map((b) => b.filePath).filter(Boolean))
  const remainingSlots = MAX_EVIDENCE_CODE_BLOCKS - result.codeBlocks.length
  if (remainingSlots > 0) {
    const candidateFiles = result.files.filter((f) => !existingBlockFiles.has(f) && !LOCKFILE_RE.test(f))
    const shouldInspectDiff =
      candidateFiles.length > 0 || (result.codeBlocks.length === 0 && (input.cardId === 'review-sensitive-secrets' || input.cardId === 'review-pending-commits'))
    if (shouldInspectDiff) {
      const pathArgs = candidateFiles.length > 0 ? ['--', ...candidateFiles.slice(0, 6)] : ['--', '.', ...WATCH_DIFF_EXCLUDES]
      let diffRaw = ''
      if (input.commit) {
        diffRaw = await runReadOnlyGit(repoPath, ['show', '--format=', '--unified=2', '--no-ext-diff', input.commit, ...pathArgs]).catch(() => '')
      } else {
        diffRaw = await runReadOnlyGit(repoPath, ['diff', 'HEAD', '--unified=2', '--no-ext-diff', ...pathArgs]).catch(() => '')
        if (!diffRaw.trim() && resolvedTarget && input.branch) {
          diffRaw = await runReadOnlyGit(repoPath, ['diff', '--unified=2', '--no-ext-diff', `${resolvedTarget}..${input.branch}`, ...pathArgs]).catch(() => '')
        }
      }

      const highlightTerms: string[] = []
      if (input.cardId === 'review-sensitive-secrets' && diffRaw) {
        for (const hit of scanDiffTextForSecrets(diffRaw)) {
          if (hit.reason) highlightTerms.push('[REDACTED_')
        }
      }
      const parsedBlocks = parseUnifiedDiffToBlocks(diffRaw, remainingSlots, 18, highlightTerms)
      for (const block of parsedBlocks) {
        if (!existingBlockFiles.has(block.filePath)) {
          existingBlockFiles.add(block.filePath)
          result.codeBlocks.push(block)
        }
      }
    }

    if (result.codeBlocks.length === 0 && result.files.length > 0 && (input.cardId === 'review-sensitive-secrets' || input.isAgentWatchItem)) {
      // Untracked file preview (containment-checked)
      const resolvedRoot = path.resolve(repoPath)
      for (const rel of result.files.slice(0, 2)) {
        try {
          const cleanRel = rel.replace(/^[/\\]+/, '')
          const abs = path.resolve(resolvedRoot, cleanRel)
          if (!abs.startsWith(`${resolvedRoot}${path.sep}`)) continue
          const stat = await fs.promises.stat(abs)
          if (!stat.isFile() || stat.size > 32 * 1024) continue
          const raw = await fs.promises.readFile(abs, 'utf8')
          const lines = raw
            .split(/\r?\n/)
            .slice(0, 12)
            .map((line, i) => {
              const redacted = redactSensitiveContentForAi(line.slice(0, 220))
              const isHit = redacted.includes('[REDACTED_')
              return {
                lineNumber: i + 1,
                kind: isHit ? ('match' as const) : ('context' as const),
                text: redacted,
                highlight: isHit,
              }
            })
          if (lines.length > 0) {
            result.codeBlocks.push({ filePath: rel, lines })
          }
        } catch {
          // Ignore missing files
        }
      }
    }
  }

  return result
}
