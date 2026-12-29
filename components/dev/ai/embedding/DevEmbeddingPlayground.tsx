'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuCheck, LuChevronDown, LuChevronRight, LuPlay, LuSearch, LuSettings, LuX } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { DevSideNav } from '@/components/dev/DevSideNav'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { Badge, Button, EmptyState, FilterToggle, ScrollArea, Select, Spinner, TextInput, Tooltip } from '@/components/sk'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { WorkdeskHeaderSwitcher } from '@/components/workdesk/WorkdeskHeaderSwitcher'
import { rankToolsWithBm25 } from '@/lib/agent/tool-bm25'
import { inspectToolEmbeddingModelCache, isToolEmbeddingEnabled, isToolEmbeddingMarkedReady, subscribeToolEmbeddingSettings } from '@/lib/agent/tool-embedding-cache'
import { getPrebuiltToolSearchEntries, rankToolsHybridAsync } from '@/lib/agent/tool-retrieval'
import { type ToolRetrievalScoreBreakdown } from '@/lib/agent/tool-retrieval-types'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

import { EMBEDDING_EVAL_PRESET_CASES, type EmbeddingEvalPresetCase, SAMPLE_EXTERNAL_MCP_TOOLS } from './embedding-test-cases'

interface MergedRankRow {
  name: string
  bm25Rank: number | null
  bm25Score: number
  hybridRank: number | null
  hybridScore: number
  cosine: number
}

interface SingleEvalResult {
  query: string
  topK: number
  bm25Ms: number
  hybridMs: number
  usedEmbedding: boolean
  bm25AllRank: Map<string, { rank: number; score: number }>
  hybridAllRank: Map<string, { rank: number; score: number; cosine: number; bm25: number }>
  rows: MergedRankRow[]
}

interface BatchPresetResult {
  bm25Rank: number | null
  hybridRank: number | null
  bm25Top1: string
  hybridTop1: string
  usedEmbedding: boolean
}

export function DevEmbeddingPlayground() {
  const t = useT()
  const inWorkspace = useInWorkspaceHeader()

  const prebuiltEntries = useMemo(() => getPrebuiltToolSearchEntries(), [])
  const baseTools = useMemo<AgentToolDefinition[]>(
    () =>
      prebuiltEntries.map((entry) => ({
        type: 'function',
        function: {
          name: entry.name,
          description: entry.description,
          parameters: { type: 'object', properties: {} },
        },
      })),
    [prebuiltEntries]
  )

  const [selectedPresetId, setSelectedPresetId] = useState<string>(EMBEDDING_EVAL_PRESET_CASES[0].id)
  const [presetFilter, setPresetFilter] = useState('')
  const [query, setQuery] = useState(EMBEDDING_EVAL_PRESET_CASES[0].query)
  const [activeExpected, setActiveExpected] = useState<string[]>(EMBEDDING_EVAL_PRESET_CASES[0].expectedTools)
  const [topK, setTopK] = useState<number>(8)
  const [includeSampleMcp, setIncludeSampleMcp] = useState<boolean>(true)
  const [runningSingle, setRunningSingle] = useState(false)
  const [runningBatch, setRunningBatch] = useState(false)
  const [expandedTools, setExpandedTools] = useState<Set<string>>(() => new Set())
  const [singleResult, setSingleResult] = useState<SingleEvalResult | null>(null)
  const [batchResults, setBatchResults] = useState<Record<string, BatchPresetResult>>({})

  // Defer reading localStorage until client mount to avoid SSR hydration mismatches.
  const [embeddingEnabled, setEmbeddingEnabledState] = useState<boolean>(false)
  const [markedReady, setMarkedReady] = useState<boolean>(false)
  const embeddingReady = embeddingEnabled && markedReady

  const refreshModelFlags = useCallback(async () => {
    setEmbeddingEnabledState(isToolEmbeddingEnabled())
    const ready = isToolEmbeddingMarkedReady()
    if (ready) {
      setMarkedReady(true)
      return
    }
    const cache = await inspectToolEmbeddingModelCache()
    setMarkedReady(cache.fileCount > 0 && cache.bytes > 60 * 1024 * 1024)
  }, [])

  useEffect(() => {
    void refreshModelFlags()
    return subscribeToolEmbeddingSettings(() => {
      setEmbeddingEnabledState(isToolEmbeddingEnabled())
      setMarkedReady(isToolEmbeddingMarkedReady())
    })
  }, [refreshModelFlags])

  const livePool = useMemo(() => (includeSampleMcp ? [...baseTools, ...SAMPLE_EXTERNAL_MCP_TOOLS] : baseTools), [baseTools, includeSampleMcp])

  const entryMetaByName = useMemo(() => {
    const map = new Map<string, { description: string; parametersText: string; aliases: string[] }>()
    for (const item of prebuiltEntries) {
      map.set(item.name, { description: item.description, parametersText: item.parametersText, aliases: item.aliases })
    }
    for (const mcpTool of SAMPLE_EXTERNAL_MCP_TOOLS) {
      map.set(mcpTool.function.name, { description: mcpTool.function.description || '', parametersText: '', aliases: [] })
    }
    return map
  }, [prebuiltEntries])

  const filteredPresets = useMemo(() => {
    const needle = presetFilter.trim().toLowerCase()
    if (!needle) return EMBEDDING_EVAL_PRESET_CASES
    return EMBEDDING_EVAL_PRESET_CASES.filter(
      (p) => p.query.toLowerCase().includes(needle) || p.category.toLowerCase().includes(needle) || p.expectedTools.some((tName) => tName.toLowerCase().includes(needle))
    )
  }, [presetFilter])

  const evaluateQuery = useCallback(
    async (targetQuery: string, forceSampleMcp?: boolean) => {
      const pool = forceSampleMcp || includeSampleMcp ? [...baseTools, ...SAMPLE_EXTERNAL_MCP_TOOLS] : baseTools
      setRunningSingle(true)
      try {
        const t0 = performance.now()
        const bm25All = rankToolsWithBm25(targetQuery, pool, prebuiltEntries)
        const bm25Ms = performance.now() - t0
        const bm25AllRank = new Map<string, { rank: number; score: number }>()
        bm25All.forEach((item, idx) => bm25AllRank.set(item.name, { rank: idx + 1, score: item.bm25 }))

        const t1 = performance.now()
        const hybridOut = await rankToolsHybridAsync({
          prompt: targetQuery,
          liveTools: pool,
          topK: pool.length,
        })
        const hybridMs = performance.now() - t1
        const hybridAllRank = new Map<string, { rank: number; score: number; cosine: number; bm25: number }>()
        hybridOut.scores.forEach((item: ToolRetrievalScoreBreakdown, idx) =>
          hybridAllRank.set(item.name, { rank: idx + 1, score: item.score, cosine: item.cosine, bm25: item.bm25 })
        )

        const orderedNames: string[] = []
        const seen = new Set<string>()
        const primaryList = hybridOut.usedEmbedding ? hybridOut.scores : bm25All
        for (const row of primaryList.slice(0, topK)) {
          if (!seen.has(row.name)) {
            seen.add(row.name)
            orderedNames.push(row.name)
          }
        }
        for (const row of bm25All.slice(0, topK)) {
          if (!seen.has(row.name)) {
            seen.add(row.name)
            orderedNames.push(row.name)
          }
        }

        const rows: MergedRankRow[] = orderedNames.map((name) => {
          const b = bm25AllRank.get(name)
          const h = hybridAllRank.get(name)
          return {
            name,
            bm25Rank: b?.rank ?? null,
            bm25Score: b?.score ?? 0,
            hybridRank: h ? h.rank : null,
            hybridScore: h?.score ?? 0,
            cosine: h?.cosine ?? 0,
          }
        })

        setSingleResult({
          query: targetQuery,
          topK,
          bm25Ms,
          hybridMs,
          usedEmbedding: hybridOut.usedEmbedding,
          bm25AllRank,
          hybridAllRank,
          rows,
        })
      } finally {
        setRunningSingle(false)
      }
    },
    [baseTools, includeSampleMcp, prebuiltEntries, topK]
  )

  useEffect(() => {
    void evaluateQuery(EMBEDDING_EVAL_PRESET_CASES[0].query)
    // Run initial baseline once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectPreset = useCallback(
    (preset: EmbeddingEvalPresetCase) => {
      setSelectedPresetId(preset.id)
      setQuery(preset.query)
      setActiveExpected(preset.expectedTools)
      if (preset.includeSampleMcp && !includeSampleMcp) {
        setIncludeSampleMcp(true)
      }
      void evaluateQuery(preset.query, preset.includeSampleMcp)
    },
    [evaluateQuery, includeSampleMcp]
  )

  const runBatchBenchmark = useCallback(async () => {
    setRunningBatch(true)
    try {
      const next: Record<string, BatchPresetResult> = {}
      for (const preset of EMBEDDING_EVAL_PRESET_CASES) {
        const pool = preset.includeSampleMcp || includeSampleMcp ? [...baseTools, ...SAMPLE_EXTERNAL_MCP_TOOLS] : baseTools
        const bm25Top = rankToolsWithBm25(preset.query, pool, prebuiltEntries).slice(0, topK)
        const bm25Idx = bm25Top.findIndex((item) => preset.expectedTools.includes(item.name))

        const hybridOut = await rankToolsHybridAsync({
          prompt: preset.query,
          liveTools: pool,
          topK,
        })
        const hybridIdx = hybridOut.scores.findIndex((item) => preset.expectedTools.includes(item.name))

        next[preset.id] = {
          bm25Rank: bm25Idx >= 0 ? bm25Idx + 1 : null,
          hybridRank: hybridIdx >= 0 ? hybridIdx + 1 : null,
          bm25Top1: bm25Top[0]?.name || '-',
          hybridTop1: hybridOut.scores[0]?.name || '-',
          usedEmbedding: hybridOut.usedEmbedding,
        }
      }
      setBatchResults(next)
    } finally {
      setRunningBatch(false)
    }
  }, [baseTools, includeSampleMcp, prebuiltEntries, topK])

  const toggleExpandTool = (name: string) => {
    setExpandedTools((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const expectedSet = useMemo(() => new Set(activeExpected), [activeExpected])

  const bestExpectedRank = useMemo(() => {
    if (!singleResult || activeExpected.length === 0) return null
    let bestL0: number | null = null
    let bestHybrid: number | null = null
    for (const toolName of activeExpected) {
      const l0 = singleResult.bm25AllRank.get(toolName)?.rank ?? null
      const h = singleResult.hybridAllRank.get(toolName)?.rank ?? null
      if (l0 !== null && (bestL0 === null || l0 < bestL0)) bestL0 = l0
      if (h !== null && (bestHybrid === null || h < bestHybrid)) bestHybrid = h
    }
    return { bestL0, bestHybrid }
  }, [activeExpected, singleResult])

  const batchSummary = useMemo(() => {
    const entries = Object.values(batchResults)
    if (entries.length === 0) return null
    return {
      total: entries.length,
      bm25Hits: entries.filter((e) => e.bm25Rank !== null).length,
      hybridHits: entries.filter((e) => e.hybridRank !== null).length,
      usedEmbedding: entries.some((e) => e.usedEmbedding),
    }
  }, [batchResults])

  return (
    <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink select-text">
      {inWorkspace ? (
        <WorkspaceHeaderSlot>
          <WorkdeskHeaderSwitcher />
        </WorkspaceHeaderSlot>
      ) : (
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5">
          <div className="flex items-center gap-3">
            <BrandLogo href="/" className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
            <span className="h-4 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_16%,transparent)]" aria-hidden="true" />
            <WorkdeskHeaderSwitcher />
          </div>
          <div className="flex items-center gap-1.5">
            <ThemeSwitcher compact />
            <LocaleSwitcher compact />
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
        <DevSideNav activeSection="embedding" />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Content Header (matching /dev/logs/* PanelHeader) */}
          <div className="shrink-0 border-b border-line bg-paper-2 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 max-w-[44%] shrink-0">
                <h1 className="truncate text-xs font-bold text-ink">{t('gitAgent.devEmbeddingTitle') || 'Tool Embedding & BM25 Retrieval Playground'}</h1>
                <p className="mt-0.5 truncate text-xs text-ink-soft leading-relaxed">
                  {t('gitAgent.devEmbeddingDesc') ||
                    'Compare zero-model L0 BM25 lexical recall against local Granite 97M R2 INT8 semantic retrieval across built-in WebMCP and external MCP tools.'}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 text-xs text-ink-soft">
                  <span>{livePool.length} Tools</span>
                  <span className="h-3 w-px bg-line" aria-hidden="true" />
                  <span className={embeddingReady ? 'font-medium text-ok' : 'font-medium text-ink'}>{embeddingReady ? 'Granite 97M' : 'L0 BM25'}</span>
                </span>
                <Tooltip content={t('gitAgent.devEmbeddingOpenSettings') || 'Model Settings'}>
                  <Link
                    href="/settings/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('gitAgent.devEmbeddingOpenSettings') || 'Model Settings'}
                    className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-panel text-ink-soft transition-colors hover:border-accent/50 hover:text-accent"
                  >
                    <LuSettings className="size-3.5" aria-hidden="true" />
                  </Link>
                </Tooltip>
              </div>
            </div>
          </div>

          {/* Flush Edge-to-Edge Split Pane: Left Presets + Right Comparison Workbench */}
          <div className="flex min-h-0 flex-1 flex-row gap-0 overflow-hidden bg-paper p-0">
            {/* Left Module: Test Cases List */}
            <aside className="flex min-h-0 w-72 shrink-0 flex-col overflow-hidden border-r border-line bg-paper">
              <div className="flex shrink-0 items-center gap-1.5 border-b border-line bg-paper-2/40 px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <TextInput
                    search
                    clearable
                    value={presetFilter}
                    onChange={(e) => setPresetFilter(e.target.value)}
                    placeholder={`Filter cases (${EMBEDDING_EVAL_PRESET_CASES.length})...`}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline-accent"
                  size="icon"
                  disabled={runningBatch}
                  onClick={() => void runBatchBenchmark()}
                  aria-label={t('gitAgent.devEmbeddingRunBatch') || `Run All ${EMBEDDING_EVAL_PRESET_CASES.length} Presets`}
                  tooltip={t('gitAgent.devEmbeddingRunBatch') || `Run All ${EMBEDDING_EVAL_PRESET_CASES.length} Presets`}
                >
                  {runningBatch ? <Spinner className="size-3.5" /> : <LuPlay className="size-3.5" aria-hidden="true" />}
                </Button>
              </div>

              <ScrollArea className="min-h-0 flex-1">
                {filteredPresets.length === 0 ? (
                  <EmptyState className="py-10" title="No matching cases" message="Adjust the filter query or clear the search box." />
                ) : (
                  <div className="divide-y divide-line/60">
                    {filteredPresets.map((preset) => {
                      const isSelected = selectedPresetId === preset.id && query === preset.query
                      const batchRow = batchResults[preset.id]
                      const rankToShow = batchRow ? (batchRow.usedEmbedding ? batchRow.hybridRank : batchRow.bm25Rank) : undefined
                      return (
                        <Tooltip
                          key={preset.id}
                          placement="right"
                          triggerClassName="block w-full"
                          content={
                            <div className="space-y-1.5 text-left font-normal">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-ink">{preset.category}</span>
                                {preset.includeSampleMcp && <span className="rounded bg-accent/15 px-1 py-0.5 text-[10px] font-medium text-accent">+MCP</span>}
                              </div>
                              <div className="text-xs leading-snug text-ink">{preset.query}</div>
                              <div className="border-t border-line/60 pt-1 text-[11px] text-ink-soft">{preset.note}</div>
                              <div className="font-mono text-[10px] leading-relaxed text-ink">
                                <span className="font-sans text-ink-soft">Expected: </span>
                                {preset.expectedTools.join(', ')}
                              </div>
                              {batchRow && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-line/60 pt-1 font-mono text-[10px] text-ink-soft">
                                  <span>L0: {batchRow.bm25Rank ? `#${batchRow.bm25Rank}` : 'Miss'}</span>
                                  {batchRow.usedEmbedding && <span>Hybrid: {batchRow.hybridRank ? `#${batchRow.hybridRank}` : 'Miss'}</span>}
                                  <span className="text-ink">Top1: {batchRow.usedEmbedding ? batchRow.hybridTop1 : batchRow.bm25Top1}</span>
                                </div>
                              )}
                            </div>
                          }
                        >
                          <button
                            type="button"
                            onClick={() => selectPreset(preset)}
                            className={cn(
                              'flex w-full cursor-pointer flex-col gap-1 px-3 py-2 text-left transition-colors hover:bg-accent/8',
                              isSelected && 'bg-accent/14 shadow-[inset_2px_0_0_var(--accent)] hover:bg-accent/16'
                            )}
                          >
                            <div className="flex h-4 items-center justify-between gap-2">
                              <span className="min-w-0 flex-1 truncate text-[11px] leading-4 font-medium text-ink-soft">{preset.category}</span>
                              <span className="inline-flex h-4 w-11 shrink-0 items-center justify-end tabular-nums">
                                {batchRow &&
                                  (rankToShow ? (
                                    <Badge size="mini" dot={false} tone="ok" className="px-1.5">
                                      #{rankToShow}
                                    </Badge>
                                  ) : (
                                    <Badge size="mini" dot={false} tone="fail" className="px-1.5">
                                      Miss
                                    </Badge>
                                  ))}
                              </span>
                            </div>
                            <div className="truncate text-xs font-medium text-ink">{preset.query}</div>
                            <div className="truncate font-mono text-[10px] text-ink-soft">{preset.expectedTools.join(', ')}</div>
                          </button>
                        </Tooltip>
                      )
                    })}
                  </div>
                )}
              </ScrollArea>
            </aside>

            {/* Right Module: Query Bar + Metrics Strip + Flat Comparison Table */}
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-panel p-0">
              {/* Query Toolbar (all controls strictly h-8 / 32px) */}
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-paper-2/40 px-3 py-2">
                <div className="min-w-[220px] flex-1">
                  <TextInput
                    search
                    clearable
                    aria-label={t('gitAgent.devEmbeddingQueryPlaceholder') || 'Enter query to test tool retrieval'}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setActiveExpected([])
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        void evaluateQuery(query)
                      }
                    }}
                    placeholder={t('gitAgent.devEmbeddingQueryPlaceholder') || 'Enter query...'}
                  />
                </div>
                <Select
                  aria-label="Top-K"
                  className="w-24 shrink-0"
                  value={String(topK)}
                  options={[
                    { value: '5', label: 'Top 5' },
                    { value: '8', label: 'Top 8' },
                    { value: '12', label: 'Top 12' },
                  ]}
                  onChange={(val) => setTopK(Number(val))}
                />
                <FilterToggle
                  pressed={includeSampleMcp}
                  onPressedChange={setIncludeSampleMcp}
                  tone="accent"
                  tooltip={t('gitAgent.devEmbeddingIncludeMcp') || '+6 Sample MCP Tools'}
                  aria-label={t('gitAgent.devEmbeddingIncludeMcp') || '+6 Sample MCP Tools'}
                >
                  MCP
                </FilterToggle>
                <Button
                  type="button"
                  variant="accent"
                  size="icon"
                  disabled={runningSingle}
                  onClick={() => void evaluateQuery(query)}
                  aria-label={t('gitAgent.devEmbeddingRunSingle') || 'Run Retrieval'}
                  tooltip={t('gitAgent.devEmbeddingRunSingle') || 'Run Retrieval'}
                >
                  {runningSingle ? <Spinner className="size-3.5" /> : <LuSearch className="size-3.5" aria-hidden="true" />}
                </Button>
              </div>

              {/* Compact Telemetry Strip */}
              {singleResult && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-paper px-3 py-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    {activeExpected.length > 0 && (
                      <span className="truncate font-mono text-[11px] text-ink-soft" title={activeExpected.join(', ')}>
                        Expected: <span className="text-ink">{activeExpected.join(' / ')}</span>
                      </span>
                    )}
                    {bestExpectedRank && (
                      <Badge size="mini" dot={false} tone={bestExpectedRank.bestL0 && bestExpectedRank.bestL0 <= topK ? 'ok' : 'warn'} className="px-1.5">
                        L0 #{bestExpectedRank.bestL0 ?? '—'} → Hybrid #{bestExpectedRank.bestHybrid ?? '—'}
                      </Badge>
                    )}
                    {batchSummary && (
                      <Badge size="mini" dot={false} tone={batchSummary.bm25Hits === batchSummary.total ? 'ok' : 'warn'} className="px-1.5">
                        Batch {batchSummary.bm25Hits}/{batchSummary.total}
                      </Badge>
                    )}
                    <span className="text-ink-soft">
                      L0: <strong className="font-mono text-ink">{singleResult.bm25Ms.toFixed(2)} ms</strong>
                    </span>
                    <span className="text-ink-soft">
                      Hybrid: <strong className="font-mono text-ink">{singleResult.hybridMs.toFixed(1)} ms</strong>
                    </span>
                  </div>
                  <Badge size="mini" tone={singleResult.usedEmbedding ? 'ok' : 'neutral'}>
                    {singleResult.usedEmbedding ? 'WASM Embedding Active' : 'Fell back to L0'}
                  </Badge>
                </div>
              )}

              {/* Flat Side-by-Side Comparison Table */}
              <ScrollArea className="min-h-0 flex-1 bg-paper">
                {singleResult ? (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-line bg-paper-2 text-[11px] text-ink-soft">
                      <tr>
                        <th className="w-10 px-3 py-2 font-medium" />
                        <th className="px-3 py-2 font-medium">Tool Name</th>
                        <th className="px-3 py-2 font-medium">L0 · BM25</th>
                        <th className="px-3 py-2 font-medium">L0 + L2 · Hybrid</th>
                        <th className="px-3 py-2 font-medium">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/60">
                      {singleResult.rows.map((row) => {
                        const isExpected = expectedSet.has(row.name)
                        const isExpanded = expandedTools.has(row.name)
                        const meta = entryMetaByName.get(row.name)
                        const delta = row.bm25Rank !== null && row.hybridRank !== null ? row.bm25Rank - row.hybridRank : null

                        return (
                          <React.Fragment key={row.name}>
                            <tr
                              onClick={() => toggleExpandTool(row.name)}
                              className={cn('cursor-pointer transition-colors hover:bg-panel-2/60', isExpected && 'bg-ok/6 hover:bg-ok/10')}
                            >
                              <td className="px-3 py-2 text-ink-soft">{isExpanded ? <LuChevronDown className="size-3.5" /> : <LuChevronRight className="size-3.5" />}</td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-ink">
                                  <span>{row.name}</span>
                                  {isExpected && (
                                    <Badge size="mini" dot={false} tone="ok" className="gap-0.5 px-1.5">
                                      <LuCheck className="size-2.5" aria-hidden="true" />
                                      Expected
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] tabular-nums">
                                <span className="font-semibold text-ink">{row.bm25Rank ? `#${row.bm25Rank}` : '—'}</span>
                                <span className="ml-2 text-ink-soft">bm25 {row.bm25Score.toFixed(2)}</span>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] tabular-nums">
                                <span className="font-semibold text-ink">{row.hybridRank ? `#${row.hybridRank}` : '—'}</span>
                                <span className="ml-2 text-ink-soft">
                                  score {row.hybridScore.toFixed(3)} · cos {row.cosine.toFixed(3)}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] tabular-nums">
                                {delta === null || delta === 0 ? (
                                  <span className="text-ink-soft">—</span>
                                ) : delta > 0 ? (
                                  <span className="font-semibold text-ok">+{delta}</span>
                                ) : (
                                  <span className="font-semibold text-warn">{delta}</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-panel-2/35">
                                <td />
                                <td colSpan={4} className="px-3 py-2.5 text-[11px] text-ink-soft">
                                  <div>{meta?.description || '—'}</div>
                                  {meta?.parametersText && <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[10px] text-ink-soft/85">{meta.parametersText}</pre>}
                                  {meta?.aliases && meta.aliases.length > 0 && <div className="mt-1 text-[10px] text-accent">Aliases: {meta.aliases.join(' · ')}</div>}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <EmptyState
                    className="py-12"
                    icon={<LuX className="size-6 opacity-40" />}
                    title="No results yet"
                    message="Pick a test case on the left or enter a query to compare retrieval."
                  />
                )}
              </ScrollArea>
            </section>
          </div>
        </main>
      </div>
    </div>
  )
}
