import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { countContentLines, DEFAULT_CONTENT_SEGMENT_BYTES, sliceContentPrefix, sliceContentSegment } from '@/lib/git/content-segments'
import { GIT_WORKTREE_HASH } from '@/lib/git/types'
import { readGitBlob } from '@/services/git/blob'
import { readCommitChanges } from '@/services/git/show'

describe('local non-truncated reads and shared segment helpers', () => {
  let repo: string
  let goSumCommitHash: string
  let hugeBlobCommitHash: string

  function git(...args: string[]): string {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
    }).trim()
  }

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-large-diff-'))
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Test Author')
    git('config', 'user.email', 'test@example.invalid')

    // Build a >200KB go.sum (exceeds historical 180KB cap) with edits past line 2000.
    const lines = Array.from(
      { length: 2150 },
      (_, idx) => `gopkg.inshopline.com/website/mod-${String(idx).padStart(4, '0')} v1.0.${idx} h1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=`
    )
    fs.writeFileSync(path.join(repo, 'go.sum'), `${lines.join('\n')}\n`)
    git('add', 'go.sum')
    git('commit', '-q', '-m', 'Add large go.sum')

    lines[2060] = 'gopkg.inshopline.com/website/service/base v1.261120.1-f2aca0713c2a h1:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb='
    fs.writeFileSync(path.join(repo, 'go.sum'), `${lines.join('\n')}\n`)
    git('commit', '-q', '-am', 'Bump dependency past 180KB offset')
    goSumCommitHash = git('rev-parse', 'HEAD')

    // Build a >2.2MB local file with a tail edit.
    const hugeLines = Array.from({ length: 35000 }, (_, idx) => `pkg/generated/entry_${String(idx).padStart(5, '0')}_payload_value_padding_string_1234567890`)
    fs.writeFileSync(path.join(repo, 'huge.lock'), `${hugeLines.join('\n')}\n`)
    git('add', 'huge.lock')
    git('commit', '-q', '-m', 'Add >2MB huge.lock')

    hugeLines[34500] = 'pkg/generated/entry_34500_updated_tail_version_9999999999'
    fs.writeFileSync(path.join(repo, 'huge.lock'), `${hugeLines.join('\n')}\n`)
    git('commit', '-q', '-am', 'Update tail of >2MB huge.lock')
    hugeBlobCommitHash = git('rev-parse', 'HEAD')

    // Leave a dirty worktree modification past line 2000 in go.sum.
    lines[2065] = 'gopkg.inshopline.com/website/worktree/edit v1.0.999 h1:ccccccccccccccccccccccccccccccccccccccccccc='
    fs.writeFileSync(path.join(repo, 'go.sum'), `${lines.join('\n')}\n`)
  })

  afterAll(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('returns complete un-truncated go.sum content and patch in local commit diffs', async () => {
    const res = await readCommitChanges(repo, goSumCommitHash, false, 'go.sum')
    expect(res.contentTruncated).toBe(false)
    expect(res.truncated).toBe(false)
    expect((res.content ?? '').length).toBeGreaterThan(200_000)
    expect(res.content).toContain('f2aca0713c2a')
    expect(res.patch).toContain('@@ -2058,7 +2058,7 @@')
    expect(res.patch).toContain('+gopkg.inshopline.com/website/service/base v1.261120.1-f2aca0713c2a')
  })

  it('returns complete un-truncated go.sum content and patch in local worktree diffs', async () => {
    const res = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'go.sum')
    expect(res.contentTruncated).toBe(false)
    expect(res.truncated).toBe(false)
    expect(res.content).toContain('worktree/edit')
    expect(res.patch).toContain('+gopkg.inshopline.com/website/worktree/edit')
  })

  it('returns complete >2MB single-file content without truncation in local mode', async () => {
    const res = await readCommitChanges(repo, hugeBlobCommitHash, false, 'huge.lock')
    expect(res.contentTruncated).toBe(false)
    expect(res.truncated).toBe(false)
    expect((res.content ?? '').length).toBeGreaterThan(2_000_000)
    expect(res.content).toContain('entry_34500_updated_tail_version_9999999999')
    expect(res.patch).toContain('+pkg/generated/entry_34500_updated_tail_version_9999999999')
  })

  it('supports newline-aligned segment slicing for edge/segmented fallback consumers', async () => {
    const blob = await readGitBlob({ repo, hash: goSumCommitHash, path: 'go.sum' })
    const fullText = blob.buffer.toString('utf8')

    const prefix = sliceContentPrefix(fullText, DEFAULT_CONTENT_SEGMENT_BYTES)
    expect(prefix.truncated).toBe(true)
    expect(prefix.content.endsWith('\n')).toBe(true)

    const loadedLines = countContentLines(prefix.content)
    const seg2 = sliceContentSegment(fullText, loadedLines + 1, 800, DEFAULT_CONTENT_SEGMENT_BYTES)
    expect(seg2.startLine).toBe(loadedLines + 1)
    expect(seg2.endLine).toBe(2150)
    expect(seg2.hasMore).toBe(false)
    expect(seg2.content).toContain('f2aca0713c2a')
    expect(`${prefix.content}${seg2.content}`).toBe(fullText)
  })
})
