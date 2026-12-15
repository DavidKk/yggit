import type { Locale } from '@/lib/i18n/locales'

export type WorkdeskBatchReasonCode =
  | 'succeeded'
  | 'already_up_to_date'
  | 'conflict_in_progress'
  | 'dirty_worktree'
  | 'diverged_non_ff'
  | 'repo_lock_busy'
  | 'auth_or_remote_missing'
  | 'rate_limited'
  | 'repo_not_found'
  | 'unsupported_task'
  | 'execution_error'

export type WorkdeskBatchOperationKind = 'sync_default_branch' | 'clean_merged_branch' | 'clean_stale_stash'

export type WorkdeskBatchSeverityTier = 1 | 2 | 3

export type WorkdeskBatchItemStatus = 'succeeded' | 'already_up_to_date' | 'skipped' | 'failed'

export interface WorkdeskBatchTargetItem {
  itemId?: string
  repoId: string
  repoAlias?: string
  branch: string
  primaryBranch?: string
  remote?: string
  origin?: string
  requiresCheckout?: boolean
  stateKind?: 'safe' | 'warn' | 'bad'
  conclusion?: string
  stashHash?: string
  stashIndex?: number
  stashSubject?: string
  severityTier?: WorkdeskBatchSeverityTier
}

export interface WorkdeskBatchItemResult {
  itemId?: string
  repoId: string
  repoAlias: string
  branch: string
  remote?: string
  origin?: string
  status: WorkdeskBatchItemStatus
  severityTier?: WorkdeskBatchSeverityTier
  defaultSelected?: boolean
  reasonCode: WorkdeskBatchReasonCode
  reasonMessage: string
  suggestion?: string
  autoIgnored?: boolean
  durationMs: number
}

export interface WorkdeskBatchProgressSnapshot {
  taskId: string
  completed: number
  total: number
  succeeded: number
  unresolved: number
  activeRepos: string[]
  coolingOrigins: Array<{ origin: string; remainingSec: number }>
  succeededItems?: WorkdeskBatchItemResult[]
  unresolvedItems?: WorkdeskBatchItemResult[]
}

export interface WorkdeskBatchExecutionReport {
  taskId: string
  operation: WorkdeskBatchOperationKind
  dryRun: boolean
  concurrency: number
  perOriginConcurrency: number
  staggerMs: number
  total: number
  succeededCount: number
  alreadyUpToDateCount: number
  skippedCount: number
  failedCount: number
  rateLimitedCount: number
  durationMs: number
  interruptedByRateLimit: boolean
  interruptedByAbort?: boolean
  pilotApplied?: boolean
  remainingCount?: number
  remainingRepoIds?: string[]
  cooldownRemainingSec?: number
  succeededItems: WorkdeskBatchItemResult[]
  unresolvedItems: WorkdeskBatchItemResult[]
  summaryText: string
}

export const DEFAULT_BATCH_CONCURRENCY = 3
export const MIN_BATCH_CONCURRENCY = 2
export const MAX_BATCH_CONCURRENCY = 4
export const DEFAULT_PER_ORIGIN_CONCURRENCY = 2
export const DEFAULT_QUEUE_STAGGER_MS = 300

/**
 * Clamp requested queue concurrency to the safe anti-rate-limit window [2, 4].
 */
export function clampBatchConcurrency(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BATCH_CONCURRENCY
  return Math.max(MIN_BATCH_CONCURRENCY, Math.min(MAX_BATCH_CONCURRENCY, Math.trunc(value)))
}

/**
 * Extract a normalized origin host identifier from an HTTPS/HTTP/SSH Git remote URL.
 */
export function parseRemoteOriginHost(remoteUrl?: string): string {
  const trimmed = typeof remoteUrl === 'string' ? remoteUrl.trim() : ''
  if (!trimmed) return 'local'
  if (/^[a-z]+:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return (parsed.hostname || parsed.host || 'local').toLowerCase()
    } catch {
      return 'local'
    }
  }
  const scpMatch = /^(?:[^@/\s]+@)?([^:/\s]+):/.exec(trimmed)
  if (scpMatch?.[1]) {
    return scpMatch[1].toLowerCase()
  }
  return 'local'
}

function resolveBatchSummaryLocale(locale = 'en'): Locale {
  const lower = locale.trim().toLowerCase()
  if (lower === 'cht' || lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'cht'
  if (lower.startsWith('zh')) return 'zh'
  if (lower.startsWith('ja')) return 'ja'
  if (lower.startsWith('ko')) return 'ko'
  if (lower.startsWith('fr')) return 'fr'
  if (lower.startsWith('de')) return 'de'
  if (lower.startsWith('es')) return 'es'
  if (lower.startsWith('ru')) return 'ru'
  if (lower.startsWith('pt')) return 'pt-BR'
  return 'en'
}

interface BatchSummaryCopy {
  empty: (taskId: string) => string
  dryOk: (total: number) => string
  dryPartial: (total: number, ok: number, skipped: number) => string
  execAllOk: (taskId: string, ok: number, total: number, concurrency: number, sec: number) => string
  execPartial: (taskId: string, ok: number, skipped: number) => string
}

const BATCH_SUMMARY_COPY: Record<Locale, BatchSummaryCopy> = {
  en: {
    empty: (t) => `No actionable repositories found for task "${t}".`,
    dryOk: (n) => `Pre-flight check passed: all ${n} repositories are operable (no conflicts or blocking locks).`,
    dryPartial: (n, ok, sk) => `Pre-flight check for ${n} repositories: ${ok} operable, ${sk} skipped due to local state:`,
    execAllOk: (t, ok, n, c, s) => `Queue batch execution finished for "${t}": ${ok} / ${n} repositories succeeded (concurrency ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Queue batch execution finished for "${t}": ${ok} succeeded, ${sk} failed/skipped:`,
  },
  zh: {
    empty: (t) => `工作台任务【${t}】当前没有待处理仓库。`,
    dryOk: (n) => `本地安全预检通过：全部 ${n} 个仓库均可安全操作（无冲突或阻塞锁）。`,
    dryPartial: (n, ok, sk) => `本地安全预检完成（共 ${n} 个仓库）：可安全执行 ${ok} 个，暂不可操作（已拦截跳过） ${sk} 个：`,
    execAllOk: (t, ok, n, c, s) => `已通过安全队列完成任务【${t}】：共成功处理 ${ok} / ${n} 个仓库（并发 ${c}，耗时 ${s}s）。`,
    execPartial: (t, ok, sk) => `已通过安全队列完成任务【${t}】：成功 ${ok} 个，未完成（失败/跳过） ${sk} 个：`,
  },
  cht: {
    empty: (t) => `工作台任務【${t}】目前沒有待處理倉庫。`,
    dryOk: (n) => `本地安全預檢通過：全部 ${n} 個倉庫均可安全操作（無衝突或阻塞鎖）。`,
    dryPartial: (n, ok, sk) => `本地安全預檢完成（共 ${n} 個倉庫）：可安全執行 ${ok} 個，暫不可操作（已攔截跳過） ${sk} 個：`,
    execAllOk: (t, ok, n, c, s) => `已透過安全佇列完成任務【${t}】：共成功處理 ${ok} / ${n} 個倉庫（並發 ${c}，耗時 ${s}s）。`,
    execPartial: (t, ok, sk) => `已透過安全佇列完成任務【${t}】：成功 ${ok} 個，未完成（失敗/跳過） ${sk} 個：`,
  },
  ja: {
    empty: (t) => `Workdesk タスク「${t}」に処理対象のリポジトリはありません。`,
    dryOk: (n) => `事前安全性チェック完了：全 ${n} リポジトリが安全に操作可能です（競合・ロックなし）。`,
    dryPartial: (n, ok, sk) => `事前安全性チェック結果（計 ${n} 件）：操作可能 ${ok} 件、スキップ ${sk} 件：`,
    execAllOk: (t, ok, n, c, s) => `「${t}」のキュー実行が完了しました：${ok} / ${n} リポジトリ成功（並列 ${c}、所要 ${s}s）。`,
    execPartial: (t, ok, sk) => `「${t}」のキュー実行結果：成功 ${ok} 件、未完了（失敗/スキップ） ${sk} 件：`,
  },
  ko: {
    empty: (t) => `Workdesk 작업 "${t}"에 처리할 저장소가 없습니다.`,
    dryOk: (n) => `사전 안전 점검 통과: 모든 ${n}개 저장소가 안전하게 작업 가능합니다.`,
    dryPartial: (n, ok, sk) => `사전 안전 점검 결과(총 ${n}개): 실행 가능 ${ok}개, 건너뜀 ${sk}개:`,
    execAllOk: (t, ok, n, c, s) => `"${t}" 대기열 일괄 실행 완료: ${ok} / ${n}개 저장소 성공(동시성 ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `"${t}" 대기열 실행 완료: 성공 ${ok}개, 실패/건너뜀 ${sk}개:`,
  },
  fr: {
    empty: (t) => `Aucun dépôt à traiter pour la tâche « ${t} ».`,
    dryOk: (n) => `Pré-vérification réussie : les ${n} dépôts sont exploitables en toute sécurité.`,
    dryPartial: (n, ok, sk) => `Pré-vérification sur ${n} dépôts : ${ok} exploitables, ${sk} ignorés :`,
    execAllOk: (t, ok, n, c, s) => `Exécution par file terminée pour « ${t} » : ${ok} / ${n} dépôts réussis (concurrence ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Exécution par file terminée pour « ${t} » : ${ok} réussis, ${sk} en échec/ignorés :`,
  },
  de: {
    empty: (t) => `Keine zu bearbeitenden Repositories für Aufgabe „${t}“ gefunden.`,
    dryOk: (n) => `Vorabprüfung bestanden: Alle ${n} Repositories sind sicher bedienbar.`,
    dryPartial: (n, ok, sk) => `Vorabprüfung für ${n} Repositories: ${ok} bedienbar, ${sk} übersprungen:`,
    execAllOk: (t, ok, n, c, s) => `Warteschlangen-Ausführung für „${t}“ beendet: ${ok} / ${n} Repositories erfolgreich (Parallelität ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Warteschlangen-Ausführung für „${t}“ beendet: ${ok} erfolgreich, ${sk} fehlgeschlagen/übersprungen:`,
  },
  es: {
    empty: (t) => `No se encontraron repositorios pendientes para la tarea "${t}".`,
    dryOk: (n) => `Comprobación previa superada: los ${n} repositorios son operables de forma segura.`,
    dryPartial: (n, ok, sk) => `Comprobación previa (${n} repositorios): ${ok} operables, ${sk} omitidos:`,
    execAllOk: (t, ok, n, c, s) => `Cola completada para "${t}": ${ok} / ${n} repositorios correctos (concurrencia ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Cola completada para "${t}": ${ok} correctos, ${sk} fallidos/omitidos:`,
  },
  ru: {
    empty: (t) => `Для задачи «${t}» нет репозиториев к обработке.`,
    dryOk: (n) => `Предпроверка пройдена: все ${n} репозиториев безопасны для операций.`,
    dryPartial: (n, ok, sk) => `Предпроверка (${n} репозиториев): доступно ${ok}, пропущено ${sk}:`,
    execAllOk: (t, ok, n, c, s) => `Пакетная очередь «${t}» завершена: успешно ${ok} / ${n} (параллельность ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Пакетная очередь «${t}» завершена: успешно ${ok}, не выполнено/пропущено ${sk}:`,
  },
  'pt-BR': {
    empty: (t) => `Nenhum repositório pendente encontrado para a tarefa "${t}".`,
    dryOk: (n) => `Pré-verificação concluída: todos os ${n} repositórios estão seguros para operação.`,
    dryPartial: (n, ok, sk) => `Pré-verificação (${n} repositórios): ${ok} operáveis, ${sk} ignorados:`,
    execAllOk: (t, ok, n, c, s) => `Execução em fila concluída para "${t}": ${ok} / ${n} repositórios com sucesso (concorrência ${c}, ${s}s).`,
    execPartial: (t, ok, sk) => `Execução em fila concluída para "${t}": ${ok} com sucesso, ${sk} falharam/ignorados:`,
  },
}

/**
 * Format a single batch repository outcome line cleanly with a bold cause label.
 */
export function formatBatchItemMarkdownLine(item: { repoAlias: string; branch?: string; reasonMessage?: string; suggestion?: string }): string {
  const projectToken = `\`${item.repoAlias}\``
  const branchToken = item.branch ? ` (\`${item.branch}\`)` : ''
  const reason = (item.reasonMessage || '').trim()
  const suggestion = (item.suggestion || '').trim()
  const colonIdx = reason.indexOf('：')
  const formattedReason = colonIdx > 0 && colonIdx <= 24 ? `**${reason.slice(0, colonIdx)}**：${reason.slice(colonIdx + 1)}` : reason
  const detail = formattedReason ? `${formattedReason}${suggestion ? `（${suggestion}）` : ''}` : suggestion
  return `- ${projectToken}${branchToken}${detail ? ` · ${detail}` : ''}`
}

/**
 * Format a compact end-user summary highlighting succeeded total and concrete blockers across all 10 Yggit locales.
 */
export function formatWorkdeskBatchSummary(report: Omit<WorkdeskBatchExecutionReport, 'summaryText'>, locale = 'zh'): string {
  const copy = BATCH_SUMMARY_COPY[resolveBatchSummaryLocale(locale)]
  const okTotal = report.succeededCount + report.alreadyUpToDateCount
  const unresolvedTotal = report.unresolvedItems.length
  const elapsedSec = Math.max(1, Math.round(report.durationMs / 1000))

  if (report.total === 0) {
    return copy.empty(report.taskId)
  }

  if (report.dryRun) {
    if (unresolvedTotal === 0) {
      if (report.succeededItems.length === 0) return copy.dryOk(report.total)
      const lines = report.succeededItems.map((item) => formatBatchItemMarkdownLine(item))
      return `${copy.dryOk(report.total)}\n${lines.join('\n')}`
    }
    const header = copy.dryPartial(report.total, okTotal, unresolvedTotal)
    const okLines = report.succeededItems.map((item) => formatBatchItemMarkdownLine(item))
    const skippedLines = report.unresolvedItems.map((item) => formatBatchItemMarkdownLine(item))
    return `${header}\n${[...okLines, ...skippedLines].join('\n')}`
  }

  if (unresolvedTotal === 0) {
    const header = copy.execAllOk(report.taskId, okTotal, report.total, report.concurrency, elapsedSec)
    if (report.succeededItems.length === 0) return header
    const lines = report.succeededItems.map((item) => formatBatchItemMarkdownLine(item))
    return `${header}\n${lines.join('\n')}`
  }

  const header = copy.execPartial(report.taskId, okTotal, unresolvedTotal)
  const okLines = report.succeededItems.map((item) => formatBatchItemMarkdownLine(item))
  const unresolvedLines = report.unresolvedItems.map((item) => formatBatchItemMarkdownLine(item))
  return `${header}\n${[...okLines, ...unresolvedLines].join('\n')}`
}
