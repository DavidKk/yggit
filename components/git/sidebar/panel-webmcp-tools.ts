import type { AgentSidebarAnnotation, SidebarSpotlightSection } from '@/lib/agent/spotlight-context'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey, writeGitUiPref } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import { SECTION_DEFAULT, type SectionId } from './sidebarUtils'
import { isRelativeSubmodulePath, type SidebarToolSource, supportsSection } from './webmcp-tools'

export type PanelWriteAction = 'create_tag' | 'delete_tag' | 'create_worktree' | 'remove_worktree' | 'prune_worktrees'

export interface PanelConfirmRequest {
  action: PanelWriteAction
  repo: string
  targetLabel: string
  detail?: string
}

export interface GitPanelToolContext {
  view: GitLogView
  worktreeId: (path: string) => string
  openRepo: (repo: string) => void
  switchWorktree?: (worktreePath: string) => void
  refreshAfterAction: (isActive: () => boolean) => Promise<void>
  confirmAction: (req: PanelConfirmRequest) => Promise<boolean>
  setSidebarSpotlight: (targets: AgentSidebarAnnotation[]) => void
}

const VALID_SECTIONS = Object.keys(SECTION_DEFAULT) as SectionId[]

function updateTagHiddenList(list: unknown[], name: string, hidden: boolean): string[] {
  const current = list.filter((item): item is string => typeof item === 'string')
  const set = new Set(current)
  if (hidden) set.add(name)
  else set.delete(name)
  return Array.from(set)
}

/**
 * WebMCP + Agent tools for Tag, Worktree, Submodule panels and Sidebar Item Spotlight marking.
 */
export function buildGitPanelWebMcpTools(source: SidebarToolSource, getContext: () => GitPanelToolContext | null): WebMcpToolDefinition[] {
  const markTool: WebMcpToolDefinition = {
    name: 'yggit_mark_sidebar_items',
    description:
      'Highlight and annotate one or more sidebar entries (stash, tag, worktree, submodule, local branch, remote branch) so the Agent can point directly at relevant items with diagnostic evidence and reason badges. Pass an empty targets array to clear sidebar marks.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        targets: {
          type: 'array',
          maxItems: 100,
          items: {
            type: 'object',
            properties: {
              section: { type: 'string', enum: VALID_SECTIONS },
              id: { type: 'string', minLength: 1, maxLength: 512 },
              role: { type: 'string', enum: ['primary', 'related', 'candidate'] },
              evidenceGrade: { type: 'string', enum: ['Fact', 'Derived', 'Hypothesis'] },
              reason: { type: 'string', minLength: 1, maxLength: 1000 },
            },
            required: ['section', 'id', 'role', 'evidenceGrade', 'reason'],
            additionalProperties: false,
          },
        },
      },
      required: ['targets'],
      additionalProperties: false,
    },
    execute(input) {
      const ctx = getContext()
      if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
      const rawTargets = input?.targets
      if (!Array.isArray(rawTargets) || rawTargets.length > 100) {
        return webMcpError('invalid_input', 'Provide an array of up to 100 sidebar targets to mark.')
      }
      if (rawTargets.length === 0) {
        ctx.setSidebarSpotlight([])
        return { ok: true, count: 0, marked: [] }
      }

      const resolved: AgentSidebarAnnotation[] = []
      const { view, worktreeId } = ctx

      for (const item of rawTargets) {
        if (!item || typeof item !== 'object') {
          return webMcpError('invalid_input', 'Each target must be an object with section, id, role, evidenceGrade, and reason.')
        }
        const rec = item as Record<string, unknown>
        const section = VALID_SECTIONS.find((s) => s === rec.section) as SidebarSpotlightSection | undefined
        const id = typeof rec.id === 'string' ? rec.id.trim() : ''
        const role = rec.role === 'primary' || rec.role === 'related' || rec.role === 'candidate' ? rec.role : null
        const evidenceGrade = rec.evidenceGrade === 'Fact' || rec.evidenceGrade === 'Derived' || rec.evidenceGrade === 'Hypothesis' ? rec.evidenceGrade : null
        const reason = typeof rec.reason === 'string' ? rec.reason.trim() : ''

        if (!section || !id || !role || !evidenceGrade || !reason) {
          return webMcpError('invalid_input', 'Provide valid section, id, role, evidenceGrade, and non-empty reason for every target.')
        }
        if (!supportsSection(source, section)) {
          return webMcpError('unsupported_section', `Section "${section}" is unsupported in the current repository source.`)
        }

        if (section === 'local') {
          const found = view.branches.find((b) => b.name === id)
          if (!found) return webMcpError('item_not_found', `Local branch "${id}" was not found. Call yggit_list_sidebar_items(section="local") first.`)
          resolved.push({ section, id: found.name, label: found.name, role, evidenceGrade, reason })
        } else if (section === 'remote') {
          const found = view.remotes.find((r) => r.name === id)
          if (!found) return webMcpError('item_not_found', `Remote branch "${id}" was not found. Call yggit_list_sidebar_items(section="remote") first.`)
          resolved.push({ section, id: found.name, label: found.name, role, evidenceGrade, reason })
        } else if (section === 'stash') {
          const found = view.stashes.find((s) => s.name === id || s.hash === id)
          if (!found) return webMcpError('item_not_found', `Stash "${id}" was not found. Call yggit_list_sidebar_items(section="stash") first.`)
          resolved.push({ section, id: found.name, label: found.subject || found.name, role, evidenceGrade, reason })
        } else if (section === 'tag') {
          const found = view.tags.find((t) => t.name === id)
          if (!found) return webMcpError('item_not_found', `Tag "${id}" was not found. Call yggit_list_sidebar_items(section="tag") first.`)
          resolved.push({ section, id: found.name, label: found.name, role, evidenceGrade, reason })
        } else if (section === 'worktree') {
          const found = view.worktrees.find((w) => worktreeId(w.path) === id || (w.branch && w.branch === id))
          if (!found) return webMcpError('item_not_found', `Worktree "${id}" was not found. Call yggit_list_sidebar_items(section="worktree") first.`)
          const safeId = worktreeId(found.path)
          resolved.push({ section, id: found.path, itemId: safeId, label: found.branch || safeId, role, evidenceGrade, reason })
        } else if (section === 'submodule') {
          const found = view.submodules.find((s) => isRelativeSubmodulePath(s.path) && s.path === id)
          if (!found) return webMcpError('item_not_found', `Submodule "${id}" was not found. Call yggit_list_sidebar_items(section="submodule") first.`)
          resolved.push({ section, id: found.path, label: found.path, role, evidenceGrade, reason })
        }
      }

      ctx.setSidebarSpotlight(resolved)
      return {
        ok: true,
        count: resolved.length,
        marked: resolved.map((entry) => ({
          section: entry.section,
          id: entry.itemId ?? entry.id,
          role: entry.role,
          evidenceGrade: entry.evidenceGrade,
        })),
      }
    },
  }

  if (source === 'github-remote') {
    return [markTool]
  }

  const tagTools: WebMcpToolDefinition[] = [
    {
      name: 'yggit_create_tag',
      description: 'Create a lightweight or annotated Git tag at HEAD or a specific target commit. Requires confirmation in Yggit.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 256 },
          target: { type: 'string', minLength: 1, maxLength: 256 },
          message: { type: 'string', minLength: 1, maxLength: 1024 },
        },
        required: ['name'],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const name = typeof input?.name === 'string' ? input.name.trim() : ''
        const target = typeof input?.target === 'string' && input.target.trim() ? input.target.trim() : undefined
        const message = typeof input?.message === 'string' && input.message.trim() ? input.message.trim() : undefined
        if (!name || /\s/.test(name) || name.includes('\0')) {
          return webMcpError('invalid_input', 'Provide a valid tag name without spaces.')
        }
        const { repo, displayPath } = ctx.view
        const confirmed = await ctx.confirmAction({ action: 'create_tag', repo: displayPath || repo, targetLabel: name, detail: target || 'HEAD' })
        const active = getContext()
        if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
        if (!confirmed) return { ok: true, status: 'cancelled' }

        try {
          const driver = getGitDriver()
          if (!driver.createTag) return webMcpError('unsupported_operation', 'Creating tags is unavailable in this driver.')
          const res = await driver.createTag(repo, name, { target, message })
          if (!res.ok) return webMcpError('tag_operation_failed', res.message)
          return { ok: true, action: 'create_tag', name, target: target || 'HEAD' }
        } catch (error) {
          return webMcpError('tag_operation_failed', error instanceof Error ? error.message : 'Failed to create tag.')
        } finally {
          await active.refreshAfterAction(() => getContext()?.view.repo === repo)
        }
      },
    },
    {
      name: 'yggit_delete_tag',
      description: 'Delete a local (or remote) Git tag from the sidebar tags section. Requires confirmation in Yggit.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 256 },
          remote: { type: 'string', minLength: 1, maxLength: 128 },
        },
        required: ['name'],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const name = typeof input?.name === 'string' ? input.name.trim() : ''
        const remote = typeof input?.remote === 'string' && input.remote.trim() ? input.remote.trim() : undefined
        if (!name) return webMcpError('invalid_input', 'Provide the exact tag name.')
        if (!remote && !ctx.view.tags.some((t) => t.name === name)) {
          return webMcpError('tag_not_found', `Tag "${name}" was not found. Call yggit_list_sidebar_items(section="tag") first.`)
        }
        const { repo, displayPath } = ctx.view
        const confirmed = await ctx.confirmAction({ action: 'delete_tag', repo: displayPath || repo, targetLabel: name, detail: remote })
        const active = getContext()
        if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
        if (!confirmed) return { ok: true, status: 'cancelled' }

        try {
          const driver = getGitDriver()
          if (!driver.deleteTag) return webMcpError('unsupported_operation', 'Deleting tags is unavailable in this driver.')
          const res = await driver.deleteTag(repo, name, remote ? { remote } : undefined)
          if (!res.ok) return webMcpError('tag_operation_failed', res.message)
          return { ok: true, action: 'delete_tag', name, remote: remote || null }
        } catch (error) {
          return webMcpError('tag_operation_failed', error instanceof Error ? error.message : 'Failed to delete tag.')
        } finally {
          await active.refreshAfterAction(() => getContext()?.view.repo === repo)
        }
      },
    },
    {
      name: 'yggit_set_tag_hidden',
      description: 'Hide or reveal a tag in the sidebar tags list.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 256 },
          hidden: { type: 'boolean' },
        },
        required: ['name', 'hidden'],
        additionalProperties: false,
      },
      execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const name = typeof input?.name === 'string' ? input.name.trim() : ''
        if (!name || typeof input?.hidden !== 'boolean') {
          return webMcpError('invalid_input', 'Provide tag name and boolean hidden flag.')
        }
        if (!ctx.view.tags.some((t) => t.name === name)) {
          return webMcpError('tag_not_found', `Tag "${name}" was not found.`)
        }
        const key = repoPrefKey(ctx.view.repo, 'hiddenTags')
        const hiddenTags = readGitUiPref(key, Array.isArray) ?? []
        writeGitUiPref(key, updateTagHiddenList(hiddenTags, name, input.hidden))
        return { ok: true, name, hidden: input.hidden }
      },
    },
  ]

  if (source !== 'local') {
    return [...tagTools, markTool]
  }

  const worktreeTools: WebMcpToolDefinition[] = [
    {
      name: 'yggit_switch_worktree',
      description: 'Switch the active Git view to another linked worktree workspace using the exact id returned by yggit_list_sidebar_items for section worktree.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', minLength: 1 } },
        required: ['id'],
        additionalProperties: false,
      },
      execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const id = typeof input?.id === 'string' ? input.id.trim() : ''
        if (!id) return webMcpError('invalid_input', 'Provide a worktree ID from yggit_list_sidebar_items.')
        const entry = ctx.view.worktrees.find((w) => ctx.worktreeId(w.path) === id)
        if (!entry) return webMcpError('item_not_found', 'The requested worktree was not found.')
        if (entry.bare || entry.prunable) return webMcpError('invalid_worktree_state', 'Bare or missing worktrees cannot be opened directly.')
        const switchFn = ctx.switchWorktree ?? ctx.openRepo
        switchFn(entry.path)
        return { ok: true, status: 'accepted', id, branch: entry.branch || null }
      },
    },
    {
      name: 'yggit_create_worktree',
      description: 'Create a new linked Git worktree directory. Requires confirmation in Yggit.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', minLength: 1, maxLength: 512 },
          branch: { type: 'string', minLength: 1, maxLength: 256 },
        },
        required: ['path'],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const wtPath = typeof input?.path === 'string' ? input.path.trim() : ''
        const branch = typeof input?.branch === 'string' && input.branch.trim() ? input.branch.trim() : undefined
        if (!wtPath || wtPath.includes('\0')) return webMcpError('invalid_input', 'Provide a valid worktree directory path.')
        const { repo, displayPath } = ctx.view
        const confirmed = await ctx.confirmAction({ action: 'create_worktree', repo: displayPath || repo, targetLabel: branch || wtPath, detail: wtPath })
        const active = getContext()
        if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
        if (!confirmed) return { ok: true, status: 'cancelled' }

        try {
          const driver = getGitDriver()
          if (!driver.addWorktree) return webMcpError('unsupported_operation', 'Creating worktrees is unavailable in this driver.')
          const res = await driver.addWorktree(repo, wtPath, branch)
          if (!res.ok) return webMcpError('worktree_operation_failed', res.message)
          return { ok: true, action: 'create_worktree', branch: branch || null }
        } catch (error) {
          return webMcpError('worktree_operation_failed', error instanceof Error ? error.message : 'Failed to create worktree.')
        } finally {
          await active.refreshAfterAction(() => getContext()?.view.repo === repo)
        }
      },
    },
    {
      name: 'yggit_remove_worktree',
      description: 'Remove a linked or missing Git worktree using the exact id returned by yggit_list_sidebar_items for section worktree. Requires confirmation in Yggit.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', minLength: 1 } },
        required: ['id'],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const id = typeof input?.id === 'string' ? input.id.trim() : ''
        const entry = ctx.view.worktrees.find((w) => ctx.worktreeId(w.path) === id)
        if (!entry) return webMcpError('item_not_found', 'The requested worktree was not found.')
        if (entry.current || entry.bare) return webMcpError('invalid_worktree_state', 'Cannot remove the active or bare worktree.')
        const { repo, displayPath } = ctx.view
        const confirmed = await ctx.confirmAction({ action: 'remove_worktree', repo: displayPath || repo, targetLabel: entry.branch || id })
        const active = getContext()
        if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
        if (!confirmed) return { ok: true, status: 'cancelled' }

        try {
          const driver = getGitDriver()
          if (!driver.removeWorktree) return webMcpError('unsupported_operation', 'Removing worktrees is unavailable in this driver.')
          const res = await driver.removeWorktree(repo, entry.path)
          if (!res.ok) return webMcpError('worktree_operation_failed', res.message)
          return { ok: true, action: 'remove_worktree', id, branch: entry.branch || null }
        } catch (error) {
          return webMcpError('worktree_operation_failed', error instanceof Error ? error.message : 'Failed to remove worktree.')
        } finally {
          await active.refreshAfterAction(() => getContext()?.view.repo === repo)
        }
      },
    },
    {
      name: 'yggit_prune_worktrees',
      description: 'Clean up missing (prunable) Git worktree registrations. Requires confirmation in Yggit.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          ids: { type: 'array', maxItems: 50, items: { type: 'string', minLength: 1 } },
        },
        required: [],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const ids = Array.isArray(input?.ids) ? input.ids.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : null
        const candidates = ctx.view.worktrees.filter((w) => Boolean(w.prunable) && !w.bare && (!ids || ids.includes(ctx.worktreeId(w.path))))
        if (candidates.length === 0) {
          return webMcpError('item_not_found', 'No matching missing/prunable worktrees were found.')
        }
        const { repo, displayPath } = ctx.view
        const confirmed = await ctx.confirmAction({ action: 'prune_worktrees', repo: displayPath || repo, targetLabel: `${candidates.length} missing worktree(s)` })
        const active = getContext()
        if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
        if (!confirmed) return { ok: true, status: 'cancelled' }

        try {
          const driver = getGitDriver()
          if (!driver.pruneWorktrees) return webMcpError('unsupported_operation', 'Pruning worktrees is unavailable in this driver.')
          const res = await driver.pruneWorktrees(
            repo,
            candidates.map((c) => c.path)
          )
          if (!res.ok) return webMcpError('worktree_operation_failed', res.message)
          return { ok: true, action: 'prune_worktrees', count: res.count ?? candidates.length }
        } catch (error) {
          return webMcpError('worktree_operation_failed', error instanceof Error ? error.message : 'Failed to prune worktrees.')
        } finally {
          await active.refreshAfterAction(() => getContext()?.view.repo === repo)
        }
      },
    },
  ]

  const submoduleTools: WebMcpToolDefinition[] = [
    {
      name: 'yggit_open_submodule',
      description: 'Open a configured Git submodule repository using the exact relative id returned by yggit_list_sidebar_items for section submodule.',
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', minLength: 1 } },
        required: ['id'],
        additionalProperties: false,
      },
      execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
        const id = typeof input?.id === 'string' ? input.id.trim() : ''
        const submodule = ctx.view.submodules.find((s) => isRelativeSubmodulePath(s.path) && s.path === id)
        if (!submodule) return webMcpError('item_not_found', `Submodule "${id}" was not found.`)
        ctx.openRepo(submodule.repo)
        return { ok: true, status: 'accepted', id: submodule.path }
      },
    },
  ]

  return [...tagTools, ...worktreeTools, ...submoduleTools, markTool]
}
