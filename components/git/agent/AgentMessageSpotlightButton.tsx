'use client'

import { useRouter } from 'next/navigation'
import React from 'react'
import { LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { areMessageSpotlightTargetsActive, countMessageSpotlightTargets, isMessageSpotlightRepoCompatible, toggleMessageSpotlight } from '@/lib/agent/agent-message-spotlight'
import { resolveProjectNavigationHref } from '@/lib/agent/project-route-resolver'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import type { AgentChatMessage } from '@/lib/agent/types'
import { doesRepoMatchActive, resolveMessageSourceRepo, resolveSourceRepoProject } from '@/lib/git/message-source-repo'
import { makeShareUrl } from '@/lib/git/resolver'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'

interface Props {
  message?: AgentChatMessage | null
  activeRepo?: string
  variant?: 'action' | 'header'
}

function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter()
  } catch {
    return null
  }
}

/**
 * Re-triggers or toggles persisted branch/commit spotlight annotations attached to an assistant message.
 */
export function AgentMessageSpotlightButton({ message, activeRepo, variant = 'action' }: Props) {
  const t = useT()
  const router = useOptionalRouter()
  const agent = useOptionalAgent()
  const spotlight = useOptionalSpotlight()

  if (!message || !spotlight) return null
  const count = countMessageSpotlightTargets(message)
  if (count <= 0) return null

  const effectiveRepo = resolveMessageSourceRepo(message, agent?.messages)
  const repoCompatible =
    isMessageSpotlightRepoCompatible(message, activeRepo) &&
    (!effectiveRepo || (Boolean(activeRepo) && doesRepoMatchActive(effectiveRepo, activeRepo, spotlight.sidebarProjectLookup)))
  const isActive = repoCompatible && areMessageSpotlightTargetsActive(message, spotlight)
  const matchedProject = resolveSourceRepoProject(effectiveRepo, spotlight.sidebarProjectLookup)
  const repoLabel = matchedProject?.name || effectiveRepo?.split(/[/\\]/).filter(Boolean).pop() || effectiveRepo || ''
  const primaryHash = message.spotlightTargets?.[0]?.hash

  const tooltipText = !repoCompatible
    ? primaryHash && repoLabel
      ? (
          t('gitAgent.locateCommitInProjectTooltip', { project: repoLabel, commit: primaryHash.slice(0, 7) }) ||
          `Switch to ${repoLabel} and jump to commit ${primaryHash.slice(0, 7)}`
        )
          .replace('{project}', repoLabel)
          .replace('{commit}', primaryHash.slice(0, 7))
      : (t('gitAgent.locateProjectTooltip', { project: repoLabel }) || `Switch to project ${repoLabel}`).replace('{project}', repoLabel)
    : isActive
      ? (t('gitAgent.clearMessageSpotlight', { count }) || `Clear highlights (${count})`).replace('{count}', String(count))
      : (t('gitAgent.replaySpotlight', { count }) || `Re-highlight (${count})`).replace('{count}', String(count))

  return (
    <Tooltip content={tooltipText} placement="top">
      <span className="inline-flex shrink-0">
        <button
          type="button"
          disabled={!repoCompatible && !effectiveRepo}
          aria-pressed={isActive}
          aria-label={tooltipText}
          onClick={(e) => {
            e.stopPropagation()
            if (!repoCompatible) {
              if (!effectiveRepo) return
              const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
              const onGitPage = stripLocalPrefix(pathname).startsWith('/git')
              const mode = driverModeFromPathname(pathname)
              const targetRef = mode === 'local' ? matchedProject?.localPath || effectiveRepo : matchedProject?.httpsUrl || matchedProject?.localPath || effectiveRepo
              if (onGitPage && typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('yggit:open_project', { detail: { target: targetRef, ...(primaryHash ? { locate: primaryHash, spotlight: true } : {}) } }))
              } else {
                const href = matchedProject
                  ? resolveProjectNavigationHref(matchedProject, mode, primaryHash ? { hash: primaryHash } : undefined)
                  : makeShareUrl(effectiveRepo, { mode, ...(primaryHash ? { hash: primaryHash } : {}) })
                if (router) router.push(href)
                else if (typeof window !== 'undefined') window.location.assign(href)
              }
              return
            }
            toggleMessageSpotlight(message, spotlight)
          }}
          className={cn(
            'inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
            variant === 'header' ? 'size-7 rounded-md active:scale-95' : 'size-5 rounded',
            isActive
              ? 'bg-accent/15 text-accent hover:bg-accent/25'
              : variant === 'header'
                ? 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent'
                : 'text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink'
          )}
        >
          <LuSparkles className={cn('shrink-0', variant === 'header' ? 'size-3.5' : 'size-3')} />
        </button>
      </span>
    </Tooltip>
  )
}
