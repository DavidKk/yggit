import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

export type TeamLocaleKeys = Pick<
  GitAgentMessages,
  | 'teamConnTitle'
  | 'teamConnDesc'
  | 'teamServerUrlLabel'
  | 'teamServerUrlPlaceholder'
  | 'teamProbeBtn'
  | 'teamProbing'
  | 'teamNeedsSetupHint'
  | 'teamSetupTokenLabel'
  | 'teamAdminUserLabel'
  | 'teamAdminPassLabel'
  | 'teamBootstrapBtn'
  | 'teamLoginModePassword'
  | 'teamLoginModeToken'
  | 'teamLoginBtn'
  | 'teamConnectTokenBtn'
  | 'teamConnectedBadge'
  | 'teamSyncBtn'
  | 'teamDisconnectBtn'
  | 'teamOpenAdminBtn'
  | 'teamConnectedSuccess'
  | 'teamDisconnectedSuccess'
  | 'teamSyncedSuccess'
  | 'teamPatHeading'
  | 'teamPatDesc'
  | 'teamPatNamePlaceholder'
  | 'teamPatCreateBtn'
  | 'teamPatCopyMcpBtn'
  | 'teamPatCopiedToast'
  | 'teamPatRevokeBtn'
  | 'teamAdminNavUsers'
  | 'teamAdminNavModels'
  | 'teamAdminNavOAuth'
  | 'teamAdminNavGovernance'
  | 'teamAdminModelsDesc'
  | 'teamAdminOAuthDesc'
  | 'teamAdminGovernanceDesc'
  | 'teamAdminNotBoundHint'
  | 'teamManagedReadonlyBanner'
  | 'teamAdminSavedUserToast'
  | 'teamAdminSavedModelToast'
  | 'teamAdminSavedOAuthToast'
  | 'teamAdminSavedGovernanceToast'
  | 'teamAdminIndexedKnowledgeToast'
>

export const teamEn: TeamLocaleKeys = {
  teamConnTitle: 'Team Server Connection',
  teamConnDesc:
    'Connect this Yggit Client to a headless Yggit Team Server to inherit unified AI models, zero-config GitHub/GitLab OAuth, pgvector team memory, and MR check policies while keeping local native Git speed.',
  teamServerUrlLabel: 'Team Server URL',
  teamServerUrlPlaceholder: 'e.g. http://192.168.1.10:9009 or https://team-yggit.company.com',
  teamProbeBtn: 'Check Server',
  teamProbing: 'Checking…',
  teamNeedsSetupHint: 'Fresh Team Server detected. Enter the one-time Setup Token printed in the server terminal to initialize the first administrator.',
  teamSetupTokenLabel: 'Day-0 Setup Token',
  teamAdminUserLabel: 'Username',
  teamAdminPassLabel: 'Password',
  teamBootstrapBtn: 'Initialize & Connect as Admin',
  teamLoginModePassword: 'Username & Password',
  teamLoginModeToken: 'Personal Token (yggit_pat_*)',
  teamLoginBtn: 'Sign In & Bind Team',
  teamConnectTokenBtn: 'Connect with Token',
  teamConnectedBadge: 'Team Connected',
  teamSyncBtn: 'Sync Policy',
  teamDisconnectBtn: 'Disconnect',
  teamOpenAdminBtn: 'Team Admin (/admin)',
  teamConnectedSuccess: 'Connected to Team Server',
  teamDisconnectedSuccess: 'Disconnected from Team Server; restored standalone personal mode',
  teamSyncedSuccess: 'Synchronized latest team models, OAuth apps, and governance policies',
  teamPatHeading: 'External Coding Agent Tokens (Team MCP)',
  teamPatDesc: 'Issue a personal yggit_pat_* token so Claude Code, Cursor, or Codex can connect to the Team Brain MCP endpoint.',
  teamPatNamePlaceholder: 'Token label (e.g. MacBook Claude Code)',
  teamPatCreateBtn: 'Generate Token',
  teamPatCopyMcpBtn: 'Copy Team MCP Config',
  teamPatCopiedToast: 'Copied Team MCP configuration with Bearer token',
  teamPatRevokeBtn: 'Revoke',
  teamAdminNavUsers: 'Members & Roles',
  teamAdminNavModels: 'AI & Vector Gateway',
  teamAdminNavOAuth: 'Git Platform OAuth',
  teamAdminNavGovernance: 'Governance & Knowledge',
  teamAdminModelsDesc: 'Configure unified team Chat, Specialist, and /v1/embeddings Vector models. Upstream API keys stay encrypted on the Team Server.',
  teamAdminOAuthDesc: 'Configure GitHub / GitLab OAuth Client IDs once for the whole team so every member gets one-click personal account authorization.',
  teamAdminGovernanceDesc: 'Manage team-enforced locks, 4-stage MR check policies, and Markdown architecture specs indexed into pgvector.',
  teamAdminNotBoundHint: 'Connect to a Team Server as an administrator in General Settings first to manage remote team models, OAuth apps, and pgvector knowledge.',
  teamManagedReadonlyBanner: 'Managed by Team Server: model keys and governance rules are centrally configured by your team administrator.',
  teamAdminSavedUserToast: 'Created team member account',
  teamAdminSavedModelToast: 'Saved Team LLM / Embedding model',
  teamAdminSavedOAuthToast: 'Saved Team OAuth App configuration',
  teamAdminSavedGovernanceToast: 'Published team governance policies',
  teamAdminIndexedKnowledgeToast: 'Indexed Markdown chunks into Team pgvector store',
}

export const teamZh: TeamLocaleKeys = {
  teamConnTitle: '团队服务连接 (Team Server)',
  teamConnDesc:
    '将当前客户端绑定至无头 Yggit Team Server：本地保留原生系统 Git 与多 Worktree 极速体验，自动继承团队统一 AI 模型、免填 GitHub/GitLab OAuth、pgvector 团队记忆与 MR 检测门禁。',
  teamServerUrlLabel: '团队服务地址',
  teamServerUrlPlaceholder: '例如 http://192.168.1.10:9009 或 https://team-yggit.company.com',
  teamProbeBtn: '检测服务',
  teamProbing: '检测中…',
  teamNeedsSetupHint: '检测到全新未初始化的 Team Server，请输入服务端终端打印的一次性 Setup Token 激活首个管理员账号。',
  teamSetupTokenLabel: '一次性 Setup Token',
  teamAdminUserLabel: '用户名',
  teamAdminPassLabel: '登录密码',
  teamBootstrapBtn: '激活管理员并绑定',
  teamLoginModePassword: '账号密码登录',
  teamLoginModeToken: '个人令牌绑定 (yggit_pat_*)',
  teamLoginBtn: '登录并绑定团队',
  teamConnectTokenBtn: '使用令牌连接',
  teamConnectedBadge: '已连接团队',
  teamSyncBtn: '同步策略',
  teamDisconnectBtn: '断开连接',
  teamOpenAdminBtn: '团队管理 (/admin)',
  teamConnectedSuccess: '已成功连接团队服务',
  teamDisconnectedSuccess: '已断开团队连接，恢复个人独立模式',
  teamSyncedSuccess: '已同步最新团队模型、OAuth 配置与治理规则',
  teamPatHeading: '外部编码 Agent 接入令牌 (Team MCP)',
  teamPatDesc: '签发个人 yggit_pat_* 令牌，供本机 Claude Code / Cursor / Codex 安全连接团队中心 MCP 与 pgvector 记忆库。',
  teamPatNamePlaceholder: '令牌备注（如 MacBook Claude Code）',
  teamPatCreateBtn: '生成令牌',
  teamPatCopyMcpBtn: '复制团队 MCP 配置',
  teamPatCopiedToast: '已复制带 Bearer 令牌的团队 MCP 配置',
  teamPatRevokeBtn: '吊销',
  teamAdminNavUsers: '成员与权限',
  teamAdminNavModels: 'AI 与向量模型网关',
  teamAdminNavOAuth: 'Git 平台免配 OAuth',
  teamAdminNavGovernance: '团队规范与向量知识库',
  teamAdminModelsDesc: '统一配置团队对话模型、专职 Agent 模型与 /v1/embeddings 向量模型；上游 API Key 密封于服务端，永不下发客户端。',
  teamAdminOAuthDesc: '管理员配置一次 GitHub / GitLab（含内网自建实例）OAuth Client ID，全员客户端即可一键点击授权各自账号，永久免填。',
  teamAdminGovernanceDesc: '统一管理成员端配置锁定开关、MR 4 阶段自定义检测规则，以及写入 pgvector 的团队架构规范文档。',
  teamAdminNotBoundHint: '请先在「通用设置」中以管理员账号连接 Team Server，即可在此集中管理团队模型、免配 OAuth 与 pgvector 知识库。',
  teamManagedReadonlyBanner: '当前处于团队受管模式：模型网关与团队治理规则由管理员统一维护，无需个人配置。',
  teamAdminSavedUserToast: '已创建团队成员账号',
  teamAdminSavedModelToast: '已保存团队模型与向量网关配置',
  teamAdminSavedOAuthToast: '已保存团队免配 OAuth 应用配置',
  teamAdminSavedGovernanceToast: '已发布团队治理与门禁策略',
  teamAdminIndexedKnowledgeToast: '已切片并索引至团队 pgvector 向量库',
}

export const teamCht: TeamLocaleKeys = {
  teamConnTitle: '團隊服務連線 (Team Server)',
  teamConnDesc:
    '將目前用戶端綁定至無頭 Yggit Team Server：本機保留原生系統 Git 與多 Worktree 極速體驗，自動繼承團隊統一 AI 模型、免填 GitHub/GitLab OAuth、pgvector 團隊記憶與 MR 檢測門禁。',
  teamServerUrlLabel: '團隊服務位址',
  teamServerUrlPlaceholder: '例如 http://192.168.1.10:9009 或 https://team-yggit.company.com',
  teamProbeBtn: '檢測服務',
  teamProbing: '檢測中…',
  teamNeedsSetupHint: '偵測到全新未初始化的 Team Server，請輸入伺服端終端列印的一次性 Setup Token 啟用首位管理員帳號。',
  teamSetupTokenLabel: '一次性 Setup Token',
  teamAdminUserLabel: '使用者名稱',
  teamAdminPassLabel: '登入密碼',
  teamBootstrapBtn: '啟用管理員並綁定',
  teamLoginModePassword: '帳號密碼登入',
  teamLoginModeToken: '個人權杖綁定 (yggit_pat_*)',
  teamLoginBtn: '登入並綁定團隊',
  teamConnectTokenBtn: '使用權杖連線',
  teamConnectedBadge: '已連線團隊',
  teamSyncBtn: '同步策略',
  teamDisconnectBtn: '中斷連線',
  teamOpenAdminBtn: '團隊管理 (/admin)',
  teamConnectedSuccess: '已成功連線團隊服務',
  teamDisconnectedSuccess: '已中斷團隊連線，恢復個人獨立模式',
  teamSyncedSuccess: '已同步最新團隊模型、OAuth 設定與治理規則',
  teamPatHeading: '外部編碼 Agent 接入權杖 (Team MCP)',
  teamPatDesc: '簽發個人 yggit_pat_* 權杖，供本機 Claude Code / Cursor / Codex 安全連線團隊中心 MCP 與 pgvector 記憶庫。',
  teamPatNamePlaceholder: '權杖備註（如 MacBook Claude Code）',
  teamPatCreateBtn: '產生權杖',
  teamPatCopyMcpBtn: '複製團隊 MCP 設定',
  teamPatCopiedToast: '已複製帶 Bearer 權杖的團隊 MCP 設定',
  teamPatRevokeBtn: '撤銷',
  teamAdminNavUsers: '成員與權限',
  teamAdminNavModels: 'AI 與向量模型閘道',
  teamAdminNavOAuth: 'Git 平台免配 OAuth',
  teamAdminNavGovernance: '團隊規範與向量知識庫',
  teamAdminModelsDesc: '統一設定團隊對話模型、專職 Agent 模型與 /v1/embeddings 向量模型；上游 API Key 密封於伺服端，永不下發用戶端。',
  teamAdminOAuthDesc: '管理員設定一次 GitHub / GitLab（含內網自建實例）OAuth Client ID，全員用戶端即可一鍵點擊授權各自帳號，永久免填。',
  teamAdminGovernanceDesc: '統一管理成員端設定鎖定開關、MR 4 階段自訂檢測規則，以及寫入 pgvector 的團隊架構規範文件。',
  teamAdminNotBoundHint: '請先在「一般設定」中以管理員帳號連線 Team Server，即可在此集中管理團隊模型、免配 OAuth 與 pgvector 知識庫。',
  teamManagedReadonlyBanner: '目前處於團隊受管模式：模型閘道與團隊治理規則由管理員統一維護，無需個人設定。',
  teamAdminSavedUserToast: '已建立團隊成員帳號',
  teamAdminSavedModelToast: '已儲存團隊模型與向量閘道設定',
  teamAdminSavedOAuthToast: '已儲存團隊免配 OAuth 應用設定',
  teamAdminSavedGovernanceToast: '已發佈團隊治理與門禁策略',
  teamAdminIndexedKnowledgeToast: '已切片並索引至團隊 pgvector 向量庫',
}
