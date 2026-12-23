import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

import { gitAgentEn } from './en'
import { generalMenusEs } from './general-menus-locales-west'
import { inboxTeamExtraEs } from './inbox-team-extra-locales'
import { memoryEs } from './memory-locales'
import { permissionsEs } from './permissions-locales-west'
import { quoteEs } from './quote-locales'
import { systemPromptEs } from './system-prompt-locales-west'

export const gitAgentEs: { gitAgent: GitAgentMessages } = {
  gitAgent: {
    ...gitAgentEn.gitAgent,
    quotes: quoteEs,
    barDragHint: 'Arrastra para mover',
    barPlaceholder: 'Preguntar a Yggi (ej: merges de hoy / revisión de ramas)...',
    clearAllReferences: 'Limpiar todo',
    moreReferencesHint: '{count} elementos referenciados',
    settingsTitle: 'Configuración',
    tabModels: 'Modelos',
    tabPrivacy: 'Privacidad y Redacción',
    tabGeneral: 'General',
    tabShortcuts: 'Atajos',
    testConnection: 'Probar conexión',
    testSuccess: 'Conexión exitosa',
    testFailed: 'Error de conexión',
    dockTitle: 'Yggi',
    deepDiscussion: 'Acoplar para debatir',
    welcomeTitle: 'Bienvenido a Yggi',
    welcomeDesc: 'Pregunta sobre estadísticas de ramas, detección de merges, historial de commits o diagnósticos.',
    toolStatusWorkdeskBatch: 'Ejecutando cola de Workdesk controlada por origen...',
    toolStatusOperability: 'Comprobando conflictos y operabilidad del repositorio...',
    skillsBadgeReadOnly: 'Solo lectura',
    skillsReadOnlyNotice: 'Skill integrado del sistema que define cómo el Agente crea y mantiene Skills. Solo lectura.',
    ...generalMenusEs,
    ...permissionsEs,
    ...memoryEs,
    ...systemPromptEs,
    ...inboxTeamExtraEs,
  },
}
