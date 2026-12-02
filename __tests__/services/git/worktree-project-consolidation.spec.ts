import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mockRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-wt-consolidate-root-'))

jest.mock('@/constants/paths', () => ({
  ROOT_PATH: mockRoot,
  DATA_DIR_NAME: 'data',
  DATA_DIR: path.join(mockRoot, 'data'),
}))

jest.mock('@/services/git/ephemeral', () => ({
  isEphemeralRepoPath: () => false,
}))

import { discoverGitRepos, resolveMainWorktreePath } from '@/services/git/discover'
import { importLocalProjects, listGitCatalog, rememberLocalProject } from '@/services/git/projects'

function git(cwd: string, args: string[]) {
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' })
}

describe('linked worktree project consolidation', () => {
  const workspace = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-wt-workspace-'))
  const catalogPath = path.join(mockRoot, 'data', 'git-projects', 'catalog.json')
  const mainRepo = path.join(workspace, 'sl', 'sline-theme-editor')
  const wt1 = path.join(workspace, 'sl-feat', 'feat', 'JZY-3091', 'sline-theme-editor')
  const wt2 = path.join(workspace, 'sl-feat', 'feat', 'JZY-3420', 'sline-theme-editor')
  const cloneRepo = path.join(workspace, 'clones', 'sline-theme-editor')
  const subParent = path.join(workspace, 'super')
  const subRepo = path.join(workspace, 'sub-origin')

  beforeAll(() => {
    fs.mkdirSync(path.dirname(mainRepo), { recursive: true })
    fs.mkdirSync(path.dirname(wt1), { recursive: true })
    fs.mkdirSync(path.dirname(wt2), { recursive: true })
    fs.mkdirSync(cloneRepo, { recursive: true })
    fs.mkdirSync(mainRepo, { recursive: true })

    git(mainRepo, ['init', '-b', 'main'])
    git(mainRepo, ['config', 'user.email', 'dev@example.com'])
    git(mainRepo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(mainRepo, 'README.md'), 'root\n')
    git(mainRepo, ['add', 'README.md'])
    git(mainRepo, ['commit', '-m', 'init'])
    git(mainRepo, ['worktree', 'add', '-b', 'feat/JZY-3091', wt1])
    git(mainRepo, ['worktree', 'add', '-b', 'feat/JZY-3420', wt2])

    // Independent clone (own .git directory) should remain a distinct project.
    git(cloneRepo, ['init', '-b', 'main'])
    git(cloneRepo, ['config', 'user.email', 'dev@example.com'])
    git(cloneRepo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(cloneRepo, 'README.md'), 'clone\n')
    git(cloneRepo, ['add', 'README.md'])
    git(cloneRepo, ['commit', '-m', 'clone init'])

    // Submodule with `.git` file pointing to `.git/modules/<name>` must not collapse into superproject.
    fs.mkdirSync(subRepo, { recursive: true })
    git(subRepo, ['init', '-b', 'main'])
    git(subRepo, ['config', 'user.email', 'dev@example.com'])
    git(subRepo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(subRepo, 'sub.txt'), 'sub\n')
    git(subRepo, ['add', 'sub.txt'])
    git(subRepo, ['commit', '-m', 'sub init'])

    fs.mkdirSync(subParent, { recursive: true })
    git(subParent, ['init', '-b', 'main'])
    git(subParent, ['config', 'user.email', 'dev@example.com'])
    git(subParent, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(subParent, 'top.txt'), 'top\n')
    git(subParent, ['add', 'top.txt'])
    git(subParent, ['commit', '-m', 'top init'])
    execFileSync('git', ['-C', subParent, '-c', 'protocol.file.allow=always', 'submodule', 'add', subRepo, 'packages/sub'], {
      stdio: 'ignore',
    })
  })

  beforeEach(() => {
    fs.rmSync(path.dirname(catalogPath), { recursive: true, force: true })
  })

  afterAll(() => {
    fs.rmSync(workspace, { recursive: true, force: true })
    fs.rmSync(mockRoot, { recursive: true, force: true })
  })

  it('resolves linked worktrees to the main repo while preserving independent clones and submodules', () => {
    expect(resolveMainWorktreePath(mainRepo)).toBe(mainRepo)
    expect(resolveMainWorktreePath(wt1)).toBe(mainRepo)
    expect(resolveMainWorktreePath(wt2)).toBe(mainRepo)
    expect(resolveMainWorktreePath(cloneRepo)).toBe(cloneRepo)
    expect(resolveMainWorktreePath(path.join(subParent, 'packages', 'sub'))).toBe(path.join(subParent, 'packages', 'sub'))
  })

  it('deduplicates linked worktrees into one main repo during folder discovery while keeping independent clones', () => {
    const discovered = discoverGitRepos([path.join(workspace, 'sl'), path.join(workspace, 'sl-feat'), path.join(workspace, 'clones')])
    expect(discovered).toEqual([cloneRepo, mainRepo])

    const onlyWorktreeTree = discoverGitRepos([path.join(workspace, 'sl-feat')])
    expect(onlyWorktreeTree).toEqual([mainRepo])
  })

  it('registers linked worktrees onto one main project entry via rememberLocalProject and importLocalProjects', async () => {
    const first = await rememberLocalProject(wt1, { create: true })
    expect(first.localPath).toBe(mainRepo)

    const imported = await importLocalProjects({ paths: [mainRepo, wt1, wt2] })
    expect(imported.projects).toHaveLength(1)
    expect(imported.projects[0]?.localPath).toBe(mainRepo)
  })

  it('consolidates pre-existing duplicate worktree entries in catalog.json on read', () => {
    fs.mkdirSync(path.dirname(catalogPath), { recursive: true })
    fs.writeFileSync(
      catalogPath,
      JSON.stringify({
        folders: ['工作项目', '个人项目'],
        projects: [
          {
            id: 'wt-1',
            name: 'sline-theme-editor',
            group: '个人项目',
            host: 'local',
            remoteKey: '',
            httpsUrl: '',
            localPath: wt1,
            credentialId: '',
          },
          {
            id: 'main-1',
            name: 'sline-theme-editor',
            label: 'Primary SLine',
            group: '个人项目',
            host: 'local',
            remoteKey: '',
            httpsUrl: '',
            localPath: mainRepo,
            credentialId: 'cred-1',
          },
          {
            id: 'wt-2',
            name: 'sline-theme-editor',
            group: '个人项目',
            host: 'local',
            remoteKey: '',
            httpsUrl: '',
            localPath: wt2,
            credentialId: '',
          },
        ],
      })
    )

    const catalog = listGitCatalog()
    expect(catalog.projects).toHaveLength(1)
    expect(catalog.projects[0]).toMatchObject({
      id: 'main-1',
      localPath: mainRepo,
      label: 'Primary SLine',
      authorized: true,
    })

    const persisted = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as { projects: Array<{ id: string; localPath: string }> }
    expect(persisted.projects).toHaveLength(1)
    expect(persisted.projects[0]?.localPath).toBe(mainRepo)
  })
})
