/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { SkillMarkdownComposer } from '@/components/git/agent/settings/SkillMarkdownComposer'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockSetPosition = jest.fn()
const mockRevealPositionInCenter = jest.fn()
const mockFocus = jest.fn()
const mockAddCommand = jest.fn()

jest.mock('@/components/git/gitHighlight', () => ({
  renderMarkdownWithHighlight: jest.fn(async (md: string) => {
    const escaped = md.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    return escaped
      .split(/\r?\n/)
      .map((line) => (line.startsWith('# ') ? `<h1>${line.slice(2)}</h1>` : line.trim() ? `<p>${line}</p>` : ''))
      .join('')
  }),
}))

jest.mock('@monaco-editor/react', () => {
  return {
    __esModule: true,
    default: function MockMonacoEditor({
      value,
      onChange,
      onMount,
      language,
    }: {
      value?: string
      onChange?: (val: string) => void
      onMount?: (editor: unknown, monaco: unknown) => void
      language?: string
    }) {
      React.useEffect(() => {
        onMount?.(
          {
            setPosition: mockSetPosition,
            revealPositionInCenter: mockRevealPositionInCenter,
            focus: mockFocus,
            addCommand: mockAddCommand,
          },
          { KeyCode: { Escape: 9 } }
        )
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      return <textarea data-testid="mock-monaco-markdown" data-language={language} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} />
    },
  }
})

const SAMPLE_SKILL = `---
name: Cross-Repo Contract Drift Guard
description: Compares active repositories on Workdesk for API contract drift.
contextCapabilities: [crossRepoContracts, unpushedDiffs]
---

# Cross-Repo Contract Drift Guard

Inspect active repositories together.

1. Alignment Check: verify route paths and exported types.`

describe('SkillMarkdownComposer', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mockSetPosition.mockClear()
    mockRevealPositionInCenter.mockClear()
    mockFocus.mockClear()
    mockAddCommand.mockClear()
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

  function renderComposer(value: string, onChange: (next: string) => void = jest.fn()) {
    return act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <div>
              <SkillMarkdownComposer value={value} onChange={onChange} />
              <button type="button" data-testid="outside-btn">
                Outside
              </button>
            </div>
          </ThemeProvider>
        </LocaleProvider>
      )
    })
  }

  it('defaults to compact Preview with frontmatter chips and without manual Preview/Code tabs', async () => {
    await renderComposer(SAMPLE_SKILL)

    const preview = host.querySelector('[data-testid="code-editor-markdown-preview"]')
    expect(preview).not.toBeNull()
    expect(preview?.hasAttribute('data-scroll-restoration')).toBe(true)
    expect(host.querySelector('[data-editor-view="source"]')).toBeNull()
    expect(host.querySelector('[data-editor-view="preview"]')).toBeNull()
    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).toBeNull()

    const strip = preview?.querySelector('dl[data-frontmatter-strip="true"]')
    expect(strip).not.toBeNull()
    expect(strip?.className).toContain('pl-5')
    expect(strip?.textContent).toContain('name')
    expect(strip?.textContent).toContain('Cross-Repo Contract Drift Guard')

    const article = preview?.querySelector('article')
    expect(article?.className).toContain('[&_h1]:text-[14px]')
    expect(article?.textContent).toContain('Alignment Check: verify route paths and exported types.')
  })

  it('switches to Markdown source on preview click, maps cursor past frontmatter, and returns to Preview on blur', async () => {
    const onChange = jest.fn()
    await renderComposer(SAMPLE_SKILL, onChange)

    const trigger = host.querySelector('[data-testid="code-editor-preview-trigger"]') as HTMLElement
    const targetParagraph = Array.from(trigger.querySelectorAll('p')).find((p) => p.textContent?.includes('Alignment Check')) as HTMLElement
    expect(targetParagraph).toBeDefined()

    await act(async () => {
      targetParagraph.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }))
    })

    const textarea = host.querySelector('[data-testid="mock-monaco-markdown"]') as HTMLTextAreaElement
    expect(textarea).not.toBeNull()
    expect(textarea.dataset.language).toBe('markdown')
    expect(mockSetPosition).toHaveBeenCalledWith(
      expect.objectContaining({
        lineNumber: expect.any(Number),
      })
    )
    const placedPos = mockSetPosition.mock.calls[0][0] as { lineNumber: number }
    expect(placedPos.lineNumber).toBeGreaterThanOrEqual(8)
    expect(mockFocus).toHaveBeenCalled()

    const outside = host.querySelector('[data-testid="outside-btn"]') as HTMLButtonElement
    await act(async () => {
      textarea.focus()
      textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }))
    })

    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).toBeNull()
    expect(host.querySelector('[data-testid="code-editor-markdown-preview"]')).not.toBeNull()
  })

  it('starts in Markdown source when empty and switches to Preview on external load', async () => {
    await renderComposer('')
    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).not.toBeNull()

    await renderComposer(SAMPLE_SKILL)
    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).toBeNull()
    expect(host.querySelector('[data-testid="code-editor-markdown-preview"]')).not.toBeNull()
  })

  it('pins Code view when clicking the Code button right of Copy and returns to Preview when clicked again', async () => {
    await renderComposer(SAMPLE_SKILL)

    const pinBtn = host.querySelector('[data-testid="skill-code-pin-btn"]') as HTMLButtonElement
    expect(pinBtn).not.toBeNull()
    expect(pinBtn.getAttribute('aria-pressed')).toBe('false')

    // Click to pin Code mode
    await act(async () => {
      pinBtn.click()
    })

    expect(pinBtn.getAttribute('aria-pressed')).toBe('true')
    const textarea = host.querySelector('[data-testid="mock-monaco-markdown"]') as HTMLTextAreaElement
    expect(textarea).not.toBeNull()
    const wrapBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-slot="code-editor-toolbar"] button')).find((b) => b.textContent?.includes('Wrap'))
    expect(wrapBtn).toBeDefined()
    expect(wrapBtn?.getAttribute('aria-pressed')).toBe('true')

    // Blurring outside keeps Code mode active while pinned
    const outside = host.querySelector('[data-testid="outside-btn"]') as HTMLButtonElement
    await act(async () => {
      textarea.focus()
      textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }))
    })
    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).not.toBeNull()

    // Clicking again unpins Code mode and returns immediately to Preview
    await act(async () => {
      pinBtn.click()
    })
    expect(pinBtn.getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('[data-testid="mock-monaco-markdown"]')).toBeNull()
    expect(host.querySelector('[data-testid="code-editor-markdown-preview"]')).not.toBeNull()
  })
})
