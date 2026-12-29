'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  LuCheck,
  LuChevronLeft,
  LuChevronRight,
  LuCopy,
  LuDownload,
  LuFileCode,
  LuFolder,
  LuFolderCheck,
  LuFolderGit2,
  LuFolderOpen,
  LuFolderSync,
  LuGitCommitHorizontal,
  LuHardDrive,
  LuHouse,
  LuMonitor,
  LuMousePointer2,
  LuSearch,
  LuShieldCheck,
} from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Tooltip } from '@/components/sk'
import { copyToClipboard } from '@/lib/clipboard'
import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import { type GitShareViewMode, parseGitShareViewMode, parseRepoSlug } from '@/lib/git/resolver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'

export interface SharedLinkTargetInfo {
  repoName: string
  repoKey?: string
  remoteUrl?: string
  commitHash?: string
  filePath?: string
  viewMode?: GitShareViewMode
  markedLines?: string
}

/** Parse the active browser URL into concise target context for onboarding guides. */
export function extractSharedLinkTargetFromLocation(): SharedLinkTargetInfo | null {
  if (typeof window === 'undefined') return null
  const parts = stripLocalPrefix(window.location.pathname).split('/').filter(Boolean)
  if (parts[0] !== 'git' || parts.length <= 1) return null
  const params = new URLSearchParams(window.location.search)
  const parsed = parseRepoSlug(parts.slice(1), params.get('remote') || undefined)
  if (!parsed) return null
  const repoName = parsed.repo || parsed.repoKey.split('/').filter(Boolean).pop() || ''
  if (!repoName || repoName.startsWith('l_')) return null
  const markedLines = serializeLineMarks(parseLineMarks(params.get('lines'), window.location.hash)) || undefined
  return {
    repoName,
    repoKey: parsed.repoKey,
    remoteUrl: parsed.remoteUrl,
    commitHash: parsed.resourceType === 'commit' ? parsed.resourceId : undefined,
    filePath: params.get('file')?.trim() || undefined,
    viewMode: parseGitShareViewMode(params.get('view')),
    markedLines,
  }
}

interface EdgeFolderPickerDemoProps {
  /** Target repository name extracted from the shared URL (falls back to generic label). */
  targetRepoName?: string
  /** Optional commit hash from the shared URL to preview in the final step. */
  commitHash?: string
  /** Optional file path from the shared URL to preview in the final step. */
  filePath?: string
  /** Optional remote clone URL for the fallback copy-command strip. */
  remoteUrl?: string
  /** Override the primary CTA label shown inside step 1 (e.g. "Add Local" vs "Re-authorize"). */
  actionLabel?: string
  /** Compact variant used inside `EdgeHandleReauthModal`. */
  compact?: boolean
  /** Larger hero variant used in the split-screen empty/reauth page. */
  hero?: boolean
  /** Re-authorization variant: Step 1 highlights clicking the Re-authorize button. */
  isReauth?: boolean
  className?: string
}

type DemoPhase = 0 | 1 | 2
type DemoSubPhase = 'move' | 'click' | 'done'

const STEP_DURATION_MS = 2600
const CLICK_AT_MS = 900
const DONE_AT_MS = 1550

/** Expanding accent ripple shown right at the click point during each step's click beat. */
function ClickRipple({ active, hero }: { active: boolean; hero?: boolean }) {
  if (!active) return null
  return (
    <span
      aria-hidden="true"
      className={cn('pointer-events-none absolute rounded-full border-2 border-accent/70 bg-accent/15 animate-ping', hero ? '-top-2.5 -left-2.5 size-9' : '-top-2 -left-2 size-7')}
    />
  )
}

/**
 * Pure code-drawn, theme-aware, i18n-native looping micro-animation that shows the complete
 * 3-step onboarding flow without requiring manual tab switches:
 *   1) Click the action button ("Add Local" / "Re-authorize" / "Select workspace or <repo>")
 *   2) Select the workspace root folder in the directory picker
 *   3) Confirm "Allow" in the browser permission prompt -> ready at the shared commit/diff
 */
export function EdgeFolderPickerDemo({
  targetRepoName,
  commitHash,
  filePath,
  remoteUrl,
  actionLabel,
  compact = false,
  hero = false,
  isReauth = false,
  className,
}: EdgeFolderPickerDemoProps) {
  const t = useT()
  const notify = useNotification()
  const [phase, setPhase] = useState<DemoPhase>(0)
  const [sub, setSub] = useState<DemoSubPhase>('move')
  const [rewinding, setRewinding] = useState(false)
  const [copiedClone, setCopiedClone] = useState(false)

  const hasExplicitRepo = Boolean(targetRepoName?.trim() && !targetRepoName.trim().startsWith('edge_'))
  const repoLabel = useMemo(() => {
    const clean = (targetRepoName || '').trim().replace(/\.git$/i, '')
    if (!clean || clean.startsWith('edge_')) return 'my-repo'
    return clean
  }, [targetRepoName])

  const shortHash = commitHash ? commitHash.slice(0, 7) : ''
  const fileName = filePath ? filePath.split('/').filter(Boolean).pop() || filePath : ''
  const cloneCmd = remoteUrl ? `git clone ${remoteUrl}` : ''

  const demoButtonLabel =
    actionLabel ||
    (isReauth
      ? t('git.project.reauthorizeLocal') || 'Re-authorize'
      : hasExplicitRepo
        ? t('git.page.guidePickWorkspaceOrRepo', { repo: repoLabel }) || `Select workspace or ${repoLabel}`
        : t('git.project.addLocal') || 'Add local')

  // Continuous self-playing loop (respects prefers-reduced-motion by resting on step 2 highlighted).
  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPhase(1)
      setSub('done')
      return
    }

    let clickTimer = 0
    let doneTimer = 0
    let currentPhase: DemoPhase = 0

    const scheduleBeats = () => {
      setSub('move')
      clickTimer = window.setTimeout(() => {
        setRewinding(false)
        setSub('click')
      }, CLICK_AT_MS)
      doneTimer = window.setTimeout(() => setSub('done'), DONE_AT_MS)
    }

    scheduleBeats()
    const cycleTimer = window.setInterval(() => {
      const prev = currentPhase
      const next = ((prev + 1) % 3) as DemoPhase
      currentPhase = next
      setRewinding(prev === 2 && next === 0)
      setPhase(next)
      scheduleBeats()
    }, STEP_DURATION_MS)

    return () => {
      window.clearTimeout(clickTimer)
      window.clearTimeout(doneTimer)
      window.clearInterval(cycleTimer)
    }
  }, [])

  const captions: [string, string, string] = [
    t('git.page.guideStepClickBtn', { button: demoButtonLabel }) || `Click "${demoButtonLabel}"`,
    t('git.page.guideStepSelectFolder') || 'Select workspace folder',
    t('git.page.guideStepConfirmAllow') || 'Click browser "Allow"',
  ]

  const isPressed = sub === 'click'
  const isActivated = sub === 'click' || sub === 'done'

  const handleCopyClone = async () => {
    if (!cloneCmd) return
    const ok = await copyToClipboard(cloneCmd)
    if (!ok) {
      notify.error(t('common.copyFailed') || 'Copy failed')
      return
    }
    setCopiedClone(true)
    notify.success(t('common.copied') || 'Copied')
    window.setTimeout(() => setCopiedClone(false), 1800)
  }

  return (
    <div
      data-testid="edge-folder-picker-demo"
      data-phase={phase}
      data-subphase={sub}
      className={cn(
        'flex w-full flex-col overflow-hidden rounded-2xl border border-line bg-panel',
        hero ? 'max-w-[31rem] shadow-xl shadow-black/[0.06]' : compact ? 'max-w-full rounded-xl shadow-sm' : 'max-w-[26rem] rounded-xl shadow-md shadow-black/[0.04]',
        className
      )}
    >
      {/* Window chrome header */}
      <div className={cn('flex items-center justify-between gap-2 border-b border-line/70 bg-panel-2/60', hero ? 'px-4 py-2.5' : 'px-3 py-2')}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
            <span className={cn('rounded-full bg-line', hero ? 'size-2.5' : 'size-2')} />
            <span className={cn('rounded-full bg-line', hero ? 'size-2.5' : 'size-2')} />
            <span className={cn('rounded-full bg-line', hero ? 'size-2.5' : 'size-2')} />
          </span>
          <span className={cn('truncate font-medium text-ink-soft', hero ? 'text-xs' : 'text-[10px]')}>{t('git.page.guideDemoTitle') || 'Folder selection guide'}</span>
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/10 font-medium text-accent',
            hero ? 'px-2.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[10px]'
          )}
        >
          <LuShieldCheck className={hero ? 'size-3.5' : 'size-3'} aria-hidden="true" />
          <span>{t('git.page.guideLocalOnly') || 'Local only'}</span>
        </span>
      </div>

      {/* Animated stage: fixed exact height so switching steps never shifts card height */}
      <div className={cn('relative flex flex-col justify-center overflow-hidden bg-paper/75', hero ? 'h-[268px] p-6' : compact ? 'h-[168px] p-3.5' : 'h-[200px] p-4')}>
        {/* Step 1: Click the real action button */}
        {phase === 0 && (
          <div className="flex h-full w-full flex-col items-center justify-center animate-in fade-in duration-200" data-testid="edge-guide-scene-0">
            <div
              className={cn('flex h-full w-full flex-col items-center justify-center rounded-xl border border-dashed border-line bg-panel/75', hero ? 'gap-3 px-6' : 'gap-2 px-4')}
            >
              <span className={cn('rounded-full bg-line/80', hero ? 'h-2 w-24' : 'h-1.5 w-20')} aria-hidden="true" />
              <span className={cn('rounded-full bg-line/55', hero ? 'h-2 w-40' : 'h-1.5 w-32')} aria-hidden="true" />
              <div className={cn('relative inline-flex', hero ? 'mt-3' : 'mt-2')}>
                <span
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border font-medium shadow-xs transition-all duration-200',
                    hero ? 'px-4 py-2 text-sm' : 'gap-1.5 rounded-md px-3 py-1.5 text-xs',
                    isPressed
                      ? 'scale-95 border-accent bg-accent/25 text-accent ring-4 ring-accent/25'
                      : isActivated
                        ? 'border-accent bg-accent/18 text-accent ring-2 ring-accent/25'
                        : 'border-accent/55 bg-accent/12 text-accent'
                  )}
                >
                  {isReauth ? (
                    <LuFolderSync className={cn('shrink-0', hero ? 'size-4' : 'size-3.5')} aria-hidden="true" />
                  ) : (
                    <LuFolderGit2 className={cn('shrink-0', hero ? 'size-4' : 'size-3.5')} aria-hidden="true" />
                  )}
                  <span className={cn('truncate', hero ? 'max-w-[14rem]' : 'max-w-[12rem]')}>{demoButtonLabel}</span>
                </span>
                {/* Animated cursor gliding onto button */}
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute -right-1 -bottom-3 transition-transform duration-700 ease-out',
                    sub === 'move' ? 'translate-x-10 translate-y-6' : 'translate-x-0 translate-y-0',
                    isPressed && 'scale-90'
                  )}
                >
                  <ClickRipple active={isPressed} hero={hero} />
                  <LuMousePointer2 className={cn('relative fill-ink text-paper drop-shadow', hero ? 'size-5' : 'size-4')} />
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Cross-platform OS file manager column/tree picker */}
        {phase === 1 && (
          <div className="flex w-full flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-sm animate-in fade-in duration-200" data-testid="edge-guide-scene-1">
            {/* Dialog toolbar: back/forward, active path breadcrumb, search pill */}
            <div className={cn('flex items-center gap-1.5 border-b border-line/70 bg-panel-2/70', hero ? 'px-3 py-2' : 'px-2 py-1.5')}>
              <span className="inline-flex shrink-0 items-center text-ink-soft/65" aria-hidden="true">
                <LuChevronLeft className={hero ? 'size-3.5' : 'size-3'} />
                <LuChevronRight className={hero ? 'size-3.5' : 'size-3'} />
              </span>
              <span
                className={cn(
                  'inline-flex min-w-0 flex-1 items-center gap-1.5 rounded border border-line/80 bg-panel px-2 font-mono text-ink',
                  hero ? 'h-6 text-[11px]' : 'h-5 text-[10px]'
                )}
              >
                <LuFolderOpen className={cn('shrink-0 text-accent', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                <span className="truncate">~/Develop</span>
              </span>
              {!compact && (
                <span
                  className={cn(
                    'hidden shrink-0 items-center gap-1 rounded border border-line/70 bg-panel/80 px-1.5 text-ink-soft sm:inline-flex',
                    hero ? 'h-6 w-20 text-[10px]' : 'h-5 w-14 text-[9px]'
                  )}
                  aria-hidden="true"
                >
                  <LuSearch className="size-2.5 shrink-0" />
                  <span className="truncate">Search</span>
                </span>
              )}
            </div>

            {/* Body: left quick-access sidebar + 2-column tree directory view */}
            <div className={cn('flex min-w-0', hero ? 'min-h-[126px]' : 'min-h-[86px]')}>
              {!compact && (
                <div
                  className={cn(
                    'hidden shrink-0 flex-col gap-0.5 border-r border-line/70 bg-panel-2/45 text-ink-soft sm:flex',
                    hero ? 'w-[6.25rem] p-2 text-[11px]' : 'w-[4.75rem] p-1.5 text-[9px]'
                  )}
                  aria-hidden="true"
                >
                  <span className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 opacity-75">
                    <LuHouse className={hero ? 'size-3 shrink-0' : 'size-2.5 shrink-0'} />
                    <span className="truncate">Home</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 opacity-75">
                    <LuMonitor className={hero ? 'size-3 shrink-0' : 'size-2.5 shrink-0'} />
                    <span className="truncate">Desktop</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 opacity-75">
                    <LuDownload className={hero ? 'size-3 shrink-0' : 'size-2.5 shrink-0'} />
                    <span className="truncate">Downloads</span>
                  </span>
                  <span
                    className={cn('inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-medium transition-colors', isActivated ? 'bg-accent/12 text-accent' : 'text-ink')}
                  >
                    <LuFolder className={cn('shrink-0', hero ? 'size-3' : 'size-2.5', isActivated && 'text-accent')} />
                    <span className="truncate">Develop</span>
                  </span>
                  <span className="mt-auto inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 opacity-60">
                    <LuHardDrive className={hero ? 'size-3 shrink-0' : 'size-2.5 shrink-0'} />
                    <span className="truncate">Disk</span>
                  </span>
                </div>
              )}

              {/* Two-column Miller/tree directory list */}
              <div className="grid min-w-0 flex-1 grid-cols-[1.08fr_1fr] divide-x divide-line/65">
                {/* Parent column */}
                <div className={cn('flex min-w-0 flex-col gap-0.5', hero ? 'p-2 text-xs' : 'p-1.5 text-[10px]')}>
                  <span className="inline-flex items-center justify-between gap-1 rounded px-2 py-1 text-ink-soft/80">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <LuFolder className={cn('shrink-0', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                      <span className="truncate">Documents</span>
                    </span>
                    <LuChevronRight className="size-3 shrink-0 opacity-50" aria-hidden="true" />
                  </span>

                  <div
                    className={cn(
                      'relative flex items-center justify-between gap-1 rounded-md px-2 py-1 transition-all duration-200',
                      isActivated ? 'bg-accent/15 font-semibold text-accent ring-1 ring-inset ring-accent/55' : 'bg-panel-2/60 font-medium text-ink'
                    )}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <LuFolderOpen className={cn('shrink-0 text-accent', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                      <span className="truncate">Develop</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1">
                      <Badge tone="accent" size="mini" dot={false} className={hero ? 'px-1 text-[9px]' : 'px-1 text-[8px]'}>
                        {t('git.page.guideRecommended') || 'Recommended'}
                      </Badge>
                      <LuChevronRight className={cn('size-3 shrink-0', isActivated ? 'text-accent' : 'opacity-50')} aria-hidden="true" />
                    </span>

                    {/* Animated cursor gliding onto Develop folder */}
                    <span
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute right-5 top-4 z-10 transition-transform duration-700 ease-out',
                        sub === 'move' ? 'translate-x-10 translate-y-8' : 'translate-x-0 translate-y-0',
                        isPressed && 'scale-90'
                      )}
                    >
                      <ClickRipple active={isPressed} hero={hero} />
                      <LuMousePointer2 className={cn('relative fill-ink text-paper drop-shadow', hero ? 'size-5' : 'size-4')} />
                    </span>
                  </div>

                  <span className="inline-flex items-center justify-between gap-1 rounded px-2 py-1 text-ink-soft/80">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <LuFolder className={cn('shrink-0', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                      <span className="truncate">Downloads</span>
                    </span>
                    <LuChevronRight className="size-3 shrink-0 opacity-50" aria-hidden="true" />
                  </span>
                </div>

                {/* Child preview column inside Develop */}
                <div className={cn('flex min-w-0 flex-col gap-0.5 bg-paper/45', hero ? 'p-2 text-xs' : 'p-1.5 text-[10px]')}>
                  {[repoLabel, 'other-service', 'docs'].map((name, idx) => (
                    <span
                      key={name}
                      className={cn(
                        'inline-flex items-center justify-between gap-1 rounded px-2 py-1 transition-colors',
                        isActivated ? (idx === 0 ? 'bg-accent/10 text-ink' : 'bg-accent/[0.04] text-ink-muted') : idx === 0 ? 'text-ink-soft' : 'text-ink-soft/75'
                      )}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <LuFolderGit2 className={cn('shrink-0', hero ? 'size-3.5' : 'size-3', isActivated ? 'text-accent/85' : 'text-ink-soft/75')} aria-hidden="true" />
                        <span className="truncate font-mono">{name}</span>
                      </span>
                      <span className={cn('shrink-0 font-mono text-ink-soft/75', hero ? 'text-[9px]' : 'text-[8px]')}>.git</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Dialog footer: alternate hint + Cancel / Select */}
            <div className={cn('flex items-center justify-between gap-2 border-t border-line/70 bg-panel-2/55', hero ? 'px-3 py-2' : 'px-2.5 py-1.5')}>
              <span className={cn('min-w-0 truncate text-ink-soft', hero ? 'text-[11px]' : 'text-[9px]')}>
                {t('git.page.guideOrRepoHint', { repo: repoLabel }) || `Or pick ${repoLabel} (.git) directly`}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span className={cn('rounded border border-line bg-panel text-ink-soft', hero ? 'px-2.5 py-0.5 text-[11px]' : 'px-1.5 py-0.5 text-[9px]')}>
                  {t('common.cancel') || 'Cancel'}
                </span>
                <span
                  className={cn(
                    'rounded border font-medium transition-all duration-200',
                    hero ? 'px-2.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[9px]',
                    sub === 'done'
                      ? 'border-accent bg-accent text-white shadow-xs'
                      : isActivated
                        ? 'border-accent/70 bg-accent/15 text-accent'
                        : 'border-line bg-panel text-ink-soft'
                  )}
                >
                  {t('git.page.guideSelectAction') || 'Select'}
                </span>
              </span>
            </div>
          </div>
        )}

        {/* Step 3: Confirm browser Allow prompt -> jump straight to target */}
        {phase === 2 && (
          <div className={cn('flex h-full w-full flex-col justify-center animate-in fade-in duration-200', hero ? 'gap-3.5' : 'gap-2.5')} data-testid="edge-guide-scene-2">
            <div className={cn('relative flex flex-col rounded-xl border border-line bg-panel shadow-sm', hero ? 'gap-3.5 p-4' : 'gap-2.5 rounded-lg p-3')}>
              <div className={cn('flex items-start gap-2.5 text-ink', hero ? 'text-sm' : 'text-[11px]')}>
                <LuFolderCheck className={cn('mt-0.5 shrink-0 text-accent', hero ? 'size-5' : 'size-4')} aria-hidden="true" />
                <span className="leading-snug">{t('git.page.guideBrowserAllowPrompt', { repo: repoLabel }) || `Allow browser to view "${repoLabel}"?`}</span>
              </div>
              <div className="flex items-center justify-end gap-2">
                <span className={cn('rounded-md border border-line bg-panel-2 text-ink-soft', hero ? 'px-3 py-1 text-xs' : 'rounded px-2 py-0.5 text-[10px]')}>
                  {t('common.cancel') || 'Cancel'}
                </span>
                <span className="relative inline-flex">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border font-semibold transition-all duration-200',
                      hero ? 'px-3.5 py-1 text-xs' : 'rounded px-2.5 py-0.5 text-[10px]',
                      isPressed
                        ? 'scale-95 border-accent bg-accent/25 text-accent ring-4 ring-accent/20'
                        : sub === 'done'
                          ? 'border-ok/60 bg-ok/15 text-ok'
                          : 'border-accent/60 bg-accent/15 text-accent'
                    )}
                  >
                    <LuCheck className={hero ? 'size-3.5' : 'size-3'} aria-hidden="true" />
                    <span>{t('git.page.guideAllowAction') || 'Allow'}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute -right-1 -bottom-3 z-10 transition-transform duration-700 ease-out',
                      sub === 'move' ? '-translate-x-10 translate-y-4' : 'translate-x-0 translate-y-0',
                      isPressed && 'scale-90'
                    )}
                  >
                    <ClickRipple active={isPressed} hero={hero} />
                    <LuMousePointer2 className={cn('relative fill-ink text-paper drop-shadow', hero ? 'size-5' : 'size-4')} />
                  </span>
                </span>
              </div>
            </div>

            <div
              className={cn(
                'flex flex-col gap-1.5 rounded-lg border transition-all duration-300',
                hero ? 'px-3.5 py-2.5 text-xs' : 'rounded-md px-2.5 py-1.5 text-[10px]',
                sub === 'done' ? 'border-ok/45 bg-ok/10 text-ink opacity-100' : 'border-dashed border-line/70 bg-panel/40 text-ink-soft opacity-60'
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <LuCheck className={cn('shrink-0', hero ? 'size-4' : 'size-3', sub === 'done' ? 'text-ok' : 'text-ink-soft')} aria-hidden="true" />
                <span className={cn('font-medium', sub === 'done' ? 'text-ok' : 'text-ink-soft')}>{t('git.page.guideReadyLabel') || 'Ready'}</span>
                <span className="inline-flex items-center gap-1 rounded border border-ok/35 bg-panel/80 px-1.5 py-0.5 font-mono text-ink">
                  <LuFolderGit2 className={cn('shrink-0 text-ok', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                  <span>{repoLabel}</span>
                </span>
                {shortHash && (
                  <span className="inline-flex items-center gap-1 font-mono text-ink-muted">
                    <LuGitCommitHorizontal className={cn('text-ok', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                    {shortHash}
                  </span>
                )}
                {fileName && (
                  <span className="inline-flex items-center gap-1 font-mono text-ink-muted">
                    <LuFileCode className={cn('text-ok', hero ? 'size-3.5' : 'size-3')} aria-hidden="true" />
                    {fileName}
                  </span>
                )}
              </div>
              <div className={cn('flex flex-wrap items-center gap-1.5 pl-5', hero ? 'text-[11px]' : 'text-[9px]')}>
                {['other-service', 'docs'].map((name) => (
                  <span
                    key={name}
                    className={cn(
                      'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono transition-colors',
                      sub === 'done' ? 'border-ok/25 bg-panel/60 text-ink-muted' : 'border-line/60 bg-panel/30 text-ink-soft/75'
                    )}
                  >
                    <LuFolderGit2 className={cn('shrink-0', hero ? 'size-3' : 'size-2.5', sub === 'done' ? 'text-ok/75' : 'text-ink-soft/60')} aria-hidden="true" />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3 rounded pill bars that advance smoothly and rewind sequentially 3 -> 2 -> 1 on reset */}
      <div className={cn('flex flex-col border-t border-line/70 bg-panel-2/40', hero ? 'gap-2 px-4 py-3' : 'gap-1.5 px-3 py-2')}>
        <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
          {[0, 1, 2].map((idx) => {
            const targetWidth = idx < phase ? '100%' : idx === phase ? (sub === 'move' ? '33%' : sub === 'click' ? '66%' : '100%') : '0%'
            const transitionDelay = rewinding ? `${(2 - idx) * 230}ms` : '0ms'
            const transitionDuration = rewinding ? '230ms' : idx === phase ? '500ms' : '240ms'
            return (
              <span key={idx} className={cn('overflow-hidden rounded-full bg-line/65', hero ? 'h-1.5' : 'h-1')}>
                <span className="block h-full rounded-full bg-accent transition-[width] ease-in-out" style={{ width: targetWidth, transitionDuration, transitionDelay }} />
              </span>
            )
          })}
        </div>
        <div className={cn('flex items-center justify-between gap-2', hero ? 'text-xs' : 'text-[10px]')}>
          <span className="truncate font-medium text-ink" data-testid="edge-guide-caption">
            {phase + 1}/3 · {captions[phase]}
          </span>
          <span className="shrink-0 font-mono text-ink-soft">{phase + 1}/3</span>
        </div>
      </div>

      {/* Fallback clone command for recipients without a local checkout */}
      {cloneCmd && (
        <div
          className={cn('flex items-center justify-between gap-2 border-t border-line/70 bg-panel-2/70 text-ink-soft', hero ? 'px-4 py-2 text-[11px]' : 'px-3 py-1.5 text-[10px]')}
        >
          <span className="min-w-0 flex-1 truncate font-mono" title={cloneCmd}>
            {cloneCmd}
          </span>
          <Tooltip content={t('git.page.guideCopyClone') || 'Copy git clone command'} placement="top">
            <Button
              type="button"
              variant="plain"
              size="icon"
              className="size-5 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-ink"
              aria-label={t('git.page.guideCopyClone') || 'Copy git clone command'}
              data-testid="edge-guide-copy-clone"
              onClick={() => void handleCopyClone()}
            >
              {copiedClone ? <LuCheck className="size-3 text-ok" aria-hidden="true" /> : <LuCopy className="size-3" aria-hidden="true" />}
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  )
}
