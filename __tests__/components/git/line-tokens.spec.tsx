/** @jest-environment jsdom */
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ThemedToken } from 'shiki'

import { highlightGitLines } from '@/components/git/gitHighlight'
import { GitDiffCodeText, gitDiffLineClass, GitTokenSpans, useGitLineTokens } from '@/components/git/GitHighlightedCode'

jest.mock('@/components/git/gitHighlight', () => ({
  highlightGitLines: jest.fn(),
  highlightGitCode: jest.fn(),
}))
jest.mock('@/components/theme/ThemeProvider', () => ({ useThemeMode: () => 'light' }))

const highlight = jest.mocked(highlightGitLines)
let root: Root
let host: HTMLDivElement

function Probe({ lines }: { lines: string[] }) {
  const tokens = useGitLineTokens(lines, 'app.go')
  return <output>{tokens === null ? 'pending' : JSON.stringify(tokens)}</output>
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  jest.useRealTimers()
})

it('finishes pending highlighting after an equivalent array rerender in Strict Mode', async () => {
  let finish!: (tokens: ThemedToken[][]) => void
  const pending = new Promise<ThemedToken[][]>((resolve) => {
    finish = resolve
  })
  highlight.mockReturnValue(pending)
  const render = () => (
    <StrictMode>
      <Probe lines={['package main']} />
    </StrictMode>
  )
  await act(async () => root.render(render()))
  await act(async () => root.render(render()))
  const tokens = [[{ content: 'package main', color: '#ff0000', offset: 0 }]]
  await act(async () => finish(tokens))
  expect(host.textContent).toBe(JSON.stringify(tokens))
})

it('keeps the initial batch when background highlighting rejects', async () => {
  jest.useFakeTimers()
  highlight.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('highlight failed'))
  await act(async () => root.render(<Probe lines={Array.from({ length: 601 }, () => 'package main')} />))
  const initial = host.textContent
  expect(initial).not.toBe('pending')
  await act(async () => {
    jest.advanceTimersByTime(80)
  })
  expect(highlight).toHaveBeenCalledTimes(2)
  expect(host.textContent).toBe(initial)
})

it('wraps multi-token intra-line diff ranges in one continuous inline span without per-token padding or inner line bg', async () => {
  const line = '  sessionId: z.string().min(1),'
  const tokens: ThemedToken[] = [
    { content: '  ', offset: 0 },
    { content: 'sessionId', color: '#0550ae', offset: 2 },
    { content: ':', color: '#24292f', offset: 11 },
    { content: ' ', offset: 12 },
    { content: 'z', color: '#953800', offset: 13 },
    { content: '.', color: '#24292f', offset: 14 },
    { content: 'string', color: '#8250df', offset: 15 },
    { content: '().min(1),', color: '#24292f', offset: 21 },
  ]
  await act(async () =>
    root.render(
      <div>
        <GitDiffCodeText kind="add" text={line} tokens={tokens} diffRanges={[[2, line.length]]} />
        <GitTokenSpans text={line} diffRanges={[[2, 11]]} diffKind="del" />
      </div>
    )
  )
  const highlightSpans = host.querySelectorAll('[data-intra-diff="add"]')
  expect(highlightSpans).toHaveLength(1)
  expect(highlightSpans[0]?.textContent).toBe('sessionId: z.string().min(1),')
  expect(highlightSpans[0]?.className).not.toContain('px-1')
  expect(highlightSpans[0]?.className).not.toContain('inline-block')
  expect(gitDiffLineClass('add', true)).not.toContain('bg-[color-mix')
})
