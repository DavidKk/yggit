'use client'

import { marked } from 'marked'
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LuExternalLink, LuFileCode, LuFileText, LuFileX2, LuFilm, LuImageOff, LuLoaderCircle, LuMusic } from 'react-icons/lu'

import { type FileChangeMarkers, LoadMoreSegmentBar } from '@/components/git/diff/DiffViewHelpers'
import type { GitFileKind } from '@/components/git/fileKind'
import { renderMarkdownWithHighlight } from '@/components/git/gitHighlight'
import { GitHighlightedCode } from '@/components/git/GitHighlightedCode'
import { markdownBody } from '@/components/git/markdown'
import { installTableResizers } from '@/components/git/markdownTableResizer'
import type { MrCodeReviewBridge } from '@/components/git/mr/GitPaneReviewSlot'
import { useGitBlame } from '@/components/git/useGitBlame'
import { formatByteSize, useGitBlobSource, useResolvedMarkdownHtml } from '@/components/git/useGitBlobSource'
import { useT } from '@/components/i18n/LocaleProvider'
import { EmptyState, ScrollArea } from '@/components/sk'
import { MarkdownFrontmatterBlock } from '@/components/sk/MarkdownFrontmatterBlock'
import { useThemeMode } from '@/components/theme/ThemeProvider'
import { splitMarkdownFrontmatter } from '@/lib/markdown-frontmatter'
import { cn } from '@/lib/utils'

export type GitFilePane = 'code' | 'preview'

type Props = {
  kind: GitFileKind
  repo: string
  hash: string
  path: string
  worktreeScope?: 'unstaged' | 'staged'
  content?: string
  missing?: boolean
  binary?: boolean
  truncated?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  /** For svg / markdown: preview vs source. Owned by the parent header. */
  pane?: GitFilePane
  searchNeedle?: string
  activeLineIndex?: number
  changeMarkers?: FileChangeMarkers
  mrReview?: MrCodeReviewBridge | null
}

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, color-mix(in oklab, var(--ink) 8%, transparent) 25%, transparent 25%), linear-gradient(-45deg, color-mix(in oklab, var(--ink) 8%, transparent) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, color-mix(in oklab, var(--ink) 8%, transparent) 75%), linear-gradient(-45deg, transparent 75%, color-mix(in oklab, var(--ink) 8%, transparent) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
}

function fileBaseName(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx >= 0 ? path.slice(idx + 1) : path
}

function MediaLoadingSpinner() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6" aria-busy="true">
      <LuLoaderCircle className="size-6 animate-spin text-ink-soft/60" aria-hidden="true" />
    </div>
  )
}

function MediaMetaBar({ src, dimensions, byteLength }: { src: string; dimensions?: { width: number; height: number } | null; byteLength?: number }) {
  const t = useT()
  const sizeText = formatByteSize(byteLength)
  const dimText = dimensions && dimensions.width > 0 && dimensions.height > 0 ? `${dimensions.width} × ${dimensions.height}` : null
  const summary = [dimText, sizeText].filter(Boolean).join(' · ')

  return (
    <div className="flex items-center justify-center gap-2 text-[11px] text-ink-soft">
      {summary ? <span className="font-mono tabular-nums">{summary}</span> : null}
      {src ? (
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-soft transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink"
          title={t('git.project.openInNewTab')}
        >
          <LuExternalLink className="size-3" aria-hidden="true" />
          <span>{t('git.project.openInNewTab')}</span>
        </a>
      ) : null}
    </div>
  )
}

function ImagePreview({ repo, hash, path, worktreeScope }: { repo: string; hash: string; path: string; worktreeScope?: 'unstaged' | 'staged' }) {
  const t = useT()
  const { src, loading, failed: blobFailed, byteLength } = useGitBlobSource({ repo, hash, path, scope: worktreeScope })
  const [decodeFailed, setDecodeFailed] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    setDecodeFailed(false)
    setDimensions(null)
  }, [src])

  if (blobFailed || decodeFailed) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuImageOff className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.imageFailed')}
        message={t('git.preview.imageFailedMsg')}
      />
    )
  }

  if (loading || !src) {
    return <MediaLoadingSpinner />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-4">
      <div className="inline-flex max-h-full max-w-full items-center justify-center rounded-md border border-line p-2" style={CHECKERBOARD_STYLE}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={path}
          className="max-h-[min(70vh,720px)] max-w-full object-contain"
          onLoad={(e) => setDimensions({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setDecodeFailed(true)}
        />
      </div>
      <MediaMetaBar src={src} dimensions={dimensions} byteLength={byteLength} />
    </div>
  )
}

function SvgPreview({
  content,
  truncated,
  repo,
  hash,
  path,
  worktreeScope,
}: {
  content?: string
  truncated?: boolean
  repo: string
  hash: string
  path: string
  worktreeScope?: 'unstaged' | 'staged'
}) {
  const t = useT()
  const useFullBlobFetch = !content || Boolean(truncated)
  const {
    src: fetchedSrc,
    loading,
    failed: blobFailed,
    byteLength: fetchedBytes,
  } = useGitBlobSource({
    repo,
    hash,
    path,
    scope: worktreeScope,
    enabled: useFullBlobFetch,
  })

  const [inlineState, setInlineState] = useState<{ src: string; byteLength: number } | null>(null)
  const [decodeFailed, setDecodeFailed] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    if (useFullBlobFetch || !content) {
      setInlineState(null)
      return
    }
    const blob = new Blob([content], { type: 'image/svg+xml;charset=utf-8' })
    const objectUrl = URL.createObjectURL(blob)
    setInlineState({ src: objectUrl, byteLength: blob.size })
    return () => {
      URL.revokeObjectURL(objectUrl)
    }
  }, [content, useFullBlobFetch])

  const src = useFullBlobFetch ? fetchedSrc : inlineState?.src || ''
  const byteLength = useFullBlobFetch ? fetchedBytes : inlineState?.byteLength

  useEffect(() => {
    setDecodeFailed(false)
    setDimensions(null)
  }, [src])

  if ((useFullBlobFetch && blobFailed) || decodeFailed) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuImageOff className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.imageFailed')}
        message={t('git.preview.imageFailedMsg')}
      />
    )
  }

  if ((useFullBlobFetch && loading) || !src) {
    return <MediaLoadingSpinner />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-6">
      <div className="inline-flex max-h-full max-w-full items-center justify-center rounded-md border border-line p-3" style={CHECKERBOARD_STYLE}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={path}
          className="max-h-[min(70vh,720px)] max-w-full object-contain"
          onLoad={(e) => setDimensions({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setDecodeFailed(true)}
        />
      </div>
      <MediaMetaBar src={src} dimensions={dimensions} byteLength={byteLength} />
    </div>
  )
}

function VideoPreview({ repo, hash, path, worktreeScope }: { repo: string; hash: string; path: string; worktreeScope?: 'unstaged' | 'staged' }) {
  const t = useT()
  const { src, loading, failed: blobFailed, byteLength } = useGitBlobSource({ repo, hash, path, scope: worktreeScope })
  const [mediaFailed, setMediaFailed] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    setMediaFailed(false)
    setDimensions(null)
  }, [src])

  if (blobFailed || mediaFailed) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuFilm className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.cannotPreview')}
        message={fileBaseName(path)}
      />
    )
  }

  if (loading || !src) {
    return <MediaLoadingSpinner />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-4">
      <video
        src={src}
        controls
        playsInline
        preload="metadata"
        aria-label={path}
        className="max-h-[min(72vh,720px)] max-w-full rounded-md border border-line bg-black/90"
        onLoadedMetadata={(e) => setDimensions({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
        onError={() => setMediaFailed(true)}
      />
      <MediaMetaBar src={src} dimensions={dimensions} byteLength={byteLength} />
    </div>
  )
}

function AudioPreview({ repo, hash, path, worktreeScope }: { repo: string; hash: string; path: string; worktreeScope?: 'unstaged' | 'staged' }) {
  const t = useT()
  const { src, loading, failed: blobFailed, byteLength } = useGitBlobSource({ repo, hash, path, scope: worktreeScope })
  const [mediaFailed, setMediaFailed] = useState(false)

  useEffect(() => {
    setMediaFailed(false)
  }, [src])

  if (blobFailed || mediaFailed) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuMusic className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.cannotPreview')}
        message={fileBaseName(path)}
      />
    )
  }

  if (loading || !src) {
    return <MediaLoadingSpinner />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-auto p-6">
      <div className="flex w-full max-w-md flex-col gap-3 rounded-lg border border-line bg-paper p-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] text-ink-soft">
            <LuMusic className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink" title={path}>
            {fileBaseName(path)}
          </span>
        </div>
        <audio src={src} controls preload="metadata" aria-label={path} className="w-full" onError={() => setMediaFailed(true)} />
      </div>
      <MediaMetaBar src={src} byteLength={byteLength} />
    </div>
  )
}

function PdfPreview({ repo, hash, path, worktreeScope }: { repo: string; hash: string; path: string; worktreeScope?: 'unstaged' | 'staged' }) {
  const t = useT()
  const { src, loading, failed, byteLength } = useGitBlobSource({ repo, hash, path, scope: worktreeScope })

  if (failed) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuFileText className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.cannotPreview')}
        message={fileBaseName(path)}
      />
    )
  }

  if (loading || !src) {
    return <MediaLoadingSpinner />
  }

  const sizeText = formatByteSize(byteLength)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11px] text-ink-soft">
        <span className="min-w-0 truncate font-mono" title={path}>
          {fileBaseName(path)}
          {sizeText ? ` · ${sizeText}` : ''}
        </span>
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-ink-soft transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink"
          title={t('git.project.openInNewTab')}
        >
          <LuExternalLink className="size-3" aria-hidden="true" />
          <span>{t('git.project.openInNewTab')}</span>
        </a>
      </div>
      <iframe title={path} src={src} className="min-h-0 w-full flex-1 border-0 bg-paper" />
    </div>
  )
}

function MarkdownPreview({ content, repo, hash, path, worktreeScope }: { content: string; repo: string; hash: string; path: string; worktreeScope?: 'unstaged' | 'staged' }) {
  const theme = useThemeMode()
  const containerRef = useRef<HTMLDivElement>(null)
  const { frontmatter, body } = useMemo(() => splitMarkdownFrontmatter(content), [content])
  const [html, setHtml] = useState<string>(() => {
    if (!body.trim()) return ''
    try {
      marked.setOptions({ gfm: true, breaks: false })
      const parsed = marked.parse(body, { async: false })
      return typeof parsed === 'string' ? parsed : ''
    } catch {
      return ''
    }
  })

  useEffect(() => {
    if (!body.trim()) {
      setHtml('')
      return
    }
    let cancelled = false
    void renderMarkdownWithHighlight(body, theme)
      .then((rendered: string) => {
        if (!cancelled) setHtml(rendered)
      })
      .catch(() => {
        if (!cancelled) {
          try {
            marked.setOptions({ gfm: true, breaks: false })
            const parsed = marked.parse(body, { async: false })
            if (typeof parsed === 'string') setHtml(parsed)
          } catch {
            // Keep existing html
          }
        }
      })
    return () => {
      cancelled = true
    }
  }, [body, theme])

  const resolvedHtml = useResolvedMarkdownHtml({ html, repo, hash, filePath: path, scope: worktreeScope })

  useLayoutEffect(() => {
    if (!containerRef.current) return
    return installTableResizers(containerRef.current)
  }, [resolvedHtml])

  return (
    <div className="mx-auto w-full max-w-[1100px] px-8 py-7 pb-[calc(100vh-140px)] font-sans">
      <MarkdownFrontmatterBlock entries={frontmatter} variant="card" />
      {body.trim() ? <article ref={containerRef} className={cn(markdownBody)} dangerouslySetInnerHTML={{ __html: resolvedHtml }} /> : null}
    </div>
  )
}

export function GitFilePreview({
  kind,
  repo,
  hash,
  path,
  worktreeScope,
  content,
  missing,
  binary,
  truncated,
  loadingMore,
  onLoadMore,
  pane = 'preview',
  searchNeedle,
  activeLineIndex,
  changeMarkers,
  mrReview,
}: Props) {
  const t = useT()
  const blameMap = useGitBlame(repo, path, hash)
  if (missing) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuFileX2 className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.fileGone')}
        message={t('git.preview.fileGoneMsg')}
      />
    )
  }

  if (kind === 'image') {
    return <ImagePreview repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
  }

  if (kind === 'video') {
    return <VideoPreview repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
  }

  if (kind === 'audio') {
    return <AudioPreview repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
  }

  if (kind === 'pdf') {
    return <PdfPreview repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
  }

  if (kind === 'svg' || kind === 'markdown') {
    const source = content || ''
    return (
      <ScrollArea className="min-h-0 flex-1" indicator="both" reserveGutter={false}>
        {pane === 'preview' ? (
          kind === 'svg' ? (
            <SvgPreview content={source || undefined} truncated={truncated} repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
          ) : (
            <MarkdownPreview content={source} repo={repo} hash={hash} path={path} worktreeScope={worktreeScope} />
          )
        ) : (
          <GitHighlightedCode
            content={source}
            path={path}
            searchNeedle={searchNeedle}
            activeIndex={activeLineIndex}
            blameMap={blameMap}
            changeMarkers={changeMarkers}
            repoId={repo}
            mrReview={mrReview}
          />
        )}
        {truncated && pane === 'code' ? (
          onLoadMore ? (
            <LoadMoreSegmentBar content={source} loadingMore={loadingMore} onLoadMore={onLoadMore} />
          ) : (
            <p className="m-0 px-3 py-2 font-sans text-xs text-ink-soft">{t('git.preview.truncated')}</p>
          )
        ) : null}
      </ScrollArea>
    )
  }

  if (kind === 'binary' || binary) {
    return (
      <EmptyState
        density="panel"
        className="flex-1 h-full min-h-0"
        icon={<LuFileCode className="size-8 stroke-[1.5] text-ink-soft/40" aria-hidden="true" />}
        title={t('git.preview.cannotPreview')}
        message={t('git.preview.binary')}
      />
    )
  }

  return (
    <ScrollArea className="min-h-0 flex-1" indicator="both" reserveGutter={false}>
      <GitHighlightedCode
        content={content || ''}
        path={path}
        searchNeedle={searchNeedle}
        activeIndex={activeLineIndex}
        blameMap={blameMap}
        changeMarkers={changeMarkers}
        repoId={repo}
        mrReview={mrReview}
      />
      {truncated ? (
        onLoadMore ? (
          <LoadMoreSegmentBar content={content} loadingMore={loadingMore} onLoadMore={onLoadMore} />
        ) : (
          <p className="m-0 px-3 py-2 font-sans text-xs text-ink-soft">{t('git.preview.truncated')}</p>
        )
      ) : null}
    </ScrollArea>
  )
}
