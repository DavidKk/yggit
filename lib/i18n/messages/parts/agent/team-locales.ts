import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'
import { teamCollabCht, teamCollabEn, type TeamCollabMessages, teamCollabZh } from '@/lib/i18n/messages/parts/agent/team-collab-locales'
import { type TeamGroupMessages, teamGroupsCht, teamGroupsEn, teamGroupsZh } from '@/lib/i18n/messages/parts/agent/team-groups-locales'
import { type TeamSkillMessages, teamSkillsCht, teamSkillsEn, teamSkillsZh } from '@/lib/i18n/messages/parts/agent/team-skills-locales'

export type TeamLocaleKeys = TeamCollabMessages &
  TeamGroupMessages &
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
    | 'teamAddServerBtn'
    | 'teamNewServerTitle'
    | 'teamNewServerDesc'
    | 'teamEditServerTitle'
    | 'teamEditServerDesc'
    | 'teamProfileLabelField'
    | 'teamProfileLabelPlaceholder'
    | 'teamSwitchProfileBtn'
    | 'teamSwitchTeamTooltip'
    | 'teamServerUnreachableToast'
    | 'teamOpenAdminTooltip'
    | 'teamSyncTooltip'
    | 'teamReauthTooltip'
    | 'teamManageProfileTooltip'
    | 'teamLogoutProfileTooltip'
    | 'teamRemoveProfileTooltip'
    | 'teamActiveBadge'
    | 'teamStandbyBadge'
    | 'teamAuthRequiredBadge'
    | 'teamRemoveProfileBtn'
    | 'teamRenameProfileBtn'
    | 'teamReauthBtn'
    | 'teamIntegrationsTitle'
    | 'teamIntegrationsDesc'
    | 'teamIntegrationsTooltip'
    | 'teamIntegrationsNeedAuthHint'
    | 'teamTokensListTitle'
    | 'teamTokensListDesc'
    | 'teamTokensAddBtn'
    | 'teamTokensEmptyTitle'
    | 'teamTokensEmptyDesc'
    | 'teamTokensNavTooltip'
    | 'teamTokenNewTitle'
    | 'teamTokenNewDesc'
    | 'teamTokenEditTitle'
    | 'teamTokenEditDesc'
    | 'teamTokenFieldName'
    | 'teamTokenFieldNameDesc'
    | 'teamTokenFieldExpiry'
    | 'teamTokenFieldExpiryDesc'
    | 'teamTokenExpiryKeep'
    | 'teamTokenExpiry7d'
    | 'teamTokenExpiry30d'
    | 'teamTokenExpiry90d'
    | 'teamTokenExpiry365d'
    | 'teamTokenExpiryNever'
    | 'teamTokenExpiryCustom'
    | 'teamTokenCustomDaysPlaceholder'
    | 'teamTokenFieldScopes'
    | 'teamTokenFieldScopesDesc'
    | 'teamTokenScopeReadLabel'
    | 'teamTokenScopeSpecialistLabel'
    | 'teamTokenNeverExpiresBadge'
    | 'teamTokenExpiredBadge'
    | 'teamTokenExpiresAtLabel'
    | 'teamTokenCreatedReadyTitle'
    | 'teamTokenCreatedReadyDesc'
    | 'teamTokenCopyRawBtn'
    | 'teamTokenCopiedRawToast'
    | 'teamTokenSavedToast'
    | 'teamTokenDeleteConfirmTitle'
    | 'teamTokenDeleteConfirmDesc'
    | 'teamTokenNotFoundDesc'
    | 'teamAuthRequiredToast'
    | 'teamManageServersMenu'
    | 'teamBackToListBtn'
    | 'teamWorkspaceSwitcherHeading'
    | 'teamSaveAliasBtn'
    | 'teamProfileRemovedToast'
    | 'teamProfileRenamedToast'
    | 'teamProfileLoggedOutToast'
    | 'teamSwitchedWorkspaceToast'
    | 'tabSecurity'
    | 'securitySectionDesc'
    | 'teamEditConnectionSecurityHint'
    | 'teamSwitchAccountBtn'
    | 'teamAccountSecurityDisconnectedDesc'
    | 'teamAccountProfileTitle'
    | 'teamAccountProfileDesc'
    | 'teamPatManageBtn'
    | 'teamPasswordChangeTitle'
    | 'teamPasswordChangeDesc'
    | 'teamPasswordManagedExternally'
    | 'teamCurrentPasswordLabel'
    | 'teamCurrentPasswordDesc'
    | 'teamNewPasswordLabel'
    | 'teamNewPasswordDesc'
    | 'teamConfirmPasswordLabel'
    | 'teamConfirmPasswordDesc'
    | 'teamChangePasswordBtn'
    | 'teamPasswordMinLengthErr'
    | 'teamPasswordMismatchErr'
    | 'teamPasswordChangeFailed'
    | 'teamPasswordChangedToast'
    | 'team2faTitle'
    | 'team2faDesc'
    | 'team2faEnabledBadge'
    | 'team2faDisabledBadge'
    | 'team2faEnabledToast'
    | 'team2faDisabledToast'
    | 'team2faRecoveryRegeneratedToast'
    | 'team2faRecoveryCopiedToast'
    | 'team2faSecretCopiedToast'
    | 'team2faRecoveryReadyTitle'
    | 'team2faRecoveryReadyDesc'
    | 'team2faCopyRecoveryBtn'
    | 'team2faScanQrHint'
    | 'team2faEnterVerifyHint'
    | 'team2faVerifyEnableBtn'
    | 'team2faNotConfiguredHint'
    | 'team2faEnableBtn'
    | 'team2faRecoveryRemainingLabel'
    | 'team2faRegenRecoveryBtn'
    | 'team2faDisableBtn'
    | 'team2faCodePlaceholder'
    | 'team2faConfirmRegenBtn'
    | 'team2faDisableVerifyPlaceholder'
    | 'team2faConfirmDisableBtn'
    | 'team2faCodeRequiredPrompt'
    | 'team2faCodeFieldLabel'
    | 'teamPasskeysTitle'
    | 'teamPasskeysDesc'
    | 'teamPasskeyNamePlaceholder'
    | 'teamPasskeyAddBtn'
    | 'teamPasskeysEmptyHint'
    | 'teamPasskeyLastUsedLabel'
    | 'teamPasskeyAddedToast'
    | 'teamPasskeyRemovedToast'
    | 'teamPasskeyDeleteBtn'
    | 'teamPasskeyDeleteConfirmTitle'
    | 'teamPasskeyDeleteConfirmDesc'
    | 'teamLoginModePasskey'
    | 'teamPasskeyUsernameHintLabel'
    | 'teamPasskeyLoginBtn'
    | 'teamDevicesTitle'
    | 'teamDevicesDesc'
    | 'teamDevicesEmptyHint'
    | 'teamDeviceCurrentBadge'
    | 'teamDeviceActivityLabel'
    | 'teamDeviceRevokeConfirmTitle'
    | 'teamDeviceRevokeConfirmDesc'
    | 'teamDeviceRevokedToast'
    | 'teamAdminConsoleTitle'
    | 'adminOpenConsoleBtn'
    | 'adminSwitchToPersonalBtn'
    | 'teamTokenWorkspaceTooltip'
    | 'teamRadarToolbarLabel'
    | 'teamRadarTitle'
    | 'teamRadarDesc'
    | 'teamRadarRefreshBtn'
    | 'teamRadarConflictBadge'
    | 'teamRadarOverlapBadge'
    | 'teamRadarConflictFilesLabel'
    | 'teamRadarOverlapFilesLabel'
    | 'teamRadarFocusBranchBtn'
    | 'teamRadarSelfMachineTag'
    | 'teamRadarNotificationConflictTitle'
    | 'teamRadarNotificationOverlapTitle'
    | 'teamRadarNotificationBody'
    | 'teamRadarSidebarTooltip'
    | 'commitAttrAll'
    | 'commitAttrHuman'
    | 'commitAttrAgent'
    | 'commitAttrAllGroups'
    | 'commitAttrAllMembers'
    | 'commitAttrAllUsers'
    | 'commitAttrAllAgents'
    | 'commitAttrClearBtn'
    | 'commitAttrMatchCount'
    | 'commitAttrBadgeTooltip'
    | 'branchDecisionTitle'
    | 'branchDecisionAgentHumanCount'
    | 'branchDecisionConfigBadge'
    | 'branchDecisionApiBadge'
    | 'branchDecisionAiSummarizeBtn'
    | 'branchDecisionAiSummarizing'
    | 'branchDecisionAiFailed'
    | 'branchDecisionQuickMrBtn'
    | 'branchDecisionDeterministicNote'
    | 'branchInboxTitle'
    | 'branchInboxEmpty'
    | 'branchInboxConflictTag'
    | 'branchInboxAgentReadyTag'
    | 'branchInboxReviewTag'
    | 'branchInboxCommitsAhead'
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
  teamSwitchToTeamBtn: 'Switch',
  teamSwitchedToPersonalToast: 'Switched to Personal View (team session kept)',
  teamSwitchedToTeamToast: 'Switched back to Team View',
  teamPersonalModeBadge: 'Personal View',
  teamHeaderTagTeam: 'TEAM',
  teamHeaderTagPersonal: 'PERSONAL',
  teamServerOfflineBadge: 'Offline',
  automatedTaskBadge: 'Workdesk Auto-Task',
  quotedCardBadge: 'Quoted Card',
  quotedMessageBadge: 'Quoted Message',
  jumpToOriginBtn: 'Go to original',
  quotedOriginPruned: 'Original outside history window',
  originHasReplyBelowHint: 'Result posted below in timeline',
  originJumpedHint: 'Viewing original card — click to jump back',
  returnToReplyBtn: 'Back to result',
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
  teamAddServerBtn: 'Add Team Server',
  teamNewServerTitle: 'Add Team Server',
  teamNewServerDesc: 'Bind an additional Team Server endpoint to switch workspaces with one click.',
  teamEditServerTitle: 'Manage Team: {name}',
  teamEditServerDesc: 'Update display alias or re-authenticate your session for this Team Server.',
  teamProfileLabelField: 'Workspace Alias (Optional)',
  teamProfileLabelPlaceholder: 'Auto-detected from Team Name or Server Host',
  teamSwitchProfileBtn: 'Switch',
  teamSwitchTeamTooltip: 'Switch to this team',
  teamServerUnreachableToast: 'Cannot reach Team Server at {origin}. Ensure it is running and try again.',
  teamOpenAdminTooltip: 'Team settings',
  teamSyncTooltip: 'Sync policies',
  teamReauthTooltip: 'Sign in again',
  teamManageProfileTooltip: 'Edit connection',
  teamLogoutProfileTooltip: 'Sign out',
  teamRemoveProfileTooltip: 'Unbind from this device',
  teamActiveBadge: 'Active',
  teamStandbyBadge: 'Standby',
  teamAuthRequiredBadge: 'Sign-In Required',
  teamRemoveProfileBtn: 'Unbind',
  teamRenameProfileBtn: 'Rename',
  teamReauthBtn: 'Sign In',
  teamIntegrationsTitle: 'Team Integrations & Tokens',
  teamIntegrationsDesc: 'Manage access tokens (Team MCP) and dedicated integration settings for this Team Server.',
  teamIntegrationsTooltip: 'Team integrations & tokens',
  teamIntegrationsNeedAuthHint: 'Please sign in to this Team Server before configuring its access tokens or integrations.',
  teamTokensListTitle: 'Access Tokens',
  teamTokensListDesc: 'Manage personal access tokens (yggit_pat_*) for connecting Claude Code, Cursor, or other external coding Agents to Team MCP.',
  teamTokensAddBtn: 'Add Token',
  teamTokensEmptyTitle: 'No access tokens yet',
  teamTokensEmptyDesc: 'Click "Add Token" at the top right to generate a personal Team MCP token.',
  teamTokensNavTooltip: 'Access tokens',
  teamTokenNewTitle: 'New Access Token',
  teamTokenNewDesc: 'Create a personal yggit_pat_* token with configurable validity period and MCP capabilities.',
  teamTokenEditTitle: 'Edit Access Token',
  teamTokenEditDesc: 'Update token label, expiration policy, or granted MCP capabilities.',
  teamTokenFieldName: 'Token Label',
  teamTokenFieldNameDesc: 'Identifies which workstation or coding Agent uses this token.',
  teamTokenFieldExpiry: 'Expiration',
  teamTokenFieldExpiryDesc: 'Set how long this token remains valid before requiring renewal.',
  teamTokenExpiryKeep: 'Keep current expiration',
  teamTokenExpiry7d: '7 days',
  teamTokenExpiry30d: '30 days',
  teamTokenExpiry90d: '90 days',
  teamTokenExpiry365d: '1 year',
  teamTokenExpiryNever: 'Never expires',
  teamTokenExpiryCustom: 'Custom days',
  teamTokenCustomDaysPlaceholder: 'Number of days (1–3650)',
  teamTokenFieldScopes: 'Capabilities (Scopes)',
  teamTokenFieldScopesDesc: 'Control what Team Brain MCP operations external Agents can run with this token.',
  teamTokenScopeReadLabel: 'Read team memory, MR index, specs & governance rules (mcp:read)',
  teamTokenScopeSpecialistLabel: 'Write episodic memory & report cross-machine branch activity (mcp:specialist)',
  teamTokenNeverExpiresBadge: 'Never expires',
  teamTokenExpiredBadge: 'Expired',
  teamTokenExpiresAtLabel: 'Expires {date}',
  teamTokenCreatedReadyTitle: 'Token generated — copy it now',
  teamTokenCreatedReadyDesc: 'For security, the plaintext secret will only be displayed once.',
  teamTokenCopyRawBtn: 'Copy Token',
  teamTokenCopiedRawToast: 'Copied access token',
  teamTokenSavedToast: 'Saved access token',
  teamTokenDeleteConfirmTitle: 'Revoke this access token?',
  teamTokenDeleteConfirmDesc: 'External Agents using this token will lose Team MCP access immediately.',
  teamTokenNotFoundDesc: 'Access token not found or already revoked.',
  teamAuthRequiredToast: 'Session for this Team Server expired or was signed out. Please sign in again.',
  teamManageServersMenu: 'Manage Team Servers',
  teamBackToListBtn: 'Back to List',
  teamWorkspaceSwitcherHeading: 'Workspaces',
  teamSaveAliasBtn: 'Save Alias',
  teamProfileRemovedToast: 'Unbound Team Server from this device',
  teamProfileRenamedToast: 'Updated Team alias',
  teamProfileLoggedOutToast: 'Signed out from Team Server',
  teamSwitchedWorkspaceToast: 'Switched to {name}',
  tabSecurity: 'Account Security',
  securitySectionDesc: 'Manage your personal Team account identity and sign-in password.',
  teamEditConnectionSecurityHint: 'To update your sign-in password, go to Account Security.',
  teamSwitchAccountBtn: 'Switch Account',
  teamAccountSecurityDisconnectedDesc: 'Connect and sign in to a Team Server workspace to manage your personal password and security settings.',
  teamAccountProfileTitle: 'Current Account',
  teamAccountProfileDesc: 'Identity currently authenticated on the active Team Server workspace.',
  teamPatManageBtn: 'Access Tokens',
  teamPasswordChangeTitle: 'Sign-in Password',
  teamPasswordChangeDesc: 'Verify your current password before setting a new password for this Team Server account.',
  teamPasswordManagedExternally: 'This account uses external SSO authentication; password changes are managed by your identity provider.',
  teamCurrentPasswordLabel: 'Current Password',
  teamCurrentPasswordDesc: 'Enter your existing password to authorize the update.',
  teamNewPasswordLabel: 'New Password',
  teamNewPasswordDesc: 'Minimum 8 characters.',
  teamConfirmPasswordLabel: 'Confirm New Password',
  teamConfirmPasswordDesc: 'Re-enter the new password to confirm.',
  teamChangePasswordBtn: 'Update Password',
  teamPasswordMinLengthErr: 'New password must be at least 8 characters',
  teamPasswordMismatchErr: 'The new passwords do not match',
  teamPasswordChangeFailed: 'Failed to update password',
  teamPasswordChangedToast: 'Password updated',
  team2faTitle: 'Two-Factor Authentication (2FA)',
  team2faDesc: 'Require a 6-digit TOTP authenticator code when signing in with username and password.',
  team2faEnabledBadge: 'Enabled',
  team2faDisabledBadge: 'Not Enabled',
  team2faEnabledToast: 'Two-factor authentication enabled',
  team2faDisabledToast: 'Two-factor authentication disabled',
  team2faRecoveryRegeneratedToast: 'Generated new recovery codes',
  team2faRecoveryCopiedToast: 'Copied recovery codes',
  team2faSecretCopiedToast: 'Copied setup key',
  team2faRecoveryReadyTitle: 'Save your backup recovery codes',
  team2faRecoveryReadyDesc: 'Store these single-use codes in a safe place. Each code can sign you in if you lose your authenticator app.',
  team2faCopyRecoveryBtn: 'Copy Codes',
  team2faScanQrHint: '1. Scan this QR code in Google Authenticator, 1Password, or Microsoft Authenticator.',
  team2faEnterVerifyHint: '2. Enter the 6-digit code shown in your app to confirm:',
  team2faVerifyEnableBtn: 'Verify & Enable',
  team2faNotConfiguredHint: 'Protect password sign-ins with an authenticator app.',
  team2faEnableBtn: 'Enable 2FA',
  team2faRecoveryRemainingLabel: '{count} unused recovery codes remaining',
  team2faRegenRecoveryBtn: 'Regenerate Codes',
  team2faDisableBtn: 'Disable 2FA',
  team2faCodePlaceholder: 'Enter 6-digit TOTP code',
  team2faConfirmRegenBtn: 'Generate New Codes',
  team2faDisableVerifyPlaceholder: 'Current password or 6-digit code',
  team2faConfirmDisableBtn: 'Confirm Disable',
  team2faCodeRequiredPrompt: 'Please enter your 6-digit 2FA authenticator or recovery code.',
  team2faCodeFieldLabel: '2FA Authenticator / Recovery Code',
  teamPasskeysTitle: 'Passkey Device Login (WebAuthn)',
  teamPasskeysDesc: 'Register Touch ID, Face ID, Windows Hello, or hardware security keys for passwordless Team login.',
  teamPasskeyNamePlaceholder: 'Device label (e.g. MacBook Touch ID)',
  teamPasskeyAddBtn: 'Register This Device',
  teamPasskeysEmptyHint: 'No device passkeys registered yet.',
  teamPasskeyLastUsedLabel: 'Added {created} · Last used {used}',
  teamPasskeyAddedToast: 'Device passkey registered',
  teamPasskeyRemovedToast: 'Passkey removed',
  teamPasskeyDeleteBtn: 'Remove',
  teamPasskeyDeleteConfirmTitle: 'Remove this device passkey?',
  teamPasskeyDeleteConfirmDesc: 'You will no longer be able to sign in with this passkey on that device.',
  teamLoginModePasskey: 'Device Passkey',
  teamPasskeyUsernameHintLabel: 'Username (Optional for discoverable passkey)',
  teamPasskeyLoginBtn: 'Sign in with Device Passkey',
  teamDevicesTitle: 'Logged-in Devices',
  teamDevicesDesc: 'Active Yggit Client sessions currently signed into your Team account.',
  teamDevicesEmptyHint: 'No active client device sessions found.',
  teamDeviceCurrentBadge: 'Current Device',
  teamDeviceActivityLabel: 'Signed in {created} · Active {lastUsed}',
  teamDeviceRevokeConfirmTitle: 'Sign out this device?',
  teamDeviceRevokeConfirmDesc: 'The client running on that device will lose access immediately and must sign in again.',
  teamDeviceRevokedToast: 'Device signed out',
  teamAdminConsoleTitle: 'Team Admin',
  adminOpenConsoleBtn: 'Team Admin Console',
  adminSwitchToPersonalBtn: 'Personal Settings',
  teamTokenWorkspaceTooltip: 'Current Team workspace',
  teamRadarToolbarLabel: 'Team Radar',
  teamRadarTitle: 'Team Conflict Radar',
  teamRadarDesc: 'Detected active teammate or parallel-machine branch overlaps and merge-tree conflict risks.',
  teamRadarRefreshBtn: 'Rescan',
  teamRadarConflictBadge: 'Merge conflict',
  teamRadarOverlapBadge: 'File overlap',
  teamRadarConflictFilesLabel: 'Predicted merge conflicts',
  teamRadarOverlapFilesLabel: 'Overlapping files',
  teamRadarFocusBranchBtn: 'Focus',
  teamRadarSelfMachineTag: 'Other device',
  teamRadarNotificationConflictTitle: 'Team merge conflict risk: {branch}',
  teamRadarNotificationOverlapTitle: 'Team file overlap: {branch}',
  teamRadarNotificationBody: '@{username} ({machine}) is modifying {count} shared path(s): {files}',
  teamRadarSidebarTooltip: 'Team conflict radar: @{username} ({machine}) · {count} file(s)',
  commitAttrAll: 'All',
  commitAttrHuman: 'User',
  commitAttrAgent: 'Agent',
  commitAttrAllGroups: 'All groups',
  commitAttrAllMembers: 'All members',
  commitAttrAllUsers: 'All users',
  commitAttrAllAgents: 'All agents',
  commitAttrClearBtn: 'Reset',
  commitAttrMatchCount: '{matched} / {total}',
  commitAttrBadgeTooltip: 'AI Agent commit · {agent}{task}',
  branchDecisionTitle: 'Decision Brief',
  branchDecisionAgentHumanCount: 'Agent {agent} · Human {human}',
  branchDecisionConfigBadge: 'Config {count}',
  branchDecisionApiBadge: 'API/Auth {count}',
  branchDecisionAiSummarizeBtn: 'AI Summary',
  branchDecisionAiSummarizing: 'Summarizing…',
  branchDecisionAiFailed: 'Failed to generate AI decision summary',
  branchDecisionQuickMrBtn: 'Quick MR',
  branchDecisionDeterministicNote: 'No config, API/auth, or collision risks detected. Ready to review or generate an AI brief.',
  branchInboxTitle: 'Inbox',
  branchInboxEmpty: 'No pending tasks',
  branchInboxConflictTag: 'Collision',
  branchInboxAgentReadyTag: 'Agent ready',
  branchInboxReviewTag: 'Pending review',
  branchInboxCommitsAhead: '+{count} ahead',
  ...teamCollabEn,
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
  teamSwitchToTeamBtn: '切换',
  teamSwitchedToPersonalToast: '已切换至个人视图（团队登录态已保留）',
  teamSwitchedToTeamToast: '已切换回团队视图',
  teamPersonalModeBadge: '个人视图',
  teamHeaderTagTeam: '团队',
  teamHeaderTagPersonal: '个人',
  teamServerOfflineBadge: '无法连接',
  automatedTaskBadge: '工作台自动任务',
  quotedCardBadge: '引用卡片',
  quotedMessageBadge: '引用消息',
  jumpToOriginBtn: '回到原位置',
  quotedOriginPruned: '原位置已超出当前历史范围',
  originHasReplyBelowHint: '该卡片已在下方生成处理结果',
  originJumpedHint: '已回到原卡片位置，查看后可一键返回',
  returnToReplyBtn: '返回结果处',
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
  teamAddServerBtn: '添加团队服务',
  teamNewServerTitle: '添加团队服务',
  teamNewServerDesc: '新增并绑定另一个 Yggit Team Server，支持顶栏一键切换不同团队工作区。',
  teamEditServerTitle: '管理团队连接：{name}',
  teamEditServerDesc: '修改团队显示别名，或为该团队服务器重新登录认证。',
  teamProfileLabelField: '显示别名（可选）',
  teamProfileLabelPlaceholder: '留空则自动使用服务端「团队名称」或域名',
  teamSwitchProfileBtn: '切换',
  teamSwitchTeamTooltip: '切换到该团队',
  teamServerUnreachableToast: '无法连接到团队服务 {origin}，请确认服务已启动后重试',
  teamOpenAdminTooltip: '团队管理',
  teamSyncTooltip: '同步策略',
  teamReauthTooltip: '重新登录',
  teamManageProfileTooltip: '编辑连接',
  teamLogoutProfileTooltip: '退出登录',
  teamRemoveProfileTooltip: '解绑连接（仅本机）',
  teamActiveBadge: '当前活跃',
  teamStandbyBadge: '已登录待命',
  teamAuthRequiredBadge: '需登录',
  teamRemoveProfileBtn: '解绑',
  teamRenameProfileBtn: '重命名',
  teamReauthBtn: '重新登录',
  teamIntegrationsTitle: '团队接入与扩展配置',
  teamIntegrationsDesc: '管理该团队专属的外部编码 Agent 接入令牌 (Team MCP) 及后续扩展集成配置。',
  teamIntegrationsTooltip: '接入与令牌',
  teamIntegrationsNeedAuthHint: '请先登录该团队服务器，再查看或签发其专属接入令牌与扩展配置。',
  teamTokensListTitle: '接入令牌管理',
  teamTokensListDesc: '管理该团队下签发的 yggit_pat_* 个人接入令牌，供本机 Claude Code、Cursor 等外部编码 Agent 连接 Team MCP。',
  teamTokensAddBtn: '添加令牌',
  teamTokensEmptyTitle: '暂无接入令牌',
  teamTokensEmptyDesc: '点击右上角「添加令牌」签发用于外部编码 Agent 的 Team MCP 接入令牌。',
  teamTokensNavTooltip: '令牌管理',
  teamTokenNewTitle: '新增接入令牌',
  teamTokenNewDesc: '创建团队专属 yggit_pat_* 令牌，可自定义生效时长与 MCP 能力范围。',
  teamTokenEditTitle: '编辑接入令牌',
  teamTokenEditDesc: '修改令牌备注名称、失效时间策略或授予的 MCP 能力权限。',
  teamTokenFieldName: '令牌备注',
  teamTokenFieldNameDesc: '用于区分当前令牌所在的设备或外部 Agent 工具。',
  teamTokenFieldExpiry: '生效时间',
  teamTokenFieldExpiryDesc: '设置令牌的有效期限，过期后服务端将自动拒绝访问。',
  teamTokenExpiryKeep: '保持当前过期时间不变',
  teamTokenExpiry7d: '7 天后过期',
  teamTokenExpiry30d: '30 天后过期',
  teamTokenExpiry90d: '90 天后过期',
  teamTokenExpiry365d: '1 年后过期',
  teamTokenExpiryNever: '永不过期',
  teamTokenExpiryCustom: '自定义天数',
  teamTokenCustomDaysPlaceholder: '有效天数（1–3650）',
  teamTokenFieldScopes: '能力权限',
  teamTokenFieldScopesDesc: '控制外部 Agent 持此令牌调用 Team MCP 时允许执行的操作范围。',
  teamTokenScopeReadLabel: '读取团队记忆、历史 MR 检索、规范文档与并发感知（mcp:read）',
  teamTokenScopeSpecialistLabel: '写入冲突经验记忆与上报活跃分支改动（mcp:specialist）',
  teamTokenNeverExpiresBadge: '永不过期',
  teamTokenExpiredBadge: '已过期',
  teamTokenExpiresAtLabel: '有效期至 {date}',
  teamTokenCreatedReadyTitle: '令牌已生成，请立即复制保存',
  teamTokenCreatedReadyDesc: '出于安全考虑，明文令牌仅在本次创建时完整展示一次。',
  teamTokenCopyRawBtn: '复制令牌',
  teamTokenCopiedRawToast: '已复制接入令牌',
  teamTokenSavedToast: '已保存令牌设置',
  teamTokenDeleteConfirmTitle: '确认撤销该令牌？',
  teamTokenDeleteConfirmDesc: '撤销后使用该令牌的外部 Agent 将立即失去此团队的 MCP 访问权限。',
  teamTokenNotFoundDesc: '未找到该令牌，可能已被撤销。',
  teamAuthRequiredToast: '该团队登录凭证已退出或过期，请重新登录。',
  teamManageServersMenu: '团队连接管理',
  teamBackToListBtn: '返回列表',
  teamWorkspaceSwitcherHeading: '工作区切换',
  teamSaveAliasBtn: '保存别名',
  teamProfileRemovedToast: '已从本机解绑该团队服务',
  teamProfileRenamedToast: '已更新团队别名',
  teamProfileLoggedOutToast: '已退出该团队登录',
  teamSwitchedWorkspaceToast: '已切换至：{name}',
  tabSecurity: '个人安全',
  securitySectionDesc: '查看当前团队账号身份并修改个人登录密码。',
  teamEditConnectionSecurityHint: '如需修改个人登录密码，请前往「个人安全」页面。',
  teamSwitchAccountBtn: '切换账号',
  teamAccountSecurityDisconnectedDesc: '请先连接并登录团队服务工作区，再管理个人登录密码与安全设置。',
  teamAccountProfileTitle: '当前账号信息',
  teamAccountProfileDesc: '当前活跃团队工作区已登录的身份凭证。',
  teamPatManageBtn: '接入令牌',
  teamPasswordChangeTitle: '修改登录密码',
  teamPasswordChangeDesc: '验证当前密码后可为该团队账号设置新的登录密码。',
  teamPasswordManagedExternally: '当前账号使用外部单点登录认证，密码由外部身份系统统一管理。',
  teamCurrentPasswordLabel: '当前密码',
  teamCurrentPasswordDesc: '输入当前正在使用的登录密码以验证身份。',
  teamNewPasswordLabel: '新密码',
  teamNewPasswordDesc: '长度不少于 8 位字符。',
  teamConfirmPasswordLabel: '确认新密码',
  teamConfirmPasswordDesc: '再次输入新密码以确认一致。',
  teamChangePasswordBtn: '更新密码',
  teamPasswordMinLengthErr: '新密码长度不能少于 8 位字符',
  teamPasswordMismatchErr: '两次输入的新密码不一致',
  teamPasswordChangeFailed: '修改密码失败',
  teamPasswordChangedToast: '登录密码已更新',
  team2faTitle: '双重身份验证 (2FA)',
  team2faDesc: '使用用户名密码登录时要求提供 6 位 TOTP 动态验证码（兼容 Google Authenticator / 1Password）。',
  team2faEnabledBadge: '已开启',
  team2faDisabledBadge: '未开启',
  team2faEnabledToast: '已开启双重身份验证',
  team2faDisabledToast: '已关闭双重身份验证',
  team2faRecoveryRegeneratedToast: '已重新生成备用恢复码',
  team2faRecoveryCopiedToast: '已复制恢复码',
  team2faSecretCopiedToast: '已复制密钥',
  team2faRecoveryReadyTitle: '请妥善保存备用恢复码',
  team2faRecoveryReadyDesc: '每个恢复码仅可使用一次；当验证器应用遗失时可用于应急登录。',
  team2faCopyRecoveryBtn: '复制全部恢复码',
  team2faScanQrHint: '1. 使用 Google Authenticator、1Password 或微软验证器扫描下方二维码：',
  team2faEnterVerifyHint: '2. 输入验证器显示的 6 位动态验证码以激活：',
  team2faVerifyEnableBtn: '验证并开启',
  team2faNotConfiguredHint: '绑定验证器应用为团队密码登录增加动态码保护。',
  team2faEnableBtn: '开启 2FA',
  team2faRecoveryRemainingLabel: '剩余 {count} 个未使用恢复码',
  team2faRegenRecoveryBtn: '重置恢复码',
  team2faDisableBtn: '关闭 2FA',
  team2faCodePlaceholder: '输入 6 位动态验证码',
  team2faConfirmRegenBtn: '生成新恢复码',
  team2faDisableVerifyPlaceholder: '输入当前密码或 6 位动态码',
  team2faConfirmDisableBtn: '确认关闭',
  team2faCodeRequiredPrompt: '当前账号已开启 2FA，请输入 6 位动态验证码或备用恢复码。',
  team2faCodeFieldLabel: '2FA 动态验证码 / 恢复码',
  teamPasskeysTitle: '设备通行密钥登录 (Passkey / WebAuthn)',
  teamPasskeysDesc: '注册当前设备的 Touch ID、Windows Hello 或硬件安全密钥，用于无密码设备快速登录。',
  teamPasskeyNamePlaceholder: '设备名称（例如 MacBook Touch ID）',
  teamPasskeyAddBtn: '注册当前设备',
  teamPasskeysEmptyHint: '暂未注册任何设备通行密钥。',
  teamPasskeyLastUsedLabel: '注册于 {created} · 最近使用 {used}',
  teamPasskeyAddedToast: '已注册设备通行密钥',
  teamPasskeyRemovedToast: '已移除通行密钥',
  teamPasskeyDeleteBtn: '移除',
  teamPasskeyDeleteConfirmTitle: '确认移除该设备通行密钥？',
  teamPasskeyDeleteConfirmDesc: '移除后将无法再通过该设备通行密钥无密码登录当前团队。',
  teamLoginModePasskey: '设备通行密钥',
  teamPasskeyUsernameHintLabel: '用户名（使用可发现密钥时可留空）',
  teamPasskeyLoginBtn: '使用设备通行密钥登录',
  teamDevicesTitle: '已登录设备',
  teamDevicesDesc: '管理当前已登录本团队账号的所有 Yggit Client 客户端会话设备。',
  teamDevicesEmptyHint: '暂无活跃的客户端设备会话。',
  teamDeviceCurrentBadge: '当前设备',
  teamDeviceActivityLabel: '登录于 {created} · 最近活跃 {lastUsed}',
  teamDeviceRevokeConfirmTitle: '确认下线该设备？',
  teamDeviceRevokeConfirmDesc: '下线后该设备上的客户端将立即失去访问凭证并需要重新登录。',
  teamDeviceRevokedToast: '已下线该设备',
  teamAdminConsoleTitle: '团队管理',
  adminOpenConsoleBtn: '团队管理后台',
  adminSwitchToPersonalBtn: '个人设置',
  teamTokenWorkspaceTooltip: '当前所属团队工作区',
  teamRadarToolbarLabel: '团队雷达',
  teamRadarTitle: '跨机团队冲突雷达',
  teamRadarDesc: '检测到同仓库队友或另一台设备上的并行分支存在重叠改动或预合并冲突风险。',
  teamRadarRefreshBtn: '重新扫描',
  teamRadarConflictBadge: '合并冲突风险',
  teamRadarOverlapBadge: '文件改动重叠',
  teamRadarConflictFilesLabel: '预判冲突文件',
  teamRadarOverlapFilesLabel: '同时改动文件',
  teamRadarFocusBranchBtn: '聚焦分支',
  teamRadarSelfMachineTag: '其他设备',
  teamRadarNotificationConflictTitle: '团队冲突预警：{branch}',
  teamRadarNotificationOverlapTitle: '团队文件撞车提醒：{branch}',
  teamRadarNotificationBody: '@{username}（{machine}）也在修改 {count} 个相关路径：{files}',
  teamRadarSidebarTooltip: '团队冲突雷达：@{username}（{machine}）· {count} 个相关文件',
  commitAttrAll: '全部',
  commitAttrHuman: '用户提交',
  commitAttrAgent: 'Agent 提交',
  commitAttrAllGroups: '全部分组',
  commitAttrAllMembers: '全部成员',
  commitAttrAllUsers: '全部用户',
  commitAttrAllAgents: '全部 Agent',
  commitAttrClearBtn: '重置',
  commitAttrMatchCount: '命中 {matched} / {total}',
  commitAttrBadgeTooltip: 'Agent 提交 · {agent}{task}',
  branchDecisionTitle: '决策摘要',
  branchDecisionAgentHumanCount: 'Agent {agent} · 人类 {human}',
  branchDecisionConfigBadge: '配置 {count}',
  branchDecisionApiBadge: '接口/鉴权 {count}',
  branchDecisionAiSummarizeBtn: 'AI 总结意图',
  branchDecisionAiSummarizing: '总结中…',
  branchDecisionAiFailed: '生成 AI 决策摘要失败',
  branchDecisionQuickMrBtn: 'Quick MR',
  branchDecisionDeterministicNote: '未发现配置、接口/鉴权或协作碰撞风险，可直接审查或生成 AI 摘要。',
  branchInboxTitle: '收件箱',
  branchInboxEmpty: '暂无待处理任务',
  branchInboxConflictTag: '撞车/冲突',
  branchInboxAgentReadyTag: 'Agent 待验收',
  branchInboxReviewTag: '待审变更',
  branchInboxCommitsAhead: '领先 {count} 提交',
  ...teamCollabZh,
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
  teamSwitchToTeamBtn: '切換',
  teamSwitchedToPersonalToast: '已切換至個人視圖（團隊登入狀態已保留）',
  teamSwitchedToTeamToast: '已切換回團隊視圖',
  teamPersonalModeBadge: '個人視圖',
  teamHeaderTagTeam: '團隊',
  teamHeaderTagPersonal: '個人',
  teamServerOfflineBadge: '無法連線',
  automatedTaskBadge: '工作台自動任務',
  quotedCardBadge: '引用卡片',
  quotedMessageBadge: '引用訊息',
  jumpToOriginBtn: '回到原位置',
  quotedOriginPruned: '原位置已超出目前歷史範圍',
  originHasReplyBelowHint: '該卡片已在下方產生處理結果',
  originJumpedHint: '已回到原卡片位置，查看後可一鍵返回',
  returnToReplyBtn: '返回結果處',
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
  teamAddServerBtn: '新增團隊服務',
  teamNewServerTitle: '新增團隊服務',
  teamNewServerDesc: '新增並綁定另一個 Yggit Team Server，支援頂欄一鍵切換不同團隊工作區。',
  teamEditServerTitle: '管理團隊連線：{name}',
  teamEditServerDesc: '修改團隊顯示別名，或為該團隊伺服器重新登入驗證。',
  teamProfileLabelField: '顯示別名（選填）',
  teamProfileLabelPlaceholder: '留空則自動使用伺服端「團隊名稱」或網域',
  teamSwitchProfileBtn: '切換',
  teamSwitchTeamTooltip: '切換至該團隊',
  teamServerUnreachableToast: '無法連線到團隊服務 {origin}，請確認服務已啟動後重試',
  teamOpenAdminTooltip: '團隊管理',
  teamSyncTooltip: '同步策略',
  teamReauthTooltip: '重新登入',
  teamManageProfileTooltip: '編輯連線',
  teamLogoutProfileTooltip: '登出',
  teamRemoveProfileTooltip: '解除綁定（僅本機）',
  teamActiveBadge: '目前活躍',
  teamStandbyBadge: '已登入待命',
  teamAuthRequiredBadge: '需登入',
  teamRemoveProfileBtn: '解除綁定',
  teamRenameProfileBtn: '重新命名',
  teamReauthBtn: '重新登入',
  teamIntegrationsTitle: '團隊接入與擴充設定',
  teamIntegrationsDesc: '管理該團隊專屬的外部編碼 Agent 接入權杖 (Team MCP) 及後續擴充整合設定。',
  teamIntegrationsTooltip: '接入與權杖',
  teamIntegrationsNeedAuthHint: '請先登入該團隊伺服器，再檢視或簽發其專屬接入權杖與擴充設定。',
  teamTokensListTitle: '接入權杖管理',
  teamTokensListDesc: '管理該團隊下簽發的 yggit_pat_* 個人接入權杖，供本機 Claude Code、Cursor 等外部編碼 Agent 連線 Team MCP。',
  teamTokensAddBtn: '新增權杖',
  teamTokensEmptyTitle: '尚無接入權杖',
  teamTokensEmptyDesc: '點擊右上角「新增權杖」簽發用於外部編碼 Agent 的 Team MCP 接入權杖。',
  teamTokensNavTooltip: '權杖管理',
  teamTokenNewTitle: '新增接入權杖',
  teamTokenNewDesc: '建立團隊專屬 yggit_pat_* 權杖，可自訂生效時長與 MCP 能力範圍。',
  teamTokenEditTitle: '編輯接入權杖',
  teamTokenEditDesc: '修改權杖備註名稱、失效時間策略或授予的 MCP 能力權限。',
  teamTokenFieldName: '權杖備註',
  teamTokenFieldNameDesc: '用於區分目前權杖所在的裝置或外部 Agent 工具。',
  teamTokenFieldExpiry: '生效時間',
  teamTokenFieldExpiryDesc: '設定權杖的有效期限，逾期後伺服端將自動拒絕存取。',
  teamTokenExpiryKeep: '保持目前過期時間不變',
  teamTokenExpiry7d: '7 天後過期',
  teamTokenExpiry30d: '30 天後過期',
  teamTokenExpiry90d: '90 天後過期',
  teamTokenExpiry365d: '1 年後過期',
  teamTokenExpiryNever: '永不過期',
  teamTokenExpiryCustom: '自訂天數',
  teamTokenCustomDaysPlaceholder: '有效天數（1–3650）',
  teamTokenFieldScopes: '能力權限',
  teamTokenFieldScopesDesc: '控制外部 Agent 持此權杖呼叫 Team MCP 時允許執行的操作範圍。',
  teamTokenScopeReadLabel: '讀取團隊記憶、歷史 MR 檢索、規範文件與並發感知（mcp:read）',
  teamTokenScopeSpecialistLabel: '寫入衝突經驗記憶與回報活躍分支異動（mcp:specialist）',
  teamTokenNeverExpiresBadge: '永不過期',
  teamTokenExpiredBadge: '已過期',
  teamTokenExpiresAtLabel: '有效期至 {date}',
  teamTokenCreatedReadyTitle: '權杖已產生，請立即複製儲存',
  teamTokenCreatedReadyDesc: '基於安全考量，明文權杖僅在本次建立時完整顯示一次。',
  teamTokenCopyRawBtn: '複製權杖',
  teamTokenCopiedRawToast: '已複製接入權杖',
  teamTokenSavedToast: '已儲存權杖設定',
  teamTokenDeleteConfirmTitle: '確認撤銷該權杖？',
  teamTokenDeleteConfirmDesc: '撤銷後使用該權杖的外部 Agent 將立即失去此團隊的 MCP 存取權限。',
  teamTokenNotFoundDesc: '找不到該權杖，可能已被撤銷。',
  teamAuthRequiredToast: '該團隊登入憑證已登出或逾期，請重新登入。',
  teamManageServersMenu: '團隊連線管理',
  teamBackToListBtn: '返回列表',
  teamWorkspaceSwitcherHeading: '工作區切換',
  teamSaveAliasBtn: '儲存別名',
  teamProfileRemovedToast: '已從本機解除綁定該團隊服務',
  teamProfileRenamedToast: '已更新團隊別名',
  teamProfileLoggedOutToast: '已登出該團隊',
  teamSwitchedWorkspaceToast: '已切換至：{name}',
  tabSecurity: '個人安全',
  securitySectionDesc: '檢視目前團隊帳號身分並修改個人登入密碼。',
  teamEditConnectionSecurityHint: '如需修改個人登入密碼，請前往「個人安全」頁面。',
  teamSwitchAccountBtn: '切換帳號',
  teamAccountSecurityDisconnectedDesc: '請先連線並登入團隊服務工作區，再管理個人登入密碼與安全設定。',
  teamAccountProfileTitle: '目前帳號資訊',
  teamAccountProfileDesc: '目前活躍團隊工作區已登入的身分憑證。',
  teamPatManageBtn: '接入權杖',
  teamPasswordChangeTitle: '修改登入密碼',
  teamPasswordChangeDesc: '驗證目前密碼後可為此團隊帳號設定新的登入密碼。',
  teamPasswordManagedExternally: '目前帳號使用外部單一登入驗證，密碼由外部身分系統統一管理。',
  teamCurrentPasswordLabel: '目前密碼',
  teamCurrentPasswordDesc: '輸入目前使用的登入密碼以驗證身分。',
  teamNewPasswordLabel: '新密碼',
  teamNewPasswordDesc: '長度不少於 8 位字元。',
  teamConfirmPasswordLabel: '確認新密碼',
  teamConfirmPasswordDesc: '再次輸入新密碼以確認一致。',
  teamChangePasswordBtn: '更新密碼',
  teamPasswordMinLengthErr: '新密碼長度不能少於 8 位字元',
  teamPasswordMismatchErr: '兩次輸入的新密碼不一致',
  teamPasswordChangeFailed: '修改密碼失敗',
  teamPasswordChangedToast: '登入密碼已更新',
  team2faTitle: '雙重身分驗證 (2FA)',
  team2faDesc: '使用帳號密碼登入時要求提供 6 位 TOTP 動態驗證碼（相容 Google Authenticator / 1Password）。',
  team2faEnabledBadge: '已啟用',
  team2faDisabledBadge: '未啟用',
  team2faEnabledToast: '已啟用雙重身分驗證',
  team2faDisabledToast: '已停用雙重身分驗證',
  team2faRecoveryRegeneratedToast: '已重新產生備用復原碼',
  team2faRecoveryCopiedToast: '已複製復原碼',
  team2faSecretCopiedToast: '已複製金鑰',
  team2faRecoveryReadyTitle: '請妥善保存備用復原碼',
  team2faRecoveryReadyDesc: '每個復原碼僅能使用一次；當驗證器遺失時可用於應急登入。',
  team2faCopyRecoveryBtn: '複製全部復原碼',
  team2faScanQrHint: '1. 使用 Google Authenticator、1Password 或微軟驗證器掃描下方 QR Code：',
  team2faEnterVerifyHint: '2. 輸入驗證器顯示的 6 位動態驗證碼以啟用：',
  team2faVerifyEnableBtn: '驗證並啟用',
  team2faNotConfiguredHint: '綁定驗證器為團隊密碼登入增加動態碼保護。',
  team2faEnableBtn: '啟用 2FA',
  team2faRecoveryRemainingLabel: '剩餘 {count} 個未使用復原碼',
  team2faRegenRecoveryBtn: '重設復原碼',
  team2faDisableBtn: '停用 2FA',
  team2faCodePlaceholder: '輸入 6 位動態驗證碼',
  team2faConfirmRegenBtn: '產生新復原碼',
  team2faDisableVerifyPlaceholder: '輸入目前密碼或 6 位動態碼',
  team2faConfirmDisableBtn: '確認停用',
  team2faCodeRequiredPrompt: '目前帳號已啟用 2FA，請輸入 6 位動態驗證碼或備用復原碼。',
  team2faCodeFieldLabel: '2FA 動態驗證碼 / 復原碼',
  teamPasskeysTitle: '裝置通行金鑰登入 (Passkey / WebAuthn)',
  teamPasskeysDesc: '註冊目前裝置的 Touch ID、Windows Hello 或硬體安全金鑰，用於無密碼裝置快速登入。',
  teamPasskeyNamePlaceholder: '裝置名稱（例如 MacBook Touch ID）',
  teamPasskeyAddBtn: '註冊目前裝置',
  teamPasskeysEmptyHint: '尚未註冊任何裝置通行金鑰。',
  teamPasskeyLastUsedLabel: '註冊於 {created} · 最近使用 {used}',
  teamPasskeyAddedToast: '已註冊裝置通行金鑰',
  teamPasskeyRemovedToast: '已移除通行金鑰',
  teamPasskeyDeleteBtn: '移除',
  teamPasskeyDeleteConfirmTitle: '確認移除該裝置通行金鑰？',
  teamPasskeyDeleteConfirmDesc: '移除後將無法再透過該裝置通行金鑰無密碼登入目前團隊。',
  teamLoginModePasskey: '裝置通行金鑰',
  teamPasskeyUsernameHintLabel: '帳號名稱（使用可探索金鑰時可留空）',
  teamPasskeyLoginBtn: '使用裝置通行金鑰登入',
  teamDevicesTitle: '已登入裝置',
  teamDevicesDesc: '管理目前已經登入本團隊帳號的所有 Yggit Client 用戶端工作階段裝置。',
  teamDevicesEmptyHint: '尚無活躍的用戶端裝置工作階段。',
  teamDeviceCurrentBadge: '目前裝置',
  teamDeviceActivityLabel: '登入於 {created} · 最近活躍 {lastUsed}',
  teamDeviceRevokeConfirmTitle: '確認登出該裝置？',
  teamDeviceRevokeConfirmDesc: '登出後該裝置上的用戶端將立即失去存取憑證並需要重新登入。',
  teamDeviceRevokedToast: '已登出該裝置',
  teamAdminConsoleTitle: '團隊管理',
  adminOpenConsoleBtn: '團隊管理後台',
  adminSwitchToPersonalBtn: '個人設定',
  teamTokenWorkspaceTooltip: '目前所屬團隊工作區',
  teamRadarToolbarLabel: '團隊雷達',
  teamRadarTitle: '跨機團隊衝突雷達',
  teamRadarDesc: '偵測到同倉庫隊友或另一台裝置上的平行分支存在重疊異動或預合併衝突風險。',
  teamRadarRefreshBtn: '重新掃描',
  teamRadarConflictBadge: '合併衝突風險',
  teamRadarOverlapBadge: '檔案異動重疊',
  teamRadarConflictFilesLabel: '預判衝突檔案',
  teamRadarOverlapFilesLabel: '同時異動檔案',
  teamRadarFocusBranchBtn: '聚焦分支',
  teamRadarSelfMachineTag: '其他裝置',
  teamRadarNotificationConflictTitle: '團隊衝突預警：{branch}',
  teamRadarNotificationOverlapTitle: '團隊檔案撞車提醒：{branch}',
  teamRadarNotificationBody: '@{username}（{machine}）也在修改 {count} 個相關路徑：{files}',
  teamRadarSidebarTooltip: '團隊衝突雷達：@{username}（{machine}）· {count} 個相關檔案',
  commitAttrAll: '全部',
  commitAttrHuman: '用戶提交',
  commitAttrAgent: 'Agent 提交',
  commitAttrAllGroups: '全部分組',
  commitAttrAllMembers: '全部成員',
  commitAttrAllUsers: '全部用戶',
  commitAttrAllAgents: '全部 Agent',
  commitAttrClearBtn: '重設',
  commitAttrMatchCount: '命中 {matched} / {total}',
  commitAttrBadgeTooltip: 'Agent 提交 · {agent}{task}',
  branchDecisionTitle: '決策摘要',
  branchDecisionAgentHumanCount: 'Agent {agent} · 人類 {human}',
  branchDecisionConfigBadge: '設定 {count}',
  branchDecisionApiBadge: '介面/驗證 {count}',
  branchDecisionAiSummarizeBtn: 'AI 總結意圖',
  branchDecisionAiSummarizing: '總結中…',
  branchDecisionAiFailed: '產生 AI 決策摘要失敗',
  branchDecisionQuickMrBtn: 'Quick MR',
  branchDecisionDeterministicNote: '未發現設定、介面/驗證或協作碰撞風險，可直接審查或產生 AI 摘要。',
  branchInboxTitle: '收件匣',
  branchInboxEmpty: '暫無待處理任務',
  branchInboxConflictTag: '撞車/衝突',
  branchInboxAgentReadyTag: 'Agent 待驗收',
  branchInboxReviewTag: '待審異動',
  branchInboxCommitsAhead: '領先 {count} 提交',
  ...teamCollabCht,
  ...teamGroupsCht,
  ...teamSkillsCht,
}
