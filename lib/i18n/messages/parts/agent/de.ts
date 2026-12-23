import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

import { gitAgentEn } from './en'
import { generalMenusDe } from './general-menus-locales-west'
import { inboxTeamExtraDe } from './inbox-team-extra-locales'
import { memoryDe } from './memory-locales'
import { permissionsDe } from './permissions-locales-west'
import { quoteDe } from './quote-locales'
import { systemPromptDe } from './system-prompt-locales-west'

export const gitAgentDe: { gitAgent: GitAgentMessages } = {
  gitAgent: {
    ...gitAgentEn.gitAgent,
    quotes: quoteDe,
    barDragHint: 'Zum Verschieben ziehen',
    barPlaceholder: 'Yggi fragen (z. B. heutige Merges / Branch-Verschmutzung)...',
    clearAllReferences: 'Alle leeren',
    moreReferencesHint: '{count} referenzierte Einträge',
    settingsTitle: 'Einstellungen',
    tabModels: 'Modellanbieter',
    tabPrivacy: 'Datenschutz & Maskierung',
    tabGeneral: 'Allgemein',
    tabShortcuts: 'Tastenkürzel',
    testConnection: 'Verbindung testen',
    testSuccess: 'Verbindung erfolgreich',
    testFailed: 'Verbindung fehlgeschlagen',
    dockTitle: 'Yggi',
    deepDiscussion: 'Andocken zum Diskutieren',
    welcomeTitle: 'Willkommen bei Yggi',
    welcomeDesc: 'Fragen Sie nach Branch-Statistiken, Merge-Prüfungen, Commit-Logs oder Repository-Diagnosen.',
    toolStatusWorkdeskBatch: 'Origin-gesteuerte Workdesk-Warteschlange wird ausgeführt...',
    toolStatusOperability: 'Repository-Status und Konflikte werden geprüft...',
    skillsBadgeReadOnly: 'Schreibgeschützt',
    skillsReadOnlyNotice: 'Integrierter System-Skill für die Erstellung und Pflege von Skills durch den Agenten. Nur Ansicht.',
    ...generalMenusDe,
    ...permissionsDe,
    ...memoryDe,
    ...systemPromptDe,
    ...inboxTeamExtraDe,
  },
}
