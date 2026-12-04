# WebMCP 工具分层检索与统一内置 Embedding 需求文档（PRD）

> 状态：方案评审定稿 / 待排期开发（2026-12-04）

## 1. 背景与问题

Yggit 当前内置 WebMCP 工具与外部动态 MCP Server 工具正持续增长，在上下文预算受限的模型（如浏览器原生 Gemini Nano、本地 `qwen3.5-0.8b-q4` / `lfm2.5-350m-q4`，以及分阶段执行的弱模型）上，现有工具筛选机制存在以下瓶颈：

1. **硬编码正则扩展性差**：[tool-pruning.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/tool-pruning.ts) 目前通过 6 组硬编码 `TOOL_INTENT_GROUPS` 正则做粗粒度域过滤。只要命中其中一个词汇（如“分支”），就会把同域下十余个工具整组打包塞进上下文；未命中任何规则时退化到 `BROAD_FALLBACK_TOOLS`（13 个）。新增 WebMCP 工具如果遗漏正则同步，小模型兜底时将完全不可见。
2. **外部 MCP 工具未受控裁剪**：[tool-pruning.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/tool-pruning.ts) 当前会将所有 `mcp_*` 外部工具无条件全量保留；[intent-planner.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/intent-planner.ts) 的 `buildPlannerToolCatalog` 也是全量平铺，接入较多外部 MCP 工具后会挤占规划器预算并降低准确率。
3. **跨语言与口语表达泛化不足**：用户常用中文口语（例如“把那笔提交摘过来”“恢复昨晚暂存的东西”）与底层英文工具名/描述（例如 `git_cherry_pick` / `Apply selected commits`）在字面上可能完全不重叠，仅靠正则无法稳定召回。
4. **对话模型 ≠ Embedding 模型**：生成式对话渠道（OpenAI / Claude / Gemini / Ollama / 浏览器本地 LLM）无法直接复用为统一的跨模型工具向量检索空间；且不同 Embedding 模型（哪怕同为 384 维）向量空间互不兼容。

---

## 2. 核心产品决策

1. **全系统统一内置 Embedding（不做多厂商渠道切换）**：
   - 工具 Embedding 与对话 Agent 模型彻底解耦。用户依然可以在 [ModelChannelSection.tsx](file:///Users/davidjones/Develop/ops/apps/yggdrasil/components/git/agent/settings/ModelChannelSection.tsx) 自由切换对话模型；
   - **Embedding 引擎全局只锁定同一套默认开源模型**，保证构建期预生成工具索引与运行期用户输入（Query）向量处于同一语义空间，避免出现向量错位与多套索引维护成本。
2. **渐进增强（L0 必选兜底 + L2 可选语义增强）**：
   - **L0（默认零模型可用）**：内置基于工具静态元数据与核心口语别名的 BM25 词法索引，任何设备/首次打开即可零等待运行；
   - **L2（可选下载语义增强）**：用户在设置页主动开启并下载单份约 `~98 MB` 的内置 Embedding 模型后，启用“构建期静态向量 + 运行时提问 Query Embedding + 动态 `mcp_*` 增量向量”的混合检索，显著提升口语及跨语种泛化能力。
3. **构建重活离线化，安装包保持轻量**：
   - 工具向量索引在本地构建机增量生成并入库随包分发（百 KB～MB 级），**禁止**将近 100 MB 的 ONNX 模型权重打入 Web `public/` 或 Electron 安装包 `extraResources`；权重沿用现有浏览器当前域按需下载与 `CacheStorage` 缓存机制。

---

## 3. 需求范围与功能设计

### 3.1 工具元数据规范化抽取

- 将当前分散在页面 Hook 与组件工厂中的内置 WebMCP 工具元数据（`name`、`description`、`inputSchema` 参数名与描述、可选多语言口语 `aliases`）抽离为纯数据清单；
- 运行时组件注册（[register-page-tools.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/mcp/register-page-tools.ts)）与离线构建脚本共同消费同一份元数据定义，彻底消除两份维护。

### 3.2 本地增量构建与 CI 零推理校验

- 新增本地增量生成脚本：当内置 WebMCP 元数据内容 Hash 发生变化时，使用同一套默认 Embedding 模型离线更新工具向量索引与 L0 词库索引；无变更时直接跳过推理。
- 生成产物直接随 Git 版本管理，避免在常规前端 `pnpm build`、Vercel 构建、Electron 打包（[prepare-electron-app.mjs](file:///Users/davidjones/Develop/ops/apps/yggdrasil/scripts/build/prepare-electron-app.mjs)）或无外网的 GitLab Runner 中强制执行模型下载与推理。
- CI / GitLab CI 仅运行零模型依赖的校验命令：比对工具定义源码 Hash 与已提交索引的 Manifest 是否一致，不一致则阻断合并并提示研发本地重新生成。

### 3.3 设置页全局 Embedding 开关与缓存管理

- 在模型设置区域新增独立的 **「工具语义检索（内置 Embedding）」** 配置卡片（支持中英文等 i18n 文案）：
  - 展示固定内置模型信息（名称、维度、预估下载体积约 `98 MB`、当前就绪状态）；
  - 提供**启用 / 禁用开关**：未开启或未就绪时自动走 L0 词库/BM25 检索，不阻塞任何 Agent 功能；
  - 复用右上角 [DownloadCenter.tsx](file:///Users/davidjones/Develop/ops/apps/yggdrasil/components/downloads/DownloadCenter.tsx) 展示下载与初始化进度；
  - 复用 [local-models.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/local-models.ts) 的 `CacheStorage` 管理，支持查看已用缓存体积与一键清理模型缓存；
  - 支持可选 HuggingFace 镜像端点配置（适配内网或受限网络下载场景）。

### 3.4 运行时分级混合工具路由

- 在工具裁剪阶段（替换或升级 [tool-pruning.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/tool-pruning.ts)）：
  - 先按“当前页面实际已注册且可用”的 WebMCP + 已连接外部 MCP Server 过滤候选工具集；
  - **未就绪内置 Embedding 时（L0）**：使用预构建 L0 词库 + BM25（结合外部 `mcp_*` 工具实时名称/描述分词）排序召回 Top-K；
  - **已就绪内置 Embedding 时（L0 + L2 混合）**：在独立 Web Worker 中将用户当前提问实时向量化，融合预构建静态工具向量与外部 `mcp_*` 增量缓存向量（IndexedDB），结合 BM25 精确匹配结果按统一分数取 Top-K；
  - 继续保留历史最近对话的工具延续性（Multi-turn domain continuity），并严格遵守 [intent-planner.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/intent-planner.ts) 的只读安全守卫边界（不因语义检索误放行未显式授权的写/删工具）。

---

## 4. 非功能与体验要求

1. **零卡顿**：浏览器内 Embedding 推理必须在独立 Web Worker 中单线程执行，并带空闲自动释放机制（空闲 3–5 分钟释放内存），禁止阻塞 Git DAG 图谱渲染或主对话流。
2. **首次零阻塞**：未下载任何 Embedding 模型的用户，发送第一条消息时立即走 L0 BM25 + 既有 `intent-planner.ts` 路径，不允许因等待模型下载而超时或报错。
3. **跨平台构建兼容**：Web（Vercel `cloud`）、Local/Electron 桌面包（`server`）、GitHub Actions 与内网 GitLab CI 均不把模型权重下载作为常规构建的硬性前提。

---

## 5. 分阶段路线图与验收标准

| 阶段                                     | 目标                              | 核心验收标准                                                                         |
| ---------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| **Phase 1：工具清单抽离与 L0 BM25**      | 消除硬编码正则，覆盖 `mcp_*` 裁剪 | 新增 WebMCP 工具无需改正则即可被搜到；外部 `mcp_*` 按 Top-K 裁剪；单测全过           |
| **Phase 2：离线向量生成与 CI 校验**      | 固定默认模型预建内置工具向量      | `embedding:build` 无变更秒级跳过；`embedding:check` 在断网环境下可正常拦截过期索引   |
| **Phase 3：设置页内置模型管理与 Worker** | 端侧按需下载、缓存与 Query 推理   | 复用右上角下载进度与 `CacheStorage` 清理；仅使用固定单一模型完成 CLS + L2 归一化推理 |
| **Phase 4：L0 + L2 混合检索上线与评测**  | 打通口语泛化与动态 MCP 检索       | 口语测试集（如“摘提交”“恢复暂存”）Top-5 命中率显著高于纯 L0；主线程无明显掉帧        |
