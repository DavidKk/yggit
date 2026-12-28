# 桌面端应用商店上架需求与合规差距清单（macOS / Windows / Linux）

> 状态：Draft（调研与差距盘点阶段）
> 关联文档：[Tauri v2 桌面壳 PRD](tauri-desktop-shell-migration.md) · [桌面端安全自动更新 PRD](desktop-secure-auto-update.md) · [跨平台系统通知与托盘 PRD](cross-platform-notifications-and-tray.md)

## 1. 背景与目标

Yggit 当前已具备 Tauri v2 + `yggit-node` Sidecar 的跨平台直发安装包构建能力（macOS `.app`/`.zip`、Windows NSIS `.exe`、Linux `.deb`/`.rpm`/`.AppImage`），并内置了 6 重 Ed25519 校验的自更新系统。

为后续上架各平台官方应用商店（**Mac App Store**、**Microsoft Store**、**Flathub / Snap Store**），本文基于仓库当前真实代码与打包配置，逐项盘点**不符合商店审核或沙盒要求的差距**，并定义**「官网直发（direct）」与「商店分发（store）」双轨隔离方案**。

---

## 2. 分发渠道总览与更新策略矩阵

| 渠道                             | 平台    | 推荐包格式                      | 自更新（`src-tauri/src/updater`） | 签名要求                                       | 沙盒约束                            |
| -------------------------------- | ------- | ------------------------------- | --------------------------------- | ---------------------------------------------- | ----------------------------------- |
| 官网 / GitHub Release / Homebrew | macOS   | DMG / `.app.tar.gz`             | **保留**（Ed25519 六重校验）      | Developer ID + Hardened Runtime + Notarization | 无强制 MAS 沙盒                     |
| **Mac App Store (MAS)**          | macOS   | `.pkg`（signed）                | **必须禁用/裁剪**                 | Mac App Distribution + Provisioning Profile    | **强制 App Sandbox**（最高难度）    |
| 官网 / GitHub Release / WinGet   | Windows | NSIS `.exe`                     | **保留**（签名校验后拉起）        | EV / Azure Trusted Signing / SignPath          | 无沙盒                              |
| **Microsoft Store**              | Windows | **MSIX**（首选） / Win32 `.exe` | **MSIX 必须禁用/裁剪**            | MSIX 由商店自动重签；`.exe` 需可信代码签名     | `runFullTrust` 可兼容本地回环与 Git |
| 官网 / GitHub Release            | Linux   | `.AppImage` / `.deb` / `.rpm`   | 建议提示跳转/包管理器更新         | AppImage GPG（已可选接入）                     | 无沙盒                              |
| **Flathub (Flatpak)**            | Linux   | Flatpak                         | **必须禁用/裁剪**                 | Flathub 仓库统一签名                           | Flatpak 沙盒 / Portals              |
| **Snap Store**                   | Linux   | Snap                            | **必须禁用/裁剪**                 | Snap Store 统一签名                            | Strict 或 Classic（需人工审批）     |

> 核心原则：**新增编译期渠道开关**（如 Cargo `feature = "store"` / 环境变量 `YGGIT_DIST_CHANNEL=direct|mas|msix|flatpak|snap`），在商店包中**彻底禁用自更新逻辑**，避免删掉直发版已有能力。

---

## 3. macOS（Mac App Store / MAS）不符合项清单

基于当前 `src-tauri/tauri.conf.json`、`src-tauri/Info.plist`、`src-tauri/src/sidecar.rs`、`src-tauri/src/runtime_env.rs`、`src-tauri/src/updater/`、`scripts/dist.mjs` 盘点：

### P0 必改阻塞项

1. **应用内自更新违反审核红线（Guidelines 2.4.5(viii) / 2.5.2）**
   - 现状：`src-tauri/src/updater/installer.rs` 通过下载归档并执行 `/usr/bin/ditto` 原地替换 `.app` 包重启；`lib/updates/desktop-updater.ts` 默认开启 `autoCheck` 与 `autoDownload`。
   - 问题：MAS 禁止应用自行下载/替换可执行包，且沙盒下应用无权限覆盖 `/Applications/Yggit.app`。
   - 改造：MAS 构建时禁用 Rust updater 命令与后台检测，并在 `AppUpdateSettingsCard.tsx` 隐藏自动下载/安装开关，改为仅展示版本号与「前往 App Store 检查更新」外链（同时可检测 `Contents/_MASReceipt/receipt` 做运行时兜底）。

2. **签名与公证缺失（当前仅 ad-hoc 签名）**
   - 现状：`src-tauri/tauri.conf.json:26` 为 `"signingIdentity": "-"`；`scripts/dist.mjs:127-132` 使用 `--sign - --timestamp=none`。
   - 问题：既无法通过 macOS Gatekeeper（直发 DMG 也会被拦截），也完全无法上传 App Store Connect。
   - 改造：
     - 直发版接入 **Developer ID Application** 证书 + Hardened Runtime + `notarytool` 公证 + `stapler` 装订。
     - MAS 版接入 **Mac App Distribution** 证书 + **Mac Installer Distribution** 证书 + **Provisioning Profile**，并产签 `.pkg`。

3. **App Sandbox 与嵌套 Sidecar（`YggitRuntime.app`）权限缺失**
   - 现状：仓库中尚无 `entitlements.plist` 与 `entitlements.helper.plist`。
   - 问题：MAS 强制开启 `com.apple.security.app-sandbox = true`，且所有嵌套可执行体（含 `Contents/Helpers/YggitRuntime.app/Contents/MacOS/yggit-node`）必须声明沙盒继承（`com.apple.security.inherit`）并单独签名。
   - 所需 Entitlements 预估：
     - `com.apple.security.app-sandbox`
     - `com.apple.security.network.client`（访问 Git 远端、AI API、Team Server）
     - `com.apple.security.network.server`（本地 `127.0.0.1:<port>` Next.js Sidecar 回环服务）
     - `com.apple.security.files.user-selected.read-write`（目录选择器授权）
     - **Security-Scoped Bookmarks**：持久化用户选择的 Git 仓库目录授权（重启后不丢失访问权限）。

4. **沙盒下无法直接执行宿主 Login Shell 与任意外部 CLI**
   - 现状：`src-tauri/src/runtime_env.rs:78-86` 会拉起 `/bin/zsh -l` 读取用户 `PATH`；Local 模式依赖宿主机 `git`、`~/.gitconfig`、`~/.ssh` 与外部 AI CLI（如 `claude`/`codex` 等）。
   - 问题：MAS 严格沙盒会拦截访问未授权的 `~/.ssh`、`~/.gitconfig` 及部分外部二进制，且动态探测/执行用户任意命令可能触发审核拒绝（Guideline 2.5.2）。
   - 改造方向（需产品取舍）：
     - MAS 版优先走 **Edge/沙盒安全 Git（内置 `git` 或 `isomorphic-git`）+ Keychain 凭证管理**，对需要宿主 SSH/CLI 能力的场景给出明确提示或引导至官网直发版。
     - 避免在 MAS 版静默调用 `/bin/zsh -l` 探测全局环境变量。

5. **`Info.plist` 与 App Store Connect 元数据缺失**
   - 现状：`src-tauri/Info.plist` 仅配置了 `CFBundleURLTypes`（`yggit://`）。
   - 缺失项：
     - `ITSAppUsesNonExemptEncryption`（导出合规声明，否则每次提审需手动确认）
     - `LSApplicationCategoryType`（`public.app-category.developer-tools`）
     - 如涉及系统隐私权限（文件夹、自动化、通知），需补齐对应 Usage Description。
     - 商店物料：隐私政策 URL、技术支持 URL、Privacy Nutrition Labels（明确说明 AI API 与遥测数据流向）。

6. **CSP 未配置**
   - 现状：`src-tauri/tauri.conf.json:13` 为 `"csp": null`。
   - 改造：收紧为明确白名单的 CSP（允许 `127.0.0.1`/`localhost` 回环及必要字体/媒体资源）。

---

## 4. Windows（Microsoft Store）不符合项清单

基于当前 `src-tauri/tauri.conf.json`、`scripts/dist.mjs`、`.github/workflows/build-app.yml`、`src-tauri/src/updater/installer.rs` 盘点：

### P0 必改项

1. **包格式与 WebView2 安装器策略**
   - 现状：`src-tauri/tauri.conf.json:19,32` 仅打包 **NSIS `.exe`**（`installMode: "currentUser"`），且 `webviewInstallMode.type` 为 `"downloadBootstrapper"`。
   - 问题：
     - Microsoft Store 推荐 **MSIX** 包格式（支持商店增量更新、干净卸载、免 SmartScreen 警告）。
     - 若以传统 Win32 `.exe` 上架，联网引导下载器（`downloadBootstrapper`）容易在静默安装与离线审核环节受阻；MSIX 可依赖系统 WebView2 或声明离线依赖。
   - 改造：新增 MSIX 打包链路与 `AppxManifest.xml`（使用 Partner Center 分配的 Identity/Publisher）。

2. **商店包禁用自更新拉起 `.exe` 安装器**
   - 现状：`src-tauri/src/updater/installer.rs:224` 在 Windows 上直接启动下载的 NSIS `.exe` 执行覆盖安装。
   - 问题：MSIX 商店包违反 Microsoft Store 政策（**10.2.2 / 10.5**），且安装目录为只读 `WindowsApps`。
   - 改造：在 `msix` 渠道禁用自更新检查、下载与安装入口，统一交由 Microsoft Store 更新。

3. **代码签名尚未强制落地**
   - 现状：`.github/workflows/build-app.yml:116-140` 已预留 SignPath Foundation OSS 签名步骤，但依赖 `SIGNPATH_*` 环境变量配置，未配置时产出的 `.exe` 为未签名状态。
   - 改造：MSIX 上架由 Microsoft Store 自动重签；官网直发版补齐 SignPath / Azure Trusted Signing 以消除 SmartScreen 拦截。

### P1 核查项

4. **Manifest 声明与图标**
   - 已有基础：`src-tauri/icons/` 已备齐 `StoreLogo.png`、`Square44x44Logo.png`、`Square150x150Logo.png`、`Square310x310Logo.png` 等商店规格图标。
   - 待补：`AppxManifest.xml` 中需正确声明：
     - `rescap:runFullTrust`（用于拉起 `yggit-node.exe` Sidecar 与调用系统 `git`）
     - `windows.protocol`（`yggit://` 深链注册）
     - 隐私政策 URL、年龄分级与商店功能说明（说明调用本地 Git 与用户自选 AI 模型 API）。

5. **回环网络与防火墙**
   - 现状：`src-tauri/src/lib.rs:633` 仅绑定 `127.0.0.1`。
   - 需验证：在 `runFullTrust` MSIX 下确认 `127.0.0.1` 通信正常，且首次启动不触发 Windows Defender 防火墙弹窗。

---

## 5. Linux（Flathub / Snap Store / 发行版包）不符合项清单

基于当前 `scripts/dist.mjs`、`.github/workflows/build-app.yml`、`src-tauri/src/updater/` 盘点：

### P0 必改项

1. **缺少 Flathub / Snapcraft 商店打包清单**
   - 现状：仅输出 `.deb`、`.rpm`、`.AppImage`（`scripts/dist.mjs:165`），仓库中无 Flatpak manifest 或 `snapcraft.yaml`。
   - 待补：
     - **Flathub（首选 Linux 商店）**：
       - `app.yggit.workbench.yml` Flatpak Manifest（基于 `org.gnome.Platform` + `webkit2gtk-4.1`）
       - AppStream MetaInfo：`app.yggit.workbench.metainfo.xml`（含摘要、详细介绍、截图、Release 日志、OARS 内容分级、License、Homepage/Bugtracker）
       - 校验通过 `flatpak-builder` 与 `appstreamcli validate`。
     - **Snap Store（可选）**：
       - `snap/snapcraft.yaml` 及插件/权限声明。

2. **商店包禁用自更新 UI**
   - 现状：`src-tauri/src/updater/installer.rs` 在 Linux 上已返回不可原地替换，但 UI 仍可能显示检查/更新提示。
   - 改造：在 `flatpak`、`snap`、`.deb`、`.rpm` 分发渠道隐藏自更新下载/安装按钮，提示由对应软件商店或包管理器更新。

3. **沙盒下对 Git 仓库、SSH 凭证与 `.gitconfig` 的访问**
   - **Flatpak**：默认隔离 `$HOME`；作为 Git 工作台，需在提审时说明所需权限（如 `xdg-documents`/用户目录或通过 `rfd` 走 XDG Desktop Portal），并明确是否内置 `git` 或使用 `flatpak-spawn --host`。
   - **Snap**：Strict 模式下默认拦截 `$HOME` 下的隐藏点文件（`~/.gitconfig`、`~/.ssh`、`~/.config`）；如需无缝操作本地 Git 与 SSH，通常需申请 **Classic confinement**（需人工审核理由）或提供明确替代路径。

### P1 优化与合规项

4. **`.deb` / `.rpm` / `.AppImage` 规范与签名**
   - 现状：`.github/workflows/build-app.yml` 已支持可选 `GPG_PRIVATE_KEY` 为 AppImage 签名，但尚未发布签名 APT/RPM 仓库索引。
   - 需核查：
     - `.desktop` 文件 `Categories` 使用标准值（如 `Development;RevisionControl;`）
     - `StartupWMClass` 与图标路径在 GNOME / KDE 托盘（`libappindicator3`）与 Wayland 下正常显示
     - `NO_STRIP=true`（`.github/workflows/build-app.yml:108`）仅针对 AppImage 打包需要，Flatpak/Snap 构建需独立验证体积与可复现性。

---

## 6. 跨平台通用合规要求

- **分发渠道统一标识**：Rust 端（编译期 feature 或运行时 receipt 检测）与前端（`lib/updates/desktop-updater.ts`）共享同一份渠道信息（`direct` / `mas` / `msix` / `flatpak` / `snap`）。
- **隐私政策与数据流披露**：明确说明：
  - 代码与 Git 数据默认仅在本地读取处理；
  - 仅在用户主动启用 AI / Team Server 功能并配置模型或服务器时才会发送脱敏后的上下文；
  - 提供独立公开的隐私政策与支持页面 URL。
- **CSP 安全策略**：替换 `src-tauri/tauri.conf.json` 中的 `"csp": null`。
- **本地化商店元数据**：至少覆盖中文（简体）与英文的应用描述、更新日志、截图与隐私说明。
- **应用内更新设置页适配**：`AppUpdateSettingsCard.tsx` 根据渠道动态展示：
  - `direct`：现有 6 重校验自动更新 UI
  - `mas` / `msix` / `flatpak` / `snap`：仅显示版本号与对应商店更新说明/跳转入口。

---

## 7. 推荐分阶段落地路线

1. **阶段 1（渠道开关 + 基础安全与直发合规）**
   - 落地 `direct` vs `store` 编译/运行时渠道隔离（商店包彻底禁用自更新）
   - 收紧 `tauri.conf.json` CSP
   - macOS 直发补齐 Developer ID 签名与公证；Windows 直发接通 SignPath / Trusted Signing
2. **阶段 2（Linux Flathub + Windows MSIX）**
   - 补齐 `app.yggit.workbench.metainfo.xml` 与 Flatpak Manifest，提交 Flathub
   - 接入 MSIX 打包与 `AppxManifest.xml`，提交 Microsoft Store（`runFullTrust` 对现有 Node Sidecar 与 Git 改造成本最低）
3. **阶段 3（Mac App Store 沙盒专项）**
   - 完成 `entitlements.plist`、Helper 沙盒继承签名、Security-Scoped Bookmarks 持久化授权
   - 明确 MAS 版边界（如内置 Git / 禁用 `/bin/zsh -l` 与无授权宿主 CLI 探测），补齐 `Info.plist` 与商店隐私标签后提交 App Store Connect。

---

## 8. 验收标准（DoD）

- [ ] `direct` 构建保持现有 Ed25519 六重校验自更新能力完整可用。
- [ ] `store`（`mas` / `msix` / `flatpak` / `snap`）构建中无自下载、无覆盖安装可执行文件的代码路径，设置页仅展示商店托管提示。
- [ ] `src-tauri/tauri.conf.json` 不再为 `"csp": null`。
- [ ] macOS 直发包通过 `spctl --assess` 公证检查；MAS 包通过 App Store Connect 预检（Validate App）。
- [ ] Windows MSIX 包通过 Windows App Cert Kit（WACK）基础校验。
- [ ] Linux Flatpak 包通过 `appstreamcli validate` 与 `flatpak-builder` 校验。
