export interface WorkdeskCapabilityMessages {
  workdeskCapPanelTitleRepoL0?: string
  workdeskCapPanelTitleGlobalL0?: string
  workdeskCapPanelTitleL1?: string
  workdeskCapToggleBtnOff?: string
  workdeskCapToggleBtnOn?: string
  workdeskCapAiSummaryShort?: string
  workdeskCapAiSummaryActiveTip?: string
  workdeskCapAiSummaryPendingTip?: string
  workdeskCapConfigBtnTip?: string
  workdeskCapRefreshModeLabel?: string
  workdeskCapRefreshModeAuto?: string
  workdeskCapRefreshModeManual?: string
  workdeskCapRefreshModeAutoDesc?: string
  workdeskCapRefreshModeManualDesc?: string
  workdeskCapToggleTip?: string
  workdeskCapUnmappedNotice?: string
  workdeskCapStaleSummaryNotice?: string
  workdeskCapUpdateNowBtn?: string
  workdeskCapSyncingLabel?: string
  workdeskCapLegendTrunk?: string
  workdeskCapLegendFlight?: string
  workdeskCapLegendOverlap?: string
  workdeskCapOtherTileTitle?: string
  workdeskCapOtherTileHint?: string
  workdeskGlobalExpandRepos?: string
  workdeskCapFocusSummaryLabel?: string
  workdeskCapFocusNoSummary?: string
  workdeskCapTagDepBuild?: string
  workdeskCapTagDepBuildTip?: string
  workdeskCapTagContract?: string
  workdeskCapTagContractTip?: string
  workdeskCapOverlapBadge?: string
  workdeskCapOverlapTip?: string
  workdeskCapFilesUnit?: string
  workdeskCapFilesTip?: string
  workdeskCapBranchesUnit?: string
  workdeskCapBranchesTip?: string
  workdeskCapSplitTip?: string
  workdeskCapHeatLegendTip?: string
  workdeskCapTrunkShort?: string
  workdeskCapInFlightShort?: string
  workdeskCapRepoStateTrunk?: string
  workdeskCapRepoStateFlight?: string
  workdeskCapRepoStateBoth?: string
  workdeskCapRepoStateCollision?: string
  workdeskCapUnmappedBadge?: string
  workdeskCapDrillBranchesHeading?: string
  workdeskCapDrillFilesHeading?: string
  workdeskCapQuoteTip?: string
  workdeskCapRenameTip?: string
  workdeskCapRenameSave?: string
  workdeskCapEmptyHint?: string
  workdeskCapGateUnavailableTitle?: string
  workdeskCapGateUnavailableDesc?: string
  workdeskCapGateGoSettingsBtn?: string
  workdeskCapConsentTitle?: string
  workdeskCapConsentSubtitle?: string
  workdeskCapModelSelectLabel?: string
  workdeskCapTierLocalFree?: string
  workdeskCapTierCloudMetered?: string
  workdeskCapNoticeLocalFree?: string
  workdeskCapNoticeCloudMetered?: string
  workdeskCapAutoSyncLabel?: string
  workdeskCapAutoSyncDescLocal?: string
  workdeskCapAutoSyncDescCloud?: string
  workdeskCapConfirmEnableBtn?: string
  workdeskCapSaveSettingsBtn?: string
  workdeskCapDisableBtn?: string
  workdeskCapNoModelToast?: string
  workdeskCapSyncSuccessToast?: string
  workdeskCapSyncFailedToast?: string
}

export const workdeskCapabilityEn: Required<WorkdeskCapabilityMessages> = {
  workdeskCapPanelTitleRepoL0: 'Module Landscape',
  workdeskCapPanelTitleGlobalL0: 'Cross-Repo Module Landscape',
  workdeskCapPanelTitleL1: 'Business Capability Landscape',
  workdeskCapToggleBtnOff: 'AI Summary & Capabilities',
  workdeskCapToggleBtnOn: 'AI Capabilities On',
  workdeskCapAiSummaryShort: 'AI Summary',
  workdeskCapAiSummaryActiveTip: 'AI Business Summary active — click to refresh now',
  workdeskCapAiSummaryPendingTip: 'New commits or modules detected — click to refresh AI Summary',
  workdeskCapConfigBtnTip: 'Configure AI Summary model & refresh mode',
  workdeskCapRefreshModeLabel: 'Refresh Mode',
  workdeskCapRefreshModeAuto: 'Auto',
  workdeskCapRefreshModeManual: 'Manual',
  workdeskCapRefreshModeAutoDesc: 'Automatically refreshes summaries whenever new modules or commits appear.',
  workdeskCapRefreshModeManualDesc: 'Only calls the model when you click "AI Summary", preventing background token usage.',
  workdeskCapToggleTip: 'Summarize modules into readable business names and key changes',
  workdeskCapUnmappedNotice: '{count} new modules',
  workdeskCapStaleSummaryNotice: 'New commits',
  workdeskCapUpdateNowBtn: 'Refresh',
  workdeskCapSyncingLabel: 'Summarizing…',
  workdeskCapLegendTrunk: 'Trunk',
  workdeskCapLegendFlight: 'In-flight',
  workdeskCapLegendOverlap: 'Overlap',
  workdeskCapOtherTileTitle: 'Other Modules (+{count})',
  workdeskCapOtherTileHint: 'Click to view {count} smaller modules',
  workdeskGlobalExpandRepos: 'All {count}',
  workdeskCapFocusSummaryLabel: 'Key Change Summary',
  workdeskCapFocusNoSummary: 'Recent file modifications sampled; enable AI Summary to extract business domain highlights.',
  workdeskCapTagDepBuild: 'Deps / Build',
  workdeskCapTagDepBuildTip: 'Touches package manifests, lockfiles, build configs, or CI workflows',
  workdeskCapTagContract: 'Contract / Schema',
  workdeskCapTagContractTip: 'Touches API contracts (Proto/OpenAPI/GraphQL) or database schemas/migrations',
  workdeskCapOverlapBadge: 'Overlap',
  workdeskCapOverlapTip: 'Concurrent file overlap across active streams: {files}',
  workdeskCapFilesUnit: '{count}f',
  workdeskCapFilesTip: '{total} distinct files touched ({trunk} on trunk, {flight} in-flight)',
  workdeskCapBranchesUnit: '{count} br',
  workdeskCapBranchesTip: '{count} active branches involved',
  workdeskCapSplitTip: 'Emerald: landed on trunk · Amber: unmerged on branches',
  workdeskCapHeatLegendTip: 'Block area & color depth reflect changed-file share %; emerald = trunk-landed focus, amber = in-flight focus',
  workdeskCapTrunkShort: 'Trunk {count}',
  workdeskCapInFlightShort: 'In-flight {count}',
  workdeskCapRepoStateTrunk: 'Trunk',
  workdeskCapRepoStateFlight: 'In-flight',
  workdeskCapRepoStateBoth: 'Trunk+Flight',
  workdeskCapRepoStateCollision: 'Overlap',
  workdeskCapUnmappedBadge: 'Unmapped',
  workdeskCapDrillBranchesHeading: 'Involved Branches',
  workdeskCapDrillFilesHeading: 'Key Changed Files (click to inspect diff)',
  workdeskCapQuoteTip: 'Quote this module / business capability context to ask Yggi',
  workdeskCapRenameTip: 'Rename business capability (locks against AI overwrite)',
  workdeskCapRenameSave: 'Save',
  workdeskCapEmptyHint: 'No sampled file modifications detected yet.',
  workdeskCapGateUnavailableTitle: 'Model Connection Required',
  workdeskCapGateUnavailableDesc:
    'AI Business Capability & Key Change Summarization requires a connected model (supports browser built-in small models, local Ollama, or cloud LLMs). No usable model is currently connected.',
  workdeskCapGateGoSettingsBtn: 'Models',
  workdeskCapConsentTitle: 'AI Capability Naming & Change Summary',
  workdeskCapConsentSubtitle:
    'Translate raw directory names into readable business capabilities and extract 1-sentence key change summaries (lightweight 3B–8B models are sufficient).',
  workdeskCapModelSelectLabel: 'Model for capability & summary extraction',
  workdeskCapTierLocalFree: 'Local / Free Compute',
  workdeskCapTierCloudMetered: 'Cloud / Subscription Quota',
  workdeskCapNoticeLocalFree:
    'This feature runs on your selected local small model using local device compute only (zero token cost) and automatically refreshes whenever new content arrives.',
  workdeskCapNoticeCloudMetered:
    'This feature calls the selected cloud/subscription model on commit metadata (~1.5K–3.5K tokens per run), consuming API tokens or subscription quota. Results are cached by branch head SHA so daily browsing consumes zero tokens.',
  workdeskCapAutoSyncLabel: 'Automatically summarize new modules or commits in the background when idle',
  workdeskCapAutoSyncDescLocal: 'Recommended for local small models: runs silently only when commits advance and Yggi is idle.',
  workdeskCapAutoSyncDescCloud: 'Disabled by default for cloud/subscription models to prevent background token consumption.',
  workdeskCapConfirmEnableBtn: 'Enable',
  workdeskCapSaveSettingsBtn: 'Save',
  workdeskCapDisableBtn: 'Turn Off',
  workdeskCapNoModelToast: 'Connect an Agent model first before enabling AI Business Capability Summary',
  workdeskCapSyncSuccessToast: 'Updated business capability map & change summaries',
  workdeskCapSyncFailedToast: 'Failed to run model capability summary; kept deterministic landscape',
}

export const workdeskCapabilityZh: Required<WorkdeskCapabilityMessages> = {
  workdeskCapPanelTitleRepoL0: '模块态势版图',
  workdeskCapPanelTitleGlobalL0: '跨仓模块版图',
  workdeskCapPanelTitleL1: '业务能力版图',
  workdeskCapToggleBtnOff: 'AI 语义摘要与能力聚合',
  workdeskCapToggleBtnOn: 'AI 业务摘要已开启',
  workdeskCapAiSummaryShort: 'AI 摘要',
  workdeskCapAiSummaryActiveTip: 'AI 业务摘要已开启（点击立即刷新）',
  workdeskCapAiSummaryPendingTip: '检测到新内容，点击刷新 AI 摘要',
  workdeskCapConfigBtnTip: '配置 AI 摘要模型与刷新方式',
  workdeskCapRefreshModeLabel: '刷新方式',
  workdeskCapRefreshModeAuto: '自动',
  workdeskCapRefreshModeManual: '手动',
  workdeskCapRefreshModeAutoDesc: '检测到新模块或新提交时自动在后台刷新摘要。',
  workdeskCapRefreshModeManualDesc: '仅在手动点击「AI 摘要」时调用模型，避免后台消耗额度。',
  workdeskCapToggleTip: '用模型提炼业务模块名称与近期关键改动',
  workdeskCapUnmappedNotice: '{count} 个新模块',
  workdeskCapStaleSummaryNotice: '有新提交',
  workdeskCapUpdateNowBtn: '刷新',
  workdeskCapSyncingLabel: '提炼中…',
  workdeskCapLegendTrunk: '已合主干',
  workdeskCapLegendFlight: '在途改动',
  workdeskCapLegendOverlap: '同改重叠',
  workdeskCapOtherTileTitle: '其他低频改动 (+{count})',
  workdeskCapOtherTileHint: '点击查看其余 {count} 个模块',
  workdeskGlobalExpandRepos: '全部 {count}',
  workdeskCapFocusSummaryLabel: '近期关键改动摘要',
  workdeskCapFocusNoSummary: '已采样到文件改动；开启 AI 语义摘要可自动提炼业务职责与关键变更要点。',
  workdeskCapTagDepBuild: '依赖/构建',
  workdeskCapTagDepBuildTip: '涉及包清单（package.json/go.mod/Cargo.toml）、构建配置或 CI 流水线变更',
  workdeskCapTagContract: '契约/Schema',
  workdeskCapTagContractTip: '涉及接口契约（Proto/OpenAPI/GraphQL）或数据库模型/迁移脚本变更，请注意上下游联动',
  workdeskCapOverlapBadge: '同改重叠',
  workdeskCapOverlapTip: '多条脉络同时修改了相同文件：{files}',
  workdeskCapFilesUnit: '{count} 文件',
  workdeskCapFilesTip: '共触达 {total} 个不同文件（主干已合入 {trunk} 个 · 在途未合 {flight} 个）',
  workdeskCapBranchesUnit: '{count} 分支',
  workdeskCapBranchesTip: '涉及 {count} 条活跃分支',
  workdeskCapSplitTip: '青绿：已合入主干 · 琥珀：在途未合',
  workdeskCapHeatLegendTip: '色块面积与颜色深浅代表改动文件占比热度；青绿为主干已合主导，琥珀为在途未合主导',
  workdeskCapTrunkShort: '主干 {count}',
  workdeskCapInFlightShort: '在途 {count}',
  workdeskCapRepoStateTrunk: '已合主干',
  workdeskCapRepoStateFlight: '在途未合',
  workdeskCapRepoStateBoth: '主干+在途',
  workdeskCapRepoStateCollision: '同改重叠',
  workdeskCapUnmappedBadge: '待提炼',
  workdeskCapDrillBranchesHeading: '涉及活跃分支',
  workdeskCapDrillFilesHeading: '关键改动文件（点击核验代码差异）',
  workdeskCapQuoteTip: '将该业务能力/模块摘要一键引用给 Yggi 追问',
  workdeskCapRenameTip: '重命名业务能力（重命名后锁定，不被 AI 覆盖）',
  workdeskCapRenameSave: '保存',
  workdeskCapEmptyHint: '近期抽样提交中暂未检测到文件改动。',
  workdeskCapGateUnavailableTitle: '开启此能力需要先接入模型',
  workdeskCapGateUnavailableDesc:
    '「AI 语义摘要与能力聚合」需要调用模型（支持浏览器内置小模型、本地 Ollama 或云端大模型）将裸目录提炼为业务能力名并抽取关键改动摘要。当前尚未检测到已接入的可用模型。',
  workdeskCapGateGoSettingsBtn: '配置模型',
  workdeskCapConsentTitle: 'AI 业务能力命名与关键摘要设置',
  workdeskCapConsentSubtitle: '告别晦涩的目录/文件名：自动归纳跨仓业务能力名称，并从提交记录中提炼一句话关键改动摘要（轻量 3B~8B 小模型即可胜任）。',
  workdeskCapModelSelectLabel: '选择用于摘要与归纳的模型',
  workdeskCapTierLocalFree: '本地算力 · 免额度',
  workdeskCapTierCloudMetered: '云端 / 订阅额度模型',
  workdeskCapNoticeLocalFree: '使用所选本地/端侧小模型运行，仅用本机算力（0 Token 消耗），有新内容时自动在后台静默刷新，无需手动刷新。',
  workdeskCapNoticeCloudMetered:
    '该能力调用所选云端/订阅大模型提炼目录与提交摘要，每次运行约消耗 1.5K~3.5K Tokens（产生 API Token 或订阅额度消耗）。结果按分支 Head SHA 持久缓存，主干未更新时日常浏览 0 消耗。',
  workdeskCapAutoSyncLabel: '发现新模块或新提交时，在后台空闲时自动增量刷新摘要',
  workdeskCapAutoSyncDescLocal: '本地小模型推荐开启：仅在提交推进且无前台 Yggi 对话运行时静默增量执行。',
  workdeskCapAutoSyncDescCloud: '云端/订阅模型默认关闭，避免后台静默消耗你的 Token 或订阅额度。',
  workdeskCapConfirmEnableBtn: '开启',
  workdeskCapSaveSettingsBtn: '保存',
  workdeskCapDisableBtn: '关闭',
  workdeskCapNoModelToast: '请先接入可用模型后再开启 AI 业务能力与摘要提炼',
  workdeskCapSyncSuccessToast: '已更新业务能力版图与关键改动摘要',
  workdeskCapSyncFailedToast: '调用模型提炼摘要失败，已保留基础态势版图',
}

export const workdeskCapabilityCht: Required<WorkdeskCapabilityMessages> = {
  workdeskCapPanelTitleRepoL0: '模組態勢版圖',
  workdeskCapPanelTitleGlobalL0: '跨倉模組版圖',
  workdeskCapPanelTitleL1: '業務能力版圖',
  workdeskCapToggleBtnOff: 'AI 語義摘要與能力聚合',
  workdeskCapToggleBtnOn: 'AI 業務摘要已開啟',
  workdeskCapAiSummaryShort: 'AI 摘要',
  workdeskCapAiSummaryActiveTip: 'AI 業務摘要已開啟（點擊立即重新整理）',
  workdeskCapAiSummaryPendingTip: '偵測到新內容，點擊重新整理 AI 摘要',
  workdeskCapConfigBtnTip: '設定 AI 摘要模型與重新整理方式',
  workdeskCapRefreshModeLabel: '重新整理方式',
  workdeskCapRefreshModeAuto: '自動',
  workdeskCapRefreshModeManual: '手動',
  workdeskCapRefreshModeAutoDesc: '偵測到新模組或新提交時自動於背景重新整理摘要。',
  workdeskCapRefreshModeManualDesc: '僅在手動點擊「AI 摘要」時呼叫模型，避免背景消耗額度。',
  workdeskCapToggleTip: '用模型提煉業務模組名稱與近期關鍵變動',
  workdeskCapUnmappedNotice: '{count} 個新模組',
  workdeskCapStaleSummaryNotice: '有新提交',
  workdeskCapUpdateNowBtn: '更新',
  workdeskCapSyncingLabel: '提煉中…',
  workdeskCapLegendTrunk: '已合主幹',
  workdeskCapLegendFlight: '在途變動',
  workdeskCapLegendOverlap: '同改重疊',
  workdeskCapOtherTileTitle: '其他低頻變動 (+{count})',
  workdeskCapOtherTileHint: '點擊檢視其餘 {count} 個模組',
  workdeskGlobalExpandRepos: '全部 {count}',
  workdeskCapFocusSummaryLabel: '近期關鍵變動摘要',
  workdeskCapFocusNoSummary: '已抽樣到檔案變動；開啟 AI 語義摘要可自動提煉業務職責與關鍵變更要點。',
  workdeskCapTagDepBuild: '相依/建置',
  workdeskCapTagDepBuildTip: '涉及套件清單（package.json/go.mod/Cargo.toml）、建置設定或 CI 流水線變更',
  workdeskCapTagContract: '契約/Schema',
  workdeskCapTagContractTip: '涉及介面契約（Proto/OpenAPI/GraphQL）或資料庫模型/遷移腳本變更，請注意上下游聯動',
  workdeskCapOverlapBadge: '同改重疊',
  workdeskCapOverlapTip: '多條脈絡同時修改了相同檔案：{files}',
  workdeskCapFilesUnit: '{count} 檔案',
  workdeskCapFilesTip: '共觸達 {total} 個不同檔案（主幹已合入 {trunk} 個 · 在途未合 {flight} 個）',
  workdeskCapBranchesUnit: '{count} 分支',
  workdeskCapBranchesTip: '涉及 {count} 條活躍分支',
  workdeskCapSplitTip: '青綠：已合入主幹 · 琥珀：在途未合',
  workdeskCapHeatLegendTip: '色塊面積與顏色深淺代表變動檔案佔比熱度；青綠為主幹已合主導，琥珀為在途未合主導',
  workdeskCapTrunkShort: '主幹 {count}',
  workdeskCapInFlightShort: '在途 {count}',
  workdeskCapRepoStateTrunk: '已合主幹',
  workdeskCapRepoStateFlight: '在途未合',
  workdeskCapRepoStateBoth: '主幹+在途',
  workdeskCapRepoStateCollision: '同改重疊',
  workdeskCapUnmappedBadge: '待提煉',
  workdeskCapDrillBranchesHeading: '涉及活躍分支',
  workdeskCapDrillFilesHeading: '關鍵變動檔案（點擊核驗程式碼差異）',
  workdeskCapQuoteTip: '將該業務能力/模組摘要一鍵引用給 Yggi 追問',
  workdeskCapRenameTip: '重新命名業務能力（重新命名後鎖定，不被 AI 覆蓋）',
  workdeskCapRenameSave: '儲存',
  workdeskCapEmptyHint: '近期抽樣提交中暫未偵測到檔案變動。',
  workdeskCapGateUnavailableTitle: '開啟此能力需要先接入模型',
  workdeskCapGateUnavailableDesc:
    '「AI 語義摘要與能力聚合」需要呼叫模型（支援瀏覽器內建小模型、本機 Ollama 或雲端大模型）將裸目錄提煉為業務能力名並抽取關鍵變動摘要。目前尚未偵測到已接入的可用模型。',
  workdeskCapGateGoSettingsBtn: '設定模型',
  workdeskCapConsentTitle: 'AI 業務能力命名與關鍵摘要設定',
  workdeskCapConsentSubtitle: '告別晦澀的目錄/檔案名：自動歸納跨倉業務能力名稱，並從提交記錄中提煉一句話關鍵變動摘要（輕量 3B~8B 小模型即可勝任）。',
  workdeskCapModelSelectLabel: '選擇用於摘要與歸納的模型',
  workdeskCapTierLocalFree: '本機算力 · 免額度',
  workdeskCapTierCloudMetered: '雲端 / 訂閱額度模型',
  workdeskCapNoticeLocalFree: '使用所選本機/端側小模型執行，僅用本機算力（0 Token 消耗），有新內容時自動於背景靜默重新整理，無需手動重新整理。',
  workdeskCapNoticeCloudMetered:
    '該能力呼叫所選雲端/訂閱大模型提煉目錄與提交摘要，每次執行約消耗 1.5K~3.5K Tokens（產生 API Token 或訂閱額度消耗）。結果按分支 Head SHA 持久快取，主幹未更新時日常瀏覽 0 消耗。',
  workdeskCapAutoSyncLabel: '發現新模組或新提交時，於背景閒置時自動增量重新整理摘要',
  workdeskCapAutoSyncDescLocal: '本機小模型推薦開啟：僅在提交推進且無前景 Yggi 對話執行時靜默增量執行。',
  workdeskCapAutoSyncDescCloud: '雲端/訂閱模型預設關閉，避免背景靜默消耗你的 Token 或訂閱額度。',
  workdeskCapConfirmEnableBtn: '開啟',
  workdeskCapSaveSettingsBtn: '儲存',
  workdeskCapDisableBtn: '關閉',
  workdeskCapNoModelToast: '請先接入可用模型後再開啟 AI 業務能力與摘要提煉',
  workdeskCapSyncSuccessToast: '已更新業務能力版圖與關鍵變動摘要',
  workdeskCapSyncFailedToast: '呼叫模型提煉摘要失敗，已保留基礎態勢版圖',
}
