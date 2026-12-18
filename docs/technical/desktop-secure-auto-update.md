# 技术架构设计：Tauri v2 桌面端安全自动更新、六重防篡改校验与 Sidecar 平滑停机架构

> 状态：草案（待确认实施）  
> 关联 PRD：[docs/prd/desktop-secure-auto-update.md](../prd/desktop-secure-auto-update.md)  
> 关联代码：[src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) · [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) · [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs) · [src-tauri/src/sidecar.rs](../../src-tauri/src/sidecar.rs) · [src-tauri/src/tray.rs](../../src-tauri/src/tray.rs) · [scripts/dist.mjs](../../scripts/dist.mjs) · [.github/workflows/build-app.yml](../../.github/workflows/build-app.yml) · [lib/desktop-bridge.ts](../../lib/desktop-bridge.ts)

---

## 1. 架构概览与设计原则

由于 Yggit 桌面端采用 **「Tauri v2 原生宿主 + 后置注入 `Resources/app`（Next.js Standalone）与 `Helpers/YggitRuntime.app`（自包含 `yggit-node`）」** 的定制组装结构，直接使用未加防线的通用脚本下载器或未考虑后置注入顺序的默认签名流程会导致两个严重问题：

1. **签名时机错位风险**：若在 `tauri build` 阶段过早生成更新归档与签名，后续 [scripts/dist.mjs](../../scripts/dist.mjs) 注入 `Resources/app` 和迁移 `Helpers/YggitRuntime.app` 并重新 `codesign` 后，原先的更新包既缺失业务资源又会导致哈希失效。
2. **单一校验单点失效风险**：仅依赖 HTTPS 或仅依赖单一哈希/单一清单无法抵御镜像源污染、清单字段篡改、版本降级重放、公共 `/tmp` 本地进程竞态调包（TOCTOU）以及 Windows 下 `yggit-node.exe` 文件句柄锁死导致的半残覆盖。

为此，本架构在 **Rust 原生主进程（`src-tauri/src/updater.rs`）** 内构建全闭环的 **「六重防篡改安全更新引擎」**，前端 WebView 仅作为零信任状态展示与无参指令触发层：

```mermaid
flowchart TB
  subgraph CI["Release Pipeline (GitHub Actions / Release Signer)"]
    DistBuild["scripts/dist.mjs (Assemble Yggit.app + Resources/app + YggitRuntime.app + codesign)"]
    SignPkg["Post-Assembly Artifact Packager (.app.tar.gz / -setup.exe)"]
    CryptoSign["Ed25519 Signer (Private Key in CI Secret Only)"]
    ManifestGen["Generate latest.json (sha256 + size + pub_date + signature) + latest.json.sig"]
    GHRelease["GitHub Releases (HTTPS Asset Hosting)"]
    DistBuild --> SignPkg --> CryptoSign --> ManifestGen --> GHRelease
  end

  subgraph RustHost["Tauri v2 Native Host (Rust, Zero-Trust Enforcer)"]
    PinnedKey["Compile-Time Pinned Ed25519 Public Key & HTTPS Host Allowlist"]
    Gate1["Gate 1: HTTPS TLS 1.2+ & Strict Redirect Host Allowlist"]
    Gate2["Gate 2: latest.json.sig Verification & SemVer Anti-Downgrade (remote > current)"]
    Gate3["Gate 3: 0700 Private Staging Dir + Streaming Byte Cap + SHA-256 + Ed25519 .sig Check"]
    Gate4["Gate 4: Archive Path-Traversal & Symlink-Escape Sanitizer"]
    Gate5["Gate 5: OS Binary Integrity Pre-Flight (macOS codesign --verify --deep --strict)"]
    Gate6["Gate 6: Stop yggit-node Sidecar -> Atomic Swap with Rollback Backup -> app.restart()"]
    PinnedKey --> Gate1 --> Gate2 --> Gate3 --> Gate4 --> Gate5 --> Gate6
  end

  subgraph WebViewUI["Next.js Renderer (http://127.0.0.1:<port>)"]
    SettingsCard["Settings -> General: UpdateSettingsCard"]
    HeaderBadge["Topbar / Tray Ready Indicator & Active Agent Guard"]
  end

  GHRelease -->|"HTTPS Only"| Gate1
  WebViewUI <-->|"Origin-Verified Zero-URL IPC"| RustHost
```

---

## 2. 密码学信任模型与更新清单协议

### 2.1 密钥管理规范（Ed25519 / Minisign）

- **算法**：Ed25519 非对称数字签名（兼容 Tauri 官方 Minisign 格式，公钥长度短、验签确定性高、无 ASN.1 解析漏洞面）。
- **密钥生成（一次性离线执行）**：
  ```bash
  pnpm tauri signer generate -w ~/.tauri/yggit-updater.key
  ```
- **公钥固化**：
  - 公钥字符串同时写入 Rust 常量 `UPDATER_PUBLIC_KEY_BASE64`（`src-tauri/src/updater/trust.rs`）与 [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json)。
  - **禁止**从环境变量、CLI 参数、本地 JSON 文件或前端请求读取替代公钥（仅在 `#[cfg(test)]` 单元测试中允许注入测试公钥验证正向与反向篡改用例）。
- **私钥隔离**：
  - 私钥**严禁提交进代码库**（在 `.gitignore` 中全局屏蔽 `*.key`、`*updater*.pem`）。
  - 仅存储于 GitHub Repository Secrets：`TAURI_SIGNING_PRIVATE_KEY` 与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
  - 当本地开发执行 `pnpm dist:mac` 未提供签名私钥时，正常产出供本地测试的 `Yggit.app` 与 `.zip`，跳过 `.sig` 签名产物生成；在 CI `refs/tags/v*` 正式发布时若缺失私钥则**直接令构建失败（Fail-Closed）**，杜绝无签名版本流入线上。

### 2.2 双重签名更新清单结构（`latest.json` + `latest.json.sig`）

发布到 GitHub Release 的清单不仅包含各平台产物的 Ed25519 签名，还强制携带独立 `sha256`、`size`（精确字节数），并对整个 `latest.json` 原始字节生成独立的 `latest.json.sig` 清单签名：

```json
{
  "schemaVersion": 1,
  "version": "0.0.3",
  "pubDate": "2026-12-16T08:00:00Z",
  "notes": "- Support exact-first search ranking\n- Add Scroll-Settle & Spring graph panning",
  "platforms": {
    "darwin-aarch64": {
      "url": "https://github.com/DavidKk/yggit/releases/download/v0.0.3/Yggit-0.0.3-aarch64.app.tar.gz",
      "size": 101482910,
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "signature": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk..."
    },
    "darwin-x86_64": {
      "url": "https://github.com/DavidKk/yggit/releases/download/v0.0.3/Yggit-0.0.3-x64.app.tar.gz",
      "size": 104219302,
      "sha256": "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
      "signature": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk..."
    },
    "windows-x86_64": {
      "url": "https://github.com/DavidKk/yggit/releases/download/v0.0.3/Yggit_0.0.3_x64-setup.exe",
      "size": 88310416,
      "sha256": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      "signature": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk..."
    }
  }
}
```

> **为什么同时需要清单签名 `latest.json.sig`、包签名 `signature` 和 `sha256`？**
>
> - `latest.json.sig` 确保版本号、`notes`、`sha256`、`size` 和 `url` 从未被第三方篡改，杜绝用虚假高版本号诱导客户端反复发起无意义大文件下载；
> - `size` 字节上限在流式接收阶段实时生效，一旦响应体超过 `size` 立即断开 Socket，防御无限数据流撑爆用户磁盘（Endless-Data Attack）；
> - `sha256`（FIPS 180-4 哈希）与 `Ed25519 signature`（椭圆曲线非对称签名）构成密码学异构双保险，哪怕文件被翻转 1 个比特也会被双重拦截。

---

## 3. 六重防篡改安全检测流水线（Rust 原生层详细设计）

所有安全校验均在 `src-tauri/src/updater/` 中由 Rust 强类型代码执行，状态流转如下：

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Checking: "Auto (10s / 6h) or Manual Check"
  Checking --> UpToDate: "Manifest Verified & remote <= current"
  Checking --> Available: "Gate 1 + Gate 2 Passed (remote > current)"
  Checking --> Error: "Network Timeout (Silent on Auto)"
  Checking --> SecurityRejected: "Manifest Signature / Host / Downgrade Violation"
  Available --> Downloading: "Auto-Download or User Click"
  Downloading --> Verifying: "Stream Complete within Exact Byte Cap"
  Downloading --> SecurityRejected: "Redirect Host Violation or Size Overflow"
  Verifying --> ReadyToInstall: "Gate 3 (SHA-256 + Ed25519) + Gate 4 + Gate 5 Passed"
  Verifying --> SecurityRejected: "Hash / Signature / Traversal / codesign Mismatch"
  SecurityRejected --> Idle: "Purge Staging Dir Immediately"
  ReadyToInstall --> Installing: "User Confirms Restart & Active Runs Cleared"
  Installing --> [*]: "Gate 6: Stop Sidecar -> Atomic Swap -> app.restart()"
```

### 3.1 第一重门禁（Gate 1）：HTTPS 强制加密与严格重定向域名白名单

- 自定义 `reqwest::Client` 重定向策略（`reqwest::redirect::Policy::custom`）：
  1. 每一跳（初始请求及所有 `301` / `302` / `307` / `308` 重定向目标）必须为 `https` scheme，出现 `http` 立即返回 `SecurityViolation::InsecureScheme`。
  2. 每一跳的 `host` 必须精确命中编译期白名单常量 `ALLOWED_UPDATE_HOSTS`：
     - `github.com`（且初始路径前缀必须匹配 `/DavidKk/yggit/releases/`）
     - `objects.githubusercontent.com`
     - `release-assets.githubusercontent.com`
  3. 请求强制携带连接超时（`10s`）与读取超时，拒绝向任意本地回环地址、私有网段（RFC 1918）或未知外域发起请求。

### 3.2 第二重门禁（Gate 2）：清单数字签名验证与严格单调递增防降级

1. 并行拉取 `latest.json`（限制最大体积 `<= 256 KB`）与 `latest.json.sig`（限制 `<= 4 KB`）。
2. 在**解析 JSON 之前**，先用编译期内置公钥对 `latest.json` 的原始字节流校验 `latest.json.sig`（先验签、后解析，杜绝恶意构造畸形 JSON 触发解析器缺陷）。
3. 解析 `version` 与内置 `env!("CARGO_PKG_VERSION")` 按严格 SemVer 比较：
   - 若 `remote_version <= current_version`：当 `remote_version == current_version` 时正常返回 `UpToDate`；若清单声称更新或被诱导指向低于当前版本的历史包，记录安全审计日志并拒绝提供下载。
4. 校验当前操作系统与 CPU 架构（如 `darwin-aarch64`、`darwin-x86_64`、`windows-x86_64`）对应的 `PlatformAsset` 条目存在，`size` 在合理区间（`5 MB <= size <= 500 MB`），`sha256` 为合法 64 位十六进制，且 `url` 满足 Gate 1 白名单。

### 3.3 第三重门禁（Gate 3）：`0700` 私有隔离目录 + 流式限流哈希 + Ed25519 包验签

1. **私有隔离暂存区（防本机 TOCTOU 竞态调包）**：
   - 在 `<appDataDir>/updates-staging/` 下确保父目录 Unix 权限为 `0700`（仅当前登录用户可读写访问，绝不使用所有进程可读写的 `/tmp`）。
   - 每次下载生成带 CSPRNG 随机数的独立子目录 `run-<128bit-hex>/`，启动时自动清理任何历史遗留的残余 `run-*` 目录。
2. **单句柄流式校验**：
   - 以 `create_new(true)`（`O_CREAT | O_EXCL`）独占创建目标文件，防止符号链接预置攻击。
   - 流式接收 HTTP Chunk 时同步累加 `received_bytes` 并喂入 `sha2::Sha256` 哈希器：
     - 一旦 `received_bytes > expected_size`，立即终止下载并删除整个 `run-<nonce>` 目录；
     - 下载结束时必须满足 `received_bytes == expected_size`。
   - `file.sync_all()` 刷盘后，在同一打开的文件句柄上重新 `seek(SeekFrom::Start(0))` 读取完整字节流，使用编译期内置公钥执行 **Ed25519 / Minisign 数字签名验证**，并再次比对 `SHA-256` 与清单完全一致。
   - 任一步骤失败，立即 `fs::remove_dir_all(&staging_run_dir)` 并进入 `SecurityRejected` 状态。

### 3.4 第四重门禁（Gate 4）：归档解包路径穿越与软链接逃逸拦截

在 macOS 解包 `Yggit-<ver>-<arch>.app.tar.gz` 时，不使用外部不可控 shell `tar` 直接解压到生产目录，而是在私有 `staging_run_dir/extracted/` 内执行严格条目审计：

1. 拒绝任何包含 `Component::ParentDir`（`..`）、`Component::RootDir`（绝对路径 `/`）或空路径的条目。
2. 校验顶层目录必须唯一且为 `Yggit.app/`。
3. 若条目为软链接（macOS Framework / Bundle 标准相对软链接），解析其链接目标并校验**归一化后的路径仍严格落于 `extracted/Yggit.app/` 内部**，一旦指向包外路径立即判定为 `SecurityViolation::SymlinkEscape` 并销毁整个暂存目录。

### 3.5 第五重门禁（Gate 5）：操作系统级二进制完整性与签名预检

在将解包后的新版本覆盖正式安装目录**之前**，对暂存区内的构建产物执行 OS 级结构与签名体检：

- **macOS**：
  1. 校验关键可执行文件均存在且具备可执行权限：
     - `Yggit.app/Contents/MacOS/yggit-desktop`
     - `Yggit.app/Contents/Helpers/YggitRuntime.app/Contents/MacOS/yggit-node`
     - `Yggit.app/Contents/Resources/app/server.js`
  2. 调用系统 `/usr/bin/codesign --verify --deep --strict <staging>/Yggit.app` 与 `/usr/bin/codesign --verify --strict <staging>/Yggit.app/Contents/Helpers/YggitRuntime.app`，确保 Mach-O 二进制签名与 Bundle Resources Seal 未损坏。
  3. 若当前已安装的正式 `/Applications/Yggit.app` 未来升级为正式 Apple Developer ID 签名（非 Ad-hoc），额外比对新旧 Bundle 的 `TeamIdentifier` 一致性，防止签名主体被降级替换。
- **Windows**：
  1. 校验已验签的 `-setup.exe` 具有合法 PE (`MZ` / `PE\0\0`) 头结构，且文件句柄处于独占锁定保护态直至拉起安装。

### 3.6 第六重门禁（Gate 6）：Sidecar 优雅停机、带回滚备份的原子替换与重启

当且仅当前五重门禁全部通过、且用户确认「立即重启并更新」时，在 `src-tauri/src/updater/installer.rs` 中按严格顺序执行：

```mermaid
sequenceDiagram
  participant UI as "WebView Settings / Topbar"
  participant Rust as "Tauri Rust Host (updater.rs)"
  participant Sidecar as "yggit-node Sidecar"
  participant FS as "OS File System (/Applications or Win AppDir)"

  UI->>Rust: "invoke('yggit_update_install_and_restart')"
  Rust->>Rust: "Verify Trusted Origin & Confirm Ready Artifact Still Intact (Re-stat & Hash Check)"
  Rust->>Sidecar: "Close stdin Pipe & Terminate yggit-node"
  Sidecar-->>Rust: "Process Exited (Port & SQLite Locks Released)"
  alt macOS Bundle Atomic Swap
    Rust->>FS: " Check parent dir writable (Reject /Volumes read-only DMG)"
    Rust->>FS: "rename(Current Yggit.app -> Yggit.app.backup-<pid>)"
    Rust->>FS: "rename(Staging Yggit.app -> Current Yggit.app)"
    alt Swap Failed
      Rust->>FS: "rename(Yggit.app.backup-<pid> -> Current Yggit.app) (Instant Rollback)"
      Rust-->>UI: "Restore Sidecar & Report Error"
    else Swap Succeeded
      Rust->>FS: "remove_dir_all(Yggit.app.backup-<pid>) & remove_dir_all(staging_run_dir)"
      Rust->>Rust: "app.restart()"
    end
  else Windows NSIS Verified Installer
    Rust->>FS: "Spawn Verified Staging Installer (/S /D=<current_install_dir>) from Locked Path"
    Rust->>Rust: "app.exit(0)"
  end
```

- **macOS 回滚保障**：采用同卷 `rename`（若 `<appDataDir>` 与 `/Applications` 跨挂载点，则先拷贝至 `/Applications/.Yggit.app.new-<nonce>` 并再次校验关键摘要，随后通过两次同目录原子 `rename` 完成毫秒级切换：`Yggit.app -> .Yggit.app.bak`，`.Yggit.app.new -> Yggit.app`）。一旦第二步 `rename` 失败，立即将 `.Yggit.app.bak` 还原为 `Yggit.app`，保证原应用永不损坏。
- **隔离属性免除**：由于全流程由本机 Rust 进程通过 HTTPS 下载验证并写入，不经过 Safari/Chrome 浏览器下载器，新替换的 `Yggit.app` 不会被打上浏览器 `com.apple.quarantine` 属性，重启体验丝滑无弹窗。

---

## 4. 构建与 CI 发布流水线改造

### 4.1 后置组装与签名脚本（`scripts/dist.mjs` + `scripts/build/sign-update-artifacts.mjs`）

必须严格保证 **「先完成全部 Sidecar / Standalone 资源注入与 OS `codesign`，最后打包更新归档并生成 Ed25519 `.sig` 与 `SHA-256`」**：

1. **macOS (`scripts/dist.mjs`)**：
   - 步骤 1：`pnpm build:app` 生成裁剪后的 `.desktop-staging/app-root` 与官方 `yggit-node`；
   - 步骤 2：`tauri build --bundles app` 产出基础 `Yggit.app`；
   - 步骤 3：注入 `Contents/Resources/app`、迁移 `Contents/Helpers/YggitRuntime.app`（`LSBackgroundOnly = true`），并对 `YggitRuntime.app` 与外层 `Yggit.app` 完成最终 `codesign`；
   - 步骤 4：产出供首次下载用户使用的 `release/Yggit-<ver>-<arch>-mac.zip`；
   - 步骤 5（**新增自更新包构建**）：以最终签名完成的 `Yggit.app` 生成确定性归档 `release/Yggit-<ver>-<arch>.app.tar.gz`，当存在 `TAURI_SIGNING_PRIVATE_KEY` 时调用 `tauri signer sign` 生成 `.app.tar.gz.sig`，并输出单平台元数据文件 `release/update-meta-darwin-<arch>.json`（含 `size`、`sha256`、`signature`、`fileName`）。
2. **Windows (`scripts/dist.mjs`)**：
   - 构建完成后对 `release/Yggit_<ver>_x64-setup.exe` 计算 `size`、`sha256` 并使用 `TAURI_SIGNING_PRIVATE_KEY` 生成 `.exe.sig` 及 `release/update-meta-windows-x86_64.json`。

### 4.2 GitHub Actions 发布聚合（`.github/workflows/build-app.yml`）

在 `release` 任务中新增清单聚合与清单签名步骤：

1. 汇总三端上传的 `update-meta-*.json`，拼装完整 `latest.json`（注入 Git Tag 版本号、ISO 发布时间与 Release Notes）。
2. 使用同一 `TAURI_SIGNING_PRIVATE_KEY` 对 `latest.json` 签名生成 `latest.json.sig`。
3. **解决 `v0.x` 版本在 GitHub `/releases/latest/` 下的路由问题**：
   - GitHub 的 `/releases/latest/download/latest.json` 默认会跳过 `prerelease: true` 的 Release！
   - 因此在 [.github/workflows/build-app.yml](../../.github/workflows/build-app.yml) 中：只有带 `-alpha` / `-beta` / `-rc` 后缀的 Tag（`contains(github.ref_name, '-')`）才标记为 `prerelease: true`；正式 `v0.0.3`、`v0.1.0` 标记为 `prerelease: false`，确保固定更新端点 `https://github.com/DavidKk/yggit/releases/latest/download/latest.json` 与 `latest.json.sig` 始终稳定可达。

---

## 5. 零信任 IPC 契约与前端模块化设计

### 5.1 Tauri 原生命令接口（`window.yggitDesktop` 扩展）

所有命令均强制执行 `verify_trusted_sender(&webview, &state.active_root_origin)`，**不接受任何外部 URL 或密钥参数**：

| Tauri Command                      | 入参                   | 返回结构 / 说明                                                                                                                 |
| :--------------------------------- | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `yggit_update_get_state`           | 无                     | 返回当前更新状态机快照（`currentVersion`、`phase`、`availableVersion`、`notes`、`progress`、`sha256`、`writable`、`errorCode`） |
| `yggit_update_check`               | `{ silent?: boolean }` | 触发 Gate 1 + Gate 2 拉取并校验 `latest.json` + `latest.json.sig`，返回最新状态快照                                             |
| `yggit_update_download_and_verify` | 无                     | 对当前已通过 Gate 2 缓存的清单条目执行 Gate 3 + Gate 4 + Gate 5，通过事件/轮询同步下载进度与校验结果                            |
| `yggit_update_install_and_restart` | 无                     | 校验已处于 `ready` 态且暂存包未被改动后，执行 Gate 6（关停 `yggit-node` -> 原子替换 -> `app.restart()`）                        |

托盘菜单（[src-tauri/src/tray.rs](../../src-tauri/src/tray.rs)）同步新增 `check_update` 菜单项：点击后唤醒主窗口并通过窗口事件通知前端触发手动检查并展示状态。

### 5.2 前端文件拆分与代码行数治理（严格遵守 `<= 600–800` 行规范）

```text
src-tauri/src/
  ├── updater/
  │   ├── mod.rs                         # 状态机管理与 Tauri Commands (<= 280 LOC)
  │   ├── trust.rs                       # 编译期固化公钥、HTTPS 域名白名单、SemVer 防降级校验 (<= 180 LOC)
  │   ├── verify.rs                      # 流式限流下载、SHA-256、Ed25519 验签、tar 路径安全审计与 codesign 预检 (<= 360 LOC)
  │   └── installer.rs                   # Sidecar 停机协调、macOS 原子替换回滚、Windows 静默安装拉起 (<= 260 LOC)

lib/updates/
  └── desktop-updater.ts                 # 前端状态订阅、启动 10s / 6h 调度器、只读偏好存储与活跃 Agent 任务检查 (<= 240 LOC)

components/git/agent/settings/
  └── AppUpdateSettingsCard.tsx          # 设置 -> 通用页「版本与更新」卡片（进度条、SHA-256 指纹、安全校验徽标、更新日志）(<= 280 LOC)

components/layout/
  └── DesktopUpdateReadyBadge.tsx        # 顶栏轻量「更新已就绪」胶囊按钮与活跃任务二次确认弹窗 (<= 160 LOC)

scripts/build/
  └── sign-update-artifacts.mjs          # 后置归档打包、SHA-256 计算、调用 tauri signer 签名及生成 latest.json (<= 240 LOC)
```

---

## 6. 测试与安全攻防验证方案

### 6.1 Rust 原生安全攻防单元测试（`cargo test`）

在 `src-tauri/src/updater/` 内编写覆盖全部 6 道门禁的正反向单元测试：

1. **正常签名闭环测试**：使用测试 Ed25519 密钥对签发 `latest.json` (`0.0.2 -> 0.0.3`) 与 `.tar.gz` 包，验证 Gate 1~5 全部放行。
2. **单字节篡改拦截测试**：翻转下载包中任意 1 个比特（模拟传输篡改或植入后门），验证 SHA-256 与 Ed25519 双重报错且 `staging_run_dir` 被立即清空。
3. **伪造公钥/非官方私钥签名拦截测试**：使用攻击者自生成的另一套 Ed25519 私钥重新生成配套的 `sha256` 与 `.sig`，验证因不匹配内置公钥被 100% 拦截。
4. **清单篡改拦截测试**：修改 `latest.json` 中的 `url` 或 `sha256` 而不更新合法 `latest.json.sig`，验证在 JSON 解析前即被 Gate 2 拒绝。
5. **版本降级与平级重放拦截测试**：使用合法私钥签发 `0.0.1` 或 `0.0.2` 清单（当前版本 `0.0.2`），验证防降级校验拒绝升级。
6. **域名重定向与 HTTP 降级拦截测试**：模拟 `302` 跳转至 `https://evil.example.com/payload.tar.gz` 或 `http://github.com/...`，验证 Gate 1 立即阻断。
7. **超长响应流熔断测试**：清单声明 `size = 1024`，服务端返回 `2048` 字节流，验证读取到 `1025` 字节时立即熔断并清理文件。
8. **归档路径穿越与软链接逃逸拦截测试**：构造含 `../../evil` 或指向 `/etc/passwd` 软链接的恶意 `.tar.gz`，验证 Gate 4 直接拦截并销毁目录。

### 6.2 前端交互与守卫单元测试（Jest）

- `__tests__/components/git/app-update-settings.spec.tsx`：
  - 验证 Web / Edge 模式下不渲染桌面更新卡片、不发起后台轮询；
  - 验证桌面 App 模式下 `up_to_date`、`available`、`downloading`、`verifying`、`ready`（展示 SHA-256 指纹与官方签名已验证徽标）、`security_rejected`（红色安全拦截提示）各状态渲染及 `zh` / `cht` / `en` 多语言文案；
  - 验证当存在运行中 Agent 任务时，点击「立即重启并更新」会触发防中断二次确认守卫。

---

## 7. 开源免费验签矩阵（Linux / Windows）与 GitHub Actions 配置

在暂不接入付费 Apple Developer ID（macOS Gatekeeper 暂保持 ad-hoc）的前提下，发布流水线 [build-app.yml](../../.github/workflows/build-app.yml) 已接入四层免费验签与构建溯源机制：

| 平台           | 验签机制                                                                   | 适用场景                           | 所需 GitHub Secrets / Variables                                                                            |
| :------------- | :------------------------------------------------------------------------- | :--------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| 全平台（公开） | **GitHub Artifact Attestations**（`actions/attest-build-provenance@v2`）   | CLI / Agent 安装前防篡改与源码溯源 | 无需任何 Secret（公开仓库免费，通过 `gh attestation verify` 验证）                                         |
| 全平台         | **`SHA256SUMS`** + **Tauri Ed25519 `.sig`**                                | 下载完整性校验 + 应用内安全自更新  | `TAURI_SIGNING_PRIVATE_KEY`（+ 可选 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）                                 |
| Linux          | **GPG 分离签名 (`*.asc` / `SHA256SUMS.asc` / `KEYS.asc`)** + AppImage 内嵌 | `.deb` / `.rpm` / `.AppImage` 验签 | 可选 Secret：`GPG_PRIVATE_KEY`、`GPG_PASSPHRASE`（未配置时自动跳过不报错）                                 |
| Windows        | **SignPath Foundation（OSS 免费 Authenticode）**                           | 解决手动双击 SmartScreen 警告      | 审批通过后配置 Variable `SIGNPATH_ORGANIZATION_ID`、`SIGNPATH_PROJECT_SLUG` 与 Secret `SIGNPATH_API_TOKEN` |

> **关键顺序约束**：Windows 构建采用 `--skip-update-sign` 先产出未签名 `.exe` -> SignPath 完成 Authenticode 签名并覆盖 `.exe` -> 再执行 `sign-update-artifacts.mjs` 生成 `.exe.sig` 与 `sha256`，确保 Tauri 自动更新器校验不会因 Authenticode 修改 PE 头部而报签名不匹配。
