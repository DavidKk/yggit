import { NextRequest, NextResponse } from 'next/server'

import { assertRemoteApiHostAllowed, assertSameOriginProxyRequest, GitProxyValidationError } from '@/lib/git/cors-proxy'
import { resolveRequestUserPlatformCredential } from '@/services/auth/user-platform-credentials'
import {
  inferRemoteGitProvider,
  parseGitLabRepoUrl,
  readGitLabRemoteBlobData,
  readGitLabRemoteCommitChanges,
  readGitLabRemoteLog,
  RemoteGitApiError,
} from '@/services/git/remote-gitlab-provider'
import { parseGitHubRepo, readRemoteBlobData, readRemoteCommitChanges, readRemoteGitLog } from '@/services/git/remote-provider'

export const runtime = 'nodejs'

interface RemoteReadBody {
  repoUrl?: string
  action?: 'log' | 'commit' | 'blob'
  branch?: string
  locate?: string
  skip?: number
  take?: number
  hash?: string
  file?: string
  tree?: boolean
  path?: string
  encoding?: 'utf8' | 'base64'
  authType?: 'pat' | 'oauth'
}

/**
 * Allowlisted read-only remote repository API endpoint.
 * Enforces same-origin, `YGGIT_GIT_PROXY_ALLOWED_HOSTS`, SSRF DNS validation, and strict
 * per-user token forwarding (never injects server-side admin tokens for private reads).
 */
export async function POST(req: NextRequest) {
  try {
    assertSameOriginProxyRequest(req.headers)
    const body = (await req.json().catch(() => ({}))) as RemoteReadBody
    const repoUrl = (body.repoUrl || '').trim()
    const action = body.action
    if (!repoUrl || !action) {
      return NextResponse.json({ error: 'repoUrl and action are required' }, { status: 400 })
    }

    const incomingHost = req.headers.get('x-forwarded-host') || req.headers.get('host')
    const validatedUrl = assertRemoteApiHostAllowed(repoUrl, incomingHost)
    let token = (req.headers.get('x-yggit-platform-token') || '').trim() || undefined
    let authType: 'pat' | 'oauth' = body.authType === 'oauth' ? 'oauth' : 'pat'
    if (!token) {
      const sessionCred = await resolveRequestUserPlatformCredential(req, validatedUrl.origin)
      if (sessionCred?.token) {
        token = sessionCred.token
        authType = sessionCred.authMethod
      }
    }
    const provider = inferRemoteGitProvider(validatedUrl.hostname)

    if (provider === 'github' && parseGitHubRepo(repoUrl)) {
      if (action === 'log') {
        const cleanBranch = body.branch?.trim() && body.branch.trim() !== '*' ? body.branch.trim() : undefined
        const view = await readRemoteGitLog(repoUrl, cleanBranch, body.skip, body.take, { token, locate: body.locate })
        return NextResponse.json({ ...view, readOnlyRemote: true }, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'commit') {
        if (!body.hash) return NextResponse.json({ error: 'hash is required' }, { status: 400 })
        const changes = await readRemoteCommitChanges(repoUrl, body.hash, { file: body.file, tree: body.tree, token })
        return NextResponse.json(changes, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'blob') {
        if (!body.hash || !body.path) return NextResponse.json({ error: 'hash and path are required' }, { status: 400 })
        const blob = await readRemoteBlobData(repoUrl, body.hash, body.path, token)
        const binary = blob.bytes.slice(0, 8000).includes(0) || /^(image|audio|video|application\/pdf)/.test(blob.contentType)
        if (body.encoding === 'base64') {
          return NextResponse.json(
            {
              content: '',
              binary,
              base64: Buffer.from(blob.bytes).toString('base64'),
              contentType: blob.contentType,
            },
            { headers: { 'Cache-Control': 'private, no-store' } }
          )
        }
        const content = binary ? '' : new TextDecoder().decode(blob.bytes)
        return NextResponse.json({ content, binary }, { headers: { 'Cache-Control': 'private, no-store' } })
      }
    }

    const parsed = parseGitLabRepoUrl(repoUrl)
    if (!parsed) {
      return NextResponse.json({ error: 'Invalid remote repository URL' }, { status: 400 })
    }

    if (action === 'log') {
      const view = await readGitLabRemoteLog({
        repoUrl,
        branch: body.branch,
        locate: body.locate,
        skip: body.skip,
        take: body.take,
        token,
        authType,
        incomingHost,
        signal: req.signal,
      })
      return NextResponse.json(view, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    if (action === 'commit') {
      if (!body.hash) return NextResponse.json({ error: 'hash is required' }, { status: 400 })
      const changes = await readGitLabRemoteCommitChanges({
        repoUrl,
        hash: body.hash,
        file: body.file,
        tree: body.tree,
        token,
        authType,
        incomingHost,
        signal: req.signal,
      })
      return NextResponse.json(changes, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    if (action === 'blob') {
      if (!body.hash || !body.path) return NextResponse.json({ error: 'hash and path are required' }, { status: 400 })
      const blob = await readGitLabRemoteBlobData({
        repoUrl,
        hash: body.hash,
        path: body.path,
        includeBase64: body.encoding === 'base64',
        token,
        authType,
        incomingHost,
        signal: req.signal,
      })
      return NextResponse.json(blob, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    return NextResponse.json({ error: `Unsupported action: ${String(action)}` }, { status: 400 })
  } catch (err) {
    if (err instanceof GitProxyValidationError || err instanceof RemoteGitApiError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    const message = err instanceof Error ? err.message : 'Remote repository read failed'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
