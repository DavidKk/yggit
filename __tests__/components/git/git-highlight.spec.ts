import { getCachedGitCodeTokens, gitHighlightLang, highlightGitCode } from '@/components/git/gitHighlight'

const mockLoadLanguage = jest.fn().mockResolvedValue(undefined)
const mockGetLoadedLanguages = jest.fn().mockReturnValue(['go'])
const mockCodeToTokens = jest.fn((code: string) => ({
  tokens: code.split('\n').map((line) => [{ content: line, color: '#24292e', offset: 0 }]),
}))

jest.mock('shiki', () => ({
  bundledLanguages: { go: {} },
  getSingletonHighlighter: jest.fn(async () => ({
    getLoadedLanguages: mockGetLoadedLanguages,
    loadLanguage: mockLoadLanguage,
    codeToTokens: mockCodeToTokens,
    codeToHtml: jest.fn(async () => '<pre></pre>'),
  })),
}))

describe('gitHighlight', () => {
  beforeEach(() => {
    mockCodeToTokens.mockClear()
  })

  it('treats go.sum as plain text while keeping go highlighting for go.mod', () => {
    expect(gitHighlightLang('go.sum')).toBe('text')
    expect(gitHighlightLang('services/go.sum')).toBe('text')
    expect(gitHighlightLang('go.mod')).toBe('go')
  })

  it('deduplicates concurrent highlighting and caches tokens for synchronous lookup', async () => {
    const sample = 'module example.com/app\n\ngo 1.24\n'
    expect(getCachedGitCodeTokens(sample, 'go.mod')).toBeNull()

    const [first, second] = await Promise.all([highlightGitCode(sample, 'go.mod'), highlightGitCode(sample, 'go.mod')])
    expect(mockCodeToTokens).toHaveBeenCalledTimes(1)
    expect(first).toEqual(second)

    const cached = getCachedGitCodeTokens(sample, 'go.mod')
    expect(cached).toEqual(first)
    await highlightGitCode(sample, 'go.mod')
    expect(mockCodeToTokens).toHaveBeenCalledTimes(1)
  })
})
