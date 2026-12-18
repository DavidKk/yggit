# Yggit Team M2+：跨机防撞车、人机可观测性与 Agent SOP 规范 PRD

> 版本：V1.0  
> 日期：2026-12-18  
> 关联文档：[Team 版 M1 PRD](yggit-team-edition-m1.md) · [Team 版配置同步与多服务端 PRD](team-personal-config-sync-and-multi-server.md) · [技术架构设计](../technical/team-agent-collaboration-and-sop.md) · [docs/README.md](../README.md)

---

## 1. 背景与核心目标

Yggit Team 版 M1 与 M1.5 已打通的无头服务端（`PostgreSQL + pgvector`）、成员与分组管理（`/admin/groups`）、独立 `/admin` 控制台、多 Team Server 切换、账号 2FA/Passkey 与个人配置同步底座，解决了“多机多团队连得上、配得齐、管得住”的问题。

进入 M2+ 阶段，团队使用多个并行 Coding Agent（Yggi、Claude Code、Codex、Cursor 等）协作时，真正卡住研发效率的两个核心矛盾凸显出来：

1. **人看不懂 Agent（可观测性与决策瓶颈）**：
   - 同事或另一台机器上的并行 Agent 正在改同一个文件，各自却毫无感知，合代码时才爆出冲突；
   - 仓库提交历史中混杂大量人类提交与各 Agent 的 WIP 提交，开发者分不清“谁写的、哪个分组在跟、哪个 Agent 跑的”；
   - Agent 一次修改产生十几条零碎提交，人类 Review 时缺乏面向 30 秒拍板的净变更（Branch Net Diff）决策摘要。
2. **Agent 缺统一工程护栏（工具与 SOP 规范）**：
   - 每个仓库的禁区目录、必跑检查门禁、关联设计规范仍散落在口头沟通或静态文档里，不同分组（如前端组 vs 基础设施组）接入外部 Agent 后仍按默认习惯“裸奔”。

### 产品聚焦原则

- **不做重型开发协同复刻**：不自建手工三方 Merge 编辑器、Cloud Patches、同工作区虚拟分支、重型 Stacked PR 状态机或 DORA 图表大盘。
- **所有团队能力与 Local / Edge 边界对齐**：强依赖本机文件系统、Worktree、`git merge-tree`、Shell 门禁和常驻探测的能力仅在 **Local 模式 / 桌面端** 启用；Edge 模式下只展示只读协同结果或引导使用桌面端。

---

## 2. 分阶段交付路线（按推荐执行顺序）

| 阶段        | 对应 TODO           | 能力名称                                                   | 优先级    | 核心解决的问题                                                                                                    |
| :---------- | :------------------ | :--------------------------------------------------------- | :-------- | :---------------------------------------------------------------------------------------------------------------- |
| **Stage 1** | `TODO-3`            | **跨机团队冲突雷达与桌面预警**                             | **P0**    | 打通服务端已有 `team_branch_activities` 与本地 `git merge-tree`，提前发现同事/跨机 Agent 改重文件与预合并冲突     |
| **Stage 2** | `TODO-1`            | **人机混合 Commit Trailers 与分组/成员/Agent 过滤图谱**    | **P0**    | 在 Commit Graph 与净变更中清晰识别人类 vs 各 Agent 提交，并按团队分组/成员/来源一键过滤提交树                     |
| **Stage 3** | `TODO-2`            | **基于 Branch Net Diff 的 30 秒 Agent 决策摘要与收件箱**   | **P0**    | 聚合「待验收 Agent 分支 / 碰撞分支 / 我负责的目录变动」，输出一句话改动意图 + 风险面，确认后一键 Quick MR         |
| **Stage 4** | `TODO-4`            | **仓库级 `.yggit.json` 规范声明 + 按分组定向下发 SOP**     | **P1**    | 让仓库根目录轻量配置 + `/admin/groups` 协同工作，任何 Agent 一连 Team MCP 自动对齐该组 Skills、Prompts 与 MR 门禁 |
| **Stage 5** | `TODO-5` & `TODO-6` | **轻量团队多仓库工作区清单 + 跨仓契约 MCP + Deep Linking** | **P1/P2** | 组内一键批量导入关联仓库并支持只读跨仓契约查证；Agent 简报与碰撞通知支持 Deep Link 一点直达现场                   |

---

## 3. 分阶段需求详述

### Stage 1：跨机团队冲突雷达与桌面预警（`TODO-3`）

- **现状基础**：Team Server 数据库已具备 `team_branch_activities` 表及 MCP 工具 `yggit_report_team_branch_activity` / `yggit_get_team_branch_activity`。
- **用户场景与流程**：
  1. **自动轻量心跳上报（仅 Local 连接态）**：当用户切换分支、打开仓库、产生新提交或工作区存在未提交改动时，客户端按防抖间隔静默上报 `{ repoIdentity, branch, machineLabel, touchedPaths }`（仅相对路径清单，**不上传代码正文或密钥**）。
  2. **本地撞车与 `merge-tree` 预检**：打开仓库或后台巡检轮询时，客户端拉取同仓库过去活跃队友（含同一账号在另一台电脑运行的 Agent）的分支与修改路径，结合本地 `git merge-tree`（对远端同名跟踪分支）预判两类风险：
     - **活跃文件重叠（Overlap）**：多人/多 Agent 的未合入路径在同文件相交；
     - **真实三方冲突（Conflict Risk）**：远端协同分支与当前工作基线存在实际合并冲突。
  3. **克制的 UI 呈现与桌面通知**：
     - 状态展示严格遵循多信号归一化公式（只在出现重叠/冲突风险时点亮简洁徽标与 Tooltip，无风险时零视觉噪音）；
     - 桌面端接入 Tauri 系统通知（尊重“仅后台/最小化提醒”开关），点击通知直达当前仓库并高亮涉事分支与重叠文件列表。

### Stage 2：人机混合提交标识与按分组/成员/Agent 过滤（`TODO-1`）

- **标准化 Commit Trailers 注入与解析**：
  1. 约定并支持标准 Git Commit Trailers：
     - `Generated-By`: `yggi` | `claude-code` | `codex` | `cursor` | `human`（等可扩展值）
     - `Agent-Task`: 可选简短任务标识或 Run ID
     - `Co-authored-by`: 常见 Agent/人机协同尾注（自动兼容常见 `Claude <noreply@anthropic.com>` 等既有生态写法）
  2. Yggit 自身发起的 AI Commit、Workdesk 批处理提交、隔离 Worktree 冲突消解与 Quick MR 提交自动按开关/默认策略写入对应 Trailer。
  3. Git 日志解析零额外开销地提取 Trailers，为前端图谱行与详情区提供统一元数据。
- **Commit Graph 可视化与分组/成员过滤**：
  1. 提交节点与 Branch Net Diff 文件摘要展示轻量徽标（使用 `react-icons`，禁止 Emoji），一眼分辨人类提交 vs Yggi/外部 Agent 提交；
  2. 复用提交图谱过滤栏与多分支聚焦，支持按：
     - **来源维度**：全部 / 人类提交 / Agent 提交（含具体 Agent 筛选）；
     - **团队维度（连接 Team Server 时可用）**：按 `/admin/groups` 团队分组或成员筛选其对应邮箱/账号的活跃提交与分支。

### Stage 3：基于 Branch Net Diff 的「30 秒 Agent 决策摘要与收件箱」（`TODO-2`）

- **目标**：人类不再逐条翻 20 个 Agent WIP commit，而是面向“分支最终净结果”在 30 秒内做合并/打回决策。
- **核心能力**：
  1. **30 秒决策摘要卡片**（复用分支总变更面板与 AI 摘要能力）：
     - 自动归纳：一句话变更意图、公共接口/Schema/核心配置影响面、文件增删数、`merge-tree` 冲突预判（含 Stage 1 同事撞车结果）、MR/CI 门禁与检查状态；
  2. **轻量分支收件箱（Branch Inbox）**：
     - 收拢三类最需人类拍板的分支：**Agent 已产出待验收分支**、**触及受保护/我关注目录的分支**、**存在团队撞车或冲突风险的分支**；
     - 选中一条即可直接预览 Branch Net Diff 摘要，确认无误一键拉起 Quick MR。

### Stage 4：仓库级 `.yggit.json` 规范声明 + 按分组定向下发 SOP（`TODO-4`）

- **仓库根目录 `.yggit.json` 规范清单（可选、轻量、可入库）**：
  - 声明结构化只读约束：
    - `protectedPaths`：高风险或受保护目录 glob（触碰即触发高亮提醒与人工强确认）；
    - `requiredMrChecks`：提交 MR 前必须运行的自定义检查门禁键；
    - `teamSpecDocIds`：绑定的 Team `pgvector` 规范文档 ID 列表；
    - `recommendedSkillIds` / `defaultTargetBranch`：推荐自动激活的 SOP Skills 与默认目标主干。
- **按 `/admin/groups` 分组定向下发**：
  - 扩展 `yggit_get_team_governance` 与 `/api/team/bootstrap` 解析：服务端根据当前登录成员所属的 `groupIds`（`team_user_groups`），精准聚合下发适用该小组的 Team Skills（复用已有的 `groupIds` 字段）、分组 Prompts 与分组 MR 门禁规则；
  - 将仓库 `.yggit.json` 与团队分组治理规则在 MCP 返回结果中安全合并（团队强约束优先于仓库可选项），确保无论是内部 Yggi 还是外部 Claude Code / Codex 一接入即遵循同一套 SOP。

### Stage 5：轻量团队多仓库工作区清单 + 跨仓契约 MCP + Deep Linking（`TODO-5` & `TODO-6`）

- **多仓库工作区清单（`TODO-5`）**：
  - 管理员可在 Team Server 为分组或项目维护“关联仓库清单”（仓库远端 URL + 默认基线分支 + 角色说明如 `backend-api` / `frontend-web`）；
  - 新成员登录客户端可一键导入工作区关联仓库到本地 Catalog；
  - 本地与 Team MCP 暴露只读跨仓库检索能力（例如按 API 路径或关键词查关联仓库的最新分支结构或近期合并变更摘要），帮助前后端 Agent 协同防契约漂移。
- **统一 Deep Linking（`TODO-6`）**：
  - 定义跨 Web 与桌面端协议的一致跳转链接（定位仓库标识、Commit SHA、Branch Net Diff、或碰撞文件）；
  - 在 Workdesk 简报、Stage 1 碰撞通知、Stage 3 决策摘要及一键复制分享按钮中使用统一 Deep Link，实现人机与同事之间“点击即现场”的零解释跳转。

---

## 4. 非目标范围（Non-Goals）

- 不自建复杂三方代码手工逐行 Merge 编辑器；
- 不新增独立于 Git 分支的云端 Patch 存储服务或虚拟工作区分支；
- 不实现自动多层 Stacked PR Rebase 状态机；
- 不堆砌 DORA 研发效能图表 BI 大盘，后续如需复盘仅通过 Agent 语义摘要输出；
- 不要求 Edge 纯浏览器模式执行 Stage 1（`merge-tree`/后台心跳）和 Stage 4 中的本机命令门禁。

---

## 5. 验收与工程红线

1. 每个阶段独立实现、独立单测、独立验证（`format:check` + `lint:check` + `typecheck` + `jest` + `build:server` + `build`）；
2. 单文件严格控制 `<= 600–800` 行，超出拆分子组件 / Hook / Tool Helper；
3. 全部用户可见文本与通知接入 `lib/i18n/` 三语支持（`zh` / `cht` / `en`），UI 图标严格使用 `react-icons`，英文代码注释与系统日志；
4. 所有新增团队数据访问复用现有 `user_id` 鉴权与 `sealed` / 路径脱敏边界，绝不引入客户端 `pg` 依赖。
