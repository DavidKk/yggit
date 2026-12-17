import type { ToolExecutionResponse } from '@/lib/agent/client-tool-handlers'
import { QUICK_MR_FILE_DIFF_TOOL, QUICK_MR_OVERVIEW_TOOL, QUICK_MR_PREFLIGHT_TOOL, QUICK_MR_UPSERT_TOOL } from '@/lib/agent/quick-mr-tools'
import { getGitDriver } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { findOpenPlatformMergeRequestByBranches, resolvePlatformRepoTarget, upsertPlatformMergeRequest } from '@/lib/git/platform-api'
import { projectOpenTarget, remoteIdentity } from '@/lib/git/project-access'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'

const EDGE_CONFIG_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.[A-Za-z0-9_.-]+)?|Dockerfile(?:\.[A-Za-z0-9_.-]+)?|docker-compose[A-Za-z0-9_.-]*\.ya?ml|Makefile|package\.json|tsconfig[A-Za-z0-9_.-]*\.json|go\.mod|Cargo\.toml|pyproject\.toml|next\.config\.[A-Za-z0-9]+)$|\.(?:config|conf)\.[A-Za-z0-9]+$|(?:\.ya?ml|\.toml|\.ini)$/i

const EDGE_LOCK_RE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum)$|\.(?:min\.js|min\.css|map)$/i

async function resolveEdgeRepoAndRemote(repoArg?: string, remoteUrlArg?: string): Promise<{ repoKey: string; remoteUrl: string }> {
  if (remoteUrlArg && /^https?:\/\//i.test(remoteUrlArg)) {
    return { repoKey: repoArg || remoteUrlArg, remoteUrl: remoteUrlArg }
  }
  const driver = getGitDriver()
  const catalog = await driver.getProjects().catch(() => ({ projects: [] }))
  const projects = catalog.projects || []

  if (repoArg) {
    if (/^https?:\/\//i.test(repoArg)) return { repoKey: repoArg, remoteUrl: repoArg }
    const reqId = remoteIdentity(repoArg)
    const match = projects.find(
      (p) =>
        p.id === repoArg ||
        p.localPath === repoArg ||
        p.httpsUrl === repoArg ||
        p.name === repoArg ||
        projectOpenTarget(p) === repoArg ||
        (reqId && remoteIdentity(p.httpsUrl) === reqId)
    )
    if (match) return { repoKey: projectOpenTarget(match), remoteUrl: match.httpsUrl || '' }
  }

  const fallback = projects.find((p) => p.httpsUrl)
  return { repoKey: repoArg || (fallback ? projectOpenTarget(fallback) : ''), remoteUrl: fallback?.httpsUrl || '' }
}

export async function executeEdgeQuickMrTool(toolName: string, args: Record<string, unknown>): Promise<ToolExecutionResponse> {
  const repoArg = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
  const remoteUrlArg = typeof args.remoteUrl === 'string' && args.remoteUrl.trim() ? args.remoteUrl.trim() : undefined
  const sourceBranch = typeof args.sourceBranch === 'string' ? args.sourceBranch.trim() : ''
  const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch.trim() : ''

  const { repoKey, remoteUrl } = await resolveEdgeRepoAndRemote(repoArg, remoteUrlArg)
  const target = remoteUrl ? resolvePlatformRepoTarget({ remoteUrl }) : null
  const cred = target ? await getStoredEdgeGitCredential(target.origin) : null
  const token = cred?.password

  if (toolName === QUICK_MR_PREFLIGHT_TOOL) {
    if (!sourceBranch || !targetBranch) return { ok: false, result: { error: 'sourceBranch and targetBranch are required' } }
    return {
      ok: true,
      result: {
        ok: true,
        mode: 'edge',
        platformAuthenticated: Boolean(token),
        provider: target?.provider || null,
        sourceBranch,
        targetBranch,
        hasConflicts: false,
        conflictFiles: [],
        note: 'Edge browser mode skips local git worktree pre-merge; verify conflict state via L0 overview and created MR/PR mergeable status.',
      },
    }
  }

  if (toolName === QUICK_MR_OVERVIEW_TOOL) {
    if (!sourceBranch || !targetBranch) return { ok: false, result: { error: 'sourceBranch and targetBranch are required' } }
    const driver = getGitDriver()
    const [changes, openMr] = await Promise.all([
      repoKey ? driver.readCommitDiff({ repo: repoKey, hash: sourceBranch, tree: true, previewBase: targetBranch, previewHead: sourceBranch }).catch(() => null) : null,
      remoteUrl && token
        ? findOpenPlatformMergeRequestByBranches({
            remoteUrl,
            token,
            sourceBranch,
            targetBranch,
            onUnauthorized: () => {
              if (target) void clearEdgeGitCredential(target.origin)
            },
          }).catch(() => ({ target: null, existing: null }))
        : Promise.resolve({ target: null, existing: null }),
    ])

    const files = (changes?.files || []).map((f) => {
      const isGeneratedOrLock = EDGE_LOCK_RE.test(f.path)
      const isConfig = !isGeneratedOrLock && EDGE_CONFIG_FILE_RE.test(f.path)
      return {
        path: f.path,
        ...(f.oldPath && f.oldPath !== f.path ? { oldPath: f.oldPath } : {}),
        status: (f.status as 'A' | 'M' | 'D' | 'R') || 'M',
        additions: 0,
        deletions: 0,
        isConfig,
        isGeneratedOrLock,
      }
    })

    return {
      ok: true,
      result: {
        sourceBranch,
        targetBranch,
        totalCommits: 0,
        commits: [],
        stats: {
          totalFiles: files.length,
          additions: 0,
          deletions: 0,
          configFileCount: files.filter((f) => f.isConfig).length,
        },
        files,
        existingOpenMr: openMr.existing
          ? {
              number: openMr.existing.number,
              provider: openMr.existing.provider,
              title: openMr.existing.title,
              webUrl: openMr.existing.webUrl,
              lastUpdateMarkerSha: openMr.existing.lastUpdateMarkerSha,
              bodyLength: openMr.existing.body.length,
            }
          : null,
      },
    }
  }

  if (toolName === QUICK_MR_FILE_DIFF_TOOL) {
    const paths = Array.isArray(args.paths) ? args.paths.filter((p): p is string => typeof p === 'string').slice(0, 8) : []
    if (!sourceBranch || !targetBranch || paths.length === 0) {
      return { ok: false, result: { error: 'sourceBranch, targetBranch, and paths[] are required' } }
    }
    const driver = getGitDriver()
    const slices = await Promise.all(
      paths.map(async (filePath) => {
        const diffRes = repoKey
          ? await driver.readCommitDiff({ repo: repoKey, hash: sourceBranch, file: filePath, previewBase: targetBranch, previewHead: sourceBranch }).catch(() => null)
          : null
        const rawText = diffRes?.patch || ''
        const lines = rawText ? rawText.split(/\r?\n/) : []
        const offset = typeof args.offsetLine === 'number' && args.offsetLine > 0 ? Math.floor(args.offsetLine) : 0
        const maxLines = typeof args.maxLinesPerFile === 'number' && args.maxLinesPerFile > 0 ? Math.min(Math.floor(args.maxLinesPerFile), 500) : 220
        const sliced = lines.slice(offset, offset + maxLines)
        const truncated = offset + sliced.length < lines.length
        return {
          path: filePath,
          totalLines: lines.length,
          offsetLine: offset,
          returnedLines: sliced.length,
          truncated,
          ...(truncated ? { nextOffsetLine: offset + sliced.length } : {}),
          diff: redactSensitiveContentForAi(sliced.join('\n')).slice(0, 4000),
        }
      })
    )
    return { ok: true, result: { slices } }
  }

  if (toolName === QUICK_MR_UPSERT_TOOL) {
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    if (!sourceBranch || !targetBranch || !title) {
      return { ok: false, result: { error: 'sourceBranch, targetBranch, and title are required' } }
    }
    if (!target || !remoteUrl) {
      return { ok: false, result: { error: 'Repository has no supported GitHub/GitLab HTTPS remote.' } }
    }
    if (!token) {
      return { ok: false, result: { error: 'Platform authentication required in Settings -> Authorization Management.' } }
    }
    const mr = await upsertPlatformMergeRequest({
      remoteUrl,
      token,
      sourceBranch,
      targetBranch,
      title,
      description: typeof args.description === 'string' ? args.description : undefined,
      updateSectionMarkdown: typeof args.updateSectionMarkdown === 'string' ? args.updateSectionMarkdown : undefined,
      sourceTipSha: typeof args.sourceTipSha === 'string' ? args.sourceTipSha : undefined,
      draft: args.draft === true,
      forceAppend: args.forceAppend === true,
      onUnauthorized: () => void clearEdgeGitCredential(target.origin),
    })
    clearMrClientCache(`${target.origin}::`)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
    }
    return { ok: true, result: mr }
  }

  return {
    ok: false,
    result: { error: `Isolated conflict worktree tool "${toolName}" requires Desktop App or Local Server mode.` },
  }
}
