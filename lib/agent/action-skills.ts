import { buildSkillsSystemPrompt, matchSkillsForAction } from '@/lib/skills/matcher'
import { PRESET_SKILLS } from '@/lib/skills/presets'
import { listSkills } from '@/lib/skills/storage'
import type { AgentSkillAction, SkillDescriptor } from '@/lib/skills/types'

import { isSmallModelConfig } from './model-context-window'
import type { EphemeralAgentConfig } from './types'

export interface ResolvedActionSkillsPrompt {
  promptSuffix: string
  matchedSkillNames: string[]
}

/**
 * Loads active Skills bound to a specific inline Agent editing action (`branch_naming`, `commit_message`, `review_comment`, etc.)
 * and formats them using the compact/full prompt strategy matching the active model tier.
 */
export async function resolveActionSkillsPrompt(
  action: AgentSkillAction,
  config?: Partial<Pick<EphemeralAgentConfig, 'provider' | 'model' | 'baseUrl' | 'contextWindow' | 'isSmallModel'>> | null,
  explicitSkills?: SkillDescriptor[]
): Promise<ResolvedActionSkillsPrompt> {
  let skills = explicitSkills
  if (!skills) {
    try {
      skills = await listSkills()
    } catch {
      skills = PRESET_SKILLS
    }
  }
  const matched = matchSkillsForAction(action, skills)
  if (matched.length === 0) {
    return { promptSuffix: '', matchedSkillNames: [] }
  }
  const mode = isSmallModelConfig(config) ? 'compact' : 'full'
  return {
    promptSuffix: buildSkillsSystemPrompt(matched, mode),
    matchedSkillNames: matched.map((s) => s.name),
  }
}
