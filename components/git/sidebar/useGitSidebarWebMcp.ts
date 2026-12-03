'use client'

import { usePathname } from 'next/navigation'
import { type MutableRefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import { type AgentProject, buildAgentProjectTools, canWriteEdgeRepository } from '@/lib/git/agent-project-tools'
import { getDriverMode } from '@/lib/git/driver'
import { repoLogCacheKey } from '@/lib/git/log-view-cache'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import type { GitLogView } from '@/lib/git/types'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import { buildGitStashTools, type StashToolContext } from './stash-webmcp-tools'
import { buildGitSidebarTools, type GitSidebarControls, type GitSidebarToolContext, type SidebarToolSource, sidebarToolSource } from './webmcp-tools'

type Options = Pick<GitSidebarToolContext, 'selection' | 'select' | 'openRepo' | 'historyBranches' | 'setBranchFilter'> & {
  view: GitLogView | null
  cancelLocate: () => void
  refreshAfterStash: StashToolContext['refreshAfterStash']
}

const stashConfirmation = {
  apply: { title: 'git.operations.applyStash', description: 'git.operations.confirmApplyStash' },
  pop: { title: 'git.operations.popStash', description: 'git.operations.confirmPopStash' },
  drop: { title: 'git.operations.deleteStash', description: 'git.operations.confirmDropStash' },
  edit: { title: 'git.operations.editStashMessage', description: 'git.operations.confirmEditStash' },
} as const

const projectConfirmation = {
  checkout: 'git.operations.confirmAgentCheckout',
  branch: 'git.operations.confirmAgentBranch',
  stage: 'git.operations.confirmAgentStage',
  unstage: 'git.operations.confirmAgentUnstage',
  commit: 'git.operations.confirmAgentCommit',
} as const

function isGitPage(pathname: string) {
  const path = stripLocalPrefix(pathname)
  return path === '/git' || path.startsWith('/git/')
}

export function useGitSidebarWebMcp({ view, selection, select, openRepo, historyBranches, setBranchFilter, cancelLocate, refreshAfterStash }: Options): {
  sidebarControls: MutableRefObject<GitSidebarControls | null>
  onLoadStart: (repo: string) => boolean
  onViewLoaded: () => void
  webMcpScope: string | null
  webMcpSource: SidebarToolSource | null
  webMcpWritable: boolean
} {
  const pathname = usePathname()
  const mode = driverModeFromPathname(pathname)
  const t = useT()
  const confirm = useOptionalConfirm()
  const [load, setLoad] = useState(() => ({ pending: false, revision: 0, mode }))
  const sidebarControls = useRef<GitSidebarControls | null>(null)
  const source: ReturnType<typeof sidebarToolSource> | null = view ? sidebarToolSource(view, mode) : null
  const scope = view && !load.pending && load.mode === mode && isGitPage(pathname) ? JSON.stringify([mode, view.repo, source, load.revision]) : null
  const current = useRef<{ scope: string; context: Omit<GitSidebarToolContext, 'sidebar'>; refreshAfterStash: Options['refreshAfterStash'] } | null>(null)
  const projectSession = useRef<{ stop: () => void; tools: WebMcpToolDefinition[] } | null>(null)
  const confirmProject = useRef({ t, confirm })
  const [writableScope, setWritableScope] = useState<string | null>(null)
  const repo = view?.repo
  const writable = Boolean(scope && writableScope === scope)

  useLayoutEffect(() => {
    confirmProject.current = { t, confirm }
    current.current = view && scope ? { scope, context: { view, mode, selection, select, openRepo, historyBranches, setBranchFilter }, refreshAfterStash } : null
  }, [mode, openRepo, scope, select, selection, view, historyBranches, setBranchFilter, refreshAfterStash, t, confirm])

  useEffect(() => {
    if (!scope || !repo || mode !== 'edge' || !repo.startsWith('edge_')) return
    let revision = 0
    const check = async () => {
      const request = ++revision
      const allowed = await canWriteEdgeRepository(mode, repo)
      if (request === revision) setWritableScope(allowed ? scope : null)
    }
    const refresh = () => void check()
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      revision++
      window.removeEventListener('focus', refresh)
    }
  }, [scope, repo, mode])

  useLayoutEffect(() => {
    if (!scope || !repo) return
    const controller = new AbortController()
    const { signal } = controller
    const getProject = (): AgentProject | null => {
      const active = current.current
      if (signal.aborted || active?.scope !== scope || getDriverMode() !== mode || !isGitPage(window.location.pathname)) return null
      return {
        view: active.context.view,
        mode,
        refresh: active.refreshAfterStash,
        confirmWrite(action, target, branch) {
          const { t, confirm } = confirmProject.current
          return (
            confirm?.({
              signal,
              title: t('git.operations.confirmAgentWrite'),
              description: t(projectConfirmation[action], { repo: active.context.view.displayPath, target, branch }),
              confirmVariant: 'warn',
            }) ?? Promise.resolve(false)
          )
        },
      }
    }
    const tools = buildAgentProjectTools(getProject, mode, repo, writable)
    const sidebarTools = buildGitSidebarTools(() => {
      const project = getProject()
      return project && current.current ? { ...current.current.context, sidebar: sidebarControls.current } : null
    })
    const unpublish = publishAgentProject({
      getProject,
      tools: [
        ...tools,
        ...sidebarTools.filter(({ name }) =>
          ['yggit_get_sidebar_state', 'yggit_list_sidebar_items', 'yggit_focus_branch', 'yggit_locate_current_branch', 'yggit_set_branch_history_filter'].includes(name)
        ),
      ],
    })
    const stop = () => {
      controller.abort()
      unpublish()
    }
    projectSession.current = { stop, tools }
    return () => {
      stop()
      projectSession.current = null
    }
  }, [scope, repo, mode, writable])

  const stop = usePageWebMcp(scope ? JSON.stringify([scope, writable]) : null, (signal) => {
    const getActive = () => {
      const active = current.current
      if (signal.aborted || !active || active.scope !== scope || mode !== getDriverMode() || !isGitPage(window.location.pathname)) return null
      return active
    }
    const sidebarTools = buildGitSidebarTools(() => {
      const active = getActive()
      return active ? { ...active.context, sidebar: sidebarControls.current } : null
    })
    const stashTools = source
      ? buildGitStashTools(source, () => {
          const active = getActive()
          if (!active) return null
          return {
            view: active.context.view,
            refreshAfterStash: active.refreshAfterStash,
            confirmStash(action, stash, repo, message) {
              const labels = stashConfirmation[action]
              return (
                confirm?.({
                  signal,
                  title: t(labels.title),
                  description: t(labels.description, { repo, stash: stash.name, subject: stash.subject || stash.hash.slice(0, 12), message: message || '' }),
                  confirmVariant: action === 'drop' || action === 'pop' ? 'fail' : 'warn',
                }) ?? Promise.resolve(false)
              )
            },
          }
        })
      : []
    return [...sidebarTools, ...stashTools, ...(projectSession.current?.tools ?? [])]
  })

  function onLoadStart(repo: string) {
    if (load.mode === getDriverMode() && repoLogCacheKey(repo) === repoLogCacheKey(view?.repo || '')) return false
    stop()
    projectSession.current?.stop()
    cancelLocate()
    setLoad((previous) => ({ ...previous, pending: true, revision: previous.revision + 1 }))
    return true
  }

  function onViewLoaded() {
    const loadedMode = getDriverMode()
    setLoad((previous) => (previous.pending || previous.mode !== loadedMode ? { ...previous, pending: false, mode: loadedMode } : previous))
  }

  return { sidebarControls, onLoadStart, onViewLoaded, webMcpScope: scope, webMcpSource: source, webMcpWritable: writable }
}
