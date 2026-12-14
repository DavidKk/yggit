'use client'

import { useCallback, useState } from 'react'

import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { composeCommitMessageWithAi } from '@/lib/agent/commit-composer'
import { getGitDriver } from '@/lib/git/driver'
import { GIT_WORKTREE_HASH, type GitFileChange } from '@/lib/git/types'

interface UseWorktreeAiComposeOptions {
  repo: string
  stagedFiles: GitFileChange[]
  unstagedFiles: GitFileChange[]
  setCommitSummary: (value: string) => void
  setCommitDesc: (value: string) => void
  notify: { info: (msg: string) => void; success: (msg: string) => void }
}

/**
 * Generates commit summary and description from staged/unstaged worktree diffs via AI composer.
 */
export function useWorktreeAiCompose({ repo, stagedFiles, unstagedFiles, setCommitSummary, setCommitDesc, notify }: UseWorktreeAiComposeOptions) {
  const t = useT()
  const locale = useLocaleCode()
  const agent = useOptionalAgent()
  const [aiComposing, setAiComposing] = useState(false)

  const handleAiCompose = useCallback(async () => {
    if (aiComposing) return
    const list = stagedFiles.length > 0 ? stagedFiles : unstagedFiles
    if (list.length === 0) {
      notify.info(t('git.commit.noChangesForMessage') || 'No changes in working tree to generate commit message')
      return
    }

    setAiComposing(true)
    try {
      const driver = getGitDriver()
      const diffSnippets = await Promise.all(
        list.slice(0, 6).map(async (f) => {
          try {
            const res = await driver.readCommitDiff({ repo, hash: GIT_WORKTREE_HASH, file: f.path })
            return { path: f.path, diff: res.patch || '' }
          } catch {
            return { path: f.path, diff: '' }
          }
        })
      )

      const activeProfile = agent?.profiles.find((p) => p.id === agent.activeProfileId)
      const result = await composeCommitMessageWithAi({
        repo,
        files: list.map((f) => ({ path: f.path, status: f.status })),
        diffSnippets,
        config: agent?.config,
        profileId: agent?.activeProfileId,
        profileName: activeProfile?.name,
        redactionOptions: agent?.redactionOptions,
        modelFilter: agent?.modelFilter,
        locale,
      })

      setCommitSummary(result.summary)
      setCommitDesc(result.description)
      notify.success(t('git.commit.autoCommitSummaryGenerated') || 'Commit summary generated')
    } finally {
      setAiComposing(false)
    }
  }, [agent, aiComposing, locale, notify, repo, setCommitDesc, setCommitSummary, stagedFiles, t, unstagedFiles])

  return { aiComposing, handleAiCompose }
}
