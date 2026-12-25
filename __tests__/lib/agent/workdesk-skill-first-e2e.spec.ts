import { executeClientOrMcpTool } from '@/lib/agent/client-tool-handlers'
import { extractProjectCandidatesFromBatchReport } from '@/lib/agent/project-batch-card'
import { executeDiscoverTools, TOOL_DISCOVER_DEFINITION, TOOL_DISCOVER_NAME } from '@/lib/agent/tool-discovery'
import { filterToolsForWorkspaceScope } from '@/lib/agent/tool-scope'
import { AGENT_GIT_TOOLS } from '@/lib/agent/tools'
import { expandActiveToolsOnLookupMiss, resolveTurnExecutionStrategy } from '@/lib/agent/turn-context-strategy'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { matchSkillsForPrompt } from '@/lib/skills/matcher'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { PRESET_SKILLS } from '@/lib/skills/presets'
import { deleteSkill, listSkills } from '@/lib/skills/storage'

const makeMcpTool = (name: string, description: string, required: string[] = []): AgentToolDefinition => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
      },
      required,
    },
  },
})

describe('Skill-first SOP & Scoped Tool Routing E2E', () => {
  it('routes paraphrased clean-merged-branches Workdesk prompt via builtin_workdesk_batch_sop without single-repo hijack', async () => {
    const paraphrasedPrompt = '帮我把那些合到主干没用的分支全清理了'
    const matchedSkills = matchSkillsForPrompt(paraphrasedPrompt, PRESET_SKILLS, {
      workspaceScope: 'workdesk',
    })
    expect(matchedSkills.some((skill) => skill.id === 'builtin_workdesk_batch_sop')).toBe(true)

    const scopedWorkdeskTools = filterToolsForWorkspaceScope(AGENT_GIT_TOOLS, {
      workspaceScope: 'workdesk',
      repo: '',
    })
    expect(scopedWorkdeskTools.some((t) => t.function.name === 'execute_workdesk_batch')).toBe(true)
    expect(scopedWorkdeskTools.some((t) => t.function.name === 'yggit_audit_branches')).toBe(false)
    expect(scopedWorkdeskTools.some((t) => t.function.name === TOOL_DISCOVER_NAME)).toBe(true)

    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'openai', model: 'qwen-7b', contextWindow: 8192 },
      prompt: paraphrasedPrompt,
      history: [],
      systemMessagesForEstimation: [],
      availableTools: scopedWorkdeskTools,
      matchedSkills,
      signal: new AbortController().signal,
      runPlannerStep: async () => ({
        id: 'plan_clean_merged',
        content: JSON.stringify({
          intent: 'cleanup_or_delete',
          tasks: [{ goal: paraphrasedPrompt, toolNames: ['execute_workdesk_batch', 'yggit_discover_tools'] }],
        }),
      }),
    })

    const activeNames = strategy.activeTools.map((t) => t.function.name)
    expect(activeNames).toContain('execute_workdesk_batch')
    expect(activeNames).toContain('yggit_discover_tools')
    expect(activeNames).not.toContain('yggit_audit_branches')
    expect(activeNames).not.toContain('yggit_cleanup_branches')
  })

  it('groups multiple merged branches of the same repository into one project selection candidate', () => {
    const candidates = extractProjectCandidatesFromBatchReport({
      dryRun: true,
      succeededItems: [
        { itemId: 'i1', repoId: 'repo_alpha', repoAlias: 'admin', branch: 'feat/old-a', origin: 'git.example.com' },
        { itemId: 'i2', repoId: 'repo_alpha', repoAlias: 'admin', branch: 'feat/old-b', origin: 'git.example.com' },
        { itemId: 'i3', repoId: 'repo_beta', repoAlias: 'web', branch: 'fix/merged-c', origin: 'git.example.com' },
      ],
      unresolvedItems: [],
    })

    expect(candidates).toHaveLength(2)
    expect(candidates[0]?.name).toBe('admin')
    expect(candidates[0]?.branch).toBe('feat/old-a (+1)')
    expect(candidates[1]?.name).toBe('web')
    expect(candidates[1]?.branch).toBe('fix/merged-c')
  })

  it('persists scope, requiredTools, mcpServers via create_skill and pins declared MCP tools dynamically', async () => {
    const res = await executeClientOrMcpTool('create_skill', {
      name: 'Ticket Sync Helper',
      description: 'Search Jira issues before batch sync.',
      instruction: 'Call Jira ticket lookup before running workdesk batch cleanup.',
      scope: 'workdesk',
      requiredTools: ['execute_workdesk_batch'],
      mcpServers: ['jira'],
      compactHint: 'Check Jira tickets via mcp__jira__* first.',
    })
    expect(res?.ok).toBe(true)

    const savedList = await listSkills()
    const created = savedList.find((s) => s.name === 'Ticket Sync Helper')
    expect(created).toBeDefined()
    expect(created?.triggers?.scope).toBe('workdesk')
    expect(created?.triggers?.requiredTools).toEqual(['execute_workdesk_batch'])
    expect(created?.triggers?.mcpServers).toEqual(['jira'])

    const reparsed = parseSkillMarkdown(created?.content || '')
    expect(reparsed.triggers?.scope).toBe('workdesk')
    expect(reparsed.triggers?.requiredTools).toEqual(['execute_workdesk_batch'])
    expect(reparsed.triggers?.mcpServers).toEqual(['jira'])

    const mcpJira = makeMcpTool('mcp__jira__search_issues', '[MCP: jira] Search Jira issues', ['query'])
    const mcpSlack = makeMcpTool('mcp__slack__post_message', '[MCP: slack] Send Slack message', ['channel'])
    const scopedPool = [...filterToolsForWorkspaceScope(AGENT_GIT_TOOLS, { workspaceScope: 'workdesk' }), mcpJira, mcpSlack]

    const matched = matchSkillsForPrompt('Run Ticket Sync Helper on Jira tickets', savedList, { workspaceScope: 'workdesk' })
    expect(matched.some((s) => s.id === created?.id)).toBe(true)

    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'openai', model: 'qwen-7b', contextWindow: 8192 },
      prompt: 'Run Ticket Sync Helper',
      history: [],
      systemMessagesForEstimation: [],
      availableTools: scopedPool,
      matchedSkills: matched,
      signal: new AbortController().signal,
      runPlannerStep: async () => ({
        id: 'plan_ticket_sync',
        content: JSON.stringify({
          intent: 'mutate',
          tasks: [{ goal: 'Run Ticket Sync Helper', toolNames: ['execute_workdesk_batch', 'mcp__jira__search_issues'] }],
        }),
      }),
    })

    const activeNames = strategy.activeTools.map((t) => t.function.name)
    expect(activeNames).toContain('mcp__jira__search_issues')
    expect(activeNames).toContain('execute_workdesk_batch')
    if (created?.id) {
      await deleteSkill(created.id)
    }
  })

  it('discovers unmounted MCP/long-tail tools via yggit_discover_tools and promotes them for round 2', () => {
    const mcpJira = makeMcpTool('mcp__jira_prod__search_tickets', '[MCP: Shopline Jira] Lookup sprint tickets', ['query'])
    const mcpFigma = makeMcpTool('mcp__figma_1__export_frames', '[MCP: Figma] Export design frames')
    const pool = [...AGENT_GIT_TOOLS, TOOL_DISCOVER_DEFINITION, mcpJira, mcpFigma]

    const discoverOut = executeDiscoverTools({ query: 'jira sprint tickets', source: 'mcp', limit: 5 }, pool, [
      {
        id: 'jira_prod',
        name: 'Shopline Jira',
        url: 'https://jira.example.com/mcp',
        transport: 'streamable-http',
        auth: { type: 'none' },
        enabled: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ])

    expect(discoverOut.ok).toBe(true)
    if (!discoverOut.ok) return
    expect(discoverOut.data.discoveredToolNames).toContain('mcp__jira_prod__search_tickets')
    expect(discoverOut.data.tools[0]?.serverName).toBe('Shopline Jira')

    const expanded = expandActiveToolsOnLookupMiss({
      activeTools: [TOOL_DISCOVER_DEFINITION],
      availableTools: pool,
      allowedToolNames: new Set(pool.map((t) => t.function.name)),
      toolResults: [{ ok: true, result: discoverOut.data }],
    })
    expect(expanded?.map((t) => t.function.name)).toContain('mcp__jira_prod__search_tickets')
  })
})
