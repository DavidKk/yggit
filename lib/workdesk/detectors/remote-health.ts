/**
 * RemoteHealthDetector: Detects repositories with missing local remotes or server-confirmed invalid/archived remotes.
 */

import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { generateFindingFingerprint } from '@/lib/workdesk/fingerprint'
import type { Finding } from '@/lib/workdesk/types'

const ENGINE_VERSION = '1.0.0'

export type RemoteInvalidKind = 'archived' | 'disabled' | 'not_found' | 'missing_remote'

export function buildRemoteHealthFinding(input: {
  repoId: string
  repoAlias: string
  remoteName?: string
  remoteUrl?: string
  invalidKind: RemoteInvalidKind
  conclusion: string
  observedAt?: number
}): Finding {
  const remoteLabel = input.remoteName?.trim() || 'origin'
  const fingerprint = generateFindingFingerprint({
    repoIdentity: input.repoId,
    kind: 'sync',
    ruleId: 'remote-health-audit',
    targetRef: remoteLabel,
    sources: input.remoteUrl ? [input.remoteUrl] : [],
  })

  return {
    id: `finding_remote_health_${input.repoId}_${remoteLabel}`,
    fingerprint,
    repoId: input.repoId,
    repoAlias: input.repoAlias,
    kind: 'sync',
    source: 'git',
    severity: 'warning',
    lifecycle: 'open',
    freshness: input.invalidKind === 'missing_remote' ? 'unavailable' : 'fresh',
    target: { name: remoteLabel },
    sources: input.remoteUrl ? [{ name: input.remoteUrl }] : [],
    scenarioId: 'remote-health-audit',
    evidence: {
      commits: [],
      paths: [],
      ruleId: 'remote-health-audit',
      details: {
        invalidKind: input.invalidKind,
        conclusion: input.conclusion,
        stateKind: 'warn',
        ...(input.remoteUrl ? { remoteUrl: input.remoteUrl } : {}),
      },
    },
    observedAt: input.observedAt ?? Date.now(),
    baseCommitOid: '',
    engineVersion: ENGINE_VERSION,
  }
}

/**
 * Deterministic local-only check: flags local repositories without any configured remote or upstream ref.
 */
export function detectRemoteHealth(ctx: { project: GitProjectView; logView: GitLogView }): Finding | null {
  const { project, logView } = ctx
  if (!project.local) return null
  const remotes = logView.remotes || []
  const hasAnyUpstream = (logView.branches || []).some((b) => Boolean(b.upstream?.trim()))
  if (remotes.length > 0 || hasAnyUpstream) return null

  const repoId = project.id || project.name
  const repoAlias = project.label || project.name
  return buildRemoteHealthFinding({
    repoId,
    repoAlias,
    remoteName: 'origin',
    invalidKind: 'missing_remote',
    conclusion: '未配置任何远程仓库或上游跟踪分支，无法参与远端同步',
  })
}
