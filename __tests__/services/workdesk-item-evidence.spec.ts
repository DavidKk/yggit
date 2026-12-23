import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { collectWorkdeskItemEvidence } from '@/services/git/workdesk-item-evidence'

function git(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

describe('workdesk-item-evidence (code and branch markers)', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-item-evidence-'))

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('extracts redacted code highlight lines for sensitive secret findings and diverged branch refs', async () => {
    const repoDir = path.join(root, 'repo-evidence')
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    git(repoDir, ['init', '-b', 'main'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])

    fs.writeFileSync(path.join(repoDir, 'src/config.ts'), 'export const port = 3000\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'chore: init config'])

    git(repoDir, ['checkout', '-b', 'feat/auth'])
    const fakeSecret = 'sk-proj-' + 'ABCDEFGHIJKLMNOPQRSTUV1234567890'
    fs.writeFileSync(path.join(repoDir, 'src/config.ts'), `export const port = 3000\nexport const apiKey = "${fakeSecret}"\n`)

    const secEvidence = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'review-sensitive-secrets',
        branch: 'feat/auth',
        paths: ['src/config.ts'],
      },
      { repoPathOverride: repoDir }
    )
    expect(secEvidence.files).toEqual(['src/config.ts'])
    expect(secEvidence.codeBlocks).toHaveLength(1)
    expect(secEvidence.codeBlocks[0].filePath).toBe('src/config.ts')
    const matchedLine = secEvidence.codeBlocks[0].lines.find((l) => l.text.includes('apiKey'))
    expect(matchedLine).toBeDefined()
    expect(matchedLine?.highlight).toBe(true)
    expect(matchedLine?.text).toContain('[REDACTED_')
    expect(matchedLine?.text).not.toContain(fakeSecret)

    // Case-sensitivity pair marker
    const caseEvidence = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'standard-case-sensitivity',
        branch: 'feat/auth',
        paths: ['src/Button.tsx', 'src/button.tsx'],
        caseOldPath: 'src/Button.tsx',
        caseNewPath: 'src/button.tsx',
      },
      { repoPathOverride: repoDir }
    )
    expect(caseEvidence.codeBlocks[0].lines.map((l) => l.text)).toEqual(['- src/Button.tsx', '+ src/button.tsx'])

    // Watch task with branch comparison + inline codeSnippet
    const watchEvidence = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'agent_preset_trunk_sync_conflict_watch',
        branch: 'feat/auth',
        targetBranch: 'main',
        paths: ['src/config.ts'],
        codeSnippet: '-export function removedFn() {}\n+removedFn()',
        isAgentWatchItem: true,
      },
      { repoPathOverride: repoDir }
    )
    expect(watchEvidence.branchRefs.map((b) => `${b.role}:${b.name}`)).toEqual(['source:feat/auth', 'target:main'])
    expect(watchEvidence.codeBlocks[0].lines).toHaveLength(2)
  })

  it('matches codeSnippet to the actual file in git diff instead of blindly attributing it to paths[0] (.gitignore)', async () => {
    const repoDir = path.join(root, 'repo-snippet-match')
    fs.mkdirSync(repoDir, { recursive: true })
    git(repoDir, ['init', '-b', 'master'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])

    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'node_modules\n')
    fs.writeFileSync(path.join(repoDir, '.npmrc'), '@sentry:registry=https://registry.npmmirror.com\nsentrycli_cdnurl=https://npmmirror.com/mirrors/sentry-cli\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'chore: init'])

    git(repoDir, ['checkout', '-b', 'gray'])
    git(repoDir, ['checkout', 'master'])
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'node_modules\ndist\n')
    fs.writeFileSync(path.join(repoDir, '.npmrc'), '# cleaned registry\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'fix: remove sentry registry'])

    const evidence = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'agent_preset_trunk_sync_conflict_watch',
        branch: 'gray',
        targetBranch: 'master',
        paths: ['.gitignore', '.npmrc'],
        codeSnippet: '-@sentry:registry=https://registry.npmmirror.com\n-sentrycli_cdnurl=https://npmmirror.com/mirrors/sentry-cli',
        isAgentWatchItem: true,
      },
      { repoPathOverride: repoDir }
    )
    expect(evidence.codeBlocks[0].filePath).toBe('.npmrc')
    expect(evidence.codeBlocks.some((b) => b.filePath === '.gitignore')).toBe(true)

    // Leading-space context lines inside codeSnippet render as neutral context rather than pink match highlights.
    const ctxEvidence = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'agent_preset_trunk_sync_conflict_watch',
        branch: 'gray',
        targetBranch: 'master',
        paths: ['.npmrc'],
        codeSnippet: '-@sentry:registry=https://registry.npmmirror.com\n # context line',
        isAgentWatchItem: true,
      },
      { repoPathOverride: repoDir }
    )
    expect(ctxEvidence.codeBlocks[0].lines[1]).toMatchObject({ kind: 'context', highlight: false })

    // Unmatched snippet across multiple candidate paths stays unattributed instead of blaming `.gitignore`.
    const unmatched = await collectWorkdeskItemEvidence(
      {
        repoId: repoDir,
        cardId: 'agent_preset_trunk_sync_conflict_watch',
        branch: 'gray',
        targetBranch: 'master',
        paths: ['.gitignore', '.npmrc'],
        codeSnippet: '-const totallyUnknownSymbol = 42',
        isAgentWatchItem: true,
      },
      { repoPathOverride: repoDir }
    )
    expect(unmatched.codeBlocks[0].filePath).toBe('')
  })
})
