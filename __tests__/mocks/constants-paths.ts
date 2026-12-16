import { join, resolve } from 'node:path'

export const DATA_DIR_NAME = 'data'
export const LOGS_DIR_NAME = 'logs'

const JEST_DEFAULT_ROOT = join(process.cwd(), '.jest-yggit-root')

export function resolveRootPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicitRoot = (env.YGGIT_ROOT || env.CHAYA_ROOT)?.trim()
  return explicitRoot ? resolve(explicitRoot) : JEST_DEFAULT_ROOT
}

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitDataDir = (env.YGGIT_DATA_DIR || env.CHAYA_DATA_DIR)?.trim()
  return explicitDataDir ? resolve(explicitDataDir) : join(resolveRootPath(env), DATA_DIR_NAME)
}

export function resolveLogsDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitLogsDir = (env.YGGIT_LOGS_DIR || env.CHAYA_LOGS_DIR)?.trim()
  return explicitLogsDir ? resolve(explicitLogsDir) : join(resolveDataDir(env), LOGS_DIR_NAME)
}

export const ROOT_PATH = resolveRootPath()
export const DATA_DIR = resolveDataDir()
export const LOGS_DIR = resolveLogsDir()
