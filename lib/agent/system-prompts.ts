import { isTeamWorkspaceScopeActive, readScopedUserConfig, subscribeScopedUserConfig, writeScopedUserConfig } from '@/lib/team/scoped-user-config'

import { isSmallModelConfig } from './model-context-window'
import {
  AGENT_SYSTEM_PROMPT,
  AUTO_SYSTEM_PROMPT_ID,
  COMPACT_AGENT_SYSTEM_PROMPT,
  PRESET_COMPACT_PROMPT_ID,
  PRESET_STANDARD_PROMPT_ID,
  type SystemPromptConfigHint,
} from './system-prompt'

export type SystemPromptKind = 'preset' | 'custom'
export type SystemPromptTargetTier = 'standard' | 'compact'

export interface AgentSystemPromptRecord {
  id: string
  name: string
  description: string
  content: string
  kind: SystemPromptKind
  targetTier: SystemPromptTargetTier
  updatedAt: number
}

export interface ResolvedSystemPromptResult {
  id: string
  name: string
  content: string
  kind: SystemPromptKind
  targetTier: SystemPromptTargetTier
  isSmallModel: boolean
  selectionMode: 'auto' | 'pinned'
}

interface StoredSystemPromptsState {
  version: 1
  customPrompts: AgentSystemPromptRecord[]
}

export const SYSTEM_PROMPTS_STORAGE_KEY = 'yggit.agent.system-prompts.v1'

const BUILTIN_PRESETS: ReadonlyArray<AgentSystemPromptRecord> = [
  {
    id: PRESET_STANDARD_PROMPT_ID,
    name: 'Standard',
    description: 'Comprehensive instruction set for full-context analysis and tool execution.',
    content: AGENT_SYSTEM_PROMPT.content,
    kind: 'preset',
    targetTier: 'standard',
    updatedAt: 0,
  },
  {
    id: PRESET_COMPACT_PROMPT_ID,
    name: 'Compact',
    description: 'Streamlined instruction set tuned for smaller or tight-context models.',
    content: COMPACT_AGENT_SYSTEM_PROMPT.content,
    kind: 'preset',
    targetTier: 'compact',
    updatedAt: 0,
  },
]

const listeners = new Set<() => void>()

function notifySystemPromptSubscribers(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function isPresetSystemPromptId(id?: string | null): boolean {
  return id === PRESET_STANDARD_PROMPT_ID || id === PRESET_COMPACT_PROMPT_ID
}

function emptyStoredState(): StoredSystemPromptsState {
  return {
    version: 1,
    customPrompts: [],
  }
}

function normalizeStoredState(parsed: Partial<StoredSystemPromptsState> | null): StoredSystemPromptsState {
  if (!parsed || typeof parsed !== 'object') return emptyStoredState()
  const customPrompts: AgentSystemPromptRecord[] = []
  if (Array.isArray(parsed.customPrompts)) {
    const seen = new Set<string>([PRESET_STANDARD_PROMPT_ID, PRESET_COMPACT_PROMPT_ID])
    for (const item of parsed.customPrompts) {
      if (!item || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) continue
      if (typeof item.name !== 'string' || !item.name.trim() || typeof item.content !== 'string' || !item.content.trim()) continue
      seen.add(item.id)
      customPrompts.push({
        id: item.id,
        name: item.name.trim(),
        description: typeof item.description === 'string' ? item.description.trim() : '',
        content: item.content,
        kind: 'custom',
        targetTier: item.targetTier === 'compact' ? 'compact' : 'standard',
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
      })
    }
  }
  return {
    version: 1,
    customPrompts,
  }
}

function readStoredState(): StoredSystemPromptsState {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<Partial<StoredSystemPromptsState>>('system_prompts')
    return normalizeStoredState(scoped)
  }
  if (typeof window === 'undefined') return emptyStoredState()
  try {
    const raw = window.localStorage.getItem(SYSTEM_PROMPTS_STORAGE_KEY)
    if (!raw) return emptyStoredState()
    return normalizeStoredState(JSON.parse(raw) as Partial<StoredSystemPromptsState> | null)
  } catch {
    return emptyStoredState()
  }
}

function writeStoredState(state: StoredSystemPromptsState): void {
  if (isTeamWorkspaceScopeActive()) {
    void writeScopedUserConfig('system_prompts', state)
    notifySystemPromptSubscribers()
    return
  }
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SYSTEM_PROMPTS_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore when localStorage is unavailable or full
  }
  notifySystemPromptSubscribers()
}

/** List custom system prompts first, followed by the 2 immutable built-in presets. */
export function listSystemPrompts(): AgentSystemPromptRecord[] {
  const stored = readStoredState()
  return [...stored.customPrompts, ...BUILTIN_PRESETS.map((preset) => ({ ...preset }))]
}

export function getSystemPromptById(id?: string | null): AgentSystemPromptRecord | undefined {
  if (!id || id === AUTO_SYSTEM_PROMPT_ID) return undefined
  return listSystemPrompts().find((item) => item.id === id)
}

export function createCustomSystemPrompt(input: { name: string; description?: string; content: string; targetTier?: SystemPromptTargetTier }): AgentSystemPromptRecord {
  const name = input.name.trim()
  const content = input.content.trim()
  if (!name || !content) {
    throw new Error('System prompt name and content are required.')
  }
  const now = Date.now()
  const id = `custom:${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  const record: AgentSystemPromptRecord = {
    id,
    name,
    description: input.description?.trim() || '',
    content,
    kind: 'custom',
    targetTier: input.targetTier === 'compact' ? 'compact' : 'standard',
    updatedAt: now,
  }
  const stored = readStoredState()
  writeStoredState({
    ...stored,
    customPrompts: [record, ...stored.customPrompts],
  })
  return record
}

export function updateSystemPrompt(
  id: string,
  patch: {
    name?: string
    description?: string
    content?: string
    targetTier?: SystemPromptTargetTier
  }
): AgentSystemPromptRecord {
  if (isPresetSystemPromptId(id)) {
    throw new Error('Built-in preset system prompts are read-only and cannot be modified.')
  }
  const stored = readStoredState()
  const idx = stored.customPrompts.findIndex((item) => item.id === id)
  if (idx === -1) {
    throw new Error(`System prompt not found: ${id}`)
  }
  const current = stored.customPrompts[idx]
  const nextName = patch.name !== undefined ? patch.name.trim() : current.name
  const nextContent = patch.content !== undefined ? patch.content.trim() : current.content
  if (!nextName || !nextContent) {
    throw new Error('System prompt name and content cannot be empty.')
  }
  const updated: AgentSystemPromptRecord = {
    ...current,
    name: nextName,
    description: patch.description !== undefined ? patch.description.trim() : current.description,
    content: nextContent,
    targetTier: patch.targetTier ?? current.targetTier,
    updatedAt: Date.now(),
  }
  const nextCustom = [...stored.customPrompts]
  nextCustom[idx] = updated
  writeStoredState({ ...stored, customPrompts: nextCustom })
  return updated
}

export function deleteCustomSystemPrompt(id: string): boolean {
  if (isPresetSystemPromptId(id)) {
    return false
  }
  const stored = readStoredState()
  const filtered = stored.customPrompts.filter((item) => item.id !== id)
  if (filtered.length === stored.customPrompts.length) return false
  writeStoredState({ ...stored, customPrompts: filtered })
  return true
}

export function duplicateSystemPrompt(id: string, customName?: string): AgentSystemPromptRecord {
  const source = getSystemPromptById(id)
  if (!source) {
    throw new Error(`System prompt not found: ${id}`)
  }
  return createCustomSystemPrompt({
    name: customName?.trim() || `${source.name} (Copy)`,
    description: source.description,
    content: source.content,
    targetTier: source.targetTier,
  })
}

export function subscribeSystemPrompts(listener: () => void): () => void {
  listeners.add(listener)
  const unsubscribeScoped = subscribeScopedUserConfig(() => listener(), ['system_prompts'])
  if (typeof window !== 'undefined') {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SYSTEM_PROMPTS_STORAGE_KEY) {
        listener()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(listener)
      unsubscribeScoped()
      window.removeEventListener('storage', onStorage)
    }
  }
  return () => {
    listeners.delete(listener)
    unsubscribeScoped()
  }
}

/**
 * Resolve the effective system prompt for a model config using stored presets/custom prompts:
 * - Explicit inline `config.systemPrompt` (used when already resolved before worker dispatch)
 * - Explicit model-bound `config.systemPromptId` (preset or user-created custom prompt)
 * - Smart Default (`'auto'` or unset): small models -> Small Model preset, standard/large models -> Standard preset.
 */
export function resolveSystemPromptForConfig(config?: SystemPromptConfigHint | null): ResolvedSystemPromptResult {
  const smallModel = isSmallModelConfig(config)
  const prompts = listSystemPrompts()
  const fallbackPresetId = smallModel ? PRESET_COMPACT_PROMPT_ID : PRESET_STANDARD_PROMPT_ID
  const fallbackRecord = prompts.find((item) => item.id === fallbackPresetId) ?? BUILTIN_PRESETS[smallModel ? 1 : 0]

  const inlineContent = config?.systemPrompt?.trim()
  if (inlineContent) {
    const matched = config?.systemPromptId ? prompts.find((item) => item.id === config.systemPromptId) : undefined
    return {
      id: matched?.id ?? config?.systemPromptId ?? fallbackRecord.id,
      name: matched?.name ?? fallbackRecord.name,
      content: inlineContent,
      kind: matched?.kind ?? fallbackRecord.kind,
      targetTier: matched?.targetTier ?? fallbackRecord.targetTier,
      isSmallModel: smallModel,
      selectionMode: config?.systemPromptId && config.systemPromptId !== AUTO_SYSTEM_PROMPT_ID ? 'pinned' : 'auto',
    }
  }

  const requestedId = config?.systemPromptId?.trim()
  if (requestedId && requestedId !== AUTO_SYSTEM_PROMPT_ID) {
    const pinned = prompts.find((item) => item.id === requestedId)
    if (pinned) {
      return {
        id: pinned.id,
        name: pinned.name,
        content: pinned.content,
        kind: pinned.kind,
        targetTier: pinned.targetTier,
        isSmallModel: smallModel,
        selectionMode: 'pinned',
      }
    }
  }

  return {
    id: fallbackRecord.id,
    name: fallbackRecord.name,
    content: fallbackRecord.content,
    kind: 'preset',
    targetTier: fallbackRecord.targetTier,
    isSmallModel: smallModel,
    selectionMode: 'auto',
  }
}
