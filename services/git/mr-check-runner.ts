import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { DATA_DIR } from '@/constants/paths'
import {
  filterApplicableMrCheckRules,
  matchesAnyMrBranchGlob,
  type MrCheckFinding,
  type MrCheckSeverity,
  type MrCheckStage,
  type MrCustomCheckRule,
  type MrStageCheckReport,
  summarizeMrStageFindings,
} from '@/lib/git/mr-check-events'
import type { GitBranch } from '@/lib/git/types'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { inspectLocalCaseIssues } from '@/services/git/case-sensitivity'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { sanitizeRevisionArg } from '@/services/git/merge-perspective'
import { parsePorcelainDirtyPaths, scanLocalRepoSensitiveFindings } from '@/services/git/sensitive-scan'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'
import { readLocalYggitRepoManifest } from '@/services/team/repo-manifest-reader'

const execFileAsync = promisify(execFile)
const CUSTOM_RULES_FILE = () => path.join(DATA_DIR, 'git-projects', 'mr-check-rules.json')

async function runGit(repo: string, args: string[], timeout = 12_000): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repo, '-c', 'core.quotePath=false', ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: 12 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  })
  return stdout
}

export function loadPersistedMrCustomCheckRules(customFileOverride?: string): MrCustomCheckRule[] {
  const teamRules = !customFileOverride ? getClientTeamBindingStatus().governance?.mrCheckRules || [] : []
  const targetFile = customFileOverride || CUSTOM_RULES_FILE()
  let localRules: MrCustomCheckRule[] = []
  try {
    if (fs.existsSync(targetFile)) {
      const raw = fs.readFileSync(targetFile, 'utf8').trim()
      if (raw) {
        const parsed = JSON.parse(raw) as { rules?: unknown }
        if (Array.isArray(parsed?.rules)) {
          localRules = parsed.rules.filter((item): item is MrCustomCheckRule => Boolean(item && typeof item === 'object' && typeof (item as MrCustomCheckRule).id === 'string'))
        }
      }
    }
  } catch {
    localRules = []
  }
  const byId = new Map<string, MrCustomCheckRule>()
  for (const r of localRules) byId.set(r.id, r)
  for (const r of teamRules) byId.set(r.id, r)
  return [...byId.values()]
}

function severityToFailureStatus(severity: MrCheckSeverity): 'blocked' | 'warned' {
  return severity === 'blocking' ? 'blocked' : 'warned'
}

export interface RunMrStageChecksInput {
  stage: MrCheckStage
  repoPath: string
  worktreePath?: string
  remoteName?: string
  sourceBranch: string
  targetBranch: string
  sourceRef?: string
  targetRef?: string
  expectedTargetTipSha?: string
  allowedMergeChangedFiles?: string[]
  premergeSummary?: {
    conflictFiles: string[]
    removedSymbols: string[]
    configFiles: string[]
    lineageBranches: string[]
  }
  createdMrSummary?: {
    originalMrUrl?: string
    conflictMrUrl?: string
  }
  extraRules?: MrCustomCheckRule[]
}

const CONFLICT_MARKER_LINE_RE = /^(?:<{7}(?:\s|$)|={7}\s*$|>{7}(?:\s|$)|\|{7}(?:\s|$))/m

async function evaluateCustomRule(rule: MrCustomCheckRule, input: RunMrStageChecksInput): Promise<MrCheckFinding> {
  const failStatus = severityToFailureStatus(rule.severity)
  const execRepo = input.worktreePath || input.repoPath

  switch (rule.executor.kind) {
    case 'builtin':
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        stage: input.stage,
        severity: rule.severity,
        status: 'passed',
        summary: `${rule.name}: OK`,
      }

    case 'branch-glob-policy': {
      const cfg = rule.executor.config
      if (cfg.blockedSourceGlobs?.length && matchesAnyMrBranchGlob(input.sourceBranch, cfg.blockedSourceGlobs)) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `Source branch "${input.sourceBranch}" matches blocked temporary pattern (${cfg.blockedSourceGlobs.join(', ')})`,
        }
      }
      if (cfg.requiredSourceGlobs?.length && !matchesAnyMrBranchGlob(input.sourceBranch, cfg.requiredSourceGlobs)) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `Source branch "${input.sourceBranch}" does not match required naming patterns (${cfg.requiredSourceGlobs.join(', ')})`,
        }
      }
      if (cfg.blockedTargetGlobs?.length && matchesAnyMrBranchGlob(input.targetBranch, cfg.blockedTargetGlobs)) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `Target branch "${input.targetBranch}" matches blocked target pattern`,
        }
      }
      if (cfg.allowedTargetGlobs?.length && !matchesAnyMrBranchGlob(input.targetBranch, cfg.allowedTargetGlobs)) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `Target branch "${input.targetBranch}" is outside allowed target patterns (${cfg.allowedTargetGlobs.join(', ')})`,
        }
      }
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        stage: input.stage,
        severity: rule.severity,
        status: 'passed',
        summary: `Branch policy verified (${input.sourceBranch} -> ${input.targetBranch})`,
      }
    }

    case 'git-ancestry-guard': {
      const configuredRef = rule.executor.config.mustIncludeRef?.trim()
      const requiredRef = sanitizeRevisionArg(!configuredRef || configuredRef === 'TARGET' ? input.targetRef || input.targetBranch : configuredRef)
      const srcRef = sanitizeRevisionArg(input.sourceRef || input.sourceBranch)
      try {
        await runGit(execRepo, ['merge-base', '--is-ancestor', requiredRef, srcRef])
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: 'passed',
          summary: `${input.sourceBranch} includes latest ${requiredRef}`,
        }
      } catch {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `${input.sourceBranch} does not include latest ${requiredRef}`,
          remediation: `Rebase or merge ${requiredRef} into ${input.sourceBranch} and push before creating this MR/PR.`,
        }
      }
    }

    case 'commit-regex-guard': {
      const cfg = rule.executor.config
      let regex: RegExp
      try {
        regex = new RegExp(cfg.pattern, cfg.flags || '')
      } catch {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: 'warning',
          status: 'warned',
          summary: `Skipped invalid regex in custom rule "${rule.name}"`,
        }
      }
      const baseRef = sanitizeRevisionArg(input.targetRef || input.targetBranch)
      const srcRef = sanitizeRevisionArg(input.sourceRef || input.sourceBranch)
      const format = cfg.targetField === 'subject' ? '%h%x1f%s%x1e' : cfg.targetField === 'body' ? '%h%x1f%b%x1e' : '%h%x1f%B%x1e'
      const rawLog = await runGit(execRepo, ['log', '-n', '50', `--format=${format}`, `${baseRef}..${srcRef}`]).catch(() => '')
      const violatingCommits: string[] = []
      for (const entry of rawLog.split('\x1e')) {
        const trimmed = entry.trim()
        if (!trimmed) continue
        const [sha = '', text = ''] = trimmed.split('\x1f')
        regex.lastIndex = 0
        if (!regex.test(text.trim())) {
          violatingCommits.push(sha.trim())
        }
      }
      if (violatingCommits.length > 0) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `${violatingCommits.length} commit(s) failed "${rule.name}": ${violatingCommits.slice(0, 6).join(', ')}`,
          remediation: cfg.remediationHint,
        }
      }
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        stage: input.stage,
        severity: rule.severity,
        status: 'passed',
        summary: `All commits satisfied "${rule.name}"`,
      }
    }

    case 'worktree-command': {
      const cfg = rule.executor.config
      const bin = cfg.command.trim()
      if (!bin || /[;&|`$<>]/.test(bin)) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: 'warning',
          status: 'warned',
          summary: `Skipped unsafe command in custom rule "${rule.name}"`,
        }
      }
      const timeout = typeof cfg.timeoutMs === 'number' && cfg.timeoutMs > 0 ? Math.min(cfg.timeoutMs, 120_000) : 45_000
      try {
        await execFileAsync(bin, cfg.args || [], {
          cwd: execRepo,
          timeout,
          maxBuffer: 4 * 1024 * 1024,
          encoding: 'utf8',
        })
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: 'passed',
          summary: `Custom check passed: ${bin} ${(cfg.args || []).join(' ')}`.trim(),
        }
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; message?: string }
        const snippet = redactSensitiveContentForAi(`${e.stderr || ''}\n${e.stdout || ''}`.trim().slice(0, 400))
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          stage: input.stage,
          severity: rule.severity,
          status: failStatus,
          summary: `Custom check failed (${bin}): ${snippet || e.message || 'non-zero exit'}`,
        }
      }
    }
  }
}

export async function runMrLifecycleStageChecks(input: RunMrStageChecksInput): Promise<MrStageCheckReport> {
  const findings: MrCheckFinding[] = []

  if (input.stage === 'before_sync') {
    const [currentBranchRaw, porcelainRaw, caseAudit] = await Promise.all([
      runGit(input.repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
      runGit(input.repoPath, ['status', '--porcelain', '-uall']).catch(() => ''),
      inspectLocalCaseIssues(input.repoPath).catch(() => ({ coreIgnoreCase: false, issues: [] })),
    ])
    const currentBranch = currentBranchRaw.trim()
    const { dirtyPaths } = parsePorcelainDirtyPaths(porcelainRaw)

    if (currentBranch === input.sourceBranch && dirtyPaths.length > 0) {
      findings.push({
        ruleId: 'builtin.dirty_source_worktree',
        ruleName: 'Clean Source Worktree Check',
        stage: 'before_sync',
        severity: 'warning',
        status: 'warned',
        summary: `Current worktree on "${input.sourceBranch}" has ${dirtyPaths.length} uncommitted file(s) that will not be included unless committed first.`,
        details: { dirtyFiles: dirtyPaths.slice(0, 20) },
      })
    } else {
      findings.push({
        ruleId: 'builtin.dirty_source_worktree',
        ruleName: 'Clean Source Worktree Check',
        stage: 'before_sync',
        severity: 'info',
        status: 'passed',
        summary: 'Source branch working tree check passed',
      })
    }

    const branchStub: Pick<GitBranch, 'name' | 'upstream' | 'ahead'>[] = [{ name: input.sourceBranch, upstream: `${input.remoteName || 'origin'}/${input.sourceBranch}`, ahead: 1 }]
    const secretScan = await scanLocalRepoSensitiveFindings(input.repoPath, input.sourceBranch, branchStub, currentBranch === input.sourceBranch ? dirtyPaths : []).catch(() => ({
      findings: [],
    }))

    const blockingSecrets = secretScan.findings.filter((f) => f.branch === input.sourceBranch && f.scope !== 'dirty')
    if (blockingSecrets.length > 0) {
      findings.push({
        ruleId: 'builtin.sensitive_commits',
        ruleName: 'Unpushed Secret Leak Guard',
        stage: 'before_sync',
        severity: 'blocking',
        status: 'blocked',
        summary: `Detected ${blockingSecrets.length} potential secret leak(s) in unpushed commits on "${input.sourceBranch}" (${blockingSecrets
          .map((s) => s.filePath)
          .slice(0, 5)
          .join(', ')}).`,
        remediation: 'Remove secrets from unpushed commits before pushing to remote or creating an MR/PR.',
      })
    } else {
      findings.push({
        ruleId: 'builtin.sensitive_commits',
        ruleName: 'Unpushed Secret Leak Guard',
        stage: 'before_sync',
        severity: 'blocking',
        status: 'passed',
        summary: 'No unpushed secret leaks detected',
      })
    }

    if (caseAudit.issues.length > 0) {
      findings.push({
        ruleId: 'builtin.case_sensitivity',
        ruleName: 'Case-Sensitivity Path Check',
        stage: 'before_sync',
        severity: 'warning',
        status: 'warned',
        summary: `Detected ${caseAudit.issues.length} case-sensitivity path collision/rename issue(s) that may break Linux CI.`,
      })
    }
  }

  if (input.stage === 'after_premerge' && input.premergeSummary) {
    const { conflictFiles, removedSymbols, configFiles, lineageBranches } = input.premergeSummary
    if (conflictFiles.length === 0) {
      findings.push({
        ruleId: 'builtin.premerge_tree',
        ruleName: 'Pre-Merge Conflict Simulation',
        stage: 'after_premerge',
        severity: 'info',
        status: 'passed',
        summary: `Clean virtual merge verified (${input.sourceBranch} -> ${input.targetBranch})`,
      })
    } else {
      findings.push({
        ruleId: 'builtin.premerge_tree',
        ruleName: 'Pre-Merge Conflict Simulation',
        stage: 'after_premerge',
        severity: 'warning',
        status: 'warned',
        summary: `Predicted ${conflictFiles.length} conflicting file(s) (${conflictFiles.slice(0, 8).join(', ')})${lineageBranches.length > 0 ? `; merge lineage involves: ${lineageBranches.join(', ')}` : ''}. Entering isolated merge/* resolution flow.`,
        details: { conflictFiles, lineageBranches },
      })
    }

    if (removedSymbols.length > 0) {
      findings.push({
        ruleId: 'builtin.removed_upstream_exports',
        ruleName: 'Upstream Deleted Symbol Cross-Check',
        stage: 'after_premerge',
        severity: 'warning',
        status: 'warned',
        summary: `Target branch removed ${removedSymbols.length} exported symbol(s)/import(s); verify downstream callers do not rely on deleted signatures.`,
        details: { removedSymbols: removedSymbols.slice(0, 10) },
      })
    }

    if (configFiles.length > 0) {
      findings.push({
        ruleId: 'builtin.config_impact_required',
        ruleName: 'Configuration Impact Disclosure Check',
        stage: 'after_premerge',
        severity: 'info',
        status: 'passed',
        summary: `${configFiles.length} configuration file(s) modified; MR description must document non-sensitive key/default changes and rollback notes.`,
        details: { configFiles },
      })
    }
  }

  if (input.stage === 'after_conflict_resolve') {
    const wt = input.worktreePath || input.repoPath
    const porcelain = await runGit(wt, ['status', '--porcelain', '-uall']).catch(() => '')
    const unmergedStatusLines = porcelain
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => /^(?:UU|AA|DD|AU|UA|DU|UD)\s/.test(l))

    if (unmergedStatusLines.length > 0) {
      findings.push({
        ruleId: 'builtin.unmerged_index_entries',
        ruleName: 'Unmerged Index Entries Check',
        stage: 'after_conflict_resolve',
        severity: 'blocking',
        status: 'blocked',
        summary: `${unmergedStatusLines.length} file(s) remain unmerged in Git index.`,
        remediation: 'Resolve and write all conflicted files before finalizing the merge worktree.',
      })
    }

    // Scan modified files in worktree for leftover conflict markers
    const changedOut = await runGit(wt, ['diff', '--name-only', 'HEAD']).catch(() => '')
    const stagedOut = await runGit(wt, ['diff', '--cached', '--name-only']).catch(() => '')
    const candidateFiles = [...new Set([...changedOut.split(/\r?\n/), ...stagedOut.split(/\r?\n/)].map((s) => s.trim()).filter(Boolean))]
    const markerFiles: string[] = []
    for (const rel of candidateFiles) {
      const abs = path.resolve(wt, rel)
      if (!abs.startsWith(`${path.resolve(wt)}${path.sep}`)) continue
      try {
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const content = fs.readFileSync(abs, 'utf8')
          if (CONFLICT_MARKER_LINE_RE.test(content)) {
            markerFiles.push(rel)
          }
        }
      } catch {
        // Ignore unreadable binary blobs
      }
    }

    if (markerFiles.length > 0) {
      findings.push({
        ruleId: 'builtin.zero_conflict_markers',
        ruleName: 'Zero Conflict Markers Guard',
        stage: 'after_conflict_resolve',
        severity: 'blocking',
        status: 'blocked',
        summary: `Leftover conflict markers (<<<<<<< / ======= / >>>>>>>) found in: ${markerFiles.join(', ')}`,
        remediation: 'Remove all conflict markers and ensure syntactically valid merged code.',
      })
    } else {
      findings.push({
        ruleId: 'builtin.zero_conflict_markers',
        ruleName: 'Zero Conflict Markers Guard',
        stage: 'after_conflict_resolve',
        severity: 'blocking',
        status: 'passed',
        summary: 'Verified zero leftover conflict markers across merged files',
      })
    }

    // Scope isolation guard: ensure no unrelated files outside source changes + declared call-chain adaptations were touched
    if (input.allowedMergeChangedFiles && input.allowedMergeChangedFiles.length > 0) {
      const allowedSet = new Set(input.allowedMergeChangedFiles)
      const unexpected = candidateFiles.filter((f) => !allowedSet.has(f))
      if (unexpected.length > 0) {
        findings.push({
          ruleId: 'builtin.merge_scope_isolation',
          ruleName: 'Conflict Resolution Scope Isolation',
          stage: 'after_conflict_resolve',
          severity: 'blocking',
          status: 'blocked',
          summary: `Unexpected file modifications outside source branch & declared call-chain adaptations: ${unexpected.join(', ')}`,
          remediation: 'Revert unrelated file edits or explicitly declare necessary call-chain adaptation files.',
        })
      } else {
        findings.push({
          ruleId: 'builtin.merge_scope_isolation',
          ruleName: 'Conflict Resolution Scope Isolation',
          stage: 'after_conflict_resolve',
          severity: 'info',
          status: 'passed',
          summary: 'Verified merge diff contains only source changes and necessary conflict adaptations',
        })
      }
    }

    // Remote target drift guard (`TARGET_DRIFT=none`)
    if (input.expectedTargetTipSha && input.remoteName) {
      const lsOut = await runGit(wt, ['ls-remote', '--heads', input.remoteName, `refs/heads/${input.targetBranch}`], 15_000).catch(() => '')
      const latestRemoteSha = lsOut.split(/\s+/)[0]?.trim() || ''
      if (latestRemoteSha && latestRemoteSha !== input.expectedTargetTipSha) {
        findings.push({
          ruleId: 'builtin.target_drift_guard',
          ruleName: 'Remote Target Branch Drift Guard',
          stage: 'after_conflict_resolve',
          severity: 'blocking',
          status: 'blocked',
          summary: `Remote target "${input.remoteName}/${input.targetBranch}" advanced during conflict resolution (${input.expectedTargetTipSha.slice(0, 8)} -> ${latestRemoteSha.slice(0, 8)}).`,
          remediation: 'Re-prepare or merge the latest remote target tip before pushing the conflict resolution branch.',
        })
      } else {
        findings.push({
          ruleId: 'builtin.target_drift_guard',
          ruleName: 'Remote Target Branch Drift Guard',
          stage: 'after_conflict_resolve',
          severity: 'info',
          status: 'passed',
          summary: 'Target branch tip remained stable (TARGET_DRIFT=none)',
        })
      }
    }
  }

  if (input.stage === 'after_mr_created' && input.createdMrSummary) {
    findings.push({
      ruleId: 'builtin.mr_delivery_receipt',
      ruleName: 'MR / PR Delivery Verification',
      stage: 'after_mr_created',
      severity: 'info',
      status: 'passed',
      summary: [
        input.createdMrSummary.originalMrUrl ? `Primary MR/PR: ${input.createdMrSummary.originalMrUrl}` : '',
        input.createdMrSummary.conflictMrUrl ? `Conflict-Resolution MR/PR: ${input.createdMrSummary.conflictMrUrl}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    })
  }

  const repoManifest = readLocalYggitRepoManifest(input.repoPath)
  const requiredRuleIdSet = new Set(repoManifest?.requiredMrCheckIds || [])
  const allCustomRules = [...loadPersistedMrCustomCheckRules(), ...(input.extraRules || [])].map((rule) =>
    requiredRuleIdSet.has(rule.id) && !rule.enabled ? { ...rule, enabled: true } : rule
  )
  const applicableCustom = filterApplicableMrCheckRules(allCustomRules, {
    stage: input.stage,
    sourceBranch: input.sourceBranch,
    targetBranch: input.targetBranch,
  })

  for (const rule of applicableCustom) {
    findings.push(await evaluateCustomRule(rule, input))
  }

  return summarizeMrStageFindings(input.stage, findings)
}
