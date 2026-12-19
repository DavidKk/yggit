import { localizeWorkdeskSummary } from '@/components/workdesk/workdesk-detail-helpers'
import { type AgentReference, quoteToAgent, quoteWorkdeskTaskToAgent } from '@/lib/agent/agent-quote'
import { resolveApprovalCopyLocale } from '@/lib/agent/approval-summary-copy'
import { type MessageKey, translateByLocale } from '@/lib/i18n'
import type { Locale } from '@/lib/i18n/locales'
import { resolveLocalizedPresetWatchCopy, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { isWorkdeskBatchCapableTask } from '@/lib/workdesk/task-registry'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

interface SendWorkdeskTaskToAgentParams {
  card: WorkCard
  cardTitle: string
  locale: string
  matchedAgentTask?: WorkdeskAgentTask
  target?: WorkItem
  getCrAnalysis: (cardId: string, item: WorkItem, locale: string) => { cause: string; risk: string; solution: string }
}

const CARD_QUOTE_QUEUE_TEMPLATES: Record<Locale, (title: string, id: string, scope: string) => string> = {
  en: (title, id, scope) =>
    `Please analyze and process Workdesk task [${title}] (taskId: ${id}, scope: ${scope}) via bounded concurrent queue execution (2-4 concurrency, <=2 per remote host). Safely skip any conflict-in-progress, checked-out, or unsafe dirty repositories without destructive reset/checkout --, then summarize succeeded count and failed/skipped projects with concrete reasons.`,
  zh: (title, id, scope) =>
    `请协助分析并分批安全处理工作台任务【${title}】（taskId: ${id}，涉及 ${scope}），使用安全队列批处理（并发 2~4、同源防风控）弹出确认清单并执行；遇到解冲突中、当前检出或不可切换现场自动跳过，严禁 reset/checkout -- 等破坏性操作，完成后汇总成功数量以及具体失败/跳过项目和原因。`,
  cht: (title, id, scope) =>
    `請協助分析並分批安全處理工作台任務【${title}】（taskId: ${id}，涉及 ${scope}），使用安全佇列批次處理（並發 2~4、同源防風控）彈出確認清單並執行；遇到解衝突中、目前檢出或不可切換現場自動跳過，嚴禁 reset/checkout -- 等破壞性操作，完成後彙總成功數量以及具體失敗/跳過項目與原因。`,
  ja: (title, id, scope) =>
    `Workdesk タスク「${title}」（taskId: ${id}、対象: ${scope}）を分析し、安全バッチキュー（並列 2〜4、同一ホスト <=2）で一括処理してください。競合解消中や危険な変更があるリポジトリは reset/checkout -- を実行せずスキップし、成功件数と失敗/スキップ項目・理由のみ要約してください。`,
  ko: (title, id, scope) =>
    `Workdesk 작업 [${title}] (taskId: ${id}, 범위: ${scope})을 분석해 안전 배치 큐(동시성 2~4, 동일 호스트 <=2)로 일괄 처리해 주세요. 충돌 해결 중이거나 안전하지 않은 저장소는 reset/checkout -- 없이 건너뛰고 성공 수와 실패/건너뛴 항목 및 이유만 요약해 주세요.`,
  fr: (title, id, scope) =>
    `Analysez et traitez la tâche Workdesk [${title}] (taskId : ${id}, portée : ${scope}) via une file d'exécution concurrente sécurisée (concurrence 2-4, <=2 par origine). Ignorez sans reset/checkout -- les dépôts en conflit ou sales, puis résumez le total réussi et les dépôts échoués/ignorés avec leur motif.`,
  de: (title, id, scope) =>
    `Bitte analysieren und bearbeiten Sie die Workdesk-Aufgabe [${title}] (taskId: ${id}, Umfang: ${scope}) über die sichere Batch-Warteschlange (Parallelität 2-4, <=2 pro Origin). Überspringen Sie Repositories mit Konflikten/ungesicherten Änderungen ohne reset/checkout -- und fassen Sie erfolgreiche Anzahl sowie fehlgeschlagene/übersprungene Projekte mit Begründung zusammen.`,
  es: (title, id, scope) =>
    `Analiza y procesa la tarea de Workdesk [${title}] (taskId: ${id}, alcance: ${scope}) mediante cola por lotes segura (concurrencia 2-4, <=2 por origen). Omite sin ejecutar reset/checkout -- los repositorios con conflictos o cambios sucios, y resume el total correcto junto con los fallidos/omitidos y sus motivos.`,
  ru: (title, id, scope) =>
    `Проанализируйте и безопасно обработайте задачу Workdesk [${title}] (taskId: ${id}, охват: ${scope}) через безопасную пакетную очередь (параллельность 2–4, <=2 на источник). Пропустите репозитории с конфликтами или незафиксированными правками без reset/checkout -- и кратко перечислите число успешных и причины пропусков/ошибок.`,
  'pt-BR': (title, id, scope) =>
    `Analise e processe a tarefa Workdesk [${title}] (taskId: ${id}, escopo: ${scope}) via fila em lote segura (concorrência 2-4, <=2 por origem). Pule sem executar reset/checkout -- os repositórios em conflito ou com alterações pendentes e resuma o total concluído e os itens que falharam/foram ignorados com o motivo.`,
}

const CARD_QUOTE_INSPECT_TEMPLATES: Record<Locale, (title: string, id: string, scope: string) => string> = {
  en: (title, id, scope) => `Please inspect and assist with Workdesk task [${title}] (taskId: ${id}, scope: ${scope}).`,
  zh: (title, id, scope) => `请协助分析并处理工作台任务【${title}】（taskId: ${id}，涉及 ${scope}）。`,
  cht: (title, id, scope) => `請協助分析並處理工作台任務【${title}】（taskId: ${id}，涉及 ${scope}）。`,
  ja: (title, id, scope) => `Workdesk タスク「${title}」（taskId: ${id}、対象: ${scope}）を確認・支援してください。`,
  ko: (title, id, scope) => `Workdesk 작업 [${title}] (taskId: ${id}, 범위: ${scope})을 확인하고 도와주세요.`,
  fr: (title, id, scope) => `Veuillez examiner et aider sur la tâche Workdesk [${title}] (taskId : ${id}, portée : ${scope}).`,
  de: (title, id, scope) => `Bitte prüfen und unterstützen Sie bei der Workdesk-Aufgabe [${title}] (taskId: ${id}, Umfang: ${scope}).`,
  es: (title, id, scope) => `Por favor revisa y ayuda con la tarea de Workdesk [${title}] (taskId: ${id}, alcance: ${scope}).`,
  ru: (title, id, scope) => `Проверьте и помогите с задачей Workdesk [${title}] (taskId: ${id}, охват: ${scope}).`,
  'pt-BR': (title, id, scope) => `Analise e ajude com a tarefa Workdesk [${title}] (taskId: ${id}, escopo: ${scope}).`,
}

const CARD_WATCH_QUOTE_TEMPLATES: Record<Locale, (title: string, rule: string, scope: string) => string> = {
  en: (title, rule, scope) => `Please inspect and evaluate Workdesk watch task [${title}]:\n- Watch rule: ${rule}\n- Scope: ${scope}`,
  zh: (title, rule, scope) => `请协助检查并评估工作台关注任务【${title}】：\n- 关注规则：${rule}\n- 适用范围：${scope}`,
  cht: (title, rule, scope) => `請協助檢查並評估工作台關注任務【${title}】：\n- 關注規則：${rule}\n- 適用範圍：${scope}`,
  ja: (title, rule, scope) => `Workdesk ウォッチタスク「${title}」を確認・評価してください:\n- 監視ルール: ${rule}\n- 対象範囲: ${scope}`,
  ko: (title, rule, scope) => `Workdesk 감시 작업 [${title}]을 검토하고 평가해 주세요:\n- 감시 규칙: ${rule}\n- 적용 범위: ${scope}`,
  fr: (title, rule, scope) => `Veuillez inspecter et évaluer la tâche de surveillance Workdesk [${title}] :\n- Règle : ${rule}\n- Portée : ${scope}`,
  de: (title, rule, scope) => `Bitte prüfen und bewerten Sie die Workdesk-Überwachungsaufgabe [${title}]:\n- Regel: ${rule}\n- Bereich: ${scope}`,
  es: (title, rule, scope) => `Revisa y evalúa la tarea de vigilancia de Workdesk [${title}]:\n- Regla: ${rule}\n- Alcance: ${scope}`,
  ru: (title, rule, scope) => `Проверьте и оцените задачу отслеживания Workdesk [${title}]:\n- Правило: ${rule}\n- Область: ${scope}`,
  'pt-BR': (title, rule, scope) => `Inspecione e avalie a tarefa de monitoramento do Workdesk [${title}]:\n- Regra: ${rule}\n- Escopo: ${scope}`,
}

/**
 * Dispatch a board card or task set header quote to Yggi Agent with structured queue instructions when supported across all 10 locales.
 */
export function dispatchWorkdeskCardQuote(params: { card: WorkCard; cardTitle: string; locale?: string }) {
  const { card, cardTitle, locale = 'zh' } = params
  const resolvedLocale = resolveApprovalCopyLocale(locale)
  const supportsQueueBatch = isWorkdeskBatchCapableTask(card.id)
  const prompt = supportsQueueBatch
    ? CARD_QUOTE_QUEUE_TEMPLATES[resolvedLocale](cardTitle, card.id, card.scope)
    : CARD_QUOTE_INSPECT_TEMPLATES[resolvedLocale](cardTitle, card.id, card.scope)

  quoteWorkdeskTaskToAgent({
    title: cardTitle,
    taskId: card.id,
    scope: card.scope,
    prompt,
  })
}

/**
 * Builds a structured AgentReference payload for a single Workdesk finding item.
 */
export function buildWorkdeskItemReference(params: {
  card: WorkCard
  cardTitle: string
  locale: string
  target: WorkItem
  getCrAnalysis: (cardId: string, item: WorkItem, locale: string) => { cause: string; risk: string; solution: string }
  includeBranchInTitle?: boolean
}): AgentReference {
  const { card, cardTitle, locale, target, getCrAnalysis, includeBranchInTitle = false } = params
  const cr = getCrAnalysis(card.id, target, locale)
  const isZh = locale === 'zh' || locale === 'cht' || locale.startsWith('zh-') || locale.startsWith('zh_')
  const isEn = !isZh
  const localizer = (key: MessageKey, params?: Record<string, string | number>) => translateByLocale(locale, key, params)
  const localizedSummary = localizeWorkdeskSummary(target.summary, localizer)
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
${extraLines ? `${extraLines}\n` : ''}- Problem description: ${localizedSummary}
- Root cause: ${cr.cause}
- Potential risk: ${cr.risk}
- Recommended solution:
${cr.solution}

Please refer to the recommended solution above to assist with execution or automated handling of this task.`
    : `请协助处理工作台任务【${cardTitle}】：
- 目标项目: ${target.repoAlias || target.repoId}
- 目标分支: ${target.name}
${extraLines ? `${extraLines}\n` : ''}- 问题描述: ${localizedSummary}
- 产生原因: ${cr.cause}
- 潜在风险: ${cr.risk}
- 推荐解决方案:
${cr.solution}

请参考上述推荐解决方案，协助执行或自动化处理此任务。`

  const branchSuffix = includeBranchInTitle && target.name ? ` · ${target.name}` : ''
  const refTitle = target.repoAlias ? `${cardTitle} · ${target.repoAlias}${branchSuffix}` : includeBranchInTitle && target.name ? `${cardTitle} · ${target.name}` : cardTitle

  return {
    title: refTitle,
    kind: 'task',
    prompt,
    context: prompt,
    taskId: card.id,
    itemId: target.id,
    repoId: target.repoId,
    repoAlias: target.repoAlias,
    branch: target.name,
    summary: localizedSummary,
    solution: cr.solution,
  }
}

/**
 * Formats workdesk item/watch context and dispatches it into the agent quote store.
 */
export function dispatchWorkdeskTaskToAgent({ card, cardTitle, locale, matchedAgentTask, target, getCrAnalysis }: SendWorkdeskTaskToAgentParams) {
  if (!target && matchedAgentTask) {
    const resolvedLocale = resolveApprovalCopyLocale(locale)
    const localizedTask = resolveLocalizedPresetWatchCopy(matchedAgentTask, (key) => translateByLocale(resolvedLocale, key as MessageKey))
    const displayTitle = localizedTask.title || cardTitle
    const ruleText = localizedTask.instruction || localizedTask.description || displayTitle
    quoteWorkdeskTaskToAgent({
      title: displayTitle,
      taskId: card.id,
      scope: card.scope,
      prompt: CARD_WATCH_QUOTE_TEMPLATES[resolvedLocale](displayTitle, ruleText, card.scope),
    })
    return
  }
  if (!target) return

  const ref = buildWorkdeskItemReference({ card, cardTitle, locale, target, getCrAnalysis })
  quoteToAgent(ref, { mode: 'append' })
}

/**
 * Dispatches multiple selected Workdesk items as cumulative Agent references for targeted batch processing.
 */
export function dispatchWorkdeskItemsToAgent(params: {
  card: WorkCard
  cardTitle: string
  locale: string
  items: WorkItem[]
  getCrAnalysis: (cardId: string, item: WorkItem, locale: string) => { cause: string; risk: string; solution: string }
}) {
  const { card, cardTitle, locale, items, getCrAnalysis } = params
  if (items.length === 0) return
  if (items.length === 1) {
    dispatchWorkdeskTaskToAgent({ card, cardTitle, locale, target: items[0], getCrAnalysis })
    return
  }
  const refs = items.map((target) => buildWorkdeskItemReference({ card, cardTitle, locale, target, getCrAnalysis, includeBranchInTitle: true }))
  quoteToAgent(refs, { mode: 'append' })
}
