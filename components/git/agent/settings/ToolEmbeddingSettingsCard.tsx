'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuCheck, LuDownload, LuRefreshCw, LuTrash2, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Spinner, SwitchToggle, TextInput } from '@/components/sk'
import type { LocalModelCacheInfo } from '@/lib/agent/local-models'
import {
  getToolEmbeddingMirrorUrl,
  inspectToolEmbeddingModelCache,
  isToolEmbeddingEnabled,
  isToolEmbeddingMarkedReady,
  setToolEmbeddingEnabled,
  setToolEmbeddingMirrorUrl,
  subscribeToolEmbeddingSettings,
} from '@/lib/agent/tool-embedding-cache'
import { clearToolEmbeddingStorage, ensureToolEmbeddingModel, TOOL_EMBEDDING_DOWNLOAD_ID, type ToolEmbeddingPhase } from '@/lib/agent/tool-embedding-client'
import { TOOL_EMBEDDING_MODEL_SPEC } from '@/lib/agent/tool-retrieval-types'
import { useBrowserDownloads } from '@/lib/downloads/browser-downloads'

import { SettingsSectionCard } from './SettingsSectionCard'

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`
}

/**
 * Global unified built-in Embedding configuration card for WebMCP / MCP tool semantic retrieval.
 * Intentionally avoids per-vendor channel switching so offline build vectors and query vectors stay aligned.
 */
export function ToolEmbeddingSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const downloads = useBrowserDownloads()

  // Defer reading localStorage until client mount to avoid SSR hydration mismatches.
  const [enabled, setEnabled] = useState<boolean>(false)
  const [mirrorUrl, setMirrorUrl] = useState<string>('')
  const [cacheInfo, setCacheInfo] = useState<LocalModelCacheInfo>({ supported: true, fileCount: 0, bytes: 0 })
  const [markedReady, setMarkedReady] = useState<boolean>(false)
  const [phase, setPhase] = useState<ToolEmbeddingPhase>('idle')
  const [percent, setPercent] = useState<number | undefined>(undefined)
  const [checking, setChecking] = useState(false)
  const [clearing, setClearing] = useState(false)

  const activeDownload = downloads.find((d) => d.status === 'running' && d.id === TOOL_EMBEDDING_DOWNLOAD_ID)
  const effectivePhase: ToolEmbeddingPhase = activeDownload ? (activeDownload.phase === 'prepare' ? 'preparing' : 'downloading') : phase
  const effectivePercent = activeDownload ? activeDownload.percent : percent

  const refreshState = useCallback(async () => {
    setChecking(true)
    try {
      setEnabled(isToolEmbeddingEnabled())
      setMarkedReady(isToolEmbeddingMarkedReady())
      const info = await inspectToolEmbeddingModelCache()
      setCacheInfo(info)
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    setMirrorUrl(getToolEmbeddingMirrorUrl())
    void refreshState()
    return subscribeToolEmbeddingSettings(() => {
      setEnabled(isToolEmbeddingEnabled())
      setMarkedReady(isToolEmbeddingMarkedReady())
    })
  }, [refreshState])

  const isCached = markedReady || (cacheInfo.fileCount > 0 && cacheInfo.bytes >= TOOL_EMBEDDING_MODEL_SPEC.estimatedBytes * 0.7)
  const isBusy = effectivePhase === 'downloading' || effectivePhase === 'preparing'

  const handleDownloadAndEnable = useCallback(async () => {
    setToolEmbeddingMirrorUrl(mirrorUrl)
    setPhase('downloading')
    setPercent(0)
    try {
      await ensureToolEmbeddingModel({
        mirrorUrl,
        onProgress: (nextPhase, nextPercent) => {
          setPhase(nextPhase)
          setPercent(nextPercent)
        },
      })
      setToolEmbeddingEnabled(true)
      setPhase('ready')
      setPercent(100)
      await refreshState()
      notify.success(t('gitAgent.toolEmbeddingDownloadSuccess') || 'Tool Embedding model is ready for hybrid semantic retrieval.')
    } catch {
      setToolEmbeddingEnabled(false)
      setPhase('failed')
      await refreshState()
      notify.error(t('gitAgent.toolEmbeddingDownloadFailed') || 'Failed to load Tool Embedding model. Falling back to L0 BM25.')
    }
  }, [mirrorUrl, notify, refreshState, t])

  const handleToggle = useCallback(
    async (checked: boolean) => {
      if (!checked) {
        setToolEmbeddingEnabled(false)
        await refreshState()
        return
      }
      if (isCached) {
        setToolEmbeddingEnabled(true)
        await refreshState()
        return
      }
      await handleDownloadAndEnable()
    },
    [handleDownloadAndEnable, isCached, refreshState]
  )

  const handleClearCache = useCallback(async () => {
    setClearing(true)
    try {
      const removed = await clearToolEmbeddingStorage()
      setToolEmbeddingEnabled(false)
      setPhase('idle')
      setPercent(undefined)
      await refreshState()
      if (removed > 0) {
        notify.success((t('gitAgent.toolEmbeddingClearSuccess') || 'Cleared Tool Embedding cache ({count} files removed).').replace('{count}', String(removed)))
      } else {
        notify.info(t('gitAgent.toolEmbeddingClearEmpty') || 'No cached Tool Embedding weights found.')
      }
    } finally {
      setClearing(false)
    }
  }, [notify, refreshState, t])

  let statusBadge: React.ReactNode = null
  if (effectivePhase === 'downloading') {
    statusBadge = (
      <Badge size="mini" tone="accent" loading>
        {(t('gitAgent.toolEmbeddingStatusDownloading') || '{percent}%').replace('{percent}', String(effectivePercent ?? 0))}
      </Badge>
    )
  } else if (effectivePhase === 'preparing') {
    statusBadge = (
      <Badge size="mini" tone="accent" loading>
        {t('gitAgent.toolEmbeddingStatusPreparing') || 'Preparing...'}
      </Badge>
    )
  } else if (enabled && isCached) {
    statusBadge = (
      <Badge size="mini" tone="ok" className="gap-1">
        <LuCheck className="size-2.5" aria-hidden="true" />
        {t('gitAgent.toolEmbeddingStatusReady') || 'Ready'}
      </Badge>
    )
  } else if (effectivePhase === 'failed') {
    statusBadge = (
      <Badge size="mini" tone="fail" className="gap-1">
        <LuTriangleAlert className="size-2.5" aria-hidden="true" />
        {t('gitAgent.toolEmbeddingStatusDisabledFallback') || 'Failed'}
      </Badge>
    )
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.toolEmbeddingTitle') || 'Tool Semantic Retrieval'}
      description={t('gitAgent.toolEmbeddingShortDesc') || 'Local multilingual vector recall for tool selection.'}
      titleAction={
        <div className="flex items-center gap-2">
          {statusBadge}
          <SwitchToggle
            size="sm"
            checked={enabled}
            disabled={isBusy || clearing}
            aria-label={t('gitAgent.toolEmbeddingEnableLabel') || 'Enable semantic tool retrieval'}
            onCheckedChange={(checked) => {
              void handleToggle(checked)
            }}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-2.5 text-xs">
        <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-12">
          <div className="min-w-0 md:col-span-6">
            <label htmlFor="tool-embedding-mirror-url" className="text-xs font-semibold text-ink">
              {TOOL_EMBEDDING_MODEL_SPEC.name}
            </label>
            <p className="mt-0.5 text-xs text-ink-soft leading-relaxed">{t('gitAgent.toolEmbeddingMirrorLabel') || 'HF mirror (optional)'}</p>
          </div>
          <div className="w-full min-w-0 md:col-span-6 md:ml-auto md:max-w-[340px]">
            <TextInput
              id="tool-embedding-mirror-url"
              fullWidth
              value={mirrorUrl}
              onChange={(e) => setMirrorUrl(e.target.value)}
              onBlur={() => setToolEmbeddingMirrorUrl(mirrorUrl)}
              placeholder={t('gitAgent.toolEmbeddingMirrorPlaceholder') || 'HF mirror URL (optional)'}
              disabled={isBusy}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-ink-soft">
            {checking ? (
              <Spinner className="size-3" />
            ) : (
              <span>
                {(t('gitAgent.toolEmbeddingCacheInfo') || '{count} cached files · {size}')
                  .replace('{count}', String(cacheInfo.fileCount))
                  .replace('{size}', formatBytes(cacheInfo.bytes))}
              </span>
            )}
            <button
              type="button"
              onClick={() => void refreshState()}
              disabled={checking || isBusy}
              className="inline-flex size-5 items-center justify-center rounded hover:bg-panel text-ink-soft hover:text-ink cursor-pointer"
              aria-label={t('gitAgent.storageRefresh') || 'Refresh'}
            >
              <LuRefreshCw className="size-3" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(isCached || cacheInfo.fileCount > 0) && (
              <Button type="button" variant="ghost" size="sm" disabled={isBusy || clearing} onClick={() => void handleClearCache()}>
                <LuTrash2 aria-hidden="true" />
                {t('gitAgent.toolEmbeddingClearBtn') || 'Clear Cache'}
              </Button>
            )}
            {(!isCached || !enabled) && (
              <Button
                type="button"
                variant="accent"
                size="sm"
                disabled={isBusy || clearing}
                onClick={() => {
                  if (isCached) {
                    void handleToggle(true)
                  } else {
                    void handleDownloadAndEnable()
                  }
                }}
              >
                <LuDownload aria-hidden="true" />
                {isCached ? t('gitAgent.toolEmbeddingEnableCachedBtn') || 'Enable' : t('gitAgent.toolEmbeddingDownloadBtn') || 'Download (~98 MB)'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </SettingsSectionCard>
  )
}
