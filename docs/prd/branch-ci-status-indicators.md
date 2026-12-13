# PRD: 分支 GitHub Actions / GitLab CI/CD 轻量异常状态提示与直达跳转

> 版本：V1.0  
> 日期：2026-12-12  
> 状态：需求与方案定稿（待实施）  
> 关联文档：[技术架构设计](../technical/branch-ci-status-indicators.md) · [GitHub / GitLab OpenAPI 协作 PRD](edge-github-gitlab-openapi-collaboration.md) · [Workbench UI 布局与交互规范](../ux/git-workbench-layout-spec.md) · [docs/README.md](../README.md)

---

## 1. 背景与核心诉求

开发者在 Yggit 内同时查看多个本地分支、远端分支与活跃 MR/PR 时，常常发生推送（push）后触发了 GitLab CI/CD 或 GitHub Actions 构建，但直到很久之后才发现某条分支的流水线早已失败。

本次能力的目标非常聚焦，**不做重型构建平台复刻**：

1. **核心目标（快速感知异常）**：不用频繁切去浏览器轮询多个标签页，在 Yggit 左侧栏和 MR 顶部就能一眼发现**“哪条分支最近的构建触发有问题（失败 / 运行中）”**。
2. **明确边界（日志与操作回归原平台）**：流水线日志明细、Step Trace、失败重跑（Retry）、手动触发等动作**全部直接回归 GitLab CI/CD 或 GitHub Actions 网页完成**——在 Yggit 中点击状态标记即可直接新开标签页跳转对应构建页面。

---

## 2. 产品原则与非目标（Non-Goals）

### 2.1 产品原则

1. **不新增侧边栏大分组**：完全复用现有左侧边栏「本地分支 / 远端分支」「合并请求（MR/PR）」及 MR 详情头部 Badge 的已有槽位，不额外占用垂直空间。
2. **只高亮“有问题”与“运行中”，避免绿标噪音**：
   - 分支树内默认仅常亮显示 **失败（`failed`）** 与 **进行中（`running` / `pending`）** 状态；构建通过（`success`）的分支默认不额外占据醒目图标（保持界面整洁，让红色告警一眼跳出）。
   - MR 列表左侧圆点沿用现有绿/黄/红三色机制，并支持 GitHub PR 补齐状态与点击直达。
3. **只读鉴权零升级打扰**：
   - GitLab 复用现有 `read_api` 权限、GitHub 复用现有 `repo` / 只读 PAT 即可拉取仓库最近流水线与 Actions Run 状态，无需额外 write scope。
4. **单次仓库级拉取（Anti-Ban 防限流）**：
   - 严禁对侧边栏每条分支单独发 HTTP 请求；通过单次仓库级 recent pipelines / workflow runs 接口完成全部分支匹配，并沿用 ETag 与内存 TTL 缓存。
5. **交互秩序合规**：
   - 所有状态图标均使用 `react-icons`（如 `LuCircleAlert` / `LuCircleX` / `LuLoaderCircle`），禁止原生 Emoji；所有提示文案经 `lib/i18n/` 提供多语言支持。

### 2.2 Explicit Non-Goals（明确不做清单）

1. **不做内置 CI 日志阅读器**：不在 Yggit 内拉取与渲染 `/jobs/:id/trace` 或 Actions job logs。
2. **不做构建 Stage/Job 大表格面板**：不在 MR 详情正文或侧边栏展开多列 Stage / Step 明细卡片。
3. **不从 Yggit 触发 Retry / Cancel / Trigger 构建**：重跑与取消均跳转原平台操作。
4. **不做无节制后台定时轮询**：不启用毫秒级/高频自动后台刷库，仅随仓库加载、人工点击刷新或按需低频缓存刷新获取。

---

## 3. UI 展示位置与交互设计

### 3.1 左侧栏「远端分支 / 本地分支」行（[SidebarRow.tsx](../../components/git/sidebar/SidebarRow.tsx)）

在分支行右侧状态区最前端（紧邻本地提交 `ahead↑ / behind↓`、Solo 徽标与远端更新圆点左侧）展示构建状态标记：

```text
[分支图标  feat/xxx]                 [CI 状态图标]  2↑  1↓  [Solo]  •
 └────────── 左侧名称区 ──────────┘  └─────── 右侧紧凑状态区 ───────┘
```

- **展示规则**：
  - `failed`：常亮红色状态图标（`text-fail`，`cursor-pointer`）；
  - `running` / `pending`：常亮琥珀/强调色小型加载图标（`animate-spin`，`cursor-pointer`）；
  - `success` / `canceled` / 无构建：分支行默认不额外渲染图标，保持零噪音（也可仅在 MR 圆点与 MR 详情 Badge 保留绿色通过态）。
- **分支覆盖逻辑**：
  - **远端分支（Remote）**：直接按仓库级最新构建的分支名（`ref` / `head_branch`）匹配；
  - **本地分支（Local）**：当本地分支绑定了 `upstream`（如 `origin/feat/xxx`）时，复用其跟踪远端分支的构建状态。若本地分支存在尚未推送的提交（`ahead > 0`），Tooltip 显式标注“基于远端提交的状态（本地有未推送提交）”，防止误判。
- **文件夹折叠聚合提醒**：
  - 当按前缀折叠分支文件夹（如 `feat/`、`fix/` 已收起）且目录下至少包含一条 `failed` 或 `running` 子分支时，折叠目录行右侧显示一个小圆点（红色优先于运行中态），Tooltip 提示异常分支数量；展开目录后即可直达具体异常分支。
- **点击行为**：
  - 点击状态图标时调用 `e.stopPropagation()`，不切换/选中该分支，直接在新标签页打开该分支最新一次失败/运行中的 GitLab Pipeline 或 GitHub Actions Run 页面。

### 3.2 左侧栏「合并请求（MR/PR）」列表行（[MrSidebarSection.tsx](../../components/git/mr/MrSidebarSection.tsx)）

- 沿用每条 MR/PR 左侧既有的 6px 状态圆点，不改版面占位：
  - **补齐 GitHub PR 状态**：通过与仓库 Actions runs 的 `head_branch` / `head_sha` 对齐，让 GitHub PR 列表行无需 N+1 请求也能同步显现红/黄/绿圆点；
  - **增强圆点交互**：Tooltip 展示简要构建结论（如 `CI 失败 · 点击前往 GitLab/GitHub 查看`），若存在 `pipelineWebUrl` 则支持点击圆点直接新开浏览器页面查看日志。

### 3.3 中央 MR 详情顶部 Badge（[MrDetailView.tsx](../../components/git/mr/MrDetailView.tsx)）

- 保持现有摘要头部的 `CI 已通过 / CI 失败 / 运行中` Badge 位置与大小不变，详情正文**不增加新区块**；
- 补充 `pipelineStatus === 'pending' | 'canceled'` 文案语义；当存在 `pipelineWebUrl` 时为 Badge 挂载 `cursor-pointer` 与 Tooltip，点击即刻跳回原平台对应流水线页面。

### 3.4 普通提交（Commit Graph 行 & 右侧 Commit 详情头部）

- **按 SHA 零额外请求挂载（能取就取、不硬请求）**：直接复用仓库级最近 50 条流水线数据自带的 `sha` 字段建立内存 `ciBySha` 索引；未命中缓存的旧历史提交**不额外补发逐条请求**。
- **异步非阻塞加载**：`useBranchCiStatuses` 延迟至主Commit图与面板首帧渲染完成后再异步请求，不阻塞界面主流程，未授权或无网络静默跳过。
- **展示位置**：
  - **Commit Graph 提交行（[GraphCommitRow.tsx](../../components/git/graph/GraphCommitRow.tsx)）**：提交标题左侧展示紧凑状态图标（失败红叉 / 运行中转圈 / 通过绿勾）；
  - **Commit 底部状态栏（[GitMergePanel.tsx](../../components/git/GitMergePanel.tsx)）**：在底部状态工具栏右侧（高亮按钮旁）展示同样式圆角方形 CI 状态图标（含 Tooltip），点击直接跳转对应原平台流水线页面；右侧文件面板头部（[CommitPanelHeader.tsx](../../components/git/commit-panel/CommitPanelHeader.tsx)）保持纯净，不放置无关 CI 徽标。

---

## 4. 异常处理与降级策略

1. **未授权 / 无远端凭据 / 本地纯离线仓库**：静默跳过 CI 请求，不影响 Git 分支树、提交图与 MR 列表正常加载，不弹打扰性报错 Toast。
2. **平台未开启 CI（无 Pipeline / 无 Actions）**：接口正常返回空映射，界面零多余元素。
3. **触发平台限流（`429`）或 `401/403`**：保留上一次缓存展示状态或静默降级为不展示标记，按现有 OpenAPI 熔断窗口避免重复请求。

---

## 5. 验收标准

1. **快速感知问题分支**：GitLab 存在 `failed` / `running` 的远端分支流水线，或 GitHub Actions 存在最近 `failure` / `timed_out` / `in_progress` 的 Workflow Run 时，左侧分支行（含绑定 upstream 的本地分支）与折叠目录能在不进入浏览器网页的前提下清晰显示告警图标或加载态。
2. **点击直达原服务**：点击分支行状态图标、MR 列表状态圆点或 MR 详情 CI Badge，均能在新标签页直接打开对应 GitLab Pipeline 或 GitHub Actions Run URL，且分支点击切换逻辑互不干扰。
3. **极简性能基线**：单次仓库刷新获取全部分支构建状态最多触发 1–2 次平台 API 请求（带 ETag/TTL 缓存），未授权时不阻断工作台任何核心 Git 能力。
