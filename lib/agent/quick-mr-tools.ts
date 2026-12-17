import type { AgentToolDefinition } from '@/lib/agent/types'

export const QUICK_MR_PREFLIGHT_TOOL = 'yggit_preflight_mr_pipeline'
export const QUICK_MR_OVERVIEW_TOOL = 'yggit_inspect_branch_changes_overview'
export const QUICK_MR_FILE_DIFF_TOOL = 'yggit_read_branch_file_diff'
export const QUICK_MR_PREPARE_WT_TOOL = 'yggit_prepare_conflict_merge_worktree'
export const QUICK_MR_READ_WT_FILE_TOOL = 'yggit_read_conflict_worktree_file'
export const QUICK_MR_WRITE_WT_FILE_TOOL = 'yggit_write_conflict_worktree_file'
export const QUICK_MR_FINALIZE_WT_TOOL = 'yggit_finalize_conflict_merge_worktree'
export const QUICK_MR_UPSERT_TOOL = 'yggit_create_or_update_merge_request'

export const QUICK_MR_READONLY_TOOL_NAMES = [QUICK_MR_OVERVIEW_TOOL, QUICK_MR_FILE_DIFF_TOOL, QUICK_MR_READ_WT_FILE_TOOL] as const

export const QUICK_MR_AGENT_TOOL_NAMES = new Set<string>([
  QUICK_MR_PREFLIGHT_TOOL,
  QUICK_MR_OVERVIEW_TOOL,
  QUICK_MR_FILE_DIFF_TOOL,
  QUICK_MR_PREPARE_WT_TOOL,
  QUICK_MR_READ_WT_FILE_TOOL,
  QUICK_MR_WRITE_WT_FILE_TOOL,
  QUICK_MR_FINALIZE_WT_TOOL,
  QUICK_MR_UPSERT_TOOL,
])

export const QUICK_MR_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: QUICK_MR_PREFLIGHT_TOOL,
      description:
        'Run Quick MR/PR preflight checks (before_sync & after_premerge lifecycle events), fetch latest remote source/target refs, optionally push unpushed source commits, and run in-memory git merge-tree conflict simulation + merge lineage attribution.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Optional repository path or identifier (defaults to active repository).' },
          remoteUrl: { type: 'string', description: 'Optional remote URL in multi-remote repositories.' },
          sourceBranch: { type: 'string', description: 'Source branch to merge from.' },
          targetBranch: { type: 'string', description: 'Target branch to merge into.' },
          pushSource: { type: 'boolean', description: 'Push local sourceBranch to remote before pre-merge check if ahead (default: true).' },
        },
        required: ['sourceBranch', 'targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_OVERVIEW_TOOL,
      description:
        'Read-only L0 overview of full-branch net changes (merge-base..source): returns commit list, net changed files with +/- counts, isConfig flags, and any existing open MR/PR on the same source->target pair (including lastUpdateMarkerSha for incremental updates). Always call this before reading individual file diffs.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Optional repository path or identifier.' },
          remoteUrl: { type: 'string', description: 'Optional remote URL in multi-remote repositories.' },
          sourceBranch: { type: 'string', description: 'Source branch name.' },
          targetBranch: { type: 'string', description: 'Target branch name.' },
        },
        required: ['sourceBranch', 'targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_FILE_DIFF_TOOL,
      description:
        'Read-only L1 paginated and secret-redacted Unified Diff reader for 1 to 8 selected files on sourceBranch relative to merge-base(target, source) or baseShaOverride. Use selectively on core logic files and all isConfig=true files instead of dumping the entire branch diff at once.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Optional repository path or identifier.' },
          remoteUrl: { type: 'string', description: 'Optional remote URL.' },
          sourceBranch: { type: 'string', description: 'Source branch name.' },
          targetBranch: { type: 'string', description: 'Target branch name.' },
          baseShaOverride: {
            type: 'string',
            description: 'Optional commit SHA (e.g. existingOpenMr.lastUpdateMarkerSha) to read only incremental diffs since the last MR update.',
          },
          paths: {
            type: 'array',
            items: { type: 'string' },
            description: '1 to 8 file paths from L0 overview to read diffs for.',
          },
          offsetLine: { type: 'number', description: '0-based starting diff line offset for pagination on large files (default: 0).' },
          maxLinesPerFile: { type: 'number', description: 'Maximum diff lines per file (default: 220, max: 500).' },
        },
        required: ['sourceBranch', 'targetBranch', 'paths'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_PREPARE_WT_TOOL,
      description:
        'When preflight detects merge conflicts, create an isolated temporary Git worktree checked out to merge/<slug> from the latest remote target branch and initiate a diff3 no-commit merge of sourceBranch without disturbing the user working tree.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Optional repository path or identifier.' },
          remoteUrl: { type: 'string', description: 'Optional remote URL.' },
          sourceBranch: { type: 'string', description: 'Conflicting source branch name.' },
          targetBranch: { type: 'string', description: 'Target branch name.' },
          mergeBranchName: { type: 'string', description: 'Optional custom merge/* branch name override.' },
        },
        required: ['sourceBranch', 'targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_READ_WT_FILE_TOOL,
      description:
        'Read-only file reader inside an active isolated conflict worktree session. Use to inspect diff3 conflict markers or read neighboring caller/type files to verify call-chain compatibility against target branch structure.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session ID returned by yggit_prepare_conflict_merge_worktree.' },
          filePath: { type: 'string', description: 'Repository-relative file path to inspect.' },
          offsetLine: { type: 'number', description: '0-based starting line offset (default: 0).' },
          maxLines: { type: 'number', description: 'Maximum lines to read (default: 300).' },
        },
        required: ['sessionId', 'filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_WRITE_WT_FILE_TOOL,
      description:
        'Write resolved file content and stage it inside an active isolated conflict worktree session. Set isCallChainAdaptation=true when adapting a non-conflicted downstream caller/type file required by target branch structure.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session ID returned by yggit_prepare_conflict_merge_worktree.' },
          filePath: { type: 'string', description: 'Repository-relative file path to write and stage.' },
          content: { type: 'string', description: 'Complete resolved file text with zero conflict markers.' },
          isCallChainAdaptation: {
            type: 'boolean',
            description: 'Set true if this file was not originally in sourceBranch diff but needed adaptation to keep call chains compiling.',
          },
        },
        required: ['sessionId', 'filePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_FINALIZE_WT_TOOL,
      description:
        'Run after_conflict_resolve checks (zero conflict markers, scope isolation, TARGET_DRIFT=none, custom checks), commit the merge resolution, push merge/* branch to remote, and clean up the temporary worktree.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session ID returned by yggit_prepare_conflict_merge_worktree.' },
          commitMessage: { type: 'string', description: 'Merge resolution commit message.' },
          pushMergeBranch: { type: 'boolean', description: 'Push merge/* branch to remote after committing (default: true).' },
          abort: { type: 'boolean', description: 'Set true to abort and clean up the temporary conflict worktree without committing.' },
        },
        required: ['sessionId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: QUICK_MR_UPSERT_TOOL,
      description:
        'Create a new Merge Request (GitLab) / Pull Request (GitHub) via OpenAPI, OR idempotently preserve an existing open MR/PR human description and append an incremental updateSectionMarkdown block (falling back to an MR note/PR comment if body > 48KB). Never auto-merges.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Optional repository path or identifier.' },
          remoteUrl: { type: 'string', description: 'Optional remote URL.' },
          sourceBranch: { type: 'string', description: 'Source branch name (e.g. feature branch or merge/* branch).' },
          targetBranch: { type: 'string', description: 'Target branch name.' },
          title: { type: 'string', description: 'MR / PR title.' },
          description: { type: 'string', description: 'Full structured Markdown description when creating a new MR/PR.' },
          updateSectionMarkdown: {
            type: 'string',
            description: 'Incremental "## Latest Update" Markdown section appended when an open MR/PR already exists on source->target.',
          },
          sourceTipSha: { type: 'string', description: 'Current source branch tip commit SHA recorded in the idempotent update anchor.' },
          draft: { type: 'boolean', description: 'Create as Draft MR/PR when true (default: false).' },
          forceAppend: { type: 'boolean', description: 'Force appending updateSectionMarkdown even if sourceTipSha matches last anchor.' },
        },
        required: ['sourceBranch', 'targetBranch', 'title'],
      },
    },
  },
]
