import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

import { gitAgentEn } from './en'
import { generalMenusFr } from './general-menus-locales-west'
import { inboxTeamExtraFr } from './inbox-team-extra-locales'
import { memoryFr } from './memory-locales'
import { permissionsFr } from './permissions-locales-west'
import { quoteFr } from './quote-locales'
import { systemPromptFr } from './system-prompt-locales-west'

export const gitAgentFr: { gitAgent: GitAgentMessages } = {
  gitAgent: {
    ...gitAgentEn.gitAgent,
    quotes: quoteFr,
    barDragHint: 'Faire glisser pour déplacer',
    barPlaceholder: 'Poser une question à Yggi (ex: merges du jour, pollution de branche)...',
    clearAllReferences: 'Tout effacer',
    moreReferencesHint: '{count} éléments référencés',
    settingsTitle: 'Paramètres',
    tabModels: 'Modèles',
    tabPrivacy: 'Confidentialité',
    tabGeneral: 'Général',
    tabShortcuts: 'Raccourcis',
    testConnection: 'Tester la connexion',
    testSuccess: 'Connexion réussie',
    testFailed: 'Échec de connexion',
    dockTitle: 'Yggi',
    deepDiscussion: 'Ancrer pour discuter',
    welcomeTitle: 'Bienvenue dans Yggi',
    welcomeDesc: 'Posez des questions sur les branches, les fusions, les commits ou le diagnostic du dépôt.',
    toolStatusWorkdeskBatch: 'Exécution par file Workdesk selon l’origine...',
    toolStatusOperability: 'Vérification des conflits et de l’opérabilité du dépôt...',
    skillsBadgeReadOnly: 'Lecture seule',
    skillsReadOnlyNotice: 'Skill système intégré définissant la création et la maintenance des Skills par l’Agent. Lecture seule.',
    ...generalMenusFr,
    ...permissionsFr,
    ...memoryFr,
    ...systemPromptFr,
    ...inboxTeamExtraFr,
  },
}
