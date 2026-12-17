import { buildStashSidebarAnnotations, evaluateAndFilterStashes, parseStashFilterCriteria, STASH_FILTER_INPUT_PROPERTIES } from '@/lib/agent/stash-audit-helper'
import { dispatchOpenBranchComparison, inferBestBaseBranch } from '@/lib/git/branch-compare'
import type { GitDriverMode } from '@/lib/git/driver/types'
import { type GitHistoryBranch, MAX_HISTORY_BRANCHES } from '@/lib/git/scope'
import { isStashHidden } from '@/lib/git/stash-visibility'
import type { GitLogView, GitSelection } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import { isSectionQueries, nameMatch, SECTION_DEFAULT, type SectionId } from './sidebarUtils'

const sections = Object.keys(SECTION_DEFAULT) as SectionId[]
const sectionSchema = { type: 'string', enum: sections }
const querySchema = { type: 'string', maxLength: 256 }
const branchProperties = { kind: { type: 'string', enum: ['local', 'remote'] }, name: { type: 'string', minLength: 1 } }
const readOnly = { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false }
const navigation = { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false }

export type GitSidebarControls = {
  focusCurrentBranch: () => void
  focusBranch: (branch: GitHistoryBranch) => void
  filterSection: (section: SectionId, query: string) => void
}

export type GitSidebarToolContext = {
  view: GitLogView
  mode: GitDriverMode
  selection: GitSelection
  sidebar: GitSidebarControls | null
  select: (selection: GitSelection) => void
  openRepo: (repo: string) => void
  historyBranches: GitHistoryBranch[]
  setBranchFilter: (branches: GitHistoryBranch[]) => Promise<unknown>
}

function findBranch(view: GitLogView, input: unknown): GitHistoryBranch | null {
  if (!input || typeof input !== 'object' || !('kind' in input) || !('name' in input)) return null
  const { kind, name } = input
  if ((kind !== 'local' && kind !== 'remote') || typeof name !== 'string') return null
  return (kind === 'local' ? view.branches : view.remotes).some((branch) => branch.name === name) ? { kind, name } : null
}

function branchNotFoundError(view: GitLogView, input: unknown) {
  const rawName = input && typeof input === 'object' && 'name' in input && typeof input.name === 'string' ? input.name.trim() : ''
  const needle = rawName.toLowerCase()
  const baseNeedle = needle.includes('/') ? needle.slice(needle.indexOf('/') + 1) : needle
  const candidates: string[] = []
  if (baseNeedle) {
    for (const branch of view.branches) {
      if (branch.name.toLowerCase() === baseNeedle || branch.name.toLowerCase().endsWith(`/${baseNeedle}`)) {
        candidates.push(`local "${branch.name}"`)
      }
    }
    for (const remote of view.remotes) {
      const remoteLower = remote.name.toLowerCase()
      const branchLower = (remote.branch || '').toLowerCase()
      if (remoteLower === needle || branchLower === baseNeedle || remoteLower.endsWith(`/${baseNeedle}`)) {
        candidates.push(`remote "${remote.name}"`)
      }
    }
  }
  const unique = Array.from(new Set(candidates)).slice(0, 4)
  const hint = unique.length > 0 ? ` Matching branches: ${unique.join(', ')}.` : ''
  return webMcpError('branch_not_found', `Use an exact local or remote branch name from the sidebar list.${hint}`)
}

export type SidebarToolSource = 'github-remote' | 'local' | 'edge-mounted'

export function sidebarToolSource(view: GitLogView, mode: GitDriverMode): SidebarToolSource {
  if (view.repo.startsWith('https://github.com/')) return 'github-remote'
  if (mode === 'local') return 'local'
  return 'edge-mounted'
}

export function supportsSection(source: ReturnType<typeof sidebarToolSource>, section: SectionId) {
  if (source === 'local') return true
  if (section === 'submodule') return false
  return source === 'edge-mounted' || section === 'local' || section === 'remote'
}

function readQueries(repo: string): Partial<Record<SectionId, string>> {
  return readGitUiPref(repoPrefKey(repo, 'sectionQueries'), isSectionQueries) ?? {}
}

export function buildGitSidebarTools(getContext: () => GitSidebarToolContext | null, externalWorktreeId?: (path: string) => string): WebMcpToolDefinition[] {
  const localWorktreeIds = new Map<string, string>()
  function worktreeId(path: string) {
    if (externalWorktreeId) return externalWorktreeId(path)
    let id = localWorktreeIds.get(path)
    if (!id) {
      id = `worktree-${localWorktreeIds.size + 1}`
      localWorktreeIds.set(path, id)
    }
    return id
  }

  function define(
    name: string,
    description: string,
    annotations: WebMcpToolDefinition['annotations'],
    properties: Record<string, unknown>,
    required: string[],
    run: (context: GitSidebarToolContext, input: Record<string, unknown>) => unknown
  ): WebMcpToolDefinition {
    return {
      name,
      description,
      annotations,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      execute(input) {
        const context = getContext()
        if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
        return run(context, input ?? {})
      },
    }
  }

  function withSection(context: GitSidebarToolContext, value: unknown, run: (section: SectionId) => unknown) {
    const section = sections.find((candidate) => candidate === value)
    if (!section) return webMcpError('invalid_input', 'Specify a valid sidebar section.')
    if (!supportsSection(sidebarToolSource(context.view, context.mode), section)) {
      return webMcpError('unsupported_section', 'This repository source does not provide the requested section.')
    }
    return run(section)
  }

  function itemsFor(view: GitLogView, section: SectionId) {
    switch (section) {
      case 'local': {
        const pinned = new Set(readGitUiPref(repoPrefKey(view.repo, 'pinnedBranches'), Array.isArray) ?? [])
        const hidden = new Set(readGitUiPref(repoPrefKey(view.repo, 'hiddenBranches'), Array.isArray) ?? [])
        return view.branches.map((item) => ({ ...item, id: item.name, pinned: pinned.has(item.name), hidden: hidden.has(item.name) }))
      }
      case 'remote':
        return view.remotes.map((item) => ({ ...item, id: item.name }))
      case 'stash': {
        const hidden = readGitUiPref(repoPrefKey(view.repo, 'hiddenStashes'), Array.isArray) ?? []
        return view.stashes.map(({ name, hash, base, date, subject }) => ({
          id: name,
          name,
          hash,
          ...(base ? { base } : {}),
          date,
          subject,
          hidden: isStashHidden(hidden, { name, hash }),
        }))
      }
      case 'tag':
        return view.tags.map((item) => ({ ...item, id: item.name }))
      case 'worktree':
        return view.worktrees.map(({ path, head, branch, current }) => ({ id: worktreeId(path), name: path.split(/[/\\]/).filter(Boolean).at(-1) || '', head, branch, current }))
      case 'submodule':
        return view.submodules.filter(({ path }) => isRelativeSubmodulePath(path)).map(({ path, hash, describe }) => ({ id: path, name: path, hash, describe }))
    }
  }

  return [
    define(
      'yggit_get_sidebar_state',
      'Get the active Git repository name, driver, sidebar selection, section availability, exact item counts (local, remote, stash, tag, worktree, submodule), and filters.',
      readOnly,
      {},
      [],
      (context) => {
        const { view, mode, selection, sidebar } = context
        const source = sidebarToolSource(view, mode)
        const queries = readQueries(view.repo)
        const counts: Record<SectionId, number> = {
          local: view.branches.length,
          remote: view.remotes.length,
          stash: view.stashes.length,
          tag: view.tags.length,
          worktree: view.worktrees.length,
          submodule: view.submodules.filter(({ path }) => isRelativeSubmodulePath(path)).length,
        }
        return {
          ok: true,
          repository: (view.displayPath || view.repo).split(/[/\\]/).filter(Boolean).at(-1) || '',
          driver: mode,
          source,
          currentBranch: view.branch || null,
          historyBranches: context.historyBranches,
          selection: selection.kind === 'worktree' ? { kind: selection.kind, id: worktreeId(selection.path) } : selection,
          sidebarVisible: sidebar !== null,
          sections: sections.map((section) => {
            const supported = supportsSection(source, section)
            return { section, supported, count: supported ? counts[section] : null, query: queries[section] ?? '' }
          }),
        }
      }
    ),
    define(
      'yggit_list_sidebar_items',
      'List repository items from a sidebar section. Use the returned item IDs to select an item.',
      readOnly,
      { section: sectionSchema, query: querySchema, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      ['section'],
      (context, input) =>
        withSection(context, input.section, (section) => {
          const { query = '', offset = 0, limit = 50 } = input
          if (
            typeof query !== 'string' ||
            query.length > 256 ||
            typeof offset !== 'number' ||
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            typeof limit !== 'number' ||
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 100
          ) {
            return webMcpError('invalid_input', 'Use a query of up to 256 characters, a nonnegative integer offset, and a limit from 1 to 100.')
          }
          const needle = query.trim().toLowerCase()
          const matches = itemsFor(context.view, section).filter(
            (item) => !needle || nameMatch(item.name, needle) || ('branch' in item && nameMatch(item.branch, needle)) || ('subject' in item && nameMatch(item.subject, needle))
          )
          const pageItems = matches.slice(offset, offset + limit)
          const nextOffset = offset + limit < matches.length ? offset + limit : null
          return { ok: true, section, total: matches.length, returned: pageItems.length, offset, nextOffset, items: pageItems }
        })
    ),
    define(
      'yggit_audit_stashes',
      'Audit stashes with age in days, parsed source branch, branch existence, base visibility, and hidden flag. Supports pagination (offset/limit) and filtering by month (YYYY-MM), dateFrom/dateTo, branch, query, minAgeDays, maxAgeDays, onlyOrphanBranch, or ids.',
      readOnly,
      {
        ...STASH_FILTER_INPUT_PROPERTIES,
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      [],
      (context, input) =>
        withSection(context, 'stash', () => {
          const nowMs = Date.now()
          const criteria = parseStashFilterCriteria(input, nowMs)
          const offset = typeof input.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
          const limit = typeof input.limit === 'number' && Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 100
          const hidden = readGitUiPref(repoPrefKey(context.view.repo, 'hiddenStashes'), Array.isArray) ?? []

          const filtered = evaluateAndFilterStashes({
            stashes: context.view.stashes,
            branches: context.view.branches,
            remotes: context.view.remotes,
            commits: context.view.commits,
            hidden,
            criteria,
            nowMs,
          }).map((entry) => entry.audited)

          const pageItems = filtered.slice(offset, offset + limit)
          const nextOffset = offset + limit < filtered.length ? offset + limit : null
          const sidebarSpotlightTargets = buildStashSidebarAnnotations(filtered)
          return {
            ok: true,
            referenceDate: new Date(nowMs).toISOString().slice(0, 10),
            total: context.view.stashes.length,
            matching: filtered.length,
            returned: pageItems.length,
            offset,
            nextOffset,
            items: pageItems,
            sidebarSpotlightTargets,
          }
        })
    ),
    define(
      'yggit_select_sidebar_item',
      'Select an item in the Git view or open a configured submodule. Commit graph location may continue in the background.',
      navigation,
      { section: sectionSchema, id: { type: 'string', minLength: 1 } },
      ['section', 'id'],
      (context, input) =>
        withSection(context, input.section, (section) => {
          const id = input.id
          if (typeof id !== 'string' || !id) return webMcpError('invalid_input', 'Specify the item ID returned by the list tool.')
          const { view, select, openRepo } = context
          if (section === 'worktree') {
            const worktree = view.worktrees.find((entry) => worktreeId(entry.path) === id)
            if (!worktree) return webMcpError('item_not_found', 'The worktree is no longer available.')
            select({ kind: 'worktree', path: worktree.path })
          } else if (section === 'submodule') {
            const submodule = view.submodules.find((entry) => entry.path === id && isRelativeSubmodulePath(entry.path))
            if (!submodule) return webMcpError('item_not_found', 'The submodule is no longer available.')
            openRepo(submodule.repo)
          } else {
            if (!itemsFor(view, section).some((item) => item.id === id)) return webMcpError('item_not_found', 'The item is no longer available.')
            select({ kind: section, name: id })
          }
          return { ok: true, status: 'accepted', section, id }
        })
    ),
    define('yggit_locate_current_branch', 'Expand the local-branches section and request focus on the current branch in the sidebar.', navigation, {}, [], ({ view, sidebar }) => {
      const branch = view.branch || view.head
      if (!view.branches.some((item) => item.name === branch)) return webMcpError('no_current_branch', 'The repository has no current branch in the sidebar.')
      if (!sidebar) return webMcpError('sidebar_unavailable', 'Return to the repository overview to focus the sidebar.')
      sidebar.focusCurrentBranch()
      return { ok: true, status: 'accepted', branch }
    }),
    define(
      'yggit_focus_branch',
      'Reveal, highlight, and select an exact branch in the sidebar without checking it out. Use the full remote branch name, for example origin/main.',
      navigation,
      branchProperties,
      ['kind', 'name'],
      ({ view, sidebar, select }, input) => {
        const branch = findBranch(view, input)
        if (!branch) return branchNotFoundError(view, input)
        if (!sidebar) return webMcpError('sidebar_unavailable', 'Return to the repository overview to focus the sidebar.')
        sidebar.focusBranch(branch)
        select(branch)
        return { ok: true, status: 'accepted', branch }
      }
    ),
    define(
      'yggit_set_branch_history_filter',
      'Show commits reachable from the selected branch tips in the graph. Pass an empty array to restore full history. Public GitHub URL views support one distinct tip.',
      navigation,
      {
        branches: {
          type: 'array',
          maxItems: MAX_HISTORY_BRANCHES,
          items: { type: 'object', properties: branchProperties, required: ['kind', 'name'], additionalProperties: false },
        },
      },
      ['branches'],
      ({ view, setBranchFilter }, input) => {
        if (!Array.isArray(input.branches) || input.branches.length > MAX_HISTORY_BRANCHES) {
          return webMcpError('invalid_input', `Provide an array of up to ${MAX_HISTORY_BRANCHES} branches.`)
        }
        const branches: GitHistoryBranch[] = []
        for (const value of input.branches) {
          const branch = findBranch(view, value)
          if (!branch) return branchNotFoundError(view, value)
          if (!branches.some((entry) => entry.kind === branch.kind && entry.name === branch.name)) branches.push(branch)
        }
        return setBranchFilter(branches)
      }
    ),
    define(
      'yggit_open_branch_comparison',
      'Open Branch Overall Changes (three-dot merge-base net diff) in the right-hand file tree panel for a target branch against an explicit or auto-inferred base branch.',
      navigation,
      {
        target: { type: 'object', properties: branchProperties, required: ['kind', 'name'], additionalProperties: false },
        base: { type: 'object', properties: branchProperties, required: ['kind', 'name'], additionalProperties: false },
        includeWorktree: { type: 'boolean' },
      },
      ['target'],
      ({ view }, input) => {
        const target = findBranch(view, input.target)
        if (!target) return branchNotFoundError(view, input.target)
        let resolvedBase: GitHistoryBranch | undefined
        if (input.base !== undefined) {
          const explicitBase = findBranch(view, input.base)
          if (!explicitBase) return branchNotFoundError(view, input.base)
          if (explicitBase.kind === target.kind && explicitBase.name === target.name) {
            return webMcpError('invalid_input', 'Base branch and target branch must be different.')
          }
          resolvedBase = explicitBase
        } else {
          resolvedBase = inferBestBaseBranch({ view, target })?.base
        }
        const includeWorktree = typeof input.includeWorktree === 'boolean' ? input.includeWorktree : undefined
        dispatchOpenBranchComparison({
          mode: 'single',
          branchName: target.name,
          isRemote: target.kind === 'remote',
          base: resolvedBase,
          includeWorktree,
        })
        return {
          ok: true,
          status: 'opened',
          target,
          base: resolvedBase ?? null,
          includeWorktree: Boolean(includeWorktree && target.kind === 'local' && target.name === view.branch),
        }
      }
    ),
    define(
      'yggit_filter_sidebar_section',
      'Set the sidebar search query for a section and expand it. Use an empty query to clear the filter.',
      navigation,
      { section: sectionSchema, query: querySchema },
      ['section', 'query'],
      (context, input) =>
        withSection(context, input.section, (section) => {
          if (typeof input.query !== 'string' || input.query.length > 256) return webMcpError('invalid_input', 'Specify a query of up to 256 characters.')
          if (!context.sidebar) return webMcpError('sidebar_unavailable', 'Return to the repository overview to filter the sidebar.')
          context.sidebar.filterSection(section, input.query)
          return { ok: true, section, query: input.query }
        })
    ),
  ]
}

export function isRelativeSubmodulePath(path: string) {
  return Boolean(path) && !/^(?:[/\\]|[a-z]:)/i.test(path) && !path.split(/[/\\]/).includes('..')
}
