import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

type MemoryLocaleSubset = Pick<
  GitAgentMessages,
  | 'toolStatusScanWorkdesk'
  | 'toolStatusMemoryRecall'
  | 'continuousStreamLabel'
  | 'continuousStreamTooltip'
  | 'continuousStreamActiveHint'
  | 'memoryPatternsTitle'
  | 'memoryPatternsDesc'
  | 'memoryPatternsEmpty'
  | 'memoryPromoteSkillBtn'
  | 'memoryPromotedBadge'
  | 'memoryDeleteBtn'
  | 'memoryDeleteSuccess'
  | 'memoryPromoteSuccess'
  | 'memoryFilterAll'
>

export const memoryEn: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Scanning Workdesk diagnostic status...',
  toolStatusMemoryRecall: 'Recalling recent cross-scope context...',
  continuousStreamLabel: 'Continuous stream',
  continuousStreamTooltip: 'Toggle cross-repository continuous timeline view',
  continuousStreamActiveHint: 'Unified cross-repo timeline · write actions still target {scope}',
  memoryPatternsTitle: 'Distilled Agent Memory & Practices',
  memoryPatternsDesc: 'Reusable procedures, file pointers, and conventions learned across repositories. Promote useful practices into permanent Skills or delete outdated entries.',
  memoryPatternsEmpty: 'No distilled practices yet. Completed multi-step repository workflows will appear here automatically.',
  memoryPromoteSkillBtn: 'Promote to Skill',
  memoryPromotedBadge: 'Promoted',
  memoryDeleteBtn: 'Delete',
  memoryDeleteSuccess: 'Memory entry deleted',
  memoryPromoteSuccess: 'Promoted to Agent Skill "{name}"',
  memoryFilterAll: 'All scopes ({count})',
}

export const memoryZh: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: '正在扫描工作台巡检状态...',
  toolStatusMemoryRecall: '正在召回跨页面近期上下文与经验...',
  continuousStreamLabel: '连续助手流',
  continuousStreamTooltip: '切换跨仓库连续对话时间线视图',
  continuousStreamActiveHint: '已开启跨仓库连续时间线 · 写操作仍精准锁定：{scope}',
  memoryPatternsTitle: 'Agent 近期沉淀做法与记忆',
  memoryPatternsDesc: '跨仓库自动提炼的复用经验、文件指针与偏好规范（不含陈旧源码，仅作轻量召回）。支持一键升格为永久生效 Skill 或随时清理。',
  memoryPatternsEmpty: '暂无沉淀记忆。完成多步骤工作台或仓库操作后，高价值经验会自动提炼并展示在此处。',
  memoryPromoteSkillBtn: '固化为 Skill',
  memoryPromotedBadge: '已固化',
  memoryDeleteBtn: '删除',
  memoryDeleteSuccess: '已删除该条记忆',
  memoryPromoteSuccess: '已固化为正式 Skill「{name}」',
  memoryFilterAll: '全部作用域 ({count})',
}

export const memoryCht: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: '正在掃描工作台巡檢狀態...',
  toolStatusMemoryRecall: '正在召回跨頁面近期上下文與經驗...',
  continuousStreamLabel: '連續助手流',
  continuousStreamTooltip: '切換跨倉庫連續對話時間線視圖',
  continuousStreamActiveHint: '已開啟跨倉庫連續時間線 · 寫操作仍精準鎖定：{scope}',
  memoryPatternsTitle: 'Agent 近期沉澱做法與記憶',
  memoryPatternsDesc: '跨倉庫自動提煉的可複用經驗、檔案指標與偏好規範。支援一鍵升格為永久生效 Skill 或隨時清理。',
  memoryPatternsEmpty: '暫無沉澱記憶。完成多步驟工作台或倉庫操作後，高價值經驗會自動提煉並顯示於此處。',
  memoryPromoteSkillBtn: '固化為 Skill',
  memoryPromotedBadge: '已固化',
  memoryDeleteBtn: '刪除',
  memoryDeleteSuccess: '已刪除該筆記憶',
  memoryPromoteSuccess: '已固化為正式 Skill「{name}」',
  memoryFilterAll: '全部作用域 ({count})',
}

export const memoryJa: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Workdesk の診断スキャンを実行中...',
  toolStatusMemoryRecall: '他リポジトリの最近のコンテキストを取得中...',
  continuousStreamLabel: '連続タイムライン',
  continuousStreamTooltip: 'リポジトリ横断の連続タイムライン表示を切り替え',
  continuousStreamActiveHint: '連続タイムライン表示中 · 変更操作の対象: {scope}',
  memoryPatternsTitle: '学習済みメモリと実践パターン',
  memoryPatternsDesc: '各リポジトリから抽出された再利用可能な手順・ファイル指針・運用ルールです。恒久的な Skill へ昇格または削除できます。',
  memoryPatternsEmpty: '抽出されたメモリはまだありません。複数ステップの作業完了後に自動で追加されます。',
  memoryPromoteSkillBtn: 'Skill に昇格',
  memoryPromotedBadge: '昇格済み',
  memoryDeleteBtn: '削除',
  memoryDeleteSuccess: 'メモリを削除しました',
  memoryPromoteSuccess: 'Skill「{name}」として登録しました',
  memoryFilterAll: 'すべてのスコープ ({count})',
}

export const memoryKo: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Workdesk 진단 스캔 실행 중...',
  toolStatusMemoryRecall: '최근 교차 저장소 컨텍스트 불러오는 중...',
  continuousStreamLabel: '연속 타임라인',
  continuousStreamTooltip: '저장소 간 연속 타임라인 보기 전환',
  continuousStreamActiveHint: '교차 저장소 연속 타임라인 활성 · 쓰기 대상: {scope}',
  memoryPatternsTitle: '추출된 에이전트 기억 및 작업 패턴',
  memoryPatternsDesc: '여러 저장소에서 학습된 재사용 절차, 파일 포인터 및 규칙입니다. 영구 Skill로 승격하거나 삭제할 수 있습니다.',
  memoryPatternsEmpty: '아직 추출된 기억이 없습니다. 다단계 저장소 작업이 완료되면 자동으로 기록됩니다.',
  memoryPromoteSkillBtn: 'Skill로 승격',
  memoryPromotedBadge: '승격됨',
  memoryDeleteBtn: '삭제',
  memoryDeleteSuccess: '기억 항목을 삭제했습니다',
  memoryPromoteSuccess: 'Skill "{name}"(으)로 승격되었습니다',
  memoryFilterAll: '전체 범위 ({count})',
}

export const memoryFr: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Analyse diagnostique Workdesk en cours...',
  toolStatusMemoryRecall: 'Rappel du contexte inter-dépôts...',
  continuousStreamLabel: 'Flux continu',
  continuousStreamTooltip: 'Basculer vers la vue chronologique inter-dépôts',
  continuousStreamActiveHint: 'Flux continu actif · écritures verrouillées sur {scope}',
  memoryPatternsTitle: 'Mémoires et pratiques distillées',
  memoryPatternsDesc: 'Procédures réutilisables et pointeurs de fichiers appris entre dépôts. Transformez-les en Skill permanent ou supprimez-les.',
  memoryPatternsEmpty: 'Aucune pratique distillée pour le moment.',
  memoryPromoteSkillBtn: 'Convertir en Skill',
  memoryPromotedBadge: 'Converti',
  memoryDeleteBtn: 'Supprimer',
  memoryDeleteSuccess: 'Entrée mémoire supprimée',
  memoryPromoteSuccess: 'Converti en Skill « {name} »',
  memoryFilterAll: 'Tous ({count})',
}

export const memoryDe: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Workdesk-Diagnose wird aktualisiert...',
  toolStatusMemoryRecall: 'Kontext aus anderen Repositories wird abgerufen...',
  continuousStreamLabel: 'Fortlaufender Stream',
  continuousStreamTooltip: 'Repository-übergreifende Zeitleiste umschalten',
  continuousStreamActiveHint: 'Kontinuierliche Ansicht aktiv · Schreibziel bleibt {scope}',
  memoryPatternsTitle: 'Destillierte Agent-Erinnerungen & Praktiken',
  memoryPatternsDesc: 'Wiederverwendbare Abläufe und Dateiverweise aus abgeschlossenen Aufgaben. Als Skill speichern oder entfernen.',
  memoryPatternsEmpty: 'Noch keine destillierten Einträge vorhanden.',
  memoryPromoteSkillBtn: 'Als Skill speichern',
  memoryPromotedBadge: 'Gespeichert',
  memoryDeleteBtn: 'Löschen',
  memoryDeleteSuccess: 'Eintrag gelöscht',
  memoryPromoteSuccess: 'Als Skill "{name}" gespeichert',
  memoryFilterAll: 'Alle ({count})',
}

export const memoryEs: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Actualizando diagnóstico de Workdesk...',
  toolStatusMemoryRecall: 'Recuperando contexto reciente entre repositorios...',
  continuousStreamLabel: 'Flujo continuo',
  continuousStreamTooltip: 'Alternar vista cronológica continua entre repositorios',
  continuousStreamActiveHint: 'Línea temporal continua activa · escrituras bloqueadas en {scope}',
  memoryPatternsTitle: 'Memorias y prácticas destiladas',
  memoryPatternsDesc: 'Procedimientos reutilizables y referencias aprendidas. Promuévelos a Skill permanente o elimínalos.',
  memoryPatternsEmpty: 'Aún no hay prácticas destiladas.',
  memoryPromoteSkillBtn: 'Convertir en Skill',
  memoryPromotedBadge: 'Promovido',
  memoryDeleteBtn: 'Eliminar',
  memoryDeleteSuccess: 'Memoria eliminada',
  memoryPromoteSuccess: 'Convertido en Skill "{name}"',
  memoryFilterAll: 'Todos ({count})',
}

export const memoryRu: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Сканирование состояния Workdesk...',
  toolStatusMemoryRecall: 'Получение недавнего контекста из других репозиториев...',
  continuousStreamLabel: 'Единый поток',
  continuousStreamTooltip: 'Переключить общую ленту диалогов между репозиториями',
  continuousStreamActiveHint: 'Единая лента активна · изменения применяются к: {scope}',
  memoryPatternsTitle: 'Извлечённые приёмы и память Agent',
  memoryPatternsDesc: 'Повторно используемые подходы, ссылки на файлы и правила. Можно закрепить как Skill или удалить.',
  memoryPatternsEmpty: 'Пока нет сохранённых приёмов.',
  memoryPromoteSkillBtn: 'Сохранить как Skill',
  memoryPromotedBadge: 'Закреплено',
  memoryDeleteBtn: 'Удалить',
  memoryDeleteSuccess: 'Запись памяти удалена',
  memoryPromoteSuccess: 'Закреплено как Skill «{name}»',
  memoryFilterAll: 'Все ({count})',
}

export const memoryPtBr: MemoryLocaleSubset = {
  toolStatusScanWorkdesk: 'Atualizando diagnóstico do Workdesk...',
  toolStatusMemoryRecall: 'Recuperando contexto recente entre repositórios...',
  continuousStreamLabel: 'Fluxo contínuo',
  continuousStreamTooltip: 'Alternar linha do tempo contínua entre repositórios',
  continuousStreamActiveHint: 'Linha do tempo contínua ativa · alterações restritas a {scope}',
  memoryPatternsTitle: 'Memórias e práticas destiladas',
  memoryPatternsDesc: 'Procedimentos reutilizáveis e referências aprendidas. Promova para Skill permanente ou exclua.',
  memoryPatternsEmpty: 'Nenhuma prática destilada ainda.',
  memoryPromoteSkillBtn: 'Promover a Skill',
  memoryPromotedBadge: 'Promovido',
  memoryDeleteBtn: 'Excluir',
  memoryDeleteSuccess: 'Entrada de memória removida',
  memoryPromoteSuccess: 'Promovido para Skill "{name}"',
  memoryFilterAll: 'Todos ({count})',
}
