'use client'

import { useRouter } from 'next/navigation'
import React from 'react'
import { LuFolderGit2 } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { resolveProjectNavigationHref, type SpotlightProjectTarget } from '@/lib/agent/project-route-resolver'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { driverModeFromPathname } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'

interface ProjectLocateChipProps {
  project: SpotlightProjectTarget
  inlineCode?: boolean
  bold?: boolean
  tone?: 'accent' | 'fail' | 'warn'
  className?: string
  showIcon?: boolean
}

function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter()
  } catch {
    return null
  }
}

export function hasTextSelectionInside(element: HTMLElement | null): boolean {
  if (!element || typeof window === 'undefined') return false
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false
  return Boolean((sel.anchorNode && element.contains(sel.anchorNode)) || (sel.focusNode && element.contains(sel.focusNode)))
}

/**
 * Clickable project marker chip that identifies a repository with a folder-git icon
 * and switches the active view directly to that project on click.
 */
export function ProjectLocateChip({ project, inlineCode = false, bold = false, tone, className, showIcon = true }: ProjectLocateChipProps) {
  const t = useT()
  const router = useOptionalRouter()
  const spotlight = useOptionalSpotlight()
  const resolved = spotlight?.sidebarProjectLookup?.get(project.id.trim().toLowerCase()) ?? spotlight?.sidebarProjectLookup?.get(project.name.trim().toLowerCase()) ?? project
  const effectiveStatus = project.status
  const effectiveTone = tone ?? (effectiveStatus === 'failed' ? 'fail' : effectiveStatus === 'skipped' ? 'warn' : 'accent')
  const displayName = resolved.name || project.name || project.id
  const ariaLabel = t('gitAgent.locateProjectTooltip', { project: displayName }) || `Switch to project ${displayName}`
  const tooltipText = resolved.localPath || resolved.httpsUrl ? `${ariaLabel} · ${resolved.localPath || resolved.httpsUrl}` : ariaLabel

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (hasTextSelectionInside(e.currentTarget)) return
    e.preventDefault()
    e.stopPropagation()
    const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
    const mode = driverModeFromPathname(pathname)
    const targetHref = resolveProjectNavigationHref(resolved, mode)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:clear_searches', { detail: { repo: resolved.localPath || resolved.id } }))
    }
    if (router) {
      router.push(targetHref)
    } else if (typeof window !== 'undefined') {
      window.location.assign(targetHref)
    }
  }

  const toneInlineClass =
    effectiveTone === 'fail'
      ? 'bg-fail/12 text-fail decoration-fail/45 hover:bg-fail/18 hover:decoration-fail'
      : effectiveTone === 'warn'
        ? 'bg-warn/14 text-warn decoration-warn/45 hover:bg-warn/20 hover:decoration-warn'
        : 'bg-accent/12 text-accent decoration-accent/40 hover:bg-accent/20 hover:decoration-accent'

  const tonePlainClass =
    effectiveTone === 'fail'
      ? 'text-fail decoration-fail/45 hover:text-fail/85 hover:decoration-fail'
      : effectiveTone === 'warn'
        ? 'text-warn decoration-warn/45 hover:text-warn/85 hover:decoration-warn'
        : 'text-accent decoration-accent/40 hover:text-accent/85 hover:decoration-accent'

  const iconClass = effectiveTone === 'fail' ? 'text-fail/85' : effectiveTone === 'warn' ? 'text-warn/85' : 'text-accent/85'

  return (
    <Tooltip content={tooltipText} placement="top">
      <button
        type="button"
        onClick={handleClick}
        aria-label={ariaLabel}
        data-project-id={resolved.id}
        data-project-tone={effectiveTone}
        className={cn(
          inlineCode
            ? `mx-0.5 inline-flex max-w-full min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-left align-baseline font-medium underline decoration-from-font underline-offset-2 transition-colors cursor-pointer ${toneInlineClass}`
            : `inline-flex max-w-full min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left align-baseline ${bold ? 'font-semibold' : 'font-medium'} underline decoration-from-font underline-offset-2 transition-colors cursor-pointer ${tonePlainClass}`,
          className
        )}
      >
        {showIcon && <LuFolderGit2 className={cn('size-3 shrink-0', iconClass)} aria-hidden="true" />}
        <span className="truncate break-words [overflow-wrap:anywhere]">{displayName}</span>
      </button>
    </Tooltip>
  )
}
