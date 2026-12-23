'use client'

import React from 'react'
import { LuCaseSensitive, LuCircleAlert, LuInfo, LuOctagonAlert, LuPencil, LuTriangleAlert } from 'react-icons/lu'
import { TiMinusOutline, TiPlusOutline } from 'react-icons/ti'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { formatConflictBreakdown, styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import {
  compareConflictSeverity,
  type ConflictSeverity,
  type ConflictSeverityFilter,
  type ConflictSummaryCounts,
  matchesSeverityFilter,
  mergeConflictSummaries,
} from '@/lib/git/conflict-types'
import type { GitFileChange } from '@/lib/git/types'
import { cn } from '@/lib/utils'

export type ConflictCounts = Record<string, number | null>
export type ChangeKind = 'add' | 'edit' | 'del'
export type FileView = 'path' | 'tree' | 'all'
export type WorktreeLayout = 'split' | 'unified'

export function isFileView(value: unknown): value is FileView {
  return value === 'path' || value === 'tree' || value === 'all'
}

export type PathGroup = { dir: string; files: GitFileChange[] }

export type TreeNode = {
  name: string
  path: string
  file?: GitFileChange
  children: TreeNode[]
}

export type ChangeCounts = {
  add: number
  edit: number
  del: number
  conflict?: number | null
  conflictSummary?: ConflictSummaryCounts
}

type TFn = ReturnType<typeof useT>

export function statusKind(status: string): ChangeKind | null {
  if (!status) return null
  if (status === 'A' || status === 'C') return 'add'
  if (status === 'D') return 'del'
  return 'edit'
}

export function fileStateMark(
  file: GitFileChange | undefined,
  t: TFn
): { label: string; className: string; Icon: typeof TiPlusOutline | typeof LuPencil | typeof LuTriangleAlert; kind: ChangeKind } | null {
  if (!file) return null
  const status = file.status || ''
  const isStaged = Boolean(file.staged)
  const isConflict = Boolean(file.conflict || status === 'C')

  if (isConflict) {
    return {
      label: t('git.operations.conflictBadge') || 'Conflict',
      className: 'text-fail animate-pulse',
      Icon: LuTriangleAlert,
      kind: 'edit',
    }
  }
  if (status === 'A' || status === '?' || status === 'U') {
    return {
      label: isStaged ? t('git.operations.stagedBadge') || 'Staged' : t('git.status.add') || 'Added',
      className: isStaged ? 'text-accent font-semibold' : 'text-ok',
      Icon: TiPlusOutline,
      kind: 'add',
    }
  }
  if (status === 'D') {
    return {
      label: isStaged ? t('git.operations.stagedBadge') || 'Staged' : t('git.status.delete') || 'Deleted',
      className: isStaged ? 'text-accent font-semibold' : 'text-fail',
      Icon: TiMinusOutline,
      kind: 'del',
    }
  }
  return {
    label: isStaged ? t('git.operations.stagedBadge') || 'Staged' : status === 'R' ? t('git.status.rename') || 'Renamed' : t('git.status.modify') || 'Modified',
    className: isStaged ? 'text-accent font-semibold' : 'text-warn',
    Icon: LuPencil,
    kind: 'edit',
  }
}

export function buildTree(files: GitFileChange[]): TreeNode[] {
  const root: TreeNode[] = []
  const directories = new Map<TreeNode[], Map<string, TreeNode>>()
  for (const file of files) {
    if (!file.path || file.path.endsWith('/')) continue
    const parts = file.path.split('/').filter(Boolean)
    if (parts.length === 0) continue
    let list = root
    let path = ''
    parts.forEach((name, index) => {
      path = path ? `${path}/${name}` : name
      let siblings = directories.get(list)
      if (!siblings) {
        siblings = new Map()
        directories.set(list, siblings)
      }
      let node = siblings.get(name)
      if (!node) {
        node = { name, path, children: [] }
        list.push(node)
        siblings.set(name, node)
      }
      if (index === parts.length - 1) node.file = file
      list = node.children
    })
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((left, right) => Number(right.children.length > 0) - Number(left.children.length > 0) || left.name.localeCompare(right.name))
    nodes.forEach((node) => sort(node.children))
  }
  sort(root)
  return root
}

export function groupByPath(files: GitFileChange[]): PathGroup[] {
  const map = new Map<string, GitFileChange[]>()
  for (const file of files) {
    if (!file.path || file.path.endsWith('/')) continue
    const slash = file.path.lastIndexOf('/')
    const dir = slash >= 0 ? `${file.path.slice(0, slash + 1)}` : ''
    const list = map.get(dir) || []
    list.push(file)
    map.set(dir, list)
  }
  return [...map.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dir, items]) => ({
      dir,
      files: items.slice().sort((left, right) => left.path.localeCompare(right.path)),
    }))
}

export function tally(node: TreeNode, conflicts: ConflictCounts, index?: Map<string, ChangeCounts>, fileResolutions?: Record<string, ConflictSummaryCounts>): ChangeCounts {
  const leafSummary = node.file ? fileResolutions?.[node.path] : undefined
  const childSummaries: ConflictSummaryCounts[] = leafSummary ? [leafSummary] : []
  const counts: ChangeCounts = { add: 0, edit: 0, del: 0, conflict: conflicts[node.path] }
  const kind = node.file ? statusKind(node.file.status) : null
  if (kind) counts[kind] += 1
  for (const child of node.children) {
    const next = tally(child, conflicts, index, fileResolutions)
    counts.add += next.add
    counts.edit += next.edit
    counts.del += next.del
    if (next.conflict !== undefined) {
      counts.conflict = counts.conflict === null || next.conflict === null ? null : (counts.conflict ?? 0) + next.conflict
    }
    if (next.conflictSummary) {
      childSummaries.push(next.conflictSummary)
    }
  }
  if (childSummaries.length > 0) {
    counts.conflictSummary = childSummaries.length === 1 ? childSummaries[0] : mergeConflictSummaries(childSummaries)
  }
  index?.set(node.path, counts)
  return counts
}

export function folderPaths(nodes: TreeNode[], into: string[] = []): string[] {
  for (const node of nodes) {
    if (node.children.length > 0) {
      into.push(node.path)
      folderPaths(node.children, into)
    }
  }
  return into
}

export function getAncestorPaths(filePath: string): string[] {
  if (!filePath) return []
  const parts = filePath.split('/').filter(Boolean)
  const ancestors: string[] = []
  let current = ''
  for (let i = 0; i < parts.length - 1; i++) {
    current = current ? `${current}/${parts[i]}` : parts[i]
    ancestors.push(current)
  }
  return ancestors
}

/** Merge previously expanded folders with default expansion and selected file ancestors. */
export function mergeOpenPathsForFiles(prev: Set<string>, files: GitFileChange[], expandDefault: boolean, selectedPath: string): Set<string> {
  const allFolderPaths = folderPaths(buildTree(files))
  const next = new Set<string>()
  if (prev.size > 0) {
    for (const p of prev) {
      if (allFolderPaths.includes(p)) next.add(p)
    }
  } else if (expandDefault) {
    for (const p of allFolderPaths) next.add(p)
  }
  if (selectedPath) {
    for (const anc of getAncestorPaths(selectedPath)) next.add(anc)
  }
  return next
}

export interface CommitPanelMemoComparable {
  repo: string
  remoteUrl?: string
  width: number
  title?: string
  selectedPath: string
  commit: { hash: string; subject: string; refs: string[] }
  conflictFiles?: string[]
  conflictFileCounts?: Record<string, number | null>
  conflictFileResolutions?: Record<string, ConflictSummaryCounts>
  defaultConflictsOnly?: boolean
  mrDetail?: { number: number; headSha?: string } | null
  diffRequest?: { perspective: string; previewBase: string; previewHead: string } | null
  subHeaderKey?: string
  footerKey?: string
}

export function areCommitPanelPropsEqual<T extends CommitPanelMemoComparable>(prev: T, next: T): boolean {
  if (prev.repo !== next.repo) return false
  if (prev.remoteUrl !== next.remoteUrl) return false
  if (prev.width !== next.width) return false
  if (prev.title !== next.title) return false
  if (prev.selectedPath !== next.selectedPath) return false
  if (prev.subHeaderKey !== next.subHeaderKey) return false
  if (prev.footerKey !== next.footerKey) return false
  if (
    prev.diffRequest?.perspective !== next.diffRequest?.perspective ||
    prev.diffRequest?.previewBase !== next.diffRequest?.previewBase ||
    prev.diffRequest?.previewHead !== next.diffRequest?.previewHead
  ) {
    return false
  }
  if (Boolean(prev.defaultConflictsOnly) !== Boolean(next.defaultConflictsOnly)) return false
  if (prev.mrDetail?.number !== next.mrDetail?.number || prev.mrDetail?.headSha !== next.mrDetail?.headSha) return false
  if (prev.commit.hash !== next.commit.hash || prev.commit.subject !== next.commit.subject) return false
  if (prev.commit.refs.length !== next.commit.refs.length || prev.commit.refs.some((r, i) => r !== next.commit.refs[i])) return false
  if (prev.conflictFiles !== next.conflictFiles) {
    if (!prev.conflictFiles || !next.conflictFiles) return false
    if (prev.conflictFiles.length !== next.conflictFiles.length || prev.conflictFiles.some((f, i) => f !== next.conflictFiles![i])) return false
  }
  if (prev.conflictFileCounts !== next.conflictFileCounts) {
    if (JSON.stringify(prev.conflictFileCounts ?? null) !== JSON.stringify(next.conflictFileCounts ?? null)) return false
  }
  if (prev.conflictFileResolutions !== next.conflictFileResolutions) {
    if (JSON.stringify(prev.conflictFileResolutions ?? null) !== JSON.stringify(next.conflictFileResolutions ?? null)) return false
  }
  return true
}

export function filterAndSortCommitFiles(
  files: GitFileChange[],
  needle: string,
  filterConflicts: boolean,
  conflictCounts: ConflictCounts,
  severityFilter: ConflictSeverityFilter,
  fileResolutions?: Record<string, ConflictSummaryCounts>
): GitFileChange[] {
  const hasSeveritySelection = Array.isArray(severityFilter) ? severityFilter.length > 0 : severityFilter !== 'all'
  const filtered = files.filter((file) => {
    if (needle && !file.path.toLowerCase().includes(needle)) return false
    if (!filterConflicts && !hasSeveritySelection) return true
    if (!(file.path in conflictCounts)) return false
    return matchesSeverityFilter(fileResolutions?.[file.path]?.highestSeverity ?? 'medium', severityFilter)
  })
  if (!filterConflicts && !hasSeveritySelection) {
    return filtered
  }
  return filtered.slice().sort((a, b) => compareConflictSeverity(fileResolutions?.[a.path]?.highestSeverity, fileResolutions?.[b.path]?.highestSeverity))
}

export function flattenTreeRows(activeTree: TreeNode[], openPaths: Set<string>, isSearching: boolean): Array<{ node: TreeNode; depth: number; parentId?: string }> {
  const rows: Array<{ node: TreeNode; depth: number; parentId?: string }> = []
  const visit = (nodes: TreeNode[], depth: number, parentId?: string) => {
    for (const node of nodes) {
      rows.push({ node, depth, parentId })
      if (node.children.length && (isSearching || openPaths.has(node.path))) visit(node.children, depth + 1, node.path)
    }
  }
  visit(activeTree, 0)
  return rows
}

export function flattenPathRows(
  pathGroups: Array<{ dir: string; files: GitFileChange[] }>
): Array<{ id: string; group: { dir: string; files: GitFileChange[] }; header: boolean }> {
  return pathGroups.flatMap((group) => [
    { id: `dir:${group.dir}`, group, header: true },
    ...group.files.map((file) => ({ id: `file:${file.path}`, group: { dir: group.dir, files: [file] }, header: false })),
  ])
}

export function fileName(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash >= 0 ? path.slice(slash + 1) : path
}

const SEVERITY_MARK_ICONS: Record<ConflictSeverity, typeof LuTriangleAlert> = {
  critical: LuOctagonAlert,
  high: LuTriangleAlert,
  medium: LuCircleAlert,
  low: LuInfo,
}

export function ConflictMark({ count, summary }: { count: number | null | undefined; summary?: ConflictSummaryCounts }) {
  const t = useT()
  if (count === undefined && !summary) return null
  const severity = summary?.highestSeverity
  const style = styleForConflictSeverity(severity)
  const Icon = severity ? SEVERITY_MARK_ICONS[severity] : LuTriangleAlert
  const breakdown = formatConflictBreakdown(summary, t)
  const baseLabel = count === null ? t('git.commit.conflictCountUnknown') : t('git.commit.conflictLocations', { count: count ?? 0 })
  const detailText = breakdown.map((item) => item.label).join(' · ')
  const label = detailText ? `${baseLabel} (${detailText})` : baseLabel

  return (
    <Tooltip content={label}>
      <span className={cn('inline-flex h-4 shrink-0 items-center gap-0.5 text-xs leading-none tabular-nums', severity ? style.textClass : 'text-warn')} aria-label={label}>
        <Icon className="size-3 shrink-0" aria-hidden />
        <span className="leading-none">{count ?? '?'}</span>
      </span>
    </Tooltip>
  )
}

export function CaseIssueMark({ file }: { file?: GitFileChange }) {
  const t = useT()
  if (!file?.caseIssue) return null
  const isCollision = file.caseIssue === 'collision'
  const label = isCollision ? t('git.operations.caseCollisionBadge') || 'Collision' : t('git.operations.caseRenameBadge') || 'Case'
  const tip = isCollision ? t('git.operations.caseCollisionNotice', { count: 1 }) || 'Case-collision path in Git index' : file.oldPath ? `${file.oldPath} → ${file.path}` : label

  return (
    <Tooltip content={tip}>
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] leading-none font-medium border',
          isCollision ? 'border-fail/40 bg-fail/12 text-fail' : 'border-warn/40 bg-warn/12 text-warn'
        )}
        aria-label={tip}
      >
        <LuCaseSensitive className="size-3 shrink-0" aria-hidden />
        <span>{label}</span>
      </span>
    </Tooltip>
  )
}

export function CountMarks({ counts, className }: { counts: ChangeCounts; className?: string }) {
  return (
    <span className={cn('ml-1.5 hidden @min-[220px]/tree-panel:inline-flex h-4 shrink-0 items-center gap-2 text-xs leading-none tabular-nums', className)}>
      {counts.edit > 0 ? (
        <span className="inline-flex h-4 items-center gap-0.5 leading-none text-warn">
          <LuPencil className="size-3 shrink-0" aria-hidden />
          <span className="leading-none">{counts.edit}</span>
        </span>
      ) : null}
      {counts.add > 0 ? (
        <span className="inline-flex h-4 items-center gap-0.5 leading-none text-ok">
          <TiPlusOutline className="size-3 shrink-0" aria-hidden />
          <span className="leading-none">{counts.add}</span>
        </span>
      ) : null}
      {counts.del > 0 ? (
        <span className="inline-flex h-4 items-center gap-0.5 leading-none text-fail">
          <TiMinusOutline className="size-3 shrink-0" aria-hidden />
          <span className="leading-none">{counts.del}</span>
        </span>
      ) : null}
      <ConflictMark count={counts.conflict} summary={counts.conflictSummary} />
    </span>
  )
}
