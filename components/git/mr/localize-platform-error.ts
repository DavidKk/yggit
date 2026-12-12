import { localizeAgentError, type TranslateFn } from '@/lib/agent/agent-reply-fallback'

/**
 * Translate server-returned technical/platform API/OAuth/SSRF error strings into localized user-facing copy.
 */
export function localizePlatformError(error: unknown, t: TranslateFn, fallbackKey: 'git.mr.errGeneric' | 'git.mr.errStartOAuthFailed' = 'git.mr.errGeneric'): string {
  const raw = (error instanceof Error ? error.message : typeof error === 'string' ? error : '').trim()
  if (!raw) return t(fallbackKey)

  if (/private or reserved|loopback hostnames|internal\/private hostnames|internal or local hostnames|cloud metadata|metadata host is blocked/i.test(raw)) {
    return t('gitAgent.agentErrPrivateNetworkBlocked')
  }
  if (/unknown client|no client authentication|unsupported authentication method|invalid_client/i.test(raw)) {
    return t('git.mr.errOAuthInvalidClient')
  }
  if (/oauth session expired|invalid state/i.test(raw)) {
    return t('git.mr.errOAuthExpired')
  }
  if (/missing authorization code/i.test(raw)) {
    return t('git.mr.errOAuthMissingCode')
  }
  if (/access_denied|user denied/i.test(raw)) {
    return t('git.mr.errOAuthDenied')
  }
  if (/token exchange (?:request )?failed/i.test(raw)) {
    return t('git.mr.errOAuthTokenExchange')
  }
  if (/failed to initiate oauth|failed to start oauth|unsupported oauth/i.test(raw)) {
    return t('git.mr.errStartOAuthFailed')
  }
  if (/填写\s*access\s*token|token.*required/i.test(raw)) {
    return t('git.mr.errTokenRequired')
  }
  if (/以\s*https:\/\/\s*开头|must start with https/i.test(raw)) {
    return t('git.mr.errHttpsRequired')
  }
  if (/platform api cooldown|rate limit exceeded|\b429\b|（429）/i.test(raw)) {
    return t('gitAgent.agentErrRateLimit')
  }
  if (/\b5\d\d\b|（5\d\d）/i.test(raw)) {
    return t('gitAgent.agentErrServer')
  }
  if (/insufficient_write_scope/i.test(raw)) {
    return t('git.mr.errInsufficientWriteScope')
  }
  if (/line_code|position.*invalid|must exist in the diff|not part of the diff|could not be resolved/i.test(raw)) {
    return t('git.mr.errInvalidLinePosition')
  }
  if (/access forbidden|insufficient_scope|\b403\b|（403）/i.test(raw)) {
    return t('git.mr.errForbidden')
  }
  if (/resource not found|\b404\b|（404）/i.test(raw)) {
    return t('git.mr.errNotFound')
  }
  if (/authentication rejected|authorization failed|授权失败|\b401\b|（401）/i.test(raw)) {
    return t('git.mr.errAuth')
  }
  if (/failed to load pr\/mr list|failed to list merge requests/i.test(raw)) {
    return t('git.mr.errGeneric')
  }

  return localizeAgentError(raw, t, { defaultFallback: t(fallbackKey) })
}
