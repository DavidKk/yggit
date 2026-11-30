'use client'

import { Popover } from '@base-ui/react/popover'
import { useEffect, useRef, useState } from 'react'
import { LuCheck, LuCircleAlert, LuCircleCheck, LuExternalLink, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { CanIUseDebug } from '@/components/layout/CanIUseDebug'
import { Tooltip } from '@/components/sk'
import { dropdownPopupClass, dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { type BrowserCapabilityId, type BrowserSupportLevel, type OptionalCapabilityId, useBrowserCapabilities } from '@/lib/browser/capabilities'
import { cn } from '@/lib/utils'

const CAPABILITY_LABEL_KEYS = {
  fileSystemAccess: {
    label: 'git.caniuse.fileSystemAccessLabel',
    hint: 'git.caniuse.fileSystemAccessHint',
  },
  fileSystemObserver: {
    label: 'git.caniuse.fileSystemObserverLabel',
    hint: 'git.caniuse.fileSystemObserverHint',
  },
  indexedDB: {
    label: 'git.caniuse.indexedDBLabel',
    hint: 'git.caniuse.indexedDBHint',
  },
  webCrypto: {
    label: 'git.caniuse.webCryptoLabel',
    hint: 'git.caniuse.webCryptoHint',
  },
  clipboard: {
    label: 'git.caniuse.clipboardLabel',
    hint: 'git.caniuse.clipboardHint',
  },
} as const satisfies Record<BrowserCapabilityId, { label: string; hint: string }>

const OPTIONAL_CAPABILITY_KEYS = {
  webGpu: 'git.caniuse.webGpuLabel',
  builtInAi: 'git.caniuse.builtInAiLabel',
  webMcp: 'git.caniuse.webMcpLabel',
} as const satisfies Record<OptionalCapabilityId, string>

const LEVEL_CONFIG = {
  ready: {
    key: 'git.caniuse.statusReady',
    fallback: 'Ready',
    triggerClass: '',
    badgeClass: 'bg-ok text-white',
    textClass: 'text-ok',
  },
  limited: {
    key: 'git.caniuse.statusLimited',
    fallback: 'Limited',
    triggerClass: 'border-warn/35 bg-warn/10 text-warn hover:border-warn/50 hover:bg-warn/15 hover:text-warn',
    badgeClass: 'bg-warn text-white',
    textClass: 'text-warn',
  },
  unsupported: {
    key: 'git.caniuse.statusUnsupported',
    fallback: 'Unsupported',
    triggerClass: 'border-fail/35 bg-fail/10 text-fail hover:border-fail/50 hover:bg-fail/15 hover:text-fail',
    badgeClass: 'bg-fail text-white',
    textClass: 'text-fail',
  },
} as const satisfies Record<
  BrowserSupportLevel,
  {
    key: string
    fallback: string
    triggerClass: string
    badgeClass: string
    textClass: string
  }
>

function LevelIcon({ level, className }: { level: BrowserSupportLevel; className?: string }) {
  if (level === 'ready') return <LuCircleCheck className={cn('size-3.5 shrink-0 text-ok', className)} aria-hidden="true" />
  if (level === 'limited') return <LuTriangleAlert className={cn('size-3.5 shrink-0 text-warn', className)} aria-hidden="true" />
  return <LuCircleAlert className={cn('size-3.5 shrink-0 text-fail', className)} aria-hidden="true" />
}

/**
 * Compact header badge & dropdown summarizing localized browser capabilities for Edge/Web APIs.
 */
export function CanIUseBadge({ compact, className }: { compact?: boolean; className?: string }) {
  const t = useT()
  const report = useBrowserCapabilities()
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const [container, setContainer] = useState<ShadowRoot>()

  useEffect(() => {
    const root = anchorRef.current?.getRootNode()
    if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
      setContainer(root)
    }
  }, [])

  const level: BrowserSupportLevel = report.ready ? report.level : 'ready'
  const levelCfg = LEVEL_CONFIG[level]
  const levelLabel = t(levelCfg.key) || levelCfg.fallback
  const titleLabel = t('git.caniuse.title') || 'Browser Capabilities'
  const hasIssues = level !== 'ready'
  const coreSupported = report.items.length - report.unsupportedCount
  const coreFraction = `${coreSupported}/${report.items.length} ${levelLabel}`
  const optionalSupported = report.optionalItems.filter((item) => item.supported).length
  const optionalFraction = `${optionalSupported}/${report.optionalItems.length}`

  return (
    <span ref={anchorRef} className={cn('inline-flex', !report.ready && 'invisible', className)}>
      {process.env.NODE_ENV === 'development' ? <CanIUseDebug /> : null}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tooltip content={titleLabel} placement="bottom" suppressed={open}>
          <Popover.Trigger aria-label={`${titleLabel}: ${levelLabel}`} data-testid="caniuse-trigger" className={cn(dropdownTriggerClass, levelCfg.triggerClass)}>
            <LevelIcon level={level} />
            <span className={cn('whitespace-nowrap', compact && 'hidden 2xl:inline')}>{levelLabel}</span>
            {hasIssues && report.unsupportedCount > 0 ? (
              <span
                className={cn('inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.625rem] leading-none font-semibold tabular-nums', levelCfg.badgeClass)}
              >
                {report.unsupportedCount}
              </span>
            ) : null}
          </Popover.Trigger>
        </Tooltip>

        <Popover.Portal container={container}>
          <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={10} positionMethod="fixed" className="z-[70]">
            <Popover.Popup
              aria-label={titleLabel}
              className={cn(dropdownPopupClass, 'flex w-[26rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border-line/80 bg-panel p-0 shadow-xl')}
            >
              {/* Title bar */}
              <div className="flex items-center justify-between gap-2 border-b border-line/60 px-4 py-3">
                <Popover.Title className="m-0 truncate text-[13px] font-semibold text-ink">{titleLabel}</Popover.Title>
                <span className="shrink-0 font-mono text-xs font-medium text-ink-soft">
                  {report.browserLabel} · {report.contextLabel}
                </span>
              </div>

              {!report.secureContext ? (
                <div className="flex items-center gap-1.5 border-b border-line/60 bg-warn/10 px-4 py-2 text-[11px] font-medium text-warn">
                  <LuTriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('git.caniuse.nonSecureContext') || 'Insecure HTTP context'}</span>
                </div>
              ) : null}

              {/* Core capabilities */}
              <div className="px-4 py-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-ink-soft">{t('git.caniuse.coreTitle') || 'Core Capabilities'}</span>
                  <span className={cn('font-medium tabular-nums', levelCfg.textClass)}>{coreFraction}</span>
                </div>

                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {report.items.map((item) => {
                    const keys = CAPABILITY_LABEL_KEYS[item.id]
                    const label = t(keys.label) || item.id
                    const hint = t(keys.hint) || ''
                    return (
                      <li
                        key={item.id}
                        className={cn(
                          '-mx-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors',
                          !item.supported && (level === 'unsupported' ? 'bg-fail/[0.05]' : 'bg-warn/[0.06]')
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          {item.supported ? (
                            <LuCheck className="size-3.5 shrink-0 text-ok" aria-hidden="true" />
                          ) : level === 'unsupported' ? (
                            <LuCircleAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
                          ) : (
                            <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
                          )}
                          <span className={cn('min-w-0 flex-1 truncate', item.supported ? 'text-ink' : cn('font-medium', levelCfg.textClass))}>{label}</span>
                          <a
                            href={item.caniuseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`${item.api} — Can I Use`}
                            className="group inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] text-ink-soft no-underline transition-colors hover:bg-ink/[0.06] hover:text-ink"
                          >
                            <span>{item.api}</span>
                            <LuExternalLink className="size-2.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-90" aria-hidden="true" />
                          </a>
                        </div>
                        {!item.supported && hint ? <p className="m-0 mt-1 pl-6 text-[11px] leading-relaxed text-ink-soft">{hint}</p> : null}
                      </li>
                    )
                  })}
                </ul>
              </div>

              {/* Optional enhancements */}
              {report.optionalItems.length > 0 ? (
                <div className="border-t border-line/60 px-4 py-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-ink-soft">{t('git.caniuse.optionalTitle') || 'Optional Enhancements'}</span>
                    <span className="font-medium tabular-nums text-ink-soft">{optionalFraction}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                    {report.optionalItems.map((item) => (
                      <a
                        key={item.id}
                        href={item.caniuseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${item.api} — Can I Use`}
                        className={cn('inline-flex items-center gap-1.5 no-underline transition-colors hover:text-ink', item.supported ? 'text-ink' : 'text-ink-soft')}
                      >
                        <span className={cn('size-1.5 shrink-0 rounded-full', item.supported ? 'bg-ok' : 'bg-ink-soft/40')} aria-hidden="true" />
                        <span>{t(OPTIONAL_CAPABILITY_KEYS[item.id]) || item.id}</span>
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}

              {hasIssues ? (
                <div className="border-t border-line/60 bg-panel-2/60 px-4 py-2.5 text-[11px] leading-relaxed text-ink-soft">
                  {t('git.caniuse.upgradeHint') || 'Upgrade to the latest Chrome / Edge (or Desktop app) for full Edge support.'}
                </div>
              ) : null}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </span>
  )
}
