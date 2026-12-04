import { isConfigUsableForPromptAssist, runPromptAssistWithAi, stripOuterPromptFence } from '@/lib/agent/prompt-assist'
import type { EphemeralAgentConfig } from '@/lib/agent/types'

const mockSendAgentCompletion = jest.fn()
const mockRecordAgentTrace = jest.fn()

jest.mock('@/lib/agent/openapi-client', () => ({
  sendAgentCompletion: (...args: unknown[]) => mockSendAgentCompletion(...args),
}))

jest.mock('@/lib/agent/trace-logger', () => ({
  recordAgentTrace: (...args: unknown[]) => mockRecordAgentTrace(...args),
}))

describe('prompt-assist', () => {
  beforeEach(() => {
    mockSendAgentCompletion.mockReset()
    mockRecordAgentTrace.mockReset()
  })

  it('strips accidental outer markdown fences', () => {
    expect(stripOuterPromptFence('```markdown\nYou are Yggi.\n```')).toBe('You are Yggi.')
    expect(stripOuterPromptFence('  You are Yggi.  ')).toBe('You are Yggi.')
  })

  it('checks whether agent config can run inline prompt assist', () => {
    expect(isConfigUsableForPromptAssist(undefined)).toBe(false)
    expect(isConfigUsableForPromptAssist({ provider: 'openai', model: 'gpt-4o', apiKey: '' })).toBe(false)
    expect(isConfigUsableForPromptAssist({ provider: 'openai', model: 'gpt-4o', hasApiKey: true })).toBe(true)
    expect(isConfigUsableForPromptAssist({ provider: 'ollama', model: 'qwen2.5:14b' } as EphemeralAgentConfig)).toBe(true)
  })

  it('streams cleaned output and records an agent trace', async () => {
    mockSendAgentCompletion.mockImplementationOnce(async ({ onDelta }: { onDelta?: (chunk: string) => void }) => {
      onDelta?.('```\nRole: Strict ')
      onDelta?.('Reviewer')
      return {
        content: '```\nRole: Strict Reviewer\n```',
        usage: { promptTokens: 20, completionTokens: 12, totalTokens: 32 },
      }
    })

    const deltas: string[] = []
    const result = await runPromptAssistWithAi({
      action: 'optimize',
      name: 'Code Reviewer',
      description: 'Audits diffs',
      currentContent: 'Review code carefully.',
      config: { provider: 'openai', model: 'gpt-4o', hasApiKey: true },
      onDelta: (partial) => deltas.push(partial),
    })

    expect(result.content).toBe('Role: Strict Reviewer')
    expect(deltas).toEqual(['Role: Strict', 'Role: Strict Reviewer'])
    expect(mockRecordAgentTrace).toHaveBeenCalledTimes(1)
    expect(mockRecordAgentTrace.mock.calls[0]?.[0]?.status).toBe('success')
  })

  it('throws NO_ACTIVE_MODEL when config is missing', async () => {
    await expect(
      runPromptAssistWithAi({
        action: 'generate',
        name: 'Reviewer',
        description: '',
        currentContent: '',
      })
    ).rejects.toThrow('NO_ACTIVE_MODEL')
  })
})
