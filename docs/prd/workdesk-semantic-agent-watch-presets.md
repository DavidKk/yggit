# Yggit Workdesk 纯 Agent 智能关注任务场景规范 PRD

> 版本：V0.1（场景规划草案）  
> 日期：2026-12-09  
> 定位：面向团队协作与跨文件语义断链的 Pure Agent Workdesk 关注任务（Preset & Skill Watch）产品需求规范  
> 前置关联 PRD：[Workdesk Agent 主动感知与增量简报 PRD](workdesk-agent-awareness-and-briefing.md) · [Yggit Workdesk 虚拟研发同事 PRD](yggit-workdesk-virtual-teammate.md) · [可编辑预设 Skills 与建议卡片 PRD](agent-skill-advisory-and-suggestion-cards.md)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 产品背景与核心边界

### 1.1 为什么重新定义“纯 Agent 关注任务”

Yggit Workdesk 已经将关注检查明确拆分为两条独立轨道：

1. **程序任务（Program Tasks，确定性规则引擎）**：
   - 如敏感信息/Token 扫描（`review-sensitive-secrets`）、macOS 大小写路径敏感度检测（`standard-case-sensitivity`）、上游同步偏差等；
   - 由程序在毫秒级确定性扫描本地状态并生成待办卡片，必要时可针对具体问题项按需点击 **AI 复核（Verify with Agent）** 进行二次语义确认，而不需要用昂贵的 LLM 去替代正则表达式或确定性 Git 命令。
2. **纯 Agent 关注任务（`source: 'agent'` / Skill Watch）**：
   - 专门承接**普通程序和正则完全无法判断、Git 自身也不会报错、但在真实研发协作中极易踩坑的“语义级问题”**；
   - 尤其是“双方各自的改动单独看都完全合法，合到一起或跨文件/跨仓库联调时却会静默出错”的高痛点场景。

### 1.2 设计原则与 Non-Goals

为确保这类纯 Agent 预设**高信噪比、低误报、不盲目烧 Token**，确立以下红线：

1. **不做静态规则能搞定的事**：不把 `TODO`、`console.log`、常见密钥正则、单分支 ahead/behind 数值等机械规则塞回纯 Agent 预设。
2. **严禁全库盲读**：Agent 的输入必须来自程序层只读 Git 采集器构建的“高信号双边事实切片”与脱敏上下文，禁止让模型在后台无边界扫描整个工作区源码。
3. **显式噪声抑制（宁缺毋滥）**：每个场景必须明确定义“必须拦截的真问题”和“刻意忽略的正常演进噪声”（典型如 Go / npm 并行需求迭代中的兼容版本推进）；无实质风险时不生成任何 Workdesk 告警卡片。
4. **缓存去重与零骚扰门控**：仓库/分支指纹未发生变化时绝不重复请求模型；严格避免定时轮询空转。
5. **LOCAL 主力 + EDGE 优雅降级**：完整只读 Git 切片采样（`merge-base` 上游对比、`git merge-tree --write-tree` 预演、Stash 列表与 `Verify with Agent` 服务端复核）聚焦 **LOCAL 模式**；EDGE 模式仅保留轻量前端可见范围拦截，不在浏览器端 Hack 模拟重型本地 Git 分析。

### 1.3 已落地的前置基线能力（当前版本）

在推进本 PRD 规划的新智能场景前，工作台已完成底层分轨与基础设施收敛：

- **程序任务独立开关**：[program-tasks.ts](../../lib/workdesk/program-tasks.ts) 与 [WorkdeskProgramTasksPopover.tsx](../../components/workdesk/WorkdeskProgramTasksPopover.tsx) 支持在 Workdesk 顶部快速启停 12 项确定性规则，不再依赖 Agent 假预设。
- **敏感信息拦截与大小写专项**：[sensitive-commit-guard.ts](../../lib/workdesk/sensitive-commit-guard.ts) 与 [sensitive-scan.ts](../../services/git/sensitive-scan.ts) 覆盖代码 diff、未追踪文件、提交/暂存信息，并对接 `review-sensitive-secrets`（支持脱敏后调用 [workdesk-agent-review.ts](../../services/git/workdesk-agent-review.ts) 做 `Verify with Agent` 语义复核）与 `standard-case-sensitivity`。
- **局部暂存拆解能力**：[partial-patch.ts](../../lib/git/partial-patch.ts) 与 `WORKTREE` 分区 diff 支持单行/单块 Stage、Unstage、Discard，为后续 P1 Scope Creep「顺手改歪一键拆出」提供执行载体。
- **纯 Agent 评估与旧假预设清退**：[workdesk-skill-watch-runner.ts](../../services/git/workdesk-skill-watch-runner.ts) 已移除所有正则/关键词兜底，历史假预设已统一列入 [presets.ts](../../lib/skills/presets.ts) 的 `RETIRED_PRESET_SKILL_IDS` 自动清理。

---

## 2. 场景总览与落地优先级

| 优先级 | 场景名称                                  | 目标泳道           | 核心解决的痛点（Git / 程序盲区）                                                            | 是否利用跨仓视野                    |
| :----- | :---------------------------------------- | :----------------- | :------------------------------------------------------------------------------------------ | :---------------------------------- |
| **P0** | **主干近期合并动态与语义隐性冲突预判**    | `merge`            | Git 自动合并不会提示“上游删了函数/依赖而我方刚新引入”；Go/JS 正常版本升阶带来大量假冲突噪声 | 单仓（多分支并行）                  |
| **P1** | **调试妥协与半成品断链拦截**              | `review`           | 语法合法但逻辑短路的调试遗留（如 `if (true \|\| ...)`）、跨文件事件/状态枚举只改一半        | 单仓                                |
| **P1** | **顺手改歪 / Scope Creep 提醒与拆分建议** | `review`           | 业务分支里混入无关公共组件/配置修改，放大后续合并冲突；可联动 `WORKTREE` 局部暂存拆出       | 单仓                                |
| **P2** | **跨仓库契约漂移预警**                    | `review` / `merge` | 后端仓库改了字段/接口/枚举，前端/消费端活跃仓库仍在写旧约定，各自单仓编译全绿               | **多仓库联动（Workdesk 独有优势）** |
| **P2** | **主干与沉睡 Stash 重复实现唤醒**         | `branch`           | 同事刚在主干合入类似工具，或自己两周前的 Stash 已写过同类逻辑，无谓重造轮子                 | 单仓                                |
| **P2** | **提交描述与行为变化不符 / 静默退化检查** | `review`           | 提交标题写 `refactor/chore` 却悄悄改动超时、缓存 TTL、权限/空值兜底边界                     | 单仓                                |

---

## 3. 核心场景详细需求

### 3.1 [P0] 主干近期合并动态与语义隐性冲突预判

#### 痛点背景

在多人团队并行开发同一主干（`master` / `main`）时，开发者普遍面临三类问题：

1. **缺少全局动态感知**：不知道最近几天同事合入了什么内容，哪些模块正在被密集改造；
2. **硬冲突发现太晚**：往往等到开发收尾执行 Merge / Rebase 时才撞上一堆冲突；
3. **静默运行报错与依赖噪声（核心难点）**：
   - **真实隐性冲突**：同事在主干提交里合理地清理了某个未使用的 `import`、helper 函数、struct 字段或三方依赖（他提交时完全正确）；但你在分支里新建的函数恰好调用了它。因为行号不重叠，Git 会提示 `clean` 自动合并，合并后编译或运行时才会炸，且 Git 服务不可能每次合并前替所有人跑一遍构建测试；
   - **依赖文件真假冲突混杂（以 Go 项目 `go.mod` 等为代表）**：并行开发中，需求 A 依赖某包 `v1.0`，需求 B 依赖 `v1.1`，最终依赖方发布 `v1.2` 兼容两者，这属于正常联调演进噪声，不需要作为阻塞风险报警；但如果是“**上游删除了某个依赖包，而我当前新增代码刚好引入了这个包**”，则必须精准拦截。

#### 功能需求

1. **近期主干合并动态摘要**：
   - 围绕当前开发分支与默认主干（`origin/<defaultBranch>`）的公共祖先 `merge-base` 到主干最新节点之间（`merge-base..origin/<defaultBranch>`）的提交记录，按 Commit Message 语义聚类总结团队近期变更主题与活跃模块。
2. **硬冲突提前预演与意图归因**：
   - 在不污染工作区的前提下运行三方合并预演（`git merge-tree --write-tree`），列出预计出现文本冲突的文件，并结合对方提交上下文说明冲突两侧各自的目的。
3. **语义隐性断链交叉检出**：
   - 重点识别“**上游删减（`-`）与我方新增（`+`）之间的交叉断链**”，包括：
     - 被删除的 `import` / `export` / 公共函数 / 方法 / 类型 / 配置项，恰被我方未合并改动新调用；
     - `go.mod`、`package.json` 等依赖清单中，对方移除了某个依赖项而我方新增代码显式依赖该包。
4. **明确降噪边界（Ignore List）**：
   - 对仅涉及依赖版本号向前递增（如 `v1.0` / `v1.1` → `v1.2`）、lockfile 例行刷新、与当前开发目录完全无关且无符号引用关系的变更，**主动过滤不报警**。
5. **反哺后续冲突解决**：
   - 将本任务产出的“上游近期提交摘要、删除符号/依赖清单、冲突块成因归类”按仓库与主干指针快照缓存；当开发者后续真正执行合并并进入冲突解决界面时，直接作为背景上下文注入解决助手，免去人工重翻长历史。

---

### 3.2 [P1] 调试妥协与半成品断链拦截（Debug Bypass & Half-Baked Logic）

- **典型场景**：
  - 开发者为了本地联调，将鉴权、校验或风控判断临时改写（例如 `if (true || checkAuth())`、注释掉提前 `return`、写死某条测试 ID 或降级超时参数）；由于没有 `TODO` 注释且语法完全合法，静态 linter 无法识别；
  - 新增/重命名了自定义事件、枚举分支或配置 Schema 字段，但消费侧的 `switch` / 监听回调 / 默认兜底未同步闭环。
- **Agent 判定要求**：结合工作区与当前分支未推送 diff，专门检出“疑似临时旁路逻辑”和“本分支内部新增符号尚未闭合引用”的隐患；对单纯日志打印留白给程序/Linter，不做冗余提示。

---

### 3.3 [P1] 顺手改歪 / Scope Creep 提醒与局部拆分

- **典型场景**：在修复某个特定业务缺陷（如分支名与前序提交均为 `fix: login`）过程中，顺手重构了全局样式、构建脚本或公共基础组件。这不仅污染提交历史、导致后续 `revert` 困难，还极易因为误触公共文件而和同事产生不必要的合并冲突。
- **Agent 判定与联动**：比对分支主题意图与各个变更 hunk 语义，指出偏离当前主线任务的“附带改动文件/区块”，并提示用户利用 Yggit 已支持的 `WORKTREE` 单块/单行局部暂存能力将其拆分为独立提交。

---

### 3.4 [P2] 跨仓库契约漂移预警（Multi-Repo Contract Drift）

- **典型场景**：Yggit Workdesk 同时管理本地多个活跃仓库（如 Go 后端服务 + Web 前端 + SDK/主题仓）。当开发者在仓库 A 修改了 API 路由、返回结构体 JSON Tag 或事件名（含未推送改动），而同时活跃的仓库 B 在未提交或当前分支变更中仍在按旧字段/旧路径调用时，单仓构建和 Git 都不会报错。
- **触发条件与降噪**：仅在工作台存在两个及以上“近期有未推送/脏工作区改动”的关联仓库，且一方出现了接口路由、Schema、导出类型或 Proto 定义变更时，才将各方变更摘要送入跨仓对比。

---

### 3.5 [P2] 主干与沉睡 Stash 重复实现唤醒（Duplicate Work & Forgotten Stash）

- **典型场景**：
  - 同事近期在主干新合入了类似能力的 helper、Hook 或通用修复，而你正在本地从零重写一遍（命名完全不同，文本搜索无交集）；
  - 或者开发者本人两周前留在其他本地分支或 Stash 中的半成品已经写过类似实现。
- **Agent 判定要求**：仅当语义相似度明显较高时提醒“主干最新提交或 Stash `stash@{n}` 已存在相似功能，建议评估复用或清理旧 Stash”。

---

### 3.6 [P2] 提交描述与行为变化不符 / 静默退化检查（Behavior Regression & Intent Drift）

- **典型场景**：提交信息标注为 `refactor`、`chore` 或 `style`，但 diff 中实际改变了缓存过期时间、重试上限、并发锁条件、分页默认阈值或删除了原有异常/空值保护分支。
- **价值**：防止误导后续团队 CR 与故障排障时的 `git log` 溯源，在提交或推送前把关键行为变更显式点出。

---

## 4. Agent 如何获取上下文：程序采证 vs Agent 推理分工

沿用 Workdesk 的“**程序采只读切片 + 纯 Agent 做语义判定**”架构，避免把整仓库日志无脑喂给模型：

### 4.1 复用现有工程底座

| 现有模块                                                                                                                | 已有能力                                                            | 本需求复用与扩展方向                                                               |
| :---------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ | :--------------------------------------------------------------------------------- |
| [workdesk-skill-watch-runner.ts](../../services/git/workdesk-skill-watch-runner.ts)                                     | 仓库/分支作用域过滤、只读工作区 & 未推送提交采集、纯 LLM 评估流水线 | 扩展 `LocalRepoWatchContext`，增加上游增量快照、双向增删特征切片与冲突文件预演字段 |
| [conflicts.ts](../../services/git/conflicts.ts) · [branch-hygiene-probe.ts](../../services/git/branch-hygiene-probe.ts) | 基于 `git merge-tree --write-tree` 的无损三方合并试算               | 复用为 P0 提供零工作区污染的预计文本冲突清单                                       |
| [workdesk-delta.ts](../../services/git/workdesk-delta.ts)                                                               | `captureAndBuildLocalDelta` 双快照水位比对与 L0 热点聚合            | 复用 `DeltaSkeletonL0` 识别“自上次查看后主干新合入 commit 与多人热点文件”          |
| [sensitive-commit-guard.ts](../../lib/workdesk/sensitive-commit-guard.ts)                                               | `redactSensitiveContentForAi` AI 脱敏引擎                           | 确保所有外发给模型的 diff、commit message、上下文切片均先完成脱敏                  |

### 4.2 P0 核心采集切片（只读 Git 获取）

当当前开发分支落后于默认主干且存在本地未合入工作时，程序侧仅提取三块结构化紧凑事实喂给 Agent：

```text
┌───────────────────────────────────────────────────────────────────────┐
│ 1. 上游主干增量切片 (Incoming: merge-base .. origin/<defaultBranch>)   │
│   - 最近 N 条 Commit 的 hash / author / subject / 改动文件清单          │
│   - 高信号删除切片：被删除的 import / 导出符号 / 函数定义 / 依赖清单删减行 │
│   - 与我方改到同文件或同模块的紧凑 diff hunk                             │
└───────────────────────────────────┬───────────────────────────────────┘
                                    │ 交叉比对（仅传递紧凑切片）
┌───────────────────────────────────▼───────────────────────────────────┐
│ 2. 我方开发侧切片 (Outgoing: 工作区脏改动 + 分叉后本地提交)              │
│   - 改动文件路径清单 & 分支主题（branch name + 近期 commit messages）   │
│   - 新增引用切片：新引入的 import / 函数调用 / 新增依赖包声明              │
└───────────────────────────────────┬───────────────────────────────────┘
                                    │ 辅助定位
┌───────────────────────────────────▼───────────────────────────────────┐
│ 3. 合并试算锚点 (git merge-tree --write-tree)                          │
│   - 预计文本冲突文件列表（由 Agent 过滤纯粹版本号升级等无效噪声）         │
└───────────────────────────────────────────────────────────────────────┘
```

### 4.3 SKILL 外壳 + 按需采证能力矩阵（Context Capabilities）

所有 P0～P2 场景对外均以 **SKILL（可编辑、可开关、可过滤）** 作为规则载体；但鉴于 [workdesk-skill-watch-runner.ts](../../services/git/workdesk-skill-watch-runner.ts#L298-L305) 的后台评估**采用单轮无工具调用（Pure Text JSON）架构**——后台巡检面向多仓库并发运行，不宜让模型在每个仓库、每个任务上自由多轮调用命令行工具以免延迟与 Token 失控——因此必须建立**“SKILL 声明能力依赖 + 程序层按需采证”**的配合矩阵：

| 场景                          | SKILL 负责（可配置/可微调）                                                    | 程序底座必须额外提供的能力                                                                                                                   |
| :---------------------------- | :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 主干动态与隐性冲突**     | 聚类归纳准则、忽略正常依赖小版本演进的噪声规则、风险归因话术、`merge` 泳道归属 | 上游 `merge-base..origin/<default>` 提交与删除符号/依赖切片、`git merge-tree --write-tree` 预演、`sync` 触发器、指纹缓存与冲突解决上下文反哺 |
| **P1 调试妥协与半成品断链**   | 旁路模式判定提示（如短路条件/硬编码）、未闭环符号/契约检查要求                 | 补齐未推送提交（`unpushedBranches`）的紧凑 diff 摘要；按文件配额裁剪工作区 diff，避免关键块被截断                                            |
| **P1 顺手改歪 / Scope Creep** | 主线意图与附带重构的区分标准、建议局部拆分话术                                 | 附带分支名与前序提交主题摘要作为意图锚点；衔接 `WORKTREE` 局部暂存详情跳转                                                                   |
| **P2 跨仓库契约漂移**         | 跨仓协议比对焦点（路由/Struct/Schema/事件名）与降噪规则                        | 跨仓高信号契约 diff 提取器（优先抽取类型、路由、Schema 变更而非 UI 杂项），突破单仓 1200 字符截断瓶颈                                        |
| **P2 主干与 Stash 重复唤醒**  | 相似实现判定阈值、复用或清理建议表达                                           | 只读 `git stash list` 与各条 Stash 改动文件/片段摘要采集、近期主干合入摘要采集                                                               |
| **P2 行为与描述不符 / 退化**  | 行为变更红线清单（TTL/超时/权限/空值兜底/并发锁）                              | 未推送提交（commit message + 对应 diff hunk）的成对绑定切片                                                                                  |

> **关键原则**：仅当用户开启了某条 SKILL 时，探测引擎才按该 SKILL 声明的 `contextCapabilities`（例如 `upstreamSyncDelta`、`unpushedDiffs`、`stashDigest`、`crossRepoContracts`）按需执行对应只读 Git 采样，未开启则零开销。

---

## 5. 元规范：编写 Yggit Skill 的内置指南 SKILL（Skill Authoring Guide）

### 5.1 问题痛点：为什么必须优先提供“写 SKILL 的 SKILL”

无论是 Yggit 内置对话 Agent（调用 [workdesk-agent-tools.ts](../../lib/agent/workdesk-agent-tools.ts#L165-L189) 的 `create_skill`）帮用户创建规则，还是外部 Coding Agent 为本项目新增/修改 Skill，若缺乏明确的平台能力约束：

1. **盲目拼接底层 Git 命令**：Agent 不知道 Workdesk 后台关注任务无权调工具，或者在对话型 Skill 里直接指示使用 `run_git_command` / 裸跑 `git` 与 Shell 命令，导致后台规则失效、输出错误结果或绕过 Yggit 已封装的安全工具与确认门禁。
2. **混淆“后台盯防型 SKILL”与“对话交互型 SKILL”**：把需要多轮主动下钻的指令写进单轮后台规则，或反过来在工作台配置里忽略 `events` / 降噪收敛条款。
3. **重复造程序任务轮子**：把固定正则或确定性规则写成高成本纯 Agent Skill，而不去对接确定性 Program Task + AI 复核。

因此，Yggit 必须内置一个最高优先级的元 SKILL（例如 `builtin_yggit_skill_authoring`），确保**任何 Agent 在编写或修改 Yggit Skill 前都先读懂“Yggit 有什么能力、禁止什么写法、该用哪种结构”**。

### 5.2 优先发现与强制命中策略

1. **内置激活机制（Yggit 应用内 Agent）**：
   - 作为内置系统预设放入 `PRESET_SKILLS`（`enabled: true`、`trusted: true`、`awarenessEnabled: false`，即不作为监控待办挂在工作台，但始终在 Skill 编写场景注入系统上下文）。
   - 高频触发声明：
     - `triggers.keywords`：`['skill', 'skills', '编写 skill', '写个 skill', '创建 skill', '新增规则', '关注任务', '盯防规则', 'awareness', 'preset']`
     - `triggers.afterTools`：`['list_skills', 'list_workdesk_tasks', 'list_task_presets', 'yggit_list_skills']`（一旦 Agent 开始查看现有 Skill 或任务列表准备创建规则，下一轮即自动命中注入）。
   - `compactHint`（适配轻量注入模式）：精炼核心红线——区分「对话工具型」与「Workdesk 后台无工具单轮型」，优先使用 Yggit 高阶语义工具，禁止在 Workdesk 盯防指令中编写直接执行 `git`/Shell 命令的步骤。
2. **跨 Agent 协同发现（外部研发 Agent）**：
   - 同源规则同步维护为项目级开发指南/Skill 说明，确保外部 Agent 在仓库内编写 SKILL 文件或预设模板时同样遵循一致的能力边界。

### 5.3 元 SKILL 必须包含的能力规范与写法约束

编写 Yggit Skill 前，元 SKILL 引导 Agent 按以下四步完成定型：

1. **第一步：判断载体归属（Program Task vs Agent Skill）**
   - 仅依赖固定正则、路径规则、确定性 Git 计数/状态检查即可识别的规则（如密钥正则扫描、macOS 大小写路径冲突）→ 归属 **Workdesk 程序任务**，不新建纯 Agent Skill。
   - 涉及跨文件意图、语义断链、描述与行为偏差、多仓契约比对或复杂对话编排 → 归属 **Agent Skill**。

2. **第二步：严格区分两种 Skill 运行模式（禁止混写）**
   - **模式 A：Workdesk 后台关注规则型 Skill（`awarenessEnabled: true`）**
     - 运行形态：后台 `sync` / `revisit` / `rewrite` 自动扫描，**单轮无工具调用（Pure Text JSON）**；
     - **严禁写法**：禁止写“请运行 `git diff` / `run_git_command` / shell 脚本查看……”，后台 runner 根本不会执行这些命令；
     - 必须显式写清：依赖的只读上下文切片（`contextCapabilities`）、目标泳道（`category`: `branch` | `merge` | `standard` | `review`）、触发时机（`events`）、静默降噪边界（明确“无风险时不要硬凑结论”）。
   - **模式 B：对话交互引导型 Skill（Interactive / Advisory Skill）**
     - 运行形态：在用户聊天触发时注入，通过 `triggers.keywords` / `triggers.afterTools` 激活，可编排 Yggit 工具执行工作流；
     - **工具选用优先级（必须遵守）**：
       1. 优先选用 Yggit 已注册的高阶语义工具：分支审计与包含查询（`yggit_audit_branches`、`get_merged_branches`、`get_unmerged_branches`、`check_branch_containment`、`get_branches`）、提交与代码定位（`find_commits`、`get_commit_details`、`get_today_merges`、`spotlight_commits`、`inspect_code_issue`）、增量快照下钻（`yggit_inspect_delta_snapshot`）、项目归类（`analyze_project_groups`、`apply_project_grouping`）、任务/Skill 管理（`list_workdesk_tasks`、`create_skill`、`update_workdesk_task` 等）；
       2. 涉及清理或写操作建议时，一律要求通过 `propose_follow_up_actions` 产出交互式确认卡片，**严禁在只读排查流程中擅自执行删除或覆盖**；
       3. 仅当所有专用语义工具均无法覆盖时，才允许谨慎提及 `run_git_command` 作为 LOCAL 模式只读补充，并严禁出现 Shell 拼接或未确认的破坏性参数。

3. **第三步：规范结构与元数据完备性**
   - 通过 `create_skill` 或标准 `SKILL.md` 产出时，必须同时补齐：清晰的一句话 `description`、触发 `keywords`/`afterTools` 或 `awarenessEnabled`/`category`/`events`/`repoFilter`/`branchFilter`/`pathFilter`、适配精简上下文的 `compactHint`，以及无噪声兜底说明。

4. **第四步：编写前自检清单（红线校验）**
   - 是否在后台 Watch Skill 里偷偷写了终端/Git 命令？
   - 是否把应该用 `yggit_audit_branches` / `get_commit_details` / `yggit_inspect_delta_snapshot` 的对话流程错误写成了裸跑 `run_git_command`？
   - 是否漏写了只读查询时的写操作防误触保护与空结果静默条款？

---

## 6. 触发时机与成本控制闸门

### 6.1 触发时机矩阵

结合 [agent-tasks.ts](../../lib/workdesk/agent-tasks.ts) 中已定义的事件模型（`events: Array<'revisit' | 'rewrite' | 'sync'>`）以及工作台现有的 [WorkdeskBoard.tsx](../../components/workdesk/WorkdeskBoard.tsx) / [useWorkdeskProactiveReminder.ts](../../lib/agent/useWorkdeskProactiveReminder.ts) 机制，规划四类触发点：

| 触发时机                                                | 事件归属            | 适用场景                   | 触发条件与行为                                                             |
| :------------------------------------------------------ | :------------------ | :------------------------- | :------------------------------------------------------------------------- |
| **Fetch / 远端同步完成时**                              | `sync`              | **P0 主干动态与冲突预判**  | 检测到 `origin/<default>` 指针前进且当前开发分支有本地工作时，静默刷新评估 |
| **切回仓库 / 重新打开工作台时**                         | `revisit`           | P0、P2 重复实现 / 跨仓漂移 | 结合 `DeltaSkeletonL0`，仅当自上次看之后发生新变更或历史改写时触发         |
| **关键动作前预检（Merge / Rebase / Commit / Push 前）** | 动作钩子 / 手动触发 | P0、P1 调试遗留 / 范围失控 | 在发起合并前看风险清单；在准备提交/推送前拦截调试妥协与误触公共文件        |
| **真正出现合并冲突打开解决视图时**                      | 上下文注入          | **P0 反哺冲突解决**        | 直接读取最近一次有效评估缓存中的“上游背景摘要”，零额外拉取耗时             |

### 6.2 成本与误报闸门（必须同时满足才触发 LLM）

1. **前置过滤闸门**：
   - P0 场景必须满足：`当前分支 !== 默认主干` 且 `behind > 0`（主干有未合入新提交）且 `存在本地未提交改动或 ahead > 0`；
   - P1 场景必须满足：本地存在足够实质的代码 diff（排除纯空改动、纯锁文件微调）。
2. **签名缓存去重**：
   - 以 `(defaultBranchTipOid, currentHeadOid, worktreeSignature, taskVersion)` 构成缓存键；
   - 只要两端状态完全一致，直接命中缓存结果，绝不重复调用模型。
3. **空结果即静默**：
   - 明确授权 Agent：如果所有变化都在安全范围内（例如仅是依赖版本常规升阶、改动目录毫不相干），直接返回无匹配项，不在 Workdesk 产生“一切正常”的冗余卡片。

---

## 7. 待定稿确认项（进入开发前收敛）

在正式为上述场景编写采集器、元 Skill 与 Preset 前，需确认以下产品边界：

1. **P0 主干回溯窗口上限**：默认取 `merge-base..origin/<defaultBranch>` 最近多少条提交 / 多少天内的记录作为总结范围（建议默认最近 **7 天内最多 30 条**，超出部分仅保留聚合计数与热点文件名）？
2. **结果触达形式**：P0 总结出“最近主干合并动态 + 风险预判”后，是主要挂在 **Workdesk `merge` 泳道卡片**展示，还是在仓库首页检测到 `behind > 0` 时同时触发主动简报？
3. **合并/提交前钩子交互强度**：检测到高风险（如“上游删了依赖而你新用了”）时，采用**不阻断操作的醒目提示/Workdesk 阻塞项**，还是在点击 Merge / Commit 时弹一次确认提醒？
4. **元 Skill 生效形态**：`builtin_yggit_skill_authoring` 是同时内置到应用预设 `PRESET_SKILLS` + 项目仓库文档，还是也同步放一份标准 Skill 文件到仓库供外部 Agent 直接加载？
