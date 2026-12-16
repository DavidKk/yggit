# PRD: 桌面端 Tauri v2 轻量化外壳迁移、依赖瘦身与内存治理

> 状态：草案（待确认实施）  
> 关联现有模块：[package.json](../../package.json) · [next.config.ts](../../next.config.ts) · [constants/paths.ts](../../constants/paths.ts) · [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts) · [components/sk/CodeEditor.tsx](../../components/sk/CodeEditor.tsx) · [components/git/gitHighlight.ts](../../components/git/gitHighlight.ts) · [lib/agent/tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts) · [scripts/build/prepare-electron-app.mjs](../../scripts/build/prepare-electron-app.mjs) · [.github/workflows/build-app.yml](../../.github/workflows/build-app.yml)

---

## 1. 背景与痛点分析

当前 Yggit 桌面端采用 Electron 41 + Next.js Standalone 架构。经对本机打包产物（`release/mac-arm64/Yggit.app`）及全仓依赖审计，存在以下核心痛点：

1. **应用包体积过大（解压后达 `408 MB`）**
   - 单 `Electron Framework + Chromium` 外壳与许可文件即占去 **`280 MB`**（`Frameworks` 262 MB + `LICENSES.chromium.html` 18 MB）。
   - `app-root`（122 MB）及 `package.json` 中存在多处零业务引用的历史遗留依赖（`@lydell/node-pty`、`kuromoji`、`drizzle-orm`、`socks`、`tuf-js`、`bing-translate-api`、`wordguard`），以及全站图片已开启 `unoptimized` 却仍被捆绑进独立产物的 `sharp-libvips`（`17.5 MB`）。
2. **常驻内存偏高（常规仓库约 `450 ~ 750 MB`）**
   - Chromium 独立主进程、GPU 进程、多个 Utility 进程固定消耗 `280 ~ 450 MB` 底座内存。
   - 前端长期运行时存在三处慢性内存驻留：
     - [gitHighlight.ts](../../components/git/gitHighlight.ts) 的 Shiki `tokenCache` 仅按文件个数（36 个）限流，未限制总字符容量，且将完整源码拼入 Map Key，打开多个大文件后易常驻 `80 ~ 180 MB`；
     - [tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts) 的本地向量模型（`Granite 97M` ONNX WASM）Worker 一旦唤醒即永久驻留（`160 ~ 240 MB`），缺少空闲休眠释放；
     - [CodeEditor.tsx](../../components/sk/CodeEditor.tsx) 默认从外部 CDN 加载 Monaco 脚本（离线/内网受限），且离开配置页后未主动清理游离 Model。
3. **后端技术栈天然轻量，无需绑定 Electron**
   - 经全仓扫描，`app/api/**` 与 `services/**` 仅使用标准 Node 文件与进程能力（`node:fs`、`node:child_process` 调本机 `git` 与 CLI Agent、标准 `fetch` 调 OpenAPI / MCP、以及 `lib/auth/sqlite-store.ts` 使用 Node 内置 `node:sqlite`），完全不依赖 Electron 专有 Node C++ 插件。

---

## 2. 产品目标与量化指标

在 **100% 保持「Web / 云端 Edge 版 + 本地/企业内网 Server 版 + 桌面 App 版」单代码库三端同构** 的前提下，将桌面运行外壳切换至 **Tauri v2（系统原生 WebView + 最新版 Node Sidecar）**，并同步完成依赖与内存瘦身：

| 指标维度                                       | 迁移前（Electron 41） | 迁移后目标（Tauri v2 + 最新版 Node Sidecar） |
| :--------------------------------------------- | :-------------------- | :------------------------------------------- |
| **解压后应用体积（`.app` / 安装目录）**        | `~408 MB`             | **`~145 – 170 MB`**（减少 **`240 MB+`**）    |
| **分发安装包体积（`.dmg` / `.zip` / `.exe`）** | `~115 – 150 MB`       | **`~42 – 58 MB`**                            |
| **日常常驻总内存（常规仓库）**                 | `~450 – 750 MB`       | **`~220 – 380 MB`**（空闲回收后更低）        |
| **后端 API 与业务代码复用率**                  | 100%                  | **100%（零分叉）**                           |
| **离线 / 企业内网可用性**                      | Monaco 依赖外网 CDN   | **100% 离线可用**（Monaco 本地化打包）       |

---

## 3. 系统兼容范围与兜底策略

### 3.1 桌面 App 官方支持系统基线

- **macOS**：**`macOS 13.1 Ventura` 及以上**（macOS 13.1 / 14 Sonoma / 15 Sequoia，`arm64` Apple Silicon 与 `x86_64` Intel）。
  - _依据_：全站主题与图谱高亮深度使用 CSS Color Level 4 `color-mix(in oklab, ...)`，系统内置 `WKWebView` 自 macOS 13.1（Safari 16.2）起原生支持。
- **Windows**：**`Windows 10 (1803+)` / `Windows 11`（`x64`）**。
  - _依据_：基于常青（Evergreen）Microsoft Edge `WebView2`（Chromium 内核）；若极少数精简版 Win10 缺失运行时，NSIS 安装包通过 `downloadBootstrapper` 自动引导补齐。
- **Linux（可选扩展）**：`Ubuntu 22.04+` / `Fedora 38+`（`webkit2gtk-4.1`）。
- **内置 Node Sidecar 版本**：采用**最新稳定版 Node.js（Node `25.x`）**，原生内置 `node:sqlite`、Web Fetch API 等现代特性。

### 3.2 低版本系统与特殊环境兜底策略

- 对于低于 `macOS 13.1` 的旧款 Mac 或无 GUI 的远程开发机，用户可直接使用 **本地服务版（`pnpm start` / Docker / 独立 Node 服务）** 搭配本机新版 Chrome / Edge / Firefox 浏览器访问，功能与桌面 App 100% 对等。

---

## 4. 核心功能需求规格

### 4.1 Tauri v2 桌面外壳与无缝原生体验

1. **本地服务透明托管**：
   - 双击启动 App 后，Tauri 主进程自动在后台拉起内置最新版 Node Sidecar 运行 Next.js Standalone 服务。
   - **端口冲突自动避让**：优先探测 `9009`，若已被本地开发服或其他软件占用，自动顺延至 `9010+` 空闲端口，杜绝端口冲突白屏或误连其他进程。
   - **单实例保护**：重复点击应用图标时直接唤醒并聚焦已有主窗口，不重复拉起后台服务。
   - **防僵尸进程**：无论正常退出（`Cmd+Q` / 菜单退出）还是宿主进程异常崩溃，后台 Node Sidecar 均须在毫秒级自动随父进程退出，绝不残留后台孤儿进程。
   - **macOS Dock 行为对齐**：macOS 下按 `Cmd+W` 仅关闭窗口保留后台热实例，点击 Dock 图标秒开恢复窗口；按 `Cmd+Q` 彻底退出并回收服务。
2. **macOS / Linux 用户开发环境 `PATH` 自动继承**：
   - 从 Finder / Launchpad 启动时自动探测并合并用户 Login Shell `PATH`（以及 `/opt/homebrew/bin`、`/usr/local/bin`、`~/.local/bin` 等兜底路径），确保 Homebrew `git`、`git-lfs`、SSH 凭据助手及本地 CLI Agent（`claude`、`codex`、`gemini` 等）与终端环境一致可用。
3. **前端原生桥接零改动兼容（`window.yggitDesktop`）**：
   - 保持 [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts) 现有接口契约不变：
     - `pickDirectory({ multiple, prompt })`：调用 Tauri 原生系统文件夹选择对话框，直接返回真实绝对路径，不触发 macOS「控制 Finder」自动化多余授权，也不弹浏览器目录权限提示。
     - `openPrivacySettings(scope)`：在遇到 macOS TCC 目录权限拦截时，一键跳转系统设置对应隐私面板。
   - 外部链接安全拦截：点击仓库远端 GitLab/GitHub 链接、MR 链接或文档外链时，统一调用系统默认浏览器打开，不在 App 主窗口内跳出工作台。
4. **桌面端专属界面收敛（屏蔽不适用的纯浏览器 Edge 入口）**：
   - 由于 macOS `WKWebView` 不实现 `window.showDirectoryPicker`，且桌面 App 本身拥有完整高性能原生本地读写能力，在 `YGGIT_SERVICE=app` 桌面端运行态下，**自动隐藏/禁用切换至「纯浏览器 Edge 本地目录句柄模式」的入口**，避免用户误触不支持的浏览器 API。
5. **原生菜单与窗口状态记忆**：
   - 内置标准原生菜单栏（macOS 应用菜单、`Edit` 撤销/重做/剪切/复制/粘贴/全选、`View` 刷新/缩放/全屏/开发者工具、`Window` 最小化/缩放），保障 `WKWebView` 下所有输入框与代码编辑器的系统快捷键 100% 生效。
   - 自动记忆窗口尺寸、位置与最大化状态；当外接显示器拔出导致旧坐标越界时自动安全归位到主屏幕。

### 4.2 依赖清理、离线化与内存定向治理

1. **移除冗余重依赖**：
   - 清理 `package.json` 中确认零引用的历史遗留依赖（`@lydell/node-pty`、`kuromoji`、`bing-translate-api`、`drizzle-orm`、`socks`、`tuf-js`、`wordguard`）。
   - 在桌面端打包组装阶段剔除未使用的 `sharp` / `@img/sharp-libvips-*` 原生库（立减 `~18 MB`）。
2. **Monaco Editor 本地化与卸载回收**：
   - 将 [CodeEditor.tsx](../../components/sk/CodeEditor.tsx) 切换为加载本地 `monaco-editor` 包资源（消除 `cdn.jsdelivr.net` 外网依赖），并在编辑器组件卸载时主动销毁关联 TextModel。
3. **Shiki 语法高亮容量预算与 Embedding Worker 空闲休眠**：
   - 为 [gitHighlight.ts](../../components/git/gitHighlight.ts) 增加总字符容量上限与短哈希缓存键，超限时按 LRU 驱逐大文件 Token 树。
   - 为 [tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts) 增加 **3 分钟空闲自动休眠（`worker.terminate()`）**，下次触发向量检索时透明唤醒，平时零内存占用。
   - 为内置 Node Sidecar 默认配置 `--max-old-space-size=256` 软堆上限，促使 V8 积极 GC。

---

## 5. 验收标准（Acceptance Criteria）

1. **体积验收**：macOS `arm64` 打包出的 `Yggit.app` 解压体积 `<= 175 MB`（相比原 `408 MB` 缩减 `> 55%`），压缩分发包 `<= 60 MB`。
2. **功能与 WebView 渲染验收**：
   - 在 macOS `WKWebView` 与 Windows `WebView2` 下，工作台（Workdesk）、Git 图谱（含窄列吸顶、半透明遮罩、分支聚焦、节点 Hover 卡片）、Diff 查看器、Agent 侧栏流式对话、原生选文件夹、系统钥匙串 Git 推送拉取、配置页 Monaco 编辑（断网状态下）全部正常可用，无样式透明或快捷键失效。
3. **稳定性与数据隔离验收**：
   - 本机已运行 `pnpm dev`（占用 `9009`）时双击启动 `Yggit.app`，自动避让至 `9010+` 独立正常启动；
   - 所有配置、项目列表、Agent 会话、SQLite 数据库均写入系统 `userData/data`，`.app` 包内零写入；
   - `kill -9` 强杀 Tauri 主进程后，后台 Node Sidecar 在 1 秒内自动退出，无残留端口占用。
4. **三端回归验收**：`pnpm dev`、`pnpm build`（Web/Server 构建）及全量 `pnpm ok:ci` 100% 通过。
