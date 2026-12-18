import { cookies } from 'next/headers'

import { GitAssociateRepoGuide } from '@/components/git/GitAssociateRepoGuide'
import { GitLogPage } from '@/components/git/GitLogPage'
import { GitUiBootScript } from '@/components/git/GitUiBootScript'
import { LOCAL_WORKTREE_COOKIE_NAME, readLocalWorktreePref } from '@/lib/git/local-worktree-pref'
import { parseGitShareViewMode, parseRepoSlug } from '@/lib/git/resolver'
import type { RouteDriverMode } from '@/lib/git/route-mode'
import { readGitLog, resolveWorktreeOverride } from '@/services/git/read'
import { resolveRepoSlug } from '@/services/git/resolver'

export async function renderGitWorkspacePage({
  mode,
  searchParams,
}: {
  mode: RouteDriverMode
  searchParams?: Promise<{ repo?: string; branch?: string; solo?: string; compareBase?: string; commit?: string; file?: string; view?: string; url?: string }>
}) {
  const resolved = (await searchParams) ?? {}
  const explicit = (resolved.url || resolved.repo)?.trim() || ''
  const targetBranch = resolved.branch || resolved.solo
  const commitHash = resolved.commit?.trim() || undefined
  const filePath = resolved.file?.trim() || undefined
  const fileView = parseGitShareViewMode(resolved.view)

  // Edge mode runs strictly client-side via IndexedDB/GitHub; never invoke local git CLI during SSR.
  if (mode !== 'local' || !explicit) {
    return (
      <>
        <GitUiBootScript />
        <GitLogPage
          key={explicit || `${mode}-workspace`}
          initial={{ error: '', repo: '' }}
          initialSoloBranch={targetBranch}
          initialCommitHash={commitHash}
          initialFilePath={filePath}
          initialFileView={fileView}
        />
      </>
    )
  }

  let initial: Awaited<ReturnType<typeof readGitLog>> | { error: string; repo: string }
  try {
    initial = await readGitLog({ repo: explicit, ref: '*', ...(commitHash ? { locate: commitHash } : {}) })
  } catch (error) {
    initial = { error: error instanceof Error ? error.message : '无法读取 Git', repo: explicit }
  }
  return (
    <>
      <GitUiBootScript />
      <GitLogPage key={explicit} initial={initial} initialSoloBranch={targetBranch} initialCommitHash={commitHash} initialFilePath={filePath} initialFileView={fileView} />
    </>
  )
}

export async function renderGitSlugPage({
  mode,
  params,
  searchParams,
}: {
  mode: RouteDriverMode
  params: Promise<{ slug: string[] }>
  searchParams?: Promise<{ [key: string]: string | undefined }>
}) {
  const { slug } = await params
  const search = (await searchParams) || {}

  if (mode !== 'local') {
    const parsedEdge = parseRepoSlug(slug, search.remote)
    return (
      <>
        <GitUiBootScript />
        <GitLogPage
          key={`edge:${slug.join('/')}`}
          initial={{ error: '', repo: '' }}
          initialCommitHash={parsedEdge?.resourceType === 'commit' ? parsedEdge.resourceId : undefined}
          initialFilePath={search.file}
          initialFileView={parseGitShareViewMode(search.view)}
          initialSoloBranch={search.branch}
        />
      </>
    )
  }

  const { parsed, resolved } = resolveRepoSlug(slug, search.remote)

  if (resolved.error === 'UNRESOLVED_REMOTE' && resolved.unresolvedIdentity) {
    return (
      <>
        <GitUiBootScript />
        <GitAssociateRepoGuide identity={resolved.unresolvedIdentity} />
      </>
    )
  }

  if (resolved.error || !resolved.repoPathOrUrl) {
    return (
      <>
        <GitUiBootScript />
        <GitLogPage initial={{ error: resolved.error || '无法解析仓库', repo: '' }} />
      </>
    )
  }

  const cookieStore = await cookies().catch(() => null)
  const localWtOverride = readLocalWorktreePref(cookieStore?.get(LOCAL_WORKTREE_COOKIE_NAME)?.value, [
    parsed.remoteUrl,
    resolved.project?.httpsUrl,
    search.remote,
    parsed.repoKey,
    resolved.repoPathOrUrl,
  ])
  const targetRepo = await resolveWorktreeOverride(resolved.repoPathOrUrl, search.wt || localWtOverride)

  let initial: Awaited<ReturnType<typeof readGitLog>> | { error: string; repo: string }
  try {
    initial = await readGitLog({
      repo: targetRepo,
      branch: parsed.resourceType === 'branch' ? parsed.resourceId : undefined,
      ref: '*',
      locate: parsed.resourceType === 'commit' ? parsed.resourceId : undefined,
    })
  } catch (error) {
    initial = {
      error: error instanceof Error ? error.message : '无法读取 Git 仓库',
      repo: targetRepo,
    }
  }

  const initialCommitHash = parsed.resourceType === 'commit' ? parsed.resourceId : undefined
  const initialFilePath = search.file

  return (
    <>
      <GitUiBootScript />
      <GitLogPage
        key={targetRepo || slug.join('/')}
        initial={initial}
        initialCommitHash={initialCommitHash}
        initialFilePath={initialFilePath}
        initialFileView={parseGitShareViewMode(search.view)}
        initialSoloBranch={search.branch}
        initialPersistence={resolved.persistence}
      />
    </>
  )
}
