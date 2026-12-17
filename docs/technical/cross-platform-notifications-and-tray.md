# 技术架构设计：三端统一通知调度、浏览器授权握手、后台防冻结与桌面状态栏同步架构

> 状态：草案（待确认实施）  
> 关联 PRD：[docs/prd/cross-platform-notifications-and-tray.md](../prd/cross-platform-notifications-and-tray.md)  
> 关联代码：[lib/notifications/system-notifications.ts](../../lib/notifications/system-notifications.ts) · [components/notification/SystemNotificationBridge.tsx](../../components/notification/SystemNotificationBridge.tsx) · [components/git/agent/settings/NotificationSettingsCard.tsx](../../components/git/agent/settings/NotificationSettingsCard.tsx) · [public/sw.js](../../public/sw.js) · [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts) · [src-tauri/src/tray.rs](../../src-tauri/src/tray.rs) · [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs)

---

## 1. 总体架构概览

为确保 **Desktop App（Tauri v2）**、**Web Local（本地/企业内网 Node 服务 + 浏览器）** 与 **Web Edge（纯浏览器零后端）** 三种运行模式共享同一套通知领域模型与事件源，同时在投递层精准适配各端原生权限、前后台状态判定与后台保活机制，系统采用 **「统一事件总线 + 双轨前后台守卫 + 多端原生投递适配器」** 三层架构：

```mermaid
flowchart TB
  subgraph EventSources["Unified Event Producers (Shared Across App / Web Local / Web Edge)"]
    AgentTurn["Client Agent Turn & Pending Tool Approval"]
    ServerRuns["Local Server Background Agent & Watch Runs (/api/git/agent/runs)"]
    WorkdeskDelta["Workdesk Engine Actionable Recommendations & Auto-Batch Results"]
    AppUpdater["Desktop Verified Update Ready Signal (Desktop Only)"]
  end

  subgraph CoreStore["lib/notifications/system-notifications.ts (Opt-in Store & Deduplicator)"]
    OptInGate["Strict Opt-in, Category Filter, Mute Check & LRU Key Deduplication"]
    FeedStore["Unread Feed Store (localStorage + useSyncExternalStore)"]
    FocusPolicy["Background-Only Suppression Policy (backgroundOnly vs force)"]
    OptInGate --> FeedStore --> FocusPolicy
  end

  subgraph DesktopAdapter["Desktop App Delivery Adapter (Tauri v2 Rust)"]
    TraySync["src-tauri/src/tray.rs (Dynamic Menu Bar / System Tray Toggle & Badge)"]
    WinFocusCheck["Native Window Probe: is_minimized() || !is_visible() || !is_focused()"]
    OsNotify["tauri-plugin-notification (OS Permission Handshake + Native Banner + Wakeup)"]
  end

  subgraph WebAdapter["Web Local & Web Edge Delivery Adapter (Browser)"]
    PermGuard["Secure Context (HTTPS / localhost) & Notification.requestPermission()"]
    TabFocusCheck["Browser Visibility Probe: visibilityState === 'hidden' || !document.hasFocus()"]
    SWNotify["Service Worker (/sw.js showNotification + notificationclick Tab Focus)"]
    DirectFallback["Window Notification API Fallback"]
  end

  EventSources --> OptInGate
  FeedStore -->|"Desktop Only"| TraySync
  FocusPolicy -->|"isDesktopApp() === true"| WinFocusCheck --> OsNotify
  FocusPolicy -->|"Web Local or Web Edge"| PermGuard --> TabFocusCheck --> SWNotify
  TabFocusCheck -.->|"SW Unavailable"| DirectFallback
```

---

## 2. 偏好模型与环境能力探测契约

### 2.1 偏好数据结构（`SystemNotificationPrefs`）

在 [lib/notifications/system-notifications.ts](../../lib/notifications/system-notifications.ts) 中扩展 `backgroundOnly` 字段，保持向后兼容与严格默认关闭：

```ts
export type NotificationEnvironmentCapability =
  | 'desktop_native' // Tauri v2 Desktop App
  | 'web_supported' // Browser in Secure Context (https://, localhost, 127.0.0.1) with Notification API
  | 'web_insecure_context' // Plaintext LAN HTTP (e.g. http://192.168.1.10:9009) where browsers block Notification/SW
  | 'web_unsupported' // Embedded WebView or mobile browser without Notification API

export interface SystemNotificationPrefs {
  /** Master system notification banner switch; strictly false by default. */
  enabled: boolean
  /** Desktop App menu bar / system tray icon independent switch; strictly false by default. */
  trayEnabled: boolean
  /** Deliver OS/browser banners only when window/tab is minimized, hidden, or unfocused; true by default. */
  backgroundOnly: boolean
  /** Temporary Do-Not-Disturb mute toggle; false by default. */
  paused: boolean
  /** Subscribe to Agent turn completions, background runs, and pending approvals. */
  agentUpdates: boolean
  /** Subscribe to new Workdesk task recommendations. */
  workdeskUpdates: boolean
}
```

### 2.2 四态环境与权限实时感知（无需强刷页面）

Web 端（Web Local 与 Web Edge）在渲染配置页及派发通知前，按以下优先级判定环境能力与实时权限：

1. **`isDesktopApp()` 为 `true`**：返回 `'desktop_native'`，通过 `window.yggitDesktop.getNotificationPermission()` 查询操作系统原生授权状态（`'granted' | 'denied' | 'default'`）。
2. **`typeof window !== 'undefined' && !window.isSecureContext`**：
   - 当开发者或团队成员通过明文局域网 IP（如 `http://192.168.31.8:9009`）访问 **Web Local** 服务时，现代浏览器（Chromium / Safari / Firefox）会在底层移除或封禁 `Notification` 与 `navigator.serviceWorker`。
   - 返回 `'web_insecure_context'`，前端配置卡片禁用开关并明确提示改用 `http://localhost:<port>` 或配置反向代理 `HTTPS`。
3. **`typeof Notification === 'undefined'`**：返回 `'web_unsupported'`。
4. **标准 Web 支持环境（`'web_supported'`）**：
   - 读取 `Notification.permission`，并在支持 `navigator.permissions.query({ name: 'notifications' })` 的浏览器中注册 `permissionStatus.onchange` 监听器：
   - 一旦用户在浏览器地址栏锁形图标中把权限从 `Block` 改为 `Allow`（或反之），UI 状态徽标与开关可用性**实时自动更新**，若权限被外部撤销则同步将 `enabled` 安全回落并提示用户。

---

## 3. 权限申请握手协议（Desktop App vs Web Local / Web Edge）

```mermaid
sequenceDiagram
  participant User as "User (Settings -> General)"
  participant UI as "NotificationSettingsCard"
  participant Bridge as "SystemNotification Store"
  participant BrowserOrOS as "Browser Permission UI / OS Notification Center"

  User->>UI: "Click Enable System Notifications (User Gesture)"
  alt Desktop App (Tauri v2)
    UI->>Bridge: "requestSystemNotificationOptIn()"
    Bridge->>BrowserOrOS: "invoke('yggit_notification_request_permission')"
    BrowserOrOS-->>Bridge: "{ granted: true/false, state }"
    alt Denied in macOS/Windows System Settings
      Bridge-->>UI: "Show Denied Badge + 'Open System Notification Settings' Button"
    else Granted
      Bridge-->>UI: "Persist enabled=true & Sync Tray if Enabled"
    end
  else Web Local / Web Edge
    UI->>Bridge: "requestSystemNotificationOptIn() (Synchronous Gesture Chain)"
    Bridge->>BrowserOrOS: "Notification.requestPermission()"
    BrowserOrOS-->>Bridge: "'granted' | 'denied' | 'default'"
    alt 'granted'
      Bridge->>Bridge: "Register /sw.js Service Worker"
      Bridge-->>UI: "Persist enabled=true + Success Toast"
    else 'denied' or 'default'
      Bridge-->>UI: "Revert Switch to false + Render Inline Browser Site-Settings Guide"
    end
  end
```

### 3.1 Web 端用户手势（User-Gesture）同步链路约束

Safari 与 Firefox 若发现 `Notification.requestPermission()` 之前经过了不相关的异步 `fetch` 等待，会将其判定为“非用户手势触发”并直接静默拒绝。因此：

- 在 `Web Local` / `Web Edge` 分支中，`handleToggleMaster` 点击回调必须在**第一个微任务内直接调用 `Notification.requestPermission()`**，待拿到 `'granted'` 结果之后再去异步执行 `navigator.serviceWorker.register('/sw.js')`！

### 3.2 Desktop App 原生权限校验与系统设置跳转

在 [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs) 中补齐两个轻量原生命令：

1. `yggit_notification_permission`：调用 `app.notification().permission_state()` 返回当前系统通知授权状态；
2. `yggit_notification_request_permission`：当状态不为 `Granted` 时调用 `app.notification().request_permission()`；若用户在 macOS「系统设置 -> 通知 -> Yggit」中手动关闭了通知权限，前端卡片提供一键调用 `openPrivacySettings('notifications')`（macOS 打开 `x-apple.systempreferences:com.apple.Notifications-Settings.extension`，Windows 打开 `ms-settings:notifications`）直达系统开关。

---

## 4. 「状态栏常驻开关」与「最小化 / 后台智能通知分流」机制

### 4.1 状态栏图标（Menu Bar / System Tray）独立动态生命周期

状态栏图标由 `prefs.trayEnabled` **完全独立控制**，与 `prefs.enabled`（横幅通知）既可单独开启也可组合使用：

1. **开启（`trayEnabled: false -> true`）**：
   - 前端立即通过 `yggit_sync_tray` 通知 Rust 调用 `TrayIconBuilder::with_id("yggit-tray")` 动态挂载状态栏图标，无需重启 App；
   - Rust 将 `state.tray_resident` 设为 `true`，此时关闭主窗口仅执行 `win.hide()` 隐藏至后台继续运行本地服务与监听任务。
2. **关闭（`trayEnabled: true -> false`）**：
   - Rust 立即执行 `app.remove_tray_by_id("yggit-tray")` 从系统状态栏销毁图标，并将 `state.tray_resident` 设为 `false`。

### 4.2 智能前后台分流判定（解决“前台重复弹窗”与“最小化精准提醒”）

当产生一条新通知记录时：

1. **状态栏与未读数据源始终更新**：只要 `prefs.trayEnabled` 或 `prefs.enabled` 任一开启，新动态都会写入 `currentItems` 并实时刷新桌面状态栏菜单与未读角标。
2. **是否弹出系统级横幅通知（Banner / Toast）**，取决于 `shouldDeliverSystemBanner` 判定：
   - 若 `input.force === true`（用户主动点击「发送测试通知」）：**始终强制弹出**；
   - 若 `!prefs.enabled || prefs.paused`：**不弹出**；
   - 若 `prefs.backgroundOnly === false`（用户关闭了“仅后台/最小化弹出”）：**始终弹出**；
   - 若 `prefs.backgroundOnly === true`（默认推荐）：
     - **Desktop App（在 Rust `yggit_send_notification` 内原子判定，最精准）**：
       ```rust
       let is_background = match app.get_webview_window("main") {
           Some(win) => {
               let minimized = win.is_minimized().unwrap_or(false);
               let visible = win.is_visible().unwrap_or(true);
               let focused = win.is_focused().unwrap_or(true);
               minimized || !visible || !focused
           }
           None => true,
       };
       if payload.only_when_unfocused && !is_background {
           return Ok(SimpleActionResponse { ok: true, error: None });
       }
       ```
       即：只要用户将 App **最小化到 Dock（`minimized`）**、**关闭窗口隐藏到状态栏（`!visible`）**、或 **切到浏览器/终端/IDE 等其他软件（`!focused`）**，均立即通过操作系统通知中心发出提醒；若用户正聚焦在 Yggit 主窗口内操作，则静默跳过系统横幅。
     - **Web Local & Web Edge（在浏览器端实时判定）**：
       ```ts
       const isTabBackgrounded = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || !document.hasFocus())
       ```
       当用户 **最小化浏览器窗口**、**切换到其他浏览器 Tab（`visibilityState === 'hidden'`）** 或 **焦点切到其他桌面软件（`!document.hasFocus()`）** 时，立即弹出系统级浏览器通知！

---

## 5. 最小化与后台防休眠冻结设计（保障后台 100% 不漏报）

操作系统与浏览器对最小化/后台页面存在激进的省电冻结策略，必须针对三端分别解除节流瓶颈：

### 5.1 Desktop App：解除 macOS `WKWebView` 最小化挂起

- **问题根因**：macOS `WKWebView` 在宿主窗口 `is_minimized()` 或 `win.hide()` 后约 30~60 秒会进入 App Nap / Background Suspension，冻结渲染进程内的 `setTimeout` / `setInterval` 与轮询请求，导致后台跑完的 `yggit-node` 任务无法在 WebView 内及时触发通知桥接。
- **架构方案**：在 [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs) 创建主窗口 `WebviewWindowBuilder` 时显式配置：
  ```rust
  use tauri::webview::BackgroundThrottlingPolicy;
  // ...
  builder = builder.background_throttling(BackgroundThrottlingPolicy::Disabled);
  ```
  由于 Yggit 单窗口无多标签页开销，禁用 WebView 后台定时器冻结仅保持极低频的状态同步（内存无增长），却能保证最小化或隐藏至状态栏数小时后，一旦后台 Agent 任务结束仍能 **毫秒级** 弹出 macOS / Windows 系统通知。

### 5.2 Web Local：Web Worker 独立心跳突破浏览器后台 Tab 1 分钟节流

- **问题根因**：Chrome / Edge / Safari 会将后台标签页（`visibilityState === 'hidden'` 或浏览器最小化）的主线程 `setInterval` 强制降频至 `>= 60s`（甚至在密集休眠策略下延长到数分钟），导致 `subscribeGlobalActiveServerRuns` 轮询延迟。
- **架构方案**：
  - 当用户在 **Web Local** 模式下开启了 `prefs.enabled === true` 且页面进入 `visibilityState === 'hidden'`（或当前存在活跃后台任务）时，启用一个极轻量的内联 `Blob` Web Worker 计时器（约 15 行代码，无任何第三方依赖，页面关闭或关闭通知开关时立即 `worker.terminate()` 归零内存）：
  - 浏览器规范中专用 Web Worker 的定时器不受主线程 DOM Timer 冻结限制，可在存在活跃后台任务时保持稳定的 `4s` 节拍驱动一次 `/api/git/agent/runs` 状态同步（空闲无活跃任务时自动降频至 `30s`），确保浏览器最小化时服务端任务一完成就能立刻弹出通知。

### 5.3 Web Edge：同页流式连接与本地巡检实时回调

- **运行机制**：Web Edge 模式下无外部后端，Agent 模型流（`fetch` `ReadableStream`）与基于 `FileSystemDirectoryHandle` 的工作台巡检均运行在当前打开的浏览器上下文内。
- 活跃网络流（Active Network Stream）在现代浏览器中天然享有后台保活豁免权；只要用户未直接关闭该标签页（最小化浏览器或切去别的 Tab 均正常存活），流结束或审批卡生成瞬间即由 `SystemNotificationBridge` 调起 `ServiceWorkerRegistration.showNotification`。

---

## 6. 点击通知唤醒与深度路由跳转闭环

### 6.1 Desktop App 点击唤醒链路

1. **状态栏菜单点击**：[src-tauri/src/tray.rs](../../src-tauri/src/tray.rs) 捕获 `tray_item_<idx>` 点击 -> 调用 `reveal_or_create_main_window`（依次执行 `win.unminimize()`、`win.show()`、`win.set_focus()`）-> 向主窗口派发 `yggit:tray-action` 自定义事件携带 `{ type: 'navigate', id, href }` -> `SystemNotificationBridge` 标记已读并执行 `router.push(resolvedHref)`。
2. **操作系统通知横幅点击**：记录最近一次发出的原生通知目标 `{ id, href }`；通过 `tauri-plugin-notification` / 窗口激活回调将最小化或隐藏的主窗口恢复至前台并跳转至目标路由。

### 6.2 Web Local & Web Edge 点击聚焦链路（[public/sw.js](../../public/sw.js)）

1. 发送通知时通过 `reg.showNotification(title, { body, tag, icon: '/icon.png', data: { href, id } })` 写入目标路由与记录 ID。
2. 用户在 macOS / Windows 系统通知中心点击浏览器通知时触发 `/sw.js` 的 `notificationclick`：
   - 遍历 `self.clients.matchAll({ type: 'window', includeUncontrolled: true })`；
   - 若找到同源已打开的 Yggit 标签页：优先选择当前路径最匹配的窗口，调用 `client.focus()` 将最小化/后台浏览器拉回前台，同时 `client.postMessage({ type: 'yggit:notification-click', id, href })`，由前端无刷新路由跳转并消掉未读态；
   - 若用户已关闭原标签页：调用 `self.clients.openWindow(targetUrl)` 直接打开目标页面。

---

## 7. 模块拆分与测试验证方案

### 7.1 模块拆分（全部严格控制在 `<= 400` 行以内）

| 文件路径                                                     | 职责说明                                                                                   |
| :----------------------------------------------------------- | :----------------------------------------------------------------------------------------- |
| `src-tauri/src/tray.rs`                                      | 状态栏图标动态挂载/销毁、未读角标、动态菜单（含暂停/打开/检查更新/退出）                   |
| `src-tauri/src/lib.rs`                                       | `BackgroundThrottlingPolicy::Disabled`、原生通知权限检查/请求、窗口最小化/失焦状态判定     |
| `lib/notifications/system-notifications.ts`                  | 统一偏好与未读存储、四态环境探测、用户手势权限申请、前后台分流判定、SW / 原生双轨投递      |
| `lib/notifications/background-poll-ticker.ts`                | Web Local 开启通知且存在活跃任务时的轻量按需 Worker 心跳，空闲/关闭时自动销毁              |
| `components/notification/SystemNotificationBridge.tsx`       | 订阅 Agent 会话、后台服务端运行、工作台增量推荐与更新就绪信号，处理点击深链路由            |
| `components/git/agent/settings/NotificationSettingsCard.tsx` | `设置 -> 通用` 自适应配置卡片（状态栏开关、仅后台提醒开关、浏览器权限拒绝/非安全环境指引） |
| `public/sw.js`                                               | 同源静态缓存与 `notificationclick` 标签页唤醒聚焦                                          |

### 7.2 自动化测试矩阵

1. **单元测试（Jest，`__tests__/lib/notifications/system-notifications.spec.tsx`）**：
   - 验证默认 `enabled === false`、`trayEnabled === false`，页面初始化绝不调用 `Notification.requestPermission`；
   - 验证 **Web Local / Web Edge**：`default -> granted` 自动注册 `/sw.js`、`denied` 回弹开关并展示恢复指引、`isSecureContext === false` 识别非安全局域网环境；
   - 验证 **智能前后台分流**：`backgroundOnly === true` 时，前台可见聚焦态（`visibilityState === 'visible' && document.hasFocus() === true`）仅写入未读列表不弹横幅；切换至后台/最小化（`visibilityState === 'hidden'` 或 `hasFocus() === false`）时立即调用 `showNotification`；点击「发送测试通知」（`force: true`）在前台也强制弹出；
   - 验证同一 `runId` / `approvalId` 幂等去重不重复刷屏。
2. **Rust 单元测试（`cargo test`）**：
   - 验证 `TraySyncPayload` 在 `enabled: false` 与 `enabled: true` 间切换时的状态同步、标签截断与菜单构建逻辑。
