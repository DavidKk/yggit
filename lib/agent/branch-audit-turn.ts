import type { GitDriverMode } from '@/lib/git/driver'

import { BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit, validBranchAuditInput } from './branch-audit-capability'
import { resolveBranchAuditArguments } from './branch-audit-report'
import { branchAuditRepoKey, planBranchAudit } from './page-capabilities'
import type { projectTurnTools } from './project-turn-tools'
import type { ToolExecutionResponse } from './tools'
import type { AgentChatMessage, AgentPersistedSuggestionCard } from './types'

export function createBranchAuditTurn(mode: GitDriverMode, session: ReturnType<typeof projectTurnTools>, isCli: boolean) {
  let card: AgentPersistedSuggestionCard | undefined
  const repoKey = branchAuditRepoKey(mode, session.repo)

  async function prepare(
    toolName: string,
    input: Record<string, unknown>,
    history: AgentChatMessage[],
    allowed: ReadonlySet<string>,
    navigated: boolean
  ): Promise<{ parsedArgs: Record<string, unknown>; pageResult?: ToolExecutionResponse }> {
    if (toolName !== BRANCH_AUDIT_TOOL_NAME) return { parsedArgs: input }
    const args = session.hasBranchAudit && input.projectId === undefined ? resolveBranchAuditArguments(input, history, repoKey) : input
    const needsPage = !isCli && !navigated && (!session.hasBranchAudit || args.projectId !== undefined || (mode === 'edge' && requiresLocalBranchAudit(args)))
    if (!needsPage) return { parsedArgs: args }
    if (!allowed.has(toolName)) return { parsedArgs: args, pageResult: { ok: false, result: 'This capability is unavailable in the current session.' } }
    const result = await planBranchAudit({ args, history, mode, repo: session.repo, hasLiveTool: session.hasBranchAudit })
    if ('liveArgs' in result) return { parsedArgs: result.liveArgs }
    if (result.card && card) {
      return { parsedArgs: args, pageResult: { ok: false, result: { status: 'another_page_action_pending' } } }
    }
    if (result.card) card = result.card
    return { parsedArgs: args, pageResult: result.response }
  }

  const validate = (toolName: string, args: Record<string, unknown>) => toolName !== BRANCH_AUDIT_TOOL_NAME || validBranchAuditInput(args)
  return { getCard: () => card, prepare, repoKey, validate }
}
