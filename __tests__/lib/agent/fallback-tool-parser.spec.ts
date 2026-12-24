import { parseFallbackToolCalls, stripToolCodeBlocks } from '@/lib/agent/fallback-tool-parser'
import { normalizeToolArgsForExecution } from '@/lib/agent/tool-pruning'

describe('parseFallbackToolCalls', () => {
  const allowed = new Set(['get_branches', 'find_commits', 'get_unmerged_branches'])

  it('extracts bare tool name from tool_code block and strips the block', () => {
    const input = '好的，我来统计当前分支数量。\n\n```tool_code\nget_branches\n```'
    const { toolCalls, cleanedContent } = parseFallbackToolCalls(input, allowed)

    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('get_branches')
    expect(toolCalls[0].function.arguments).toBe('{}')
    expect(cleanedContent).toBe('好的，我来统计当前分支数量。')
  })

  it('extracts call with keyword arguments', () => {
    const input = '```tool_code\nfind_commits(query="fix", limit=10)\n```'
    const { toolCalls, cleanedContent } = parseFallbackToolCalls(input, allowed)

    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('find_commits')
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({ query: 'fix', limit: 10 })
    expect(cleanedContent).toBe('')
  })

  it('extracts JSON tool call blocks', () => {
    const input = '```json\n{"name": "get_unmerged_branches", "arguments": {"base": "main"}}\n```'
    const { toolCalls } = parseFallbackToolCalls(input, allowed)

    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('get_unmerged_branches')
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({ base: 'main' })
  })

  it('ignores normal code blocks that do not match allowed tool names', () => {
    const input = 'Here is an example:\n```ts\nconst x = 1\n```'
    const { toolCalls, cleanedContent } = parseFallbackToolCalls(input, allowed)

    expect(toolCalls).toHaveLength(0)
    expect(cleanedContent).toBe(input)
  })

  it('maps positional arguments cleanly when schema parameter order is provided', () => {
    const syncAllowed = new Set(['sync_branch', 'yggit_focus_branch'])
    const schemaParams = new Map<string, readonly string[]>([
      ['sync_branch', ['branch', 'remote']],
      ['yggit_focus_branch', ['kind', 'name']],
    ])
    const res1 = parseFallbackToolCalls('```tool_code\nsync_branch("master")\n```', syncAllowed, schemaParams)
    expect(res1.toolCalls).toHaveLength(1)
    expect(JSON.parse(res1.toolCalls[0].function.arguments)).toEqual({ branch: 'master' })

    const res2 = parseFallbackToolCalls('```tool_code\nyggit_focus_branch("local", "master")\n```', syncAllowed, schemaParams)
    expect(JSON.parse(res2.toolCalls[0].function.arguments)).toEqual({ kind: 'local', name: 'master' })
  })

  it('strips closed and unclosed streaming tool_code blocks and unfenced Tool JSON lines from user-facing text', () => {
    expect(stripToolCodeBlocks('总共有281个分支。\n\n```tool_code\nget_branches()\n```')).toBe('总共有281个分支。')
    expect(stripToolCodeBlocks('正在统计...\n```tool_code\nget_branches')).toBe('正在统计...')
    expect(stripToolCodeBlocks('现在我知道本地有哪些分支了。\nTool: {"name": "get_branches", "arguments": {"kind": "local"}}')).toBe('现在我知道本地有哪些分支了。')
    expect(stripToolCodeBlocks('Assistant: 以下是本地合并分支：')).toBe('以下是本地合并分支：')
  })

  it('extracts unfenced Tool JSON lines emitted by compact browser models without leaking raw Tool text', () => {
    const input = 'Tool: {"name": "get_branches", "arguments": {"kind": "local"}}'
    const { toolCalls, cleanedContent } = parseFallbackToolCalls(input, allowed)

    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('get_branches')
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({ kind: 'local' })
    expect(cleanedContent).toBe('')
  })

  it('repairs missing outer closing brace and unclosed tool_code fences emitted by compact models', () => {
    const auditAllowed = new Set(['yggit_audit_branches'])
    const truncatedJson =
      '```tool_code\n{"name": "yggit_audit_branches", "arguments": {"kind": "remote", "author": "zhongjiahao", "prefix": "hotfix", "onlyMerged": true, "mergedInto": "test", "notMergedInto": "master"}\n```'
    const res1 = parseFallbackToolCalls(truncatedJson, auditAllowed)
    expect(res1.toolCalls).toHaveLength(1)
    expect(res1.toolCalls[0].function.name).toBe('yggit_audit_branches')
    expect(JSON.parse(res1.toolCalls[0].function.arguments)).toEqual({
      kind: 'remote',
      author: 'zhongjiahao',
      prefix: 'hotfix',
      onlyMerged: true,
      mergedInto: 'test',
      notMergedInto: 'master',
    })
    expect(res1.cleanedContent).toBe('')

    const unclosedFence = '正在审计...\n```tool_code\n{"name": "yggit_audit_branches", "arguments": {"prefix": "hotfix",}\n'
    const res2 = parseFallbackToolCalls(unclosedFence, auditAllowed)
    expect(res2.toolCalls).toHaveLength(1)
    expect(JSON.parse(res2.toolCalls[0].function.arguments)).toEqual({ prefix: 'hotfix' })
    expect(res2.cleanedContent).toBe('正在审计...')

    const mangledClosingTicks = '```tool_code\n\n{"name": "yggit_audit_branches", "arguments": {"kind": "all", "mergedInto": "master"}}\n\n`\n\n`\n'
    const res3 = parseFallbackToolCalls(mangledClosingTicks, auditAllowed)
    expect(res3.toolCalls).toHaveLength(1)
    expect(res3.toolCalls[0].function.name).toBe('yggit_audit_branches')
    expect(JSON.parse(res3.toolCalls[0].function.arguments)).toEqual({ kind: 'all', mergedInto: 'master' })
    expect(res3.cleanedContent).toBe('')
  })

  it('extracts DeepSeek DSML invoke blocks and strips DSML fragments from text and streaming buffers', () => {
    const workdeskAllowed = new Set(['yggit_list_workdesk_items'])
    const rawDsml =
      '正在列出待办：\n<｜DSML｜ calls> <｜DSML｜ invoke name="yggit_list_workdesk_items"> <｜DSML｜ parameter name="cardId" string="true">sync-default-branches</｜DSML｜ parameter> <｜DSML｜ parameter name="includeAnalysis" string="false">true</｜DSML｜ parameter> <｜DSML｜ parameter name="limit" string="false">10</｜DSML｜ parameter> </｜DSML｜ invoke> </｜DSML｜ calls>'
    const { toolCalls, cleanedContent } = parseFallbackToolCalls(rawDsml, workdeskAllowed)

    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('yggit_list_workdesk_items')
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({
      cardId: 'sync-default-branches',
      includeAnalysis: true,
      limit: 10,
    })
    expect(cleanedContent).toBe('正在列出待办：')

    expect(stripToolCodeBlocks('已分析完成。\n<｜DSML｜ calls> <｜DSML｜ invoke name="unknown_tool">')).toBe('已分析完成。')
  })

  it('extracts namespaced XML tool_calls/tool_call/arg_key/arg_value blocks and strips incomplete streaming fragments', () => {
    const branchAllowed = new Set(['check_branch_containment', 'yggit_inspect_branch_changes_overview'])
    const rawXml =
      '<tool_calls:6124c78e><tool_call:6124c78e>check_branch_containment<arg_key:6124c78e>sourceBranch</arg_key:6124c78e><arg_value:6124c78e>temp/JZY-3438/app-extension-validation</arg_value:6124c78e><arg_key:6124c78e>targetBranch</arg_key:6124c78e><arg_value:6124c78e>master</arg_value:6124c78e></tool_call:6124c78e><tool_call:6124c78e>yggit_inspect_branch_changes_overview<arg_key:6124c78e>sourceBranch</arg_key:6124c78e><arg_value:6124c78e>temp/JZY-3438/app-extension-validation</arg_value:6124c78e><arg_key:6124c78e>targetBranch</arg_key:6124c78e><arg_value:6124c78e>master</arg_value:6124c78e></tool_call:6124c78e></tool_calls:6124c78e>已完成分支检查。'

    const { toolCalls, cleanedContent } = parseFallbackToolCalls(rawXml, branchAllowed)
    expect(toolCalls).toHaveLength(2)
    expect(toolCalls[0].function.name).toBe('check_branch_containment')
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({
      sourceBranch: 'temp/JZY-3438/app-extension-validation',
      targetBranch: 'master',
    })
    expect(toolCalls[1].function.name).toBe('yggit_inspect_branch_changes_overview')
    expect(cleanedContent).toBe('已完成分支检查。')

    expect(
      stripToolCodeBlocks('正在检查：\n<tool_calls:6124c78e><tool_call:6124c78e>check_branch_containment<arg_key:6124c78e>sourceBranch</arg_key:6124c78e><arg_value:6124c7')
    ).toBe('正在检查：')
    expect(stripToolCodeBlocks('分析中\n<tool_calls:6124')).toBe('分析中')
    expect(stripToolCodeBlocks('保留正常 HTML 示例 `<div>hello</div>`')).toBe('保留正常 HTML 示例 `<div>hello</div>`')
  })

  it('bridges Local-only tool names emitted by Gemini Nano in Edge mode to Edge WebMCP equivalents and canonicalizes natural-language arg keys', () => {
    const edgeAllowed = new Set(['yggit_search_commits', 'yggit_list_loaded_commits', 'yggit_read_git_diff'])
    const rawNano = '```tool_code\n{"name": "find_commits", "arguments": {"commit SHA": "e92ec09"}}\n`\n`'

    const { toolCalls, cleanedContent } = parseFallbackToolCalls(rawNano, edgeAllowed)
    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0].function.name).toBe('yggit_search_commits')
    expect(cleanedContent).toBe('')

    const searchToolDef = {
      type: 'function' as const,
      function: {
        name: 'yggit_search_commits',
        description: 'Search commits',
        parameters: {
          type: 'object' as const,
          properties: {
            query: { type: 'string' },
            limit: { type: 'integer' },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
    }
    const normalized = normalizeToolArgsForExecution(JSON.parse(toolCalls[0].function.arguments) as Record<string, unknown>, searchToolDef)
    expect(normalized).toEqual({ query: 'e92ec09' })
  })
})
