import { buildGitBranchAuditTools } from '@/components/git/sidebar/branch-audit-webmcp-tools'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { evaluateAndFilterBranches, parseBranchFilterCriteria, summarizeAvailableBranchPrefixes } from '@/lib/agent/branch-audit-helper'
import { buildDirectBranchQueryReply, extractBranchQueryReportFromToolResult } from '@/lib/agent/branch-reply-helper'
import { normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'
import { executeAgentTool } from '@/lib/agent/tools'
import { buildApprovalPreviewResolvers, executeDeferredApprovalCalls, executeTurnBatchWithApproval } from '@/lib/agent/turn-tool-executor'
import { getGitDriver } from '@/lib/git/driver'
import { parseGitBranches, parseGitRemotes } from '@/lib/git/parse'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/lib/agent/tools', () => ({
  executeAgentTool: jest.fn(),
}))

jest.mock('@/lib/git/ui-prefs', () => ({
  readGitUiPref: jest.fn(() => []),
  repoPrefKey: jest.fn((repo: string, key: string) => `${repo}:${key}`),
}))

jest.mock('@/lib/git/driver', () => ({
  getGitDriver: jest.fn(),
}))

const mockExecuteAgentTool = jest.mocked(executeAgentTool)

function createMockView(): GitLogView {
  const branches = parseGitBranches(
    [
      ['main', 'origin/main', '*', 'aaa1111', '', 'alice', '2026-12-01T10:00:00+08:00'].join('\x00'),
      ['hotfix/local-zj', 'origin/hotfix/local-zj', '', 'bbb2222', '', 'zhongjiahao', '2026-11-28T10:00:00+08:00'].join('\x00'),
    ].join('\n')
  )
  const remotes = parseGitRemotes(
    [
      ['origin/hotfix/a-merged-test-only', 'ccc3333', 'zhongjiahao', '2026-11-25T10:00:00+08:00'].join('\x00'),
      ['origin/hotfix/b-already-master', 'ddd4444', 'zhongjiahao', '2026-11-20T10:00:00+08:00'].join('\x00'),
      ['origin/hotfix/c-unmerged-both', 'eee5555', 'zhongjiahao', '2026-11-29T10:00:00+08:00'].join('\x00'),
      ['origin/hotfix/d-other-author', 'fff6666', 'bob', '2026-11-26T10:00:00+08:00'].join('\x00'),
      ['origin/feature/e-zj-feature', 'ggg7777', 'zhongjiahao', '2026-11-27T10:00:00+08:00'].join('\x00'),
    ].join('\n')
  )

  return {
    repo: '/tmp/admin',
    displayPath: 'admin',
    head: 'aaa1111',
    branch: 'main',
    branches,
    remotes,
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [
      {
        hash: 'aaa1111',
        short: 'aaa1111',
        parents: [],
        author: 'alice',
        date: '2026-12-01T10:00:00+08:00',
        refs: ['HEAD -> main'],
        subject: 'init',
      },
    ],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('branch parsing & audit filtering', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('parses author and date metadata while preserving compatibility with legacy ref output', () => {
    const newBranches = parseGitBranches(['hotfix/new', 'origin/hotfix/new', '*', '1234567', 'ahead 1', 'zhongjiahao', '2026-12-04T09:30:00+08:00'].join('\x00'))
    expect(newBranches).toEqual([
      {
        name: 'hotfix/new',
        upstream: 'origin/hotfix/new',
        current: true,
        tip: '1234567',
        ahead: 1,
        behind: undefined,
        gone: undefined,
        author: 'zhongjiahao',
        date: '2026-12-04T09:30:00+08:00',
      },
    ])

    const legacyBranches = parseGitBranches(['main', 'origin/main', '', 'abcdef0', ''].join('\x00'))
    expect(legacyBranches).toEqual([
      {
        name: 'main',
        upstream: 'origin/main',
        current: false,
        tip: 'abcdef0',
        ahead: undefined,
        behind: undefined,
        gone: undefined,
      },
    ])
    expect(legacyBranches[0]?.author).toBeUndefined()

    const newRemotes = parseGitRemotes(['origin/hotfix/x', '9998887', 'zhongjiahao', '2026-12-03T12:00:00+08:00'].join('\x00'))
    expect(newRemotes).toEqual([
      {
        name: 'origin/hotfix/x',
        remote: 'origin',
        branch: 'hotfix/x',
        tip: '9998887',
        author: 'zhongjiahao',
        date: '2026-12-03T12:00:00+08:00',
      },
    ])

    const legacyRemotes = parseGitRemotes(['origin/legacy', '1112223'].join('\x00'))
    expect(legacyRemotes).toEqual([
      {
        name: 'origin/legacy',
        remote: 'origin',
        branch: 'legacy',
        tip: '1112223',
      },
    ])
    expect(legacyRemotes[0]?.author).toBeUndefined()
  })

  it('matches author via both the explicit author filter and the general keyword query', () => {
    const view = createMockView()
    const mergedIntoTest = new Set(['origin/hotfix/a-merged-test-only', 'origin/hotfix/b-already-master', 'origin/hotfix/d-other-author'])
    const mergedIntoMaster = new Set(['origin/hotfix/b-already-master'])

    const byAuthorCriteria = parseBranchFilterCriteria({
      kind: 'remote',
      prefix: 'hotfix',
      author: 'zhongjiahao',
      onlyMerged: true,
      mergedInto: 'test',
      notMergedInto: 'master',
    })
    const byAuthor = evaluateAndFilterBranches({
      view,
      criteria: byAuthorCriteria,
      mergedSet: mergedIntoTest,
      excludedMergedSet: mergedIntoMaster,
    })
    expect(byAuthor.map((b) => b.name)).toEqual(['origin/hotfix/a-merged-test-only'])
    expect(byAuthor[0]?.author).toBe('zhongjiahao')

    const byQueryCriteria = parseBranchFilterCriteria({
      kind: 'remote',
      prefix: 'hotfix',
      query: 'zhongjiahao',
      onlyMerged: true,
      mergedInto: 'test',
      notMergedInto: 'master',
    })
    expect(byQueryCriteria.notMergedInto).toBe('master')

    const byQuery = evaluateAndFilterBranches({
      view,
      criteria: byQueryCriteria,
      mergedSet: mergedIntoTest,
      excludedMergedSet: mergedIntoMaster,
    })
    expect(byQuery.map((b) => b.name)).toEqual(['origin/hotfix/a-merged-test-only'])
  })

  it('passes both merge targets to Git and applies author and prefix filters to the matching refs', async () => {
    const view = createMockView()
    mockExecuteAgentTool.mockResolvedValueOnce({
      ok: true,
      result: {
        branches: [],
        remotes: [view.remotes[0], view.remotes[3], view.remotes[4]],
        mergedIntoRef: 'refs/heads/test',
        notMergedIntoRef: 'refs/heads/master',
      },
    })

    const tools = buildGitBranchAuditTools('local', () => ({
      view,
      confirmCleanupBranches: jest.fn(async () => false),
      refreshAfterBranchAction: jest.fn(async () => {}),
    }))
    const auditTool = tools.find((t) => t.name === 'yggit_audit_branches')
    expect(auditTool).toBeDefined()

    const result = (await auditTool!.execute({
      kind: 'remote',
      prefix: 'hotfix',
      query: 'zhongjiahao',
      mergedInto: 'test',
      notMergedInto: 'master',
    })) as { ok: boolean; matching: number; items: Array<{ name: string; author: string }> }

    expect(result.ok).toBe(true)
    expect(result).toMatchObject({
      kind: 'remote',
      filters: { prefix: 'hotfix', query: 'zhongjiahao', mergedInto: 'test', notMergedInto: 'master' },
    })
    expect(result.matching).toBe(1)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].name).toBe('origin/hotfix/a-merged-test-only')
    expect(result.items[0].author).toBe('zhongjiahao')

    expect(mockExecuteAgentTool).toHaveBeenCalledWith('yggit_read_branch_audit_refs', { kind: 'remote', mergedInto: 'test', notMergedInto: 'master' }, '/tmp/admin')
  })

  it('fails closed when the exclusion target cannot be verified', async () => {
    const view = createMockView()
    const confirmCleanupBranches = jest.fn(async () => true)
    const tools = buildGitBranchAuditTools('local', () => ({ view, confirmCleanupBranches, refreshAfterBranchAction: jest.fn() }))
    mockExecuteAgentTool.mockResolvedValue({ ok: false, result: 'Branch audit target not found: master' })

    for (const tool of tools) {
      await expect(tool.execute({ kind: 'local', onlyMerged: true, mergedInto: 'test', notMergedInto: 'master' })).resolves.toMatchObject({
        ok: false,
        error: { code: 'merge_lookup_failed' },
      })
    }
    expect(confirmCleanupBranches).not.toHaveBeenCalled()
  })

  it('previews cleanup without the audit tool and executes only selected refs from the approval card', async () => {
    const view = createMockView()
    const sharedName = view.remotes[0].name
    view.branches.push({ ...view.branches[1], name: sharedName })
    const deleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    jest.mocked(getGitDriver).mockReturnValue({ deleteBranch } as unknown as ReturnType<typeof getGitDriver>)
    mockExecuteAgentTool.mockResolvedValue({ ok: true, result: { branches: view.branches, remotes: view.remotes } })
    const cleanup = buildGitBranchAuditTools('local', () => ({
      view,
      confirmCleanupBranches: async () => true,
      refreshAfterBranchAction: async () => {},
    })).find((tool) => tool.name === 'yggit_cleanup_branches')!
    const executeTool = jest.fn(async (_name: string, args: Record<string, unknown>) => {
      const result = (await cleanup.execute(args)) as { ok: boolean }
      return { ok: result.ok, result }
    })
    const permissionConfig = normalizeRuntimePermissionConfig('skip_all')
    const { resolveBranchPreview } = buildApprovalPreviewResolvers({
      allowedToolNames: new Set([cleanup.name]),
      traceId: 'cleanup',
      permissionConfig,
      executeTool,
    })
    const onDeferApproval = jest.fn()
    const executeCall = jest.fn((call: { toolName: string; parsedArgs: Record<string, unknown> }) => executeTool(call.toolName, call.parsedArgs))
    const args = { kind: 'all', names: ['main', sharedName] }
    await executeTurnBatchWithApproval({
      calls: [{ toolName: cleanup.name, parsedArgs: args }],
      permissionConfig,
      navigated: false,
      resolveBranchPreview,
      onDeferApproval,
      executeCall,
    })
    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(deleteBranch).not.toHaveBeenCalled()
    expect(onDeferApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        approval: expect.objectContaining({
          branchCandidates: [expect.objectContaining({ id: `refs/heads/${sharedName}` }), expect.objectContaining({ id: `refs/remotes/${sharedName}` })],
        }),
      })
    )
    const { calls } = onDeferApproval.mock.calls[0][0]
    const execOptions = { permissionMode: 'skip_all' as const, permissionConfig, approved: true }
    await executeDeferredApprovalCalls({ calls, selectedIds: [], execOptions, executeCall })
    expect(executeCall).not.toHaveBeenCalled()
    await executeDeferredApprovalCalls({ calls, selectedIds: [`refs/heads/${sharedName}`, 'refs/heads/main'], execOptions, executeCall })
    expect(deleteBranch).toHaveBeenCalledTimes(1)
    expect(deleteBranch).toHaveBeenCalledWith('/tmp/admin', sharedName, false, undefined)

    mockExecuteAgentTool.mockResolvedValue({
      ok: true,
      result: { branches: view.branches, remotes: view.remotes.map((branch) => ({ ...branch, tip: 'changed' })) },
    })
    const [stale] = await executeDeferredApprovalCalls({ calls, selectedIds: [`refs/remotes/${sharedName}`], execOptions, executeCall })
    expect(stale).toMatchObject({ ok: false, result: { error: { code: 'branch_preview_stale' } } })
    expect(deleteBranch).toHaveBeenCalledTimes(1)
  })

  it('extracts recentMerges and scopes limited get_merged_branches replies instead of dumping unfiltered branches', () => {
    const report = extractBranchQueryReportFromToolResult('get_merged_branches', {
      ok: true,
      targetBranch: 'test',
      resolvedTargetBranch: 'test',
      sortBy: 'recent',
      limitUsed: 1,
      totalMergedCount: 19,
      localMergedCount: 19,
      remoteMergedCount: 0,
      localMergedBranches: ['feature/JZY-3104/subscription-grpc', 'hotfix/b-newer'],
      mergedBranches: [{ name: 'hotfix/b-newer', isRemote: false }],
      recentMerges: [
        {
          shortHash: '1891df60',
          subject: "Merge branch 'hotfix/v26.12.04/ECBUG-64707' into 'test'",
          mergedBranch: 'hotfix/v26.12.04/ECBUG-64707',
          targetRef: 'origin/test',
          author: 'sl_git_admin',
          date: '2026-12-04 16:04:33 +0800',
        },
      ],
      summary: '最近合并节点：[1891df60] hotfix/v26.12.04/ECBUG-64707 -> origin/test。',
    })

    expect(report).not.toBeNull()
    expect(report?.localBranchNames).toEqual(['hotfix/b-newer'])
    expect(report?.recentMerges).toHaveLength(1)

    const formatted = buildDirectBranchQueryReply(report!)
    expect(formatted).toContain('最近合并节点')
    expect(formatted).toContain('1891df60')
    expect(formatted).toContain('hotfix/v26.12.04/ECBUG-64707')
    expect(formatted).toContain('hotfix/b-newer')
    expect(formatted).not.toContain('feature/JZY-3104/subscription-grpc')

    const reportWithoutSummary = { ...report!, summary: undefined }
    const formattedEn = buildDirectBranchQueryReply(reportWithoutSummary, translateForLocale('en'))
    expect(formattedEn).toContain('Recent merges:')
    expect(formattedEn).toContain('Local branches')
    expect(formattedEn).not.toContain('最近合并节点：')

    const formattedZh = buildDirectBranchQueryReply(reportWithoutSummary, translateForLocale('zh'))
    expect(formattedZh).toContain('最近合并节点：')
    expect(formattedZh).toContain('本地分支（19 个）：')
  })

  it('treats the query field as a literal keyword and preserves explicit age limits', () => {
    const criteria = parseBranchFilterCriteria({
      minAgeDays: 0,
      maxAgeDays: 0,
      query: 'kind:remote, author:zhongjiahao, mergedInto:test, notMergedInto:master',
    })

    expect(criteria).toMatchObject({
      kind: 'all',
      maxAgeDays: 0,
      author: null,
      onlyMerged: false,
      notMergedInto: null,
      query: 'kind:remote, author:zhongjiahao, mergedInto:test, notMergedInto:master',
    })
  })

  it('matches multi-prefix and wildcard patterns with OR logic and emits suggestedPrefixes on zero matches', async () => {
    const view = createMockView()
    const multiCriteria = parseBranchFilterCriteria({
      kind: 'all',
      patterns: ['feature/*', '*local*'],
    })
    const multiMatches = evaluateAndFilterBranches({ view, criteria: multiCriteria })
    expect(multiMatches.map((m) => m.name).sort()).toEqual(['hotfix/local-zj', 'origin/feature/e-zj-feature'])

    const commaPrefixCriteria = parseBranchFilterCriteria({
      kind: 'all',
      prefix: 'feat/*, feature/*',
    })
    const commaMatches = evaluateAndFilterBranches({ view, criteria: commaPrefixCriteria })
    expect(commaMatches.map((m) => m.name)).toEqual(['origin/feature/e-zj-feature'])

    const prefixes = summarizeAvailableBranchPrefixes([
      ...view.branches.map((b) => ({ name: b.name, kind: 'local' as const })),
      ...view.remotes.map((r) => ({ name: r.name, kind: 'remote' as const, remote: r.remote })),
    ])
    expect(prefixes).toEqual([
      { prefix: 'hotfix/', count: 5 },
      { prefix: 'feature/', count: 1 },
    ])

    const [auditTool] = buildGitBranchAuditTools('local', () => ({
      view,
      confirmCleanupBranches: jest.fn(async () => false),
      refreshAfterBranchAction: jest.fn(async () => {}),
    }))
    const emptyRes = (await auditTool.execute({ kind: 'all', patterns: ['nonexistent/*'] })) as {
      ok: boolean
      matching: number
      suggestedPrefixes?: Array<{ prefix: string; count: number }>
      hint?: string
    }
    expect(emptyRes.ok).toBe(true)
    expect(emptyRes.matching).toBe(0)
    expect(emptyRes.suggestedPrefixes).toEqual([
      { prefix: 'hotfix/', count: 5 },
      { prefix: 'feature/', count: 1 },
    ])
    expect(emptyRes.hint).toBeTruthy()

    const edgeAuditRefs = jest.fn(async () => ({
      branches: view.branches.filter((b) => b.name === 'hotfix/local-zj'),
      remotes: [],
      mergedIntoRef: 'refs/heads/test',
      notMergedIntoRef: 'refs/heads/master',
    }))
    jest.mocked(getGitDriver).mockReturnValueOnce({ readBranchAuditRefs: edgeAuditRefs } as never)
    const [edgeMountedAudit] = buildGitBranchAuditTools('edge-mounted', () => ({
      view: { ...view, repo: 'edge_test_id' },
      confirmCleanupBranches: jest.fn(async () => false),
      refreshAfterBranchAction: jest.fn(async () => {}),
    }))
    const edgeMergedRes = (await edgeMountedAudit.execute({
      kind: 'all',
      prefix: 'hotfix',
      mergedInto: 'test',
      notMergedInto: 'master',
    })) as { ok: boolean; matchingLocal: number; mergedIntoRef?: string; notMergedIntoRef?: string }
    expect(edgeAuditRefs).toHaveBeenCalledTimes(1)
    expect(edgeMergedRes).toMatchObject({
      ok: true,
      matchingLocal: 1,
      mergedIntoRef: 'refs/heads/test',
      notMergedIntoRef: 'refs/heads/master',
    })
  })

  it('forwards containsBranch to local and edge branch audit readers and validates containsBranchRef', async () => {
    const view = createMockView()
    mockExecuteAgentTool.mockResolvedValueOnce({
      ok: true,
      result: {
        branches: [],
        remotes: [view.remotes[4]],
        containsBranchRef: 'refs/heads/feature/x',
      },
    })

    const [localAuditTool] = buildGitBranchAuditTools('local', () => ({
      view,
      confirmCleanupBranches: jest.fn(async () => false),
      refreshAfterBranchAction: jest.fn(async () => {}),
    }))

    const localResult = (await localAuditTool.execute({
      kind: 'remote',
      patterns: ['*release*', '*feature*'],
      containsBranch: 'feature/x',
    })) as { ok: boolean; matching: number; containsBranchRef?: string; items: Array<{ name: string }> }

    expect(mockExecuteAgentTool).toHaveBeenLastCalledWith(
      'yggit_read_branch_audit_refs',
      {
        kind: 'remote',
        mergedInto: undefined,
        notMergedInto: null,
        containsBranch: 'feature/x',
      },
      view.repo
    )
    expect(localResult).toMatchObject({
      ok: true,
      matching: 1,
      containsBranchRef: 'refs/heads/feature/x',
    })
    expect(localResult.items.map((item) => item.name)).toEqual(['origin/feature/e-zj-feature'])

    // Verify edge-mounted driver also receives containsBranch and returns containsBranchRef.
    const edgeAuditRefs = jest.fn(async () => ({
      branches: view.branches.filter((b) => b.name === 'hotfix/local-zj'),
      remotes: [],
      containsBranchRef: 'refs/heads/feature/x',
    }))
    jest.mocked(getGitDriver).mockReturnValueOnce({ readBranchAuditRefs: edgeAuditRefs } as never)
    const [edgeAuditTool] = buildGitBranchAuditTools('edge-mounted', () => ({
      view: { ...view, repo: 'edge_test_id' },
      confirmCleanupBranches: jest.fn(async () => false),
      refreshAfterBranchAction: jest.fn(async () => {}),
    }))

    const edgeResult = (await edgeAuditTool.execute({
      kind: 'all',
      containsBranch: 'feature/x',
    })) as { ok: boolean; matching: number; containsBranchRef?: string }

    expect(edgeAuditRefs).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: 'edge_test_id',
        criteria: expect.objectContaining({ containsBranch: 'feature/x', kind: 'all' }),
      })
    )
    expect(edgeResult).toMatchObject({
      ok: true,
      matching: 1,
      containsBranchRef: 'refs/heads/feature/x',
    })
  })
})
