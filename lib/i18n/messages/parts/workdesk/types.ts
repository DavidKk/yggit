export interface WorkdeskMessages {
  title: string
  topbarTitle: string
  emptyTitle: string
  emptyDesc: string
  lane: {
    branch: string
    merge: string
    standard: string
    review: string
  }
  cards: {
    syncDefaultBranches: {
      title: string
      summary: string
    }
    remoteHealthAudit: {
      title: string
      summary: string
    }
    worktreeParallelDev: {
      title: string
      summary: string
    }
    cleanMergedBranches: {
      title: string
      summary: string
    }
    cleanStaleStashes: {
      title: string
      summary: string
    }
    reviewStaleDivergedBranches: {
      title: string
      summary: string
    }
    cleanWorktrees: {
      title: string
      summary: string
    }
    mergeDivergedBranches: {
      title: string
      summary: string
    }
    standardRepoHygiene: {
      title: string
      summary: string
    }
    standardCaseSensitivity: {
      title: string
      summary: string
    }
    standardProjectOrganization: {
      title: string
      summary: string
    }
    reviewPendingCommits: {
      title: string
      summary: string
    }
    reviewSensitiveSecrets: {
      title: string
      summary: string
    }
  }
  organization: {
    bannerTitle: string
    bannerDesc: string
    bannerAction: string
    prompt: string
    markSettledBtn: string
    markSettledSuccess: string
    allSettledTitle: string
    allSettledDesc: string
  }
  status: {
    safe: string
    warn: string
    bad: string
    dismissed: string
    unverified: string
  }
  scope: {
    projects: string
    projectsWorktrees: string
    worktrees: string
  }
  action: {
    back: string
    dismiss: string
    undoDismiss: string
    viewInGit: string
    openCommit: string
    openDiff: string
    checkNow: string
    refresh: string
    importRecipe: string
    exportRecipe: string
    sendToAgent: string
    agentVerifyNow: string
    agentVerifyTitle: string
    agentVerifyConfirmedRisk: string
    agentVerifyLikelyBenign: string
    agentVerifyNeedsAttention: string
    agentVerifyNoModel: string
    agentVerifyRecommendation: string
    cleanNow: string
    cleanNowBranchConfirmTitle: string
    cleanNowBranchConfirmDesc: string
    cleanNowStashConfirmTitle: string
    cleanNowStashConfirmDesc: string
    cleanNowSuccess: string
    cleanNowFailed: string
  }
  evidence: {
    title: string
    commit: string
    file: string
    conclusion: string
    noEvidence: string
    details: string
    worktreePath: string
    aheadBehind: string
    targetBranch: string
    commitsLabel: string
    filesLabel: string
    codeMarkers: string
    openFileDiff: string
    loadingCode: string
  }
  agent: {
    prompt: string
    badge: string
    syncPlanConfirm: string
  }
  detail: {
    taskList: string
    taskSet: string
    targetProject: string
    targetBranch: string
    problemBranch: string
    problemDesc: string
    causeTitle: string
    riskTitle: string
    suggestionTitle: string
    solutionTitle: string
    closeTaskSet: string
    agentAssistTitle: string
    agentAssistDesc: string
    diagnosisDesc: string
    evidenceDesc: string
    openRepo: string
    selectPrompt: string
    selectedCount: string
    addToAgentBtn: string
    quoteSelectedToAgent: string
    ignoreSelectedBtn: string
    ignoreSelectedConfirmTitle: string
    ignoreSelectedConfirmDesc: string
    ignoreSelectedSuccess: string
    selectAllBtn: string
    clearSelectionBtn: string
  }
  problemTitles: {
    merge: string
    sync: string
    worktree: string
    cleanMerged: string
    cleanStash: string
    staleDiverged: string
    cleanWorktree: string
    standard: string
    organization: string
    review: string
    default: string
  }
  import: {
    title: string
    subtitle: string
    matchedCount: string
    verifyMatched: string
    pendingMatch: string
    matched: string
    noMatchHint: string
    invalidRecipe: string
    selectDirectory: string
    checkInProgress: string
  }
  lastChecked: string
  justNow: string
  minutesAgo: string
  trashRelease?: string
  trashDrop?: string
  findings?: {
    branchNaming: string
    commitConvention: string
    syncUpToDate: string
    syncUnverified: string
    syncDiverged: string
    dirtyWorkspace: string
    checkedOutElsewhere: string
    remoteAhead: string
    localAhead: string
    mergeDiverged: string
    pendingCommits: string
    uncommittedChanges: string
    activeWorktree: string
    staleBranch: string
    cleanMergedBranch: string
    cleanStashMergedAndOld: string
    cleanStashMerged: string
    cleanStashOld: string
    staleDivergedBranch: string
    cleanWorktreeMissing: string
    cleanWorktreeMerged: string
    cleanWorktreeAbandoned: string
    featureBranchDelta: string
    bloatedGroupDetail: string
    bloatedGroup: string
    parallelInProgress: string
    mergeDivergedFallback: string
    standardFallback: string
    reviewFallback: string
  }
  ui?: {
    pendingTasksCount: string
    noPendingTasks: string
    dismissedCardToast: string
    branchesCount: string
    stashesCount: string
    projectsInvolved: string
    loadingTaskDetails: string
    taskNotFound: string
    stateSafeTooltip: string
    stateWarnTooltip: string
    stateBadTooltip: string
    switchSingleRepo: string
    addNewProject: string
    pasteRecipeHint: string
    pasteRecipePlaceholder: string
    parseRecipe: string
    recipeRepoList: string
    projectIndex: string
  }
  programTasks?: {
    manageBtn: string
    popoverTitle: string
    enableAll: string
    settingsBtn: string
    settingsTitle: string
    manageWatchBtn: string
    filterAll: string
    filterWatch: string
    filterProgram: string
    searchPlaceholder: string
    emptyFiltered: string
    watchSectionTitle: string
    programSectionTitle: string
    programSectionDesc: string
    recommendedBtn: string
    recommendedDesc: string
    recommendedAppliedToast: string
    resetManualBtn: string
    resetManualToast: string
    presetsLabel: string
    armedCount: string
    customPresetBadge: string
    presetAppliedToast: string
    autonomousConfirmTitle: string
    autonomousConfirmDesc: string
    autonomousConfirmBtn: string
    ignoredReposHint: string
    clearIgnoredBtn: string
    ignoredClearedToast: string
    openCardBtn: string
    taskMarkedCountBadge: string
    projectMarksTitle: string
    projectMarksDesc: string
    restoreAllBtn: string
    projectMarksSearchPlaceholder: string
    showMarkedOnlyBtn: string
    showAllReposBtn: string
    projectMarksEmpty: string
    markedByAgent: string
    markedByProgram: string
    markedByUser: string
    stateInvalidBadge: string
    stateIgnoredBadge: string
    manualIgnoredReason: string
    projectRestoredToast: string
    projectIgnoredToast: string
    presets: {
      manual: { name: string; badge: string; desc: string }
      conservative: { name: string; badge: string; desc: string }
      balanced: { name: string; badge: string; desc: string }
      autonomous: { name: string; badge: string; desc: string }
    }
  }
  automation?: {
    levelOff: string
    levelSafeOnly: string
    levelSafeAndWarn: string
    levelAll: string
    levelWatchAuto: string
    optionOff: string
    optionSafeOnly: string
    optionSafeAndWarn: string
    optionAllTiered: string
    optionAllAgent: string
    optionWatchAuto: string
    optionWatchNoTier: string
    lockedBadge: string
    lockedTooltip: string
    selectorAriaLabel: string
    selectorTooltip: string
    watchSelectorTooltip: string
    detailBarLabel: string
    agentCardPrefix: string
    agentMessageLead: string
    executedToast: string
    highRiskConfirmTitle: string
    highRiskConfirmDesc: string
    highRiskConfirmEnableBtn: string
    watchConfirmTitle: string
    watchConfirmDesc: string
    watchConfirmEnableBtn: string
    watchTriggeredToast: string
    programAgentTriggeredToast: string
  }
  customTasks?: {
    navLabel: string
    manageBtn: string
    sectionLabel: string
    modalTitle: string
    modalDesc: string
    addViaAgentBtn: string
    manageSkillsBtn: string
    agentCreatePrompt: string
    workdeskActiveBadge: string
    deleteSkillImpactTitle: string
    deleteSkillImpactDesc: string
    emptySkills: string
    presetsTitle: string
    presetsSubtitle: string
    presetAdded: string
    addPreset: string
    tasksTitle: string
    emptyTasks: string
    newTaskBtn: string
    quickInputPlaceholder: string
    quickAddBtn: string
    tuneScopeToggle: string
    editTaskTitle: string
    createTaskTitle: string
    fieldTitle: string
    fieldTitlePlaceholder: string
    fieldCategory: string
    fieldInstruction: string
    fieldInstructionDesc: string
    fieldInstructionPlaceholder: string
    fieldRepoFilter: string
    fieldRepoFilterDesc: string
    fieldBranchFilter: string
    fieldBranchFilterDesc: string
    fieldPathFilter: string
    fieldPathFilterDesc: string
    scopeHint: string
    saveBtn: string
    cancelEditBtn: string
    backToListBtn: string
    backToPreviousBtn: string
    runBtn: string
    editBtn: string
    deleteBtn: string
    agentBadge: string
    originPreset: string
    originUser: string
    originAgent: string
    customizedTag: string
    matchesCount: string
    noMatches: string
    statusDisabled: string
    statusNoModel: string
    statusError: string
    statusRunning: string
    runningBtn: string
    runStartedToast: string
    runAlreadyRunningToast: string
    runningDefaultPhase: string
    emptyWatchRiskHint: string
    createdToast: string
    updatedToast: string
    deletedToast: string
    runDoneToast: string
    actionFailedToast: string
    skillAwarenessToggleLabel: string
    skillAwarenessToggleDesc: string
    skillAwarenessEnabledToast: string
    skillAwarenessDisabledToast: string
    skillAwarenessDisableImpactConfirm: string
    allReposBadge: string
    allReposShort: string
    allReposCountTooltip: string
    conflictTrunkBanner: string
    conflictAskAgentBtn: string
    presets: {
      sensitiveCommitTitle: string
      sensitiveCommitDesc: string
      sensitivePathsTitle: string
      sensitivePathsDesc: string
      parallelWatchTitle: string
      parallelWatchDesc: string
      hotfixTitle: string
      hotfixDesc: string
      configEnvTitle: string
      configEnvDesc: string
      trunkSyncConflict: { title: string; desc: string }
      debugBypass: { title: string; desc: string }
      scopeCreep: { title: string; desc: string }
      crossRepoContract: { title: string; desc: string }
      duplicateStash: { title: string; desc: string }
      intentBehavior: { title: string; desc: string }
    }
  }
  awareness?: {
    sectionTitle: string
    sectionDesc: string
    alwaysIncludeLabel: string
    alwaysIncludeHint: string
    priorityLabel: string
    priorityDesc: string
    reposLabel: string
    branchesLabel: string
    eventsLabel: string
    eventRevisit: string
    eventRewrite: string
    eventSync: string
    statsSummary: string
    feedbackEffective: string
    feedbackIneffective: string
    badgeAwareness: string
    badgeAlwaysInclude: string
    badgeStandardSkill: string
    filterAll: string
    filterAwareness: string
    filterStandard: string
  }
}
