import { extractGenericApprovalCandidates, filterGenericItemCallArgs } from '@/lib/agent/approval-item-candidates'
import { applySelectionToCalls } from '@/lib/agent/turn-tool-executor'

describe('approval-item-candidates unified multi-item checklist contract', () => {
  it('extracts deduplicated file, worktree, and tag candidates', () => {
    const candidates = extractGenericApprovalCandidates([
      { toolName: 'yggit_stage_git_files', parsedArgs: { paths: ['src/a.ts', 'src/b.ts', 'src/a.ts'] } },
      { toolName: 'yggit_prune_worktrees', parsedArgs: { ids: ['/repo/wt-1', '/repo/wt-2'] } },
      { toolName: 'yggit_delete_tag', parsedArgs: { name: 'v1.0.0', remote: 'origin' } },
      { toolName: 'yggit_delete_tag', parsedArgs: { name: 'v0.9.0' } },
    ])

    expect(candidates).toHaveLength(6)
    expect(candidates.filter((c) => c.kind === 'file').map((c) => c.id)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(candidates.filter((c) => c.kind === 'worktree').map((c) => c.id)).toEqual(['/repo/wt-1', '/repo/wt-2'])
    expect(candidates.filter((c) => c.kind === 'tag')).toMatchObject([
      { id: 'origin:v1.0.0', label: 'v1.0.0', subtitle: 'origin', scope: 'remote' },
      { id: 'v0.9.0', label: 'v0.9.0', scope: 'local' },
    ])
  })

  it('filters file/worktree/tag tool arguments and skips calls with zero selected items', () => {
    const selected = new Set(['src/b.ts', '/repo/wt-2', 'v0.9.0'])

    expect(filterGenericItemCallArgs('yggit_stage_git_files', { paths: ['src/a.ts', 'src/b.ts'] }, selected)).toEqual({
      skip: false,
      parsedArgs: { paths: ['src/b.ts'] },
    })
    expect(filterGenericItemCallArgs('yggit_stage_git_files', { paths: ['src/a.ts'] }, selected).skip).toBe(true)
    expect(filterGenericItemCallArgs('yggit_prune_worktrees', { ids: ['/repo/wt-1', '/repo/wt-2'] }, selected)).toEqual({
      skip: false,
      parsedArgs: { ids: ['/repo/wt-2'] },
    })
    expect(filterGenericItemCallArgs('yggit_remove_worktree', { id: '/repo/wt-1' }, selected).skip).toBe(true)
    expect(filterGenericItemCallArgs('yggit_delete_tag', { name: 'v1.0.0', remote: 'origin' }, selected).skip).toBe(true)
    expect(filterGenericItemCallArgs('yggit_delete_tag', { name: 'v0.9.0' }, selected).skip).toBe(false)

    const applied = applySelectionToCalls(
      [
        { toolName: 'yggit_stage_git_files', parsedArgs: { paths: ['src/a.ts', 'src/b.ts'] } },
        { toolName: 'yggit_delete_tag', parsedArgs: { name: 'v1.0.0', remote: 'origin' } },
      ],
      ['src/b.ts']
    )
    expect(applied.adjustedCalls[0]?.parsedArgs).toEqual({ paths: ['src/b.ts'] })
    expect(applied.skippedIndices.has(1)).toBe(true)
  })
})
