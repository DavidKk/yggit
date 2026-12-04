import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { AgentPermissionMode, AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import type { RedactionOptions } from '@/lib/agent/redact/types'
import type { AgentChatMessage, EphemeralAgentConfig } from '@/lib/agent/types'
import { isLocale, LOCALE_COOKIE_KEY } from '@/lib/i18n/locales'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { startServerAgentRun } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/agent/runs', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  try {
    const body = (await request.json()) as {
      projectKey?: string
      messages?: AgentChatMessage[]
      assistantMsgId?: string
      config?: EphemeralAgentConfig
      profileId?: string
      repo?: string
      branch?: string
      redactionOptions?: RedactionOptions
      extraSystemPrompt?: string
      permissionMode?: AgentPermissionMode
      permissionConfig?: AgentRuntimePermissionConfig
      sessionId?: string
      runId?: string
      steer?: boolean
    }

    const projectKey = typeof body.projectKey === 'string' ? body.projectKey.trim() : ''
    if (!projectKey || !Array.isArray(body.messages) || !body.assistantMsgId || !body.config) {
      return apiBadRequest('projectKey, messages, assistantMsgId, and config are required')
    }

    const cookieHeader = request.headers.get('cookie') || ''
    const cookieLocaleMatch = cookieHeader.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE_KEY.replace('.', '\\.')}=([^;]+)`))
    const cookieLocale = cookieLocaleMatch ? decodeURIComponent(cookieLocaleMatch[1]) : undefined
    const resolvedLocale = cookieLocale && isLocale(cookieLocale) ? cookieLocale : undefined

    const { runId, thread } = startServerAgentRun({
      projectKey,
      messages: body.messages,
      assistantMsgId: body.assistantMsgId,
      config: body.config,
      profileId: body.profileId,
      repo: body.repo,
      branch: body.branch,
      redactionOptions: body.redactionOptions,
      extraSystemPrompt: body.extraSystemPrompt,
      permissionMode: body.permissionMode,
      permissionConfig: body.permissionConfig,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      runId: typeof body.runId === 'string' ? body.runId : undefined,
      steer: body.steer === true,
      locale: resolvedLocale,
    })

    return apiOk({ runId, thread })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to start background run'
    if (msg.includes('already active')) {
      return NextResponse.json({ ok: false, error: { code: 'CONFLICT', message: msg } }, { status: 409 })
    }
    return apiBadRequest(msg)
  }
})
