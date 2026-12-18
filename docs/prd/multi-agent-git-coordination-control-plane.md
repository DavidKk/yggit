# 外部编码 Agent 单向只读诊断赋能（M1）需求文档 PRD

> 版本：V1.1（精简收敛版：单向只读先行，边用边验证）  
> 日期：2026-12-16  
> 定位：不让 Yggit 去控制或拦截外部 Agent，而是将 Yggit **现有的本地 Git 拓扑、多 Worktree 现场、冲突预演与 Workdesk 体检能力** 通过标准只读 MCP Server 暴露出来，让外部编码 Agent（Claude Code / Cursor / Codex / Antigravity 等）主动查询、快速知晓潜在问题并自行避让。  
> 关联文档：[Workdesk 虚拟研发同事 PRD](yggit-workdesk-virtual-teammate.md) · [Workdesk 纯 Agent 智能关注任务 PRD](workdesk-semantic-agent-watch-presets.md) · [分支总变更与双分支净对比 PRD](branch-overall-diff-and-comparison.md) · [技术架构文档](../technical/multi-agent-git-coordination-control-plane.md)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 背景与收敛策略：为什么先做「纯单向只读」

当研发在本机开多个 `git worktree` 让多个编码 Agent 并行写功能时，每个 Agent 默认只能看到自己目录里的代码，不知道主干刚合入了什么、其他兄弟 Worktree 正在改哪些文件、自己的分支合过去会不会冲突，也看不到 Yggit Workdesk 已经扫出来的风险。

与其一步到位做一套沉重的“双向控制塔台（租约登记、消息信箱、Git Hook 拦截）”，**第一阶段（M1）采取最克制、零心智负担的「单向只读拉取」策略**：

1. **Yggit 不控制、不拦截 Agent**：不接管仓库 Git Hooks、不要求登记任务边界、不建未读消息队列，保持现有开发习惯零摩擦。
2. **最大化复用现有能力（85%+ 现成代码）**：Yggit 内部已经具备多 Worktree 扫描、`git merge-tree` 冲突预演、隐性符号/依赖断链分析与 Workdesk 12 项体检规则；M1 只需把这层诊断结果包装成标准只读 MCP 工具供外部 Agent 随查随用。
3. **边跑边摸索真痛点**：先在真实多 Agent 开发中跑起来，观察外部 Agent 查完情报后能自己消化多少问题、还缺哪些关键信息，再决定后续要不要逐步补充进阶能力。

---

## 2. M1 核心功能范围（极简三件套）

### 2.1 本地只读诊断 MCP Server（`/api/mcp`，4 个核心查询工具）

外部编码 Agent 只需传入自己当前所在的工作区路径（哪怕是某个子 Worktree 路径，Yggit 自动关联整个主仓库与同仓所有兄弟 Worktree），即可调用以下 4 个**纯只读**工具：

| MCP 工具名称                                                 | 解决编码 Agent 的什么盲区                                                                  | 返回的核心高信号内容                                                                                                                                                                            |
| :----------------------------------------------------------- | :----------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`yggit_get_peer_activity`**<br>（看同伴现场）              | “其他兄弟 Worktree / 活跃分支现在正在改哪些文件？我会不会跟它们撞车？”                     | 同仓库下所有其他本地 Worktree 的分支名、未提交脏文件列表（`dirtyFiles`）、已提交未合入的净变更文件列表及最近提交标题；标注与当前工作区**正在重叠修改的文件**                                    |
| **`yggit_predict_conflicts`**<br>（测冲突与隐性断链）        | “我当前分支跟 `main` 或其他活跃分支合起来会不会冲突？上游有没有删掉我刚调用的函数/依赖？”  | 在内存中对默认主干（及同仓活跃 Worktree 分支）跑 `git merge-tree --write-tree` 预演：返回预计发生文本冲突的文件列表，以及主干/同伴**已删除但我方新增引用的导出符号或依赖包**                    |
| **`yggit_get_repo_diagnostics`**<br>（读 Workdesk 体检隐患） | “我当前工作区和分支有没有漏掉的工程隐患（密钥、大小写、落后基线、回滚风险、CI/MR 问题）？” | 汇总 Yggit 现成检测结果：未提交/待推送改动中的敏感信息提示（已脱敏）、macOS 大小写路径冲突、分支相对主干 `ahead/behind` 与污染检查、现存 Workdesk 待办风险项（及已授权下的关联 MR/CI 状态摘要） |
| **`yggit_get_recent_merges`**<br>（看主干近期脉络）          | “主干最近刚合入了哪些功能？有没有刚发生过 Revert 回滚影响我的基线？”                       | 默认主干近期的合并记录、近期 `Revert` 提交提醒及各活跃模块变更热度摘要                                                                                                                          |

### 2.2 设置页「外部 Agent MCP 接入」轻量卡片

不改动现有 Workdesk 看板和 Git 世界树主界面，仅在设置页（MCP 设置区）提供极简接入引导：

1. **服务地址与状态展示**：显示当前本地 Yggit MCP 诊断端点（如 `http://127.0.0.1:9009/api/mcp`，桌面端自动适配当前本地服务端口）。
2. **双层零污染自动下发（协议直出 + 本机全局目录一键下发）**：
   - **协议层直出**：在 `/api/mcp` 的 `initialize` 握手中直接返回 `instructions` 调用指引与 `prompts/list`（`yggit-precommit-check`），支持协议级指引的客户端连上 MCP 即自动获知调用规范；
   - **本机全局目录一键下发/卸载**：自动探测本机编码 Agent 全局目录（`~/.agents/skills/`、Claude Code `~/.claude/`、Cursor `~/.cursor/`、Codex `~/.codex/`、Antigravity `~/.gemini/config/`），支持一键下发/更新/移除 `yggit-diagnostics/SKILL.md` 并可选无损同步注册各 Agent 的全局 MCP 配置（零业务 Git 仓库污染），同时保留手动复制 JSON / `SKILL.md` 入口。

### 2.3 M1 严格边界（Explicit Non-Goals）

1. **100% 纯只读，零 Git 写操作**：不通过 `/api/mcp` 暴露任何 commit、push、checkout、reset、删分支或改配置的写工具，彻底杜绝外部 Agent 误调导致破坏。
2. **零新数据库与零仓库污染**：不新建租约存储、不写 `.yggit` 目录、不改 Commit Message、不碰仓库 `.husky` / Git Hooks。
3. **默认仅限本机安全访问**：M1 默认仅响应本机环回地址（`127.0.0.1` / `::1`）请求；纯浏览器 Edge 部署模式下关闭该接口。
4. **不大改现有工作台 UI**：不在 Workdesk 或分支面板堆砌新的复杂审批流，研发侧保持现有熟悉的界面。

---

## 3. 验收标准与后续探索留白

### 3.1 M1 验收标准

1. 外部编码 Agent（如 Claude Code / Antigravity）粘贴配置后可零依赖连上本地 Yggit `/api/mcp` 并列出上述 4 个只读工具。
2. 在同一仓库开启 2~3 个本地 Worktree 分别修改重叠文件或构造模拟冲突时，在任一子 Worktree 调用 `yggit_get_peer_activity` 与 `yggit_predict_conflicts` 均能准确识别兄弟 Worktree 的重叠文件与预计冲突文件，且全程不改变任何工作区的分支或暂存状态。
3. 仓库 `git status` 与 `git log` 保持 100% 干净无任何新增痕迹，单次诊断查询耗时 `< 300ms`、**0 LLM Token 消耗**。

### 3.2 后续按实际体验再决定是否演进的方向（暂不开发）

待 M1 在日常多 Agent 开发中充分使用验证后，再根据真实痛点按需评估是否引入：

- **桌面端辅助视角**：如在「分支总变更」中按公共影响文件分组高亮，方便人类更快扫视 CR；
- **主动提醒或软护栏**：仅当观察到外部 Agent 经常“忘记主动查 MCP”时，再评估是否需要轻量提醒机制；
- **跨机器查询支持**：当后续扩展到多台开发机并行时，再评估开放带 Token 鉴权的局域网 MCP 查询与跨机分支对比。
