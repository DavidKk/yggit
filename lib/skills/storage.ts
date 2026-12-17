import { SKILLS_DATABASE } from '@/lib/storage/databases'
import { isTeamWorkspaceScopeActive, readScopedUserConfig, subscribeScopedUserConfig, writeScopedUserConfig } from '@/lib/team/scoped-user-config'

import { PRESET_SKILL_BY_ID, PRESET_SKILLS, RETIRED_PRESET_SKILL_IDS } from './presets'
import { getManagedTeamSkills, syncManagedTeamSkills } from './team-bridge'
import type { SkillDescriptor } from './types'

const DISMISSED_PRESETS_KEY = 'yggit.skills.dismissed_presets.v1'

interface TeamPersonalSkillsPayload {
  dismissedPresets?: string[]
  skills?: SkillDescriptor[]
}

let memorySkills: SkillDescriptor[] | null = null
let memoryDismissedPresets = new Set<string>()
type SkillsChangeListener = () => void
const listeners = new Set<SkillsChangeListener>()

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn()
    } catch {
      // Ignore
    }
  }
}

function readDismissedPresetIds(): Set<string> {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamPersonalSkillsPayload>('personal_skills')
    const result = new Set<string>()
    if (Array.isArray(scoped?.dismissedPresets)) {
      for (const item of scoped.dismissedPresets) {
        if (typeof item === 'string' && item.trim()) result.add(item.trim())
      }
    }
    return result
  }
  const result = new Set(memoryDismissedPresets)
  if (typeof window === 'undefined') return result
  try {
    const raw = window.localStorage.getItem(DISMISSED_PRESETS_KEY)
    if (!raw) return result
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim()) result.add(item.trim())
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return result
}

function writeDismissedPresetIds(ids: Set<string>, options?: { syncRemote?: boolean }): void {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamPersonalSkillsPayload>('personal_skills')
    const existingSkills = Array.isArray(scoped?.skills) ? scoped.skills : []
    void writeScopedUserConfig(
      'personal_skills',
      {
        dismissedPresets: Array.from(ids),
        skills: existingSkills,
      },
      { syncRemote: options?.syncRemote }
    )
    return
  }
  memoryDismissedPresets = new Set(ids)
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(DISMISSED_PRESETS_KEY, JSON.stringify(Array.from(ids)))
  } catch {
    // Ignore storage write errors
  }
}

/** Returns true when a Skill is a system-managed read-only meta-Skill that cannot be modified or deleted. */
export function isReadOnlySystemSkill(skillOrId: Pick<SkillDescriptor, 'id' | 'presetId' | 'readOnly'> | string | null | undefined): boolean {
  if (!skillOrId) return false
  if (typeof skillOrId === 'string') {
    return Boolean(PRESET_SKILL_BY_ID.get(skillOrId)?.readOnly)
  }
  if (skillOrId.readOnly) return true
  const presetKey = skillOrId.presetId || skillOrId.id
  return Boolean(PRESET_SKILL_BY_ID.get(presetKey)?.readOnly)
}

/**
 * Pure reconciliation helper: adds missing presets (unless dismissed by the user)
 * and updates non-customized presets to newer presetVersion definitions while preserving user enabled state.
 */
export function reconcilePresetSkills(
  existing: SkillDescriptor[],
  dismissedPresetIds: ReadonlySet<string> = new Set(),
  presets: SkillDescriptor[] = PRESET_SKILLS
): { merged: SkillDescriptor[]; changed: SkillDescriptor[]; removed: string[] } {
  const byKey = new Map<string, SkillDescriptor>()
  const removed: string[] = []
  const merged: SkillDescriptor[] = []
  for (const item of existing) {
    if (RETIRED_PRESET_SKILL_IDS.has(item.presetId || item.id) && !item.isCustomized) {
      removed.push(item.id)
      continue
    }
    const key = item.presetId || (PRESET_SKILL_BY_ID.has(item.id) ? item.id : '')
    const normalized = key && !item.presetId ? { ...item, presetId: key } : item
    if (key) byKey.set(key, normalized)
    merged.push(normalized)
  }
  const changed: SkillDescriptor[] = []

  for (const preset of presets) {
    const presetKey = preset.presetId || preset.id
    const readOnlySystem = Boolean(preset.readOnly)
    if (!readOnlySystem && dismissedPresetIds.has(presetKey)) continue

    const current = byKey.get(presetKey)
    if (!current) {
      const fresh: SkillDescriptor = { ...preset }
      merged.push(fresh)
      changed.push(fresh)
      continue
    }

    const legacyBuiltinSnapshot =
      (presetKey === 'builtin_branch_hygiene_advisory' &&
        (current.content.includes('Guides merged/unmerged branch follow-ups') || current.content.includes('本地的分支有哪些？'))) ||
      (presetKey.startsWith('builtin_') && /[\u4e00-\u9fff]/.test(current.content) && current.updatedAt === current.createdAt)

    if (!readOnlySystem && current.isCustomized && !legacyBuiltinSnapshot) continue

    const currentVersion = current.presetVersion ?? 0
    const nextVersion = preset.presetVersion ?? 1
    if (
      legacyBuiltinSnapshot ||
      currentVersion < nextVersion ||
      !current.triggers ||
      !current.compactHint ||
      (preset.awareness && !current.awareness) ||
      (readOnlySystem && (!current.readOnly || current.isCustomized || !current.enabled))
    ) {
      const updated: SkillDescriptor = {
        ...current,
        name: preset.name,
        description: preset.description,
        content: preset.content,
        triggers: preset.triggers,
        compactHint: preset.compactHint,
        ...(preset.awareness ? { awareness: preset.awareness } : {}),
        ...(readOnlySystem ? { readOnly: true, enabled: true } : {}),
        presetId: presetKey,
        presetVersion: nextVersion,
        isCustomized: false,
      }
      const idx = merged.findIndex((s) => s.id === current.id)
      if (idx !== -1) merged[idx] = updated
      changed.push(updated)
    }
  }

  return { merged, changed, removed }
}

function openSkillsDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(SKILLS_DATABASE, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('skills')) {
          db.createObjectStore('skills', { keyPath: 'id' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function persistSkillsBatch(items: SkillDescriptor[], db: IDBDatabase | null): Promise<void> {
  if (!db || items.length === 0) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction('skills', 'readwrite')
      const store = tx.objectStore('skills')
      for (const item of items) {
        store.put(item)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      // Fallback cleanly in constrained browser contexts
      resolve()
    }
  })
}

function mergeWithManagedTeamSkills(localSkills: SkillDescriptor[]): SkillDescriptor[] {
  const teamSkills = getManagedTeamSkills()
  if (teamSkills.length === 0) return localSkills
  const seen = new Set(teamSkills.map((s) => s.id))
  return [...teamSkills, ...localSkills.filter((s) => !seen.has(s.id))]
}

export function notifyManagedTeamSkillsUpdated(entries: Parameters<typeof syncManagedTeamSkills>[0]): void {
  if (syncManagedTeamSkills(entries)) {
    notifyListeners()
  }
}

export async function listSkills(): Promise<SkillDescriptor[]> {
  const dismissed = readDismissedPresetIds()
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamPersonalSkillsPayload>('personal_skills')
    const raw = Array.isArray(scoped?.skills) ? scoped.skills : []
    const { merged, changed, removed } = reconcilePresetSkills(raw, dismissed)
    if (changed.length > 0 || removed.length > 0) {
      await writeScopedUserConfig('personal_skills', { dismissedPresets: Array.from(dismissed), skills: merged }, { syncRemote: false })
    }
    return mergeWithManagedTeamSkills(merged)
  }

  const db = await openSkillsDb()
  if (!db) {
    const base = memorySkills ?? [...PRESET_SKILLS]
    const { merged } = reconcilePresetSkills(base, dismissed)
    memorySkills = merged
    return mergeWithManagedTeamSkills(merged)
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('skills', 'readonly')
      const store = tx.objectStore('skills')
      const req = store.getAll()
      req.onsuccess = async () => {
        const raw = (req.result as SkillDescriptor[]) || []
        const { merged, changed, removed } = reconcilePresetSkills(raw, dismissed)
        if (changed.length > 0) {
          await persistSkillsBatch(changed, db)
        }
        if (removed.length > 0) {
          try {
            const delTx = db.transaction('skills', 'readwrite')
            const delStore = delTx.objectStore('skills')
            for (const id of removed) {
              delStore.delete(id)
            }
          } catch {
            // Ignore cleanup failure in constrained browser contexts
          }
        }
        memorySkills = merged
        resolve(mergeWithManagedTeamSkills(merged))
      }
      req.onerror = () => resolve(mergeWithManagedTeamSkills(reconcilePresetSkills([], dismissed).merged))
    } catch {
      resolve(mergeWithManagedTeamSkills(reconcilePresetSkills([], dismissed).merged))
    }
  })
}

export async function initializePresetSkills(): Promise<void> {
  const db = await openSkillsDb()
  if (!db) return
  await persistSkillsBatch(PRESET_SKILLS, db)
}

export async function saveSkill(skill: SkillDescriptor): Promise<void> {
  if (isReadOnlySystemSkill(skill)) {
    throw new Error('System built-in Skill is read-only and cannot be modified.')
  }
  const updated: SkillDescriptor = {
    ...skill,
    updatedAt: Date.now(),
  }

  const dismissed = readDismissedPresetIds()
  if (updated.presetId && dismissed.delete(updated.presetId)) {
    if (!isTeamWorkspaceScopeActive()) {
      writeDismissedPresetIds(dismissed)
    }
  }

  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamPersonalSkillsPayload>('personal_skills')
    const raw = Array.isArray(scoped?.skills) ? scoped.skills : []
    const reconciled = reconcilePresetSkills(raw, dismissed).merged
    const managedIds = new Set(getManagedTeamSkills().map((s) => s.id))
    const userOnly = reconciled.filter((s) => !managedIds.has(s.id))
    const idx = userOnly.findIndex((s) => s.id === updated.id)
    const nextSkills = idx !== -1 ? userOnly.map((s) => (s.id === updated.id ? updated : s)) : [...userOnly, updated]
    await writeScopedUserConfig('personal_skills', {
      dismissedPresets: Array.from(dismissed),
      skills: nextSkills,
    })
    notifyListeners()
    return
  }

  const db = await openSkillsDb()

  if (db) {
    await persistSkillsBatch([updated], db)
  }

  if (!memorySkills) {
    memorySkills = reconcilePresetSkills([...PRESET_SKILLS], readDismissedPresetIds()).merged
  }
  const idx = memorySkills.findIndex((s) => s.id === updated.id)
  if (idx !== -1) {
    memorySkills[idx] = updated
  } else {
    memorySkills.push(updated)
  }

  notifyListeners()
}

export async function deleteSkill(id: string): Promise<void> {
  const dismissed = readDismissedPresetIds()
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamPersonalSkillsPayload>('personal_skills')
    const raw = Array.isArray(scoped?.skills) ? scoped.skills : []
    const teamTarget = raw.find((s) => s.id === id)
    if (isReadOnlySystemSkill(teamTarget || id)) {
      throw new Error('System built-in Skill is read-only and cannot be deleted.')
    }
    const presetKey = teamTarget?.presetId || (PRESET_SKILL_BY_ID.has(id) ? id : undefined)
    if (presetKey) dismissed.add(presetKey)
    const nextSkills = raw.filter((s) => s.id !== id)
    await writeScopedUserConfig('personal_skills', {
      dismissedPresets: Array.from(dismissed),
      skills: nextSkills,
    })
    notifyListeners()
    return
  }

  const target = memorySkills?.find((s) => s.id === id)
  if (isReadOnlySystemSkill(target || id)) {
    throw new Error('System built-in Skill is read-only and cannot be deleted.')
  }
  const presetKey = target?.presetId || (PRESET_SKILL_BY_ID.has(id) ? id : undefined)
  if (presetKey) {
    dismissed.add(presetKey)
    writeDismissedPresetIds(dismissed)
  }

  const db = await openSkillsDb()
  if (db) {
    try {
      const tx = db.transaction('skills', 'readwrite')
      tx.objectStore('skills').delete(id)
    } catch {
      // Fallback
    }
  }

  if (memorySkills) {
    memorySkills = memorySkills.filter((s) => s.id !== id)
  }

  notifyListeners()
}

export async function resetPresetSkill(id: string): Promise<SkillDescriptor | null> {
  const skills = await listSkills()
  const existing = skills.find((s) => s.id === id)
  const presetKey = existing?.presetId || (PRESET_SKILL_BY_ID.has(id) ? id : '')
  const preset = presetKey ? PRESET_SKILL_BY_ID.get(presetKey) : undefined
  if (!preset) return null
  if (isReadOnlySystemSkill(existing || preset)) {
    return existing || preset
  }

  const restored: SkillDescriptor = {
    ...preset,
    id: existing?.id || preset.id,
    enabled: existing?.enabled ?? preset.enabled,
    isCustomized: false,
    updatedAt: Date.now(),
  }
  await saveSkill(restored)
  return restored
}

export async function restoreAllPresetSkills(): Promise<SkillDescriptor[]> {
  writeDismissedPresetIds(new Set(), { syncRemote: true })
  return listSkills()
}

export async function toggleSkill(id: string, enabled: boolean): Promise<void> {
  const skills = await listSkills()
  const target = skills.find((s) => s.id === id)
  if (!target || isReadOnlySystemSkill(target)) return
  await saveSkill({ ...target, enabled })
}

export function subscribeSkills(listener: SkillsChangeListener): () => void {
  listeners.add(listener)
  const unsubscribeScoped = subscribeScopedUserConfig(() => listener(), ['personal_skills'])
  return () => {
    listeners.delete(listener)
    unsubscribeScoped()
  }
}
