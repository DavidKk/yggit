import { recordLog } from '@/lib/logger'

import { getDocumentModelContext, type WebMcpToolDefinition } from './webmcp'

const owners = new Map<string, AbortSignal>()

export function webMcpError(code: string, message: string) {
  return { ok: false as const, error: { code, message } }
}

export async function registerPageTools(tools: WebMcpToolDefinition[], controller: AbortController): Promise<void> {
  const context = getDocumentModelContext()
  const { signal } = controller
  if (!context || signal.aborted) return

  try {
    await Promise.all(
      tools.map(async (tool) => {
        if (signal.aborted) return
        if (owners.has(tool.name)) {
          throw new Error(`WebMCP tool "${tool.name}" already has an owner.`)
        }
        owners.set(tool.name, signal)
        let registered = false
        signal.addEventListener(
          'abort',
          () => {
            if (owners.get(tool.name) !== signal) return
            owners.delete(tool.name)
            if (!registered) return
            try {
              context.unregisterTool?.(tool.name)
            } catch (error) {
              recordLog('warn', 'mcp', `Failed to unregister legacy WebMCP tool "${tool.name}".`, error)
            }
          },
          { once: true }
        )
        const registration = context.registerTool(
          {
            ...tool,
            execute: async (input) => {
              if (signal.aborted) return webMcpError('context_stale', 'This page tool is no longer active.')
              try {
                return await tool.execute(input)
              } catch (error) {
                recordLog('error', 'mcp', `WebMCP tool "${tool.name}" failed.`, error)
                return webMcpError('internal_error', 'The page tool could not complete the request.')
              }
            },
          },
          { signal }
        )
        registered = registration === undefined
        await registration
        registered = true
      })
    )
  } catch (error) {
    if (signal.aborted) return
    controller.abort()
    throw error
  }
}
