import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

export type McpInboundLocaleKeys = Pick<
  GitAgentMessages,
  | 'mcpInboundTitle'
  | 'mcpInboundDesc'
  | 'mcpInboundTooltip'
  | 'mcpInboundBadgeReadOnly'
  | 'mcpInboundBadgeLoopback'
  | 'mcpInboundBadgeEdgeDisabled'
  | 'mcpInboundEdgeDisabledHint'
  | 'mcpInboundEndpointLabel'
  | 'mcpInboundCopyEndpointBtn'
  | 'mcpInboundCopyConfigBtn'
  | 'mcpInboundCopySkillBtn'
  | 'mcpInboundPreviewConfigBtn'
  | 'mcpInboundPreviewSkillBtn'
  | 'mcpInboundHidePreviewBtn'
  | 'mcpInboundCopiedEndpoint'
  | 'mcpInboundCopiedConfig'
  | 'mcpInboundCopiedSkill'
  | 'mcpInboundToolsHeading'
  | 'mcpInboundToolPeerDesc'
  | 'mcpInboundToolConflictDesc'
  | 'mcpInboundToolDiagDesc'
  | 'mcpInboundToolMergesDesc'
  | 'mcpInboundDistributeHeading'
  | 'mcpInboundProtocolHint'
  | 'mcpInboundSyncMcpToggle'
  | 'mcpInboundInstallDetectedBtn'
  | 'mcpInboundInstallOneBtn'
  | 'mcpInboundUpdateOneBtn'
  | 'mcpInboundRemoveOneBtn'
  | 'mcpInboundStatusSynced'
  | 'mcpInboundStatusSkillOnly'
  | 'mcpInboundStatusOutdated'
  | 'mcpInboundStatusDetected'
  | 'mcpInboundStatusNotDetected'
  | 'mcpInboundDistributeSuccess'
  | 'mcpInboundRemoveSuccess'
>

export const mcpInboundZh: McpInboundLocaleKeys = {
  mcpInboundTitle: '外部编码 Agent 只读诊断服务 (Yggit Inbound MCP)',
  mcpInboundDesc: '向本机运行的 Claude Code、Cursor、Codex、Antigravity 等外部编码 Agent 单向暴露只读 Git / 多 Worktree / Workdesk 诊断能力，辅助其提前发现文件重叠与合并隐患。',
  mcpInboundTooltip: '100% 纯只读查询（零 Git 写操作、零仓库污染），仅接受本机 127.0.0.1 环回请求，所有敏感片段自动脱敏。',
  mcpInboundBadgeReadOnly: '纯只读 · 4 项工具',
  mcpInboundBadgeLoopback: '仅限本机环回',
  mcpInboundBadgeEdgeDisabled: '纯浏览器模式不可用',
  mcpInboundEdgeDisabledHint: '外部编码 Agent 诊断端点需要访问本机 Git 仓库，请切换至桌面端 App 或本地服务（Local）模式使用。',
  mcpInboundEndpointLabel: '本地 MCP 地址',
  mcpInboundCopyEndpointBtn: '复制地址',
  mcpInboundCopyConfigBtn: '复制 MCP 配置 JSON',
  mcpInboundCopySkillBtn: '复制配套 SKILL.md',
  mcpInboundPreviewConfigBtn: '预览配置',
  mcpInboundPreviewSkillBtn: '预览 SKILL.md',
  mcpInboundHidePreviewBtn: '收起预览',
  mcpInboundCopiedEndpoint: '已复制本地 MCP 地址',
  mcpInboundCopiedConfig: '已复制 MCP 客户端配置 JSON',
  mcpInboundCopiedSkill: '已复制 yggit-diagnostics SKILL.md',
  mcpInboundToolsHeading: '对外暴露的只读诊断工具',
  mcpInboundToolPeerDesc: '查看同仓其他兄弟 Worktree 的未提交脏文件、活跃分支净改动及重叠修改文件',
  mcpInboundToolConflictDesc: '内存运行 git merge-tree 预判与主干/兄弟分支的冲突及删除导出符号断链',
  mcpInboundToolDiagDesc: '汇总敏感信息扫描（已脱敏）、macOS 大小写冲突、分支偏离与 Workdesk 待办隐患',
  mcpInboundToolMergesDesc: '查询默认主干近期的合并记录与 Revert 回滚提交提醒',
  mcpInboundDistributeHeading: '一键下发至本机编码 Agent（写入用户全局目录 · 不污染业务仓库）',
  mcpInboundProtocolHint: '协议层已同时启用 MCP initialize instructions 握手直出：支持协议级指引的客户端连上 MCP 后会自动注入调用时机说明。',
  mcpInboundSyncMcpToggle: '同时注册全局 MCP 配置',
  mcpInboundInstallDetectedBtn: '一键下发至已检测 Agent',
  mcpInboundInstallOneBtn: '下发',
  mcpInboundUpdateOneBtn: '更新',
  mcpInboundRemoveOneBtn: '移除',
  mcpInboundStatusSynced: '已同步',
  mcpInboundStatusSkillOnly: '已下发 Skill',
  mcpInboundStatusOutdated: '待更新',
  mcpInboundStatusDetected: '已检测到环境',
  mcpInboundStatusNotDetected: '未检测到目录',
  mcpInboundDistributeSuccess: '已下发至 {count} 个编码 Agent 全局目录',
  mcpInboundRemoveSuccess: '已移除全局 yggit-diagnostics Skill 与 MCP 配置',
}

export const mcpInboundCht: McpInboundLocaleKeys = {
  mcpInboundTitle: '外部編碼 Agent 唯讀診斷服務 (Yggit Inbound MCP)',
  mcpInboundDesc: '向本機執行的 Claude Code、Cursor、Codex、Antigravity 等外部編碼 Agent 單向暴露唯讀 Git / 多 Worktree / Workdesk 診斷能力，協助其提前發現檔案重疊與合併隱患。',
  mcpInboundTooltip: '100% 純唯讀查詢（零 Git 寫入操作、零倉庫污染），僅接受本機 127.0.0.1 環回請求，所有敏感片段自動去識別化。',
  mcpInboundBadgeReadOnly: '純唯讀 · 4 項工具',
  mcpInboundBadgeLoopback: '僅限本機環回',
  mcpInboundBadgeEdgeDisabled: '純瀏覽器模式不可用',
  mcpInboundEdgeDisabledHint: '外部編碼 Agent 診斷端點需要存取本機 Git 倉庫，請切換至桌面版 App 或本機服務（Local）模式使用。',
  mcpInboundEndpointLabel: '本機 MCP 位址',
  mcpInboundCopyEndpointBtn: '複製位址',
  mcpInboundCopyConfigBtn: '複製 MCP 設定 JSON',
  mcpInboundCopySkillBtn: '複製配套 SKILL.md',
  mcpInboundPreviewConfigBtn: '預覽設定',
  mcpInboundPreviewSkillBtn: '預覽 SKILL.md',
  mcpInboundHidePreviewBtn: '收起預覽',
  mcpInboundCopiedEndpoint: '已複製本機 MCP 位址',
  mcpInboundCopiedConfig: '已複製 MCP 用戶端設定 JSON',
  mcpInboundCopiedSkill: '已複製 yggit-diagnostics SKILL.md',
  mcpInboundToolsHeading: '對外暴露的唯讀診斷工具',
  mcpInboundToolPeerDesc: '檢視同倉其他兄弟 Worktree 的未提交髒檔案、活躍分支淨改動及重疊修改檔案',
  mcpInboundToolConflictDesc: '記憶體執行 git merge-tree 預判與主幹/兄弟分支的衝突及刪除匯出符號斷鏈',
  mcpInboundToolDiagDesc: '彙總敏感資訊掃描（已去識別化）、macOS 大小寫衝突、分支偏離與 Workdesk 待辦隱患',
  mcpInboundToolMergesDesc: '查詢預設主幹近期的合併記錄與 Revert 回滾提交提醒',
  mcpInboundDistributeHeading: '一鍵下發至本機編碼 Agent（寫入使用者全域目錄 · 不污染業務倉庫）',
  mcpInboundProtocolHint: '協定層已同時啟用 MCP initialize instructions 交握直出：支援協定級指引的用戶端連上 MCP 後會自動注入呼叫時機說明。',
  mcpInboundSyncMcpToggle: '同時註冊全域 MCP 設定',
  mcpInboundInstallDetectedBtn: '一鍵下發至已偵測 Agent',
  mcpInboundInstallOneBtn: '下發',
  mcpInboundUpdateOneBtn: '更新',
  mcpInboundRemoveOneBtn: '移除',
  mcpInboundStatusSynced: '已同步',
  mcpInboundStatusSkillOnly: '已下發 Skill',
  mcpInboundStatusOutdated: '待更新',
  mcpInboundStatusDetected: '已偵測到環境',
  mcpInboundStatusNotDetected: '未偵測到目錄',
  mcpInboundDistributeSuccess: '已下發至 {count} 個編碼 Agent 全域目錄',
  mcpInboundRemoveSuccess: '已移除全域 yggit-diagnostics Skill 與 MCP 設定',
}

export const mcpInboundEn: McpInboundLocaleKeys = {
  mcpInboundTitle: 'External Coding Agent Read-Only Diagnostics (Yggit Inbound MCP)',
  mcpInboundDesc:
    'Expose one-way read-only Git, sibling worktree, and Workdesk diagnostics to local coding Agents (Claude Code, Cursor, Codex, Antigravity) so they can spot file overlaps and merge hazards early.',
  mcpInboundTooltip: '100% read-only queries (zero Git mutations, zero repo pollution). Accepts loopback 127.0.0.1 requests only with automatic secret redaction.',
  mcpInboundBadgeReadOnly: 'Read-Only · 4 Tools',
  mcpInboundBadgeLoopback: 'Loopback Only',
  mcpInboundBadgeEdgeDisabled: 'Unavailable in Edge Mode',
  mcpInboundEdgeDisabledHint: 'The inbound diagnostic MCP endpoint requires local Git repository access. Switch to Desktop App or Local Server mode to enable it.',
  mcpInboundEndpointLabel: 'Local MCP URL',
  mcpInboundCopyEndpointBtn: 'Copy URL',
  mcpInboundCopyConfigBtn: 'Copy MCP Config JSON',
  mcpInboundCopySkillBtn: 'Copy SKILL.md',
  mcpInboundPreviewConfigBtn: 'Preview Config',
  mcpInboundPreviewSkillBtn: 'Preview SKILL.md',
  mcpInboundHidePreviewBtn: 'Hide Preview',
  mcpInboundCopiedEndpoint: 'Copied local MCP endpoint URL',
  mcpInboundCopiedConfig: 'Copied MCP client config JSON',
  mcpInboundCopiedSkill: 'Copied yggit-diagnostics SKILL.md',
  mcpInboundToolsHeading: 'Exposed Read-Only Diagnostic Tools',
  mcpInboundToolPeerDesc: 'Inspect sibling worktree dirty files, branch net changes, and overlapping modified files',
  mcpInboundToolConflictDesc: 'Run in-memory git merge-tree conflict prediction and deleted export/dependency checks',
  mcpInboundToolDiagDesc: 'Aggregate redacted secret alerts, macOS case collisions, branch divergence, and Workdesk issues',
  mcpInboundToolMergesDesc: 'List recent trunk merges and Revert commit warnings',
  mcpInboundDistributeHeading: 'One-Click Global Distribution to Local Coding Agents (Zero Repo Pollution)',
  mcpInboundProtocolHint: 'Protocol-level MCP initialize instructions are also enabled: compatible clients automatically receive usage guidelines upon connecting.',
  mcpInboundSyncMcpToggle: 'Also register global MCP config',
  mcpInboundInstallDetectedBtn: 'Distribute to Detected Agents',
  mcpInboundInstallOneBtn: 'Install',
  mcpInboundUpdateOneBtn: 'Update',
  mcpInboundRemoveOneBtn: 'Remove',
  mcpInboundStatusSynced: 'Synced',
  mcpInboundStatusSkillOnly: 'Skill Installed',
  mcpInboundStatusOutdated: 'Update Needed',
  mcpInboundStatusDetected: 'Detected',
  mcpInboundStatusNotDetected: 'Not Detected',
  mcpInboundDistributeSuccess: 'Distributed to {count} global Agent directories',
  mcpInboundRemoveSuccess: 'Removed global yggit-diagnostics Skill and MCP entry',
}
