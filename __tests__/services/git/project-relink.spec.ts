/** @jest-environment node */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mockRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-project-relink-test-'))

jest.mock('@/constants/paths', () => ({
  ROOT_PATH: mockRoot,
  DATA_DIR_NAME: 'data',
  DATA_DIR: path.join(mockRoot, 'data'),
}))

jest.mock('@/services/git/ephemeral', () => ({
  isEphemeralRepoPath: () => false,
}))

import { createGitFolder, listGitCatalog, moveGitProject, relinkGitProject, rememberLocalProject, setProjectLabel, unlinkGitProjectLocalPath } from '@/services/git/projects'

function initRepo(dir: string, remoteUrl?: string) {
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
  if (remoteUrl) {
    execFileSync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: dir, stdio: 'ignore' })
  }
}

describe('relinkGitProject and unlinkGitProjectLocalPath', () => {
  afterAll(() => {
    fs.rmSync(mockRoot, { recursive: true, force: true })
  })

  it('updates localPath in place when a tracked repository directory is moved or renamed, preserving id, folder, and alias', async () => {
    const oldDir = path.join(mockRoot, 'workspace-a', 'risk-api')
    const movedDir = path.join(mockRoot, 'workspace-b', 'risk-api')
    initRepo(oldDir, 'https://git.inshopline.com/shopline/layout-scripts/risk-api.git')

    createGitFolder('SDK 项目')
    const created = await rememberLocalProject(oldDir, { create: true })
    moveGitProject(created.id, 'SDK 项目')
    setProjectLabel(created.id, '风控 SDK')

    // Simulate the user moving the repository folder on disk
    fs.mkdirSync(path.dirname(movedDir), { recursive: true })
    fs.renameSync(oldDir, movedDir)

    const { project, catalog } = await relinkGitProject({
      id: created.id,
      oldPath: oldDir,
      newPath: movedDir,
    })

    expect(project.id).toBe(created.id)
    expect(project.localPath).toBe(movedDir)
    expect(project.group).toBe('SDK 项目')
    expect(project.label).toBe('风控 SDK')
    expect(project.httpsUrl).toBe('https://git.inshopline.com/shopline/layout-scripts/risk-api.git')
    expect(catalog.projects.filter((p) => p.id === created.id)).toHaveLength(1)
  })

  it('rejects relinking when the selected folder is not a valid Git repository', async () => {
    const nonGitDir = path.join(mockRoot, 'not-a-git-repo')
    fs.mkdirSync(nonGitDir, { recursive: true })

    await expect(
      relinkGitProject({
        oldPath: '/Users/example/missing-repo',
        newPath: nonGitDir,
      })
    ).rejects.toThrow(/不是有效的 Git 仓库/)
  })

  it('unlinks stale localPath into a remote-only project when httpsUrl exists, and removes pure local-only entries', async () => {
    const remoteBackedDir = path.join(mockRoot, 'workspace-a', 'order-tracking-api')
    const localOnlyDir = path.join(mockRoot, 'workspace-a', 'scratch-local')
    initRepo(remoteBackedDir, 'https://git.inshopline.com/shopline/layout-scripts/order-tracking-api.git')
    initRepo(localOnlyDir)

    const remoteBacked = await rememberLocalProject(remoteBackedDir, { create: true })
    const localOnly = await rememberLocalProject(localOnlyDir, { create: true })

    fs.rmSync(remoteBackedDir, { recursive: true, force: true })
    fs.rmSync(localOnlyDir, { recursive: true, force: true })

    const afterRemoteUnlink = unlinkGitProjectLocalPath({
      id: remoteBacked.id,
      oldPath: remoteBackedDir,
    })
    const keptRemote = afterRemoteUnlink.projects.find((p) => p.id === remoteBacked.id)
    expect(keptRemote).toBeDefined()
    expect(keptRemote?.localPath).toBe('')
    expect(keptRemote?.local).toBe(false)
    expect(keptRemote?.remote).toBe(true)
    expect(keptRemote?.httpsUrl).toBe('https://git.inshopline.com/shopline/layout-scripts/order-tracking-api.git')

    const afterLocalRemove = unlinkGitProjectLocalPath({
      id: localOnly.id,
      oldPath: localOnlyDir,
    })
    expect(afterLocalRemove.projects.find((p) => p.id === localOnly.id)).toBeUndefined()
    expect(listGitCatalog().projects.find((p) => p.id === localOnly.id)).toBeUndefined()
  })
})
