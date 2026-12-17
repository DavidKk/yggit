import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  QUICK_MR_AGENT_TOOLS,
  QUICK_MR_FILE_DIFF_TOOL,
  QUICK_MR_FINALIZE_WT_TOOL,
  QUICK_MR_OVERVIEW_TOOL,
  QUICK_MR_READ_WT_FILE_TOOL,
  QUICK_MR_UPSERT_TOOL,
  QUICK_MR_WRITE_WT_FILE_TOOL,
} from '@/lib/agent/quick-mr-tools'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { QUICK_MR_WORKFLOW_PRESET_SKILL } from '@/lib/skills/quick-mr-preset'
import { resolveActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { executeLocalServerQuickMrTool } from '@/services/agent/server-quick-mr-tools'
import { resolveMainWorktreePath } from '@/services/git/discover'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import {
  abortConflictWorktreeSessionIfActive,
  createOrUpdateLocalMergeRequest,
  preflightQuickMrPipeline,
  prepareConflictMergeWorktree,
  readConflictWorktreeFile,
} from '@/services/git/mr-conflict-worktree'
import { resolveGitRepo } from '@/services/git/read'
import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from '@/services/team/client-binding'

import { runSpecialistAgent, type SpecialistLlmStepFn } from './specialist-runner'

const execFileAsync = promisify(execFile)

async function runQuickReadGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', cwd, ...args], {
    env: buildLocalGitEnv(),
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'utf8',
  })
  return stdout.trim()
}

async function resolveBranchesForCallerRepo(params: {
  repoPath: string
  sourceBranch?: string
  targetBranch?: string
}): Promise<{ callerPath: string; mainRepoPath: string; sourceBranch: string; targetBranch: string }> {
  const callerPath = await resolveGitRepo(params.repoPath)
  const mainRepoPath = resolveMainWorktreePath(callerPath) || callerPath

  let sourceBranch = params.sourceBranch?.trim() || ''
  if (!sourceBranch) {
    sourceBranch = await runQuickReadGit(callerPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')
    if (!sourceBranch || sourceBranch === 'HEAD') {
      throw new Error('Could not auto-detect sourceBranch (detached HEAD). Pass an explicit sourceBranch name.')
    }
  }

  let targetBranch = params.targetBranch?.trim() || ''
  if (!targetBranch) {
    const originHead = await runQuickReadGit(mainRepoPath, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(() => '')
    if (originHead.startsWith('refs/remotes/origin/')) {
      targetBranch = originHead.slice('refs/remotes/origin/'.length)
    } else {
      for (const candidate of ['main', 'master', 'trunk', 'develop']) {
        const remoteOk = await runQuickReadGit(mainRepoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${candidate}`]).catch(() => '')
        const localOk = remoteOk || (await runQuickReadGit(mainRepoPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`]).catch(() => ''))
        if (localOk && candidate !== sourceBranch) {
          targetBranch = candidate
          break
        }
      }
      if (!targetBranch) targetBranch = 'main'
    }
  }

  return { callerPath, mainRepoPath, sourceBranch, targetBranch }
}

function pickQuickMrTools(names: string[]): AgentToolDefinition[] {
  const set = new Set(names)
  return QUICK_MR_AGENT_TOOLS.filter((def) => set.has(def.function.name))
}

export interface ResolveConflictsSpecialistParams {
  repoPath: string
  sourceBranch?: string
  targetBranch?: string
  remoteUrl?: string
  mergeBranchName?: string
  pushMergeBranch?: boolean
  createCompanionMr?: boolean
  primaryMrRef?: string
  note?: string
  llmStepOverride?: SpecialistLlmStepFn
}

export interface ResolveConflictsSpecialistResult {
  ok: boolean
  status: 'clean_no_conflicts' | 'conflicts_resolved' | 'blocked_by_check' | 'agent_profile_unconfigured' | 'resolution_failed'
  usedSpecialistAgent: boolean
  sourceBranch: string
  targetBranch: string
  hasConflicts: boolean
  conflictFiles: string[]
  mergeBranch?: string
  mergeCommitSha?: string
  pushedMergeBranch?: boolean
  companionMr?: Record<string, unknown> | null
  specialistRunId?: string
  specialistModel?: string
  agentSummary?: string
  error?: string
}

/**
 * Domain service for isolated semantic Git conflict resolution:
 * 1. Runs deterministic `git merge-tree` & lifecycle pre-checks first (0 LLM tokens if clean).
 * 2. Provisions an isolated temporary `merge/*` worktree from latest targetBranch (never touches caller worktree).
 * 3. Invokes Yggit's internal Conflict Specialist Agent locked to a strict 4-5 tool allowlist.
 * 4. Verifies deterministic post-checks (zero conflict markers, TARGET_DRIFT=none) and guarantees temp cleanup.
 */
export async function resolveBranchConflictsWithSpecialist(params: ResolveConflictsSpecialistParams): Promise<ResolveConflictsSpecialistResult> {
  const { callerPath, sourceBranch, targetBranch } = await resolveBranchesForCallerRepo({
    repoPath: params.repoPath,
    sourceBranch: params.sourceBranch,
    targetBranch: params.targetBranch,
  })

  const preflight = await preflightQuickMrPipeline({
    repo: callerPath,
    remoteUrl: params.remoteUrl,
    sourceBranch,
    targetBranch,
    pushSource: false,
  })

  if (preflight.ok === false) {
    return {
      ok: false,
      status: 'blocked_by_check',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts: Boolean(preflight.hasConflicts),
      conflictFiles: Array.isArray(preflight.conflictFiles) ? (preflight.conflictFiles as string[]) : [],
      error: `Blocked at stage "${String(preflight.blockedStage || 'precheck')}" by repository check policy.`,
    }
  }

  const predictedConflicts = Array.isArray(preflight.conflictFiles) ? (preflight.conflictFiles as string[]) : []
  if (!preflight.hasConflicts || predictedConflicts.length === 0) {
    return {
      ok: true,
      status: 'clean_no_conflicts',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts: false,
      conflictFiles: [],
    }
  }

  if (!params.llmStepOverride && !resolveActiveServerLlmTarget()) {
    return {
      ok: false,
      status: 'agent_profile_unconfigured',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts: true,
      conflictFiles: predictedConflicts,
      error: 'Conflicts detected, but no runnable server-side AI model profile is configured in Yggit Settings to run the Conflict Specialist Agent.',
    }
  }

  const prep = await prepareConflictMergeWorktree({
    repo: callerPath,
    remoteUrl: params.remoteUrl,
    sourceBranch,
    targetBranch,
    mergeBranchName: params.mergeBranchName,
  })

  if (!prep.hasConflicts) {
    return {
      ok: true,
      status: 'clean_no_conflicts',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts: false,
      conflictFiles: [],
    }
  }

  const sessionId = String(prep.sessionId || '')
  const mergeBranch = String(prep.mergeBranch || '')
  const conflictFiles = Array.isArray(prep.conflictFiles) ? (prep.conflictFiles as string[]) : predictedConflicts
  const canCreateCompanionMr = Boolean(params.createCompanionMr && preflight.platformAuthenticated)

  let finalizedData: { mergeBranch?: string; mergeCommitSha?: string; pushed?: boolean } | undefined
  let companionMrData: Record<string, unknown> | null = null

  try {
    // Pre-read initial 3-way conflict context for up to 3 files to eliminate extra round-trips.
    const initialPreviews = await Promise.all(
      conflictFiles.slice(0, 3).map(async (filePath) => {
        const snapshot = await readConflictWorktreeFile({ sessionId, filePath, maxLines: 160 }).catch(() => null)
        return snapshot ? { path: filePath, snapshot } : null
      })
    )

    const allowedToolNames = [
      QUICK_MR_READ_WT_FILE_TOOL,
      QUICK_MR_WRITE_WT_FILE_TOOL,
      QUICK_MR_FILE_DIFF_TOOL,
      QUICK_MR_FINALIZE_WT_TOOL,
      ...(canCreateCompanionMr ? [QUICK_MR_UPSERT_TOOL] : []),
    ]
    const allowedTools = pickQuickMrTools(allowedToolNames)

    const systemPrompt = [
      'You are the Yggit Conflict Resolution Specialist Agent.',
      'You resolve Git merge conflicts inside an ALREADY PREPARED isolated temporary git worktree session so the caller working directory is never touched.',
      '',
      'Mandatory Rules:',
      `1. Active isolated session ID is "${sessionId}" on merge branch "${mergeBranch}" (merging "${sourceBranch}" into "${targetBranch}").`,
      '2. Semantic Resolution Standard: Preserve the business intent introduced by `sourceBranch` (`ours` in merge context? CAREFUL: in this worktree, HEAD/`ours` is `targetBranch` and merged tip/`theirs` is `sourceBranch`! Verify stage2Target vs stage3Source in `yggit_read_conflict_worktree_file`), carrying source intent cleanly onto target latest architecture, types, imports, and call chains. Strip pure formatting noise.',
      '3. Read every conflicted file completely (use `offsetLine` if truncated), write the clean resolved file via `yggit_write_conflict_worktree_file` with ZERO `<<<<<<<`, `|||||||`, `=======`, or `>>>>>>>` markers.',
      `4. Once all conflicted files (${conflictFiles.length}) are resolved, you MUST call \`${QUICK_MR_FINALIZE_WT_TOOL}\` with \`sessionId: "${sessionId}"\` and \`pushMergeBranch: ${params.pushMergeBranch !== false}\`.`,
      canCreateCompanionMr
        ? `5. After finalize succeeds, call \`${QUICK_MR_UPSERT_TOOL}\` to open the companion conflict-resolution MR/PR from \`${mergeBranch}\` -> \`${targetBranch}\`${params.primaryMrRef ? ` (referencing primary ${params.primaryMrRef})` : ''}.`
        : '5. Do NOT create an MR/PR after finalizing; return a concise summary of how each conflicted file was semantically resolved.',
      '',
      QUICK_MR_WORKFLOW_PRESET_SKILL.content,
    ].join('\n')

    // Query bound Team Server pgvector hybrid memory for prior conflict-resolution episodes & team architecture specs
    let teamMemoryPromptBlock = ''
    const teamBinding = getClientTeamBindingStatus()
    const repoIdentityGuess = (params.remoteUrl || callerPath).replace(/^https?:\/\//i, '').replace(/\.git$/i, '')
    if (teamBinding.connected) {
      const memRes = await forwardAuthenticatedTeamRequest('/api/team/memory/query', {
        method: 'POST',
        body: JSON.stringify({
          repoIdentity: repoIdentityGuess,
          query: `conflict resolution ${sourceBranch} ${targetBranch} ${conflictFiles.join(' ')}`,
          touchedPaths: conflictFiles,
          limit: 3,
        }),
      }).catch(() => null)
      const memJson = (await memRes?.json().catch(() => null)) as {
        ok?: boolean
        data?: { memories?: Array<{ title: string; summary: string }>; specChunks?: Array<{ heading: string; content: string }> }
      } | null
      const memories = memJson?.data?.memories || []
      const specs = memJson?.data?.specChunks || []
      if (memories.length > 0 || specs.length > 0) {
        teamMemoryPromptBlock = [
          'Team Historical Conflict Memories & Architecture Specs (from Team Server pgvector):',
          ...memories.map((m) => `- [Prior Resolution] ${m.title}: ${m.summary.slice(0, 500)}`),
          ...specs.map((s) => `- [Team Spec: ${s.heading}] ${s.content.slice(0, 500)}`),
        ].join('\n')
      }
    }

    const userPrompt = [
      `Resolve all merge conflicts for \`${sourceBranch}\` -> \`${targetBranch}\` in isolated session \`${sessionId}\` (merge branch \`${mergeBranch}\`).`,
      `Conflicted files (${conflictFiles.length}): ${conflictFiles.join(', ')}`,
      Array.isArray(preflight.upstreamRemovedSymbols) && (preflight.upstreamRemovedSymbols as string[]).length > 0
        ? `Upstream removed/renamed symbol signals on ${targetBranch}: ${(preflight.upstreamRemovedSymbols as string[]).join('; ')}`
        : '',
      params.note?.trim() ? `Caller context / note: ${params.note.trim()}` : '',
      teamMemoryPromptBlock,
      initialPreviews.filter(Boolean).length > 0
        ? `Initial 3-way conflict snapshots (stage1=base, stage2=targetBranch, stage3=sourceBranch, working=diff3 conflict markers):\n${JSON.stringify(initialPreviews.filter(Boolean), null, 2).slice(0, 12_000)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n')

    const runOutcome = await runSpecialistAgent({
      specialistId: 'conflict-resolver',
      repoPath: callerPath,
      systemPrompt,
      userPrompt,
      allowedTools,
      llmStepOverride: params.llmStepOverride,
      executeTool: async (toolName, rawArgs) => {
        const enrichedArgs: Record<string, unknown> = {
          ...rawArgs,
          repo: callerPath,
          ...(params.remoteUrl ? { remoteUrl: params.remoteUrl } : {}),
        }
        if (toolName === QUICK_MR_READ_WT_FILE_TOOL || toolName === QUICK_MR_WRITE_WT_FILE_TOOL || toolName === QUICK_MR_FINALIZE_WT_TOOL) {
          enrichedArgs.sessionId = sessionId
        }
        if ((toolName === QUICK_MR_READ_WT_FILE_TOOL || toolName === QUICK_MR_WRITE_WT_FILE_TOOL) && !enrichedArgs.filePath && typeof enrichedArgs.path === 'string') {
          enrichedArgs.filePath = enrichedArgs.path
        }
        if (toolName === QUICK_MR_FINALIZE_WT_TOOL && typeof rawArgs.pushMergeBranch !== 'boolean') {
          enrichedArgs.pushMergeBranch = params.pushMergeBranch !== false
        }

        const res = await executeLocalServerQuickMrTool(toolName, enrichedArgs, callerPath)
        const payload = res.ok ? res.data : { error: res.error || `Tool ${toolName} failed` }
        if (toolName === QUICK_MR_FINALIZE_WT_TOOL && res.ok && res.data && typeof res.data === 'object') {
          const r = res.data as Record<string, unknown>
          if (r.ok === true) {
            finalizedData = {
              mergeBranch: typeof r.mergeBranch === 'string' ? r.mergeBranch : mergeBranch,
              mergeCommitSha: typeof r.mergeCommitSha === 'string' ? r.mergeCommitSha : undefined,
              pushed: Boolean(r.pushed),
            }
          }
        }
        if (toolName === QUICK_MR_UPSERT_TOOL && res.ok && res.data && typeof res.data === 'object') {
          const r = res.data as Record<string, unknown>
          companionMrData = (r.mr as Record<string, unknown>) || r
        }
        return { ok: res.ok, result: payload }
      },
    })

    const resolvedFinalize: { mergeBranch?: string; mergeCommitSha?: string; pushed?: boolean } | undefined = finalizedData
    if (!resolvedFinalize?.mergeCommitSha) {
      return {
        ok: false,
        status: 'resolution_failed',
        usedSpecialistAgent: true,
        sourceBranch,
        targetBranch,
        hasConflicts: true,
        conflictFiles,
        specialistRunId: runOutcome.runId,
        specialistModel: runOutcome.model,
        agentSummary: runOutcome.finalContent,
        error: runOutcome.error || 'Conflict Specialist Agent finished without completing deterministic finalize verification.',
      }
    }

    if (teamBinding.connected && runOutcome.finalContent.trim()) {
      void forwardAuthenticatedTeamRequest('/api/team/memory/record', {
        method: 'POST',
        body: JSON.stringify({
          repoIdentity: repoIdentityGuess,
          kind: 'conflict_resolution',
          title: `Resolved conflicts: ${sourceBranch} -> ${targetBranch} (${conflictFiles.slice(0, 3).join(', ')})`,
          summary: runOutcome.finalContent.slice(0, 2000),
          touchedPaths: conflictFiles,
        }),
      }).catch(() => null)
    }

    return {
      ok: true,
      status: 'conflicts_resolved',
      usedSpecialistAgent: true,
      sourceBranch,
      targetBranch,
      hasConflicts: true,
      conflictFiles,
      mergeBranch: resolvedFinalize.mergeBranch || mergeBranch,
      mergeCommitSha: resolvedFinalize.mergeCommitSha,
      pushedMergeBranch: resolvedFinalize.pushed,
      companionMr: companionMrData,
      specialistRunId: runOutcome.runId,
      specialistModel: runOutcome.model,
      agentSummary: runOutcome.finalContent,
    }
  } finally {
    // Guaranteed cleanup if session was not finalized (safe no-op if finalize already cleaned up).
    await abortConflictWorktreeSessionIfActive(sessionId).catch(() => false)
  }
}

export interface SubmitMrDomainServiceParams {
  repoPath: string
  sourceBranch?: string
  targetBranch?: string
  remoteUrl?: string
  title?: string
  description?: string
  note?: string
  /**
   * 'auto' (default): uses deterministic 0-token direct submit if `title` is given and branch is conflict-free;
   * otherwise invokes Yggit's internal MR / Conflict Specialist Agent.
   * 'direct': deterministic direct MR submit (requires `title`, skips specialist agent).
   * 'specialist': always delegates MR authoring & conflict resolution to Yggit's internal Specialist Agent.
   */
  mode?: 'auto' | 'direct' | 'specialist'
  autoResolveConflicts?: boolean
  draft?: boolean
  llmStepOverride?: SpecialistLlmStepFn
}

export interface SubmitMrDomainServiceResult {
  ok: boolean
  status: string
  usedSpecialistAgent: boolean
  sourceBranch: string
  targetBranch: string
  hasConflicts: boolean
  conflictFiles: string[]
  primaryMr?: Record<string, unknown> | null
  conflictResolution?: ResolveConflictsSpecialistResult | null
  agentSummary?: string
  error?: string
}

/**
 * Unified MR Domain Service supporting both Direct MR creation and Agent-to-Agent delegation
 * to Yggit's internal MR & Conflict Specialist Agent.
 */
export async function submitMergeRequestViaDomainService(params: SubmitMrDomainServiceParams): Promise<SubmitMrDomainServiceResult> {
  const mode = params.mode ?? 'auto'
  const autoResolve = params.autoResolveConflicts !== false
  const { callerPath, sourceBranch, targetBranch } = await resolveBranchesForCallerRepo({
    repoPath: params.repoPath,
    sourceBranch: params.sourceBranch,
    targetBranch: params.targetBranch,
  })

  const preflight = await preflightQuickMrPipeline({
    repo: callerPath,
    remoteUrl: params.remoteUrl,
    sourceBranch,
    targetBranch,
    pushSource: true,
  })

  if (preflight.ok === false) {
    return {
      ok: false,
      status: 'blocked_by_check',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts: Boolean(preflight.hasConflicts),
      conflictFiles: Array.isArray(preflight.conflictFiles) ? (preflight.conflictFiles as string[]) : [],
      error: `Blocked at stage "${String(preflight.blockedStage || 'precheck')}" by repository check policy.`,
    }
  }

  const hasConflicts = Boolean(preflight.hasConflicts)
  const conflictFiles = Array.isArray(preflight.conflictFiles) ? (preflight.conflictFiles as string[]) : []
  const explicitTitle = params.title?.trim() || ''

  if (mode === 'direct' && !explicitTitle) {
    return {
      ok: false,
      status: 'invalid_input',
      usedSpecialistAgent: false,
      sourceBranch,
      targetBranch,
      hasConflicts,
      conflictFiles,
      error: 'Direct MR mode requires a non-empty `title`. Omit `mode: "direct"` or set `mode: "specialist"` to let Yggit Agent author the MR.',
    }
  }

  let primaryMr: Record<string, unknown> | null = null
  let usedSpecialist = false
  let authoringSummary = ''

  if (explicitTitle && mode !== 'specialist') {
    // Deterministic fast-path for primary MR creation/update (0 LLM tokens).
    const created = await createOrUpdateLocalMergeRequest({
      repo: callerPath,
      remoteUrl: params.remoteUrl,
      sourceBranch,
      targetBranch,
      title: explicitTitle,
      description: params.description,
      updateSectionMarkdown: params.description?.trim() || undefined,
      draft: params.draft,
      pushSource: false,
    })
    primaryMr = created.mr as unknown as Record<string, unknown>
  } else {
    // Delegate progressive L0/L1 branch inspection & MR authoring to Yggit's MR Specialist Agent.
    usedSpecialist = true
    const allowedTools = pickQuickMrTools([QUICK_MR_OVERVIEW_TOOL, QUICK_MR_FILE_DIFF_TOOL, QUICK_MR_UPSERT_TOOL])
    const systemPrompt = [
      'You are the Yggit Merge Request Authoring Specialist Agent.',
      'Inspect net branch changes progressively (`yggit_inspect_branch_changes_overview` first, then `yggit_read_branch_file_diff` on key non-lock files), then create or incrementally update the primary Merge Request / Pull Request via `yggit_create_or_update_merge_request`.',
      'Never dump massive lockfiles. Redact secrets. Preserve existing open MR human notes by passing `updateSectionMarkdown` when updating.',
    ].join('\n')

    const userPrompt = [
      `Author and submit the primary MR/PR from \`${sourceBranch}\` into \`${targetBranch}\`.`,
      explicitTitle ? `Preferred title hint: ${explicitTitle}` : '',
      params.description?.trim() ? `Draft / context: ${params.description.trim()}` : '',
      params.note?.trim() ? `Additional focus notes: ${params.note.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const runOutcome = await runSpecialistAgent({
      specialistId: 'mr-author',
      repoPath: callerPath,
      systemPrompt,
      userPrompt,
      allowedTools,
      llmStepOverride: params.llmStepOverride,
      executeTool: async (toolName, rawArgs) => {
        const enriched = {
          ...rawArgs,
          repo: callerPath,
          sourceBranch,
          targetBranch,
          ...(params.remoteUrl ? { remoteUrl: params.remoteUrl } : {}),
          ...(params.draft !== undefined && toolName === QUICK_MR_UPSERT_TOOL ? { draft: params.draft } : {}),
        }
        const res = await executeLocalServerQuickMrTool(toolName, enriched, callerPath)
        const payload = res.ok ? res.data : { error: res.error || `Tool ${toolName} failed` }
        if (toolName === QUICK_MR_UPSERT_TOOL && res.ok && res.data && typeof res.data === 'object') {
          const r = res.data as Record<string, unknown>
          primaryMr = (r.mr as Record<string, unknown>) || r
        }
        return { ok: res.ok, result: payload }
      },
    })

    authoringSummary = runOutcome.finalContent
    if (!primaryMr) {
      return {
        ok: false,
        status: 'mr_authoring_failed',
        usedSpecialistAgent: true,
        sourceBranch,
        targetBranch,
        hasConflicts,
        conflictFiles,
        agentSummary: authoringSummary,
        error: runOutcome.error || 'MR Specialist Agent did not complete MR creation.',
      }
    }
  }

  // If clean or caller opted out of conflict resolution, return immediately!
  if (!hasConflicts || mode === 'direct' || !autoResolve) {
    return {
      ok: true,
      status: hasConflicts ? 'submitted_with_unresolved_conflicts' : usedSpecialist ? 'submitted_via_specialist' : 'submitted_direct',
      usedSpecialistAgent: usedSpecialist,
      sourceBranch,
      targetBranch,
      hasConflicts,
      conflictFiles,
      primaryMr,
      conflictResolution: null,
      ...(authoringSummary ? { agentSummary: authoringSummary } : {}),
    }
  }

  // Escalate to Conflict Resolution Specialist Agent in isolated merge/* worktree!
  const primaryRef = primaryMr && typeof primaryMr.number === 'number' ? `${primaryMr.provider === 'gitlab' ? '!' : '#'}${primaryMr.number}` : undefined
  const conflictRes = await resolveBranchConflictsWithSpecialist({
    repoPath: callerPath,
    sourceBranch,
    targetBranch,
    remoteUrl: params.remoteUrl,
    pushMergeBranch: true,
    createCompanionMr: true,
    primaryMrRef: primaryRef,
    note: params.note,
    llmStepOverride: params.llmStepOverride,
  })

  return {
    ok: conflictRes.ok,
    status: conflictRes.ok ? 'submitted_and_conflicts_resolved' : 'primary_submitted_conflict_resolution_failed',
    usedSpecialistAgent: true,
    sourceBranch,
    targetBranch,
    hasConflicts: true,
    conflictFiles,
    primaryMr,
    conflictResolution: conflictRes,
    agentSummary: [authoringSummary, conflictRes.agentSummary].filter(Boolean).join('\n\n'),
    ...(conflictRes.error ? { error: conflictRes.error } : {}),
  }
}
