import type { AgentPatternMemory } from '@/lib/agent/memory-types'
import { saveSkill } from '@/lib/skills/storage'
import type { SkillDescriptor } from '@/lib/skills/types'

/**
 * Promotes a distilled cross-scope pattern into a permanent custom SkillDescriptor without stale source blobs.
 */
export async function promotePatternMemoryToSkill(pattern: AgentPatternMemory): Promise<SkillDescriptor> {
  const now = Date.now()
  const skillId = `memory_skill_${now.toString(36)}`
  const refSection = pattern.referenceFiles.length > 0 ? `\n\nReference files to inspect live before editing:\n${pattern.referenceFiles.map((f) => `- ${f}`).join('\n')}` : ''
  const skill: SkillDescriptor = {
    id: skillId,
    name: pattern.title,
    description: `${pattern.sourceScopeLabel} (${pattern.kind})`,
    source: { type: 'local', uri: `agent://memory/${pattern.patternId}` },
    content: `---\nname: ${pattern.title}\ndescription: ${pattern.sourceScopeLabel} (${pattern.kind})\n---\n\n# ${pattern.title}\n\n${pattern.patternDigest}${refSection}\n`,
    compactHint: pattern.patternDigest.slice(0, 320),
    enabled: true,
    trusted: true,
    createdAt: now,
    updatedAt: now,
  }
  await saveSkill(skill)
  return skill
}
