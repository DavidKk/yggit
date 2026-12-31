import { workdeskCapabilityCht, workdeskCapabilityEn, type WorkdeskCapabilityMessages, workdeskCapabilityZh } from './workdesk-capability-locales'

export interface WorkdeskTooltipMessages extends WorkdeskCapabilityMessages {
  workdeskTipHazardOverlap?: string
  workdeskTipHazardEnv?: string
  workdeskTipHazardRevert?: string
  workdeskTipHazardCi?: string
  workdeskTipNodeMerge?: string
  workdeskTipNodeRevert?: string
  workdeskTipNodeHead?: string
  workdeskTipNodeRef?: string
  workdeskTipMergeInto?: string
  workdeskTipHeadBadge?: string
  workdeskTipTicketBadge?: string
  workdeskTipCommitTime?: string
  workdeskTipModuleChip?: string
  workdeskTipFileCount?: string
  workdeskTipTargetBranch?: string
  workdeskTipExtraRefs?: string
  workdeskTipAuthor?: string
  workdeskTipFoldCommits?: string
  workdeskTipRepoTotalCount?: string
  workdeskTipRepoFilteredCount?: string
  workdeskTipGroupRepoCount?: string
  workdeskTipBranchTotalCount?: string
  workdeskTipBranchFilteredCount?: string
  workdeskTipGroupBranchCount?: string
  workdeskTipBranchBehind?: string
  workdeskTipBranchStaleDays?: string
  workdeskTipBranchBaseTarget?: string
  workdeskTipBranchLastAuthor?: string
  workdeskTipHealthPolluted?: string
  workdeskTipHealthCollision?: string
  workdeskTipHealthDiverged?: string
  workdeskTipHealthClean?: string
  workdeskTipHealthPrimary?: string
  workdeskTipSampledCommitsCount?: string
  workdeskTipOpenInGit?: string
  workdeskTipBranchesTabTickets?: string
  workdeskTipBranchesTabAbnormal?: string
  workdeskTipBranchesTabTimeline?: string
  workdeskTipTicketRepoCount?: string
  workdeskTipPendingRisksCount?: string
  workdeskTipRiskFilterAll?: string
  workdeskTipRiskFilterError?: string
  workdeskTipRiskFilterWarn?: string
  workdeskTipHotspotModulesCount?: string
  workdeskTipHotspotModuleShare?: string
  workdeskTipBackEsc?: string
  workdeskTipCurrentBranch?: string
  workdeskTipShareDiagnosticLink?: string
  workdeskTipMarkVerified?: string
  workdeskTipUnmarkVerified?: string
  workdeskTipBadgeProgram?: string
  workdeskTipBadgeVerified?: string
  workdeskTipInvolvedRiskFile?: string
  workdeskTipLinesAdded?: string
  workdeskTipLinesDeleted?: string
  workdeskTipFileStatusM?: string
  workdeskTipFileStatusA?: string
  workdeskTipFileStatusD?: string
  workdeskTipFileStatusR?: string
  workdeskTipTapLineToMark?: string
}

export const workdeskTooltipEn: Required<WorkdeskTooltipMessages> = {
  ...workdeskCapabilityEn,
  workdeskTipHazardOverlap: 'Overlapping edit warning: multiple active branches modified the same file; verify before merging to avoid overwriting.',
  workdeskTipHazardEnv: 'Environment branch pollution: commits from a test/staging environment branch were merged into a feature or trunk branch.',
  workdeskTipHazardRevert: 'Revert warning: contains a revert commit or carries post-revert re-merge loss risk.',
  workdeskTipHazardCi: 'Gate or case-insensitive filename collision alert.',
  workdeskTipNodeMerge: 'Merge commit milestone',
  workdeskTipNodeRevert: 'Revert commit milestone',
  workdeskTipNodeHead: 'Current branch tip / trunk HEAD',
  workdeskTipNodeRef: 'Branch reference tip',
  workdeskTipMergeInto: 'Branch merge direction: {source} merged into {target}',
  workdeskTipHeadBadge: 'Latest commit pointed to by HEAD',
  workdeskTipTicketBadge: 'Linked ticket / requirement ID extracted from branch or commit: {id}',
  workdeskTipCommitTime: 'Committed at: {date}',
  workdeskTipModuleChip: 'Touched directory / module: {module} (click row to inspect changed files)',
  workdeskTipFileCount: '{count} changed files in this milestone',
  workdeskTipTargetBranch: 'Merged into target branch: {branch}',
  workdeskTipExtraRefs: 'Additional branches / refs pointing to this commit: {refs}',
  workdeskTipAuthor: 'Commit author: {author}',
  workdeskTipFoldCommits: '{count} consecutive linear commits ({range}) folded — click to expand individual commits',
  workdeskTipRepoTotalCount: 'Total tracked repositories: {total}',
  workdeskTipRepoFilteredCount: 'Showing {visible} matching of {total} repositories',
  workdeskTipGroupRepoCount: '{count} repositories in this folder',
  workdeskTipBranchTotalCount: 'Total active branches in this repository: {total}',
  workdeskTipBranchFilteredCount: 'Showing {visible} matching of {total} branches',
  workdeskTipGroupBranchCount: '{count} branches in this folder',
  workdeskTipBranchBehind: 'Approximately {count}+ commits behind trunk without syncing',
  workdeskTipBranchStaleDays: 'Inactive for {days} days since last commit',
  workdeskTipBranchBaseTarget: 'Base branch: {base} → Target branch: {target}',
  workdeskTipBranchLastAuthor: 'Last commit author: {author}',
  workdeskTipHealthPolluted: 'Polluted: mixed with commits from a test/staging environment branch',
  workdeskTipHealthCollision: 'Overlap: modifies files concurrently touched by another active branch',
  workdeskTipHealthDiverged: 'Far Behind: significantly behind trunk or stagnant without syncing',
  workdeskTipHealthClean: 'Healthy: clean baseline with no detected overlap or pollution',
  workdeskTipHealthPrimary: 'Primary trunk branch of this repository',
  workdeskTipSampledCommitsCount: 'Number of recent commits sampled in this milestone view: {count}',
  workdeskTipOpenInGit: 'Open this repository in the full PC Git Commit Graph workbench',
  workdeskTipBranchesTabTickets: 'Group active branches across repositories by shared ticket / requirement ID',
  workdeskTipBranchesTabAbnormal: 'List branches flagged with environment pollution, file overlap, or severe trunk divergence',
  workdeskTipBranchesTabTimeline: 'Chronological stream of recent branch merges across cached repositories',
  workdeskTipTicketRepoCount: 'Active branches for this ticket were detected across {count} repositories',
  workdeskTipPendingRisksCount: 'Unverified risk signals awaiting review: {count}',
  workdeskTipRiskFilterAll: 'Show all unverified risk signals',
  workdeskTipRiskFilterError: 'Show only high-risk anomalies (environment pollution, multi-file collisions)',
  workdeskTipRiskFilterWarn: 'Show only advisory warnings (diverged branches, single-file overlaps)',
  workdeskTipHotspotModulesCount: 'Active changed modules identified in recent sampled commits: {count}',
  workdeskTipHotspotModuleShare: '{module} accounts for {pct}% of sampled file modifications',
  workdeskTipBackEsc: 'Return to previous view (Esc)',
  workdeskTipCurrentBranch: 'Currently inspected branch: {branch}',
  workdeskTipShareDiagnosticLink: 'Copy a shareable deep link with diagnostic context and marked lines',
  workdeskTipMarkVerified: 'Mark this risk alert as verified and dismiss it from the active queue',
  workdeskTipUnmarkVerified: 'Reopen this risk alert back into the active review queue',
  workdeskTipBadgeProgram: 'Automatically detected by deterministic Git topology and diff checks',
  workdeskTipBadgeVerified: 'Reviewed and marked as verified by user',
  workdeskTipInvolvedRiskFile: 'This file directly triggered the flagged risk alert',
  workdeskTipLinesAdded: '{count} lines added',
  workdeskTipLinesDeleted: '{count} lines deleted',
  workdeskTipFileStatusM: 'File status: Modified (M)',
  workdeskTipFileStatusA: 'File status: Added (A)',
  workdeskTipFileStatusD: 'File status: Deleted (D)',
  workdeskTipFileStatusR: 'File status: Renamed (R)',
  workdeskTipTapLineToMark: 'Click line number to highlight and mark this line for sharing or quoting to Yggi',
}

export const workdeskTooltipZh: Required<WorkdeskTooltipMessages> = {
  ...workdeskCapabilityZh,
  workdeskTipHazardOverlap: '多分支同时改了同一文件，合入前留意覆盖风险',
  workdeskTipHazardEnv: '混入了测试/预发环境分支提交',
  workdeskTipHazardRevert: '包含回滚提交，留意二次合入丢代码',
  workdeskTipHazardCi: '门禁或大小写文件名冲突',
  workdeskTipNodeMerge: '合并节点',
  workdeskTipNodeRevert: '回滚节点',
  workdeskTipNodeHead: '当前最新提交 (HEAD)',
  workdeskTipNodeRef: '分支顶点',
  workdeskTipMergeInto: '{source} → {target}',
  workdeskTipHeadBadge: '最新提交 (HEAD)',
  workdeskTipTicketBadge: '关联需求号：{id}',
  workdeskTipCommitTime: '{date}',
  workdeskTipModuleChip: '改动模块：{module}',
  workdeskTipFileCount: '变更 {count} 个文件',
  workdeskTipTargetBranch: '合入目标：{branch}',
  workdeskTipExtraRefs: '其他分支：{refs}',
  workdeskTipAuthor: '作者：{author}',
  workdeskTipFoldCommits: '点击展开 {count} 次普通提交（{range}）',
  workdeskTipRepoTotalCount: '共 {total} 个仓库',
  workdeskTipRepoFilteredCount: '匹配 {visible} / {total} 个仓库',
  workdeskTipGroupRepoCount: '{count} 个仓库',
  workdeskTipBranchTotalCount: '共 {total} 条活跃分支',
  workdeskTipBranchFilteredCount: '匹配 {visible} / {total} 条分支',
  workdeskTipGroupBranchCount: '{count} 条分支',
  workdeskTipBranchBehind: '落后主干 {count}+ 次提交',
  workdeskTipBranchStaleDays: '{days} 天未更新',
  workdeskTipBranchBaseTarget: '{base} → {target}',
  workdeskTipBranchLastAuthor: '最后提交：{author}',
  workdeskTipHealthPolluted: '混入了测试/预发分支提交',
  workdeskTipHealthCollision: '与其他分支存在同文件重叠修改',
  workdeskTipHealthDiverged: '落后主干较多，长期未同步',
  workdeskTipHealthClean: '基线干净',
  workdeskTipHealthPrimary: '默认主干分支',
  workdeskTipSampledCommitsCount: '最近 {count} 个节点',
  workdeskTipOpenInGit: '在完整提交图谱中打开',
  workdeskTipBranchesTabTickets: '按需求单号跨仓聚合分支',
  workdeskTipBranchesTabAbnormal: '存在污染、同改或严重偏离的分支',
  workdeskTipBranchesTabTimeline: '跨仓近期合入记录',
  workdeskTipTicketRepoCount: '涉及 {count} 个仓库',
  workdeskTipPendingRisksCount: '{count} 项待核风险',
  workdeskTipRiskFilterAll: '全部待核风险',
  workdeskTipRiskFilterError: '高风险项',
  workdeskTipRiskFilterWarn: '需关注项',
  workdeskTipHotspotModulesCount: '共 {count} 个活跃版块',
  workdeskTipHotspotModuleShare: '{module} 改动占比 {pct}%',
  workdeskTipBackEsc: '返回上一级视图 (Esc)',
  workdeskTipCurrentBranch: '当前检视分支：{branch}',
  workdeskTipShareDiagnosticLink: '复制带诊断说明与标记行号的可分享核验链接',
  workdeskTipMarkVerified: '确认已核实无误，将该风险从待办队列中归档',
  workdeskTipUnmarkVerified: '撤销已核实状态，重新放回待核验风险队列',
  workdeskTipBadgeProgram: '由确定性 Git 拓扑与代码差异规则自动检测标记',
  workdeskTipBadgeVerified: '已由人工核验确认无风险',
  workdeskTipInvolvedRiskFile: '该文件是触发本次风险预警的涉事文件',
  workdeskTipLinesAdded: '新增 {count} 行代码',
  workdeskTipLinesDeleted: '删除 {count} 行代码',
  workdeskTipFileStatusM: '文件变更类型：修改 (Modified)',
  workdeskTipFileStatusA: '文件变更类型：新增 (Added)',
  workdeskTipFileStatusD: '文件变更类型：删除 (Deleted)',
  workdeskTipFileStatusR: '文件变更类型：重命名 (Renamed)',
  workdeskTipTapLineToMark: '点击行号可高亮标记该行，用于复制深链分享或引用给 Yggi',
}

export const workdeskTooltipCht: Required<WorkdeskTooltipMessages> = {
  ...workdeskCapabilityCht,
  workdeskTipHazardOverlap: '雙側重疊修改預警：多條活躍分支同時修改了相同檔案，合入前請核驗是否存在邏輯覆蓋。',
  workdeskTipHazardEnv: '環境分支污染預警：測試或預發環境分支的提交被反向合入了功能分支或主幹。',
  workdeskTipHazardRevert: '回滾變更預警：包含回滾提交，或存在回滾後二次合入靜默遺失程式碼風險。',
  workdeskTipHazardCi: '門禁異常或大小寫不敏感檔名碰撞告警。',
  workdeskTipNodeMerge: '合併提交節點（Merge Commit）',
  workdeskTipNodeRevert: '回滾提交節點（Revert Commit）',
  workdeskTipNodeHead: '目前分支頂端 / 主幹最新提交（HEAD）',
  workdeskTipNodeRef: '分支引用指向節點',
  workdeskTipMergeInto: '分支合入流向：將 {source} 合入 {target}',
  workdeskTipHeadBadge: '目前指向的最新提交（HEAD）',
  workdeskTipTicketBadge: '從分支名或提交紀錄識別的關聯需求/工單號：{id}',
  workdeskTipCommitTime: '提交時間：{date}',
  workdeskTipModuleChip: '該節點主要變動的目錄/模組：{module}（點擊該行可檢視具體變更檔案）',
  workdeskTipFileCount: '該節點共涉及 {count} 個變更檔案',
  workdeskTipTargetBranch: '合入目標分支：{branch}',
  workdeskTipExtraRefs: '同時指向該提交的其他分支/引用：{refs}',
  workdeskTipAuthor: '提交作者：{author}',
  workdeskTipFoldCommits: '已摺疊 {count} 次連續普通提交（範圍 {range}），點擊可展開逐條檢視',
  workdeskTipRepoTotalCount: '目前已接入的儲存庫總數：{total}',
  workdeskTipRepoFilteredCount: '目前篩選符合 {visible} 個 / 共 {total} 個儲存庫',
  workdeskTipGroupRepoCount: '該分組下包含 {count} 個儲存庫',
  workdeskTipBranchTotalCount: '目前儲存庫活躍分支總數：{total}',
  workdeskTipBranchFilteredCount: '目前篩選符合 {visible} 條 / 共 {total} 條分支',
  workdeskTipGroupBranchCount: '該目錄分組下包含 {count} 條分支',
  workdeskTipBranchBehind: '落後目標主幹約 {count}+ 個提交尚未同步',
  workdeskTipBranchStaleDays: '距最後一次提交已停滯 {days} 天',
  workdeskTipBranchBaseTarget: '基線分支：{base} → 目標合入分支：{target}',
  workdeskTipBranchLastAuthor: '最後提交作者：{author}',
  workdeskTipHealthPolluted: '基線混雜：混入了測試/預發等環境分支的提交',
  workdeskTipHealthCollision: '雙側碰撞：與其他活躍分支同時修改了相同檔案（存在重疊變動）',
  workdeskTipHealthDiverged: '嚴重偏離：落後主幹過多或長期未同步基線，合入易產生重度衝突',
  workdeskTipHealthClean: '狀態健康：基線乾淨，未偵測到污染或同改碰撞',
  workdeskTipHealthPrimary: '目前儲存庫的預設主幹分支',
  workdeskTipSampledCommitsCount: '目前脈絡抽樣載入的最近提交節點數：{count}',
  workdeskTipOpenInGit: '在 PC 端完整 Git 提交圖譜工作台中開啟此儲存庫',
  workdeskTipBranchesTabTickets: '按分支名中的需求/工單編號（如 JZY-xxxx）跨儲存庫聚合關聯分支',
  workdeskTipBranchesTabAbnormal: '彙整存在環境污染、雙側重疊修改或嚴重偏離主幹的異常分支',
  workdeskTipBranchesTabTimeline: '按時間倒序展示跨儲存庫近期合入主幹的里程碑紀錄',
  workdeskTipTicketRepoCount: '該需求目前在 {count} 個已巡檢儲存庫中偵測到活躍分支',
  workdeskTipPendingRisksCount: '目前尚未標記核銷的待核驗風險總數：{count}',
  workdeskTipRiskFilterAll: '展示全部待核驗風險項目',
  workdeskTipRiskFilterError: '僅展示高風險異常（如環境分支污染、多檔案重疊碰撞）',
  workdeskTipRiskFilterWarn: '僅展示需關注提醒（如分支偏離主幹、單檔案重疊修改）',
  workdeskTipHotspotModulesCount: '近期抽樣提交中識別出的活躍變動模組數：{count}',
  workdeskTipHotspotModuleShare: '{module} 模組佔近期抽樣檔案變動總次數的 {pct}%',
  workdeskTipBackEsc: '返回上一級檢視 (Esc)',
  workdeskTipCurrentBranch: '目前檢視分支：{branch}',
  workdeskTipShareDiagnosticLink: '複製帶診斷說明與標記行號的可分享核驗連結',
  workdeskTipMarkVerified: '確認已核實無誤，將該風險從待辦佇列中歸檔',
  workdeskTipUnmarkVerified: '撤銷已核實狀態，重新放回待核驗風險佇列',
  workdeskTipBadgeProgram: '由確定性 Git 拓撲與程式碼差異規則自動偵測標記',
  workdeskTipBadgeVerified: '已由人工核驗確認無風險',
  workdeskTipInvolvedRiskFile: '該檔案是觸發本次風險預警的涉事檔案',
  workdeskTipLinesAdded: '新增 {count} 行程式碼',
  workdeskTipLinesDeleted: '刪除 {count} 行程式碼',
  workdeskTipFileStatusM: '檔案變更類型：修改 (Modified)',
  workdeskTipFileStatusA: '檔案變更類型：新增 (Added)',
  workdeskTipFileStatusD: '檔案變更類型：刪除 (Deleted)',
  workdeskTipFileStatusR: '檔案變更類型：重新命名 (Renamed)',
  workdeskTipTapLineToMark: '點擊行號可高亮標記該行，用於複製深鏈分享或引用給 Yggi',
}
