export interface TeamSkillMessages {
  teamAdminNavSkills?: string
  teamAdminSkillsDesc?: string
  teamAdminSkillsCardTitle?: string
  teamAdminSkillsCardDesc?: string
  teamAdminAddSkillBtn?: string
  teamAdminLoadingSkills?: string
  teamAdminSkillsEmptyTitle?: string
  teamAdminSkillsEmptyDesc?: string
  teamAdminSkillNewTitle?: string
  teamAdminSkillNewDesc?: string
  teamAdminSkillEditTitle?: string
  teamAdminSkillEditDesc?: string
  teamAdminSkillNotFoundDesc?: string
  teamAdminSkillTabLocal?: string
  teamAdminSkillTabGitHub?: string
  teamAdminSkillQuickLoadTitle?: string
  teamAdminSkillQuickLoadDesc?: string
  teamAdminSkillChooseFileBtn?: string
  teamAdminSkillFieldName?: string
  teamAdminSkillFieldNameDesc?: string
  teamAdminSkillFieldNamePlaceholder?: string
  teamAdminSkillFieldDesc?: string
  teamAdminSkillFieldDescSub?: string
  teamAdminSkillFieldDescPlaceholder?: string
  teamAdminSkillFieldGroups?: string
  teamAdminSkillFieldGroupsDesc?: string
  teamAdminSkillScopeAllBadge?: string
  teamAdminSkillAddGroupPlaceholder?: string
  teamAdminSkillFieldContent?: string
  teamAdminSkillFieldGhRepo?: string
  teamAdminSkillFieldGhRepoDesc?: string
  teamAdminSkillFieldGhRepoPlaceholder?: string
  teamAdminSkillFieldGhBranch?: string
  teamAdminSkillFieldGhBranchDesc?: string
  teamAdminSkillFieldGhDir?: string
  teamAdminSkillFieldGhDirDesc?: string
  teamAdminSkillFieldGhDirPlaceholder?: string
  teamAdminSkillFieldGhToken?: string
  teamAdminSkillFieldGhTokenDesc?: string
  teamAdminSkillImportBtn?: string
  teamAdminSkillCheckUpdateBtn?: string
  teamAdminSkillUpdatedToast?: string
  teamAdminSkillUpToDateToast?: string
  teamAdminSkillSavedToast?: string
  teamAdminSkillImportedToast?: string
  teamAdminSkillDeleteConfirmTitle?: string
  teamAdminSkillDeleteConfirmDesc?: string
  teamAdminSkillEnabledToast?: string
  teamAdminSkillDisabledToast?: string
  teamAdminTeamManagedSkillBadge?: string
  teamAdminSkillToggleAria?: string
  teamAdminMrRulesTitle?: string
  teamAdminMrRulesDesc?: string
  teamAdminMrRulesEmptyTitle?: string
  teamAdminMrRulesEmptyDesc?: string
  teamAdminMrRuleAddPresetBtn?: string
  teamAdminMrRulePresetConventional?: string
  teamAdminMrRulePresetConventionalDesc?: string
  teamAdminMrRulePresetConventionalHint?: string
  teamAdminMrRulePresetMainAncestry?: string
  teamAdminMrRulePresetMainAncestryDesc?: string
  teamAdminMrRulePresetTypecheck?: string
  teamAdminMrRulePresetTypecheckDesc?: string
  teamAdminMrRuleStageBeforeSync?: string
  teamAdminMrRuleStageAfterPremerge?: string
  teamAdminMrRuleStageAfterConflict?: string
  teamAdminMrRuleStageAfterCreated?: string
  teamAdminMrRuleSeverityBlocking?: string
  teamAdminMrRuleSeverityWarning?: string
  teamAdminMrRuleSeverityInfo?: string
  teamAdminMrRuleGroupScopeAria?: string
  branchDecisionProtectedBadge?: string
  branchInboxWorktreeLabel?: string
  branchInboxWorktreeTag?: string
  branchInboxSensitiveLabel?: string
  branchInboxCaseLabel?: string
  branchInboxMrConflictTag?: string
  branchInboxMrCiFailTag?: string
  branchInboxMrOpenTag?: string
  branchInboxRemoteSyncTag?: string
  branchInboxWorktreeDirtyTag?: string
  branchInboxHeaderTooltip?: string
  branchInboxTipSensitiveTitle?: string
  branchInboxTipSensitiveHint?: string
  branchInboxTipCaseTitle?: string
  branchInboxTipCaseHint?: string
  branchInboxTipWorktreeTitle?: string
  branchInboxTipWorktreeMeta?: string
  branchInboxTipWorktreeHint?: string
  branchInboxTipSecondaryWtTitle?: string
  branchInboxTipSecondaryWtHint?: string
  branchInboxTipMrTitle?: string
  branchInboxTipMrHint?: string
  branchInboxTipConflictTitle?: string
  branchInboxTipConflictRadar?: string
  branchInboxTipConflictLocal?: string
  branchInboxTipConflictHint?: string
  branchInboxTipAgentTitle?: string
  branchInboxTipAgentMeta?: string
  branchInboxTipAgentHint?: string
  branchInboxTipRemoteTitle?: string
  branchInboxTipRemoteMeta?: string
  branchInboxTipRemoteHint?: string
  branchInboxTipAheadTitle?: string
  branchInboxTipAheadMeta?: string
  branchInboxTipAheadHint?: string
  branchInboxTipOwnerLabel?: string
  branchInboxWorkdeskTag?: string
  branchInboxWorkdeskAgentTag?: string
  branchInboxOpenWorkdeskTooltip?: string
  branchInboxTipWorkdeskRuleTitle?: string
  branchInboxTipWorkdeskRuleHint?: string
  branchInboxTipWorkdeskAgentTitle?: string
  branchInboxTipWorkdeskAgentHint?: string
  branchInboxFilterLabel?: string
  branchInboxFilterAll?: string
  branchInboxFilterAlerts?: string
  branchInboxFilterMr?: string
  branchInboxFilterWorktree?: string
  branchInboxFilterBranch?: string
  branchInboxFilterWorkdesk?: string
  branchInboxFilterEmpty?: string
}

export const teamSkillsEn: Required<TeamSkillMessages> = {
  teamAdminNavSkills: 'Team Skills',
  teamAdminSkillsDesc: 'Maintain shared Agent Skills (SKILL.md) and distribute them by team group.',
  teamAdminSkillsCardTitle: 'Team Skills',
  teamAdminSkillsCardDesc: 'Manage standard Agent workflows and distribute to team members or groups.',
  teamAdminAddSkillBtn: 'Add Skill',
  teamAdminLoadingSkills: 'Loading team skills…',
  teamAdminSkillsEmptyTitle: 'No team skills configured yet',
  teamAdminSkillsEmptyDesc: 'Add a SKILL.md locally or import from a shared GitHub Skills repository.',
  teamAdminSkillNewTitle: 'Add Team Skill',
  teamAdminSkillNewDesc: 'Create a custom SKILL.md or import from a shared GitHub Skills repository.',
  teamAdminSkillEditTitle: 'Edit Team Skill: {name}',
  teamAdminSkillEditDesc: 'Update SKILL.md content, target team groups, and distribution status.',
  teamAdminSkillNotFoundDesc: 'Team skill not found. It may have been deleted.',
  teamAdminSkillTabLocal: 'Local / Write SKILL.md',
  teamAdminSkillTabGitHub: 'GitHub Import',
  teamAdminSkillQuickLoadTitle: 'Quick Load Local File',
  teamAdminSkillQuickLoadDesc: 'Select an existing SKILL.md file to populate this form.',
  teamAdminSkillChooseFileBtn: 'Choose File',
  teamAdminSkillFieldName: 'Skill Name',
  teamAdminSkillFieldNameDesc: 'Defaults to the frontmatter name if left blank.',
  teamAdminSkillFieldNamePlaceholder: 'e.g. Frontend Release SOP',
  teamAdminSkillFieldDesc: 'Skill Description',
  teamAdminSkillFieldDescSub: 'Short summary for Agent routing and team list.',
  teamAdminSkillFieldDescPlaceholder: 'Briefly describe when Agents should follow this Skill',
  teamAdminSkillFieldGroups: 'Target Groups',
  teamAdminSkillFieldGroupsDesc: 'Empty applies to all team members; add groups to scope distribution.',
  teamAdminSkillScopeAllBadge: 'All Members',
  teamAdminSkillAddGroupPlaceholder: 'Select group to scope (optional)…',
  teamAdminSkillFieldContent: 'SKILL.md Content',
  teamAdminSkillFieldGhRepo: 'GitHub Repository',
  teamAdminSkillFieldGhRepoDesc: 'Repository path (owner/repo) or GitHub URL containing SKILL.md.',
  teamAdminSkillFieldGhRepoPlaceholder: 'e.g. my-org/team-agent-skills',
  teamAdminSkillFieldGhBranch: 'Branch Name',
  teamAdminSkillFieldGhBranchDesc: 'Target branch to fetch SKILL.md files from.',
  teamAdminSkillFieldGhDir: 'Directory Path',
  teamAdminSkillFieldGhDirDesc: 'Optional subdirectory; leave blank to scan the repository.',
  teamAdminSkillFieldGhDirPlaceholder: 'e.g. skills',
  teamAdminSkillFieldGhToken: 'Access Token',
  teamAdminSkillFieldGhTokenDesc: 'Optional personal access token for private repositories.',
  teamAdminSkillImportBtn: 'Import Skills',
  teamAdminSkillCheckUpdateBtn: 'Check for Updates',
  teamAdminSkillUpdatedToast: 'Synced latest team skill from GitHub',
  teamAdminSkillUpToDateToast: 'Skill is already up to date',
  teamAdminSkillSavedToast: 'Saved team skill',
  teamAdminSkillImportedToast: 'Imported {count} team skills',
  teamAdminSkillDeleteConfirmTitle: 'Delete team skill "{name}"?',
  teamAdminSkillDeleteConfirmDesc: 'Members and external team Agents will no longer receive this Skill.',
  teamAdminSkillEnabledToast: 'Team skill enabled',
  teamAdminSkillDisabledToast: 'Team skill disabled',
  teamAdminTeamManagedSkillBadge: 'Team',
  teamAdminSkillToggleAria: 'Toggle {name}',
  teamAdminMrRulesTitle: 'MR Check Rules',
  teamAdminMrRulesDesc: 'Enforce deterministic branch, commit, and command checks during Quick MR.',
  teamAdminMrRulesEmptyTitle: 'No team MR check rules enabled',
  teamAdminMrRulesEmptyDesc: 'Add standard rules below to enforce team quality gates on all clients.',
  teamAdminMrRuleAddPresetBtn: 'Add Rule Preset…',
  teamAdminMrRulePresetConventional: 'Commit Subject Format',
  teamAdminMrRulePresetConventionalDesc: 'Warn when commits do not follow Conventional Commits (feat/fix/...).',
  teamAdminMrRulePresetConventionalHint: 'Use Conventional Commits (e.g. feat(scope): summary).',
  teamAdminMrRulePresetMainAncestry: 'Target Branch Baseline Sync',
  teamAdminMrRulePresetMainAncestryDesc: 'Block MR when the source branch is missing latest commits from the target branch.',
  teamAdminMrRulePresetTypecheck: 'Block Temporary / WIP Branches',
  teamAdminMrRulePresetTypecheckDesc: 'Prevent branches named temp/*, wip/*, or debug/* from opening an MR.',
  teamAdminMrRuleStageBeforeSync: 'Before Sync',
  teamAdminMrRuleStageAfterPremerge: 'After Pre-merge',
  teamAdminMrRuleStageAfterConflict: 'After Conflict Resolve',
  teamAdminMrRuleStageAfterCreated: 'After MR Created',
  teamAdminMrRuleSeverityBlocking: 'Blocking',
  teamAdminMrRuleSeverityWarning: 'Warning',
  teamAdminMrRuleSeverityInfo: 'Info',
  teamAdminMrRuleGroupScopeAria: 'Target group scope for {name}',
  branchDecisionProtectedBadge: 'Protected {count}',
  branchInboxWorktreeLabel: 'Uncommitted changes',
  branchInboxWorktreeTag: '{count} files',
  branchInboxSensitiveLabel: 'Sensitive alert',
  branchInboxCaseLabel: 'Case collision',
  branchInboxMrConflictTag: 'Conflict',
  branchInboxMrCiFailTag: 'CI failed',
  branchInboxMrOpenTag: 'MR',
  branchInboxRemoteSyncTag: 'Pull',
  branchInboxWorktreeDirtyTag: 'Dirty',
  branchInboxHeaderTooltip:
    'Collects high-signal items needing immediate action: secret/case alerts, teammate collisions, dirty worktrees, blocked/failing MRs, Agent commits awaiting review, remote pulls, and unmerged ahead branches.',
  branchInboxTipSensitiveTitle: 'Sensitive Secret / Credential Alert',
  branchInboxTipSensitiveHint: 'Click to inspect flagged files and redact or clean before pushing',
  branchInboxTipCaseTitle: 'Filename Case Collision',
  branchInboxTipCaseHint: 'Click to open workspace files and resolve cross-OS path conflict',
  branchInboxTipWorktreeTitle: 'Uncommitted Workspace Changes',
  branchInboxTipWorktreeMeta: '{files} files · +{ins} / -{del} lines',
  branchInboxTipWorktreeHint: 'Click to open the staging and AI commit panel',
  branchInboxTipSecondaryWtTitle: 'Dirty Secondary Worktree',
  branchInboxTipSecondaryWtHint: 'Click to switch workbench to this Worktree',
  branchInboxTipMrTitle: 'Blocked / Failing Merge Request',
  branchInboxTipMrHint: 'Click to open MR detail panel and inspect CI / conflicts',
  branchInboxTipConflictTitle: 'Team Collision / Merge Conflict',
  branchInboxTipConflictRadar: 'Overlaps with @{peers}',
  branchInboxTipConflictLocal: '{count} conflict file(s) detected locally',
  branchInboxTipConflictHint: 'Click to inspect net diff or launch Conflict Specialist',
  branchInboxTipAgentTitle: 'AI Agent Branch Awaiting Review',
  branchInboxTipAgentMeta: '{agent} · {agentCount} Agent / {humanCount} Human · +{ahead} ahead',
  branchInboxTipAgentHint: 'Click to open 30s Branch Decision Brief and 1-click Quick MR',
  branchInboxTipRemoteTitle: 'Upstream Commits Available',
  branchInboxTipRemoteMeta: 'Remote tracking ref {remote} has new commits',
  branchInboxTipRemoteHint: 'Click to highlight this remote branch in history',
  branchInboxTipAheadTitle: 'Unmerged Branch Pending MR',
  branchInboxTipAheadMeta: '+{ahead} commit(s) ahead of trunk without an open MR',
  branchInboxTipAheadHint: 'Click to review net diff and launch Quick MR',
  branchInboxTipOwnerLabel: 'Owner',
  branchInboxWorkdeskTag: 'Workdesk',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: 'Open Workdesk',
  branchInboxTipWorkdeskRuleTitle: 'Workdesk Task',
  branchInboxTipWorkdeskRuleHint: 'Click to open task detail and batch actions in Workdesk',
  branchInboxTipWorkdeskAgentTitle: 'Workdesk Agent Watch',
  branchInboxTipWorkdeskAgentHint: 'Click to inspect Agent match evidence and run history in Workdesk',
  branchInboxFilterLabel: 'Filter by type',
  branchInboxFilterAll: 'All',
  branchInboxFilterAlerts: 'Alerts',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: 'Workspace',
  branchInboxFilterBranch: 'Branches',
  branchInboxFilterWorkdesk: 'Workdesk',
  branchInboxFilterEmpty: 'No matching tasks',
}

export const teamSkillsZh: Required<TeamSkillMessages> = {
  teamAdminNavSkills: '团队 Skills',
  teamAdminSkillsDesc: '参照个人版统一维护团队 SKILL.md 规范并按分组下发全员。',
  teamAdminSkillsCardTitle: '团队 Skills',
  teamAdminSkillsCardDesc: '维护团队 SOP 与领域 Skills，自动同步给成员与外部 Agent。',
  teamAdminAddSkillBtn: '添加 Skill',
  teamAdminLoadingSkills: '正在加载团队 Skills…',
  teamAdminSkillsEmptyTitle: '尚未配置团队 Skill',
  teamAdminSkillsEmptyDesc: '点击右上角「添加 Skill」本地编写上传或从 GitHub 仓库导入。',
  teamAdminSkillNewTitle: '添加团队 Skill',
  teamAdminSkillNewDesc: '本地编写上传 SKILL.md 或从共享 GitHub 仓库批量导入。',
  teamAdminSkillEditTitle: '编辑团队 Skill：{name}',
  teamAdminSkillEditDesc: '修改 SKILL.md 正文、下发分组范围及启用状态。',
  teamAdminSkillNotFoundDesc: '未找到该团队 Skill，可能已被删除。',
  teamAdminSkillTabLocal: '本地编写 / 上传',
  teamAdminSkillTabGitHub: 'GitHub 仓库导入',
  teamAdminSkillQuickLoadTitle: '快速导入本地 SKILL.md',
  teamAdminSkillQuickLoadDesc: '选择已有 SKILL.md 文件自动解析并填充表单。',
  teamAdminSkillChooseFileBtn: '选择文件',
  teamAdminSkillFieldName: 'Skill 名称',
  teamAdminSkillFieldNameDesc: '留空默认读取 SKILL.md Frontmatter 中的 name。',
  teamAdminSkillFieldNamePlaceholder: '例如：前端发版与主题规范',
  teamAdminSkillFieldDesc: 'Skill 描述',
  teamAdminSkillFieldDescSub: '简述适用场景，便于 Agent 路由识别与成员浏览。',
  teamAdminSkillFieldDescPlaceholder: '简述触发该 Skill 的开发/评审/排查场景',
  teamAdminSkillFieldGroups: '适用分组',
  teamAdminSkillFieldGroupsDesc: '不选则对全员生效；添加分组后仅向指定分组下发。',
  teamAdminSkillScopeAllBadge: '全员生效',
  teamAdminSkillAddGroupPlaceholder: '选择分组定向下发（可选）…',
  teamAdminSkillFieldContent: 'SKILL.md 规范正文',
  teamAdminSkillFieldGhRepo: 'GitHub 仓库地址',
  teamAdminSkillFieldGhRepoDesc: '填写 owner/repo 或完整 GitHub 仓库地址。',
  teamAdminSkillFieldGhRepoPlaceholder: '例如：my-org/team-agent-skills',
  teamAdminSkillFieldGhBranch: '目标分支',
  teamAdminSkillFieldGhBranchDesc: '指定扫描 SKILL.md 的仓库分支名称。',
  teamAdminSkillFieldGhDir: '子目录路径',
  teamAdminSkillFieldGhDirDesc: '可选，留空将递归扫描仓库下的所有 SKILL.md。',
  teamAdminSkillFieldGhDirPlaceholder: '例如：skills（可选）',
  teamAdminSkillFieldGhToken: '访问令牌 (Token)',
  teamAdminSkillFieldGhTokenDesc: '可选，导入私有仓库时填写，仅本次导入请求使用。',
  teamAdminSkillImportBtn: '扫描并导入',
  teamAdminSkillCheckUpdateBtn: '检查更新',
  teamAdminSkillUpdatedToast: '已从 GitHub 同步最新版本',
  teamAdminSkillUpToDateToast: '当前 Skill 已是最新版本',
  teamAdminSkillSavedToast: '已保存团队 Skill',
  teamAdminSkillImportedToast: '已导入 {count} 条团队 Skill',
  teamAdminSkillDeleteConfirmTitle: '确认删除团队 Skill「{name}」？',
  teamAdminSkillDeleteConfirmDesc: '删除后成员端及外部 Agent 将不再同步该 Skill。',
  teamAdminSkillEnabledToast: '已启用团队 Skill',
  teamAdminSkillDisabledToast: '已停用团队 Skill',
  teamAdminTeamManagedSkillBadge: '团队下发',
  teamAdminSkillToggleAria: '切换启用 {name}',
  teamAdminMrRulesTitle: 'MR 自动化门禁规则',
  teamAdminMrRulesDesc: '在成员发起 Quick MR 时按阶段自动执行的确定性检查门禁。',
  teamAdminMrRulesEmptyTitle: '暂未配置 MR 检查规则',
  teamAdminMrRulesEmptyDesc: '可通过上方预设快速添加常见提交、基线对齐或类型检查门禁。',
  teamAdminMrRuleAddPresetBtn: '添加预设规则…',
  teamAdminMrRulePresetConventional: '提交信息格式规范',
  teamAdminMrRulePresetConventionalDesc: '检查提交标题是否符合 feat/fix/chore 等 Conventional 格式。',
  teamAdminMrRulePresetConventionalHint: '请使用 Conventional Commits 提交格式（例如 feat(scope): 变更摘要）。',
  teamAdminMrRulePresetMainAncestry: '目标分支基线对齐',
  teamAdminMrRulePresetMainAncestryDesc: '合入前校验源分支是否已包含目标分支最新提交，未同步则阻断。',
  teamAdminMrRulePresetTypecheck: '禁止临时调试分支合入',
  teamAdminMrRulePresetTypecheckDesc: '拦截 temp/*、wip/*、debug/* 等临时草稿分支直接发起 MR。',
  teamAdminMrRuleStageBeforeSync: '同步前',
  teamAdminMrRuleStageAfterPremerge: '预合并后',
  teamAdminMrRuleStageAfterConflict: '消解冲突后',
  teamAdminMrRuleStageAfterCreated: 'MR 创建后',
  teamAdminMrRuleSeverityBlocking: '阻断',
  teamAdminMrRuleSeverityWarning: '警告',
  teamAdminMrRuleSeverityInfo: '提示',
  teamAdminMrRuleGroupScopeAria: '{name} 适用分组范围',
  branchDecisionProtectedBadge: '受保护路径 {count}',
  branchInboxWorktreeLabel: '未提交更改',
  branchInboxWorktreeTag: '{count} 文件',
  branchInboxSensitiveLabel: '敏感风险告警',
  branchInboxCaseLabel: '大小写冲突',
  branchInboxMrConflictTag: 'MR 冲突',
  branchInboxMrCiFailTag: 'CI 失败',
  branchInboxMrOpenTag: 'MR',
  branchInboxRemoteSyncTag: '待拉取',
  branchInboxWorktreeDirtyTag: '有改动',
  branchInboxHeaderTooltip: '汇总当前仓库需立即处理的高优事项：敏感/大小写告警、团队撞车冲突、未提交工作区、阻塞/失败 MR、Agent 待验收分支、远端待拉取提交及未合入分支。',
  branchInboxTipSensitiveTitle: '敏感凭证 / 密钥阻断告警',
  branchInboxTipSensitiveHint: '点击打开对应工作区或分支，先脱敏/清理后再提交推送',
  branchInboxTipCaseTitle: '文件名大小写冲突',
  branchInboxTipCaseHint: '点击定位工作区变更并修正跨系统文件名大小写不一致',
  branchInboxTipWorktreeTitle: '当前工作区存在未提交更改',
  branchInboxTipWorktreeMeta: '共 {files} 个改动文件 · 新增 +{ins} / 删除 -{del} 行',
  branchInboxTipWorktreeHint: '点击进入右侧暂存与 AI 生成提交面板',
  branchInboxTipSecondaryWtTitle: '次级 Worktree 有未提交改动',
  branchInboxTipSecondaryWtHint: '点击切换当前工作台至该 Worktree 处理改动',
  branchInboxTipMrTitle: 'MR 合并阻塞或 CI 失败',
  branchInboxTipMrHint: '点击打开右侧 MR 详情与流水线诊断面板',
  branchInboxTipConflictTitle: '跨机撞车或本地合并冲突',
  branchInboxTipConflictRadar: '与团队成员 {peers} 修改重叠/冲突',
  branchInboxTipConflictLocal: '检测到 {count} 处待消解合并冲突',
  branchInboxTipConflictHint: '点击查看分支净变更或启动冲突消解专家',
  branchInboxTipAgentTitle: 'AI Agent 分支待人类验收',
  branchInboxTipAgentMeta: '{agent} · Agent {agentCount} 提交 / 人类 {humanCount} 提交 · 领先 {ahead}',
  branchInboxTipAgentHint: '点击打开 30 秒决策摘要并一键发起 Quick MR',
  branchInboxTipRemoteTitle: '上游远端分支有新提交',
  branchInboxTipRemoteMeta: '远端追踪分支 {remote} 领先当前本地分支',
  branchInboxTipRemoteHint: '点击在提交图谱定位并查看上游最新变更',
  branchInboxTipAheadTitle: '领先主干的未合入分支',
  branchInboxTipAheadMeta: '领先主干 {ahead} 个提交且尚未检测到对应 Open MR',
  branchInboxTipAheadHint: '点击审阅分支整体净变更并快捷提单',
  branchInboxTipOwnerLabel: '负责人',
  branchInboxWorkdeskTag: '工作台',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: '打开工作台',
  branchInboxTipWorkdeskRuleTitle: '工作台任务',
  branchInboxTipWorkdeskRuleHint: '点击前往工作台查看详情并执行处理',
  branchInboxTipWorkdeskAgentTitle: '工作台 Agent 巡检命中',
  branchInboxTipWorkdeskAgentHint: '点击前往工作台查看命中证据与运行记录',
  branchInboxFilterLabel: '按类型筛选',
  branchInboxFilterAll: '全部',
  branchInboxFilterAlerts: '告警',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: '工作区',
  branchInboxFilterBranch: '分支',
  branchInboxFilterWorkdesk: '工作台',
  branchInboxFilterEmpty: '当前筛选下暂无任务',
}

export const teamSkillsCht: Required<TeamSkillMessages> = {
  teamAdminNavSkills: '團隊 Skills',
  teamAdminSkillsDesc: '參照個人版統一維護團隊 SKILL.md 規範並按分組下發全員。',
  teamAdminSkillsCardTitle: '團隊 Skills',
  teamAdminSkillsCardDesc: '維護團隊 SOP 與領域 Skills，自動同步給成員與外部 Agent。',
  teamAdminAddSkillBtn: '新增 Skill',
  teamAdminLoadingSkills: '正在載入團隊 Skills…',
  teamAdminSkillsEmptyTitle: '尚未設定團隊 Skill',
  teamAdminSkillsEmptyDesc: '點擊右上角「新增 Skill」本機編寫上傳或從 GitHub 儲存庫匯入。',
  teamAdminSkillNewTitle: '新增團隊 Skill',
  teamAdminSkillNewDesc: '本機編寫上傳 SKILL.md 或從共享 GitHub 儲存庫批次匯入。',
  teamAdminSkillEditTitle: '編輯團隊 Skill：{name}',
  teamAdminSkillEditDesc: '修改 SKILL.md 正文、下發分組範圍及啟用狀態。',
  teamAdminSkillNotFoundDesc: '找不到該團隊 Skill，可能已被刪除。',
  teamAdminSkillTabLocal: '本機編寫 / 上傳',
  teamAdminSkillTabGitHub: 'GitHub 儲存庫匯入',
  teamAdminSkillQuickLoadTitle: '快速匯入本機 SKILL.md',
  teamAdminSkillQuickLoadDesc: '選擇已有 SKILL.md 檔案自動解析並填充表單。',
  teamAdminSkillChooseFileBtn: '選擇檔案',
  teamAdminSkillFieldName: 'Skill 名稱',
  teamAdminSkillFieldNameDesc: '留空預設讀取 SKILL.md Frontmatter 中的 name。',
  teamAdminSkillFieldNamePlaceholder: '例如：前端發版與主題規範',
  teamAdminSkillFieldDesc: 'Skill 描述',
  teamAdminSkillFieldDescSub: '簡述適用場景，便於 Agent 路由識別與成員瀏覽。',
  teamAdminSkillFieldDescPlaceholder: '簡述觸發該 Skill 的開發/評審/排查場景',
  teamAdminSkillFieldGroups: '適用分組',
  teamAdminSkillFieldGroupsDesc: '不選則對全員生效；新增分組後僅向指定分組下發。',
  teamAdminSkillScopeAllBadge: '全員生效',
  teamAdminSkillAddGroupPlaceholder: '選擇分組定向下發（選填）…',
  teamAdminSkillFieldContent: 'SKILL.md 規範正文',
  teamAdminSkillFieldGhRepo: 'GitHub 儲存庫位址',
  teamAdminSkillFieldGhRepoDesc: '填寫 owner/repo 或完整 GitHub 儲存庫位址。',
  teamAdminSkillFieldGhRepoPlaceholder: '例如：my-org/team-agent-skills',
  teamAdminSkillFieldGhBranch: '目標分支',
  teamAdminSkillFieldGhBranchDesc: '指定掃描 SKILL.md 的儲存庫分支名稱。',
  teamAdminSkillFieldGhDir: '子目錄路徑',
  teamAdminSkillFieldGhDirDesc: '選填，留空將遞迴掃描儲存庫下的所有 SKILL.md。',
  teamAdminSkillFieldGhDirPlaceholder: '例如：skills（選填）',
  teamAdminSkillFieldGhToken: '存取權杖 (Token)',
  teamAdminSkillFieldGhTokenDesc: '選填，匯入私有儲存庫時填寫，僅本次匯入請求使用。',
  teamAdminSkillImportBtn: '掃描並匯入',
  teamAdminSkillCheckUpdateBtn: '檢查更新',
  teamAdminSkillUpdatedToast: '已從 GitHub 同步最新版本',
  teamAdminSkillUpToDateToast: '目前 Skill 已是最新版本',
  teamAdminSkillSavedToast: '已儲存團隊 Skill',
  teamAdminSkillImportedToast: '已匯入 {count} 條團隊 Skill',
  teamAdminSkillDeleteConfirmTitle: '確認刪除團隊 Skill「{name}」？',
  teamAdminSkillDeleteConfirmDesc: '刪除後成員端及外部 Agent 將不再同步該 Skill。',
  teamAdminSkillEnabledToast: '已啟用團隊 Skill',
  teamAdminSkillDisabledToast: '已停用團隊 Skill',
  teamAdminTeamManagedSkillBadge: '團隊下發',
  teamAdminSkillToggleAria: '切換啟用 {name}',
  teamAdminMrRulesTitle: 'MR 自動化門禁規則',
  teamAdminMrRulesDesc: '在成員發起 Quick MR 時按階段自動執行的確定性檢查門禁。',
  teamAdminMrRulesEmptyTitle: '暫未設定 MR 檢查規則',
  teamAdminMrRulesEmptyDesc: '可透過上方預設快速新增常見提交、基線對齊或型別檢查門禁。',
  teamAdminMrRuleAddPresetBtn: '新增預設規則…',
  teamAdminMrRulePresetConventional: '提交訊息格式規範',
  teamAdminMrRulePresetConventionalDesc: '檢查提交標題是否符合 feat/fix/chore 等 Conventional 格式。',
  teamAdminMrRulePresetConventionalHint: '請使用 Conventional Commits 提交格式（例如 feat(scope): 變更摘要）。',
  teamAdminMrRulePresetMainAncestry: '目標分支基線對齊',
  teamAdminMrRulePresetMainAncestryDesc: '合入前校驗來源分支是否已包含目標分支最新提交，未同步則阻斷。',
  teamAdminMrRulePresetTypecheck: '禁止臨時除錯分支合入',
  teamAdminMrRulePresetTypecheckDesc: '攔截 temp/*、wip/*、debug/* 等臨時草稿分支直接發起 MR。',
  teamAdminMrRuleStageBeforeSync: '同步前',
  teamAdminMrRuleStageAfterPremerge: '預合併後',
  teamAdminMrRuleStageAfterConflict: '消解衝突後',
  teamAdminMrRuleStageAfterCreated: 'MR 建立後',
  teamAdminMrRuleSeverityBlocking: '阻斷',
  teamAdminMrRuleSeverityWarning: '警告',
  teamAdminMrRuleSeverityInfo: '提示',
  teamAdminMrRuleGroupScopeAria: '{name} 適用分組範圍',
  branchDecisionProtectedBadge: '受保護路徑 {count}',
  branchInboxWorktreeLabel: '未提交異動',
  branchInboxWorktreeTag: '{count} 檔案',
  branchInboxSensitiveLabel: '敏感風險告警',
  branchInboxCaseLabel: '大小寫衝突',
  branchInboxMrConflictTag: 'MR 衝突',
  branchInboxMrCiFailTag: 'CI 失敗',
  branchInboxMrOpenTag: 'MR',
  branchInboxRemoteSyncTag: '待拉取',
  branchInboxWorktreeDirtyTag: '有異動',
  branchInboxHeaderTooltip: '彙總目前儲存庫需立即處理的高優事項：敏感/大小寫告警、團隊撞車衝突、未提交工作區、阻塞/失敗 MR、Agent 待驗收分支、遠端待拉取提交及未合併分支。',
  branchInboxTipSensitiveTitle: '敏感憑證 / 金鑰阻斷告警',
  branchInboxTipSensitiveHint: '點擊開啟對應工作區或分支，先去敏/清理後再提交推送',
  branchInboxTipCaseTitle: '檔案名稱大小寫衝突',
  branchInboxTipCaseHint: '點擊定位工作區異動並修正跨系統檔案大小寫不一致',
  branchInboxTipWorktreeTitle: '目前工作區存在未提交異動',
  branchInboxTipWorktreeMeta: '共 {files} 個異動檔案 · 新增 +{ins} / 刪除 -{del} 行',
  branchInboxTipWorktreeHint: '點擊進入右側暫存與 AI 生成提交面板',
  branchInboxTipSecondaryWtTitle: '次級 Worktree 有未提交異動',
  branchInboxTipSecondaryWtHint: '點擊切換目前工作台至該 Worktree 處理異動',
  branchInboxTipMrTitle: 'MR 合併阻塞或 CI 失敗',
  branchInboxTipMrHint: '點擊開啟右側 MR 詳情與流水線診斷面板',
  branchInboxTipConflictTitle: '跨機撞車或本機合併衝突',
  branchInboxTipConflictRadar: '與團隊成員 {peers} 修改重疊/衝突',
  branchInboxTipConflictLocal: '偵測到 {count} 處待消解合併衝突',
  branchInboxTipConflictHint: '點擊查看分支淨異動或啟動衝突消解專家',
  branchInboxTipAgentTitle: 'AI Agent 分支待人類驗收',
  branchInboxTipAgentMeta: '{agent} · Agent {agentCount} 提交 / 人類 {humanCount} 提交 · 領先 {ahead}',
  branchInboxTipAgentHint: '點擊開啟 30 秒決策摘要並一鍵發起 Quick MR',
  branchInboxTipRemoteTitle: '上游遠端分支有新提交',
  branchInboxTipRemoteMeta: '遠端追蹤分支 {remote} 領先目前本機分支',
  branchInboxTipRemoteHint: '點擊在提交圖譜定位並查看上游最新異動',
  branchInboxTipAheadTitle: '領先主幹的未合併分支',
  branchInboxTipAheadMeta: '領先主幹 {ahead} 個提交且尚未偵測到對應 Open MR',
  branchInboxTipAheadHint: '點擊審閱分支整體淨異動並快捷發起 MR',
  branchInboxTipOwnerLabel: '負責人',
  branchInboxWorkdeskTag: '工作台',
  branchInboxWorkdeskAgentTag: 'Agent',
  branchInboxOpenWorkdeskTooltip: '開啟工作台',
  branchInboxTipWorkdeskRuleTitle: '工作台任務',
  branchInboxTipWorkdeskRuleHint: '點擊前往工作台檢視詳情並執行處理',
  branchInboxTipWorkdeskAgentTitle: '工作台 Agent 巡檢命中',
  branchInboxTipWorkdeskAgentHint: '點擊前往工作台檢視命中證據與執行紀錄',
  branchInboxFilterLabel: '依類型篩選',
  branchInboxFilterAll: '全部',
  branchInboxFilterAlerts: '告警',
  branchInboxFilterMr: 'MR',
  branchInboxFilterWorktree: '工作區',
  branchInboxFilterBranch: '分支',
  branchInboxFilterWorkdesk: '工作台',
  branchInboxFilterEmpty: '目前篩選下暫無任務',
}
