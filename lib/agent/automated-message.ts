import type { AgentChatMessage } from './types'

/** Fixed dedicated Session ID isolating all Workdesk background automation from user conversations. */
export const WORKDESK_AUTOMATION_SESSION_ID = 'sess_workdesk_auto'

export function isWorkdeskAutomationSessionId(sessionId?: string | null): boolean {
  return (sessionId || '').trim() === WORKDESK_AUTOMATION_SESSION_ID
}

export type AutomatedMessageCandidate = Pick<AgentChatMessage, 'id'> & Partial<Pick<AgentChatMessage, 'messageSource' | 'approvalCard'>>

/**
 * Checks whether a chat timeline entry originated from Workdesk background automation
 * rather than a conversational Agent reply, including legacy persisted `auto_*` receipts.
 */
export function isAutomatedWorkdeskMessage(msg?: AutomatedMessageCandidate | null): boolean {
  if (!msg) return false
  return msg.messageSource === 'workdesk_auto' || msg.id.startsWith('auto_') || Boolean(msg.approvalCard?.approval?.id?.startsWith('auto_app_'))
}
