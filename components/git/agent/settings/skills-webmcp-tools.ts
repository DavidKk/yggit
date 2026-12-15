import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import { isReadOnlySystemSkill, saveSkill, toggleSkill } from '@/lib/skills/storage'
import type { AwarenessEventKind, SkillAwarenessConfig, SkillDescriptor } from '@/lib/skills/types'

export interface SkillsWebMcpContext {
  skills: SkillDescriptor[]
  kindFilter: 'all' | 'awareness' | 'standard'
  setKindFilter: (next: 'all' | 'awareness' | 'standard') => void
  onReload?: () => Promise<void>
}

export function buildSkillsWebMcpTools(getContext: () => SkillsWebMcpContext | null): WebMcpToolDefinition[] {
  return [
    {
      name: 'yggit_list_skills',
      description: 'List installed and preset Agent Skills cleanly distinguishing Awareness briefing rules from ordinary Chat Skills.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['all', 'awareness', 'standard'], description: 'Filter by skill kind (default "all").' },
        },
        additionalProperties: false,
      },
      execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The Skills settings page is not active.')
        const kind = input?.kind === 'awareness' || input?.kind === 'standard' ? input.kind : 'all'
        const filtered = ctx.skills.filter((s) => {
          if (kind === 'awareness') return Boolean(s.awareness)
          if (kind === 'standard') return !s.awareness
          return true
        })
        return {
          ok: true,
          activeFilter: ctx.kindFilter,
          total: filtered.length,
          awarenessCount: ctx.skills.filter((s) => Boolean(s.awareness)).length,
          standardCount: ctx.skills.filter((s) => !s.awareness).length,
          skills: filtered.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            kind: s.awareness ? 'awareness' : 'standard',
            origin: s.presetId || s.source.type === 'builtin' ? 'preset' : s.source.type,
            enabled: s.enabled,
            isCustomized: Boolean(s.isCustomized),
            awareness: s.awareness || null,
            stats: s.stats || null,
          })),
        }
      },
    },
    {
      name: 'yggit_manage_skill_awareness',
      description: 'Filter the Skills list by kind (all/awareness/standard), toggle a Skill enabled state, or configure a Skill’s Awareness scope and priority.',
      annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['set_filter', 'toggle', 'update_awareness'] },
          kind: { type: 'string', enum: ['all', 'awareness', 'standard'] },
          skillId: { type: 'string' },
          enabled: { type: 'boolean' },
          alwaysInclude: { type: 'boolean' },
          priority: { type: 'number' },
          repos: { type: 'array', items: { type: 'string' } },
          branches: { type: 'array', items: { type: 'string' } },
          events: { type: 'array', items: { type: 'string', enum: ['revisit', 'rewrite', 'sync'] } },
        },
        required: ['action'],
        additionalProperties: false,
      },
      async execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The Skills settings page is not active.')
        const action = typeof input?.action === 'string' ? input.action : ''

        if (action === 'set_filter') {
          const kind = input?.kind === 'awareness' || input?.kind === 'standard' ? input.kind : 'all'
          ctx.setKindFilter(kind)
          return { ok: true, action, kind }
        }

        const skillId = typeof input?.skillId === 'string' ? input.skillId.trim() : ''
        if (!skillId) return webMcpError('invalid_input', 'skillId is required for this action.')
        const target = ctx.skills.find((s) => s.id === skillId)
        if (!target) return webMcpError('skill_not_found', `Skill "${skillId}" was not found.`)
        if (isReadOnlySystemSkill(target)) {
          return webMcpError('read_only', `Skill "${skillId}" is a read-only system Skill and cannot be modified.`)
        }

        if (action === 'toggle') {
          const nextEnabled = typeof input?.enabled === 'boolean' ? input.enabled : !target.enabled
          await toggleSkill(skillId, nextEnabled)
          if (ctx.onReload) await ctx.onReload()
          return { ok: true, action, skillId, enabled: nextEnabled }
        }

        if (action === 'update_awareness') {
          const prev = target.awareness
          const nextEvents = Array.isArray(input?.events)
            ? (input.events.filter((e) => e === 'revisit' || e === 'rewrite' || e === 'sync') as AwarenessEventKind[])
            : prev?.scope?.events
          const nextRepos = Array.isArray(input?.repos) ? input.repos.filter((v): v is string => typeof v === 'string') : prev?.scope?.repos
          const nextBranches = Array.isArray(input?.branches) ? input.branches.filter((v): v is string => typeof v === 'string') : prev?.scope?.branches

          const cleanScope =
            nextRepos?.length || nextBranches?.length || nextEvents?.length
              ? {
                  ...(nextRepos?.length ? { repos: nextRepos } : {}),
                  ...(nextBranches?.length ? { branches: nextBranches } : {}),
                  ...(nextEvents?.length ? { events: nextEvents } : {}),
                }
              : undefined

          const nextAwareness: SkillAwarenessConfig = {
            alwaysInclude: typeof input?.alwaysInclude === 'boolean' ? input.alwaysInclude : Boolean(prev?.alwaysInclude),
            priority: typeof input?.priority === 'number' ? Math.min(10, Math.max(0, Math.round(input.priority))) : (prev?.priority ?? 0),
            ...(cleanScope ? { scope: cleanScope } : {}),
          }

          const updated: SkillDescriptor = {
            ...target,
            awareness: nextAwareness,
            ...(target.presetId || target.source.type === 'builtin' ? { isCustomized: true } : {}),
            updatedAt: Date.now(),
          }
          await saveSkill(updated)
          if (ctx.onReload) await ctx.onReload()
          return { ok: true, action, skillId, awareness: nextAwareness }
        }

        return webMcpError('invalid_input', 'Unsupported skill awareness management action.')
      },
    },
  ]
}
