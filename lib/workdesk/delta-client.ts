'use client'

import { getDriverMode } from '@/lib/git/driver'
import { runGuardedAwarenessProbe } from '@/lib/workdesk/awareness-guardrails'
import { buildEdgeLightweightDelta, type EdgeBranchSummaryInput, shouldSuppressProactiveBriefing } from '@/lib/workdesk/briefing-synthesis'
import type { DeltaSkeletonL0, DeltaWorkdeskHeadline } from '@/lib/workdesk/delta-types'

export interface FetchWorkdeskDeltaOptions {
  repo: string
  repoAlias?: string
  workdeskHeadlines?: DeltaWorkdeskHeadline[]
  branches?: EdgeBranchSummaryInput[]
  maxGroups?: number
  cooldownMs?: number
  force?: boolean
}

export type WorkdeskDeltaProbeOutcome =
  { skipped: true; reason: 'hidden' | 'cooldown_or_backoff' | 'lock_busy' } | { skipped: false; skeleton: DeltaSkeletonL0; suppressBriefing: boolean }

/**
 * Probes the active repository under strict zero-interference guardrails:
 * - Single-tab Web Lock + background tab pause + cooldown/backoff
 * - LOCAL mode calls `/api/git/workdesk/delta` and stores L1/L2 on disk
 * - EDGE mode uses lightweight already-loaded client branch & Workdesk headlines
 */
export async function probeWorkdeskDeltaSafely(options: FetchWorkdeskDeltaOptions): Promise<WorkdeskDeltaProbeOutcome> {
  const mode = getDriverMode()
  const repoKey = `${mode}:${options.repo.trim()}`

  const outcome = await runGuardedAwarenessProbe(
    repoKey,
    async (signal) => {
      if (mode !== 'local') {
        const bundle = buildEdgeLightweightDelta({
          repoKey,
          repoAlias: options.repoAlias || options.repo,
          workdeskHeadlines: options.workdeskHeadlines || [],
          branches: options.branches,
        })
        return {
          result: {
            skeleton: bundle.skeleton,
            suppressBriefing: shouldSuppressProactiveBriefing(bundle.skeleton),
          },
          signature: `${bundle.skeleton.snapshotId}:${bundle.skeleton.workdeskHeadlines.length}`,
        }
      }

      const res = await fetch('/api/git/workdesk/delta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: options.repo,
          ...(options.repoAlias ? { repoAlias: options.repoAlias } : {}),
          ...(options.workdeskHeadlines ? { workdeskHeadlines: options.workdeskHeadlines } : {}),
          ...(options.maxGroups ? { maxGroups: options.maxGroups } : {}),
        }),
        signal,
      })

      if (!res.ok) {
        throw new Error(`Workdesk delta probe failed (${res.status})`)
      }

      const json = (await res.json()) as { data?: { skeleton?: DeltaSkeletonL0 }; skeleton?: DeltaSkeletonL0 }
      const skeleton = json?.data?.skeleton || json?.skeleton
      if (!skeleton) {
        throw new Error('Workdesk delta probe returned empty skeleton')
      }

      return {
        result: {
          skeleton,
          suppressBriefing: shouldSuppressProactiveBriefing(skeleton),
        },
        signature: `${skeleton.repoKey}:${skeleton.totalCommits}:${skeleton.anomalies.length}`,
      }
    },
    { cooldownMs: options.cooldownMs, force: options.force }
  )

  if (outcome.skipped) {
    return outcome
  }
  return {
    skipped: false,
    skeleton: outcome.result.skeleton,
    suppressBriefing: outcome.result.suppressBriefing,
  }
}
