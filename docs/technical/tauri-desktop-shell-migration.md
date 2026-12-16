# 技术架构设计：Tauri v2 桌面运行外壳、Node 25 Sidecar 与内存瘦身架构

> 状态：草案（待确认实施）  
> 关联 PRD：[docs/prd/tauri-desktop-shell-migration.md](../prd/tauri-desktop-shell-migration.md)  
> 关联代码：[next.config.ts](../../next.config.ts) · [constants/paths.ts](../../constants/paths.ts) · [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts) · [components/sk/CodeEditor.tsx](../../components/sk/CodeEditor.tsx) · [components/git/gitHighlight.ts](../../components/git/gitHighlight.ts) · [lib/agent/tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts) · [.github/workflows/build-app.yml](../../.github/workflows/build-app.yml)

---

## 1. 总体架构概览

采用 **「Tauri v2 原生 Rust 外壳 (`WKWebView` / `WebView2`) + 最新版 Node.js (`v25.x`) Standalone Sidecar」** 双层同构架构，在不分叉任何一行 Next.js API 路由与业务服务代码的前提下，彻底剥离 `280 MB` 的 Chromium/Electron 运行时：

```mermaid
flowchart TB
  subgraph TauriApp["Tauri v2 Desktop Host (Rust, ~10 MB)"]
    SingleLock["Single-Instance Lock & Window State Manager"]
    EnvHydrator["Login Shell PATH Hydrator & Dynamic Port Allocator"]
    NativeMenu["Native OS Menu (App / Edit / View / Window)"]
    IpcCommands["Tauri Commands: pick_directory / open_privacy_settings"]
    WebView["System Native WebView (macOS WKWebView / Win WebView2)"]
  end

  subgraph NodeSidecar["Bundled Node v25.x Sidecar Process (--max-old-space-size=256)"]
    Watchdog["desktop-entry.cjs (stdin EOF Anti-Orphan Watchdog)"]
    NextServer["Next.js 16 Standalone server.js (127.0.0.1:<port>)"]
    GitCli["System git / CLI Agents (claude, codex, gemini)"]
    SqliteAuth["Built-in node:sqlite & YGGIT_DATA_DIR Storage"]
  end

  SingleLock --> EnvHydrator
  EnvHydrator -->|"spawn with piped stdin + YGGIT_* env"| Watchdog
  Watchdog --> NextServer
  NextServer --> GitCli
  NextServer --> SqliteAuth
  WebView -->|"HTTP / SSE (http://127.0.0.1:<port>)"| NextServer
  WebView <-->|"window.yggitDesktop bridge"| IpcCommands
```

### 为什么让 WebView 直接访问 `http://127.0.0.1:<port>` 而不是 `tauri://localhost`？

1. **100% 保持 Next.js App Router SSR + API 同源模型**：无需把应用拆成静态导出，所有 RSC、Route Handlers、SSE 流式响应、Middleware（`proxy.ts`）以及 [same-origin.ts](../../lib/security/same-origin.ts) 的 `Origin` / `Referer` / `Sec-Fetch-Site: same-origin` 安全校验原封不动生效。
2. **规避自定义协议在 `WKWebView` 下的兼容陷阱**：浏览器规范将 `http://127.0.0.1` 视为一等 **Secure Context（安全上下文）**，`IndexedDB`、`CacheStorage`（本地模型权重缓存）、`navigator.locks`、`BroadcastChannel`、`navigator.clipboard` 与 `Cookie` 均具备完整标准行为，不会遇到 `tauri://` 自定义 scheme 下的存储配额或跨域异常。

---

## 2. 目录结构与构建组装流水线

```text
src-tauri/
  ├── Cargo.toml                         # tauri v2, tauri-plugin-dialog, tauri-plugin-single-instance, tauri-plugin-opener
  ├── tauri.conf.json                    # bundle identifier (app.yggit.workbench), resources, externalBin, icons
  ├── capabilities/
  │   └── default.json                   # Tauri v2 ACL: 仅对本地主窗口授权 dialog 与自定义桥接 command
  ├── icons/                             # 复用现有高清图标生成 icns / ico / png
  ├── binaries/                          # 构建期自动拉取/拷贝并 strip 的最新 Node v25 二进制（gitignored）
  │   └── yggit-node-<target-triple>[.exe]
  └── src/
      ├── main.rs                        # 入口
      ├── lib.rs                         # 单实例锁、菜单安装、窗口生命周期、同源导航守卫
      ├── runtime_env.rs                 # Login Shell PATH 提取、TCP connect+bind 动态端口分配、token 生成
      ├── sidecar.rs                     # Node v25 Sidecar 启停、stdin 管道守护、就绪探针与错误弹窗
      └── window_state.rs                # 跨显示器安全的窗口尺寸/坐标持久化

scripts/build/
  ├── fetch-node-sidecar.mjs             # 按目标三元组拉取并缓存官方 Node v25.x 二进制（带 SHA256 校验 + Unix strip -x）
  ├── prepare-desktop-app.mjs            # 组装 .desktop-staging/app-root，注入 desktop-entry.cjs，剔除 sharp 等冗余文件与悬空软链
  └── desktop-entry.cjs                  # 轻量包装入口：监听 stdin EOF 自毁后启动 Next standalone server.js
```

### 2.1 Node v25 Sidecar 获取与体积裁剪（`fetch-node-sidecar.mjs`）

- 默认锁定最新稳定版 **Node `v25.x`**（支持通过 `YGGIT_NODE_SIDECAR_VERSION` 覆盖，本地快速开发未下载时可直接软链或拷贝本机 `process.execPath` 若主版本 `>= 24`）。
- 从 Node.js 官方发行源下载对应目标平台（`darwin-arm64`、`darwin-x64`、`win-x64`）压缩包并校验官方 `SHASUMS256.txt`，缓存至 `.cache/node-sidecar/` 避免重复下载。
- 在 macOS / Linux 下执行 `strip -x` 去除调试符号（可将 Node 二进制体积额外缩减 `~15 – 22 MB`）并重命名为 Tauri `externalBin` 规范要求的三元组文件名 `src-tauri/binaries/yggit-node-<target-triple>`。

### 2.2 Standalone 产物裁剪与防孤儿入口（`prepare-desktop-app.mjs` + `desktop-entry.cjs`）

1. **环境变量统一**：[next.config.ts](../../next.config.ts) 同时识别 `YGGIT_DESKTOP_BUILD=1`（向后兼容 `YGGIT_ELECTRON_BUILD=1`）开启 `output: 'standalone'`。
2. **精准瘦身**：组装 `.desktop-staging/app-root` 时：
   - 自动剥离 `node_modules/.pnpm/@img+sharp*`、`node_modules/.pnpm/sharp*`（省去 `~18 MB` 未使用的图片原生库）；
   - 自动剥离 `**/*.map`、`**/README.md`、`**/CHANGELOG.md`、`**/*.d.ts` 等非运行期文件；
   - 清理所有悬空符号链接，确保 macOS `codesign --deep --strict` 一次通过。
3. **父子进程共生守护（`desktop-entry.cjs`）**：
   ```js
   'use strict'
   // Immediately terminate the Node sidecar if the parent Tauri host process crashes or is SIGKILLed.
   process.stdin.resume()
   const exitCleanly = () => process.exit(0)
   process.stdin.on('end', exitCleanly)
   process.stdin.on('close', exitCleanly)
   process.on('SIGTERM', exitCleanly)
   process.on('SIGINT', exitCleanly)

   require('./server.js')
   ```
   Tauri Rust 侧以 `Stdio::piped()` 启动该脚本并持有 `ChildStdin` 句柄；一旦 Tauri 进程以任何方式终止（包括 `kill -9` 或崩溃），操作系统内核会立刻关闭管道写端，`desktop-entry.cjs` 收到 `EOF` 后立即毫秒级退出，彻底根除僵尸 Node 进程。

---

## 3. Tauri Rust 主进程核心机制设计

### 3.1 启动时序与环境变量注入

1. **单实例锁（`tauri-plugin-single-instance`）**：启动首步获取实例锁；若已有实例运行，直接触发主窗口 `unminimize() -> show() -> set_focus()` 并退出新进程。
2. **Login Shell `PATH` 水合（`runtime_env.rs`）**：
   - 在 macOS / Linux 下以 `2.5s` 超时执行 `$SHELL -ilc 'printf "__YGGIT_PATH_START__%s__YGGIT_PATH_END__" "$PATH"'`，按起止标记截取纯净 `PATH`，并与 `/opt/homebrew/bin`、`/usr/local/bin`、`~/.local/bin`、`~/.cargo/bin` 去重合并。
3. **动态端口分配（`resolve_available_port`）**：
   - 对候选端口（`9009..9039`，失败则回退 `0` 临时端口）先做 `150ms` `TcpStream::connect("127.0.0.1:<port>")` 探活（识别 `0.0.0.0` / `::` 通配监听），确认无活跃监听后再做 `TcpListener::bind("127.0.0.1:<port>")` 校验。
4. **数据目录隔离与内存上限注入**：
   - `YGGIT_ROOT` = `<resource_dir>/app-root`（只读代码包）
   - `YGGIT_DATA_DIR` = `<app_data_dir>/data`（用户持久化目录，复用 [constants/paths.ts](../../constants/paths.ts) 统一落盘）
   - `YGGIT_LOGS_DIR` = `<app_data_dir>/logs`
   - `YGGIT_SERVICE` = `app`，`YGGIT_API_LAN` = `0`，`NODE_ENV` = `production`
   - `NODE_OPTIONS` = `--max-old-space-size=256`（限制 V8 老生代闲置膨胀）
   - `YGGIT_AUTH_TOKEN` = `<YGGIT_DATA_DIR>/access/token`（64 位十六进制原子生成，权限 `0600`）

### 3.2 `window.yggitDesktop` 安全桥接与远程 URL IPC 权限配置

由于主窗口加载的是动态端口远程 URL `http://127.0.0.1:<port>`，在 Tauri v2 中需注意安全边界设计：

1. **动态 Capability 注入**：
   - 在 Rust `Builder::setup` 阶段，仅针对动态决定的精确源 `http://127.0.0.1:<activePort>` 动态注册 Capability（仅开放 `yggit_pick_directory` 与 `yggit_open_privacy_settings` 两个自定义 Command），并在 Command 内部二次校验 `webview.url().origin() == active_root_origin`，严禁任何第三方外链调用原生 IPC。
2. **`initialization_script` 无缝适配 [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts)**：
   ```js
   if (window.location.origin === __YGGIT_TRUSTED_ORIGIN__) {
     Object.defineProperty(window, 'yggitDesktop', {
       configurable: false,
       writable: false,
       value: Object.freeze({
         runtime: 'tauri',
         serviceMode: 'app',
         pickDirectory: (options) => window.__TAURI_INTERNALS__.invoke('yggit_pick_directory', { options: options || {} }),
         openPrivacySettings: (scope) => window.__TAURI_INTERNALS__.invoke('yggit_open_privacy_settings', { scope: scope || 'files_and_folders' }),
       }),
     })
   }
   ```
   同时更新 [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts) 的 TypeScript 类型定义：`runtime: 'electron' | 'tauri'`（`getDesktopBridge()` 判断 `bridge.serviceMode === 'app'` 或 `runtime === 'tauri' | 'electron'`），现有所有调用方无需修改一行代码。
3. **外部导航守卫（`on_navigation`）**：
   - 仅放行 `url.origin() == active_root_origin` 的页面导航；其余 `http:` / `https:` 链接一律拦截并调用系统默认浏览器打开。

---

## 4. WebView 兼容细节与桌面端模式收敛

1. **桌面端隐藏纯浏览器 Edge 模式入口**：
   - 在服务模式上下文（`YGGIT_SERVICE=app` / `getDesktopBridge() !== null`）下，隐藏工作台切换至 `/git`（纯浏览器 File System Access API Edge 模式）的切换项，固定运行于 `/local/*` 原生本地模式，彻底规避 macOS `WKWebView` 无 `window.showDirectoryPicker` 的限制。
2. **原生菜单快捷键保障（macOS `WKWebView` 必需）**：
   - 使用 `tauri::menu::{Menu, Submenu, PredefinedMenuItem}` 构建包含 `Undo`、`Redo`、`Cut`、`Copy`、`Paste`、`SelectAll`、`Fullscreen`、`Minimize`、`Quit` 的系统菜单，同时映射 `Cmd/Ctrl+R` 刷新与 `Cmd+Opt+I` / `F12` 唤起 WebView Inspector。
3. **Monaco Editor 离线本地化与 Model 释放（[CodeEditor.tsx](../../components/sk/CodeEditor.tsx)）**：
   - 通过 `loader.config({ monaco })`（仅在首次动态 `import('monaco-editor')` 时按需加载，不打入首屏包！）替代默认的 `cdn.jsdelivr.net` 远程脚本加载，使桌面 App 在完全断网或隔离内网环境下打开「配置 → Skills / 提示词」同样秒开。
   - 在 `CodeEditor` 卸载 `useEffect` 清理函数中主动释放编辑器关联的临时 Model，避免配置页反复进出产生内存残留。

---

## 5. 前端长时运行内存治理（Shiki + Embedding Worker）

### 5.1 Shiki 字节容量上限与短键优化（[components/git/gitHighlight.ts](../../components/git/gitHighlight.ts)）

- **现状问题**：`tokenCacheKey` 将完整文件源码字符串拼入 Map Key，且仅限制 `36` 条目未限制总体积。
- **优化方案**：
  - 使用轻量 `FNV-1a / cyrb53` 64-bit 内容摘要生成短 Key：`${theme}:${lang}:${code.length}:${hash64(code)}`（消除原文字符串二次驻留）。
  - 双重 LRU 阈值：`MAX_TOKEN_CACHE_ENTRIES = 36` 且 **`MAX_TOKEN_CACHE_CHARS = 480_000`**（约对应 480KB 源码的高亮 Token 树，峰值内存严格封顶在 `~25 MB` 以内）；单文件超过 `200_000` 字符的大文件只渲染不入长期缓存。

### 5.2 Embedding 向量 Worker 空闲休眠（[lib/agent/tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts)）

- **现状问题**：`workerInstance` 一旦创建并加载 `Granite 97M` ONNX 模型（约 `160 ~ 240 MB` WASM 线性内存），直到关闭应用都不会释放。
- **优化方案**：
  - 引入 `EMBEDDING_WORKER_IDLE_MS = 3 * 60 * 1000`（3 分钟空闲计时器）：每次 `embedTextsInWorker` / `ensureToolEmbeddingModel` 调用刷新计时器；当队列为空且连续 3 分钟无新调用时，自动执行 `workerInstance.terminate()` 并将 `workerInstance` 与 `activeLoadPromise` 置空。
  - 由于模型权重已持久化在浏览器 `CacheStorage` 中，下次用户向 Yggi 提问需要动态检索工具时，后台自动透明重建 Worker，既保留完整智能检索体验，又将日常浏览代码时的 `~200 MB` 模型内存直接归零。

---

## 6. 依赖清理与跨平台 CI/CD 升级方案

1. **`package.json` 依赖瘦身与脚本切换**：
   - 移除无引用的运行期依赖：`@lydell/node-pty`、`bing-translate-api`、`drizzle-orm`、`kuromoji`、`socks`、`tuf-js`、`wordguard`（以及移除旧 `electron` / `electron-builder` 开发依赖，新增 `@tauri-apps/cli@^2`）。
   - 脚本平滑映射（保留易记命令）：
     - `pnpm dev:app`：启动本地 Next 开发服并拉起 `tauri dev` 联调；
     - `pnpm build:app`：执行 `YGGIT_DESKTOP_BUILD=1 YGGIT_SERVICE=app pnpm build` + `fetch-node-sidecar.mjs` + `prepare-desktop-app.mjs`；
     - `pnpm dist:mac` / `pnpm dist:win` / `pnpm dist:dir`：调用 `tauri build` 输出对应平台的 `.app` / `.dmg` / `.zip` 与 Windows NSIS `.exe` 安装包。
2. **GitHub Actions 发布流水线（[.github/workflows/build-app.yml](../../.github/workflows/build-app.yml)）**：
   - 升级矩阵环境为 **Node `25.x` + `dtolnay/rust-toolchain@stable` + `swatinem/rust-cache@v2`**（缓存 Cargo 编译产物后 CI 增量构建仅需 2~3 分钟）。
   - 支持 macOS（`aarch64-apple-darwin` + `x86_64-apple-darwin` ad-hoc 签名并打包 zip/dmg）与 Windows（`x86_64-pc-windows-msvc` NSIS 安装包）自动上传 GitHub Release。

---

## 7. 分步实施计划（Implementation Phases）

1. **Phase 1：依赖瘦身与前端内存治理（无外壳变更，立即可测）**
   - 清理 `package.json` 零引用遗留依赖；
   - 实现 Shiki 短哈希 + 总字符预算 LRU、Embedding Worker 3 分钟空闲休眠、Monaco 离线本地加载与卸载清理。
2. **Phase 2：Tauri v2 工程初始化与 Node 25 Sidecar 组装**
   - 创建 `src-tauri/`（Rust 主进程、动态端口、Shell `PATH`、单实例锁、原生菜单、窗口记忆、`window.yggitDesktop` 桥接）；
   - 编写 `fetch-node-sidecar.mjs`、`desktop-entry.cjs`、`prepare-desktop-app.mjs`（含 `sharp` 剥离）。
3. **Phase 3：桌面端模式 UI 收敛、Electron 退役与真机打包验收**
   - 在 `app` 模式下隐藏纯浏览器 Edge 模式切换入口，兼容 `runtime: 'tauri'`；
   - 移除旧 `electron/`、`electron-builder.yml` 并更新 `.github/workflows/build-app.yml`；
   - 本机实测打包 `Yggit.app`，逐项核验体积（`<= 175 MB`）、内存占用、端口避让、防僵尸进程与全量 `pnpm ok:ci`。
