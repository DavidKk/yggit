import fs from 'node:fs'
import path from 'node:path'

import { cleanRepoDescriptionText, extractFirstReadmeSummary } from '@/lib/workdesk/repo-brief-store'

interface CachedDesc {
  expiresAt: number
  description: string
}

const LOCAL_DESC_TTL_MS = 10 * 60 * 1000
const localDescCache = new Map<string, CachedDesc>()

function readHeadUtf8(filePath: string, maxBytes = 2400): string {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0) return ''
    const fd = fs.openSync(filePath, 'r')
    try {
      const len = Math.min(stat.size, maxBytes)
      const buf = Buffer.alloc(len)
      const bytesRead = fs.readSync(fd, buf, 0, len, 0)
      return buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return ''
  }
}

/**
 * Best-effort, memory-cached extraction of a local repository's concise human description
 * from `package.json`, `Cargo.toml`, `pyproject.toml`, or the opening paragraph of `README.md`.
 */
export function extractLocalRepoDescription(localPath: string | undefined, repoName?: string): string | undefined {
  const dir = localPath?.trim()
  if (!dir) return undefined

  const now = Date.now()
  const cached = localDescCache.get(dir)
  if (cached && cached.expiresAt > now) {
    return cached.description || undefined
  }

  let found = ''

  // 1) package.json description
  const pkgRaw = readHeadUtf8(path.join(dir, 'package.json'), 3200)
  if (pkgRaw) {
    const descMatch = /"description"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(pkgRaw)
    if (descMatch?.[1]) {
      found = cleanRepoDescriptionText(descMatch[1].replace(/\\"/g, '"'), repoName)
    }
  }

  // 2) Cargo.toml / pyproject.toml description
  if (!found) {
    for (const tomlName of ['Cargo.toml', 'pyproject.toml']) {
      const tomlRaw = readHeadUtf8(path.join(dir, tomlName), 2400)
      if (!tomlRaw) continue
      const m = /^\s*description\s*=\s*["']([^"'\n]+)["']/m.exec(tomlRaw)
      if (m?.[1]) {
        found = cleanRepoDescriptionText(m[1], repoName)
        if (found) break
      }
    }
  }

  // 3) README.md opening summary paragraph
  if (!found) {
    for (const readmeName of ['README.md', 'README.zh-CN.md', 'readme.md']) {
      const md = readHeadUtf8(path.join(dir, readmeName), 2800)
      if (!md) continue
      found = extractFirstReadmeSummary(md, repoName)
      if (found) break
    }
  }

  localDescCache.set(dir, { expiresAt: now + LOCAL_DESC_TTL_MS, description: found })
  return found || undefined
}
