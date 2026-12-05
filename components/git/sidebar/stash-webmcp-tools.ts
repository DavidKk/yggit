import {
  buildStashSidebarAnnotations,
  describeStashFilterCriteria,
  evaluateAndFilterStashes,
  formatConciseStashLabel,
  parseStashFilterCriteria,
  STASH_FILTER_INPUT_PROPERTIES,
} from '@/lib/agent/stash-audit-helper'
import { getGitDriver } from '@/lib/git/driver'
import { setStashHidden } from '@/lib/git/stash-visibility'
import type { GitStash } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey, writeGitUiPref } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import type { GitSidebarToolContext, sidebarToolSource } from './webmcp-tools'

export type StashWriteAction = 'save' | 'apply' | 'pop' | 'drop' | 'edit'
export type StashToolContext = Pick<GitSidebarToolContext, 'view'> & {
  confirmStash: (action: StashWriteAction, stash: GitStash, repo: string, message?: string) => Promise<boolean>
  refreshAfterStash: (isActive: () => boolean) => Promise<void>
}

const targetProperties = {
  id: { type: 'string', pattern: '^stash@\\{[0-9]+\\}$' },
  hash: { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' },
}

export function buildGitStashTools(source: ReturnType<typeof sidebarToolSource>, getContext: () => StashToolContext | null): WebMcpToolDefinition[] {
  if (source === 'github-remote') return []

  function define(
    name: string,
    description: string,
    consequentialHint: boolean,
    properties: Record<string, unknown>,
    run: (context: StashToolContext, stash: GitStash, index: number, input: Record<string, unknown>) => unknown
  ): WebMcpToolDefinition {
    return {
      name: `yggit_${name}`,
      description: `${description} Use the exact id and hash returned by yggit_list_sidebar_items for section stash.`,
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint },
      inputSchema: { type: 'object', properties: { ...targetProperties, ...properties }, required: ['id', 'hash', ...Object.keys(properties)], additionalProperties: false },
      execute(input) {
        const context = getContext()
        if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
        const match = typeof input?.id === 'string' ? /^stash@\{(\d+)\}$/.exec(input.id) : null
        const index = Number(match?.[1])
        if (!Number.isSafeInteger(index) || typeof input?.hash !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.hash)) {
          return webMcpError('invalid_input', 'Provide a stash ID and its full object hash.')
        }
        const stash = context.view.stashes.find((entry) => entry.name === input.id && entry.hash === input.hash)
        if (!stash) return webMcpError('stash_stale', 'The stash entry has changed. List the stashes and select it again.')
        return run(context, stash, index, input)
      },
    }
  }

  function write(action: StashWriteAction, name: string, description: string): WebMcpToolDefinition {
    const properties: Record<string, unknown> = action === 'edit' ? { message: { type: 'string', minLength: 1, maxLength: 1024 } } : {}
    return define(name, `${description} Requires confirmation in Yggit.`, true, properties, async (context, stash, index, input) => {
      const message = typeof input.message === 'string' ? input.message.trim() : undefined
      if (action === 'edit' && (!message || typeof input.message !== 'string' || input.message.length > 1024 || message.includes('\0'))) {
        return webMcpError('invalid_input', 'Provide a nonempty stash message of up to 1024 characters.')
      }
      const { repo, displayPath } = context.view
      const confirmed = await context.confirmStash(action, stash, displayPath || repo, message)
      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (!confirmed) return { ok: true, status: 'cancelled' }
      if (!active.view.stashes.some((entry) => entry.name === stash.name && entry.hash === stash.hash && entry.subject === stash.subject)) {
        return webMcpError('stash_stale', 'The stash entry has changed. List the stashes and select it again.')
      }

      try {
        const result = await getGitDriver().stash(repo, { action, index, expectedHash: stash.hash, message })
        if (!result.ok) return webMcpError('stash_operation_failed', result.message)
        return { ok: true, action, id: stash.name, hash: stash.hash }
      } catch (error) {
        return webMcpError('stash_operation_failed', error instanceof Error ? error.message : 'The stash operation failed.')
      } finally {
        await active.refreshAfterStash(() => getContext()?.view.repo === repo)
      }
    })
  }

  const visibility = define(
    'set_stash_hidden',
    'Hide or reveal a stash in the sidebar and commit graph.',
    false,
    { hidden: { type: 'boolean' } },
    ({ view }, stash, _index, input) => {
      if (typeof input.hidden !== 'boolean') return webMcpError('invalid_input', 'Specify whether the stash should be hidden.')
      const key = repoPrefKey(view.repo, 'hiddenStashes')
      const hidden = readGitUiPref(key, Array.isArray) ?? []
      writeGitUiPref(key, setStashHidden(hidden, stash, input.hidden))
      return { ok: true, id: stash.name, hash: stash.hash, hidden: input.hidden }
    }
  )

  const save = {
    name: 'yggit_save_stash',
    description: 'Stash current working tree changes with an optional message and path list. Requires confirmation in Yggit.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', maxLength: 1024 },
        paths: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 512 } },
      },
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (input.message !== undefined && (typeof input.message !== 'string' || input.message.length > 1024 || input.message.includes('\0'))) {
        return webMcpError('invalid_input', 'Provide a valid stash message of up to 1024 characters.')
      }
      if (input.paths !== undefined && (!Array.isArray(input.paths) || input.paths.some((p) => typeof p !== 'string' || !p.trim() || p.length > 512 || p.includes('\0')))) {
        return webMcpError('invalid_input', 'Provide valid relative file paths.')
      }
      const message = typeof input.message === 'string' && input.message.trim() ? input.message.trim() : undefined
      const paths = Array.isArray(input.paths) && input.paths.length > 0 ? (input.paths as string[]) : undefined
      const { repo, displayPath } = context.view
      const placeholder: GitStash = { name: 'stash@{0}', hash: '', base: '', date: '', subject: message || 'Working tree changes' }
      const confirmed = await context.confirmStash('save', placeholder, displayPath || repo, message)
      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (!confirmed) return { ok: true, status: 'cancelled' }

      try {
        const result = await getGitDriver().stash(repo, { action: 'save', message, paths })
        if (!result.ok) return webMcpError('stash_operation_failed', result.message)
        return { ok: true, action: 'save', message: message || null, resultMessage: result.message }
      } catch (error) {
        return webMcpError('stash_operation_failed', error instanceof Error ? error.message : 'The stash save operation failed.')
      } finally {
        await active.refreshAfterStash(() => getContext()?.view.repo === repo)
      }
    },
  } satisfies WebMcpToolDefinition

  const cleanupStale = {
    name: 'yggit_cleanup_stale_stashes',
    description:
      'Safely drop multiple matching stashes in descending index order after confirmation. Filter by month (YYYY-MM), dateFrom/dateTo, branch, query, minAgeDays, maxAgeDays, onlyOrphanBranch, or ids (e.g. from paginated audits/inspections). Use this instead of calling yggit_drop_stash repeatedly.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
    inputSchema: {
      type: 'object',
      properties: STASH_FILTER_INPUT_PROPERTIES,
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      const nowMs = Date.now()
      const criteria = parseStashFilterCriteria(input || {}, nowMs)
      if (!criteria.hasFilter) {
        return webMcpError('invalid_input', 'Provide at least one filter: month (YYYY-MM), dateFrom/dateTo, branch, query, minAgeDays, maxAgeDays, onlyOrphanBranch=true, or ids.')
      }

      const matched = evaluateAndFilterStashes({
        stashes: context.view.stashes,
        branches: context.view.branches,
        remotes: context.view.remotes,
        criteria,
        nowMs,
      }).filter((entry) => entry.index >= 0)

      if (matched.length === 0) {
        return {
          ok: true,
          filter: describeStashFilterCriteria(criteria),
          ...(criteria.minAgeDays > 0 ? { minAgeDays: criteria.minAgeDays } : {}),
          matchedCount: 0,
          droppedCount: 0,
          droppedIds: [],
        }
      }

      const { repo, displayPath } = context.view
      const filterDesc = describeStashFilterCriteria(criteria)
      const previewNames = matched
        .slice(0, 5)
        .map((m) => m.stash.name)
        .join(', ')
      const summary = `${matched.length} stashes (${filterDesc}): ${previewNames}${matched.length > 5 ? ', ...' : ''}`
      const confirmed = await context.confirmStash('drop', { ...matched[0].stash, name: summary, subject: filterDesc }, displayPath || repo)
      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (!confirmed) {
        return {
          ok: true,
          status: 'cancelled',
          filter: filterDesc,
          ...(criteria.minAgeDays > 0 ? { minAgeDays: criteria.minAgeDays } : {}),
          matchedCount: matched.length,
          droppedCount: 0,
          sidebarSpotlightTargets: buildStashSidebarAnnotations(matched.map((m) => m.audited)),
        }
      }

      const descending = [...matched].sort((a, b) => b.index - a.index)
      const droppedIds: string[] = []
      const droppedNames: string[] = []
      const failed: Array<{ id: string; error: string }> = []
      const failedItems: typeof matched = []
      const driver = getGitDriver()

      try {
        for (const item of descending) {
          const result = await driver.stash(repo, { action: 'drop', index: item.index, expectedHash: item.stash.hash })
          if (result.ok) {
            droppedIds.push(item.stash.name)
            droppedNames.push(formatConciseStashLabel(item.audited.subject, item.audited.sourceBranch, item.stash.name))
          } else {
            failed.push({ id: item.stash.name, error: result.message })
            failedItems.push(item)
          }
        }
        return {
          ok: failed.length === 0,
          filter: filterDesc,
          ...(criteria.minAgeDays > 0 ? { minAgeDays: criteria.minAgeDays } : {}),
          matchedCount: matched.length,
          droppedCount: droppedIds.length,
          droppedIds,
          droppedNames,
          sidebarSpotlightTargets: failedItems.length > 0 ? buildStashSidebarAnnotations(failedItems.map((m) => m.audited)) : [],
          ...(failed.length > 0 ? { failed } : {}),
        }
      } finally {
        await active.refreshAfterStash(() => getContext()?.view.repo === repo)
      }
    },
  } satisfies WebMcpToolDefinition

  const inspectFiles = {
    name: 'yggit_inspect_stashes_files',
    description:
      'Inspect changed file counts and paths for stashes in small paginated batches (offset/limit, max 25). Supports all metadata filters plus optional minFiles/maxFiles filtering.',
    annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...STASH_FILTER_INPUT_PROPERTIES,
        minFiles: { type: 'integer', minimum: 0, maximum: 10000 },
        maxFiles: { type: 'integer', minimum: 0, maximum: 10000 },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      const nowMs = Date.now()
      const criteria = parseStashFilterCriteria(input || {}, nowMs)
      const minFiles = typeof input?.minFiles === 'number' && Number.isSafeInteger(input.minFiles) && input.minFiles >= 0 ? input.minFiles : null
      const maxFiles = typeof input?.maxFiles === 'number' && Number.isSafeInteger(input.maxFiles) && input.maxFiles >= 0 ? input.maxFiles : null
      const offset = typeof input?.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
      const limit = typeof input?.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 25 ? input.limit : 12

      const candidates = evaluateAndFilterStashes({
        stashes: context.view.stashes,
        branches: context.view.branches,
        remotes: context.view.remotes,
        commits: context.view.commits,
        criteria,
        nowMs,
      })

      const batch = candidates.slice(offset, offset + limit)
      const nextOffset = offset + limit < candidates.length ? offset + limit : null
      const driver = getGitDriver()
      const repo = context.view.repo

      const inspected: Array<{
        id: string
        date: string
        ageDays: number | null
        sourceBranch?: string
        subject?: string
        changedFilesCount: number | null
        files: Array<{ status: string; path: string }>
      }> = []

      const CHUNK = 5
      for (let i = 0; i < batch.length; i += CHUNK) {
        const chunk = batch.slice(i, i + CHUNK)
        const chunkResults = await Promise.all(
          chunk.map(async ({ stash, audited }) => {
            try {
              const diff = await driver.readCommitDiff({ repo, hash: stash.hash, tree: true })
              const changed = Array.isArray(diff?.files) ? diff.files : []
              return {
                id: audited.id,
                date: audited.date || '',
                ageDays: audited.ageDays,
                ...(audited.sourceBranch ? { sourceBranch: audited.sourceBranch } : {}),
                ...(audited.subject ? { subject: audited.subject } : {}),
                changedFilesCount: changed.length,
                files: changed.slice(0, 12).map((f) => ({ status: f.status || 'M', path: f.path })),
              }
            } catch {
              return {
                id: audited.id,
                date: audited.date || '',
                ageDays: audited.ageDays,
                ...(audited.sourceBranch ? { sourceBranch: audited.sourceBranch } : {}),
                ...(audited.subject ? { subject: audited.subject } : {}),
                changedFilesCount: null,
                files: [],
              }
            }
          })
        )
        inspected.push(...chunkResults)
      }

      const items = inspected.filter((entry) => {
        if (entry.changedFilesCount === null) return minFiles === null && maxFiles === null
        if (minFiles !== null && entry.changedFilesCount < minFiles) return false
        if (maxFiles !== null && entry.changedFilesCount > maxFiles) return false
        return true
      })

      return {
        ok: true,
        total: context.view.stashes.length,
        totalCandidates: candidates.length,
        inspectedCount: inspected.length,
        matching: items.length,
        offset,
        limit,
        nextOffset,
        hasMore: nextOffset !== null,
        items,
      }
    },
  } satisfies WebMcpToolDefinition

  return source === 'local'
    ? [
        save,
        write('apply', 'apply_stash', 'Apply the stash to the working tree and keep the stash entry. This may produce conflicts.'),
        write('pop', 'pop_stash', 'Apply the stash to the working tree and remove its entry if applying succeeds.'),
        write('drop', 'drop_stash', 'Permanently remove the stash entry from the stash list.'),
        cleanupStale,
        inspectFiles,
        write('edit', 'edit_stash_message', 'Update the stash message and move its entry to the top of the stash list.'),
        visibility,
      ]
    : [inspectFiles, visibility]
}
