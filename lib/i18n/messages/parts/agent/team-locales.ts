import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'
import { type TeamGroupMessages, teamGroupsCht, teamGroupsEn, teamGroupsZh } from '@/lib/i18n/messages/parts/agent/team-groups-locales'
import { type TeamSkillMessages, teamSkillsCht, teamSkillsEn, teamSkillsZh } from '@/lib/i18n/messages/parts/agent/team-skills-locales'

export type TeamLocaleKeys = TeamGroupMessages &
  TeamSkillMessages &
  Pick<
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
    | 'teamAdminUsersCardTitle'
    | 'teamAdminUsersCardDesc'
    | 'teamAdminAddMemberBtn'
    | 'teamAdminLoadingMembers'
    | 'teamAdminEnableBtn'
    | 'teamAdminDisableBtn'
    | 'teamAdminPurposeChat'
    | 'teamAdminPurposeSpecialist'
    | 'teamAdminPurposeEmbedding'
    | 'teamAdminModelDisplayNamePlaceholder'
    | 'teamAdminModelIdPlaceholder'
    | 'teamAdminModelBaseUrlPlaceholder'
    | 'teamAdminModelApiKeyPlaceholder'
    | 'teamAdminModelSetDefaultLabel'
    | 'teamAdminSaveModelBtn'
    | 'teamAdminKeySealedBadge'
    | 'teamAdminOAuthUrlPlaceholder'
    | 'teamAdminOAuthNamePlaceholder'
    | 'teamAdminOAuthClientIdPlaceholder'
    | 'teamAdminOAuthSecretPlaceholder'
    | 'teamAdminOAuthFlowAuto'
    | 'teamAdminOAuthFlowDevice'
    | 'teamAdminOAuthFlowPkce'
    | 'teamAdminSaveOAuthBtn'
    | 'teamAdminTeamNameLabel'
    | 'teamAdminTeamNameDesc'
    | 'teamAdminTeamNamePlaceholder'
    | 'teamAdminLockModelsLabel'
    | 'teamAdminLockModelsDesc'
    | 'teamAdminLockRulesLabel'
    | 'teamAdminLockRulesDesc'
    | 'teamAdminMandatoryGuardsLabel'
    | 'teamAdminMandatoryGuardsDesc'
    | 'teamAdminPublishGovBtn'
    | 'teamAdminKnowledgeCardTitle'
    | 'teamAdminKnowledgeCardDesc'
    | 'teamAdminKnowledgeDocIdPlaceholder'
    | 'teamAdminKnowledgeScopePlaceholder'
    | 'teamAdminKnowledgeMarkdownPlaceholder'
    | 'teamAdminIndexKnowledgeBtn'
    | 'teamAdminUserNewTitle'
    | 'teamAdminUserNewDesc'
    | 'teamAdminUserEditTitle'
    | 'teamAdminUserEditDesc'
    | 'teamAdminUsersEmptyTitle'
    | 'teamAdminUsersEmptyDesc'
    | 'teamAdminUserStatusActive'
    | 'teamAdminUserStatusDisabled'
    | 'teamAdminUserPasswordResetHint'
    | 'teamAdminUserDeleteConfirmTitle'
    | 'teamAdminUserDeleteConfirmDesc'
    | 'teamAdminModelNewTitle'
    | 'teamAdminModelNewDesc'
    | 'teamAdminModelEditTitle'
    | 'teamAdminModelEditDesc'
    | 'teamAdminModelsEmptyTitle'
    | 'teamAdminModelsEmptyDesc'
    | 'teamAdminModelFieldPurpose'
    | 'teamAdminModelFieldProvider'
    | 'teamAdminModelFieldName'
    | 'teamAdminModelFieldModelId'
    | 'teamAdminModelFieldBaseUrl'
    | 'teamAdminModelFieldApiKey'
    | 'teamAdminModelFieldDimensions'
    | 'teamAdminModelDefaultBadge'
    | 'teamAdminModelDisabledBadge'
    | 'teamAdminModelDeleteConfirmTitle'
    | 'teamAdminModelDeleteConfirmDesc'
    | 'teamAdminAddOAuthBtn'
    | 'teamAdminOAuthNewTitle'
    | 'teamAdminOAuthNewDesc'
    | 'teamAdminOAuthEditTitle'
    | 'teamAdminOAuthEditDesc'
    | 'teamAdminOAuthEmptyTitle'
    | 'teamAdminOAuthEmptyDesc'
    | 'teamAdminOAuthFieldProvider'
    | 'teamAdminOAuthFieldOrigin'
    | 'teamAdminOAuthFieldDisplayName'
    | 'teamAdminOAuthFieldFlow'
    | 'teamAdminOAuthFieldClientId'
    | 'teamAdminOAuthFieldClientSecret'
    | 'teamAdminOAuthSecretSealedBadge'
    | 'teamAdminOAuthDeleteConfirmTitle'
    | 'teamAdminOAuthDeleteConfirmDesc'
    | 'teamAdminUserNotFoundDesc'
    | 'teamAdminOAuthNotFoundDesc'
    | 'teamSetupTitle'
    | 'teamSetupBadge'
    | 'teamSetupPassPlaceholder'
    | 'teamMockPreviewBadge'
    | 'debugTeamSectionTitle'
    | 'debugTeamNeedsSetup'
    | 'debugTeamLoginMode'
    | 'debugTeamMemberLocked'
    | 'debugTeamMemberUnlocked'
    | 'debugTeamPersonalMode'
    | 'debugStandaloneSetupPage'
    | 'settingsScopeTeamBadge'
    | 'settingsScopePersonalBadge'
    | 'teamSwitchToPersonalBtn'
    | 'teamSwitchToTeamBtn'
    | 'teamSwitchedToPersonalToast'
    | 'teamSwitchedToTeamToast'
    | 'teamPersonalModeBadge'
    | 'teamPausedHint'
    | 'tabTeam'
    | 'teamViewSwitchLabel'
    | 'teamViewPersonalOption'
    | 'teamViewTeamOption'
    | 'teamAdminUserAriaRole'
    | 'teamAdminUserAriaGroups'
    | 'teamAdminUserAriaStatus'
    | 'teamPersonalWorkspaceLabel'
    | 'teamConnectServerBtn'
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
  teamOpenAdminBtn: 'Team Settings',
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
  teamAdminNavUsers: 'Member Management',
  teamAdminNavModels: 'AI & Vector Gateway',
  teamAdminNavOAuth: 'Git Platform OAuth',
  teamAdminNavGovernance: 'Governance & MR Rules',
  teamAdminModelsDesc: 'Manage server-hosted Chat, Specialist, and Embedding model channels.',
  teamAdminOAuthDesc: 'Configure GitHub / GitLab OAuth apps for one-click team authorization.',
  teamAdminGovernanceDesc: 'Manage client configuration locks and deterministic MR check rules.',
  teamAdminNotBoundHint: 'Connect to a Team Server as an administrator in Team Server settings first to manage remote team members, models, OAuth apps, and governance.',
  teamManagedReadonlyBanner: 'Managed by Team Server: model keys and governance rules are centrally configured by your team administrator.',
  teamAdminSavedUserToast: 'Created team member account',
  teamAdminSavedModelToast: 'Saved Team LLM / Embedding model',
  teamAdminSavedOAuthToast: 'Saved Team OAuth App configuration',
  teamAdminSavedGovernanceToast: 'Published team governance policies',
  teamAdminIndexedKnowledgeToast: 'Indexed Markdown chunks into Team pgvector store',
  teamAdminUsersCardTitle: 'Team Server Members & RBAC',
  teamAdminUsersCardDesc: 'Manage member accounts, roles, and access status on the connected Team Server.',
  teamAdminAddMemberBtn: 'Add Member',
  teamAdminLoadingMembers: 'Loading team members…',
  teamAdminEnableBtn: 'Enable',
  teamAdminDisableBtn: 'Disable',
  teamAdminPurposeChat: 'Chat / Composer LLM',
  teamAdminPurposeSpecialist: 'Conflict & MR Specialist LLM',
  teamAdminPurposeEmbedding: 'pgvector Embedding (/v1/embeddings)',
  teamAdminModelDisplayNamePlaceholder: 'Display Name (e.g. Team Claude / BGE-M3)',
  teamAdminModelIdPlaceholder: 'Model ID (e.g. gpt-4.1 / text-embedding-3-small)',
  teamAdminModelBaseUrlPlaceholder: 'Base URL (https://api.openai.com/v1)',
  teamAdminModelApiKeyPlaceholder: 'Upstream API Key (AES-256-GCM sealed on server)',
  teamAdminModelSetDefaultLabel: 'Set as default model',
  teamAdminSaveModelBtn: 'Save Team Model',
  teamAdminKeySealedBadge: 'Key Sealed',
  teamAdminOAuthUrlPlaceholder: 'Platform URL (e.g. https://git.company.com)',
  teamAdminOAuthNamePlaceholder: 'Display Name (optional)',
  teamAdminOAuthClientIdPlaceholder: 'OAuth Application Client ID',
  teamAdminOAuthSecretPlaceholder: 'Client Secret (optional; sealed on server)',
  teamAdminOAuthFlowAuto: 'Auto Flow (Device / PKCE)',
  teamAdminOAuthFlowDevice: 'Device Authorization Flow',
  teamAdminOAuthFlowPkce: 'Authorization Code + PKCE',
  teamAdminSaveOAuthBtn: 'Save Team OAuth App',
  teamAdminTeamNameLabel: 'Team Name',
  teamAdminTeamNameDesc: 'Display name for this Team Server shown across connected clients and team switchers.',
  teamAdminTeamNamePlaceholder: 'e.g. Core Platform Team',
  teamAdminLockModelsLabel: 'Lock Personal Models',
  teamAdminLockModelsDesc: 'Hide personal API key settings on member clients.',
  teamAdminLockRulesLabel: 'Lock Skills & Rules',
  teamAdminLockRulesDesc: 'Prevent members from overriding team Skills and rules.',
  teamAdminMandatoryGuardsLabel: 'Pre-Commit Security Guards',
  teamAdminMandatoryGuardsDesc: 'Enforce secret scanning and filename case-collision checks.',
  teamAdminPublishGovBtn: 'Save Policy',
  teamAdminKnowledgeCardTitle: 'Team Vector Knowledge Base',
  teamAdminKnowledgeCardDesc: 'Index Markdown architecture specs into pgvector for semantic recall.',
  teamAdminKnowledgeDocIdPlaceholder: 'Document ID (e.g. frontend-release-sop)',
  teamAdminKnowledgeScopePlaceholder: 'Repo Scope (* for all repos, or git.company.com/org/repo)',
  teamAdminKnowledgeMarkdownPlaceholder: '# Architecture Standard\n## Conflict & API Compatibility Rules\n- Never drop public RPC fields…',
  teamAdminIndexKnowledgeBtn: 'Chunk & Index into pgvector',
  teamAdminUserNewTitle: 'Add Member',
  teamAdminUserNewDesc: 'Create a new member account and assign role permissions.',
  teamAdminUserEditTitle: 'Edit Member: {name}',
  teamAdminUserEditDesc: 'Update display name, role permissions, account status, or reset password.',
  teamAdminUsersEmptyTitle: 'No members added yet',
  teamAdminUsersEmptyDesc: 'Click "Add Member" at the top right of this card to create team accounts.',
  teamAdminUserStatusActive: 'Active',
  teamAdminUserStatusDisabled: 'Disabled',
  teamAdminUserPasswordResetHint: 'Leave blank to keep the existing password',
  teamAdminUserDeleteConfirmTitle: 'Remove member "{name}"?',
  teamAdminUserDeleteConfirmDesc: 'This member account and its personal tokens will be permanently revoked.',
  teamAdminModelNewTitle: 'Add Team Model Channel',
  teamAdminModelNewDesc: 'Configure a server-hosted LLM or /v1/embeddings vector gateway (browser-only engines are excluded on Team Server).',
  teamAdminModelEditTitle: 'Edit Team Model: {name}',
  teamAdminModelEditDesc: 'Update upstream gateway endpoint, purpose, sealed API key, or default assignment.',
  teamAdminModelsEmptyTitle: 'No team model channels configured',
  teamAdminModelsEmptyDesc: 'Click "Add Model" at the top right of this card to add Chat, Specialist, or pgvector Embedding models.',
  teamAdminModelFieldPurpose: 'Model Purpose',
  teamAdminModelFieldProvider: 'Service Provider',
  teamAdminModelFieldName: 'Channel Display Name',
  teamAdminModelFieldModelId: 'Model Identifier',
  teamAdminModelFieldBaseUrl: 'Gateway Base URL',
  teamAdminModelFieldApiKey: 'Upstream API Key',
  teamAdminModelFieldDimensions: 'Embedding Dimensions',
  teamAdminModelDefaultBadge: 'Default',
  teamAdminModelDisabledBadge: 'Disabled',
  teamAdminModelDeleteConfirmTitle: 'Delete team model "{name}"?',
  teamAdminModelDeleteConfirmDesc: 'Members routing through this model channel will switch to the remaining default channel.',
  teamAdminAddOAuthBtn: 'Add Platform',
  teamAdminOAuthNewTitle: 'Add Git Platform OAuth App',
  teamAdminOAuthNewDesc: 'Register a GitHub or GitLab OAuth Client ID once so every team member gets one-click authorization.',
  teamAdminOAuthEditTitle: 'Edit Git Platform OAuth: {name}',
  teamAdminOAuthEditDesc: 'Update platform endpoint, OAuth authorization flow, Client ID, or sealed Client Secret.',
  teamAdminOAuthEmptyTitle: 'No team Git platform OAuth apps configured',
  teamAdminOAuthEmptyDesc: 'Click "Add Platform" at the top right of this card to configure zero-input GitHub or GitLab OAuth for the team.',
  teamAdminOAuthFieldProvider: 'Git Platform Type',
  teamAdminOAuthFieldOrigin: 'Platform Origin URL',
  teamAdminOAuthFieldDisplayName: 'Platform Display Name',
  teamAdminOAuthFieldFlow: 'OAuth Authorization Flow',
  teamAdminOAuthFieldClientId: 'OAuth Application Client ID',
  teamAdminOAuthFieldClientSecret: 'OAuth Client Secret (Optional)',
  teamAdminOAuthSecretSealedBadge: 'Secret Sealed',
  teamAdminOAuthDeleteConfirmTitle: 'Delete OAuth app "{name}"?',
  teamAdminOAuthDeleteConfirmDesc: 'Members will no longer see this pre-configured one-click OAuth entry.',
  teamAdminUserNotFoundDesc: 'Member account not found. It may have been deleted.',
  teamAdminOAuthNotFoundDesc: 'OAuth platform configuration not found. It may have been deleted.',
  teamSetupTitle: 'Initialize First Team Administrator',
  teamSetupBadge: 'Day-0 Setup',
  teamSetupPassPlaceholder: 'At least 8 characters',
  teamMockPreviewBadge: 'Debug Preview',
  debugTeamSectionTitle: 'Team & Initialization',
  debugTeamNeedsSetup: 'Mock Team Initialization Mode',
  debugTeamLoginMode: 'Mock Team Unbound Login Mode',
  debugTeamMemberLocked: 'Non-Admin View (Locked Member)',
  debugTeamMemberUnlocked: 'Non-Admin View (Unlocked Member)',
  debugTeamPersonalMode: 'Non-Admin View (Personal Mode)',
  debugStandaloneSetupPage: 'Preview Standalone /setup Page',
  settingsScopeTeamBadge: 'Team-wide · Synced to all members',
  settingsScopePersonalBadge: 'Personal · This device only',
  teamSwitchToPersonalBtn: 'Switch to Personal View',
  teamSwitchToTeamBtn: 'Switch back to Team View',
  teamSwitchedToPersonalToast: 'Switched to Personal View (team session kept)',
  teamSwitchedToTeamToast: 'Switched back to Team View',
  teamPersonalModeBadge: 'Personal View',
  teamPausedHint: 'Working in standalone personal view. Team credentials remain saved for instant 1-click switchback.',
  tabTeam: 'Team Server',
  teamViewSwitchLabel: 'Workspace View',
  teamViewPersonalOption: 'Personal View',
  teamViewTeamOption: 'Team View',
  teamAdminUserAriaRole: 'Role for {name}',
  teamAdminUserAriaGroups: 'Groups for {name}',
  teamAdminUserAriaStatus: 'Account status for {name}',
  teamPersonalWorkspaceLabel: 'Personal Workspace',
  teamConnectServerBtn: 'Connect Team Server',
  ...teamGroupsEn,
  ...teamSkillsEn,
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
  teamOpenAdminBtn: '团队管理',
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
  teamAdminNavUsers: '成员管理',
  teamAdminNavModels: 'AI 与向量模型网关',
  teamAdminNavOAuth: 'Git 平台免配 OAuth',
  teamAdminNavGovernance: '团队治理与门禁',
  teamAdminModelsDesc: '管理服务端统一托管的对话、专职消解与向量模型渠道。',
  teamAdminOAuthDesc: '配置 GitHub / GitLab OAuth 应用，成员端一键免填授权。',
  teamAdminGovernanceDesc: '管理成员端配置锁定策略与 MR 自动化检测门禁规则。',
  teamAdminNotBoundHint: '请先在「团队服务」中以管理员账号连接 Team Server，即可在此集中管理团队成员、分组、模型与治理规则。',
  teamManagedReadonlyBanner: '当前处于团队受管模式：模型网关与团队治理规则由管理员统一维护，无需个人配置。',
  teamAdminSavedUserToast: '已创建团队成员账号',
  teamAdminSavedModelToast: '已保存团队模型与向量网关配置',
  teamAdminSavedOAuthToast: '已保存团队免配 OAuth 应用配置',
  teamAdminSavedGovernanceToast: '已发布团队治理与门禁策略',
  teamAdminIndexedKnowledgeToast: '已切片并索引至团队 pgvector 向量库',
  teamAdminUsersCardTitle: '成员管理',
  teamAdminUsersCardDesc: '集中管理成员账号、角色分配与启用状态。',
  teamAdminAddMemberBtn: '添加成员',
  teamAdminLoadingMembers: '正在加载团队成员…',
  teamAdminEnableBtn: '启用',
  teamAdminDisableBtn: '停用',
  teamAdminPurposeChat: '对话与编写模型 (Chat / Composer)',
  teamAdminPurposeSpecialist: '冲突消解与 MR 专职模型 (Specialist)',
  teamAdminPurposeEmbedding: 'pgvector 向量嵌入模型 (/v1/embeddings)',
  teamAdminModelDisplayNamePlaceholder: '显示名称（如 团队 Claude / BGE-M3）',
  teamAdminModelIdPlaceholder: '模型 ID（如 gpt-4.1 / text-embedding-3-small）',
  teamAdminModelBaseUrlPlaceholder: '接口地址 (https://api.openai.com/v1)',
  teamAdminModelApiKeyPlaceholder: '上游 API Key（AES-256-GCM 服务端加密存储）',
  teamAdminModelSetDefaultLabel: '设为当前用途默认模型',
  teamAdminSaveModelBtn: '保存团队模型',
  teamAdminKeySealedBadge: '密钥已密封',
  teamAdminOAuthUrlPlaceholder: '平台地址（如 https://git.company.com）',
  teamAdminOAuthNamePlaceholder: '显示名称（可选）',
  teamAdminOAuthClientIdPlaceholder: 'OAuth 应用 Client ID',
  teamAdminOAuthSecretPlaceholder: 'Client Secret（可选，服务端加密存储）',
  teamAdminOAuthFlowAuto: '自动协商 (Device / PKCE)',
  teamAdminOAuthFlowDevice: '设备授权码模式 (Device Flow)',
  teamAdminOAuthFlowPkce: '授权码 + PKCE 模式',
  teamAdminSaveOAuthBtn: '保存团队 OAuth 应用',
  teamAdminTeamNameLabel: '团队名称',
  teamAdminTeamNameDesc: '显示在已连接客户端顶栏与团队切换器中的团队标识名称。',
  teamAdminTeamNamePlaceholder: '例如：基础平台研发团队',
  teamAdminLockModelsLabel: '锁定个人模型配置',
  teamAdminLockModelsDesc: '在非管理员客户端隐藏个人模型配置，统一经团队网关调用。',
  teamAdminLockRulesLabel: '锁定 Skills 与巡检规则',
  teamAdminLockRulesDesc: '禁止非管理员覆盖团队分发的 Skills、提示词与巡检规则。',
  teamAdminMandatoryGuardsLabel: '强制提交前安全门禁',
  teamAdminMandatoryGuardsDesc: '全员强制执行敏感凭据扫描与文件名大小写碰撞拦截。',
  teamAdminPublishGovBtn: '保存策略',
  teamAdminKnowledgeCardTitle: '团队规范向量知识库',
  teamAdminKnowledgeCardDesc: '上传 Markdown 规范文档，自动切片索引至 pgvector。',
  teamAdminKnowledgeDocIdPlaceholder: '文档标识 ID（如 frontend-release-sop）',
  teamAdminKnowledgeScopePlaceholder: '仓库作用域（* 代表全局，或填 git.company.com/org/repo）',
  teamAdminKnowledgeMarkdownPlaceholder: '# 架构规范\n## 冲突消解与接口兼容约定\n- 禁止删除已对外暴露的 RPC 字段…',
  teamAdminIndexKnowledgeBtn: '切片并写入 pgvector',
  teamAdminUserNewTitle: '添加成员',
  teamAdminUserNewDesc: '创建新的成员账号并分配角色权限。',
  teamAdminUserEditTitle: '编辑成员：{name}',
  teamAdminUserEditDesc: '修改成员显示名称、角色权限、启用状态或重置登录密码。',
  teamAdminUsersEmptyTitle: '暂无成员账号',
  teamAdminUsersEmptyDesc: '点击卡片右上角「添加成员」创建团队账号。',
  teamAdminUserStatusActive: '正常',
  teamAdminUserStatusDisabled: '已停用',
  teamAdminUserPasswordResetHint: '留空则保持原有密码不变',
  teamAdminUserDeleteConfirmTitle: '确认移除成员「{name}」？',
  teamAdminUserDeleteConfirmDesc: '移除后该成员账号及其签发的个人接入令牌将立即失效。',
  teamAdminModelNewTitle: '新增团队模型接入渠道',
  teamAdminModelNewDesc: '配置服务端托管的对话、专职消解或向量模型。',
  teamAdminModelEditTitle: '编辑团队模型：{name}',
  teamAdminModelEditDesc: '修改服务端点、用途、密钥与默认设置。',
  teamAdminModelsEmptyTitle: '暂无团队模型渠道',
  teamAdminModelsEmptyDesc: '点击右上角「添加模型」接入团队统一模型。',
  teamAdminModelFieldPurpose: '模型用途',
  teamAdminModelFieldProvider: '服务商预设',
  teamAdminModelFieldName: '渠道显示名称',
  teamAdminModelFieldModelId: '模型标识 (Model ID)',
  teamAdminModelFieldBaseUrl: '网关接口地址 (Base URL)',
  teamAdminModelFieldApiKey: '上游 API Key',
  teamAdminModelFieldDimensions: '向量维度 (Dimensions)',
  teamAdminModelDefaultBadge: '默认',
  teamAdminModelDisabledBadge: '已禁用',
  teamAdminModelDeleteConfirmTitle: '确认删除团队模型「{name}」？',
  teamAdminModelDeleteConfirmDesc: '删除后该模型渠道及其密封在服务端的密钥将被移除。',
  teamAdminAddOAuthBtn: '添加平台',
  teamAdminOAuthNewTitle: '新增 Git 平台免配 OAuth',
  teamAdminOAuthNewDesc: '配置一次 OAuth Client ID，全员客户端即可一键授权。',
  teamAdminOAuthEditTitle: '编辑 Git 平台 OAuth：{name}',
  teamAdminOAuthEditDesc: '修改平台域名、授权模式与 Client ID 配置。',
  teamAdminOAuthEmptyTitle: '暂无免配 Git 平台',
  teamAdminOAuthEmptyDesc: '点击右上角「添加平台」配置 GitHub / GitLab OAuth。',
  teamAdminOAuthFieldProvider: '托管平台类型',
  teamAdminOAuthFieldOrigin: '平台域名地址',
  teamAdminOAuthFieldDisplayName: '平台显示名称',
  teamAdminOAuthFieldFlow: 'OAuth 授权模式',
  teamAdminOAuthFieldClientId: 'OAuth 应用 Client ID',
  teamAdminOAuthFieldClientSecret: 'Client Secret（可选）',
  teamAdminOAuthSecretSealedBadge: '密钥已密封',
  teamAdminOAuthDeleteConfirmTitle: '确认移除平台「{name}」？',
  teamAdminOAuthDeleteConfirmDesc: '移除后团队成员客户端将不再展示该免配一键授权入口。',
  teamAdminUserNotFoundDesc: '未找到该成员账号，可能已被移除。',
  teamAdminOAuthNotFoundDesc: '未找到该 Git 平台 OAuth 配置，可能已被移除。',
  teamSetupTitle: '首次初始化团队管理员',
  teamSetupBadge: '首次初始化',
  teamSetupPassPlaceholder: '至少 8 位登录密码',
  teamMockPreviewBadge: '调试预览中',
  debugTeamSectionTitle: '团队与初始化',
  debugTeamNeedsSetup: '模拟团队初始化模式 (Setup Token)',
  debugTeamLoginMode: '模拟团队未连接登录态',
  debugTeamMemberLocked: '非管理员视角（受管锁定）',
  debugTeamMemberUnlocked: '非管理员视角（成员自配）',
  debugTeamPersonalMode: '非管理员视角（个人模式）',
  debugStandaloneSetupPage: '预览独立管理员初始化页 (/setup)',
  settingsScopeTeamBadge: '团队生效 · 全员共用',
  settingsScopePersonalBadge: '个人本机 · 仅当前设备',
  teamSwitchToPersonalBtn: '切换至个人视图',
  teamSwitchToTeamBtn: '切换回团队视图',
  teamSwitchedToPersonalToast: '已切换至个人视图（团队登录态已保留）',
  teamSwitchedToTeamToast: '已切换回团队视图',
  teamPersonalModeBadge: '个人视图',
  teamPausedHint: '当前已暂停团队接管并切至个人视图（使用个人模型、Skills 与个人授权），团队登录凭据已安全保留，可随时一键切回。',
  tabTeam: '团队服务',
  teamViewSwitchLabel: '视图切换',
  teamViewPersonalOption: '个人视图',
  teamViewTeamOption: '团队视图',
  teamAdminUserAriaRole: '设置 {name} 的角色',
  teamAdminUserAriaGroups: '分配 {name} 的分组',
  teamAdminUserAriaStatus: '切换 {name} 的启用状态',
  teamPersonalWorkspaceLabel: '个人工作区',
  teamConnectServerBtn: '连接团队服务',
  ...teamGroupsZh,
  ...teamSkillsZh,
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
  teamOpenAdminBtn: '團隊管理',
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
  teamAdminNavUsers: '成員管理',
  teamAdminNavModels: 'AI 與向量模型閘道',
  teamAdminNavOAuth: 'Git 平台免配 OAuth',
  teamAdminNavGovernance: '團隊治理與門禁',
  teamAdminModelsDesc: '管理伺服端統一託管的對話、專職消解與向量模型渠道。',
  teamAdminOAuthDesc: '設定 GitHub / GitLab OAuth 應用，成員端一鍵免填授權。',
  teamAdminGovernanceDesc: '管理成員端設定鎖定策略與 MR 自動化檢測門禁規則。',
  teamAdminNotBoundHint: '請先在「團隊服務」中以管理員帳號連線 Team Server，即可在此集中管理團隊成員、分組、模型與治理規則。',
  teamManagedReadonlyBanner: '目前處於團隊受管模式：模型閘道與團隊治理規則由管理員統一維護，無需個人設定。',
  teamAdminSavedUserToast: '已建立團隊成員帳號',
  teamAdminSavedModelToast: '已儲存團隊模型與向量閘道設定',
  teamAdminSavedOAuthToast: '已儲存團隊免配 OAuth 應用設定',
  teamAdminSavedGovernanceToast: '已發佈團隊治理與門禁策略',
  teamAdminIndexedKnowledgeToast: '已切片並索引至團隊 pgvector 向量庫',
  teamAdminUsersCardTitle: '成員管理',
  teamAdminUsersCardDesc: '集中管理成員帳號、角色分配與啟用狀態。',
  teamAdminAddMemberBtn: '新增成員',
  teamAdminLoadingMembers: '正在載入團隊成員…',
  teamAdminEnableBtn: '啟用',
  teamAdminDisableBtn: '停用',
  teamAdminPurposeChat: '對話與編寫模型 (Chat / Composer)',
  teamAdminPurposeSpecialist: '衝突消解與 MR 專職模型 (Specialist)',
  teamAdminPurposeEmbedding: 'pgvector 向量嵌入模型 (/v1/embeddings)',
  teamAdminModelDisplayNamePlaceholder: '顯示名稱（如 團隊 Claude / BGE-M3）',
  teamAdminModelIdPlaceholder: '模型 ID（如 gpt-4.1 / text-embedding-3-small）',
  teamAdminModelBaseUrlPlaceholder: '介面位址 (https://api.openai.com/v1)',
  teamAdminModelApiKeyPlaceholder: '上游 API Key（AES-256-GCM 伺服端加密儲存）',
  teamAdminModelSetDefaultLabel: '設為目前用途預設模型',
  teamAdminSaveModelBtn: '儲存團隊模型',
  teamAdminKeySealedBadge: '金鑰已密封',
  teamAdminOAuthUrlPlaceholder: '平台位址（如 https://git.company.com）',
  teamAdminOAuthNamePlaceholder: '顯示名稱（選填）',
  teamAdminOAuthClientIdPlaceholder: 'OAuth 應用 Client ID',
  teamAdminOAuthSecretPlaceholder: 'Client Secret（選填，伺服端加密儲存）',
  teamAdminOAuthFlowAuto: '自動協商 (Device / PKCE)',
  teamAdminOAuthFlowDevice: '裝置授權碼模式 (Device Flow)',
  teamAdminOAuthFlowPkce: '授權碼 + PKCE 模式',
  teamAdminSaveOAuthBtn: '儲存團隊 OAuth 應用',
  teamAdminTeamNameLabel: '團隊名稱',
  teamAdminTeamNameDesc: '顯示在已連線用戶端頂欄與團隊切換器中的團隊識別名稱。',
  teamAdminTeamNamePlaceholder: '例如：核心平台研發團隊',
  teamAdminLockModelsLabel: '鎖定個人模型設定',
  teamAdminLockModelsDesc: '在非管理員用戶端隱藏個人模型設定，統一經團隊閘道呼叫。',
  teamAdminLockRulesLabel: '鎖定 Skills 與巡檢規則',
  teamAdminLockRulesDesc: '禁止非管理員覆蓋團隊分發的 Skills、提示詞與巡檢規則。',
  teamAdminMandatoryGuardsLabel: '強制提交前安全門禁',
  teamAdminMandatoryGuardsDesc: '全員強制執行敏感憑證掃描與檔名大小寫碰撞攔截。',
  teamAdminPublishGovBtn: '儲存策略',
  teamAdminKnowledgeCardTitle: '團隊規範向量知識庫',
  teamAdminKnowledgeCardDesc: '上傳 Markdown 規範文件，自動切片索引至 pgvector。',
  teamAdminKnowledgeDocIdPlaceholder: '文件識別 ID（如 frontend-release-sop）',
  teamAdminKnowledgeScopePlaceholder: '儲存庫作用域（* 代表全域，或填 git.company.com/org/repo）',
  teamAdminKnowledgeMarkdownPlaceholder: '# 架構規範\n## 衝突消解與介面相容約定\n- 禁止刪除已對外暴露的 RPC 欄位…',
  teamAdminIndexKnowledgeBtn: '切片並寫入 pgvector',
  teamAdminUserNewTitle: '新增成員',
  teamAdminUserNewDesc: '建立新的成員帳號並分配角色權限。',
  teamAdminUserEditTitle: '編輯成員：{name}',
  teamAdminUserEditDesc: '修改成員顯示名稱、角色權限、啟用狀態或重設登入密碼。',
  teamAdminUsersEmptyTitle: '尚無成員帳號',
  teamAdminUsersEmptyDesc: '點擊卡片右上角「新增成員」建立團隊帳號。',
  teamAdminUserStatusActive: '正常',
  teamAdminUserStatusDisabled: '已停用',
  teamAdminUserPasswordResetHint: '留空則保持原有密碼不變',
  teamAdminUserDeleteConfirmTitle: '確認移除成員「{name}」？',
  teamAdminUserDeleteConfirmDesc: '移除後該成員帳號及其簽發的個人接入權杖將立即失效。',
  teamAdminModelNewTitle: '新增團隊模型接入渠道',
  teamAdminModelNewDesc: '設定伺服端統一託管的對話、專職消解或 /v1/embeddings 向量模型（團隊伺服端不支援瀏覽器端側模型）。',
  teamAdminModelEditTitle: '編輯團隊模型：{name}',
  teamAdminModelEditDesc: '修改目前團隊模型渠道的服務端點、用途分配、密封金鑰與預設策略。',
  teamAdminModelsEmptyTitle: '尚未設定團隊模型渠道',
  teamAdminModelsEmptyDesc: '點擊卡片右上角「新增模型」接入團隊統一對話、衝突消解或 pgvector 向量嵌入模型。',
  teamAdminModelFieldPurpose: '模型用途',
  teamAdminModelFieldProvider: '服務商預設',
  teamAdminModelFieldName: '渠道顯示名稱',
  teamAdminModelFieldModelId: '模型識別 (Model ID)',
  teamAdminModelFieldBaseUrl: '閘道介面位址 (Base URL)',
  teamAdminModelFieldApiKey: '上游 API Key',
  teamAdminModelFieldDimensions: '向量維度 (Dimensions)',
  teamAdminModelDefaultBadge: '預設',
  teamAdminModelDisabledBadge: '已停用',
  teamAdminModelDeleteConfirmTitle: '確認刪除團隊模型「{name}」？',
  teamAdminModelDeleteConfirmDesc: '刪除後該模型渠道及其密封在伺服端的金鑰將被移除。',
  teamAdminAddOAuthBtn: '新增平台',
  teamAdminOAuthNewTitle: '新增 Git 平台免配 OAuth',
  teamAdminOAuthNewDesc: '管理員設定一次 GitHub 或 GitLab（含內網自建實例）OAuth Client ID，全員用戶端即可一鍵點擊授權各自帳號。',
  teamAdminOAuthEditTitle: '編輯 Git 平台 OAuth：{name}',
  teamAdminOAuthEditDesc: '修改目前 Git 託管平台的網域位址、授權協定模式、Client ID 或伺服端密封的 Client Secret。',
  teamAdminOAuthEmptyTitle: '尚未設定團隊免配 Git 平台',
  teamAdminOAuthEmptyDesc: '點擊卡片右上角「新增平台」設定 GitHub 或內網 GitLab OAuth 應用，實現全員一鍵免填授權。',
  teamAdminOAuthFieldProvider: '託管平台類型',
  teamAdminOAuthFieldOrigin: '平台網域位址',
  teamAdminOAuthFieldDisplayName: '平台顯示名稱',
  teamAdminOAuthFieldFlow: 'OAuth 授權模式',
  teamAdminOAuthFieldClientId: 'OAuth 應用 Client ID',
  teamAdminOAuthFieldClientSecret: 'Client Secret（選填）',
  teamAdminOAuthSecretSealedBadge: '金鑰已密封',
  teamAdminOAuthDeleteConfirmTitle: '確認移除平台「{name}」？',
  teamAdminOAuthDeleteConfirmDesc: '移除後團隊成員用戶端將不再展示該免配一鍵授權入口。',
  teamAdminUserNotFoundDesc: '找不到該成員帳號，可能已被移除。',
  teamAdminOAuthNotFoundDesc: '找不到該 Git 平台 OAuth 設定，可能已被移除。',
  teamSetupTitle: '首次初始化團隊管理員',
  teamSetupBadge: '首次初始化',
  teamSetupPassPlaceholder: '至少 8 位登入密碼',
  teamMockPreviewBadge: '除錯預覽中',
  debugTeamSectionTitle: '團隊與初始化',
  debugTeamNeedsSetup: '模擬團隊初始化模式 (Setup Token)',
  debugTeamLoginMode: '模擬團隊未連線登入態',
  debugTeamMemberLocked: '非管理員視角（受管鎖定）',
  debugTeamMemberUnlocked: '非管理員視角（成員自配）',
  debugTeamPersonalMode: '非管理員視角（個人模式）',
  debugStandaloneSetupPage: '預覽獨立管理員初始化頁 (/setup)',
  settingsScopeTeamBadge: '團隊生效 · 全員共用',
  settingsScopePersonalBadge: '個人本機 · 僅目前裝置',
  teamSwitchToPersonalBtn: '切換至個人視圖',
  teamSwitchToTeamBtn: '切換回團隊視圖',
  teamSwitchedToPersonalToast: '已切換至個人視圖（團隊登入狀態已保留）',
  teamSwitchedToTeamToast: '已切換回團隊視圖',
  teamPersonalModeBadge: '個人視圖',
  teamPausedHint: '目前已暫停團隊接管並切至個人視圖（使用個人模型、Skills 與個人授權），團隊登入憑據已安全保留，可隨時一鍵切回。',
  tabTeam: '團隊服務',
  teamViewSwitchLabel: '視圖切換',
  teamViewPersonalOption: '個人視圖',
  teamViewTeamOption: '團隊視圖',
  teamAdminUserAriaRole: '設定 {name} 的角色',
  teamAdminUserAriaGroups: '指派 {name} 的分組',
  teamAdminUserAriaStatus: '切換 {name} 的啟用狀態',
  teamPersonalWorkspaceLabel: '個人工作區',
  teamConnectServerBtn: '連線團隊服務',
  ...teamGroupsCht,
  ...teamSkillsCht,
}
