import fs from 'node:fs'
import path from 'node:path'

import { parseRemoteOriginHost, type WorkdeskBatchReasonCode } from '@/lib/workdesk/batch-queue-types'
import { runLocalGit } from '@/services/git/local-auth'
import { resolveGitRepo } from '@/services/git/read'
import { resolveLocalRepoLockKey } from '@/services/git/repo-lock'

export interface RepoOperabilityOptions {
  targetBranch?: string
  explicitRemote?: string
  requiresCheckout?: boolean
  blockIfDirtyOnTargetBranch?: boolean
  requireRemote?: boolean
}

export interface RepoOperabilityResult {
  operable: boolean
  repoPath: string
  repoKey: string
  currentBranch: string
  targetRemote?: string
  originHost: string
  hasConflicts: boolean
  hasLockFile: boolean
  isDirty: boolean
  reasonCode?: WorkdeskBatchReasonCode
  reasonMessage?: string
  suggestion?: string
}

const UNMERGED_STATUS_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])
// Rely on rebase-merge/rebase-apply rather than REBASE_HEAD, which Git can leave behind after `rebase --continue`.
const IN_PROGRESS_STATE_FILES = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'] as const

const IN_PROGRESS_STATE_LABELS: Record<(typeof IN_PROGRESS_STATE_FILES)[number], string> = {
  MERGE_HEAD: '合并分支（Merge）',
  'rebase-merge': '变基（Rebase）',
  'rebase-apply': '变基（Rebase）',
  CHERRY_PICK_HEAD: '拣选提交（Cherry-pick）',
  REVERT_HEAD: '回滚提交（Revert）',
  BISECT_LOG: '二分排查（Bisect）',
}

function parsePorcelainSummary(porcelainOutput: string): { conflicts: string[]; dirty: string[] } {
  const conflicts: string[] = []
  const dirty: string[] = []
  if (!porcelainOutput) return { conflicts, dirty }
  for (const line of porcelainOutput.split(/\r?\n/)) {
    const trimmedEnd = line.trimEnd()
    if (trimmedEnd.length < 3) continue
    const code = trimmedEnd.slice(0, 2)
    const filePath = trimmedEnd.slice(3).trim()
    const baseName = filePath.split('/').pop() || filePath
    if (UNMERGED_STATUS_CODES.has(code)) {
      if (baseName) conflicts.push(baseName)
    } else if (baseName) {
      dirty.push(baseName)
    }
  }
  return { conflicts, dirty }
}

function summarizeFileNames(names: string[], limit = 2): string {
  if (names.length === 0) return ''
  const head = names.slice(0, limit).join(', ')
  return names.length > limit ? `${head} 等 ${names.length} 个文件` : head
}

function resolveGitDirAbsolute(repoPath: string, gitDirRaw: string): string {
  const trimmed = gitDirRaw.trim()
  if (!trimmed) return path.join(repoPath, '.git')
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(repoPath, trimmed)
}

async function resolveRemoteAndOrigin(
  repoPath: string,
  targetBranch?: string,
  explicitRemote?: string
): Promise<{ targetRemote?: string; originHost: string; hasAnyRemote: boolean }> {
  let remotes: string[] = []
  try {
    const res = await runLocalGit(repoPath, ['remote'])
    remotes = res.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  } catch {
    remotes = []
  }

  if (remotes.length === 0) {
    return { targetRemote: undefined, originHost: 'local', hasAnyRemote: false }
  }

  let selectedRemote = explicitRemote?.trim() || ''
  if (!selectedRemote && targetBranch?.trim()) {
    try {
      const cfg = await runLocalGit(repoPath, ['config', `branch.${targetBranch.trim()}.remote`])
      const configured = cfg.stdout.trim()
      if (configured && remotes.includes(configured)) {
        selectedRemote = configured
      }
    } catch {
      // Ignore missing per-branch remote config
    }
  }
  if (!selectedRemote) {
    selectedRemote = remotes.includes('origin') ? 'origin' : remotes[0]
  }
  if (selectedRemote && !remotes.includes(selectedRemote)) {
    return { targetRemote: selectedRemote, originHost: 'local', hasAnyRemote: false }
  }

  let remoteUrl = ''
  try {
    const urlRes = await runLocalGit(repoPath, ['remote', 'get-url', selectedRemote])
    remoteUrl = urlRes.stdout.trim()
  } catch {
    remoteUrl = ''
  }

  return {
    targetRemote: selectedRemote,
    originHost: parseRemoteOriginHost(remoteUrl),
    hasAnyRemote: Boolean(selectedRemote),
  }
}

/**
 * Perform strictly read-only local Git pre-flight operability checks before any branch switch or batch mutation.
 * Never invokes destructive recovery commands such as `reset`, `checkout --`, `restore`, `clean`, or `--abort`.
 */
export async function checkLocalRepoOperability(repoInput: string, options: RepoOperabilityOptions = {}): Promise<RepoOperabilityResult> {
  const trimmedInput = typeof repoInput === 'string' ? repoInput.trim() : ''
  if (!trimmedInput) {
    return {
      operable: false,
      repoPath: '',
      repoKey: 'local:missing',
      currentBranch: '',
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: false,
      isDirty: false,
      reasonCode: 'repo_not_found',
      reasonMessage: '仓库路径为空或不存在',
      suggestion: '请检查项目目录是否存在后重试',
    }
  }

  let repoPath = ''
  try {
    repoPath = await resolveGitRepo(trimmedInput)
  } catch {
    return {
      operable: false,
      repoPath: trimmedInput,
      repoKey: `local:${trimmedInput}`,
      currentBranch: '',
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: false,
      isDirty: false,
      reasonCode: 'repo_not_found',
      reasonMessage: '本地仓库目录不存在或不是有效的 Git 仓库',
      suggestion: '请确认仓库本地路径有效后重试',
    }
  }

  if (!fs.existsSync(repoPath)) {
    return {
      operable: false,
      repoPath,
      repoKey: resolveLocalRepoLockKey(repoPath),
      currentBranch: '',
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: false,
      isDirty: false,
      reasonCode: 'repo_not_found',
      reasonMessage: '本地仓库目录不存在',
      suggestion: '请确认目录未被移动或删除',
    }
  }

  const repoKey = resolveLocalRepoLockKey(repoPath)

  let gitDir = path.join(repoPath, '.git')
  try {
    const gitDirRes = await runLocalGit(repoPath, ['rev-parse', '--git-dir'])
    gitDir = resolveGitDirAbsolute(repoPath, gitDirRes.stdout)
  } catch {
    return {
      operable: false,
      repoPath,
      repoKey,
      currentBranch: '',
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: false,
      isDirty: false,
      reasonCode: 'repo_not_found',
      reasonMessage: '无法识别有效的 Git 元数据目录',
      suggestion: '请检查仓库完整性',
    }
  }

  const indexLockPath = path.join(gitDir, 'index.lock')
  if (fs.existsSync(indexLockPath)) {
    return {
      operable: false,
      repoPath,
      repoKey,
      currentBranch: '',
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: true,
      isDirty: false,
      reasonCode: 'repo_lock_busy',
      reasonMessage: '检测到 .git/index.lock 正在被其他 Git 进程占用',
      suggestion: '请等待其他 Git 操作结束后再试',
    }
  }

  let porcelain = ''
  try {
    const statusRes = await runLocalGit(repoPath, ['--no-optional-locks', 'status', '--porcelain=v1'])
    porcelain = statusRes.stdout
  } catch {
    try {
      const fallbackRes = await runLocalGit(repoPath, ['status', '--porcelain=v1'])
      porcelain = fallbackRes.stdout
    } catch {
      porcelain = ''
    }
  }
  const { conflicts: conflictFiles, dirty: dirtyFiles } = parsePorcelainSummary(porcelain)

  for (const stateFile of IN_PROGRESS_STATE_FILES) {
    if (fs.existsSync(path.join(gitDir, stateFile))) {
      const stateLabel = IN_PROGRESS_STATE_LABELS[stateFile]
      const fileHint = conflictFiles.length > 0 ? `，冲突文件：${summarizeFileNames(conflictFiles, 3)}` : ''
      return {
        operable: false,
        repoPath,
        repoKey,
        currentBranch: '',
        originHost: 'local',
        hasConflicts: true,
        hasLockFile: false,
        isDirty: true,
        reasonCode: 'conflict_in_progress',
        reasonMessage: `处于未完成的中间态：正在${stateLabel}${fileHint}，已停止操作以保护现场`,
        suggestion: '需先人工完成冲突解决并结束当前 Git 状态后再同步',
      }
    }
  }

  let currentBranch = ''
  try {
    const headRes = await runLocalGit(repoPath, ['symbolic-ref', '--short', 'HEAD'])
    currentBranch = headRes.stdout.trim()
  } catch {
    try {
      const abbrevRes = await runLocalGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
      currentBranch = abbrevRes.stdout.trim()
    } catch {
      currentBranch = ''
    }
  }

  if (conflictFiles.length > 0) {
    return {
      operable: false,
      repoPath,
      repoKey,
      currentBranch,
      originHost: 'local',
      hasConflicts: true,
      hasLockFile: false,
      isDirty: true,
      reasonCode: 'conflict_in_progress',
      reasonMessage: `工作区存在合并冲突：${summarizeFileNames(conflictFiles, 3)}，已停止操作`,
      suggestion: '需先人工解决冲突并提交后再同步',
    }
  }

  const isDirty = dirtyFiles.length > 0
  const targetBranch = options.targetBranch?.trim()
  const isTargetCheckedOut = Boolean(targetBranch && currentBranch && currentBranch === targetBranch)

  if (isDirty && (options.requiresCheckout || (options.blockIfDirtyOnTargetBranch !== false && isTargetCheckedOut))) {
    const dirtySummary = summarizeFileNames(dirtyFiles, 2)
    return {
      operable: false,
      repoPath,
      repoKey,
      currentBranch,
      originHost: 'local',
      hasConflicts: false,
      hasLockFile: false,
      isDirty: true,
      reasonCode: 'dirty_worktree',
      reasonMessage: options.requiresCheckout
        ? `工作区有未提交改动：\`${currentBranch || 'HEAD'}\` 存在 ${dirtySummary}，无法安全切换分支`
        : `工作区有未提交改动：当前停留在 \`${targetBranch}\` 且有 ${dirtySummary}，已安全跳过`,
      suggestion: '可先暂存（Stash）或提交改动后再重试',
    }
  }

  const remoteInfo = await resolveRemoteAndOrigin(repoPath, targetBranch, options.explicitRemote)
  if (options.requireRemote && !remoteInfo.hasAnyRemote) {
    return {
      operable: false,
      repoPath,
      repoKey,
      currentBranch,
      targetRemote: remoteInfo.targetRemote,
      originHost: remoteInfo.originHost,
      hasConflicts: false,
      hasLockFile: false,
      isDirty,
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: remoteInfo.targetRemote ? `未找到名为 "${remoteInfo.targetRemote}" 的远程仓库配置` : '当前仓库未配置任何远程仓库',
      suggestion: '请先检查 Git 远程源配置后再同步',
    }
  }

  return {
    operable: true,
    repoPath,
    repoKey,
    currentBranch,
    targetRemote: remoteInfo.targetRemote,
    originHost: remoteInfo.originHost,
    hasConflicts: false,
    hasLockFile: false,
    isDirty,
  }
}
