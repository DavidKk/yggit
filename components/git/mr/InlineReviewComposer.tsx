'use client'

import { useEffect, useState } from 'react'
import { LuLoaderCircle, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, MarkdownComposer } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isConfigUsableForReviewAi, polishReviewCommentWithAi, ReviewCommentAiUnconfiguredError } from '@/lib/agent/review-comment-ai'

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
 * Markdown MR/PR review composer layered over shared `MarkdownComposer`:
 * handles AI comment polish, MR write auth re-auth prompts, quoted general fallback, and submission.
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

  useEffect(() => {
    setValue(initialValue)
    setError(null)
    setNeedsReauth(false)
    setCanFallbackGeneral(false)
    setIsEditing(autoFocus || !initialValue.trim())
  }, [autoFocus, initialValue])

  const activeProfile = agent?.profiles.find((p) => p.id === agent.activeProfileId)
  const aiReady = Boolean(agent && isConfigUsableForReviewAi(agent.config, agent.modelFilter))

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

  const polishLabel = polishing ? t('git.mr.aiPolishing') : t('git.mr.aiPolishBtn')

  return (
    <MarkdownComposer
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
      autoFocus={autoFocus}
      isEditing={isEditing}
      onEditingChange={setIsEditing}
      locked={submitting || polishing}
      sanitizePreview
      previewBreaks
      compactPreview
      height={compact ? 180 : 220}
      className={className}
      onSubmitShortcut={() => void handleSubmit()}
      onEscape={onCancel}
      wrapperProps={
        {
          'data-mr-review-interactive': 'true',
          onMouseDown: (e) => e.stopPropagation(),
        } as React.HTMLAttributes<HTMLDivElement>
      }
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
              <Button type="button" size="mini" variant="plain" disabled={submitting || polishing} aria-label={t('common.cancel')} tooltip={t('common.cancel')} onClick={onCancel}>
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
  )
}
