'use client'

import { type Ref, useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuChevronsDownUp, LuChevronsUpDown } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useMultiRemoteBranchGovernance } from '@/components/git/hooks/useBranchGovernance'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import { MrSidebarCollapsibleSection } from '@/components/git/mr/MrSidebarSection'
import { FloatingMenu, type FloatingMenuItem } from '@/components/git/RefChipsCell'
import { confirmAndCleanArchivedRemotes } from '@/components/git/sidebar/cleanArchivedRemotes'
import { GitSidebarModalsBundle } from '@/components/git/sidebar/GitSidebarModalsBundle'
import { type BatchDeleteBranchesModalState } from '@/components/git/sidebar/SidebarModals'
import { SidebarCleanupTools, SidebarSectionTools } from '@/components/git/sidebar/SidebarSectionTools'
import {
  buildBranchTree,
  collectFolderIds,
  groupRemotes,
  isSectionMap,
  isSectionQueries,
  nameMatch,
  SECTION_DEFAULT,
  SECTION_EMPTY_KEY,
  type SectionId,
  sectionsOf,
  selectionKey,
  visibleBranchRows,
} from '@/components/git/sidebar/sidebarUtils'
import { useBranchContextMenu } from '@/components/git/sidebar/useBranchContextMenu'
import { useSidebarContextMenus } from '@/components/git/sidebar/useSidebarContextMenus'
import { useSidebarLocate } from '@/components/git/sidebar/useSidebarLocate'
import { useSidebarSections } from '@/components/git/sidebar/useSidebarSections'
import { useSidebarShortcuts } from '@/components/git/sidebar/useSidebarShortcuts'
import { useSidebarMultiSelect, useStashMultiSelect, useWorktreeMultiSelect } from '@/components/git/sidebar/useStashMultiSelect'
import type { GitSidebarControls } from '@/components/git/sidebar/webmcp-tools'
import { handleTreeExpandKey } from '@/components/git/treeExpandKey'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, EmptyState, VirtualList } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { copyToClipboard } from '@/lib/clipboard'
import { evaluateCleanableStashes, evaluateCleanableWorktrees, evaluateStaleDivergedBranches, selectCleanableMergedBranches } from '@/lib/git/branch-hygiene'
import { useContextMenuConfig } from '@/lib/git/context-menu-config'
import { useGitDriver } from '@/lib/git/driver'
import { triggerFocusFlash } from '@/lib/git/focus-flash'
import { useHygieneIgnore } from '@/lib/git/hygiene-ignore'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import type { PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { isStashHidden } from '@/lib/git/stash-visibility'
import type { GitLogView, GitRemoteProbe, GitSelection, GitWorktreeEntry } from '@/lib/git/types'
import { isBoolean, isRecordBoolean, repoPrefKey, useGitUiPref, useGitUiReady } from '@/lib/git/ui-prefs'
import { cn } from '@/lib/utils'

type Props = {
  controlsRef?: Ref<GitSidebarControls>
  view: GitLogView
  selection: GitSelection
  width: number
  remoteUpdates?: GitRemoteProbe[]
  remoteProbing?: boolean
  onProbeRemotes?: () => void
  onSelect: (selection: GitSelection) => void
  onOpenRepo: (repo: string) => void
  onSwitchWorktree?: (worktreePath: string) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onCreateBranch?: (branch: string, startPoint?: string) => void
  onDeleteBranch?: (branch: string) => void
  onRenameBranch?: (oldName: string) => void
  onMergeBranch?: (branch: string) => void
  onRebaseBranch?: (branch: string) => void
  onPushBranch?: (branch: string) => void
  onPullBranch?: (branch: string) => void
  onStashAction?: (action: 'apply' | 'pop' | 'drop', index: number) => void
  soloBranch?: GitHistoryBranch | null
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  soloRemote?: string | null
  onSoloRemote?: (remote: string | null) => void
  hiddenRemotes?: string[]
  onToggleHideRemote?: (remote: string) => void
  onAddWorktree?: () => void
  onBranchHoverStart?: (branchName: string) => void
  onBranchHoverEnd?: () => void
  onRefresh?: () => Promise<void> | void
  runWithGraphRollback?: RunWithGraphRollback
  onSelectMr?: (item: PlatformMergeRequestSummary) => void
}

export function GitSidebar({
  controlsRef,
  view,
  selection,
  width,
  remoteUpdates = [],
  onSelect,
  onOpenRepo,
  onSwitchWorktree,
  onCheckoutBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onMergeBranch,
  onRebaseBranch,
  onPushBranch,
  onPullBranch,
  onStashAction,
  soloBranch,
  onSoloBranch,
  soloRemote,
  onSoloRemote,
  hiddenRemotes,
  onToggleHideRemote,
  onAddWorktree,
  onBranchHoverStart,
  onBranchHoverEnd,
  onRefresh,
  runWithGraphRollback,
  onSelectMr,
}: Props) {
  const t = useT()
  const ready = useGitUiReady()
  const { isEdge } = useGitDriver()
  const confirmModal = useOptionalConfirm()
  const [deleteFolderModal, setDeleteFolderModal] = useState<BatchDeleteBranchesModalState | null>(null)
  const [editRemoteState, setEditRemoteState] = useState<{ open: boolean; remote: string; url: string }>({ open: false, remote: '', url: '' })
  const [addRemoteOpen, setAddRemoteOpen] = useState(false)
  const [setUpstreamBranch, setSetUpstreamBranch] = useState<string | null>(null)
  const [missingWorktreeEntry, setMissingWorktreeEntry] = useState<GitWorktreeEntry | null>(null)
  const [pruneWorktreesOpen, setPruneWorktreesOpen] = useState(false)
  const [cleanMergedOpen, setCleanMergedOpen] = useState(false)
  const [cleanStaleStashesOpen, setCleanStaleStashesOpen] = useState(false)
  const ignoredHygiene = useHygieneIgnore(view.repo)
  const prefRepo = view.worktrees[0]?.path || view.repo
  const [openRaw, setOpen] = useGitUiPref(repoPrefKey(prefRepo, 'sections'), SECTION_DEFAULT, isSectionMap)
  const open = sectionsOf(openRaw)
  const [openRemotes, setOpenRemotes] = useGitUiPref(repoPrefKey(prefRepo, 'remotes'), {} as Record<string, boolean>, isRecordBoolean)
  const [openFolders, setOpenFolders] = useGitUiPref(repoPrefKey(prefRepo, 'folders'), {} as Record<string, boolean>, isRecordBoolean)
  const [folderDefault, setFolderDefault] = useGitUiPref(repoPrefKey(prefRepo, 'folderDefault'), true, isBoolean)
  const [remoteDefault, setRemoteDefault] = useGitUiPref(repoPrefKey(prefRepo, 'remoteDefault'), true, isBoolean)
  const [queries, setQueries] = useGitUiPref(repoPrefKey(prefRepo, 'sectionQueries'), {} as Partial<Record<SectionId, string>>, isSectionQueries)
  const [searchMenuOpen, setSearchMenuOpen] = useState<Partial<Record<SectionId, boolean>>>({})
  const [branchFocus, setBranchFocus] = useState<{ branch: GitHistoryBranch; rowId: string } | null>(null)
  const active = selectionKey(selection)

  const clearAllSearches = useCallback(() => {
    setBranchFocus(null)
    setQueries({})
    setSearchMenuOpen({})
  }, [setQueries])

  useEffect(() => {
    setQueries({})
    setSearchMenuOpen({})
  }, [prefRepo, setQueries])

  const rawQuery = (id: SectionId) => (queries[id] || '').trim().toLowerCase()

  const rawLocalNeedle = rawQuery('local')
  const rawRemoteNeedle = rawQuery('remote')
  const localNeedle = useDeferredValue(rawLocalNeedle || rawRemoteNeedle)
  const remoteNeedle = useDeferredValue(rawRemoteNeedle || rawLocalNeedle)
  const stashNeedle = useDeferredValue(rawQuery('stash'))
  const tagNeedle = useDeferredValue(rawQuery('tag'))
  const worktreeNeedle = useDeferredValue(rawQuery('worktree'))
  const submoduleNeedle = useDeferredValue(rawQuery('submodule'))
  const deferredNeedles: Record<SectionId, string> = {
    local: localNeedle,
    remote: remoteNeedle,
    stash: stashNeedle,
    tag: tagNeedle,
    worktree: worktreeNeedle,
    submodule: submoduleNeedle,
  }

  const localTree = useMemo(
    () =>
      buildBranchTree(
        view.branches
          .filter((branch) => (branchFocus?.branch.kind === 'local' && branchFocus.branch.name === branch.name) || nameMatch(branch.name, localNeedle))
          .map((branch) => ({
            name: branch.name,
            path: branch.name,
            current: branch.current,
            tip: branch.tip,
            ahead: branch.ahead,
            behind: branch.behind,
            upstream: branch.upstream,
          }))
      ),
    [branchFocus, localNeedle, view.branches]
  )

  const remoteGroups = useMemo(() => groupRemotes(view.remotes), [view.remotes])
  const remoteTrees = useMemo(
    () =>
      remoteGroups
        .map((group) => {
          const branches = group.branches.filter(
            (remote) =>
              (branchFocus?.branch.kind === 'remote' && branchFocus.branch.name === remote.name) ||
              nameMatch(remote.name, remoteNeedle) ||
              nameMatch(remote.branch || '', remoteNeedle) ||
              nameMatch(remote.remote, remoteNeedle)
          )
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
              }))
            ),
          }
        })
        .filter((group) => !remoteNeedle || group.count > 0),
    [branchFocus, remoteGroups, remoteNeedle]
  )

  const [hiddenStashes, setHiddenStashes] = useGitUiPref(repoPrefKey(view.repo, 'hiddenStashes'), [] as string[], Array.isArray)
  const [hiddenTags, _setHiddenTags] = useGitUiPref(repoPrefKey(view.repo, 'hiddenTags'), [] as string[], Array.isArray)
  const [hiddenBranches, setHiddenBranches] = useGitUiPref(repoPrefKey(view.repo, 'hiddenBranches'), [] as string[], Array.isArray)
  const [pinnedBranches, setPinnedBranches] = useGitUiPref(repoPrefKey(view.repo, 'pinnedBranches'), [] as string[], Array.isArray)

  const filteredStashes = useMemo(
    () => view.stashes.filter((stash) => !isStashHidden(hiddenStashes, stash) && (nameMatch(stash.name, stashNeedle) || nameMatch(stash.subject, stashNeedle))),
    [stashNeedle, view.stashes, hiddenStashes]
  )
  const { selectedStashes, selectedStashSet, handleStashClick, clearStashSelection } = useStashMultiSelect({
    prefRepo,
    selection,
    filteredStashes,
    onSelect,
  })
  const filteredTags = useMemo(() => view.tags.filter((tag) => !hiddenTags.includes(tag.name)).filter((tag) => nameMatch(tag.name, tagNeedle)), [tagNeedle, view.tags, hiddenTags])
  const filteredWorktrees = useMemo(
    () => view.worktrees.filter((entry) => nameMatch(entry.branch || '', worktreeNeedle) || nameMatch(entry.path, worktreeNeedle)),
    [view.worktrees, worktreeNeedle]
  )
  const { selectedWorktrees, selectedWorktreeSet, handleWorktreeClick, clearWorktreeSelection } = useWorktreeMultiSelect({
    prefRepo,
    selection,
    filteredWorktrees,
    onSelect,
  })
  const prunableWorktrees = useMemo(() => view.worktrees.filter((entry) => entry.prunable && !entry.bare), [view.worktrees])
  const cleanableWorktrees = useMemo(
    () =>
      evaluateCleanableWorktrees({
        worktrees: view.worktrees,
        branches: view.branches,
        primaryBranch: view.primaryBranch,
        ignored: ignoredHygiene,
      }),
    [view.worktrees, view.branches, view.primaryBranch, ignoredHygiene]
  )
  const cleanableMergedBranches = useMemo(
    () => selectCleanableMergedBranches({ branches: view.branches, worktrees: view.worktrees, ignored: ignoredHygiene }),
    [view.branches, view.worktrees, ignoredHygiene]
  )
  const staleDivergedBranches = useMemo(
    () =>
      evaluateStaleDivergedBranches({
        branches: view.branches,
        worktrees: view.worktrees,
        primaryBranch: view.primaryBranch,
        excludeCurrent: true,
        ignored: ignoredHygiene,
      }),
    [view.branches, view.worktrees, view.primaryBranch, ignoredHygiene]
  )
  const staleBranchNames = useMemo(() => new Set(staleDivergedBranches.map((item) => item.branch.name)), [staleDivergedBranches])
  const cleanableStashes = useMemo(
    () =>
      evaluateCleanableStashes({
        stashes: view.stashes,
        branches: view.branches,
        primaryBranch: view.primaryBranch,
        ignored: ignoredHygiene,
      }),
    [view.stashes, view.branches, view.primaryBranch, ignoredHygiene]
  )
  const filteredSubmodules = useMemo(
    () => view.submodules.filter((sub) => nameMatch(sub.path, submoduleNeedle) || nameMatch(sub.describe || '', submoduleNeedle)),
    [submoduleNeedle, view.submodules]
  )

  const localMatchCount = useMemo(() => view.branches.filter((branch) => nameMatch(branch.name, localNeedle)).length, [localNeedle, view.branches])
  const remoteMatchCount = useMemo(
    () => view.remotes.filter((remote) => nameMatch(remote.name, remoteNeedle) || nameMatch(remote.branch || '', remoteNeedle)).length,
    [remoteNeedle, view.remotes]
  )

  const localFolderIds = useMemo(() => collectFolderIds(localTree, 'local'), [localTree])
  const remoteFolderIds = useMemo(() => remoteTrees.flatMap((group) => collectFolderIds(group.tree, `remote:${group.source}`)), [remoteTrees])

  const isBranchSearching = Boolean(localNeedle || remoteNeedle || rawLocalNeedle || rawRemoteNeedle)
  const folderOpen = useCallback(
    (id: string) => {
      if (isBranchSearching) return true
      return openFolders[id] ?? folderDefault
    },
    [folderDefault, isBranchSearching, openFolders]
  )
  const visibleLocalBranchItems = useMemo(
    () =>
      visibleBranchRows(localTree, 'local', folderOpen, 0, 'section:local')
        .map((row) => row.node.item)
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    [folderOpen, localTree]
  )
  const visibleRemoteBranchItems = useMemo(
    () =>
      remoteTrees.flatMap((group) =>
        visibleBranchRows(group.tree, `remote:${group.source}`, folderOpen, 1, `remote-source:${group.source}`)
          .map((row) => row.node.item)
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
      ),
    [folderOpen, remoteTrees]
  )
  const {
    selectedItems: selectedLocalBranches,
    selectedNameSet: selectedLocalBranchSet,
    handleItemClick: handleLocalBranchClick,
    clearSelection: clearLocalBranchSelection,
  } = useSidebarMultiSelect({
    kind: 'local',
    prefRepo,
    selection,
    items: visibleLocalBranchItems,
    onSelect,
  })
  const {
    selectedItems: selectedRemoteBranches,
    selectedNameSet: selectedRemoteBranchSet,
    handleItemClick: handleRemoteBranchClick,
    clearSelection: clearRemoteBranchSelection,
  } = useSidebarMultiSelect({
    kind: 'remote',
    prefRepo,
    selection,
    items: visibleRemoteBranchItems,
    onSelect,
  })
  const handleBranchMultiClick = useCallback(
    (event: React.MouseEvent | undefined, item: (typeof visibleLocalBranchItems)[number], kind: 'local' | 'remote') => {
      if (kind === 'local') handleLocalBranchClick(event, item)
      else handleRemoteBranchClick(event, item)
    },
    [handleLocalBranchClick, handleRemoteBranchClick]
  )
  const setFolderOpen = (id: string, next: boolean) => setOpenFolders((prev) => ({ ...prev, [id]: next }))
  const toggleFolder = (id: string) => setFolderOpen(id, !(openFolders[id] ?? folderDefault))

  const localAllOpen = localFolderIds.length > 0 && localFolderIds.every((id) => openFolders[id] ?? folderDefault)
  const remoteSourcesOpen = remoteTrees.length > 0 && remoteTrees.every((group) => openRemotes[group.source] ?? remoteDefault)
  const remoteFoldersOpen = remoteFolderIds.length === 0 || remoteFolderIds.every((id) => openFolders[id] ?? folderDefault)
  const remoteAllOpen = remoteSourcesOpen && remoteFoldersOpen && (remoteTrees.length > 0 || remoteFolderIds.length > 0)

  const setFolders = (ids: string[], next: boolean) => {
    setOpenFolders((prev) => {
      const copy = { ...prev }
      for (const id of ids) copy[id] = next
      return copy
    })
  }

  const toggleLocalAll = () => {
    const next = !localAllOpen
    setFolderDefault(next)
    setFolders(localFolderIds, next)
  }

  const toggleRemoteAll = () => {
    const next = !remoteAllOpen
    setRemoteDefault(next)
    setFolderDefault(next)
    setOpenRemotes((prev) => {
      const copy = { ...prev }
      for (const group of remoteTrees) copy[group.source] = next
      return copy
    })
    setFolders(remoteFolderIds, next)
  }

  const updateByName = useMemo(() => new Map(remoteUpdates.map((item) => [item.name, item])), [remoteUpdates])
  const updatesByRemote = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of remoteUpdates) map.set(item.remote, (map.get(item.remote) || 0) + 1)
    return map
  }, [remoteUpdates])

  const notify = useNotification()
  const distinctPlatformRemotes = useMemo(
    () => resolveDistinctPlatformRemotes({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources }),
    [view.remoteSources, view.remoteUrl]
  )
  const { governanceByRemoteName } = useMultiRemoteBranchGovernance({ repo: view.repo, sources: distinctPlatformRemotes })

  const cleanableRemotes = useMemo(() => {
    const names = Array.from(new Set(remoteTrees.map((g) => g.source)))
    return names.flatMap((source) => {
      const gov = governanceByRemoteName.get(source)
      if (!gov || (!gov.archived && !gov.remoteMissing && !gov.repositoryDisabled)) return []
      const group = remoteTrees.find((g) => g.source === source)
      return [{ remote: source, branchCount: group?.count ?? 0 }]
    })
  }, [governanceByRemoteName, remoteTrees])

  const handleCleanArchivedRemotes = useCallback(
    () =>
      confirmAndCleanArchivedRemotes({
        repo: view.repo,
        cleanableRemotes,
        confirmModal,
        runWithGraphRollback,
        onRefresh,
        notify,
        t,
      }),
    [cleanableRemotes, confirmModal, notify, onRefresh, runWithGraphRollback, t, view.repo]
  )
  const [contextMenu, setContextMenu] = useState<{
    anchor: { x: number; y: number }
    ariaLabel: string
    items: FloatingMenuItem[]
  } | null>(null)

  const copyValue = async (value: string) => {
    const ok = await copyToClipboard(value)
    if (ok) notify.success(t('common.copied') || 'Copied')
    else notify.error(t('common.copyFailed') || 'Copy failed')
  }

  const [contextConfig] = useContextMenuConfig()
  const asideRef = useRef<HTMLElement>(null)
  const spotlight = useOptionalSpotlight()

  const { locateFocus } = useSidebarLocate({
    asideRef,
    ready,
    view,
    spotlight,
    setOpen,
    setOpenFolders,
    setOpenRemotes,
    setQueries,
    onSelect,
  })

  const focusBranch = useCallback(
    (branch: GitHistoryBranch) => {
      const remote = branch.kind === 'remote' ? view.remotes.find((entry) => entry.name === branch.name) : undefined
      if (branch.kind === 'remote' ? !remote : !view.branches.some((entry) => entry.name === branch.name)) return
      const path = remote?.branch || branch.name
      const prefix = remote ? `remote:${remote.remote}` : 'local'
      setOpen((prev) => ({ ...prev, [branch.kind]: true }))
      if (remote) setOpenRemotes((prev) => ({ ...prev, [remote.remote]: true }))
      const parts = path.split('/')
      setOpenFolders((prev) => {
        const next = { ...prev }
        for (let depth = 1; depth < parts.length; depth += 1) {
          next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
        }
        return next
      })
      setBranchFocus({ branch, rowId: `${prefix}:${path}` })
    },
    [setOpen, setOpenFolders, setOpenRemotes, view.branches, view.remotes]
  )
  const focusCurrentBranch = useCallback(() => focusBranch({ kind: 'local', name: view.branch || view.head }), [focusBranch, view.branch, view.head])

  useEffect(() => {
    if (!branchFocus || !ready) return
    const aside = asideRef.current
    let cleanupFlash: (() => void) | undefined
    const frame = window.requestAnimationFrame(() => {
      const row = [...(aside?.querySelectorAll<HTMLElement>('[data-navigation-id]') ?? [])].find((el) => el.dataset.navigationId === branchFocus.rowId)
      const el = row?.querySelector<HTMLElement>('[data-git-sidebar-branch]')
      cleanupFlash = triggerFocusFlash(el, aside)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      cleanupFlash?.()
    }
  }, [branchFocus, ready])

  const filterSection = useCallback(
    (section: SectionId, query: string, expand = Boolean(query.trim())) => {
      if (section === 'local' || section === 'remote') setBranchFocus(null)
      setQueries((prev) => ({ ...prev, [section]: query }))
      if (expand) setOpen((prev) => ({ ...prev, [section]: true }))
    },
    [setOpen, setQueries]
  )
  useImperativeHandle(controlsRef, () => ({ focusBranch, focusCurrentBranch, filterSection: (section, query) => filterSection(section, query, true) }), [
    filterSection,
    focusBranch,
    focusCurrentBranch,
  ])

  const handleBranchContextMenu = useBranchContextMenu({
    view,
    isEdge,
    soloBranch,
    contextConfig,
    notify,
    onCheckoutBranch,
    onCreateBranch,
    onDeleteBranch,
    onRenameBranch,
    onMergeBranch,
    onRebaseBranch,
    onPushBranch,
    onPullBranch,
    onSoloBranch,
    onRefresh,
    runWithGraphRollback,
    setSetUpstreamBranch,
    setPinnedBranches,
    pinnedBranches,
    setHiddenBranches,
    hiddenBranches,
    selectedLocalBranches,
    selectedRemoteBranches,
    onClearLocalBranchSelection: clearLocalBranchSelection,
    onClearRemoteBranchSelection: clearRemoteBranchSelection,
    setDeleteFolderModal,
    onOpenCleanMergedBranches: () => setCleanMergedOpen(true),
    cleanMergedBranchCount: cleanableMergedBranches.length,
    onOpenReviewStaleBranches: () => setCleanMergedOpen(true),
    staleBranchCount: staleDivergedBranches.length,
    staleBranchNames,
    onSwitchWorktree,
    onOpenRepo,
    onSelect,
    setContextMenu,
  })
  const { handleTagContextMenu, handleStashContextMenu, handleWorktreeContextMenu, handleFolderContextMenu, handleRemoteGroupContextMenu } = useSidebarContextMenus({
    view,
    isEdge,
    onRefresh,
    onOpenRepo,
    onSwitchWorktree,
    onManagePrunableWorktree: setMissingWorktreeEntry,
    onOpenPruneWorktrees: () => setPruneWorktreesOpen(true),
    prunableWorktreeCount: cleanableWorktrees.length,
    onOpenCleanStaleStashes: () => setCleanStaleStashesOpen(true),
    cleanableStashCount: cleanableStashes.length,
    onSelect,
    onCheckoutBranch,
    onSoloRemote,
    onToggleHideRemote,
    onStashAction,
    selectedStashes,
    onClearStashSelection: clearStashSelection,
    selectedWorktrees,
    onClearWorktreeSelection: clearWorktreeSelection,
    soloRemote,
    hiddenRemotes,
    openRemotes,
    setOpenRemotes,
    remoteDefault,
    toggleFolder,
    folderOpen,
    setFolders,
    setContextMenu,
    setHiddenStashes,
    copyValue,
    setDeleteFolderModal,
    setEditRemoteState,
    notify,
    runWithGraphRollback,
  })

  const sections = useSidebarSections({
    view,
    isEdge,
    localMatchCount,
    localAllOpen,
    localFolderIds,
    toggleLocalAll,
    localTree,
    folderOpen,
    toggleFolder,
    setFolderOpen,
    onSelect,
    focusRowId: branchFocus?.rowId,
    selectedLocalBranches: selectedLocalBranchSet,
    selectedRemoteBranches: selectedRemoteBranchSet,
    onBranchClick: handleBranchMultiClick,
    handleBranchContextMenu,
    handleFolderContextMenu,
    onCheckoutBranch,
    setSetUpstreamBranch,
    soloBranch,
    onBranchHoverStart,
    onBranchHoverEnd,
    remoteMatchCount,
    remoteUpdates,
    remoteAllOpen,
    remoteTrees,
    remoteFolderIds,
    toggleRemoteAll,
    remoteNeedle,
    openRemotes,
    remoteDefault,
    updatesByRemote,
    governanceByRemoteName,
    setOpenRemotes,
    handleRemoteGroupContextMenu,
    soloRemote,
    hiddenRemotes,
    updateByName,
    filteredStashes,
    selectedStashes: selectedStashSet,
    onStashClick: handleStashClick,
    active,
    handleStashContextMenu,
    filteredTags,
    handleTagContextMenu,
    filteredWorktrees,
    selectedWorktrees: selectedWorktreeSet,
    onWorktreeClick: handleWorktreeClick,
    handleWorktreeContextMenu,
    filteredSubmodules,
    onOpenRepo,
    onSwitchWorktree,
    onManagePrunableWorktree: setMissingWorktreeEntry,
    sidebarSpotlightMap: spotlight?.sidebarTargetsMap,
    onClearSidebarSpotlight: spotlight?.clearSidebarSpotlight,
  })
  const expandedOf = (id: SectionId) => {
    if (!ready) return false
    if (deferredNeedles[id]) return true
    return Boolean(open[id])
  }

  const { handleSidebarKeyDown } = useSidebarShortcuts({
    asideRef,
    onCreateBranch: onCreateBranch ? () => onCreateBranch('') : undefined,
    onLocateCurrentBranch: focusCurrentBranch,
    onAddRemote: () => setAddRemoteOpen(true),
    onAddWorktree,
    onClearSearches: clearAllSearches,
    setOpenSections: setOpen,
  })

  return (
    <aside
      ref={asideRef}
      data-git-sidebar
      data-git-tree-root
      className="relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden select-text"
      style={{ width: `var(--git-sidebar-w, ${width}px)` }}
      onKeyDown={handleSidebarKeyDown}
      onPointerLeave={() => onBranchHoverEnd?.()}
    >
      <nav aria-label={t('git.sidebar.navAria')} className="flex min-h-0 flex-1 flex-col pt-1 pb-2" aria-busy={!ready || undefined}>
        {sections.map((section) => {
          const expanded = expandedOf(section.id)
          const Icon = section.icon
          const sectionId = `section:${section.id}`
          const needle = deferredNeedles[section.id]
          const empty = section.total === 0
          const branchFocusIndex = branchFocus?.branch.kind === section.id ? section.rows.findIndex((row) => row.id === branchFocus.rowId) : -1
          const locateFocusIndex =
            locateFocus?.section === section.id ? section.rows.findIndex((row) => row.id === locateFocus.rowId || locateFocus.altRowIds.includes(row.id)) : -1
          const focusIndex = locateFocusIndex >= 0 ? locateFocusIndex : branchFocusIndex
          const sectionRevealRequest = locateFocusIndex >= 0 ? (locateFocus ?? undefined) : (branchFocus ?? undefined)
          const noMatch = !empty && Boolean(needle) && section.matchCount === 0 && focusIndex < 0
          const badgeCount = ready && needle ? section.matchCount : section.total
          const toolsPinned = Boolean((queries[section.id] || '').trim() || needle) || Boolean(searchMenuOpen[section.id])
          return (
            <section
              key={section.id}
              data-git-find={`sidebar-${section.id}`}
              className={cn('group/sec flex flex-col', expanded ? 'min-h-8 flex-1 border-b border-transparent hover:border-line' : 'shrink-0')}
            >
              <div className="flex h-8 w-full shrink-0 items-center">
                <Button
                  variant="plain"
                  data-git-tree-id={sectionId}
                  className="h-8 min-w-0 flex-1 justify-start whitespace-nowrap border-0 px-3 font-normal text-ink-soft hover:enabled:bg-transparent"
                  aria-expanded={expanded}
                  onClick={() => setOpen((prev) => ({ ...prev, [section.id]: !prev[section.id] }))}
                  onKeyDown={(event) => handleTreeExpandKey(event, expanded, (next) => setOpen((prev) => ({ ...prev, [section.id]: next })))}
                >
                  {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden />}
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span data-git-sidebar-label className="shrink-0 whitespace-nowrap">
                    {section.title}
                  </span>
                  <Badge tone="neutral" size="mini" dot={false} className="shrink-0">
                    <AnimatedCounter value={badgeCount} max={999} />
                  </Badge>
                  {section.notice && section.notice > 0 ? (
                    <Badge tone="accent" size="mini" dot={false} className="shrink-0" title={t('git.sidebar.remotePending')}>
                      <AnimatedCounter value={section.notice} max={99} />
                    </Badge>
                  ) : null}
                  {section.headerStatus}
                </Button>
                <div
                  data-git-section-tools={section.id}
                  className={cn(
                    'flex shrink-0 items-center transition-opacity',
                    toolsPinned
                      ? 'opacity-100'
                      : 'pointer-events-none opacity-0 group-hover/sec:pointer-events-auto group-hover/sec:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
                  )}
                >
                  <SidebarCleanupTools
                    sectionId={section.id}
                    isEdge={isEdge}
                    cleanLocalCount={cleanableMergedBranches.length + staleDivergedBranches.length}
                    cleanRemoteCount={cleanableRemotes.length}
                    cleanStashCount={cleanableStashes.length}
                    cleanWorktreeCount={cleanableWorktrees.length}
                    onOpenCleanLocal={() => setCleanMergedOpen(true)}
                    onOpenCleanRemotes={() => void handleCleanArchivedRemotes()}
                    onOpenCleanStashes={() => setCleanStaleStashesOpen(true)}
                    onOpenCleanWorktrees={() => setPruneWorktreesOpen(true)}
                  />
                  {section.expand && !section.expand.disabled ? (
                    <Button
                      variant="plain"
                      size="icon"
                      className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
                      aria-label={section.expand.allOpen ? t('git.sidebar.collapseAll') : t('git.sidebar.expandAll')}
                      aria-pressed={section.expand.allOpen}
                      tooltip={section.expand.allOpen ? t('git.sidebar.collapseAll') : t('git.sidebar.expandAll')}
                      onClick={section.expand.onToggle}
                    >
                      {section.expand.allOpen ? <LuChevronsDownUp className="size-3.5" aria-hidden /> : <LuChevronsUpDown className="size-3.5" aria-hidden />}
                    </Button>
                  ) : null}
                  <SidebarSectionTools
                    sectionId={section.id}
                    onLocateCurrentBranch={focusCurrentBranch}
                    onCreateBranch={onCreateBranch}
                    onAddRemote={() => setAddRemoteOpen(true)}
                    onAddWorktree={onAddWorktree}
                  />
                  <GitSearchDropdown
                    label={section.searchPlaceholder}
                    placeholder={section.searchPlaceholder}
                    value={queries[section.id] || ''}
                    onOpenChange={(next) => {
                      setSearchMenuOpen((prev) => ({ ...prev, [section.id]: next }))
                      if (next) setOpen((prev) => ({ ...prev, [section.id]: true }))
                    }}
                    onChange={(next) => filterSection(section.id, next)}
                  />
                </div>
              </div>
              {expanded ? (
                empty || noMatch ? (
                  <EmptyState
                    density="panel"
                    className="min-h-32 px-3 py-6"
                    title={empty ? t(SECTION_EMPTY_KEY[section.id]) : t('git.sidebar.noMatches')}
                    message={empty ? undefined : t('git.sidebar.noMatchesHint')}
                  />
                ) : (
                  <VirtualList
                    key={section.id}
                    className="pl-3 pr-2"
                    count={section.rows.length}
                    rowHeight={32}
                    revealIndex={focusIndex}
                    revealRequest={sectionRevealRequest}
                    getRowId={(index) => section.rows[index].id}
                    renderRow={(index) => section.rows[index].render()}
                    aria-label={section.title}
                  />
                )
              ) : null}
            </section>
          )
        })}
        <MrSidebarCollapsibleSection
          repo={view.repo}
          remoteUrl={view.remoteUrl}
          remoteSources={view.remoteSources}
          currentBranch={view.branch}
          onSelectMr={onSelectMr || (() => {})}
        />
      </nav>
      {contextMenu ? (
        <FloatingMenu anchor={contextMenu.anchor} ariaLabel={contextMenu.ariaLabel} color="var(--accent)" onClose={() => setContextMenu(null)} items={contextMenu.items} />
      ) : null}
      <GitSidebarModalsBundle
        view={view}
        onRefresh={onRefresh}
        runWithGraphRollback={runWithGraphRollback}
        notify={notify}
        ignoredHygiene={ignoredHygiene}
        deleteFolderModal={deleteFolderModal}
        setDeleteFolderModal={setDeleteFolderModal}
        editRemoteState={editRemoteState}
        setEditRemoteState={setEditRemoteState}
        addRemoteOpen={addRemoteOpen}
        setAddRemoteOpen={setAddRemoteOpen}
        setUpstreamBranch={setUpstreamBranch}
        setSetUpstreamBranch={setSetUpstreamBranch}
        missingWorktreeEntry={missingWorktreeEntry}
        setMissingWorktreeEntry={setMissingWorktreeEntry}
        pruneWorktreesOpen={pruneWorktreesOpen}
        setPruneWorktreesOpen={setPruneWorktreesOpen}
        prunableWorktrees={prunableWorktrees}
        cleanableWorktrees={cleanableWorktrees}
        cleanMergedOpen={cleanMergedOpen}
        setCleanMergedOpen={setCleanMergedOpen}
        cleanableMergedBranches={cleanableMergedBranches}
        abandonedBranches={staleDivergedBranches}
        cleanStaleStashesOpen={cleanStaleStashesOpen}
        setCleanStaleStashesOpen={setCleanStaleStashesOpen}
        cleanableStashes={cleanableStashes}
      />
    </aside>
  )
}
