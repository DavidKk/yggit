import fs from 'node:fs'
import path from 'node:path'

import { defineApiRoute } from '@/initializer/controller'
import { parseGitWorktrees } from '@/lib/git/parse'
import type { GitWorktreeEntry } from '@/lib/git/types'
import { gitOptional, resolveGitRepo } from '@/services/git/read'
import { resolveCommonGitDirSync, resolveGitDirSync } from '@/services/git/workdesk-probe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WORKTREE_POLL_MS = 15_000
const WORKTREE_GIT_REFRESH_TICKS = 4

function computeWorktreeSignature(entries: GitWorktreeEntry[]): string {
  return entries
    .map((entry) => {
      const exists = entry.bare ? 'bare' : fs.existsSync(entry.path) ? '1' : '0'
      return `${entry.path}:${exists}:${entry.prunable ? '1' : '0'}`
    })
    .join('|')
}

export const GET = defineApiRoute('get:/api/git/watch', async ({ request }) => {
  const url = new URL(request.url)
  const repoInput = url.searchParams.get('repo')?.trim()
  if (!repoInput) {
    return new Response('Missing repo parameter', { status: 400 })
  }

  let repoPath: string
  try {
    repoPath = await resolveGitRepo(repoInput)
  } catch {
    return new Response('Repository not found', { status: 404 })
  }

  const encoder = new TextEncoder()
  const watchers: fs.FSWatcher[] = []
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let worktreeTimer: ReturnType<typeof setInterval> | null = null
  let closed = false

  const cleanup = () => {
    if (closed) return
    closed = true
    if (debounceTimer) clearTimeout(debounceTimer)
    if (heartbeatTimer) clearInterval(heartbeatTimer)
    if (worktreeTimer) clearInterval(worktreeTimer)
    for (const watcher of watchers) {
      try {
        watcher.close()
      } catch {
        // Ignore close errors
      }
    }
    watchers.length = 0
  }

  const stream = new ReadableStream({
    start(controller) {
      const sendEvent = (eventName: string, payload: Record<string, unknown>) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`))
        } catch {
          cleanup()
        }
      }

      const scheduleNotify = (filename?: string | null) => {
        if (closed) return
        if (filename && filename.endsWith('.lock')) return
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          sendEvent('change', { ts: Date.now() })
        }, 500)
      }

      const watchTarget = (target: string, recursive = false) => {
        if (!fs.existsSync(target)) return
        try {
          const watcher = fs.watch(target, { recursive, persistent: false }, (_eventType, filename) => {
            scheduleNotify(typeof filename === 'string' ? filename : undefined)
          })
          watchers.push(watcher)
        } catch {
          // Ignore unsupported recursive watch or permission errors
        }
      }

      const activeGitDir = resolveGitDirSync(repoPath) || path.join(repoPath, '.git')
      const commonGitDir = resolveCommonGitDirSync(activeGitDir)

      watchTarget(path.join(activeGitDir, 'HEAD'))
      watchTarget(path.join(activeGitDir, 'index'))
      watchTarget(path.join(commonGitDir, 'refs'), true)
      watchTarget(path.join(commonGitDir, 'worktrees'), true)
      watchTarget(repoPath, false)

      let cachedWorktrees: GitWorktreeEntry[] = []
      let lastWorktreeSig = ''
      let pollTick = 0
      let pollingWorktrees = false

      const syncWorktreeList = async () => {
        if (closed) return ''
        const raw = await gitOptional(repoPath, ['worktree', 'list', '--porcelain']).catch(() => '')
        if (closed) return lastWorktreeSig
        cachedWorktrees = parseGitWorktrees(raw)
        return computeWorktreeSignature(cachedWorktrees)
      }

      void syncWorktreeList().then((sig) => {
        if (!closed) {
          lastWorktreeSig = sig
        }
      })

      worktreeTimer = setInterval(() => {
        if (closed || pollingWorktrees) return
        pollingWorktrees = true
        void (async () => {
          try {
            pollTick += 1
            const quickSig = computeWorktreeSignature(cachedWorktrees)
            const needGitRefresh = quickSig !== lastWorktreeSig || pollTick % WORKTREE_GIT_REFRESH_TICKS === 0
            const nextSig = needGitRefresh ? await syncWorktreeList() : quickSig
            if (!closed && nextSig !== lastWorktreeSig) {
              lastWorktreeSig = nextSig
              scheduleNotify('worktrees')
            }
          } finally {
            pollingWorktrees = false
          }
        })()
      }, WORKTREE_POLL_MS)

      sendEvent('ready', { ts: Date.now() })
      heartbeatTimer = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(': ping\n\n'))
        } catch {
          cleanup()
        }
      }, 30_000)

      request.signal.addEventListener('abort', cleanup, { once: true })
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
})
