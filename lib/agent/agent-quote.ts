'use client'

import { useCallback } from 'react'

import { tNow } from '@/lib/i18n/current'
import { PRESET_SKILL_BY_ID } from '@/lib/skills/presets'

export type AgentQuoteKind = 'branch' | 'commit' | 'file' | 'folder' | 'tag' | 'remote' | 'worktree' | 'stash' | 'task' | 'skill' | 'code' | 'reply'

export type AgentQuoteTarget = 'sidebar' | 'bottom' | 'auto'

export interface AgentReference {
  title: string
  kind?: AgentQuoteKind
  prompt?: string
  context?: string
  repoId?: string
  repoAlias?: string
  branch?: string
  commit?: string
  path?: string
  folder?: string
  tag?: string
  remote?: string
  worktree?: string
  stash?: string
  summary?: string
  taskId?: string
  skillId?: string
  itemId?: string
  solution?: string
  scope?: string
  [key: string]: unknown
}

export interface AgentOpenEventDetail {
  reference?: AgentReference
  references?: AgentReference[]
  mode?: 'append' | 'replace'
  prompt?: string
  target?: AgentQuoteTarget
  autoSend?: boolean
}

export interface QuoteOptions {
  extraPrompt?: string
  target?: AgentQuoteTarget
  mode?: 'append' | 'replace'
}

/**
 * Checks whether the Agent sidebar is currently open.
 * Uses DOM dataset flag or query selector to work seamlessly in both React and non-React contexts.
 */
export function isAgentSidebarOpen(): boolean {
  if (typeof document === 'undefined') return false
  if (document.documentElement.dataset.agentSidebarOpen !== undefined) {
    return document.documentElement.dataset.agentSidebarOpen === 'true'
  }
  return !!document.querySelector('[data-agent-sidebar]')
}

/**
 * Unified central entry service for quoting references or prompts to Git Agent.
 *
 * Routing logic:
 * - If sidebar is NOT open (collapsed), quotes prioritize the bottom bar (GitAgentBar).
 * - If sidebar IS open, quotes route directly into the sidebar (AgentWorkspace).
 * - Explicit target override ('sidebar' or 'bottom') can be passed in options.
 */
export function quoteToAgent(referenceOrPrompt: AgentReference | AgentReference[] | string, options?: QuoteOptions | string) {
  if (typeof window === 'undefined') return

  const extraPrompt = typeof options === 'string' ? options : options?.extraPrompt
  const preferredTarget = typeof options === 'object' ? options?.target : undefined
  const mode = typeof options === 'object' ? options?.mode : undefined

  let reference: AgentReference | undefined
  let references: AgentReference[] | undefined
  let prompt: string | undefined

  if (typeof referenceOrPrompt === 'string') {
    prompt = referenceOrPrompt
  } else if (Array.isArray(referenceOrPrompt)) {
    const cleaned = referenceOrPrompt.filter(Boolean)
    if (cleaned.length === 0) return
    references = cleaned
    if (cleaned.length === 1) {
      reference = cleaned[0]
      prompt = extraPrompt || cleaned[0].prompt || cleaned[0].title
    } else {
      prompt = extraPrompt || cleaned.map((item) => item.prompt || item.title).join('\n\n')
    }
  } else {
    reference = referenceOrPrompt
    prompt = extraPrompt || reference.prompt || reference.title
  }

  const resolvedTarget: AgentQuoteTarget = preferredTarget && preferredTarget !== 'auto' ? preferredTarget : isAgentSidebarOpen() ? 'sidebar' : 'bottom'

  window.dispatchEvent(
    new CustomEvent<AgentOpenEventDetail>('yggit:agent_open', {
      detail: {
        reference,
        ...(references ? { references } : {}),
        ...(mode ? { mode } : {}),
        prompt,
        target: resolvedTarget,
      },
    })
  )
}

/**
 * Quick helper to send a prompt to Agent respecting open/closed sidebar state.
 */
export function quotePromptToAgent(prompt: string, target?: AgentQuoteTarget) {
  quoteToAgent(prompt, { target })
}

export function quoteBranchToAgent(branch: string, isRemote?: boolean, repoId?: string) {
  const remoteTag = isRemote ? tNow('gitAgent.quotes.remoteSuffix') : ''
  const title = tNow('gitAgent.quotes.branchTitle', { branch })
  const prompt = tNow('gitAgent.quotes.branchPrompt', { branch, remoteTag })
  quoteToAgent({ title, kind: 'branch', branch, repoId, prompt })
}

export function quoteCommitToAgent(commit: { hash: string; summary: string; author?: string }, repoId?: string) {
  const shortHash = commit.hash.slice(0, 7)
  const title = tNow('gitAgent.quotes.commitTitle', { hash: shortHash, summary: commit.summary })
  const prompt = tNow('gitAgent.quotes.commitPrompt', { hash: shortHash, summary: commit.summary })
  quoteToAgent({ title, kind: 'commit', commit: commit.hash, summary: commit.summary, author: commit.author, repoId, prompt })
}

export function quoteFileToAgent(filePath: string, status?: string, repoId?: string) {
  const fileName = filePath.split('/').pop() || filePath
  const title = tNow('gitAgent.quotes.fileTitle', { name: fileName })
  const statusSuffix = status ? ` (${status})` : ''
  const prompt = tNow('gitAgent.quotes.filePrompt', { path: filePath, statusSuffix })
  quoteToAgent({ title, kind: 'file', path: filePath, summary: status, repoId, prompt })
}

export function quoteFolderToAgent(folderPath: string, repoId?: string) {
  const title = tNow('gitAgent.quotes.folderTitle', { path: folderPath })
  const prompt = tNow('gitAgent.quotes.folderPrompt', { path: folderPath })
  quoteToAgent({ title, kind: 'folder', folder: folderPath, repoId, prompt })
}

export function quoteBranchFolderToAgent(folderPath: string, branches: string[], isRemote?: boolean, repoId?: string) {
  const scope = isRemote ? 'remote' : 'local'
  const title = tNow(`gitAgent.branchAudit.quote.${scope}Folder`, { folder: folderPath, count: branches.length })
  const names = branches
    .slice(0, 100)
    .map((b) => `- ${b}`)
    .join('\n')
  const context = `${title}\n${names}`
  const prompt = `${tNow('gitAgent.branchAudit.quote.analyzeFolder')}\n${context}`
  quoteToAgent({ title, kind: 'folder', folder: folderPath, repoId, context, prompt })
}

export function quoteTagToAgent(tagName: string, commitHash?: string, repoId?: string) {
  const title = tNow('gitAgent.quotes.tagTitle', { tag: tagName })
  const commitSuffix = commitHash ? ` (${commitHash.slice(0, 7)})` : ''
  const prompt = tNow('gitAgent.quotes.tagPrompt', { tag: tagName, commitSuffix })
  quoteToAgent({ title, kind: 'tag', tag: tagName, commit: commitHash, repoId, prompt })
}

export function quoteRemoteToAgent(remoteName: string, url?: string, repoId?: string) {
  const title = tNow('gitAgent.quotes.remoteTitle', { remote: remoteName })
  const urlSuffix = url ? ` (${url})` : ''
  const prompt = tNow('gitAgent.quotes.remotePrompt', { remote: remoteName, urlSuffix })
  quoteToAgent({ title, kind: 'remote', remote: remoteName, summary: url, repoId, prompt })
}

export function quoteWorktreeToAgent(worktreePath: string, branch?: string, repoId?: string) {
  const dirName = worktreePath.split('/').pop() || worktreePath
  const title = tNow('gitAgent.quotes.worktreeTitle', { name: dirName })
  const branchSuffix = branch ? tNow('gitAgent.quotes.worktreeBranchSuffix', { branch }) : ''
  const prompt = tNow('gitAgent.quotes.worktreePrompt', { path: worktreePath, branchSuffix })
  quoteToAgent({ title, kind: 'worktree', worktree: worktreePath, branch, repoId, prompt })
}

export function quoteStashToAgent(stashName: string, message?: string, repoId?: string) {
  const title = tNow('gitAgent.quotes.stashTitle', { stash: stashName })
  const msgSuffix = message ? ` (${message})` : ''
  const prompt = tNow('gitAgent.quotes.stashPrompt', { stash: stashName, msgSuffix })
  quoteToAgent({ title, kind: 'stash', stash: stashName, summary: message, repoId, prompt })
}

export function quoteCodeLinesToAgent(params: {
  filePath: string
  startLine: number
  endLine?: number
  code: string
  sideLabel?: string
  branch?: string
  commitHash?: string
  mrNumber?: number
  repoId?: string
  target?: AgentQuoteTarget
}) {
  const start = Math.max(1, Math.floor(params.startLine))
  const end = Math.max(start, Math.floor(params.endLine ?? start))
  const rangeLabel = start === end ? `L${start}` : `L${start}-L${end}`
  const title = `${params.filePath}:${rangeLabel}`
  const trimmedCode = params.code.slice(0, 1600)
  const metaParts = [
    params.sideLabel,
    params.branch ? `branch ${params.branch}` : undefined,
    params.commitHash ? `commit ${params.commitHash.slice(0, 7)}` : undefined,
    params.mrNumber ? `MR/PR #${params.mrNumber}` : undefined,
  ].filter(Boolean)
  const metaSuffix = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : ''
  const prompt = tNow('gitAgent.quotes.codePrompt', { target: title, meta: metaSuffix, code: trimmedCode })
  quoteToAgent(
    {
      title,
      kind: 'code',
      path: params.filePath,
      commit: params.commitHash,
      branch: params.branch,
      repoId: params.repoId,
      context: trimmedCode,
      startLine: start,
      endLine: end,
      prompt,
    },
    { target: params.target }
  )
}

export function quoteWorkdeskTaskToAgent(params: {
  title: string
  prompt?: string
  taskId?: string
  itemId?: string
  repoId?: string
  repoAlias?: string
  branch?: string
  summary?: string
  solution?: string
  scope?: string
  target?: AgentQuoteTarget
  mode?: 'append' | 'replace'
}) {
  const { title, prompt, target, mode, ...rest } = params
  const defaultPrompt = prompt || tNow('gitAgent.quotes.taskDefaultPrompt', { title })
  quoteToAgent(
    {
      title,
      kind: 'task',
      prompt: defaultPrompt,
      ...rest,
    },
    { target, mode }
  )
}

/**
 * Open Agent with an immutable quoted Skill reference (`builtin_yggit_skill_authoring`) so the user simply writes
 * their target monitoring scenario while Agent receives the read-only Skill authoring specification.
 */
export function quoteCreateWorkdeskSkillToAgent(options?: { title?: string; guideContext?: string; target?: AgentQuoteTarget }) {
  const authoringSkill = PRESET_SKILL_BY_ID.get('builtin_yggit_skill_authoring')
  const title = options?.title || authoringSkill?.name || tNow('workdesk.customTasks.addViaAgentBtn') || 'Yggit Skill Authoring Guide'
  const guideContext =
    options?.guideContext ||
    tNow('workdesk.customTasks.agentCreatePrompt') ||
    'Create a new Workdesk monitoring Skill using `create_skill` based on the user description (infer clear title, board lane, repo/branch/path filters, trigger events, and Workdesk enablement).'
  const context = authoringSkill
    ? `Skill: ${authoringSkill.name} (${authoringSkill.id})\n${authoringSkill.description}\n\n${authoringSkill.compactHint || ''}\n\nGoal:\n${guideContext}`.trim()
    : guideContext
  quoteToAgent(
    {
      title,
      kind: 'skill',
      skillId: authoringSkill?.id || 'builtin_yggit_skill_authoring',
      summary: authoringSkill?.description,
      context,
      prompt: guideContext,
    },
    { target: options?.target, mode: 'replace' }
  )
}

/**
 * React hook providing centralized Agent quote capabilities.
 */
export function useAgentQuote() {
  const isSidebarOpen = typeof window !== 'undefined' ? isAgentSidebarOpen() : false

  const quote = useCallback((referenceOrPrompt: AgentReference | AgentReference[] | string, options?: QuoteOptions | string) => {
    quoteToAgent(referenceOrPrompt, options)
  }, [])

  const quoteCommit = useCallback((commit: { hash: string; summary: string; author?: string }, repoId?: string) => {
    quoteCommitToAgent(commit, repoId)
  }, [])

  const quoteBranch = useCallback((branch: string, isRemote?: boolean, repoId?: string) => {
    quoteBranchToAgent(branch, isRemote, repoId)
  }, [])

  const quoteFile = useCallback((filePath: string, status?: string, repoId?: string) => {
    quoteFileToAgent(filePath, status, repoId)
  }, [])

  const quoteFolder = useCallback((folderPath: string, repoId?: string) => {
    quoteFolderToAgent(folderPath, repoId)
  }, [])

  const quoteTag = useCallback((tagName: string, commitHash?: string, repoId?: string) => {
    quoteTagToAgent(tagName, commitHash, repoId)
  }, [])

  const quoteRemote = useCallback((remoteName: string, url?: string, repoId?: string) => {
    quoteRemoteToAgent(remoteName, url, repoId)
  }, [])

  const quoteWorktree = useCallback((worktreePath: string, branch?: string, repoId?: string) => {
    quoteWorktreeToAgent(worktreePath, branch, repoId)
  }, [])

  const quoteStash = useCallback((stashName: string, message?: string, repoId?: string) => {
    quoteStashToAgent(stashName, message, repoId)
  }, [])

  const quotePrompt = useCallback((prompt: string, target?: AgentQuoteTarget) => {
    quotePromptToAgent(prompt, target)
  }, [])

  const quoteCode = useCallback((params: Parameters<typeof quoteCodeLinesToAgent>[0]) => {
    quoteCodeLinesToAgent(params)
  }, [])

  const quoteWorkdeskTask = useCallback((params: Parameters<typeof quoteWorkdeskTaskToAgent>[0]) => {
    quoteWorkdeskTaskToAgent(params)
  }, [])

  return {
    isSidebarOpen,
    quote,
    quoteCommit,
    quoteBranch,
    quoteFile,
    quoteFolder,
    quoteTag,
    quoteRemote,
    quoteWorktree,
    quoteStash,
    quotePrompt,
    quoteCode,
    quoteWorkdeskTask,
  }
}
