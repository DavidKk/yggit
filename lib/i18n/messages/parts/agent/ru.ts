import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

import { gitAgentEn } from './en'
import { generalMenusRu } from './general-menus-locales-west'
import { inboxTeamExtraRu } from './inbox-team-extra-locales'
import { memoryRu } from './memory-locales'
import { permissionsRu } from './permissions-locales-west'
import { quoteRu } from './quote-locales'
import { systemPromptRu } from './system-prompt-locales-west'

export const gitAgentRu: { gitAgent: GitAgentMessages } = {
  gitAgent: {
    ...gitAgentEn.gitAgent,
    quotes: quoteRu,
    barDragHint: 'Перетащите для перемещения',
    barPlaceholder: 'Спросить Yggi (например, сегодняшние слияния / проверка веток)...',
    clearAllReferences: 'Очистить все',
    moreReferencesHint: 'Ссылок: {count}',
    settingsTitle: 'Настройки',
    tabModels: 'Модели',
    tabPrivacy: 'Приватность и маскирование',
    tabGeneral: 'Общие',
    tabShortcuts: 'Горячие клавиши',
    testConnection: 'Проверить соединение',
    testSuccess: 'Соединение успешно',
    testFailed: 'Ошибка соединения',
    dockTitle: 'Yggi',
    deepDiscussion: 'Закрепить для обсуждения',
    welcomeTitle: 'Добро пожаловать в Yggi',
    welcomeDesc: 'Спрашивайте о статистике веток, проверке слияний, истории коммитов и диагностике репозитория.',
    toolStatusWorkdeskBatch: 'Выполнение пакетной очереди Workdesk с защитой источника...',
    toolStatusOperability: 'Проверка состояния репозитория и активных конфликтов...',
    skillsBadgeReadOnly: 'Только чтение',
    skillsReadOnlyNotice: 'Встроенный системный Skill, задающий правила создания и поддержки Skills агентом. Только просмотр.',
    ...generalMenusRu,
    ...permissionsRu,
    ...memoryRu,
    ...systemPromptRu,
    ...inboxTeamExtraRu,
  },
}
