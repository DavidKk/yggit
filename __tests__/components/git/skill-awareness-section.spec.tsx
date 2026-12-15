/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { SkillAwarenessSection } from '@/components/git/agent/settings/SkillAwarenessSection'
import { buildSkillsWebMcpTools } from '@/components/git/agent/settings/skills-webmcp-tools'
import { SkillsSettingsSection } from '@/components/git/agent/settings/SkillsSettingsSection'
import { PRESET_SKILLS } from '@/lib/skills/presets'
import { saveSkill } from '@/lib/skills/storage'
import type { SkillAwarenessConfig, SkillDescriptor } from '@/lib/skills/types'

const MOCK_AWARENESS_SKILL: SkillDescriptor = {
  id: 'custom_payment_watch',
  name: 'Payment & Checkout Review Guard',
  description: 'Pure Agent awareness skill watching checkout and payment edits.',
  source: { type: 'local', uri: 'local://skills/payment-watch' },
  content: '# Payment Watch\nCheck checkout edits semantically.',
  awareness: {
    priority: 9,
    alwaysInclude: true,
    scope: { events: ['revisit', 'rewrite', 'sync'] },
  },
  enabled: true,
  trusted: true,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
}

const MOCK_SKILLS: SkillDescriptor[] = [...PRESET_SKILLS, MOCK_AWARENESS_SKILL]

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

jest.mock('@/lib/git/driver', () => ({
  useModeHref: () => (path: string) => path,
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}))

jest.mock('@/lib/skills/storage', () => {
  const actual = jest.requireActual('@/lib/skills/storage')
  return {
    listSkills: jest.fn(async () => MOCK_SKILLS),
    subscribeSkills: jest.fn(() => () => {}),
    toggleSkill: jest.fn(async () => {}),
    saveSkill: jest.fn(async () => {}),
    isReadOnlySystemSkill: actual.isReadOnlySystemSkill,
  }
})

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/components/sk', () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
  SwitchToggle: ({ checked, onCheckedChange, 'aria-label': ariaLabel }: { checked: boolean; onCheckedChange: (next: boolean) => void; 'aria-label'?: string }) => (
    <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} aria-label={ariaLabel} />
  ),
  TextInput: ({
    value,
    onChange,
    placeholder,
    type = 'text',
  }: {
    value?: string
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
    placeholder?: string
    type?: string
  }) => <input type={type} value={value} onChange={onChange} placeholder={placeholder} />,
}))

describe('SkillAwarenessSection', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('edits alwaysInclude, event pills, and renders usage stats', () => {
    const onChange = jest.fn()
    const initial: SkillAwarenessConfig = {
      alwaysInclude: false,
      priority: 3,
      scope: { repos: ['checkout-*'], branches: ['release/*'], events: ['revisit'] },
    }

    act(() => {
      root.render(<SkillAwarenessSection awareness={initial} stats={{ invocationCount: 5, hitCount: 3, feedback: 'effective' }} onChange={onChange} />)
    })

    expect(host.textContent).toContain('workdesk.awareness.statsSummary')
    expect(host.textContent).toContain('workdesk.awareness.feedbackEffective')

    const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement
    act(() => {
      checkbox.click()
    })
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        alwaysInclude: true,
        priority: 3,
      })
    )

    const rewriteBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('workdesk.awareness.eventRewrite'))
    act(() => {
      rewriteBtn?.click()
    })
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: expect.objectContaining({
          events: ['revisit', 'rewrite'],
        }),
      })
    )
  })

  it('distinguishes built-in Awareness briefing presets from ordinary Chat Skills in SkillsSettingsSection', async () => {
    await act(async () => {
      root.render(<SkillsSettingsSection />)
    })

    // Custom Awareness skill + standard preset skills both render with distinct badges
    expect(host.textContent).toContain('Payment & Checkout Review Guard')
    expect(host.textContent).toContain('Branch Hygiene & Cleanup Advisory')
    expect(host.textContent).toContain('workdesk.awareness.badgeAwareness')
    expect(host.textContent).toContain('workdesk.awareness.badgeAlwaysInclude')
    expect(host.textContent).toContain('workdesk.awareness.badgeStandardSkill')

    // Filter tabs filter down cleanly to Awareness only
    const awarenessTab = Array.from(host.querySelectorAll('[role="tab"]')).find((el) => el.textContent?.includes('workdesk.awareness.filterAwareness')) as
      HTMLButtonElement | undefined
    expect(awarenessTab).toBeDefined()
    act(() => {
      awarenessTab?.click()
    })
    expect(host.textContent).toContain('Payment & Checkout Review Guard')
    expect(host.textContent).not.toContain('Branch Hygiene & Cleanup Advisory')
  })

  it('exposes WebMCP tools for listing and configuring Skill Awareness rules', async () => {
    const setKindFilter = jest.fn()
    const onReload = jest.fn().mockResolvedValue(undefined)
    const tools = new Map(
      buildSkillsWebMcpTools(() => ({
        skills: MOCK_SKILLS,
        kindFilter: 'all',
        setKindFilter,
        onReload,
      })).map((t) => [t.name, t])
    )

    const awarenessList = tools.get('yggit_list_skills')!.execute({ kind: 'awareness' }) as {
      ok: boolean
      total: number
      skills: Array<{ id: string; kind: string }>
    }
    expect(awarenessList.ok).toBe(true)
    expect(awarenessList.total).toBeGreaterThanOrEqual(1)
    expect(awarenessList.skills.some((s) => s.id === 'custom_payment_watch')).toBe(true)
    expect(awarenessList.skills.every((s) => s.kind === 'awareness')).toBe(true)

    const updated = await tools.get('yggit_manage_skill_awareness')!.execute({
      action: 'update_awareness',
      skillId: 'custom_payment_watch',
      priority: 10,
      branches: ['@protected'],
    })
    expect(updated).toMatchObject({ ok: true, action: 'update_awareness' })
    expect(saveSkill).toHaveBeenCalled()
    expect(onReload).toHaveBeenCalled()
  })
})
