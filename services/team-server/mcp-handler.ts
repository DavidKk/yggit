import { normalizeRadarRepoIdentity } from '@/lib/team/conflict-radar'
import type { TeamMemoryKind, TeamUserSummary } from '@/lib/team/types'

import type { TeamAuthAndConfigStore } from './auth-store'
import type { TeamDbClient } from './db'
import { computeTeamEmbedding } from './llm-gateway'
import type { TeamVectorKnowledgeStore } from './vector-store'
import { filterWorkspaceCatalogsForUser, listTeamWorkspaceCatalogs } from './workspace-routes'

const TEAM_MCP_PROTOCOL_VERSION = '2025-03-26'
const SUPPORTED_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'])

export const TEAM_SERVER_MCP_TOOLS = [
  {
    name: 'yggit_recall_team_memory',
    description: 'Hybrid pgvector + full-text recall across team conflict-resolution episodes, rollback lessons, and team architecture specs for a repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string', description: 'Normalized repository identity (e.g. "git.company.com/org/repo").' },
        query: { type: 'string', description: 'Semantic search query describing the conflict, module, or architecture question.' },
        touchedPaths: { type: 'array', items: { type: 'string' }, description: 'Optional file paths involved in the current task.' },
        limit: { type: 'number', description: 'Maximum items per category (default: 5).' },
      },
      required: ['repoIdentity', 'query'],
      additionalProperties: false,
    },
    annotations: { title: 'Recall Team Vector Memory & Specs', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'yggit_record_team_memory',
    description: 'Persist a redacted semantic conflict-resolution pattern, rollback lesson, or troubleshooting episode into the shared team pgvector memory base.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string', description: 'Normalized repository identity (e.g. "git.company.com/org/repo").' },
        kind: { type: 'string', enum: ['conflict_resolution', 'rollback_lesson', 'troubleshooting'] },
        title: { type: 'string', description: 'Concise summary title.' },
        summary: { type: 'string', description: 'Detailed semantic cause and resolution approach (secrets are automatically redacted).' },
        touchedPaths: { type: 'array', items: { type: 'string' } },
      },
      required: ['repoIdentity', 'kind', 'title', 'summary'],
      additionalProperties: false,
    },
    annotations: { title: 'Record Team Episodic Memory', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'yggit_search_team_mr_knowledge',
    description: 'Search historical team Merge Requests / Pull Requests by semantic intent or keywords to spot related prior changes.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string' },
        query: { type: 'string' },
        limit: { type: 'number' },
      },
      required: ['repoIdentity', 'query'],
      additionalProperties: false,
    },
    annotations: { title: 'Search Team MR Semantic Index', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'yggit_report_team_branch_activity',
    description: 'Report active branch and modified file paths from this workstation/Agent so teammates across machines can detect early file overlaps.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string' },
        branch: { type: 'string' },
        touchedPaths: { type: 'array', items: { type: 'string' } },
        machineLabel: { type: 'string' },
      },
      required: ['repoIdentity', 'branch', 'touchedPaths'],
      additionalProperties: false,
    },
    annotations: { title: 'Report Cross-Machine Branch Activity', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'yggit_get_team_branch_activity',
    description: 'Inspect active branches and overlapping modified files reported by teammates and parallel Agents across all machines.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string' },
        myPaths: { type: 'array', items: { type: 'string' }, description: 'Optional local file paths to compute exact cross-teammate overlaps.' },
      },
      required: ['repoIdentity'],
      additionalProperties: false,
    },
    annotations: { title: 'Get Cross-Machine Teammate Activity', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'yggit_get_team_governance',
    description: 'Fetch active group-scoped team Skills, mandatory hygiene guards, 4-stage MR custom check policies, and optional linked Spec knowledge chunks.',
    inputSchema: {
      type: 'object',
      properties: {
        repoIdentity: { type: 'string', description: 'Optional canonical repository identity (e.g. github.com/org/repo).' },
        teamSpecDocIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional Spec document IDs (from .yggit.json teamSpecDocIds) to hydrate linked knowledge chunks.',
        },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Get Team Governance Rules', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'yggit_query_workspace_contracts',
    description:
      'Read-only cross-repository contract & MR search across sibling repositories in the user’s Team Multi-Repo Workspace Catalogs to prevent upstream/downstream API or schema drift.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'API endpoint, DTO/schema symbol, or contract keyword to verify across sibling repositories.' },
        workspaceId: { type: 'string', description: 'Optional workspace catalog ID to narrow the sibling repository search.' },
        limit: { type: 'number', description: 'Maximum matches per sibling repository (default: 3).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { title: 'Query Cross-Repo Workspace Contracts', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
] as const

function rpcOk(id: string | number | null, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id, result }
}

function rpcErr(id: string | number | null, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

export async function handleTeamMcpJsonRpc(params: {
  payload: unknown
  user: TeamUserSummary
  authStore: TeamAuthAndConfigStore
  vectorStore: TeamVectorKnowledgeStore
  db?: TeamDbClient
}): Promise<{ status: number; body: unknown | null }> {
  const { payload, user, authStore, vectorStore, db } = params

  const handleOne = async (raw: unknown): Promise<Record<string, unknown> | null> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return rpcErr(null, -32600, 'Invalid Request')
    const msg = raw as { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: unknown }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined
    const id: string | number | null = typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null ? msg.id : null
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(id, -32600, 'Invalid JSON-RPC 2.0 request')
    if (!hasId) return null

    const p = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? (msg.params as Record<string, unknown>) : {}

    switch (msg.method) {
      case 'initialize': {
        const reqVer = typeof p.protocolVersion === 'string' ? p.protocolVersion.trim() : ''
        return rpcOk(id, {
          protocolVersion: SUPPORTED_VERSIONS.has(reqVer) ? reqVer : TEAM_MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'yggit-team-server', version: '0.1.0' },
          instructions:
            'Yggit Team Brain MCP Server: query cross-machine teammate file overlaps (`yggit_get_team_branch_activity`), recall pgvector conflict-resolution & architecture knowledge (`yggit_recall_team_memory`), and record solved conflict patterns (`yggit_record_team_memory`).',
        })
      }
      case 'ping':
        return rpcOk(id, {})
      case 'tools/list':
        return rpcOk(id, { tools: TEAM_SERVER_MCP_TOOLS })
      case 'tools/call': {
        const toolName = typeof p.name === 'string' ? p.name : ''
        const args = p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments) ? (p.arguments as Record<string, unknown>) : {}
        const known = TEAM_SERVER_MCP_TOOLS.some((t) => t.name === toolName)
        if (!known) return rpcErr(id, -32602, `Unknown team MCP tool: ${toolName}`)

        try {
          const result = await dispatchTeamMcpTool({ toolName, args, user, authStore, vectorStore, db })
          return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false })
        } catch (err) {
          return rpcOk(id, { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true })
        }
      }
      default:
        return rpcErr(id, -32601, `Method not found: ${msg.method}`)
    }
  }

  if (Array.isArray(payload)) {
    const out = (await Promise.all(payload.map(handleOne))).filter((x): x is Record<string, unknown> => x !== null)
    return out.length === 0 ? { status: 202, body: null } : { status: 200, body: out }
  }
  const single = await handleOne(payload)
  return single === null ? { status: 202, body: null } : { status: 200, body: single }
}

async function dispatchTeamMcpTool(params: {
  toolName: string
  args: Record<string, unknown>
  user: TeamUserSummary
  authStore: TeamAuthAndConfigStore
  vectorStore: TeamVectorKnowledgeStore
  db?: TeamDbClient
}): Promise<Record<string, unknown>> {
  const { toolName, args, user, authStore, vectorStore, db } = params
  const repoIdentity = typeof args.repoIdentity === 'string' ? args.repoIdentity.trim() : ''

  switch (toolName) {
    case 'yggit_recall_team_memory': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const touchedPaths = Array.isArray(args.touchedPaths) ? args.touchedPaths.filter((x): x is string => typeof x === 'string') : []
      const limit = typeof args.limit === 'number' ? args.limit : 5
      const embedding = await computeTeamEmbedding(authStore, query)
      const [memories, specChunks] = await Promise.all([
        vectorStore.searchEpisodicMemories({ repoIdentity, queryText: query, touchedPaths, queryEmbedding: embedding, limit }),
        vectorStore.searchKnowledgeChunks({ repoIdentity, queryText: query, queryEmbedding: embedding, limit }),
      ])
      return { repoIdentity, usedVectorEmbedding: Boolean(embedding), memories, specChunks }
    }

    case 'yggit_record_team_memory': {
      const rawKind = typeof args.kind === 'string' ? args.kind : 'conflict_resolution'
      const kind: TeamMemoryKind = rawKind === 'rollback_lesson' || rawKind === 'troubleshooting' ? rawKind : 'conflict_resolution'
      const title = typeof args.title === 'string' ? args.title : ''
      const summary = typeof args.summary === 'string' ? args.summary : ''
      const touchedPaths = Array.isArray(args.touchedPaths) ? args.touchedPaths.filter((x): x is string => typeof x === 'string') : []
      const embedding = await computeTeamEmbedding(authStore, `${title}\n${summary}`)
      const item = await vectorStore.recordEpisodicMemory({
        repoIdentity,
        kind,
        title,
        summary,
        touchedPaths,
        authorUserId: user.id,
        embedding,
      })
      return { recorded: item, embedded: Boolean(embedding) }
    }

    case 'yggit_search_team_mr_knowledge': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const embedding = await computeTeamEmbedding(authStore, query)
      const items = await vectorStore.searchMrKnowledge({
        repoIdentity,
        queryText: query,
        queryEmbedding: embedding,
        limit: typeof args.limit === 'number' ? args.limit : 5,
      })
      return { repoIdentity, usedVectorEmbedding: Boolean(embedding), items }
    }

    case 'yggit_report_team_branch_activity': {
      const branch = typeof args.branch === 'string' ? args.branch : ''
      const touchedPaths = Array.isArray(args.touchedPaths) ? args.touchedPaths.filter((x): x is string => typeof x === 'string') : []
      const machineLabel = typeof args.machineLabel === 'string' ? args.machineLabel : undefined
      await vectorStore.reportBranchActivity({
        repoIdentity,
        userId: user.id,
        username: user.username,
        branch,
        machineLabel,
        touchedPaths,
      })
      return { ok: true, repoIdentity, branch, reportedPathCount: touchedPaths.length }
    }

    case 'yggit_get_team_branch_activity': {
      const myPaths = new Set(Array.isArray(args.myPaths) ? args.myPaths.filter((x): x is string => typeof x === 'string') : [])
      const activities = await vectorStore.listRecentBranchActivities(repoIdentity)
      const overlaps = activities
        .filter((a) => a.userId !== user.id)
        .map((a) => ({
          ...a,
          overlappingPaths: myPaths.size > 0 ? a.touchedPaths.filter((p) => myPaths.has(p)) : [],
        }))
      return {
        repoIdentity,
        totalActiveBranches: activities.length,
        peerActivities: overlaps,
      }
    }

    case 'yggit_get_team_governance': {
      const governance = await authStore.getEffectiveGovernanceBundle(user)
      const teamSpecDocIds = Array.isArray(args.teamSpecDocIds) ? args.teamSpecDocIds.filter((x): x is string => typeof x === 'string') : []
      const linkedSpecChunks = teamSpecDocIds.length > 0 ? await vectorStore.listKnowledgeChunksByDocIds(teamSpecDocIds) : []
      return {
        ...(repoIdentity ? { repoIdentity } : {}),
        activeGroupIds: user.groupIds || [],
        governance,
        linkedSpecChunks,
      }
    }

    case 'yggit_query_workspace_contracts': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const workspaceId = typeof args.workspaceId === 'string' ? args.workspaceId.trim() : ''
      const perRepoLimit = Math.min(8, Math.max(1, typeof args.limit === 'number' ? args.limit : 3))
      const allWorkspaces = db ? filterWorkspaceCatalogsForUser(await listTeamWorkspaceCatalogs(db), user) : []
      const targetWorkspaces = workspaceId ? allWorkspaces.filter((ws) => ws.id === workspaceId) : allWorkspaces
      const embedding = query ? await computeTeamEmbedding(authStore, query) : null

      const repoMap = new Map<string, { repoIdentity: string; remoteUrl: string; defaultBranch: string; roleTag?: string; workspaceName: string }>()
      for (const ws of targetWorkspaces) {
        for (const repo of ws.repos) {
          const idKey = normalizeRadarRepoIdentity(repo.remoteUrl)
          if (!idKey || repoMap.has(idKey)) continue
          repoMap.set(idKey, {
            repoIdentity: idKey,
            remoteUrl: repo.remoteUrl,
            defaultBranch: repo.defaultBranch,
            roleTag: repo.roleTag,
            workspaceName: ws.name,
          })
        }
      }

      const contractMatches = await Promise.all(
        Array.from(repoMap.values())
          .slice(0, 16)
          .map(async (entry) => {
            const [recentMrs, specChunks] = await Promise.all([
              vectorStore.searchMrKnowledge({ repoIdentity: entry.repoIdentity, queryText: query, queryEmbedding: embedding, limit: perRepoLimit }),
              vectorStore.searchKnowledgeChunks({ repoIdentity: entry.repoIdentity, queryText: query, queryEmbedding: embedding, limit: perRepoLimit }),
            ])
            return {
              ...entry,
              recentMrs,
              specChunks,
            }
          })
      )

      return {
        query,
        usedVectorEmbedding: Boolean(embedding),
        workspaces: targetWorkspaces.map((ws) => ({ id: ws.id, name: ws.name, repoCount: ws.repos.length })),
        contractMatches: contractMatches.filter((m) => m.recentMrs.length > 0 || m.specChunks.length > 0),
      }
    }

    default:
      throw new Error(`Unsupported tool: ${toolName}`)
  }
}
