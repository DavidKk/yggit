import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { DEFAULT_CONTENT_SEGMENT_BYTES, DEFAULT_CONTENT_SEGMENT_LINES, sliceContentSegment } from '@/lib/git/content-segments'
import { readGitBlob } from '@/services/git/blob'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/blob', async ({ request }) => {
  const url = new URL(request.url)
  try {
    const rawScope = url.searchParams.get('scope')
    const { buffer, contentType, binary } = await readGitBlob({
      repo: url.searchParams.get('repo') || undefined,
      hash: url.searchParams.get('hash') || '',
      path: url.searchParams.get('path') || '',
      scope: rawScope === 'staged' ? 'staged' : rawScope === 'unstaged' ? 'unstaged' : undefined,
    })
    const startParam = url.searchParams.get('startLine')
    if (startParam !== null) {
      const startLine = Number(startParam) || 1
      const maxLines = Math.min(2000, Math.max(1, Number(url.searchParams.get('maxLines')) || DEFAULT_CONTENT_SEGMENT_LINES))
      if (binary) {
        return apiOk({ content: '', startLine, endLine: startLine - 1, totalLines: 0, hasMore: false, binary: true })
      }
      const segment = sliceContentSegment(buffer.toString('utf8'), startLine, maxLines, DEFAULT_CONTENT_SEGMENT_BYTES)
      return apiOk({ ...segment, binary: false })
    }
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'Content-Length': String(buffer.length),
        'X-Git-Binary': binary ? '1' : '0',
      },
    })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'git 失败')
  }
})
