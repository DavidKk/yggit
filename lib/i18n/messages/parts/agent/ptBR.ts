import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

import { gitAgentEn } from './en'
import { generalMenusPtBr } from './general-menus-locales-west'
import { inboxTeamExtraPtBr } from './inbox-team-extra-locales'
import { memoryPtBr } from './memory-locales'
import { permissionsPtBr } from './permissions-locales-west'
import { quotePtBr } from './quote-locales'
import { systemPromptPtBR } from './system-prompt-locales-west'

export const gitAgentPtBR: { gitAgent: GitAgentMessages } = {
  gitAgent: {
    ...gitAgentEn.gitAgent,
    quotes: quotePtBr,
    barDragHint: 'Arraste para reposicionar',
    barPlaceholder: 'Perguntar ao Yggi (ex: merges de hoje / verificação de branches)...',
    clearAllReferences: 'Limpar tudo',
    moreReferencesHint: '{count} itens referenciados',
    settingsTitle: 'Configurações',
    tabModels: 'Provedor de Modelos',
    tabPrivacy: 'Privacidade e Redação',
    tabGeneral: 'Geral',
    tabShortcuts: 'Atalhos',
    testConnection: 'Testar conexão',
    testSuccess: 'Conexão bem-sucedida',
    testFailed: 'Falha na conexão',
    dockTitle: 'Yggi',
    deepDiscussion: 'Fixar para discutir',
    welcomeTitle: 'Bem-vindo ao Yggi',
    welcomeDesc: 'Pergunte sobre estatísticas de branches, detecção de merges, histórico de commits ou diagnósticos.',
    toolStatusWorkdeskBatch: 'Executando fila Workdesk controlada por origem...',
    toolStatusOperability: 'Verificando operabilidade e conflitos do repositório...',
    skillsBadgeReadOnly: 'Somente leitura',
    skillsReadOnlyNotice: 'Skill integrado do sistema que define como o Agent cria e mantém Skills. Somente visualização.',
    ...generalMenusPtBr,
    ...permissionsPtBr,
    ...memoryPtBr,
    ...systemPromptPtBR,
    ...inboxTeamExtraPtBr,
  },
}
