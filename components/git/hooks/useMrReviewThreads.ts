'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { MrCodeReviewBridge } from '@/components/git/mr/GitPaneReviewSlot'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { getDriverMode } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import {
  buildMrCommentsCacheKey,
  clearMrClientCache,
  deduplicateMrCommentsRequest,
  isMrCommentsCacheFresh,
  readCachedMrComments,
  writeCachedMrComments,
} from '@/lib/git/mr-client-cache'
import {
  approvePlatformMergeRequest,
  createPlatformMrComment,
  deletePlatformMrComment,
  listPlatformMrComments,
  resolvePlatformMrThread,
  resolvePlatformRepoTarget,
  updatePlatformMrComment,
} from '@/lib/git/platform-api'
import type {
  CreateMrCommentInput,
  PlatformAuthStatus,
  PlatformDiffRefs,
  PlatformMergeRequestDetail,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
  ReviewCommentSide,
} from '@/lib/git/platform-mr-types'

function resolvePlatformApiTargetSafe(remoteUrl?: string) {
  return resolvePlatformRepoTarget({ remoteUrl })
}

function normalizePath(path?: string): string {
  return (path || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function isPlatformAuthOrScopeError(err: unknown): boolean {
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0
  if (status === 401 || status === 403) return true
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return /insufficient_write_scope|insufficient_scope|unauthenticated|\b401\b|\b403\b|authorization failed|authentication rejected/i.test(raw)
}

function isInvalidPositionError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return /line_code|position.*invalid|must exist in the diff|not part of the diff|could not be resolved/i.test(raw)
}

/**
 * Manage MR/PR discussion threads, inline file+side line mappings, and direct GitLab/GitHub writes
 * with cache-first stale-while-revalidate loading and 403 write-scope guardrails.
 */
export function useMrReviewThreads({ repo, mrDetail, remoteUrl }: { repo: string; mrDetail: PlatformMergeRequestDetail | null; remoteUrl?: string }) {
  const t = useT()
  const notify = useNotification()
  const mode = getDriverMode()
  const [collection, setCollection] = useState<PlatformReviewCommentCollection>({ threads: [] })
  const [currentUsername, setCurrentUsername] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [approving, setApproving] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const mrWebUrl = mrDetail?.webUrl
  const effectiveRemoteUrl = remoteUrl || mrDetail?.remoteUrl || mrWebUrl
  const target = useMemo(() => resolvePlatformApiTargetSafe(effectiveRemoteUrl), [effectiveRemoteUrl])
  const mrNumber = mrDetail?.number
  const headSha = mrDetail?.headSha || mrDetail?.diffRefs?.headSha || ''
  const cacheKey = useMemo(
    () => (repo && mrNumber ? buildMrCommentsCacheKey({ mode, repo, number: mrNumber, headSha, remoteUrl: effectiveRemoteUrl }) : ''),
    [effectiveRemoteUrl, headSha, mode, mrNumber, repo]
  )

  const loadComments = useCallback(
    async (opts?: { forceRefresh?: boolean }) => {
      if (!repo || !mrNumber || process.env.NODE_ENV === 'test') {
        setCollection({ threads: [] })
        return
      }
      const cached = cacheKey ? readCachedMrComments(cacheKey) : null
      if (cached) {
        setCollection(cached.collection)
        if (!opts?.forceRefresh && isMrCommentsCacheFresh(cached)) {
          if (!currentUsername) {
            if (mode === 'local') {
              const s = new URLSearchParams({ repo })
              if (effectiveRemoteUrl) s.set('remoteUrl', effectiveRemoteUrl)
              fetch(`/api/git/mr/status?${s.toString()}`)
                .then((r) => (r.ok ? (r.json() as Promise<{ ok?: boolean; status?: PlatformAuthStatus }>) : null))
                .then((b) => {
                  if (mountedRef.current && b?.ok && b.status?.state === 'ready' && b.status.username) {
                    setCurrentUsername(b.status.username)
                  }
                })
                .catch(() => {})
            } else if (target) {
              void getStoredEdgeGitCredential(target.origin).then((cred) => {
                if (mountedRef.current && cred?.username) setCurrentUsername(cred.username)
              })
            }
          }
          return
        }
      }

      setLoading(!cached)
      try {
        const next = await deduplicateMrCommentsRequest(opts?.forceRefresh ? `${cacheKey}:force` : cacheKey, async () => {
          if (mode === 'local') {
            const search = new URLSearchParams({ repo, number: String(mrNumber) })
            if (effectiveRemoteUrl) search.set('remoteUrl', effectiveRemoteUrl)
            if (opts?.forceRefresh) search.set('refresh', '1')
            const res = await fetch(`/api/git/mr/comments?${search.toString()}`)
            const body = (await res.json().catch(() => null)) as { ok?: boolean; status?: PlatformAuthStatus; collection?: PlatformReviewCommentCollection } | null
            if (mountedRef.current && body?.status?.state === 'ready' && body.status.username) {
              setCurrentUsername(body.status.username)
            }
            return body?.ok && body.collection ? body.collection : { threads: [] }
          }
          if (!target) return { threads: [] }
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) return { threads: [] }
          if (mountedRef.current && cred.username) setCurrentUsername(cred.username)
          const { collection: fetched } = await listPlatformMrComments({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            forceRefresh: opts?.forceRefresh,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
          return fetched
        })
        if (cacheKey) writeCachedMrComments(cacheKey, next)
        if (mountedRef.current) setCollection(next)
      } catch {
        // Keep existing cached view gracefully when remote comments temporarily fail
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    [cacheKey, currentUsername, effectiveRemoteUrl, mode, mrNumber, repo, target]
  )

  useEffect(() => {
    void loadComments()
  }, [loadComments])

  const effectiveDiffRefs: PlatformDiffRefs | undefined = collection.diffRefs ?? mrDetail?.diffRefs

  const updateCollection = useCallback(
    (updater: (prev: PlatformReviewCommentCollection) => PlatformReviewCommentCollection) => {
      setCollection((prev) => {
        const next = updater(prev)
        if (cacheKey) writeCachedMrComments(cacheKey, next)
        return next
      })
    },
    [cacheKey]
  )

  const postComment = useCallback(
    async (input: CreateMrCommentInput): Promise<void> => {
      if (!repo || !mrNumber) throw new Error(t('git.mr.errGeneric'))
      const payloadInput: CreateMrCommentInput = input.position
        ? {
            ...input,
            position: {
              ...input.position,
              diffRefs: input.position.diffRefs ?? effectiveDiffRefs,
            },
          }
        : input

      let createdThread: PlatformReviewThread | undefined
      let createdNote: PlatformReviewThread['notes'][number] | undefined

      try {
        if (mode === 'local') {
          const res = await fetch('/api/git/mr/comments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo, ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}), number: mrNumber, ...payloadInput }),
          })
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            thread?: PlatformReviewThread
            note?: PlatformReviewThread['notes'][number]
            error?: { message?: string }
          } | null
          if (!res.ok || !body?.ok) {
            throw new Error(body?.error?.message || `Request failed (${res.status})`)
          }
          createdThread = body.thread
          createdNote = body.note
        } else {
          if (!target) throw new Error(t('git.mr.errGeneric'))
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) throw new Error(t('git.mr.errAuth'))
          const res = await createPlatformMrComment({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            input: payloadInput,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
          createdThread = res.thread
          createdNote = res.note
        }
      } catch (err) {
        const localized = localizePlatformError(err, t)
        notify.error(localized)
        const wrapped = new Error(localized) as Error & { needsReauth?: boolean; canFallbackGeneral?: boolean }
        if (isPlatformAuthOrScopeError(err)) wrapped.needsReauth = true
        if (input.position && isInvalidPositionError(err)) wrapped.canFallbackGeneral = true
        throw wrapped
      }

      if (payloadInput.replyToThreadId && createdNote) {
        const replyThreadId = payloadInput.replyToThreadId
        updateCollection((prev) => ({
          ...prev,
          threads: prev.threads.map((th) => (th.id === replyThreadId ? { ...th, notes: [...th.notes, createdNote!] } : th)),
        }))
      } else if (createdThread) {
        updateCollection((prev) => ({
          ...prev,
          threads: [...prev.threads, createdThread!],
        }))
      } else {
        await loadComments({ forceRefresh: true })
      }
      notify.success(t('git.mr.commentPostedSuccess'))
    },
    [effectiveDiffRefs, effectiveRemoteUrl, loadComments, mode, mrNumber, notify, repo, t, target, updateCollection]
  )

  const toggleResolveThread = useCallback(
    async (threadId: string, resolved: boolean): Promise<void> => {
      if (!repo || !mrNumber) return
      try {
        if (mode === 'local') {
          const res = await fetch('/api/git/mr/comments', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo, ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}), number: mrNumber, threadId, resolved }),
          })
          const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null
          if (!res.ok || !body?.ok) {
            throw new Error(body?.error?.message || `Request failed (${res.status})`)
          }
        } else if (target) {
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) throw new Error(t('git.mr.errAuth'))
          await resolvePlatformMrThread({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            threadId,
            resolved,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
        }
        updateCollection((prev) => ({
          ...prev,
          threads: prev.threads.map((th) => (th.id === threadId ? { ...th, resolved } : th)),
        }))
        notify.success(t('git.mr.resolvedToggleSuccess'))
      } catch (err) {
        notify.error(localizePlatformError(err, t))
      }
    },
    [effectiveRemoteUrl, mode, mrNumber, notify, repo, t, target, updateCollection]
  )

  const editNote = useCallback(
    async (threadId: string, noteId: string, body: string): Promise<void> => {
      if (!repo || !mrNumber) throw new Error(t('git.mr.errGeneric'))
      const nextBody = body.trim()
      if (!nextBody) throw new Error(t('git.mr.addGeneralCommentPlaceholder'))

      let updatedNote: PlatformReviewNote | undefined
      try {
        if (mode === 'local') {
          const res = await fetch('/api/git/mr/comments', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo, ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}), number: mrNumber, noteId, body: nextBody }),
          })
          const payload = (await res.json().catch(() => null)) as { ok?: boolean; note?: PlatformReviewNote; error?: { message?: string } } | null
          if (!res.ok || !payload?.ok) {
            throw new Error(payload?.error?.message || `Request failed (${res.status})`)
          }
          updatedNote = payload.note
        } else {
          if (!target) throw new Error(t('git.mr.errGeneric'))
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) throw new Error(t('git.mr.errAuth'))
          const res = await updatePlatformMrComment({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            noteId,
            body: nextBody,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
          updatedNote = res.note
        }
      } catch (err) {
        const localized = localizePlatformError(err, t)
        notify.error(localized)
        throw new Error(localized)
      }

      updateCollection((prev) => ({
        ...prev,
        threads: prev.threads.map((th) => {
          if (th.id !== threadId && !th.notes.some((n) => n.id === noteId)) return th
          return {
            ...th,
            notes: th.notes.map((n) =>
              n.id === noteId ? { ...n, ...(updatedNote ?? {}), body: updatedNote?.body ?? nextBody, updatedAt: updatedNote?.updatedAt ?? new Date().toISOString() } : n
            ),
          }
        }),
      }))
      notify.success(t('git.mr.commentUpdatedSuccess'))
    },
    [effectiveRemoteUrl, mode, mrNumber, notify, repo, t, target, updateCollection]
  )

  const deleteNote = useCallback(
    async (threadId: string, noteId: string): Promise<void> => {
      if (!repo || !mrNumber) return
      try {
        if (mode === 'local') {
          const res = await fetch('/api/git/mr/comments', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo, ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}), number: mrNumber, noteId }),
          })
          const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null
          if (!res.ok || !payload?.ok) {
            throw new Error(payload?.error?.message || `Request failed (${res.status})`)
          }
        } else {
          if (!target) throw new Error(t('git.mr.errGeneric'))
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) throw new Error(t('git.mr.errAuth'))
          await deletePlatformMrComment({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            noteId,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
        }
        updateCollection((prev) => ({
          ...prev,
          threads: prev.threads
            .map((th) => {
              if (th.id !== threadId && !th.notes.some((n) => n.id === noteId)) return th
              return { ...th, notes: th.notes.filter((n) => n.id !== noteId) }
            })
            .filter((th) => th.notes.length > 0),
        }))
        notify.success(t('git.mr.commentDeletedSuccess'))
      } catch (err) {
        notify.error(localizePlatformError(err, t))
      }
    },
    [effectiveRemoteUrl, mode, mrNumber, notify, repo, t, target, updateCollection]
  )

  const approveMr = useCallback(
    async (opts?: { unapprove?: boolean; body?: string }) => {
      if (!repo || !mrNumber || approving) return
      const unapprove = Boolean(opts?.unapprove)
      setApproving(true)
      try {
        if (mode === 'local') {
          const res = await fetch('/api/git/mr/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              repo,
              ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}),
              number: mrNumber,
              ...(headSha ? { sha: headSha } : {}),
              ...(unapprove ? { unapprove: true } : {}),
              ...(opts?.body?.trim() ? { body: opts.body.trim() } : {}),
            }),
          })
          const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null
          if (!res.ok || !payload?.ok) {
            throw new Error(payload?.error?.message || `Request failed (${res.status})`)
          }
        } else {
          if (!target) throw new Error(t('git.mr.errGeneric'))
          const cred = await getStoredEdgeGitCredential(target.origin)
          if (!cred?.password) throw new Error(t('git.mr.errAuth'))
          await approvePlatformMergeRequest({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: mrNumber,
            sha: headSha || undefined,
            body: opts?.body,
            unapprove,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          })
        }
        clearMrClientCache(repo)
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
        }
        notify.success(unapprove ? t('git.mr.unapproveSuccess') : t('git.mr.approveSuccess'))
      } catch (err) {
        notify.error(localizePlatformError(err, t))
      } finally {
        if (mountedRef.current) setApproving(false)
      }
    },
    [approving, effectiveRemoteUrl, headSha, mode, mrNumber, notify, repo, t, target]
  )

  const getThreadsForFile = useCallback(
    (filePath: string) => {
      const targetPath = normalizePath(filePath)
      if (!targetPath) return { active: [] as PlatformReviewThread[], outdated: [] as PlatformReviewThread[] }
      const matching = collection.threads.filter((th) => {
        if (th.kind !== 'inline' || !th.position) return false
        const pNew = normalizePath(th.position.filePath)
        const pOld = normalizePath(th.position.oldPath)
        return pNew === targetPath || (Boolean(pOld) && pOld === targetPath)
      })
      return {
        active: matching.filter((th) => !th.position?.outdated),
        outdated: matching.filter((th) => Boolean(th.position?.outdated)),
      }
    },
    [collection.threads]
  )

  const unresolvedCountByFile = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const th of collection.threads) {
      if (th.kind !== 'inline' || !th.position || th.resolved) continue
      const key = normalizePath(th.position.filePath)
      if (!key) continue
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  }, [collection.threads])

  const buildFileBridge = useCallback(
    (filePath: string): MrCodeReviewBridge | null => {
      if (!mrDetail) return null
      const { active, outdated } = getThreadsForFile(filePath)
      const sourceThreadsByLine = new Map<number, PlatformReviewThread[]>()
      const targetThreadsByLine = new Map<number, PlatformReviewThread[]>()
      for (const th of active) {
        const pos = th.position
        if (!pos) continue
        if (pos.side === 'target' && pos.oldLine) {
          const arr = targetThreadsByLine.get(pos.oldLine) ?? []
          arr.push(th)
          targetThreadsByLine.set(pos.oldLine, arr)
        } else if (pos.newLine) {
          const arr = sourceThreadsByLine.get(pos.newLine) ?? []
          arr.push(th)
          sourceThreadsByLine.set(pos.newLine, arr)
        }
      }
      const cleanPath = normalizePath(filePath)
      return {
        mrNumber: mrDetail.number,
        branch: mrDetail.sourceBranch,
        commitHash: mrDetail.headSha,
        canPostComments: mrDetail.state === 'open',
        currentUsername,
        sourceThreadsByLine,
        targetThreadsByLine,
        outdatedThreads: outdated,
        onSubmitComment: async ({ line, side, body }: { line: number; side: ReviewCommentSide; body: string }) => {
          await postComment({
            body,
            position: {
              filePath: cleanPath,
              line,
              side,
              diffRefs: effectiveDiffRefs,
            },
          })
        },
        onReplyThread: async (threadId: string, body: string) => {
          await postComment({ body, replyToThreadId: threadId })
        },
        onPostGeneralComment: async (body: string) => {
          await postComment({ body })
        },
        onToggleResolve: toggleResolveThread,
        onEditNote: editNote,
        onDeleteNote: deleteNote,
      }
    },
    [currentUsername, deleteNote, editNote, effectiveDiffRefs, getThreadsForFile, mrDetail, postComment, toggleResolveThread]
  )

  return {
    threads: collection.threads,
    diffRefs: effectiveDiffRefs,
    loading,
    approving,
    currentUsername,
    unresolvedCountByFile,
    refreshComments: () => loadComments({ forceRefresh: true }),
    getThreadsForFile,
    buildFileBridge,
    postComment,
    toggleResolveThread,
    editNote,
    deleteNote,
    approveMr,
  }
}
