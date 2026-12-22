'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { LuCircleCheck, LuFileDiff, LuGitBranchPlus, LuGitPullRequest, LuInfo, LuLoaderCircle, LuRotateCcw, LuShieldCheck, LuTriangleAlert, LuUndo2 } from 'react-icons/lu'

import { RollbackDefectBanner } from '@/components/git/rollback/RollbackDefectBanner'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Checkbox, Modal } from '@/components/sk'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { CherryPickRebuildExportMode, ExecuteRollbackResult, RollbackImpactReport, RollbackSessionState, RollbackStrategyId } from '@/lib/git/rollback-types'
import { cn } from '@/lib/utils'

interface ModalProps {
  open: boolean
  repo: string
  hash: string
  initialStrategy?: RollbackStrategyId
  onClose: () => void
  onCompleted?: (result: ExecuteRollbackResult) => void
}

const STRATEGY_ORDER: RollbackStrategyId[] = ['safe_revert', 'isolated_revert_mr', 'cherry_pick_rebuild', 'file_3way_revert', 'local_reset']

function strategyIcon(strategy: RollbackStrategyId) {
  switch (strategy) {
    case 'safe_revert':
      return LuUndo2
    case 'isolated_revert_mr':
      return LuGitPullRequest
    case 'cherry_pick_rebuild':
      return LuGitBranchPlus
    case 'file_3way_revert':
      return LuFileDiff
    case 'local_reset':
      return LuRotateCcw
  }
}

/**
 * Multi-strategy safe rollback wizard with read-only impact preflight, step-by-step explanation,
 * explicit code-loss warnings, secondary user confirmation, and conflict pause/resume controls.
 */
export function RollbackStrategyModal({ open, repo, hash, initialStrategy, onClose, onCompleted }: ModalProps) {
  const t = useT()
  const notify = useNotification()
  const mode = typeof getDriverMode === 'function' ? getDriverMode() : 'local'

  const [loadingProbe, setLoadingProbe] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [probeError, setProbeError] = useState('')
  const [report, setReport] = useState<RollbackImpactReport | null>(null)
  const [activeSession, setActiveSession] = useState<RollbackSessionState | null>(null)

  const [selectedStrategy, setSelectedStrategy] = useState<RollbackStrategyId>(initialStrategy || 'safe_revert')
  const [selectedQueue, setSelectedQueue] = useState<string[]>([])
  const [exportMode, setExportMode] = useState<CherryPickRebuildExportMode>('new_branch')
  const [selectedFiles, setSelectedFiles] = useState<string[]>([])
  const [resetMode, setResetMode] = useState<'soft' | 'mixed'>('mixed')
  const [confirmChecked, setConfirmChecked] = useState(false)

  useEffect(() => {
    if (!open || !repo || !hash) return
    setProbeError('')
    setConfirmChecked(false)
    let cancelled = false

    const applyReport = (nextReport: RollbackImpactReport) => {
      setReport(nextReport)
      const preferred = initialStrategy && nextReport.assessments[initialStrategy]?.available ? initialStrategy : nextReport.recommendedStrategy
      setSelectedStrategy(preferred)
      setSelectedQueue(nextReport.cherryPickQueue.filter((item) => item.selectedByDefault).map((item) => item.hash))
      setExportMode(nextReport.isTargetBranchProtectedHint ? 'tree_sync_branch' : 'new_branch')
      setSelectedFiles(nextReport.targetCommit.files)
    }

    if (mode === 'edge') {
      const driver = getGitDriver('edge')
      if (!driver.probeRollback) {
        setReport(null)
        setActiveSession(null)
        setProbeError(t('git.rollback.edgeUnsupported'))
        return
      }
      setActiveSession(null)
      setLoadingProbe(true)
      driver
        .probeRollback(repo, hash)
        .then((nextReport) => {
          if (!cancelled) applyReport(nextReport)
        })
        .catch((err) => {
          if (!cancelled) {
            setReport(null)
            setProbeError(err instanceof Error ? err.message : 'Probe failed')
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingProbe(false)
        })
      return () => {
        cancelled = true
      }
    }

    setLoadingProbe(true)
    Promise.all([
      fetch(`/api/git/rollback?repo=${encodeURIComponent(repo)}&mode=status`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/git/rollback?repo=${encodeURIComponent(repo)}&hash=${encodeURIComponent(hash)}&mode=probe`).then((r) => r.json()),
    ])
      .then(([statusBody, probeBody]) => {
        if (cancelled) return
        if (statusBody?.ok && statusBody.session) {
          setActiveSession(statusBody.session as RollbackSessionState)
        } else {
          setActiveSession(null)
        }
        if (!probeBody?.ok || !probeBody.report) {
          setProbeError(probeBody?.error?.message || 'Failed to inspect rollback impact')
          setReport(null)
          return
        }
        applyReport(probeBody.report as RollbackImpactReport)
      })
      .catch((err) => {
        if (!cancelled) setProbeError(err instanceof Error ? err.message : 'Probe failed')
      })
      .finally(() => {
        if (!cancelled) setLoadingProbe(false)
      })
    return () => {
      cancelled = true
    }
  }, [hash, initialStrategy, mode, open, repo, t])

  const assessment = report ? report.assessments[selectedStrategy] : undefined
  const strategyLabel = useCallback(
    (id: RollbackStrategyId) => {
      switch (id) {
        case 'safe_revert':
          return t('git.rollback.strategySafeRevert')
        case 'isolated_revert_mr':
          return t('git.rollback.strategyIsolatedMr')
        case 'cherry_pick_rebuild':
          return t('git.rollback.strategyCherryPickRebuild')
        case 'file_3way_revert':
          return t('git.rollback.strategyFile3Way')
        case 'local_reset':
          return t('git.rollback.strategyLocalReset')
      }
    },
    [t]
  )

  const strategyHowText = useMemo(() => {
    switch (selectedStrategy) {
      case 'safe_revert':
        return t('git.rollback.howSafeRevert')
      case 'isolated_revert_mr':
        return t('git.rollback.howIsolatedMr')
      case 'cherry_pick_rebuild':
        return exportMode === 'tree_sync_branch' ? t('git.rollback.howCherryPickTreeSync') : t('git.rollback.howCherryPickRebuild')
      case 'file_3way_revert':
        return t('git.rollback.howFile3Way')
      case 'local_reset':
        return resetMode === 'soft' ? t('git.rollback.howResetSoft') : t('git.rollback.howResetMixed')
    }
  }, [exportMode, resetMode, selectedStrategy, t])

  const handleExecute = async (action: 'start' | 'continue' | 'abort' = 'start') => {
    if (!repo || executing) return
    setExecuting(true)
    try {
      if (mode === 'edge') {
        const driver = getGitDriver('edge')
        if (!driver.executeRollback) {
          notify.error(t('git.rollback.edgeUnsupported'))
          return
        }
        const result = await driver.executeRollback({
          action,
          repo,
          hash,
          strategy: selectedStrategy,
          includeCommits: selectedQueue,
          exportMode,
          files: selectedFiles,
          resetMode,
        })
        if (!result.ok) {
          notify.error(result.message || t('git.rollback.execFailed'))
          return
        }
        notify.success(result.message || t('git.rollback.execSuccess'))
        onCompleted?.(result)
        onClose()
        return
      }

      const res = await fetch('/api/git/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          repo,
          hash,
          strategy: selectedStrategy,
          includeCommits: selectedQueue,
          exportMode,
          files: selectedFiles,
          resetMode,
          sessionId: activeSession?.id,
        }),
      })
      const body = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: { message?: string } } & Partial<ExecuteRollbackResult>) | null
      if (!res.ok || !body) {
        notify.error(body?.error?.message || t('git.rollback.execFailed'))
        return
      }
      if (body.paused && body.session) {
        setActiveSession(body.session)
        notify.info(body.message || t('git.rollback.pausedConflictTitle'))
        onCompleted?.(body as ExecuteRollbackResult)
        return
      }
      if (!body.ok) {
        notify.error(body.error?.message || body.message || t('git.rollback.execFailed'))
        return
      }
      setActiveSession(null)
      notify.success(body.message || t('git.rollback.execSuccess'))
      onCompleted?.(body as ExecuteRollbackResult)
      onClose()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('git.rollback.execFailed'))
    } finally {
      setExecuting(false)
    }
  }

  return (
    <Modal open={open} title={t('git.rollback.modalTitle')} description={t('git.rollback.modalDesc')} busy={executing} onClose={onClose} userConfirmOnly>
      <div className="flex max-h-[75vh] flex-col gap-3 overflow-y-auto py-1 text-xs">
        {mode === 'edge' ? <div className="rounded-md border border-accent/30 bg-accent/8 px-3 py-1.5 text-[11px] text-ink-soft">{t('git.rollback.edgeBatch1Notice')}</div> : null}
        {loadingProbe ? (
          <div className="flex items-center gap-2 py-8 text-ink-soft">
            <LuLoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            <span>{t('git.rollback.probingStatus')}</span>
          </div>
        ) : probeError ? (
          <div className="rounded-md border border-fail/35 bg-fail/10 px-3 py-2 text-fail">{probeError}</div>
        ) : activeSession ? (
          <div className="flex flex-col gap-3 rounded-lg border border-warn/40 bg-warn/8 p-3">
            <div className="flex items-center gap-2 font-semibold text-warn">
              <LuTriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <span>{t('git.rollback.pausedConflictTitle')}</span>
            </div>
            <p className="m-0 text-[11px] leading-relaxed text-ink-soft">
              {t('git.rollback.pausedConflictDesc', {
                completed: activeSession.completedHashes.length,
                total: activeSession.queue.length,
                branch: activeSession.workBranch || activeSession.sourceBranch,
              })}
            </p>
            {activeSession.conflictFiles?.length ? (
              <ul className="flex max-h-24 flex-col gap-0.5 overflow-y-auto rounded bg-panel p-2 font-mono text-[10px] text-ink">
                {activeSession.conflictFiles.map((file) => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="sm" variant="plain" className="text-fail" disabled={executing} onClick={() => void handleExecute('abort')}>
                {t('git.rollback.abortBtn')}
              </Button>
              <Button type="button" size="sm" variant="accent" disabled={executing} onClick={() => void handleExecute('continue')}>
                {t('git.rollback.continueBtn')}
              </Button>
            </div>
          </div>
        ) : report && assessment ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-panel-2/60 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 font-mono text-[11px] font-semibold text-accent">{report.targetCommit.shortHash}</span>
                <span className="truncate font-medium text-ink">{report.targetCommit.subject}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {report.targetCommit.isMerge ? (
                  <Badge tone="warn" size="mini" dot={false}>
                    Merge
                  </Badge>
                ) : null}
                {report.pushedToRemote ? (
                  <Badge tone="neutral" size="mini" dot={false}>
                    {t('git.rollback.pushedBadge')}
                  </Badge>
                ) : (
                  <Badge tone="ok" size="mini" dot={false}>
                    {t('git.rollback.localOnlyBadge')}
                  </Badge>
                )}
              </div>
            </div>

            {report.isOnCurrentBranch === false ? (
              <div className="flex items-start gap-2 rounded-md border border-fail/35 bg-fail/10 px-3 py-2 text-[11px] leading-snug text-fail">
                <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t('git.rollback.defectNotOnCurrentBranch', { branch: report.branch })}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {STRATEGY_ORDER.map((id) => {
                const info = report.assessments[id]
                const Icon = strategyIcon(id)
                const active = selectedStrategy === id
                return (
                  <button
                    key={id}
                    type="button"
                    data-rollback-strategy={id}
                    disabled={!info.available}
                    onClick={() => {
                      setSelectedStrategy(id)
                      setConfirmChecked(false)
                    }}
                    className={cn(
                      'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
                      !info.available ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
                      active ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:bg-panel-2/70'
                    )}
                  >
                    <Icon className={cn('mt-0.5 size-3.5 shrink-0', active ? 'text-accent' : id === 'local_reset' ? 'text-fail' : 'text-ink-soft')} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-medium text-ink">{strategyLabel(id)}</span>
                        {info.recommended ? (
                          <Badge tone="accent" size="mini" dot={false}>
                            {t('git.rollback.recommendedBadge')}
                          </Badge>
                        ) : null}
                      </div>
                      {!info.available && info.disabledReasonKey ? (
                        <p className="m-0 mt-0.5 text-[10px] text-ink-soft">{t(info.disabledReasonKey as Parameters<typeof t>[0])}</p>
                      ) : null}
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="rounded-md border border-line bg-panel-2/40 px-3 py-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <LuInfo className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span>{t('git.rollback.howHeading')}</span>
              </div>
              <p className="m-0 mt-1 leading-relaxed text-ink-soft">{strategyHowText}</p>
            </div>

            {selectedStrategy === 'cherry_pick_rebuild' ? (
              <div className="flex flex-col gap-2 rounded-md border border-line px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{t('git.rollback.exportModeHeading')}</span>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" size="xs" variant={exportMode === 'new_branch' ? 'accent' : 'plain'} onClick={() => setExportMode('new_branch')}>
                      {t('git.rollback.exportNewBranch')}
                    </Button>
                    <Button type="button" size="xs" variant={exportMode === 'tree_sync_branch' ? 'accent' : 'plain'} onClick={() => setExportMode('tree_sync_branch')}>
                      {t('git.rollback.exportTreeSyncBranch')}
                    </Button>
                  </div>
                </div>
                <div className="font-medium text-ink-soft">
                  {t('git.rollback.cherryPickQueueHeading', { selected: selectedQueue.length, total: report.cherryPickQueue.length })}
                </div>
                <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                  {report.cherryPickQueue.map((item) => {
                    const checked = selectedQueue.includes(item.hash)
                    return (
                      <label key={item.hash} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 hover:bg-panel-2">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(next) => {
                            setSelectedQueue((prev) => (next ? [...new Set([...prev, item.hash])] : prev.filter((h) => h !== item.hash)))
                          }}
                        />
                        <span className="shrink-0 font-mono text-[10px] text-ink-soft">{item.shortHash}</span>
                        <span className="truncate text-ink">{item.subject}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {selectedStrategy === 'file_3way_revert' ? (
              <div className="flex flex-col gap-1.5 rounded-md border border-line px-3 py-2 text-[11px]">
                <span className="font-semibold text-ink">{t('git.rollback.selectFilesHeading', { count: selectedFiles.length })}</span>
                <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                  {report.targetCommit.files.map((file) => {
                    const checked = selectedFiles.includes(file)
                    return (
                      <label key={file} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 font-mono text-[10px] hover:bg-panel-2">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(next) => {
                            setSelectedFiles((prev) => (next ? [...new Set([...prev, file])] : prev.filter((f) => f !== file)))
                          }}
                        />
                        <span className="truncate text-ink">{file}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {selectedStrategy === 'local_reset' ? (
              <div className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-[11px]">
                <span className="font-semibold text-ink">{t('git.rollback.resetModeHeading')}</span>
                <div className="flex items-center gap-1.5">
                  <Button type="button" size="xs" variant={resetMode === 'soft' ? 'accent' : 'plain'} onClick={() => setResetMode('soft')}>
                    Soft
                  </Button>
                  <Button type="button" size="xs" variant={resetMode === 'mixed' ? 'accent' : 'plain'} onClick={() => setResetMode('mixed')}>
                    Mixed
                  </Button>
                </div>
              </div>
            ) : null}

            <RollbackDefectBanner report={report} strategy={selectedStrategy} assessment={assessment} />

            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-line bg-panel-2/50 px-3 py-2 text-[11px]">
              <Checkbox checked={confirmChecked} onCheckedChange={(next) => setConfirmChecked(Boolean(next))} />
              <span className="leading-snug text-ink">{t('git.rollback.secondaryConfirmCheckbox')}</span>
            </label>

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button type="button" size="sm" variant="plain" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={selectedStrategy === 'local_reset' ? 'fail' : 'accent'}
                disabled={!confirmChecked || executing || !assessment.available || (selectedStrategy === 'file_3way_revert' && selectedFiles.length === 0)}
                onClick={() => void handleExecute('start')}
              >
                {executing ? <LuLoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <LuShieldCheck className="size-3.5" aria-hidden="true" />}
                <span>{t('git.rollback.confirmExecuteBtn')}</span>
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 py-4 text-ink-soft">
            <LuCircleCheck className="size-4" aria-hidden="true" />
            <span>{t('git.rollback.emptyTarget')}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** Workspace-root event listener opening `RollbackStrategyModal` from Graph or Sidebar context menus. */
export function RollbackBridgeModal({ repo, onCompleted }: { repo: string; onCompleted?: () => void }) {
  const [state, setState] = useState<{ open: boolean; hash: string; strategy?: RollbackStrategyId }>({ open: false, hash: '' })

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{ repo?: string; hash?: string; strategy?: RollbackStrategyId }>).detail
      if (detail?.repo && detail.repo !== repo) return
      if (!detail?.hash) return
      setState({ open: true, hash: detail.hash, strategy: detail.strategy })
    }
    window.addEventListener('yggit:open_rollback_modal', onOpen)
    return () => window.removeEventListener('yggit:open_rollback_modal', onOpen)
  }, [repo])

  return (
    <RollbackStrategyModal
      open={state.open}
      repo={repo}
      hash={state.hash}
      initialStrategy={state.strategy}
      onClose={() => setState((prev) => ({ ...prev, open: false }))}
      onCompleted={() => onCompleted?.()}
    />
  )
}
