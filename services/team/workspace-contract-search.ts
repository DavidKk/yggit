import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { promisify } from 'node:util'

import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { listGitCatalog } from '@/services/git/projects'

const execFileAsync = promisify(execFile)

export interface SiblingRepoContractHit {
  projectId: string
  projectName: string
  localPath: string
  httpsUrl: string
  codeMatches: Array<{ file: string; line: number; snippet: string }>
  recentCommits: Array<{ short: string; date: string; subject: string }>
}

const CONTRACT_PATHSPECS = ['*.proto', '*.graphql', '*.gql', '*openapi*', '*swagger*', '*schema*', '*contract*', '*types.ts', '*dto*', 'app/api/**', 'services/**']

async function runSafeReadGit(repoPath: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoPath, '-c', 'core.quotePath=false', ...args], {
      env: buildLocalGitEnv(),
      timeout: 5_000,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    })
    return stdout
  } catch (err) {
    const out = (err as { stdout?: unknown })?.stdout
    return typeof out === 'string' ? out : ''
  }
}

/**
 * Read-only cross-repository contract search over locally cloned sibling repositories in the user's catalog.
 * Redacts all output lines and restricts file hits to contract/API/schema surfaces.
 */
export async function searchLocalSiblingRepoContracts(params: {
  query: string
  excludeLocalPath?: string
  groupFilter?: string
  maxRepos?: number
  limitPerRepo?: number
}): Promise<SiblingRepoContractHit[]> {
  const needle = params.query.trim().slice(0, 120)
  if (!needle) return []
  const maxRepos = Math.min(12, Math.max(1, params.maxRepos ?? 8))
  const limitPerRepo = Math.min(10, Math.max(1, params.limitPerRepo ?? 4))

  const catalog = listGitCatalog()
  const candidates = catalog.projects
    .filter((p) => {
      if (!p.localPath || !fs.existsSync(p.localPath)) return false
      if (params.excludeLocalPath && p.localPath === params.excludeLocalPath) return false
      if (params.groupFilter && p.group !== params.groupFilter) return false
      return true
    })
    .slice(0, maxRepos)

  const hits = await Promise.all(
    candidates.map(async (proj): Promise<SiblingRepoContractHit | null> => {
      const [grepOut, logOut] = await Promise.all([
        runSafeReadGit(proj.localPath, ['grep', '-I', '-n', '-F', '-i', '--max-count', String(limitPerRepo), '-e', needle, 'HEAD', '--', ...CONTRACT_PATHSPECS]),
        runSafeReadGit(proj.localPath, ['log', '-n', String(limitPerRepo), '--fixed-strings', '-i', `--grep=${needle}`, '--format=%h%x09%cs%x09%s']),
      ])

      const codeMatches: Array<{ file: string; line: number; snippet: string }> = []
      for (const rawLine of grepOut.split(/\r?\n/)) {
        const trimmed = rawLine.trim()
        if (!trimmed) continue
        // Format from `git grep ... HEAD`: HEAD:path/to/file:123:snippet
        const withoutRef = trimmed.startsWith('HEAD:') ? trimmed.slice(5) : trimmed
        const firstColon = withoutRef.indexOf(':')
        if (firstColon <= 0) continue
        const secondColon = withoutRef.indexOf(':', firstColon + 1)
        if (secondColon <= firstColon) continue
        const file = withoutRef.slice(0, firstColon)
        const lineNum = Number.parseInt(withoutRef.slice(firstColon + 1, secondColon), 10)
        const snippet = redactSensitiveContentForAi(withoutRef.slice(secondColon + 1).trim()).slice(0, 220)
        if (file && Number.isFinite(lineNum)) {
          codeMatches.push({ file, line: lineNum, snippet })
        }
        if (codeMatches.length >= limitPerRepo) break
      }

      const recentCommits: Array<{ short: string; date: string; subject: string }> = []
      for (const rawLine of logOut.split(/\r?\n/)) {
        const parts = rawLine.trim().split('\t')
        if (parts.length >= 3 && parts[0]) {
          recentCommits.push({
            short: parts[0],
            date: parts[1] || '',
            subject: redactSensitiveContentForAi(parts.slice(2).join(' ')).slice(0, 180),
          })
        }
      }

      if (codeMatches.length === 0 && recentCommits.length === 0) return null
      return {
        projectId: proj.id,
        projectName: proj.name,
        localPath: proj.localPath,
        httpsUrl: proj.httpsUrl || '',
        codeMatches,
        recentCommits,
      }
    })
  )

  return hits.filter((x): x is SiblingRepoContractHit => x !== null)
}
