import type { ReactNode } from 'react'

import { getDriverMode } from '@/lib/git/driver'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { extractPathBasename, extractStashMessageLabel, filterAndRankBySearch, scoreSearchFields, scoreSearchText } from '@/lib/git/search-rank'
import { isStashHidden } from '@/lib/git/stash-visibility'
import type { GitLogView, GitSelection } from '@/lib/git/types'
import { isRecordBoolean } from '@/lib/git/ui-prefs'

export type SectionId = 'local' | 'remote' | 'stash' | 'tag' | 'worktree' | 'submodule'

export const SECTION_DEFAULT: Record<SectionId, boolean> = {
  local: true,
  remote: false,
  stash: false,
  tag: false,
  worktree: false,
  submodule: false,
}

export function isSectionMap(value: unknown): value is Record<SectionId, boolean> {
  if (!isRecordBoolean(value)) return false
  return true
}

export function sectionsOf(value: Record<SectionId, boolean> | Record<string, boolean>): Record<SectionId, boolean> {
  return { ...SECTION_DEFAULT, ...(value as Partial<Record<SectionId, boolean>>) }
}

export function isSectionQueries(value: unknown): value is Partial<Record<SectionId, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value as Record<string, unknown>).every((item) => typeof item === 'string')
}

export type BranchItem = {
  name: string
  path: string
  current?: boolean
  title?: string
  tip?: string
  ahead?: number
  behind?: number
  upstream?: string
}

export type BranchNode = {
  id: string
  label: string
  item?: BranchItem
  children: BranchNode[]
}

export function selectionKey(selection: GitSelection): string {
  if (selection.kind === 'all') return 'all'
  if (selection.kind === 'worktree') return `worktree:${selection.path}`
  return `${selection.kind}:${selection.name}`
}

export function groupRemotes(remotes: GitLogView['remotes']): Array<{ source: string; branches: GitLogView['remotes'] }> {
  const map = new Map<string, GitLogView['remotes']>()
  for (const remote of remotes) {
    const list = map.get(remote.remote) || []
    list.push(remote)
    map.set(remote.remote, list)
  }
  return [...map.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([source, branches]) => ({
      source,
      branches: branches.slice().sort((left, right) => left.branch.localeCompare(right.branch) || left.name.localeCompare(right.name)),
    }))
}

export function buildBranchTree(items: BranchItem[], rawQuery = ''): BranchNode[] {
  type Raw = { name: string; item?: BranchItem; kids: Map<string, Raw> }
  type RankedNode = { node: BranchNode; bestScore: number }
  const root = new Map<string, Raw>()
  const query = rawQuery.trim()

  for (const item of items) {
    const parts = item.path.split('/').filter(Boolean)
    if (parts.length === 0) continue
    let map = root
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index]
      let raw = map.get(name)
      if (!raw) {
        raw = { name, kids: new Map() }
        map.set(name, raw)
      }
      if (index === parts.length - 1) raw.item = item
      map = raw.kids
    }
  }

  const compareDefault = (left: BranchNode, right: BranchNode) => Number(right.children.length > 0) - Number(left.children.length > 0) || left.label.localeCompare(right.label)

  const compareRanked = (left: RankedNode, right: RankedNode) => {
    if (query && left.bestScore !== right.bestScore) {
      return left.bestScore - right.bestScore
    }
    return compareDefault(left.node, right.node)
  }

  const toRankedNode = (raw: Raw, prefix: string): RankedNode => {
    const id = prefix ? `${prefix}/${raw.name}` : raw.name
    const rankedChildren = [...raw.kids.values()].map((child) => toRankedNode(child, id)).sort(compareRanked)
    const children = rankedChildren.map((entry) => entry.node)

    let bestScore = Number.MAX_SAFE_INTEGER
    if (query) {
      if (raw.item) {
        const itemScore = scoreSearchFields(query, [raw.item.path, raw.item.name, raw.name])
        if (itemScore !== null && itemScore < bestScore) bestScore = itemScore
      }
      for (const child of rankedChildren) {
        if (child.bestScore < bestScore) bestScore = child.bestScore
      }
      const labelScore = scoreSearchText(raw.name, query)
      if (labelScore !== null && labelScore + 500 < bestScore) {
        bestScore = labelScore + 500
      }
    }

    return {
      node: { id, label: raw.name, item: raw.item, children },
      bestScore,
    }
  }

  return [...root.values()]
    .map((raw) => toRankedNode(raw, ''))
    .sort(compareRanked)
    .map((entry) => entry.node)
}

export function buildRankedRemoteTrees(
  remoteGroups: Array<{ source: string; branches: GitLogView['remotes'] }>,
  remoteNeedle: string,
  branchFocus?: { branch: GitHistoryBranch } | null
) {
  const query = remoteNeedle.trim()
  const mapped = remoteGroups
    .map((group, index) => {
      const branches = group.branches.filter(
        (remote) =>
          (branchFocus?.branch.kind === 'remote' && branchFocus.branch.name === remote.name) ||
          nameMatch(remote.name, query) ||
          nameMatch(remote.branch || '', query) ||
          nameMatch(remote.remote, query)
      )
      let bestScore = Number.MAX_SAFE_INTEGER
      if (query) {
        for (const remote of branches) {
          const score = scoreSearchFields(query, [remote.branch || remote.name, remote.name], [remote.remote])
          if (score !== null && score < bestScore) bestScore = score
        }
      }
      return {
        source: group.source,
        count: branches.length,
        branches: group.branches,
        tree: buildBranchTree(
          branches.map((remote) => ({
            name: remote.name,
            path: remote.branch || remote.name,
            title: remote.name,
            tip: remote.tip,
          })),
          query
        ),
        bestScore,
        index,
      }
    })
    .filter((group) => !query || group.count > 0)

  if (!query) {
    return mapped.map(({ bestScore: _s, index: _i, ...rest }) => rest)
  }

  return mapped.sort((left, right) => left.bestScore - right.bestScore || left.index - right.index).map(({ bestScore: _s, index: _i, ...rest }) => rest)
}

export function rankSidebarStashes(stashes: GitLogView['stashes'], hiddenStashes: string[], stashNeedle: string): GitLogView['stashes'] {
  const visible = stashes.filter((stash) => !isStashHidden(hiddenStashes, stash))
  if (!stashNeedle.trim()) return visible
  return filterAndRankBySearch(visible, stashNeedle, (stash, query) => scoreSearchFields(query, [extractStashMessageLabel(stash.subject), stash.name, stash.subject]))
}

export function rankSidebarTags(tags: GitLogView['tags'], hiddenTags: string[], tagNeedle: string): GitLogView['tags'] {
  const visible = tags.filter((tag) => !hiddenTags.includes(tag.name))
  if (!tagNeedle.trim()) return visible
  return filterAndRankBySearch(visible, tagNeedle, (tag, query) => scoreSearchFields(query, [tag.name]))
}

export function rankSidebarWorktrees(worktrees: GitLogView['worktrees'], worktreeNeedle: string): GitLogView['worktrees'] {
  if (!worktreeNeedle.trim()) return worktrees
  return filterAndRankBySearch(worktrees, worktreeNeedle, (entry, query) => scoreSearchFields(query, [entry.branch, extractPathBasename(entry.path)], [entry.path]))
}

export function rankSidebarSubmodules(submodules: GitLogView['submodules'], submoduleNeedle: string): GitLogView['submodules'] {
  if (!submoduleNeedle.trim()) return submodules
  return filterAndRankBySearch(submodules, submoduleNeedle, (sub, query) => scoreSearchFields(query, [extractPathBasename(sub.path), sub.path], [sub.describe]))
}

export type BranchRow = { node: BranchNode; depth: number; parentId: string }

export function visibleBranchRows(nodes: BranchNode[], prefix: string, folderOpen: (id: string) => boolean, depth: number, parentId: string): BranchRow[] {
  const rows: BranchRow[] = []
  const visit = (items: BranchNode[], level: number, parent: string) => {
    for (const node of items) {
      rows.push({ node, depth: level, parentId: parent })
      if (node.children.length && folderOpen(`${prefix}:${node.id}`)) visit(node.children, level + 1, `${prefix}:${node.id}`)
    }
  }
  visit(nodes, depth, parentId)
  return rows
}

export type SidebarRowType = { id: string; render: () => ReactNode }

export function collectFolderIds(nodes: BranchNode[], idPrefix: string, into: string[] = []): string[] {
  for (const node of nodes) {
    if (node.children.length === 0) continue
    into.push(`${idPrefix}:${node.id}`)
    collectFolderIds(node.children, idPrefix, into)
  }
  return into
}

export function collectAllBranchItems(node: BranchNode): BranchItem[] {
  const list: BranchItem[] = []
  if (node.item) list.push(node.item)
  for (const child of node.children) {
    list.push(...collectAllBranchItems(child))
  }
  return list
}

export function nameMatch(value: string, needle: string) {
  return !needle || value.toLowerCase().includes(needle)
}

export const SECTION_EMPTY_KEY: Record<SectionId, `git.sidebar.empty.${SectionId}`> = {
  local: 'git.sidebar.empty.local',
  remote: 'git.sidebar.empty.remote',
  stash: 'git.sidebar.empty.stash',
  tag: 'git.sidebar.empty.tag',
  worktree: 'git.sidebar.empty.worktree',
  submodule: 'git.sidebar.empty.submodule',
}

/**
 * Resolve visually distinct sidebar row classes for idle/hover, current (checked-out/active worktree),
 * selected, agent-spotlit, and combined states so text, border, and background colors never clash.
 */
export function sidebarRowStateClass({
  current,
  active,
  muted,
  adjacentPrevActive = false,
  spotlit = null,
}: {
  current?: boolean
  active: boolean
  muted?: boolean
  adjacentPrevActive?: boolean
  spotlit?: 'primary' | 'secondary' | null
}): string {
  if (spotlit) {
    const bgAlpha = active ? 18 : spotlit === 'primary' ? 12 : 7
    const hoverAlpha = active ? 24 : spotlit === 'primary' ? 18 : 12
    const borderAlpha = active ? 55 : spotlit === 'primary' ? 38 : 25
    const leftEdge = current ? 'inset_3px_0_0_0_var(--ok),' : ''
    const ringShadow = `${leftEdge}inset_0_0_0_1px_color-mix(in_oklab,var(--accent)_${borderAlpha}%,transparent)`
    const textTone = !active && spotlit === 'secondary' ? 'text-accent/90' : 'text-accent'
    return `bg-[color-mix(in_oklab,var(--accent)_${bgAlpha}%,transparent)] ${textTone} shadow-[${ringShadow}] hover:bg-[color-mix(in_oklab,var(--accent)_${hoverAlpha}%,transparent)]`
  }
  if (current && active) {
    return adjacentPrevActive
      ? 'bg-[color-mix(in_oklab,var(--ok)_16%,transparent)] text-ok shadow-[inset_3px_0_0_0_var(--ok),inset_-1px_0_0_0_color-mix(in_oklab,var(--ok)_48%,transparent),inset_0_-1px_0_0_color-mix(in_oklab,var(--ok)_48%,transparent)] hover:bg-[color-mix(in_oklab,var(--ok)_22%,transparent)]'
      : 'bg-[color-mix(in_oklab,var(--ok)_16%,transparent)] text-ok shadow-[inset_3px_0_0_0_var(--ok),inset_0_0_0_1px_color-mix(in_oklab,var(--ok)_48%,transparent)] hover:bg-[color-mix(in_oklab,var(--ok)_22%,transparent)]'
  }
  if (current) {
    return 'bg-[color-mix(in_oklab,var(--ok)_7%,transparent)] text-ink shadow-[inset_3px_0_0_0_var(--ok)] hover:bg-[color-mix(in_oklab,var(--ok)_12%,transparent)]'
  }
  if (active) {
    return adjacentPrevActive
      ? 'bg-[var(--focus-contrast-bg)] text-focus-contrast shadow-[inset_1px_0_0_0_color-mix(in_oklab,var(--focus-contrast)_40%,transparent),inset_-1px_0_0_0_color-mix(in_oklab,var(--focus-contrast)_40%,transparent),inset_0_-1px_0_0_color-mix(in_oklab,var(--focus-contrast)_40%,transparent)] hover:bg-[color-mix(in_oklab,var(--focus-contrast)_20%,transparent)]'
      : 'bg-[var(--focus-contrast-bg)] text-focus-contrast shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--focus-contrast)_40%,transparent)] hover:bg-[color-mix(in_oklab,var(--focus-contrast)_20%,transparent)]'
  }
  return muted ? 'text-ink-soft hover:text-ink hover:bg-[var(--overlay-06)]' : 'text-ink hover:bg-[var(--overlay-06)]'
}

/**
 * Compute left offset (px) and container size class for left-gutter status dots so nested rows (`depth > 0`)
 * keep the same `size-3` (12px) + `gap-1.5` (6px) dot-to-icon spacing as MR list rows.
 */
export function resolveSidebarLeftDotLayout(depth: number): { left: number; boxClass: string } {
  if (depth > 0) {
    return {
      left: Math.max(0, 8 + depth * 14 - 18),
      boxClass: 'size-3',
    }
  }
  return {
    left: 0,
    boxClass: 'size-2',
  }
}

/** Reveal/open a local folder in the native host file manager (Finder / File Explorer). */
export async function openFolderInHost(targetPath: string, onError: () => void): Promise<void> {
  if (getDriverMode() !== 'local') {
    onError()
    return
  }
  try {
    const res = await fetch('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath, reveal: false }),
    })
    if (!res.ok) onError()
  } catch {
    onError()
  }
}
