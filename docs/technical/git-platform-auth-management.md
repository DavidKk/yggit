# Git 平台个人授权管理与免配置 Device Flow 技术方案文档

## 1. 架构概览

本方案将 Git 平台鉴权拆分为正交的两层架构，同时兼容 **Local 模式（Tauri 桌面端 / 本地 Node 服务）** 与 **Edge 模式（纯浏览器 `isomorphic-git` + `WebCrypto Vault`）**，并为未来 `/admin` 团队管理后台预留零返工扩展契约：

```mermaid
flowchart TB
  subgraph RegistryLayer["1. 平台与 OAuth 应用定义层 (只读来源)"]
    Builtin["官方内置注册表 (builtin)<br/>github.com / gitlab.com<br/>公开 Client ID"]
    Team["团队下发注册表 (team · 预留 /admin)<br/>企业自建 GitLab / GHE<br/>团队级 Client ID"]
  end

  subgraph PersonalLayer["2. 个人凭证绑定层 (/settings/auth 个人管理)"]
    LocalStore["Local 模式存储<br/>DATA_DIR/git-projects/credentials.json<br/>(服务端脱敏摘要 API)"]
    EdgeVault["Edge 模式存储<br/>WebCrypto AES-GCM Vault (git-pat:origin)<br/>+ 非敏感索引 localStorage"]
  end

  subgraph Flows["3. 鉴权执行引擎"]
    DeviceFlow["OAuth 2.0 Device Flow (RFC 8628)<br/>免 Client Secret · 免 Callback URL"]
    PkceFallback["GitLab Public Client + S256 PKCE<br/>(低版本自建 GitLab <17.2 自动回退)"]
    PatVerify["PAT 连通性校验与直绑<br/>(/user · /api/v4/user)"]
  end

  Builtin --> DeviceFlow
  Team --> DeviceFlow
  Team --> PkceFallback
  DeviceFlow --> LocalStore
  DeviceFlow --> EdgeVault
  PkceFallback --> LocalStore
  PkceFallback --> EdgeVault
  PatVerify --> LocalStore
  PatVerify --> EdgeVault
```

---

## 2. 数据模型与契约设计

### 2.1 平台定义层（Provider Registry — `lib/git/platform-auth-registry.ts`）

将「有哪些官方/团队预设平台支持一键 OAuth」抽离为纯只读注册表，个人设置页与工作台 MR 侧栏共用同一解析函数：

```ts
export type PlatformDefinitionSource = 'builtin' | 'team'

export interface ManagedOAuthProviderDefinition {
  id: string
  source: PlatformDefinitionSource
  provider: 'github' | 'gitlab'
  /** Normalized origin without trailing slash, e.g. 'https://github.com' */
  origin: string
  displayName: string
  /** Public OAuth Application Client ID (safe for public/desktop clients under Device Flow & PKCE) */
  clientId?: string
  /** Preferred OAuth grant strategy; 'auto' probes Device Flow first and falls back to PKCE on GitLab <17.2 */
  oauthFlow: 'device' | 'pkce' | 'auto'
}
```

- **官方内置条目（`source: 'builtin'`）**：
  - `https://github.com`：优先读取 `NEXT_PUBLIC_YGGIT_GITHUB_CLIENT_ID` / `YGGIT_GITHUB_OAUTH_CLIENT_ID` 或内置官方公开 `BUILTIN_GITHUB_OAUTH_CLIENT_ID`，`oauthFlow: 'device'`。
  - `https://gitlab.com`：优先读取 `NEXT_PUBLIC_YGGIT_GITLAB_CLIENT_ID` / `YGGIT_GITLAB_OAUTH_CLIENT_ID` 或内置官方公开 `BUILTIN_GITLAB_OAUTH_CLIENT_ID`，`oauthFlow: 'device'`。
- **团队下发条目（`source: 'team'`，衔接未来 `/admin`）**：
  - 预留 `loadTeamOAuthProviders()` 接口（当前可从环境变量 `YGGIT_TEAM_OAUTH_PROVIDERS_JSON` 或未来的 `/api/admin/git-providers` 只读获取），返回 `source: 'team'` 列表。`/settings/auth` 收到非空列表即自动渲染「团队企业平台」分组，无需修改任何前端组件逻辑。

### 2.2 个人凭证摘要模型（Personal Credential Summary — 绝不含明文密钥）

前后端及双驱动统一使用脱敏摘要结构渲染「授权管理」列表：

```ts
export type PersonalAuthMethod = 'oauth' | 'pat'

export interface PersonalPlatformCredentialSummary {
  provider: 'github' | 'gitlab'
  /** Normalized origin, e.g. 'https://github.com' or 'https://git.inshopline.com' */
  origin: string
  host: string
  username: string
  authMethod: PersonalAuthMethod
  /** Matched registry source if `origin` belongs to builtin or team definitions; otherwise 'custom' */
  source: 'builtin' | 'team' | 'custom'
  updatedAt?: number
  expiresAt?: number
  hasRefreshToken?: boolean
}
```

### 2.3 Origin 归一化与 PAT 生成页直达链接构造器

在 `lib/git/platform-auth-registry.ts` 中提供纯函数：

- `normalizePlatformOriginInput(rawInput: string, fallbackProvider: 'github' | 'gitlab'): { origin: string; host: string }`：
  - 支持输入 `https://git.inshopline.com`、`git.inshopline.com`、`https://git.inshopline.com/group/repo.git` 甚至 `git@git.inshopline.com:group/repo.git`，统一提取并校验为标准 `https://<host>[:port]`。
- `buildPatCreationDeepLink(provider: 'github' | 'gitlab', origin: string): string`：
  - **GitHub / GitHub Enterprise**：
    - `https://github.com/settings/tokens/new?description=Yggit&scopes=repo,read:user`（GHE 为 `${origin}/settings/tokens/new?description=Yggit&scopes=repo,read:user`）
  - **GitLab**：
    - `${origin}/-/user_settings/personal_access_tokens?name=Yggit&scopes=api,write_repository`

---

## 3. OAuth 2.0 Device Flow（RFC 8628）双平台引擎设计

为彻底解决传统 Web 回调流在 Tauri 动态端口、本地开发端口与云端 Edge 多域名下的 `Callback URL` 冲突及 `Client Secret` 暴露问题，新增 `services/git/platform-device-oauth.ts`：

### 3.1 协议端点与参数对照

| 步骤                  | GitHub (`github.com` / GHE)                                                                                                                       | GitLab (`gitlab.com` / 自建 `17.2+`)                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **1. 申请设备码**     | `POST <webOrigin>/login/device/code`<br/>`Accept: application/json`<br/>Body: `client_id=<id>&scope=repo read:user`                               | `POST <origin>/oauth/authorize_device`<br/>`Accept: application/json`<br/>Body: `client_id=<id>&scope=api write_repository`       |
| **设备码响应字段**    | `device_code`, `user_code`, `verification_uri`, `expires_in`, `interval`                                                                          | `device_code`, `user_code`, `verification_uri`, `verification_uri_complete?`, `expires_in`, `interval`                            |
| **2. 轮询换取 Token** | `POST <webOrigin>/login/oauth/access_token`<br/>Body: `client_id=<id>&device_code=<code>&grant_type=urn:ietf:params:oauth:grant-type:device_code` | `POST <origin>/oauth/token`<br/>Body: `client_id=<id>&device_code=<code>&grant_type=urn:ietf:params:oauth:grant-type:device_code` |

### 3.2 服务端无状态/短期内存会话与 SSRF 防护

新增两个轻量 API 路由（所有出站请求强制通过 `assertSafeOutboundUrl` SSRF 校验）：

1. **`POST /api/git/mr/oauth/device/start`**
   - 入参：`{ provider, origin, mode: 'local' | 'edge' }`（`clientId` 优先由服务端/内置注册表按 `origin` 解析，不依赖用户输入）。
   - 若 `provider === 'gitlab'` 且目标自建 GitLab 版本低于 `17.2`（`/oauth/authorize_device` 返回 `404` 或 `unsupported_grant_type`），返回 `{ fallback: 'pkce' }`，前端无缝自动切换至已有的免密钥 PKCE 弹窗流（`POST /api/git/mr/oauth/start`）。
   - 成功时在内存 `pendingDeviceSessions`（TTL = `min(expires_in, 900s)`，上限 100 条）记录 `{ sessionId, provider, origin, clientId, deviceCode, intervalSec, nextPollAt, mode }`，仅向前端返回 `{ sessionId, userCode, verificationUri, verificationUriComplete, expiresIn, interval }`（不向前端暴露 `device_code`）。

2. **`POST /api/git/mr/oauth/device/poll`**
   - 入参：`{ sessionId }`。
   - **反滥用速率控制**：严格检查 `Date.now() < session.nextPollAt`；若平台返回 `slow_down`，自动将 `session.intervalSec += 5` 并返回 `{ status: 'pending', interval: session.intervalSec }`。
   - 状态映射：
     - `authorization_pending` / `slow_down` -> `{ status: 'pending', interval }`
     - `expired_token` -> 销毁会话，返回 `{ status: 'expired' }`
     - `access_denied` -> 销毁会话，返回 `{ status: 'denied' }`
     - 获得 `access_token`：
       - 立即请求平台 `/user`（GitHub）或 `/api/v4/user`（GitLab）校验并获取真实 `username`；
       - **`mode === 'local'`**：调用 `authorizeGitHostCredentialOnly({ host: provider, baseUrl: origin, token: accessToken, refreshToken, expiresAt, authMethod: 'oauth' })` 写入本地凭证库，清理 `clearPlatformApiCache`，**响应体绝不回传 `accessToken`**，仅返回 `{ status: 'authorized', username, origin, provider }`；
       - **`mode === 'edge'`**：**服务端零落盘**，销毁内存会话后一次性返回 `{ status: 'authorized', username, origin, provider, accessToken }`，由前端立即调用 `saveEdgePlatformCredential(...)` 密封进浏览器 `WebCrypto Vault`。

---

## 4. Local 与 Edge 双端凭证存储与清除（Revocation）实现

### 4.1 Local 模式（`services/git/projects.ts` + `/api/git/auth/credentials`）

- **结构向后兼容扩展**：在 `StoredCredential`（`DATA_DIR/git-projects/credentials.json`）中增加可选字段 `authMethod?: 'oauth' | 'pat'` 与 `updatedAt?: number`（历史已存记录缺省视为 `'pat'`）。
- **新增脱敏列表与管理函数**：
  - `listLocalPlatformCredentials(): PersonalPlatformCredentialSummary[]`：遍历 `readCredentials()`，仅映射 `provider`、`origin`（`baseUrl`）、`host`、`username`（`label || username`）、`authMethod`、`updatedAt`、`expiresAt`、`hasRefreshToken: Boolean(item.refreshToken)`，**物理剥离 `token` 与 `refreshToken` 字段**。
- **新增 REST 路由 `app/api/git/auth/credentials/route.ts`**：
  - `GET`：返回 `{ definitions: ManagedOAuthProviderDefinition[], credentials: PersonalPlatformCredentialSummary[] }`。
  - `POST`（添加/更新个人 PAT）：校验 `provider`、`origin`（`assertSafeOutboundUrl`）、`token`，调用 `authorizeGitHostCredentialOnly(..., { authMethod: 'pat' })`，清理平台 API 缓存，返回更新后的脱敏摘要。
  - `DELETE`（清除个人授权）：调用 `revokeGitHostCredential({ host, baseUrl: origin })` + `clearPlatformApiCache(`${origin}::`)`。

### 4.2 Edge 模式（`lib/git/edge-auth.ts`）

- **加密密文 + 非敏感元数据索引双层存储**：
  - 密文层（保持现有高安全级别不变）：Token 继续通过 `sealEdgeSecret('git-pat:' + origin, JSON.stringify({ username, password }))` 加密存储在 `lib/security/edge-vault.ts`（`AES-GCM` 256-bit 不可导出 `CryptoKey` stored in IndexedDB）。
  - 索引层（新增）：由于 `edge-vault` 按精确 key 读取，新增轻量非敏感元数据索引 `localStorage['yggit.edge.auth.index.v1']`，仅保存 `Array<{ provider, origin, host, username, authMethod: 'oauth' | 'pat', updatedAt }>`（零 Token 字符串）。
  - **自动迁移自愈**：首次打开 `/settings/auth` 时，自动探测 `https://github.com`、`https://gitlab.com` 及已导入 Edge 远端项目的 `origin` 是否在 `edge-vault` 中已有历史密文；若有但不在索引中，自动补齐索引条目，确保老用户历史已保存的 Edge 凭证立即可见、可清除。
  - **PAT 在线校验**：Edge 模式下添加个人 PAT 时，直接由浏览器请求 `https://api.github.com/user` 或 `${origin}/api/v4/user`（若自建私有 GitLab 未开浏览器 CORS，则通过无状态只读校验端点 `/api/git/auth/verify` 校验连通性但绝不在服务端落盘），校验通过后写入 `edge-vault` 与索引。
  - **彻底清除**：`revokeEdgePlatformCredential(origin)` 同时执行 `clearEdgeGitCredential(origin)`（清理 `SESSION_CREDENTIALS` + `deleteEdgeSecret`）、移除索引条目、调用 `clearAllMrClientCaches()`。

### 4.3 工作台全局免登联动

- **MR 列表与代码审查（`useMergeRequests.ts` / `platform-api/index.ts`）**：
  - Local 模式在服务端按仓库 `remoteUrl` 的 `origin` 自动调用 `findLocalHostCredential(provider, origin)`；
  - Edge 模式在客户端按 `origin` 自动调用 `getStoredEdgeGitCredential(origin)` 注入 `x-yggit-platform-token` 请求头；
  - 因此用户在 `/settings/auth` 添加 PAT 或完成一键 OAuth 后，派发全局事件 `window.dispatchEvent(new CustomEvent('yggit:platform_auth_updated', { detail: { origin } }))`，清理 `mr-client-cache.ts` 后所有仓库的 MR 状态自动变为 `ready`！
- **Git Push / Pull / Fetch 远端同步**：
  - Edge 模式 `createEdgeGitAuthCallbacks` 的 `onAuth` 原本就优先读取 `getStoredEdgeGitCredential(url)`，因此 `/settings/auth` 保存的凭证在 Edge `push/pull/fetch/clone` 时**零弹窗直接复用**。
  - Local 模式在 `services/git/credentials.ts` / HTTPS 鉴权回退链路中，当本地系统钥匙串无凭证而 `findLocalHostCredential` 存在对应 `origin` 的个人授权凭证时，可直接提供非交互凭证回退，避免重复弹窗。

---

## 5. 前端路由与模块化组件设计（单文件严格 `<= 600–800` 行）

遵循 `AGENTS.md` 模块化规范，新增文件均保持单一职责（每个文件控制在 `120–320` 行以内）：

1. **路由与导航接入**：
   - `app/settings/auth/page.tsx` & `app/local/settings/auth/page.tsx`：薄路由壳，挂载 `<AgentSettingsShell section="auth"><PlatformAuthSettingsSection /></AgentSettingsShell>`。
   - `components/git/agent/settings/SettingsSideNav.tsx`：`SettingsSectionKey` 新增 `'auth'`，置于 `'security-governance'` 分组首位（图标 `LuUserCheck` 或 `LuBadgeCheck`）。
   - `components/git/agent/settings/AgentSettingsShell.tsx`：`LEGACY_TAB_KEYS` 支持 `?tab=auth` 重定向。
2. **授权管理核心视图与子组件（`components/git/agent/settings/auth/`）**：
   - `usePlatformAuthManager.ts`（~220 行）：统一封装 Local（`/api/git/auth/credentials`）与 Edge（`edge-auth.ts`）的列表读取、Device Flow 启停轮询、PAT 验证保存与一键清除逻辑。
   - `PlatformAuthSettingsSection.tsx`（~240 行）：授权管理主页面，分区渲染「官方与团队一键授权（OAuth）」卡片组与「个人访问令牌（PAT）」列表 + 右上角「+ 添加个人令牌」按钮。
   - `DeviceFlowOAuthModal.tsx`（~220 行）：免填 Client ID 的设备码一键授权弹窗（展示 8 位设备码、一键复制、拉起浏览器确认页、自动倒计时与后台轮询状态机；若遇 GitLab `<17.2` 自动桥接无密钥 PKCE 弹窗）。
   - `PersonalPatModal.tsx`（~240 行）：个人 PAT 添加/更新弹窗（GitHub/GitLab 切换、智能 URL Origin 提取、预填权限的「去生成令牌 ↗」直达按钮、实时连通性校验与防重复覆盖提示）。
3. **工作台侧栏弹窗收敛**：
   - 更新 `MrAuthModalPair.tsx`：当 `target.origin` 在 `ManagedOAuthProviderDefinition` 中拥有有效 `clientId` 时，点击 OAuth 直接打开 `DeviceFlowOAuthModal`（无需填 `Client ID`）；当无预设 `clientId`（如个人连接未知私有 GitLab）时，默认直接打开 `PersonalPatModal` 引导填一次 PAT 并全局持久化。

---

## 6. 国际化（i18n）与 UI 规范

- 在 `lib/i18n/messages/parts/gitAgent/`（及 `git/mr`）补齐中（简/繁）、英及多语种翻译词条（导航标题、三种来源徽标、设备码引导、PAT 直达按钮、清除二次确认及错误提示）。
- 所有平台图标复用统一的平台图标规范（`IoLogoGithub`、`IoLogoGitlab`、`LuKeyRound`、`LuExternalLink`、`LuTrash2`、`LuRefreshCw`），严禁使用任何原生 Emoji。
- 所有的表单控件高度（`FORM_CONTROL_H` / `h-8`）、输入框与弹窗间距严格遵循 `components/sk/` 组件库标准。

---

## 7. 测试与验证计划

1. **注册表与 URL 归一化单元测试（`__tests__/lib/git/platform-auth-registry.spec.ts`）**：
   - 验证 `https://github.com`、`https://gitlab.com` 官方定义加载、`team` 下发定义合并、SSH/HTTPS 完整仓库 URL 自动提取 Origin、以及 GitHub/GitLab 预填 Scope 的 PAT 生成直达 URL 拼接。
2. **Device Flow 状态机与 Local 凭证脱敏测试（`__tests__/services/platform-device-oauth.spec.ts`）**：
   - 模拟 GitHub / GitLab 设备码申请、`authorization_pending`、`slow_down`（间隔 +5s）、`expired_token`、成功换取 Token 并写入本地凭证库；
   - 模拟自建 GitLab `<17.2` 返回 `404` 时自动输出 `{ fallback: 'pkce' }`；
   - 断言 `listLocalPlatformCredentials` 返回的 JSON 中 100% 不包含 `token` / `refreshToken` 明文。
3. **Edge WebCrypto Vault 索引与清除测试（`__tests__/lib/git/edge-platform-auth.spec.ts`）**：
   - 验证 Edge 模式下添加 PAT、历史 Vault 凭证自动补齐索引、以及清除授权时密文与索引同步销毁。
4. **授权管理设置页 UI 交互测试（`__tests__/components/git/platform-auth-settings.spec.tsx`）**：
   - 验证三种授权来源渲染（官方内置不可删条目、团队预设只读条目、个人 PAT 支持「+ 添加」与编辑）、清除授权二次确认闭环，以及侧栏导航高亮。
