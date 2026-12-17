/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AdminGovernancePanel } from '@/components/admin/AdminGovernancePanel'
import { AdminSkillEditor } from '@/components/admin/AdminSkillEditor'
import { AdminSkillsPanel } from '@/components/admin/AdminSkillsPanel'
import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { listSkills, notifyManagedTeamSkillsUpdated } from '@/lib/skills/storage'
import type { TeamGovernanceBundle, TeamGroupSummary, TeamSkillEntry } from '@/lib/team/types'

const pushMock = jest.fn()
const replaceMock = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => '/local/settings/skills',
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
  }),
}))

const SAMPLE_GROUPS: TeamGroupSummary[] = [
  {
    id: 'grp_fe',
    name: '前端核心组',
    description: 'Storefront & Theme',
    memberIds: ['usr_1'],
    memberCount: 1,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
]

const SAMPLE_SKILLS: TeamSkillEntry[] = [
  {
    id: 'tsk_release',
    name: 'Frontend Release SOP',
    description: 'Standard release checklist for frontend apps',
    content: '---\nname: Frontend Release SOP\ndescription: Release workflow\n---\n\n# Steps\n1. Run lint & tests.',
    enabled: true,
    groupIds: ['grp_fe'],
    sourceType: 'local',
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
]

describe('Admin Team Skills (/admin/skills), Governance MR Rules & Client Merge', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    pushMock.mockReset()
    replaceMock.mockReset()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    notifyManagedTeamSkillsUpdated([])
  })

  afterEach(async () => {
    notifyManagedTeamSkillsUpdated([])
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('renders Team Skills list with group badges and routes to /admin/skills/new and /[id]', async () => {
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/team/proxy/admin/skills')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { skills: SAMPLE_SKILLS } }) } as Response
      }
      if (url.includes('/api/team/proxy/admin/groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <AdminSkillsPanel />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('Frontend Release SOP')
    expect(host.textContent).toContain('前端核心组')

    const addBtn = host.querySelector('[data-testid="admin-add-skill-btn"]') as HTMLButtonElement
    await act(async () => addBtn.click())
    expect(pushMock).toHaveBeenCalledWith('/local/settings/skills/new')

    const rowBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Frontend Release SOP'))
    await act(async () => rowBtn!.click())
    expect(pushMock).toHaveBeenCalledWith('/local/settings/skills/tsk_release')
  })

  it('aligns AdminSkillEditor tabs (Local + GitHub Import) and bottom-left Back to List', async () => {
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/team/proxy/admin/groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AdminSkillEditor skillId="new" />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('本地编写 / 上传')
    expect(host.textContent).toContain('GitHub 仓库导入')
    expect(host.textContent).toContain('返回列表')
    expect(host.textContent).not.toContain('取消')
    const composer = host.querySelector('[data-testid="skill-markdown-composer"]')
    expect(composer).not.toBeNull()
    expect(composer?.querySelector('[data-testid="skill-import-file-btn"]')).not.toBeNull()
    expect(host.textContent).not.toContain('快速导入本地 SKILL.md')

    const ghTabBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('GitHub 仓库导入'))
    await act(async () => ghTabBtn!.click())
    expect(host.textContent).toContain('扫描并导入')
  })

  it('renders MR Check Rules as direct toggle switches on AdminGovernancePanel without dropdown or legacy vector box', async () => {
    const bundle: TeamGovernanceBundle = {
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [
        {
          id: 'team_rule_main_ancestry',
          name: '目标分支基线对齐',
          enabled: true,
          stage: 'before_sync',
          severity: 'blocking',
          executor: { kind: 'git-ancestry-guard', config: { mustIncludeRef: 'TARGET' } },
        },
      ],
    }

    const postedPayloads: TeamGovernanceBundle[] = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/team/proxy/admin/governance')) {
        if (init?.method === 'POST' && init.body) {
          const parsed = JSON.parse(String(init.body)) as TeamGovernanceBundle
          postedPayloads.push(parsed)
          return { ok: true, status: 200, json: async () => ({ ok: true, data: parsed }) } as Response
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, data: bundle }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <AdminGovernancePanel />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('MR 自动化门禁规则')
    expect(host.textContent).toContain('提交信息格式规范')
    expect(host.textContent).toContain('目标分支基线对齐')
    expect(host.textContent).toContain('禁止临时调试分支合入')
    expect(host.textContent).not.toContain('pnpm typecheck')
    expect(host.textContent).not.toContain('添加预设规则')
    expect(host.textContent).not.toContain('切片并写入 pgvector')

    const tempBranchSwitch = host.querySelector('button[role="switch"][aria-label="禁止临时调试分支合入"]') as HTMLButtonElement
    expect(tempBranchSwitch).not.toBeNull()
    expect(tempBranchSwitch.getAttribute('aria-checked')).toBe('false')
    await act(async () => tempBranchSwitch.click())

    expect(postedPayloads).toHaveLength(1)
    expect(postedPayloads[0].mrCheckRules.find((r) => r.id === 'team_rule_temp_branch_guard')?.enabled).toBe(true)
  })

  it('merges enabled teamSkills into client listSkills() and clears them on disconnect', async () => {
    notifyManagedTeamSkillsUpdated(SAMPLE_SKILLS)
    const withTeam = await listSkills()
    const injected = withTeam.find((s) => s.id === 'team:tsk_release')
    expect(injected).toBeDefined()
    expect(injected?.teamManaged).toBe(true)
    expect(injected?.readOnly).toBe(true)

    notifyManagedTeamSkillsUpdated([])
    const afterDisconnect = await listSkills()
    expect(afterDisconnect.some((s) => s.id === 'team:tsk_release')).toBe(false)
  })
})
