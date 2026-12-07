# PRD: LOCAL 钥匙串凭据管理、桌面原生选目录与 Edge 句柄失效重授权

> 状态：草案（待确认实施）  
> 关联现有模块：[services/git/operations.ts](../../services/git/operations.ts) · [components/git/EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) · [components/git/GitAssociateRepoGuide.tsx](../../components/git/GitAssociateRepoGuide.tsx) · [lib/git/edge-permission.ts](../../lib/git/edge-permission.ts) · [lib/git/edge-permission-ui.ts](../../lib/git/edge-permission-ui.ts) · [components/git/log-page/GitLogFilePanel.tsx](../../components/git/log-page/GitLogFilePanel.tsx) · [services/platform/pick/osx.ts](../../services/platform/pick/osx.ts) · [electron/main.cjs](../../electron/main.cjs)

---

## 1. 背景与问题陈述

在近期的本地（LOCAL）和桌面端（Electron）链路梳理中，定位到两个直接影响基础体验与上线打包质量的问题：

1. **LOCAL 模式远端操作缺少类 GitKraken 的鉴权闭环**
   - 目前 LOCAL 模式的 `gitPush`、`gitPull`、`gitFetch`、`clone` 等操作直接在服务端调用本机 `git` CLI 子进程（[operations.ts](../../services/git/operations.ts)），依赖本机已预先配置好的 SSH Key 或系统钥匙串。
   - 当远端仓库未缓存凭证、Token 过期或无写入权限（`401` / `403` / `Authentication failed` / `could not read Username`）时，接口直接报错或等待 `30s` 超时退出，网页端 [EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) 仅服务于 Edge 模式，LOCAL 用户无法直接在界面中补录账号密码 / PAT 并持久化到系统钥匙串后继续完成推送。
2. **LOCAL / Electron 模式下目录选择与系统权限弹窗边界不统一**
   - 主菜单目录选择在 LOCAL 下走 Node `/api/pick`（macOS 通过 `osascript` 控制 Finder 弹窗），而关联仓库引导 [GitAssociateRepoGuide.tsx](../../components/git/GitAssociateRepoGuide.tsx) 在 Chrome 等支持 File System Access API 的浏览器里会在 LOCAL 模式下抢先走 `window.showDirectoryPicker`，不仅只能拿到目录名而非完整路径，还会触发浏览器的“每次会话允许编辑文件”确认。
   - 封装为 Electron 桌面端（[electron/main.cjs](../../electron/main.cjs) / [electron-builder.yml](../../electron-builder.yml)）后，继续依赖 `osascript` 控制 Finder 会额外触发 macOS「允许控制 Finder」自动化授权弹窗；此外，当前 Electron 使用 `identity: null` 做 ad-hoc 签名，若由主程序直接写钥匙串，每次发版升级都会引发钥匙串 ACL 重复确认。
   - 同时，当前 LOCAL 模式下无论是**本机文件系统/自动化缺权限**（macOS TCC 拒绝 `Desktop`/`Documents`/`Downloads` 读写、Finder 自动化 `-1743` 拒绝、目录 `EPERM`/`EACCES`），还是**SSH / 远端缺权限**，系统都只做错误提示而没有给出可交互的处置弹窗与恢复路径。

3. **Edge 模式本地句柄失效 / 丢失时缺少统一的阻塞式重授权引导**
   - Edge 挂载目录后，刷新/重启浏览器会令 `FileSystemDirectoryHandle` 权限回退为 `prompt`，或因 IndexedDB 清理、目录变更导致报错 `RESOURCE_UNRESOLVED: Directory handle ... not found` / `PERMISSION_REQUIRED`。
   - 浏览器严格要求 `handle.requestPermission()` 与 `window.showDirectoryPicker()` 必须在用户点击（User Activation）内同步触发；而目前写操作失败仅通过 [edge-permission-ui.ts](../../lib/git/edge-permission-ui.ts) 弹出短暂 Toast（且 [edge-permission.ts](../../lib/git/edge-permission.ts) 未把 `RESOURCE_UNRESOLVED` 纳入可恢复权限错误），[GitLogFilePanel.tsx](../../components/git/log-page/GitLogFilePanel.tsx) 错误空状态按钮也只重新选文件夹而不会先尝试直接续权。

本 PRD 将上述三项收敛为明确的产品需求与工程约束，确保开发与验收有据可依。

---

## 2. 需求一：LOCAL 模式 HTTPS 远端鉴权弹窗与系统 Keychain 持久化

### 2.1 目标与核心体验

复刻 GitKraken Desktop 的顺滑鉴权闭环：用户在 LOCAL 模式下触发 `Push` / `Pull` / `Fetch` / `Clone` / 删除远端分支等网络操作时，若因缺失或失效凭据被拒，前端自动弹出账号与密码/PAT 填写弹窗，用户提交后加密/安全写入操作系统钥匙串并**自动重放原操作**直至完成。

### 2.2 功能规格

1. **快速失败与结构化鉴权识别（服务端）**
   - 所有涉及远程访问的 `git` 子进程统一注入 `GIT_TERMINAL_PROMPT=0`，防止无 TTY 时挂死等待 `30s` 超时。
   - 识别典型 HTTPS 鉴权错误（包括 `Authentication failed`、`Invalid username or token`、`could not read Username`、`terminal prompts disabled`、`401`、`403`、`HTTP Basic: Access denied` 等）。
   - 解析目标远端实际使用的 URL（`push` 操作优先读取 `remote.<name>.pushurl`，其次回退至 `remote.<name>.url`）：
     - 若协议为 `http:` 或 `https:`：返回结构化错误载荷（`code: 'AUTH_REQUIRED'`、`remoteName`、`protocol`、`host`、`path`、`useHttpPath` 提示），不直接当普通失败丢弃。
     - 若协议为 SSH（`git@host:...` 或 `ssh://...`）：同样**不允许只抛一条报错文本**，弹出对应权限处置弹窗：清晰展示当前 SSH remote 与本机密钥排查指引，并提供**「我已配置好密钥，立即重试」**以及**「临时/改用 HTTPS + 账号密码/PAT 推送」**（用户确认并填写 HTTPS 凭据后写入 Keychain 并重试）。
2. **统一前端凭据弹窗（前端 UI）**
   - 将 [EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) 抽象/扩展为支持双模式（Edge + Local），由 `LocalGitDriver` 的网络操作拦截层统一唤起。
   - 弹窗内容包含：
     - 目标 Host / 仓库标识与触发原因提示（如“初次授权”或“原有凭据已失效 / 无写权限，请重新输入”）；
     - 用户名（支持按 GitHub / GitLab 等 Host 自动预填合理默认值，如 `x-access-token` / `oauth2` / 用户自定义邮箱账号）；
     - 密码 / Personal Access Token（附带简明提示：开启 2FA 的 GitHub / GitLab 请填写具备写权限的 PAT）；
     - 勾选框：**「记住并写入系统钥匙串（Keychain）」**（默认勾选；取消勾选则仅本次操作使用、不持久化到钥匙串）。
3. **跨平台系统钥匙串写入与旧条目覆盖（服务端）**
   - 新增专门的 LOCAL 凭据提交接口（如 `POST /api/git/local-credentials`），**严格通过子进程 `stdin` 管道传递 `protocol` / `host` / `username` / `password`**，严禁将密码拼接进命令参数、环境变量明文或 `.git/config` 的 remote URL 中。
   - 写入策略按操作系统分流：
     - **macOS (`darwin`)**：优先直连系统/Homebrew `git-credential-osxkeychain`（或以 `-c credential.helper=osxkeychain` 方式调用）。写入前**必须先执行一次 `erase` 再执行 `store`**，解决 Keychain 中已有过期/无权限旧条目时仅 `store` 无法覆盖的问题；同时避免误写入 `~/.gitconfig` 中可能存在的 `credential.helper = store` 明文文件（`~/.git-credentials`）。
     - **Windows (`win32`) / Linux (`linux`)**：分别优先适配 `git credential-manager` / `wincred` 与系统 `libsecret` / 已配置的安全 helper。
     - **无可用系统 helper 或用户选择「仅本次使用」时的兜底**：暂存至服务端加密 Vault（[credential-vault.ts](../../lib/security/credential-vault.ts)）并通过一次性临时 `GIT_ASKPASS` 传参完成本次操作后清理。
4. **自动重试与取消处理**
   - 凭据写入/暂存成功后，前端自动重放刚才被中断的 `push` / `pull` / `fetch` / `clone` 请求（单次操作最多自动重试 1 次，若仍失败则带上新错误高亮展示，防止死循环）。
   - 用户点击取消或关闭弹窗时，以用户取消状态结束当前操作，不误报系统级崩溃错误。

### 2.3 安全约束

- 服务端日志、Diagnostics Trace（[sanitize.ts](../../lib/logger/sanitize.ts)）及 API 响应中绝不允许回显或持久化明文密码 / PAT。
- 凭证作用域严格按请求实际对应的 `remote` 的 `protocol + host`（开启 `credential.useHttpPath` 时包含 `path`）写入，不得越权覆盖其他域名的钥匙串条目。

---

## 3. 需求二：LOCAL 与 Electron 桌面端原生目录选择及本地权限处理弹窗

### 3.1 目标与核心体验

彻底理顺 Web LOCAL、浏览器 Edge、以及 Electron 桌面 App 三种运行态下的目录选择链路与系统权限弹窗：消除浏览器 FS API 在 LOCAL 模式下的越权抢跑，并在 Electron 打包环境中用原生窗口替代 `osascript`；当 LOCAL 模式遇到**系统文件读写或自动化权限缺失（`EPERM` / `EACCES` / macOS TCC / Finder 自动化拒绝）**时，**严禁只抛报错 Toast 结束**，必须弹出带直接处置动作的「本地权限处理弹窗」。

### 3.2 功能规格

1. **严格按驱动模式分流目录选择器（修复越界入口）**
   - 清理 [GitAssociateRepoGuide.tsx](../../components/git/GitAssociateRepoGuide.tsx) 与其他潜在入口中“在 LOCAL 模式下只要浏览器支持 `window.showDirectoryPicker` 就优先调用浏览器 FS API”的判断。
   - 约定统一规则：
     - **Edge 模式 (`/git`)**：走浏览器 `window.showDirectoryPicker`（`FileSystemDirectoryHandle`）。
     - **LOCAL 模式 (`/local`) 与桌面 App**：一律只走服务端/原生选择器，不触碰浏览器文件句柄确认框，确保拿到真实绝对磁盘路径并交由 Node 读写。
2. **Electron 桌面端原生 `dialog.showOpenDialog` 通道**
   - 扩展 [electron/main.cjs](../../electron/main.cjs) 与 [electron/preload.cjs](../../electron/preload.cjs)（及 `/api/pick` 或前端运行态判断），当检测到运行在 Electron 桌面壳内时，文件夹选择（单选/多选/Clone 目标父目录）直接调用 Electron 主进程原生 `dialog.showOpenDialog`。
   - 原生窗口挂载在当前 `BrowserWindow` 之上，不依赖 `/usr/bin/osascript` 唤起 Finder（[osx.ts](../../services/platform/pick/osx.ts) 仅保留给纯浏览器访问 LOCAL Web 服务时作为 fallback），从而**消除桌面 App 下首次“允许控制 Finder”的 macOS 自动化权限弹窗**。
3. **LOCAL 本地权限缺失统一拦截与处理弹窗（核心要求：必须提供处理手段）**
   - **服务端结构化错误分类**：当 Node 端文件操作、Git 仓库读写、或 `/api/pick`（如 Finder `-1743` 自动化拒绝）返回 `EPERM`、`EACCES`、`Operation not permitted` 或自动化权限拒绝时，接口统一返回结构化权限错误（`code: 'LOCAL_PERMISSION_REQUIRED'`、`permissionScope: 'files_and_folders' | 'automation' | 'filesystem'`、`targetPath` 摘要、`hostProcessHint` 如 `Yggit` / 终端进程名），**不允许仅作为普通 500 文本抛出**。
   - **前端统一弹出「需要系统/目录权限」操作弹窗**，根据受阻类型直接提供可点处理手段：
     - **操作 1：「前往系统设置开启权限」** — 通过平台宿主能力（[services/platform/host](../../services/platform/host/osx.ts) / Electron `shell.openExternal`）一键拉起系统对应隐私面板（如 macOS `Privacy_FilesAndFolders` / `Privacy_Automation`，Windows 隐私设置），并高亮提示用户需要勾选的宿主应用名称（`Yggit` 或启动服务的终端应用）及受阻目录路径；
     - **操作 2：「我已开启权限，立即重试」** — 用户在系统设置授完权后回到 Yggit 点击即可重放原操作（或重新加载项目），无需重新寻找入口；
     - **操作 3（受阻兜底处理手段）**：
       - 若为「控制 Finder」选目录被拒：在弹窗内直接提供**手动输入 / 粘贴本地目录路径**入口确认导入，不因 Finder 自动化授权失败卡死；
       - 若为特定目录只读/系统权限拒绝：提供**「在 Finder / 访达中定位检查权限」**（复用 `/api/reveal`）以及**「选择其他目录/项目」**入口。
4. **桌面应用打包签名与钥匙串 ACL 解耦约定**
   - 在桌面打包（[electron-builder.yml](../../electron-builder.yml)）维持 ad-hoc 签名的前提下，所有钥匙串读写均通过需求一定义的独立系统二进制 `git-credential-osxkeychain` 完成，不直接由主程序二进制以自身签名身份创建钥匙串项，从而确保**Yggit 桌面端升级覆盖后不反复弹出“访问钥匙串”ACL 确认框**。

---

## 4. 需求三：Edge 挂载目录句柄失效 / 丢失弹窗引导与两级恢复

### 4.1 目标与核心体验

在纯浏览器 Edge 模式下，当读写、提交（`Commit`）、推送（`Push`）、拉取（`Pull`/`Fetch`）或加载仓库遇到目录句柄权限过期或句柄未找到（`RESOURCE_UNRESOLVED` / `PERMISSION_REQUIRED` / `NotAllowedError`）时，用**清晰的应用内提示弹窗**替代零散报错或孤立 Toast，借助用户弹窗点击（满足 Chrome User Activation 要求）优先直唤浏览器左上角原生续权气泡；若句柄彻底不存在或续权失败，无缝引导重新选择对应仓库目录或切换其他项目，恢复后自动刷新并重放原操作。

### 4.2 功能规格

1. **可恢复句柄错误统一识别（`edge-permission.ts`）**
   - 在 `isEdgePermissionError`（[edge-permission.ts](../../lib/git/edge-permission.ts)）中显式纳入 `RESOURCE_UNRESOLVED`（与既有 `PERMISSION_REQUIRED`、`NotAllowedError`、`SecurityError` 对齐），同时继续严格排除不可恢复的 Chromium `.git/config` / `.git/hooks` 策略拦截（`isBrowserGitPolicyBlockedError`）。
   - 修复 `reauthorizeEdgeDirectoryHandle` 在 `existingHandle === null`（句柄完全丢失）兜底调用 `showDirectoryPicker` 时的目录校验：同样要求校验所选目录包含 `.git` 目录，防止误选父级或非 Git 目录覆盖写回 IndexedDB。
2. **应用内「句柄失效 / 需重新授权」弹窗与两级恢复**
   - 当 Edge 模式操作（含加载读取及 `stage` / `commit` / `push` / `pull` / `fetch` / 写分支等）命中可恢复句柄错误时，弹出明确的模态对话框提示：“当前 Edge 仓库目录句柄已失效或权限已过期，需要重新授权后继续”。
   - 弹窗主操作：**「重新授权（优先唤醒浏览器授权）」** — 在点击事件中直接调用 `reauthorizeEdgeDirectoryHandle(repoId, mode)`：
     - 若 IndexedDB 仍存有句柄 → 直接触发 `existingHandle.requestPermission({ mode })` 唤起浏览器左上角原生权限确认气泡，无需用户重翻目录；
     - 若句柄已丢失或 Chrome 拒绝 `requestPermission` → 自动降级唤起 `window.showDirectoryPicker` 让用户重选一次对应仓库文件夹，覆盖保存回原 `repoId` 并派发 `yggit:edge_handle_updated`。
   - 弹窗次操作：**「重新选择/切换项目」** — 关闭当前弹窗并直接打开左上角项目切换菜单（或触发选择新项目流程），方便用户改开其他仓库；点击「取消」则安全中止当前操作。
   - 同步升级 [GitLogFilePanel.tsx](../../components/git/log-page/GitLogFilePanel.tsx) 空状态「重新授权」按钮与 [edge-permission-ui.ts](../../lib/git/edge-permission-ui.ts) 写错误引导：优先走上述两级恢复并在授权成功后自动重放被中断的操作（`onRetry`）或重拉图谱。

---

## 5. 验收标准

1. **LOCAL HTTPS 鉴权闭环**
   - 在本机无目标仓库凭证或 Keychain 存有失效 Token 的情况下，于 `/local` 点击工具栏或分支右键 `Push` / `Pull` / `Fetch`：
     - 不等待 `30s` 超时，立刻弹出账号 + 密码/PAT 填写窗；
     - 提交有效 PAT 后自动写入 macOS Keychain（`erase` 旧条目 → `store` 新条目），且**未**向 `~/.git-credentials` 写入明文；
     - 原推送操作自动重试并成功完成，图谱与远端状态即时刷新。
   - 若远端为 `git@...`（SSH），鉴权失败时明确提示 SSH 密钥排查指引而非误弹 HTTPS 密码窗。
2. **目录选择与 LOCAL 权限弹窗收敛**
   - Chrome 浏览器访问 LOCAL 模式关联仓库或打开项目时，不再弹出浏览器原生的 `showDirectoryPicker` 沙盒授权框。
   - Electron 桌面端点击打开项目/选择克隆目录时，直接弹出挂靠主窗口的原生系统选择框，不再向 macOS 申请「控制 Finder」自动化权限；使用 `git-credential-osxkeychain` 存过凭证后重启或重新打包 Electron App，再次推送不再触发系统钥匙串 ACL 重复弹窗。
   - LOCAL 模式下触发 `EPERM` / `EACCES` / TCC 拒绝 / Finder `-1743` 自动化拒绝时，不再只闪退一条错误文本，而是弹出统一权限处理弹窗，支持**一键跳转系统隐私设置、已授权后直接重试、手动填写路径或定位目录检查**。
3. **Edge 句柄失效两级恢复**
   - Edge 挂载项目在权限回退或句柄被清理后触发读写 / Commit / Push：立即弹出清晰的应用内「需重新授权」提示窗；
   - IndexedDB 句柄仍在时点击主按钮可直接拉起 Chrome 左上角授权气泡；句柄丢失（`RESOURCE_UNRESOLVED`）时自动降级拉起目录选择器并校验 `.git` 后写回原 `repoId`；授权完成自动刷新视图或重放原操作；用户也可以从同一弹窗直接切去打开其他项目。
4. **安全与回归测试**
   - 新增单测覆盖：Git 鉴权失败识别（HTTPS vs SSH vs 普通合并/网络错误）、`stdin` 凭证报文生成与先 `erase` 后 `store` 顺序、前端凭据弹窗拦截重试与取消态、Electron/LOCAL 目录选择分支分流、日志脱敏检查。
   - `pnpm format:check && pnpm embedding:check && pnpm lint:check && pnpm typecheck && pnpm test --maxWorkers=4` 全部通过。
