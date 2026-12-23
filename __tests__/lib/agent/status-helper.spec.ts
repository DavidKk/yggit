import { getAgentProcessingStatus, getToolExecutionStatus } from '@/lib/agent/status-helper'

describe('getAgentProcessingStatus', () => {
  it('returns neutral processing status without keyword intent guessing', () => {
    expect(getAgentProcessingStatus('帮我打开 test 项目')).toBe('正在思考...')
    expect(getAgentProcessingStatus('open project backend')).toBe('正在思考...')
    expect(getAgentProcessingStatus('切换深色模式')).toBe('正在思考...')
    expect(getAgentProcessingStatus('排查合并冲突')).toBe('正在思考...')
    expect(getAgentProcessingStatus('你好')).toBe('正在思考...')
    expect(getAgentProcessingStatus('')).toBe('正在思考...')
  })

  it('uses localized processingDefault key when translator is provided', () => {
    expect(getAgentProcessingStatus('check branch', (k) => (k === 'gitAgent.processingDefault' ? 'Thinking...' : ''))).toBe('Thinking...')
  })

  it('shows concise analyzing status for orchestrated subtasks without leaking internal progress', () => {
    expect(getToolExecutionStatus('run_subtask')).toBe('Analyzing...')
    expect(getToolExecutionStatus('run_subtask', undefined, (k) => (k === 'gitAgent.analyzing' ? '分析中...' : ''))).toBe('分析中...')
  })
})
