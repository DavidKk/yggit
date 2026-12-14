import type { McpServerConfig } from '@/lib/mcp/types'

import prebuiltSearchIndexJson from './generated/tool-search-index.json'
import { rankToolsWithBm25 } from './tool-bm25'
import type { ToolSearchIndexFile } from './tool-retrieval-types'
import type { AgentToolDefinition } from './types'

const PREBUILT_SEARCH_INDEX = prebuiltSearchIndexJson as ToolSearchIndexFile

export const TOOL_DISCOVER_NAME = 'yggit_discover_tools'

export const TOOL_DISCOVER_DEFINITION: AgentToolDefinition = {
  type: 'function',
  function: {
    name: TOOL_DISCOVER_NAME,
    description:
      'Discover additional built-in Git/Workdesk tools and connected external MCP tools matching a task description when no suitable tool is currently active. Dynamically loads matching tools for immediate follow-up calls.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Task keywords, capability intent, or MCP server/tool name to search for. Required unless listing MCP tools.',
        },
        source: {
          type: 'string',
          enum: ['all', 'builtin', 'mcp'],
          description: 'Filter candidate tools by origin: all (default), builtin, or mcp.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of matching tools to return (default 8, max 20).',
        },
      },
      required: ['query'],
    },
  },
}

export interface DiscoveredToolEntry {
  name: string
  source: 'builtin' | 'mcp'
  serverName?: string
  description: string
  requiredParams: string[]
  paramNames: string[]
  score: number
}

function resolveMcpMetadata(toolName: string, description: string, mcpServers?: readonly McpServerConfig[]): { source: 'builtin' | 'mcp'; serverName?: string } {
  if (!toolName.startsWith('mcp__')) {
    return { source: 'builtin' }
  }
  const parts = toolName.split('__')
  const serverId = parts[1] || ''
  const matchedServer = mcpServers?.find((s) => s.id === serverId)
  if (matchedServer?.name) {
    return { source: 'mcp', serverName: matchedServer.name }
  }
  const prefixMatch = description.match(/^\[MCP:\s*([^\]]+)\]/i)
  return {
    source: 'mcp',
    serverName: prefixMatch?.[1]?.trim() || serverId || undefined,
  }
}

/**
 * Search currently scoped built-in and MCP tool definitions using multilingual BM25 + alias matching.
 */
export function executeDiscoverTools(
  args: Record<string, unknown>,
  availableTools: readonly AgentToolDefinition[],
  mcpServers?: readonly McpServerConfig[]
):
  | {
      ok: true
      data: {
        query: string
        source: 'all' | 'builtin' | 'mcp'
        totalScanned: number
        returned: number
        discoveredToolNames: string[]
        tools: DiscoveredToolEntry[]
      }
    }
  | { ok: false; error: string } {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  const source: 'all' | 'builtin' | 'mcp' = args.source === 'builtin' || args.source === 'mcp' ? args.source : 'all'
  const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.trunc(args.limit) : 8
  const limit = Math.max(1, Math.min(20, rawLimit))

  if (!query && source !== 'mcp') {
    return { ok: false, error: 'query is required for yggit_discover_tools' }
  }

  const candidates = availableTools.filter((tool) => {
    if (tool.function.name === TOOL_DISCOVER_NAME) return false
    const isMcp = tool.function.name.startsWith('mcp__')
    if (source === 'mcp') return isMcp
    if (source === 'builtin') return !isMcp
    return true
  })

  if (candidates.length === 0) {
    return {
      ok: true,
      data: {
        query,
        source,
        totalScanned: 0,
        returned: 0,
        discoveredToolNames: [],
        tools: [],
      },
    }
  }

  const byName = new Map(candidates.map((tool) => [tool.function.name, tool]))
  const ranked = query ? rankToolsWithBm25(query, candidates, PREBUILT_SEARCH_INDEX.entries) : []

  let selected: Array<{ name: string; score: number }> = ranked
    .filter((entry) => entry.bm25 > 0 || entry.exactNameHit)
    .slice(0, limit)
    .map((entry) => ({ name: entry.name, score: Number(entry.bm25.toFixed(3)) }))

  // When searching MCP tools with sparse descriptions (or empty query under source="mcp"),
  // return server/name substring matches or enabled MCP entries so the caller sees concrete tool names.
  if (selected.length === 0 && source === 'mcp') {
    const qLower = query.toLowerCase()
    const mcpMatches = candidates
      .filter((tool) => {
        if (!qLower || qLower === 'mcp') return true
        const meta = resolveMcpMetadata(tool.function.name, tool.function.description || '', mcpServers)
        return (
          tool.function.name.toLowerCase().includes(qLower) ||
          (tool.function.description || '').toLowerCase().includes(qLower) ||
          (meta.serverName || '').toLowerCase().includes(qLower)
        )
      })
      .slice(0, limit)
    const fallbackList = mcpMatches.length > 0 ? mcpMatches : candidates.slice(0, limit)
    selected = fallbackList.map((tool) => ({ name: tool.function.name, score: 0.5 }))
  }

  const tools: DiscoveredToolEntry[] = selected
    .map(({ name, score }) => {
      const def = byName.get(name)
      if (!def) return null
      const description = (def.function.description || '').trim()
      const meta = resolveMcpMetadata(name, description, mcpServers)
      const props = def.function.parameters?.properties || {}
      const requiredParams = Array.isArray(def.function.parameters?.required) ? def.function.parameters.required : []
      return {
        name,
        source: meta.source,
        ...(meta.serverName ? { serverName: meta.serverName } : {}),
        description,
        requiredParams,
        paramNames: Object.keys(props),
        score,
      } satisfies DiscoveredToolEntry
    })
    .filter((entry): entry is DiscoveredToolEntry => entry !== null)

  return {
    ok: true,
    data: {
      query,
      source,
      totalScanned: candidates.length,
      returned: tools.length,
      discoveredToolNames: tools.map((entry) => entry.name),
      tools,
    },
  }
}

/**
 * Resolve all live browser-scoped built-in, WebMCP page, and connected MCP tools and execute discovery.
 */
export async function executeClientDiscoverTools(
  args: Record<string, unknown>,
  baseTools: readonly AgentToolDefinition[],
  mcpDefsBuilder: (servers: McpServerConfig[]) => AgentToolDefinition[],
  repo?: string
): Promise<{ ok: boolean; result: unknown }> {
  const [{ listMcpServers }, { getLivePageTools }, { filterToolsForWorkspaceScope, isWorkdeskMultiRepoPathname, resolveWorkspaceScope }] = await Promise.all([
    import('@/lib/mcp/storage'),
    import('@/lib/mcp/live-page-tools'),
    import('@/lib/agent/tool-scope'),
  ])
  const servers = await listMcpServers().catch(() => [] as McpServerConfig[])
  const pageTools: AgentToolDefinition[] = getLivePageTools().map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema as AgentToolDefinition['function']['parameters'],
    },
  }))
  const workspaceScope = resolveWorkspaceScope({
    explicitScope: typeof window !== 'undefined' && isWorkdeskMultiRepoPathname(window.location.pathname) ? 'workdesk' : undefined,
    repo,
  })
  const deduped = new Map<string, AgentToolDefinition>()
  for (const def of [...baseTools, ...pageTools, ...mcpDefsBuilder(servers)]) {
    if (!deduped.has(def.function.name)) {
      deduped.set(def.function.name, def)
    }
  }
  const scoped = filterToolsForWorkspaceScope(Array.from(deduped.values()), { workspaceScope, repo })
  const out = executeDiscoverTools(args, scoped, servers)
  return out.ok ? { ok: true, result: out.data } : { ok: false, result: { error: out.error } }
}
