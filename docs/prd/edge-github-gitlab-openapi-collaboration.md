# Edge & Local GitHub / GitLab 平台协作 OpenAPI 接入 PRD

> 版本：V0.1（需求草案）  
> 日期：2026-12-11  
> 定位：在不依赖本机 `gh` / `glab` CLI 二进制的前提下，基于官方 **GitHub / GitLab OpenAPI** 为 Yggit 提供跨 **Edge（纯浏览器）与 Local（本机）** 一致的 PR / MR、CI/Pipeline 感知与 Issue 协作能力，同时严格内置防封控、配额保护与端侧零存留安全护栏。  
> 相关文档：[Edge-First Issue Diagnosis & Sharing PRD](edge-first-issue-diagnosis-and-sharing.md) · [Remote Group Import](../technical/remote-group-import.md) · [docs/README.md](../README.md)

---

## 1. 问题背景与核心痛点

1. **底层 Git 能力与上层协作平台的断层**
   - 在 Yggit 中，Local 模式直接调用本机原生 `git` CLI，Edge 模式通过 `isomorphic-git` + Web File System Access API / Git Smart HTTP 代理操作仓库；
   - 然而标准 `git` 协议与 `git` CLI 本身只涵盖提交、分支、Diff、Merge 等版本控制操作，**不包含 Pull Request（PR）/ Merge Request（MR）、CI/Pipeline 运行状态、Issue 等平台协作对象**。
2. **Edge 模式无法直接运行本机 CLI 工具**
   - Edge 模式面向纯浏览器与零安装场景（含 Cloud 部署），既没有本地 Shell 与 `node:child_process`，也无法读取用户本机的 `~/.config/gh` 或 `~/.config/glab-cli` 登录态；
   - 此前项目已在 [lib/git/remote-groups.ts](../../lib/git/remote-groups.ts)（GitHub Org / GitLab Group 导入）、[services/git/remote-provider.ts](../../services/git/remote-provider.ts)（GitHub 预览）和 [services/git/projects.ts](../../services/git/projects.ts)（Host Token 授权）中局部接入了平台 REST API，但尚未形成面向日常研发协作（提 PR/MR、查 CI、看 Issue）的系统化平台接口层与 Agent 工具闭环。
3. **直接使用 OpenAPI 的安全与风控敏感性**
   - GitHub 对共享出口 IP 代理、无 Token 高频请求、写操作循环重试有极严格的 Secondary Rate Limit 与 Abuse Detection 机制；
   - 企业自建 GitLab / GitHub Enterprise（GHE）又常常因为未配置浏览器 CORS，导致纯前端直连接口被跨域拦截，需要与公网 `github.com` / `gitlab.com` 做出清晰的网络路由隔离。

---

## 2. 产品目标与 Explicit Non-Goals

### 2.1 核心目标

1. **用 OpenAPI 覆盖 `gh` / `glab` 的核心高频协作能力**
   - 在纯 Edge 模式下仅凭浏览器与 PAT 即可完成分支对应的 **PR/MR 查询与创建**、**CI/Pipeline 状态排查**（以及二期 Issue 读写），无需安装任何本地 CLI。
   - **Local 与 Edge 共用一套平台协作能力模型**：Local 模式默认复用同一套 OpenAPI 抽象及现有 Host Credential（不强制要求用户本机预先安装并登录 `gh` / `glab`），保证双端体验、数据结构与 Agent 工具行为一致。
2. **零妥协的凭证安全与浏览器端隔离**
   - Edge 模式下，PAT 严格留在用户浏览器内存或经 WebCrypto AES-GCM 256 位加密存储于 IndexedDB（[lib/security/edge-vault.ts](../../lib/security/edge-vault.ts)），**永不持久化到 Yggit 服务端，也绝不暴露给 LLM Prompt 或日志**。
3. **Strictly Client-Direct（端侧直连唯一主链路）与企业版同构防封控**
   - 无论个人版、Cloud 版还是未来企业多人集中部署版，Edge 模式下的平台 OpenAPI（含 `api.github.com` 与 `gitlab.com/api/v4`）**一律由用户浏览器直接请求**，**不经过 Yggit 中心服务端代理**，从根源上消除“多人共享服务端出口 IP 触发 GitHub/Cloudflare 封控与服务端单点并发瓶颈”；
   - 通过 `ETag` 条件请求、按需触发（禁止后台全量轮询）、`Retry-After` 熔断锁以及写操作强制人工确认，把触发限流或风控的风险降到最低。
4. **自建企业域名兼容（CORS 优先直连，代理仅作默认关闭的私有兜底）**
   - 企业内网自建 GitLab / GHE 的标准方案为**在企业 GitLab 网关/反向代理配置 CORS 放行 Yggit 域名**，从而让企业内部千人并发同样走浏览器纯直连；
   - 同源 API 代理降级通道**默认关闭**，仅限单机或小团队自托管部署在无法修改 GitLab CORS 配置、且显式加入私有白名单域名时按需开启，Cloud 与大型企业集中部署保持禁用。

### 2.2 Explicit Non-Goals

- **一期不在 Edge 中执行或桥接本机 `gh` / `glab` CLI**：不要求用户安装本地伴随代理程序（Local 模式未来若需按“本地 CLI 优先、OpenAPI 兜底”扩展可在架构层留出适配器口，但不作为一期前提）。
- **不把第三方平台的 PR/MR/Pipeline 状态拉取接入 Workdesk 后台定时全量扫描**：避免在多仓库工作区触发 GitHub Secondary Rate Limit。
- **不做完整网页端替代**：复杂的行级 Code Review 批注线程编辑、分支保护策略后台配置、企业管理员审计面板等不纳入一期范围。
- **不引入服务端集中托管第三方账号 OAuth Token 的多租户存储**（Edge 始终保持客户端零服务端存留原则）。

---

## 3. 架构原则：按场景分层（Git 操作 vs 平台协作）

| 能力域                                                                      | Local 模式                                                | Edge 模式                                                           |
| --------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| **底层 Git 读写**（Log / Diff / Branch / Commit / Fetch / Push / Worktree） | 直接走本机原生 `git` CLI                                  | 走 `isomorphic-git` + 文件句柄 / Git Smart HTTP（`/api/git-proxy`） |
| **平台协作能力**（PR / MR / CI Pipeline / Issue）                           | 复用统一平台 OpenAPI 客户端（读取 Local Host Credential） | 复用统一平台 OpenAPI 客户端（读取 Edge 内存 / WebCrypto Vault PAT） |

---

## 4. 核心用户场景与功能范围

### 4.1 平台自动识别与凭证复用（P0）

1. **宿主机与仓库标识解析**：
   - 根据当前仓库 `remoteUrl` 自动识别所属平台与端点前缀：
     - `github.com` → `https://api.github.com`
     - GitHub Enterprise（自建域名）→ `https://<host>/api/v3`
     - `gitlab.com` / 自建 GitLab（如内网企业域名）→ `https://<origin>/api/v4`
2. **无缝授权与最小权限引导**：
   - Edge 优先复用 [lib/git/edge-auth.ts](../../lib/git/edge-auth.ts) 中同 `origin` 已授权的内存/加密 Vault PAT 及已导入的 `remoteProjects` Token；Local 优先复用 [services/git/projects.ts](../../services/git/projects.ts) 中对应 Host 的已保存凭证。
   - 若尚未配置或返回 `401 Unauthorized` / 权限不足 `403`：
     - Edge 自动唤起授权弹窗（复用 [EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) 交互风格），**明确说明所需最小 Scope**（例如 GitHub 推荐 Fine-grained PAT 仅勾选目标仓库的 `Pull requests: Read & Write`、`Actions: Read`、`Contents: Read`；GitLab 提示 `read_api` / `api`）；
     - 支持“仅本次会话有效（纯内存）”与“加密记住在当前浏览器（WebCrypto Vault）”两种模式。

### 4.2 一期核心协作闭环（P0：PR/MR + CI/Pipeline）

1. **当前分支 PR / MR 状态查询与详情查看**（等价 `gh pr list/view`、`glab mr list/view`）：
   - 支持按源分支（`head` / `source_branch`）、目标分支、状态（`open/opened`、`merged`、`closed`）或关键字查询当前仓库的 PR / MR；
   - 返回核心摘要：编号（`#123` / `!123`）、标题、作者、源/目标分支、状态徽标（Open / Draft / Merged / Conflicting）、是否可合入/冲突标记、流水线汇总状态及原平台直达链接。
2. **快速创建 PR / MR**（等价 `gh pr create`、`glab mr create`）：
   - 当用户点击按钮或向 Agent 指令「帮我把当前分支提一个合入 `master` 的 MR/PR」时：
     - 自动带出当前分支与默认目标分支，结合近期提交记录（及本地可读取到的 diff 摘要）生成可编辑的标题与描述草稿；
     - **写操作必须经过人工二次确认卡片**（展示目标仓库、源分支 → 目标分支、标题、Draft 选项与完整表单预览），用户确认后才真实发起 `POST` 请求，成功后返回可点击的新建 PR/MR 卡片。
3. **CI / Pipeline 状态与失败排查**（等价 `gh run list/view`、`glab ci status/view`）：
   - 支持查询指定分支或提交 SHA 最近关联的 GitHub Actions Workflow Runs 或 GitLab Pipelines；
   - 展示运行状态（`queued` / `running` / `success` / `failed` / `canceled`）、触发分支/提交、失败 Job 名称与原平台日志直达链接，便于 Agent 结合状态向用户给出定位指引。

### 4.3 二期扩展能力（P1：Issue 与轻量评审交互）

1. **Issue 列表与详情读取**：支持在侧栏/Agent 中按状态与标签检索当前仓库 Issue，查看正反上下文与外部链接；
2. **PR / MR 轻量动作与 Issue 创建/评论**：
   - 在人工二次确认门禁下支持对 PR/MR 发表评论、触发 Merge（含 Squash / Delete source branch 选项）以及创建 Issue / 补充评论。

### 4.4 Agent 工具与工作台 UI 集成

1. **Agent 工具接入**：
   - 在 [lib/agent/tools.ts](../../lib/agent/tools.ts) 注册跨模式通用的只读查询工具与受控写工具，例如：
     - `yggit_list_merge_requests` / `yggit_get_merge_request`
     - `yggit_get_pipeline_status`
     - `yggit_create_merge_request`（强制标记写操作审批/确认卡片，不自动直调）
     - 二期：`yggit_list_issues`、`yggit_create_issue`、`yggit_comment_pull_request`
2. **低打扰 UI 联动**：
   - 在分支上下文、最近提交或 Agent 回复卡片中展示紧凑 PR/MR 徽标与流水线状态灯，支持一键跳转外链或唤起创建表单；所有图标严格使用 `react-icons`，文案接入 `lib/i18n/` 全语种。

---

## 5. 防封控、限流与跨域安全规范（强制约束，个人版与企业版同构）

为保证同一套代码同时适用于个人本地、公共 Cloud 与企业千人集中部署，并确保用户账号长期安全，实现阶段必须满足以下 6 条约束：

1. **浏览器端纯直连唯一主链路（公网平台与企业版均不走中心服务代理）**
   - 目标为公网 `github.com`（`api.github.com`）或 `gitlab.com` 时，Edge 浏览器必须**100% 直接向官方 API 域名发起 HTTPS 请求**；
   - **Cloud 构建与多人集中部署环境下彻底禁用任何平台 OpenAPI 服务端代理路由**，严禁通过 Yggit 中心服务器代发外部平台 API 请求，杜绝多人共享服务端出口 IP 触发 GitHub Abuse Detection 或 Cloudflare IP 限流/盾拦截，也防止企业全员并发流量把 Yggit 服务端压成性能瓶颈。
2. **企业自建 GitLab / GHE 的跨域策略（CORS 优先 + 默认关闭的私有兜底）**
   - 现有 `/api/git-proxy`（[lib/git/cors-proxy.ts](../../lib/git/cors-proxy.ts)）保持仅允许 Git Smart HTTP 协议；
   - **企业版推荐标准**：由企业在 GitLab / GHE 反向代理层添加 `Access-Control-Allow-Origin` 白名单放行 Yggit 域名，员工浏览器继续保持端侧直连；
   - **受控兜底开关（默认关闭）**：仅当部署为自托管 `server` 模式（非 Cloud 远程环境）、管理员显式开启 API 代理开关且目标域名命中私有 `YGGIT_GIT_PROXY_ALLOWED_HOSTS` 白名单（禁止包含公网 `github.com` / `gitlab.com`）时，才允许转发非公网域的 `/api/v4/*`、`/api/v3/*` 请求，且严格执行同源 CSRF 校验、SSRF 防护与零凭证日志留存。
   - **Local 单机说明**：开发者运行在本机电脑上的 Local 模式出口本来就是个人本机 IP，不涉及多用户共享 IP 风险，可直接复用同一套 OpenAPI 逻辑读取本机 Host Credential。
3. **`ETag` 条件请求与按需缓存**
   - 对 GitHub 等支持条件请求的只读 `GET` 接口自动附带 `If-None-Match`；命中 `304 Not Modified` 时直接复用客户端内存缓存，**不消耗 API 配额**；
   - 同一仓库同参数短时间内（如 30 秒 TTL）复用内存缓存，避免页面重绘或 Agent 多轮对话重复刷接口。
4. **Rate Limit 熔断锁与 `Retry-After` 退避**
   - 每次响应检查 `x-ratelimit-remaining`、`x-ratelimit-reset` 与 `retry-after`；
   - 一旦遇到 `429` 或限流类 `403`，立即记录该 `origin` 的冷却截止时间并停止后续自动请求，界面以友好多语言提示用户剩余冷却时间（引导补充/更换 PAT），**严禁短时间死循环重试**；
   - 遇到 `401` 时立即标记会话凭证失效并清理对应缓存，防止以错误 Token 连续撞库。
5. **写操作单次幂等与人工确认**
   - 创建 PR/MR、合入、评论类写接口**禁止配置自动重试**，且每次执行必须经过显式按钮点击或审批确认，防止 Agent 失控批量创建垃圾内容导致账号封禁。
6. **凭证脱敏与零泄漏**
   - 请求头中的 `Authorization`、`PRIVATE-TOKEN` 在客户端日志、报错信息、Agent Trace 与上下文脱敏管道中必须被严格掩码替换，不得出现在服务端日志或模型消息上下文中。

---

## 6. 非功能与工程规范要求

1. **模块化与代码体积上限**：新增平台客户端、GitHub/GitLab 适配器、限流熔断器、Agent 工具定义分拆存放，单文件严格控制在 600–800 行以内。
2. **国际化与图标规范**：全部可见文案、确认卡片字段、限流提示、错误码均纳入 `lib/i18n/` 多语言覆盖；全部 UI 图标使用 `react-icons`，不使用原生 Emoji。
3. **测试隔离规范**：所有单元测试与 E2E 测试必须通过 Mock HTTP 响应或本地桩服务验证，**严禁在自动化测试中向真实公网 GitHub / GitLab API 发起写请求或消耗真实账号配额**。

---

## 7. 验收标准

1. **Edge 纯浏览器闭环**：在纯 Edge 模式（无需启动 Local Node、无需安装 `gh`/`glab`）下配置个人 PAT 后，可成功列出当前 GitHub 或 GitLab 仓库分支关联的 PR/MR、查看最新 CI/Pipeline 状态，并在人工确认后成功创建一个新 PR/MR。
2. **Local 模式无缝复用**：在 Local 模式下调用相同 Agent 指令或 UI 入口，可直接复用 Local Host Credential 完成同样的 PR/MR 与 Pipeline 协作，无需切换模式。
3. **端侧直连与代理隔离校验**：抓包/测试验证公网 `github.com` 与 `gitlab.com` 请求均由浏览器直连对应官方 API 域名，不经过 Yggit API 代理；Cloud 部署下服务端 API 代理处于关闭状态，自建域名未显式开启代理或不在白名单内时返回明确提示并指引配置 CORS。
4. **防封护栏验证**：
   - Mock 返回 `429` / `x-ratelimit-remaining: 0` 时，客户端立即进入冷却熔断，不再连续重试，并显示多语言倒计时提示；
   - Mock 返回 `304 Not Modified`（匹配 `ETag`）时，正常从缓存返回最新结构数据；
   - 创建 PR/MR 等写操作在不点击确认卡片的情况下绝不会实际发出 `POST` 请求；
   - 全流程日志、Agent 上下文与错误信息中不包含明文 PAT。
5. **工程质量门禁**：全量 `pnpm ok:ci` 通过（含格式、Lint、TypeScript、Jest 与构建）。
