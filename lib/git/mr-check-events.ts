export type MrCheckStage = 'before_sync' | 'after_premerge' | 'after_conflict_resolve' | 'after_mr_created'

export type MrCheckSeverity = 'blocking' | 'warning' | 'info'

export type MrCheckExecutorKind = 'builtin' | 'branch-glob-policy' | 'git-ancestry-guard' | 'commit-regex-guard' | 'worktree-command'

export interface MrBranchPolicyConfig {
  allowedTargetGlobs?: string[]
  blockedTargetGlobs?: string[]
  requiredSourceGlobs?: string[]
  blockedSourceGlobs?: string[]
}

export interface MrAncestryGuardConfig {
  /** Required ancestor ref (e.g. "origin/master" or "origin/main"). */
  mustIncludeRef: string
}

export interface MrCommitRegexGuardConfig {
  pattern: string
  flags?: string
  targetField?: 'subject' | 'body' | 'full'
  remediationHint?: string
}

export interface MrWorktreeCommandConfig {
  /** Executable binary name without shell syntax (e.g. "pnpm"). */
  command: string
  args?: string[]
  timeoutMs?: number
}

export interface MrCustomCheckRule {
  id: string
  name: string
  description?: string
  enabled: boolean
  stage: MrCheckStage
  severity: MrCheckSeverity
  /** Optional Team Group IDs (`team_groups.id`); empty/omitted applies to all team members. */
  groupIds?: string[]
  when?: {
    sourceBranchGlobs?: string[]
    targetBranchGlobs?: string[]
  }
  executor:
    | { kind: 'builtin'; config?: Record<string, unknown> }
    | { kind: 'branch-glob-policy'; config: MrBranchPolicyConfig }
    | { kind: 'git-ancestry-guard'; config: MrAncestryGuardConfig }
    | { kind: 'commit-regex-guard'; config: MrCommitRegexGuardConfig }
    | { kind: 'worktree-command'; config: MrWorktreeCommandConfig }
}

export interface MrCheckFinding {
  ruleId: string
  ruleName: string
  stage: MrCheckStage
  severity: MrCheckSeverity
  status: 'passed' | 'warned' | 'blocked'
  summary: string
  remediation?: string
  details?: Record<string, unknown>
}

export interface MrStageCheckReport {
  stage: MrCheckStage
  blocked: boolean
  passedCount: number
  warningCount: number
  blockedCount: number
  findings: MrCheckFinding[]
}

/**
 * Lightweight deterministic branch glob matcher supporting `*` (single segment) and `**` (multi-segment).
 */
export function matchesMrBranchGlob(branchName: string, globPattern: string): boolean {
  const cleanBranch = branchName
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/^origin\//, '')
  const cleanGlob = globPattern.trim()
  if (!cleanGlob) return false
  if (cleanGlob === '*' || cleanGlob === '**') return true

  const escaped = cleanGlob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]+')
    .replace(/__DOUBLE_STAR__/g, '.*')

  return new RegExp(`^${escaped}$`).test(cleanBranch)
}

export function matchesAnyMrBranchGlob(branchName: string, globs?: string[]): boolean {
  if (!globs || globs.length === 0) return true
  return globs.some((glob) => matchesMrBranchGlob(branchName, glob))
}

export function filterApplicableMrCheckRules(
  rules: MrCustomCheckRule[],
  params: {
    stage: MrCheckStage
    sourceBranch: string
    targetBranch: string
  }
): MrCustomCheckRule[] {
  return rules.filter((rule) => {
    if (!rule.enabled || rule.stage !== params.stage) return false
    if (rule.when?.sourceBranchGlobs?.length && !matchesAnyMrBranchGlob(params.sourceBranch, rule.when.sourceBranchGlobs)) {
      return false
    }
    if (rule.when?.targetBranchGlobs?.length && !matchesAnyMrBranchGlob(params.targetBranch, rule.when.targetBranchGlobs)) {
      return false
    }
    return true
  })
}

export function summarizeMrStageFindings(stage: MrCheckStage, findings: MrCheckFinding[]): MrStageCheckReport {
  let passedCount = 0
  let warningCount = 0
  let blockedCount = 0
  for (const item of findings) {
    if (item.status === 'blocked') blockedCount += 1
    else if (item.status === 'warned') warningCount += 1
    else passedCount += 1
  }
  return {
    stage,
    blocked: blockedCount > 0,
    passedCount,
    warningCount,
    blockedCount,
    findings,
  }
}
