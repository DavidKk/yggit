import { BUILTIN_REDACTION_RULES } from '@/lib/agent/redact/rules'

export interface SensitiveMatchFinding {
  filePath: string
  reason: string
  severity: 'blocking' | 'warning'
}

export class SensitiveCommitError extends Error {
  readonly code = 'SENSITIVE_COMMIT_DETECTED' as const
  readonly findings: SensitiveMatchFinding[]

  constructor(message: string, findings: SensitiveMatchFinding[]) {
    super(message)
    this.name = 'SensitiveCommitError'
    this.findings = findings
  }
}

export function isSensitiveCommitError(error: unknown): error is SensitiveCommitError {
  return error instanceof SensitiveCommitError || (Boolean(error) && typeof error === 'object' && (error as { code?: unknown }).code === 'SENSITIVE_COMMIT_DETECTED')
}

export function formatSensitiveFindingsSummary(findings: SensitiveMatchFinding[]): string {
  return findings
    .slice(0, 6)
    .map((f) => `${f.filePath}: ${f.reason}`)
    .join('\n')
}

const SAFE_ENV_SUFFIXES = ['.example', '.sample', '.template', '.schema', '.dist', '.types', '.d.ts']
const IGNORED_PATH_SEGMENTS = ['node_modules/', '.next/', 'dist/', 'coverage/', '.git/']
const IGNORED_FILE_BASENAMES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb'])
const TEST_FILE_RE = /(?:^|\/)(?:__tests__|fixtures?|mocks?)\/|\.(?:spec|test)\.[a-z0-9]+$/i

const EXTRA_SECRET_PATTERNS: ReadonlyArray<{ id: string; name: string; pattern: RegExp; severity: 'blocking' | 'warning' }> = [
  { id: 'private-key-header', name: 'Private Key Header', pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/, severity: 'blocking' },
  { id: 'anthropic-key', name: 'Anthropic API Key', pattern: /\bsk-ant-[0-9A-Za-z_-]{20,}\b/, severity: 'blocking' },
  { id: 'stripe-live-key', name: 'Stripe Live Secret Key', pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}\b/, severity: 'blocking' },
  { id: 'google-api-key', name: 'Google API Key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, severity: 'blocking' },
  { id: 'gitlab-token', name: 'GitLab Personal Token', pattern: /\bglpat-[0-9A-Za-z_-]{20,}\b/, severity: 'blocking' },
  { id: 'npm-token', name: 'npm Access Token', pattern: /\bnpm_[0-9A-Za-z]{30,}\b/, severity: 'blocking' },
  { id: 'pypi-token', name: 'PyPI API Token', pattern: /\bpypi-[0-9A-Za-z_-]{40,}\b/, severity: 'blocking' },
  { id: 'hf-token', name: 'HuggingFace Access Token', pattern: /\bhf_[0-9A-Za-z]{30,}\b/, severity: 'blocking' },
  { id: 'slack-token', name: 'Slack Token', pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/, severity: 'blocking' },
  {
    id: 'bot-webhook-url',
    name: 'Bot Webhook URL',
    pattern:
      /https:\/\/(?:qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=|oapi\.dingtalk\.com\/robot\/send\?access_token=|open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/|hooks\.slack\.com\/services\/)[^\s'"`)]+/i,
    severity: 'blocking',
  },
]

const CREDENTIAL_ASSIGNMENT_RE =
  /\b(?:api[_-]?key|apikey|secret[_-]?key|secretkey|access[_-]?token|accesstoken|client[_-]?secret|clientsecret|private[_-]?key|privatekey|db_password|password|passwd)\b\s*[:=]\s*(['"`])([^'"`\r\n]{8,})\1/i

const UNQUOTED_MESSAGE_CREDENTIAL_RE =
  /\b(?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key|db_password|password|passwd|token)\b\s*[:=]\s*([^\s'"`,;]{8,})/i

const GIT_TRAILER_PREFIX_RE = /^(?:co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by):/i

const PLACEHOLDER_LITERAL_RE =
  /^(?:\*+|x+|your[_-]?|<[^>]+>|\$\{[^}]+\}|process\.env\.|import\.meta\.env\.|change[_-]?me|example|sample|dummy|mock|test|placeholder|localhost|127\.0\.0\.1)/i

function isIgnorableScanPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim()
  if (!normalized) return true
  const lower = normalized.toLowerCase()
  if (IGNORED_PATH_SEGMENTS.some((seg) => lower.includes(seg))) return true
  const base = lower.split('/').pop() || lower
  if (IGNORED_FILE_BASENAMES.has(base)) return true
  if (lower.endsWith('.min.js') || lower.endsWith('.min.css') || lower.endsWith('.map')) return true
  return false
}

/**
 * Classifies a file path if committing it typically leaks secrets or local credentials.
 */
export function isSensitiveFilePath(filePath: string): { reason: string; severity: 'blocking' | 'warning' } | null {
  const normalized = filePath.replace(/\\/g, '/').trim()
  if (!normalized || isIgnorableScanPath(normalized)) return null
  const lower = normalized.toLowerCase()
  const base = lower.split('/').pop() || lower

  if (base === '.env' || base.startsWith('.env.')) {
    if (SAFE_ENV_SUFFIXES.some((sfx) => base.endsWith(sfx))) return null
    return { reason: '环境变量文件 (.env)', severity: 'blocking' }
  }

  if (/\.(?:pem|key|p12|pfx|keystore|jks)$/.test(base) || /^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)$/.test(base)) {
    if (TEST_FILE_RE.test(lower)) return null
    return { reason: '私钥 / 证书文件', severity: 'blocking' }
  }

  if (
    base === '.npmrc' ||
    base === '.pypirc' ||
    base === '.netrc' ||
    base === 'credentials.json' ||
    base === 'secrets.json' ||
    base === 'secrets.yaml' ||
    base === 'secrets.yml' ||
    /service[-_]?account.*\.json$/.test(base)
  ) {
    return { reason: '本地凭据配置文件', severity: 'warning' }
  }

  return null
}

function detectSecretInLine(line: string, filePath: string): { reason: string; severity: 'blocking' | 'warning' } | null {
  if (!line || line.length > 4000) return null
  const isTest = TEST_FILE_RE.test(filePath)

  for (const extra of EXTRA_SECRET_PATTERNS) {
    if (extra.pattern.test(line)) {
      return { reason: `疑似 ${extra.name}`, severity: extra.severity }
    }
  }

  for (const rule of BUILTIN_REDACTION_RULES) {
    if (rule.category !== 'secrets' || !rule.enabled) continue
    const re = new RegExp(rule.pattern.source, rule.pattern.flags.replace('g', ''))
    if (re.test(line)) {
      if (isTest && rule.id === 'bearer-jwt') continue
      return { reason: `疑似 ${rule.name}`, severity: 'blocking' }
    }
  }

  if (!isTest) {
    const m = CREDENTIAL_ASSIGNMENT_RE.exec(line)
    const val = m?.[2]?.trim() || ''
    if (val && !PLACEHOLDER_LITERAL_RE.test(val) && !/\s/.test(val)) {
      return { reason: '疑似硬编码密钥 / 密码字面量', severity: 'warning' }
    }
  }

  return null
}

/**
 * Scans unified `git diff` output (`+` added lines only) for leaked credentials without returning raw secret values.
 */
export function scanDiffTextForSecrets(diffText: string): SensitiveMatchFinding[] {
  if (!diffText) return []
  const findings: SensitiveMatchFinding[] = []
  const seen = new Set<string>()
  let currentFile = ''

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      const m = /^diff --git a\/.+ b\/(.+)$/.exec(rawLine)
      currentFile = m?.[1]?.trim() || ''
      continue
    }
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice('+++ b/'.length).trim()
      continue
    }
    if (!currentFile || isIgnorableScanPath(currentFile)) continue
    if (!rawLine.startsWith('+') || rawLine.startsWith('+++')) continue

    const hit = detectSecretInLine(rawLine.slice(1), currentFile)
    if (!hit) continue
    const key = `${currentFile}::${hit.reason}`
    if (seen.has(key)) continue
    seen.add(key)
    findings.push({ filePath: currentFile, reason: hit.reason, severity: hit.severity })
  }

  return findings
}

/**
 * Scans plain untracked/new file contents for leaked credentials without returning raw secret values.
 */
export function scanFileContentForSecrets(filePath: string, content: string): SensitiveMatchFinding[] {
  if (!content || isIgnorableScanPath(filePath)) return []
  const findings: SensitiveMatchFinding[] = []
  const seen = new Set<string>()

  for (const rawLine of content.split(/\r?\n/)) {
    const hit = detectSecretInLine(rawLine, filePath)
    if (!hit) continue
    const key = `${filePath}::${hit.reason}`
    if (seen.has(key)) continue
    seen.add(key)
    findings.push({ filePath, reason: hit.reason, severity: hit.severity })
  }

  return findings
}

/**
 * Scans Commit Message or Stash Message text for leaked credentials, tokens, private keys, or internal hosts/IPs.
 */
export function scanCommitMessageForSecrets(message: string, targetLabel = 'Commit Message'): SensitiveMatchFinding[] {
  if (!message || !message.trim()) return []
  const findings: SensitiveMatchFinding[] = []
  const seen = new Set<string>()
  const push = (reason: string, severity: 'blocking' | 'warning') => {
    const key = `${targetLabel}::${reason}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ filePath: targetLabel, reason, severity })
  }

  for (const rawLine of message.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.length > 4000) continue
    const isTrailer = GIT_TRAILER_PREFIX_RE.test(line)

    const baseHit = detectSecretInLine(line, targetLabel)
    if (baseHit) {
      push(baseHit.reason, baseHit.severity)
      continue
    }

    if (isTrailer) continue

    const unquotedMatch = UNQUOTED_MESSAGE_CREDENTIAL_RE.exec(line)
    const val = unquotedMatch?.[1]?.trim() || ''
    if (val && !PLACEHOLDER_LITERAL_RE.test(val)) {
      push('提交说明中疑似包含密钥 / 密码字面量', 'warning')
      continue
    }

    for (const rule of BUILTIN_REDACTION_RULES) {
      if (rule.category !== 'network' || !rule.enabled) continue
      const re = new RegExp(rule.pattern.source, rule.pattern.flags.replace('g', ''))
      if (re.test(line)) {
        push(`提交说明中疑似包含${rule.id === 'ipv4-private' ? '内网 IP' : '内网域名'}`, 'warning')
      }
    }
  }

  return findings
}

/**
 * Redact potential secrets before sending code diffs or commit messages to an external LLM for verification.
 */
export function redactSensitiveContentForAi(rawText: string): string {
  if (!rawText) return ''
  let out = rawText
  for (const extra of EXTRA_SECRET_PATTERNS) {
    const globalRe = new RegExp(extra.pattern.source, extra.pattern.flags.includes('g') ? extra.pattern.flags : `${extra.pattern.flags}g`)
    out = out.replace(globalRe, `[REDACTED_${extra.id.toUpperCase()}]`)
  }
  for (const rule of BUILTIN_REDACTION_RULES) {
    if (rule.category !== 'secrets' || !rule.enabled) continue
    const globalRe = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`)
    out = out.replace(globalRe, `[REDACTED_${rule.placeholderPrefix}]`)
  }
  out = out.replace(new RegExp(CREDENTIAL_ASSIGNMENT_RE.source, 'gi'), (full, quote: string, val: string) =>
    PLACEHOLDER_LITERAL_RE.test(val.trim()) ? full : full.replace(`${quote}${val}${quote}`, `${quote}[REDACTED_LITERAL]${quote}`)
  )
  out = out.replace(new RegExp(UNQUOTED_MESSAGE_CREDENTIAL_RE.source, 'gi'), (full, val: string) =>
    PLACEHOLDER_LITERAL_RE.test(val.trim()) ? full : full.replace(val, '[REDACTED_LITERAL]')
  )
  return out
}
