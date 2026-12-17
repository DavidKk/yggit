import { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
import { githubHeaders } from '@/lib/git/platform-api/github-adapter'
import { createGitHubPrComment } from '@/lib/git/platform-api/github-comments'
import { gitlabHeaders } from '@/lib/git/platform-api/gitlab-adapter'
import { createGitLabMrComment } from '@/lib/git/platform-api/gitlab-comments'
import { clearPlatformApiCache, guardedPlatformGet, guardedPlatformMutate } from '@/lib/git/platform-api/rate-limit-guard'
import type { PlatformProvider, PlatformRepoTarget } from '@/lib/git/platform-mr-types'

export const YGGIT_MR_UPDATE_MARKER_PREFIX = '<!-- yggit-mr-update:'
const DEFAULT_MAX_MR_BODY_CHARS = 48_000

export interface ExistingOpenMrRecord {
  number: number
  provider: PlatformProvider
  title: string
  body: string
  sourceBranch: string
  targetBranch: string
  headSha: string
  webUrl: string
  lastUpdateMarkerSha?: string
}

export interface UpsertMergeRequestInput {
  remoteUrl: string
  providerHint?: PlatformProvider | 'local'
  token: string
  sourceBranch: string
  targetBranch: string
  title: string
  /** Full Markdown body used when creating a new MR/PR from scratch. */
  description?: string
  /** Incremental "## Latest Update" Markdown block appended when an open MR/PR already exists. */
  updateSectionMarkdown?: string
  sourceTipSha?: string
  draft?: boolean
  forceAppend?: boolean
  onUnauthorized?: () => void
}

export interface UpsertMergeRequestResult {
  action: 'created' | 'updated_body' | 'posted_overflow_note' | 'unchanged'
  provider: PlatformProvider
  number: number
  title: string
  sourceBranch: string
  targetBranch: string
  webUrl: string
  referenceToken: string
}

export function extractLastMrUpdateMarkerSha(body?: string | null): string | undefined {
  if (!body) return undefined
  const regex = /<!--\s*yggit-mr-update:([0-9a-fA-F]{7,64})\s*-->/g
  let last: string | undefined
  let match: RegExpExecArray | null
  while ((match = regex.exec(body)) !== null) {
    last = match[1]
  }
  return last
}

export function buildMrUpdateMarker(sha?: string): string {
  const clean = sha?.trim()
  return clean && /^[0-9a-fA-F]{7,64}$/.test(clean) ? `\n\n<!-- yggit-mr-update:${clean} -->` : ''
}

export function composeIncrementalMrDescription(params: {
  existingBody: string
  updateBlockMarkdown: string
  sourceTipSha?: string
  forceAppend?: boolean
  maxBodyChars?: number
}): { mode: 'unchanged'; nextBody: string } | { mode: 'appended_body'; nextBody: string } | { mode: 'overflow_comment'; nextBody: string; overflowCommentBody: string } {
  const { existingBody, updateBlockMarkdown, sourceTipSha, forceAppend = false, maxBodyChars = DEFAULT_MAX_MR_BODY_CHARS } = params
  const lastMarker = extractLastMrUpdateMarkerSha(existingBody)
  if (!forceAppend && sourceTipSha && lastMarker && (lastMarker === sourceTipSha || sourceTipSha.startsWith(lastMarker) || lastMarker.startsWith(sourceTipSha))) {
    return { mode: 'unchanged', nextBody: existingBody }
  }

  const trimmedUpdate = updateBlockMarkdown.trim()
  if (!trimmedUpdate) {
    return { mode: 'unchanged', nextBody: existingBody }
  }

  const marker = buildMrUpdateMarker(sourceTipSha)
  const blockWithMarker = `${trimmedUpdate}${marker}`
  const baseTrimmed = existingBody.trimEnd()
  const candidate = baseTrimmed ? `${baseTrimmed}\n\n---\n\n${blockWithMarker}` : blockWithMarker

  if (candidate.length <= maxBodyChars) {
    return { mode: 'appended_body', nextBody: candidate }
  }

  return {
    mode: 'overflow_comment',
    nextBody: existingBody,
    overflowCommentBody: blockWithMarker,
  }
}

interface RawGitLabWriteMr {
  iid: number
  title: string
  description?: string | null
  source_branch: string
  target_branch: string
  sha?: string | null
  web_url: string
}

interface RawGitHubWritePr {
  number: number
  title: string
  body?: string | null
  head?: { ref?: string; sha?: string }
  base?: { ref?: string }
  html_url: string
}

export async function findOpenPlatformMergeRequestByBranches(params: {
  remoteUrl: string
  providerHint?: PlatformProvider | 'local'
  token?: string
  sourceBranch: string
  targetBranch: string
  onUnauthorized?: () => void
}): Promise<{ target: PlatformRepoTarget | null; existing: ExistingOpenMrRecord | null }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: params.remoteUrl, providerHint: params.providerHint })
  if (!target || !params.token?.trim()) return { target, existing: null }

  const src = params.sourceBranch.trim()
  const tgt = params.targetBranch.trim()
  if (!src || !tgt) return { target, existing: null }

  if (target.provider === 'gitlab') {
    const encodedId = encodeURIComponent(target.repoSlug)
    const qs = new URLSearchParams({
      state: 'opened',
      source_branch: src,
      target_branch: tgt,
      per_page: '5',
    })
    const url = `${target.apiBaseUrl}/projects/${encodedId}/merge_requests?${qs.toString()}`
    const data = await guardedPlatformGet<RawGitLabWriteMr[]>({
      origin: target.origin,
      cacheKey: `${target.origin}::gl-open-pair::${target.repoSlug}::${src}->${tgt}`,
      url,
      headers: gitlabHeaders(params.token),
      ttlMs: 5_000,
      forceRefresh: true,
      onUnauthorized: params.onUnauthorized,
    })
    const first = Array.isArray(data) ? data[0] : undefined
    if (!first) return { target, existing: null }
    const body = first.description || ''
    return {
      target,
      existing: {
        number: first.iid,
        provider: 'gitlab',
        title: first.title,
        body,
        sourceBranch: first.source_branch,
        targetBranch: first.target_branch,
        headSha: first.sha || '',
        webUrl: first.web_url,
        lastUpdateMarkerSha: extractLastMrUpdateMarkerSha(body),
      },
    }
  }

  const owner = target.repoSlug.split('/')[0] || ''
  const qs = new URLSearchParams({
    state: 'open',
    head: `${owner}:${src}`,
    base: tgt,
    per_page: '5',
  })
  const url = `${target.apiBaseUrl}/repos/${target.repoSlug}/pulls?${qs.toString()}`
  const data = await guardedPlatformGet<RawGitHubWritePr[]>({
    origin: target.origin,
    cacheKey: `${target.origin}::gh-open-pair::${target.repoSlug}::${src}->${tgt}`,
    url,
    headers: githubHeaders(params.token),
    ttlMs: 5_000,
    forceRefresh: true,
    onUnauthorized: params.onUnauthorized,
  })
  const matched = Array.isArray(data) ? data.find((pr) => pr.head?.ref === src && pr.base?.ref === tgt) || data[0] : undefined
  if (!matched) return { target, existing: null }
  const body = matched.body || ''
  return {
    target,
    existing: {
      number: matched.number,
      provider: 'github',
      title: matched.title,
      body,
      sourceBranch: matched.head?.ref || src,
      targetBranch: matched.base?.ref || tgt,
      headSha: matched.head?.sha || '',
      webUrl: matched.html_url,
      lastUpdateMarkerSha: extractLastMrUpdateMarkerSha(body),
    },
  }
}

export async function upsertPlatformMergeRequest(input: UpsertMergeRequestInput): Promise<UpsertMergeRequestResult> {
  const { target, existing } = await findOpenPlatformMergeRequestByBranches({
    remoteUrl: input.remoteUrl,
    providerHint: input.providerHint,
    token: input.token,
    sourceBranch: input.sourceBranch,
    targetBranch: input.targetBranch,
    onUnauthorized: input.onUnauthorized,
  })
  if (!target) {
    throw new Error('Unsupported Git hosting platform remote URL')
  }
  const cleanToken = input.token.trim()
  if (!cleanToken) {
    throw new Error('Platform authentication token is required to create or update MR/PR')
  }

  const formatRef = (num: number) => (target.provider === 'gitlab' ? `!${num}` : `#${num}`)

  if (!existing) {
    const initialBody = `${(input.description || input.updateSectionMarkdown || '').trim()}${buildMrUpdateMarker(input.sourceTipSha)}`
    const finalTitle = input.draft && target.provider === 'gitlab' && !/^draft:/i.test(input.title.trim()) ? `Draft: ${input.title.trim()}` : input.title.trim()

    if (target.provider === 'gitlab') {
      const encodedId = encodeURIComponent(target.repoSlug)
      const created = await guardedPlatformMutate<RawGitLabWriteMr>({
        origin: target.origin,
        url: `${target.apiBaseUrl}/projects/${encodedId}/merge_requests`,
        method: 'POST',
        headers: gitlabHeaders(cleanToken),
        body: {
          source_branch: input.sourceBranch.trim(),
          target_branch: input.targetBranch.trim(),
          title: finalTitle,
          description: initialBody,
        },
        onUnauthorized: input.onUnauthorized,
      })
      clearPlatformApiCache(`${target.origin}::`)
      return {
        action: 'created',
        provider: 'gitlab',
        number: created.iid,
        title: created.title,
        sourceBranch: created.source_branch,
        targetBranch: created.target_branch,
        webUrl: created.web_url,
        referenceToken: formatRef(created.iid),
      }
    }

    const created = await guardedPlatformMutate<RawGitHubWritePr>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/repos/${target.repoSlug}/pulls`,
      method: 'POST',
      headers: githubHeaders(cleanToken),
      body: {
        head: input.sourceBranch.trim(),
        base: input.targetBranch.trim(),
        title: finalTitle,
        body: initialBody,
        draft: Boolean(input.draft),
      },
      onUnauthorized: input.onUnauthorized,
    })
    clearPlatformApiCache(`${target.origin}::`)
    return {
      action: 'created',
      provider: 'github',
      number: created.number,
      title: created.title,
      sourceBranch: created.head?.ref || input.sourceBranch.trim(),
      targetBranch: created.base?.ref || input.targetBranch.trim(),
      webUrl: created.html_url,
      referenceToken: formatRef(created.number),
    }
  }

  // Existing open MR/PR: preserve human-authored body and append incremental update block
  const updateBlock = (input.updateSectionMarkdown || input.description || '').trim()
  const composed = composeIncrementalMrDescription({
    existingBody: existing.body,
    updateBlockMarkdown: updateBlock,
    sourceTipSha: input.sourceTipSha,
    forceAppend: input.forceAppend,
  })

  if (composed.mode === 'unchanged' && (!input.title.trim() || input.title.trim() === existing.title)) {
    return {
      action: 'unchanged',
      provider: target.provider,
      number: existing.number,
      title: existing.title,
      sourceBranch: existing.sourceBranch,
      targetBranch: existing.targetBranch,
      webUrl: existing.webUrl,
      referenceToken: formatRef(existing.number),
    }
  }

  if (composed.mode === 'overflow_comment') {
    if (target.provider === 'gitlab') {
      await createGitLabMrComment({
        target,
        token: cleanToken,
        number: existing.number,
        input: { body: composed.overflowCommentBody },
        onUnauthorized: input.onUnauthorized,
      })
    } else {
      await createGitHubPrComment({
        target,
        token: cleanToken,
        number: existing.number,
        input: { body: composed.overflowCommentBody },
        onUnauthorized: input.onUnauthorized,
      })
    }
    clearPlatformApiCache(`${target.origin}::`)
    return {
      action: 'posted_overflow_note',
      provider: target.provider,
      number: existing.number,
      title: existing.title,
      sourceBranch: existing.sourceBranch,
      targetBranch: existing.targetBranch,
      webUrl: existing.webUrl,
      referenceToken: formatRef(existing.number),
    }
  }

  const nextTitle = input.title.trim() || existing.title
  if (target.provider === 'gitlab') {
    const encodedId = encodeURIComponent(target.repoSlug)
    const updated = await guardedPlatformMutate<RawGitLabWriteMr>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${encodedId}/merge_requests/${existing.number}`,
      method: 'PUT',
      headers: gitlabHeaders(cleanToken),
      body: {
        title: nextTitle,
        description: composed.nextBody,
      },
      onUnauthorized: input.onUnauthorized,
    })
    clearPlatformApiCache(`${target.origin}::`)
    return {
      action: 'updated_body',
      provider: 'gitlab',
      number: updated.iid,
      title: updated.title,
      sourceBranch: updated.source_branch,
      targetBranch: updated.target_branch,
      webUrl: updated.web_url,
      referenceToken: formatRef(updated.iid),
    }
  }

  const updated = await guardedPlatformMutate<RawGitHubWritePr>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${target.repoSlug}/pulls/${existing.number}`,
    method: 'PATCH',
    headers: githubHeaders(cleanToken),
    body: {
      title: nextTitle,
      body: composed.nextBody,
    },
    onUnauthorized: input.onUnauthorized,
  })
  clearPlatformApiCache(`${target.origin}::`)
  return {
    action: 'updated_body',
    provider: 'github',
    number: updated.number,
    title: updated.title,
    sourceBranch: updated.head?.ref || existing.sourceBranch,
    targetBranch: updated.base?.ref || existing.targetBranch,
    webUrl: updated.html_url,
    referenceToken: formatRef(updated.number),
  }
}
