/** @jest-environment jsdom */
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AiAssistedTextInput, type AiAssistResult } from '@/components/sk'

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, nextValue: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, nextValue)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('AiAssistedTextInput', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('toggles into multi-line prompt mode, runs Agent generation on Cmd+Enter, returns to single-line with suggestions, and preserves draft on refine', async () => {
    const onGenerate = jest.fn(async (_desc: string): Promise<AiAssistResult> => ({
      primary: 'fix/JZY-3476/tree-copy-paste',
      suggestions: ['fix/JZY-3476/tree-copy-paste', 'fix/tree-copy-paste', 'chore/JZY-3476', 'feature/JZY-3476/tree-copy-paste'],
      note: 'Generated via rule fallback',
    }))
    const modeChanges: boolean[] = []

    function Harness() {
      const [val, setVal] = useState('')
      return (
        <LocaleProvider initialLocale="en" initialPreference="en">
          <AiAssistedTextInput id="test-ai-input" value={val} onValueChange={setVal} onGenerate={onGenerate} onAiModeChange={(active) => modeChanges.push(active)} />
        </LocaleProvider>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const singleInput = host.querySelector('#test-ai-input') as HTMLInputElement | null
    expect(singleInput).not.toBeNull()
    // Before generating suggestions, dropdown chevron must stay hidden
    expect(host.querySelector('button[aria-label="Toggle suggestions"]')).toBeNull()

    // Type rough draft before entering AI mode — carried over automatically
    await act(async () => {
      if (singleInput) setNativeValue(singleInput, 'JZY-3476 fix copy paste')
    })
    const enterBtn = host.querySelector('[data-ai-toggle="enter"]') as HTMLButtonElement | null
    expect(enterBtn).not.toBeNull()
    await act(async () => {
      enterBtn?.click()
    })

    expect(modeChanges[modeChanges.length - 1]).toBe(true)
    const promptArea = host.querySelector('[data-ai-prompt-panel] textarea') as HTMLTextAreaElement | null
    expect(promptArea).not.toBeNull()
    expect(promptArea?.value).toBe('JZY-3476 fix copy paste')

    // Refine prompt in multi-line textarea & trigger Cmd+Enter
    await act(async () => {
      if (promptArea) setNativeValue(promptArea, 'JZY-3476 fix left tree copy paste mismatch')
    })
    await act(async () => {
      promptArea?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(onGenerate).toHaveBeenCalledWith('JZY-3476 fix left tree copy paste mismatch')
    expect(modeChanges[modeChanges.length - 1]).toBe(false)

    const updatedInput = host.querySelector('#test-ai-input') as HTMLInputElement
    expect(updatedInput.value).toBe('fix/JZY-3476/tree-copy-paste')
    expect(host.textContent).toContain('Generated via rule fallback')

    // Dropdown opens automatically via InputSuggestion and lists ALL 4 candidates (non-filtering!)
    const optionEls = [...document.body.querySelectorAll('[role="option"]')]
    expect(optionEls.map((el) => el.textContent?.trim())).toEqual(['fix/JZY-3476/tree-copy-paste', 'fix/tree-copy-paste', 'chore/JZY-3476', 'feature/JZY-3476/tree-copy-paste'])

    // Click alternative option from dropdown
    await act(async () => {
      ;(optionEls[1] as HTMLElement).click()
    })
    expect((host.querySelector('#test-ai-input') as HTMLInputElement).value).toBe('fix/tree-copy-paste')

    // Re-open AI description box via Agent icon button — previous description stays intact
    const reopenBtn = host.querySelector('[data-ai-toggle="enter"]') as HTMLButtonElement | null
    expect(reopenBtn).not.toBeNull()
    await act(async () => {
      reopenBtn?.click()
    })
    const reopenedArea = host.querySelector('[data-ai-prompt-panel] textarea') as HTMLTextAreaElement
    expect(reopenedArea.value).toBe('JZY-3476 fix left tree copy paste mismatch')
  })

  it('requires non-empty prompt unless allowEmptyPrompt is true and exits cleanly on Escape', async () => {
    const onGenerate = jest.fn(async () => ({ primary: 'feat/demo' }))

    function Harness() {
      const [val, setVal] = useState('')
      return (
        <LocaleProvider initialLocale="en" initialPreference="en">
          <AiAssistedTextInput id="escape-test" value={val} onValueChange={setVal} onGenerate={onGenerate} />
        </LocaleProvider>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      ;(host.querySelector('[data-ai-toggle="enter"]') as HTMLButtonElement).click()
    })
    await act(async () => {
      ;(host.querySelector('[data-ai-generate]') as HTMLButtonElement).click()
    })
    expect(onGenerate).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Please enter a short description first')

    const area = host.querySelector('[data-ai-prompt-panel] textarea') as HTMLTextAreaElement
    await act(async () => {
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-ai-prompt-panel]')).toBeNull()
    expect(host.querySelector('#escape-test')).not.toBeNull()
  })
})
