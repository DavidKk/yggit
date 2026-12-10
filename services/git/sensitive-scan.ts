import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import type { GitBranch, RepoSensitiveFinding } from '@/lib/git/types'
import {
  isSensitiveFilePath,
  scanCommitMessageForSecrets,
  scanDiffTextForSecrets,
  scanFileContentForSecrets,
  type SensitiveMatchFinding,
} from '@/lib/workdesk/sensitive-commit-guard'
import { buildLocalGitEnv } from '@/services/git/local-auth'

const execFileAsync = promisify(execFile)
const GIT_TIMEOUT_MS = 4500
const GIT_MAX_BUFFER = 4 * 1024 * 1024
const SECRET_SCAN_EXCLUDES = [':(exclude)pnpm-lock.yaml', ':(exclude)package-lock.json', ':(exclude)yarn.lock']

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: GIT_MAX_BUFFER,
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf8',
  })
  return stdout
}

export function parsePorcelainDirtyPaths(porcelain: string): { dirtyPaths: string[]; untrackedPaths: string[] } {
  const dirty = new Set<string>()
  const untracked = new Set<string>()
  for (const raw of porcelain.split(/\r?\n/)) {
    if (raw.length < 4) continue
    const status = raw.slice(0, 2)
    let filePart = raw.slice(3).trim()
    if (filePart.includes(' -> ')) {
      filePart = filePart.split(' -> ').pop() || filePart
    }
    filePart = filePart.replace(/^"|"$/g, '').replace(/\\"/g, '"')
    if (!filePart || filePart.endsWith('/')) continue
    dirty.add(filePart)
    if (status === '??') untracked.add(filePart)
  }
  return { dirtyPaths: [...dirty], untrackedPaths: [...untracked] }
}

/**
 * Deterministic pre-push scanner across working tree edits, untracked files, unpushed commit diffs,
 * and unpushed commit messages. Used by both Workdesk program tasks and commit/watch helpers.
 */
export async function scanLocalRepoSensitiveFindings(
  repoPath: string,
  currentBranch: string,
  branches: Pick<GitBranch, 'name' | 'upstream' | 'ahead'>[],
  extraDirtyPaths: string[] = []
): Promise<{ findings: RepoSensitiveFinding[]; dirtyPaths: string[]; untrackedPaths: string[]; unpushedByBranch: Record<string, string[]> }> {
  const porcelainOut = await runReadOnlyGit(repoPath, ['status', '--porcelain', '-uall']).catch(() => '')
  const { dirtyPaths, untrackedPaths } = parsePorcelainDirtyPaths(porcelainOut)
  for (const extra of extraDirtyPaths) {
    if (extra && !dirtyPaths.includes(extra)) dirtyPaths.push(extra)
  }

  const aheadBranches = branches.filter((b) => b.upstream && (b.ahead ?? 0) > 0).slice(0, 6)
  const unpushedByBranch: Record<string, string[]> = {}
  await Promise.all(
    aheadBranches.map(async (b) => {
      const filesOut = await runReadOnlyGit(repoPath, ['diff', '--name-only', `${b.upstream}..refs/heads/${b.name}`]).catch(() => '')
      unpushedByBranch[b.name] = filesOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    })
  )

  const findings: RepoSensitiveFinding[] = []
  const seen = new Set<string>()
  const pushFinding = (item: RepoSensitiveFinding) => {
    const key = `${item.scope}::${item.branch}::${item.commitHash || item.filePath}::${item.reason}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push(item)
  }

  for (const filePath of dirtyPaths) {
    const pathHit = isSensitiveFilePath(filePath)
    if (pathHit) {
      pushFinding({ scope: 'dirty', branch: currentBranch, filePath, reason: pathHit.reason, severity: pathHit.severity })
    }
  }

  for (const b of aheadBranches) {
    for (const filePath of unpushedByBranch[b.name] || []) {
      const pathHit = isSensitiveFilePath(filePath)
      if (pathHit) {
        pushFinding({ scope: 'unpushed', branch: b.name, filePath, reason: pathHit.reason, severity: pathHit.severity })
      }
    }
  }

  if (dirtyPaths.length > 0) {
    const diffOut = await runReadOnlyGit(repoPath, ['diff', 'HEAD', '--unified=0', '--no-ext-diff', '--', '.', ...SECRET_SCAN_EXCLUDES]).catch(() => '')
    for (const hit of scanDiffTextForSecrets(diffOut)) {
      pushFinding({ scope: 'dirty', branch: currentBranch, filePath: hit.filePath, reason: hit.reason, severity: hit.severity })
    }

    await Promise.all(
      untrackedPaths.slice(0, 15).map(async (relPath) => {
        try {
          const abs = path.join(repoPath, relPath)
          const stat = await fs.promises.stat(abs)
          if (!stat.isFile() || stat.size > 64 * 1024) return
          const content = await fs.promises.readFile(abs, 'utf8')
          for (const hit of scanFileContentForSecrets(relPath, content)) {
            pushFinding({ scope: 'dirty', branch: currentBranch, filePath: hit.filePath, reason: hit.reason, severity: hit.severity })
          }
        } catch {
          // Ignore unreadable/vanished untracked files
        }
      })
    )
  }

  await Promise.all(
    aheadBranches.map(async (b) => {
      if (!b.upstream) return
      const [diffOut, logOut] = await Promise.all([
        unpushedByBranch[b.name]?.length > 0
          ? runReadOnlyGit(repoPath, ['diff', '--unified=0', '--no-ext-diff', `${b.upstream}..refs/heads/${b.name}`, '--', '.', ...SECRET_SCAN_EXCLUDES]).catch(() => '')
          : Promise.resolve(''),
        runReadOnlyGit(repoPath, ['log', '--format=%H%x1f%B%x1e', `${b.upstream}..refs/heads/${b.name}`]).catch(() => ''),
      ])
      if (diffOut) {
        for (const hit of scanDiffTextForSecrets(diffOut)) {
          pushFinding({ scope: 'unpushed', branch: b.name, filePath: hit.filePath, reason: hit.reason, severity: hit.severity })
        }
      }
      for (const rec of logOut.split('\x1e')) {
        const sep = rec.indexOf('\x1f')
        if (sep < 0) continue
        const oid = rec.slice(0, sep).trim()
        const body = rec.slice(sep + 1).trim()
        if (!oid || !body) continue
        for (const hit of scanCommitMessageForSecrets(body, `commit:${oid.slice(0, 7)}`)) {
          pushFinding({ scope: 'unpushed_message', branch: b.name, filePath: '', commitHash: oid, reason: hit.reason, severity: hit.severity })
        }
      }
    })
  )

  return { findings, dirtyPaths, untrackedPaths, unpushedByBranch }
}

/**
 * Inspects staged changes (or full working tree when `stageAll` is true) plus the commit message
 * before creating a commit so potential credentials or token literals can be intercepted early.
 */
export async function inspectSensitiveCommitBeforeWrite(repo: string, message: string, stageAll: boolean): Promise<SensitiveMatchFinding[]> {
  const resolvedRoot = path.resolve(repo)
  const findings: SensitiveMatchFinding[] = []
  const seen = new Set<string>()
  const push = (item: SensitiveMatchFinding) => {
    const key = `${item.filePath}::${item.reason}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push(item)
  }

  for (const hit of scanCommitMessageForSecrets(message, 'Commit Message')) {
    push(hit)
  }

  if (stageAll) {
    const [porcelainOut, diffOut] = await Promise.all([
      runReadOnlyGit(repo, ['status', '--porcelain', '-uall']).catch(() => ''),
      runReadOnlyGit(repo, ['diff', 'HEAD', '--unified=0', '--no-ext-diff', '--', '.', ...SECRET_SCAN_EXCLUDES]).catch(() => ''),
    ])
    for (const hit of scanDiffTextForSecrets(diffOut)) push(hit)
    const { dirtyPaths, untrackedPaths } = parsePorcelainDirtyPaths(porcelainOut)
    for (const filePath of dirtyPaths) {
      const pathHit = isSensitiveFilePath(filePath)
      if (pathHit) push({ filePath, reason: pathHit.reason, severity: pathHit.severity })
    }
    const untrackedSet = new Set(untrackedPaths)
    await Promise.all(
      [...untrackedSet].slice(0, 20).map(async (relPath) => {
        try {
          const abs = path.resolve(resolvedRoot, relPath)
          if (!abs.startsWith(`${resolvedRoot}${path.sep}`)) return
          const stat = await fs.promises.stat(abs)
          if (!stat.isFile() || stat.size > 64 * 1024) return
          const content = await fs.promises.readFile(abs, 'utf8')
          for (const hit of scanFileContentForSecrets(relPath, content)) push(hit)
        } catch {
          // Ignore unreadable untracked files
        }
      })
    )
  } else {
    const [namesOut, diffOut] = await Promise.all([
      runReadOnlyGit(repo, ['diff', '--cached', '--name-only']).catch(() => ''),
      runReadOnlyGit(repo, ['diff', '--cached', '--unified=0', '--no-ext-diff', '--', '.', ...SECRET_SCAN_EXCLUDES]).catch(() => ''),
    ])
    for (const rawName of namesOut.split(/\r?\n/)) {
      const filePath = rawName.trim()
      if (!filePath) continue
      const pathHit = isSensitiveFilePath(filePath)
      if (pathHit) push({ filePath, reason: pathHit.reason, severity: pathHit.severity })
    }
    for (const hit of scanDiffTextForSecrets(diffOut)) push(hit)
  }

  return findings
}
