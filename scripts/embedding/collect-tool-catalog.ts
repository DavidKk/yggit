import { createHash } from 'node:crypto'

import { buildGitFileViewerTools } from '@/components/git/diff/file-viewer-webmcp-tools'
import { buildGitHistoryTools } from '@/components/git/history/history-webmcp-tools'
import { buildGitHistoryWriteTools } from '@/components/git/history/history-write-webmcp-tools'
import { buildProjectMenuTools } from '@/components/git/project-menu/webmcp-tools'
import { buildGitBranchAuditTools } from '@/components/git/sidebar/branch-audit-webmcp-tools'
import { buildGitPanelWebMcpTools } from '@/components/git/sidebar/panel-webmcp-tools'
import { buildGitStashTools } from '@/components/git/sidebar/stash-webmcp-tools'
import { buildGitSidebarTools } from '@/components/git/sidebar/webmcp-tools'
import { buildWorkdeskTools } from '@/components/workdesk/workdesk-webmcp-tools'
import { QUERY_SESSION_LOGS_TOOL_DEFINITION } from '@/lib/agent/session-log-store'
import { SUBTASK_TOOL_DEFINITION } from '@/lib/agent/subtask-orchestrator'
import { PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION } from '@/lib/agent/suggestion-card-tool'
import { getToolSearchAliases } from '@/lib/agent/tool-aliases'
import type { ToolSearchIndexEntry } from '@/lib/agent/tool-retrieval-types'
import { AGENT_GIT_TOOLS } from '@/lib/agent/tools'
import { buildAgentProjectTools } from '@/lib/git/agent-project-tools'
import { buildWorkspaceLogsTools } from '@/lib/mcp/logs-webmcp-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export interface CollectedToolCatalogEntry extends ToolSearchIndexEntry {
  retrievalText: string
}

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
}

export function extractSchemaParametersText(inputSchema?: Record<string, unknown>): string {
  if (!inputSchema || typeof inputSchema !== 'object') return ''
  const properties = (inputSchema as { properties?: Record<string, unknown> }).properties
  if (!properties || typeof properties !== 'object') return ''
  const lines: string[] = []
  for (const [paramName, rawProp] of Object.entries(properties)) {
    if (!rawProp || typeof rawProp !== 'object') {
      lines.push(paramName)
      continue
    }
    const prop = rawProp as { description?: unknown; enum?: unknown }
    const desc = typeof prop.description === 'string' ? prop.description.trim() : ''
    const enumPart = Array.isArray(prop.enum) && prop.enum.length > 0 ? `(${prop.enum.join(', ')})` : ''
    lines.push([paramName, desc, enumPart].filter(Boolean).join(': '))
  }
  return lines.join('\n')
}

export function formatToolRetrievalText(entry: Pick<ToolSearchIndexEntry, 'name' | 'description' | 'parametersText' | 'aliases'>): string {
  const spacedName = entry.name.replace(/[_-]+/g, ' ')
  return [entry.name, spacedName !== entry.name ? spacedName : '', entry.description, entry.parametersText, entry.aliases.join(' | ')]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
}

export function computeToolContentHash(payload: { name: string; description: string; parametersText: string; aliases: string[] }): string {
  const digest = createHash('sha256').update(stableJson(payload)).digest('hex')
  return `sha256:${digest}`
}

export function collectBuiltInToolCatalog(): CollectedToolCatalogEntry[] {
  const byName = new Map<string, { name: string; description: string; inputSchema?: Record<string, unknown> }>()

  for (const tool of [...AGENT_GIT_TOOLS, SUBTASK_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_DEFINITION, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION]) {
    byName.set(tool.function.name, {
      name: tool.function.name,
      description: tool.function.description || '',
      inputSchema: tool.function.parameters as Record<string, unknown> | undefined,
    })
  }

  const webMcpLists: WebMcpToolDefinition[][] = [
    buildAgentProjectTools(() => null, 'local', '', true),
    buildGitSidebarTools(() => null),
    buildGitPanelWebMcpTools('local', () => null),
    buildGitBranchAuditTools('local', () => null, true),
    buildGitStashTools('local', () => null),
    buildGitHistoryTools('local', () => null),
    buildGitHistoryWriteTools('local', true, () => null),
    buildGitFileViewerTools('local', () => null),
    buildProjectMenuTools(() => null),
    buildWorkdeskTools(() => null),
    buildWorkspaceLogsTools(() => null),
  ]

  for (const list of webMcpLists) {
    for (const tool of list) {
      if (!byName.has(tool.name)) {
        byName.set(tool.name, {
          name: tool.name,
          description: tool.description || '',
          inputSchema: tool.inputSchema,
        })
      }
    }
  }

  return Array.from(byName.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) => {
      const description = item.description.trim()
      const parametersText = extractSchemaParametersText(item.inputSchema)
      const aliases = getToolSearchAliases(item.name)
      const contentHash = computeToolContentHash({
        name: item.name,
        description,
        parametersText,
        aliases,
      })
      const base: ToolSearchIndexEntry = {
        name: item.name,
        description,
        parametersText,
        aliases,
        contentHash,
      }
      return {
        ...base,
        retrievalText: formatToolRetrievalText(base),
      }
    })
}

export function computeCatalogToolsHash(entries: Array<Pick<ToolSearchIndexEntry, 'name' | 'contentHash'>>): string {
  const canonical = entries.map((entry) => `${entry.name}:${entry.contentHash}`).join('\n')
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`
}
