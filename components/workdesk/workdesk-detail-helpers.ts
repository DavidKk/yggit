import { type MessageKey, type MessageParams, translateByLocale } from '@/lib/i18n'
import { resolveLocalizedPresetWatchCopy } from '@/lib/workdesk/agent-tasks'
import type { WorkItem } from '@/lib/workdesk/types'

export type CrAnalysisResult = {
  cause: string
  risk: string
  suggestion: string
  solution: string
}

export function getCrAnalysis(cardId: string, item: WorkItem, locale = 'zh'): CrAnalysisResult {
  const isZh = locale === 'zh' || locale === 'cht' || locale.startsWith('zh-') || locale.startsWith('zh_')
  const isEn = !isZh

  if (item.meta?.isAgentWatchItem) {
    const localizer = (key: MessageKey, params?: MessageParams) => translateByLocale(locale, key, params)
    const localizedSummary = localizeWorkdeskSummary(item.summary, localizer)
    const rawRule = typeof item.meta.watchInstruction === 'string' && item.meta.watchInstruction.trim() ? item.meta.watchInstruction.trim() : localizedSummary
    const resolvedRule =
      typeof item.meta.watchPresetId === 'string' || typeof item.meta.watchSkillId === 'string'
        ? resolveLocalizedPresetWatchCopy(
            {
              presetId: typeof item.meta.watchPresetId === 'string' ? item.meta.watchPresetId : undefined,
              skillId: typeof item.meta.watchSkillId === 'string' ? item.meta.watchSkillId : undefined,
              isCustomized: Boolean(item.meta.watchCustomized),
              title: '',
              description: '',
              instruction: rawRule,
            },
            (k) => translateByLocale(locale, k as MessageKey)
          ).instruction
        : rawRule
    return isEn
      ? {
          cause: localizedSummary,
          risk: 'Matched an active Workdesk watch rule configured for this branch or directory scope.',
          suggestion: resolvedRule,
          solution: `1. Inspect ${item.repoAlias || item.repoId} (${item.name})\n2. Review recent diffs or ask Yggi to summarize affected changes.`,
        }
      : {
          cause: localizedSummary,
          risk: '命中当前工作台关注规则所监控的分支或关键目录变更信号。',
          suggestion: resolvedRule,
          solution: `1. 查看仓库 ${item.repoAlias || item.repoId}（${item.name}）的最近提交与差异\n2. 如有疑问可直接交给 Yggi 进一步梳理上下文与影响范围。`,
        }
  }

  if (cardId === 'remote-health-audit') {
    const kind = typeof item.meta?.invalidKind === 'string' ? item.meta.invalidKind : 'missing_remote'
    if (isEn) {
      if (kind === 'archived') {
        return {
          cause: `Remote repository "${item.repoAlias || item.repoId}" (${item.name}) is archived on the hosting platform and locked to read-only.`,
          risk: 'Fetch, pull, and push operations against an archived remote will keep failing or waste batch sync queue attempts.',
          suggestion: 'Keep the repo archived locally for reference, ignore it from Workdesk queues, or switch `origin` to an active fork.',
          solution: '1. Inspect local unpushed commits to verify nothing important remains unmerged\n2. Click "Ignore" or run `git remote set-url origin <new-url>` if migrated.',
        }
      }
      if (kind === 'disabled' || kind === 'not_found') {
        return {
          cause:
            kind === 'disabled'
              ? `Remote repository access for "${item.repoAlias || item.repoId}" (${item.name}) is disabled on the remote host.`
              : `Remote repository "${item.repoAlias || item.repoId}" (${item.name}) returned 404 (not found or migrated).`,
          risk: 'Remote sync and push/PR workflows cannot succeed and may repeatedly block Workdesk queues.',
          suggestion: 'Update the remote URL to the migrated address or mark this repository ignored in Workdesk.',
          solution:
            '1. Check updated repository URL: git remote -v\n2. Update remote if moved: git remote set-url origin <new-url>\n3. Or ignore this finding in Workdesk Settings.',
        }
      }
      return {
        cause: `Local repository "${item.repoAlias || item.repoId}" has no remote URL or upstream tracking branch configured.`,
        risk: 'Without a configured remote or upstream branch, team synchronization, ahead/behind checks, and automated pushes cannot participate in remote workflows.',
        suggestion: 'Bind a remote URL (`git remote add origin <url>`) if collaborating, or ignore if this is intentionally local-only.',
        solution:
          '1. Bind remote origin: git remote add origin <repo-url>\n2. Push and track primary branch: git push -u origin <branch>\n3. Or select and Ignore local-only scratch repositories in Workdesk.',
      }
    }
    if (kind === 'archived') {
      return {
        cause: `仓库「${item.repoAlias || item.repoId}」的远端源（${item.name}）已在代码托管平台上归档为只读状态。`,
        risk: '归档仓库无法继续推送提交或参与日常合流，留在同步队列中会持续阻塞批处理任务。',
        suggestion: '确认本地无遗漏提交后，可在工作台忽略此仓库巡检，或将其切换至活跃仓库地址。',
        solution: '1. 核对本地是否有未合并的重要改动\n2. 在工作台将该仓库加入忽略，或执行 git remote set-url origin <new-url> 切换远端地址。',
      }
    }
    if (kind === 'disabled' || kind === 'not_found') {
      return {
        cause:
          kind === 'disabled'
            ? `仓库「${item.repoAlias || item.repoId}」的远端访问权限已被禁用（${item.name}）。`
            : `仓库「${item.repoAlias || item.repoId}」的远端地址返回 404 不存在，可能已删除或迁移。`,
        risk: '远端拉取、推送与 MR 状态检查将持续失败，并在批处理队列中触发无效重试。',
        suggestion: '核实仓库是否已迁移并更新 remote URL，或直接在工作台忽略该失效仓库。',
        solution: '1. 查看当前远端配置：git remote -v\n2. 如已迁移请执行 git remote set-url origin <new-url>\n3. 或在工作台规则设置中忽略该仓库。',
      }
    }
    return {
      cause: `本地仓库「${item.repoAlias || item.repoId}」尚未配置远程仓库地址（remote）或上游跟踪分支（upstream）。`,
      risk: '缺少远端关联时无法对比远端领先/落后进度，也无法自动参与同步队列与协作合流检查。',
      suggestion: '如需远程协作请添加远端地址并推送关联上游；若为纯本地试验仓库，可忽略此提示。',
      solution: '1. 绑定远程仓库地址：git remote add origin <repo-url>\n2. 推送并关联上游分支：git push -u origin <branch>\n3. 若仅为纯本地仓库，可在工作台点击「忽略」排除巡检。',
    }
  }

  if (cardId === 'standard-case-sensitivity') {
    const fileLabel = item.paths?.join(', ') || item.name
    const isCollision = item.meta?.caseKind === 'collision'
    return isEn
      ? {
          cause: isCollision
            ? `Git index tracks multiple entries for "${fileLabel}" differing only by letter case.`
            : `Local case-insensitive filesystem (macOS) has a case-only rename on "${fileLabel}" that Git index may not reconcile automatically.`,
          risk: 'On case-sensitive servers (Linux/CI), this produces duplicate files, broken imports, merge conflicts, or blocked commits.',
          suggestion: 'Click "Fix & Stage" to normalize the Git index entries cleanly via `git mv` / `git rm --cached` alignment.',
          solution: `1. Click "Fix & Stage" below (or run Fix & Stage inside the Commit panel) for ${fileLabel}\n2. Verify staged paths and commit cleanly.`,
        }
      : {
          cause: isCollision
            ? `Git 索引中同时记录了多个仅大小写不同的路径（${fileLabel}）。`
            : `本地大小写不敏感文件系统（macOS）存在仅大小写变更（${fileLabel}），Git 索引尚未与磁盘真实大小写对齐。`,
          risk: '大小写敏感的服务端（Linux / CI / 线上容器）会出现重名并存、模块引用找不到、合流或提交对不上甚至失败的问题。',
          suggestion: '点击下方「规范暂存」即可通过底层重命名与清理旧大小写索引，让 Git 索引与磁盘路径严格对齐。',
          solution: `1. 点击下方「规范暂存」（或在提交面板点击「Fix & Stage / 规范暂存」）处理 ${fileLabel}\n2. 核对暂存区路径仅保留新大小写后即可正常提交与推送。`,
        }
  }

  if (cardId === 'review-sensitive-secrets') {
    const fileLabel = item.paths?.join(', ') || item.commit?.slice(0, 7) || item.name
    return isEn
      ? {
          cause: `Programmatic token/secret pre-check flagged "${fileLabel}" for potential credentials, private keys, or .env configuration.`,
          risk: 'If genuine credentials or private keys are pushed to remote history, they can leak across CI/forks and require immediate rotation.',
          suggestion: 'Click "Verify with Agent" below so the Agent inspects sanitized context to distinguish real leaks from test mocks, then strip or .gitignore if needed.',
          solution: `1. Click "Verify with Agent" for semantic confirmation on ${fileLabel}\n2. For real leaks: remove the literal, move runtime config to .env + .gitignore, or amend unpushed commits before pushing.`,
        }
      : {
          cause: `程序敏感规则巡检在「${fileLabel}」检测到疑似 Token、密钥、.env 文件或凭据字面量。`,
          risk: '若真实密钥、Token 或私钥随提交推送到远端历史，将存在持续泄露与被滥用风险，后续必须轮换并重写历史。',
          suggestion: '建议点击下方「Agent 真实复核」，由 Agent 结合上下文确认是否为真实泄露还是测试 Mock / 示例配置。',
          solution: `1. 点击「Agent 真实复核」对 ${fileLabel} 进行语义核查确认\n2. 如确认真实泄露：立即移除/轮换凭据、将配置移入环境变量并加入 .gitignore，或通过 git commit --amend 清理未推送提交。`,
        }
  }

  if (cardId === 'merge-diverged-branches' || cardId.includes('merge') || cardId.includes('diverged')) {
    return isEn
      ? {
          cause: 'Local branch has unpushed commits while remote branch has advanced with changes from others, diverging from different baselines.',
          risk: 'Direct force-pushing risks losing others commits; delaying integration increases differences and conflict scope, making future rebasing harder.',
          suggestion: 'Fetch remote changes and rebase (git rebase) or merge (git merge), resolve any conflicts, and push after verification.',
          solution:
            '1. Fetch remote tracking branch: git fetch origin\n2. Rebase to maintain linear history: git rebase origin/<targetBranch> (resolve conflicts if any, then git rebase --continue)\n3. Verify builds and tests locally before pushing to remote.',
        }
      : {
          cause: '本地分支存在未推送的提交，同时远端主分支已被他人合并推进，导致两端基于不同的提交基线产生了分叉。',
          risk: '若直接强制推送会导致远端他人提交丢失；若长期搁置不合流，代码差异与潜在冲突面积将持续扩大，增加后续合并回归难度。',
          suggestion: '建议拉取远端最新提交后执行变基 (git rebase) 或合并 (git merge)，解决潜在冲突并在验证通过后推送到远端。',
          solution:
            '1. 拉取远端主干最新变更：git fetch origin\n2. 推荐执行变基合流以保持提交历史线性整洁：git rebase origin/<targetBranch>（若存在冲突则比对解决后执行 git rebase --continue）\n3. 本地构建与验证通过后推送到远端仓库。',
        }
  }

  if (cardId === 'sync-default-branches' || cardId.includes('sync')) {
    return isEn
      ? {
          cause: 'Remote default branch has new features or hotfixes merged by team members, while local default branch is currently behind.',
          risk: 'Branching off an outdated base may develop against obsolete code, leading to unnecessary baseline conflicts when creating PRs.',
          suggestion: 'Run a safe fast-forward pull (git pull --ff-only) on the default branch to sync to the latest state.',
          solution:
            '1. Ensure clean working directory (no uncommitted changes)\n2. Switch to default branch and pull: git pull --ff-only\n3. If non-fast-forward local changes exist, isolate them into a feature branch first.',
        }
      : {
          cause: '远端默认分支已有团队新功能或热修复代码合并入库，本地默认分支当前落后于远端。',
          risk: '在陈旧的主分支基线上切出新分支开发，可能导致基于已废弃代码开发，后续提 PR 时会产生不必要的大量基线冲突。',
          suggestion: '建议在当前默认分支上执行安全快进拉取 (git pull --ff-only) 同步至最新状态。',
          solution: '1. 确认本地工作目录干净（无未提交的改动）\n2. 切换至默认分支执行安全快进拉取：git pull --ff-only\n3. 若存在不可快进的本地私有改动，创建特性分支隔离后再拉取。',
        }
  }

  if (cardId === 'clean-merged-branches') {
    return isEn
      ? {
          cause: 'This local branch has already been fully merged into the repository primary branch.',
          risk: 'Leaving merged local branches accumulates sidebar clutter and makes active work harder to locate.',
          suggestion: 'Safely delete the merged local branch after confirming no unpushed local-only tags depend on it.',
          solution: '1. Verify branch changes are present on the primary branch\n2. Run one-click cleanup or git branch -d <branch>.',
        }
      : {
          cause: '该本地分支的提交内容已全部合并至主分支，当前仅作为历史指针残留。',
          risk: '已合并分支长期堆积会增加侧边栏检索负担，容易干扰日常活跃分支识别。',
          suggestion: '确认无需保留历史标签指针后，建议直接一键清理该本地分支。',
          solution: '1. 确认变更已安全合并至主分支\n2. 点击「立即清理」或在分支栏执行一键清理（git branch -d <branch>）。',
        }
  }

  if (cardId === 'clean-stale-stashes') {
    return isEn
      ? {
          cause: 'The stash source branch has already been merged into the primary branch, or the stash is over 3 months old while the repository has moved ahead by 15+ commits.',
          risk: 'Old stashes that lag behind many commits often conflict heavily with current code and carry stale patches.',
          suggestion: 'Review the stash diff; drop it permanently if its changes are already merged or obsolete.',
          solution: '1. Inspect the stash diff to ensure nothing unmerged is still required\n2. Run git stash drop <stashRef> or click Clean Up Now.',
        }
      : {
          cause: '该 Stash 暂存所属分支已被合并到主分支，或该暂存已搁置超过 3 个月且主分支已向前推进至少 15 个提交。',
          risk: '长期落后大量提交的陈旧暂存往往与最新主干严重冲突，继续保留容易误用过期代码。',
          suggestion: '建议确认暂存内代码已不再需要或已并入主分支后执行清理丢弃。',
          solution: '1. 复核该条 Stash 的改动摘要与文件差异\n2. 确认无用后点击「立即清理」或执行 git stash drop <stashRef>。',
        }
  }

  if (cardId === 'clean-worktrees') {
    return isEn
      ? {
          cause: 'This linked worktree either points to a missing folder on disk, a merged branch, or an abandoned diverged branch.',
          risk: 'Stale or missing worktree registrations lock branch names and waste disk/cognitive space.',
          suggestion: 'Remove or prune obsolete worktrees after confirming no uncommitted edits remain.',
          solution: '1. Verify worktree changes are committed or merged\n2. Click Clean Up Now or run git worktree remove / prune.',
        }
      : {
          cause: '该独立工作区对应目录已不存在，或绑定的分支已合并到主分支 / 长期废弃。',
          risk: '失效或闲置的工作区会持续占用磁盘空间与 Git 内部分支锁，妨碍日常分支清理。',
          suggestion: '确认无未提交改动后，建议清理该工作区记录或目录。',
          solution: '1. 确认工作区改动已合入主分支或不再需要\n2. 点击「立即清理」或执行 git worktree remove / prune。',
        }
  }

  if (cardId === 'review-stale-diverged-branches') {
    return isEn
      ? {
          cause: 'This branch has had no commits for 2-3+ months and has accumulated significant commit divergence relative to the primary branch.',
          risk: 'Long-abandoned diverged branches create heavy rebase/merge conflicts later and clutter the repository.',
          suggestion: 'Confirm with the author whether the feature is superseded or abandoned; keep only if still scheduled.',
          solution: '1. Check remaining unmerged commits on the branch\n2. Archive or delete if obsolete (git branch -D <branch>), or rebase onto primary if still active.',
        }
      : {
          cause: '该分支已超过 2-3 个月无新提交，且与主分支相差较多提交，存在明显的长期搁置偏离。',
          risk: '长期未维护且严重偏离主干的分支后续合流冲突极高，可能代表已废弃的实验或已改方案的需求。',
          suggestion: '请确认该分支是否仍有保留必要；若已废弃或被替代可确认删除，否则建议尽快变基对齐主分支。',
          solution: '1. 核对分支尚未合入主干的提交记录是否仍有价值\n2. 确认废弃后点击「立即清理」删除分支，或切回继续合流开发。',
        }
  }

  if (cardId === 'worktree-parallel-dev' || cardId.includes('worktree')) {
    return isEn
      ? {
          cause: 'Separate worktrees previously established for parallel feature development or urgent hotfixes have not been unregistered after completion.',
          risk: 'Multiple worktrees consume disk space and hold internal Git branch locks; remaining idle makes it easy to accidentally modify code in outdated directories.',
          suggestion: 'Inspect delivery status of worktrees; if merged and released, remove them promptly to keep the workspace clean.',
          solution:
            '1. Inspect development progress and untracked files in worktrees\n2. Remove delivered worktrees: git worktree remove <path>\n3. Run git worktree prune to clear stale metadata references.',
        }
      : {
          cause: '先前为并行处理多需求或紧急补丁建立了独立工作区，在任务结束后未被及时注销或收拢。',
          risk: '多工作区持续占用磁盘空间与 Git 内部分支锁；长时间闲置容易导致在过期工作目录中误改代码或误提变更。',
          suggestion: '建议检查各个独立工作区的代码交付状态，若已合并上线请及时注销移除，保持工作区干净清爽。',
          solution:
            '1. 检查各个独立工作区目录中的开发进度与未提交文件\n2. 对已完成交付的工作区执行移除清理：git worktree remove <path>\n3. 运行 git worktree prune 清除失效的元数据引用。',
        }
  }

  if (cardId === 'standard-project-organization' || cardId.includes('organization')) {
    return isEn
      ? {
          cause: 'Too many repositories accumulated in a single flat group or root directory, lacking layered categorization by business domain or SDK.',
          risk: 'High search cost during multi-repo collaboration; lack of clear boundaries when updating or inspecting projects.',
          suggestion: 'Use Yggi to smartly group and organize repositories by application architecture.',
          solution: '1. Organize repository domains (core backend, web frontend, shared SDK, devops)\n2. Plan group hierarchy and categorize in Workdesk settings.',
        }
      : {
          cause: '单一分组或根目录下累积了过多仓库，缺乏按业务域、微服务或 SDK 的分层分类。',
          risk: '团队多仓库并行协作时检索成本高，批量更新或检查时缺乏清晰边界，容易引发误操作或权限混乱。',
          suggestion: '建议使用 Yggi 按业务模块或应用形态进行智能分类分组治理。',
          solution: '1. 梳理当前分组中的仓库业务域（如核心后端、Web 前端、公用 SDK、运维脚本）\n2. 规划子分组层级并在工作台设置中执行批量归类整理。',
        }
  }

  if (cardId === 'standard-repo-hygiene' || cardId.includes('hygiene') || cardId.includes('standard')) {
    return isEn
      ? {
          cause: 'Current branch name does not adhere to conventional prefix formats (such as missing feature/, bugfix/, hotfix/).',
          risk: 'Non-standard branch naming creates collaboration confusion and prevents CI/CD pipelines from accurately discerning change intent.',
          suggestion: 'Rename the branch following semantic conventions (e.g., feature/<branch-name> or fix/<issue-name>).',
          solution:
            '1. Clarify branch responsibility and choose standard naming\n2. Rename local branch: git branch -m <oldBranch> feature/<new-name>\n3. Push new branch to remote and set tracking, removing obsolete remote branch.',
        }
      : {
          cause: '当前分支命名未遵循约定的规范格式（如缺少 feature/、bugfix/、hotfix/ 等语义前缀）。',
          risk: '非标准命名会导致团队协作混乱或 CI/CD 自动化流水线无法精确识别变更意图，增加代码审计与维护成本。',
          suggestion: '建议按照标准语义分支规范将分支重命名（例如 feature/<branch-name> 或 fix/<issue-name>）。',
          solution:
            '1. 明确分支职责并确定标准命名（例如 feature/<name> 或 bugfix/<name>）\n2. 重命名本地分支：git branch -m <oldBranch> feature/<new-name>\n3. 推送规范命名分支至远端并建立跟踪，清理废弃的旧分支。',
        }
  }

  if (cardId === 'code-review-pending-push' || cardId.includes('review') || cardId.includes('push')) {
    return isEn
      ? {
          cause: 'Local commits or staged changes exist but have not been pushed to the remote repository.',
          risk: 'Unpushed code only exists on local disk with single-point failure risk; collaborators cannot see current progress.',
          suggestion: 'Review commit log and file diffs, then push to corresponding remote branch when ready.',
          solution:
            '1. Review local unpushed commits: git log origin/<branch>..HEAD\n2. Check staged and unstaged changes for debug code or secrets\n3. Push to remote: git push origin <branch>.',
        }
      : {
          cause: '本地已生成新提交或存在已暂存变更，但尚未同步推送至远端托管平台。',
          risk: '未推送的代码仅存在于本地机器，存在单点丢失风险；其他协作者无法感知你当前的开发进展，可能引发重复开发。',
          suggestion: '建议复核改动提交记录与文件差异，确认无误后及时推送到对应远端分支。',
          solution:
            '1. 复核本地未推送的提交记录：git log origin/<branch>..HEAD\n2. 检查暂存区与未暂存改动，确保敏感信息或临时调试代码已剔除\n3. 验证通过后推送到远端：git push origin <branch>。',
        }
  }

  return isEn
    ? {
        cause: 'Deviations from standard collaborative workflows detected in local workspace or branch state.',
        risk: 'Unresolved issues may block subsequent integration builds or team collaboration.',
        suggestion: 'Refer to inspection results to review and sync or merge accordingly.',
        solution: 'Fetch remote state, inspect differences, and execute merge or standards alignment.',
      }
    : {
        cause: '检测到本地工作区或分支状态与预期的协同规范存在偏差。',
        risk: '未及时处理可能在后续集成构建或团队协作时产生阻碍。',
        suggestion: '请参考检查结论进行复核并执行相应同步或合流操作。',
        solution: '拉取远端状态，核对差异并执行合流或规范调整。',
      }
}

export function localizeWorkdeskSummary(summary: string, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  const s = summary.trim()
  if (!s) return s

  if (s.startsWith('分支命名未遵循规范')) {
    return t('workdesk.findings.branchNaming' as MessageKey)
  }
  if (s === '已与远程保持同步') return t('workdesk.findings.syncUpToDate' as MessageKey)
  if (s.startsWith('待核查（缺少远程跟踪分支')) return t('workdesk.findings.syncUnverified' as MessageKey)
  if (s.startsWith('本地与远程分叉')) return t('workdesk.findings.syncDiverged' as MessageKey)
  if (s === '本地工作区有未提交变更') return t('workdesk.findings.dirtyWorkspace' as MessageKey)
  if (s.startsWith('分支已被其他活动 Worktree 检出')) return t('workdesk.findings.checkedOutElsewhere' as MessageKey)
  if (s.startsWith('远程领先，可安全快进')) return t('workdesk.findings.remoteAhead' as MessageKey)
  if (s.startsWith('本地领先，包含未推送提交')) return t('workdesk.findings.localAhead' as MessageKey)
  if (s === '并行开发进行中') return t('workdesk.findings.parallelInProgress' as MessageKey)
  if (s.startsWith('本地分支与远端分叉')) return t('workdesk.findings.mergeDivergedFallback' as MessageKey)
  if (s === '未遵循团队研发规范') return t('workdesk.findings.standardFallback' as MessageKey)
  if (s === '待复核的提交或工作区改动') return t('workdesk.findings.reviewFallback' as MessageKey)

  const commitConvMatch = s.match(/^未推送提交不符合 Conventional Commits 规范 \("(.+)"\)$/)
  if (commitConvMatch) {
    return t('workdesk.findings.commitConvention' as MessageKey, { subject: commitConvMatch[1] })
  }

  const mergeDivMatch = s.match(/^本地与远端分支分叉 \(领先 (\d+) \/ 落后 (\d+)\)/)
  if (mergeDivMatch) {
    return t('workdesk.findings.mergeDiverged' as MessageKey, { ahead: mergeDivMatch[1], behind: mergeDivMatch[2] })
  }

  const pendingMatch = s.match(/^包含 (\d+) 个待推送提交/)
  if (pendingMatch) {
    return t('workdesk.findings.pendingCommits' as MessageKey, { count: pendingMatch[1] })
  }

  const uncommittedMatch = s.match(/^工作区有 (\d+) 个未提交修改 \(\+(\d+) \/ -(\d+)\)/)
  if (uncommittedMatch) {
    return t('workdesk.findings.uncommittedChanges' as MessageKey, {
      files: uncommittedMatch[1],
      ins: uncommittedMatch[2],
      del: uncommittedMatch[3],
    })
  }

  const worktreeMatch = s.match(/^独立工作树正在开发 \((.+)\)$/)
  if (worktreeMatch) {
    return t('workdesk.findings.activeWorktree' as MessageKey, { target: worktreeMatch[1] })
  }

  const staleMatch = s.match(/^分支超过 14 天未活动 \(领先 (\d+) \/ 落后 (\d+)\)$/)
  if (staleMatch) {
    return t('workdesk.findings.staleBranch' as MessageKey, { ahead: staleMatch[1], behind: staleMatch[2] })
  }

  const featureMatch = s.match(/^特性分支领先 (\d+) \/ 落后 (\d+) 个提交$/)
  if (featureMatch) {
    return t('workdesk.findings.featureBranchDelta' as MessageKey, { ahead: featureMatch[1], behind: featureMatch[2] })
  }

  const bloatedDetailMatch = s.match(/^分组「(.+)」堆叠了 (\d+) 个项目，且涵盖 (\d+) 个不同物理目录前缀/)
  if (bloatedDetailMatch) {
    return t('workdesk.findings.bloatedGroupDetail' as MessageKey, {
      group: bloatedDetailMatch[1],
      projects: bloatedDetailMatch[2],
      roots: bloatedDetailMatch[3],
    })
  }

  const bloatedMatch = s.match(/^分组包含 (\d+) 个项目/)
  if (bloatedMatch) {
    return t('workdesk.findings.bloatedGroup' as MessageKey, { count: bloatedMatch[1] })
  }

  const cleanMergedMatch = s.match(/^本地分支已合并到主分支 \((.+)\)，可一键清理$/)
  if (cleanMergedMatch) {
    return t('workdesk.findings.cleanMergedBranch' as MessageKey, { primaryBranch: cleanMergedMatch[1] })
  }

  const stashMergedOldMatch = s.match(/^暂存 (stash@\{\d+\}) 来源分支 \((.+)\) 已合并到主分支，且已超过 (\d+) 天并落后 (\d+) 个提交/)
  if (stashMergedOldMatch) {
    return t('workdesk.findings.cleanStashMergedAndOld' as MessageKey, {
      ref: stashMergedOldMatch[1],
      branch: stashMergedOldMatch[2],
      days: stashMergedOldMatch[3],
      commits: stashMergedOldMatch[4],
    })
  }

  const stashMergedMatch = s.match(/^暂存 (stash@\{\d+\}) 来源分支 \((.+)\) 已合并到主分支/)
  if (stashMergedMatch) {
    return t('workdesk.findings.cleanStashMerged' as MessageKey, {
      ref: stashMergedMatch[1],
      branch: stashMergedMatch[2],
    })
  }

  const stashOldMatch = s.match(/^暂存 (stash@\{\d+\}) 已超过 (\d+) 天且落后 (\d+) 个提交 \((.+)\)/)
  if (stashOldMatch) {
    return t('workdesk.findings.cleanStashOld' as MessageKey, {
      ref: stashOldMatch[1],
      days: stashOldMatch[2],
      commits: stashOldMatch[3],
      subject: stashOldMatch[4],
    })
  }

  const staleDivergedMatch = s.match(/^分支已超过 (\d+) 天未提交且与主分支相差 (\d+) 个提交 \(领先 (\d+) \/ 落后 (\d+)\)/)
  if (staleDivergedMatch) {
    return t('workdesk.findings.staleDivergedBranch' as MessageKey, {
      days: staleDivergedMatch[1],
      diff: staleDivergedMatch[2],
      ahead: staleDivergedMatch[3],
      behind: staleDivergedMatch[4],
    })
  }

  const wtMissingMatch = s.match(/^独立工作树 \((.+)\) 对应目录已不存在/)
  if (wtMissingMatch) {
    return t('workdesk.findings.cleanWorktreeMissing' as MessageKey, { target: wtMissingMatch[1] })
  }

  const wtMergedMatch = s.match(/^独立工作树 \((.+)\) 关联分支已合并到主分支 \((.+)\)/)
  if (wtMergedMatch) {
    return t('workdesk.findings.cleanWorktreeMerged' as MessageKey, { target: wtMergedMatch[1], primaryBranch: wtMergedMatch[2] })
  }

  const wtAbandonedMatch = s.match(/^独立工作树 \((.+)\) 关联分支长期未活动且已偏离主分支/)
  if (wtAbandonedMatch) {
    return t('workdesk.findings.cleanWorktreeAbandoned' as MessageKey, { target: wtAbandonedMatch[1] })
  }

  if (s.startsWith('未配置任何远程仓库或上游跟踪分支')) {
    return t('workdesk.findings.remoteHealthMissing' as MessageKey)
  }
  if (s.startsWith('未配置任何有效远程仓库地址')) {
    return t('workdesk.findings.remoteHealthNoUrl' as MessageKey)
  }
  if (s.startsWith('项目已在远端归档')) {
    return t('workdesk.findings.remoteHealthArchived' as MessageKey)
  }
  if (s.startsWith('远端代码仓库访问已禁用')) {
    return t('workdesk.findings.remoteHealthDisabled' as MessageKey)
  }
  if (s.startsWith('远端仓库不存在')) {
    return t('workdesk.findings.remoteHealthNotFound' as MessageKey)
  }
  if (s.startsWith('远端源已归档或不存在')) {
    return t('workdesk.findings.remoteHealthArchived' as MessageKey)
  }

  const caseCollisionMatch = s.match(/^Git 索引中存在大小写重名冲突 \((.+)\)/)
  if (caseCollisionMatch) {
    return t('workdesk.findings.caseCollision' as MessageKey, { paths: caseCollisionMatch[1] })
  }
  const caseRenameMatch = s.match(/^检测到仅大小写变更 \((.+?) -> (.+?)\)/)
  if (caseRenameMatch) {
    return t('workdesk.findings.caseRename' as MessageKey, { oldPath: caseRenameMatch[1], newPath: caseRenameMatch[2] })
  }
  if (s.startsWith('检测到 Git 路径大小写冲突或仅大小写变更')) {
    return t('workdesk.problemTitles.caseSensitivity' as MessageKey)
  }

  const secretMatch = s.match(/^(.+?):\s*(.+?)疑似包含敏感信息 \((.+?)\)(.*)$/)
  if (secretMatch) {
    const rawScope = secretMatch[2].trim()
    const rawReason = secretMatch[3].trim()
    const suffix = secretMatch[4] || ''
    const sample = t('workdesk.findings.sensitiveSecret' as MessageKey, { target: '', scope: '', reason: '' })
    const isNonCjkTarget = !/[\u4e00-\u9fff]/.test(sample)
    const scopeMap: Record<string, string> = {
      工作区改动: 'workspace changes',
      未推送提交说明: 'unpushed commit message',
      未推送提交改动: 'unpushed commit changes',
    }
    const localizedScope = isNonCjkTarget ? scopeMap[rawScope] || rawScope : rawScope
    const localizedReason = isNonCjkTarget ? rawReason.replace(/^疑似\s*/, 'suspected ').replace('硬编码密钥 / 密码字面量', 'hardcoded secret / password') : rawReason
    return `${t('workdesk.findings.sensitiveSecret' as MessageKey, {
      target: secretMatch[1],
      scope: localizedScope,
      reason: localizedReason,
    })}${suffix}`
  }
  if (s.startsWith('检测到疑似敏感信息或凭据泄露风险')) {
    return t('workdesk.findings.reviewFallback' as MessageKey)
  }

  return summary
}

/**
 * Localizes legacy prefixed item names such as `分组: <group>` generated by the clustering pass.
 */
export function localizeWorkdeskItemName(name: string, t: (key: MessageKey) => string): string {
  if (!name) return name
  if (name.startsWith('分组:')) {
    const label = t('workdesk.detail.targetProject') || 'Group'
    return `${label}: ${name.slice('分组:'.length).trim()}`
  }
  return name
}

export function getItemCardSummary(summary: string, t?: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  const localized = t ? localizeWorkdeskSummary(summary, t) : summary
  const aheadBehindMatch = localized.match(/((?:领先|ahead)\s*\d+\s*(?:\/|\band\b)?\s*(?:落后|behind)\s*\d+|\d+\s*ahead\s*\/\s*\d+\s*behind)/i)
  if (aheadBehindMatch) {
    return aheadBehindMatch[1]
  }
  const aheadMatch = localized.match(/((?:领先|ahead)\s*\d+|\d+\s*ahead)/i)
  if (aheadMatch) {
    return aheadMatch[1]
  }
  const behindMatch = localized.match(/((?:落后|behind)\s*\d+|\d+\s*behind)/i)
  if (behindMatch) {
    return behindMatch[1]
  }
  const firstClause = localized.split(/[，,。；;]/)[0]?.trim()
  return firstClause || localized
}

export function getItemProblemTitle(cardId: string, item: WorkItem, t: (key: MessageKey) => string): string {
  if (cardId === 'clean-merged-branches') {
    return t('workdesk.problemTitles.cleanMerged' as MessageKey)
  }
  if (cardId === 'clean-stale-stashes') {
    return t('workdesk.problemTitles.cleanStash' as MessageKey)
  }
  if (cardId === 'clean-worktrees') {
    return t('workdesk.problemTitles.cleanWorktree' as MessageKey)
  }
  if (cardId === 'remote-health-audit') {
    return t('workdesk.problemTitles.remoteHealth' as MessageKey)
  }
  if (cardId === 'standard-case-sensitivity') {
    return t('workdesk.problemTitles.caseSensitivity' as MessageKey)
  }
  if (cardId === 'review-sensitive-secrets') {
    return t('workdesk.problemTitles.sensitiveSecrets' as MessageKey)
  }
  if (cardId === 'review-stale-diverged-branches') {
    return t('workdesk.problemTitles.staleDiverged' as MessageKey)
  }
  if (cardId === 'merge-diverged-branches' || cardId.includes('merge')) {
    return t('workdesk.problemTitles.merge' as MessageKey)
  }
  if (cardId === 'sync-default-branches' || cardId.includes('sync')) {
    return t('workdesk.problemTitles.sync' as MessageKey)
  }
  if (cardId === 'worktree-parallel-dev' || cardId.includes('worktree')) {
    return t('workdesk.problemTitles.worktree' as MessageKey)
  }
  if (cardId === 'standard-project-organization' || cardId.includes('organization')) {
    return t('workdesk.problemTitles.organization' as MessageKey)
  }
  if (cardId === 'standard-repo-hygiene' || cardId.includes('hygiene') || cardId.includes('standard')) {
    return t('workdesk.problemTitles.standard' as MessageKey)
  }
  if (cardId === 'code-review-pending-push' || cardId.includes('review') || cardId.includes('push')) {
    return t('workdesk.problemTitles.review' as MessageKey)
  }
  const localizedSummary = localizeWorkdeskSummary(item.summary, t as (key: MessageKey, params?: Record<string, string | number>) => string)
  const firstClause = localizedSummary.split(/[，,。；;]/)[0]?.trim()
  return firstClause || t('workdesk.problemTitles.default' as MessageKey)
}
