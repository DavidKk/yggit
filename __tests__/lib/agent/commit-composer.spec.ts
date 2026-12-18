import { buildFallbackCommitMessage, composeCommitMessageWithAi, parseAiCommitResponse } from '@/lib/agent/commit-composer'
import * as openapiClient from '@/lib/agent/openapi-client'
import * as traceLogger from '@/lib/agent/trace-logger'

describe('commit-composer AI summary & description generation', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('parses JSON commit payloads including array descriptions and alternate keys', () => {
    expect(
      parseAiCommitResponse(
        'Here is your commit message:\n```json\n{"summary":"feat(sidebar): add governance badges","description":["Show default branch star icon","Show protected branch shield with tooltip"]}\n```'
      )
    ).toEqual({
      summary: 'feat(sidebar): add governance badges',
      description: '- Show default branch star icon\n- Show protected branch shield with tooltip',
    })

    expect(parseAiCommitResponse('{"title":"fix(mr): keep ready status on 404","body":"- Return errorMessage instead of dropping status"}')).toEqual({
      summary: 'fix(mr): keep ready status on 404',
      description: '- Return errorMessage instead of dropping status',
    })
  })

  it('always returns a non-empty description alongside summary even if AI omits body', async () => {
    jest.spyOn(traceLogger, 'recordAgentTrace').mockImplementation(() => ({}) as ReturnType<typeof traceLogger.recordAgentTrace>)
    jest.spyOn(openapiClient, 'sendAgentCompletion').mockResolvedValue({
      id: 'resp-1',
      content: '{"summary":"refactor(git): unify left status dots"}',
      toolCalls: [],
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
    })

    const result = await composeCommitMessageWithAi({
      repo: '/tmp/repo',
      files: [
        { path: 'components/git/sidebar/SidebarRow.tsx', status: 'M' },
        { path: 'components/git/mr/BranchCiBadge.tsx', status: 'M' },
      ],
      diffSnippets: [{ path: 'components/git/sidebar/SidebarRow.tsx', diff: '+ leftSlot' }],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'test-key',
      },
      skills: [],
    })

    expect(result.usedAi).toBe(true)
    expect(result.summary).toBe('refactor(git): unify left status dots')
    expect(result.description).toContain('components/git/sidebar/SidebarRow.tsx')
    expect(result.description).toContain('components/git/mr/BranchCiBadge.tsx')
  })

  it('prompts for both title and detailed bullet description and returns full AI body', async () => {
    jest.spyOn(traceLogger, 'recordAgentTrace').mockImplementation(() => ({}) as ReturnType<typeof traceLogger.recordAgentTrace>)
    const completionSpy = jest.spyOn(openapiClient, 'sendAgentCompletion').mockResolvedValue({
      id: 'resp-2',
      content: JSON.stringify({
        summary: 'feat(commit): enrich AI commit description generation',
        description: '- Require non-empty bullet descriptions in system prompt\n- Normalize array/body JSON fields and fall back if empty',
      }),
      toolCalls: [],
      usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 },
    })

    const result = await composeCommitMessageWithAi({
      repo: '/tmp/repo',
      files: [{ path: 'lib/agent/commit-composer.ts', status: 'M' }],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'test-key',
      },
      skills: [],
    })

    expect(completionSpy).toHaveBeenCalledTimes(1)
    const sysMsg = completionSpy.mock.calls[0][0].messages[0]?.content || ''
    expect(sysMsg).toContain('non-empty multi-line description')
    expect(result).toEqual({
      summary: 'feat(commit): enrich AI commit description generation',
      description: '- Require non-empty bullet descriptions in system prompt\n- Normalize array/body JSON fields and fall back if empty\n\nGenerated-By: yggi',
      usedAi: true,
    })
  })

  it('requests commit summary & description in active UI locale and localizes fallback templates', async () => {
    jest.spyOn(traceLogger, 'recordAgentTrace').mockImplementation(() => ({}) as ReturnType<typeof traceLogger.recordAgentTrace>)
    const completionSpy = jest.spyOn(openapiClient, 'sendAgentCompletion').mockResolvedValue({
      id: 'resp-zh',
      content: JSON.stringify({
        summary: 'refactor(local-render): 统一首屏加载组件状态',
        description: '- 移除内联启动脚本并统一 Loading 组件\n- 增强异常观测日志',
      }),
      toolCalls: [],
      usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 },
    })

    const result = await composeCommitMessageWithAi({
      repo: '/tmp/repo',
      files: [{ path: 'src/render.ts', status: 'M' }],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'test-key',
      },
      locale: 'zh',
      skills: [],
    })

    const sysMsg = completionSpy.mock.calls[0][0].messages[0]?.content || ''
    const userMsg = completionSpy.mock.calls[0][0].messages[1]?.content || ''
    expect(sysMsg).toContain('Simplified Chinese (简体中文)')
    expect(userMsg).toContain('Output language: Simplified Chinese (简体中文)')
    expect(result.summary).toBe('refactor(local-render): 统一首屏加载组件状态')

    const zhFallback = buildFallbackCommitMessage([{ path: 'src/a.ts', status: 'M' }], 'zh')
    expect(zhFallback.summary).toBe('feat(workspace): 更新 a.ts')
    expect(zhFallback.description).toContain('包含以下文件变更：')
  })
})
