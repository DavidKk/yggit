import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { type ActiveServerLlmTarget, parseJsonObjectFromLlm, resolveActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { callServerLlmStep, type ServerLlmStepOptions } from '@/services/agent/server-llm'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { listGitProjects } from '@/services/git/projects'

const execFileAsync = promisify(execFile)

export type WorkdeskAgentReviewVerdict = 'confirmed_risk' | 'likely_benign' | 'needs_attention'

export interface WorkdeskAgentReviewRequest {
  repoId: string
  cardId: string
  itemId: string
  branch: string
  summary: string
  commit?: string
  paths?: string[]
  secretScope?: string
}

export interface WorkdeskAgentReviewResponse {
  available: boolean
  code?: 'no_model' | 'error'
  message?: string
  verdict?: WorkdeskAgentReviewVerdict
  analysis?: string
  recommendation?: string
  model?: string
}

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: 512 * 1024,
    timeout: 4500,
    encoding: 'utf8',
  })
  return stdout
}

async function gatherSanitizedItemContext(repoPath: string, input: WorkdeskAgentReviewRequest): Promise<string> {
  const sections: string[] = []
  const targetPaths = (input.paths || []).filter(Boolean).slice(0, 4)

  if (input.commit) {
    const commitShow = await runReadOnlyGit(repoPath, ['show', '--stat', '--format=%H%n%an%n%s%n%b', input.commit]).catch(() => '')
    if (commitShow) {
      sections.push(`Commit Summary:\n${redactSensitiveContentForAi(commitShow.slice(0, 1800))}`)
    }
    if (targetPaths.length > 0) {
      const patch = await runReadOnlyGit(repoPath, ['show', '--unified=2', '--format=', input.commit, '--', ...targetPaths]).catch(() => '')
      if (patch) {
        sections.push(`Commit Patch (redacted):\n${redactSensitiveContentForAi(patch.slice(0, 2400))}`)
      }
    }
  } else if (targetPaths.length > 0) {
    const diffOut = await runReadOnlyGit(repoPath, ['diff', 'HEAD', '--unified=2', '--no-ext-diff', '--', ...targetPaths]).catch(() => '')
    if (diffOut.trim()) {
      sections.push(`Working Tree Diff (redacted):\n${redactSensitiveContentForAi(diffOut.slice(0, 2400))}`)
    } else {
      const resolvedRepoRoot = path.resolve(repoPath)
      for (const rel of targetPaths.slice(0, 2)) {
        try {
          const cleanRel = rel.replace(/^[/\\]+/, '')
          const abs = path.resolve(resolvedRepoRoot, cleanRel)
          if (!abs.startsWith(`${resolvedRepoRoot}${path.sep}`)) continue
          const stat = await fs.promises.stat(abs)
          if (stat.isFile() && stat.size <= 32 * 1024) {
            const raw = await fs.promises.readFile(abs, 'utf8')
            sections.push(`File Preview ${rel} (redacted):\n${redactSensitiveContentForAi(raw.slice(0, 1800))}`)
          }
        } catch {
          // Ignore missing files
        }
      }
    }
  }

  if (sections.length === 0) {
    const statusOut = await runReadOnlyGit(repoPath, ['status', '--short', '--branch']).catch(() => '')
    if (statusOut) {
      sections.push(`Repository Status:\n${redactSensitiveContentForAi(statusOut.slice(0, 1200))}`)
    }
  }

  return sections.join('\n\n')
}

export async function reviewWorkdeskItemWithAgent(
  input: WorkdeskAgentReviewRequest,
  deps?: {
    llmRunner?: (opts: ServerLlmStepOptions) => Promise<{ content: string }>
    activeTarget?: ActiveServerLlmTarget | null
    repoPathOverride?: string
  }
): Promise<WorkdeskAgentReviewResponse> {
  const target = deps?.activeTarget !== undefined ? deps.activeTarget : resolveActiveServerLlmTarget()
  if (!target) {
    return {
      available: false,
      code: 'no_model',
      message: '未配置可用的服务端模型，请先前往模型设置启用后使用 Agent 真实复核。',
    }
  }

  const projects = deps?.repoPathOverride ? [] : listGitProjects()
  const matchedProject = projects.find((p) => p.id === input.repoId || p.name === input.repoId || p.localPath === input.repoId)
  const repoPath = deps?.repoPathOverride || matchedProject?.localPath || ''
  const contextText = repoPath ? await gatherSanitizedItemContext(repoPath, input) : ''

  const systemPrompt = [
    'You are Yggi, a senior Git & AppSec engineer reviewing a programmatic Workdesk finding.',
    'Note: Sensitive credential values in snippets were pre-masked as [REDACTED_*] so secrets never leave the workspace.',
    'Assess whether this finding represents a real operational/security risk vs benign test fixture, example config, or false positive.',
    'Respond strictly with compact JSON: {"verdict":"confirmed_risk"|"likely_benign"|"needs_attention","analysis":"concise Chinese or English diagnosis (<= 160 chars)","recommendation":"actionable next step (<= 160 chars)"}',
  ].join('\n')

  const userPrompt = [
    `Card Rule: ${input.cardId}`,
    `Branch / Target: ${input.branch}`,
    `Program Finding Summary: ${input.summary}`,
    input.paths?.length ? `Paths: ${input.paths.join(', ')}` : '',
    input.secretScope ? `Scope: ${input.secretScope}` : '',
    contextText ? `\nSanitized Evidence:\n${contextText}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const runLlm = deps?.llmRunner ?? callServerLlmStep
    const res = await runLlm({
      profileId: target.profileId,
      config: target.config,
      messages: [
        { id: 'sys', role: 'system', content: systemPrompt },
        { id: 'usr', role: 'user', content: userPrompt },
      ],
    })
    const parsed = parseJsonObjectFromLlm<{ verdict?: string; analysis?: string; recommendation?: string }>(res.content || '')
    const verdict: WorkdeskAgentReviewVerdict =
      parsed?.verdict === 'confirmed_risk' || parsed?.verdict === 'likely_benign' || parsed?.verdict === 'needs_attention' ? parsed.verdict : 'needs_attention'

    return {
      available: true,
      verdict,
      analysis: (parsed?.analysis || res.content || input.summary).trim().slice(0, 400),
      recommendation: (parsed?.recommendation || '').trim().slice(0, 400),
      model: `${target.config.provider}/${target.config.model}`,
    }
  } catch (err) {
    return {
      available: false,
      code: 'error',
      message: err instanceof Error ? err.message : 'Agent 复核失败',
    }
  }
}
