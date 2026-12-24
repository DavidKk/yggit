import { cosineDotNormalized, decodePrebuiltVectorsBuffer, rankToolsHybridAsync } from '@/lib/agent/tool-retrieval'
import { type DynamicToolVectorRecord, type EmbeddingManifestFile, TOOL_EMBEDDING_MODEL_SPEC } from '@/lib/agent/tool-retrieval-types'
import { resolveTurnExecutionStrategy } from '@/lib/agent/turn-context-strategy'
import type { AgentToolDefinition } from '@/lib/agent/types'

function makeUnitVec(hotDims: number[]): number[] {
  const vec = new Array<number>(TOOL_EMBEDDING_MODEL_SPEC.dimensions).fill(0)
  for (const dim of hotDims) {
    vec[dim] = 1
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1
  return vec.map((v) => v / norm)
}

function makeTool(name: string, description: string): AgentToolDefinition {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties: {} },
    },
  }
}

describe('Hybrid L0 + L2 tool retrieval and manifest validation', () => {
  it('validates manifest model/pooling/dimension alignment before decoding prebuilt vectors', () => {
    const validManifest: EmbeddingManifestFile = {
      schemaVersion: 1,
      modelId: TOOL_EMBEDDING_MODEL_SPEC.id,
      repository: TOOL_EMBEDDING_MODEL_SPEC.repository,
      dtype: TOOL_EMBEDDING_MODEL_SPEC.dtype,
      pooling: 'cls',
      normalize: true,
      dimensions: 384,
      toolsHash: 'sha256:test',
      generatedAt: '2026-12-04T00:00:00.000Z',
      entries: [{ name: 'yggit_cherry_pick_commit', offset: 0, contentHash: 'sha256:a' }],
    }

    const buf = new ArrayBuffer(384 * 4)
    new Float32Array(buf)[0] = 1

    const decoded = decodePrebuiltVectorsBuffer(buf, validManifest)
    expect(decoded?.get('yggit_cherry_pick_commit')?.[0]).toBe(1)

    const mismatchedModel: EmbeddingManifestFile = { ...validManifest, modelId: 'other-embedding-model' }
    expect(decodePrebuiltVectorsBuffer(buf, mismatchedModel)).toBeNull()
    expect(decodePrebuiltVectorsBuffer(new ArrayBuffer(16), validManifest)).toBeNull()
    expect(cosineDotNormalized(makeUnitVec([0]), makeUnitVec([0]))).toBeCloseTo(1, 5)
  })

  it('falls back to L0 BM25 without invoking worker when Embedding is disabled or fails', async () => {
    const tools = [makeTool('yggit_cherry_pick_commit', 'Cherry-pick selected commits onto current branch'), makeTool('yggit_audit_stashes', 'Inspect stash entries and age')]
    const embedMock = jest.fn()

    const disabledOut = await rankToolsHybridAsync({
      prompt: '把那笔提交摘过来',
      liveTools: tools,
      deps: {
        isEmbeddingActive: () => false,
        embedTexts: embedMock,
      },
    })
    expect(disabledOut.usedEmbedding).toBe(false)
    expect(disabledOut.tools[0]?.function.name).toBe('yggit_cherry_pick_commit')
    expect(embedMock).not.toHaveBeenCalled()

    const failedWorkerOut = await rankToolsHybridAsync({
      prompt: '把那笔提交摘过来',
      liveTools: tools,
      deps: {
        isEmbeddingActive: () => true,
        loadStaticVectors: async () => new Map([['yggit_cherry_pick_commit', new Float32Array(makeUnitVec([5]))]]),
        readDynamicVectors: async () => new Map(),
        writeDynamicVectors: async () => undefined,
        embedTexts: async () => null,
      },
    })
    expect(failedWorkerOut.usedEmbedding).toBe(false)
    expect(failedWorkerOut.tools[0]?.function.name).toBe('yggit_cherry_pick_commit')
  })

  it('combines prebuilt static vectors, incrementally caches dynamic mcp_* tools, and avoids re-embedding cached tools', async () => {
    const tools = [
      makeTool('yggit_audit_branches', 'Audit local and remote branches'),
      makeTool('mcp_linear_list_bugs', 'List bugs from Linear workspace'),
      makeTool('mcp_notion_find_docs', 'Search product specs in Notion'),
    ]

    const persistedStore = new Map<string, DynamicToolVectorRecord>()
    const embedSpy = jest.fn(async (texts: string[]) => {
      // First item is query; subsequent items are uncached dynamic tools
      return texts.map((text) => {
        if (text.includes('track regression issue') || text.includes('mcp_linear_list_bugs')) {
          return makeUnitVec([9])
        }
        return makeUnitVec([20])
      })
    })

    const staticMap = new Map<string, Float32Array>([['yggit_audit_branches', new Float32Array(makeUnitVec([2]))]])

    const deps = {
      isEmbeddingActive: () => true,
      loadStaticVectors: async () => staticMap,
      readDynamicVectors: async () => new Map(persistedStore),
      writeDynamicVectors: async (records: DynamicToolVectorRecord[]) => {
        for (const r of records) {
          persistedStore.set(r.toolName, r)
        }
      },
      embedTexts: embedSpy,
    }

    // First call: embeds [query, static-desc-miss-audit?, dynamic linear, dynamic notion] -> writes dynamic records
    const first = await rankToolsHybridAsync({
      prompt: 'track regression issue',
      liveTools: tools,
      topK: 2,
      deps,
    })
    expect(first.usedEmbedding).toBe(true)
    expect(first.tools[0]?.function.name).toBe('mcp_linear_list_bugs')
    expect(persistedStore.has('mcp_linear_list_bugs')).toBe(true)
    expect(persistedStore.has('mcp_notion_find_docs')).toBe(true)

    embedSpy.mockClear()
    // Second call with matching hashes: only sends [query] (length 1) to worker because dynamic tools hit cache!
    const second = await rankToolsHybridAsync({
      prompt: 'track regression issue',
      liveTools: tools,
      topK: 2,
      deps,
    })
    expect(second.usedEmbedding).toBe(true)
    expect(embedSpy).toHaveBeenCalledTimes(1)
    expect(embedSpy.mock.calls[0]?.[0]).toHaveLength(1)
    expect(second.tools[0]?.function.name).toBe('mcp_linear_list_bugs')
  })

  it('pre-narrows >24 tool pools before compact AI planner while preserving core anchors & read-only guardrails', async () => {
    const tools: AgentToolDefinition[] = [
      makeTool('yggit_get_project_context', 'Get current project context'),
      makeTool('get_merged_branches', 'Read-only list merged branches'),
      makeTool('yggit_cleanup_branches', 'Delete merged branches'),
      ...Array.from({ length: 28 }, (_, i) => makeTool(`mcp_extra_tool_${i}`, `Unrelated external integration tool number ${i}`)),
    ]

    let seenPlannerCatalog = ''
    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'openai', model: 'small-test-model', contextWindow: 8192 },
      prompt: '找出已经合并到 master 的分支',
      history: [],
      systemMessagesForEstimation: [{ id: 's', role: 'system', content: 'sys', createdAt: 0 }],
      availableTools: tools,
      signal: new AbortController().signal,
      runPlannerStep: async (msgs) => {
        seenPlannerCatalog = msgs[0]?.content || ''
        return {
          id: 'p1',
          content: JSON.stringify({
            intent: 'read_only',
            tasks: [{ goal: 'List merged branches', toolNames: ['get_merged_branches', 'yggit_cleanup_branches'] }],
          }),
        }
      },
    })

    expect(strategy.isSplit).toBe(true)
    expect(seenPlannerCatalog).toContain('get_merged_branches')
    expect(seenPlannerCatalog).toContain('yggit_get_project_context')
    const toolSection = seenPlannerCatalog.split('Tool Catalog:')[1] || ''
    const catalogLines = toolSection.split('\n').filter((line) => line.trim().startsWith('- '))
    // Pre-filtered candidate pool must stay bounded (<= 24 + core anchors) rather than passing all 31 tools blindly
    expect(catalogLines.length).toBeLessThanOrEqual(26)
    // Read-only intent guardrail strips destructive cleanup tool even if planner emitted it
    expect(strategy.activeTools.map((t) => t.function.name)).toContain('get_merged_branches')
    expect(strategy.activeTools.map((t) => t.function.name)).not.toContain('yggit_cleanup_branches')
  })

  it('preserves non-mutating matched-skill tools even if compact AI planner omits them while keeping mutating tools blocked', async () => {
    const tools: AgentToolDefinition[] = [
      makeTool('yggit_get_project_context', 'Get current project context'),
      makeTool('yggit_audit_branches', 'Audit branches'),
      makeTool('analyze_project_groups', 'Analyze imported Git projects in the catalog'),
      makeTool('apply_project_grouping', 'Apply project grouping moves'),
      makeTool('propose_follow_up_actions', 'Propose follow-up actions card'),
      ...Array.from({ length: 24 }, (_, i) => makeTool(`mcp_extra_${i}`, `External integration tool ${i}`)),
    ]

    let seenPlannerCatalog = ''
    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', contextWindow: 4096 },
      prompt: '请帮我分析当前分组中堆叠的项目，并提供智能分组整理方案',
      history: [],
      systemMessagesForEstimation: [{ id: 's', role: 'system', content: 'sys', createdAt: 0 }],
      availableTools: tools,
      matchedSkills: [
        {
          id: 'builtin_project_categorizer',
          name: 'Project Organization & Taxonomy',
          description: 'Analyze stacked groups',
          triggers: { keywords: ['分组'], afterTools: ['analyze_project_groups'] },
          compactHint:
            'Run analyze_project_groups first, present a clear grouping table, and ask confirmation (or propose_follow_up_actions) before calling apply_project_grouping.',
          source: { type: 'builtin', uri: 'builtin://skills/project-categorizer' },
          content: '',
          enabled: true,
          trusted: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      signal: new AbortController().signal,
      runPlannerStep: async (msgs) => {
        seenPlannerCatalog = msgs[0]?.content || ''
        return {
          id: 'p_wrong',
          content: JSON.stringify({
            intent: 'read_only',
            tasks: [{ goal: 'Inspect stacked projects', toolNames: ['yggit_audit_branches'] }],
          }),
        }
      },
    })

    expect(seenPlannerCatalog).toContain('analyze_project_groups')
    const activeNames = strategy.activeTools.map((t) => t.function.name)
    expect(activeNames).toContain('analyze_project_groups')
    expect(activeNames).toContain('propose_follow_up_actions')
    expect(activeNames).not.toContain('apply_project_grouping')
  })

  it('gives on-device and marked small models only the fixed simple toolset without complex/MCP tools or planner step', async () => {
    const tools: AgentToolDefinition[] = [
      makeTool('yggit_get_project_context', 'Get current project context'),
      makeTool('yggit_get_history_state', 'Get commit history state'),
      makeTool('yggit_search_commits', 'Search commits'),
      makeTool('yggit_read_git_diff', 'Read commit diff'),
      makeTool('spotlight_commits', 'Complex nested spotlight targets'),
      makeTool('inspect_code_issue', 'UI code jump side-effect'),
      makeTool('run_subtask', 'Multi-stage subtask orchestration'),
      makeTool('yggit_discover_tools', 'Lazy tool discovery'),
      makeTool('propose_follow_up_actions', 'Complex nested action cards'),
      makeTool('apply_project_grouping', 'Mutating grouping tool'),
      makeTool('mcp__jira__search_issues', 'External MCP tool'),
    ]

    let plannerInvoked = false
    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'browser-ai', model: 'gemini-nano', contextWindow: 9216 },
      prompt: '上一个提交是什么',
      history: [],
      systemMessagesForEstimation: [{ id: 's', role: 'system', content: 'sys', createdAt: 0 }],
      availableTools: tools,
      signal: new AbortController().signal,
      runPlannerStep: async () => {
        plannerInvoked = true
        return { id: 'p', content: '{}' }
      },
    })

    expect(plannerInvoked).toBe(false)
    expect(strategy.budgetTier).toBe('compact')
    expect(strategy.executionPlan).toBeNull()
    expect(strategy.activeTools.map((t) => t.function.name)).toEqual(['yggit_get_project_context', 'yggit_get_history_state', 'yggit_search_commits', 'yggit_read_git_diff'])
  })
})
