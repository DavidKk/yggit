import { isFallbackAssistantMessage, isStallPlaceholderReply, localizeAgentError, resolveFallbackAssistantContent, translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { resolveFinalAgentReplyText } from '@/lib/agent/branch-reply-helper'

describe('agent-reply-fallback: error localization and non-empty fallback content', () => {
  it('localizes auth, timeout, network, CLI, rate-limit, and server errors across locales idempotently', () => {
    const tZh = translateForLocale('zh')
    const tEn = translateForLocale('en')
    const tKo = translateForLocale('ko')

    const authZh = localizeAgentError('Missing Authorization header', tZh)
    expect(authZh).toContain('鉴权失败')
    expect(authZh).not.toBe('Missing Authorization header')
    expect(localizeAgentError(authZh, tZh)).toBe(authZh)

    expect(localizeAgentError('Missing Authorization header', tEn)).toContain('Authentication failed')
    expect(localizeAgentError('Missing Authorization header', tKo)).toContain('인증 실패')

    const abortErr = new Error('The operation was aborted')
    abortErr.name = 'AbortError'
    expect(localizeAgentError(abortErr, tZh)).toContain('请求超时')
    expect(localizeAgentError('HTTP 429 rate limit exceeded', tZh)).toContain('429')
    expect(localizeAgentError('Failed to fetch', tZh)).toContain('无法连接')
    expect(localizeAgentError('Process exited with code 1', tZh)).toContain('CLI')
    expect(localizeAgentError('HTTP 502 bad gateway', tZh)).toContain('内部错误')

    const blockedZh = localizeAgentError('Access to private or reserved IP address is blocked', tZh)
    expect(blockedZh).toContain('私有、回环或保留内网地址')
    expect(localizeAgentError(blockedZh, tZh)).toBe(blockedZh)
    expect(localizeAgentError('Access to private or reserved IP address is blocked', tEn)).toContain('SSRF policy')
    expect(localizeAgentError('Access to private or reserved IP address is blocked', tKo)).toContain('사설·루프백')
    expect(localizeAgentError('Outbound request cannot target the application server itself', tZh)).toContain('应用服务器自身端口')
    expect(localizeAgentError('Invalid outbound URL', tZh)).toContain('URL 无效')
  })

  it('produces non-empty tool digest when max tool rounds end with raw tool_code output', () => {
    const tZh = translateForLocale('zh')
    const reply = resolveFallbackAssistantContent(
      {
        rawContent: '```tool_code\n{"name":"yggit_audit_stashes","arguments":{"minAgeDays":10}}\n```',
        hitToolLimit: true,
        toolExecutions: [
          {
            name: 'yggit_audit_stashes',
            ok: true,
            outputPreview: JSON.stringify({
              total: 41,
              matching: 27,
              returned: 2,
              items: [
                { id: 'stash@{14}', subject: 'wip F8 cloudfront signed cookie' },
                { id: 'stash@{15}', subject: 'layout_dependency_files' },
              ],
            }),
          },
        ],
      },
      tZh
    )

    expect(reply).toContain('已完成 1 次工具调用')
    expect(reply).toContain('yggit_audit_stashes')
    expect(reply).toContain('成功')
    expect(reply).toContain('total=41')
    expect(reply).toContain('stash@{14}')
  })

  it('produces non-empty fallback text for unparseable tool output, empty reply, and cancellation', () => {
    const tZh = translateForLocale('zh')
    const tEn = translateForLocale('en')

    const unparsed = resolveFallbackAssistantContent({ rawContent: '```tool_code\n{bad json\n```', toolExecutions: [] }, tZh)
    expect(unparsed).toContain('无法解析')
    expect(unparsed).toContain('{bad json')

    const empty = resolveFallbackAssistantContent({ rawContent: '   ', toolExecutions: [] }, tZh)
    expect(empty).toContain('模型本次未返回任何有效内容')

    const aborted = resolveFallbackAssistantContent({ aborted: true, toolExecutions: [] }, tEn)
    expect(aborted).toContain('interrupted or timed out')

    expect(isFallbackAssistantMessage(empty)).toBe(true)
    expect(isFallbackAssistantMessage(aborted)).toBe(true)
    expect(isFallbackAssistantMessage('')).toBe(true)
    expect(isFallbackAssistantMessage('Normal summarized answer about 3 stashes.')).toBe(false)

    // Clipped partial JSON from large tool results never leaks raw JSON fragments in fallback digests
    const clippedFallback = resolveFallbackAssistantContent(
      {
        rawContent: '',
        toolExecutions: [
          {
            name: 'yggit_audit_stashes',
            ok: true,
            outputPreview: '{"ok":true,"referenceDate":"2026-12-03","total":41,"matching":40,"returned":40,"items":[{"id":"stash@{1}"',
          },
        ],
      },
      tZh
    )
    expect(clippedFallback).toContain('total=41, matching=40, returned=40')
    expect(clippedFallback).not.toContain('"ok":true')
  })

  it('detects dead-end wait placeholders and converts them to actionable retry-later copy without ellipsis', () => {
    const tZh = translateForLocale('zh')

    expect(isStallPlaceholderReply('抱歉，我遇到了问题。请稍候...')).toBe(true)
    expect(isStallPlaceholderReply('Hang on, please wait...')).toBe(true)
    expect(isStallPlaceholderReply('抱歉，我遇到了问题，暂时未能继续处理，请稍后再试。')).toBe(false)
    expect(isStallPlaceholderReply('RELEASE 分支不存在，请确认具体分支名称。')).toBe(false)

    const finalized = resolveFinalAgentReplyText({
      rawContent: '抱歉，我遇到了问题。请稍候...',
      hasDeferredApproval: false,
      deferredProse: '',
      latestAuditedStashes: [],
      latestBranchReport: null,
      toolExecutions: [],
      hitLoopGuard: false,
      t: tZh,
    })

    expect(finalized.isFallbackReply).toBe(true)
    expect(finalized.cleanedContent).toContain('请稍后再试')
    expect(finalized.cleanedContent).not.toContain('...')
    expect(isFallbackAssistantMessage(finalized.cleanedContent)).toBe(true)
  })
})
