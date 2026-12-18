import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { normalizeWatchCapabilities, type SkillWatchContextCapability } from '@/lib/skills/types'
import { computeTeamScopeHash } from '@/lib/team/scoped-user-config'
import {
  type AgentTaskCategory,
  type AgentTaskOrigin,
  buildDefaultSeededPresetTasks,
  dedupeWorkdeskAgentMatches,
  evaluateAgentTaskAgainstDelta,
  isRetiredWorkdeskPresetTask,
  WORKDESK_TASK_PRESETS,
  type WorkdeskAgentTask,
} from '@/lib/workdesk/agent-tasks'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import type { DeltaSkeletonL0 } from '@/lib/workdesk/delta-types'
import { isWorkdeskBatchCapableTask } from '@/lib/workdesk/task-registry'
import type { WorkCard, WorkdeskStoreData, WorkItem } from '@/lib/workdesk/types'
import { findGlobalActiveRunById } from '@/services/agent/active-runs-registry'
import { listLatestStagedDeltaBundles, readStagedDeltaBundle } from '@/services/git/workdesk-delta-store'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

interface AgentTaskStoreFile {
  version: 1
  initialized?: boolean
  dismissedPresetIds?: string[]
  tasks: WorkdeskAgentTask[]
}

function getRootDir(baseDir?: string): string {
  if (baseDir) return baseDir
  const status = getClientTeamBindingStatus()
  if (status.connected && !status.paused && status.serverOrigin && status.user?.id) {
    const hash = computeTeamScopeHash(status.serverOrigin, status.user.id)
    return path.join(DATA_DIR, 'git-workdesk', `team-${hash}`)
  }
  return path.join(DATA_DIR, 'git-workdesk')
}

function getAgentTasksFilePath(baseDir?: string): string {
  return path.join(getRootDir(baseDir), 'agent-tasks.json')
}

function getWorkdeskStoreFilePath(baseDir?: string): string {
  return path.join(getRootDir(baseDir), 'workdesk-store.json')
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
}

export function readServerWorkdeskStore(baseDir?: string): WorkdeskStoreData | null {
  const filePath = getWorkdeskStoreFilePath(baseDir)
  try {
    if (!fs.existsSync(filePath)) return null
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as WorkdeskStoreData
  } catch {
    return null
  }
}

export function writeServerWorkdeskStore(payload: WorkdeskStoreData, baseDir?: string): void {
  const filePath = getWorkdeskStoreFilePath(baseDir)
  ensureDir(path.dirname(filePath))
  const tmpPath = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

function readRawAgentStoreFile(baseDir?: string): AgentTaskStoreFile | null {
  const filePath = getAgentTasksFilePath(baseDir)
  try {
    if (!fs.existsSync(filePath)) return null
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as AgentTaskStoreFile
    if (!Array.isArray(parsed?.tasks)) return null
    return parsed
  } catch {
    return null
  }
}

function writeAgentStoreFile(payload: AgentTaskStoreFile, baseDir?: string): void {
  const filePath = getAgentTasksFilePath(baseDir)
  ensureDir(path.dirname(filePath))
  const tmpPath = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify({ ...payload, version: 1, initialized: true }), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

export function listServerAgentTasks(baseDir?: string): WorkdeskAgentTask[] {
  const raw = readRawAgentStoreFile(baseDir)
  if (!raw) {
    const seeded = buildDefaultSeededPresetTasks()
    writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: [], tasks: seeded }, baseDir)
    return seeded
  }
  const activeTasks = raw.tasks.filter((task) => !isRetiredWorkdeskPresetTask(task))
  const dismissed = new Set(raw.dismissedPresetIds || [])
  const existingKeys = new Set(activeTasks.flatMap((t) => [t.id, t.presetId, t.skillId].filter((v): v is string => Boolean(v))))
  let storeChanged = activeTasks.length !== raw.tasks.length
  for (const def of buildDefaultSeededPresetTasks()) {
    if (dismissed.has(def.presetId || '') || dismissed.has(def.skillId || '') || existingKeys.has(def.id) || existingKeys.has(def.presetId || '')) {
      continue
    }
    activeTasks.push(def)
    storeChanged = true
  }
  const cleanedTasks = activeTasks.map((task) => {
    if (task.activeRunId && !findGlobalActiveRunById(task.activeRunId)) {
      storeChanged = true
      const next: WorkdeskAgentTask = {
        ...task,
        lastRunId: task.lastRunId || task.activeRunId,
        lastRunAt: task.lastRunAt || Date.now(),
        lastRunStatus: task.lastRunStatus || 'error',
        lastRunMessage: task.lastRunMessage || 'Interrupted while background check was active',
      }
      delete next.activeRunId
      delete next.activeSessionId
      delete next.activePhase
      delete next.runningStartedAt
      return next
    }
    return task
  })
  if (storeChanged) {
    writeAgentStoreFile(
      {
        version: 1,
        initialized: true,
        dismissedPresetIds: raw.dismissedPresetIds || [],
        tasks: cleanedTasks,
      },
      baseDir
    )
  }
  return cleanedTasks
}

export function isSystemWorkdeskTaskId(taskId: string, baseDir?: string): boolean {
  const store = readServerWorkdeskStore(baseDir)
  if (store?.cards?.some((c) => c.id === taskId && c.categorySource !== 'agent')) {
    return true
  }
  return /^(sync-default-branches|standard-repo-hygiene|standard-project-organization|code-review-pending-push|worktree-parallel-dev|merge-diverged-branches)$/.test(taskId.trim())
}

function hydrateServerStoreCardsAndItems(store: WorkdeskStoreData | null): { cards: WorkCard[]; items: WorkItem[] } {
  if (!store) return { cards: [], items: [] }
  const hasExplicitCards = Array.isArray(store.cards) && store.cards.length > 0
  const hasExplicitItems = Array.isArray(store.items) && store.items.length > 0
  if (hasExplicitCards && hasExplicitItems) {
    return { cards: store.cards!, items: store.items! }
  }
  const findings = Array.isArray(store.findings) ? store.findings : []
  if (findings.length > 0) {
    const clustered = clusterFindingsToCards(findings)
    return {
      cards: hasExplicitCards ? store.cards! : clustered.cards,
      items: hasExplicitItems ? store.items! : Object.values(clustered.items),
    }
  }
  return { cards: store.cards || [], items: store.items || [] }
}

export function listAllWorkdeskTasksForAgent(
  filter?: { source?: 'all' | 'git' | 'agent'; category?: string },
  baseDir?: string
): {
  agentTasks: WorkdeskAgentTask[]
  systemCards: Array<{ id: string; source: 'git' | 'rule'; title: string; summary: string; categoryId: string; state: string; itemCount: number; updatedAt: number }>
} {
  const srcFilter = filter?.source || 'all'
  const catFilter = filter?.category?.trim().toLowerCase()
  const agentTasks = srcFilter === 'git' ? [] : listServerAgentTasks(baseDir).filter((t) => !catFilter || t.category.toLowerCase() === catFilter)

  const { cards } = hydrateServerStoreCardsAndItems(readServerWorkdeskStore(baseDir))
  const systemCards =
    srcFilter === 'agent'
      ? []
      : cards
          .filter((c) => !catFilter || c.categoryId.toLowerCase() === catFilter)
          .map((c) => ({
            id: c.id,
            source: (c.categorySource === 'rule' ? 'rule' : 'git') as 'git' | 'rule',
            title: c.title,
            summary: c.summary,
            categoryId: c.categoryId,
            state: c.state,
            itemCount: c.itemIds.length,
            supportsBatchQueue: isWorkdeskBatchCapableTask(c.id),
            updatedAt: c.updatedAt,
          }))

  return { agentTasks, systemCards }
}

export function getWorkdeskTaskDetailForAgent(taskId: string, baseDir?: string): Record<string, unknown> | null {
  const trimmed = taskId.trim()
  const agentTask = listServerAgentTasks(baseDir).find((t) => t.id === trimmed)
  if (agentTask) {
    return { source: 'agent', task: agentTask }
  }
  const { cards, items: allItems } = hydrateServerStoreCardsAndItems(readServerWorkdeskStore(baseDir))
  const card = cards.find((c) => c.id === trimmed)
  if (!card) return null
  const items = allItems.filter((item) => item.cardId === card.id)
  return {
    source: card.categorySource === 'rule' ? 'rule' : 'git',
    supportsBatchQueue: isWorkdeskBatchCapableTask(card.id),
    card,
    items: items.slice(0, 30),
    totalItems: items.length,
  }
}

export interface CreateAgentTaskInput {
  title: string
  description?: string
  instruction: string
  category?: AgentTaskCategory
  origin?: AgentTaskOrigin
  skillId?: string
  presetId?: string
  repoFilter?: string[]
  branchFilter?: string[]
  pathFilter?: string[]
  events?: Array<'revisit' | 'rewrite' | 'sync'>
  alwaysInclude?: boolean
  priority?: number
  contextCapabilities?: SkillWatchContextCapability[]
  enabled?: boolean
}

export function createServerAgentTask(input: CreateAgentTaskInput, baseDir?: string): WorkdeskAgentTask {
  const preset = input.presetId ? WORKDESK_TASK_PRESETS.find((p) => p.presetId === input.presetId) : undefined
  const now = Date.now()
  const raw = readRawAgentStoreFile(baseDir)
  const existingTasks = raw ? [...raw.tasks] : []
  const normalizedSkillId = input.skillId?.trim()
  if (normalizedSkillId) {
    const existingIdx = existingTasks.findIndex((t) => t.skillId === normalizedSkillId || t.presetId === normalizedSkillId)
    if (existingIdx !== -1) {
      const cur = existingTasks[existingIdx]
      const updatedExisting: WorkdeskAgentTask = {
        ...cur,
        skillId: normalizedSkillId,
        ...(input.title.trim() ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.instruction.trim() ? { instruction: input.instruction.trim() } : {}),
        ...(input.category ? { category: input.category } : {}),
        ...(input.repoFilter !== undefined ? { repoFilter: input.repoFilter } : {}),
        ...(input.branchFilter !== undefined ? { branchFilter: input.branchFilter } : {}),
        ...(input.pathFilter !== undefined ? { pathFilter: input.pathFilter } : {}),
        ...(input.events !== undefined ? { events: input.events } : {}),
        ...(typeof input.alwaysInclude === 'boolean' ? { alwaysInclude: input.alwaysInclude } : {}),
        ...(typeof input.priority === 'number' ? { priority: input.priority } : {}),
        ...(input.contextCapabilities !== undefined ? { contextCapabilities: normalizeWatchCapabilities(input.contextCapabilities) } : {}),
        enabled: input.enabled !== false,
        updatedAt: now,
      }
      existingTasks[existingIdx] = updatedExisting
      writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: raw?.dismissedPresetIds || [], tasks: existingTasks }, baseDir)
      return updatedExisting
    }
  }

  const origin: AgentTaskOrigin = input.origin || (preset ? 'preset' : 'agent')
  const caps = input.contextCapabilities?.length
    ? normalizeWatchCapabilities(input.contextCapabilities)
    : preset?.contextCapabilities?.length
      ? [...preset.contextCapabilities]
      : undefined
  const task: WorkdeskAgentTask = {
    id: `agent_task_${now.toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    source: 'agent',
    origin,
    ...(normalizedSkillId ? { skillId: normalizedSkillId } : {}),
    title: input.title.trim() || preset?.title || 'Custom Watch Task',
    description: (input.description ?? preset?.description ?? '').trim(),
    instruction: input.instruction.trim() || preset?.defaultInstruction || '',
    category: input.category || preset?.category || 'review',
    ...(preset ? { presetId: preset.presetId } : input.presetId ? { presetId: input.presetId } : {}),
    ...(input.repoFilter?.length ? { repoFilter: input.repoFilter } : {}),
    ...(input.branchFilter?.length ? { branchFilter: input.branchFilter } : preset?.defaultScope.branches ? { branchFilter: [...preset.defaultScope.branches] } : {}),
    ...(input.pathFilter?.length ? { pathFilter: input.pathFilter } : preset?.defaultScope.paths ? { pathFilter: [...preset.defaultScope.paths] } : {}),
    ...(input.events?.length ? { events: input.events } : preset?.defaultScope.events ? { events: [...preset.defaultScope.events] } : {}),
    ...(typeof input.alwaysInclude === 'boolean' ? { alwaysInclude: input.alwaysInclude } : {}),
    ...(typeof input.priority === 'number' ? { priority: input.priority } : {}),
    ...(caps?.length ? { contextCapabilities: caps } : {}),
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now,
  }

  const dismissed = (raw?.dismissedPresetIds || []).filter((id) => id !== preset?.presetId && id !== normalizedSkillId)
  existingTasks.unshift(task)
  writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: dismissed, tasks: existingTasks }, baseDir)
  return task
}

export function updateServerAgentTask(
  taskId: string,
  patch: Partial<
    Pick<
      WorkdeskAgentTask,
      | 'title'
      | 'description'
      | 'instruction'
      | 'category'
      | 'skillId'
      | 'repoFilter'
      | 'branchFilter'
      | 'pathFilter'
      | 'events'
      | 'alwaysInclude'
      | 'priority'
      | 'contextCapabilities'
      | 'enabled'
      | 'lastRunAt'
      | 'lastRunStatus'
      | 'lastRunMessage'
      | 'lastResults'
      | 'lastRunId'
      | 'runningStartedAt'
    > & {
      activeRunId?: string | null
      activeSessionId?: string | null
      activePhase?: string | null
    }
  >,
  baseDir?: string
): { ok: true; task: WorkdeskAgentTask } | { ok: false; error: string } {
  if (isSystemWorkdeskTaskId(taskId, baseDir)) {
    return { ok: false, error: `Deterministic system Workdesk task "${taskId}" cannot be modified by Agent tools.` }
  }
  const raw = readRawAgentStoreFile(baseDir)
  const tasks = raw ? [...raw.tasks] : listServerAgentTasks(baseDir)
  const idx = tasks.findIndex((t) => t.id === taskId)
  if (idx === -1) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }
  const current = tasks[idx]
  const contentEdited =
    typeof patch.title === 'string' ||
    typeof patch.description === 'string' ||
    typeof patch.instruction === 'string' ||
    patch.category !== undefined ||
    patch.repoFilter !== undefined ||
    patch.branchFilter !== undefined ||
    patch.pathFilter !== undefined ||
    patch.events !== undefined ||
    patch.alwaysInclude !== undefined ||
    patch.priority !== undefined
  const updated: WorkdeskAgentTask = {
    ...current,
    ...(typeof patch.skillId === 'string' && patch.skillId.trim() ? { skillId: patch.skillId.trim() } : {}),
    ...(typeof patch.title === 'string' && patch.title.trim() ? { title: patch.title.trim() } : {}),
    ...(typeof patch.description === 'string' ? { description: patch.description.trim() } : {}),
    ...(typeof patch.instruction === 'string' && patch.instruction.trim() ? { instruction: patch.instruction.trim() } : {}),
    ...(patch.category ? { category: patch.category } : {}),
    ...(patch.repoFilter !== undefined ? { repoFilter: patch.repoFilter } : {}),
    ...(patch.branchFilter !== undefined ? { branchFilter: patch.branchFilter } : {}),
    ...(patch.pathFilter !== undefined ? { pathFilter: patch.pathFilter } : {}),
    ...(patch.events !== undefined ? { events: patch.events } : {}),
    ...(typeof patch.alwaysInclude === 'boolean' ? { alwaysInclude: patch.alwaysInclude } : {}),
    ...(typeof patch.priority === 'number' ? { priority: patch.priority } : {}),
    ...(patch.contextCapabilities !== undefined ? { contextCapabilities: normalizeWatchCapabilities(patch.contextCapabilities) } : {}),
    ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
    ...(typeof patch.lastRunId === 'string' ? { lastRunId: patch.lastRunId } : {}),
    ...(typeof patch.runningStartedAt === 'number' ? { runningStartedAt: patch.runningStartedAt } : {}),
    ...(typeof patch.activeRunId === 'string' && patch.activeRunId ? { activeRunId: patch.activeRunId } : {}),
    ...(typeof patch.activeSessionId === 'string' && patch.activeSessionId ? { activeSessionId: patch.activeSessionId } : {}),
    ...(typeof patch.activePhase === 'string' ? { activePhase: patch.activePhase } : {}),
    ...(typeof patch.lastRunAt === 'number' ? { lastRunAt: patch.lastRunAt } : {}),
    ...(patch.lastRunStatus !== undefined ? { lastRunStatus: patch.lastRunStatus } : {}),
    ...(patch.lastRunMessage !== undefined ? { lastRunMessage: patch.lastRunMessage } : {}),
    ...(patch.lastResults !== undefined ? { lastResults: patch.lastResults } : {}),
    ...(current.presetId && contentEdited ? { isCustomized: true } : {}),
    updatedAt: Date.now(),
  }
  if (patch.activeRunId === null) {
    delete updated.activeRunId
    delete updated.activeSessionId
    delete updated.activePhase
    delete updated.runningStartedAt
  }
  if (patch.activeSessionId === null) delete updated.activeSessionId
  if (patch.activePhase === null) delete updated.activePhase
  tasks[idx] = updated
  writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: raw?.dismissedPresetIds || [], tasks }, baseDir)
  return { ok: true, task: updated }
}

export function deleteServerAgentTask(taskId: string, baseDir?: string): { ok: true; deletedId: string } | { ok: false; error: string } {
  if (isSystemWorkdeskTaskId(taskId, baseDir)) {
    return { ok: false, error: `Deterministic system Workdesk task "${taskId}" cannot be deleted by Agent tools.` }
  }
  const raw = readRawAgentStoreFile(baseDir)
  const tasks = raw ? [...raw.tasks] : listServerAgentTasks(baseDir)
  const target = tasks.find((t) => t.id === taskId)
  if (!target) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }
  const next = tasks.filter((t) => t.id !== taskId)
  const dismissed = new Set(raw?.dismissedPresetIds || [])
  if (target.presetId) dismissed.add(target.presetId)
  writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: Array.from(dismissed), tasks: next }, baseDir)
  return { ok: true, deletedId: taskId }
}

export function runServerAgentWorkdeskTask(
  taskId: string,
  options?: { snapshotId?: string },
  baseDir?: string
): { ok: true; task: WorkdeskAgentTask; matches: WorkdeskAgentTask['lastResults'] } | { ok: false; error: string } {
  const raw = readRawAgentStoreFile(baseDir)
  const tasks = raw ? [...raw.tasks] : listServerAgentTasks(baseDir)
  const idx = tasks.findIndex((t) => t.id === taskId)
  if (idx === -1) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }
  const task = tasks[idx]
  const store = readServerWorkdeskStore(baseDir)
  let matches: NonNullable<WorkdeskAgentTask['lastResults']> = []
  if (options?.snapshotId) {
    const deltaBundle = readStagedDeltaBundle(options.snapshotId, baseDir)
    const skeleton: DeltaSkeletonL0 | null = deltaBundle?.skeleton || null
    matches = evaluateAgentTaskAgainstDelta(task, skeleton, store, deltaBundle)
  } else {
    const bundles = listLatestStagedDeltaBundles(baseDir)
    const aggregated = [...bundles.flatMap((b) => evaluateAgentTaskAgainstDelta(task, b.skeleton, null, b)), ...evaluateAgentTaskAgainstDelta(task, null, store)]
    matches = dedupeWorkdeskAgentMatches(aggregated)
  }
  const now = Date.now()
  const updated: WorkdeskAgentTask = {
    ...task,
    lastRunAt: now,
    lastResults: matches,
    updatedAt: now,
  }
  tasks[idx] = updated
  writeAgentStoreFile({ version: 1, initialized: true, dismissedPresetIds: raw?.dismissedPresetIds || [], tasks }, baseDir)
  return { ok: true, task: updated, matches }
}

function stripAbsoluteFsPaths(list?: string[]): string[] | undefined {
  if (!Array.isArray(list)) return list
  return list.filter((entry) => {
    const trimmed = entry.trim()
    return Boolean(trimmed) && !trimmed.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(trimmed)
  })
}

export interface PortableWorkdeskRulesPayload {
  dismissedPresetIds: string[]
  tasks: WorkdeskAgentTask[]
}

export function exportPortableWorkdeskRulesSnapshot(baseDir?: string): PortableWorkdeskRulesPayload {
  const raw = readRawAgentStoreFile(baseDir)
  const tasks = (raw ? raw.tasks : listServerAgentTasks(baseDir)).map((task) => ({
    ...task,
    repoFilter: stripAbsoluteFsPaths(task.repoFilter),
    pathFilter: stripAbsoluteFsPaths(task.pathFilter),
    lastResults: undefined,
  }))
  return {
    dismissedPresetIds: raw?.dismissedPresetIds || [],
    tasks,
  }
}

export function hydratePortableWorkdeskRulesSnapshot(snapshot: Partial<PortableWorkdeskRulesPayload>, baseDir?: string): void {
  if (!Array.isArray(snapshot?.tasks)) return
  const existing = readRawAgentStoreFile(baseDir)
  const mergedById = new Map((existing?.tasks || []).map((t) => [t.id, t]))
  const nextTasks = snapshot.tasks.map((remoteTask) => {
    const prev = mergedById.get(remoteTask.id)
    return {
      ...remoteTask,
      ...(prev?.lastRunAt ? { lastRunAt: prev.lastRunAt } : {}),
      ...(prev?.lastResults ? { lastResults: prev.lastResults } : {}),
    }
  })
  writeAgentStoreFile(
    {
      version: 1,
      initialized: true,
      dismissedPresetIds: Array.isArray(snapshot.dismissedPresetIds) ? snapshot.dismissedPresetIds : existing?.dismissedPresetIds || [],
      tasks: nextTasks,
    },
    baseDir
  )
}
