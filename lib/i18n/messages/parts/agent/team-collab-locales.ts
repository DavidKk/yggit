export interface TeamCollabMessages {
  teamAdminNavWorkspaces?: string
  teamAdminWorkspacesDesc?: string
  teamAdminWorkspacesEmptyTitle?: string
  teamAdminWorkspacesEmptyDesc?: string
  teamAdminWorkspaceAddBtn?: string
  teamAdminWorkspaceEditTitle?: string
  teamAdminWorkspaceNewTitle?: string
  teamAdminWorkspaceNameLabel?: string
  teamAdminWorkspaceNamePlaceholder?: string
  teamAdminWorkspaceDescLabel?: string
  teamAdminWorkspaceDescPlaceholder?: string
  teamAdminWorkspaceGroupLabel?: string
  teamAdminWorkspaceReposLabel?: string
  teamAdminWorkspaceReposDesc?: string
  teamAdminWorkspaceAddRepoBtn?: string
  teamAdminWorkspaceRepoUrlPlaceholder?: string
  teamAdminWorkspaceRepoBranchPlaceholder?: string
  teamAdminWorkspaceRepoRolePlaceholder?: string
  teamAdminWorkspaceSaveBtn?: string
  teamAdminWorkspaceCancelBtn?: string
  teamAdminWorkspaceSavedToast?: string
  teamAdminWorkspaceDeletedToast?: string
  teamAdminWorkspaceRepoCountBadge?: string
  teamClientWorkspacesTitle?: string
  teamClientWorkspacesDesc?: string
  teamClientWorkspaceImportBtn?: string
  teamClientWorkspaceImporting?: string
  teamClientWorkspaceImportedToast?: string
  teamClientWorkspacesEmpty?: string
  deepLinkCopyBtnTooltip?: string
  deepLinkCopiedToast?: string
  foregroundRunNotice?: string
}

export const teamCollabEn: Required<TeamCollabMessages> = {
  teamAdminNavWorkspaces: 'Workspace Catalogs',
  teamAdminWorkspacesDesc: 'Define multi-repository collections by project or group for 1-click onboarding and cross-repo Agent contract checks.',
  teamAdminWorkspacesEmptyTitle: 'No multi-repo workspace catalogs yet',
  teamAdminWorkspacesEmptyDesc: 'Group related frontend, backend, and schema repositories so members can batch-import them in one click.',
  teamAdminWorkspaceAddBtn: 'Add Workspace',
  teamAdminWorkspaceEditTitle: 'Edit Workspace Catalog',
  teamAdminWorkspaceNewTitle: 'New Workspace Catalog',
  teamAdminWorkspaceNameLabel: 'Workspace Name',
  teamAdminWorkspaceNamePlaceholder: 'e.g. Storefront & Checkout Core',
  teamAdminWorkspaceDescLabel: 'Description',
  teamAdminWorkspaceDescPlaceholder: 'Optional notes on upstream/downstream repository relationships',
  teamAdminWorkspaceGroupLabel: 'Target Group',
  teamAdminWorkspaceReposLabel: 'Repositories',
  teamAdminWorkspaceReposDesc: 'Add Git remote URLs, default baseline branches, and optional role tags (e.g. frontend, api, proto).',
  teamAdminWorkspaceAddRepoBtn: 'Add Repository',
  teamAdminWorkspaceRepoUrlPlaceholder: 'https://github.com/org/repo.git',
  teamAdminWorkspaceRepoBranchPlaceholder: 'main',
  teamAdminWorkspaceRepoRolePlaceholder: 'Role tag (e.g. api)',
  teamAdminWorkspaceSaveBtn: 'Save Workspace',
  teamAdminWorkspaceCancelBtn: 'Cancel',
  teamAdminWorkspaceSavedToast: 'Saved workspace catalog',
  teamAdminWorkspaceDeletedToast: 'Deleted workspace catalog',
  teamAdminWorkspaceRepoCountBadge: '{count} repos',
  teamClientWorkspacesTitle: 'Team Workspace Catalogs',
  teamClientWorkspacesDesc: 'Batch-import your team’s multi-repository collections into the local workbench.',
  teamClientWorkspaceImportBtn: 'Import Catalog',
  teamClientWorkspaceImporting: 'Importing…',
  teamClientWorkspaceImportedToast: 'Imported {count} repositories into "{name}"',
  teamClientWorkspacesEmpty: 'No workspace catalogs published for your groups yet.',
  deepLinkCopyBtnTooltip: 'Copy Deep Link',
  deepLinkCopiedToast: 'Copied deep link to clipboard',
  foregroundRunNotice: 'Running in this browser tab; closing or refreshing the page will interrupt this task.',
}

export const teamCollabZh: Required<TeamCollabMessages> = {
  teamAdminNavWorkspaces: '多仓库清单',
  teamAdminWorkspacesDesc: '按项目或团队分组定义关联仓库集合，支持新人一键导入与跨仓库契约感知。',
  teamAdminWorkspacesEmptyTitle: '尚未配置多仓库工作区清单',
  teamAdminWorkspacesEmptyDesc: '将强关联的前后端、网关与协议仓库组合在一起，方便成员客户端一键批量导入。',
  teamAdminWorkspaceAddBtn: '新建清单',
  teamAdminWorkspaceEditTitle: '编辑多仓库清单',
  teamAdminWorkspaceNewTitle: '新建多仓库清单',
  teamAdminWorkspaceNameLabel: '清单名称',
  teamAdminWorkspaceNamePlaceholder: '例如：独立站交易核心工作区',
  teamAdminWorkspaceDescLabel: '清单说明',
  teamAdminWorkspaceDescPlaceholder: '选填，简述上下游仓库职责与契约关系',
  teamAdminWorkspaceGroupLabel: '可见分组',
  teamAdminWorkspaceReposLabel: '关联仓库列表',
  teamAdminWorkspaceReposDesc: '填写仓库 Git 远端地址、默认基线分支及角色标签（如 frontend / api / proto）。',
  teamAdminWorkspaceAddRepoBtn: '添加仓库',
  teamAdminWorkspaceRepoUrlPlaceholder: 'https://github.com/org/repo.git',
  teamAdminWorkspaceRepoBranchPlaceholder: 'main',
  teamAdminWorkspaceRepoRolePlaceholder: '角色标签（如 api）',
  teamAdminWorkspaceSaveBtn: '保存清单',
  teamAdminWorkspaceCancelBtn: '取消',
  teamAdminWorkspaceSavedToast: '已保存多仓库工作区清单',
  teamAdminWorkspaceDeletedToast: '已删除多仓库工作区清单',
  teamAdminWorkspaceRepoCountBadge: '{count} 个仓库',
  teamClientWorkspacesTitle: '团队多仓库工作区清单',
  teamClientWorkspacesDesc: '将当前团队或所属分组的关联仓库集合一键批量注册到本地工作台目录。',
  teamClientWorkspaceImportBtn: '一键导入',
  teamClientWorkspaceImporting: '导入中…',
  teamClientWorkspaceImportedToast: '已导入 {count} 个仓库至分组「{name}」',
  teamClientWorkspacesEmpty: '当前团队暂未下发关联仓库清单。',
  deepLinkCopyBtnTooltip: '复制深度链接',
  deepLinkCopiedToast: '已复制现场深度链接',
  foregroundRunNotice: '当前任务运行在此浏览器标签页，关闭或刷新页面将中断任务。',
}

export const teamCollabCht: Required<TeamCollabMessages> = {
  teamAdminNavWorkspaces: '多儲存庫清單',
  teamAdminWorkspacesDesc: '按專案或團隊分組定義關聯儲存庫集合，支援新人一鍵匯入與跨儲存庫契約感知。',
  teamAdminWorkspacesEmptyTitle: '尚未設定多儲存庫工作區清單',
  teamAdminWorkspacesEmptyDesc: '將強關聯的前後端、閘道與協定儲存庫組合在一起，方便成員用戶端一鍵批次匯入。',
  teamAdminWorkspaceAddBtn: '新增清單',
  teamAdminWorkspaceEditTitle: '編輯多儲存庫清單',
  teamAdminWorkspaceNewTitle: '新增多儲存庫清單',
  teamAdminWorkspaceNameLabel: '清單名稱',
  teamAdminWorkspaceNamePlaceholder: '例如：獨立站交易核心工作區',
  teamAdminWorkspaceDescLabel: '清單說明',
  teamAdminWorkspaceDescPlaceholder: '選填，簡述上下游儲存庫職責與契約關係',
  teamAdminWorkspaceGroupLabel: '可見分組',
  teamAdminWorkspaceReposLabel: '關聯儲存庫清單',
  teamAdminWorkspaceReposDesc: '填寫儲存庫 Git 遠端位址、預設基線分支及角色標籤（如 frontend / api / proto）。',
  teamAdminWorkspaceAddRepoBtn: '新增儲存庫',
  teamAdminWorkspaceRepoUrlPlaceholder: 'https://github.com/org/repo.git',
  teamAdminWorkspaceRepoBranchPlaceholder: 'main',
  teamAdminWorkspaceRepoRolePlaceholder: '角色標籤（如 api）',
  teamAdminWorkspaceSaveBtn: '儲存清單',
  teamAdminWorkspaceCancelBtn: '取消',
  teamAdminWorkspaceSavedToast: '已儲存多儲存庫工作區清單',
  teamAdminWorkspaceDeletedToast: '已刪除多儲存庫工作區清單',
  teamAdminWorkspaceRepoCountBadge: '{count} 個儲存庫',
  teamClientWorkspacesTitle: '團隊多儲存庫工作區清單',
  teamClientWorkspacesDesc: '將目前團隊或所屬分組的關聯儲存庫集合一鍵批次註冊到本機工作台目錄。',
  teamClientWorkspaceImportBtn: '一鍵匯入',
  teamClientWorkspaceImporting: '匯入中…',
  teamClientWorkspaceImportedToast: '已匯入 {count} 個儲存庫至分組「{name}」',
  teamClientWorkspacesEmpty: '目前團隊暫未下發關聯儲存庫清單。',
  deepLinkCopyBtnTooltip: '複製深度連結',
  deepLinkCopiedToast: '已複製現場深度連結',
  foregroundRunNotice: '目前任務執行於此瀏覽器分頁，關閉或重新整理頁面將會中斷任務。',
}
