import { buildStashSidebarAnnotations } from '@/lib/agent/stash-audit-helper'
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
      'Safely drop multiple stale stashes older than minAgeDays in descending index order after a single confirmation. Use this instead of passing lists to yggit_drop_stash.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        minAgeDays: { type: 'integer', minimum: 1, maximum: 3650 },
        onlyOrphanBranch: { type: 'boolean' },
        ids: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^stash@\\{[0-9]+\\}$' } },
      },
      required: ['minAgeDays'],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      const minAgeDays = typeof input?.minAgeDays === 'number' && Number.isSafeInteger(input.minAgeDays) && input.minAgeDays >= 1 ? input.minAgeDays : 0
      if (!minAgeDays) {
        return webMcpError('invalid_input', 'Provide minAgeDays as a positive integer (e.g. 90 for 3 months).')
      }
      const onlyOrphanBranch = input?.onlyOrphanBranch === true
      const idFilter =
        Array.isArray(input?.ids) && input.ids.length > 0 ? new Set(input.ids.filter((item): item is string => typeof item === 'string' && /^stash@\{\d+\}$/.test(item))) : null

      const nowMs = Date.now()
      const dayMs = 86_400_000
      const localBranches = new Set(context.view.branches.map((b) => b.name))
      const remoteBranches = new Set(context.view.remotes.map((r) => r.branch || r.name.replace(/^[^/]+\//, '')))

      const matched = context.view.stashes
        .map((stash) => {
          const match = /^stash@\{(\d+)\}$/.exec(stash.name)
          const index = match ? Number(match[1]) : -1
          const parsedTs = Date.parse(stash.date)
          const ageDays = Number.isFinite(parsedTs) ? Math.max(0, Math.floor((nowMs - parsedTs) / dayMs)) : null
          const branchMatch = /^(?:WIP on|On)\s+([^:\s]+):/i.exec(stash.subject || '')
          const sourceBranch = branchMatch?.[1] || null
          const sourceBranchExists = sourceBranch ? localBranches.has(sourceBranch) || remoteBranches.has(sourceBranch) : null
          return { stash, index, ageDays, sourceBranch, sourceBranchExists }
        })
        .filter((entry) => {
          if (entry.index < 0 || entry.ageDays === null || entry.ageDays < minAgeDays) return false
          if (onlyOrphanBranch && entry.sourceBranchExists !== false) return false
          if (idFilter && !idFilter.has(entry.stash.name)) return false
          return true
        })

      if (matched.length === 0) {
        return { ok: true, minAgeDays, matchedCount: 0, droppedCount: 0, droppedIds: [] }
      }

      const { repo, displayPath } = context.view
      const previewNames = matched
        .slice(0, 5)
        .map((m) => m.stash.name)
        .join(', ')
      const summary = `${matched.length} stashes (>=${minAgeDays}d): ${previewNames}${matched.length > 5 ? ', ...' : ''}`
      const confirmed = await context.confirmStash('drop', { ...matched[0].stash, subject: summary }, displayPath || repo)
      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (!confirmed) {
        return {
          ok: true,
          status: 'cancelled',
          minAgeDays,
          matchedCount: matched.length,
          droppedCount: 0,
          sidebarSpotlightTargets: buildStashSidebarAnnotations(
            matched.map((m) => ({
              id: m.stash.name,
              date: m.stash.date ? m.stash.date.slice(0, 10) : '',
              ageDays: m.ageDays,
              subject: m.stash.subject,
              ...(m.sourceBranch ? { sourceBranch: m.sourceBranch, sourceBranchExists: m.sourceBranchExists } : {}),
            }))
          ),
        }
      }

      const descending = [...matched].sort((a, b) => b.index - a.index)
      const droppedIds: string[] = []
      const failed: Array<{ id: string; error: string }> = []
      const driver = getGitDriver()

      try {
        for (const item of descending) {
          const result = await driver.stash(repo, { action: 'drop', index: item.index, expectedHash: item.stash.hash })
          if (result.ok) {
            droppedIds.push(item.stash.name)
          } else {
            failed.push({ id: item.stash.name, error: result.message })
          }
        }
        return {
          ok: failed.length === 0,
          minAgeDays,
          matchedCount: matched.length,
          droppedCount: droppedIds.length,
          droppedIds,
          ...(failed.length > 0 ? { failed } : {}),
        }
      } finally {
        await active.refreshAfterStash(() => getContext()?.view.repo === repo)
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
        write('edit', 'edit_stash_message', 'Update the stash message and move its entry to the top of the stash list.'),
        visibility,
      ]
    : [visibility]
}
