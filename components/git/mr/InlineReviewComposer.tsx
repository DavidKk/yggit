'use client'

import type { OnMount } from '@monaco-editor/react'
import { type FocusEvent, type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from 'react'
import { LuLoaderCircle, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, CodeEditor } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isConfigUsableForReviewAi, polishReviewCommentWithAi, ReviewCommentAiUnconfiguredError } from '@/lib/agent/review-comment-ai'
import { type MarkdownCursorPosition, resolvePreviewDomClickToMarkdownPosition } from '@/lib/git/markdown-click-locator'
import { cn } from '@/lib/utils'

interface Props {
  title?: string
  placeholder: string
  submitLabel?: string
  initialValue?: string
  autoFocus?: boolean
  onCancel?: () => void
  onSubmit: (body: string) => Promise<void> | void
  onPostQuotedGeneral?: (body: string) => Promise<void> | void
  compact?: boolean
  mode?: 'inline' | 'reply' | 'general'
  repo?: string
  className?: string
}

/**
 * Markdown MR/PR review composer built on CodeEditor (Monaco + compact Markdown Preview):
 * blurs to rendered compact preview, clicks preview back to raw Markdown source scrolled to the
 * clicked phrase/line, provides an icon-only Agent polish button in right toolbar, and submits from footer.
 */
export function InlineReviewComposer({
  title,
  placeholder,
  submitLabel,
  initialValue = '',
  autoFocus = true,
  onCancel,
  onSubmit,
  onPostQuotedGeneral,
  compact = false,
  mode = 'inline',
  repo,
  className,
}: Props) {
  const t = useT()
  const agent = useOptionalAgent()
  const [value, setValue] = useState(initialValue)
  const [isEditing, setIsEditing] = useState(() => autoFocus || !initialValue.trim())
  const [submitting, setSubmitting] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needsReauth, setNeedsReauth] = useState(false)
  const [canFallbackGeneral, setCanFallbackGeneral] = useState(false)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null)
  const pendingFocusRef = useRef(autoFocus)
  const pendingCursorRef = useRef<MarkdownCursorPosition | null>(null)
  const submitRef = useRef<() => void>(() => {})
  const cancelRef = useRef<(() => void) | undefined>(onCancel)

  cancelRef.current = onCancel

  useEffect(() => {
    setValue(initialValue)
    setError(null)
    setNeedsReauth(false)
    setCanFallbackGeneral(false)
    setIsEditing(autoFocus || !initialValue.trim())
    pendingFocusRef.current = autoFocus
    pendingCursorRef.current = null
  }, [autoFocus, initialValue])

  const activeProfile = agent?.profiles.find((p) => p.id === agent.activeProfileId)
  const aiReady = Boolean(agent && isConfigUsableForReviewAi(agent.config, agent.modelFilter))
  const showPreview = !isEditing && Boolean(value.trim())

  useEffect(() => {
    if (showPreview) {
      // Unmounting Monaco when Preview mounts invalidates the previous instance ref
      editorRef.current = null
      return
    }
    if (!pendingFocusRef.current) return
    if (editorRef.current) {
      const target = pendingCursorRef.current
      pendingCursorRef.current = null
      pendingFocusRef.current = false
      if (target) {
        editorRef.current.setPosition(target)
        editorRef.current.revealPositionInCenter(target)
      }
      editorRef.current.focus()
      return
    }
    const fallbackInput = wrapperRef.current?.querySelector('textarea')
    if (fallbackInput) {
      fallbackInput.focus()
    }
  }, [showPreview])

  const enterEditModeFromPreview = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (polishing || submitting) return

    // Preserve Preview selection when the user dragged across rendered text to copy
    if ('clientX' in event) {
      const sel = typeof window !== 'undefined' ? window.getSelection() : null
      if (sel && !sel.isCollapsed && sel.toString().length > 0) return

      pendingCursorRef.current = resolvePreviewDomClickToMarkdownPosition({
        source: value,
        previewContainer: event.currentTarget,
        clientX: event.clientX,
        clientY: event.clientY,
        target: event.target,
      })
    } else {
      pendingCursorRef.current = null
    }

    pendingFocusRef.current = true
    setIsEditing(true)
  }

  const handleContainerBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (polishing || submitting) return
    const nextTarget = e.relatedTarget as Node | null
    if (nextTarget && wrapperRef.current?.contains(nextTarget)) return
    if (value.trim()) {
      setIsEditing(false)
    }
  }

  const handleSubmit = async () => {
    const trimmed = value.trim()
    if (!trimmed || submitting || polishing) return
    setSubmitting(true)
    setError(null)
    setNeedsReauth(false)
    setCanFallbackGeneral(false)
    try {
      await onSubmit(trimmed)
      setValue('')
      setIsEditing(true)
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('git.mr.commentPostFailed')
      const flag = Boolean((err as { needsReauth?: boolean })?.needsReauth) || /只读权限|唯讀權限|read-only|re-authorize|重新授权|重新授權|401|403/i.test(msg)
      const posFallback = Boolean((err as { canFallbackGeneral?: boolean })?.canFallbackGeneral) || /Diff 范围内|Diff 範圍內|diff range|line_code/i.test(msg)
      setError(msg)
      setNeedsReauth(flag)
      setCanFallbackGeneral(posFallback)
    } finally {
      setSubmitting(false)
    }
  }

  const handlePostQuotedGeneral = async () => {
    const trimmed = value.trim()
    if (!trimmed || !onPostQuotedGeneral || submitting || polishing) return
    setSubmitting(true)
    setError(null)
    setCanFallbackGeneral(false)
    try {
      await onPostQuotedGeneral(trimmed)
      setValue('')
      setIsEditing(true)
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('git.mr.commentPostFailed')
      const flag = Boolean((err as { needsReauth?: boolean })?.needsReauth) || /只读权限|唯讀權限|read-only|re-authorize|重新授权|重新授權|401|403/i.test(msg)
      setError(msg)
      setNeedsReauth(flag)
    } finally {
      setSubmitting(false)
    }
  }

  submitRef.current = () => {
    void handleSubmit()
  }

  const handlePolish = async () => {
    const trimmed = value.trim()
    if (!trimmed || polishing || submitting) return
    if (!agent || !aiReady) {
      setError(t('git.mr.aiPolishUnconfigured'))
      return
    }
    setPolishing(true)
    setError(null)
    try {
      const polished = await polishReviewCommentWithAi({
        draft: trimmed,
        locationLabel: title,
        mode,
        repo,
        config: agent.config,
        profileId: activeProfile?.id || agent.activeProfileId,
        profileName: activeProfile?.name,
        redactionOptions: agent.redactionOptions,
        modelFilter: agent.modelFilter,
      })
      setValue(polished)
    } catch (err) {
      if (err instanceof ReviewCommentAiUnconfiguredError) {
        setError(t('git.mr.aiPolishUnconfigured'))
      } else {
        setError(err instanceof Error ? err.message : t('git.mr.aiPolishFailed'))
      }
    } finally {
      setPolishing(false)
    }
  }

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor
    const targetCursor = pendingCursorRef.current
    if (targetCursor) {
      pendingCursorRef.current = null
      editor.setPosition(targetCursor)
      editor.revealPositionInCenter(targetCursor)
    }
    if (pendingFocusRef.current || autoFocus) {
      pendingFocusRef.current = false
      editor.focus()
    }
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      submitRef.current()
    })
    editor.addCommand(monaco.KeyCode.Escape, () => {
      cancelRef.current?.()
    })
  }

  const polishLabel = polishing ? t('git.mr.aiPolishing') : t('git.mr.aiPolishBtn')

  return (
    <div ref={wrapperRef} data-mr-review-interactive="true" onMouseDown={(e) => e.stopPropagation()} className={cn('w-full', className)}>
      <CodeEditor
        language="markdown"
        lineNumbers="off"
        editorLabel={title || 'Markdown'}
        languageLabel={title ? 'Markdown' : ''}
        value={value}
        onChange={(next) => {
          setValue(next)
          if (error) {
            setError(null)
            setNeedsReauth(false)
            setCanFallbackGeneral(false)
          }
        }}
        placeholder={placeholder}
        disabled={submitting || polishing}
        allowWordWrapToggle={false}
        showViewModeTabs={false}
        copyable={false}
        clearable={false}
        viewMode={showPreview ? 'preview' : 'source'}
        sanitizePreview
        previewBreaks
        compactPreview
        previewHint={t('git.mr.editorPreviewClickHint')}
        onPreviewClick={enterEditModeFromPreview}
        onBlur={handleContainerBlur}
        onEditorMount={handleEditorMount}
        height={compact ? 180 : 220}
        className="shadow-xs"
        headerActions={
          <>
            <Button
              type="button"
              size="mini"
              variant="plain"
              disabled={!value.trim() || polishing || submitting}
              aria-label={polishLabel}
              tooltip={polishLabel}
              onClick={() => void handlePolish()}
              className="text-accent hover:enabled:text-accent disabled:text-accent disabled:opacity-65"
            >
              {polishing ? <LuLoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <LuSparkles className="size-3.5" aria-hidden="true" />}
            </Button>

            {onCancel ? (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-line" aria-hidden="true" />
                <Button
                  type="button"
                  size="mini"
                  variant="plain"
                  disabled={submitting || polishing}
                  aria-label={t('common.cancel')}
                  tooltip={t('common.cancel')}
                  onClick={onCancel}
                >
                  <LuX className="size-3.5" aria-hidden="true" />
                </Button>
              </>
            ) : null}
          </>
        }
        footerContent={
          <>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {error ? (
                <>
                  <span role="alert" className="min-w-0 whitespace-normal break-words text-[11px] leading-snug text-fail">
                    {error}
                  </span>
                  {needsReauth ? (
                    <Button type="button" size="xs" variant="outline-accent" onClick={() => window.dispatchEvent(new CustomEvent('yggit:open_mr_auth', { detail: { repo } }))}>
                      {t('git.mr.upgradeWriteAuthBtn')}
                    </Button>
                  ) : null}
                  {canFallbackGeneral && onPostQuotedGeneral ? (
                    <Button type="button" size="xs" variant="outline-accent" disabled={submitting} onClick={() => void handlePostQuotedGeneral()}>
                      {t('git.mr.quoteAndPostGeneralBtn')}
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button variant="accent" size="xs" type="button" disabled={submitting || polishing || !value.trim()} onClick={() => void handleSubmit()}>
                {submitting ? t('git.mr.sendingComment') : submitLabel || t('git.mr.sendCommentAction')}
              </Button>
            </div>
          </>
        }
      />
    </div>
  )
}
