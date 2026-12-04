import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

export type SystemPromptLocaleKeys = Pick<
  GitAgentMessages,
  | 'tabPrompts'
  | 'promptsSectionDesc'
  | 'promptsPresetCardTitle'
  | 'promptsPresetCardDesc'
  | 'promptsCustomCardTitle'
  | 'promptsCustomCardDesc'
  | 'promptsAddBtn'
  | 'promptsEmptyTitle'
  | 'promptsEmptyDesc'
  | 'promptsBadgePreset'
  | 'promptsBadgeCustom'
  | 'promptsBadgeStandard'
  | 'promptsBadgeCompact'
  | 'promptsBadgeReadonly'
  | 'promptsActionView'
  | 'promptsActionEdit'
  | 'promptsActionDuplicate'
  | 'promptsActionDelete'
  | 'promptsReadonlyNotice'
  | 'promptsDetailViewTitle'
  | 'promptsDetailViewDesc'
  | 'promptsDetailEditDesc'
  | 'promptsDetailNotFound'
  | 'promptsSavedSuccess'
  | 'promptsCreatedSuccess'
  | 'promptsDeletedSuccess'
  | 'promptsDeleteConfirmTitle'
  | 'promptsDeleteConfirmDesc'
  | 'promptsModalCreateTitle'
  | 'promptsModalEditTitle'
  | 'promptsFieldName'
  | 'promptsFieldNamePlaceholder'
  | 'promptsFieldDesc'
  | 'promptsFieldDescPlaceholder'
  | 'promptsFieldTier'
  | 'promptsFieldTierStandard'
  | 'promptsFieldTierCompact'
  | 'promptsFieldContent'
  | 'promptsFieldContentPlaceholder'
  | 'promptsFieldStats'
  | 'promptsAiAssistBtn'
  | 'promptsAiAssistPrompt'
  | 'promptsOptionalTag'
  | 'promptsEditorLabel'
  | 'promptsInlineAssistLabel'
  | 'promptsInlineActionGenerate'
  | 'promptsInlineActionOptimize'
  | 'promptsInlineActionConcise'
  | 'promptsInlineInputPlaceholder'
  | 'promptsInlineRunningGenerate'
  | 'promptsInlineRunningOptimize'
  | 'promptsInlineRunningConcise'
  | 'promptsInlineRunningCustom'
  | 'promptsInlineStop'
  | 'promptsInlineReviewTitle'
  | 'promptsInlineReject'
  | 'promptsInlineAccept'
  | 'promptsInlineNeedModel'
  | 'promptsInlineNeedContent'
  | 'promptsInlineErrorFallback'
  | 'promptsPresetStandardName'
  | 'promptsPresetStandardDesc'
  | 'promptsPresetCompactName'
  | 'promptsPresetCompactDesc'
  | 'modelSmallLabel'
  | 'modelSmallDesc'
  | 'modelSmallBadge'
  | 'modelPromptLabel'
  | 'modelPromptDesc'
  | 'modelPromptAutoOption'
  | 'modelPromptAutoResolvedHint'
  | 'modelPromptManageLink'
  | 'modelPromptCustomBadge'
>

export const systemPromptEn: SystemPromptLocaleKeys = {
  tabPrompts: 'System Prompts',
  promptsSectionDesc: 'Create multiple custom system prompts at the top or inspect the two read-only built-in presets below. Click any entry to view full instructions.',
  promptsPresetCardTitle: 'Built-in Presets',
  promptsPresetCardDesc: 'Default system instructions matched by model type. Click a title to view details.',
  promptsCustomCardTitle: 'Custom System Prompts',
  promptsCustomCardDesc: 'Custom instructions bound per model channel. Click a title to edit details.',
  promptsAddBtn: 'New Prompt',
  promptsEmptyTitle: 'No custom system prompts yet',
  promptsEmptyDesc: 'Create your own system prompt or duplicate a built-in preset below to customize model behavior.',
  promptsBadgePreset: 'Preset',
  promptsBadgeCustom: 'Custom',
  promptsBadgeStandard: 'Standard',
  promptsBadgeCompact: 'Small Model',
  promptsBadgeReadonly: 'Read-only',
  promptsActionView: 'Details',
  promptsActionEdit: 'Edit',
  promptsActionDuplicate: 'Duplicate',
  promptsActionDelete: 'Delete',
  promptsReadonlyNotice: 'Built-in preset system prompts are read-only and cannot be modified. Duplicate as a custom prompt if you want to customize it.',
  promptsDetailViewTitle: 'Preset System Prompt Details',
  promptsDetailViewDesc: 'Read-only built-in instruction content. You can copy it into a custom prompt.',
  promptsDetailEditDesc: 'Inspect and edit this custom system prompt name, target size, and full instructions.',
  promptsDetailNotFound: 'System prompt not found or has been removed.',
  promptsSavedSuccess: 'System prompt saved',
  promptsCreatedSuccess: 'Created custom system prompt',
  promptsDeletedSuccess: 'Deleted custom system prompt',
  promptsDeleteConfirmTitle: 'Delete custom system prompt?',
  promptsDeleteConfirmDesc: 'Delete "{name}"? Any model bound to this prompt will fall back to Smart Default.',
  promptsModalCreateTitle: 'New Custom System Prompt',
  promptsModalEditTitle: 'Edit Custom System Prompt',
  promptsFieldName: 'Prompt Name',
  promptsFieldNamePlaceholder: 'e.g. Concise Chinese Reviewer',
  promptsFieldDesc: 'Description',
  promptsFieldDescPlaceholder: 'Optional note describing when to bind this prompt to a model...',
  promptsFieldTier: 'Recommended Model Size',
  promptsFieldTierStandard: 'Standard / Large Context',
  promptsFieldTierCompact: 'Small / Compact Context',
  promptsFieldContent: 'System Prompt Instructions',
  promptsFieldContentPlaceholder: 'Enter the system instruction message sent at the start of each conversation...',
  promptsFieldStats: '{chars} chars · ~{tokens} tokens',
  promptsAiAssistBtn: 'Draft with Yggi',
  promptsAiAssistPrompt:
    'Inspect the current System Prompt editor draft using yggit_get_prompt_editor_state and help me write or refine clear, structured English System Prompt instructions using yggit_update_prompt_draft.',
  promptsOptionalTag: 'Optional',
  promptsEditorLabel: 'Prompt',
  promptsInlineAssistLabel: 'AI Assist',
  promptsInlineActionGenerate: 'Generate',
  promptsInlineActionOptimize: 'Optimize',
  promptsInlineActionConcise: 'Concise',
  promptsInlineInputPlaceholder: 'Describe what to generate or change...',
  promptsInlineRunningGenerate: 'Generating...',
  promptsInlineRunningOptimize: 'Optimizing...',
  promptsInlineRunningConcise: 'Condensing...',
  promptsInlineRunningCustom: 'Applying edits...',
  promptsInlineStop: 'Stop',
  promptsInlineReviewTitle: 'Review AI changes',
  promptsInlineReject: 'Reject',
  promptsInlineAccept: 'Accept',
  promptsInlineNeedModel: 'Configure an active AI model channel before using AI Assist.',
  promptsInlineNeedContent: 'Enter prompt instructions first before optimizing or condensing.',
  promptsInlineErrorFallback: 'AI assist failed to generate changes.',
  promptsPresetStandardName: 'Standard',
  promptsPresetStandardDesc: 'Full-featured system instructions for regular and large-context models.',
  promptsPresetCompactName: 'Compact',
  promptsPresetCompactDesc: 'Streamlined instructions tailored for compact-context and lightweight models.',
  modelSmallLabel: 'Small Model Profile',
  modelSmallDesc: 'Use the compact prompt and budget preset by default.',
  modelSmallBadge: 'Small Model',
  modelPromptLabel: 'System Prompt',
  modelPromptDesc: 'Auto-matched by model size, or pin a specific prompt.',
  modelPromptAutoOption: 'Smart Default ({name})',
  modelPromptAutoResolvedHint: 'Auto: {name}',
  modelPromptManageLink: 'Manage Prompts',
  modelPromptCustomBadge: 'Prompt: {name}',
}

export const systemPromptZh: SystemPromptLocaleKeys = {
  tabPrompts: 'System Prompt',
  promptsSectionDesc: '上方可添加与管理多套自定义 System Prompt，底部展示 2 套只读内置预设。列表仅展示条目摘要，点击条目进入详情查看或编辑正文内容。',
  promptsPresetCardTitle: '内置预设',
  promptsPresetCardDesc: '按模型类型自动匹配的默认系统提示词，点击标题查看详情。',
  promptsCustomCardTitle: '自定义 System Prompt',
  promptsCustomCardDesc: '可添加多套自定义提示词并在模型中绑定，点击标题查看或编辑详情。',
  promptsAddBtn: '新建 Prompt',
  promptsEmptyTitle: '暂无自定义 System Prompt',
  promptsEmptyDesc: '点击右上角“新建 Prompt”创建自定义提示词，或从下方内置预设“复制为自定义”开始定制。',
  promptsBadgePreset: '预设',
  promptsBadgeCustom: '自定义',
  promptsBadgeStandard: '普通模型',
  promptsBadgeCompact: '小模型',
  promptsBadgeReadonly: '只读',
  promptsActionView: '查看详情',
  promptsActionEdit: '编辑',
  promptsActionDuplicate: '复制为自定义',
  promptsActionDelete: '删除',
  promptsReadonlyNotice: '内置预设为只读模板，不可修改或删除；如需定制指令，可点击「复制为自定义」创建可编辑副本。',
  promptsDetailViewTitle: '内置预设详情（只读）',
  promptsDetailViewDesc: '查看内置系统预设的完整指令正文，支持一键复制为自定义 Prompt。',
  promptsDetailEditDesc: '查看并编辑自定义 System Prompt 名称、适用模型规格与完整指令正文。',
  promptsDetailNotFound: '未找到该 System Prompt，或已被删除。',
  promptsSavedSuccess: 'System Prompt 已保存',
  promptsCreatedSuccess: '已创建自定义 System Prompt',
  promptsDeletedSuccess: '已删除自定义 System Prompt',
  promptsDeleteConfirmTitle: '删除自定义 System Prompt？',
  promptsDeleteConfirmDesc: '确认删除「{name}」吗？引用它的模型渠道将自动回退为智能默认模式。',
  promptsModalCreateTitle: '新建自定义 System Prompt',
  promptsModalEditTitle: '自定义 System Prompt 详情',
  promptsFieldName: '名称',
  promptsFieldNamePlaceholder: '例如：严谨代码评审专家',
  promptsFieldDesc: '说明备注',
  promptsFieldDescPlaceholder: '可选：说明适用模型或行为风格...',
  promptsFieldTier: '适用模型规格',
  promptsFieldTierStandard: '普通 / 大上下文模型',
  promptsFieldTierCompact: '小模型 / 紧凑上下文',
  promptsFieldContent: 'System Prompt 正文内容',
  promptsFieldContentPlaceholder: '输入在每次对话开头注入的系统提示词指令...',
  promptsFieldStats: '{chars} 字符 · ~{tokens} tokens',
  promptsAiAssistBtn: 'Agent 辅助编写',
  promptsAiAssistPrompt:
    '请先调用 yggit_get_prompt_editor_state 读取当前 System Prompt 编辑草稿，并调用 yggit_update_prompt_draft 帮我起草或优化清晰、结构化的英文 System Prompt 指令。',
  promptsOptionalTag: '可选',
  promptsEditorLabel: 'Prompt',
  promptsInlineAssistLabel: 'AI 辅助',
  promptsInlineActionGenerate: '生成',
  promptsInlineActionOptimize: '优化',
  promptsInlineActionConcise: '精简',
  promptsInlineInputPlaceholder: '描述生成或修改要求...',
  promptsInlineRunningGenerate: '正在生成...',
  promptsInlineRunningOptimize: '正在优化...',
  promptsInlineRunningConcise: '正在精简...',
  promptsInlineRunningCustom: '正在修改...',
  promptsInlineStop: '停止',
  promptsInlineReviewTitle: '审查修改差异',
  promptsInlineReject: '拒绝',
  promptsInlineAccept: '接受修改',
  promptsInlineNeedModel: '请先配置可用的模型渠道后再使用 AI 辅助。',
  promptsInlineNeedContent: '请先输入提示词内容后再执行优化或精简。',
  promptsInlineErrorFallback: 'AI 辅助生成失败，请稍后重试。',
  promptsPresetStandardName: '标准完整',
  promptsPresetStandardDesc: '适合上下文充足模型的完整分析与工具执行指令。',
  promptsPresetCompactName: '轻量精简',
  promptsPresetCompactDesc: '面向端侧与紧凑上下文模型的精简高效指令。',
  modelSmallLabel: '标记为小模型',
  modelSmallDesc: '开启后默认使用小模型预设与紧凑策略。',
  modelSmallBadge: '小模型',
  modelPromptLabel: 'System Prompt 引用',
  modelPromptDesc: '默认按模型规格自动匹配，或指定固定模板。',
  modelPromptAutoOption: '智能默认 · {name}',
  modelPromptAutoResolvedHint: '自动：{name}',
  modelPromptManageLink: '管理',
  modelPromptCustomBadge: 'Prompt：{name}',
}

export const systemPromptCht: SystemPromptLocaleKeys = {
  tabPrompts: 'System Prompt',
  promptsSectionDesc: '上方可新增與管理多套自訂 System Prompt，底部展示 2 套唯讀內建預設。清單僅顯示摘要，點擊條目進入詳情檢視或編輯內文。',
  promptsPresetCardTitle: '內建預設',
  promptsPresetCardDesc: '依模型類型自動匹配的預設系統提示詞，點擊標題檢視詳情。',
  promptsCustomCardTitle: '自訂 System Prompt',
  promptsCustomCardDesc: '可新增多套自訂提示詞並在模型中綁定，點擊標題檢視或編輯詳情。',
  promptsAddBtn: '新增 Prompt',
  promptsEmptyTitle: '尚無自訂 System Prompt',
  promptsEmptyDesc: '點擊右上角「新增 Prompt」建立自訂提示詞，或從下方內建預設「複製為自訂」開始調整。',
  promptsBadgePreset: '預設',
  promptsBadgeCustom: '自訂',
  promptsBadgeStandard: '一般模型',
  promptsBadgeCompact: '小模型',
  promptsBadgeReadonly: '唯讀',
  promptsActionView: '檢視詳情',
  promptsActionEdit: '編輯',
  promptsActionDuplicate: '複製為自訂',
  promptsActionDelete: '刪除',
  promptsReadonlyNotice: '內建預設為唯讀範本，不可修改或刪除；如需調整指令，可點擊「複製為自訂」建立可編輯副本。',
  promptsDetailViewTitle: '內建預設詳情（唯讀）',
  promptsDetailViewDesc: '檢視內建系統預設的完整指令內文，支援一鍵複製為自訂 Prompt。',
  promptsDetailEditDesc: '檢視並編輯自訂 System Prompt 名稱、適用模型規格與完整指令內文。',
  promptsDetailNotFound: '找不到該 System Prompt，或已被刪除。',
  promptsSavedSuccess: 'System Prompt 已儲存',
  promptsCreatedSuccess: '已建立自訂 System Prompt',
  promptsDeletedSuccess: '已刪除自訂 System Prompt',
  promptsDeleteConfirmTitle: '刪除自訂 System Prompt？',
  promptsDeleteConfirmDesc: '確認刪除「{name}」嗎？引用它的模型管道將自動回退為智慧預設模式。',
  promptsModalCreateTitle: '新增自訂 System Prompt',
  promptsModalEditTitle: '自訂 System Prompt 詳情',
  promptsFieldName: '名稱',
  promptsFieldNamePlaceholder: '例如：嚴謹程式碼審查專家',
  promptsFieldDesc: '說明備註',
  promptsFieldDescPlaceholder: '選填：說明適用模型或行為風格...',
  promptsFieldTier: '適用模型規格',
  promptsFieldTierStandard: '一般 / 大上下文模型',
  promptsFieldTierCompact: '小模型 / 緊湊上下文',
  promptsFieldContent: 'System Prompt 內文內容',
  promptsFieldContentPlaceholder: '輸入在每次對話開頭注入的系統提示詞指令...',
  promptsFieldStats: '{chars} 字元 · ~{tokens} tokens',
  promptsAiAssistBtn: 'Agent 輔助編寫',
  promptsAiAssistPrompt: '請先呼叫 yggit_get_prompt_editor_state 讀取目前 System Prompt 編輯草稿，並呼叫 yggit_update_prompt_draft 協助起草或最佳化清晰的英文 System Prompt 指令。',
  promptsOptionalTag: '選填',
  promptsEditorLabel: 'Prompt',
  promptsInlineAssistLabel: 'AI 輔助',
  promptsInlineActionGenerate: '生成',
  promptsInlineActionOptimize: '最佳化',
  promptsInlineActionConcise: '精簡',
  promptsInlineInputPlaceholder: '描述生成或修改需求...',
  promptsInlineRunningGenerate: '正在生成...',
  promptsInlineRunningOptimize: '正在最佳化...',
  promptsInlineRunningConcise: '正在精簡...',
  promptsInlineRunningCustom: '正在修改...',
  promptsInlineStop: '停止',
  promptsInlineReviewTitle: '審查修改差異',
  promptsInlineReject: '拒絕',
  promptsInlineAccept: '接受修改',
  promptsInlineNeedModel: '請先設定可用的模型管道後再使用 AI 輔助。',
  promptsInlineNeedContent: '請先輸入提示詞內容後再進行最佳化或精簡。',
  promptsInlineErrorFallback: 'AI 輔助生成失敗，請稍後重試。',
  promptsPresetStandardName: '標準完整',
  promptsPresetStandardDesc: '適合上下文充足模型的完整分析與工具執行指令。',
  promptsPresetCompactName: '輕量精簡',
  promptsPresetCompactDesc: '面向端側與緊湊上下文模型的精簡高效指令。',
  modelSmallLabel: '標記為小模型',
  modelSmallDesc: '開啟後預設套用小模型預設與緊湊策略。',
  modelSmallBadge: '小模型',
  modelPromptLabel: 'System Prompt 引用',
  modelPromptDesc: '預設依模型規格自動匹配，或指定固定範本。',
  modelPromptAutoOption: '智慧預設 · {name}',
  modelPromptAutoResolvedHint: '自動：{name}',
  modelPromptManageLink: '管理',
  modelPromptCustomBadge: 'Prompt：{name}',
}
