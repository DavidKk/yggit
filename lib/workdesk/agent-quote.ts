import { quoteWorkdeskTaskToAgent } from '@/lib/agent/agent-quote'
import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

interface SendWorkdeskTaskToAgentParams {
  card: WorkCard
  cardTitle: string
  locale: string
  matchedAgentTask?: WorkdeskAgentTask
  target?: WorkItem
  getCrAnalysis: (cardId: string, item: WorkItem, locale: string) => { cause: string; risk: string; solution: string }
}

/**
 * Formats workdesk item/watch context and dispatches it into the agent quote store.
 */
export function dispatchWorkdeskTaskToAgent({ card, cardTitle, locale, matchedAgentTask, target, getCrAnalysis }: SendWorkdeskTaskToAgentParams) {
  if (!target && matchedAgentTask) {
    quoteWorkdeskTaskToAgent({
      title: cardTitle,
      taskId: card.id,
      scope: card.scope,
      prompt: `请协助检查并评估工作台关注任务【${cardTitle}】：\n- 关注规则：${matchedAgentTask.instruction}\n- 适用范围：${card.scope}`,
    })
    return
  }
  if (!target) return

  const cr = getCrAnalysis(card.id, target, locale)
  const isEn = locale.startsWith('en')
  const targetBranchMeta = typeof target.meta?.targetBranch === 'string' ? target.meta.targetBranch : ''
  const snippetMeta = typeof target.meta?.codeSnippet === 'string' ? target.meta.codeSnippet : ''
  const extraLines = [
    targetBranchMeta ? `${isEn ? '- Compared branch' : '- 对比分支'}: ${targetBranchMeta}` : '',
    target.commit ? `${isEn ? '- Commit' : '- 关联提交'}: ${target.commit}` : '',
    target.paths?.length ? `${isEn ? '- Affected files' : '- 涉事文件'}: ${target.paths.join(', ')}` : '',
    snippetMeta ? `${isEn ? '- Code snippet' : '- 涉事代码片段'}:\n${snippetMeta}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const prompt = isEn
    ? `Please assist in resolving workdesk task [${cardTitle}]:
- Target project: ${target.repoAlias || target.repoId}
- Target branch: ${target.name}
${extraLines ? `${extraLines}\n` : ''}- Problem description: ${target.summary}
- Root cause: ${cr.cause}
- Potential risk: ${cr.risk}
- Recommended solution:
${cr.solution}

Please refer to the recommended solution above to assist with execution or automated handling of this task.`
    : `请协助处理工作台任务【${cardTitle}】：
- 目标项目: ${target.repoAlias || target.repoId}
- 目标分支: ${target.name}
${extraLines ? `${extraLines}\n` : ''}- 问题描述: ${target.summary}
- 产生原因: ${cr.cause}
- 潜在风险: ${cr.risk}
- 推荐解决方案:
${cr.solution}

请参考上述推荐解决方案，协助执行或自动化处理此任务。`

  const refTitle = target.repoAlias ? `${cardTitle} · ${target.repoAlias}` : cardTitle

  quoteWorkdeskTaskToAgent({
    title: refTitle,
    prompt,
    taskId: card.id,
    itemId: target.id,
    repoId: target.repoId,
    repoAlias: target.repoAlias,
    branch: target.name,
    summary: target.summary,
    solution: cr.solution,
  })
}
