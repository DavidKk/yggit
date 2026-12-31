import { mobilePulseCht, mobilePulseEn, type MobilePulseMessages, mobilePulseZh } from './mobile-pulse-locales'

export interface TeamGroupMessages extends MobilePulseMessages {
  teamAdminBackToList?: string
  teamAdminNavGroups?: string
  teamAdminGroupsDesc?: string
  teamAdminGroupsCardTitle?: string
  teamAdminGroupsCardDesc?: string
  teamAdminAddGroupBtn?: string
  teamAdminLoadingGroups?: string
  teamAdminGroupsEmptyTitle?: string
  teamAdminGroupsEmptyDesc?: string
  teamAdminGroupMemberCountBadge?: string
  teamAdminGroupNewTitle?: string
  teamAdminGroupNewDesc?: string
  teamAdminGroupEditTitle?: string
  teamAdminGroupEditDesc?: string
  teamAdminGroupFieldName?: string
  teamAdminGroupFieldNameDesc?: string
  teamAdminGroupFieldNamePlaceholder?: string
  teamAdminGroupFieldDesc?: string
  teamAdminGroupFieldDescSub?: string
  teamAdminGroupFieldDescPlaceholder?: string
  teamAdminGroupFieldMembers?: string
  teamAdminGroupFieldMembersHint?: string
  teamAdminGroupManageMembersBtn?: string
  teamAdminGroupMembersTitle?: string
  teamAdminGroupMembersDesc?: string
  teamAdminGroupAddMemberPlaceholder?: string
  teamAdminGroupAllMembersAdded?: string
  teamAdminGroupNoUsersHint?: string
  teamAdminGroupMembersEmptyTitle?: string
  teamAdminGroupMembersEmptyDesc?: string
  teamAdminUserAssignGroupPlaceholder?: string
  teamAdminSavedGroupToast?: string
  teamAdminGroupNotFoundDesc?: string
  teamAdminGroupDeleteConfirmTitle?: string
  teamAdminGroupDeleteConfirmDesc?: string
  teamAdminUserFieldUsernameDesc?: string
  teamAdminUserFieldDisplayNameDesc?: string
  teamAdminUserFieldPasswordDesc?: string
  teamAdminUserFieldRoleDesc?: string
  teamAdminUserFieldActiveDesc?: string
  teamAdminUserFieldGroups?: string
  teamAdminUserFieldGroupsDesc?: string
  teamAdminUserAddGroupPlaceholder?: string
  teamAdminUserFieldGroupsEmptyHint?: string
  teamAdminUserFilterAllGroups?: string
  teamAdminUserFilterUngrouped?: string
  teamAdminUsersFilteredEmpty?: string
  teamAdminKnowledgeFieldDocId?: string
  teamAdminKnowledgeFieldDocIdDesc?: string
  teamAdminKnowledgeFieldScope?: string
  teamAdminKnowledgeFieldScopeDesc?: string
  teamAdminKnowledgeFieldContent?: string
  teamAdminKnowledgeFieldContentDesc?: string
  teamAdminOAuthFieldProviderDesc?: string
  teamAdminOAuthFieldOriginDesc?: string
  teamAdminOAuthFieldDisplayNameDesc?: string
  teamAdminOAuthFieldFlowDesc?: string
  teamAdminOAuthFieldCallback?: string
  teamAdminOAuthFieldCallbackDesc?: string
  teamOAuthMissingForHostAdminToast?: string
  teamOAuthMissingForHostMismatchToast?: string
  teamOAuthMissingForHostMemberToast?: string
  mobileOnlineAuthTitle?: string
  mobileOnlineAuthHint?: string
  mobileBranchesDrawerBtn?: string
  mobileFilesDrawerBtn?: string
  mobileBackToCommitBtn?: string
  teamAdminOAuthFieldClientIdDesc?: string
  teamAdminOAuthFieldClientSecretDesc?: string
  teamAdminOAuthFieldEnabledDesc?: string
  teamAdminModelFieldPurposeDesc?: string
  teamAdminModelFieldProviderDesc?: string
  teamAdminModelFieldNameDesc?: string
  teamAdminModelFieldApiKeyDesc?: string
  teamAdminModelFieldModelIdDesc?: string
  teamAdminModelFieldDimensionsDesc?: string
  teamAdminModelSetDefaultDesc?: string
  teamAdminModelEnabledDesc?: string
}

export const teamGroupsEn: Required<TeamGroupMessages> = {
  ...mobilePulseEn,
  teamAdminBackToList: 'Back to List',
  teamAdminNavGroups: 'Group Management',
  teamAdminGroupsDesc: 'Organize team members into squads or functional groups.',
  teamAdminGroupsCardTitle: 'Group Management',
  teamAdminGroupsCardDesc: 'Manage member groups and assigned members.',
  teamAdminAddGroupBtn: 'Add Group',
  teamAdminLoadingGroups: 'Loading groups…',
  teamAdminGroupsEmptyTitle: 'No member groups yet',
  teamAdminGroupsEmptyDesc: 'Click "Add Group" at the top right to create a group.',
  teamAdminGroupMemberCountBadge: '{count} members',
  teamAdminGroupNewTitle: 'Add Group',
  teamAdminGroupNewDesc: 'Create a group first, then configure members separately.',
  teamAdminGroupEditTitle: 'Edit Group: {name}',
  teamAdminGroupEditDesc: 'Update group name and description.',
  teamAdminGroupFieldName: 'Group Name',
  teamAdminGroupFieldNameDesc: 'Unique display name for this team group.',
  teamAdminGroupFieldNamePlaceholder: 'e.g. Frontend Core',
  teamAdminGroupFieldDesc: 'Description',
  teamAdminGroupFieldDescSub: 'Optional ownership scope or summary.',
  teamAdminGroupFieldDescPlaceholder: 'Optional brief note',
  teamAdminGroupFieldMembers: 'Group Members',
  teamAdminGroupFieldMembersHint: 'Select members from the dropdown to add one by one.',
  teamAdminGroupManageMembersBtn: 'Manage Members',
  teamAdminGroupMembersTitle: 'Group Members: {name}',
  teamAdminGroupMembersDesc: 'Add or remove members belonging to this team group.',
  teamAdminGroupAddMemberPlaceholder: 'Select member to add…',
  teamAdminGroupAllMembersAdded: 'All members added',
  teamAdminGroupNoUsersHint: 'No team members available yet.',
  teamAdminGroupMembersEmptyTitle: 'No members in this group yet',
  teamAdminGroupMembersEmptyDesc: 'Select a member from the dropdown above to add them.',
  teamAdminUserAssignGroupPlaceholder: 'Assign group',
  teamAdminSavedGroupToast: 'Saved member group',
  teamAdminGroupNotFoundDesc: 'Group not found. It may have been deleted.',
  teamAdminGroupDeleteConfirmTitle: 'Delete group "{name}"?',
  teamAdminGroupDeleteConfirmDesc: 'Removes the group tag only; member accounts are kept.',
  teamAdminUserFieldUsernameDesc: 'Unique login identifier (cannot be changed after creation).',
  teamAdminUserFieldDisplayNameDesc: 'Name shown across team menus and reviews.',
  teamAdminUserFieldPasswordDesc: 'Initial sign-in password for this account.',
  teamAdminUserFieldRoleDesc: 'Controls workspace and /admin governance permissions.',
  teamAdminUserFieldActiveDesc: 'Disabled accounts cannot sign in or invoke Team APIs.',
  teamAdminUserFieldGroups: 'Member Groups',
  teamAdminUserFieldGroupsDesc: 'Assign one or more team groups to this member.',
  teamAdminUserAddGroupPlaceholder: 'Select group to add…',
  teamAdminUserFieldGroupsEmptyHint: 'No groups yet. Add groups in Group Management.',
  teamAdminUserFilterAllGroups: 'All Groups',
  teamAdminUserFilterUngrouped: 'Ungrouped',
  teamAdminUsersFilteredEmpty: 'No members match the selected group filter.',
  teamAdminKnowledgeFieldDocId: 'Document ID',
  teamAdminKnowledgeFieldDocIdDesc: 'Unique identifier used when updating or replacing chunks.',
  teamAdminKnowledgeFieldScope: 'Repository Scope',
  teamAdminKnowledgeFieldScopeDesc: 'Use * for all repositories or a specific host/org/repo.',
  teamAdminKnowledgeFieldContent: 'Markdown Spec',
  teamAdminKnowledgeFieldContentDesc: 'Split by headings and indexed into pgvector automatically.',
  teamAdminOAuthFieldProviderDesc: 'Select Git hosting provider protocol (cloud or self-hosted).',
  teamAdminOAuthFieldOriginDesc: 'Root URL of the platform, e.g. https://github.com or internal GitLab.',
  teamAdminOAuthFieldDisplayNameDesc: 'Label shown to members in platform auth settings (defaults to host).',
  teamAdminOAuthFieldFlowDesc: 'Auto-negotiate Device Flow or Authorization Code + PKCE.',
  teamAdminOAuthFieldCallback: 'Redirect URI',
  teamAdminOAuthFieldCallbackDesc: 'Register this callback URL in your Git platform OAuth Application (add one line per Web client domain if needed).',
  teamOAuthMissingForHostAdminToast: 'Team Server has no OAuth Application configured for {host} yet.',
  teamOAuthMissingForHostMismatchToast: 'Team Server has no OAuth Application for {host} (currently configured: {configured}). Check the platform domain in Team Admin → OAuth.',
  teamOAuthMissingForHostMemberToast: 'Team OAuth is not configured for {host} yet. Ask a Team Administrator to configure {host} in Team Admin → OAuth.',
  mobileOnlineAuthTitle: 'Authorize online to view repository',
  mobileOnlineAuthHint: 'Mobile browsers do not mount local Git folders. Authorize online below to inspect commits, file diffs, and marked lines.',
  mobileBranchesDrawerBtn: 'Branches & Refs',
  mobileFilesDrawerBtn: 'Changed Files',
  mobileBackToCommitBtn: 'Back to Commit Files',
  teamAdminOAuthFieldClientIdDesc: 'Public OAuth Application Client ID registered on the platform.',
  teamAdminOAuthFieldClientSecretDesc: 'Optional confidential secret, AES-256-GCM sealed on Team Server.',
  teamAdminOAuthFieldEnabledDesc: 'When disabled, hides this one-click OAuth entry on member clients.',
  teamAdminModelFieldPurposeDesc: 'Assign this channel to Chat, Specialist Agent, or pgvector Embedding.',
  teamAdminModelFieldProviderDesc: 'Select a cloud or self-hosted inference gateway preset.',
  teamAdminModelFieldNameDesc: 'Display name shown in team model lists (defaults to Model ID).',
  teamAdminModelFieldApiKeyDesc: 'Upstream API key, AES-256-GCM sealed on Team Server and never exposed.',
  teamAdminModelFieldModelIdDesc: 'Exact upstream model identifier sent in API requests.',
  teamAdminModelFieldDimensionsDesc: 'Must match the embedding output dimension of the selected model.',
  teamAdminModelSetDefaultDesc: 'Use as the default team model for the selected purpose.',
  teamAdminModelEnabledDesc: 'Pause routing team requests through this model channel when disabled.',
}

export const teamGroupsZh: Required<TeamGroupMessages> = {
  ...mobilePulseZh,
  teamAdminBackToList: '返回列表',
  teamAdminNavGroups: '分组管理',
  teamAdminGroupsDesc: '按职能或业务线管理团队人员分组。',
  teamAdminGroupsCardTitle: '分组管理',
  teamAdminGroupsCardDesc: '管理团队人员分组与成员归属。',
  teamAdminAddGroupBtn: '添加分组',
  teamAdminLoadingGroups: '正在加载分组…',
  teamAdminGroupsEmptyTitle: '暂无成员分组',
  teamAdminGroupsEmptyDesc: '点击右上角「添加分组」创建团队分组。',
  teamAdminGroupMemberCountBadge: '{count} 人',
  teamAdminGroupNewTitle: '添加分组',
  teamAdminGroupNewDesc: '先创建分组基本信息，后续可单独配置分组成员。',
  teamAdminGroupEditTitle: '编辑分组：{name}',
  teamAdminGroupEditDesc: '修改分组名称与职责说明。',
  teamAdminGroupFieldName: '分组名称',
  teamAdminGroupFieldNameDesc: '设置团队分组的唯一显示名称。',
  teamAdminGroupFieldNamePlaceholder: '例如：前端核心组',
  teamAdminGroupFieldDesc: '分组说明',
  teamAdminGroupFieldDescSub: '可选，简要说明该分组的职责范围。',
  teamAdminGroupFieldDescPlaceholder: '可选备注说明',
  teamAdminGroupFieldMembers: '分组成员',
  teamAdminGroupFieldMembersHint: '从下拉列表中选择成员逐个添加至当前分组。',
  teamAdminGroupManageMembersBtn: '配置成员',
  teamAdminGroupMembersTitle: '分组成员配置：{name}',
  teamAdminGroupMembersDesc: '为当前分组单独添加或移除归属成员。',
  teamAdminGroupAddMemberPlaceholder: '选择成员添加…',
  teamAdminGroupAllMembersAdded: '已添加全部成员',
  teamAdminGroupNoUsersHint: '暂无可选团队成员。',
  teamAdminGroupMembersEmptyTitle: '该分组暂无成员',
  teamAdminGroupMembersEmptyDesc: '可通过上方下拉列表选择团队成员添加到此分组。',
  teamAdminUserAssignGroupPlaceholder: '分配分组',
  teamAdminSavedGroupToast: '已保存团队分组',
  teamAdminGroupNotFoundDesc: '未找到该分组，可能已被删除。',
  teamAdminGroupDeleteConfirmTitle: '确认删除分组「{name}」？',
  teamAdminGroupDeleteConfirmDesc: '删除分组仅解除归属标签，不会删除成员账号。',
  teamAdminUserFieldUsernameDesc: '唯一登录账号标识，创建后不可更改。',
  teamAdminUserFieldDisplayNameDesc: '在协作面板与菜单中展示的成员名称。',
  teamAdminUserFieldPasswordDesc: '设置该成员的初始登录密码。',
  teamAdminUserFieldRoleDesc: '决定该成员的操作权限与管理台访问级别。',
  teamAdminUserFieldActiveDesc: '停用后该账号与个人令牌将无法访问团队服务。',
  teamAdminUserFieldGroups: '所属分组',
  teamAdminUserFieldGroupsDesc: '从下拉列表中逐个添加该成员归属的分组。',
  teamAdminUserAddGroupPlaceholder: '选择分组添加…',
  teamAdminUserFieldGroupsEmptyHint: '暂无分组，可先在「分组管理」中创建。',
  teamAdminUserFilterAllGroups: '全部分组',
  teamAdminUserFilterUngrouped: '未分组',
  teamAdminUsersFilteredEmpty: '当前分组筛选下暂无成员。',
  teamAdminKnowledgeFieldDocId: '文档标识 ID',
  teamAdminKnowledgeFieldDocIdDesc: '用于唯一标识与覆盖更新该篇规范文档。',
  teamAdminKnowledgeFieldScope: '仓库作用域',
  teamAdminKnowledgeFieldScopeDesc: '填 * 代表全局生效，或指定具体仓库路径。',
  teamAdminKnowledgeFieldContent: '规范内容 (Markdown)',
  teamAdminKnowledgeFieldContentDesc: '按标题自动切片并索引至 pgvector 供语义召回。',
  teamAdminOAuthFieldProviderDesc: '选择代码托管平台协议类型（支持公有云或内网自建实例）。',
  teamAdminOAuthFieldOriginDesc: '平台根地址，如 https://github.com 或内网 GitLab 域名。',
  teamAdminOAuthFieldDisplayNameDesc: '在成员端授权列表中展示的名称，留空默认使用域名。',
  teamAdminOAuthFieldFlowDesc: '推荐使用自动协商，兼容设备码与 PKCE 免密回调。',
  teamAdminOAuthFieldCallback: '回调地址 (Redirect URI)',
  teamAdminOAuthFieldCallbackDesc: '在 Git 平台创建 OAuth 应用时填入此回调地址（若有多个客户端访问域名可分行填写）。',
  teamOAuthMissingForHostAdminToast: '团队服务尚未配置 {host} 的 OAuth 应用。',
  teamOAuthMissingForHostMismatchToast: '团队服务尚未配置 {host} 的 OAuth 应用（当前仅配置了：{configured}，请检查团队后台 OAuth 的平台域名地址）。',
  teamOAuthMissingForHostMemberToast: '团队服务尚未配置 {host} 的免配 OAuth 应用，请联系管理员配置。',
  mobileOnlineAuthTitle: '在线授权查看代码仓库',
  mobileOnlineAuthHint: '当前设备浏览器不支持挂载本地目录，请点击下方在线授权直接查看提交记录、代码改动与标记行。',
  mobileBranchesDrawerBtn: '分支与引用',
  mobileFilesDrawerBtn: '改动文件',
  mobileBackToCommitBtn: '返回提交文件列表',
  teamAdminOAuthFieldClientIdDesc: '在平台 OAuth Applications 中注册获取的公开应用 ID。',
  teamAdminOAuthFieldClientSecretDesc: '机密客户端密钥（可选），服务端加密密封，永不下发客户端。',
  teamAdminOAuthFieldEnabledDesc: '停用后将暂停向团队成员客户端下发该免配授权入口。',
  teamAdminModelFieldPurposeDesc: '区分日常对话、冲突/MR 专职 Agent 或 pgvector 向量嵌入。',
  teamAdminModelFieldProviderDesc: '选择兼容的云端或私有化推理网关服务商预设。',
  teamAdminModelFieldNameDesc: '在团队模型列表中展示的渠道名称，留空默认使用模型 ID。',
  teamAdminModelFieldApiKeyDesc: '上游网关密钥，服务端 AES-256-GCM 密封存储，绝不暴露给客户端。',
  teamAdminModelFieldModelIdDesc: '调用上游接口时传入的具体模型标识。',
  teamAdminModelFieldDimensionsDesc: '需与所选 Embedding 模型输出维度一致，切换时自动同步索引。',
  teamAdminModelSetDefaultDesc: '作为当前用途（对话 / 专职 / 向量）的团队默认调用模型。',
  teamAdminModelEnabledDesc: '停用后将暂停通过该模型渠道转发团队请求。',
}

export const teamGroupsCht: Required<TeamGroupMessages> = {
  ...mobilePulseCht,
  teamAdminBackToList: '返回列表',
  teamAdminNavGroups: '分組管理',
  teamAdminGroupsDesc: '按職能或業務線管理團隊人員分組。',
  teamAdminGroupsCardTitle: '分組管理',
  teamAdminGroupsCardDesc: '管理團隊人員分組與成員歸屬。',
  teamAdminAddGroupBtn: '新增分組',
  teamAdminLoadingGroups: '正在載入分組…',
  teamAdminGroupsEmptyTitle: '尚無成員分組',
  teamAdminGroupsEmptyDesc: '點擊右上角「新增分組」建立團隊分組。',
  teamAdminGroupMemberCountBadge: '{count} 人',
  teamAdminGroupNewTitle: '新增分組',
  teamAdminGroupNewDesc: '先建立分組基本資訊，後續可單獨設定分組成員。',
  teamAdminGroupEditTitle: '編輯分組：{name}',
  teamAdminGroupEditDesc: '修改分組名稱與職責說明。',
  teamAdminGroupFieldName: '分組名稱',
  teamAdminGroupFieldNameDesc: '設定團隊分組的唯一顯示名稱。',
  teamAdminGroupFieldNamePlaceholder: '例如：前端核心組',
  teamAdminGroupFieldDesc: '分組說明',
  teamAdminGroupFieldDescSub: '選填，簡要說明該分組的職責範圍。',
  teamAdminGroupFieldDescPlaceholder: '選填備註說明',
  teamAdminGroupFieldMembers: '分組成員',
  teamAdminGroupFieldMembersHint: '從下拉清單中選擇成員逐個新增至目前分組。',
  teamAdminGroupManageMembersBtn: '設定成員',
  teamAdminGroupMembersTitle: '分組成員設定：{name}',
  teamAdminGroupMembersDesc: '為目前分組單獨新增或移除歸屬成員。',
  teamAdminGroupAddMemberPlaceholder: '選擇成員新增…',
  teamAdminGroupAllMembersAdded: '已新增全部成員',
  teamAdminGroupNoUsersHint: '尚無可選團隊成員。',
  teamAdminGroupMembersEmptyTitle: '此分組尚無成員',
  teamAdminGroupMembersEmptyDesc: '可透過上方下拉清單選擇團隊成員新增至此分組。',
  teamAdminUserAssignGroupPlaceholder: '分配分組',
  teamAdminSavedGroupToast: '已儲存團隊分組',
  teamAdminGroupNotFoundDesc: '找不到該分組，可能已被刪除。',
  teamAdminGroupDeleteConfirmTitle: '確認刪除分組「{name}」？',
  teamAdminGroupDeleteConfirmDesc: '刪除分組僅解除歸屬標籤，不會刪除成員帳號。',
  teamAdminUserFieldUsernameDesc: '唯一登入帳號識別，建立後不可更改。',
  teamAdminUserFieldDisplayNameDesc: '在協作面板與選單中展示的成員名稱。',
  teamAdminUserFieldPasswordDesc: '設定該成員的初始登入密碼。',
  teamAdminUserFieldRoleDesc: '決定該成員的操作權限與管理台存取級別。',
  teamAdminUserFieldActiveDesc: '停用後該帳號與個人權杖將無法存取團隊服務。',
  teamAdminUserFieldGroups: '所屬分組',
  teamAdminUserFieldGroupsDesc: '從下拉清單中逐個新增該成員歸屬的分組。',
  teamAdminUserAddGroupPlaceholder: '選擇分組新增…',
  teamAdminUserFieldGroupsEmptyHint: '尚無分組，可先在「分組管理」中建立。',
  teamAdminUserFilterAllGroups: '全部分組',
  teamAdminUserFilterUngrouped: '未分組',
  teamAdminUsersFilteredEmpty: '目前分組篩選下尚無成員。',
  teamAdminKnowledgeFieldDocId: '文件識別 ID',
  teamAdminKnowledgeFieldDocIdDesc: '用於唯一識別與覆蓋更新該篇規範文件。',
  teamAdminKnowledgeFieldScope: '儲存庫作用域',
  teamAdminKnowledgeFieldScopeDesc: '填 * 代表全域生效，或指定具體儲存庫路徑。',
  teamAdminKnowledgeFieldContent: '規範內容 (Markdown)',
  teamAdminKnowledgeFieldContentDesc: '按標題自動切片並索引至 pgvector 供語意召回。',
  teamAdminOAuthFieldProviderDesc: '選擇程式碼託管平台協定類型（支援公有雲或內網自建實例）。',
  teamAdminOAuthFieldOriginDesc: '平台根位址，如 https://github.com 或內網 GitLab 網域。',
  teamAdminOAuthFieldDisplayNameDesc: '在成員端授權清單中展示的名稱，留空預設使用網域。',
  teamAdminOAuthFieldFlowDesc: '建議使用自動協商，相容裝置碼與 PKCE 免密回呼。',
  teamAdminOAuthFieldCallback: '回呼位址 (Redirect URI)',
  teamAdminOAuthFieldCallbackDesc: '在 Git 平台建立 OAuth 應用時填入此回呼位址（若有多個用戶端存取網域可分行填寫）。',
  teamOAuthMissingForHostAdminToast: '團隊服務尚未設定 {host} 的 OAuth 應用。',
  teamOAuthMissingForHostMismatchToast: '團隊服務尚未設定 {host} 的 OAuth 應用（目前僅設定了：{configured}，請檢查團隊後台 OAuth 的平台網域位址）。',
  teamOAuthMissingForHostMemberToast: '團隊服務尚未設定 {host} 的免配 OAuth 應用，請聯絡管理員設定。',
  mobileOnlineAuthTitle: '線上授權檢視程式碼儲存庫',
  mobileOnlineAuthHint: '目前裝置瀏覽器不支援掛載本機目錄，請點擊下方線上授權直接檢視提交紀錄、程式碼變動與標記行。',
  mobileBranchesDrawerBtn: '分支與參照',
  mobileFilesDrawerBtn: '變動檔案',
  mobileBackToCommitBtn: '返回提交檔案清單',
  teamAdminOAuthFieldClientIdDesc: '在平台 OAuth Applications 中註冊取得的公開應用 ID。',
  teamAdminOAuthFieldClientSecretDesc: '機密用戶端金鑰（選填），伺服端加密密封，永不下發用戶端。',
  teamAdminOAuthFieldEnabledDesc: '停用後將暫停向團隊成員用戶端下發該免配授權入口。',
  teamAdminModelFieldPurposeDesc: '區分日常對話、衝突/MR 專職 Agent 或 pgvector 向量嵌入。',
  teamAdminModelFieldProviderDesc: '選擇相容的雲端或私有化推論閘道服務商預設。',
  teamAdminModelFieldNameDesc: '在團隊模型清單中展示的渠道名稱，留空預設使用模型 ID。',
  teamAdminModelFieldApiKeyDesc: '上游閘道金鑰，伺服端 AES-256-GCM 密封儲存，絕不暴露給用戶端。',
  teamAdminModelFieldModelIdDesc: '呼叫上游介面時傳入的具體模型識別。',
  teamAdminModelFieldDimensionsDesc: '需與所選 Embedding 模型輸出維度一致，切換時自動同步索引。',
  teamAdminModelSetDefaultDesc: '作為目前用途（對話 / 專職 / 向量）的團隊預設呼叫模型。',
  teamAdminModelEnabledDesc: '停用後將暫停透過該模型渠道轉發團隊請求。',
}
