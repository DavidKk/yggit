/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { MenuSettingsSection } from '@/components/git/agent/settings/MenuSettingsSection'
import { formatCompactCount, GitFindBox } from '@/components/git/GitFindBox'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { CONTEXT_MENU_STORAGE_KEY } from '@/lib/git/context-menu-config'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('formatCompactCount', () => {
  it('formats small and large numbers compactly', () => {
    expect(formatCompactCount(0)).toBe('0')
    expect(formatCompactCount(99)).toBe('99')
    expect(formatCompactCount(999)).toBe('999')
    expect(formatCompactCount(1000)).toBe('1K')
    expect(formatCompactCount(1234)).toBe('1.2K')
    expect(formatCompactCount(12900)).toBe('12.9K')
    expect(formatCompactCount(1500000)).toBe('1.5M')
    expect(formatCompactCount(2000000000)).toBe('2B')
  })
})

describe('GitFindBox component', () => {
  it('renders input and fires navigation events on keyboard shortcut', async () => {
    const onPrev = jest.fn()
    const onNext = jest.fn()
    const onClose = jest.fn()
    const onChange = jest.fn()

    await act(async () => {
      root.render(<GitFindBox value="master" current={1} total={18} onChange={onChange} onPrev={onPrev} onNext={onNext} onClose={onClose} size="medium" />)
    })

    const input = host.querySelector('input') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.value).toBe('master')

    // Press Enter -> onNext
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onNext).toHaveBeenCalledTimes(1)

    // Press Shift+Enter -> onPrev
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))
    })
    expect(onPrev).toHaveBeenCalledTimes(1)

    // Press Escape -> onClose
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders compact count when total is greater than 999', async () => {
    await act(async () => {
      root.render(<GitFindBox value="test" current={0} total={1500} onChange={jest.fn()} onClose={jest.fn()} />)
    })

    expect(host.textContent).toContain('1.5K 条')
  })
})

describe('GitSearchDropdown component', () => {
  it('clears the query when closing via trigger toggle or Escape, while keeping query on outside mousedown', async () => {
    const onChange = jest.fn()
    const onOpenChange = jest.fn()

    await act(async () => {
      root.render(<GitSearchDropdown value="missing" onChange={onChange} placeholder="Filter branches" label="Filter branches" onOpenChange={onOpenChange} />)
    })

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Filter branches"]')!
    expect(trigger).not.toBeNull()

    // 1. Open -> close via trigger toggle clears query
    await act(async () => {
      trigger.click()
    })
    expect(onOpenChange).toHaveBeenLastCalledWith(true)
    await act(async () => {
      trigger.click()
    })
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    expect(onChange).toHaveBeenCalledWith('')

    // 2. Open -> close via Escape clears query
    onChange.mockClear()
    await act(async () => {
      trigger.click()
    })
    const input = document.body.querySelector<HTMLInputElement>('[data-git-search-dropdown] input')!
    expect(input).not.toBeNull()
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    expect(onChange).toHaveBeenCalledWith('')

    // 3. Open -> outside mousedown closes popover without wiping query (so clicking a result works)
    onChange.mockClear()
    await act(async () => {
      trigger.click()
    })
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('MenuSettingsSection component', () => {
  it('renders localized setting zones in Chinese and English and toggles stash multi-select options', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh" initialPreference="zh">
          <ConfirmProvider>
            <MenuSettingsSection />
          </ConfirmProvider>
        </LocaleProvider>
      )
    })

    // Localized Chinese UI including quick actions, missing actions, groups, stash & multi-select
    expect(host.textContent).toContain('快捷动作区')
    expect(host.textContent).toContain('复制分支名')
    expect(host.textContent).toContain('复制 Commit Hash')
    expect(host.textContent).toContain('撤销提交')
    expect(host.textContent).toContain('只看此分支')
    expect(host.textContent).toContain('二级分组与面板右键菜单')
    expect(host.textContent).toContain('单条暂存（Stash）右键菜单')
    expect(host.textContent).toContain('多选暂存（Stash）批量右键菜单')
    expect(host.textContent).toContain('暂存（Stash）与多选右键配置')
    expect(host.textContent).toContain('安全保护与自适应能力过滤')
    expect(host.textContent).toContain('Agent 智能菜单扩展')
    expect(host.textContent).toContain('AI 审查分支改动')

    // Toggling an individual multi-select stash action persists into disabledStashActions
    const multiHideToggle = host.querySelector<HTMLButtonElement>('button[role="switch"][aria-label*="隐藏选中的"]')
    expect(multiHideToggle).not.toBeNull()
    await act(async () => {
      multiHideToggle!.click()
    })
    const saved = JSON.parse(localStorage.getItem(CONTEXT_MENU_STORAGE_KEY)!) as { disabledStashActions?: string[] }
    expect(saved.disabledStashActions).toContain('hide-selected-stashes')

    // Re-render in English locale and verify localized labels
    await act(async () => {
      root.render(
        <LocaleProvider key="en" initialLocale="en" initialPreference="en">
          <ConfirmProvider>
            <MenuSettingsSection />
          </ConfirmProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('Quick Actions (Pinned to Top)')
    expect(host.textContent).toContain('Copy Branch Name')
    expect(host.textContent).toContain('Copy Commit Hash')
    expect(host.textContent).toContain('Undo commit')
    expect(host.textContent).toContain('Grouped Submenus & Panel Menus')
    expect(host.textContent).toContain('Stash & Multi-Select Context Menus')
    expect(host.textContent).toContain('Safety & Adaptive Filtering')
    expect(host.textContent).toContain('AI Review Branch Changes')
    expect(host.textContent).toContain('AI Check Unmerged Commits')

    await act(async () => {
      root.render(
        <LocaleProvider key="ko" initialLocale="ko" initialPreference="ko">
          <ConfirmProvider>
            <MenuSettingsSection />
          </ConfirmProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('AI 브랜치 변경 사항 리뷰')
    expect(host.textContent).toContain('AI 미머지 커밋 진단')
  })
})

it('requires confirmation for deleting a menu action from the list', async () => {
  await act(async () =>
    root.render(
      <LocaleProvider initialLocale="zh" initialPreference="zh">
        <ConfirmProvider>
          <MenuSettingsSection />
        </ConfirmProvider>
      </LocaleProvider>
    )
  )
  const title = 'AI 审查分支改动'
  const deleteButton = () =>
    [...host.querySelectorAll('button')].find((item) => item.getAttribute('aria-label')?.includes(title) && item.querySelector('svg') && !item.hasAttribute('role'))!
  const readActions = () => JSON.parse(localStorage.getItem(CONTEXT_MENU_STORAGE_KEY)!).agentActions
  await act(async () => deleteButton().click())
  expect(host.textContent).toContain(title)
  const cancel = [...document.body.querySelectorAll('button')].find((item) => item.textContent?.trim() === '取消')!
  await act(async () => cancel.click())
  expect(host.textContent).toContain(title)
  await act(async () => deleteButton().click())
  await act(async () => document.querySelector<HTMLButtonElement>('[data-modal-initial="confirm"]')!.click())
  expect(readActions().some((item: { label: string }) => item.label === title)).toBe(false)
  expect([...host.querySelectorAll('li a')].some((item) => item.textContent?.includes(title))).toBe(false)
})
