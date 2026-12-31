'use client'

import React, { useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { cn } from '@/lib/utils'
import type { CapabilityTreemapSubTile, CapabilityTreemapTile } from '@/lib/workdesk/capability-treemap'

import { normalizeInlineMarkdownLists, WorkdeskCompactMarkdown } from './WorkdeskCompactMarkdown'

export interface WorkdeskCapabilityTreemapChartProps {
  scope: 'repo' | 'global'
  tiles: readonly CapabilityTreemapTile[]
  selectedTileId: string | null
  onSelectTile: (tileId: string) => void
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

function formatSharePct(pct: number): string {
  if (pct >= 10) return `${Math.round(pct)}%`
  return `${pct.toFixed(1).replace(/\.0$/, '')}%`
}

function computeGroupHeaderStyle(params: { heatScore: number; inFlightRatio: number; isTailGroup: boolean }): React.CSSProperties {
  const { heatScore, inFlightRatio, isTailGroup } = params
  if (isTailGroup) {
    return {
      backgroundColor: 'color-mix(in oklab, var(--ink-soft) 16%, var(--panel-2))',
    }
  }
  const clamped = Math.max(0, Math.min(1, heatScore))
  const inFlightDominant = inFlightRatio >= 0.35
  const alpha = Math.round(21 + clamped * 20)
  if (inFlightDominant) {
    return {
      backgroundColor: `color-mix(in oklab, #f59e0b ${alpha}%, var(--panel))`,
    }
  }
  return {
    backgroundColor: `color-mix(in oklab, var(--accent) ${alpha}%, var(--panel))`,
  }
}

function computeGroupBodyStyle(params: { heatScore: number; parentInFlightDominant: boolean; isTailGroup: boolean; isSubCell?: boolean }): React.CSSProperties {
  const { heatScore, parentInFlightDominant, isTailGroup, isSubCell = false } = params
  if (isTailGroup) {
    return {
      backgroundColor: 'color-mix(in oklab, var(--ink-soft) 8%, var(--panel-2))',
      backgroundImage:
        'repeating-linear-gradient(-45deg, transparent, transparent 5px, color-mix(in oklab, var(--ink-soft) 5%, transparent) 5px, color-mix(in oklab, var(--ink-soft) 5%, transparent) 10px)',
    }
  }

  const clamped = Math.max(0, Math.min(1, heatScore))
  const baseMin = isSubCell ? 6 : 9
  const span = isSubCell ? 15 : 18
  const alpha = Math.round(baseMin + clamped * span)

  if (parentInFlightDominant) {
    return {
      backgroundColor: `color-mix(in oklab, #f59e0b ${alpha}%, var(--panel))`,
    }
  }

  return {
    backgroundColor: `color-mix(in oklab, var(--accent) ${alpha}%, var(--panel))`,
  }
}

export function WorkdeskCapabilityTreemapChart({ scope, tiles, selectedTileId, onSelectTile }: WorkdeskCapabilityTreemapChartProps) {
  const t = useT()
  const [hoveredTileId, setHoveredTileId] = useState<string | null>(null)

  const buildTileTooltip = (tile: CapabilityTreemapTile): React.ReactNode => {
    if (tile.isTailGroup && tile.tailRows) {
      const names = tile.tailRows
        .slice(0, 6)
        .map((r) => `${r.title} (${r.totalFilesCount})`)
        .join(' · ')
      return (
        <div className="flex max-w-[248px] flex-col gap-1 text-left whitespace-normal">
          <div className="flex items-center justify-between gap-2 leading-tight">
            <span className="truncate text-[11px] font-bold text-ink">
              {formatTemplate(t('gitAgent.workdeskCapOtherTileTitle') || 'Other Modules (+{count})', {
                count: tile.tailRows.length,
              })}
            </span>
            <span className="shrink-0 font-mono text-[10px] font-semibold text-ink-muted tabular-nums">
              {formatSharePct(tile.sharePct)} · {formatTemplate(t('gitAgent.workdeskCapFilesUnit') || '{count}f', { count: tile.totalFilesCount })}
            </span>
          </div>
          <div className="text-[11px] leading-snug text-ink-soft">{names}</div>
        </div>
      )
    }

    const row = tile.primaryRow!
    const cleanDesc = row.domainDesc?.trim().replace(/^[-*+]\s+/, '') || ''
    const expandedChanges = row.changeSummary?.trim() ? normalizeInlineMarkdownLists(row.changeSummary.trim()) : ''
    const changeLines = expandedChanges
      ? expandedChanges
          .split('\n')
          .map((line) => {
            const tr = line.trim()
            if (!tr) return ''
            const isNested = /^\s{2,}(?:[-*+]|\d+\.)\s+/.test(line)
            if (isNested) return `  ${tr}`
            return /^(?:[-*+]|\d+\.)\s+/.test(tr) ? tr : `- ${tr}`
          })
          .filter(Boolean)
      : []

    return (
      <div className="flex max-w-[252px] flex-col gap-0.5 text-left whitespace-normal">
        <div className="flex items-center justify-between gap-2 leading-tight">
          <span className="truncate text-[11px] font-bold text-ink">{row.title}</span>
          <span className="shrink-0 font-mono text-[10px] font-semibold text-accent tabular-nums">
            {formatSharePct(tile.sharePct)} · {formatTemplate(t('gitAgent.workdeskCapFilesUnit') || '{count}f', { count: row.totalFilesCount })}
          </span>
        </div>
        {tile.subTiles.length >= 2 ? (
          <div className="font-mono text-[10px] leading-snug text-ink-soft">{tile.subTiles.map((sub) => `${sub.label} (${sub.filesCount})`).join(' · ')}</div>
        ) : null}
        {cleanDesc ? <div className="text-[11px] leading-[1.35] text-ink/90">{cleanDesc}</div> : null}
        {changeLines.length > 0 ? <WorkdeskCompactMarkdown value={changeLines.join('\n')} maxChars={90} maxBullets={3} size="xs" /> : null}
      </div>
    )
  }

  const renderRatioStrip = (trunkCount: number, flightCount: number, totalCount: number) => {
    if (trunkCount <= 0 || flightCount <= 0) return null
    const denom = Math.max(1, trunkCount + flightCount, totalCount)
    const trunkPct = Math.max(10, Math.min(90, Math.round((trunkCount / denom) * 100)))
    const flightPct = 100 - trunkPct

    return (
      <div className="flex h-[2.5px] w-full shrink-0 overflow-hidden" aria-hidden="true">
        <div className="h-full bg-accent/85" style={{ width: `${trunkPct}%` }} />
        <div className="h-full bg-amber-500/90" style={{ width: `${flightPct}%` }} />
      </div>
    )
  }

  const renderGroupHeaderStrip = (params: {
    title: string
    isMonoTitle?: boolean
    shareText: string
    filesText: string
    showFilesInline: boolean
    heatScore: number
    inFlightRatio: number
    isTailGroup: boolean
  }) => {
    const { title, isMonoTitle = false, shareText, filesText, showFilesInline, heatScore, inFlightRatio, isTailGroup } = params
    return (
      <div
        style={computeGroupHeaderStyle({ heatScore, inFlightRatio, isTailGroup })}
        className="flex h-6 shrink-0 items-center justify-between gap-1.5 border-b border-black/[0.07] px-2.5 dark:border-white/[0.09]"
      >
        <span className={cn('min-w-0 truncate text-[11px] leading-snug font-bold text-ink', isMonoTitle && 'font-mono')}>{title}</span>
        <span className="shrink-0 font-mono text-[10px] leading-none font-bold text-ink/80 tabular-nums">
          {shareText}
          {showFilesInline ? <span className="font-medium text-ink-muted"> · {filesText}</span> : null}
        </span>
      </div>
    )
  }

  const renderSubCell = (sub: CapabilityTreemapSubTile, parentInFlightDominant: boolean) => {
    const showSummary = sub.wPct >= 42 && sub.hPct >= 42 && Boolean(sub.summary)
    const showCountInline = sub.wPct >= 34
    const touchesRight = sub.xPct + sub.wPct >= 99.85
    const touchesBottom = sub.yPct + sub.hPct >= 99.85
    const rightPct = touchesRight ? 0 : Math.max(0, 100 - (sub.xPct + sub.wPct))
    const bottomPct = touchesBottom ? 0 : Math.max(0, 100 - (sub.yPct + sub.hPct))

    return (
      <div
        key={sub.id}
        style={{
          left: `${sub.xPct}%`,
          top: `${sub.yPct}%`,
          right: `${rightPct}%`,
          bottom: `${bottomPct}%`,
          ...computeGroupBodyStyle({
            heatScore: sub.heatScore,
            parentInFlightDominant,
            isTailGroup: false,
            isSubCell: true,
          }),
        }}
        className={cn(
          'absolute flex flex-col justify-between overflow-hidden px-2 py-1',
          !touchesRight && 'border-r border-black/[0.07] dark:border-white/[0.09]',
          !touchesBottom && 'border-b border-black/[0.07] dark:border-white/[0.09]'
        )}
      >
        <div className="min-w-0">
          {showCountInline ? (
            <div className="flex items-center justify-between gap-1">
              <span className="min-w-0 truncate font-mono text-[10px] font-semibold text-ink">{sub.label}</span>
              <span className="shrink-0 font-mono text-[9px] text-ink-muted tabular-nums">{sub.filesCount}</span>
            </div>
          ) : (
            <>
              <div className="truncate font-mono text-[10px] leading-tight font-semibold text-ink">{sub.label}</div>
              {sub.hPct >= 34 ? <div className="font-mono text-[9px] leading-tight text-ink-muted tabular-nums">{sub.filesCount}</div> : null}
            </>
          )}
          {showSummary && sub.summary ? <div className="mt-0.5 line-clamp-1 text-[10px] leading-tight text-ink-muted">{sub.summary}</div> : null}
        </div>
      </div>
    )
  }

  const renderCellBody = (tile: CapabilityTreemapTile, forceMedium = false) => {
    const shareText = formatSharePct(tile.sharePct)
    const filesText = formatTemplate(t('gitAgent.workdeskCapFilesUnit') || '{count}f', { count: tile.totalFilesCount })
    const parentInFlightDominant = tile.inFlightRatio >= 0.35
    const showFilesInHeader = tile.wPct >= 23 || forceMedium

    if (tile.isTailGroup && tile.tailRows) {
      const tailCount = tile.tailRows.length
      const previewNames = tile.tailRows
        .slice(0, 5)
        .map((r) => r.title)
        .join(' · ')
      return (
        <div className="flex h-full min-h-0 flex-col">
          {renderGroupHeaderStrip({
            title: formatTemplate(t('gitAgent.workdeskCapOtherTileTitle') || 'Other (+{count})', { count: tailCount }),
            shareText,
            filesText,
            showFilesInline: showFilesInHeader,
            heatScore: 0,
            inFlightRatio: 0,
            isTailGroup: true,
          })}
          <div className="flex min-h-0 flex-1 flex-col justify-between gap-1 px-2.5 py-1.5">
            <div className="min-w-0">
              {!showFilesInHeader ? <div className="mb-0.5 font-mono text-[10px] font-medium text-ink-muted tabular-nums">{filesText}</div> : null}
              {(tile.hPct >= 24 || forceMedium) && <p className="m-0 line-clamp-2 text-[10.5px] leading-snug text-ink-muted">{previewNames}</p>}
            </div>
          </div>
          {renderRatioStrip(tile.trunkFilesCount, tile.inFlightFilesCount, tile.totalFilesCount)}
        </div>
      )
    }

    const row = tile.primaryRow!
    const hasNestedSubMatrix = !forceMedium && tile.subTiles.length >= 2

    if (hasNestedSubMatrix) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          {renderGroupHeaderStrip({
            title: row.title,
            isMonoTitle: !row.isAiGrouped,
            shareText,
            filesText,
            showFilesInline: showFilesInHeader,
            heatScore: tile.heatScore,
            inFlightRatio: tile.inFlightRatio,
            isTailGroup: false,
          })}
          <div className="relative min-h-0 flex-1">{tile.subTiles.map((sub) => renderSubCell(sub, parentInFlightDominant))}</div>
          {renderRatioStrip(tile.trunkFilesCount, tile.inFlightFilesCount, tile.totalFilesCount)}
        </div>
      )
    }

    const tier = forceMedium && tile.densityTier === 'sm' ? 'md' : tile.densityTier
    const summaryText = row.changeSummary || row.domainDesc || ''
    const repoCount = row.repoSlices.length

    return (
      <div className="flex h-full min-h-0 flex-col">
        {renderGroupHeaderStrip({
          title: row.title,
          isMonoTitle: !row.isAiGrouped,
          shareText,
          filesText,
          showFilesInline: showFilesInHeader,
          heatScore: tile.heatScore,
          inFlightRatio: tile.inFlightRatio,
          isTailGroup: false,
        })}

        <div className="flex min-h-0 flex-1 flex-col justify-between gap-1 px-2.5 py-1.5">
          <div className="min-w-0">
            {!showFilesInHeader ? <div className="mb-0.5 font-mono text-[10px] font-medium text-ink-muted tabular-nums">{filesText}</div> : null}
            {tier !== 'sm' && summaryText ? (
              <WorkdeskCompactMarkdown
                value={summaryText}
                maxChars={tier === 'lg' ? 96 : 52}
                maxBullets={tier === 'lg' ? 3 : 1}
                size="xs"
                className={cn('text-ink/85', tier === 'lg' ? 'line-clamp-3' : 'line-clamp-2')}
              />
            ) : null}
          </div>

          {tier !== 'sm' && (scope === 'global' || repoCount > 1) ? (
            <div className="truncate font-mono text-[10px] leading-none text-ink-muted">
              {repoCount === 1
                ? row.repoSlices[0]!.repoName
                : repoCount === 2
                  ? `${row.repoSlices[0]!.repoName} · ${row.repoSlices[1]!.repoName}`
                  : `${row.repoSlices[0]!.repoName} +${repoCount - 1}`}
            </div>
          ) : null}
        </div>

        {renderRatioStrip(tile.trunkFilesCount, tile.inFlightFilesCount, tile.totalFilesCount)}
      </div>
    )
  }

  return (
    <>
      {/* Desktop Hierarchical Heatmap Treemap: 3px bg-panel Group channels (0px outer edge) + 0px-gap 1px soft sub-module lines */}
      <div data-testid={`workdesk-capability-treemap-${scope}`} onMouseLeave={() => setHoveredTileId(null)} className="relative hidden h-[336px] w-full bg-panel sm:block">
        {tiles.map((tile) => {
          const isSelected = selectedTileId === tile.id || Boolean(tile.isTailGroup && tile.tailRows?.some((r) => r.id === selectedTileId))
          const isHovered = hoveredTileId === tile.id
          const isDimmed = hoveredTileId !== null && hoveredTileId !== tile.id && !isSelected
          const testKey = tile.isTailGroup ? '__other__' : tile.primaryRow?.title || tile.id
          const touchesLeft = tile.xPct <= 0.1
          const touchesTop = tile.yPct <= 0.1
          const touchesRight = tile.xPct + tile.wPct >= 99.85
          const touchesBottom = tile.yPct + tile.hPct >= 99.85
          const rightPct = touchesRight ? 0 : Math.max(0, 100 - (tile.xPct + tile.wPct))
          const bottomPct = touchesBottom ? 0 : Math.max(0, 100 - (tile.yPct + tile.hPct))
          const bodyStyle = computeGroupBodyStyle({
            heatScore: tile.heatScore,
            parentInFlightDominant: tile.inFlightRatio >= 0.35,
            isTailGroup: tile.isTailGroup,
          })

          return (
            <div
              key={tile.id}
              style={{
                left: `${tile.xPct}%`,
                top: `${tile.yPct}%`,
                right: `${rightPct}%`,
                bottom: `${bottomPct}%`,
                paddingLeft: touchesLeft ? 0 : '1.5px',
                paddingRight: touchesRight ? 0 : '1.5px',
                paddingTop: touchesTop ? 0 : '1.5px',
                paddingBottom: touchesBottom ? 0 : '1.5px',
              }}
              onMouseEnter={() => setHoveredTileId(tile.id)}
              className={cn('absolute transition-opacity duration-150', isSelected || isHovered ? 'z-10' : 'z-0', isDimmed && 'opacity-[0.82]')}
            >
              <Tooltip content={buildTileTooltip(tile)} placement="top">
                <button
                  type="button"
                  data-testid={`workdesk-capability-tile-${testKey}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectTile(tile.id)}
                  style={bodyStyle}
                  className={cn(
                    'group block h-full w-full cursor-pointer overflow-hidden border-0 p-0 text-left ring-1 ring-black/[0.06] transition-all duration-150 ring-inset dark:ring-white/[0.08]',
                    isSelected ? 'ring-2 ring-accent ring-inset' : 'hover:brightness-[0.98] dark:hover:brightness-110'
                  )}
                >
                  {renderCellBody(tile)}
                </button>
              </Tooltip>
            </div>
          )
        })}
      </div>

      {/* Mobile 2-Column Hierarchical Heatmap Matrix (3px Group channels, 0px outer edge) */}
      <div className="grid grid-cols-2 gap-[3px] bg-panel sm:hidden">
        {tiles.map((tile, idx) => {
          const isSelected = selectedTileId === tile.id
          const bodyStyle = computeGroupBodyStyle({
            heatScore: tile.heatScore,
            parentInFlightDominant: tile.inFlightRatio >= 0.35,
            isTailGroup: tile.isTailGroup,
          })
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => onSelectTile(tile.id)}
              style={bodyStyle}
              className={cn(
                'min-h-[86px] cursor-pointer overflow-hidden border-0 p-0 text-left ring-1 ring-black/[0.06] transition-all ring-inset dark:ring-white/[0.08]',
                idx < 2 && 'col-span-2',
                isSelected && 'ring-2 ring-accent ring-inset'
              )}
            >
              {renderCellBody(tile, true)}
            </button>
          )
        })}
      </div>
    </>
  )
}
