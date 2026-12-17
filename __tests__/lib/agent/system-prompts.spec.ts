/** @jest-environment jsdom */
import { buildAgentSystemMessages } from '@/lib/agent/agent-context-types'
import { resolveModelBudgetTier } from '@/lib/agent/context-compaction'
import { isSmallModelConfig } from '@/lib/agent/model-context-window'
import { parseModelProfiles, serializeModelProfiles } from '@/lib/agent/model-profiles'
import {
  AGENT_SYSTEM_PROMPT,
  AUTO_SYSTEM_PROMPT_ID,
  COMPACT_AGENT_SYSTEM_PROMPT,
  PRESET_COMPACT_PROMPT_ID,
  PRESET_STANDARD_PROMPT_ID,
  shouldAllowAutoCompactPromptDowngrade,
  withSystemPrompt,
} from '@/lib/agent/system-prompt'
import {
  createCustomSystemPrompt,
  deleteCustomSystemPrompt,
  duplicateSystemPrompt,
  listSystemPrompts,
  resolveSystemPromptForConfig,
  subscribeSystemPrompts,
  SYSTEM_PROMPTS_STORAGE_KEY,
  updateSystemPrompt,
} from '@/lib/agent/system-prompts'
import type { EphemeralAgentConfig } from '@/lib/agent/types'
import { LOCALES } from '@/lib/i18n/locales'
import { MESSAGES } from '@/lib/i18n/messages'

describe('system-prompts store & model resolution', () => {
  beforeEach(() => {
    window.localStorage.removeItem(SYSTEM_PROMPTS_STORAGE_KEY)
  })

  it('lists custom prompts before the two immutable built-in presets', () => {
    const defaultItems = listSystemPrompts()
    expect(defaultItems).toHaveLength(2)
    expect(defaultItems.map((p) => p.id)).toEqual([PRESET_STANDARD_PROMPT_ID, PRESET_COMPACT_PROMPT_ID])
    expect(defaultItems[0]?.kind).toBe('preset')
    expect(defaultItems[0]?.content).toBe(AGENT_SYSTEM_PROMPT.content)
    expect(defaultItems[1]?.kind).toBe('preset')
    expect(defaultItems[1]?.content).toBe(COMPACT_AGENT_SYSTEM_PROMPT.content)
  })

  it('allows creating multiple custom prompts, editing, duplicating, and rejects modifying or deleting presets', () => {
    const listener = jest.fn()
    const unsub = subscribeSystemPrompts(listener)

    const customA = createCustomSystemPrompt({
      name: 'Strict Code Reviewer',
      description: 'Focus on regressions',
      content: 'Review diffs with strict safety checks.',
      targetTier: 'standard',
    })
    const customB = createCustomSystemPrompt({
      name: 'Concise ZH Small',
      content: 'Be super concise in Simplified Chinese.',
      targetTier: 'compact',
    })

    expect(listener).toHaveBeenCalledTimes(2)
    expect(listSystemPrompts().map((p) => p.id)).toEqual([customB.id, customA.id, PRESET_STANDARD_PROMPT_ID, PRESET_COMPACT_PROMPT_ID])

    const updatedA = updateSystemPrompt(customA.id, { content: 'Updated strict reviewer rules.' })
    expect(updatedA.content).toBe('Updated strict reviewer rules.')

    const dup = duplicateSystemPrompt(PRESET_COMPACT_PROMPT_ID, 'My Compact Variant')
    expect(dup.kind).toBe('custom')
    expect(dup.targetTier).toBe('compact')
    expect(dup.content).toBe(COMPACT_AGENT_SYSTEM_PROMPT.content)

    expect(() => updateSystemPrompt(PRESET_STANDARD_PROMPT_ID, { content: 'Attempted overwrite' })).toThrow(/read-only/i)
    expect(() => updateSystemPrompt(PRESET_COMPACT_PROMPT_ID, { content: 'Attempted overwrite' })).toThrow(/read-only/i)
    expect(deleteCustomSystemPrompt(PRESET_STANDARD_PROMPT_ID)).toBe(false)
    expect(deleteCustomSystemPrompt(PRESET_COMPACT_PROMPT_ID)).toBe(false)
    expect(deleteCustomSystemPrompt(customA.id)).toBe(true)
    expect(listSystemPrompts().some((p) => p.id === customA.id)).toBe(false)
    unsub()
  })

  it('resolves Standard preset for normal models and Small Model preset for marked or compact-context small models', () => {
    const normalModel: EphemeralAgentConfig = {
      provider: 'byop',
      model: 'gpt-5',
      baseUrl: 'https://api.openai.com/v1',
    }
    const markedSmallModel: EphemeralAgentConfig = {
      provider: 'byop',
      model: 'qwen2.5:7b-instruct',
      baseUrl: 'http://127.0.0.1:11434/v1',
      isSmallModel: true,
    }
    const browserAiModel: EphemeralAgentConfig = {
      provider: 'browser-ai',
      model: 'gemini-nano',
    }

    expect(isSmallModelConfig(normalModel)).toBe(false)
    expect(isSmallModelConfig(markedSmallModel)).toBe(true)
    expect(isSmallModelConfig(browserAiModel)).toBe(true)
    expect(resolveModelBudgetTier(markedSmallModel)).toBe('compact')

    const rNormal = resolveSystemPromptForConfig(normalModel)
    expect(rNormal.id).toBe(PRESET_STANDARD_PROMPT_ID)
    expect(rNormal.isSmallModel).toBe(false)

    const rMarkedSmall = resolveSystemPromptForConfig(markedSmallModel)
    expect(rMarkedSmall.id).toBe(PRESET_COMPACT_PROMPT_ID)
    expect(rMarkedSmall.content).toBe(COMPACT_AGENT_SYSTEM_PROMPT.content)
    expect(rMarkedSmall.isSmallModel).toBe(true)

    const rBrowserAi = resolveSystemPromptForConfig(browserAiModel)
    expect(rBrowserAi.id).toBe(PRESET_COMPACT_PROMPT_ID)
  })

  it('honors model-pinned custom prompts or explicit preset overrides and preserves binding in serialized profiles', () => {
    const custom = createCustomSystemPrompt({
      name: 'Release Audit Only',
      content: 'Always verify release tag ancestry first.',
    })

    const pinnedToSmallModel: EphemeralAgentConfig = {
      provider: 'byop',
      model: 'llama3.2:3b',
      isSmallModel: true,
      systemPromptId: custom.id,
    }
    const resolved = resolveSystemPromptForConfig(pinnedToSmallModel)
    expect(resolved.id).toBe(custom.id)
    expect(resolved.content).toBe('Always verify release tag ancestry first.')
    expect(resolved.selectionMode).toBe('pinned')
    expect(shouldAllowAutoCompactPromptDowngrade(pinnedToSmallModel)).toBe(false)

    const pinnedStandardOnSmall: EphemeralAgentConfig = {
      provider: 'byop',
      model: 'llama3.2:3b',
      isSmallModel: true,
      systemPromptId: PRESET_STANDARD_PROMPT_ID,
    }
    expect(resolveSystemPromptForConfig(pinnedStandardOnSmall).id).toBe(PRESET_STANDARD_PROMPT_ID)
    expect(shouldAllowAutoCompactPromptDowngrade(pinnedStandardOnSmall)).toBe(false)
    expect(shouldAllowAutoCompactPromptDowngrade({ ...pinnedStandardOnSmall, systemPromptId: AUTO_SYSTEM_PROMPT_ID })).toBe(true)

    const built = buildAgentSystemMessages([{ id: 'u1', role: 'user', content: 'hi', createdAt: 1 }], '', {
      ...pinnedToSmallModel,
      systemPrompt: resolved.content,
    })
    expect(built[0]?.role).toBe('system')
    expect(built[0]?.content).toBe('Always verify release tag ancestry first.')

    const withSmallDefault = withSystemPrompt([{ id: 'u1', role: 'user', content: 'hi', createdAt: 1 }], {
      provider: 'byop',
      model: 'qwen-7b',
      isSmallModel: true,
    })
    expect(withSmallDefault[0]?.content).toBe(COMPACT_AGENT_SYSTEM_PROMPT.content)

    const serialized = serializeModelProfiles(
      [
        {
          id: 'p1',
          name: 'Small Local',
          config: { ...pinnedToSmallModel, apiKey: 'secret', hasApiKey: true, systemPrompt: 'transient' },
        },
      ],
      'p1'
    )
    const parsed = parseModelProfiles(serialized)
    expect(parsed?.profiles[0]?.config.isSmallModel).toBe(true)
    expect(parsed?.profiles[0]?.config.systemPromptId).toBe(custom.id)
    expect(parsed?.profiles[0]?.config.systemPrompt).toBeUndefined()
    expect(parsed?.profiles[0]?.config.apiKey).toBeUndefined()
  })

  it('keeps preset system prompt contents strictly in English while localizing UI strings across all supported locales', () => {
    expect(AGENT_SYSTEM_PROMPT.content).not.toMatch(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/)
    expect(COMPACT_AGENT_SYSTEM_PROMPT.content).not.toMatch(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/)

    for (const locale of LOCALES) {
      const msg = MESSAGES[locale]?.gitAgent
      expect(msg?.tabPrompts).toBeTruthy()
      expect(msg?.promptsCustomCardTitle).toBeTruthy()
      expect(msg?.promptsPresetCardTitle).toBeTruthy()
      expect(msg?.promptsPresetStandardName).toBeTruthy()
      expect(msg?.promptsPresetCompactName).toBeTruthy()
      expect(msg?.promptsFieldStats).toBeTruthy()
      expect(msg?.modelSmallLabel).toBeTruthy()
      expect(msg?.modelPromptLabel).toBeTruthy()
      expect(msg?.modelPromptManageLink).toBeTruthy()
      if (locale !== 'en') {
        expect(msg?.tabPrompts).not.toBe('System Prompt')
        expect(msg?.tabPrompts).not.toBe(MESSAGES.en.gitAgent.tabPrompts)
        expect(msg?.promptsPresetCardTitle).not.toBe(MESSAGES.en.gitAgent.promptsPresetCardTitle)
        expect(msg?.promptsCustomCardTitle).not.toBe(MESSAGES.en.gitAgent.promptsCustomCardTitle)
      }
    }
  })
})
