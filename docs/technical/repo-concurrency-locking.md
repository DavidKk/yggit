# 技术方案：Local 与 Edge 双模式多 Tab / 同仓库并发写锁

> 版本：V1.0  
> 日期：2026-12-13  
> 关联代码：[repo-lock.ts](../../services/git/repo-lock.ts) · [edge-repo-lock.ts](../../lib/git/driver/edge-repo-lock.ts)

---

## 1. 背景与并发风险

在同一浏览器打开多个 Tab（或 UI 与 Agent 后台指令并发执行）同时操作**同一个本地 Git 仓库**时，存在两类典型竞态问题：

1. **Local 模式（Node 服务端）**：
   - `gitSyncBranch`（切目标分支 → Pull/FF → 切回原分支）、`gitCommit({ stageAll, pushAfter })`、`gitMergeBranch` 等属于多命令组合流程；
   - 多个 HTTP 请求或 Agent Fallback Git 命令并发落向同一仓库或其关联 Linked Worktree（共享同一主 `.git/refs`、`packed-refs`、`worktrees`）时，容易触发 `.git/index.lock` 竞争失败，甚至在切分支中途相互打断导致 `HEAD` 状态错乱。
2. **Edge 模式（浏览器纯前端）**：
   - `EdgeGitDriver` 通过 `FileSystemDirectoryHandle` + `isomorphic-git` 直接写磁盘 `.git/index` 与 `refs`；
   - 多 Tab 同时写同一 `edge_xxx` 目录句柄时没有 OS 级 `git` 进程锁保护，不仅会写坏内存缓存，还可能交叉覆写工作区与暂存区索引。

---

## 2. 核心设计方案

### 2.1 Local 模式：按主仓 `gitCommonDir` 粒度串行 + `AsyncLocalStorage` 可重入互斥锁

- **锁键归一化（`resolveLocalRepoLockKey`）**：
  - 先通过 `resolveMainWorktreePath(repo)`（兼容 Linked Worktree 解析回主工作树路径）+ `canonicalRepoPathKey` 生成规范化 Key。
  - **不同仓库完全并发**，互不阻塞；**同一主仓库及其全部 Linked Worktree 共用一把锁**，保证分支操作与共享 ref 更新严格串行。
- **进程内跨模块共享（`globalThis` Symbol）**：
  - 使用 `Symbol.for('yggit.localRepoWriteLockState')` 在 `globalThis` 上维护全局 `queues: Map<string, Promise<void>>` 与 `AsyncLocalStorage<Set<string>>`，确保 Next.js App Router 不同 Route Chunk（`/api/git/commit`、`/api/git/branch`、`/api/git/sync`、`/api/git/agent/*`）与热更新场景共享同一份互斥队列。
- **可重入保护（防自死锁）**：
  - 若当前 `AsyncLocalStorage` 调用链已持有同一个 `lockKey`（例如 `gitCommit` 持有锁期间内部调用 `gitPush` 或 `gitPull`），`withLocalRepoWriteLock` 立即重入放行；仅不同调用链（如 Tab A 与 Tab B）会在 FIFO Promise 队列上严格排队，并在 `try / finally` 中自动唤醒下一位等待者。
- **覆盖范围**：
  - [operations.ts](../../services/git/operations.ts) 全部写操作（stage/unstage/discard/commit/undo/redo/checkout/branch/merge/rebase/cherry-pick/stash/tag/reset/revert/applyPatch/fixCase/worktreeAdd/file/ignore）；
  - [sync-operations.ts](../../services/git/sync-operations.ts) 全部同步操作（push/pull/fetch/syncBranch）；
  - [worktree.ts](../../services/git/worktree.ts)（repair/remove/prune）、[remotes.ts](../../services/git/remotes.ts)（add/set-url/rename/remove/set-upstream）；
  - [agent-git-runner.ts](../../services/git/agent-git-runner.ts) 中风险分类为 `write` / `destructive` 的命令。

### 2.2 Edge 模式：`navigator.locks` 跨 Tab 硬互斥 + `BroadcastChannel` 缓存同步

- **双层互斥机制（`withEdgeRepoWriteLock`）**：
  1. 若浏览器支持 Web Locks API（`navigator.locks.request`），以规范化后的 `resolvedRepo`（如 `edge_xxx`）为 Key 申请跨 Tab 独占锁：`yggit:edge:repo:<repoId>`；
  2. 内部叠加上单标签页 FIFO 互斥队列（在无 `navigator.locks` 的无头浏览器或 Jest/jsdom 环境自动作为兜底串行层）；
  3. 仅在 `EdgeGitDriver` 对外写方法入口统一包裹（避免内部子调用再次竞争 Web Lock 导致不可重入自锁）。
- **跨 Tab 缓存失效广播（`BroadcastChannel`）**：
  - 每次 Edge 写操作完成释放锁前，通过 `BroadcastChannel('yggit:edge:repo-sync')` 发送 `{ type: 'mutated', repoId, senderId }`；
  - 同域其余 Tab 的 `EdgeGitDriver` 实例监听到此消息后，自动调用 `this.prepareRefresh(repoId)`（清理 `logCache` 与 `.git/refs` / `.git/HEAD` 目录缓存），防止旧 Tab 读到过期缓存。
