import { SKILLS_DATABASE } from '@/lib/storage/databases'

import { PRESET_SKILL_BY_ID, PRESET_SKILLS, RETIRED_PRESET_SKILL_IDS } from './presets'
import type { SkillDescriptor } from './types'

const DISMISSED_PRESETS_KEY = 'yggit.skills.dismissed_presets.v1'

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

function writeDismissedPresetIds(ids: Set<string>): void {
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

export async function listSkills(): Promise<SkillDescriptor[]> {
  const dismissed = readDismissedPresetIds()
  const db = await openSkillsDb()
  if (!db) {
    const base = memorySkills ?? [...PRESET_SKILLS]
    const { merged } = reconcilePresetSkills(base, dismissed)
    memorySkills = merged
    return merged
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
        resolve(merged)
      }
      req.onerror = () => resolve(reconcilePresetSkills([], dismissed).merged)
    } catch {
      resolve(reconcilePresetSkills([], dismissed).merged)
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

  if (updated.presetId) {
    const dismissed = readDismissedPresetIds()
    if (dismissed.delete(updated.presetId)) {
      writeDismissedPresetIds(dismissed)
    }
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
  const target = memorySkills?.find((s) => s.id === id)
  if (isReadOnlySystemSkill(target || id)) {
    throw new Error('System built-in Skill is read-only and cannot be deleted.')
  }
  const presetKey = target?.presetId || (PRESET_SKILL_BY_ID.has(id) ? id : undefined)
  if (presetKey) {
    const dismissed = readDismissedPresetIds()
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
  writeDismissedPresetIds(new Set())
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
  return () => {
    listeners.delete(listener)
  }
}
