import { filterApplicableMrCheckRules, matchesMrBranchGlob, type MrCustomCheckRule } from '@/lib/git/mr-check-events'
import { composeIncrementalMrDescription, extractLastMrUpdateMarkerSha } from '@/lib/git/platform-api'

describe('MR custom check event matching & idempotent incremental MR description composer', () => {
  it('matches single-segment and multi-segment branch globs and filters stage rules accurately', () => {
    expect(matchesMrBranchGlob('stg/publish', 'stg/*')).toBe(true)
    expect(matchesMrBranchGlob('stg/us/publish', 'stg/*')).toBe(false)
    expect(matchesMrBranchGlob('stg/us/publish', 'stg/**')).toBe(true)
    expect(matchesMrBranchGlob('origin/hotfix/v26.12/auth', 'hotfix/**')).toBe(true)

    const rules: MrCustomCheckRule[] = [
      {
        id: 'hotfix-master-ancestry',
        name: 'Hotfix must include origin/master',
        enabled: true,
        stage: 'before_sync',
        severity: 'blocking',
        when: { sourceBranchGlobs: ['hotfix/**'] },
        executor: { kind: 'git-ancestry-guard', config: { mustIncludeRef: 'origin/master' } },
      },
      {
        id: 'disabled-rule',
        name: 'Disabled check',
        enabled: false,
        stage: 'before_sync',
        severity: 'warning',
        executor: { kind: 'builtin' },
      },
    ]

    expect(
      filterApplicableMrCheckRules(rules, {
        stage: 'before_sync',
        sourceBranch: 'feature/JZY-3420/demo',
        targetBranch: 'stg/normal',
      })
    ).toHaveLength(0)

    expect(
      filterApplicableMrCheckRules(rules, {
        stage: 'before_sync',
        sourceBranch: 'hotfix/v1.2/patch',
        targetBranch: 'release/v1.2',
      })
    ).toHaveLength(1)
  })

  it('preserves human-authored MR body, skips duplicate SHA markers idempotently, and overflows to comment past max chars', () => {
    const existingBody = ['## 背景', '- 手工补充的评审重点：请重点确认灰度开关', '', '<!-- yggit-mr-update:1111111 -->'].join('\n')

    expect(extractLastMrUpdateMarkerSha(existingBody)).toBe('1111111')

    // Same SHA is skipped idempotently
    const sameSha = composeIncrementalMrDescription({
      existingBody,
      updateBlockMarkdown: '## 本次更新\n- 不应重复追加',
      sourceTipSha: '1111111abcdef',
    })
    expect(sameSha.mode).toBe('unchanged')

    // New SHA appends cleanly while preserving human notes
    const appended = composeIncrementalMrDescription({
      existingBody,
      updateBlockMarkdown: '## 本次更新：`2222222`\n- 修复边界判空',
      sourceTipSha: '2222222',
    })
    expect(appended.mode).toBe('appended_body')
    if (appended.mode === 'appended_body') {
      expect(appended.nextBody).toContain('手工补充的评审重点：请重点确认灰度开关')
      expect(appended.nextBody).toContain('## 本次更新：`2222222`')
      expect(extractLastMrUpdateMarkerSha(appended.nextBody)).toBe('2222222')
    }

    // Exceeding maxBodyChars leaves body untouched and emits overflow comment payload
    const overflow = composeIncrementalMrDescription({
      existingBody,
      updateBlockMarkdown: '## 本次更新：`3333333`\n' + 'x'.repeat(200),
      sourceTipSha: '3333333',
      maxBodyChars: 120,
    })
    expect(overflow.mode).toBe('overflow_comment')
    if (overflow.mode === 'overflow_comment') {
      expect(overflow.nextBody).toBe(existingBody)
      expect(overflow.overflowCommentBody).toContain('<!-- yggit-mr-update:3333333 -->')
    }
  })
})
