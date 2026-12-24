import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

type InboxTeamExtraLocale = Pick<
  GitAgentMessages,
  | 'teamServerUnreachableToast'
  | 'branchDecisionTitle'
  | 'branchDecisionDeterministicNote'
  | 'branchInboxWorkdeskTag'
  | 'branchInboxWorkdeskAgentTag'
  | 'branchInboxOpenWorkdeskTooltip'
  | 'branchInboxTipWorkdeskRuleTitle'
  | 'branchInboxTipWorkdeskRuleHint'
  | 'branchInboxTipWorkdeskAgentTitle'
  | 'branchInboxTipWorkdeskAgentHint'
  | 'branchInboxFilterLabel'
  | 'branchInboxFilterAll'
  | 'branchInboxFilterAlerts'
  | 'branchInboxFilterMr'
  | 'branchInboxFilterWorktree'
  | 'branchInboxFilterBranch'
  | 'branchInboxFilterWorkdesk'
  | 'branchInboxFilterEmpty'
  | 'suggestionConfirmBtn'
  | 'suggestionSkipBtn'
  | 'suggestionCustomOption'
  | 'suggestionCustomPlaceholder'
  | 'teamHeaderTagTeam'
  | 'teamHeaderTagPersonal'
  | 'teamServerOfflineBadge'
  | 'automatedTaskBadge'
  | 'quotedCardBadge'
  | 'quotedMessageBadge'
  | 'jumpToOriginBtn'
  | 'quotedOriginPruned'
  | 'originHasReplyBelowHint'
  | 'originJumpedHint'
  | 'returnToReplyBtn'
>

export const inboxTeamExtraJa: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'チームサーバー {origin} に接続できません。起動していることを確認して再試行してください。',
  branchDecisionTitle: '意思決定サマリー',
  branchDecisionDeterministicNote: '設定・API/認証・競合リスクは検出されませんでした。このままレビューまたは AI 要約を実行できます。',
  branchInboxWorkdeskTag: 'ワークデスク',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'ワークデスクを開く',
  branchInboxTipWorkdeskRuleTitle: 'ワークデスクタスク',
  branchInboxTipWorkdeskRuleHint: 'クリックしてワークデスクで詳細確認・一括処理を行います',
  branchInboxTipWorkdeskAgentTitle: 'ワークデスク Agent 監視一致',
  branchInboxTipWorkdeskAgentHint: 'クリックしてワークデスクで証跡と実行履歴を確認します',
  branchInboxFilterLabel: '種別で絞り込み',
  branchInboxFilterAll: 'すべて',
  branchInboxFilterAlerts: '警告',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'ワークツリー',
  branchInboxFilterBranch: 'ブランチ',
  branchInboxFilterWorkdesk: 'ワークデスク',
  branchInboxFilterEmpty: '該当するタスクはありません',
  suggestionConfirmBtn: '確定',
  suggestionSkipBtn: 'スキップ',
  suggestionCustomOption: 'カスタム回答…',
  suggestionCustomPlaceholder: '希望する条件や指示を入力…',
  teamHeaderTagTeam: 'チーム',
  teamHeaderTagPersonal: '個人',
  teamServerOfflineBadge: '接続不可',
  automatedTaskBadge: 'ワークデスク自動タスク',
  quotedCardBadge: '引用カード',
  quotedMessageBadge: '引用メッセージ',
  jumpToOriginBtn: '元の位置へ',
  quotedOriginPruned: '元のメッセージは履歴範囲外です',
  originHasReplyBelowHint: 'このカードの結果は下部に表示されています',
  originJumpedHint: '元のカードを表示中 · クリックで結果へ戻る',
  returnToReplyBtn: '結果へ戻る',
}

export const inboxTeamExtraKo: InboxTeamExtraLocale = {
  teamServerUnreachableToast: '팀 서버 {origin}에 연결할 수 없습니다. 서버가 실행 중인지 확인한 후 다시 시도하세요.',
  branchDecisionTitle: '의사결정 요약',
  branchDecisionDeterministicNote: '설정, API/인증 또는 협업 충돌 위험이 감지되지 않았습니다. 바로 리뷰하거나 AI 요약을 생성할 수 있습니다.',
  branchInboxWorkdeskTag: '워크데스크',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: '워크데스크 열기',
  branchInboxTipWorkdeskRuleTitle: '워크데스크 작업',
  branchInboxTipWorkdeskRuleHint: '클릭하여 워크데스크에서 상세 정보 확인 및 일괄 처리를 진행합니다',
  branchInboxTipWorkdeskAgentTitle: '워크데스크 Agent 감시 일치',
  branchInboxTipWorkdeskAgentHint: '클릭하여 워크데스크에서 일치 근거와 실행 이력을 확인합니다',
  branchInboxFilterLabel: '유형별 필터',
  branchInboxFilterAll: '전체',
  branchInboxFilterAlerts: '경고',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: '워크트리',
  branchInboxFilterBranch: '브랜치',
  branchInboxFilterWorkdesk: '워크데스크',
  branchInboxFilterEmpty: '일치하는 작업이 없습니다',
  suggestionConfirmBtn: '확인',
  suggestionSkipBtn: '건너뛰기',
  suggestionCustomOption: '직접 입력…',
  suggestionCustomPlaceholder: '원하는 조건이나 지시를 입력하세요…',
  teamHeaderTagTeam: '팀',
  teamHeaderTagPersonal: '개인',
  teamServerOfflineBadge: '연결 불가',
  automatedTaskBadge: '워크데스크 자동 작업',
  quotedCardBadge: '인용 카드',
  quotedMessageBadge: '인용 메시지',
  jumpToOriginBtn: '원래 위치로',
  quotedOriginPruned: '원본이 현재 기록 범위를 벗어났습니다',
  originHasReplyBelowHint: '이 카드의 처리 결과가 아래에 생성되었습니다',
  originJumpedHint: '원본 카드를 보고 있습니다 · 클릭하여 돌아가기',
  returnToReplyBtn: '결과로 돌아가기',
}

export const inboxTeamExtraFr: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'Impossible de joindre le serveur d’équipe à {origin}. Vérifiez qu’il est démarré puis réessayez.',
  branchDecisionTitle: 'Synthèse de décision',
  branchDecisionDeterministicNote: 'Aucun risque de configuration, d’API/auth ou de collision détecté. Prêt pour la revue ou un résumé IA.',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Ouvrir Workdesk',
  branchInboxTipWorkdeskRuleTitle: 'Tâche Workdesk',
  branchInboxTipWorkdeskRuleHint: 'Cliquer pour ouvrir le détail et les actions groupées dans Workdesk',
  branchInboxTipWorkdeskAgentTitle: 'Alerte Agent Workdesk',
  branchInboxTipWorkdeskAgentHint: 'Cliquer pour inspecter les preuves et l’historique dans Workdesk',
  branchInboxFilterLabel: 'Filtrer par type',
  branchInboxFilterAll: 'Tout',
  branchInboxFilterAlerts: 'Alertes',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Espace',
  branchInboxFilterBranch: 'Branches',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'Aucune tâche correspondante',
  suggestionConfirmBtn: 'Confirmer',
  suggestionSkipBtn: 'Ignorer',
  suggestionCustomOption: 'Réponse personnalisée…',
  suggestionCustomPlaceholder: 'Saisissez votre préférence…',
  teamHeaderTagTeam: 'ÉQUIPE',
  teamHeaderTagPersonal: 'PERSONNEL',
  teamServerOfflineBadge: 'Hors ligne',
  automatedTaskBadge: 'Tâche auto Workdesk',
  quotedCardBadge: 'Carte citée',
  quotedMessageBadge: 'Message cité',
  jumpToOriginBtn: 'Voir l’original',
  quotedOriginPruned: 'Original hors de l’historique récent',
  originHasReplyBelowHint: 'Résultat disponible plus bas',
  originJumpedHint: 'Carte d’origine affichée — revenir au résultat',
  returnToReplyBtn: 'Retour au résultat',
}

export const inboxTeamExtraDe: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'Team-Server unter {origin} nicht erreichbar. Prüfen Sie, ob der Server läuft, und versuchen Sie es erneut.',
  branchDecisionTitle: 'Entscheidungsübersicht',
  branchDecisionDeterministicNote: 'Keine Konfigurations-, API/Auth- oder Kollisionsrisiken erkannt. Bereit für Review oder KI-Zusammenfassung.',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Workdesk öffnen',
  branchInboxTipWorkdeskRuleTitle: 'Workdesk-Aufgabe',
  branchInboxTipWorkdeskRuleHint: 'Klicken, um Details und Stapelaktionen im Workdesk zu öffnen',
  branchInboxTipWorkdeskAgentTitle: 'Workdesk-Agent-Treffer',
  branchInboxTipWorkdeskAgentHint: 'Klicken, um Nachweise und Ausführungsverlauf im Workdesk zu prüfen',
  branchInboxFilterLabel: 'Nach Typ filtern',
  branchInboxFilterAll: 'Alle',
  branchInboxFilterAlerts: 'Warnungen',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Arbeitsbereich',
  branchInboxFilterBranch: 'Branches',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'Keine passenden Aufgaben',
  suggestionConfirmBtn: 'Bestätigen',
  suggestionSkipBtn: 'Überspringen',
  suggestionCustomOption: 'Eigene Antwort…',
  suggestionCustomPlaceholder: 'Eigene Vorgabe eingeben…',
  teamHeaderTagTeam: 'TEAM',
  teamHeaderTagPersonal: 'PERSÖNLICH',
  teamServerOfflineBadge: 'Nicht erreichbar',
  automatedTaskBadge: 'Workdesk-Auto-Aufgabe',
  quotedCardBadge: 'Zitierte Karte',
  quotedMessageBadge: 'Zitierte Nachricht',
  jumpToOriginBtn: 'Zum Original',
  quotedOriginPruned: 'Original außerhalb des Verlaufsfensters',
  originHasReplyBelowHint: 'Ergebnis weiter unten im Verlauf',
  originJumpedHint: 'Originalkarte — zurück zum Ergebnis',
  returnToReplyBtn: 'Zurück zum Ergebnis',
}

export const inboxTeamExtraEs: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'No se puede conectar al servidor de equipo en {origin}. Asegúrate de que esté en ejecución e inténtalo de nuevo.',
  branchDecisionTitle: 'Resumen de decisión',
  branchDecisionDeterministicNote: 'No se detectaron riesgos de configuración, API/auth ni colisiones. Listo para revisar o generar un resumen IA.',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Abrir Workdesk',
  branchInboxTipWorkdeskRuleTitle: 'Tarea de Workdesk',
  branchInboxTipWorkdeskRuleHint: 'Haz clic para abrir el detalle y acciones por lotes en Workdesk',
  branchInboxTipWorkdeskAgentTitle: 'Coincidencia Agent en Workdesk',
  branchInboxTipWorkdeskAgentHint: 'Haz clic para revisar la evidencia y el historial en Workdesk',
  branchInboxFilterLabel: 'Filtrar por tipo',
  branchInboxFilterAll: 'Todo',
  branchInboxFilterAlerts: 'Alertas',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Espacio',
  branchInboxFilterBranch: 'Ramas',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'No hay tareas coincidentes',
  suggestionConfirmBtn: 'Confirmar',
  suggestionSkipBtn: 'Omitir',
  suggestionCustomOption: 'Respuesta personalizada…',
  suggestionCustomPlaceholder: 'Escribe tu preferencia…',
  teamHeaderTagTeam: 'EQUIPO',
  teamHeaderTagPersonal: 'PERSONAL',
  teamServerOfflineBadge: 'Sin conexión',
  automatedTaskBadge: 'Tarea auto de Workdesk',
  quotedCardBadge: 'Tarjeta citada',
  quotedMessageBadge: 'Mensaje citado',
  jumpToOriginBtn: 'Ir al origen',
  quotedOriginPruned: 'El original está fuera del historial reciente',
  originHasReplyBelowHint: 'Resultado generado más abajo',
  originJumpedHint: 'Viendo tarjeta original — volver al resultado',
  returnToReplyBtn: 'Volver al resultado',
}

export const inboxTeamExtraRu: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'Не удалось подключиться к командному серверу {origin}. Убедитесь, что он запущен, и повторите попытку.',
  branchDecisionTitle: 'Сводка для решения',
  branchDecisionDeterministicNote: 'Рисков конфигурации, API/авторизации или коллизий не обнаружено. Можно приступать к ревью или создать ИИ-сводку.',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Открыть Workdesk',
  branchInboxTipWorkdeskRuleTitle: 'Задача Workdesk',
  branchInboxTipWorkdeskRuleHint: 'Нажмите, чтобы открыть детали и пакетные действия в Workdesk',
  branchInboxTipWorkdeskAgentTitle: 'Срабатывание Agent в Workdesk',
  branchInboxTipWorkdeskAgentHint: 'Нажмите, чтобы изучить доказательства и историю запусков в Workdesk',
  branchInboxFilterLabel: 'Фильтр по типу',
  branchInboxFilterAll: 'Все',
  branchInboxFilterAlerts: 'Оповещения',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Рабочая область',
  branchInboxFilterBranch: 'Ветки',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'Нет подходящих задач',
  suggestionConfirmBtn: 'Подтвердить',
  suggestionSkipBtn: 'Пропустить',
  suggestionCustomOption: 'Свой ответ…',
  suggestionCustomPlaceholder: 'Введите ваше уточнение…',
  teamHeaderTagTeam: 'КОМАНДА',
  teamHeaderTagPersonal: 'ЛИЧНЫЙ',
  teamServerOfflineBadge: 'Недоступен',
  automatedTaskBadge: 'Автозадача Workdesk',
  quotedCardBadge: 'Цитируемая карточка',
  quotedMessageBadge: 'Цитируемое сообщение',
  jumpToOriginBtn: 'К оригиналу',
  quotedOriginPruned: 'Оригинал за пределами истории',
  originHasReplyBelowHint: 'Результат доступен ниже',
  originJumpedHint: 'Исходная карточка — вернуться к результату',
  returnToReplyBtn: 'К результату',
}

export const inboxTeamExtraPtBr: InboxTeamExtraLocale = {
  teamServerUnreachableToast: 'Não foi possível conectar ao servidor da equipe em {origin}. Verifique se ele está em execução e tente novamente.',
  branchDecisionTitle: 'Resumo de decisão',
  branchDecisionDeterministicNote: 'Nenhum risco de configuração, API/auth ou colisão detectado. Pronto para revisão ou gerar resumo com IA.',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Abrir Workdesk',
  branchInboxTipWorkdeskRuleTitle: 'Tarefa do Workdesk',
  branchInboxTipWorkdeskRuleHint: 'Clique para abrir os detalhes e ações em lote no Workdesk',
  branchInboxTipWorkdeskAgentTitle: 'Alerta Agent no Workdesk',
  branchInboxTipWorkdeskAgentHint: 'Clique para ver as evidências e o histórico de execução no Workdesk',
  branchInboxFilterLabel: 'Filtrar por tipo',
  branchInboxFilterAll: 'Tudo',
  branchInboxFilterAlerts: 'Alertas',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Área de trabalho',
  branchInboxFilterBranch: 'Branches',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'Nenhuma tarefa correspondente',
  suggestionConfirmBtn: 'Confirmar',
  suggestionSkipBtn: 'Pular',
  suggestionCustomOption: 'Resposta personalizada…',
  suggestionCustomPlaceholder: 'Digite sua preferência…',
  teamHeaderTagTeam: 'EQUIPE',
  teamHeaderTagPersonal: 'PESSOAL',
  teamServerOfflineBadge: 'Indisponível',
  automatedTaskBadge: 'Tarefa auto do Workdesk',
  quotedCardBadge: 'Card citado',
  quotedMessageBadge: 'Mensagem citada',
  jumpToOriginBtn: 'Ir ao original',
  quotedOriginPruned: 'Original fora do histórico recente',
  originHasReplyBelowHint: 'Resultado gerado mais abaixo',
  originJumpedHint: 'Visualizando card original — voltar ao resultado',
  returnToReplyBtn: 'Voltar ao resultado',
}
