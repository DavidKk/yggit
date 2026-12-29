'use client'

import { useRef, useState } from 'react'
import { LuArchive, LuArchiveRestore, LuArrowDownToLine, LuArrowUpFromLine, LuChevronDown, LuGitBranchPlus, LuRedo2, LuRefreshCw, LuUndo2 } from 'react-icons/lu'

import { CreateBranchModal } from '@/components/git/GitBranchModal'
import { useBranchShortcutLabels } from '@/components/git/gitShortcuts'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Spinner, Tooltip } from '@/components/sk'
import { getGitDriver } from '@/lib/git/driver'
import { notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import { cn } from '@/lib/utils'

export type PullOperation = 'pull-ff' | 'fetch-all' | 'pull-ff-only' | 'pull-rebase'

interface GitToolbarProps {
  repo: string
  currentBranch?: string
  hasStashes?: boolean
  disabled?: boolean
  onRefresh: () => Promise<void> | void
  onCreateBranch?: (name: string, startPoint?: string, checkout?: boolean) => Promise<void> | void
}

export function GitToolbar({ repo, currentBranch, hasStashes: _hasStashes = false, disabled = false, onRefresh, onCreateBranch }: GitToolbarProps) {
  const t = useT()
  const notify = useNotification()
  const branchShortcuts = useBranchShortcutLabels()
  const reportToolbarError = (error: unknown, fallbackMessage: string, onRetry?: () => Promise<void>) => {
    notifyGitWriteError({ err: error, fallbackMessage, repoId: repo, notify, t, onRetry: onRetry || (() => Promise.resolve(onRefresh())) })
  }
  const [pulling, setPulling] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [stashing, setStashing] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [redoing, setRedoing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [branchModalOpen, setBranchModalOpen] = useState(false)
  const [pullMenuOpen, setPullMenuOpen] = useState(false)
  const pullMenuAnchorRef = useRef<HTMLDivElement>(null)

  const [defaultPullOp, setDefaultPullOp] = useState<PullOperation>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('yggit.toolbar.pull-op')
      if (saved === 'pull-ff' || saved === 'fetch-all' || saved === 'pull-ff-only' || saved === 'pull-rebase') {
        return saved
      }
    }
    return 'pull-ff'
  })

  const pullOptions: Array<{ key: PullOperation; label: string; desc: string }> = [
    { key: 'fetch-all', label: t('git.operations.pullFetchAll') || 'Fetch All', desc: t('git.operations.pullFetchAllDesc') || '抓取所有远程分支及元数据' },
    {
      key: 'pull-ff',
      label: t('git.operations.pullFastForwardIfPossible') || 'Pull (fast-forward if possible)',
      desc: t('git.operations.pullDefaultModeDesc') || 'Pull with fast-forward if possible (default)',
    },
    {
      key: 'pull-ff-only',
      label: t('git.operations.pullFastForwardOnly') || 'Pull (fast-forward only)',
      desc: t('git.operations.pullFastForwardDesc') || 'Pull only if fast-forward is possible',
    },
    { key: 'pull-rebase', label: t('git.operations.pullRebase') || 'Pull (rebase)', desc: t('git.operations.pullRebaseDesc') || 'Pull and rebase local commits' },
  ]

  const handleExecutePull = async (op: PullOperation = defaultPullOp) => {
    if (pulling || disabled || !repo) return
    setPulling(true)
    try {
      const driver = getGitDriver()
      if (op === 'fetch-all') {
        const res = await driver.fetch(repo, { all: true, prune: true })
        notify.success(t('git.operations.fetchSuccess') || res.message || 'Fetch complete')
      } else if (op === 'pull-ff-only') {
        const res = await driver.pull(repo, { ffOnly: true })
        notify.success(t('git.operations.pullSuccess') || res.message || 'Pull successful')
      } else if (op === 'pull-rebase') {
        const res = await driver.pull(repo, { rebase: true })
        notify.success(t('git.operations.pullSuccess') || res.message || 'Pull successful')
      } else {
        const res = await driver.pull(repo)
        notify.success(t('git.operations.pullSuccess') || res.message || 'Pull successful')
      }
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.errors.pullFailed') || 'Pull failed', () => handleExecutePull(op))
    } finally {
      setPulling(false)
    }
  }

  const handlePush = async () => {
    if (pushing || disabled || !repo) return
    setPushing(true)
    try {
      const driver = getGitDriver()
      const res = await driver.push(repo, { setUpstream: true })
      notify.success(t('git.operations.pushSuccess') || res.message || 'Push successful')
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.errors.pushFailed') || 'Push failed', handlePush)
    } finally {
      setPushing(false)
    }
  }

  const handleCreateBranch = async (name: string, startPoint?: string, checkout = true) => {
    if (onCreateBranch) {
      if (!checkout) {
        setBranchModalOpen(false)
      }
      await onCreateBranch(name, startPoint, checkout)
      return
    }
    try {
      const driver = getGitDriver()
      await driver.createBranch(repo, name, startPoint, checkout)
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.errors.createBranchFailed') || 'Failed to create branch', () => handleCreateBranch(name, startPoint, checkout))
    }
  }

  const handleStashSave = async () => {
    if (stashing || disabled || !repo) return
    setStashing(true)
    try {
      const driver = getGitDriver()
      const res = await driver.stash(repo, { action: 'save' })
      notify.success(t('git.operations.stashSuccess') || res.message || 'Stash saved')
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.errors.operationFailed') || 'Stash failed', handleStashSave)
    } finally {
      setStashing(false)
    }
  }

  const handleStashPop = async () => {
    if (stashing || disabled || !repo) return
    setStashing(true)
    try {
      const driver = getGitDriver()
      const res = await driver.stash(repo, { action: 'pop' })
      notify.success(t('git.operations.popTooltipAction') || res.message || 'Popped stash')
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.errors.operationFailed') || 'Failed to pop stash', handleStashPop)
    } finally {
      setStashing(false)
    }
  }

  const handleUndo = async () => {
    if (undoing || disabled || !repo) return
    setUndoing(true)
    try {
      const driver = getGitDriver()
      const res = await driver.undo(repo)
      notify.success(t('git.operations.undoSuccess') || res.message || 'Undid last commit')
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.operations.undoError') || 'Undo failed', handleUndo)
    } finally {
      setUndoing(false)
    }
  }

  const handleRedo = async () => {
    if (redoing || disabled || !repo) return
    setRedoing(true)
    try {
      const driver = getGitDriver()
      const res = await driver.redo(repo)
      notify.success(t('git.operations.redoSuccess') || res.message || 'Redid commit')
      await onRefresh()
    } catch (error) {
      reportToolbarError(error, t('git.operations.redoError') || 'Redo failed', handleRedo)
    } finally {
      setRedoing(false)
    }
  }

  const handleManualRefresh = async () => {
    if (refreshing || disabled || !repo) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  const anyBusy = pulling || pushing || stashing || undoing || redoing || refreshing || disabled

  return (
    <div className="flex max-w-full items-center gap-0.5 text-xs @min-[1240px]/header:gap-1">
      {/* Undo & Redo (Available in both local and edge modes) */}
      <Tooltip content={t('git.operations.undo') || 'Undo'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.undo') || 'Undo'}
          disabled={anyBusy}
          loading={undoing}
          onClick={() => void handleUndo()}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink disabled:opacity-40"
        >
          <LuUndo2 className="size-3.5" />
          <span className="hidden @min-[1240px]/header:inline">{t('git.operations.undo') || 'Undo'}</span>
        </Button>
      </Tooltip>

      <Tooltip content={t('git.operations.redo') || 'Redo'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.redo') || 'Redo'}
          disabled={anyBusy}
          loading={redoing}
          onClick={() => void handleRedo()}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink disabled:opacity-40"
        >
          <LuRedo2 className="size-3.5" />
          <span className="hidden @min-[1240px]/header:inline">{t('git.operations.redo') || 'Redo'}</span>
        </Button>
      </Tooltip>

      <span className="mx-0.5 h-3.5 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_14%,transparent)]" aria-hidden />

      {/* Pull Split Button */}
      <div ref={pullMenuAnchorRef} className="relative inline-flex shrink-0 items-center rounded bg-transparent">
        <Tooltip
          content={
            pulling
              ? t('git.toolbar.pulling') || 'Pulling…'
              : `${pullOptions.find((o) => o.key === defaultPullOp)?.label || t('git.toolbar.pull') || 'Pull'}${
                  currentBranch && defaultPullOp !== 'fetch-all' ? ` · ${currentBranch}` : ''
                }`
          }
        >
          <button
            type="button"
            disabled={anyBusy}
            aria-label={t('git.operations.pull') || 'Pull'}
            onClick={() => void handleExecutePull()}
            className="flex h-7 items-center gap-1 rounded-l px-1.5 text-xs font-normal text-ink-soft transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink disabled:opacity-50 @min-[1240px]/header:px-2"
          >
            {pulling ? <Spinner className="size-3.5 text-accent" /> : <LuArrowDownToLine className="size-3.5" />}
            <span className="hidden @min-[960px]/header:inline">{t('git.operations.pull') || 'Pull'}</span>
          </button>
        </Tooltip>
        <button
          type="button"
          disabled={anyBusy}
          aria-label={t('git.operations.pullSelectMode') || '选择默认拉取模式'}
          onClick={() => setPullMenuOpen((v) => !v)}
          className={cn(
            'flex h-7 items-center px-1 rounded-r text-ink-soft transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink disabled:opacity-50',
            pullMenuOpen && 'bg-[color-mix(in_oklab,var(--ink)_10%,transparent)] text-ink'
          )}
        >
          <LuChevronDown className="size-3" />
        </button>

        {pullMenuOpen && (
          <div
            className="absolute left-0 top-full z-popover mt-1 w-80 rounded-lg border border-line bg-panel p-2 shadow-xl animate-in fade-in-50 zoom-in-95"
            tabIndex={-1}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setPullMenuOpen(false)
              }
            }}
          >
            <div className="border-b border-line pb-2 mb-2 px-1">
              <p className="text-[11px] font-semibold text-ink leading-tight">{t('git.operations.pullHeaderDesc') || '选择点击 Pull 按钮时执行的默认同步方式'}</p>
              <p className="text-[10px] text-ink-soft mt-0.5">{t('git.operations.pullDefaultModeDesc') || '选择点击 Pull 按钮时执行的默认同步方式'}</p>
            </div>
            <div className="flex flex-col gap-1">
              {pullOptions.map((opt) => {
                const selected = defaultPullOp === opt.key
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setDefaultPullOp(opt.key)
                      if (typeof window !== 'undefined') {
                        localStorage.setItem('yggit.toolbar.pull-op', opt.key)
                      }
                      setPullMenuOpen(false)
                    }}
                    className={cn(
                      'flex items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors',
                      selected
                        ? 'bg-[color-mix(in_oklab,var(--accent)_15%,transparent)] text-ink font-medium'
                        : 'hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] text-ink-soft hover:text-ink'
                    )}
                  >
                    <span className="pt-0.5">
                      <span
                        className={cn('flex size-3.5 items-center justify-center rounded-full border', selected ? 'border-accent bg-accent text-white' : 'border-line bg-canvas')}
                      >
                        {selected && <span className="size-1.5 rounded-full bg-white" />}
                      </span>
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs">{opt.label}</span>
                      <span className="text-[10px] text-ink-soft/80">{opt.desc}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Push Button */}
      <Tooltip content={pushing ? t('git.toolbar.pushing') || 'Pushing…' : t('git.operations.push') || 'Push'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.push') || 'Push'}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink @min-[1240px]/header:px-2"
          disabled={anyBusy}
          onClick={() => void handlePush()}
        >
          {pushing ? <Spinner className="size-3.5 text-accent" /> : <LuArrowUpFromLine className="size-3.5" />}
          <span className="hidden @min-[960px]/header:inline">{t('git.operations.push') || 'Push'}</span>
        </Button>
      </Tooltip>

      {/* Branch Button */}
      <Tooltip content={`${t('git.operations.createBranchTitle') || 'Create Branch'} (${branchShortcuts.createBranch})`}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.branch') || 'Branch'}
          aria-keyshortcuts={branchShortcuts.createBranch}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink @min-[1240px]/header:px-2"
          disabled={anyBusy}
          onClick={() => setBranchModalOpen(true)}
        >
          <LuGitBranchPlus className="size-3.5 text-accent" />
          <span className="hidden @min-[960px]/header:inline">{t('git.operations.branch') || 'Branch'}</span>
        </Button>
      </Tooltip>

      {/* Stash Button */}
      <Tooltip content={stashing ? t('git.operations.stashing') || 'Stashing…' : t('git.toolbar.stash') || 'Stash'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.stash') || 'Stash'}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink @min-[1240px]/header:px-2"
          disabled={anyBusy}
          onClick={() => void handleStashSave()}
        >
          {stashing ? <Spinner className="size-3.5 text-accent" /> : <LuArchive className="size-3.5 text-ink-soft" />}
          <span className="hidden @min-[960px]/header:inline">{t('git.operations.stash') || 'Stash'}</span>
        </Button>
      </Tooltip>

      {/* Pop Stash Button */}
      <Tooltip content={stashing ? t('git.operations.stashing') || 'Stashing…' : t('git.toolbar.popStash') || 'Pop latest stash'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.pop') || 'Pop'}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink disabled:opacity-40 @min-[1240px]/header:px-2"
          disabled={anyBusy}
          onClick={() => void handleStashPop()}
        >
          <LuArchiveRestore className="size-3.5 text-ink-soft" />
          <span className="hidden @min-[960px]/header:inline">{t('git.operations.pop') || 'Pop'}</span>
        </Button>
      </Tooltip>

      {/* Refresh Button */}
      <Tooltip content={refreshing ? t('git.operations.refreshing') || 'Refreshing…' : t('git.operations.refresh') || 'Refresh'}>
        <Button
          variant="plain"
          size="xs"
          aria-label={t('git.operations.refresh') || 'Refresh'}
          className="h-7 shrink-0 gap-1 px-1.5 text-xs font-normal text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:enabled:text-ink @min-[1240px]/header:px-2"
          disabled={anyBusy}
          onClick={() => void handleManualRefresh()}
        >
          <LuRefreshCw className={cn('size-3.5 text-ink-soft', refreshing && 'animate-spin text-accent')} />
          <span className="hidden @min-[960px]/header:inline">{t('git.operations.refresh') || 'Refresh'}</span>
        </Button>
      </Tooltip>

      <CreateBranchModal open={branchModalOpen} repo={repo} currentBranch={currentBranch} onClose={() => setBranchModalOpen(false)} onSubmit={handleCreateBranch} />
    </div>
  )
}
