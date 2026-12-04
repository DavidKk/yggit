# WebMCP 工具分层检索与统一内置 Embedding 技术设计文档

> 状态：方案设计定稿 / 待实施（2026-12-04）  
> 关联 PRD：[WebMCP 工具分层检索与统一内置 Embedding PRD](../prd/tool-retrieval-and-embedding.md)

## 1. 总体架构

本方案作为现有 Agent 工具裁剪层（[tool-pruning.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/tool-pruning.ts)）与意图规划器（[intent-planner.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/intent-planner.ts)）之间的标准化 **Tool Retrieval Layer**，保证“索引侧”与“查询侧”锁定同一模型配置：

```text
[Build Time · 本地开发机 / 专用构建任务]
  WebMCP Pure Tool Catalog (name, description, inputSchema, aliases)
        │
        ├──(零模型脚本)──▶ generated/tool-search-index.json   (L0 词库/BM25 静态元数据)
        │
        └──(contentHash 增量 + Granite 97M R2 INT8 CLS)
                         └──▶ generated/tool-embeddings.bin   (384 维 Float32/F16 工具向量)
                         └──▶ generated/embedding-manifest.json (modelId + dims + pooling + hash)
        ▼
  CI / GitLab CI 默认仅运行: pnpm embedding:check (零模型下载，校验 Hash 一致性)

[Runtime · 浏览器 / Electron]
  User Query + Recent Turns
        │
        ├─ 内置 Embedding 未下载/关闭 ──▶ L0 Engine (BM25 over L0 Index + 动态 mcp_* 文本)
        │
        └─ 内置 Embedding 已就绪 ────────▶ Dedicated Embedding Worker (Transformers.js WASM, single-thread)
                                              ├─ Query Text ──▶ 384-dim CLS Vector (实时算完即弃)
                                              ├─ Builtin Static Vectors (读取 generated/tool-embeddings.bin)
                                              └─ Dynamic mcp_* Vectors  (按 hash 增量计算并存 IndexedDB)
                                                    ▼
                                            Hybrid Scorer (Cosine + BM25 + Active Tool Filter)
                                                    ▼
                                            Top-K Tool Schemas ──▶ intent-planner / execute-agent-turn
```

---

## 2. 统一 Embedding 模型选型与强制一致性约束

### 2.1 锁定默认模型规格

全局（离线构建 + 前端 Worker + 可选本地 Node 服务）严格使用同一模型与后处理参数：

| 配置项           | 锁定值                                                      | 说明                                                 |
| ---------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| 模型 ID          | `onnx-community/granite-embedding-97m-multilingual-r2-ONNX` | IBM Apache 2.0，ModernBERT，支持 200+ 语言及代码检索 |
| 量化精度         | `dtype: 'q8'`（INT8，约 `98 MB`）                           | 平衡下载体积、CPU 推理速度与多语言精度               |
| 向量维度         | `384`                                                       | 约 500 个工具对应 ~750 KiB，点积计算耗时 < 1 ms      |
| **Pooling 方式** | **`cls`**（严禁使用 `mean`）                                | 官方模型卡约定取 `[0][:, 0]` 向量                    |
| 归一化           | `normalize: true`（L2 Normalize）                           | 归一化后余弦相似度等价于向量点积                     |

### 2.2 Manifest 版本锁定校验

`generated/embedding-manifest.json` 记录生成快照契约：

```json
{
  "schemaVersion": 1,
  "modelId": "onnx-community/granite-embedding-97m-multilingual-r2-ONNX",
  "dtype": "q8",
  "pooling": "cls",
  "normalize": true,
  "dimensions": 384,
  "toolsHash": "sha256:...",
  "entries": [{ "name": "yggit_audit_branches", "offset": 0, "contentHash": "..." }]
}
```

运行时加载静态 `.bin` 前先校验 `modelId + dtype + pooling + dimensions` 与当前 Worker 配置完全匹配；若未来升级了默认 Embedding 模型但本地仍残留旧版本 IndexedDB 动态工具缓存，**自动按 `modelId` 命名空间隔离或清空失效重建**，绝不混用不同向量空间。

---

## 3. 核心模块设计

### 3.1 WebMCP 纯静态元数据抽离

当前内置工具在 [register-page-tools.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/mcp/register-page-tools.ts) 体系下随页面挂载动态创建，含 React 回调与浏览器 API。改造原则：

1. 建立纯 TypeScript/JSON 工具描述清单（仅包含工具结构，不引入 React / DOM / Node 原生模块）：
   - `name`、`description`、`inputSchema`（仅保留参数名与参数描述参与检索文本拼接）
   - 可选 `aliases?: { zh?: string[]; en?: string[] }`（用于补充少量高价值口语表达）
   - 可选 `mutating?: boolean`（与 [intent-planner.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/intent-planner.ts) 中的 `DESTRUCTIVE_OR_MUTATING_TOOLS` 对齐校验）
2. 组件侧注册 WebMCP 时从该清单读取定义并绑定运行时 `execute`；构建脚本直接 import 同一份清单，保证声明与构建 100% 同源。

### 3.2 L0 词库与 BM25 检索引擎

- **索引输入文本拼装**：每个工具拼接 `name（拆下划线/驼峰词） + description + 参数名及参数描述 + aliases`；
- **多语言分词**：针对英文按词干/小写分词，针对中文采用“字符 2-gram + 基础 Git 术语词表”轻量分词，无需额外引入重型中文分词包即可在浏览器与 Node 端保持一致；
- **运行方式**：
  - 每次按“当前页面实际激活的内置工具 + 外部已启用的 `mcp_*` 工具”过滤后实时打分；
  - 对未在静态索引中出现的外部动态 `mcp_*` 工具，现场实时提取其 `name + description + properties` 参与 BM25 计算；
  - 保留 `CORE_ANCHOR_TOOLS` 与历史最近 8 轮对话涉及的工具延续集（沿用现有 [tool-pruning.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/tool-pruning.ts) 逻辑），其余槽位按相关性取 Top-K（默认如 `8～12` 个）。

### 3.3 L2 浏览器 Embedding Worker 与动态 MCP 增量缓存

1. **Worker 隔离与资源节流**：
   - 新建独立 Worker（区别于 [local-llm.worker.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/workers/local-llm.worker.ts)，避免与本地对话模型争抢生命周期）：
     - 基于项目已锁定的 `@huggingface/transformers`（`4.3.2`）运行；
     - 显式设置 `env.backends.onnx.wasm.numThreads = 1`，默认走 `device: 'wasm'`，防止与 Chrome Gemini Nano 或 WebGL/Canvas 渲染竞争 GPU/线程；
     - 维护 `3～5 分钟` 空闲计时器，超时自动 `dispose()` 释放推理实例内存。
2. **外部动态 `mcp_*` 工具 IndexedDB 缓存**：
   - 外部 MCP Server 连接时由 [client.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/mcp/client.ts) 获取 `McpToolInfo[]`；
   - 按 `hash(modelId + tool.name + tool.description + tool.inputSchema)` 查询 IndexedDB；命中则零推理复用，变更或新增时放入 Worker 单并发队列增量补算。
3. **混合打分融合**：
   - `finalScore = alpha * cosineSimilarity + (1 - alpha) * normalizedBm25`（推荐初始权重偏向语义，同时给精确术语命中加权）；
   - 确保只返回当前 `availableTools` 中确实处于启用状态的工具，且在未显式触发清理/写入意图时不破坏 `sanitizeExecutionPlan` 的安全剪枝规则。

---

## 4. 设置页接入方案（复用现有基础设施）

不复用对话渠道的多模型列表（`AgentProviderType`），而是在模型设置页与存储设置中挂载独立配置项：

1. **状态持久化**：存储轻量开关状态 `toolEmbeddingEnabled: boolean`（默认 `false` 或提示用户按需下载启用）及可选下载镜像前缀（默认 `https://huggingface.co`，可配为镜像源）。
2. **下载与缓存复用**：
   - 复用 [local-models.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/local-models.ts) 的 `TRANSFORMERS_CACHE_NAME`（`'transformers-cache'`），按仓库前缀 `onnx-community/granite-embedding-97m-multilingual-r2-ONNX` 独立统计缓存字节数与精准清理（避免清理 Embedding 缓存时误删 `qwen3.5-0.8b-q4`）；
   - 下载进度回调接入 [DownloadCenter.tsx](file:///Users/davidjones/Develop/ops/apps/yggdrasil/components/downloads/DownloadCenter.tsx) 顶部全局指示器；
   - 所有新增 UI 文案接入 `lib/i18n/`，图标严格使用 `react-icons`。

---

## 5. 构建与 CI/CD 集成方案（Local / Vercel / Electron / GitLab）

### 5.1 脚本划分

在 [package.json](file:///Users/davidjones/Develop/ops/apps/yggdrasil/package.json) 规划三条解耦命令，**不直接耦合进 `pnpm build`**：

- `pnpm embedding:build`：读取纯静态 WebMCP 清单，按 `contentHash` 对比已有 `embedding-manifest.json`，仅对变更工具加载模型增量计算，写入 `generated/tool-search-index.json`、`generated/tool-embeddings.bin` 与 `generated/embedding-manifest.json`。
- `pnpm embedding:rebuild`：忽略增量缓存，全量重算所有内置工具索引。
- `pnpm embedding:check`：**零模型依赖校验**——只计算静态工具定义 Hash 并与 `embedding-manifest.json` 对齐校验，耗时百毫秒级。

### 5.2 各环境执行策略

| 环境                                                                                                                                                                                                                                         | 执行方式                                                                    | 说明                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **本地开发环境**                                                                                                                                                                                                                             | 手动或 pre-push 按需跑 `embedding:build`                                    | Mac / PC CPU 即可运行，生成的小体积索引直接提交 Git                                                                                          |
| **GitHub Actions CI**（[ci.yml](file:///Users/davidjones/Develop/ops/apps/yggdrasil/.github/workflows/ci.yml)）                                                                                                                              | 仅跑 `embedding:check`                                                      | 校验开发是否修改了 WebMCP 定义却忘更新索引                                                                                                   |
| **Electron 打包 / GitHub Release**（[build-app.yml](file:///Users/davidjones/Develop/ops/apps/yggdrasil/.github/workflows/build-app.yml)、[electron-builder.yml](file:///Users/davidjones/Develop/ops/apps/yggdrasil/electron-builder.yml)） | 只打包轻量索引产物                                                          | [prepare-electron-app.mjs](file:///Users/davidjones/Develop/ops/apps/yggdrasil/scripts/build/prepare-electron-app.mjs) 不包含 98 MB 模型权重 |
| **内网 GitLab CI（如需迁移/镜像）**                                                                                                                                                                                                          | 推荐仅跑 `embedding:check`；若要在 CI 生成则配 `HF_ENDPOINT` 与 Runner 缓存 | 避免无外网或受限网络拉取 HuggingFace 权重导致流水线失败                                                                                      |

> **Webpack 客户端隔离提示**：[next.config.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/next.config.ts) 当前在 `!isServer` 构建中将 `onnxruntime-node` 设为 `false`。离线 Node 构建脚本应直接通过 `tsx` / `node` 独立运行，不要被 Next client bundle 引用。

---

## 6. 风险与边界兜底

1. **Worker 加载 / 内存异常兜底**：若 WASM 初始化失败、缓存损坏或移动/低配浏览器内存不足，自动回落至 L0 BM25，并弹出一次可关闭的 i18n 提示通知，不影响聊天主链路。
2. **文件大小与模块化**：各模块职责拆分独立（元数据清单、BM25 检索引擎、Embedding Worker 客户端、离线构建 CLI），单文件严格控制在 600–800 行以内。
3. **测试策略**：单元测试与 E2E 测试全部 Mock Worker 与向量模型推理，使用确定性伪向量验证混合排序、Hash 增量逻辑、失效清理与安全边界（严禁在单测里真实下载 98 MB 模型）。
