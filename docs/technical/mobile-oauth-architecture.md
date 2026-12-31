# Yggit 移动端独立包边界 (`mobile-app/*`) 与态势/风险核验技术架构

> 版本：V2.1（Calm Ops 视觉 + Yggi 小药丸/右侧栏双通道复用版）  
> 类型：技术架构与隔离契约  
> 状态：已落地实施  
> 关联文档：[移动端 PRD V2.1](../prd/mobile-oauth-code-review.md) · [移动端 UX 规范 V2.1](../ux/mobile-oauth-layout-spec.md)

---

## 1. 面向未来独立打包 App 的四大隔离红线

为确保移动端后续可直接通过 **Tauri v2 Mobile (iOS / Android)** 或 **Capacitor 静态资源包** 独立打包发布为原生 App，代码层执行严格的模块边界隔离：

1. **物理目录隔离（`components/mobile-app/*` + `lib/mobile-app/*`）与统一 Yggi Agent 复用**：
   - 移动端态势视图拥有独立顶层目录，**严禁反向耦合桌面端三栏 Git 工作台 UI 组件**（`GitLogPage`、`GitSidebar`、`GitCommitPanel`、`GitFileDiffHeader`、`GitToolbar`、`EdgeHandleReauthModal` 等），但 **100% 统一复用 Yggi Agent 核心双通道**（底部悬浮小药丸 `<GitAgentBar />` + 右侧滑出工作区 `<AgentWorkspace />` + `quoteToAgent` + `publishAgentProject` 只读 WebMCP 仓库工具）。
   - 桌面端三栏工作台组件 **0 行移动端分支侵入、0 字节移动端态势包体积注入**（通过 `GitShellBoundary` + `next/dynamic` 按需隔离挂载）。
2. **零 Node / SSR 强耦合（100% 纯 Client 状态机）**：
   - `mobile-app/*` 内绝不引用 `next/headers`、`fs`、`child_process` 或任何服务端专属模块，保证可直接编译为纯静态 SPA 资源包嵌入移动端 WebView 容器。
3. **可配置远端 API 基座 (`lib/mobile-app/runtime-config.ts`)**：
   - Web 浏览器访问时默认使用相对同源路径（`""` -> `/api/...`）；
   - 未来打包为独立 App（运行于 `tauri://localhost` 或 `capacitor://localhost`）时，仅需注入 `NEXT_PUBLIC_YGGIT_API_ORIGIN`（或用户在 App 启动页填入自托管 Web/Team 地址），`resolveMobileApiUrl('/api/...')` 自动拼接完整 HTTPS 域名，业务代码零改造。
4. **单文件行数严控 `<= 400–600` 行**：
   - 每个视图、抽屉、分析器职责单一，所有图标使用 `react-icons/lu`，所有用户可见文案与 Toast 完整接入 `lib/i18n/`。

---

## 2. 目录结构与模块边界

```text
lib/mobile-app/
├── runtime-config.ts             # App/Web 运行态判定、API Base Origin 解析、默认 Team Server 发现、最近访问仓库与已核实告警持久化
├── remote-client.ts              # 纯 OAuth 远端只读客户端（拉取有权限的远端仓库列表、分支/提交拓扑、单次提交 Diff 与 MR 摘要）
└── pulse-analyzer.ts             # 纯 TypeScript 零依赖分析引擎：
                                  #   1) 6 类程序风险信号检测 (环境分支污染/双侧共改/回滚重合/分支严重落后/CI门禁/巡检告警)
                                  #   2) 活跃分支流向与合理性评估 (base -> branch -> target, ahead/behind, 洁净度)
                                  #   3) 整体方向演进简报与模块热度统计 (Macro Pulse & Module Heatmap)
                                  #   4) 聚焦代码证据切片提取 (围绕风险锚点或 ?lines= 提取 ±10 行上下文代码块)

components/mobile-app/
├── MobileGitApp.tsx              # 移动端独立根容器（World-Tree Calm Ops 背景、100dvh 安全区、publishAgentProject 只读 WebMCP 工具绑定）
├── GitShellBoundary.tsx          # Web 端按需分流壳（Desktop 渲染原 GitLogPage；Mobile 动态加载 MobileGitApp 并保留底部小药丸 + 右侧栏）
├── chrome/
│   ├── MobileTopBar.tsx          # 44px + safe-area-top Calm Ops 导航顶栏（内置右上角 Yggi Agent 侧栏开关与运行徽标）
│   ├── MobileDecisionBar.tsx     # 证据核验页吸顶决策栏（转发告警 / MR 留言 / 标记已核实 / 引用代码切片至 Yggi，底部净空让位小药丸）
│   └── MobileBottomSheet.tsx     # 通用移动端半屏上滑抽屉容器（分支详情 / 涉事文件切换 / MR 留言）
├── auth/
│   └── MobileOAuthGate.tsx       # 单按钮同窗 OAuth 门禁卡（支持默认 Team 登录衔接 + 待核验风险/标记行预览）
├── home/
│   ├── MobilePulseHome.tsx       # Screen 1：多仓健康与态势首页（无顶部卡片、无内联搜索框，聚焦概览条/最近巡检/活跃仓库）
│   └── MobileProjectSwitcherSheet.tsx # 左侧滑入全屏项目切换抽屉（Portal 至 body + 独立搜索框 + 右侧拖拽横杠左滑收起）
├── pulse/
│   ├── MobileRepoPulseView.tsx   # Screen 2 & 3：单仓主视图（[风险与分支 | 整体方向 | 提交脉络] 三段切换）
│   ├── MobileRiskSignalCard.tsx  # 程序标记的问题点卡片（左侧 3px 严重度色条 + 一键引用至 Yggi + 一键进入证据核验）
│   ├── MobileBranchFlowList.tsx  # 活跃分支合理性流向列表 + 一键引用分支至 Yggi + 分支流向详情抽屉
│   └── MobileMacroDirection.tsx  # 整体演进简报卡 + 业务模块改动热度条 + 特性合入批次列表（支持一键引用批次至 Yggi）
├── verifier/
│   └── MobileEvidenceVerifier.tsx# Screen 4：聚焦证据核验页（诊断背景头 + 吸顶决策条 + 涉事文件胶囊 + ±10 行聚焦代码切片）
└── agent/
    └── MobileAgentSidebarOverlay.tsx # 全屏 `<AgentWorkspace />` 抽屉（100vw × 100dvh, z-50 + 左侧拖拽横杠右滑收起，桌面 AgentWorkspace.tsx 零侵入）
```

---

## 3. 风险雷达与分支合理性计算引擎 (`lib/mobile-app/pulse-analyzer.ts`)

为了在纯 OAuth、零本地 Clone 条件下秒级给出**「程序标记的问题点」**与**「分支是否合理」**，采用 **确定性拓扑规则 + Team 协同信号融合** 双引擎：

| 信号类别 (`kind`)                             | 检测逻辑（纯内存确定性计算 + Team API 融合）                                                                                                                                        | 严重级           |
| :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------- |
| **1. 环境分支污染 (`env_pollution`)**         | 扫描活跃功能分支/近期 Merge 提交链的引用与合并标题（如 `Merge branch 'stg' / 'test' / 'qa' / 'sandbox'` 进入 `feature/*` 或 `master/main`），定位具体混入节点与提交人。             | `error` (阻断红) |
| **2. 双侧同改与合并碰撞 (`merge_collision`)** | 融合 Team Server `/api/team/branch-activity` 并行分支重叠文件预警，以及近期主干合入批次与待审分支在相同核心路径上的交叉修改（精确提取重叠文件路径与变更 Hunk 行区间作为核验锚点）。 | `error` / `warn` |
| **3. 回滚后二次合入风险 (`remerge_loss`)**    | 识别近期历史中存在 `Revert "..."` 节点且原特性分支或同源提交仍在活跃推进的场景，提示直接二次合并会导致代码被 Git 静默丢弃。                                                         | `warn` (警示橙)  |
| **4. 分支合理性与严重偏离 (`branch_sanity`)** | 对比各活跃分支与主干（`main/master`）拓扑关系：标记长期未同步主干、切出基线异常或落后过多仍在继续堆叠提交的高风险分支。                                                             | `warn`           |
| **5. 流水线 / MR 冲突状态 (`ci_gate_fail`)**  | 聚合关联 Open MR 的平台 `hasConflicts` 状态与 CI Pipeline 失败信号，直指冲突或破损提交。                                                                                            | `error`          |

---

## 4. 远端 OAuth 仓库发现接口 (`POST /api/git/remote-projects`)

复用 `lib/git/cors-proxy.ts` 的 `assertSameOriginProxyRequest` + `assertRemoteApiHostAllowed` + `assertSafeOutboundUrl` 安全门禁：

- **入参**：`{ origin: string, search?: string, perPage?: number, authType?: 'oauth' | 'pat' }`，请求头携带当前用户自身的 `X-Yggit-Platform-Token`（或回退当前登录 Team 用户的密封漫游凭证）。
- **上游调用**：
  - GitLab：`GET {origin}/api/v4/projects?membership=true&simple=true&order_by=last_activity_at&per_page=25&search=...`
  - GitHub：`GET https://api.github.com/user/repos?sort=pushed&per_page=25`（带关键词时按名称/路径过滤或检索）
- **安全保证**：不落盘、不跨用户共享缓存、非白名单域名直接返回 `403`。
