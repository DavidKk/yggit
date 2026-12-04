'use client'

import { usePathname } from 'next/navigation'
import { type MutableRefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { type AgentPermissionCategory, evaluateAgentOperationDecision, isAgentBatchPreapproved, readAgentPermissionConfig } from '@/lib/agent/permissions'
import { type AgentSidebarAnnotation, useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import { type AgentProject, buildAgentProjectTools, canWriteEdgeRepository } from '@/lib/git/agent-project-tools'
import { getDriverMode } from '@/lib/git/driver'
import { repoLogCacheKey } from '@/lib/git/log-view-cache'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import type { GitLogView } from '@/lib/git/types'
import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import { type BranchAuditToolContext, buildGitBranchAuditTools } from './branch-audit-webmcp-tools'
import { buildGitPanelWebMcpTools, type GitPanelToolContext, type PanelConfirmRequest } from './panel-webmcp-tools'
import { buildGitStashTools, type StashToolContext } from './stash-webmcp-tools'
import { buildGitSidebarTools, type GitSidebarControls, type GitSidebarToolContext, type SidebarToolSource, sidebarToolSource } from './webmcp-tools'

type Options = Pick<GitSidebarToolContext, 'selection' | 'select' | 'openRepo' | 'historyBranches' | 'setBranchFilter'> & {
  view: GitLogView | null
  cancelLocate: () => void
  refreshAfterStash: StashToolContext['refreshAfterStash']
  switchWorktree?: (worktreePath: string) => void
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

type CurrentContextRef = {
  scope: string
  context: Omit<GitSidebarToolContext, 'sidebar'>
  refreshAfterStash: Options['refreshAfterStash']
  switchWorktree?: Options['switchWorktree']
}

function createStashAndPanelContexts(params: {
  getActive: () => CurrentContextRef | null
  signal: AbortSignal
  confirmProject: MutableRefObject<{ t: ReturnType<typeof useT>; confirm: ReturnType<typeof useOptionalConfirm>; spotlight: ReturnType<typeof useOptionalSpotlight> }>
  worktreeId: (path: string) => string
}) {
  const { getActive, signal, confirmProject, worktreeId } = params
  const buildStashCtx = (): StashToolContext | null => {
    const active = getActive()
    if (!active) return null
    return {
      view: active.context.view,
      refreshAfterStash: active.refreshAfterStash,
      confirmStash(action, stash, repoLabel, message) {
        const risk = action === 'drop' || action === 'pop' || action === 'apply' ? 'destructive' : 'write'
        const category: AgentPermissionCategory = action === 'drop' ? 'stash_drop' : action === 'pop' || action === 'apply' ? 'stash_apply_pop' : 'stash_save'
        const decision = evaluateAgentOperationDecision(readAgentPermissionConfig(), risk, category)
        if (decision === 'deny') return Promise.resolve(false)
        if (isAgentBatchPreapproved() || decision === 'allow') return Promise.resolve(true)
        const { t: tr, confirm: showConfirm } = confirmProject.current
        if (action === 'save') {
          return (
            showConfirm?.({
              signal,
              title: tr('git.operations.stashChanges') || 'Stash Changes',
              description: `Save working tree changes in ${repoLabel}${message ? ` (${message})` : ''}?`,
              confirmVariant: 'warn',
            }) ?? Promise.resolve(false)
          )
        }
        const labels = stashConfirmation[action]
        return (
          showConfirm?.({
            signal,
            title: tr(labels.title),
            description: tr(labels.description, { repo: repoLabel, stash: stash.name, subject: stash.subject || stash.hash.slice(0, 12), message: message || '' }),
            confirmVariant: action === 'drop' || action === 'pop' ? 'fail' : 'warn',
          }) ?? Promise.resolve(false)
        )
      },
    }
  }

  const buildPanelCtx = (): GitPanelToolContext | null => {
    const active = getActive()
    if (!active) return null
    return {
      view: active.context.view,
      worktreeId,
      openRepo: active.context.openRepo,
      switchWorktree: active.switchWorktree,
      refreshAfterAction: active.refreshAfterStash,
      confirmAction(req: PanelConfirmRequest) {
        const risk = req.action === 'delete_tag' || req.action === 'remove_worktree' || req.action === 'prune_worktrees' ? 'destructive' : 'write'
        const panelCategoryMap: Record<PanelConfirmRequest['action'], AgentPermissionCategory> = {
          create_tag: 'tag_create',
          delete_tag: 'tag_delete',
          create_worktree: 'worktree_create',
          remove_worktree: 'worktree_remove',
          prune_worktrees: 'worktree_remove',
        }
        const category: AgentPermissionCategory = panelCategoryMap[req.action]
        const decision = evaluateAgentOperationDecision(readAgentPermissionConfig(), risk, category)
        if (decision === 'deny') return Promise.resolve(false)
        if (isAgentBatchPreapproved() || decision === 'allow') return Promise.resolve(true)
        const { t: tr, confirm: showConfirm } = confirmProject.current
        const variant = req.action === 'delete_tag' || req.action === 'remove_worktree' || req.action === 'prune_worktrees' ? 'fail' : 'warn'
        let title = tr('git.operations.confirmAgentWrite') || 'Confirm Agent Git operation'
        let description = `Perform ${req.action} on ${req.targetLabel} in ${req.repo}?`
        if (req.action === 'create_tag') {
          title = tr('git.operations.createTag') || 'Create Tag'
          description =
            tr('git.operations.confirmCreateTag', { repo: req.repo, tag: req.targetLabel, target: req.detail || 'HEAD' }) || `In ${req.repo}, create tag ${req.targetLabel}?`
        } else if (req.action === 'delete_tag') {
          title = tr('git.operations.deleteTagLocally', { tag: req.targetLabel }) || `Delete ${req.targetLabel}`
          description = tr('git.operations.deleteTagConfirm', { tag: req.targetLabel }) || `Delete tag "${req.targetLabel}"?`
        } else if (req.action === 'create_worktree') {
          title = tr('git.operations.confirmAgentWrite') || 'Add Worktree'
          description = `Create linked worktree "${req.targetLabel}" (${req.detail || ''}) in ${req.repo}?`
        } else if (req.action === 'remove_worktree') {
          title = tr('git.operations.confirmAgentWrite') || 'Remove Worktree'
          description = `Remove linked worktree "${req.targetLabel}" in ${req.repo}?`
        } else if (req.action === 'prune_worktrees') {
          title = tr('git.operations.pruneWorktreesConfirmTitle') || 'Clean Missing Worktrees'
          description = tr('git.operations.pruneWorktreesConfirmDesc') || `Clean missing worktrees (${req.targetLabel}) in ${req.repo}?`
        }
        return (
          showConfirm?.({
            signal,
            title,
            description,
            confirmVariant: variant,
          }) ?? Promise.resolve(false)
        )
      },
      setSidebarSpotlight(targets: AgentSidebarAnnotation[]) {
        confirmProject.current.spotlight?.setSidebarSpotlightTargets?.(targets)
      },
    }
  }

  return {
    buildStashCtx,
    buildPanelCtx,
    buildBranchAuditCtx: (): BranchAuditToolContext | null => {
      const active = getActive()
      if (!active) return null
      return {
        view: active.context.view,
        refreshAfterBranchAction: active.refreshAfterStash,
        confirmCleanupBranches({ repo, kind, count, filterDesc, previewNames }) {
          const risk = 'destructive'
          const category: AgentPermissionCategory = kind === 'remote' || kind === 'all' ? 'remote_force_delete' : 'branch_delete'
          const decision = evaluateAgentOperationDecision(readAgentPermissionConfig(), risk, category)
          if (decision === 'deny') return Promise.resolve(false)
          if (isAgentBatchPreapproved() || decision === 'allow') return Promise.resolve(true)
          const { t: tr, confirm: showConfirm } = confirmProject.current
          const listPreview = `${previewNames.join(', ')}${count > previewNames.length ? ', ...' : ''}`
          return (
            showConfirm?.({
              signal,
              title: tr('git.operations.deleteFolderBranchesConfirmTitle') || 'Batch Delete Branches',
              description: `Delete ${count} branch(es) (${filterDesc}) in ${repo}: ${listPreview}?`,
              confirmVariant: 'fail',
            }) ?? Promise.resolve(false)
          )
        },
      }
    },
  }
}

export function useGitSidebarWebMcp({ view, selection, select, openRepo, switchWorktree, historyBranches, setBranchFilter, cancelLocate, refreshAfterStash }: Options): {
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
  const spotlight = useOptionalSpotlight()
  const [load, setLoad] = useState(() => ({ pending: false, revision: 0, mode }))
  const sidebarControls = useRef<GitSidebarControls | null>(null)
  const source: ReturnType<typeof sidebarToolSource> | null = view ? sidebarToolSource(view, mode) : null
  const scope = view && !load.pending && load.mode === mode && isGitPage(pathname) ? JSON.stringify([mode, view.repo, source, load.revision]) : null
  const current = useRef<CurrentContextRef | null>(null)
  const projectSession = useRef<{ stop: () => void; tools: WebMcpToolDefinition[]; projectTools: WebMcpToolDefinition[] } | null>(null)
  const confirmProject = useRef({ t, confirm, spotlight })
  const [writableScope, setWritableScope] = useState<string | null>(null)
  const repo = view?.repo
  const writable = Boolean(scope && writableScope === scope)
  const worktreeIdsRef = useRef<{ repo: string; map: Map<string, string> }>({ repo: '', map: new Map() })

  const getWorktreeId = useCallback(
    (worktreePath: string): string => {
      const activeRepo = current.current?.context.view.repo || repo || ''
      if (worktreeIdsRef.current.repo !== activeRepo) {
        worktreeIdsRef.current = { repo: activeRepo, map: new Map() }
      }
      let id = worktreeIdsRef.current.map.get(worktreePath)
      if (!id) {
        id = `worktree-${worktreeIdsRef.current.map.size + 1}`
        worktreeIdsRef.current.map.set(worktreePath, id)
      }
      return id
    },
    [repo]
  )

  useLayoutEffect(() => {
    confirmProject.current = { t, confirm, spotlight }
    current.current = view && scope ? { scope, context: { view, mode, selection, select, openRepo, historyBranches, setBranchFilter }, refreshAfterStash, switchWorktree } : null
  }, [mode, openRepo, switchWorktree, scope, select, selection, view, historyBranches, setBranchFilter, refreshAfterStash, t, confirm, spotlight])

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
          const actionCategoryMap: Record<string, AgentPermissionCategory> = {
            stage: 'stage_unstage',
            unstage: 'stage_unstage',
            commit: 'commit_changes',
            checkout: 'branch_checkout',
            branch: 'branch_create_rename',
          }
          const category: AgentPermissionCategory = actionCategoryMap[action] ?? 'branch_create_rename'
          const decision = evaluateAgentOperationDecision(readAgentPermissionConfig(), 'write', category)
          if (decision === 'deny') return Promise.resolve(false)
          if (isAgentBatchPreapproved() || decision === 'allow') return Promise.resolve(true)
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
      const active = current.current
      return !signal.aborted && active?.scope === scope ? { ...active.context, sidebar: sidebarControls.current } : null
    }, getWorktreeId)
    const { buildStashCtx, buildPanelCtx, buildBranchAuditCtx } = createStashAndPanelContexts({
      getActive: () => (signal.aborted || current.current?.scope !== scope || getDriverMode() !== mode || !isGitPage(window.location.pathname) ? null : current.current),
      signal,
      confirmProject,
      worktreeId: getWorktreeId,
    })
    const activeSource = current.current && source ? source : null
    const agentStashTools = activeSource ? buildGitStashTools(activeSource, buildStashCtx) : []
    const agentPanelTools = activeSource ? buildGitPanelWebMcpTools(activeSource, buildPanelCtx) : []
    const agentBranchTools = activeSource ? buildGitBranchAuditTools(activeSource, buildBranchAuditCtx, writable) : []
    const unpublish = publishAgentProject({
      getProject,
      tools: [...tools, ...sidebarTools, ...agentStashTools, ...agentPanelTools, ...agentBranchTools],
    })
    const stop = () => {
      controller.abort()
      unpublish()
    }
    projectSession.current = { stop, tools: [...tools, ...sidebarTools, ...agentStashTools, ...agentPanelTools, ...agentBranchTools], projectTools: tools }
    return () => {
      stop()
      projectSession.current = null
    }
  }, [scope, repo, mode, source, writable, getWorktreeId])

  const stop = usePageWebMcp(scope ? JSON.stringify([scope, writable]) : null, (signal) => {
    const getActive = () => {
      const active = current.current
      if (signal.aborted || !active || active.scope !== scope || mode !== getDriverMode() || !isGitPage(window.location.pathname)) return null
      return active
    }
    const sidebarTools = buildGitSidebarTools(() => {
      const active = getActive()
      return active ? { ...active.context, sidebar: sidebarControls.current } : null
    }, getWorktreeId)
    const { buildStashCtx, buildPanelCtx, buildBranchAuditCtx } = createStashAndPanelContexts({
      getActive,
      signal,
      confirmProject,
      worktreeId: getWorktreeId,
    })
    const stashTools = source ? buildGitStashTools(source, buildStashCtx) : []
    const panelTools = source ? buildGitPanelWebMcpTools(source, buildPanelCtx) : []
    const branchTools = source ? buildGitBranchAuditTools(source, buildBranchAuditCtx, writable) : []
    // Deduplicate by tool name because projectSession.current.tools already includes sidebar/panel subsets for Agent turns.
    const seen = new Set<string>()
    const combined: WebMcpToolDefinition[] = []
    for (const tool of [...sidebarTools, ...stashTools, ...panelTools, ...branchTools, ...(projectSession.current?.projectTools ?? [])]) {
      if (seen.has(tool.name)) continue
      seen.add(tool.name)
      combined.push(tool)
    }
    return combined
  })

  function onLoadStart(repo: string) {
    if (load.mode === getDriverMode() && repoLogCacheKey(repo) === repoLogCacheKey(view?.repo || '')) return false
    stop()
    projectSession.current?.stop()
    cancelLocate()
    spotlight?.clearSidebarSpotlight?.()
    setLoad((previous) => ({ ...previous, pending: true, revision: previous.revision + 1 }))
    return true
  }

  function onViewLoaded() {
    const loadedMode = getDriverMode()
    setLoad((previous) => (previous.pending || previous.mode !== loadedMode ? { ...previous, pending: false, mode: loadedMode } : previous))
  }

  return { sidebarControls, onLoadStart, onViewLoaded, webMcpScope: scope, webMcpSource: source, webMcpWritable: writable }
}
