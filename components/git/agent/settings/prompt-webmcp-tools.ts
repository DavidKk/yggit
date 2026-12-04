import { estimatePromptTokens } from '@/lib/agent/model-context-window'
import { listSystemPrompts } from '@/lib/agent/system-prompts'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export interface PromptEditorWebMcpContext {
  mode: 'new' | 'edit' | 'preset_readonly'
  promptId: string
  name: string
  description: string
  content: string
  onUpdateDraft: (patch: { name?: string; description?: string; content?: string }) => void
}

export function buildPromptEditorWebMcpTools(getContext: () => PromptEditorWebMcpContext | null): WebMcpToolDefinition[] {
  return [
    {
      name: 'yggit_list_system_prompts',
      description: 'List all built-in preset and custom System Prompts currently available in Yggdrasil settings.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      execute() {
        const items = listSystemPrompts()
        return {
          ok: true,
          count: items.length,
          prompts: items.map((item) => ({
            id: item.id,
            name: item.name,
            description: item.description,
            kind: item.kind,
            charCount: item.content.length,
            tokenEstimate: estimatePromptTokens([{ content: item.content }]),
          })),
        }
      },
    },
    {
      name: 'yggit_get_prompt_editor_state',
      description: 'Read the active System Prompt detail/create editor fields (mode, promptId, name, description, content, stats).',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      execute() {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The System Prompt editor is not active.')
        const trimmed = ctx.content.trim()
        return {
          ok: true,
          mode: ctx.mode,
          promptId: ctx.promptId,
          readOnly: ctx.mode === 'preset_readonly',
          name: ctx.name,
          description: ctx.description,
          content: ctx.content,
          stats: {
            charCount: trimmed.length,
            tokenEstimate: trimmed ? estimatePromptTokens([{ content: trimmed }]) : 0,
          },
        }
      },
    },
    {
      name: 'yggit_update_prompt_draft',
      description:
        'Assist the user by writing or refining the active custom System Prompt draft fields (name, description, content, or appendContent) without saving until the user confirms.',
      annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional updated prompt name.' },
          description: { type: 'string', description: 'Optional updated prompt description.' },
          content: { type: 'string', description: 'Full replacement text for the System Prompt instructions.' },
          appendContent: { type: 'string', description: 'Optional section or rules text to append to the existing content.' },
        },
        additionalProperties: false,
      },
      execute(input) {
        const ctx = getContext()
        if (!ctx) return webMcpError('context_stale', 'The System Prompt editor is not active.')
        if (ctx.mode === 'preset_readonly') {
          return webMcpError('readonly_preset', 'Built-in preset System Prompts are read-only and cannot be edited.')
        }

        const patch: { name?: string; description?: string; content?: string } = {}
        if (typeof input.name === 'string') patch.name = input.name
        if (typeof input.description === 'string') patch.description = input.description
        if (typeof input.content === 'string') {
          patch.content = input.content
        } else if (typeof input.appendContent === 'string' && input.appendContent.trim()) {
          const existing = ctx.content.trimEnd()
          patch.content = existing ? `${existing}\n\n${input.appendContent.trim()}` : input.appendContent.trim()
        }

        if (patch.name === undefined && patch.description === undefined && patch.content === undefined) {
          return webMcpError('invalid_input', 'Provide at least one field among name, description, content, or appendContent.')
        }

        ctx.onUpdateDraft(patch)
        const nextContent = patch.content ?? ctx.content
        return {
          ok: true,
          updatedFields: Object.keys(patch),
          name: patch.name ?? ctx.name,
          description: patch.description ?? ctx.description,
          charCount: nextContent.trim().length,
          tokenEstimate: nextContent.trim() ? estimatePromptTokens([{ content: nextContent.trim() }]) : 0,
        }
      },
    },
  ]
}
