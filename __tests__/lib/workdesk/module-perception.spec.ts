import type { GitCommit, GitCommitChanges } from '@/lib/git/types'
import type { MobileBranchFlowItem, MobileFlaggedSignal } from '@/lib/mobile-app/types'
import {
  buildModuleBoundaryContext,
  classifyUniversalArtifactTag,
  cleanCommitSubjectForSummary,
  extractRepoPerceivedModules,
  resolvePerceivedModuleKey,
} from '@/lib/workdesk/module-perception'

describe('Universal L0 Module Perception (module-perception)', () => {
  it('penetrates Next.js app/(workspace)/local routing & horizontal layers into unified vertical feature modules without collapsing into app', () => {
    const paths = [
      'app/(workspace)/workdesk/layout.tsx',
      'app/(workspace)/local/workdesk/overview/page.tsx',
      'app/(workspace)/git/page.tsx',
      'app/(workspace)/local/git/page.tsx',
      'app/api/git/route.ts',
      'app/api/team/branches/route.ts',
      'app/layout.tsx',
      'app/globals.css',
      'components/workdesk/WorkdeskBoard.tsx',
      'lib/workdesk/task-filter.ts',
      '__tests__/lib/workdesk/cluster.spec.ts',
      'components/git/GitGraph.tsx',
      'services/agent/orchestrator.ts',
    ]

    const ctx = buildModuleBoundaryContext(paths)

    expect(resolvePerceivedModuleKey('app/(workspace)/workdesk/layout.tsx', ctx)).toBe('workdesk')
    expect(resolvePerceivedModuleKey('app/(workspace)/local/workdesk/overview/page.tsx', ctx)).toBe('workdesk')
    expect(resolvePerceivedModuleKey('components/workdesk/WorkdeskBoard.tsx', ctx)).toBe('workdesk')
    expect(resolvePerceivedModuleKey('lib/workdesk/task-filter.ts', ctx)).toBe('workdesk')
    expect(resolvePerceivedModuleKey('__tests__/lib/workdesk/cluster.spec.ts', ctx)).toBe('workdesk')

    expect(resolvePerceivedModuleKey('app/(workspace)/git/page.tsx', ctx)).toBe('git')
    expect(resolvePerceivedModuleKey('app/(workspace)/local/git/page.tsx', ctx)).toBe('git')
    expect(resolvePerceivedModuleKey('app/api/git/route.ts', ctx)).toBe('git')
    expect(resolvePerceivedModuleKey('components/git/GitGraph.tsx', ctx)).toBe('git')

    expect(resolvePerceivedModuleKey('app/api/team/branches/route.ts', ctx)).toBe('team')
    expect(resolvePerceivedModuleKey('services/agent/orchestrator.ts', ctx)).toBe('agent')

    // Direct entry root files are isolated into low-priority app-shell rather than polluting feature modules
    expect(resolvePerceivedModuleKey('app/layout.tsx', ctx)).toBe('app-shell')
    expect(resolvePerceivedModuleKey('app/globals.css', ctx)).toBe('app-shell')
  })

  it('compresses Java/Kotlin deep package chains and custom repo-wide single-chain wrappers via Trie branching entropy', () => {
    const javaPaths = [
      'pom.xml',
      'src/main/java/com/acme/billing/InvoiceService.java',
      'src/test/java/com/acme/billing/InvoiceServiceTest.java',
      'src/main/java/com/acme/auth/TokenVerifier.java',
    ]
    const javaCtx = buildModuleBoundaryContext(javaPaths)

    expect(resolvePerceivedModuleKey('src/main/java/com/acme/billing/InvoiceService.java', javaCtx)).toBe('billing')
    expect(resolvePerceivedModuleKey('src/test/java/com/acme/billing/InvoiceServiceTest.java', javaCtx)).toBe('billing')
    expect(resolvePerceivedModuleKey('src/main/java/com/acme/auth/TokenVerifier.java', javaCtx)).toBe('auth')

    const customWrapperPaths = ['backend/monolith/v1_core/billing/service.py', 'backend/monolith/v1_core/auth/service.py']
    const customCtx = buildModuleBoundaryContext(customWrapperPaths)
    expect(resolvePerceivedModuleKey('backend/monolith/v1_core/billing/service.py', customCtx)).toBe('billing')
    expect(resolvePerceivedModuleKey('backend/monolith/v1_core/auth/service.py', customCtx)).toBe('auth')
  })

  it('anchors Monorepo physical manifest & workspace package boundaries cleanly', () => {
    const paths = [
      'packages/theme-editor/package.json',
      'packages/theme-editor/src/components/Canvas.tsx',
      'crates/git-core/Cargo.toml',
      'crates/git-core/src/revwalk.rs',
      'cmd/gateway/main.go',
      'internal/checkout/handler.go',
    ]
    const ctx = buildModuleBoundaryContext(paths)

    expect(resolvePerceivedModuleKey('packages/theme-editor/src/components/Canvas.tsx', ctx)).toBe('packages/theme-editor')
    expect(resolvePerceivedModuleKey('crates/git-core/src/revwalk.rs', ctx)).toBe('crates/git-core')
    expect(resolvePerceivedModuleKey('cmd/gateway/main.go', ctx)).toBe('gateway')
    expect(resolvePerceivedModuleKey('internal/checkout/handler.go', ctx)).toBe('checkout')
  })

  it('classifies universal dependency/build and contract/schema artifact tags across languages', () => {
    expect(classifyUniversalArtifactTag('package.json')).toBe('dependency_build')
    expect(classifyUniversalArtifactTag('go.mod')).toBe('dependency_build')
    expect(classifyUniversalArtifactTag('.github/workflows/ci.yml')).toBe('dependency_build')
    expect(classifyUniversalArtifactTag('proto/payment/v1/charge.proto')).toBe('contract_schema')
    expect(classifyUniversalArtifactTag('prisma/schema.prisma')).toBe('contract_schema')
    expect(classifyUniversalArtifactTag('db/migrations/001_init.sql')).toBe('contract_schema')
    expect(classifyUniversalArtifactTag('components/workdesk/WorkdeskBoard.tsx')).toBeNull()
  })

  it('computes 4D metrics (file blast radius, trunk vs in-flight split, overlap radar, and deprioritized app-shell)', () => {
    const commits: GitCommit[] = [
      {
        hash: 'c_trunk_1',
        short: 'c_trunk',
        parents: [],
        author: 'Alice',
        authorEmail: 'alice@example.com',
        date: '2026-12-30T10:00:00Z',
        subject: 'feat(workdesk): update board',
        refs: ['HEAD -> main', 'origin/main'],
      },
      {
        hash: 'c_feat_1',
        short: 'c_feat1',
        parents: ['c_trunk_1'],
        author: 'Bob',
        authorEmail: 'bob@example.com',
        date: '2026-12-31T08:00:00Z',
        subject: 'feat(JZY-401): capability panel',
        refs: ['origin/feature/JZY-401/capability-panel'],
      },
    ]

    const commitChangesByHash: Record<string, GitCommitChanges> = {
      c_trunk_1: {
        hash: 'c_trunk_1',
        patch: '',
        truncated: false,
        files: [
          { path: 'app/(workspace)/workdesk/page.tsx', oldPath: '', status: 'M' },
          { path: 'app/layout.tsx', oldPath: '', status: 'M' },
        ],
      },
      c_feat_1: {
        hash: 'c_feat_1',
        patch: '',
        truncated: false,
        files: [
          { path: 'components/workdesk/WorkdeskBoard.tsx', oldPath: '', status: 'M' },
          { path: 'lib/workdesk/schema.graphql', oldPath: '', status: 'A' },
        ],
      },
    }

    const branchFlows: MobileBranchFlowItem[] = [
      {
        name: 'main',
        isPrimary: true,
        baseBranch: 'main',
        targetBranch: 'main',
        health: 'healthy',
        tipHash: 'c_trunk_1',
        shortHash: 'c_trunk',
        lastSubject: 'feat(workdesk): update board',
        lastAuthor: 'Alice',
        lastDate: '2026-12-30T10:00:00Z',
        ageDays: 1,
        uniqueCommitsSampled: 1,
        behindEstimate: 0,
      },
      {
        name: 'feature/JZY-401/capability-panel',
        isPrimary: false,
        baseBranch: 'main',
        targetBranch: 'main',
        health: 'collision',
        tipHash: 'c_feat_1',
        shortHash: 'c_feat1',
        lastSubject: 'feat(JZY-401): capability panel',
        lastAuthor: 'Bob',
        lastDate: '2026-12-31T08:00:00Z',
        ageDays: 0,
        uniqueCommitsSampled: 1,
        behindEstimate: 0,
        overlappingFiles: ['components/workdesk/WorkdeskBoard.tsx'],
      },
    ]

    const signals: MobileFlaggedSignal[] = [
      {
        id: 'sig_overlap',
        signature: 'sig_overlap',
        kind: 'merge_collision',
        severity: 'error',
        source: 'program',
        title: 'Concurrent edit on WorkdeskBoard.tsx',
        reason: 'Two branches modified WorkdeskBoard.tsx',
        commitHash: 'c_feat_1',
        sourceBranch: 'feature/JZY-401/capability-panel',
        targetBranch: 'main',
        primaryFile: 'components/workdesk/WorkdeskBoard.tsx',
        involvedFiles: ['components/workdesk/WorkdeskBoard.tsx'],
      },
    ]

    const modules = extractRepoPerceivedModules({
      repoKey: 'github/DavidKk/yggit',
      repoName: 'yggit',
      remoteUrl: 'https://github.com/DavidKk/yggit.git',
      provider: 'github',
      primaryBranch: 'main',
      commits,
      commitChangesByHash,
      branchFlows,
      signals,
    })

    expect(modules.map((m) => m.moduleKey)).toEqual(['workdesk', 'app-shell'])

    const workdeskMod = modules[0]!
    expect(workdeskMod.id).toBe('https://github.com/davidkk/yggit::workdesk')
    expect(workdeskMod.totalFilesCount).toBe(3)
    expect(workdeskMod.trunkFilesCount).toBe(1)
    expect(workdeskMod.inFlightFilesCount).toBe(2)
    expect(workdeskMod.overlappingFiles).toEqual(['components/workdesk/WorkdeskBoard.tsx'])
    expect(workdeskMod.artifactTags).toContain('contract_schema')
    expect(workdeskMod.branches.map((b) => b.branchName)).toEqual(expect.arrayContaining(['main', 'feature/JZY-401/capability-panel']))
    expect(workdeskMod.branches.find((b) => b.branchName.includes('JZY-401'))?.ticketOrIssueId).toBe('JZY-401')
    expect(workdeskMod.recentSubjects).toEqual(['update board', 'capability panel'])
    expect(workdeskMod.deterministicSummary).toBe('update board · capability panel')
    expect(cleanCommitSubjectForSummary('Merge branch "auto_deve" into master')).toBe('')
    expect(cleanCommitSubjectForSummary('Merge pull request #88 from acme/feat/sso: 支持企业 SSO 单点登录')).toBe('支持企业 SSO 单点登录')
    expect(cleanCommitSubjectForSummary('feat(theme): add canvas preview (#182)')).toBe('add canvas preview')
  })

  it('harvests 2nd-parent merged feature commit messages and conventional scope commit messages from Git log history when diff sampling only hits merge commits', () => {
    const commits: GitCommit[] = [
      {
        hash: 'm_merge_1',
        short: 'm_merge',
        parents: ['c_base_0', 'c_feat_tip'],
        author: 'CI Bot',
        date: '2026-12-31T09:00:00Z',
        subject: "Merge branch 'feature/JZY-512/password-policy' into 'auto_deve'",
        refs: ['HEAD -> auto_deve'],
      },
      {
        hash: 'c_feat_tip',
        short: 'c_ftip',
        parents: ['c_feat_prev'],
        author: 'Carol',
        date: '2026-12-31T08:30:00Z',
        subject: 'feat: 新增后台自定义密码复杂度规则与过期提醒',
        refs: [],
      },
      {
        hash: 'c_feat_prev',
        short: 'c_fprev',
        parents: ['c_base_0'],
        author: 'Carol',
        date: '2026-12-31T07:30:00Z',
        subject: 'fix(auth): 修复租户初始化默认角色绑定缺失',
        refs: [],
      },
      {
        hash: 'c_base_0',
        short: 'c_base0',
        parents: [],
        author: 'Dave',
        date: '2026-12-30T10:00:00Z',
        subject: 'chore: initial',
        refs: [],
      },
    ]

    // Diff sampling only fetched the merge commit `m_merge_1`!
    const commitChangesByHash: Record<string, GitCommitChanges> = {
      m_merge_1: {
        hash: 'm_merge_1',
        patch: '',
        truncated: false,
        files: [
          { path: 'internal/auth/ormgen.go', oldPath: '', status: 'M' },
          { path: 'internal/auth/initializer.go', oldPath: '', status: 'M' },
        ],
      },
    }

    const modules = extractRepoPerceivedModules({
      repoKey: 'gitlab/shopline/admin-password-tips-sdk',
      repoName: 'admin-password-tips-sdk',
      remoteUrl: 'https://git.inshopline.com/shopline/admin-password-tips-sdk.git',
      provider: 'gitlab',
      primaryBranch: 'auto_deve',
      commits,
      commitChangesByHash,
      branchFlows: [],
      signals: [],
    })

    expect(modules).toHaveLength(1)
    expect(modules[0]?.moduleKey).toBe('auth')
    expect(modules[0]?.recentSubjects).toEqual(['新增后台自定义密码复杂度规则与过期提醒', '修复租户初始化默认角色绑定缺失'])
    expect(modules[0]?.deterministicSummary).toBe('新增后台自定义密码复杂度规则与过期提醒 · 修复租户初始化默认角色绑定缺失')
  })
})
