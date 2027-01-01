/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { gitFileKind, isDualPanePreviewKind, isMediaBinaryKind, isPreviewableFileKind, mimeTypeFromPath } from '@/components/git/fileKind'
import { GitFilePreview } from '@/components/git/GitFilePreview'
import { resolveGitShareView } from '@/components/git/log-page/gitLogUtils'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'

const mockReadBlobBytes = jest.fn()
const mockReadBlob = jest.fn()
let mockDriverMode: 'edge' | 'local' = 'edge'

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => mockDriverMode,
  getGitDriver: () => ({
    readBlobBytes: (...args: unknown[]) => mockReadBlobBytes(...args),
    readBlob: (...args: unknown[]) => mockReadBlob(...args),
  }),
}))

jest.mock('@/components/git/useGitBlame', () => ({
  useGitBlame: () => null,
}))

jest.mock('@/components/git/gitHighlight', () => ({
  renderMarkdownWithHighlight: async (body: string) => body.replace(/^#\s+(.+)$/gm, '<h1>$1</h1>').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2" />'),
}))

jest.mock('@/components/git/GitHighlightedCode', () => ({
  GitHighlightedCode: ({ content, path }: { content: string; path: string }) => (
    <pre data-testid="highlighted-code" data-path={path}>
      {content}
    </pre>
  ),
}))

describe('Browser-native GitFilePreview & Edge WORKTREE binary blob previews', () => {
  let host: HTMLDivElement
  let root: Root
  let createdUrls: string[]
  let revokedUrls: string[]
  const origCreateObjectURL = URL.createObjectURL
  const origRevokeObjectURL = URL.revokeObjectURL

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    mockDriverMode = 'edge'
    mockReadBlobBytes.mockReset()
    mockReadBlob.mockReset()
    createdUrls = []
    revokedUrls = []
    let seq = 0
    URL.createObjectURL = jest.fn((blob: Blob) => {
      seq += 1
      const url = `blob:mock-${seq}-${blob.type || 'unknown'}`
      createdUrls.push(url)
      return url
    })
    URL.revokeObjectURL = jest.fn((url: string) => {
      revokedUrls.push(url)
    })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    URL.createObjectURL = origCreateObjectURL
    URL.revokeObjectURL = origRevokeObjectURL
  })

  function renderPreview(ui: React.ReactElement) {
    return act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <ThemeProvider>{ui}</ThemeProvider>
        </LocaleProvider>
      )
    })
  }

  it('classifies browser-previewable file kinds, dual-pane formats, and default share views accurately', () => {
    expect(gitFileKind('docs/readme/demos/03-inpage-kiki-pill-and-webmcp.gif')).toBe('image')
    expect(gitFileKind('assets/hero.avif')).toBe('image')
    expect(gitFileKind('icons/logo.svg')).toBe('svg')
    expect(gitFileKind('README.mdx')).toBe('markdown')
    expect(gitFileKind('demos/walkthrough.mp4')).toBe('video')
    expect(gitFileKind('demos/clip.webm')).toBe('video')
    expect(gitFileKind('sounds/notify.mp3')).toBe('audio')
    expect(gitFileKind('specs/architecture.pdf')).toBe('pdf')
    expect(gitFileKind('archive.tar.gz', true)).toBe('binary')
    expect(gitFileKind('src/index.ts')).toBe('text')

    expect(isPreviewableFileKind('image')).toBe(true)
    expect(isPreviewableFileKind('svg')).toBe(true)
    expect(isPreviewableFileKind('markdown')).toBe(true)
    expect(isPreviewableFileKind('video')).toBe(true)
    expect(isPreviewableFileKind('audio')).toBe(true)
    expect(isPreviewableFileKind('pdf')).toBe(true)
    expect(isPreviewableFileKind('text')).toBe(false)

    expect(isDualPanePreviewKind('svg')).toBe(true)
    expect(isDualPanePreviewKind('markdown')).toBe(true)
    expect(isDualPanePreviewKind('image')).toBe(false)

    expect(isMediaBinaryKind('image')).toBe(true)
    expect(isMediaBinaryKind('video')).toBe(true)
    expect(isMediaBinaryKind('audio')).toBe(true)
    expect(isMediaBinaryKind('pdf')).toBe(true)
    expect(isMediaBinaryKind('svg')).toBe(false)

    expect(mimeTypeFromPath('demo.gif')).toBe('image/gif')
    expect(mimeTypeFromPath('demo.mp4')).toBe('video/mp4')
    expect(mimeTypeFromPath('demo.mp3')).toBe('audio/mpeg')
    expect(mimeTypeFromPath('doc.pdf')).toBe('application/pdf')

    for (const file of ['demo.gif', 'logo.svg', 'README.md', 'intro.mp4', 'voice.mp3', 'manual.pdf']) {
      expect(
        resolveGitShareView({
          selectedHash: 'WORKTREE',
          selectedFile: file,
          conflictViewActive: false,
          conflictViewMode: '3way',
          fileDetailTab: 'diff',
        })
      ).toBe('file')
    }
  })

  it('loads Edge WORKTREE unstaged/staged GIF via driver.readBlobBytes into a revocable Object URL instead of /api/git/blob', async () => {
    const gifBytes = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0])
    mockReadBlobBytes.mockResolvedValue({ bytes: gifBytes, mimeType: 'image/gif' })

    await renderPreview(<GitFilePreview kind="image" repo="edge_7788" hash="WORKTREE" path="docs/readme/demos/03-inpage-kiki-pill-and-webmcp.gif" worktreeScope="unstaged" />)
    await act(async () => {
      await Promise.resolve()
    })

    expect(mockReadBlobBytes).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: 'edge_7788',
        hash: 'WORKTREE',
        path: 'docs/readme/demos/03-inpage-kiki-pill-and-webmcp.gif',
        scope: 'unstaged',
      })
    )

    const img = host.querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toBe('blob:mock-1-image/gif')
    expect(img?.getAttribute('src')).not.toContain('/api/git/blob')
    expect(host.textContent).toContain('10 B')

    await act(async () => {
      root.unmount()
    })
    expect(revokedUrls).toContain('blob:mock-1-image/gif')
    root = createRoot(host)
  })

  it('renders browser-native video, audio, and PDF previews in Edge mode and direct streaming URLs in Local mode', async () => {
    mockReadBlobBytes.mockResolvedValue({ bytes: new Uint8Array(2048), mimeType: 'application/pdf' })

    await renderPreview(<GitFilePreview kind="pdf" repo="edge_7788" hash="WORKTREE" path="docs/spec.pdf" worktreeScope="staged" />)
    await act(async () => {
      await Promise.resolve()
    })

    const iframe = host.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('src')).toBe('blob:mock-1-application/pdf')
    expect(host.textContent).toContain('2 KB')

    mockReadBlobBytes.mockResolvedValue({ bytes: new Uint8Array(4096), mimeType: 'audio/mpeg' })
    await renderPreview(<GitFilePreview kind="audio" repo="edge_7788" hash="abc1234" path="assets/ding.mp3" />)
    await act(async () => {
      await Promise.resolve()
    })
    const audio = host.querySelector('audio')
    expect(audio).not.toBeNull()
    expect(audio?.getAttribute('src')).toBe('blob:mock-2-audio/mpeg')

    // In Local mode for non-edge repos, <video> streams directly from /api/git/blob with scope preserved
    mockDriverMode = 'local'
    mockReadBlobBytes.mockClear()
    await renderPreview(<GitFilePreview kind="video" repo="/Users/dev/repo" hash="WORKTREE" path="demos/clip.mp4" worktreeScope="staged" />)
    const video = host.querySelector('video')
    expect(video).not.toBeNull()
    expect(video?.getAttribute('src')).toContain('/api/git/blob?')
    expect(video?.getAttribute('src')).toContain('scope=staged')
    expect(mockReadBlobBytes).not.toHaveBeenCalled()
  })

  it('supports SVG dual-pane Preview and Source modes, falling back to full raw blob when content is truncated', async () => {
    const svgSource = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>'

    await renderPreview(<GitFilePreview kind="svg" repo="edge_7788" hash="WORKTREE" path="icons/badge.svg" content={svgSource} pane="preview" />)
    const previewImg = host.querySelector('img')
    expect(previewImg).not.toBeNull()
    expect(previewImg?.getAttribute('src')).toContain('blob:mock-')
    expect(host.querySelector('[data-testid="highlighted-code"]')).toBeNull()

    // Switch to Source pane ("code")
    await renderPreview(<GitFilePreview kind="svg" repo="edge_7788" hash="WORKTREE" path="icons/badge.svg" content={svgSource} pane="code" />)
    const codePre = host.querySelector('[data-testid="highlighted-code"]')
    expect(codePre).not.toBeNull()
    expect(codePre?.textContent).toContain('<circle cx="8" cy="8" r="6" />')

    // Truncated SVG in preview mode fetches full raw bytes from driver instead of rendering broken partial XML
    mockReadBlobBytes.mockResolvedValue({ bytes: new Uint8Array(Buffer.from(svgSource, 'utf8')), mimeType: 'image/svg+xml' })
    await renderPreview(<GitFilePreview kind="svg" repo="edge_7788" hash="WORKTREE" path="icons/huge.svg" content="<svg><g>" truncated pane="preview" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(mockReadBlobBytes).toHaveBeenCalledWith(expect.objectContaining({ repo: 'edge_7788', hash: 'WORKTREE', path: 'icons/huge.svg' }))
    expect(host.querySelector('img')?.getAttribute('src')).toContain('image/svg+xml')
  })

  it('rewrites relative Markdown image paths into Edge blob Object URLs', async () => {
    mockReadBlobBytes.mockResolvedValue({ bytes: new Uint8Array([71, 73, 70, 56, 57, 97]), mimeType: 'image/gif' })

    await renderPreview(
      <GitFilePreview
        kind="markdown"
        repo="edge_7788"
        hash="WORKTREE"
        path="docs/readme/README.md"
        worktreeScope="unstaged"
        content={'# Demo\n\n![Demo](./demos/03-inpage-kiki-pill-and-webmcp.gif)\n'}
        pane="preview"
      />
    )
    await act(async () => {
      await Promise.resolve()
    })

    expect(mockReadBlobBytes).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: 'edge_7788',
        hash: 'WORKTREE',
        path: 'docs/readme/demos/03-inpage-kiki-pill-and-webmcp.gif',
        scope: 'unstaged',
      })
    )
    const mdImg = host.querySelector('article img')
    expect(mdImg).not.toBeNull()
    expect(mdImg?.getAttribute('src')).toContain('blob:mock-')
    expect(mdImg?.getAttribute('src')).not.toContain('/api/git/blob')
  })
})
