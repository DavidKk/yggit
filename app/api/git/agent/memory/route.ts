import { NextRequest, NextResponse } from 'next/server'

import type { AgentEpisodeRecord, AgentPatternMemory } from '@/lib/agent/memory-types'
import {
  deleteServerEpisode,
  deleteServerPattern,
  inspectServerEpisode,
  listServerEpisodes,
  listServerPatterns,
  markServerPatternPromoted,
  upsertServerEpisode,
  upsertServerPattern,
} from '@/services/agent/memory-store'

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const episodeId = searchParams.get('episodeId') || ''
  if (episodeId) {
    const episode = inspectServerEpisode(episodeId)
    if (!episode) {
      return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
    }
    return NextResponse.json({ episode })
  }

  const query = searchParams.get('query') || undefined
  const repo = searchParams.get('repo') || undefined
  const limitRaw = Number.parseInt(searchParams.get('limit') || '', 10)
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined

  const episodes = listServerEpisodes({ query, repo, limit })
  const patterns = listServerPatterns({ query, repo, limit })
  return NextResponse.json({ episodes, patterns })
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: string
      episode?: AgentEpisodeRecord
      pattern?: AgentPatternMemory
      patternId?: string
      skillId?: string
    }
    if (body.action === 'record_episode' && body.episode?.episodeId && body.episode?.projectKey) {
      const saved = upsertServerEpisode(body.episode)
      return NextResponse.json({ ok: true, episode: saved })
    }
    if (body.action === 'record_pattern' && body.pattern?.patternId && body.pattern?.title) {
      const saved = upsertServerPattern(body.pattern)
      return NextResponse.json({ ok: true, pattern: saved })
    }
    if (body.action === 'promote_pattern' && body.patternId && body.skillId) {
      const updated = markServerPatternPromoted(body.patternId, body.skillId)
      if (!updated) {
        return NextResponse.json({ error: 'Pattern not found' }, { status: 404 })
      }
      return NextResponse.json({ ok: true, pattern: updated })
    }
    return NextResponse.json({ error: 'Invalid memory payload' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to save memory' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  let episodeId = searchParams.get('episodeId') || ''
  let patternId = searchParams.get('patternId') || ''

  if (!episodeId && !patternId) {
    try {
      const body = (await req.json()) as { episodeId?: string; patternId?: string }
      episodeId = body.episodeId || ''
      patternId = body.patternId || ''
    } catch {
      // No JSON body provided
    }
  }

  if (episodeId) {
    const deleted = deleteServerEpisode(episodeId)
    return NextResponse.json({ ok: true, deleted })
  }
  if (patternId) {
    const deleted = deleteServerPattern(patternId)
    return NextResponse.json({ ok: true, deleted })
  }
  return NextResponse.json({ error: 'episodeId or patternId is required' }, { status: 400 })
}
