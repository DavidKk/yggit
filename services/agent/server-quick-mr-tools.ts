import {
  QUICK_MR_FILE_DIFF_TOOL,
  QUICK_MR_FINALIZE_WT_TOOL,
  QUICK_MR_OVERVIEW_TOOL,
  QUICK_MR_PREFLIGHT_TOOL,
  QUICK_MR_PREPARE_WT_TOOL,
  QUICK_MR_READ_WT_FILE_TOOL,
  QUICK_MR_UPSERT_TOOL,
  QUICK_MR_WRITE_WT_FILE_TOOL,
} from '@/lib/agent/quick-mr-tools'
import type { ServerToolDispatchResult } from '@/services/agent/server-tools'
import { inspectBranchChangesOverview, readBranchFileDiff } from '@/services/git/mr-branch-inspector'
import {
  createOrUpdateLocalMergeRequest,
  finalizeConflictMergeWorktree,
  preflightQuickMrPipeline,
  prepareConflictMergeWorktree,
  readConflictWorktreeFile,
  writeConflictWorktreeFile,
} from '@/services/git/mr-conflict-worktree'

function strArg(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
}

export async function executeLocalServerQuickMrTool(tool: string, args: Record<string, unknown>, defaultRepo?: string): Promise<ServerToolDispatchResult> {
  const repo = strArg(args.repo) || defaultRepo
  const remoteUrl = strArg(args.remoteUrl)

  switch (tool) {
    case QUICK_MR_PREFLIGHT_TOOL: {
      const sourceBranch = strArg(args.sourceBranch)
      const targetBranch = strArg(args.targetBranch)
      if (!sourceBranch || !targetBranch) return { ok: false, error: 'sourceBranch and targetBranch are required' }
      const data = await preflightQuickMrPipeline({
        repo,
        remoteUrl,
        sourceBranch,
        targetBranch,
        pushSource: typeof args.pushSource === 'boolean' ? args.pushSource : true,
      })
      return { ok: true, data }
    }

    case QUICK_MR_OVERVIEW_TOOL: {
      const sourceBranch = strArg(args.sourceBranch)
      const targetBranch = strArg(args.targetBranch)
      if (!sourceBranch || !targetBranch) return { ok: false, error: 'sourceBranch and targetBranch are required' }
      const data = await inspectBranchChangesOverview({
        repo,
        remoteUrl,
        sourceBranch,
        targetBranch,
      })
      return { ok: true, data: data as unknown as Record<string, unknown> }
    }

    case QUICK_MR_FILE_DIFF_TOOL: {
      const sourceBranch = strArg(args.sourceBranch)
      const targetBranch = strArg(args.targetBranch)
      const paths = Array.isArray(args.paths) ? args.paths.filter((p): p is string => typeof p === 'string') : []
      if (!sourceBranch || !targetBranch || paths.length === 0) {
        return { ok: false, error: 'sourceBranch, targetBranch, and non-empty paths[] are required' }
      }
      const data = await readBranchFileDiff({
        repo,
        remoteUrl,
        sourceBranch,
        targetBranch,
        baseShaOverride: strArg(args.baseShaOverride),
        paths,
        offsetLine: typeof args.offsetLine === 'number' ? args.offsetLine : undefined,
        maxLinesPerFile: typeof args.maxLinesPerFile === 'number' ? args.maxLinesPerFile : undefined,
      })
      return { ok: true, data: data as unknown as Record<string, unknown> }
    }

    case QUICK_MR_PREPARE_WT_TOOL: {
      const sourceBranch = strArg(args.sourceBranch)
      const targetBranch = strArg(args.targetBranch)
      if (!sourceBranch || !targetBranch) return { ok: false, error: 'sourceBranch and targetBranch are required' }
      const data = await prepareConflictMergeWorktree({
        repo,
        remoteUrl,
        sourceBranch,
        targetBranch,
        mergeBranchName: strArg(args.mergeBranchName),
      })
      return { ok: true, data }
    }

    case QUICK_MR_READ_WT_FILE_TOOL: {
      const sessionId = strArg(args.sessionId)
      const filePath = strArg(args.filePath)
      if (!sessionId || !filePath) return { ok: false, error: 'sessionId and filePath are required' }
      const data = await readConflictWorktreeFile({
        sessionId,
        filePath,
        offsetLine: typeof args.offsetLine === 'number' ? args.offsetLine : undefined,
        maxLines: typeof args.maxLines === 'number' ? args.maxLines : undefined,
      })
      return { ok: true, data }
    }

    case QUICK_MR_WRITE_WT_FILE_TOOL: {
      const sessionId = strArg(args.sessionId)
      const filePath = strArg(args.filePath)
      if (!sessionId || !filePath || typeof args.content !== 'string') {
        return { ok: false, error: 'sessionId, filePath, and string content are required' }
      }
      const data = await writeConflictWorktreeFile({
        sessionId,
        filePath,
        content: args.content,
        isCallChainAdaptation: args.isCallChainAdaptation === true,
      })
      return { ok: true, data }
    }

    case QUICK_MR_FINALIZE_WT_TOOL: {
      const sessionId = strArg(args.sessionId)
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      const data = await finalizeConflictMergeWorktree({
        sessionId,
        commitMessage: strArg(args.commitMessage),
        pushMergeBranch: typeof args.pushMergeBranch === 'boolean' ? args.pushMergeBranch : true,
        abort: args.abort === true,
      })
      return { ok: true, data }
    }

    case QUICK_MR_UPSERT_TOOL: {
      const sourceBranch = strArg(args.sourceBranch)
      const targetBranch = strArg(args.targetBranch)
      const title = strArg(args.title)
      if (!sourceBranch || !targetBranch || !title) {
        return { ok: false, error: 'sourceBranch, targetBranch, and title are required' }
      }
      const res = await createOrUpdateLocalMergeRequest({
        repo,
        remoteUrl,
        sourceBranch,
        targetBranch,
        title,
        description: strArg(args.description),
        updateSectionMarkdown: strArg(args.updateSectionMarkdown),
        sourceTipSha: strArg(args.sourceTipSha),
        draft: args.draft === true,
        forceAppend: args.forceAppend === true,
      })
      return {
        ok: true,
        data: {
          ...res.mr,
          checkReport: res.checkReport,
        },
      }
    }

    default:
      return { ok: false, error: `Unsupported Quick MR tool: ${tool}` }
  }
}
