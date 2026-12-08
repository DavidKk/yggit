import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { describeBranchFilterCriteria, parseBranchFilterCriteria } from '@/lib/agent/branch-audit-helper'
import { type BranchToolRecord, finalizeBranchCleanupSuggestionCard, hydrateBranchCleanupSuggestionCard, resolveFallbackBranchCleanupCard } from '@/lib/agent/branch-cleanup-card'
import { buildDirectBranchContainmentReply, shouldForceCompactSynthesis } from '@/lib/agent/branch-reply-helper'
import { parseFallbackToolCalls } from '@/lib/agent/fallback-tool-parser'
import { normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'
import { normalizeToolArgsForExecution } from '@/lib/agent/tool-pruning'
import type { AgentPersistedSuggestionCard, AgentToolDefinition } from '@/lib/agent/types'

describe('branch cleanup card emission & candidate hydration', () => {
  const tZh = translateForLocale('zh')

  it('does not force tool-free compact synthesis on cleanup_or_delete turns', () => {
    expect(
      shouldForceCompactSynthesis({
        isSplit: true,
        isCompactTier: true,
        plannedTaskCount: 1,
        intent: 'cleanup_or_delete',
        currentSig: 'yggit_audit_branches',
        seenSignatures: new Set(),
        roundCalls: [{ toolName: 'yggit_audit_branches', ok: true }],
      })
    ).toBe(false)

    expect(
      shouldForceCompactSynthesis({
        isSplit: true,
        isCompactTier: true,
        plannedTaskCount: 1,
        intent: 'read_only',
        currentSig: 'get_merged_branches',
        seenSignatures: new Set(),
        roundCalls: [{ toolName: 'get_merged_branches', ok: true }],
      })
    ).toBe(true)
  })

  it('hydrates branchCandidates onto propose_follow_up_actions cleanup cards via live preview or tool records', async () => {
    const baseCard: AgentPersistedSuggestionCard = {
      id: 'sug_1',
      title: '建议清理本地分支',
      actions: [
        {
          id: 'act_clean',
          label: '清理本地分支',
          tone: 'danger',
          kind: 'invoke_tool',
          toolName: 'yggit_cleanup_branches',
          toolArgs: { kind: 'local', onlyMerged: true },
        },
      ],
      status: 'active',
      createdAt: 1,
    }

    const fromPreview = await hydrateBranchCleanupSuggestionCard({
      card: baseCard,
      branchToolRecords: [],
      resolveBranchPreview: async () => [
        { id: 'refs/heads/feat/done-1', name: 'feat/done-1', kind: 'local', date: '2026-12-01', mergedIntoTarget: true },
        { id: 'refs/heads/feat/done-2', name: 'feat/done-2', kind: 'local', date: '2026-12-02', mergedIntoTarget: true },
      ],
    })
    expect(fromPreview.branchCandidates?.map((c) => c.name)).toEqual(['feat/done-1', 'feat/done-2'])

    const records: BranchToolRecord[] = [
      {
        toolName: 'get_merged_branches',
        args: { targetBranch: 'master' },
        ok: true,
        result: {
          ok: true,
          resolvedTargetBranch: 'master',
          mergedIntoRemoteTarget: true,
          cleanupEligibleLocalBranches: ['hotfix/a', 'hotfix/b'],
          mergedBranches: [
            { name: 'hotfix/a', isRemote: false, latestCommit: { hash: 'aaa', date: '2026-12-01' } },
            { name: 'hotfix/b', isRemote: false, latestCommit: { hash: 'bbb', date: '2026-12-02' } },
          ],
        },
      },
    ]

    const fromRecords = await hydrateBranchCleanupSuggestionCard({
      card: baseCard,
      branchToolRecords: records,
    })
    expect(fromRecords.branchCandidates).toEqual([
      expect.objectContaining({ id: 'refs/heads/hotfix/a', name: 'hotfix/a', kind: 'local', mergedIntoTarget: true }),
      expect.objectContaining({ id: 'refs/heads/hotfix/b', name: 'hotfix/b', kind: 'local', mergedIntoTarget: true }),
    ])
  })

  it('builds a selectable delete-branch suggestion card when branch queries find cleanable branches and no card was emitted', async () => {
    const records: BranchToolRecord[] = [
      {
        toolName: 'get_merged_branches',
        args: { targetBranch: 'master' },
        ok: true,
        result: {
          ok: true,
          resolvedTargetBranch: 'master',
          remoteTargetRef: 'origin/master',
          mergedIntoRemoteTarget: true,
          cleanupEligibleLocalBranches: ['feat/x', 'feat/y'],
          mergedBranches: [
            { name: 'feat/x', isRemote: false, latestCommit: { hash: '111', date: '2026-12-01' } },
            { name: 'feat/y', isRemote: false, latestCommit: { hash: '222', date: '2026-12-02' } },
          ],
        },
      },
    ]

    const res = await resolveFallbackBranchCleanupCard({
      prompt: '查看已合并到 master 的本地分支',
      history: [],
      branchToolRecords: records,
      allowedToolNames: new Set(['get_merged_branches', 'yggit_cleanup_branches']),
      resolveBranchPreview: async () => [
        { id: 'refs/heads/feat/x', name: 'feat/x', kind: 'local', date: '2026-12-01', mergedIntoTarget: true },
        { id: 'refs/heads/feat/y', name: 'feat/y', kind: 'local', date: '2026-12-02', mergedIntoTarget: true },
      ],
      t: tZh,
    })

    expect(res.suggestionCard).toBeDefined()
    expect(res.suggestionCard?.branchCandidates?.map((c) => c.name)).toEqual(['feat/x', 'feat/y'])
    expect(res.suggestionCard?.actions[0]).toMatchObject({
      kind: 'invoke_tool',
      toolName: 'yggit_cleanup_branches',
      toolArgs: { kind: 'local', onlyMerged: true, mergedInto: 'master', names: ['feat/x', 'feat/y'] },
    })

    // Skips when user negated cleanup or already dismissed cleanup suggestion
    const negated = await resolveFallbackBranchCleanupCard({
      prompt: '查看已合并到 master 的分支，不要删除',
      history: [],
      branchToolRecords: records,
      allowedToolNames: new Set(['yggit_cleanup_branches']),
      t: tZh,
    })
    expect(negated.suggestionCard).toBeUndefined()

    const dismissed = await resolveFallbackBranchCleanupCard({
      prompt: '查看已合并到 master 的分支',
      history: [
        {
          id: 'a_prev',
          role: 'assistant',
          content: '',
          createdAt: 1,
          suggestionCard: {
            id: 'old',
            title: 'Old cleanup',
            actions: [{ id: 'act', label: 'Delete', kind: 'invoke_tool', toolName: 'yggit_cleanup_branches' }],
            status: 'dismissed',
            createdAt: 1,
          },
        },
      ],
      branchToolRecords: records,
      allowedToolNames: new Set(['yggit_cleanup_branches']),
      t: tZh,
    })
    expect(dismissed.suggestionCard).toBeUndefined()
  })

  it('builds a deferred confirmation approval card with branchCandidates when user explicitly asked to delete branches', async () => {
    const records: BranchToolRecord[] = [
      {
        toolName: 'yggit_audit_branches',
        args: { kind: 'local', mergedInto: 'master' },
        ok: true,
        result: {
          ok: true,
          kind: 'local',
          mergedIntoRef: 'refs/heads/master',
          items: [
            { name: 'master', kind: 'local', current: true, date: '2026-12-04' },
            { name: 'hotfix/old-1', kind: 'local', current: false, date: '2026-12-01', ageDays: 4, mergedIntoTarget: true },
          ],
        },
      },
    ]

    const res = await resolveFallbackBranchCleanupCard({
      prompt: '帮我删除已合并到 master 的分支',
      history: [],
      branchToolRecords: records,
      allowedToolNames: new Set(['yggit_audit_branches', 'yggit_cleanup_branches']),
      resolveBranchPreview: async () => [{ id: 'refs/heads/hotfix/old-1', name: 'hotfix/old-1', kind: 'local', date: '2026-12-01', ageDays: 4, mergedIntoTarget: true }],
      permissionConfig: normalizeRuntimePermissionConfig('ask'),
      executeCall: jest.fn(async () => ({ ok: true, result: { ok: true } })),
      t: tZh,
    })

    expect(res.deferredPayload).toBeDefined()
    expect(res.deferredPayload?.approval.tool).toBe('yggit_cleanup_branches')
    expect(res.deferredPayload?.approval.branchCandidates?.map((c) => c.id)).toEqual(['refs/heads/hotfix/old-1'])
  })

  it('infers onlyMerged when mergedInto is explicitly passed to parseBranchFilterCriteria', () => {
    const criteria = parseBranchFilterCriteria({ kind: 'local', prefix: 'merge', mergedInto: 'test' })
    expect(criteria.onlyMerged).toBe(true)
    expect(criteria.mergedInto).toBe('test')
    expect(describeBranchFilterCriteria(criteria)).toContain('merged->test')

    const explicitFalse = parseBranchFilterCriteria({ kind: 'local', prefix: 'merge', mergedInto: 'test', onlyMerged: false })
    expect(explicitFalse.onlyMerged).toBe(false)
  })

  it('parses Tool(name) syntax and strips empty/zero small-model schema defaults on branch tools', () => {
    const allowed = new Set(['yggit_audit_branches', 'yggit_cleanup_branches'])
    const parsed = parseFallbackToolCalls(
      '助理：请确认是否要删除分支。\n\nTool(yggit_audit_branches): {"name": "yggit_audit_branches", "arguments": {"kind": "local", "prefix": "merge", "mergedInto": "test,release"}}',
      allowed
    )
    expect(parsed.toolCalls).toHaveLength(1)
    expect(parsed.toolCalls[0].function.name).toBe('yggit_audit_branches')
    expect(parsed.cleanedContent).toBe('请确认是否要删除分支。')

    const cleanupDef: AgentToolDefinition = {
      type: 'function',
      function: {
        name: 'yggit_cleanup_branches',
        description: 'cleanup',
        parameters: {
          type: 'object',
          properties: {
            kind: { type: 'string' },
            minAgeDays: { type: 'integer' },
            maxAgeDays: { type: 'integer' },
            prefix: { type: 'string' },
            author: { type: 'string' },
            query: { type: 'string' },
            onlyMerged: { type: 'boolean' },
            mergedInto: { type: 'string' },
            notMergedInto: { type: 'string' },
            names: { type: 'array' },
          },
        },
      },
    }
    const normalized = normalizeToolArgsForExecution(
      {
        kind: 'local',
        minAgeDays: 0,
        maxAgeDays: 0,
        prefix: 'merge',
        author: '',
        query: '已合并',
        onlyMerged: false,
        mergedInto: '',
        notMergedInto: '',
        names: [],
      },
      cleanupDef
    )
    expect(normalized).toEqual({
      kind: 'local',
      prefix: 'merge',
      onlyMerged: true,
    })

    const keywordOnlyMerged = normalizeToolArgsForExecution(
      {
        kind: 'local',
        onlyMerged: 'hotfix',
        mergedInto: 'test',
        notMergedInto: 'master',
      },
      cleanupDef
    )
    expect(keywordOnlyMerged).toEqual({
      kind: 'local',
      onlyMerged: true,
      mergedInto: 'test',
      notMergedInto: 'master',
      patterns: ['*hotfix*'],
    })
  })

  it('emits an interactive branch filter refine card with suggestedPrefixes when zero branches match', async () => {
    const records: BranchToolRecord[] = [
      {
        toolName: 'yggit_audit_branches',
        args: { kind: 'local', patterns: ['feat/*'], mergedInto: 'test', notMergedInto: 'master' },
        ok: true,
        result: {
          ok: true,
          kind: 'local',
          matching: 0,
          items: [],
          suggestedPrefixes: [
            { prefix: 'feature/', count: 12 },
            { prefix: 'hotfix/', count: 4 },
          ],
        },
      },
    ]

    const card = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '查一下 FEAT 已合入 test 未合入 master 的分支',
      history: [],
      branchToolRecords: records,
      allowedToolNames: new Set(['yggit_audit_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })

    expect(card).not.toBeNull()
    expect(card?.branchFilterPrompt).toMatchObject({
      kind: 'local',
      patterns: ['feat/*'],
      mergedInto: 'test',
      notMergedInto: 'master',
      suggestedPrefixes: [
        { prefix: 'feature/', count: 12 },
        { prefix: 'hotfix/', count: 4 },
      ],
    })
    expect(card?.actions[0]).toMatchObject({
      kind: 'refine_branch_filter',
      toolName: 'yggit_audit_branches',
    })
  })

  it('emits single-select target picker card when candidates exist, falls back to pattern match when none exist, and suppresses after recovery', async () => {
    const failedWithCandidates: BranchToolRecord[] = [
      {
        toolName: 'check_branch_containment',
        args: { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'RELEASE' },
        ok: false,
        result: {
          code: 'target_branch_not_found',
          requestedTarget: 'RELEASE',
          matchingBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
          availableBranches: ['master', 'test', 'origin/release/v26.12.08', 'origin/release/v26.12.09'],
          suggestedPrefixes: [{ prefix: 'release/', count: 2 }],
        },
      },
    ]

    const pickerCard = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '是否合并到 RELEASE',
      history: [],
      branchToolRecords: failedWithCandidates,
      allowedToolNames: new Set(['check_branch_containment', 'yggit_audit_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })

    expect(pickerCard?.branchTargetPicker).toMatchObject({
      targetArgKey: 'targetBranch',
      toolName: 'check_branch_containment',
      baseArgs: { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'RELEASE' },
      candidates: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
      allBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09', 'master', 'test'],
    })
    expect(pickerCard?.actions[0]).toMatchObject({
      kind: 'select_branch_target',
      label: '确认',
      toolName: 'check_branch_containment',
    })

    // Intermediate get_branches listing candidates after target miss still preserves the single-select picker card.
    const withGetBranchesFollowUp: BranchToolRecord[] = [
      ...failedWithCandidates,
      {
        toolName: 'get_branches',
        args: { patterns: ['*release*'] },
        ok: true,
        result: {
          filteredCount: 2,
          branches: [{ name: 'origin/release/v26.12.08' }, { name: 'origin/release/v26.12.09' }],
        },
      },
    ]
    const preservedPicker = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '是否合并到 RELEASE',
      history: [],
      branchToolRecords: withGetBranchesFollowUp,
      allowedToolNames: new Set(['check_branch_containment', 'get_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })
    expect(preservedPicker?.branchTargetPicker?.candidates).toEqual(['origin/release/v26.12.08', 'origin/release/v26.12.09'])

    // When no concrete branch candidates exist at all, fall back to the pattern-matching card.
    const failedEmpty: BranchToolRecord[] = [
      {
        toolName: 'check_branch_containment',
        args: { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'nonexistent' },
        ok: false,
        result: {
          code: 'target_branch_not_found',
          requestedTarget: 'nonexistent',
          matchingBranches: [],
          availableBranches: [],
          suggestedPrefixes: [{ prefix: 'release/', count: 2 }],
        },
      },
    ]
    const fallbackPatternCard = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '是否合并到 nonexistent',
      history: [],
      branchToolRecords: failedEmpty,
      allowedToolNames: new Set(['check_branch_containment', 'yggit_audit_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })
    expect(fallbackPatternCard?.branchTargetPicker).toBeUndefined()
    expect(fallbackPatternCard?.branchFilterPrompt).toMatchObject({
      kind: 'all',
      patterns: ['*nonexistent*'],
      containsBranch: 'feature/JZY-3479/batch-bind',
    })

    const recovered: BranchToolRecord[] = [
      ...failedWithCandidates,
      {
        toolName: 'yggit_audit_branches',
        args: { kind: 'all', patterns: ['*release*'], containsBranch: 'feature/JZY-3479/batch-bind' },
        ok: true,
        result: {
          ok: true,
          kind: 'all',
          matching: 1,
          items: [{ name: 'origin/release/v26.12.08', kind: 'remote' }],
        },
      },
    ]
    const cleared = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '是否合并到 RELEASE',
      history: [],
      branchToolRecords: recovered,
      allowedToolNames: new Set(['check_branch_containment', 'yggit_audit_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })
    expect(cleared).toBeNull()

    const localMissedRemote: BranchToolRecord[] = [
      {
        toolName: 'yggit_audit_branches',
        args: { kind: 'local', patterns: ['*release*'] },
        ok: true,
        result: {
          ok: true,
          kind: 'local',
          matching: 0,
          items: [],
          hint: 'No matching local branches found, but 12 remote branch(es) match by name. Retry with kind="all" or kind="remote".',
        },
      },
    ]
    const widenedRefineCard = await finalizeBranchCleanupSuggestionCard({
      latestSuggestionCard: null,
      prompt: '检查 release 分支',
      history: [],
      branchToolRecords: localMissedRemote,
      allowedToolNames: new Set(['yggit_audit_branches']),
      allowClientFollowUpSuggestion: true,
      t: tZh,
    })
    expect(widenedRefineCard?.branchFilterPrompt).toMatchObject({
      kind: 'all',
      patterns: ['*release*'],
    })

    // Localized containment summary replaces raw English fallback on confirmation replies.
    const containedReply = buildDirectBranchContainmentReply(
      {
        contained: true,
        commonAncestor: '1234567abcdef',
        unmergedCommitsCount: 0,
        unmergedCommits: [],
      },
      { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'origin/release/v26.12.09' },
      tZh
    )
    expect(containedReply).toContain('分支 `origin/release/v26.12.09` 已完整包含 `feature/JZY-3479/batch-bind` 的全部提交')
    expect(containedReply).toContain('共同祖先：`1234567`')

    const unmergedReply = buildDirectBranchContainmentReply(
      {
        contained: false,
        commonAncestor: '1234567abcdef',
        unmergedCommitsCount: 2,
        unmergedCommits: [{ hash: 'deadbeef123', subject: 'feat: batch bind', author: 'dev' }],
      },
      { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'origin/release/v26.12.08' },
      tZh
    )
    expect(unmergedReply).toContain('分支 `origin/release/v26.12.08` 尚未包含 `feature/JZY-3479/batch-bind` 的 2 个提交')
    expect(unmergedReply).toContain('`deadbee` feat: batch bind (dev)')
  })
})
