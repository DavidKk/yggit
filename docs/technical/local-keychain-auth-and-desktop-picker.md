# 技术架构设计：LOCAL 钥匙串凭据、桌面原生选目录与 Edge 句柄恢复

> 状态：草案（待确认实施）  
> 关联 PRD：[docs/prd/local-keychain-auth-and-desktop-picker.md](../prd/local-keychain-auth-and-desktop-picker.md)  
> 复用基础：[services/git/operations.ts](../../services/git/operations.ts) · [lib/git/driver/local-driver.ts](../../lib/git/driver/local-driver.ts) · [lib/git/edge-auth.ts](../../lib/git/edge-auth.ts) · [lib/git/edge-permission.ts](../../lib/git/edge-permission.ts) · [lib/security/credential-vault.ts](../../lib/security/credential-vault.ts) · [services/platform/host/osx.ts](../../services/platform/host/osx.ts) · [electron/main.cjs](../../electron/main.cjs)

---

## 1. 总体架构与职责分层

整体设计遵循项目「后端能力与平台适配留服务端、React 专注交互拦截、所有新 API 走 fail-closed 策略注册」原则，按运行模式隔离：

```text
WorkspaceShell.tsx
  ├── GitAuthModal (扩展原 EdgeGitAuthModal.tsx)      # Edge PAT + LOCAL HTTPS/SSH 统一凭据弹窗
  ├── LocalPermissionModal [NEW]                       # LOCAL EPERM / EACCES / Finder(-1743) 处置弹窗
  └── EdgeHandleReauthModal [NEW]                      # Edge 句柄过期/丢失两级恢复弹窗

Client Driver 层
  ├── local-driver.ts + local-action-recovery.ts [NEW] # 解析 ApiErrorResponse.details，自动唤起 Auth / Permission 弹窗并重试（至多 1 次）
  └── edge-driver.ts + edge-permission-ui.ts           # 捕获 RESOURCE_UNRESOLVED / NotAllowedError 唤起 EdgeHandleReauthModal

Server / Desktop 层 (Node + Electron)
  ├── services/git/local-auth.ts [NEW]                 # GIT_TERMINAL_PROMPT=0、错误归因、pushurl 解析、Keychain erase+store、一次性 ASKPASS
  ├── app/api/git/local-credentials/route.ts [NEW]     # 写入系统钥匙串或生成一次性加密 ephemeralAskpassId
  ├── app/api/host/privacy-settings/route.ts [NEW]     # 打开系统隐私设置（local-only 白名单枚举，不接受任意 URI）
  └── electron/main.cjs + electron/preload.cjs         # desktop.pickDirectory / desktop.openPrivacySettings 原生桥接
```

---

## 2. 结构化错误信封扩展（前后端通用契约）

当前 [initializer/response.ts](../../initializer/response.ts) 已统一输出 `{ ok: false, error: { code, message } }`，并在 [lib/api-error.ts](../../lib/api-error.ts) 解析报错文案。为避免把语义信息塞进容易随语言变化的正文字符串，我们在不破坏旧前端兼容性的前提下扩展可选 `details` 字段：

```typescript
export type LocalRecoveryErrorCode =
  | 'AUTH_REQUIRED' // HTTPS 远端缺少或失效凭据 (401/403/no-username)
  | 'SSH_AUTH_FAILED' // SSH 远端私钥/权限拒绝，提供重试或切换 HTTPS+PAT 选项
  | 'LOCAL_PERMISSION_REQUIRED' // OS 目录权限 / macOS TCC / Finder(-1743) 拒绝

export interface LocalAuthRequiredDetails {
  kind: 'https_auth' | 'ssh_auth'
  operation: 'push' | 'pull' | 'fetch' | 'clone' | 'delete_remote_branch'
  remoteName: string
  remoteUrl: string
  protocol: 'https' | 'http' | 'ssh'
  host: string
  path?: string
  suggestedHttpsUrl?: string
  defaultUsername: string
  useHttpPath: boolean
  /** 针对 gitCommit(pushAfter: true)：提交本身已成功生成的 SHA，重放时仅补推不重复 commit */
  committedHash?: string
}

export interface LocalPermissionRequiredDetails {
  kind: 'local_permission'
  permissionScope: 'files_and_folders' | 'automation' | 'filesystem'
  targetPath?: string
  hostProcessHint: string // Electron 下为 'Yggit'，Web 服务下取当前桌面/终端标识或 'Node / Terminal'
  canRevealTarget: boolean
  allowManualPathInput?: boolean // 仅 /api/pick 自动化拒绝时置 true
}
```

- **HTTP 打包规则**：在 [initializer/response.ts](../../initializer/response.ts) 的 `apiError(status, code, message, init)` 增加可选 `details?: Record<string, unknown>`；`packApiRouteThrown` 识别带 `status` + `code` + `details` 的受控业务错误（如 `LocalRecoveryHttpError`），原样透出 `details`，状态码统一保持 `400` / `401` / `403`。
- **RBAC 与访问边界**：所有新增服务端接口必须登记至 [lib/auth/policy.ts](../../lib/auth/policy.ts) 的 `POLICY_PERMISSION_MAP`（权限 `'repo:write'`），且**不加入 `SHARED_POLICY_IDS`**，保持 fail-closed 默认仅允许 `'local-only'` 调用。

---

## 3. 模块一：LOCAL 远端鉴权（Keychain 写入 + 自动重放）

### 3.1 `GIT_TERMINAL_PROMPT=0` 与远端错误识别（[services/git/local-auth.ts](../../services/git/local-auth.ts)）

1. **统一注入防挂死环境**：
   - 抽取共享 Git 执行环境构造器 `buildLocalGitEnv(extra?: Record<string, string>)`，在 [operations.ts](../../services/git/operations.ts)、[projects.ts](../../services/git/projects.ts)（`cloneGitProject`）、[remotes.ts](../../services/git/remotes.ts) 全部注入：
     - `GIT_TERMINAL_PROMPT: '0'`
     - `GCM_INTERACTIVE: 'never'`（防止 Windows Git Credential Manager 弹隐藏控制台阻塞服务进程）
2. **Push/Pull URL 精确解析**：
   - `push` / `delete_remote_branch` 优先读取 `git remote get-url --push <remote>`，其它操作读取 `git remote get-url <remote>`；若已有内置 `clone` URL，则直接解析传入 URL。
   - 同时查询 `git config --bool credential.useHttpPath` 与 `git config --bool credential.<origin>.useHttpPath`，决定写钥匙串时是否附带 `path` 字段。
3. **stderr 模式匹配表**：
   - **HTTPS 鉴权失败**：匹配 `could not read Username`、`terminal prompts disabled`、`Authentication failed`、`Invalid username or token`、`HTTP Basic: Access denied`、`The requested URL returned error: (401|403)` 且 URL 协议为 `http:`/`https:` → 抛出 `AUTH_REQUIRED`（`kind: 'https_auth'`）。
   - **SSH 鉴权失败**：匹配 `Permission denied (publickey`、`Could not read from remote repository`、`Host key verification failed` 且 URL 为 `ssh:` 或 SCP 风格 `git@host:org/repo.git` → 抛出 `SSH_AUTH_FAILED`（`kind: 'ssh_auth'`），并自动推导 `suggestedHttpsUrl`（复用 [lib/git/edge-auth.ts](../../lib/git/edge-auth.ts) 的解析逻辑，不重复造轮子）。
4. **`gitCommit({ pushAfter: true })` 特殊防重提交处理**：
   - 当前 `operations.ts` 将 push 失败吞进文本，新设计下若 `commit` 已生成 `hash` 而随后 `gitPush` 触发 `AUTH_REQUIRED` / `SSH_AUTH_FAILED`，接口保留已提交结果并返回结构化 `details.committedHash`，前端拿到后在用户填入凭据时**只调用 `driver.push(repo, ...)` 重放推送步骤**，避免对同一工作区二次执行 `git commit`。

### 3.2 跨平台钥匙串写入（先 `erase` 后 `store` + 防明文污染）

新增路由 `POST /api/git/local-credentials`（仅允许 `{ protocol: 'https' | 'http', host, path?, username, password, remember, action?, ephemeralOnly? }`）：

1. **输入校验与脱敏**：
   - 校验 `host` 非空且禁止包含换行符 `\r` / `\n` / `\0`（**严防 Git credential 报文行注入**！同样对 `protocol`、`path`、`username`、`password` 做 `\r`/`\n`/`\0` 严格拒绝）。
   - 接口响应仅返回 `{ ok: true, persistence: 'keychain' | 'helper' | 'ephemeral', ephemeralTokenId? }`，**绝不在日志、响应或 `TraceContext` 中记录 `password`**。
2. **OS 分平台策略**：
   - **macOS (`darwin`)**：
     - 定位 `git-credential-osxkeychain`（优先 `execFile('git', ['-c', 'credential.helper=osxkeychain', 'credential', ...])`，既走 `git credential` 标准协议，又强制只使用 `osxkeychain`，**不会触发 `~/.gitconfig` 中可能存在的 `credential.helper = store` 明文写 `~/.git-credentials`**，且无须硬编码 Homebrew 路径）。
     - 若 `remember === true`：
       1. **先 `erase`**：向 `git -c credential.helper=osxkeychain credential reject` 通过 `stdin` 发送 `protocol=...\nhost=...\n(path=...)\n\n`，清理可能残留的无权限或过期旧条目；
       2. **再 `store`**：向 `git -c credential.helper=osxkeychain credential approve` 通过 `stdin` 发送 `protocol=...\nhost=...\n(path=...)\nusername=...\npassword=...\n\n`。
   - **Windows (`win32`)**：检测并依次选用 `manager` / `manager-core` / `wincred`，同样执行 `reject` + `approve`。
   - **Linux (`linux`)**：检测已配置的非 `store` 安全 helper（如 `libsecret` / `cache` / `gnome-keyring`）执行 `reject` + `approve`；若系统没有任何安全 helper，自动回退至 `ephemeral` 加密暂存。
3. **一次性 `ephemeral` 模式（取消勾选“记住到系统钥匙串”或无系统 helper 时）**：
   - 使用 [lib/security/credential-vault.ts](../../lib/security/credential-vault.ts) 的 `sealCredential` 将凭据短暂写入进程内存 `Map<tokenId, SealedEnvelope>`（TTL 120 秒、单次消费即销毁）。
   - 重放请求（`push` / `pull` / `fetch` / `clone`）在 body 携带 `ephemeralCredentialId`，服务端创建一个权限 `0700`/`0600` 的临时 `askpass` 辅助脚本（仅针对本次目标 URL 从内存/环境变量读取后输出，绝不落盘密码），通过 `GIT_ASKPASS` + `GIT_TERMINAL_PROMPT=0` 执行完毕并在 `finally` 中立即 `unlinkSync` 删除脚本、销毁内存条目。

### 3.3 SSH 远端切换 HTTPS+PAT

当用户触发 `SSH_AUTH_FAILED` 并在弹窗选择「切换为 HTTPS 并使用账号/Token 推送」时：

1. 弹窗预填由后端提供的 `suggestedHttpsUrl`（支持用户编辑）与用户名/PAT（可选勾选保存 Keychain）。
2. 提交后按用户确认调用既有 `driver.setRemoteUrl(repo, remoteName, httpsUrl)`（或可选仅写 `pushurl`：`git remote set-url --push`）并保存凭据到 Keychain，随后自动重放刚才的远端操作。

---

## 4. 模块二：LOCAL / Electron 目录选择与本地权限处理弹窗

### 4.1 目录选择严格按模式分流

1. **修正 [GitAssociateRepoGuide.tsx](../../components/git/GitAssociateRepoGuide.tsx)**：
   - 将 L95 的 `if (getDriverMode() === 'edge' || isFileSystemAccessSupported())` 收紧为严格按驱动分流：仅 `getDriverMode() === 'edge'` 时走 `window.showDirectoryPicker`；`local` 模式一律走服务端/桌面端选目录通道。
2. **Electron 原生 `dialog.showOpenDialog` 桥接**：
   - 在 [electron/main.cjs](../../electron/main.cjs) 注册 IPC Handler：
     - `ipcMain.handle('yggit:pick-directory', async (_evt, opts) => ...)`：校验发送方 origin 严格属于 `ROOT_ORIGIN`，调用 `dialog.showOpenDialog(mainWindow, { title, properties: ['openDirectory', ...(opts?.multiple ? ['multiSelections'] : [])] })`，返回 `{ ok: true, paths }` 或 `{ ok: false, cancelled: true }`。
     - `ipcMain.handle('yggit:open-privacy-settings', async (_evt, scope) => ...)`：只允许白名单枚举 `'files_and_folders' | 'automation' | 'full_disk'`，由主进程映射到对应系统隐私设置 URI 后调用 `shell.openExternal(...)`。
   - 在 [electron/preload.cjs](../../electron/preload.cjs) 暴露最小接口 `window.yggitDesktop.pickDirectory(...)` 与 `window.yggitDesktop.openPrivacySettings(...)`（保持 `contextIsolation: true, sandbox: true, nodeIntegration: false`）。
   - [useGitProjectActions.ts](../../components/git/hooks/useGitProjectActions.ts) 的 `pickFolders` 优先级：
     - 若检测到 `window.yggitDesktop?.pickDirectory`（Electron 桌面态）→ 直接调用桌面原生对话框（彻底免去 `osascript` 控制 Finder 的系统权限弹窗）；
     - 否则（纯浏览器访问 LOCAL Web 服务）→ 请求 `POST /api/pick`。

### 4.2 本地系统权限拦截与处理弹窗（`LocalPermissionModal`）

1. **服务端统一捕获与结构化抛出**：
   - 在 `services/platform/pick/osx.ts` 识别 Finder 自动化拒绝（exit/stderr 含 `-1743` 或 `Not authorized to send Apple events`），映射为 `LOCAL_PERMISSION_REQUIRED`（`permissionScope: 'automation'`、`allowManualPathInput: true`）。
   - 在 `services/git/operations.ts`、`services/git/read.ts`、`services/git/projects.ts` 统一识别系统文件权限异常（`err.code === 'EPERM' || err.code === 'EACCES'` 或 stderr 含 `Operation not permitted` / `Permission denied` 在本地路径读写场景），映射为 `LOCAL_PERMISSION_REQUIRED`（`permissionScope: 'files_and_folders'` 或 `'filesystem'`）。
2. **系统隐私设置跳转路由**：
   - 扩展 [services/platform/host/types.ts](../../services/platform/host/types.ts) 增加 `openPrivacySettings(scope)`：
     - macOS ([osx.ts](../../services/platform/host/osx.ts))：`open x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders` / `Privacy_Automation` / `Privacy_AllFiles`；
     - Windows (`windows.ts`)：`ms-settings:privacy-broadfilesystemaccess`（受控白名单枚举）。
   - 新增 `POST /api/host/privacy-settings`（校验枚举字段，registered as `repo:write` + `local-only`）；Electron 下优先走 `window.yggitDesktop.openPrivacySettings(scope)`，Web LOCAL 下调用 `/api/host/privacy-settings`。
3. **前端弹窗 (`components/git/LocalPermissionModal.tsx`)**：
   - 采用与 [EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) 一致的全局事件桥（`requestLocalPermissionResolution`），可由 `pickFolders`、`local-driver.ts` 或项目切换加载链路触发，提供 4 个明确可执行动作：
     1. **「前往系统设置开启权限」**（调用上述隐私设置跳转接口）；
     2. **「我已开启权限，立即重试」**（重放被中断的 action Promise）；
     3. **「手动输入目录路径」**（当 `allowManualPathInput` 为真时就地展开文本输入框提交路径直调 `importLocalProjects`）；
     4. **「在访达中检查权限 / 改选其他目录」**（当 `targetPath` 可访问目录树且允许时调用 `/api/reveal`，或关闭并打开项目菜单）。

---

## 5. 模块三：Edge 目录句柄失效 / 丢失两级恢复弹窗

### 5.1 错误分类与 `.git` 目录强制校验（[lib/git/edge-permission.ts](../../lib/git/edge-permission.ts)）

1. 在 `PERMISSION_ERROR_PATTERNS` 增加 `'resource_unresolved'`，使 `isEdgePermissionError` 能完整捕获 `edge-driver.ts` 抛出的 `RESOURCE_UNRESOLVED: Directory handle for "..." not found.`。
2. 在 `reauthorizeEdgeDirectoryHandle` 底部补充无条件 `.git` 校验：无论 `existingHandle` 是否为 `null`，当用户通过 `showDirectoryPicker` 重新选中目录时，都必须校验 `await picked.getDirectoryHandle('.git')`，防止误选非仓库目录覆盖原句柄。

### 5.2 `EdgeHandleReauthModal` 与全局恢复闭环

- 新增 [components/git/EdgeHandleReauthModal.tsx](../../components/git/EdgeHandleReauthModal.tsx) 挂在 [WorkspaceShell.tsx](../../components/layout/WorkspaceShell.tsx)（与 `EdgeGitAuthModal` 并列），并由 [lib/git/edge-permission-ui.ts](../../lib/git/edge-permission-ui.ts) 提供统一的 `promptEdgeHandleReauthorization({ err, repoId, mode, onRetry, onSwitchProject })`：
  - **主按钮「重新授权」**（点击同步保持 Chrome User Activation）：直接调用 `reauthorizeEdgeDirectoryHandle(repoId, mode)`，有句柄优先触发 Chrome 左上角 `requestPermission` 气泡，无句柄/被拒则无缝拉起 `showDirectoryPicker`，成功写回 IndexedDB 后自动执行 `onRetry?.()`。
  - **次按钮「选择 / 切换其他项目」**：触发自定义事件（如 `yggit:open_project_menu`）打开左上角项目切换面板。
- 同步改造 [GitLogFilePanel.tsx](../../components/git/log-page/GitLogFilePanel.tsx) 的 `GitLogNoRepoState`：当加载报 `isPermError` 时，空状态主按钮优先调 `reauthorizeEdgeDirectoryHandle(repoId, 'read')` 尝试直接唤醒浏览器左上角权限，不行再降级选目录并刷新视图。

---

## 6. 代码拆分、规范与测试矩阵

- **文件体积规范**：严格控制新增与改动文件在 **600–800 行以内**；`local-driver.ts` 当前约 780 行，因此错误拦截、弹窗状态桥接与重放封装独立放到 `lib/git/local-action-recovery.ts`，不继续膨胀 `local-driver.ts`；`services/git/operations.ts` 当前约 860 行，新增的凭据助手与错误分类全部下沉到新文件 `services/git/local-auth.ts` 与 `services/git/local-permission.ts`。
- **UI 图标与 i18n**：弹窗图标严格仅使用 `react-icons`（如 `react-icons/lu` / `react-icons/io5`）；所有用户可见文案接入 `lib/i18n/`（同步补齐 `types.ts`、`zh.ts`、`en.ts` 及现有各语言包）。

### 测试矩阵

| 层级                         | 用例覆盖                                                                                                                                                                                                     | 目标文件                                                                                         |
| :--------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| **服务端鉴权与凭据写入**     | `GIT_TERMINAL_PROMPT=0` 注入、HTTPS vs SSH 错误识别、`pushurl` 优先解析、macOS `osxkeychain` 先 `reject` 再 `approve` stdin 顺序（Mock `execFile`）、拒绝含 `\r\n\0` 注入参数、临时 `askpass` 创建与退出清理 | `__tests__/services/git/local-auth.spec.ts`                                                      |
| **权限策略与 API 路由**      | `post:/api/git/local-credentials` 与 `post:/api/host/privacy-settings` 注册进 `POLICY_PERMISSION_MAP`、Edge 模式下 fail-closed 拦截                                                                          | `__tests__/lib/security/api-mode-guard.spec.ts`、`__tests__/app/local-credentials-route.spec.ts` |
| **LOCAL 目录选择与权限弹窗** | `GitAssociateRepoGuide` 在 LOCAL 下禁止走 `showDirectoryPicker`、`useGitProjectActions` 在 Electron 态优先走 `window.yggitDesktop.pickDirectory`、`LocalPermissionModal` 重试/手动路径/隐私跳转交互          | `__tests__/components/git/local-permission-and-picker.spec.tsx`                                  |
| **Edge 句柄两级恢复**        | `isEdgePermissionError` 识别 `RESOURCE_UNRESOLVED`、`existingHandle === null` 重选强制校验 `.git`、`EdgeHandleReauthModal` 先试 `requestPermission` 再降级 picker 并执行 `onRetry`                           | `__tests__/lib/git/edge-permission.spec.ts`                                                      |
