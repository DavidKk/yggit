import { normalizeInlineMarkdownLists, parseCompactMarkdownTree, prepareCompactMarkdown } from '@/components/workdesk/pulse/WorkdeskCompactMarkdown'
import { parseSecondPassEditorialResponse } from '@/lib/workdesk/capability-model-gate'
import {
  buildEnrichedGroupBriefingInputs,
  extractSemanticBranchIntents,
  filterHighSignalCommitMessages,
  isLowInformationCommitSubject,
  sanitizeHollowAiSummary,
} from '@/lib/workdesk/capability-summary-refiner'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'

describe('Commit Noise Filtering & 2nd-Pass AI Editorial Distillation (capability-summary-refiner)', () => {
  it('filters out low-information process chatter and hollow vague commit messages while keeping concrete feature/bugfix commits', () => {
    expect(isLowInformationCommitSubject('同步分支')).toBe(true)
    expect(isLowInformationCommitSubject('合并主干')).toBe(true)
    expect(isLowInformationCommitSubject('更新了一些信息')).toBe(true)
    expect(isLowInformationCommitSubject('修复了问题')).toBe(true)
    expect(isLowInformationCommitSubject('优化了核心逻辑')).toBe(true)
    expect(isLowInformationCommitSubject('fix lint')).toBe(true)
    expect(isLowInformationCommitSubject('sync master')).toBe(true)
    expect(isLowInformationCommitSubject('update code')).toBe(true)
    expect(isLowInformationCommitSubject('wip')).toBe(true)

    expect(isLowInformationCommitSubject('支持后台自定义密码强度策略与过期锁定')).toBe(false)
    expect(isLowInformationCommitSubject('修复租户初始化默认角色绑定缺失')).toBe(false)

    const filtered = filterHighSignalCommitMessages(['同步分支', 'fix lint', '支持后台自定义密码强度策略与过期锁定', '更新了内容', '修复租户初始化默认角色绑定缺失'])
    expect(filtered).toEqual(['支持后台自定义密码强度策略与过期锁定', '修复租户初始化默认角色绑定缺失'])
  })

  it('strips hollow filler bullets and trailing branch-sync chatter from AI-generated summaries', () => {
    const noisyAiSummary = ['- 更新了一些信息', '- 新增自定义密码复杂度校验与多语言提示，并同步了分支', '- 修复了部分内容', '- 同步了远程分支'].join('\n')

    expect(sanitizeHollowAiSummary(noisyAiSummary)).toBe('- 新增自定义密码复杂度校验与多语言提示')

    // Pure platitude output should be discarded completely rather than showing empty filler
    expect(sanitizeHollowAiSummary('- 更新了核心逻辑，改进了数据处理。\n- 同步了分支。')).toBeUndefined()
  })

  it('extracts semantic branch intents and merges 2nd-pass editorial refinements cleanly', () => {
    const mockMod: PerceivedRepoModule = {
      id: 'https://git.acme.com/admin::theme',
      repoKey: 'https://git.acme.com/admin',
      repoName: 'admin',
      remoteUrl: 'https://git.acme.com/admin.git',
      provider: 'gitlab',
      moduleKey: 'theme',
      totalFilesCount: 8,
      trunkFilesCount: 4,
      inFlightFilesCount: 4,
      percentage: 100,
      branches: [
        {
          branchName: 'auto_deve',
          isPrimary: true,
          health: 'healthy',
          touchedFilesCount: 4,
          lastAuthor: 'a',
          lastDate: '',
          tipHash: 'h1',
        },
        {
          branchName: 'feature/JZY-2944/ai_create_theme_tool',
          isPrimary: false,
          health: 'healthy',
          touchedFilesCount: 4,
          lastAuthor: 'b',
          lastDate: '',
          tipHash: 'h2',
        },
      ],
      overlappingFiles: [],
      artifactTags: [],
      sampleFiles: [{ path: 'theme/internal/ai_theme_generator.go', commitHash: 'h2', onTrunk: false, isOverlapping: false }],
      recentSubjects: ['同步分支', '新增 AI 自动生成主题模板与 Schema 校验'],
      lastUpdatedAt: '',
    }

    expect(extractSemanticBranchIntents([mockMod])).toEqual(['JZY 2944 ai create theme tool'])

    const enriched = buildEnrichedGroupBriefingInputs([{ id: 'g_1', name: '主题管理', moduleIds: [mockMod.id] }], new Map([[mockMod.id, mockMod]]))
    expect(enriched[0]?.commitMessages).toEqual(['新增 AI 自动生成主题模板与 Schema 校验'])
    expect(enriched[0]?.branchIntents).toEqual(['JZY 2944 ai create theme tool'])

    const refined = parseSecondPassEditorialResponse(
      JSON.stringify({
        groups: [
          {
            id: 'g_1',
            name: 'AI 主题生成与配置',
            domainDesc: '负责独立站主题草稿管理与 AI 模板构建',
            changeSummary: '- 新增 AI 自动生成主题模板与 Schema 校验\n- 同步了最新分支',
            highlights: ['AI 主题生成', 'Schema 校验'],
          },
        ],
      }),
      [{ tempId: 'g_1', name: '主题管理', moduleIds: [mockMod.id] }]
    )

    expect(refined).toEqual([
      {
        name: 'AI 主题生成与配置',
        domainDesc: '负责独立站主题草稿管理与 AI 模板构建',
        changeSummary: '- 新增 AI 自动生成主题模板与 Schema 校验',
        highlights: ['AI 主题生成', 'Schema 校验'],
        moduleIds: [mockMod.id],
      },
    ])
  })

  it('splits inline sentence-delimited `- ` lists and preserves 2nd-level nested Markdown sublists', () => {
    const inlineRaw = '支持跳过店铺重建后直接确认消息。 - 配置店铺跳过 Sitemap 重建规则。 - Sitemap 重建后仅清理待重建标记'
    expect(normalizeInlineMarkdownLists(inlineRaw)).toBe(['- 支持跳过店铺重建后直接确认消息。', '- 配置店铺跳过 Sitemap 重建规则。', '- Sitemap 重建后仅清理待重建标记'].join('\n'))

    const nestedMd = ['- Sitemap 重建策略优化', '  - 支持跳过店铺重建后直接确认消息', '  - 重建后仅清理待重建标记'].join('\n')
    const prepared = prepareCompactMarkdown(nestedMd, 120, 4)
    expect(prepared).toContain('  - 支持跳过店铺重建后直接确认消息')
    const tree = parseCompactMarkdownTree(prepared)
    expect(tree).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [
          {
            text: 'Sitemap 重建策略优化',
            children: ['支持跳过店铺重建后直接确认消息', '重建后仅清理待重建标记'],
          },
        ],
      },
    ])
  })
})
