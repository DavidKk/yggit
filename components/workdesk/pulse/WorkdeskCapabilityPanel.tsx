'use client'

import React, { useMemo, useState } from 'react'
import { LuCheck, LuChevronRight, LuFileCode, LuPencil, LuSlidersHorizontal, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Spinner, TextInput, Tooltip } from '@/components/sk'
import { quoteToAgent } from '@/lib/agent/agent-quote'
import { cn } from '@/lib/utils'
import { type CapabilityRepoSlice, type PerceivedCapabilityRow, projectPerceivedCapabilities } from '@/lib/workdesk/capability-map-store'
import { buildCapabilityTreemapTiles, type CapabilityTreemapTile } from '@/lib/workdesk/capability-treemap'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'
import { formatRepoSourceTooltip } from '@/lib/workdesk/pulse-snapshots'

import { useCapabilityAutoSync } from './useCapabilityAutoSync'
import { WorkdeskCapabilityConsentModal } from './WorkdeskCapabilityConsentModal'
import { WorkdeskCapabilityTreemapChart } from './WorkdeskCapabilityTreemapChart'
import { WorkdeskCompactMarkdown } from './WorkdeskCompactMarkdown'

export interface CapabilityFileInspectTarget {
  repoKey: string
  remoteUrl: string
  commitHash: string
  filePath: string
}

export interface WorkdeskCapabilityPanelProps {
  scope: 'repo' | 'global'
  /** Modules used to render tiles in this landscape (single-repo or all snapshots). */
  modules: readonly PerceivedRepoModule[]
  /** Optional full cross-repo module pool passed to L1 AI summarization & clustering. */
  clusteringPoolModules?: readonly PerceivedRepoModule[]
  onSelectRepo?: (repoKey: string) => void
  onInspectFile?: (target: CapabilityFileInspectTarget) => void
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

function repoSliceStyle(state: CapabilityRepoSlice['syncState']): string {
  if (state === 'in_flight' || state === 'collision') return 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
  if (state === 'both') return 'border-accent/35 bg-accent/10 text-accent'
  return 'border-line bg-panel-2/70 text-ink-muted'
}

/**
 * Single-Screen Proportional Heatmap Treemap Chart for Module & Business Capability Situational Awareness.
 * - Renders an ECharts / TradingView-style seamless heat-shaded matrix with share %, 2-level nested sub-cells, and zero clipped slivers.
 * - Header provides a compact `visualMap` heat-scale legend on the left and clean 2-button `AI Summary` + `Config` controls on the right.
 */
export function WorkdeskCapabilityPanel({ scope, modules, clusteringPoolModules, onSelectRepo, onInspectFile }: WorkdeskCapabilityPanelProps) {
  const t = useT()
  const pool = clusteringPoolModules && clusteringPoolModules.length > 0 ? clusteringPoolModules : modules
  const { store, gateEvaluation, hasPendingManualRefresh, syncing, enableAndSync, disableCapabilityMap, syncNow, renameGroup } = useCapabilityAutoSync(pool)

  const [consentOpen, setConsentOpen] = useState(false)
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null)
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')

  const rows = useMemo(
    () =>
      projectPerceivedCapabilities({
        modules,
        store,
        scope,
      }),
    [modules, scope, store]
  )

  const tiles = useMemo(() => buildCapabilityTreemapTiles(rows, 2.75), [rows])

  const selectedTile = useMemo<CapabilityTreemapTile | null>(() => {
    if (!selectedTileId) return null
    return tiles.find((tile) => tile.id === selectedTileId) || null
  }, [selectedTileId, tiles])

  const selectedRow = useMemo<PerceivedCapabilityRow | null>(() => {
    if (!selectedTileId) return null
    return rows.find((r) => r.id === selectedTileId) || null
  }, [rows, selectedTileId])

  const isL1Active = store.settings.enabled
  const panelTitle = isL1Active
    ? t('gitAgent.workdeskCapPanelTitleL1') || 'Business Capability Landscape'
    : scope === 'global'
      ? t('gitAgent.workdeskCapPanelTitleGlobalL0') || 'Cross-Repo Module Landscape'
      : t('gitAgent.workdeskCapPanelTitleRepoL0') || 'Module Landscape'

  const repoSyncStateLabel = (state: CapabilityRepoSlice['syncState']): string => {
    if (state === 'both') return t('gitAgent.workdeskCapRepoStateBoth') || 'Trunk+Flight'
    if (state === 'in_flight' || state === 'collision') return t('gitAgent.workdeskCapRepoStateFlight') || 'In-flight'
    return t('gitAgent.workdeskCapRepoStateTrunk') || 'Trunk'
  }

  const handleQuoteRowToYggi = (e: React.MouseEvent, row: PerceivedCapabilityRow) => {
    e.stopPropagation()
    const repoSummary = row.repoSlices.map((s) => `${s.repoName} (${s.moduleKeys.join(', ')}: ${repoSyncStateLabel(s.syncState)}, ${s.totalFilesCount}f)`).join('; ')
    const samplePaths = Array.from(new Set(row.modules.flatMap((m) => m.sampleFiles.map((sf) => `${m.repoName}:${sf.path}`))))
      .slice(0, 6)
      .join(', ')
    const descLine = row.domainDesc ? `\nDomain: ${row.domainDesc}` : ''
    const summaryLine = row.changeSummary ? `\nRecent changes: ${row.changeSummary}` : ''

    quoteToAgent({
      title: `${row.title} (${row.totalFilesCount} files)`,
      kind: 'folder',
      repoId: row.modules[0]?.remoteUrl || row.modules[0]?.repoKey,
      repoAlias: row.modules[0]?.repoName,
      folder: row.modules[0]?.moduleKey,
      summary: `Capability/Module: ${row.title}${descLine}${summaryLine}\nRepositories: ${repoSummary}\nKey files: ${samplePaths}`,
      context: `Capability/Module: ${row.title}${descLine}${summaryLine}\nRepositories: ${repoSummary}\nKey files: ${samplePaths}`,
    })
  }

  const commitRename = (groupId: string) => {
    if (editingDraft.trim()) {
      renameGroup(groupId, editingDraft.trim())
    }
    setEditingGroupId(null)
    setEditingDraft('')
  }

  return (
    <>
      <section data-testid={`workdesk-capability-panel-${scope}`} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
        {/* Header Bar: Title + Count + Chart VisualMap Heat-Scale Legend + 2-Button AI Summary & Config */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <h2 className="m-0 inline-flex items-center text-xs leading-none font-bold text-ink">{panelTitle}</h2>
              {rows.length > 0 ? (
                <Tooltip
                  content={formatTemplate(t('gitAgent.workdeskTipHotspotModulesCount') || 'Active modules/capabilities identified: {count}', {
                    count: rows.length,
                  })}
                  placement="top"
                >
                  <span className="inline-flex shrink-0 items-center">
                    <Badge tone="neutral" size="mini" dot={false} className="font-mono font-semibold tabular-nums">
                      {rows.length}
                    </Badge>
                  </span>
                </Tooltip>
              ) : null}
            </div>

            {/* Chart VisualMap Heat-Intensity Ramp Legend */}
            {rows.length > 0 ? (
              <Tooltip
                content={
                  t('gitAgent.workdeskCapHeatLegendTip') ||
                  'Block area & color depth reflect changed-file share %; emerald indicates trunk-landed focus, amber indicates unmerged in-flight focus'
                }
                placement="top"
              >
                <div className="hidden cursor-default items-center gap-3 pl-1 text-[10px] leading-none text-ink-soft md:inline-flex">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-flex overflow-hidden rounded-[2px] border border-accent/30" aria-hidden="true">
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, var(--accent) 12%, var(--panel))' }} />
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, var(--accent) 22%, var(--panel))' }} />
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, var(--accent) 34%, var(--panel))' }} />
                    </span>
                    <span>{t('gitAgent.workdeskCapLegendTrunk') || 'Trunk'}</span>
                  </span>

                  <span className="inline-flex items-center gap-1">
                    <span className="inline-flex overflow-hidden rounded-[2px] border border-amber-500/35" aria-hidden="true">
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, #f59e0b 14%, var(--panel))' }} />
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, #f59e0b 24%, var(--panel))' }} />
                      <span className="h-2 w-2" style={{ backgroundColor: 'color-mix(in oklab, #f59e0b 36%, var(--panel))' }} />
                    </span>
                    <span>{t('gitAgent.workdeskCapLegendFlight') || 'In-flight'}</span>
                  </span>
                </div>
              </Tooltip>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            <Tooltip
              content={
                !isL1Active
                  ? t('gitAgent.workdeskCapToggleTip') || 'Use a connected model to distill readable business capability names & change summaries'
                  : hasPendingManualRefresh
                    ? t('gitAgent.workdeskCapAiSummaryPendingTip') || 'New commits or modules detected — click to refresh AI Summary'
                    : t('gitAgent.workdeskCapAiSummaryActiveTip') || 'AI Business Summary active — click to refresh now'
              }
              placement="top"
            >
              <button
                type="button"
                disabled={syncing}
                data-testid="workdesk-capability-toggle-btn"
                onClick={() => {
                  if (isL1Active) {
                    void syncNow()
                  } else {
                    setConsentOpen(true)
                  }
                }}
                className={cn(
                  'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors hover:bg-panel-2/70 disabled:cursor-default',
                  isL1Active ? 'text-ink' : 'text-ink-muted hover:text-ink'
                )}
              >
                {syncing ? (
                  <Spinner className="size-3.5 shrink-0 text-accent" />
                ) : (
                  <LuSparkles className={cn('size-3.5 shrink-0', isL1Active ? 'text-accent' : 'text-ink-soft')} aria-hidden="true" />
                )}
                <span>{syncing ? t('gitAgent.workdeskCapSyncingLabel') || 'Summarizing…' : t('gitAgent.workdeskCapAiSummaryShort') || 'AI Summary'}</span>
                {hasPendingManualRefresh && !syncing ? <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" /> : null}
              </button>
            </Tooltip>

            <Tooltip content={t('gitAgent.workdeskCapConfigBtnTip') || 'Configure AI Summary model & refresh mode'} placement="top">
              <button
                type="button"
                data-testid="workdesk-capability-config-btn"
                aria-label={t('gitAgent.workdeskCapConfigBtnTip') || 'Configure AI Summary model & refresh mode'}
                onClick={() => setConsentOpen(true)}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2/70 hover:text-ink"
              >
                <LuSlidersHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Heatmap Treemap Chart Body */}
        {tiles.length === 0 ? (
          <div className="px-4 py-6 text-xs text-ink-soft">{t('gitAgent.workdeskCapEmptyHint') || 'No sampled file modifications detected yet.'}</div>
        ) : (
          <>
            <WorkdeskCapabilityTreemapChart
              scope={scope}
              tiles={tiles}
              selectedTileId={selectedTileId}
              onSelectTile={(id) => setSelectedTileId((prev) => (prev === id ? null : id))}
            />

            {/* Click-to-Focus Compact Inspector Tray */}
            {selectedTile?.isTailGroup && selectedTile.tailRows ? (
              <div className="workdesk-tree-expand flex flex-col gap-2 border-t border-line/70 bg-panel-2/30 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    {formatTemplate(t('gitAgent.workdeskCapOtherTileTitle') || 'Other Low-Frequency Modules (+{count})', {
                      count: selectedTile.tailRows.length,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedTileId(null)}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-panel-2 hover:text-ink"
                  >
                    <LuX className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {selectedTile.tailRows.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => setSelectedTileId(tr.id)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-line/75 bg-panel px-2.5 py-1.5 text-left transition-colors hover:border-accent/45"
                    >
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-xs font-semibold text-ink', !tr.isAiGrouped && 'font-mono')}>{tr.title}</span>
                        {tr.changeSummary ? <span className="block truncate text-[10px] text-ink-soft">{tr.changeSummary}</span> : null}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted tabular-nums">
                        {formatTemplate(t('gitAgent.workdeskCapFilesUnit') || '{count}f', { count: tr.totalFilesCount })}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : selectedRow ? (
              <div data-testid="workdesk-capability-focus-tray" className="workdesk-tree-expand flex flex-col gap-2.5 border-t border-line/70 bg-panel-2/30 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {selectedRow.groupId && editingGroupId === selectedRow.groupId ? (
                      <div className="inline-flex items-center gap-1">
                        <TextInput
                          type="text"
                          unstyled
                          autoFocus
                          value={editingDraft}
                          onChange={(e) => setEditingDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(selectedRow.groupId!)
                            if (e.key === 'Escape') setEditingGroupId(null)
                          }}
                          className="h-6 w-40 rounded border border-accent bg-panel px-1.5 text-xs font-semibold text-ink focus:outline-none"
                        />
                        <Button type="button" variant="accent" size="xs" onClick={() => commitRename(selectedRow.groupId!)}>
                          <LuCheck className="size-3" aria-hidden="true" />
                        </Button>
                      </div>
                    ) : (
                      <span className={cn('text-xs font-bold text-ink', !selectedRow.isAiGrouped && 'font-mono')}>{selectedRow.title}</span>
                    )}

                    {selectedRow.isAiGrouped && selectedRow.groupId && editingGroupId !== selectedRow.groupId ? (
                      <Tooltip content={t('gitAgent.workdeskCapRenameTip') || 'Rename business capability'} placement="top">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGroupId(selectedRow.groupId!)
                            setEditingDraft(selectedRow.title)
                          }}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-panel-2 hover:text-ink"
                        >
                          <LuPencil className="size-3" aria-hidden="true" />
                        </button>
                      </Tooltip>
                    ) : null}

                    {selectedRow.repoSlices.map((slice) => (
                      <Tooltip
                        key={slice.repoKey}
                        content={`${formatRepoSourceTooltip(slice.provider, slice.remoteUrl || slice.repoKey)} · ${slice.moduleKeys.join(', ')}`}
                        placement="top"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectRepo?.(slice.repoKey)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px]',
                            repoSliceStyle(slice.syncState),
                            onSelectRepo ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
                          )}
                        >
                          <span className="font-semibold">{slice.repoName}</span>
                          <span className="opacity-75">/{slice.moduleKeys.join(',')}</span>
                          <span className="font-sans">{repoSyncStateLabel(slice.syncState)}</span>
                        </button>
                      </Tooltip>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    <Tooltip content={t('gitAgent.workdeskCapQuoteTip') || 'Quote to Yggi'} placement="top">
                      <button
                        type="button"
                        data-testid={`workdesk-capability-quote-${selectedRow.title}`}
                        onClick={(e) => handleQuoteRowToYggi(e, selectedRow)}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-accent/35 bg-accent/10 px-2 text-[11px] font-medium text-accent transition-colors hover:bg-accent/18"
                      >
                        <LuSparkles className="size-3 shrink-0" aria-hidden="true" />
                        <span>Yggi</span>
                      </button>
                    </Tooltip>
                    <button
                      type="button"
                      onClick={() => setSelectedTileId(null)}
                      aria-label={t('common.close') || 'Close'}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-panel-2 hover:text-ink"
                    >
                      <LuX className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 rounded-lg border border-line/70 bg-panel px-3 py-2 text-xs">
                  {selectedRow.domainDesc || selectedRow.changeSummary ? (
                    <WorkdeskCompactMarkdown
                      value={[
                        selectedRow.domainDesc ? (selectedRow.domainDesc.startsWith('-') ? selectedRow.domainDesc : `- **${selectedRow.domainDesc}**`) : '',
                        selectedRow.changeSummary ? (/^(?:[-*+]|\d+\.)\s+/.test(selectedRow.changeSummary) ? selectedRow.changeSummary : `- ${selectedRow.changeSummary}`) : '',
                      ]
                        .filter(Boolean)
                        .join('\n')}
                      maxChars={220}
                      maxBullets={4}
                      size="sm"
                    />
                  ) : (
                    <p className="m-0 leading-relaxed text-ink-muted">{t('gitAgent.workdeskCapFocusNoSummary') || 'Recent file modifications sampled.'}</p>
                  )}
                  {selectedRow.highlights.length > 0 ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {selectedRow.highlights.map((hl) => (
                        <Badge key={hl} tone="accent" size="mini" dot={false}>
                          {hl}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>

                {(() => {
                  const sampleFiles = selectedRow.modules
                    .flatMap((m) =>
                      m.sampleFiles.map((sf) => ({
                        repoKey: m.repoKey,
                        repoName: m.repoName,
                        remoteUrl: m.remoteUrl,
                        ...sf,
                      }))
                    )
                    .slice(0, 4)
                  if (sampleFiles.length === 0) return null
                  return (
                    <div className="flex flex-col gap-1">
                      <div className="text-[11px] font-semibold text-ink-soft">{t('gitAgent.workdeskCapDrillFilesHeading') || 'Key Changed Files (click to inspect diff)'}</div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {sampleFiles.map((sf) => (
                          <button
                            key={`${sf.repoKey}:${sf.path}`}
                            type="button"
                            disabled={!onInspectFile || !sf.commitHash}
                            onClick={() =>
                              onInspectFile?.({
                                repoKey: sf.repoKey,
                                remoteUrl: sf.remoteUrl,
                                commitHash: sf.commitHash,
                                filePath: sf.path,
                              })
                            }
                            className={cn(
                              'flex items-center justify-between gap-2 rounded-md border border-line/65 bg-panel px-2.5 py-1.5 text-left font-mono text-[11px] transition-colors',
                              onInspectFile && sf.commitHash ? 'cursor-pointer hover:border-accent/45 hover:bg-panel-2/60' : 'cursor-default'
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {scope === 'global' || selectedRow.repoSlices.length > 1 ? (
                                <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono">
                                  {sf.repoName}
                                </Badge>
                              ) : null}
                              <LuFileCode className="size-3 shrink-0 text-accent" aria-hidden="true" />
                              <span dir="rtl" title={sf.path} className="truncate text-left text-ink">
                                <bdi>{sf.path}</bdi>
                              </span>
                            </span>
                            <LuChevronRight className="size-3 shrink-0 text-ink-soft" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </div>
            ) : null}
          </>
        )}
      </section>

      <WorkdeskCapabilityConsentModal
        open={consentOpen}
        gateEvaluation={gateEvaluation}
        currentSettings={store.settings}
        syncing={syncing}
        onClose={() => setConsentOpen(false)}
        onConfirmEnable={enableAndSync}
        onDisable={disableCapabilityMap}
      />
    </>
  )
}
