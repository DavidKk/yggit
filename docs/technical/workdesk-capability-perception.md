# 工作台模块态势感知与跨仓 AI 业务能力聚合技术架构

> 版本：V1.1  
> 日期：2026-12-31  
> 状态：技术设计定稿（Squarified Treemap + Agent 语义命名与关键改动提炼）  
> 关联 PRD：[工作台模块态势感知与跨仓 AI 业务能力聚合 PRD](../prd/workdesk-capability-perception.md) · [跨端态势工作台 PRD](../prd/cross-device-pulse-workdesk.md)  
> 架构约束：严格遵守 `AGENTS.md`（单文件 `<= 600–800` 行、`lib/i18n/` 全量国际化、纯 `react-icons`、禁止在 `lib/agent/` 或 `services/agent/` 中使用正则/关键词匹配用户意图）。

---

## 1. 总体分层架构

系统将**高频变动的 Git 提交/分支事实计算**与**低频变动的跨项目业务语义归类**彻底解耦为两层流水线：

```mermaid
flowchart TD
  A["Git 快照与分支变更输入 (GitLogView + CommitChanges)"] --> B["L0 通用模块提取引擎 (纯 TS 确定性代码)"]
  B --> C["候选模块指纹表 (L0 ModuleUnit: 文件量/并发分支/同改/主干vs在途/敏感清单)"]
  C --> D{"L1 业务能力映射是否开启?"}
  D -- "未开启 (默认 0 Token)" --> E["通用模块态势透视面板 (原地展开分支与文件 Diff)"]
  D -- "已开启" --> F["读取持久化 CapabilityMapV1 (glob / moduleKey 映射)"]
  F --> G["纯程序毫秒级聚合为跨仓 BusinessCapability 视图"]
  F --> H{"存在未归类新模块?"}
  H -- "绑定本地小模型 (local_free)" --> I["空闲防抢占调度器 (无前台 Agent 运行时静默增量归类)"]
  H -- "绑定云端大模型 (cloud_metered)" --> J["UI 被动提示徽标 (用户手动点击确认后增量归类)"]
  I --> K["封闭编号集 #1..#N 结构化 JSON 推理"]
  J --> K
  K --> F
```

---

## 2. L0 通用模块确定性提取引擎（`lib/workdesk/module-perception.ts`）

L0 完全运行在纯 TypeScript 中（无 Node/DOM 强耦合，Local 与 Edge 双端同构），不依赖任何硬编码公司业务词典。

### 2.1 四级自适应模块边界与垂直切片合流算法

给定仓库近期抽样提交与活跃分支触达的文件路径集合 $P = \{p_1, p_2, \dots, p_k\}$：

1. **Stage 1 — 物理清单与显式边界识别（Manifest Anchor）**
   - 扫描文件集合或已知目录缓存中出现的清单文件（`package.json`、`go.mod`、`Cargo.toml`、`pyproject.toml`、`pom.xml`、`build.gradle`、`composer.json`）；若子目录 $d$（非仓库根）包含清单文件，则 $d$ 锁定为物理子模块边界（如 `packages/theme-editor`、`crates/core`）。
2. **Stage 2 — 全局入口容器穿透、动态路由段剥离与镜像前缀消解（防 `app` / `api` 吞噬全仓）**
   - **水平技术容器词表（不可单独作为模块终点）**：
     - 源码与分层壳：`src`、`lib`、`pkg`、`internal`、`source`、`server`、`client`、`components`、`hooks`、`services`、`views`、`controllers`、`handlers`、`models`、`store`、`stores`、`__tests__`、`tests`、`test`、`spec`。
     - 全局路由与入口壳：`app`、`pages`、`routes`、`router`、`api`、`cmd`、`entrypoints`、`v1`、`v2`、`v3`。
   - **框架路由语法段自动穿透**：
     - 跳过括号分组段 `/^\(.+\)$/`（如 `(workspace)`、`(marketing)`）与动态参数段 `/^\[.+\]$/`（如 `[locale]`、`[...slug]`、`[[...slug]]`）。
   - **镜像路由模式壳消解（Mirror-Prefix Folding）**：
     - 若路由树下某一级前缀目录 $m$（如 `app/(workspace)/local/{git,workdesk,settings}` 中的 `local`）的子目录集合是其父级兄弟目录集合（`{git,workdesk,settings,...}`）的子集，自动识别 $m$ 为路由修饰前缀并继续向下穿透至真实特性名（`workdesk` / `git`）。
   - **入口根级外壳隔离**：
     - 直接挂在 `app/` 或 `pages/` 根下的全局布局/样式文件（如 `app/layout.tsx`、`app/globals.css`）单独归入 `app-shell`，既不重现笼统的 `app` 桶，也不淹没子路由业务模块。
3. **Stage 3 — 单链零熵前缀压缩与同仓垂直特性合流（Trie Folding & Vertical Slice Merging）**
   - **单链零熵前缀折叠**：将仓库内路径构建为轻量前缀树（Trie）。若某目录节点 $u$ 仅包含 1 个子目录节点 $v$ 且 $u$ 下无直接源码文件（例如 `main -> java -> com -> acme -> ...`），自动沿单链向下压缩，直至遇到**首个分叉度 $\ge 2$ 或包含直接业务源码文件的语义目录节点**（如 `billing`、`order`），单链折叠最大深度上限设为 `4` 层。
   - **同仓跨水平层垂直合流**：以 `yggit` 仓库自身为例：
     - `app/(workspace)/local/workdesk/page.tsx` $\rightarrow$ 穿透 `app`、`(workspace)`、`local` $\rightarrow$ 候选特性 `workdesk`
     - `components/workdesk/WorkdeskBoard.tsx` $\rightarrow$ 穿透 `components` $\rightarrow$ 候选特性 `workdesk`
     - `lib/workdesk/task-filter.ts` $\rightarrow$ 穿透 `lib` $\rightarrow$ 候选特性 `workdesk`
     - `__tests__/lib/workdesk/cluster.spec.ts` $\rightarrow$ 穿透 `__tests__`、`lib` $\rightarrow$ 候选特性 `workdesk`
     - 同一仓库内剥离水平技术壳后落入同一特性键 `workdesk` 的改动，**自动合并为单一垂直功能模块 `workdesk`**（避免一个功能拆成 `app`、`components/workdesk`、`lib/workdesk` 三四行碎片），展开明细时完整展示各技术层的真实文件路径。
4. **Stage 4 — 通用敏感工程产物分类（Universal Artifact Signals）**
   - 仅基于全行业通用文件名/后缀做确定性标记（命中才生成标签）：
     - `dependency_build`：`package.json`、`pnpm-lock.yaml`、`go.mod`、`Cargo.toml`、`pyproject.toml`、`Dockerfile`、`.github/workflows/**`、`.gitlab-ci.yml`、`Makefile`、`next.config.*`、`tsconfig.json`。
     - `contract_schema`：`*.proto`、`*openapi*.{json,yaml,yml}`、`*swagger*.{json,yaml,yml}`、`*.graphql`、`schema.prisma`、`migrations/**`、`*.sql`。

### 2.2 四维模块态势数据结构

```ts
export type ModuleArtifactTag = 'dependency_build' | 'contract_schema'

export interface PerceivedModuleBranchTouch {
  branchName: string
  isPrimary: boolean
  health: 'polluted' | 'collision' | 'diverged' | 'healthy'
  touchedFilesCount: number
  lastAuthor: string
  lastDate: string
  tipHash: string
  ticketOrIssueId?: string
}

export interface PerceivedRepoModule {
  /** Stable deterministic key: `${repoKey}::${moduleKey}` */
  id: string
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
  /** Extracted semantic module path, e.g. `theme`, `packages/editor`, `billing` */
  moduleKey: string
  /** Distinct touched files across sampled trunk + active branches */
  totalFilesCount: number
  /** Files already landed on primary trunk branch */
  trunkFilesCount: number
  /** Files currently modified on unmerged active branches */
  inFlightFilesCount: number
  /** Branches touching this module */
  branches: PerceivedModuleBranchTouch[]
  /** Overlapping files concurrently modified by >= 2 active streams */
  overlappingFiles: string[]
  /** Universal artifact tags (empty for regular code changes) */
  artifactTags: ModuleArtifactTag[]
  /** Top representative file paths for inline drill-down & Diff jump */
  sampleFiles: Array<{
    path: string
    commitHash: string
    onTrunk: boolean
    isOverlapping: boolean
  }>
  lastUpdatedAt: string
}
```

### 2.3 L0 通用跨仓弱关联规则

在未开启 L1 AI 映射时，跨仓全局总览仅通过两条 **100% 确定性通用锚点** 建立关联提示（否则保持独立模块行）：

1. **同名活跃特性分支**：两个仓库存在相同的非主干/非环境分支名（如 `feat/oauth-pkce`）；
2. **共享单号引用**：提取到相同的标准 Issue / Ticket 标识（`ABC-123` 或同组织 `#123`）。

---

## 3. L1 模型门禁、分流策略与封闭编号业务能力映射

### 3.1 模型可用性与计费层级判定（`lib/workdesk/capability-model-gate.ts`）

直接复用 `useAgent()` / `useAgentProfiles` 中的 `AgentModelProfile[]`，按端点与 Provider 精确划分为三态：

```ts
export type CapabilityModelTier = 'unavailable' | 'local_free' | 'cloud_metered'

export interface CapabilityModelCandidate {
  profileId: string
  profileName: string
  provider: string
  model: string
  tier: Exclude<CapabilityModelTier, 'unavailable'>
}
```

- **`local_free`（本地/端侧免费算力，默认允许后台空闲自动增量维护）**：
  1. `provider === 'browser-ai'`（Chrome 内置 Gemini Nano）或 `provider === 'browser-local'`（Transformers.js WebGPU/WASM 本地小模型，已完成缓存就绪）；
  2. `provider === 'ollama'` 或 `baseUrl` 指向回环地址（`localhost` / `127.0.0.1` / `[::1]`）的本地推理服务（Ollama / LM Studio / llama.cpp）。
- **`cloud_metered`（云端 API / 订阅额度模型，默认仅手动触发更新）**：
  - OpenAI、Anthropic、Google Cloud/Gemini API、Vercel AI Gateway、Team Server LLM Gateway、CLI 订阅模型（Claude Code / Codex / Gemini CLI 等），且满足 `Boolean(config.apiKey || config.hasApiKey || isTeamManaged || isCliRunner)`。
- **`unavailable`（硬拦截，禁止开启）**：
  - 当前没有任何 `enabled !== false` 且凭证/运行时就绪的模型档案。UI 弹出前置拦截引导并跳转模型连接配置。

### 3.2 封闭编号集提示协议（适配 `0.8B~7B` 小模型，零路径幻觉）

为确保端侧小模型与 Flash-Lite 级模型均能达到近 100% 结构准确率，**严禁让模型输出文件路径或 `glob` 表达式**：

1. **程序构造紧凑编号输入（`< 3.5 KB`，附带近期提交摘要与代表性文件名，绝不上传源码正文）**：
   ```json
   {
     "locale": "zh-CN",
     "existingCapabilities": [{ "id": "cap_theme", "name": "主题装修与渲染" }],
     "candidates": [
       {
         "idx": 1,
         "repo": "admin",
         "module": "theme",
         "subjects": ["feat(theme): 新增 AI 创建主题配置校验", "fix(theme): 修复草稿发布并发锁"],
         "files": ["ai_theme.go", "theme_rpc.go"]
       },
       {
         "idx": 2,
         "repo": "front",
         "module": "packages/theme-sline-editor",
         "subjects": ["feat(editor): 支持画布区块实时预览同步"],
         "files": ["Canvas.tsx"]
       }
     ]
   }
   ```
2. **模型一次性输出「人类可读业务能力名 + 职责定位 + 关键改动摘要 + 编号归组」JSON**：
   ```json
   {
     "groups": [
       {
         "id": "cap_theme",
         "name": "主题装修与实时编辑器",
         "domainDesc": "负责独立站主题配置管理、草稿发布与可视化画布渲染",
         "changeSummary": "新增 AI 创建主题配置校验与画布实时预览同步，并修复草稿并发锁",
         "highlights": ["AI 主题校验", "画布实时同步", "草稿并发锁"],
         "memberIdx": [1, 2]
       }
     ]
   }
   ```
3. **程序端确定性回绑与校验**：
   - 程序按 `idx -> `${repoKey}::${moduleKey}`` 精确回填绑定关系；
   - 越界或遗漏的 `idx` 自动安全回退为独立模块，绝不丢失任何改动数据；
   - 用户手动调整过归属的 `lockedModuleIds` 在请求前过滤排除，**人工锁定的映射永不被模型覆盖**。

### 3.3 持久化存储结构（`CapabilityMapV1`）

- **存储位置**：
  - Personal / Edge 模式：`localStorage` 键 `yggit.workdesk.capability_map.v1`；
  - Team 模式接入时：复用 `user_kv_configs` 的工作区隔离同步通道（`workdesk` 配置域），实现多端漫游。
- **数据结构**：
  ```ts
  export interface CapabilityMapSettings {
    enabled: boolean
    consentAcceptedAt?: number
    boundProfileId?: string
    boundModelTier?: 'local_free' | 'cloud_metered'
    /** Defaults to `true` for `local_free`, `false` for `cloud_metered` */
    autoBackgroundSync: boolean
  }

  export interface BusinessCapabilityGroup {
    id: string
    name: string
    /** `${repoKey}::${moduleKey}` deterministic module IDs */
    moduleIds: string[]
    /** Module IDs explicitly pinned/edited by the user (protected from AI overwrite) */
    userLockedModuleIds?: string[]
    updatedAt: number
  }

  export interface CapabilityMapStoreV1 {
    version: 1
    settings: CapabilityMapSettings
    groups: BusinessCapabilityGroup[]
    /** Fingerprint of all known `${repoKey}::${moduleKey}` keys at last sync */
    lastSyncedModuleSignature: string
    lastSyncedAt?: number
  }
  ```

### 3.4 本地小模型空闲防抢占调度器（`useCapabilityAutoSync.ts`）

当 `settings.enabled === true && settings.autoBackgroundSync === true` 时，后台自动增量归类遵循三道硬护栏：

1. **增量签名门控（事件驱动，零轮询）**：
   - 计算当前所有 L0 模块 ID 中尚未出现在 `CapabilityMapStoreV1.groups` 的集合 `unmappedIds`。
   - 仅当 `unmappedIds.length > 0` 且其签名与上次尝试签名不同时才进入待执行队列；目录无新增时 **0 次调用**。
2. **前台 Agent 算力互斥锁（防 GPU / Ollama 抢占）**：
   - 订阅 `useAgent().globalActiveRuns` 与 `isProcessing`；若存在任何正在运行的对话或巡检任务，调度器立即挂起让位，待空闲静默 `5000ms` 后再通过 `requestIdleCallback`（降级 `setTimeout`）触发。
3. **增量小包请求**：
   - 仅发送 `unmappedIds` 对应的候选模块 + 现有 `groups` 的 `{ id, name }` 摘要（通常 `< 800` Tokens），模型可将新模块并入已有业务能力或新建业务能力。

---

## 4. 快照扩展与性能预算

为保持 `RepoPulseSummarySnapshot` 跨仓快照的轻量秒开特性（不突破 `localStorage` 配额）：

1. **快照增量字段向后兼容**：
   - 在 `PulseSnapshotModule`（`lib/workdesk/pulse-snapshots.ts`）上扩展可选紧凑字段（旧快照无此字段时平滑降级展示）：
     ```ts
     export interface PulseSnapshotModule {
       moduleName: string
       percentage: number
       totalFilesCount?: number
       trunkFilesCount?: number
       inFlightFilesCount?: number
       branchCount?: number
       hasOverlap?: boolean
       artifactTags?: ModuleArtifactTag[]
       sampleFiles?: string[]
     }
     ```
   - 每个仓库最多保留前 `6` 个活跃模块、每个模块最多缓存 `4` 个代表性文件路径，单仓快照体积增量 `< 600 Bytes`，60 个仓库总计 `< 36 KB`。
2. **零重算沿用既有 TTL + Head SHA 短路**：
   - 模块指标在既有被动快照扫描周期（`20 min` TTL + 默认分支 `headHash` 短路）内一并提取，不增加任何额外的 Git 子进程或平台 OpenAPI 请求。

---

## 5. UI 组件拆分与文件行数预算（严格 `<= 600–800` LOC）

遵循 `AGENTS.md` 模块化规范，新增与改造组件职责边界如下：

| 文件路径                                                       | 职责说明                                                                                                     | 预估行数 |
| :------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- | :------- |
| `lib/workdesk/module-perception.ts`                            | L0 通用子包识别、Trie 分叉点压缩、四维指标聚合与通用敏感文件标记（纯函数）                                   | ~240 行  |
| `lib/workdesk/capability-map-store.ts`                         | `CapabilityMapStoreV1` 本地持久化、人工锁定合并、跨仓 `BusinessCapability` 聚合器                            | ~210 行  |
| `lib/workdesk/capability-model-gate.ts`                        | 模型可用性检测、`local_free` / `cloud_metered` 分级、封闭编号集 Prompt 与 JSON 校验器                        | ~220 行  |
| `components/workdesk/pulse/useCapabilityAutoSync.ts`           | 本地小模型空闲增量调度 Hook（增量签名对比 + `globalActiveRuns` 互斥 + 手动触发控制器）                       | ~160 行  |
| `components/workdesk/pulse/WorkdeskCapabilityPanel.tsx`        | 跨仓与单仓共用的「模块 / 业务能力态势透视面板」（四维指标行、跨仓同步芯片、原地展开文件与分支、引用至 Yggi） | ~320 行  |
| `components/workdesk/pulse/WorkdeskCapabilityConsentModal.tsx` | 开启门禁弹窗（无模型引导跳转 / 模型选择下拉 / Token 与订阅消耗知情提示 / 自动同步开关）                      | ~210 行  |

---

## 6. 与 Yggi Agent / 多 Agent 调度的衔接

1. **按业务能力一键引用（Quote Capability to Yggi）**：
   - 点击业务能力行右侧引用按钮时，向 Yggi 注入结构化上下文（能力名、关联仓库列表、各仓模块路径、在途分支及同改重叠文件），便于用户直接下达 _“核对一下这项业务能力前后端契约改动是否对齐”_。
2. **只读能力地图查询工具（WebMCP / Server Tool）**：
   - 注册只读工具 `yggit_get_capability_map`，当用户开启 L1 建图后，Yggi 在跨仓分析或多 Agent 任务拆解时可直接查询已固化的《跨项目业务能力映射表》，无需在上百个仓库中盲搜目录。

---

## 7. 测试与质量门禁计划

1. **算法单元测试（`__tests__/lib/workdesk/module-perception.spec.ts`）**：
   - 覆盖 Java 深层单链包路径、Next.js 路由组路径、Monorepo `packages/*` 子包、Go 微服务多层目录、独立开源库零误连，以及 `dependency_build` / `contract_schema` 标记准确性。
2. **模型门禁与封闭编号归类单测（`__tests__/lib/workdesk/capability-model-gate.spec.ts`）**：
   - 验证无模型时返回 `unavailable`；`browser-ai` / `localhost:11434` 识别为 `local_free`（默认 `autoBackgroundSync: true`）；云端/CLI 模型识别为 `cloud_metered`（默认 `autoBackgroundSync: false`）；
   - 验证小模型返回越界/缺失编号时的安全兜底与 `userLockedModuleIds` 防覆盖保护。
3. **CI 静态门禁**：
   - `pnpm intent:check`（确保无任何用户意图正则/关键词匹配）、`eslint --max-warnings=0`、`tsc --noEmit` 全量通过。
