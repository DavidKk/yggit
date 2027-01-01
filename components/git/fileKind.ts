export type GitFileKind = 'image' | 'svg' | 'markdown' | 'video' | 'audio' | 'pdf' | 'text' | 'binary'

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'apng', 'cur', 'jfif', 'pjpeg', 'pjp'])
const MARKDOWN = new Set(['md', 'markdown', 'mdx'])
const VIDEO = new Set(['mp4', 'webm', 'ogv', 'mov', 'm4v'])
const AUDIO = new Set(['mp3', 'wav', 'ogg', 'oga', 'flac', 'aac', 'm4a', 'opus', 'weba'])
const PDF = new Set(['pdf'])

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  pjp: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  cur: 'image/x-icon',
  avif: 'image/avif',
  apng: 'image/apng',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  weba: 'audio/webm',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  mdx: 'text/markdown; charset=utf-8',
}

export function fileExtension(path: string): string {
  const clean = path.split('#')[0]?.split('?')[0] || ''
  const base = clean.split('/').pop() || ''
  const dotIdx = base.lastIndexOf('.')
  return dotIdx >= 0 ? base.slice(dotIdx + 1).toLowerCase() : ''
}

export function gitFileKind(path: string, binary = false): GitFileKind {
  const ext = fileExtension(path)
  if (ext === 'svg') return 'svg'
  if (MARKDOWN.has(ext)) return 'markdown'
  if (IMAGE.has(ext)) return 'image'
  if (VIDEO.has(ext)) return 'video'
  if (AUDIO.has(ext)) return 'audio'
  if (PDF.has(ext)) return 'pdf'
  if (binary) return 'binary'
  return 'text'
}

/** True when the file should default to File/Preview mode rather than raw line diff. */
export function isPreviewableFileKind(kind: GitFileKind): boolean {
  return kind === 'image' || kind === 'svg' || kind === 'markdown' || kind === 'video' || kind === 'audio' || kind === 'pdf'
}

/** True for text-backed rich formats that support switching between rendered `Preview` and highlighted `Source`. */
export function isDualPanePreviewKind(kind: GitFileKind): boolean {
  return kind === 'svg' || kind === 'markdown'
}

/** True for non-text browser-natively renderable media/document blobs (no text diff or line-wrap). */
export function isMediaBinaryKind(kind: GitFileKind): boolean {
  return kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf'
}

export function mimeTypeFromPath(path: string): string {
  const ext = fileExtension(path)
  return MIME_BY_EXT[ext] || 'application/octet-stream'
}

export function gitBlobUrl(repo: string, hash: string, path: string, scope?: 'unstaged' | 'staged'): string {
  const params = new URLSearchParams({ repo, hash, path })
  if (scope) params.set('scope', scope)
  return `/api/git/blob?${params.toString()}`
}
