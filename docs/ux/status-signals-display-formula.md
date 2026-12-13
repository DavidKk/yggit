# 多源状态展示公式规范（CI / Vercel 部署 / 冲突 / 评审）

> 版本：V1.1  
> 日期：2026-12-13  
> 适用范围：Commit Graph（[GraphCommitRow](../../components/git/graph/GraphCommitRow.tsx) / [CommitChecksBadge](../../components/git/graph/CommitChecksBadge.tsx)）、侧边栏分支与 MR（[BranchTree](../../components/git/sidebar/BranchTree.tsx) / [MrSidebarSection](../../components/git/mr/MrSidebarSection.tsx)）、底部聚焦工具栏（[GitMergePanel](../../components/git/GitMergePanel.tsx)）

---

## 1. 设计背景：为什么需要「单坑位聚合 + 异常计数 + 历史视觉衰减」

随着仓库接入越来越多的检查与发布能力（**Merge 冲突**、**GitLab CI/CD**、**GitHub Actions**，以及后续扩展 **Vercel Deployment**、**MR/PR Review 门禁**、**安全/Agent 扫描**等），提交列表若每增一项就叠一枚图标，会出现三类问题：

1. **视觉拥挤**：多个小图标横向排开挤压提交标题；
2. **`x/y` 分数歧义**：`✕ 1/2` 容易让人犹豫分子是“失败数”还是“通过数”；
3. **历史告警疲劳**：历史 Merge 冲突与失败 CI 会永久留在 Git 记录中（只能通过后续新提交/新 MR 闭环，无法修改旧记录），若所有历史异常都 100% 高亮，整个提交树很快“一片飘红”。

因此确立：**「单坑位聚合 + 仅报异常数 + 历史视觉衰减 + Hover Popover 明细 + 底部焦点栏兜底」**。

---

## 2. 标准化数据模型（`CommitCheckItem`）

所有外部或本地状态统一映射为 `CommitCheckItem`（详见 [lib/git/commit-checks.ts](../../lib/git/commit-checks.ts)）：

```ts
export type CommitCheckStatus = 'error' | 'warn' | 'pending' | 'pass'
// 裁决优先级: error (3) > warn (2) > pending (1) > pass (0)

export interface CommitCheckItem {
  id: string
  category: 'action' | 'mr' | 'deploy' | string
  label: string
  status: CommitCheckStatus
  summary?: string
  url?: string
  onAction?: () => void
}
```

### 常见平台映射基准表

| 来源平台 / 维度                           | `error (w=3)`                      | `warn (w=2)`                  | `pending (w=1)`       | `pass (w=0)`                               |
| :---------------------------------------- | :--------------------------------- | :---------------------------- | :-------------------- | :----------------------------------------- |
| **GitHub Actions / GitLab CI (`action`)** | `failed`                           | —                             | `running` / `pending` | `success`                                  |
| **Merge 冲突 (`mr`)**                     | 未解决 `critical`、高危改动 `high` | 中风险改动 `medium`           | —                     | 低风险正常合并 `low`（仅保留冲突追溯入口） |
| **Vercel 部署 (`deploy`, 规划)**          | `ERROR` 构建/发布失败              | `CANCELED` 或域名校验告警     | `BUILDING` / `QUEUED` | `READY`（Production / Preview 就绪）       |
| **MR / PR 评审 (规划)**                   | `CHANGES_REQUESTED`                | 未解决讨论 (`unresolved > 0`) | 评审进行中            | `APPROVED`                                 |

---

## 3. 核心展示公式

设单条提交命中的全部检查项为 $S = \{s_1, \dots, s_n\}$，按 `error > warn > pending > pass` 排序：

### 公式 A：Commit Graph 列表坑位（`CommitChecksBadge` — 与工作区行一致的后置单坑位）

- **布局位置（统一左对齐基线）**：状态胶囊固定放在提交标题**右侧尾端**（标题 `min-w-0 truncate` + 胶囊 `ml-2 shrink-0`），与顶部工作区行 `// 工作区   ✏ 9 + 2 - 5` 保持一致的阅读顺序，同时保证所有提交标题从第一行到底部严格垂直左对齐，长标题截断时胶囊始终保留在省略号之后不被裁掉。
- **按最高严重度折叠为唯一胶囊（全状态统一 `图标 + 数字` 格式，严禁 `x/y` 分数）**：
  - `error` 级再细分为**执行/未解失败**（`severityKind: 'failure'`，红底 `× N`）与**已完成但存在高危修改**（`severityKind: 'risk'`，如高危冲突解决，红底 `! N`），避免把“高危冲突解决”误读成“CI/合并失败”；
  - 全状态（`error` / `warn` / `pending` / `pass`）采用**统一的圆角方框胶囊容器与 `图标 + 计数` 排版**（`h-[18px] min-w-[18px] rounded-[3.5px] border` + 同规格 15% 语义底色与边框），做到全状态格式完全一致、不用 Hover 即可感知通过/运行/异常数量；
  - Popover 明细每项标题旁展示对应语义 `<Badge>`（如 `未解决`、`高危`、`仅留一侧`、`双方融合`），冲突明细完整换行展示，CI 条目仅在工作流名与分支不同时附带分支副标题（不重复渲染状态文本）。

$$ \text{RowPill}(S) =
\begin{cases}
\varnothing & \text{if } S = \varnothing \\
\text{ErrorPill}(\text{count}_{\text{error}}(S)) \quad [\text{红底} \; \times N \text{ / } !\,N] & \text{if } \text{count}_{\text{error}}(S) > 0 \\
\text{WarnPill}(\text{count}_{\text{warn}}(S)) \quad [\text{黄底} \; !\,N] & \text{else if } \text{count}_{\text{warn}}(S) > 0 \\
\text{PendingPill}(\text{count}_{\text{pending}}(S)) \quad [\text{蓝底旋转圈} \; N] & \text{else if } \text{count}_{\text{pending}}(S) > 0 \\
\text{PassPill}(\text{count}_{\text{pass}}(S)) \quad [\text{绿底对勾} \; \checkmark N] & \text{else}
\end{cases}$$

2. **历史节点轻量化层级（`isActiveTip` 判定）**：
   - **活跃末端（`isHead` 或挂有本地/远端分支 Tip 标签，排除纯 `tag:`）**：保持 **`100%` 饱和度（`opacity-100`）**，第一时间锁定当前分支最新状态。
   - **历史中间节点**：保持清晰可读的 **`opacity-75`** 轻度柔化，保留历史记录可见性而不至于暗淡被忽略；**当鼠标 Hover 整行或聚焦胶囊时恢复 `opacity-100`**。

3. **Hover Popover 渐进披露**：
   - 悬停（或点击固定）胶囊时，弹出轻气泡卡片，按 `error -> warn -> pending -> pass` 平铺展示该提交下的所有 `CommitCheckItem`（分类标签、状态标、摘要），每条均支持直接点击跳转原平台或打开 3-Way 冲突面板。

---

### 公式 B：底部选中栏与侧栏协同

1. **底部焦点栏（[GitMergePanel](../../components/git/GitMergePanel.tsx)）**：
   - 点选任意提交后，在底部工具栏永久展示当前提交的关键详情与操作按钮；当接入状态数 $\le 3$ 时各自占 1 个 `size-7` 快捷按钮，超过 3 个后收拢为汇总 Popover。
2. **侧边栏分支树 / MR 列表**：
   - 保持纯异常/运行中轻量提示，不铺设正常通过图标。
$$
