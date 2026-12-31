import { workdeskTooltipCht, workdeskTooltipEn, type WorkdeskTooltipMessages, workdeskTooltipZh } from './workdesk-tooltip-locales'

export interface MobilePulseMessages extends WorkdeskTooltipMessages {
  mobileGateTitle?: string
  mobileGateDesc?: string
  mobileGateTargetBadge?: string
  mobileGateAuthBtn?: string
  mobileGateConnectTeamBtn?: string
  mobileGateHostBlocked?: string
  mobileHomeTitle?: string
  mobileHomeSearchPlaceholder?: string
  mobileHomeRecentSection?: string
  mobileHomeRemoteSection?: string
  mobileHomeConnectPlatformTitle?: string
  mobileHomeConnectPlatformDesc?: string
  mobileHomeEmptyRepos?: string
  mobileHomeSummaryInspected?: string
  mobileHomeSummaryActive?: string
  mobileHomeSummaryFlagged?: string
  mobileHomeWorkdeskShortcut?: string
  mobileSwitcherTitle?: string
  mobileSwitcherOpenBtn?: string
  mobileSwitcherCurrentBadge?: string
  mobileSwitcherWorkdeskLabel?: string
  mobileTabRisksAndBranches?: string
  mobileTabMacroDirection?: string
  mobileTabTimeline?: string
  mobileSignalsHeading?: string
  mobileSignalsHealthyBanner?: string
  mobileSignalBadgeProgram?: string
  mobileSignalBadgeRadar?: string
  mobileSignalBadgeVerified?: string
  mobileSignalVerifyBtn?: string
  mobileSignalPollutionTitle?: string
  mobileSignalPollutionReason?: string
  mobileSignalRemergeTitle?: string
  mobileSignalRemergeFallbackTitle?: string
  mobileSignalRemergeReason?: string
  mobileSignalCaseTitle?: string
  mobileSignalCaseReason?: string
  mobileSignalCollisionTitle?: string
  mobileSignalCollisionReason?: string
  mobileSignalDivergedTitle?: string
  mobileSignalDivergedBehindReason?: string
  mobileSignalDivergedAgeReason?: string
  mobileBranchesHeading?: string
  mobileBranchStatePolluted?: string
  mobileBranchStateCollision?: string
  mobileBranchStateDiverged?: string
  mobileBranchStateHealthy?: string
  mobileBranchPrimaryBadge?: string
  mobileBranchBehindLabel?: string
  mobileBranchStaleDaysLabel?: string
  mobileMacroBriefHeading?: string
  mobileMacroBriefBody?: string
  mobileMacroHotspotsHeading?: string
  mobileMacroBatchesHeading?: string
  mobileMacroCommitsUnit?: string
  mobileMacroFilesUnit?: string
  mobileVerifierTitle?: string
  mobileVerifierBackToRisks?: string
  mobileVerifierInvolvedFiles?: string
  mobileVerifierExpandAbove?: string
  mobileVerifierExpandBelow?: string
  mobileVerifierShowFullDiff?: string
  mobileVerifierNoDiffHint?: string
  mobileDecisionShareRisk?: string
  mobileDecisionMarkOk?: string
  mobileDecisionUnmarkOk?: string
  mobileDecisionAskYggi?: string
  mobileDecisionCopyLines?: string
  mobileDecisionClearLines?: string
  mobileDecisionMarkedToast?: string
  mobileDecisionSharedToast?: string
  mobileAgentHeroTitle?: string
  mobileAgentHeroSubtitle?: string
  mobileAgentHeroRepoSubtitle?: string
  mobileAgentChipAuditBranches?: string
  mobileAgentChipMacroSummary?: string
  mobileAgentChipInspectRisks?: string
  mobileAgentOpenSidebarBtn?: string
  mobileAgentQuoteBtn?: string
  mobileYggiSheetTitle?: string
  mobileYggiQuickImpact?: string
  mobileYggiQuickSanity?: string
  mobileYggiQuickSummary?: string
  mobileYggiInputPlaceholder?: string
  workdeskTabOverview?: string
  workdeskTabRisks?: string
  workdeskTabBranches?: string
  workdeskOpenInGitBtn?: string
  workdeskDesktopOnlyTitle?: string
  workdeskDesktopOnlyDesc?: string
  workdeskBackToOverviewBtn?: string
  workdeskActiveRunsHeading?: string
  workdeskAllProjectsLabel?: string
  workdeskSelectRepoPrompt?: string
  workdeskBranchesSubHeading?: string
  workdeskTreeSubHeading?: string
  workdeskShowBoardTasksBtn?: string
  workdeskNoRisksTitle?: string
  workdeskNoActiveRuns?: string
  workdeskOpenRepoRisksBtn?: string
  workdeskOpenRepoBranchesBtn?: string
  workdeskTrackedProjectsLabel?: string
  workdeskSidebarReposLabel?: string
  workdeskSidebarFocusRepo?: string
  workdeskSidebarFilterAria?: string
  workdeskSidebarFilterAll?: string
  workdeskSidebarFilterFlagged?: string
  workdeskSidebarFilterRecent?: string
  workdeskSidebarSearchAria?: string
  workdeskSidebarSearchPlaceholder?: string
  workdeskSidebarSearchClear?: string
  workdeskGlobalOverviewLabel?: string
  workdeskGlobalInspectionsLabel?: string
  workdeskGlobalInspectionsSubtitle?: string
  workdeskGlobalOverviewSubtitle?: string
  workdeskSnapshotUpdatedAgo?: string
  workdeskSnapshotEmpty?: string
  workdeskSnapshotScanningLabel?: string
  workdeskKpiErrors?: string
  workdeskKpiWarnings?: string
  workdeskKpiFlaggedRepos?: string
  workdeskKpiInspectedRepos?: string
  workdeskKpiRecentCommits?: string
  workdeskKpiMergesSuffix?: string
  workdeskKpiTopModule?: string
  workdeskTooltipKpiRecentCommits?: string
  workdeskTooltipKpiTopModule?: string
  workdeskGlobalTopRisksTitle?: string
  workdeskGlobalRankedReposTitle?: string
  workdeskGlobalModuleHotspotsTitle?: string
  workdeskOverviewExpandRisks?: string
  workdeskOverviewCollapseRisks?: string
  workdeskGlobalRecentMergesTitle?: string
  workdeskGlobalEmptyTitle?: string
  workdeskGlobalEmptyDesc?: string
  workdeskOverviewSummaryLabel?: string
  workdeskOverviewSummaryErrors?: string
  workdeskOverviewSummaryWarns?: string
  workdeskOverviewSummaryHealthy?: string
  workdeskOverviewFilterAll?: string
  workdeskOverviewFilterError?: string
  workdeskOverviewFilterWarn?: string
  workdeskOverviewSeverityError?: string
  workdeskOverviewSeverityWarn?: string
  workdeskOverviewActionDiff?: string
  workdeskOverviewActionVerify?: string
  workdeskOverviewViewAll?: string
  workdeskTooltipErrorCount?: string
  workdeskTooltipWarnCount?: string
  workdeskTooltipHealthy?: string
  workdeskTooltipRankedReposCount?: string
  workdeskTooltipRecentMergesCount?: string
  workdeskSidebarUngrouped?: string
  workdeskTooltipSnapshotPolicy?: string
  workdeskTooltipKpiErrors?: string
  workdeskTooltipKpiWarnings?: string
  workdeskTooltipKpiFlaggedRepos?: string
  workdeskTooltipKpiInspectedRepos?: string
  workdeskTooltipDefaultBranch?: string
  workdeskTooltipCommitHash?: string
  workdeskTooltipQuoteCommit?: string
  workdeskTooltipRecentInspectedFooter?: string
  workdeskTooltipRunningAgentsFooter?: string
  workdeskGlobalBranchesLabel?: string
  workdeskGlobalBranchesSubtitle?: string
  workdeskKpiActiveBranches?: string
  workdeskKpiAbnormalBranches?: string
  workdeskKpiDivergedBranches?: string
  workdeskKpiTicketGroups?: string
  workdeskTooltipKpiActiveBranches?: string
  workdeskTooltipKpiAbnormalBranches?: string
  workdeskTooltipKpiDivergedBranches?: string
  workdeskTooltipKpiTicketGroups?: string
  workdeskBranchesViewAbnormal?: string
  workdeskBranchesViewTickets?: string
  workdeskBranchesViewTimeline?: string
  workdeskBranchesNoAbnormal?: string
  workdeskBranchesNoTickets?: string
  workdeskBranchesRepoCountLabel?: string
  workdeskBranchSidebarLabel?: string
  workdeskBranchFocusCurrent?: string
  workdeskBranchFilterAll?: string
  workdeskMobileOpenRepos?: string
  workdeskMobileOpenDrawer?: string
  workdeskMobileLayerRepos?: string
  workdeskMobileLayerBranches?: string
  workdeskChangesFilesCount?: string
  workdeskChangesExpandHeight?: string
  workdeskChangesRestoreHeight?: string
  workdeskBackToTimeline?: string
  workdeskBackToRisksList?: string
  workdeskBackToOverview?: string
  workdeskBranchFilterAbnormal?: string
  workdeskBranchSearchPlaceholder?: string
  workdeskBranchViewDiff?: string
}

export const mobilePulseEn: Required<MobilePulseMessages> = {
  ...workdeskTooltipEn,
  mobileGateTitle: 'Authorize online to verify branch & code',
  mobileGateDesc: 'Sign in with OAuth to inspect branch flow sanity, program-flagged merge anomalies, and focused code evidence.',
  mobileGateTargetBadge: 'Verification Target',
  mobileGateAuthBtn: 'Authorize with {name}',
  mobileGateConnectTeamBtn: 'Sign in to Team Server',
  mobileGateHostBlocked: 'Online access for {host} is not enabled in this server allowlist.',
  mobileHomeTitle: 'Repository Pulse',
  mobileHomeSearchPlaceholder: 'Search remote repositories…',
  mobileHomeRecentSection: 'Recently Inspected',
  mobileHomeRemoteSection: 'Accessible Remote Repositories',
  mobileHomeConnectPlatformTitle: 'Connect Git Platform via OAuth',
  mobileHomeConnectPlatformDesc: 'Authorize once with GitLab or GitHub OAuth to browse repositories and verify branch risks.',
  mobileHomeEmptyRepos: 'No matching remote repositories found.',
  mobileHomeSummaryInspected: 'Inspected',
  mobileHomeSummaryActive: 'Active Repos',
  mobileHomeSummaryFlagged: 'Flagged',
  mobileHomeWorkdeskShortcut: 'Workdesk',
  mobileSwitcherTitle: 'Switch Repository',
  mobileSwitcherOpenBtn: 'Search',
  mobileSwitcherCurrentBadge: 'Current',
  mobileSwitcherWorkdeskLabel: 'Open Workdesk Board',
  mobileTabRisksAndBranches: 'Risks',
  mobileTabMacroDirection: 'Direction',
  mobileTabTimeline: 'Commits',
  mobileSignalsHeading: 'Program-Flagged Issues',
  mobileSignalsHealthyBanner: 'Active branch baselines are clean; no merge pollution or collision detected.',
  mobileSignalBadgeProgram: 'Program Check',
  mobileSignalBadgeRadar: 'Conflict Radar',
  mobileSignalBadgeVerified: 'Verified OK',
  mobileSignalVerifyBtn: 'Verify',
  mobileSignalPollutionTitle: '{source} environment branch merged into {target}',
  mobileSignalPollutionReason: 'Commit {short} merged integration branch "{source}" into "{target}", risking unverified environment code pollution.',
  mobileSignalRemergeTitle: 'Post-revert re-merge hazard ({branch})',
  mobileSignalRemergeFallbackTitle: 'Recent revert commit ({short})',
  mobileSignalRemergeReason: 'Trunk reverted "{title}"; re-merging the original branch without cherry-pick rebuild silently drops earlier changes.',
  mobileSignalCaseTitle: 'Case-insensitive filename collision ({file})',
  mobileSignalCaseReason: 'Paths "{prev}" and "{file}" differ only by case and will overwrite each other on macOS/Windows.',
  mobileSignalCollisionTitle: 'Dual-side touch warning: {first} & {second}',
  mobileSignalCollisionReason: 'Both streams modified {file}{more}, verify against unintended overwrite before merging.',
  mobileSignalDivergedTitle: 'Branch diverged from trunk: {branch}',
  mobileSignalDivergedBehindReason: 'Lagging {behind}+ commits behind {primary} without sync; stacking more edits risks heavy merge conflicts.',
  mobileSignalDivergedAgeReason: 'Inactive for {days} days without merging into {primary}; confirm whether to sync or archive.',
  mobileBranchesHeading: 'Active Branch Flow & Sanity',
  mobileBranchStatePolluted: 'Polluted Base',
  mobileBranchStateCollision: 'Overlap Warning',
  mobileBranchStateDiverged: 'Far Behind',
  mobileBranchStateHealthy: 'Clean Flow',
  mobileBranchPrimaryBadge: 'Trunk',
  mobileBranchBehindLabel: '{count}+ behind',
  mobileBranchStaleDaysLabel: '{days}d old',
  mobileMacroBriefHeading: 'Macro Evolution Summary',
  mobileMacroBriefBody: '{commits} recent commits ({merges} merges) on {primary}. Primary activity centers on {topModule} ({pct}% of sampled file touches).',
  mobileMacroHotspotsHeading: 'Active Module Hotspots',
  mobileMacroBatchesHeading: 'Feature Merge & Delivery Waves',
  mobileMacroCommitsUnit: '{count} commits',
  mobileMacroFilesUnit: '{count} files',
  mobileVerifierTitle: 'Evidence Verification',
  mobileVerifierBackToRisks: 'Back',
  mobileVerifierInvolvedFiles: 'Files ({current}/{total})',
  mobileVerifierExpandAbove: 'Show {count} lines hidden above',
  mobileVerifierExpandBelow: 'Show {count} lines hidden below',
  mobileVerifierShowFullDiff: 'Expand full file context',
  mobileVerifierNoDiffHint: 'Select an involved file above to inspect focused code lines.',
  mobileDecisionShareRisk: 'Share',
  mobileDecisionMarkOk: 'Verify',
  mobileDecisionUnmarkOk: 'Reopen',
  mobileDecisionAskYggi: 'Ask Yggi',
  mobileDecisionCopyLines: 'Copy {count}',
  mobileDecisionClearLines: 'Clear',
  mobileDecisionMarkedToast: 'Marked issue as verified (no risk)',
  mobileDecisionSharedToast: 'Copied diagnostic verification link',
  mobileAgentHeroTitle: 'Yggi Branch & Risk Copilot',
  mobileAgentHeroSubtitle: 'Tap a focus chip or use the bottom Yggi pill to diagnose branch sanity and merge risks.',
  mobileAgentHeroRepoSubtitle: 'Ready on {repo} ({branch}) · {signals} flagged, {branches} active branches',
  mobileAgentChipAuditBranches: 'Audit branch sanity',
  mobileAgentChipMacroSummary: 'Summarize trunk direction',
  mobileAgentChipInspectRisks: 'Diagnose {count} flagged risks',
  mobileAgentOpenSidebarBtn: 'Sidebar',
  mobileAgentQuoteBtn: 'Ask Yggi',
  mobileYggiSheetTitle: 'Yggi Risk & Trajectory Companion',
  mobileYggiQuickImpact: 'Is this flagged change a real bug or overwrite?',
  mobileYggiQuickSanity: 'How should we safely clean or sync this branch?',
  mobileYggiQuickSummary: 'Summarize the overall direction and risk of this change.',
  mobileYggiInputPlaceholder: 'Ask Yggi about this risk or branch…',
  workdeskTabOverview: 'Overview',
  workdeskTabRisks: 'Inspections',
  workdeskTabBranches: 'Branches',
  workdeskOpenInGitBtn: 'Graph',
  workdeskDesktopOnlyTitle: 'Desktop-only local workspace link',
  workdeskDesktopOnlyDesc: 'This link points to an uncommitted local worktree or offline repository. Please open it in Yggit on desktop.',
  workdeskBackToOverviewBtn: 'Overview',
  workdeskActiveRunsHeading: 'Running Agents',
  workdeskAllProjectsLabel: 'All Projects',
  workdeskSelectRepoPrompt: 'Select a repository from the left to inspect risk radar, branch sanity, and focused code slices.',
  workdeskBranchesSubHeading: 'Active Branches',
  workdeskTreeSubHeading: 'Milestone Tree',
  workdeskShowBoardTasksBtn: 'Tasks',
  workdeskNoRisksTitle: 'No flagged anomalies for this repository.',
  workdeskNoActiveRuns: 'No active Agent tasks right now.',
  workdeskOpenRepoRisksBtn: 'Risks',
  workdeskOpenRepoBranchesBtn: 'Branches',
  workdeskTrackedProjectsLabel: 'Tracked',
  workdeskSidebarReposLabel: 'Repositories',
  workdeskSidebarFocusRepo: 'Focus current repository',
  workdeskSidebarFilterAria: 'Filter repositories ({shortcut})',
  workdeskSidebarFilterAll: 'All repositories',
  workdeskSidebarFilterFlagged: 'Flagged only',
  workdeskSidebarFilterRecent: 'Recently inspected',
  workdeskSidebarSearchAria: 'Search repositories ({shortcut})',
  workdeskSidebarSearchPlaceholder: 'Search repos…',
  workdeskSidebarSearchClear: 'Clear and close search',
  workdeskGlobalOverviewLabel: 'All Repositories',
  workdeskGlobalInspectionsLabel: 'All Inspections',
  workdeskGlobalInspectionsSubtitle: 'Cross-repository branch hygiene, merge governance, and Agent watch task board.',
  workdeskGlobalOverviewSubtitle: 'Cross-repository snapshot summary (TTL-cached to avoid continuous recomputation).',
  workdeskSnapshotUpdatedAgo: 'Snapshot {age} ago',
  workdeskSnapshotEmpty: 'No snapshot yet',
  workdeskSnapshotScanningLabel: 'Updating ({count})',
  workdeskKpiErrors: 'High Risk',
  workdeskKpiWarnings: 'Needs Attention',
  workdeskKpiFlaggedRepos: 'Flagged Repos',
  workdeskKpiInspectedRepos: 'Inspected',
  workdeskKpiRecentCommits: 'Recent Commits',
  workdeskKpiMergesSuffix: '{count} merges',
  workdeskKpiTopModule: 'Top Changed Module',
  workdeskTooltipKpiRecentCommits: 'Recent sampled commits and branch merges on the trunk branch.',
  workdeskTooltipKpiTopModule: 'Primary module with the highest share of recent file changes.',
  workdeskGlobalTopRisksTitle: 'Cross-Repo Risk Queue',
  workdeskGlobalRankedReposTitle: 'Riskiest Repositories',
  workdeskGlobalModuleHotspotsTitle: 'Cross-Repo Module Hotspots',
  workdeskOverviewExpandRisks: 'All {count}',
  workdeskOverviewCollapseRisks: 'Collapse',
  workdeskGlobalRecentMergesTitle: 'Cross-Repo Recent Merges',
  workdeskGlobalEmptyTitle: 'No repository snapshots cached yet',
  workdeskGlobalEmptyDesc: 'Snapshots are populated passively in the background when authorized repositories are available.',
  workdeskOverviewSummaryLabel: 'Pulse Summary:',
  workdeskOverviewSummaryErrors: 'Detected {total} flagged risks; prioritize inspecting {errors} high-risk anomalies.',
  workdeskOverviewSummaryWarns: 'Detected {total} flagged risks; review branch baselines and overlapping edits.',
  workdeskOverviewSummaryHealthy: 'Trunk {branch} is healthy; no branch pollution or merge collisions detected.',
  workdeskOverviewFilterAll: 'All',
  workdeskOverviewFilterError: 'High Risk',
  workdeskOverviewFilterWarn: 'Needs Attention',
  workdeskOverviewSeverityError: 'High Risk',
  workdeskOverviewSeverityWarn: 'Attention',
  workdeskOverviewActionDiff: 'Diff',
  workdeskOverviewActionVerify: 'Verify',
  workdeskOverviewViewAll: 'View All',
  workdeskTooltipErrorCount: 'High risk: {count}',
  workdeskTooltipWarnCount: 'Needs attention: {count}',
  workdeskTooltipHealthy: 'No flagged risks',
  workdeskTooltipRankedReposCount: 'Cached snapshot repositories: {count}',
  workdeskTooltipRecentMergesCount: 'Recent merge records: {count}',
  workdeskSidebarUngrouped: 'Ungrouped',
  workdeskTooltipSnapshotPolicy: 'Passively refreshed every 20 min; unchanged branch heads are skipped automatically.',
  workdeskTooltipKpiErrors: 'Blocking or severe risks such as environment branch pollution, merge collisions, or post-revert drops.',
  workdeskTooltipKpiWarnings: 'Advisory warnings such as branches diverging from trunk or stale unmerged work.',
  workdeskTooltipKpiFlaggedRepos: 'Cached repositories with at least one unverified risk signal.',
  workdeskTooltipKpiInspectedRepos: 'Repositories with a cached local pulse snapshot out of total tracked.',
  workdeskTooltipDefaultBranch: 'Default trunk branch: {branch}',
  workdeskTooltipCommitHash: 'Commit hash: {hash}',
  workdeskTooltipQuoteCommit: 'Quote this commit to ask Yggi',
  workdeskTooltipRecentInspectedFooter: 'Recently opened or inspected repositories.',
  workdeskTooltipRunningAgentsFooter: 'Click to open the Yggi sidebar and view active Agent runs.',
  workdeskGlobalBranchesLabel: 'All Branches',
  workdeskGlobalBranchesSubtitle: 'Cross-repository branch sanity, ticket aggregation, and milestone stream (TTL-cached).',
  workdeskKpiActiveBranches: 'Active Branches',
  workdeskKpiAbnormalBranches: 'Abnormal',
  workdeskKpiDivergedBranches: 'Diverged',
  workdeskKpiTicketGroups: 'Tracked Tickets',
  workdeskTooltipKpiActiveBranches: 'Total active branches counted across cached repository snapshots.',
  workdeskTooltipKpiAbnormalBranches: 'Branches flagged with environment pollution, overlap collision, or severe divergence.',
  workdeskTooltipKpiDivergedBranches: 'Branches lagging far behind trunk without syncing.',
  workdeskTooltipKpiTicketGroups: 'Unique ticket IDs extracted from active branch names across repositories.',
  workdeskBranchesViewAbnormal: 'Abnormal',
  workdeskBranchesViewTickets: 'By Ticket',
  workdeskBranchesViewTimeline: 'Timeline',
  workdeskBranchesNoAbnormal: 'No polluted, colliding, or diverged branches detected across cached snapshots.',
  workdeskBranchesNoTickets: 'No ticket IDs detected in sampled branch names yet.',
  workdeskBranchesRepoCountLabel: '{count} repos',
  workdeskBranchSidebarLabel: 'Branches',
  workdeskBranchFocusCurrent: 'Focus current branch',
  workdeskBranchFilterAll: 'All branches',
  workdeskMobileOpenRepos: 'Switch repository',
  workdeskMobileOpenDrawer: 'Open navigation drawer',
  workdeskMobileLayerRepos: 'Repos',
  workdeskMobileLayerBranches: 'Branches',
  workdeskChangesFilesCount: 'Changed Files ({count})',
  workdeskChangesExpandHeight: 'Maximize sheet',
  workdeskChangesRestoreHeight: 'Restore sheet height',
  workdeskBackToTimeline: 'Back',
  workdeskBackToRisksList: 'Back',
  workdeskBackToOverview: 'Back',
  workdeskBranchFilterAbnormal: 'Abnormal only',
  workdeskBranchSearchPlaceholder: 'Search branches…',
  workdeskBranchViewDiff: 'Code Slice',
}

export const mobilePulseZh: Required<MobilePulseMessages> = {
  ...workdeskTooltipZh,
  mobileGateTitle: '在线授权核验分支与代码',
  mobileGateDesc: '通过 Git 平台 OAuth 一键授权后，即可查看分支合入合理性、程序标记风险点与聚焦代码证据。',
  mobileGateTargetBadge: '待核验目标',
  mobileGateAuthBtn: '使用 {name} 一键授权',
  mobileGateConnectTeamBtn: '登录团队服务',
  mobileGateHostBlocked: '当前服务端未开启 {host} 的在线访问白名单。',
  mobileHomeTitle: '仓库态势与风险总览',
  mobileHomeSearchPlaceholder: '搜索有权限的远端仓库…',
  mobileHomeRecentSection: '最近巡检',
  mobileHomeRemoteSection: '有权限的远端活跃仓库',
  mobileHomeConnectPlatformTitle: '通过 OAuth 连接代码托管平台',
  mobileHomeConnectPlatformDesc: '只需一次 OAuth 授权，即可在手机端巡检分支合理性、排查合并风险与核验代码切片。',
  mobileHomeEmptyRepos: '未找到匹配的远端仓库。',
  mobileHomeSummaryInspected: '最近巡检',
  mobileHomeSummaryActive: '活跃仓库',
  mobileHomeSummaryFlagged: '待核风险',
  mobileHomeWorkdeskShortcut: '工作台',
  mobileSwitcherTitle: '切换仓库',
  mobileSwitcherOpenBtn: '搜索',
  mobileSwitcherCurrentBadge: '当前',
  mobileSwitcherWorkdeskLabel: '前往巡检工作台',
  mobileTabRisksAndBranches: '风险与分支',
  mobileTabMacroDirection: '整体方向',
  mobileTabTimeline: '提交脉络',
  mobileSignalsHeading: '程序标记的问题点',
  mobileSignalsHealthyBanner: '当前活跃分支基线清晰，近期合并未检测到分支污染或碰撞异常。',
  mobileSignalBadgeProgram: '程序检测',
  mobileSignalBadgeRadar: '冲突雷达',
  mobileSignalBadgeVerified: '已核实无误',
  mobileSignalVerifyBtn: '核验',
  mobileSignalPollutionTitle: '{source} 环境分支混入 {target}',
  mobileSignalPollutionReason: '提交 {short} 将环境分支 "{source}" 反向合入了 "{target}"，可能夹带未验收测试代码污染基线。',
  mobileSignalRemergeTitle: '回滚后重合并风险 ({branch})',
  mobileSignalRemergeFallbackTitle: '近期存在回滚节点 ({short})',
  mobileSignalRemergeReason: '主干已执行 Revert "{title}"；若原分支未经重建直接二次合入，Git 将静默丢弃早先改动。',
  mobileSignalCaseTitle: '大小写文件名碰撞 ({file})',
  mobileSignalCaseReason: '路径 "{prev}" 与 "{file}" 仅大小写不同，在大小写不敏感文件系统将导致覆盖异常。',
  mobileSignalCollisionTitle: '双侧同改预警：{first} 与 {second}',
  mobileSignalCollisionReason: '两条脉络同时修改了 {file}{more}，合入前请核验是否存在逻辑互相覆盖。',
  mobileSignalDivergedTitle: '分支偏离主干：{branch}',
  mobileSignalDivergedBehindReason: '落后主干 {primary} 约 {behind}+ 个提交仍未同步基线，继续堆叠提交极易引发重度冲突。',
  mobileSignalDivergedAgeReason: '已滞留 {days} 天未更新或合入 {primary}，请确认是否需同步基线或归档清理。',
  mobileBranchesHeading: '活跃分支流向与合理性',
  mobileBranchStatePolluted: '基线混杂',
  mobileBranchStateCollision: '双侧碰撞',
  mobileBranchStateDiverged: '严重偏离',
  mobileBranchStateHealthy: '流向清晰',
  mobileBranchPrimaryBadge: '主干',
  mobileBranchBehindLabel: '落后 {count}+',
  mobileBranchStaleDaysLabel: '滞留 {days}天',
  mobileMacroBriefHeading: '整体演进简报',
  mobileMacroBriefBody: '主干 {primary} 近期共推进 {commits} 次提交（含 {merges} 次分支合入），主要演进重心集中在 {topModule} 模块（占抽样改动 {pct}%）。',
  mobileMacroHotspotsHeading: '活跃业务模块热度',
  mobileMacroBatchesHeading: '近期特性合入与推进批次',
  mobileMacroCommitsUnit: '{count} 次提交',
  mobileMacroFilesUnit: '{count} 个文件',
  mobileVerifierTitle: '证据切片核验',
  mobileVerifierBackToRisks: '返回',
  mobileVerifierInvolvedFiles: '涉事文件 ({current}/{total})',
  mobileVerifierExpandAbove: '展开上方隐藏的 {count} 行',
  mobileVerifierExpandBelow: '展开下方隐藏的 {count} 行',
  mobileVerifierShowFullDiff: '展开该文件完整上下文',
  mobileVerifierNoDiffHint: '请选择上方涉事文件核验具体代码片段。',
  mobileDecisionShareRisk: '转发',
  mobileDecisionMarkOk: '已核实',
  mobileDecisionUnmarkOk: '恢复',
  mobileDecisionAskYggi: '问 Yggi',
  mobileDecisionCopyLines: '复制 {count} 行',
  mobileDecisionClearLines: '清空',
  mobileDecisionMarkedToast: '已标记为人工核实无风险',
  mobileDecisionSharedToast: '已复制带诊断说明与代码锚点的分享链接',
  mobileAgentHeroTitle: 'Yggi 分支与风险智能诊断',
  mobileAgentHeroSubtitle: '点击快捷诊断或唤醒底部小药丸 / 右侧栏，随时核查分支合理性与合入隐患。',
  mobileAgentHeroRepoSubtitle: '当前聚焦 {repo} ({branch}) · {signals} 项程序标记 · {branches} 条活跃分支',
  mobileAgentChipAuditBranches: '巡检分支合入合理性',
  mobileAgentChipMacroSummary: '解读主干整体方向',
  mobileAgentChipInspectRisks: '深度诊断 {count} 项风险',
  mobileAgentOpenSidebarBtn: '侧栏',
  mobileAgentQuoteBtn: '问 Yggi',
  mobileYggiSheetTitle: 'Yggi 风险核验与态势伴读',
  mobileYggiQuickImpact: '这处被标记的改动真有覆盖或缺陷风险吗？',
  mobileYggiQuickSanity: '这条分支怎样同步或剥离污染最安全？',
  mobileYggiQuickSummary: '帮我总结这次合入的整体方向与潜在影响面',
  mobileYggiInputPlaceholder: '向 Yggi 追问该风险点或分支影响…',
  workdeskTabOverview: '全局态势',
  workdeskTabRisks: '巡检看板',
  workdeskTabBranches: '分支与脉络',
  workdeskOpenInGitBtn: '提交图谱',
  workdeskDesktopOnlyTitle: '此链接仅限桌面端打开',
  workdeskDesktopOnlyDesc: '该链接指向桌面本地未提交工作区或离线仓库，请在电脑端 Yggit 打开。',
  workdeskBackToOverviewBtn: '返回工作台',
  workdeskActiveRunsHeading: '运行中的 Agent',
  workdeskAllProjectsLabel: '全部项目',
  workdeskSelectRepoPrompt: '从左侧选择仓库或风险条目，即可在此同屏核验聚焦代码切片。',
  workdeskBranchesSubHeading: '活跃分支合理性',
  workdeskTreeSubHeading: '单轴里程碑脉络',
  workdeskShowBoardTasksBtn: '巡检看板',
  workdeskNoRisksTitle: '当前仓库暂无程序标记的风险异常。',
  workdeskNoActiveRuns: '当前没有运行中的 Agent 任务。',
  workdeskOpenRepoRisksBtn: '风险',
  workdeskOpenRepoBranchesBtn: '脉络',
  workdeskTrackedProjectsLabel: '已接入',
  workdeskSidebarReposLabel: '仓库',
  workdeskSidebarFocusRepo: '定位到当前项目',
  workdeskSidebarFilterAria: '筛选仓库 ({shortcut})',
  workdeskSidebarFilterAll: '全部仓库',
  workdeskSidebarFilterFlagged: '仅看有风险',
  workdeskSidebarFilterRecent: '最近巡检',
  workdeskSidebarSearchAria: '搜索仓库 ({shortcut})',
  workdeskSidebarSearchPlaceholder: '搜索仓库…',
  workdeskSidebarSearchClear: '清空并关闭搜索',
  workdeskGlobalOverviewLabel: '全部仓库总览',
  workdeskGlobalInspectionsLabel: '全部巡检总览',
  workdeskGlobalInspectionsSubtitle: '跨仓库分支卫生、合并治理与 Agent 盯防任务看板。',
  workdeskGlobalOverviewSubtitle: '跨仓库轻量快照汇总（TTL 缓存 + Head SHA 短路，避免持续重算）。',
  workdeskSnapshotUpdatedAgo: '快照于 {age} 前',
  workdeskSnapshotEmpty: '暂无快照',
  workdeskSnapshotScanningLabel: '更新中 ({count})',
  workdeskKpiErrors: '高风险项',
  workdeskKpiWarnings: '需关注项',
  workdeskKpiFlaggedRepos: '风险仓库',
  workdeskKpiInspectedRepos: '已巡检仓库',
  workdeskKpiRecentCommits: '近期推进提交',
  workdeskKpiMergesSuffix: '含 {count} 合入',
  workdeskKpiTopModule: '最热改动模块',
  workdeskTooltipKpiRecentCommits: '当前主干近期抽样窗口内的提交数与分支合入次数。',
  workdeskTooltipKpiTopModule: '近期文件改动占比最高的业务模块。',
  workdeskGlobalTopRisksTitle: '跨仓待核风险队列',
  workdeskGlobalRankedReposTitle: '风险仓库排行',
  workdeskGlobalModuleHotspotsTitle: '跨仓活跃模块热度',
  workdeskOverviewExpandRisks: '全部 {count} 项',
  workdeskOverviewCollapseRisks: '收起',
  workdeskGlobalRecentMergesTitle: '跨仓近期合入动态',
  workdeskGlobalEmptyTitle: '暂无缓存的仓库快照',
  workdeskGlobalEmptyDesc: '快照会在后台按 TTL 被动更新，无需手动触发扫描。',
  workdeskOverviewSummaryLabel: '巡检摘要：',
  workdeskOverviewSummaryErrors: '发现 {total} 项待核风险，建议优先检查 {errors} 处高风险异常。',
  workdeskOverviewSummaryWarns: '发现 {total} 项待核风险，建议关注分支基线与潜在重叠改动。',
  workdeskOverviewSummaryHealthy: '当前主干 {branch} 运行平稳，近期合入未检测到分支污染或碰撞异常。',
  workdeskOverviewFilterAll: '全部',
  workdeskOverviewFilterError: '高风险',
  workdeskOverviewFilterWarn: '需关注',
  workdeskOverviewSeverityError: '高风险',
  workdeskOverviewSeverityWarn: '需关注',
  workdeskOverviewActionDiff: '差异',
  workdeskOverviewActionVerify: '核验',
  workdeskOverviewViewAll: '全部',
  workdeskTooltipErrorCount: '高风险项：{count}',
  workdeskTooltipWarnCount: '需关注项：{count}',
  workdeskTooltipHealthy: '暂无待核风险',
  workdeskTooltipRankedReposCount: '已缓存快照仓库数：{count}',
  workdeskTooltipRecentMergesCount: '近期合入记录数：{count}',
  workdeskSidebarUngrouped: '未分组',
  workdeskTooltipSnapshotPolicy: '每 20 分钟在后台被动更新，默认分支 Head SHA 未变化时自动跳过重算。',
  workdeskTooltipKpiErrors: '高风险异常：环境分支污染、双侧合并碰撞、回滚后重合并丢代码等。',
  workdeskTooltipKpiWarnings: '需关注提示：分支落后偏离主干、长期滞留未合并等。',
  workdeskTooltipKpiFlaggedRepos: '至少存在 1 项待核风险的已快照仓库数。',
  workdeskTooltipKpiInspectedRepos: '已生成本地快照的仓库数 / 当前接入总仓库数。',
  workdeskTooltipDefaultBranch: '默认主干分支：{branch}',
  workdeskTooltipCommitHash: '提交哈希：{hash}',
  workdeskTooltipQuoteCommit: '引用此提交向 Yggi 提问',
  workdeskTooltipRecentInspectedFooter: '最近查看或巡检过的仓库数。',
  workdeskTooltipRunningAgentsFooter: '点击打开右侧 Yggi 侧栏查看运行中的 Agent 任务。',
  workdeskGlobalBranchesLabel: '全部分支总览',
  workdeskGlobalBranchesSubtitle: '跨仓库分支合理性、需求聚合与里程碑脉络汇总（复用 TTL 快照）。',
  workdeskKpiActiveBranches: '活跃分支',
  workdeskKpiAbnormalBranches: '异常分支',
  workdeskKpiDivergedBranches: '偏离主干',
  workdeskKpiTicketGroups: '追踪需求数',
  workdeskTooltipKpiActiveBranches: '所有已快照仓库中统计到的活跃分支总数。',
  workdeskTooltipKpiAbnormalBranches: '被标记为基线混杂、双侧碰撞或严重偏离的分支数。',
  workdeskTooltipKpiDivergedBranches: '落后主干过多或长期滞留未同步的分支数。',
  workdeskTooltipKpiTicketGroups: '从活跃分支名中自动提取的唯一需求编号（如 JZY-xxxx）数量。',
  workdeskBranchesViewAbnormal: '异常分支',
  workdeskBranchesViewTickets: '按需求聚合',
  workdeskBranchesViewTimeline: '跨仓脉络',
  workdeskBranchesNoAbnormal: '已缓存快照的仓库中暂无污染、碰撞或严重偏离的分支。',
  workdeskBranchesNoTickets: '抽样分支名中暂未识别到需求编号。',
  workdeskBranchesRepoCountLabel: '{count} 个仓库',
  workdeskBranchSidebarLabel: '分支',
  workdeskBranchFocusCurrent: '定位到当前分支',
  workdeskBranchFilterAll: '全部分支',
  workdeskMobileOpenRepos: '切换项目',
  workdeskMobileOpenDrawer: '打开侧栏导航',
  workdeskMobileLayerRepos: '项目',
  workdeskMobileLayerBranches: '分支',
  workdeskChangesFilesCount: '变更文件 ({count})',
  workdeskChangesExpandHeight: '拉高面板',
  workdeskChangesRestoreHeight: '恢复半屏',
  workdeskBackToTimeline: '返回',
  workdeskBackToRisksList: '返回',
  workdeskBackToOverview: '返回',
  workdeskBranchFilterAbnormal: '仅看异常',
  workdeskBranchSearchPlaceholder: '搜索分支…',
  workdeskBranchViewDiff: '代码切片',
}

export const mobilePulseCht: Required<MobilePulseMessages> = {
  ...workdeskTooltipCht,
  mobileGateTitle: '線上授權核驗分支與程式碼',
  mobileGateDesc: '透過 Git 平台 OAuth 一鍵授權後，即可檢視分支合入合理性、程式標記風險點與聚焦程式碼證據。',
  mobileGateTargetBadge: '待核驗目標',
  mobileGateAuthBtn: '使用 {name} 一鍵授權',
  mobileGateConnectTeamBtn: '登入團隊服務',
  mobileGateHostBlocked: '目前伺服端未開啟 {host} 的線上存取白名單。',
  mobileHomeTitle: '儲存庫態勢與風險總覽',
  mobileHomeSearchPlaceholder: '搜尋有權限的遠端儲存庫…',
  mobileHomeRecentSection: '最近巡檢',
  mobileHomeRemoteSection: '有權限的遠端活躍儲存庫',
  mobileHomeConnectPlatformTitle: '透過 OAuth 連接程式碼託管平台',
  mobileHomeConnectPlatformDesc: '只需一次 OAuth 授權，即可在手機端巡檢分支合理性、排查合併風險與核驗程式碼切片。',
  mobileHomeEmptyRepos: '找不到相符的遠端儲存庫。',
  mobileHomeSummaryInspected: '最近巡檢',
  mobileHomeSummaryActive: '活躍儲存庫',
  mobileHomeSummaryFlagged: '待核風險',
  mobileHomeWorkdeskShortcut: '工作台',
  mobileSwitcherTitle: '切換儲存庫',
  mobileSwitcherOpenBtn: '搜尋',
  mobileSwitcherCurrentBadge: '目前',
  mobileSwitcherWorkdeskLabel: '前往巡檢工作台',
  mobileTabRisksAndBranches: '風險與分支',
  mobileTabMacroDirection: '整體方向',
  mobileTabTimeline: '提交脈絡',
  mobileSignalsHeading: '程式標記的問題點',
  mobileSignalsHealthyBanner: '目前活躍分支基線清晰，近期合併未偵測到分支污染或碰撞異常。',
  mobileSignalBadgeProgram: '程式偵測',
  mobileSignalBadgeRadar: '衝突雷達',
  mobileSignalBadgeVerified: '已核實無誤',
  mobileSignalVerifyBtn: '核驗',
  mobileSignalPollutionTitle: '{source} 環境分支混入 {target}',
  mobileSignalPollutionReason: '提交 {short} 將環境分支 "{source}" 反向合入了 "{target}"，可能夾帶未驗收測試程式碼污染基線。',
  mobileSignalRemergeTitle: '回滾後重新合併風險 ({branch})',
  mobileSignalRemergeFallbackTitle: '近期存在回滾節點 ({short})',
  mobileSignalRemergeReason: '主幹已執行 Revert "{title}"；若原分支未經重建直接二次合入，Git 將靜默丟棄早先變動。',
  mobileSignalCaseTitle: '大小寫檔名碰撞 ({file})',
  mobileSignalCaseReason: '路徑 "{prev}" 與 "{file}" 僅大小寫不同，在大小寫不敏感檔案系統將導致覆蓋異常。',
  mobileSignalCollisionTitle: '雙側同改預警：{first} 與 {second}',
  mobileSignalCollisionReason: '兩條脈絡同時修改了 {file}{more}，合入前請核驗是否存在邏輯互相覆蓋。',
  mobileSignalDivergedTitle: '分支偏離主幹：{branch}',
  mobileSignalDivergedBehindReason: '落後主幹 {primary} 約 {behind}+ 個提交仍未同步基線，繼續堆疊提交極易引發重度衝突。',
  mobileSignalDivergedAgeReason: '已滯留 {days} 天未更新或合入 {primary}，請確認是否需同步基線或封存清理。',
  mobileBranchesHeading: '活躍分支流向與合理性',
  mobileBranchStatePolluted: '基線混雜',
  mobileBranchStateCollision: '雙側碰撞',
  mobileBranchStateDiverged: '嚴重偏離',
  mobileBranchStateHealthy: '流向清晰',
  mobileBranchPrimaryBadge: '主幹',
  mobileBranchBehindLabel: '落後 {count}+',
  mobileBranchStaleDaysLabel: '滯留 {days}天',
  mobileMacroBriefHeading: '整體演進簡報',
  mobileMacroBriefBody: '主幹 {primary} 近期共推進 {commits} 次提交（含 {merges} 次分支合入），主要演進重心集中在 {topModule} 模組（佔抽樣變動 {pct}%）。',
  mobileMacroHotspotsHeading: '活躍業務模組熱度',
  mobileMacroBatchesHeading: '近期特性合入與推進批次',
  mobileMacroCommitsUnit: '{count} 次提交',
  mobileMacroFilesUnit: '{count} 個檔案',
  mobileVerifierTitle: '證據切片核驗',
  mobileVerifierBackToRisks: '返回',
  mobileVerifierInvolvedFiles: '涉事檔案 ({current}/{total})',
  mobileVerifierExpandAbove: '展開上方隱藏的 {count} 行',
  mobileVerifierExpandBelow: '展開下方隱藏的 {count} 行',
  mobileVerifierShowFullDiff: '展開該檔案完整上下文',
  mobileVerifierNoDiffHint: '請選擇上方涉事檔案核驗具體程式碼片段。',
  mobileDecisionShareRisk: '轉發',
  mobileDecisionMarkOk: '已核實',
  mobileDecisionUnmarkOk: '恢復',
  mobileDecisionAskYggi: '問 Yggi',
  mobileDecisionCopyLines: '複製 {count} 行',
  mobileDecisionClearLines: '清空',
  mobileDecisionMarkedToast: '已標記為人工核實無風險',
  mobileDecisionSharedToast: '已複製帶診斷說明與程式碼錨點的分享連結',
  mobileAgentHeroTitle: 'Yggi 分支與風險智慧診斷',
  mobileAgentHeroSubtitle: '點擊快捷診斷或喚醒底部小藥丸 / 右側欄，隨時核查分支合理性與合入隱患。',
  mobileAgentHeroRepoSubtitle: '目前聚焦 {repo} ({branch}) · {signals} 項程式標記 · {branches} 條活躍分支',
  mobileAgentChipAuditBranches: '巡檢分支合入合理性',
  mobileAgentChipMacroSummary: '解讀主幹整體方向',
  mobileAgentChipInspectRisks: '深度診斷 {count} 項風險',
  mobileAgentOpenSidebarBtn: '側欄',
  mobileAgentQuoteBtn: '問 Yggi',
  mobileYggiSheetTitle: 'Yggi 風險核驗與態勢伴讀',
  mobileYggiQuickImpact: '這處被標記的變動真有覆蓋或缺陷風險嗎？',
  mobileYggiQuickSanity: '這條分支怎樣同步或剝離污染最安全？',
  mobileYggiQuickSummary: '幫我總結這次合入的整體方向與潛在影響面',
  mobileYggiInputPlaceholder: '向 Yggi 追問該風險點或分支影響…',
  workdeskTabOverview: '全局態勢',
  workdeskTabRisks: '巡檢看板',
  workdeskTabBranches: '分支與脈絡',
  workdeskOpenInGitBtn: '提交圖譜',
  workdeskDesktopOnlyTitle: '此連結僅限桌面端開啟',
  workdeskDesktopOnlyDesc: '該連結指向桌面本機未提交工作區或離線儲存庫，請在電腦端 Yggit 開啟。',
  workdeskBackToOverviewBtn: '返回工作台',
  workdeskActiveRunsHeading: '執行中的 Agent',
  workdeskAllProjectsLabel: '全部專案',
  workdeskSelectRepoPrompt: '從左側選擇儲存庫或風險項目，即可在此同屏核驗聚焦程式碼切片。',
  workdeskBranchesSubHeading: '活躍分支合理性',
  workdeskTreeSubHeading: '單軸里程碑脈絡',
  workdeskShowBoardTasksBtn: '巡檢看板',
  workdeskNoRisksTitle: '目前儲存庫暫無程式標記的風險異常。',
  workdeskNoActiveRuns: '目前沒有執行中的 Agent 任務。',
  workdeskOpenRepoRisksBtn: '風險',
  workdeskOpenRepoBranchesBtn: '脈絡',
  workdeskTrackedProjectsLabel: '已接入',
  workdeskSidebarReposLabel: '儲存庫',
  workdeskSidebarFocusRepo: '定位到目前專案',
  workdeskSidebarFilterAria: '篩選儲存庫 ({shortcut})',
  workdeskSidebarFilterAll: '全部儲存庫',
  workdeskSidebarFilterFlagged: '僅看有風險',
  workdeskSidebarFilterRecent: '最近巡檢',
  workdeskSidebarSearchAria: '搜尋儲存庫 ({shortcut})',
  workdeskSidebarSearchPlaceholder: '搜尋儲存庫…',
  workdeskSidebarSearchClear: '清空並關閉搜尋',
  workdeskGlobalOverviewLabel: '全部儲存庫總覽',
  workdeskGlobalInspectionsLabel: '全部巡檢總覽',
  workdeskGlobalInspectionsSubtitle: '跨儲存庫分支衛生、合併治理與 Agent 盯防任務看板。',
  workdeskGlobalOverviewSubtitle: '跨儲存庫輕量快照彙整（TTL 快取 + Head SHA 短路，避免持續重算）。',
  workdeskSnapshotUpdatedAgo: '快照於 {age} 前',
  workdeskSnapshotEmpty: '暫無快照',
  workdeskSnapshotScanningLabel: '更新中 ({count})',
  workdeskKpiErrors: '高風險項目',
  workdeskKpiWarnings: '需關注項目',
  workdeskKpiFlaggedRepos: '風險儲存庫',
  workdeskKpiInspectedRepos: '已巡檢儲存庫',
  workdeskKpiRecentCommits: '近期推進提交',
  workdeskKpiMergesSuffix: '含 {count} 合入',
  workdeskKpiTopModule: '最熱變動模組',
  workdeskTooltipKpiRecentCommits: '目前主幹近期抽樣視窗內的提交數與分支合入次數。',
  workdeskTooltipKpiTopModule: '近期檔案變動佔比最高的業務模組。',
  workdeskGlobalTopRisksTitle: '跨倉待核風險佇列',
  workdeskGlobalRankedReposTitle: '風險儲存庫排行',
  workdeskGlobalModuleHotspotsTitle: '跨倉活躍模組熱度',
  workdeskOverviewExpandRisks: '全部 {count} 項',
  workdeskOverviewCollapseRisks: '收合',
  workdeskGlobalRecentMergesTitle: '跨倉近期合入動態',
  workdeskGlobalEmptyTitle: '暫無快取的儲存庫快照',
  workdeskGlobalEmptyDesc: '快照會在背景依 TTL 被動更新，無需手動觸發掃描。',
  workdeskOverviewSummaryLabel: '巡檢摘要：',
  workdeskOverviewSummaryErrors: '發現 {total} 項待核風險，建議優先檢查 {errors} 處高風險異常。',
  workdeskOverviewSummaryWarns: '發現 {total} 項待核風險，建議關注分支基線與潛在重疊變動。',
  workdeskOverviewSummaryHealthy: '目前主幹 {branch} 運行平穩，近期合入未偵測到分支污染或碰撞異常。',
  workdeskOverviewFilterAll: '全部',
  workdeskOverviewFilterError: '高風險',
  workdeskOverviewFilterWarn: '需關注',
  workdeskOverviewSeverityError: '高風險',
  workdeskOverviewSeverityWarn: '需關注',
  workdeskOverviewActionDiff: '差異',
  workdeskOverviewActionVerify: '核驗',
  workdeskOverviewViewAll: '全部',
  workdeskTooltipErrorCount: '高風險項目：{count}',
  workdeskTooltipWarnCount: '需關注項目：{count}',
  workdeskTooltipHealthy: '暫無待核風險',
  workdeskTooltipRankedReposCount: '已快取快照儲存庫數：{count}',
  workdeskTooltipRecentMergesCount: '近期合入紀錄數：{count}',
  workdeskSidebarUngrouped: '未分組',
  workdeskTooltipSnapshotPolicy: '每 20 分鐘於背景被動更新，預設分支 Head SHA 未變動時自動跳過重算。',
  workdeskTooltipKpiErrors: '高風險異常：環境分支污染、雙側合併碰撞、回滾後重新合併遺失程式碼等。',
  workdeskTooltipKpiWarnings: '需關注提示：分支落後偏離主幹、長期滯留未合併等。',
  workdeskTooltipKpiFlaggedRepos: '至少存在 1 項待核風險的已快照儲存庫數。',
  workdeskTooltipKpiInspectedRepos: '已產生本機快照的儲存庫數 / 目前接入總儲存庫數。',
  workdeskTooltipDefaultBranch: '預設主幹分支：{branch}',
  workdeskTooltipCommitHash: '提交雜湊：{hash}',
  workdeskTooltipQuoteCommit: '引用此提交向 Yggi 提問',
  workdeskTooltipRecentInspectedFooter: '最近檢視或巡檢過的儲存庫數。',
  workdeskTooltipRunningAgentsFooter: '點擊開啟右側 Yggi 側欄檢視執行中的 Agent 任務。',
  workdeskGlobalBranchesLabel: '全部分支總覽',
  workdeskGlobalBranchesSubtitle: '跨儲存庫分支合理性、需求聚合與里程碑脈絡彙整（共用 TTL 快照）。',
  workdeskKpiActiveBranches: '活躍分支',
  workdeskKpiAbnormalBranches: '異常分支',
  workdeskKpiDivergedBranches: '偏離主幹',
  workdeskKpiTicketGroups: '追蹤需求數',
  workdeskTooltipKpiActiveBranches: '所有已快照儲存庫中統計到的活躍分支總數。',
  workdeskTooltipKpiAbnormalBranches: '被標記為基線混雜、雙側碰撞或嚴重偏離的分支數。',
  workdeskTooltipKpiDivergedBranches: '落後主幹過多或長期滯留未同步的分支數。',
  workdeskTooltipKpiTicketGroups: '從活躍分支名中自動提取的唯一需求編號（如 JZY-xxxx）數量。',
  workdeskBranchesViewAbnormal: '異常分支',
  workdeskBranchesViewTickets: '按需求聚合',
  workdeskBranchesViewTimeline: '跨倉脈絡',
  workdeskBranchesNoAbnormal: '已快取快照的儲存庫中暫無污染、碰撞或嚴重偏離的分支。',
  workdeskBranchesNoTickets: '抽樣分支名中暫未識別到需求編號。',
  workdeskBranchesRepoCountLabel: '{count} 個儲存庫',
  workdeskBranchSidebarLabel: '分支',
  workdeskBranchFocusCurrent: '定位到目前分支',
  workdeskBranchFilterAll: '全部分支',
  workdeskMobileOpenRepos: '切換專案',
  workdeskMobileOpenDrawer: '開啟側欄導覽',
  workdeskMobileLayerRepos: '專案',
  workdeskMobileLayerBranches: '分支',
  workdeskChangesFilesCount: '變更檔案 ({count})',
  workdeskChangesExpandHeight: '拉高面板',
  workdeskChangesRestoreHeight: '恢復半螢幕',
  workdeskBackToTimeline: '返回',
  workdeskBackToRisksList: '返回',
  workdeskBackToOverview: '返回',
  workdeskBranchFilterAbnormal: '僅看異常',
  workdeskBranchSearchPlaceholder: '搜尋分支…',
  workdeskBranchViewDiff: '程式碼切片',
}
