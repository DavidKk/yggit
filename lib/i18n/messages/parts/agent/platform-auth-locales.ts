import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

export type PlatformAuthLocaleKeys = Pick<
  GitAgentMessages,
  | 'tabAuth'
  | 'authSectionDesc'
  | 'authRuntimeLocalBadge'
  | 'authRuntimeEdgeBadge'
  | 'authBuiltinCardTitle'
  | 'authBuiltinCardDesc'
  | 'authTeamCardTitle'
  | 'authTeamCardDesc'
  | 'authPatCardTitle'
  | 'authPatCardDesc'
  | 'authAddPatBtn'
  | 'authBadgeBuiltin'
  | 'authBadgeTeam'
  | 'authBadgeOAuth'
  | 'authBadgePat'
  | 'authBadgeConnected'
  | 'authBadgeUnconnected'
  | 'authConnectOAuthBtn'
  | 'authReauthorizeOAuthBtn'
  | 'authUsePatInsteadBtn'
  | 'authUpdatePatBtn'
  | 'authRevokeBtn'
  | 'authOAuthUnconfiguredHint'
  | 'authPatEmptyTitle'
  | 'authPatEmptyDesc'
  | 'authRevokeConfirmTitle'
  | 'authRevokeConfirmDesc'
  | 'authRevokeConfirmBtn'
  | 'authRevokedSuccess'
  | 'authConnectedSuccess'
  | 'authPatModalAddTitle'
  | 'authPatModalEditTitle'
  | 'authPatModalDesc'
  | 'authPatFieldProvider'
  | 'authPatFieldOrigin'
  | 'authPatFieldOriginPlaceholder'
  | 'authPatFieldOriginHint'
  | 'authPatFieldToken'
  | 'authPatFieldTokenPlaceholder'
  | 'authPatOpenCreateLink'
  | 'authPatVerifyAndSaveBtn'
  | 'authDeviceModalTitle'
  | 'authDeviceModalDesc'
  | 'authDeviceCodeLabel'
  | 'authDeviceCodeCopied'
  | 'authDeviceOpenBrowserBtn'
  | 'authDevicePollingHint'
  | 'authDeviceExpiredError'
  | 'authDeviceDeniedError'
  | 'authDeviceRetryBtn'
>

export const platformAuthZh: PlatformAuthLocaleKeys = {
  tabAuth: '授权管理',
  authSectionDesc: '集中管理个人在 GitHub 与 GitLab 平台的账号授权；授权一次后，同域名下的所有仓库同步与合并请求审查自动免登生效。',
  authRuntimeLocalBadge: '本地凭证库',
  authRuntimeEdgeBadge: '浏览器加密保险箱',
  authBuiltinCardTitle: '官方平台一键授权',
  authBuiltinCardDesc: '公网 GitHub 与 GitLab 官方内置平台，无需自行创建 OAuth 应用，点击即可绑定个人账号或随时清除授权。',
  authTeamCardTitle: '团队预设企业平台',
  authTeamCardDesc: '由团队管理端统一配置的私有 GitLab / GitHub Enterprise 实例，点击即可绑定你的个人账号。',
  authPatCardTitle: '个人访问令牌（Personal Access Token）',
  authPatCardDesc: '手动添加内网私有 GitLab / GitHub Enterprise 或细粒度个人令牌；验证保存后该域名下所有仓库永久自动复用。',
  authAddPatBtn: '添加个人令牌',
  authBadgeBuiltin: '官方内置',
  authBadgeTeam: '团队预设',
  authBadgeOAuth: 'OAuth 授权',
  authBadgePat: '个人令牌 (PAT)',
  authBadgeConnected: '已授权',
  authBadgeUnconnected: '未授权',
  authConnectOAuthBtn: '一键授权',
  authReauthorizeOAuthBtn: '重新授权',
  authUsePatInsteadBtn: '填写令牌',
  authUpdatePatBtn: '更新令牌',
  authRevokeBtn: '清除授权',
  authOAuthUnconfiguredHint: '当前构建尚未注入官方 OAuth Client ID，可直接使用个人令牌授权',
  authPatEmptyTitle: '暂未添加个人访问令牌',
  authPatEmptyDesc: '连接公司内网自建 GitLab / GitHub Enterprise 或使用细粒度权限令牌时，点击右上角「添加个人令牌」即可一次配置、全局生效。',
  authRevokeConfirmTitle: '确认清除此平台授权？',
  authRevokeConfirmDesc: '清除 {origin} 的个人授权后，已保存的令牌将被立即移除，后续访问该域名下的私有仓库或合并请求时需重新授权。',
  authRevokeConfirmBtn: '确认清除',
  authRevokedSuccess: '已清除 {origin} 的个人授权',
  authConnectedSuccess: '已授权 {origin}（@{username}）',
  authPatModalAddTitle: '添加个人访问令牌（PAT）',
  authPatModalEditTitle: '更新个人访问令牌（PAT）',
  authPatModalDesc: '仅需填写平台地址与个人令牌，验证通过后同域名下的所有项目自动免授权使用。',
  authPatFieldProvider: '托管平台',
  authPatFieldOrigin: '服务地址',
  authPatFieldOriginPlaceholder: '例如 https://git.example.com（可直接粘贴仓库克隆地址自动提取）',
  authPatFieldOriginHint: '支持公网地址或企业内网自建域名；粘贴完整仓库链接时会自动截取标准域名。',
  authPatFieldToken: '个人访问令牌 (Access Token)',
  authPatFieldTokenPlaceholder: '粘贴 ghp_... / github_pat_... / glpat-...',
  authPatOpenCreateLink: '去生成令牌（已预填权限）',
  authPatVerifyAndSaveBtn: '验证并保存',
  authDeviceModalTitle: '连接 {platform} 账号',
  authDeviceModalDesc: '无需配置回调端口或应用密钥，在浏览器打开官方授权页并输入下方一次性设备验证码即可完成绑定。',
  authDeviceCodeLabel: '一次性设备验证码',
  authDeviceCodeCopied: '验证码已复制到剪贴板',
  authDeviceOpenBrowserBtn: '打开 {platform} 验证页并授权',
  authDevicePollingHint: '正在等待浏览器中确认授权…确认后将自动完成登录',
  authDeviceExpiredError: '设备验证码已过期，请点击重新获取。',
  authDeviceDeniedError: '你已在浏览器中取消了本次授权。',
  authDeviceRetryBtn: '重新获取验证码',
}

export const platformAuthCht: PlatformAuthLocaleKeys = {
  tabAuth: '授權管理',
  authSectionDesc: '集中管理個人在 GitHub 與 GitLab 平台的帳號授權；授權一次後，同網域下的所有倉庫同步與合併請求審查自動免登生效。',
  authRuntimeLocalBadge: '本機憑證庫',
  authRuntimeEdgeBadge: '瀏覽器加密保險箱',
  authBuiltinCardTitle: '官方平台一鍵授權',
  authBuiltinCardDesc: '公網 GitHub 與 GitLab 官方內建平台，無需自行建立 OAuth 應用，點擊即可綁定個人帳號或隨時清除授權。',
  authTeamCardTitle: '團隊預設企業平台',
  authTeamCardDesc: '由團隊管理端統一設定的私有 GitLab / GitHub Enterprise 執行個體，點擊即可綁定你的個人帳號。',
  authPatCardTitle: '個人存取權杖（Personal Access Token）',
  authPatCardDesc: '手動新增內網私有 GitLab / GitHub Enterprise 或細粒度個人權杖；驗證儲存後該網域下所有倉庫永久自動複用。',
  authAddPatBtn: '新增個人權杖',
  authBadgeBuiltin: '官方內建',
  authBadgeTeam: '團隊預設',
  authBadgeOAuth: 'OAuth 授權',
  authBadgePat: '個人權杖 (PAT)',
  authBadgeConnected: '已授權',
  authBadgeUnconnected: '未授權',
  authConnectOAuthBtn: '一鍵授權',
  authReauthorizeOAuthBtn: '重新授權',
  authUsePatInsteadBtn: '填寫權杖',
  authUpdatePatBtn: '更新權杖',
  authRevokeBtn: '清除授權',
  authOAuthUnconfiguredHint: '目前建置尚未注入官方 OAuth Client ID，可直接使用個人權杖授權',
  authPatEmptyTitle: '尚未新增個人存取權杖',
  authPatEmptyDesc: '連線公司內網自建 GitLab / GitHub Enterprise 或使用細粒度權限權杖時，點擊右上角「新增個人權杖」即可一次設定、全域生效。',
  authRevokeConfirmTitle: '確認清除此平台授權？',
  authRevokeConfirmDesc: '清除 {origin} 的個人授權後，已儲存的權杖將被立即移除，後續存取該網域下的私有倉庫或合併請求時需重新授權。',
  authRevokeConfirmBtn: '確認清除',
  authRevokedSuccess: '已清除 {origin} 的個人授權',
  authConnectedSuccess: '已授權 {origin}（@{username}）',
  authPatModalAddTitle: '新增個人存取權杖（PAT）',
  authPatModalEditTitle: '更新個人存取權杖（PAT）',
  authPatModalDesc: '僅需填寫平台位址與個人權杖，驗證通過後同網域下的所有專案自動免授權使用。',
  authPatFieldProvider: '託管平台',
  authPatFieldOrigin: '服務位址',
  authPatFieldOriginPlaceholder: '例如 https://git.example.com（可直接貼上倉庫複製位址自動擷取）',
  authPatFieldOriginHint: '支援公網位址或企業內網自建網域；貼上完整倉庫連結時會自動擷取標準網域。',
  authPatFieldToken: '個人存取權杖 (Access Token)',
  authPatFieldTokenPlaceholder: '貼上 ghp_... / github_pat_... / glpat-...',
  authPatOpenCreateLink: '前往產生權杖（已預填權限）',
  authPatVerifyAndSaveBtn: '驗證並儲存',
  authDeviceModalTitle: '連結 {platform} 帳號',
  authDeviceModalDesc: '無需設定回呼連接埠或應用金鑰，在瀏覽器開啟官方授權頁並輸入下方一次性裝置驗證碼即可完成綁定。',
  authDeviceCodeLabel: '一次性裝置驗證碼',
  authDeviceCodeCopied: '驗證碼已複製到剪貼簿',
  authDeviceOpenBrowserBtn: '開啟 {platform} 驗證頁並授權',
  authDevicePollingHint: '正在等待瀏覽器中確認授權…確認後將自動完成登入',
  authDeviceExpiredError: '裝置驗證碼已過期，請點擊重新取得。',
  authDeviceDeniedError: '你已在瀏覽器中取消了本次授權。',
  authDeviceRetryBtn: '重新取得驗證碼',
}

export const platformAuthEn: PlatformAuthLocaleKeys = {
  tabAuth: 'Authorization',
  authSectionDesc: 'Manage your personal GitHub and GitLab account authorizations in one place. Once authorized, all repositories under the same host reuse it automatically.',
  authRuntimeLocalBadge: 'Local Credential Store',
  authRuntimeEdgeBadge: 'Browser Encrypted Vault',
  authBuiltinCardTitle: 'Official One-Click OAuth',
  authBuiltinCardDesc: 'Built-in public GitHub and GitLab platforms. Connect your personal account in one click or revoke access anytime without creating an OAuth App.',
  authTeamCardTitle: 'Team Enterprise Platforms',
  authTeamCardDesc: 'Self-hosted GitLab or GitHub Enterprise instances configured by your team administrator. Click to bind your personal account.',
  authPatCardTitle: 'Personal Access Tokens (PAT)',
  authPatCardDesc:
    'Add tokens for self-hosted enterprise GitLab / GitHub Enterprise or fine-grained personal scopes. Verified tokens apply automatically across all matching repositories.',
  authAddPatBtn: 'Add Personal Token',
  authBadgeBuiltin: 'Official',
  authBadgeTeam: 'Team Preset',
  authBadgeOAuth: 'OAuth',
  authBadgePat: 'Personal Token (PAT)',
  authBadgeConnected: 'Authorized',
  authBadgeUnconnected: 'Not connected',
  authConnectOAuthBtn: 'Authorize',
  authReauthorizeOAuthBtn: 'Re-authorize',
  authUsePatInsteadBtn: 'Use Token',
  authUpdatePatBtn: 'Update Token',
  authRevokeBtn: 'Clear Auth',
  authOAuthUnconfiguredHint: 'Official OAuth Client ID is not configured in this build; authorize via Personal Token instead',
  authPatEmptyTitle: 'No Personal Access Tokens Added',
  authPatEmptyDesc: 'Click "Add Personal Token" above to connect a self-hosted GitLab / GitHub Enterprise domain or bind a fine-grained token once for all projects.',
  authRevokeConfirmTitle: 'Clear authorization for this platform?',
  authRevokeConfirmDesc:
    'Clearing your authorization for {origin} removes the saved token immediately. Future private sync or MR reviews on this host will require re-authorization.',
  authRevokeConfirmBtn: 'Clear Authorization',
  authRevokedSuccess: 'Cleared personal authorization for {origin}',
  authConnectedSuccess: 'Authorized {origin} (@{username})',
  authPatModalAddTitle: 'Add Personal Access Token (PAT)',
  authPatModalEditTitle: 'Update Personal Access Token (PAT)',
  authPatModalDesc: 'Enter the platform URL and your Personal Access Token. Once verified, every repository on this host reuses it automatically.',
  authPatFieldProvider: 'Platform',
  authPatFieldOrigin: 'Service URL',
  authPatFieldOriginPlaceholder: 'e.g. https://git.example.com (paste a full repo URL to extract domain automatically)',
  authPatFieldOriginHint: 'Supports public hosts or self-hosted domains. Pasting a full HTTPS/SSH clone URL extracts the origin automatically.',
  authPatFieldToken: 'Personal Access Token',
  authPatFieldTokenPlaceholder: 'Paste ghp_... / github_pat_... / glpat-...',
  authPatOpenCreateLink: 'Generate Token (scopes pre-filled)',
  authPatVerifyAndSaveBtn: 'Verify & Save',
  authDeviceModalTitle: 'Connect {platform} Account',
  authDeviceModalDesc: 'No callback port or client secret required. Open the official verification page in your browser and enter the one-time device code below.',
  authDeviceCodeLabel: 'One-Time Device Code',
  authDeviceCodeCopied: 'Device code copied to clipboard',
  authDeviceOpenBrowserBtn: 'Open {platform} Verification Page',
  authDevicePollingHint: 'Waiting for browser authorization… Sign-in completes automatically once approved',
  authDeviceExpiredError: 'The device code expired. Request a new code to continue.',
  authDeviceDeniedError: 'Authorization was cancelled in the browser.',
  authDeviceRetryBtn: 'Request New Code',
}
