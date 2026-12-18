import type { AgentToolDefinition } from '@/lib/agent/types'

export const WORKSPACE_CONTRACT_TOOL_NAME = 'yggit_search_sibling_repo_contracts'

export const WORKSPACE_CONTRACT_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: WORKSPACE_CONTRACT_TOOL_NAME,
      description:
        'Read-only cross-repository contract search across sibling local repositories in the user’s Yggit catalog. Finds matching API routes, schemas, DTOs, OpenAPI/Proto/GraphQL definitions, and recent related commits to prevent multi-repo API or contract drift.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Contract keyword, endpoint path, DTO/schema name, or symbol to search across sibling repositories.',
          },
          groupFilter: {
            type: 'string',
            description: 'Optional workspace folder/group filter to narrow sibling repositories.',
          },
          limitPerRepo: {
            type: 'number',
            description: 'Maximum matches returned per sibling repository (default: 4, max: 10).',
          },
        },
        required: ['query'],
      },
    },
  },
]
