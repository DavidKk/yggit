import crypto from 'node:crypto'

import type { assessTransactionBatch } from '@/lib/agent/permissions'
import type { AgentChatMessage, AgentToolCall } from '@/lib/agent/types'

import { patchThreadActiveRunRecord } from './run-manager-concurrent'
import type { LocalAgentPendingApproval, LocalServerAgentThread } from './run-store'

type AssessedBatch = ReturnType<typeof assessTransactionBatch>

export interface PreparedBatchCall {
  tc: AgentToolCall
  parsedArgs: Record<string, unknown>
}

export interface PendingApprovalWaiter {
  approvalId: string
  resolve: (decision: boolean) => void
}

/**
 * Formats tool error messages when a batch contains blocked or policy-denied tools.
 */
export function buildBlockedBatchToolMessages(preparedCalls: PreparedBatchCall[], batch: AssessedBatch): AgentChatMessage[] {
  const denied = batch.deniedItem
  const errorText = denied
    ? denied.risk === 'blocked'
      ? denied.summary
      : `Transaction aborted before step 1: "${denied.tool}" (${denied.category}) is denied by Agent permission policy.`
    : 'Transaction aborted by Agent permission policy.'

  return preparedCalls.map(({ tc }) => ({
    id: `tool_${tc.id}_${Date.now()}`,
    role: 'tool',
    content: JSON.stringify({ ok: false, blocked: true, error: errorText }),
    tool_call_id: tc.id,
    createdAt: Date.now(),
  }))
}

/**
 * Suspends a run while waiting for interactive batch approval from the user.
 */
export async function requestServerBatchApproval(params: {
  batch: AssessedBatch
  preparedCalls: PreparedBatchCall[]
  signal: AbortSignal
  assistantMsgId: string
  pendingApprovals: Map<string, PendingApprovalWaiter>
  commitThread: (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => void
}): Promise<boolean> {
  const { batch, preparedCalls, signal, assistantMsgId, pendingApprovals, commitThread } = params
  if (signal.aborted) throw new Error('Run cancelled by user')

  const approvalId = crypto.randomUUID()
  const primaryItem = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
  const pendingApproval: LocalAgentPendingApproval = {
    id: approvalId,
    tool: primaryItem?.tool ?? preparedCalls[0]?.tc.function.name ?? 'batch',
    args: primaryItem?.args ?? preparedCalls[0]?.parsedArgs ?? {},
    commandPreview: batch.commandPreview,
    risk: batch.highestRisk,
    scope: batch.effectiveScope,
    category: primaryItem?.category,
    summary: batch.summary,
    steps: batch.items.map((item) => ({
      tool: item.tool,
      commandPreview: item.commandPreview,
      risk: item.risk,
      scope: item.scope,
      category: item.category,
      decision: item.decision,
      summary: item.summary,
    })),
    createdAt: Date.now(),
  }

  commitThread(
    (prev) =>
      patchThreadActiveRunRecord(prev, assistantMsgId, (rec) => ({
        ...rec,
        status: 'awaiting_approval',
        pendingApproval,
        updatedAt: Date.now(),
      })),
    { forceDisk: true }
  )

  const approved = await new Promise<boolean>((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    const onAbort = () => {
      pendingApprovals.delete(assistantMsgId)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    pendingApprovals.set(assistantMsgId, {
      approvalId,
      resolve: (decision: boolean) => {
        signal.removeEventListener('abort', onAbort)
        resolve(decision)
      },
    })
  })

  if (signal.aborted) throw new Error('Run cancelled by user')
  commitThread(
    (prev) =>
      patchThreadActiveRunRecord(prev, assistantMsgId, (rec) => ({
        ...rec,
        status: 'running',
        pendingApproval: null,
        updatedAt: Date.now(),
      })),
    { forceDisk: true }
  )

  return approved
}
