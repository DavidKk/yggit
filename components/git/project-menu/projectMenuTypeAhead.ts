import { scoreSearchFields } from '@/lib/git/search-rank'
import type { TemporaryRepo } from '@/lib/git/temporary-store'
import type { GitProjectView } from '@/lib/git/types'

export type TypeAheadMatch = {
  key: string
  nextBuffer: string
  expandGroup?: string
}

type TypeAheadCandidate = {
  key: string
  names: string[]
  expandGroup?: string
}

function rankPrefixCandidates(items: TypeAheadCandidate[], prefix: string): TypeAheadCandidate[] {
  return items
    .map((item, index) => ({
      item,
      index,
      score: matchesPrefix(item.names, prefix) ? (scoreSearchFields(prefix, item.names) ?? Number.MAX_SAFE_INTEGER) : null,
    }))
    .filter((entry): entry is { item: TypeAheadCandidate; index: number; score: number } => entry.score !== null)
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((entry) => entry.item)
}

function matchesPrefix(names: string[], prefix: string): boolean {
  return names.some((name) => name.trim().toLowerCase().startsWith(prefix))
}

function projectCandidateNames(project: GitProjectView): string[] {
  return project.label ? [project.label, project.name] : [project.name]
}

function cycleFromKey(matches: TypeAheadCandidate[], highlightedKey: string | null): TypeAheadCandidate {
  if (matches.length === 1 || !highlightedKey) return matches[0]
  const currentIndex = matches.findIndex((item) => item.key === highlightedKey)
  if (currentIndex < 0) return matches[0]
  return matches[(currentIndex + 1) % matches.length]
}

/**
 * Matches Finder / VS Code style type-ahead queries across visible projects first,
 * falling back to collapsed folders (auto-expanding the target group) and folder headers.
 */
export function findTypeAheadMatch({
  buffer,
  highlightedKey,
  listed,
  listedTemporary,
  temporaryExpanded,
  visibleFolders,
  openGroups,
  query,
  resolveGroupLabel,
}: {
  buffer: string
  highlightedKey: string | null
  listed: GitProjectView[]
  listedTemporary: TemporaryRepo[]
  temporaryExpanded: boolean
  visibleFolders: string[]
  openGroups: Record<string, boolean>
  query: string
  resolveGroupLabel?: (group: string) => string
}): TypeAheadMatch | null {
  const needle = buffer.toLowerCase()
  if (!needle.trim()) return null

  const isFiltering = Boolean(query.trim())
  const visibleItems: TypeAheadCandidate[] = []
  const collapsedItems: TypeAheadCandidate[] = []
  const folderItems: TypeAheadCandidate[] = []

  if (temporaryExpanded) {
    for (const temp of listedTemporary) {
      visibleItems.push({ key: `temp:${temp.id}`, names: [temp.name] })
    }
  }

  for (const group of visibleFolders) {
    const groupProjects = listed.filter((project) => project.group === group)
    const expanded = isFiltering || openGroups[group] !== false
    if (!isFiltering) {
      const displayLabel = resolveGroupLabel ? resolveGroupLabel(group) : group
      folderItems.push({
        key: `folder:${group}`,
        names: displayLabel === group ? [group] : [displayLabel, group],
      })
    }
    for (const project of groupProjects) {
      const candidate: TypeAheadCandidate = {
        key: `project:${project.id}`,
        names: projectCandidateNames(project),
        expandGroup: expanded ? undefined : group,
      }
      if (expanded) visibleItems.push(candidate)
      else collapsedItems.push(candidate)
    }
  }

  const visibleMatches = rankPrefixCandidates(visibleItems, needle)
  if (visibleMatches.length > 0) {
    return { key: visibleMatches[0].key, nextBuffer: needle }
  }

  const collapsedMatches = rankPrefixCandidates(collapsedItems, needle)
  if (collapsedMatches.length > 0) {
    return {
      key: collapsedMatches[0].key,
      nextBuffer: needle,
      expandGroup: collapsedMatches[0].expandGroup,
    }
  }

  const isRepeatedSameChar = needle.length >= 2 && new Set(needle.split('')).size === 1
  if (isRepeatedSameChar) {
    const singleChar = needle[0]
    const visibleSingle = visibleItems.filter((item) => matchesPrefix(item.names, singleChar))
    if (visibleSingle.length > 0) {
      return { key: cycleFromKey(visibleSingle, highlightedKey).key, nextBuffer: singleChar }
    }
    const collapsedSingle = collapsedItems.filter((item) => matchesPrefix(item.names, singleChar))
    if (collapsedSingle.length > 0) {
      const picked = cycleFromKey(collapsedSingle, highlightedKey)
      return { key: picked.key, nextBuffer: singleChar, expandGroup: picked.expandGroup }
    }
  }

  const folderMatches = rankPrefixCandidates(folderItems, needle)
  if (folderMatches.length > 0) {
    return { key: folderMatches[0].key, nextBuffer: needle }
  }

  if (isRepeatedSameChar) {
    const singleChar = needle[0]
    const folderSingle = folderItems.filter((item) => matchesPrefix(item.names, singleChar))
    if (folderSingle.length > 0) {
      return { key: cycleFromKey(folderSingle, highlightedKey).key, nextBuffer: singleChar }
    }
  }

  return null
}
