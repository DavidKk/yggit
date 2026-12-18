import type { WebMcpToolDefinition } from './webmcp'

const liveScopes = new Map<string, WebMcpToolDefinition[]>()

/** Register active page WebMCP tools so the embedded Yggi Agent can call them even on non-repository settings routes. */
export function publishLivePageTools(scope: string, tools: WebMcpToolDefinition[]): () => void {
  liveScopes.set(scope, tools)
  return () => {
    const current = liveScopes.get(scope)
    if (current === tools) {
      liveScopes.delete(scope)
    }
  }
}

export function hasPurePageOnlyLiveTools(): boolean {
  for (const [scope, tools] of liveScopes.entries()) {
    if (tools.length === 0) continue
    if (scope.startsWith('prompt-editor:') || scope === 'skills:list') {
      return true
    }
  }
  return false
}

export function getLivePageTools(): WebMcpToolDefinition[] {
  const result: WebMcpToolDefinition[] = []
  const seen = new Set<string>()
  for (const tools of liveScopes.values()) {
    for (const tool of tools) {
      if (seen.has(tool.name)) continue
      seen.add(tool.name)
      result.push(tool)
    }
  }
  return result
}
