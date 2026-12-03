import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { type AgentRuntimePermissionConfig, buildRuntimePermissionConfig, DEFAULT_AGENT_PERMISSION_MODE, normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'

function permissionsFilePath(dataDir = DATA_DIR): string {
  return path.join(dataDir, 'agent-permissions.json')
}

/** Read LOCAL Agent permission configuration persisted in the local server data directory. */
export function readServerAgentPermissions(dataDir = DATA_DIR): AgentRuntimePermissionConfig {
  const filePath = permissionsFilePath(dataDir)
  try {
    if (!fs.existsSync(filePath)) {
      return buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE)
    }
    const raw = fs.readFileSync(filePath, 'utf8')
    return normalizeRuntimePermissionConfig(JSON.parse(raw))
  } catch {
    return buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE)
  }
}

/** Persist LOCAL Agent permission configuration atomically to the local server data directory. */
export function writeServerAgentPermissions(config: unknown, dataDir = DATA_DIR): AgentRuntimePermissionConfig {
  const normalized = normalizeRuntimePermissionConfig(config)
  const filePath = permissionsFilePath(dataDir)
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(normalized, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
  return normalized
}
