'use client'

import { useCallback, useEffect, useState } from 'react'

export interface AgentCustomMenuAction {
  id: string
  label: string
  description?: string
  prompt: string
  enabled: boolean
}

export type ContextMenuPresetId = 'standard' | 'minimal' | 'review' | 'expert'

export interface ContextMenuPreset {
  id: ContextMenuPresetId
  name: string
  desc: string
  badge?: string
  quickActions: string[]
  enabledGroups: {
    copy: boolean
    branch: boolean
    commit: boolean
    rollback?: boolean
    view: boolean
    worktree: boolean
    remote: boolean
    agent: boolean
    stash?: boolean
    stashMulti?: boolean
  }
}

export const CONTEXT_MENU_PRESETS: Record<ContextMenuPresetId, ContextMenuPreset> = {
  standard: {
    id: 'standard',
    name: '标准模式',
    desc: '常用分支操作置顶，其余收纳于二级菜单',
    badge: '推荐',
    quickActions: ['checkout-branch', 'new-branch', 'merge-branch', 'rebase-branch'],
    enabledGroups: {
      copy: true,
      branch: true,
      commit: true,
      rollback: true,
      view: true,
      worktree: true,
      remote: true,
      agent: true,
      stash: true,
      stashMulti: true,
    },
  },
  minimal: {
    id: 'minimal',
    name: '极简模式',
    desc: '仅保留高频操作，减少视觉干扰',
    quickActions: ['checkout-branch', 'new-branch'],
    enabledGroups: {
      copy: true,
      branch: true,
      commit: true,
      rollback: true,
      view: false,
      worktree: false,
      remote: true,
      agent: true,
      stash: true,
      stashMulti: true,
    },
  },
  review: {
    id: 'review',
    name: '审查模式',
    desc: '侧重对比、复制哈希与远程打开',
    quickActions: ['checkout-branch', 'merge-branch', 'compare-workdir', 'copy-hash', 'open-remote'],
    enabledGroups: {
      copy: true,
      branch: true,
      commit: true,
      rollback: true,
      view: true,
      worktree: false,
      remote: true,
      agent: true,
      stash: true,
      stashMulti: true,
    },
  },
  expert: {
    id: 'expert',
    name: '专家模式',
    desc: '展开变基、遴选与暂存等完整快捷动作',
    quickActions: ['checkout-branch', 'merge-branch', 'rebase-branch', 'cherry-pick', 'new-branch', 'stash-changes'],
    enabledGroups: {
      copy: true,
      branch: true,
      commit: true,
      rollback: true,
      view: true,
      worktree: true,
      remote: true,
      agent: true,
      stash: true,
      stashMulti: true,
    },
  },
}

export interface ContextMenuUserConfig {
  /** 当前预设模式 */
  presetMode?: ContextMenuPresetId
  /** 快捷区：直接在主菜单一级置顶展示的操作 ID 列表（无需进入二级子菜单） */
  quickActions: string[]
  /** 分组区：各二级子菜单及暂存菜单的启用状态 */
  enabledGroups: {
    copy: boolean
    branch: boolean
    commit?: boolean
    rollback?: boolean
    view?: boolean
    worktree: boolean
    remote: boolean
    agent: boolean
    stash?: boolean
    stashMulti?: boolean
  }
  /** Optional list of disabled stash or multi-select stash context menu item keys */
  disabledStashActions?: string[]
  /** Optional list of disabled rollback strategy menu item keys */
  disabledRollbackActions?: string[]
  /** 配置区：危险操作必须二次确认 */
  dangerConfirm: boolean
  /** 配置区：根据仓库能力动态隐藏不可用操作（如只读模式隐藏本地写操作） */
  hideUnavailableCapabilities: boolean
  /** 配置区：Agent 协助提供的额外自定义菜单能力清单 */
  agentActions: AgentCustomMenuAction[]
}

export const CONTEXT_MENU_STORAGE_KEY = 'yggit.context-menu.config.v2'
const OLD_CONTEXT_MENU_STORAGE_KEY = 'yggit.context-menu.config.v1'

export const DEFAULT_CONTEXT_MENU_CONFIG: ContextMenuUserConfig = {
  presetMode: 'standard',
  quickActions: CONTEXT_MENU_PRESETS.standard.quickActions,
  enabledGroups: { ...CONTEXT_MENU_PRESETS.standard.enabledGroups },
  disabledStashActions: [],
  disabledRollbackActions: [],
  dangerConfirm: true,
  hideUnavailableCapabilities: true,
  agentActions: [
    {
      id: 'agent-review',
      label: 'AI 审查分支改动',
      prompt: '请分析该分支最新的改动内容，排查潜在代码缺陷并评估合入风险。',
      enabled: true,
    },
    {
      id: 'agent-unmerged',
      label: 'AI 诊断未合入提交',
      prompt: '请检查该分支与 master 分支的包含关系，统计未合入提交清单与改动说明。',
      enabled: true,
    },
  ],
}

export type BuiltinAgentActionMessageKey =
  'gitAgent.defaultActionReviewLabel' | 'gitAgent.defaultActionReviewPrompt' | 'gitAgent.defaultActionUnmergedLabel' | 'gitAgent.defaultActionUnmergedPrompt'

const BUILTIN_AGENT_ACTION_DEFAULTS: Record<
  string,
  { labelKey: BuiltinAgentActionMessageKey; promptKey: BuiltinAgentActionMessageKey; legacyLabels: string[]; legacyPrompts: string[] }
> = {
  'agent-review': {
    labelKey: 'gitAgent.defaultActionReviewLabel',
    promptKey: 'gitAgent.defaultActionReviewPrompt',
    legacyLabels: ['AI 审查分支改动', 'AI Review Branch Changes'],
    legacyPrompts: [
      '请分析该分支最新的改动内容，排查潜在代码缺陷并评估合入风险。',
      'Analyze the latest changes on this branch, identify potential code defects, and evaluate merge risks.',
    ],
  },
  'agent-unmerged': {
    labelKey: 'gitAgent.defaultActionUnmergedLabel',
    promptKey: 'gitAgent.defaultActionUnmergedPrompt',
    legacyLabels: ['AI 诊断未合入提交', 'AI Check Unmerged Commits'],
    legacyPrompts: [
      '请检查该分支与 master 分支的包含关系，统计未合入提交清单与改动说明。',
      'Check the containment relationship between this branch and master, and summarize unmerged commits and changes.',
    ],
  },
}

/** Resolve localized label & prompt for built-in Agent menu actions while preserving custom user edits. */
export function resolveAgentMenuActionText(
  action: Pick<AgentCustomMenuAction, 'id' | 'label' | 'prompt'>,
  t: (key: BuiltinAgentActionMessageKey) => string
): { label: string; prompt: string } {
  const builtin = BUILTIN_AGENT_ACTION_DEFAULTS[action.id]
  if (!builtin) return { label: action.label, prompt: action.prompt }
  const translatedLabel = t(builtin.labelKey)
  const translatedPrompt = t(builtin.promptKey)
  const label = builtin.legacyLabels.includes(action.label) && translatedLabel && translatedLabel !== builtin.labelKey ? translatedLabel : action.label
  const prompt = builtin.legacyPrompts.includes(action.prompt) && translatedPrompt && translatedPrompt !== builtin.promptKey ? translatedPrompt : action.prompt
  return { label, prompt }
}

import { isTeamWorkspaceScopeActive, readScopedUserConfig, subscribeScopedUserConfig, writeScopedUserConfig } from '@/lib/team/scoped-user-config'

function normalizeContextMenuConfig(parsed: Partial<ContextMenuUserConfig> | null | undefined): ContextMenuUserConfig {
  if (!parsed || typeof parsed !== 'object') return DEFAULT_CONTEXT_MENU_CONFIG
  return {
    ...DEFAULT_CONTEXT_MENU_CONFIG,
    ...parsed,
    quickActions: Array.isArray(parsed.quickActions) ? parsed.quickActions : DEFAULT_CONTEXT_MENU_CONFIG.quickActions,
    enabledGroups: {
      ...DEFAULT_CONTEXT_MENU_CONFIG.enabledGroups,
      ...(parsed.enabledGroups || {}),
    },
    disabledStashActions: Array.isArray(parsed.disabledStashActions) ? parsed.disabledStashActions : DEFAULT_CONTEXT_MENU_CONFIG.disabledStashActions,
    disabledRollbackActions: Array.isArray(parsed.disabledRollbackActions) ? parsed.disabledRollbackActions : DEFAULT_CONTEXT_MENU_CONFIG.disabledRollbackActions,
    agentActions: Array.isArray(parsed.agentActions) ? parsed.agentActions : DEFAULT_CONTEXT_MENU_CONFIG.agentActions,
  }
}

export function loadContextMenuConfig(): ContextMenuUserConfig {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<Partial<ContextMenuUserConfig>>('context_menus')
    return normalizeContextMenuConfig(scoped)
  }
  if (typeof window === 'undefined') return DEFAULT_CONTEXT_MENU_CONFIG
  try {
    let raw = localStorage.getItem(CONTEXT_MENU_STORAGE_KEY)
    if (!raw) {
      // Migrate from v1 if present
      const oldRaw = localStorage.getItem(OLD_CONTEXT_MENU_STORAGE_KEY)
      if (oldRaw) {
        try {
          const oldParsed = JSON.parse(oldRaw)
          // If old quickActions was just the default 'copy-branch', upgrade to new defaults
          if (Array.isArray(oldParsed.quickActions) && oldParsed.quickActions.length === 1 && oldParsed.quickActions[0] === 'copy-branch') {
            oldParsed.quickActions = DEFAULT_CONTEXT_MENU_CONFIG.quickActions
          }
          raw = JSON.stringify(oldParsed)
          localStorage.setItem(CONTEXT_MENU_STORAGE_KEY, raw)
        } catch {
          // ignore parse error
        }
      }
    }
    if (!raw) return DEFAULT_CONTEXT_MENU_CONFIG
    return normalizeContextMenuConfig(JSON.parse(raw) as Partial<ContextMenuUserConfig>)
  } catch {
    return DEFAULT_CONTEXT_MENU_CONFIG
  }
}

export function saveContextMenuConfig(config: ContextMenuUserConfig): void {
  if (isTeamWorkspaceScopeActive()) {
    void writeScopedUserConfig('context_menus', config)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit-context-menu-config-changed', { detail: config }))
    }
    return
  }
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(CONTEXT_MENU_STORAGE_KEY, JSON.stringify(config))
    window.dispatchEvent(new CustomEvent('yggit-context-menu-config-changed', { detail: config }))
  } catch {
    // LocalStorage quota or privacy mode fallback
  }
}

export function useContextMenuConfig(): [ContextMenuUserConfig, (config: ContextMenuUserConfig) => void] {
  const [config, setConfig] = useState<ContextMenuUserConfig>(DEFAULT_CONTEXT_MENU_CONFIG)

  useEffect(() => {
    setConfig(loadContextMenuConfig())

    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<ContextMenuUserConfig>
      if (customEvent.detail) {
        setConfig(customEvent.detail)
      } else {
        setConfig(loadContextMenuConfig())
      }
    }

    const unsubscribeScoped = subscribeScopedUserConfig(() => {
      setConfig(loadContextMenuConfig())
    }, ['context_menus'])

    window.addEventListener('yggit-context-menu-config-changed', handleUpdate)
    window.addEventListener('storage', handleUpdate)
    return () => {
      unsubscribeScoped()
      window.removeEventListener('yggit-context-menu-config-changed', handleUpdate)
      window.removeEventListener('storage', handleUpdate)
    }
  }, [])

  const updateConfig = useCallback((newConfig: ContextMenuUserConfig) => {
    setConfig(newConfig)
    saveContextMenuConfig(newConfig)
  }, [])

  return [config, updateConfig]
}
