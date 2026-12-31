import type { PerceivedCapabilityRow } from '@/lib/workdesk/capability-map-store'

export interface CapabilityTreemapSubTile {
  id: string
  label: string
  repoName: string
  filesCount: number
  sharePct: number
  inFlightRatio: number
  heatScore: number
  summary?: string
  xPct: number
  yPct: number
  wPct: number
  hPct: number
}

export interface CapabilityTreemapTile {
  id: string
  /** Normalized percentage bounds in `[0, 100]` */
  xPct: number
  yPct: number
  wPct: number
  hPct: number
  /** Approximate visual tier based on normalized area% for responsive content density */
  densityTier: 'lg' | 'md' | 'sm'
  isTailGroup: boolean
  primaryRow?: PerceivedCapabilityRow
  tailRows?: PerceivedCapabilityRow[]
  totalFilesCount: number
  trunkFilesCount: number
  inFlightFilesCount: number
  /** Exact percentage of total changed files across the landscape (`0..100`, 1 decimal). */
  sharePct: number
  /** Normalized heat intensity (`0..1`) relative to the hottest capability in the chart. */
  heatScore: number
  /** Ratio (`0..1`) of unmerged in-flight file touches within this block. */
  inFlightRatio: number
  hasOverlap: boolean
  /** 2nd-level nested constituent sub-cells when a capability aggregates multiple modules/repos. */
  subTiles: CapabilityTreemapSubTile[]
}

const MAX_VISIBLE_PRIMARY_TILES = 8

interface WeightedEntry {
  id: string
  weight: number
  isTailGroup: boolean
  primaryRow?: PerceivedCapabilityRow
  tailRows?: PerceivedCapabilityRow[]
  totalFilesCount: number
  trunkFilesCount: number
  inFlightFilesCount: number
  hasOverlap: boolean
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function rectAspectRatio(w: number, h: number): number {
  if (w <= 0 || h <= 0) return Infinity
  return Math.max(w / h, h / w)
}

function worstAspectRatio(areas: readonly number[], sideLength: number): number {
  if (areas.length === 0 || sideLength <= 0) return Infinity
  let sum = 0
  let minA = Infinity
  let maxA = 0
  for (const a of areas) {
    sum += a
    if (a < minA) minA = a
    if (a > maxA) maxA = a
  }
  if (sum <= 0 || minA <= 0) return Infinity
  const s2 = sum * sum
  const w2 = sideLength * sideLength
  return Math.max((w2 * maxA) / s2, s2 / (w2 * minA))
}

function layoutRowInRect(items: readonly { idx: number; area: number }[], rect: Rect): { placed: Array<{ idx: number; rect: Rect }>; remaining: Rect } {
  const areaSum = items.reduce((s, it) => s + it.area, 0)
  const placed: Array<{ idx: number; rect: Rect }> = []

  if (rect.w >= rect.h) {
    const colW = rect.h > 0 ? Math.min(rect.w, areaSum / rect.h) : 0
    let curY = rect.y
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]!
      const cellH = i === items.length - 1 ? Math.max(0, rect.y + rect.h - curY) : colW > 0 ? it.area / colW : 0
      placed.push({ idx: it.idx, rect: { x: rect.x, y: curY, w: colW, h: cellH } })
      curY += cellH
    }
    return {
      placed,
      remaining: { x: rect.x + colW, y: rect.y, w: Math.max(0, rect.w - colW), h: rect.h },
    }
  }

  const rowH = rect.w > 0 ? Math.min(rect.h, areaSum / rect.w) : 0
  let curX = rect.x
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!
    const cellW = i === items.length - 1 ? Math.max(0, rect.x + rect.w - curX) : rowH > 0 ? it.area / rowH : 0
    placed.push({ idx: it.idx, rect: { x: curX, y: rect.y, w: cellW, h: rowH } })
    curX += cellW
  }
  return {
    placed,
    remaining: { x: rect.x, y: rect.y + rowH, w: rect.w, h: Math.max(0, rect.h - rowH) },
  }
}

/**
 * Pure monotonic Bruls-Huizing-van Wijk squarified layout with optimal 2-item terminal orientation
 * so terminal sub-rectangles never degrade into narrow horizontal/vertical slivers.
 */
function squarifyWeights(weights: readonly number[], aspectRatio: number): Array<{ xPct: number; yPct: number; wPct: number; hPct: number }> {
  if (weights.length === 0) return []
  const virtualW = Math.max(0.4, aspectRatio) * 100
  const virtualH = 100
  const totalCanvasArea = virtualW * virtualH
  const weightSum = weights.reduce((s, w) => s + Math.max(0.001, w), 0) || 1

  const sortedItems = weights
    .map((w, idx) => ({
      idx,
      area: (Math.max(0.001, w) / weightSum) * totalCanvasArea,
    }))
    .sort((a, b) => b.area - a.area)

  const rectByIdx = new Map<number, Rect>()
  let rect: Rect = { x: 0, y: 0, w: virtualW, h: virtualH }
  let cursor = 0

  while (cursor < sortedItems.length) {
    const remainingCount = sortedItems.length - cursor
    const shortSide = Math.min(rect.w, rect.h)
    if (shortSide <= 0.001) {
      for (let i = cursor; i < sortedItems.length; i += 1) {
        rectByIdx.set(sortedItems[i]!.idx, { x: rect.x, y: rect.y, w: 0, h: 0 })
      }
      break
    }

    if (remainingCount === 1) {
      rectByIdx.set(sortedItems[cursor]!.idx, { ...rect })
      break
    }

    // Exact optimal orientation for final 2 items: pick vertical vs horizontal split minimizing worst aspect ratio
    if (remainingCount === 2) {
      const first = sortedItems[cursor]!
      const second = sortedItems[cursor + 1]!
      const pairSum = first.area + second.area || 1
      const ratio1 = first.area / pairSum

      const vW1 = rect.w * ratio1
      const vW2 = Math.max(0, rect.w - vW1)
      const worstVerticalSplit = Math.max(rectAspectRatio(vW1, rect.h), rectAspectRatio(vW2, rect.h))

      const hH1 = rect.h * ratio1
      const hH2 = Math.max(0, rect.h - hH1)
      const worstHorizontalSplit = Math.max(rectAspectRatio(rect.w, hH1), rectAspectRatio(rect.w, hH2))

      if (worstVerticalSplit <= worstHorizontalSplit) {
        rectByIdx.set(first.idx, { x: rect.x, y: rect.y, w: vW1, h: rect.h })
        rectByIdx.set(second.idx, { x: rect.x + vW1, y: rect.y, w: vW2, h: rect.h })
      } else {
        rectByIdx.set(first.idx, { x: rect.x, y: rect.y, w: rect.w, h: hH1 })
        rectByIdx.set(second.idx, { x: rect.x, y: rect.y + hH1, w: rect.w, h: hH2 })
      }
      break
    }

    const rowBatch: Array<{ idx: number; area: number }> = [sortedItems[cursor]!]
    let bestWorst = worstAspectRatio([rowBatch[0]!.area], shortSide)
    cursor += 1

    while (cursor < sortedItems.length) {
      const candidate = sortedItems[cursor]!
      const nextAreas = [...rowBatch.map((r) => r.area), candidate.area]
      const nextWorst = worstAspectRatio(nextAreas, shortSide)
      if (nextWorst <= bestWorst) {
        rowBatch.push(candidate)
        bestWorst = nextWorst
        cursor += 1
      } else {
        if (cursor === sortedItems.length - 1) {
          const preview = layoutRowInRect(rowBatch, rect).remaining
          if (rectAspectRatio(preview.w, preview.h) > 5.2) {
            rowBatch.push(candidate)
            cursor += 1
          }
        }
        break
      }
    }

    const { placed, remaining } = layoutRowInRect(rowBatch, rect)
    for (const p of placed) rectByIdx.set(p.idx, p.rect)
    rect = remaining
  }

  return weights.map((_, idx) => {
    const r = rectByIdx.get(idx) || { x: 0, y: 0, w: 0, h: 0 }
    return {
      xPct: (r.x / virtualW) * 100,
      yPct: (r.y / virtualH) * 100,
      wPct: (r.w / virtualW) * 100,
      hPct: (r.h / virtualH) * 100,
    }
  })
}

function buildNestedSubTiles(params: {
  row: PerceivedCapabilityRow
  parentWPct: number
  parentHPct: number
  canvasAspectRatio: number
  grandTotalFiles: number
}): CapabilityTreemapSubTile[] {
  const { row, parentWPct, parentHPct, canvasAspectRatio, grandTotalFiles } = params
  if (row.modules.length < 2) return []
  const parentAreaPct = (parentWPct * parentHPct) / 100
  if (parentAreaPct < 10.5 || parentWPct < 18 || parentHPct < 28) return []

  const sortedMods = [...row.modules].sort((a, b) => b.totalFilesCount - a.totalFilesCount)
  const distinctRepoCount = new Set(sortedMods.map((m) => m.repoName)).size
  const maxSub = parentAreaPct >= 22 ? 4 : 3
  const visibleMods = sortedMods.length > maxSub ? sortedMods.slice(0, maxSub - 1) : sortedMods
  const overflowMods = sortedMods.length > maxSub ? sortedMods.slice(maxSub - 1) : []

  interface RawSub {
    id: string
    label: string
    repoName: string
    filesCount: number
    trunkCount: number
    flightCount: number
    summary?: string
  }

  const rawSubs: RawSub[] = visibleMods.map((m) => {
    const shortMod = m.moduleKey === m.repoName ? m.repoName : m.moduleKey
    const label = distinctRepoCount > 1 && shortMod !== m.repoName ? `${m.repoName}/${shortMod}` : shortMod
    return {
      id: m.id,
      label,
      repoName: m.repoName,
      filesCount: Math.max(1, m.totalFilesCount),
      trunkCount: m.trunkFilesCount,
      flightCount: m.inFlightFilesCount,
      summary: m.deterministicSummary || m.recentSubjects?.[0],
    }
  })

  if (overflowMods.length > 0) {
    rawSubs.push({
      id: `${row.id}::__sub_more__`,
      label: `+${overflowMods.length}`,
      repoName: overflowMods[0]?.repoName || '',
      filesCount: overflowMods.reduce((s, m) => s + Math.max(1, m.totalFilesCount), 0),
      trunkCount: overflowMods.reduce((s, m) => s + m.trunkFilesCount, 0),
      flightCount: overflowMods.reduce((s, m) => s + m.inFlightFilesCount, 0),
      summary: overflowMods.map((m) => m.moduleKey).join(', '),
    })
  }

  const rawSubWeights = rawSubs.map((s, idx) => {
    const isOverflowBucket = overflowMods.length > 0 && idx === rawSubs.length - 1
    if (!isOverflowBucket) return Math.sqrt(s.filesCount)
    const minNamedWeight = Math.min(...rawSubs.slice(0, -1).map((x) => Math.sqrt(x.filesCount)))
    return Math.max(0.5, minNamedWeight * 0.88)
  })
  const minSubW = Math.min(...rawSubWeights)
  const clampedSubWeights = rawSubWeights.map((w) => Math.max(minSubW, Math.min(w, minSubW * 2.4)))
  const innerAspect = Math.max(0.5, (parentWPct * canvasAspectRatio) / Math.max(12, parentHPct * 0.72))
  const coords = squarifyWeights(clampedSubWeights, innerAspect)
  const maxSubFiles = Math.max(1, ...rawSubs.map((s) => s.filesCount))

  return rawSubs.map((sub, idx) => {
    const c = coords[idx] || { xPct: 0, yPct: 0, wPct: 0, hPct: 0 }
    const denom = Math.max(1, sub.trunkCount + sub.flightCount, sub.filesCount)
    return {
      id: sub.id,
      label: sub.label,
      repoName: sub.repoName,
      filesCount: sub.filesCount,
      sharePct: Number(((sub.filesCount / grandTotalFiles) * 100).toFixed(1)),
      inFlightRatio: Math.min(1, sub.flightCount / denom),
      heatScore: Math.min(1, Math.sqrt(sub.filesCount / maxSubFiles)),
      ...(sub.summary ? { summary: sub.summary } : {}),
      ...c,
    }
  })
}

/**
 * Pure ECharts / TradingView-grade Squarified Heatmap Treemap layout:
 * - Strictly monotonic descending squarification + optimal 2-item terminal splits (zero narrow clipped slivers).
 * - Quantitative `sharePct`, continuous `heatScore` (`0..1`), and 2nd-level nested `subTiles` for multi-module capabilities.
 */
export function buildCapabilityTreemapTiles(rows: readonly PerceivedCapabilityRow[], aspectRatio = 2.6): CapabilityTreemapTile[] {
  if (rows.length === 0) return []

  const grandTotalFiles = rows.reduce((sum, r) => sum + Math.max(1, r.totalFilesCount), 0) || 1
  const entries: WeightedEntry[] = []

  const shouldFoldTail = rows.length > MAX_VISIBLE_PRIMARY_TILES + 1
  let primarySlice = shouldFoldTail ? rows.slice(0, MAX_VISIBLE_PRIMARY_TILES) : [...rows]
  let tailSlice = shouldFoldTail ? rows.slice(MAX_VISIBLE_PRIMARY_TILES) : []

  // Fold extreme tiny outlier items (`< 10%` of the largest block's files) into the tail bucket so they never form tiny clipped cells
  if (primarySlice.length > 5) {
    const topFiles = Math.max(1, primarySlice[0]!.totalFilesCount)
    const cutIdx = primarySlice.findIndex((r, idx) => idx >= 4 && r.totalFilesCount * 10 < topFiles)
    if (cutIdx >= 4 && rows.length - cutIdx >= 2) {
      tailSlice = [...primarySlice.slice(cutIdx), ...tailSlice]
      primarySlice = primarySlice.slice(0, cutIdx)
    }
  }

  for (const row of primarySlice) {
    const hasOverlap = row.overlappingFiles.length > 0
    const rawWeight = Math.sqrt(Math.max(1, row.totalFilesCount)) * (row.repoSlices.length > 1 ? 1.12 : 1)
    entries.push({
      id: row.id,
      weight: rawWeight,
      isTailGroup: false,
      primaryRow: row,
      totalFilesCount: row.totalFilesCount,
      trunkFilesCount: row.trunkFilesCount,
      inFlightFilesCount: row.inFlightFilesCount,
      hasOverlap,
    })
  }

  if (tailSlice.length > 0) {
    const tailFiles = tailSlice.reduce((s, r) => s + r.totalFilesCount, 0)
    const tailTrunk = tailSlice.reduce((s, r) => s + r.trunkFilesCount, 0)
    const tailFlight = tailSlice.reduce((s, r) => s + r.inFlightFilesCount, 0)
    const tailOverlap = tailSlice.some((r) => r.overlappingFiles.length > 0)
    const primaryWeights = entries.map((e) => e.weight).sort((a, b) => a - b)
    const minPrimaryW = primaryWeights[0] ?? 1
    // Keep residual "Other (+N)" slightly below the smallest primary capability so monotonic sort anchors it cleanly to bottom-right
    const cappedTailWeight = Math.max(0.6, minPrimaryW * 0.92)

    entries.push({
      id: 'cap:__tail_other__',
      weight: cappedTailWeight,
      isTailGroup: true,
      tailRows: tailSlice,
      totalFilesCount: tailFiles,
      trunkFilesCount: tailTrunk,
      inFlightFilesCount: tailFlight,
      hasOverlap: tailOverlap,
    })
  }

  const minW = Math.min(...entries.map((e) => e.weight))
  const clampedWeights = entries.map((e) => Math.max(minW, Math.min(e.weight, minW * 3.1)))
  const coords = squarifyWeights(clampedWeights, aspectRatio)

  const primaryFileCounts = entries.filter((e) => !e.isTailGroup).map((e) => Math.max(1, e.totalFilesCount))
  const maxPrimarySqrt = Math.sqrt(Math.max(1, ...primaryFileCounts))
  const minPrimarySqrt = Math.sqrt(Math.min(...(primaryFileCounts.length > 0 ? primaryFileCounts : [1])))
  const sqrtSpan = Math.max(0.001, maxPrimarySqrt - minPrimarySqrt)

  return entries.map((entry, idx) => {
    const c = coords[idx] || { xPct: 0, yPct: 0, wPct: 0, hPct: 0 }
    const areaPct = (c.wPct * c.hPct) / 100
    const densityTier: CapabilityTreemapTile['densityTier'] = areaPct >= 14 && c.hPct >= 30 && c.wPct >= 20 ? 'lg' : areaPct >= 6.5 && c.hPct >= 22 && c.wPct >= 13 ? 'md' : 'sm'

    const sharePct = Number(((Math.max(1, entry.totalFilesCount) / grandTotalFiles) * 100).toFixed(1))
    const denom = Math.max(1, entry.trunkFilesCount + entry.inFlightFilesCount, entry.totalFilesCount)
    const inFlightRatio = Math.min(1, entry.inFlightFilesCount / denom)
    const rawHeat = primaryFileCounts.length <= 1 ? 0.85 : (Math.sqrt(Math.max(1, entry.totalFilesCount)) - minPrimarySqrt) / sqrtSpan
    const heatScore = entry.isTailGroup ? 0 : Math.max(0.08, Math.min(1, rawHeat))

    const subTiles =
      !entry.isTailGroup && entry.primaryRow
        ? buildNestedSubTiles({
            row: entry.primaryRow,
            parentWPct: c.wPct,
            parentHPct: c.hPct,
            canvasAspectRatio: aspectRatio,
            grandTotalFiles,
          })
        : []

    return {
      id: entry.id,
      ...c,
      densityTier,
      isTailGroup: entry.isTailGroup,
      primaryRow: entry.primaryRow,
      tailRows: entry.tailRows,
      totalFilesCount: entry.totalFilesCount,
      trunkFilesCount: entry.trunkFilesCount,
      inFlightFilesCount: entry.inFlightFilesCount,
      sharePct,
      heatScore,
      inFlightRatio,
      hasOverlap: entry.hasOverlap,
      subTiles,
    }
  })
}
