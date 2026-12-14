import { normalizeWatchCapabilities, type ParsedSkillMd, type SkillExecutionScope, type SkillTriggerSpec, type SkillWatchContextCapability } from './types'

function parseListValue(raw: string): string[] {
  const cleaned = raw.trim().replace(/^\[|\]$/g, '')
  if (!cleaned) return []
  return cleaned
    .split(',')
    .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
}

function assignTriggerKey(triggers: SkillTriggerSpec, key: string, values: string[]): void {
  if (values.length === 0) return
  if (key === 'keywords' || key === 'triggers.keywords') {
    triggers.keywords = [...(triggers.keywords ?? []), ...values]
  } else if (key === 'afterTools' || key === 'after_tools' || key === 'triggers.afterTools') {
    triggers.afterTools = [...(triggers.afterTools ?? []), ...values]
  } else if (key === 'requiredTools' || key === 'required_tools' || key === 'triggers.requiredTools') {
    triggers.requiredTools = [...(triggers.requiredTools ?? []), ...values]
  } else if (key === 'mcpServers' || key === 'mcp_servers' || key === 'triggers.mcpServers') {
    triggers.mcpServers = [...(triggers.mcpServers ?? []), ...values]
  } else if (key === 'actions' || key === 'triggers.actions') {
    triggers.actions = [...(triggers.actions ?? []), ...values]
  }
}

function normalizeSkillScope(raw: string): SkillExecutionScope | undefined {
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'workdesk' || normalized === 'repo' || normalized === 'global') return normalized
  return undefined
}

/**
 * Parses SKILL.md containing optional YAML frontmatter.
 * Supports triggers (keywords / afterTools) and compactHint alongside name & description.
 */
export function parseSkillMarkdown(raw: string): ParsedSkillMd {
  const trimmed = raw.trim()
  let name = ''
  let description = ''
  let compactHint = ''
  let body = trimmed
  const metadata: Record<string, unknown> = {}
  const triggers: SkillTriggerSpec = {}
  const rawCapabilities: string[] = []

  if (trimmed.startsWith('---')) {
    const endMatch = trimmed.indexOf('\n---', 3)
    if (endMatch !== -1) {
      const frontmatter = trimmed.slice(3, endMatch).trim()
      body = trimmed.slice(endMatch + 4).trim()

      const lines = frontmatter.split('\n')
      let activeListKey: string | null = null
      let inTriggersBlock = false

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue

        if (line.startsWith('- ') && activeListKey) {
          const item = line
            .slice(2)
            .trim()
            .replace(/^['"]|['"]$/g, '')
          if (item) {
            if (activeListKey === 'contextCapabilities' || activeListKey === 'context_capabilities') {
              rawCapabilities.push(item)
            } else {
              assignTriggerKey(triggers, activeListKey, [item])
            }
          }
          continue
        }

        const indent = rawLine.search(/\S/)
        const colonIdx = line.indexOf(':')
        if (colonIdx === -1) continue

        const key = line.slice(0, colonIdx).trim()
        const rawVal = line.slice(colonIdx + 1).trim()
        const val = rawVal.replace(/^['"]|['"]$/g, '')

        if (indent === 0) {
          inTriggersBlock = key === 'triggers'
          activeListKey = null
        }

        const qualifiedKey = indent > 0 && inTriggersBlock && !key.startsWith('triggers.') ? `triggers.${key}` : key

        if (!rawVal) {
          if (
            qualifiedKey === 'keywords' ||
            qualifiedKey === 'triggers.keywords' ||
            qualifiedKey === 'afterTools' ||
            qualifiedKey === 'after_tools' ||
            qualifiedKey === 'triggers.afterTools' ||
            qualifiedKey === 'requiredTools' ||
            qualifiedKey === 'required_tools' ||
            qualifiedKey === 'triggers.requiredTools' ||
            qualifiedKey === 'mcpServers' ||
            qualifiedKey === 'mcp_servers' ||
            qualifiedKey === 'triggers.mcpServers' ||
            qualifiedKey === 'actions' ||
            qualifiedKey === 'triggers.actions' ||
            qualifiedKey === 'contextCapabilities' ||
            qualifiedKey === 'context_capabilities'
          ) {
            activeListKey = qualifiedKey
          }
          continue
        }

        activeListKey = null
        metadata[qualifiedKey] = val

        if (qualifiedKey === 'name') name = val
        else if (qualifiedKey === 'description') description = val
        else if (qualifiedKey === 'compactHint' || qualifiedKey === 'compact_hint') compactHint = val
        else if (qualifiedKey === 'scope' || qualifiedKey === 'triggers.scope') {
          const parsedScope = normalizeSkillScope(val)
          if (parsedScope) triggers.scope = parsedScope
        } else if (qualifiedKey === 'contextCapabilities' || qualifiedKey === 'context_capabilities') {
          const items = parseListValue(rawVal)
          metadata[qualifiedKey] = items
          rawCapabilities.push(...items)
        } else if (
          qualifiedKey === 'keywords' ||
          qualifiedKey === 'triggers.keywords' ||
          qualifiedKey === 'afterTools' ||
          qualifiedKey === 'after_tools' ||
          qualifiedKey === 'triggers.afterTools' ||
          qualifiedKey === 'requiredTools' ||
          qualifiedKey === 'required_tools' ||
          qualifiedKey === 'triggers.requiredTools' ||
          qualifiedKey === 'mcpServers' ||
          qualifiedKey === 'mcp_servers' ||
          qualifiedKey === 'triggers.mcpServers' ||
          qualifiedKey === 'actions' ||
          qualifiedKey === 'triggers.actions'
        ) {
          const items = parseListValue(rawVal)
          metadata[qualifiedKey] = items
          assignTriggerKey(triggers, qualifiedKey, items)
        }
      }
    }
  }

  // If no name found in frontmatter, extract first Markdown heading
  if (!name) {
    const headingMatch = body.match(/^#+\s*(.+)$/m)
    if (headingMatch) {
      name = headingMatch[1].trim()
    } else {
      name = 'Untitled Skill'
    }
  }

  // If no description in frontmatter, extract first paragraph
  if (!description) {
    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
    if (lines.length > 0) {
      description = lines[0].slice(0, 160)
    } else {
      description = 'Custom Agent Skill instructions.'
    }
  }

  const hasTriggers = Boolean(
    triggers.keywords?.length || triggers.afterTools?.length || triggers.requiredTools?.length || triggers.mcpServers?.length || triggers.scope || triggers.actions?.length
  )
  if (hasTriggers) metadata.triggers = triggers
  const contextCapabilities: SkillWatchContextCapability[] = normalizeWatchCapabilities(rawCapabilities)
  if (contextCapabilities.length > 0) metadata.contextCapabilities = contextCapabilities

  return {
    name,
    description,
    body,
    ...(hasTriggers ? { triggers } : {}),
    ...(compactHint ? { compactHint } : {}),
    ...(contextCapabilities.length > 0 ? { contextCapabilities } : {}),
    metadata,
  }
}
