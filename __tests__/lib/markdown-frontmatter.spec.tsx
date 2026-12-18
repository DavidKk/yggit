/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitFilePreview } from '@/components/git/GitFilePreview'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import { splitMarkdownFrontmatter } from '@/lib/markdown-frontmatter'

jest.mock('@/components/git/useGitBlame', () => ({
  useGitBlame: () => null,
}))

jest.mock('@/components/git/gitHighlight', () => ({
  renderMarkdownWithHighlight: async (body: string) => {
    // Emulate Setext h2 & <hr> behavior so unstripped YAML frontmatter would fail the test.
    return body
      .replace(/^---\s*$/gm, '<hr />')
      .replace(/^([^\n#][^\n]*)\n---+\s*$/gm, '<h2>$1</h2>')
      .replace(/^#\s+(.+)$/gm, '<h1>$1</h1>')
  },
}))

const SAMPLE_EVA_SKILL_MD = `---
name: website-eva
description: >-
  EVA CLI handbook for Shopline investigations. Maps scenarios to official
  eva --ai commands and registered read-only interactive fallbacks when the CLI
  has no equivalent --ai capability.
triggers:
  - eva
  - store
metadata:
  version: "1.2.0"
  endpoint: "http://127.0.0.1:9009/api/mcp"
---

# Website EVA

Use \`eva\` CLI with \`--ai\` first.
`

describe('splitMarkdownFrontmatter & GitFilePreview frontmatter header card', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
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

  it('parses folded >- scalars, literal | blocks, YAML lists, and nested maps without false positives on <hr>', () => {
    const parsed = splitMarkdownFrontmatter(SAMPLE_EVA_SKILL_MD)
    expect(parsed.frontmatter).toEqual([
      { key: 'name', value: 'website-eva' },
      {
        key: 'description',
        value:
          'EVA CLI handbook for Shopline investigations. Maps scenarios to official eva --ai commands and registered read-only interactive fallbacks when the CLI has no equivalent --ai capability.',
        preserveLineBreaks: false,
      },
      {
        key: 'triggers',
        value: 'eva, store',
        items: ['eva', 'store'],
      },
      {
        key: 'metadata',
        value: 'version: 1.2.0, endpoint: http://127.0.0.1:9009/api/mcp',
        nestedEntries: [
          { key: 'version', value: '1.2.0' },
          { key: 'endpoint', value: 'http://127.0.0.1:9009/api/mcp' },
        ],
      },
    ])
    expect(parsed.body.trimStart().startsWith('# Website EVA')).toBe(true)

    // Regular Markdown beginning with horizontal rules must NOT be mistaken for YAML frontmatter
    const hrDoc = `---\n\nThis is a normal paragraph between horizontal rules.\n\n---\n\n# Heading`
    const hrParsed = splitMarkdownFrontmatter(hrDoc)
    expect(hrParsed.frontmatter).toEqual([])
    expect(hrParsed.body).toBe(hrDoc)
  })

  it('renders a structured frontmatter card in GitFilePreview instead of mangling YAML into a Setext h2 heading', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <ThemeProvider>
            <GitFilePreview kind="markdown" repo="/tmp/skills" hash="WORKTREE" path="skills/website-eva/SKILL.md" content={SAMPLE_EVA_SKILL_MD} pane="preview" />
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    const card = host.querySelector('dl[data-frontmatter-card="true"]')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('website-eva')
    expect(card?.textContent).toContain('EVA CLI handbook for Shopline investigations.')
    expect(card?.textContent).not.toContain('>-')

    const article = host.querySelector('article')
    expect(article).not.toBeNull()
    expect(article?.querySelector('h1')?.textContent).toBe('Website EVA')
    expect(article?.querySelector('h2')).toBeNull()
    expect(article?.querySelector('hr')).toBeNull()
  })
})
