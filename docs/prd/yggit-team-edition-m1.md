# Yggit Team 版（M1：纯无头轻量 Team Server、`PostgreSQL + pgvector` 与客户端解锁 `/admin`）需求文档 PRD

> 版本：V1.2（最终拍板方案 A：Team Server 100% 纯 API 无头服务 + `/admin` 内置于客户端按角色解锁 + `PostgreSQL + pgvector`）  
> 日期：2026-12-17  
> 关联文档：[企业版总体愿景 PRD](yggit-enterprise-edition.md) · [Auth & RBAC 技术设计](../technical/auth-rbac-and-proxy-isolation.md) · [Git 平台个人授权管理 PRD](git-platform-auth-management.md) · [快速 MR 与冲突消解 PRD](quick-agent-mr-and-conflict-workflow.md) · [docs/README.md](../README.md)

---

## 1. 核心架构拍板结论（方案 A）

为了将服务端部署成本、磁盘占用与维护复杂度降到极致，同时提供统一的客户端交互体验，Team 版 M1 确立以下终极形态：

1. **Team Server = 100% 纯无头轻量 API 服务（Headless Node Service，零网页 UI、零 Next.js）**：
   - Team Server **彻底不承载任何前端页面**（不跑 Next.js、React、Monaco、ONNX 本地推理或 Sharp 图像库），打包后体积仅 **`~2–3 MB`**（纯 Node HTTP 服务 + 轻量 `pg` 驱动），内存占用仅 `30~50 MB`，`< 100ms` 秒级冷启动；
   - 由于体积仅数 MB，**三种极简部署方式天然全部打通**：
     1. **直接 Node 单包裸跑**：`DATABASE_URL=postgres://... node yggit-team-server.mjs`；
     2. **轻量 NPM CLI 启动**：`npx @yggit/team-server`（无任何前端重依赖）；
     3. **Docker 一键编排**：`docker-compose.team.yml`（`yggit-team-server` + `pgvector/pgvector:pg17`）。
2. **`/admin` 团队管理后台全部内置于 Client 端，按登录角色自动解锁**：
   - 全团队（管理员与研发）统一使用 **Yggit Client（主力为十几 MB 的 Tauri 桌面 App，支持签名自动更新）** 连接中心 Team Server；
   - **普通成员（`developer` / `viewer`）登录后**：客户端自动进入「团队受管模式」，隐藏个人模型 Key 与规则编辑入口，直接复用团队统一 AI 模型、团队免配 GitHub/GitLab OAuth 与团队规范；
   - **管理员（`admin`）登录后**：客户端内自动解锁 **「团队管理（`/admin`）」** 入口，直接在客户端界面管理团队成员、模型网关、OAuth 应用、团队知识向量库与 MR 检测门禁（所有管理 API 在服务端强制校验 `team:manage` 权限）。
3. **存储与动态向量库一步到位采用 `PostgreSQL + pgvector`（仅 Team Server 连接，Client 零 DB 依赖）**：
   - 一个 Postgres 实例同时解决 **多人多 Agent 高并发异步读写** + **`user_id` 严格多租户隔离** + **`pgvector` HNSW 动态向量检索与全文混合召回**（无需额外运维 Milvus / Qdrant）；
   - Client 端自身绝不打包 `pg` 驱动，单机不连 Team Server 时即作为零外部依赖的普通个人版运行。

---

## 2. 端到端用户体验流程

### 2.1 管理员：部署与首次安全初始化（Day-0 Bootstrap）

1. **启动服务**：管理员通过 Docker、Node 单文件或 `npx` 启动 Team Server 并连接 `PostgreSQL + pgvector`（服务启动时自动建表并开启 `vector` 扩展）。
2. **防抢注首次激活**：
   - 若数据库尚无管理员且未通过环境变量预设账号，Team Server 在终端控制台打印一次性 **`Bootstrap Setup Token`**；
   - 管理员打开自己的 Yggit 客户端 -> 点击「连接团队服务」输入服务器地址（如 `http://192.168.1.10:9009`）-> 客户端自动识别服务处于待初始化状态，弹出 **「初始化团队管理员」** 向导，输入 `Setup Token` 与管理员账号密码即可完成激活（一次性 Token 立即作废，彻底杜绝内网/公网被路人抢注）。
3. **客户端内配置团队资产（`/admin` 五大面板，采用二级路径 `/admin/<section>` 与列表/新增编辑分卡规范）**：
   - **成员管理（`/admin/users`）**：添加/编辑成员角色（`admin` / `developer` / `viewer`）、分配所属团队分组、按分组筛选人员、禁用离职账号与配置公司 SSO；
   - **分组管理（`/admin/groups`）**：按职能或业务线创建/编辑团队人员分组（支持一人多组、双向维护组内成员），作为后续按分组定向下发 SOP / Skills 与图谱按组过滤的组织底座；
   - **团队 AI 与向量模型网关（`/admin/models`）**：配置主力对话模型、专职 Agent 模型与 **`/v1/embeddings` 向量模型**（排除浏览器端侧模型，上游 API Key 在服务端 AES-256-GCM 密封入库，永不下发客户端）；
   - **团队 Git 平台免配授权（`/admin/oauth`）**：配置一次 GitHub / GitLab / 内网自建 GitLab 的 OAuth `Client ID`（及可选加密 `Client Secret`），全员立即可在客户端一键点击授权各自账号，永久免填 `Client ID`；
   - **团队规范、向量知识库与 MR 门禁（`/admin/governance`）**：发布团队统一 Skills、必选本地防呆守卫（敏感密钥拦截、大小写冲突检测）、MR 4 阶段自定义检测规则，以及上传团队架构规范切片入库 `pgvector`。

---

### 2.2 团队成员：零配置连接与外部 Agent 协同

1. **桌面客户端一键入队**：
   - 成员打开同一个 Yggit 桌面 App -> 输入团队服务地址并登录：
     - **本地极致性能保留**：Git 图谱、代码对比、单行暂存、本地多 `worktree` 继续走本机高速原生系统 `git`；
     - **团队大脑自动接管**：AI 对话、提交摘要生成、快速 MR 内容生成、冲突记忆语义召回、团队 OAuth `Client ID` 与 MR 检测门禁全部自动走中心 Team Server；
     - **随时无损解绑**：断开团队连接即刻恢复为普通个人独立版。
2. **本机外部编码 Agent（Claude Code / Cursor / Codex / Antigravity）直连团队大脑**：
   - 成员在客户端个人页生成个人访问令牌（`yggit_pat_*`），并可直接通过客户端现有的「全局 Agent 分发」能力，将带 `Authorization: Bearer yggit_pat_*` 的 `http(s)://<team-server>/api/mcp` 一键写入本机各个外部 Agent 配置中，跨机器共享团队冲突预判、历史解冲记忆与专职 Agent 服务。

---

## 3. `PostgreSQL + pgvector` 核心数据与向量能力

1. **按 `user_id` 严格隔离的个人资产**：
   - 个人 Agent 会话线程、运行状态与审计日志；
   - 个人绑定的 GitHub / GitLab 加密凭证（A 成员绝不可见或冒用 B 成员凭证）；
   - 个人签发的 `yggit_pat_*` 接入令牌（仅存 SHA-256 哈希）。
2. **全团队复利的三大 `pgvector` 混合检索表（HNSW 向量 + 全文检索同 SQL 融合）**：
   - **`team_episodic_memories`（冲突消解与排障记忆库）**：沉淀复杂冲突解法与踩坑记录，跨成员遇到相似模块冲突时按语义自动召回；
   - **`team_mr_knowledge`（历史 MR / 核心变更语义库）**：归档团队 MR 净改动摘要向量，辅助新 MR 撰写与跨分支碰撞识别；
   - **`team_knowledge_chunks`（团队长篇架构规范切片库）**：按当前改动动态语义召回相关规范条款，避免全量塞爆 Prompt。

---

## 4. 验收标准（Acceptance Criteria）

- [x] **极致轻量无头打包**：`pnpm build:server` 产出的 Team Server 纯后端运行包不含 Next.js、React、Monaco、ONNX/Transformers 与 Sharp，产物目录体积控制在数 MB 级别，支持 `node` 直接裸跑与 Docker 启动；`pnpm build:app` 桌面安装包不含 `pg` 驱动。
- [x] **安全冷启动与客户端 `/admin` 解锁**：空库启动生成一次性 `Setup Token`，可在客户端完成首个管理员激活；`admin` 登录客户端可见并操作完整 `/admin` 五大模块（含成员管理与分组管理 `/admin/groups`），`developer` / `viewer` 登录不可见且直调 `/api/admin/*` 均返回 `403`。
- [x] **`PostgreSQL + pgvector` 多租户与混合检索闭环**：多成员会话与凭证按 `user_id` 严格隔离；三类 `pgvector` 知识表支持向量 + 全文混合召回（未配置 Embedding 模型时平滑降级为全文 + 路径匹配）。
- [x] **客户端受管与免配体验**：成员客户端绑定 Team Server 后自动隐藏个人模型/规则编辑页，直接享用团队 AI 模型、一键免填 OAuth 授权与外部 Agent `yggit_pat_*` 一键分发；解绑后恢复个人模式。
- [x] **工程门禁**：单文件不超过 `600–800` 行，英文注释与日志，UI 文案与 Toast 完整接入 `lib/i18n/`，图标严格使用 `react-icons`，通过 `pnpm typecheck`、ESLint 与单元测试。

---

## 5. 后续迭代 TODO 清单（M2+：聚焦「人能懂 Agent」与「Agent 工具 & SOP 规范」）

> 演进原则：围绕 **人类可观测与快速决策（人懂 Agent）** + **跨机器/跨模型统一工具链与门禁（Agent 工具与 SOP）** 逐项推进；以前依赖纯人肉硬啃、如今已被 Agent + 原生多 Worktree 替代的传统重功能坚决不做。

### 5.1 待办事项（按优先级推进）

- [ ] **TODO-1（P0 · 人懂 Agent）人机混合提交标识与按分组/成员/Agent 过滤图谱**
  - 标准化 Commit Trailers（如 `Generated-By`、`Agent-Task`、`Co-authored-by`），在 AI Commit 与 Specialist 冲突消解/MR 流程自动注入；
  - 在 Commit Graph 与分支总变更（Branch Net Diff）用轻量徽标区分「人类提交」与「不同 Agent 提交」；
  - 联动「多分支只看聚焦」与「团队分组（`team_groups`）」，支持按某个团队分组、成员或 Agent 过滤/高亮提交树。
- [ ] **TODO-2（P0 · 人懂 Agent）基于 Branch Net Diff 的「30 秒 Agent 决策摘要与待验收收件箱」**
  - 在分支总变更之上生成面向拍板的结构化影响摘要（一句话改动意图、公共契约/高风险破坏面、`merge-tree` 冲突预判、CI/MR 检查结果）；
  - 提供轻量关注列表（Branch Inbox）：收拢「Agent 已跑完待人类验收的分支」、「触碰我负责目录的分支」、「与我当前分支存在潜在冲突的分支」，看完一键触发 Quick MR。
- [ ] **TODO-3（P0 · 人机防撞车）跨机团队冲突雷达接入客户端通知与图谱高亮**
  - 将 Team Server 已落地的 `team_branch_activities`（`yggit_report_team_branch_activity` / `yggit_get_team_branch_activity`）与本地 `git merge-tree` 静默预检、Tauri 桌面系统通知打通；
  - 当同事或另一台机器的并行 Agent 正在修改同一核心文件或产生预合并冲突时，桌面通知提前预警，点击直接聚焦双分支与冲突文件。
- [ ] **TODO-4（P1 · Agent 工具与 SOP）仓库级 `.yggit.json` 规范声明 + 按团队分组定向下发 SOP**
  - 支持在仓库根目录放置轻量 `.yggit.json`（声明受保护高风险目录、必选 MR 检查阶段、关联的 `pgvector` 架构规范 `docId`、推荐 Skills/Watch 规则）；
  - 结合 `/admin/groups` 团队分组，支持按分组（如前端组、基础架构组）向 `yggit_get_team_governance` 定向下发专属 Skills、Prompts 与 MR 门禁，让任意接入仓库的外部 Agent 自动对齐团队 SOP。
- [ ] **TODO-5（P1 · Agent 工具与 SOP）轻量团队多仓库工作区清单 + 跨仓库契约感知 MCP 工具**
  - 支持按项目/分组定义关联仓库集合（URL + 默认基线分支），新人客户端一键批量导入 Catalog；
  - 为本地与 Team MCP 提供只读跨仓库契约检索工具，辅助前端/下游 Agent 自动核对关联仓库近期接口或 Schema 变更，防止多仓库契约漂移。
- [ ] **TODO-6（P2 · 协作锚点）Deep Linking 统一深度链接**
  - 支持生成指向特定仓库、分支总变更、Commit 或冲突现场的统一链接，方便 Agent 在简报中输出可点击跳转锚点，或成员在 IM 群一键分享问题现场。

### 5.2 明确不做的传统重包袱（Non-Goals）

- **不自建重型可视化三方手解 Merge Editor**：冲突处理主力交由隔离 Worktree + Conflict Specialist Agent（4 视角 Net Diff + `pgvector` 历史记忆），人类聚焦审核净变更与决策摘要。
- **不做 Cloud Patches（云端补丁托管）与 Virtual Branches（单工作区虚拟分支）**：坚持原生多 Git Worktree 物理隔离与标准分支 Net Diff / Quick MR，避免破坏并行 Agent 的文件系统与终端上下文。
- **不在客户端维护重型 Stacked PR 自动 Rebase 状态机**：拆单与基线更新冲突统一交由 Quick MR / Specialist Agent 在隔离 Worktree 按需执行。
- **不复刻完整 PR 行内评论社区、重度 DORA BI 图表大盘、Git-SVN 与浮动许可服务器**。
