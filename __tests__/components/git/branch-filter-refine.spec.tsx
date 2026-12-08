/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { BranchFilterRefineForm } from '@/components/git/agent/BranchFilterRefineForm'
import { BranchTargetPickerList } from '@/components/git/agent/BranchTargetPickerList'
import type { AgentBranchFilterPrompt, AgentBranchTargetPicker } from '@/lib/agent/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

describe('BranchFilterRefineForm TagInput integration', () => {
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

  it('converts clicked prefixes and typed patterns into removable tags', async () => {
    const prompt: AgentBranchFilterPrompt = {
      kind: 'local',
      patterns: ['release/*'],
      suggestedPrefixes: [
        { prefix: 'feature/', count: 10 },
        { prefix: 'release/', count: 3 },
      ],
    }

    function Wrapper() {
      const [filterText, setFilterText] = React.useState('release/*')
      const [filterKind, setFilterKind] = React.useState<'local' | 'remote' | 'all'>('local')
      return <BranchFilterRefineForm prompt={prompt} filterText={filterText} filterKind={filterKind} onFilterTextChange={setFilterText} onFilterKindChange={setFilterKind} />
    }

    await act(async () => {
      root.render(<Wrapper />)
    })

    // Initial pattern renders as a removable tag with aria-label="Remove release/*"
    const removeReleaseBtn = host.querySelector('button[aria-label="Remove release/*"]') as HTMLButtonElement | null
    expect(removeReleaseBtn).not.toBeNull()

    // Type a new pattern and press Space -> turns into a new removable tag
    const input = host.querySelector('input') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'hotfix/*')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    })

    expect(host.querySelector('button[aria-label="Remove hotfix/*"]')).not.toBeNull()

    // Click suggested prefix chip `feature/` -> adds `feature/*` tag too
    const featureChip = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('feature/'))
    await act(async () => {
      featureChip?.click()
    })
    expect(host.querySelector('button[aria-label="Remove feature/*"]')).not.toBeNull()

    // Click remove on `release/*` tag -> removes it cleanly while keeping other tags
    await act(async () => {
      removeReleaseBtn?.click()
    })
    expect(host.querySelector('button[aria-label="Remove release/*"]')).toBeNull()
    expect(host.querySelector('button[aria-label="Remove hotfix/*"]')).not.toBeNull()
  })

  it('filters suggestion list options on typing without rendering custom-model fallback items', async () => {
    const picker: AgentBranchTargetPicker = {
      targetArgKey: 'targetBranch',
      toolName: 'check_branch_containment',
      baseArgs: { sourceBranch: 'feature/x', targetBranch: 'RELEASE' },
      candidates: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
      allBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09', 'master', 'test'],
    }
    const picked: string[] = []

    function PickerHarness() {
      const [selected, setSelected] = React.useState('')
      return (
        <BranchTargetPickerList
          picker={picker}
          selectedBranch={selected}
          onSelect={(branch) => {
            setSelected(branch)
            picked.push(branch)
          }}
        />
      )
    }

    await act(async () => {
      root.render(<PickerHarness />)
    })

    const combobox = host.querySelector('input[role="combobox"]') as HTMLInputElement
    expect(combobox).not.toBeNull()
    expect(host.querySelector('button[aria-label="Toggle suggestions"]')).toBeNull()

    // Focus opens suggestion options from candidates + allBranches.
    await act(async () => {
      combobox.focus()
    })
    const options = Array.from(document.body.querySelectorAll('[role="option"]')) as HTMLElement[]
    expect(options.map((o) => o.textContent?.trim())).toEqual(['origin/release/v26.12.08', 'origin/release/v26.12.09', 'master', 'test'])

    // Typing "release" filters suggestions cleanly without injecting "使用自定义模型".
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(combobox, 'release')
      combobox.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const releaseOptions = Array.from(document.body.querySelectorAll('[role="option"]')) as HTMLElement[]
    expect(releaseOptions.map((o) => o.textContent?.trim())).toEqual(['origin/release/v26.12.08', 'origin/release/v26.12.09'])
    expect(document.body.textContent).not.toContain('使用自定义模型')

    // Click option from filtered suggestion list.
    await act(async () => {
      releaseOptions[1].click()
    })
    expect(combobox.value).toBe('origin/release/v26.12.09')
    expect(picked[picked.length - 1]).toBe('origin/release/v26.12.09')
  })
})
